import { layerTitle } from './studio-picker.mjs'
import { previewSize, validSelector } from './studio-property-source.mjs'

const LIMIT = 160
const SKIP = new Set('script style noscript template link title meta iframe object embed source defs base br wbr area param track option optgroup'.split(' '))
const CSS = `
.ds-layers { display:grid; grid-template-columns:minmax(0,1fr); gap:6px; min-width:0; overflow-wrap:anywhere; }
.ds-layers :is(button,input) { box-sizing:border-box; width:100%; min-height:44px; min-width:0; border:1px solid #dbe4f1; border-radius:12px; color:inherit; background:#fff; font:inherit; padding:8px 10px; }
.ds-layers input { font-size:16px; }
.ds-layers :is(button,input):focus-visible { outline:2px solid #175ace; outline-offset:-2px; }
.ds-layers button { display:flex; align-items:center; gap:8px; cursor:pointer; background:#f3f6fa; text-align:start; }
.ds-layers button[hidden] { display:none; }
.ds-layers button:disabled { cursor:default; }
.ds-layers button[aria-pressed=true] { color:#174da7; background:#e8f1ff; border-color:#2361d0; }
.ds-layers button span { min-width:0; flex:1; overflow-wrap:anywhere; }
.ds-layers small { color:#4f637d; font-size:12px; }
`

function layers(doc, html, items) {
  const inert = doc.createElement('template').content?.ownerDocument
  if (!inert || inert === doc || inert.defaultView) return null
  const root = inert.createElement('html')
  root.innerHTML = html
  const body = root.querySelector('body')
  if (!body || root.querySelectorAll('*').length > 12000) return null
  const unique = selector => {
    if (!validSelector(selector)) return null
    const nodes = root.querySelectorAll(selector)
    return nodes.length === 1 ? nodes[0] : null
  }
  const selected = new Set(items.map(item => unique(item.selector)))
  const rows = []
  let limited = false
  function walk(parent, path, depth) {
    const counts = new Map()
    for (const node of parent.children) {
      const tag = node.localName
      const index = (counts.get(tag) || 0) + 1
      counts.set(tag, index)
      if (!/^[a-z][a-z0-9-]{0,63}$/i.test(tag) || SKIP.has(tag) || node.hasAttribute('hidden') || node.style?.display === 'none'
        || node.style?.visibility === 'hidden' || node.style?.opacity === '0' || (tag === 'input' && node.type === 'hidden')) continue
      if (rows.length === LIMIT || depth >= 24) { limited = true; return }
      const next = `${path} > ${tag}:nth-of-type(${index})`
      const id = node.getAttribute('id')
      const selector = id && /^[a-z_][\w-]*$/i.test(id) && unique(`#${id}`) === node ? `#${id}` : next
      if (selector !== next || unique(next) === node) {
        const label = node.getAttribute('aria-label') || node.getAttribute('alt') || node.getAttribute('placeholder') || node.getAttribute('title')
        const text = label || (!node.children.length && node.textContent.trim()) || id || ''
        rows.push({ selector, depth, selected: selected.has(node), title: layerTitle({ tag, text }) })
      }
      walk(node, next, depth + 1)
    }
  }
  if (!body.hasAttribute('hidden')) walk(body, 'body', 1)
  return { rows, limited }
}

export function openLayers(api) {
  let closed = false
  const host = api.sheet('图层', () => { closed = true })
  const doc = host.ownerDocument
  const { source, html, items = [], workspace, sessionId, contextKey, interactive } = api.state()
  const { id, url } = source || {}
  const el = (name, text = '') => {
    const node = doc.createElement(name)
    node.textContent = text
    return node
  }
  const root = el('section')
  root.className = 'ds-layers'
  const status = el('small')
  status.setAttribute('role', 'status')
  root.append(status)
  host.append(el('style', CSS), root)
  if (!id || !url) { status.textContent = '请先打开一个设计页面。'; return }
  if (!html) { status.textContent = '正在等待安全预览，请稍后重新打开图层。'; return }
  let data
  try { if (previewSize(html)) data = layers(doc, html, items) } catch {}
  if (!data) { status.textContent = '无法隔离解析当前预览，或页面过大。请在画布上点选。'; return }
  const { rows, limited } = data
  if (!rows.length) { status.textContent = '此页没有可列出的图层。'; return }
  const enabled = interactive === true
  status.textContent = enabled ? '点图层，在画布中定位并选中。' : '当前为静态预览，只能查看图层，不能点选。'
  if (limited) root.append(el('small', `仅列出前 ${rows.length} 个可定位图层，过深的层级已省略。`))
  function choose(selector) {
    if (closed || !enabled) return
    const now = api.state()
    if (now.source?.id !== id || now.source?.url !== url || now.html !== html || now.workspace !== workspace
      || now.contextKey !== contextKey || now.sessionId !== sessionId || now.interactive !== true) {
      return api.notice('页面或会话已变化，请重新打开图层。')
    }
    if (api.chooseLayer(selector) !== true) return api.notice('预览尚未就绪，请稍后重新点选。')
    if (!closed) api.close()
  }
  const search = el('input')
  search.type = 'search'
  search.placeholder = '搜索图层名称，例如按钮、图片'
  search.setAttribute('aria-label', '搜索图层名称')
  const result = el('small', `共 ${rows.length} 个图层`)
  result.setAttribute('role', 'status')
  root.append(search, result)
  const buttons = rows.map(({ selector, depth, selected, title }, index) => {
    const button = el('button')
    button.type = 'button'
    button.disabled = !enabled
    button.style.paddingInlineStart = `${8 + Math.min(depth - 1, 6) * 8}px`
    button.setAttribute('aria-pressed', String(selected))
    button.append(el('small', `${depth} 层`), el('span', `${index + 1}. ${title}`))
    if (selected) button.append(el('strong', '已选'))
    button.addEventListener('click', () => choose(selector))
    root.append(button)
    return button
  })
  search.addEventListener('input', () => {
    const query = search.value.trim().toLowerCase()
    let count = 0
    buttons.forEach((button, i) => {
      button.hidden = !rows[i].title.toLowerCase().includes(query)
      if (!button.hidden) count++
    })
    result.textContent = count ? `共 ${count} 个图层` : '没有匹配的图层，请换个关键词。'
  })
}
