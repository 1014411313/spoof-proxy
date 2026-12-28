import { FILE_TREE_LIMIT, fileTreeError } from '../../ui/file-tree-errors.mjs'

const CSS = `
.project-ui,
.project-ui * { box-sizing: border-box; }
.project-ui {
  --pu-bg: var(--bg, #f4f7fb);
  --pu-surface: var(--surface, #fff);
  --pu-surface-raised: var(--bg-raised, #f8fafc);
  --pu-surface-strong: var(--surface-strong, #eef2f7);
  --pu-surface-muted: var(--surface-muted, #f4f6f8);
  --pu-ink: var(--text, #19283d);
  --pu-muted: var(--text-muted, #53657b);
  --pu-soft: var(--text-subtle, #6a7a8d);
  --pu-line: var(--line, #d9e1ea);
  --pu-line-strong: var(--line-strong, #cbd5e1);
  --pu-primary: var(--accent, #315d9a);
  --pu-primary-strong: var(--accent-strong, #244c80);
  --pu-primary-soft: var(--accent-soft, #edf3fb);
  --pu-on-primary: var(--on-accent, #fff);
  --pu-danger: var(--danger, #9c3442);
  --pu-danger-soft: var(--danger-soft, #fff2f2);
  --pu-success: var(--success, #205d49);
  --pu-success-soft: var(--success-soft, #f0faf5);
  --pu-warning: var(--warning, #725114);
  --pu-warning-soft: var(--warning-soft, #fff9eb);
  --pu-focus: var(--focus, #315d9a);
  --pu-modal-shadow: 0 18px 55px rgb(0 0 0 / 28%);
  width: 100%;
  min-width: 0;
  color: var(--pu-ink);
  background: var(--pu-bg);
  font: var(--ds-body, 13px)/1.45 var(--font, ui-sans-serif, system-ui, sans-serif);
  overflow-wrap: anywhere;
}
.project-ui [hidden] { display: none !important; }
.project-ui button, .project-ui input { font: inherit; }
html[data-theme="dark"] .project-ui { color-scheme: dark; }
.project-ui button { min-width: 44px; min-height: 44px; color: inherit; cursor: pointer; }
.project-ui button:disabled { cursor: not-allowed; opacity: .56; }
.project-ui button:focus-visible, .project-ui input:focus-visible { outline: 3px solid var(--pu-focus); outline-offset: 2px; }
.project-ui__shell { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--ds-gap, 8px); width: min(1000px, 100%); min-width: 0; margin: auto; padding: var(--ds-pad, 12px); }
.project-ui__workspace { display: flex; align-items: baseline; min-width: 0; gap: 8px; color: var(--pu-muted); font-size: var(--ds-caption, 12px); }
.project-ui__workspace-label { flex: none; max-width: 40%; color: var(--pu-ink); font-weight: 650; }
.project-ui__notice { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; padding: 8px 10px; border-radius: 8px; color: var(--pu-muted); background: var(--pu-surface); font-size: 12px; }
.project-ui__notice:empty, .project-ui__aside:empty { display: none; }
.project-ui__notice[data-kind="success"] { background: var(--pu-success-soft); color: var(--pu-success); }
.project-ui__notice[data-kind="error"] { background: var(--pu-danger-soft); color: var(--pu-danger); }
.project-ui__notice[data-kind="warning"] { background: var(--pu-warning-soft); color: var(--pu-warning); }
.project-ui__layout { display: grid; grid-template-columns: minmax(0, 1.18fr) minmax(260px, .82fr); align-items: start; gap: 10px; min-width: 0; }
.project-ui__layout--single { grid-template-columns: minmax(0, 1fr); }
.project-ui__main, .project-ui__aside { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--ds-gap, 8px); min-width: 0; }
.project-ui__card { min-width: 0; padding: var(--ds-pad, 12px); border: 1px solid var(--pu-line); border-radius: var(--ds-corner, 10px); background: var(--pu-surface); }
.project-ui__card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; margin-bottom: 8px; }
.project-ui__card-copy { min-width: 0; }
.project-ui__card-title { margin: 0; font-size: 14px; line-height: 1.3; font-weight: 750; }
.project-ui__card-description { margin: 3px 0 0; color: var(--pu-muted); font-size: 11px; }
.project-ui__count { flex: none; color: var(--pu-muted); font-size: 12px; white-space: nowrap; }
.project-ui__input::placeholder { color: var(--pu-soft); }
.project-ui__view-switch { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; min-width: 0; padding: 3px; border: 1px solid var(--pu-line); border-radius: var(--ds-corner, 10px); background: var(--pu-surface-muted); }
.project-ui .project-ui__view-switch button.project-ui__button { border-color: transparent; padding: 6px 3px; background: transparent; color: var(--pu-muted); }
.project-ui .project-ui__view-switch button[aria-pressed="true"] { background: var(--pu-primary-soft); color: var(--pu-primary); border-color: var(--pu-primary); }
.project-ui .project-ui__card-head button.project-ui__button { padding-inline: 6px; background: transparent; color: var(--pu-primary); border-color: transparent; font-size: 12px; }
.project-ui .project-ui__card-head button[aria-pressed="true"] { background: var(--pu-primary-soft); border-color: var(--pu-primary); }
.project-ui__tree-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
.project-ui__create-body { min-width: 0; }
.project-ui__create-body[hidden] { display: none !important; }
.project-ui__recent-opened { display: grid; min-width: 0; }
.project-ui__recent-opened-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; padding: 5px 0; border-top: 1px solid var(--pu-line); }
.project-ui__recent-opened-copy { min-width: 0; }
.project-ui__recent-opened-path { display: block; min-width: 0; flex: 1 1 auto; color: var(--pu-ink); font-size: 13px; font-weight: 650; overflow-wrap: anywhere; }
.project-ui__recent-opened-date { display: block; margin-top: 3px; color: var(--pu-soft); font-size: 10px; }
.project-ui__list { display: grid; gap: 8px; min-width: 0; }
.project-ui__item { min-width: 0; padding: 9px; border: 1px solid var(--pu-line); border-radius: 10px; background: var(--pu-surface-strong); }
.project-ui__item-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 9px; min-width: 0; }
.project-ui__item-copy { min-width: 0; flex: 1 1 auto; }
.project-ui__item-title-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; }
.project-ui__item-title { min-width: 0; margin: 0; color: var(--pu-ink); font-size: 13px; line-height: 1.35; font-weight: 720; overflow-wrap: anywhere; }
.project-ui__kind { display: inline-flex; flex: 0 0 auto; align-items: center; min-height: 19px; padding: 2px 6px; border-radius: 999px; background: var(--pu-primary-soft); color: var(--pu-primary); font-size: 10px; font-weight: 700; }
.project-ui__item-path { min-width: 0; margin: 4px 0 0; color: var(--pu-muted); font-size: 10px; overflow-wrap: anywhere; }
.project-ui__item-meta { display: flex; flex-wrap: wrap; gap: 3px 10px; margin-top: 6px; color: var(--pu-soft); font-size: 10px; }
.project-ui__item-actions { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; margin-top: 9px; }
.project-ui button.project-ui__button { display: inline-flex; flex: none; align-items: center; justify-content: center; gap: 5px; max-width: 100%; padding: 8px 11px; border: 1px solid var(--pu-line); border-radius: 8px; background: var(--pu-surface); color: var(--pu-ink); font-size: var(--ds-body, 13px); font-weight: 650; text-align: center; white-space: normal; touch-action: manipulation; }
.project-ui button.project-ui__button:hover:not(:disabled) { border-color: var(--pu-primary); }
.project-ui button:active:not(:disabled) { opacity: .78; }
.project-ui button.project-ui__button--primary { border-color: var(--pu-primary); background: var(--pu-primary); color: #fff; color: var(--pu-on-primary); }
.project-ui button.project-ui__button--primary:hover:not(:disabled) { border-color: var(--pu-primary-strong); background: var(--pu-primary-strong); color: var(--pu-on-primary); }
.project-ui button.project-ui__button--danger { color: var(--pu-danger); }
.project-ui button.project-ui__button--danger:hover:not(:disabled) { border-color: var(--pu-danger); background: var(--pu-danger-soft); color: var(--pu-danger); }
.project-ui__input { width: 100%; min-width: 0; height: 44px; padding: 0 10px; border: 1px solid var(--pu-line-strong); border-radius: 8px; background: var(--pu-surface-muted); color: var(--pu-ink); font-size: 13px; }
.project-ui__field { display: grid; gap: 5px; min-width: 0; }
.project-ui__field-label { color: var(--pu-ink); font-size: 12px; font-weight: 700; }
.project-ui__field-error { margin: 2px 0 0; color: var(--pu-danger); font-size: 11px; }
.project-ui__helper { margin: 4px 0 0; color: var(--pu-muted); font-size: 11px; }
.project-ui__state { display: grid; justify-items: center; align-content: center; gap: 5px; min-height: 72px; padding: 10px; border: 1px dashed var(--pu-line); border-radius: 10px; background: var(--pu-surface-muted); text-align: center; }
.project-ui__state-title { margin: 0; font-size: 12px; font-weight: 730; }
.project-ui__state-copy { max-width: 48ch; margin: 0; color: var(--pu-muted); font-size: 11px; }
.project-ui__state--error { border-color: color-mix(in srgb, var(--pu-danger) 45%, var(--pu-line)); background: var(--pu-danger-soft); color: var(--pu-danger); }
.project-ui__skeleton { min-height: 64px; border: 1px solid var(--pu-line); border-radius: 10px; background: linear-gradient(90deg, var(--pu-surface-muted) 25%, var(--pu-surface) 42%, var(--pu-surface-muted) 62%); background-size: 220% 100%; }
.project-ui__open-form { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 8px; min-width: 0; }
.project-ui__open-form .project-ui__input { padding-inline: 8px; }
.project-ui__input[aria-invalid="true"] { border-color: var(--pu-danger); }
.project-ui__card > .project-ui__helper { font-size: 12px; margin: 8px 0 0; }
.project-ui__create-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: end; gap: 8px; min-width: 0; }
.project-ui__create-actions { grid-column: 1 / -1; display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
.project-ui__create-actions .project-ui__button--primary { flex: 1 1 auto; }
.project-ui__create-body .project-ui__helper { margin-top: 8px; }
.project-ui__screens { display: grid; gap: 7px; min-width: 0; }
.project-ui__screen { display: flex; align-items: flex-start; gap: 8px; min-width: 0; min-height: 48px; padding: 8px; border: 1px solid var(--pu-line); border-radius: 9px; background: var(--pu-surface-strong); text-align: left; touch-action: manipulation; }
.project-ui__screen[aria-pressed="true"] { border-color: var(--pu-primary); background: var(--pu-primary-soft); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--pu-primary) 18%, transparent); }
.project-ui__screen-marker { display: grid; flex: 0 0 auto; place-items: center; width: 24px; height: 24px; border-radius: 7px; background: var(--pu-surface-muted); color: var(--pu-primary); font-size: 10px; font-weight: 750; }
.project-ui__screen-copy { min-width: 0; flex: 1 1 auto; }
.project-ui__screen-name { display: block; color: var(--pu-ink); font-size: 12px; font-weight: 700; }
.project-ui__screen-detail { display: block; margin-top: 2px; color: var(--pu-muted); font-size: 11px; }
.project-ui__tree { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; }
.project-ui__tree-row { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 3px 0; border-top: 1px solid var(--pu-line); }
.project-ui__tree-row:hover { background: var(--pu-surface-muted); }
.project-ui button.project-ui__tree-toggle { flex: none; padding: 4px 7px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--pu-primary); font-size: 12px; font-weight: 650; touch-action: manipulation; }
.project-ui button.project-ui__tree-toggle:not([aria-expanded]) { background: var(--pu-primary-soft); }
.project-ui button.project-ui__tree-toggle:hover:not(:disabled) { border-color: var(--pu-primary); }
.project-ui__tree-copy { order: -1; min-width: 0; flex: 1 1 auto; }
.project-ui__tree-name { display: block; color: var(--pu-ink); font-size: 12px; font-weight: 650; overflow-wrap: anywhere; }
.project-ui__tree-kind { display: block; margin-top: 1px; color: var(--pu-soft); font-size: 11px; }
.project-ui__tree-child { min-width: 0; margin-left: 0; padding-left: 0; border-left: 0; }
.project-ui__tree-error { margin: 3px 0; color: var(--pu-danger); font-size: 11px; }
.project-ui__modal-backdrop { position: fixed; z-index: 10000; inset: 0; display: grid; place-items: center; padding: max(16px, env(safe-area-inset-top, 0px)) max(16px, env(safe-area-inset-right, 0px)) max(16px, env(safe-area-inset-bottom, 0px)) max(16px, env(safe-area-inset-left, 0px)); background: rgb(0 0 0 / 54%); }
.project-ui__modal { width: min(440px, calc(100vw - 32px)); max-height: calc(100vh - 32px); max-height: calc(100dvh - 32px); min-width: 0; overflow: auto; padding: 18px; border: 1px solid var(--pu-line); border-radius: var(--ds-corner, 10px); background: var(--pu-surface); color: var(--pu-ink); box-shadow: var(--pu-modal-shadow); }
.project-ui__modal-title { margin: 0; font-size: var(--ds-title, 16px); line-height: 1.3; }
.project-ui__modal-copy { margin: 6px 0 10px; color: var(--pu-muted); font-size: 12px; }
.project-ui__modal-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 7px; margin-top: 12px; }
.project-ui__live { position: absolute; width: 1px; height: 1px; padding: 0; margin: 0; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
@media (max-width: 760px) {
  .project-ui__layout { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 520px) {
  .project-ui__create-form { grid-template-columns: minmax(0, 1fr); }
  .project-ui__modal-backdrop { padding: max(10px, env(safe-area-inset-top, 0px)) max(10px, env(safe-area-inset-right, 0px)) max(10px, env(safe-area-inset-bottom, 0px)) max(10px, env(safe-area-inset-left, 0px)); }
  .project-ui__modal { width: min(440px, calc(100vw - 20px)); max-height: calc(100vh - 20px); max-height: calc(100dvh - 20px); padding: 15px; }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .project-ui *, .project-ui *::before, .project-ui *::after { scroll-behavior: auto !important; transition-duration: 0.01ms !important; }
}
`

let instanceSequence = 0

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function text(value, fallback = '') {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return fallback
}

function firstText(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return ''
}

function arrayFrom(value) {
  return Array.isArray(value) ? value : []
}

function safeError(value, fallback) {
  if (value instanceof Error && value.message) return value.message
  if (typeof value === 'string' && value) return value
  if (isRecord(value) && typeof value.message === 'string' && value.message) return value.message
  return fallback
}

function element(doc, tag, className = '', label) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (label !== undefined) node.textContent = label
  return node
}

function append(parent, ...children) {
  for (const child of children) if (child) parent.append(child)
  return parent
}

function button(doc, label, className = 'project-ui__button', disabled = false) {
  const node = element(doc, 'button', className, label)
  node.type = 'button'
  node.disabled = disabled
  return node
}

function normalizeItem(raw, kind, index) {
  if (!isRecord(raw)) return null
  const name = firstText(raw.name, raw.title, raw.label) || (kind === 'project' ? '未命名项目' : '未命名设计')
  const id = firstText(raw.id, raw.key)
  const path = firstText(raw.path, raw.directory, raw.file)
  const updatedAt = firstText(raw.updatedAt, raw.modifiedAt, raw.mtime, raw.lastOpenedAt)
  const screenCount = Number.isFinite(raw.screenCount) ? raw.screenCount : Array.isArray(raw.screens) ? raw.screens.length : null
  return {
    kind,
    id,
    key: id || `${kind}-${index}`,
    name,
    path,
    updatedAt,
    screenCount,
    description: firstText(raw.description, raw.summary),
    raw,
  }
}

function normalizeItems(value, kind) {
  const source = Array.isArray(value) ? value : isRecord(value)
    ? arrayFrom(value.items ?? value[kind === 'project' ? 'projects' : 'designs'] ?? value.recent)
    : []
  return source.map((item, index) => normalizeItem(item, kind, index)).filter(Boolean)
}

function normalizeScreen(raw, index) {
  if (!isRecord(raw)) return null
  const id = firstText(raw.id, raw.key)
  return {
    id,
    key: id || `screen-${index}`,
    name: firstText(raw.name, raw.title, raw.label) || `屏幕 ${index + 1}`,
    detail: firstText(raw.detail, raw.size, raw.path, raw.route),
    raw,
  }
}

function normalizeScreens(value) {
  const source = Array.isArray(value) ? value : isRecord(value) ? arrayFrom(value.screens ?? value.items) : []
  return source.map(normalizeScreen).filter(Boolean)
}

function isHtmlPath(value) {
  if (typeof value !== 'string') return false
  const normalized = value.toLowerCase()
  return normalized.endsWith('.html') || normalized.endsWith('.htm')
}

function normalizeRecentOpened(value) {
  const seen = new Set()
  return arrayFrom(value).flatMap((item) => {
    if (!isRecord(item) || typeof item.path !== 'string') return []
    const path = item.path.trim()
    if (!path || path.startsWith('/') || path.includes(String.fromCharCode(92)) || Array.from(path).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) || !['.html', '.htm'].some((extension) => path.toLowerCase().endsWith(extension))) return []
    const segments = path.split('/')
    if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return []
    if (seen.has(path)) return []
    seen.add(path)
    return [{ path, openedAt: Number.isFinite(item.openedAt) ? item.openedAt : 0 }]
  }).slice(0, 12)
}

function stateForCollection(context, kind, callbackPresent) {
  const direct = kind === 'project'
    ? context.projects ?? context.recentProjects
    : context.designs ?? context.recentDesigns
  const items = normalizeItems(direct, kind)
  const status = text(isRecord(direct) ? direct.status : '', text(kind === 'project' ? context.projectsStatus : context.designsStatus, text(context.status)))
  const error = isRecord(direct) ? direct.error : kind === 'project' ? context.projectsError : context.designsError
  if (callbackPresent) return { status: 'loading', items }
  if (status === 'error' || error) return { status: 'error', items, error: error || context.error }
  if (status === 'loading' || status === 'refreshing') return { status: 'loading', items }
  return { status: 'success', items }
}

function callbackFor(context, names) {
  for (const name of names) if (typeof context[name] === 'function') return context[name].bind(context)
  return null
}

function resultError(result) {
  if (!isRecord(result)) return ''
  if (result.ok === false || result.success === false || result.status === 'error') {
    return safeError(result.error ?? result.message, '操作未成功')
  }
  return ''
}

function collectionResult(result, kind) {
  const error = resultError(result)
  if (error) throw new Error(error)
  if (Array.isArray(result)) return result
  if (isRecord(result)) {
    const candidate = result[kind === 'project' ? 'projects' : kind === 'design' ? 'designs' : 'screens'] ?? result.items ?? result.recent
    if (Array.isArray(candidate)) return candidate
  }
  return []
}

function treeResult(result) {
  if (result?.truncated === true) throw fileTreeError('FS_LIST_TOO_LARGE')
  if (result?.ok === false || result?.success === false || result?.status === 'error' || result?.denied === true || result?.error != null) {
    throw fileTreeError(result.code ?? result.error?.code)
  }
  const entries = Array.isArray(result) ? result : result?.entries ?? result?.files ?? result?.items
  if (!Array.isArray(entries)) throw fileTreeError('FS_LIST_INVALID')
  if (entries.length > FILE_TREE_LIMIT) throw fileTreeError('FS_LIST_TOO_LARGE')
  return entries
}

function isDirectory(entry) {
  return entry?.isDirectory === true || entry?.isDir === true || entry?.kind === 'directory' || entry?.kind === 'dir' || entry?.type === 'directory'
}

function treeEntry(raw, index) {
  if (!isRecord(raw)) return null
  const name = firstText(raw.name, raw.label, raw.title)
  if (!name) return null
  const explicitPath = typeof raw.path === 'string' ? raw.path : typeof raw.targetPath === 'string' ? raw.targetPath : undefined
  return {
    name,
    directory: isDirectory(raw),
    path: explicitPath,
    key: firstText(raw.id, raw.key) || `${index}:${name}`,
    raw,
  }
}

function formattedDate(value) {
  if (!value) return ''
  const numeric = Number(value)
  if (Number.isFinite(numeric) && numeric > 0) {
    const date = new Date(numeric)
    if (!Number.isNaN(date.getTime())) return date.toLocaleDateString('zh-Hans', { year: 'numeric', month: 'short', day: 'numeric' })
  }
  return value
}

function itemPayload(item) {
  return {
    kind: item.kind,
    id: item.id,
    name: item.name,
    path: item.path,
    item: item.raw,
  }
}

function safeProjectDirectory(value) {
  if (typeof value !== 'string') return false
  const directory = value.trim()
  const backslash = String.fromCharCode(92)
  const nullCharacter = String.fromCharCode(0)
  if (!directory || directory.includes(nullCharacter) || directory.includes(backslash) || directory.startsWith('/') || directory.includes(':')) return false
  return directory.split('/').every((segment) => {
    if (!segment || segment === '.' || segment === '..') return false
    try {
      let decoded = segment
      for (let depth = 0; depth < 8; depth += 1) {
        const next = decodeURIComponent(decoded)
        if (next === decoded) break
        decoded = next
        if (depth === 7) return false
      }
      return decoded !== '.' && decoded !== '..' && !decoded.includes('/') && !decoded.includes(backslash) && !decoded.includes(nullCharacter) && !decoded.includes(':') && !/[\u0001-\u001f\u007f]/.test(decoded)
    } catch {
      return false
    }
  })
}

export function mount(root, context = {}) {
  const host = typeof root === 'string' ? globalThis.document?.querySelector(root) : root
  const doc = host?.ownerDocument || globalThis.document
  if (!host || !doc || typeof host.append !== 'function' || !isRecord(context)) {
    throw new TypeError('项目面板需要页面容器和可用的工作区信息')
  }

  const workspace = typeof context.workspace === 'string' ? context.workspace : ''
  const contextKey = typeof context.contextKey === 'string' ? context.contextKey : ''
  const scopeValid = Boolean(workspace.trim() && contextKey.trim())
  const scope = Object.freeze({ workspace, contextKey })
  const instanceId = ++instanceSequence
  const disabled = context.disabled === true || context.actionsDisabled === true || !scopeValid
  const listProjects = callbackFor(context, ['onListProjects', 'listProjects', 'loadProjects', 'getRecentProjects'])
  const listDesigns = callbackFor(context, ['onListDesigns', 'listDesigns', 'loadDesigns', 'getRecentDesigns'])
  const browseFiles = callbackFor(context, ['onBrowseFiles', 'browseFiles', 'listFiles'])
  let includeSiblings = false
  const openFile = callbackFor(context, ['onOpenPath', 'openPath', 'onOpenHtml', 'openHtml'])
  const openPath = openFile && (input => openFile(includeSiblings ? { ...input, includeSiblings: true } : input))
  const openProject = callbackFor(context, ['onOpenProject', 'openProject'])
  const createProjectCallback = callbackFor(context, ['onCreateProject'])
  const enterDesign = callbackFor(context, ['onEnterDesign', 'enterDesign']) || (typeof context.navigate === 'function' ? context.navigate.bind(context) : null)
  const openDesign = callbackFor(context, ['onOpenDesign', 'openDesign'])
  const selectScreenCallback = callbackFor(context, ['onSelectScreen', 'selectScreen'])
  let projectState = stateForCollection(context, 'project', Boolean(listProjects))
  let designState = stateForCollection(context, 'design', Boolean(listDesigns))
  const directScreens = context.screens ?? context.recentScreens
  let screens = normalizeScreens(directScreens)
  const listScreens = callbackFor(context, ['onListScreens', 'listScreens', 'loadScreens', 'getScreens'])
  const directScreenStatus = text(isRecord(directScreens) ? directScreens.status : context.screensStatus)
  let screenState = {
    status: context.screensError || (isRecord(directScreens) && directScreens.error) || directScreenStatus === 'error' ? 'error' : listScreens ? 'loading' : directScreenStatus === 'loading' ? 'loading' : 'success',
    error: context.screensError ?? (isRecord(directScreens) ? directScreens.error : context.error),
  }
  let selectedScreenKey = screens[0]?.key || ''
  let projectView = context.projectView === 'recent' ? 'recent' : 'browse'
  const recentOpenedItems = normalizeRecentOpened(context.recentOpened)
  let createExpanded = false
  const chat = context.aicode?.chat
  const hasSession = typeof context.sessionId === 'string' && Boolean(context.sessionId.trim())
  const canNavigate = typeof context.navigate === 'function'
  const canDesign = canNavigate && typeof context.aicode?.context === 'function' && typeof chat?.sendMessage === 'function' && (hasSession || typeof chat.createSession === 'function')
  const canViewProgress = canNavigate && hasSession && typeof context.aicode?.context === 'function'
    && (typeof chat?.getRunState === 'function' || typeof context.aicode?.events?.on === 'function')
  let pathValue = ''
  let pathError = ''
  let projectNameValue = ''
  let projectDirectoryValue = ''
  let projectNameError = ''
  let projectDirectoryError = ''
  let notice = scopeValid ? { message: '', kind: '' } : { message: '当前工作区信息不完整，暂时无法安全执行项目操作。请返回工作区首页后重试。', kind: 'error' }
  let modal = null
  let busy = ''
  let disposed = false
  let listRequest = 0
  let treeRequestSequence = 0
  const treeRequests = new Map()
  let treeStates = new Map()
  let expanded = new Set()
  let focusAfterRender = ''

  const style = doc.createElement('style')
  style.dataset.projectUi = 'true'
  style.textContent = CSS
  const app = element(doc, 'section', 'project-ui')
  app.setAttribute('aria-label', '最近项目与设计')
  host.append(style, app)

  const payload = (data = {}) => ({ ...data, workspace: scope.workspace, contextKey: scope.contextKey, context: scope })
  const actionDisabled = (callback) => disabled || busy !== '' || !callback

  const navigateButton = (label, route, primary = false) => {
    const link = button(doc, label, `project-ui__button${primary ? ' project-ui__button--primary' : ''}`, disabled || busy !== '')
    link.dataset.focusKey = `go-${route}`
    link.addEventListener('click', async () => {
      if (disposed || busy || disabled) return
      try { await context.navigate(route) } catch (error) {
        if (disposed) return
        notice = { message: safeError(error, '无法打开页面，请重试。'), kind: 'error' }
        render()
      }
    })
    return link
  }

  const itemOpenCallback = (item) => {
    const callback = item.kind === 'project' ? openProject : openDesign
    return callback || (item.path ? openPath : null)
  }

  const mutationCallback = (action, item) => {
    const prefix = item.kind === 'project' ? 'Project' : 'Design'
    const named = callbackFor(context, [`on${action}${prefix}`, `${action[0].toLowerCase()}${action.slice(1)}${prefix}`])
    if (named) return named
    const generic = {
      Rename: ['onRename', 'renameItem', 'rename'],
      Copy: ['onCopy', 'copyItem', 'copy'],
      Archive: ['onArchive', 'archiveItem', 'archive'],
    }[action]
    return callbackFor(context, generic || [])
  }

  const requestData = (descriptor) => ({
    path: typeof descriptor.path === 'string' ? descriptor.path : '',
    parentPath: typeof descriptor.parentPath === 'string' ? descriptor.parentPath : '',
    entryName: typeof descriptor.entryName === 'string' ? descriptor.entryName : '',
    segments: Array.isArray(descriptor.segments) ? [...descriptor.segments] : [],
    entry: descriptor.entry?.raw ?? null,
  })

  const loadCollections = async ({ silent = false } = {}) => {
    if (!scopeValid || disposed) return
    const request = ++listRequest
    if (listProjects) projectState = { ...projectState, status: 'loading', error: null }
    if (listDesigns) designState = { ...designState, status: 'loading', error: null }
    if (listScreens) screenState = { status: 'loading', error: null }
    if (!silent) notice = { message: '', kind: '' }
    render()
    const jobs = []
    if (listProjects) {
      jobs.push((async () => {
        try {
          const result = await listProjects(payload({ limit: 12, recent: true }))
          if (disposed || request !== listRequest) return
          projectState = { status: 'success', items: normalizeItems(collectionResult(result, 'project'), 'project') }
        } catch (error) {
          if (!disposed && request === listRequest) projectState = { status: 'error', items: projectState.items, error }
        }
      })())
    }
    if (listDesigns) {
      jobs.push((async () => {
        try {
          const result = await listDesigns(payload({ limit: 12, recent: true }))
          if (disposed || request !== listRequest) return
          designState = { status: 'success', items: normalizeItems(collectionResult(result, 'design'), 'design') }
        } catch (error) {
          if (!disposed && request === listRequest) designState = { status: 'error', items: designState.items, error }
        }
      })())
    }
    if (listScreens) {
      jobs.push((async () => {
        try {
          const result = await listScreens(payload({ limit: 24, recent: true }))
          if (disposed || request !== listRequest) return
          const error = resultError(result)
          if (error) throw new Error(error)
          screens = normalizeScreens(collectionResult(result, 'screens'))
          screenState = { status: 'success', error: null }
        } catch (error) {
          if (!disposed && request === listRequest) screenState = { status: 'error', error }
        }
      })())
    }
    await Promise.all(jobs)
    if (disposed || request !== listRequest) return
    if (!selectedScreenKey && screens.length) selectedScreenKey = screens[0].key
    render()
  }

  const browseTarget = async (nodeKey, descriptor) => {
    if (!browseFiles || disabled || disposed) return
    if (nodeKey === 'root') {
      treeStates = new Map()
      treeRequests.clear()
      expanded.clear()
    }
    const request = ++treeRequestSequence
    treeRequests.set(nodeKey, request)
    const prior = treeStates.get(nodeKey)
    treeStates.set(nodeKey, { status: 'loading', entries: prior?.entries || [], error: null, descriptor })
    render()
    try {
      const result = await browseFiles(payload(requestData(descriptor)))
      if (disposed || request !== treeRequests.get(nodeKey)) return
      const entries = treeResult(result).map(treeEntry).filter(Boolean)
      treeStates.set(nodeKey, { status: 'success', entries, error: null, descriptor })
    } catch (error) {
      if (disposed || request !== treeRequests.get(nodeKey)) return
      treeStates.set(nodeKey, { status: 'error', entries: [], error: fileTreeError(error?.code).message, descriptor })
    }
    render()
  }

  const openTypedPath = async () => {
    if (disabled || busy) return
    const path = pathValue.trim()
    if (!path || !isHtmlPath(path)) {
      if (browseFiles) {
        pathError = ''
        projectView = 'browse'
        await browseTarget('root', { path, segments: [] })
      } else {
        pathError = path ? '当前无法浏览目录，请稍后重试。' : '请输入 HTML 文件路径。'
        notice = { message: pathError, kind: 'warning' }
        render()
        app.querySelector(`#project-ui-path-${instanceId}`)?.focus()
      }
      return
    }
    if (!openPath) {
      pathError = '当前无法打开 HTML 文件，请稍后重试。'
      notice = { message: pathError, kind: 'warning' }
      render()
      app.querySelector(`#project-ui-path-${instanceId}`)?.focus()
      return
    }
    pathError = ''
    await runCallback('open-path', openPath, { path, source: 'input' }, '正在校验并打开 HTML 文件…', 'HTML 文件已成功打开。', { requireOpenConfirmation: true })
  }

  const createProjectFromForm = async () => {
    if (!createProjectCallback || disabled || busy || disposed) return
    const name = projectNameValue.trim()
    const directory = projectDirectoryValue.trim()
    projectNameValue = name
    projectDirectoryValue = directory
    projectNameError = name ? '' : '请输入项目名称。'
    projectDirectoryError = safeProjectDirectory(directory) ? '' : '请输入安全的工作区相对目录，且不要使用空路径段、点路径段或绝对路径。'
    if (projectNameError || projectDirectoryError) {
      notice = { message: '请检查项目名称和项目目录。', kind: 'warning' }
      render()
      app.querySelector(projectNameError
        ? `#project-ui-create-name-${instanceId}`
        : `#project-ui-create-directory-${instanceId}`)?.focus()
      return
    }

    busy = 'create-project'
    notice = { message: '正在提交项目创建请求…', kind: 'info' }
    render()
    try {
      const result = await createProjectCallback(payload({ name, directory }))
      if (disposed) return
      const error = resultError(result)
      if (error) throw new Error(error)
      if (result === false || (isRecord(result) && (result.accepted === false || ['failed', 'rejected'].includes(result.status)))) {
        throw new Error(safeError(isRecord(result) ? result.error ?? result.message : '', '项目创建请求未被接受。'))
      }
      busy = ''
      const queued = isRecord(result) && Object.keys(result).length === 3 &&
        ['status', 'service', 'accepted'].every((key) => Object.prototype.hasOwnProperty.call(result, key)) &&
        result.status === 'queued' && result.service === 'ai-session' && result.accepted === true
      const createdAndQueued = isRecord(result) && result.status === 'created-and-queued'
        && typeof result.directory === 'string' && isRecord(result.task) && result.task.accepted === true
      const confirmed = result === true || (isRecord(result) && (result.created === true || result.status === 'created'))
      if (createdAndQueued) {
        projectNameValue = ''
        projectDirectoryValue = ''
        notice = { message: `项目目录已创建，AI实现任务已排队：${result.directory}。生成后再打开网页。`, kind: 'success', queued: true, enterDesign: true }
      } else if (queued) {
        notice = { message: '项目创建请求已排队；这不代表目录已经创建，也不会切换当前 AiCode 工作区。', kind: 'info', queued: true }
      } else if (confirmed) {
        projectNameValue = ''
        projectDirectoryValue = ''
        notice = { message: '项目目录已确认创建；当前工作区未切换。', kind: 'success', enterDesign: true }
      } else {
        notice = {
          message: isRecord(result) && result.accepted === true
            ? '创建请求已被接受，但尚未确认目录已创建；当前 AiCode 工作区未切换。'
            : '创建请求已返回，但尚未确认项目目录已创建；当前工作区未切换。',
          kind: 'info',
        }
      }
      render()
    } catch (error) {
      if (disposed) return
      busy = ''
      notice = { message: safeError(error, '项目创建失败，请重试。'), kind: 'error' }
      render()
    }
  }

  const runCallback = async (key, callback, data, loadingMessage = '正在处理…', successMessage = '操作已完成。', options = {}) => {
    if (!callback || disabled || busy || disposed) return
    busy = key
    notice = { message: loadingMessage, kind: 'info' }
    render()
    try {
      const result = await callback(payload(data))
      if (disposed) return
      const error = resultError(result)
      if (error) throw new Error(error)
      if (options.requireOpenConfirmation && result !== true) throw new Error('未能确认目标已成功打开，请检查文件后重试。')
      if (result === false) throw new Error('未能打开目标，请检查后重试。')
      if (isRecord(result) && Array.isArray(result.screens)) {
        screens = normalizeScreens(result.screens)
        selectedScreenKey = screens[0]?.key || ''
      }
      busy = ''
      if (options.closeModal) {
        modal = null
        focusAfterRender = options.focusKey || ''
      }
      notice = { message: successMessage, kind: 'success' }
      if (key === 'open-path') pathError = ''
      if (options.mutation) applyMutation(options.mutation.action, options.mutation.item, options.mutation.name, result)
      render()
      if (options.mutation && (listProjects || listDesigns || listScreens)) await loadCollections({ silent: true })
    } catch (error) {
      if (disposed) return
      busy = ''
      const message = safeError(error, '操作失败，请重试。')
      if (key === 'open-path') pathError = message
      notice = { message, kind: 'error' }
      render()
    }
  }

  const applyMutation = (action, item, name, result) => {
    const update = (state) => {
      if (action === 'Archive') return { ...state, items: state.items.filter((candidate) => candidate.key !== item.key) }
      if (action === 'Rename') return { ...state, items: state.items.map((candidate) => candidate.key === item.key ? { ...candidate, name } : candidate) }
      if (action === 'Copy' && isRecord(result)) {
        const copied = result.item ?? result.project ?? result.design
        if (copied) return { ...state, items: [normalizeItem(copied, item.kind, state.items.length) || item, ...state.items] }
      }
      return state
    }
    if (item.kind === 'project') projectState = update(projectState)
    else designState = update(designState)
  }

  const openItem = async (item, returnFocusKey) => {
    const callback = itemOpenCallback(item)
    if (!callback || disabled || busy) return
    if (Array.isArray(item.raw.screens)) {
      screens = normalizeScreens(item.raw.screens)
      selectedScreenKey = screens[0]?.key || ''
    }
    const key = item.kind === 'project' ? 'open-project' : 'open-design'
    await runCallback(key, callback, { ...itemPayload(item), source: 'recent-list' }, '正在打开…', '已提交打开请求。', { focusKey: returnFocusKey })
  }

  const beginModal = (action, item, focusKey) => {
    if (!mutationCallback(action, item) || disabled || busy) return
    modal = { action, item, name: action === 'Archive' ? '' : `${action === 'Copy' ? `${item.name} 副本` : item.name}`, focusKey }
    notice = { message: '', kind: '' }
    render()
    app.querySelector('[data-modal-focus]')?.focus()
  }

  const confirmModal = async () => {
    if (!modal || busy) return
    const current = modal
    const action = current.action
    const callback = mutationCallback(action, current.item)
    if (!callback) return
    const name = current.name.trim()
    if (action !== 'Archive' && !name) {
      notice = { message: '名称不能为空。', kind: 'warning' }
      render()
      app.querySelector('[data-modal-focus]')?.focus()
      return
    }
    const actionKey = action.toLowerCase()
    const messages = {
      Rename: ['正在重命名…', '重命名请求已完成。'],
      Copy: ['正在复制…', '复制请求已完成。'],
      Archive: ['正在归档…', '归档请求已完成。'],
    }
    await runCallback(actionKey, callback, { ...itemPayload(current.item), name: action === 'Archive' ? undefined : name, source: 'recent-list' }, messages[action][0], messages[action][1], {
      closeModal: true,
      focusKey: current.focusKey,
      mutation: { action, item: current.item, name },
    })
  }

  const renderState = (title, copy, kind = 'empty', retryCallback = null) => {
    const state = element(doc, 'div', `project-ui__state${kind === 'error' ? ' project-ui__state--error' : ''}`)
    state.setAttribute('role', kind === 'error' ? 'alert' : 'status')
    append(state, element(doc, 'p', 'project-ui__state-title', title), element(doc, 'p', 'project-ui__state-copy', copy))
    if (retryCallback) {
      const retry = button(doc, '重试')
      retry.disabled = disabled || busy !== ''
      retry.addEventListener('click', retryCallback)
      state.append(retry)
    }
    return state
  }

  const renderCreateProject = () => {
    const body = element(doc, 'section', 'project-ui__card project-ui__create-body')
    body.hidden = !createExpanded
    body.id = `project-ui-create-${instanceId}`
    const header = element(doc, 'div', 'project-ui__card-head')
    header.append(element(doc, 'h2', 'project-ui__card-title', '创建项目'))
    body.append(header)
    const form = element(doc, 'form', 'project-ui__create-form')
    const nameField = element(doc, 'label', 'project-ui__field')
    nameField.htmlFor = `project-ui-create-name-${instanceId}`
    nameField.append(element(doc, 'span', 'project-ui__field-label', '项目名称'))
    const nameInput = element(doc, 'input', 'project-ui__input')
    nameInput.id = `project-ui-create-name-${instanceId}`
    nameInput.type = 'text'
    nameInput.setAttribute('aria-required', 'true')
    nameInput.autocomplete = 'off'
    nameInput.placeholder = '例如：我的记账本'
    nameInput.value = projectNameValue
    nameInput.dataset.focusKey = 'create-project-name'
    nameInput.setAttribute('aria-invalid', projectNameError ? 'true' : 'false')
    if (projectNameError) nameInput.setAttribute('aria-describedby', `project-ui-create-name-error-${instanceId}`)
    nameInput.disabled = disabled || busy !== ''
    const nameError = projectNameError ? element(doc, 'p', 'project-ui__field-error', projectNameError) : null
    if (nameError) {
      nameError.id = `project-ui-create-name-error-${instanceId}`
      nameError.setAttribute('role', 'alert')
    }
    nameInput.addEventListener('input', () => {
      projectNameValue = nameInput.value
      if (projectNameError) {
        projectNameError = ''
        nameInput.setAttribute('aria-invalid', 'false')
        nameInput.removeAttribute('aria-describedby')
        nameError?.remove()
      }
    })
    append(nameField, nameInput, nameError)

    const directoryField = element(doc, 'label', 'project-ui__field')
    directoryField.htmlFor = `project-ui-create-directory-${instanceId}`
    directoryField.append(element(doc, 'span', 'project-ui__field-label', '项目目录（相对路径）'))
    const directoryInput = element(doc, 'input', 'project-ui__input')
    directoryInput.id = `project-ui-create-directory-${instanceId}`
    directoryInput.type = 'text'
    directoryInput.setAttribute('aria-required', 'true')
    directoryInput.autocomplete = 'off'
    directoryInput.placeholder = '例如：projects/shop'
    directoryInput.value = projectDirectoryValue
    directoryInput.dataset.focusKey = 'create-project-directory'
    directoryInput.setAttribute('aria-invalid', projectDirectoryError ? 'true' : 'false')
    if (projectDirectoryError) directoryInput.setAttribute('aria-describedby', `project-ui-create-directory-error-${instanceId}`)
    directoryInput.disabled = disabled || busy !== ''
    const directoryError = projectDirectoryError ? element(doc, 'p', 'project-ui__field-error', projectDirectoryError) : null
    if (directoryError) {
      directoryError.id = `project-ui-create-directory-error-${instanceId}`
      directoryError.setAttribute('role', 'alert')
    }
    directoryInput.addEventListener('input', () => {
      projectDirectoryValue = directoryInput.value
      if (projectDirectoryError) {
        projectDirectoryError = ''
        directoryInput.setAttribute('aria-invalid', 'false')
        directoryInput.removeAttribute('aria-describedby')
        directoryError?.remove()
      }
    })
    append(directoryField, directoryInput, directoryError)

    const actions = element(doc, 'div', 'project-ui__create-actions')
    const submit = button(doc, '创建项目', 'project-ui__button project-ui__button--primary', actionDisabled(createProjectCallback))
    submit.type = 'submit'
    submit.dataset.focusKey = 'create-project-submit'
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      createProjectFromForm()
    })
    actions.append(submit)
    append(form, nameField, directoryField, actions)
    body.append(form)
    body.append(element(doc, 'p', 'project-ui__helper', createProjectCallback
      ? '将在工作区新建文件夹并发给助手，不切换工作区。'
      : '暂时无法创建项目，请先在 AiCode 打开对话。'))
    return body
  }

  const renderDesignEntry = () => {
    const section = element(doc, 'section', 'project-ui__card')
    section.append(navigateButton('新建设计', 'new-design', true))
    section.append(element(doc, 'p', 'project-ui__helper', '直接写需求，让助手制作网页，无需先创建项目。'))
    return section
  }

  const renderItems = (kind, state, items) => {
    const list = element(doc, 'div', 'project-ui__list')
    list.setAttribute('role', 'list')
    for (const item of items) {
      const card = element(doc, 'article', 'project-ui__item')
      card.setAttribute('role', 'listitem')
      const top = element(doc, 'div', 'project-ui__item-top')
      const copy = element(doc, 'div', 'project-ui__item-copy')
      const titleRow = element(doc, 'div', 'project-ui__item-title-row')
      append(titleRow, element(doc, 'h3', 'project-ui__item-title', item.name), element(doc, 'span', 'project-ui__kind', kind === 'project' ? '项目' : '设计'))
      copy.append(titleRow)
      if (item.path) copy.append(element(doc, 'p', 'project-ui__item-path', item.path))
      const meta = element(doc, 'div', 'project-ui__item-meta')
      if (item.updatedAt) meta.append(element(doc, 'span', '', `最近更新：${formattedDate(item.updatedAt)}`))
      if (item.screenCount !== null) meta.append(element(doc, 'span', '', `${item.screenCount} 个屏幕`))
      if (item.description) meta.append(element(doc, 'span', '', item.description))
      if (meta.childNodes.length) copy.append(meta)
      const selectName = button(doc, '打开', 'project-ui__button project-ui__button--primary', actionDisabled(itemOpenCallback(item)))
      const keyBase = `${kind}-${item.key}`
      selectName.dataset.focusKey = `open-${keyBase}`
      selectName.setAttribute('aria-label', `打开${kind === 'project' ? '项目' : '设计'}：${item.name}`)
      selectName.addEventListener('click', () => openItem(item, selectName.dataset.focusKey))
      append(top, copy, selectName)
      const actions = element(doc, 'div', 'project-ui__item-actions')
      for (const [action, label] of [['Rename', '重命名'], ['Copy', '复制'], ['Archive', '归档']]) {
        const callback = mutationCallback(action, item)
        const actionButton = button(doc, label, `project-ui__button${action === 'Archive' ? ' project-ui__button--danger' : ''}`, actionDisabled(callback))
        actionButton.dataset.focusKey = `action-${keyBase}-${action.toLowerCase()}`
        actionButton.setAttribute('aria-label', `${label}${kind === 'project' ? '项目' : '设计'}：${item.name}`)
        actionButton.addEventListener('click', () => beginModal(action, item, actionButton.dataset.focusKey))
        actions.append(actionButton)
      }
      append(card, top, actions)
      list.append(card)
    }
    return list
  }

  const renderCollection = (kind, state, items) => {
    const section = element(doc, 'section', 'project-ui__card')
    const title = kind === 'project' ? '最近项目' : '最近设计'
    const header = element(doc, 'div', 'project-ui__card-head')
    const copy = element(doc, 'div', 'project-ui__card-copy')
    append(copy, element(doc, 'h2', 'project-ui__card-title', title), element(doc, 'p', 'project-ui__card-description', kind === 'project' ? '继续处理近期工作区项目。' : '快速回到最近编辑的设计。'))
    const count = element(doc, 'span', 'project-ui__count', `${state.items.length} 项`)
    append(header, copy, count)
    section.append(header)
    if (state.status === 'loading') {
      const skeleton = element(doc, 'div', 'project-ui__skeleton')
      skeleton.setAttribute('role', 'status')
      skeleton.setAttribute('aria-label', `正在加载${title}`)
      section.append(skeleton)
      return section
    }
    if (state.status === 'error') {
      const retry = kind === 'project' ? listProjects : listDesigns
      section.append(renderState(`${title}加载失败`, safeError(state.error, '暂时无法读取列表。'), 'error', retry ? () => loadCollections() : null))
      return section
    }
    if (!items.length) {
      const hasOther = state.items.length > 0
      section.append(renderState(hasOther ? '没有匹配结果' : kind === 'project' ? '暂无最近项目' : '暂无最近设计', hasOther ? '试试其他关键词或切换列表筛选。' : '此处会显示当前工作区中可继续打开的内容。'))
      return section
    }
    section.append(renderItems(kind, state, items))
    return section
  }

  const renderTreeNodes = (entries, descriptor, parentKey, depth = 0) => {
    const fragment = element(doc, 'div', 'project-ui__tree')
    entries.forEach((entry, index) => {
      const nodeKey = `${parentKey}/${entry.key}`
      const childDescriptor = {
        path: entry.path,
        parentPath: descriptor.path || '',
        entryName: entry.name,
        segments: [...(descriptor.segments || []), entry.name],
        entry,
      }
      const row = element(doc, 'div', 'project-ui__tree-row')
      row.style.marginInlineStart = `${Math.min(depth * 9, 45)}px`
      if (entry.directory) {
        const toggle = button(doc, expanded.has(nodeKey) ? '收起' : '展开', 'project-ui__tree-toggle', !browseFiles || disabled || busy !== '')
        toggle.dataset.focusKey = `tree-toggle-${nodeKey}`
        toggle.setAttribute('aria-label', `${expanded.has(nodeKey) ? '收起' : '展开'}目录 ${entry.name}`)
        toggle.setAttribute('aria-expanded', expanded.has(nodeKey) ? 'true' : 'false')
        toggle.addEventListener('click', () => {
          if (expanded.has(nodeKey)) {
            expanded.delete(nodeKey)
            render()
            return
          }
          expanded.add(nodeKey)
          const current = treeStates.get(nodeKey)
          if (current?.status !== 'success') browseTarget(nodeKey, childDescriptor)
          else render()
        })
        row.append(toggle)
      } else if (isHtmlPath(entry.name) && entry.path) {
        const open = button(doc, '打开 HTML', 'project-ui__tree-toggle', actionDisabled(openPath))
        open.dataset.focusKey = `tree-open-${nodeKey}`
        open.setAttribute('aria-label', `打开 HTML 文件 ${entry.name}`)
        open.addEventListener('click', () => runCallback('open-tree-file', openPath, { ...requestData(childDescriptor), source: 'file-tree' }, '正在校验并打开 HTML 文件…', 'HTML 文件已成功打开。', { requireOpenConfirmation: true }))
        row.append(open)
      }
      const copy = element(doc, 'div', 'project-ui__tree-copy')
      append(copy, element(doc, 'span', 'project-ui__tree-name', entry.name), element(doc, 'span', 'project-ui__tree-kind', entry.directory ? '目录' : '文件'))
      row.append(copy)
      fragment.append(row)
      if (entry.directory && expanded.has(nodeKey)) {
        const child = treeStates.get(nodeKey)
        const childBox = element(doc, 'div', 'project-ui__tree-child')
        if (!child || child.status === 'loading') childBox.append(renderState('正在读取目录…', '正在读取当前工作区中的文件和文件夹。' , 'loading'))
        else if (child.status === 'error') {
          const error = element(doc, 'p', 'project-ui__tree-error', child.error)
          error.setAttribute('role', 'alert')
          const retry = button(doc, '重试')
          retry.disabled = disabled || busy !== ''
          retry.addEventListener('click', () => browseTarget(nodeKey, childDescriptor))
          append(childBox, error, retry)
        } else if (!child.entries.length) childBox.append(renderState('目录为空', '没有可显示的子项。'))
        else childBox.append(renderTreeNodes(child.entries, child.descriptor || childDescriptor, nodeKey, depth + 1))
        fragment.append(childBox)
      }
    })
    return fragment
  }

  const renderTree = () => {
    const section = element(doc, 'section', 'project-ui__card')
    const head = element(doc, 'div', 'project-ui__card-head')
    const copy = element(doc, 'div', 'project-ui__card-copy')
    const rootState = treeStates.get('root')
    const root = rootState?.descriptor || { path: '', segments: [] }
    const title = element(doc, 'div', 'project-ui__tree-head')
    title.append(element(doc, 'h2', 'project-ui__card-title', '文件树'))
    if (rootState?.status === 'success') title.append(element(doc, 'span', 'project-ui__count', `${rootState.entries.length} 项`))
    copy.append(title)
    if (root.path) copy.append(element(doc, 'p', 'project-ui__card-description', root.path))
    head.append(copy)
    if (browseFiles) {
      const browse = button(doc, root.path ? '返回根目录' : '刷新', 'project-ui__button project-ui__browse-button', actionDisabled(browseFiles) || rootState?.status === 'loading')
      browse.dataset.focusKey = 'browse-root'
      browse.addEventListener('click', () => {
        if (root.path) { pathValue = ''; pathError = '' }
        browseTarget('root', { path: '', segments: [] })
      })
      head.append(browse)
    }
    section.append(head)
    if (!browseFiles) {
      section.append(renderState('暂时无法浏览文件', openPath ? '可在上方直接输入网页路径。' : '请在 AiCode 中打开工作区后重试。'))
      return section
    }
    if (!rootState || rootState.status === 'idle') {
      section.append(renderState('选择目录后开始浏览', '可在上方输入目录路径，再点击“浏览”。'))
    } else if (rootState.status === 'loading') {
      section.append(renderState('正在读取文件树…', '正在读取当前工作区中的文件和文件夹。', 'loading'))
    } else if (rootState.status === 'error') {
      section.append(renderState('文件树读取失败', rootState.error, 'error', () => browseTarget('root', root)))
    } else if (!rootState.entries.length) {
      section.append(renderState('目录为空', '此目录没有可显示的文件或子目录。'))
    } else {
      section.append(renderTreeNodes(rootState.entries, root, 'root'))
    }
    return section
  }

  const renderScreens = () => {
    if (!screens.length && !listScreens && !selectScreenCallback && screenState.status === 'success') return null
    const section = element(doc, 'section', 'project-ui__card')
    const head = element(doc, 'div', 'project-ui__card-head')
    const copy = element(doc, 'div', 'project-ui__card-copy')
    copy.append(element(doc, 'h2', 'project-ui__card-title', '屏幕列表'))
    append(head, copy, element(doc, 'span', 'project-ui__count', `${screens.length} 屏`))
    section.append(head)
    if (screenState.status === 'loading') {
      section.append(renderState('正在加载屏幕…', '正在从当前工作区读取屏幕列表。', 'loading'))
      return section
    }
    if (screenState.status === 'error') {
      section.append(renderState('屏幕列表加载失败', safeError(screenState.error, '暂时无法读取屏幕列表。'), 'error', listScreens ? () => loadCollections() : null))
      return section
    }
    if (!screens.length) {
      section.append(renderState('暂无屏幕', '打开项目或设计后，可在这里继续查看和编辑屏幕。'))
      return section
    }
    const list = element(doc, 'div', 'project-ui__screens')
    screens.forEach((screen, index) => {
      const selected = screen.key === selectedScreenKey
      const item = button(doc, '', 'project-ui__screen')
      item.dataset.focusKey = `screen-${screen.key}`
      item.setAttribute('aria-pressed', selected ? 'true' : 'false')
      item.setAttribute('aria-label', `选择屏幕：${screen.name}${screen.detail ? `，${screen.detail}` : ''}`)
      item.disabled = disabled || busy !== ''
      const marker = element(doc, 'span', 'project-ui__screen-marker', String(index + 1).padStart(2, '0'))
      const body = element(doc, 'span', 'project-ui__screen-copy')
      append(body, element(doc, 'span', 'project-ui__screen-name', screen.name), screen.detail ? element(doc, 'span', 'project-ui__screen-detail', screen.detail) : null)
      append(item, marker, body)
      item.addEventListener('click', async () => {
        selectedScreenKey = screen.key
        render()
        if (!selectScreenCallback || disabled) return
        await runCallback('select-screen', selectScreenCallback, { screenId: screen.id, screen: screen.raw, index }, '正在切换屏幕…', `已选择屏幕：${screen.name}`)
      })
      list.append(item)
    })
    section.append(list)
    return section
  }

  const renderRecentOpened = () => {
    const section = element(doc, 'section', 'project-ui__card')
    const heading = element(doc, 'div', 'project-ui__card-head')
    const copy = element(doc, 'div', 'project-ui__card-copy')
    copy.append(element(doc, 'h2', 'project-ui__card-title', '本次会话打开的网页'))
    append(heading, copy, element(doc, 'span', 'project-ui__count', `${recentOpenedItems.length} 项`))
    section.append(heading)
    if (!recentOpenedItems.length) {
      section.append(renderState('还没有记录', '切到“打开项目”，选择一个 HTML 网页。'))
      return section
    }
    const list = element(doc, 'div', 'project-ui__recent-opened')
    for (const item of recentOpenedItems) {
      const row = element(doc, 'div', 'project-ui__recent-opened-item')
      const path = element(doc, 'span', 'project-ui__recent-opened-path', item.path)
      path.title = item.path
      const open = button(doc, '打开', 'project-ui__button project-ui__button--primary', actionDisabled(openPath))
      open.dataset.focusKey = `recent-open-${item.path}`
      open.setAttribute('aria-label', `打开最近设计：${item.path}`)
      open.addEventListener('click', () => runCallback('open-recent-design', openPath, { path: item.path, source: 'recent-opened' }, '正在重新打开 HTML 文件…', 'HTML 文件已成功打开。', { requireOpenConfirmation: true }))
      append(row, path, open)
      list.append(row)
    }
    section.append(list)
    return section
  }

  const renderModal = () => {
    if (!modal) return null
    const current = modal
    const titles = { Rename: '重命名', Copy: '复制', Archive: '确认归档' }
    const backdrop = element(doc, 'div', 'project-ui__modal-backdrop')
    const dialog = element(doc, 'section', 'project-ui__modal')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    dialog.setAttribute('aria-labelledby', `project-ui-modal-title-${instanceId}`)
    const title = element(doc, 'h2', 'project-ui__modal-title', titles[current.action])
    title.id = `project-ui-modal-title-${instanceId}`
    dialog.append(title)
    const kindLabel = current.item.kind === 'project' ? '项目' : '设计'
    if (current.action === 'Archive') {
      dialog.append(element(doc, 'p', 'project-ui__modal-copy', `确定要归档${kindLabel}「${current.item.name}」吗？归档后可用的恢复方式取决于当前工作区。`))
    } else {
      dialog.append(element(doc, 'p', 'project-ui__modal-copy', `${current.action === 'Rename' ? '为' : '基于'}${kindLabel}「${current.item.name}」${current.action === 'Rename' ? '设置新名称。' : '创建一个副本并设置名称。'}`))
      const label = element(doc, 'label', 'project-ui__field')
      label.htmlFor = `project-ui-modal-name-${instanceId}`
      label.append(element(doc, 'span', 'project-ui__field-label', '名称'))
      const input = element(doc, 'input', 'project-ui__input')
      input.id = `project-ui-modal-name-${instanceId}`
      input.type = 'text'
      input.value = current.name
      input.setAttribute('data-modal-focus', 'true')
      input.setAttribute('autocomplete', 'off')
      input.addEventListener('input', () => { if (modal) modal.name = input.value })
      label.append(input)
      dialog.append(label)
    }
    const actions = element(doc, 'div', 'project-ui__modal-actions')
    const cancel = button(doc, '取消')
    cancel.disabled = busy !== ''
    cancel.addEventListener('click', () => { modal = null; focusAfterRender = current.focusKey; render() })
    const confirm = button(doc, current.action === 'Archive' ? '确认归档' : current.action === 'Copy' ? '创建副本' : '保存名称', `project-ui__button${current.action === 'Archive' ? ' project-ui__button--danger' : ' project-ui__button--primary'}`, actionDisabled(mutationCallback(current.action, current.item)))
    if (current.action === 'Archive') confirm.setAttribute('data-modal-focus', 'true')
    confirm.addEventListener('click', confirmModal)
    append(actions, cancel, confirm)
    dialog.append(actions)
    backdrop.append(dialog)
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop && !busy) { modal = null; focusAfterRender = current.focusKey; render() }
    })
    return backdrop
  }

  const render = () => {
    if (disposed) return
    const rememberedFocus = focusAfterRender || (app.contains(doc.activeElement) ? doc.activeElement?.dataset?.focusKey || '' : '')
    const shell = element(doc, 'div', 'project-ui__shell')
    const workspaceBadge = element(doc, 'div', 'project-ui__workspace')
    append(workspaceBadge, element(doc, 'span', 'project-ui__workspace-label', firstText(context.title) || '工作区'), element(doc, 'span', '', scopeValid ? workspace : '未提供'))
    shell.append(workspaceBadge)
    const noticeNode = element(doc, 'div', 'project-ui__notice', notice.message)
    if (notice.kind) noticeNode.dataset.kind = notice.kind
    noticeNode.setAttribute('role', notice.kind === 'error' ? 'alert' : 'status')
    noticeNode.setAttribute('aria-live', notice.kind === 'error' ? 'assertive' : 'polite')
    if (notice.queued && canViewProgress) noticeNode.append(navigateButton('查看进度', 'run-progress', true))
    if (notice.enterDesign && enterDesign) {
      const enterButton = button(doc, notice.queued ? '进入设计工作台' : '进入设计', notice.queued && canViewProgress ? 'project-ui__button' : 'project-ui__button project-ui__button--primary')
      enterButton.dataset.focusKey = 'enter-design'
      enterButton.setAttribute('aria-label', notice.queued ? '进入设计工作台' : '进入设计编辑')
      enterButton.addEventListener('click', () => {
        if (!enterDesign) return
        Promise.resolve()
          .then(() => enterDesign('edit'))
          .catch((error) => {
            if (disposed) return
            notice = { message: safeError(error, '进入设计失败，请重试。'), kind: 'error' }
            render()
          })
      })
      noticeNode.append(enterButton)
    }
    shell.append(noticeNode)
    if (!scopeValid) {
      app.replaceChildren(shell)
      return
    }

    const layout = element(doc, 'div', 'project-ui__layout')
    const main = element(doc, 'main', 'project-ui__main')
    const aside = element(doc, 'aside', 'project-ui__aside')
    const viewSwitch = element(doc, 'div', 'project-ui__view-switch')
    viewSwitch.setAttribute('role', 'group')
    viewSwitch.setAttribute('aria-label', '项目视图')
    for (const [view, label] of [['browse', '打开项目'], ['recent', '最近打开'], ['create', '新建项目']]) {
      const creating = view === 'create'
      const active = creating ? createExpanded : !createExpanded && projectView === view
      const tab = button(doc, label, `project-ui__button${creating ? ' project-ui__create-toggle' : ''}`, Boolean(busy))
      tab.dataset.focusKey = creating ? 'toggle-create-project' : `project-view-${view}`
      tab.setAttribute('aria-pressed', String(active))
      if (creating) {
        tab.setAttribute('aria-expanded', String(createExpanded))
        tab.setAttribute('aria-controls', `project-ui-create-${instanceId}`)
      }
      tab.addEventListener('click', () => {
        if (busy || active && !creating) return
        createExpanded = creating && !createExpanded
        if (!creating) projectView = view
        render()
        if (!createExpanded && projectView === 'browse' && browseFiles && !treeStates.has('root')) browseTarget('root', { path: '', segments: [] })
      })
      viewSwitch.append(tab)
    }
    main.append(viewSwitch)
    const groupButton = () => {
      const groupToggle = button(doc, includeSiblings ? '多屏：已开' : '多屏：关闭', 'project-ui__button', actionDisabled(openFile))
      groupToggle.dataset.focusKey = 'screen-group'
      groupToggle.setAttribute('aria-label', '一起打开同一文件夹的 HTML 网页，最多 12 屏')
      groupToggle.setAttribute('aria-pressed', String(includeSiblings))
      groupToggle.addEventListener('click', () => { includeSiblings = !includeSiblings; render() })
      return groupToggle
    }
    const canGroup = context.canOpenSiblings && openFile
    const openSection = element(doc, 'section', 'project-ui__card')
    const openHead = element(doc, 'div', 'project-ui__card-head')
    const openCopy = element(doc, 'div', 'project-ui__card-copy')
    openCopy.append(element(doc, 'h2', 'project-ui__card-title', '打开我的项目'))
    openSection.append(openHead)
    openHead.append(openCopy)
    if (canGroup) openHead.append(groupButton())
    const form = element(doc, 'form', 'project-ui__open-form')
    const field = element(doc, 'label', 'project-ui__field')
    field.htmlFor = `project-ui-path-${instanceId}`
    field.append(element(doc, 'span', 'project-ui__live', '项目目录或 HTML 文件路径'))
    const input = element(doc, 'input', 'project-ui__input')
    input.id = `project-ui-path-${instanceId}`
    input.type = 'text'
    input.setAttribute('aria-invalid', pathError ? 'true' : 'false')
    if (pathError) input.setAttribute('aria-describedby', `project-ui-path-error-${instanceId}`)
    input.dataset.focusKey = 'open-path'
    input.autocomplete = 'off'
    input.placeholder = browseFiles ? '文件夹或 index.html' : '例如：index.html'
    input.value = pathValue
    input.disabled = disabled || busy !== '' || (!openPath && !browseFiles)
    const openLabel = () => !browseFiles || isHtmlPath(pathValue.trim()) ? '打开' : pathValue.trim() ? '浏览' : '浏览根目录'
    input.addEventListener('input', () => {
      pathValue = input.value
      pathError = ''
      input.setAttribute('aria-invalid', 'false')
      input.removeAttribute('aria-describedby')
      field.querySelector('.project-ui__field-error')?.remove()
      openButton.textContent = openLabel()
    })
    field.append(input)
    if (pathError) {
      const error = element(doc, 'p', 'project-ui__field-error', pathError)
      error.id = `project-ui-path-error-${instanceId}`
      error.setAttribute('role', 'alert')
      field.append(error)
    }
    const openButton = button(doc, openLabel(), 'project-ui__button project-ui__button--primary', disabled || busy !== '' || (!openPath && !browseFiles))
    openButton.dataset.focusKey = 'open-path-submit'
    openButton.type = 'submit'
    form.append(field, openButton)
    form.addEventListener('submit', (event) => { event.preventDefault(); openTypedPath() })
    openSection.append(form)
    const groupHelp = '将同时打开该目录的其他 HTML 网页，最多 12 屏。'
    if (createExpanded) {
      if (canDesign) main.append(renderDesignEntry())
    } else if (projectView === 'browse') {
      if (includeSiblings) openSection.append(element(doc, 'p', 'project-ui__helper', groupHelp))
      else if (browseFiles && openFile) openSection.append(element(doc, 'p', 'project-ui__helper', '也可以直接从下方选择 HTML 网页。'))
      else if (browseFiles) openSection.append(element(doc, 'p', 'project-ui__helper', '当前只能浏览目录，无法打开网页。'))
      main.append(openSection, renderTree())
    } else {
      if (canGroup && recentOpenedItems.length) {
        const group = element(doc, 'div', 'project-ui__card-head')
        append(group, element(doc, 'span', 'project-ui__helper', includeSiblings ? groupHelp : '仅打开所选网页'), groupButton())
        main.append(group)
      }
      main.append(renderRecentOpened())
    }
    main.append(renderCreateProject())
    const screensSection = renderScreens()
    if (screensSection) aside.append(screensSection)
    else layout.className += ' project-ui__layout--single'
    append(layout, main, aside)
    shell.append(layout)
    if (modal) shell.append(renderModal())
    app.replaceChildren(shell)
    focusAfterRender = ''
    if (modal) app.querySelector('[data-modal-focus]')?.focus()
    else if (rememberedFocus) {
      const target = [...app.querySelectorAll('[data-focus-key]')].find((node) => node.dataset.focusKey === rememberedFocus)
      target?.focus()
    }
  }

  const handleBack = () => {
    if (disposed || !modal && !createExpanded) return false
    if (busy) return true
    if (modal) {
      focusAfterRender = modal.focusKey
      modal = null
    } else {
      createExpanded = false
      focusAfterRender = 'toggle-create-project'
    }
    render()
    return true
  }
  const removeBack = typeof context.registerSystemBackHandler === 'function' ? context.registerSystemBackHandler(handleBack) : null
  app.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && handleBack()) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (event.key !== 'Tab' || !modal) return
    const modalNode = app.querySelector('.project-ui__modal')
    const focusable = [...(modalNode?.querySelectorAll('button:not([disabled]), input:not([disabled])') || [])]
    if (!focusable.length) return
    const first = focusable[0]
    const last = focusable.at(-1)
    if (event.shiftKey && doc.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && doc.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  })

  render()
  if (scopeValid && projectView === 'browse' && browseFiles) browseTarget('root', { path: '', segments: [] })
  if (scopeValid && (listDesigns || listScreens)) loadCollections({ silent: true })

  return () => {
    disposed = true
    if (typeof removeBack === 'function') removeBack()
    listRequest += 1
    treeRequests.clear()
    style.remove()
    app.remove()
  }
}

export default mount
