const MAX_INPUT_LENGTH = 32000
const APPROVAL_POLL_MS = 3000
const MAX_IMAGES = 4
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_TOTAL_IMAGE_BYTES = 16 * 1024 * 1024
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
let questionGroupId = 0

const DESIGN_TOOLS = Object.freeze({
  preview_page: '预览页面',
  read_design_changes: '读取设计变更',
  check_design: '检查设计',
  look_design: '查看设计',
  extract_design_system: '提取设计系统',
  handoff_design: '设计交接',
  compare_design: '比较设计',
  find_photos: '查找图片',
  find_icons: '查找图标',
  use_icons: '应用图标',
  find_components: '查找组件',
  use_fonts: '应用字体',
  pick_style: '选择风格',
  save_frame: '保存画框',
})

const CSS = `
.agent-ui,
.agent-ui * { box-sizing: border-box; }
.agent-ui {
  --au-bg: var(--bg, #121416);
  --au-panel: var(--surface, #202326);
  --au-panel-raised: var(--surface-muted, #181a1d);
  --au-line: var(--line, #39424a);
  --au-text: var(--text, #eff2f5);
  --au-muted: var(--text-muted, #bbc4d0);
  --au-subtle: var(--text-subtle, #a0acba);
  --au-accent: var(--accent, #8cb8ff);
  --au-accent-ink: var(--on-accent, #101820);
  --au-success: var(--success, #72d6a0);
  --au-warning: var(--warning, #f6c66f);
  --au-danger: var(--danger, #ff939d);
  --au-pad: var(--ds-pad, 12px);
  --au-gap: var(--ds-gap, 8px);
  --au-top: env(safe-area-inset-top, 0px);
  --au-bottom: env(safe-area-inset-bottom, 0px);
  display: flex;
  flex-direction: column;
  width: min(100%, 820px);
  max-height: calc(100vh - var(--au-top) - var(--au-bottom));
  max-height: calc(100dvh - var(--au-top) - var(--au-bottom));
  margin: var(--au-top) auto var(--au-bottom);
  min-width: 0;
  color: var(--au-text);
  background: var(--au-bg);
  font: var(--ds-body, 13px)/1.48 var(--font, system-ui, sans-serif);
  overflow-wrap: anywhere;
}
.ui-panel-host .agent-ui {
  --au-top: calc(56px + env(safe-area-inset-top, 0px));
  --au-bottom: var(--ui-bottom-space, 64px);
  margin-block: 0;
  overflow-y: auto;
}
.agent-ui button, .agent-ui textarea { font: inherit; }
.agent-ui button, .agent-ui summary { touch-action: manipulation; cursor: pointer; }
.agent-ui [hidden], .agent-ui__pending-attachments:empty, .agent-ui__notices:empty { display: none !important; }
.agent-ui__header { flex: none; min-width: 0; padding: 4px var(--au-pad); border-bottom: 1px solid var(--au-line); background: var(--au-panel); }
.agent-ui__header-top { display: flex; align-items: center; gap: var(--au-gap); min-width: 0; }
.agent-ui__info { min-width: 0; flex: 1 1 auto; }
.agent-ui__info summary { display: flex; gap: 6px; align-items: center; min-height: 44px; width: fit-content; max-width: 100%; list-style: none; }
.agent-ui__info summary::-webkit-details-marker { display: none; }
.agent-ui__info summary::after { content: ''; width: 7px; height: 7px; border-right: 1.5px solid var(--au-muted); border-bottom: 1.5px solid var(--au-muted); transform: rotate(45deg); flex: none; margin: 0 4px 4px 0; }
.agent-ui__info[open] summary::after { transform: rotate(225deg); margin-block: 4px 0; }
.agent-ui__info-label { font-size: 12px; color: var(--au-muted); }
.agent-ui__header-actions { display: flex; align-items: center; flex: none; gap: 5px; }
.agent-ui__button { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; padding: 6px 9px; border: 1px solid var(--au-line); border-radius: 8px; color: var(--au-text); background: var(--au-panel-raised); }
.agent-ui button.agent-ui__button--primary { border-color: var(--au-accent); color: var(--au-accent-ink); font-weight: 650; background: var(--au-accent); }
.agent-ui .agent-ui__button--danger { border-color: var(--au-danger); color: var(--au-danger); background: var(--danger-soft, transparent); }
.agent-ui .agent-ui__button--quiet { border-color: transparent; color: var(--au-accent); background: transparent; }
.agent-ui button:hover:not(:disabled) { border-color: var(--au-accent); }
.agent-ui button:active:not(:disabled), .agent-ui summary:active { opacity: .76; }
.agent-ui button:disabled { cursor: not-allowed; opacity: .56; }
.agent-ui summary:focus-visible, .agent-ui__small-button:focus-visible,
.agent-ui__button:focus-visible,
.agent-ui__textarea:focus-visible,
.agent-ui__approval-button:focus-visible,
.agent-ui__attachment-remove:focus-visible { outline: 2px solid var(--focus, var(--au-accent)); outline-offset: 2px; }
.agent-ui__statusline { display: flex; align-items: center; flex-wrap: wrap; gap: 5px 8px; width: 100%; min-width: 0; color: var(--au-muted); font-size: 12px; }
.agent-ui__status-pill { min-width: 0; font-weight: 650; overflow-wrap: anywhere; }
.agent-ui__run-detail { display: block; max-height: 18vh; overflow: auto; margin-bottom: 6px; color: var(--au-muted); font-size: var(--ds-caption, 12px); font-weight: 450; }
.agent-ui__status-pill[data-state="running"] { color: var(--au-accent); }
.agent-ui__status-pill[data-state="success"] { color: var(--au-success); }
.agent-ui__status-pill[data-state="error"] { color: var(--au-danger); }
.agent-ui__config { display: flex; align-items: flex-start; flex-wrap: wrap; gap: var(--au-gap); min-width: 0; padding: 8px 0; border-top: 1px solid var(--au-line); max-height: 26vh; overflow: auto; }
.agent-ui__config-item { display: grid; gap: 1px; min-width: 0; flex: 1 1 125px; }
.agent-ui__config-label { color: var(--au-subtle); font-size: 11px; font-weight: 650; }
.agent-ui__config-value { min-width: 0; color: var(--au-text); font-size: 12px; font-weight: 680; overflow-wrap: anywhere; }
.agent-ui__config-meta { width: 100%; margin: 0; color: var(--au-subtle); font-size: 11px; }
.agent-ui__messages { flex: 0 1 auto; min-height: 80px; width: 100%; overflow-y: auto; }
.agent-ui__stream { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--au-gap); width: 100%; min-width: 0; padding: var(--au-pad); }
.agent-ui__state-card { display: grid; grid-template-columns: minmax(0, 1fr); gap: 5px; min-width: 0; padding: var(--au-pad); border: 1px solid var(--au-line); border-radius: var(--ds-corner, 10px); background: var(--au-panel); }
.agent-ui__state-card .agent-ui__button { justify-self: start; }
.agent-ui__state-title { margin: 0; font-size: 13px; font-weight: 730; }
.agent-ui__state-copy { margin: 0; color: var(--au-muted); font-size: 12px; }
.agent-ui__message { display: grid; gap: 5px; min-width: 0; max-width: 94%; }
.agent-ui__message[data-role="user"] { justify-self: end; }
.agent-ui__message[data-role="assistant"],
.agent-ui__message[data-role="tool"] { justify-self: stretch; max-width: 100%; }
.agent-ui__message-label { margin: 0 4px; color: var(--au-subtle); font-size: 11px; font-weight: 700; }
.agent-ui__bubble { min-width: 0; padding: 8px 10px; border: 1px solid var(--au-line); border-radius: var(--ds-corner, 10px); color: var(--au-text); background: var(--au-panel); white-space: pre-wrap; overflow-wrap: anywhere; }
.agent-ui__message[data-role="user"] .agent-ui__bubble { border-color: transparent; background: var(--accent-soft, #233953); }
.agent-ui__message-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; padding: 0 4px; color: var(--au-subtle); font-size: 11px; }
.agent-ui__attachment-list { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; }
.agent-ui__attachment-label { display: inline-flex; align-items: center; gap: 5px; min-height: 28px; max-width: 100%; padding: 3px 8px; border: 1px solid var(--au-line); border-radius: 9px; color: var(--au-muted); background: var(--au-bg); font-size: 11px; overflow-wrap: anywhere; }
.agent-ui__tool-list { display: grid; gap: 7px; min-width: 0; }
.agent-ui__tool-card { display: grid; gap: 6px; min-width: 0; padding: 10px; border: 1px solid var(--au-line); border-radius: 8px; background: var(--au-panel); }
.agent-ui__tool-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; min-width: 0; }
.agent-ui__tool-title { min-width: 0; margin: 0; font-size: 12px; font-weight: 720; }
.agent-ui__tool-state { flex: 0 0 auto; color: var(--au-muted); font-size: 11px; font-weight: 680; }
.agent-ui__tool-state[data-state="success"] { color: var(--au-success); }
.agent-ui__tool-state[data-state="error"] { color: var(--au-danger); }
.agent-ui__tool-state[data-state="unavailable"] { color: var(--au-warning); }
.agent-ui__tool-detail { min-width: 0; margin: 0; color: var(--au-muted); font-size: 11px; white-space: pre-wrap; overflow-wrap: anywhere; }
.agent-ui__tool-args { margin: 0; padding: 8px; border: 1px solid var(--au-line); border-radius: 9px; color: var(--au-subtle); background: var(--au-panel); font: 11px/1.45 ui-monospace, SFMono-Regular, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
.agent-ui__approvals { flex: none; width: 100%; min-width: 0; max-height: 45vh; max-height: 45dvh; overflow-y: auto; }
.agent-ui[data-has-approvals="true"] .agent-ui__messages { min-height: 56px; }
.agent-ui[data-has-approvals="true"] .agent-ui__approvals { flex-shrink: 1; min-height: 148px; }
.agent-ui__approvals .agent-ui__stream { padding-top: 0; }
.agent-ui__question { margin: 0; padding: 0; min-width: 0; border: 0; }
.agent-ui__question legend { max-width: 100%; padding: 0; font-size: 13px; font-weight: 700; white-space: pre-wrap; }
.agent-ui__option { display: flex; gap: 9px; align-items: center; min-width: 0; min-height: 44px; padding-block: 6px; cursor: pointer; }
.agent-ui__option input { flex: none; width: 18px; height: 18px; margin: 0; accent-color: var(--au-accent); }
.agent-ui__option-text { display: grid; gap: 2px; min-width: 0; font-size: 13px; white-space: pre-wrap; }
.agent-ui__plan { margin: 0; min-width: 0; font-size: 13px; white-space: pre-wrap; }
.agent-ui__approval { display: grid; gap: 9px; min-width: 0; padding: 12px; border: 1px solid color-mix(in srgb, var(--au-warning) 48%, var(--au-line)); border-radius: var(--ds-corner, 10px); background: var(--warning-soft, var(--au-panel)); }
.agent-ui__approval h3 { margin: 0; font-size: 14px; }
.agent-ui__approval-copy { margin: 0; color: var(--au-muted); font-size: 11px; white-space: pre-wrap; overflow-wrap: anywhere; }
.agent-ui__approval-actions { display: flex; flex-wrap: wrap; gap: 7px; }
.agent-ui__approval-button { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; padding: 8px 12px; border: 1px solid var(--au-line); border-radius: 10px; color: var(--au-text); background: var(--au-panel); cursor: pointer; font-size: 11px; font-weight: 700; }
.agent-ui__approval-button[data-choice="answer"] { background: var(--au-accent); border-color: var(--au-accent); color: var(--au-accent-ink); }
.agent-ui__notices { flex: none; min-width: 0; padding: 0 var(--au-pad) var(--au-gap); max-height: 25vh; overflow-y: auto; }
.agent-ui__approval-button:disabled { color: var(--au-subtle); cursor: not-allowed; opacity: .68; }
.agent-ui__notice { width: min(100%, 760px); min-width: 0; margin: 0 auto; padding: 9px 11px; border: 1px solid var(--au-line); border-radius: 8px; color: var(--au-muted); background: var(--au-panel); font-size: 11px; overflow-wrap: anywhere; }
.agent-ui__notice[data-kind="error"] { border-color: color-mix(in srgb, var(--au-danger) 42%, var(--au-line)); color: var(--au-danger); }
.agent-ui__notice[data-kind="warning"] { border-color: color-mix(in srgb, var(--au-warning) 42%, var(--au-line)); color: var(--au-warning); }
.agent-ui__notice[data-kind="success"] { color: var(--au-success); }
.agent-ui__notice-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 7px; }
.agent-ui__small-button { min-height: 44px; padding: 6px 10px; border: 1px solid var(--au-line); border-radius: 9px; color: var(--au-text); background: var(--au-bg); cursor: pointer; font-size: 11px; font-weight: 680; }
.agent-ui__composer-wrap { flex: none; width: 100%; padding: 9px var(--au-pad); border-top: 1px solid var(--au-line); background: var(--au-panel); }
.agent-ui__composer { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; width: 100%; min-width: 0; margin: 0 auto; }
.agent-ui__composer-box { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 8px; min-width: 0; }
.agent-ui__textarea { display: block; width: 100%; min-width: 0; min-height: 44px; max-height: 160px; padding: 8px 10px; border: 1px solid var(--line-strong, var(--au-line)); border-radius: 8px; color: var(--au-text); background: var(--au-bg); resize: vertical; font-size: var(--ds-body, 13px); line-height: 1.4; }
.agent-ui__textarea:focus { border-color: var(--au-accent); }
.agent-ui__textarea:disabled { color: var(--au-subtle); cursor: not-allowed; }
.agent-ui__composer-controls { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px 10px; min-width: 0; }
.agent-ui__composer-hint { min-width: 0; margin: 0; color: var(--au-subtle); font-size: 11px; }
.agent-ui__counter { flex: 0 0 auto; color: var(--au-subtle); font-size: 11px; font-variant-numeric: tabular-nums; }
.agent-ui__pending-attachments { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; }
.agent-ui__pending-attachment { display: flex; align-items: center; gap: 7px; min-width: 0; max-width: 100%; padding: 4px 6px 4px 9px; border: 1px solid var(--au-line); border-radius: 10px; color: var(--au-muted); background: var(--au-bg); font-size: 11px; }
.agent-ui__pending-image { width: 32px; height: 32px; flex: 0 0 auto; border-radius: 6px; object-fit: cover; background: var(--au-panel-raised); }
.agent-ui__pending-copy { min-width: 0; overflow-wrap: anywhere; }
.agent-ui__attachment-remove { display: inline-grid; place-items: center; width: 44px; height: 44px; flex: 0 0 auto; border: 1px solid transparent; border-radius: 8px; color: var(--au-muted); background: transparent; cursor: pointer; font-size: 16px; }
.agent-ui__attachment-remove:hover { border-color: var(--au-line); color: var(--au-danger); }
.agent-ui__sr-only { position: absolute !important; width: 1px !important; height: 1px !important; padding: 0 !important; margin: -1px !important; overflow: hidden !important; clip: rect(0,0,0,0) !important; white-space: nowrap !important; border: 0 !important; }
@media (max-width: 520px) {
  .agent-ui .agent-ui__header-actions .agent-ui__button { padding-inline: 6px; }
  .agent-ui__composer-box { gap: 6px; }
  .agent-ui__config-item { flex-basis: 110px; }
}
@media (max-width: 370px) {
  .agent-ui__config-item { flex-basis: 100%; }
  .agent-ui__message { max-width: 100%; }
  .agent-ui__header-actions { gap: 2px; }
  .agent-ui__info summary { gap: 4px; }
}
@media (max-height: 500px) {
  .ui-panel-host .agent-ui { max-height: none; }
  .agent-ui__messages { max-height: 45vh; max-height: 45dvh; }
  .agent-ui__header { padding-block: 0; }
  .agent-ui__composer-wrap { padding-block: 5px; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .agent-ui__button,
  .agent-ui__approval-button,
  .agent-ui__small-button,
  .agent-ui__attachment-remove { transition: none; }
}
`

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function createElement(doc, tag, className = '', text) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = String(text)
  return node
}

function appendText(doc, parent, tag, className, value) {
  const node = createElement(doc, tag, className, value)
  parent.append(node)
  return node
}

function boundedText(value, maximum = 4000) {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, maximum)
}

function redactPaths(value, maximum = 4000) {
  return boundedText(value, maximum)
    .replace(/(?:^|[\s"'`(])(?:~|\/(?:root|home|Users|private|data|storage|sdcard|mnt|tmp))\/[^\s"'`<>),;]+/gi, (match) => `${match[0] === '/' || match[0] === '~' ? '' : match[0]}[本地路径已隐藏]`)
    .replace(/(?:^|[\s"'`(])[A-Za-z]:\\[^\s"'`<>),;]+/g, (match) => `${match[0] === ' ' || match[0] === '"' || match[0] === "'" || match[0] === '`' || match[0] === '(' ? match[0] : ''}[本地路径已隐藏]`)
}

function safeLabel(value, fallback = '未提供') {
  const text = boundedText(value, 240).trim()
  if (!text || /[\\/]/.test(text) || /^[A-Za-z]:/.test(text)) return fallback
  return redactPaths(text)
}

function errorMessage(error, fallback = '宿主请求失败。') {
  if (typeof error === 'string') return redactPaths(error) || fallback
  if (isRecord(error)) return redactPaths(typeof error.message === 'string' ? error.message : typeof error.code === 'string' ? error.code : '') || fallback
  return error instanceof Error ? redactPaths(error.message) || fallback : fallback
}

function throwIfRejected(response, fallback) {
  if (!isRecord(response)) return response
  if (response.ok === false || response.accepted === false || response.status === 'error' || response.status === 'failed') {
    throw new Error(errorMessage(response.error ?? response.message ?? response.code, fallback))
  }
  return response
}

function callbackSet(context) {
  const source = isRecord(context?.callbacks) ? context.callbacks : {}
  return {
    chat: isRecord(source.chat) ? source.chat : {},
    model: isRecord(source.model) ? source.model : {},
    tools: isRecord(source.tools) ? source.tools : {},
    app: isRecord(source.app) ? source.app : {},
    ui: isRecord(source.ui) ? source.ui : {},
    subscribe: typeof source.subscribe === 'function' ? source.subscribe : undefined,
  }
}

function initialSnapshot(context) {
  try {
    if (typeof context?.getState === 'function') {
      const value = context.getState()
      if (isRecord(value)) return value
    }
  } catch {}
  if (isRecord(context?.state)) return context.state
  if (isRecord(context?.snapshot)) return context.snapshot
  return {}
}

function sessionFrom(context, snapshot) {
  const value = context?.sessionId ?? snapshot.sessionId
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

function responseMatchesSession(response, sessionId) {
  if (!isRecord(response) || !Object.prototype.hasOwnProperty.call(response, 'sessionId')) return true
  return response.sessionId === sessionId
}

function normalizeProvider(value) {
  if (typeof value === 'string') return { id: '', name: safeLabel(value, '') }
  if (!isRecord(value)) return { id: '', name: '' }
  return {
    id: boundedText(value.id ?? value.providerId, 180).trim(),
    name: safeLabel(value.name ?? value.label ?? value.title, ''),
  }
}

function normalizeModel(value) {
  if (typeof value === 'string') return { id: '', name: safeLabel(value, '') }
  if (!isRecord(value)) return { id: '', name: '' }
  return {
    id: boundedText(value.id ?? value.name ?? value.model, 180).trim(),
    name: safeLabel(value.name ?? value.label ?? value.model, ''),
  }
}

function normalizeMessages(value) {
  const list = Array.isArray(value) ? value : isRecord(value) && Array.isArray(value.messages) ? value.messages : []
  return list.filter(isRecord).slice(-200).map((message, index) => ({
    id: boundedText(message.id, 180) || `host-message-${index}`,
    role: ['user', 'assistant', 'tool', 'system'].includes(message.role) ? message.role : 'assistant',
    content: redactPaths(typeof message.content === 'string' ? message.content : ''),
    timestamp: typeof message.timestamp === 'number' && Number.isFinite(message.timestamp) ? message.timestamp : null,
    toolName: boundedText(message.toolName ?? message.name, 128),
    toolCallId: boundedText(message.toolCallId, 128),
    toolCalls: Array.isArray(message.toolCalls) ? message.toolCalls.slice(0, 32).filter(isRecord).map((call, callIndex) => ({
      id: boundedText(call.id, 128) || `tool-call-${index}-${callIndex}`,
      name: safeLabel(call.name, ''),
      arguments: call.arguments,
      argumentsTruncated: call.argumentsTruncated === true,
    })) : [],
    attachments: Array.isArray(message.attachments) ? message.attachments.slice(0, 20).filter(isRecord).map((attachment) => ({
      name: safeLabel(attachment.name ?? attachment.fileName, ''),
      mimeType: boundedText(attachment.mimeType ?? attachment.type, 80),
      status: boundedText(attachment.status, 80),
      hasPath: typeof attachment.path === 'string' || typeof attachment.localPath === 'string',
    })) : [],
    isError: message.isError === true,
  }))
}

function normalizeRun(value) {
  const source = isRecord(value) && isRecord(value.run) ? value.run : isRecord(value) ? value : {}
  const status = boundedText(source.status, 80).toLowerCase()
  const running = source.running === true || ['running', 'queued', 'active', 'waiting-user', 'waiting_user', 'thinking', 'writing', 'checking', 'exporting'].includes(status)
  const failed = status === 'error' || status === 'failed' || source.error !== undefined && source.error !== null
  return {
    running,
    status: running ? status || 'running' : failed ? 'error' : status || 'idle',
    error: failed ? errorMessage(source.error, status === 'failed' ? '本次运行失败。' : '宿主报告运行错误。') : '',
    progress: redactPaths(source.progressText ?? source.progress ?? source.message ?? source.text ?? ''),
    toolName: safeLabel(source.toolName ?? source.activeTool ?? source.name, ''),
    startedAt: source.startedAt ?? null,
  }
}

function validRequestText(value) {
  return typeof value === 'string' && value.trim().length > 0 && boundedText(value, value.length) === value
}

function normalizeChatRequest(request, kind) {
  const invalid = { kind, source: 'chat', id: '', state: 'invalid' }
  const id = request?.requestId ?? request?.id
  if (!isRecord(request) || !validRequestText(id) || (request.id != null && request.id !== id)) return invalid
  if (request.state !== undefined && typeof request.state !== 'string') return invalid
  const base = { kind, source: 'chat', id, state: request.state ?? 'pending' }
  if (kind === 'plan') {
    const body = request.plan ?? request.planText ?? request.content ?? request.text ?? ''
    const reason = request.reason ?? ''
    if (typeof body !== 'string' || typeof reason !== 'string' || (!validRequestText(body) && !validRequestText(reason))) return invalid
    return { ...base, body: redactPaths(body, body.length), reason: redactPaths(reason, reason.length) }
  }
  if (!Array.isArray(request.questions) || !request.questions.length) return invalid
  const questions = []
  for (const item of request.questions) {
    if (!isRecord(item) || !validRequestText(item.question) || !Array.isArray(item.options) || !item.options.length
      || (item.multiSelect !== undefined && typeof item.multiSelect !== 'boolean')) return invalid
    const options = []
    for (const option of item.options) {
      if (!isRecord(option) || !validRequestText(option.label) || options.some((entry) => entry.label === option.label)) return invalid
      options.push({ label: option.label, description: redactPaths(option.description) })
    }
    questions.push({ question: item.question, header: safeLabel(item.header, ''), multiSelect: item.multiSelect === true, options })
  }
  return { ...base, questions }
}

function normalizeApprovals(value, source, sessionId) {
  if (!sessionId || !isRecord(value) || !responseMatchesSession(value, sessionId)) return []
  const pending = []
  const approval = value.tool ?? value.approval
  const id = approval?.requestId ?? approval?.id
  if (isRecord(approval) && validRequestText(id) && responseMatchesSession(approval, sessionId)) pending.push({
    kind: 'tool',
    id,
    source,
    toolName: boundedText(approval.toolName ?? approval.name, 128),
    title: safeLabel(approval.title, ''),
    summary: redactPaths(boundedText(approval.summary ?? approval.question, 1800)),
    details: redactPaths(boundedText(approval.details ?? approval.argsPreview, 5000)),
    rememberable: Array.isArray(approval.rememberablePatterns) && approval.rememberablePatterns.length > 0,
    state: boundedText(approval.state, 60) || 'pending',
  })
  if (source === 'chat') {
    for (const kind of ['question', 'plan']) {
      const request = value[kind]
      if (request != null && responseMatchesSession(request, sessionId)) pending.push(normalizeChatRequest(request, kind))
    }
  }
  return pending
}

function toolId(value) {
  const name = boundedText(value, 128).replace(/^tools\./, '')
  return Object.prototype.hasOwnProperty.call(DESIGN_TOOLS, name) ? name : ''
}

function toolLabel(value) {
  const id = toolId(value)
  return id ? DESIGN_TOOLS[id] : safeLabel(value, '工具调用')
}

function formatClock(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return ''
  try {
    return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(value)
  } catch {
    return ''
  }
}

function safeJson(value, maximum = 1800) {
  try {
    return redactPaths(JSON.stringify(value, null, 2)).slice(0, maximum)
  } catch {
    return '参数无法显示。'
  }
}

function sanitizeStateValue(value, depth = 0) {
  if (typeof value === 'string') return redactPaths(value, 1000)
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value
  if (depth >= 6) return '[已省略]'
  if (Array.isArray(value)) return value.slice(0, 40).map((entry) => sanitizeStateValue(entry, depth + 1))
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).slice(0, 80).map(([key, entry]) => [boundedText(key, 100), sanitizeStateValue(entry, depth + 1)]))
  }
  return ''
}

function resultState(message) {
  if (message.isError) return 'error'
  if (message.content) {
    try {
      const parsed = JSON.parse(message.content)
      if (isRecord(parsed)) {
        if (parsed.status === 'unavailable') return 'unavailable'
        if (parsed.status === 'failed' || parsed.status === 'error' || parsed.ok === false) return 'error'
      }
    } catch {}
  }
  return 'success'
}

function resultStateLabel(state) {
  if (state === 'error') return '执行失败'
  if (state === 'unavailable') return '服务不可用'
  return '执行完成'
}

function textNode(doc, className, value) {
  return createElement(doc, 'p', className, value)
}

function imageLabel(attachment) {
  if (attachment.hasPath) return '图片附件（本地路径已隐藏）'
  const name = typeof attachment.name === 'string' ? attachment.name.trim() : ''
  const safeName = name && !/[\\/]/.test(name) && !/^[A-Za-z]:/.test(name) ? safeLabel(name, '图片附件') : '图片附件'
  const status = safeLabel(attachment.status, '')
  return [safeName, status].filter(Boolean).join(' · ')
}

export function mount(root, context = {}) {
  const host = typeof root === 'string' ? globalThis.document?.querySelector(root) : root
  const doc = host?.ownerDocument || globalThis.document
  if (!host || !doc || typeof host.append !== 'function') throw new TypeError('agent-ui mount 需要一个可挂载的 DOM 元素')
  if (host.querySelector?.('[data-agent-ui="true"]')) throw new Error('agent-ui root 已挂载；请先调用上一次 mount 返回的卸载函数')

  const options = isRecord(context) ? context : {}
  const callbacks = callbackSet(options)
  let subscribe = [callbacks.subscribe, options.subscribe].find((listener) =>
    typeof listener === 'function' && listener !== options.designStore?.subscribe)
  const snapshot = initialSnapshot(options)
  const sessionId = sessionFrom(options, snapshot)
  const state = {
    messages: normalizeMessages(snapshot.messages),
    loading: false,
    loaded: Array.isArray(snapshot.messages),
    loadError: '',
    sendError: '',
    stopError: '',
    approvalError: '',
    configError: '',
    notice: '',
    noticeKind: '',
    draft: '',
    sending: false,
    stopping: false,
    resolvingApproval: null,
    run: normalizeRun(snapshot.run ?? snapshot.runState),
    approvals: responseMatchesSession(snapshot, sessionId) ? normalizeApprovals(snapshot.approvals ?? snapshot.pendingApprovals, 'chat', sessionId) : [],
    provider: normalizeProvider(snapshot.provider ?? snapshot.currentProvider ?? snapshot.providerName ?? options.provider ?? options.currentProvider ?? options.providerName),
    model: normalizeModel(snapshot.model ?? snapshot.currentModel ?? snapshot.modelName ?? options.model ?? options.currentModel ?? options.modelName),
    providers: [],
    models: [],
    providerInfo: '',
    modelInfo: '',
    toolInfo: '',
    toolCount: null,
    appState: boundedText(snapshot.appState ?? options.appState, 40) || '',
    pendingImages: [],
  }
  let disposed = false
  let unsubscribe = null
  let removeBack = null
  let documentListenerInstalled = false
  let activePreviewUrls = new Set()
  let failedDraft = ''
  let renderedApprovals
  let renderedResolution
  let runRevision = 0
  let approvalRevision = 0
  let approvalTimer = null
  let approvalRequest = null
  let reloadApprovals = false
  let pageVisible = (options.visible ?? snapshot.visible) !== false
  const questionDrafts = new WeakMap()
  const submitted = new WeakSet()

  const style = createElement(doc, 'style')
  style.dataset.agentUiStyle = 'true'
  style.textContent = CSS
  const app = createElement(doc, 'section', 'agent-ui')
  app.dataset.agentUi = 'true'
  app.setAttribute('aria-label', 'AiCode 移动端设计助手')

  const header = createElement(doc, 'header', 'agent-ui__header')
  const headerTop = createElement(doc, 'div', 'agent-ui__header-top')
  const info = createElement(doc, 'details', 'agent-ui__info')
  const summary = createElement(doc, 'summary')
  summary.setAttribute('aria-label', '查看会话状态、模型和同步详情')
  const runPill = appendText(doc, summary, 'span', 'agent-ui__status-pill', '读取中')
  runPill.setAttribute('role', 'status')
  runPill.setAttribute('aria-live', 'polite')
  appendText(doc, summary, 'span', 'agent-ui__info-label', '详情')
  info.append(summary)
  const headerActions = createElement(doc, 'div', 'agent-ui__header-actions')
  if (sessionId && options.workspace && options.contextKey && typeof options.navigate === 'function'
    && typeof options.aicode?.context === 'function' && (typeof options.aicode.chat?.getRunState === 'function' || typeof options.aicode.events?.on === 'function')) {
    const progress = createElement(doc, 'button', 'agent-ui__button agent-ui__button--quiet', '看进度')
    progress.type = 'button'
    progress.addEventListener('click', async () => {
      if (disposed) return
      try { await options.navigate('run-progress') } catch (error) {
        if (!disposed) setNotice(errorMessage(error, '暂时无法查看进度，请稍后重试。'), 'error')
      }
    })
    headerActions.append(progress)
  }
  const refreshButton = createElement(doc, 'button', 'agent-ui__button agent-ui__button--quiet agent-ui__button--icon', '刷新')
  refreshButton.type = 'button'
  refreshButton.setAttribute('aria-label', '重新加载会话、审批与运行状态')
  refreshButton.title = '刷新'
  headerActions.append(refreshButton)
  const headerStop = createElement(doc, 'button', 'agent-ui__button agent-ui__button--danger agent-ui__button--stop', '停止')
  headerStop.type = 'button'
  headerStop.setAttribute('aria-label', '停止当前会话运行')
  headerActions.append(headerStop)
  headerTop.append(info, headerActions)
  const statusline = createElement(doc, 'div', 'agent-ui__statusline')
  const runDetail = createElement(doc, 'span', 'agent-ui__status-pill agent-ui__run-detail', '')
  runDetail.hidden = true
  const appPill = createElement(doc, 'span', 'agent-ui__status-pill', '前后台状态未提供')
  const syncPill = createElement(doc, 'span', 'agent-ui__status-pill', '实时同步不可用')
  statusline.append(appPill, syncPill)
  const config = createElement(doc, 'section', 'agent-ui__config')
  config.setAttribute('aria-label', '宿主提供的模型配置')
  const providerItem = createElement(doc, 'div', 'agent-ui__config-item')
  appendText(doc, providerItem, 'span', 'agent-ui__config-label', '供应商 · 宿主配置')
  const providerValue = appendText(doc, providerItem, 'strong', 'agent-ui__config-value', '宿主未提供')
  const modelItem = createElement(doc, 'div', 'agent-ui__config-item')
  appendText(doc, modelItem, 'span', 'agent-ui__config-label', '模型 · 宿主配置')
  const modelValue = appendText(doc, modelItem, 'strong', 'agent-ui__config-value', '宿主未提供')
  config.append(statusline, providerItem, modelItem)
  const configMeta = appendText(doc, config, 'p', 'agent-ui__config-meta', '')
  config.hidden = true
  info.addEventListener('toggle', () => { config.hidden = !info.open })
  header.append(headerTop, runDetail, config)

  const messages = createElement(doc, 'div', 'agent-ui__messages')
  messages.setAttribute('role', 'log')
  messages.setAttribute('aria-label', '聊天消息流')
  messages.setAttribute('aria-live', 'polite')
  const stream = createElement(doc, 'div', 'agent-ui__stream')
  messages.append(stream)
  const approvalRegion = createElement(doc, 'div', 'agent-ui__approvals')
  approvalRegion.setAttribute('aria-label', '待处理的审批与提问')
  approvalRegion.setAttribute('role', 'region')
  const noticeRegion = createElement(doc, 'div', 'agent-ui__notices')
  noticeRegion.setAttribute('aria-live', 'polite')
  const composerWrap = createElement(doc, 'footer', 'agent-ui__composer-wrap')
  const composer = createElement(doc, 'form', 'agent-ui__composer')
  const pendingAttachments = createElement(doc, 'div', 'agent-ui__pending-attachments')
  const composerBox = createElement(doc, 'div', 'agent-ui__composer-box')
  const textarea = createElement(doc, 'textarea', 'agent-ui__textarea')
  textarea.setAttribute('aria-label', '发送给设计助手')
  textarea.setAttribute('placeholder', '描述你想设计或修改的内容…')
  textarea.setAttribute('rows', '2')
  textarea.maxLength = MAX_INPUT_LENGTH
  const sendButton = createElement(doc, 'button', 'agent-ui__button agent-ui__button--primary agent-ui__button--send', '发送')
  sendButton.type = 'submit'
  sendButton.setAttribute('aria-label', '发送消息')
  composerBox.append(textarea, sendButton)
  const composerControls = createElement(doc, 'div', 'agent-ui__composer-controls')
  const composerHint = appendText(doc, composerControls, 'p', 'agent-ui__composer-hint', '')
  const counter = appendText(doc, composerControls, 'span', 'agent-ui__counter', `0 / ${MAX_INPUT_LENGTH}`)
  composer.append(pendingAttachments, composerBox, composerControls)
  composerWrap.append(composer)
  app.append(header, messages, approvalRegion, noticeRegion, composerWrap)
  host.append(style, app)

  function setNotice(message = '', kind = '') {
    state.notice = message ? redactPaths(message) : ''
    state.noticeKind = kind
    renderNotice()
  }

  function renderNotice() {
    noticeRegion.replaceChildren()
    const messagesToShow = [
      state.loadError && sessionId && callbacks.chat.listMessages ? { text: `会话加载失败：${state.loadError}`, kind: 'error', action: 'refresh' } : null,
      state.sendError ? { text: `发送失败：${state.sendError}`, kind: 'error', action: 'retry-send' } : null,
      state.stopError ? { text: `停止失败：${state.stopError}`, kind: 'error', action: 'retry-stop' } : null,
      state.approvalError ? { text: `审批失败：${state.approvalError}`, kind: 'error', action: 'refresh' } : null,
      state.configError ? { text: `模型信息加载失败：${state.configError}`, kind: 'warning', action: 'config' } : null,
      state.notice ? { text: state.notice, kind: state.noticeKind, action: '' } : null,
    ].filter(Boolean)
    for (const item of messagesToShow) {
      const card = createElement(doc, 'div', 'agent-ui__notice', item.text)
      card.dataset.kind = item.kind
      card.setAttribute('role', item.kind === 'error' ? 'alert' : 'status')
      if (item.action) {
        const actions = createElement(doc, 'div', 'agent-ui__notice-actions')
        const button = createElement(doc, 'button', 'agent-ui__small-button', item.action === 'retry-send' ? '重试发送' : item.action === 'retry-stop' ? '重试停止' : item.action === 'config' ? '重试加载' : '重试读取')
        button.type = 'button'
        button.addEventListener('click', () => {
          if (item.action === 'retry-send') void send(failedDraft, true)
          else if (item.action === 'retry-stop') void stop()
          else if (item.action === 'config') void loadModelInfo()
          else void refreshAll()
        })
        actions.append(button)
        card.append(actions)
      }
      noticeRegion.append(card)
    }
  }

  function renderConfig() {
    providerValue.textContent = state.provider.name || '宿主未提供当前供应商'
    modelValue.textContent = state.model.name || '宿主未提供当前模型'
    const providerNames = state.providers.map((provider) => provider.name).filter(Boolean).slice(0, 12)
    const modelNames = state.models.map((model) => model.name).filter(Boolean).slice(0, 16)
    const notes = []
    if (state.providerInfo) notes.push(state.providerInfo)
    else if (callbacks.model.listProviders) notes.push(providerNames.length ? `可用供应商：${providerNames.join('、')}` : '宿主未返回可用供应商')
    else notes.push('供应商列表不可用：宿主未提供 aicode.model.listProviders')
    if (state.modelInfo) notes.push(state.modelInfo)
    else if (callbacks.model.listModels) notes.push(modelNames.length ? `可用模型：${modelNames.join('、')}` : '宿主未返回当前供应商的模型')
    else notes.push('模型列表不可用：宿主未提供 aicode.model.listModels')
    if (state.toolInfo) notes.push(state.toolInfo)
    else if (Number.isInteger(state.toolCount)) notes.push(`宿主工具目录：${state.toolCount} 项`)
    else if (callbacks.tools.list) notes.push('正在读取宿主工具目录')
    else notes.push('工具目录不可用：宿主未提供 aicode.tools.list')
    configMeta.textContent = `${notes.join(' · ')}。此处只展示宿主数据，不修改聊天页配置；设计工具由宿主聊天运行实际派发。`
  }

  function updateHeader() {
    runPill.textContent = !sessionId ? '未连接' : state.loading ? '读取中' : state.approvals.length ? '待确认'
      : state.run.status === 'queued' ? '已排队' : state.run.running
      ? state.run.status === 'waiting-user' || state.run.status === 'waiting_user' ? '等待审批' : '运行中'
      : state.run.status === 'error' ? '运行失败'
        : state.run.status === 'success' || state.run.status === 'completed' ? '运行完成'
          : state.run.status === 'cancelled' ? '已取消' : callbacks.chat.getRunState ? '空闲' : '状态未知'
    runPill.dataset.state = state.run.running ? 'running' : state.run.status === 'error' ? 'error' : state.run.status === 'success' || state.run.status === 'completed' ? 'success' : 'idle'
    runDetail.hidden = !state.run.progress && !state.run.toolName && !state.run.error
    runDetail.textContent = state.run.error
      ? `错误：${state.run.error}`
      : state.run.toolName ? `工具：${state.run.toolName}${state.run.progress ? ` · ${state.run.progress}` : ''}`
        : state.run.progress
    runDetail.dataset.state = state.run.error ? 'error' : state.run.running ? 'running' : 'idle'
    const foreground = state.appState.toLowerCase()
    appPill.textContent = foreground === 'foreground' || foreground === 'active' || foreground === 'true' ? 'App 前台' : foreground === 'background' || foreground === 'inactive' || foreground === 'false' ? 'App 后台' : callbacks.app.isForeground ? '正在读取前后台状态' : '前后台状态不可用'
    syncPill.textContent = typeof callbacks.chat.sendMessage !== 'function'
      ? 'AI聊天不可用：未接入 sendMessage'
      : subscribe ? '实时同步已连接' : '未连接实时事件，可手动刷新'
    headerStop.hidden = !state.run.running
    headerStop.disabled = !sessionId || !state.run.running || state.stopping || typeof callbacks.chat.stop !== 'function'
    headerStop.textContent = state.stopping ? '停止中' : typeof callbacks.chat.stop === 'function' ? '停止' : '不可停止'
    headerStop.setAttribute('aria-label', typeof callbacks.chat.stop === 'function' ? '停止当前会话运行' : '停止不可用：宿主未提供 aicode.chat.stop')
    refreshButton.disabled = !sessionId || state.loading || !(callbacks.chat.listMessages || callbacks.chat.listApprovals || callbacks.tools.pending || callbacks.chat.getRunState)
    renderConfig()
  }

  function buildToolCard(message, call, result) {
    const id = toolId(call?.name ?? message.toolName)
    if (!id) return null
    const card = createElement(doc, 'section', 'agent-ui__tool-card')
    const head = createElement(doc, 'div', 'agent-ui__tool-head')
    appendText(doc, head, 'h4', 'agent-ui__tool-title', DESIGN_TOOLS[id])
    const status = result ? resultState(result) : state.run.running ? 'running' : 'unavailable'
    const statusText = result ? resultStateLabel(status) : state.run.running ? '等待工具结果' : '工具结果未同步'
    const badge = appendText(doc, head, 'span', 'agent-ui__tool-state', statusText)
    badge.dataset.state = status
    card.append(head)
    if (call?.arguments !== undefined) {
      const args = createElement(doc, 'pre', 'agent-ui__tool-args', call.argumentsTruncated ? '参数被宿主截断，未展示不完整内容。' : safeJson(call.arguments, 1800))
      card.append(args)
    }
    if (result?.content) card.append(textNode(doc, 'agent-ui__tool-detail', result.content.slice(0, 2400)))
    else if (!result && status === 'unavailable') card.append(textNode(doc, 'agent-ui__tool-detail', '宿主尚未同步工具结果；此卡片不代表工具已执行。'))
    else if (!result) card.append(textNode(doc, 'agent-ui__tool-detail', '等待宿主返回该工具的实际结果。'))
    return card
  }

  function renderMessage(message, resultMap) {
    const item = createElement(doc, 'article', 'agent-ui__message')
    item.dataset.role = message.role
    const roleName = message.role === 'user' ? '你' : message.role === 'tool' ? '工具结果' : message.role === 'system' ? '系统' : '设计助手'
    appendText(doc, item, 'p', 'agent-ui__message-label', roleName)
    if (message.role === 'tool') {
      const card = buildToolCard(message, null, message)
      if (card) item.append(card)
      else if (message.content) item.append(createElement(doc, 'div', 'agent-ui__bubble', message.content))
    } else {
      if (message.content) item.append(createElement(doc, 'div', 'agent-ui__bubble', message.content))
      if (message.toolCalls.length) {
        const cards = createElement(doc, 'div', 'agent-ui__tool-list')
        for (const call of message.toolCalls) {
          const designId = toolId(call.name)
          if (!designId) continue
          const result = resultMap.get(call.id) || null
          const card = buildToolCard(message, call, result)
          if (card) cards.append(card)
        }
        if (cards.children.length) item.append(cards)
      }
    }
    if (message.attachments.length) {
      const attachments = createElement(doc, 'div', 'agent-ui__attachment-list')
      message.attachments.forEach((attachment) => {
        appendText(doc, attachments, 'span', 'agent-ui__attachment-label', imageLabel(attachment))
      })
      item.append(attachments)
    }
    const time = formatClock(message.timestamp)
    if (time) appendText(doc, item, 'span', 'agent-ui__message-meta', time)
    return item
  }

  function renderMessages() {
    const wasNearBottom = messages.scrollHeight === undefined || messages.clientHeight === undefined
      || messages.scrollHeight - messages.scrollTop - messages.clientHeight < 100
    stream.replaceChildren()
    if (state.loading && !state.messages.length) {
      const card = createElement(doc, 'div', 'agent-ui__state-card')
      appendText(doc, card, 'h2', 'agent-ui__state-title', '正在加载会话')
      appendText(doc, card, 'p', 'agent-ui__state-copy', '正在读取消息和待确认事项。')
      stream.append(card)
      return
    }
    if (!state.loaded && !state.messages.length) {
      const card = createElement(doc, 'div', 'agent-ui__state-card')
      appendText(doc, card, 'h2', 'agent-ui__state-title', sessionId ? '会话消息不可用' : '尚未连接会话')
      const missing = !sessionId ? '请先在 AiCode 打开一个对话，再进入设计助手。'
        : !callbacks.chat.listMessages ? '这里无法读取历史消息，请在 AiCode 对话中查看。' : '请检查连接后刷新。'
      appendText(doc, card, 'p', 'agent-ui__state-copy', missing)
      stream.append(card)
    } else if (!state.messages.length) {
      const card = createElement(doc, 'div', 'agent-ui__state-card')
      if (sessionId && callbacks.chat.sendMessage && !state.run.running) {
        appendText(doc, card, 'h2', 'agent-ui__state-title', '想做什么页面？')
        appendText(doc, card, 'p', 'agent-ui__state-copy', '告诉助手给谁用、要显示什么、能做哪些操作。')
        const example = createElement(doc, 'button', 'agent-ui__button agent-ui__button--quiet', '填入示例')
        example.type = 'button'
        example.addEventListener('click', () => {
          if (disposed || state.sending || state.run.running || textarea.value) return
          textarea.value = '做一个手机记账首页，展示本月收支和最近账单，底部可以快速记一笔。'
          onInput()
          textarea.focus()
        })
        card.append(example)
        example.disabled = Boolean(state.draft)
      } else {
        appendText(doc, card, 'h2', 'agent-ui__state-title', state.run.running ? '等待助手回复' : '暂无消息')
      }
      stream.append(card)
    }
    const resultMap = new Map()
    const calledIds = new Set()
    for (const message of state.messages) {
      if (message.role === 'tool' && message.toolCallId) resultMap.set(message.toolCallId, message)
      if (message.role === 'assistant') message.toolCalls.forEach((call) => calledIds.add(call.id))
    }
    for (const message of state.messages) {
      if (message.role === 'tool' && message.toolCallId && calledIds.has(message.toolCallId)) continue
      stream.append(renderMessage(message, resultMap))
    }
    if (wasNearBottom) messages.scrollTop = messages.scrollHeight || 0
  }

  function approvalResolver(approval) {
    if (approval.kind === 'question') return callbacks.chat.resolveQuestion
    if (approval.kind === 'plan') return callbacks.chat.resolvePlanApproval
    return approval.source === 'tools' ? callbacks.tools.resolve : callbacks.chat.resolveToolApproval
  }

  function canResolve(approval) {
    return !disposed && sessionId && !state.resolvingApproval && state.approvals.includes(approval)
      && approval.state === 'pending' && !submitted.has(approval) && typeof approvalResolver(approval) === 'function'
  }

  function renderQuestions(card, approval, submit) {
    const answers = questionDrafts.get(approval) ?? approval.questions.map(({ question }) => ({ question, selected: [] }))
    questionDrafts.set(approval, answers)
    const progress = createElement(doc, 'p', 'agent-ui__approval-copy')
    progress.setAttribute('role', 'status')
    const updateProgress = () => {
      const count = answers.filter((answer) => answer.selected.length || answer.customText?.trim()).length
      progress.textContent = `已回答 ${count} / ${answers.length} 题`
      submit.disabled = !canResolve(approval) || count !== answers.length
    }
    approval.questions.forEach((item, index) => {
      const answer = answers[index]
      const group = createElement(doc, 'fieldset', 'agent-ui__question')
      const prompt = redactPaths(item.question, item.question.length)
      appendText(doc, group, 'legend', '', `${index + 1}. ${item.header ? item.header + ' · ' : ''}${prompt}（${item.multiSelect ? '多选' : '单选'}）`)
      const custom = createElement(doc, 'textarea', 'agent-ui__textarea agent-ui__custom-answer')
      custom.setAttribute('rows', '2')
      custom.setAttribute('aria-label', `第 ${index + 1} 题自填回答：${prompt}`)
      custom.setAttribute('placeholder', item.multiSelect ? '自填回答（可同时选择上方选项）' : '或自填回答（替代单选）')
      custom.maxLength = MAX_INPUT_LENGTH
      custom.value = answer.customText ?? ''
      custom.disabled = !canResolve(approval)
      const name = `agent-ui-question-${++questionGroupId}`
      const inputs = item.options.map(({ label, description }) => {
        const option = createElement(doc, 'label', 'agent-ui__option')
        const input = createElement(doc, 'input')
        input.type = item.multiSelect ? 'checkbox' : 'radio'
        input.name = name
        input.checked = answer.selected.includes(label)
        input.disabled = !canResolve(approval)
        input.addEventListener('change', () => {
          if (!canResolve(approval) || input.isConnected === false) return
          if (!item.multiSelect) {
            if (!input.checked) return
            inputs.forEach((entry) => { entry.checked = entry === input })
            delete answer.customText
            custom.value = ''
          }
          answer.selected = item.options.filter((_, i) => inputs[i].checked).map((entry) => entry.label)
          updateProgress()
        })
        option.append(input)
        const copy = appendText(doc, option, 'span', 'agent-ui__option-text', redactPaths(label, label.length))
        if (description) appendText(doc, copy, 'span', 'agent-ui__approval-copy', description)
        group.append(option)
        return input
      })
      custom.addEventListener('input', () => {
        if (!canResolve(approval) || custom.isConnected === false) return
        answer.customText = custom.value
        if (!item.multiSelect && custom.value.trim()) {
          inputs.forEach((input) => { input.checked = false })
          answer.selected = []
        }
        updateProgress()
      })
      group.append(custom)
      card.append(group)
    })
    updateProgress()
    card.append(progress)
  }

  function renderApprovals() {
    if (renderedApprovals === state.approvals && renderedResolution === state.resolvingApproval) return
    renderedApprovals = state.approvals
    renderedResolution = state.resolvingApproval
    app.dataset.hasApprovals = String(state.approvals.length > 0)
    approvalRegion.replaceChildren()
    if (!sessionId) return
    if (!callbacks.chat.listApprovals && !callbacks.tools.pending && !state.approvals.length) {
      const unavailable = createElement(doc, 'div', 'agent-ui__notice', '这里无法查看审批。需要确认时，请回到 AiCode 对话处理。')
      unavailable.dataset.kind = 'warning'
      unavailable.setAttribute('role', 'status')
      approvalRegion.append(unavailable)
      return
    }
    if (!state.approvals.length) return
    const list = createElement(doc, 'div', 'agent-ui__stream')
    state.approvals.forEach((approval) => {
      const card = createElement(doc, 'section', 'agent-ui__approval')
      card.dataset.kind = approval.kind
      list.append(card)
      const question = approval.kind === 'question'
      const plan = approval.kind === 'plan'
      appendText(doc, card, 'h3', '', question ? '请回答以下问题' : plan ? '确认计划' : approval.title || `审批：${toolLabel(approval.toolName)}`)
      if (approval.state === 'invalid') {
        appendText(doc, card, 'p', 'agent-ui__approval-copy', '请求格式无法识别，请回到宿主聊天页处理。')
        return
      }
      if ((question || plan) && approval.state !== 'pending') {
        appendText(doc, card, 'p', 'agent-ui__approval-copy', '该请求不处于待处理状态，请刷新核对。')
      }
      if (approval.summary) card.append(textNode(doc, 'agent-ui__approval-copy', approval.summary))
      if (approval.details) card.append(textNode(doc, 'agent-ui__approval-copy', approval.details))
      if (plan) {
        if (approval.body) appendText(doc, card, 'p', 'agent-ui__plan', approval.body)
        if (approval.reason && approval.reason !== approval.body) appendText(doc, card, 'p', 'agent-ui__plan', `理由：${approval.reason}`)
        if (!approval.body) appendText(doc, card, 'p', 'agent-ui__approval-copy', '宿主未单独提供计划正文，请先核对会话中的完整计划。')
      }
      const actions = createElement(doc, 'div', 'agent-ui__approval-actions')
      const addAction = (choice, label) => {
        const button = createElement(doc, 'button', 'agent-ui__approval-button', state.resolvingApproval === approval ? '提交中…' : label)
        button.type = 'button'
        button.disabled = !canResolve(approval)
        button.dataset.choice = choice
        button.addEventListener('click', () => {
          if (!button.disabled && button.isConnected !== false) void resolveApproval(approval, choice)
        })
        actions.append(button)
        return button
      }
      if (question) renderQuestions(card, approval, addAction('answer', '提交回答'))
      else if (plan) {
        addAction('approve', '同意计划')
        addAction('refine', '要求修改')
      } else {
        addAction('once', '允许一次')
        if (approval.rememberable) addAction('always', '始终允许')
        addAction('reject', '拒绝')
      }
      if (typeof approvalResolver(approval) !== 'function') {
        const api = question ? 'chat.resolveQuestion' : plan ? 'chat.resolvePlanApproval'
          : approval.source === 'tools' ? 'tools.resolve' : 'chat.resolveToolApproval'
        appendText(doc, card, 'p', 'agent-ui__approval-copy', `审批操作不可用：宿主未提供 aicode.${api}`)
      } else if (submitted.has(approval)) {
        appendText(doc, card, 'p', 'agent-ui__approval-copy', '已提交，等待宿主同步。请勿重复提交。')
      } else card.append(actions)
    })
    approvalRegion.append(list)
  }

  function renderPendingImages() {
    pendingAttachments.replaceChildren()
    for (const [index, attachment] of state.pendingImages.entries()) {
      const item = createElement(doc, 'div', 'agent-ui__pending-attachment')
      if (attachment.previewUrl) {
        const image = createElement(doc, 'img', 'agent-ui__pending-image')
        image.src = attachment.previewUrl
        image.alt = '待发送图片预览'
        item.append(image)
      }
      const copy = createElement(doc, 'span', 'agent-ui__pending-copy', `${attachment.label} · 等待宿主附件发送接口`)
      item.append(copy)
      const remove = createElement(doc, 'button', 'agent-ui__attachment-remove', '×')
      remove.type = 'button'
      remove.setAttribute('aria-label', `移除待发送图片 ${index + 1}`)
      remove.addEventListener('click', () => removePendingImage(index))
      item.append(remove)
      pendingAttachments.append(item)
    }
  }

  function updateComposer() {
    const canSend = Boolean(sessionId && typeof callbacks.chat.sendMessage === 'function')
    textarea.disabled = !canSend || state.sending
    if (!canSend) textarea.setAttribute('placeholder', sessionId ? '请回到 AiCode 对话发送' : '请先打开会话')
    else textarea.setAttribute('placeholder', '描述你想设计或修改的内容…')
    counter.textContent = `${state.draft.length} / ${MAX_INPUT_LENGTH}`
    const attachmentBlocked = state.pendingImages.length > 0
    sendButton.disabled = !canSend || state.sending || state.run.running || !state.draft.trim() || attachmentBlocked
    sendButton.textContent = state.sending ? '发送中…' : state.run.running ? '运行中' : attachmentBlocked ? '图片未接入' : '发送'
    sendButton.setAttribute('aria-label', attachmentBlocked ? '图片发送不可用：宿主未提供聊天图片附件接口' : !canSend ? '发送不可用：宿主未提供 aicode.chat.sendMessage' : state.run.running ? '当前会话仍在运行' : '发送消息')
    composerHint.textContent = attachmentBlocked
      ? '图片未上传，移除后可发送文字。'
      : !canSend ? '当前无法从此页发送。' : state.run.running ? '本次任务结束后可继续发送。' : '发送到当前 AiCode 对话'
    renderPendingImages()
  }

  function render() {
    if (disposed) return
    updateHeader()
    renderMessages()
    renderApprovals()
    renderNotice()
    updateComposer()
    syncApprovalPoll()
  }

  async function loadMessages() {
    if (disposed) return
    if (!sessionId) {
      state.loaded = false
      state.loadError = '宿主未提供当前会话 ID。'
      return
    }
    if (typeof callbacks.chat.listMessages !== 'function') {
      state.loaded = Array.isArray(snapshot.messages)
      state.loadError = state.loaded ? '' : '宿主未提供 aicode.chat.listMessages。'
      return
    }
    try {
      const response = await callbacks.chat.listMessages(sessionId, { limit: 100 })
      if (disposed || !responseMatchesSession(response, sessionId)) return
      state.messages = normalizeMessages(response)
      state.loaded = true
      state.loadError = ''
    } catch (error) {
      if (disposed) return
      state.loadError = errorMessage(error, '读取消息失败。')
    }
  }

  async function loadRunState() {
    if (!sessionId || typeof callbacks.chat.getRunState !== 'function' || disposed) return
    const revision = ++runRevision
    try {
      const response = await callbacks.chat.getRunState(sessionId)
      if (!disposed && revision === runRevision && responseMatchesSession(response, sessionId)) state.run = normalizeRun(response)
    } catch (error) {
      if (!disposed && revision === runRevision) state.run = { ...state.run, status: 'error', error: errorMessage(error, '读取运行状态失败。') }
    }
  }

  function replaceApprovals(pending) {
    const next = []
    for (const item of pending) {
      if (next.some((entry) => entry.kind === item.kind && entry.id === item.id)) continue
      const previous = state.approvals.find((entry) => entry.kind === item.kind && entry.id === item.id)
      next.push(previous && JSON.stringify(previous) === JSON.stringify(item) ? previous : item)
    }
    if (state.approvals.length !== next.length || next.some((entry, index) => entry !== state.approvals[index])) state.approvals = next
  }

  function canPollApprovals() {
    const foreground = ['foreground', 'active', 'true'].includes(state.appState.toLowerCase())
      || (!state.appState && !callbacks.app.isForeground && doc.visibilityState === 'visible')
    return !disposed && sessionId && foreground && pageVisible && doc.visibilityState !== 'hidden'
      && state.run.running && !state.run.error && !state.loading && !state.sending && !state.stopping
      && !state.approvalError && !state.resolvingApproval && !state.approvals.length && !approvalRequest
      && typeof callbacks.chat.listApprovals === 'function' && typeof doc.defaultView?.setTimeout === 'function'
  }

  function syncApprovalPoll() {
    if (!canPollApprovals()) {
      if (approvalTimer !== null) doc.defaultView.clearTimeout(approvalTimer)
      approvalTimer = null
      return
    }
    if (approvalTimer !== null) return
    approvalTimer = doc.defaultView.setTimeout(async () => {
      approvalTimer = null
      if (!canPollApprovals()) return
      await loadApprovals(true)
      if (!disposed) {
        updateHeader()
        renderApprovals()
        if (state.approvalError) renderNotice()
        updateComposer()
      }
    }, APPROVAL_POLL_MS)
  }

  async function loadApprovals(passive = false) {
    if (!sessionId || disposed) return
    if (approvalRequest) {
      if (!passive) {
        approvalRevision++
        reloadApprovals = true
      }
      return approvalRequest
    }
    approvalRequest = (async () => {
      do {
        reloadApprovals = false
        await readApprovals(++approvalRevision, passive)
        passive = false
      } while (reloadApprovals && !disposed)
    })().finally(() => {
      approvalRequest = null
      syncApprovalPoll()
    })
    syncApprovalPoll()
    return approvalRequest
  }

  async function readApprovals(revision, passive) {
    const pending = []
    let failure = ''
    for (const source of ['chat', 'tools']) {
      const load = source === 'chat' ? callbacks.chat.listApprovals : callbacks.tools.pending
      if (typeof load !== 'function' || (passive && source === 'tools')) {
        pending.push(...state.approvals.filter((entry) => entry.source === source))
        continue
      }
      try {
        const response = throwIfRejected(await load.call(callbacks[source], sessionId), '宿主拒绝读取审批。')
        if (!isRecord(response) || !responseMatchesSession(response, sessionId)
          || (source === 'chat' && !['tool', 'approval', 'question', 'plan'].some((key) => key in response))) {
          throw new Error('审批响应格式或会话不匹配。')
        }
        pending.push(...normalizeApprovals(response, source, sessionId))
      } catch (error) {
        failure ||= errorMessage(error, source === 'chat' ? '读取聊天审批失败。' : '读取宿主工具审批失败。')
      }
      if (disposed || revision !== approvalRevision) return
    }
    state.approvalError = failure
    replaceApprovals(pending)
    if (passive && !pending.length && !failure && !subscribe && state.run.running) {
      await loadRunState()
      if (!disposed && !state.run.running) {
        await loadMessages()
        if (!disposed) renderMessages()
      }
    }
  }

  async function loadToolInfo() {
    if (typeof callbacks.tools.list !== 'function') {
      state.toolInfo = '工具目录不可用：缺少 aicode.tools.list'
      return
    }
    try {
      const response = await callbacks.tools.list({ includeSchema: true })
      if (disposed) return
      const list = Array.isArray(response) ? response : isRecord(response) && Array.isArray(response.tools) ? response.tools : []
      state.toolCount = list.length
      state.toolInfo = ''
    } catch (error) {
      if (!disposed) state.toolInfo = `工具目录读取失败：${errorMessage(error, '宿主未返回工具列表。')}`
    }
  }

  async function loadModelInfo() {
    state.configError = ''
    state.providerInfo = ''
    state.modelInfo = ''
    const providerId = state.provider.id || boundedText(snapshot.providerId ?? options.providerId, 180)
    if (typeof callbacks.model.listProviders === 'function') {
      try {
        const response = await callbacks.model.listProviders()
        if (disposed) return
        const providers = Array.isArray(response) ? response : isRecord(response) && Array.isArray(response.providers) ? response.providers : []
        state.providers = providers.filter((entry) => isRecord(entry) || typeof entry === 'string').slice(0, 100).map(normalizeProvider).filter((entry) => entry.id || entry.name)
        if (!state.provider.name && providerId) state.provider = state.providers.find((entry) => entry.id === providerId) || state.provider
      } catch (error) {
        if (!disposed) state.configError = errorMessage(error, '读取供应商失败。')
      }
    } else {
      state.providerInfo = '供应商列表不可用：缺少 aicode.model.listProviders'
    }
    if (typeof callbacks.model.listModels !== 'function') {
      state.modelInfo = '模型列表不可用：缺少 aicode.model.listModels'
      return
    }
    if (!providerId) {
      state.modelInfo = '模型列表不可用：宿主未提供当前 providerId'
      return
    }
    try {
      const response = await callbacks.model.listModels({ providerId })
      if (disposed) return
      const models = Array.isArray(response) ? response : isRecord(response) && Array.isArray(response.models) ? response.models : []
      state.models = models.filter((entry) => isRecord(entry) || typeof entry === 'string').slice(0, 200).map(normalizeModel).filter((entry) => entry.id || entry.name)
    } catch (error) {
      if (!disposed) state.configError = errorMessage(error, '读取模型失败。')
    }
  }

  async function refreshAll() {
    if (disposed || state.loading) return
    state.loading = true
    state.loadError = ''
    render()
    await Promise.all([loadMessages(), loadRunState(), loadApprovals()])
    if (!disposed) {
      state.loading = false
      render()
    }
  }

  async function send(text = state.draft, retry = false) {
    const value = boundedText(text, MAX_INPUT_LENGTH).trim()
    if (disposed || state.sending || !value || !sessionId || state.run.running || state.pendingImages.length) return
    if (typeof callbacks.chat.sendMessage !== 'function') {
      state.sendError = '宿主未提供 aicode.chat.sendMessage。'
      render()
      return
    }
    const revision = ++runRevision
    state.sending = true
    state.sendError = ''
    state.notice = ''
    if (retry) state.draft = value
    updateComposer()
    try {
      const response = throwIfRejected(await callbacks.chat.sendMessage(sessionId, value), '宿主未能接受这条消息。')
      if (!responseMatchesSession(response, sessionId)) throw new Error('会话已变化，请核对消息是否送达。')
      if (disposed) return
      state.draft = ''
      failedDraft = ''
      state.sendError = ''
      const hasRunSignal = subscribe || typeof callbacks.chat.getRunState === 'function' || typeof callbacks.chat.waitForRun === 'function'
      if (revision === runRevision) {
        state.run = hasRunSignal
          ? { running: true, status: 'queued', error: '', progress: '', toolName: '', startedAt: Date.now() }
          : { running: false, status: 'unavailable', error: '', progress: '', toolName: '', startedAt: null }
        if (!subscribe && typeof callbacks.chat.getRunState !== 'function') void waitForHostRun()
      }
      setNotice(hasRunSignal ? '已发给助手。' : '已发给助手。请在 AiCode 对话中查看进度。', hasRunSignal ? 'success' : 'warning')
      textarea.value = ''
      await Promise.all([loadMessages(), revision === runRevision && loadRunState(), loadApprovals()])
    } catch (error) {
      if (disposed) return
      failedDraft = value
      state.draft = value
      state.sendError = errorMessage(error, '宿主未能提交消息。')
    } finally {
      state.sending = false
      render()
    }
  }

  async function waitForHostRun() {
    if (typeof callbacks.chat.waitForRun !== 'function' || disposed) return
    try {
      const response = await callbacks.chat.waitForRun(sessionId, { timeoutMs: 120000 })
      if (disposed || !responseMatchesSession(response, sessionId)) return
      state.run = normalizeRun(response?.run ?? response)
      await Promise.all([loadMessages(), loadApprovals()])
      if (!disposed) render()
    } catch (error) {
      if (disposed) return
      state.run = { ...state.run, running: false, status: 'error', error: errorMessage(error, '等待宿主运行结束失败。') }
      render()
    }
  }

  async function stop() {
    if (disposed || state.stopping || !state.run.running || !sessionId) return
    if (typeof callbacks.chat.stop !== 'function') {
      state.stopError = '宿主未提供 aicode.chat.stop。'
      render()
      return
    }
    state.stopping = true
    state.stopError = ''
    render()
    try {
      throwIfRejected(await callbacks.chat.stop(sessionId), '宿主未能接受停止请求。')
      if (!disposed) setNotice('停止请求已提交给宿主；等待运行结束事件确认。', 'warning')
    } catch (error) {
      if (!disposed) state.stopError = errorMessage(error, '宿主未能提交停止请求。')
    } finally {
      state.stopping = false
      if (!disposed) render()
    }
  }

  async function resolveApproval(approval, choice) {
    if (!canResolve(approval)) return
    const resolver = approvalResolver(approval)
    let decision = choice
    if (approval.kind === 'question') {
      const answers = questionDrafts.get(approval)
      if (choice !== 'answer' || !answers || answers.some((answer) => !answer.selected.length && !answer.customText?.trim())) return
      decision = answers.map(({ question, selected, customText }) => ({
        question, selected: [...selected], ...(customText?.trim() ? { customText: customText.trim() } : {}),
      }))
    } else if (approval.kind === 'plan') {
      if (!['approve', 'refine'].includes(choice)) return
    } else if (choice === 'always' && !approval.rememberable) return
    approvalRevision++
    state.resolvingApproval = approval
    state.approvalError = ''
    state.notice = ''
    render()
    try {
      const response = approval.source === 'tools' ? await resolver.call(callbacks.tools, approval.id, choice)
        : await resolver.call(callbacks.chat, sessionId, approval.id, decision)
      if (disposed || !state.approvals.includes(approval)) return
      throwIfRejected(response, '宿主未能确认审批。')
      if (!responseMatchesSession(response, sessionId) || (response?.requestId !== undefined && response.requestId !== approval.id)) {
        throw new Error('审批响应与当前会话或请求不匹配。')
      }
      if (approval.kind !== 'tool') {
        if (response?.ok !== true) throw new Error('宿主未确认提交结果，请刷新核对。')
        submitted.add(approval)
      }
      const labels = { answer: '回答', approve: '同意计划的决定', refine: '修改计划的要求', reject: '拒绝决定', always: '始终允许决定', once: '一次性允许决定' }
      setNotice(`${labels[choice]}已提交；等待宿主确认。`, 'success')
      await loadApprovals()
    } catch (error) {
      if (!disposed && state.approvals.includes(approval)) state.approvalError = errorMessage(error, '宿主未能处理审批决定。')
    } finally {
      state.resolvingApproval = null
      if (!disposed) render()
    }
  }

  function releasePreview(url) {
    if (!url) return
    activePreviewUrls.delete(url)
    try { doc.defaultView?.URL?.revokeObjectURL?.(url) } catch {}
  }

  function removePendingImage(index) {
    const [removed] = state.pendingImages.splice(index, 1)
    if (removed?.previewUrl) releasePreview(removed.previewUrl)
    updateComposer()
  }

  function onPaste(event) {
    const items = Array.from(event?.clipboardData?.items || [])
    const files = items.filter((item) => typeof item?.type === 'string' && item.type.toLowerCase().startsWith('image/')).map((item) => {
      try { return item.getAsFile?.() || null } catch { return null }
    }).filter(Boolean)
    if (!files.length) return
    event.preventDefault?.()
    let currentTotal = state.pendingImages.reduce((sum, entry) => sum + entry.size, 0)
    for (const file of files) {
      const mimeType = boundedText(file.type, 80).toLowerCase()
      if (!IMAGE_TYPES.has(mimeType)) {
        setNotice('图片类型不可用：仅接受 PNG、JPEG、WebP 或 GIF。', 'warning')
        continue
      }
      if (!Number.isFinite(file.size) || file.size < 1 || file.size > MAX_IMAGE_BYTES) {
        setNotice('图片大小不可用：单张上限为 8 MiB。', 'warning')
        continue
      }
      if (state.pendingImages.length >= MAX_IMAGES || currentTotal + file.size > MAX_TOTAL_IMAGE_BYTES) {
        setNotice('图片数量或总大小超限：最多 4 张，合计不超过 16 MiB。', 'warning')
        continue
      }
      const canPreview = typeof doc.defaultView?.URL?.createObjectURL === 'function'
      const previewUrl = canPreview ? doc.defaultView.URL.createObjectURL(file) : ''
      if (previewUrl) activePreviewUrls.add(previewUrl)
      state.pendingImages.push({ file, size: file.size, previewUrl, label: '已粘贴图片' })
      currentTotal += file.size
    }
    updateComposer()
    if (state.pendingImages.length) setNotice('图片仅保存在当前页面内存中；由于宿主未提供聊天图片上传接口，图片不会随文字发送。', 'warning')
  }

  function handleEvent(rawEvent) {
    if (disposed || !isRecord(rawEvent)) return
    const payload = isRecord(rawEvent.payload) ? rawEvent.payload : rawEvent
    const type = boundedText(rawEvent.name ?? rawEvent.type ?? payload.type, 120)
    if (type === 'ui.lifecycle') {
      if (typeof payload.visible === 'boolean') {
        pageVisible = payload.visible
        state.appState = pageVisible ? 'foreground' : 'background'
      } else state.appState = boundedText(payload.state ?? payload.lifecycle ?? payload.appState, 40)
      render()
      return
    }
    if (typeof payload.sessionId !== 'string' || payload.sessionId !== sessionId) return
    if (Array.isArray(payload.messages)) {
      state.messages = normalizeMessages(payload.messages)
      state.loaded = true
    }
    if (payload.run || payload.runState || ['chat.run.started', 'chat.run.finished', 'chat.run.progress', 'chat.run.updated', 'agent.run.progress'].includes(type)) runRevision++
    if (payload.run || payload.runState) state.run = normalizeRun(payload.run ?? payload.runState)
    if (isRecord(payload.approvals) && responseMatchesSession(payload.approvals, sessionId)) {
      approvalRevision++
      reloadApprovals = false
      replaceApprovals([...normalizeApprovals(payload.approvals, 'chat', sessionId), ...state.approvals.filter((entry) => entry.source === 'tools')])
    }
    if (type === 'chat.run.started') {
      state.run = { running: true, status: 'running', error: '', progress: '', toolName: '', startedAt: payload.startedAt ?? Date.now() }
    } else if (type === 'chat.run.finished') {
      state.run = normalizeRun({ running: false, status: payload.status ?? 'completed', error: payload.error })
      void Promise.all([loadMessages(), loadApprovals()]).then(() => { if (!disposed) render() })
    } else if (type === 'chat.run.progress' || type === 'chat.run.updated' || type === 'agent.run.progress') {
      state.run = normalizeRun({ ...payload, running: payload.running ?? true, status: payload.status ?? payload.phase ?? 'running' })
    } else if (type === 'chat.message.created' || type === 'chat.message.updated' || type === 'chat.messages.changed') {
      void loadMessages().then(() => { if (!disposed) render() })
    } else if (type === 'chat.approvals.changed' && !payload.approvals) {
      void loadApprovals().then(() => { if (!disposed) render() })
    }
    render()
  }

  function handleBack() {
    if (disposed) return false
    if (doc.activeElement === textarea || (doc.activeElement?.tagName === 'TEXTAREA' && approvalRegion.contains?.(doc.activeElement))) {
      doc.activeElement.blur?.()
      return true
    }
    if (info.open) {
      info.open = false
      summary.focus?.()
      return true
    }
    if (state.pendingImages.length) {
      removePendingImage(state.pendingImages.length - 1)
      return true
    }
    return false
  }

  function dispose() {
    if (disposed) return
    disposed = true
    syncApprovalPoll()
    try { unsubscribe?.() } catch {}
    unsubscribe = null
    try { removeBack?.() } catch {}
    removeBack = null
    if (documentListenerInstalled) doc.removeEventListener('visibilitychange', onDocumentVisibility)
    documentListenerInstalled = false
    textarea.removeEventListener('input', onInput)
    textarea.removeEventListener('paste', onPaste)
    textarea.removeEventListener('keydown', onKeyDown)
    composer.removeEventListener('submit', onSubmit)
    refreshButton.removeEventListener('click', onRefresh)
    headerStop.removeEventListener('click', onStop)
    for (const url of [...activePreviewUrls]) releasePreview(url)
    state.pendingImages = []
    style.remove()
    app.remove()
  }

  function onDocumentVisibility() {
    if (disposed) return
    if (doc.visibilityState === 'visible') state.appState = 'foreground'
    else if (doc.visibilityState === 'hidden') state.appState = 'background'
    render()
  }

  function onInput() {
    state.draft = textarea.value.slice(0, MAX_INPUT_LENGTH)
    if (textarea.value.length > MAX_INPUT_LENGTH) textarea.value = state.draft
    const example = stream.querySelector('.agent-ui__state-card .agent-ui__button')
    if (example) example.disabled = Boolean(state.draft)
    counter.textContent = `${state.draft.length} / ${MAX_INPUT_LENGTH}`
    sendButton.disabled = !sessionId || typeof callbacks.chat.sendMessage !== 'function' || state.sending || state.run.running || !state.draft.trim() || state.pendingImages.length > 0
  }

  function onKeyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !doc.defaultView?.matchMedia?.('(pointer: coarse)')?.matches) {
      event.preventDefault()
      void send()
    }
  }

  function onSubmit(event) {
    event.preventDefault()
    void send()
  }

  function onRefresh() {
    void refreshAll()
  }

  function onStop() {
    void stop()
  }

  textarea.addEventListener('input', onInput)
  textarea.addEventListener('paste', onPaste)
  textarea.addEventListener('keydown', onKeyDown)
  composer.addEventListener('submit', onSubmit)
  refreshButton.addEventListener('click', onRefresh)
  headerStop.addEventListener('click', onStop)

  function retainSubscription(result) {
    if (typeof result === 'function') unsubscribe = result
    else if (typeof result?.unsubscribe === 'function') unsubscribe = () => result.unsubscribe()
    else if (typeof result?.dispose === 'function') unsubscribe = () => result.dispose()
    if (disposed) {
      try { unsubscribe?.() } catch {}
      unsubscribe = null
    }
  }

  function subscriptionFailed(error) {
    if (disposed) return
    subscribe = undefined
    setNotice(`无法同步会话，请手动刷新：${errorMessage(error, '暂时不可用。')}`, 'warning')
    updateHeader()
  }

  if (subscribe) {
    try {
      const result = subscribe(handleEvent)
      if (typeof result?.then === 'function') Promise.resolve(result).then(retainSubscription, subscriptionFailed)
      else retainSubscription(result)
    } catch (error) {
      subscriptionFailed(error)
    }
  }

  const onBack = options.registerSystemBackHandler || (typeof options.onBack === 'function' ? options.onBack : callbacks.ui.onBack)
  if (typeof onBack === 'function') {
    try {
      const result = onBack(handleBack)
      Promise.resolve(result).then((cleanup) => {
        const remove = typeof cleanup === 'function' ? cleanup : cleanup && typeof cleanup.dispose === 'function' ? () => cleanup.dispose() : null
        if (disposed) remove?.()
        else removeBack = remove
      }).catch((error) => {
        if (!disposed) setNotice(`系统返回接入失败：${errorMessage(error, '宿主 onBack callback 失败。')}`, 'warning')
      })
    } catch (error) {
      state.notice = `系统返回接入失败：${errorMessage(error, '宿主 onBack callback 失败。')}`
      state.noticeKind = 'warning'
    }
  }

  if (typeof callbacks.app.isForeground === 'function') {
    Promise.resolve().then(() => callbacks.app.isForeground()).then((result) => {
      if (!disposed) {
        state.appState = result === true || result?.foreground === true ? 'foreground' : result === false || result?.foreground === false ? 'background' : 'unknown'
        render()
      }
    }).catch(() => {
      if (!disposed) {
        state.appState = 'unknown'
        render()
      }
    })
  }
  if (typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', onDocumentVisibility)
    documentListenerInstalled = true
  }

  render()
  void Promise.all([refreshAll(), loadModelInfo(), loadToolInfo()]).then(() => { if (!disposed) render() })

  dispose.update = handleEvent
  dispose.getState = () => ({
    sessionConnected: Boolean(sessionId),
    messages: state.messages.map((message) => ({
      ...message,
      content: redactPaths(message.content),
      toolCalls: message.toolCalls.map((call) => ({ ...call, arguments: sanitizeStateValue(call.arguments) })),
      attachments: message.attachments.map((attachment) => ({ ...attachment, name: attachment.hasPath ? '' : attachment.name })),
    })),
    run: { ...state.run },
    approvals: state.approvals.map((approval) => sanitizeStateValue(approval)),
    pendingImageCount: state.pendingImages.length,
    appState: state.appState,
  })
  dispose.dispose = dispose
  dispose.unmount = dispose
  dispose.send = send
  dispose.stop = stop
  return dispose
}

export const DESIGN_TOOL_LABELS = DESIGN_TOOLS
export { MAX_INPUT_LENGTH, MAX_IMAGES, MAX_IMAGE_BYTES, MAX_TOTAL_IMAGE_BYTES }
export default mount
