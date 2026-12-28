const TOOLS = {
  menu: ['工作台菜单', 'M3 6h18M3 12h18M3 18h12'],
  undo: ['撤销', 'M9 5 4 10l5 5M4 10h10a6 6 0 0 1 6 6v3'],
  redo: ['重做', 'M15 5l5 5-5 5m5-5H10a6 6 0 0 0-6 6v3'],
  more: ['更多', 'M5 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2m7 0a1 1 0 1 0 0 2 1 1 0 1 0 0-2m7 0a1 1 0 1 0 0 2 1 1 0 1 0 0-2'],
  'zoom-out': ['缩小', 'M5 12h14'],
  fit: ['适应画布'],
  'zoom-in': ['放大', 'M5 12h14M12 5v14'],
  fullscreen: ['画布全屏', 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5'],
  new: ['新建设计', 'M5 12h14M12 5v14'],
  project: ['当前项目', 'M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18'],
  recent: ['最近项目', 'M3 11a9 9 0 1 1 3 8M3 5v6h6m3-4v5l3 2'],
  session: ['按会话打开', 'M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-7l-6 3v-3a3 3 0 0 1-2-3V7a3 3 0 0 1 3-3zM8 9h8m-8 4h5'],
  local: ['打开本地项目', 'M3 17V6a2 2 0 0 1 2-2h5l3 3h6v2M3 18l3-7h16l-3 8a2 2 0 0 1-2 1H5q-3 0-2-2z'],
  screens: ['页面管理', 'M8 3h12v14H8zM4 7v14h12m-5-14h6m-6 4h4'],
  layers: ['图层', 'm3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5'],
  properties: ['元素属性', 'M4 7h3m4 0h9M4 17h9m4 0h3M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0'],
  gallery: ['设计图库', 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2zM3 16l5-5 4 4 3-3 6 6M14 8h.1'],
  assets: ['设计素材', 'M3 3h7v7H3zM14 14h7v7h-7zM3 14h7v7H3zM17.5 3v7M14 6.5h7'],
  motion: ['动效与组件', 'M3 8h4m-5 4h5m-4 4h4m4-12 11 8-11 8z'],
  'design-system': ['设计规范', 'M3 5q4-2 9 1 5-3 9-1v14q-4-2-9 1-5-3-9-1zM12 6v14M6 9h3m-3 4h3'],
  references: ['参考方案', 'M6 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4-6 4zM9 8h6m-6 4h4'],
  quality: ['质量检测', 'M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0m12 5 6 6M7 10l2 2 4-4'],
  device: ['多设备预览', 'M10 16H3V4h16v4M6 20h4m-2-4v4m5-9h8v10h-8zM17 18h.1'],
  history: ['版本历史', 'M4 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0m0 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 8v8m6-10h8m-8 12h8m-8-6h5'],
  compare: ['前后对比', 'M12 2v20M9 5H3v14h6m6-14h6v14h-6M6 12h2m8-2v4m-2-2h4'],
  handoff: ['设计交接', 'm3 7 9-4 9 4-9 5zM3 7v10l9 5 9-5V7m-9 5v10M8 5l9 5v4'],
  export: ['导出', 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5'],
  diagnostics: ['运行日志', 'M5 3h14v18H5zM8 8h8M8 12h8M8 16h5'],
  dock: ['悬浮窗', 'M9 19H3V4h18v5m-9 3h9v8h-9zM6 7l3 3m0-3v3H6'],
  settings: ['工作台设置', 'm9 5 1-2h4l1 2 2 1 2 .1 2 3.5-1.5 2v1l1.5 2-2 3.5-2 .1-2 1-1 2h-4l-1-2-2-1-2-.1-2-3.5 1.5-2v-1L3 9.6l2-3.5L7 6zM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0'],
}
const GROUPS = [
  ['项目管理', ['new', 'project', 'recent', 'session', 'local']],
  ['设计工具', ['screens', 'layers', 'properties', 'gallery', 'assets', 'motion', 'design-system', 'references']],
  ['检查与交付', ['quality', 'device', 'history', 'compare', 'handoff', 'export']],
  ['工作台状态', ['dock', 'settings', 'diagnostics']],
]
const MODES = { pick:'点选', box:'框选', multi:'多选', mark:'标注', color:'取色', measure:'测距' }
const CSS = `
.ds-studio { position:relative; isolation:isolate; display:flex; flex-direction:column; width:100%; height:100%; min-width:0; min-height:0; color-scheme:light; background:#f3f6fa; }
.ds-studio > .ds-stage { position:relative; flex:1; min-width:0; min-height:0; }
.ds-studio > .dsh-picker { flex:0 1 auto; min-height:0; min-width:0; max-height:38%; overflow:auto; overscroll-behavior:contain; }
.ds-studio > .dsh-chat { flex:none; min-width:0; }
.ds-studio > :is(.dsh-head,.dsh-strip,.dsh-empty,.dsh-layer,.dsh-toast) { box-sizing:border-box; min-width:0; color:#182841; font:500 14px/1.45 system-ui,sans-serif; }
.ds-studio :is(.dsh-btn,.dsh-select) { box-sizing:border-box; display:inline-flex; align-items:center; justify-content:center; gap:8px; flex:none; min-width:44px; min-height:44px; margin:0; padding:0; border:0; border-radius:12px; background:transparent; color:#30425e; font:600 14px/1.35 system-ui,sans-serif; appearance:none; cursor:pointer; touch-action:manipulation; transition:transform 220ms ease-out; }
.ds-studio .dsh-btn > svg { display:block; flex:none; pointer-events:none; }
.ds-studio .dsh-btn:active:not(:disabled) { transform:scale(.96); }
.ds-studio :is(.dsh-btn,.dsh-select):focus-visible { outline:2px solid #175ace; outline-offset:-3px; }
.ds-studio :is(.dsh-btn,.dsh-select):disabled { cursor:default; opacity:1; }
.ds-studio .dsh-btn.dsh-primary { background:#215ece; color:#fff; box-shadow:0 3px 8px #175ace20; }
.ds-studio .dsh-btn.dsh-primary:focus-visible { outline-color:#fff; }
.ds-studio .dsh-btn.dsh-primary:active { background:#174cae; }
.ds-studio :is(.dsh-head,.dsh-strip,.dsh-heading) { display:flex; align-items:center; flex:none; gap:2px; background:#fff; border-bottom:1px solid #e2e8f1; padding:3px max(8px,env(safe-area-inset-right)) 3px max(8px,env(safe-area-inset-left)); }
.ds-studio .dsh-head { padding-top:max(4px,env(safe-area-inset-top)); }
.ds-studio .dsh-name { min-width:0; flex:1; padding-inline:4px; }
.ds-studio .dsh-title,.ds-studio .dsh-status { display:block; min-width:0; margin:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.ds-studio .dsh-title { color:#182841; font:700 16px/1.36 system-ui,sans-serif; }
.ds-studio .dsh-status { color:#546783; font-size:11px; margin-top:1px; }
.ds-studio .dsh-status::before { content:''; display:inline-block; width:7px; height:7px; margin-right:6px; border-radius:50%; vertical-align:1px; background:#a86a1d; }
.ds-studio .dsh-status[data-online=true]::before { background:#168162; }
.ds-studio .dsh-strip { padding-block:2px; border-color:#d8e0eb; }
.ds-studio .dsh-pages { display:flex; position:relative; flex:1; min-width:0; }
.ds-studio .dsh-select { display:block; min-width:0; width:100%; padding:0 30px 0 12px; text-overflow:ellipsis; white-space:nowrap; background:#f0f4fa; color:#203756; }
.ds-studio .dsh-pages > svg { position:absolute; top:50%; right:9px; transform:translateY(-50%); pointer-events:none; color:#526680; }
.ds-studio .dsh-select:disabled { padding-right:10px; }
.ds-studio .dsh-select:disabled + svg { display:none; }
.ds-studio .dsh-fit { width:54px; display:flex; flex-direction:column; gap:0; color:#174da7; background:#eff5ff; font:650 13px/17px system-ui,sans-serif; font-variant-numeric:tabular-nums; }
.ds-studio .dsh-fit small { font:500 11px/15px system-ui,sans-serif; }
.ds-studio .dsh-btn[aria-pressed=true] { background:#e8f1ff; color:#174da7; box-shadow:inset 0 0 0 1.5px #2361d0; }
.ds-studio .dsh-empty { display:flex; flex:1; min-height:0; overflow:auto; overscroll-behavior:contain; text-align:center; background:radial-gradient(ellipse at 50% 45%,#fff 15%,transparent 75%),radial-gradient(circle,#d2dce9 .9px,transparent 1.1px) center/16px 16px #f3f6fa; }
.ds-studio .dsh-start { box-sizing:border-box; margin:auto; width:min(100%,380px); padding:24px 18px; }
.ds-studio .dsh-symbol { display:grid; place-items:center; width:68px; height:68px; margin:0 auto 20px; border-radius:20px; color:#205cca; background:#fff; border:1px solid #d9e5f8; box-shadow:0 7px 22px #24478014,5px -5px 0 #e6eeff; }
.ds-studio .dsh-start h2 { font-size:22px; letter-spacing:.01em; margin:0; }
.ds-studio .dsh-start p { margin:6px 0 22px; font-size:14px; color:#526680; }
.ds-studio .dsh-choices,.ds-studio .dsh-group { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
.ds-studio .dsh-choices .dsh-btn,.ds-studio .dsh-group .dsh-btn { padding:7px 9px; min-width:0; overflow-wrap:anywhere; }
.ds-studio .dsh-choices .dsh-btn:not(.dsh-primary) { background:#fff; border:1px solid #d4dfed; }
.ds-studio .dsh-choices .dsh-primary,.ds-studio .dsh-group .dsh-primary { grid-column:1/-1; font-size:15px; min-height:48px; }
.ds-studio .dsh-layer { position:absolute; z-index:40; inset:0; display:flex; align-items:flex-end; justify-content:center; background:#1023414d; }
.ds-studio :is(.dsh-sheet,.dsh-drawer) { box-sizing:border-box; display:flex; flex-direction:column; width:min(100%,920px); min-height:0; max-height:90%; background:#fff; box-shadow:0 -8px 40px #142a4a21; border-radius:22px 22px 0 0; }
.ds-studio .dsh-heading { margin:4px 8px 0; padding:0 0 4px 8px; }
.ds-studio .dsh-heading .dsh-title { flex:1; }
.ds-studio .dsh-scroll { box-sizing:border-box; min-width:0; min-height:0; padding:14px max(14px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(14px,env(safe-area-inset-left)); overflow:auto; overscroll-behavior:contain; scroll-padding-block:12px; }
.ds-studio .dsh-drawer { height:100%; max-height:100%; width:min(360px,calc(100% - 24px)); margin-right:auto; padding-top:env(safe-area-inset-top); border-radius:0 22px 22px 0; box-shadow:10px 0 40px #12294c26; }
.ds-studio .dsh-drawer .dsh-scroll { padding-top:0; }
.ds-studio .dsh-section { margin:15px 2px 6px; color:#546783; font:600 12px/1.5 system-ui,sans-serif; }
.ds-studio .dsh-group { gap:5px; }
.ds-studio .dsh-group .dsh-btn { justify-content:flex-start; text-align:left; background:#f3f6fa; font-size:13px; }
.ds-studio .dsh-group .dsh-primary { justify-content:center; color:#fff; background:#215ece; }
.ds-studio .dsh-group .dsh-btn:not(.dsh-primary) svg { color:#335882; }
.ds-studio .dsh-group [data-tool="diagnostics"] { grid-column:1/-1; }
.ds-studio .dsh-group small { margin-left:auto; font-size:11px; white-space:nowrap; }
.ds-studio .dsh-toast { position:absolute; z-index:50; left:50%; top:max(12px,env(safe-area-inset-top)); transform:translateX(-50%); width:max-content; max-width:min(90%,480px); padding:10px 15px; color:#fff; font-size:13px; background:#1c304d; box-shadow:0 4px 18px #142a4a20; border-radius:13px; pointer-events:none; overflow-wrap:anywhere; }
.ds-studio > [hidden],.ds-studio .dsh-btn[hidden],.ds-studio[data-empty=true] > .dsh-picker,.ds-studio[data-fullscreen=true] > :is(.dsh-head,.dsh-picker,.dsh-chat) { display:none; }
.ds-studio[data-fullscreen=true] > .dsh-strip { padding-top:max(2px,env(safe-area-inset-top)); }
@media (hover:hover) {
  .ds-studio .dsh-btn:not(.dsh-primary):not([aria-pressed=true]):hover { background:#e4edfd; color:#174da7; }
  .ds-studio .dsh-btn.dsh-primary:hover { background:#184faf; }
}
@media (min-width:640px) {
  .ds-studio .dsh-head,.ds-studio .dsh-strip { gap:6px; padding-inline:16px; }
  .ds-studio .dsh-pages { max-width:420px; margin-right:auto; }
  .ds-studio .dsh-sheet { max-height:88%; }
}
@media (max-width:360px) {
  .ds-studio .dsh-head,.ds-studio .dsh-strip { gap:0; padding-inline:4px; }
  .ds-studio .dsh-title { font-size:15px; }
  .ds-studio .dsh-group .dsh-btn,.ds-studio .dsh-choices .dsh-btn { gap:5px; padding-inline:6px; font-size:13px; }
  .ds-studio .dsh-scroll { padding-inline:9px; }
}
@media (max-height:480px) {
  .ds-studio .dsh-symbol { display:none; }
  .ds-studio .dsh-start { padding-block:10px; }
  .ds-studio .dsh-start p { margin-bottom:10px; }
  .ds-studio .dsh-sheet { max-height:100%; }
}
@media (prefers-reduced-motion:reduce), (update:slow) {
  .ds-studio .dsh-btn,.ds-studio .dsh-select { transition:none; }
  .ds-studio .dsh-btn:active:not(:disabled) { transform:none; }
}
`

export function createShell({ root, wrap, tool, select }) {
  const doc = root.ownerDocument
  const home = wrap.parentNode, next = wrap.nextSibling
  const node = (tag, cls, text) => {
    const el = doc.createElement(tag)
    if (cls) el.className = cls
    if (text !== undefined) el.textContent = text
    return el
  }
  function icon(path, size = 20) {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
    for (const [key, value] of Object.entries({ viewBox:'0 0 24 24', width:size, height:size, fill:'none', stroke:'currentColor',
      'stroke-width':1.8, 'stroke-linecap':'round', 'stroke-linejoin':'round', 'aria-hidden':true })) svg.setAttribute(key, value)
    const line = doc.createElementNS('http://www.w3.org/2000/svg', 'path')
    line.setAttribute('d', path)
    svg.append(line)
    return svg
  }
  function move(parent, before = null) {
    if (parent.moveBefore && parent.isConnected && wrap.isConnected) parent.moveBefore(wrap, before)
    else if (before) parent.insertBefore(wrap, before)
    else parent.append(wrap)
  }
  const shell = node('div', 'ds-studio')
  const head = node('header', 'dsh-head'), strip = node('div', 'dsh-strip')
  const stage = node('div', 'ds-stage'), empty = node('section', 'dsh-empty')
  const picker = node('div', 'dsh-picker'), chat = node('div', 'dsh-chat')
  const base = [head, strip, stage, empty, picker, chat]
  const layer = node('div', 'dsh-layer'), toast = node('div', 'dsh-toast')
  let destroyed = false, full = false, modal, timer, pending, optionsKey
  let state = { source:null, screens:[] }

  function notice(text) {
    if (destroyed) return
    clearTimeout(timer)
    toast.textContent = String(text ?? '')
    toast.hidden = !toast.textContent
    if (!toast.hidden) timer = setTimeout(() => { toast.hidden = true; toast.textContent = '' }, 3200)
  }
  function button(label, path, action, showLabel = false) {
    const el = node('button', 'dsh-btn')
    el.type = 'button'
    el.title = label
    el.setAttribute('aria-label', label)
    if (path) el.append(icon(path))
    if (showLabel) el.append(node('span', '', label))
    el.addEventListener('click', () => { if (!destroyed && !el.disabled) action() })
    return el
  }
  function control(id, showLabel = false) {
    const [label, path] = TOOLS[id]
    const el = button(label, path, async () => {
      if (id === 'menu') return modal ? close() : openMenu()
      if (modal?.menu) close()
      try { await tool(id) } catch { notice(`${label}失败，请重试。`) }
    }, showLabel)
    el.setAttribute('data-tool', id)
    if (id === 'new') el.className += ' dsh-primary'
    return el
  }
  const menuButton = control('menu')
  menuButton.setAttribute('aria-haspopup', 'dialog')
  menuButton.setAttribute('aria-expanded', 'false')
  const name = node('div', 'dsh-name'), title = node('h1', 'dsh-title'), status = node('div', 'dsh-status')
  const actions = ['undo', 'redo', 'more'].map(id => control(id))
  name.append(title, status)
  head.append(menuButton, name, ...actions)
  const pages = node('div', 'dsh-pages'), list = node('select', 'dsh-select')
  list.setAttribute('data-studio-pages', '')
  list.setAttribute('aria-label', '切换页面')
  pages.append(list, icon('m6 9 6 6 6-6', 16))
  const fit = control('fit'), ratio = node('span', '', '100%'), expand = control('fullscreen')
  fit.className += ' dsh-fit'
  fit.append(ratio, node('small', '', '适应'))
  expand.setAttribute('aria-pressed', 'false')
  strip.setAttribute('role', 'group')
  strip.setAttribute('aria-label', '页面与画布')
  strip.append(pages, control('zoom-out'), fit, control('zoom-in'), expand)
  const start = node('div', 'dsh-start'), symbol = node('div', 'dsh-symbol'), choices = node('div', 'dsh-choices')
  symbol.append(icon('M5 3h14q2 0 2 2v5M3 19V5q0-2 2-2M3 19q0 2 2 2h5M3 8h18m-9 4 10 4-4 2-2 4z', 34))
  choices.append(control('new', true), control('session', true), control('local', true))
  start.append(symbol, node('h2', '', '开始你的设计'), node('p', '', '从一句描述开始，或打开已有项目。'), choices)
  empty.append(start)
  layer.hidden = toast.hidden = true
  toast.setAttribute('role', 'status')
  toast.setAttribute('aria-live', 'polite')
  shell.append(node('style', '', CSS), layer, ...base, toast)
  root.append(shell)
  move(stage)

  function close() {
    if (!modal) return false
    const { onClose, opener } = modal
    modal = null
    layer.hidden = true
    layer.replaceChildren()
    for (const part of base) part.inert = false
    menuButton.setAttribute('aria-expanded', 'false')
    if (!destroyed) {
      const target = shell.contains(opener) ? opener : full ? expand : menuButton
      target.focus({ preventScroll:true })
    }
    try { onClose?.() } catch { notice('面板关闭时发生错误。') }
    return true
  }
  function open(label, onClose, menu) {
    const content = node('div', 'dsh-scroll')
    if (destroyed) return content
    close()
    const box = node('section', menu ? 'dsh-drawer' : 'dsh-sheet')
    box.setAttribute('role', 'dialog')
    box.setAttribute('aria-modal', 'true')
    box.setAttribute('aria-label', label)
    const heading = node('div', 'dsh-heading')
    const dismiss = button(menu ? '关闭菜单' : '关闭面板', 'M6 6l12 12M6 18 18 6', close)
    heading.append(node('h2', 'dsh-title', label), dismiss)
    box.append(heading, content)
    modal = { menu, onClose, opener:doc.activeElement }
    menuButton.setAttribute('aria-expanded', String(menu))
    for (const part of base) part.inert = true
    layer.replaceChildren(box)
    layer.hidden = false
    dismiss.focus({ preventScroll:true })
    return content
  }
  function sheet(label, onClose) {
    return open(label, onClose, false)
  }
  function updateMenu() {
    if (!modal?.menu) return
    modal.connection.textContent = `工作台${connection()}`
    modal.dock.setAttribute('aria-pressed', String(!!state.dock))
    modal.dockState.textContent = state.dock ? '已开' : '已关'
    modal.dock.setAttribute('aria-label', `悬浮窗${state.dock ? '已开启' : '已关闭'}`)
  }
  function openMenu() {
    const content = open('工作台菜单', null, true)
    for (const [label, ids] of GROUPS) {
      const group = node('div', 'dsh-group')
      group.setAttribute('role', 'group')
      group.setAttribute('aria-label', label)
      for (const id of ids) {
        const el = control(id, true)
        if (id === 'dock') {
          modal.dock = el
          modal.dockState = node('small')
          el.append(modal.dockState)
        }
        group.append(el)
      }
      content.append(node('h3', 'dsh-section', label), group)
    }
    modal.connection = node('p', 'dsh-section')
    content.append(modal.connection)
    updateMenu()
  }
  layer.addEventListener('click', event => { if (event.target === layer) close() })
  shell.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing) return
    if (event.key === 'Escape' && back()) {
      event.preventDefault()
      event.stopPropagation()
    } else if (event.key === 'Tab' && modal) {
      const items = [...layer.querySelectorAll('button,input,select,textarea,summary,a[href],[tabindex],[contenteditable=true]')]
        .filter(el => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length && !el.closest('[inert]'))
      const edge = event.shiftKey ? items[0] : items.at(-1)
      if (edge && (doc.activeElement === edge || !layer.contains(doc.activeElement))) {
        event.preventDefault()
        ;(event.shiftKey ? items.at(-1) : items[0]).focus()
      }
    }
  })

  function fullscreen() {
    if (destroyed || !state.source && !full) return false
    full = !full
    shell.setAttribute('data-fullscreen', String(full))
    expand.setAttribute('aria-pressed', String(full))
    expand.title = full ? '退出画布全屏' : TOOLS.fullscreen[0]
    expand.setAttribute('aria-label', expand.title)
    expand.replaceChildren(icon(full ? 'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5' : TOOLS.fullscreen[1]))
    return full
  }
  function back() {
    if (close()) return true
    if (!full || destroyed) return false
    fullscreen()
    return true
  }
  function zoom(value) {
    if (destroyed || !Number.isFinite(value) || value <= 0) return
    ratio.textContent = `${Math.round(value * 100)}%`
    fit.title = `适应画布，当前缩放 ${ratio.textContent}`
    fit.setAttribute('aria-label', fit.title)
  }
  function connection() {
    return state.connected == null ? '连接中' : state.connected ? '已连接' : '未连接'
  }
  function update(patch = {}) {
    if (destroyed) return
    state = { ...state, ...patch }
    const { source, screens, interactive, mode } = state
    if (!source && full) fullscreen()
    shell.setAttribute('data-empty', String(!source))
    stage.hidden = strip.hidden = !source
    for (const action of actions) action.hidden = !source
    empty.hidden = !!source
    title.textContent = title.title = state.title || source?.title || '设计工作台'
    const entries = source && screens?.length ? screens : source ? [source] : []
    const index = entries.findIndex(item => item.id === source?.id)
    const options = entries.map((item, i) => [item.id, item.title || item.path?.split('/').pop() || `页面 ${i + 1}`])
    const key = JSON.stringify(options)
    if (key !== optionsKey) {
      optionsKey = key
      list.replaceChildren(...options.map(([id, label]) => {
        const option = node('option', '', label)
        option.value = id
        return option
      }))
    }
    if (pending && (source?.id !== pending.from || !entries.some(item => item.id === pending.id))) pending = null
    list.value = pending?.id ?? source?.id ?? ''
    list.disabled = !!pending || entries.length < 2
    list.setAttribute('aria-busy', String(!!pending))
    const view = Object.hasOwn(MODES, mode) ? MODES[mode] : interactive ? '可交互' : '静态预览'
    const count = index >= 0 && entries.length > 1 ? `${index + 1} / ${entries.length}` : ''
    status.textContent = [connection(), pending ? '正在切换页面…' : source && view, count].filter(Boolean).join(' · ')
    status.setAttribute('data-online', String(!!state.connected))
    updateMenu()
  }
  list.addEventListener('change', async () => {
    if (destroyed || list.disabled || !state.source || list.value === state.source.id) return
    const request = pending = { id:list.value, from:state.source.id }
    update()
    try {
      if (await select(request.id) === false && pending === request) notice('页面未切换，请重试。')
    } catch {
      if (pending === request) notice('页面切换失败，请重试。')
    } finally {
      if (pending === request) { pending = null; update() }
    }
  })
  function destroy() {
    if (destroyed) return
    destroyed = true
    pending = null
    clearTimeout(timer)
    close()
    if (home) move(home, next?.parentNode === home ? next : null)
    else wrap.remove()
    shell.remove()
  }
  update()
  return { stage, picker, chat, sheet, close, back, notice, update, zoom, destroy, menuButton, fullscreen }
}
