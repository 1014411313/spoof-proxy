const CATEGORIES = Object.freeze([
  Object.freeze({ id: 'materials', label: '素材' }),
  Object.freeze({ id: 'photos', label: '照片' }),
  Object.freeze({ id: 'icons', label: '图标' }),
  Object.freeze({ id: 'styles', label: '风格' }),
  Object.freeze({ id: 'fonts', label: '字体' }),
  Object.freeze({ id: 'components', label: '组件' }),
  Object.freeze({ id: 'templates', label: '模板' }),
])

const CATEGORY_ALIASES = new Map([
  ['material', 'materials'], ['materials', 'materials'], ['素材', 'materials'], ['材质', 'materials'],
  ['photo', 'photos'], ['photos', 'photos'], ['image', 'photos'], ['images', 'photos'], ['照片', 'photos'], ['图片', 'photos'],
  ['icon', 'icons'], ['icons', 'icons'], ['图标', 'icons'],
  ['style', 'styles'], ['styles', 'styles'], ['embedded-style', 'styles'], ['风格', 'styles'],
  ['font', 'fonts'], ['fonts', 'fonts'], ['字体', 'fonts'],
  ['component', 'components'], ['components', 'components'], ['motion', 'components'], ['组件', 'components'],
  ['template', 'templates'], ['templates', 'templates'], ['frame', 'templates'], ['模板', 'templates'],
])
const CATEGORY_BY_ID = new Map(CATEGORIES.map((category) => [category.id, category]))
const CATEGORY_HINTS = new Map([
  ['object', '实物 抠图'], ['texture', '材质 纹理'], ['art', '艺术品 画作'],
  ['embedded-style', '嵌入式'], ['motion', '动效'], ['frame', '外框'],
  ['outline', '线框'], ['regular', '常规'], ['bold', '粗线'], ['filled', '实心'], ['fill', '实心'],
  ['hardware', '硬件'], ['environment', '环境'], ['safety', '安全'], ['controls', '控制'], ['workspace', '工作区'],
  ['hotel', '酒店 民宿'], ['food', '美食'], ['drink', '饮品'], ['fitness', '健身'], ['beauty', '美容'],
  ['fashion', '时尚'], ['education', '教育'], ['scenery', '风景'],
  ['sans', '无衬线'], ['serif', '衬线'], ['display', '标题'], ['hand', '手写'], ['mono', '等宽'],
])
const COLOR_LABELS = [
  ['bg', '背景'], ['surface', '卡片'], ['text', '正文'], ['primary', '主色'], ['accent', '强调色'],
  ['muted', '次要文字'], ['line', '分隔线'], ['on', '主色上文字'], ['link', '链接'],
]
const CALLBACKS = {
  template: ['onUseAsTemplate', 'onUseTemplate', 'onTemplate'],
  reference: ['onUseAsReferenceImage', 'onUseReferenceImage', 'onReferenceImage'],
  conversation: ['onAddToConversation', 'onAddAssetToConversation', 'onAddToChat'],
}
const STYLE_ID = 'dsa-assets-ui-styles'
const MAX_PREVIEW_DATA_URL_LENGTH = 2_000_000
const DATA_PREFIX = /^data:image\/(png|webp|jpeg|svg\+xml);base64,/
const SVG_SHAPE = /<\/?(?:svg|g|path|rect|circle|ellipse|line|polyline|polygon)\b(?:\s+(?:viewBox|width|height|color|fill|fill-rule|opacity|stroke|stroke-width|stroke-linecap|stroke-linejoin|d|x|y|x1|x2|y1|y2|rx|ry|cx|cy|r|points)=(?:"[\w,. #%-]+"|'[\w,. #%-]+'))*\s*\/?>/g
let mountId = 0

const CSS = `
.dsa, .dsa * { box-sizing: border-box; min-width: 0; }
.dsa {
  --dsa-gap: var(--ds-gap, 8px);
  --dsa-pad: var(--ds-pad, 12px);
  --dsa-control: var(--ds-control, 44px);
  --dsa-corner: var(--ds-corner, 10px);
  --dsa-caption: var(--ds-caption, 12px);
  --dsa-text: var(--text, #eff2f5);
  --dsa-muted: var(--text-muted, #bbc4d0);
  --dsa-border: var(--line, #39424a);
  --dsa-surface: var(--surface, #202326);
  --dsa-soft: var(--surface-muted, #181a1d);
  --dsa-accent: var(--accent, #8cb8ff);
  --dsa-success: var(--success, #72d6a0);
  --dsa-danger: var(--danger, #ff939d);
  width: 100%;
  color: var(--dsa-text);
  background: var(--bg, #121416);
  font: 400 var(--ds-body, 13px)/1.5 var(--font, system-ui, sans-serif);
  overflow-wrap: anywhere;
}
.dsa [hidden] { display: none; }
.dsa :where(button, input, select) { color: inherit; font: inherit; -webkit-tap-highlight-color: transparent; }
.dsa :where(button, select, label) { cursor: pointer; }
.dsa :disabled { opacity: .56; cursor: not-allowed; }
.dsa :focus-visible { outline: 2px solid var(--focus, var(--dsa-accent)); outline-offset: 2px; }
.dsa-shell { width: 100%; max-width: 1180px; margin-inline: auto; padding: var(--dsa-pad); }
.dsa-browse { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--dsa-gap); }
.dsa-intro, .dsa-note, .dsa-state-copy { margin: 0; color: var(--dsa-muted); font-size: var(--dsa-caption); }
.dsa-toolbar { display: grid; grid-template-columns: minmax(0, 1fr) minmax(94px, 8em); gap: var(--dsa-gap); }
.dsa-search, .dsa-select, .dsa-button, .dsa-category-button {
  min-height: var(--dsa-control); padding: 6px 10px; border: 1px solid var(--dsa-border);
  border-radius: var(--dsa-corner); background: var(--dsa-surface);
}
.dsa-search { width: 100%; cursor: text; }
.dsa-search::placeholder { color: var(--dsa-muted); opacity: 1; }
.dsa-select { font-size: var(--dsa-caption); padding-inline: 7px; }
.dsa-categories { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 4px; margin: 0; padding: 0; list-style: none; }
.dsa-category-button { display: inline-flex; align-items: center; justify-content: center; width: 100%; gap: 4px; padding-inline: 2px; color: var(--dsa-muted); border-color: transparent; background: transparent; }
.dsa-category-button[aria-pressed="true"] { font-weight: 700; color: var(--dsa-accent); background: var(--accent-soft, #233953); border-color: var(--dsa-accent); }
.dsa-category-count { font-size: var(--dsa-caption); font-variant-numeric: tabular-nums; }
.dsa-results-heading { display: flex; flex-wrap: wrap; align-items: center; gap: 4px var(--dsa-gap); scroll-margin-top: 72px; }
.dsa-results-label { flex: 1 1 auto; margin: 0; color: var(--dsa-muted); font-size: var(--dsa-caption); font-weight: 500; }
.dsa-offline-toggle { display: inline-flex; align-items: center; min-height: var(--dsa-control); gap: 5px; padding: 0 4px; font-size: var(--dsa-caption); }
.dsa-check { width: 17px; height: 17px; margin: 0; accent-color: var(--dsa-accent); }
.dsa-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 168px), 1fr)); gap: var(--dsa-gap); }
.dsa-grid[data-category="icons"] { grid-template-columns: repeat(auto-fill, minmax(min(100%, 112px), 1fr)); }
.dsa-preview-trigger {
  display: flex; flex-direction: column; width: 100%; height: 100%; padding: 0; text-align: left;
  background: var(--dsa-surface); border: 1px solid var(--dsa-border); border-radius: var(--dsa-corner);
}
.dsa-thumb, .dsa-dialog-preview { display: flex; align-items: center; justify-content: center; width: 100%; background: var(--dsa-soft); }
.dsa-thumb { position: relative; aspect-ratio: 8 / 5; border-radius: calc(var(--dsa-corner) - 1px) calc(var(--dsa-corner) - 1px) 0 0; }
.dsa-thumb-image, .dsa-thumb .dsa-swatches { position: absolute; inset: 0; display: flex; width: 100%; height: 100%; object-fit: contain; border-radius: inherit; }
.dsa-thumb[data-kind="photos"] img { object-fit: cover; }
.dsa-thumb[data-kind="icons"] img, .dsa-dialog-preview[data-kind="icons"] img { color-scheme: light; background: #f4f6f8; }
.dsa-thumb[data-kind="icons"] img { padding: 14%; }
.dsa-swatches span { flex: 1 1 0; }
.dsa-swatches span:first-child { border-top-left-radius: inherit; }
.dsa-swatches span:last-child { border-top-right-radius: inherit; }
.dsa-card-body { display: grid; align-content: start; flex: 1 1 auto; gap: 4px; width: 100%; padding: var(--dsa-gap); }
.dsa-card-top { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 2px 4px; color: var(--dsa-muted); font-size: var(--dsa-caption); }
.dsa-offline-mark { color: var(--dsa-success); }
.dsa-card-title, .dsa-card-description { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.dsa-card-title { font-weight: 650; }
.dsa-card-description { color: var(--dsa-muted); font-size: var(--dsa-caption); }
.dsa-pagebar { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: var(--dsa-gap); margin-top: var(--dsa-pad); }
.dsa-page-status { font-size: var(--dsa-caption); color: var(--dsa-muted); font-variant-numeric: tabular-nums; }
.dsa-button { font-weight: 600; }
.dsa-button-primary { color: var(--on-accent, #101820); background: var(--dsa-accent); border-color: var(--dsa-accent); }
.dsa button:hover:not(:disabled) { border-color: var(--dsa-accent); }
.dsa-empty, .dsa-state { display: grid; justify-items: center; align-content: center; min-height: 164px; gap: var(--dsa-gap); padding: var(--dsa-pad); text-align: center; }
.dsa-state-title, .dsa-dialog-title { margin: 0; font-size: var(--ds-title, 16px); line-height: 1.4; }
.dsa-error .dsa-state-title, .dsa-action-status[data-kind="error"] { color: var(--dsa-danger); }
.dsa-dialog-backdrop {
  position: fixed; z-index: 9999; inset: var(--dsa-dialog-viewport-top, 0px) 0 auto;
  height: var(--dsa-dialog-viewport-height, 100vh); display: grid; place-items: center;
  grid-template-columns: minmax(0, 1fr); padding: 16px; background: rgba(4, 8, 15, .62);
}
.dsa-dialog {
  width: min(100%, 660px); max-height: calc(var(--dsa-dialog-viewport-height, 100vh) - 32px);
  overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch;
  background: var(--dsa-surface); border: 1px solid var(--dsa-border); border-radius: var(--dsa-corner);
}
.dsa-dialog-head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--dsa-gap); position: sticky; top: 0; z-index: 1; padding: var(--dsa-gap); border-bottom: 1px solid var(--dsa-border); background: var(--dsa-surface); }
.dsa-dialog-head .dsa-button { padding-inline: 8px; font-size: var(--dsa-caption); }
.dsa-close { margin-left: auto; min-width: var(--dsa-control); }
.dsa-dialog-content { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--dsa-gap); padding: var(--dsa-pad); }
.dsa-dialog-preview { border-radius: var(--dsa-corner); }
.dsa-dialog-preview img { display: block; width: 100%; height: auto; max-height: min(52vh, 440px); object-fit: contain; border-radius: inherit; }
.dsa-dialog-preview[data-kind="icons"] img { height: min(34vh, 220px); padding: 24px; }
.dsa-palette { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 112px), 1fr)); gap: var(--dsa-gap); }
.dsa-color { display: flex; gap: 6px; align-items: center; font-size: var(--dsa-caption); }
.dsa-color i { flex: 0 0 26px; height: 32px; border-radius: 6px; border: 1px solid var(--dsa-border); }
.dsa-color code { display: block; color: var(--dsa-muted); }
.dsa-dialog-description { margin: 0; white-space: pre-wrap; }
.dsa-actions { display: flex; gap: var(--dsa-gap); flex-wrap: wrap; }
.dsa-actions .dsa-button { flex: 1 1 auto; }
.dsa-action-status { margin: 0; font-size: var(--dsa-caption); color: var(--dsa-success); }
.dsa-action-status:empty { display: none; }
.dsa-details { display: grid; grid-template-columns: 4em minmax(0, 1fr); gap: 6px var(--dsa-gap); margin: 0; padding-top: var(--dsa-pad); border-top: 1px solid var(--dsa-border); font-size: var(--dsa-caption); }
.dsa-details dt { color: var(--dsa-muted); }
.dsa-details dd { margin: 0; }
@media (max-width: 760px) {
  .dsa-categories { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .dsa-grid { grid-template-columns: repeat(auto-fill, minmax(min(100%, 132px), 1fr)); }
}
@media (max-width: 420px) {
  .dsa-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .dsa-grid[data-category="icons"] { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .dsa-grid[data-category="icons"] .dsa-card-body { padding: 6px; }
  .dsa-grid[data-category="icons"] .dsa-pill { display: none; }
  .dsa-dialog-backdrop { padding: 8px; }
  .dsa-dialog { max-height: calc(var(--dsa-dialog-viewport-height, 100vh) - 16px); }
}
@media (max-width: 360px) {
  .dsa-category-count { display: none; }
  .dsa-dialog-head { gap: 4px; }
  .dsa-toolbar { grid-template-columns: minmax(0, 1fr) 92px; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .dsa *, .dsa-dialog-backdrop * { scroll-behavior: auto !important; }
}
`

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function textValue(value) {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim()
  return ''
}

function firstText(...values) {
  for (const value of values) {
    const text = textValue(value)
    if (text) return text
  }
  return ''
}

function searchKey(value) {
  return value.normalize('NFKC').toLocaleLowerCase().trim()
}

function categoryOf(item) {
  for (const value of [item.type, item.category, item.kind]) {
    const id = CATEGORY_ALIASES.get(textValue(value).toLowerCase())
    if (id) return id
  }
  return 'other'
}

function safePreview(value) {
  if (typeof value !== 'string' || value.length > MAX_PREVIEW_DATA_URL_LENGTH) return ''
  const prefix = DATA_PREFIX.exec(value)
  if (!prefix) return ''
  const body = value.slice(prefix[0].length)
  if (body.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) return ''
  try {
    const header = atob(body.slice(0, 16))
    if (prefix[1] === 'png') return header.startsWith('\x89PNG\r\n\x1a\n') ? value : ''
    if (prefix[1] === 'jpeg') return header.startsWith('\xff\xd8\xff') ? value : ''
    if (prefix[1] === 'webp') return header.startsWith('RIFF') && header.slice(8) === 'WEBP' ? value : ''
    if (body.length > 65536) return ''
    const svg = atob(body).trim().replace(/ xmlns=("http:\/\/www\.w3\.org\/2000\/svg"|'http:\/\/www\.w3\.org\/2000\/svg')/, '')
    if (!/^<svg\b/.test(svg) || !svg.endsWith('</svg>') || svg.replace(SVG_SHAPE, '').trim()) return ''
    return value
  } catch {
    return ''
  }
}

function styleColors(item) {
  if (!isRecord(item.c)) return []
  return COLOR_LABELS.map(([key, label]) => ({ label, color: textValue(item.c[key]) }))
    .filter(({ color }) => /^#(?:[a-f\d]{3}|[a-f\d]{6}|[a-f\d]{8})$/i.test(color))
}

function normalizeItem(original, index) {
  const item = isRecord(original.raw) ? { ...original.raw, ...original } : original
  const category = categoryOf(item)
  const label = CATEGORY_BY_ID.get(category)?.label || '其他'
  const id = firstText(item.id) || `asset-${index + 1}`
  const title = firstText(item.zh, item.alt, item.title, item.name, item.family, item.en, item.id) || '未命名素材'
  const description = firstText(item.dzh, item.look, item.desc, item.nzh, item.description, item.summary, item.desc_en)
  const note = textValue(item.nzh)
  const tags = Array.isArray(item.tags) ? item.tags.map(textValue).filter(Boolean) : []
  const keywords = Array.isArray(item.keywords) ? item.keywords.map(textValue) : []
  const fits = Array.isArray(item.fits) ? item.fits.flat().map(textValue) : []
  const hex = Array.isArray(item.hex) ? item.hex.map(textValue) : []
  const author = item.source
  const source = isRecord(author) ? firstText(author.name, author.title, author.author, author.label, author.organization) : textValue(author)
  const sourceUrl = firstText(item.sourceUrl, author?.url)
  const terms = item.license ?? item.licence ?? item.licenseName
  const licenseText = isRecord(terms) ? firstText(terms.name, terms.title, terms.label, terms.spdx, terms.identifier) : textValue(terms)
  const license = /^(?:NOT_DECLARED(?:_.*)?|NOASSERTION|UNKNOWN|未注明|未知)$/i.test(licenseText) ? '' : licenseText
  const licenseUrl = firstText(item.licenseUrl, terms?.url)
  const offline = (item.offline ?? item.isOffline ?? item.offlineAvailable) === true
  const image = item.preview || item.thumbnail || item.cover || item.image || item.previewUrl || item.thumbnailUrl || item.imageUrl
  const preview = safePreview(isRecord(image) ? image.src || image.url : image)
  const colors = category === 'styles' ? styleColors(item) : []
  const hints = [item.type, item.kind, item.weight, item.cat, item.theme].map((key) => CATEGORY_HINTS.get(key)).filter(Boolean)
  const search = searchKey([
    title, description, note, id, category, label, title + label, license || '未注明许可', source, sourceUrl,
    item.title, item.name, item.family, item.zh, item.alt, item.en, item.nameEn, item.altEn, item.description,
    item.desc, item.desc_en, item.den, item.nen, item.hint, item.look, item.type, item.set, item.weight,
    item.theme, item.kind, item.cat, item.category, item.lang, ...hints, ...keywords, ...tags, ...fits, ...hex,
    ...colors.flatMap(({ label, color }) => [label, color]),
  ].map(textValue).join(' '))
  return {
    id, title, description, note, category, label, license, licenseUrl, source, sourceUrl, tags, offline, preview,
    colors, search, variant: [textValue(item.set), CATEGORY_HINTS.get(item.weight)].filter(Boolean).join(' · '), raw: original,
  }
}

function catalogItems(entries) {
  const seen = new Set()
  const nextRank = new Map()
  const items = []
  entries.forEach((entry, index) => {
    if (!isRecord(entry)) return
    const item = normalizeItem(entry, index)
    const key = `${item.category}:${item.id}`
    if (seen.has(key)) return
    seen.add(key)
    const priority = item.preview || item.colors.length ? 0 : item.offline ? 1 : 2
    const group = priority + item.category
    const rank = nextRank.get(group) || 0
    nextRank.set(group, rank + 1)
    items.push({ ...item, priority, rank })
  })
  return items.sort((a, b) => a.priority - b.priority || a.rank - b.rank || Number(!!b.preview) - Number(!!a.preview))
}

function element(doc, tag, className, label) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (label !== undefined) node.textContent = label
  return node
}

function addStyle(doc) {
  if (doc.getElementById(STYLE_ID)) return
  const style = doc.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  ;(doc.head || doc.documentElement).append(style)
}

function bindDialogViewport(backdrop, doc) {
  const view = doc.defaultView
  const viewport = view?.visualViewport
  const update = () => {
    const height = Number(viewport?.height || view?.innerHeight)
    if (!Number.isFinite(height) || height <= 0) return
    const offsetTop = Number(viewport?.offsetTop || 0)
    backdrop.style.setProperty('--dsa-dialog-viewport-height', `${height}px`)
    backdrop.style.setProperty('--dsa-dialog-viewport-top', `${Number.isFinite(offsetTop) ? offsetTop : 0}px`)
  }
  update()
  viewport?.addEventListener?.('resize', update)
  viewport?.addEventListener?.('scroll', update)
  view?.addEventListener?.('resize', update)
  view?.addEventListener?.('orientationchange', update)
  return () => {
    viewport?.removeEventListener?.('resize', update)
    viewport?.removeEventListener?.('scroll', update)
    view?.removeEventListener?.('resize', update)
    view?.removeEventListener?.('orientationchange', update)
  }
}

function stateFrom(context) {
  let value = context
  try {
    if (typeof context.getState === 'function') value = context.getState()
    else if (typeof context.getItems === 'function') value = context.getItems()
  } catch (error) { return { status: 'error', error } }
  if (Array.isArray(value)) return { status: 'success', items: value }
  if (!isRecord(value)) return { status: 'success', items: [] }
  const items = [value.items, value.assets, value.resources, value.directory, value.entries].find(Array.isArray) || []
  const status = value.status === 'loading' || value.loading === true
    ? 'loading'
    : value.status === 'error' || value.error ? 'error' : 'success'
  return { status, items, error: value.error }
}

function safeCall(context, names) {
  for (const name of names) {
    if (typeof context[name] === 'function') return context[name].bind(context)
    if (isRecord(context.callbacks) && typeof context.callbacks[name] === 'function') return context.callbacks[name].bind(context.callbacks)
  }
  return null
}

function isGeneratedPhoto(item) {
  return item.category === 'photos' && /^(hotel|food|drink|fitness|beauty|fashion|education|scenery)-\d+$/.test(item.id)
}

function availability(item) {
  if (item.preview && isGeneratedPhoto(item)) return 'AI 示意图'
  if (item.colors.length) return '可看配色'
  if (item.preview) return item.offline ? '本地预览' : '仅预览'
  return '仅供参考'
}

function previewNote(item) {
  if (item.preview) {
    if (isGeneratedPhoto(item)) return '这是 AI 生成的示意图，不是实拍照片。'
    if (item.category === 'components') return '这里只展示静态预览，不播放动效。'
    if (item.category === 'fonts') return '这里展示的是字体样张，不会安装字体。'
    return '这里展示的是预览图，不会导入原文件。'
  }
  if (item.colors.length) return '下方是这套风格的实际配色。'
  const resource = { photos: '照片原图', materials: '素材原图', fonts: '字体文件', icons: '图标文件', templates: '模板文件', components: '可播放的组件' }[item.category]
  return resource ? `这里没有${resource}，文字说明仅供参考。` : '这里只有文字说明，仅供参考。'
}

export function mount(root, context = {}) {
  const host = typeof root === 'string' ? globalThis.document?.querySelector(root) : root
  if (!host || !host.ownerDocument || !isRecord(context)) throw new TypeError('assets-ui mount 需要 DOM 容器和上下文对象')
  const doc = host.ownerDocument
  addStyle(doc)
  const instance = ++mountId
  const configuredPageSize = Number(context.pageSize)
  const pageSize = Number.isInteger(configuredPageSize) && configuredPageSize > 0 ? Math.min(configuredPageSize, 100) : 12
  const compareNames = new Intl.Collator('zh-Hans', { numeric: true }).compare
  const retry = safeCall(context, ['onRetry'])
  let disposed = false
  let unsubscribe = null
  let snapshot = null
  let items = []
  let filtered = []
  let page = 1
  let category = 'all'
  let query = ''
  let composing = false
  let modal = null
  const visibleCards = new Map()

  function button(label, key, className = 'dsa-button') {
    const node = element(doc, 'button', className, label)
    node.type = 'button'
    node.disabled = context.disabled === true
    node.dataset.focusKey = key
    return node
  }

  function select(key, label, options) {
    const field = element(doc, 'select', 'dsa-select')
    field.disabled = context.disabled === true
    field.dataset.focusKey = key
    field.setAttribute('aria-label', label)
    for (const [value, title] of options) {
      const option = element(doc, 'option', '', title)
      option.value = value
      field.append(option)
    }
    field.value = options[0][0]
    field.addEventListener('change', updateResults)
    return field
  }

  const app = element(doc, 'section', 'dsa')
  app.setAttribute('aria-label', textValue(context.title) || '设计素材')
  const shell = element(doc, 'div', 'dsa-shell')
  const stateSlot = element(doc, 'div')
  const browse = element(doc, 'div', 'dsa-browse')
  const toolbar = element(doc, 'div', 'dsa-toolbar')
  const search = element(doc, 'input', 'dsa-search')
  search.type = 'search'
  search.placeholder = '搜名称、用途或颜色'
  search.setAttribute('aria-label', '搜索素材名称、说明、颜色、标签、许可或来源')
  search.disabled = context.disabled === true
  search.dataset.focusKey = 'search'
  const searchChanged = () => {
    if (query === search.value) return
    query = search.value
    updateResults()
  }
  search.addEventListener('compositionstart', () => { composing = true })
  search.addEventListener('compositionend', () => { composing = false; searchChanged() })
  search.addEventListener('input', (event) => { if (!composing && !event.isComposing) searchChanged() })
  const sort = select('sort', '素材排序', [['featured', '有图优先'], ['name', '按名称'], ['category', '按分类']])
  toolbar.append(search, sort)
  const categories = element(doc, 'ul', 'dsa-categories')
  categories.setAttribute('aria-label', '素材分类')
  const tabs = [{ id: 'all', label: '全部' }, ...CATEGORIES].map(({ id, label }) => {
    const tab = button(undefined, `category-${id}`, 'dsa-category-button')
    const count = element(doc, 'span', 'dsa-category-count')
    tab.append(element(doc, 'span', '', label), count)
    tab.addEventListener('click', () => { category = id; updateResults() })
    const row = element(doc, 'li')
    row.append(tab)
    categories.append(row)
    return { id, label, tab, count }
  })
  const heading = element(doc, 'div', 'dsa-results-heading')
  const total = element(doc, 'h2', 'dsa-results-label')
  total.setAttribute('aria-live', 'polite')
  total.tabIndex = -1
  const offlineLabel = element(doc, 'label', 'dsa-offline-toggle')
  const offline = element(doc, 'input', 'dsa-check')
  offline.type = 'checkbox'
  offline.disabled = context.disabled === true
  offline.dataset.focusKey = 'offline-filter'
  offline.setAttribute('aria-label', '只看本地可用的素材')
  offline.addEventListener('change', updateResults)
  offlineLabel.append(offline, element(doc, 'span', '', '仅本地'))
  const license = select('license-filter', '按许可筛选', [['all', '全部许可'], ['known', '已注明许可'], ['unknown', '未注明许可']])
  heading.append(total, offlineLabel, license)
  const results = element(doc, 'div', 'dsa-results')
  if (textValue(context.description)) browse.append(element(doc, 'p', 'dsa-intro', textValue(context.description)))
  browse.append(toolbar, categories, heading, results)
  shell.append(stateSlot, browse)
  app.append(shell)
  host.append(app)

  function updateResults() {
    if (disposed || snapshot?.status !== 'success') return
    page = 1
    const words = searchKey(query).split(/[\s，、,]+/).filter(Boolean)
    const counts = new Map()
    const matching = items.filter((item) => {
      if (offline.checked && !item.offline) return false
      if (license.value === 'known' && !item.license) return false
      if (license.value === 'unknown' && item.license) return false
      if (!words.every((word) => item.search.includes(word))) return false
      counts.set(item.category, (counts.get(item.category) || 0) + 1)
      return true
    })
    for (const { id, label, tab, count } of tabs) {
      count.textContent = String(id === 'all' ? matching.length : counts.get(id) || 0)
      tab.setAttribute('aria-label', `${label}，${count.textContent} 项`)
      tab.setAttribute('aria-pressed', String(id === category))
    }
    filtered = category === 'all' ? matching : matching.filter((item) => item.category === category)
    if (sort.value === 'name') filtered.sort((a, b) => compareNames(a.title, b.title))
    if (sort.value === 'category') filtered.sort((a, b) => compareNames(a.label, b.label) || compareNames(a.title, b.title))
    total.textContent = `共 ${filtered.length} 项`
    renderPage()
  }

  function renderPage() {
    visibleCards.clear()
    if (!filtered.length) {
      const empty = renderState('没有找到匹配的素材', '换个词试试，或清除筛选条件。', 'empty')
      const clear = button('清除搜索和筛选', 'clear-filters')
      clear.addEventListener('click', () => {
        search.value = query = ''
        category = license.value = 'all'
        offline.checked = false
        updateResults()
        search.focus()
      })
      empty.append(clear)
      results.replaceChildren(empty)
      return
    }
    const grid = element(doc, 'div', 'dsa-grid')
    grid.setAttribute('role', 'list')
    grid.dataset.category = category
    const start = (page - 1) * pageSize
    filtered.slice(start, start + pageSize).forEach((item, offset) => grid.append(renderCard(item, start + offset)))
    const pages = Math.ceil(filtered.length / pageSize)
    results.replaceChildren(grid)
    if (pages > 1) results.append(pager(page, pages, false, (next) => {
      page = next
      renderPage()
      total.focus({ preventScroll: true })
      heading.scrollIntoView?.({ block: 'start' })
    }))
  }

  function pager(current, count, preview, change) {
    const bar = element(doc, 'nav', preview ? 'dsa-dialog-head' : 'dsa-pagebar')
    bar.setAttribute('aria-label', preview ? '切换预览' : '素材翻页')
    const previous = button(preview ? '上一个' : '上一页', preview ? 'modal-prev' : 'page-prev')
    const next = button(preview ? '下一个' : '下一页', preview ? 'modal-next' : 'page-next')
    previous.disabled = previous.disabled || current <= 1
    next.disabled = next.disabled || current >= count
    previous.addEventListener('click', () => change(current - 1))
    next.addEventListener('click', () => change(current + 1))
    const status = element(doc, 'span', 'dsa-page-status', preview ? `${current} / ${count}` : `第 ${current} / ${count} 页`)
    status.setAttribute('aria-live', 'polite')
    bar.append(previous, status, next)
    return bar
  }

  function previewBlock(item, full, onError) {
    if (!item.preview && !item.colors.length) return null
    const wrap = element(doc, 'span', full ? 'dsa-dialog-preview' : 'dsa-thumb')
    wrap.dataset.kind = item.category
    if (item.preview) {
      const image = element(doc, 'img', full ? '' : 'dsa-thumb-image')
      image.alt = isGeneratedPhoto(item) ? `${item.title} · AI 示意图` : `${item.title}预览`
      image.decoding = 'async'
      image.loading = full ? 'eager' : 'lazy'
      image.addEventListener('error', () => {
        item.preview = ''
        wrap.remove()
        onError()
      }, { once: true })
      image.src = item.preview
      wrap.append(image)
    } else {
      const swatches = element(doc, 'span', 'dsa-swatches')
      for (const { color, label } of item.colors.slice(0, 5)) {
        const swatch = element(doc, 'span')
        swatch.style.backgroundColor = color
        swatch.title = `${label} ${color}`
        swatches.append(swatch)
      }
      wrap.append(swatches)
    }
    return wrap
  }

  function renderCard(item, position) {
    const card = element(doc, 'article', 'dsa-card')
    card.setAttribute('role', 'listitem')
    const open = button(undefined, `preview-${item.id}`, 'dsa-preview-trigger dsa-card-open')
    open.setAttribute('aria-haspopup', 'dialog')
    const status = element(doc, 'span')
    const showAvailability = () => {
      status.textContent = availability(item)
      status.className = item.preview || item.colors.length ? 'dsa-offline-mark' : 'dsa-online-mark'
      const action = item.preview ? '看大图' : '查看详情'
      open.setAttribute('aria-label', `${action}：${item.title}，${item.label}，${status.textContent}`)
    }
    showAvailability()
    const preview = previewBlock(item, false, showAvailability)
    if (preview) open.append(preview)
    const body = element(doc, 'span', 'dsa-card-body')
    const top = element(doc, 'span', 'dsa-card-top')
    top.append(element(doc, 'span', 'dsa-pill', item.label), status)
    body.append(element(doc, 'strong', 'dsa-card-title', item.title), top)
    if (!preview && (item.description || item.variant)) body.append(element(doc, 'span', 'dsa-card-description', item.description || item.variant))
    open.append(body)
    open.addEventListener('click', () => openPreview(position))
    card.append(open)
    visibleCards.set(item, open)
    return card
  }

  function renderState(title, description, kind) {
    const state = element(doc, 'section', kind === 'empty' ? 'dsa-empty' : `dsa-state${kind === 'error' ? ' dsa-error' : ''}`)
    state.setAttribute('role', kind === 'error' ? 'alert' : 'status')
    state.append(element(doc, 'h2', 'dsa-state-title', title), element(doc, 'p', 'dsa-state-copy', description))
    return state
  }

  function renderStatus() {
    if (snapshot.status === 'loading') return renderState('正在加载素材…', '正在读取本机的图片和说明。', 'loading')
    const error = snapshot.error instanceof Error ? snapshot.error.message : textValue(snapshot.error)
    const state = snapshot.status === 'error'
      ? renderState('素材没能加载', /[\u3400-\u9fff]/.test(error) ? error : '无法读取素材目录，请重试。', 'error')
      : renderState('还没有素材', '有了素材，就可以在这里查看和搜索。', 'empty')
    if (retry) {
      const reload = button('重新加载', 'retry', 'dsa-button dsa-button-primary')
      reload.addEventListener('click', async () => {
        if (disposed || reload.disabled) return
        const current = snapshot
        reload.disabled = true
        reload.textContent = '正在加载…'
        try {
          const value = await retry()
          if (disposed || snapshot !== current) return
          if (Array.isArray(value) || isRecord(value)) applySnapshot(value)
          else if (context.getState || context.getItems) applySnapshot()
        } catch (error) {
          if (snapshot === current) applySnapshot({ status: 'error', error })
        } finally {
          reload.disabled = context.disabled === true
          reload.textContent = '重新加载'
        }
      })
      state.append(reload)
    }
    return state
  }

  function closePreview(restoreFocus = true) {
    if (!modal) return false
    const { position, backdrop, unbind } = modal
    modal = null
    unbind()
    backdrop.remove()
    shell.inert = false
    if (restoreFocus) {
      const targetPage = Math.floor(position / pageSize) + 1
      if (page !== targetPage) { page = targetPage; renderPage() }
      const target = visibleCards.get(filtered[position])
      target?.focus({ preventScroll: true })
      target?.scrollIntoView?.({ block: 'nearest' })
    }
    return true
  }

  function openPreview(position) {
    if (disposed || context.disabled === true || position < 0 || position >= filtered.length) return
    closePreview(false)
    const item = filtered[position]
    const backdrop = element(doc, 'div', 'dsa-dialog-backdrop')
    const active = { position, backdrop, unbind: bindDialogViewport(backdrop, doc) }
    modal = active
    const dialog = element(doc, 'section', 'dsa-dialog')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    dialog.setAttribute('aria-labelledby', `dsa-dialog-title-${instance}`)
    dialog.setAttribute('aria-describedby', `dsa-dialog-description-${instance}`)
    backdrop.addEventListener('click', (event) => { if (event.target === backdrop) closePreview() })
    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        event.stopPropagation()
        if (event.key === 'Escape') closePreview()
        else openPreview(position + (event.key === 'ArrowLeft' ? -1 : 1))
        return
      }
      if (event.key !== 'Tab') return
      const focusable = [...dialog.querySelectorAll('button:not(:disabled)')]
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && doc.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first.focus() }
    })
    const head = pager(position + 1, filtered.length, true, (next) => openPreview(next - 1))
    const close = button('关闭', 'modal-close', 'dsa-button dsa-close')
    close.setAttribute('aria-label', '关闭预览')
    close.addEventListener('click', () => closePreview())
    head.append(close)
    const content = element(doc, 'div', 'dsa-dialog-content')
    const title = element(doc, 'h2', 'dsa-dialog-title', item.title)
    title.id = `dsa-dialog-title-${instance}`
    const note = element(doc, 'p', 'dsa-note', previewNote(item))
    note.id = `dsa-dialog-description-${instance}`
    content.append(title)
    if (item.preview) {
      content.append(previewBlock(item, true, () => {
        note.textContent = '预览图没有打开，文字说明仍可供参考。'
        if (modal === active) renderPage()
      }))
    }
    if (item.description) content.append(element(doc, 'p', 'dsa-dialog-description', item.description))
    content.append(note)
    if (item.colors.length) content.append(palette(item.colors))
    appendActions(content, item, active)
    const details = element(doc, 'dl', 'dsa-details')
    const detail = (label, value) => {
      if (value) details.append(element(doc, 'dt', '', label), element(doc, 'dd', '', value))
    }
    detail('分类', item.label)
    detail('样式', item.variant)
    if (item.note !== item.description) detail('使用建议', item.note)
    detail('许可', item.license || '未注明，使用前请先确认许可。')
    detail('许可链接', item.licenseUrl)
    detail('来源', item.source || item.sourceUrl || '未提供')
    if (item.source) detail('来源链接', item.sourceUrl !== item.source ? item.sourceUrl : '')
    detail('标签', item.tags.join('、'))
    content.append(details)
    dialog.append(head, content)
    backdrop.append(dialog)
    app.append(backdrop)
    shell.inert = true
    close.focus({ preventScroll: true })
  }

  function palette(colors) {
    const list = element(doc, 'div', 'dsa-palette')
    for (const { label, color } of colors) {
      const entry = element(doc, 'div', 'dsa-color')
      const swatch = element(doc, 'i')
      swatch.style.backgroundColor = color
      const value = element(doc, 'span', '', label)
      value.append(element(doc, 'code', '', color))
      entry.append(swatch, value)
      list.append(entry)
    }
    return list
  }

  function appendActions(content, item, active) {
    const actions = element(doc, 'div', 'dsa-actions')
    const status = element(doc, 'p', 'dsa-action-status')
    status.setAttribute('role', 'status')
    const buttons = []
    let busy = false
    for (const [key, label] of [['conversation', '发送参考'], ['template', '参考布局'], ['reference', '作为参考图']]) {
      const handler = safeCall(context, CALLBACKS[key])
      if (!handler) continue
      const control = button(label, `action-${key}`, buttons.length ? 'dsa-button' : 'dsa-button dsa-button-primary')
      control.disabled = control.disabled || context.actionsDisabled === true
      buttons.push(control)
      control.addEventListener('click', async () => {
        if (modal !== active || busy || control.disabled || context.disabled || context.actionsDisabled) return
        busy = true
        buttons.forEach((node) => { node.disabled = true })
        status.dataset.kind = 'info'
        status.textContent = '正在提交…'
        try {
          const result = await handler(item.raw)
          if (modal !== active) return
          if (result === false || result?.accepted === false) throw new Error('操作未被接受，请重试。')
          status.dataset.kind = 'success'
          status.textContent = key === 'conversation' ? '已发送素材说明。' : `已提交：${label}`
        } catch (error) {
          if (modal !== active) return
          status.dataset.kind = 'error'
          status.textContent = error instanceof Error ? `操作失败：${error.message}` : '操作失败，请重试。'
        } finally {
          busy = false
          if (modal === active) buttons.forEach((node) => { node.disabled = context.actionsDisabled === true || context.disabled === true })
        }
      })
      actions.append(control)
    }
    if (!buttons.length || context.actionsDisabled) {
      content.append(element(doc, 'p', 'dsa-note', '当前只能查看素材。'))
    } else if (safeCall(context, CALLBACKS.conversation)) {
      content.append(element(doc, 'p', 'dsa-note', '只向当前对话发送素材说明，不附带图片或文件。'))
    }
    if (buttons.length) content.append(actions, status)
  }

  function applySnapshot(next) {
    if (disposed) return
    closePreview(false)
    snapshot = stateFrom(isRecord(next) || Array.isArray(next) ? next : context)
    items = snapshot.status === 'success' ? catalogItems(snapshot.items) : []
    browse.hidden = !items.length
    stateSlot.hidden = !browse.hidden
    app.setAttribute('aria-busy', String(snapshot.status === 'loading'))
    if (browse.hidden) {
      filtered = []
      visibleCards.clear()
      results.replaceChildren()
      stateSlot.replaceChildren(renderStatus())
    } else {
      stateSlot.replaceChildren()
      updateResults()
    }
  }

  applySnapshot()
  if (typeof context.subscribe === 'function') {
    try {
      const result = context.subscribe(applySnapshot)
      if (typeof result === 'function') unsubscribe = result
      else if (result && typeof result.unsubscribe === 'function') unsubscribe = () => result.unsubscribe()
    } catch (error) { applySnapshot({ status: 'error', error }) }
  }

  function cleanup() {
    if (disposed) return
    disposed = true
    closePreview(false)
    try { unsubscribe?.() } catch {}
    if (typeof unregisterBack === 'function') unregisterBack()
    app.remove()
  }
  cleanup.handleBack = () => closePreview()
  const registerBack = safeCall(context, ['registerSystemBackHandler', 'registerBackHandler'])
  const unregisterBack = registerBack?.(cleanup.handleBack)
  return cleanup
}

export { CATEGORIES as ASSET_CATEGORIES }
export default mount
