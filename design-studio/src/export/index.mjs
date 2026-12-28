const TEXT_ENCODER = typeof TextEncoder === 'function' ? new TextEncoder() : null

export const EXPORT_SCHEMA_VERSION = 1
export const HTML_DEMO_SCHEMA_VERSION = 1
export const EXPORT_FORMATS = Object.freeze(['html', 'zip', 'pdf', 'png'])
export const INLINE_URL_KINDS = Object.freeze(['html', 'css', 'image'])

export const DEFAULT_EXPORT_LIMITS = Object.freeze({
  maxScreens: 1000,
  maxScreenHtmlBytes: 48 * 1024 * 1024,
  maxTotalHtmlBytes: 150 * 1024 * 1024,
  maxScreenCssBytes: 16 * 1024 * 1024,
  maxTotalCssBytes: 64 * 1024 * 1024,
  maxAssetEntries: 2000,
  maxAssetBytes: 16 * 1024 * 1024,
  maxTotalAssetBytes: 64 * 1024 * 1024,
  maxTitleLength: 500,
  maxIdLength: 128,
  maxPathLength: 1024,
  maxOptionsBytes: 64 * 1024,
  maxInlineBytes: 16 * 1024 * 1024,
  maxInlineAssets: 2000,
  maxCssDepth: 8,
  maxOutputBytes: 150 * 1024 * 1024,
  maxZipEntries: 2000,
  maxZipEntryBytes: 64 * 1024 * 1024,
  maxZipTotalBytes: 150 * 1024 * 1024,
  maxZipPathDepth: 16,
  maxDataNodes: 200_000,
})

const IMAGE_MIME = Object.freeze({
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
})

const ASSET_MIME = Object.freeze({
  ...IMAGE_MIME,
  '.css': 'text/css',
  '.eot': 'application/vnd.ms-fontobject',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.otf': 'font/otf',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
})

const FORMAT_ALIASES = Object.freeze({
  html: 'html',
  htm: 'html',
  zip: 'zip',
  pdf: 'pdf',
  png: 'png',
})

const UNSAFE_SCHEME_RE = /^(?:javascript|vbscript|file):/i
const DANGEROUS_DATA_RE = /^data\s*:\s*(?:text\/html|application\/(?:javascript|x-javascript|ecmascript))(?:[;,]|$)/i
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/
const CSS_EXT_RE = /(?:^|\.)css$/i
const IMAGE_EXT_RE = /(?:^|)\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i
const SENSITIVE_NAME_RE = /^(?:\.env(?:\..*)?|\.npmrc|\.yarnrc(?:\.yml)?|\.git(?:ignore|config)?|\.hg|\.svn|\.ssh|\.aws|\.azure|\.docker|\.kube|id_(?:rsa|dsa|ecdsa|ed25519)|authorized_keys|known_hosts|credentials?(?:\.[^/]*)?|secrets?(?:\.[^/]*)?|private\.(?:key|pem)|server\.(?:key|pem)|config(?:\.local)?\.json)$/i
const SENSITIVE_EXT_RE = /\.(?:pem|key|p12|pfx)$/i
const HTML_TEXT_ATTR_RE = /\s+([A-Za-z_:][\w:.-]*)(\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
const TAG_RE = /<([A-Za-z][\w:-]*)(?:\s[^<>]*?)?>/g
const STYLE_BLOCK_RE = /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi
const LINK_TAG_RE = /<link\b([^>]*)>/gi
const CSS_URL_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)'"`]+))\s*\)/gi
const CSS_IMPORT_RE = /@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)'"`]+))\s*\)|"([^"]*)"|'([^']*)')([^;]*);/gi

export class ExportError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'ExportError'
    this.code = code
    this.details = Object.freeze({ ...details })
  }
}

function fail(code, message, details = {}) {
  throw new ExportError(code, message, details)
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function own(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key)
}

function utf8Bytes(value) {
  const text = String(value)
  if (TEXT_ENCODER) return TEXT_ENCODER.encode(text).byteLength
  return unescape(encodeURIComponent(text)).length
}

function asBytes(value, field = 'data') {
  if (value instanceof Uint8Array) return value
  if (typeof ArrayBuffer === 'function' && value instanceof ArrayBuffer) return new Uint8Array(value)
  if (typeof value === 'string') {
    if (TEXT_ENCODER) return TEXT_ENCODER.encode(value)
    const encoded = unescape(encodeURIComponent(value))
    const bytes = new Uint8Array(encoded.length)
    for (let index = 0; index < encoded.length; index++) bytes[index] = encoded.charCodeAt(index)
    return bytes
  }
  fail('invalid-input', `${field} 必须是字符串、ArrayBuffer 或 Uint8Array`, { field })
}

function bytesOf(value, field = 'data') {
  if (value instanceof Uint8Array) return value.byteLength
  if (typeof ArrayBuffer === 'function' && value instanceof ArrayBuffer) return value.byteLength
  if (typeof value === 'string') return utf8Bytes(value)
  fail('invalid-input', `${field} 不是可计量的数据`, { field })
}

function mergeLimits(input = {}) {
  if (!isPlainObject(input)) fail('invalid-input', 'limits 必须是普通对象', { field: 'limits' })
  const output = { ...DEFAULT_EXPORT_LIMITS }
  for (const key of Object.keys(DEFAULT_EXPORT_LIMITS)) {
    if (!own(input, key)) continue
    const value = input[key]
    if (!Number.isSafeInteger(value) || value < 0) fail('invalid-input', `limits.${key} 必须是非负安全整数`, { field: `limits.${key}`, value })
    output[key] = value
  }
  return output
}

function tooLarge(field, actual, limit, details = {}) {
  fail('too-large', `${field} 超出上限：${actual} > ${limit}`, { field, actual, limit, ...details })
}

function invalidString(value, field, max, { required = false } = {}) {
  if (value === undefined && !required) return null
  if (typeof value !== 'string' || (required && value.trim() === '')) {
    return { path: field, code: 'invalid-string', message: `${field} 必须是长度不超过 ${max} 的字符串`, max }
  }
  if (value.length > max) {
    return { path: field, code: 'too-large', message: `${field} 超出长度上限：${value.length} > ${max}`, max, actual: value.length }
  }
  return null
}

function addError(errors, path, code, message, details = {}) {
  errors.push({ path, code, message, ...details })
}

function validateFinitePositive(value, field, errors, { integer = false, max = Number.MAX_SAFE_INTEGER } = {}) {
  const valid = integer
    ? Number.isSafeInteger(value) && value > 0 && value <= max
    : Number.isFinite(value) && value > 0 && value <= max
  if (!valid) addError(errors, field, 'invalid-number', `${field} 必须是范围内的正数`, { max, integer })
}

function validateJsonValue(value, path, errors, seen = new Set(), depth = 0, bytes = { value: 0, nodes: 0, limit: DEFAULT_EXPORT_LIMITS.maxDataNodes }) {
  bytes.nodes = (bytes.nodes || 0) + 1
  if (bytes.nodes > (bytes.limit || DEFAULT_EXPORT_LIMITS.maxDataNodes)) {
    if (!bytes.exceeded) addError(errors, path, 'too-large', `${path} 节点数超过上限`, { actual: bytes.nodes, limit: bytes.limit || DEFAULT_EXPORT_LIMITS.maxDataNodes })
    bytes.exceeded = true
    return
  }
  if (depth > 32) {
    addError(errors, path, 'invalid-json', `${path} 嵌套层级过深`)
    return
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    if (typeof value === 'string') bytes.value += utf8Bytes(value)
    return
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) addError(errors, path, 'invalid-json', `${path} 不能包含 NaN 或 Infinity`)
    return
  }
  if (Array.isArray(value)) {
    if (value.length > (bytes.limit || DEFAULT_EXPORT_LIMITS.maxDataNodes)) {
      addError(errors, path, 'too-large', `${path} 节点数超过上限`, { actual: value.length, limit: bytes.limit || DEFAULT_EXPORT_LIMITS.maxDataNodes })
      return
    }
    if (seen.has(value)) {
      addError(errors, path, 'invalid-json', `${path} 不能包含循环引用`)
      return
    }
    seen.add(value)
    value.forEach((item, index) => validateJsonValue(item, `${path}[${index}]`, errors, seen, depth + 1, bytes))
    seen.delete(value)
    return
  }
  if (isPlainObject(value)) {
    if (Object.keys(value).length > (bytes.limit || DEFAULT_EXPORT_LIMITS.maxDataNodes)) {
      addError(errors, path, 'too-large', `${path} 节点数超过上限`, { actual: Object.keys(value).length, limit: bytes.limit || DEFAULT_EXPORT_LIMITS.maxDataNodes })
      return
    }
    if (seen.has(value)) {
      addError(errors, path, 'invalid-json', `${path} 不能包含循环引用`)
      return
    }
    seen.add(value)
    for (const [key, item] of Object.entries(value)) {
      if (typeof key !== 'string' || key.includes('\0')) addError(errors, `${path}.${key}`, 'invalid-json', `${path} 包含无效键名`)
      bytes.value += utf8Bytes(key)
      validateJsonValue(item, `${path}.${key}`, errors, seen, depth + 1, bytes)
    }
    seen.delete(value)
    return
  }
  addError(errors, path, 'invalid-json', `${path} 只能包含 JSON 兼容值`)
}

function cloneJsonValue(value, seen = new Map()) {
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Uint8Array) return new Uint8Array(value)
  if (typeof ArrayBuffer === 'function' && value instanceof ArrayBuffer) return value.slice(0)
  if (seen.has(value)) fail('invalid-json', '数据不能包含循环引用')
  if (Array.isArray(value)) {
    seen.set(value, true)
    const output = value.map((item) => cloneJsonValue(item, seen))
    seen.delete(value)
    return output
  }
  if (!isPlainObject(value)) fail('invalid-json', '数据只能包含 JSON 兼容值')
  seen.set(value, true)
  const output = {}
  for (const [key, item] of Object.entries(value)) output[key] = cloneJsonValue(item, seen)
  seen.delete(value)
  return output
}

function freezeDeep(value, seen = new Set()) {
  if (!value || typeof value !== 'object' || value instanceof Uint8Array || (typeof ArrayBuffer === 'function' && value instanceof ArrayBuffer) || seen.has(value)) return value
  seen.add(value)
  for (const child of Object.values(value)) freezeDeep(child, seen)
  return Object.freeze(value)
}

function decodeRepeated(value, field) {
  let result = String(value)
  for (let count = 0; count < 3; count++) {
    let decoded
    try { decoded = decodeURIComponent(result) } catch { fail('unsafe-path', `${field} 包含无效 URL 编码`, { field, value: String(value).slice(0, 200) }) }
    if (decoded === result) return result
    result = decoded
  }
  return result
}

function normalizeRelativePath(value, field, { maxLength = DEFAULT_EXPORT_LIMITS.maxPathLength, allowLeadingSlash = false } = {}) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) fail('invalid-path', `${field} 必须是非空路径且不能包含 NUL`, { field })
  if (value.length > maxLength) tooLarge(field, value.length, maxLength)
  let text = decodeRepeated(value, field)
  if (text.includes('\0') || /[\u0000-\u001f\u007f]/.test(text)) fail('unsafe-path', `${field} 包含控制字符`, { field })
  if (text.includes('\\')) fail('unsafe-path', `${field} 不允许反斜线`, { field })
  if (!allowLeadingSlash && text.startsWith('/')) fail('unsafe-path', `${field} 不允许绝对路径`, { field })
  if (/^[A-Za-z]:/.test(text) || text.startsWith('//')) fail('unsafe-path', `${field} 不允许盘符或 UNC 路径`, { field })
  const rawParts = text.split('/')
  const parts = []
  for (const part of rawParts) {
    if (!part) fail('unsafe-path', `${field} 不允许空路径段`, { field })
    if (part === '.') fail('unsafe-path', `${field} 不允许当前目录路径段`, { field, segment: part })
    if (part === '..') fail('unsafe-path', `${field} 不允许越过根目录`, { field, segment: part })
    if (part.startsWith('.') || SENSITIVE_NAME_RE.test(part) || SENSITIVE_EXT_RE.test(part)) fail('unsafe-path', `${field} 不允许隐藏或敏感路径段`, { field, segment: part })
    parts.push(part)
  }
  if (!parts.length) fail('invalid-path', `${field} 不能是空路径`, { field })
  return parts.join('/')
}

function mimeForPath(value) {
  const match = /(?:^|\/)([^/]+)$/.exec(String(value))
  const name = match ? match[1] : String(value)
  const dot = name.lastIndexOf('.')
  const ext = dot >= 0 ? name.slice(dot).toLowerCase() : ''
  return ASSET_MIME[ext] || 'application/octet-stream'
}

function dataUri(bytes, mime) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let output = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index]
    const second = index + 1 < bytes.length ? bytes[index + 1] : 0
    const third = index + 2 < bytes.length ? bytes[index + 2] : 0
    output += alphabet[first >> 2]
    output += alphabet[((first & 3) << 4) | (second >> 4)]
    output += index + 1 < bytes.length ? alphabet[((second & 15) << 2) | (third >> 6)] : '='
    output += index + 2 < bytes.length ? alphabet[third & 63] : '='
  }
  return `data:${mime};base64,${output}`
}

function decodeAttribute(value) {
  return String(value)
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
}

function escapeStyle(value) {
  return String(value).replace(/<\/style/gi, '<\\/style')
}

function getExtension(pathname) {
  const match = /(?:^|\/)[^/]*?(\.[A-Za-z0-9]+)$/.exec(pathname)
  return match ? match[1].toLowerCase() : ''
}

function readAttribute(source, name) {
  const pattern = new RegExp("\\s" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s\"'=<>`]+))", 'i')
  const match = pattern.exec(source)
  return match ? decodeAttribute(match[1] ?? match[2] ?? match[3] ?? '') : ''
}

function hasRel(source, expected) {
  const value = readAttribute(source, 'rel')
  return value.split(/[\s,]+/).some((item) => item.toLowerCase() === expected)
}

function classifyUrl(raw, { basePath = 'index.html', field = 'url', maxPathLength } = {}) {
  const original = String(raw ?? '').trim()
  if (!original) return { kind: 'empty', raw: original }
  const decoded = decodeRepeated(original, field)
  if (decoded.startsWith('#') || decoded.startsWith('?')) return { kind: 'fragment', raw: original }
  if (DANGEROUS_DATA_RE.test(decoded)) fail('unsafe-url', `${field} 禁止可执行 data URL`, { field, url: original.slice(0, 200) })
  if (/^data\s*:/i.test(decoded) || /^blob\s*:/i.test(decoded)) return { kind: 'external', raw: original }
  if (/^(?:https?:)?\/\//i.test(decoded)) return { kind: 'external', raw: original }
  if (UNSAFE_SCHEME_RE.test(decoded)) fail('unsafe-url', `${field} 使用了不允许的 URL 协议`, { field, url: original.slice(0, 200) })
  if (/^[A-Za-z][A-Za-z\d+.-]*:/i.test(decoded)) return { kind: 'external', raw: original }
  const hashIndex = decoded.indexOf('#')
  const withoutHash = hashIndex >= 0 ? decoded.slice(0, hashIndex) : decoded
  const hash = hashIndex >= 0 ? decoded.slice(hashIndex) : ''
  const queryIndex = withoutHash.indexOf('?')
  const pathname = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash
  const query = queryIndex >= 0 ? withoutHash.slice(queryIndex) : ''
  if (!pathname) return { kind: 'fragment', raw: original }
  const base = normalizeRelativePath(basePath, 'basePath', { maxLength: maxPathLength, allowLeadingSlash: false })
  const sourceParts = pathname.startsWith('/') ? [] : base.split('/').slice(0, -1)
  const parts = [...sourceParts]
  for (const encodedPart of pathname.split('/')) {
    const part = decodeRepeated(encodedPart, field)
    if (!part || part === '.') continue
    if (part.includes('\\') || part.includes('\0') || /[\u0000-\u001f\u007f]/.test(part)) fail('unsafe-url', `${field} 包含无效路径段`, { field, url: original.slice(0, 200) })
    if (part === '..') {
      if (!parts.length) fail('unsafe-url', `${field} 越过了演示根目录`, { field, url: original.slice(0, 200) })
      parts.pop()
    } else {
      parts.push(part)
    }
  }
  if (!parts.length) fail('invalid-path', `${field} 没有指向本地文件`, { field, url: original.slice(0, 200) })
  const relativePath = normalizeRelativePath(parts.join('/'), field, { maxLength: maxPathLength })
  return { kind: 'local', raw: original, relativePath, query, hash, url: `${pathname}${query}${hash}` }
}

export function resolveInlineUrl(raw, options = {}) {
  return classifyUrl(raw, options)
}

export const resolveLocalAssetUrl = resolveInlineUrl

class InlineContext {
  constructor(options = {}) {
    const read = options.readAsset ?? options.read
    if (typeof read !== 'function') fail('invalid-input', 'inline 策略需要注入 readAsset(path) 接口', { field: 'readAsset' })
    this.read = read
    this.limits = mergeLimits(options.limits || options)
    this.diagnostics = {
      inlined: [],
      external: [],
      missing: [],
    }
    this.assetCache = new Map()
    this.cssCache = new Map()
    this.inlineBytes = 0
    this.assetCount = 0
    this.rawAssetBytes = 0
  }

  reserve(field, bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) fail('invalid-input', `${field} 字节数无效`, { field, bytes })
    const next = this.inlineBytes + bytes
    if (next > this.limits.maxInlineBytes) tooLarge('inlineBytes', next, this.limits.maxInlineBytes, { field })
    this.inlineBytes = next
  }

  checkOutput(value, field = 'output') {
    const bytes = utf8Bytes(value)
    if (bytes > this.limits.maxOutputBytes) tooLarge(field, bytes, this.limits.maxOutputBytes)
    return bytes
  }

  async readBytes(relativePath, field = 'asset') {
    let result
    try {
      result = await this.read(relativePath, { path: relativePath, field })
    } catch (error) {
      const code = error && typeof error === 'object' && typeof error.code === 'string' ? error.code : ''
      if (code === 'ENOENT' || code === 'NOT_FOUND') return null
      fail('read-failed', `${field} 读取失败`, { field, path: relativePath, adapterCode: code })
    }
    if (result === null || result === undefined) return null
    return asBytes(result, `${field}:${relativePath}`)
  }

  noteMissing(path) {
    if (!this.diagnostics.missing.includes(path)) this.diagnostics.missing.push(path)
  }

  noteExternal(raw) {
    if (raw && !this.diagnostics.external.includes(raw)) this.diagnostics.external.push(raw)
  }

  async imageData(resolved, field) {
    if (this.assetCache.has(resolved.relativePath)) {
      const cached = this.assetCache.get(resolved.relativePath)
      if (!cached) return null
      this.reserve(field, utf8Bytes(cached))
      return cached
    }
    if (this.assetCount >= this.limits.maxInlineAssets) tooLarge('inlineAssets', this.assetCount + 1, this.limits.maxInlineAssets, { field })
    const bytes = await this.readBytes(resolved.relativePath, field)
    if (!bytes) {
      this.assetCache.set(resolved.relativePath, null)
      this.noteMissing(resolved.relativePath)
      return null
    }
    if (bytes.byteLength > this.limits.maxAssetBytes) tooLarge('assetBytes', bytes.byteLength, this.limits.maxAssetBytes, { path: resolved.relativePath })
    if (this.rawAssetBytes + bytes.byteLength > this.limits.maxTotalAssetBytes) tooLarge('totalAssetBytes', this.rawAssetBytes + bytes.byteLength, this.limits.maxTotalAssetBytes)
    const mime = mimeForPath(resolved.relativePath)
    const encodedBytes = utf8Bytes(`data:${mime};base64,`) + Math.ceil(bytes.byteLength / 3) * 4
    if (this.inlineBytes + encodedBytes > this.limits.maxInlineBytes) tooLarge('inlineBytes', this.inlineBytes + encodedBytes, this.limits.maxInlineBytes, { field })
    const uri = dataUri(bytes, mime)
    this.assetCache.set(resolved.relativePath, uri)
    this.assetCount += 1
    this.rawAssetBytes += bytes.byteLength
    this.reserve(field, utf8Bytes(uri))
    this.diagnostics.inlined.push({ path: resolved.relativePath, kind: 'asset', bytes: bytes.byteLength, mime })
    return uri
  }

  async cssText(resolved, field) {
    if (this.cssCache.has(resolved.relativePath)) {
      const cached = this.cssCache.get(resolved.relativePath)
      if (cached !== null) this.reserve(field, utf8Bytes(cached))
      return cached
    }
    if (this.assetCount >= this.limits.maxInlineAssets) tooLarge('inlineAssets', this.assetCount + 1, this.limits.maxInlineAssets, { field })
    const bytes = await this.readBytes(resolved.relativePath, field)
    if (!bytes) {
      this.cssCache.set(resolved.relativePath, null)
      this.noteMissing(resolved.relativePath)
      return null
    }
    if (bytes.byteLength > this.limits.maxAssetBytes) tooLarge('assetBytes', bytes.byteLength, this.limits.maxAssetBytes, { path: resolved.relativePath })
    if (this.rawAssetBytes + bytes.byteLength > this.limits.maxTotalAssetBytes) tooLarge('totalAssetBytes', this.rawAssetBytes + bytes.byteLength, this.limits.maxTotalAssetBytes)
    this.reserve(field, bytes.byteLength)
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    this.cssCache.set(resolved.relativePath, text)
    this.assetCount += 1
    this.rawAssetBytes += bytes.byteLength
    this.diagnostics.inlined.push({ path: resolved.relativePath, kind: 'css', bytes: bytes.byteLength, mime: 'text/css' })
    return text
  }
}

async function replaceAsync(text, regexp, callback) {
  const matches = [...String(text).matchAll(regexp)]
  if (!matches.length) return String(text)
  let output = ''
  let cursor = 0
  for (const match of matches) {
    output += String(text).slice(cursor, match.index)
    output += await callback(match)
    cursor = match.index + match[0].length
  }
  return output + String(text).slice(cursor)
}

function cssUrlFromMatch(match) {
  return decodeAttribute(match[1] ?? match[2] ?? match[3] ?? '').trim()
}

async function replaceCssUrls(source, callback) {
  const text = String(source)
  let output = ''
  let cursor = 0
  let index = 0
  while (index < text.length) {
    if (text.startsWith('/*', index)) {
      const close = text.indexOf('*/', index + 2)
      index = close < 0 ? text.length : close + 2
      continue
    }
    const char = text[index]
    if (char === '"' || char === "'") {
      const quote = char
      index += 1
      while (index < text.length) {
        if (text[index] === '\\') { index += 2; continue }
        if (text[index] === quote) { index += 1; break }
        index += 1
      }
      continue
    }
    const match = /^url\s*\(/i.exec(text.slice(index))
    if (!match || (index > 0 && /[\w-]/.test(text[index - 1]))) { index += 1; continue }
    const open = index + match[0].length - 1
    let end = open + 1
    let quote = ''
    while (end < text.length) {
      const current = text[end]
      if (quote) {
        if (current === '\\') { end += 2; continue }
        if (current === quote) quote = ''
      } else if (current === '"' || current === "'") quote = current
      else if (current === ')') break
      end += 1
    }
    if (end >= text.length) { index = open + 1; continue }
    const whole = text.slice(index, end + 1)
    let raw = text.slice(open + 1, end).trim()
    if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) raw = raw.slice(1, -1)
    output += text.slice(cursor, index)
    output += await callback({ 0: whole, index, url: decodeAttribute(raw), end: end + 1 })
    cursor = end + 1
    index = end + 1
  }
  return output + text.slice(cursor)
}

function replaceAttributeValue(match, value) {
  const source = match[0]
  const nameOffset = source.indexOf(match[1])
  const prefix = source.slice(0, nameOffset + match[1].length) + match[2]
  const quote = match[3] !== undefined ? '"' : match[4] !== undefined ? "'" : ''
  return `${prefix}${quote}${value}${quote}`
}

async function inlineCssInternal(css, basePath, context, depth) {
  if (depth > context.limits.maxCssDepth) tooLarge('cssDepth', depth, context.limits.maxCssDepth, { path: basePath })
  let output = String(css)
  output = await replaceAsync(output, CSS_IMPORT_RE, async (match) => {
    const raw = match[1] ?? match[2] ?? match[3] ?? match[4] ?? ''
    const suffix = match[5] || ''
    const resolved = classifyUrl(raw, { basePath, field: 'CSS @import', maxPathLength: context.limits.maxPathLength })
    if (resolved.kind === 'external' || resolved.kind === 'fragment' || resolved.kind === 'empty') {
      if (resolved.kind === 'external') context.noteExternal(raw)
      return match[0]
    }
    if (!CSS_EXT_RE.test(resolved.relativePath)) return match[0]
    const imported = await context.cssText(resolved, 'CSS @import')
    if (imported === null) return match[0]
    const nested = await inlineCssInternal(imported, resolved.relativePath, context, depth + 1)
    const media = suffix.trim()
    return media ? `@media ${media}{${nested}}` : nested
  })
  output = await replaceCssUrls(output, async (match) => {
    const raw = match.url
    const resolved = classifyUrl(raw, { basePath, field: 'CSS url()', maxPathLength: context.limits.maxPathLength })
    if (resolved.kind !== 'local') {
      if (resolved.kind === 'external') context.noteExternal(raw)
      return match[0]
    }
    if (!IMAGE_EXT_RE.test(resolved.relativePath) && !/^font\//.test(mimeForPath(resolved.relativePath))) return match[0]
    const uri = await context.imageData(resolved, 'CSS url()')
    return uri ? `url(${uri})` : match[0]
  })
  context.checkOutput(output, 'cssOutput')
  return output
}

function parseSrcset(value) {
  const output = []
  const text = String(value)
  let cursor = 0
  while (cursor < text.length) {
    while (cursor < text.length && /[\s,]/.test(text[cursor])) cursor += 1
    if (cursor >= text.length) break
    const start = cursor
    while (cursor < text.length && !/\s/.test(text[cursor])) cursor += 1
    let url = text.slice(start, cursor)
    let descriptor = ''
    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '')
    } else {
      while (cursor < text.length && /\s/.test(text[cursor])) cursor += 1
      const descriptorStart = cursor
      while (cursor < text.length && text[cursor] !== ',') cursor += 1
      descriptor = text.slice(descriptorStart, cursor).trim()
    }
    if (url) output.push({ url, descriptor })
    if (cursor < text.length && text[cursor] === ',') cursor += 1
  }
  return output
}

async function inlineSrcset(value, basePath, context) {
  const parts = parseSrcset(value)
  const output = []
  for (const item of parts) {
    const resolved = classifyUrl(item.url, { basePath, field: 'srcset', maxPathLength: context.limits.maxPathLength })
    let next = item.url
    if (resolved.kind === 'local') {
      const uri = await context.imageData(resolved, 'srcset')
      if (uri) next = uri
    } else if (resolved.kind === 'external') {
      context.noteExternal(item.url)
    }
    output.push(item.descriptor ? `${next} ${item.descriptor}` : next)
  }
  return output.join(', ')
}

function shouldInlineAttribute(tagName, name, tagSource) {
  const tag = tagName.toLowerCase()
  if (name === 'srcset') return ['img', 'source', 'picture'].includes(tag)
  if (name === 'poster') return tag === 'video'
  if (name === 'src') return ['img', 'image', 'source', 'video', 'audio', 'track', 'input'].includes(tag)
  if (name === 'href') return ['img', 'image', 'source', 'use'].includes(tag)
  if (name === 'xlink:href') return ['image', 'use'].includes(tag)
  return false
}

async function inlineTag(tagSource, basePath, context) {
  const nameMatch = /^<([A-Za-z][\w:-]*)/.exec(tagSource)
  if (!nameMatch) return tagSource
  const tagName = nameMatch[1]
  if (/^script$/i.test(tagName)) return tagSource
  let output = await replaceAsync(tagSource, HTML_TEXT_ATTR_RE, async (match) => {
    const name = match[1].toLowerCase()
    const originalValue = match[3] ?? match[4] ?? match[5] ?? ''
    if (name === 'style') {
      const css = await inlineCssInternal(decodeAttribute(originalValue), basePath, context, 0)
      return replaceAttributeValue(match, css)
    }
    if (!shouldInlineAttribute(tagName, name, tagSource)) return match[0]
    if (name === 'srcset') {
      const value = await inlineSrcset(originalValue, basePath, context)
      return replaceAttributeValue(match, value)
    }
    const resolved = classifyUrl(originalValue, { basePath, field: `HTML ${name}`, maxPathLength: context.limits.maxPathLength })
    if (resolved.kind !== 'local') {
      if (resolved.kind === 'external') context.noteExternal(originalValue)
      return match[0]
    }
    if (name === 'src' || name === 'poster' || name === 'href' || name === 'xlink:href') {
      if (!IMAGE_EXT_RE.test(resolved.relativePath)) return match[0]
      const uri = await context.imageData(resolved, `HTML ${name}`)
      if (!uri) return match[0]
      return replaceAttributeValue(match, uri)
    }
    return match[0]
  })
  return output
}

export async function inlineCss(css, options = {}) {
  if (typeof css !== 'string') fail('invalid-input', 'CSS 必须是字符串', { field: 'css' })
  const context = new InlineContext(options)
  const basePath = options.basePath === undefined ? 'index.html' : options.basePath
  const normalizedBase = normalizeRelativePath(basePath, 'basePath', { maxLength: context.limits.maxPathLength })
  const result = await inlineCssInternal(css, normalizedBase, context, 0)
  const bytes = context.checkOutput(result, 'cssOutput')
  return Object.freeze({ css: result, bytes, inlinedBytes: context.inlineBytes, diagnostics: freezeDeep(context.diagnostics) })
}

export async function inlineHtml(html, options = {}) {
  if (typeof html !== 'string') fail('invalid-input', 'HTML 必须是字符串', { field: 'html' })
  const context = new InlineContext(options)
  const basePath = options.basePath === undefined ? 'index.html' : options.basePath
  const normalizedBase = normalizeRelativePath(basePath, 'basePath', { maxLength: context.limits.maxPathLength })
  const opaque = []
  const mask = (content) => {
    let token = `\uE000EXPORT${opaque.length}\uE001`
    while (html.includes(token)) token = `${token}_`
    opaque.push([token, content])
    return token
  }
  let output = html.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, (content) => mask(content))
  output = await replaceAsync(output, STYLE_BLOCK_RE, async (match) => {
    const css = await inlineCssInternal(match[2], normalizedBase, context, 0)
    return mask(`<style${match[1] || ''}>${escapeStyle(css)}</style>`)
  })
  output = await replaceAsync(output, LINK_TAG_RE, async (match) => {
    if (!hasRel(match[0], 'stylesheet')) return match[0]
    const raw = readAttribute(match[1], 'href')
    if (!raw) return match[0]
    const resolved = classifyUrl(raw, { basePath: normalizedBase, field: 'HTML stylesheet href', maxPathLength: context.limits.maxPathLength })
    if (resolved.kind !== 'local') {
      if (resolved.kind === 'external') context.noteExternal(raw)
      return match[0]
    }
    if (!CSS_EXT_RE.test(resolved.relativePath)) return match[0]
    const css = await context.cssText(resolved, 'HTML stylesheet')
    if (css === null) return match[0]
    const inlined = await inlineCssInternal(css, resolved.relativePath, context, 0)
    return mask(`<style data-export-source="${resolved.relativePath.replace(/"/g, '&quot;')}">${escapeStyle(inlined)}</style>`)
  })
  output = await replaceAsync(output, TAG_RE, async (match) => inlineTag(match[0], normalizedBase, context))
  for (const [token, content] of opaque) output = output.replace(token, content)
  const bytes = context.checkOutput(output, 'htmlOutput')
  return Object.freeze({ html: output, bytes, inlinedBytes: context.inlineBytes, diagnostics: freezeDeep(context.diagnostics) })
}

export async function inlineHtmlText(html, options = {}) {
  return (await inlineHtml(html, options)).html
}

export async function inlineCssText(css, options = {}) {
  return (await inlineCss(css, options)).css
}

export function createInlineStrategy(options = {}) {
  const read = options.readAsset ?? options.read
  if (typeof read !== 'function') fail('invalid-input', 'inline 策略需要注入 readAsset(path) 接口', { field: 'readAsset' })
  const base = { ...options, readAsset: read }
  return Object.freeze({
    resolveUrl(raw, localOptions = {}) {
      return resolveInlineUrl(raw, { ...base, ...localOptions })
    },
    inlineHtml(html, localOptions = {}) {
      return inlineHtml(html, { ...base, ...localOptions })
    },
    inlineCss(css, localOptions = {}) {
      return inlineCss(css, { ...base, ...localOptions })
    },
  })
}

function validatePathList(value, path, errors, limits) {
  if (value === undefined) return
  if (!Array.isArray(value)) {
    addError(errors, path, 'expected-array', `${path} 必须是数组`)
    return
  }
  if (value.length > limits.maxAssetEntries) addError(errors, path, 'too-large', `${path} 条目数超过上限`, { actual: value.length, limit: limits.maxAssetEntries })
  value.slice(0, limits.maxAssetEntries).forEach((item, index) => {
    try { normalizeRelativePath(item, `${path}[${index}]`, { maxLength: limits.maxPathLength }) } catch (error) {
      addError(errors, `${path}[${index}]`, error.code || 'invalid-path', error.message, error.details || {})
    }
  })
}

function validateAssetList(value, path, errors, limits, totals) {
  if (value === undefined) return
  if (!Array.isArray(value)) {
    addError(errors, path, 'expected-array', `${path} 必须是数组`)
    return
  }
  if (value.length > limits.maxAssetEntries) addError(errors, path, 'too-large', `${path} 条目数超过上限`, { actual: value.length, limit: limits.maxAssetEntries })
  const names = new Set()
  value.slice(0, limits.maxAssetEntries).forEach((asset, index) => {
    const at = `${path}[${index}]`
    if (!isPlainObject(asset)) {
      addError(errors, at, 'expected-object', `${at} 必须是对象`)
      return
    }
    let normalized
    try { normalized = normalizeRelativePath(asset.path, `${at}.path`, { maxLength: limits.maxPathLength }) } catch (error) {
      addError(errors, `${at}.path`, error.code || 'invalid-path', error.message, error.details || {})
    }
    if (normalized) {
      const key = normalized.toLowerCase()
      if (names.has(key)) addError(errors, `${at}.path`, 'duplicate-path', `${at}.path 与其他资源冲突`)
      names.add(key)
    }
    const bytes = asset.data !== undefined ? (() => {
      try { return bytesOf(asset.data, `${at}.data`) } catch (error) { addError(errors, `${at}.data`, error.code || 'invalid-input', error.message); return 0 } })() : asset.bytes
    if (bytes !== undefined) {
      if (!Number.isSafeInteger(bytes) || bytes < 0) addError(errors, `${at}.bytes`, 'invalid-number', `${at}.bytes 必须是非负安全整数`)
      else {
        if (bytes > limits.maxAssetBytes) addError(errors, `${at}.bytes`, 'too-large', `${at}.bytes 超出上限`, { actual: bytes, limit: limits.maxAssetBytes })
        totals.assets += bytes
      }
    }
    if (asset.mime !== undefined && (typeof asset.mime !== 'string' || asset.mime.length > 200 || !/^[\w!#$&^_.+-]+\/[\w!#$&^_.+-]+$/.test(asset.mime))) {
      addError(errors, `${at}.mime`, 'invalid-string', `${at}.mime 不是有效 MIME 类型`)
    }
  })
  if (totals.assets > limits.maxTotalAssetBytes) addError(errors, path, 'too-large', `${path} 总体积超过上限`, { actual: totals.assets, limit: limits.maxTotalAssetBytes })
}

function validateScreen(screen, index, errors, limits, totals) {
  const path = `screens[${index}]`
  if (!isPlainObject(screen)) {
    addError(errors, path, 'expected-object', `${path} 必须是对象`)
    return null
  }
  const idError = invalidString(screen.id, `${path}.id`, limits.maxIdLength, { required: true })
  if (idError) addError(errors, idError.path, idError.code, idError.message, { max: idError.max })
  else if (!ID_RE.test(screen.id)) addError(errors, `${path}.id`, 'invalid-id', `${path}.id 只能包含安全标识符字符`)
  const titleError = invalidString(screen.title, `${path}.title`, limits.maxTitleLength)
  if (titleError) addError(errors, titleError.path, titleError.code, titleError.message, { max: titleError.max })
  const htmlError = invalidString(screen.html, `${path}.html`, limits.maxScreenHtmlBytes, { required: true })
  if (htmlError) addError(errors, htmlError.path, htmlError.code, htmlError.message, { max: htmlError.max })
  else {
    const bytes = utf8Bytes(screen.html)
    totals.html += bytes
    if (bytes > limits.maxScreenHtmlBytes) addError(errors, `${path}.html`, 'too-large', `${path}.html 超出上限`, { actual: bytes, limit: limits.maxScreenHtmlBytes })
  }
  if (screen.css !== undefined) {
    const cssError = invalidString(screen.css, `${path}.css`, limits.maxScreenCssBytes)
    if (cssError) addError(errors, cssError.path, cssError.code, cssError.message, { max: cssError.max })
    else {
      const bytes = utf8Bytes(screen.css)
      totals.css += bytes
      if (bytes > limits.maxScreenCssBytes) addError(errors, `${path}.css`, 'too-large', `${path}.css 超出上限`, { actual: bytes, limit: limits.maxScreenCssBytes })
    }
  }
  for (const key of ['width', 'height']) {
    if (screen[key] !== undefined) validateFinitePositive(screen[key], `${path}.${key}`, errors, { max: 8000 })
  }
  if (screen.order !== undefined && (!Number.isSafeInteger(screen.order) || screen.order < 0)) addError(errors, `${path}.order`, 'invalid-number', `${path}.order 必须是非负安全整数`)
  if (screen.hidden !== undefined && typeof screen.hidden !== 'boolean') addError(errors, `${path}.hidden`, 'invalid-boolean', `${path}.hidden 必须是布尔值`)
  if (screen.state !== undefined) {
    const stateError = invalidString(screen.state, `${path}.state`, limits.maxIdLength)
    if (stateError) addError(errors, stateError.path, stateError.code, stateError.message, { max: stateError.max })
  }
  if (screen.links !== undefined) {
    if (!Array.isArray(screen.links)) addError(errors, `${path}.links`, 'expected-array', `${path}.links 必须是数组`)
    else screen.links.forEach((link, linkIndex) => {
      const at = `${path}.links[${linkIndex}]`
      if (!isPlainObject(link)) addError(errors, at, 'expected-object', `${at} 必须是对象`)
      else {
        const toError = invalidString(link.to, `${at}.to`, limits.maxIdLength, { required: true })
        if (toError) addError(errors, toError.path, toError.code, toError.message, { max: toError.max })
        else if (!ID_RE.test(link.to)) addError(errors, `${at}.to`, 'invalid-id', `${at}.to 不是安全屏幕 ID`)
        const labelError = invalidString(link.label, `${at}.label`, limits.maxTitleLength)
        if (labelError) addError(errors, labelError.path, labelError.code, labelError.message, { max: labelError.max })
      }
    })
  }
  validatePathList(screen.stylesheets, `${path}.stylesheets`, errors, limits)
  validateAssetList(screen.assets, `${path}.assets`, errors, limits, totals)
  if (screen.data !== undefined) validateJsonValue(screen.data, `${path}.data`, errors, new Set(), 0, totals.data)
  return typeof screen.id === 'string' ? screen.id : null
}

export function validateHtmlDemo(input, options = {}) {
  const limits = mergeLimits(options.limits || options)
  const errors = []
  const totals = { html: 0, css: 0, assets: 0, data: { value: 0, nodes: 0, limit: limits.maxDataNodes } }
  if (!isPlainObject(input)) return { valid: false, errors: [{ path: '$', code: 'expected-object', message: 'HTML 演示必须是对象' }], limits, totals }
  if (input.schemaVersion !== undefined && input.schemaVersion !== HTML_DEMO_SCHEMA_VERSION) addError(errors, 'schemaVersion', 'unsupported-version', `不支持的 HTML 演示版本：${String(input.schemaVersion)}`)
  const titleError = invalidString(input.title, 'title', limits.maxTitleLength)
  if (titleError) addError(errors, titleError.path, titleError.code, titleError.message, { max: titleError.max })
  if (!Array.isArray(input.screens) || input.screens.length === 0) addError(errors, 'screens', 'expected-non-empty-array', 'screens 必须是非空数组')
  else {
    if (input.screens.length > limits.maxScreens) addError(errors, 'screens', 'too-large', '屏幕数量超过上限', { actual: input.screens.length, limit: limits.maxScreens })
    const ids = new Set()
    input.screens.slice(0, limits.maxScreens).forEach((screen, index) => {
      const id = validateScreen(screen, index, errors, limits, totals)
      if (id) {
        if (ids.has(id)) addError(errors, `screens[${index}].id`, 'duplicate-id', `屏幕 ID 重复：${id}`)
        ids.add(id)
      }
    })
    input.screens.slice(0, limits.maxScreens).forEach((screen, index) => {
      if (!isPlainObject(screen) || !Array.isArray(screen.links)) return
      screen.links.forEach((link, linkIndex) => {
        if (isPlainObject(link) && typeof link.to === 'string' && !ids.has(link.to)) addError(errors, `screens[${index}].links[${linkIndex}].to`, 'unknown-screen', `找不到目标屏幕：${link.to}`)
      })
    })
    if (input.entryScreenId !== undefined) {
      if (typeof input.entryScreenId !== 'string' || !ids.has(input.entryScreenId)) addError(errors, 'entryScreenId', 'unknown-screen', 'entryScreenId 必须引用已存在的屏幕')
    }
  }
  validateAssetList(input.assets, 'assets', errors, limits, totals)
  if (input.data !== undefined) validateJsonValue(input.data, 'data', errors, new Set(), 0, totals.data)
  if (input.metadata !== undefined) validateJsonValue(input.metadata, 'metadata', errors, new Set(), 0, totals.data)
  if (totals.html > limits.maxTotalHtmlBytes) addError(errors, 'screens', 'too-large', 'HTML 总体积超过上限', { actual: totals.html, limit: limits.maxTotalHtmlBytes })
  if (totals.css > limits.maxTotalCssBytes) addError(errors, 'screens', 'too-large', 'CSS 总体积超过上限', { actual: totals.css, limit: limits.maxTotalCssBytes })
  if (totals.data.value > limits.maxOptionsBytes) addError(errors, 'data', 'too-large', '演示数据超过上限', { actual: totals.data.value, limit: limits.maxOptionsBytes })
  return { valid: errors.length === 0, errors, limits, totals }
}

export function createHtmlDemo(input, options = {}) {
  const checked = validateHtmlDemo(input, options)
  if (!checked.valid) fail('invalid-schema', 'HTML 演示模型校验失败', { errors: checked.errors })
  const source = input
  const demo = {
    schemaVersion: HTML_DEMO_SCHEMA_VERSION,
    title: source.title === undefined ? '' : source.title,
    screens: source.screens.map((screen) => {
      const value = { id: screen.id, html: screen.html }
      for (const key of ['title', 'css', 'width', 'height', 'order', 'hidden', 'state', 'links', 'stylesheets', 'assets', 'data']) {
        if (screen[key] !== undefined) value[key] = key === 'data' ? cloneJsonValue(screen[key]) : Array.isArray(screen[key]) ? screen[key].map((item) => isPlainObject(item) ? cloneJsonValue(item) : item) : screen[key]
      }
      return value
    }),
  }
  for (const key of ['entryScreenId', 'assets', 'data', 'metadata']) {
    if (source[key] !== undefined) demo[key] = cloneJsonValue(source[key])
  }
  return freezeDeep(demo)
}

export const createHtmlDemoModel = createHtmlDemo

export function serializeHtmlDemo(demo, options = {}) {
  const model = createHtmlDemo(demo, options)
  return JSON.stringify(model).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

export function selectDemoScreens(demo, selection = 'all') {
  const model = createHtmlDemo(demo)
  if (selection === undefined || selection === null || selection === 'all') return model.screens
  if (!Array.isArray(selection) || selection.length === 0) fail('invalid-input', 'screenIds 必须是 all 或非空数组', { field: 'screenIds' })
  const byId = new Map(model.screens.map((screen) => [screen.id, screen]))
  const seen = new Set()
  const output = []
  for (const id of selection) {
    if (typeof id !== 'string' || !byId.has(id)) fail('invalid-input', `找不到屏幕：${String(id)}`, { field: 'screenIds', id })
    if (seen.has(id)) fail('invalid-input', `screenIds 不能重复：${id}`, { field: 'screenIds', id })
    seen.add(id)
    output.push(byId.get(id))
  }
  return output
}

function normalizeFormat(value) {
  if (typeof value !== 'string') return ''
  return FORMAT_ALIASES[value.trim().toLowerCase()] || ''
}

function validateOptions(value, path, limits, errors) {
  if (value === undefined) return
  if (!isPlainObject(value)) {
    addError(errors, path, 'expected-object', `${path} 必须是普通对象`)
    return
  }
  const size = { value: 0, nodes: 0, limit: limits.maxDataNodes }
  validateJsonValue(value, path, errors, new Set(), 0, size)
  if (size.value > limits.maxOptionsBytes) addError(errors, path, 'too-large', `${path} 超出上限`, { actual: size.value, limit: limits.maxOptionsBytes })
}

export function validateExportTask(input, options = {}) {
  const limits = mergeLimits(options.limits || options)
  const errors = []
  if (!isPlainObject(input)) return { valid: false, errors: [{ path: '$', code: 'expected-object', message: '导出任务必须是对象' }], limits }
  const format = normalizeFormat(input.format)
  if (!format) addError(errors, 'format', 'unsupported-format', `不支持的导出格式：${String(input.format)}`)
  else if (!EXPORT_FORMATS.includes(format)) addError(errors, 'format', 'unsupported-format', `${format} 格式当前不支持`, { format })
  const selection = input.screenIds ?? (Array.isArray(input.screens) ? input.screens : input.scope)
  if (selection !== undefined && selection !== 'all' && selection !== 'selected') {
    if (!Array.isArray(selection) || selection.length === 0) addError(errors, 'screenIds', 'invalid-selection', 'screenIds 必须是 all 或非空数组')
    else {
      if (selection.length > limits.maxScreens) addError(errors, 'screenIds', 'too-large', '选择的屏幕数量超过上限', { actual: selection.length, limit: limits.maxScreens })
      const seen = new Set()
      selection.forEach((id, index) => {
        if (typeof id !== 'string' || !ID_RE.test(id)) addError(errors, `screenIds[${index}]`, 'invalid-id', 'screenIds 只能包含安全屏幕 ID')
        else if (seen.has(id)) addError(errors, `screenIds[${index}]`, 'duplicate-id', `screenIds 不能重复：${id}`)
        else seen.add(id)
      })
    }
  }
  if (input.scope !== undefined && input.scope !== 'all' && input.scope !== 'selected') addError(errors, 'scope', 'invalid-selection', 'scope 只能是 all 或 selected')
  if (input.scope === 'selected' && input.screenIds === undefined && !Array.isArray(input.screens)) addError(errors, 'screens', 'invalid-selection', 'scope=selected 需要提供 screenIds')
  if (input.outputPath !== undefined) {
    try { assertSafeZipPath(input.outputPath, { maxLength: limits.maxPathLength }) } catch (error) {
      addError(errors, 'outputPath', error.code || 'invalid-path', error.message, error.details || {})
    }
  }
  const titleError = invalidString(input.title, 'title', limits.maxTitleLength)
  if (titleError) addError(errors, titleError.path, titleError.code, titleError.message, { max: titleError.max })
  validateOptions(input.options, 'options', limits, errors)
  if (input.demo !== undefined) {
    const demoResult = validateHtmlDemo(input.demo, { limits })
    for (const error of demoResult.errors) errors.push({ path: `demo.${error.path}`, code: error.code, message: error.message, ...Object.fromEntries(Object.entries(error).filter(([key]) => !['path', 'code', 'message'].includes(key))) })
  }
  if (input.maxScreens !== undefined && (!Number.isSafeInteger(input.maxScreens) || input.maxScreens < 1 || input.maxScreens > limits.maxScreens)) addError(errors, 'maxScreens', 'invalid-number', 'maxScreens 必须是范围内的正整数', { limit: limits.maxScreens })
  return { valid: errors.length === 0, errors, limits, value: errors.length === 0 ? normalizeExportTask(input, format) : null }
}

function normalizeExportTask(input, format = normalizeFormat(input.format)) {
  const selection = input.screenIds ?? (Array.isArray(input.screens) ? input.screens : undefined)
  const task = { schemaVersion: EXPORT_SCHEMA_VERSION, format, screenIds: selection === undefined || selection === 'all' || selection === 'selected' ? 'all' : [...selection] }
  for (const key of ['outputPath', 'title', 'options', 'demo', 'maxScreens']) if (input[key] !== undefined) task[key] = key === 'options' || key === 'demo' ? cloneJsonValue(input[key]) : input[key]
  return task
}

export function createExportTask(input, options = {}) {
  const checked = validateExportTask(input, options)
  if (!checked.valid) fail('invalid-input', '导出任务校验失败', { errors: checked.errors })
  const task = checked.value
  if (task.demo !== undefined) task.demo = createHtmlDemo(task.demo, options)
  return freezeDeep(task)
}

export const validateExportJob = validateExportTask
export const createExportJob = createExportTask

function capabilityDescriptor(format, value, source = 'probe') {
  const name = format === 'ppt' ? 'pptx' : format
  if (value === true) return { format: name, available: true, verified: true, source }
  if (isPlainObject(value) && value.available === true) return {
    format: name,
    available: true,
    verified: value.verified !== false,
    source: typeof value.source === 'string' && value.source ? value.source : source,
    ...(typeof value.reason === 'string' ? { reason: value.reason } : {}),
  }
  const reason = isPlainObject(value) && typeof value.reason === 'string' ? value.reason : 'not-configured'
  return { format: name, available: false, verified: false, source, reason }
}

function probeFor(probes, format) {
  if (!isPlainObject(probes)) return null
  return probes[format] ?? (format === 'pptx' ? probes.ppt : null)
}

export function detectExportCapabilities(options = {}) {
  if (!isPlainObject(options)) fail('invalid-input', '能力探测参数必须是对象')
  const probes = options.probes ?? options
  const output = {
    html: { format: 'html', available: true, verified: true, source: 'pure' },
    zip: { format: 'zip', available: true, verified: true, source: 'pure' },
    pptx: { format: 'pptx', available: false, verified: false, source: 'mobile-policy', reason: 'mobile-unsupported' },
  }
  for (const format of ['pdf', 'png']) {
    const probe = probeFor(probes, format)
    if (typeof probe !== 'function') {
      output[format] = capabilityDescriptor(format, null, 'unconfigured')
      continue
    }
    try {
      const result = probe({ format })
      if (result && typeof result.then === 'function') {
        output[format] = { format, available: false, verified: false, source: 'probe', reason: 'async-probe-requires-detectExportCapabilitiesAsync' }
      } else {
        output[format] = capabilityDescriptor(format, result)
      }
    } catch {
      output[format] = { format, available: false, verified: false, source: 'probe', reason: 'probe-error' }
    }
  }
  output.ppt = output.pptx
  return Object.freeze(output)
}

export async function detectExportCapabilitiesAsync(options = {}) {
  if (!isPlainObject(options)) fail('invalid-input', '能力探测参数必须是对象')
  const probes = options.probes ?? options
  const output = {
    html: { format: 'html', available: true, verified: true, source: 'pure' },
    zip: { format: 'zip', available: true, verified: true, source: 'pure' },
    pptx: { format: 'pptx', available: false, verified: false, source: 'mobile-policy', reason: 'mobile-unsupported' },
  }
  for (const format of ['pdf', 'png']) {
    const probe = probeFor(probes, format)
    if (typeof probe !== 'function') output[format] = capabilityDescriptor(format, null, 'unconfigured')
    else {
      try { output[format] = capabilityDescriptor(format, await probe({ format })) } catch { output[format] = { format, available: false, verified: false, source: 'probe', reason: 'probe-error' } }
    }
  }
  output.ppt = output.pptx
  return Object.freeze(output)
}

export function getExportCapability(capabilities, format) {
  const normalized = normalizeFormat(format)
  if (!normalized) fail('unsupported-format', `不支持的导出格式：${String(format)}`, { format })
  const item = capabilities && (capabilities[normalized] ?? (normalized === 'pptx' ? capabilities.ppt : undefined))
  if (item === true) return { format: normalized, available: true, verified: true, source: 'injected' }
  if (!item || item.available !== true || item.verified !== true) return { format: normalized, available: false, verified: false, source: item?.source || 'unknown', reason: item?.reason || 'unverified' }
  return { format: normalized, available: true, verified: true, source: item.source || 'injected', ...(item.reason ? { reason: item.reason } : {}) }
}

export function assertExportCapability(capabilities, format) {
  const result = getExportCapability(capabilities, format)
  if (!result.available) fail('capability-unavailable', `${result.format} 导出能力未验证可用`, { format: result.format, reason: result.reason, source: result.source })
  return result
}

function normalizeRendered(value, field) {
  if (value === undefined || value === null) fail('invalid-result', `${field} 没有返回内容`, { field })
  if (typeof value === 'string' || value instanceof Uint8Array || (typeof ArrayBuffer === 'function' && value instanceof ArrayBuffer)) {
    const data = typeof value === 'string' ? value : asBytes(value, field)
    return { data, bytes: bytesOf(data, field) }
  }
  if (isPlainObject(value) && value.data !== undefined) {
    const data = typeof value.data === 'string' ? value.data : asBytes(value.data, `${field}.data`)
    return { ...value, data, bytes: value.bytes === undefined ? bytesOf(data, `${field}.data`) : value.bytes }
  }
  fail('invalid-result', `${field} 返回了不支持的内容类型`, { field })
}

export async function executeExportTask(input, dependencies = {}) {
  const task = createExportTask(input, dependencies)
  const capabilities = detectExportCapabilities(dependencies)
  const capability = assertExportCapability(dependencies.capabilities
    ? Object.freeze({ ...capabilities, ...dependencies.capabilities })
    : capabilities, task.format)
  const model = task.demo ? createHtmlDemo(task.demo, dependencies) : dependencies.demo ? createHtmlDemo(dependencies.demo, dependencies) : null
  const selection = task.screenIds === 'all' ? 'all' : task.screenIds
  const screens = model ? selectDemoScreens(model, selection) : null
  if (!screens || screens.length === 0) fail('invalid-input', '执行导出任务需要 demo 模型和至少一个屏幕', { field: 'demo' })
  const renderer = dependencies.renderer
  if (!renderer || (typeof renderer.renderScreen !== 'function' && typeof renderer.render !== 'function')) fail('invalid-input', '需要注入 renderer.renderScreen(screen, context) 接口', { field: 'renderer' })
  const writer = dependencies.writer
  if (!writer || (typeof writer.write !== 'function' && typeof writer.writeExport !== 'function')) fail('invalid-input', '需要注入 writer.write(payload) 接口', { field: 'writer' })
  const limits = mergeLimits(dependencies.limits || dependencies)
  const rendered = []
  let totalBytes = 0
  for (let index = 0; index < screens.length; index += 1) {
    const screen = screens[index]
    let value
    try {
      const render = renderer.renderScreen || renderer.render
      value = await render.call(renderer, screen, { task, demo: model, format: task.format, index, signal: dependencies.signal })
    } catch (error) {
      if (error instanceof ExportError) throw error
      fail('render-failed', `屏幕渲染失败：${screen.id}`, { screenId: screen.id })
    }
    const result = normalizeRendered(value, `rendered[${index}]`)
    if (!Number.isSafeInteger(result.bytes) || result.bytes < 0) fail('invalid-result', `rendered[${index}].bytes 无效`, { index })
    if (result.bytes > limits.maxScreenHtmlBytes) tooLarge(`rendered[${index}]`, result.bytes, limits.maxScreenHtmlBytes, { screenId: screen.id })
    totalBytes += result.bytes
    if (totalBytes > limits.maxOutputBytes) tooLarge('renderedTotal', totalBytes, limits.maxOutputBytes)
    rendered.push({ screen, ...result })
  }
  let artifact
  try {
    const write = writer.write || writer.writeExport
    artifact = await write.call(writer, { task, demo: model, screens: rendered, capability, signal: dependencies.signal })
  } catch (error) {
    if (error instanceof ExportError) throw error
    fail('write-failed', '导出写入失败')
  }
  if (artifact === undefined || artifact === null) fail('write-failed', 'writer 没有返回导出产物')
  return Object.freeze({ task, format: task.format, screens: rendered, artifact, capability })
}

export const runExportTask = executeExportTask
export const probeExportCapabilities = detectExportCapabilities
export const probeExportCapabilitiesAsync = detectExportCapabilitiesAsync

function normalizeZipPath(value, options = {}) {
  const maxLength = options.maxLength === undefined ? DEFAULT_EXPORT_LIMITS.maxPathLength : options.maxLength
  const maxDepth = options.maxDepth === undefined ? DEFAULT_EXPORT_LIMITS.maxZipPathDepth : options.maxDepth
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) fail('invalid-path', 'ZIP 路径必须是非空字符串且不能包含 NUL', { field: 'zipPath' })
  if (value.length > maxLength) tooLarge('zipPath', value.length, maxLength)
  const decoded = decodeRepeated(value, 'zipPath')
  if (decoded.includes('\\') || decoded.startsWith('/') || decoded.startsWith('//') || /^[A-Za-z]:/.test(decoded)) fail('unsafe-path', 'ZIP 路径不能是绝对路径、盘符或包含反斜线', { path: value })
  if (/[\x00-\x1f\x7f]/.test(decoded)) fail('unsafe-path', 'ZIP path contains control characters', { path: value })
  const parts = decoded.split('/')
  if (parts.length > maxDepth) tooLarge('zipPathDepth', parts.length, maxDepth, { path: value })
  if (!parts.length || parts.some((part) => part === '' && !(options.allowDirectory && part === parts.at(-1)))) fail('unsafe-path', 'ZIP 路径不能包含空路径段', { path: value })
  for (const part of parts) {
    if (part === '.' || part === '..') fail('unsafe-path', 'ZIP 路径不能包含 . 或 .. 路径段', { path: value, segment: part })
    if (SENSITIVE_NAME_RE.test(part) || SENSITIVE_EXT_RE.test(part)) fail('unsafe-path', 'ZIP 路径不能包含敏感文件或凭据路径段', { path: value, segment: part })
  }
  const output = parts.join('/')
  if (!output || (output.endsWith('/') && !options.allowDirectory)) fail('invalid-path', 'ZIP 文件路径不能以斜线结尾', { path: value })
  return output
}

export function validateZipPath(value, options = {}) {
  try {
    const path = normalizeZipPath(value, options)
    return { valid: true, path, errors: [] }
  } catch (error) {
    return { valid: false, path: null, errors: [{ path: '$', code: error.code || 'invalid-path', message: error.message, ...(error.details || {}) }] }
  }
}

export function assertSafeZipPath(value, options = {}) {
  return normalizeZipPath(value, options)
}

export function isSafeZipPath(value, options = {}) {
  return validateZipPath(value, options).valid
}

export function validateZipEntries(entries, options = {}) {
  const limits = mergeLimits(options.limits || options)
  const errors = []
  if (!Array.isArray(entries)) return { valid: false, errors: [{ path: '$', code: 'expected-array', message: 'ZIP entries 必须是数组' }], totalBytes: 0 }
  if (entries.length > limits.maxZipEntries) addError(errors, '$', 'too-large', 'ZIP 条目数超过上限', { actual: entries.length, limit: limits.maxZipEntries })
  const paths = new Set()
  let totalBytes = 0
  entries.slice(0, limits.maxZipEntries).forEach((entry, index) => {
    const path = `entries[${index}]`
    if (!isPlainObject(entry)) {
      addError(errors, path, 'expected-object', `${path} 必须是对象`)
      return
    }
    let normalized
    try { normalized = normalizeZipPath(entry.path, { maxLength: limits.maxPathLength, maxDepth: limits.maxZipPathDepth }) } catch (error) {
      addError(errors, `${path}.path`, error.code || 'invalid-path', error.message, error.details || {})
    }
    if (normalized) {
      const key = normalized.toLowerCase()
      if (paths.has(key)) addError(errors, `${path}.path`, 'duplicate-path', `ZIP 路径重复或大小写冲突：${normalized}`)
      paths.add(key)
    }
    let bytes
    try { bytes = bytesOf(entry.data, `${path}.data`) } catch (error) { addError(errors, `${path}.data`, error.code || 'invalid-input', error.message); return }
    if (bytes > limits.maxZipEntryBytes) addError(errors, `${path}.data`, 'too-large', `${path}.data 超出上限`, { actual: bytes, limit: limits.maxZipEntryBytes })
    totalBytes += bytes
  })
  if (totalBytes > limits.maxZipTotalBytes) addError(errors, '$', 'too-large', 'ZIP 总体积超过上限', { actual: totalBytes, limit: limits.maxZipTotalBytes })
  return { valid: errors.length === 0, errors, totalBytes }
}

export function assertSafeZipEntries(entries, options = {}) {
  const checked = validateZipEntries(entries, options)
  if (!checked.valid) fail('invalid-schema', 'ZIP entries 校验失败', { errors: checked.errors, totalBytes: checked.totalBytes })
  return entries.map((entry) => ({ ...entry, path: normalizeZipPath(entry.path, { maxLength: (options.maxPathLength ?? DEFAULT_EXPORT_LIMITS.maxPathLength), maxDepth: (options.maxZipPathDepth ?? DEFAULT_EXPORT_LIMITS.maxZipPathDepth) }) }))
}

export function createDemoManifest(demo, options = {}) {
  const model = createHtmlDemo(demo, options)
  return Object.freeze({
    schemaVersion: model.schemaVersion,
    title: model.title,
    entryScreenId: model.entryScreenId || model.screens[0].id,
    screens: Object.freeze(model.screens.map((screen, index) => Object.freeze({
      id: screen.id,
      title: screen.title || screen.id,
      index,
      width: screen.width,
      height: screen.height,
      hidden: screen.hidden === true,
    }))),
  })
}
