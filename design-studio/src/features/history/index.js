const STYLE = `
.history-ui, .history-ui * { box-sizing: border-box; min-width: 0; }
.history-ui {
  font: var(--ds-body, 13px)/1.5 var(--font, system-ui, sans-serif);
  color: var(--text, #eff2f5); overflow-wrap: anywhere;
}
.history-ui :is(h2,h3,p,ol,pre) { margin: 0; }
.history-ui h2 { font-size: 14px; }
.history-ui h3 { font-size: 13px; }
.history-ui :is(button, input) { font: inherit; color: inherit; }
.history-ui :is(button,input,summary):focus-visible { outline: 2px solid var(--accent, #8cb8ff); outline-offset: 1px; }
.history-ui__button {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px; max-width: 100%; min-height: var(--ds-control, 44px);
  padding: 6px 10px; border-radius: 8px; border: 1px solid var(--line-strong, #7c899a); background: transparent; cursor: pointer;
}
.history-ui .history-ui__button--primary { background: var(--accent, #8cb8ff); border-color: transparent; color: var(--on-accent, #101820); font-weight: 650; }
.history-ui .history-ui__button--quiet { border-color: transparent; color: var(--accent, #8cb8ff); }
.history-ui .history-ui__button[aria-pressed="true"] { background: var(--accent-soft, #233953); color: var(--accent, #8cb8ff); }
.history-ui__button:disabled { cursor: not-allowed; opacity: .52; }
.history-ui__button:not(:disabled):active { opacity: .76; }
.history-ui__shell { max-width: 1060px; padding: var(--ds-pad, 12px); margin-inline: auto; }
.history-ui__shell, .history-ui__workspace, .history-ui__detail-body, .history-ui__confirm, .history-ui__restore-field, .history-ui__compare-panel {
  display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--ds-gap, 8px); align-content: start;
}
.history-ui__header, .history-ui__header-actions, .history-ui__panel-heading, .history-ui__compare-selection, .history-ui__detail-heading,
.history-ui__detail-meta, .history-ui__detail-actions, .history-ui__confirm-actions, .history-ui__compare-heading, .history-ui__version-topline {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
}
.history-ui__header, .history-ui__panel-heading, .history-ui__detail-heading, .history-ui__compare-selection, .history-ui__compare-heading { justify-content: space-between; }
.history-ui__heading { flex: 1 1 148px; }
.history-ui__header-actions { flex: 1 1 auto; }
.history-ui__header-actions .history-ui__button { flex: 1 1 auto; }
.history-ui__subtitle, .history-ui__status, .history-ui__count, .history-ui time, .history-ui__compare-selection p, .history-ui__compare-heading p,
.history-ui__current-note, .history-ui__restore-help, .history-ui__notice-detail, .history-ui__empty p, .history-ui__error p, .history-ui__version-summary {
  font-size: var(--ds-caption, 12px); color: var(--text-muted, #bbc4d0);
}
.history-ui__workspace { grid-template-columns: minmax(0, 1.14fr) minmax(0, 1fr); align-items: start; }
.history-ui__panel, .history-ui__compare-panel, .history-ui__empty, .history-ui__error, .history-ui__notice {
  background: var(--surface, #202326); border: 1px solid var(--line, #39424a); border-radius: var(--ds-corner, 10px); padding: 10px;
}
.history-ui__count, .history-ui__badge { color: var(--accent, #8cb8ff); font-size: var(--ds-caption, 12px); }
.history-ui__version-list { padding: 0; list-style: none; max-height: 52vh; overflow-y: auto; }
.history-ui__version-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px; border-block-start: 1px solid var(--line, #39424a); padding-block: 4px; }
.history-ui__version-item[data-viewing="true"] .history-ui__version-main { background: var(--accent-soft, #233953); }
.history-ui .history-ui__version-main { display: grid; justify-content: stretch; gap: 2px; padding: 6px; border: 0; text-align: start; width: 100%; }
.history-ui__version-topline { gap: 2px 6px; }
.history-ui__version-time { display: block; }
.history-ui__version-actions .history-ui__button { font-size: 12px; padding-inline: 6px; }
.history-ui__version-list .history-ui__button:focus-visible { outline-offset: -2px; }
.history-ui__compare-selection { padding-top: 6px; border-block-start: 1px solid var(--line, #39424a); }
.history-ui__detail-heading { margin-bottom: 6px; }
.history-ui__detail-heading > div { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.history-ui__detail-number { color: var(--accent, #8cb8ff); }
.history-ui__detail-actions .history-ui__button, .history-ui__confirm-actions .history-ui__button { flex: 1 1 auto; }
.history-ui details { font-size: var(--ds-caption, 12px); }
.history-ui summary { min-height: 44px; padding-block: 12px; cursor: pointer; color: var(--accent, #8cb8ff); }
.history-ui pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 224px; overflow-y: auto; padding: 8px; border-radius: 6px; background: var(--surface-muted, #181a1d); }
.history-ui pre + pre { margin-top: 6px; }
.history-ui__confirm { border-top: 1px solid var(--line, #39424a); padding-top: 8px; }
.history-ui__confirm p, .history-ui__compare-content { font-size: var(--ds-caption, 12px); }
.history-ui__restore-input { min-height: 44px; width: 100%; background: var(--surface-muted, #181a1d); border: 1px solid var(--line-strong, #7c899a); border-radius: 8px; padding: 6px 8px; }
.history-ui__restore-input[aria-invalid="true"], .history-ui__error, .history-ui__notice[data-tone="error"] { color: var(--danger, #ff939d); }
.history-ui__notice { display: flex; gap: 6px; align-items: baseline; }
.history-ui__notice[data-tone="success"] { color: var(--success, #72d6a0); background: var(--success-soft, #18382d); }
.history-ui__notice[data-tone="error"] { background: var(--danger-soft, #43252c); }
.history-ui__compare-grid { display: grid; grid-template-columns: minmax(0,1fr) auto minmax(0,1fr); gap: 8px; }
.history-ui__compare-divider { color: var(--text-muted, #bbc4d0); font-size: 11px; align-self: center; }
.history-ui__compare-pane { padding-block: 4px; }
.history-ui__compare-content { background: var(--surface-muted, #181a1d); padding: 8px; border-radius: 6px; }
.history-ui__empty-mark, .history-ui__error-mark { display: none; }
.history-ui__error .history-ui__button { margin-top: 6px; }
@media (max-width: 720px) {
  .history-ui__workspace { grid-template-columns: minmax(0, 1fr); }
  .history-ui__version-list { max-height: min(38vh, 255px); }
}
@media (max-width: 420px) {
  .history-ui__button { min-height: 44px; padding-inline: 8px; }
  .history-ui__compare-grid { grid-template-columns: minmax(0,1fr); gap: 4px; }
  .history-ui__compare-divider { border-block-start: 1px solid var(--line, #39424a); }
  .history-ui__compare-divider span { display: none; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .history-ui * { scroll-behavior: auto; }
}
`

const STATUS_LABELS = Object.freeze({
  ready: '已加载',
  loading: '加载中',
  empty: '暂无版本',
  error: '加载失败',
})

const ACTION_LABELS = Object.freeze({
  save: '保存快照',
  view: '查看版本',
  compare: '对比版本',
  restore: '恢复版本',
  undo: '撤销',
  redo: '重做',
})

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null)
}

function text(value, fallback = '') {
  if (value === undefined || value === null) return fallback
  if (typeof value === 'string') return value.trim() || fallback
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return fallback
}

function errorText(error) {
  if (error && typeof error === 'object' && error.message) return String(error.message)
  return text(error, '操作失败')
}

function element(tag, className = '', value) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (value !== undefined) node.textContent = String(value)
  return node
}

function control(label, action, className = '', disabled = false) {
  const node = element('button', `history-ui__button${className ? ` ${className}` : ''}`, label)
  node.type = 'button'
  node.dataset.action = action
  node.disabled = disabled
  return node
}

function callbackSource(context) {
  if (context && isObject(context.callbacks)) return context.callbacks
  if (context && isObject(context.actions)) return context.actions
  return context || {}
}

function callbackFrom(context, names) {
  const source = callbackSource(context)
  for (const name of names) {
    if (typeof source[name] === 'function') return source[name].bind(source)
    if (source !== context && typeof context?.[name] === 'function') return context[name].bind(context)
  }
  return null
}

function dateFrom(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value
  if (typeof value === 'number' && Number.isFinite(value)) {
    const milliseconds = value < 100000000000 ? value * 1000 : value
    const date = new Date(milliseconds)
    return Number.isFinite(date.getTime()) ? date : null
  }
  if (typeof value === 'string' && value.trim()) {
    const date = new Date(value)
    return Number.isFinite(date.getTime()) ? date : null
  }
  return null
}

function formatTime(value) {
  const date = dateFrom(value)
  if (!date) return text(value, '时间未知')
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date)
  } catch {
    return date.toLocaleString()
  }
}

function isoTime(value) {
  const date = dateFrom(value)
  return date ? date.toISOString() : ''
}

function versionNumber(raw, index) {
  const value = firstDefined(raw.versionNumber, raw.number, raw.n, raw.version, raw.revision)
  return value === undefined ? index + 1 : text(value, String(index + 1))
}

function versionId(raw, index) {
  const value = firstDefined(raw.id, raw.versionId, raw.key, raw.n, raw.version, raw.revision)
  return value === undefined ? `version-${index + 1}` : text(value, `version-${index + 1}`)
}

function normalizeVersion(rawValue, index, currentVersionId) {
  const raw = isObject(rawValue) ? rawValue : { id: `version-${index + 1}`, summary: rawValue }
  const id = versionId(raw, index)
  const createdAt = firstDefined(raw.createdAt, raw.timestamp, raw.time, raw.at, raw.updatedAt, raw.date)
  const summary = text(firstDefined(raw.summary, raw.label, raw.description, raw.message, raw.title), '暂无摘要')
  const current = raw.isCurrent === true || raw.current === true || raw.active === true
    || (currentVersionId !== undefined && currentVersionId !== null && id === text(currentVersionId))
  return {
    raw,
    id,
    number: versionNumber(raw, index),
    createdAt,
    timeLabel: formatTime(createdAt),
    datetime: isoTime(createdAt),
    summary,
    current,
    author: text(firstDefined(raw.author, raw.by, raw.editor)),
  }
}

function stateLike(value) {
  if (Array.isArray(value)) return true
  if (!isObject(value)) return false
  return ['versions', 'items', 'history', 'currentVersionId', 'status', 'state', 'error', 'canUndo', 'canRedo'].some((key) => key in value)
}

function versionsFrom(source) {
  if (Array.isArray(source)) return source
  if (!isObject(source)) return []
  if (Array.isArray(source.versions)) return source.versions
  if (Array.isArray(source.items)) return source.items
  if (Array.isArray(source.history)) return source.history
  return []
}

function statusFrom(source, versions, forceLoading = false) {
  if (forceLoading) return 'loading'
  const explicit = text(firstDefined(source.status, source.state)).toLowerCase()
  if (explicit === 'loading' || explicit === 'pending') return 'loading'
  if (explicit === 'error' || explicit === 'failed') return 'error'
  if (explicit === 'empty') return 'empty'
  if (source.error) return 'error'
  return versions.length ? 'ready' : 'empty'
}

function normalizeState(value, forceLoading = false) {
  const source = Array.isArray(value) ? { versions: value } : (isObject(value) ? value : {})
  const rawVersions = versionsFrom(source)
  const currentVersionId = firstDefined(source.currentVersionId, source.current?.id, source.currentVersion)
  const versions = rawVersions.map((item, index) => normalizeVersion(item, index, currentVersionId))
  return {
    raw: source,
    status: statusFrom(source, versions, forceLoading),
    versions,
    currentVersionId: currentVersionId === undefined ? null : text(currentVersionId),
    canUndo: source.canUndo === undefined ? null : Boolean(source.canUndo),
    canRedo: source.canRedo === undefined ? null : Boolean(source.canRedo),
    error: source.error ? errorText(source.error) : text(source.errorMessage),
  }
}

function initialValue(context, loader) {
  if (context && context.state !== undefined) return context.state
  if (context && context.history !== undefined) return context.history
  if (context && context.data !== undefined && stateLike(context.data)) return context.data
  if (context && context.versions !== undefined) return context.versions
  return loader ? { status: 'loading', versions: [] } : { status: 'empty', versions: [] }
}

function applyReturnedState(value, state) {
  return stateLike(value) ? normalizeState(value) : state
}

function createStatus(state) {
  const node = element('span', 'history-ui__status', STATUS_LABELS[state.status] || STATUS_LABELS.empty)
  node.dataset.status = state.status
  return node
}

function createNotice(tone, title, detail) {
  const notice = element('div', 'history-ui__notice')
  notice.dataset.tone = tone
  notice.setAttribute('role', tone === 'error' ? 'alert' : 'status')
  notice.append(element('span', 'history-ui__notice-icon', tone === 'error' ? '!' : '✓'))
  const body = element('div')
  body.append(element('strong', 'history-ui__notice-title', title))
  if (detail) body.append(element('p', 'history-ui__notice-detail', detail))
  notice.append(body)
  return notice
}

function versionLabel(version) {
  return `版本 ${version.number}`
}

function currentBadge(label = '当前版本') {
  const node = element('span', 'history-ui__badge', label)
  node.dataset.current = 'true'
  return node
}

function versionFromId(state, id) {
  return state.versions.find((version) => version.id === id) || null
}

function createLoading() {
  const panel = element('section', 'history-ui__panel history-ui__loading')
  panel.setAttribute('aria-label', '正在加载版本历史')
  panel.setAttribute('aria-busy', 'true')
  panel.append(element('p', 'history-ui__loading-card', '正在读取私有快照…'))
  return panel
}

function createEmpty() {
  const panel = element('section', 'history-ui__empty')
  panel.setAttribute('aria-labelledby', 'history-empty-title')
  panel.append(element('div', 'history-ui__empty-mark', '◷'))
  panel.append(element('h2', '', '还没有版本'))
  panel.lastElementChild.id = 'history-empty-title'
  panel.append(element('p', '', '打开网页后点“保存快照”，就能在这里查看、比较或另存副本。'))
  return panel
}

function createError(state, retryAvailable) {
  const panel = element('section', 'history-ui__error')
  panel.setAttribute('role', 'alert')
  panel.append(element('div', 'history-ui__error-mark', '!'))
  panel.append(element('h2', '', '版本历史加载失败'))
  panel.append(element('p', '', state.error || '暂时无法读取版本历史，请稍后重试。'))
  if (retryAvailable) panel.append(control('重试', 'retry', 'history-ui__button--primary'))
  return panel
}

function createVersionItem(version, selectedId, selectedIds, pendingAction) {
  const item = element('li', 'history-ui__version-item')
  item.dataset.versionId = version.id
  item.dataset.current = String(version.current)
  item.dataset.selected = String(selectedIds.includes(version.id))
  item.dataset.viewing = String(version.id === selectedId)
  const main = control('', 'view', 'history-ui__version-main', Boolean(pendingAction))
  main.setAttribute('aria-pressed', item.dataset.viewing)
  main.dataset.versionId = version.id
  main.setAttribute('aria-label', `查看${versionLabel(version)}：${version.summary}`)
  if (version.current) main.setAttribute('aria-current', 'page')
  const top = element('span', 'history-ui__version-topline')
  top.append(element('strong', 'history-ui__version-number', versionLabel(version)))
  if (version.current) top.append(currentBadge())
  if (version.id === selectedId) top.append(element('span', 'history-ui__badge', '查看中'))
  const time = element('time', 'history-ui__version-time', version.timeLabel)
  if (version.datetime) time.dateTime = version.datetime
  top.append(time)
  main.append(top, element('span', 'history-ui__version-summary', version.summary))
  item.append(main)

  const actions = element('div', 'history-ui__version-actions')
  const compareSelected = selectedIds.includes(version.id)
  const compareDisabled = Boolean(pendingAction) || (!compareSelected && selectedIds.length >= 2)
  const compare = control(compareSelected ? '移出对比' : '加入对比', 'compare-select', 'history-ui__button--quiet', compareDisabled)
  compare.dataset.versionId = version.id
  compare.setAttribute('aria-label', `${versionLabel(version)}，${compareSelected ? '移出对比' : '加入对比'}`)
  compare.setAttribute('aria-pressed', String(compareSelected))
  actions.append(compare)
  item.append(actions)
  return item
}

function createVersionList(state, selectedId, selectedIds, pendingAction) {
  const panel = element('section', 'history-ui__panel')
  panel.setAttribute('aria-labelledby', 'history-list-title')
  const heading = element('div', 'history-ui__panel-heading')
  const headingBody = element('div')
  headingBody.append(element('h2', '', '已保存的快照'))
  headingBody.firstElementChild.id = 'history-list-title'
  heading.append(headingBody, element('span', 'history-ui__count', `${state.versions.length} 个快照`))
  panel.append(heading)
  const list = element('ol', 'history-ui__version-list')
  list.setAttribute('aria-label', '设计版本')
  state.versions.forEach((version) => list.append(createVersionItem(version, selectedId, selectedIds, pendingAction)))
  panel.append(list)
  const selection = element('div', 'history-ui__compare-selection')
  const selectedCount = selectedIds.length
  const selected = selectedIds.map((key) => versionLabel(versionFromId(state, key))).join('、')
  selection.append(element('p', '', selectedCount ? `已选 ${selectedCount}/2 · ${selected}` : '选两个版本查看差异'))
  const compare = control(pendingAction === 'compare' ? '对比中…' : '开始对比', 'compare', selectedCount === 2 ? 'history-ui__button--primary' : '', selectedCount !== 2 || Boolean(pendingAction))
  selection.append(compare)
  panel.append(selection)
  return panel
}

function createDetail(version, state, confirmVersionId, pendingAction, capabilities, restoreOutputPath) {
  const panel = element('section', 'history-ui__panel history-ui__detail-panel')
  panel.setAttribute('aria-labelledby', 'history-detail-title')
  const heading = element('div', 'history-ui__detail-heading')
  const headingBody = element('div')
  headingBody.append(element('h2', '', '版本详情'))
  headingBody.firstElementChild.id = 'history-detail-title'
  const meta = element('div', 'history-ui__detail-meta')
  meta.append(element('strong', 'history-ui__detail-number', versionLabel(version)))
  if (version.current) meta.append(currentBadge())
  headingBody.append(meta)
  heading.append(headingBody)
  const time = element('time', 'history-ui__detail-time', version.timeLabel)
  if (version.datetime) time.dateTime = version.datetime
  heading.append(time)
  panel.append(heading)

  const body = element('div', 'history-ui__detail-body')
  body.append(element('p', 'history-ui__detail-summary', version.summary))
  if (typeof version.raw?.html === 'string') {
    const source = element('details', 'history-ui__snapshot-source')
    source.append(element('summary', '', '查看 HTML 源码（仅文本，不执行）'))
    const code = element('pre')
    code.textContent = version.raw.html
    source.append(code)
    body.append(source)
  }
  const actions = element('div', 'history-ui__detail-actions')
  const versionCanRestore = capabilities.canRestoreAsCopy
    && (capabilities.allowExternalRestore === true || typeof version.raw?.html === 'string')
  const restoreDisabled = version.current || !versionCanRestore || Boolean(pendingAction)
  if (version.current) {
    actions.append(element('span', 'history-ui__current-note', '这就是当前快照'))
  } else {
    const restore = control(pendingAction === 'restore' ? '创建中…' : '恢复为新 HTML 文件', 'restore', '', restoreDisabled)
    restore.dataset.versionId = version.id
    if (!versionCanRestore) restore.title = capabilities.restoreReason || '当前版本没有可核验的安全网页，或暂时不能写入新文件。'
    actions.append(restore)
    if (!versionCanRestore) {
      const reason = element('span', 'history-ui__current-note', capabilities.restoreReason || '当前版本没有可核验的安全网页，或暂时不能写入新文件。')
      reason.setAttribute('role', 'note')
      actions.append(reason)
    }
  }
  const view = control('查看快照', 'view', 'history-ui__button--quiet', Boolean(pendingAction))
  view.dataset.versionId = version.id
  actions.append(view)
  if (confirmVersionId !== version.id || version.current) body.append(actions)

  if (confirmVersionId === version.id && !version.current && versionCanRestore) {
    const confirm = element('div', 'history-ui__confirm')
    confirm.setAttribute('role', 'alertdialog')
    confirm.setAttribute('aria-labelledby', 'history-restore-confirm-title')
    confirm.append(element('strong', '', '确认另存为新副本？'))
    confirm.lastElementChild.id = 'history-restore-confirm-title'
    confirm.append(element('p', '', `${versionLabel(version)}将另存为新 HTML 文件，不覆盖原文件。快照已移除脚本和表单临时值。`))
    const field = element('label', 'history-ui__restore-field', '新文件在项目内的位置')
    const input = element('input', 'history-ui__restore-input')
    input.type = 'text'
    input.maxLength = 4096
    input.autocomplete = 'off'
    input.spellcheck = false
    input.value = restoreOutputPath
    input.dataset.action = 'restore-path'
    input.setAttribute('aria-label', '新 HTML 文件在项目内的相对路径')
    input.disabled = Boolean(pendingAction)
    field.append(input, element('span', 'history-ui__restore-help', '请用项目内的相对位置，以 .html 结尾。重名时不会覆盖。'))
    confirm.append(field)
    const confirmActions = element('div', 'history-ui__confirm-actions')
    const confirmButton = control(pendingAction === 'restore' ? '创建中…' : '确认创建新副本', 'confirm-restore', 'history-ui__button--primary', Boolean(pendingAction))
    confirmButton.dataset.versionId = version.id
    const cancelButton = control('取消', 'cancel-restore', '', Boolean(pendingAction))
    confirmActions.append(cancelButton, confirmButton)
    confirm.append(confirmActions)
    body.append(confirm)
  }
  panel.append(body)
  return panel
}

function createComparePanel(left, right, pendingAction) {
  const panel = element('section', 'history-ui__compare-panel')
  panel.setAttribute('aria-labelledby', 'history-compare-title')
  const heading = element('div', 'history-ui__compare-heading')
  const headingBody = element('div')
  headingBody.append(element('h2', '', '版本对比'))
  headingBody.firstElementChild.id = 'history-compare-title'
  headingBody.append(element('p', '', '比较摘要、时间和已保存的 HTML'))
  heading.append(headingBody)
  const compare = control(pendingAction === 'compare' ? '对比中…' : '重新对比', 'compare-run', 'history-ui__button--quiet', Boolean(pendingAction))
  heading.append(compare, control('结束对比', 'compare-close', '', Boolean(pendingAction)))
  panel.append(heading)

  const grid = element('div', 'history-ui__compare-grid')
  const pane = (version) => {
    const node = element('article', 'history-ui__compare-pane')
    node.append(element('h3', '', versionLabel(version)))
    if (version.current) node.append(currentBadge())
    node.append(element('p', '', version.summary))
    const time = element('time', '', version.timeLabel)
    if (version.datetime) time.dateTime = version.datetime
    node.append(time)
    return node
  }
  grid.append(pane(left))
  const divider = element('div', 'history-ui__compare-divider')
  divider.setAttribute('role', 'separator')
  divider.setAttribute('aria-label', '两个版本之间的分隔线')
  divider.setAttribute('aria-orientation', 'vertical')
  divider.append(element('span', '', '对比'))
  grid.append(divider)
  grid.append(pane(right))
  panel.append(grid)
  const leftHtml = typeof left.raw?.html === 'string' ? left.raw.html : null
  const rightHtml = typeof right.raw?.html === 'string' ? right.raw.html : null
  const contentRelation = leftHtml === null || rightHtml === null
    ? '一个或两个版本没有内嵌 HTML 内容，因此这里只能比较可用的版本信息。'
    : leftHtml === rightHtml
      ? '两个快照的 HTML 内容完全一致。'
      : `两个快照的 HTML 内容不同（${utf8Length(leftHtml)} 与 ${utf8Length(rightHtml)} 字节）；保存时已移除脚本和表单临时值。`
  const relation = element('p', 'history-ui__compare-content', contentRelation)
  relation.setAttribute('role', 'status')
  panel.append(relation)
  if (leftHtml !== null && rightHtml !== null && leftHtml !== rightHtml) {
    let firstDifference = 0
    const sharedLength = Math.min(leftHtml.length, rightHtml.length)
    while (firstDifference < sharedLength && leftHtml[firstDifference] === rightHtml[firstDifference]) firstDifference += 1
    const start = Math.max(0, firstDifference - 48)
    const leftEnd = Math.min(leftHtml.length, firstDifference + 112)
    const rightEnd = Math.min(rightHtml.length, firstDifference + 112)
    const diff = element('details', 'history-ui__compare-diff')
    diff.append(element('summary', '', `查看首处 HTML 差异附近（字符位置 ${firstDifference + 1}）`))
    const leftExcerpt = element('pre')
    leftExcerpt.textContent = `版本 ${left.number}：${start ? '…' : ''}${leftHtml.slice(start, leftEnd)}${leftEnd < leftHtml.length ? '…' : ''}`
    const rightExcerpt = element('pre')
    rightExcerpt.textContent = `版本 ${right.number}：${start ? '…' : ''}${rightHtml.slice(start, rightEnd)}${rightEnd < rightHtml.length ? '…' : ''}`
    diff.append(leftExcerpt, rightExcerpt)
    panel.append(diff)
  }
  return panel
}

function utf8Length(value) {
  return typeof TextEncoder === 'function' ? new TextEncoder().encode(value).byteLength : value.length
}

function defaultRestorePath(version) {
  const suffix = String(version.id).replace(/[^A-Za-z0-9._~-]+/g, '-').slice(0, 48) || String(version.number).replace(/[^A-Za-z0-9._~-]+/g, '-')
  return `restored-snapshot-${suffix}.html`
}

function createHeader(state, context, pendingAction, capabilities) {
  const header = element('header', 'history-ui__header')
  const heading = element('div', 'history-ui__heading')
  heading.append(element('h2', 'history-ui__title', '私有快照'))
  heading.append(element('p', 'history-ui__subtitle', '保存当前安全预览，不会改动原网页。'))
  const actions = element('div', 'history-ui__header-actions')
  if (state.status === 'loading' || state.status === 'error') actions.append(createStatus(state))
  const save = control(pendingAction === 'save' ? '保存中…' : '保存快照', 'save', 'history-ui__button--primary', !capabilities.canSave || Boolean(pendingAction) || state.status === 'loading')
  if (!capabilities.canSave) save.title = capabilities.saveReason || '当前没有经过核验的安全预览或私有存储。'
  actions.append(save)
  const canUndo = state.canUndo === null ? Boolean(callbackFrom(context, ['onUndo', 'undo'])) : state.canUndo
  const canRedo = state.canRedo === null ? Boolean(callbackFrom(context, ['onRedo', 'redo'])) : state.canRedo
  const undo = control('', 'undo', '', !canUndo || Boolean(pendingAction))
  undo.append(element('span', 'history-ui__undo-icon', '↶'), element('span', '', pendingAction === 'undo' ? '撤销中…' : '撤销'))
  undo.setAttribute('aria-label', '撤销')
  const redo = control('', 'redo', '', !canRedo || Boolean(pendingAction))
  redo.append(element('span', 'history-ui__redo-icon', '↷'), element('span', '', pendingAction === 'redo' ? '重做中…' : '重做'))
  redo.setAttribute('aria-label', '重做')
  if (callbackFrom(context, ['onUndo', 'undo'])) actions.append(undo)
  if (callbackFrom(context, ['onRedo', 'redo'])) actions.append(redo)
  if ((!capabilities.canSave || state.status === 'empty') && typeof context.navigate === 'function' && context.workspace && context.contextKey) {
    actions.append(control('去项目', 'open-project', capabilities.canSave ? '' : 'history-ui__button--primary', Boolean(pendingAction)))
  }
  header.append(heading, actions)
  return header
}

export function mount(root, context = {}) {
  if (!root || typeof root.appendChild !== 'function') throw new TypeError('history mount requires a DOM root')
  const initialContext = context && typeof context === 'object' ? context : {}
  const loader = callbackFrom(initialContext, ['getState', 'loadHistory', 'getHistory', 'getVersions'])
  let state = normalizeState(initialValue(initialContext, loader), Boolean(loader))
  let selectedId = state.versions[0]?.id || null
  let compareIds = []
  let comparing = false
  let confirmVersionId = null
  let restoreOutputPath = ''
  let pendingAction = ''
  let actionError = ''
  let liveMessage = ''
  let disposed = false
  let unsubscribe = null

  const container = element('section', 'history-ui')
  container.setAttribute('aria-label', '版本历史')
  const style = element('style')
  style.textContent = STYLE
  container.append(style)
  root.appendChild(container)

  const selectedVersion = () => versionFromId(state, selectedId)
  const selectedCompareVersions = () => compareIds.map((id) => versionFromId(state, id)).filter(Boolean).sort((left, right) => {
    const leftNumber = Number(left.number)
    const rightNumber = Number(right.number)
    if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber) && leftNumber !== rightNumber) return leftNumber - rightNumber
    const leftTime = dateFrom(left.createdAt)?.getTime() ?? Number.POSITIVE_INFINITY
    const rightTime = dateFrom(right.createdAt)?.getTime() ?? Number.POSITIVE_INFINITY
    return leftTime - rightTime
  })

  function render() {
    if (disposed) return
    const currentSelected = selectedVersion()
    if (!currentSelected) selectedId = state.versions[0]?.id || null
    compareIds = compareIds.filter((id) => versionFromId(state, id))
    const previousList = container.querySelector?.('.history-ui__version-list')
    const viewTop = previousList?.scrollTop
    if (compareIds.length !== 2) comparing = false
    const prevOpen = container.querySelector?.('.history-ui__snapshot-source')?.open
    const prevVersion = container.querySelector?.('.history-ui__detail-panel')?.dataset.versionId
    container.replaceChildren(style)
    const shell = element('div', 'history-ui__shell')
    const capabilities = initialContext.historyCapabilities && typeof initialContext.historyCapabilities === 'object'
      ? initialContext.historyCapabilities
      : { canSave: false, canRestoreAsCopy: false, saveReason: '当前不能创建私有快照。', restoreReason: '当前不能安全地创建网页副本。' }
    shell.append(createHeader(state, initialContext, pendingAction, capabilities))
    if (!capabilities.canSave) {
      const problem = createNotice('error', '暂不能保存快照', '请确认已打开项目中的网页，并允许使用私有存储。')
      if (capabilities.saveReason) {
        const info = element('details')
        info.append(element('summary', '', '查看原因'), element('p', '', capabilities.saveReason))
        problem.lastElementChild.append(info)
      }
      shell.append(problem)
    }
    if (actionError) shell.append(createNotice('error', '操作未完成', actionError))
    else if (liveMessage) shell.append(createNotice('success', liveMessage))
    if (state.status === 'loading') shell.append(createLoading())
    else if (state.status === 'error') shell.append(createError(state, Boolean(loader)))
    else if (state.status === 'empty' || !state.versions.length) shell.append(createEmpty())
    else {
      const workspace = element('div', 'history-ui__workspace')
      workspace.append(createVersionList(state, selectedId, compareIds, pendingAction))
      const detail = selectedVersion() || state.versions[0]
      if (confirmVersionId !== detail.id) restoreOutputPath = ''
      const panel = createDetail(detail, state, confirmVersionId, pendingAction, capabilities, restoreOutputPath)
      panel.dataset.versionId = detail.id
      const source = panel.querySelector?.('.history-ui__snapshot-source')
      if (source && prevVersion === detail.id && prevOpen) source.open = true
      workspace.append(panel)
      shell.append(workspace)
      const compared = selectedCompareVersions()
      if (comparing) shell.append(createComparePanel(compared[0], compared[1], pendingAction))
    }
    container.append(shell)
    const list = container.querySelector?.('.history-ui__version-list')
    if (list && viewTop) list.scrollTop = viewTop
  }

  function reveal(selector) {
    const node = container.querySelector?.(selector)
    if (!node) return
    if (node.tagName !== 'BUTTON' && node.tagName !== 'INPUT') node.tabIndex = -1
    node.focus?.({ preventScroll: true })
    node.scrollIntoView?.({ block: 'nearest' })
  }

  function updateFrom(value) {
    state = normalizeState(value)
    actionError = ''
    liveMessage = ''
    const current = selectedVersion()
    if (!current && state.versions.length) selectedId = state.versions[0].id
    render()
  }

  async function load() {
    if (!loader || disposed) return
    pendingAction = ''
    actionError = ''
    liveMessage = ''
    state = normalizeState({ status: 'loading', versions: state.versions }, true)
    render()
    try {
      const result = await loader()
      if (disposed) return
      state = normalizeState(result)
      if (!versionFromId(state, selectedId)) selectedId = state.versions[0]?.id || null
      actionError = ''
      render()
    } catch (error) {
      if (disposed) return
      state = { ...state, status: 'error', error: errorText(error) }
      render()
    }
  }

  async function invoke(action, names, args = [], successMessage = '') {
    if (pendingAction || disposed) return
    const callback = callbackFrom(initialContext, names)
    if (!callback) {
      actionError = `未提供“${ACTION_LABELS[action] || action}”回调。`
      liveMessage = ''
      render()
      return
    }
    pendingAction = action
    actionError = ''
    liveMessage = ''
    render()
    try {
      const result = await callback(...args)
      if (disposed) return
      if (result === false || result?.error || result?.accepted === false || result?.ok === false || ['error', 'failed'].includes(result?.status)) {
        throw new Error(result?.error || result?.message || '未收到成功确认。')
      }
      if (action === 'restore') {
        if (result?.status !== 'saved') throw new Error('未收到写入确认，请先在项目中核对。')
        confirmVersionId = null
        restoreOutputPath = ''
        liveMessage = result.path ? `副本已保存到：${text(result.path)}` : successMessage
      } else if (action === 'save') {
        const versions = versionsFrom(result)
        if (!versions.length && result?.status !== 'saved') throw new Error('未收到新的快照记录，请先核对历史列表。')
        if (versions.length) state = applyReturnedState(result, state)
        selectedId = state.versions[0]?.id || null
        liveMessage = successMessage
      } else {
        state = applyReturnedState(result, state)
        liveMessage = successMessage
      }
    } catch (error) {
      if (disposed) return
      actionError = `${ACTION_LABELS[action] || action}失败：${errorText(error)}`
    } finally {
      if (disposed) return
      pendingAction = ''
      render()
      reveal(action === 'compare' && !actionError ? '.history-ui__compare-panel' : '.history-ui__notice')
    }
  }

  function viewVersion(id, openSource = false) {
    if (pendingAction || disposed) return
    const version = versionFromId(state, id)
    if (!version) return
    selectedId = id
    confirmVersionId = null
    comparing = false
    actionError = ''
    liveMessage = ''
    render()
    const callback = callbackFrom(initialContext, ['onViewVersion', 'onView', 'viewVersion', 'view'])
    if (!callback) {
      const source = container.querySelector?.('.history-ui__snapshot-source')
      if (openSource && source) source.open = true
      reveal('.history-ui__detail-panel')
      return
    }
    pendingAction = `view:${id}`
    render()
    Promise.resolve().then(() => callback(version.raw)).then((result) => {
      if (disposed) return
      state = applyReturnedState(result, state)
      liveMessage = `${versionLabel(version)}已打开。`
    }).catch((error) => {
      if (!disposed) actionError = `${ACTION_LABELS.view}失败：${errorText(error)}`
    }).finally(() => {
      if (disposed) return
      pendingAction = ''
      render()
      const source = container.querySelector?.('.history-ui__snapshot-source')
      if (openSource && source) source.open = true
      reveal(actionError ? '.history-ui__notice' : '.history-ui__detail-panel')
    })
  }

  function toggleCompare(id) {
    if (pendingAction || disposed) return
    if (!versionFromId(state, id)) return
    confirmVersionId = null
    const index = compareIds.indexOf(id)
    if (index >= 0) compareIds = compareIds.filter((value) => value !== id)
    else if (compareIds.length < 2) compareIds = [...compareIds, id]
    actionError = ''
    liveMessage = ''
    render()
  }

  function requestRestore(id) {
    if (pendingAction || disposed) return
    const version = versionFromId(state, id)
    if (!version || version.current || !initialContext.historyCapabilities?.canRestoreAsCopy || selectedId !== id) return
    comparing = false
    confirmVersionId = confirmVersionId === id ? null : id
    restoreOutputPath = confirmVersionId ? defaultRestorePath(version) : ''
    actionError = ''
    liveMessage = ''
    render()
    reveal('.history-ui__confirm')
  }

  function confirmRestore(id) {
    const version = versionFromId(state, id)
    if (!version || version.current || confirmVersionId !== id || selectedId !== id || !initialContext.historyCapabilities?.canRestoreAsCopy) return
    const outputPath = restoreOutputPath.trim()
    if (!/\.html$/iu.test(outputPath) || /(^|\/)\.{1,2}(\/|$)|^\/|\\/u.test(outputPath)) {
      actionError = '请输入项目内的相对位置，并以 .html 结尾。'
      render()
      container.querySelector?.('.history-ui__restore-input')?.setAttribute('aria-invalid', 'true')
      reveal('.history-ui__restore-input')
      return
    }
    void invoke('restore', ['onRestoreAsCopy', 'restoreAsCopy', 'onRestoreVersionAsCopy', 'restoreVersionAsCopy'], [{ version: version.raw, versionId: version.id, outputPath }], `${versionLabel(version)}已恢复为新 HTML 文件。`)
  }

  function runCompare() {
    const versions = selectedCompareVersions()
    if (versions.length !== 2) return
    comparing = true
    confirmVersionId = null
    const callback = callbackFrom(initialContext, ['onCompareVersions', 'onCompare', 'compareVersions', 'compare'])
    if (!callback) {
      actionError = ''
      liveMessage = ''
      render()
      reveal('.history-ui__compare-panel')
      return
    }
    void invoke('compare', ['onCompareVersions', 'onCompare', 'compareVersions', 'compare'], [versions[0].raw, versions[1].raw], '对比请求已发送。')
  }

  function handleClick(event) {
    const target = event.target
    if (!target || typeof target.closest !== 'function') return
    const controlNode = target.closest('[data-action]')
    if (!controlNode || !container.contains(controlNode) || controlNode.disabled || pendingAction) return
    const action = controlNode.dataset.action
    const id = controlNode.dataset.versionId
    if (action === 'view' && id) viewVersion(id, !controlNode.className.includes('history-ui__version-main'))
    else if (action === 'open-project') initialContext.navigate?.('project')
    else if (action === 'save') void invoke('save', ['onSaveVersion', 'saveVersion', 'onSaveSnapshot', 'saveSnapshot'], [], '当前可信预览已保存为私有安全快照。')
    else if (action === 'compare-select' && id) toggleCompare(id)
    else if (action === 'compare') runCompare()
    else if (action === 'compare-run') runCompare()
    else if (action === 'restore' && id) requestRestore(id)
    else if (action === 'confirm-restore' && id) confirmRestore(id)
    else if (action === 'cancel-restore' || action === 'compare-close') closeStep()
    else if (action === 'undo') void invoke('undo', ['onUndo', 'undo'], [], '撤销请求已发送。')
    else if (action === 'redo') void invoke('redo', ['onRedo', 'redo'], [], '重做请求已发送。')
    else if (action === 'retry') void load()
  }

  function closeStep() {
    if (disposed || pendingAction || (!confirmVersionId && !compareIds.length)) return false
    const restoring = Boolean(confirmVersionId)
    if (restoring) {
      confirmVersionId = null
      restoreOutputPath = ''
    } else {
      comparing = false
      compareIds = []
    }
    actionError = ''
    liveMessage = ''
    render()
    reveal(restoring ? '[data-action="restore"]' : '.history-ui__version-main')
    return true
  }

  function handleKey(event) {
    if (event.key === 'Escape' && !event.isComposing && closeStep()) event.preventDefault()
  }

  function handleInput(event) {
    const target = event.target
    if (!target || target.dataset?.action !== 'restore-path' || !container.contains(target)) return
    restoreOutputPath = String(target.value || '').slice(0, 4096)
    target.removeAttribute?.('aria-invalid')
  }

  const unregisterBack = initialContext.registerSystemBackHandler?.(closeStep)
  container.addEventListener('keydown', handleKey)
  container.addEventListener('click', handleClick)
  container.addEventListener('input', handleInput)
  render()

  const subscribe = callbackFrom(initialContext, ['subscribe'])
  if (subscribe) {
    try {
      const maybeUnsubscribe = subscribe((next) => {
        if (disposed || !stateLike(next)) return
        updateFrom(next)
      })
      if (typeof maybeUnsubscribe === 'function') unsubscribe = maybeUnsubscribe
    } catch (error) {
      actionError = `订阅版本历史失败：${errorText(error)}`
      render()
    }
  }
  if (loader) void load()

  return () => {
    if (disposed) return
    disposed = true
    if (unsubscribe) {
      try { unsubscribe() } catch {}
    }
    unregisterBack?.()
    container.removeEventListener('keydown', handleKey)
    container.removeEventListener('click', handleClick)
    container.removeEventListener('input', handleInput)
    if (container.parentNode) container.parentNode.removeChild(container)
  }
}

export default mount
