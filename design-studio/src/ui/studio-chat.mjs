import { ChatProblem, INPUT_LIMIT, NEEDS_INPUT, pollPhase, replyFor, requestFor, runReader, sameContext, watchRun } from './studio-chat-run.mjs'
import { CHAT_STYLE } from './studio-chat-styles.mjs'

const TRACK_LIMIT = 20 * 60 * 1000
const UNCONFIRMED_LIMIT = 30000
const STALE = '页面或会话已切换，已停止跟踪。请回原对话核对'
const OFFLINE = '连接中断，请回原对话核对'

export function createChat(api) {
  const doc = api.root.ownerDocument
  const host = api.aicode || doc.defaultView?.aicode
  const chat = host?.chat
  const readRun = runReader(chat)
  let level = 0, active = null, last = null, destroyed = false, pollTimer, lightTimer, binding, result, lit = false
  const node = (tag, cls = '', text = '') => {
    const el = doc.createElement(tag)
    el.className = cls
    el.textContent = text
    return el
  }
  const button = (text, run, cls) => {
    const el = node('button', cls, text)
    el.type = 'button'
    el.addEventListener('click', () => { if (!destroyed && !el.disabled) run() })
    return el
  }
  const root = node('section', 'ds-chat')
  root.setAttribute('aria-label', 'AI 设计对话')
  const top = node('div', 'dsc-row dsc-top')
  const indicator = node('div', 'dsc-status')
  indicator.setAttribute('role', 'status')
  const full = button('全屏', () => show(level === 2 ? 1 : 2))
  const toggle = button('对话 ↑', () => show(level ? 0 : 1))
  const elapsed = node('span', 'ds-ai-time')
  elapsed.setAttribute('role', 'timer')
  const feedback = node('div', 'ds-ai-feedback')
  feedback.append(indicator, elapsed)
  top.append(feedback, full, toggle)
  const body = node('div', 'dsc-body')
  const info = node('p', 'dsc-text')
  const tools = node('div', 'dsc-tools')
  const request = node('p', 'dsc-request')
  const reply = node('p', 'dsc-reply')
  reply.setAttribute('aria-live', 'polite')
  body.append(info, tools, request, reply)
  const actions = node('div', 'dsc-actions')
  const locate = button('定位修改', () => {
    if (result && belongs(result) && result.fingerprint === api.state().fingerprint) {
      show(0)
      light(result.focus)
    } else sync()
  })
  actions.append(locate, button('前后对比', () => tool('compare')), button('撤销', () => tool('undo')),
    button('详情', () => { show(2); body.scrollTop = body.scrollHeight }))
  const retry = button('重试刷新', () => {
    if (active || !last?.retry || !belongs(last)) return sync()
    if (api.blocked?.()) return api.notice('请先完成或取消正在进行的操作')
    active = last
    last.retry = false
    controls()
    void complete(last)
  }, 'dsc-retry')
  const form = node('div', 'dsc-compose')
  const chip = button('', () => { show(1); body.scrollTop = 0 }, 'dsc-chip dsc-clip')
  const input = node('textarea')
  input.rows = 1
  input.maxLength = INPUT_LIMIT
  input.placeholder = '告诉 AI 怎么改…'
  input.setAttribute('aria-label', '告诉 AI 怎么修改')
  input.addEventListener('input', controls)
  const send = button('发送', submit, 'dsc-send')
  form.append(chip, input, send)
  root.append(node('style', '', CHAT_STYLE), top, body, actions, retry, form)
  api.root.append(root)

  function show(next) {
    level = next
    root.setAttribute('data-level', String(next))
    body.hidden = full.hidden = !level
    full.textContent = level === 2 ? '半屏' : '全屏'
    toggle.textContent = level ? '收起 ↓' : '对话 ↑'
    toggle.setAttribute('aria-expanded', String(!!level))
  }

  function tool(id) {
    show(0)
    api.tool(id)
  }

  function status(text, tone = '', time = active?.time || '') {
    if (destroyed) return
    elapsed.textContent = time
    elapsed.hidden = !time
    if (text === indicator.textContent && tone === indicator.getAttribute('data-tone')) return
    api.root.setAttribute('data-ai', String(!!time || tone === 'working' || tone === 'approval'))
    indicator.textContent = text
    indicator.setAttribute('data-tone', tone)
    api.onStatus?.(text)
  }

  function controls() {
    input.disabled = !!active && !active.accepted
    send.disabled = !!active || !input.value.trim()
    retry.hidden = !!active || !last?.retry
    actions.hidden = !result
    locate.disabled = !result?.focus.length
  }

  function belongs(job, state = api.state()) {
    return sameContext(job, state) && job.path === state.source?.url
  }

  function clearLight() {
    clearTimeout(lightTimer)
    if (lit) api.highlight([], 'good')
    lit = false
  }

  function light(focus) {
    if (!focus.length) return
    lit = api.highlight(focus, 'good') !== false
    clearTimeout(lightTimer)
    lightTimer = setTimeout(clearLight, 2200)
  }

  function forget() {
    last = result = null
    request.textContent = reply.textContent = ''
    request.hidden = reply.hidden = true
  }

  function sync() {
    if (destroyed) return
    const state = api.state()
    const { workspace, contextKey, sessionId, source, items = [], region, notes, scope, refs = [], targets = [] } = state
    const stopped = !!active && !belongs(active, state)
    if (!binding || !belongs(binding, state)) {
      if (binding) {
        active?.stopClock?.()
        active?.cancelWait?.()
        active = null
        clearTimeout(pollTimer)
        clearLight()
        input.value = ''
        show(0)
      }
      binding = { workspace, contextKey, sessionId, path: source?.url }
      forget()
      if (stopped) status(STALE, 'waiting')
      else if (!source) status('请先打开或新建设计')
      else if (!sessionId) status('未连接会话')
      else status('AI 已就绪')
    } else if (result && result.fingerprint !== state.fingerprint) {
      clearLight()
      result = null
      status('页面版本已变化，请重新核对')
    }
    const selection = items.length ? `已选 ${items.length}` : region ? '框选' : notes ? '标注' : ''
    const label = [selection, refs.length ? `参考 ${refs.length}` : ''].filter(Boolean).join(' · ')
    chip.textContent = label || '＋'
    chip.setAttribute('aria-label', label ? `查看${label}` : '查看选区与参考')
    const page = source ? `当前页面：${source.title || source.url}` : '打开设计后，可以在这里告诉 AI 怎么修改。'
    const hint = result ? (result.focus.length ? '定位显示本次请求的选区，实际变化请查看前后对比。' : '本次没有指定位置，请查看前后对比。') : ''
    info.textContent = [page, selection, notes, targets.length ? `目标文件：${targets.length} 个` : '', hint].filter(Boolean).join('\n')
    tools.replaceChildren()
    if (source) {
      tools.append(button(`范围：${scope || '当前页面'}`, () => tool('scope')), button('添加参考', () => tool('references')))
      if (selection) tools.append(button('清除选区', () => { api.clear(); sync() }))
      refs.forEach(({ label }, i) => tools.append(button(`移除参考 ${i + 1}：${label}`, () => { api.removeRef(i); sync() })))
    } else tools.append(button('新建设计', () => tool('new')))
    if (!source || !sessionId) tools.append(button('按会话打开', () => tool('session')))
    controls()
  }

  function compose(text, beforeCommit) {
    if (destroyed) return false
    if (typeof text !== 'string' || input.disabled || input.readOnly) { api.notice('当前无法编辑对话，请稍后重试'); return false }
    sync()
    const value = [input.value, text].filter(Boolean).join('\n')
    if (value.length > INPUT_LIMIT) { api.notice('输入内容超过 4000 字，未添加'); return false }
    if (beforeCommit && beforeCommit() !== true) { api.notice('无法设置修改范围，未生成草稿'); return false }
    input.value = value
    controls()
    api.notice('')
    api.close()
    show(1)
    input.focus({ preventScroll: true })
    input.setSelectionRange(value.length, value.length)
    input.scrollTop = input.scrollHeight
    return true
  }

  function current(job) {
    if (destroyed || active !== job) return false
    if (belongs(job)) return true
    sync()
    return false
  }

  async function checkContext(job) {
    const context = await host.context()
    if (!sameContext(job, context)) throw new ChatProblem('会话或工作区已变化，请重新连接')
    if (!job.sentAt && context.visible === false) throw new ChatProblem('工作台不在前台，未发送')
    return current(job)
  }

  function finish(job, text, tone = 'error') {
    if (!current(job)) return
    clearTimeout(pollTimer)
    job.stopClock?.()
    active = null
    if (tone !== 'done') clearLight()
    controls()
    status(text, tone)
    sync()
  }

  async function submit() {
    if (destroyed || active || !input.value.trim()) return
    sync()
    const state = api.state()
    if (!state.source) { show(1); return }
    if (!state.sessionId) { tool('session'); return }
    if (api.blocked?.()) { api.notice('请先完成或取消正在进行的操作'); return }
    const { workspace, contextKey, sessionId, source } = state
    const stamp = Date.now()
    const job = { workspace, contextKey, sessionId, path: source.url, id: source.id, input: input.value }
    try {
      Object.assign(job, requestFor(state, job.input, stamp))
    } catch (error) { status(error instanceof ChatProblem ? error.message : '请重新核对修改范围', 'error'); return }
    active = job
    if (last) last.retry = false
    result = null
    clearLight()
    controls()
    status('正在核对当前会话', 'working')
    try {
      if (!await checkContext(job)) return
      const baseline = await readRun(sessionId)
      if (!current(job)) return
      if (baseline.pendingApproval || baseline.phase === 'waiting') return finish(job, `${NEEDS_INPUT}，本次未发送`, 'approval')
      if (['queued', 'working'].includes(baseline.phase)) return finish(job, '原会话正在处理，暂未发送', 'waiting')
      job.baseline = baseline
      status('正在保存修改前快照', 'working')
      job.snapshot = await api.beforeAI()
      if (!current(job)) return
      if (!job.snapshot) return finish(job, '未保存修改前快照，未发送')
      if (!await checkContext(job)) return
      const latest = api.state()
      if (latest.source.id !== job.id || requestFor(latest, job.input, stamp).text !== job.text || input.value !== job.input) {
        return finish(job, '页面或修改范围已变化，请核对后再发送')
      }
      status('正在发送', 'working')
      job.sentAt = Date.now()
      const sent = await chat.sendMessage(sessionId, job.text)
      if (!current(job)) return
      if (sent?.sessionId !== sessionId || sent.accepted !== true) return finish(job, '未确认发送成功，请回原对话核对')
      job.accepted = true
      last = job
      request.hidden = false
      request.textContent = `我的要求：${job.input}`
      reply.hidden = true
      reply.textContent = input.value = ''
      controls()
      status('已发送，等待本轮状态', 'working')
      job.stopClock = watchRun(job, () => current(job), (time, delayed) => {
        job.time = time
        elapsed.textContent = time
        elapsed.hidden = false
        if (delayed && indicator.getAttribute('data-tone') === 'working') status('状态更新延迟，正在等待连接', 'waiting')
      }, () => finish(job, '轮询中断，已停止跟踪，请回原会话核对'))
      void poll(job)
    } catch (error) {
      finish(job, error instanceof ChatProblem ? error.message : job.sentAt ? '发送结果未知，请回原对话核对' : '连接中断，未发送')
    }
  }

  async function poll(job) {
    try {
      if (!current(job)) return
      const elapsed = Date.now() - job.sentAt
      if (elapsed >= TRACK_LIMIT) return finish(job, '跟踪超时，请回原对话核对')
      if (!await checkContext(job)) return
      const run = await readRun(job.sessionId)
      if (!current(job)) return
      job.lastPoll = Date.now()
      job.disconnects = 0
      const phase = pollPhase(job, run)
      if (phase === 'failed') return finish(job, 'AI 处理失败或已取消，请回原对话查看')
      if (phase === 'success') {
        job.completed = run
        return await complete(job)
      }
      if (phase === 'waiting') {
        clearLight()
        status(NEEDS_INPUT, 'approval')
      }
      else if (phase === 'working') {
        status(run.label, 'working')
        if (!lit && job.focus.length) lit = api.highlight(job.focus, 'active') !== false
      } else if (phase === 'queued') status('排队中', 'working')
      else if (elapsed >= UNCONFIRMED_LIMIT) return finish(job, '未确认本轮结果，请回原对话核对', 'waiting')
      else status('已发送，等待本轮状态', 'working')
    } catch (error) {
      if (!current(job)) return
      if (error instanceof ChatProblem) return finish(job, error.message)
      job.disconnects = (job.disconnects || 0) + 1
      if (job.disconnects >= 3) return finish(job, OFFLINE)
      status('连接中断，正在重新查询', 'waiting')
    }
    if (current(job)) pollTimer = setTimeout(() => poll(job), 1200)
  }

  async function loadReply(job) {
    try {
      const messages = await chat.listMessages(job.sessionId, { limit: 12, after: job.sentAt - 1 })
      const content = replyFor(messages, job.sessionId, job.text)
      if (content && !destroyed && job === last && belongs(job)) {
        reply.textContent = `AI 回复：${content}`
        reply.hidden = false
      }
    } catch {}
  }

  const paused = () => doc.hidden || api.refreshReady?.() === false

  function waitForCanvas(job) {
    status('AI 已完成，等待工作台恢复后刷新', 'waiting')
    host.browser?.diagnose?.('chat.deferred')
    let timer, attempts = 0
    function cancel() {
      doc.removeEventListener?.('visibilitychange', resume)
      clearTimeout(timer)
      job.cancelWait = null
    }
    function resume() {
      clearTimeout(timer)
      if (!current(job)) return cancel()
      if (doc.hidden) return
      if (paused() && ++attempts < 40) {
        timer = setTimeout(resume, 250)
        return
      }
      cancel()
      if (paused()) return refreshFailed(job)
      void complete(job)
    }
    job.cancelWait = cancel
    doc.addEventListener('visibilitychange', resume)
    resume()
  }

  function refreshFailed(job) {
    if (!current(job)) return
    job.retry = true
    host.browser?.diagnose?.('chat.refreshFailed')
    finish(job, '刷新失败，已保留原画面')
  }

  async function complete(job) {
    job.stopClock?.()
    job.time = ''
    const resuming = job.completing
    job.completing = true
    try {
      if (!await checkContext(job)) return
      if (!resuming) void loadReply(job)
      if (paused()) return waitForCanvas(job)
      if (resuming) {
        status('正在核对本轮修改', 'working')
        const run = await readRun(job.sessionId)
        if (!current(job)) return
        const keys = ['runId', 'startedAt', 'finishedAt'].filter(key => job.completed[key] != null)
        if (!keys.length || keys.some(key => run[key] !== job.completed[key]) || pollPhase(job, run) !== 'success') {
          return finish(job, '会话轮次已变化，请回原对话核对', 'waiting')
        }
        if (paused()) return waitForCanvas(job)
      }
      if (api.blocked?.()) return refreshFailed(job)
      status('正在刷新页面', 'working')
      let ready = false
      try { ready = await api.refresh() === true } catch {}
      if (!current(job)) return
      if (!ready) return paused() ? waitForCanvas(job) : refreshFailed(job)
      job.refreshed = true
      if (!await checkContext(job)) return
      const changed = await api.afterAI(job.snapshot)
      if (!current(job)) return
      if (changed !== true) return finish(job, 'AI 已结束，未确认本页变化', 'waiting')
      host.browser?.diagnose?.('chat.updated')
      result = { ...binding, focus: job.focus, fingerprint: api.state().fingerprint }
      clearLight()
      light(job.focus)
      finish(job, '页面已更新', 'done')
    } catch (error) {
      if (!(error instanceof ChatProblem) && resuming && !job.refreshed) return refreshFailed(job)
      finish(job, error instanceof ChatProblem ? error.message : job.refreshed ? '未能核对修改后版本' : OFFLINE)
    }
  }

  function back() {
    if (!level || destroyed) return false
    show(level - 1)
    return true
  }

  function destroy() {
    if (destroyed) return
    destroyed = true
    active?.cancelWait?.()
    active?.stopClock?.()
    active = null
    clearTimeout(pollTimer)
    clearLight()
    forget()
    input.value = ''
    root.remove()
  }

  show(0)
  sync()
  return { compose, status, sync, back, busy: () => !!active, destroy }
}
