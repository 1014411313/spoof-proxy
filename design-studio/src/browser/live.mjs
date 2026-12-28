import { resolveWorkspaceResource } from '../preview-runtime/index.mjs'

const MAX_FILE = 512 * 1024
const MAX_TOTAL = 1024 * 1024
const MAX_SRCDOC = 2 * 1024 * 1024
const MAX_FILES = 32
const MAX_REFERENCES = 256
const MAX_IMPORT_DEPTH = 4
const UNSAFE_PATH = /[\\?#:%\u0000-\u001f\u007f-\u009f\u2028\u2029\ud800-\udfff]/u
const MIME = new Map(Object.entries({
  avif: 'image/avif', bmp: 'image/bmp', gif: 'image/gif', ico: 'image/x-icon',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', svg: 'image/svg+xml', webp: 'image/webp',
  otf: 'font/otf', ttf: 'font/ttf', woff: 'font/woff', woff2: 'font/woff2',
}))
const CSP = [
  "default-src 'none'", "connect-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'",
  'img-src data:', 'font-src data:', "media-src 'none'", "form-action 'none'", "base-uri 'none'",
  "frame-src 'none'", "child-src 'none'", "worker-src 'none'", "object-src 'none'", "manifest-src 'none'",
].join('; ')
const META = `<meta http-equiv="Content-Security-Policy" content="${CSP}"><meta name="referrer" content="no-referrer">`
const DROP = new Set(['base', 'embed', 'frame', 'frameset', 'portal', 'fencedframe', 'applet', 'param', 'set', 'animate', 'animatemotion', 'animatetransform'])
const RAW = new Set(['script', 'style', 'textarea', 'title', 'iframe', 'object', 'noembed', 'noscript', 'noframes'])
const HEAD = new Set(['title', 'meta', 'link', 'script', 'style'])
const DROP_ATTRIBUTES = new Set(['action', 'formaction', 'formtarget', 'target', 'download', 'ping', 'srcdoc', 'attributionsrc', 'manifest', 'data', 'codebase', 'archive', 'classid', 'profile', 'imagesrcset', 'lowsrc', 'dynsrc', 'longdesc', 'xml:base'])
const BRIDGE = /\b(?:postMessage|onmessage|aicode|__aicode\w*|Android|ReactNativeWebView|messageHandlers|opener|frameElement)\b|\b(?:window|self|globalThis)\s*(?:\.\s*|\[\s*['"])(?:parent|top|frames)\b|\b(?:parent|top|frames)\s*[.[]|\baddEventListener\s*\(\s*['"]message['"]|\b(?:window\s*\.\s*open\s*\(|location\s*(?:=(?!=)|\.\s*(?:href\s*=(?!=)|replace\s*\(|assign\s*\()))/iu

function escapeAttribute(value) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function decode(value) {
  const names = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', period: '.', colon: ':', sol: '/', bsol: '\\', tab: '\t', newline: '\n' }
  return value.replace(/&(?:#(x[\da-f]+|\d+);?|(amp|quot|apos|lt|gt|period|colon|sol|bsol|tab|newline);)/giu, (_, code, name) => {
    if (name) return names[name.toLowerCase()]
    const point = /^x/iu.test(code) ? parseInt(code.slice(1), 16) : parseInt(code, 10)
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '\ufffd'
  })
}

function attributes(text) {
  const result = new Map()
  const pattern = /([^\s"'`<>=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`<>]+)))?/gu
  for (const [, key, double, single, bare] of text.matchAll(pattern)) {
    const name = key.toLowerCase()
    if (!result.has(name)) result.set(name, decode(double ?? single ?? bare ?? ''))
  }
  return result
}

function readText(result) {
  if (result?.truncated !== undefined && result.truncated !== false) throw new Error('文件读取被截断，无法安全试用。')
  if (typeof result?.content !== 'string') throw new TypeError('宿主未返回有效的文件内容。')
  if (Buffer.byteLength(result.content) > MAX_FILE) throw new RangeError('试用文件超过 512 KiB 限制。')
  return result.content
}

function binarySize(value) {
  if (typeof value !== 'string' || !value || value.length > Math.ceil(MAX_FILE / 3) * 4 || value.length % 4) return null
  const bytes = Buffer.from(value, 'base64')
  return bytes.length <= MAX_FILE && bytes.toString('base64') === value ? bytes.length : null
}

function createResources(root, operation, resolvePath, htmlBytes) {
  const files = new Map()
  const active = new Set()
  let total = 0
  let references = 0
  let remaining = MAX_SRCDOC - htmlBytes - Buffer.byteLength(META) - 1024
  let skipped = 0

  function skip() {
    skipped++
    return ''
  }

  async function read(path, mime) {
    if (files.has(path)) return files.get(path)
    if (files.size >= MAX_FILES || total >= MAX_TOTAL) return null
    files.set(path, null)
    const result = await operation(mime ? 'fs.readBinary' : 'fs.read', { path })
    if (result?.truncated !== undefined && result.truncated !== false) return null
    const content = mime ? result?.base64 : readText(result)
    const bytes = mime ? binarySize(content) : Buffer.byteLength(content)
    if (bytes === null || total + bytes > MAX_TOTAL) return null
    total += bytes
    const value = mime ? `data:${mime};base64,${content}` : content
    files.set(path, value)
    return value
  }

  async function resource(url, page, kind) {
    const ref = url.trim()
    if (++references > MAX_REFERENCES || !ref) return skip()
    const asset = kind === 'image' || kind === 'asset'
    if (asset && /^data:/iu.test(ref)) {
      const match = /^data:([^;,]+)(?:;charset=utf-8)?(;base64)?,/iu.exec(ref)
      const mime = match?.[1].toLowerCase()
      if (![...MIME.values()].includes(mime) || (kind === 'image' && !mime.startsWith('image/'))) return skip()
      if (match[2] ? binarySize(ref.slice(match[0].length)) === null : mime !== 'image/svg+xml') return skip()
      return ref
    }
    const name = ref.split(/[?#]/u, 1)[0]
    if (!name || name.length > 4096 || name.startsWith('/') || /%(?:2f|5c|25)/iu.test(name)) return skip()
    try {
      if (UNSAFE_PATH.test(decodeURIComponent(name))) return skip()
      const { path, relativePath } = resolveWorkspaceResource(name, { root, page })
      if (!path.startsWith(`${root}/`) || path.length > 4096 || relativePath.split('/').some(part => /^[.~]/u.test(part))) return skip()
      const extension = /\.([a-z0-9]+)$/iu.exec(relativePath)?.[1].toLowerCase()
      const mime = MIME.get(extension)
      if (asset ? !mime || (kind === 'image' && !mime.startsWith('image/'))
        : kind === 'css' ? extension !== 'css' : !['js', 'mjs'].includes(extension)) return skip()
      if (active.has(path) || (kind === 'css' && active.size >= MAX_IMPORT_DEPTH) || resolvePath(path) !== path) return skip()
      const content = await read(path, mime)
      if (content === null) return skip()
      const size = Buffer.byteLength(content)
      if (size > remaining) return skip()
      remaining -= size
      if (kind !== 'css') return content
      active.add(path)
      try { return await css(content, relativePath) } finally { active.delete(path) }
    } catch {
      return skip()
    }
  }

  async function css(source, page) {
    const tokens = /\/\*[\s\S]*?(?:\*\/|$)|(@import\s*)(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^'"()]*))\s*\)|"([^"]*)"|'([^']*)')([^;{}]*);?|url\(\s*(?:"([^"]*)"|'([^']*)'|([^'"()]*))\s*\)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/giu
    let cursor = 0
    const chunks = []
    for (const match of source.matchAll(tokens)) {
      const [, imported, a, b, c, d, e, media, x, y, z] = match
      const ref = (a ?? b ?? c ?? d ?? e ?? x ?? y ?? z)?.trim()
      if (ref === undefined || (!imported && ref.startsWith('#'))) continue
      chunks.push(source.slice(cursor, match.index))
      const value = await resource(ref, page, imported ? 'css' : 'asset')
      if (imported) {
        if (value) chunks.push(media.trim() ? `@media ${media.trim()}{${value}}` : value)
      } else chunks.push(`url(${JSON.stringify(value)})`)
      cursor = match.index + match[0].length
    }
    chunks.push(source.slice(cursor))
    return chunks.join('')
  }

  return { css, resource, skip, get skipped() { return skipped } }
}

async function renderAttributes(tag, attrs, page, resources) {
  let result = ''
  for (const [name, raw] of attrs) {
    let value = raw
    if (DROP_ATTRIBUTES.has(name) || (name.startsWith('on') && (name === 'onmessage' || BRIDGE.test(raw)))) {
      resources.skip()
      continue
    }
    if (name === 'style') value = await resources.css(raw, page)
    if (name === 'srcset') {
      const candidates = []
      for (const item of raw.split(',')) {
        const match = /^(\S+)(?:\s+(\d+w|\d+(?:\.\d+)?x))?$/iu.exec(item.trim())
        if (!match) { resources.skip(); continue }
        const url = await resources.resource(match[1], page, 'image')
        if (url) candidates.push(match[2] ? `${url} ${match[2]}` : url)
      }
      value = candidates.join(', ')
      if (!value) continue
    }
    if (['href', 'xlink:href', 'src', 'poster', 'background'].includes(name)) {
      if ((name === 'href' || name === 'xlink:href') && raw.trim().startsWith('#')) value = raw.trim()
      else if (name === 'background' || name === 'poster' || (name === 'src' && ['img', 'source', 'input'].includes(tag))
        || (name !== 'src' && ['image', 'feimage'].includes(tag))) value = await resources.resource(raw, page, 'image')
      else value = resources.skip()
      if (!value) continue
    }
    result += ` ${name}="${escapeAttribute(value)}"`
  }
  return result
}

export async function buildLivePage({ path, operation, resolvePath }) {
  if (typeof operation !== 'function' || typeof resolvePath !== 'function') throw new TypeError('需要文件读取与路径核验函数。')
  if (typeof path !== 'string' || !path.startsWith('/') || path.lastIndexOf('/') < 1 || path.length > 4096
    || UNSAFE_PATH.test(path) || !/\.html?$/iu.test(path) || resolvePath(path) !== path) throw new Error('试用入口必须是已核验的本地 HTML 文件。')
  const source = readText(await operation('fs.read', { path }))
  const page = path.slice(path.lastIndexOf('/') + 1)
  const resources = createResources(path.slice(0, path.lastIndexOf('/')), operation, resolvePath, Buffer.byteLength(source))
  const head = []
  const body = []
  const deferred = []
  let output = head
  let htmlAttrs = ''
  let bodyAttrs = ''
  function text(value) {
    if (!value) return
    if (value.trim()) output = body
    output.push(value.replaceAll('<', '&lt;'))
  }
  const tags = /<!--[^]*?(?:-->|$)|<!doctype\b[^>]*>|<(\/?)([a-z][\w:.-]*)(?=[\s/>])((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi
  let cursor = 0
  let token
  while ((token = tags.exec(source))) {
    text(source.slice(cursor, token.index))
    cursor = tags.lastIndex
    const [, closing, tagName, rest] = token
    if (!tagName) continue
    const tag = tagName.toLowerCase()
    if (closing) {
      if (tag === 'head') output = body
      else if (!DROP.has(tag) && !RAW.has(tag) && !['body', 'html', 'link', 'meta'].includes(tag)) output.push(`</${tag}>`)
      continue
    }
    const attrs = attributes(rest)
    let inner = ''
    if (RAW.has(tag)) {
      const end = new RegExp(`</${tag}(?=[\\s/>])[^>]*>`, 'gi')
      end.lastIndex = cursor
      const close = end.exec(source)
      inner = source.slice(cursor, close?.index ?? source.length)
      cursor = tags.lastIndex = close ? end.lastIndex : source.length
    }
    if (DROP.has(tag) || ['iframe', 'object', 'noembed', 'noframes', 'noscript'].includes(tag)
      || (tag === 'meta' && (attrs.has('http-equiv') || attrs.get('name')?.toLowerCase() === 'referrer'))) {
      resources.skip()
      continue
    }
    if (tag === 'head') continue
    if (tag === 'html') {
      htmlAttrs = await renderAttributes(tag, attrs, page, resources)
      continue
    }
    if (!HEAD.has(tag)) output = body
    if (tag === 'body') {
      bodyAttrs = await renderAttributes(tag, attrs, page, resources)
      continue
    }
    if (tag === 'link' || tag === 'style') {
      if (tag === 'link' && attrs.get('rel')?.trim().toLowerCase() !== 'stylesheet') {
        resources.skip()
        continue
      }
      const style = tag === 'link' ? await resources.resource(attrs.get('href') ?? '', page, 'css') : await resources.css(inner, page)
      const keep = new Map([...attrs].filter(([key]) => ['id', 'class', 'media', 'type'].includes(key) || key.startsWith('data-')))
      if (style || tag === 'style') output.push(`<style${await renderAttributes(tag, keep, page, resources)}>${style.replace(/<\/(style)/giu, '<\\/$1')}</style>`)
      continue
    }
    if (tag === 'script') {
      const type = attrs.get('type')?.trim().toLowerCase() ?? ''
      if (['importmap', 'speculationrules'].includes(type) || attrs.has('href') || attrs.has('xlink:href')) {
        resources.skip()
        continue
      }
      const local = attrs.has('src')
      const script = local ? await resources.resource(attrs.get('src'), page, 'script') : inner
      if (local && !script) continue
      if (type !== 'application/json' && BRIDGE.test(script)) { resources.skip(); continue }
      const target = local && type !== 'module' && attrs.has('defer') ? deferred : output
      const keep = new Map([...attrs].filter(([key]) => ['id', 'type', 'nomodule'].includes(key) || key.startsWith('data-')))
      target.push(`<script${await renderAttributes(tag, keep, page, resources)}>${script.replace(/<\/(script)/giu, '<\\/$1')}</script>`)
      continue
    }
    const rendered = await renderAttributes(tag, attrs, page, resources)
    output.push(`<${tag}${rendered}${/\/\s*$/u.test(rest) ? ' /' : ''}>`)
    if (RAW.has(tag)) output.push(`${inner.replaceAll('<', '&lt;')}</${tag}>`)
  }
  text(source.slice(cursor))
  const srcdoc = `<!doctype html><html${htmlAttrs}><head>${META}${head.join('')}</head><body${bodyAttrs}>${body.join('')}${deferred.join('')}</body></html>`
  if (Buffer.byteLength(srcdoc) > MAX_SRCDOC) throw new RangeError('试用页面超过 2 MiB 限制。')
  return { srcdoc, skipped: resources.skipped }
}
