const STYLE = `
.gallery-ui {
  --gallery-surface: var(--surface,#fff);
  --gallery-soft: var(--surface-muted,#f4f6f8);
  --gallery-border: var(--line,#d6dde5);
  --gallery-border-strong: var(--line-strong,#717d8b);
  --gallery-text: var(--text,#17202a);
  --gallery-muted: var(--text-muted,#465566);
  --gallery-subtle: var(--text-subtle,#536273);
  --gallery-accent: var(--accent,#2458b8);
  --gallery-accent-soft: var(--accent-soft,#e6efff);
  width: 100%; min-width: 0; color: var(--gallery-text); background: var(--bg,#f4f6f8);
  font: var(--ds-body,13px)/1.5 var(--font,system-ui,sans-serif); overflow-wrap: anywhere;
}
.gallery-ui, .gallery-ui *, .gallery-ui *::before, .gallery-ui *::after { box-sizing: border-box; min-width: 0; }
.gallery-ui :is(button,input,select) { font: inherit; color: inherit; min-height: 44px; }
.gallery-ui button, .gallery-ui summary { cursor: pointer; }
.gallery-ui button:disabled { cursor: not-allowed; opacity: .49; }
.gallery-ui button:not(:disabled):active { opacity: .75; }
.gallery-ui :focus-visible { outline: 2px solid var(--gallery-accent); outline-offset: 2px; }
.gallery-ui :is(h2,h3,p) { margin: 0; }
.gallery-ui__shell { display: grid; gap: var(--ds-gap,8px); grid-template-columns: minmax(0,1fr); width: 100%; max-width: 1120px; margin-inline: auto; padding: var(--ds-pad,12px); }
.gallery-ui__header, .gallery-ui__summary { display: flex; gap: 8px; color: var(--gallery-muted); font-size: 12px; }
.gallery-ui__header-state { width: 100%; }
.gallery-ui__header-state[data-kind="error"], .gallery-ui__live[data-kind="error"] { color: var(--danger,#ae3047); }
.gallery-ui__header-state[data-kind="success"], .gallery-ui__live { color: var(--success,#12663f); }
.gallery-ui__tabs { display: grid; grid-template-columns: repeat(5,minmax(0,1fr)); gap: 4px; border-bottom: 1px solid var(--gallery-border); padding-bottom: 6px; }
.gallery-ui .gallery-ui__tab { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 1px 6px; padding: 4px 2px; background: transparent; color: var(--gallery-muted); border: 1px solid transparent; border-radius: 8px; font-weight: 600; line-height: 1.25; }
.gallery-ui .gallery-ui__tab[aria-current="page"] { color: var(--gallery-accent); background: var(--gallery-accent-soft); border-color: currentColor; }
.gallery-ui__tab-count { font-size: 11px; font-variant-numeric: tabular-nums; }
.gallery-ui__toolbar { display: grid; grid-template-columns: minmax(0,1fr) minmax(95px,.45fr); gap: 8px; }
.gallery-ui__field { display: grid; grid-template-columns: auto minmax(0,1fr); gap: 6px; align-items: center; }
.gallery-ui__field-label { color: var(--gallery-muted); font-size: 12px; }
.gallery-ui__input, .gallery-ui__select { width: 100%; padding: 6px 8px; border: 1px solid var(--gallery-border-strong); border-radius: 8px; background: var(--gallery-surface); }
.gallery-ui__input::placeholder { color: var(--gallery-subtle); }
.gallery-ui__count { margin-left: auto; white-space: nowrap; flex: none; font-variant-numeric: tabular-nums; }
.gallery-ui__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 232px), 1fr)); gap: var(--ds-gap,8px); }
.gallery-ui__card { display: flex; flex-direction: column; border: 1px solid var(--gallery-border); border-radius: var(--ds-corner,10px); background: var(--gallery-surface); }
.gallery-ui__preview { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 8px 10px 0; color: var(--gallery-muted); font-size: 11px; }
.gallery-ui .gallery-ui__preview[data-image] { justify-content: center; width: 100%; border: none; border-radius: 9px 9px 0 0; background: var(--gallery-soft); padding: 5px; }
.gallery-ui__preview img { display: block; width: 100%; height: 124px; object-fit: contain; }
.gallery-ui__dialog .gallery-ui__preview img { height: min(30vh,240px); }
.gallery-ui__swatches { display: flex; gap: 4px; }
.gallery-ui__swatch { width: 26px; height: 26px; border: 1px solid var(--gallery-border); border-radius: 6px; }
.gallery-ui__card-body { display: flex; flex: 1; flex-direction: column; gap: 5px; padding: 9px 10px 10px; }
.gallery-ui__card-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.gallery-ui .gallery-ui__card-title { font-size: 14px; line-height: 1.4; }
.gallery-ui__type, .gallery-ui__tag { max-width: 100%; padding: 2px 6px; border-radius: 6px; font-size: 11px; color: var(--gallery-muted); background: var(--gallery-soft); }
.gallery-ui__type { max-width: 43%; }
.gallery-ui__description, .gallery-ui__detail-grid, .gallery-ui__dialog-subtitle { color: var(--gallery-muted); font-size: 12px; }
.gallery-ui__meta, .gallery-ui__meta-row, .gallery-ui__tag-list { display: flex; flex-wrap: wrap; gap: 3px 8px; color: var(--gallery-subtle); font-size: 11px; }
.gallery-ui__meta-row { gap: 3px; }
.gallery-ui__actions, .gallery-ui__dialog-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: auto; padding-top: 3px; }
.gallery-ui .gallery-ui__button, .gallery-ui .gallery-ui__close { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; padding: 6px 9px; border: 1px solid var(--gallery-border); border-radius: 8px; background: var(--gallery-surface); line-height: 1.4; font-weight: 600; overflow-wrap: anywhere; }
.gallery-ui .gallery-ui__button--primary { flex: 1 1 auto; border-color: var(--gallery-accent); color: var(--on-accent,#fff); background: var(--gallery-accent); }
.gallery-ui__empty, .gallery-ui__loading { display: grid; grid-column: 1/-1; justify-items: start; gap: 4px; padding: 12px 0; color: var(--gallery-muted); }
.gallery-ui__empty strong, .gallery-ui__loading strong { color: var(--gallery-text); font-size: 14px; }
.gallery-ui__hint, .gallery-ui__source-help { color: var(--gallery-subtle); font-size: 11px; }
.gallery-ui__dialog-backdrop { position: fixed; z-index: 9999; inset: 0; display: grid; grid-template-columns: minmax(0,1fr); place-items: center; padding: 12px; background: rgba(8,14,22,.60); }
.gallery-ui__dialog { width: min(100%,560px); max-height: calc(100vh - 24px); max-height: calc(100dvh - 24px); overflow: auto; overscroll-behavior: contain; border: 1px solid var(--gallery-border-strong); border-radius: var(--ds-corner,10px); color: var(--gallery-text); background: var(--gallery-surface); }
.gallery-ui__dialog-header { display: flex; justify-content: space-between; gap: 8px; align-items: center; padding: 8px 12px; background: var(--gallery-surface); border-bottom: 1px solid var(--gallery-border); }
.gallery-ui__dialog h2 { font-size: 15px; line-height: 1.4; }
.gallery-ui__close { flex: none; }
.gallery-ui__dialog-content { display: grid; grid-template-columns: minmax(0,1fr); gap: 8px; padding: 12px; }
.gallery-ui__detail-copy { white-space: pre-wrap; }
.gallery-ui__detail-grid { display: grid; grid-template-columns: 62px minmax(0,1fr); gap: 5px 8px; margin: 0; }
.gallery-ui__detail-grid dt { color: var(--gallery-subtle); }
.gallery-ui__detail-grid dd { margin: 0; }
.gallery-ui__dialog summary { min-height: 44px; padding: 11px 0; color: var(--gallery-accent); }
.gallery-ui__data, .gallery-ui__source { width: 100%; max-height: 220px; margin: 0; padding: 9px; border: 1px solid var(--gallery-border); border-radius: 8px; background: var(--gallery-soft); color: var(--gallery-text); font: 12px/1.5 ui-monospace,monospace; white-space: pre-wrap; overflow: auto; }
.gallery-ui__source { display: block; min-height: 175px; max-height: min(56vh,440px); resize: vertical; white-space: pre; user-select: text; }
.gallery-ui__dialog > .gallery-ui__dialog-actions { padding: 0 12px 12px; }
.gallery-ui .gallery-ui__live { margin: 0 12px 8px; font-size: 12px; }
@media (max-width: 600px) {
  .gallery-ui .gallery-ui__tab { flex-direction: column; }
  .gallery-ui__toolbar { grid-template-columns: minmax(0,1fr) minmax(90px,.62fr); }
  .gallery-ui__field { grid-template-columns: minmax(0,1fr); }
  .gallery-ui__field-label { display: none; }
}
@media (max-width: 360px) {
  .gallery-ui__shell { padding: 10px; }
  .gallery-ui .gallery-ui__button { padding-inline: 7px; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .gallery-ui *, .gallery-ui *::before, .gallery-ui *::after { transition: none !important; scroll-behavior: auto !important; }
}
`

export const GALLERY_CATEGORIES = Object.freeze([
  Object.freeze({ id: 'templates', label: '外框结构', note: '查看布局和尺寸，不含外框源码。' }),
  Object.freeze({ id: 'styles', label: '风格', note: '查看配色和风格说明。' }),
  Object.freeze({ id: 'components', label: '动效组件', note: '源码可按需查看或复制，不会执行。' }),
  Object.freeze({ id: 'materials', label: '材质描述', note: '仅有说明，材质图片文件未随包提供。' }),
  Object.freeze({ id: 'photos', label: '照片描述', note: '仅有说明，JPEG 图片文件未随包提供。' }),
])

const CATEGORY_IDS = new Set(GALLERY_CATEGORIES.map(({ id }) => id))
const CATEGORY_BY_ID = new Map(GALLERY_CATEGORIES.map((category) => [category.id, category]))
const TAB_NAMES = { templates: '外框', styles: '风格', components: '组件', materials: '材质', photos: '照片' }

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function text(value, fallback = '') {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value === null || value === undefined) return fallback
  if (Array.isArray(value)) return value.map((entry) => text(entry)).filter(Boolean).join('、') || fallback
  if (isRecord(value)) return text(value.zh || value.name || value.label || value.title || value.id || value.en, fallback)
  return fallback
}

function callbackFrom(context, names) {
  for (const name of names) {
    if (typeof context?.[name] === 'function') return context[name].bind(context)
  }
  for (const bucketName of ['callbacks', 'actions', 'handlers']) {
    const bucket = context?.[bucketName]
    if (!isRecord(bucket)) continue
    for (const name of names) if (typeof bucket[name] === 'function') return bucket[name].bind(bucket)
  }
  return null
}

function first(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '')
}

function normalizeItem(rawValue, category, index) {
  const raw = isRecord(rawValue) ? rawValue : { value: rawValue }
  const id = text(first(raw.id, raw.key, raw.name), `${category}-${index + 1}`).slice(0, 200)
  const title = text(first(raw.title, raw.zh, raw.name, raw.alt, raw.id), `未命名${CATEGORY_BY_ID.get(category)?.label || '资源'}`).slice(0, 300)
  const description = text(first(raw.description, raw.desc, raw.dzh, raw.alt, raw.prompt, raw.look, raw.den), '暂无说明').slice(0, 6000)
  const tags = Array.isArray(raw.tags) ? raw.tags.map((tag) => text(tag).slice(0, 120)).filter(Boolean).slice(0, 80)
    : Array.isArray(raw.keywords) ? raw.keywords.map((tag) => text(tag).slice(0, 120)).filter(Boolean).slice(0, 80) : []
  const source = isRecord(raw.source) ? text(first(raw.source.name, raw.source.author, raw.source.url), '随包目录') : text(first(raw.source, raw.provenance?.upstream), '随包目录')
  const license = text(raw.license).trim()
  return { id, title, description, category, type: text(first(raw.type, raw.kind, CATEGORY_BY_ID.get(category)?.label)), license: !license || license === 'NOT_DECLARED' ? '未注明' : license, source, tags, raw }
}

export function normalizeGalleryCatalog(value) {
  const source = isRecord(value?.catalog) ? value.catalog : isRecord(value?.data) ? value.data : isRecord(value) ? value : {}
  const result = Object.create(null)
  for (const category of GALLERY_CATEGORIES) {
    const list = Array.isArray(source[category.id]) ? source[category.id] : []
    result[category.id] = list.map((item, index) => normalizeItem(item, category.id, index))
  }
  return result
}

function element(tag, className = '', label) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (label !== undefined && label !== null) node.textContent = String(label)
  return node
}

function button(label, action, className = '') {
  const node = element('button', `gallery-ui__button${className ? ` ${className}` : ''}`, label)
  node.type = 'button'
  node.dataset.action = action
  return node
}

const TYPE_NAMES = new Map([
  ['photo', 'AI 示意图'], ['material', '材质'], ['motion', '动效'], ['frame', '外框'], ['style', '风格'], ['embedded-style', '内嵌风格'],
])

function safeColors(item) {
  const colors = item.raw?.c
  if (!isRecord(colors)) return []
  return ['bg', 'surface', 'primary', 'accent', 'text'].map((name) => colors[name]).filter((value) => typeof value === 'string' && /^#[\da-f]{3}(?:[\da-f]{3}|[\da-f]{5})?$/i.test(value)).slice(0, 5)
}

function safeThumbnail(url) {
  if (typeof url !== 'string' || url.length > 180 * 1024) return ''
  const match = /^data:image\/(png|webp);base64,([a-zA-Z0-9+/]{16,}={0,2})$/u.exec(url)
  if (!match || match[2].length % 4) return ''
  const header = atob(match[2].slice(0, 16))
  const valid = match[1] === 'png' ? header.startsWith('\x89PNG\r\n\x1a\n') : header.startsWith('RIFF') && header.endsWith('WEBP')
  return valid ? url : ''
}

function previewNode(item, enlarged = false) {
  const preview = element('div', 'gallery-ui__preview')
  const url = safeThumbnail(item.raw.previewUrl)
  let thumbnail
  if (url) {
    const frame = enlarged ? element('div', 'gallery-ui__preview') : element('button', 'gallery-ui__preview')
    frame.dataset.image = 'true'
    if (!enlarged) {
      frame.type = 'button'
      frame.dataset.action = 'detail'
      frame.dataset.itemId = item.id
      frame.setAttribute('aria-label', `查看“${item.title}”详情`)
    }
    const image = element('img')
    image.alt = `${item.title} · ${item.category === 'photos' ? 'AI 生成示意图，非实拍' : '随包缩略图'}`
    image.loading = enlarged ? 'eager' : 'lazy'
    image.decoding = 'async'
    image.addEventListener('error', () => frame.replaceWith?.(preview), { once: true })
    image.src = url
    frame.append(image)
    thumbnail = frame
  }
  const colors = item.category === 'styles' ? safeColors(item) : []
  if (colors.length) {
    const swatches = element('div', 'gallery-ui__swatches')
    colors.forEach((color, index) => {
      const swatch = element('span', 'gallery-ui__swatch')
      swatch.style.backgroundColor = color
      swatch.setAttribute('role', 'img')
      swatch.setAttribute('aria-label', `随包色板颜色 ${index + 1}：${color}`)
      swatches.append(swatch)
    })
    preview.append(swatches)
    preview.append(element('span', 'gallery-ui__preview-note', '随包颜色令牌'))
  } else {
    const marker = item.category === 'photos' ? '照片文件未随包' : item.category === 'materials' ? '材质文件未随包' : item.category === 'templates' ? '结构元数据' : item.category === 'components' ? '可按 ID 查看源码' : '交互说明随包'
    preview.append(element('span', 'gallery-ui__preview-note', marker))
  }
  return thumbnail || preview
}

function tagList(tags) {
  const wrapper = element('div', 'gallery-ui__tag-list')
  tags.forEach((tag) => wrapper.append(element('span', 'gallery-ui__tag', tag)))
  return wrapper
}

function metaRow(label, value) {
  const row = element('div', 'gallery-ui__meta-row')
  row.append(element('span', 'gallery-ui__meta-label', label), element('span', 'gallery-ui__meta-value', value))
  return row
}

function detailFields(item) {
  const raw = item.raw
  const fields = [
    ['类型', item.type],
    ['许可', item.license],
    ['来源', item.source],
  ]
  if (raw.kind) fields.push(['载体', text(raw.kind)])
  if (raw.style) fields.push(['关联风格', text(raw.style)])
  if (raw.needs) fields.push(['实现方式', text(raw.needs)])
  if (raw.play) fields.push(['交互方式', text(raw.play)])
  if (raw.hint) fields.push(['交互提示', text(raw.hint)])
  if (raw.c && typeof raw.c === 'object') {
    const colorTokens = Object.entries(raw.c).filter(([, color]) => typeof color === 'string' && /^#[\da-f]{3}(?:[\da-f]{3}|[\da-f]{5})?$/i.test(color))
    if (colorTokens.length) fields.push(['颜色令牌', colorTokens.map(([name, color]) => `${name}: ${color}`).join(' · ')])
  }
  if (typeof raw.size === 'number' && (item.category === 'photos' || item.category === 'materials')) fields.push(['原件大小', `${text(raw.size)} 字节`])
  else if (raw.size) fields.push(['画布尺寸', text(raw.size)])
  if (raw.w && raw.h) fields.push(['像素尺寸', `${text(raw.w)} × ${text(raw.h)}`])
  if (raw.files?.length) fields.push(['资源文件', `${raw.files.length} 条清单记录；当前图库适配器未提供文件内容`])
  if (raw.resource?.relativePath) fields.push(['资源映射', `${text(raw.resource.package)} / ${text(raw.resource.relativePath)}（当前未映射到可读取文件）`])
  return fields
}

function makeCard(item, state, canSend, canLoadSource) {
  const card = element('article', 'gallery-ui__card')
  card.dataset.itemId = item.id
  const preview = previewNode(item)
  card.append(preview)
  const body = element('div', 'gallery-ui__card-body')
  const heading = element('div', 'gallery-ui__card-heading')
  heading.append(element('h3', 'gallery-ui__card-title', item.title), element('span', 'gallery-ui__type', TYPE_NAMES.get(item.type) || item.type))
  body.append(heading)
  if (item.description !== item.title) body.append(element('p', 'gallery-ui__description', item.description))
  const meta = element('div', 'gallery-ui__meta')
  meta.append(metaRow('许可', item.license), metaRow('来源', item.source))
  body.append(meta)
  const actions = element('div', 'gallery-ui__actions')
  const details = button('详情', 'detail', 'gallery-ui__button--quiet')
  details.dataset.itemId = item.id
  actions.append(details)
  if (item.category === 'components') {
    const source = button('看源码', 'source', 'gallery-ui__button--quiet')
    source.dataset.itemId = item.id
    source.disabled = !!state.sourcePendingId || !canLoadSource
    source.setAttribute('aria-label', canLoadSource ? `查看“${item.title}”的随包源码` : `无法读取“${item.title}”源码：${text(state.sourceUnavailableMessage, '当前宿主未接入 aicode.invoke')}`)
    actions.append(source)
  }
  const send = button(state.pendingId === item.id ? '发送中…' : '发送说明', 'send', 'gallery-ui__button--primary')
  send.dataset.itemId = item.id
  send.disabled = !canSend || !!state.pendingId
  send.setAttribute('aria-label', canSend ? `发送“${item.title}”到当前 AI 会话` : `无法发送“${item.title}”：当前宿主未接入会话发送能力`)
  actions.append(send)
  body.append(actions)
  card.append(body)
  return card
}

function detailsDialog(item, state, canSend, canLoadSource) {
  if (!item) return null
  const backdrop = element('div', 'gallery-ui__dialog-backdrop')
  backdrop.dataset.action = 'close-details'
  const dialog = element('section', 'gallery-ui__dialog')
  dialog.setAttribute('role', 'dialog')
  dialog.setAttribute('aria-modal', 'true')
  dialog.setAttribute('aria-label', `${item.title} 详情`)
  dialog.dataset.action = 'dialog'
  const header = element('header', 'gallery-ui__dialog-header')
  const heading = element('div', 'gallery-ui__dialog-heading')
  heading.append(element('h2', '', item.title), element('p', 'gallery-ui__dialog-subtitle', `${CATEGORY_BY_ID.get(item.category)?.label || '资源'} · ${item.type}`))
  const close = element('button', 'gallery-ui__close', '关闭')
  close.type = 'button'
  close.dataset.action = 'close-details'
  close.setAttribute('aria-label', '关闭资源详情')
  header.append(heading, close)
  const content = element('div', 'gallery-ui__dialog-content')
  if (item.raw.previewUrl || item.category === 'styles') content.append(previewNode(item, true))
  if (item.category === 'photos') content.append(element('p', 'gallery-ui__detail-copy', 'AI 生成示意图，非实拍。发布前请换成真实照片。'))
  content.append(element('p', 'gallery-ui__detail-copy', item.description))
  const fields = element('dl', 'gallery-ui__detail-grid')
  detailFields(item).forEach(([name, value]) => fields.append(element('dt', '', name), element('dd', '', value)))
  if (item.tags.length) {
    const value = element('dd')
    value.append(tagList(item.tags))
    fields.append(element('dt', '', '标签'), value)
  }
  content.append(fields)
  const raw = item.raw
  const instructions = text(first(raw.prompt, raw.nzh, raw.den, raw.desc_en), '')
  if (instructions) content.append(element('p', 'gallery-ui__detail-copy', instructions.slice(0, 6000)))
  const safeRaw = {
    id: item.id,
    title: item.title,
    category: item.category,
    type: item.type,
    license: item.license,
    resource: raw.resource || null,
    screens: Array.isArray(raw.screens) ? raw.screens.map((screen) => ({ file: text(screen?.file), title: text(screen?.title) })) : [],
  }
  const pre = element('pre', 'gallery-ui__data', JSON.stringify(safeRaw, null, 2))
  pre.setAttribute('aria-label', '资源记录摘要')
  const record = element('details')
  record.append(element('summary', '', '查看资源记录'), pre)
  content.append(record)
  if (item.category === 'components') {
    const source = state.componentSource?.id === item.id ? state.componentSource : null
    if (source?.status === 'success') {
      content.append(element('p', 'gallery-ui__detail-copy', `源码来源：${source.source} · 许可：${source.license}`))
      const code = element('textarea', 'gallery-ui__source')
      code.value = source.code
      code.readOnly = true
      code.wrap = 'off'
      code.setAttribute('aria-label', `${item.title} 随包 HTML、CSS 与 JavaScript 源码`)
      code.dataset.action = 'source-code'
      content.append(code, element('p', 'gallery-ui__source-help', '代码按文本显示，不会执行或插入页面。可使用下方复制按钮；剪贴板不可用时点入代码框后手动全选复制。'))
    } else {
      const note = source?.status === 'loading' ? '正在按此组件 ID 验证并读取随包源码…'
        : source?.status === 'error' ? source.error
          : !canLoadSource ? text(state.sourceUnavailableMessage, '当前宿主未接入 aicode.invoke，无法读取随包源码。')
            : '选择“读取源码”从随包源码索引按当前组件 ID 获取代码。'
      const sourceMessage = element('p', source?.status === 'error' ? 'gallery-ui__live' : 'gallery-ui__detail-copy', note)
      sourceMessage.setAttribute('role', source?.status === 'error' ? 'alert' : 'status')
      content.append(sourceMessage)
    }
    const sourceActions = element('div', 'gallery-ui__dialog-actions')
    const loadSource = button(source?.status === 'loading' ? '正在读取…' : source?.status === 'success' ? '重新读取源码' : '读取源码', 'load-source', 'gallery-ui__button--primary')
    loadSource.dataset.itemId = item.id
    loadSource.disabled = !canLoadSource || source?.status === 'loading'
    sourceActions.append(loadSource)
    if (source?.status === 'success') {
      const copy = button('复制源码', 'copy-source', 'gallery-ui__button--quiet')
      copy.dataset.itemId = item.id
      sourceActions.append(copy)
    }
    content.append(sourceActions)
  }
  dialog.append(header, content)
  if (state.liveMessage || state.error || !canSend) {
    const live = element('p', 'gallery-ui__live', state.error || state.liveMessage || '请先在聊天页打开会话，再发送说明。')
    live.dataset.kind = state.error ? 'error' : 'success'
    live.setAttribute('role', state.error ? 'alert' : 'status')
    dialog.append(live)
  }
  const actions = element('div', 'gallery-ui__dialog-actions')
  const send = button(state.pendingId === item.id ? '发送中…' : '发送说明给助手', 'send', 'gallery-ui__button--primary')
  send.dataset.itemId = item.id
  send.disabled = !canSend || !!state.pendingId
  send.setAttribute('aria-label', canSend ? `发送“${item.title}”到当前 AI 会话` : `无法发送“${item.title}”：当前宿主未接入会话发送能力`)
  actions.append(button('关闭详情', 'close-details', 'gallery-ui__button--quiet'), send)
  dialog.append(actions)
  backdrop.append(dialog)
  return backdrop
}

export function mount(root, context = {}) {
  if (!root || typeof root.appendChild !== 'function') throw new TypeError('gallery-ui mount requires a DOM root')
  const getSnapshot = typeof context.getGalleryState === 'function' ? context.getGalleryState : null
  const initialSnapshot = getSnapshot?.() || {
    status: context.loading ? 'loading' : 'success',
    catalog: context.catalog || context.data || {},
    error: null,
  }
  const state = {
    category: GALLERY_CATEGORIES[0].id,
    query: '',
    selectedItemId: '',
    limit: 24,
    pendingId: '',
    liveMessage: '',
    error: text(initialSnapshot.error?.message || initialSnapshot.error),
    status: initialSnapshot.status === 'loading' || initialSnapshot.status === 'error' ? initialSnapshot.status : 'success',
    retryAvailable: typeof context.onRetryGalleryLoad === 'function',
    sourcePendingId: '',
    componentSource: null,
    sourceUnavailableMessage: text(context.galleryComponentSourceUnavailableMessage, ''),
  }
  let catalog = normalizeGalleryCatalog(initialSnapshot.catalog || initialSnapshot.data || {})
  let disposed = false
  let unsubscribe = null
  let returnKey = ''
  let unregisterBack

  const container = element('section', 'gallery-ui')
  container.setAttribute('aria-label', '设计图库')
  const style = element('style')
  style.textContent = STYLE
  container.append(style)
  root.appendChild(container)

  const sendItem = callbackFrom(context, ['onUseGalleryItem', 'onAddToConversation', 'onAddAssetToConversation', 'onAddToChat'])
  const loadComponentSource = callbackFrom(context, ['onLoadGalleryComponentSource'])
  const currentItems = () => catalog[state.category] || []
  const selectedItem = () => currentItems().find((item) => item.id === state.selectedItemId) || null
  const visibleItems = () => {
    const needle = state.query.trim().toLocaleLowerCase()
    if (!needle) return currentItems()
    return currentItems().filter((item) => [item.id, item.title, item.description, item.type, item.license, item.source, ...item.tags].join(' ').toLocaleLowerCase().includes(needle))
  }

  function updateSnapshot(snapshot) {
    if (disposed || !isRecord(snapshot)) return
    const status = ['loading', 'error'].includes(snapshot.status) ? snapshot.status : 'success'
    state.status = status
    state.error = snapshot.error ? text(snapshot.error?.message || snapshot.error, '图库加载失败。') : ''
    if (snapshot.catalog || snapshot.data) catalog = normalizeGalleryCatalog(snapshot.catalog || snapshot.data)
    if (status === 'success') state.error = ''
    render()
  }

  async function requestComponentSource(id) {
    const item = currentItems().find((entry) => entry.id === id && entry.category === 'components')
    if (!item || state.sourcePendingId) return
    state.selectedItemId = item.id
    state.sourcePendingId = item.id
    state.componentSource = { id: item.id, status: 'loading' }
    state.liveMessage = ''
    render()
    try {
      if (!loadComponentSource) throw new Error(state.sourceUnavailableMessage || '当前宿主未接入 aicode.invoke，无法读取随包源码。')
      const result = await loadComponentSource(item.id)
      if (disposed) return
      if (!isRecord(result) || result.id !== item.id || typeof result.code !== 'string' || !result.code.trim()) {
        throw new Error('宿主没有返回此 ID 的真实随包源码。')
      }
      state.componentSource = {
        id: item.id,
        status: 'success',
        code: result.code,
        license: text(result.license, item.license),
        source: text(result.source, item.source),
      }
    } catch (error) {
      if (disposed) return
      state.componentSource = { id: item.id, status: 'error', error: text(error?.message || error, '读取随包组件源码失败。') }
    } finally {
      if (!disposed) {
        state.sourcePendingId = ''
        render()
      }
    }
  }

  async function copyComponentSource(id) {
    const source = state.componentSource?.id === id && state.componentSource.status === 'success' ? state.componentSource : null
    if (!source || disposed) return
    try {
      const clipboard = globalThis.navigator?.clipboard
      if (typeof clipboard?.writeText === 'function') {
        await clipboard.writeText(source.code)
        if (disposed) return
        state.liveMessage = `已复制“${currentItems().find((item) => item.id === id)?.title || id}”的随包源码。`
        state.error = ''
        render()
        return
      }
    } catch {}
    if (disposed) return
    state.liveMessage = '剪贴板不可用；源码已全选，请手动复制。'
    state.error = ''
    render()
    const code = container.querySelector?.('.gallery-ui__source')
    if (code) {
      code.focus?.()
      if (typeof code.setSelectionRange === 'function') {
        try { code.setSelectionRange(0, code.value.length) } catch {}
      }
    }
  }

  function applyFocus(focus) {
    if (!focus || typeof container.querySelector !== 'function') return
    const target = container.querySelector(`[data-focus-key="${focus.key}"]`)
    if (!target) return
    target.focus?.({ preventScroll: true })
    if (focus.selection && typeof target.setSelectionRange === 'function') {
      try { target.setSelectionRange(focus.selection[0], focus.selection[1]) } catch {}
    }
  }

  function render(focus = null) {
    if (disposed) return
    container.replaceChildren(style)
    const shell = element('div', 'gallery-ui__shell')
    const header = element('header', 'gallery-ui__header')
    const headerState = element('div', 'gallery-ui__header-state')
    const hasPreview = currentItems().some((item) => safeThumbnail(item.raw.previewUrl))
    headerState.dataset.kind = state.status === 'error' || state.error ? 'error' : state.liveMessage && !state.error ? 'success' : 'info'
    if (state.status === 'loading') headerState.textContent = '正在读取随包设计目录…'
    else if (state.status === 'error') headerState.textContent = state.error || '随包设计目录读取失败。'
    else if (!sendItem) headerState.textContent = text(context.gallerySendUnavailableMessage, '当前宿主未接入 AI 会话发送能力：可以查看真实资源详情，但无法发送。')
    else if (state.error) headerState.textContent = state.error
    else if (state.liveMessage) headerState.textContent = state.liveMessage
    else headerState.textContent = hasPreview ? '点图可预览，发给助手的是说明，不含图片或源码。' : '发给助手的是说明，不含图片或源码。'
    headerState.setAttribute('role', state.status === 'error' || state.error ? 'alert' : 'status')
    header.append(headerState)

    const tabs = element('nav', 'gallery-ui__tabs')
    tabs.setAttribute('aria-label', '图库资源分类')
    GALLERY_CATEGORIES.forEach((category) => {
      const tab = element('button', 'gallery-ui__tab')
      tab.type = 'button'
      tab.dataset.action = 'category'
      tab.dataset.category = category.id
      tab.setAttribute('aria-current', state.category === category.id ? 'page' : 'false')
      tab.dataset.focusKey = category.id
      tab.setAttribute('aria-label', `${category.label}，${catalog[category.id].length} 项`)
      tab.append(element('span', '', TAB_NAMES[category.id]), element('span', 'gallery-ui__tab-count', String((catalog[category.id] || []).length)))
      tabs.append(tab)
    })
    shell.append(tabs)

    const toolbar = element('div', 'gallery-ui__toolbar')
    const searchField = element('label', 'gallery-ui__field')
    searchField.append(element('span', 'gallery-ui__field-label', '搜索'))
    const search = element('input', 'gallery-ui__input')
    search.type = 'search'
    search.placeholder = '搜索名称或标签'
    search.value = state.query
    search.dataset.action = 'search'
    search.dataset.focusKey = 'search'
    search.setAttribute('aria-label', '搜索当前图库分类')
    searchField.append(search)
    toolbar.append(searchField)
    const typeSelect = element('select', 'gallery-ui__select')
    typeSelect.dataset.action = 'type-filter'
    typeSelect.dataset.focusKey = 'type-filter'
    typeSelect.setAttribute('aria-label', '按记录类型筛选')
    const allTypes = [...new Set(currentItems().map((item) => item.type).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hans'))
    const selectedType = state.type || ''
    const allOption = element('option', '', '全部类型')
    allOption.value = ''
    typeSelect.append(allOption)
    allTypes.forEach((type) => {
      const option = element('option', '', TYPE_NAMES.get(type) || type)
      option.value = type
      typeSelect.append(option)
    })
    typeSelect.value = selectedType
    toolbar.append(typeSelect)
    const filtered = visibleItems().filter((item) => !state.type || item.type === state.type)
    const summary = element('div', 'gallery-ui__summary')
    const note = hasPreview && state.category === 'photos' ? 'AI 生成示意图，非实拍。'
      : hasPreview && state.category === 'materials' ? '材质缩略图仅供参考，不含原件。' : CATEGORY_BY_ID.get(state.category)?.note || ''
    const count = element('span', 'gallery-ui__count', `${filtered.length} / ${currentItems().length} 项`)
    count.setAttribute('role', 'status')
    summary.append(element('p', 'gallery-ui__section-note', note), count)
    shell.append(toolbar, summary, header)

    if (state.status === 'error') {
      const retry = button('重新读取随包目录', 'retry', 'gallery-ui__button--quiet')
      retry.disabled = !state.retryAvailable
      shell.append(retry)
    }

    const grid = element('div', 'gallery-ui__grid')
    if (state.status === 'loading' && !currentItems().length) {
      const loading = element('div', 'gallery-ui__loading')
      loading.append(element('div', '', ''), element('strong', '', '正在加载随包目录…'), element('span', '', '只读取当前插件包内的 JSON 索引。'))
      grid.append(loading)
    } else if (!filtered.length) {
      const empty = element('div', 'gallery-ui__empty')
      const title = state.query || state.type ? '没有匹配的资源' : state.status === 'loading' ? '正在加载资源' : `暂无${CATEGORY_BY_ID.get(state.category)?.label || '资源'}`
      empty.append(element('div', '', ''), element('strong', '', title), element('span', '', state.status === 'error' ? state.error || '本地目录读取失败。' : '请更换分类或调整搜索条件。'))
      if (state.query || state.type) empty.append(button('清除筛选', 'reset-filter'))
      grid.append(empty)
    } else {
      filtered.slice(0, state.limit).forEach((item, index) => {
        const card = makeCard(item, state, !!sendItem, !!loadComponentSource)
        Array.from(card.querySelectorAll('button')).forEach((node, slot) => { node.dataset.focusKey = `card-${index}-${slot}` })
        grid.append(card)
      })
    }
    shell.append(grid)
    if (filtered.length > state.limit) shell.append(button(`查看更多（还有 ${filtered.length - state.limit} 项）`, 'more'))
    shell.append(element('p', 'gallery-ui__hint', '仅浏览随包的设计记录，缩略图不等于可导入的原件。'))
    const dialog = detailsDialog(selectedItem(), state, !!sendItem, !!loadComponentSource)
    shell.inert = !!dialog
    container.append(shell)
    if (dialog) container.append(dialog)
    applyFocus(focus)
    if (dialog) container.querySelector?.('.gallery-ui__close')?.focus?.({ preventScroll: true })
  }

  async function useItem(id) {
    const item = currentItems().find((entry) => entry.id === id)
    if (!item) return
    if (!sendItem) {
      state.error = '当前宿主未接入 AI 会话发送能力，资源尚未发送。'
      state.liveMessage = ''
      render()
      return
    }
    if (state.pendingId) return
    state.pendingId = item.id
    state.error = ''
    state.liveMessage = ''
    render()
    try {
      const { previewUrl, ...record } = item.raw
      const result = await sendItem(record, {
        action: 'use-gallery-item',
        category: item.category,
        item: record,
        title: item.title,
      })
      if (!isRecord(result) || result.accepted !== true || (Object.hasOwn(result, 'sessionId') && result.sessionId !== context.sessionId)) {
        throw new Error('当前会话未确认接受该资源。')
      }
      state.liveMessage = `已发送“${item.title}”到当前 AI 会话。`
    } catch (error) {
      state.error = text(error?.message || error, '资源发送失败。')
      state.liveMessage = ''
    } finally {
      state.pendingId = ''
      render()
    }
  }

  function closeDetails() {
    if (disposed || !state.selectedItemId) return false
    state.selectedItemId = ''
    render({ key: returnKey })
    return true
  }

  function handleClick(event) {
    const target = event.target
    if (!target || typeof target.closest !== 'function') return
    const control = target.closest('[data-action]')
    if (!control || !container.contains(control)) return
    const action = control.dataset.action
    if (action === 'detail' || action === 'source') returnKey = control.dataset.focusKey
    if (action === 'reset-filter' || (action === 'category' && CATEGORY_IDS.has(control.dataset.category))) {
      if (action === 'category') state.category = control.dataset.category
      state.limit = 24
      state.query = ''
      state.type = ''
      state.selectedItemId = ''
      state.error = ''
      state.liveMessage = ''
      render({ key: action === 'category' ? state.category : 'search' })
    } else if (action === 'more') {
      const first = state.limit
      state.limit += 24
      render({ key: `card-${first}-0` })
    } else if (action === 'detail') {
      state.selectedItemId = control.dataset.itemId || ''
      state.error = ''
      state.liveMessage = ''
      render()
    } else if (action === 'source') {
      void requestComponentSource(control.dataset.itemId || '')
    } else if (action === 'load-source') {
      void requestComponentSource(control.dataset.itemId || '')
    } else if (action === 'copy-source') {
      void copyComponentSource(control.dataset.itemId || '')
    } else if (action === 'close-details') {
      if (control === target || control.classList?.contains('gallery-ui__dialog-backdrop')) {
        closeDetails()
      }
    } else if (action === 'send') {
      void useItem(control.dataset.itemId || '')
    } else if (action === 'retry' && state.retryAvailable) {
      state.status = 'loading'
      state.error = ''
      render()
      Promise.resolve().then(() => context.onRetryGalleryLoad()).catch((error) => updateSnapshot({ status: 'error', error }))
    }
  }

  function handleInput(event) {
    const target = event.target
    if (target?.dataset?.action !== 'search' || event.isComposing) return
    state.limit = 24
    state.query = target.value
    const selection = [target.selectionStart, target.selectionEnd]
    render({ key: 'search', selection })
  }

  function handleChange(event) {
    if (event.target?.dataset?.action !== 'type-filter') return
    state.limit = 24
    state.type = event.target.value
    render({ key: 'type-filter' })
  }

  function handleKeydown(event) {
    if (!state.selectedItemId) return
    if (event.key === 'Escape') {
      event.stopPropagation?.()
      closeDetails()
    } else if (event.key === 'Tab') {
      const dialog = container.querySelector('.gallery-ui__dialog')
      const buttons = Array.from(dialog?.querySelectorAll('button:not(:disabled),summary,textarea') || [])
      const first = buttons[0]
      const last = buttons[buttons.length - 1]
      if (event.target === (event.shiftKey ? first : last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first)?.focus()
      }
    }
  }

  if (typeof context.registerSystemBackHandler === 'function') unregisterBack = context.registerSystemBackHandler(closeDetails)
  container.addEventListener('compositionend', handleInput)
  container.addEventListener('click', handleClick)
  container.addEventListener('input', handleInput)
  container.addEventListener('change', handleChange)
  container.addEventListener('keydown', handleKeydown)
  render()

  if (typeof context.subscribeGallery === 'function') {
    try {
      const result = context.subscribeGallery(updateSnapshot)
      if (typeof result === 'function') unsubscribe = result
      else if (result && typeof result.unsubscribe === 'function') unsubscribe = () => result.unsubscribe()
    } catch (error) {
      updateSnapshot({ status: 'error', error })
    }
  }

  return () => {
    if (disposed) return
    disposed = true
    try { unsubscribe?.() } catch {}
    try { unregisterBack?.() } catch {}
    container.removeEventListener('compositionend', handleInput)
    container.removeEventListener('click', handleClick)
    container.removeEventListener('input', handleInput)
    container.removeEventListener('change', handleChange)
    container.removeEventListener('keydown', handleKeydown)
    container.remove()
  }
}

export default mount
