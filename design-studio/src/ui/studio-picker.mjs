import { isSafeInlineBitmap } from '../content-security/index.mjs'
import { fieldValue, FIELD_GROUPS } from './studio-property-fields.mjs'
import { validSelector, validText } from './studio-property-source.mjs'

const CHANNEL = 'aicode-design-studio:picker'
const TOOLS = ['operate', 'pick', 'box', 'multi', 'mark', 'color', 'measure']
const STYLES = new Set(FIELD_GROUPS.flatMap(([, group]) => group.map(([key]) => key)))
const HINTS = {
  box: '拖出矩形，选中区域内完整的元素',
  multi: '依次点选，再点一次取消',
  color: '点元素查看 CSS 背景和文字或图标色',
  measure: '拖动或点两处，测量页面像素距离',
  circle: '拖动圈出要说明的地方', arrow: '拖动绘制指向箭头', text: '输入文字后点画布放置',
}
const NOTICE = {
  missing: '未找到唯一的对应元素，请重新点选。',
  limit: '最多选择 24 个元素。', partial: '已保留完整区域，仅列出部分元素，最多 24 个。',
  drag: '请在画布上拖动一段距离。', label: '请先输入标注文字。', second: '再点一下设置测距终点。',
  marks: '标注已达上限，请先撤回部分标注。', preview: '此处无法安全预览，请重新点选或检查修改内容。',
}
const NAMES = {
  a: '链接', article: '文章', body: '当前页面', button: '按钮', div: '容器', footer: '页脚', form: '表单', header: '页头',
  img: '图片', input: '输入框', label: '标签', li: '列表项', main: '主内容', nav: '导航', ol: '列表', p: '段落', path: '图标路径',
  section: '分区', span: '文字', svg: '图标', table: '表格', td: '单元格', tr: '表格行', ul: '列表',
  aside: '侧栏', figure: '图文', figcaption: '图注', select: '下拉框', textarea: '多行输入框', strong: '加粗文字',
  small: '小字', em: '强调文字', video: '视频', details: '折叠区', summary: '折叠标题', th: '表头',
}
const CSS_TEXT = `
.ds-picker { min-width:0; width:100%; box-sizing:border-box; padding:4px 7px; border-top:1px solid #dbe4f1; color:#1b304c; background:#fff; font:500 13px/1.35 system-ui,sans-serif; }
.ds-picker [hidden], .ds-picker[hidden] { display:none; }
.ds-picker *, .ds-picker button, .ds-picker input { box-sizing:border-box; min-width:0; margin:0; }
.ds-picker .dsp-row { display:flex; align-items:center; gap:4px; }
.ds-picker .dsp-row + .dsp-row, .ds-picker .dsp-panel { margin-top:4px; }
.ds-picker .dsp-fill { flex:1 1 0; }
.ds-picker .dsp-clip { display:block; max-width:100%; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; }
.ds-picker .dsp-note { padding:3px 6px; color:#4f637d; overflow-wrap:anywhere; }
.ds-picker button, .ds-picker input { min-height:44px; border:0; border-radius:12px; padding:5px 9px; font:inherit; color:inherit; background:#f0f4fa; }
.ds-picker button { display:flex; align-items:center; justify-content:center; min-width:44px; cursor:pointer; white-space:nowrap; font-weight:600; }
.ds-picker button.dsp-head { display:block; min-width:0; text-align:left; font-weight:650; }
.ds-picker .dsp-head small { font:500 11px/1.35 system-ui,sans-serif; color:#415c80; }
.ds-picker button.dsp-primary { color:#fff; background:#175ace; }
.ds-picker button[aria-pressed=true], .ds-picker button[aria-expanded=true], .ds-picker button.dsp-head { background:#e8f1ff; color:#164da3; }
.ds-picker button[aria-pressed=true] { box-shadow:inset 0 0 0 1.5px #2164d9; }
.ds-picker button:disabled { cursor:default; color:#697891; background:#f1f3f7; }
.ds-picker button:focus-visible, .ds-picker input:focus-visible { outline:2px solid #1a60df; outline-offset:-2px; }
.ds-picker .dsp-panel { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(86px,100%),1fr)); gap:4px; max-height:min(150px,24vh); overflow-y:auto; overscroll-behavior:contain; }
.ds-picker .dsp-levels { grid-template-columns:repeat(auto-fill,minmax(min(126px,100%),1fr)); }
.ds-picker .dsp-levels button { justify-content:flex-start; }
.ds-picker .dsp-levels span { min-width:0; }
.ds-picker .dsp-ink button { flex:1 1 0; }
.ds-picker .dsp-entry { width:100%; margin-top:4px; font-size:16px; }
@media (min-width:640px) { .ds-picker { padding-inline:12px; } .ds-picker .dsp-row, .ds-picker .dsp-panel { gap:7px; } .ds-picker button { padding-inline:15px; } }
@media (max-width:360px) { .ds-picker { padding-inline:4px; font-size:12px; } .ds-picker button { padding-inline:5px; } }
`

function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function keys(value, allowed) {
  return object(value) && Object.keys(value).every(key => allowed.includes(key))
}

function rect(value) {
  return keys(value, ['x', 'y', 'width', 'height']) && ['x', 'y', 'width', 'height'].every(key =>
    Number.isFinite(value[key]) && Math.abs(value[key]) <= 100000 && (key === 'x' || key === 'y' || value[key] >= 0))
}

function short(value, max) {
  return typeof value === 'string' && value.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)
}

function styleEntry([key, value]) {
  return STYLES.has(key) && short(value, 160) && value.length > 0
    && /^[a-z0-9#%., +_'"\u3400-\u9fff-]+$/iu.test(value.replace(/\b(?:rgba?|hsla?)\([0-9.% ,/+\-]+\)/giu, 'color'))
    && (key !== 'position' || /^(?:relative|static|absolute|sticky)$/u.test(value))
    && globalThis.CSS?.supports?.(key, value) !== false
}

function item(value, isLayer) {
  return keys(value, isLayer ? ['selector', 'tag', 'text'] : ['selector', 'tag', 'text', 'rect', 'styles', 'editableText'])
    && validSelector(value.selector) && typeof value.tag === 'string' && /^[a-z][a-z0-9-]{0,63}$/iu.test(value.tag)
    && short(value.text, isLayer ? 48 : 2048)
    && (isLayer || (rect(value.rect) && typeof value.editableText === 'boolean' && object(value.styles) && Object.entries(value.styles).every(styleEntry)))
}

function validateSelection(data) {
  if (!keys(data, ['items', 'region', 'notes', 'layers', 'marks', 'focus'])) return false
  const { items, region, notes, layers, marks, focus } = data
  if (!Array.isArray(items) || items.length > 24 || !Array.isArray(layers) || layers.length > 12
    || !short(notes, 1024) || region !== null && !rect(region) || !Number.isInteger(marks) || marks < 0 || marks > 16 || !Number.isInteger(focus)) return false
  const unique = (list, isLayer) => {
    const seen = new Set()
    for (const node of list) {
      if (!item(node, isLayer) || seen.has(node.selector)) return false
      seen.add(node.selector)
    }
    return true
  }
  if (!unique(items, false) || !unique(layers, true)) return false
  return items.length ? focus >= 0 && focus < items.length && layers.some(layer => layer.selector === items[focus].selector)
    : focus === -1 && !layers.length
}

function changesForPreview(changes) {
  if (!keys(changes, ['styles', 'src', 'text'])) return null
  const result = { styles: {} }
  if (changes.styles !== undefined) {
    if (!object(changes.styles)) return null
    for (const [name, value] of Object.entries(changes.styles)) {
      if (!STYLES.has(name)) return null
      const normalized = fieldValue(name, value)
      if (!normalized || !styleEntry([name, normalized])) return null
      result.styles[name] = normalized
    }
  }
  if (changes.text !== undefined) {
    if (!validText(changes.text)) return null
    result.text = changes.text
  }
  if (changes.src !== undefined) {
    if (!isSafeInlineBitmap(changes.src)) return null
    result.src = changes.src
  }
  return result
}

export function layerTitle(item) {
  const tag = item.tag.toLowerCase()
  const type = Object.hasOwn(NAMES, tag) ? NAMES[tag] : /^h[1-6]$/u.test(tag) ? '标题' : tag
  const label = item.text.replace(/\s+/gu, ' ').trim().slice(0, 28)
  return label && label !== type ? `${type} · ${label}` : type
}

function empty() {
  return { items: [], region: null, notes: '', layers: [], marks: 0, focus: -1 }
}

export function createPicker({ root, getFrame, getRequestId, getZoom = () => 1, onSelection, onAction, onReplace, onNotice }) {
  const doc = root.ownerDocument
  const host = doc.defaultView
  const node = (name, className, value) => {
    const element = doc.createElement(name)
    if (className) element.className = className
    if (value !== undefined) element.textContent = value
    return element
  }
  const bar = node('section', 'ds-picker')
  bar.setAttribute('aria-label', '画布选区与标注')
  root.replaceChildren(node('style', '', CSS_TEXT), bar)
  let frame, requestId, pending, epoch = 0, tool = 'operate', ink = 'circle', text = '', panel = '', state = empty(), destroyed = false
  const notify = message => onNotice?.(message)
  const available = () => !destroyed && !!frame?.contentWindow && frame === getFrame() && requestId === getRequestId()
    && typeof requestId === 'string' && /^\S{1,128}$/u.test(requestId)
  const send = (type, payload = {}) => {
    if (!available()) return false
    try {
      frame.contentWindow.postMessage({ channel: CHANNEL, version: 1, type, requestId, epoch, payload }, '*')
      return true
    } catch {
      notify('未能联系预览页面，请刷新后重试。')
      return false
    }
  }
  const hasSelection = () => state.items.length > 0 || !!state.region || !!state.notes
  const publish = () => {
    const items = state.items.map(item => ({ ...item, rect: { ...item.rect }, styles: { ...item.styles } }))
    onSelection?.({ items, region: state.region && { ...state.region }, notes: state.notes })
  }
  const mark = () => send('ink', { name: ink, text })
  const setMode = (clear = false) => {
    const zoom = getZoom()
    const ok = send(clear ? 'clear' : 'mode', { name: tool, zoom: Number.isFinite(zoom) ? Math.min(10, Math.max(0.05, zoom)) : 1 })
    if (ok && tool === 'mark') mark()
    return ok
  }
  const button = (label, click, className = '', disabled = false) => {
    const el = node('button', className, label)
    el.type = 'button'
    el.disabled = disabled || !available()
    el.addEventListener('click', () => { if (!el.disabled && available()) click() })
    return el
  }
  const action = (name, label, primary, disabled) => button(label, () => onAction?.(name), primary ? 'dsp-primary' : '', disabled)
  const toggle = name => { panel = panel === name ? '' : name; render() }
  const expand = (key, label, style) => {
    const el = button(label, () => toggle(key), style)
    el.setAttribute('aria-expanded', String(panel === key))
    return el
  }
  const markButtons = () => {
    const row = node('div', 'dsp-row dsp-ink')
    for (const [key, name] of [['circle', '圈注'], ['arrow', '箭头'], ['text', '文字']]) {
      const option = button(name, () => { ink = key; mark(); render() })
      option.setAttribute('aria-pressed', String(ink === key))
      row.append(option)
    }
    row.append(button('撤回', () => send('undo'), '', !state.marks), action('operate', '完成', true))
    bar.append(row)
    if (ink === 'text') {
      const input = node('input', 'dsp-entry')
      input.type = 'text'
      input.maxLength = 80
      input.value = text
      input.disabled = !available()
      input.placeholder = '输入文字，再点画布放置'
      input.setAttribute('aria-label', '文字标注，最多 80 字')
      input.addEventListener('input', () => { text = input.value.slice(0, 80); mark() })
      bar.append(input)
    }
  }
  const list = (items, key, name) => {
    const area = node('div', 'dsp-panel dsp-levels')
    area.setAttribute('role', 'group')
    area.setAttribute('aria-label', name)
    items.forEach((value, index) => {
      const label = `${index + 1}. ${layerTitle(value)}`
      const el = button('', () => send(key, { index }))
      el.title = label
      el.setAttribute('aria-label', label)
      el.setAttribute('aria-pressed', String(value.selector === state.items[state.focus]?.selector))
      el.append(node('span', 'dsp-clip', label))
      area.append(el)
    })
    bar.append(area)
  }
  const more = () => {
    const row = node('div', 'dsp-panel')
    const noElement = !state.items.length
    row.append(action('assets', '素材', false, noElement), action('scope', '修改范围'), action('lock', '锁定', false, noElement),
      action('variants', '局部方案'), action('layers', '图层'), action('multi', '多选'), action('pick', '重新点选'))
    if (state.marks) row.append(button('撤回标注', () => send('undo')))
    bar.append(row)
  }
  function render() {
    const show = hasSelection()
    const hint = HINTS[tool === 'mark' ? ink : tool]
    bar.hidden = !show && !hint && !pending?.image
    root.hidden = bar.hidden
    bar.replaceChildren()
    if (bar.hidden) return
    if (!available()) {
      bar.append(node('div', 'dsp-note', '正在等待安全预览，请稍后操作。'))
      return
    }
    if (pending?.image) {
      const row = node('div', 'dsp-row')
      row.append(node('span', 'dsp-note dsp-fill', '点选要替换的图片，确认后才会保存'), button('取消替换', cancelPending))
      bar.append(row)
      return
    }
    if (tool === 'mark') markButtons()
    if (!show) {
      if (tool !== 'mark' || ink !== 'text') bar.append(node('div', 'dsp-note', hint))
      return
    }
    const row = node('div', 'dsp-row')
    const { items, layers, notes, region, focus } = state
    const many = items.length > 1
    const bounds = region || items[focus]?.rect
    const detail = bounds ? `${Math.round(bounds.width)} × ${Math.round(bounds.height)} px` : `${state.marks} 处标注`
    const label = many ? `已选 ${items.length} 个元素` : items.length ? layerTitle(items[0]) : region ? '已选区域' : '画布标注'
    const head = expand(many ? 'items' : 'levels', '', 'dsp-head dsp-fill')
    head.disabled = !items.length
    head.title = label
    head.setAttribute('aria-label', [label, detail, many ? '查看已选列表' : layers.length ? '切换选择层级' : ''].filter(Boolean).join('，'))
    head.append(node('span', 'dsp-clip', label), node('small', 'dsp-clip', many ? '查看列表' : items.length ? `层级 · ${detail}` : detail))
    row.append(head)
    if (many) row.append(expand('levels', '层级'))
    if (items.length) row.append(action('properties', '属性'))
    row.append(action('compose', '交给 AI', true), expand('more', '更多'), button('取消', clear))
    bar.append(row)
    if (notes) {
      const lines = notes.split('\n')
      const value = tool === 'color' && lines[0].startsWith('CSS') ? lines[0] : lines[lines.length - 1]
      const note = node('div', 'dsp-note dsp-clip', value)
      note.setAttribute('role', 'status')
      note.title = value
      bar.append(note)
    }
    if (panel === 'levels' && layers.length) list(layers, 'layer', '从当前元素到整页，选择层级')
    else if (panel === 'items' && many) list(items, 'locate', '定位选中的元素')
    else if (panel === 'more') more()
  }
  function receive(event) {
    if (!available() || event.source !== frame.contentWindow || event.origin !== 'null') return
    const message = event.data
    if (!object(message) || message.channel !== CHANNEL || message.requestId !== requestId) return
    event.stopImmediatePropagation?.()
    if (!keys(message, ['version', 'channel', 'type', 'requestId', 'epoch', 'payload']) || message.version !== 1 || message.epoch !== epoch) return
    const data = message.payload
    if (message.type === 'notice' && keys(data, ['code']) && typeof data.code === 'string' && Object.hasOwn(NOTICE, data.code)) {
      if (pending?.selector) cancelPending()
      notify(NOTICE[data.code])
    }
    if (message.type !== 'selection' || !validateSelection(data)) return
    state = data
    const target = state.items.length === 1 && !state.region ? state.items[0] : null
    const request = pending
    if (request?.selector || request?.image && target?.tag === 'img') pending = undefined
    if (!state.items.length || panel === 'items' && state.items.length === 1) panel = ''
    render()
    publish()
    if (request?.selector && target?.selector === request.selector) onAction?.('properties')
    if (request?.image) {
      if (target?.tag === 'img') onReplace(request.image)
      else notify('请点选普通图片，也可以取消替换。')
    }
  }
  function cancelPending() {
    if (!pending) return false
    pending = undefined
    render()
    return true
  }
  function forget() {
    pending = undefined
    panel = ''; text = ''; ink = 'circle'; state = empty(); epoch++
  }
  function loaded() {
    if (destroyed || frame !== getFrame()) return
    const changed = hasSelection()
    forget()
    sync()
    if (changed) publish()
  }
  function sync() {
    if (destroyed) return false
    const next = getFrame()
    const id = getRequestId()
    if (next !== frame || requestId !== id || !epoch) {
      const changed = hasSelection()
      frame?.removeEventListener?.('load', loaded)
      frame = next; requestId = id
      frame?.addEventListener?.('load', loaded)
      forget()
      if (changed) publish()
    }
    const sent = setMode()
    render()
    return sent
  }
  function mode(name) {
    if (destroyed || !TOOLS.includes(name)) return false
    pending = undefined
    if (tool !== name) { tool = name; panel = ''; epoch++ }
    return sync()
  }
  function clear() {
    if (destroyed) return false
    forget()
    const sent = setMode(true)
    render()
    publish()
    return sent
  }
  function expectSelection(request) {
    if (tool !== 'pick' || !available()) return false
    epoch++
    if (!setMode()) return false
    pending = request
    panel = ''
    render()
    return true
  }
  function pickImage(image) {
    return typeof onReplace === 'function' && isSafeInlineBitmap(image) && expectSelection({ image })
  }
  function chooseLayer(selector, edit = false) {
    if (tool !== 'pick' || !available() || !validSelector(selector)) return false
    if (edit && !expectSelection({ selector })) return false
    panel = ''
    if (send('choose-layer', { selector })) return true
    cancelPending()
    return false
  }
  function highlight(items, tone = 'good') {
    if (!Array.isArray(items) || items.length > 24 || !['good', 'error', 'active', 'reference'].includes(tone)) return false
    const targets = []
    for (const item of items) {
      if (!object(item)) return false
      const target = {}
      if (item.selector && validSelector(item.selector)) target.selector = item.selector
      if (item.rect && rect(item.rect)) target.rect = { ...item.rect }
      if (!target.selector && !target.rect) return false
      targets.push(target)
    }
    return send('highlight', { items: targets, tone })
  }
  function preview(selector, changes) {
    if (!available() || !validSelector(selector)) return false
    const safe = changesForPreview(changes)
    return !!safe && send('preview', { selector, changes: safe })
  }
  function destroy() {
    if (destroyed) return
    tool = 'operate'
    forget()
    setMode(true)
    destroyed = true
    frame?.removeEventListener?.('load', loaded)
    host.removeEventListener('message', receive, true)
    root.replaceChildren()
    root.hidden = true
  }
  host.addEventListener('message', receive, true)
  sync()
  return { mode, clear, sync, chooseLayer, pickImage, cancelPending, highlight, preview, reset: () => send('reset'), destroy }
}
