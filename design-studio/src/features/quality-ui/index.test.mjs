import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const source = await readFile(new URL('./index.js', import.meta.url), 'utf8')
const { mount } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)

function createDocument() {
  class Element {
    constructor(tagName) {
      this.tagName = tagName.toLowerCase()
      this.children = []
      this.parentNode = null
      this.dataset = {}
      this.attributes = {}
      this.listeners = new Map()
      this.className = ''
      this.textContent = ''
      this.disabled = false
    }

    appendChild(child) {
      child.parentNode = this
      this.children.push(child)
      return child
    }

    append(...children) {
      children.forEach((child) => this.appendChild(child))
    }

    replaceChildren(...children) {
      this.children.forEach((child) => { child.parentNode = null })
      this.children = []
      children.forEach((child) => this.appendChild(child))
    }

    setAttribute(name, value) { this.attributes[name] = String(value) }
    contains(node) { return this === node || this.children.some((child) => child.contains(node)) }
    closest(selector) { return selector === '[data-action]' && this.dataset.action ? this : null }
    addEventListener(name, callback) {
      const listeners = this.listeners.get(name) || []
      listeners.push(callback)
      this.listeners.set(name, listeners)
    }
    removeEventListener(name) { this.listeners.delete(name) }
    remove() {
      if (!this.parentNode) return
      this.parentNode.children = this.parentNode.children.filter((child) => child !== this)
      this.parentNode = null
    }
  }
  const doc = { createElement(tagName) { return new Element(tagName) } }
  return { doc, Element }
}

function findAll(root, predicate) {
  const matches = []
  const visit = (node) => {
    if (predicate(node)) matches.push(node)
    for (const child of node.children || []) visit(child)
  }
  visit(root)
  return matches
}

test('quality UI keeps touch controls at 44px and switches its tokens with html[data-theme]', () => {
  const previousDocument = globalThis.document
  const { doc } = createDocument()
  globalThis.document = doc
  const root = doc.createElement('main')
  const cleanup = mount(root, {
    status: 'complete',
    issues: [{ id: 'no-shot', title: '截图缺失问题', severity: 'medium', screen: 'index.html', type: 'snapshot' }],
  })
  try {
    const style = findAll(root, (node) => node.tagName === 'style')[0]
    assert.ok(style)
    assert.match(style.textContent, /html\[data-theme="light"\] \.quality-ui/u)
    assert.match(style.textContent, /--quality-bg: #f3f6fb/u)
    assert.match(style.textContent, /\.quality-ui \.quality-ui__button \{[\s\S]*?min-height: 44px;/u)
    assert.match(style.textContent, /\.quality-ui \.quality-ui__issue-actions \.quality-ui__button \{\s*min-height: 44px;/u)
    assert.match(style.textContent, /\.quality-ui \.quality-ui__close \{[\s\S]*?width: 44px;\s*height: 44px;/u)

    assert.equal(findAll(root, (node) => node.className === 'quality-ui__issue-thumbnail').length, 0)
    const placeholder = findAll(root, (node) => node.className === 'quality-ui__no-screenshot')[0]
    assert.ok(placeholder)
    assert.equal(placeholder.textContent, '无截图')
    assert.deepEqual(findAll(root, (node) => node.dataset.action).map((node) => node.dataset.action), ['details', 'details'])
  } finally {
    cleanup()
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  }
})

test('检查页按级别和屏幕筛选，返回先收起详情，定位和草稿只报告真实回执', async () => {
  const previousDocument = globalThis.document
  const { doc } = createDocument()
  globalThis.document = doc
  const root = doc.createElement('main')
  const issues = [
    { id: 'first', severity: 'medium', title: '控件尺寸', selector: 'main button', screen: '页面A' },
    { id: 'second', severity: 'high', title: '横向超出', screen: '页面B' },
  ]
  const events = []
  let back
  let finish
  const cleanup = mount(root, {
    report: { issues, layoutCheck: { status: 'partial', measured: 1, total: 2, message: '页面B未测' } },
    callbacks: {
      registerSystemBackHandler(listener) { back = listener; return () => { back = null } },
      onLocateIssue(payload) { events.push(payload); return false },
      onAddToChatDraft(payload) { events.push(payload); return new Promise((resolve) => { finish = resolve }) },
      onRecheck() { return { status: 'complete', issues: [] } },
    },
  })
  const container = root.children[0]
  const all = (key, value) => findAll(root, (node) => node.dataset[key] === value)
  const click = (key) => container.listeners.get('click')[0]({ target: all('action', key)[0] })
  const filter = (key, value) => {
    const target = all('filter', key)[0]
    target.value = value
    container.listeners.get('change')[0]({ target })
  }
  const feedback = () => findAll(root, (node) => node.className === 'quality-ui__feedback')[0]
  try {
    assert.match(findAll(root, (node) => node.tagName === 'summary')[0].textContent, /本机布局已测 1\/2 屏（部分未测）/u)
    assert.deepEqual(all('action', 'draft').map((node) => node.dataset.issueId), ['second', 'first'])
    filter('severity', 'medium')
    assert.deepEqual(all('action', 'draft').map((node) => node.dataset.issueId), ['first'])
    filter('screen', '页面B')
    assert.equal(all('action', 'draft').length, 0)
    click('clear-filters')
    filter('screen', '页面A')
    click('details')
    assert.equal(all('action', 'close-detail').length, 1)
    assert.equal(back(), true)
    assert.equal(back(), false)
    assert.equal(all('action', 'close-detail').length, 0)
    click('locate')
    await Promise.resolve()
    assert.equal(feedback().dataset.tone, 'error')
    assert.match(feedback().textContent, /未完成/u)
    click('draft')
    assert.equal(all('action', 'draft')[0].disabled, true)
    click('draft')
    assert.deepEqual(events.map((payload) => payload.action), ['locate', 'draft'])
    assert.equal(events[1].issue, issues[0])
    finish({ ok: true, message: '草稿已写入，未发送。' })
    await Promise.resolve()
    assert.equal(feedback().textContent, '草稿已写入，未发送。')
    click('recheck')
    await Promise.resolve()
    assert.equal(all('action', 'draft').length, 0)
    assert.equal(findAll(root, (node) => node.textContent === '本次检查未发现问题').length, 1)
  } finally {
    cleanup()
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  }
  assert.equal(back, null)
})

test('布局与静态结果按屏幕 ID 合并，同名不同 ID 可以分别筛选', () => {
  const previousDocument = globalThis.document
  const { doc } = createDocument()
  globalThis.document = doc
  const root = doc.createElement('main')
  const cleanup = mount(root, { issues: [
    { id: 'static-1', screenId: 'a', screen: '首页' },
    { id: 'layout-1', screenId: 'a', screen: '首页 · 390×844' },
    { id: 'static-2', screenId: 'b', screen: '首页' },
  ] })
  try {
    assert.equal(findAll(root, (node) => node.className === 'quality-ui__summary-value').at(-1).textContent, '2')
    const target = findAll(root, (node) => node.dataset.filter === 'screen')[0]
    assert.equal(target.children.length, 3)
    target.value = target.children[1].value
    root.children[0].listeners.get('change')[0]({ target })
    assert.deepEqual(findAll(root, (node) => node.className === 'quality-ui__issue-card').map((node) => node.dataset.issueId), ['static-1', 'layout-1'])
  } finally {
    cleanup()
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  }
})

test('无快照不能判为通过，只有可导航时才显示打开项目', async () => {
  const previousDocument = globalThis.document
  const { doc } = createDocument()
  globalThis.document = doc
  const root = doc.createElement('main')
  const report = { snapshotStatic: { available: false }, browserCheck: { status: 'not-run' }, issues: [] }
  const destinations = []
  const actions = () => findAll(root, (node) => node.dataset.action === 'project')
  let cleanup = mount(root, { report })
  try {
    assert.equal(actions().length, 0)
    assert.ok(findAll(root, (node) => node.textContent === '尚未执行快照静态检查').length)
    cleanup()
    cleanup = mount(root, { report, navigate(id) { destinations.push(id) } })
    root.children[0].listeners.get('click')[0]({ target: actions()[0] })
    await Promise.resolve()
    assert.deepEqual(destinations, ['project'])
  } finally {
    cleanup()
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  }
})
