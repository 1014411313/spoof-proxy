const STYLE_TEXT = `
.export-ui, .export-ui * { box-sizing: border-box; min-width: 0; }
.export-ui {
  color: var(--text, #eff2f5);
  font: var(--ds-body, 13px)/1.5 var(--font, system-ui, sans-serif);
  overflow-wrap: anywhere;
}
.export-ui :is(h2, p) { margin: 0; }
.export-ui :is(button, input, select) { font: inherit; color: inherit; }
.export-ui :is(button, summary, input[type="radio"], input[type="checkbox"]) { cursor: pointer; }
.export-ui :is(button, summary, input):focus-visible { outline: 2px solid var(--accent, #8cb8ff); outline-offset: 1px; }
.export-ui button:not(:disabled):active, .export-ui__screen:active { opacity: .76; }
.export-ui :is(button, input):disabled { opacity: .52; cursor: not-allowed; }
.export-ui__shell { max-width: 1060px; margin-inline: auto; padding: var(--ds-pad, 12px); }
.export-ui__layout, .export-ui__column, .export-ui__card, .export-ui__group, .export-ui__output-path-field, .export-ui__notice-list {
  display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--ds-gap, 8px); align-content: start;
}
.export-ui__layout { grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); align-items: start; }
.export-ui__card { padding: 10px; background: var(--surface, #202326); border: 1px solid var(--line, #39424a); border-radius: var(--ds-corner, 10px); }
.export-ui__card-head, .export-ui__progress-head, .export-ui__screens-actions, .export-ui__actions {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px; justify-content: space-between;
}
.export-ui__card-title, .export-ui__field-label { font-size: 14px; font-weight: 700; }
.export-ui__count { color: var(--accent, #8cb8ff); font-size: var(--ds-caption, 12px); font-weight: 650; font-variant-numeric: tabular-nums; }
.export-ui__screens-toolbar { margin-inline-start: auto; }
.export-ui__screens-actions { gap: 0; }
.export-ui__text-button { min-height: 44px; min-width: 44px; padding: 5px; background: none; border: 0; color: var(--accent, #8cb8ff); }
.export-ui__screen-grid { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(204px,100%),1fr)); gap: 6px; max-height: 204px; overflow-y: auto; }
.export-ui__screen, .export-ui__choice {
  display: flex; align-items: center; gap: 8px; padding: 6px 8px; min-height: var(--ds-control, 44px);
  background: var(--surface-muted, #181a1d); border: 1px solid var(--line, #39424a); border-radius: 8px; cursor: pointer;
}
.export-ui__screen[data-selected="true"], .export-ui__choice[aria-pressed="true"] { background: var(--accent-soft, #233953); border-color: var(--accent, #8cb8ff); }
.export-ui__screen-check { accent-color: var(--accent, #8cb8ff); margin: 0; width: 17px; height: 17px; flex: none; }
.export-ui__screen-thumb { flex: none; width: 34px; text-align: center; font-size: 11px; color: var(--text-subtle, #a0acba); }
.export-ui__screen-thumb img { display: block; object-fit: contain; width: 100%; height: 32px; }
.export-ui__screen-copy, .export-ui__preview-placeholder { display: grid; }
.export-ui__screen-meta, .export-ui__hint, .export-ui__action-note, .export-ui__notice-copy, .export-ui__preview-placeholder span {
  font-size: var(--ds-caption, 12px); color: var(--text-muted, #bbc4d0);
}
.export-ui__format-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(95px,100%),1fr)); gap: 6px; }
.export-ui .export-ui__choice { position: relative; justify-content: center; font-size: var(--ds-caption, 12px); font-weight: 650; padding: 6px; }
.export-ui__choice[aria-pressed="true"] { color: var(--accent, #8cb8ff); }
.export-ui__choice[aria-pressed="true"]::after { content: ''; position: absolute; bottom: 3px; height: 2px; width: 18px; border-radius: 1px; background: currentColor; }
.export-ui__output-path-input { min-height: 44px; width: 100%; border: 1px solid var(--line-strong, #7c899a); border-radius: 8px; background: var(--surface-muted, #181a1d); padding: 8px; }
.export-ui__output-path-input[aria-invalid="true"] { border-color: var(--danger, #ff939d); }
.export-ui__button { min-height: 44px; flex: 1 1 96px; max-width: 100%; padding: 7px 10px; border-radius: 8px; background: transparent; border: 1px solid var(--line-strong, #7c899a); }
.export-ui .export-ui__button--primary { font-weight: 700; background: var(--accent, #8cb8ff); border-color: transparent; color: var(--on-accent, #101820); }
.export-ui .export-ui__button--danger, .export-ui [data-tone="error"] { color: var(--danger, #ff939d); }
.export-ui [data-tone="warning"] { color: var(--warning, #f6c66f); }
.export-ui [data-tone="success"] { color: var(--success, #72d6a0); }
.export-ui__notice { display: flex; gap: 6px; }
.export-ui__notice-mark { font-weight: bold; }
.export-ui__notice-copy { margin-top: 2px; }
.export-ui__progress-track { margin-top: 4px; border-radius: 4px; background: var(--line, #39424a); }
.export-ui__progress-fill { height: 5px; background: var(--accent, #8cb8ff); transform-origin: left center; border-radius: inherit; }
.export-ui__preview-card { display: block; padding-block: 0; }
.export-ui__preview-title { padding-block: 12px; min-height: 44px; color: var(--text-muted, #bbc4d0); }
.export-ui__preview-stage { padding: 0 0 10px; }
.export-ui__preview-image { display: block; max-width: 100%; max-height: 280px; object-fit: contain; margin: auto; }
.export-ui__live { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden; }
@media (max-width: 760px) {
  .export-ui__layout { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 590px) {
  .export-ui__format-grid { grid-template-columns: repeat(auto-fit, minmax(min(80px,100%),1fr)); }
  .export-ui__screen-grid { max-height: 155px; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .export-ui * { scroll-behavior: auto; }
}
`

const FORMATS = Object.freeze([
  { id: 'PNG', label: 'PNG 图片', note: '静态图片', mark: 'P' },
  { id: 'HTML', label: 'HTML 网页', note: '单文件网页', mark: 'H' },
  { id: 'ZIP', label: 'ZIP 压缩包', note: '网页与资源', mark: 'Z' },
  { id: 'PDF', label: 'PDF 文档', note: '便于阅读', mark: 'D' },
  { id: 'PPT', label: 'PPTX 演示文稿', note: '逐页演示', mark: 'P' },
])

const OUTPUT_MODES = Object.freeze([
  { id: 'device', label: '设备框', note: '模拟设备外观', mark: '框' },
  { id: 'long', label: '长图', note: '完整页面高度', mark: '长' },
  { id: 'showcase', label: '展示图', note: '适合对外展示', mark: '展' },
])

const DEFAULT_OPTIONS = Object.freeze({
  format: 'PNG',
  outputMode: 'device',
  deviceFrame: 'phone',
  captureMode: 'viewport',
  layout: 'single',
  collage: 'none',
})

export const MAX_OUTPUT_PATH_LENGTH = 4096
const OUTPUT_PATH_CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u

const DEVICE_FRAMES = Object.freeze([
  ['phone', '手机框'],
  ['browser', '浏览器框'],
  ['tablet', '平板框'],
  ['none', '不加设备框'],
])

const CAPTURE_MODES = Object.freeze([
  ['viewport', '当前视口'],
  ['full-page', '完整长图'],
  ['selection', '自定义选区'],
])

const LAYOUTS = Object.freeze([
  ['single', '单屏'],
  ['vertical', '竖向版面'],
  ['grid', '网格版面'],
])

const COLLAGES = Object.freeze([
  ['none', '不拼版'],
  ['row', '横向拼版'],
  ['grid', '网格拼版'],
])

const PHASE_LABELS = Object.freeze({
  idle: '等待导出',
  preflight: '预检中',
  exporting: '导出中',
  success: '导出已完成',
  canceled: '已取消',
  error: '导出失败',
})

let mountSequence = 0

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function text(value, fallback = '') {
  if (typeof value === 'string' || typeof value === 'number') {
    const result = String(value).trim()
    return result || fallback
  }
  return fallback
}

function finiteNumber(value, fallback = 0) {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? number : fallback
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value))
}

function safeMediaUrl(value, document) {
  const raw = text(value)
  if (!raw || /[\u0000-\u001f]/.test(raw)) return ''
  if (/^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z\d+/]+=*$/i.test(raw)) return raw
  if (/^blob:/i.test(raw)) return raw
  try {
    const url = new URL(raw, document?.baseURI || undefined)
    if (['http:', 'https:', 'blob:'].includes(url.protocol)) return url.href
  } catch {}
  return ''
}

function makeElement(document, tag, className, value) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (value !== undefined) node.textContent = String(value)
  return node
}

function append(parent, ...children) {
  children.filter(Boolean).forEach((child) => parent.appendChild(child))
  return parent
}

function normalizeFormat(value) {
  const candidate = text(value).toUpperCase()
  return FORMATS.some((format) => format.id === candidate) ? candidate : DEFAULT_OPTIONS.format
}

function normalizeOutputMode(value) {
  const candidate = text(value).toLowerCase()
  if (['device', 'device-frame', 'frame', '设备框'].includes(candidate)) return 'device'
  if (['long', 'long-image', 'full-page', '长图'].includes(candidate)) return 'long'
  if (['showcase', 'presentation', '展示图'].includes(candidate)) return 'showcase'
  return DEFAULT_OPTIONS.outputMode
}

function normalizeProgress(value) {
  if (isRecord(value)) {
    const candidate = value.progress ?? value.percent ?? value.value ?? value.completed
    let progress = finiteNumber(candidate, 0)
    if (progress > 1) progress /= 100
    return {
      progress: clamp(progress, 0, 1),
      message: text(value.message ?? value.label ?? value.status),
    }
  }
  let progress = finiteNumber(value, 0)
  if (progress > 1) progress /= 100
  return { progress: clamp(progress, 0, 1), message: '' }
}

function normalizeScreens(value, document) {
  if (!Array.isArray(value)) return []
  return value.map((screen, index) => {
    if (typeof screen === 'string' || typeof screen === 'number') {
      const name = text(screen, `屏幕 ${index + 1}`)
      return { id: name || `screen-${index + 1}`, title: name, meta: '', previewUrl: '', raw: screen }
    }
    if (!isRecord(screen)) return null
    const id = text(screen.id ?? screen.key ?? screen.slug ?? screen.name, `screen-${index + 1}`)
    const title = text(screen.title ?? screen.label ?? screen.name ?? screen.key, `屏幕 ${index + 1}`)
    const width = finiteNumber(screen.width, 0)
    const height = finiteNumber(screen.height, 0)
    const size = text(screen.size ?? (width > 0 && height > 0 ? `${width} × ${height}` : ''))
    const meta = text(screen.meta ?? screen.kind ?? screen.type ?? size)
    const previewUrl = text(screen.thumbnailUrl ?? screen.previewUrl ?? screen.preview ?? screen.thumbnail ?? screen.image ?? screen.src)
    return { id, title, meta, size, previewUrl: safeMediaUrl(previewUrl, document), thumbnailUrl: safeMediaUrl(screen.thumbnailUrl ?? previewUrl, document), raw: screen }
  }).filter(Boolean)
}

function listFrom(value) {
  if (Array.isArray(value)) return value.map((entry) => text(entry).toUpperCase()).filter(Boolean)
  return []
}

function readSource(context) {
  if (typeof context.getState === 'function') {
    try {
      const value = context.getState()
      if (isRecord(value)) return value
    } catch (error) {
      return { stateError: error instanceof Error ? error.message : '无法读取导出状态' }
    }
  }
  if (isRecord(context.state)) return context.state
  return isRecord(context) ? context : {}
}

function unwrapState(source) {
  if (isRecord(source.exportState)) return { ...source, ...source.exportState }
  if (isRecord(source.export)) return { ...source, ...source.export }
  return source
}

function normalizePreflight(value) {
  if (value === true) return { status: 'passed', messages: [] }
  if (value === false) return { status: 'blocked', messages: [{ tone: 'error', text: '预检未通过，宿主回调要求先修复问题。' }] }
  if (!isRecord(value)) return { status: 'unknown', messages: [] }
  const rawMessages = Array.isArray(value.messages)
    ? value.messages
    : Array.isArray(value.issues)
      ? value.issues
      : Array.isArray(value.warnings)
        ? value.warnings
        : []
  const messages = rawMessages.map((item) => {
    if (typeof item === 'string' || typeof item === 'number') return { tone: 'warning', text: String(item) }
    if (!isRecord(item)) return null
    const severity = text(item.severity ?? item.level ?? item.tone).toLowerCase()
    const tone = severity === 'error' || severity === 'blocked' ? 'error' : severity === 'info' ? 'info' : 'warning'
    return { tone, text: text(item.message ?? item.text ?? item.detail ?? item.title, '预检返回了一条未命名提示。') }
  }).filter(Boolean)
  const blocked = value.ok === false || value.blocking === true || ['blocked', 'error', 'failed'].includes(text(value.status).toLowerCase()) || messages.some((item) => item.tone === 'error')
  const warned = messages.some((item) => item.tone === 'warning') || value.status === 'warning'
  return { status: blocked ? 'blocked' : warned ? 'warning' : value.ok === true || value.status === 'passed' ? 'passed' : 'unknown', messages }
}

function normalizePhase(value) {
  const phase = text(value).toLowerCase()
  if (['preflight', 'checking', 'check'].includes(phase)) return 'preflight'
  if (['exporting', 'running', 'working', 'processing', 'pending'].includes(phase)) return 'exporting'
  if (['success', 'completed', 'complete', 'done'].includes(phase)) return 'success'
  if (['cancelled', 'canceled', 'cancel'].includes(phase)) return 'canceled'
  if (['error', 'failed', 'failure'].includes(phase)) return 'error'
  return 'idle'
}

function normalizeModel(source, context, document) {
  const state = unwrapState(isRecord(source) ? source : {})
  const screens = normalizeScreens(state.screens ?? state.screenList ?? context.screens ?? context.screenList, document)
  const selectedSource = state.selectedScreens ?? state.screenIds ?? state.selectedScreenIds ?? context.selectedScreens
  let selectedScreens
  if (Array.isArray(selectedSource)) selectedScreens = selectedSource.map((item) => text(isRecord(item) ? item.id ?? item.key : item)).filter(Boolean)
  else if (text(state.selectedScreenId ?? context.selectedScreenId)) selectedScreens = [text(state.selectedScreenId ?? context.selectedScreenId)]
  else selectedScreens = screens.map((screen) => screen.id)
  const availableFormats = listFrom(state.availableFormats ?? context.availableFormats)
  const formatsDeclared = Array.isArray(state.availableFormats) || Array.isArray(context.availableFormats)
  const progressValue = normalizeProgress(state.progress ?? state.percent ?? 0)
  const rawResult = state.result ?? state.output ?? null
  const preflight = normalizePreflight(state.preflight ?? state.preflightResult)
  const sourceFormat = normalizeFormat(context.snapshotExport === true ? context.format ?? state.format : state.format ?? context.format)
  return {
    screens,
    selectedScreens: selectedScreens.filter((screenId, index, list) => list.indexOf(screenId) === index && screens.some((screen) => screen.id === screenId)),
    availableFormats,
    formatsDeclared,
    loading: state.loading === true || text(state.status).toLowerCase() === 'loading',
    format: sourceFormat,
    outputMode: normalizeOutputMode(state.outputMode ?? state.mode ?? context.outputMode),
    outputPath: text(context.snapshotExport === true ? context.outputPath ?? state.outputPath : state.outputPath ?? context.outputPath),
    deviceFrame: text(state.deviceFrame ?? context.deviceFrame, DEFAULT_OPTIONS.deviceFrame),
    captureMode: text(state.captureMode ?? context.captureMode, DEFAULT_OPTIONS.captureMode),
    layout: text(state.layout ?? context.layout, DEFAULT_OPTIONS.layout),
    collage: text(state.collage ?? context.collage, DEFAULT_OPTIONS.collage),
    snapshotExport: context.snapshotExport === true,
    preflight,
    phase: normalizePhase(state.phase ?? state.status),
    progress: progressValue.progress,
    progressMessage: progressValue.message,
    result: rawResult,
    error: text(state.error),
    stateError: text(state.stateError),
    previewUrl: safeMediaUrl(state.previewUrl ?? state.preview ?? context.previewUrl, document),
  }
}

function callbackFrom(context, names) {
  const callbacks = isRecord(context.callbacks) ? context.callbacks : {}
  for (const name of names) {
    if (typeof callbacks[name] === 'function') return { fn: callbacks[name], owner: callbacks }
    if (typeof context[name] === 'function') return { fn: context[name], owner: context }
  }
  return null
}

function formatCallbackFrom(context, format) {
  const callbacks = isRecord(context.callbacks) ? context.callbacks : {}
  const candidates = [format, format.toLowerCase(), `export${format}`, `export${format.toLowerCase()}`]
  for (const name of candidates) {
    if (typeof callbacks[name] === 'function') return { fn: callbacks[name], owner: callbacks }
    if (typeof context[name] === 'function') return { fn: context[name], owner: context }
  }
  const formats = callbacks.formats ?? context.formats
  if (isRecord(formats)) {
    for (const name of [format, format.toLowerCase()]) if (typeof formats[name] === 'function') return { fn: formats[name], owner: formats }
  }
  return null
}

function genericExportCallback(context) {
  return callbackFrom(context, ['onExport', 'exportDesign', 'runExport', 'export'])
}

function canExportFormat(context, model, format) {
  const namedCallback = formatCallbackFrom(context, format)
  if (context.snapshotExport === true) return !!namedCallback
  if (namedCallback) return true
  const genericCallback = genericExportCallback(context)
  if (model.formatsDeclared) return model.availableFormats.includes(format) && !!genericCallback
  return !!genericCallback && format === model.format
}

function formatExtension(format) {
  return format === 'PPT' ? '.pptx' : `.${normalizeFormat(format).toLowerCase()}`
}

function outputPathForFormat(value, format) {
  const path = text(value)
  if (!path) return ''
  const slash = path.lastIndexOf('/')
  const name = path.slice(slash + 1)
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? path.slice(0, slash + 1) + name.slice(0, dot) : path
  return `${base || 'design'}${formatExtension(format)}`
}

function availableFormats(context, model) {
  return FORMATS.filter((format) => canExportFormat(context, model, format.id))
}

function callbackLabel(callback) {
  return callback ? '宿主回调已注入' : '等待宿主回调'
}

function requiresOutputPath(context, format) {
  return context.snapshotExport === true || (typeof context.requireOutputPath === 'function'
    ? context.requireOutputPath(format) === true
    : context.requireOutputPath === true)
}

function requestFailed(result) {
  return result === false || result?.error || result?.ok === false || result?.accepted === false || ['error', 'failed'].includes(result?.status)
}

function resultAvailable(result) {
  if (requestFailed(result)) return false
  if (typeof result === 'string') return Boolean(result.trim())
  if (!isRecord(result)) return Array.isArray(result) && result.length > 0
  if (['queued', 'accepted', 'working', 'pending', 'canceled'].includes(result.status)) return false
  if (typeof result.content === 'string') return Boolean(result.content.trim())
  if (result.content?.byteLength !== undefined) return result.content.byteLength > 0
  return Boolean(result.content || result.path || result.url || result.blob || result.file || result.data || result.byteLength || result.size)
}

function errorMessage(error, fallback = '未知错误') {
  if (error instanceof Error && error.message) return error.message
  if (isRecord(error) && text(error.message)) return text(error.message)
  return text(error, fallback)
}

function optionLabel(options, value, fallback = '未设置') {
  return options.find((option) => option[0] === value)?.[1] || fallback
}

export function validateOutputPath(value, format = DEFAULT_OPTIONS.format, { required = false } = {}) {
  const path = text(value)
  const errors = []
  const normalizedFormat = normalizeFormat(format)
  if (!path) {
    if (required) errors.push('请填写保存位置和文件名。')
  } else {
    if (path.length > MAX_OUTPUT_PATH_LENGTH) errors.push('保存位置太长，请缩短文件名或文件夹名称。')
    const decodedPath = (() => {
      try { return decodeURIComponent(path) } catch { return path }
    })()
    if (OUTPUT_PATH_CONTROL_CHARACTERS.test(path) || OUTPUT_PATH_CONTROL_CHARACTERS.test(decodedPath)) errors.push('文件名包含不能使用的字符。')
    if (path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:/u.test(path)) errors.push('请使用项目里的相对位置，例如 exports/design.png。')
    const segments = decodedPath.split('/')
    const encodedSeparator = /%(?:2f|5c)/iu.test(path)
    if (encodedSeparator || decodedPath.includes('\\') || segments.some((segment) => !segment || segment === '.' || segment === '..' || segment.startsWith('.') || segment.startsWith('~') || /[<>:"|?*]/u.test(segment))) {
      errors.push('保存位置不能包含上级目录、隐藏文件名或特殊符号。')
    }
    const extension = formatExtension(normalizedFormat)
    if (!path.toLowerCase().endsWith(extension)) errors.push(`请为 ${normalizedFormat} 文件使用 ${extension} 后缀。`)
  }
  return {
    valid: errors.length === 0,
    path,
    message: errors[0] || '',
    errors,
  }
}

export function buildPayload(draft, model) {
  const selected = model.screens.filter((screen) => draft.selectedScreens.includes(screen.id))
  return {
    format: draft.format,
    outputPath: text(draft.outputPath),
    screenIds: [...draft.selectedScreens],
    selectedScreens: [...draft.selectedScreens],
    screens: selected.map((screen) => ({ id: screen.id, title: screen.title, meta: screen.meta, thumbnailUrl: screen.thumbnailUrl, raw: screen.raw })),
    outputMode: draft.outputMode,
    deviceFrame: draft.deviceFrame,
    captureMode: draft.captureMode,
    layout: draft.layout,
    collage: draft.collage,
    snapshotExport: model.snapshotExport === true,
    options: {
      outputMode: draft.outputMode,
      deviceFrame: draft.deviceFrame,
      captureMode: draft.captureMode,
      layout: draft.layout,
      collage: draft.collage,
      outputPath: text(draft.outputPath),
    },
  }
}

function mountRoot(root) {
  if (typeof root === 'string') return globalThis.document?.querySelector(root) || null
  return root
}

export function mount(root, context = {}) {
  const host = mountRoot(root)
  if (!host || typeof host.appendChild !== 'function') throw new TypeError('export mount 需要一个可挂载的 DOM 元素。')
  const document = host.ownerDocument || globalThis.document
  if (!document) throw new TypeError('export mount 需要 DOM document。')
  const safeContext = isRecord(context) ? context : {}
  const initial = normalizeModel(readSource(safeContext), safeContext, document)
  const initialFormats = availableFormats(safeContext, initial)
  if (!initialFormats.some((format) => format.id === initial.format)) initial.format = initialFormats[0]?.id || initial.format
  if (initial.format === 'PNG') initial.selectedScreens = initial.selectedScreens.slice(0, 1)
  const id = ++mountSequence
  const rootElement = makeElement(document, 'section', 'export-ui')
  rootElement.dataset.exportUi = 'true'
  rootElement.setAttribute('aria-label', '设计导出')
  const style = makeElement(document, 'style')
  style.textContent = STYLE_TEXT
  const shell = makeElement(document, 'div', 'export-ui__shell')
  append(rootElement, style, shell)
  host.appendChild(rootElement)

  const draft = {
    format: initial.format,
    outputMode: initial.outputMode,
    outputPath: initial.outputPath,
    deviceFrame: initial.deviceFrame,
    captureMode: initial.captureMode,
    layout: initial.layout,
    collage: initial.collage,
    selectedScreens: [...initial.selectedScreens],
  }
  let model = initial
  let phase = initial.phase
  let progress = initial.progress
  let progressMessage = initial.progressMessage
  let result = initial.result
  let savedLocation = null
  let previewOpen = false
  let error = initial.error || initial.stateError
  let actionMessage = ''
  let actionTone = ''
  let busyAction = ''
  let disposed = false
  let unsubscribe = null
  let abortController = null
  let runToken = 0

  const exportCallback = () => safeContext.snapshotExport === true
    ? formatCallbackFrom(safeContext, draft.format)
    : formatCallbackFrom(safeContext, draft.format) || genericExportCallback(safeContext)
  const preflightCallback = () => callbackFrom(safeContext, ['onPreflight', 'preflight', 'checkExport', 'runPreflight'])
  const cancelCallback = () => callbackFrom(safeContext, ['onCancel', 'cancelExport', 'cancel'])
  const saveCallback = () => callbackFrom(safeContext, ['onSave', 'saveExport', 'save'])
  const shareCallback = () => callbackFrom(safeContext, ['onShare', 'shareExport', 'share'])
  const completeCallback = () => callbackFrom(safeContext, ['onComplete', 'onExportComplete', 'exportComplete', 'complete'])
  const progressCallback = () => callbackFrom(safeContext, ['onProgress', 'exportProgress', 'progress'])
  const changeCallback = () => callbackFrom(safeContext, ['onChange', 'onExportChange', 'change'])

  function invoke(callback, payload) {
    if (!callback) return null
    try {
      return callback.fn.call(callback.owner, payload)
    } catch (callbackError) {
      return Promise.reject(callbackError)
    }
  }

  function setAction(message, tone = '') {
    actionMessage = message
    actionTone = tone
  }

  function payload() {
    return buildPayload(draft, model)
  }

  function notifyChange(field) {
    const callback = changeCallback()
    if (!callback || disposed) return
    const data = { ...payload(), field }
    Promise.resolve(invoke(callback, data)).catch((changeError) => {
      if (!disposed) {
        setAction(`设置${field}时宿主回调失败：${errorMessage(changeError)}`, 'warning')
        render()
      }
    })
  }

  function clearGenerated() {
    result = null
    savedLocation = null
    if (phase === 'success' || phase === 'error') phase = 'idle'
    error = model.stateError
    setAction('')
  }

  function setDraft(field, value) {
    if (draft[field] === value || busyAction) return
    clearGenerated()
    const previousFormat = draft.format
    draft[field] = field === 'outputPath' ? text(value) : value
    if (field === 'format') {
      draft.outputPath = outputPathForFormat(draft.outputPath, value)
      if (value === 'PNG') draft.selectedScreens = draft.selectedScreens.slice(0, 1)
    }
    if (field === 'outputMode') {
      if (value === 'long' && draft.captureMode === 'viewport') draft.captureMode = 'full-page'
      if (value === 'showcase' && draft.layout === 'single') draft.layout = 'grid'
    }
    if (field === 'format' && previousFormat !== value && draft.outputPath) setAction(`已选 ${draft.selectedScreens.length} 页 · 文件名后缀已同步。`)
    notifyChange(field)
    render()
  }

  function setSelectedScreens(ids) {
    if (busyAction) return
    clearGenerated()
    const unique = ids.filter((id, index, list) => list.indexOf(id) === index)
    draft.selectedScreens = draft.format === 'PNG' ? unique.slice(0, 1) : unique
    notifyChange('selectedScreens')
    render()
  }

  function preflightMessages() {
    const messages = []
    const outputPath = validateOutputPath(draft.outputPath, draft.format, { required: requiresOutputPath(safeContext, draft.format) })
    if (!outputPath.valid) messages.push({ tone: 'error', title: '输出目标路径无效', text: outputPath.message })
    if (!model.screens.length) messages.push({ tone: 'error', title: '没有可导出的页面', text: '请先到项目里打开一个网页，再回来试试。' })
    else if (!draft.selectedScreens.length) messages.push({ tone: 'error', title: '还没有选择页面', text: '请至少选择一个页面。' })
    const chosenFormat = FORMATS.find((format) => format.id === draft.format)
    if (!canExportFormat(safeContext, model, draft.format)) {
      const reason = model.formatsDeclared
        ? '请选择可用的格式。若没有选项，请检查项目的写入权限。'
        : '当前页面还不能生成这种格式，请改选页面上提供的格式。'
      messages.push({ tone: 'error', title: `${chosenFormat?.label || draft.format} 暂不可用`, text: reason })
    }
    if (!exportCallback()) messages.push({ tone: 'warning', title: '暂时不能生成文件', text: '请先到项目里打开一个网页，再回来试试。' })
    if (model.preflight.status === 'blocked') messages.push({ tone: 'error', title: '预检未通过', text: '请先处理宿主返回的阻塞项，再开始导出。' })
    else if (model.preflight.status === 'warning') messages.push({ tone: 'warning', title: '预检有提示', text: '导出仍可提交，但请确认以下提示不会影响结果。' })
    if (model.stateError) messages.push({ tone: 'warning', title: '状态读取提示', text: model.stateError })
    return messages
  }

  function isBlocked() {
    return preflightMessages().some((message) => message.tone === 'error')
  }

  function hostStatus() {
    if (busyAction) return { state: 'busy', label: busyAction === 'preflight' ? '正在请求预检' : '正在请求导出' }
    const callback = exportCallback()
    return { state: callback ? 'available' : 'waiting', label: callbackLabel(callback) }
  }

  function updateProgress(value, message = '') {
    const normalized = normalizeProgress(value)
    progress = normalized.progress
    progressMessage = text(message, normalized.message)
    const callback = progressCallback()
    if (callback && !disposed) {
      const data = { ...payload(), progress, percent: Math.round(progress * 100), message: progressMessage, phase }
      Promise.resolve(invoke(callback, data)).catch(() => {})
    }
    render()
  }

  function applyIncoming(next) {
    const nextModel = normalizeModel(next, safeContext, document)
    const incoming = isRecord(next.exportState) ? { ...next, ...next.exportState } : isRecord(next.export) ? { ...next, ...next.export } : next
    model = nextModel
    if ('format' in incoming) {
      const previousFormat = draft.format
      draft.format = nextModel.format
      if (previousFormat !== draft.format && !('outputPath' in incoming)) draft.outputPath = outputPathForFormat(draft.outputPath, draft.format)
      if (draft.format === 'PNG') draft.selectedScreens = draft.selectedScreens.slice(0, 1)
    }
    if ('outputMode' in incoming || 'mode' in incoming) draft.outputMode = nextModel.outputMode
    if ('outputPath' in incoming) draft.outputPath = nextModel.outputPath
    if ('deviceFrame' in incoming) draft.deviceFrame = nextModel.deviceFrame
    if ('captureMode' in incoming) draft.captureMode = nextModel.captureMode
    if ('layout' in incoming) draft.layout = nextModel.layout
    if ('collage' in incoming) draft.collage = nextModel.collage
    if ('selectedScreens' in incoming || 'screenIds' in incoming || 'selectedScreenIds' in incoming || 'selectedScreenId' in incoming) {
      draft.selectedScreens = draft.format === 'PNG' ? nextModel.selectedScreens.slice(0, 1) : [...nextModel.selectedScreens]
    }
    phase = busyAction ? phase : nextModel.phase
    progress = nextModel.progress
    progressMessage = nextModel.progressMessage
    if (nextModel.result !== null) result = nextModel.result
    error = nextModel.error || nextModel.stateError
    if (nextModel.preflight.status !== 'unknown') model.preflight = nextModel.preflight
    render()
  }

  async function runPreflight() {
    const callback = preflightCallback()
    if (!callback || busyAction || disposed) {
      if (!callback) setAction('未注入预检 callback；当前仅显示静态提示。', 'warning')
      render()
      return model.preflight
    }
    const token = ++runToken
    busyAction = 'preflight'
    phase = 'preflight'
    error = ''
    setAction('正在请求宿主执行导出预检…')
    render()
    try {
      const response = await invoke(callback, { ...payload(), action: 'preflight' })
      if (disposed || token !== runToken) return model.preflight
      model.preflight = normalizePreflight(response)
      phase = 'idle'
      busyAction = ''
      const blocked = model.preflight.status === 'blocked'
      const tone = blocked ? 'error' : model.preflight.status === 'warning' || model.preflight.status === 'unknown' ? 'warning' : 'success'
      const message = blocked
        ? '预检发现阻塞项，暂不能开始导出。'
        : model.preflight.status === 'warning'
          ? '预检完成：有提示，请确认后再导出。'
          : model.preflight.status === 'passed'
            ? '预检完成，宿主已明确允许当前参数。'
            : '宿主未返回明确预检结论；导出请求仍由宿主实现负责校验。'
      setAction(message, tone)
      render()
      return model.preflight
    } catch (preflightError) {
      if (disposed || token !== runToken) return model.preflight
      busyAction = ''
      phase = 'error'
      error = errorMessage(preflightError, '预检 callback 返回错误')
      setAction(`预检失败：${error}`, 'error')
      render()
      return { status: 'blocked', messages: [{ tone: 'error', text: error }] }
    }
  }

  async function runExport() {
    if (disposed || busyAction) return
    const callback = exportCallback()
    if (!callback) {
      setAction('当前格式暂不可用，请改选页面上提供的格式。', 'warning')
      render()
      return
    }
    const blockingMessage = preflightMessages().find((message) => message.tone === 'error')
    if (blockingMessage) {
      setAction(blockingMessage.text, 'error')
      render()
      return
    }
    const token = ++runToken
    abortController = typeof AbortController === 'function' ? new AbortController() : null
    busyAction = 'export'
    phase = 'exporting'
    progress = 0
    progressMessage = '正在生成文件…'
    result = null
    savedLocation = null
    error = ''
    setAction('正在生成文件…')
    const request = payload()
    const reportProgress = (value, message) => {
      if (!disposed && token === runToken && busyAction === 'export') updateProgress(value, message)
    }
    request.signal = abortController?.signal
    request.onProgress = reportProgress
    request.reportProgress = reportProgress
    render()
    try {
      const response = await callback.fn.call(callback.owner, request, reportProgress)
      if (disposed || token !== runToken) return
      if (phase === 'canceled') return
      busyAction = ''
      if (requestFailed(response)) throw new Error(errorMessage(response?.error || response?.message, '未能生成文件。'))
      if (!resultAvailable(response)) {
        phase = 'idle'
        setAction('尚未收到可保存的文件，请稍后核对生成结果。', 'warning')
        render()
        return
      }
      phase = 'success'
      progress = 1
      progressMessage = '文件已生成。'
      result = response
      setAction('')
      const complete = completeCallback()
      if (complete) {
        Promise.resolve(invoke(complete, { ...request, result: response, phase: 'success' })).catch((completeError) => {
          if (!disposed) {
            setAction(`生成完成通知失败：${errorMessage(completeError)}`, 'warning')
            render()
          }
        })
      }
      render()
    } catch (exportError) {
      if (disposed || token !== runToken) return
      busyAction = ''
      if (phase === 'canceled') {
        setAction('已请求取消；请检查项目页面确认实际状态。', 'warning')
        render()
        return
      }
      phase = 'error'
      error = errorMessage(exportError, '生成失败')
      setAction(`生成失败：${error}`, 'error')
      render()
    } finally {
      if (runToken === token) abortController = null
    }
  }

  async function cancelExport() {
    if (disposed || phase !== 'exporting' || !busyAction) return
    ++runToken
    phase = 'canceled'
    const controller = abortController
    abortController = null
    busyAction = cancelCallback() ? 'cancel' : ''
    controller?.abort()
    const callback = cancelCallback()
    const request = { ...payload(), action: 'cancel', reason: 'user' }
    if (callback) {
      setAction('正在请求宿主取消导出…')
      render()
      try {
        await invoke(callback, request)
        if (!disposed) {
          busyAction = ''
          setAction('取消请求已完成；实际任务状态以宿主回报为准。', 'warning')
          render()
        }
      } catch (cancelError) {
        if (!disposed) {
          busyAction = ''
          setAction(`取消 callback 失败：${errorMessage(cancelError)}`, 'error')
          render()
        }
      }
    } else {
      setAction('已停止等待生成结果，后台任务可能仍在运行。', 'warning')
      render()
    }
  }

  async function runSecondary(kind) {
    if (disposed || busyAction || phase !== 'success' || !resultAvailable(result) || isBlocked() || savedLocation) return
    const callback = kind === 'save' ? saveCallback() : shareCallback()
    if (!callback) {
      setAction(`当前无法${kind === 'save' ? '保存' : '分享'}文件，请稍后重试。`, 'warning')
      render()
      return
    }
    const token = ++runToken
    busyAction = kind
    setAction(`正在${kind === 'save' ? '保存' : '分享'}文件…`)
    render()
    try {
      const response = await invoke(callback, { ...payload(), result, action: kind })
      if (disposed || token !== runToken) return
      busyAction = ''
      if (requestFailed(response)) throw new Error(errorMessage(response?.error || response?.message, '未收到成功确认。'))
      if (kind === 'save' && isRecord(response) && response.status === 'saved' && typeof response.path === 'string' && text(response.path)) {
        savedLocation = { path: text(response.path), bytes: finiteNumber(response.bytes, 0), mediaType: text(response.mediaType) }
        setAction(`已保存到：${savedLocation.path}`, 'success')
      } else {
        setAction(kind === 'save' ? '未收到保存位置，暂时不能确认文件已写入。请在项目中核对。' : '已请求分享。', 'warning')
      }
      render()
    } catch (secondaryError) {
      if (disposed || token !== runToken) return
      busyAction = ''
      setAction(`${kind === 'save' ? '保存' : '分享'}失败：${errorMessage(secondaryError)}`, 'error')
      render()
    }
  }

  function choiceButton(config, selected, onClick, disabled = false) {
    const button = makeElement(document, 'button', 'export-ui__choice')
    button.type = 'button'
    button.disabled = disabled
    button.setAttribute('aria-pressed', selected ? 'true' : 'false')
    button.setAttribute('aria-label', `${config.label}，${config.note}`)
    if (disabled) button.title = '宿主尚未声明此项可用'
    button.dataset.format = config.id
    append(button, makeElement(document, 'span', 'export-ui__choice-label', config.label))
    if (!disabled) button.addEventListener('click', onClick)
    return button
  }

  function renderFormatGroup() {
    const group = makeElement(document, 'div', 'export-ui__group')
    const label = makeElement(document, 'h2', 'export-ui__field-label', '2. 选格式')
    const grid = makeElement(document, 'div', 'export-ui__format-grid')
    grid.setAttribute('role', 'group')
    grid.setAttribute('aria-label', '可用导出格式')
    const formats = availableFormats(safeContext, model)
    formats.forEach((format) => {
      grid.appendChild(choiceButton(format, draft.format === format.id, () => setDraft('format', format.id), !!busyAction))
    })
    if (formats.length) {
      group.appendChild(label)
      group.appendChild(grid)
      const copy = draft.format === 'PNG' ? 'PNG 只能生成一页静态图片。'
        : !safeContext.snapshotExport ? '只显示当前可以生成的格式。'
          : draft.format === 'PPT' ? '每页是一张静态图片。文字与图形不可单独编辑。'
            : draft.format === 'PDF' ? '按画面尺寸逐页保存，文字以图片形式呈现。'
              : '导出安全网页快照，不包含脚本。'
      group.appendChild(makeElement(document, 'p', 'export-ui__hint', copy))
    } else {
      append(group, makeElement(document, 'strong', 'export-ui__notice-title', '暂时没有可用格式'), makeElement(document, 'p', 'export-ui__hint', '请检查项目的写入权限，再重新打开导出页。'))
    }
    return group
  }

  function renderScreens() {
    const card = makeElement(document, 'section', 'export-ui__card')
    const head = makeElement(document, 'div', 'export-ui__card-head')
    const heading = makeElement(document, 'div', 'export-ui__card-heading')
    const multiple = draft.format !== 'PNG'
    const title = multiple ? '1. 选页面' : '1. 选一页'
    append(heading, makeElement(document, 'h2', 'export-ui__card-title', title))
    const count = makeElement(document, 'span', 'export-ui__count', `已选 ${draft.selectedScreens.length}/${model.screens.length}`)
    count.setAttribute('aria-label', `已选择 ${draft.selectedScreens.length} 个页面，共 ${model.screens.length} 个`)
    append(head, heading, count)
    if (model.screens.length) card.appendChild(head)
    if (!model.screens.length) {
      const empty = makeElement(document, 'div', 'export-ui__notice')
      empty.dataset.tone = model.loading ? 'info' : 'warning'
      const copy = makeElement(document, 'div')
      append(empty, makeElement(document, 'span', 'export-ui__notice-mark', model.loading ? '…' : '!'), copy)
      const titleText = model.loading ? '正在载入页面' : model.error ? '页面暂时无法显示' : '没有可导出的页面'
      const descriptionText = model.loading
        ? '请稍等，页面载入后会显示在这里。'
        : '请先到项目里打开一个网页，再回来导出。'
      append(copy, makeElement(document, 'strong', 'export-ui__notice-title', titleText), makeElement(document, 'p', 'export-ui__notice-copy', descriptionText))
      card.appendChild(empty)
      if (error) card.appendChild(makeElement(document, 'p', 'export-ui__hint', error))
      if (!model.loading && typeof safeContext.navigate === 'function' && safeContext.workspace && safeContext.contextKey) {
        const open = makeElement(document, 'button', 'export-ui__button export-ui__button--primary', '去项目打开网页')
        open.type = 'button'
        open.addEventListener('click', () => safeContext.navigate('project'))
        card.appendChild(open)
      }
      return card
    }
    if (multiple && model.screens.length > 1) {
      const toolbar = makeElement(document, 'div', 'export-ui__screens-toolbar')
      toolbar.setAttribute('aria-label', '选择范围')
      const actions = makeElement(document, 'div', 'export-ui__screens-actions')
      const all = makeElement(document, 'button', 'export-ui__text-button', '全选')
      all.type = 'button'
      all.disabled = !!busyAction || draft.selectedScreens.length === model.screens.length
      all.addEventListener('click', () => setSelectedScreens(model.screens.map((screen) => screen.id)))
      const none = makeElement(document, 'button', 'export-ui__text-button', '清空')
      none.type = 'button'
      none.disabled = !!busyAction || !draft.selectedScreens.length
      none.addEventListener('click', () => setSelectedScreens([]))
      append(actions, all, none)
      append(toolbar, actions)
      head.appendChild(toolbar)
    }
    const grid = makeElement(document, 'div', 'export-ui__screen-grid')
    model.screens.forEach((screen, index) => {
      const selected = draft.selectedScreens.includes(screen.id)
      const label = makeElement(document, 'label', 'export-ui__screen')
      label.dataset.selected = String(selected)
      const check = makeElement(document, 'input', 'export-ui__screen-check')
      check.type = multiple ? 'checkbox' : 'radio'
      check.name = `export-ui-screen-${id}`
      check.dataset.pageIndex = String(index)
      check.checked = selected
      check.disabled = !!busyAction
      check.setAttribute('aria-label', `${multiple ? '选择页面' : '选择当前页面'}：${screen.title}`)
      check.addEventListener('change', () => {
        const next = check.checked
          ? multiple ? [...draft.selectedScreens, screen.id] : [screen.id]
          : draft.selectedScreens.filter((screenId) => screenId !== screen.id)
        setSelectedScreens(next)
      })
      const thumb = makeElement(document, 'span', 'export-ui__screen-thumb')
      const previewUrl = safeMediaUrl(screen.thumbnailUrl || screen.previewUrl, document)
      if (previewUrl) {
        const image = makeElement(document, 'img')
        image.src = previewUrl
        image.alt = `${screen.title}缩略图`
        image.loading = 'lazy'
        image.addEventListener('error', () => { thumb.textContent = String(index + 1) })
        thumb.appendChild(image)
      } else thumb.textContent = String(index + 1)
      const copy = makeElement(document, 'span', 'export-ui__screen-copy')
      append(copy, makeElement(document, 'strong', 'export-ui__screen-title', screen.title), makeElement(document, 'span', 'export-ui__screen-meta', screen.meta || screen.size || '页面'))
      append(label, check, thumb, copy)
      grid.appendChild(label)
    })
    card.appendChild(grid)
    return card
  }

  function selectField(labelText, options, value, onChange, disabled = false) {
    const field = makeElement(document, 'div', 'export-ui__select-field')
    const label = makeElement(document, 'label', '', labelText)
    const select = makeElement(document, 'select', 'export-ui__select')
    select.disabled = disabled
    const fieldId = `export-ui-${id}-${labelText}`
    label.htmlFor = fieldId
    select.id = fieldId
    options.forEach(([optionValue, optionLabelText]) => {
      const option = makeElement(document, 'option', '', optionLabelText)
      option.value = optionValue
      option.selected = optionValue === value
      select.appendChild(option)
    })
    select.addEventListener('change', () => onChange(select.value))
    append(field, label, select)
    return field
  }

  function setOutputPath(value, input) {
    const shouldRestoreFocus = document.activeElement === input
    const selectionStart = Number.isInteger(input?.selectionStart) ? input.selectionStart : null
    const selectionEnd = Number.isInteger(input?.selectionEnd) ? input.selectionEnd : null
    if (busyAction || value === draft.outputPath) return
    draft.outputPath = value
    clearGenerated()
    notifyChange('outputPath')
    render()
    if (shouldRestoreFocus) {
      const nextInput = shell.querySelector?.('.export-ui__output-path-input')
      nextInput?.focus?.()
      if (nextInput && selectionStart !== null && typeof nextInput.setSelectionRange === 'function') {
        const nextLength = String(nextInput.value || '').length
        nextInput.setSelectionRange(Math.min(selectionStart, nextLength), Math.min(selectionEnd ?? selectionStart, nextLength))
      }
    }
  }

  function renderOutputPath() {
    const field = makeElement(document, 'div', 'export-ui__output-path-field')
    const label = makeElement(document, 'label', 'export-ui__field-label', '3. 确认保存位置和文件名')
    const input = makeElement(document, 'input', 'export-ui__output-path-input')
    const hintId = `export-ui-${id}-output-path-hint`
    const fieldId = `export-ui-${id}-output-path`
    const validation = validateOutputPath(draft.outputPath, draft.format, { required: requiresOutputPath(safeContext, draft.format) })
    input.type = 'text'
    input.id = fieldId
    input.name = 'outputPath'
    input.value = draft.outputPath
    input.maxLength = MAX_OUTPUT_PATH_LENGTH
    input.disabled = !!busyAction
    input.placeholder = `exports/design${formatExtension(draft.format)}`
    input.setAttribute('aria-describedby', hintId)
    input.setAttribute('aria-invalid', String(!validation.valid))
    input.dataset.outputPath = 'true'
    label.htmlFor = fieldId
    input.addEventListener('input', () => setOutputPath(input.value, input))
    const hint = makeElement(document, 'p', 'export-ui__hint', validation.valid
      ? `项目内的相对位置，文件名以 ${formatExtension(draft.format)} 结尾。`
      : validation.message)
    hint.id = hintId
    hint.dataset.tone = validation.valid ? '' : 'error'
    append(field, label, input, hint)
    return field
  }

  function renderNotice(notice) {
    const item = makeElement(document, 'div', 'export-ui__notice')
    item.dataset.tone = notice.tone
    const mark = notice.tone === 'error' ? '!' : notice.tone === 'success' ? '✓' : notice.tone === 'info' ? 'i' : '•'
    const copy = makeElement(document, 'div')
    append(item, makeElement(document, 'span', 'export-ui__notice-mark', mark), copy)
    append(copy, makeElement(document, 'strong', 'export-ui__notice-title', notice.title || '导出提示'), makeElement(document, 'p', 'export-ui__notice-copy', notice.text || ''))
    return item
  }

  function renderPreflight() {
    const card = makeElement(document, 'section', 'export-ui__card')
    const head = makeElement(document, 'div', 'export-ui__card-head')
    const heading = makeElement(document, 'div', 'export-ui__card-heading')
    append(heading, makeElement(document, 'h2', 'export-ui__card-title', '预检提示'), makeElement(document, 'p', 'export-ui__card-copy', '先确认输入与能力，再提交导出请求。'))
    const check = makeElement(document, 'button', 'export-ui__text-button', preflightCallback() ? '检查设置' : '暂不能检查')
    check.type = 'button'
    check.disabled = !preflightCallback() || !!busyAction
    check.addEventListener('click', () => { void runPreflight(true) })
    append(head, heading, check)
    const list = makeElement(document, 'div', 'export-ui__notice-list')
    const notices = preflightMessages()
    if (model.preflight.messages.length) model.preflight.messages.forEach((item) => notices.push({ tone: item.tone, title: item.tone === 'error' ? '宿主预检阻塞项' : '宿主预检提示', text: item.text }))
    if (!notices.length) notices.push({ tone: 'success', title: '参数基本完整', text: '可在生成前检查所选页面和设置。' })
    const seen = new Set()
    notices.filter((notice) => {
      const key = `${notice.tone}:${notice.title}:${notice.text}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }).forEach((notice) => list.appendChild(renderNotice(notice)))
    append(card, head, list)
    return card
  }

  function renderPreview() {
    const card = makeElement(document, 'details', 'export-ui__card export-ui__preview-card')
    card.open = previewOpen
    card.addEventListener('toggle', () => { if (card.isConnected) previewOpen = card.open })
    const stage = makeElement(document, 'div', 'export-ui__preview-stage')
    const selectedScreen = model.screens.find((screen) => draft.selectedScreens.includes(screen.id))
    const head = makeElement(document, 'summary', 'export-ui__preview-title', `仅预览 · ${selectedScreen?.title || '尚未选择页面'}`)
    const previewUrl = safeMediaUrl(selectedScreen?.thumbnailUrl || selectedScreen?.previewUrl, document)
    if (previewUrl) {
      const image = makeElement(document, 'img', 'export-ui__preview-image')
      image.src = previewUrl
      image.alt = `${selectedScreen?.title || '当前页面'}静态预览`
      image.loading = 'lazy'
      image.addEventListener('error', () => { stage.textContent = '预览图暂不可用，仍可尝试生成文件。' })
      stage.appendChild(image)
    } else {
      const placeholder = makeElement(document, 'div', 'export-ui__preview-placeholder')
      append(placeholder, makeElement(document, 'strong', '', selectedScreen?.title || '尚未选择页面'), makeElement(document, 'span', '', selectedScreen ? '暂时没有页面缩略图，仍可继续生成。' : '先选择一个页面，再生成文件。'))
      stage.appendChild(placeholder)
    }
    append(card, head, stage)
    return card
  }

  function renderProgress() {
    const card = makeElement(document, 'section', 'export-ui__progress-card')
    const head = makeElement(document, 'div', 'export-ui__progress-head')
    const label = progressMessage || '正在生成文件'
    const percent = Math.round(clamp(progress, 0, 1) * 100)
    append(head, makeElement(document, 'strong', 'export-ui__progress-label', label), makeElement(document, 'span', 'export-ui__progress-value', `${percent}%`))
    const track = makeElement(document, 'div', 'export-ui__progress-track')
    const fill = makeElement(document, 'div', 'export-ui__progress-fill')
    fill.style.transform = `scaleX(${clamp(percent / 100, 0, 1)})`
    track.setAttribute('role', 'progressbar')
    track.setAttribute('aria-valuemin', '0')
    track.setAttribute('aria-valuemax', '100')
    track.setAttribute('aria-valuenow', String(percent))
    track.setAttribute('aria-label', `${label}，${percent}%`)
    track.appendChild(fill)
    append(card, head, track)
    return card
  }

  function renderActions() {
    const card = makeElement(document, 'section', 'export-ui__card')
    const actions = makeElement(document, 'div', 'export-ui__actions')
    const generated = resultAvailable(result) && phase === 'success'
    const writable = Boolean(saveCallback())
    const canSave = generated && writable && !savedLocation
    const blocking = preflightMessages().find((item) => item.tone === 'error')
    const action = (label, name, handler, disabled, style = '') => {
      const node = makeElement(document, 'button', `export-ui__button${style ? ` export-ui__button--${style}` : ''}`, label)
      node.type = 'button'
      node.dataset.action = name
      node.disabled = disabled
      node.addEventListener('click', handler)
      actions.appendChild(node)
    }
    const primary = canSave || savedLocation ? '' : 'primary'
    action(busyAction === 'export' ? '正在生成…' : generated ? '重新生成' : '生成文件', 'generate', () => runExport(),
      Boolean(model.loading || busyAction || blocking || !exportCallback()), primary)
    if (busyAction === 'export') action('取消生成', 'cancel', () => cancelExport(), false, 'danger')
    else if (savedLocation) {
      if (typeof safeContext.navigate === 'function' && typeof safeContext.getLastSavedExport === 'function'
          && safeContext.getLastSavedExport()?.path === savedLocation.path) {
        action('查看保存记录', 'record', () => safeContext.navigate('share'), false, 'primary')
      }
    } else if (writable && generated) {
      action(busyAction === 'save' ? '正在保存…' : '保存文件', 'save', () => runSecondary('save'), Boolean(busyAction || blocking), 'primary')
    }
    const defaultNote = generated
      ? writable ? '已生成，尚未写入。核对位置后点“保存文件”确认写入。' : '已生成。此处不能保存到项目。'
      : writable ? `已选 ${draft.selectedScreens.length} 页 · 生成后需点“保存文件”确认。` : '仅生成文件，不会写入项目。'
    const message = blocking?.text || (savedLocation ? `已保存到：${savedLocation.path}` : actionMessage || error || defaultNote)
    const note = makeElement(document, 'p', 'export-ui__action-note', message)
    note.dataset.tone = blocking || error ? 'error' : actionTone || (generated ? 'warning' : '')
    note.setAttribute('role', note.dataset.tone === 'error' ? 'alert' : 'status')
    card.appendChild(renderOutputPath())
    if (busyAction === 'export' || phase === 'exporting') card.appendChild(renderProgress())
    card.appendChild(note)
    card.appendChild(actions)
    return card
  }

  function render() {
    if (disposed) return
    const active = document.activeElement
    const previousScroll = shell.querySelector?.('.export-ui__screen-grid')?.scrollTop
    const focusKey = active?.dataset
    shell.replaceChildren()
    if (!model.screens.length) {
      shell.appendChild(renderScreens())
      return
    }
    const layout = makeElement(document, 'div', 'export-ui__layout')
    const left = makeElement(document, 'div', 'export-ui__column')
    const setup = makeElement(document, 'section', 'export-ui__card')
    setup.appendChild(renderFormatGroup())
    left.append(renderScreens(), setup)
    const right = makeElement(document, 'div', 'export-ui__column')
    if (preflightCallback() || model.preflight.messages.length) right.appendChild(renderPreflight())
    right.append(renderActions(), renderPreview())
    append(layout, left, right)
    shell.appendChild(layout)
    const live = makeElement(document, 'p', 'export-ui__live', actionMessage || `${PHASE_LABELS[phase] || PHASE_LABELS.idle}，${Math.round(progress * 100)}%`)
    live.setAttribute('aria-live', 'polite')
    shell.appendChild(live)
    const list = shell.querySelector?.('.export-ui__screen-grid')
    if (list && previousScroll) list.scrollTop = previousScroll
    if (focusKey?.format || focusKey?.pageIndex) {
      const controls = shell.querySelectorAll(focusKey.format ? '.export-ui__choice' : '.export-ui__screen-check')
      Array.from(controls).find((item) => focusKey.format ? item.dataset.format === focusKey.format : item.dataset.pageIndex === focusKey.pageIndex)?.focus?.({ preventScroll: true })
    }
  }

  render()

  const subscribe = typeof safeContext.subscribe === 'function' ? safeContext.subscribe.bind(safeContext) : typeof safeContext.onStateChange === 'function' ? safeContext.onStateChange.bind(safeContext) : null
  if (subscribe) {
    try {
      const maybeUnsubscribe = subscribe((next) => {
        if (disposed || !isRecord(next)) return
        applyIncoming(next)
      })
      if (typeof maybeUnsubscribe === 'function') unsubscribe = maybeUnsubscribe
    } catch (subscribeError) {
      error = errorMessage(subscribeError, '状态订阅失败')
      setAction(`状态订阅失败：${error}`, 'warning')
      render()
    }
  }

  return () => {
    if (disposed) return
    disposed = true
    ++runToken
    abortController?.abort()
    if (unsubscribe) {
      try { unsubscribe() } catch {}
    }
    rootElement.remove()
  }
}

export default mount
