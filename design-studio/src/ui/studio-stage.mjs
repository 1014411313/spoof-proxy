const TOOLS = [
  ['operate', '操作', 'M5 3l15 9-7 1-3 7z'],
  ['pick', '点选', 'M8 3H4v4m12-4h4v4M4 17v4h4m3-11 10 4-4 2-2 5z'],
  ['box', '框选', 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M12 4h.01M4 12h.01M20 12h.01M12 20h.01'],
  ['assets', '素材', 'M3 3h7v7H3zM14 14h7v7h-7zM3 14h7v7H3zM17.5 3v7M14 6.5h7'],
  ['mark', '标注', 'M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4M12 21h9'],
  ['more', '更多', 'M5 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2m7 0a1 1 0 1 0 0 2 1 1 0 1 0 0-2m7 0a1 1 0 1 0 0 2 1 1 0 1 0 0-2'],
]
const GRIP = 'M6 8h.1M12 8h.1M18 8h.1M6 15h.1M12 15h.1M18 15h.1'
const BEZEL = 6
const GAP = 6
const RAIL = 52
const SHORT_RAIL = RAIL + 44 + 3
const clamp = (n, min, max) => Math.max(min, Math.min(max, n))

const CSS_TEXT = `
.ds-studio .ds-stage { isolation:isolate; overflow:clip; background:radial-gradient(circle,#cfd8e5 .95px,transparent 1.1px) center/16px 16px #f3f6fa; }
.ds-studio .ds-stage .ds-stage-mat { position:absolute; inset:0; cursor:grab; touch-action:none; }
.ds-studio .ds-stage .ds-stage-mat:active { cursor:grabbing; }
.ds-studio .ds-stage #frame-wrap { position:absolute; z-index:1; top:0; left:0; margin:0; box-sizing:content-box; padding:${BEZEL}px; border:0; border-radius:var(--stage-radius); background:#202733; box-shadow:inset 0 0 0 1px #46505f,0 9px 28px #192c4926,0 2px 4px #192c491a; width:var(--stage-w); height:var(--stage-h); max-width:none; min-height:0; zoom:1; transform-origin:0 0; transform:var(--stage-view); clip-path:var(--stage-clip,none); transition:none; }
.ds-studio .ds-stage #frame-wrap > .frame-speaker { display:var(--stage-ear); position:absolute; top:2px; left:42%; width:16%; height:2px; margin:0; background:#536072; pointer-events:none; }
.ds-studio .ds-stage #frame-wrap > .iframe-shell { width:100%; height:100%; min-height:0; max-height:none; aspect-ratio:auto; border-radius:0; }
.ds-studio .ds-stage #frame-wrap > .iframe-shell > iframe { width:100%; height:100%; max-width:none; max-height:none; }
.ds-studio .ds-stage .ds-stage-tools { position:absolute; z-index:2; top:0; left:0; display:flex; flex-direction:column; gap:3px; box-sizing:border-box; width:${RAIL}px; max-height:calc(100% - ${2 * GAP}px); padding:3px; border:1px solid #d5deeb; border-radius:17px; background:#fff; color:#30425e; box-shadow:0 4px 15px #293f6221; user-select:none; }
.ds-studio .ds-stage .ds-stage-tools[data-short]:not([data-folded]) { flex-direction:row; width:${SHORT_RAIL}px; }
.ds-studio .ds-stage .ds-stage-tools[data-snap] { transition:transform 220ms ease-out; }
.ds-studio .ds-stage .ds-stage-list { display:flex; flex-direction:column; gap:2px; min-height:0; overflow-y:auto; overscroll-behavior:contain; scrollbar-width:none; touch-action:pan-y; }
.ds-studio .ds-stage .ds-stage-list::-webkit-scrollbar { width:0; }
.ds-studio .ds-stage .ds-stage-tools button { appearance:none; box-sizing:border-box; flex:0 0 44px; display:flex; flex-direction:column; justify-content:center; align-items:center; gap:2px; min-width:44px; width:44px; min-height:44px; padding:0; margin:0; border:0; border-radius:12px; color:inherit; background:transparent; font:600 11px/14px system-ui,sans-serif; cursor:pointer; }
.ds-studio .ds-stage .ds-stage-tools button > * { pointer-events:none; }
.ds-studio .ds-stage .ds-stage-tools button:active { background:#f0f4fa; }
.ds-studio .ds-stage .ds-stage-tools button[aria-pressed=true] { background:#e8f1ff; box-shadow:inset 0 0 0 1.5px #2164d9; color:#164da3; }
.ds-studio .ds-stage .ds-stage-tools .ds-stage-grip { touch-action:none; cursor:grab; background:#f0f4fa; color:#4f637d; }
.ds-studio .ds-stage .ds-stage-tools .ds-stage-grip:active { cursor:grabbing; }
.ds-studio .ds-stage .ds-stage-grip svg { stroke-width:3.3; }
.ds-studio .ds-stage .ds-stage-tools[data-folded], .ds-studio .ds-stage .ds-stage-tools[data-folded] .ds-stage-grip { border-radius:50%; }
.ds-studio .ds-stage .ds-stage-tools[data-folded] .ds-stage-grip { background:#175ace; color:#fff; }
.ds-studio .ds-stage .ds-stage-tools button:focus-visible, .ds-studio .ds-stage .ds-stage-mat:focus-visible { outline:2px solid #175ace; outline-offset:-2px; }
.ds-studio .ds-stage[hidden], .ds-studio .ds-stage .ds-stage-tools[hidden], .ds-studio .ds-stage .ds-stage-list[hidden] { display:none; }
@media (prefers-reduced-motion: reduce), (update: slow) {
  .ds-studio .ds-stage .ds-stage-tools[data-snap] { transition:none; }
}
`

export function createStage({ root, wrap, tool, onZoom }) {
  const doc = root.ownerDocument
  const host = doc.defaultView
  const node = (tag, className, text) => {
    const el = doc.createElement(tag)
    if (className) el.className = className
    if (text) el.textContent = text
    return el
  }
  function button(label, path) {
    const el = node('button')
    el.type = 'button'
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
    for (const [name, value] of Object.entries({ viewBox:'0 0 24 24', width:20, height:20, fill:'none', stroke:'currentColor',
      'stroke-width':1.8, 'stroke-linecap':'round', 'stroke-linejoin':'round', 'aria-hidden':true })) svg.setAttribute(name, value)
    const line = doc.createElementNS('http://www.w3.org/2000/svg', 'path')
    line.setAttribute('d', path)
    svg.append(line)
    el.append(svg, node('span', '', label))
    return el
  }
  const style = node('style', '', CSS_TEXT)
  const mat = node('div', 'ds-stage-mat')
  mat.tabIndex = 0
  mat.setAttribute('role', 'group')
  mat.setAttribute('aria-label', '画布，拖动空白处或按方向键平移，加减键缩放，按 0 适应')
  const bar = node('div', 'ds-stage-tools')
  bar.setAttribute('data-stage-tools', '')
  bar.setAttribute('role', 'toolbar')
  bar.setAttribute('aria-orientation', 'vertical')
  bar.setAttribute('aria-label', '画布工具')
  const grip = button('收起', GRIP)
  grip.className = 'ds-stage-grip'
  const list = node('div', 'ds-stage-list')
  const buttons = TOOLS.map(([id, label, path]) => {
    const el = button(label, path)
    el.setAttribute('data-tool', id)
    el.addEventListener('click', () => { if (!destroyed) tool?.(id) })
    list.append(el)
    return el
  })
  bar.append(grip, list)
  root.append(style, mat, bar)

  let width, height, x, y, scale, lastZoom, target, drag
  let fitting = true, ready = false, destroyed = false
  let right = true, level = .5, moved = false
  const prop = (key, value) => wrap.style.setProperty(`--stage-${key}`, value)
  function mode(id) {
    buttons.forEach(el => el.setAttribute('aria-pressed', String(el.getAttribute('data-tool') === id)))
  }
  function railWidth() {
    return root.clientHeight < SHORT_RAIL + GAP * 2 && !list.hidden ? SHORT_RAIL : RAIL
  }
  function dock() {
    const rail = railWidth()
    bar.toggleAttribute('data-short', rail === SHORT_RAIL)
    const dx = Math.max(0, root.clientWidth - rail - GAP * 2)
    const dy = Math.max(0, root.clientHeight - bar.offsetHeight - GAP * 2)
    const left = GAP + (right ? dx : 0), top = GAP + dy * level
    bar.style.transform = `translate(${left}px, ${top}px)`
    return { left, top, dx, dy }
  }
  function render() {
    if (destroyed || !root.clientWidth || !root.clientHeight) return
    const w = root.clientWidth, h = root.clientHeight
    const pad = Math.min(12, w / 8, h / 8)
    const lane = bar.hidden ? pad : Math.min(w / 2, railWidth() + 2 * GAP)
    const left = right ? pad : lane, end = w - (right ? lane : pad)
    const room = end - left, tall = h - 2 * pad
    const outerW = width + 2 * BEZEL, outerH = height + 2 * BEZEL
    const fitScale = Math.min(1, room / outerW, tall / outerH)
    if (fitting) scale = fitScale
    if (target) {
      scale = clamp(Math.min(room / (target.width + 40), tall / (target.height + 40)), fitScale, 4)
      target = null
    }
    const half = Math.min(room, outerW * scale) / 2
    const tx = clamp(w / 2, left + half, end - half) - (x + BEZEL) * scale
    const ty = h / 2 - (y + BEZEL) * scale
    const cuts = [pad - ty, tx + outerW * scale - end, ty + outerH * scale - h + pad, left - tx]
    prop('clip', cuts.some(n => n > .01) ? `inset(${cuts.map(n => `${Math.max(0, n / scale)}px`).join(' ')})` : 'none')
    prop('view', `translate(${tx}px, ${ty}px) scale(${scale})`)
    if (ready && lastZoom !== scale) {
      lastZoom = scale
      onZoom?.(scale)
    }
  }
  function resize() {
    if (destroyed) return
    if (!drag?.grip) dock()
    render()
  }
  function fit() {
    x = width / 2
    y = height / 2
    target = null
    fitting = true
    render()
  }
  function size(w, h) {
    if (destroyed || ![w, h].every(n => Number.isFinite(n) && n >= 1 && n <= 100000)) return
    if (width === w && height === h) return resize()
    width = w
    height = h
    prop('w', `${w}px`)
    prop('h', `${h}px`)
    prop('radius', w >= h ? '11px' : '18px')
    prop('ear', w >= h ? 'none' : 'block')
    fit()
  }
  function zoom(delta) {
    if (destroyed || !Number.isFinite(delta) || !scale || !delta) return
    const next = clamp(scale + delta, Math.min(.1, scale), 4)
    if (scale === next) return
    fitting = false
    scale = next
    render()
  }
  function focus(rect) {
    if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.width < 0 || rect.height < 0) return
    x = rect.x >= width ? width / 2 : clamp(rect.x + rect.width / 2, 0, width)
    y = rect.y >= height ? height / 2 : clamp(rect.y + rect.height / 2, 0, height)
    target = { width:rect.width, height:rect.height }
    fitting = false
    render()
  }
  function pan(cx, cy) {
    x = clamp(cx, 0, width)
    y = clamp(cy, 0, height)
    fitting = false
    render()
  }
  function fold(value) {
    list.hidden = value
    bar.toggleAttribute('data-folded', value)
    grip.lastElementChild.textContent = value ? '工具' : '收起'
    grip.title = `${value ? '展开' : '收起'}工具栏，拖动或用方向键移位`
    grip.setAttribute('aria-label', grip.title)
    grip.setAttribute('aria-expanded', String(!value))
    dock()
    if (width) render()
  }
  function down(event) {
    const handle = event.target === grip
    if (drag || event.isPrimary === false || event.button !== 0 || !scale) return
    if (!handle && event.target !== mat && event.target !== root) return
    if (handle) {
      moved = false
      bar.removeAttribute('data-snap')
    }
    const capture = handle ? grip : root
    try { capture.setPointerCapture?.(event.pointerId) } catch {}
    drag = { id:event.pointerId, capture, grip:handle, startX:event.clientX, startY:event.clientY, x, y, ...dock() }
  }
  function move(event) {
    if (!drag || event.pointerId !== drag.id) return
    const dx = event.clientX - drag.startX, dy = event.clientY - drag.startY
    if (!drag.grip) return pan(drag.x - dx / scale, drag.y - dy / scale)
    if (!moved && Math.hypot(dx, dy) < 4) return
    moved = true
    const left = clamp(drag.left + dx, GAP, GAP + drag.dx)
    const top = clamp(drag.top + dy, GAP, GAP + drag.dy)
    right = left >= GAP + drag.dx / 2
    if (drag.dy) level = (top - GAP) / drag.dy
    bar.style.transform = `translate(${left}px, ${top}px)`
  }
  function finish(event) {
    if (!drag || event && event.pointerId !== drag.id) return
    const { capture, id, grip:handle } = drag
    drag = null
    if (capture.hasPointerCapture?.(id)) capture.releasePointerCapture(id)
    if (handle && moved) {
      bar.setAttribute('data-snap', '')
      resize()
    }
  }
  function key(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const step = 32
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
    if (event.target === mat && scale) {
      if (dx || dy) pan(x - dx / scale, y - dy / scale)
      else if (event.key === '0') fit()
      else if (['+', '=', '-'].includes(event.key)) zoom(event.key === '-' ? -.1 : .1)
      else return
    } else if (event.key === 'Escape' && bar.contains(event.target) && !list.hidden) {
      fold(true)
      grip.focus()
    } else if (event.target === grip && (dx || dy)) {
      if (dx) right = dx > 0
      if (dy) level = clamp(level + dy / Math.max(1, dock().dy), 0, 1)
      resize()
    } else if (dy && buttons.includes(event.target)) {
      buttons[(buttons.indexOf(event.target) + Math.sign(dy) + buttons.length) % buttons.length].focus()
    } else return
    event.preventDefault()
    event.stopPropagation()
  }
  grip.addEventListener('click', event => {
    if (!destroyed && (!moved || event.detail === 0)) fold(!list.hidden)
  })
  const handlers = { pointerdown:down, pointermove:move, pointerup:finish, pointercancel:finish, lostpointercapture:finish, keydown:key }
  for (const [name, fn] of Object.entries(handlers)) root.addEventListener(name, fn)
  mode('operate')
  fold(false)
  size(393, 873)
  const observer = host?.ResizeObserver ? new host.ResizeObserver(resize) : null
  observer?.observe(root)
  observer?.observe(bar)
  host?.addEventListener('resize', resize)
  queueMicrotask(() => { ready = true; resize() })
  function destroy() {
    if (destroyed) return
    destroyed = true
    finish()
    observer?.disconnect()
    host?.removeEventListener('resize', resize)
    for (const [name, fn] of Object.entries(handlers)) root.removeEventListener(name, fn)
    for (const key of ['w', 'h', 'radius', 'ear', 'view', 'clip']) wrap.style.removeProperty(`--stage-${key}`)
    bar.remove()
    mat.remove()
    style.remove()
  }
  return { size, zoom, fit, mode, focus, destroy }
}
