const MAX_ITEMS = 500
const MAX_COORD = 100000
const SCALE_MIN = 0.005
const SCALE_MAX = 3.5
const SAFE_ROUTE_SCHEME = /^(?:javascript|vbscript|data|file|blob):/i

const CSS = `
.prototype-links,
.prototype-links * {
  box-sizing: border-box;
}
.prototype-links {
  --pl-bg: var(--bg, #f3f5f8);
  --pl-surface: var(--surface, #fff);
  --pl-surface-strong: var(--surface-strong, #f5f7fa);
  --pl-surface-muted: var(--surface-muted, #f3f5f8);
  --pl-text: var(--text, #202b3a);
  --pl-muted: var(--text-muted, #596879);
  --pl-subtle: var(--text-subtle, #7a889f);
  --pl-border: var(--line, #d5dce5);
  --pl-border-strong: var(--line-strong, #bdcbe0);
  --pl-accent: var(--accent, #426bba);
  --pl-accent-strong: var(--accent-strong, #294d91);
  --pl-accent-soft: var(--accent-soft, #edf3ff);
  --pl-on-accent: var(--on-accent, #fff);
  --pl-focus: var(--focus, #2e65bf);
  --pl-success: var(--success, #16885a);
  --pl-success-soft: var(--success-soft, rgba(22, 136, 90, .1));
  --pl-warning: var(--warning, #a66a12);
  --pl-warning-soft: var(--warning-soft, rgba(164, 103, 18, .1));
  --pl-danger: var(--danger, #ba3d55);
  --pl-danger-soft: var(--danger-soft, rgba(186, 61, 85, .1));
  --pl-nav: var(--pl-warning);
  background: var(--pl-bg);
  color: var(--pl-text);
  font: 400 var(--ds-body, 13px)/1.45 var(--font, system-ui, sans-serif);
  overflow-wrap: anywhere;
  min-width: 0;
  width: 100%;
}
.prototype-links button {
  cursor: pointer;
  color: inherit;
  font: inherit;
}
.prototype-links button:active:not(:disabled) { opacity: .75; }
.prototype-links button:focus-visible,
.prototype-links [tabindex="0"]:focus-visible {
  outline: 3px solid var(--pl-focus);
  outline-offset: 2px;
}
.prototype-links button:disabled {
  cursor: not-allowed;
  opacity: .56;
}
.prototype-links [hidden] {
  display: none !important;
}
.prototype-links__shell {
  margin: 0 auto;
  max-width: 1500px;
  min-width: 0;
  padding: var(--ds-pad, 12px);
}
.prototype-links__head {
  align-items: flex-start;
  display: flex;
  gap: 12px;
  justify-content: space-between;
  margin: 0 0 10px;
  min-width: 0;
}
.prototype-links__heading {
  min-width: 0;
}
.prototype-links__title {
  font-size: 14px;
  font-weight: 720;
  letter-spacing: -.02em;
  line-height: 1.3;
  margin: 0;
}
.prototype-links__intro {
  color: var(--pl-muted);
  font-size: var(--ds-caption, 12px);
  margin: 3px 0 0;
}
.prototype-links__toolbar {
  align-items: center;
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: flex-end;
}
.prototype-links__tool {
  align-items: center;
  background: var(--pl-surface-strong);
  border: 1px solid var(--pl-border);
  border-radius: 9px;
  display: inline-flex;
  justify-content: center;
  min-height: var(--ds-control, 44px);
  min-width: 44px;
  padding: 7px;
}
.prototype-links__tool:hover:not(:disabled) {
  background: var(--pl-accent-soft);
  border-color: color-mix(in srgb, var(--pl-accent) 42%, var(--pl-border));
  color: var(--pl-accent-strong);
}
.prototype-links__zoom-value {
  color: var(--pl-muted);
  font-variant-numeric: tabular-nums;
  min-width: 38px;
  text-align: center;
}
.prototype-links__meta {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
  justify-content: space-between;
  margin-bottom: 8px;
  min-width: 0;
}
.prototype-links__status {
  color: var(--pl-muted);
  flex: 1 1 220px;
  min-width: 0;
  margin: 0;
  font-size: var(--ds-caption, 12px);
}
.prototype-links__legend {
  align-items: center;
  color: var(--pl-muted);
  display: flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  gap: 8px 13px;
}
.prototype-links__legend-item {
  align-items: center;
  display: inline-flex;
  gap: 6px;
}
.prototype-links__legend-arrow {
  border-top: 2px solid var(--pl-accent);
  display: inline-block;
  height: 0;
  position: relative;
  width: 20px;
}
.prototype-links__legend-arrow::after {
  border-bottom: 4px solid transparent;
  border-left: 5px solid var(--pl-accent);
  border-top: 4px solid transparent;
  content: "";
  position: absolute;
  right: -1px;
  top: -5px;
}
.prototype-links__legend-dash {
  border: 1px dashed var(--pl-nav);
  border-radius: 3px;
  display: inline-block;
  height: 12px;
  width: 20px;
}
.prototype-links__canvas {
  background-color: color-mix(in srgb, var(--pl-surface-muted) 76%, var(--pl-surface));
  background-image: radial-gradient(color-mix(in srgb, var(--pl-border) 86%, transparent) .75px, transparent .75px);
  background-position: 8px 8px;
  background-size: 18px 18px;
  border: 1px solid var(--pl-border);
  border-radius: var(--ds-corner, 10px);
  height: min(58vh, 660px);
  min-height: 250px;
  min-width: 0;
  overflow: hidden;
  position: relative;
  touch-action: none;
  user-select: none;
  width: 100%;
}
.prototype-links__canvas:focus-visible {
  outline: 3px solid var(--pl-focus);
  outline-offset: 2px;
}
.prototype-links__stage {
  left: 0;
  position: absolute;
  top: 0;
  transform-origin: 0 0;
  will-change: transform;
}
.prototype-links__stage.is-smooth {
  transition: transform 240ms cubic-bezier(.2,.75,.25,1);
}
.prototype-links__screen {
  background: var(--pl-surface);
  z-index: 2;
  border: 1px solid var(--pl-border-strong);
  border-radius: 12px;
  box-shadow: 0 8px 24px color-mix(in srgb, var(--pl-text) 10%, transparent);
  overflow: hidden;
  position: absolute;
}
.prototype-links__screen.is-focused {
  border: 2px solid var(--pl-accent);
  box-shadow: 0 0 0 4px var(--pl-accent-soft), 0 10px 25px color-mix(in srgb, var(--pl-text) 14%, transparent);
}
.prototype-links__screen-button {
  align-items: flex-start;
  appearance: none;
  background: transparent;
  border: 0;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  padding: 10px 12px;
  text-align: left;
  width: 100%;
}
.prototype-links__screen-button:hover {
  background: color-mix(in srgb, var(--pl-accent-soft) 48%, transparent);
}
.prototype-links__screen-top {
  align-items: center;
  display: flex;
  gap: 7px;
  justify-content: space-between;
  max-width: 100%;
  min-width: 0;
  width: 100%;
}
.prototype-links__screen-name {
  font-size: 13px;
  font-weight: 700;
  line-height: 1.35;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.prototype-links__screen-badge {
  background: var(--pl-accent-soft);
  border-radius: 999px;
  color: var(--pl-accent-strong);
  flex: 0 0 auto;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.2;
  padding: 3px 7px;
  white-space: nowrap;
}
.prototype-links__screen-detail {
  color: var(--pl-muted);
  display: block;
  font-size: 10px;
  margin-top: 3px;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.prototype-links__stage > svg {
  left: 0;
  overflow: visible;
  pointer-events: none;
  position: absolute;
  top: 0;
  z-index: 3;
}
.prototype-links__route {
  fill: none;
  pointer-events: none;
  stroke: var(--pl-accent);
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 2.5;
  vector-effect: non-scaling-stroke;
}
.prototype-links__route-hit {
  cursor: pointer;
  fill: none;
  pointer-events: stroke;
  stroke: transparent;
  stroke-width: 16;
  vector-effect: non-scaling-stroke;
}
.prototype-links__route-hit:focus-visible {
  outline: none;
  stroke: color-mix(in srgb, var(--pl-accent) 26%, transparent);
}
.prototype-links__nav-frame {
  fill: color-mix(in srgb, var(--pl-nav) 5%, transparent);
  pointer-events: none;
  stroke: var(--pl-nav);
  stroke-dasharray: 7 5;
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
}
.prototype-links__nav-label {
  fill: var(--pl-nav);
  font-size: 11px;
  font-weight: 700;
  paint-order: stroke;
  stroke: var(--pl-surface);
  stroke-width: 4px;
}
.prototype-links__canvas[data-state="empty"] {
  height: auto;
  min-height: 0;
  overflow: visible;
  background: var(--pl-surface-muted);
  touch-action: auto;
  user-select: text;
}
.prototype-links__empty { padding: 9px 10px; color: var(--pl-muted); font-size: var(--ds-caption, 12px); }
.prototype-links__error, .prototype-links__status[data-tone="error"] { color: var(--pl-danger); }
.prototype-links__safe-pages { margin-top: var(--ds-gap, 8px); min-width: 0; }
.prototype-links__safe-pages-title { color: var(--pl-text); font-size: 14px; margin: 0; }
.prototype-links__safe-pages-copy, .prototype-links__source { color: var(--pl-muted); font-size: var(--ds-caption, 12px); margin: 3px 0 0; }
.prototype-links__safe-page-list { list-style: none; margin: 6px 0 0; padding: 0; }
.prototype-links__safe-page {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px var(--ds-gap, 8px);
  padding: 6px 0;
  border-top: 1px solid var(--pl-border);
}
.prototype-links__safe-page-name { min-width: 0; font-weight: 650; }
.prototype-links__source { display: block; font-weight: 400; }
.prototype-links__safe-page .prototype-links__status { grid-column: 1 / -1; }
.prototype-links__safe-page .prototype-links__status:empty { display: none; }
.prototype-links__safe-page button, .prototype-links__next button {
  min-height: var(--ds-control, 44px);
  border-radius: 8px;
  border: 1px solid var(--pl-border-strong);
  background: var(--pl-surface);
  padding: 6px 9px;
}
.prototype-links__next { display: flex; gap: var(--ds-gap, 8px); flex-wrap: wrap; margin-top: var(--ds-gap, 8px); }
.prototype-links__next button { flex: 1 1 auto; }
.prototype-links .prototype-links__primary { background: var(--pl-accent); border-color: var(--pl-accent); color: var(--pl-on-accent); }
.prototype-links__sr-only {
  clip: rect(0, 0, 0, 0);
  clip-path: inset(50%);
  height: 1px;
  overflow: hidden;
  position: absolute;
  white-space: nowrap;
  width: 1px;
}
.prototype-links__canvas.is-panning {
  cursor: grabbing;
}
@media (max-width: 680px) {
  .prototype-links__head { align-items: stretch; flex-direction: column; gap: 9px; }
  .prototype-links__toolbar { justify-content: flex-start; }
  .prototype-links__toolbar { gap: 4px; }
  .prototype-links__meta { align-items: flex-start; }
  .prototype-links__legend { font-size: var(--ds-caption, 12px); }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .prototype-links__stage.is-smooth { transition: none; }
}
`

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function finite(value, min = -MAX_COORD, max = MAX_COORD) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function text(value, limit = 256) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : ''
}

function firstRecord(...values) {
  return values.find(isRecord) || null
}

function positiveSize(value) {
  if (!isRecord(value)) return null
  const width = value.width
  const height = value.height
  return finite(width, 1, MAX_COORD) && finite(height, 1, MAX_COORD) ? { width, height } : null
}

function rect(value) {
  if (!isRecord(value)) return null
  const x = value.x
  const y = value.y
  const width = value.width
  const height = value.height
  if (!finite(x) || !finite(y) || !finite(width, 1, MAX_COORD) || !finite(height, 1, MAX_COORD)) return null
  return { x, y, width, height }
}

function completeRect(value) {
  if (!isRecord(value)) return null
  const direct = rect(value)
  if (direct) return direct
  for (const candidate of [value.rect, value.bounds, value.frame, value.canvasRect, value.canvasBounds, value.positionAndSize, value.coordinates, value.boundingBox]) {
    const parsed = rect(candidate)
    if (parsed) return parsed
  }
  return null
}

function firstRect(...values) {
  for (const value of values) {
    const parsed = completeRect(value)
    if (parsed) return parsed
  }
  return null
}

function screenBounds(item) {
  if (!isRecord(item)) return null
  const supplied = completeRect(item.canvasBounds)
    || completeRect(item.canvasRect)
    || completeRect(item.bounds)
    || completeRect(item.frame)
    || completeRect(item.rect)
    || completeRect(item)
  if (supplied) return supplied
  const position = firstRecord(item.position, item.canvasPosition)
  const size = positiveSize(firstRecord(item.size, item.canvasSize))
  if (!position || !size || !finite(position.x) || !finite(position.y)) return null
  return { x: position.x, y: position.y, width: size.width, height: size.height }
}

function localViewportSize(item) {
  return positiveSize(firstRecord(item.viewport, item.viewportSize, item.contentSize, item.pageSize))
}

function arrayValues(value, isSingle = () => false) {
  if (Array.isArray(value)) return value.slice(0, MAX_ITEMS)
  if (!isRecord(value)) return []
  if (isSingle(value)) return [value]
  return Object.entries(value).slice(0, MAX_ITEMS).map(([key, item]) => isRecord(item) && !text(item.id || item.screenId) ? { ...item, id: key } : item)
}

function normalizeRoute(value) {
  const source = text(value, 2048)
  if (!source || SAFE_ROUTE_SCHEME.test(source) || source.startsWith('//')) return ''
  if (source.startsWith('#')) return source.replace(/\s/g, '')
  if (/^[a-z][a-z0-9+.-]*:/i.test(source)) {
    try {
      const parsed = new URL(source)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
      return `${parsed.origin}${parsed.pathname}${parsed.search}${parsed.hash}` || `${parsed.origin}/`
    } catch {
      return ''
    }
  }
  return source.replace(/\s/g, '')
}

function routeKeys(item) {
  const values = [item.route, item.path, item.href, item.url, item.file, item.slug, item.screenUrl]
  return values.map(normalizeRoute).filter(Boolean)
}

function readScreen(item, index) {
  if (!isRecord(item)) return null
  const bounds = screenBounds(item)
  const id = text(item.id || item.screenId || item.key || item.name || item.file || item.route, 180) || `screen-${index + 1}`
  if (!bounds) return { id, title: text(item.title || item.label || item.name || item.file || item.route, 180) || id, invalid: true }
  const title = text(item.title || item.label || item.name || item.file || item.route, 180) || `屏幕 ${index + 1}`
  const detail = text(item.route || item.path || item.file || item.href, 240)
  return {
    id,
    title,
    detail,
    bounds,
    viewport: localViewportSize(item),
    routeKeys: routeKeys(item),
    raw: item,
  }
}

function readLink(item, sourceId = '') {
  if (!isRecord(item)) return null
  const attributes = firstRecord(item.attributes, item.attrs) || {}
  const source = firstRecord(item.source, item.origin, item.from) || {}
  const target = firstRecord(item.target, item.destination, item.to) || {}
  const element = firstRecord(item.element) || {}
  const sourceScreenId = text(item.sourceScreenId || item.fromScreenId || item.screenId || item.pageId || source.screenId || source.id || (typeof item.source === 'string' ? item.source : '') || (typeof item.from === 'string' ? item.from : '') || sourceId, 180)
  const href = text(item.href || attributes.href || element.href, 2048)
  const dataHref = text(item.dataHref || item['data-href'] || item.data_href || attributes.dataHref || attributes['data-href'] || element.dataHref || element['data-href'], 2048)
  const destination = dataHref || href
  if (!destination) return null
  const sourceRect = completeRect(item.sourceRect)
    || completeRect(item.elementRect)
    || completeRect(item.rect)
    || completeRect(item.bounds)
    || completeRect(item.box)
    || completeRect(item.element)
    || completeRect(source.rect)
    || completeRect(item)
  const targetScreenId = text(item.targetScreenId || item.toScreenId || item.targetId || item.destinationScreenId || target.screenId || target.id, 180)
  const targetRoute = normalizeRoute(item.targetRoute || item.targetHref || target.route || target.href || target.path || (typeof item.target === 'string' ? item.target : '') || (typeof item.to === 'string' ? item.to : '') || destination)
  const navigationBounds = firstRect(item.globalNavigationBounds, item.navigationBounds, item.globalNavBounds, item.navigationRect)
  return {
    sourceScreenId,
    targetScreenId,
    targetRoute,
    href,
    dataHref,
    label: text(item.label || item.text || item.ariaLabel || item.title, 160),
    rect: sourceRect,
    canvasSpace: item.coordinateSpace === 'canvas' || item.space === 'canvas' || source.coordinateSpace === 'canvas',
    navigationBounds,
    navigationCanvasSpace: item.navigationCoordinateSpace === 'canvas' || item.navigationSpace === 'canvas',
    globalNavigation: item.globalNavigation === true || item.globalNav === true || item.isGlobalNavigation === true || item.scope === 'global-navigation' || item.role === 'global-navigation' || item.type === 'global-navigation' || item.kind === 'global-navigation',
    raw: item,
  }
}

function getReport(context) {
  const candidate = firstRecord(context.report, context.previewReport, context.sandboxReport, context.linkReport, context.preview, context.sandbox, context)
  return firstRecord(candidate && candidate.payload, candidate && candidate.data, candidate && candidate.detail, candidate)
}

function routeMatches(screen, candidate) {
  if (!candidate) return false
  const keys = new Set(screen.routeKeys)
  if (keys.has(candidate) || screen.id === candidate || screen.id === candidate.replace(/^#/, '')) return true
  try {
    const parsed = new URL(candidate, 'http://prototype-links.invalid')
    const path = `${parsed.pathname}${parsed.search}${parsed.hash}`
    return keys.has(path) || screen.id === path.replace(/^\//, '')
  } catch {
    return false
  }
}

function normalizePrototypeLinksContext(context = {}) {
  const input = isRecord(context) ? context : {}
  const report = getReport(input) || {}
  const screenSource = report.screens || report.pages || report.screenMetadata || report.screenLayouts || report.screenBounds || input.screens
  const sourceScreens = arrayValues(screenSource, (item) => Boolean(text(item.id || item.screenId || item.route || item.title || item.label) && (item.bounds || item.rect || item.frame || item.canvasBounds || item.x !== undefined || item.title || item.label)))
  const screens = sourceScreens.map(readScreen).filter(Boolean)
  const screenById = new Map(screens.filter((screen) => !screen.invalid).map((screen) => [screen.id, screen]))
  const sourceLinks = []
  const linkSource = report.links || report.linkMetadata || report.linksMetadata || report.linkRecords || report.anchors || input.links || input.linkMetadata
  for (const item of arrayValues(linkSource, (value) => Boolean(value.href || value.dataHref || value['data-href']))) sourceLinks.push(readLink(item))
  for (const item of sourceScreens) {
    if (!isRecord(item)) continue
    const owner = text(item.id || item.screenId || item.key || item.name || item.file || item.route, 180)
    for (const link of arrayValues(item.links || item.linkMetadata || item.anchors)) sourceLinks.push(readLink(link, owner))
  }

  const seen = new Set()
  const links = sourceLinks.filter(Boolean).filter((link) => {
    const key = [link.sourceScreenId, link.href, link.dataHref, link.rect && `${link.rect.x},${link.rect.y},${link.rect.width},${link.rect.height}`].join('|')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const navSource = report.globalNavigationBounds || report.globalNavigation || report.navigationBounds || report.globalNavBounds
  const navItems = arrayValues(navSource, (value) => Boolean(value.rect || value.bounds || value.frame || value.x !== undefined)).map((item) => {
    if (!isRecord(item)) return null
    const screenId = text(item.screenId || item.pageId || item.ownerScreenId, 180)
    const bounds = firstRect(item.rect, item.bounds, item.frame, item)
    const canvasSpace = item.coordinateSpace === 'canvas' || item.space === 'canvas'
    return { screenId, bounds, canvasSpace, label: text(item.label || item.title, 160) || '全局导航范围' }
  }).filter(Boolean)
  for (const item of sourceScreens) {
    if (!isRecord(item)) continue
    const screenId = text(item.id || item.screenId || item.key || item.name || item.file || item.route, 180)
    const nav = item.globalNavigation || item.globalNavigationBounds || item.navigationBounds || item.globalNavBounds
    for (const entry of arrayValues(nav, (value) => Boolean(value.rect || value.bounds || value.frame || value.x !== undefined))) {
      if (!isRecord(entry)) continue
      navItems.push({
        screenId: text(entry.screenId || screenId, 180),
        bounds: firstRect(entry.rect, entry.bounds, entry.frame, entry),
        canvasSpace: entry.coordinateSpace === 'canvas' || entry.space === 'canvas',
        label: text(entry.label || entry.title, 160) || '全局导航范围',
      })
    }
  }
  const linkNavigation = new Map()
  for (const link of links) {
    if (!link.globalNavigation || !link.sourceScreenId) continue
    const bounds = link.navigationBounds || link.rect
    if (!bounds) continue
    const canvasSpace = link.navigationBounds ? link.navigationCanvasSpace : link.canvasSpace
    const previous = linkNavigation.get(link.sourceScreenId)
    if (!previous) {
      linkNavigation.set(link.sourceScreenId, { bounds: { ...bounds }, canvasSpace })
      continue
    }
    if (previous.canvasSpace !== canvasSpace) continue
    const right = Math.max(previous.bounds.x + previous.bounds.width, bounds.x + bounds.width)
    const bottom = Math.max(previous.bounds.y + previous.bounds.height, bounds.y + bounds.height)
    previous.bounds.x = Math.min(previous.bounds.x, bounds.x)
    previous.bounds.y = Math.min(previous.bounds.y, bounds.y)
    previous.bounds.width = right - previous.bounds.x
    previous.bounds.height = bottom - previous.bounds.y
  }
  for (const [screenId, navigation] of linkNavigation) {
    if (navItems.some((item) => item.screenId === screenId)) continue
    navItems.push({ screenId, bounds: navigation.bounds, canvasSpace: navigation.canvasSpace, label: '全局导航范围' })
  }

  const skipped = []
  screens.filter((screen) => screen.invalid).forEach((screen) => skipped.push(`屏幕「${screen.title}」坐标不完整，已跳过`))
  const resolvedLinks = []
  for (const link of links) {
    const source = screenById.get(link.sourceScreenId)
    if (!source) {
      skipped.push(`链接「${link.dataHref || link.href}」缺少有效源屏坐标，已跳过`)
      continue
    }
    if (!link.rect) {
      skipped.push(`链接「${link.dataHref || link.href}」缺少完整元素坐标，已跳过`)
      continue
    }
    if (!link.canvasSpace && !source.viewport) {
      skipped.push(`链接「${link.dataHref || link.href}」缺少页面视口坐标，已跳过`)
      continue
    }
    let target = link.targetScreenId ? screenById.get(link.targetScreenId) : null
    if (!target && link.targetScreenId) target = screens.find((screen) => !screen.invalid && routeMatches(screen, link.targetScreenId)) || null
    if (!target && link.targetRoute) {
      target = screens.find((screen) => !screen.invalid && routeMatches(screen, link.targetRoute)) || null
    }
    if (!target) {
      skipped.push(`链接「${link.dataHref || link.href}」未匹配到报告中的目标屏，已跳过`)
      continue
    }
    resolvedLinks.push({ ...link, source, target })
  }
  const navRects = []
  for (const nav of navItems) {
    const owner = screenById.get(nav.screenId)
    if (!nav.bounds || (!nav.canvasSpace && (!owner || !owner.viewport))) {
      skipped.push('全局导航框坐标不完整或没有所属屏幕/页面视口，已跳过')
      continue
    }
    navRects.push({ ...nav, owner })
  }
  const status = report.status === 'loading' || input.status === 'loading' || report.loading === true || input.loading === true
    ? 'loading'
    : report.status === 'error' || input.status === 'error' || Boolean(report.error || input.error)
      ? 'error'
      : 'success'
  const error = text(report.error || report.message || input.error, 500)
  return { status, error, screens: screens.filter((screen) => !screen.invalid), links: resolvedLinks, navRects, skipped }
}

function createElement(doc, tag, className, value) {
  const element = doc.createElement(tag)
  if (className) element.className = className
  if (value !== undefined) element.textContent = String(value)
  return element
}

function createSvgElement(doc, tag, className) {
  const element = doc.createElementNS('http://www.w3.org/2000/svg', tag)
  if (className) element.setAttribute('class', className)
  return element
}

function safeCallback(context, names) {
  if (context.disabled === true || context.actionsDisabled === true) return null
  const callbackSources = [context, isRecord(context.callbacks) ? context.callbacks : null, isRecord(context.actions) ? context.actions : null]
  for (const source of callbackSources) {
    if (!source) continue
    for (const name of names) if (typeof source[name] === 'function') return source[name].bind(source)
  }
  return null
}

function mapLocalPoint(point, screen) {
  return {
    x: screen.bounds.x + point.x / screen.viewport.width * screen.bounds.width,
    y: screen.bounds.y + point.y / screen.viewport.height * screen.bounds.height,
  }
}

function mapLocalRect(value, screen) {
  const topLeft = mapLocalPoint({ x: value.x, y: value.y }, screen)
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: value.width / screen.viewport.width * screen.bounds.width,
    height: value.height / screen.viewport.height * screen.bounds.height,
  }
}

function routePoints(sourceRect, source, target, canvasSpace = false) {
  const fromRect = canvasSpace ? sourceRect : mapLocalRect(sourceRect, source)
  const sourceCenter = { x: fromRect.x + fromRect.width / 2, y: fromRect.y + fromRect.height / 2 }
  const sourceScreen = source.bounds
  const sourceCenterScreen = { x: sourceScreen.x + sourceScreen.width / 2, y: sourceScreen.y + sourceScreen.height / 2 }
  const targetCenter = { x: target.bounds.x + target.bounds.width / 2, y: target.bounds.y + target.bounds.height / 2 }
  const horizontal = Math.abs(targetCenter.x - sourceCenterScreen.x) >= Math.abs(targetCenter.y - sourceCenterScreen.y)
  let start
  let end
  let mid
  if (horizontal) {
    const rightward = targetCenter.x >= sourceCenterScreen.x
    start = { x: rightward ? fromRect.x + fromRect.width : fromRect.x, y: sourceCenter.y }
    end = { x: rightward ? target.bounds.x : target.bounds.x + target.bounds.width, y: targetCenter.y }
    mid = (start.x + end.x) / 2
    return [start, { x: mid, y: start.y }, { x: mid, y: end.y }, end]
  }
  const downward = targetCenter.y >= sourceCenterScreen.y
  start = { x: sourceCenter.x, y: downward ? fromRect.y + fromRect.height : fromRect.y }
  end = { x: targetCenter.x, y: downward ? target.bounds.y : target.bounds.y + target.bounds.height }
  mid = (start.y + end.y) / 2
  return [start, { x: start.x, y: mid }, { x: end.x, y: mid }, end]
}

function pointsToPath(points, offsetX, offsetY) {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${(point.x - offsetX).toFixed(2)} ${(point.y - offsetY).toFixed(2)}`).join(' ')
}

function navBounds(nav) {
  if (nav.canvasSpace) return nav.bounds
  return mapLocalRect(nav.bounds, nav.owner)
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function makePayloadScreen(screen) {
  return { id: screen.id, title: screen.title, route: screen.detail, bounds: { ...screen.bounds } }
}

export function mount(root, context = {}) {
  if (!root || !root.ownerDocument || typeof root.append !== 'function') return () => {}
  const doc = root.ownerDocument
  const view = doc.defaultView || globalThis
  const input = isRecord(context) ? context : {}
  const model = normalizePrototypeLinksContext(input)
  const canDraw = model.status === 'success' && !input.prototypePreviewError && model.screens.length > 0
  const safePages = Array.isArray(input.safePageLinks)
    ? input.safePageLinks.slice(0, MAX_ITEMS).filter((page) => isRecord(page) && typeof page.filename === 'string' && page.filename.trim())
    : []
  const screens = Array.isArray(input.prototypeScreens) ? input.prototypeScreens : []
  const openSafePage = input.canOpenCurrentPage === false ? null : safeCallback(input, ['onOpenSafePage'])
  const navigate = safeCallback(input, ['navigate'])
  const needsProject = !canDraw && (!screens.length && !safePages.length || input.canOpenCurrentPage === false)
  const onFocusScreen = safeCallback(input, ['onFocusScreen', 'focusScreen'])
  const onNavigate = safeCallback(input, ['onNavigate', 'onLinkActivate', 'onRouteSelect'])
  const disabled = input.disabled === true || input.actionsDisabled === true
  const host = createElement(doc, 'div', 'prototype-links')
  const style = createElement(doc, 'style')
  style.dataset.prototypeLinks = 'true'
  style.textContent = CSS
  const shell = createElement(doc, 'section', 'prototype-links__shell')
  shell.setAttribute('aria-label', '多屏原型链接画布')
  const header = createElement(doc, 'header', 'prototype-links__head')
  const heading = createElement(doc, 'div', 'prototype-links__heading')
  heading.append(createElement(doc, 'h2', 'prototype-links__title', text(input.title, 180) || (canDraw ? '跳转关系' : '同目录页面')))
  if (canDraw) heading.append(createElement(doc, 'p', 'prototype-links__intro', '点屏幕或连线定位，双指缩放。'))
  header.append(heading)
  const toolbar = createElement(doc, 'div', 'prototype-links__toolbar')
  toolbar.setAttribute('role', 'toolbar')
  toolbar.setAttribute('aria-label', '画布缩放与定位')
  const zoomOut = createElement(doc, 'button', 'prototype-links__tool', '−')
  zoomOut.type = 'button'
  zoomOut.setAttribute('aria-label', '缩小画布')
  zoomOut.dataset.plAction = 'zoom-out'
  const zoomValue = createElement(doc, 'output', 'prototype-links__zoom-value', '100%')
  zoomValue.setAttribute('aria-live', 'polite')
  zoomValue.setAttribute('aria-label', '当前缩放比例')
  const zoomIn = createElement(doc, 'button', 'prototype-links__tool', '+')
  zoomIn.type = 'button'
  zoomIn.setAttribute('aria-label', '放大画布')
  zoomIn.dataset.plAction = 'zoom-in'
  const fitButton = createElement(doc, 'button', 'prototype-links__tool', '适应画布')
  fitButton.type = 'button'
  fitButton.dataset.plAction = 'fit'
  const resetButton = createElement(doc, 'button', 'prototype-links__tool', '重置')
  resetButton.type = 'button'
  resetButton.dataset.plAction = 'reset'
  toolbar.append(zoomOut, zoomValue, zoomIn, fitButton, resetButton)
  if (canDraw) header.append(toolbar)
  shell.append(header)

  const meta = createElement(doc, 'div', 'prototype-links__meta')
  const statusText = createElement(doc, 'div', 'prototype-links__status')
  statusText.setAttribute('role', 'status')
  statusText.setAttribute('aria-live', 'polite')
  const legend = createElement(doc, 'div', 'prototype-links__legend')
  legend.setAttribute('aria-label', '图例')
  const routeLegend = createElement(doc, 'span', 'prototype-links__legend-item')
  routeLegend.append(createElement(doc, 'i', 'prototype-links__legend-arrow'), createElement(doc, 'span', '', '已验证跳转'))
  const navLegend = createElement(doc, 'span', 'prototype-links__legend-item')
  navLegend.append(createElement(doc, 'i', 'prototype-links__legend-dash'), createElement(doc, 'span', '', '全局导航范围'))
  legend.append(routeLegend, navLegend)
  meta.append(statusText, legend)
  if (canDraw) shell.append(meta)

  const canvas = createElement(doc, 'div', 'prototype-links__canvas')
  canvas.setAttribute('role', 'region')
  canvas.setAttribute('aria-label', '多屏路由画布；在触控设备上拖动平移或双指缩放，可使用画布工具按钮调整视图')
  canvas.tabIndex = 0
  const stage = createElement(doc, 'div', 'prototype-links__stage')
  const empty = createElement(doc, 'div', 'prototype-links__empty')
  empty.setAttribute('role', 'status')
  canvas.append(stage, empty)
  shell.append(canvas)

  if (safePages.length) {
    const pageSection = createElement(doc, 'section', 'prototype-links__safe-pages')
    pageSection.setAttribute('aria-label', '同目录安全 HTML 页面')
    if (canDraw) pageSection.append(createElement(doc, 'h3', 'prototype-links__safe-pages-title', '同目录页面'))
    if (!openSafePage) pageSection.append(createElement(doc, 'p', 'prototype-links__safe-pages-copy', disabled ? '当前只读，无法打开页面。' : '请先在项目页打开本地 HTML，才能查看同目录页面。'))
    const pageList = createElement(doc, 'ul', 'prototype-links__safe-page-list')
    for (const page of safePages) {
      const item = createElement(doc, 'li', 'prototype-links__safe-page')
      const name = createElement(doc, 'span', 'prototype-links__safe-page-name', page.label || page.filename)
      const source = screens.find((value) => value && value.id === page.sourceId)
      if (source?.title) name.append(createElement(doc, 'span', 'prototype-links__source', `来自「${source.title}」`))
      const button = createElement(doc, 'button', '', '打开安全 HTML')
      button.type = 'button'
      button.disabled = !openSafePage
      button.setAttribute('aria-label', `手动打开同目录安全 HTML：${page.filename}`)
      const status = createElement(doc, 'p', 'prototype-links__status')
      status.setAttribute('role', 'status')
      status.setAttribute('aria-live', 'polite')
      button.addEventListener('click', async () => {
        if (button.disabled || disposed || !openSafePage) return
        button.disabled = true
        status.dataset.tone = ''
        status.textContent = `正在请求打开「${page.filename}」…`
        try {
          const opened = await openSafePage(page.filename)
          if (disposed) return
          status.dataset.tone = opened === true ? 'success' : 'error'
          status.textContent = opened === true ? `已请求打开「${page.filename}」。` : `宿主未打开「${page.filename}」。`
        } catch (error) {
          if (disposed) return
          status.dataset.tone = 'error'
          status.textContent = error instanceof Error ? `打开失败：「${page.filename}」：${error.message}` : `打开「${page.filename}」失败。`
        } finally {
          if (!disposed) button.disabled = false
        }
      })
      item.append(name, button, status)
      pageList.append(item)
    }
    pageSection.append(pageList)
    shell.append(pageSection)
  }
  if (navigate) {
    const next = createElement(doc, 'div', 'prototype-links__next')
    const notice = createElement(doc, 'p', 'prototype-links__status')
    notice.setAttribute('role', 'alert')
    notice.dataset.tone = 'error'
    const routes = needsProject ? [['project', '打开项目']] : [['prototype', '查看预览'], ['quality', '检查页面']]
    for (const [id, label] of routes) {
      const control = createElement(doc, 'button', id === 'quality' ? '' : 'prototype-links__primary', label)
      control.type = 'button'
      control.addEventListener('click', async () => {
        if (disposed) return
        try {
          if (await navigate(id) === false && !disposed) notice.textContent = `无法${label}。`
        } catch (error) {
          if (!disposed) notice.textContent = error instanceof Error ? error.message : `无法${label}。`
        }
      })
      next.append(control)
    }
    shell.append(next, notice)
  }
  host.append(style, shell)
  root.append(host)

  let disposed = false
  let scale = 1
  let translateX = 0
  let translateY = 0
  let smoothTimer = null
  let focusedId = ''
  let userMoved = false
  let suppressClickUntil = 0
  const pointers = new Map()
  let drag = null
  let pinch = null
  const markerId = `pl-arrow-${Math.random().toString(36).slice(2, 10)}`
  let geometry = { minX: 0, minY: 0, width: 1, height: 1 }

  const stageLocalX = (worldX) => worldX - geometry.minX
  const stageLocalY = (worldY) => worldY - geometry.minY
  const coordinateInCanvas = (event) => {
    const bounds = canvas.getBoundingClientRect()
    return { x: event.clientX - bounds.left - canvas.clientLeft, y: event.clientY - bounds.top - canvas.clientTop }
  }
  const updateTransform = (smooth = false) => {
    if (disposed) return
    if (smoothTimer !== null) clearTimeout(smoothTimer)
    stage.classList.toggle('is-smooth', smooth)
    stage.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scale})`
    zoomValue.value = `${Math.round(scale * 100)}%`
    zoomValue.textContent = `${Math.round(scale * 100)}%`
    if (smooth) smoothTimer = setTimeout(() => {
      if (!disposed) stage.classList.remove('is-smooth')
      smoothTimer = null
    }, 280)
  }
  const showEmpty = (message, isError = false) => {
    canvas.dataset.state = 'empty'
    canvas.tabIndex = -1
    canvas.setAttribute('aria-label', '页面跳转说明')
    empty.hidden = false
    empty.classList.toggle('prototype-links__error', isError)
    empty.textContent = message
    stage.hidden = true
  }
  const setStatus = (value) => { statusText.textContent = value }
  const centerOn = (screen, smooth = true) => {
    if (!screen || disabled || disposed) return
    const availableWidth = Math.max(1, canvas.clientWidth - 64)
    const availableHeight = Math.max(1, canvas.clientHeight - 64)
    const nextScale = clamp(Math.min(availableWidth / screen.bounds.width, availableHeight / screen.bounds.height, 1.25), SCALE_MIN, SCALE_MAX)
    const centerX = stageLocalX(screen.bounds.x + screen.bounds.width / 2)
    const centerY = stageLocalY(screen.bounds.y + screen.bounds.height / 2)
    scale = nextScale
    translateX = canvas.clientWidth / 2 - centerX * scale
    translateY = canvas.clientHeight / 2 - centerY * scale
    focusedId = screen.id
    userMoved = true
    updateTransform(smooth)
    stage.querySelectorAll('.prototype-links__screen').forEach((element) => {
      element.classList.toggle('is-focused', element.dataset.screenId === focusedId)
    })
    setStatus(`已聚焦目标屏「${screen.title}」。`)
    if (onFocusScreen) {
      try {
        const result = onFocusScreen({ screen: makePayloadScreen(screen), screenId: screen.id })
        if (result && typeof result.then === 'function') result.catch(() => setStatus(`已聚焦目标屏「${screen.title}」，宿主聚焦回调失败。`))
      } catch {
        setStatus(`已聚焦目标屏「${screen.title}」，宿主聚焦回调失败。`)
      }
    }
  }
  const zoomAt = (nextScale, clientPoint, smooth = false) => {
    const point = clientPoint || { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 }
    const worldX = (point.x - translateX) / scale
    const worldY = (point.y - translateY) / scale
    scale = clamp(nextScale, SCALE_MIN, SCALE_MAX)
    translateX = point.x - worldX * scale
    translateY = point.y - worldY * scale
    userMoved = true
    updateTransform(smooth)
  }
  const fit = (smooth = true, manual = true) => {
    if (!model.screens.length || disposed) return
    const pad = 34
    const viewWidth = Math.max(1, canvas.clientWidth - pad * 2)
    const viewHeight = Math.max(1, canvas.clientHeight - pad * 2)
    scale = clamp(Math.min(viewWidth / geometry.width, viewHeight / geometry.height, 1.6), SCALE_MIN, SCALE_MAX)
    translateX = (canvas.clientWidth - geometry.width * scale) / 2
    translateY = (canvas.clientHeight - geometry.height * scale) / 2
    focusedId = ''
    userMoved = manual
    stage.querySelectorAll('.prototype-links__screen').forEach((element) => element.classList.remove('is-focused'))
    updateTransform(smooth)
  }

  if (model.status === 'loading') {
    showEmpty('正在读取页面跳转信息…')
  } else if (model.status === 'error' || input.prototypePreviewError) {
    showEmpty(`无法读取页面跳转：${model.error || text(input.prototypePreviewError, 500) || '请重新打开项目。'}`, true)
  } else if (!model.screens.length) {
    const skipped = model.skipped.filter((item) => item.startsWith('屏幕')).length
    if (safePages.length) showEmpty(`找到 ${safePages.length} 个同目录跳转。没有完整坐标，只列出页面，不绘制推测连线。`)
    else if (screens.length) showEmpty('安全预览中没有同目录 HTML 跳转，且缺少完整坐标，无法绘制连线。')
    else showEmpty(text(input.prototypeLinksNotice, 500) || (skipped
      ? `${skipped} 个屏幕缺少完整坐标，无法绘制连线。`
      : '请先打开 HTML 文件，查看可跳转的页面。'))
  } else {
    const minX = Math.min(...model.screens.map((screen) => screen.bounds.x))
    const minY = Math.min(...model.screens.map((screen) => screen.bounds.y))
    const maxX = Math.max(...model.screens.map((screen) => screen.bounds.x + screen.bounds.width))
    const maxY = Math.max(...model.screens.map((screen) => screen.bounds.y + screen.bounds.height))
    geometry = { minX, minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) }
    stage.style.width = `${geometry.width}px`
    stage.style.height = `${geometry.height}px`
    empty.hidden = true
    stage.hidden = false

    const destinations = new Set(model.links.map((link) => link.target.id))
    for (const screen of model.screens) {
      const card = createElement(doc, 'article', 'prototype-links__screen')
      card.dataset.screenId = screen.id
      card.style.left = `${stageLocalX(screen.bounds.x)}px`
      card.style.top = `${stageLocalY(screen.bounds.y)}px`
      card.style.width = `${screen.bounds.width}px`
      card.style.height = `${screen.bounds.height}px`
      const button = createElement(doc, 'button', 'prototype-links__screen-button')
      button.type = 'button'
      button.dataset.plScreenFocus = screen.id
      button.disabled = disabled
      button.setAttribute('aria-label', `${destinations.has(screen.id) ? '目标屏' : '屏幕'}：${screen.title}${screen.detail ? `，${screen.detail}` : ''}；点击聚焦`)
      const top = createElement(doc, 'span', 'prototype-links__screen-top')
      top.append(createElement(doc, 'span', 'prototype-links__screen-name', screen.title))
      if (destinations.has(screen.id)) top.append(createElement(doc, 'span', 'prototype-links__screen-badge', '目标屏'))
      button.append(top)
      if (screen.detail) button.append(createElement(doc, 'span', 'prototype-links__screen-detail', screen.detail))
      card.append(button)
      stage.append(card)
    }

    const svg = createSvgElement(doc, 'svg', '')
    svg.setAttribute('role', 'group')
    svg.setAttribute('aria-label', '已验证的屏幕路由与全局导航范围')
    svg.setAttribute('focusable', 'false')
    svg.setAttribute('width', String(geometry.width))
    svg.setAttribute('height', String(geometry.height))
    svg.setAttribute('viewBox', `0 0 ${geometry.width} ${geometry.height}`)
    const defs = createSvgElement(doc, 'defs', '')
    const marker = createSvgElement(doc, 'marker', '')
    marker.setAttribute('id', markerId)
    marker.setAttribute('markerWidth', '9')
    marker.setAttribute('markerHeight', '9')
    marker.setAttribute('refX', '7')
    marker.setAttribute('refY', '4.5')
    marker.setAttribute('orient', 'auto')
    marker.setAttribute('markerUnits', 'strokeWidth')
    const arrow = createSvgElement(doc, 'path', '')
    arrow.setAttribute('d', 'M 0 0 L 8 4.5 L 0 9 z')
    arrow.setAttribute('fill', 'var(--pl-accent)')
    marker.append(arrow)
    defs.append(marker)
    svg.append(defs)
    const navGroup = createSvgElement(doc, 'g', '')
    for (const nav of model.navRects) {
      const mapped = navBounds(nav)
      const x = stageLocalX(mapped.x)
      const y = stageLocalY(mapped.y)
      const frame = createSvgElement(doc, 'rect', 'prototype-links__nav-frame')
      frame.setAttribute('x', String(x))
      frame.setAttribute('y', String(y))
      frame.setAttribute('width', String(mapped.width))
      frame.setAttribute('height', String(mapped.height))
      const title = createSvgElement(doc, 'title', '')
      title.textContent = `${nav.label}${nav.owner ? `：${nav.owner.title}` : ''}`
      frame.append(title)
      navGroup.append(frame)
      const label = createSvgElement(doc, 'text', 'prototype-links__nav-label')
      label.setAttribute('x', String(x + 6))
      label.setAttribute('y', String(Math.max(y + 12, y - 4)))
      label.textContent = nav.label
      navGroup.append(label)
    }
    svg.append(navGroup)
    const routeGroup = createSvgElement(doc, 'g', '')
    const routeHitGroup = createSvgElement(doc, 'g', '')
    for (const [index, link] of model.links.entries()) {
      const d = pointsToPath(routePoints(link.rect, link.source, link.target, link.canvasSpace), minX, minY)
      const route = createSvgElement(doc, 'path', 'prototype-links__route')
      route.setAttribute('d', d)
      route.setAttribute('marker-end', `url(#${markerId})`)
      routeGroup.append(route)
      const hit = createSvgElement(doc, 'path', 'prototype-links__route-hit')
      hit.setAttribute('d', d)
      hit.setAttribute('role', 'button')
      hit.setAttribute('tabindex', disabled ? '-1' : '0')
      hit.setAttribute('aria-label', `${link.label || `跳转 ${index + 1}`}；目标屏「${link.target.title}」；点击聚焦目标并通知宿主`)
      hit.dataset.plRouteFocus = link.target.id
      hit.dataset.plLinkIndex = String(index)
      routeHitGroup.append(hit)
    }
    svg.append(routeGroup, routeHitGroup)
    stage.append(svg)

    const navigableLinks = model.links.length
    const skippedSummary = model.skipped.length ? `另有 ${model.skipped.length} 项因坐标或目标不完整跳过，未作推测。` : ''
    setStatus(`${model.screens.length} 个屏幕，${navigableLinks} 条可验证跳转，${model.navRects.length} 个全局导航范围。${skippedSummary}`)
    if (!navigableLinks && !model.navRects.length) {
      const note = createElement(doc, 'div', 'prototype-links__sr-only', '报告未提供完整链接或导航坐标；屏幕仍可点击聚焦。')
      shell.append(note)
    }
  }

  if (disabled) {
    zoomOut.disabled = true
    zoomIn.disabled = true
    fitButton.disabled = true
    resetButton.disabled = true
    canvas.setAttribute('aria-label', '多屏路由画布，当前操作已禁用')
  }

  const handleToolClick = (event) => {
    const action = event.currentTarget.dataset.plAction
    if (disabled || disposed) return
    if (action === 'zoom-in') zoomAt(scale * 1.2, null, true)
    if (action === 'zoom-out') zoomAt(scale / 1.2, null, true)
    if (action === 'fit') fit(true)
    if (action === 'reset') {
      scale = 1
      translateX = canvas.clientWidth / 2 - geometry.width / 2
      translateY = canvas.clientHeight / 2 - geometry.height / 2
      focusedId = ''
      stage.querySelectorAll('.prototype-links__screen').forEach((element) => element.classList.remove('is-focused'))
      userMoved = true
      updateTransform(true)
    }
  }
  zoomOut.addEventListener('click', handleToolClick)
  zoomIn.addEventListener('click', handleToolClick)
  fitButton.addEventListener('click', handleToolClick)
  resetButton.addEventListener('click', handleToolClick)

  const handleFocusTarget = (event) => {
    if (disabled || disposed || Date.now() < suppressClickUntil) return
    const screenId = event.currentTarget.dataset.plScreenFocus || event.currentTarget.dataset.plRouteFocus
    const screen = model.screens.find((item) => item.id === screenId)
    if (!screen) return
    const linkIndex = event.currentTarget.dataset.plLinkIndex
    const link = linkIndex === undefined ? null : model.links[Number(linkIndex)] || null
    centerOn(screen)
    if (link && onNavigate) {
      const payload = {
        href: normalizeRoute(link.href),
        dataHref: normalizeRoute(link.dataHref),
        sourceScreenId: link.source.id,
        targetScreenId: link.target.id,
        target: makePayloadScreen(link.target),
        label: link.label,
      }
      try {
        const result = onNavigate(payload)
        if (result && typeof result.then === 'function') result.catch(() => setStatus(`已聚焦目标屏「${screen.title}」，宿主链接回调失败。`))
      } catch {
        setStatus(`已聚焦目标屏「${screen.title}」，宿主链接回调失败。`)
      }
    }
  }
  stage.querySelectorAll('[data-pl-screen-focus], [data-pl-route-focus]').forEach((element) => {
    element.addEventListener('click', handleFocusTarget)
    element.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        handleFocusTarget(event)
      }
    })
  })

  const pointerCoordinates = (event) => coordinateInCanvas(event)
  const beginPinch = () => {
    const active = [...pointers.values()].slice(0, 2)
    if (active.length < 2) return
    const center = { x: (active[0].x + active[1].x) / 2, y: (active[0].y + active[1].y) / 2 }
    const distance = Math.max(1, Math.hypot(active[0].x - active[1].x, active[0].y - active[1].y))
    pinch = {
      distance,
      scale,
      worldX: (center.x - translateX) / scale,
      worldY: (center.y - translateY) / scale,
    }
    drag = null
    canvas.classList.remove('is-panning')
  }
  const handlePointerDown = (event) => {
    if (!canDraw || disabled || disposed || event.pointerType !== 'touch') return
    const interactive = event.target?.closest?.('button, [role="button"], [data-pl-action]')
    if (interactive) return
    const point = pointerCoordinates(event)
    pointers.set(event.pointerId, { x: point.x, y: point.y })
    if (pointers.size >= 2) {
      event.preventDefault()
      beginPinch()
      try { canvas.setPointerCapture(event.pointerId) } catch {}
      return
    }
    drag = { pointerId: event.pointerId, x: point.x, y: point.y, tx: translateX, ty: translateY, moved: false }
    try { canvas.setPointerCapture(event.pointerId) } catch {}
  }
  const handlePointerMove = (event) => {
    if (disabled || event.pointerType !== 'touch' || !pointers.has(event.pointerId)) return
    const point = pointerCoordinates(event)
    pointers.set(event.pointerId, { x: point.x, y: point.y })
    if (pointers.size >= 2 && pinch) {
      event.preventDefault()
      const active = [...pointers.values()].slice(0, 2)
      const center = { x: (active[0].x + active[1].x) / 2, y: (active[0].y + active[1].y) / 2 }
      const distance = Math.max(1, Math.hypot(active[0].x - active[1].x, active[0].y - active[1].y))
      scale = clamp(pinch.scale * distance / pinch.distance, SCALE_MIN, SCALE_MAX)
      translateX = center.x - pinch.worldX * scale
      translateY = center.y - pinch.worldY * scale
      userMoved = true
      updateTransform()
      suppressClickUntil = Date.now() + 220
      return
    }
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = point.x - drag.x
    const dy = point.y - drag.y
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true
    if (!drag.moved) return
    event.preventDefault()
    translateX = drag.tx + dx
    translateY = drag.ty + dy
    userMoved = true
    updateTransform()
    canvas.classList.add('is-panning')
  }
  const handlePointerUp = (event) => {
    pointers.delete(event.pointerId)
    if (drag?.pointerId === event.pointerId) {
      if (drag.moved) suppressClickUntil = Date.now() + 220
      drag = null
    }
    if (pointers.size < 2) pinch = null
    if (pointers.size === 0) canvas.classList.remove('is-panning')
  }
  canvas.addEventListener('pointerdown', handlePointerDown)
  canvas.addEventListener('pointermove', handlePointerMove)
  canvas.addEventListener('pointerup', handlePointerUp)
  canvas.addEventListener('pointercancel', handlePointerUp)
  canvas.addEventListener('click', (event) => {
    if (Date.now() < suppressClickUntil) {
      event.preventDefault()
      event.stopPropagation()
    }
  }, true)

  const resizeObserver = canDraw && typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(() => {
    if (!userMoved && model.screens.length) fit(false, false)
  }) : null
  resizeObserver?.observe(canvas)
  if (canDraw) {
    const requestFrame = typeof view.requestAnimationFrame === 'function' ? view.requestAnimationFrame.bind(view) : (callback) => setTimeout(callback, 0)
    requestFrame(() => {
      if (!disposed && !userMoved) fit(false, false)
    })
  }

  return () => {
    if (disposed) return
    disposed = true
    if (smoothTimer !== null) clearTimeout(smoothTimer)
    resizeObserver?.disconnect()
    zoomOut.removeEventListener('click', handleToolClick)
    zoomIn.removeEventListener('click', handleToolClick)
    fitButton.removeEventListener('click', handleToolClick)
    resetButton.removeEventListener('click', handleToolClick)
    canvas.removeEventListener('pointerdown', handlePointerDown)
    canvas.removeEventListener('pointermove', handlePointerMove)
    canvas.removeEventListener('pointerup', handlePointerUp)
    canvas.removeEventListener('pointercancel', handlePointerUp)
    host.remove()
  }
}

export { normalizePrototypeLinksContext }
