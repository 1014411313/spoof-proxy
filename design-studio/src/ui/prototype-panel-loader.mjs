import { DEFAULT_PICKER_BRIDGE, PREVIEW_CSP } from '../preview-runtime/index.mjs'

const MAX_SCREENS = 40
const MAX_HTML_BYTES = 2 * 1024 * 1024
const MAX_PAGE_LINKS = 100
const PREVIEW_CSP_META = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function boundedText(value, limit, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : fallback
}

function safePreviewHtml(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_HTML_BYTES) return false
  if (new TextEncoder().encode(value).byteLength > MAX_HTML_BYTES) return false
  const head = /<head\b[^>]*>/i.exec(value)
  if (!head || value.split(PREVIEW_CSP_META).length - 1 !== 1 || value.indexOf(PREVIEW_CSP_META) !== head.index + head[0].length) return false
  const scripts = [...value.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
  return scripts.length === 1
    && /(?:^|\s)data-aicode-preview-bridge(?:\s|=|$)/i.test(scripts[0][1])
    && scripts[0][2].startsWith('window.__AICODE_PREVIEW_CONFIG__=')
    && scripts[0][2].endsWith(DEFAULT_PICKER_BRIDGE)
}

function findTagEnd(source, start) {
  let quote = ''
  for (let index = start + 1; index < source.length; index += 1) {
    const character = source[index]
    if (quote) {
      if (character === quote) quote = ''
    } else if (character === '"' || character === "'") quote = character
    else if (character === '>') return index + 1
  }
  return -1
}

function parseAttributes(source, start, end) {
  const text = source.slice(start, end)
  const name = /^<\s*[a-z][\w:-]*/i.exec(text)
  if (!name) return null
  const attributes = Object.create(null)
  const rest = text.slice(name[0].length, -1)
  let index = 0
  while (index < rest.length) {
    while (index < rest.length && /[\s/]/.test(rest[index])) index += 1
    const match = /^[^\s=/>]+/.exec(rest.slice(index))
    if (!match) break
    const key = match[0].toLowerCase()
    index += match[0].length
    while (index < rest.length && /\s/.test(rest[index])) index += 1
    let value = ''
    if (rest[index] === '=') {
      index += 1
      while (index < rest.length && /\s/.test(rest[index])) index += 1
      const quote = rest[index]
      if (quote === '"' || quote === "'") {
        index += 1
        const valueStart = index
        while (index < rest.length && rest[index] !== quote) index += 1
        value = rest.slice(valueStart, index)
        if (rest[index] === quote) index += 1
      } else {
        const raw = /^[^\s>]+/.exec(rest.slice(index))
        if (raw) {
          value = raw[0].replace(/\/$/, '')
          index += raw[0].length
        }
      }
    }
    if (!Object.hasOwn(attributes, key)) attributes[key] = value
  }
  return { name: name[0].trim().replace(/^<\s*/u, '').toLowerCase(), attributes }
}

function safePageName(value) {
  return typeof value === 'string'
    && value.length >= 6
    && value.length <= 180
    && value === value.trim()
    && !value.startsWith('.')
    && !/[\\/:?#%&<>"'\u0000-\u0020\u007f]/u.test(value)
    && !value.split('.').includes('..')
    && /\.html?$/i.test(value)
}

export function extractSafePageLinks(html) {
  if (!safePreviewHtml(html)) return []
  const links = []
  const seen = new Set()
  let cursor = 0
  while (cursor < html.length && links.length < MAX_PAGE_LINKS) {
    const start = html.indexOf('<', cursor)
    if (start < 0) break
    if (html.startsWith('<!--', start)) {
      const close = html.indexOf('-->', start + 4)
      cursor = close < 0 ? html.length : close + 3
      continue
    }
    const end = findTagEnd(html, start)
    if (end < 0) break
    const token = html.slice(start, end)
    const match = /^<\s*(\/?)\s*([a-z][\w:-]*)/i.exec(token)
    cursor = end
    if (!match) continue
    const closing = match[1] === '/'
    const tag = match[2].toLowerCase()
    if (closing) continue
    if (tag === 'script' || tag === 'style' || tag === 'textarea' || tag === 'title') {
      const close = new RegExp(`<\\s*\\/\\s*${tag}\\s*>`, 'ig')
      close.lastIndex = end
      const found = close.exec(html)
      if (found) cursor = found.index + found[0].length
      continue
    }
    if (tag !== 'a') continue
    const parsed = parseAttributes(html, start, end)
    const name = parsed?.attributes?.['data-aicode-page']
    if (!safePageName(name) || seen.has(name)) continue
    seen.add(name)
    links.push(Object.freeze({ filename: name, label: name }))
  }
  return links
}

function localSourcePath(context) {
  let value
  try {
    const source = typeof context?.getCurrentPreviewSource === 'function' ? context.getCurrentPreviewSource() : null
    value = isRecord(source) ? source.url : ''
  } catch {
    return ''
  }
  if (typeof value !== 'string' || !value.trim()) return ''
  let path = value.trim()
  if (/^file:\/\//i.test(path)) {
    try {
      const parsed = new URL(path)
      if (parsed.protocol !== 'file:' || parsed.hostname && parsed.hostname !== 'localhost') return ''
      path = decodeURIComponent(parsed.pathname)
    } catch {
      return ''
    }
  }
  if (!path.startsWith('/') || path.startsWith('//') || /[\\?#\u0000-\u001f\u007f]/u.test(path)) return ''
  const parts = path.slice(1).split('/')
  if (parts.length < 2 || parts.some((part) => part === '.' || part === '..' || !part)) return ''
  if (!/\.html?$/i.test(parts.at(-1))) return ''
  return path
}

function currentScreens(context) {
  let supplied
  try {
    supplied = typeof context?.getExportScreens === 'function' ? context.getExportScreens() : []
  } catch (error) {
    return { screens: [], error: error instanceof Error ? error.message : '无法读取安全预览屏幕。' }
  }
  if (!Array.isArray(supplied)) return { screens: [], error: '宿主未返回有效的安全预览屏幕列表。' }
  const screens = supplied.slice(0, MAX_SCREENS).flatMap((item, index) => {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id.trim() || item.id.length > 180) return []
    const width = item.width
    const height = item.height
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 64 || height < 64 || width > 4096 || height > 4096 || width * height > 4 * 1024 * 1024) return []
    return [{
      id: item.id.trim(),
      title: boundedText(item.title, 180, `屏幕 ${index + 1}`),
      width,
      height,
      html: safePreviewHtml(item.html) ? item.html : '',
    }]
  })
  return { screens, error: '' }
}

function cleanupOf(value) {
  if (typeof value === 'function') return value
  if (value && typeof value.dispose === 'function') return () => value.dispose()
  if (value && typeof value.unmount === 'function') return () => value.unmount()
  return () => {}
}

async function resolveMount(loadModule, label) {
  const module = await loadModule()
  const mount = typeof module?.mount === 'function' ? module.mount : module?.default
  if (typeof mount !== 'function') throw new TypeError(`The ${label} panel requires a mount export.`)
  return mount
}

function panelContext(context, screens, readError) {
  const input = isRecord(context) ? context : {}
  const sourcePath = localSourcePath(input)
  const sourceDirectory = sourcePath ? sourcePath.slice(0, sourcePath.lastIndexOf('/')) : ''
  const openPath = typeof input.onOpenPath === 'function' ? input.onOpenPath.bind(input) : null
  const renderPreviewPng = typeof input.renderPreviewPng === 'function' ? input.renderPreviewPng.bind(input) : null
  const openSafePage = async (filename) => {
    if (!sourceDirectory || !openPath || !safePageName(filename) || !allowedPages.has(filename)) return false
    return (await openPath({ path: `${sourceDirectory}/${filename}`, fromPreview: true })) === true
  }
  const openCurrentPage = async () => {
    const path = localSourcePath(input)
    if (!sourceDirectory || !openPath || !path || path.slice(0, path.lastIndexOf('/')) !== sourceDirectory) return false
    return (await openPath({ path, refreshPreview: true })) === true
  }
  const pageLinks = screens.flatMap((screen) => extractSafePageLinks(screen.html).map((link) => Object.freeze({
    ...link,
    sourceId: screen.id,
  })))
  const allowedPages = new Set(pageLinks.map((link) => link.filename))
  return {
    ...input,
    safePrototypePreview: true,
    prototypeScreens: screens,
    prototypePreviewError: readError,
    renderPreviewPng,
    currentSourcePath: sourcePath,
    canOpenCurrentPage: Boolean(sourcePath && openPath),
    onOpenCurrentPage: openCurrentPage,
    safePageLinks: pageLinks,
    onOpenSafePage: openSafePage,
  }
}

export function createPrototypePanelLoader({ loadModule = () => import('../features/prototype-ui/index.mjs') } = {}) {
  return async () => {
    const mountFeature = await resolveMount(loadModule, 'prototype-ui')
    return {
      mount(root, context = {}) {
        if (!root || typeof root.append !== 'function') return () => {}
        const { screens, error } = currentScreens(context)
        const mounted = mountFeature(root, panelContext(context, screens, error))
        return cleanupOf(mounted)
      },
    }
  }
}

export function createPrototypeLinksPanelLoader({ loadModule = () => import('../features/prototype-links/index.mjs') } = {}) {
  return async () => {
    const mountFeature = await resolveMount(loadModule, 'prototype-links')
    return {
      mount(root, context = {}) {
        if (!root || typeof root.append !== 'function') return () => {}
        const { screens, error } = currentScreens(context)
        const adapted = panelContext(context, screens, error)
        const mounted = mountFeature(root, {
          ...adapted,
          prototypeLinksNotice: error || (!screens.length
            ? '没有可用的安全预览屏幕；请先在项目页打开 HTML。'
            : '链接图只展示宿主安全预览明确保留的同目录 HTML 页面名；坐标缺失时不绘制推测连线。'),
        })
        return cleanupOf(mounted)
      },
    }
  }
}
