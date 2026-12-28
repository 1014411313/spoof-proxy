const DEFAULT_MAX_HTML_BYTES = 4 * 1024 * 1024
const MAX_ALLOWED_HTML_BYTES = 8 * 1024 * 1024
const DEFAULT_MAX_FINDINGS = 1000
const MAX_ALLOWED_FINDINGS = 5000
const MAX_BITMAP_BYTES = 200 * 1024
const MAX_BITMAP_EDGE = 4096
const MAX_BITMAP_PIXELS = 16_000_000
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const RAW_CLOSE = Object.freeze({ script: true, style: true, textarea: true, title: true })
const REMOVED_SUBTREES = new Set(['animate', 'animatemotion', 'animatetransform', 'applet', 'embed', 'fencedframe', 'frame', 'frameset', 'iframe', 'object', 'portal', 'set', 'use'])
const INERT_CONTROLS = new Set(['button', 'fieldset', 'input', 'select', 'textarea'])
const RESOURCE_ATTRIBUTES = new Set([
  'archive', 'background', 'cite', 'classid', 'codebase', 'data', 'dynsrc', 'longdesc',
  'lowsrc', 'manifest', 'poster', 'profile', 'src', 'srcset', 'imagesrcset', 'usemap',
])
const FORM_ATTRIBUTES = new Set(['accept-charset', 'action', 'enctype', 'formaction', 'formenctype', 'formmethod', 'formnovalidate', 'formtarget', 'method', 'novalidate'])
const CONTROL_ATTRIBUTES = new Set(['attributionsrc', 'autofocus', 'command', 'commandfor', 'form', 'popovertarget', 'popovertargetaction'])
const DANGEROUS_SCHEMES = new Set(['javascript', 'vbscript', 'data', 'blob', 'file', 'filesystem', 'about'])
const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'frame', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source',
  'track', 'wbr',
])

export const STRICT_PREVIEW_LIMITS = Object.freeze({
  maxHtmlBytes: DEFAULT_MAX_HTML_BYTES,
  maxFindings: DEFAULT_MAX_FINDINGS,
})

export const STRICT_PREVIEW_POLICY = Object.freeze({
  scripts: 'remove-subtree',
  eventHandlers: 'remove-attributes',
  externalRequests: 'remove-attributes-and-css',
  dangerousUrls: 'remove-attributes',
  navigation: 'remove-destinations-and-downloads',
  embeddedDocuments: 'remove-subtree',
  forms: 'remove-submission-and-disable-controls',
  parentDomExecution: 'never',
  userHtmlAsInstructions: 'never',
})

export class StrictPreviewError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'StrictPreviewError'
    this.code = code
    this.details = Object.freeze({ ...details })
  }
}

function error(code, message, details = {}) {
  throw new StrictPreviewError(code, message, details)
}

function utf8ByteLength(value) {
  return new TextEncoder().encode(value).byteLength
}

function decodeEntities(value) {
  let output = value
  for (let pass = 0; pass < 4; pass += 1) {
    const decoded = output.replace(/&(?:#(x[\da-f]+|\d+)|(colon|tab|newline|newLine|amp|sol|period|bsol|percnt|quest|num));?/gi, (entity, code, named) => {
      if (code) {
        const hex = code[0].toLowerCase() === 'x'
        const number = Number.parseInt(hex ? code.slice(1) : code, hex ? 16 : 10)
        if (!Number.isFinite(number) || number < 1 || number > 0x10ffff || (number >= 0xd800 && number <= 0xdfff)) return '\ufffd'
        try { return String.fromCodePoint(number) } catch { return '\ufffd' }
      }
      const name = (named || '').toLowerCase()
      if (name === 'colon') return ':'
      if (name === 'tab') return '\t'
      if (name === 'newline') return '\n'
      if (name === 'sol') return '/'
      if (name === 'period') return '.'
      if (name === 'bsol') return '\\'
      if (name === 'percnt') return '%'
      if (name === 'quest') return '?'
      if (name === 'num') return '#'
      return '&'
    })
    if (decoded === output) break
    output = decoded
  }
  return output
}

function escapeAttribute(value) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function scanTag(source, start) {
  if (source[start] !== '<' || start + 1 >= source.length) return null
  let cursor = start + 1
  let closing = false
  if (source[cursor] === '/') {
    closing = true
    cursor += 1
  }
  if (!/[A-Za-z]/.test(source[cursor] || '')) return null
  const nameStart = cursor
  while (cursor < source.length && /[A-Za-z0-9:-]/.test(source[cursor])) cursor += 1
  const name = source.slice(nameStart, cursor).toLowerCase()
  const attrStart = cursor
  let quote = ''
  while (cursor < source.length) {
    const char = source[cursor]
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '>') {
      const inside = source.slice(attrStart, cursor)
      return {
        name,
        closing,
        start,
        end: cursor + 1,
        selfClosing: !closing && /\/\s*$/.test(inside),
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
    while (cursor < text.length && /[\t\n\f\r />]/.test(text[cursor])) cursor += 1
    if (cursor >= text.length) break
    const start = cursor
    while (cursor < text.length && !/[\t\n\f\r =/>]/.test(text[cursor])) cursor += 1
    if (cursor === start) {
      cursor += 1
      continue
    }
    const name = text.slice(start, cursor).toLowerCase()
    while (cursor < text.length && /[\t\n\f\r ]/.test(text[cursor])) cursor += 1
    let value = ''
    let hasValue = false
    if (text[cursor] === '=') {
      hasValue = true
      cursor += 1
      while (cursor < text.length && /[\t\n\f\r ]/.test(text[cursor])) cursor += 1
      if (text[cursor] === '"' || text[cursor] === "'") {
        const quote = text[cursor]
        cursor += 1
        const valueStart = cursor
        while (cursor < text.length && text[cursor] !== quote) cursor += 1
        value = text.slice(valueStart, cursor)
        if (cursor < text.length) cursor += 1
      } else {
        const valueStart = cursor
        while (cursor < text.length && !/[\t\n\f\r >]/.test(text[cursor])) cursor += 1
        value = text.slice(valueStart, cursor).replace(/\/$/, (slash) => slash)
      }
    }
    attributes.push({ name, value: decodeEntities(value), rawValue: value, hasValue })
  }
  return attributes
}

function rawClose(source, lowerSource, name, from) {
  let index = lowerSource.indexOf(`</${name}`, from)
  while (index >= 0) {
    const next = lowerSource[index + name.length + 2] || ''
    if (next === '>' || /[\t\n\f\r ]/.test(next)) {
      const token = scanTag(source, index)
      if (token && token.closing && token.name === name) return token
    }
    index = lowerSource.indexOf(`</${name}`, index + name.length + 2)
  }
  return null
}

function commentEnd(source, start) {
  if (source.startsWith('<!-->', start)) return start + 5
  if (source.startsWith('<!--->', start)) return start + 6
  const close = source.indexOf('-->', start + 4)
  const abrupt = source.indexOf('--!>', start + 4)
  if (close < 0) return abrupt < 0 ? source.length : abrupt + 4
  if (abrupt < 0) return close + 3
  return Math.min(close + 3, abrupt + 4)
}

function skipSubtree(source, opening) {
  if (VOID_ELEMENTS.has(opening.name)) return opening.end
  let depth = 1
  let cursor = opening.end
  while (cursor < source.length) {
    const next = source.indexOf('<', cursor)
    if (next < 0) return source.length
    if (source.startsWith('<!--', next)) {
      cursor = commentEnd(source, next)
      continue
    }
    const token = scanTag(source, next)
    if (!token) {
      cursor = next + 1
      continue
    }
    if (token.name === opening.name) {
      if (token.closing) depth -= 1
      else if (!VOID_ELEMENTS.has(token.name)) depth += 1
      if (depth === 0) return token.end
    }
    cursor = token.end
  }
  return source.length
}

function finding(sink, code, element, attribute, action = 'removed') {
  if (sink.items.length < sink.limit) {
    sink.items.push(Object.freeze({ code, element, attribute: attribute || null, action }))
  } else if (!sink.truncated) {
    sink.truncated = true
    sink.items[sink.items.length - 1] = Object.freeze({ code: 'findings-truncated', element: null, attribute: null, action: 'truncated' })
  }
}

function bitmapSize(width, height) {
  return width > 0 && height > 0 && width <= MAX_BITMAP_EDGE && height <= MAX_BITMAP_EDGE && width * height <= MAX_BITMAP_PIXELS
}

function bitmapBytes(value, start) {
  const length = value.length - start
  if (!length || length % 4 !== 0) return null
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  const size = length / 4 * 3 - padding
  if (size > MAX_BITMAP_BYTES) return null
  const bytes = new Uint8Array(size)
  let bits = 0
  let remaining = 0
  let offset = 0
  for (let index = start; index < value.length - padding; index += 1) {
    const digit = BASE64_ALPHABET.indexOf(value[index])
    if (digit < 0) return null
    bits = (bits << 6) | digit
    remaining += 6
    if (remaining >= 8) {
      remaining -= 8
      bytes[offset++] = bits >>> remaining
    }
  }
  return (bits & ((1 << remaining) - 1)) === 0 ? bytes : null
}

function chunkType(bytes, offset) {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3])
}

function pngChecksum(bytes, start, end) {
  let crc = 0xffffffff
  for (let i = start; i < end; i += 1) {
    crc ^= bytes[i]
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngBitmap(bytes, view) {
  if (bytes.length < 58 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a
    || view.getUint32(8) !== 13 || chunkType(bytes, 12) !== 'IHDR'
    || !bitmapSize(view.getUint32(16), view.getUint32(20))) return false
  const depths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }
  if (!depths[bytes[25]]?.includes(bytes[24]) || bytes[26] || bytes[27] || bytes[28] > 1) return false
  let palette = false
  let dataLength = 0
  let dataEnded = false
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = view.getUint32(offset)
    const end = offset + 8 + length
    if (end + 4 > bytes.length || pngChecksum(bytes, offset + 4, end) !== view.getUint32(end)) return false
    const type = chunkType(bytes, offset + 4)
    if (type === 'IEND') return length === 0 && end + 4 === bytes.length && dataLength > 0
    if (type === 'IDAT') {
      if (dataEnded || (bytes[25] === 3 && !palette)) return false
      dataLength += length
    } else if (type === 'PLTE') {
      if (palette || dataLength || !length || length > 768 || length % 3 || bytes[25] === 0 || bytes[25] === 4) return false
      palette = true
    } else if (offset !== 8) {
      if (!/^[a-z][A-Za-z][A-Z][A-Za-z]$/.test(type) || type === 'acTL' || type === 'fcTL' || type === 'fdAT') return false
      if (dataLength) dataEnded = true
    }
    offset = end + 4
  }
  return false
}

function jpegBitmap(bytes, view) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false
  let channels = 0
  let scanned = false
  let offset = 2
  while (offset < bytes.length) {
    if (bytes[offset++] !== 0xff) return false
    while (bytes[offset] === 0xff) offset += 1
    const marker = bytes[offset++]
    if (marker === 0xd9) return scanned && offset === bytes.length
    if (offset + 2 > bytes.length) return false
    const length = view.getUint16(offset)
    const end = offset + length
    if (length < 2 || end > bytes.length) return false
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (channels || length < 11 || bytes[offset + 2] !== 8) return false
      channels = bytes[offset + 7]
      if (![1, 3, 4].includes(channels) || length !== 8 + channels * 3
        || !bitmapSize(view.getUint16(offset + 5), view.getUint16(offset + 3))) return false
    } else if (marker === 0xda) {
      const count = bytes[offset + 2]
      if (!channels || !count || count > channels || length !== 6 + 2 * count) return false
      offset = end
      while (offset < bytes.length) {
        if (bytes[offset] !== 0xff) offset += 1
        else if (bytes[offset + 1] === 0 || (bytes[offset + 1] >= 0xd0 && bytes[offset + 1] <= 0xd7)) offset += 2
        else break
      }
      if (offset === end) return false
      scanned = true
      continue
    } else if (!(marker >= 0xe0 && marker <= 0xef) && ![0xc4, 0xdb, 0xdd, 0xfe].includes(marker)) return false
    offset = end
  }
  return false
}

function webpBitmap(bytes, view) {
  if (bytes.length < 26 || chunkType(bytes, 0) !== 'RIFF' || view.getUint32(4, true) !== bytes.length - 8
    || chunkType(bytes, 8) !== 'WEBP') return false
  const read24 = (start) => view.getUint16(start, true) | (bytes[start + 2] << 16)
  let canvasWidth = 0
  let canvasHeight = 0
  let frame = false
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const type = chunkType(bytes, offset)
    const length = view.getUint32(offset + 4, true)
    const start = offset + 8
    const end = start + length
    if (end > bytes.length || (length % 2 && bytes[end] !== 0)) return false
    if (type === 'VP8X') {
      if (offset !== 12 || length !== 10 || (bytes[start] & 0xc3) || read24(start + 1)) return false
      canvasWidth = read24(start + 4) + 1
      canvasHeight = read24(start + 7) + 1
      if (!bitmapSize(canvasWidth, canvasHeight)) return false
    } else if (type === 'VP8 ' || type === 'VP8L') {
      if (frame) return false
      let width
      let height
      if (type === 'VP8L') {
        if (length <= 5 || bytes[start] !== 0x2f || bytes[start + 4] >> 5) return false
        const packed = view.getUint32(start + 1, true)
        width = (packed & 0x3fff) + 1
        height = ((packed >>> 14) & 0x3fff) + 1
      } else {
        if (length <= 10 || (bytes[start] & 0x19) !== 0x10 || read24(start + 3) !== 0x2a019d
          || (read24(start) >>> 5) > length - 10) return false
        width = view.getUint16(start + 6, true) & 0x3fff
        height = view.getUint16(start + 8, true) & 0x3fff
      }
      if (!bitmapSize(width, height) || (canvasWidth && (canvasWidth !== width || canvasHeight !== height))) return false
      frame = true
    } else if (!canvasWidth || !['ALPH', 'ICCP', 'EXIF', 'XMP '].includes(type)) return false
    offset = end + (length % 2)
  }
  return frame && offset === bytes.length
}

export function isSafeInlineBitmap(value) {
  if (typeof value !== 'string') return false
  const prefix = /^data:image\/(png|jpeg|webp);base64,/.exec(value)
  if (!prefix) return false
  const bytes = bitmapBytes(value, prefix[0].length)
  if (!bytes) return false
  const view = new DataView(bytes.buffer)
  if (prefix[1] === 'png') return pngBitmap(bytes, view)
  if (prefix[1] === 'jpeg') return jpegBitmap(bytes, view)
  return webpBitmap(bytes, view)
}

function normalizedUrl(value) {
  return decodeEntities(value).replace(/[\u0000-\u0020\u007f]/g, '').trim()
}

function classifyUrl(value) {
  const normalized = normalizedUrl(value)
  if (!normalized) return { allowed: false, code: 'empty-resource-url' }
  if (/[\\]/.test(normalized)) return { allowed: false, code: 'unsafe-url' }
  if (normalized.startsWith('//')) return { allowed: false, code: 'external-request' }
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(normalized)
  if (scheme) {
    const protocol = scheme[1].toLowerCase()
    return { allowed: false, code: DANGEROUS_SCHEMES.has(protocol) ? 'dangerous-url' : 'external-request' }
  }
  let decodedPath = normalized.split(/[?#]/, 1)[0]
  try {
    for (let pass = 0; pass < 4; pass += 1) {
      const decoded = decodeURIComponent(decodedPath)
      if (decoded === decodedPath) break
      decodedPath = decoded
    }
  } catch {
    return { allowed: false, code: 'unsafe-url' }
  }
  if (/[\\\\]/.test(decodedPath) || decodedPath.startsWith('/') || decodedPath.split('/').some((part) => part === '..')) {
    return { allowed: false, code: decodedPath.startsWith('/') ? 'external-request' : 'unsafe-url' }
  }
  return { allowed: true, code: '' }
}

function hasCssRequest(value) {
  const css = value.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/url\(\s*(['"]?)#[A-Za-z_][\w:.-]*\1\s*\)/gi, '')
  return /\\|@\s*import\b|\burl\s*\(|(?:-webkit-)?image-set\s*\(|\bimage\s*\(|\bsrc\s*\(|\bexpression\s*\(|(?:^|[;{\s])behavior\s*:|-moz-binding\s*:/i.test(css)
}

function serializeTag(name, attributes, selfClosing = false) {
  const output = []
  for (const attribute of attributes) {
    output.push(attribute.hasValue
      ? ` ${attribute.name}="${escapeAttribute(attribute.value)}"`
      : ` ${attribute.name}`)
  }
  return `<${name}${output.join('')}${selfClosing ? ' />' : '>'}`
}

function sanitizeAttributes(tag, attributes, sink, inSvg = false) {
  const result = []
  const seen = new Set()
  const rel = attributes.find((attribute) => attribute.name === 'rel')?.value.toLowerCase().split(/[\t\n\f\r ]+/) || []
  const linkStylesheet = tag === 'link' && rel.includes('stylesheet')

  for (const attribute of attributes) {
    const name = attribute.name
    const value = attribute.value
    if (seen.has(name)) continue
    seen.add(name)

    if (name === 'data-aicode-page') continue
    if (/^on[a-z]/i.test(name)) {
      finding(sink, 'event-handler-removed', tag, name)
      continue
    }
    if (attribute.hasValue && name !== 'style' && hasCssRequest(value)) {
      finding(sink, 'css-request-removed', tag, name)
      continue
    }
    if (name === 'style') {
      if (hasCssRequest(value)) {
        finding(sink, 'css-request-removed', tag, name)
        continue
      }
      result.push(attribute)
      continue
    }
    if (name === 'href') {
      if (tag === 'a' || tag === 'area') {
        const verdict = classifyUrl(value)
        if (!verdict.allowed) finding(sink, verdict.code, tag, name)
        const page = value.replace(/^\.\//, '')
        if (tag === 'a' && verdict.allowed && /^(?:[\p{L}\p{N}_-][\p{L}\p{N}._ -]{0,180}\.html?(?:\?state=[A-Za-z0-9_-]{1,32})?|\?state=[A-Za-z0-9_-]{1,32})$/iu.test(page)) {
          result.push({ name: 'data-aicode-page', value: page, hasValue: true })
          finding(sink, 'navigation-rewritten', tag, name, 'rewritten')
        } else {
          finding(sink, 'navigation-removed', tag, name)
        }
        continue
      }
      if (tag === 'use' || tag === 'image') {
        const verdict = classifyUrl(value)
        if (verdict.allowed) result.push(attribute)
        else finding(sink, verdict.code, tag, name)
        continue
      }
      if (linkStylesheet) {
        const verdict = classifyUrl(value)
        if (verdict.allowed) result.push(attribute)
        else finding(sink, verdict.code, tag, name)
        continue
      }
      finding(sink, 'resource-url-removed', tag, name)
      continue
    }
    if (name === 'xlink:href' || name === 'xml:base') {
      if (name === 'xlink:href' && /^#[A-Za-z_][\w:.-]*$/u.test(value.trim())) {
        result.push(attribute)
        continue
      }
      finding(sink, name === 'xml:base' ? 'base-url-removed' : 'resource-url-removed', tag, name)
      continue
    }
    if (name === 'srcset' || name === 'imagesrcset') {
      const candidates = value.split(',').map((candidate) => candidate.trim()).filter(Boolean)
      const bad = candidates.map((candidate) => classifyUrl(candidate.split(/[\t\n\f\r ]+/, 1)[0]))
        .find((verdict) => !verdict.allowed)
      if (!candidates.length || bad) finding(sink, bad?.code || 'empty-resource-url', tag, name)
      else result.push(attribute)
      continue
    }
    if (RESOURCE_ATTRIBUTES.has(name)) {
      if (!inSvg && tag === 'img' && name === 'src' && isSafeInlineBitmap(attribute.rawValue)) {
        result.push(attribute)
        continue
      }
      const verdict = classifyUrl(value)
      if (verdict.allowed) result.push(attribute)
      else finding(sink, verdict.code, tag, name)
      continue
    }
    if (FORM_ATTRIBUTES.has(name)) {
      finding(sink, 'form-submission-removed', tag, name)
      continue
    }
    if (name === 'form' || name === 'srcdoc') {
      finding(sink, name === 'srcdoc' ? 'embedded-document-removed' : 'form-submission-removed', tag, name)
      continue
    }
    if (name === 'download' || name === 'target' || name === 'ping') {
      finding(sink, name === 'download' ? 'download-removed' : 'navigation-removed', tag, name)
      continue
    }
    if (name === 'http-equiv' && tag === 'meta') {
      finding(sink, 'meta-navigation-removed', tag, name)
      continue
    }
    if (CONTROL_ATTRIBUTES.has(name)) {
      finding(sink, name === 'attributionsrc' ? 'external-request-removed' : 'interactive-control-removed', tag, name)
      continue
    }
    if (name === 'nonce' || name === 'integrity' || name === 'crossorigin' || name === 'referrerpolicy') {
      if (name === 'nonce') finding(sink, 'security-attribute-removed', tag, name)
      else result.push(attribute)
      continue
    }
    if (tag === 'link' && name === 'rel' && !linkStylesheet) {
      finding(sink, 'external-request-removed', tag, 'rel')
      continue
    }
    result.push(attribute)
  }

  if (INERT_CONTROLS.has(tag)) {
    if (tag === 'input') {
      const type = result.find((attribute) => attribute.name === 'type')
      if (type && /^(?:submit|image|reset)$/i.test(type.value)) type.value = 'button'
    }
    if (!result.some((attribute) => attribute.name === 'disabled')) result.push({ name: 'disabled', value: '', hasValue: false })
    finding(sink, 'form-control-disabled', tag, null, 'disabled')
  }
  if (tag === 'form') finding(sink, 'form-submission-removed', tag, null)
  if (tag === 'meta' && attributes.some((attribute) => attribute.name === 'http-equiv')) return null
  if (tag === 'link' && attributes.some((attribute) => attribute.name === 'href') && !linkStylesheet) return null
  return result
}

function sanitize(source, maxFindings) {
  const lowerSource = source.toLowerCase()
  const sink = { items: [], limit: maxFindings, truncated: false }
  let svgDepth = 0
  const output = []
  let cursor = 0

  while (cursor < source.length) {
    const start = source.indexOf('<', cursor)
    if (start < 0) {
      output.push(source.slice(cursor))
      break
    }
    output.push(source.slice(cursor, start))
    if (source.startsWith('<!--', start)) {
      const next = commentEnd(source, start)
      output.push(source.slice(start, next))
      cursor = next
      continue
    }
    if (source.startsWith('<!', start) || source.startsWith('<?', start)) {
      const token = scanMarkupDeclaration(source, start)
      if (token) {
        if (token.kind === 'doctype') output.push(token.text)
        else finding(sink, 'markup-declaration-removed', null, null)
        cursor = token.end
      } else {
        output.push('<')
        cursor = start + 1
      }
      continue
    }
    const token = scanTag(source, start)
    if (!token) {
      output.push('&lt;')
      cursor = start + 1
      continue
    }
    cursor = token.end
    if (token.closing) {
      if (token.name === 'svg' && svgDepth > 0) svgDepth -= 1
      output.push(`</${token.name}>`)
      continue
    }

    if (token.name === 'script') {
      finding(sink, 'script-removed', token.name, null)
      const close = rawClose(source, lowerSource, token.name, cursor)
      cursor = close ? close.end : source.length
      continue
    }
    if (REMOVED_SUBTREES.has(token.name)) {
      finding(sink, 'embedded-content-removed', token.name, null)
      cursor = skipSubtree(source, token)
      continue
    }
    if (token.name === 'base') {
      finding(sink, 'base-url-removed', token.name, null)
      cursor = skipSubtree(source, token)
      continue
    }
    if (token.name === 'isindex') {
      finding(sink, 'form-submission-removed', token.name, null)
      cursor = skipSubtree(source, token)
      continue
    }
    if (token.name === 'style') {
      const close = rawClose(source, lowerSource, token.name, cursor)
      const contentEnd = close ? close.start : source.length
      const content = source.slice(cursor, contentEnd)
      if (hasCssRequest(content)) {
        finding(sink, 'css-request-removed', token.name, null)
      } else {
        output.push(serializeTag(token.name, sanitizeAttributes(token.name, token.attributes, sink) || []))
        output.push(content)
        if (close) output.push(`</${token.name}>`)
      }
      cursor = close ? close.end : source.length
      continue
    }

    if (token.name === 'svg' && !token.selfClosing) svgDepth += 1
    const attributes = sanitizeAttributes(token.name, token.attributes, sink, svgDepth > 0)
    if (attributes !== null) output.push(serializeTag(token.name, attributes, token.selfClosing))

    if (RAW_CLOSE[token.name] && token.name !== 'style') {
      const close = rawClose(source, lowerSource, token.name, cursor)
      if (close) {
        output.push(source.slice(cursor, close.start))
        output.push(`</${token.name}>`)
        cursor = close.end
      } else {
        output.push(source.slice(cursor))
        cursor = source.length
      }
    }
  }

  return { safeHtml: output.join(''), findings: Object.freeze(sink.items) }
}

function scanMarkupDeclaration(source, start) {
  let quote = ''
  for (let cursor = start + 2; cursor < source.length; cursor += 1) {
    const char = source[cursor]
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '>') {
      const text = source.slice(start, cursor + 1)
      return { kind: /^<!doctype\b/i.test(text) ? 'doctype' : 'declaration', text, end: cursor + 1 }
    }
  }
  return null
}

function previewDocument(safeHtml) {
  const csp = "default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'none'; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'; manifest-src 'none'; img-src 'self'; media-src 'self'; font-src 'self'; style-src 'self' 'unsafe-inline'"
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"></head><body>${safeHtml}</body></html>`
}

export function createStrictPreview(source, options = {}) {
  if (typeof source !== 'string') error('invalid-html', 'HTML 必须是字符串')
  if (options === null || typeof options !== 'object' || Array.isArray(options)) error('invalid-options', 'options 必须是对象')
  const maxHtmlBytes = options.maxHtmlBytes === undefined ? DEFAULT_MAX_HTML_BYTES : options.maxHtmlBytes
  const maxFindings = options.maxFindings === undefined ? DEFAULT_MAX_FINDINGS : options.maxFindings
  const mode = options.mode === undefined ? 'sanitize' : options.mode
  if (!Number.isInteger(maxHtmlBytes) || maxHtmlBytes < 1 || maxHtmlBytes > MAX_ALLOWED_HTML_BYTES) {
    error('invalid-limit', 'maxHtmlBytes 超出允许范围', { field: 'maxHtmlBytes' })
  }
  if (!Number.isInteger(maxFindings) || maxFindings < 1 || maxFindings > MAX_ALLOWED_FINDINGS) {
    error('invalid-limit', 'maxFindings 超出允许范围', { field: 'maxFindings' })
  }
  if (mode !== 'sanitize' && mode !== 'reject') error('invalid-mode', 'mode 只支持 sanitize 或 reject')
  const inputBytes = utf8ByteLength(source)
  if (inputBytes > maxHtmlBytes) error('html-too-large', 'HTML 超出 strict preview 大小限制', { inputBytes, maxHtmlBytes })

  const result = sanitize(source, maxFindings)
  const blocked = mode === 'reject' && result.findings.length > 0
  const safeHtml = blocked ? null : result.safeHtml
  return Object.freeze({
    ok: !blocked,
    blocked,
    mode,
    findings: result.findings,
    safeHtml,
    previewHtml: safeHtml === null ? null : previewDocument(safeHtml),
    inputBytes,
    isolation: Object.freeze({ required: 'sandboxed-iframe', scriptsAllowed: false, parentDomExecution: false }),
  })
}

export const sanitizeStrictPreviewHtml = createStrictPreview
export const inspectStrictPreviewHtml = createStrictPreview
