import { createStrictPreview, isSafeInlineBitmap } from '../content-security/index.mjs'

export const PREVIEW_CHANNEL = 'aicode-design-studio'
export const PREVIEW_PROTOCOL_VERSION = 1
export const SANDBOX_ORIGIN = 'null'
export const SANDBOX_ATTRIBUTE = 'allow-scripts'

export const DEFAULT_PREVIEW_LIMITS = Object.freeze({
  maxHtmlBytes: 512 * 1024,
  maxSrcdocBytes: 32 * 1024 * 1024,
  maxResourceBytes: 8 * 1024 * 1024,
  maxTotalResourceBytes: 12 * 1024 * 1024,
  maxResources: 128,
  maxResourceDepth: 8,
  maxScriptModules: 64,
})

export const PREVIEW_MESSAGE_TYPES = Object.freeze([
  'preview:ready',
  'element:hover',
  'element:select',
  'region:select',
  'text-edit-request',
  'preview:navigate',
  'preview:runtime-error',
  'preview:resource-error',
  'preview:state-change',
])

const MESSAGE_TYPE_SET = new Set(PREVIEW_MESSAGE_TYPES)
const URL_ATTRIBUTES = new Set(['src', 'href', 'xlink:href', 'poster', 'background', 'longdesc', 'cite', 'manifest', 'usemap'])
const FORM_URL_ATTRIBUTES = new Set(['action', 'formaction'])
const RESOURCE_TAGS = new Set(['img', 'source', 'video', 'audio', 'input', 'image', 'track', 'script', 'link', 'object', 'embed'])
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
const MIME_TYPES = Object.freeze({
  '.cjs': 'text/javascript',
  '.css': 'text/css',
  '.csv': 'text/csv',
  '.gif': 'image/gif',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.mjs': 'text/javascript',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.wav': 'audio/wav',
  '.webm': 'video/webm',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
})
const DANGEROUS_SCHEMES = /^(?:javascript|vbscript|file|blob|about|chrome|resource|filesystem):/i
const SCHEME_RE = /^[a-z][a-z\d+.-]*:/i
const PLACEHOLDER_PREFIX = '__aicode_preview_resource_'
const NO_PROTO_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

export class PreviewRuntimeError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'PreviewRuntimeError'
    this.code = code
    this.details = Object.freeze({ ...details })
  }
}

function fail(code, message, details = {}) {
  throw new PreviewRuntimeError(code, message, details)
}

function isMissingError(error) {
  const code = error && typeof error === 'object' ? error.code : ''
  return code === 'ENOENT' || code === 'NOT_FOUND' || code === 'missing'
}

function finiteLimit(value, fallback, name) {
  const next = value === undefined ? fallback : value
  if (!Number.isSafeInteger(next) || next < 1) fail('invalid-limit', `${name} 必须是正整数`, { name, value: next })
  return next
}

function finiteDelay(value, fallback, name) {
  const next = value === undefined ? fallback : value
  if (!Number.isSafeInteger(next) || next < 0) fail('invalid-delay', `${name} 必须是非负整数`, { name, value: next })
  return next
}

function encodeText(value) {
  const text = String(value)
  if (typeof TextEncoder === 'function') return new TextEncoder().encode(text)
  const bytes = []
  for (let index = 0; index < text.length; index += 1) {
    let point = text.codePointAt(index)
    if (point > 0xffff) index += 1
    if (point <= 0x7f) bytes.push(point)
    else if (point <= 0x7ff) bytes.push(0xc0 | (point >> 6), 0x80 | (point & 0x3f))
    else if (point <= 0xffff) bytes.push(0xe0 | (point >> 12), 0x80 | ((point >> 6) & 0x3f), 0x80 | (point & 0x3f))
    else bytes.push(0xf0 | (point >> 18), 0x80 | ((point >> 12) & 0x3f), 0x80 | ((point >> 6) & 0x3f), 0x80 | (point & 0x3f))
  }
  return new Uint8Array(bytes)
}

function utf8ByteLength(value) {
  return encodeText(value).byteLength
}

function bytesOf(value) {
  if (typeof value === 'string') return encodeText(value)
  if (value instanceof Uint8Array) return new Uint8Array(value)
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0))
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength))
  if (value && typeof value === 'object' && typeof value.content === 'string') return bytesOf(value.content)
  fail('adapter-invalid-data', '文件 adapter 必须返回字符串、Uint8Array 或 ArrayBuffer')
}

function textOf(bytes) {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

function base64Of(bytes) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let output = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index]
    const hasSecond = index + 1 < bytes.length
    const hasThird = index + 2 < bytes.length
    const second = hasSecond ? bytes[index + 1] : 0
    const third = hasThird ? bytes[index + 2] : 0
    output += alphabet[first >> 2]
    output += alphabet[((first & 3) << 4) | (second >> 4)]
    output += hasSecond ? alphabet[((second & 15) << 2) | (third >> 6)] : '='
    output += hasThird ? alphabet[third & 63] : '='
  }
  return output
}

function dataUrlOf(bytes, mime) {
  return `data:${mime};base64,${base64Of(bytes)}`
}

function mimeOf(relativePath) {
  const name = String(relativePath).split('/').at(-1) || ''
  const dot = name.lastIndexOf('.')
  const extension = dot >= 0 ? name.slice(dot).toLowerCase() : ''
  return MIME_TYPES[extension] || 'application/octet-stream'
}

const OPAQUE_ROOT_RE = /^[a-z][a-z\d+.-]*:\/\//i

function normalizePath(value) {
  const text = String(value || '.')
  const opaque = OPAQUE_ROOT_RE.exec(text)
  const prefix = opaque ? opaque[0] + text.slice(opaque[0].length).split('/').shift() : ''
  const rest = opaque ? text.slice(prefix.length) : text
  const absolute = rest.startsWith('/') || text.startsWith('/')
  const parts = []
  for (const part of rest.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (parts.length && parts.at(-1) !== '..') parts.pop()
      else if (!absolute) parts.push('..')
    } else parts.push(part)
  }
  const result = `${prefix}${absolute && !prefix ? '/' : prefix ? (parts.length ? '/' : '') : ''}${parts.join('/')}`
  return result || (absolute ? '/' : '.')
}

function resolvePath(root, relative) {
  const item = String(relative || '.')
  if (OPAQUE_ROOT_RE.test(String(root || ''))) return `${String(root).replace(/\/+$/, '')}/${normalizePath(item).replace(/^\/+/, '')}`
  return normalizePath(item.startsWith('/') ? item : `${String(root || '.')}/${item}`)
}

function relativePath(root, candidate) {
  const normalizedRoot = normalizePath(root)
  const normalizedCandidate = normalizePath(candidate)
  if (normalizedCandidate === normalizedRoot) return ''
  const prefix = `${normalizedRoot.replace(/\/+$/, '')}/`
  if (!normalizedCandidate.startsWith(prefix)) return null
  return normalizedCandidate.slice(prefix.length)
}

function isPathInside(root, candidate) {
  return relativePath(root, candidate) !== null
}

function escapeAttribute(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeInlineScript(value) {
  return String(value).replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--')
}

function decodeReference(value) {
  const raw = String(value ?? '').trim()
  if (raw.includes('\0')) fail('invalid-resource-url', '资源 URL 不能包含 NUL 字符')
  if (/%(?:2f|5c|00)/i.test(raw)) fail('invalid-resource-url', '资源 URL 不能包含编码的路径分隔符或 NUL')
  try {
    const decoded = decodeURIComponent(raw)
    if (decoded.includes('\0')) fail('invalid-resource-url', '资源 URL 不能包含 NUL 字符')
    if (/%(?:2e|2f|5c|00)/i.test(decoded)) fail('invalid-resource-url', '资源 URL 不能包含重复编码的路径分隔符或 NUL')
    return decoded
  } catch {
    fail('invalid-resource-url', '资源 URL 编码无效', { url: raw.slice(0, 200) })
  }
}

function splitReference(value) {
  const decoded = decodeReference(value)
  const hashAt = decoded.indexOf('#')
  const beforeHash = hashAt >= 0 ? decoded.slice(0, hashAt) : decoded
  const hash = hashAt >= 0 ? decoded.slice(hashAt) : ''
  const queryAt = beforeHash.indexOf('?')
  const pathname = queryAt >= 0 ? beforeHash.slice(0, queryAt) : beforeHash
  const query = queryAt >= 0 ? beforeHash.slice(queryAt) : ''
  return { decoded, pathname, query, hash }
}

function normalizedRelative(raw, field = 'resource path') {
  const value = decodeReference(raw)
  if (value.includes('\\')) fail('invalid-resource-path', `${field} 必须使用正斜线`, { path: value.slice(0, 200) })
  const output = []
  for (const segment of value.split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (!output.length) fail('resource-out-of-scope', `${field} 不能越过工作区根目录`, { path: value.slice(0, 200) })
      output.pop()
      continue
    }
    output.push(segment)
  }
  if (!output.length) fail('invalid-resource-path', `${field} 不能为空`)
  return output.join('/')
}

function relativeEntry(root, entry) {
  const input = String(entry || '').trim()
  if (!input) fail('invalid-entry', 'HTML 入口不能为空')
  let candidate = input
  const rootText = String(root || '.')
  if (candidate.includes('\\\\')) fail('invalid-entry', 'HTML 入口必须使用正斜线', { entry: input })
  if (OPAQUE_ROOT_RE.test(rootText) && candidate.startsWith(rootText)) {
    const rel = relativePath(normalizePath(rootText), normalizePath(candidate))
    if (!rel) fail('resource-out-of-scope', 'HTML 入口必须位于工作区根目录内', { root: rootText, entry: input })
    candidate = rel
  } else if (candidate.startsWith('/')) {
    const rel = relativePath(normalizePath(rootText), normalizePath(candidate))
    if (!rel) fail('resource-out-of-scope', 'HTML 入口必须位于工作区根目录内', { root: rootText, entry: input })
    candidate = rel
  }
  return normalizedRelative(candidate, 'HTML entry')
}

function referenceKind(value) {
  const raw = String(value ?? '').trim()
  const { decoded, pathname, query, hash } = splitReference(raw)
  if (!decoded || decoded.startsWith('#') || decoded.startsWith('?')) return { kind: 'current', raw, pathname: '', query, hash }
  if (decoded.startsWith('//')) fail('external-resource', '不允许加载外部资源', { url: raw.slice(0, 200) })
  if (DANGEROUS_SCHEMES.test(decoded)) fail('dangerous-scheme', '资源 URL 使用了危险协议', { url: raw.slice(0, 200) })
  if (SCHEME_RE.test(decoded)) fail('external-resource', '不允许加载带协议的外部资源', { url: raw.slice(0, 200) })
  if (!pathname) return { kind: 'current', raw, pathname: '', query, hash }
  return { kind: 'local', raw, pathname, query, hash }
}

export function resolveWorkspaceResource(resourceUrl, { root = '.', page = 'index.html' } = {}) {
  const kind = referenceKind(resourceUrl)
  const pagePath = relativeEntry(root, page)
  if (kind.kind === 'current') {
    return Object.freeze({ kind: 'local', path: pagePath, relativePath: pagePath, query: kind.query, hash: kind.hash, url: kind.raw })
  }
  const pageDirectory = pagePath.includes('/') ? pagePath.slice(0, pagePath.lastIndexOf('/')) : ''
  const base = kind.pathname.startsWith('/') ? kind.pathname.slice(1) : `${pageDirectory ? `${pageDirectory}/` : ''}${kind.pathname}`
  const relativePath = normalizedRelative(base, 'resource path')
  const rootAbsolute = normalizePath(root)
  const absolutePath = resolvePath(rootAbsolute, relativePath)
  if (!isPathInside(rootAbsolute, absolutePath)) fail('resource-out-of-scope', '资源不能越过工作区根目录', { resource: String(resourceUrl).slice(0, 200) })
  return Object.freeze({ kind: 'local', path: absolutePath, relativePath, query: kind.query, hash: kind.hash, url: kind.raw })
}

export const resolveResourceUrl = resolveWorkspaceResource

function adapterMethods(adapter) {
  if (!adapter || typeof adapter !== 'object') fail('adapter-required', '预览运行时需要注入文件 adapter')
  const methods = ['readFile', 'readText', 'read']
  if (!methods.some((method) => typeof adapter[method] === 'function')) {
    fail('adapter-required', '文件 adapter 必须提供 readFile()、readText() 或 read()')
  }
  return methods.filter((method) => typeof adapter[method] === 'function')
}

function adapterPath(root, relativePath, adapter) {
  if (adapter && typeof adapter.resolve === 'function') {
    const resolved = adapter.resolve(root, relativePath)
    if (typeof resolved !== 'string' || !resolved) fail('adapter-invalid-path', 'adapter.resolve() 必须返回非空路径')
    if (resolved.includes('\\\\')) fail('adapter-invalid-path', 'adapter.resolve() 必须返回正斜线路径')
    return resolved.startsWith('/') ? normalizePath(resolved) : resolvePath(root, resolved)
  }
  return resolvePath(root, relativePath)
}

async function checkRealPathBoundary(adapter, root, candidate) {
  if (!adapter || typeof adapter.realpath !== 'function') return true
  let realRoot
  let realCandidate
  try {
    realRoot = await adapter.realpath(root)
    realCandidate = await adapter.realpath(candidate)
  } catch (error) {
    if (typeof realRoot === 'string' && isMissingError(error)) return false
    fail('adapter-error', `adapter.realpath() 读取失败：${candidate}`, { path: candidate })
  }
  if (typeof realRoot !== 'string' || typeof realCandidate !== 'string') fail('adapter-invalid-path', 'adapter.realpath() 必须返回字符串路径')
  if (!isPathInside(normalizePath(realRoot), normalizePath(realCandidate))) {
    fail('resource-out-of-scope', '资源软链接越过工作区根目录', { root: realRoot, path: realCandidate })
  }
  return true
}

async function readWithAdapter(adapter, candidate, context) {
  let lastMissing = null
  for (const method of adapterMethods(adapter)) {
    try {
      const result = await adapter[method](candidate, context)
      if (result !== null && result !== undefined) return result
      lastMissing = new Error(`missing ${candidate}`)
      lastMissing.code = 'NOT_FOUND'
    } catch (error) {
      if (isMissingError(error)) {
        lastMissing = error
        continue
      }
      fail('adapter-error', `文件 adapter 读取失败：${candidate}`, { path: candidate, adapterCode: typeof error?.code === 'string' ? error.code : '' })
    }
  }
  return lastMissing ? null : null
}

async function readWorkspaceFile(adapter, root, relativePath, options = {}) {
  const fullPath = adapterPath(root, relativePath, adapter)
  if (!isPathInside(normalizePath(root), normalizePath(fullPath))) {
    fail('resource-out-of-scope', 'adapter 解析后的资源越过工作区根目录', { root, path: fullPath })
  }
  if (!await checkRealPathBoundary(adapter, root, fullPath)) return null
  const candidates = [...new Set([fullPath, relativePath])]
  let result = null
  for (const candidate of candidates) {
    result = await readWithAdapter(adapter, candidate, { root, relativePath, kind: options.kind || 'resource' })
    if (result !== null && result !== undefined) break
  }
  if (result === null || result === undefined) return null
  const bytes = bytesOf(result)
  return { bytes, path: fullPath }
}

function normalizeLimits(options = {}) {
  return Object.freeze({
    maxHtmlBytes: finiteLimit(options.maxHtmlBytes ?? options.maxHtml, DEFAULT_PREVIEW_LIMITS.maxHtmlBytes, 'maxHtmlBytes'),
    maxSrcdocBytes: finiteLimit(options.maxSrcdocBytes, DEFAULT_PREVIEW_LIMITS.maxSrcdocBytes, 'maxSrcdocBytes'),
    maxResourceBytes: finiteLimit(options.maxResourceBytes ?? options.maxFileBytes, DEFAULT_PREVIEW_LIMITS.maxResourceBytes, 'maxResourceBytes'),
    maxTotalResourceBytes: finiteLimit(options.maxTotalResourceBytes ?? options.maxTotalBytes, DEFAULT_PREVIEW_LIMITS.maxTotalResourceBytes, 'maxTotalResourceBytes'),
    maxResources: finiteLimit(options.maxResources ?? options.maxResourceCount, DEFAULT_PREVIEW_LIMITS.maxResources, 'maxResources'),
    maxResourceDepth: finiteLimit(options.maxResourceDepth, DEFAULT_PREVIEW_LIMITS.maxResourceDepth, 'maxResourceDepth'),
    maxScriptModules: finiteLimit(options.maxScriptModules, DEFAULT_PREVIEW_LIMITS.maxScriptModules, 'maxScriptModules'),
  })
}

function parseAttributes(tagText) {
  const match = /^<\s*(\/?)\s*([A-Za-z][A-Za-z0-9:-]*)([\s\S]*?)(\/?)\s*>$/.exec(tagText)
  if (!match) return null
  const nameStart = match[0].indexOf(match[2])
  const bodyOffset = nameStart < 0 ? 0 : nameStart + match[2].length
  const body = match[3]
  const attrs = []
  let index = 0
  while (index < body.length) {
    while (index < body.length && /\s/.test(body[index])) index += 1
    if (index >= body.length) break
    const start = index
    const nameMatch = /^[^\s=/>]+/.exec(body.slice(index))
    if (!nameMatch) break
    const name = nameMatch[0]
    index += name.length
    while (index < body.length && /\s/.test(body[index])) index += 1
    let value = ''
    let valueStart = index
    let valueEnd = index
    let quote = ''
    if (body[index] === '=') {
      index += 1
      while (index < body.length && /\s/.test(body[index])) index += 1
      valueStart = index
      if (body[index] === '"' || body[index] === "'") {
        quote = body[index]
        valueStart = index + 1
        index += 1
        const end = body.indexOf(quote, index)
        valueEnd = end >= 0 ? end : body.length
        value = body.slice(valueStart, valueEnd)
        index = end >= 0 ? end + 1 : body.length
      } else {
        const end = body.slice(index).search(/[\s>]/)
        valueEnd = end < 0 ? body.length : index + end
        value = body.slice(index, valueEnd)
        index = valueEnd
      }
    }
    attrs.push({ name, lower: name.toLowerCase(), start: start + bodyOffset, end: index + bodyOffset, value, valueStart: valueStart + bodyOffset, valueEnd: valueEnd + bodyOffset, quote })
  }
  return { closing: !!match[1], name: match[2], lower: match[2].toLowerCase(), attrs, selfClosing: !!match[4], body }
}

function findTagEnd(text, start) {
  let quote = ''
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '>') return index + 1
  }
  return -1
}

function scanTags(text, visitor) {
  let index = 0
  while (index < text.length) {
    const start = text.indexOf('<', index)
    if (start < 0) break
    if (text.startsWith('<!--', start)) {
      const endComment = text.indexOf('-->', start + 4)
      index = endComment < 0 ? text.length : endComment + 3
      continue
    }
    const end = findTagEnd(text, start)
    if (end < 0) break
    const tagText = text.slice(start, end)
    const parsed = parseAttributes(tagText)
    if (parsed) {
      visitor({ start, end, text: tagText, parsed })
      if (!parsed.closing && (parsed.lower === 'script' || parsed.lower === 'style') && !parsed.selfClosing) {
        const close = new RegExp(`</${parsed.lower}\\s*>`, 'ig')
        close.lastIndex = end
        const match = close.exec(text)
        if (match) {
          visitor({ start: match.index, end: match.index + match[0].length, text: match[0], parsed: parseAttributes(match[0]) })
          index = match.index + match[0].length
          continue
        }
      }
    }
    index = end
  }
}

function applyEdits(text, edits) {
  let output = text
  for (const edit of [...edits].sort((left, right) => right.start - left.start)) output = output.slice(0, edit.start) + edit.value + output.slice(edit.end)
  return output
}

function attributeValue(value) {
  return String(value).replace(/&(quot|#0*34|#x0*22);/gi, '"').replace(/&(apos|#0*39|#x0*27);/gi, "'").replace(/&amp;/gi, '&')
}

function parseSrcset(value) {
  const output = []
  let index = 0
  const source = String(value)
  while (index < source.length) {
    while (index < source.length && /[\s,]/.test(source[index])) index += 1
    if (index >= source.length) break
    const start = index
    while (index < source.length && !/[\s,]/.test(source[index])) index += 1
    const url = source.slice(start, index)
    while (index < source.length && /\s/.test(source[index])) index += 1
    const descriptorStart = index
    while (index < source.length && source[index] !== ',') index += 1
    const descriptor = source.slice(descriptorStart, index).trim()
    output.push({ url, descriptor })
    if (source[index] === ',') index += 1
  }
  return output
}

async function replaceAsync(text, regexp, replacer, maxBytes = Infinity) {
  const matches = [...String(text).matchAll(regexp)]
  if (!matches.length) return String(text)
  let output = ''
  let cursor = 0
  for (const match of matches) {
    output += text.slice(cursor, match.index)
    output += await replacer(match)
    if (utf8ByteLength(output) > maxBytes) fail('srcdoc-too-large', '预览打包结果超过大小限制', { bytes: utf8ByteLength(output), limit: maxBytes })
    cursor = match.index + match[0].length
  }
  output += text.slice(cursor)
  if (utf8ByteLength(output) > maxBytes) fail('srcdoc-too-large', '预览打包结果超过大小限制', { bytes: utf8ByteLength(output), limit: maxBytes })
  return output
}

function cssUrlValue(match) {
  const quoted = match.match(/^url\(\s*(["'])([\s\S]*?)\1\s*\)$/i)
  if (quoted) return { value: quoted[2], quote: quoted[1] }
  const bare = match.match(/^url\(\s*([^)]*?)\s*\)$/i)
  return bare ? { value: bare[1].trim(), quote: '' } : null
}

function cssImportValue(match) {
  const value = match.trim()
  if (/^url\(/i.test(value)) return cssUrlValue(value)
  const quoted = value.match(/^(["'])([\s\S]*?)\1/)
  return quoted ? { value: quoted[2], quote: quoted[1] } : null
}

function makeResourceContext(adapter, root, limits, options = {}) {
  const cache = new Map()
  const active = new Set()
  const resourceMeta = new Map()
  const generatedUrls = new Set()
  const securityFindings = []
  const skippedResources = []
  let securityFindingsTruncated = false
  let skippedResourceCount = 0
  let skippedResourcesTruncated = false
  const addSecurityFinding = (code, element, attribute, action = 'removed') => {
    if (code === 'findings-truncated') securityFindingsTruncated = true
    if (securityFindings.length < 1000) securityFindings.push(Object.freeze({ code, element, attribute: attribute || null, action }))
    else if (!securityFindingsTruncated) {
      securityFindingsTruncated = true
      securityFindings[999] = Object.freeze({ code: 'findings-truncated', element: null, attribute: null, action: 'truncated' })
    }
  }
  let totalBytes = 0
  let moduleCount = 0
  let placeholderId = 0

  const placeholder = (url, placeholders) => {
    const token = `${PLACEHOLDER_PREFIX}${placeholderId++}__`
    placeholders.push([token, url])
    return token
  }

  const skip = (relative, reason, bytes = null) => {
    skippedResourceCount += 1
    if (skippedResources.length < 128) skippedResources.push(Object.freeze({ path: relative, reason, ...(bytes === null ? {} : { bytes }) }))
    else skippedResourcesTruncated = true
    return ''
  }

  const ensure = async (relativePath, depth = 0, kind = 'resource') => {
    const relative = normalizedRelative(relativePath, 'resource path')
    if (/\.html?$/i.test(relative)) return skip(relative, 'html-resource')
    if (cache.has(relative)) return cache.get(relative).url
    if (active.has(relative)) return skip(relative, 'resource-cycle')
    if (depth > limits.maxResourceDepth) return skip(relative, 'resource-depth')
    if (resourceMeta.size >= limits.maxResources) return skip(relative, 'resource-count')
    active.add(relative)
    try {
      const file = await readWorkspaceFile(adapter, root, relative, { kind })
      if (!file) return skip(relative, 'not-found')
      if (file.bytes.byteLength > limits.maxResourceBytes) return skip(relative, 'resource-too-large', file.bytes.byteLength)
      if (totalBytes + file.bytes.byteLength > limits.maxTotalResourceBytes) return skip(relative, 'total-resource-too-large', file.bytes.byteLength)
      const mime = mimeOf(relative)
      if (mime === 'text/html') return skip(relative, 'html-resource', file.bytes.byteLength)
      totalBytes += file.bytes.byteLength
      let body = file.bytes
        if (mime === 'text/css') body = bytesOf(await rewriteCss(textOf(file.bytes), relative, depth + 1))
      else if (mime === 'text/javascript') body = bytesOf(await rewriteJavaScript(textOf(file.bytes), relative, depth + 1))
      else if (mime === 'image/svg+xml') body = bytesOf(sanitizeSvg(textOf(file.bytes)))
      const url = dataUrlOf(body, mime)
      const meta = Object.freeze({ path: relative, mime, bytes: file.bytes.byteLength, content: file.bytes, url, fingerprint: digestBytes(body) })
      cache.set(relative, meta)
      resourceMeta.set(relative, meta)
      generatedUrls.add(url)
      return url
    } finally {
      active.delete(relative)
    }
  }

  const rewriteCss = async (source, from, depth) => {
    const placeholders = []
    let output = await replaceAsync(source, /@import\s+((?:url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)|"[^"]*"|'[^']*'))/gi, async (match) => {
      const parsed = cssImportValue(match[1])
      if (!parsed) fail('invalid-css-resource', 'CSS @import 地址无效', { path: from })
      let kind
      try { kind = referenceKind(parsed.value) } catch (error) {
        if (error instanceof PreviewRuntimeError && ['external-resource', 'dangerous-scheme', 'invalid-resource-url'].includes(error.code)) {
          addSecurityFinding(error.code, 'style', '@import')
          return ''
        }
        throw error
      }
      if (kind.kind === 'current') fail('invalid-css-resource', 'CSS @import 不能引用当前文档', { path: from })
      const target = resolveWorkspaceResource(parsed.value, { root, page: from })
      const url = await ensure(target.relativePath, depth, 'css-import')
      return url ? match[0].replace(match[1], `url("${placeholder(url, placeholders)}")`) : ''
    })
    output = await replaceAsync(output, /url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)/gi, async (match) => {
      const parsed = cssUrlValue(match[0])
      if (!parsed || !parsed.value || parsed.value.startsWith(PLACEHOLDER_PREFIX)) return match[0]
      if (parsed.value.startsWith('#') || generatedUrls.has(parsed.value)) return match[0]
      let kind
      try { kind = referenceKind(parsed.value) } catch (error) {
        if (error instanceof PreviewRuntimeError && ['external-resource', 'dangerous-scheme', 'invalid-resource-url'].includes(error.code)) {
          addSecurityFinding(error.code, 'style', 'url')
          return 'url("")'
        }
        throw error
      }
      if (kind.kind === 'current') return match[0]
      const target = resolveWorkspaceResource(parsed.value, { root, page: from })
      const url = await ensure(target.relativePath, depth, 'css-url')
      return url ? `url("${placeholder(url, placeholders)}")` : 'url("")'
    }, limits.maxSrcdocBytes)
    for (const [token, url] of placeholders) output = output.split(token).join(url)
    if (utf8ByteLength(output) > limits.maxSrcdocBytes) fail('srcdoc-too-large', 'CSS 资源展开后超过预览大小限制', { path: from, limit: limits.maxSrcdocBytes })
    return output
  }

  const rewriteJavaScript = async (source, from, depth) => {
    const placeholders = []
    const regexp = /(\b(?:import\s*(?:[\w$*{}\s,]+?\s*from\s*)?|export\s*(?:\*|\{[^}]*\})\s*from\s*|import\s*\(\s*))(["'])([^"'\n]+)\2/g
    const output = await replaceAsync(source, regexp, async (match) => {
      const specifier = match[3]
      const decoded = decodeReference(specifier)
      if (!decoded.startsWith('./') && !decoded.startsWith('../') && !decoded.startsWith('/')) {
        if (SCHEME_RE.test(decoded) || decoded.startsWith('//')) fail('external-resource', '不允许加载外部模块', { specifier: decoded.slice(0, 200) })
        return match[0]
      }
      const target = resolveWorkspaceResource(decoded, { root, page: from })
      moduleCount += 1
      if (moduleCount > limits.maxScriptModules) {
        skip(target.relativePath, 'script-module-count')
        return `${match[1]}${match[2]}data:text/javascript;base64,${match[2]}`
      }
      const url = await ensure(target.relativePath, depth, 'script-import')
      return `${match[1]}${match[2]}${placeholder(url || 'data:text/javascript;base64,', placeholders)}${match[2]}`
    }, limits.maxSrcdocBytes)
    let result = output
    for (const [token, url] of placeholders) result = result.split(token).join(url)
    if (utf8ByteLength(result) > limits.maxSrcdocBytes) fail('srcdoc-too-large', 'JavaScript 资源展开后超过预览大小限制', { path: from, limit: limits.maxSrcdocBytes })
    return result
  }

  return {
    ensure,
    rewriteCss,
    rewriteJavaScript,
    resourceMeta,
    securityFindings,
    get securityFindingsTruncated() { return securityFindingsTruncated },
    addSecurityFinding,
    limits,
    skippedResources,
    get skippedResourceCount() { return skippedResourceCount },
    get skippedResourcesTruncated() { return skippedResourcesTruncated },
    get totalBytes() { return totalBytes },
  }
}

function sanitizeSvg(source) {
  return String(source)
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject\s*>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, '')
    .replace(/\s+style\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+(?:href|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi, (match, doubleQuoted, singleQuoted, unquoted) => {
      const value = doubleQuoted ?? singleQuoted ?? unquoted ?? ''
      return value.startsWith('#') ? match : ''
    })
}

async function rewriteHtml(source, page, context) {
  const secured = createStrictPreview(source, { mode: 'sanitize', maxHtmlBytes: context.limits.maxHtmlBytes, maxFindings: 1000 })
  let output = secured.safeHtml
  if (typeof output !== 'string') fail('security-reject', 'strict preview 未产出安全 HTML', { mode: secured.mode })
  for (const item of secured.findings) context.addSecurityFinding(item.code, item.element, item.attribute, item.action)
  output = output.replace(/<script\b[^>]*\bsrc\s*=\s*(?:"|')[^"']*(?:javascript:|vbscript:|file:|data:|blob:)[^"']*(?:"|')[^>]*>[\s\S]*?<\/script\s*>/gi, '')
  const edits = []
  scanTags(output, ({ start, end, text, parsed }) => edits.push({ start, end, text, parsed }))
  const rewritten = []
  for (const edit of edits) {
    if (edit.parsed.closing) continue
    if (edit.parsed.lower === 'script') {
      context.addSecurityFinding('script-removed', 'script', null)
      const close = output.toLowerCase().indexOf('</script', edit.end)
      const closing = close >= 0 ? findTagEnd(output, close) : -1
      rewritten.push({ start: edit.start, end: closing >= 0 ? closing : edit.end, value: '' })
      continue
    }
    if (edit.parsed.lower === 'link' && edit.parsed.attrs?.some?.((attr) => attr.lower === 'rel' && /(?:^|\\s)stylesheet(?:\\s|$)/i.test(attr.value))) {
      const href = edit.parsed.attrs.find(attr => attr.lower === 'href')?.value
      if (!href) continue
      const target = resolveWorkspaceResource(href, { root: context.root, page })
      const url = await context.ensure(target.relativePath, 0, 'stylesheet')
      if (!url) {
        rewritten.push({ start: edit.start, end: edit.end, value: '' })
        continue
      }
      const cssText = textOf(context.resourceMeta.get(target.relativePath)?.content || new Uint8Array())
      rewritten.push({ start: edit.start, end: edit.end, value: `<style data-href="${escapeAttribute(href)}">${await context.rewriteCss(cssText, target.relativePath, 0)}</style>` })
      continue
    }
    const tag = await rewriteTag(edit.text, edit.parsed, page, context)
    if (tag !== edit.text) rewritten.push({ start: edit.start, end: edit.end, value: tag })
    const projected = utf8ByteLength(output) + rewritten.reduce((total, item) => total + utf8ByteLength(item.value) - utf8ByteLength(output.slice(item.start, item.end)), 0)
    if (projected > context.limits.maxSrcdocBytes) fail('srcdoc-too-large', 'HTML 资源展开后超过预览大小限制', { bytes: projected, limit: context.limits.maxSrcdocBytes })
  }
  output = applyEdits(output, rewritten)
  const styleRegexp = /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi
  output = await replaceAsync(output, styleRegexp, async (match) => {
    const openEnd = match[0].indexOf('>') + 1
    const closeStart = match[0].toLowerCase().lastIndexOf('</style')
    const body = match[0].slice(openEnd, closeStart)
    return match[0].slice(0, openEnd) + await context.rewriteCss(body, page, 0) + match[0].slice(closeStart)
  }, context.limits.maxSrcdocBytes)
  return output
}

async function rewriteTag(tagText, parsed, page, context) {
  const tag = parsed.lower
  if (tag === 'base') return ''
  if (tag === 'iframe' || tag === 'frame' || tag === 'object' || tag === 'embed' || tag === 'portal') {
    fail('nested-frame', `不允许在预览中嵌套 ${tag}`, { tag })
  }
  if (tag === 'meta' && parsed.attrs.some((attr) => attr.lower === 'http-equiv')) return ''
  const replacements = []
  const additions = []
  const existing = new Set(parsed.attrs.map((attr) => attr.lower))
  for (const attr of parsed.attrs) {
    const name = attr.lower
    const raw = attributeValue(attr.value)
    if (name === 'srcdoc') {
      replacements.push({ start: attr.start, end: attr.end, value: '' })
      continue
    }
    if (name === 'integrity' || name === 'crossorigin' || name === 'referrerpolicy') {
      replacements.push({ start: attr.start, end: attr.end, value: '' })
      continue
    }
    if (name === 'style') {
      const value = await context.rewriteCss(raw, page, 0)
      replacements.push({ start: attr.valueStart, end: attr.valueEnd, value: escapeAttribute(value) })
      continue
    }
    if (name === 'srcset') {
      const parts = parseSrcset(raw)
      const rewritten = []
      for (const part of parts) {
        const kind = referenceKind(part.url)
        if (kind.kind === 'current') fail('invalid-resource-url', 'srcset 不能引用当前文档', { url: part.url })
        const target = resolveWorkspaceResource(part.url, { root: context.root, page })
        const url = await context.ensure(target.relativePath, 0, 'srcset')
        if (url) rewritten.push(`${url}${part.descriptor ? ` ${part.descriptor}` : ''}`)
      }
      replacements.push({ start: attr.valueStart, end: attr.valueEnd, value: escapeAttribute(rewritten.join(', ')) })
      continue
    }
    if (!URL_ATTRIBUTES.has(name) && !FORM_URL_ATTRIBUTES.has(name)) continue
    if (tag === 'img' && name === 'src' && isSafeInlineBitmap(raw)) continue
    const kind = referenceKind(raw)
    if (kind.kind === 'current') {
      if (tag === 'a' || tag === 'area') {
        if (!existing.has('data-aicode-href')) additions.push(` data-aicode-href="${escapeAttribute(raw)}"`)
        replacements.push({ start: attr.valueStart, end: attr.valueEnd, value: '#' })
      } else if (FORM_URL_ATTRIBUTES.has(name)) {
        replacements.push({ start: attr.valueStart, end: attr.valueEnd, value: '#' })
      } else if (RESOURCE_TAGS.has(tag) && (name === 'src' || name === 'href' || name === 'poster' || name === 'background')) {
        replacements.push({ start: attr.start, end: attr.end, value: '' })
      }
      continue
    }
    const target = resolveWorkspaceResource(raw, { root: context.root, page })
    const url = await context.ensure(target.relativePath, 0, name === 'href' ? 'href' : 'resource')
    if (!url) {
      replacements.push({ start: attr.start, end: attr.end, value: tag === 'script' && name === 'src' ? 'src="data:text/javascript;base64,"' : '' })
      continue
    }
    if ((tag === 'a' || tag === 'area') && name === 'href') {
      if (!existing.has('data-aicode-href')) additions.push(` data-aicode-href="${escapeAttribute(raw)}"`)
      replacements.push({ start: attr.valueStart, end: attr.valueEnd, value: '#' })
    } else if (FORM_URL_ATTRIBUTES.has(name)) {
      replacements.push({ start: attr.valueStart, end: attr.valueEnd, value: '#' })
      if (!existing.has(`data-aicode-${name}`)) additions.push(` data-aicode-${name}="${escapeAttribute(raw)}"`)
    } else {
      replacements.push({ start: attr.valueStart, end: attr.valueEnd, value: escapeAttribute(url) })
    }
  }
  let output = applyEdits(tagText, replacements)
  if (additions.length && !parsed.selfClosing) output = output.slice(0, -1) + additions.join('') + '>'
  else if (additions.length) output = output.slice(0, -2) + additions.join('') + '/>'
  return output
}

function findDoctypeOffset(html) {
  let cursor = 0
  while (cursor < html.length) {
    const start = html.indexOf('<', cursor)
    if (start < 0) return -1
    if (html.startsWith('<!--', start)) {
      const close = html.indexOf('-->', start + 4)
      cursor = close < 0 ? html.length : close + 3
      continue
    }
    if (/^<!doctype(?:\\s|>)/i.test(html.slice(start))) {
      const end = findTagEnd(html, start)
      return end < 0 ? -1 : end
    }
    const end = findTagEnd(html, start)
    if (end < 0) return -1
    const parsed = parseAttributes(html.slice(start, end))
    cursor = end
    if (parsed && !parsed.closing && (parsed.lower === 'script' || parsed.lower === 'style')) {
      const close = new RegExp(`</${parsed.lower}\\\\s*>`, 'ig')
      close.lastIndex = end
      const found = close.exec(html)
      if (found) cursor = found.index + found[0].length
      else return -1
    }
  }
  return -1
}

function cspInsertion(html) {
  let headOffset = -1
  let htmlOffset = -1
  scanTags(html, token => {
    if (token.parsed.closing) return
    if (token.parsed.lower === 'head' && headOffset < 0) headOffset = token.end
    if (token.parsed.lower === 'html' && htmlOffset < 0) htmlOffset = token.end
  })
  if (headOffset >= 0) return { offset: headOffset, container: 'head' }
  if (htmlOffset >= 0) return { offset: htmlOffset, container: 'document' }
  const doctypeEnd = findDoctypeOffset(html)
  return { offset: doctypeEnd >= 0 ? doctypeEnd : 0, container: 'document' }
}

export const PREVIEW_CSP = Object.freeze([
  "default-src 'none'",
  "script-src 'unsafe-inline' data:",
  "style-src 'unsafe-inline' data:",
  'img-src data:',
  'font-src data:',
  'media-src data:',
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; '))

// 只检查已去掉运行时策略和桥脚本的清洗快照，普通正文可能包含属性示例。
export function hasUnsafePreviewMarkup(content) {
  if (/<\s*\/?\s*(?:script|iframe|frame|object|embed|base)\b/i.test(content)) return true
  const unsafe = /[\s/](?:on[\w:-]+|srcdoc|http-equiv)\s*=|(?:javascript|vbscript)\s*:/i
  if (!unsafe.test(content)) return false
  const serializedToken = /[^<]+|<!doctype\s+html>|<!--[^<>]*-->|<\/[a-z][\w:-]*>|<[a-z][\w:-]*(?: [^\s"'<>/=]+(?:="[^"<>]*")?)*(?: \/)?>/iy
  let inStyle = false
  while (serializedToken.lastIndex < content.length) {
    const token = serializedToken.exec(content)?.[0]
    if (!token || ((inStyle || token.startsWith('<')) && unsafe.test(token))) return true
    if (/^<style[ >]/i.test(token)) inStyle = true
    if (/^<\/style>$/i.test(token)) inStyle = false
  }
  return inStyle
}

function injectCsp(html) {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(PREVIEW_CSP)}">`
  const insertion = cspInsertion(html)
  const value = insertion.container === 'head' ? meta : `<head>${meta}</head>`
  return html.slice(0, insertion.offset) + value + html.slice(insertion.offset)
}

export const DEFAULT_PICKER_BRIDGE = String.raw`(() => {
  if (window.__aicodePreviewBridge) return;
  window.__aicodePreviewBridge = true;
  const channel = 'aicode-design-studio';
  const version = 1;
  const config = window.__AICODE_PREVIEW_CONFIG__ || {};
  const requestId = config.requestId;
  const studio = channel + ':picker';
  const parentOrigin = window.location?.ancestorOrigins?.[0] || (document.referrer ? new URL(document.referrer).origin : 'null');
  const deliver = message => {
    try { window.parent.postMessage(message, /^https?:\/\//.test(parentOrigin) ? parentOrigin : '*'); } catch (_) {}
  };
  const post = (type, payload) => {
    const message = { channel, version, type, payload };
    if (requestId !== undefined) message.requestId = requestId;
    deliver(message);
  };
  const text = (element) => String(element && (element.innerText || element.textContent || '')).replace(/\s+/g, ' ').trim().slice(0, 2048);
  const selector = (element) => {
    if (!element || !element.tagName) return '';
    if (element.id && /^[A-Za-z_][\w-]*$/.test(element.id)) return '#' + element.id;
    const parts = [];
    let current = element;
    while (current && current.nodeType === 1 && current !== document.documentElement && parts.length < 5) {
      let value = current.tagName.toLowerCase();
      if (current.classList && current.classList.length) {
        const classes = [...current.classList].filter((name) => /^[A-Za-z_][\w-]*$/.test(name)).slice(0, 2);
        if (classes.length) value += '.' + classes.join('.');
      }
      const parent = current.parentElement;
      if (parent) {
        const same = [...parent.children].filter((item) => item.tagName === current.tagName);
        if (same.length > 1) value += ':nth-of-type(' + (same.indexOf(current) + 1) + ')';
      }
      parts.unshift(value);
      current = parent;
    }
    return parts.join(' > ');
  };
  const summary = (element) => {
    if (!element || !element.tagName) return null;
    const item = { tag: element.tagName.toLowerCase(), selector: selector(element) };
    const value = text(element);
    if (value) item.text = value;
    if (element.id) item.id = String(element.id).slice(0, 256);
    if (element.getAttribute('role')) item.role = element.getAttribute('role').slice(0, 256);
    if (element.getAttribute('aria-label')) item.ariaLabel = element.getAttribute('aria-label').slice(0, 256);
    if (element.classList && element.classList.length) item.classes = [...element.classList].slice(0, 32).map((name) => String(name).slice(0, 128));
    return item;
  };
  const finite = (value, fallback = 0) => { const number = Number(value); return Number.isFinite(number) ? number : fallback; };
  const rect = (element) => {
    if (!element || typeof element.getBoundingClientRect !== 'function') return null;
    const box = element.getBoundingClientRect();
    return { x: finite(box.left), y: finite(box.top), width: Math.max(0, finite(box.width)), height: Math.max(0, finite(box.height)) };
  };
  let picking = false;
  const point = (event) => ({ x: finite(event.clientX), y: finite(event.clientY) });
  const tools = ['operate', 'pick', 'box', 'multi', 'mark', 'color', 'measure'];
  const tones = { good: ['#087947', '已修改'], error: ['#c12640', '问题'], active: ['#b64a06', '修改中'], reference: ['#7e35bb', '参考'] };
  const styleKeys = ('color background-color font-size font-weight font-style font-family line-height letter-spacing text-align text-decoration width height min-width min-height max-width max-height display position flex-direction flex-wrap align-items justify-content gap row-gap column-gap padding padding-top padding-right padding-bottom padding-left margin margin-top margin-right margin-bottom margin-left border-width border-color border-style border-radius box-shadow opacity fill stroke stroke-width object-fit').split(' ');
  const validStyle = (name, value) => styleKeys.includes(name) && typeof value === 'string' && value.length > 0 && value.length <= 160
    && /^[a-z0-9#%., +_'"\u3400-\u9fff-]+$/i.test(value.replace(/\b(?:rgba?|hsla?)\([0-9.% ,/+\-]+\)/gi, 'color'))
    && (name !== 'position' || /^(?:relative|static|absolute|sticky)$/.test(value))
    && (!window.CSS || window.CSS.supports(name, value));
  const raster = value => {
    if (typeof value !== 'string' || value.length > 273100 || !/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+={0,2}$/i.test(value)) return false;
    const body = value.slice(value.indexOf(',') + 1);
    return body.length % 4 === 0 && body.length * 3 / 4 - (body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0) <= 204800;
  };
  const record = value => value && typeof value === 'object' && !Array.isArray(value) && Object.prototype.toString.call(value) === '[object Object]';
  const fields = (value, names) => record(value) && Object.keys(value).every(key => names.includes(key));
  const number = n => Number.isFinite(n) && Math.abs(n) <= 100000;
  const validBox = b => fields(b, ['x', 'y', 'width', 'height']) && [b.x, b.y, b.width, b.height].every(number) && b.width >= 0 && b.height >= 0;
  const path = value => {
    if (typeof value !== 'string' || !value || value.length > 1024) return false;
    const parts = value.split(/ *> */);
    return parts.length <= 24 && parts.every(part => /^(?:[.#][a-z_][\w-]*|[a-z][\w-]*(?:\.[a-z_][\w-]*){0,2}(?::nth-(?:of-type|child)\([1-9]\d{0,4}\))?)$/i.test(part));
  };
  const selectable = el => el && document.body?.contains(el) && /^[a-z][a-z0-9-]{0,63}$/i.test(el.localName)
    && !el.closest('style,script,noscript,template,link,title,meta,iframe,object,embed,source,defs,[hidden]');
  const resolve = key => {
    if (!path(key)) return null;
    const nodes = document.querySelectorAll(key);
    return nodes.length === 1 && selectable(nodes[0]) ? nodes[0] : null;
  };
  const keyOf = el => {
    const key = selector(el);
    if (resolve(key) === el) return key;
    const parts = [];
    for (let node = el; node && node !== document.documentElement && parts.length < 24; node = node.parentElement) {
      const tag = node.localName;
      let n = 1;
      for (let prev = node.previousElementSibling; prev; prev = prev.previousElementSibling) if (prev.localName === tag) n++;
      parts.unshift(node === document.body ? 'body' : tag + ':nth-of-type(' + n + ')');
    }
    const fallback = parts.join(' > ');
    return resolve(fallback) === el ? fallback : '';
  };
  const leaf = el => /^(?:a|abbr|address|b|bdi|bdo|blockquote|button|caption|cite|code|data|dd|del|dfn|div|dt|em|figcaption|h[1-6]|i|ins|kbd|label|legend|li|mark|p|pre|q|s|samp|small|span|strong|sub|summary|sup|td|th|time|u|var)$/.test(el.localName)
    && el.namespaceURI === 'http://www.w3.org/1999/xhtml' && (!el.childNodes.length || (el.childNodes.length === 1 && el.firstChild.nodeType === 3)) && el.textContent.length <= 2048;
  const page = b => ({ ...b, x: b.x + finite(window.scrollX), y: b.y + finite(window.scrollY) });
  const screen = b => ({ ...b, x: b.x - finite(window.scrollX), y: b.y - finite(window.scrollY) });
  const bounds = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
  const clean = (s, max) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
  const dockTargets = () => {
    const targets = [];
    let size = 0;
    for (const el of document.body.querySelectorAll('*')) {
      if (!selectable(el) || overlay?.contains(el) || !/^[a-z][a-z0-9]*$/.test(el.localName)) continue;
      const b = page(rect(el));
      const x = Math.max(0, Math.round(b.x)), y = Math.max(0, Math.round(b.y));
      const width = Math.min(innerWidth, Math.round(b.x + b.width)) - x;
      const height = Math.min(innerHeight, Math.round(b.y + b.height)) - y;
      if (width < 2 || height < 2 || width * height > innerWidth * innerHeight * .85) continue;
      const style = getComputedStyle(el);
      if (style.visibility !== 'visible' || style.opacity === '0') continue;
      const parts = [];
      for (let node = el; node !== document.body && parts.length < 24; node = node.parentElement) {
        let n = 1;
        for (let prev = node.previousElementSibling; prev; prev = prev.previousElementSibling) if (prev.localName === node.localName) n++;
        parts.unshift(node.localName + ':nth-of-type(' + n + ')');
      }
      const locator = 'body > ' + parts.join(' > ');
      if (locator.length > 512 || !path(locator) || document.querySelector(locator) !== el) continue;
      const name = clean(el.getAttribute('aria-label') || el.getAttribute('alt') || (el.childElementCount ? '' : el.textContent) || el.localName, 48);
      const target = { name, locator, rect: { x, y, width, height } };
      size += JSON.stringify(target).length;
      if (size > 32000) break;
      targets.push(target);
    }
    return targets;
  };
  const layer = el => ({ selector: keyOf(el), tag: el.localName, text: clean(el === document.body ? '当前页面' : el.getAttribute('aria-label') || el.getAttribute('alt') || text(el), 48) });
  const inspect = el => {
    const style = window.getComputedStyle(el);
    const styles = {};
    for (const name of styleKeys) {
      const value = style.getPropertyValue(name);
      if (validStyle(name, value)) styles[name] = value;
    }
    const item = layer(el);
    const editableText = leaf(el);
    if (editableText) item.text = el.textContent;
    return { ...item, rect: page(rect(el)), styles, editableText };
  };
  let tool = 'operate', epoch = 0, zoom = 1, ink = 'circle', label = '';
  let selected = [], layers = [], focus = null, region = null, marks = [], info = '', flashes = [];
  let overlay, svg, pulse, drag, anchor, timer, queued = false;
  const drafts = new Map();
  const drawing = () => ['mark', 'measure', 'box'].includes(tool);
  const reply = (type, payload) => deliver({ channel: studio, version, type, requestId, epoch, payload });
  const notice = code => reply('notice', { code });
  const restore = el => {
    const saved = drafts.get(el);
    if (!saved) return;
    for (const [key, value] of Object.entries(saved)) {
      if (key === 'text') el.textContent = value;
      else if (value === null) el.removeAttribute(key);
      else el.setAttribute(key, value);
    }
    drafts.delete(el);
  };
  const reset = () => { for (const el of drafts.keys()) restore(el); };
  const preview = ({ selector, changes }) => {
    const el = resolve(selector);
    if (!el || (!drafts.has(el) && drafts.size >= 24) || !fields(changes, ['styles', 'text', 'src'])) return false;
    const { styles = {}, text, src } = changes;
    if (!fields(styles, styleKeys) || !Object.entries(styles).every(([key, value]) => validStyle(key, value))
      || (text !== undefined && (!leaf(el) || typeof text !== 'string' || text.length > 2048 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)))
      || (src !== undefined && (el.localName !== 'img' || !raster(src)))) return false;
    restore(el);
    const saved = { style: el.getAttribute('style') };
    if (text !== undefined) saved.text = el.textContent;
    if (src !== undefined) { saved.src = el.getAttribute('src'); saved.srcset = el.getAttribute('srcset'); }
    drafts.set(el, saved);
    for (const [key, value] of Object.entries(styles)) el.style.setProperty(key, value, 'important');
    if (text !== undefined) el.textContent = text;
    if (src !== undefined) { el.removeAttribute('srcset'); el.setAttribute('src', src); }
    return true;
  };
  const ns = 'http://www.w3.org/2000/svg';
  const blue = '#1760df', red = '#c12745';
  const shape = (name, attrs, content) => {
    const node = document.createElementNS(ns, name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (content) node.textContent = content;
    svg.append(node);
    return node;
  };
  const createOverlay = () => {
    overlay = document.createElement('div');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;display:block!important;z-index:2147483647!important;touch-action:none!important;user-select:none!important;contain:strict!important';
    svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.style.cssText = 'display:block;pointer-events:none;font:600 12px system-ui,sans-serif';
    overlay.attachShadow({ mode: 'closed' }).append(svg);
    document.documentElement.append(overlay);
  };
  const scale = () => Math.min(2, Math.max(0.85, 1 / zoom));
  const badge = (x, y, value, color) => {
    const s = scale();
    const chars = [...value];
    const max = Math.max(2, Math.floor((window.innerWidth - 16) / (12 * s)));
    const label = chars.length > max ? chars.slice(0, max - 1).join('') + '…' : value;
    const width = Math.min(window.innerWidth, Math.max(20, [...label].reduce((n, c) => n + (/[^\x00-\x7f]/.test(c) ? 12 : 7.6), 10)) * s);
    const h = 20 * s;
    x = Math.max(0, Math.min(x, window.innerWidth - width));
    y = Math.max(0, Math.min(y, window.innerHeight - h));
    shape('rect', { x, y, width, height: h, rx: 5 * s, fill: color });
    shape('text', { x: x + 5 * s, y: y + 14 * s, 'font-size': 12 * s, fill: '#fff' }, label);
  };
  const outline = (b, label, color, dashed = false) => {
    if (!validBox(b) || b.x + b.width < 0 || b.y + b.height < 0 || b.x > window.innerWidth || b.y > window.innerHeight) return;
    const s = scale();
    shape('rect', { ...b, fill: color, 'fill-opacity': dashed ? 0.08 : 0.13, stroke: color, 'stroke-width': 1.6 * s, 'stroke-dasharray': dashed ? '6 4' : 'none' });
    if (!dashed) for (const x of [b.x, b.x + b.width]) for (const y of [b.y, b.y + b.height]) {
      shape('rect', { x: x - 2.5 * s, y: y - 2.5 * s, width: 5 * s, height: 5 * s, rx: s, stroke: color, 'stroke-width': 1.4 * s, fill: '#fff' });
    }
    if (label) badge(b.x, b.y > 24 * s ? b.y - 22 * s : b.y + 3 * s, label, color);
  };
  const describe = ({ a, b, kind, value }) => {
    const xy = p => Math.round(p.x) + ',' + Math.round(p.y);
    if (kind === 'text') return '文字(' + xy(a) + ')：' + value;
    if (kind === 'measure') return '测距 ' + Math.round(Math.hypot(a.x - b.x, a.y - b.y)) + 'px（横 ' + Math.round(Math.abs(a.x - b.x)) + '，纵 ' + Math.round(Math.abs(a.y - b.y)) + '）';
    return (kind === 'arrow' ? '箭头 ' : '圈注 ') + '(' + xy(a) + ') → (' + xy(b) + ')';
  };
  const paintMark = m => {
    const a = screen(m.a), b = screen(m.b), s = scale();
    const color = m.kind === 'measure' ? '#7137bc' : red;
    if (Math.max(a.y, b.y) < -32 || Math.min(a.y, b.y) > window.innerHeight + 32) return;
    if (m.kind === 'box') return outline(bounds(a, b), '', blue, true);
    if (m.kind === 'text') return badge(a.x, a.y, m.value, color);
    const stroke = { stroke: color, 'stroke-width': 2.4 * s, fill: 'none', 'stroke-linecap': 'round' };
    if (m.kind === 'circle') {
      shape('ellipse', { ...stroke, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, rx: Math.abs(a.x - b.x) / 2, ry: Math.abs(a.y - b.y) / 2 });
    } else {
      shape('line', { ...stroke, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
      if (m.kind === 'arrow') {
        const angle = Math.atan2(b.y - a.y, b.x - a.x);
        for (const d of [-0.48, 0.48]) shape('line', { ...stroke, x1: b.x, y1: b.y, x2: b.x - 11 * s * Math.cos(angle + d), y2: b.y - 11 * s * Math.sin(angle + d) });
      } else {
        for (const p of [a, b]) shape('circle', { cx: p.x, cy: p.y, r: 4 * s, fill: color });
        badge((a.x + b.x) / 2, (a.y + b.y) / 2, describe(m).split('（')[0], color);
      }
    }
  };
  const names = { body: '页面', img: '图片', svg: '图标', path: '路径', button: '按钮', div: '容器', li: '列表项', ul: '列表', a: '链接', section: '分区', main: '主内容' };
  const render = () => {
    if (!drawing() && !selected.length && !flashes.length && !region && !marks.length && !pulse) {
      overlay?.remove(); overlay = svg = null;
      return;
    }
    if (!overlay) createOverlay();
    overlay.style.setProperty('pointer-events', drawing() ? 'auto' : 'none', 'important');
    svg.replaceChildren();
    if (region) outline(screen(region), '区域', blue, true);
    selected.forEach((el, i) => {
      const name = names[el.localName] || clean(text(el), 6) || el.localName;
      outline(rect(el), (i + 1) + (selected.length === 1 ? ' ' + name : ''), blue);
    });
    marks.forEach(paintMark);
    if (drag) paintMark(drag);
    if (anchor) {
      const p = screen(anchor);
      shape('circle', { cx: p.x, cy: p.y, r: 6 * scale(), fill: '#7137bc', stroke: '#fff', 'stroke-width': 2 });
    }
    flashes.forEach(({ el, box, tone }, i) => outline(el ? rect(el) : screen(box), tone[1] + ' ' + (i + 1), tone[0]));
    if (pulse) {
      const p = screen(pulse);
      const node = shape('circle', { cx: p.x, cy: p.y, r: 8 * scale(), stroke: '#fff', 'stroke-width': 1.6, fill: blue, 'fill-opacity': 0.8 });
      if (!pulse.played && !window.matchMedia?.('(prefers-reduced-motion: reduce), (update: slow)').matches) {
        node.style.transformOrigin = p.x + 'px ' + p.y + 'px';
        node.animate?.([{ transform: 'scale(0.65)', opacity: 1 }, { transform: 'scale(2.1)', opacity: 0 }], { duration: 260, easing: 'ease-out', fill: 'forwards' });
      }
      pulse.played = true;
    }
  };
  const schedule = () => {
    if (queued || !overlay) return;
    queued = true;
    window.requestAnimationFrame(() => { queued = false; render(); });
  };
  for (const name of ['scroll', 'resize', 'load']) window.addEventListener(name, schedule, true);
  const touch = p => {
    const hit = pulse = page(p);
    window.setTimeout(() => { if (hit === pulse) { pulse = null; render(); } }, 280);
  };
  const highlight = ({ items, tone }) => {
    if (!Array.isArray(items) || items.length > 24 || typeof tone !== 'string' || !Object.prototype.hasOwnProperty.call(tones, tone)) return;
    if (!items.every(item => fields(item, ['selector', 'rect']) && (!item.selector || path(item.selector)) && (!item.rect || validBox(item.rect)))) return;
    flashes = [];
    for (const item of items) {
      const el = resolve(item.selector);
      if (el || item.rect) flashes.push({ el, box: item.rect, tone: tones[tone] });
    }
    window.clearTimeout(timer);
    const first = flashes[0];
    if (first) {
      if (first.el) first.el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      else window.scrollTo({ left: first.box.x + (first.box.width - window.innerWidth) / 2, top: first.box.y + (first.box.height - window.innerHeight) / 2, behavior: 'instant' });
      timer = window.setTimeout(() => { flashes = []; render(); }, 2600);
    } else if (items.length) notice('missing');
    render();
  };
  const notes = () => [info, ...marks.map(describe)].filter(Boolean).join('\n');
  const publish = () => {
    render();
    reply('selection', { items: selected.map(inspect), region, notes: notes().slice(0, 1024), layers: layers.map(layer), focus: selected.indexOf(focus), marks: marks.length });
  };
  const chain = el => {
    layers = [];
    for (let node = el; node && node !== document.body && layers.length < 11; node = node.parentElement) {
      if (selectable(node) && keyOf(node)) layers.push(node);
    }
    if (document.body && keyOf(document.body)) layers.push(document.body);
  };
  const colorInfo = el => {
    const style = window.getComputedStyle(el);
    const format = value => {
      const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(value);
      if (rgb) return '#' + rgb.slice(1).map(n => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase();
      return value && validStyle('color', value) ? value : '';
    };
    let bg = '';
    for (let node = el; node && !bg; node = node.parentElement) {
      const value = window.getComputedStyle(node).backgroundColor;
      if (value && value !== 'rgba(0, 0, 0, 0)' && value !== 'transparent') bg = format(value);
    }
    const fg = el.namespaceURI === ns && style.fill !== 'none' ? '填色 ' + (format(style.fill) || '非纯色') : '文字 ' + (format(style.color) || '未知');
    return 'CSS 取色：背景 ' + (bg || '透明') + ' · ' + fg;
  };
  const selectLayer = index => {
    const el = layers[index];
    if (!el || !selected.includes(focus)) return;
    selected = [...new Set(selected.map(item => item === focus ? el : item))];
    focus = el;
    if (tool === 'color') info = colorInfo(el);
    publish();
  };
  const pick = (el, p) => {
    if (!selectable(el) || !keyOf(el) || !validBox(page(rect(el)))) return notice('missing');
    if (tool === 'multi' && !selected.includes(el) && selected.length >= 24) return notice('limit');
    if (tool === 'multi') selected = selected.includes(el) ? selected.filter(item => item !== el) : selected.concat(el);
    else selected = [el];
    focus = selected.includes(el) ? el : selected[selected.length - 1];
    info = tool === 'color' ? colorInfo(el) : '';
    region = null;
    flashes = [];
    if (focus) chain(focus); else layers = [];
    if (p) touch(p); else pulse = null;
    publish();
  };
  const chooseLayer = key => {
    const el = resolve(key);
    if (!el) return notice('missing');
    const box = page(rect(el));
    if (!validBox(box) || !box.width || !box.height || !keyOf(el)) return notice('missing');
    for (let node = el; node; node = node.parentElement) {
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0') return notice('missing');
    }
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    pick(el);
  };
  const boxSelect = box => {
    region = box;
    selected = []; layers = []; focus = null; info = ''; flashes = [];
    let count = 0;
    for (const el of document.body.querySelectorAll('*')) {
      if (++count > 12000) { notice('partial'); break; }
      if (!selectable(el) || selected.some(other => other.contains(el))) continue;
      const r = page(rect(el));
      if (r.width < 1 || r.height < 1 || r.x < box.x - 1 || r.y < box.y - 1 || r.x + r.width > box.x + box.width + 1 || r.y + r.height > box.y + box.height + 1) continue;
      const css = window.getComputedStyle(el);
      if (css.visibility !== 'visible' || css.opacity === '0' || !keyOf(el)) continue;
      if (selected.length === 24) { notice('partial'); break; }
      selected.push(el);
    }
    if (selected.length) { focus = selected[0]; chain(focus); }
    const elements = selected.map(el => ({ tag: el.localName, selector: keyOf(el) }));
    post('region:select', { rect: screen(region), elements });
    publish();
  };
  const cancelDrag = () => {
    drag = null; anchor = null;
    render();
  };
  const pin = event => page(point(event));
  window.addEventListener('pointerdown', event => {
    if (!drawing() || drag?.touchId !== undefined) return;
    if (event.isPrimary === false || event.button !== 0 || drag) return cancelDrag();
    event.preventDefault();
    const kind = tool === 'mark' ? ink : tool;
    if (kind === 'text' && !label.trim()) return notice('label');
    const p = pin(event);
    drag = { id: event.pointerId, a: anchor || p, b: p, kind, value: label };
    try { overlay.setPointerCapture(event.pointerId); } catch (_) {}
    render();
  }, true);
  window.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.id) return;
    event.preventDefault();
    drag.b = pin(event);
    schedule();
  }, true);
  window.addEventListener('pointercancel', event => { if (drag?.id === event.pointerId) cancelDrag(); }, true);
  window.addEventListener('pointerup', event => {
    if (!drag || event.pointerId !== drag.id) return;
    event.preventDefault();
    finishDrag(event);
  }, true);
  function finishDrag(event) {
    const m = drag;
    drag = null;
    m.b = pin(event);
    const b = bounds(m.a, m.b);
    if (!validBox(b)) return cancelDrag();
    if (m.kind === 'measure' && !anchor && Math.hypot(b.width, b.height) < 5) {
      anchor = m.a; render(); notice('second'); return;
    }
    anchor = null;
    if ((m.kind === 'box' || m.kind === 'circle') && Math.min(b.width, b.height) < 4 || m.kind === 'arrow' && Math.hypot(b.width, b.height) < 5) {
      render(); notice('drag'); return;
    }
    if (m.kind === 'box') return boxSelect(b);
    if (marks.length >= 16 || notes().length + describe(m).length + 1 > 850) { render(); notice('marks'); return; }
    marks.push(m);
    publish();
  }
  const clear = () => {
    reset(); selected = []; layers = []; focus = region = pulse = null; marks = []; flashes = []; info = ''; tap = null;
    window.clearTimeout(timer);
    cancelDrag();
  };
  const command = message => {
    if (!fields(message, ['channel', 'type', 'version', 'requestId', 'epoch', 'payload']) || message.version !== version || typeof requestId !== 'string'
      || !/^\S{1,128}$/.test(requestId) || message.requestId !== requestId || !Number.isSafeInteger(message.epoch) || message.epoch < 1) return;
    const data = message.payload;
    if (message.type === 'mode' || message.type === 'clear') {
      if (!fields(data, ['name', 'zoom']) || !tools.includes(data.name) || !Number.isFinite(data.zoom) || data.zoom < 0.05 || data.zoom > 10) return;
      if (message.type === 'mode' && tool === 'box' && data.name === tool && zoom === data.zoom && epoch === message.epoch && drag) return;
      tool = data.name; zoom = data.zoom; epoch = message.epoch; tap = null; picking = false;
      if (message.type === 'clear') { ink = 'circle'; label = ''; clear(); }
      else cancelDrag();
      return;
    }
    if (message.epoch !== epoch) return;
    if (message.type === 'choose-layer' && tool === 'pick' && fields(data, ['selector']) && Object.hasOwn(data, 'selector') && path(data.selector)) chooseLayer(data.selector);
    if (message.type === 'layer' && fields(data, ['index']) && Number.isInteger(data.index)) selectLayer(data.index);
    if (message.type === 'locate' && fields(data, ['index']) && Number.isInteger(data.index) && selected[data.index]) {
      focus = selected[data.index]; chain(focus);
      focus.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      publish();
    }
    if (message.type === 'ink' && tool === 'mark' && fields(data, ['name', 'text']) && ['circle', 'arrow', 'text'].includes(data.name)
      && typeof data.text === 'string' && data.text.length <= 80) { ink = data.name; label = clean(data.text, 80); cancelDrag(); }
    if (message.type === 'undo' && fields(data, []) && marks.length) { marks.pop(); publish(); }
    if (message.type === 'highlight' && fields(data, ['items', 'tone'])) highlight(data);
    if (message.type === 'preview' && fields(data, ['selector', 'changes'])) { if (!preview(data)) notice('preview'); else render(); }
    if (message.type === 'reset' && fields(data, [])) { reset(); render(); }
  };
  const target = (event) => event && event.target && event.target.closest ? event.target.closest('*') : null;
  const onMove = (event) => { if (picking) { const element = target(event); post('element:hover', { element: summary(element), rect: rect(element), point: point(event) }); } };
  const select = (event, element, position) => {
    event.preventDefault();
    event.stopPropagation();
    if (drawing()) return;
    if (tool !== 'operate') pick(element, point(position));
    if (element && element !== overlay) post('element:select', { element: summary(element), rect: rect(element), point: point(position) });
  };
  const onClick = (event) => {
    const element = target(event);
    if (!picking && tool === 'operate') {
      const link = element && element.closest('[data-aicode-page], [data-aicode-href]');
      if (!link) return;
      event.preventDefault();
      post('preview:navigate', { url: link.getAttribute('data-aicode-page') || link.getAttribute('data-aicode-href') || '#' });
      return;
    }
    select(event, element, event);
  };
  let tap = null;
  const withinTap = (touch) => touch && touch.identifier === tap.touch.identifier
    && Math.hypot(touch.clientX - tap.touch.clientX, touch.clientY - tap.touch.clientY) <= 12;
  window.addEventListener('touchstart', (event) => {
    tap = null;
    if (tool === 'box') {
      if (event.cancelable) event.preventDefault();
      if (event.touches.length !== 1) return cancelDrag();
      const finger = event.touches[0];
      const p = pin(finger);
      // 同一次触屏手势也可能先触发 pointerdown，只保留触摸序列负责提交。
      drag = { touchId: finger.identifier, a: p, b: p, kind: 'box' };
      return render();
    }
    if ((!picking && tool === 'operate') || drawing() || event.touches.length !== 1) return;
    const element = target(event);
    if (element && (tool !== 'operate' || element.closest('button:disabled, input:disabled, select:disabled, textarea:disabled'))) {
      tap = { element, touch: event.touches[0], time: event.timeStamp };
    }
  }, { capture: true, passive: false });
  window.addEventListener('touchmove', (event) => {
    if (drag?.touchId !== undefined) {
      if (event.cancelable) event.preventDefault();
      if (event.touches.length !== 1 || event.touches[0].identifier !== drag.touchId) return cancelDrag();
      drag.b = pin(event.touches[0]);
      return schedule();
    }
    if (tap && (event.touches.length !== 1 || !withinTap(event.touches[0]))) tap = null;
  }, { capture: true, passive: false });
  window.addEventListener('touchcancel', () => {
    tap = null;
    if (drag?.touchId !== undefined) cancelDrag();
  }, true);
  window.addEventListener('touchend', (event) => {
    if (drag?.touchId !== undefined) {
      if (event.cancelable) event.preventDefault();
      const finger = event.changedTouches[0];
      if (event.touches.length || finger?.identifier !== drag.touchId) return cancelDrag();
      return finishDrag(finger);
    }
    if (!tap) return;
    const touch = event.changedTouches[0];
    const valid = (picking || tool !== 'operate') && event.cancelable && !event.touches.length && target(event) === tap.element
      && event.timeStamp - tap.time <= 500 && withinTap(touch);
    const element = tap.element;
    tap = null;
    if (valid) select(event, element, touch);
  }, { capture: true, passive: false });
  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('error', (event) => {
    const element = event.target;
    if (element && element !== window && element.tagName) post('preview:resource-error', { tag: element.tagName.toLowerCase(), src: String(element.currentSrc || element.src || element.href || '').slice(0, 2048), message: '资源加载失败' });
    else {
      const payload = { message: String(event.message || '运行时错误').slice(0, 4096), name: 'Error' };
      if (Number.isInteger(Number(event.lineno)) && Number(event.lineno) >= 0) payload.line = Number(event.lineno);
      if (Number.isInteger(Number(event.colno)) && Number(event.colno) >= 0) payload.column = Number(event.colno);
      post('preview:runtime-error', payload);
    }
  }, true);
  window.addEventListener('unhandledrejection', (event) => post('preview:runtime-error', { message: String(event.reason && event.reason.message || event.reason || '未处理的 Promise 拒绝').slice(0, 4096), name: 'UnhandledRejection' }));
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || window.parent === window || !record(event.data)) return;
    const message = event.data;
    if (message.channel === studio) {
      if (event.origin === parentOrigin) command(message);
      return;
    }
    if (event.origin !== undefined && event.origin !== parentOrigin || message.requestId !== undefined && message.requestId !== requestId) return;
    if (message.channel === channel && message.version === version) {
      if (message.type === 'picker:dock' && message.requestId === requestId && event.ports?.length === 1) {
        event.ports[0].postMessage({ fingerprint: config.fingerprint, width: innerWidth, height: innerHeight, targets: dockTargets() });
        event.ports[0].close();
      }
      if (message.type === 'picker:start') picking = true;
      if (message.type === 'picker:stop') { picking = false; tap = null; }
      if (message.type === 'picker:refresh') post('preview:state-change', { state: 'refresh-requested', detail: String(config.fingerprint || '') });
      return;
    }
    if (message.dshDesign === 1 && message.type === 'pick') picking = true;
  });
  const ready = () => post('preview:ready', { title: String(document.title || '').slice(0, 256), viewport: { width: Math.max(1, window.innerWidth || 1), height: Math.max(1, window.innerHeight || 1) }, capabilities: ['picker', 'hover', 'select', 'navigate', 'sandbox'] });
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', ready, { once: true }); else window.setTimeout(ready, 0);
})();`

export function injectPickerBridge(html, options = {}) {
  if (typeof html !== 'string') fail('invalid-html', 'srcdoc 必须是字符串')
  const fingerprint = typeof options.fingerprint === 'string' ? options.fingerprint : ''
  const entry = typeof options.entry === 'string' ? options.entry : ''
  const bridge = typeof options.bridgeScript === 'string' ? options.bridgeScript : DEFAULT_PICKER_BRIDGE
  if (utf8ByteLength(bridge) > 256 * 1024) fail('bridge-too-large', 'picker bridge 超过大小限制')
  const requestId = typeof options.requestId === 'string' ? options.requestId : undefined
  const config = JSON.stringify({ fingerprint, entry, version: PREVIEW_PROTOCOL_VERSION, requestId })
  const source = `<script data-aicode-preview-bridge>window.__AICODE_PREVIEW_CONFIG__=${escapeInlineScript(config)};${escapeInlineScript(bridge)}</script>`
  const at = html.toLowerCase().lastIndexOf('</body>')
  return at >= 0 ? html.slice(0, at) + source + html.slice(at) : html + source
}

function digestBytes(bytes) {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index])
  return hashText(binary)
}

function hashText(value) {
  const bytes = encodeText(value)
  const state = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35]
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index]
    for (let lane = 0; lane < state.length; lane += 1) {
      state[lane] ^= (byte + lane * 0x3d) & 255
      state[lane] = Math.imul(state[lane], 0x01000193 + lane * 2) >>> 0
      state[lane] = (state[lane] ^ (state[lane] >>> (13 + lane))) >>> 0
    }
  }
  return state.map(value => value.toString(16).padStart(8, '0')).join('')
}

export function fingerprintPreview(input = {}) {
  let source = `${input.protocol || PREVIEW_PROTOCOL_VERSION}\0${input.entry || ''}\0${input.srcdoc || input.html || ''}\0${input.bridgeScript || ''}\0`
  const resources = input.resources || input.resourceMap || {}
  const entries = resources instanceof Map ? [...resources.entries()] : Object.entries(resources)
  entries.sort((left, right) => String(left[0]).localeCompare(String(right[0])))
  for (const [key, value] of entries) source += `${key}\0${value && typeof value === 'object' && value.url ? value.url : String(value)}\0`
  return hashText(source)
}

export const computePreviewFingerprint = fingerprintPreview

function readExportedSnapshot(html, root, entry, limits) {
  if (!html.startsWith('<!doctype html>\n<html lang="zh-CN" data-aicode-snapshot="1">')) return null
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#13': '\r', '#10': '\n', '#9': '\t' }
  const pages = []
  const images = new Map()
  const frames = html.matchAll(/<iframe class="screen-frame" [^<>]*? sandbox="" [^<>]*? inert srcdoc="([^"<>]+)"><\/iframe>/g)
  for (const frame of frames) {
    const doc = frame[1].replace(/&(amp|lt|gt|quot|#39|#13|#10|#9);/g, (_, key) => entities[key])
    const body = doc.indexOf('</head><body>')
    if (body < 0 || !doc.endsWith('</body></html>')) fail('invalid-snapshot', '快照内容不完整。')
    const page = doc.slice(body + '</head><body>'.length, -'</body></html>'.length)
    // 快照只从自身还原栅格图片，不能借由相对引用读取导出目录中的其他文件。
    pages.push(page.replace(/(<img\b[^<>]*?\s)src="data:image\/(png|jpeg|webp|gif);base64,([a-z0-9+/]+={0,2})"/gi, (match, prefix, mime, data) => {
      if (images.size >= limits.maxResources || data.length > Math.ceil(limits.maxResourceBytes / 3) * 4) return prefix
      const name = `snapshot-image-${images.size}.${mime.toLowerCase()}`
      let bytes
      try { bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0)) } catch { return prefix }
      images.set(resolvePath(root, resolveWorkspaceResource(name, { root, page: entry }).relativePath), bytes)
      return `${prefix}src="${name}"`
    }))
  }
  if (!pages.length) fail('invalid-snapshot', '没有找到可预览的快照画面。')
  return { html: pages.join('\n<hr>\n'), adapter: { readFile: (path) => images.get(path) ?? null } }
}

export async function packageWorkspacePreview(input, options = {}) {
  const request = typeof input === 'string' ? { entry: input } : (input && typeof input === 'object' ? input : {})
  const scriptPolicy = request.scriptPolicy ?? options.scriptPolicy ?? 'strip'
  if (scriptPolicy !== 'strip') fail('unsupported-script-policy', '用户 HTML 脚本只能移除；不支持在预览中执行工作区脚本', { scriptPolicy })
  const root = String(request.root ?? request.workspaceRoot ?? options.root ?? '.')
  const entry = relativeEntry(root, request.entry ?? request.file ?? options.entry ?? 'index.html')
  const adapter = request.adapter ?? options.adapter
  const limits = normalizeLimits({ ...options, ...request.limits, ...request })
  let html
  if (typeof request.html === 'string') html = request.html
  else {
    adapterMethods(adapter)
    const file = await readWorkspaceFile(adapter, root, entry, { kind: 'html' })
    if (!file) fail('entry-not-found', `找不到 HTML 入口：${entry}`, { path: entry })
    if (file.bytes.byteLength > limits.maxHtmlBytes) fail('html-too-large', 'HTML 入口超过大小限制', { bytes: file.bytes.byteLength, limit: limits.maxHtmlBytes })
    html = textOf(file.bytes)
  }
  if (utf8ByteLength(html) > limits.maxHtmlBytes) fail('html-too-large', 'HTML 入口超过大小限制', { bytes: utf8ByteLength(html), limit: limits.maxHtmlBytes })
  const snapshot = readExportedSnapshot(html, root, entry, limits)
  const context = makeResourceContext(snapshot?.adapter ?? adapter, root, limits, { entry })
  context.root = root
  context.entry = entry
  let srcdoc = await rewriteHtml(snapshot?.html ?? html, entry, context)
  srcdoc = injectCsp(srcdoc)
  const resourceMap = Object.create(null)
  const resourceEntries = Object.create(null)
  for (const [relative, meta] of context.resourceMeta) {
    resourceMap[relative] = meta.url
    resourceEntries[relative] = { path: meta.path, mime: meta.mime, bytes: meta.bytes, fingerprint: meta.fingerprint, url: meta.url }
  }
  const bridgeScript = request.bridgeScript ?? options.bridgeScript ?? DEFAULT_PICKER_BRIDGE
  const requestId = request.requestId ?? options.requestId
  const fingerprint = fingerprintPreview({ entry, srcdoc, resources: resourceMap, bridgeScript, protocol: PREVIEW_PROTOCOL_VERSION })
  srcdoc = injectPickerBridge(srcdoc, {
    fingerprint,
    entry,
    requestId,
    bridgeScript,
  })
  if (utf8ByteLength(srcdoc) > limits.maxSrcdocBytes) fail('srcdoc-too-large', '打包后的 srcdoc 超过大小限制', { bytes: utf8ByteLength(srcdoc), limit: limits.maxSrcdocBytes })
  const frozenResourceMap = Object.freeze(resourceMap)
  const frozenEntries = Object.freeze(resourceEntries)
  const frame = Object.freeze({
    srcdoc,
    sandbox: SANDBOX_ATTRIBUTE,
    referrerPolicy: 'no-referrer',
    allow: '',
  })
  return Object.freeze({
    kind: 'aicode-preview',
    protocol: PREVIEW_PROTOCOL_VERSION,
    sanitized: true,
    scriptPolicy: 'strip',
    findings: Object.freeze([
      ...context.securityFindings,
      ...context.skippedResources.map(({ path: resourcePath, reason }) => Object.freeze({ code: reason, element: 'resource', attribute: resourcePath, action: 'removed' })),
    ]),
    findingsTruncated: context.securityFindingsTruncated || context.skippedResourcesTruncated,
    root,
    entry,
    srcdoc,
    resourceMap: frozenResourceMap,
    resources: frozenResourceMap,
    resourceEntries: frozenEntries,
    resourceCount: context.resourceMeta.size,
    totalResourceBytes: context.totalBytes,
    degraded: context.skippedResourceCount > 0 || context.securityFindings.some(item => item.code !== 'navigation-rewritten'),
    skippedResources: Object.freeze(context.skippedResources.slice()),
    skippedResourceCount: context.skippedResourceCount,
    skippedResourcesTruncated: context.skippedResourcesTruncated,
    fingerprint,
    version: fingerprint,
    sandbox: SANDBOX_ATTRIBUTE,
    frame,
    limits,
  })
}

export const buildPreview = packageWorkspacePreview
export const bundlePreview = packageWorkspacePreview
export const createPreviewPackage = packageWorkspacePreview
export const createPreviewModel = packageWorkspacePreview

function plainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function jsonValue(value, depth = 0, seen = new WeakSet()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return typeof value !== 'string' || value.length <= 8192
  if (typeof value === 'number') return Number.isFinite(value)
  if (depth > 8 || typeof value !== 'object' || seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) {
    const valid = value.length <= 128 && value.every((item) => jsonValue(item, depth + 1, seen))
    seen.delete(value)
    return valid
  }
  if (!plainObject(value)) return false
  const keys = Object.keys(value)
  const valid = keys.length <= 128 && keys.every((key) => !NO_PROTO_KEYS.has(key) && key.length <= 128 && jsonValue(value[key], depth + 1, seen))
  seen.delete(value)
  return valid
}

function messageBytes(value) {
  try { return utf8ByteLength(JSON.stringify(value)) } catch { return Infinity }
}

function validNavigationUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2048 || /[\u0000-\u0020]/.test(value)) return false
  return !DANGEROUS_SCHEMES.test(value) && !/^(?:https?:|\/\/)/i.test(value)
}

function boundedString(value, min, max) {
  return typeof value === 'string' && value.length >= min && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value)
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function onlyKeys(value, allowed, required = []) {
  const allowedSet = new Set(allowed)
  return Object.keys(value).every((key) => allowedSet.has(key) && !NO_PROTO_KEYS.has(key))
    && required.every((key) => Object.prototype.hasOwnProperty.call(value, key))
}

function validPoint(value) {
  return plainObject(value) && onlyKeys(value, ['x', 'y'], ['x', 'y'])
    && finiteNumber(value.x) && finiteNumber(value.y)
    && Math.abs(value.x) <= 100000 && Math.abs(value.y) <= 100000
}

function validRect(value) {
  return plainObject(value) && onlyKeys(value, ['x', 'y', 'width', 'height'], ['x', 'y', 'width', 'height'])
    && finiteNumber(value.x) && finiteNumber(value.y) && finiteNumber(value.width) && finiteNumber(value.height)
    && Math.abs(value.x) <= 100000 && Math.abs(value.y) <= 100000
    && value.width >= 0 && value.height >= 0 && value.width <= 100000 && value.height <= 100000
}

function validViewport(value) {
  return plainObject(value) && onlyKeys(value, ['width', 'height'], ['width', 'height'])
    && Number.isInteger(value.width) && Number.isInteger(value.height)
    && value.width > 0 && value.height > 0 && value.width <= 100000 && value.height <= 100000
}

function validElement(value) {
  if (value === null) return true
  if (!plainObject(value) || !onlyKeys(value, ['tag', 'selector', 'text', 'role', 'ariaLabel', 'id', 'classes'], ['tag', 'selector'])) return false
  if (!boundedString(value.tag, 1, 64) || !/^[a-z][a-z0-9-]*$/i.test(value.tag)) return false
  if (!boundedString(value.selector, 1, 1024)) return false
  for (const key of ['text', 'role', 'ariaLabel', 'id']) {
    if (value[key] !== undefined && !boundedString(value[key], 0, key === 'text' ? 2048 : 256)) return false
  }
  return value.classes === undefined || (Array.isArray(value.classes) && value.classes.length <= 32 && value.classes.every((item) => boundedString(item, 1, 128)))
}

function validStringArray(value, maxItems, maxLength) {
  return Array.isArray(value) && value.length <= maxItems && value.every((item) => boundedString(item, 1, maxLength))
}

function validatePayload(type, payload) {
  if (!plainObject(payload)) return false
  switch (type) {
    case 'preview:ready':
      return onlyKeys(payload, ['title', 'viewport', 'capabilities'])
        && (payload.title === undefined || boundedString(payload.title, 0, 256))
        && (payload.viewport === undefined || validViewport(payload.viewport))
        && (payload.capabilities === undefined || validStringArray(payload.capabilities, 32, 64))
    case 'preview:navigate':
      return onlyKeys(payload, ['url'], ['url']) && validNavigationUrl(payload.url)
    case 'preview:runtime-error':
      return onlyKeys(payload, ['message', 'name', 'stack', 'line', 'column'], ['message'])
        && boundedString(payload.message, 1, 4096)
        && (payload.name === undefined || boundedString(payload.name, 0, 256))
        && (payload.stack === undefined || boundedString(payload.stack, 0, 8192))
        && (payload.line === undefined || (Number.isInteger(payload.line) && payload.line >= 0 && payload.line <= 100000000))
        && (payload.column === undefined || (Number.isInteger(payload.column) && payload.column >= 0 && payload.column <= 100000000))
    case 'preview:resource-error':
      return onlyKeys(payload, ['tag', 'src', 'message'], ['tag'])
        && boundedString(payload.tag, 1, 64) && /^[a-z][a-z0-9-]*$/i.test(payload.tag)
        && (payload.src === undefined || boundedString(payload.src, 0, 2048))
        && (payload.message === undefined || boundedString(payload.message, 0, 1024))
    case 'preview:state-change':
      return onlyKeys(payload, ['state', 'detail'], ['state'])
        && boundedString(payload.state, 1, 128) && /^[a-z][a-z0-9._:-]*$/i.test(payload.state)
        && (payload.detail === undefined || boundedString(payload.detail, 0, 1024))
    case 'element:hover':
      return onlyKeys(payload, ['element', 'rect', 'point'], ['element', 'rect', 'point'])
        && validElement(payload.element) && (payload.rect === null || validRect(payload.rect)) && validPoint(payload.point)
    case 'element:select':
      return onlyKeys(payload, ['element', 'rect', 'point'], ['element', 'rect'])
        && validElement(payload.element) && validRect(payload.rect) && (payload.point === undefined || validPoint(payload.point))
    case 'region:select':
      return onlyKeys(payload, ['rect', 'elements'], ['rect', 'elements'])
        && validRect(payload.rect) && Array.isArray(payload.elements) && payload.elements.length <= 128 && payload.elements.every((item) => validElement(item) && item !== null)
    case 'text-edit-request':
      return onlyKeys(payload, ['element', 'text', 'range'], ['element', 'text'])
        && validElement(payload.element) && payload.element !== null && boundedString(payload.text, 0, 4096)
        && (payload.range === undefined || (plainObject(payload.range) && onlyKeys(payload.range, ['start', 'end'], ['start', 'end'])
          && Number.isInteger(payload.range.start) && Number.isInteger(payload.range.end)
          && payload.range.start >= 0 && payload.range.end >= payload.range.start && payload.range.end <= 100000))
    default:
      return false
  }
}

export function validateIframeMessage(value, options = {}) {
  if (!plainObject(value)) return { ok: false, code: 'not-object' }
  const keys = Object.keys(value)
  if (keys.some((key) => !['channel', 'version', 'type', 'requestId', 'payload'].includes(key) || NO_PROTO_KEYS.has(key))) return { ok: false, code: 'invalid-envelope' }
  if (value.channel !== PREVIEW_CHANNEL) return { ok: false, code: 'wrong-channel' }
  if (value.version !== PREVIEW_PROTOCOL_VERSION) return { ok: false, code: 'wrong-version' }
  if (typeof value.type !== 'string' || !MESSAGE_TYPE_SET.has(value.type)) return { ok: false, code: 'unknown-type' }
  if (value.requestId !== undefined && (typeof value.requestId !== 'string' || !value.requestId || value.requestId.length > 128 || /\s/.test(value.requestId))) return { ok: false, code: 'invalid-request-id' }
  if (!jsonValue(value.payload)) return { ok: false, code: 'non-json-payload' }
  const payloadBytes = messageBytes(value.payload)
  if (payloadBytes > (options.maxPayloadBytes ?? 32 * 1024)) return { ok: false, code: 'payload-too-large', payloadBytes }
  if (!validatePayload(value.type, value.payload)) return { ok: false, code: 'invalid-payload', payloadBytes }
  const totalBytes = messageBytes(value)
  if (totalBytes > (options.maxMessageBytes ?? 40 * 1024)) return { ok: false, code: 'message-too-large', payloadBytes }
  return { ok: true, message: value, payloadBytes }
}

export function createPreviewMessage(type, payload, requestId) {
  if (!MESSAGE_TYPE_SET.has(type)) throw new TypeError(`Unsupported preview message type: ${String(type)}`)
  const message = { channel: PREVIEW_CHANNEL, version: PREVIEW_PROTOCOL_VERSION, type, payload }
  if (requestId !== undefined) message.requestId = requestId
  const result = validateIframeMessage(message)
  if (!result.ok) throw new TypeError(`Invalid preview message: ${result.code}`)
  return Object.freeze(message)
}

export function validateIframeMessageEvent(event, iframeWindow, options = {}) {
  if (!event || typeof event !== 'object') return { ok: false, code: 'invalid-event' }
  if (event.source !== iframeWindow) return { ok: false, code: 'source-mismatch' }
  const expectedOrigin = options.expectedOrigin ?? SANDBOX_ORIGIN
  if (event.origin !== expectedOrigin) return { ok: false, code: 'origin-mismatch' }
  return validateIframeMessage(event.data, options)
}

export function createIframeMessageListener(options = {}) {
  const eventTarget = options.eventTarget ?? globalThis
  const iframeWindow = options.iframeWindow ?? options.frame?.contentWindow
  if (!eventTarget || typeof eventTarget.addEventListener !== 'function' || typeof eventTarget.removeEventListener !== 'function') throw new TypeError('message event target is required')
  if (!iframeWindow) throw new TypeError('iframeWindow is required')
  const handleMessage = (event) => {
    const result = validateIframeMessageEvent(event, iframeWindow, options)
    if (!result.ok) {
      if (typeof options.onInvalid === 'function') options.onInvalid(result, event)
      return null
    }
    if (typeof options.onMessage === 'function') options.onMessage(result.message, event)
    return result.message
  }
  eventTarget.addEventListener('message', handleMessage)
  return Object.freeze({
    handleMessage,
    dispose() { eventTarget.removeEventListener('message', handleMessage) },
  })
}

export function listenIframeMessages(options = {}) {
  return createIframeMessageListener(options).dispose
}

export const listenPreviewMessages = listenIframeMessages
export const createMessageListener = createIframeMessageListener

function normalizeChangedPath(value, root) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) fail('invalid-refresh-path', '刷新路径无效')
  const text = value.trim()
  if (text.includes('\\')) fail('invalid-refresh-path', '刷新路径必须使用正斜线', { path: text })
  if (text.startsWith('/')) {
    const rel = relativePath(normalizePath(root), normalizePath(text))
    if (!rel) fail('refresh-path-out-of-scope', '刷新路径不在工作区内', { path: text })
    return normalizedRelative(rel, 'refresh path')
  }
  return normalizedRelative(text, 'refresh path')
}

export function createRefreshPlan(input = {}) {
  const previousVersion = typeof input.previousVersion === 'string' && input.previousVersion ? input.previousVersion : null
  const nextVersionValue = input.nextVersion ?? input.version
  const nextVersion = typeof nextVersionValue === 'string' && nextVersionValue ? nextVersionValue : null
  const root = input.root ?? '.'
  const source = input.changedPaths ?? input.changedFiles ?? input.changed ?? []
  const paths = Array.isArray(source) ? source : [source]
  if (paths.some((item) => typeof item !== 'string' || !item.trim())) fail('invalid-refresh-path', '刷新路径列表中的每项都必须是非空字符串')
  const changedPaths = [...new Set(paths.map((item) => normalizeChangedPath(item, root)))].sort()
  const forced = input.force === true
  const versionChanged = nextVersion !== null && nextVersion !== previousVersion
  const refresh = forced || versionChanged || changedPaths.length > 0
  const reason = forced ? 'forced' : versionChanged ? 'version-changed' : changedPaths.length ? 'files-changed' : 'unchanged'
  return Object.freeze({
    kind: 'preview-refresh',
    refresh,
    shouldRefresh: refresh,
    action: refresh ? 'reload' : 'noop',
    reason,
    previousVersion,
    version: nextVersion,
    changedPaths: Object.freeze(changedPaths),
    debounceMs: finiteDelay(input.debounceMs, 100, 'debounceMs'),
  })
}

export function updatePreviewVersion(model, next = {}) {
  if (!model || typeof model !== 'object') throw new TypeError('preview model is required')
  const fingerprint = typeof next === 'string' ? next : next && typeof next === 'object' ? next.fingerprint || next.version || fingerprintPreview(model) : fingerprintPreview(model)
  if (typeof fingerprint !== 'string' || !fingerprint || fingerprint.length > 128) throw new TypeError('preview fingerprint must be a non-empty bounded string')
  return Object.freeze({ ...model, fingerprint, version: fingerprint })
}

export function createRefreshScheduler(options = {}) {
  const delay = finiteDelay(options.debounceMs, 100, 'debounceMs')
  const clock = options.clock || globalThis
  if (!clock || typeof clock.setTimeout !== 'function' || typeof clock.clearTimeout !== 'function') throw new TypeError('refresh clock must provide setTimeout and clearTimeout')
  let timer = null
  let disposed = false
  let pendingVersion = typeof options.version === 'string' ? options.version : null
  let pendingPrevious = pendingVersion
  let pendingPaths = new Set()
  let pendingForce = false
  let lastPlan = null
  const flush = () => {
    if (disposed) return null
    if (timer !== null) { clock.clearTimeout(timer); timer = null }
    const plan = createRefreshPlan({ previousVersion: pendingPrevious, nextVersion: pendingVersion, changedPaths: [...pendingPaths], force: pendingForce, root: options.root, debounceMs: delay })
    pendingPaths = new Set()
    pendingForce = false
    pendingPrevious = pendingVersion
    if (!plan.refresh) return null
    lastPlan = plan
    if (typeof options.onRefresh === 'function') options.onRefresh(plan)
    return plan
  }
  const schedule = (change = {}) => {
    if (disposed) return null
    const plan = createRefreshPlan({ previousVersion: pendingPrevious, nextVersion: change.version ?? change.nextVersion ?? pendingVersion, changedPaths: change.changedPaths ?? change.changedFiles ?? change.changed ?? [], force: change.force === true, root: options.root, debounceMs: delay })
    if (plan.version !== null) pendingVersion = plan.version
    for (const item of plan.changedPaths) pendingPaths.add(item)
    pendingForce = pendingForce || plan.refresh && (plan.reason === 'forced' || plan.reason === 'version-changed')
    if (plan.refresh) {
      if (timer !== null) clock.clearTimeout(timer)
      timer = clock.setTimeout(() => { timer = null; flush() }, delay)
    }
    return plan
  }
  const cancel = () => {
    if (timer !== null) { clock.clearTimeout(timer); timer = null }
    pendingPaths = new Set()
    pendingForce = false
  }
  const dispose = () => { cancel(); disposed = true }
  return Object.freeze({
    schedule,
    flush,
    cancel,
    dispose,
    getSnapshot() { return Object.freeze({ disposed, pendingVersion, pendingPaths: Object.freeze([...pendingPaths].sort()), timerActive: timer !== null, lastPlan }) },
  })
}

export const createPreviewRefreshPlan = createRefreshPlan
export const createPreviewRefreshScheduler = createRefreshScheduler

export function createSandboxFrame(model) {
  if (!model || typeof model.srcdoc !== 'string') throw new TypeError('preview model with srcdoc is required')
  return Object.freeze({
    srcdoc: model.srcdoc,
    sandbox: SANDBOX_ATTRIBUTE,
    referrerPolicy: 'no-referrer',
    allow: '',
  })
}

export const createPreviewFrame = createSandboxFrame
