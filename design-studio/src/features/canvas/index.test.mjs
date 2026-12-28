import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import { packageWorkspacePreview } from '../../preview-runtime/index.mjs'

const source = await readFile(new URL('./index.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  },
}).outputText
const module = { exports: {} }
new Function('exports', 'module', compiled)(module.exports, module)
const { isSafeCanvasPreview, mount } = module.exports

const csp = [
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
const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${csp}">`
const sanitizedSrcdoc = `<!doctype html><html><head>${cspMeta}<title>Safe preview</title></head><body><h1>Preview</h1></body></html>`
const trustedPreview = Object.freeze({ kind: 'aicode-preview', sanitized: true, srcdoc: sanitizedSrcdoc })
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const PNG_ALT = PNG.replace('AAAABCAQ', 'AAACBCAQ')

class FakeStyle {
  setProperty(name, value) { this[name] = value }
}

class FakeElement {
  constructor(ownerDocument, tagName) {
    this.ownerDocument = ownerDocument
    this.tagName = tagName.toUpperCase()
    this.children = []
    this.parentNode = null
    this.dataset = {}
    this.style = new FakeStyle()
    this.listeners = new Map()
    this.attributes = new Map()
    this.className = ''
    this.textContent = ''
    this.clientWidth = 640
    this.clientHeight = 480
    this.disabled = false
  }

  append(...nodes) {
    for (const node of nodes) {
      if (!node) continue
      if (node.parentNode) node.parentNode.removeChild(node)
      this.children.push(node)
      node.parentNode = this
    }
  }

  appendChild(node) { this.append(node); return node }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null
    this.children = []
    this.append(...nodes)
  }

  removeChild(node) {
    const index = this.children.indexOf(node)
    if (index >= 0) this.children.splice(index, 1)
    node.parentNode = null
  }

  remove() { this.parentNode?.removeChild(this) }

  setAttribute(name, value) {
    const text = String(value)
    this.attributes.set(name, text)
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = text
  }

  getAttribute(name) { return this.attributes.get(name) ?? null }

  removeAttribute(name) { this.attributes.delete(name) }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || []
    listeners.push(listener)
    this.listeners.set(type, listeners)
  }

  removeEventListener(type, listener) {
    const listeners = this.listeners.get(type) || []
    this.listeners.set(type, listeners.filter((entry) => entry !== listener))
  }

  dispatchEvent(event) {
    event.target ||= this
    event.currentTarget = this
    for (const listener of this.listeners.get(event.type) || []) listener(event)
    return true
  }

  closest(selector) {
    let node = this
    while (node) {
      if (selector.includes('button') && node.tagName === 'BUTTON') return node
      if (selector.includes('iframe') && node.tagName === 'IFRAME') return node
      if (selector.includes('.canvas-ui__screen') && String(node.className).split(/\s+/).includes('canvas-ui__screen')) return node
      node = node.parentNode
    }
    return null
  }

  focus() { this.ownerDocument.activeElement = this }

  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight } }

  setPointerCapture() {}
  releasePointerCapture() {}
  hasPointerCapture() { return false }

  querySelectorAll(selector) {
    const result = []
    const visit = (node) => {
      for (const child of node.children) {
        if ((selector === '.canvas-ui__list-item' && child.className === 'canvas-ui__list-item')
          || (selector === '[data-canvas-focus-screen]' && child.dataset.canvasFocusScreen)
          || (selector === '[data-canvas-focus-control]' && child.dataset.canvasFocusControl)) result.push(child)
        visit(child)
      }
    }
    visit(this)
    return result
  }
}

class FakeDocument {
  constructor() {
    this.activeElement = null
    this.defaultView = { setTimeout, clearTimeout }
  }

  createElement(tagName) { return new FakeElement(this, tagName) }
}

function descendants(root) {
  return root.children.flatMap((child) => [child, ...descendants(child)])
}

function byClass(root, className) {
  return descendants(root).filter((node) => String(node.className).split(/\s+/).includes(className))
}

function imageSources(root) {
  return descendants(root).filter((node) => node.tagName === 'IMG').map((node) => node.src)
}

const tick = () => new Promise((resolve) => setImmediate(resolve))

test('accepts only a marked preview document carrying the fixed sandbox CSP', () => {
  assert.equal(isSafeCanvasPreview(trustedPreview), true)
  assert.equal(isSafeCanvasPreview({ ...trustedPreview, srcdoc: sanitizedSrcdoc.replace('<head>', '<body>') }), false)
  assert.equal(isSafeCanvasPreview({ ...trustedPreview, srcdoc: sanitizedSrcdoc.replace("connect-src 'none'", 'connect-src https://outside.test') }), false)
  assert.equal(isSafeCanvasPreview({ ...trustedPreview, srcdoc: sanitizedSrcdoc.replace(cspMeta, `${cspMeta}${cspMeta}`) }), false)
  assert.equal(isSafeCanvasPreview({ ...trustedPreview, sanitized: false }), false)
  assert.equal(isSafeCanvasPreview({ ...trustedPreview, kind: 'remote-url' }), false)
  assert.equal(isSafeCanvasPreview({ kind: 'aicode-preview', sanitized: true, srcdoc: 'https://preview.test/page.html' }), false)
})

test('accepts the current preview runtime sanitized srcdoc contract', async () => {
  const model = await packageWorkspacePreview({
    root: '/workspace',
    entry: 'index.html',
    html: '<!doctype html><html><head><title>Safe</title></head><body><h1>Safe</h1></body></html>',
  })
  assert.equal(model.kind, 'aicode-preview')
  assert.equal(model.sanitized, true)
  assert.equal(isSafeCanvasPreview({ kind: model.kind, sanitized: model.sanitized, srcdoc: model.srcdoc }), true)
})

test('rejects arbitrary HTTP, data, and blob URL values rather than treating them as preview documents', () => {
  for (const value of [
    'https://preview.test/page.html',
    'http://preview.test/page.html',
    'data:text/html,<script>parent.bridge()</script>',
    'blob:https://preview.test/opaque-id',
    { previewUrl: 'https://preview.test/page.html', sanitized: true },
    { previewUrl: 'data:text/html,unsafe', kind: 'aicode-preview', sanitized: true },
  ]) assert.equal(isSafeCanvasPreview(value), false)
})

test('gives narrow mobile canvas controls touch-sized targets without widening the toolbar', () => {
  assert.match(source, /\.canvas-ui__button,\s*\.canvas-ui__select \{ min-height: 44px; max-width: 100%;/)
  assert.match(source, /\.canvas-ui__screen-focus,\s*\.canvas-ui__drag-handle \{ min-width: 44px; min-height: 44px; \}/)
  assert.match(source, /\.canvas-ui__list-item \{ min-height: 44px; \}/)
  assert.match(source, /\.canvas-ui__tools-left,\s*\.canvas-ui__tools-right \{ width: 100%; \}/)
})

test('renders one safe synchronous PNG per screen without calling the async renderer', () => {
  const doc = new FakeDocument()
  const root = new FakeElement(doc, 'div')
  const screens = [
    { id: 'home', title: '首页', width: 390, height: 844, status: 'ready' },
    { id: 'settings', title: '设置', width: 375, height: 812, status: 'ready' },
  ]
  const calls = []
  const cleanup = mount(root, {
    screens,
    getPreviewSnapshot(id) {
      calls.push(id)
      return id === 'home' ? PNG : 'https://outside.test/image.png'
    },
  })

  assert.deepEqual(calls, ['home', 'settings', 'home', 'settings'])
  assert.deepEqual(imageSources(root), [PNG, PNG])
  assert.equal(byClass(root, 'canvas-ui__snapshot').length, 1)
  cleanup()
})

test('notifies the host only after an explicit screen selection', () => {
  const doc = new FakeDocument()
  const root = new FakeElement(doc, 'div')
  const selected = []
  mount(root, {
    screens: [
      { id: 'home', title: '首页', width: 390, height: 844 },
      { id: 'settings', title: '设置', width: 375, height: 812 },
    ],
    onSelectPreviewScreen(id) { selected.push(id) },
  })
  assert.deepEqual(selected, [])
  byClass(root, 'canvas-ui__screen')[1].dispatchEvent({ type: 'click' })
  assert.deepEqual(selected, ['settings'])
})

test('routes explicit screen edits and handles pan and focus before returning to the host', () => {
  const doc = new FakeDocument()
  const root = new FakeElement(doc, 'div')
  const events = []
  let back
  const cleanup = mount(root, {
    screens: [{ id: 'home', title: '首页' }, { id: 'profile', title: '资料' }],
    onSelectPreviewScreen(id) { events.push(id) },
    navigate(id) { events.push(id) },
    registerSystemBackHandler(handler) { back = handler; return () => { back = null } },
  })
  const control = (key) => descendants(root).find((node) => node.dataset.canvasFocusControl === key)
  const picker = control('select-screen')
  picker.value = 'profile'
  picker.dispatchEvent({ type: 'change' })
  assert.deepEqual(events, ['profile'])
  assert.equal(byClass(root, 'canvas-ui__screen-focus').length, 0)
  control('open-element-edit').dispatchEvent({ type: 'click' })
  assert.deepEqual(events, ['profile', 'element-edit'])
  control('pan-mode').dispatchEvent({ type: 'click' })
  assert.equal(back(), true)
  assert.equal(control('pan-mode').getAttribute('aria-pressed'), 'false')
  assert.equal(control('focus-view').getAttribute('aria-pressed'), 'true')
  assert.equal(back(), true)
  assert.equal(control('overview').getAttribute('aria-pressed'), 'true')
  assert.equal(back(), false)
  cleanup()
  assert.equal(back, null)
})

test('the empty canvas links to the project only when the workspace is accessible', () => {
  const root = new FakeElement(new FakeDocument(), 'div')
  const routes = []
  const navigate = (id) => routes.push(id)
  const dispose = mount(root, { navigate })
  assert.equal(byClass(root, 'canvas-ui__button').length, 0)
  dispose()
  const release = mount(root, { workspace: 'local', contextKey: 'demo', navigate })
  const buttons = byClass(root, 'canvas-ui__button')
  assert.equal(buttons.length, 1)
  buttons[0].dispatchEvent({ type: 'click' })
  assert.deepEqual(routes, ['project'])
  release()
})

test('keeps screen PNG requests isolated and aborts a request when the screen changes', async () => {
  const doc = new FakeDocument()
  const root = new FakeElement(doc, 'div')
  const screens = [
    { id: 'home', title: '首页', width: 390, height: 844, status: 'ready' },
    { id: 'settings', title: '设置', width: 375, height: 812, status: 'ready' },
  ]
  const pending = new Map()
  let notify
  const context = {
    screens,
    renderPreviewPng(id, signal) {
      pending.set(id, { signal, resolve: null })
      return new Promise((resolve) => { pending.get(id).resolve = resolve })
    },
    subscribe(listener) { notify = listener; return () => { notify = null } },
  }
  const cleanup = mount(root, context)
  await tick()
  assert.equal(pending.has('home'), true)
  assert.equal(pending.has('settings'), true)
  const homeRequest = pending.get('home')
  notify({ screens: [screens[1]], focusedId: 'settings' })
  assert.equal(homeRequest.signal.aborted, true)
  pending.get('settings').resolve(PNG)
  await tick()
  await tick()
  assert.deepEqual(imageSources(root), [PNG, PNG])
  assert.equal(byClass(root, 'canvas-ui__snapshot').length, 1)
  cleanup()
})

test('keeps asynchronous PNG results attached to their own screen IDs', async () => {
  const doc = new FakeDocument()
  const root = new FakeElement(doc, 'div')
  const pending = new Map()
  const cleanup = mount(root, {
    screens: [
      { id: 'home', title: '首页', width: 390, height: 844, status: 'ready' },
      { id: 'settings', title: '设置', width: 375, height: 812, status: 'ready' },
    ],
    renderPreviewPng(id, signal) {
      pending.set(id, { signal, resolve: null })
      return new Promise((resolve) => { pending.get(id).resolve = resolve })
    },
  })
  await tick()
  pending.get('settings').resolve(PNG)
  pending.get('home').resolve(PNG_ALT)
  await tick()
  await tick()
  assert.deepEqual(imageSources(root), [PNG_ALT, PNG, PNG_ALT, PNG])
  cleanup()
})

test('aborts pending PNG work on unmount and ignores a late result', async () => {
  const doc = new FakeDocument()
  const root = new FakeElement(doc, 'div')
  let resolveImage
  let renderSignal
  const cleanup = mount(root, {
    screens: [{ id: 'home', title: '首页', width: 390, height: 844, status: 'ready' }],
    renderPreviewPng(_id, signal) {
      renderSignal = signal
      return new Promise((resolve) => { resolveImage = resolve })
    },
  })
  await tick()
  cleanup()
  assert.equal(renderSignal.aborted, true)
  resolveImage(PNG)
  await tick()
  assert.equal(root.children.length, 0)
})

test('rejects oversized srcdoc even when it claims to be sanitized', () => {
  const oversized = { ...trustedPreview, srcdoc: `${sanitizedSrcdoc}${'x'.repeat(2 * 1024 * 1024)}` }
  assert.equal(isSafeCanvasPreview(oversized), false)
})
