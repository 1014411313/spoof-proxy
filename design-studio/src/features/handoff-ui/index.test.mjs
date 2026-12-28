import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'

import { mount, FRAMEWORK_OPTIONS } from './index.mjs'

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

function mockElement(tagName = 'DIV') {
  const attributes = new Map()
  const node = {
    tagName: tagName.toUpperCase(),
    children: [],
    dataset: {},
    style: {},
    _text: '',
    className: '',
    disabled: false,
    value: '',
    files: [],
    listeners: new Map(),
    get firstChild() { return this.children[0] || null },
    get textContent() { return this._text + this.children.map((child) => child.textContent || '').join('') },
    set textContent(value) { this._text = String(value ?? ''); this.children = [] },
    append(...children) { this.children.push(...children); children.forEach((child) => { if (child && typeof child === 'object') child.parentElement = this }) },
    appendChild(child) { this.append(child) },
    removeChild(child) { this.children = this.children.filter((item) => item !== child); return child },
    remove() { if (this.parentElement) this.parentElement.removeChild(this) },
    setAttribute(name, value) { attributes.set(name, String(value)) },
    getAttribute(name) { return attributes.get(name) || null },
    addEventListener(name, callback) { const current = this.listeners.get(name) || []; current.push(callback); this.listeners.set(name, current) },
    dispatchEvent(event) { for (const callback of this.listeners.get(event.type) || []) callback(event); return true },
    querySelector(selector) { return descendants(this).find((item) => matches(item, selector)) || null },
    querySelectorAll(selector) { return descendants(this).filter((item) => matches(item, selector)) },
  }
  return node
}

function descendants(root) {
  return root.children.flatMap((child) => [child, ...descendants(child)])
}

function matches(node, selector) {
  if (selector.startsWith('[data-handoff-ui=')) return node.dataset?.handoffUi === 'true'
  if (selector.includes('handoff-ui__destination-label')) return node.className?.includes('handoff-ui__destination-label')
  if (selector.includes('handoff-ui__badge')) return node.className?.includes('handoff-ui__badge')
  if (selector.includes('handoff-ui__unverified-copy')) return node.className?.includes('handoff-ui__unverified-copy')
  if (selector.includes('handoff-ui__screen-tab')) return node.className?.includes('handoff-ui__screen-tab')
  if (selector.includes('handoff-ui__check-row')) return node.className?.includes('handoff-ui__check-row')
  return false
}

function mockDocument() {
  const doc = {
    defaultView: { CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init.detail } } },
    createElement(tagName) {
      const node = mockElement(tagName)
      node.ownerDocument = doc
      if (String(tagName).toLowerCase() === 'canvas') {
        node._bitmap = null
        node.getContext = () => ({
          drawImage(bitmap) { node._bitmap = bitmap },
          getImageData(width, height) {
            const data = node._bitmap?.pixel || new Uint8ClampedArray(width * height * 4)
            return { data: new Uint8ClampedArray(data) }
          },
          createImageData(width, height) { return { data: new Uint8ClampedArray(width * height * 4) } },
          putImageData(imageData) { node._output = imageData.data },
        })
        node.toDataURL = () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
      }
      return node
    },
    createTextNode(value) { return { textContent: String(value), parentElement: null } },
  }
  return doc
}

function setup(context = {}) {
  const doc = mockDocument()
  const root = mockElement()
  root.ownerDocument = doc
  const unmount = mount(root, context)
  const app = root.children.find((child) => child.className === 'handoff-ui')
  return { root, app, unmount }
}

function buttonByAction(root, value) {
  return descendants(root).find((node) => node.dataset?.action === value)
}

function click(button) {
  assert.ok(button)
  const callbacks = button.listeners?.get('click') || []
  return callbacks[0]?.({ currentTarget: button })
}

function pngFile(name = 'local.png', type = 'image/png') {
  const encoded = PNG.slice('data:image/png;base64,'.length)
  const binary = atob(encoded)
  const bytes = Uint8Array.from(binary, (value) => value.charCodeAt(0))
  return new File([bytes], name, { type })
}

function findByClass(root, className) {
  return descendants(root).find((node) => node.className === className)
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

test('export 提供 9 个目标框架与 mount teardown', () => {
  assert.equal(FRAMEWORK_OPTIONS.length, 9)
  assert.deepEqual(FRAMEWORK_OPTIONS.map((option) => option.id), ['react', 'vue', 'next', 'html', 'flutter', 'uniapp', 'weapp', 'lvgl', 'qml'])
  const { root, app, unmount } = setup()
  assert.ok(app)
  assert.match(app.textContent, /交接清单/)
  unmount()
  assert.equal(root.children.length, 0)
})

test('初始缺少截图和编译环境时标记未验证，不伪报通过', () => {
  const { app } = setup({ screens: [{ id: 'home', title: '首页', sourcePath: 'home.html', route: '/' }] })
  const content = descendants(app).map((node) => node.textContent).join(' ')
  assert.match(content, /未验证/)
  assert.match(content, /缺少参考截图/)
  assert.match(content, /未检测编译\/运行环境/)
})

test('从宿主安全画面接口自动列出当前屏幕但不伪造 PNG 或比较结果', async () => {
  const { app, unmount } = setup({
    workspace: '/work/design',
    contextKey: 'ctx-1',
    sessionId: 'session-1',
    aicode: { context: async () => ({ workspace: '/work/design', contextKey: 'ctx-1', sessionId: 'session-1', visible: true }) },
    getExportScreens: () => [{ id: 'home', title: '首页', width: 390, height: 844 }],
    renderPreviewPng: () => PNG,
  })
  await flush()
  await flush()
  assert.ok(descendants(app).some((node) => node.dataset?.screenId === 'home'))
  assert.equal(descendants(app).some((node) => node.className === 'handoff-ui__preview-frame' && node.children.some((child) => child.tagName === 'IMG')), false)
  assert.match(descendants(app).map((node) => node.textContent).join(' '), /当前安全预览 PNG/u)
  unmount()
})

test('目标目录输入更新摘要文案且不依赖动态 dataset 属性', () => {
  const { app } = setup({ directory: '/old/path' })
  const input = descendants(app).find((node) => node.className === 'handoff-ui__input')
  assert.ok(input)
  input.value = '/new/path'
  input.listeners.get('input')[0]()
  assert.match(descendants(app).map((node) => node.textContent).join(' '), /\/new\/path/)
})

test('生成 callback 收到目标与目录并可刷新完整清单', async () => {
  let received
  const { app } = setup({
    framework: 'vue',
    directory: '/tmp/new-ui',
    onGenerate: async (payload) => {
      received = payload
      return { document: { title: '生成后的交接', project: { target: 'vue', destination: '/tmp/new-ui' }, screens: [{ id: 'home', title: '首页', source: { path: 'home.html' }, output: { route: '/' } }] } }
    },
  })
  await click(buttonByAction(app, 'generate'))
  assert.equal(received.action, 'generate')
  assert.equal(received.target, 'vue')
  assert.equal(received.directory, '/tmp/new-ui')
  assert.match(descendants(app).map((node) => node.textContent).join(' '), /首页/)
  assert.match(descendants(app).map((node) => node.textContent).join(' '), /交接已生成/)
})

test('工作台无页面不发空清单，缺少会话给出说明，未收到交接报告不冒报完成', async () => {
  let sent = 0
  const routes = []
  const panel = {
    panelId: 'handoff', workspace: '/work', contextKey: 'ctx',
    navigate: (id) => routes.push(id),
    onGenerate: () => { sent++; return { accepted: true } },
  }
  const empty = setup(panel)
  assert.equal(buttonByAction(empty.app, 'generate').disabled, true)
  await click(buttonByAction(empty.app, 'generate'))
  assert.equal(sent, 0)
  await click(descendants(empty.app).find((node) => node.textContent === '去项目打开网页'))
  assert.deepEqual(routes, ['project'])
  empty.unmount()
  const screens = [{ id: 'home', title: '首页' }]
  const noSession = setup({ ...panel, screens, onGenerate: undefined })
  assert.match(noSession.app.textContent, /有效会话/)
  assert.equal(buttonByAction(noSession.app, 'generate').disabled, true)
  assert.equal(buttonByAction(noSession.app, 'compare-screen'), undefined)
  assert.equal(buttonByAction(noSession.app, 'compare'), undefined)
  noSession.unmount()
  const active = setup({ ...panel, screens })
  assert.match(buttonByAction(active.app, 'generate').textContent, /发给助手/)
  await click(buttonByAction(active.app, 'generate'))
  assert.equal(sent, 1)
  assert.match(active.app.textContent, /尚未收到新的逐页报告/)
  assert.doesNotMatch(active.app.textContent, /交接已生成|比较完成/)
  active.unmount()
})

test('queued callback 只提示等待，不伪造交接报告或已验证结果', async () => {
  const { app } = setup({
    buildAvailable: true,
    screens: [{ id: 'home', title: '首页', source: { path: 'home.html' }, route: '/' }],
    onGenerate: async () => ({ status: 'queued', accepted: true, service: 'ai-session' }),
  })
  await click(buttonByAction(app, 'generate'))
  const content = descendants(app).map((node) => node.textContent).join(' ')
  const notice = descendants(app).find((node) => node.className === 'handoff-ui__notice')
  const score = descendants(app).find((node) => node.className === 'handoff-ui__score-line')
  assert.equal(notice?.dataset.kind, 'info')
  assert.equal(notice?.textContent, '已提交到当前AiCode会话，等待AI完成；本面板尚无新交接报告')
  assert.match(content, /首页/)
  assert.match(content, /尚无可验证结果/)
  assert.match(content, /等待比较结果后显示差异区域/)
  assert.equal(score?.textContent, '—像素差异')
  assert.doesNotMatch(content, /交接已生成|比较完成，报告已刷新/)
  assert.equal(buttonByAction(app, 'generate')?.disabled, false)
})

test('callback 失败仍显示 error notice 并清除 busy 状态', async () => {
  const { app } = setup({
    onGenerate: async () => { throw new Error('network unavailable') },
  })
  await click(buttonByAction(app, 'generate'))
  const notice = descendants(app).find((node) => node.className === 'handoff-ui__notice')
  assert.equal(notice?.dataset.kind, 'error')
  assert.equal(notice?.getAttribute('role'), 'alert')
  assert.equal(notice?.textContent, '生成失败：network unavailable')
  assert.equal(buttonByAction(app, 'generate')?.disabled, false)
})

test('再次比较 callback 接收单屏并将图片、差异数值和 boxes 渲染出来', async () => {
  let received
  const { app } = setup({
    target: 'react',
    buildAvailable: true,
    screens: [{ id: 'home', title: '首页', source: { path: 'home.html' }, route: '/' }],
    onCompare: async (payload) => {
      received = payload
      return { data: { r: { pct: 2.5, jpg: new Uint8Array([255, 216, 255]), boxes: [{ x: 4, y: 10, w: 40, h: 28, impl: '按钮偏低' }] } } }
    },
  })
  await click(buttonByAction(app, 'compare-screen'))
  const content = descendants(app).map((node) => node.textContent).join(' ')
  assert.equal(received.action, 'compare-screen')
  assert.equal(received.screenId, 'home')
  assert.match(content, /2\.50%/)
  assert.match(content, /按钮偏低/)
  assert.match(content, /4, 10, 40 × 28/)
})

test('LVGL 与 QML 只显示能力说明，不伪造桌面比较按钮', () => {
  for (const target of ['lvgl', 'qml']) {
    const { app } = setup({ target, screens: [{ id: 'panel', title: '面板' }] })
    assert.equal(buttonByAction(app, 'compare-screen'), undefined)
    assert.equal(buttonByAction(app, 'compare'), undefined)
    assert.match(descendants(app).map((node) => node.textContent).join(' '), /手机端不提供桌面热比较/u)
  }
})

test('屏幕清单使用合法 DOM 标签，不把 CSS class 当作 tagName', () => {
  const { app } = setup({ screens: [{ id: 'home', title: '首页', source: { path: 'home.html' }, route: '/' }] })
  assert.ok(descendants(app).every((node) => !/[ _]/u.test(node.tagName || '')))
  assert.ok(descendants(app).some((node) => node.className === 'handoff-ui__check-dot'))
})

test('本机图片对比读取安全 PNG 与用户主动选择的 PNG 并展示真实差异', async () => {
  const originalBitmap = globalThis.createImageBitmap
  let bitmapCalls = 0
  globalThis.createImageBitmap = async () => {
    bitmapCalls += 1
    const pixel = bitmapCalls === 1 ? [12, 12, 12, 255] : [220, 40, 40, 255]
    return { width: 1, height: 1, pixel: Uint8ClampedArray.from(pixel), close() {} }
  }
  let current = { workspace: '/work/design', contextKey: 'ctx-1', sessionId: 'session-1', visible: true }
  const calls = []
  try {
    const { app, unmount } = setup({
      workspace: current.workspace,
      contextKey: current.contextKey,
      sessionId: current.sessionId,
      aicode: { context: async () => ({ ...current }) },
      screens: [{ id: 'home', title: '首页', width: 1, height: 1 }],
      getExportScreens() { calls.push('getExportScreens'); return [{ id: 'home', title: '首页', width: 1, height: 1 }] },
      renderPreviewPng(id, signal) { calls.push(['renderPreviewPng', id, signal?.aborted]); return PNG },
    })
    const input = findByClass(app, 'handoff-ui__local-file')
    assert.ok(input)
    input.files = [pngFile()]
    await input.listeners.get('change')[0]()
    const compare = buttonByAction(app, 'compare-local')
    assert.ok(compare)
    assert.equal(compare.disabled, false)
    await click(compare)
    const content = descendants(app).map((node) => node.textContent).join(' ')
    assert.match(content, /已完成真实像素比较/u)
    assert.match(content, /像素差异：1\/1（100\.00%）/u)
    assert.ok(findByClass(app, 'handoff-ui__local-compare-result'))
    assert.ok(findByClass(app, 'handoff-ui__local-compare-previews'))
    assert.ok(calls.includes('getExportScreens'))
    assert.ok(calls.some((call) => Array.isArray(call) && call[0] === 'renderPreviewPng' && call[1] === 'home'))
    unmount()
  } finally {
    if (originalBitmap) globalThis.createImageBitmap = originalBitmap
    else delete globalThis.createImageBitmap
  }
})

test('本机图片格式和大小受限时显示明确错误且不发起像素比较', async () => {
  const originalBitmap = globalThis.createImageBitmap
  let bitmapCalls = 0
  globalThis.createImageBitmap = async () => {
    bitmapCalls += 1
    return { width: 1, height: 1, pixel: Uint8ClampedArray.from([1, 1, 1, 255]), close() {} }
  }
  try {
    const { app, unmount } = setup({
      workspace: '/work/design',
      contextKey: 'ctx-1',
      sessionId: 'session-1',
      aicode: { context: async () => ({ workspace: '/work/design', contextKey: 'ctx-1', sessionId: 'session-1', visible: true }) },
      screens: [{ id: 'home', title: '首页', width: 1, height: 1 }],
      getExportScreens: () => [{ id: 'home', title: '首页', width: 1, height: 1 }],
      renderPreviewPng: () => PNG,
    })
    const input = findByClass(app, 'handoff-ui__local-file')
    input.files = [new File([new Uint8Array([1, 2, 3])], 'wrong.webp', { type: 'image/webp' })]
    await input.listeners.get('change')[0]()
    assert.match(descendants(app).map((node) => node.textContent).join(' '), /仅支持用户主动选择的 PNG 或 JPEG/u)
    assert.equal(bitmapCalls, 0)
    input.files = [new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'huge.png', { type: 'image/png' })]
    await input.listeners.get('change')[0]()
    assert.match(descendants(app).map((node) => node.textContent).join(' '), /超过 8 MiB/u)
    assert.equal(bitmapCalls, 0)
    unmount()
  } finally {
    if (originalBitmap) globalThis.createImageBitmap = originalBitmap
    else delete globalThis.createImageBitmap
  }
})

test('本机图片比较在 workspace 上下文变化时停止且不生成差异', async () => {
  const originalBitmap = globalThis.createImageBitmap
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, pixel: Uint8ClampedArray.from([1, 1, 1, 255]), close() {} })
  let current = { workspace: '/work/design', contextKey: 'ctx-1', sessionId: 'session-1', visible: true }
  try {
    const { app, unmount } = setup({
      workspace: current.workspace,
      contextKey: current.contextKey,
      sessionId: current.sessionId,
      aicode: { context: async () => ({ ...current }) },
      screens: [{ id: 'home', title: '首页', width: 1, height: 1 }],
      getExportScreens: () => [{ id: 'home', title: '首页', width: 1, height: 1 }],
      renderPreviewPng: () => PNG,
    })
    const input = findByClass(app, 'handoff-ui__local-file')
    input.files = [pngFile()]
    await input.listeners.get('change')[0]()
    current = { ...current, contextKey: 'ctx-2' }
    await click(buttonByAction(app, 'compare-local'))
    const content = descendants(app).map((node) => node.textContent).join(' ')
    assert.match(content, /workspace、contextKey 或会话已变化/u)
    assert.equal(findByClass(app, 'handoff-ui__local-compare-result'), undefined)
    unmount()
  } finally {
    if (originalBitmap) globalThis.createImageBitmap = originalBitmap
    else delete globalThis.createImageBitmap
  }
})

test('响应式与降级策略使用独立断点，未添加溢出隐藏掩盖布局', async () => {
  const source = await readFile(new URL('./index.mjs', import.meta.url), 'utf8')
  assert.match(source, /@media \(max-width: 980px\)/)
  assert.match(source, /@media \(max-width: 760px\)/)
  assert.match(source, /@media \(max-width: 520px\)/)
  assert.match(source, /prefers-reduced-motion: reduce\), \(update: slow\)/)
  assert.doesNotMatch(source, /overflow-x:\s*hidden/)
})
