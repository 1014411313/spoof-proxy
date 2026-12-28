const CHANNEL = 'aicode-design-studio'
const VERSION = 1
const MAX_VIEWPORT_DIMENSION = 8192
const MAX_VIEWPORT_PIXELS = 16_777_216
const MAX_ANNOTATIONS = 500
const MAX_POINTS = 5000
const MAX_TEXT_LENGTH = 2000
const HISTORY_LIMIT = 100
const STYLE_ID = 'annotation-ui-styles'

export const ANNOTATION_TOOLS = Object.freeze([
  Object.freeze({ id: 'pen', label: '画笔', shortcut: 'P' }),
  Object.freeze({ id: 'highlighter', label: '荧光笔', shortcut: 'H' }),
  Object.freeze({ id: 'arrow', label: '箭头', shortcut: 'A' }),
  Object.freeze({ id: 'rectangle', label: '矩形', shortcut: 'R' }),
  Object.freeze({ id: 'ellipse', label: '圆形', shortcut: 'O' }),
  Object.freeze({ id: 'text', label: '文字', shortcut: 'T' }),
  Object.freeze({ id: 'eraser', label: '橡皮', shortcut: 'E' }),
])

export const ANNOTATION_COLORS = Object.freeze([
  '#dc3545', '#f08c00', '#d4a400', '#16875d', '#1769aa', '#7048b8', '#1f2937', '#ffffff',
])

const TOOL_SET = new Set(ANNOTATION_TOOLS.map(({ id }) => id))
const COLOR_PATTERN = /^#[\da-f]{6}$/i
const POINTER_PHASES = new Set(['down', 'move', 'up', 'cancel'])

const CSS = `
.annotation-ui, .annotation-ui * { box-sizing: border-box; min-width: 0; }
.annotation-ui {
  --an-surface: var(--surface,#fff);
  --an-ink: var(--text,#17202a);
  --an-muted: var(--text-muted,#465566);
  --an-primary: var(--accent,#2458b8);
  --an-border: var(--line,#d6dde5);
  width: 100%; padding: var(--ds-pad,12px); color: var(--an-ink); background: var(--bg,#f4f6f8);
  font: var(--ds-body,13px)/1.5 var(--font,system-ui,sans-serif); overflow-wrap: anywhere;
}
.annotation-ui :is(button,input,textarea,select) { font: inherit; color: inherit; min-height: 44px; }
.annotation-ui [hidden] { display: none !important; }
.annotation-ui :focus-visible { outline: 2px solid var(--an-primary); outline-offset: 2px; }
.annotation-ui__shell { width: min(1100px,100%); margin: 0 auto; }
.annotation-ui__panel, .annotation-ui__toolbar, .annotation-ui__stage-card, .annotation-ui__controls { display: grid; grid-template-columns: minmax(0,1fr); gap: var(--ds-gap,8px); align-content: start; }
.annotation-ui__stage-heading { display: flex; align-items: center; gap: 8px; color: var(--an-muted); font-size: 12px; }
.annotation-ui__screen-picker { display: flex; flex: 1; align-items: center; gap: 7px; }
.annotation-ui__screen-picker span { flex: none; }
.annotation-ui__screen-select { flex: 1; width: 100%; padding: 6px 8px; border: 1px solid var(--an-border); border-radius: 8px; color: var(--an-ink); background: var(--an-surface); }
.annotation-ui__status-chip { max-width: 40%; font-variant-numeric: tabular-nums; }
.annotation-ui__status-chip[data-state="error"], .annotation-ui__feedback[data-state="error"] { color: var(--danger,#ae3047); }
.annotation-ui__tool-grid { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 5px; }
.annotation-ui button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; padding: 6px; border: 1px solid var(--an-border); border-radius: 8px; background: var(--an-surface); color: var(--an-ink); font-weight: 600; line-height: 1.35; cursor: pointer; }
.annotation-ui button[aria-pressed="true"], .annotation-ui button[aria-expanded="true"] { border-color: var(--an-primary); background: var(--accent-soft,#e6efff); color: var(--an-primary); box-shadow: inset 0 0 0 1px var(--an-primary); }
.annotation-ui button:disabled { opacity: .5; cursor: not-allowed; }
.annotation-ui button:not(:disabled):active { opacity: .75; }
.annotation-ui__shortcut { display: none; font-size: 11px; color: var(--an-muted); }
.annotation-ui__controls { padding: 6px 0; border-block: 1px solid var(--an-border); }
.annotation-ui__control-group, .annotation-ui__text-field, .annotation-ui__width-control { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.annotation-ui__control-label { font-size: 12px; color: var(--an-muted); }
.annotation-ui__swatches { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 5px; flex: 1; }
.annotation-ui__color-dot { display: block; width: 20px; height: 20px; border: 1px solid var(--line-strong,#717d8b); border-radius: 50%; background: var(--annotation-color); }
.annotation-ui__brush .annotation-ui__color-dot { width: 14px; height: 14px; flex: none; }
.annotation-ui__color-input { width: 44px; height: 44px; padding: 2px; border: 1px solid var(--an-border); border-radius: 8px; background: var(--an-surface); cursor: pointer; }
.annotation-ui__range, .annotation-ui__width-control { flex: 1; accent-color: var(--an-primary); }
.annotation-ui__width-value { min-width: 4ch; color: var(--an-muted); font-variant-numeric: tabular-nums; text-align: right; }
.annotation-ui__text-input { flex: 1; resize: vertical; padding: 10px 8px; border: 1px solid var(--line-strong,#717d8b); border-radius: 8px; background: var(--an-surface); }
.annotation-ui__text-input::placeholder { color: var(--an-muted); }
.annotation-ui__action-row { display: flex; align-items: stretch; flex-wrap: wrap; gap: 5px; }
.annotation-ui__action { flex: 1 1 auto; }
.annotation-ui .annotation-ui__action--primary { border-color: var(--an-primary); background: var(--an-primary); color: var(--on-accent,#fff); }
.annotation-ui .annotation-ui__action--danger { color: var(--danger,#ae3047); }
.annotation-ui__intro, .annotation-ui__feedback, .annotation-ui__draft-note { margin: 0; color: var(--an-muted); font-size: 12px; }
.annotation-ui__feedback[data-state="success"] { color: var(--success,#12663f); }
.annotation-ui__stage { position: relative; width: min(100%,var(--annotation-bound,100%)); margin: 0 auto; touch-action: none; user-select: none; outline: 1px solid var(--an-border); background-color: var(--an-surface); }
.annotation-ui__stage[data-empty="true"] { width: 100%; aspect-ratio: auto !important; touch-action: auto; outline: none; background: none; }
.annotation-ui__preview-image, .annotation-ui__canvas { position: absolute; inset: 0; display: block; width: 100%; height: 100%; pointer-events: none; }
.annotation-ui__preview-image { object-fit: fill; }
.annotation-ui__empty-layer { padding-block: 8px; color: var(--an-muted); }
.annotation-ui__empty-card strong { display: block; color: var(--an-ink); font-size: 14px; }
.annotation-ui__empty-card span { display: block; margin-top: 4px; font-size: 12px; }
.annotation-ui__stage-size { justify-self: center; color: var(--an-muted); font-size: 11px; }
@media (min-width: 610px) and (max-width: 819px) {
  .annotation-ui__tool-grid { grid-template-columns: repeat(8,minmax(0,1fr)); }
  .annotation-ui__swatches { grid-template-columns: repeat(8,minmax(0,1fr)); }
}
@media (min-width: 820px) {
  .annotation-ui__panel[data-ready="true"] { grid-template-columns: minmax(288px,34%) minmax(0,1fr); gap: 12px; }
  .annotation-ui__shortcut { display: inline; }
}
@media (max-width: 360px) {
  .annotation-ui { padding: 10px; }
  .annotation-ui button { padding-inline: 3px; }
}
@media (prefers-reduced-motion: no-preference) and (update: fast) {
  .annotation-ui__tool-button, .annotation-ui__action, .annotation-ui__color-button { transition: opacity 220ms ease; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .annotation-ui__tool-button, .annotation-ui__action, .annotation-ui__color-button { transition: none !important; animation: none !important; }
}
`

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value))
}

function safeColor(value, fallback = '#dc3545') {
  return typeof value === 'string' && COLOR_PATTERN.test(value) ? value.toLowerCase() : fallback
}

function safePreviewImage(value) {
  if (typeof value !== 'string' || value.length > 16_000_000) return ''
  if (/^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z\d+/]+=*$/i.test(value)) return value
  if (/^blob:[a-z\d.+-]+:\/\//i.test(value)) return value
  return ''
}

export function normalizeViewport(value) {
  if (!isRecord(value) || !finiteNumber(value.width) || !finiteNumber(value.height)) return null
  const width = Math.floor(value.width)
  const height = Math.floor(value.height)
  if (width < 1 || height < 1 || width > MAX_VIEWPORT_DIMENSION || height > MAX_VIEWPORT_DIMENSION || width * height > MAX_VIEWPORT_PIXELS) return null
  return { width, height }
}

function normalizeScreen(value) {
  if (!isRecord(value) || typeof value.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/u.test(value.id)) return null
  const viewport = normalizeViewport({ width: value.width, height: value.height })
  if (!viewport) return null
  const title = typeof value.title === 'string'
    ? value.title.replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ').trim().slice(0, 120)
    : ''
  return { id: value.id, title: title || value.id, ...viewport }
}

function normalizeScreenList(value) {
  if (!Array.isArray(value) || value.length > 100) return []
  const screens = value.map(normalizeScreen)
  if (screens.some((screen) => !screen) || new Set(screens.map((screen) => screen.id)).size !== screens.length) return []
  return screens
}

function normalizePoint(value, viewport) {
  if (!isRecord(value) || !finiteNumber(value.x) || !finiteNumber(value.y) || !viewport) return null
  return { x: clamp(value.x, 0, viewport.width), y: clamp(value.y, 0, viewport.height) }
}

function normalizeRect(value, viewport) {
  if (!isRecord(value) || !viewport || !finiteNumber(value.x) || !finiteNumber(value.y) || !finiteNumber(value.width) || !finiteNumber(value.height)) return null
  const left = clamp(value.x, 0, viewport.width)
  const top = clamp(value.y, 0, viewport.height)
  const right = clamp(value.x + value.width, 0, viewport.width)
  const bottom = clamp(value.y + value.height, 0, viewport.height)
  if (right <= left || bottom <= top) return null
  return { x: left, y: top, width: right - left, height: bottom - top }
}

function normalizeAnnotation(value, index, viewport) {
  if (!isRecord(value) || !TOOL_SET.has(value.type) || value.type === 'eraser') return null
  const rawPoints = Array.isArray(value.points) ? value.points.slice(0, MAX_POINTS) : []
  const points = rawPoints.map((point) => normalizePoint(point, viewport)).filter(Boolean)
  if (value.type === 'text') {
    const point = normalizePoint(value.point ?? points[0], viewport)
    const text = typeof value.text === 'string' ? value.text.slice(0, MAX_TEXT_LENGTH) : ''
    if (!point || !text.trim()) return null
    return {
      id: typeof value.id === 'string' && value.id.length <= 128 ? value.id : `annotation-${index + 1}`,
      type: 'text',
      color: safeColor(value.color),
      width: clamp(finiteNumber(value.width) ? value.width : 3, 1, 64),
      fontSize: clamp(finiteNumber(value.fontSize) ? value.fontSize : 16, 10, 96),
      point,
      text,
    }
  }
  if (points.length < 1) return null
  if (['arrow', 'rectangle', 'ellipse'].includes(value.type) && points.length < 2) return null
  if (['arrow', 'rectangle', 'ellipse'].includes(value.type)
    && Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) < 1) return null
  return {
    id: typeof value.id === 'string' && value.id.length <= 128 ? value.id : `annotation-${index + 1}`,
    type: value.type,
    color: safeColor(value.color),
    width: clamp(finiteNumber(value.width) ? value.width : 3, 1, 64),
    opacity: value.type === 'highlighter' ? 0.34 : 1,
    points,
  }
}

export function serializeAnnotations(annotations, viewport) {
  const size = normalizeViewport(viewport)
  if (!size) throw new TypeError('有效的 iframe viewport 坐标尺寸是序列化标注的必要条件。')
  const source = Array.isArray(annotations) ? annotations.slice(0, MAX_ANNOTATIONS) : []
  return {
    version: 1,
    coordinateSpace: 'iframe-viewport-css-pixels',
    viewport: size,
    annotations: source.map((item, index) => normalizeAnnotation(item, index, size)).filter(Boolean),
  }
}

function makeElement(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (text !== '') node.textContent = text
  return node
}

function makeButton(doc, label, className = '') {
  const button = makeElement(doc, 'button', className, label)
  button.type = 'button'
  return button
}

function messageEnvelope(value) {
  if (isRecord(value) && isRecord(value.data) && value.data.channel === CHANNEL) return value.data
  return value
}

function validEnvelope(value) {
  return isRecord(value) && value.channel === CHANNEL && value.version === VERSION && typeof value.type === 'string' && isRecord(value.payload)
}

function pointerPayload(payload, fallbackViewport) {
  const viewport = normalizeViewport(payload.viewport) || fallbackViewport
  const point = normalizePoint(payload.point, viewport)
  if (!viewport || !point || !POINTER_PHASES.has(payload.phase)) return null
  const pointerId = typeof payload.pointerId === 'string' || typeof payload.pointerId === 'number' ? String(payload.pointerId).slice(0, 64) : 'default'
  return { phase: payload.phase, point, viewport, pointerId }
}

function distanceToSegment(point, start, end) {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const lengthSquared = dx * dx + dy * dy
  if (!lengthSquared) return Math.hypot(point.x - start.x, point.y - start.y)
  const projection = clamp(((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared, 0, 1)
  return Math.hypot(point.x - (start.x + projection * dx), point.y - (start.y + projection * dy))
}

function annotationBounds(annotation, context) {
  if (annotation.type === 'text') {
    const fontSize = annotation.fontSize || 16
    context.font = `${fontSize}px ui-sans-serif, system-ui, sans-serif`
    const lines = annotation.text.split('\n')
    const width = Math.max(1, ...lines.map((line) => context.measureText(line).width))
    return { x: annotation.point.x, y: annotation.point.y - fontSize, width, height: fontSize * Math.max(1, lines.length) * 1.35 }
  }
  const xs = annotation.points.map((point) => point.x)
  const ys = annotation.points.map((point) => point.y)
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
}

function annotationHit(annotation, point, context, radius) {
  if (annotation.type === 'pen' || annotation.type === 'highlighter') {
    const points = annotation.points
    if (points.length === 1) return Math.hypot(point.x - points[0].x, point.y - points[0].y) <= radius + annotation.width
    for (let index = 1; index < points.length; index++) {
      if (distanceToSegment(point, points[index - 1], points[index]) <= radius + annotation.width / 2) return true
    }
    return false
  }
  const bounds = annotationBounds(annotation, context)
  const padding = radius + annotation.width
  return point.x >= bounds.x - padding && point.x <= bounds.x + bounds.width + padding
    && point.y >= bounds.y - padding && point.y <= bounds.y + bounds.height + padding
}

function drawArrow(context, start, end, width) {
  const angle = Math.atan2(end.y - start.y, end.x - start.x)
  const head = Math.max(9, width * 3.4)
  context.beginPath()
  context.moveTo(start.x, start.y)
  context.lineTo(end.x, end.y)
  context.moveTo(end.x - head * Math.cos(angle - Math.PI / 6), end.y - head * Math.sin(angle - Math.PI / 6))
  context.lineTo(end.x, end.y)
  context.lineTo(end.x - head * Math.cos(angle + Math.PI / 6), end.y - head * Math.sin(angle + Math.PI / 6))
  context.stroke()
}

function drawAnnotation(context, annotation) {
  context.save()
  context.strokeStyle = annotation.color
  context.fillStyle = annotation.color
  context.lineWidth = annotation.width
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.globalAlpha = annotation.opacity ?? 1
  if (annotation.type === 'pen' || annotation.type === 'highlighter') {
    const points = annotation.points
    if (points.length === 1) {
      context.beginPath()
      context.arc(points[0].x, points[0].y, Math.max(annotation.width / 2, 1), 0, Math.PI * 2)
      context.fill()
    } else if (points.length > 1) {
      context.beginPath()
      context.moveTo(points[0].x, points[0].y)
      for (let index = 1; index < points.length; index++) context.lineTo(points[index].x, points[index].y)
      context.stroke()
    }
  } else if (['arrow', 'rectangle', 'ellipse'].includes(annotation.type) && annotation.points.length >= 2) {
    const start = annotation.points[0]
    const end = annotation.points[annotation.points.length - 1]
    if (annotation.type === 'arrow') drawArrow(context, start, end, annotation.width)
    else {
      const x = Math.min(start.x, end.x)
      const y = Math.min(start.y, end.y)
      const width = Math.abs(end.x - start.x)
      const height = Math.abs(end.y - start.y)
      context.beginPath()
      if (annotation.type === 'rectangle') context.rect(x, y, width, height)
      else context.ellipse(x + width / 2, y + height / 2, Math.max(width / 2, 1), Math.max(height / 2, 1), 0, 0, Math.PI * 2)
      context.stroke()
    }
  } else if (annotation.type === 'text') {
    context.font = `${annotation.fontSize || 16}px ui-sans-serif, system-ui, sans-serif`
    context.textBaseline = 'alphabetic'
    const maxWidth = Math.max(80, 640 - annotation.point.x)
    const lines = annotation.text.split('\n')
    let y = annotation.point.y
    const lineHeight = (annotation.fontSize || 16) * 1.35
    for (const line of lines) {
      context.fillText(line, annotation.point.x, y, maxWidth)
      y += lineHeight
    }
  }
  context.restore()
}

function callbackEntry(context, names) {
  const callbacks = isRecord(context.callbacks) ? context.callbacks : {}
  for (const name of names) {
    if (typeof callbacks[name] === 'function') return { owner: callbacks, callback: callbacks[name] }
    if (typeof context[name] === 'function') return { owner: context, callback: context[name] }
  }
  return null
}

function addStyles(doc) {
  if (doc.getElementById(STYLE_ID)) return null
  const style = makeElement(doc, 'style')
  style.id = STYLE_ID
  style.textContent = CSS
  ;(doc.head || doc.documentElement).append(style)
  return style
}

export function mount(root, context = {}) {
  if (!root || typeof root.appendChild !== 'function') throw new TypeError('annotation-ui mount requires a DOM root')
  const doc = root.ownerDocument || globalThis.document
  if (!doc) throw new TypeError('annotation-ui requires a DOM document')
  const options = isRecord(context) ? context : {}
  addStyles(doc)

  const state = {
    viewport: normalizeViewport(options.viewport),
    previewImage: safePreviewImage(options.previewImage),
    screens: normalizeScreenList(options.screens),
    screenId: typeof options.screenId === 'string' ? options.screenId : '',
    statusMessage: typeof options.statusMessage === 'string' ? options.statusMessage.slice(0, 2000) : '',
    annotations: [],
    history: [],
    future: [],
    tool: 'pen',
    color: safeColor(options.color),
    width: clamp(finiteNumber(options.width) ? options.width : 4, 1, 24),
    draft: null,
    activePointer: null,
    lastSelection: null,
    status: options.status === 'loading' ? 'loading' : options.status === 'error' ? 'error' : options.viewport ? 'ready' : 'waiting',
    feedback: typeof options.draftUnavailableReason === 'string' ? options.draftUnavailableReason.slice(0, 2000) : '',
    feedbackState: 'idle',
    submitting: false,
    disposed: false,
    unsubscribe: null,
    canvasContext: null,
    selectedToolButton: null,
  }
  state.annotations = state.viewport ? serializeAnnotations(options.annotations || [], state.viewport).annotations : []

  const component = makeElement(doc, 'section', 'annotation-ui')
  component.setAttribute('aria-label', textValue(options.title) || '画布标注工具')
  component.tabIndex = 0
  const shell = makeElement(doc, 'div', 'annotation-ui__shell')
  const intro = makeElement(doc, 'p', 'annotation-ui__intro')
  const statusChip = makeElement(doc, 'span', 'annotation-ui__status-chip')
  statusChip.setAttribute('role', 'status')
  statusChip.setAttribute('aria-live', 'polite')
  const panel = makeElement(doc, 'div', 'annotation-ui__panel')
  const toolbar = makeElement(doc, 'section', 'annotation-ui__toolbar')
  toolbar.setAttribute('aria-label', '标注工具栏')
  const toolGrid = makeElement(doc, 'div', 'annotation-ui__tool-grid')
  const toolButtons = new Map()
  for (const tool of ANNOTATION_TOOLS) {
    const button = makeButton(doc, '', 'annotation-ui__tool-button')
    button.dataset.tool = tool.id
    button.setAttribute('aria-label', `${tool.label}工具，快捷键 ${tool.shortcut}`)
    button.setAttribute('aria-pressed', String(state.tool === tool.id))
    button.title = `${tool.label}（${tool.shortcut}）`
    button.append(makeElement(doc, 'span', 'annotation-ui__tool-name', tool.label), makeElement(doc, 'kbd', 'annotation-ui__shortcut', tool.shortcut))
    button.addEventListener('click', () => setTool(tool.id))
    toolButtons.set(tool.id, button)
    toolGrid.append(button)
  }
  const brush = makeButton(doc, '', 'annotation-ui__brush')
  const brushColor = makeElement(doc, 'span', 'annotation-ui__color-dot')
  brushColor.style.setProperty('--annotation-color', state.color)
  brush.append(brushColor, makeElement(doc, 'span', '', '调笔'))
  brush.setAttribute('aria-label', '调整画笔颜色和粗细')
  brush.setAttribute('aria-expanded', 'false')
  toolGrid.append(brush)
  const draftNote = makeElement(doc, 'p', 'annotation-ui__draft-note')

  const controls = makeElement(doc, 'div', 'annotation-ui__controls')
  controls.hidden = true
  function showBrush(open) {
    controls.hidden = !open
    brush.setAttribute('aria-expanded', String(open))
  }
  brush.addEventListener('click', () => showBrush(controls.hidden))
  const colorGroup = makeElement(doc, 'div', 'annotation-ui__control-group')
  colorGroup.append(makeElement(doc, 'span', 'annotation-ui__control-label', '颜色'))
  const swatches = makeElement(doc, 'div', 'annotation-ui__swatches')
  swatches.setAttribute('role', 'group')
  swatches.setAttribute('aria-label', '预设标注颜色')
  const colorButtons = new Map()
  for (const color of ANNOTATION_COLORS) {
    const button = makeButton(doc, '', 'annotation-ui__color-button')
    button.style.setProperty('--annotation-color', color)
    button.setAttribute('aria-label', `选择颜色 ${color}`)
    button.setAttribute('aria-pressed', String(state.color === color))
    button.append(makeElement(doc, 'span', 'annotation-ui__color-dot'))
    button.addEventListener('click', () => setColor(color))
    colorButtons.set(color, button)
    swatches.append(button)
  }
  colorGroup.append(swatches)
  const colorInput = makeElement(doc, 'input', 'annotation-ui__color-input')
  colorInput.type = 'color'
  colorInput.value = state.color
  colorInput.setAttribute('aria-label', '自定义标注颜色')
  colorInput.addEventListener('input', () => setColor(colorInput.value))
  colorGroup.append(colorInput)
  controls.append(colorGroup)

  const widthGroup = makeElement(doc, 'label', 'annotation-ui__control-group')
  widthGroup.append(makeElement(doc, 'span', 'annotation-ui__control-label', '粗细'))
  const widthControl = makeElement(doc, 'span', 'annotation-ui__width-control')
  const widthInput = makeElement(doc, 'input', 'annotation-ui__range')
  widthInput.type = 'range'
  widthInput.min = '1'
  widthInput.max = '24'
  widthInput.step = '1'
  widthInput.value = String(state.width)
  widthInput.setAttribute('aria-label', '标注粗细')
  const widthValue = makeElement(doc, 'output', 'annotation-ui__width-value', `${state.width}px`)
  widthInput.addEventListener('input', () => {
    state.width = Number(widthInput.value)
    widthValue.value = `${state.width}px`
    widthValue.textContent = `${state.width}px`
  })
  widthControl.append(widthInput, widthValue)
  widthGroup.append(widthControl)
  controls.append(widthGroup)

  const textField = makeElement(doc, 'div', 'annotation-ui__text-field')
  const textLabel = makeElement(doc, 'label', 'annotation-ui__control-label', '文字')
  textLabel.htmlFor = 'annotation-ui-text-input'
  textField.append(textLabel)
  const textInput = makeElement(doc, 'textarea', 'annotation-ui__text-input')
  textInput.id = 'annotation-ui-text-input'
  textInput.rows = 1
  textInput.maxLength = MAX_TEXT_LENGTH
  textInput.placeholder = '写下反馈，再点画面放置文字'
  textInput.setAttribute('aria-label', '要放置的标注文字')
  textField.append(textInput)
  textField.hidden = true

  const actionRow = makeElement(doc, 'div', 'annotation-ui__action-row')
  const backButton = makeButton(doc, '返回', 'annotation-ui__action')
  backButton.setAttribute('aria-label', '返回上一级页面')
  backButton.addEventListener('click', () => { void goBack() })
  const undoButton = makeButton(doc, '撤销', 'annotation-ui__action')
  undoButton.setAttribute('aria-label', '撤销上一条标注，快捷键 Ctrl 或 Command 加 Z')
  undoButton.addEventListener('click', undo)
  const redoButton = makeButton(doc, '重做', 'annotation-ui__action')
  redoButton.setAttribute('aria-label', '重做标注，快捷键 Ctrl 或 Command 加 Shift 加 Z')
  redoButton.addEventListener('click', redo)
  const selectionButton = makeButton(doc, '标注 iframe 选区', 'annotation-ui__action')
  selectionButton.disabled = true
  selectionButton.addEventListener('click', applySelection)
  const clearButton = makeButton(doc, '清空', 'annotation-ui__action annotation-ui__action--danger')
  clearButton.addEventListener('click', clearAnnotations)
  const addButton = makeButton(doc, '加入草稿', 'annotation-ui__action annotation-ui__action--primary')
  addButton.setAttribute('aria-label', '将结构化标注追加到当前会话草稿，尚未发送')
  addButton.addEventListener('click', () => { void addToConversation() })
  actionRow.append(backButton, undoButton, redoButton, clearButton, addButton)

  const stageCard = makeElement(doc, 'section', 'annotation-ui__stage-card')
  stageCard.setAttribute('aria-label', '标注画布')
  const stageHeading = makeElement(doc, 'div', 'annotation-ui__stage-heading')
  const screenPicker = makeElement(doc, 'label', 'annotation-ui__screen-picker')
  screenPicker.append(makeElement(doc, 'span', '', '画面'))
  const screenSelect = makeElement(doc, 'select', 'annotation-ui__screen-select')
  screenSelect.setAttribute('aria-label', '选择要标注的安全预览画面')
  screenPicker.append(screenSelect)
  const stageSize = makeElement(doc, 'span', 'annotation-ui__stage-size', '等待安全画面')
  stageHeading.append(screenPicker, statusChip)
  const stage = makeElement(doc, 'div', 'annotation-ui__stage')
  stage.tabIndex = 0
  stage.setAttribute('aria-label', '安全预览画面坐标系的标注叠加层')
  const previewImage = makeElement(doc, 'img', 'annotation-ui__preview-image')
  previewImage.alt = '安全预览画面 PNG 底图'
  previewImage.decoding = 'async'
  previewImage.hidden = !state.previewImage
  if (state.previewImage) previewImage.src = state.previewImage
  previewImage.addEventListener('error', () => {
    previewImage.hidden = true
    state.previewImage = ''
    state.viewport = null
    state.status = 'error'
    state.statusMessage = '安全预览 PNG 无法读取，请重新生成画面。'
    state.feedback = state.statusMessage
    state.feedbackState = 'error'
    displayStatus()
  })
  const canvas = makeElement(doc, 'canvas', 'annotation-ui__canvas')
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', '画布标注图层')
  const emptyLayer = makeElement(doc, 'div', 'annotation-ui__empty-layer')
  const emptyCard = makeElement(doc, 'div', 'annotation-ui__empty-card')
  const emptyTitle = makeElement(doc, 'strong', '', '等待预览画面')
  const emptyDescription = makeElement(doc, 'span')
  emptyCard.append(emptyTitle, emptyDescription)
  emptyLayer.append(emptyCard)
  stage.append(previewImage, canvas, emptyLayer)
  const goProject = makeButton(doc, '前往项目页', 'annotation-ui__action annotation-ui__action--primary')
  goProject.addEventListener('click', () => {
    if (!state.disposed && typeof options.navigate === 'function') options.navigate('project')
  })
  stageCard.append(stage, stageSize, goProject)
  if (state.screens.length) {
    for (const screen of state.screens) {
      const option = makeElement(doc, 'option', '', screen.title)
      option.value = screen.id
      screenSelect.append(option)
    }
    if (!state.screens.some((screen) => screen.id === state.screenId)) state.screenId = state.screens[0].id
  } else {
    const option = makeElement(doc, 'option', '', '无安全预览画面')
    option.value = ''
    screenSelect.append(option)
    screenSelect.disabled = true
  }

  const feedback = makeElement(doc, 'p', 'annotation-ui__feedback')
  feedback.setAttribute('role', 'status')
  feedback.setAttribute('aria-live', 'polite')
  toolbar.append(stageHeading, toolGrid, controls, textField, selectionButton, actionRow, intro, draftNote, feedback)
  panel.append(toolbar, stageCard)
  shell.append(panel)
  component.append(shell)
  root.appendChild(component)

  try { state.canvasContext = canvas.getContext('2d') } catch { state.canvasContext = null }

  function canEdit() {
    return options.disabled !== true && options.actionsDisabled !== true && state.status !== 'error' && state.status !== 'loading'
  }

  function updateStatus(message, kind = state.status) {
    statusChip.textContent = message
    statusChip.dataset.state = kind
    feedback.textContent = state.feedback
    feedback.hidden = !state.feedback || state.feedback === options.draftUnavailableReason || state.feedback === state.statusMessage
    feedback.dataset.state = state.feedbackState
  }

  function setViewport(value) {
    const next = normalizeViewport(value)
    if (!next) return false
    const previous = state.viewport
    if (previous && (previous.width !== next.width || previous.height !== next.height)) {
      const scaleX = next.width / previous.width
      const scaleY = next.height / previous.height
      const scaleList = (list) => list.map((snapshot) => snapshot.map((annotation) => scaleAnnotation(annotation, scaleX, scaleY)))
      state.annotations = state.annotations.map((annotation) => scaleAnnotation(annotation, scaleX, scaleY))
      state.history = scaleList(state.history)
      state.future = scaleList(state.future)
      if (state.draft) state.draft = scaleAnnotation(state.draft, scaleX, scaleY)
      if (state.lastSelection) state.lastSelection = {
        x: state.lastSelection.x * scaleX,
        y: state.lastSelection.y * scaleY,
        width: state.lastSelection.width * scaleX,
        height: state.lastSelection.height * scaleY,
      }
    }
    state.viewport = next
    if (previous && (previous.width !== next.width || previous.height !== next.height)) emitChange()
    return true
  }

  function displayStatus() {
    const count = state.annotations.length
    const viewportLabel = state.viewport ? `${state.viewport.width} × ${state.viewport.height}` : ''
    const hasPicker = state.screens.length > 0
    const viewportReady = Boolean(state.viewport && (!hasPicker || state.previewImage))
    const loading = state.status === 'loading'
    const failed = state.status === 'error'
    const editable = viewportReady && canEdit()
    const message = loading ? '加载中…' : failed ? state.statusMessage || state.feedback || '画面不可用' : viewportReady ? `${count} 条标注` : '等待画面'
    updateStatus(message, state.status)
    panel.dataset.ready = String(viewportReady)
    screenPicker.hidden = !hasPicker
    stageHeading.hidden = !hasPicker && !viewportReady
    statusChip.hidden = failed && !viewportReady
    stage.dataset.empty = String(!viewportReady)
    stage.tabIndex = editable ? 0 : -1
    stageSize.hidden = !viewportReady
    stageSize.textContent = viewportLabel
    canvas.hidden = !viewportReady
    goProject.hidden = viewportReady || loading || typeof options.navigate !== 'function'
    toolGrid.hidden = !viewportReady
    actionRow.hidden = !viewportReady && (typeof options.registerSystemBackHandler === 'function' || !callbackEntry(options, ['onBack', 'onReturn']))
    intro.hidden = !viewportReady
    intro.textContent = !editable ? '当前只读，不能修改标注。'
      : state.tool === 'text' ? '写好文字后点画面放置。加入草稿不会自动发送。'
      : state.tool === 'eraser' ? '在标注上拖动即可擦除。误删后可点撤销。'
      : `${toolLabel(state.tool)} · 在画面上拖动标记。加入草稿不会自动发送。`
    if (count && state.screens.length > 1) intro.textContent += ' 切换画面会清空当前标注。'
    textField.hidden = !viewportReady || state.tool !== 'text'
    if (!editable) showBrush(false)
    brush.disabled = !editable
    screenSelect.disabled = !hasPicker || !callbackEntry(options, ['onSelectScreen']) || state.status === 'loading'
    screenSelect.value = state.screenId
    emptyLayer.hidden = viewportReady
    emptyTitle.textContent = failed ? '无法打开预览画面' : loading ? '正在准备预览画面…' : '没有可标注的画面'
    emptyDescription.textContent = failed ? state.statusMessage || state.feedback || '请重新打开预览后重试。'
      : loading ? '画面准备好后，就可以直接在上面标注。' : '先到项目页打开一个页面，生成安全预览后再标注。'
    if (!viewportReady && failed) feedback.hidden = true
    selectionButton.hidden = !viewportReady || hasPicker || !state.lastSelection
    selectionButton.disabled = !canEdit() || !state.lastSelection
    backButton.disabled = !callbackEntry(options, ['onBack', 'onReturn']) || state.submitting
    backButton.hidden = typeof options.registerSystemBackHandler === 'function' || !callbackEntry(options, ['onBack', 'onReturn'])
    for (const button of [undoButton, redoButton, clearButton, addButton]) button.hidden = !viewportReady
    undoButton.disabled = !canEdit() || state.history.length === 0
    redoButton.disabled = !canEdit() || state.future.length === 0
    clearButton.disabled = !canEdit() || state.annotations.length === 0
    const callback = callbackEntry(options, ['onAddToConversation', 'onAddAnnotationToConversation', 'addAnnotationToConversation'])
    draftNote.hidden = !viewportReady || !!callback
    draftNote.textContent = options.draftUnavailableReason || '请从聊天页的有效会话打开，才能加入草稿。'
    addButton.disabled = !editable || !callback || !count || state.submitting
    addButton.textContent = state.submitting ? '正在加入…' : '加入草稿'
    addButton.setAttribute('aria-label', callback
      ? `将 ${count} 条结构化标注追加到当前会话草稿，尚未发送`
      : `加入草稿不可用：${options.draftUnavailableReason || '宿主尚未提供当前会话草稿能力'}`)
    for (const button of toolButtons.values()) button.disabled = !editable
    colorInput.disabled = !canEdit()
    widthInput.disabled = !canEdit()
    textInput.disabled = !canEdit()
    for (const button of colorButtons.values()) button.disabled = !canEdit()
    draw()
  }

  function resizeCanvas() {
    if (!state.viewport) return
    const ratio = Math.min(Number(doc.defaultView?.devicePixelRatio) || 1, 2, Math.sqrt(MAX_VIEWPORT_PIXELS / (state.viewport.width * state.viewport.height)))
    const pixelWidth = Math.max(1, Math.round(state.viewport.width * ratio))
    const pixelHeight = Math.max(1, Math.round(state.viewport.height * ratio))
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
    }
    stage.style.aspectRatio = `${state.viewport.width} / ${state.viewport.height}`
    stage.style.setProperty('--annotation-bound', `${76 * state.viewport.width / state.viewport.height}vh`)
    state.canvasContext = canvas.getContext('2d')
    state.canvasContext?.setTransform(canvas.width / state.viewport.width, 0, 0, canvas.height / state.viewport.height, 0, 0)
  }

  function draw() {
    if (!state.viewport || !state.canvasContext) return
    resizeCanvas()
    const ctx = state.canvasContext
    ctx.clearRect(0, 0, state.viewport.width, state.viewport.height)
    for (const annotation of state.annotations) drawAnnotation(ctx, annotation)
    if (state.draft) drawAnnotation(ctx, state.draft)
  }

  function emitChange() {
    const callback = callbackEntry(options, ['onAnnotationsChange', 'onChange'])
    if (!callback || !state.viewport) return
    try { callback.callback.call(callback.owner, serializeAnnotations(state.annotations, state.viewport)) } catch (error) {
      state.feedback = `标注变更回调失败：${errorText(error)}`
      state.feedbackState = 'error'
    }
  }

  function setTool(tool) {
    if (!TOOL_SET.has(tool) || !canEdit() || !state.viewport) return
    state.tool = tool
    state.draft = null
    state.activePointer = null
    for (const [id, button] of toolButtons) button.setAttribute('aria-pressed', String(id === tool))
    showBrush(false)
    state.feedback = ''
    state.feedbackState = 'idle'
    displayStatus()
  }

  function setColor(color) {
    state.color = safeColor(color, state.color)
    colorInput.value = state.color
    brushColor.style.setProperty('--annotation-color', state.color)
    for (const [value, button] of colorButtons) button.setAttribute('aria-pressed', String(value === state.color))
    state.feedback = `当前标注颜色 ${state.color}。`
    state.feedbackState = 'idle'
    displayStatus()
  }

  function rememberHistory() {
    state.history.push(state.annotations.map(cloneAnnotation))
    if (state.history.length > HISTORY_LIMIT) state.history.shift()
    state.future = []
  }

  function commitAnnotation(annotation) {
    if (!state.viewport) return false
    const normalized = normalizeAnnotation(annotation, state.annotations.length, state.viewport)
    if (!normalized || state.annotations.length >= MAX_ANNOTATIONS) return false
    rememberHistory()
    state.annotations.push(normalized)
    state.feedback = `已新增${toolLabel(normalized.type)}标注。`
    state.feedbackState = 'success'
    emitChange()
    displayStatus()
    return true
  }

  function undo() {
    if (!canEdit() || !state.history.length) return
    state.future.push(state.annotations.map(cloneAnnotation))
    state.annotations = state.history.pop()
    state.feedback = '已撤销上一条标注。'
    state.feedbackState = 'success'
    emitChange()
    displayStatus()
  }

  function redo() {
    if (!canEdit() || !state.future.length) return
    state.history.push(state.annotations.map(cloneAnnotation))
    state.annotations = state.future.pop()
    state.feedback = '已重做标注。'
    state.feedbackState = 'success'
    emitChange()
    displayStatus()
  }

  function clearAnnotations() {
    if (!canEdit() || state.annotations.length === 0) return
    rememberHistory()
    state.annotations = []
    state.feedback = '标注画布已清空；可撤销恢复。'
    state.feedbackState = 'success'
    emitChange()
    displayStatus()
  }

  function makeAnnotation(type, points, text = '') {
    const annotation = {
      id: createId(),
      type,
      color: state.color,
      width: state.width,
      points,
    }
    if (type === 'text') {
      annotation.point = points[0]
      annotation.text = text.slice(0, MAX_TEXT_LENGTH)
      annotation.fontSize = clamp(state.width * 4, 14, 48)
      delete annotation.points
    }
    if (type === 'highlighter') annotation.opacity = 0.34
    return annotation
  }

  function beginPointer(pointer) {
    if (!canEdit() || !state.viewport) return
    state.activePointer = pointer.pointerId
    if (state.tool === 'eraser') {
      state.feedbackState = 'idle'
      eraseAt(pointer.point)
      return
    }
    if (state.tool === 'text') {
      const text = textInput.value.trim()
      if (!text) {
        state.feedback = '请先输入文字，再选择要放置的位置。'
        state.feedbackState = 'error'
        displayStatus()
        return
      }
      commitAnnotation(makeAnnotation('text', [pointer.point], text))
      return
    }
    state.draft = makeAnnotation(state.tool, [pointer.point, pointer.point])
    if (state.tool === 'pen' || state.tool === 'highlighter') state.draft.points = [pointer.point]
    draw()
  }

  function movePointer(pointer) {
    if (!canEdit() || pointer.pointerId !== state.activePointer) return
    if (state.tool === 'text') return
    if (state.tool === 'eraser') {
      eraseAt(pointer.point)
      return
    }
    if (!state.draft) return
    if (state.tool === 'pen' || state.tool === 'highlighter') {
      const last = state.draft.points[state.draft.points.length - 1]
      if (Math.hypot(pointer.point.x - last.x, pointer.point.y - last.y) >= 1) state.draft.points.push(pointer.point)
      if (state.draft.points.length > MAX_POINTS) state.draft.points.shift()
    } else if (state.draft.points.length < 2) state.draft.points.push(pointer.point)
    else state.draft.points[1] = pointer.point
    draw()
  }

  function finishPointer(pointer, cancelled = false) {
    if (pointer.pointerId !== state.activePointer) return
    if (!cancelled && state.draft) commitAnnotation(state.draft)
    state.draft = null
    state.activePointer = null
    if (state.tool === 'eraser' && state.feedbackState === 'erasing') {
      state.feedbackState = 'success'
      emitChange()
      displayStatus()
    } else draw()
  }

  function eraseAt(point) {
    if (!state.canvasContext || !state.annotations.length) return
    const keep = []
    let removed = 0
    for (const annotation of state.annotations) {
      if (annotationHit(annotation, point, state.canvasContext, Math.max(8, state.width * 1.5))) removed++
      else keep.push(annotation)
    }
    if (!removed) return
    if (state.feedbackState !== 'erasing') rememberHistory()
    state.annotations = keep
    state.feedback = `橡皮擦除 ${removed} 条命中标注。`
    state.feedbackState = 'erasing'
    emitChange()
    displayStatus()
  }

  function applySelection() {
    if (!state.lastSelection || !state.viewport || !canEdit()) return
    const rect = state.lastSelection
    const points = [{ x: rect.x, y: rect.y }, { x: rect.x + rect.width, y: rect.y + rect.height }]
    const type = ['arrow', 'rectangle', 'ellipse'].includes(state.tool) ? state.tool : 'rectangle'
    commitAnnotation(makeAnnotation(type, points))
  }

  function acceptMessage(raw) {
    const message = messageEnvelope(raw)
    if (!validEnvelope(message) || state.disposed) return false
    const eventValidator = callbackEntry(options, ['validateIframeMessageEvent'])
    const annotationValidator = callbackEntry(options, ['validateAnnotationMessage'])
    const messageValidator = callbackEntry(options, ['isTrustedPreviewMessage'])
    if (!eventValidator && !annotationValidator && !messageValidator) return false
    try {
      const result = eventValidator
        ? eventValidator.callback.call(eventValidator.owner, raw)
        : annotationValidator
          ? annotationValidator.callback.call(annotationValidator.owner, message, raw)
          : messageValidator.callback.call(messageValidator.owner, message, raw)
      if (result !== true && !(isRecord(result) && result.ok === true)) return false
    } catch { return false }
    const { type, payload } = message
    if (type === 'preview:ready') {
      if (!setViewport(payload.viewport)) return false
      state.status = 'ready'
      state.feedback = ''
      state.feedbackState = 'success'
      displayStatus()
      return true
    }
    if (type === 'annotation:pointer') {
      const pointer = pointerPayload(payload, state.viewport)
      if (!pointer) return false
      setViewport(pointer.viewport)
      state.status = 'ready'
      if (pointer.phase === 'down') beginPointer(pointer)
      else if (pointer.phase === 'move') movePointer(pointer)
      else if (pointer.phase === 'up') {
        movePointer(pointer)
        finishPointer(pointer)
      } else finishPointer(pointer, true)
      return true
    }
    if (type === 'element:select' || type === 'region:select') {
      const selectionViewport = state.viewport || normalizeViewport(payload.viewport)
      const selection = normalizeRect(payload.rect, selectionViewport)
      if (!selection || !selectionViewport) return false
      if (!state.viewport) setViewport(selectionViewport)
      state.lastSelection = selection
      state.feedback = `已收到 iframe ${type === 'region:select' ? '区域' : '元素'}选区；可通过“标注 iframe 选区”加入画布。`
      state.feedbackState = 'success'
      displayStatus()
      return true
    }
    return false
  }

  async function goBack() {
    const entry = callbackEntry(options, ['onBack', 'onReturn'])
    if (!entry || state.submitting) return
    try {
      await entry.callback.call(entry.owner)
    } catch (error) {
      state.feedback = `返回失败：${errorText(error)}`
      state.feedbackState = 'error'
      displayStatus()
    }
  }

  async function addToConversation() {
    const entry = callbackEntry(options, ['onAddToConversation', 'onAddAnnotationToConversation', 'addAnnotationToConversation'])
    if (!entry || !canEdit() || state.submitting || !state.viewport || !state.annotations.length) return
    const payload = serializeAnnotations(state.annotations, state.viewport)
    state.submitting = true
    state.feedback = '正在将结构化标注追加到当前会话草稿…'
    state.feedbackState = 'idle'
    displayStatus()
    try {
      await entry.callback.call(entry.owner, payload)
      if (state.disposed) return
      state.feedback = `已将 ${payload.annotations.length} 条标注加入对话草稿，尚未发送。`
      state.feedbackState = 'success'
    } catch (error) {
      if (state.disposed) return
      state.feedback = `加入草稿失败：${errorText(error)}`
      state.feedbackState = 'error'
    } finally {
      state.submitting = false
      if (!state.disposed) displayStatus()
    }
  }

  function closeTransient() {
    if (state.disposed) return false
    if (state.draft || state.activePointer) {
      state.draft = null
      state.activePointer = null
      state.feedback = '已取消当前绘制。'
      state.feedbackState = 'idle'
      displayStatus()
      return true
    }
    if (!controls.hidden) {
      showBrush(false)
      brush.focus?.({ preventScroll: true })
      return true
    }
    return false
  }

  const unregisterBack = typeof options.registerSystemBackHandler === 'function' ? options.registerSystemBackHandler(closeTransient) : null

  function handleKeydown(event) {
    if (event.defaultPrevented || event.altKey) return
    const target = event.target
    const typing = target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
    const command = event.ctrlKey || event.metaKey
    if (command && !event.shiftKey && String(event.key).toLowerCase() === 'z' && !typing) {
      event.preventDefault()
      undo()
      return
    }
    if (command && ((event.shiftKey && String(event.key).toLowerCase() === 'z') || String(event.key).toLowerCase() === 'y') && !typing) {
      event.preventDefault()
      redo()
      return
    }
    if (event.key === 'Escape') {
      if (closeTransient()) event.stopPropagation?.()
      else if (!typing && !command && typeof options.registerSystemBackHandler !== 'function') void goBack()
      return
    }
    if (typing || command) return
    if (event.key === '[' || event.key === ']') {
      event.preventDefault()
      state.width = clamp(state.width + (event.key === ']' ? 1 : -1), 1, 24)
      widthInput.value = String(state.width)
      widthValue.value = `${state.width}px`
      widthValue.textContent = `${state.width}px`
      displayStatus()
      return
    }
    const tool = ANNOTATION_TOOLS.find((entry) => entry.shortcut.toLowerCase() === event.key.toLowerCase())
    if (tool) {
      event.preventDefault()
      setTool(tool.id)
      toolButtons.get(tool.id)?.focus()
    }
  }

  component.addEventListener('keydown', handleKeydown)
  screenSelect.addEventListener('change', () => {
    const screen = state.screens.find((item) => item.id === screenSelect.value)
    const entry = callbackEntry(options, ['onSelectScreen'])
    if (!screen || !entry || state.disposed) return
    state.screenId = screen.id
    state.status = 'loading'
    state.statusMessage = `正在生成「${screen.title}」的安全 PNG`
    state.previewImage = ''
    state.viewport = null
    state.annotations = []
    state.history = []
    state.future = []
    state.lastSelection = null
    state.draft = null
    state.activePointer = null
    previewImage.hidden = true
    previewImage.removeAttribute('src')
    state.feedback = ''
    state.feedbackState = 'idle'
    displayStatus()
    Promise.resolve().then(() => entry.callback.call(entry.owner, screen.id)).catch((error) => {
      if (state.disposed || state.screenId !== screen.id) return
      state.status = 'error'
      state.statusMessage = `安全 PNG 生成失败：${errorText(error)}`
      state.feedback = state.statusMessage
      state.feedbackState = 'error'
      displayStatus()
    })
  })
  const stagePoint = (clientX, clientY) => {
    if (!state.viewport || !finiteNumber(clientX) || !finiteNumber(clientY) || typeof stage.getBoundingClientRect !== 'function') return null
    const rect = stage.getBoundingClientRect()
    const borderX = stage.clientLeft || 0
    const borderY = stage.clientTop || 0
    const contentWidth = Math.max(0, rect.width - borderX * 2)
    const contentHeight = Math.max(0, rect.height - borderY * 2)
    if (!contentWidth || !contentHeight) return null
    return {
      x: clamp(((clientX - rect.left - borderX) / contentWidth) * state.viewport.width, 0, state.viewport.width),
      y: clamp(((clientY - rect.top - borderY) / contentHeight) * state.viewport.height, 0, state.viewport.height),
    }
  }
  stage.addEventListener('pointerdown', (event) => {
    if (!canEdit() || !state.viewport || (state.screens.length > 0 && !state.previewImage) || event.button !== 0 || event.isPrimary === false) return
    const point = stagePoint(event.clientX, event.clientY)
    if (!point) return
    event.preventDefault()
    stage.focus({ preventScroll: true })
    try { stage.setPointerCapture?.(event.pointerId) } catch {}
    beginPointer({ point, pointerId: String(event.pointerId) })
  })
  stage.addEventListener('pointermove', (event) => {
    if (String(event.pointerId) !== state.activePointer) return
    const point = stagePoint(event.clientX, event.clientY)
    if (!point) return
    event.preventDefault()
    movePointer({ point, pointerId: String(event.pointerId) })
  })
  stage.addEventListener('pointerup', (event) => {
    if (String(event.pointerId) !== state.activePointer) return
    const point = stagePoint(event.clientX, event.clientY)
    if (point) movePointer({ point, pointerId: String(event.pointerId) })
    finishPointer({ point, pointerId: String(event.pointerId) })
    try { stage.releasePointerCapture?.(event.pointerId) } catch {}
  })
  const cancelPointer = (event) => finishPointer({ pointerId: String(event.pointerId) }, true)
  stage.addEventListener('pointercancel', cancelPointer)
  stage.addEventListener('lostpointercapture', cancelPointer)
  state.resizeObserver = typeof doc.defaultView?.ResizeObserver === 'function'
    ? new doc.defaultView.ResizeObserver(() => draw())
    : null
  state.resizeObserver?.observe(stage)

  if (typeof options.subscribePreviewMessages === 'function') {
    state.status = 'loading'
    try {
      const result = options.subscribePreviewMessages(acceptMessage)
      if (typeof result === 'function') state.unsubscribe = result
      else if (result && typeof result.unsubscribe === 'function') state.unsubscribe = () => result.unsubscribe()
    } catch (error) {
      state.status = 'error'
      state.feedback = `无法订阅 iframe 消息：${errorText(error)}`
      state.feedbackState = 'error'
    }
  } else if (typeof options.subscribeMessages === 'function') {
    state.status = 'loading'
    try {
      const result = options.subscribeMessages(acceptMessage)
      if (typeof result === 'function') state.unsubscribe = result
      else if (result && typeof result.unsubscribe === 'function') state.unsubscribe = () => result.unsubscribe()
    } catch (error) {
      state.status = 'error'
      state.feedback = `无法订阅 iframe 消息：${errorText(error)}`
      state.feedbackState = 'error'
    }
  }

  displayStatus()

  const dispose = () => {
    if (state.disposed) return
    state.disposed = true
    try { state.unsubscribe?.() } catch {}
    try { unregisterBack?.() } catch {}
    state.resizeObserver?.disconnect()
    component.removeEventListener('keydown', handleKeydown)
    component.remove()
  }
  dispose.handleMessage = acceptMessage
  dispose.getAnnotations = () => state.viewport ? serializeAnnotations(state.annotations, state.viewport) : null
  dispose.setAnnotations = (value) => {
    if (!state.viewport || !canEdit()) return false
    rememberHistory()
    const source = Array.isArray(value) ? value : isRecord(value) && Array.isArray(value.annotations) ? value.annotations : []
    state.annotations = serializeAnnotations(source, state.viewport).annotations
    emitChange()
    displayStatus()
    return true
  }
  dispose.serialize = () => state.viewport ? serializeAnnotations(state.annotations, state.viewport) : null
  dispose.setStatus = (status, message = '') => {
    if (!['loading', 'ready', 'error'].includes(status)) return false
    state.status = status
    if (message) state.feedback = String(message).slice(0, 2000)
    state.feedbackState = status === 'error' ? 'error' : status === 'ready' ? 'success' : 'idle'
    displayStatus()
    return true
  }
  dispose.updatePreview = (value, viewport) => {
    if (viewport) setViewport(viewport)
    state.previewImage = safePreviewImage(value)
    previewImage.hidden = !state.previewImage
    if (state.previewImage) previewImage.src = state.previewImage
    else previewImage.removeAttribute('src')
    displayStatus()
    return Boolean(state.previewImage)
  }
  dispose.setScreens = (value, selectedId = '') => {
    if (state.disposed) return ''
    const screens = normalizeScreenList(value)
    state.screens = screens
    for (const child of [...screenSelect.children]) child.remove()
    if (!screens.length) {
      const option = makeElement(doc, 'option', '', '无安全预览画面')
      option.value = ''
      screenSelect.append(option)
      screenSelect.disabled = true
      state.screenId = ''
      state.previewImage = ''
      state.viewport = null
      state.status = 'ready'
      state.statusMessage = '没有可标注的安全画面'
      previewImage.hidden = true
      previewImage.removeAttribute('src')
      displayStatus()
      return ''
    }
    for (const screen of screens) {
      const option = makeElement(doc, 'option', '', screen.title)
      option.value = screen.id
      screenSelect.append(option)
    }
    state.screenId = screens.some((screen) => screen.id === selectedId) ? selectedId : screens[0].id
    screenSelect.value = state.screenId
    screenSelect.disabled = !callbackEntry(options, ['onSelectScreen']) || state.status === 'loading'
    state.statusMessage = `正在生成「${screens.find((screen) => screen.id === state.screenId).title}」的安全 PNG`
    displayStatus()
    return state.screenId
  }
  dispose.setScreenPreview = (screenId, image, viewport, title = '') => {
    if (state.disposed || typeof screenId !== 'string' || !state.screens.some((screen) => screen.id === screenId)) return false
    const nextImage = safePreviewImage(image)
    const nextViewport = normalizeViewport(viewport)
    if (!nextImage || !nextViewport) return false
    state.screenId = screenId
    state.previewImage = nextImage
    state.viewport = nextViewport
    state.annotations = []
    state.history = []
    state.future = []
    state.lastSelection = null
    state.draft = null
    state.activePointer = null
    state.status = 'ready'
    state.statusMessage = ''
    state.feedback = ''
    state.feedbackState = 'success'
    previewImage.src = nextImage
    previewImage.hidden = false
    displayStatus()
    return true
  }
  dispose.setScreenError = (screenId, message) => {
    if (state.disposed || state.screenId !== screenId) return false
    state.previewImage = ''
    state.viewport = null
    state.status = 'error'
    state.statusMessage = typeof message === 'string' ? message.slice(0, 2000) : '安全预览画面不可用。'
    state.feedback = state.statusMessage
    state.feedbackState = 'error'
    previewImage.hidden = true
    previewImage.removeAttribute('src')
    displayStatus()
    return true
  }
  return dispose
}

function cloneAnnotation(annotation) {
  return JSON.parse(JSON.stringify(annotation))
}

function scaleAnnotation(annotation, scaleX, scaleY) {
  const scaled = cloneAnnotation(annotation)
  const scalePoint = (point) => ({ x: point.x * scaleX, y: point.y * scaleY })
  if (Array.isArray(scaled.points)) scaled.points = scaled.points.map(scalePoint)
  if (scaled.point) scaled.point = scalePoint(scaled.point)
  const scale = Math.sqrt(scaleX * scaleY)
  if (finiteNumber(scaled.width)) scaled.width = clamp(scaled.width * scale, 1, 64)
  if (finiteNumber(scaled.fontSize)) scaled.fontSize = clamp(scaled.fontSize * scale, 10, 96)
  return scaled
}

function createId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID()
  return `annotation-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function toolLabel(type) {
  return ANNOTATION_TOOLS.find((entry) => entry.id === type)?.label || '文字'
}

function textValue(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function errorText(error) {
  return error instanceof Error ? error.message : typeof error === 'string' ? error : '未知错误'
}

export default mount