import assert from 'node:assert/strict'
import test from 'node:test'
import { createLibrary } from '../src/ui/studio-library.mjs'
import { colorsOf, importImage, makeReference, replacement, safePreview, sampleColors } from '../src/ui/studio-library-data.mjs'

const webp = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const svg = body => 'data:image/svg+xml;base64,' + btoa(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">${body}</svg>`)
const icon = svg('<path d="M1 1h2v2z"/>')
const file = () => new File([Uint8Array.from(atob(png.split(',')[1]), c => c.charCodeAt(0))], 'private.png', { type: 'image/png' })
const flush = () => new Promise(resolve => setImmediate(resolve))

function fixtures() {
  const data = {
    style: Array.from({ length: 20 }, (_, index) => ({ id: `s${index}`, zh: `排版${index}`, c: { bg: index ? '#ffffff' : '#000000', primary: '#ff9900' }, w: 680 })),
    'embedded-style': [], frame: [], font: [], material: [],
    photo: [{ id: 'sky', alt: '天空' }, { id: 'broken', alt: '无图片' }],
    icon: [{ id: 'sun', zh: '太阳', set: 'test', weight: 'bold' }],
    motion: [{ id: 'fly', zh: '滑入', play: 'drag', needs: 'css', prompt: '向上平移' }],
  }
  const indices = { style: 'styles', 'embedded-style': 'styles', frame: 'frames', font: 'fonts-index', material: 'materials-index', photo: 'photos-index', icon: 'icons-index', motion: 'motion' }
  const collections = {}
  const result = { 'manifest.json': { upstream: { name: 'test' }, collections }, 'icon-previews.json': { sun: icon }, 'photo-previews.json': { 'photo:sky': webp, 'photo:broken': 'https://invalid.example/image' }, 'design-previews.json': { 'style:s0': webp }, 'component-previews.json': { 'motion:fly': webp } }
  for (const [type, rows] of Object.entries(data)) {
    const index = `${indices[type]}.json`
    collections[type] = { index, entries: type, license: 'test' }
    result[index] ||= {}
    result[index][type] = rows
  }
  return result
}

function createNode(tag, ownerDocument) {
  const node = Object.assign(new EventTarget(), {
    tag, ownerDocument, dataset: {}, style: {}, children: [], textContent: '', scrollTop: 0,
    setAttribute(key, value) { this[key] = value },
    append(...children) { this.children.push(...children) },
    replaceChildren(...children) { this.children = children },
    click() { if (!this.disabled) this.dispatchEvent(new Event('click')) },
    change(value, type = 'change') { this.value = value; this.dispatchEvent(new Event(type)) },
    all() { return [this, ...this.children.flatMap(child => child.all())] },
  })
  if (tag === 'img') {
    node.decode = async () => {}
    node.naturalHeight = node.naturalWidth = 1
    Object.defineProperty(node, 'src', { set(value) { this.url = value; queueMicrotask(() => this.dispatchEvent(new Event('load'))) }, get() { return this.url } })
  }
  if (tag === 'canvas') {
    node.getContext = () => ({ drawImage() {}, getImageData: () => ({ data: [255, 0, 0, 255] }) })
    node.toDataURL = type => type === 'image/png' ? png : webp
  }
  return node
}

function setup(t, options = {}) {
  const data = fixtures()
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { pathname } = new URL(url)
    const name = pathname.split('/').at(-1)
    assert.match(pathname, /\/src\/assets\/data\/[a-z-]+\.json$/)
    assert.equal(init.credentials, 'same-origin')
    requests.push(name)
    if (options.load) await options.load(name)
    return { ok: !!data[name], json: async () => data[name] }
  })
  const state = { sessionId: 'test', workspace: '/synthetic', refs: [], items: [] }
  const notices = [], prompts = [], swaps = [], panels = []
  const doc = { createElement: tag => createNode(tag, doc) }
  const host = createNode('div', doc)
  let release
  const close = () => { release?.(); host.replaceChildren() }
  const library = createLibrary({
    state: () => state, sheet(title, dispose) { close(); release = dispose; return host }, close,
    notice: text => notices.push(text), addRef: ref => state.refs.push(ref), navigate: id => panels.push(id),
    compose(text) { prompts.push(text); close() }, replace(url) { swaps.push(url); close() },
  })
  t.after(() => library.destroy())
  const get = label => host.all().find(node => node['aria-label'] === label)
  const click = async label => { assert.ok(get(label), label); get(label).click(); await flush() }
  const open = async panel => { library.open(panel); await flush() }
  return { library, state, host, get, click, open, close, notices, prompts, swaps, requests, panels }
}

test('色板采样忽略透明像素、按频次聚类；组合保留四项且不超过 2000 字', () => {
  assert.deepEqual(sampleColors([0, 0, 1, 255, 255, 255, 255, 0, 0, 0, 3, 255, 255, 0, 0, 255]), ['#000002', '#FF0000'])
  assert.deepEqual(colorsOf({ c: { primary: 'url(bad)', text: '#001122' } }), [['正文', '#001122']])
  const rows = Array.from({ length: 4 }, (_, i) => ({ item: { title: `动效${i}`, type: 'motion', id: 'm'.repeat(60), prompt: 'a'.repeat(800) }, strength: 'strong', role: 'motion', scope: 'page' }))
  const { label, description } = makeReference(rows)
  assert.match(label, /组合 4/)
  assert.ok(description.length <= 2000)
  assert.match(description, /4\. 交互动效/)
})

test('只允许限额内有效位图与内嵌形状图标，阻断网络、伪装文件、任意 SVG 和非位图用途', async () => {
  assert.ok(safePreview(webp) && safePreview(png) && safePreview(icon, true))
  assert.ok(!safePreview(icon) && !safePreview(png, true))
  for (const value of ['https://invalid.example', 'data:text/html,hi', 'data:image/webp;base64,AAAA', png.slice(0, 42), 'data:image/png;base64,' + 'A'.repeat(273072)]) assert.equal(safePreview(value), false)
  for (const body of ['<script/>', '<image/>', '<path d="M0 0" onload="x()"/>']) assert.equal(safePreview(svg(body), true), false)
  await assert.rejects(replacement(null, { type: 'style' }, webp))
  for (const image of [new File(['x'], 'a.svg', { type: 'image/png' }), new File(['abc'], 'a.jpg', { type: 'image/jpeg' }), { name: 'a.png', type: 'image/png', size: 1024 ** 2 + 1 }]) {
    await assert.rejects(importImage({}, image, 0, new AbortController().signal))
  }
})

test('原地分页、深浅筛选、搜索、收藏、最近；只取配色并写入 AI 但不添加参考', async t => {
  const { open, click, get, state, prompts, requests } = setup(t)
  await open('gallery')
  assert.ok(!requests.includes('icon-previews.json'))
  await click('下一页')
  assert.ok(get('查看排版19'))
  await click('上一页')
  get('筛选分类').change('dark')
  assert.ok(get('查看排版0') && !get('查看排版1'))
  get('搜风格、配色、排版').change('不存在', 'input')
  await click('查看全部')
  await click('收藏排版0')
  await click('收藏')
  assert.ok(!get('查看排版1'))
  await click('查看排版0')
  assert.equal(get('作用范围').disabled, true)
  await click('返回')
  await click('最近')
  await click('查看排版0')
  get('参考内容').change('palette')
  get('强度').change('strong')
  await click('写入 AI 输入框')
  assert.equal(state.refs.length, 0)
  assert.match(prompts[0], /只取配色.*主要依据.*当前页面.*#ff9900/)
  assert.doesNotMatch(prompts[0], /680|data:image/)
})

test('层级与动效混用、重设局部范围、移除、去重、限额和选区失效', async t => {
  const { open, click, get, state, notices } = setup(t)
  state.items.push({ tag: 'p' })
  await open('gallery')
  await click('查看排版0')
  get('参考内容').change('hierarchy')
  get('作用范围').change('similar')
  await click('加入组合')
  await click('动效')
  get('筛选分类').change('drag')
  await click('查看滑入')
  await click('播放 / 重播')
  assert.equal(state.refs.length, 0)
  await click('加入组合')
  await click('编辑滑入')
  get('强度').change('light')
  await click('更新组合')
  await click('加入参考')
  assert.equal(state.refs.length, 1)
  assert.match(state.refs[0].description, /信息层级.*同类元素.*680[\s\S]*交互动效.*点缀.*向上平移/)
  assert.doesNotMatch(state.refs[0].description, /#ff9900/)
  await click('加入参考')
  assert.match(notices.pop(), /已附加/)
  await click('移除滑入')
  state.items = []
  await click('加入参考')
  assert.match(notices.pop(), /选中元素/)
  state.items = [{}]
  state.refs = Array(6).fill(state.refs[0])
  await click('加入参考')
  assert.match(notices.pop(), /最多附加 6/)
})

test('指定素材：先选素材再选目标、有选区直接替换、缺图禁用、图标转 PNG', async t => {
  const { open, click, get, state, swaps } = setup(t)
  await open('assets')
  await click('查看无图片')
  assert.equal(get('选目标替换').disabled, true)
  await click('返回')
  await click('查看天空')
  await click('加入参考')
  assert.match(state.refs[0].description, /指定素材.*sky.*#FF0000.*非实拍/)
  await click('选目标替换')
  state.items = [{}]
  await open('assets')
  get('筛选分类').change('icon')
  await click('查看太阳')
  await click('在预览中替换')
  assert.deepEqual(swaps, [webp, png])
})

test('导入图仅驻留当前会话；参考不含路径、文件名、原图和标签，切换会话旧按钮失效', async t => {
  const { open, host, click, get, state, panels, requests } = setup(t)
  await open('references')
  const picker = host.all().find(node => node.type === 'file')
  picker.files = [file()]
  picker.change('file')
  await flush()
  get('视觉备注').change('<b>主次</b>', 'input')
  await click('加入组合')
  await click('加入参考')
  assert.match(state.refs[0].description, /主次/)
  assert.doesNotMatch(state.refs[0].description, /<|>|data:image|private.png|synthetic/)
  assert.deepEqual(requests, [])
  const old = get('打开参考文件管理')
  state.sessionId = 'another'
  old.click()
  assert.deepEqual(panels, [])
  await open('references')
  assert.equal(get('编辑参考图 1'), undefined)
  await click('打开参考文件管理')
  assert.deepEqual(panels, ['references'])
})

test('加载失败可重试，迟到的图片与旧页事件不能覆盖新页或跨关闭触发', async t => {
  let first = true, finish
  const wait = new Promise(resolve => { finish = resolve })
  const { open, host, library, click, get, close, prompts } = setup(t, { load(name) {
    if (first) { first = false; throw new Error('synthetic') }
    if (name === 'design-previews.json') return wait
  } })
  await open('gallery')
  await click('重试')
  await click('查看排版0')
  const stale = get('写入 AI 输入框')
  await click('素材')
  finish()
  await flush()
  assert.ok(get('查看天空'))
  close()
  stale.click()
  assert.deepEqual(prompts, [])
  library.destroy()
  await open('motion')
  assert.equal(host.children.length, 0)
})
