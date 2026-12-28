const STORAGE_DIRECTORY = 'data://design-studio/page-notes'
const ENVELOPE_KIND = 'aicode-design-studio.page-notes'
const MAX_STORAGE_BYTES = 512 * 1024
const MAX_SCOPE_LENGTH = 4096
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u
const SAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const ANNOTATION_TYPES = new Set(['rule', 'state', 'logic', 'flow', 'metric', 'action', 'validation', 'error', 'data', 'copy', 'permission'])
const ANNOTATION_STATUSES = new Set(['confirmed', 'open', 'todo', 'inferred'])
const FIX_STATUSES = new Set(['open', 'draft', 'sent', 'resolved'])
const ANNOTATION_LIMITS = Object.freeze({ id: 64, page: 200, type: 24, title: 200, detail: 4000, selector: 500, anchorLabel: 120, fallbackText: 200, source: 300, status: 24, state: 32, by: 8 })
const FIX_LIMITS = Object.freeze({ id: 64, page: 200, title: 200, detail: 4000, selector: 500, anchorLabel: 120, fallbackText: 200, state: 32, status: 24, by: 8 })
const MAX_LIST_ITEMS = 20
const MAX_LIST_ITEM_LENGTH = 64
const MAX_MESSAGE_LENGTH = 16000
let noteSequence = 0

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function sameScope(left, right) {
  return !!left && !!right && left.workspace === right.workspace
    && left.contextKey === right.contextKey && left.page === right.page
}

function sameWorkspace(left, right) {
  return !!left && !!right && left.workspace === right.workspace && left.contextKey === right.contextKey
}

function normalizePage(value) {
  const page = String(value || '').trim().replace(/\\/g, '/').replace(/^(\.\/)+/u, '').replace(/^\/+/, '')
  if (!/\.html?$/iu.test(page) || /[?#]/u.test(page)
    || page.split('/').some((part) => part === '..' || part === '' || part === '.')) return ''
  return page
}

function workspacePath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.length > MAX_SCOPE_LENGTH
    || CONTROL_CHARACTERS.test(value) || /[?#]/u.test(value)) return ''
  const normalized = value.replace(/\/+$/u, '') || '/'
  if (normalized.split('/').some((part) => part === '..' || part === '.')) return ''
  return normalized
}

function pageFromSource(url, workspace) {
  if (typeof url !== 'string' || !url.startsWith('/') || url.length > MAX_SCOPE_LENGTH
    || CONTROL_CHARACTERS.test(url) || /[?#]/u.test(url)) return ''
  const prefix = workspace === '/' ? '/' : `${workspace}/`
  if (!url.startsWith(prefix)) return ''
  return normalizePage(url.slice(prefix.length))
}

function resolvePageScope(context) {
  const workspace = workspacePath(context?.workspace)
  const contextKey = typeof context?.contextKey === 'string' ? context.contextKey.trim() : ''
  if (!workspace || !contextKey || contextKey.length > MAX_SCOPE_LENGTH || CONTROL_CHARACTERS.test(contextKey)) return null
  let source
  try { source = context?.getCurrentPreviewSource?.() } catch { source = null }
  const page = pageFromSource(source?.url, workspace)
  if (!page) return null
  return Object.freeze({ workspace, contextKey, page })
}

function textField(object, key, limit) {
  if (!Object.hasOwn(object, key) || object[key] == null) return ''
  const value = object[key]
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const result = String(value).trim()
  return result.length > limit ? null : result
}

function stringList(object, key) {
  if (!Object.hasOwn(object, key) || object[key] == null) return []
  const value = object[key]
  if (!Array.isArray(value) || value.length > MAX_LIST_ITEMS) return null
  const result = []
  for (const item of value) {
    if (typeof item !== 'string' && typeof item !== 'number') return null
    const normalized = String(item).trim()
    if (normalized.length > MAX_LIST_ITEM_LENGTH) return null
    if (normalized) result.push(normalized)
  }
  return result
}

function extraFields(object, knownKeys) {
  const result = {}
  for (const key of Object.keys(object)) {
    if (SAFE_KEYS.has(key) || key === 'n' || knownKeys.has(key)) continue
    Object.defineProperty(result, key, { value: object[key], enumerable: true, configurable: true, writable: true })
  }
  return result
}

function parseNotes(value, scope, kind) {
  const isAnnotation = kind === 'annotations'
  const limits = isAnnotation ? ANNOTATION_LIMITS : FIX_LIMITS
  const listName = isAnnotation ? 'annotations' : 'fixNotes'
  const list = []
  const errors = []
  if (!Array.isArray(value)) return { list, errors: [`${listName} 必须是数组。`] }
  const ids = new Set()
  let pageIndex = 0

  for (let index = 0; index < value.length; index += 1) {
    const item = value[index]
    const at = `第 ${index + 1} 条`
    if (!isRecord(item)) {
      errors.push(`${at}不是对象。`)
      continue
    }
    const fields = {}
    for (const [key, limit] of Object.entries(limits)) fields[key] = textField(item, key, limit)
    const bad = Object.keys(limits).filter((key) => fields[key] === null)
    if (bad.length) {
      errors.push(`${at}的 ${bad.join('、')} 类型不对或太长。`)
      continue
    }
    if (!fields.id) {
      errors.push(`${at}缺少 id。`)
      continue
    }
    if (!fields.page || normalizePage(fields.page) !== scope.page) {
      errors.push(`${fields.id} 的 page 必须对应当前页面 ${scope.page}。`)
      continue
    }
    if (ids.has(fields.id)) {
      errors.push(`${fields.id} 与前面的便签 id 重复。`)
      continue
    }
    if (isAnnotation ? !fields.title : (!fields.title && !fields.detail)) {
      errors.push(isAnnotation ? `${fields.id} 缺少 title。` : `${fields.id} 缺少内容。`)
      continue
    }
    if (fields.state && !/^[A-Za-z0-9_-]{1,32}$/u.test(fields.state)) {
      errors.push(`${fields.id} 的 state 格式无效。`)
      continue
    }
    if (fields.by && fields.by !== 'ai' && fields.by !== 'user') {
      errors.push(`${fields.id} 的 by 只能是 ai 或 user。`)
      continue
    }

    const extra = extraFields(item, new Set([...Object.keys(limits), ...(isAnnotation ? ['tags', 'related'] : [])]))
    let normalized
    if (isAnnotation) {
      const tags = stringList(item, 'tags')
      const related = stringList(item, 'related')
      const status = fields.status.toLowerCase()
      if (fields.type && !ANNOTATION_TYPES.has(fields.type)) {
        errors.push(`${fields.id} 的 type 无效。`)
        continue
      }
      if (status && !ANNOTATION_STATUSES.has(status)) {
        errors.push(`${fields.id} 的 status 无效。`)
        continue
      }
      if (!tags || !related) {
        errors.push(`${fields.id} 的 tags / related 必须是最多 ${MAX_LIST_ITEMS} 项的字符串数组。`)
        continue
      }
      normalized = { ...extra, ...fields, page: scope.page, status, tags, related, n: ++pageIndex }
    } else {
      const status = (fields.status || 'open').toLowerCase()
      if (!FIX_STATUSES.has(status)) {
        errors.push(`${fields.id} 的 status 只能是 ${[...FIX_STATUSES].join(' / ')}。`)
        continue
      }
      normalized = { ...extra, ...fields, page: scope.page, status, n: ++pageIndex }
    }
    ids.add(fields.id)
    list.push(normalized)
  }
  return { list, errors }
}

function parseEnvelope(content, scope) {
  let envelope
  try { envelope = JSON.parse(String(content || '')) } catch (error) {
    throw new TypeError(`页面便签存储不是合法 JSON：${String(error?.message || error).slice(0, 100)}`)
  }
  const expectedKeys = new Set(['kind', 'version', 'scope', 'revision', 'annotations', 'fixNotes'])
  if (!isRecord(envelope) || Object.keys(envelope).length !== expectedKeys.size
    || Object.keys(envelope).some((key) => !expectedKeys.has(key))) throw new TypeError('页面便签存储格式无效。')
  if (envelope.kind !== ENVELOPE_KIND || envelope.version !== 1 || !isRecord(envelope.scope)
    || Object.keys(envelope.scope).length !== 3 || !sameScope(envelope.scope, scope)
    || typeof envelope.revision !== 'string' || !envelope.revision || envelope.revision.length > 128) {
    throw new TypeError('页面便签存储版本或 scope 不匹配，已拒绝读取。')
  }
  const annotations = parseNotes(envelope.annotations, scope, 'annotations')
  const fixNotes = parseNotes(envelope.fixNotes, scope, 'fixNotes')
  const errors = [...annotations.errors, ...fixNotes.errors]
  if (errors.length) throw new TypeError(`页面便签存储有无效记录：${errors.slice(0, 5).join('；')}`)
  return { scope, revision: envelope.revision, annotations: annotations.list, fixNotes: fixNotes.list }
}

function isNotFound(error) {
  return error?.code === 'NOT_FOUND' || error?.code === 'ENOENT' || error?.name === 'NotFoundError'
}

function bytesLength(value) {
  return new TextEncoder().encode(value).byteLength
}

function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function getReadText(result) {
  if (typeof result === 'string') return result
  if (isRecord(result) && typeof result.content === 'string') return result.content
  throw new TypeError('宿主未返回页面便签文本。')
}

function cleanNotes(list, scope, kind) {
  const parsed = parseNotes(list, scope, kind)
  if (parsed.errors.length) throw new TypeError(parsed.errors.slice(0, 8).join('；'))
  return parsed.list.map((note) => {
    const clean = {}
    for (const [key, value] of Object.entries(note)) {
      if (key === 'n' || SAFE_KEYS.has(key)) continue
      if (typeof value === 'string' && value === '') continue
      if (Array.isArray(value) && value.length === 0) continue
      Object.defineProperty(clean, key, { value, enumerable: true, configurable: true, writable: true })
    }
    return clean
  })
}

function createRevision(cryptoImpl) {
  if (typeof cryptoImpl?.randomUUID === 'function') return cryptoImpl.randomUUID()
  noteSequence += 1
  return `${Date.now().toString(36)}-${noteSequence.toString(36)}-${Math.random().toString(36).slice(2)}`
}

export function createPageNotesStorage(context, scope, { isActive = () => true, cryptoImpl = globalThis.crypto } = {}) {
  const bridge = context?.aicode
  const fs = bridge?.fs
  if (!sameScope(scope, resolvePageScope(context))) throw new Error('页面便签只可用于当前工作区内的 HTML 预览。')
  if (typeof bridge?.context !== 'function' || typeof fs?.stat !== 'function' || typeof fs?.read !== 'function'
    || typeof fs?.write !== 'function' || typeof fs?.mkdir !== 'function' || typeof cryptoImpl?.subtle?.digest !== 'function') {
    throw new Error('页面便签私有存储不可用：宿主需提供 context、fs.stat/read/write/mkdir 与 WebCrypto SHA-256。')
  }

  async function checkpoint() {
    if (!isActive()) throw new Error('页面便签已卸载或页面已切换，操作已停止。')
    let current
    try { current = await bridge.context.call(bridge) } catch (error) {
      if (!isActive()) throw new Error('页面便签已卸载或页面已切换，操作已停止。')
      throw new Error('无法核验当前工作区，页面便签操作已停止。', { cause: error })
    }
    if (!isActive()) throw new Error('页面便签已卸载或页面已切换，操作已停止。')
    const currentScope = {
      workspace: workspacePath(current?.workspace),
      contextKey: typeof current?.contextKey === 'string' ? current.contextKey.trim() : '',
      page: scope.page,
    }
    if (!sameWorkspace(currentScope, scope)) throw new Error('当前 workspace 上下文已变化，页面便签操作已停止。')
  }

  async function perform(operation) {
    await checkpoint()
    let result
    let operationError
    try { result = await operation() } catch (error) { operationError = error }
    await checkpoint()
    if (operationError) throw operationError
    return result
  }

  async function storagePath() {
    const bytes = new TextEncoder().encode(JSON.stringify([scope.workspace, scope.contextKey, scope.page]))
    const digest = await perform(() => cryptoImpl.subtle.digest('SHA-256', bytes))
    const digestBytes = new Uint8Array(digest)
    if (digestBytes.length !== 32) throw new Error('WebCrypto 未返回有效的 SHA-256 摘要。')
    return `${STORAGE_DIRECTORY}/${toHex(digestBytes)}.json`
  }

  async function readDocument(path) {
    let stat
    try { stat = await perform(() => fs.stat.call(fs, path, { contextKey: scope.contextKey })) } catch (error) {
      if (isNotFound(error)) return { scope, revision: null, annotations: [], fixNotes: [] }
      throw error
    }
    if (!isRecord(stat) || typeof stat.exists !== 'boolean') throw new TypeError('宿主未返回有效的页面便签文件状态。')
    if (!stat.exists) return { scope, revision: null, annotations: [], fixNotes: [] }
    if (stat.isDir === true) throw new TypeError('页面便签私有存储路径不能是目录。')
    if (typeof stat.size === 'number' && stat.size > MAX_STORAGE_BYTES) throw new RangeError('页面便签存储超过 512 KiB。')
    try {
      const result = await perform(() => fs.read.call(fs, path, { contextKey: scope.contextKey, encoding: 'utf8', maxBytes: MAX_STORAGE_BYTES }))
      const content = getReadText(result)
      if (bytesLength(content) > MAX_STORAGE_BYTES) throw new RangeError('页面便签存储超过 512 KiB。')
      return parseEnvelope(content, scope)
    } catch (error) {
      if (isNotFound(error)) return { scope, revision: null, annotations: [], fixNotes: [] }
      throw error
    }
  }

  async function load() {
    const path = await storagePath()
    return readDocument(path)
  }

  async function save(document, expectedRevision = null) {
    const path = await storagePath()
    const current = await readDocument(path)
    if (current.revision !== expectedRevision) throw new Error('页面便签已在其他位置更改，请重新读取后再保存。')
    const annotations = cleanNotes(document?.annotations, scope, 'annotations')
    const fixNotes = cleanNotes(document?.fixNotes, scope, 'fixNotes')
    const revision = createRevision(cryptoImpl)
    const content = JSON.stringify({ kind: ENVELOPE_KIND, version: 1, scope, revision, annotations, fixNotes })
    if (bytesLength(content) > MAX_STORAGE_BYTES) throw new RangeError('页面便签存储超过 512 KiB。')
    await perform(() => fs.mkdir.call(fs, STORAGE_DIRECTORY, { contextKey: scope.contextKey }))
    await perform(() => fs.write.call(fs, path, content, { contextKey: scope.contextKey }))
    const after = await readDocument(path)
    if (after.revision !== revision) throw new Error('页面便签保存期间检测到并发更改，请重新读取。')
    return after
  }

  return Object.freeze({ load, save })
}

export function parsePageAnnotations(value, scope) {
  return parseNotes(value, scope, 'annotations')
}

export function parsePageFixNotes(value, scope) {
  return parseNotes(value, scope, 'fixNotes')
}

function createElement(doc, tag, className, value) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (value !== undefined) node.textContent = String(value)
  return node
}

function append(parent, ...children) {
  for (const child of children) if (child) parent.appendChild(child)
  return parent
}

function addButton(doc, parent, label, action, handler, className = '') {
  const button = createElement(doc, 'button', className, label)
  button.type = 'button'
  button.dataset.action = action
  button.addEventListener('click', handler)
  parent.appendChild(button)
  return button
}

function fieldControl(doc, label, name, value, { multiline = false, maxLength, choices } = {}) {
  const wrapper = createElement(doc, 'label', 'pnotes-field')
  append(wrapper, createElement(doc, 'span', '', label))
  const input = createElement(doc, choices ? 'select' : multiline ? 'textarea' : 'input', 'pnotes-input')
  input.dataset.field = name
  if (!multiline && !choices) input.type = 'text'
  if (choices) {
    for (const [optionValue, optionLabel] of choices) {
      const option = createElement(doc, 'option', '', optionLabel)
      option.value = optionValue
      append(input, option)
    }
  }
  input.value = value || ''
  if (maxLength) input.maxLength = maxLength
  append(wrapper, input)
  return { wrapper, input }
}

function statusLabel(status) {
  return ({ open: '待处理', draft: '草稿', sent: '已发送', resolved: '已修好' })[status] || status || '未标记'
}

function annotationStatusLabel(status) {
  return ({ confirmed: '已确认', open: '待确认', todo: '待办', inferred: '推断' })[status] || status || '常驻说明'
}

function displayTitle(note) {
  return note.title || String(note.detail || '').split('\n').map((line) => line.trim()).find(Boolean)?.slice(0, 80) || note.id
}

function newNoteId() {
  noteSequence += 1
  const random = globalThis.crypto?.randomUUID?.()
  return (random ? `note-${random}` : `note-${Date.now().toString(36)}-${noteSequence.toString(36)}`).slice(0, 64)
}

function splitList(value) {
  return String(value || '').split(',').map((item) => item.trim()).filter(Boolean)
}

function fixNoteMessage(note, scope) {
  const location = [
    note.selector && `selector: ${note.selector}`,
    note.anchorLabel && `元素: ${note.anchorLabel}`,
    note.fallbackText && `元素文字: ${note.fallbackText}`,
    note.state && `state: ${note.state}`,
  ].filter(Boolean).join('；')
  const lines = [
    `〔修复便签 ${note.id}〕请按这条修复便签改当前设计，不要改别的便签。`,
    `- 当前页面文件：${JSON.stringify(`${scope.workspace}/${scope.page}`)}`,
    `- 屏：${note.page}`,
    location ? `- 位置：${location}` : '',
    `- 要改的：${displayTitle(note)}`,
    note.detail ? `- 说明：${String(note.detail).replace(/\n+/gu, ' ')}` : '',
    '',
    '请只处理这条修复请求，不要改动其他页面或便签。改完后预览并验证问题确实消失；用户会在便签面板把此条标为已修好。若无法修复，请说明阻塞原因，不要声称已经完成。',
  ].filter(Boolean).join('\n')
  if (lines.length > MAX_MESSAGE_LENGTH) throw new RangeError('修复便签内容超出当前会话发送上限。')
  return lines
}

const STYLE_TEXT = `
.page-notes, .page-notes * { box-sizing:border-box; min-width:0; }
.page-notes {
  --pn-bg:var(--bg,#f4f6f8); --pn-card:var(--surface,#fff); --pn-soft:var(--surface-muted,#f4f6f8);
  --pn-line:var(--line,#d6dde5); --pn-ink:var(--text,#17202a); --pn-muted:var(--text-muted,#465566);
  --pn-accent:var(--accent,#2458b8); --pn-accent-soft:var(--accent-soft,#e6efff); --pn-good:var(--success,#12663f);
  display:block; width:100%; padding:var(--ds-pad,12px); color:var(--pn-ink); background:var(--pn-bg); overflow-wrap:anywhere;
  font:var(--ds-body,13px)/1.5 var(--font,system-ui,sans-serif);
}
html[data-theme="dark"] .page-notes, .page-notes[data-theme="dark"] { color-scheme:dark; }
.page-notes :is(button,input,textarea,select) { color:inherit; font:inherit; }
.page-notes button { min-width:0; min-height:44px; padding:7px 10px; border:1px solid var(--pn-line); border-radius:8px; background:var(--pn-card); font-weight:600; line-height:1.4; overflow-wrap:anywhere; cursor:pointer; }
.page-notes button:not(:disabled):active { opacity:.75; }
.page-notes button:disabled { cursor:not-allowed; opacity:.5; }
.page-notes :focus-visible { outline:2px solid var(--pn-accent); outline-offset:2px; }
.pnotes-shell, .pnotes-list, .pnotes-editor { display:grid; gap:var(--ds-gap,8px); grid-template-columns:minmax(0,1fr); }
.pnotes-shell { width:min(100%,900px); margin:0 auto; }
.pnotes-head, .pnotes-create, .pnotes-route { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.pnotes-heading p, .pnotes-create p, .pnotes-route p, .pnotes-help { margin:0; color:var(--pn-muted); font-size:12px; }
.pnotes-head-actions, .pnotes-route button, .pnotes-create button { flex:none; }
.page-notes .pnotes-button-primary { border-color:var(--pn-accent); color:var(--on-accent,#fff); background:var(--pn-accent); }
.pnotes-tabs { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:5px; padding-bottom:8px; border-bottom:1px solid var(--pn-line); }
.page-notes .pnotes-tab { padding-inline:3px; background:transparent; border-color:transparent; color:var(--pn-muted); }
.page-notes .pnotes-tab[aria-pressed="true"] { border-color:var(--pn-accent); color:var(--pn-accent); background:var(--pn-accent-soft); }
.pnotes-status { margin:0; color:var(--pn-muted); font-size:12px; }
.pnotes-status[data-tone="error"] { color:var(--danger,#ae3047); }
.pnotes-status[data-tone="success"] { color:var(--pn-good); }
.pnotes-card { padding:10px; border:1px solid var(--pn-line); border-radius:var(--ds-corner,10px); background:var(--pn-card); }
.pnotes-card-head { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; }
.pnotes-card-copy { flex:1; }
.pnotes-card-copy strong { display:block; font-size:14px; }
.pnotes-card-copy small { display:block; margin-top:3px; color:var(--pn-muted); font-size:11px; }
.pnotes-badge { max-width:40%; padding:3px 6px; border-radius:6px; color:var(--pn-muted); background:var(--pn-soft); font-size:11px; }
.pnotes-card-body { margin:6px 0 0; white-space:pre-wrap; }
.pnotes-card-actions { display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; }
.pnotes-card-actions:empty { display:none; }
.page-notes .pnotes-card-actions button { min-height:44px; padding-inline:8px; }
.pnotes-empty { display:grid; gap:4px; padding:8px 0; color:var(--pn-muted); font-size:12px; }
.pnotes-empty strong, .pnotes-route strong { color:var(--pn-ink); font-size:14px; }
.pnotes-editor h3 { margin:0; font-size:14px; }
.pnotes-editor-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
.pnotes-advanced { border-block:1px solid var(--pn-line); }
.pnotes-advanced summary { min-height:44px; padding:12px 0; color:var(--pn-accent); cursor:pointer; font-weight:600; }
.pnotes-advanced[open] { padding-bottom:8px; }
.pnotes-field { display:grid; gap:3px; }
.pnotes-field span { color:var(--pn-muted); font-size:12px; }
.pnotes-field--wide { grid-column:1 / -1; }
.page-notes .pnotes-input { display:block; width:100%; min-height:44px; padding:8px; border:1px solid var(--line-strong,#717d8b); border-radius:8px; color:var(--pn-ink); background:var(--pn-card); }
.page-notes textarea.pnotes-input { min-height:96px; resize:vertical; }
.page-notes .pnotes-input::placeholder { color:var(--pn-muted); }
.pnotes-editor-actions { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:8px; }
.pnotes-editor-actions button { flex:1; }
.pnotes-route { flex-wrap:wrap; }
.pnotes-route p { flex:1 1 220px; }
.page-notes .pnotes-discard { color:var(--danger,#ae3047); }
@media (max-width:520px) {
  .pnotes-editor-grid { grid-template-columns:minmax(0,1fr); }
  .page-notes .pnotes-card-actions button { flex:1 1 auto; }
}
@media (max-width:380px) {
  .page-notes { padding:10px; }
  .pnotes-tabs { gap:4px; }
  .page-notes .pnotes-tab { font-size:12px; }
}
`

export function mount(root, context = {}) {
  if (!root || typeof root.appendChild !== 'function') throw new TypeError('page-notes mount requires a DOM root')
  const doc = root.ownerDocument || globalThis.document
  if (!doc || typeof doc.createElement !== 'function') throw new TypeError('page-notes mount requires a DOM document')

  let disposed = false
  let busy = false
  let currentScope = null
  let storage = null
  let documentState = { revision: null, annotations: [], fixNotes: [] }
  let loadError = ''
  let notice = ''
  let noticeTone = ''
  let tab = 'annotations'
  let editor = null
  let sessionId = typeof context?.sessionId === 'string' ? context.sessionId.trim() : ''
  const chat = context?.aicode?.chat
  const panel = createElement(doc, 'section', 'page-notes')
  panel.setAttribute('aria-label', '页面便签与修复请求')
  const style = createElement(doc, 'style')
  style.textContent = STYLE_TEXT
  append(root, style, panel)

  function setNotice(message, tone = '') {
    notice = message
    noticeTone = tone
  }

  function activeFor(scope) {
    return !disposed && currentScope === scope && sameScope(resolvePageScope(context), scope)
  }

  function currentHostScope(hostContext) {
    return {
      workspace: workspacePath(hostContext?.workspace),
      contextKey: typeof hostContext?.contextKey === 'string' ? hostContext.contextKey.trim() : '',
      page: currentScope?.page || '',
    }
  }

  async function verifyHostScope(scope, verifySession = false) {
    if (disposed || !activeFor(scope)) throw new Error('当前页面已切换或便签面板已卸载，操作已停止。')
    const bridge = context?.aicode
    if (typeof bridge?.context !== 'function') throw new Error('无法核验当前 AiCode 工作区上下文。')
    let hostContext
    try { hostContext = await bridge.context.call(bridge) } catch (error) {
      if (disposed || !activeFor(scope)) throw new Error('当前页面已切换或便签面板已卸载，操作已停止。')
      throw new Error('无法核验当前 AiCode 工作区上下文。', { cause: error })
    }
    if (disposed || !activeFor(scope) || !sameWorkspace(currentHostScope(hostContext), scope)) {
      throw new Error('当前 workspace 或页面已变化，便签操作已停止。')
    }
    if (verifySession) {
      const currentSessionId = typeof hostContext?.sessionId === 'string' ? hostContext.sessionId.trim() : ''
      if (!sessionId || currentSessionId !== sessionId) throw new Error('当前 AiCode 会话无效或已变化，请先回到聊天页选择会话，再打开便签。')
    }
    return hostContext
  }

  function openEditor(kind, id = '') {
    if (disposed || busy || editor) return
    editor = { kind, id, discard: false }
    setNotice('')
    render()
    editor.controls.title.focus?.()
  }

  function cancelEditor(discard = false) {
    if (disposed || !editor) return false
    if (busy) return true
    if (!discard && editor.discard) {
      editor.discard = false
      render()
      panel.querySelector?.('[data-action="cancel-edit"]')?.focus()
      return true
    }
    const dirty = Object.entries(editor.controls).some(([key, input]) => input.value !== editor.initial[key])
    if (!discard && dirty) {
      editor.discard = true
      render()
      panel.querySelector?.('[data-action="continue-edit"]')?.focus()
      return true
    }
    const index = editor.id ? 1 + (editor.kind === 'annotation' ? documentState.annotations
      : documentState.fixNotes.filter((note) => note.status !== 'resolved')).findIndex((note) => note.id === editor.id) : 0
    editor = null
    setNotice('')
    render()
    const actions = panel.querySelectorAll?.('[data-action="add-note"],[data-action="edit"]')
    actions?.[index]?.focus()
    return true
  }

  function render() {
    if (disposed) return
    panel.replaceChildren()
    const shell = createElement(doc, 'div', 'pnotes-shell')
    const header = createElement(doc, 'header', 'pnotes-head')
    const heading = createElement(doc, 'div', 'pnotes-heading')
    const currentPageLabel = currentScope?.page ? `当前页面：${currentScope.page}` : '仅保存到插件私有数据，不会改写项目文件。'
    append(heading, createElement(doc, 'p', '', currentPageLabel))
    const headActions = createElement(doc, 'div', 'pnotes-head-actions')
    if (!editor) addButton(doc, headActions, busy ? '处理中…' : '重新读取', 'reload', () => { void reloadCurrentPage() }).disabled = busy
    append(header, heading, headActions)
    append(shell, header)

    if (!currentScope) {
      const route = createElement(doc, 'div', 'pnotes-route')
      const copy = createElement(doc, 'p', '')
      append(copy, createElement(doc, 'strong', '', '没有可用的当前页面预览。'))
      copy.appendChild(doc.createTextNode(' 请在项目页打开工作区内的 HTML 页面后再使用便签。'))
      append(route, copy)
      if (typeof context?.navigate === 'function') {
        addButton(doc, route, '前往项目页', 'project', () => context.navigate('project'), 'pnotes-button-primary').disabled = busy
      }
      append(shell, route)
      panel.appendChild(shell)
      return
    }

    if (loadError) {
      const error = createElement(doc, 'p', 'pnotes-status', loadError)
      error.setAttribute('role', 'alert')
      error.dataset.tone = 'error'
      append(shell, error)
      panel.appendChild(shell)
      return
    }

    const tabs = createElement(doc, 'nav', 'pnotes-tabs')
    tabs.setAttribute('aria-label', '便签类别')
    const tabItems = [
      ['annotations', `长期说明 · ${documentState.annotations.length}`],
      ['fixes', `修复请求 · ${documentState.fixNotes.filter((note) => note.status !== 'resolved').length}`],
      ['history', `历史 · ${documentState.fixNotes.filter((note) => note.status === 'resolved').length}`],
    ]
    for (const [id, label] of tabItems) {
      const button = addButton(doc, tabs, label, `tab-${id}`, () => {
        if (busy || editor) return
        tab = id
        setNotice('')
        render()
        panel.querySelector?.(`[data-action="tab-${id}"]`)?.focus({ preventScroll: true })
      }, 'pnotes-tab')
      button.setAttribute('aria-pressed', String(tab === id))
      button.disabled = busy || !!loadError
    }
    if (!editor) append(shell, tabs)

    if (notice) {
      const status = createElement(doc, 'p', 'pnotes-status', notice)
      status.setAttribute('role', noticeTone === 'error' ? 'alert' : 'status')
      status.dataset.tone = noticeTone
      append(shell, status)
    }
    if (editor || (busy && !documentState.revision)) {
      if (editor) append(shell, renderEditor())
      panel.appendChild(shell)
      return
    }
    if (tab === 'fixes' && (!sessionId || typeof chat?.sendMessage !== 'function')) {
      const sessionWarning = createElement(doc, 'p', 'pnotes-status', !sessionId
        ? '当前没有可用的 AiCode 会话。可先保存，发送前请返回聊天页选择一个会话。'
        : '当前没有发送接口。可先保存，稍后在支持发送的宿主中打开。')
      sessionWarning.setAttribute('role', 'status')
      sessionWarning.dataset.tone = 'error'
      append(shell, sessionWarning)
    }

    const list = createElement(doc, 'div', 'pnotes-list')
    const sourceNotes = tab === 'annotations' ? documentState.annotations
      : tab === 'history' ? documentState.fixNotes.filter((note) => note.status === 'resolved')
        : documentState.fixNotes.filter((note) => note.status !== 'resolved')
    const kind = tab === 'annotations' ? 'annotation' : 'fix'
    if (tab !== 'history') {
      const create = createElement(doc, 'div', 'pnotes-create')
      append(create, createElement(doc, 'p', '', kind === 'annotation' ? '留给当前页面的规则和说明。' : '先保存，再单独发送给助手。'))
      addButton(doc, create, kind === 'annotation' ? '新增长期说明' : '新增修复请求', 'add-note', () => openEditor(kind), 'pnotes-button-primary').disabled = busy
      append(shell, create)
    }
    for (const note of sourceNotes) {
      const card = createElement(doc, 'article', 'pnotes-card')
      card.dataset.kind = kind
      const cardHead = createElement(doc, 'div', 'pnotes-card-head')
      const copy = createElement(doc, 'div', 'pnotes-card-copy')
      append(copy, createElement(doc, 'strong', '', displayTitle(note)))
      const metadata = [note.id, note.state ? `标签页 ${note.state}` : '', note.selector ? `选择器 ${note.selector}` : ''].filter(Boolean).join(' · ')
      append(copy, createElement(doc, 'small', '', metadata))
      const badge = createElement(doc, 'span', 'pnotes-badge', kind === 'annotation' ? annotationStatusLabel(note.status) : statusLabel(note.status))
      append(cardHead, copy, badge)
      append(card, cardHead)
      if (note.detail && note.detail !== displayTitle(note)) append(card, createElement(doc, 'p', 'pnotes-card-body', note.detail))
      const actions = createElement(doc, 'div', 'pnotes-card-actions')
      if (kind === 'annotation' || note.status !== 'resolved') {
        addButton(doc, actions, '编辑', 'edit', () => openEditor(kind, note.id)).disabled = busy
      }
      if (kind === 'fix' && note.status !== 'resolved') {
        const sendDisabled = busy || !!loadError || note.status === 'sent' || !sessionId || typeof chat?.sendMessage !== 'function'
        const send = addButton(doc, actions, note.status === 'sent' ? '已发送' : '发给助手', 'send-fix', () => { void sendFix(note.id) }, 'pnotes-button-primary')
        send.disabled = sendDisabled
        if (!sessionId) send.setAttribute('aria-label', '不可用：请先返回聊天页选择有效会话')
        else if (typeof chat?.sendMessage !== 'function') send.setAttribute('aria-label', '不可用：当前宿主没有 AiCode 会话发送接口')
        const resolve = addButton(doc, actions, '标为已修好', 'resolve-fix', () => { void resolveFix(note.id) })
        resolve.disabled = busy || !!loadError
      }
      append(card, actions)
      append(list, card)
    }
    if (!sourceNotes.length) {
      const empty = createElement(doc, 'div', 'pnotes-empty')
      const emptyTitle = tab === 'history' ? '还没有已修好的修复便签' : tab === 'fixes' ? '还没有修复请求' : '还没有长期说明'
      append(empty, createElement(doc, 'strong', '', emptyTitle))
      append(empty, createElement(doc, 'span', '', tab === 'history' ? '标为已修好的请求会保留在这里。' : tab === 'fixes' ? '例如：把提交按钮和输入框左侧对齐。' : '例如：第一次进入时默认显示最近 7 天的数据。'))
      append(list, empty)
    }
    append(shell, list)

    append(shell, createElement(doc, 'p', 'pnotes-help', '便签只保存在插件内，不改项目文件。'))
    panel.appendChild(shell)
  }

  function renderEditor() {
    const kind = editor.kind
    const existing = editor.id
      ? (kind === 'annotation' ? documentState.annotations : documentState.fixNotes).find((note) => note.id === editor.id)
      : null
    const form = createElement(doc, 'section', 'pnotes-editor')
    append(form, createElement(doc, 'h3', '', `${existing ? '编辑' : '新增'}${kind === 'annotation' ? '长期说明' : '修复请求'}`))
    const grid = createElement(doc, 'div', 'pnotes-editor-grid')
    const advancedGrid = createElement(doc, 'div', 'pnotes-editor-grid')
    const controls = {}
    const addField = (name, label, value, options = {}, target = grid) => {
      const entry = fieldControl(doc, label, name, editor.controls?.[name]?.value ?? value, options)
      entry.input.disabled = busy || editor.discard
      controls[name] = entry.input
      if (options.wide) entry.wrapper.className = 'pnotes-field pnotes-field--wide'
      append(target, entry.wrapper)
    }
    if (kind === 'annotation') {
      addField('title', '标题（必填）', existing?.title || '', { maxLength: ANNOTATION_LIMITS.title })
      addField('type', '类别', existing?.type || 'rule', {
        choices: [
          ['rule', '规则'], ['state', '页面状态'], ['logic', '交互逻辑'], ['flow', '操作流程'],
          ['metric', '指标与数值'], ['action', '操作'], ['validation', '校验'], ['error', '错误'],
          ['data', '数据'], ['copy', '文案'], ['permission', '权限'],
        ],
      })
      addField('detail', '长期说明', existing?.detail || '', { multiline: true, maxLength: ANNOTATION_LIMITS.detail, wide: true })
      addField('selector', '选择器（可选）', existing?.selector || '', { maxLength: ANNOTATION_LIMITS.selector }, advancedGrid)
      addField('anchorLabel', '元素名称（可选）', existing?.anchorLabel || '', { maxLength: ANNOTATION_LIMITS.anchorLabel }, advancedGrid)
      addField('fallbackText', '元素可见文字（可选）', existing?.fallbackText || '', { maxLength: ANNOTATION_LIMITS.fallbackText }, advancedGrid)
      addField('state', '页面状态（可选）', existing?.state || '', { maxLength: ANNOTATION_LIMITS.state }, advancedGrid)
      addField('source', '来源（可选）', existing?.source || '', { maxLength: ANNOTATION_LIMITS.source }, advancedGrid)
      addField('status', '状态（可选）', existing?.status || '', { maxLength: ANNOTATION_LIMITS.status }, advancedGrid)
      addField('tags', '标签（逗号分隔，可选）', (existing?.tags || []).join(', '), {}, advancedGrid)
      addField('related', '相关便签 id（逗号分隔，可选）', (existing?.related || []).join(', '), { wide: true }, advancedGrid)
    } else {
      addField('title', '标题（可选）', existing?.title || '', { maxLength: FIX_LIMITS.title, wide: true })
      addField('detail', '要修改的内容', existing?.detail || '', { multiline: true, maxLength: FIX_LIMITS.detail, wide: true })
      addField('selector', '选择器（可选）', existing?.selector || '', { maxLength: FIX_LIMITS.selector }, advancedGrid)
      addField('anchorLabel', '元素名称（可选）', existing?.anchorLabel || '', { maxLength: FIX_LIMITS.anchorLabel }, advancedGrid)
      addField('fallbackText', '元素可见文字（可选）', existing?.fallbackText || '', { maxLength: FIX_LIMITS.fallbackText }, advancedGrid)
      addField('state', '页面状态（可选）', existing?.state || '', { maxLength: FIX_LIMITS.state }, advancedGrid)
    }
    controls.title.placeholder = kind === 'fix' ? '例如：按钮没有对齐' : '例如：首次访问的默认状态'
    controls.detail.placeholder = kind === 'fix' ? '说明哪里不对，希望改成什么样' : '补充规则、原因或示例（选填）'
    editor.initial ??= Object.fromEntries(Object.entries(controls).map(([key, input]) => [key, input.value]))
    editor.controls = controls
    append(form, grid)
    if (advancedGrid.children.length) {
      const advanced = createElement(doc, 'details', 'pnotes-advanced')
      advanced.open = !!editor.advanced?.open
      editor.advanced = advanced
      append(advanced, createElement(doc, 'summary', '', '高级可选信息'), advancedGrid)
      append(form, advanced)
    }
    const actions = createElement(doc, 'div', 'pnotes-editor-actions')
    if (editor.discard) {
      const prompt = createElement(doc, 'p', 'pnotes-status', '放弃这次修改？未保存的内容会丢失。')
      prompt.setAttribute('role', 'alert')
      append(form, prompt)
      addButton(doc, actions, '继续编辑', 'continue-edit', () => cancelEditor())
      addButton(doc, actions, '放弃修改', 'discard-edit', () => cancelEditor(true), 'pnotes-discard')
    } else {
      append(form, createElement(doc, 'p', 'pnotes-help', '保存到插件内，不会自动发送或修改项目。'))
      addButton(doc, actions, '取消', 'cancel-edit', () => cancelEditor()).disabled = busy
      addButton(doc, actions, busy ? '保存中…' : '保存便签', 'save-note', () => { void saveEditor(controls) }, 'pnotes-button-primary').disabled = busy
    }
    append(form, actions)
    return form
  }

  async function loadCurrentPage(showLoading = true) {
    if (disposed || busy) return
    currentScope = resolvePageScope(context)
    storage = null
    documentState = { revision: null, annotations: [], fixNotes: [] }
    loadError = ''
    notice = ''
    editor = null
    if (!currentScope) {
      render()
      return
    }
    const scope = currentScope
    busy = true
    try {
      storage = createPageNotesStorage(context, scope, { isActive: () => activeFor(scope) })
      if (showLoading) {
        setNotice('正在读取此页面的便签…')
        render()
      }
      const loaded = await storage.load()
      if (!activeFor(scope)) throw new Error('页面已切换，请重新读取。')
      documentState = loaded
      setNotice('')
    } catch (error) {
      if (!disposed && currentScope === scope) loadError = error instanceof Error ? error.message : '无法读取页面便签。'
    } finally {
      busy = false
    }
    if (!disposed) render()
  }

  async function reloadCurrentPage() {
    if (disposed || busy) return
    await loadCurrentPage(true)
  }

  async function saveEditor(controls) {
    if (disposed || busy || !currentScope || !storage) return
    const scope = currentScope
    const kind = editor?.kind
    const id = editor?.id
    if (!kind) return
    const existing = id ? (kind === 'annotation' ? documentState.annotations : documentState.fixNotes).find((note) => note.id === id) : null
    const nextId = existing?.id || newNoteId()
    const base = existing || { id: nextId, page: scope.page }
    const read = (key) => String(controls[key]?.value || '').trim()
    const candidate = kind === 'annotation'
      ? { ...base, id: nextId, page: scope.page, title: read('title'), type: read('type'), detail: read('detail'), selector: read('selector'), anchorLabel: read('anchorLabel'), fallbackText: read('fallbackText'), state: read('state'), source: read('source'), status: read('status'), tags: splitList(read('tags')), related: splitList(read('related')) }
      : { ...base, id: nextId, page: scope.page, title: read('title'), detail: read('detail'), selector: read('selector'), anchorLabel: read('anchorLabel'), fallbackText: read('fallbackText'), state: read('state'), status: existing?.status || 'open' }
    const parsed = parseNotes([candidate], scope, kind === 'annotation' ? 'annotations' : 'fixNotes')
    if (parsed.errors.length) {
      const missing = kind === 'annotation' ? !candidate.title : !candidate.title && !candidate.detail
      setNotice(missing ? kind === 'annotation' ? '请填写标题。' : '请填写标题或要修改的内容。' : parsed.errors[0], 'error')
      render()
      return
    }
    busy = true
    setNotice('正在保存到插件私有数据…')
    render()
    try {
      await verifyHostScope(scope)
      const next = { ...documentState }
      const listKey = kind === 'annotation' ? 'annotations' : 'fixNotes'
      const index = next[listKey].findIndex((note) => note.id === nextId)
      const saved = parsed.list[0]
      next[listKey] = [...next[listKey]]
      if (index >= 0) next[listKey][index] = saved
      else next[listKey].push(saved)
      const result = await storage.save(next, documentState.revision)
      if (!activeFor(scope)) return
      documentState = result
      editor = null
      setNotice('便签已保存到插件内，没有发送消息。', 'success')
    } catch (error) {
      if (!disposed) setNotice(error instanceof Error ? error.message : '保存失败。', 'error')
    } finally {
      busy = false
      if (!disposed) render()
    }
  }

  async function resolveFix(id) {
    if (disposed || busy || !currentScope || !storage) return
    const scope = currentScope
    const current = documentState.fixNotes.find((note) => note.id === id)
    if (!current || current.status === 'resolved') return
    busy = true
    setNotice('正在保存修复状态…')
    render()
    try {
      await verifyHostScope(scope)
      const next = { ...documentState, fixNotes: documentState.fixNotes.map((note) => note.id === id ? { ...note, status: 'resolved' } : note) }
      documentState = await storage.save(next, documentState.revision)
      if (!activeFor(scope)) return
      tab = 'fixes'
      setNotice('已标为已修好，并保留在历史记录中。', 'success')
    } catch (error) {
      if (!disposed) setNotice(error instanceof Error ? error.message : '保存修复状态失败。', 'error')
    } finally {
      busy = false
      if (!disposed) render()
    }
  }

  async function sendFix(id) {
    if (disposed || busy || !currentScope || !storage) return
    const scope = currentScope
    const existing = documentState.fixNotes.find((note) => note.id === id)
    if (!existing || existing.status === 'resolved' || existing.status === 'sent') return
    if (!sessionId) {
      setNotice('没有检测到当前有效的 AiCode 会话。请从有效会话打开便签面板后再发送；修复请求仍可保存。', 'error')
      render()
      return
    }
    if (typeof chat?.sendMessage !== 'function') {
      setNotice('当前宿主没有可用的 AiCode 会话发送接口。修复请求仍保存在本地插件私有数据中。', 'error')
      render()
      return
    }
    busy = true
    setNotice('正在核验页面、会话和便签修订号…')
    render()
    let accepted = false
    try {
      await verifyHostScope(scope, true)
      const fresh = await storage.load()
      if (!activeFor(scope)) return
      if (fresh.revision !== documentState.revision) {
        documentState = fresh
        setNotice('便签已在其他窗口更改；已重新读取，请核对内容后再发送。', 'error')
        return
      }
      const note = fresh.fixNotes.find((item) => item.id === id)
      if (!note || note.status === 'resolved' || note.status === 'sent') {
        documentState = fresh
        setNotice('这条修复便签已不存在、已修好或已发送，请重新核对。', 'error')
        return
      }
      const message = fixNoteMessage(note, scope)
      await verifyHostScope(scope, true)
      const response = await chat.sendMessage.call(chat, sessionId, message)
      if (disposed || !activeFor(scope)) throw new Error('修复请求可能已送达，但页面已切换或面板已卸载；未更改便签状态，请重新核对会话记录。')
      if (!isRecord(response) || response.accepted !== true
        || (Object.hasOwn(response, 'sessionId') && response.sessionId !== sessionId)) {
        throw new Error('当前 AiCode 会话未明确接受该修复请求；便签保持原状态。')
      }
      accepted = true
      await verifyHostScope(scope, true)
      const next = { ...fresh, fixNotes: fresh.fixNotes.map((item) => item.id === id ? { ...item, status: 'sent' } : item) }
      documentState = await storage.save(next, fresh.revision)
      setNotice('会话已接受修复请求，便签已标为已发送。', 'success')
    } catch (error) {
      if (!disposed) setNotice(accepted
        ? `会话已接受消息，但 sent 状态保存失败：${error instanceof Error ? error.message : '请重新读取核对。'}`
        : error instanceof Error ? error.message : '修复请求未发送。', 'error')
    } finally {
      busy = false
      if (!disposed) render()
    }
  }

  const unregisterBack = typeof context.registerSystemBackHandler === 'function'
    ? context.registerSystemBackHandler(() => cancelEditor()) : null
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && cancelEditor()) event.stopPropagation?.()
  })
  void loadCurrentPage(true)
  return () => {
    if (disposed) return
    disposed = true
    try { unregisterBack?.() } catch {}
    panel.remove()
    style.remove()
  }
}

export default mount
