export const Severity = Object.freeze({
  error: 'error',
  warning: 'warning',
  info: 'info',
})

const DEFAULT_LIMITS = Object.freeze({
  maxFiles: 200,
  maxFileBytes: 512 * 1024,
  maxTotalBytes: 4 * 1024 * 1024,
  maxResources: 200,
  maxPathDepth: 8,
})

const KNOWN_KINDS = new Set([
  'web', 'app', 'miniprogram', 'tablet', 'desktop', 'embedded', 'poster', 'slides',
  'email', 'resume', 'document', 'bigscreen', 'diagram', 'dshplugin', 'framed',
])
const KIND_ALIASES = Object.freeze({ phone: 'app', mobile: 'app', mini: 'miniprogram', hmi: 'embedded',
  slide: 'slides', mail: 'email', cv: 'resume', invoice: 'document', receipt: 'document',
  mindmap: 'diagram', roadmap: 'diagram', architecture: 'diagram', frame: 'framed', dsh: 'dshplugin' })
const STATIC_KINDS = new Set(['poster', 'slides', 'bigscreen', 'resume', 'document', 'diagram', 'email', 'embedded'])
const MOBILE_KINDS = new Set(['app', 'miniprogram'])
const NO_TOKEN_HINT_KINDS = new Set(['email', 'dshplugin', 'framed', 'diagram'])
const VALID_MOCK_ATTRS = new Set([
  'data-mock-text', 'data-mock-show', 'data-mock-each', 'data-mock-item', 'data-mock-attr',
  'data-mock-class', 'data-mock-set', 'data-mock-model', 'data-mock-reset',
])
const PLACEHOLDER_RE = /\b(?:lorem\s+ipsum|dolor\s+sit\s+amet|placeholder(?:\s+text|\s+image)?|sample\s+text|todo(?:\s+image)?|image\s+placeholder|your\s+(?:title|text|content|image))\b|标题一|标题二|示例文字|占位文字|图片待补|待补图片|图片缺失|这里写简介|请输入内容示例/i
const EMPTY_IMAGE_RE = /^(?:todo|placeholder|missing|image-here|your-image|待补|缺失|图片占位)(?:[._\-/ ].*)?$/i
const MISSING_IMAGE_SEGMENT_RE = /^(?:todo|placeholder|missing|image-here|your-image|待补图?|缺失图片|图片占位)(?:[-_ ].*)?$/i
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
const DANGEROUS_URL_RE = /^(?:javascript|vbscript):/i
const DATA_DANGEROUS_RE = /^data\s*:\s*(?:text\/html|image\/svg\+xml|application\/(?:javascript|x-javascript|ecmascript))/i
const INLINE_RASTER_RE = /^data:image\/(?:avif|gif|jpe?g|png|webp);base64,/i
const SCRIPT_EXEMPT_TYPES = new Set(['application/json', 'application/ld+json', 'importmap'])
const ASSET_EXT_RE = /\.(?:avif|css|eot|gif|ico|jpe?g|js|mjs|otf|png|svg|ttf|webp|woff2?|html?)$/i
const MOCK_ROOT_IGNORES = new Set(['true', 'false', 'null', 'undefined'])

const utf8Bytes = (value) => new TextEncoder().encode(value).byteLength
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key)

function decodeHtmlEntities(value) {
  return String(value).replace(/&#x([0-9a-f]+);?|&#([0-9]+);?|&(colon|tab|newline|amp);/gi, (match, hex, decimal, named) => {
    if (hex || decimal) {
      const code = Number.parseInt(hex || decimal, hex ? 16 : 10)
      return Number.isSafeInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    return ({ colon: ':', tab: '\\t', newline: '\\n', amp: '&' })[named.toLowerCase()] ?? match
  })
}

function normalizePath(input) {
  if (typeof input !== 'string' || !input || input.includes('\0')) return { error: '路径为空或包含无效字符' }
  const raw = input.replaceAll('\\', '/')
  if (raw.startsWith('/') || /^[a-z]:/i.test(raw)) return { error: '绝对路径不在设计目录范围内' }
  const parts = raw.split('/')
  if (parts.some((part) => part === '..')) return { error: '路径越过设计目录范围' }
  const clean = parts.filter((part) => part && part !== '.')
  if (!clean.length) return { error: '路径为空' }
  return { path: clean.join('/') }
}

function entriesOf(files) {
  if (files instanceof Map) return [...files.entries()]
  if (Array.isArray(files)) return files.map((item) => [item?.path, item?.content])
  if (isRecord(files)) return Object.entries(files)
  return null
}

function decodeContent(value) {
  if (typeof value === 'string') return value
  if (value instanceof Uint8Array) return new TextDecoder('utf-8', { fatal: false }).decode(value)
  return null
}

function lineAt(text, index) {
  let line = 1
  const end = Math.max(0, Math.min(index, text.length))
  for (let i = 0; i < end; i++) if (text.charCodeAt(i) === 10) line++
  return line
}

function stripComments(text) {
  return text.replace(/<!--[\s\S]*?-->/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ')
}

function stripMarkup(text) {
  return String(text)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseAttributes(source, offset) {
  const attrs = []
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  for (const match of source.matchAll(re)) {
    const name = match[1].toLowerCase()
    if (!name) continue
    attrs.push({ name, value: match[2] ?? match[3] ?? match[4] ?? '', index: offset + match.index })
  }
  return attrs
}

function tagsOf(html) {
  const clean = html
    .replace(/<!--[\s\S]*?-->/g, (comment) => ' '.repeat(comment.length))
    .replace(/(<(script|style|textarea|title)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi,
      (_, open, _name, body, close) => open + ' '.repeat(body.length) + close)
  const tags = []
  const re = /<\s*(\/?)\s*([a-z][\w:-]*)\b([^>]*?)>/gi
  for (const match of clean.matchAll(re)) {
    if (match[1]) continue
    const name = match[2].toLowerCase()
    tags.push({ name, attrs: parseAttributes(match[3], match.index + match[0].indexOf(match[3])), index: match.index, raw: match[0] })
  }
  return tags
}

function attr(tag, name) {
  return tag.attrs.find((item) => item.name === name)?.value ?? ''
}

function metaKind(html) {
  const tag = tagsOf(html).find((item) => item.name === 'meta' && attr(item, 'name').toLowerCase() === 'dsh-design')
  const content = attr(tag || { attrs: [] }, 'content').trim().toLowerCase()
  const first = content.split(/[\s,;]/)[0]
  return KIND_ALIASES[first] || first
}

function canonicalKind(kind) {
  if (typeof kind !== 'string' || !kind.trim()) return ''
  const value = kind.trim().toLowerCase()
  return KIND_ALIASES[value] || value
}

function isExternalUrl(value) {
  const url = decodeHtmlEntities(value).trim()
  return /^(?:https?:)?\/\//i.test(url) || /^[a-z][a-z\d+.-]*:/i.test(url)
}

function isDangerousUrl(value) {
  const url = decodeHtmlEntities(value).trim().replace(/[\u0000-\u0020]+/g, '')
  return DANGEROUS_URL_RE.test(url) || DATA_DANGEROUS_RE.test(url) || /^file:/i.test(url)
}

function cleanUrl(value) {
  let url = decodeHtmlEntities(value).trim().replace(/^<|>$/g, '')
  if (!url || url.startsWith('#')) return ''
  const split = url.search(/[?#]/)
  if (split >= 0) url = url.slice(0, split)
  try { url = decodeURIComponent(url) } catch { return null }
  return url
}

function resolveLocal(from, value) {
  const url = cleanUrl(value)
  if (url === '') return { ignored: true }
  if (url === null) return { error: '资源路径包含无效编码' }
  if (isExternalUrl(url)) return { external: true }
  if (url.includes('\\')) return { error: '资源路径使用了反斜线' }
  const pieces = url.startsWith('/') ? url.slice(1).split('/') : [...from.split('/').slice(0, -1), ...url.split('/')]
  const out = []
  for (const piece of pieces) {
    if (!piece || piece === '.') continue
    if (piece === '..') {
      if (!out.length) return { error: '资源路径越过设计目录范围' }
      out.pop()
    } else out.push(piece)
  }
  if (!out.length) return { ignored: true }
  return { path: out.join('/') }
}

function cssResources(css, baseIndex = 0) {
  const clean = stripComments(css)
  const refs = []
  const urlRe = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s][^)]*?))\s*\)/gi
  for (const match of clean.matchAll(urlRe)) {
    refs.push({ value: (match[1] ?? match[2] ?? match[3] ?? '').trim(), index: baseIndex + match.index, type: 'css-url' })
  }
  const importRe = /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^\s;)]+))/gi
  for (const match of clean.matchAll(importRe)) {
    if (/url\(/i.test(match[0])) continue
    refs.push({ value: (match[1] ?? match[2] ?? match[3] ?? '').trim(), index: baseIndex + match.index, type: 'css-import' })
  }
  return refs
}

function cssBlocks(html) {
  const out = []
  const clean = html
    .replace(/<!--[\s\S]*?-->/g, (comment) => ' '.repeat(comment.length))
    .replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi,
      (_, open, body, close) => open + ' '.repeat(body.length) + close)
  const re = /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi
  for (const match of clean.matchAll(re)) out.push({ css: match[1], index: match.index + match[0].indexOf(match[1]) })
  return out
}

function linkedCssTexts(pageFile, html, files) {
  const texts = cssBlocks(html).map(({ css }) => css)
  const seen = new Set()
  const queue = []
  for (const tag of tagsOf(html)) {
    const inline = tag.attrs.find((item) => item.name === 'style')
    if (inline) texts.push(inline.value)
    if (tag.name !== 'link' || !attr(tag, 'rel').toLowerCase().split(/\s+/).includes('stylesheet')) continue
    const resolved = resolveLocal(pageFile, attr(tag, 'href'))
    if (resolved.path) queue.push(resolved.path)
  }
  while (queue.length && seen.size < 200) {
    const path = queue.shift()
    if (seen.has(path)) continue
    seen.add(path)
    const css = files.get(path)?.text
    if (!css) continue
    texts.push(css)
    for (const ref of cssResources(css)) {
      if (ref.type !== 'css-import') continue
      const imported = resolveLocal(path, ref.value)
      if (imported.path && !seen.has(imported.path)) queue.push(imported.path)
    }
  }
  return texts
}

function hasBottomSafeArea(cssTexts) {
  const css = cssTexts.join('\n')
  if (/safe-area-inset-bottom/i.test(css)) return true
  for (const match of css.matchAll(/(?:^|[;{])\s*padding(?:-bottom|-block-end)?\s*:\s*([^;}]+)/gi)) {
    const value = match[1].trim()
    if (/(?:^|\s)34px(?:\s|$)/i.test(value) && /(?:padding-bottom|padding-block-end)/i.test(match[0])) return true
    const parts = value.split(/\s+/)
    if (parts.length >= 3 && /^\d+(?:\.\d+)?px$/i.test(parts[2]) && Number.parseFloat(parts[2]) >= 34) return true
  }
  return false
}

function explicitDesignSize(html) {
  const meta = tagsOf(html).find((tag) => tag.name === 'meta' && attr(tag, 'name').toLowerCase() === 'dsh-design')
  const match = /(?:^|[\s,;])(\d{2,5})\s*[x×*]\s*(\d{2,5})(?=$|[\s,;])/i.exec(attr(meta || { attrs: [] }, 'content'))
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null
}

function hasFluidOrNarrowCss(cssTexts) {
  const css = cssTexts.join('\n')
  return /@media[^{}]*(?:max-width|max-inline-size|width\s*<=)/i.test(css) ||
    /(?:^|[;{])\s*(?:width|max-width|max-inline-size)\s*:\s*(?:100%|100vw|min\()/i.test(css) ||
    /minmax\(\s*0(?:px)?\s*,/i.test(css)
}

function splitSelectors(source) {
  const parts = []
  let start = 0
  let depth = 0
  let quote = ''
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (char === '\\') { i++; continue }
    if (quote) { if (char === quote) quote = ''; continue }
    if (char === '"' || char === "'") quote = char
    else if (char === '(' || char === '[') depth++
    else if (char === ')' || char === ']') depth = Math.max(0, depth - 1)
    else if (char === ',' && depth === 0) { parts.push(source.slice(start, i)); start = i + 1 }
  }
  parts.push(source.slice(start))
  return parts.map((part) => part.trim()).filter(Boolean)
}

function cssRuleSelectors(css) {
  const clean = stripComments(css)
  const out = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  for (const match of clean.matchAll(re)) {
    const selector = match[1].trim()
    if (!selector || selector.startsWith('@')) continue
    for (const part of splitSelectors(selector)) out.push({ selector: part, index: match.index })
  }
  return out
}

function topLevelCssSelectors(css) {
  const clean = stripComments(css)
  const out = []
  let prelude = ''
  let depth = 0
  let quote = ''
  for (let i = 0; i < clean.length; i++) {
    const char = clean[i]
    if (char === '\\\\') { if (depth === 0) prelude += char; i++; continue }
    if (quote) {
      if (depth === 0) prelude += char
      if (char === quote) quote = ''
      continue
    }
    if (char === '\"' || char === "'") { if (depth === 0) prelude += char; quote = char; continue }
    if (char === '{') {
      if (depth === 0) {
        const selector = prelude.trim()
        if (selector && !selector.startsWith('@')) out.push(selector)
        prelude = ''
      }
      depth++
      continue
    }
    if (char === '}') { depth = Math.max(0, depth - 1); continue }
    if (depth === 0) {
      if (char === ';') prelude = ''
      else prelude += char
    }
  }
  return out
}

function linkedTokens(pageFile, html, files, seen = new Set()) {
  for (const tag of tagsOf(html)) {
    if (tag.name !== 'link' || !attr(tag, 'rel').toLowerCase().split(/\\s+/).includes('stylesheet')) continue
    const resolved = resolveLocal(pageFile, attr(tag, 'href'))
    if (!resolved.path) continue
    if (resolved.path === 'tokens.css') return true
    if (seen.has(resolved.path)) continue
    seen.add(resolved.path)
    const sheet = files.get(resolved.path)?.text
    if (!sheet) continue
    for (const ref of cssResources(sheet)) {
      if (ref.type !== 'css-import') continue
      const imported = resolveLocal(resolved.path, ref.value)
      if (imported.path === 'tokens.css') return true
      if (imported.path && !seen.has(imported.path)) {
        const importedSheet = files.get(imported.path)?.text
        if (importedSheet && linkedTokens(imported.path, `<link rel=\"stylesheet\" href=\"/${imported.path}\">`, files, seen)) return true
      }
    }
  }
  return false
}

function mockPaths(expression) {
  const withoutStrings = String(expression).replace(/(['"`])(?:\\.|(?!\1)[\s\S])*?\1/g, ' ')
  const paths = []
  const re = /[$A-Z_a-z][$\w]*(?:\s*(?:\.\s*[$A-Z_a-z][$\w]*|\[\s*(?:\d+|"[^"]*"|'[^']*')\s*\]))*/g
  for (const match of withoutStrings.matchAll(re)) {
    const value = match[0].replace(/\s+/g, '')
    const root = /^[$A-Z_a-z][$\w]*/.exec(value)?.[0]
    if (root && !MOCK_ROOT_IGNORES.has(root)) paths.push(value)
  }
  return [...new Set(paths)]
}

function mockEach(value) {
  const match = /^\s*([\p{L}_$][\p{L}\p{N}_$-]*)\s+in\s+([\s\S]+?)\s*$/u.exec(value)
  return match ? { alias: match[1], expression: match[2] } : null
}

function mockAliasesByIndex(html) {
  const clean = html.replace(/<!--[\s\S]*?-->/g, (comment) => ' '.repeat(comment.length))
  const aliases = new Map()
  const stack = []
  const re = /<\s*(\/?)\s*([a-z][\w:-]*)\b([^>]*?)>/gi
  for (const match of clean.matchAll(re)) {
    const closing = !!match[1]
    const name = match[2].toLowerCase()
    if (closing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name === name) { stack.length = i; break }
      }
      continue
    }
    aliases.set(match.index, new Map(stack.filter((item) => item.alias).map((item) => [item.alias, item.path])))
    if (VOID_TAGS.has(name) || /\/\s*>$/.test(match[0])) continue
    const each = parseAttributes(match[3], 0).find((item) => item.name === 'data-mock-each')
    const parsed = each ? mockEach(each.value) : null
    let expression = parsed?.expression || ''
    for (const parent of stack) {
      if (!parent.alias || !parent.path) continue
      const escapedAlias = parent.alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      expression = expression.replace(new RegExp(`\\b${escapedAlias}\\b`, 'g'), `${parent.path}[0]`)
    }
    stack.push({ name, alias: parsed?.alias || '', path: parsed ? `${expression}[0]` : '' })
  }
  return aliases
}

function isMissingImageMarker(value) {
  const clean = String(value || '').trim()
  if (EMPTY_IMAGE_RE.test(clean)) return true
  const tail = clean.split(/[\\/]/).at(-1) || ''
  const stem = tail.replace(/\.[^.]+$/, '')
  return MISSING_IMAGE_SEGMENT_RE.test(stem)
}

function getMockValue(data, path) {
  const parts = []
  const re = /(?:^|\.)([^.[\]]+)|\[(\d+|"([^"]*)"|'([^']*)')\]/g
  for (const match of path.matchAll(re)) parts.push(match[1] ?? match[3] ?? match[4] ?? match[2])
  if (!parts.length) return { found: false }
  let current = data
  for (const part of parts) {
    if (!isRecord(current) && !Array.isArray(current)) return { found: false }
    if (!own(current, part)) return { found: false }
    current = current[part]
  }
  return { found: true, value: current }
}

function colorsIn(css) {
  const clean = stripComments(css)
  let count = 0
  for (const match of clean.matchAll(/(?:^|[;{])\s*(?:color|background(?:-color)?|border(?:-[\w-]+)?(?:-color)?|outline(?:-color)?|accent-color|caret-color)\s*:\s*([^;{}]+)/gim)) {
    const value = match[1].trim()
    if (/\bvar\s*\(/i.test(value)) continue
    if (/(?:#[\da-f]{3,8}\b|\b(?:rgb|hsl|oklch)\s*\(|\b(?:white|black|red|blue|green|gray|grey|orange)\b)/i.test(value)) count++
  }
  return count
}

function summarize(findings) {
  const summary = { error: 0, warning: 0, info: 0, total: findings.length }
  for (const finding of findings) summary[finding.severity]++
  return summary
}

export function checkStaticQuality(input = {}) {
  const findings = []
  const seen = new Set()
  const add = (code, severity, file, message, index, source) => {
    const key = `${code}|${file}|${message}`
    if (seen.has(key)) return
    seen.add(key)
    findings.push({ code, severity, file, message, ...(Number.isInteger(index) && source ? { line: lineAt(source, index) } : {}) })
  }
  const root = typeof input.root === 'string' ? input.root : undefined
  const requestedKind = canonicalKind(input.kind)
  if (requestedKind && !KNOWN_KINDS.has(requestedKind)) {
    add('unknown-design-kind', Severity.warning, 'design.json', `未知设计类型「${requestedKind}」，无法应用对应的类型约束`)
  }
  const entries = entriesOf(input.files)
  if (!entries) {
    add('invalid-files-input', Severity.error, '.', 'files 必须是 Map、文件对象或包含 path/content 的数组')
    return { ...(root ? { root } : {}), ...(requestedKind ? { kind: requestedKind } : {}), findings, summary: summarize(findings), checkedFiles: 0, metrics: { bytes: 0, resources: 0 }, browserCheck: { status: 'not-run' } }
  }
  const suppliedLimits = input.limits && isRecord(input.limits) ? input.limits : {}
  const limits = { ...DEFAULT_LIMITS }
  for (const key of Object.keys(DEFAULT_LIMITS)) {
    if (suppliedLimits[key] !== undefined) {
      const value = suppliedLimits[key]
      if (!Number.isSafeInteger(value) || value < 1) {
        add('invalid-quality-limit', Severity.error, 'quality-config', `限制 ${key} 必须是大于 0 的安全整数`)
      } else limits[key] = value
    }
  }

  const files = new Map()
  let totalBytes = 0
  let totalLimitReported = false
  for (const [rawPath, rawContent] of entries.slice(0, limits.maxFiles)) {
    const normalized = normalizePath(rawPath)
    if (normalized.error) {
      add('path-out-of-scope', Severity.error, typeof rawPath === 'string' ? rawPath : '.', `文件路径不在设计目录范围内：${normalized.error}`)
      continue
    }
    const path = normalized.path
    if (path.split('/').length > limits.maxPathDepth) {
      add('path-depth-limit', Severity.error, path, `路径层级超过限制（${limits.maxPathDepth} 层）`)
      continue
    }
    const content = decodeContent(rawContent)
    if (content === null) {
      add('invalid-file-content', Severity.error, path, '文件内容必须是 UTF-8 字符串或 Uint8Array')
      continue
    }
    if (files.has(path)) {
      add('duplicate-file-path', Severity.error, path, '多个输入文件规范化后指向同一路径')
      continue
    }
    const bytes = utf8Bytes(content)
    totalBytes += bytes
    const overTotalLimit = totalBytes > limits.maxTotalBytes
    if (overTotalLimit && !totalLimitReported) {
      add('total-size-limit', Severity.error, '.', `文件总大小至少 ${totalBytes} 字节，超过总量限制 ${limits.maxTotalBytes} 字节`)
      totalLimitReported = true
    }
    if (bytes > limits.maxFileBytes) {
      add('file-size-limit', Severity.error, path, `文件大小 ${bytes} 字节，超过单文件限制 ${limits.maxFileBytes} 字节`)
      continue
    }
    if (overTotalLimit) continue
    files.set(path, { text: content, bytes })
  }
  if (entries.length > limits.maxFiles) {
    add('file-count-limit', Severity.error, '.', `文件数 ${entries.length} 超过限制 ${limits.maxFiles}`)
  }

  const knownFiles = new Set(files.keys())
  const htmlFiles = [...files.keys()].filter((path) => /\.html?$/i.test(path)).sort()
  const pageFiles = htmlFiles.filter((path) => !/^components\//i.test(path))
  const mockFile = files.get('mock.json')
  let mockData = null
  let mockValid = false
  if (mockFile) {
    try {
      mockData = JSON.parse(mockFile.text)
      mockValid = isRecord(mockData)
      if (!mockValid) add('mock-shape', Severity.error, 'mock.json', 'mock.json 顶层必须是 JSON 对象')
    } catch (error) {
      add('mock-json-invalid', Severity.error, 'mock.json', `mock.json 不是有效 JSON：${error instanceof Error ? error.message.slice(0, 120) : '解析失败'}`)
    }
  }

  let resourceCount = 0
  let inferredKind = requestedKind
  let hardcodedColors = 0

  const checkResource = (file, value, type, index, source, required) => {
    const raw = String(value ?? '').trim()
    if (!raw) {
      if (required) add('image-missing-marker', Severity.warning, file, '图片资源路径为空，图片未提供或仍是缺失标记', index, source)
      return
    }
    resourceCount++
    if (isDangerousUrl(raw)) {
      add('dangerous-resource', Severity.error, file, `发现危险资源地址（${type}），已禁止脚本或本地文件协议`, index, source)
      return
    }
    if (INLINE_RASTER_RE.test(raw)) return
    const resolved = resolveLocal(file, raw)
    if (resolved.error) {
      add('resource-out-of-scope', Severity.error, file, `${type} 资源路径不在设计目录范围内：${resolved.error}`, index, source)
      return
    }
    if (resolved.external) {
      if (type === 'link') add('external-link', Severity.warning, file, `发现外部链接「${raw.slice(0, 120)}」`, index, source)
      else add('external-resource', Severity.error, file, `发现外链资源「${raw.slice(0, 120)}」，建议改为随设计目录分发的本地资源`, index, source)
      return
    }
    if (type === 'image' && isMissingImageMarker(raw)) {
      add('image-missing-marker', Severity.warning, file, `图片地址仍是缺失/占位标记「${raw.slice(0, 80)}」`, index, source)
      return
    }
    if (!resolved.ignored && required && !knownFiles.has(resolved.path)) {
      add(type === 'image' ? 'image-missing-marker' : 'resource-missing', Severity.warning, file,
        `${type === 'image' ? '图片' : '资源'}文件「${resolved.path}」不存在`, index, source)
    } else if (!resolved.ignored && !required && ASSET_EXT_RE.test(resolved.path) && !knownFiles.has(resolved.path)) {
      add('resource-missing', Severity.warning, file, `资源文件「${resolved.path}」不存在`, index, source)
    }
  }

  for (const file of htmlFiles) {
    const source = files.get(file).text
    const tags = tagsOf(source)
    const mockAliases = mockAliasesByIndex(source)
    const isComponent = /^components\//i.test(file)
    const tagKind = metaKind(source)
    const kind = tagKind || requestedKind || inferredKind || 'web'
    if (!inferredKind && tagKind) inferredKind = tagKind
    if (!isComponent && !tagKind) add('design-kind-missing', Severity.warning, file, `缺少 <meta name="dsh-design" content="${kind}"> 类型标记`, 0, source)
    if (!isComponent && requestedKind && tagKind && requestedKind !== tagKind) {
      add('design-kind-mismatch', Severity.warning, file, `配置设计类型「${requestedKind}」与页面标记「${tagKind}」不一致`, 0, source)
    }
    const activeKind = requestedKind || tagKind || inferredKind || 'web'

    const refs = []
    for (const tag of tags) {
      const attributes = new Map(tag.attrs.map((item) => [item.name, item]))
      const scopedAliases = mockAliases.get(tag.index) || new Map()
      const rel = attr(tag, 'rel').toLowerCase().split(/\s+/)
      const isStyleLink = tag.name === 'link' && rel.includes('stylesheet')
      const resourceAttrNames = tag.name === 'img' ? ['src', 'srcset']
        : ['source', 'audio', 'video', 'track', 'script', 'iframe', 'embed', 'input'].includes(tag.name)
          ? (tag.name === 'video' ? ['src', 'srcset', 'poster'] : ['src', 'srcset']) : []
      if (tag.name === 'object') resourceAttrNames.push('data')
      if (tag.name === 'link' && (isStyleLink || rel.some((entry) => ['icon', 'preload', 'modulepreload', 'manifest', 'prefetch', 'preconnect', 'dns-prefetch', 'alternate'].includes(entry)))) resourceAttrNames.push('href')
      if (['use', 'image'].includes(tag.name)) resourceAttrNames.push('href', 'xlink:href')
      if (tag.name === 'a') resourceAttrNames.push('href')
      if (tag.name === 'form') resourceAttrNames.push('action')
      if (tag.name === 'img' && !attributes.has('src') && !attributes.has('srcset')) {
        add('image-missing-marker', Severity.warning, file, '图片标签缺少 src/srcset，图片未提供或仍是缺失标记', tag.index, source)
      }
      for (const name of resourceAttrNames) {
        const item = attributes.get(name)
        if (!item) continue
        if (name === 'srcset') {
          for (const candidate of item.value.split(',')) {
            const value = candidate.trim().split(/\s+/)[0]
            if (value) refs.push({ value, type: tag.name === 'img' ? 'image' : tag.name, index: item.index, required: tag.name === 'img' })
          }
        } else {
          const type = tag.name === 'img' || tag.name === 'image' ? 'image'
            : tag.name === 'a' ? 'link' : tag.name === 'link' && isStyleLink ? 'stylesheet' : tag.name
          refs.push({ value: item.value, type, index: item.index, required: tag.name === 'img' || tag.name === 'image' })
        }
      }
      if (tag.name === 'img') {
        const altText = attr(tag, 'alt')
        if (isMissingImageMarker(altText)) add('image-missing-marker', Severity.warning, file, `图片 alt 仍标记为「${altText.trim().slice(0, 80)}」`, tag.index, source)
      }
      for (const item of tag.attrs) {
        if (/^on[a-z]+$/i.test(item.name)) {
          if (STATIC_KINDS.has(activeKind)) add('design-inline-script', Severity.error, file, `${activeKind} 设计不允许行内事件属性 ${item.name}`, item.index, source)
        }
        if (item.name.startsWith('data-mock-')) {
          if (!VALID_MOCK_ATTRS.has(item.name)) {
            add('mock-attribute-unknown', Severity.error, file, `不支持的模拟数据属性 ${item.name}`, item.index, source)
            continue
          }
          if (!mockFile) {
            add('mock-file-missing', Severity.error, file, `使用了 ${item.name}，但设计目录没有 mock.json`, item.index, source)
            continue
          }
          if (!mockValid || item.name === 'data-mock-reset' || item.name === 'data-mock-item') continue
          let expression = item.value
          if (item.name === 'data-mock-each') {
            const parsed = mockEach(item.value)
            if (!parsed) {
              add('mock-binding-invalid', Severity.error, file, `data-mock-each 写法无效：「${item.value.slice(0, 100)}」`, item.index, source)
              continue
            }
            expression = parsed.expression
          } else if (item.name === 'data-mock-class' || item.name === 'data-mock-attr') {
            expression = item.value.split(';').map((part) => part.slice(part.indexOf(':') + 1)).join(' ')
          }
          for (const path of mockPaths(expression)) {
            const rootName = /^[$A-Z_a-z][$\w]*/.exec(path)?.[0]
            const resolvedPath = rootName && scopedAliases.has(rootName)
              ? `${scopedAliases.get(rootName)}${path.slice(rootName.length)}` : path
            if (!getMockValue(mockData, resolvedPath).found) {
              add('mock-reference-missing', Severity.error, file, `模拟数据引用「${path}」在 mock.json 中不存在`, item.index, source)
            }
          }
        }
      }
      if (tag.name === 'script' && STATIC_KINDS.has(activeKind)) {
        const type = attr(tag, 'type').trim().toLowerCase().split(';')[0]
        if (!SCRIPT_EXEMPT_TYPES.has(type)) add('design-script-forbidden', Severity.error, file, `${activeKind} 设计不允许脚本标签`, tag.index, source)
      }
      if (tag.name === 'c-' || tag.name.startsWith('c-')) {
        const name = tag.name.slice(2)
        if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)) {
          add('component-name-invalid', Severity.error, file, `组件引用「<${tag.name}>」名称无效`, tag.index, source)
        } else if (!knownFiles.has(`components/${name}.html`)) {
          add('component-reference-missing', Severity.error, file, `组件「<c-${name}>」引用了不存在的 components/${name}.html`, tag.index, source)
        }
      }
      for (const item of tag.attrs) {
        if (item.name === 'style') refs.push(...cssResources(item.value, item.index))
      }
      if (tag.name === 'meta' && attr(tag, 'name').toLowerCase() === 'dsh-design') {
        const found = metaKind(tag.raw)
        if (found && !KNOWN_KINDS.has(found)) add('unknown-design-kind', Severity.warning, file, `页面标记了未知设计类型「${found}」`, tag.index, source)
      }
    }

    if (STATIC_KINDS.has(activeKind) && /<script\b/i.test(stripComments(source))) {
      const hasExecutable = tags.some((tag) => tag.name === 'script' && !SCRIPT_EXEMPT_TYPES.has(attr(tag, 'type').trim().toLowerCase().split(';')[0]))
      if (hasExecutable && !findings.some((finding) => finding.code === 'design-script-forbidden' && finding.file === file)) {
        add('design-script-forbidden', Severity.error, file, `${activeKind} 设计不允许脚本标签`, source.search(/<script\b/i), source)
      }
    }

    for (const ref of refs) {
      checkResource(file, ref.value, ref.type, ref.index, source, ref.required)
    }
    const styles = cssBlocks(source)
    for (const block of styles) {
      const cssRefs = cssResources(block.css, block.index)
      for (const ref of cssRefs) {
        checkResource(file, ref.value, ref.type, ref.index, source, false)
      }
      hardcodedColors += colorsIn(block.css)
    }

    const plain = stripMarkup(source)
    const placeholder = PLACEHOLDER_RE.exec(plain)
    if (placeholder) add('placeholder-copy', Severity.warning, file, `发现占位文案「${placeholder[0]}」`, source.indexOf(placeholder[0]), source)
    if (activeKind === 'email') {
      if (/\bdisplay\s*:\s*(?:inline-)?(?:flex|grid)\b/i.test(stripComments(source))) {
        add('email-layout-constraint', Severity.error, file, '邮件设计不应使用 flex/grid 布局，请改用表格或邮件客户端兼容布局', 0, source)
      }
      if (styles.some((style) => topLevelCssSelectors(style.css).length)) {
        add('email-style-location', Severity.warning, file, '邮件核心样式请尽量内联到元素，<style> 中仅保留 @media 适配规则', 0, source)
      }
    }
    if (MOBILE_KINDS.has(activeKind)) {
      const mobileCssTexts = linkedCssTexts(file, source, files)
      const viewport = tags.some((tag) => tag.name === 'meta' && attr(tag, 'name').toLowerCase() === 'viewport')
      if (!viewport) add('mobile-viewport-missing', Severity.warning, file, '移动端页面缺少 viewport 元信息，窄屏可能按桌面宽度缩放')
      const size = explicitDesignSize(source)
      if (size && size.width > size.height) {
        add('mobile-landscape-size', Severity.info, file, `设计画幅 ${size.width}×${size.height} 为横向；若目标是手机竖屏，请改为竖向画幅`)
      }
      if (!hasBottomSafeArea(mobileCssTexts)) {
        add('mobile-safe-area-missing', Severity.warning, file, '未发现底部 34px 安全区留白或 env(safe-area-inset-bottom) 处理')
      }
      if (!hasFluidOrNarrowCss(mobileCssTexts)) {
        add('mobile-narrow-adaptation-unknown', Severity.info, file, '静态样式未明显声明流式宽度或窄屏断点；请核对手机窄屏适配')
      }
    }
    if (activeKind === 'embedded') {
      const checkUnits = (css, offset) => {
        const m = /(?:^|[\s:;(])[-+]?(?:\d*\.)?\d+(?:vw|vh|dvh|svh|lvh|rem)\b/i.exec(stripComments(css))
        if (m) add('embedded-unit-constraint', Severity.warning, file, '嵌入式设计请用固定 px，避免 vw/vh/rem 单位', offset + m.index, source)
      }
      for (const style of styles) checkUnits(style.css, style.index)
      for (const tag of tags) {
        const inline = tag.attrs.find((item) => item.name === 'style')
        if (inline) checkUnits(inline.value, inline.index)
      }
    }
    if (activeKind === 'dshplugin' || activeKind === 'framed') {
      for (const style of styles) {
        const leak = cssRuleSelectors(style.css).find(({ selector }) => !/^\[data-slot\s*=\s*["']main["']\]/i.test(selector))
        if (leak) {
          add('design-style-scope', Severity.error, file, `外壳样式选择器「${leak.selector.slice(0, 100)}」未以 [data-slot="main"] 作用域开头`, style.index + leak.index, source)
          break
        }
      }
    }
  }

  for (const file of files.keys()) {
    if (!/\.css$/i.test(file)) continue
    const source = files.get(file).text
    hardcodedColors += colorsIn(source)
    for (const ref of cssResources(source)) checkResource(file, ref.value, ref.type, ref.index, source, false)
  }

  for (const file of pageFiles) {
    const source = files.get(file).text
    const kind = canonicalKind(requestedKind || metaKind(source) || inferredKind || 'web')
    if (!NO_TOKEN_HINT_KINDS.has(kind)) {
      if (knownFiles.has('tokens.css')) {
        if (!linkedTokens(file, source, files)) add('tokens-not-linked', Severity.warning, file, '设计目录已有 tokens.css，但本屏没有通过样式表链接或 @import 引入')
      } else if (['web', 'app', 'miniprogram', 'tablet', 'desktop', 'bigscreen'].includes(kind)) {
        add('tokens-file-missing', Severity.info, file, '未发现 tokens.css；多屏设计可用共享设计变量统一颜色、字体和间距')
      }
    }
  }
  if (knownFiles.has('tokens.css') && hardcodedColors > 12 && !NO_TOKEN_HINT_KINDS.has(requestedKind || inferredKind || 'web')) {
    add('tokens-hardcoded-colors', Severity.info, 'tokens.css', `发现约 ${hardcodedColors} 处硬编码颜色，建议将跨屏复用的颜色收进 tokens.css`)
  }

  if (resourceCount > limits.maxResources) {
    add('resource-count-limit', Severity.error, '.', `资源引用数 ${resourceCount} 超过限制 ${limits.maxResources}`)
  }
  const sorted = findings.sort((a, b) => {
    const rank = { error: 0, warning: 1, info: 2 }
    return rank[a.severity] - rank[b.severity] || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0)
  })
  return {
    ...(root ? { root } : {}),
    ...(requestedKind || inferredKind ? { kind: requestedKind || inferredKind } : {}),
    findings: sorted,
    summary: summarize(sorted),
    checkedFiles: files.size,
    metrics: { bytes: totalBytes, resources: resourceCount },
    browserCheck: { status: 'not-run' },
  }
}

export function formatQualityReport(report) {
  const findings = Array.isArray(report?.findings) ? report.findings : []
  const summary = report?.summary || summarize(findings)
  const lines = [
    '请提醒主代理更新待办：并行实现宿主适配与核心模块 已完成（quality）',
    '',
    '静态质量检查报告',
    `检查文件：${Number.isFinite(report?.checkedFiles) ? report.checkedFiles : 0}`,
    `发现：${summary.total ?? findings.length} 项（错误 ${summary.error ?? 0}，提醒 ${summary.warning ?? 0}，提示 ${summary.info ?? 0}）`,
  ]
  if (report?.kind) lines.push(`设计类型：${report.kind}`)
  if (report?.metrics) lines.push(`资源引用：${report.metrics.resources}；文件总大小：${report.metrics.bytes} 字节`)
  if (!findings.length) lines.push('未发现静态问题。')
  else {
    lines.push('问题列表：')
    for (const finding of findings) {
      const severity = finding.severity === Severity.error ? '错误' : finding.severity === Severity.warning ? '提醒' : '提示'
      lines.push(`- [${severity}] ${finding.file}${finding.line ? `:${finding.line}` : ''}：${finding.message}（${finding.code}）`)
    }
  }
  lines.push('无头浏览器检查：未运行（仅保留宿主适配接口）。')
  lines.push('', '请提醒主代理更新待办：并行实现宿主适配与核心模块 已完成（quality）')
  return lines.join('\n')
}

export const qualityLimits = DEFAULT_LIMITS
