import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { isSafeInlineBitmap } from '../src/content-security/index.mjs'

const scriptURL = new URL('../src/pages/studio-dock.js', import.meta.url)
const script = (await readFile(scriptURL, 'utf8'))
  .replace("import { isSafeInlineBitmap } from '../content-security/index.mjs';", '')

const text = data => ({ nodeType: 3, data, textContent: data })
const descendants = node => node.children.flatMap(child => [child, ...descendants(child)])

class Element {
  nodeType = 1
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  childNodes = []
  style = {}
  dataset = {}
  scrollHeight = 0
  listeners = new Map()

  constructor(localName, attrs = {}, ...children) {
    this.localName = localName
    this.attrs = new Map(Object.entries(attrs))
    this.append(...children.map(child => typeof child === 'string' ? text(child) : child))
  }

  get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })) }
  get children() { return this.childNodes.filter(child => child.nodeType === 1) }
  get id() { return this.getAttribute('id') || '' }
  set id(value) { this.setAttribute('id', value) }
  get textContent() { return this.childNodes.map(child => child.textContent).join('') }
  set textContent(value) { this.childNodes = []; if (value) this.append(text(value)) }
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null }
  get previousElementSibling() {
    const siblings = this.parentElement?.children ?? []
    return siblings[siblings.indexOf(this) - 1] ?? null
  }

  getAttribute(name) { return this.attrs.get(name) ?? null }
  hasAttribute(name) { return this.attrs.has(name) }
  setAttribute(name, value) { this.attrs.set(name, value) }
  removeAttribute(name) { this.attrs.delete(name) }
  append(...nodes) {
    for (const node of nodes) {
      node.parentNode = this
      this.childNodes.push(node)
    }
  }
  replaceWith(node) {
    const siblings = this.parentNode.childNodes
    siblings[siblings.indexOf(this)] = node
    node.parentNode = this.parentNode
    this.parentNode = null
  }
  querySelectorAll(tag) { return descendants(this).filter(node => node.localName === tag) }
  contains(node) { return this === node || descendants(this).includes(node) }
  addEventListener(type, listener) { this.listeners.set(type, listener) }
  emit(type, event) { return this.listeners.get(type)?.(event) }
  getBoundingClientRect() { return this.bounds }
}

function html(node) {
  if (node.nodeType === 3) return node.data
  const tag = node.localName
  const attrs = node.attributes.map(({ name, value }) => ` ${name}="${value}"`).join('')
  return tag === 'meta' ? `<${tag}${attrs}/>` : `<${tag}${attrs}>${node.childNodes.map(html).join('')}</${tag}>`
}

const title = '只在文档头显示的标题'
const point = { isPrimary: true, button: 0, pointerId: 7, clientX: 36, clientY: 50 }

function fixture({ token = 'live-page', css = 'html > body > button { font-size: 18px; }', extraTag } = {}) {
  const head = new Element('head', {}, new Element('meta', { charset: 'utf-8' }), new Element('title', {}, title), new Element('style', {}, css))
  const button = new Element('button', { id: 'confirm', onclick: 'void 0' }, '确认订单')
  const body = new Element('body', {}, new Element('button', {}, '取消'), new Element('p', {}, '请确认'), button)
  if (extraTag) body.append(new Element(extraTag))
  const documentElement = new Element('html', { lang: 'zh-CN' }, head, body)
  return {
    parsed: { documentElement, head, body }, button,
    info: { token, html: `<!doctype html>${html(documentElement)}`, fingerprint: 'a'.repeat(32), width: 360, height: 640, index: 0, count: 1, bound: true },
  }
}

function computedStyle(node) {
  const ancestors = []
  let root = node
  for (; root?.nodeType === 1; root = root.parentNode) ancestors.unshift(root)
  const matches = (element, selector) => selector.startsWith('[')
    ? element.hasAttribute(selector.slice(1, -1)) : element.localName === selector
  let fontSize
  for (const sheet of root?.querySelectorAll('style') ?? []) {
    for (const [, selector, declarations] of sheet.textContent.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
      const chain = selector.trim().split(/\s*>\s*/u)
      const elements = ancestors.slice(-chain.length)
      if (chain.length === elements.length && chain.every((part, i) => matches(elements[i], part))) {
        fontSize = /font-size:\s*([^;\s]+)/u.exec(declarations)?.[1] ?? fontSize
      }
    }
  }
  return fontSize ? { fontSize } : {}
}

function setup(...fixtures) {
  const control = name => new Element('div', { id: `dock-${name}` })
  const live = control('live'), viewport = control('viewport'), hit = control('hit')
  Object.assign(live, { hidden: true, clientWidth: 180, clientHeight: 320 })
  viewport.bounds = { left: 20, top: 30 }
  hit.setPointerCapture = id => { hit.capturedPointer = id }
  viewport.append(control('paper'), hit, control('marker'))
  live.append(viewport)
  const body = new Element('body', {}, live, ...'size tools target add clear position context prev next pick box in out'.split(' ').map(control))
  const shadows = new WeakMap()
  const document = {
    body,
    getElementById: id => descendants(body).find(node => node.id === id),
    createTextNode: text,
    createElement(tag) {
      const host = new Element(tag)
      host.attachShadow = ({ mode }) => {
        const root = new Element('#shadow-root')
        Object.assign(root, { nodeType: 11, mode })
        root.elementFromPoint = (x, y) => {
          if (hit.style.pointerEvents !== 'none') return null
          return descendants(root).find(({ bounds: r }) => r && x >= r.left && x < r.right && y >= r.top && y < r.bottom) ?? null
        }
        shadows.set(host, root)
        return root
      }
      return host
    },
  }
  const pages = new Map(fixtures.map(({ info, parsed }) => [info.html, parsed]))
  const window = { screen: { availWidth: 1024, availHeight: 768 } }
  runInNewContext(script, {
    window, document, isSafeInlineBitmap, getComputedStyle: computedStyle,
    ResizeObserver: class { observe() {} },
    DOMParser: class {
      parseFromString(source, type) {
        assert.equal(type, 'text/html')
        assert.ok(pages.has(source), '必须解析完整文档，而不是预先裁掉头部的夹具')
        return pages.get(source)
      }
    },
  }, { filename: scriptURL.pathname })
  const announced = [], reports = []
  const view = window.createDockView({
    request() {}, resize() {},
    announce(value) { announced.push(structuredClone(value)) },
    report(message, tone) { reports.push({ message, tone }) },
  })
  const get = name => document.getElementById(`dock-${name}`)
  async function expand() {
    view.lock(false)
    assert.equal(get('size').disabled, false)
    await get('size').emit('click')
    assert.equal(body.dataset.mode, 'edit')
  }
  return { view, body, get, hit, expand, announced, reports, shadow: () => shadows.get(get('paper')) }
}

test('完整 HTML 实时挂载：只应用头部样式，不复制元数据，指针点选命中安全按钮副本', async () => {
  const page = fixture()
  const { view, body, get, hit, expand, shadow, announced, reports } = setup(page)
  assert.equal(view.render(page.info), true)
  assert.equal(view.showing, true, reports.at(-1)?.message)
  assert.equal(view.query().token, page.info.token)
  assert.equal(view.query().incompatible, undefined)
  assert.equal(body.dataset.live, 'true')
  assert.equal(reports.at(-1)?.tone, 'good')

  const paper = get('paper'), root = shadow()
  assert.equal(paper.parentElement, get('viewport'))
  assert.equal(root?.mode, 'closed')
  for (const tag of ['head', 'meta', 'title']) assert.equal(root.querySelectorAll(tag).length, 0, `不应复制 ${tag}`)
  assert.ok(!root.textContent.includes(title))
  const copy = root.querySelectorAll('button').find(node => node.id === page.button.id)
  assert.ok(copy)
  assert.notEqual(copy, page.button)
  assert.equal(copy.disabled, true)
  assert.equal(copy.hasAttribute('onclick'), false)
  assert.deepEqual(computedStyle(copy), { fontSize: '18px' })

  await expand()
  copy.bounds = { left: 30, top: 45, right: 80, bottom: 65 }
  hit.emit('pointerdown', point)
  assert.equal(hit.capturedPointer, point.pointerId)
  hit.emit('lostpointercapture', point)
  hit.emit('pointerup', point)
  assert.deepEqual(announced, [])

  hit.emit('pointerdown', point)
  hit.emit('pointerup', { ...point, clientX: 37 })
  assert.deepEqual(announced, [{ token: page.info.token, selection: {
    kind: 'element', name: '确认订单', locator: 'body > button:nth-of-type(2)',
    rect: { x: 20, y: 30, width: 100, height: 40 }, styles: { fontSize: '18px' },
  } }])
  assert.equal(hit.style.pointerEvents, '')
  assert.equal(get('marker').hidden, false)
})

test('省略远程 CSS 资源后保留实时布局和点选', async () => {
  const page = fixture({ css: '@import url("https://invalid.example/font.css"); button { font-size: 18px; background-image: url("https://invalid.example/image.png"); }' })
  const { view, hit, get, expand, shadow, announced, reports } = setup(page)
  assert.equal(view.render(page.info), true)
  assert.equal(view.showing, true, reports.at(-1)?.message)
  await expand()
  const copy = shadow().querySelectorAll('button').find(node => node.id === page.button.id)
  assert.deepEqual(computedStyle(copy), { fontSize: '18px' })
  assert.match(shadow().querySelectorAll('style').map(style => style.textContent).join(' '), /background-image:\s*none/u)
  copy.bounds = { left: 30, top: 45, right: 80, bottom: 65 }
  hit.emit('pointerdown', point)
  hit.emit('pointerup', { ...point, clientX: 37 })
  assert.equal(announced[0]?.selection.kind, 'element')
  assert.equal(get('pick').disabled, false)
})

test('兼容图迷你模式直接点中元素，轮询不丢失；无命中时回传受限区域', async () => {
  const { info } = fixture()
  const { view, hit, get, announced, body } = setup()
  const item = { kind: 'element', name: '确认订单', locator: 'body > button:nth-of-type(2)',
    rect: { x: 20, y: 30, width: 100, height: 40 }, styles: {} }
  const meta = { ...info, html: undefined, fallback: true }
  view.lock(false)
  assert.ok(view.render({ ...meta, targets: [item] }, new Element('img')))
  hit.emit('pointerdown', point); hit.emit('pointerup', point)
  await Promise.resolve()
  assert.equal(body.dataset.mode, 'edit')
  assert.deepEqual(announced[0], { token: info.token, selection: item })
  assert.ok(view.render({ ...meta, unchanged: true }))
  assert.equal(get('add').disabled, false)
  assert.equal(get('marker').hidden, false)
  const edge = { ...point, clientX: 199, clientY: 349 }
  hit.emit('pointerdown', edge); hit.emit('pointerup', edge)
  assert.deepEqual(announced[1].selection, { kind: 'region', rect: { x: 312, y: 592, width: 48, height: 48 } })
  for (const key of ['b', 'c']) {
    const next = { ...meta, token: `version-${key}`, fingerprint: key.repeat(32) }
    assert.equal(view.render({ ...next, syncing: true }), false)
    assert.equal(get('add').disabled, true)
    assert.equal(get('marker').hidden, true)
    assert.match(get('context').textContent, /正在更新/)
    const target = { ...item, name: `订单${key}` }
    assert.ok(view.render({ ...next, targets: [target] }, new Element('img')))
    hit.emit('pointerdown', point); hit.emit('pointerup', point)
    assert.deepEqual(announced.at(-1), { token: next.token, selection: target })
    assert.equal(get('add').disabled, false)
  }
})

for (const [name, options] of [
  ['不支持的标签', { extraTag: 'iframe' }],
  ['未隔离的样式作用域', { css: ':host { color: red; }' }],
]) {
  test(`${name}不替换实时副本，改走不可点选的静态降级`, async () => {
    const good = fixture(), bad = fixture({ ...options, token: 'incompatible-page' })
    const { view, body, get, hit, expand, announced, reports } = setup(good, bad)
    assert.equal(view.render(good.info), true)
    assert.equal(view.showing, true, reports.at(-1)?.message)
    await expand()
    assert.equal(get('pick').disabled, false)
    const previous = get('paper')

    assert.equal(view.render(bad.info), true)
    assert.equal(view.query().incompatible, bad.info.token)
    assert.equal(get('paper'), previous)
    assert.equal(body.dataset.live, 'false')
    assert.equal(get('pick').disabled, true)
    assert.equal(reports.at(-1)?.tone, 'pending')
    assert.match(reports.at(-1).message, /静态快照/u)
    hit.emit('pointerdown', point)
    hit.emit('pointerup', point)
    assert.equal(hit.capturedPointer, undefined)
    assert.deepEqual(announced, [])

    assert.equal(view.render({ fallback: true }), false)
    assert.equal(get('context').hidden, false)
    assert.match(get('context').textContent, /兼容预览.*静态快照/u)
    view.snapshot()
    assert.equal(view.showing, false)
    assert.notEqual(get('paper'), previous)
    assert.equal(view.query().token, undefined)
    assert.equal(view.query().incompatible, bad.info.token)
  })
}
