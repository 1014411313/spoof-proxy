import {
  bytesFromPngDataUrl,
  compareDecodedFrames,
  createDifferenceDataUrl,
  decodeImageBytes,
  formatImageCompareResult,
  MAX_IMAGE_PIXELS,
  readLocalImage,
} from './image-diff.mjs'

const TARGETS = Object.freeze([
  { id: 'react', label: 'React', detail: 'TypeScript / JSX', tone: 'blue' },
  { id: 'vue', label: 'Vue', detail: 'TypeScript / SFC', tone: 'green' },
  { id: 'next', label: 'Next.js', detail: 'App Router', tone: 'violet' },
  { id: 'html', label: 'HTML', detail: 'CSS / JavaScript', tone: 'orange' },
  { id: 'flutter', label: 'Flutter', detail: 'Dart / 跨端', tone: 'cyan' },
  { id: 'uniapp', label: 'uni-app', detail: 'Vue / 小程序', tone: 'teal' },
  { id: 'weapp', label: '微信原生小程序', detail: 'WXML / WXSS', tone: 'mint' },
  { id: 'lvgl', label: 'LVGL', detail: 'C / 嵌入式', tone: 'red' },
  { id: 'qml', label: 'Qt Quick / QML', detail: 'QML / Linux', tone: 'indigo' },
])

const TARGET_ALIASES = Object.freeze({
  react: 'react',
  vue: 'vue',
  next: 'next',
  nextjs: 'next',
  html: 'html',
  '纯 html': 'html',
  flutter: 'flutter',
  uniapp: 'uniapp',
  'uni-app': 'uniapp',
  weapp: 'weapp',
  wechat: 'weapp',
  微信: 'weapp',
  '微信原生小程序': 'weapp',
  lvgl: 'lvgl',
  qml: 'qml',
  'qt quick': 'qml',
})

const CSS = `
.handoff-ui, .handoff-ui * { box-sizing: border-box; min-width: 0; }
.handoff-ui {
  font: var(--ds-body, 13px)/1.5 var(--font, system-ui, sans-serif);
  color: var(--text, #eff2f5); overflow-wrap: anywhere;
}
.handoff-ui :is(h2,h3,h4,p,ul,figure) { margin: 0; }
.handoff-ui :is(h2,h3) { font-size: 14px; }
.handoff-ui h4 { font-size: 13px; }
.handoff-ui :is(input,button) { color: inherit; font: inherit; }
.handoff-ui :is(button, summary, .handoff-ui__local-file-label, .handoff-ui__target label) { cursor: pointer; }
.handoff-ui button, .handoff-ui__local-file-label, .handoff-ui__target label, .handoff-ui__input {
  min-height: var(--ds-control, 44px); max-width: 100%; padding: 7px 10px;
  background: var(--surface-muted, #181a1d); border: 1px solid var(--line-strong, #7c899a); border-radius: 8px;
}
.handoff-ui :is(button,summary,.handoff-ui__input):focus-visible, .handoff-ui__target input:focus-visible + label, .handoff-ui__local-file:focus-visible + label {
  outline: 2px solid var(--accent, #8cb8ff); outline-offset: 1px;
}
.handoff-ui :is(button, input):disabled, .handoff-ui input:disabled + label { opacity: .52; cursor: not-allowed; }
.handoff-ui button:active:not(:disabled), .handoff-ui label:active { opacity: .76; }
.handoff-ui .handoff-ui__primary { background: var(--accent, #8cb8ff); color: var(--on-accent, #101820); font-weight: 650; border-color: transparent; }
.handoff-ui .handoff-ui__secondary { background: transparent; }
.handoff-ui__shell { max-width: 1110px; margin-inline: auto; padding: var(--ds-pad, 12px); }
.handoff-ui__layout, .handoff-ui__main, .handoff-ui__card, .handoff-ui__field, .handoff-ui__step-body, .handoff-ui__local-compare {
  display: grid; gap: var(--ds-gap, 8px); grid-template-columns: minmax(0, 1fr); align-content: start;
}
.handoff-ui__layout { grid-template-columns: minmax(0, .82fr) minmax(0, 1.18fr); align-items: start; }
.handoff-ui__card { background: var(--surface, #202326); border: 1px solid var(--line, #39424a); border-radius: var(--ds-corner, 10px); padding: 10px; }
.handoff-ui__step-label { display: block; font-size: 14px; font-weight: 650; }
.handoff-ui__target-grid { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 5px; }
.handoff-ui__target, .handoff-ui__local-compare-controls { position: relative; }
.handoff-ui__target input, .handoff-ui__local-file { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden; }
.handoff-ui__target label, .handoff-ui__local-file-label { display: flex; align-items: center; justify-content: center; text-align: center; }
.handoff-ui__target label { height: 100%; position: relative; font-size: var(--ds-caption, 12px); padding: 5px 3px; border-color: var(--line, #39424a); }
.handoff-ui__target input:checked + label, .handoff-ui .handoff-ui__screen-tab[aria-pressed="true"] { background: var(--accent-soft, #233953); border-color: var(--accent, #8cb8ff); color: var(--accent, #8cb8ff); font-weight: 650; }
.handoff-ui__target input:checked + label::after { content: ''; position: absolute; bottom: 3px; width: 18px; height: 2px; border-radius: 1px; background: currentColor; }
.handoff-ui__input { width: 100%; }
.handoff-ui .handoff-ui__input::placeholder { color: var(--text-subtle, #a0acba); opacity: 1; }
.handoff-ui__helper, .handoff-ui__section-head p, .handoff-ui__destination-label, .handoff-ui__stat, .handoff-ui__report-heading p,
.handoff-ui__capability-note, .handoff-ui__screen-tab-meta, .handoff-ui__empty, .handoff-ui__local-compare-head p, .handoff-ui__local-file-name,
.handoff-ui figcaption, .handoff-ui__preview-placeholder, .handoff-ui__score-hint, .handoff-ui__finding-list, .handoff-ui__detail-label,
.handoff-ui__footer-note, .handoff-ui__detail-grid, .handoff-ui__local-compare-message, .handoff-ui__local-compare-result, .handoff-ui__notice {
  font-size: var(--ds-caption, 12px); color: var(--text-muted, #bbc4d0);
}
.handoff-ui__notice, .handoff-ui__unverified, .handoff-ui__local-compare-result { background: var(--surface-muted, #181a1d); border-radius: 7px; padding: 8px; }
.handoff-ui__notice:empty { display: none; }
.handoff-ui [data-kind="info"] { background: var(--accent-soft, #233953); color: var(--accent, #8cb8ff); }
.handoff-ui [data-kind="error"], .handoff-ui .is-error { color: var(--danger, #ff939d); }
.handoff-ui [data-kind="warning"], .handoff-ui__unverified, .handoff-ui__badge, .handoff-ui .is-warning { color: var(--warning, #f6c66f); }
.handoff-ui [data-kind="success"], .handoff-ui .is-ok { color: var(--success, #72d6a0); }
.handoff-ui__section-head, .handoff-ui__summary, .handoff-ui__report-heading, .handoff-ui__report-actions, .handoff-ui__local-compare-controls,
.handoff-ui figcaption, .handoff-ui__score-line { display: flex; align-items: center; gap: 6px; justify-content: space-between; flex-wrap: wrap; }
.handoff-ui__summary { justify-content: start; gap: 4px 12px; }
.handoff-ui__stat, .handoff-ui__badge { display: inline-flex; gap: 4px; align-items: center; }
.handoff-ui__stat strong { color: var(--text, #eff2f5); }
.handoff-ui__screen-tabs { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(126px, 100%),1fr)); gap: 6px; max-height: 196px; overflow-y: auto; }
.handoff-ui .handoff-ui__screen-tab { display: grid; align-content: center; padding: 6px 8px; text-align: start; border-color: var(--line, #39424a); }
.handoff-ui .handoff-ui__screen-tab:focus-visible { outline-offset: -3px; }
.handoff-ui__screen-tab-meta { display: flex; gap: 6px; align-items: baseline; font-weight: 400; }
.handoff-ui__check-dot { flex: none; width: 6px; height: 6px; background: currentColor; border-radius: 50%; }
.handoff-ui__empty { display: grid; gap: 4px; }
.handoff-ui__report-actions { font-size: var(--ds-caption, 12px); }
.handoff-ui__local-compare { padding-block: 6px; border-top: 1px solid var(--line, #39424a); }
.handoff-ui__local-file-name { flex: 1 1 74px; }
.handoff-ui__local-compare-result { white-space: pre-wrap; }
.handoff-ui__preview-grid, .handoff-ui__local-compare-previews, .handoff-ui__compare-summary { display: grid; gap: 6px; grid-template-columns: repeat(2,minmax(0,1fr)); }
.handoff-ui__preview-grid.has-difference, .handoff-ui__local-compare-previews { grid-template-columns: repeat(auto-fit,minmax(min(144px,100%),1fr)); }
.handoff-ui figcaption { margin-bottom: 4px; gap: 1px 6px; }
.handoff-ui__preview-frame { border-radius: 8px; background: var(--surface-muted, #181a1d); padding: 8px; }
.handoff-ui__preview-frame img { display: block; max-width: 100%; max-height: 340px; margin: auto; object-fit: contain; }
.handoff-ui__preview-placeholder { display: grid; gap: 2px; }
.handoff-ui__score-line { justify-content: start; }
.handoff-ui__score-line strong { font-variant-numeric: tabular-nums; font-size: 15px; }
.handoff-ui__score-track { background: var(--line, #39424a); margin-block: 5px; border-radius: 4px; }
.handoff-ui__score-fill { height: 6px; background: var(--warning, #f6c66f); transform-origin: left center; border-radius: inherit; }
.handoff-ui__score-fill.is-ok { background: var(--success, #72d6a0); }
.handoff-ui__finding-list { padding: 0; list-style: none; }
.handoff-ui__finding-area { display: block; font-size: 11px; }
.handoff-ui__unverified { display: flex; gap: 6px; font-size: var(--ds-caption, 12px); }
.handoff-ui__detail-grid { border-top: 1px solid var(--line, #39424a); }
.handoff-ui__detail-grid summary { min-height: 44px; padding-block: 12px; color: var(--accent, #8cb8ff); }
.handoff-ui__detail { display: grid; grid-template-columns: 60px minmax(0, 1fr); gap: 5px; }
.handoff-ui__detail-value { color: var(--text, #eff2f5); }
@media (max-width: 980px) {
  .handoff-ui__layout { grid-template-columns: minmax(0, .93fr) minmax(0, 1.07fr); }
}
@media (max-width: 760px) {
  .handoff-ui__layout { grid-template-columns: minmax(0, 1fr); }
  .handoff-ui__screen-tabs { max-height: 175px; }
}
@media (max-width: 520px) {
  .handoff-ui__compare-summary { grid-template-columns: minmax(0,1fr); }
  .handoff-ui__local-compare-button { flex: 1 1 100%; }
  .handoff-ui__screen-tabs { max-height: 130px; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .handoff-ui * { scroll-behavior: auto; }
}
`

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const asArray = (value) => Array.isArray(value) ? value : []
const text = (value, fallback = '') => typeof value === 'string' && value.trim() ? value.trim() : fallback
const number = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null
const first = (...values) => values.find((value) => value !== undefined && value !== null && value !== '')
const SAFE_SCREEN_ID = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/u
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u
const MAX_SAFE_SCREEN_COUNT = 100

function comparisonScopeOf(value) {
  if (!isObject(value) || value.visible === false) return null
  const workspace = text(value.workspace)
  const contextKey = text(value.contextKey)
  const sessionId = text(value.sessionId)
  if (!workspace || !contextKey || CONTROL_CHARACTERS.test(workspace) || CONTROL_CHARACTERS.test(contextKey) || CONTROL_CHARACTERS.test(sessionId)
    || !workspace.startsWith('/') || workspace === '/' || workspace.includes('\\')
    || workspace.split('/').some((part) => part === '.' || part === '..')
    || workspace.length > 4096 || contextKey.length > 4096 || sessionId.length > 256) return null
  return { workspace, contextKey, sessionId }
}

function sameComparisonScope(left, right) {
  return !!left && !!right
    && left.workspace === right.workspace
    && left.contextKey === right.contextKey
    && (!left.sessionId || left.sessionId === right.sessionId)
}

function imageDecodeAvailable(doc) {
  const view = doc?.defaultView || globalThis
  const canBitmap = typeof (view?.createImageBitmap || globalThis.createImageBitmap) === 'function'
  if (typeof doc?.createElement !== 'function') return false
  try {
    const canvas = doc.createElement('canvas')
    const image = doc.createElement('img')
    const canCanvas = Boolean(canvas && typeof canvas.getContext === 'function')
    const canImage = Boolean(image && typeof image.addEventListener === 'function')
    return canCanvas && (canBitmap || canImage)
  } catch {
    return false
  }
}

function safeScreensFrom(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_SAFE_SCREEN_COUNT) {
    throw new Error('当前没有可比较的安全预览画面。')
  }
  const ids = new Set()
  return value.map((item) => {
    if (!isObject(item) || typeof item.id !== 'string' || !SAFE_SCREEN_ID.test(item.id) || ids.has(item.id)) {
      throw new Error('安全预览画面列表无效，未执行图片比较。')
    }
    const width = Number(item.width)
    const height = Number(item.height)
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
      || width > 8192 || height > 8192 || width * height > MAX_IMAGE_PIXELS) {
      throw new Error('安全预览画面尺寸超过本机比较上限，未执行图片比较。')
    }
    ids.add(item.id)
    return { id: item.id, title: text(item.title, item.id), width, height }
  })
}

function formatByteCount(value) {
  const bytes = Number(value)
  if (!Number.isSafeInteger(bytes) || bytes < 0) return '未知大小'
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
  if (bytes >= 1024) return `${Math.ceil(bytes / 1024)} KiB`
  return `${bytes} B`
}

function targetId(value) {
  const raw = text(value).toLowerCase()
  return TARGET_ALIASES[raw] || (TARGETS.some((item) => item.id === raw) ? raw : 'react')
}

function targetOf(value) {
  return TARGETS.find((target) => target.id === targetId(value)) || TARGETS[0]
}

function formatSize(size) {
  if (!isObject(size)) return ''
  const width = number(size.width)
  const height = number(size.height)
  if (width === null || height === null) return ''
  return `${Math.round(width)} × ${Math.round(height)}`
}

function screenshotSource(value) {
  if (typeof value === 'string') return value.trim()
  const bytes = ArrayBuffer.isView(value)
    ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    : value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : isObject(value) && value.type === 'Buffer' && Array.isArray(value.data)
        ? Uint8Array.from(value.data)
        : null
  if (bytes?.length && typeof globalThis.btoa === 'function') {
    let binary = ''
    const chunkSize = 0x8000
    for (let start = 0; start < bytes.length; start += chunkSize) binary += String.fromCharCode(...bytes.subarray(start, Math.min(start + chunkSize, bytes.length)))
    return `data:image/jpeg;base64,${globalThis.btoa(binary)}`
  }
  if (!isObject(value)) return ''
  return text(first(value.src, value.url, value.path, value.file, value.image, value.dataUrl))
}

function normalizeShot(value, index, fallbackRole = 'reference') {
  const object = isObject(value) ? value : {}
  const source = screenshotSource(value)
  return {
    source,
    path: text(first(object.path, object.file, object.url, source)),
    role: text(first(object.role, object.type), fallbackRole),
    label: text(first(object.label, object.title), fallbackRole === 'reference' ? '设计参考' : '实现结果'),
    size: formatSize(object.size) || formatSize({ width: object.width, height: object.height }),
    verified: object.verified === true,
  }
}

function normalizeFinding(value, index) {
  if (typeof value === 'string') return { id: `finding-${index + 1}`, text: value, area: '', severity: 'error' }
  if (!isObject(value)) return { id: `finding-${index + 1}`, text: '检测到未命名差异', area: '', severity: 'error' }
  return {
    id: text(first(value.id, value.key), `finding-${index + 1}`),
    text: text(first(value.description, value.message, value.label, value.text), '检测到差异'),
    area: text(first(value.area, value.region, value.location), ''),
    severity: text(value.severity, 'error').toLowerCase(),
  }
}

function percentFrom(value, kind = 'percent') {
  const parsed = typeof value === 'string' ? Number.parseFloat(value.replace('%', '').trim()) : number(value)
  if (parsed === null) return null
  if (kind === 'ratio') return Math.max(0, Math.min(100, parsed * 100))
  return Math.max(0, Math.min(100, parsed))
}

function diffPercentFrom(value) {
  if (!isObject(value)) return null
  const nested = first(value.difference, value.report)
  if (isObject(nested) && nested !== value) {
    const nestedPercent = diffPercentFrom(nested)
    if (nestedPercent !== null) return nestedPercent
  }
  const ratio = first(value.differenceRatio, value.diffRatio, value.ratio)
  if (ratio !== undefined && ratio !== null) return percentFrom(ratio, 'ratio')
  const percent = first(value.diffPercent, value.differencePercent, value.percentage, value.percent, value.pct)
  if (percent !== undefined && percent !== null) return percentFrom(percent)
  const score = first(value.score, value.similarity)
  if (score !== undefined && score !== null) {
    const parsed = number(score)
    if (parsed !== null && parsed >= 0 && parsed <= 1) return Math.max(0, Math.min(100, (1 - parsed) * 100))
  }
  return null
}

function shotsFromScreen(screen) {
  const raw = first(screen?.screenshots, screen?.shots, screen?.images)
  const shots = Array.isArray(raw)
    ? raw.map((shot, index) => normalizeShot(shot, index, index === 0 ? 'reference' : 'state-reference'))
    : isObject(raw)
      ? Object.entries(raw).map(([role, shot], index) => normalizeShot(isObject(shot) ? { ...shot, role: first(shot.role, role) } : { src: shot, role }, index, role))
      : typeof raw === 'string' && raw.trim()
        ? [normalizeShot(raw, 0, 'reference')]
        : []
  if (!shots.length) {
    const reference = first(screen?.referenceScreenshot, screen?.referenceImage, screen?.reference)
    const actual = first(screen?.actualScreenshot, screen?.implementationScreenshot, screen?.resultImage)
    if (reference) shots.push(normalizeShot(reference, 0, 'reference'))
    if (actual) shots.push(normalizeShot(actual, shots.length, 'actual'))
  }
  return shots
}

function resultForScreen(screen, resultMap, index) {
  const id = text(first(screen?.id, screen?.key, screen?.name, screen?.title))
  return first(
    isObject(screen?.result) ? screen.result : null,
    isObject(screen?.comparison) ? screen.comparison : null,
    resultMap.get(id),
    resultMap.get(text(screen?.key)),
    resultMap.get(String(index)),
    {},
  )
}

function normalizeResults(source) {
  const map = new Map()
  if (Array.isArray(source)) {
    source.forEach((item, index) => {
      if (!isObject(item)) return
      const key = text(first(item.id, item.screenId, item.key, item.name, item.title), String(index))
      map.set(key, item)
    })
  } else if (isObject(source)) {
    Object.entries(source).forEach(([key, value]) => { if (isObject(value)) map.set(key, value) })
  }
  return map
}

function sourcePathOf(screen, index) {
  const source = isObject(screen?.source) ? screen.source : {}
  return text(first(source.path, screen?.sourcePath, screen?.file, screen?.designFile, screen?.key, screen?.path), `screen-${index + 1}.html`)
}

function routeOf(screen) {
  const output = isObject(screen?.output) ? screen.output : {}
  return text(first(output.route, screen?.route, screen?.url), '—')
}

function normalizeScreen(screen, index, resultMap, globalBuild, globalThreshold = 3) {
  const source = isObject(screen) ? screen : {}
  const result = resultForScreen(source, resultMap, index)
  const id = text(first(source.id, source.key, source.name, source.title), `screen-${index + 1}`)
  const title = text(first(source.title, source.label, source.name, source.key), `第 ${index + 1} 屏`)
  const shots = [...shotsFromScreen(source), ...shotsFromScreen(result)]
  const referenceShots = shots.filter((shot) => /reference/i.test(shot.role) || shot.role === 'state-reference')
  const actualShots = shots.filter((shot) => /actual|implementation|result|output/i.test(shot.role))
  const differenceShots = shots.filter((shot) => /diff|difference|overlay/i.test(shot.role))
  const reference = normalizeShot(first(
    referenceShots[0],
    source.referenceScreenshot,
    source.referenceImage,
    source.reference,
    result.referenceScreenshot,
    result.referenceImage,
    result.reference,
  ), 0, 'reference')
  const actual = normalizeShot(first(
    actualShots[0],
    source.actualScreenshot,
    source.implementationScreenshot,
    source.resultImage,
    result.actualScreenshot,
    result.implementationScreenshot,
    result.resultImage,
    result.actual,
    result.image,
    result.screenshot,
  ), 1, 'actual')
  const difference = normalizeShot(first(
    differenceShots[0],
    source.differenceScreenshot,
    source.differenceImage,
    source.diffImage,
    result.differenceScreenshot,
    result.differenceImage,
    result.diffImage,
    result.jpg,
    isObject(result.diff) ? first(result.diff.image, result.diff.screenshot, result.diff.url, result.diff.jpg) : null,
  ), 2, 'difference')
  const diff = first(isObject(source.diff) ? source.diff : null, isObject(result.diff) ? result.diff : null, result)
  const diffPercent = diffPercentFrom(diff)
  const explicitStatus = text(first(result.status, source.status, result.error ? 'error' : source.error ? 'error' : '')).toLowerCase()
  const buildAvailable = first(result.buildAvailable, source.buildAvailable, globalBuild)
  const hasReference = Boolean(reference.source || reference.path)
  const hasActual = Boolean(actual.source || actual.path)
  const explicitlyVerified = result.verified === true || source.verified === true
  const reasons = []
  if (!hasReference) reasons.push('缺少参考截图')
  if (!hasActual) reasons.push('缺少实现截图')
  if (buildAvailable !== true) reasons.push(buildAvailable === false ? '缺少编译/运行环境' : '未检测编译/运行环境')
  const explicitStatusVerified = ['verified', 'passed', 'success'].includes(explicitStatus)
  if (diffPercent === null && !explicitlyVerified && !explicitStatusVerified) reasons.push('尚未完成差异比较')
  const explicitEvidence = (explicitlyVerified || explicitStatusVerified) && hasReference && hasActual && buildAvailable === true
  const isError = explicitStatus === 'error' || explicitStatus === 'failed' || explicitStatus === 'fail'
  const isVerified = !isError && (explicitEvidence || (diffPercent !== null && hasReference && hasActual && buildAvailable === true))
  const threshold = percentFrom(first(result.threshold, source.threshold, globalThreshold, 3))
  const status = isError ? 'error' : !isVerified ? 'unverified' : diffPercent !== null && diffPercent > (threshold ?? 3) ? 'needs-fix' : 'ok'
  const rawFindings = first(result.findings, result.differences, diff?.findings, diff?.differences)
  const boxFindings = asArray(first(result.boxes, diff?.boxes)).map((value) => {
    const box = isObject(value) ? value : {}
    return { ...box, description: first(box.description, box.label, box.impl, box.design, '差异区域'), area: first(box.area, box.x !== undefined ? `${box.x}, ${box.y}, ${box.w} × ${box.h}` : '') }
  })
  const findings = [...(Array.isArray(rawFindings) ? rawFindings : rawFindings ? [rawFindings] : []), ...boxFindings].map(normalizeFinding)
  return {
    id,
    title,
    sourcePath: sourcePathOf(source, index),
    route: routeOf(source),
    shots,
    reference,
    actual,
    difference,
    diffPercent,
    threshold,
    findings,
    status,
    reasons,
    statusText: isError ? text(first(result.message, result.error, source.error), '比较失败') : status === 'needs-fix' ? '需修正' : isVerified ? (diffPercent === null ? '已验证' : '通过') : '未验证',
    buildAvailable,
    note: text(first(result.note, result.message, result.error, source.note, source.error)),
  }
}

function dataSource(context) {
  const candidates = [
    context?.handoff,
    context?.handoffDocument,
    context?.document,
    context?.data?.handoff,
    context?.data?.handoffDocument,
    context?.data?.document,
    context?.state?.handoff,
    context?.state?.document,
    context?.data,
    context?.state,
    context,
  ]
  return candidates.find(isObject) || {}
}

function initialModel(context) {
  const source = dataSource(context)
  const nestedDocument = [source.document, source.handoff, source.handoffDocument, context?.document, context?.handoffDocument].find((value) => isObject(value) && (Array.isArray(value.screens) || isObject(value.project) || isObject(value.design)))
  const document = nestedDocument || source
  const project = isObject(document.project) ? document.project : {}
  const environment = isObject(context?.environment) ? context.environment : (isObject(source.environment) ? source.environment : {})
  const buildAvailable = first(environment.buildAvailable, environment.available, context?.buildAvailable, source.buildAvailable)
  const rawResults = first(context?.results, context?.comparisons, source.results, source.comparisons, document.results)
  const resultMap = normalizeResults(rawResults)
  const threshold = percentFrom(first(context?.threshold, source.threshold, 3))
  const rawScreens = first(context?.screens, context?.rows, document.screens, source.screens, source.rows, [])
  const screens = asArray(rawScreens).map((screen, index) => normalizeScreen(screen, index, resultMap, buildAvailable, threshold))
  const directories = asArray(first(context?.directories, context?.recentDirectories, source.directories)).filter((item) => typeof item === 'string')
  return {
    title: text(first(document.title, source.title, context?.title), '设计交接'),
    target: targetId(first(context?.target, context?.framework, project.target, source.target, source.framework)),
    directory: text(first(context?.directory, context?.destination, context?.dest, project.destination, source.destination)),
    projectName: text(first(project.name, source.projectName)),
    kind: text(first(document.design?.kind, source.kind, context?.kind), 'web'),
    designSize: formatSize(document.design?.size || source.design?.size || source.size),
    screens,
    directories,
    buildAvailable,
    buildLabel: text(first(environment.label, environment.name, source.buildLabel), buildAvailable === false ? '不可用' : buildAvailable === true ? '可用' : '未检测'),
    threshold,
  }
}

function resolveCallback(context, names) {
  const containers = [context, context?.callbacks, context?.actions, context?.handlers]
  for (const container of containers) {
    if (!isObject(container)) continue
    for (const name of names) if (typeof container[name] === 'function') return container[name]
  }
  return null
}

function createElement(doc, tag, className, content) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (content !== undefined && content !== null) node.textContent = String(content)
  return node
}

function append(parent, ...children) {
  children.forEach((child) => { if (child) parent.append(child) })
  return parent
}

function imageAllowed(source) {
  if (!source) return false
  try {
    const protocol = new URL(source, 'http://handoff.local').protocol
    if (protocol === 'data:') return /^data:image\/(?:png|jpe?g|gif|webp);/i.test(source)
    return ['http:', 'https:', 'blob:', 'file:'].includes(protocol)
  } catch { return false }
}

function setImage(image, shot, alt) {
  if (!shot?.source || !imageAllowed(shot.source)) return false
  image.src = shot.source
  image.alt = alt
  image.loading = 'lazy'
  image.decoding = 'async'
  return true
}

function clearNode(node) {
  while (node.firstChild) node.removeChild(node.firstChild)
}

function statusClass(status) {
  return status === 'ok' ? 'is-ok' : status === 'error' ? 'is-error' : ''
}

function classNames(...values) {
  return values.filter(Boolean).join(' ')
}

function statusText(status) {
  return status === 'ok' ? '已比较' : status === 'error' ? '失败' : status === 'needs-fix' ? '需修正' : '未验证'
}

function createPreview(doc, shot, label, missingText, onUnavailable = null) {
  const figure = createElement(doc, 'figure', 'handoff-ui__preview')
  const caption = createElement(doc, 'figcaption')
  append(caption, createElement(doc, 'span', '', label), createElement(doc, 'span', 'handoff-ui__preview-size', shot?.size || '未提供尺寸'))
  const frame = createElement(doc, 'div', 'handoff-ui__preview-frame')
  const image = doc.createElement('img')
  if (setImage(image, shot, label)) {
    image.addEventListener('error', () => {
      clearNode(frame)
      const placeholder = createElement(doc, 'div', 'handoff-ui__preview-placeholder')
      append(placeholder, createElement(doc, 'strong', '', '截图无法加载'), createElement(doc, 'span', '', '请确认文件路径或图片地址可访问'))
      frame.append(placeholder)
      onUnavailable?.()
    })
    frame.append(image)
  } else {
    const placeholder = createElement(doc, 'div', 'handoff-ui__preview-placeholder')
    append(placeholder, createElement(doc, 'strong', '', missingText), createElement(doc, 'span', '', '当前结果标记为未验证'))
    frame.append(placeholder)
  }
  append(figure, caption, frame)
  return figure
}

function dispatch(root, doc, name, detail) {
  try {
    const EventClass = doc.defaultView?.CustomEvent || globalThis.CustomEvent
    if (EventClass) root.dispatchEvent(new EventClass(name, { detail, bubbles: false }))
  } catch {}
}

function callbackPayload(model, selectedScreen = null) {
  return {
    target: model.target,
    framework: model.target,
    directory: model.directory,
    destination: model.directory,
    dest: model.directory,
    projectName: model.projectName,
    screenId: selectedScreen?.id || null,
    screen: selectedScreen ? { id: selectedScreen.id, title: selectedScreen.title, sourcePath: selectedScreen.sourcePath, route: selectedScreen.route } : null,
    screens: model.screens.map((screen) => ({ id: screen.id, title: screen.title, sourcePath: screen.sourcePath, route: screen.route })),
    screenIds: model.screens.map((screen) => screen.id),
  }
}

function isQueuedActionResponse(result) {
  if (!isObject(result)) return false
  const keys = Object.keys(result)
  return keys.length === 3
    && keys.includes('status')
    && keys.includes('accepted')
    && keys.includes('service')
    && result.status === 'queued'
    && result.accepted === true
    && result.service === 'ai-session'
}

function mergeActionResult(model, result, payload) {
  if (!isObject(result)) return
  const response = isObject(result.data) ? result.data : result
  const data = isObject(response.r)
    ? { ...response.r, screenId: first(response.screenId, payload?.screenId) }
    : { ...response }
  if (payload?.action !== 'generate' && diffPercentFrom(data) !== null) data.verified = true
  const document = isObject(data.document) ? data.document : isObject(data.handoff) ? data.handoff : data
  const project = isObject(document.project) ? document.project : {}
  if (typeof data.target === 'string') model.target = targetId(data.target)
  if (typeof data.directory === 'string') model.directory = data.directory
  if (typeof data.destination === 'string') model.directory = data.destination
  if (typeof data.dest === 'string') model.directory = data.dest
  if (typeof project.target === 'string') model.target = targetId(project.target)
  if (typeof project.destination === 'string') model.directory = project.destination
  if (typeof data.buildAvailable === 'boolean') model.buildAvailable = data.buildAvailable
  if (typeof data.threshold === 'number') model.threshold = percentFrom(data.threshold)
  const documentScreens = asArray(document.screens)
  const incomingResults = first(data.screenResults, data.comparisons)
  const incomingScreens = documentScreens.length ? documentScreens : asArray(first(data.screens, data.rows))
  if (incomingScreens.length) {
    const map = normalizeResults(incomingResults || incomingScreens)
    model.screens = incomingScreens.map((screen, index) => {
      const incoming = isObject(screen) ? screen : {}
      const key = text(first(incoming.id, incoming.screenId, incoming.key, incoming.name, incoming.title), String(index))
      const result = incomingResults ? (map.get(key) || map.get(String(index)) || {}) : (isObject(incoming.result) ? incoming.result : incoming)
      return normalizeScreen({ ...incoming, result }, index, map, model.buildAvailable, model.threshold)
    })
  } else if (incomingResults && model.screens.length) {
    const map = normalizeResults(incomingResults)
    model.screens = model.screens.map((screen, index) => normalizeScreen({
      id: screen.id,
      title: screen.title,
      sourcePath: screen.sourcePath,
      route: screen.route,
      screenshots: screen.shots,
      result: map.get(screen.id) || map.get(String(index)) || {},
    }, index, map, model.buildAvailable, model.threshold))
  } else {
    const resultScreenId = text(first(data.screenId, payload?.screenId))
    const index = model.screens.findIndex((screen) => screen.id === resultScreenId)
    if (index >= 0) {
      const current = model.screens[index]
      model.screens[index] = normalizeScreen({
        id: current.id,
        title: current.title,
        sourcePath: current.sourcePath,
        route: current.route,
        screenshots: current.shots,
        result: data,
      }, index, new Map([[current.id, data]]), model.buildAvailable, model.threshold)
    }
  }
}

function renderTargetStep(doc, model, onChange, disabled = false) {
  const step = createElement(doc, 'div', 'handoff-ui__step')
  const body = createElement(doc, 'div', 'handoff-ui__step-body')
  append(body, createElement(doc, 'span', 'handoff-ui__step-label', '1. 选择项目框架'))
  const grid = createElement(doc, 'div', 'handoff-ui__target-grid')
  grid.setAttribute('role', 'radiogroup')
  grid.setAttribute('aria-label', '项目框架')
  TARGETS.forEach((target) => {
    const item = createElement(doc, 'div', 'handoff-ui__target')
    const id = `handoff-target-${target.id}-${model.instanceId}`
    const input = doc.createElement('input')
    input.type = 'radio'
    input.name = `handoff-target-${model.instanceId}`
    input.id = id
    input.value = target.id
    input.checked = model.target === target.id
    input.disabled = disabled
    input.addEventListener('change', () => { if (input.checked) onChange(target.id) })
    const label = doc.createElement('label')
    label.htmlFor = id
    input.setAttribute('aria-label', `${target.label}，${target.detail}`)
    label.title = target.detail
    label.append(createElement(doc, 'span', 'handoff-ui__target-name', target.label))
    append(item, input, label)
    grid.append(item)
  })
  append(body, grid)
  append(step, body)
  return step
}

function renderDirectoryStep(doc, model, onInput, disabled = false) {
  const step = createElement(doc, 'div', 'handoff-ui__step')
  const body = createElement(doc, 'div', 'handoff-ui__step-body')
  const label = createElement(doc, 'label', 'handoff-ui__step-label', '2. 填写目标目录')
  const field = createElement(doc, 'div', 'handoff-ui__field')
  const wrap = createElement(doc, 'div', 'handoff-ui__input-wrap')
  const input = doc.createElement('input')
  input.className = 'handoff-ui__input'
  input.id = `handoff-destination-${model.instanceId}`
  label.htmlFor = input.id
  input.type = 'text'
  input.value = model.directory
  input.disabled = disabled
  input.placeholder = '例如：src/pages'
  input.autocomplete = 'off'
  input.spellcheck = false
  input.setAttribute('aria-label', '目标目录')
  if (model.directories.length) {
    const listId = `handoff-directory-list-${model.instanceId}`
    input.setAttribute('list', listId)
    const list = doc.createElement('datalist')
    list.id = listId
    model.directories.forEach((directory) => { const option = doc.createElement('option'); option.value = directory; list.append(option) })
    body.append(list)
  }
  input.addEventListener('input', () => onInput(input.value))
  append(wrap, input)
  append(field, label, wrap)
  append(body, field)
  append(step, body)
  return step
}

function renderChecklist(doc, model, selectedIndex, selectScreen, busy, onCompare, openProject) {
  const card = createElement(doc, 'section', 'handoff-ui__card handoff-ui__card--checklist')
  const head = createElement(doc, 'div', 'handoff-ui__section-head')
  head.append(createElement(doc, 'h2', '', '交接清单'))
  if (model.screens.length && onCompare && !['lvgl', 'qml'].includes(model.target)) {
    const compare = createElement(doc, 'button', 'handoff-ui__secondary', busy === 'compare' ? '比较中…' : '比较全部页面')
    compare.type = 'button'
    compare.dataset.action = 'compare'
    compare.disabled = Boolean(busy)
    compare.addEventListener('click', onCompare)
    head.append(compare)
  }
  card.append(head)
  if (!model.screens.length) {
    const empty = createElement(doc, 'div', 'handoff-ui__empty', '还没有页面。请先打开项目中的网页，再逐页核对。')
    if (openProject) {
      const open = createElement(doc, 'button', 'handoff-ui__secondary', '去项目打开网页')
      open.type = 'button'
      open.disabled = Boolean(busy)
      open.addEventListener('click', openProject)
      empty.append(open)
    }
    card.append(empty)
    return card
  }
  const checked = model.screens.filter((screen) => screen.status === 'ok').length
  const pending = model.screens.filter((screen) => screen.status === 'unverified').length
  const issues = model.screens.length - checked - pending
  const summary = createElement(doc, 'div', 'handoff-ui__summary')
  ;[[model.screens.length, '页面'], [checked, '通过'], [pending, '未验证'], [issues, '待处理']].forEach(([value, label]) => {
    const stat = createElement(doc, 'span', 'handoff-ui__stat')
    append(stat, createElement(doc, 'strong', '', value), createElement(doc, 'span', '', label))
    summary.append(stat)
  })
  card.append(summary)
  const tabs = createElement(doc, 'div', 'handoff-ui__screen-tabs')
  tabs.setAttribute('role', 'group')
  tabs.setAttribute('aria-label', '选择页面查看报告')
  model.screens.forEach((screen, index) => {
    const button = createElement(doc, 'button', `handoff-ui__screen-tab${index === selectedIndex ? ' is-selected' : ''}`)
    button.type = 'button'
    button.setAttribute('aria-pressed', String(index === selectedIndex))
    button.dataset.screenId = screen.id
    button.disabled = Boolean(busy)
    button.addEventListener('click', () => selectScreen(index))
    const meta = createElement(doc, 'span', 'handoff-ui__screen-tab-meta')
    const status = screen.status === 'ok' ? '通过' : statusText(screen.status)
    const route = screen.route && screen.route !== '—' ? `${screen.route} · ` : ''
    const diff = screen.diffPercent === null ? '' : ` · ${screen.diffPercent.toFixed(2)}% 差异`
    append(meta, createElement(doc, 'span', classNames('handoff-ui__check-dot', statusClass(screen.status))), createElement(doc, 'span', '', `${route}${status}${diff}`))
    append(button, createElement(doc, 'span', 'handoff-ui__screen-tab-title', screen.title), meta)
    tabs.append(button)
  })
  card.append(tabs)
  return card
}

function renderLocalComparison(doc, state) {
  const card = createElement(doc, 'section', 'handoff-ui__local-compare')
  const head = createElement(doc, 'div', 'handoff-ui__local-compare-head')
  const copy = createElement(doc, 'div')
  append(copy, createElement(doc, 'h4', '', '本机图片对比'), createElement(doc, 'p', '', '用当前安全预览 PNG 对比本机 PNG/JPEG，不代表实机验收。'))
  head.append(copy)
  card.append(head)
  if (!state.capable) {
    card.append(createElement(doc, 'p', 'handoff-ui__capability-note', state.capabilityMessage))
    return card
  }
  const controls = createElement(doc, 'div', 'handoff-ui__local-compare-controls')
  const inputId = `handoff-local-image-${state.instanceId}`
  const input = doc.createElement('input')
  input.className = 'handoff-ui__local-file'
  input.id = inputId
  input.type = 'file'
  input.disabled = Boolean(state.busy || state.globalBusy)
  input.accept = 'image/png,image/jpeg'
  input.setAttribute('aria-label', '选择本机 PNG 或 JPEG 图片')
  input.addEventListener('change', () => state.onPick(input.files?.[0] || null))
  const label = createElement(doc, 'label', 'handoff-ui__local-file-label', state.busy === 'pick' ? '读取中…' : '选择本机图片')
  label.htmlFor = inputId
  const fileName = createElement(doc, 'span', 'handoff-ui__local-file-name', state.fileName || '尚未选择图片')
  const compare = createElement(doc, 'button', 'handoff-ui__secondary handoff-ui__local-compare-button', state.busy === 'compare' ? '比较中…' : '比较当前安全画面')
  compare.type = 'button'
  compare.dataset.action = 'compare-local'
  compare.disabled = Boolean(state.busy || state.globalBusy) || !state.localFrame
  compare.setAttribute('aria-label', '比较当前安全预览 PNG 与所选本机图片')
  compare.addEventListener('click', state.onCompare)
  append(controls, input, label, fileName, compare)
  card.append(controls)
  if (state.message) {
    const message = createElement(doc, 'p', 'handoff-ui__local-compare-message', state.message)
    message.dataset.kind = state.messageKind || 'warning'
    message.setAttribute('role', state.messageKind === 'error' ? 'alert' : 'status')
    card.append(message)
  }
  if (state.resultText) {
    const result = createElement(doc, 'div', 'handoff-ui__local-compare-result')
    result.setAttribute('role', 'status')
    append(result, createElement(doc, 'strong', '', '真实像素差异结果：'), createElement(doc, 'span', '', ` ${state.resultText}`))
    card.append(result)
  }
  if (state.localFrame && state.safeShot) {
    const previews = createElement(doc, 'div', 'handoff-ui__local-compare-previews')
    previews.append(createPreview(doc, state.safeShot, '当前安全预览 PNG', '安全预览 PNG 尚未生成'))
    previews.append(createPreview(doc, state.localShot, '用户选择的本机图片', '本机图片尚未选择'))
    if (state.differenceSource) {
      previews.append(createPreview(doc, { source: state.differenceSource, size: state.safeShot.size }, '像素差异图', '未生成差异图'))
    }
    card.append(previews)
  }
  return card
}

function renderReport(doc, model, screen, busy, onCompare, localComparison, refresh) {
  const card = createElement(doc, 'section', 'handoff-ui__card handoff-ui__report')
  const heading = createElement(doc, 'div', 'handoff-ui__report-heading')
  const copy = createElement(doc, 'div')
  append(copy, createElement(doc, 'h3', '', screen.title), createElement(doc, 'p', '', screen.diffPercent !== null || screen.status === 'ok' ? '页面报告' : '尚无可验证结果'))
  const actions = createElement(doc, 'div', 'handoff-ui__report-actions')
  const badge = createElement(doc, 'span', classNames('handoff-ui__badge', statusClass(screen.status)))
  append(badge, createElement(doc, 'span', '', '●'), createElement(doc, 'span', '', screen.statusText))
  const isEmbeddedTarget = model.target === 'lvgl' || model.target === 'qml'
  append(actions, badge)
  if (isEmbeddedTarget) {
    actions.append(createElement(doc, 'span', 'handoff-ui__capability-note', '手机端不提供桌面热比较。'))
  } else if (onCompare) {
    const compareButton = createElement(doc, 'button', 'handoff-ui__secondary', busy === 'compare' ? '比较中…' : '比较此页')
    compareButton.type = 'button'
    compareButton.dataset.action = 'compare-screen'
    compareButton.disabled = Boolean(busy)
    compareButton.setAttribute('aria-label', `再次比较 ${screen.title}`)
    compareButton.addEventListener('click', onCompare)
    actions.append(compareButton)
  }
  append(heading, copy, actions)
  card.append(heading)
  if (localComparison?.capable) card.append(renderLocalComparison(doc, localComparison))
  const hasDifferenceImage = Boolean(screen.difference?.source || screen.difference?.path)
  const previews = createElement(doc, 'div', `handoff-ui__preview-grid${hasDifferenceImage ? ' has-difference' : ''}`)
  previews.append(createPreview(doc, screen.reference, '设计参考', '缺少参考截图', () => markUnavailable('reference', '参考截图无法加载')))
  previews.append(createPreview(doc, screen.actual, '实现结果', '缺少实现截图', () => markUnavailable('actual', '实现截图无法加载')))
  if (hasDifferenceImage) previews.append(createPreview(doc, screen.difference, '差异高亮', '缺少差异截图'))
  card.append(previews)
  function markUnavailable(key, message) {
    screen[key].source = ''
    screen[key].path = ''
    screen.status = 'unverified'
    screen.statusText = '未验证'
    if (!screen.reasons.includes(message)) screen.reasons.push(message)
    if (card.isConnected !== false) refresh()
  }
  const summary = createElement(doc, 'div', 'handoff-ui__compare-summary')
  const scoreCard = createElement(doc, 'div', 'handoff-ui__score-card')
  const scoreLine = createElement(doc, 'div', 'handoff-ui__score-line')
  const scoreText = screen.diffPercent === null ? '—' : `${screen.diffPercent.toFixed(2)}%`
  append(scoreLine, createElement(doc, 'strong', '', scoreText), createElement(doc, 'span', '', '像素差异'))
  const track = createElement(doc, 'div', 'handoff-ui__score-track')
  const fill = createElement(doc, 'div', classNames('handoff-ui__score-fill', screen.status === 'ok' && screen.diffPercent !== null && screen.diffPercent <= (screen.threshold ?? 3) ? 'is-ok' : ''))
  const progress = screen.diffPercent === null ? 0 : Math.max(0, Math.min(100, screen.diffPercent))
  fill.style.transform = `scaleX(${progress / 100})`
  fill.setAttribute('aria-hidden', 'true')
  track.setAttribute('role', 'img')
  track.setAttribute('aria-label', screen.diffPercent === null ? '尚无差异数值' : `差异 ${screen.diffPercent.toFixed(2)}%`)
  track.append(fill)
  append(scoreCard, scoreLine, track, createElement(doc, 'div', 'handoff-ui__score-hint', screen.diffPercent === null ? '尚未完成差异比较' : `验收目标 ≤ ${screen.threshold ?? 3}%`))
  const findingCard = createElement(doc, 'div', 'handoff-ui__finding-card')
  findingCard.append(createElement(doc, 'h4', '', '差异报告'))
  const list = createElement(doc, 'ul', 'handoff-ui__finding-list')
  if (!screen.findings.length) {
    list.append(createElement(doc, 'li', 'handoff-ui__finding', screen.status === 'ok' ? '未发现需要单独标注的差异。' : '等待比较结果后显示差异区域。'))
  } else {
    screen.findings.slice(0, 6).forEach((finding) => {
      const item = createElement(doc, `li`, `handoff-ui__finding${finding.severity === 'warning' ? ' is-warning' : ''}`)
      append(item, createElement(doc, 'span', 'handoff-ui__finding-mark'), createElement(doc, 'span', 'handoff-ui__finding-text', finding.text), createElement(doc, 'span', 'handoff-ui__finding-area', finding.area))
      list.append(item)
    })
  }
  findingCard.append(list)
  append(summary, scoreCard, findingCard)
  card.append(summary)
  if (screen.reasons.length || screen.note) {
    const unverified = createElement(doc, 'div', 'handoff-ui__unverified')
    append(unverified, createElement(doc, 'span', 'handoff-ui__unverified-mark', '!'))
    const copyNode = createElement(doc, 'div', 'handoff-ui__unverified-copy')
    append(copyNode, createElement(doc, 'strong', '', screen.status === 'unverified' ? '未验证：' : '比较提示：'), createElement(doc, 'span', '', [...screen.reasons, screen.note].filter(Boolean).join('；') || '结果需要人工确认。'))
    unverified.append(copyNode)
    card.append(unverified)
  }
  const details = createElement(doc, 'details', 'handoff-ui__detail-grid')
  details.append(createElement(doc, 'summary', '', '页面来源与验收说明'))
  const references = model.screens.filter((item) => item.reference.source || item.reference.path).length
  const actuals = model.screens.filter((item) => item.actual.source || item.actual.path).length
  ;[
    ['交接名称', model.title],
    ['设计画幅', model.designSize || '未提供'],
    ['截图数量', `参考 ${references} · 实现 ${actuals}`],
    ['源文件', screen.sourcePath],
    ['目标路由', screen.route],
    ['编译环境', screen.buildAvailable === true ? '可用' : screen.buildAvailable === false ? '缺少' : model.buildLabel],
  ].forEach(([label, value]) => {
    const item = createElement(doc, 'div', 'handoff-ui__detail')
    append(item, createElement(doc, 'span', 'handoff-ui__detail-label', label), createElement(doc, 'span', 'handoff-ui__detail-value', value))
    details.append(item)
  })
  details.append(renderFooter(doc, model))
  card.append(details)
  if (localComparison && !localComparison.capable) card.append(renderLocalComparison(doc, localComparison))
  return card
}

function renderFooter(doc, model) {
  const note = createElement(doc, 'div', 'handoff-ui__footer-note')
  const build = model.target === 'lvgl' || model.target === 'qml'
    ? 'LVGL / QML 桌面热比较未提供；可提交外部截图和可信比较结果供展示，不能视为本机编译验证。'
    : model.buildAvailable === false
      ? '当前缺少编译/运行环境，相关屏幕会明确标记为未验证。'
      : model.buildAvailable === true
        ? '已检测到编译/运行环境；仍需提供截图才能完成差异验证。'
        : '未检测编译/运行环境。缺少截图或环境时，页面会标为未验证。'
  append(note, createElement(doc, 'strong', '', '验收说明：'), createElement(doc, 'span', '', ` ${build}`))
  return note
}

export function mount(root, context = {}) {
  const host = typeof root === 'string' ? globalThis.document?.querySelector(root) : root
  const doc = host?.ownerDocument || globalThis.document
  if (!host || !doc || typeof host.append !== 'function') throw new TypeError('handoff-ui mount 需要一个可挂载的 DOM 元素')
  if (host.querySelector?.('[data-handoff-ui="true"]')) throw new Error('handoff-ui root 已挂载；请先调用上一次 mount 返回的卸载函数')
  const model = initialModel(context)
  model.instanceId = Math.random().toString(36).slice(2, 10)
  let selectedIndex = model.screens.length ? 0 : -1
  let busy = ''
  let disposed = false
  let notice = { message: '', kind: '' }
  const onGenerateCallback = resolveCallback(context, ['onGenerate', 'generate', 'generateHandoff', 'onGenerateHandoff', 'generateCallback'])
  const onCompareCallback = resolveCallback(context, ['onCompare', 'compare', 'compareScreen', 'compareScreens', 'onCompareScreen', 'compareCallback'])
  const inWorkbench = context.panelId === 'handoff'
  const openProject = typeof context.navigate === 'function' && text(context.workspace) && text(context.contextKey)
    ? () => context.navigate('project') : null
  const comparisonScope = comparisonScopeOf(context)
  const localComparison = {
    instanceId: model.instanceId,
    capable: false,
    capabilityMessage: '',
    busy: '',
    fileName: '',
    localFrame: null,
    localShot: null,
    safeFrame: null,
    safeShot: null,
    differenceSource: '',
    resultText: '',
    message: '',
    messageKind: 'warning',
    controller: null,
    generation: 0,
  }
  const style = doc.createElement('style')
  style.dataset.handoffUi = 'true'
  style.textContent = CSS
  const app = createElement(doc, 'div', 'handoff-ui')
  app.dataset.handoffUi = 'true'
  host.append(style, app)

  const selectedScreen = () => selectedIndex >= 0 ? model.screens[selectedIndex] || null : null
  const setLocalMessage = (message, kind = 'warning') => {
    localComparison.message = message
    localComparison.messageKind = kind
  }
  const abortLocalWork = () => {
    localComparison.generation += 1
    localComparison.controller?.abort()
    localComparison.controller = null
    localComparison.busy = ''
  }
  const revokeLocalShot = () => {
    localComparison.localShot?.revoke?.()
    localComparison.localShot = null
  }
  const resetLocalComparison = ({ message = '', kind = 'warning', keepCapability = true, keepLocal = false } = {}) => {
    abortLocalWork()
    if (!keepLocal) {
      revokeLocalShot()
      localComparison.localFrame = null
      localComparison.fileName = ''
    }
    localComparison.safeFrame = null
    localComparison.safeShot = null
    localComparison.differenceSource = ''
    localComparison.resultText = ''
    localComparison.message = message
    localComparison.messageKind = kind
    if (!keepCapability) localComparison.capable = false
  }
  const localCapability = (screen) => {
    if (!screen) return '先提供可比较的安全预览画面。'
    if (typeof context.getExportScreens !== 'function' || typeof context.renderPreviewPng !== 'function') {
      return '当前无法生成预览图片，请先打开项目中的网页。'
    }
    if (!comparisonScope || typeof context?.aicode?.context !== 'function') {
      return '无法确认工作区与会话，请重新打开工作台后再试。'
    }
    if (!imageDecodeAvailable(doc)) return '当前设备不支持 PNG/JPEG 像素解码，无法比较。'
    return ''
  }
  const assertLocalActive = (signal, generation) => {
    if (disposed || signal?.aborted || generation !== localComparison.generation) throw new Error('图片比较已取消或交接页面已关闭。')
  }
  const checkpointLocal = async (signal, generation) => {
    assertLocalActive(signal, generation)
    if (!comparisonScope || typeof context?.aicode?.context !== 'function') throw new Error('无法核验当前 workspace、contextKey 与会话，操作已停止。')
    let latest
    try { latest = await context.aicode.context.call(context.aicode) } catch (error) {
      assertLocalActive(signal, generation)
      throw new Error('无法核验当前 workspace、contextKey 与会话，操作已停止。', { cause: error })
    }
    assertLocalActive(signal, generation)
    if (!sameComparisonScope(comparisonScope, comparisonScopeOf(latest))) throw new Error('当前 workspace、contextKey 或会话已变化，操作已停止。')
  }
  const readSafeFrame = async (screen, signal, generation) => {
    await checkpointLocal(signal, generation)
    let rawScreens
    try { rawScreens = await context.getExportScreens.call(context) } catch (error) {
      assertLocalActive(signal, generation)
      throw new Error(`无法读取当前安全画面：${text(error?.message, '宿主返回错误')}`, { cause: error })
    }
    assertLocalActive(signal, generation)
    const screens = safeScreensFrom(rawScreens)
    const current = screens.find((item) => item.id === screen.id)
    if (!current) throw new Error('所选安全画面已变化，请重新选择。')
    const dataUrl = await context.renderPreviewPng.call(context, current.id, signal)
    assertLocalActive(signal, generation)
    const decoded = bytesFromPngDataUrl(dataUrl)
    if (decoded.width !== current.width || decoded.height !== current.height) throw new Error('安全 PNG 尺寸与当前画面不一致，已停止比较。')
    const frame = await decodeImageBytes(decoded.bytes, 'image/png', doc, { signal })
    assertLocalActive(signal, generation)
    await checkpointLocal(signal, generation)
    let latestScreens
    try { latestScreens = await context.getExportScreens.call(context) } catch (error) {
      assertLocalActive(signal, generation)
      throw new Error(`无法确认当前安全画面：${text(error?.message, '宿主返回错误')}`, { cause: error })
    }
    assertLocalActive(signal, generation)
    await checkpointLocal(signal, generation)
    const latest = safeScreensFrom(latestScreens).find((item) => item.id === screen.id)
    if (!latest || latest.width !== current.width || latest.height !== current.height) throw new Error('安全画面在渲染期间已变化，未执行比较。')
    return {
      frame,
      shot: { source: dataUrl, size: `${latest.width} × ${latest.height}`, label: '当前安全预览 PNG' },
      screen: latest,
    }
  }
  const onPickLocalImage = async (file) => {
    if (disposed || busy) return
    const capabilityMessage = localCapability(selectedScreen())
    if (capabilityMessage) {
      resetLocalComparison({ message: capabilityMessage })
      render()
      return
    }
    resetLocalComparison()
    const generation = localComparison.generation
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    localComparison.controller = controller
    localComparison.busy = 'pick'
    render()
    try {
      const image = await readLocalImage(file, doc, { signal: controller?.signal })
      assertLocalActive(controller?.signal, generation)
      await checkpointLocal(controller?.signal, generation)
      localComparison.fileName = image.fileName
      localComparison.localFrame = image.frame
      localComparison.localShot = { source: image.source, size: `${image.width} × ${image.height}`, label: '用户选择的本机图片', revoke: image.revoke }
      localComparison.message = `已读取 ${image.fileName}（${formatByteCount(image.bytes.length)}，${image.width} × ${image.height}）；点击“比较当前安全画面”开始真实像素比较。`
      localComparison.messageKind = 'success'
      localComparison.controller = null
      localComparison.busy = ''
      render()
    } catch (error) {
      if (disposed || generation !== localComparison.generation) return
      localComparison.controller = null
      localComparison.busy = ''
      revokeLocalShot()
      localComparison.localFrame = null
      localComparison.fileName = ''
      setLocalMessage(`本机图片不可用：${text(error?.message, '读取失败')}`, 'error')
      render()
    }
  }
  const onCompareLocalImage = async () => {
    if (disposed || busy || localComparison.busy) return
    const screen = selectedScreen()
    const capabilityMessage = localCapability(screen)
    if (capabilityMessage) {
      resetLocalComparison({ message: capabilityMessage })
      render()
      return
    }
    if (!localComparison.localFrame) {
      setLocalMessage('请先主动选择一张 PNG 或 JPEG 图片。', 'warning')
      render()
      return
    }
    resetLocalComparison({ keepCapability: true, keepLocal: true })
    const generation = localComparison.generation
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    localComparison.controller = controller
    localComparison.busy = 'compare'
    render()
    try {
      const safe = await readSafeFrame(screen, controller?.signal, generation)
      assertLocalActive(controller?.signal, generation)
      const output = compareDecodedFrames(safe.frame, localComparison.localFrame, { pixelThreshold: 0 })
      assertLocalActive(controller?.signal, generation)
      localComparison.safeFrame = safe.frame
      localComparison.safeShot = safe.shot
      localComparison.resultText = formatImageCompareResult(output)
      localComparison.differenceSource = output.result?.status === 'compared'
        ? createDifferenceDataUrl(safe.frame, localComparison.localFrame, output.result, doc)
        : ''
      localComparison.fileName = localComparison.fileName || '本机图片'
      localComparison.message = output.result?.status === 'compared'
        ? `已完成真实像素比较：当前安全预览 PNG 对比 ${localComparison.fileName}。${localComparison.differenceSource ? '' : '当前设备无法生成差异图，但下方统计仍来自实际像素。'}`
        : '图片未生成差异统计；请按下方提示处理格式或尺寸问题。'
      localComparison.messageKind = output.result?.status === 'compared' ? 'success' : 'warning'
      localComparison.controller = null
      localComparison.busy = ''
      render()
    } catch (error) {
      if (disposed || generation !== localComparison.generation) return
      localComparison.controller = null
      localComparison.busy = ''
      localComparison.safeFrame = null
      localComparison.safeShot = null
      localComparison.differenceSource = ''
      localComparison.resultText = ''
      setLocalMessage(`本机图片比较失败：${text(error?.message, '比较失败')}`, 'error')
      render()
    }
  }
  localComparison.capable = !localCapability(selectedScreen())
  localComparison.capabilityMessage = localCapability(selectedScreen()) || ''
  localComparison.globalBusy = ''
  localComparison.onPick = onPickLocalImage
  localComparison.onCompare = onCompareLocalImage
  const hydrateSafeScreens = async () => {
    if (disposed || model.screens.length || typeof context.getExportScreens !== 'function' || typeof context.renderPreviewPng !== 'function'
      || !comparisonScope || typeof context?.aicode?.context !== 'function' || !imageDecodeAvailable(doc)) return
    const generation = localComparison.generation
    try {
      await checkpointLocal(undefined, generation)
      const rawScreens = await context.getExportScreens.call(context)
      assertLocalActive(undefined, generation)
      await checkpointLocal(undefined, generation)
      const safeScreens = safeScreensFrom(rawScreens)
      if (busy || model.screens.length || !safeScreens.length) return
      model.screens = safeScreens.map((screen, index) => normalizeScreen({
        id: screen.id,
        title: screen.title,
        width: screen.width,
        height: screen.height,
        source: { path: `安全预览 PNG：${screen.id}` },
        route: '安全预览',
      }, index, new Map(), model.buildAvailable, model.threshold))
      selectedIndex = 0
      localComparison.capable = true
      localComparison.capabilityMessage = ''
      render()
    } catch (error) {
      if (disposed || generation !== localComparison.generation) return
      localComparison.capable = false
      localComparison.capabilityMessage = `安全画面不可用：${text(error?.message, '无法读取当前安全画面')}`
      render()
    }
  }
  const notifyChange = (field) => {
    const callback = resolveCallback(context, ['onChange', 'onStateChange', 'change'])
    if (!callback) return
    try { callback({ field, ...callbackPayload(model, selectedScreen()) }) } catch {}
  }
  const selectScreen = (index) => {
    if (busy || localComparison.busy || disposed || index < 0 || index >= model.screens.length) return
    if (index === selectedIndex) {
      app.querySelector('.handoff-ui__report')?.scrollIntoView?.({ block: 'nearest' })
      return
    }
    selectedIndex = index
    resetLocalComparison({ message: '', kind: 'warning' })
    const capabilityMessage = localCapability(selectedScreen())
    localComparison.capable = !capabilityMessage
    localComparison.capabilityMessage = capabilityMessage
    render()
    app.querySelector('.handoff-ui__screen-tab[aria-pressed="true"]')?.focus?.({ preventScroll: true })
    app.querySelector('.handoff-ui__report-heading')?.scrollIntoView?.({ block: 'nearest' })
  }
  const runAction = async (action, event) => {
    if (busy || localComparison.busy || disposed) return
    if (inWorkbench && (action === 'generate' ? !onGenerateCallback || !model.screens.length : !onCompareCallback)) return
    const screen = selectedScreen()
    resetLocalComparison({ message: '', kind: 'warning' })
    const capabilityMessage = localCapability(screen)
    localComparison.capable = !capabilityMessage
    localComparison.capabilityMessage = capabilityMessage
    const callback = action === 'generate' ? onGenerateCallback : onCompareCallback
    if (action !== 'generate' && (model.target === 'lvgl' || model.target === 'qml')) {
      notice = { message: 'LVGL / QML 需要桌面编译与渲染环境；当前手机端不提供热比较。该屏仍标记为未验证。', kind: 'warning' }
      render()
      return
    }
    const payload = callbackPayload(model, action === 'compare-screen' ? screen : action === 'compare' ? screen : null)
    payload.action = action
    if (event?.currentTarget?.dataset?.screenId) payload.screenId = event.currentTarget.dataset.screenId
    busy = action === 'generate' ? 'generate' : 'compare'
    notice = { message: '', kind: '' }
    render()
    dispatch(host, doc, action === 'generate' ? 'handoff:generate' : 'handoff:compare', payload)
    if (!callback) {
      busy = ''
      notice = { message: '已发出请求，未收到结果。请在项目中核对。', kind: 'warning' }
      render()
      return
    }
    try {
      const result = await callback(payload)
      if (disposed) return
      if (isQueuedActionResponse(result)) {
        busy = ''
        notice = { message: '已提交到当前AiCode会话，等待AI完成；本面板尚无新交接报告', kind: 'info' }
        render()
        return
      }
      const report = isObject(result?.data) ? result.data : result
      if (result === false || result?.ok === false || result?.accepted === false || result?.status === 'error' || report?.error) {
        throw new Error(text(report?.error || result?.message, '未收到成功确认，请稍后重试。'))
      }
      const pageList = first(report?.document?.screens, report?.handoff?.screens, report?.screens, report?.rows)
      const comparisons = first(report?.comparisons, report?.screenResults)
      const received = asArray(pageList).length || (isObject(comparisons) && Object.keys(comparisons).length) || asArray(comparisons).length
        || (action !== 'generate' && diffPercentFrom(report?.r || report || {}) !== null)
      if (!received || result?.status === 'queued' || report?.status === 'queued') {
        busy = ''
        notice = { message: '尚未收到新的逐页报告，当前清单没有更新。', kind: 'warning' }
        render()
        return
      }
      mergeActionResult(model, result, payload)
      if (!model.screens.length) selectedIndex = -1
      else if (selectedIndex < 0 || selectedIndex >= model.screens.length) selectedIndex = 0
      const capabilityMessage = localCapability(selectedScreen())
      localComparison.capable = !capabilityMessage
      localComparison.capabilityMessage = capabilityMessage
      busy = ''
      notice = { message: action === 'generate' ? '交接已生成，逐屏结果已刷新。' : '比较完成，报告已刷新。', kind: 'success' }
      render()
    } catch (error) {
      if (disposed) return
      busy = ''
      notice = { message: `${action === 'generate' ? '生成失败' : '比较失败'}：${text(error?.message, '操作未完成，请稍后重试。')}`, kind: 'error' }
      render()
    }
  }
  const destinationText = () => {
    const target = targetOf(model.target)
    return `${target.label} · ${target.detail} · ${model.directory || '目录未指定'}`
  }
  const render = () => {
    if (disposed) return
    const oldList = app.querySelector('.handoff-ui__screen-tabs')
    const previousScroll = oldList?.scrollTop
    const detailWasOpen = app.querySelector('.handoff-ui__detail-grid')?.open
    const directoryEditing = doc.activeElement?.className === 'handoff-ui__input' && app.contains?.(doc.activeElement)
    const caret = directoryEditing ? doc.activeElement.selectionStart : 0
    localComparison.globalBusy = busy
    const pending = busy || localComparison.busy
    const blocked = Boolean(pending)
    clearNode(app)
    const shell = createElement(doc, 'div', 'handoff-ui__shell')
    const layout = createElement(doc, 'div', 'handoff-ui__layout')
    const setup = createElement(doc, 'section', 'handoff-ui__card handoff-ui__card--setup')
    setup.append(renderTargetStep(doc, model, (value) => {
      model.target = value
      notice = { message: '', kind: '' }
      notifyChange('target')
      render()
      app.querySelector('.handoff-ui__target input:checked')?.focus?.({ preventScroll: true })
    }, blocked))
    setup.append(renderDirectoryStep(doc, model, (value) => {
      model.directory = value
      notifyChange('directory')
      const destinationLabel = app.querySelector('.handoff-ui__destination-label')
      if (destinationLabel) destinationLabel.textContent = destinationText()
    }, blocked))
    setup.append(createElement(doc, 'p', 'handoff-ui__destination-label', destinationText()))
    const assistant = inWorkbench && Boolean(onGenerateCallback)
    const generate = createElement(doc, 'button', 'handoff-ui__primary', busy === 'generate'
      ? assistant ? '发送中…' : '生成中…'
      : assistant ? '发给助手生成交接清单' : '生成交接清单')
    generate.type = 'button'
    generate.dataset.action = 'generate'
    generate.disabled = blocked || (inWorkbench && (!onGenerateCallback || !model.screens.length))
    generate.addEventListener('click', (event) => runAction('generate', event))
    const helper = inWorkbench && !onGenerateCallback
      ? '请从有效会话打开工作台，才能把交接请求发给助手。'
      : assistant ? model.screens.length
        ? `将目标与 ${model.screens.length} 页清单发到当前会话。发送不代表已生成或写入项目。`
        : '打开网页后可请求助手生成交接清单。'
        : '请求生成清单，不会自动写入目标目录。'
    setup.append(createElement(doc, 'p', 'handoff-ui__helper', helper), generate)
    const noticeNode = createElement(doc, 'div', 'handoff-ui__notice', notice.message)
    if (notice.kind) noticeNode.dataset.kind = notice.kind
    noticeNode.setAttribute('role', notice.kind === 'error' ? 'alert' : 'status')
    setup.append(noticeNode)
    const main = createElement(doc, 'div', 'handoff-ui__main')
    const canCompare = !inWorkbench || Boolean(onCompareCallback)
    main.append(renderChecklist(doc, model, selectedIndex, selectScreen, pending, canCompare ? (event) => runAction('compare', event) : null, openProject))
    if (selectedScreen()) {
      main.append(renderReport(doc, model, selectedScreen(), pending, canCompare ? (event) => runAction('compare-screen', event) : null, localComparison, render))
    } else if (localComparison.capabilityMessage && typeof context.getExportScreens === 'function') {
      main.append(createElement(doc, 'p', 'handoff-ui__capability-note', localComparison.capabilityMessage))
    }
    append(layout, setup, main)
    shell.append(layout)
    app.append(shell)
    const list = app.querySelector('.handoff-ui__screen-tabs')
    if (list && previousScroll) list.scrollTop = previousScroll
    const details = app.querySelector('.handoff-ui__detail-grid')
    if (details && detailWasOpen) details.open = true
    if (directoryEditing && !blocked) {
      const input = app.querySelector('.handoff-ui__input')
      input?.focus?.({ preventScroll: true })
      input?.setSelectionRange?.(caret, caret)
    }
  }
  render()
  void hydrateSafeScreens()
  return () => {
    if (disposed) return
    disposed = true
    abortLocalWork()
    revokeLocalShot()
    style.remove()
    app.remove()
  }
}

export { TARGETS as FRAMEWORK_OPTIONS }
export default mount
