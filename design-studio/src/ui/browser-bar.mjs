const QUICK_ACTIONS = [
  ['preview', '预览', 'preview'],
  ['live', '试用', 'play'],
  ['pick', '点选', 'element-edit'],
  ['ai', '问 AI', 'agent'],
  ['refresh', '刷新', 'refresh'],
]

function validPage(path, base) {
  return typeof path === 'string' && path.length <= 2048 && path.startsWith(base) && /\.html?$/iu.test(path)
    && !/[\\:%\u0000-\u001f\u007f?#]|\/\/|\/\./u.test(path)
}

function pageInfo(source, workspace) {
  const path = source?.path ?? source?.url
  const base = `${workspace.replace(/\/+$/u, '')}/`
  if (!base.startsWith('/') || base === '/' || !validPage(path, base)) return null
  const directory = path.slice(0, path.lastIndexOf('/') + 1)
  const paths = Array.isArray(source.paths) ? source.paths.slice(0, 12) : []
  const siblings = [...new Set(paths)].filter(file => file !== path && validPage(file, directory)
    && !file.slice(directory.length).includes('/')).slice(0, 11)
  const title = typeof source.title === 'string' ? source.title.trim().slice(0, 240) : ''
  return { path, title: title || path.slice(directory.length), siblings, location: path.slice(base.length) }
}

export function createBrowserBar({ win, doc, context, icon, toast }) {
  const browser = win.aicode?.browser
  if (typeof browser?.request !== 'function') return null

  function element(tag, className, text) {
    const el = doc.createElement(tag)
    el.className = className
    if (text) el.textContent = text
    return el
  }

  function button(command, label, iconId, onClick) {
    const el = element('button', 'ui-browser-button')
    el.type = 'button'
    el.dataset.browserAction = command
    el.append(icon(iconId), element('span', 'ui-browser-label', label))
    el.addEventListener('click', () => {
      if (!disposed && !el.disabled) onClick()
    })
    return el
  }

  let disposed = false
  let workspace = typeof context.workspace === 'string' ? context.workspace : ''
  let contextKey = context.contextKey
  let connected = browser.state?.connected
  let docked = browser.state?.dock === true
  let pending = null
  let last = pageInfo(browser.state?.current, workspace)
  let current = pageInfo(context.getCurrentPreviewSource?.(), workspace)
  if (current && current.path === last?.path) current.siblings = last.siblings

  const connection = element('span', 'ui-browser-connection')
  connection.setAttribute('role', 'status')
  const dock = button('dock', '悬浮对照', 'dock', toggleDock)
  dock.className += ' ui-browser-dock'
  const home = element('section', 'ui-browser-home')
  home.setAttribute('aria-label', '浏览器工作台')
  const summary = element('div', 'ui-browser-summary')
  const copy = element('div', 'ui-browser-copy')
  const mode = element('span', 'ui-browser-mode')
  const title = element('h1', 'ui-browser-title')
  const path = element('span', 'ui-browser-path')
  copy.append(mode, title, path)
  summary.append(copy, icon('blueprint'))
  const resume = button('open', '继续上次设计', 'recent', () => {
    if (last && !current) dispatch({ command: 'open', path: last.path, siblings: [...last.siblings] })
  })
  const quick = element('div', 'ui-browser-quick')
  quick.setAttribute('role', 'group')
  quick.setAttribute('aria-label', '当前设计快捷操作')
  for (const [command, label, iconId] of QUICK_ACTIONS) {
    quick.append(button(command, label, iconId, () => dispatch({ command })))
  }
  const hint = element('p', 'ui-browser-hint')
  home.append(summary, resume, quick, hint)

  function dispatch(detail) {
    if (connected !== true || disposed) return
    win.dispatchEvent(new win.CustomEvent('studio:action', { detail }))
  }

  async function toggleDock() {
    if (pending || connected !== true) return
    const next = !docked
    const request = Symbol()
    pending = request
    paintConnection()
    try {
      const result = await browser.request(next ? 'dock' : 'undock', {})
      if (disposed || pending !== request) return
      if (result === false || result?.ok === false) throw new Error()
      docked = typeof result?.dock === 'boolean' ? result.dock : next
    } catch {
      if (disposed || pending !== request) return
      toast(next ? '悬浮窗未打开，请检查 AiCode 悬浮窗权限后重试。' : '悬浮窗未关闭，请重试。', 'error')
    }
    pending = null
    paintConnection()
  }

  function paintConnection() {
    const ready = connected === true
    const state = ready ? '已连接' : connected === false ? '已断开' : '连接中'
    if (connection.textContent !== state) connection.textContent = state
    connection.dataset.connected = String(connected)
    dock.disabled = !ready || Boolean(pending)
    dock.setAttribute('aria-busy', String(Boolean(pending)))
    dock.setAttribute('aria-pressed', String(docked))
    dock.lastElementChild.textContent = pending ? '请稍候…' : docked ? '关闭悬浮' : '悬浮对照'
    resume.disabled = !ready || !last || Boolean(current)
    for (const control of quick.children) control.disabled = !ready || !current
    hint.textContent = ready
      ? '点 AiCode「会话」聊天，点「浏览器」回来。只有悬浮窗能与聊天同屏。'
      : connected === false ? '连接已断开。请回 AiCode 插件页重新打开工作台。' : '正在连接 AiCode，请稍候…'
  }

  function paintDesign() {
    const page = current || last
    const count = page ? page.siblings.length + 1 : 0
    mode.textContent = page ? `${current ? '已打开' : '上次设计'} · ${count} 屏` : '内置浏览器'
    title.textContent = page?.title || '开始设计'
    title.title = title.textContent
    path.textContent = page?.location || workspace.split('/').filter(Boolean).pop() || '请先在 AiCode 选择工作区'
    path.title = path.textContent
    resume.hidden = !last || Boolean(current)
    quick.hidden = !current
    paintConnection()
  }

  function onState({ detail }) {
    if (!detail || typeof detail !== 'object') return
    if (typeof detail.connected === 'boolean') connected = detail.connected
    if (typeof detail.dock === 'boolean') docked = detail.dock
    if (connected === false) pending = null
    if (Object.hasOwn(detail, 'current')) last = pageInfo(detail.current, workspace)
    paintDesign()
  }

  function onCurrent({ detail }) {
    current = pageInfo(detail, workspace)
    if (current) last = current
    paintDesign()
  }

  win.addEventListener('studio:state', onState)
  win.addEventListener('studio:current', onCurrent)
  paintDesign()
  return {
    home, connection, dock,
    update(next) {
      const nextWorkspace = typeof next.workspace === 'string' ? next.workspace : ''
      if (workspace !== nextWorkspace || contextKey !== next.contextKey) {
        last = !workspace ? pageInfo(browser.state?.current, nextWorkspace) : null
        workspace = nextWorkspace
        contextKey = next.contextKey
        current = null
      }
      if (typeof next.getCurrentPreviewSource === 'function') {
        current = pageInfo(next.getCurrentPreviewSource(), workspace)
        if (current && current.path === last?.path) current.siblings = last.siblings
      }
      paintDesign()
    },
    dispose() {
      disposed = true
      win.removeEventListener('studio:state', onState)
      win.removeEventListener('studio:current', onCurrent)
    },
  }
}
