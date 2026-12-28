import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_DEVICES, normalizeDevices } from '../features/device-ui/index.mjs'
import { DEFAULT_PICKER_BRIDGE, packageWorkspacePreview } from '../preview-runtime/index.mjs'
import { createDevicePanelLoader, previewDimensions } from './device-panel-loader.mjs'

const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' data:",
  "style-src 'unsafe-inline' data:",
  'img-src data:',
  'font-src data:',
  'media-src data:',
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')
const safeSrcdoc = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${CSP}"><meta name="dsh-design" content="app 390x844"></head><body><main>Safe project preview</main><script data-aicode-preview-bridge>window.__AICODE_PREVIEW_CONFIG__={};${DEFAULT_PICKER_BRIDGE}</script></body></html>`
const validReady = Object.freeze({
  channel: 'aicode-design-studio',
  version: 1,
  type: 'preview:ready',
  payload: { viewport: { width: 390, height: 844 } },
})

class FakeView {
  constructor() {
    this.listeners = new Map()
    this.timers = new Map()
    this.nextTimer = 0
    this.MutationObserver = class {
      constructor(callback) { this.callback = callback; this.target = null }
      observe(target) { this.target = target; target._observers.add(this) }
      disconnect() { this.target?._observers.delete(this); this.target = null }
    }
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || new Set()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener)
  }

  setTimeout(callback, delay) {
    const id = ++this.nextTimer
    this.timers.set(id, { callback, delay })
    return id
  }

  clearTimeout(id) {
    this.timers.delete(id)
  }

  emit(type, event) {
    for (const listener of [...(this.listeners.get(type) || [])]) listener(event)
  }

  flushTimers() {
    const pending = [...this.timers.values()]
    this.timers.clear()
    for (const timer of pending) timer.callback()
  }
}

class FakeNode {
  constructor(tagName, document) {
    this.nodeType = 1
    this.tagName = tagName.toUpperCase()
    this.ownerDocument = document
    this.children = []
    this.childNodes = this.children
    this.attributes = new Map()
    this.listeners = new Map()
    this.dataset = Object.create(null)
    this.style = Object.create(null)
    this.className = ''
    this.hidden = false
    this.text = ''
    this.clientWidth = 240
    this.clientHeight = 440
    this.contentWindow = tagName.toLowerCase() === 'iframe' ? {} : null
  }

  get isConnected() {
    let node = this
    while (node.parentNode) node = node.parentNode
    return node.tagName === 'MAIN'
  }

  notifyMutation() {
    for (const observer of [...(this.ownerDocument?._observers || [])]) observer.callback([{ type: 'childList', target: this }])
  }

  append(...nodes) {
    for (const node of nodes) this.appendChild(node)
  }

  appendChild(node) {
    if (node.parentNode) node.remove()
    node.parentNode = this
    node.ownerDocument = this.ownerDocument
    this.children.push(node)
    this.notifyMutation()
    return node
  }

  insertBefore(node, reference) {
    if (!reference || !this.children.includes(reference)) return this.appendChild(node)
    if (node.parentNode) node.remove()
    node.parentNode = this
    node.ownerDocument = this.ownerDocument
    this.children.splice(this.children.indexOf(reference), 0, node)
    this.notifyMutation()
    return node
  }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null
    this.children.length = 0
    this.text = ''
    this.notifyMutation()
    this.append(...nodes)
  }

  remove() {
    if (!this.parentNode) return
    const siblings = this.parentNode.children
    const index = siblings.indexOf(this)
    if (index >= 0) siblings.splice(index, 1)
    const parent = this.parentNode
    this.parentNode = null
    parent.notifyMutation()
  }

  setAttribute(name, value) {
    this.attributes.set(String(name).toLowerCase(), String(value))
  }

  getAttribute(name) {
    return this.attributes.get(String(name).toLowerCase()) ?? null
  }

  hasAttribute(name) {
    return this.attributes.has(String(name).toLowerCase())
  }

  removeAttribute(name) {
    this.attributes.delete(String(name).toLowerCase())
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || new Set()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  click() {
    for (const listener of [...(this.listeners.get('click') || [])]) listener({ target: this })
  }

  set srcdoc(value) {
    this._srcdoc = String(value)
    this.setAttribute('srcdoc', this._srcdoc)
  }

  get srcdoc() {
    return this._srcdoc || ''
  }

  set textContent(value) {
    this.replaceChildren()
    this.text = String(value ?? '')
  }

  get textContent() {
    return this.text + this.children.map((child) => child.textContent).join('')
  }

  querySelector(selector) {
    const className = selector.startsWith('.') ? selector.slice(1) : ''
    const visit = (node) => {
      for (const child of node.children) {
        if (className && String(child.className).split(/\s+/).includes(className)) return child
        const nested = visit(child)
        if (nested) return nested
      }
      return null
    }
    return visit(this)
  }
}

function fixture() {
  const view = new FakeView()
  const document = {
    defaultView: view,
    _observers: new Set(),
    createElement(tagName) { return new FakeNode(tagName, document) },
  }
  const root = document.createElement('main')
  return { view, document, root }
}

function createLoader(mount = mountStub(), options = {}) {
  return createDevicePanelLoader({
    loadModule: async () => ({ mount, DEFAULT_DEVICES, normalizeDevices }),
    ...options,
  })
}

function mountStub() {
  return (root, context) => {
    const device = { id: 'screen-a', name: 'Screen A', width: 390, height: 844, kind: '手机', orientation: '竖屏' }
    const stage = root.ownerDocument.createElement('div')
    root.appendChild(stage)
    const preview = context.renderPreview(device, { container: stage, viewport: { width: 390, height: 844 } })
    if (preview?.then) return preview.then((node) => stage.appendChild(node))
    stage.appendChild(preview)
    return () => root.replaceChildren()
  }
}

function makeFrame(document, srcdoc) {
  const frame = document.createElement('iframe')
  frame.srcdoc = srcdoc
  return frame
}

function safePreviewNode(root) {
  const stage = root.children[0]
  return stage.children[0]
}

function createStore(initial) {
  let snapshot = initial
  const listeners = new Set()
  return {
    getState: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      listener(snapshot)
      return () => listeners.delete(listener)
    },
    publish(next) {
      snapshot = next
      for (const listener of [...listeners]) listener(snapshot)
    },
    listenerCount: () => listeners.size,
  }
}

function mountSubscribedStub(root, context) {
  const render = (snapshot) => {
    root.replaceChildren()
    const stage = root.ownerDocument.createElement('div')
    root.appendChild(stage)
    const device = snapshot.devices.find((item) => item.id === 'screen-new') || snapshot.devices[0]
    const preview = context.renderPreview(device, { container: stage, viewport: { width: device.width, height: device.height } })
    if (preview?.then) return preview.then((node) => stage.appendChild(node))
    stage.appendChild(preview)
  }
  render(context.getState())
  const unsubscribe = context.subscribe((snapshot) => { void render(snapshot) })
  return () => {
    unsubscribe()
    root.replaceChildren()
  }
}

function findStatus(preview) {
  return preview.querySelector('.device-ui__safe-preview-status')
}

function findAction(preview, label) {
  const status = findStatus(preview)
  const visit = (node) => {
    for (const child of node.children) {
      if (child.tagName === 'BUTTON' && child.textContent === label) return child
      const found = visit(child)
      if (found) return found
    }
    return null
  }
  return visit(status)
}

test('previewDimensions 读取 dsh-size 并优先于 dsh-design 默认画幅', () => {
  assert.deepEqual(previewDimensions(`<html><head><meta name="dsh-design" content="app"><meta name="dsh-size" content="768x1024"></head></html>`), { width: 768, height: 1024 })
  assert.deepEqual(previewDimensions(`<html><head><meta name="dsh-design" content="app 390x844"></head></html>`), { width: 390, height: 844 })
  assert.deepEqual(previewDimensions(`<html><head><meta name="dsh-size" content="768 × 1024"></head></html>`), { width: 768, height: 1024 })
  assert.deepEqual(previewDimensions(`<html><head><meta name="dsh-design" content="phone 375"></head></html>`), { width: 375, height: 667 })
  assert.deepEqual(previewDimensions(`<html><head><meta name="dsh-design" content="app"><meta name="dsh-size" content="375"></head></html>`), { width: 375, height: 667 })
  assert.deepEqual(previewDimensions(`<html><head><meta name="dsh-design" content="tablet"></head></html>`), { width: 820, height: 1180 })
})

test('previewDimensions ignores comments, script text, body metadata, and invalid declarations', () => {
  assert.deepEqual(previewDimensions(`<!-- <meta name="dsh-size" content="320x568"> --><html><head><script>const fake = '<meta name="dsh-size" content="320x568">'</script></head><body><meta name="dsh-size" content="320x568"></body></html>`), { width: 393, height: 873 })
  assert.deepEqual(previewDimensions(`<html><head><meta name="dsh-size" content="99x40"></head></html>`), { width: 393, height: 873 })
  assert.deepEqual(previewDimensions(null), { width: 393, height: 873 })
  assert.deepEqual(previewDimensions(`<html><head><meta name="dsh-design" content="app"></head></html>`), { width: 393, height: 873 })
  assert.deepEqual(previewDimensions(`<html><head><meta name="dsh-size" content="393x852"></head></html>`), { width: 393, height: 852 })
  assert.deepEqual(previewDimensions(`<html><head><meta name="dsh-design" content="desktop windows"></head></html>`), { width: 1280, height: 800 })
})

test('loader accepts only host safe srcdoc and exposes no raw HTML renderer', async () => {
  const { view, root } = fixture()
  const loaded = await createLoader(mountStub())()
  const dispose = loaded.mount(root, { getCurrentPreviewHtml: () => safeSrcdoc, screens: [] })
  const preview = safePreviewNode(root)
  const frame = preview.children[0]
  assert.equal(frame.tagName, 'IFRAME')
  assert.equal(frame.getAttribute('sandbox'), 'allow-scripts')
  assert.equal(frame.getAttribute('referrerpolicy'), 'no-referrer')
  assert.equal(frame.hasAttribute('src'), false)
  assert.equal(frame.srcdoc, safeSrcdoc)
  assert.equal(preview.dataset.status, 'loading')
  assert.match(findStatus(preview).textContent, /收到对应沙盒的 ready 消息前/)
  const handler = [...view.listeners.get('message')][0]
  handler({ source: {}, origin: 'null', data: validReady })
  assert.equal(preview.dataset.status, 'loading')
  handler({ source: frame.contentWindow, origin: 'https://wrong.test', data: validReady })
  assert.equal(preview.dataset.status, 'loading')
  handler({ source: frame.contentWindow, origin: 'null', data: validReady })
  assert.equal(preview.dataset.status, 'ready')
  assert.match(findStatus(preview).textContent, /已确认沙盒渲染/)
  dispose()
  assert.equal(view.listeners.get('message').size, 0)
  assert.equal(frame.srcdoc, '')
  assert.equal(root.children.length, 0)
})

test('invalid preview stays explicit and project navigation remains available', async () => {
  const { root } = fixture()
  const navigations = []
  const loaded = await createLoader(mountStub())()
  const dispose = loaded.mount(root, {
    getCurrentPreviewHtml: () => '<script>globalThis.unsafe = true</script>',
    navigate: (target) => navigations.push(target),
  })
  const preview = safePreviewNode(root)
  assert.equal(preview.dataset.status, 'empty')
  assert.match(findStatus(preview).textContent, /没有可用的安全预览/)
  assert.ok(findAction(preview, '重新加载预览'))
  findAction(preview, '打开项目').click()
  await Promise.resolve()
  assert.deepEqual(navigations, ['project'])
  assert.equal(preview.children[0].srcdoc, '')
  dispose()
})

test('frame timeout and host CSP refusal never report successful rendering', async () => {
  const csp = fixture()
  const cspLoaded = await createLoader(mountStub())()
  const cspDispose = cspLoaded.mount(csp.root, { getCurrentPreviewHtml: () => safeSrcdoc })
  const cspPreview = safePreviewNode(csp.root)
  const blockedFrame = cspPreview.children[0]
  csp.view.emit('securitypolicyviolation', { effectiveDirective: 'frame-src' })
  assert.equal(cspPreview.dataset.status, 'error')
  assert.match(findStatus(cspPreview).textContent, /AiCode CSP 阻止了预览/)
  findAction(cspPreview, '重新加载预览').click()
  const retriedFrame = cspPreview.children[0]
  assert.notEqual(retriedFrame, blockedFrame)
  csp.view.emit('message', { source: blockedFrame.contentWindow, origin: 'null', data: validReady })
  assert.equal(cspPreview.dataset.status, 'loading')
  csp.view.emit('message', { source: retriedFrame.contentWindow, origin: 'null', data: validReady })
  assert.equal(cspPreview.dataset.status, 'ready')
  cspDispose()

  const timed = fixture()
  const timedLoaded = await createLoader(mountStub(), { previewReadyTimeoutMs: 1200 })()
  const timedDispose = timedLoaded.mount(timed.root, { getCurrentPreviewHtml: () => safeSrcdoc })
  const timedPreview = safePreviewNode(timed.root)
  timed.view.flushTimers()
  assert.equal(timedPreview.dataset.status, 'error')
  assert.match(findStatus(timedPreview).textContent, /未能确认沙盒预览/)
  timedDispose()
})

function staticFixture({ rejectFrame = false, pending = false } = {}) {
  const { view, document, root } = fixture()
  view.AbortController = AbortController
  view.CSSStyleSheet = class {}
  view.XMLSerializer = class { serializeToString() { return '<html/>' } }
  const images = []
  const create = document.createElement
  const html = {
    querySelectorAll: () => [],
    querySelector: () => ({ getAttribute: name => name === 'content' ? CSP : 'Content-Security-Policy', prepend() {} }),
  }
  document.createElement = tag => {
    const node = create(tag)
    if (tag === 'template') node.content = { ownerDocument: { createElement: name => name === 'html' ? html : {} } }
    if (tag === 'iframe' && rejectFrame) Object.defineProperty(node, 'srcdoc', { set() { throw new Error('不支持嵌入') } })
    if (tag === 'img') {
      images.push(node)
      node.naturalWidth = 390
      node.naturalHeight = 844
      Object.defineProperty(node, 'src', { set(value) {
        node.setAttribute('src', value)
        if (!pending) queueMicrotask(() => node.onload?.())
      } })
    }
    if (tag === 'canvas') {
      node.getContext = () => ({ fillRect() {}, drawImage() {}, getImageData: () => ({ data: new Uint32Array([0, 1]) }) })
      node.toDataURL = () => 'data:image/png;base64,AA=='
    }
    return node
  }
  return { root, view, images }
}

test('a host frame refusal renders only a read-only PNG; retry replaces it with a fresh sandbox', async () => {
  const { root, view, images } = staticFixture()
  const preview = await packageWorkspacePreview({ html: '<main>设备静态图</main>', entry: 'index.html' })
  const loaded = await createLoader()()
  const dispose = loaded.mount(root, { screens: [{ id: 'screen-a', preview }] })
  const panel = safePreviewNode(root)
  const frame = panel.children[0]
  view.emit('securitypolicyviolation', { effectiveDirective: 'frame-src', disposition: 'report', target: frame })
  view.emit('securitypolicyviolation', { effectiveDirective: 'frame-src', target: {} })
  view.emit('securitypolicyviolation', { effectiveDirective: 'default-src', blockedURI: 'data' })
  assert.equal(frame.parentNode, panel)
  assert.equal(images.length, 0)
  view.emit('securitypolicyviolation', { effectiveDirective: 'frame-src', target: frame })
  assert.equal(panel.dataset.status, 'loading')
  assert.equal(frame.srcdoc, '')
  assert.equal(frame.parentNode, null)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(panel.dataset.status, 'static')
  assert.match(findStatus(panel).textContent, /静态预览 · 仅查看/)
  const image = panel.children[0]
  assert.equal(image.tagName, 'IMG')
  assert.match(image.getAttribute('src'), /^data:image\/png;base64,/)
  assert.match(image.alt, /不可交互/)
  assert.equal(images[0].hasAttribute('src'), false)
  view.emit('message', { source: frame.contentWindow, origin: 'null', data: validReady })
  assert.equal(panel.dataset.status, 'static')
  findAction(panel, '重试嵌入').click()
  assert.equal(image.parentNode, null)
  assert.equal(image.hasAttribute('src'), false)
  const retry = panel.children[0]
  assert.equal(retry.getAttribute('sandbox'), 'allow-scripts')
  assert.equal(retry.srcdoc, preview.srcdoc)
  view.emit('message', { source: retry.contentWindow, origin: 'null', data: validReady })
  assert.equal(panel.dataset.status, 'ready')
  dispose()
  assert.equal(view.timers.size, 0)
})

test('a throwing srcdoc setter can still show a static image; disposal clears all sources', async () => {
  const { root, view, images } = staticFixture({ rejectFrame: true })
  const preview = await packageWorkspacePreview({ html: '<main>设备静态图</main>' })
  const loaded = await createLoader()()
  const dispose = loaded.mount(root, { getCurrentPreviewHtml: () => preview.srcdoc })
  const panel = safePreviewNode(root)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(panel.dataset.status, 'static')
  assert.equal(images.length, 2)
  dispose()
  assert.equal(view.timers.size, 0)
  assert.ok(images.every(image => !image.hasAttribute('src') && !image.parentNode))
})

test('an in-flight image is cancelled when the timed-out preview is unmounted', async () => {
  const { root, view, images } = staticFixture({ pending: true })
  const preview = await packageWorkspacePreview({ html: '<main>设备静态图</main>' })
  const loaded = await createLoader()()
  const dispose = loaded.mount(root, { getCurrentPreviewHtml: () => preview.srcdoc })
  const panel = safePreviewNode(root)
  view.flushTimers()
  assert.equal(panel.dataset.status, 'loading')
  assert.equal(images.length, 1)
  assert.match(images[0].getAttribute('src'), /^data:image\/svg\+xml/)
  dispose()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(images[0].hasAttribute('src'), false)
  assert.equal(images[0].onload, null)
  assert.equal(view.timers.size, 0)
  assert.equal(root.children.length, 0)
})

test('screens safe preview fallback is selected by screen id; unsafe renderer return is rejected', async () => {
  const { document, root } = fixture()
  const loaded = await createLoader(mountStub())()
  const dispose = loaded.mount(root, {
    screens: [{ id: 'screen-a', width: 390, height: 844, title: 'Screen A', preview: { kind: 'aicode-preview', sanitized: true, srcdoc: safeSrcdoc } }],
    renderPreview: (_device, { container }) => {
      const unsafe = document.createElement('iframe')
      unsafe.srcdoc = '<html><body>not safe</body></html>'
      container.appendChild(unsafe)
      return '<html>not safe</html>'
    },
  })
  const preview = safePreviewNode(root)
  assert.equal(preview.dataset.status, 'loading')
  assert.equal(preview.children[0].srcdoc, safeSrcdoc)
  assert.equal(preview.children[0].getAttribute('sandbox'), 'allow-scripts')
  dispose()
})

test('export screens provide device dimensions and retain their exact path and safe HTML', async () => {
  const { root } = fixture()
  const loaded = await createLoader(mountStub())()
  const dispose = loaded.mount(root, {
    getExportScreens: () => [{ id: 'screen-a', title: 'Screen A', width: 390, height: 844, path: 'pages/screen-a.html', html: safeSrcdoc }],
  })
  const preview = safePreviewNode(root)
  assert.equal(preview.children[0].srcdoc, safeSrcdoc)
  dispose()
})

test('multi-screen previews never fall back to a different screen id', async () => {
  const { root } = fixture()
  const loaded = await createLoader(mountStub())()
  const dispose = loaded.mount(root, {
    screens: [
      { id: 'screen-home', width: 390, height: 844, preview: { kind: 'aicode-preview', sanitized: true, srcdoc: safeSrcdoc } },
      { id: 'screen-profile', width: 412, height: 915, preview: { kind: 'aicode-preview', sanitized: true, srcdoc: safeSrcdoc.replace('390x844', '412x915') } },
    ],
    getCurrentPreviewSource: () => ({ id: 'screen-home', url: '/work/home.html' }),
    getCurrentPreviewHtml: () => safeSrcdoc,
  })
  const preview = safePreviewNode(root)
  assert.equal(preview.dataset.status, 'empty')
  assert.equal(preview.children[0].srcdoc, '')
  dispose()
})

test('多屏预设和自定尺寸按当前页取快照，静态图重试后链接与点选仍使用实际页 ID', async () => {
  const { root, view } = staticFixture()
  const home = await packageWorkspacePreview({ html: '<main>首页</main>', entry: 'home.html' })
  const order = await packageWorkspacePreview({ html: '<main>订单</main>', entry: 'order.html' })
  const screens = [{ id: 'home', preview: home }, { id: 'order', preview: order }]
  const preset = DEFAULT_DEVICES.find((device) => device.id === 'phone-390x844')
  const custom = { id: 'custom-411x891', name: '自定手机', width: 411, height: 891, source: 'custom' }
  const pickButton = root.ownerDocument.createElement('button')
  const messages = []
  let panel, source = { screenId: 'order' }
  const loaded = await createLoader((_root, context) => { panel = context })()
  const dispose = loaded.mount(root, {
    initialScreens: screens,
    selectedScreenId: 'home',
    getCurrentPreviewSource: () => source,
    onDevicePreviewMessage(id, data) { messages.push([id, data.type]); return true },
  })
  const render = (device) => root.appendChild(panel.renderPreview(device, { container: root, pickButton }))
  const navigate = (frame) => {
    const emit = (data) => view.emit('message', { source: frame.contentWindow, origin: 'null', data })
    emit(validReady)
    emit({ ...validReady, type: 'preview:navigate', payload: { url: 'next.html' } })
  }
  assert.equal(panel.getDeviceScreenId(preset), 'order')
  const preview = render(preset)
  const frame = preview.children[0]
  assert.equal(frame.srcdoc, order.srcdoc)
  view.emit('securitypolicyviolation', { effectiveDirective: 'frame-src', target: frame })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(preview.dataset.status, 'static')
  assert.equal(preview.children[0].tagName, 'IMG')
  assert.equal(pickButton.hidden, true)
  navigate(frame)
  assert.deepEqual(messages, [])
  source = { id: 'home' }
  findAction(preview, '重试嵌入').click()
  assert.equal(preview.children[0].srcdoc, home.srcdoc)
  navigate(preview.children[0])
  root.replaceChildren()
  source = { screenId: 'order' }
  assert.equal(panel.getDeviceScreenId(custom), 'order')
  const next = render(custom).children[0]
  assert.equal(next.srcdoc, order.srcdoc)
  assert.equal(next.style.width, '411px')
  assert.equal(next.style.height, '891px')
  navigate(next)
  next.contentWindow.postMessage = () => {}
  pickButton.click()
  view.emit('message', { source: next.contentWindow, origin: 'null', data: {
    ...validReady, type: 'element:select', payload: { element: { tag: 'main', text: '订单' } },
  } })
  assert.deepEqual(messages, [['home', 'preview:navigate'], ['order', 'preview:navigate'], ['order', 'element:select']])
  dispose()
})

test('预设跟随订阅的当前页，不猜测未指定的多页；失效或缺少快照的真实卡片不借用别页', async () => {
  const { root } = fixture()
  const home = { id: 'home', html: safeSrcdoc }
  const order = { id: 'order', html: safeSrcdoc.replace('Safe project preview', 'Order') }
  const store = createStore({ screens: [home, order] })
  let panel
  const loaded = await createLoader((_root, context) => { panel = context; return context.subscribe(() => {}) })()
  const dispose = loaded.mount(root, { designStore: store, getCurrentPreviewHtml: () => safeSrcdoc })
  const render = (device) => {
    root.replaceChildren()
    return root.appendChild(panel.renderPreview(device, { container: root }))
  }
  const preset = DEFAULT_DEVICES[0]
  const external = { ...preset, id: 'order', source: 'external' }
  assert.equal(render(preset).dataset.status, 'empty')
  store.publish({ selectedScreenId: 'order' })
  assert.equal(render(preset).children[0].srcdoc, order.html)
  store.publish({ selectedScreenId: 'home', screens: [home, { id: 'order', html: '<main>未封装</main>' }] })
  assert.equal(render(external).dataset.status, 'empty')
  store.publish({ screens: [home] })
  assert.equal(panel.getDeviceScreenId(external), '')
  assert.equal(render(external).dataset.status, 'empty')
  assert.equal(render(preset).children[0].srcdoc, home.html)
  store.publish({ currentPreviewSource: { id: 'removed' } })
  assert.equal(render(preset).dataset.status, 'empty')
  dispose()
})

test('subscribe refreshes screen dimensions and safe preview; stale ready and late dispose updates are ignored', async () => {
  const { root, view, document } = fixture()
  let currentHtml = safeSrcdoc
  const firstScreen = { id: 'screen-first', title: 'First screen', width: 390, height: 844, preview: { kind: 'aicode-preview', sanitized: true, srcdoc: safeSrcdoc } }
  const store = createStore({ screens: [firstScreen], focusedId: 'screen-first', selectedDeviceIds: ['screen-first'] })
  const loaded = await createLoader(mountSubscribedStub)()
  const dispose = loaded.mount(root, {
    screens: [firstScreen],
    designStore: store,
    getCurrentPreviewHtml: () => currentHtml,
  })
  const firstPreview = safePreviewNode(root)
  const firstFrame = firstPreview.children[0]
  assert.equal(firstFrame.srcdoc, safeSrcdoc)
  view.emit('message', { source: firstFrame.contentWindow, origin: 'null', data: validReady })
  assert.equal(firstPreview.dataset.status, 'ready')

  const nextSrcdoc = safeSrcdoc.replace('390x844', '412x915')
  currentHtml = ''
  const nextScreen = { id: 'screen-new', title: 'New screen', width: 412, height: 915, preview: { kind: 'aicode-preview', sanitized: true, srcdoc: nextSrcdoc } }
  store.publish({ screens: [nextScreen], focusedId: 'screen-new', selectedDeviceIds: ['screen-new'] })
  const nextPreview = safePreviewNode(root)
  const nextFrame = nextPreview.children[0]
  assert.equal(nextFrame.srcdoc, nextSrcdoc)
  assert.equal(nextPreview.dataset.status, 'loading')
  view.emit('message', { source: firstFrame.contentWindow, origin: 'null', data: validReady })
  assert.equal(nextPreview.dataset.status, 'loading')
  view.emit('message', { source: nextFrame.contentWindow, origin: 'null', data: validReady })
  assert.equal(nextPreview.dataset.status, 'ready')

  dispose()
  assert.equal(store.listenerCount(), 0)
  assert.equal(nextFrame.srcdoc, '')
  store.publish({ screens: [firstScreen], focusedId: 'screen-first' })
  assert.equal(root.children.length, 0)
  assert.equal(document._observers.size, 0)
})

test('late render promise resolving after dispose clears the frame and does not mount it', async () => {
  const { document, root, view } = fixture()
  let resolveRender
  let renderPromise
  const loaded = await createLoader((host, context) => {
    const stage = document.createElement('div')
    host.appendChild(stage)
    const device = { id: 'screen-a', name: 'Screen A', width: 390, height: 844, kind: '手机', orientation: '竖屏' }
    renderPromise = context.renderPreview(device, { container: stage })
    void Promise.resolve(renderPromise).then((node) => stage.appendChild(node))
    return () => host.replaceChildren()
  })()
  const dispose = loaded.mount(root, {
    renderPreview: () => new Promise((resolve) => { resolveRender = resolve }),
  })
  dispose()
  const lateFrame = makeFrame(document, safeSrcdoc)
  resolveRender(lateFrame)
  await renderPromise
  await Promise.resolve()
  assert.equal(lateFrame.srcdoc, '')
  assert.ok(!lateFrame.parentNode)
  assert.equal(view.listeners.get('message')?.size || 0, 0)
  assert.equal(root.children.length, 0)
})

test('explicit render callback iframe must carry validated srcdoc and is forced into the opaque sandbox', async () => {
  const { document, root, view } = fixture()
  const selected = []
  const loaded = await createLoader((host, context) => {
    const stage = document.createElement('div')
    host.appendChild(stage)
    const device = { id: 'screen-a', name: 'Screen A', width: 390, height: 844, kind: '手机', orientation: '竖屏' }
    const node = context.renderPreview(device, { container: stage, onSelectElement: (item) => selected.push(item) })
    stage.appendChild(node)
    return () => host.replaceChildren()
  })()
  const dispose = loaded.mount(root, {
    renderPreview: () => makeFrame(document, safeSrcdoc),
  })
  const preview = safePreviewNode(root)
  const frame = preview.children[0]
  assert.equal(frame.srcdoc, safeSrcdoc)
  assert.equal(frame.getAttribute('sandbox'), 'allow-scripts')
  assert.equal(frame.hasAttribute('src'), false)
  view.emit('message', { source: frame.contentWindow, origin: 'null', data: validReady })
  assert.equal(preview.dataset.status, 'ready')
  view.emit('message', { source: frame.contentWindow, origin: 'null', data: {
    channel: 'aicode-design-studio', version: 1, type: 'element:select',
    payload: { element: { tag: 'button', selector: '#safe', text: 'Continue', ignored: 'drop' } },
  } })
  assert.deepEqual(selected.map((item) => ({ ...item })), [{ tag: 'button', selector: '#safe', text: 'Continue' }])
  dispose()
})

test('默认预览只接收当前画面就绪后的链接和主动点选，关闭后不再响应', async () => {
  const { document, root, view } = fixture()
  const pickButton = document.createElement('button')
  const received = []
  const sent = []
  const loaded = await createLoader((host, context) => {
    const device = { id: 'screen-a', name: '首页', width: 393, height: 873, source: 'external' }
    host.appendChild(context.renderPreview(device, { container: host, pickButton }))
    return () => host.replaceChildren()
  })()
  const dispose = loaded.mount(root, {
    screens: [{ id: 'screen-a', html: safeSrcdoc }],
    onDevicePreviewMessage(id, data) { received.push([id, data]); return true },
  })
  const frame = root.children[0].children[0]
  const source = frame.contentWindow
  source.postMessage = (data) => sent.push(data.type)
  const emit = (data) => view.emit('message', { source, origin: 'null', data })
  const link = { ...validReady, type: 'preview:navigate', payload: { url: 'next.html' } }
  const pick = { ...validReady, type: 'element:select', payload: { element: { tag: 'h1', selector: 'h1', text: '首页' } } }
  assert.equal(pickButton.hidden, true)
  emit(link)
  emit(validReady)
  assert.equal(pickButton.hidden, false)
  emit(link)
  emit(pick)
  assert.deepEqual(received, [['screen-a', link]])
  pickButton.click()
  assert.equal(pickButton.getAttribute('aria-pressed'), 'true')
  emit(link)
  view.emit('message', { source: {}, origin: 'null', data: pick })
  view.emit('message', { source, origin: 'https://elsewhere.invalid', data: pick })
  assert.equal(received.length, 1)
  emit(pick)
  assert.deepEqual(sent, ['picker:start', 'picker:stop'])
  assert.equal(pickButton.getAttribute('aria-pressed'), 'false')
  dispose()
  emit(link)
  assert.deepEqual(received, [['screen-a', link], ['screen-a', pick]])
})

test('default device check opens the real quality panel and adaptation queues only the exact safe screen', async () => {
  const { root } = fixture()
  let panelContext
  const calls = []
  const scope = { workspace: '/work/design', contextKey: 'ctx-visible', sessionId: 'session-visible' }
  const homeHtml = safeSrcdoc.replace('390x844', '375x812')
  const profileHtml = safeSrcdoc.replace('390x844', '412x915')
  const screens = [
    { id: 'screen-home', title: '首页', width: 375, height: 812, preview: { kind: 'aicode-preview', sanitized: true, srcdoc: homeHtml } },
    { id: 'screen-profile', title: '个人页', width: 412, height: 915, preview: { kind: 'aicode-preview', sanitized: true, srcdoc: profileHtml } },
  ]
  let source = { id: 'screen-home', title: '首页', label: '首页', kind: 'file', url: '/work/design/home.html' }
  let exportScreens = [
    { id: 'screen-home', path: 'pages/home.html', html: homeHtml },
    { id: 'screen-profile', path: 'pages/profile.html', html: profileHtml },
  ]
  const loaded = await createLoader((_root, context) => {
    panelContext = context
    return () => {}
  })()
  const dispose = loaded.mount(root, {
    ...scope,
    screens,
    getCurrentPreviewSource: () => source,
    getCurrentPreviewHtml: () => homeHtml,
    getExportScreens: () => exportScreens,
    confirm(message) {
      calls.push(['confirm', message])
      return true
    },
    navigate(panel) {
      calls.push(['navigate', panel])
      return true
    },
    aicode: {
      async context() { calls.push(['context']); return { ...scope, visible: true } },
      chat: {
        async sendMessage(sessionId, message) {
          calls.push(['sendMessage', sessionId, message])
          return { accepted: true, sessionId }
        },
      },
    },
  })
  const device = { id: 'screen-profile', name: '个人页', width: 412, height: 915, kind: '手机', orientation: '竖屏' }

  const check = await panelContext.callbacks.onCheckDevice(device, {})
  assert.equal(check.status, 'opened')
  assert.deepEqual(calls.find(([kind]) => kind === 'navigate'), ['navigate', 'quality'])
  assert.match(check.message, /静态分析/u)
  assert.match(check.message, /不生成运行时截图/u)

  const adapted = await panelContext.callbacks.onAdaptDevice(device, {})
  assert.equal(adapted.status, 'queued')
  assert.equal(adapted.accepted, true)
  assert.equal(adapted.sessionId, scope.sessionId)
  assert.equal(calls.filter(([kind]) => kind === 'context').length, 2)
  const confirmation = calls.find(([kind]) => kind === 'confirm')[1]
  assert.match(confirmation, /提交给 AI/u)
  assert.match(confirmation, /按正常审批流程/u)
  assert.match(confirmation, /不代表适配已完成/u)
  const sent = calls.find(([kind]) => kind === 'sendMessage')
  assert.equal(sent[1], scope.sessionId)
  assert.match(sent[2], /pages\/profile\.html/u)
  assert.match(sent[2], /screen-profile/u)
  assert.doesNotMatch(sent[2], /pages\/home\.html/u)
  assert.match(sent[2], /正常审批流程/u)
  assert.match(sent[2], /不代表已经批准或完成/u)

  const preset = DEFAULT_DEVICES[0]
  assert.equal((await panelContext.callbacks.onAdaptDevice(preset)).status, 'queued')
  const presetMessage = calls.filter(([kind]) => kind === 'sendMessage').at(-1)[2]
  assert.match(presetMessage, /"device":\{"id":"phone-393x873"/u)
  assert.match(presetMessage, /"screen":\{"id":"screen-home","title":"首页","path":"pages\/home\.html"/u)
  assert.doesNotMatch(presetMessage, /screen-profile/u)
  await assert.rejects(panelContext.callbacks.onAdaptDevice({ ...preset, source: 'external' }), /没有对应的安全预览/u)
  assert.equal(calls.filter(([kind]) => kind === 'sendMessage').length, 2)
  dispose()
})

test('adaptation is cancelled or rejected before sending when confirmation is declined, scope changes, or source expires', async () => {
  const { root } = fixture()
  const scope = { workspace: '/work/design', contextKey: 'ctx-visible', sessionId: 'session-visible' }
  const profileHtml = safeSrcdoc.replace('390x844', '412x915')
  const screen = { id: 'screen-profile', title: '个人页', path: 'pages/profile.html', html: profileHtml }
  const device = { id: 'screen-profile', name: '个人页', width: 412, height: 915, kind: '手机', orientation: '竖屏' }
  let panelContext
  let currentScope = { ...scope, visible: true }
  let currentSource = { id: 'screen-home', kind: 'file', url: '/work/design/home.html' }
  let confirmResult = false
  let sendCount = 0
  const loaded = await createLoader((_root, context) => { panelContext = context; return () => {} })()
  const dispose = loaded.mount(root, {
    ...scope,
    screens: [{ ...screen, preview: { kind: 'aicode-preview', sanitized: true, srcdoc: profileHtml } }],
    getCurrentPreviewSource: () => currentSource,
    getCurrentPreviewHtml: () => safeSrcdoc,
    getExportScreens: () => [screen],
    confirm() {
      if (confirmResult === 'stale-source') currentSource = { ...currentSource, url: '/work/design/other.html' }
      return confirmResult === true || confirmResult === 'stale-source'
    },
    aicode: {
      async context() { return currentScope },
      chat: { async sendMessage() { sendCount += 1; return { accepted: true, sessionId: scope.sessionId } } },
    },
  })
  assert.equal((await panelContext.callbacks.onAdaptDevice(device)).status, 'cancelled')
  assert.equal(sendCount, 0)

  confirmResult = true
  currentScope = { ...currentScope, contextKey: 'other-context' }
  await assert.rejects(panelContext.callbacks.onAdaptDevice(device), /contextKey/u)
  assert.equal(sendCount, 0)

  currentScope = { ...scope, visible: true }
  confirmResult = 'stale-source'
  await assert.rejects(panelContext.callbacks.onAdaptDevice(device), /页面源已变化/u)
  assert.equal(sendCount, 0)
  dispose()
})

test('keeps injected check and adaptation actions with their original receiver and payloads', async () => {
  const { root } = fixture()
  let panelContext
  const calls = []
  const owner = {
    marker: 'host-owner',
    onCheckDevice(device, actionContext) {
      calls.push(['check', this.marker, device.id, actionContext.source])
      return { status: 'success', message: '宿主检查已返回。' }
    },
    onAdaptDevice(device, actionContext) {
      calls.push(['adapt', this.marker, device.id, actionContext.source])
      return { status: 'queued', accepted: true }
    },
  }
  const loaded = await createLoader((_root, context) => { panelContext = context; return () => {} })()
  const dispose = loaded.mount(root, { callbacks: owner })
  const device = { id: 'screen-a', name: 'Screen A', width: 390, height: 844 }

  await panelContext.callbacks.onCheckDevice(device, { source: 'test' })
  await panelContext.callbacks.onAdaptDevice(device, { source: 'test' })
  assert.deepEqual(calls, [
    ['check', 'host-owner', 'screen-a', 'test'],
    ['adapt', 'host-owner', 'screen-a', 'test'],
  ])
  dispose()
})

test('adaptation rejects a mismatched session receipt and a stale target export', async () => {
  const { root } = fixture()
  const scope = { workspace: '/work/design', contextKey: 'ctx-visible', sessionId: 'session-visible' }
  const profileHtml = safeSrcdoc.replace('390x844', '412x915')
  const device = { id: 'screen-profile', name: '个人页', width: 412, height: 915, kind: '手机', orientation: '竖屏' }
  let panelContext
  let exportPath = 'pages/profile.html'
  let sendCount = 0
  const loaded = await createLoader((_root, context) => { panelContext = context; return () => {} })()
  const dispose = loaded.mount(root, {
    ...scope,
    screens: [{ id: device.id, title: '个人页', width: device.width, height: device.height, preview: { kind: 'aicode-preview', sanitized: true, srcdoc: profileHtml } }],
    getCurrentPreviewSource: () => ({ id: device.id, title: '个人页', kind: 'file', url: '/work/design/pages/profile.html' }),
    getCurrentPreviewHtml: () => profileHtml,
    getExportScreens: () => [{ id: device.id, title: '个人页', path: exportPath, html: profileHtml }],
    confirm: () => { exportPath = 'pages/changed.html'; return true },
    aicode: {
      async context() { return { ...scope, visible: true } },
      chat: { async sendMessage() { sendCount += 1; return { accepted: true, sessionId: 'wrong-session' } } },
    },
  })
  await assert.rejects(panelContext.callbacks.onAdaptDevice(device), /目标安全预览或屏幕路径已变化/u)
  assert.equal(sendCount, 0)
  dispose()

  const mismatch = fixture()
  let mismatchContext
  const mismatchLoaded = await createLoader((_root, context) => { mismatchContext = context; return () => {} })()
  const mismatchDispose = mismatchLoaded.mount(mismatch.root, {
    ...scope,
    screens: [{ id: device.id, title: '个人页', width: device.width, height: device.height, preview: { kind: 'aicode-preview', sanitized: true, srcdoc: profileHtml } }],
    getCurrentPreviewSource: () => ({ id: device.id, kind: 'file', url: '/work/design/pages/profile.html' }),
    getCurrentPreviewHtml: () => profileHtml,
    getExportScreens: () => [{ id: device.id, title: '个人页', path: 'pages/profile.html', html: profileHtml }],
    confirm: () => true,
    aicode: {
      async context() { return { ...scope, visible: true } },
      chat: { async sendMessage() { return { accepted: true, sessionId: 'wrong-session' } } },
    },
  })
  await assert.rejects(mismatchContext.callbacks.onAdaptDevice(device), /回执会话不匹配/u)
  mismatchDispose()
})
