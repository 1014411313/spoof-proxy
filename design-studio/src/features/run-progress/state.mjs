export const RUN_PHASE_LABELS = Object.freeze({
  idle: '等待运行',
  thinking: '思考中',
  writing: '写页面',
  checking: '检查中',
  exporting: '导出中',
  failed: '运行失败',
  'waiting-user': '等待用户',
  cancelled: '已取消',
  completed: '已完成',
})

const ACTIVE_PHASES = new Set(['thinking', 'writing', 'checking', 'exporting', 'waiting-user'])
const TERMINAL_PHASES = new Set(['failed', 'cancelled', 'completed'])
const PHASE_ALIASES = Object.freeze({
  running: 'thinking', active: 'thinking', reasoning: 'thinking', thinking: 'thinking', generating: 'writing',
  writing: 'writing', 'writing-page': 'writing', checking: 'checking', validating: 'checking',
  exporting: 'exporting', error: 'failed', failure: 'failed', failed: 'failed',
  waiting: 'waiting-user', approval: 'waiting-user', 'waiting-for-user': 'waiting-user',
  waiting_user: 'waiting-user', awaiting_user: 'waiting-user', awaiting_user_approval: 'waiting-user', 'waiting-for-approval': 'waiting-user',
  cancelled: 'cancelled', canceled: 'cancelled',
  success: 'completed', done: 'completed', complete: 'completed', completed: 'completed',
})

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function boundedText(value, maximum = 600) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, maximum)
    : ''
}

function own(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key)
}

function phaseOf(value) {
  if (typeof value !== 'string') return null
  return own(RUN_PHASE_LABELS, value) ? value : own(PHASE_ALIASES, value) ? PHASE_ALIASES[value] : null
}

function normalizeAppState(value) {
  const normalized = typeof value === 'string' ? value.toLowerCase() : ''
  if (['foreground', 'active', 'visible', 'resumed'].includes(normalized)) return 'foreground'
  if (['background', 'hidden', 'paused', 'inactive'].includes(normalized)) return 'background'
  return 'unknown'
}

function normalizePermission(value) {
  const normalized = typeof value === 'string' ? value.toLowerCase() : ''
  if (['granted', 'denied', 'default', 'prompt', 'unavailable', 'not-requested', 'not_requested'].includes(normalized)) return normalized.replace('_', '-')
  if (value === true) return 'granted'
  if (value === false) return 'denied'
  return 'unknown'
}

function normalizeBackgroundPolicy(value) {
  const normalized = typeof value === 'string' ? value.toLowerCase() : ''
  if (['guaranteed', 'keep-alive', 'foreground-service', 'supported'].includes(normalized)) return 'guaranteed'
  if (['foreground-only', 'unsupported', 'not-guaranteed', 'none', 'not-supported'].includes(normalized)) return normalized === 'foreground-only' ? 'foreground-only' : 'not-guaranteed'
  if (value === true) return 'guaranteed'
  if (value === false) return 'not-guaranteed'
  return 'not-guaranteed'
}

function timestamp(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 && value <= 8640000000000000 ? value : null
  if (typeof value !== 'string' || !value.trim()) return null
  const result = Date.parse(value)
  return Number.isFinite(result) && result >= 0 ? result : null
}

function nowOf(options) {
  return timestamp(options.now) ?? Date.now()
}

function screenOf(value) {
  if (typeof value === 'string') {
    const name = boundedText(value, 240)
    return name ? Object.freeze({ id: name, name }) : null
  }
  if (!isRecord(value)) return null
  const id = boundedText(value.id ?? value.screenId ?? value.path, 240)
  const name = boundedText(value.name ?? value.title ?? value.label, 240) || id
  return name ? Object.freeze({ id, name }) : null
}

function sameScreen(left, right) {
  return left?.id === right?.id && left?.name === right?.name
}

function errorText(value) {
  if (typeof value === 'string') return boundedText(value)
  return isRecord(value) ? boundedText(value.message) || boundedText(value.code, 128) : ''
}

function progressText(value) {
  return boundedText(value.progressText) || boundedText(value.message) || boundedText(value.text)
}

function baseState() {
  return {
    runId: '', phase: 'idle', progressText: '', startedAt: null, lastProgressAt: null, endedAt: null,
    activeScreen: null, toolName: '', toolCallId: '', error: '', eventKey: '', streamId: '',
    appState: 'unknown', notificationPermission: 'unknown', backgroundPolicy: 'not-guaranteed',
  }
}

export function isRunActive(state) {
  return ACTIVE_PHASES.has(state?.phase)
}

export function createRunProgressState(snapshot = {}, options = {}) {
  return applySnapshot(Object.freeze(baseState()), snapshot, nowOf(options))
}

function unwrapSnapshot(value) {
  if (!isRecord(value)) return null
  const source = isRecord(value.state) ? value.state : value
  return isRecord(source.runProgress) ? { ...source, ...source.runProgress } : isRecord(source.run) ? { ...source, ...source.run } : source
}

function applySnapshot(state, input, now) {
  const source = unwrapSnapshot(input)
  if (!source) return state
  const nextPhase = phaseOf(source.phase ?? source.status)
  const runId = boundedText(source.runId, 128)
  const start = timestamp(source.startedAt ?? source.startTime)
  const reset = (runId && runId !== state.runId)
    || (nextPhase && ACTIVE_PHASES.has(nextPhase) && (TERMINAL_PHASES.has(state.phase) || (start !== null && start !== state.startedAt)))
  const previous = reset
    ? { ...baseState(), appState: state.appState, notificationPermission: state.notificationPermission, backgroundPolicy: state.backgroundPolicy }
    : state
  let phase = nextPhase || previous.phase
  const approvalState = isRecord(source.approval) ? source.approval.state : ''
  if (!TERMINAL_PHASES.has(phase) && ['pending', 'resolving'].includes(approvalState)) phase = 'waiting-user'
  const patch = {
    ...previous,
    runId: runId || previous.runId,
    phase,
  }
  if (own(source, 'progressText') || own(source, 'message') || own(source, 'text')) patch.progressText = progressText(source)
  if (own(source, 'activeScreen') || own(source, 'screen') || own(source, 'activeScreenId')) patch.activeScreen = screenOf(source.activeScreen ?? source.screen ?? source.activeScreenId)
  if (own(source, 'toolName')) patch.toolName = boundedText(source.toolName, 128)
  if (own(source, 'toolCallId')) patch.toolCallId = boundedText(source.toolCallId, 128)
  if (own(source, 'error')) patch.error = errorText(source.error)
  if (own(source, 'appState') || own(source, 'mobileAppState') || own(source, 'lifecycle')) {
    patch.appState = normalizeAppState(source.appState ?? source.mobileAppState ?? source.lifecycle)
  }
  const permission = source.notificationPermission ?? source.notificationState ?? (isRecord(source.notifications) ? source.notifications.permission ?? source.notifications.state : undefined)
  if (permission !== undefined) patch.notificationPermission = normalizePermission(permission)
  if (own(source, 'backgroundPolicy') || own(source, 'backgroundExecution') || own(source, 'backgroundCapability')) {
    patch.backgroundPolicy = normalizeBackgroundPolicy(source.backgroundPolicy ?? source.backgroundExecution ?? source.backgroundCapability)
  }
  if (patch.phase === 'failed' && !patch.error) patch.error = progressText(source) || 'Agent 报告运行失败，未提供错误详情。'
  if (patch.phase !== 'failed') patch.error = ''
  patch.startedAt = start ?? previous.startedAt
  const progressChanged = patch.phase !== state.phase || patch.runId !== state.runId
    || patch.progressText !== state.progressText || patch.toolName !== state.toolName
    || patch.toolCallId !== state.toolCallId || patch.error !== state.error
    || patch.startedAt !== state.startedAt || !sameScreen(patch.activeScreen, state.activeScreen)
  const changed = progressChanged || patch.appState !== state.appState
    || patch.notificationPermission !== state.notificationPermission || patch.backgroundPolicy !== state.backgroundPolicy
  const suppliedProgressAt = timestamp(source.lastProgressAt ?? source.lastActivityAt)
  patch.lastProgressAt = suppliedProgressAt !== null
    ? Math.max(previous.lastProgressAt ?? 0, patch.startedAt ?? 0, suppliedProgressAt)
    : progressChanged && (patch.phase !== 'idle' || patch.progressText) ? Math.max(previous.lastProgressAt ?? 0, patch.startedAt ?? 0, now) : previous.lastProgressAt
  patch.endedAt = TERMINAL_PHASES.has(patch.phase)
    ? timestamp(source.endedAt) ?? previous.endedAt ?? now
    : null
  if (!changed && patch.lastProgressAt === state.lastProgressAt && patch.endedAt === state.endedAt) return state
  return Object.freeze(patch)
}

function toolPhase(name, options) {
  const configured = isRecord(options.toolPhases) && own(options.toolPhases, name) ? phaseOf(options.toolPhases[name]) : null
  if (configured && ['thinking', 'writing', 'checking', 'exporting'].includes(configured)) return configured
  const normalized = name.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()
  const tokens = normalized.split(/[^a-z0-9]+/).filter(Boolean)
  if (tokens.some((token) => ['export', 'package', 'archive', 'download'].includes(token))) return 'exporting'
  if (tokens.some((token) => ['check', 'validate', 'verify', 'test', 'lint', 'audit', 'screenshot', 'inspect'].includes(token))) return 'checking'
  if (tokens.some((token) => ['write', 'edit', 'patch'].includes(token))
    || /(?:create|generate)_(?:page|screen|html|file)/.test(normalized)) return 'writing'
  return 'thinking'
}

function parseToolOutput(value) {
  if (!isRecord(value)) return {}
  if (value.cancelled === true || value.isError === true || value.status === 'error') return value
  if (typeof value.content === 'string' && value.content.length <= 8192) {
    try {
      const parsed = JSON.parse(value.content)
      if (isRecord(parsed) && (parsed.status === 'error' || parsed.cancelled === true)) return parsed
    } catch {}
  }
  return value
}

function streamKind(event) {
  const type = boundedText(event.type, 128).toLowerCase().replace(/_/g, '-')
  if (/^(?:ping|heartbeat|usage|metadata|keepalive)$/.test(type)) return ''
  if (/reasoning|thinking/.test(type)) return 'reasoning'
  if (/tool.*(?:call|start)|function.*call/.test(type)) return 'tool'
  if (/text|content|delta|message/.test(type)) {
    const delta = event.delta ?? event.textDelta ?? event.contentDelta
    if ((typeof delta === 'string' && delta.length > 0) || boundedText(event.text) || boundedText(event.content)
      || boundedText(event.textDelta) || boundedText(event.contentDelta)
      || (isRecord(delta) && (boundedText(delta.text) || boundedText(delta.content)))) return 'text'
  }
  if (/error|failed/.test(type)) return 'error'
  return ''
}

function eventKeyOf(event) {
  const id = event.eventId ?? event.sequence
  if ((typeof id !== 'string' && typeof id !== 'number') || String(id).length > 128) return ''
  return `${boundedText(event.runId, 128)}:${boundedText(event.streamId, 128)}:${event.type}:${id}`
}

export function reduceRunProgress(state, input, options = {}) {
  const current = isRecord(state) ? state : createRunProgressState()
  if (Array.isArray(input)) return input.reduce((next, event) => reduceRunProgress(next, event, options), current)
  if (!isRecord(input)) return current
  if (typeof input.type !== 'string') return applySnapshot(current, input, nowOf(options))
  const type = input.type
  const key = eventKeyOf(input)
  if (key && key === current.eventKey) return current
  const runId = boundedText(input.runId, 128)
  if (runId && current.runId && runId !== current.runId && type !== 'run-start') return current
  const environmentEvent = ['app-state', 'mobile-state', 'lifecycle', 'notification-permission', 'background-policy'].includes(type)
  if (TERMINAL_PHASES.has(current.phase) && !environmentEvent && type !== 'run-start' && type !== 'run-complete' && type !== 'cancelled') return current
  const now = nowOf(options)
  const at = timestamp(input.at ?? input.timestamp) ?? now
  if (type !== 'run-start' && at < (current.lastProgressAt ?? 0)) return current
  let next = { ...current }
  let meaningful = true
  switch (type) {
    case 'run-start': {
      if (isRunActive(current) && (!runId || runId === current.runId)) return current
      next = { ...baseState(), runId, phase: 'thinking', startedAt: timestamp(input.startedAt) ?? at, progressText: progressText(input) || 'Agent 已开始运行。' }
      break
    }
    case 'model-start':
      next.phase = 'thinking'
      next.toolName = ''
      next.toolCallId = ''
      next.progressText = progressText(input) || '正在等待 Agent 输出。'
      break
    case 'model-event': {
      if (!isRecord(input.event)) return current
      const kind = streamKind(input.event)
      if (!kind) return current
      const innerKey = eventKeyOf({ ...input.event, streamId: input.streamId, runId })
      if (innerKey && innerKey === current.eventKey) return current
      next.eventKey = innerKey || key
      next.streamId = boundedText(input.streamId, 128) || current.streamId
      if (kind === 'error') {
        next.phase = 'failed'
        next.error = errorText(input.event.error) || boundedText(input.event.message) || 'Agent 输出流发生错误。'
        next.progressText = 'Agent 输出流失败。'
      } else {
        next.phase = 'thinking'
        next.progressText = boundedText(input.progressText) || boundedText(input.event.progressText)
          || (kind === 'reasoning' ? 'Agent 正在思考。' : kind === 'tool' ? 'Agent 正在准备工具调用。' : '正在接收 Agent 输出。')
      }
      break
    }
    case 'tool-start':
    case 'tool-progress': {
      const name = boundedText(input.name ?? input.toolName, 128) || current.toolName
      next.phase = phaseOf(input.phase) || toolPhase(name, options)
      next.toolName = name
      next.toolCallId = boundedText(input.toolCallId, 128) || current.toolCallId
      next.progressText = progressText(input) || (name ? `正在运行工具：${name}` : '正在运行工具。')
      if (type === 'tool-progress' && next.phase === current.phase && next.progressText === current.progressText
        && next.toolName === current.toolName && next.toolCallId === current.toolCallId && !own(input, 'activeScreen')) meaningful = false
      break
    }
    case 'tool-result': {
      const output = parseToolOutput(input.output ?? input.result)
      if (output.cancelled === true) {
        next.phase = 'cancelled'
        next.progressText = 'Agent 已确认取消。'
      } else if (output.isError === true || output.status === 'error') {
        next.phase = 'failed'
        next.error = errorText(output) || '工具执行失败，未提供错误详情。'
        next.progressText = '工具执行失败。'
      } else {
        next.phase = 'thinking'
        next.progressText = progressText(input) || `工具${current.toolName ? ` ${current.toolName}` : ''}已返回，等待下一步。`
      }
      next.toolName = ''
      next.toolCallId = ''
      break
    }
    case 'approval-pending':
      next.phase = 'waiting-user'
      next.progressText = progressText(input) || '需要你在宿主审批中确认后才能继续。'
      break
    case 'approval': {
      const approvalState = isRecord(input.approval) ? input.approval.state : input.state
      if (['pending', 'resolving'].includes(approvalState)) {
        next.phase = 'waiting-user'
        next.progressText = approvalState === 'resolving' ? '正在提交你的审批选择。' : '需要你在宿主审批中确认后才能继续。'
      } else if (approvalState === 'cancelled') {
        next.phase = 'cancelled'
        next.progressText = 'Agent 已确认取消。'
      } else if (['rejected', 'expired', 'failed'].includes(approvalState)) {
        next.phase = 'failed'
        next.error = errorText(input.error) || errorText(input.approval?.error) || (approvalState === 'expired' ? '审批已过期。' : approvalState === 'rejected' ? '审批未通过。' : '审批提交失败。')
        next.progressText = '审批未能继续。'
      } else if (approvalState === 'resolved') {
        next.phase = current.toolName ? toolPhase(current.toolName, options) : 'thinking'
        next.progressText = '审批已通过，等待 Agent 继续。'
      } else return current
      break
    }
    case 'run-complete':
      next.phase = input.status === 'cancelled' || input.status === 'canceled'
        ? 'cancelled' : ['success', 'completed', 'done'].includes(input.status) ? 'completed' : 'failed'
      next.error = next.phase === 'failed' ? errorText(input.error) || 'Agent 报告运行未完成。' : ''
      next.progressText = progressText(input) || (next.phase === 'completed' ? 'Agent 已完成本次运行。' : next.phase === 'cancelled' ? 'Agent 已确认取消。' : '本次运行未能完成。')
      next.toolName = ''
      next.toolCallId = ''
      break
    case 'run-error':
      next.phase = 'failed'
      next.error = errorText(input.error) || boundedText(input.message) || boundedText(input.code, 128) || 'Agent 报告运行失败。'
      next.progressText = '本次运行发生错误。'
      break
    case 'cancelled':
    case 'run-cancelled':
      next.phase = 'cancelled'
      next.progressText = progressText(input) || 'Agent 已确认取消。'
      next.error = ''
      break
    case 'app-state':
    case 'mobile-state':
    case 'lifecycle': {
      const appState = normalizeAppState(input.appState ?? input.value ?? input.lifecycleState ?? input.appLifecycle ?? input.state)
      return appState === current.appState ? current : Object.freeze({ ...current, appState })
    }
    case 'notification-permission': {
      const notificationPermission = normalizePermission(input.notificationPermission ?? input.permission ?? input.granted ?? input.value)
      return notificationPermission === current.notificationPermission ? current : Object.freeze({ ...current, notificationPermission })
    }
    case 'background-policy': {
      const backgroundPolicy = normalizeBackgroundPolicy(input.backgroundPolicy ?? input.backgroundExecution ?? input.value)
      return backgroundPolicy === current.backgroundPolicy ? current : Object.freeze({ ...current, backgroundPolicy })
    }
    case 'progress':
    case 'phase':
    case 'screen-active':
    case 'active-screen': {
      const snapshot = { ...input }
      delete snapshot.type
      if (own(input, 'screenId') && !own(input, 'activeScreen')) snapshot.activeScreen = { id: input.screenId, name: input.screenName }
      return applySnapshot(current, snapshot, at)
    }
    default:
      return current
  }
  if (!meaningful) return current
  if (own(input, 'activeScreen') || own(input, 'screen')) next.activeScreen = screenOf(input.activeScreen ?? input.screen)
  next.lastProgressAt = Math.max(next.startedAt ?? 0, next.lastProgressAt ?? 0, at)
  next.endedAt = TERMINAL_PHASES.has(next.phase) ? current.endedAt ?? at : null
  if (next.phase !== 'failed') next.error = ''
  next.eventKey = next.eventKey !== current.eventKey ? next.eventKey : key
  return Object.freeze(next)
}

export function formatRunDuration(milliseconds) {
  const seconds = Math.max(0, Math.floor((Number.isFinite(milliseconds) ? milliseconds : 0) / 1000))
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  return minutes < 60 ? `${minutes} 分 ${seconds % 60} 秒` : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`
}

export function getRunProgressView(state, options = {}) {
  const now = nowOf(options)
  const threshold = Number.isFinite(options.staleAfterMs) && options.staleAfterMs >= 1000 ? options.staleAfterMs : 30000
  const active = isRunActive(state)
  const elapsedMs = state.startedAt === null ? null : Math.max(0, (state.endedAt ?? now) - state.startedAt)
  const silenceMs = state.lastProgressAt === null ? null : Math.max(0, (state.endedAt ?? now) - state.lastProgressAt)
  const stale = active && state.phase !== 'waiting-user' && silenceMs !== null && silenceMs >= threshold
  const activityText = state.phase === 'waiting-user' ? '等待你确认；此时不计为无新进展。'
    : TERMINAL_PHASES.has(state.phase) ? '本次运行已结束。'
      : state.phase === 'idle' ? '收到 Agent 事件后显示运行进展。'
        : stale ? `已 ${formatRunDuration(silenceMs)} 无新进展；尚未判定失败。`
          : silenceMs === null ? '尚未收到进展事件。' : `最近进展：${formatRunDuration(silenceMs)}前`
  return Object.freeze({ phaseLabel: RUN_PHASE_LABELS[state.phase] || RUN_PHASE_LABELS.idle, active, stale, elapsedMs, silenceMs, activityText })
}
