import { createDefaultPanelRegistry } from './panels.mjs'
import { createDesignStore } from './design-store.mjs'
import { UI_STYLES } from './styles.mjs'
import { createBrowserBar } from './browser-bar.mjs'

const STATUS_LABELS = Object.freeze({
  idle: '等待操作',
  ready: '已就绪',
  loading: '正在加载',
  error: '发生错误',
})
const TRANSITION_MS = 240
const HOME_ID = 'home'

export const PRIMARY_NAVIGATION = Object.freeze([
  Object.freeze({ id: 'project', label: '项目', icon: '▦', panelIds: Object.freeze(['project']), description: '打开我的项目和最近使用' }),
  Object.freeze({ id: 'edit', label: '编辑', icon: '✎', panelIds: Object.freeze(['canvas', 'element-edit']), description: '编辑当前设计内容' }),
  Object.freeze({ id: 'preview', label: '预览', icon: '▣', panelIds: Object.freeze(['device', 'prototype']), description: '查看当前设计预览' }),
  Object.freeze({ id: 'export', label: '导出', icon: '⇩', panelIds: Object.freeze(['export']), description: '导出当前设计产物' }),
])

export const MORE_NAVIGATION_GROUPS = Object.freeze([
  Object.freeze({ id: 'creation', title: '开始与素材', panelIds: Object.freeze(['assets', 'gallery', 'references', 'new-design']) }),
  Object.freeze({ id: 'editing', title: '编辑与批注', panelIds: Object.freeze(['element-edit', 'design-system', 'annotation', 'notes', 'page-settings', 'mock-data']) }),
  Object.freeze({ id: 'preview', title: '预览与检查', panelIds: Object.freeze(['quality', 'frames', 'prototype', 'prototype-links']) }),
  Object.freeze({ id: 'delivery', title: '保存与交接', panelIds: Object.freeze(['history', 'share', 'handoff']) }),
  Object.freeze({ id: 'resources', title: '助手与命令', panelIds: Object.freeze(['agent', 'run-progress', 'command']) }),
])

const HOME_TOOLS = ['assets', 'gallery', 'references', 'element-edit', 'quality', 'history']
const TOOL_KEYWORDS = Object.freeze({
  assets: '图标 照片 图片 组件 字体 风格 素材库',
  gallery: '灵感 模板 示例 图库',
  'new-design': 'AI 生成 创建',
  'design-system': '设计规范 颜色 字体 主题',
  'element-edit': '修改文字 改字 改色',
  notes: '笔记 备注',
  annotation: '批注 反馈',
  quality: '检测 体检 排版 溢出',
  frames: '设备框 外壳 尺寸',
  history: '备份 还原',
  share: '分享 保存位置',
  agent: 'AI 聊天 对话',
  export: '下载 截图 HTML PNG ZIP',
})

const NAV_PATHS = Object.freeze({
  studio: 'M3 4h18v16H3zM3 9h18M10 9v11',
  back: 'M15 5l-7 7 7 7',
  dock: 'M20 10V5a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h5M13 13h9v7h-9zM7 8l3 3M7 11h3V8',
  play: 'M6 4v16l13-8Z',
  refresh: 'M20 10a8 8 0 1 0-1 6M20 4v6h-6',
  blueprint: 'M2 4h13v16H2zM2 8h13M5 6h.1M7 6h.1M5 11h7M5 14h4M12 10h10v12H12zM14 12h6v4h-6zM14 18h5M16 20h2',
  next: 'M9 5l7 7-7 7',
  tools: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  close: 'M6 6l12 12M6 18 18 6',
  project: 'M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 3h18',
  edit: 'M14 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M9 15l1-4 9-9 3 3-9 9-4 1Zm7-10 3 3',
  preview: 'M3 12s3.5-7 9-7 9 7 9 7-3.5 7-9 7-9-7-9-7Zm12 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  export: 'M12 3v12m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  recent: 'M3 10a9 9 0 1 1 2 8M3 4v6h6m3-3v5l4 2',
  'new-design': 'M12 4v16M4 12h16',
  assets: 'M3 4h7v7H3zM3 15h7v6H3zM14 14h7v7h-7zM17 2l5 5-5 5-5-5Z',
  agent: 'M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9l-5 4V4Zm4 5h9m-9 4h6',
  'design-system': 'M4 3h16v18H4zM4 9h16m-9 0v12',
  annotation: 'M3 4h18v13h-6l-4 4v-4H3zM8 9h8m-8 4h4',
  notes: 'M5 3h14v12l-6 6H5zM13 21v-6h6M8 7h8m-8 4h5',
  gallery: 'M3 4h18v16H3zM3 17l5-6 4 4 4-5 5 6M9 8h.01',
  references: 'M7 3h14v14H7zM3 7v14h14M7 15l5-5 3 3 3-3 3 3',
  'mock-data': 'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0Zm0 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
  'element-edit': 'M3 3l6 17 3-7 7-3ZM13 13l7 7',
  quality: 'M6 5H4v16h16V5h-2M8 3h8v4H8zm0 11 3 3 5-6',
  handoff: 'M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  share: 'M5 3h12l4 4v14H3V3zm2 0v6h9V3M7 21v-7h10v7',
  'run-progress': 'M2 12h5l3-8 4 16 3-8h5',
  'prototype-links': 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 6a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  command: 'M3 4h18v16H3zm4 4 4 4-4 4m6 0h4',
  'page-settings': 'M3 7h5m4 0h9M8 5h4v4H8zM3 17h10m4 0h4m-8-2h4v4h-4z',
  frames: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6m5-8h8v10H8z',
  prototype: 'M4 3h16v18H4zm6 5 6 4-6 4z',
})

function navigationIcon(doc, item) {
  const icon = createElement(doc, 'span', 'ui-nav-icon')
  icon.setAttribute('aria-hidden', 'true')
  const iconId = { history: 'recent', canvas: 'edit', device: 'preview' }[item.id] || item.id
  const path = Object.hasOwn(NAV_PATHS, iconId) && NAV_PATHS[iconId]
  if (!path) {
    icon.textContent = item.icon
    return icon
  }
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  const line = doc.createElementNS('http://www.w3.org/2000/svg', 'path')
  line.setAttribute('d', path)
  svg.append(line)
  icon.append(svg)
  return icon
}

export function getNavigationModel(registry) {
  if (!registry || typeof registry.has !== 'function' || typeof registry.list !== 'function') {
    throw new TypeError('Navigation model requires a panel registry')
  }
  const primary = PRIMARY_NAVIGATION.map((item) => ({
    ...item,
    panelId: item.panelIds.find((panelId) => registry.has(panelId)) || '',
  }))
  const primaryPanelIds = new Set(primary.map((item) => item.panelId).filter(Boolean))
  const assigned = new Set()
  const groups = MORE_NAVIGATION_GROUPS.map((group) => ({
    ...group,
    panels: group.panelIds.map((panelId) => registry.get(panelId)).filter((panel) => {
      if (!panel || primaryPanelIds.has(panel.id) || assigned.has(panel.id)) return false
      assigned.add(panel.id)
      return true
    }),
  })).filter((group) => group.panels.length)
  const fallback = registry.list().filter((panel) => !primaryPanelIds.has(panel.id) && !assigned.has(panel.id))
  if (fallback.length) groups.push({ id: 'other', title: '其他功能', panels: fallback })
  return { primary, groups }
}

function text(value, fallback = '') {
  return value === null || value === undefined ? fallback : String(value)
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function routeFromLocation(location, registry, fallbackId) {
  try {
    const requested = new URL(location.href).searchParams.get('panel')
    if (requested === HOME_ID) return HOME_ID
    if (registry.has(requested)) return requested
    const logical = PRIMARY_NAVIGATION.find((item) => item.id === requested)
    return logical?.panelIds.find((panelId) => registry.has(panelId)) || fallbackId
  } catch {
    return fallbackId
  }
}

function routeUrl(location, panelId, projectView = '') {
  const url = new URL(location.href)
  if (panelId) url.searchParams.set('panel', panelId)
  else url.searchParams.delete('panel')
  if (panelId === 'project' && projectView === 'recent') url.searchParams.set('projectView', 'recent')
  else url.searchParams.delete('projectView')
  return `${url.pathname}${url.search}${url.hash}`
}

function cleanupOf(value) {
  if (typeof value === 'function') return value
  if (value && typeof value.dispose === 'function') return () => value.dispose()
  if (value && typeof value.unmount === 'function') return () => value.unmount()
  return () => {}
}

function designScope(context) {
  const workspace = typeof context?.workspace === 'string' ? context.workspace.trim() : ''
  const contextKey = typeof context?.contextKey === 'string' ? context.contextKey.trim() : ''
  return workspace && contextKey ? { workspace, contextKey } : null
}

function createElement(doc, tag, className, content) {
  const element = doc.createElement(tag)
  if (className) element.className = className
  if (content !== undefined) element.textContent = content
  return element
}

export class FeaturePanelAdapter {
  constructor(descriptor) {
    if (!descriptor || typeof descriptor.load !== 'function') throw new TypeError('Feature panel requires a registry descriptor')
    this.descriptor = descriptor
    this.host = null
    this.context = {}
    this.module = null
    this.instance = null
    this.cleanup = () => {}
    this.disposed = false
    this.sequence = 0
    this.pending = null
  }

  async mount(host, context = {}) {
    if (this.disposed) throw new Error('Cannot mount a disposed panel adapter')
    if (!host || !host.ownerDocument) throw new TypeError('Panel mount requires a DOM element')
    this.host = host
    this.context = { ...context }
    const sequence = ++this.sequence
    const operation = (async () => {
      const module = await this.descriptor.load()
      if (this.disposed || sequence !== this.sequence) return this
      const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
      if (typeof mountFeature !== 'function') throw new TypeError(`Panel ${this.descriptor.id} does not export mount`)
      this.module = module
      const instance = await mountFeature(host, { ...this.context })
      const cleanup = cleanupOf(instance)
      if (this.disposed || sequence !== this.sequence) {
        cleanup()
        return this
      }
      this.instance = instance
      this.cleanup = cleanup
      return this
    })()
    this.pending = operation
    try {
      await operation
      return this
    } finally {
      if (this.pending === operation) this.pending = null
    }
  }

  async update(nextContext = {}) {
    if (this.disposed) return this
    this.context = { ...this.context, ...nextContext }
    if (!this.host) return this
    if (this.pending) {
      const pending = this.pending
      this.sequence += 1
      try { await pending } catch {}
      if (this.disposed) return this
    }
    if (this.instance && typeof this.instance.update === 'function') {
      await this.instance.update(this.context)
      return this
    }
    const host = this.host
    const module = this.module || await this.descriptor.load()
    if (this.disposed) return this
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError(`Panel ${this.descriptor.id} does not export mount`)
    this.cleanup()
    this.instance = null
    this.cleanup = () => {}
    host.replaceChildren()
    return this.mount(host, this.context)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.sequence += 1
    try { this.cleanup() } finally {
      this.instance = null
      this.module = null
      this.host = null
      this.cleanup = () => {}
    }
  }
}

export function mount(root, options = {}) {
  if (typeof root === 'string') root = globalThis.document?.querySelector(root)
  if (!root || !root.ownerDocument) throw new TypeError('ui.mount requires a DOM root')
  const doc = root.ownerDocument
  const win = doc.defaultView || globalThis.window
  if (!win) throw new TypeError('ui.mount requires a window')
  const registry = options.registry || createDefaultPanelRegistry()
  if (typeof registry.list !== 'function' || typeof registry.get !== 'function') throw new TypeError('Panel registry must provide list() and get()')

  const app = createElement(doc, 'div', 'ui-shell')
  app.dataset.uiShell = 'true'
  app.dataset.hasError = 'false'
  const style = createElement(doc, 'style')
  style.dataset.uiShellStyles = 'true'
  style.textContent = UI_STYLES

  const browserBar = createBrowserBar({ win, doc, context: options.context || {}, icon: id => navigationIcon(doc, { id }), toast })
  if (browserBar) app.dataset.browser = 'true'
  const header = createElement(doc, 'header', 'ui-header')
  const brand = createElement(doc, 'div', 'ui-brand')
  const brandMark = createElement(doc, 'span', 'ui-brand-mark', options.brandMark)
  if (!options.brandMark) brandMark.append(navigationIcon(doc, { id: 'studio' }))
  brandMark.setAttribute('aria-hidden', 'true')
  const brandCopy = createElement(doc, 'div', 'ui-brand-copy')
  brandCopy.append(createElement(doc, 'strong', '', options.subtitle || options.title || '设计工作台'))
  brand.title = options.title || 'Design Studio'
  brand.append(brandMark, brandCopy)
  const headerEnd = createElement(doc, 'div', 'ui-header-end')
  if (browserBar) headerEnd.append(browserBar.dock)
  let closeWorkbenchButton = null
  if (typeof options.onClose === 'function') {
    closeWorkbenchButton = createElement(doc, 'button', 'ui-icon-button ui-workbench-close', '返回预览')
    closeWorkbenchButton.type = 'button'
    closeWorkbenchButton.setAttribute('aria-label', '返回预览')
    closeWorkbenchButton.title = '返回预览'
    if (browserBar) closeWorkbenchButton.replaceChildren(navigationIcon(doc, { id: 'preview' }))
    closeWorkbenchButton.addEventListener('click', options.onClose)
    headerEnd.append(closeWorkbenchButton)
  }
  const menuButton = createElement(doc, 'button', 'ui-icon-button ui-menu-button')
  menuButton.type = 'button'
  menuButton.append(navigationIcon(doc, { id: 'tools' }), doc.createTextNode('工具'))
  if (browserBar) menuButton.replaceChildren(menuButton.firstElementChild)
  menuButton.setAttribute('aria-label', '打开更多工具')
  menuButton.setAttribute('aria-haspopup', 'dialog')
  menuButton.setAttribute('aria-expanded', 'false')
  const status = createElement(doc, 'div', 'ui-status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.dataset.status = 'idle'
  const statusDot = createElement(doc, 'span', 'ui-status-dot')
  statusDot.setAttribute('aria-hidden', 'true')
  const statusLabel = createElement(doc, 'span', '', STATUS_LABELS.idle)
  status.append(statusDot, statusLabel)
  const pageTitle = createElement(doc, 'strong', 'ui-page-title')
  const pageInfo = createElement(doc, 'div', 'ui-page-info')
  pageInfo.append(pageTitle, status)
  headerEnd.append(menuButton)

  const workspace = createElement(doc, 'main', 'ui-workspace')
  const toolbar = createElement(doc, 'section', 'ui-toolbar')
  toolbar.hidden = true
  toolbar.setAttribute('aria-label', '面板缩放')
  const toolbarHeading = createElement(doc, 'strong', 'ui-toolbar-heading', '面板缩放')
  const toolbarTools = createElement(doc, 'div', 'ui-toolbar-tools')
  const backButton = createElement(doc, 'button', 'ui-back-button')
  backButton.type = 'button'
  backButton.append(navigationIcon(doc, { id: 'back' }), doc.createTextNode('返回'))
  backButton.setAttribute('aria-label', '返回上一个工作区视图')
  const zoomOut = createElement(doc, 'button', 'ui-tool-button', '−')
  zoomOut.type = 'button'
  zoomOut.setAttribute('aria-label', '缩小面板')
  const zoomValue = createElement(doc, 'span', 'ui-zoom-value', '100%')
  zoomValue.setAttribute('aria-live', 'polite')
  const zoomIn = createElement(doc, 'button', 'ui-tool-button', '+')
  zoomIn.type = 'button'
  zoomIn.setAttribute('aria-label', '放大面板')
  const zoomReset = createElement(doc, 'button', 'ui-tool-button', '重置')
  zoomReset.type = 'button'
  zoomReset.setAttribute('aria-label', '重置面板缩放')
  header.append(brand, backButton, pageInfo, headerEnd)
  toolbarTools.append(zoomOut, zoomValue, zoomIn, zoomReset)
  toolbar.append(toolbarHeading, toolbarTools)

  const stage = createElement(doc, 'section', 'ui-stage')
  stage.setAttribute('aria-label', '当前视图')
  const loading = createElement(doc, 'div', 'ui-loading')
  loading.hidden = true
  loading.setAttribute('role', 'status')
  const loadingMark = createElement(doc, 'span', 'ui-loading-mark')
  loadingMark.setAttribute('aria-hidden', 'true')
  loading.append(loadingMark, createElement(doc, 'strong', '', '正在加载…'))
  const empty = createElement(doc, 'div', 'ui-empty')
  empty.hidden = true
  empty.append(createElement(doc, 'strong', '', '暂无可用工具'), createElement(doc, 'p', '', '请重新打开工作台。'))
  const panelError = createElement(doc, 'section', 'ui-panel-error')
  panelError.hidden = true
  panelError.setAttribute('role', 'alert')
  const panelErrorTitle = createElement(doc, 'strong', '', '视图加载失败')
  const panelErrorText = createElement(doc, 'p', '', '')
  const retryButton = createElement(doc, 'button', 'ui-tool-button', '重新加载')
  retryButton.type = 'button'
  panelError.append(panelErrorTitle, panelErrorText, retryButton)
  const homeView = createElement(doc, 'section', 'ui-home')
  homeView.hidden = true
  homeView.setAttribute('aria-label', '开始使用')
  const allToolsButton = createElement(doc, 'button', 'ui-home-all-tools')
  allToolsButton.type = 'button'
  allToolsButton.append(doc.createTextNode('全部工具'), navigationIcon(doc, { id: 'next' }))
  allToolsButton.setAttribute('aria-haspopup', 'dialog')
  allToolsButton.setAttribute('aria-expanded', 'false')
  const panelHost = createElement(doc, 'div', 'ui-panel-host')
  stage.append(loading, empty, panelError, homeView, panelHost)
  workspace.append(toolbar, stage)

  const bottomNav = createElement(doc, 'nav', 'ui-nav ui-bottom-nav')
  bottomNav.setAttribute('aria-label', '主要工作区入口')

  const errorSlot = createElement(doc, 'section', 'ui-error-slot')
  errorSlot.hidden = true
  errorSlot.setAttribute('role', 'alert')
  const errorSymbol = createElement(doc, 'span', 'ui-error-symbol', '!')
  errorSymbol.setAttribute('aria-hidden', 'true')
  const errorCopy = createElement(doc, 'div', 'ui-error-copy')
  const errorTitle = createElement(doc, 'strong', '', '发生错误')
  const errorDetail = createElement(doc, 'span', '', '')
  errorCopy.append(errorTitle, errorDetail)
  const errorDismiss = createElement(doc, 'button', 'ui-error-dismiss', '×')
  errorDismiss.type = 'button'
  errorDismiss.setAttribute('aria-label', '关闭错误提示')
  errorSlot.append(errorSymbol, errorCopy, errorDismiss)
  const toastStack = createElement(doc, 'div', 'ui-toast-stack')
  toastStack.setAttribute('aria-live', 'polite')
  toastStack.setAttribute('aria-relevant', 'additions text')

  const drawerLayer = createElement(doc, 'div', 'ui-drawer-layer')
  drawerLayer.hidden = true
  drawerLayer.dataset.open = 'false'
  const drawer = createElement(doc, 'section', 'ui-drawer')
  drawer.setAttribute('role', 'dialog')
  drawer.setAttribute('aria-modal', 'true')
  drawer.setAttribute('aria-label', '全部工具')
  const drawerHead = createElement(doc, 'div', 'ui-drawer-head')
  drawerHead.append(createElement(doc, 'strong', '', '全部工具'))
  const drawerClose = createElement(doc, 'button', 'ui-icon-button ui-drawer-close')
  drawerClose.type = 'button'
  drawerClose.setAttribute('aria-label', '关闭工具菜单')
  drawerClose.append(navigationIcon(doc, { id: 'close' }))
  drawerHead.append(drawerClose)
  const searchBar = createElement(doc, 'div', 'ui-drawer-search-bar')
  const drawerSearch = createElement(doc, 'input', 'ui-drawer-search')
  drawerSearch.type = 'search'
  drawerSearch.autocomplete = 'off'
  drawerSearch.placeholder = '搜索工具，如图标、改字、导出'
  drawerSearch.setAttribute('aria-label', '搜索工具')
  const drawerClear = createElement(doc, 'button', 'ui-drawer-clear', '清空')
  drawerClear.type = 'button'
  drawerClear.hidden = true
  drawerClear.setAttribute('aria-label', '清空搜索')
  searchBar.append(navigationIcon(doc, { id: 'search' }), drawerSearch, drawerClear)
  const drawerList = createElement(doc, 'ul', 'ui-drawer-list')
  const drawerEmpty = createElement(doc, 'p', 'ui-drawer-empty')
  drawerEmpty.setAttribute('role', 'status')
  drawer.append(drawerHead, searchBar, drawerList, drawerEmpty)
  drawerLayer.append(drawer)
  app.append(style, header, workspace, bottomNav, errorSlot, toastStack, drawerLayer)
  root.append(app)

  const state = {
    activeId: HOME_ID,
    activeDescriptor: null,
    adapter: null,
    context: { ...(options.context || {}) },
    designStore: null,
    designScope: null,
    disposed: false,
    request: 0,
    zoom: 100,
    status: 'idle',
    statusText: STATUS_LABELS.idle,
    returnStack: [],
    backHandlers: [],
    routeContext: {},
    drawerReturnFocus: null,
    drawerTimer: 0,
    errorTimer: 0,
    toastTimers: new Set(),
    globalListeners: [],
  }

  function syncDesignStoreScope() {
    const nextScope = designScope(state.context)
    if (!nextScope) {
      state.designStore = null
      state.designScope = null
      state.context.screens = []
      state.context.initialScreens = []
      return
    }
    if (!state.designStore) {
      state.designStore = createDesignStore(nextScope)
      state.designScope = nextScope
      if (Array.isArray(state.context.initialScreens) && state.context.initialScreens.length) {
        const snapshot = state.designStore.dispatch({ type: 'screens.replace', screens: state.context.initialScreens })
        state.context.screens = snapshot.screens
        state.context.initialScreens = snapshot.screens
      }
      return
    }
    if (state.designScope?.workspace === nextScope.workspace && state.designScope?.contextKey === nextScope.contextKey) return
    state.designStore.dispatch({ type: 'context.reset', ...nextScope })
    state.designScope = nextScope
    state.context.screens = []
  }

  syncDesignStoreScope()

  function setStatus(nextStatus, message) {
    if (state.disposed) return
    const normalized = Object.hasOwn(STATUS_LABELS, nextStatus) ? nextStatus : 'idle'
    state.status = normalized
    state.statusText = text(message, STATUS_LABELS[normalized])
    status.dataset.status = normalized
    statusLabel.textContent = state.statusText.replace(`${state.activeDescriptor?.title}：`, '')
    status.title = state.statusText
    status.setAttribute('aria-label', `状态：${state.statusText}`)
    syncZoomTools()
  }

  function setLoading(isLoading, message = '正在加载…') {
    if (state.disposed) return
    loading.hidden = !isLoading
    loading.lastElementChild.textContent = text(message)
    panelHost.setAttribute('aria-busy', String(Boolean(isLoading)))
    syncZoomTools()
  }

  function showError(message, title = '发生错误') {
    if (state.disposed) return
    errorTitle.textContent = text(title)
    errorDetail.textContent = text(message, '未知错误')
    errorSlot.hidden = false
    app.dataset.hasError = 'true'
    win.clearTimeout(state.errorTimer)
    setStatus('error', `${errorTitle.textContent}：${errorDetail.textContent}`)
  }

  function clearError() {
    win.clearTimeout(state.errorTimer)
    errorSlot.hidden = true
    errorDetail.textContent = ''
    app.dataset.hasError = 'false'
    if (state.activeId) setStatus('ready', `${state.activeDescriptor?.title || '视图'}：已就绪`)
    else setStatus('idle')
  }

  function toast(message, kind = 'info', duration = 3600) {
    if (state.disposed || !text(message).trim()) return () => {}
    const safeKind = ['success', 'warning', 'error'].includes(kind) ? kind : 'info'
    const item = createElement(doc, 'div', 'ui-toast')
    item.dataset.kind = safeKind
    item.setAttribute('role', safeKind === 'error' ? 'alert' : 'status')
    const symbol = createElement(doc, 'span', 'ui-toast-symbol', safeKind === 'success' ? '✓' : safeKind === 'error' ? '!' : 'i')
    symbol.setAttribute('aria-hidden', 'true')
    const content = createElement(doc, 'span', '', text(message))
    item.append(symbol, content)
    toastStack.append(item)
    const remove = () => {
      win.clearTimeout(timer)
      state.toastTimers.delete(timer)
      item.remove()
    }
    const timer = win.setTimeout(remove, Math.max(1200, Number(duration) || 3600))
    state.toastTimers.add(timer)
    while (toastStack.children.length > 4) toastStack.firstElementChild?.remove()
    return remove
  }

  function makeContext(id, descriptor) {
    const store = state.designScope && designScope(state.context) ? state.designStore : null
    const localBack = () => {
      if (state.disposed || (!state.returnStack.length && state.activeId === HOME_ID)) return false
      void goBack()
      return true
    }
    const callbacks = isRecord(state.context.callbacks) ? state.context.callbacks : {}
    const uiCallbacks = isRecord(callbacks.ui) ? callbacks.ui : {}
    const onBack = (handler) => typeof handler === 'function' ? registerBackHandler(handler) : localBack()
    const api = {
      getState: () => ({ panelId: state.activeId, status: state.status, zoom: state.zoom }),
      navigate,
      onBack,
      registerBackHandler,
      onError: (message, title) => showError(message, title),
      onStatus: (nextStatus, message) => setStatus(nextStatus, message),
      setLoading,
      toast,
    }
    const commandContext = {}
    if (id === 'command' && !Array.isArray(state.context.commands)) {
      commandContext.open = true
      commandContext.commands = registry.list().filter((panel) => panel.id !== 'command').map((panel) => ({
        id: panel.id,
        label: panel.title,
        description: panel.description,
        category: MORE_NAVIGATION_GROUPS.find((group) => group.panelIds.includes(panel.id))?.title || '工作区',
        disabled: !panelAvailable(panel.id),
        execute: () => navigate(panel.id, { replace: true }),
      }))
    }
    return {
      ...state.context,
      ...state.routeContext,
      ...commandContext,
      ...(store?.getState().screens.length ? { screens: store.getState().screens } : {}),
      callbacks: { ...callbacks, ui: { ...uiCallbacks, onBack } },
      designStore: store,
      subscribe: store ? store.subscribe : undefined,
      getDesignState: store ? store.getState : undefined,
      panelId: id,
      panel: descriptor,
      ui: api,
      toast,
      notify: toast,
      setStatus,
      setLoading,
      onError: showError,
      onBack,
      registerSystemBackHandler: registerBackHandler,
      navigate,
    }
  }

  function syncZoomTools() {
    const preview = state.activeId === 'device' || state.activeId === 'prototype'
    const screens = state.designStore?.getState().screens ?? state.context.screens
    toolbar.hidden = !preview || state.status !== 'ready' || !loading.hidden || !panelError.hidden || !errorSlot.hidden
      || !screens?.some?.((screen) => screen && (!screen.status || screen.status === 'ready'))
      || Boolean(win.matchMedia?.('(max-width: 700px)')?.matches)
    if (toolbar.hidden && state.zoom !== 100) updateZoom(100)
  }

  function updateZoom(next) {
    state.zoom = toolbar.hidden ? 100 : Math.max(70, Math.min(130, next))
    panelHost.style.zoom = `${state.zoom}%`
    zoomValue.textContent = `${state.zoom}%`
    zoomOut.disabled = state.zoom <= 70
    zoomIn.disabled = state.zoom >= 130
    zoomReset.disabled = state.zoom === 100
  }

  function panelAvailable(panelId) {
    if (!panelId || !registry.has(panelId)) return false
    if (panelId === 'project') {
      const context = state.context || {}
      return Boolean(typeof context.workspace === 'string' && context.workspace.trim()
        && typeof context.contextKey === 'string' && context.contextKey.trim())
    }
    if (panelId === 'new-design') {
      const context = state.context || {}
      return Boolean(typeof context?.aicode?.chat?.sendMessage === 'function'
        && (typeof context.sessionId === 'string' && context.sessionId.trim()
          || typeof context?.aicode?.chat?.createSession === 'function'))
    }
    return true
  }

  function makeNavigationButton({ item, panelId, className, routeId = item.id, onActivate }) {
    const button = createElement(doc, 'button', className)
    button.type = 'button'
    button.dataset.panelId = panelId || ''
    button.dataset.navigationId = item.id
    button.setAttribute('aria-label', item.description ? `${item.label}：${item.description}` : item.label)
    button.append(navigationIcon(doc, item), doc.createTextNode(item.label))
    button.title = item.description
    const available = panelAvailable(panelId)
    button.disabled = !available
    if (!available) {
      button.setAttribute('aria-disabled', 'true')
      button.title = `${item.label}暂不可用`
    } else {
      button.addEventListener('click', () => {
        closeDrawer(false)
        if (typeof onActivate === 'function') onActivate()
        else void navigate(routeId)
      })
    }
    return button
  }

  function renderHome() {
    homeView.replaceChildren()
    if (browserBar) homeView.append(browserBar.home)
    const actions = createElement(doc, 'div', 'ui-home-actions')
    actions.setAttribute('role', 'group')
    actions.setAttribute('aria-label', '新建或继续设计')
    const homeItems = [
      { id: 'new-design', label: '新建设计', description: '告诉 AI 你想做什么页面', panelId: registry.has('new-design') ? 'new-design' : '' },
      { id: 'project', label: '打开我的项目', description: '从工作区选择网页', panelId: registry.has('project') ? 'project' : '', projectView: 'browse' },
      { id: 'recent', label: '最近使用', description: '继续上次打开的网页', panelId: registry.has('project') ? 'project' : '', projectView: 'recent' },
    ]
    for (const item of homeItems) {
      const action = makeNavigationButton({
        item,
        panelId: item.panelId,
        className: 'ui-home-action',
        onActivate: item.projectView
          ? () => void navigate('project', { projectView: item.projectView })
          : undefined,
      })
      action.dataset.homeAction = item.id
      const label = createElement(doc, 'span', 'ui-home-action-copy')
      const description = !item.panelId ? '此功能暂不可用' : !action.disabled ? item.description
        : item.id === 'new-design' ? '请先打开 AiCode 对话' : '请先在 AiCode 选择工作区'
      label.append(createElement(doc, 'strong', '', item.label), createElement(doc, 'small', '', description))
      action.setAttribute('aria-label', `${item.label}：${description}`)
      action.replaceChildren(action.firstElementChild, label)
      if (!action.disabled) action.append(navigationIcon(doc, { id: 'next' }))
      actions.append(action)
    }
    const tools = createElement(doc, 'section', 'ui-home-tools')
    const toolsHead = createElement(doc, 'div', 'ui-home-tools-head')
    const shortcuts = createElement(doc, 'div', 'ui-home-shortcuts')
    for (const id of HOME_TOOLS) {
      const panel = registry.get(id)
      if (!panel) continue
      shortcuts.append(makeNavigationButton({
        item: { ...panel, label: panel.title }, panelId: id, className: 'ui-home-tool',
      }))
    }
    toolsHead.append(createElement(doc, 'h2', '', shortcuts.children.length ? '常用工具' : '工具'), allToolsButton)
    tools.append(toolsHead)
    if (shortcuts.children.length) tools.append(shortcuts)
    homeView.append(actions)
    if (registry.list().length) homeView.append(tools)
  }

  function renderDrawer(model = getNavigationModel(registry)) {
    const terms = drawerSearch.value.toLowerCase().trim().split(/\s+/).filter(Boolean)
    drawerClear.hidden = !drawerSearch.value
    drawerList.replaceChildren()
    drawerList.scrollTop = 0
    const primary = model.primary.filter((item) => item.panelId).map((item) => ({
      ...registry.get(item.panelId), keyword: item.label,
    }))
    const groups = [...model.groups, { id: 'primary', title: '主要操作', panels: primary }]
    for (const group of groups) {
      const groupItem = createElement(doc, 'li', 'ui-drawer-group')
      groupItem.append(createElement(doc, 'h3', 'ui-drawer-group-title', group.title))
      const groupList = createElement(doc, 'ul', 'ui-drawer-group-list')
      for (const descriptor of group.panels) {
        const searchText = [group.title, descriptor.title, descriptor.description, descriptor.id, descriptor.keyword, TOOL_KEYWORDS[descriptor.id]].join(' ').toLowerCase()
        if (!terms.every((term) => searchText.includes(term))) continue
        const item = createElement(doc, 'li')
        const drawerButton = makeNavigationButton({
          item: { ...descriptor, label: descriptor.title }, panelId: descriptor.id, className: 'ui-drawer-button',
        })
        drawerButton.dataset.moreGroup = group.id
        if (descriptor.id === state.activeId) drawerButton.setAttribute('aria-current', 'page')
        if (drawerButton.disabled) {
          const hint = descriptor.id === 'new-design' ? '请先打开对话' : '请先选择工作区'
          drawerButton.setAttribute('aria-label', `${descriptor.title}：${hint}`)
          const label = createElement(doc, 'span', '', descriptor.title)
          label.append(createElement(doc, 'small', '', hint))
          drawerButton.replaceChildren(drawerButton.firstElementChild, label)
        }
        item.append(drawerButton)
        groupList.append(item)
      }
      if (!groupList.children.length) continue
      groupItem.append(groupList)
      drawerList.append(groupItem)
    }
    drawerEmpty.hidden = drawerList.children.length > 0
    drawerEmpty.textContent = terms.length ? '没找到匹配的工具，试试其他关键词。' : '暂无可用工具。'
  }

  function drawRoutes() {
    bottomNav.replaceChildren()
    const model = getNavigationModel(registry)
    for (const item of model.primary) {
      const button = makeNavigationButton({ item, panelId: item.panelId, className: 'ui-nav-button ui-bottom-nav-button' })
      button.dataset.primary = 'true'
      bottomNav.append(button)
    }
    renderDrawer(model)
    renderHome()
    updateRouteState()
  }

  function activePrimaryId() {
    return PRIMARY_NAVIGATION.find((item) => item.panelIds.includes(state.activeId))?.id || ''
  }

  function updateRouteState() {
    const primaryId = activePrimaryId()
    for (const button of bottomNav.querySelectorAll('[data-navigation-id]')) {
      if (button.dataset.navigationId === primaryId) button.setAttribute('aria-current', 'page')
      else button.removeAttribute('aria-current')
    }
    const descriptor = registry.get(state.activeId)
    state.activeDescriptor = descriptor
    const isHome = state.activeId === HOME_ID
    app.dataset.view = isHome ? 'home' : 'workspace'
    if (browserBar) {
      const label = isHome ? brandCopy : pageInfo
      if (browserBar.connection.parentNode !== label) label.append(browserBar.connection)
    }
    app.dataset.panelId = state.activeId
    const recent = state.activeId === 'project' && state.routeContext.projectView === 'recent'
    pageTitle.textContent = isHome ? '设计工作台' : recent ? '最近使用' : descriptor?.title || '工作区'
    pageTitle.title = pageTitle.textContent
    backButton.hidden = isHome
    backButton.disabled = isHome
    menuButton.setAttribute('aria-label', isHome ? '打开全部工具' : `打开全部工具；当前${pageTitle.textContent}`)
    syncZoomTools()
  }

  function openDrawer() {
    if (state.disposed) return
    win.clearTimeout(state.drawerTimer)
    if (drawerLayer.dataset.open === 'true') return
    state.drawerReturnFocus = doc.activeElement
    drawerSearch.value = ''
    renderDrawer()
    drawerLayer.hidden = false
    drawerLayer.inert = false
    header.inert = workspace.inert = bottomNav.inert = true
    drawerLayer.dataset.open = 'true'
    menuButton.setAttribute('aria-expanded', 'true')
    allToolsButton.setAttribute('aria-expanded', 'true')
    win.requestAnimationFrame(() => {
      if (!state.disposed && drawerLayer.dataset.open === 'true') drawerClose.focus()
    })
  }

  function closeDrawer(restoreFocus = true) {
    if (drawerLayer.hidden || drawerLayer.dataset.open === 'false') return
    drawerLayer.dataset.open = 'false'
    drawerLayer.inert = true
    header.inert = workspace.inert = bottomNav.inert = false
    menuButton.setAttribute('aria-expanded', 'false')
    allToolsButton.setAttribute('aria-expanded', 'false')
    win.clearTimeout(state.drawerTimer)
    state.drawerTimer = win.setTimeout(() => {
      if (drawerLayer.dataset.open !== 'false') return
      drawerLayer.hidden = true
      if (restoreFocus && state.drawerReturnFocus?.isConnected) state.drawerReturnFocus.focus({ preventScroll: true })
    }, (win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches || win.matchMedia?.('(update: slow)')?.matches) ? 0 : TRANSITION_MS)
  }

  function syncHistory(id) {
    if (browserBar) return
    try {
      const route = routeUrl(win.location, id, state.routeContext.projectView)
      const payload = { ...(win.history.state || {}), __uiShell: true, panel: id }
      if (id === 'project') payload.projectView = state.routeContext.projectView || 'browse'
      else delete payload.projectView
      // AiCode 先消费 WebView 历史，新增历史项会跳过抽屉与面板的返回处理器。
      win.history.replaceState(payload, '', route)
    } catch {}
  }

  function resolvePanelId(id) {
    const requested = text(id).trim()
    if (requested === HOME_ID) return HOME_ID
    if (registry.has(requested)) return requested
    const logical = PRIMARY_NAVIGATION.find((item) => item.id === requested)
    return logical?.panelIds.find((panelId) => registry.has(panelId)) || ''
  }

  async function loadPanel(id) {
    const resolvedId = resolvePanelId(id)
    const descriptor = resolvedId && resolvedId !== HOME_ID ? registry.get(resolvedId) : null
    const request = ++state.request
    state.adapter?.dispose()
    state.adapter = null
    state.activeId = resolvedId || HOME_ID
    root.scrollTop = 0
    state.activeDescriptor = descriptor
    drawRoutes()
    panelError.hidden = true
    panelErrorText.textContent = ''
    panelHost.replaceChildren()
    if (state.activeId === HOME_ID) {
      const hasPanels = registry.list().length > 0
      setLoading(false)
      empty.hidden = hasPanels
      panelError.hidden = true
      panelHost.hidden = true
      homeView.hidden = !hasPanels
      setStatus('idle', hasPanels ? '请选择下一步' : '暂无可用工具')
      updateRouteState()
      return
    }
    homeView.hidden = true
    panelHost.hidden = false
    if (!descriptor) {
      setLoading(false)
      empty.hidden = false
      setStatus('idle', registry.list().length ? '当前视图不可用' : '没有注册可用视图')
      updateRouteState()
      return
    }
    empty.hidden = true
    setLoading(true, `正在加载${descriptor.title}，请稍候。`)
    setStatus('loading', `正在加载：${descriptor.title}`)
    const adapter = new FeaturePanelAdapter(descriptor)
    state.adapter = adapter
    try {
      await adapter.mount(panelHost, makeContext(descriptor.id, descriptor))
      if (state.disposed || request !== state.request) {
        adapter.dispose()
        return
      }
      setLoading(false)
      setStatus('ready', `${descriptor.title}：已就绪`)
      panelHost.setAttribute('aria-label', descriptor.title)
    } catch (error) {
      if (state.disposed || request !== state.request) return
      adapter.dispose()
      state.adapter = null
      setLoading(false)
      panelHost.replaceChildren()
      panelErrorText.textContent = error instanceof Error ? error.message : text(error, '未知错误')
      panelError.hidden = false
      setStatus('error', `${descriptor.title}加载失败`)
    }
  }

  async function navigate(id, navigationOptions = {}) {
    if (state.disposed) return false
    const resolvedId = resolvePanelId(id)
    if (!resolvedId) {
      showError(`找不到可用功能「${text(id)}」。`, '功能不可用')
      return false
    }
    const routeContext = resolvedId === 'project'
      ? { projectView: navigationOptions.projectView === 'recent' ? 'recent' : 'browse' }
      : {}
    const sameRoute = resolvedId === state.activeId && routeContext.projectView === state.routeContext.projectView
    if (sameRoute && !navigationOptions.reload) {
      drawRoutes()
      if (state.adapter && state.activeDescriptor) {
        try { await state.adapter.update(makeContext(state.activeId, state.activeDescriptor)) }
        catch (error) { showError(error instanceof Error ? error.message : text(error), '视图更新失败'); return false }
      }
      return true
    }
    if (!sameRoute && state.activeId && navigationOptions.history !== false && !navigationOptions.replace) {
      state.returnStack.push({ id: state.activeId, routeContext: state.routeContext })
    }
    state.routeContext = routeContext
    syncHistory(resolvedId)
    await loadPanel(resolvedId)
    return true
  }

  async function goBack() {
    if (state.disposed || (!state.returnStack.length && state.activeId === HOME_ID)) return
    const previous = state.returnStack.pop() || { id: HOME_ID }
    await navigate(previous.id, { ...previous.routeContext, history: false })
    if (browserBar && !state.disposed && state.activeId === HOME_ID && previous.id === HOME_ID) {
      (closeWorkbenchButton || menuButton).focus({ preventScroll: true })
    }
  }

  function handleBack() {
    if (state.disposed) return false
    if (!drawerLayer.hidden && drawerLayer.dataset.open === 'true') {
      closeDrawer()
      return true
    }
    const panel = state.adapter?.instance
    if (typeof panel?.handleBack === 'function') {
      try {
        if (panel.handleBack() === true) return true
      } catch (error) {
        showError(error instanceof Error ? error.message : text(error), '返回操作失败')
        return true
      }
    }
    for (let index = state.backHandlers.length - 1; index >= 0; index -= 1) {
      try {
        const result = state.backHandlers[index]()
        if (result !== false) return true
      } catch (error) {
        showError(error instanceof Error ? error.message : text(error), '返回操作失败')
        return true
      }
    }
    if (!state.returnStack.length && state.activeId === HOME_ID) return false
    void goBack()
    return true
  }

  function registerBackHandler(handler) {
    if (typeof handler !== 'function') throw new TypeError('返回回调必须是函数。')
    if (state.disposed) return () => {}
    state.backHandlers.push(handler)
    let registered = true
    return () => {
      if (!registered) return
      registered = false
      const index = state.backHandlers.lastIndexOf(handler)
      if (index >= 0) state.backHandlers.splice(index, 1)
    }
  }

  function onGlobalError(event) {
    const message = event?.error?.message || event?.message || '页面发生未处理错误。'
    showError(message, '全局错误')
  }

  function onUnhandledRejection(event) {
    const reason = event?.reason
    showError(reason instanceof Error ? reason.message : text(reason, 'Promise 被拒绝。'), '异步错误')
  }

  function onToastEvent(event) {
    const detail = event?.detail
    if (typeof detail === 'string') toast(detail)
    else if (detail && typeof detail === 'object') toast(detail.message, detail.kind, detail.duration)
  }

  function onErrorEvent(event) {
    const detail = event?.detail
    if (typeof detail === 'string') showError(detail)
    else if (detail && typeof detail === 'object') showError(detail.message, detail.title)
  }

  function onLoadingEvent(event) {
    const detail = event?.detail
    if (typeof detail === 'boolean') setLoading(detail)
    else if (detail && typeof detail === 'object') setLoading(detail.active, detail.message)
  }

  const listen = (target, type, handler, listenerOptions) => {
    target.addEventListener(type, handler, listenerOptions)
    state.globalListeners.push(() => target.removeEventListener(type, handler, listenerOptions))
  }
  listen(win, 'error', onGlobalError)
  listen(win, 'unhandledrejection', onUnhandledRejection)
  listen(win, 'ui:toast', onToastEvent)
  listen(win, 'ui:error', onErrorEvent)
  listen(win, 'ui:loading', onLoadingEvent)
  listen(menuButton, 'click', openDrawer)
  listen(allToolsButton, 'click', openDrawer)
  listen(drawerSearch, 'input', () => renderDrawer())
  listen(drawerClear, 'click', () => {
    drawerSearch.value = ''
    renderDrawer()
    drawerSearch.focus()
  })
  listen(drawerClose, 'click', () => closeDrawer())
  listen(drawerLayer, 'click', (event) => { if (event.target === drawerLayer) closeDrawer() })
  listen(doc, 'keydown', (event) => {
    if (event.key === 'Escape') {
      if (handleBack()) {
        event.preventDefault()
        event.stopPropagation()
      }
      return
    }
    if (event.key !== 'Tab' || drawerLayer.hidden || drawerLayer.dataset.open !== 'true') return
    const focusable = [...drawer.querySelectorAll('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])')]
      .filter((node) => !node.hidden)
    if (!focusable.length) {
      event.preventDefault()
      drawer.focus()
      return
    }
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && (doc.activeElement === first || !drawer.contains(doc.activeElement))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (doc.activeElement === last || !drawer.contains(doc.activeElement))) {
      event.preventDefault()
      first.focus()
    }
  })
  listen(backButton, 'click', handleBack)
  listen(win, 'resize', syncZoomTools)
  listen(zoomOut, 'click', () => updateZoom(state.zoom - 10))
  listen(zoomIn, 'click', () => updateZoom(state.zoom + 10))
  listen(zoomReset, 'click', () => updateZoom(100))
  listen(retryButton, 'click', () => {
    if (state.activeId) void navigate(state.activeId, { ...state.routeContext, history: false, reload: true })
  })
  listen(errorDismiss, 'click', clearError)

  drawRoutes()
  updateZoom(100)
  const preferredInitial = options.initialPanel === HOME_ID
    ? HOME_ID
    : resolvePanelId(options.initialPanel) || HOME_ID
  const initialId = routeFromLocation(win.location, registry, preferredInitial)
  const initialRoute = new URL(win.location.href)
  state.routeContext = initialId === 'project'
    ? { projectView: initialRoute.searchParams.get('projectView') === 'recent' ? 'recent' : 'browse' }
    : {}
  if (initialId) {
    syncHistory(initialId)
    void loadPanel(initialId)
  } else {
    setLoading(false)
    empty.hidden = false
    setStatus('idle', '没有注册可用视图')
  }

  const api = {
    navigate,
    goBack,
    handleBack,
    getCloseButton: () => closeWorkbenchButton,
    registerBackHandler,
    getDesignScreens() {
      return state.designStore?.getState().screens
    },
    selectDesignScreen(screenId, requestId) {
      if (!state.designStore || state.disposed) return null
      const snapshot = state.designStore.dispatch({ type: 'screen.select', screenId })
      state.context.previewRequestId = requestId
      return snapshot
    },
    updateDesignScreens(screens, requestId) {
      if (!state.designStore || state.disposed) return null
      if (typeof requestId === 'string') state.context.previewRequestId = requestId
      const snapshot = state.designStore.dispatch({ type: 'screens.replace', screens })
      state.context.screens = snapshot.screens
      state.context.initialScreens = snapshot.screens
      syncZoomTools()
      if (['export', 'device', 'element-edit', 'quality'].includes(state.activeId) && state.adapter && state.activeDescriptor) {
        Promise.resolve(state.adapter.update(makeContext(state.activeId, state.activeDescriptor))).catch((error) => {
          if (!state.disposed) showError(error instanceof Error ? error.message : '视图状态更新失败。', '视图刷新失败')
        })
      }
      return snapshot
    },
    updateDesignSelection(message) {
      if (!state.designStore || !message || typeof message !== 'object'
        || message.channel !== 'aicode-design-studio' || message.version !== 1
        || message.type !== 'element:select' || typeof message.requestId !== 'string' || !message.requestId) return null
      return state.designStore.dispatch({ type: 'element.select', selection: message })
    },
    setStatus,
    setLoading,
    toast,
    showError,
    clearError,
    update(next = {}) {
      if (state.disposed) return Promise.resolve(api)
      if (next && typeof next === 'object') {
        state.context = { ...state.context, ...next }
        if (browserBar && Object.hasOwn(next, 'theme') && Object.keys(next).length === 1) return Promise.resolve(api)
      }
      syncDesignStoreScope()
      browserBar?.update(state.context)
      drawRoutes()
      if (!state.adapter || !state.activeDescriptor) return Promise.resolve(api)
      setStatus('loading', `正在更新：${state.activeDescriptor.title}`)
      return state.adapter.update(makeContext(state.activeId, state.activeDescriptor))
        .then(() => {
          if (!state.disposed) setStatus('ready', `${state.activeDescriptor.title}：已就绪`)
          return api
        })
        .catch((error) => {
          showError(error instanceof Error ? error.message : text(error), '视图更新失败')
          throw error
        })
    },
    getState() {
      return { panelId: state.activeId, status: state.status, statusText: state.statusText, zoom: state.zoom, drawerOpen: drawerLayer.dataset.open === 'true', projectView: state.routeContext.projectView || 'browse' }
    },
    dispose() {
      if (state.disposed) return
      syncHistory(HOME_ID)
      state.disposed = true
      browserBar?.dispose()
      state.request += 1
      state.adapter?.dispose()
      state.adapter = null
      state.backHandlers.length = 0
      win.clearTimeout(state.drawerTimer)
      win.clearTimeout(state.errorTimer)
      drawerLayer.hidden = true
      for (const timer of state.toastTimers) win.clearTimeout(timer)
      state.toastTimers.clear()
      for (const removeListener of state.globalListeners.splice(0)) removeListener()
      app.remove()
    },
  }
  return api
}

export { createDefaultPanelRegistry, PanelRegistry } from './panels.mjs'
export { previewDimensions } from './device-panel-loader.mjs'
export { UI_STYLES } from './styles.mjs'
export default mount
