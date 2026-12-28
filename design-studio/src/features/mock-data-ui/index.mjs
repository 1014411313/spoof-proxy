import {
  MAX_DEPTH, MAX_FIELDS, MAX_TEXT_LENGTH, MAX_KEY_LENGTH, MAX_ARRAY_ITEMS,
  FORBIDDEN_KEYS, cloneData, isRecord, mockObject,
} from './data.mjs'

const MISSING = Symbol('mock-data-missing')
const EXAMPLE = JSON.stringify({ 标题: '周末去哪里', 名额: 12, 开放报名: true, 活动: ['城市漫步', '湖边野餐'] })
let mountSequence = 0

const STYLE_TEXT = `
.mock-data-ui, .mock-data-ui * { box-sizing: border-box; min-width: 0; }
.mock-data-ui {
  --mdu-card: var(--surface,#fff);
  --mdu-line: var(--line,#d6dde5);
  --mdu-ink: var(--text,#17202a);
  --mdu-muted: var(--text-muted,#465566);
  --mdu-accent: var(--accent,#2458b8);
  --mdu-danger: var(--danger,#ae3047);
  display: block; width: 100%; color: var(--mdu-ink); background: var(--bg,#f4f6f8);
  font: var(--ds-body,13px)/1.5 var(--font,system-ui,sans-serif); overflow-wrap: anywhere;
}
.mock-data-ui [hidden] { display: none !important; }
.mock-data-ui__shell, .mock-data-ui__tree, .mock-data-ui__paste, .mock-data-ui__item, .mock-data-ui__confirm {
  display: grid; gap: var(--ds-gap,8px); grid-template-columns: minmax(0,1fr);
}
.mock-data-ui__shell { width: min(100%,900px); margin: 0 auto; padding: var(--ds-pad,12px); }
.mock-data-ui__title { margin: 0; font-size: 14px; }
.mock-data-ui__description, .mock-data-ui__description-small, .mock-data-ui__status, .mock-data-ui__empty { margin: 0; color: var(--mdu-muted); font-size: 12px; }
.mock-data-ui__status[data-tone="error"], .mock-data-ui__field [data-validation="true"] { color: var(--mdu-danger); }
.mock-data-ui__status[data-tone="success"] { color: var(--success,#12663f); }
.mock-data-ui__group, .mock-data-ui__preview { padding: 0 10px; border-radius: var(--ds-corner,10px); background: var(--mdu-card); border: 1px solid var(--mdu-line); }
.mock-data-ui__group[open], .mock-data-ui__preview[open] { padding-bottom: 8px; }
.mock-data-ui summary { display: flex; align-items: center; gap: 8px; min-height: 44px; list-style: none; cursor: pointer; font-weight: 600; }
.mock-data-ui summary::-webkit-details-marker { display: none; }
.mock-data-ui summary::before { content: ""; width: 7px; height: 7px; flex: none; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(-45deg); color: var(--mdu-accent); }
.mock-data-ui details[open] > summary::before { transform: rotate(45deg); }
.mock-data-ui__group-name { flex: 1; }
.mock-data-ui__group-meta { color: var(--mdu-muted); font-size: 12px; font-weight: 500; white-space: nowrap; }
.mock-data-ui__children { display: grid; grid-template-columns: minmax(0,1fr); gap: 6px; }
.mock-data-ui__children .mock-data-ui__group { padding: 0; border: 0; border-radius: 0; border-top: 1px solid var(--mdu-line); }
.mock-data-ui__children .mock-data-ui__children { padding-left: 6px; border-left: 2px solid var(--mdu-line); }
.mock-data-ui__field { display: grid; gap: 4px; grid-template-columns: minmax(0,1fr); padding-block: 3px; }
.mock-data-ui__field-head, .mock-data-ui__item-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 5px; }
.mock-data-ui__label { font-weight: 600; }
.mock-data-ui__input, .mock-data-ui__textarea { display: block; width: 100%; min-height: 44px; border: 1px solid var(--line-strong,#717d8b); border-radius: 8px; padding: 9px; color: var(--mdu-ink); background: var(--surface-muted,#f4f6f8); font: inherit; }
.mock-data-ui__textarea { resize: vertical; }
.mock-data-ui :focus-visible { outline: 2px solid var(--mdu-accent); outline-offset: 2px; }
.mock-data-ui [aria-invalid="true"] { border-color: var(--mdu-danger); }
.mock-data-ui__switch-row { display: flex; align-items: center; gap: 8px; min-height: 44px; }
.mock-data-ui__switch { position: relative; width: 48px; height: 44px; flex: none; border: 0; padding: 0; background: transparent; cursor: pointer; }
.mock-data-ui__switch::before { position: absolute; top: 10px; left: 2px; width: 44px; height: 24px; border: 1px solid var(--line-strong,#717d8b); border-radius: 999px; background: var(--surface-muted,#f4f6f8); content: ""; }
.mock-data-ui__switch::after { position: absolute; top: 14px; left: 6px; width: 16px; height: 16px; border-radius: 50%; background: var(--mdu-muted); content: ""; }
.mock-data-ui__switch[aria-checked="true"]::before { border-color: var(--mdu-accent); background: var(--mdu-accent); }
.mock-data-ui__switch[aria-checked="true"]::after { left: 26px; background: var(--on-accent,#fff); }
.mock-data-ui__switch-value { color: var(--mdu-muted); }
.mock-data-ui__actions, .mock-data-ui__source, .mock-data-ui__confirm-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.mock-data-ui__button { flex: 1 1 auto; display: inline-flex; align-items: center; justify-content: center; min-height: 44px; border: 1px solid var(--mdu-line); border-radius: 8px; padding: 6px 8px; color: var(--mdu-ink); background: var(--mdu-card); cursor: pointer; font: inherit; font-weight: 600; text-align: center; overflow-wrap: anywhere; }
.mock-data-ui__button--primary { border-color: var(--mdu-accent); color: var(--on-accent,#fff); background: var(--mdu-accent); }
.mock-data-ui__button--danger { color: var(--mdu-danger); }
.mock-data-ui button:disabled { cursor: not-allowed; opacity: .5; }
.mock-data-ui :is(button:not(:disabled),summary):active { opacity: .75; }
.mock-data-ui__item-label { font-weight: 600; }
.mock-data-ui__item-head .mock-data-ui__button { flex: none; min-width: 44px; }
.mock-data-ui__confirm { padding: 10px; border: 1px solid var(--mdu-accent); border-radius: 10px; background: var(--mdu-card); }
.mock-data-ui__confirm p { margin: 0; }
.mock-data-ui__paste textarea, .mock-data-ui__json { font: 12px/1.6 ui-monospace, monospace; overflow-wrap: anywhere; }
.mock-data-ui__json { margin: 0; padding: 8px; max-height: 16rem; white-space: pre-wrap; overflow: auto; border-radius: 8px; background: var(--surface-muted,#f4f6f8); }
@media (max-width: 360px) {
  .mock-data-ui__shell { padding: 10px; }
  .mock-data-ui__source .mock-data-ui__button { padding-inline: 4px; }
}
`

function createElement(document, tag, className = '', text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined && text !== null) node.textContent = String(text)
  return node
}

function append(parent, ...children) {
  for (const child of children) if (child) parent.appendChild(child)
  return parent
}

function boundedText(value, maximum = MAX_TEXT_LENGTH) {
  return String(value ?? '').slice(0, maximum)
}

function sameData(left, right) {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right)
      && left.length === right.length
      && left.every((value, index) => sameData(value, right[index]))
  }
  if (!isRecord(left) || !isRecord(right)) return false
  const leftKeys = Object.keys(left).sort()
  const rightKeys = Object.keys(right).sort()
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key, index) => key === rightKeys[index] && sameData(left[key], right[key]))
}

function hasAt(value, path) {
  let cursor = value
  for (const key of path) {
    if ((Array.isArray(cursor) && (!Number.isInteger(key) || key < 0 || key >= cursor.length))
      || (!Array.isArray(cursor) && (!isRecord(cursor) || !Object.prototype.hasOwnProperty.call(cursor, key)))) return false
    cursor = cursor[key]
  }
  return true
}

function getAt(value, path) {
  let cursor = value
  for (const key of path) cursor = cursor?.[key]
  return cursor
}

function updateAt(value, path, nextValue, remove = false) {
  if (!path.length) return remove ? undefined : cloneData(nextValue)
  const result = cloneData(value)
  let parent = result
  for (let index = 0; index < path.length - 1; index += 1) parent = parent[path[index]]
  const key = path[path.length - 1]
  if (Array.isArray(parent)) {
    if (!Number.isInteger(key) || key < 0 || key >= parent.length) throw new RangeError('列表位置已变化，请重试。')
    if (remove) parent.splice(key, 1)
    else parent[key] = cloneData(nextValue)
  } else if (isRecord(parent)) {
    if (remove) delete parent[key]
    else Object.defineProperty(parent, key, { value: cloneData(nextValue), enumerable: true, configurable: true, writable: true })
  } else {
    throw new TypeError('无法更新此数据位置。')
  }
  return result
}

function insertAt(value, path, index, item) {
  const result = cloneData(value)
  const list = getAt(result, path)
  if (!Array.isArray(list) || list.length >= MAX_ARRAY_ITEMS) throw new RangeError(`列表最多包含 ${MAX_ARRAY_ITEMS} 项。`)
  list.splice(Math.max(0, Math.min(index, list.length)), 0, cloneData(item))
  return result
}

function normalizeState(context, current) {
  const supplied = typeof context.getState === 'function' ? context.getState() : context.state
  const source = isRecord(supplied) ? supplied : context
  const hasData = Object.prototype.hasOwnProperty.call(source, 'data')
    || Object.prototype.hasOwnProperty.call(source, 'currentData')
  const rawData = Object.prototype.hasOwnProperty.call(source, 'data') ? source.data : source.currentData
  const rawInitial = Object.prototype.hasOwnProperty.call(source, 'initial') ? source.initial : source.initialData
  const data = hasData ? cloneData(rawData) : current?.data ?? {}
  const initial = rawInitial !== undefined ? cloneData(rawInitial) : current?.initial ?? cloneData(data)
  return {
    data,
    initial,
    hasData,
    schema: source.schema ?? context.schema ?? current?.schema ?? {},
    status: typeof source.status === 'string' ? source.status : (hasData ? 'ready' : 'empty'),
    error: typeof source.error === 'string' ? boundedText(source.error, 500) : '',
    disabled: source.disabled === true || context.disabled === true,
    revision: source.revision,
  }
}

function schemaProperties(schema) {
  return isRecord(schema?.properties) ? schema.properties : {}
}

function schemaType(schema) {
  if (typeof schema?.type === 'string') return schema.type
  if (Array.isArray(schema?.type)) return schema.type.find((type) => type !== 'null') || ''
  return ''
}

function schemaLabel(schema, fallback) {
  return typeof schema?.title === 'string' && schema.title.trim() ? boundedText(schema.title.trim(), 120) : boundedText(fallback, 120)
}

function schemaDescription(schema) {
  return typeof schema?.description === 'string' ? boundedText(schema.description, 300) : ''
}

function schemaDefault(schema, depth = 0) {
  if (depth > MAX_DEPTH) return null
  if (Object.prototype.hasOwnProperty.call(schema || {}, 'default')) {
    try { return cloneData(schema.default) } catch { return null }
  }
  const type = schemaType(schema)
  if (type === 'object') {
    const result = {}
    for (const [key, child] of Object.entries(schemaProperties(schema)).slice(0, MAX_FIELDS)) {
      if (FORBIDDEN_KEYS.has(key) || key.length > MAX_KEY_LENGTH) continue
      Object.defineProperty(result, key, { value: schemaDefault(child, depth + 1), enumerable: true, configurable: true, writable: true })
    }
    return result
  }
  if (type === 'array') return []
  if (type === 'string') return ''
  if (type === 'number' || type === 'integer') return 0
  if (type === 'boolean') return false
  return null
}

function itemSchema(schema) {
  return isRecord(schema?.items) ? schema.items : {}
}

function formatPrimitive(value) {
  if (value === null) return '空值'
  if (typeof value === 'boolean') return value ? '开启' : '关闭'
  return String(value)
}

function isSupportedPrimitive(value) {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}

export function mount(root, context = {}) {
  if (!root || typeof root.appendChild !== 'function') throw new TypeError('mount(root, context) requires a DOM root.')
  const document = root.ownerDocument || globalThis.document
  if (!document) throw new TypeError('A DOM document is required to mount mock data UI.')
  const options = isRecord(context) ? context : {}
  const callbacks = isRecord(options.callbacks) ? options.callbacks : {}
  const instanceId = ++mountSequence
  const onChange = callbacks.onChange
  const onSaveInitial = callbacks.onSaveInitial
  const onApplyMockPreview = callbacks.onApplyMockPreview
  const panel = options.mockPanel
  const onSaveDraft = callbacks.onSaveDraft
  let pasted = ''
  let pasteOpen = false
  let unsavedPaste = false
  let origin = ''
  const groups = new Map()
  const controlsByAction = new Map()
  let snapshot
  let stateError = ''
  let disposed = false
  let pending = false
  let confirmation = ''
  let message = ''
  let messageTone = ''
  let appliedSnapshot = null
  const canApply = panel && typeof onApplyMockPreview === 'function'
  let unsubscribe = null

  try {
    snapshot = normalizeState(options)
  } catch (error) {
    snapshot = { data: {}, initial: {}, schema: options.schema || {}, hasData: false, status: 'error', error: '', disabled: true }
    stateError = error instanceof Error ? error.message : '无法读取模拟数据。'
  }

  if (canApply && snapshot.hasData && typeof callbacks.getAppliedMockData === 'function') {
    try {
      const applied = callbacks.getAppliedMockData()
      if (applied != null) {
        appliedSnapshot = mockObject(applied)
        if (sameData(appliedSnapshot, snapshot.data)) origin = 'applied'
      }
    } catch {}
  }

  const wrapper = createElement(document, 'section', 'mock-data-ui')
  wrapper.setAttribute('aria-label', boundedText(options.title || '模拟数据编辑', 120))
  const style = createElement(document, 'style', '', STYLE_TEXT)
  const shell = createElement(document, 'div', 'mock-data-ui__shell')
  append(wrapper, style, shell)
  root.appendChild(wrapper)

  const setMessage = (text, tone = '') => {
    message = text
    messageTone = tone
  }

  const setSnapshot = (next) => {
    try {
      snapshot = normalizeState({ state: next, schema: options.schema, disabled: options.disabled }, snapshot)
      stateError = ''
    } catch (error) {
      stateError = error instanceof Error ? error.message : '无法读取模拟数据。'
    }
    confirmation = ''
    render()
  }

  const invokeChange = (nextData, meta) => {
    if (disposed || pending || snapshot.disabled || typeof onChange !== 'function') return
    confirmation = ''
    const previous = snapshot
    try {
      snapshot = { ...snapshot, data: cloneData(nextData), hasData: true, status: 'ready' }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '数据不符合限制。', 'error')
      render()
      return
    }
    pending = true
    setMessage(panel ? '正在更新预览…' : '正在同步修改…')
    render()
    Promise.resolve()
      .then(() => !disposed && onChange.call(callbacks, cloneData(snapshot.data), { ...meta, revision: snapshot.revision }))
      .then((result) => {
        if (disposed) return
        if (isRecord(result) && (Object.prototype.hasOwnProperty.call(result, 'data') || Object.prototype.hasOwnProperty.call(result, 'currentData'))) {
          snapshot = normalizeState({ ...options, state: result }, snapshot)
        }
        pending = false
        setMessage(canApply && !sameData(appliedSnapshot, snapshot.data)
          ? '修改已留在面板。点「应用到整组预览」同步到其他页面。'
          : panel ? '面板预览已更新，原文件未修改。' : '修改已提交。', 'success')
        render()
      })
      .catch((error) => {
        if (disposed) return
        snapshot = previous
        pending = false
        setMessage(error instanceof Error ? `修改未完成：${error.message}` : '修改未完成，请重试。', 'error')
        render()
      })
  }

  const button = (label, className, action, disabled = false, ariaLabel = '') => {
    const node = createElement(document, 'button', `mock-data-ui__button${className ? ` ${className}` : ''}`, label)
    node.type = 'button'
    node.disabled = !!disabled || pending || snapshot.disabled
    if (ariaLabel) node.setAttribute('aria-label', ariaLabel)
    if (typeof action === 'function' && !node.disabled) node.addEventListener('click', action)
    return node
  }

  const sourceButton = (key, label, className, disabled) => {
    const control = button(label, className, () => loadData(key), disabled)
    controlsByAction.set(key, control)
    return control
  }

  const applyPreview = (reset = false) => {
    if (disposed || pending || snapshot.disabled || !snapshot.hasData || typeof onApplyMockPreview !== 'function') return
    if (reset && !appliedSnapshot) return
    confirmation = ''
    pending = true
    setMessage(reset ? '正在还原预览数据…' : '正在应用到整组预览…')
    render()
    try {
      const value = reset ? null : cloneData(snapshot.data)
      const result = onApplyMockPreview.call(callbacks, value)
      if (result && typeof result.then === 'function') throw new TypeError('预览应用回调必须同步返回结果。')
      if (!isRecord(result) || !Number.isSafeInteger(result.bindings) || result.bindings < 0
        || !Number.isSafeInteger(result.screens) || result.screens < 1 || result.screens > 100
        || !Array.isArray(result.warnings) || result.warnings.length > 20
        || result.warnings.some((warning) => typeof warning !== 'string' || warning.length > 500)) {
        throw new TypeError('预览应用未返回有效的安全结果。')
      }
      appliedSnapshot = reset ? null : cloneData(snapshot.data)
      const detail = result.warnings.length ? ` 有部分绑定未处理：${result.warnings.join(' ')}` : ''
      setMessage(reset
        ? `已还原 ${result.screens} 个预览页面。${detail}`
        : `已应用到 ${result.screens} 个预览页面，${result.bindings} 条数据绑定生效。${detail}`,
      result.warnings.length ? 'error' : 'success')
    } catch (error) {
      setMessage(error instanceof Error ? `预览未更新：${error.message}` : '预览未更新，请重试。', 'error')
    }
    pending = false
    render()
  }

  const watchGroup = (group, key, initial) => {
    group.open = groups.get(key) ?? initial
    group.addEventListener('toggle', () => {
      if (shell.contains?.(group)) groups.set(key, group.open)
    })
  }

  const restoreValue = (path) => {
    if (!hasAt(snapshot.initial, path)) return
    let next
    try {
      const currentExists = hasAt(snapshot.data, path)
      const parentPath = path.slice(0, -1)
      const parent = getAt(snapshot.data, parentPath)
      const key = path[path.length - 1]
      if (!currentExists && Array.isArray(parent) && typeof key === 'number') {
        next = insertAt(snapshot.data, parentPath, key, getAt(snapshot.initial, path))
      } else next = updateAt(snapshot.data, path, getAt(snapshot.initial, path))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '无法恢复此字段。', 'error')
      render()
      return
    }
    invokeChange(next, { action: 'restore-item', path: [...path] })
  }

  const renderPrimitive = (path, label, value, schema, missing = false, arrayItem = false) => {
    const controlId = `mdu-${instanceId}-${encodeURIComponent(JSON.stringify(path))}`
    const field = createElement(document, 'div', 'mock-data-ui__field')
    const head = createElement(document, 'div', 'mock-data-ui__field-head')
    const labelNode = createElement(document, 'label', 'mock-data-ui__label', schemaLabel(schema, label))
    const description = schemaDescription(schema)
    if (description) labelNode.setAttribute('title', description)
    append(head, labelNode)
    field.appendChild(head)
    if (description) {
      const hint = createElement(document, 'p', 'mock-data-ui__description-small', description)
      hint.id = `mdu-description-${controlId}`
      field.appendChild(hint)
    }
    if (missing) {
      field.appendChild(createElement(document, 'p', 'mock-data-ui__description-small', arrayItem ? '此列表位置当前不存在；可恢复整个列表。' : '此字段当前不存在。'))
      if (arrayItem) return field
      if (hasAt(snapshot.initial, path)) {
        field.appendChild(button('恢复初始值', '', () => restoreValue(path), typeof onChange !== 'function'))
      } else {
        const addValue = schemaDefault(schema)
        field.appendChild(button('添加字段', '', () => {
          try { invokeChange(updateAt(snapshot.data, path, addValue), { action: 'field-add', path: [...path] }) } catch (error) { setMessage(error instanceof Error ? error.message : '无法添加此字段。', 'error'); render() }
        }, typeof onChange !== 'function'))
      }
      return field
    }
    if (typeof value === 'boolean') {
      const row = createElement(document, 'div', 'mock-data-ui__switch-row')
      const toggle = createElement(document, 'button', 'mock-data-ui__switch')
      toggle.type = 'button'
      toggle.id = controlId
      labelNode.htmlFor = controlId
      toggle.setAttribute('role', 'switch')
      toggle.setAttribute('aria-checked', String(value))
      toggle.setAttribute('aria-label', schemaLabel(schema, label))
      toggle.disabled = pending || snapshot.disabled || typeof onChange !== 'function'
      if (!toggle.disabled) toggle.addEventListener('click', () => {
        try { invokeChange(updateAt(snapshot.data, path, !value), { action: 'edit', path: [...path] }) } catch (error) { setMessage(error.message, 'error'); render() }
      })
      append(row, toggle, createElement(document, 'span', 'mock-data-ui__switch-value', value ? '开启' : '关闭'))
      field.appendChild(row)
    } else if (typeof value === 'string' || typeof value === 'number') {
      const input = createElement(document, typeof value === 'string' ? 'textarea' : 'input', typeof value === 'string' ? 'mock-data-ui__textarea' : 'mock-data-ui__input')
      input.id = controlId
      labelNode.htmlFor = controlId
      if (typeof value === 'number') {
        input.type = 'number'
        input.step = 'any'
        input.inputMode = 'decimal'
      } else {
        input.maxLength = MAX_TEXT_LENGTH
        input.rows = value.length > 28 || value.includes('\n') ? 3 : 1
      }
      input.value = String(value)
      input.setAttribute('aria-label', schemaLabel(schema, label))
      const descriptionId = description ? `mdu-description-${controlId}` : ''
      const errorId = `mdu-error-${controlId}`
      input.setAttribute('aria-describedby', [descriptionId, errorId].filter(Boolean).join(' '))
      const validation = createElement(document, 'p', 'mock-data-ui__description-small')
      validation.id = errorId
      validation.dataset.validation = 'true'
      validation.hidden = true
      validation.setAttribute('aria-live', 'polite')
      field.appendChild(validation)
      input.disabled = pending || snapshot.disabled || typeof onChange !== 'function'
      let submitted = false
      const commit = () => {
        const raw = String(input.value)
        if (submitted || raw === String(value)) return
        if (typeof value === 'string' && raw.length > MAX_TEXT_LENGTH) {
          input.setAttribute('aria-invalid', 'true')
          validation.hidden = false
          validation.textContent = `文本长度不能超过 ${MAX_TEXT_LENGTH} 个字符。`
          setMessage(validation.textContent, 'error')
          return
        }
        let nextValue = raw
        if (typeof value === 'number') {
          nextValue = Number(raw)
          if (!raw.trim() || !Number.isFinite(nextValue)) {
            input.setAttribute('aria-invalid', 'true')
            validation.hidden = false
            validation.textContent = '请输入有效数字。'
            setMessage(validation.textContent, 'error')
            return
          }
          if (schemaType(schema) === 'integer' && !Number.isInteger(nextValue)) {
            input.setAttribute('aria-invalid', 'true')
            validation.hidden = false
            validation.textContent = '此字段需要整数。'
            setMessage(validation.textContent, 'error')
            return
          }
        }
        input.removeAttribute('aria-invalid')
        validation.hidden = true
        validation.textContent = ''
        submitted = true
        try { invokeChange(updateAt(snapshot.data, path, nextValue), { action: 'edit', path: [...path] }) } catch (error) { setMessage(error instanceof Error ? error.message : '无法更新此字段。', 'error'); render() }
      }
      input.addEventListener('change', commit)
      input.addEventListener('blur', commit)
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && typeof value === 'number') input.blur()
        if (event.key === 'Escape') {
          input.value = String(value)
          input.removeAttribute('aria-invalid')
          input.blur()
        }
      })
      field.appendChild(input)
    } else {
      field.appendChild(createElement(document, 'p', 'mock-data-ui__description-small', formatPrimitive(value)))
    }
    const initialExists = hasAt(snapshot.initial, path)
    const changed = !initialExists || !sameData(value, getAt(snapshot.initial, path))
    if (changed && initialExists) field.appendChild(button('恢复此项', '', () => restoreValue(path)))
    return field
  }

  let renderedFields = 0
  let limitReached = false
  const renderNode = (path, label, value, schema, depth, missing = false, arrayItem = false) => {
    renderedFields += 1
    if (renderedFields > MAX_FIELDS || depth > MAX_DEPTH) {
      limitReached = true
      return null
    }
    if (missing || isSupportedPrimitive(value) || value === null) return renderPrimitive(path, label, value, schema, missing, arrayItem)
    if (!Array.isArray(value) && !isRecord(value)) {
      return renderPrimitive(path, label, String(value ?? ''), schema, false)
    }

    const group = createElement(document, 'details', 'mock-data-ui__group')
    watchGroup(group, JSON.stringify(path), depth < 1 || arrayItem)
    const summary = createElement(document, 'summary')
    const summaryLabel = createElement(document, 'span', 'mock-data-ui__group-name', schemaLabel(schema, label))
    const meta = createElement(document, 'span', 'mock-data-ui__group-meta')
    meta.textContent = Array.isArray(value) ? `${value.length} 项` : `${Object.keys(value).length} 个字段`
    append(summary, summaryLabel, meta)
    group.appendChild(summary)
    const children = createElement(document, 'div', 'mock-data-ui__children')
    const childSchema = Array.isArray(value) ? itemSchema(schema) : schemaProperties(schema)
    const originalExists = hasAt(snapshot.initial, path)
    if (path.length > 0 && originalExists && !sameData(value, getAt(snapshot.initial, path))) {
      children.appendChild(button('恢复此组', '', () => restoreValue(path), typeof onChange !== 'function'))
    }

    if (Array.isArray(value)) {
      const initialList = hasAt(snapshot.initial, path) && Array.isArray(getAt(snapshot.initial, path)) ? getAt(snapshot.initial, path) : []
      const count = Math.max(value.length, initialList.length)
      let index = 0
      for (; index < count && renderedFields < MAX_FIELDS; index += 1) {
        const itemPath = [...path, index]
        const itemExists = index < value.length
        const itemValue = itemExists ? value[index] : MISSING
        const itemCard = createElement(document, 'div', 'mock-data-ui__item')
        const itemHead = createElement(document, 'div', 'mock-data-ui__item-head')
        append(itemHead, createElement(document, 'span', 'mock-data-ui__item-label', `第 ${index + 1} 项`))
        if (itemExists) itemHead.appendChild(button('删除', 'mock-data-ui__button--danger', () => {
          try { invokeChange(updateAt(snapshot.data, itemPath, undefined, true), { action: 'list-delete', path: [...path], index }) } catch (error) { setMessage(error.message, 'error'); render() }
        }, typeof onChange !== 'function', `删除第 ${index + 1} 项`))
        itemCard.appendChild(itemHead)
        const item = renderNode(itemPath, `第 ${index + 1} 项`, itemValue, childSchema, depth + 1, !itemExists, true)
        append(itemCard, item)
        children.appendChild(itemCard)
      }
      if (index < count) limitReached = true
      const add = button('添加列表项', '', () => {
        const seed = value.length ? cloneData(value[value.length - 1]) : schemaDefault(childSchema)
        try { invokeChange(updateAt(snapshot.data, path, [...value, cloneData(seed)]), { action: 'list-add', path: [...path] }) } catch (error) { setMessage(error.message, 'error'); render() }
      }, value.length >= MAX_ARRAY_ITEMS || typeof onChange !== 'function')
      children.appendChild(add)
    } else {
      const initialObject = hasAt(snapshot.initial, path) && isRecord(getAt(snapshot.initial, path)) ? getAt(snapshot.initial, path) : {}
      const propertySchemas = schemaProperties(schema)
      const keys = [...new Set([...Object.keys(value), ...Object.keys(initialObject), ...Object.keys(propertySchemas)])]
      for (const key of keys) {
        if (FORBIDDEN_KEYS.has(key) || key.length > MAX_KEY_LENGTH) continue
        if (renderedFields >= MAX_FIELDS) { limitReached = true; break }
        const exists = Object.prototype.hasOwnProperty.call(value, key)
        const childValue = exists ? value[key] : MISSING
        const node = renderNode([...path, key], key, childValue, propertySchemas[key] || {}, depth + 1, !exists, false)
        append(children, node)
      }
      if (!keys.length) children.appendChild(createElement(document, 'p', 'mock-data-ui__empty', '此对象暂无字段。'))
    }
    group.appendChild(children)
    return group
  }

  const loaders = {
    sample: [callbacks.onPaste, '正在准备示例…', '示例已载入。点字段修改，原文件不会改变。'],
    source: [callbacks.onLoadSource, '正在读取同目录的 mock.json…', '已加载同目录的 mock.json。'],
    draft: [callbacks.onLoadDraft, '正在读取私有草稿…', '已打开此页面的私有草稿。'],
    paste: [callbacks.onPaste, '正在检查 JSON…', '已加载粘贴的数据，尚未保存。'],
  }

  const loadData = async (action, confirmed = false) => {
    const [load, loading, success] = loaders[action]
    if (disposed || pending || snapshot.disabled || typeof load !== 'function') return
    if (!confirmed && (unsavedPaste || !sameData(snapshot.data, snapshot.initial))) {
      confirmation = action
      render()
      return
    }
    confirmation = ''
    pending = true
    setMessage(loading)
    render()
    try {
      const result = action === 'paste' ? await load(pasted) : action === 'sample' ? await load(EXAMPLE) : await load()
      if (disposed) return
      const data = mockObject(result)
      snapshot = normalizeState({ state: { data, initial: data, status: 'ready' } })
      origin = action
      groups.clear()
      unsavedPaste = action === 'paste' || action === 'sample'
      if (action === 'paste') pasted = ''
      pasteOpen = false
      setMessage(success, 'success')
    } catch (error) {
      if (disposed) return
      setMessage(error instanceof Error ? error.message : '加载失败，请重试。', 'error')
    }
    pending = false
    render()
  }

  const renderSources = () => {
    const available = typeof callbacks.onLoadSource === 'function'
    const canPaste = typeof callbacks.onPaste === 'function'
    const loadedFrom = { sample: '试用示例', paste: '手动粘贴', draft: '私有草稿', applied: '整组预览' }[origin]
    const source = (loadedFrom || available) ? `当前来源：${loadedFrom || panel.source}` : canPaste
      ? '没有可读取的网页。可试用示例，或手动粘贴 JSON。' : '没有可读取的网页，请先从项目中打开一个页面。'
    const actions = createElement(document, 'div', 'mock-data-ui__source')
    const primary = 'mock-data-ui__button--primary'
    if (canPaste) append(actions, sourceButton('sample', '试用示例', snapshot.hasData ? '' : primary))
    append(actions,
      sourceButton('source', '加载同目录数据', !snapshot.hasData && !canPaste ? primary : '', !available),
      sourceButton('draft', '打开私有草稿', '', typeof callbacks.onLoadDraft !== 'function'),
    )
    const group = createElement(document, 'details', 'mock-data-ui__group')
    group.open = pasteOpen
    group.addEventListener('toggle', () => { if (group.parentNode === shell) pasteOpen = group.open })
    const area = createElement(document, 'div', 'mock-data-ui__paste')
    const input = createElement(document, 'textarea', 'mock-data-ui__textarea')
    input.setAttribute('aria-label', '粘贴 JSON 对象')
    input.placeholder = '{"标题":"示例","数量":3}'
    input.rows = 5
    input.spellcheck = false
    input.value = pasted
    input.disabled = pending || snapshot.disabled || !canPaste
    input.addEventListener('input', () => { pasted = input.value; pasteOpen = true })
    append(area, input, sourceButton('paste', '载入粘贴内容', '', !canPaste))
    append(group, createElement(document, 'summary', '', '手动粘贴 JSON'), area)
    append(shell, actions, createElement(document, 'p', 'mock-data-ui__description', source), canPaste ? group : null)
    if (!available || typeof callbacks.onLoadDraft !== 'function') {
      shell.appendChild(createElement(document, 'p', 'mock-data-ui__description-small', '读取项目数据和草稿需要先在项目页打开网页，并使用支持读取的宿主。'))
    }
    if (snapshot.hasData && typeof onSaveDraft !== 'function') {
      shell.appendChild(createElement(document, 'p', 'mock-data-ui__description-small', '私有草稿保存不可用，可从 JSON 预览中复制数据。'))
    }
  }

  const closeConfirmation = () => {
    if (!confirmation || disposed) return false
    const key = confirmation
    confirmation = ''
    render()
    controlsByAction.get(key)?.focus?.()
    return true
  }

  const confirmAction = () => {
    if (disposed || pending || snapshot.disabled) return
    const action = confirmation
    confirmation = ''
    if (Object.hasOwn(loaders, action)) {
      void loadData(action, true)
      return
    }
    if (action === 'restore-all') {
      try { invokeChange(cloneData(snapshot.initial), { action: 'restore-all', path: [] }) } catch (error) { setMessage(error.message, 'error'); render() }
      return
    }
    const save = panel ? onSaveDraft : onSaveInitial
    if (action === 'save' && typeof save === 'function') {
      const data = cloneData(snapshot.data)
      pending = true
      setMessage(panel ? '正在保存私有草稿…' : '正在保存初始数据…')
      render()
      Promise.resolve()
        .then(() => !disposed && save.call(callbacks, data, panel ? { confirmed: true } : { revision: snapshot.revision }))
        .then(() => {
          if (disposed) return
          pending = false
          snapshot = { ...snapshot, initial: cloneData(data) }
          unsavedPaste = false
          setMessage(panel ? '已保存并核对私有草稿，未修改 mock.json。' : '当前数据已保存为初始数据。', 'success')
          render()
        })
        .catch((error) => {
          if (disposed) return
          pending = false
          setMessage(error instanceof Error ? `保存失败：${error.message}` : '保存失败，请重试。', 'error')
          render()
        })
    }
  }

  function renderConfirmation() {
    if (confirmation) {
      const confirm = createElement(document, 'section', 'mock-data-ui__confirm')
      confirm.setAttribute('role', 'group')
      const [label, note, submit] = confirmation === 'save'
        ? panel
          ? ['确认保存私有草稿', '将当前预览保存到插件私有目录，替换此网页已有的草稿。不会修改 mock.json。', '确认保存']
          : ['确认保存初始数据', '将当前数据保存为新的初始数据，之后可按此恢复。', '确认保存']
        : confirmation === 'restore-all'
          ? ['确认恢复全部数据', '将所有字段恢复到初始数据，未保存的修改会被覆盖。', '确认全部恢复']
          : ['确认替换面板数据', '载入成功后会替换面板中尚未保存的数据。', '确认载入']
      confirm.setAttribute('aria-label', label)
      confirm.setAttribute('aria-live', 'polite')
      confirm.appendChild(createElement(document, 'p', '', note))
      const controls = createElement(document, 'div', 'mock-data-ui__confirm-actions')
      const cancel = button('取消', '', closeConfirmation)
      controls.appendChild(cancel)
      controls.appendChild(button(submit, 'mock-data-ui__button--primary', confirmAction))
      confirm.appendChild(controls)
      shell.appendChild(confirm)
      if (typeof cancel.focus === 'function') cancel.focus()
    }
  }

  function render() {
    if (disposed) return
    shell.replaceChildren()
    renderedFields = 0
    limitReached = false
    controlsByAction.clear()
    if (panel) {
      if (!snapshot.hasData) {
        shell.appendChild(createElement(document, 'h2', 'mock-data-ui__title', '选一份数据试一试'))
        shell.appendChild(createElement(document, 'p', 'mock-data-ui__description', canApply
          ? '点「应用到整组预览」让各页显示同一份数据，不会修改原文件。'
          : '只在这里预览，不会修改网页和原文件。'))
      }
      renderSources()
    } else if (options.description) {
      shell.appendChild(createElement(document, 'p', 'mock-data-ui__description', boundedText(options.description, 300)))
    }

    const statusMessage = stateError
      || snapshot.error
      || (snapshot.status === 'loading' || snapshot.status === 'pending' ? '正在加载模拟数据…' : '')
      || (snapshot.status === 'error' ? '模拟数据读取失败。' : '')
      || message
    if (statusMessage) {
      const tone = stateError || snapshot.error || snapshot.status === 'error' || messageTone === 'error' ? 'error' : messageTone
      const status = createElement(document, 'p', 'mock-data-ui__status', statusMessage)
      status.dataset.tone = tone
      status.setAttribute('role', tone === 'error' ? 'alert' : 'status')
      status.setAttribute('aria-live', tone === 'error' ? 'assertive' : 'polite')
      shell.appendChild(status)
    }

    const ready = snapshot.hasData && snapshot.status !== 'loading' && snapshot.status !== 'pending' && snapshot.status !== 'error' && !stateError
    if (ready) {
      const tree = createElement(document, 'div', 'mock-data-ui__tree')
      const rootNode = renderNode([], '编辑数据', snapshot.data, snapshot.schema || {}, 0, false, false)
      append(tree, rootNode)
      if (limitReached) tree.appendChild(createElement(document, 'p', 'mock-data-ui__status', `已达到每次最多显示 ${MAX_FIELDS} 个字段、${MAX_DEPTH} 层的安全限制。`))
      if (snapshot.disabled || typeof onChange !== 'function') {
        const disabledNote = createElement(document, 'p', 'mock-data-ui__status', '当前数据为只读状态。')
        shell.appendChild(disabledNote)
      }
      const changed = !sameData(snapshot.data, snapshot.initial)
      const actions = createElement(document, 'div', 'mock-data-ui__actions')
      const addAction = (key, label, style, disabled) => {
        const control = button(label, style, () => { confirmation = key; render() }, disabled)
        actions.appendChild(control)
        controlsByAction.set(key, control)
      }
      if (changed) addAction('restore-all', '全部恢复初始数据', 'mock-data-ui__button--danger', typeof onChange !== 'function')
      if (panel) addAction('save', '保存私有草稿', 'mock-data-ui__button--primary', typeof onSaveDraft !== 'function')
      else if (changed) addAction('save', '保存为初始数据', 'mock-data-ui__button--primary', typeof onSaveInitial !== 'function')
      if (canApply) {
        const needsApply = !appliedSnapshot || !sameData(snapshot.data, appliedSnapshot)
        if (needsApply) actions.appendChild(button('应用到整组预览', 'mock-data-ui__button--primary', () => applyPreview(false)))
        if (appliedSnapshot) actions.appendChild(button('还原预览数据', 'mock-data-ui__button--danger', () => applyPreview(true)))
      }
      if (actions.childNodes.length) shell.appendChild(actions)
      renderConfirmation()
      if (panel) {
        const preview = createElement(document, 'details', 'mock-data-ui__preview')
        watchGroup(preview, 'json', false)
        const content = createElement(document, 'pre', 'mock-data-ui__json', JSON.stringify(snapshot.data, null, 2))
        content.setAttribute('tabindex', '0')
        content.setAttribute('aria-label', 'JSON 预览')
        append(preview, createElement(document, 'summary', '', 'JSON 预览'), content)
        shell.appendChild(preview)
      }
      shell.appendChild(tree)
    } else if (!statusMessage && !pending) {
      const empty = createElement(document, 'div', 'mock-data-ui__empty')
      empty.setAttribute('role', 'status')
      empty.textContent = '暂无模拟数据。'
      shell.appendChild(empty)
    }
  }

  wrapper.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && closeConfirmation()) event.stopPropagation?.()
  })
  const unregisterBack = typeof options.registerSystemBackHandler === 'function'
    ? options.registerSystemBackHandler(closeConfirmation) : null
  render()
  if (typeof options.subscribe === 'function') {
    try {
      const subscription = options.subscribe((nextState) => {
        if (!disposed && isRecord(nextState)) setSnapshot(nextState)
      })
      if (typeof subscription === 'function') unsubscribe = subscription
      else if (subscription && typeof subscription.unsubscribe === 'function') unsubscribe = () => subscription.unsubscribe()
      else if (subscription && typeof subscription.dispose === 'function') unsubscribe = () => subscription.dispose()
    } catch (error) {
      setMessage(error instanceof Error ? `订阅失败：${error.message}` : '无法订阅模拟数据更新。', 'error')
      render()
    }
  }

  return () => {
    if (disposed) return
    disposed = true
    try { unregisterBack?.() } catch {}
    if (typeof unsubscribe === 'function') {
      try { unsubscribe() } catch {}
    }
    wrapper.remove()
  }
}

export const limits = Object.freeze({ maxDepth: MAX_DEPTH, maxFields: MAX_FIELDS, maxTextLength: MAX_TEXT_LENGTH, maxArrayItems: MAX_ARRAY_ITEMS })
