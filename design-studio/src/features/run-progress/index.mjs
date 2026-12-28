import {
  RUN_PHASE_LABELS,
  boundedText,
  createRunProgressState,
  formatRunDuration,
  getRunProgressView,
  isRunActive,
  reduceRunProgress,
} from './state.mjs'

const QUEUED_NOTICE = '任务已排队，尚未开始。'
const IDLE_NOTICE = '当前会话暂无运行任务。'
const CSS = `
.run-progress,
.run-progress * { box-sizing: border-box; }
.run-progress {
  --rp-bg: var(--surface, #202326);
  --rp-panel: var(--surface-muted, #181a1d);
  --rp-line: var(--line, #39424a);
  --rp-text: var(--text, #eff2f5);
  --rp-muted: var(--text-muted, #bbc4d0);
  --rp-subtle: var(--text-subtle, #a0acba);
  --rp-accent: var(--accent, #8cb8ff);
  --rp-success: var(--success, #72d6a0);
  --rp-warning: var(--warning, #f6c66f);
  --rp-danger: var(--danger, #ff939d);
  --rp-gap: var(--ds-gap, 8px);
  --rp-pad: var(--ds-pad, 12px);
  width: min(100%, 760px);
  min-width: 0;
  margin: auto;
  padding: var(--rp-pad);
  color: var(--rp-text);
  font: var(--ds-body, 13px)/1.48 var(--font, system-ui, sans-serif);
  overflow-wrap: anywhere;
}
.run-progress [hidden] { display: none !important; }
.run-progress__card { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--rp-gap); min-width: 0; padding: var(--rp-pad); border: 1px solid var(--rp-line); border-radius: var(--ds-corner, 10px); background: var(--rp-bg); }
.run-progress__header { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
.run-progress__heading { min-width: 0; }
.run-progress__title { margin: 0; font-size: 14px; font-weight: 700; line-height: 1.35; }
.run-progress__status { display: inline-flex; align-items: center; gap: 6px; flex: none; padding: 4px 9px; border-radius: 8px; color: var(--rp-muted); background: var(--rp-panel); font-size: 12px; font-weight: 650; }
.run-progress__status::before { width: 7px; height: 7px; border-radius: 50%; background: currentColor; content: ''; }
.run-progress__status:is([data-phase="thinking"], [data-phase="writing"], [data-phase="checking"], [data-phase="exporting"]) { color: var(--rp-accent); background: var(--accent-soft, var(--rp-panel)); }
.run-progress__status[data-phase="waiting-user"] { color: var(--rp-warning); background: var(--warning-soft, var(--rp-panel)); }
.run-progress__status[data-phase="failed"] { color: var(--rp-danger); background: var(--danger-soft, var(--rp-panel)); }
.run-progress__status[data-phase="completed"] { color: var(--rp-success); background: var(--success-soft, var(--rp-panel)); }
.run-progress__summary { display: grid; gap: 6px; min-width: 0; }
.run-progress__activity, .run-progress__notice, .run-progress__hint, .run-progress__error { min-width: 0; margin: 0; white-space: pre-wrap; }
.run-progress__notice, .run-progress__hint { color: var(--rp-muted); font-size: var(--ds-caption, 12px); }
.run-progress__timing { display: flex; gap: 6px var(--rp-pad); flex-wrap: wrap; min-width: 0; padding: 8px 10px; background: var(--rp-panel); border-radius: 8px; font-size: var(--ds-caption, 12px); }
.run-progress__timing-item { display: inline-flex; min-width: 0; align-items: baseline; gap: 6px; }
.run-progress__timing-label, .run-progress__screen-label { color: var(--rp-subtle); flex: none; }
.run-progress__timing-item time { font-variant-numeric: tabular-nums; font-weight: 650; }
.run-progress__timing-item [data-stale="true"] { color: var(--rp-warning); }
.run-progress__screen { display: flex; gap: 6px; min-width: 0; font-size: 12px; }
.run-progress__screen-name { min-width: 0; }
.run-progress__more { min-width: 0; margin-top: var(--rp-gap); padding-inline: var(--rp-pad); border: 1px solid var(--rp-line); border-radius: var(--ds-corner, 10px); background: var(--rp-bg); }
.run-progress__more summary { display: flex; align-items: center; justify-content: space-between; min-height: 44px; gap: 8px; cursor: pointer; touch-action: manipulation; list-style: none; font-weight: 650; }
.run-progress__more summary::-webkit-details-marker { display: none; }
.run-progress__more summary::after { content: ''; width: 7px; height: 7px; margin: 0 3px 3px; transform: rotate(45deg); border-right: 1.5px solid var(--rp-muted); border-bottom: 1.5px solid var(--rp-muted); }
.run-progress__more[open] summary::after { transform: rotate(225deg); margin-block: 3px 0; }
.run-progress__mobile { display: flex; flex-wrap: wrap; gap: 5px var(--rp-pad); min-width: 0; padding-bottom: var(--rp-pad); font-size: 12px; }
.run-progress__mobile-item { min-width: 0; }
.run-progress__mobile-label { color: var(--rp-subtle); }
.run-progress__error { padding: 8px 10px; border-radius: 8px; color: var(--rp-danger); background: var(--danger-soft, var(--rp-panel)); font-size: 12px; }
.run-progress__actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; }
.run-progress__button { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; max-width: 100%; padding: 6px 10px; border: 1px solid var(--rp-line); border-radius: 8px; color: var(--rp-text); background: var(--rp-bg); cursor: pointer; touch-action: manipulation; font: inherit; font-weight: 650; }
.run-progress__button[data-primary="true"] { background: var(--rp-accent); border-color: var(--rp-accent); color: var(--on-accent, #101820); }
.run-progress__button[data-action="cancel"] { color: var(--rp-danger); }
.run-progress__button--quiet { color: var(--rp-muted); background: transparent; }
.run-progress__button:hover:not(:disabled) { border-color: var(--rp-accent); }
.run-progress__button:active:not(:disabled), .run-progress__more summary:active { opacity: .76; }
.run-progress__button:focus-visible, .run-progress__more summary:focus-visible { outline: 2px solid var(--focus, var(--rp-accent)); outline-offset: 2px; }
.run-progress__button:disabled { cursor: not-allowed; opacity: .56; }
@media (max-width: 460px) {
  .run-progress__button { flex: 1 1 auto; }
  .run-progress__timing-item:last-child { flex-basis: 100%; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .run-progress__button, .run-progress__more summary { transition: none; }
}
`

function createElement(doc, tag, className, content) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (content !== undefined) node.textContent = String(content)
  return node
}

function appendText(doc, parent, tag, className, content) {
  const node = createElement(doc, tag, className, content)
  parent.append(node)
  return node
}

function subscribeCleanup(value) {
  if (typeof value === 'function') return value
  if (value && typeof value.unsubscribe === 'function') return () => value.unsubscribe()
  if (value && typeof value.dispose === 'function') return () => value.dispose()
  if (value && typeof value.unmount === 'function') return () => value.unmount()
  return null
}

function initialSnapshot(context) {
  if (typeof context.getState === 'function') {
    try {
      const snapshot = context.getState()
      if (snapshot && typeof snapshot === 'object') return snapshot
    } catch {}
  }
  return context.state && typeof context.state === 'object' ? context.state : context
}

function formatClock(value) {
  if (!Number.isFinite(value)) return '—'
  try {
    return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(value)
  } catch {
    return new Date(value).toLocaleTimeString()
  }
}

function messageFromError(error, fallback) {
  return error instanceof Error && error.message ? error.message : fallback
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function scopeValue(value, maximum = 4096) {
  if (typeof value !== 'string') return ''
  const normalized = value.trim()
  return normalized && normalized.length <= maximum && !/[\u0000-\u001f\u007f]/u.test(normalized) ? normalized : ''
}

function sessionValue(value) {
  return scopeValue(value, 256)
}

function runSnapshot(response, now) {
  const source = isRecord(response?.run) ? response.run : isRecord(response) ? response : {}
  const status = String(source.status ?? source.phase ?? '').trim().toLowerCase().replace(/_/gu, '-')
  const queued = source.queued === true || status === 'queued' || status === 'pending' && source.running !== true
  if (queued) {
    return createRunProgressState({
      runId: scopeValue(source.runId, 128),
      phase: 'idle',
      progressText: QUEUED_NOTICE,
    }, { now })
  }
  const terminal = ['success', 'completed', 'done', 'error', 'failed', 'cancelled', 'canceled'].includes(status)
  if (source.running === true || terminal) {
    const phase = source.running === true
      ? ['waiting-user', 'waiting-for-user', 'awaiting-user', 'awaiting-user-approval'].includes(status) ? 'waiting-user' : status || 'thinking'
      : status
    return createRunProgressState({
      runId: scopeValue(source.runId, 128),
      phase,
      progressText: boundedText(source.progressText) || boundedText(source.progress) || boundedText(source.message),
      startedAt: source.startedAt ?? source.startTime,
      endedAt: source.finishedAt ?? source.endedAt,
      activeScreen: source.activeScreen ?? source.screen,
      toolName: source.toolName,
      toolCallId: source.toolCallId,
      error: source.error,
    }, { now })
  }
  return createRunProgressState({}, { now })
}

function hostEventParts(event) {
  if (!isRecord(event)) return null
  const payload = isRecord(event.payload) ? event.payload : event
  const type = boundedText(event.name ?? event.type ?? payload.type, 120)
  if (!type) return null
  return { type, payload }
}

export function mount(root, context = {}) {
  const host = typeof root === 'string' ? globalThis.document?.querySelector(root) : root
  const doc = host?.ownerDocument || globalThis.document
  if (!host || !doc || typeof host.append !== 'function') throw new TypeError('run-progress mount 需要一个可挂载的 DOM 元素')
  const options = context && typeof context === 'object' && !Array.isArray(context) ? context : {}
  const clock = typeof options.now === 'function' ? options.now : Date.now
  const readNow = () => {
    try {
      const value = clock()
      return Number.isFinite(value) ? value : Date.now()
    } catch {
      return Date.now()
    }
  }
  let disposed = false
  let removeBack = null
  let reading = false
  let navigating = false
  let observer = null
  let timer = 0
  let cancelPending = false
  let localNotice = ''
  const aicode = isRecord(options.aicode) ? options.aicode : null
  const chat = isRecord(aicode?.chat) ? aicode.chat : null
  const sessionId = sessionValue(options.sessionId)
  const workspace = scopeValue(options.workspace)
  const contextKey = scopeValue(options.contextKey)
  const getRunState = typeof chat?.getRunState === 'function' ? chat.getRunState.bind(chat) : null
  const getHostContext = typeof aicode?.context === 'function' ? aicode.context.bind(aicode) : null
  const hostEventsOn = typeof aicode?.events?.on === 'function' ? aicode.events.on.bind(aicode.events) : null
  const explicitSubscribe = typeof options.subscribe === 'function' && options.subscribe !== options.designStore?.subscribe
    ? options.subscribe
    : typeof options.callbacks?.subscribe === 'function' && options.callbacks.subscribe !== options.designStore?.subscribe
      ? options.callbacks.subscribe
      : null
  let hostScopeValid = Boolean(sessionId && workspace && contextKey && getHostContext && (getRunState || hostEventsOn))
  let state = createRunProgressState(hostScopeValid ? {} : initialSnapshot(options), { now: readNow() })
  let hostGeneration = 0
  let hostEventSequence = 0
  let hostScopeCheckTicks = 0
  let explicitUnsubscribe = null
  let hostUnsubscribe = null
  let explicitSubscriptionToken = 0
  let hostSubscriptionToken = 0
  if (hostScopeValid) localNotice = getRunState ? '正在读取当前会话运行状态。' : '等待当前会话的进度消息。'
  else if (explicitSubscribe && state.phase === 'idle') localNotice = '等待任务进度。'
  else if (!explicitSubscribe && state.phase === 'idle') localNotice = '当前页面没有可用的宿主会话运行状态或事件。'

  const style = createElement(doc, 'style')
  style.dataset.runProgress = 'true'
  style.textContent = CSS
  const app = createElement(doc, 'section', 'run-progress')
  app.setAttribute('aria-label', '助手任务进度')
  const card = createElement(doc, 'div', 'run-progress__card')
  const header = createElement(doc, 'header', 'run-progress__header')
  const heading = createElement(doc, 'div', 'run-progress__heading')
  appendText(doc, heading, 'h2', 'run-progress__title', sessionId ? '当前会话' : '当前任务')
  const status = appendText(doc, header, 'span', 'run-progress__status', RUN_PHASE_LABELS.idle)
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.setAttribute('aria-atomic', 'true')
  header.prepend(heading)

  const summary = createElement(doc, 'div', 'run-progress__summary')
  const activity = appendText(doc, summary, 'p', 'run-progress__activity', '')
  const hint = createElement(doc, 'p', 'run-progress__hint')
  const timing = createElement(doc, 'div', 'run-progress__timing')
  const startItem = createElement(doc, 'span', 'run-progress__timing-item')
  appendText(doc, startItem, 'span', 'run-progress__timing-label', '开始')
  const startedAt = appendText(doc, startItem, 'time', '', '—')
  const elapsedItem = createElement(doc, 'span', 'run-progress__timing-item')
  appendText(doc, elapsedItem, 'span', 'run-progress__timing-label', '已用时')
  const elapsed = appendText(doc, elapsedItem, 'time', '', '—')
  const silenceItem = createElement(doc, 'span', 'run-progress__timing-item')
  const silence = appendText(doc, silenceItem, 'span', '', '尚未开始')
  timing.append(startItem, elapsedItem, silenceItem)

  const screen = createElement(doc, 'div', 'run-progress__screen')
  appendText(doc, screen, 'span', 'run-progress__screen-label', '活动屏幕')
  const screenName = appendText(doc, screen, 'strong', 'run-progress__screen-name', '尚未报告屏幕')
  const mobile = createElement(doc, 'div', 'run-progress__mobile')
  mobile.setAttribute('aria-label', '手机运行环境状态')
  const details = createElement(doc, 'details', 'run-progress__more')
  const detailsLabel = appendText(doc, details, 'summary', '', '手机状态与通知')
  details.append(mobile)
  const appStateLabel = createElement(doc, 'span', 'run-progress__mobile-item')
  const permissionLabel = createElement(doc, 'span', 'run-progress__mobile-item')
  const backgroundLabel = createElement(doc, 'span', 'run-progress__mobile-item')
  mobile.append(appStateLabel, permissionLabel, backgroundLabel)
  const error = createElement(doc, 'p', 'run-progress__error')
  error.hidden = true
  error.setAttribute('role', 'alert')
  error.setAttribute('aria-live', 'assertive')
  const notice = createElement(doc, 'p', 'run-progress__notice')
  notice.hidden = true
  notice.setAttribute('role', 'status')
  notice.setAttribute('aria-live', 'polite')
  const actions = createElement(doc, 'div', 'run-progress__actions')
  const cancelAvailable = (typeof options.onCancel === 'function' || typeof options.cancel === 'function')
    && hostScopeValid && getRunState
    && (typeof options.confirmCancel === 'function' || typeof doc.defaultView?.confirm === 'function')
  const cancelButton = createElement(doc, 'button', 'run-progress__button', '取消运行')
  cancelButton.type = 'button'
  cancelButton.hidden = !cancelAvailable
  cancelButton.dataset.action = 'cancel'
  const closeButton = createElement(doc, 'button', 'run-progress__button run-progress__button--quiet', '关闭进度')
  closeButton.type = 'button'
  const inWorkbench = typeof options.navigate === 'function'
  const canReadChat = [chat?.listMessages, options.callbacks?.chat?.listMessages].some((fn) => typeof fn === 'function')
  const canSeeApprovals = [chat?.listApprovals, aicode?.tools?.pending, options.callbacks?.chat?.listApprovals, options.callbacks?.tools?.pending].some((fn) => typeof fn === 'function')
  const canCreate = inWorkbench && workspace && contextKey && getHostContext && typeof chat?.sendMessage === 'function' && (sessionId || typeof chat?.createSession === 'function')
  const canBrowse = inWorkbench && workspace && contextKey && (typeof options.onOpenPath === 'function' || typeof options.onBrowseFiles === 'function' || typeof aicode?.fs?.list === 'function')
  const nextButton = createElement(doc, 'button', 'run-progress__button run-progress__button--next')
  nextButton.type = 'button'
  nextButton.dataset.primary = 'true'
  const refreshButton = createElement(doc, 'button', 'run-progress__button run-progress__button--refresh', '刷新')
  refreshButton.type = 'button'
  closeButton.hidden = inWorkbench && typeof options.onClose !== 'function'
  closeButton.setAttribute('aria-label', '关闭进度，不取消任务')
  actions.append(nextButton, refreshButton, cancelButton, closeButton)
  card.append(header, summary, error, notice, timing, screen, hint, actions)
  app.append(card, details)
  host.append(style, app)

  function collapseDetails() {
    if (disposed || !details.open) return false
    details.open = false
    detailsLabel.focus?.()
    return true
  }
  if (typeof options.registerSystemBackHandler === 'function') removeBack = options.registerSystemBackHandler(collapseDetails)

  async function openNext() {
    if (disposed || navigating || nextButton.hidden || nextButton.disabled) return
    const route = nextButton.dataset.route
    navigating = true
    render()
    try {
      if (hostScopeValid && !await validateHostScope()) return
      if (!disposed && nextButton.dataset.route === route && !nextButton.hidden) await options.navigate(route)
    } catch (failure) {
      if (!disposed) localNotice = messageFromError(failure, '打开页面失败，请重试。')
    } finally {
      navigating = false
      render()
    }
  }

  function render() {
    if (disposed) return
    const view = getRunProgressView(state, { now: readNow(), staleAfterMs: options.staleAfterMs })
    const queued = state.phase === 'idle' && state.progressText === QUEUED_NOTICE
    const pending = state.phase === 'waiting-user'
    const completed = state.phase === 'completed'
    const idle = state.phase === 'idle' && !queued
    const canVisitAgent = inWorkbench && hostScopeValid && (canReadChat || pending && canSeeApprovals)
    const route = completed && canBrowse ? 'project' : idle && canCreate && localNotice === IDLE_NOTICE ? 'new-design' : canVisitAgent ? 'agent' : ''
    nextButton.hidden = !route
    nextButton.disabled = navigating || cancelPending
    nextButton.dataset.route = route
    nextButton.textContent = route === 'project' ? '打开项目' : route === 'new-design' ? '新建设计' : pending && canSeeApprovals ? '查看待确认事项' : '查看对话'
    refreshButton.hidden = !hostScopeValid || !getRunState
    refreshButton.disabled = reading || cancelPending
    refreshButton.textContent = reading && !view.active ? '刷新中…' : '刷新'
    status.textContent = queued ? '已排队' : pending ? '待确认' : idle && !hostScopeValid && !explicitSubscribe ? '未连接' : idle && reading && localNotice !== IDLE_NOTICE ? '读取中' : view.phaseLabel
    status.dataset.phase = state.phase
    activity.textContent = queued || state.phase === 'failed' && state.progressText === state.error ? '' : state.progressText
    if (state.toolName && view.active) activity.textContent = state.progressText ? `${state.progressText} · ${state.toolName}` : `正在使用：${state.toolName}`
    summary.hidden = !activity.textContent
    timing.hidden = state.phase === 'idle' || !view.active && state.startedAt === null
    silenceItem.hidden = !view.active || pending
    screen.hidden = !state.activeScreen?.name
    hint.textContent = pending ? '请先核对对话中的请求，再决定是否同意。'
      : completed ? '任务已结束。请在对话中核对结果，生成网页后从项目打开。'
        : state.phase === 'failed' || state.phase === 'cancelled' ? '请在 AiCode 对话中确认结果，再决定是否重试。'
          : !hostScopeValid && !explicitSubscribe ? '请先在 AiCode 打开对应对话，再查看进度。'
            : view.active && state.backgroundPolicy !== 'guaranteed' ? '建议保持 AiCode 在前台，切到后台可能中断。' : ''
    hint.hidden = !hint.textContent
    actions.hidden = nextButton.hidden && refreshButton.hidden && closeButton.hidden && (!cancelAvailable || !view.active || !hostScopeValid)
    startedAt.textContent = state.startedAt === null ? '—' : formatClock(state.startedAt)
    if (state.startedAt !== null) startedAt.dateTime = new Date(state.startedAt).toISOString()
    else startedAt.removeAttribute('datetime')
    elapsed.textContent = view.elapsedMs === null ? '—' : formatRunDuration(view.elapsedMs)
    silence.textContent = view.activityText
    silence.dataset.stale = String(view.stale)
    silence.setAttribute('aria-label', `进展状态：${view.activityText}`)
    screenName.textContent = state.activeScreen?.name || '尚未报告屏幕'
    if (state.activeScreen?.id) screenName.title = state.activeScreen.id
    else screenName.removeAttribute('title')
    appStateLabel.replaceChildren(createElement(doc, 'span', 'run-progress__mobile-label', '页面：'), doc.createTextNode(state.appState === 'foreground' ? '前台' : state.appState === 'background' ? '后台/不可见' : '宿主未提供'))
    const permissionText = { granted: '已允许', denied: '已拒绝', default: '尚未选择', prompt: '可申请', unavailable: '不可用', 'not-requested': '尚未请求', unknown: '宿主未提供' }[state.notificationPermission] || '宿主未提供'
    permissionLabel.replaceChildren(createElement(doc, 'span', 'run-progress__mobile-label', '通知：'), doc.createTextNode(permissionText))
    backgroundLabel.replaceChildren(createElement(doc, 'span', 'run-progress__mobile-label', '后台执行：'), doc.createTextNode(state.backgroundPolicy === 'guaranteed' ? '宿主已确认保障' : state.backgroundPolicy === 'foreground-only' ? '仅前台保证' : '未确认保活，后台可能中断'))
    error.hidden = state.phase !== 'failed' || !state.error
    error.textContent = state.error
    notice.hidden = !localNotice
    notice.textContent = localNotice
    cancelButton.hidden = !cancelAvailable || !view.active || !hostScopeValid
    cancelButton.disabled = cancelButton.hidden || cancelPending
    cancelButton.textContent = cancelPending ? '正在请求取消…' : '取消运行'
    cancelButton.setAttribute('aria-label', cancelPending ? '正在请求取消任务' : '请求取消任务')
  }

  function handleEvent(event) {
    if (disposed || !event || typeof event !== 'object') return
    const next = reduceRunProgress(state, event, { now: readNow(), toolPhases: options.toolPhases })
    if (next === state) return
    state = next
    if (!['app-state', 'mobile-state', 'lifecycle', 'notification-permission', 'background-policy'].includes(event.type)) localNotice = ''
    render()
  }

  function currentScopeMatches(current) {
    return isRecord(current) && current.visible !== false
      && scopeValue(current.workspace) === workspace
      && scopeValue(current.contextKey) === contextKey
      && sessionValue(current.sessionId) === sessionId
  }

  async function validateHostScope() {
    if (!hostScopeValid || disposed || !getHostContext) return false
    const generation = hostGeneration
    try {
      const current = await getHostContext()
      if (disposed || !hostScopeValid || generation !== hostGeneration) return false
      if (currentScopeMatches(current)) return true
      invalidateHostScope('当前工作区或会话已变化，已停止显示旧进度。')
      return false
    } catch (failure) {
      if (!disposed && generation === hostGeneration) {
        localNotice = `无法确认当前工作区和会话：${messageFromError(failure, '宿主上下文不可用。')}`
        render()
      }
      return false
    }
  }

  function removeHostSubscription() {
    hostSubscriptionToken += 1
    const cleanup = hostUnsubscribe
    hostUnsubscribe = null
    try { cleanup?.() } catch {}
  }

  function invalidateHostScope(message) {
    if (!hostScopeValid) return
    hostScopeValid = false
    hostGeneration += 1
    removeHostSubscription()
    state = createRunProgressState({ appState: state.appState, notificationPermission: state.notificationPermission, backgroundPolicy: state.backgroundPolicy }, { now: readNow() })
    localNotice = message
    render()
  }

  async function readCurrentHostRun() {
    if (!hostScopeValid || disposed || !getRunState || reading || cancelPending) return
    reading = true
    render()
    try { await syncHostRun() } finally {
      reading = false
      render()
    }
  }

  function applyHostSnapshot(response) {
    const next = runSnapshot(response, readNow())
    const environment = { appState: state.appState, notificationPermission: state.notificationPermission, backgroundPolicy: state.backgroundPolicy }
    const same = state.runId === next.runId && state.startedAt === next.startedAt && state.phase === next.phase
    const repeated = same && next.progressText === state.progressText && next.toolName === state.toolName && next.toolCallId === state.toolCallId && next.error === state.error
      && next.activeScreen?.name === state.activeScreen?.name && next.activeScreen?.id === state.activeScreen?.id
    if (!repeated) state = Object.freeze({ ...next, ...environment })
  }

  async function syncHostRun() {
    const generation = hostGeneration
    const sequence = hostEventSequence
    if (!await validateHostScope() || disposed || generation !== hostGeneration || sequence !== hostEventSequence) return
    try {
      const response = await getRunState(sessionId)
      if (disposed || !hostScopeValid || generation !== hostGeneration || sequence !== hostEventSequence) return
      if (!isRecord(response) || response.sessionId !== sessionId
        || (response.workspace !== undefined && scopeValue(response.workspace) !== workspace)
        || (response.contextKey !== undefined && scopeValue(response.contextKey) !== contextKey)) {
        localNotice = '宿主返回的运行状态不属于当前工作区或会话，已忽略。'
        render()
        return
      }
      if (!await validateHostScope() || disposed || generation !== hostGeneration || sequence !== hostEventSequence) return
      applyHostSnapshot(response)
      localNotice = state.phase === 'idle' && !state.progressText ? IDLE_NOTICE : state.progressText === QUEUED_NOTICE ? state.progressText : ''
      render()
    } catch (failure) {
      if (disposed || !hostScopeValid || generation !== hostGeneration || sequence !== hostEventSequence) return
      localNotice = `读取运行状态失败：${messageFromError(failure, '宿主暂时不可用。')}`
      render()
    }
  }

  function eventToProgress(parts) {
    const { type, payload } = parts
    if (type === 'chat.run.started') {
      return { type: 'run-start', runId: payload.runId, startedAt: payload.startedAt, progressText: payload.progressText ?? payload.message }
    }
    if (type === 'chat.run.finished') {
      const status = String(payload.status || '').trim().toLowerCase()
      if (!['success', 'completed', 'done', 'error', 'failed', 'cancelled', 'canceled'].includes(status)) return null
      return { type: 'run-complete', runId: payload.runId, status, error: payload.error, progressText: payload.progressText ?? payload.message }
    }
    if (type === 'chat.run.progress' || type === 'chat.run.updated' || type === 'agent.run.progress') {
      const raw = isRecord(payload.run) ? payload.run : isRecord(payload.runState) ? payload.runState : payload
      const status = String(raw.phase ?? raw.status ?? (raw.running === false ? 'idle' : 'running')).trim().toLowerCase().replace(/_/gu, '-')
      if (raw.queued === true || status === 'queued' || status === 'pending' && raw.running !== true) return { type: 'queued', runId: raw.runId }
      if (['success', 'completed', 'done', 'error', 'failed', 'cancelled', 'canceled'].includes(status)) {
        return { type: 'run-complete', runId: raw.runId, status, error: raw.error, progressText: raw.progressText ?? raw.progress ?? raw.message }
      }
      return {
        ...raw,
        type: 'phase',
        phase: status === 'running' || !status ? 'thinking' : status,
        status: undefined,
        runId: raw.runId,
        startedAt: raw.startedAt ?? raw.startTime,
        progressText: boundedText(raw.progressText) || boundedText(raw.progress) || boundedText(raw.message),
      }
    }
    return null
  }

  async function handleHostEvent(event, token) {
    const parts = hostEventParts(event)
    if (!parts || disposed || !hostScopeValid || token !== hostSubscriptionToken) return
    if (parts.type === 'ui.lifecycle') {
      if (parts.payload.reason === 'contextChanged' || scopeValue(parts.payload.contextKey) && scopeValue(parts.payload.contextKey) !== contextKey) {
        invalidateHostScope('工作区上下文已变化，已停止显示旧进度。')
      } else void validateHostScope()
      return
    }
    if (!['chat.run.started', 'chat.run.finished', 'chat.run.progress', 'chat.run.updated', 'agent.run.progress'].includes(parts.type)) return
    if (sessionValue(parts.payload.sessionId) !== sessionId
      || (parts.payload.workspace !== undefined && scopeValue(parts.payload.workspace) !== workspace)
      || (parts.payload.contextKey !== undefined && scopeValue(parts.payload.contextKey) !== contextKey)) {
      void validateHostScope()
      return
    }
    const generation = hostGeneration
    const sequence = ++hostEventSequence
    if (!await validateHostScope() || disposed || generation !== hostGeneration || sequence !== hostEventSequence) return
    const eventProgress = eventToProgress(parts)
    if (!eventProgress) return
    if (eventProgress.type === 'queued' || eventProgress.type === 'phase' && eventProgress.phase === 'idle') {
      if (eventProgress.type === 'queued' && (isRunActive(state) || state.phase !== 'idle' && (!eventProgress.runId || eventProgress.runId === state.runId))) return
      applyHostSnapshot({ status: eventProgress.type === 'queued' ? 'queued' : 'idle', runId: eventProgress.runId })
    } else {
      state = reduceRunProgress(state, eventProgress, { now: readNow(), toolPhases: options.toolPhases })
    }
    localNotice = state.phase === 'idle' ? state.progressText || IDLE_NOTICE : ''
    render()
  }

  function retainSubscription(value, type, token) {
    const cleanup = subscribeCleanup(value)
    if (!cleanup) return
    if (disposed || (type === 'host' ? token !== hostSubscriptionToken : token !== explicitSubscriptionToken)) {
      try { cleanup() } catch {}
      return
    }
    if (type === 'host') hostUnsubscribe = cleanup
    else explicitUnsubscribe = cleanup
  }

  function listen(subscribe, listener, type) {
    const token = type === 'host' ? ++hostSubscriptionToken : ++explicitSubscriptionToken
    try {
      const boundListener = type === 'host' ? (event) => listener(event, token) : listener
      const result = subscribe(boundListener)
      if (result && typeof result.then === 'function') {
        Promise.resolve(result).then((value) => retainSubscription(value, type, token), (failure) => {
          if (disposed || (type === 'host' ? token !== hostSubscriptionToken : token !== explicitSubscriptionToken)) return
          localNotice = `订阅运行事件失败：${messageFromError(failure, '宿主暂时不可用。')}`
          render()
        })
      } else retainSubscription(result, type, token)
    } catch (failure) {
      localNotice = `订阅运行事件失败：${messageFromError(failure, '宿主暂时不可用。')}`
      render()
    }
  }

  async function requestCancel() {
    if (disposed || cancelPending || !isRunActive(state)) return
    const callback = typeof options.onCancel === 'function' ? options.onCancel : options.cancel
    const confirmCancel = typeof options.confirmCancel === 'function'
      ? options.confirmCancel
      : typeof doc.defaultView?.confirm === 'function' ? doc.defaultView.confirm.bind(doc.defaultView) : null
    if (typeof callback !== 'function' || !hostScopeValid || !getRunState || !confirmCancel) {
      localNotice = '无法安全确认当前会话和运行；已禁用取消操作。'
      render()
      return
    }
    const requested = state
    cancelPending = true
    localNotice = ''
    render()
    const generation = hostGeneration
    try {
      const confirmed = await confirmCancel('确认取消当前会话正在进行的任务？')
      if (!confirmed || disposed || !hostScopeValid || generation !== hostGeneration) return
      if (!await validateHostScope() || disposed || generation !== hostGeneration) return
      const response = await getRunState(sessionId)
      if (!isRecord(response) || response.sessionId !== sessionId
        || (response.workspace !== undefined && scopeValue(response.workspace) !== workspace)
        || (response.contextKey !== undefined && scopeValue(response.contextKey) !== contextKey)) throw new Error('宿主运行状态不属于当前工作区或会话。')
      const liveState = runSnapshot(response, readNow())
      const matches = (snapshot) => isRunActive(snapshot) && (requested.runId && snapshot.runId
        ? requested.runId === snapshot.runId
        : requested.startedAt !== null && requested.startedAt === snapshot.startedAt)
      if (!matches(liveState)) throw new Error('当前任务已变化或缺少可核对的任务信息，未发送取消请求。')
      if (!await validateHostScope() || disposed || generation !== hostGeneration) return
      if (!matches(state)) throw new Error('当前任务已变化，未发送取消请求。')
      await callback({ runId: liveState.runId, phase: liveState.phase })
      if (!disposed) localNotice = '取消请求已提交；等待宿主确认运行结束。'
    } catch (failure) {
      if (!disposed) localNotice = `取消请求失败：${messageFromError(failure, '宿主未能提交取消请求。')}`
    } finally {
      cancelPending = false
      render()
    }
  }

  function updateAppVisibility() {
    if (disposed || (options.appState !== undefined && options.trackDocumentVisibility !== true)) return
    handleEvent({ type: 'app-state', appState: doc.visibilityState === 'hidden' ? 'background' : 'foreground' })
  }

  function onPageHide() {
    if (options.appState !== undefined && options.trackDocumentVisibility !== true) return
    handleEvent({ type: 'app-state', appState: 'background' })
  }

  function onPageShow() {
    if (options.appState !== undefined && options.trackDocumentVisibility !== true) return
    handleEvent({ type: 'app-state', appState: 'foreground' })
  }

  function dispose() {
    if (disposed) return
    disposed = true
    hostGeneration += 1
    explicitSubscriptionToken += 1
    removeHostSubscription()
    try { explicitUnsubscribe?.() } catch {}
    explicitUnsubscribe = null
    if (timer) clearInterval(timer)
    timer = 0
    if (typeof removeBack === 'function') removeBack()
    removeBack = null
    observer?.disconnect()
    observer = null
    if (options.signal && typeof options.signal.removeEventListener === 'function') options.signal.removeEventListener('abort', dispose)
    doc.removeEventListener('visibilitychange', updateAppVisibility)
    doc.defaultView?.removeEventListener('pagehide', onPageHide)
    doc.defaultView?.removeEventListener('pageshow', onPageShow)
    nextButton.removeEventListener('click', openNext)
    refreshButton.removeEventListener('click', readCurrentHostRun)
    cancelButton.removeEventListener('click', requestCancel)
    closeButton.removeEventListener('click', close)
    style.remove()
    app.remove()
  }

  function close() {
    if (disposed) return
    try { options.onClose?.({ ...state }) } catch {}
    dispose()
  }

  nextButton.addEventListener('click', openNext)
  refreshButton.addEventListener('click', readCurrentHostRun)
  cancelButton.addEventListener('click', requestCancel)
  closeButton.addEventListener('click', close)
  render()
  if (options.appState === undefined || options.trackDocumentVisibility === true) {
    doc.addEventListener('visibilitychange', updateAppVisibility)
    doc.defaultView?.addEventListener('pagehide', onPageHide)
    doc.defaultView?.addEventListener('pageshow', onPageShow)
    updateAppVisibility()
  } else {
    handleEvent({ type: 'app-state', appState: options.appState })
  }
  if (options.notificationPermission === undefined && doc.defaultView?.Notification?.permission) {
    handleEvent({ type: 'notification-permission', permission: doc.defaultView.Notification.permission })
  } else if (options.notificationPermission !== undefined) {
    handleEvent({ type: 'notification-permission', permission: options.notificationPermission })
  }
  if (options.backgroundPolicy !== undefined || options.backgroundExecution !== undefined) {
    handleEvent({ type: 'background-policy', backgroundPolicy: options.backgroundPolicy ?? options.backgroundExecution })
  }

  if (explicitSubscribe) listen(explicitSubscribe, handleEvent, 'explicit')
  if (hostScopeValid && hostEventsOn) listen(hostEventsOn, (event, token) => { void handleHostEvent(event, token) }, 'host')
  if (hostScopeValid && getRunState) void readCurrentHostRun()
  if (!disposed && options.signal && typeof options.signal.addEventListener === 'function') {
    if (options.signal.aborted) dispose()
    else options.signal.addEventListener('abort', dispose, { once: true })
  }
  if (!disposed && typeof doc.defaultView?.MutationObserver === 'function' && host.isConnected) {
    observer = new doc.defaultView.MutationObserver(() => {
      if (!app.isConnected) dispose()
    })
    observer.observe(doc.documentElement || doc, { childList: true, subtree: true })
  }
  if (!disposed) timer = setInterval(() => {
    render()
    hostScopeCheckTicks += 1
    if (hostScopeValid && hostScopeCheckTicks % 2 === 0) {
      if (getRunState && !hostEventsOn) void readCurrentHostRun()
      else if (getHostContext) void validateHostScope()
    }
  }, 1000)

  dispose.update = handleEvent
  dispose.getState = () => state
  dispose.dispose = dispose
  dispose.unmount = dispose
  dispose.cancel = requestCancel
  return dispose
}

export function unmount(cleanup) {
  if (typeof cleanup === 'function') cleanup()
  else cleanup?.dispose?.()
}

export {
  RUN_PHASE_LABELS,
  createRunProgressState,
  formatRunDuration,
  getRunProgressView,
  isRunActive,
  reduceRunProgress,
}

export default mount
