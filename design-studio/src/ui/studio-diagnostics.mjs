const style = `
.ds-log { color:#172b48; font:14px/1.5 system-ui,sans-serif; padding:4px 0; overflow-wrap:anywhere; }
.ds-log .log-bar { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
.ds-log button { min-height:44px; flex:1; border:1px solid #ced9e8; border-radius:10px; color:#234569; background:#fff; font:inherit; padding:6px 9px; white-space:nowrap; }
.ds-log button:disabled { opacity:.6; }
.ds-log .log-copy { background:#215ece; border-color:#215ece; color:white; }
.ds-log .log-danger { color:#ac2d28; }
.ds-log .log-meta { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; }
.ds-log label { display:flex; align-items:center; min-height:44px; gap:5px; }
.ds-log input { width:18px; height:18px; accent-color:#215ece; }
.ds-log small { display:block; color:#526783; font-size:12px; font-variant-numeric:tabular-nums; }
.ds-log article { padding:10px 0; border-top:1px solid #e2e8f0; }
.ds-log article small { margin-bottom:3px; }
.ds-log article b { margin-right:6px; color:#325685; }
.ds-log article[data-level=warn] b { color:#915100; }
.ds-log article[data-level=error] b { color:#ae2929; }
.ds-log .log-confirm { background:#fff4ee; border-radius:10px; padding:10px; margin:8px 0; }
.ds-log .log-confirm .log-bar { margin-top:8px; }
.ds-log [hidden] { display:none; }
`
const levels = { info: '信息', warn: '警告', error: '错误' }

export function openDiagnostics({ sheet, aicode, notice }) {
  let closed = false, entries = [], version = '', busy = false
  const host = sheet('运行日志', () => { closed = true })
  const node = (tag, text = '', cls = '') => {
    const el = host.ownerDocument.createElement(tag)
    el.className = cls
    el.textContent = text
    return el
  }
  function button(text, action, cls) {
    const el = node('button', text, cls)
    el.type = 'button'
    el.addEventListener('click', action)
    return el
  }
  const root = node('section', '', 'ds-log')
  const actions = node('div', '', 'log-bar')
  const meta = node('div', '', 'log-meta')
  const status = node('small')
  status.setAttribute('role', 'status')
  const label = node('label')
  const filter = node('input')
  filter.type = 'checkbox'
  label.append(filter, '仅异常')
  filter.addEventListener('change', render)
  meta.append(status, label)
  const list = node('div')
  const confirm = node('div', '清空当前工作台的运行日志？此操作不会删除 AiCode 宿主日志。', 'log-confirm')
  const choices = node('div', '', 'log-bar')
  const refresh = button('刷新', () => load(false))
  const copy = button('复制日志', copyVisible, 'log-copy')
  const clear = button('清空', () => { confirm.hidden = false; cancel.focus() }, 'log-danger')
  const cancel = button('取消', () => { confirm.hidden = true; clear.focus() })
  const remove = button('确认清空', () => load(true), 'log-danger')
  choices.append(cancel, remove)
  confirm.append(choices)
  confirm.hidden = true
  actions.append(refresh, copy, clear)
  root.append(node('style', style), actions, confirm, meta,
    node('small', '仅保留最近 200 条，切换绑定、重新配对或停止服务后重置。复制仅包含当前筛选结果。'), list)
  host.append(root)

  const visible = () => filter.checked ? entries.filter(row => row.level !== 'info') : entries
  const stamp = row => new Date(row.time).toISOString()
  const detail = row => `${row.event}${row.fingerprint ? ` · 版本 ${row.fingerprint}` : ''}${row.count ? ` ×${row.count}` : ''}`
  function controls() {
    refresh.disabled = remove.disabled = cancel.disabled = filter.disabled = busy
    clear.disabled = busy || !entries.length
    copy.disabled = busy || !visible().length
  }
  function render() {
    const rows = visible()
    status.textContent = `v${version} · ${rows.length} / ${entries.length} 条`
    list.replaceChildren()
    if (!rows.length) list.append(node('p', filter.checked ? '暂无异常记录' : '暂无运行日志'))
    for (const row of rows) {
      const item = node('article')
      item.dataset.level = row.level
      const time = new Date(row.time).toLocaleTimeString('zh-CN', { hour12: false })
      item.append(node('small', `${time} · ${detail(row)}`), node('b', levels[row.level]), row.message)
      list.append(item)
    }
    controls()
  }
  async function load(erase) {
    if (closed || busy) return
    busy = true
    controls()
    status.textContent = erase ? '清空中…' : '读取中…'
    try {
      if (erase) {
        const result = await aicode.browser.request('diagnostics.clear')
        if (!result?.ok) throw new Error()
        entries = []
      } else {
        const data = await aicode.browser.request('diagnostics.list')
        entries = data.entries.slice().reverse()
        version = data.version
      }
      if (closed) return
      confirm.hidden = true
      render()
      if (erase) notice('工作台运行日志已清空。')
    } catch {
      if (!closed) status.textContent = erase ? '清空未确认，请刷新。' : '读取失败，请检查工作台连接。'
    } finally {
      busy = false
      if (!closed) controls()
    }
  }
  async function copyVisible() {
    if (closed || busy) return
    const lines = visible().slice().reverse().map(row => `${stamp(row)} [${levels[row.level]}] ${detail(row)} ${row.message}`)
    try {
      const result = await aicode.clipboard.write([`Design Studio ${version} · ${lines.length} 条`, ...lines].join('\n'))
      if (result === false || result?.ok === false) throw new Error()
      if (!closed) notice(`已复制 ${lines.length} 条运行日志。`)
    } catch { if (!closed) notice('复制失败，请检查剪贴板权限。') }
  }
  void load(false)
}
