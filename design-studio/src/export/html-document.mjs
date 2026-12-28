import { DEFAULT_EXPORT_LIMITS, ExportError, assertSafeZipPath } from './index.mjs'
import { encodeZip } from './zip.mjs'

export const HTML_EXPORT_LIMITS = Object.freeze({
  maxScreens: DEFAULT_EXPORT_LIMITS.maxScreens,
  maxTitleLength: DEFAULT_EXPORT_LIMITS.maxTitleLength,
  maxIdLength: DEFAULT_EXPORT_LIMITS.maxIdLength,
  maxInputBytes: 1024 * 1024,
  maxScreenHtmlBytes: 1024 * 1024,
  maxOutputBytes: 1024 * 1024,
})

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/
const RESOURCE_CSP = "default-src 'none'; script-src 'none'; script-src-elem 'none'; script-src-attr 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src 'none'; object-src 'none'; connect-src 'none'; worker-src 'none'; manifest-src 'none'; base-uri 'none'; form-action 'none'"
const DOCUMENT_CSP = `${RESOURCE_CSP}; frame-src about:; child-src about:`
const FRAME_CSP = `${RESOURCE_CSP}; frame-src 'none'; child-src 'none'; navigate-to 'none'; prefetch-src 'none'`
const SNAPSHOT_NOTICE = '安全快照导出，不是原始运行程序。所有屏幕均保留；脚本、网络访问及交互已禁用，外部资源不会加载。'
const DOCUMENT_STYLE = `:root{color-scheme:light;font-family:system-ui,sans-serif;color:#172a24;background:#f3f6f4}*{box-sizing:border-box}body{margin:0}main{max-width:72rem;margin:auto;padding:24px;min-width:0}h1,h2,p,a{overflow-wrap:anywhere}h1{font-size:1.6rem;margin:0 0 12px}h2{font-size:1.1rem;margin:0}p{line-height:1.6}nav ol{padding-inline-start:24px}nav li{margin:8px 0}a{color:#165b44}.screen{min-width:0;margin-top:24px;border:1px solid #c5d2ca;border-radius:12px;background:#fff}.screen-header{padding:16px;border-bottom:1px solid #c5d2ca}.screen-header p{margin:8px 0 0}.screen-frame{display:block;width:100%;height:640px;border:0;pointer-events:none;background:#fff}@media(max-width:600px){main{padding:12px}.screen-header{padding:12px}.screen-frame{height:520px}}`

function fail(code, message, details = {}) {
  throw new ExportError(code, message, details)
}

function tooLarge(field, actual, limit) {
  fail('too-large', `${field} 超出上限：${actual} > ${limit}`, { field, actual, limit })
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function ownValue(value, key, field) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  if (!descriptor) return undefined
  if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) fail('invalid-input', `${field} 不能是访问器`, { field })
  return descriptor.value
}

function utf8Bytes(value) {
  let bytes = 0
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        index += 1
      } else bytes += 3
    } else bytes += 3
  }
  return bytes
}

function stringValue(value, field, maxLength, { optional = false } = {}) {
  if (optional && value === undefined) return ''
  if (typeof value !== 'string' || value.includes('\0')) fail('invalid-input', `${field} 必须是不含 NUL 的字符串`, { field })
  if (value.length > maxLength) tooLarge(field, value.length, maxLength)
  return value
}

function normalizeInput(input) {
  if (!isPlainObject(input)) fail('invalid-input', 'HTML 快照参数必须是普通对象', { field: '$' })
  const title = stringValue(ownValue(input, 'title', 'title'), 'title', HTML_EXPORT_LIMITS.maxTitleLength, { optional: true })
  const screens = ownValue(input, 'screens', 'screens')
  if (!Array.isArray(screens) || screens.length === 0) fail('invalid-input', 'screens 必须是非空数组', { field: 'screens' })
  if (screens.length > HTML_EXPORT_LIMITS.maxScreens) tooLarge('screens', screens.length, HTML_EXPORT_LIMITS.maxScreens)
  const ids = new Set()
  const normalized = []
  let totalBytes = utf8Bytes(title)
  for (let index = 0; index < screens.length; index += 1) {
    const field = `screens[${index}]`
    const screen = ownValue(screens, String(index), field)
    if (!isPlainObject(screen)) fail('invalid-input', `${field} 必须是普通对象`, { field })
    const id = stringValue(ownValue(screen, 'id', `${field}.id`), `${field}.id`, HTML_EXPORT_LIMITS.maxIdLength)
    if (!ID_RE.test(id)) fail('invalid-id', `${field}.id 必须是安全屏幕标识符`, { field: `${field}.id` })
    if (ids.has(id)) fail('duplicate-id', `屏幕 ID 重复：${id}`, { field: `${field}.id`, id })
    ids.add(id)
    const screenTitle = stringValue(ownValue(screen, 'title', `${field}.title`), `${field}.title`, HTML_EXPORT_LIMITS.maxTitleLength, { optional: true })
    const html = stringValue(ownValue(screen, 'html', `${field}.html`), `${field}.html`, HTML_EXPORT_LIMITS.maxScreenHtmlBytes)
    const htmlBytes = utf8Bytes(html)
    if (htmlBytes > HTML_EXPORT_LIMITS.maxScreenHtmlBytes) tooLarge(`${field}.html`, htmlBytes, HTML_EXPORT_LIMITS.maxScreenHtmlBytes)
    totalBytes += utf8Bytes(id) + utf8Bytes(screenTitle) + htmlBytes
    if (totalBytes > HTML_EXPORT_LIMITS.maxInputBytes) tooLarge('inputBytes', totalBytes, HTML_EXPORT_LIMITS.maxInputBytes)
    const sequence = String(index + 1).padStart(4, '0')
    normalized.push({
      id,
      title: screenTitle || id,
      html: html.replace(/<script data-aicode-preview-bridge>window\.__AICODE_PREVIEW_CONFIG__=[\s\S]*?<\/script>/gi, ''),
      anchor: `screen-${sequence}`,
      path: assertSafeZipPath(`screens/screen-${sequence}.html`),
    })
  }
  return { title: title || '设计安全快照', screens: normalized }
}

function escapeText(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function escapeAttribute(value) {
  return escapeText(value).replace(/\r/g, '&#13;').replace(/\n/g, '&#10;').replace(/\t/g, '&#9;')
}

function frameDocument(screen) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escapeAttribute(FRAME_CSP)}"><meta name="referrer" content="no-referrer"><meta http-equiv="X-DNS-Prefetch-Control" content="off"><title>${escapeText(screen.title)}</title></head><body>${screen.html}</body></html>`
}

function documentContent(model, { standaloneLinks = false } = {}) {
  const navigation = model.screens.map((screen) => `<li><a href="#${screen.anchor}">${escapeText(screen.title)}</a></li>`).join('')
  const screens = model.screens.map((screen) => {
    const link = standaloneLinks ? `<p><a href="${escapeAttribute(screen.path)}">打开此屏安全快照</a></p>` : ''
    return `<section class="screen" id="${screen.anchor}" data-screen-id="${escapeAttribute(screen.id)}"><div class="screen-header"><h2>${escapeText(screen.title)}</h2>${link}</div><iframe class="screen-frame" title="${escapeAttribute(`安全快照：${screen.title}`)}" sandbox="" csp="${escapeAttribute(FRAME_CSP)}" referrerpolicy="no-referrer" tabindex="-1" inert srcdoc="${escapeAttribute(frameDocument(screen))}"></iframe></section>`
  }).join('\n')
  const content = `<!doctype html>
<html lang="zh-CN" data-aicode-snapshot="1">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(DOCUMENT_CSP)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeText(model.title)}</title>
<style>${DOCUMENT_STYLE}</style>
</head>
<body>
<main>
<header><h1>${escapeText(model.title)}</h1><p id="snapshot-policy">${SNAPSHOT_NOTICE}</p><p>共 ${model.screens.length} 屏</p></header>
<nav aria-label="屏幕目录"><ol>${navigation}</ol></nav>
${screens}
</main>
</body>
</html>`
  const bytes = utf8Bytes(content)
  if (bytes > HTML_EXPORT_LIMITS.maxOutputBytes) tooLarge('htmlOutputBytes', bytes, HTML_EXPORT_LIMITS.maxOutputBytes)
  return { content, bytes, mediaType: 'text/html; charset=utf-8' }
}

export function createHtmlDocument(input) {
  return documentContent(normalizeInput(input)).content
}

export function createHtmlExport(input) {
  return documentContent(normalizeInput(input))
}

export function createZipExport(input) {
  const model = normalizeInput(input)
  const entries = [{ path: assertSafeZipPath('index.html'), data: documentContent(model, { standaloneLinks: true }).content }]
  for (const screen of model.screens) {
    entries.push({ path: screen.path, data: documentContent({ title: model.title, screens: [screen] }).content })
  }
  const content = encodeZip(entries, {
    maxZipEntries: HTML_EXPORT_LIMITS.maxScreens + 1,
    maxZipEntryBytes: HTML_EXPORT_LIMITS.maxOutputBytes,
    maxZipTotalBytes: HTML_EXPORT_LIMITS.maxOutputBytes,
    maxOutputBytes: HTML_EXPORT_LIMITS.maxOutputBytes,
  })
  return { content, bytes: content.byteLength, mediaType: 'application/zip' }
}
