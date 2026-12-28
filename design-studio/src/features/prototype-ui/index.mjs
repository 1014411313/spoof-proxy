const CHANNEL = 'aicode-design-studio'
const VERSION = 1
const MAX_URL_LENGTH = 2048
const MAX_REQUEST_ID_LENGTH = 128
const MAX_HISTORY_LENGTH = 256

const CSS = `
.prototype-ui, .prototype-ui *, .prototype-ui__preview, .prototype-ui__preview * { box-sizing: border-box; }
.prototype-ui, .prototype-ui__preview {
  --prototype-bg: var(--surface-muted, var(--bg, #f4f7fb));
  --prototype-panel: var(--surface, var(--bg-raised, #fff));
  --prototype-surface-strong: var(--surface-strong, #f2f6fc);
  --prototype-ink: var(--text, #172338);
  --prototype-muted: var(--text-muted, #65758f);
  --prototype-faint: var(--text-subtle, #8a98ad);
  --prototype-line: var(--line, #dce4ef);
  --prototype-line-strong: var(--line-strong, #bdcbe0);
  --prototype-accent: var(--accent, #315fe8);
  --prototype-accent-strong: var(--accent-strong, #2d5bb3);
  --prototype-accent-soft: var(--accent-soft, #edf2ff);
  --prototype-on-accent: var(--on-accent, #fff);
  --prototype-focus: var(--focus, #2e65bf);
  --prototype-success: var(--success, #168263);
  --prototype-success-soft: var(--success-soft, #eaf8f2);
  --prototype-warning: var(--warning, #a46712);
  --prototype-warning-soft: var(--warning-soft, rgba(164, 103, 18, .1));
  --prototype-danger: var(--danger, #ad3f4d);
  --prototype-danger-soft: var(--danger-soft, #fff0f1);
  width: 100%;
  min-width: 0;
  color: var(--prototype-ink);
  font: 400 var(--ds-body, 13px)/1.45 var(--font, system-ui, sans-serif);
  overflow-wrap: anywhere;
}
.prototype-ui [hidden], .prototype-ui__preview[hidden], .prototype-ui__preview [hidden], .prototype-ui__notice:empty { display: none; }
.prototype-ui__bar, .prototype-ui__summary, .prototype-ui__controls, .prototype-ui__preview-head, .prototype-ui__tools, .prototype-ui__page {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: var(--ds-gap, 8px);
}
.prototype-ui__bar { justify-content: space-between; flex-wrap: wrap; padding: 0 var(--ds-pad, 12px); }
.prototype-ui__summary { flex: 1 1 220px; flex-wrap: wrap; }
.prototype-ui__status, .prototype-ui__screen-count {
  display: inline-flex;
  align-items: center;
  min-height: 26px;
  padding: 4px 8px;
  border-radius: 6px;
  color: var(--prototype-muted);
  background: var(--prototype-panel);
  font-size: var(--ds-caption, 12px);
  font-weight: 650;
}
.prototype-ui__status[data-phase="active"] { color: var(--prototype-success); background: var(--prototype-success-soft); }
.prototype-ui__status[data-phase="static"] { color: var(--prototype-accent); background: var(--prototype-accent-soft); }
.prototype-ui__status[data-phase="error"] { color: var(--prototype-danger); background: var(--prototype-danger-soft); }
.prototype-ui__screen { min-width: 0; flex: 1 1 115px; }
.prototype-ui__screen-label, .prototype-ui__empty, .prototype-ui__address { font-size: var(--ds-caption, 12px); color: var(--prototype-muted); }
.prototype-ui__screen-name { margin-inline: 4px; }
.prototype-ui__controls, .prototype-ui__tools { flex-wrap: wrap; }
.prototype-ui .prototype-ui__button, .prototype-ui__preview .prototype-ui__button, .prototype-ui__screen-select {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  max-width: 100%;
  min-height: var(--ds-control, 44px);
  padding: 6px 10px;
  border: 1px solid var(--prototype-line-strong);
  border-radius: 8px;
  color: var(--prototype-ink);
  background: var(--prototype-panel);
  cursor: pointer;
  font: inherit;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.prototype-ui__button:focus-visible, .prototype-ui__screen-select:focus-visible, .prototype-ui__preview-frame:focus-visible, .prototype-ui summary:focus-visible { outline: 2px solid var(--prototype-focus); outline-offset: 2px; }
.prototype-ui__button:disabled, .prototype-ui__screen-select:disabled { cursor: not-allowed; opacity: .5; }
.prototype-ui__button:hover:not(:disabled) { border-color: var(--prototype-accent); }
.prototype-ui__button:active:not(:disabled) { opacity: .75; }
.prototype-ui__preview .prototype-ui__button--primary, .prototype-ui__preview-actions .prototype-ui__button[aria-pressed="true"] { border-color: var(--prototype-accent); color: var(--prototype-on-accent); background: var(--prototype-accent); }
.prototype-ui__preview-actions .prototype-ui__button[aria-pressed="true"] { box-shadow: inset 0 -3px 0 var(--prototype-on-accent); }
.prototype-ui .prototype-ui__button--quiet { border-color: transparent; background: transparent; }
.prototype-ui__notice { flex: 1 1 100%; min-width: 0; margin: 0; color: var(--prototype-muted); font-size: var(--ds-caption, 12px); }
.prototype-ui__notice[data-kind="error"] { color: var(--prototype-danger); }
.prototype-ui__preview {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: var(--ds-gap, 8px);
  padding: var(--ds-gap, 8px) var(--ds-pad, 12px) var(--ds-pad, 12px);
}
.prototype-ui__preview-head { justify-content: space-between; }
.prototype-ui__preview-head > div { min-width: 0; }
.prototype-ui__preview-title { min-width: 0; margin: 0; font-size: 14px; font-weight: 700; }
.prototype-ui__preview-caption { margin: 1px 0 0; color: var(--prototype-muted); font-size: var(--ds-caption, 12px); font-variant-numeric: tabular-nums; }
.prototype-ui__preview-head .prototype-ui__button { flex: none; }
.prototype-ui__preview-frame {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  place-items: start center;
  min-width: 0;
  max-height: min(58vh, 720px);
  overflow: auto;
  padding: 6px;
  border: 1px solid var(--prototype-line);
  border-radius: var(--ds-corner, 10px);
  background: var(--prototype-bg);
}
.prototype-ui__preview-image { display: block; width: auto; height: auto; max-width: 100%; max-height: calc(min(58vh, 720px) - 14px); object-fit: contain; }
.prototype-ui__preview-frame[data-size="width"] .prototype-ui__preview-image { width: 100%; max-height: none; }
.prototype-ui__preview-loading, .prototype-ui__preview-error { min-width: 0; margin: 12px 4px; color: var(--prototype-muted); font-size: var(--ds-caption, 12px); }
.prototype-ui__preview-error { color: var(--prototype-danger); }
.prototype-ui__preview-actions { display: flex; min-width: 0; align-items: stretch; gap: 6px; }
.prototype-ui__preview-actions > * { flex: 1 1 0; }
.prototype-ui__preview-actions .prototype-ui__step { flex: 0 0 auto; }
.prototype-ui__tools .prototype-ui__button, .prototype-ui__controls .prototype-ui__button { flex: 1 1 auto; }
.prototype-ui__pages { display: grid; min-width: 0; margin: 0; padding: 0; list-style: none; }
.prototype-ui__page { justify-content: space-between; padding: 5px 0; border-top: 1px solid var(--prototype-line); }
.prototype-ui__page .prototype-ui__button { flex: none; }
.prototype-ui__page-name { min-width: 0; }
@media (min-width: 840px) {
  .prototype-ui__preview[data-content="true"] { grid-template-columns: minmax(0, 1fr) minmax(264px, 32%); align-items: start; gap: 10px 14px; }
  .prototype-ui__preview[data-content="true"] > * { grid-column: 2; }
  .prototype-ui__preview[data-content="true"] .prototype-ui__preview-frame { grid-column: 1; grid-row: 1 / span 9; max-height: min(75vh, 900px); }
  .prototype-ui__preview-frame:not([data-size="width"]) .prototype-ui__preview-image { max-height: calc(min(75vh, 900px) - 14px); }
}
@media (max-width: 360px) {
  .prototype-ui .prototype-ui__button, .prototype-ui__preview .prototype-ui__button { padding-inline: 6px; }
  .prototype-ui__tools, .prototype-ui__controls { gap: 5px; }
}
`

const PHASE_LABELS = Object.freeze({
  loading: '连接中',
  waiting: '等待屏幕',
  active: '演示中',
  exited: '已退出',
  error: '连接失败',
})

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  try {
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
  } catch {
    return false
  }
}

function hasOnlyKeys(value, allowed, required) {
  const keys = Object.keys(value)
  return keys.every((key) => allowed.includes(key)) && required.every((key) => Object.prototype.hasOwnProperty.call(value, key))
}

function isBoundedString(value, minimum, maximum) {
  return typeof value === 'string'
    && value.length >= minimum
    && value.length <= maximum
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
}

function isSafeUrl(value) {
  return typeof value === 'string'
    && value.length >= 1
    && value.length <= MAX_URL_LENGTH
    && !/[\u0000-\u0020\u007f]/.test(value)
    && !/^(?:javascript|data|vbscript|file|blob):/i.test(value)
}

function isStrictEnvelope(value, type, payloadKeys, requiredPayloadKeys) {
  if (!isPlainObject(value) || !hasOnlyKeys(value, ['channel', 'version', 'type', 'requestId', 'payload'], ['channel', 'version', 'type', 'payload'])) return false
  if (value.channel !== CHANNEL || value.version !== VERSION || value.type !== type) return false
  if (value.requestId !== undefined && (typeof value.requestId !== 'string' || value.requestId.length < 1 || value.requestId.length > MAX_REQUEST_ID_LENGTH || /\s/.test(value.requestId))) return false
  return isPlainObject(value.payload) && hasOnlyKeys(value.payload, payloadKeys, requiredPayloadKeys)
}

export function isPreviewNavigateMessage(value) {
  return isStrictEnvelope(value, 'preview:navigate', ['url'], ['url']) && isSafeUrl(value.payload.url)
}

export function isPreviewUiMessage(value) {
  if (isPreviewNavigateMessage(value)) return true
  if (isStrictEnvelope(value, 'preview:ready', ['title', 'viewport', 'capabilities'], [])) {
    const payload = value.payload
    return (payload.title === undefined || isBoundedString(payload.title, 0, 256))
      && (payload.viewport === undefined || isPlainObject(payload.viewport)
        && hasOnlyKeys(payload.viewport, ['width', 'height'], ['width', 'height'])
        && Number.isInteger(payload.viewport.width) && Number.isInteger(payload.viewport.height)
        && payload.viewport.width > 0 && payload.viewport.height > 0
        && payload.viewport.width <= 100000 && payload.viewport.height <= 100000)
      && (payload.capabilities === undefined || Array.isArray(payload.capabilities)
        && payload.capabilities.length <= 32
        && payload.capabilities.every((item) => isBoundedString(item, 1, 64)))
  }
  if (isStrictEnvelope(value, 'preview:runtime-error', ['message', 'name', 'stack', 'line', 'column'], ['message'])) {
    const payload = value.payload
    return isBoundedString(payload.message, 1, 4096)
      && (payload.name === undefined || isBoundedString(payload.name, 0, 256))
      && (payload.stack === undefined || isBoundedString(payload.stack, 0, 8192))
      && (payload.line === undefined || Number.isInteger(payload.line) && payload.line >= 0 && payload.line <= 100000000)
      && (payload.column === undefined || Number.isInteger(payload.column) && payload.column >= 0 && payload.column <= 100000000)
  }
  if (isStrictEnvelope(value, 'preview:resource-error', ['tag', 'src', 'message'], ['tag'])) {
    const payload = value.payload
    return isBoundedString(payload.tag, 1, 64) && /^[a-z][a-z0-9-]*$/i.test(payload.tag)
      && (payload.src === undefined || isBoundedString(payload.src, 0, MAX_URL_LENGTH))
      && (payload.message === undefined || isBoundedString(payload.message, 0, 1024))
  }
  return false
}

function phaseOf(state) {
  return state.phase === 'exited' ? 'exited' : state.phase === 'loading' ? 'loading' : state.phase === 'error' ? 'error' : state.history.length ? 'active' : 'waiting'
}

function snapshotState(state) {
  return Object.freeze({
    phase: phaseOf(state),
    startUrl: state.startUrl,
    currentUrl: state.currentUrl,
    history: Object.freeze([...state.history]),
    notice: state.notice,
  })
}

export function createPrototypeState(initialUrl = '', options = {}) {
  const startUrl = isSafeUrl(initialUrl) ? initialUrl : ''
  return {
    phase: startUrl ? 'active' : options.loading === true ? 'loading' : 'waiting',
    startUrl,
    currentUrl: startUrl,
    history: startUrl ? [startUrl] : [],
    notice: '',
    noticeKind: 'info',
  }
}

export function recordPrototypeNavigation(state, url) {
  if (!state || state.phase === 'exited' || !isSafeUrl(url)) return { state, direction: 'none', changed: false }
  if (url === state.currentUrl) {
    if (state.phase === 'active') return { state, direction: 'none', changed: false }
    return { state: { ...state, phase: 'active', startUrl: state.startUrl || url, notice: '', noticeKind: 'info' }, direction: 'none', changed: true }
  }
  const previousIndex = state.history.lastIndexOf(url)
  const history = previousIndex >= 0
    ? state.history.slice(0, previousIndex + 1)
    : state.history.length + 1 <= MAX_HISTORY_LENGTH
      ? [...state.history, url]
      : [state.startUrl, ...[...state.history, url].slice(-(MAX_HISTORY_LENGTH - 1))]
  const direction = previousIndex >= 0 ? 'back' : 'forward'
  return {
    state: {
      ...state,
      phase: 'active',
      startUrl: state.startUrl || url,
      currentUrl: url,
      history,
      notice: '',
      noticeKind: 'info',
    },
    direction,
    changed: true,
  }
}

export function returnPrototypeState(state, fallbackUrl = '') {
  if (!state || state.phase === 'exited') return { state, url: '', direction: 'none', changed: false }
  if (state.history.length > 1) {
    const history = state.history.slice(0, -1)
    const url = history[history.length - 1]
    return { state: { ...state, phase: 'active', currentUrl: url, history, notice: '', noticeKind: 'info' }, url, direction: 'back', changed: true }
  }
  if (isSafeUrl(fallbackUrl) && fallbackUrl !== state.currentUrl) {
    const result = recordPrototypeNavigation(state, fallbackUrl)
    return { ...result, url: fallbackUrl, direction: 'fallback' }
  }
  const next = { ...state, notice: state.history.length ? '已是演示起始屏。' : '尚未收到可返回的屏幕。', noticeKind: 'info' }
  return { state: next, url: '', direction: 'none', changed: false }
}

export function resetPrototypeState(state) {
  if (!state) return createPrototypeState()
  if (!state.startUrl) return { ...createPrototypeState(), phase: state.phase === 'exited' ? 'exited' : 'waiting', notice: '尚未收到可重置的起始屏。' }
  return {
    ...state,
    phase: 'active',
    currentUrl: state.startUrl,
    history: [state.startUrl],
    notice: '',
    noticeKind: 'info',
  }
}

export function exitPrototypeState(state) {
  if (!state) return createPrototypeState()
  return { ...state, phase: 'exited', notice: '演示已退出。' }
}

function screenName(url) {
  if (!url) return ''
  try {
    const parsed = new URL(url, 'https://preview.invalid/')
    const segment = parsed.pathname.split('/').filter(Boolean).pop()
    if (segment) return decodeURIComponent(segment)
    return parsed.hostname === 'preview.invalid' ? '首页' : parsed.hostname
  } catch {
    return url
  }
}

function element(doc, tag, className, text) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = String(text)
  return node
}

function appendText(doc, parent, tag, className, text) {
  const node = element(doc, tag, className, text)
  parent.append(node)
  return node
}

function resolveUnsubscribe(result) {
  if (typeof result === 'function') return result
  if (result && typeof result.unsubscribe === 'function') return () => result.unsubscribe()
  return null
}

function safePngDataUrl(value) {
  return typeof value === 'string'
    && value.length <= 16 * 1024 * 1024
    && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
}

function safeInvoke(callback, args) {
  if (typeof callback !== 'function') return null
  try {
    callback(...args)
    return null
  } catch (error) {
    return error instanceof Error ? error.message : '宿主回调执行失败。'
  }
}

export function mount(root, context = {}) {
  const host = typeof root === 'string' ? globalThis.document?.querySelector(root) : root
  const doc = host?.ownerDocument || globalThis.document
  if (!host || !doc || typeof host.append !== 'function') throw new TypeError('prototype-ui mount 需要一个可挂载的 DOM 元素')
  const view = doc.defaultView || globalThis
  const options = isPlainObject(context) ? context : {}
  const isSnapshotPanel = options.safePrototypePreview === true
  const disabled = options.disabled === true || options.actionsDisabled === true
  let state = createPrototypeState(options.initialUrl || (isSnapshotPanel ? options.currentSourcePath : ''), {
    loading: !isSnapshotPanel && options.loading === true && typeof options.subscribe === 'function',
  })
  let disposed = false
  let unsubscribe = null
  let unregisterBackHandler = null
  let focusedAction = ''
  const screens = options.safePrototypePreview === true && Array.isArray(options.prototypeScreens)
    ? options.prototypeScreens.filter((screen) => screen && typeof screen.id === 'string' && screen.id.trim()).slice(0, 40)
    : []
  function currentSource() {
    try { return options.getCurrentPreviewSource?.() ?? options.currentPreviewSource } catch { return null }
  }
  const initialSource = isSnapshotPanel ? currentSource() : null
  let selectedScreenId = [initialSource?.id, initialSource?.screenId, options.selectedScreenId]
    .find((id) => screens.some((screen) => screen.id === id)) || screens[0]?.id || ''
  let switching = false
  let fitWidth = false
  let imageRequest = 0
  let imageController = null
  const style = element(doc, 'style')
  style.dataset.prototypeUi = 'true'
  style.textContent = CSS
  const app = element(doc, 'section', 'prototype-ui')
  app.setAttribute('aria-label', isSnapshotPanel ? '安全 PNG 手机预览状态' : '交互原型演示控制栏')
  const preview = element(doc, 'section', 'prototype-ui__preview')
  preview.setAttribute('aria-label', '手机安全预览')
  const previewHead = element(doc, 'div', 'prototype-ui__preview-head')
  const previewHeading = element(doc, 'div')
  const title = appendText(doc, previewHeading, 'h2', 'prototype-ui__preview-title', '暂无预览')
  const previewCaption = appendText(doc, previewHeading, 'p', 'prototype-ui__preview-caption', '')
  const toggleSize = element(doc, 'button', 'prototype-ui__button', '适合宽度')
  toggleSize.type = 'button'
  toggleSize.hidden = true
  toggleSize.disabled = disabled
  toggleSize.addEventListener('click', () => {
    fitWidth = !fitWidth
    previewFrame.dataset.size = fitWidth ? 'width' : 'fit'
    previewFrame.scrollTop = 0
    toggleSize.textContent = fitWidth ? '查看整屏' : '适合宽度'
  })
  previewHead.append(previewHeading, toggleSize)
  const previewFrame = element(doc, 'div', 'prototype-ui__preview-frame')
  previewFrame.setAttribute('aria-label', '静态预览图')
  previewFrame.tabIndex = 0
  const previewMessage = element(doc, 'p', 'prototype-ui__preview-loading', '正在读取预览…')
  previewMessage.setAttribute('role', 'status')
  previewMessage.setAttribute('aria-live', 'polite')
  previewFrame.append(previewMessage)
  const retry = element(doc, 'button', 'prototype-ui__button', '重试预览')
  retry.type = 'button'
  retry.disabled = disabled
  retry.addEventListener('click', renderPreviewImage)
  const screenPicker = element(doc, 'div', 'prototype-ui__preview-actions')
  screenPicker.setAttribute('role', 'group')
  screenPicker.setAttribute('aria-label', '选择预览屏幕')
  const tools = element(doc, 'div', 'prototype-ui__tools')
  const pageList = element(doc, 'ul', 'prototype-ui__pages')
  const pageHeading = element(doc, 'h3', 'prototype-ui__preview-title', '同目录页面')
  pageHeading.hidden = true
  const pageLinks = Array.isArray(options.safePageLinks) ? options.safePageLinks.slice(0, 100) : []
  const safePages = pageLinks.filter((page) => page && typeof page.filename === 'string' && typeof options.onOpenSafePage === 'function')
  const openCurrent = typeof options.onOpenCurrentPage === 'function' && options.canOpenCurrentPage === true
  const pageNotice = element(doc, 'p', 'prototype-ui__notice')
  pageNotice.setAttribute('role', 'status')
  const screenSelect = element(doc, 'select', 'prototype-ui__screen-select')
  const pageRows = []
  const currentPageName = element(doc, 'span', 'prototype-ui__page-name', String(options.currentSourcePath || '当前页面').split('/').at(-1) || '当前页面')
  function navigateButton(id, label, primary = false) {
    if (typeof options.navigate !== 'function') return
    const button = element(doc, 'button', `prototype-ui__button${primary ? ' prototype-ui__button--primary' : ''}`, label)
    button.type = 'button'
    button.disabled = disabled
    button.addEventListener('click', async () => {
      if (disposed || button.disabled) return
      try {
        if (await options.navigate(id) === false) showNotice(`无法${label}。`, 'error')
      } catch (error) { showNotice(error instanceof Error ? error.message : `无法${label}。`, 'error') }
    })
    tools.append(button)
  }
  function syncScreenPicker() {
    const index = screens.findIndex((screen) => screen.id === selectedScreenId)
    for (const control of screenPicker.children) {
      control.disabled = disabled || switching
      if (control.dataset.previewScreen) control.setAttribute('aria-pressed', String(control.dataset.previewScreen === selectedScreenId))
      else if (control.dataset.direction) control.disabled ||= !screens[index + Number(control.dataset.direction)]
      else screenSelect.value = selectedScreenId
    }
  }
  async function selectScreen(index) {
    const screen = screens[index]
    if (disposed || disabled || switching || !screen || selectedScreenId === screen.id) return
    if (typeof options.onSelectPreviewScreen === 'function') {
      switching = true
      syncScreenPicker()
      try {
        if (await options.onSelectPreviewScreen(screen.id) !== true) throw new Error('宿主未切换到所选画面，请重试。')
      } catch (error) {
        if (!disposed) showNotice(error instanceof Error ? error.message : '无法切换到所选画面。', 'error')
        return
      } finally {
        switching = false
        if (!disposed) syncScreenPicker()
      }
      if (disposed) return
      const source = currentSource()
      const path = source?.id === screen.id || source?.screenId === screen.id ? source.url : ''
      state = { ...state, currentUrl: isSafeUrl(path) ? path : '', notice: '' }
      currentPageName.textContent = state.currentUrl ? screenName(state.currentUrl) : screen.title || screen.id
      render()
    }
    selectedScreenId = screen.id
    renderPreviewImage()
  }
  preview.dataset.content = String(Boolean(screens.length))
  preview.append(previewHead)
  if (screens.length) {
    if (screens.length > 3) {
      screenSelect.setAttribute('aria-label', '选择屏幕')
      screenSelect.disabled = disabled
      screens.forEach((screen, index) => {
        const option = element(doc, 'option', '', `${index + 1} · ${screen.title || screen.id}`)
        option.value = screen.id
        screenSelect.append(option)
      })
      screenSelect.addEventListener('change', () => selectScreen(screenSelect.selectedIndex))
      for (const [direction, label] of [[-1, '上一屏'], [1, '下一屏']]) {
        const step = element(doc, 'button', 'prototype-ui__button prototype-ui__step', label)
        step.type = 'button'
        step.dataset.direction = String(direction)
        step.addEventListener('click', () => selectScreen(screenSelect.selectedIndex + direction))
        screenPicker.append(step)
        if (direction < 0) screenPicker.append(screenSelect)
      }
    } else if (screens.length > 1) {
      screens.forEach((screen, index) => {
        const choose = element(doc, 'button', 'prototype-ui__button', screen.title || `第 ${index + 1} 屏`)
        choose.type = 'button'
        choose.disabled = disabled
        choose.dataset.previewScreen = screen.id
        choose.setAttribute('aria-label', `显示「${screen.title || screen.id}」手机预览`)
        choose.addEventListener('click', () => selectScreen(index))
        screenPicker.append(choose)
      })
    }
    if (screens.length > 1) preview.append(screenPicker)
    navigateButton('device', '打开设备预览', true)
    navigateButton('prototype-links', '页面跳转')
    navigateButton('quality', '检查页面')
  } else {
    previewMessage.className = 'prototype-ui__preview-error'
    previewMessage.textContent = options.prototypePreviewError || '当前没有可用的安全预览屏幕。请先在项目页打开 HTML。'
    navigateButton('project', '打开项目', true)
    navigateButton('device', '打开设备预览')
  }
  preview.append(previewFrame)
  if (tools.children.length) preview.append(tools)
  if (!isSnapshotPanel && !screens.length && !safePages.length && !openCurrent) preview.hidden = true
  if (openCurrent || safePages.length) {
    pageHeading.hidden = false
    if (openCurrent) {
      const currentItem = element(doc, 'li', 'prototype-ui__page')
      currentItem.append(currentPageName)
      const openButton = element(doc, 'button', 'prototype-ui__button', '打开当前 HTML')
      openButton.type = 'button'
      openButton.disabled = disabled
      openButton.addEventListener('click', () => { void openPage(options.onOpenCurrentPage, '当前 HTML', openButton) })
      currentItem.append(openButton)
      pageList.append(currentItem)
    }
    for (const page of safePages) {
      const item = element(doc, 'li', 'prototype-ui__page')
      item.append(element(doc, 'span', 'prototype-ui__page-name', page.label || page.filename))
      const openButton = element(doc, 'button', 'prototype-ui__button', '打开 HTML')
      openButton.type = 'button'
      openButton.setAttribute('aria-label', `打开 HTML：${page.filename}`)
      openButton.disabled = disabled || options.canOpenCurrentPage === false
      openButton.addEventListener('click', () => { void openPage(() => options.onOpenSafePage(page.filename), page.filename, openButton) })
      pageRows.push({ item, sourceId: page.sourceId })
      item.append(openButton)
      pageList.append(item)
    }
    if (safePages.length && options.canOpenCurrentPage === false) pageNotice.textContent = '请先在项目页打开本地 HTML，才能打开同目录页面。'
    preview.append(pageHeading, pageNotice, pageList)
  }
  host.append(style, app, preview)

  let pageRequest = 0
  async function openPage(callback, name, button) {
    if (disposed || button.disabled || typeof callback !== 'function') return
    const request = ++pageRequest
    button.disabled = true
    pageNotice.dataset.kind = 'info'
    pageNotice.textContent = `正在请求打开「${name}」…`
    try {
      const opened = await callback()
      if (disposed || request !== pageRequest) return
      pageNotice.dataset.kind = opened === true ? 'info' : 'error'
      pageNotice.textContent = opened === true ? `已请求打开「${name}」。` : `宿主未打开「${name}」。`
    } catch (error) {
      if (disposed || request !== pageRequest) return
      pageNotice.dataset.kind = 'error'
      pageNotice.textContent = error instanceof Error ? error.message : `无法打开「${name}」。`
    } finally {
      if (!disposed) button.disabled = false
    }
  }

  function renderPreviewImage() {
    if (disposed || !screens.length) return
    imageRequest += 1
    const request = imageRequest
    imageController?.abort()
    const Controller = view.AbortController || globalThis.AbortController
    imageController = typeof Controller === 'function' ? new Controller() : null
    const screen = screens.find((item) => item.id === selectedScreenId) || screens[0]
    selectedScreenId = screen.id
    const index = screens.indexOf(screen)
    const signal = imageController?.signal
    title.textContent = screen.title || screen.id
    previewCaption.textContent = `${index + 1} / ${screens.length} 屏 · ${screen.width} × ${screen.height}`
    previewFrame.scrollTop = 0
    toggleSize.hidden = true
    for (const { item, sourceId } of pageRows) item.hidden = Boolean(sourceId && sourceId !== selectedScreenId)
    pageHeading.hidden = !openCurrent && !pageRows.some(({ item }) => !item.hidden)
    pageRequest += 1
    if (options.canOpenCurrentPage !== false) pageNotice.textContent = ''
    previewMessage.className = 'prototype-ui__preview-loading'
    previewMessage.textContent = '正在渲染安全 PNG 预览…'
    previewFrame.replaceChildren(previewMessage)
    syncScreenPicker()
    if (typeof options.renderPreviewPng !== 'function') {
      previewMessage.className = 'prototype-ui__preview-error'
      previewMessage.textContent = '当前宿主没有提供安全 PNG 预览生成能力。'
      return
    }
    const failed = (error) => {
      if (disposed || request !== imageRequest) return
      previewMessage.className = 'prototype-ui__preview-error'
      previewMessage.textContent = error instanceof Error ? `安全预览图片不可用：${error.message}` : '安全预览图片不可用。'
      toggleSize.hidden = true
      previewFrame.replaceChildren(previewMessage, retry)
    }
    Promise.resolve().then(() => !disposed && request === imageRequest ? options.renderPreviewPng(screen.id, signal) : null).then((dataUrl) => {
      if (disposed || request !== imageRequest) return
      if (!safePngDataUrl(dataUrl)) throw new Error('宿主未返回有效的 PNG data URL。')
      const image = element(doc, 'img', 'prototype-ui__preview-image')
      image.alt = `${screen.title || screen.id} 的安全预览图（PNG，不可交互）`
      image.width = screen.width
      image.height = screen.height
      image.decoding = 'async'
      image.draggable = false
      image.addEventListener('error', () => failed(new Error('无法读取图片，请重试。')))
      image.src = dataUrl
      previewFrame.replaceChildren(image)
      toggleSize.hidden = false
    }).catch(failed)
  }

  const emitChange = () => {
    const error = safeInvoke(options.onChange, [snapshotState(state)])
    if (error) {
      state = { ...state, notice: `状态通知失败：${error}`, noticeKind: 'error' }
      render()
    }
  }

  function invokeNavigate(url, direction, reason) {
    const error = safeInvoke(options.onNavigate, [url, { direction, reason }])
    if (error) {
      state = { ...state, notice: `导航请求失败：${error}`, noticeKind: 'error' }
      render()
    }
  }

  function onPreviewMessage(message) {
    if (disposed || !isPreviewUiMessage(message) || state.phase === 'exited') return
    if (message.type === 'preview:navigate') {
      const result = recordPrototypeNavigation(state, message.payload.url)
      if (!result.changed) return
      state = result.state
    } else if (message.type === 'preview:ready') {
      state = { ...state, phase: state.currentUrl ? 'active' : 'waiting', notice: '', noticeKind: 'info' }
    } else {
      const detail = message.type === 'preview:runtime-error'
        ? message.payload.message
        : message.payload.message || `${message.payload.tag} 资源加载失败`
      state = { ...state, phase: 'error', notice: detail, noticeKind: 'error' }
    }
    render()
    emitChange()
  }

  function showNotice(message, kind = 'info') {
    state = { ...state, notice: message, noticeKind: kind }
    render()
  }

  function returnToPrevious() {
    if (disposed) return
    const result = returnPrototypeState(state, options.fallbackUrl || '')
    if (!result.changed) {
      showNotice(result.state?.notice || '没有可返回的屏幕。')
      return
    }
    state = result.state
    if (result.url) invokeNavigate(result.url, result.direction, 'back')
    render()
    emitChange()
  }

  function reset() {
    if (disposed) return
    const next = resetPrototypeState(state)
    const target = next.startUrl
    state = next
    if (target) invokeNavigate(target, 'reset', 'reset')
    render()
    emitChange()
  }

  function exit() {
    if (disposed || state.phase === 'exited') return
    state = exitPrototypeState(state)
    const error = safeInvoke(options.onExit, [snapshotState(state)])
    if (error) state = { ...state, notice: `退出通知失败：${error}`, noticeKind: 'error' }
    render()
    emitChange()
  }

  function handleAndroidBack() {
    if (disposed || state.phase === 'exited') return false
    if (state.history.length > 1 || isSafeUrl(options.fallbackUrl) && options.fallbackUrl !== state.currentUrl) returnToPrevious()
    else exit()
    return true
  }

  function render() {
    if (disposed) return
    const active = doc.activeElement
    if (active && app.contains(active) && active.dataset?.action) focusedAction = active.dataset.action
    const phase = phaseOf(state)
    const bar = element(doc, 'div', 'prototype-ui__bar')
    const summary = element(doc, 'div', 'prototype-ui__summary')
    const status = element(doc, 'span', 'prototype-ui__status', PHASE_LABELS[phase])
    status.dataset.phase = phase
    if (isSnapshotPanel) {
      status.textContent = screens.length ? '静态 PNG · 不可交互' : '无安全预览'
      status.dataset.phase = screens.length ? 'static' : 'waiting'
    }
    status.setAttribute('role', 'status')
    status.setAttribute('aria-live', 'polite')
    const screen = element(doc, 'div', 'prototype-ui__screen')
    if (!isSnapshotPanel) appendText(doc, screen, 'span', 'prototype-ui__screen-label', '当前屏')
    const name = state.currentUrl ? screenName(state.currentUrl) : ''
    if (name) {
      const nameNode = appendText(doc, screen, 'strong', 'prototype-ui__screen-name', name)
      nameNode.title = state.currentUrl
      if (!isSnapshotPanel) {
        const count = appendText(doc, screen, 'span', 'prototype-ui__screen-count', `${state.history.length} 屏历史`)
        count.setAttribute('aria-label', `历史记录共 ${state.history.length} 屏`)
        const address = appendText(doc, screen, 'div', 'prototype-ui__address', state.currentUrl)
        address.title = state.currentUrl
      }
    } else if (!isSnapshotPanel) {
      const empty = appendText(doc, screen, 'span', 'prototype-ui__empty', phase === 'loading' ? '正在连接预览…' : '等待演示页面就绪')
      empty.setAttribute('role', phase === 'error' ? 'alert' : 'status')
    }
    summary.append(status)
    if (name || !isSnapshotPanel) summary.append(screen)
    const controls = element(doc, 'div', 'prototype-ui__controls')
    const canBack = state.history.length > 1 || (isSafeUrl(options.fallbackUrl) && options.fallbackUrl !== state.currentUrl)
    const backButton = element(doc, 'button', 'prototype-ui__button', '返回上一屏')
    backButton.type = 'button'
    backButton.dataset.action = 'back'
    backButton.disabled = !canBack || phase !== 'active'
    backButton.setAttribute('aria-label', backButton.disabled ? '没有可返回的上一屏' : '返回上一屏')
    backButton.addEventListener('click', returnToPrevious)
    const resetButton = element(doc, 'button', 'prototype-ui__button', '从头开始')
    resetButton.type = 'button'
    resetButton.dataset.action = 'reset'
    resetButton.disabled = !state.startUrl || phase === 'loading'
    resetButton.setAttribute('aria-label', '返回演示起始屏并清空历史')
    resetButton.addEventListener('click', reset)
    const exitButton = element(doc, 'button', 'prototype-ui__button prototype-ui__button--quiet', phase === 'exited' ? '已退出' : '退出演示')
    exitButton.type = 'button'
    exitButton.dataset.action = 'exit'
    exitButton.disabled = phase === 'exited'
    exitButton.setAttribute('aria-label', phase === 'exited' ? '演示已退出' : '退出演示')
    exitButton.addEventListener('click', exit)
    if (!isSnapshotPanel) controls.append(backButton, resetButton, exitButton)
    if (!isSnapshotPanel) bar.append(summary, controls)
    else bar.append(summary)
    if (state.notice) {
      const notice = appendText(doc, bar, 'p', 'prototype-ui__notice', state.notice)
      notice.dataset.kind = state.noticeKind
      notice.setAttribute('role', state.noticeKind === 'error' ? 'alert' : 'status')
      notice.setAttribute('aria-live', 'polite')
    }
    app.replaceChildren(bar)
    if (focusedAction) {
      const control = [...app.querySelectorAll('[data-action]')].find((node) => node.dataset.action === focusedAction)
      if (control && !control.disabled) control.focus()
      else focusedAction = ''
    }
  }

  render()
  renderPreviewImage()
  if (!isSnapshotPanel && typeof options.subscribe === 'function') {
    try {
      unsubscribe = resolveUnsubscribe(options.subscribe(onPreviewMessage))
      render()
    } catch (error) {
      state = { ...state, phase: 'error', notice: `无法订阅预览导航：${error instanceof Error ? error.message : '订阅失败'}`, noticeKind: 'error' }
      render()
    }
  }
  const registerBack = options.registerBackHandler || options.registerSystemBackHandler
  if (!isSnapshotPanel && typeof registerBack === 'function') {
    try {
      unregisterBackHandler = resolveUnsubscribe(registerBack.call(options, handleAndroidBack))
    } catch (error) {
      showNotice(`无法注册 Android Back：${error instanceof Error ? error.message : '注册失败'}`, 'error')
    }
  }

  return () => {
    if (disposed) return
    disposed = true
    try { unsubscribe?.() } catch { /* teardown must continue */ }
    try { unregisterBackHandler?.() } catch { /* teardown must continue */ }
    imageRequest += 1
    imageController?.abort()
    style.remove()
    app.remove()
    preview.remove()
  }
}

export function unmount(cleanup) {
  if (typeof cleanup === 'function') cleanup()
}

export default mount
