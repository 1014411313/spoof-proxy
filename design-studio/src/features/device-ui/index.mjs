export const MAX_DEVICES = 20
export const MIN_VIEWPORT_SIDE = 64
export const MAX_VIEWPORT_SIDE = 1366
export const MAX_MOBILE_VIEWPORT_WIDTH = 1024

export const DEFAULT_DEVICES = Object.freeze([
  Object.freeze({ id: 'phone-393x873', name: '常规手机 · 竖屏', width: 393, height: 873, kind: 'phone', source: 'preset' }),
  Object.freeze({ id: 'phone-873x393', name: '常规手机 · 横屏', width: 873, height: 393, kind: 'phone', source: 'preset' }),
  Object.freeze({ id: 'phone-360x800', name: '手机 · 竖屏', width: 360, height: 800, kind: 'phone', source: 'preset' }),
  Object.freeze({ id: 'phone-414x896', name: '手机 · 竖屏', width: 414, height: 896, kind: 'phone', source: 'preset' }),
  Object.freeze({ id: 'phone-390x844', name: '手机 · 竖屏', width: 390, height: 844, kind: 'phone', source: 'preset' }),
  Object.freeze({ id: 'phone-844x390', name: '手机 · 横屏', width: 844, height: 390, kind: 'phone', source: 'preset' }),
  Object.freeze({ id: 'tablet-768x1024', name: '平板 · 竖屏', width: 768, height: 1024, kind: 'tablet', source: 'preset' }),
  Object.freeze({ id: 'tablet-1024x768', name: '平板 · 横屏', width: 1024, height: 768, kind: 'tablet', source: 'preset' }),
])

const STYLE_TEXT = `
.device-ui {
  --du-bg: var(--bg, #0d111a);
  --du-bg-raised: var(--bg-raised, #131a26);
  --du-surface: var(--surface, #182131);
  --du-surface-raised: var(--surface-strong, #202c40);
  --du-surface-soft: var(--surface-muted, #111925);
  --du-line: var(--line, #2d3b52);
  --du-line-strong: var(--line-strong, #435571);
  --du-text: var(--text, #edf3ff);
  --du-muted: var(--text-muted, #9caac2);
  --du-subtle: var(--text-subtle, #71809a);
  --du-accent: var(--accent, #78a9ff);
  --du-accent-strong: var(--accent-strong, #4d83ed);
  --du-accent-soft: var(--accent-soft, rgba(120, 169, 255, .14));
  --du-on-accent: var(--on-accent, #fff);
  --du-focus: var(--focus, #b9d3ff);
  --du-success: var(--success, #63d6a0);
  --du-success-soft: var(--success-soft, rgba(99, 214, 160, .13));
  --du-warning: var(--warning, #f0bd69);
  --du-warning-soft: var(--warning-soft, rgba(240, 189, 105, .13));
  --du-danger: var(--danger, #ff8293);
  --du-danger-soft: var(--danger-soft, rgba(255, 130, 147, .13));
  color-scheme: dark;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  color: var(--du-text);
  background: var(--du-bg);
  font: 400 var(--ds-body, 13px)/1.45 var(--font, system-ui, sans-serif);
  overflow-wrap: anywhere;
}
.device-ui *, .device-ui *::before, .device-ui *::after { box-sizing: border-box; }
:root[data-theme="light"] .device-ui { color-scheme: light; }
.device-ui [hidden], .device-ui__feedback:empty, .device-ui__notice:empty { display: none !important; }
.device-ui button, .device-ui input, .device-ui select { font: inherit; }
.device-ui :is(button, input, select):focus-visible { outline: 2px solid var(--du-focus); outline-offset: 2px; }
.device-ui button:active:not(:disabled) { opacity: .75; }
.device-ui :disabled { cursor: not-allowed; opacity: .52; }
.device-ui h2, .device-ui h3, .device-ui p { margin: 0; }
.device-ui h2 { font-size: 14px; }
.device-ui__shell { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--ds-gap, 8px); max-width: 1480px; margin-inline: auto; padding: var(--ds-pad, 12px); }
.device-ui__header { display: flex; align-items: center; gap: var(--ds-gap, 8px); min-width: 0; }
.device-ui__summary, .device-ui__intro { min-width: 0; color: var(--du-muted); font-size: var(--ds-caption, 12px); }
.device-ui__summary { flex: 1 1 auto; }
.device-ui__button, .device-ui__input, .device-ui__picker {
  min-width: 0;
  max-width: 100%;
  min-height: var(--ds-control, 44px);
  padding: 6px 9px;
  border: 1px solid var(--du-line-strong);
  border-radius: 8px;
  color: var(--du-text);
  background: var(--du-surface);
  cursor: pointer;
}
.device-ui__button { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; text-align: center; }
.device-ui__button:hover:not(:disabled) { border-color: var(--du-accent); }
.device-ui__button[data-pick-text][hidden] { display: none; }
.device-ui__button[data-pick-text][aria-pressed="true"] { background: var(--du-accent-soft); border-color: var(--du-accent); }
.device-ui__button--primary { color: var(--du-on-accent); border-color: var(--du-accent); background: var(--du-accent); }
.device-ui__button--quiet { border-color: var(--du-line); background: transparent; }
.device-ui__button--small { padding-inline: 7px; }
.device-ui__picker { flex: 1 1 150px; text-overflow: ellipsis; }
.device-ui__header > button { flex: 0 0 auto; }
.device-ui__layout { display: grid; grid-template-columns: minmax(0, 1fr); align-items: start; gap: 10px; min-width: 0; }
.device-ui__layout[data-expanded="true"] { grid-template-columns: minmax(256px, 26%) minmax(0, 1fr); }
.device-ui__panel { min-width: 0; border: 1px solid var(--du-line); border-radius: var(--ds-corner, 10px); background: var(--du-surface); }
.device-ui__panel-head, .device-ui__toolbar-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; min-width: 0; }
.device-ui__panel-head { justify-content: space-between; padding: 5px 8px; }
.device-ui__controls-body { min-width: 0; padding: 0 8px 9px; }
.device-ui__device-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 186px), 1fr)); gap: 6px; max-height: 320px; min-width: 0; overflow-y: auto; padding: 3px; }
.device-ui__device-option { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; column-gap: 8px; min-width: 0; padding: 3px 6px; border: 1px solid var(--du-line); border-radius: 8px; }
.device-ui__device-option:has(input:checked) { border-color: var(--du-accent); background: var(--du-accent-soft); }
.device-ui__device-option input { width: 18px; height: 18px; margin: 0; accent-color: var(--du-accent); }
.device-ui__device-option label { cursor: pointer; }
.device-ui__device-copy { display: grid; align-content: center; min-height: 44px; min-width: 0; }
.device-ui__device-copy strong { min-width: 0; font-weight: 650; }
.device-ui__device-copy span { color: var(--du-muted); font-size: var(--ds-caption, 12px); font-variant-numeric: tabular-nums; }
.device-ui__empty-list { padding-block: 8px; color: var(--du-muted); text-align: center; }
.device-ui__device-form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--du-line); }
.device-ui__form-title { font-size: 13px; font-weight: 650; }
.device-ui__dimension-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; align-items: end; gap: 6px; min-width: 0; }
.device-ui__field { display: grid; gap: 4px; min-width: 0; }
.device-ui__field label, .device-ui__form-hint { color: var(--du-muted); font-size: var(--ds-caption, 12px); }
.device-ui__input { width: 100%; padding-inline: 5px; background: var(--du-bg-raised); font-variant-numeric: tabular-nums; cursor: text; }
.device-ui__input[aria-invalid="true"] { border-color: var(--du-danger); }
.device-ui__validation { color: var(--du-danger); font-size: var(--ds-caption, 12px); }
.device-ui__matrix-section { min-width: 0; }
.device-ui__matrix { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); align-items: start; gap: var(--ds-gap, 8px); min-width: 0; }
.device-ui__matrix[data-focus="true"] { grid-template-columns: minmax(0, 1fr); }
.device-ui__matrix-empty, .device-ui__state { display: grid; justify-items: center; gap: 5px; min-width: 0; padding: 16px; border: 1px dashed var(--du-line-strong); border-radius: 9px; color: var(--du-muted); text-align: center; }
.device-ui__matrix-empty strong, .device-ui__state strong { color: var(--du-text); font-size: 14px; }
.device-ui__matrix-empty span, .device-ui__state span { max-width: 58ch; font-size: var(--ds-caption, 12px); }
.device-ui__state[data-status="error"] strong { color: var(--du-danger); }
.device-ui__card { min-width: 0; border: 1px solid var(--du-line); border-radius: var(--ds-corner, 10px); background: var(--du-surface); }
.device-ui__card-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; padding: 6px 8px; }
.device-ui__card-heading { min-width: 0; }
.device-ui__card-title-row { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 8px; min-width: 0; }
.device-ui__card-title { min-width: 0; font-size: 14px; line-height: 1.35; }
.device-ui__card-size { color: var(--du-muted); font-size: var(--ds-caption, 12px); font-variant-numeric: tabular-nums; }
.device-ui__card-actions { display: flex; align-items: center; justify-content: flex-end; gap: 5px; flex: 0 0 auto; }
.device-ui__card-body > .device-ui__card-actions .device-ui__button { flex: 1 1 0; }
.device-ui__mobile-toggle { display: none; }
.device-ui__card-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: 7px; min-width: 0; padding: 0 8px 8px; }
.device-ui__preview-options { display: flex; gap: 6px; min-width: 0; }
.device-ui__preview-options > .device-ui__picker { flex: 1 1 0; padding-inline: 7px; background: var(--du-bg-raised); }
.device-ui__preview-shell { min-width: 0; padding: 5px; border-radius: 8px; background: var(--du-surface-soft); }
.device-ui__preview-stage { position: relative; display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); place-items: center; width: 100%; min-width: 0; min-height: 0; max-height: 520px; margin-inline: auto; border-radius: 5px; background: #fff; }
.device-ui__preview-stage > :not(.device-ui__preview-placeholder) { display: block; width: 100%; height: 100%; min-width: 0; border: 0; }
.device-ui__preview-stage > iframe { background: #fff; transform-origin: center center; }
.device-ui__preview-placeholder { display: grid; place-items: center; gap: 5px; width: 100%; height: 100%; padding: 14px; color: var(--du-muted); background: var(--du-surface-soft); font-size: var(--ds-caption, 12px); text-align: center; }
.device-ui__preview-placeholder strong { color: var(--du-text); font-size: 13px; }
.device-ui__safe-preview { position: relative; display: grid; place-items: center; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; background: var(--du-surface-soft); }
.device-ui__safe-preview-frame { display: block; border: 0; background: #fff; transform: translate(-50%, -50%) scale(0); }
.device-ui__safe-preview-status { position: absolute; inset: 0; display: grid; align-content: center; justify-items: center; gap: 6px; overflow: auto; padding: 8px; color: var(--du-muted); background: var(--du-surface-soft); font-size: var(--ds-caption, 12px); text-align: center; overflow-wrap: anywhere; }
.device-ui__safe-preview-status strong { color: var(--du-text); font-size: 13px; }
.device-ui__safe-preview-status > span { max-width: 40ch; }
.device-ui__safe-preview-actions { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 6px; }
.device-ui__safe-preview[data-status="ready"] { background: #fff; }
.device-ui__safe-preview[data-status="error"] .device-ui__safe-preview-status { background: var(--du-danger-soft); }
.device-ui__safe-preview[data-status="error"] .device-ui__safe-preview-status strong { color: var(--du-danger); }
.device-ui__preview-stage:has(.device-ui__safe-preview:not([data-status="ready"], [data-status="loading"]), .device-ui__preview-placeholder) { width: 100% !important; aspect-ratio: auto !important; max-height: none; background: transparent; }
.device-ui__safe-preview:not([data-status="ready"], [data-status="loading"]) .device-ui__safe-preview-status { position: relative; }
.device-ui__safe-preview-image { max-height: 520px; }
.device-ui__preview-shell:has(.device-ui__safe-preview:not([data-status="ready"]), .device-ui__preview-placeholder) + .device-ui__element-context:not([data-selected="true"]) { display: none; }
.device-ui__element-context { min-width: 0; color: var(--du-muted); font-size: var(--ds-caption, 12px); }
.device-ui__element-context[data-selected="true"] { color: var(--du-accent); }
.device-ui__feedback, .device-ui__notice { color: var(--du-muted); font-size: var(--ds-caption, 12px); }
.device-ui [data-tone="error"] { color: var(--du-danger); }
.device-ui [data-tone="success"] { color: var(--du-success); }
.device-ui[data-narrow="true"] .device-ui__layout { grid-template-columns: minmax(0, 1fr); }
.device-ui[data-narrow="true"] .device-ui__mobile-toggle { display: inline-flex; }
.device-ui[data-narrow="true"] .device-ui__card[data-mobile-collapsed="true"] .device-ui__card-body { display: none; }
.device-ui[data-narrow="true"] .device-ui__matrix { grid-template-columns: minmax(0, 1fr); }
.device-ui[data-narrow="true"] .device-ui__device-list { max-height: 196px; }
@media (max-width: 360px) {
  .device-ui__button { padding-inline: 6px; }
  .device-ui__header { gap: 5px; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .device-ui, .device-ui * { scroll-behavior: auto !important; }
}
`

const CALLBACK_NAMES = Object.freeze({
  check: ['onCheckMobileDevice', 'onCheckDevice', 'onDeviceCheck', 'checkDevice'],
  adapt: ['onAdaptMobileDevice', 'onAdaptDevice', 'onDeviceAdapt', 'adaptDevice'],
  selectElement: ['onSelectElement', 'onElementSelected', 'selectElement'],
  devicesChange: ['onDevicesChange', 'onDeviceSelectionChange', 'devicesChange'],
  retry: ['onRetry', 'retry'],
})

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function parseDimensions(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const match = /^\s*(\d{1,5})\s*[x×]\s*(\d{1,5})\s*$/i.exec(String(value))
  if (!match) return null
  const checked = validateViewportDimensions(match[1], match[2])
  return checked.valid ? checked : null
}

export function validateViewportDimensions(widthValue, heightValue) {
  const widthText = typeof widthValue === 'number' ? String(widthValue) : String(widthValue ?? '').trim()
  const heightText = typeof heightValue === 'number' ? String(heightValue) : String(heightValue ?? '').trim()
  if (!/^\d+$/.test(widthText) || !/^\d+$/.test(heightText)) {
    return { valid: false, message: '宽度和高度都必须填写整数。' }
  }
  const width = Number(widthText)
  const height = Number(heightText)
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) {
    return { valid: false, message: '尺寸必须是有效的整数。' }
  }
  if (width < MIN_VIEWPORT_SIDE || height < MIN_VIEWPORT_SIDE) {
    return { valid: false, message: `宽度和高度都不能小于 ${MIN_VIEWPORT_SIDE}px。` }
  }
  if (width > MAX_VIEWPORT_SIDE || height > MAX_VIEWPORT_SIDE) {
    return { valid: false, message: `宽度和高度都不能超过 ${MAX_VIEWPORT_SIDE}px。` }
  }
  return { valid: true, width, height, size: `${width}x${height}` }
}

export function parseViewportSize(value) {
  const parsed = parseDimensions(value)
  return parsed || { valid: false, message: '尺寸格式应为“宽度 × 高度”，例如 393 × 873。' }
}

export function validateMobileViewportDimensions(widthValue, heightValue) {
  const widthText = typeof widthValue === 'number' ? String(widthValue) : String(widthValue ?? '').trim()
  const heightText = typeof heightValue === 'number' ? String(heightValue) : String(heightValue ?? '').trim()
  if (/^\d+$/.test(widthText) && Number(widthText) > MAX_MOBILE_VIEWPORT_WIDTH) {
    return { valid: false, message: `手机/平板移动视口宽度不能超过 ${MAX_MOBILE_VIEWPORT_WIDTH}px。` }
  }
  if (/^\d+$/.test(heightText) && Number(heightText) > MAX_VIEWPORT_SIDE) {
    return { valid: false, message: `手机/平板移动视口高度不能超过 ${MAX_VIEWPORT_SIDE}px。` }
  }
  const dimensions = validateViewportDimensions(widthValue, heightValue)
  if (!dimensions.valid) return dimensions
  return {
    ...dimensions,
    kind: Math.min(dimensions.width, dimensions.height) <= 480 ? '手机' : '平板',
    orientation: dimensions.width >= dimensions.height ? '横屏' : '竖屏',
  }
}

export function normalizeDevice(value, index = 0) {
  let source = value
  if (typeof value === 'string') {
    const parsed = parseDimensions(value)
    if (!parsed) return null
    source = { width: parsed.width, height: parsed.height }
  }
  if (!isRecord(source)) return null

  let dimensions = validateMobileViewportDimensions(source.width, source.height)
  if (!dimensions.valid && typeof source.size === 'string') {
    const parsed = parseViewportSize(source.size)
    dimensions = parsed.valid ? validateMobileViewportDimensions(parsed.width, parsed.height) : parsed
  }
  if (!dimensions.valid) return null

  const size = dimensions.size
  const rawId = typeof source.id === 'string' ? source.id.trim() : ''
  const id = rawId && rawId.length <= 80 ? rawId : `device-${size}`
  const rawName = [source.name, source.label, source.title].find((item) => typeof item === 'string' && item.trim())
  const rawKind = typeof source.kind === 'string' ? source.kind.trim().toLowerCase() : ''
  const rawNameLower = typeof rawName === 'string' ? rawName.toLowerCase() : ''
  if (/desktop|laptop|notebook|pc|桌面|电脑|笔记本/.test(rawKind) || /desktop|laptop|notebook|桌面|笔记本/.test(rawNameLower)) return null
  const kind = /tablet|ipad|平板/.test(rawKind) ? '平板' : /phone|mobile|手机/.test(rawKind) ? '手机' : dimensions.kind
  return {
    id,
    name: rawName ? rawName.trim().slice(0, 96) : `设备 ${index + 1}`,
    width: dimensions.width,
    height: dimensions.height,
    kind,
    orientation: dimensions.orientation,
    source: source.source === 'preset' ? 'preset' : source.source === 'custom' ? 'custom' : 'external',
  }
}

export function normalizeDevices(values) {
  if (!Array.isArray(values)) return []
  const output = []
  const ids = new Set()
  const sizes = new Set()
  for (let index = 0; index < values.length && output.length < MAX_DEVICES; index += 1) {
    const device = normalizeDevice(values[index], index)
    if (!device) continue
    const size = `${device.width}x${device.height}`
    const namedScreen = values[index]?.source === 'external' && typeof values[index].id === 'string' && values[index].id.trim()
    if (ids.has(device.id) || (!namedScreen && sizes.has(size))) continue
    ids.add(device.id)
    sizes.add(size)
    output.push(device)
  }
  return output
}

function cloneDevice(device) {
  return { id: device.id, name: device.name, width: device.width, height: device.height, kind: device.kind, orientation: device.orientation, source: device.source }
}

function safeLabel(value, fallback = '') {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback
  const text = String(value).trim()
  return text.length > 140 ? `${text.slice(0, 137)}…` : text || fallback
}

function elementLabel(element) {
  if (typeof element === 'string' || typeof element === 'number') return safeLabel(element, '已选中元素')
  if (!element || typeof element !== 'object') return '已选中元素'
  const tagName = typeof element.tagName === 'string' ? element.tagName.toLowerCase() : ''
  const id = typeof element.id === 'string' ? element.id.trim() : ''
  const className = typeof element.className === 'string' ? element.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.') : ''
  if (id) return `#${safeLabel(id, '')}`
  if (tagName && className) return `${tagName}.${safeLabel(className, '')}`
  if (tagName) return `<${tagName}>`
  const label = typeof element.label === 'string' ? element.label : typeof element.text === 'string' ? element.text : ''
  return safeLabel(label, '已选中元素')
}

function callbackFor(callbacks, names) {
  if (!isRecord(callbacks)) return null
  for (const name of names) if (typeof callbacks[name] === 'function') return callbacks[name]
  return null
}

function errorMessage(error) {
  if (error && typeof error.message === 'string' && error.message.trim()) return error.message.trim()
  return safeLabel(error, '未知错误')
}

function element(document, tagName, className = '', text) {
  const node = document.createElement(tagName)
  if (className) node.className = className
  if (text !== undefined && text !== null) node.textContent = String(text)
  return node
}

function isDomNode(value) {
  return !!value && typeof value === 'object' && (value.nodeType === 1 || value.nodeType === 11)
}

function isNarrowViewport(root, document) {
  const view = document.defaultView
  const mediaNarrow = typeof view?.matchMedia === 'function' && view.matchMedia('(max-width: 640px)').matches
  const rootWidth = Number(root.clientWidth) || 0
  return !!mediaNarrow || (rootWidth > 0 && rootWidth <= 640)
}

function initialSnapshot(context) {
  let state
  try { state = typeof context.getState === 'function' ? context.getState() : context.state } catch { state = null }
  return isRecord(state) ? state : context
}

function initialDeviceFocus(context, snapshot, selectedIds) {
  if (selectedIds.has(snapshot.focusedDeviceId)) return snapshot.focusedDeviceId
  let source
  try { source = context.getCurrentPreviewSource?.() ?? context.currentPreviewSource } catch {}
  const current = [source?.id, source?.screenId, snapshot.selectedScreenId, context.selectedScreenId].find((id) => selectedIds.has(id))
  return current && current !== selectedIds.values().next().value ? current : ''
}

/**
 * Mount the device selection and preview matrix.
 *
 * Device dimensions are constrained to phone/tablet viewports no wider than 1024px
 * and no taller than 1366px; both portrait and landscape orientations are supported.
 * State may provide { status, error, devices, selectedDeviceIds, focusedDeviceId,
 * disabled }. Callbacks may provide onDevicesChange({ devices, selectedDeviceIds }),
 * onCheckDevice(device, context), onAdaptDevice(device, context), and
 * onSelectElement(element, { device, viewport }). The required renderPreview hook
 * receives (device, { container, viewport, onSelectElement, selectedElement }) and
 * may append or return an iframe DOM node. The device panel loader accepts only a
 * sandboxed iframe carrying the validated safe-preview srcdoc contract.
 * @param {Element|ShadowRoot} root
 * @param {{state?: object, getState?: () => object, subscribe?: (listener: (state: object) => void) => (() => void), callbacks?: object, renderPreview?: Function, devices?: Array<object|string>, disabled?: boolean, title?: string, description?: string}} context
 * @returns {() => void}
 */
export function mount(root, context = {}) {
  if (!root || typeof root.appendChild !== 'function') throw new TypeError('mount(root, context) requires a DOM root.')
  const document = root.ownerDocument || globalThis.document
  if (!document) throw new TypeError('A DOM document is required to mount device UI.')

  const callbacks = isRecord(context.callbacks) ? context.callbacks : context
  let snapshot = initialSnapshot(context)
  const initialDevices = Array.isArray(snapshot.devices) ? snapshot.devices : Array.isArray(context.devices) ? context.devices : DEFAULT_DEVICES
  let devices = normalizeDevices(initialDevices)
  if (!devices.length && initialDevices === DEFAULT_DEVICES) devices = normalizeDevices(DEFAULT_DEVICES)
  const selectedSeed = Array.isArray(snapshot.selectedDeviceIds)
    ? snapshot.selectedDeviceIds
    : Array.isArray(snapshot.devices) && Array.isArray(snapshot.selected) ? snapshot.selected : devices.map((device) => device.id)
  let selectedIds = new Set(selectedSeed.filter((id) => typeof id === 'string' && devices.some((device) => device.id === id)))
  if (!Array.isArray(snapshot.selectedDeviceIds) && !selectedIds.size && devices.length) selectedIds = new Set(devices.map((device) => device.id))
  let focusedDeviceId = initialDeviceFocus(context, snapshot, selectedIds)
  let selectedElement = null
  let controlsExpanded = !isNarrowViewport(root, document) || !selectedIds.size
  let widthDraft = ''
  let heightDraft = ''
  let userChangedControls = false
  let disposed = false
  let unsubscribe = null
  let validationMessage = ''
  let notice = ''
  let noticeTone = ''
  let mobileAccordionInitialized = false
  const collapsedDeviceIds = new Set()
  const pendingActions = new Map()
  const actionMessages = new Map()
  const overlay = context.studioOverlay
  const overlayControls = new Map()
  let overlayState = { status: 'idle' }
  const previewObservers = new Set()
  const view = document.defaultView
  const previewResizeHandlers = new Set()

  const wrapper = element(document, 'section', 'device-ui')
  wrapper.setAttribute('aria-label', '设备预览与适配')
  const style = element(document, 'style', 'device-ui__style', STYLE_TEXT)
  const shell = element(document, 'div', 'device-ui__shell')
  wrapper.append(style, shell)
  root.appendChild(wrapper)

  const isDisabled = () => context.disabled === true || snapshot.disabled === true || snapshot.status === 'loading'
  const getDeviceCallback = (kind) => isDisabled() ? null : callbackFor(callbacks, CALLBACK_NAMES[kind])
  const isMobileDevice = (device) => /phone|tablet|mobile|平板|手机/i.test(device?.kind || '') && device.width <= MAX_MOBILE_VIEWPORT_WIDTH && device.height <= MAX_VIEWPORT_SIDE
  const currentViewport = (device) => ({ width: device.width, height: device.height, size: `${device.width}x${device.height}`, orientation: device.orientation })

  function setNotice(message, tone = '') {
    notice = message
    noticeTone = tone
    const node = wrapper.querySelector('.device-ui__notice')
    if (node) {
      node.textContent = notice
      node.dataset.tone = noticeTone
    }
  }

  function updateElementContextNodes() {
    const nodes = wrapper.querySelectorAll('[data-role="element-context"]')
    for (const node of nodes) updateElementContextForNode(node, { id: node.dataset.deviceId })
  }

  function deviceActionContext(device) {
    const selectedDevice = selectedElement?.deviceId === device.id ? device : null
    return {
      device: cloneDevice(device),
      viewport: currentViewport(device),
      selectedElement: selectedDevice ? {
        device: selectedDevice ? cloneDevice(selectedDevice) : null,
        viewport: selectedDevice ? currentViewport(selectedDevice) : null,
        element: selectedElement.element,
      } : null,
      source: 'device-ui',
    }
  }

  function recordDeviceSelection() {
    const callback = callbackFor(callbacks, CALLBACK_NAMES.devicesChange)
    if (!callback) {
      setNotice('仅本次预览生效，未保存设备组合。')
      return
    }
    const payload = {
      devices: devices.map(cloneDevice),
      selectedDeviceIds: devices.filter((device) => selectedIds.has(device.id)).map((device) => device.id),
    }
    Promise.resolve()
      .then(() => callback.call(callbacks, payload))
      .then(() => { if (!disposed) setNotice('设备组合已发送给宿主。', 'success') })
      .catch((error) => { if (!disposed) setNotice(`保存设备组合失败：${errorMessage(error)}`, 'error') })
  }

  function handleDeviceToggle(deviceId, checked) {
    const device = devices.find((item) => item.id === deviceId)
    if (!device || isDisabled()) return
    if (checked) {
      if (selectedIds.size >= MAX_DEVICES && !selectedIds.has(deviceId)) {
        setNotice(`最多可同时选择 ${MAX_DEVICES} 台设备。`, 'error')
        render({ focusKey: `toggle-${deviceId}` })
        return
      }
      selectedIds.add(deviceId)
      collapsedDeviceIds.delete(deviceId)
    } else {
      selectedIds.delete(deviceId)
      if (focusedDeviceId === deviceId) focusedDeviceId = ''
      if (selectedElement?.deviceId === deviceId) selectedElement = null
    }
    render({ focusKey: `toggle-${deviceId}` })
    recordDeviceSelection()
  }

  function handleElementSelection(device, selected) {
    if (disposed || isDisabled() || !selectedIds.has(device.id)) return
    selectedElement = { deviceId: device.id, element: selected }
    updateElementContextNodes()
    const callback = getDeviceCallback('selectElement')
    if (callback) {
      const selectionContext = {
        device: cloneDevice(device),
        viewport: currentViewport(device),
        source: 'device-ui',
      }
      Promise.resolve()
        .then(() => callback.call(callbacks, selected, selectionContext))
        .catch((error) => { if (!disposed) setNotice(`转交选中元素失败：${errorMessage(error)}`, 'error') })
    }
  }

  function setActionFeedback(deviceId, message, tone = '') {
    actionMessages.set(deviceId, { message, tone })
    const node = [...wrapper.querySelectorAll('[data-role="device-feedback"]')].find((item) => item.dataset.deviceId === deviceId)
    if (node) {
      node.textContent = message
      node.dataset.tone = tone
    }
  }

  async function runDeviceAction(kind, device) {
    const callback = getDeviceCallback(kind)
    if (!callback || pendingActions.has(device.id) || disposed) return
    if (kind === 'adapt' && !isMobileDevice(device)) {
      setActionFeedback(device.id, '适配操作仅用于手机或平板视口。', 'error')
      return
    }
    pendingActions.set(device.id, kind)
    setActionFeedback(device.id, kind === 'check' ? '正在检查此设备…' : '正在提交此设备适配…')
    const buttons = [...wrapper.querySelectorAll('[data-device-action]')].filter((node) => node.dataset.deviceId === device.id)
    for (const button of buttons) button.disabled = true
    try {
      const result = await callback.call(callbacks, cloneDevice(device), deviceActionContext(device))
      if (disposed) return
      if (isRecord(result) && Array.isArray(result.issues)) {
        const issueCount = result.issues.length
        setActionFeedback(device.id, `适配检查完成：发现 ${issueCount} 项${issueCount ? '；请查看宿主检查结果。' : '，当前无已报告问题。'}`, issueCount ? 'error' : 'success')
      } else if (kind === 'check' && isRecord(result) && typeof result.message === 'string') {
        setActionFeedback(device.id, result.message, result.status === 'error' ? 'error' : result.status === 'success' ? 'success' : '')
      } else if (result?.status === 'queued') {
        setActionFeedback(device.id, '适配请求已排队；尚未完成，后续仍按正常审批流程处理。', 'success')
      } else if (result?.status === 'cancelled') {
        setActionFeedback(device.id, '已取消，未向 AI 提交适配请求。')
      } else {
        setActionFeedback(device.id, kind === 'check' ? '该设备检查请求已返回；请查看质量检查结果。' : '适配操作已返回；请查看宿主提供的结果。', kind === 'check' ? 'success' : '')
      }
    } catch (error) {
      if (!disposed) setActionFeedback(device.id, `操作失败：${errorMessage(error)}`, 'error')
    } finally {
      pendingActions.delete(device.id)
      if (!disposed) {
        for (const button of [...wrapper.querySelectorAll('[data-device-action]')].filter((node) => node.dataset.deviceId === device.id)) {
          button.disabled = isDisabled() || !getDeviceCallback(button.dataset.actionKind) || (button.dataset.actionKind === 'adapt' && !isMobileDevice(device))
        }
      }
    }
  }

  function configurePreviewFrame(frame, stage, device) {
    if (!frame.title) frame.title = `${device.name}预览（${device.width} × ${device.height}）`
    frame.classList?.add('device-ui__injected-frame')
    frame.style.width = `${device.width}px`
    frame.style.height = `${device.height}px`
    frame.style.maxWidth = 'none'
    frame.style.maxHeight = 'none'
    frame.style.position = 'absolute'
    frame.style.left = '50%'
    frame.style.top = '50%'
    frame.style.transformOrigin = 'center center'
    const fitFrame = () => {
      if (disposed) return
      const rect = stage.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const scale = Math.min(rect.width / device.width, rect.height / device.height)
      frame.style.transform = `translate(-50%, -50%) scale(${Math.max(0.01, scale)})`
    }
    const ResizeObserverCtor = document.defaultView?.ResizeObserver || globalThis.ResizeObserver
    if (typeof ResizeObserverCtor === 'function') {
      const observer = new ResizeObserverCtor(fitFrame)
      observer.observe(stage)
      previewObservers.add(observer)
    } else {
      view?.addEventListener?.('resize', fitFrame)
      previewResizeHandlers.add(fitFrame)
    }
    fitFrame()
  }

  function configureStageFrames(stage, device) {
    for (const frame of stage.querySelectorAll('iframe')) {
      if (!frame.closest('.device-ui__safe-preview')) configurePreviewFrame(frame, stage, device)
    }
  }

  function appendPreviewResult(stage, result, device, placeholder, allowDetached = false) {
    if (!isDomNode(result) || disposed || (!allowDetached && !stage.isConnected)) return false
    placeholder?.remove()
    stage.appendChild(result)
    if (stage.isConnected) configureStageFrames(stage, device)
    return true
  }

  function renderPreview(device, pickButton) {
    const shellNode = element(document, 'div', 'device-ui__preview-shell')
    const stage = element(document, 'div', 'device-ui__preview-stage')
    stage.style.aspectRatio = `${device.width} / ${device.height}`
    stage.style.width = `min(100%, ${Math.min(830, Math.round(520 * device.width / device.height))}px)`
    stage.setAttribute('aria-label', `${device.name}预览，视口 ${device.width} × ${device.height}`)
    const placeholder = element(document, 'div', 'device-ui__preview-placeholder')
    placeholder.append(
      element(document, 'strong', '', typeof context.renderPreview === 'function' ? '正在加载预览…' : '暂无预览'),
      element(document, 'span', '', typeof context.renderPreview === 'function' ? '正在读取安全页面。' : '请先在项目中打开 HTML。'),
    )
    stage.appendChild(placeholder)
    shellNode.appendChild(stage)

    if (typeof context.renderPreview === 'function') {
      try {
        const result = context.renderPreview.call(context, cloneDevice(device), {
          container: stage,
          pickButton,
          viewport: currentViewport(device),
          selectedElement: selectedElement?.deviceId === device.id ? selectedElement.element : null,
          onSelectElement: (selected) => handleElementSelection(device, selected),
        })
        if (result && typeof result.then === 'function') {
          Promise.resolve(result)
            .then((node) => {
              if (node !== undefined && node !== null) appendPreviewResult(stage, node, device, placeholder)
              else if (stage.isConnected) configureStageFrames(stage, device)
              if (stage.childNodes.length > 1) placeholder.remove()
              else if (placeholder.isConnected) placeholder.querySelector('strong').textContent = '预览内容未返回'
            })
            .catch((error) => {
              if (disposed || !placeholder.isConnected) return
              placeholder.querySelector('strong').textContent = '预览加载失败'
              placeholder.querySelector('span').textContent = errorMessage(error)
              stage.dataset.status = 'error'
            })
        } else {
          if (result !== undefined && result !== null) appendPreviewResult(stage, result, device, placeholder, true)
          else if (stage.isConnected) configureStageFrames(stage, device)
          if (stage.childNodes.length > 1) placeholder.remove()
          else if (placeholder.parentNode === stage) {
            placeholder.querySelector('strong').textContent = '预览内容未返回'
            placeholder.querySelector('span').textContent = '请在项目中重新打开 HTML 后再试。'
          }
        }
      } catch (error) {
        placeholder.querySelector('strong').textContent = '预览加载失败'
        placeholder.querySelector('span').textContent = errorMessage(error)
        stage.dataset.status = 'error'
      }
    }
    return shellNode
  }

  function renderDeferredPreview(device) {
    const shellNode = element(document, 'div', 'device-ui__preview-shell')
    const stage = element(document, 'div', 'device-ui__preview-stage')
    stage.style.aspectRatio = `${device.width} / ${device.height}`
    stage.style.width = `min(100%, ${Math.min(830, Math.round(520 * device.width / device.height))}px)`
    stage.setAttribute('aria-label', `${device.name}预览尚未加载，展开设备卡片后再加载`)
    const placeholder = element(document, 'div', 'device-ui__preview-placeholder')
    placeholder.append(
      element(document, 'strong', '', '预览暂未加载'),
      element(document, 'span', '', '展开此设备卡片后再请求安全沙盒预览。'),
    )
    stage.appendChild(placeholder)
    shellNode.appendChild(stage)
    return shellNode
  }

  function updateOverlayControls(state) {
    overlayState = state
    for (const [id, { show, close, feedback }] of overlayControls) {
      const status = state.deviceId === id ? state.status : 'idle'
      show.disabled = isDisabled() || status === 'pending'
      show.textContent = status === 'shown' ? '刷新悬浮预览' : '悬浮预览'
      close.hidden = status !== 'pending' && status !== 'shown'
      close.textContent = status === 'pending' ? '取消' : '关闭悬浮窗'
      feedback.dataset.status = status
      feedback.dataset.tone = status === 'error' ? 'error' : ''
      feedback.textContent = status === 'idle' ? '' : state.message
    }
  }

  function appendOverlayControls(body, device) {
    if (!overlay || !context.getDeviceScreenId?.(device)) return
    const row = element(document, 'div', 'device-ui__card-actions')
    const show = element(document, 'button', 'device-ui__button device-ui__button--small')
    show.type = 'button'
    show.dataset.overlayPreview = device.id
    show.dataset.focusKey = `overlay-${device.id}`
    show.addEventListener('click', () => {
      if (disposed || !show.isConnected || show.disabled || isDisabled()) return
      const screenId = context.getDeviceScreenId(device)
      if (screenId) void overlay.show({ deviceId: device.id, screenId, width: device.width, height: device.height })
    })
    const close = element(document, 'button', 'device-ui__button device-ui__button--small device-ui__button--quiet')
    close.type = 'button'
    close.dataset.overlayClose = device.id
    close.addEventListener('click', () => {
      if (disposed || !close.isConnected || close.hidden || overlayState.deviceId !== device.id) return
      overlay.close()
      show.focus()
    })
    const feedback = element(document, 'p', 'device-ui__feedback')
    feedback.dataset.role = 'overlay-feedback'
    feedback.setAttribute('role', 'status')
    overlayControls.set(device.id, { show, close, feedback })
    row.append(show, close)
    body.append(row, feedback)
  }

  function appendPreviewOptions(body, device) {
    if (typeof context.getPreviewOptions !== 'function') return
    let screenId, options
    try {
      if (typeof context.getDeviceScreenId === 'function') screenId = context.getDeviceScreenId(device)
      else if (device.source === 'external') screenId = device.id
      else {
        const source = context.getCurrentPreviewSource?.() ?? context.currentPreviewSource
        screenId = source?.id || source?.screenId || snapshot.selectedScreenId || context.selectedScreenId
      }
      if (!screenId) return
      options = context.getPreviewOptions(screenId)
    } catch {
      body.appendChild(element(document, 'p', 'device-ui__intro', '暂时无法读取页面选项。'))
      return
    }
    if (!isRecord(options)) return
    const row = element(document, 'div', 'device-ui__preview-options')
    const feedback = element(document, 'p', 'device-ui__feedback')
    feedback.setAttribute('role', 'status')
    feedback.dataset.tone = 'error'

    function addPicker(items, key, label, callback) {
      if (!Array.isArray(items) || !items.length) return
      const isState = key === 'name'
      const picker = element(document, 'select', 'device-ui__picker')
      picker.setAttribute('aria-label', label)
      picker.dataset.focusKey = `preview-${key}-${device.id}`
      picker.disabled = isDisabled() || typeof callback !== 'function'
      if (!isState) {
        const prompt = element(document, 'option', '', label)
        prompt.value = ''
        prompt.disabled = true
        picker.appendChild(prompt)
      }
      const values = new Set()
      for (const item of items) {
        const value = item?.[key]
        if (typeof value !== 'string' || !value.trim() || values.has(value)) continue
        values.add(value)
        const title = safeLabel(item.label) || safeLabel(value)
        const option = element(document, 'option', '', isState ? `状态：${title}` : title)
        option.value = value
        picker.appendChild(option)
      }
      if (!values.size) return
      let current = isState ? (values.has(options.state) ? options.state : values.values().next().value) : ''
      picker.value = current
      picker.addEventListener('change', () => {
        const value = picker.value
        if (disposed || !picker.isConnected || picker.disabled || isDisabled() || !values.has(value) || value === current) return
        let accepted = false
        try { accepted = callback.call(context, screenId, value) === true } catch {}
        if (isState && accepted) current = value
        picker.value = current
        feedback.textContent = accepted ? '' : isState ? '无法切换页面状态，请重试。' : '无法跳转，请先在项目中打开目标页面。'
      })
      row.appendChild(picker)
    }

    addPicker(options.states, 'name', '切换页面状态', context.onSelectPreviewState)
    addPicker(options.links, 'url', '跳转到页面', context.onFollowPreviewLink)
    if (row.children.length) body.append(row, feedback)
    if (options.mockApplied === true) body.appendChild(element(document, 'p', 'device-ui__intro', '已应用模拟数据，仅在预览中生效。'))
  }

  function focusDevice(id) {
    if (disposed || isDisabled() || (id && !selectedIds.has(id))) return
    const device = devices.find((item) => item.id === id)
    if (device?.source === 'external' && typeof context.onSelectPreviewScreen === 'function') {
      let accepted = false
      try { accepted = context.onSelectPreviewScreen(id) !== false } catch {}
      if (!accepted) {
        setNotice('无法切换页面，请重试。', 'error')
        return
      }
      if (focusedDeviceId === id) return
    }
    focusedDeviceId = id
    if (id) collapsedDeviceIds.delete(id)
    render({ focusKey: 'device-picker' })
  }

  function renderDeviceCard(device, narrow) {
    const card = element(document, 'article', 'device-ui__card')
    const isCollapsed = narrow && collapsedDeviceIds.has(device.id) && focusedDeviceId !== device.id
    card.dataset.mobileCollapsed = isCollapsed ? 'true' : 'false'
    card.dataset.deviceId = device.id

    const head = element(document, 'header', 'device-ui__card-head')
    const heading = element(document, 'div', 'device-ui__card-heading')
    const titleRow = element(document, 'div', 'device-ui__card-title-row')
    const title = element(document, 'h3', 'device-ui__card-title', device.name)
    titleRow.append(title, element(document, 'span', 'device-ui__card-size', `${device.width} × ${device.height}${device.source === 'external' ? ` · ${device.orientation}` : ''}`))
    heading.append(titleRow)
    head.appendChild(heading)

    const actions = element(document, 'div', 'device-ui__card-actions')
    const deviceView = element(document, 'button', 'device-ui__button device-ui__button--quiet device-ui__button--small', '单看')
    deviceView.type = 'button'
    deviceView.setAttribute('aria-label', `仅查看此设备：${device.name}`)
    deviceView.dataset.focusKey = `focus-${device.id}`
    deviceView.setAttribute('aria-pressed', focusedDeviceId === device.id ? 'true' : 'false')
    deviceView.disabled = isDisabled()
    deviceView.addEventListener('click', () => { if (deviceView.isConnected) focusDevice(device.id) })
    if (!focusedDeviceId && selectedIds.size > 1) actions.appendChild(deviceView)

    const collapse = element(document, 'button', 'device-ui__button device-ui__button--quiet device-ui__button--small device-ui__mobile-toggle', isCollapsed ? '展开' : '收起')
    collapse.type = 'button'
    collapse.dataset.focusKey = `collapse-${device.id}`
    collapse.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true')
    collapse.setAttribute('aria-label', `${isCollapsed ? '展开' : '收起'}${device.name}预览`)
    collapse.addEventListener('click', () => {
      if (collapsedDeviceIds.has(device.id)) collapsedDeviceIds.delete(device.id)
      else collapsedDeviceIds.add(device.id)
      render({ focusKey: `collapse-${device.id}` })
    })
    if (narrow && !focusedDeviceId && selectedIds.size > 1) actions.appendChild(collapse)
    if (actions.children.length) head.appendChild(actions)
    card.appendChild(head)

    const body = element(document, 'div', 'device-ui__card-body')
    const buttonRow = element(document, 'div', 'device-ui__card-actions')
    const pickButton = element(document, 'button', 'device-ui__button device-ui__button--small', '点选改字')
    pickButton.type = 'button'
    pickButton.dataset.pickText = device.id
    pickButton.setAttribute('aria-pressed', 'false')
    pickButton.hidden = true
    if (!isCollapsed && !isDisabled() && typeof context.onDevicePreviewMessage === 'function') buttonRow.appendChild(pickButton)
    for (const [kind, label] of [['check', '质量检查'], ['adapt', '请助手适配']]) {
      const action = element(document, 'button', `device-ui__button device-ui__button--small${kind === 'check' ? ' device-ui__button--primary' : ''}`, label)
      action.type = 'button'
      action.dataset.deviceAction = kind
      action.dataset.actionKind = kind
      action.dataset.deviceId = device.id
      action.dataset.focusKey = `${kind}-${device.id}`
      const callback = getDeviceCallback(kind)
      action.disabled = isDisabled() || !callback || pendingActions.has(device.id) || (kind === 'adapt' && !isMobileDevice(device))
      if (kind === 'adapt' && !isMobileDevice(device)) action.title = '仅支持手机或平板视口'
      action.setAttribute('aria-label', `${label}：${device.name}，${device.width} × ${device.height}`)
      action.addEventListener('click', () => { void runDeviceAction(kind, device) })
      buttonRow.appendChild(action)
    }
    if (!isCollapsed) appendPreviewOptions(body, device)
    body.appendChild(isCollapsed ? renderDeferredPreview(device) : renderPreview(device, pickButton))

    const elementContext = element(document, 'p', 'device-ui__element-context')
    elementContext.dataset.role = 'element-context'
    elementContext.dataset.deviceId = device.id
    body.append(elementContext, buttonRow)
    updateElementContextForNode(elementContext, device)

    const feedback = element(document, 'p', 'device-ui__feedback')
    feedback.dataset.role = 'device-feedback'
    feedback.dataset.deviceId = device.id
    feedback.setAttribute('aria-live', 'polite')
    const recorded = actionMessages.get(device.id)
    if (recorded) {
      feedback.textContent = recorded.message
      feedback.dataset.tone = recorded.tone
    } else if (!getDeviceCallback('check') && !getDeviceCallback('adapt')) {
      feedback.textContent = isDisabled() ? '当前只读，不能检查或提交适配。' : '当前未连接检查和助手。'
    } else if (!getDeviceCallback('adapt')) {
      feedback.textContent = '适配需要连接助手会话。'
    } else if (!getDeviceCallback('check')) {
      feedback.textContent = '当前未连接质量检查。'
    }
    body.appendChild(feedback)
    if (!isCollapsed) appendOverlayControls(body, device)
    card.appendChild(body)
    return card
  }

  function updateElementContextForNode(node, device) {
    const chosen = selectedElement && selectedElement.deviceId === device.id ? selectedElement : null
    node.dataset.selected = chosen ? 'true' : 'false'
    node.replaceChildren()
    node.textContent = chosen ? `已选元素：${elementLabel(chosen.element)}` : '想改文字？先点“点选改字”，再点画面里的文字。'
  }

  function renderState() {
    const status = typeof snapshot.status === 'string' ? snapshot.status : 'ready'
    if (status !== 'loading' && status !== 'error') return null
    const state = element(document, 'section', 'device-ui__state')
    state.dataset.status = status
    state.setAttribute('role', status === 'error' ? 'alert' : 'status')
    state.setAttribute('aria-live', status === 'error' ? 'assertive' : 'polite')
    state.appendChild(element(document, 'strong', '', status === 'loading' ? '正在加载设备预览' : '设备预览暂不可用'))
    const message = status === 'loading'
      ? '设备与预览状态正在由宿主加载。'
      : safeLabel(snapshot.error, '宿主未提供可用的设备预览状态。')
    state.appendChild(element(document, 'span', '', message))
    if (status === 'error') {
      const retry = element(document, 'button', 'device-ui__button device-ui__button--primary', '重试')
      retry.type = 'button'
      retry.disabled = !callbackFor(callbacks, CALLBACK_NAMES.retry) || context.disabled === true
      retry.dataset.focusKey = 'retry'
      retry.addEventListener('click', () => runRetry())
      state.appendChild(retry)
    }
    return state
  }

  async function runRetry() {
    const callback = callbackFor(callbacks, CALLBACK_NAMES.retry)
    if (!callback || disposed || context.disabled === true) return
    setNotice('正在请求重新加载设备状态…')
    try {
      await callback.call(callbacks)
      if (!disposed) setNotice('重试请求已发送；当前状态由宿主回报。', 'success')
    } catch (error) {
      if (!disposed) setNotice(`重试失败：${errorMessage(error)}`, 'error')
    }
  }

  function buildDeviceOption(device, index) {
    const row = element(document, 'div', 'device-ui__device-option')
    const input = element(document, 'input')
    input.type = 'checkbox'
    input.id = `device-ui-choice-${index}`
    input.checked = selectedIds.has(device.id)
    input.disabled = isDisabled()
    input.dataset.focusKey = `toggle-${device.id}`
    input.setAttribute('aria-label', `选择${device.name}，${device.width} × ${device.height}`)
    input.addEventListener('change', () => handleDeviceToggle(device.id, input.checked))
    const copy = element(document, 'label', 'device-ui__device-copy')
    copy.htmlFor = input.id
    copy.append(element(document, 'strong', '', device.name), element(document, 'span', '', `${device.width} × ${device.height}px`))
    row.append(input, copy)
    if (device.source === 'custom') {
      const remove = element(document, 'button', 'device-ui__button device-ui__button--small device-ui__remove', '移除')
      remove.type = 'button'
      remove.disabled = isDisabled()
      remove.setAttribute('aria-label', `移除自定义设备 ${device.name}，${device.width} × ${device.height}`)
      remove.dataset.focusKey = `remove-${device.id}`
      remove.addEventListener('click', () => removeDevice(device.id))
      row.appendChild(remove)
    }
    return row
  }

  function addDevice(widthInput, heightInput) {
    if (isDisabled()) return
    const checked = validateMobileViewportDimensions(widthInput.value, heightInput.value)
    const errorNode = wrapper.querySelector('.device-ui__validation')
    if (!checked.valid) {
      validationMessage = checked.message
      if (errorNode) {
        errorNode.textContent = validationMessage
        errorNode.hidden = false
      }
      widthInput.setAttribute('aria-invalid', 'true')
      heightInput.setAttribute('aria-invalid', 'true')
      setNotice('尺寸输入未通过校验。', 'error')
      return
    }
    const existing = devices.find((device) => device.width === checked.width && device.height === checked.height)
    if (existing) {
      validationMessage = '该尺寸已在设备清单中。'
      if (errorNode) {
        errorNode.textContent = validationMessage
        errorNode.hidden = false
      }
      widthInput.setAttribute('aria-invalid', 'true')
      heightInput.setAttribute('aria-invalid', 'true')
      setNotice(`设备“${existing.name}”已包含该尺寸。`, 'error')
      return
    }
    if (devices.length >= MAX_DEVICES) {
      validationMessage = `设备清单最多支持 ${MAX_DEVICES} 台。`
      if (errorNode) {
        errorNode.textContent = validationMessage
        errorNode.hidden = false
      }
      setNotice(validationMessage, 'error')
      return
    }
    const device = normalizeDevice({ id: `custom-${checked.size}`, name: `自定${checked.kind} · ${checked.orientation}`, width: checked.width, height: checked.height, kind: checked.kind, source: 'custom' }, devices.length)
    if (!device) return
    devices = [...devices, device]
    selectedIds.add(device.id)
    if (focusedDeviceId) focusedDeviceId = device.id
    widthDraft = ''
    heightDraft = ''
    validationMessage = ''
    setNotice(`已添加 ${device.name}。`, 'success')
    render({ focusKey: `toggle-${device.id}` })
    recordDeviceSelection()
    const newInput = [...wrapper.querySelectorAll('[data-focus-key]')].find((node) => node.dataset.focusKey === `toggle-${device.id}`)
    newInput?.focus()
  }

  function removeDevice(deviceId) {
    const device = devices.find((item) => item.id === deviceId)
    if (!device || device.source !== 'custom' || isDisabled()) return
    devices = devices.filter((item) => item.id !== deviceId)
    selectedIds.delete(deviceId)
    collapsedDeviceIds.delete(deviceId)
    if (focusedDeviceId === deviceId) focusedDeviceId = ''
    if (selectedElement?.deviceId === deviceId) selectedElement = null
    setNotice(`已移除 ${device.name}。`, 'success')
    render({ focusKey: 'device-form-width' })
    recordDeviceSelection()
  }

  function setControls(expand) {
    controlsExpanded = expand
    userChangedControls = true
    const panel = wrapper.querySelector('.device-ui__panel')
    const toggle = wrapper.querySelector('[data-focus-key="toggle-controls"]')
    if (!panel || !toggle) return
    panel.hidden = !expand
    panel.parentNode.dataset.expanded = String(expand)
    toggle.textContent = expand ? '收起尺寸' : '选择尺寸'
    toggle.setAttribute('aria-expanded', String(expand))
    if (!expand) toggle.focus()
  }

  function exitFocus() {
    if (!focusedDeviceId || disposed) return false
    const previous = focusedDeviceId
    focusedDeviceId = ''
    render({ focusKey: `focus-${previous}` })
    return true
  }

  function clearFrameObservers() {
    for (const observer of previewObservers) observer.disconnect()
    previewObservers.clear()
    for (const handler of previewResizeHandlers) view?.removeEventListener?.('resize', handler)
    previewResizeHandlers.clear()
  }

  function render(options = {}) {
    if (disposed) return
    clearFrameObservers()
    const rememberedFocus = options.focusKey || document.activeElement?.dataset?.focusKey || ''
    const narrow = isNarrowViewport(root, document)
    wrapper.dataset.narrow = narrow ? 'true' : 'false'
    if (narrow && !mobileAccordionInitialized) {
      const firstVisible = focusedDeviceId || devices.find((device) => selectedIds.has(device.id))?.id
      for (const device of devices) if (selectedIds.has(device.id) && device.id !== firstVisible) collapsedDeviceIds.add(device.id)
      mobileAccordionInitialized = true
    }
    if (focusedDeviceId && !selectedIds.has(focusedDeviceId)) focusedDeviceId = ''

    if (selectedIds.size === 1) collapsedDeviceIds.delete([...selectedIds][0])
    overlayControls.clear()
    shell.replaceChildren()
    const header = element(document, 'header', 'device-ui__header')
    const selected = devices.filter((device) => selectedIds.has(device.id))
    const collapseControls = element(document, 'button', 'device-ui__button', controlsExpanded ? '收起尺寸' : '选择尺寸')
    collapseControls.type = 'button'
    collapseControls.setAttribute('aria-expanded', String(controlsExpanded))
    collapseControls.setAttribute('aria-controls', 'device-ui-sizes')
    collapseControls.dataset.focusKey = 'toggle-controls'
    collapseControls.addEventListener('click', () => setControls(!controlsExpanded))
    header.appendChild(collapseControls)
    if (selected.length > 1 || focusedDeviceId) {
      const picker = element(document, 'select', 'device-ui__picker')
      picker.setAttribute('aria-label', '切换设备预览')
      picker.dataset.focusKey = 'device-picker'
      const all = element(document, 'option', '', `对比已选 ${selected.length} 台设备`)
      all.value = ''
      picker.append(all)
      for (const device of selected) {
        const option = element(document, 'option', '', `${device.name} · ${device.width} × ${device.height}`)
        option.value = device.id
        picker.append(option)
      }
      picker.value = focusedDeviceId
      picker.disabled = isDisabled()
      picker.addEventListener('change', () => {
        if (picker.isConnected) focusDevice(picker.value)
        picker.value = focusedDeviceId
      })
      header.append(picker)
    } else {
      header.append(element(document, 'span', 'device-ui__summary', selected.length ? `已选 1 / ${devices.length} 台` : '未选择设备'))
    }
    if (focusedDeviceId) {
      const allDevices = element(document, 'button', 'device-ui__button device-ui__button--quiet', '看全部')
      allDevices.type = 'button'
      allDevices.dataset.focusKey = 'exit-device-focus'
      allDevices.addEventListener('click', exitFocus)
      header.appendChild(allDevices)
    }
    shell.appendChild(header)
    const description = [safeLabel(context.title), safeLabel(context.description)].filter(Boolean).join(' · ')
    if (description) shell.append(element(document, 'p', 'device-ui__intro', description))
    const toolbarActions = element(document, 'div', 'device-ui__toolbar-actions')
    const selectAll = element(document, 'button', 'device-ui__button device-ui__button--quiet device-ui__button--small', '全选')
    selectAll.type = 'button'
    selectAll.disabled = isDisabled() || selectedIds.size === devices.length || devices.length === 0
    selectAll.dataset.focusKey = 'select-all'
    selectAll.addEventListener('click', () => {
      selectedIds = new Set(devices.map((device) => device.id))
      render({ focusKey: 'select-all' })
      recordDeviceSelection()
    })
    const clearAll = element(document, 'button', 'device-ui__button device-ui__button--quiet device-ui__button--small', '清空选择')
    clearAll.type = 'button'
    clearAll.disabled = isDisabled() || selectedIds.size === 0
    clearAll.dataset.focusKey = 'clear-selection'
    clearAll.addEventListener('click', () => {
      selectedIds.clear()
      focusedDeviceId = ''
      selectedElement = null
      render({ focusKey: 'clear-selection' })
      recordDeviceSelection()
    })
    toolbarActions.append(selectAll, clearAll)

    const noticeNode = element(document, 'p', 'device-ui__notice', notice)
    noticeNode.dataset.tone = noticeTone
    noticeNode.setAttribute('role', noticeTone === 'error' ? 'alert' : 'status')
    noticeNode.setAttribute('aria-live', noticeTone === 'error' ? 'assertive' : 'polite')
    shell.appendChild(noticeNode)

    const layout = element(document, 'div', 'device-ui__layout')
    const controls = element(document, 'section', 'device-ui__panel')
    controls.id = 'device-ui-sizes'
    controls.hidden = !controlsExpanded
    layout.dataset.expanded = String(controlsExpanded)
    controls.setAttribute('aria-labelledby', 'device-ui-list-title')
    const controlsHead = element(document, 'header', 'device-ui__panel-head')
    const controlsTitle = element(document, 'div')
    const listTitle = element(document, 'h2', '', `已选 ${selected.length} / ${devices.length}`)
    listTitle.id = 'device-ui-list-title'
    controlsTitle.append(listTitle)
    controlsHead.append(controlsTitle, toolbarActions)
    const deviceList = element(document, 'div', 'device-ui__device-list')
    if (devices.length) devices.forEach((device, index) => deviceList.appendChild(buildDeviceOption(device, index)))
    else deviceList.appendChild(element(document, 'p', 'device-ui__empty-list', '当前没有可选设备。'))
    const controlsBody = element(document, 'div', 'device-ui__controls-body')
    controlsBody.appendChild(deviceList)
    const customForm = element(document, 'form', 'device-ui__device-form')
    customForm.noValidate = true
    customForm.appendChild(element(document, 'p', 'device-ui__form-title', '自定尺寸'))
    const dimensions = element(document, 'div', 'device-ui__dimension-row')
    const widthField = element(document, 'div', 'device-ui__field')
    const widthLabel = element(document, 'label', '', '宽度（px）')
    const widthInput = element(document, 'input', 'device-ui__input')
    widthInput.type = 'number'
    widthInput.inputMode = 'numeric'
    widthInput.min = String(MIN_VIEWPORT_SIDE)
    widthInput.max = String(MAX_MOBILE_VIEWPORT_WIDTH)
    widthInput.value = widthDraft
    widthLabel.htmlFor = widthInput.id = 'device-ui-width'
    widthInput.step = '1'
    widthInput.placeholder = '393'
    widthInput.setAttribute('aria-label', '设备视口宽度（像素）')
    widthInput.setAttribute('aria-describedby', 'device-ui-size-error device-ui-size-hint')
    widthInput.dataset.focusKey = 'device-form-width'
    widthInput.disabled = isDisabled() || devices.length >= MAX_DEVICES
    widthInput.addEventListener('input', () => {
      widthDraft = widthInput.value
      widthInput.setAttribute('aria-invalid', 'false')
      heightInput.setAttribute('aria-invalid', 'false')
      const error = wrapper.querySelector('.device-ui__validation')
      if (error) error.hidden = true
      validationMessage = ''
    })
    widthField.append(widthLabel, widthInput)
    const heightField = element(document, 'div', 'device-ui__field')
    const heightLabel = element(document, 'label', '', '高度（px）')
    const heightInput = element(document, 'input', 'device-ui__input')
    heightInput.type = 'number'
    heightInput.inputMode = 'numeric'
    heightInput.min = String(MIN_VIEWPORT_SIDE)
    heightInput.max = String(MAX_VIEWPORT_SIDE)
    heightInput.value = heightDraft
    heightLabel.htmlFor = heightInput.id = 'device-ui-height'
    heightInput.step = '1'
    heightInput.placeholder = '873'
    heightInput.setAttribute('aria-label', '设备视口高度（像素）')
    heightInput.setAttribute('aria-describedby', 'device-ui-size-error device-ui-size-hint')
    heightInput.dataset.focusKey = 'device-form-height'
    heightInput.disabled = isDisabled() || devices.length >= MAX_DEVICES
    heightInput.addEventListener('input', () => {
      heightDraft = heightInput.value
      widthInput.setAttribute('aria-invalid', 'false')
      heightInput.setAttribute('aria-invalid', 'false')
      const error = wrapper.querySelector('.device-ui__validation')
      if (error) error.hidden = true
      validationMessage = ''
    })
    heightField.append(heightLabel, heightInput)
    const add = element(document, 'button', 'device-ui__button device-ui__button--primary', '添加')
    add.type = 'submit'
    add.disabled = isDisabled() || devices.length >= MAX_DEVICES
    dimensions.append(widthField, heightField, add)
    customForm.appendChild(dimensions)
    const validation = element(document, 'p', 'device-ui__validation', validationMessage)
    validation.id = 'device-ui-size-error'
    validation.hidden = !validationMessage
    validation.setAttribute('role', 'alert')
    customForm.appendChild(validation)
    customForm.appendChild(element(document, 'p', 'device-ui__form-hint', devices.length >= MAX_DEVICES ? `已满 ${MAX_DEVICES} 个尺寸，移除自定设备后可添加。` : `宽 ${MIN_VIEWPORT_SIDE}–${MAX_MOBILE_VIEWPORT_WIDTH}，高 ${MIN_VIEWPORT_SIDE}–${MAX_VIEWPORT_SIDE} 像素。`))
    customForm.lastChild.id = 'device-ui-size-hint'
    customForm.addEventListener('submit', (event) => {
      event.preventDefault()
      addDevice(widthInput, heightInput)
    })
    controlsBody.appendChild(customForm)
    controls.append(controlsHead, controlsBody)

    const matrixSection = element(document, 'section', 'device-ui__matrix-section')
    matrixSection.setAttribute('aria-label', '设备预览矩阵')
    const state = renderState()
    if (state) matrixSection.appendChild(state)
    else {
      const matrix = element(document, 'div', 'device-ui__matrix')
      matrix.dataset.focus = focusedDeviceId ? 'true' : 'false'
      const visibleDevices = focusedDeviceId ? devices.filter((device) => device.id === focusedDeviceId) : selected
      if (!visibleDevices.length) {
        const empty = element(document, 'div', 'device-ui__matrix-empty')
        empty.append(element(document, 'strong', '', devices.length ? '尚未选择设备' : '设备清单为空'), element(document, 'span', '', devices.length ? '在“选择尺寸”中勾选要预览的设备。' : '在“选择尺寸”中添加自定尺寸。'))
        matrix.appendChild(empty)
      } else {
        for (const device of visibleDevices) matrix.appendChild(renderDeviceCard(device, narrow))
      }
      matrixSection.appendChild(matrix)
    }
    layout.append(controls, matrixSection)
    shell.appendChild(layout)
    for (const stage of shell.querySelectorAll('.device-ui__preview-stage')) {
      const card = stage.closest('.device-ui__card')
      const device = devices.find((item) => item.id === card?.dataset.deviceId)
      if (device) configureStageFrames(stage, device)
    }
    updateElementContextNodes()
    if (overlayState.deviceId && !selectedIds.has(overlayState.deviceId)) overlay.close()
    updateOverlayControls(overlayState)
    if (rememberedFocus) {
      const focusTarget = [...wrapper.querySelectorAll('[data-focus-key]')].find((node) => node.dataset.focusKey === rememberedFocus)
      focusTarget?.focus()
    }
  }

  render()
  const unsubscribeOverlay = overlay?.subscribe(updateOverlayControls)

  if (typeof context.subscribe === 'function') {
    try {
      const result = context.subscribe((next) => {
        if (!isRecord(next) || disposed) return
        const previousIds = selectedIds
        const screenChanged = next.selectedScreenId && next.selectedScreenId !== snapshot.selectedScreenId
        snapshot = next
        if (Array.isArray(next.devices)) {
          devices = normalizeDevices(next.devices)
          if (Array.isArray(next.selectedDeviceIds)) {
            selectedIds = new Set(next.selectedDeviceIds.filter((id) => typeof id === 'string' && devices.some((device) => device.id === id)))
          } else {
            selectedIds = new Set([...previousIds].filter((id) => devices.some((device) => device.id === id)))
          }
        } else if (Array.isArray(next.selectedDeviceIds)) {
          selectedIds = new Set(next.selectedDeviceIds.filter((id) => typeof id === 'string' && devices.some((device) => device.id === id)))
        }
        if (typeof next.focusedDeviceId === 'string') focusedDeviceId = selectedIds.has(next.focusedDeviceId) ? next.focusedDeviceId : ''
        if (screenChanged && devices.some((device) => device.id === next.selectedScreenId)) {
          focusedDeviceId = next.selectedScreenId
          selectedIds.add(focusedDeviceId)
          collapsedDeviceIds.delete(focusedDeviceId)
          selectedElement = null
        }
        render()
      })
      if (typeof result === 'function') unsubscribe = result
    } catch (error) {
      setNotice(`订阅设备状态失败：${errorMessage(error)}`, 'error')
    }
  }

  const media = typeof view?.matchMedia === 'function' ? view.matchMedia('(max-width: 640px)') : null
  const handleMediaChange = (event) => {
    if (disposed) return
    if (!userChangedControls) controlsExpanded = !event.matches || !selectedIds.size
    render()
  }
  if (media?.addEventListener) media.addEventListener('change', handleMediaChange)
  else if (media?.addListener) media.addListener(handleMediaChange)

  const unregisterBack = typeof context.registerSystemBackHandler === 'function' ? context.registerSystemBackHandler(() => {
    if (disposed) return false
    if (controlsExpanded && (userChangedControls || wrapper.dataset.narrow === 'true')) {
      setControls(false)
      return true
    }
    const picking = wrapper.querySelector('[data-pick-text][aria-pressed="true"]')
    if (picking) {
      picking.click()
      return true
    }
    return context.onPreviewBack?.() === true || exitFocus()
  }) : null

  return () => {
    if (disposed) return
    disposed = true
    unsubscribeOverlay?.()
    overlay?.close()
    if (typeof unregisterBack === 'function') unregisterBack()
    if (unsubscribe) {
      try { unsubscribe() } catch {}
    }
    if (media?.removeEventListener) media.removeEventListener('change', handleMediaChange)
    else if (media?.removeListener) media.removeListener(handleMediaChange)
    clearFrameObservers()
    wrapper.remove()
  }
}

export default mount
