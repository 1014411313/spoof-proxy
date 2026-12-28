import test from 'node:test'
import assert from 'node:assert/strict'
import { FeaturePanelAdapter, PanelRegistry, createDefaultPanelRegistry, getNavigationModel, UI_STYLES, mount } from './index.mjs'
import { createAgentPanelLoader, createAssetsPanelLoader, createHandoffPanelLoader, createNewDesignPanelLoader, createPackagedAssetJsonLoader } from './panels.mjs'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

function fakeHost() {
  return {
    ownerDocument: {},
    children: [],
    replaceChildren(...nodes) { this.children = nodes },
  }
}

class ShellElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase()
    this.ownerDocument = ownerDocument
    this.children = []
    this.parentNode = null
    this.attributes = new Map()
    this.listeners = new Map()
    this.dataset = {}
    this.style = {}
    this.className = ''
    this.hidden = false
    this.disabled = false
    this.value = ''
    this.id = ''
    this._textContent = ''
  }

  get firstElementChild() { return this.children[0] || null }
  get lastElementChild() { return this.children.at(-1) || null }
  get isConnected() { return Boolean(this.parentNode) }
  get textContent() { return this._textContent + this.children.map((child) => child.textContent || '').join('') }
  set textContent(value) { this._textContent = String(value); this.children = [] }
  append(...children) {
    for (const child of children) {
      if (!child || typeof child !== 'object') continue
      child.parentNode?.removeChild(child)
      child.parentNode = this
      this.children.push(child)
    }
  }
  replaceChildren(...children) { this.children.forEach((child) => { child.parentNode = null }); this.children = []; this.append(...children) }
  removeChild(child) { const index = this.children.indexOf(child); if (index >= 0) this.children.splice(index, 1); child.parentNode = null }
  remove() { this.parentNode?.removeChild(this) }
  contains(target) { return target === this || this.children.some((child) => child.contains?.(target)) }
  setAttribute(name, value) { this.attributes.set(name, String(value)); if (name === 'id') this.id = String(value) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  removeAttribute(name) { this.attributes.delete(name) }
  addEventListener(type, listener) { const list = this.listeners.get(type) || []; list.push(listener); this.listeners.set(type, list) }
  removeEventListener(type, listener) { this.listeners.set(type, (this.listeners.get(type) || []).filter((item) => item !== listener)) }
  dispatchEvent(event) { for (const listener of this.listeners.get(event.type) || []) listener(event); return true }
  focus() { this.ownerDocument.activeElement = this }
  matches(selector) {
    if (selector === '*') return true
    if (selector.startsWith('.')) return this.className.split(/\s+/).includes(selector.slice(1))
    if (selector.startsWith('#')) return this.id === selector.slice(1)
    if (selector === '[data-panel-id]') return Boolean(this.dataset.panelId)
    if (selector === '[data-navigation-id]') return Boolean(this.dataset.navigationId)
    if (selector === '[data-focus-key]') return Boolean(this.dataset.focusKey)
    if (selector === '[data-modal-focus]') return this.attributes.has('data-modal-focus')
    if (selector === 'button') return this.tagName === 'BUTTON'
    if (selector === 'button:not(:disabled)') return this.tagName === 'BUTTON' && !this.disabled
    if (selector === '[href]') return this.attributes.has('href')
    if (selector === 'input:not(:disabled)') return this.tagName === 'INPUT' && !this.disabled
    if (selector === 'select:not(:disabled)') return this.tagName === 'SELECT' && !this.disabled
    if (selector.startsWith('[') && selector.endsWith(']')) return this.attributes.has(selector.slice(1, -1))
    return false
  }
  querySelectorAll(selector) {
    const selectors = selector.split(',').map((item) => item.trim()).filter(Boolean)
    const result = []
    const visit = (node) => {
      for (const child of node.children) {
        if (selectors.some((item) => child.matches?.(item))) result.push(child)
        visit(child)
      }
    }
    visit(this)
    return result
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null }
}

class ShellDocument {
  constructor() {
    this.activeElement = null
    this.listeners = new Map()
    this.defaultView = {
      location: { href: 'https://design.test/studio' },
      history: {
        state: null,
        replaceState(state) { this.state = state },
        pushState(state) { this.state = state },
      },
      addEventListener: (type, listener) => this.addEventListener(type, listener),
      removeEventListener: (type, listener) => this.removeEventListener(type, listener),
      setTimeout,
      clearTimeout,
      requestAnimationFrame: (callback) => callback(),
      matchMedia: () => ({ matches: false }),
    }
  }
  createElement(tagName) { return new ShellElement(tagName, this) }
  createElementNS(namespaceURI, tagName) { return Object.assign(this.createElement(tagName), { namespaceURI }) }
  createTextNode(text) { return { ownerDocument: this, parentNode: null, children: [], textContent: String(text), contains(target) { return this === target } } }
  addEventListener(type, listener) { const list = this.listeners.get(type) || []; list.push(listener); this.listeners.set(type, list) }
  removeEventListener(type, listener) { this.listeners.set(type, (this.listeners.get(type) || []).filter((item) => item !== listener)) }
}

function shellRegistry(ids = ['project', 'canvas', 'device', 'export', 'assets']) {
  const registry = new PanelRegistry()
  for (const id of ids) registry.register({ id, title: id, description: `${id} description`, icon: '•', load: async () => ({ mount() { return () => {} } }) })
  return registry
}

function nextTick() { return new Promise((resolve) => setImmediate(resolve)) }

async function mountedHandoffContext(context = {}) {
  let received
  const module = await createHandoffPanelLoader({
    loadModule: async () => ({
      mount(_root, nextContext) {
        received = nextContext
        return () => {}
      },
    }),
  })()
  module.mount({}, context)
  return received
}

function designRequest(overrides = {}) {
  return {
    carrier: 'mobile-app',
    size: { width: 390, height: 844 },
    style: 'brand-custom',
    specification: 'custom',
    customSpecification: '遵守工作区现有组件和主题变量。',
    reference: {
      name: 'hero.png',
      path: 'assets/hero.png',
      mimeType: 'image/png',
      width: 390,
      height: 844,
      sizeBytes: 12345,
    },
    saveLocation: 'src/features/designs/mobile-home',
    template: 'reference',
    mode: 'directions',
    directionCount: 4,
    ...overrides,
  }
}

test('PanelRegistry validates ids, rejects duplicates, and returns registered panels in order', () => {
  const registry = new PanelRegistry()
  const first = { id: 'first', title: 'First', load() {} }
  registry.register(first)
  registry.register({ id: 'second', load() {} })
  assert.deepEqual(registry.list().map((panel) => panel.id), ['first', 'second'])
  assert.equal(registry.get('first').title, 'First')
  assert.equal(registry.has('missing'), false)
  assert.throws(() => registry.register(first), /already registered/)
  assert.throws(() => registry.register({ id: 'Invalid_ID', load() {} }), /Invalid panel id/)
  assert.throws(() => registry.replace({ id: 'first', load: null }), /requires a load function/)
  assert.equal(registry.get('first').title, 'First')
  const replacementLoad = () => {}
  registry.replace({ id: 'first', title: 'Replacement', load: replacementLoad })
  assert.equal(registry.get('first').title, 'Replacement')
  assert.equal(registry.get('first').load, replacementLoad)
  assert.deepEqual(registry.list().map((panel) => panel.id), ['first', 'second'])
})

test('small phones show the three home actions as a readable single column', () => {
  assert.match(UI_STYLES, /@media \(max-width: 700px\)[\s\S]*?\.ui-home-actions \{ grid-template-columns: 1fr;/)
  assert.match(UI_STYLES, /\.ui-home-action \{ min-height: 76px;/)
})

test('primary navigation exposes four logical entries and keeps legacy panels in grouped more menu', () => {
  const model = getNavigationModel(shellRegistry(['project', 'canvas', 'element-edit', 'device', 'prototype', 'export', 'assets', 'quality', 'new-design', 'command']))
  assert.deepEqual(model.primary.map((item) => item.id), ['project', 'edit', 'preview', 'export'])
  assert.deepEqual(model.primary.map((item) => item.panelId), ['project', 'canvas', 'device', 'export'])
  assert.deepEqual(model.groups.map((group) => group.title), ['开始与素材', '编辑与批注', '预览与检查', '助手与命令'])
  assert.deepEqual(model.groups.flatMap((group) => group.panels.map((panel) => panel.id)), ['assets', 'new-design', 'element-edit', 'quality', 'prototype', 'command'])
})

test('project browsing remains available without chat while design creation requires a chat bridge', () => {
  const document = new ShellDocument()
  const root = document.createElement('div')
  const registry = shellRegistry(['project', 'new-design'])
  mount(root, { registry, context: { workspace: '/workspace/design', contextKey: 'ctx-1', aicode: { fs: {} } } })
  const actions = new Map(root.querySelectorAll('.ui-home-action').map((button) => [button.dataset.homeAction, button]))
  assert.equal(actions.get('project').disabled, false)
  assert.equal(actions.get('recent').disabled, false)
  assert.equal(actions.get('new-design').disabled, true)
})

test('project and recent home actions select distinct project views', async () => {
  const document = new ShellDocument()
  const root = document.createElement('div')
  const projectViews = []
  const registry = new PanelRegistry()
    .register({ id: 'project', title: 'project', load: async () => ({ mount(_root, context) { projectViews.push(context.projectView); return () => {} } }) })
    .register({ id: 'new-design', title: 'new-design', load: async () => ({ mount() { return () => {} } }) })
  const ui = mount(root, {
    registry,
    context: { workspace: '/workspace/design', contextKey: 'ctx-1', aicode: { chat: { createSession() {}, sendMessage() {} } } },
  })
  const actions = new Map(root.querySelectorAll('.ui-home-action').map((button) => [button.dataset.homeAction, button]))
  actions.get('project').dispatchEvent({ type: 'click' })
  for (let attempt = 0; attempt < 8 && projectViews.length < 1; attempt += 1) await nextTick()
  assert.equal(ui.getState().panelId, 'project')
  assert.equal(ui.getState().status, 'ready', `expected project mount; state: ${JSON.stringify(ui.getState())}; error: ${root.querySelector('.ui-panel-error')?.textContent || ''}; project contexts: ${JSON.stringify(projectViews)}`)
  assert.deepEqual(projectViews, ['browse'])
  await ui.navigate('home')
  actions.get('recent').dispatchEvent({ type: 'click' })
  for (let attempt = 0; attempt < 8 && projectViews.length < 2; attempt += 1) await nextTick()
  assert.deepEqual(projectViews, ['browse', 'recent'])
  assert.equal(ui.getState().projectView, 'recent')
  assert.equal(document.defaultView.history.state.projectView, 'recent')
  ui.dispose()
})

test('Android back preserves recent vs browse, without letting WebView history consume the button', async () => {
  const document = new ShellDocument()
  let pushed = 0
  document.defaultView.history.pushState = () => { pushed += 1 }
  const ui = mount(document.createElement('div'), { registry: shellRegistry() })
  await ui.navigate('project', { projectView: 'recent' })
  await ui.navigate('preview')
  await ui.goBack()
  assert.equal(ui.getState().projectView, 'recent')
  await ui.navigate('project')
  assert.equal(ui.getState().projectView, 'browse')
  await ui.goBack()
  assert.equal(ui.getState().projectView, 'recent')
  assert.equal(document.defaultView.history.state.projectView, 'recent')
  await ui.goBack()
  assert.equal(ui.getState().panelId, 'home')
  assert.equal(ui.handleBack(), false)
  assert.equal(pushed, 0)
  ui.dispose()
})

test('Android back handles the drawer, the latest panel handler, then the route stack', async () => {
  const document = new ShellDocument()
  const root = document.createElement('div')
  const ui = mount(root, { registry: shellRegistry(['project', 'canvas']) })
  root.querySelector('.ui-menu-button').dispatchEvent({ type: 'click' })
  assert.equal(ui.handleBack(), true)
  assert.equal(root.querySelector('.ui-drawer-layer').dataset.open, 'false')
  await ui.navigate('project')
  let localBackCount = 0
  const unregister = ui.registerBackHandler(() => { localBackCount += 1; return true })
  assert.equal(ui.handleBack(), true)
  assert.equal(localBackCount, 1)
  assert.equal(ui.getState().panelId, 'project')
  unregister()
  assert.equal(ui.handleBack(), true)
  await nextTick()
  assert.equal(ui.getState().panelId, 'home')
  assert.equal(ui.handleBack(), false)
  ui.dispose()
})

test('the separate preview button stays available on both home and a tool page', async () => {
  const document = new ShellDocument()
  const root = document.createElement('div')
  let closed = 0
  const ui = mount(root, { registry: shellRegistry(), onClose: () => { closed += 1 } })
  const button = ui.getCloseButton()
  const header = root.querySelector('.ui-header')
  assert.equal(header.querySelector('.ui-workbench-close'), button)
  assert.equal(button.getAttribute('aria-label'), '返回预览')
  assert.equal(button.hidden, false)
  assert.equal(header.querySelector('.ui-back-button').hidden, true)
  await ui.navigate('assets')
  assert.equal(header.querySelector('.ui-back-button').hidden, false)
  assert.equal(header.querySelector('.ui-workbench-close'), button)
  assert.equal(button.hidden, false)
  button.dispatchEvent({ type: 'click' })
  assert.equal(closed, 1)
  ui.dispose()
})

test('home project and new-design actions stay clickable when AiCode can create a session', () => {
  const document = new ShellDocument()
  const root = document.createElement('div')
  const registry = shellRegistry(['project', 'new-design', 'canvas', 'device', 'export'])
  mount(root, {
    registry,
    context: {
      workspace: '/workspace/design',
      contextKey: 'ctx-1',
      aicode: { chat: { createSession() {}, sendMessage() {} } },
    },
  })
  const actions = root.querySelectorAll('.ui-home-action')
  assert.deepEqual(actions.map((button) => button.dataset.homeAction), ['new-design', 'project', 'recent'])
  assert.ok(actions.every((button) => !button.disabled))
})

test('mounted shell starts at the three-choice home and returns through the panel stack', async () => {
  const document = new ShellDocument()
  const root = document.createElement('div')
  const registry = shellRegistry(['project', 'canvas', 'device', 'export', 'assets', 'new-design', 'element-edit', 'quality', 'command', 'prototype'])
  const ui = mount(root, { registry })
  const app = root.querySelector('.ui-shell')
  assert.equal(app.dataset.view, 'home')
  assert.deepEqual(app.querySelectorAll('.ui-home-action').map((node) => node.dataset.homeAction), ['new-design', 'project', 'recent'])
  assert.deepEqual(app.querySelectorAll('.ui-nav-button').map((node) => node.dataset.navigationId), ['project', 'edit', 'preview', 'export'])
  assert.deepEqual(app.querySelectorAll('.ui-drawer-button').map((node) => node.dataset.panelId).sort(), registry.list().map(({ id }) => id).sort())

  await ui.navigate('project')
  await ui.navigate('edit')
  await ui.navigate('preview')
  await ui.navigate('export')
  assert.deepEqual(ui.getState().panelId, 'export')
  await ui.goBack()
  assert.equal(ui.getState().panelId, 'device')
  await ui.goBack()
  assert.equal(ui.getState().panelId, 'canvas')
  await ui.goBack()
  assert.equal(ui.getState().panelId, 'project')
  await ui.goBack()
  assert.equal(ui.getState().panelId, 'home')
  assert.equal(ui.getState().drawerOpen, false)
  ui.dispose()
})

test('six home shortcuts and grouped tools use SVGs and the full registry remains searchable', () => {
  const document = new ShellDocument()
  const root = document.createElement('div')
  const registry = createDefaultPanelRegistry()
  const ui = mount(root, { registry })
  const all = root.querySelector('.ui-home-all-tools')
  const input = root.querySelector('.ui-drawer-search')
  const clear = root.querySelector('.ui-drawer-clear')
  const resultIds = () => root.querySelectorAll('.ui-drawer-button').map(({ dataset }) => dataset.panelId)
  const search = (query) => { input.value = query; input.dispatchEvent({ type: 'input' }) }
  assert.deepEqual(root.querySelectorAll('.ui-home-tool').map(({ dataset }) => dataset.panelId), ['assets', 'gallery', 'references', 'element-edit', 'quality', 'history'])
  for (const icon of root.querySelectorAll('.ui-nav-icon')) {
    assert.equal(icon.getAttribute('aria-hidden'), 'true')
    assert.equal(icon.firstElementChild?.namespaceURI, 'http://www.w3.org/2000/svg')
    assert.ok(icon.firstElementChild.firstElementChild.getAttribute('d'))
  }
  all.dispatchEvent({ type: 'click' })
  assert.equal(ui.getState().drawerOpen, true)
  assert.equal(all.getAttribute('aria-expanded'), 'true')
  assert.equal(root.querySelector('.ui-bottom-nav').inert, true)
  assert.deepEqual(resultIds().sort(), registry.list().map(({ id }) => id).sort())
  assert.deepEqual(root.querySelectorAll('.ui-drawer-group-title').map(({ textContent }) => textContent), ['开始与素材', '编辑与批注', '预览与检查', '保存与交接', '助手与命令', '主要操作'])
  search(' 图标 图片 ')
  assert.deepEqual(resultIds(), ['assets'])
  assert.equal(root.querySelectorAll('.ui-drawer-group').length, 1)
  search('改字')
  assert.deepEqual(resultIds(), ['element-edit'])
  search('png')
  assert.deepEqual(resultIds(), ['export'])
  search('没有该工具')
  assert.deepEqual(resultIds(), [])
  assert.equal(root.querySelector('.ui-drawer-empty').hidden, false)
  assert.equal(clear.hidden, false)
  clear.dispatchEvent({ type: 'click' })
  assert.equal(document.activeElement, input)
  assert.equal(clear.hidden, true)
  assert.equal(root.querySelector('.ui-drawer-empty').hidden, true)
  assert.equal(resultIds().length, registry.list().length)
  search('创建')
  const create = root.querySelectorAll('.ui-drawer-button').find(({ dataset }) => dataset.panelId === 'new-design')
  assert.equal(create.disabled, true)
  assert.match(create.getAttribute('aria-label'), /请先打开对话/)
  assert.equal(ui.handleBack(), true)
  assert.equal(all.getAttribute('aria-expanded'), 'false')
  assert.equal(root.querySelector('.ui-bottom-nav').inert, false)
  root.querySelector('.ui-menu-button').dispatchEvent({ type: 'click' })
  assert.equal(input.value, '')
  assert.equal(resultIds().length, registry.list().length)
  ui.dispose()
})

test('drawer and panel back handlers precede registered callbacks and context navigation history', async () => {
  const document = new ShellDocument()
  const root = document.createElement('div')
  const events = []
  let panelContext
  let hasDetails = true
  const registry = shellRegistry().replace({
    id: 'assets', title: '素材资源', load: async () => ({
      mount(_host, context) {
        panelContext = context
        return {
          handleBack() {
            events.push('details')
            if (!hasDetails) return false
            hasDetails = false
            return true
          },
        }
      },
    }),
  })
  const ui = mount(root, { registry })
  root.querySelector('.ui-home-tool').dispatchEvent({ type: 'click' })
  await nextTick()
  assert.equal(root.querySelector('.ui-shell').dataset.panelId, 'assets')
  assert.equal(root.querySelector('.ui-page-title').textContent, '素材资源')
  assert.equal(panelContext.navigate, panelContext.ui.navigate)
  const unregister = ui.registerBackHandler(() => { events.push('registered'); return true })
  root.querySelector('.ui-menu-button').dispatchEvent({ type: 'click' })
  assert.equal(ui.handleBack(), true)
  assert.deepEqual(events, [])
  root.querySelector('.ui-back-button').dispatchEvent({ type: 'click' })
  assert.deepEqual(events, ['details'])
  assert.equal(ui.handleBack(), true)
  assert.deepEqual(events, ['details', 'details', 'registered'])
  unregister()
  assert.equal(ui.getState().panelId, 'assets')
  await panelContext.navigate('preview')
  assert.equal(ui.getState().panelId, 'device')
  assert.equal(root.querySelectorAll('.ui-bottom-nav-button').find((button) => button.getAttribute('aria-current') === 'page').dataset.navigationId, 'preview')
  root.querySelector('.ui-menu-button').dispatchEvent({ type: 'click' })
  const exportButton = root.querySelectorAll('.ui-drawer-button').find(({ dataset }) => dataset.panelId === 'export')
  exportButton.dispatchEvent({ type: 'click' })
  await nextTick()
  assert.equal(ui.getState().drawerOpen, false)
  assert.equal(ui.getState().panelId, 'export')
  await ui.goBack()
  assert.equal(ui.getState().panelId, 'device')
  await ui.goBack()
  assert.equal(ui.getState().panelId, 'assets')
  assert.equal(ui.handleBack(), true)
  await nextTick()
  assert.equal(ui.getState().panelId, 'home')
  assert.equal(ui.handleBack(), false)
  ui.dispose()
})

test('no panels shows an explicit empty state and failed panels can be reloaded without duplicating the back stack', async () => {
  const document = new ShellDocument()
  const root = document.createElement('div')
  const empty = mount(root, { registry: shellRegistry([]) })
  assert.equal(root.querySelector('.ui-home').hidden, true)
  assert.equal(root.querySelector('.ui-empty').hidden, false)
  assert.match(root.querySelector('.ui-empty').textContent, /暂无可用工具/)
  empty.dispose()
  let attempts = 0
  const registry = new PanelRegistry().register({
    id: 'assets', title: '素材资源', load: async () => {
      if (++attempts === 1) throw new Error('资源加载失败')
      return { mount() {} }
    },
  })
  const ui = mount(root, { registry })
  await ui.navigate('assets')
  const error = root.querySelector('.ui-panel-error')
  assert.equal(ui.getState().status, 'error')
  assert.equal(error.hidden, false)
  assert.match(error.textContent, /资源加载失败/)
  error.querySelector('button').dispatchEvent({ type: 'click' })
  await nextTick()
  assert.equal(attempts, 2)
  assert.equal(ui.getState().status, 'ready')
  assert.equal(error.hidden, true)
  await ui.goBack()
  assert.equal(ui.handleBack(), false)
  ui.dispose()
})

test('panel zoom is confined to populated wide previews and resets on mobile, loading and errors', async () => {
  const document = new ShellDocument()
  const root = document.createElement('div')
  let narrow = false
  document.defaultView.matchMedia = (query) => ({ matches: query === '(max-width: 700px)' && narrow })
  const ui = mount(root, { registry: shellRegistry(), context: { workspace: '/workspace/design', contextKey: 'ctx' } })
  const toolbar = root.querySelector('.ui-toolbar')
  const zoomIn = toolbar.querySelectorAll('.ui-tool-button').find((button) => button.getAttribute('aria-label') === '放大面板')
  assert.equal(toolbar.hidden, true)
  await ui.navigate('preview')
  assert.equal(toolbar.hidden, true)
  const screen = { id: 'one', title: '页面一', width: 360, height: 780 }
  for (const status of ['loading', 'empty', 'error']) {
    ui.updateDesignScreens([{ ...screen, status }])
    await nextTick()
    assert.equal(toolbar.hidden, true)
  }
  ui.updateDesignScreens([{ ...screen, status: 'ready' }])
  await nextTick()
  assert.equal(toolbar.hidden, false)
  zoomIn.dispatchEvent({ type: 'click' })
  assert.equal(ui.getState().zoom, 110)
  narrow = true
  for (const onResize of document.listeners.get('resize')) onResize()
  assert.equal(toolbar.hidden, true)
  assert.equal(ui.getState().zoom, 100)
  narrow = false
  for (const onResize of document.listeners.get('resize')) onResize()
  assert.equal(toolbar.hidden, false)
  ui.setLoading(true)
  assert.equal(toolbar.hidden, true)
  ui.setLoading(false)
  assert.equal(toolbar.hidden, false)
  ui.showError('无预览')
  assert.equal(toolbar.hidden, true)
  ui.clearError()
  assert.equal(toolbar.hidden, false)
  await ui.navigate('edit')
  assert.equal(toolbar.hidden, true)
  ui.dispose()
})

test('all default panels load in the built page module tree, independently of the CommonJS runtime', async (t) => {
  const registry = createDefaultPanelRegistry()
  const expected = [
    'assets', 'quality', 'handoff', 'new-design', 'canvas', 'element-edit', 'agent', 'project', 'command', 'design-system', 'page-settings', 'annotation', 'notes',
    'prototype', 'export', 'history', 'gallery', 'device', 'frames', 'run-progress', 'share',
    'references', 'mock-data', 'prototype-links',
  ]
  assert.deepEqual(registry.list().map((panel) => panel.id), expected)
  const expectedPaths = {
    assets: '../features/assets-ui/index.mjs',
    quality: '../features/quality-ui/index.js',
    handoff: '../features/handoff-ui/index.mjs',
    'new-design': '../features/new-design/index.mjs',
    canvas: '../features/canvas/index.mjs',
    'element-edit': '../features/element-edit/index.mjs',
    agent: '../features/agent-ui/index.mjs',
    project: '../features/project-ui/index.mjs',
    command: '../features/command-ui/index.mjs',
    'design-system': '../features/design-system/index.mjs',
    'page-settings': '../features/page-settings-ui/index.mjs',
    annotation: '../features/annotation-ui/index.mjs',
    notes: '../features/page-notes/index.mjs',
    prototype: '../features/prototype-ui/index.mjs',
    export: '../features/export/index.js',
    history: '../features/history/index.js',
    gallery: '../features/gallery-ui/index.js',
    device: '../features/device-ui/index.mjs',
    frames: '../features/frames-ui/index.mjs',
    'run-progress': '../features/run-progress/index.mjs',
    share: '../features/share-ui/index.js',
    references: '../features/references-ui/index.mjs',
    'mock-data': '../features/mock-data-ui/index.mjs',
    'prototype-links': '../features/prototype-links/index.mjs',
  }
  const root = await mkdtemp(join(tmpdir(), 'design-studio-esm-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await cp(new URL('../../dist/', import.meta.url), root, { recursive: true })
  // WebView 按浏览器模块解释页面的 .js，运行时入口仍按 CommonJS 加载。
  await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module' }))
  const entry = pathToFileURL(join(root, 'ui/panels.mjs'))
  assert.equal(await readFile(entry, 'utf8'), await readFile(new URL('./panels.mjs', import.meta.url), 'utf8'), 'run npm run build before testing the registry')
  const built = (await import(entry.href)).createDefaultPanelRegistry()
  assert.deepEqual(built.list().map((panel) => panel.id), expected)
  for (const panel of built.list()) {
    assert.ok(panel.title.trim().length > 0)
    const feature = await import(new URL(expectedPaths[panel.id], entry).href)
    assert.equal(typeof feature.mount, 'function', `${panel.id} must export mount`)
    const loaded = await panel.load()
    assert.equal(typeof loaded.mount, 'function', `${panel.id} must load as ESM`)
  }
})

test('agent panel loader maps only available host methods and preserves supplied callbacks', async () => {
  const calls = []
  let received
  const hostChat = {
    label: 'bridge-chat',
    async listMessages(sessionId, options) { calls.push(['listMessages', this.label, sessionId, options]); return [] },
    async stop(sessionId) { calls.push(['stop', this.label, sessionId]) },
    async resolveQuestion(...args) { calls.push(['question', this.label, ...args]) },
    async resolvePlanApproval(...args) { calls.push(['plan', this.label, ...args]) },
  }
  const hostTools = { async list(options) { calls.push(['tools.list', options]); return [] } }
  const hostModel = { async listProviders() { calls.push(['model.listProviders', this === hostModel]); return [] } }
  const hostApp = { async isForeground() { return { foreground: true } } }
  const userSendMessage = async (sessionId, message) => ['user', sessionId, message]
  const userOnBack = () => 'user-back'
  const module = await createAgentPanelLoader({
    loadModule: async () => ({
      mount(_root, context) {
        received = context
        return () => {}
      },
    }),
  })()
  const root = {}
  module.mount(root, {
    aicode: { chat: hostChat, tools: hostTools, model: hostModel, app: hostApp },
    sessionId: 'session-from-host',
    callbacks: { chat: { sendMessage: userSendMessage }, ui: { onBack: userOnBack } },
  })
  assert.equal(received.sessionId, 'session-from-host')
  assert.equal(received.callbacks.chat.sendMessage, userSendMessage)
  assert.equal(received.callbacks.ui.onBack, userOnBack)
  assert.equal(typeof received.callbacks.chat.listMessages, 'function')
  assert.equal(typeof received.callbacks.chat.stop, 'function')
  assert.equal(typeof received.callbacks.tools.list, 'function')
  assert.equal(typeof received.callbacks.model.listProviders, 'function')
  assert.equal(typeof received.callbacks.app.isForeground, 'function')
  assert.equal(received.callbacks.chat.getRunState, undefined)
  assert.equal(received.callbacks.chat.resolveToolApproval, undefined)
  assert.equal(received.callbacks.tools.execute, undefined)
  assert.deepEqual(await received.callbacks.chat.listMessages('session-from-host', { limit: 10 }), [])
  assert.deepEqual(await received.callbacks.chat.sendMessage('session-from-host', 'hello'), ['user', 'session-from-host', 'hello'])
  await received.callbacks.model.listProviders()
  assert.equal((await received.callbacks.app.isForeground()).foreground, true)
  assert.equal(calls[0][1], 'bridge-chat')
  assert.equal(calls[1][1], true)
  const answers = [{ question: '风格？', selected: ['简洁'] }]
  await received.callbacks.chat.resolveQuestion('session-from-host', 'q1', answers)
  await received.callbacks.chat.resolvePlanApproval('session-from-host', 'p2', 'refine')
  assert.deepEqual(calls.slice(2), [
    ['question', 'bridge-chat', 'session-from-host', 'q1', answers],
    ['plan', 'bridge-chat', 'session-from-host', 'p2', 'refine'],
  ])
})

test('agent panel loader binds the real host event subscription and cleanup', async () => {
  let received
  let handler
  let unsubscribed = false
  const events = {
    on(listener) {
      assert.equal(this, events)
      handler = listener
      return () => { unsubscribed = true }
    },
  }
  const module = await createAgentPanelLoader({
    loadModule: async () => ({ mount(_root, context) { received = context; return () => {} } }),
  })()
  module.mount({}, { aicode: { events } })
  const seen = []
  const off = received.callbacks.subscribe((event) => seen.push(event))
  const event = { name: 'chat.run.finished', payload: { sessionId: 'session-events', status: 'success' } }
  handler(event)
  assert.deepEqual(seen, [event])
  assert.equal(unsubscribed, false)
  off()
  assert.equal(unsubscribed, true)
})

test('agent panel loader preserves explicitly supplied subscriptions and does not invent events', async () => {
  let received
  const module = await createAgentPanelLoader({
    loadModule: async () => ({ mount(_root, context) { received = context; return () => {} } }),
  })()
  module.mount({}, {})
  assert.equal(received.callbacks.subscribe, undefined)
  const subscribe = () => () => {}
  module.mount({}, { aicode: { events: { on() { throw new Error('不可替换显式订阅') } } }, callbacks: { subscribe } })
  assert.equal(received.callbacks.subscribe, subscribe)
})

test('handoff loader submits only on generate and returns a queued acknowledgement after acceptance', async () => {
  const sent = []
  const received = await mountedHandoffContext({
    sessionId: 'handoff-session-current',
    aicode: {
      chat: {
        async sendMessage(sessionId, text) {
          sent.push({ sessionId, text })
          return { accepted: true, messageId: 'm-1' }
        },
      },
    },
  })
  assert.equal(sent.length, 0)
  const result = await received.onGenerate({ action: 'generate', target: 'vue', directory: 'src/app', screens: [], screenIds: [] })
  assert.deepEqual(result, { status: 'queued', service: 'ai-session', accepted: true })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].sessionId, 'handoff-session-current')
  assert.match(sent[0].text, /用户已点击“生成交接”/)
  assert.match(sent[0].text, /此次请求仅表示交接任务已提交/)
})

test('handoff loader rejects every response that is not accepted true', async () => {
  const received = await mountedHandoffContext({
    sessionId: 'handoff-session-denied',
    aicode: { chat: { async sendMessage() { return { accepted: false } } } },
  })
  await assert.rejects(
    received.onGenerate({ action: 'generate', target: 'react', directory: 'src', screens: [], screenIds: [] }),
    /宿主未接受交接任务/,
  )
})

test('handoff loader leaves generate callback absent without a valid current session or bridge', async () => {
  let sendCount = 0
  const chat = { async sendMessage() { sendCount += 1; return { accepted: true } } }
  const noSession = await mountedHandoffContext({ sessionId: '  ', aicode: { chat } })
  const noBridge = await mountedHandoffContext({ sessionId: 'handoff-session-no-bridge', aicode: {} })
  assert.equal(noSession.onGenerate, undefined)
  assert.equal(noBridge.onGenerate, undefined)
  assert.equal(sendCount, 0)
})

test('handoff loader includes all payload fields and tells the session not to invent verification', async () => {
  const sent = []
  const received = await mountedHandoffContext({
    sessionId: 'handoff-session-payload',
    aicode: { chat: { async sendMessage(sessionId, text) { sent.push({ sessionId, text }); return { accepted: true } } } },
  })
  const payload = {
    action: 'generate',
    target: 'react',
    framework: 'react',
    directory: 'src/screens',
    destination: 'src/screens',
    dest: 'src/screens',
    projectName: 'Demo',
    screenId: null,
    screen: null,
    screens: [{ id: 'home', title: '首页', sourcePath: 'design/home', route: '/' }],
    screenIds: ['home'],
    custom: { preserved: true },
  }
  await received.onGenerate(payload)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].sessionId, 'handoff-session-payload')
  assert.ok(sent[0].text.includes(JSON.stringify(payload)))
  assert.match(sent[0].text, /目标目录："src\/screens"/)
  assert.match(sent[0].text, /屏幕 ID：\["home"\]/)
  assert.match(sent[0].text, /权限与审批流程/)
  assert.match(sent[0].text, /不得臆造截图/)
  assert.doesNotMatch(sent[0].text, /已通过截图检查/)
})

test('handoff loader does not wire onCompare without an actual capture adapter', async () => {
  let compareCount = 0
  const suppliedCompare = async () => { compareCount += 1; return { accepted: true } }
  const received = await mountedHandoffContext({
    sessionId: 'handoff-session-compare',
    aicode: { chat: { async sendMessage() { return { accepted: true } } } },
    onCompare: suppliedCompare,
    callbacks: { onCompare: suppliedCompare },
    actions: { compareScreens: suppliedCompare },
  })
  assert.equal(received.onCompare, undefined)
  assert.equal(received.callbacks.onCompare, undefined)
  assert.equal(received.actions.compareScreens, undefined)
  assert.equal(compareCount, 0)
})

test('new-design loader sends a complete DesignRequest to the real current session callback', async () => {
  let received
  const calls = []
  const module = await createNewDesignPanelLoader({
    loadModule: async () => ({
      mount(_root, context) {
        received = context
        return () => {}
      },
    }),
  })()
  module.mount({}, {
    sessionId: 'android-session-17',
    aicode: {
      chat: {
        async sendMessage(sessionId, message) {
          calls.push({ sessionId, message })
          return { accepted: true }
        },
      },
    },
  })
  const request = designRequest({ brief: '做一个手机记账首页，能看本月支出，也能快速记一笔。' })
  const response = await received.onSubmit(request)
  assert.deepEqual(response, { accepted: true })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].sessionId, 'android-session-17')
  assert.equal(typeof calls[0].message, 'string')
  assert.match(calls[0].message, /新建设计任务/)
  assert.match(calls[0].message, /做一个手机记账首页，能看本月支出，也能快速记一笔。/)
  assert.match(calls[0].message, /请以 "src\/features\/designs\/mobile-home\/index\.html" 为入口/)
  assert.match(calls[0].message, /<meta name="dsh-design" content="app">/)
  assert.match(calls[0].message, /<meta name="dsh-size" content="390x844">/)
  assert.match(calls[0].message, /若目标目录不存在/)
  assert.match(calls[0].message, /通过当前会话正常工具权限\/审批流程创建该目录/)
  assert.match(calls[0].message, /没有实际完成时不要声称项目工作区或设计已创建/)
  assert.match(calls[0].message, /src\/features\/designs\/mobile-home/)
  assert.match(calls[0].message, /载体 mobile-app/)
  assert.match(calls[0].message, /尺寸 390 × 844/)
  assert.match(calls[0].message, /风格 brand-custom/)
  assert.match(calls[0].message, /设计规范 custom/)
  assert.match(calls[0].message, /模板 reference/)
  assert.match(calls[0].message, /模式 directions/)
  assert.match(calls[0].message, /完整 DesignRequest/)
  assert.ok(calls[0].message.includes(JSON.stringify(request)))
  assert.equal(received.onPickReference, undefined)
})

test('new-design loader accepts a missing session when the host can create one on submit', async () => {
  let received
  const calls = []
  const module = await createNewDesignPanelLoader({
    loadModule: async () => ({ mount(_root, context) { received = context; return () => {} } }),
  })()
  module.mount({}, {
    workspace: '/workspace/design',
    contextKey: 'ctx-1',
    aicode: {
      async context() { return { workspace: '/workspace/design', contextKey: 'ctx-1' } },
      chat: {
        async createSession(options) { calls.push(['createSession', options]); return { session: { id: 'created-session' } } },
        async sendMessage(sessionId, text) { calls.push(['sendMessage', sessionId, text]); return { accepted: true, sessionId } },
      },
    },
  })
  const response = await received.onSubmit(designRequest())
  assert.equal(response.accepted, true)
  assert.deepEqual(calls[0], ['createSession', { title: '新建设计', mode: 'build' }])
  assert.equal(calls[1][1], 'created-session')
  assert.equal(received.sessionId, 'created-session')
})

test('new-design loader does not send after the panel is disposed while creating a session', async () => {
  let received
  let resolveCreated
  let sendCount = 0
  const module = await createNewDesignPanelLoader({
    loadModule: async () => ({ mount(_root, context) { received = context; return () => {} } }),
  })()
  const cleanup = module.mount({}, {
    workspace: '/workspace/design',
    contextKey: 'ctx-1',
    aicode: {
      async context() { return { workspace: '/workspace/design', contextKey: 'ctx-1' } },
      chat: {
        createSession() { return new Promise((resolve) => { resolveCreated = resolve }) },
        async sendMessage() { sendCount += 1; return { accepted: true } },
      },
    },
  })
  const pending = received.onSubmit(designRequest())
  await nextTick()
  await nextTick()
  cleanup()
  resolveCreated({ session: { id: 'created-session' } })
  await assert.rejects(pending, /已关闭/)
  assert.equal(sendCount, 0)
})

test('new-design loader rejects a workspace or session change after creating a session', async () => {
  let received
  let contextReads = 0
  let sendCount = 0
  const module = await createNewDesignPanelLoader({
    loadModule: async () => ({ mount(_root, context) { received = context; return () => {} } }),
  })()
  module.mount({}, {
    workspace: '/workspace/design',
    contextKey: 'ctx-1',
    aicode: {
      async context() {
        contextReads += 1
        return contextReads === 1
          ? { workspace: '/workspace/design', contextKey: 'ctx-1' }
          : { workspace: '/workspace/design', contextKey: 'ctx-1', sessionId: 'other-session' }
      },
      chat: {
        async createSession() { return { session: { id: 'created-session' } } },
        async sendMessage() { sendCount += 1; return { accepted: true } },
      },
    },
  })
  await assert.rejects(received.onSubmit(designRequest()), /工作区或会话已变化/)
  assert.equal(sendCount, 0)
})

test('new-design loader still rejects a missing session when the host cannot create one', async () => {
  let received
  const module = await createNewDesignPanelLoader({
    loadModule: async () => ({ mount(_root, context) { received = context; return () => {} } }),
  })()
  module.mount({}, { aicode: { chat: { async sendMessage() { return { accepted: true } } } } })
  await assert.rejects(received.onSubmit(designRequest()), /不支持创建会话/)
})

test('new-design loader rejects a missing chat bridge', async () => {
  const module = await createNewDesignPanelLoader({ loadModule: async () => ({ mount() { throw new Error('must not mount') } }) })()
  assert.throws(() => module.mount({}, { sessionId: 'session-1' }), /宿主未提供会话消息能力/)
})

test('new-design loader rejects a non-accepted response without claiming submission', async () => {
  let received
  const module = await createNewDesignPanelLoader({
    loadModule: async () => ({
      mount(_root, context) {
        received = context
        return () => {}
      },
    }),
  })()
  module.mount({}, {
    sessionId: 'session-accepted-false',
    aicode: { chat: { async sendMessage() { return { accepted: false } } } },
  })
  await assert.rejects(received.onSubmit(designRequest()), /宿主未接受新建设计任务/)
})

test('new-design loader propagates sendMessage exceptions to the feature', async () => {
  let received
  const failure = new Error('当前会话桥已断开')
  const module = await createNewDesignPanelLoader({
    loadModule: async () => ({
      mount(_root, context) {
        received = context
        return () => {}
      },
    }),
  })()
  module.mount({}, {
    sessionId: 'session-throws',
    aicode: { chat: { async sendMessage() { throw failure } } },
  })
  await assert.rejects(received.onSubmit(designRequest()), (error) => error === failure)
})

test('new-design loader maps Android onBack and exposes the host cleanup callback', async () => {
  let received
  let registeredHandler
  let cleanupCount = 0
  const cleanup = () => { cleanupCount += 1 }
  const onBack = () => 'close-workspace'
  const aicode = {
    chat: { async sendMessage() { return { accepted: true } } },
    ui: {
      onBack(handler) {
        registeredHandler = handler
        return cleanup
      },
    },
  }
  const module = await createNewDesignPanelLoader({
    loadModule: async () => ({
      mount(_root, context) {
        received = context
        return () => {}
      },
    }),
  })()
  module.mount({}, { sessionId: 'session-back', aicode, onBack })
  assert.equal(received.onBack, onBack)
  assert.equal(typeof received.registerSystemBackHandler, 'function')
  const remove = received.registerSystemBackHandler(onBack)
  assert.equal(registeredHandler, onBack)
  assert.equal(remove, cleanup)
  remove()
  assert.equal(cleanupCount, 1)
})

test('new-design loader passes user content as plain text without executing it', async () => {
  let received
  let sentMessage
  const module = await createNewDesignPanelLoader({
    loadModule: async () => ({
      mount(_root, context) {
        received = context
        return () => {}
      },
    }),
  })()
  module.mount({}, {
    sessionId: 'session-plain-text',
    aicode: {
      chat: {
        async sendMessage(_sessionId, message) {
          sentMessage = message
          return { accepted: true }
        },
      },
    },
  })
  const userText = 'javascript:throw new Error("user text executed")'
  await received.onSubmit(designRequest({ customSpecification: userText }))
  assert.equal(typeof sentMessage, 'string')
  assert.match(sentMessage, /javascript:throw new Error/)
  assert.match(sentMessage, /user text executed/)
})

test('new-design loader opens the submitted session only after accepted submission and closes the panel', async () => {
  let received
  const openedSessions = []
  let closeCount = 0
  const module = await createNewDesignPanelLoader({
    loadModule: async () => ({ mount(_root, context) { received = context; return () => {} } }),
  })()
  module.mount({}, {
    sessionId: 'session-open-design',
    aicode: {
      chat: {
        async sendMessage() { return { accepted: true } },
        async openSession(sessionId) {
          openedSessions.push(sessionId)
          return { accepted: true, sessionId }
        },
      },
      ui: { async close() { closeCount += 1 } },
    },
  })
  await assert.rejects(received.onOpenSession(), /请先提交设计需求/)
  await received.onSubmit(designRequest({ brief: '提交后打开当前会话。' }))
  await received.onOpenSession()
  assert.deepEqual(openedSessions, ['session-open-design'])
  assert.equal(closeCount, 1)
})

test('new-design loader opens the submitted entry with the current scope for relative and workspace-absolute paths', async () => {
  for (const saveLocation of ['src/features/designs/relative-home', '/workspace/design/src/features/designs/absolute-home']) {
    let received
    const statCalls = []
    const opened = []
    let projectOpened = 0
    const module = await createNewDesignPanelLoader({
      loadModule: async () => ({ mount(_root, context) { received = context; return () => {} } }),
    })()
    module.mount({}, {
      workspace: '/workspace/design',
      contextKey: 'ctx-open-design',
      sessionId: 'session-open-design',
      onOpenPath: async (request) => { opened.push(request); return true },
      onProjectOpened: () => { projectOpened += 1 },
      aicode: {
        async context() { return { workspace: '/workspace/design', contextKey: 'ctx-open-design', sessionId: 'session-open-design' } },
        chat: { async sendMessage() { return { accepted: true } } },
        fs: {
          async stat(path, options) {
            statCalls.push({ path, options })
            return { exists: true, isDir: false, isSymlink: false }
          },
        },
      },
    })
    await received.onSubmit(designRequest({ saveLocation }))
    await received.onOpenDesign()
    const relativeEntry = `${saveLocation}/index.html`
    const validEntries = new Set([relativeEntry, saveLocation.startsWith('/') ? relativeEntry : `/workspace/design/${relativeEntry}`])
    assert.equal(statCalls.length, 1)
    assert.ok(validEntries.has(statCalls[0].path), `unexpected entry path: ${statCalls[0].path}`)
    assert.deepEqual(statCalls[0].options, { contextKey: 'ctx-open-design' })
    assert.deepEqual(opened, [{ path: statCalls[0].path }])
    assert.equal(projectOpened, 1)
  }
})

test('new-design loader rejects opening before a successful submission and when sendMessage is not accepted', async () => {
  let received
  let statCount = 0
  let openSessionCount = 0
  let openPathCount = 0
  const module = await createNewDesignPanelLoader({
    loadModule: async () => ({ mount(_root, context) { received = context; return () => {} } }),
  })()
  module.mount({}, {
    sessionId: 'session-not-accepted',
    onOpenPath: async () => { openPathCount += 1; return true },
    aicode: {
      chat: {
        async sendMessage() { return { accepted: false } },
        async openSession() { openSessionCount += 1; return { accepted: true } },
      },
      fs: { async stat() { statCount += 1; return { exists: true } } },
    },
  })
  await assert.rejects(received.onOpenSession(), /请先提交设计需求/)
  await assert.rejects(received.onOpenDesign(), /请先提交设计需求/)
  await assert.rejects(received.onSubmit(designRequest()), /宿主未接受新建设计任务/)
  await assert.rejects(received.onOpenSession(), /请先提交设计需求/)
  await assert.rejects(received.onOpenDesign(), /请先提交设计需求/)
  assert.equal(openSessionCount, 0)
  assert.equal(statCount, 0)
  assert.equal(openPathCount, 0)
})

test('new-design loader refuses the submitted entry when it does not exist yet', async () => {
  let received
  const statCalls = []
  let openPathCount = 0
  const module = await createNewDesignPanelLoader({
    loadModule: async () => ({ mount(_root, context) { received = context; return () => {} } }),
  })()
  module.mount({}, {
    workspace: '/workspace/design',
    contextKey: 'ctx-missing-entry',
    sessionId: 'session-missing-entry',
    onOpenPath: async () => { openPathCount += 1; return true },
    aicode: {
      async context() { return { workspace: '/workspace/design', contextKey: 'ctx-missing-entry', sessionId: 'session-missing-entry' } },
      chat: { async sendMessage() { return { accepted: true } } },
      fs: {
        async stat(path, options) {
          statCalls.push({ path, options })
          return { exists: false }
        },
      },
    },
  })
  await received.onSubmit(designRequest({ saveLocation: 'src/features/designs/not-yet-generated' }))
  await assert.rejects(received.onOpenDesign(), /网页尚未生成/)
  assert.equal(statCalls.length, 1)
  assert.ok(/(?:^|\/)not-yet-generated\/index\.html$/.test(statCalls[0].path))
  assert.deepEqual(statCalls[0].options, { contextKey: 'ctx-missing-entry' })
  assert.equal(openPathCount, 0)
})

test('new-design loader refuses the unchanged placeholder entry until generation replaces it', async () => {
  let received
  let content = '<main></main>'
  const opened = []
  const module = await createNewDesignPanelLoader({
    loadModule: async () => ({ mount(_root, context) { received = context; return () => {} } }),
  })()
  module.mount({}, {
    workspace: '/workspace/design',
    contextKey: 'ctx-stale-entry',
    sessionId: 'session-stale-entry',
    onOpenPath: async (request) => { opened.push(request); return true },
    aicode: {
      async context() { return { workspace: '/workspace/design', contextKey: 'ctx-stale-entry', sessionId: 'session-stale-entry' } },
      chat: { async sendMessage() { return { accepted: true } } },
      fs: {
        async stat() { return { exists: true, isDir: false, isSymlink: false } },
        async read() { return { content, size: content.length } },
      },
    },
  })
  await received.onSubmit(designRequest({ saveLocation: 'src/features/designs/placeholder-home' }))
  await assert.rejects(received.onOpenDesign(), /仍是提交前的内容/)
  assert.equal(opened.length, 0)
  content = '<main>新的记账首页</main>'
  await received.onOpenDesign()
  assert.equal(opened.length, 1)
})

test('new-design loader blocks open actions after the workspace or session scope becomes stale', async () => {
  let received
  let contextReads = 0
  let openSessionCount = 0
  let statCount = 0
  let openPathCount = 0
  const module = await createNewDesignPanelLoader({
    loadModule: async () => ({ mount(_root, context) { received = context; return () => {} } }),
  })()
  module.mount({}, {
    workspace: '/workspace/design',
    contextKey: 'ctx-current',
    sessionId: 'session-current',
    onOpenPath: async () => { openPathCount += 1; return true },
    aicode: {
      async context() {
        contextReads += 1
        return contextReads === 1
          ? { workspace: '/workspace/design', contextKey: 'ctx-current', sessionId: 'session-current' }
          : { workspace: '/workspace/other', contextKey: 'ctx-expired', sessionId: 'session-current' }
      },
      chat: {
        async sendMessage() { return { accepted: true } },
        async openSession() { openSessionCount += 1; return { accepted: true } },
      },
      fs: { async stat() { statCount += 1; return { exists: true } } },
    },
  })
  await received.onSubmit(designRequest())
  await assert.rejects(received.onOpenSession(), /工作区或会话已变化/)
  await assert.rejects(received.onOpenDesign(), /工作区或会话已变化/)
  assert.equal(openSessionCount, 0)
  assert.equal(statCount, 0)
  assert.equal(openPathCount, 0)
})

test('new-design loader uses the newly created session for submission and opening the session', async () => {
  let received
  const calls = []
  let contextReads = 0
  let closeCount = 0
  const module = await createNewDesignPanelLoader({
    loadModule: async () => ({ mount(_root, context) { received = context; return () => {} } }),
  })()
  module.mount({}, {
    workspace: '/workspace/design',
    contextKey: 'ctx-new-session',
    aicode: {
      async context() {
        contextReads += 1
        return {
          workspace: '/workspace/design',
          contextKey: 'ctx-new-session',
          ...(contextReads > 1 ? { sessionId: 'session-created-for-design' } : {}),
        }
      },
      chat: {
        async createSession(options) {
          calls.push(['createSession', options])
          return { session: { id: 'session-created-for-design' } }
        },
        async sendMessage(sessionId, text) {
          calls.push(['sendMessage', sessionId, text])
          return { accepted: true, sessionId }
        },
        async openSession(sessionId) {
          calls.push(['openSession', sessionId])
          return { accepted: true, sessionId }
        },
      },
      ui: { async close() { closeCount += 1 } },
    },
  })
  const request = designRequest({ brief: '新会话路径回归。' })
  await received.onSubmit(request)
  await received.onOpenSession()
  assert.deepEqual(calls.map(([name, value]) => [name, value]), [
    ['createSession', { title: '新建设计', mode: 'build' }],
    ['sendMessage', 'session-created-for-design'],
    ['openSession', 'session-created-for-design'],
  ])
  assert.ok(calls[1][2].includes(JSON.stringify(request)))
  assert.equal(received.sessionId, 'session-created-for-design')
  assert.equal(closeCount, 1)
})

test('assets registry loader supplies packaged catalog data through same-origin fetch and preserves host actions', async () => {
  const baseUrl = 'https://app.test/extension/assets/data/'
  const origin = 'https://app.test'
  const requests = []
  const received = []
  let receivedContext
  let cleanupCount = 0
  let resolveTerminal
  const terminalState = new Promise((resolve) => { resolveTerminal = resolve })
  const onUseAsTemplate = () => 'host-owned'
  const fetchImpl = async (input, init) => {
    const url = new URL(input)
    requests.push({ url: url.href, init })
    assert.equal(url.origin, origin)
    const filename = url.pathname.slice(new URL(baseUrl).pathname.length)
    assert.ok(filename && !filename.includes('/'))
    const content = await (await import('node:fs/promises')).readFile(new URL(`../assets/data/${filename}`, import.meta.url), 'utf8')
    return { ok: true, status: 200, json: async () => JSON.parse(content) }
  }
  const load = createAssetsPanelLoader({
    baseUrl,
    origin,
    fetchImpl,
    loadUiModule: async () => ({
      mount(_root, context) {
        receivedContext = context
        context.subscribe((snapshot) => {
          received.push(snapshot)
          if (snapshot.status === 'success' || snapshot.status === 'error') resolveTerminal(snapshot)
        })
        return () => { cleanupCount += 1 }
      },
    }),
    loadCatalogModule: () => import('../assets/index.mjs'),
  })
  const module = await load()
  const root = {}
  const cleanup = module.mount(root, { onUseAsTemplate })
  const finalState = await terminalState
  assert.equal(finalState.status, 'success')
  assert.ok(finalState.items.length > 0)
  assert.ok(finalState.items.some((item) => item.type === 'icon' && item.category === 'icons'))
  assert.ok(finalState.items.some((item) => item.description || item.source || item.tags.length))
  assert.equal(received[0].status, 'loading')
  assert.equal(received.at(-1).status, 'success')
  assert.equal(receivedContext.onUseAsTemplate, onUseAsTemplate)
  assert.equal(receivedContext.onUseAsReferenceImage, undefined)
  assert.ok(requests.length >= 2)
  assert.ok(requests.every(({ url, init }) => url.startsWith(baseUrl) && init.credentials === 'same-origin'))
  cleanup()
  cleanup()
  assert.equal(cleanupCount, 1)
})

test('assets metadata actions send only bounded text through the active session and require host acceptance', async () => {
  const sent = []
  let received
  const module = await createAssetsPanelLoader({
    baseUrl: 'https://app.test/assets/data/',
    origin: 'https://app.test',
    fetchImpl: async () => { throw new Error('stub catalog must not fetch') },
    loadUiModule: async () => ({ mount(_root, context) { received = context; return () => {} } }),
    loadCatalogModule: async () => ({
      DATA_BASE_URL: 'https://app.test/assets/data/',
      createAssetCatalog: () => ({ load: async () => [] }),
    }),
  })()
  module.mount({}, {
    sessionId: 'session-assets',
    aicode: { chat: { async sendMessage(sessionId, text) { sent.push({ sessionId, text }); return { accepted: true } } } },
  })
  await received.onAddToConversation({ raw: { id: 'photo-01', title: '参考照片', type: 'photo', license: 'NOT_DECLARED', resource: { status: 'metadata-only' } } })
  await received.onUseAsTemplate({ raw: { id: 'style-01', title: '简洁风格', type: 'style', license: 'MIT', resource: { status: 'bundled-record' } } })
  assert.equal(sent.length, 2)
  assert.ok(sent.every((entry) => entry.sessionId === 'session-assets'))
  assert.match(sent[0].text, /不包含可用图片附件或本地文件路径/)
  assert.match(sent[0].text, /NOT_DECLARED/)
  assert.match(sent[1].text, /不要假设可读取它/)

  const deniedModule = await createAssetsPanelLoader({
    baseUrl: 'https://app.test/assets/data/',
    origin: 'https://app.test',
    fetchImpl: async () => { throw new Error('stub catalog must not fetch') },
    loadUiModule: async () => ({ mount(_root, context) { received = context; return () => {} } }),
    loadCatalogModule: async () => ({
      DATA_BASE_URL: 'https://app.test/assets/data/',
      createAssetCatalog: () => ({ load: async () => [] }),
    }),
  })()
  deniedModule.mount({}, { sessionId: 'session-assets', aicode: { chat: { async sendMessage() { return { accepted: false } } } } })
  await assert.rejects(received.onAddToConversation({ id: 'photo-01', title: '参考照片' }), /未接受素材任务/)
})

test('assets loader exposes catalog failures and retry transitions without leaving stale loading state', async () => {
  const baseUrl = 'https://app.test/retry/assets/data/'
  const origin = 'https://app.test'
  const fs = await import('node:fs/promises')
  const states = []
  let context
  let requestCount = 0
  const module = await createAssetsPanelLoader({
    baseUrl,
    origin,
    fetchImpl: async (input) => {
      requestCount += 1
      if (requestCount === 1) return { ok: false, status: 503 }
      const url = new URL(input)
      const filename = url.pathname.slice(new URL(baseUrl).pathname.length)
      const content = await fs.readFile(new URL(`../assets/data/${filename}`, import.meta.url), 'utf8')
      return { ok: true, status: 200, json: async () => JSON.parse(content) }
    },
    loadUiModule: async () => ({
      mount(_root, nextContext) {
        context = nextContext
        nextContext.subscribe((snapshot) => states.push(snapshot.status))
        return () => {}
      },
    }),
    loadCatalogModule: () => import('../assets/index.mjs'),
  })()
  module.mount({}, {})
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(context.getState().status, 'error')
  assert.equal(context.getState().error.message.includes('503'), true)
  await context.onRetry()
  assert.equal(context.getState().status, 'success')
  assert.deepEqual(states.slice(0, 4), ['loading', 'loading', 'error', 'loading'])
  assert.ok(states.includes('success'))
})

test('packaged asset loader refuses cross-origin and non-allowlisted JSON without fetching', async () => {
  let requestCount = 0
  const loader = createPackagedAssetJsonLoader({
    baseUrl: 'https://app.test/assets/data/',
    origin: 'https://app.test',
    fetchImpl: async () => { requestCount += 1; return { ok: true, json: async () => ({}) } },
  })
  await assert.rejects(loader('https://remote.test/manifest.json'), /External asset data requests are blocked/)
  await assert.rejects(loader('https://app.test/assets/data/unknown.json'), /allowlist/)
  await assert.rejects(loader('https://app.test/assets/data/%2e%2e/manifest.json'), /outside the packaged data directory|allowlist/)
  assert.equal(requestCount, 0)
})

test('FeaturePanelAdapter mounts, remounts on context update, and disposes idempotently', async () => {
  const host = fakeHost()
  const mounts = []
  const cleanups = []
  const descriptor = {
    id: 'example',
    load: async () => ({
      mount(root, context) {
        mounts.push({ root, context })
        root.children.push(context.value)
        return () => cleanups.push(context.value)
      },
    }),
  }
  const adapter = new FeaturePanelAdapter(descriptor)
  await adapter.mount(host, { value: 'one' })
  await adapter.update({ value: 'two' })
  assert.equal(mounts.length, 2)
  assert.deepEqual(cleanups, ['one'])
  assert.deepEqual(host.children, ['two'])
  adapter.dispose()
  adapter.dispose()
  assert.deepEqual(cleanups, ['one', 'two'])
})

test('FeaturePanelAdapter applies updated context after an in-flight mount settles', async () => {
  const host = fakeHost()
  let resolveMount
  const mountContexts = []
  const cleanups = []
  const adapter = new FeaturePanelAdapter({
    id: 'pending',
    load: async () => ({
      mount: (_root, context) => {
        mountContexts.push(context.value)
        if (context.value === 'first') return new Promise((resolve) => { resolveMount = resolve })
        return () => cleanups.push(context.value)
      },
    }),
  })
  const mounting = adapter.mount(host, { value: 'first' })
  await new Promise((resolve) => setImmediate(resolve))
  const updating = adapter.update({ value: 'latest' })
  resolveMount(() => cleanups.push('first'))
  await Promise.all([mounting, updating])
  assert.deepEqual(mountContexts, ['first', 'latest'])
  assert.deepEqual(cleanups, ['first'])
  adapter.dispose()
  assert.deepEqual(cleanups, ['first', 'latest'])
})

test('FeaturePanelAdapter disposes a feature that resolves after a newer request', async () => {
  const host = fakeHost()
  let resolveMount
  let cleanupCount = 0
  const descriptor = {
    id: 'slow',
    load: async () => ({
      mount: () => new Promise((resolve) => { resolveMount = resolve }),
    }),
  }
  const adapter = new FeaturePanelAdapter(descriptor)
  const mounting = adapter.mount(host)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(typeof resolveMount, 'function')
  adapter.dispose()
  resolveMount(() => { cleanupCount += 1 })
  await mounting
  assert.equal(cleanupCount, 1)
})

test('shell styles include responsive navigation and reduced-motion/slow-update fallback', () => {
  assert.match(UI_STYLES, /max-width:\s*860px/)
  assert.match(UI_STYLES, /prefers-reduced-motion:\s*reduce/)
  assert.match(UI_STYLES, /update:\s*slow/)
  assert.match(UI_STYLES, /transition:\s*none/)
  assert.match(UI_STYLES, /\.ui-bottom-nav\s*\{[^}]*position:\s*fixed;[^}]*grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/)
  assert.doesNotMatch(UI_STYLES, /data-view="home"\]\s+\.ui-(bottom-nav|menu-button)/)
  assert.match(UI_STYLES, /@media \(max-width: 700px\)[\s\S]*?\.ui-home-shortcuts\s*\{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/)
  assert.match(UI_STYLES, /\.ui-toolbar\[hidden\][^{]*\{ display: none; \}/)
  assert.doesNotMatch(UI_STYLES, /animation:\s*[^;]+width/)
})
