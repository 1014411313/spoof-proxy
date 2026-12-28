const CSS = `
.ds-sessions, .ds-sessions * { box-sizing:border-box; min-width:0; max-width:100%; }
.ds-sessions { width:100%; border-radius:14px; background:#fff; color:#182841; color-scheme:light; font:400 14px/1.5 system-ui,sans-serif; overflow-wrap:anywhere; text-align:start; }
.ds-sessions, .ds-sessions .dss-list { display:grid; grid-template-columns:minmax(0,1fr); gap:10px; }
.ds-sessions .dss-head, .ds-sessions .dss-item { display:flex; align-items:center; gap:10px; }
.ds-sessions .dss-name { flex:1 1 0; font-weight:600; font-size:15px; }
.ds-sessions p { margin:0; font-size:13px; color:#53647a; }
.ds-sessions .dss-error { color:#a32a37; }
.ds-sessions .dss-item { width:100%; padding:10px 12px; border:1px solid #dbe2ee; border-radius:12px; }
.ds-sessions .dss-detail { flex:1 1 0; display:grid; gap:4px; }
.ds-sessions .dss-mark { color:#215abe; font-size:13px; flex:none; }
.ds-sessions button, .ds-sessions input { min-width:44px; min-height:44px; margin:0; padding:8px 12px; font:inherit; border-radius:10px; }
.ds-sessions input { width:100%; border:1px solid #d4ddea; color:inherit; background:#f6f8fc; font-size:16px; }
.ds-sessions button { flex:none; background:#eef3ff; color:#215abe; border:0; cursor:pointer; font-weight:600; white-space:normal; }
.ds-sessions button.dss-item { background:#fff; color:inherit; text-align:start; border:1px solid #dbe2ee; }
.ds-sessions button.dss-open { background:#235acc; color:#fff; }
.ds-sessions button:active { background:#dfe9ff; color:#183974; }
.ds-sessions button:disabled { color:#53647a; background:#f2f5fa; cursor:default; }
.ds-sessions :focus-visible { outline:2px solid #235acc; outline-offset:-2px; }
@media (max-width:360px) { .ds-sessions .dss-item { padding:9px; gap:6px; } .ds-sessions button { padding-inline:9px; } }
`

const unavailable = { missing: '缺少入口', upgrade: '需要升级', blocked: '无法核验' }
const identifier = value => typeof value === 'string' && value.length > 0 && value.length <= 256
  && value === value.trim() && !/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/u.test(value)
const entryPath = value => typeof value === 'string' && /\.html?$/iu.test(value)
  && !/[\\?#:%\u0000-\u001f]/u.test(value) && value.split('/').every(part => part && part !== '.' && part !== '..')

export function openSessions(api) {
  let task = new AbortController()
  const host = api.sheet('按会话打开', () => task.abort())
  const { contextKey, workspace, sessionId, source } = api.state()
  let pageId = source?.id, pageUrl = source?.url
  let sessions, query = ''
  function el(tag, cls = '', text = '') {
    const node = host.ownerDocument.createElement(tag)
    node.className = cls
    node.textContent = text
    return node
  }
  const root = el('section', 'ds-sessions')
  const header = el('div', 'dss-head')
  const status = el('p')
  status.setAttribute('role', 'status')
  const list = el('div', 'dss-list')
  root.append(el('style', '', CSS), header, status, list)
  host.append(root)

  function sameOwner(state) {
    return state.contextKey === contextKey && state.workspace === workspace && state.sessionId === sessionId
  }
  function current(signal) {
    if (signal.aborted) return false
    const state = api.state()
    return sameOwner(state) && state.source?.id === pageId && state.source?.url === pageUrl
  }
  function stale(signal) {
    if (signal.aborted) return
    task.abort()
    header.replaceChildren()
    list.replaceChildren()
    status.className = 'dss-error'
    status.textContent = '页面或会话已切换，请关闭后重新打开。'
  }
  function button(title, click, cls = '', label = title) {
    const node = el('button', cls, title)
    node.type = 'button'
    node.setAttribute('aria-label', label)
    const { signal } = task
    node.addEventListener('click', () => {
      if (signal.aborted || node.disabled) return
      if (!current(signal)) return stale(signal)
      click()
    })
    return node
  }
  function show(title, message, action) {
    task.abort()
    task = new AbortController()
    header.replaceChildren(el('span', 'dss-name', title))
    if (action) header.append(button(...action))
    status.className = ''
    status.textContent = message
    list.replaceChildren()
    host.scrollTop = 0
    return task.signal
  }
  function fail(signal, message, title, retry) {
    if (!current(signal)) return stale(signal)
    status.className = 'dss-error'
    status.textContent = message
    list.replaceChildren(button(title, retry))
  }

  async function refresh() {
    const signal = show('选择会话', '正在获取会话列表…')
    try {
      const result = await api.aicode.browser.request('design.sessions', {})
      if (!current(signal)) return stale(signal)
      if (result?.ok !== true || !Array.isArray(result.sessions)) throw new Error()
      sessions = result.sessions.filter(row => identifier(row?.id)).map(({ id, title }, i) => ({
        id, title: typeof title === 'string' && title.trim() ? title.trim() : `未命名会话 ${i + 1}`,
      }))
      query = ''
      choose()
    } catch { fail(signal, '无法读取会话列表，请检查工作台连接。', '重试', refresh) }
  }

  function choose() {
    const signal = show('选择会话', '点选后才会从这条会话的近期消息中查找设计。', ['刷新', refresh])
    if (!sessions.length) {
      status.textContent = '当前工作区暂无可选会话。'
      return
    }
    const rows = el('div', 'dss-list')
    function filter(value) {
      if (!current(signal)) return stale(signal)
      query = value
      const keyword = query.trim().toLowerCase()
      rows.replaceChildren()
      for (const session of sessions) {
        if (!session.title.toLowerCase().includes(keyword)) continue
        const mark = session.id === sessionId ? '当前绑定' : '查找设计'
        const row = button('', () => discover(session), 'dss-item', `${session.title}，${mark}`)
        row.append(el('span', 'dss-name', session.title), el('span', 'dss-mark', mark))
        rows.append(row)
      }
      if (!rows.children.length) rows.append(el('p', '', '没有匹配的会话，请换个关键词。'))
    }
    if (sessions.length > 8) {
      const search = el('input')
      search.type = 'search'
      search.placeholder = '搜索会话标题'
      search.setAttribute('aria-label', search.placeholder)
      search.value = query
      search.addEventListener('input', () => filter(search.value))
      list.append(search)
    }
    list.append(rows)
    filter(query)
  }

  function confirmAssist(session, assistance) {
    show(session.title, '将向上方会话发送一次 AI 请求，消耗该会话的 token。打开页面前不会更改当前绑定。', ['返回', () => discover(session)])
    list.append(el('strong', '', '只查找现有页面'),
      el('p', '', '请 AI 返回能直接预览的 HTML 路径，不创建或修改文件。'),
      button('发送查找请求', () => ask(session, assistance.find), 'dss-find dss-open'),
      el('strong', '', '找不到时新建预览'),
      el('p', '', '优先复用已有页面。没有合适的页面时，请 AI 在原项目的 design 目录另建静态 HTML，不覆盖原文件，不改业务代码。'),
      button('发送并允许补建', () => ask(session, assistance.prepare), 'dss-prepare'))
  }

  function follow(session, signal, progress) {
    const retry = () => discover(session, true)
    if (progress?.state === 'failed') return fail(signal, progress.message || '未完成，请回原会话核对。', '重新查找', retry)
    status.textContent = progress?.state === 'approval' ? '请到原会话处理授权或提问，确认后自动继续。' : 'AI 正在核对项目入口，完成后会自动查找。'
    list.replaceChildren(button('重新查找', retry))
    const timer = setTimeout(() => { if (current(signal)) void discover(session, true) }, 2000)
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  }

  async function ask(session, candidateId) {
    const signal = show(session.title, '正在提交给原会话…')
    try {
      const result = await api.aicode.browser.request('design.assist', { sessionId: session.id, candidateId })
      if (!current(signal)) return stale(signal)
      if (result?.ok !== true || result.sessionId !== session.id || !result.progress) throw new Error()
      follow(session, signal, result.progress)
    } catch { fail(signal, '未确认发送结果，请先回原会话核对，不要重复发送。', '重新查找', () => discover(session)) }
  }

  async function discover(session, tracking = false) {
    const signal = show(session.title, '正在查找可打开的设计…', ['切换会话', choose])
    const retry = () => discover(session, tracking)
    try {
      const result = await api.aicode.browser.request('design.candidates', { sessionId: session.id })
      if (!current(signal)) return stale(signal)
      if (result?.ok !== true || (result.sessionId !== undefined && result.sessionId !== session.id)) throw new Error()
      if (!Array.isArray(result.candidates)) {
        if (!result.progress) throw new Error()
        if (tracking) return follow(session, signal, result.progress)
        status.textContent = '会话任务尚未完成，请稍后再查找。'
      } else {
        const readyCount = result.candidates.filter(item => item.kind === 'ready').length
        status.textContent = readyCount ? '核对路径后打开，工作台会绑定到这条会话。' : '近期消息中没有找到可直接预览的设计入口。'
        if (tracking && !readyCount) status.textContent = '原会话已结束，未核验到可用页面。请查看原会话的回复，或允许 AI 补建静态预览。'
        if (result.progress?.state === 'failed') status.textContent = result.progress.message || '任务未完成，请回原会话核对。'
        const help = result.assistance
        const assist = identifier(help?.find) && identifier(help?.prepare)
          ? button('请原会话 AI 找入口', () => confirmAssist(session, help), 'dss-assist') : null
        if (!readyCount && assist) list.append(assist)
        for (const item of result.candidates) {
          const row = el('div', 'dss-item')
          const detail = el('div', 'dss-detail')
          const ready = item.kind === 'ready' && identifier(item.id) && entryPath(item.entry)
          const name = item.entry || (item.project === '.' ? '工作区根目录' : item.project)
          detail.append(el('strong', '', name || '未命名项目'))
          row.append(detail)
          if (ready) {
            if (item.recommended) detail.append(el('span', 'dss-mark', '原会话 AI 指定入口'))
            row.append(button('打开并绑定', () => open(session, item), 'dss-open', `打开并绑定 ${item.entry}`))
          } else {
            const reason = typeof item.reason === 'string' && item.reason ? ` · ${item.reason}` : ''
            detail.append(el('p', '', `${unavailable[item.kind] || '暂不可用'}${reason}`))
          }
          list.append(row)
        }
        if (readyCount && assist) list.append(assist)
      }
      list.append(button('重新查找', retry))
    } catch { fail(signal, '查找失败，请核对会话是否仍在当前工作区。', '重新查找', retry) }
  }

  async function open(session, item) {
    const signal = show(session.title, '正在核对并打开设计…', ['取消打开', choose])
    try {
      const binding = { sessionId: session.id, candidateId: item.id }
      const result = await api.aicode.browser.request('design.open', binding)
      if (!current(signal)) return stale(signal)
      const { path, siblings, sessionId: target } = result
      const prefix = `${workspace}/`
      if (result.ok === false || target !== session.id || path !== prefix + item.entry || !Array.isArray(siblings)
        || !siblings.every(file => typeof file === 'string' && file.startsWith(prefix) && entryPath(file.slice(prefix.length)))) throw new Error()
      const loaded = await api.openPath(path, siblings, () => current(signal), signal, binding)
      if (signal.aborted) return
      const state = api.state()
      if (loaded !== true) throw new Error()
      if (!sameOwner(state) || state.source?.url !== path) return stale(signal)
      pageId = state.source.id
      pageUrl = path
      await bind(session)
    } catch { fail(signal, '未能打开设计，请重新查找入口。', '重新查找', () => discover(session)) }
  }

  async function bind(session) {
    const signal = show(session.title, '设计已打开，正在绑定会话…')
    try {
      const result = await api.bind(session.id, pageUrl, session.title)
      if (result === false || result?.ok === false) throw new Error()
    } catch { return fail(signal, '设计已打开，但会话未绑定。', '重试绑定', () => bind(session)) }
    if (signal.aborted) return
    const state = api.state()
    if (state.contextKey !== contextKey || state.workspace !== workspace || state.source?.id !== pageId || state.source?.url !== pageUrl
      || (state.sessionId !== sessionId && state.sessionId !== session.id)) return stale(signal)
    api.close()
    api.notice('已打开设计并绑定会话。')
  }

  void refresh()
}
