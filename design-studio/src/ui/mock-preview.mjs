import { mockObject } from '../features/mock-data-ui/data.mjs'
import { parseStates, STATE_RE } from '../prototype/states.mjs'
import { evaluateExpression, MAX_EXPRESSION_LENGTH, MockModel, parsePairs } from '../prototype/mock.mjs'
import { DEFAULT_PICKER_BRIDGE, injectPickerBridge, PREVIEW_CSP, PREVIEW_PROTOCOL_VERSION } from '../preview-runtime/index.mjs'

const MAX_SOURCE_BYTES = 2 * 1024 * 1024
const MAX_BINDINGS = 1000
const encoder = new TextEncoder()
const VOID_ELEMENTS = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '))
const RAW_ELEMENTS = new Set(['script', 'style', 'textarea', 'title'])
const BLOCKED_BINDING_ELEMENTS = new Set(['html', 'head', 'body', 'script', 'style', 'textarea', 'title', 'template', 'meta', 'link'])
const BRIDGE_START = '<script data-aicode-preview-bridge>window.__AICODE_PREVIEW_CONFIG__='
const BRIDGE_END = `;${DEFAULT_PICKER_BRIDGE.replace(/<\/script/giu, '<\\/script').replace(/<!--/gu, '<\\!--')}</script>`
const HIDDEN_STYLE = ';display:none!important'
const POLICY = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`

function escapeText(value) {
  return value.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
}

function escapeAttribute(value) {
  return value.replace(/&/gu, '&amp;').replace(/"/gu, '&quot;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
}

function decodeAttribute(value) {
  return value.replace(/&(#(?:x[\da-f]+|\d+)|amp|quot|apos|lt|gt|#39);?/giu, (entity, token) => {
    const lower = token.toLowerCase()
    if (lower === 'amp') return '&'
    if (lower === 'quot') return '"'
    if (lower === 'apos' || lower === '#39') return "'"
    if (lower === 'lt') return '<'
    if (lower === 'gt') return '>'
    const hex = lower.startsWith('#x')
    const number = Number.parseInt(hex ? lower.slice(2) : lower.slice(1), hex ? 16 : 10)
    if (!Number.isFinite(number) || number < 1 || number > 0x10ffff || (number >= 0xd800 && number <= 0xdfff)) return '\ufffd'
    try { return String.fromCodePoint(number) } catch { return '\ufffd' }
  })
}

function safeSrcdoc(source) {
  if (typeof source !== 'string' || !source.trim() || source.length > MAX_SOURCE_BYTES) throw new TypeError('只支持不超过 2 MiB 的已清洗安全预览。')
  const bytes = encoder.encode(source).byteLength
  if (bytes > MAX_SOURCE_BYTES) throw new TypeError('只支持不超过 2 MiB 的已清洗安全预览。')
  const tags = tokenize(source)
  const head = tags.find((tag) => !tag.closing && tag.name === 'head')
  const scripts = tags.filter((tag) => !tag.closing && tag.name === 'script')
  const bridge = scripts[0]
  const hasEventAttribute = tags.some((tag) => !tag.closing && tag.attributes.some(({ name }) => /^on[a-z][\w:-]*$/iu.test(name)))
  if (!head || !source.startsWith(POLICY, head.end) || source.indexOf(POLICY) !== source.lastIndexOf(POLICY)
    || scripts.length !== 1 || !bridge.close || !source.startsWith(BRIDGE_START, bridge.start)
    || !source.endsWith(BRIDGE_END, bridge.close.end) || hasEventAttribute) {
    throw new TypeError('预览不是当前版本的清洗后安全 srcdoc。')
  }
  const configText = source.slice(bridge.start + BRIDGE_START.length, bridge.close.end - BRIDGE_END.length)
  let config
  try { config = JSON.parse(configText) } catch { throw new TypeError('预览安全桥配置无效。') }
  if (!config || config.version !== PREVIEW_PROTOCOL_VERSION || typeof config.fingerprint !== 'string'
    || !/^[a-f\d]{32}$/iu.test(config.fingerprint) || typeof config.entry !== 'string' || !config.entry
    || (config.requestId !== undefined && typeof config.requestId !== 'string')
    || injectPickerBridge('', { fingerprint: config.fingerprint, entry: config.entry, requestId: config.requestId }) !== source.slice(bridge.start, bridge.close.end)) {
    throw new TypeError('预览安全桥配置无效。')
  }
  return { bytes, tags, bridge, head }
}

function scanTag(source, start) {
  if (source[start] !== '<' || start + 1 >= source.length) return null
  let cursor = start + 1
  let closing = false
  if (source[cursor] === '/') { closing = true; cursor += 1 }
  if (!/[A-Za-z]/u.test(source[cursor] || '')) return null
  const nameStart = cursor
  while (cursor < source.length && /[A-Za-z0-9:-]/u.test(source[cursor])) cursor += 1
  const name = source.slice(nameStart, cursor).toLowerCase()
  const attributesStart = cursor
  let quote = ''
  while (cursor < source.length) {
    const char = source[cursor]
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '>') {
      const inside = source.slice(attributesStart, cursor)
      return {
        name, closing, start, end: cursor + 1,
        selfClosing: !closing && /\/\s*$/u.test(inside),
        attributes: closing ? [] : parseAttributes(inside),
      }
    }
    cursor += 1
  }
  return null
}

function parseAttributes(text) {
  const attributes = []
  let cursor = 0
  while (cursor < text.length) {
    while (cursor < text.length && /[\t\n\f\r />]/u.test(text[cursor])) cursor += 1
    if (cursor >= text.length) break
    const start = cursor
    while (cursor < text.length && !/[\t\n\f\r =/>]/u.test(text[cursor])) cursor += 1
    if (cursor === start) { cursor += 1; continue }
    const name = text.slice(start, cursor).toLowerCase()
    while (cursor < text.length && /[\t\n\f\r ]/u.test(text[cursor])) cursor += 1
    let value = ''
    let hasValue = false
    if (text[cursor] === '=') {
      hasValue = true
      cursor += 1
      while (cursor < text.length && /[\t\n\f\r ]/u.test(text[cursor])) cursor += 1
      if (text[cursor] === '"' || text[cursor] === "'") {
        const quote = text[cursor++]
        const valueStart = cursor
        while (cursor < text.length && text[cursor] !== quote) cursor += 1
        value = text.slice(valueStart, cursor)
        if (cursor < text.length) cursor += 1
      } else {
        const valueStart = cursor
        while (cursor < text.length && !/[\t\n\f\r >]/u.test(text[cursor])) cursor += 1
        value = text.slice(valueStart, cursor)
      }
    }
    attributes.push({ name, value: decodeAttribute(value), hasValue })
  }
  return attributes
}

function rawClose(source, name, from) {
  const close = new RegExp(`</${name}(?=[\\t\\n\\f\\r >])`, 'ig')
  close.lastIndex = from
  const match = close.exec(source)
  return match ? scanTag(source, match.index) : null
}

function tokenize(source) {
  const tokens = []
  let cursor = 0
  while (cursor < source.length) {
    const start = source.indexOf('<', cursor)
    if (start < 0) break
    if (source.startsWith('<!--', start)) {
      const end = source.indexOf('-->', start + 4)
      cursor = end < 0 ? source.length : end + 3
      continue
    }
    const tag = scanTag(source, start)
    if (!tag) { cursor = start + 1; continue }
    if (tokens.length >= 50000) throw new RangeError('页面标签数量超过模拟预览安全上限。')
    tokens.push(tag)
    cursor = tag.end
    if (!tag.closing && RAW_ELEMENTS.has(tag.name) && !tag.selfClosing) {
      const close = rawClose(source, tag.name, cursor)
      if (close) {
        tokens.push(close)
        cursor = close.end
      } else cursor = source.length
    }
  }
  const stack = []
  for (const token of tokens) {
    const parent = stack.at(-1)
    token.inTemplate = !!parent && (parent.inTemplate || parent.name === 'template')
    if (!token.closing) {
      if (!token.selfClosing && !VOID_ELEMENTS.has(token.name)) stack.push(token)
    } else {
      const index = stack.length - 1
      if (index >= 0 && stack[index].name === token.name) {
        stack[index].close = token
        stack.pop()
      }
    }
  }
  return tokens
}

function serializeTag(tag, attributes) {
  const serialized = attributes.map(({ name, value, hasValue }) => hasValue
    ? ` ${name}="${escapeAttribute(value)}"`
    : ` ${name}`).join('')
  return `<${tag.name}${serialized}${tag.selfClosing ? ' />' : '>'}`
}

function addWarning(warnings, warning) {
  if (!warnings.includes(warning) && warnings.length < 20) warnings.push(warning)
}

function findAttribute(attributes, name) {
  return attributes.find((attribute) => attribute.name === name)
}

function setAttribute(attributes, name, value) {
  const attribute = findAttribute(attributes, name)
  if (attribute) {
    attribute.value = value
    attribute.hasValue = true
  } else attributes.push({ name, value, hasValue: true })
}

function removeAttribute(attributes, name) {
  const index = attributes.findIndex((attribute) => attribute.name === name)
  if (index >= 0) attributes.splice(index, 1)
}

function stateMeta(tags) {
  return tags.find(tag => !tag.closing && !tag.inTemplate && tag.name === 'meta'
    && findAttribute(tag.attributes, 'name')?.value.toLowerCase() === 'dsh-states')
}

function rootTag(source) {
  let cursor = 0
  while (cursor < source.length) {
    const start = source.indexOf('<', cursor)
    if (start < 0 || source.slice(cursor, start).trim()) return null
    if (source.startsWith('<!--', start)) {
      const end = source.indexOf('-->', start + 4)
      if (end < 0) return null
      cursor = end + 3
    } else if (source.slice(start, start + 9).toLowerCase() === '<!doctype') {
      const end = source.indexOf('>', start + 9)
      if (end < 0) return null
      cursor = end + 1
    } else {
      const tag = scanTag(source, start)
      return tag?.name === 'html' && !tag.closing ? tag : null
    }
  }
  return null
}

export function previewRootLang(source) {
  return findAttribute(rootTag(source)?.attributes ?? [], 'lang')?.value
}

export function previewRootState(source) {
  const root = rootTag(source)
  const value = root && findAttribute(root.attributes, 'data-state')?.value
  return value && STATE_RE.test(value) ? value : ''
}

export function withPreviewState(source, state) {
  if (typeof state !== 'string' || !STATE_RE.test(state)) throw new TypeError('页面状态名称无效。')
  const root = rootTag(source)
  let result
  if (root) {
    setAttribute(root.attributes, 'data-state', state)
    result = source.slice(0, root.start) + serializeTag(root, root.attributes) + source.slice(root.end)
  } else {
    const head = source.indexOf('<head>')
    if (head < 0 || !source.startsWith(POLICY, head + 6)) throw new Error('无法定位预览页面的根节点。')
    result = `${source.slice(0, head)}<html data-state="${state}">${source.slice(head)}</html>`
  }
  if (encoder.encode(result).byteLength > MAX_SOURCE_BYTES) throw new RangeError('此状态下的预览超过 2 MiB 安全上限。')
  return result
}

export function previewOptions(source) {
  const tags = tokenize(source)
  const meta = stateMeta(tags)
  const states = meta ? parseStates(findAttribute(meta.attributes, 'content')?.value) : []
  const initial = previewRootState(source)
  const state = states.find(item => item.name === initial)?.name || states[0]?.name || ''
  const links = new Set()
  for (const tag of tags) {
    if (tag.closing || tag.inTemplate || tag.name !== 'a') continue
    const url = findAttribute(tag.attributes, 'data-aicode-page')?.value
    if (url && url.length <= 240) links.add(url)
    if (links.size === 100) break
  }
  return { states, state, links: [...links] }
}

function toggleDisplay(attributes, show) {
  const markerName = 'data-aicode-mock-hidden'
  const marker = findAttribute(attributes, markerName)
  const style = findAttribute(attributes, 'style')
  if (marker && style?.value.endsWith(HIDDEN_STYLE)) {
    if (!show) return false
    const original = style.value.slice(0, -HIDDEN_STYLE.length)
    if (!original && marker.value === '0') removeAttribute(attributes, 'style')
    else setAttribute(attributes, 'style', original)
    removeAttribute(attributes, markerName)
    return true
  }
  if (show) return false
  setAttribute(attributes, markerName, style ? '1' : '0')
  setAttribute(attributes, 'style', `${style?.value || ''}${HIDDEN_STYLE}`)
  return true
}

function toggleClasses(attributes, expression, model) {
  if (expression.length > MAX_EXPRESSION_LENGTH) return false
  const pairs = parsePairs(expression)
  if (!pairs.ok) return false
  const result = model.classBindings(pairs.value)
  if (!result.ok) return false
  const current = findAttribute(attributes, 'class')?.value || ''
  const classes = new Set(current.split(/\s+/u).filter(Boolean))
  for (const pair of pairs.value) for (const name of pair.name.split(/\s+/u)) classes.delete(name)
  for (const name of result.value) classes.add(name)
  if (classes.size) setAttribute(attributes, 'class', [...classes].join(' '))
  else removeAttribute(attributes, 'class')
  return true
}

export function applyMockPreview(srcdoc, rawData) {
  const { bytes, tags, bridge, head } = safeSrcdoc(srcdoc)
  const data = mockObject(rawData)
  const model = new MockModel(data)
  const warnings = []
  const fragments = []
  let outputBytes = bytes
  let cursor = 0
  let attempts = 0
  let bindings = 0

  function replace(start, end, value) {
    outputBytes += encoder.encode(value).byteLength - encoder.encode(srcdoc.slice(start, end)).byteLength
    if (outputBytes > MAX_SOURCE_BYTES) throw new RangeError('模拟数据应用会使预览超过 2 MiB 安全上限。')
    fragments.push(srcdoc.slice(cursor, start), value)
    cursor = end
  }

  for (const tag of tags) {
    if (tag.closing || tag.inTemplate || tag.start < cursor) continue
    const attributes = tag.attributes
    const directives = attributes.filter(({ name }) => name.startsWith('data-mock-'))
    if (!directives.length) continue
    if (BLOCKED_BINDING_ELEMENTS.has(tag.name) || tag.start < head.end + POLICY.length || tag.start >= bridge.start) {
      addWarning(warnings, '有绑定不在可安全更新的页面元素上，已跳过。')
      continue
    }
    let changed = false
    let text = null
    for (const { name, value } of directives) {
      if (++attempts > MAX_BINDINGS) {
        addWarning(warnings, '超过 1000 条的绑定已跳过。')
        break
      }
      if (name === 'data-mock-text') {
        if (!tag.close || tag.close.start >= bridge.start) {
          addWarning(warnings, '有文本绑定无法安全定位目标元素，已跳过。')
          continue
        }
        const result = evaluateExpression(value, data)
        if (!result.ok) addWarning(warnings, '有文本绑定无法解析，已跳过。')
        else {
          if (result.value === undefined) addWarning(warnings, '部分文本缺少对应数据，已留空。')
          const content = result.value == null || typeof result.value === 'object' ? '' : String(result.value)
          if (content.length > 65536) throw new RangeError('单条模拟文本超过 65536 个字符安全上限。')
          text = escapeText(content)
          bindings += 1
        }
      } else if (name === 'data-mock-show') {
        const result = model.show(value)
        if (!result.ok) addWarning(warnings, '有显示条件无法解析，已跳过。')
        else {
          changed = toggleDisplay(attributes, result.value) || changed
          bindings += 1
        }
      } else if (name === 'data-mock-class') {
        if (!toggleClasses(attributes, value, model)) addWarning(warnings, '有 class 绑定无法解析，已跳过。')
        else {
          changed = true
          bindings += 1
        }
      } else if (name === 'data-mock-each') addWarning(warnings, '静态预览不展开 data-mock-each 列表模板。')
      else if (name === 'data-mock-attr') addWarning(warnings, '静态预览不通过 data-mock-attr 改写属性。')
      else if (['data-mock-set', 'data-mock-model', 'data-mock-reset'].includes(name)) {
        addWarning(warnings, '静态预览不执行 data-mock-set、data-mock-model 或 data-mock-reset。')
      } else addWarning(warnings, '有不支持的模拟数据绑定，已跳过。')
    }
    if (changed) replace(tag.start, tag.end, serializeTag(tag, attributes))
    if (text !== null) replace(tag.end, tag.close.start, text)
    if (attempts > MAX_BINDINGS) break
  }
  fragments.push(srcdoc.slice(cursor))
  const meta = stateMeta(tags)
  const path = meta && findAttribute(meta.attributes, 'data-mock')?.value
  if (path) {
    const declared = parseStates(findAttribute(meta.attributes, 'content')?.value)
    const result = model.get(path)
    if (result.ok && declared.some(item => item.name === result.value)) {
      return { srcdoc: fragments.join(''), bindings: bindings + 1, warnings, state: result.value }
    }
    addWarning(warnings, '模拟数据未指定有效的页面状态，已保留当前状态。')
  }
  return { srcdoc: fragments.join(''), bindings, warnings }
}

export default applyMockPreview
