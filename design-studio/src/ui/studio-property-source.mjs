import { isSafeInlineBitmap } from '../content-security/index.mjs'
import { fieldValue } from './studio-property-fields.mjs'

const HTML = 'http://www.w3.org/1999/xhtml'
const SVG = 'http://www.w3.org/2000/svg'
const TEXT = new Set('a abbr address b bdi bdo blockquote button caption cite code data dd del dfn div dt em figcaption h1 h2 h3 h4 h5 h6 i ins kbd label legend li mark p pre q s samp small span strong sub summary sup td th time u var'.split(' '))
const SHAPES = new Set('svg g path rect circle ellipse line polygon polyline text tspan'.split(' '))
const BLOCKED = 'script,style,noscript,template,textarea,title,iframe,object,embed,link,meta,base,xmp,noembed,noframes,plaintext,foreignObject,source,defs,[hidden]'
const PART = /^(?:[.#][a-z_][\w-]*|[a-z][\w-]*(?:\.[a-z_][\w-]*){0,2}(?::nth-(?:of-type|child)\([1-9]\d{0,4}\))?)$/iu
const MARKER = 'data-ds-source-index'
const FILE_BYTES = 512 * 1024
const PREVIEW_BYTES = 2 * 1024 * 1024
const BAD_TEXT = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\ud800-\udfff]/u
const STALE = '所选元素与页面原文不符，请刷新后重新点选。'
const AMBIGUOUS = '无法唯一定位所选元素，请刷新后重新点选。'
const UNSAFE = '此处结构复杂，不能安全修改原文。'
const utf8 = new TextEncoder()

export class PropertyError extends Error {}

export function check(condition, message) {
  if (!condition) throw new PropertyError(message)
}

export function fileSize(source) {
  check(typeof source === 'string' && !!source.trim() && !source.includes('\0'), '无法读取有效页面原文。')
  const bytes = source.length <= FILE_BYTES ? utf8.encode(source).length : Infinity
  check(bytes <= FILE_BYTES, '页面超过 512 KiB，无法保存。')
  return bytes
}

export function previewSize(source) {
  if (typeof source !== 'string' || source.length > PREVIEW_BYTES || source.includes('\0')) return 0
  const size = utf8.encode(source).length
  return size <= PREVIEW_BYTES ? size : 0
}

export function currentPath(state) {
  const path = state?.source?.url
  const workspace = state?.workspace
  if (typeof path !== 'string' || path.length > 2048 || !/\.html?$/iu.test(path) || /[\\:%\u0000-\u001f\u007f?#]|\/\/|\/\./u.test(path)) return ''
  if (typeof workspace !== 'string' || !workspace.startsWith('/') || !path.startsWith(`${workspace.replace(/\/+$/u, '')}/`)) return ''
  return path
}

export function validSelector(selector) {
  if (typeof selector !== 'string' || !selector || selector.length > 1024) return false
  const parts = selector.split(/ *> */u)
  return parts.length <= 24 && parts.every(part => PART.test(part))
}

function parse(doc, source) {
  const inert = doc?.createElement?.('template')?.content?.ownerDocument
  check(inert && inert !== doc && !inert.defaultView, '当前设备不支持隔离解析，未修改原文。')
  const root = inert.createElement('html')
  root.innerHTML = source
  check(root.querySelectorAll('*').length <= 12000 && root.querySelector('body'), '页面结构过于复杂或没有正文。')
  return root
}

function resolve(root, item) {
  check(validSelector(item?.selector), AMBIGUOUS)
  const matches = root.querySelectorAll(item.selector)
  const node = matches[0]
  check(matches.length === 1 && node.localName === item.tag?.toLowerCase() && node.localName !== 'body'
    && node.closest('body') && !node.closest(BLOCKED) && (node.namespaceURI === HTML || node.namespaceURI === SVG && SHAPES.has(node.localName)), AMBIGUOUS)
  return node
}

function textLeaf(node) {
  return node.namespaceURI === HTML && TEXT.has(node.localName) && node.textContent.length <= 2048
    && (!node.childNodes.length || node.childNodes.length === 1 && node.firstChild.nodeType === 3)
}

const normalize = value => String(value || '').replace(/\s+/gu, ' ').trim().slice(0, 2048)

export function previewText(doc, preview) {
  if (!previewSize(preview)) return ''
  try {
    const root = parse(doc, preview)
    for (const node of root.querySelectorAll(BLOCKED)) node.remove()
    return normalize(root.querySelector('body').textContent)
  } catch { return '' }
}

function match(raw, preview, item) {
  const node = resolve(raw, item)
  const seen = resolve(preview, item)
  for (let a = node, b = seen; a?.localName !== 'body'; a = a.parentElement, b = b.parentElement) {
    check(a && b && a.localName === b.localName && a.id === b.id && a.getAttribute('class') === b.getAttribute('class'), STALE)
  }
  if (textLeaf(node) || textLeaf(seen)) {
    check(node.textContent === seen.textContent && (!item.text || normalize(item.text) === normalize(node.textContent)), STALE)
  }
  return node
}

function protectedBy(root, locks, targets) {
  return locks.some(lock => {
    const held = resolve(root, lock)
    return targets.some(target => held.contains(target) || target.contains(held))
  })
}

export function locksUnchanged(doc, locks, before, after) {
  if (!locks.length) return true
  try {
    const raw = parse(doc, before)
    const next = parse(doc, after)
    return locks.every(lock => resolve(raw, lock).isEqualNode(resolve(next, lock)))
  } catch {
    return false
  }
}

export function inspect(doc, raw, preview, items, locks) {
  fileSize(raw)
  check(previewSize(preview), '没有可核对的安全预览，或预览超过 2 MiB。')
  check(items.length >= 1 && items.length <= 24, '一次请选择 1 到 24 个元素。')
  const original = parse(doc, raw)
  const sanitized = parse(doc, preview)
  const nodes = items.map(item => match(original, sanitized, item))
  check(new Set(nodes).size === nodes.length, AMBIGUOUS)
  check(!protectedBy(original, locks, nodes), '选择包含已锁定的元素，请先解锁。')
  const single = nodes.length === 1 ? nodes[0] : null
  return {
    text: single && textLeaf(single) ? single.textContent : undefined,
    image: single?.localName === 'img' && !single.hasAttribute('srcset') && !single.closest('picture'),
    shapes: nodes.every(node => node.namespaceURI === SVG),
    value(key) {
      const values = nodes.map((node, i) => items[i].styles?.[key] || node.style.getPropertyValue(key))
      return values.every(value => value === values[0]) ? values[0] : ''
    },
    apply(changes) {
      return patch(doc, raw, original, nodes, items, changes)
    },
  }
}

function scan(source, wanted) {
  check(!source.toLowerCase().includes(MARKER), UNSAFE)
  const positions = []
  const chunks = []
  const startTag = /<([a-z][\w:-]*)(?=[\t\n\f\r />])/iyu
  const endTag = /(?:[^<>"']|"[^"]*"|'[^']*')*>/yu
  let offset = 0
  let copied = 0
  while (offset < source.length) {
    const start = source.indexOf('<', offset)
    if (start < 0) break
    if (source.startsWith('<!--', start)) {
      const end = source.indexOf('-->', start + 4)
      check(end >= 0, UNSAFE)
      offset = end + 3
      continue
    }
    startTag.lastIndex = start
    const opening = startTag.exec(source)
    if (!opening) {
      offset = start + 1
      continue
    }
    const tag = opening[1].toLowerCase()
    const nameEnd = startTag.lastIndex
    endTag.lastIndex = nameEnd
    check(endTag.test(source), UNSAFE)
    offset = endTag.lastIndex
    if (wanted.has(tag)) {
      check(positions.length < 12000, UNSAFE)
      chunks.push(source.slice(copied, nameEnd), ` ${MARKER}="${positions.length}"`)
      positions.push({ nameEnd, end: offset, tag })
      copied = nameEnd
    }
    if (/^(?:script|style|textarea|title|iframe|xmp|noscript|noembed|noframes)$/u.test(tag)) {
      const close = new RegExp(`</${tag}[\\t\\n\\f\\r ]*>`, 'igu')
      close.lastIndex = offset
      check(close.test(source), UNSAFE)
      offset = close.lastIndex
    }
  }
  return { positions, marked: chunks.join('') + source.slice(copied) }
}

function locate(doc, source, original, items) {
  const { positions, marked } = scan(source, new Set(items.map(item => item.tag.toLowerCase())))
  const root = parse(doc, marked)
  const locations = items.map(item => {
    const id = resolve(root, item).getAttribute(MARKER)
    check(id !== null && positions[id]?.tag === item.tag.toLowerCase(), AMBIGUOUS)
    return positions[id]
  })
  for (const element of root.querySelectorAll(`[${MARKER}]`)) element.removeAttribute(MARKER)
  check(new Set(locations).size === locations.length && root.isEqualNode(original), UNSAFE)
  return locations
}

function attributes(source, location, node) {
  const { nameEnd, end } = location
  const fields = new Map()
  const attribute = /[\t\n\f\r ]+([^\s"'<>/=`]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"|'[^']*'|[^\s"'<>`=]+))?/yu
  let index = nameEnd
  while (index < end - 1) {
    attribute.lastIndex = index
    const part = attribute.exec(source)
    if (!part) break
    const name = part[1].toLowerCase()
    check(!fields.has(name) && !/^(?::|v-|\[|\*|@|\()/u.test(name), UNSAFE)
    fields.set(name, { start: index + part[0].search(/\S/u), end: attribute.lastIndex })
    index = attribute.lastIndex
  }
  check(/^\s*\/?$/u.test(source.slice(index, end - 1)) && node.attributes.length === fields.size, UNSAFE)
  return fields
}

const escapeText = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const escapeAttribute = value => escapeText(value).replaceAll('"', '&quot;')

function styleValue(node, styles) {
  let value = node.getAttribute('style') || ''
  check(!/[{}]|<%|%>/u.test(value) && value.length <= 16384, UNSAFE)
  const expected = node.ownerDocument.createElement('span').style
  const probe = node.ownerDocument.createElement('span')
  expected.cssText = value
  for (const [key, input] of Object.entries(styles)) {
    check(fieldValue(key, input) === input, '包含不支持的样式，未应用。')
    const priority = expected.getPropertyPriority(key)
    expected.setProperty(key, input, priority)
    check(expected.getPropertyValue(key), '此设备不支持所选样式。')
    if (value && !/;\s*$/u.test(value)) value += ';'
    value += `${value ? ' ' : ''}${key}: ${input}${priority ? ' !important' : ''};`
  }
  probe.setAttribute('style', value)
  check(expected.length === probe.style.length && Array.from(expected).every(key =>
    expected.getPropertyValue(key) === probe.style.getPropertyValue(key)
      && expected.getPropertyPriority(key) === probe.style.getPropertyPriority(key)), UNSAFE)
  return value
}

export function validText(text) {
  return typeof text === 'string' && text.length <= 2048 && !BAD_TEXT.test(text) && !/\{\{|\}\}|<%|%>|\$\{/u.test(text)
}

function patch(doc, raw, original, nodes, items, changes) {
  const locations = locate(doc, raw, original, items)
  const expected = original.cloneNode(true)
  const edits = []
  nodes.forEach((node, i) => {
    const target = resolve(expected, items[i])
    const location = locations[i]
    const fields = attributes(raw, location, node)
    const set = (key, value) => {
      if (value === target.getAttribute(key)) return
      const existing = fields.get(key)
      const assignment = `${key}="${escapeAttribute(value)}"`
      const { nameEnd } = location
      edits.push(existing ? { ...existing, value: assignment } : { start: nameEnd, end: nameEnd, value: ` ${assignment}` })
      target.setAttribute(key, value)
    }
    if (Object.keys(changes.styles).length) set('style', styleValue(node, changes.styles))
    if (changes.src !== undefined) {
      check(nodes.length === 1 && node.localName === 'img' && !node.hasAttribute('srcset') && !node.closest('picture') && isSafeInlineBitmap(changes.src), '仅能替换普通图片元素的安全位图。')
      set('src', changes.src)
    }
    if (changes.text !== undefined) {
      check(nodes.length === 1 && textLeaf(node) && validText(changes.text) && validText(node.textContent), '仅支持不含模板指令的普通文本，最多 2048 字。')
      const end = raw.indexOf('<', location.end)
      check(end >= 0 && new RegExp(`^</${location.tag}\\s*>`, 'iu').test(raw.slice(end)), UNSAFE)
      edits.push({ start: location.end, end, value: escapeText(changes.text) })
      target.textContent = changes.text
    }
  })
  let result = raw
  for (const edit of edits.sort((a, b) => b.start - a.start)) result = result.slice(0, edit.start) + edit.value + result.slice(edit.end)
  fileSize(result)
  check(result !== raw, '修改与原文相同。')
  check(parse(doc, result).isEqualNode(expected), UNSAFE)
  return result
}
