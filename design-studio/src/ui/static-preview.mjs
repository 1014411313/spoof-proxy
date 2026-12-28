import { DEFAULT_PICKER_BRIDGE, hasUnsafePreviewMarkup, PREVIEW_CSP, PREVIEW_PROTOCOL_VERSION } from '../preview-runtime/index.mjs'
import { previewRootState } from './mock-preview.mjs'

const MAX_SOURCE_BYTES = 2 * 1024 * 1024
const MAX_PIXELS = 4 * 1024 * 1024
const MAX_ELEMENTS = 12000
const LOAD_TIMEOUT = 4000
const POLICY = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`
const BRIDGE_START = '<script data-aicode-preview-bridge>window.__AICODE_PREVIEW_CONFIG__='
const BRIDGE_END = `;${DEFAULT_PICKER_BRIDGE}</script>`
const XHTML = 'http://www.w3.org/1999/xhtml'
const SVG = 'http://www.w3.org/2000/svg'
const HTML_TAGS = new Set('head body style main header footer aside section nav article address div span p h1 h2 h3 h4 h5 h6 hgroup hr br wbr a abbr b bdi bdo blockquote cite code data dd del dfn dl dt em figure figcaption i ins kbd mark ol pre q rp rt ruby s samp small strong sub sup time u ul li var table caption col colgroup thead tbody tfoot tr th td details summary fieldset legend label input textarea select option optgroup button progress meter picture img'.split(' '))
const SVG_TAGS = new Set('svg g defs path rect circle ellipse line polyline polygon text tspan linearGradient radialGradient stop clipPath'.split(' '))
const ATTRIBUTES = new Set('id class lang dir title role hidden width height alt open type value placeholder checked selected disabled readonly multiple rows cols colspan rowspan size start reversed max min step'.split(' '))
const SVG_ATTRIBUTES = new Set('viewBox preserveAspectRatio d x y x1 y1 x2 y2 cx cy r rx ry points fill fill-rule opacity fill-opacity stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset stroke-opacity transform offset stop-color stop-opacity gradientUnits gradientTransform spreadMethod fx fy fr clip-path clipPathUnits clip-rule text-anchor font-size font-weight'.split(' '))
const RASTER = /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/]+={0,2}$/i
const RESOURCE_CSS = /\\|\/\*|@|(?:url|src|image|image-set|paint|expression|element)\s*\(|(?:javascript|vbscript|https?|file|blob|data):/i

function staticSource(srcdoc) {
  if (typeof srcdoc !== 'string' || srcdoc.length > MAX_SOURCE_BYTES || new TextEncoder().encode(srcdoc).byteLength > MAX_SOURCE_BYTES) {
    throw new Error('静态预览仅支持不超过 2 MiB 的安全 HTML。')
  }
  const head = /<head\b[^>]*>/i.exec(srcdoc)
  const start = srcdoc.indexOf(BRIDGE_START)
  const end = srcdoc.indexOf(BRIDGE_END, start)
  if (!head || !srcdoc.startsWith(POLICY, head.index + head[0].length) || srcdoc.indexOf(POLICY) !== srcdoc.lastIndexOf(POLICY)
    || start < 0 || end < 0 || end - start > 16384) throw new Error('未找到运行时的安全预览封装。')
  let config
  try { config = JSON.parse(srcdoc.slice(start + BRIDGE_START.length, end)) } catch {}
  if (config?.version !== PREVIEW_PROTOCOL_VERSION || typeof config.fingerprint !== 'string' || !/^[a-f0-9]{32}$/.test(config.fingerprint)
    || typeof config.entry !== 'string' || !config.entry || (config.requestId !== undefined && typeof config.requestId !== 'string')) {
    throw new Error('安全预览配置无效。')
  }
  const source = srcdoc.slice(0, start) + srcdoc.slice(end + BRIDGE_END.length)
  if (hasUnsafePreviewMarkup(source.replace(POLICY, ''))) throw new Error('静态预览不能包含其他脚本、事件处理器或不安全标记。')
  return source
}

function localPaint(name, value) {
  return ['fill', 'stroke', 'clip-path'].includes(name) && /^url\(\s*(["']?)#[\w.-]+\1\s*\)$/i.test(value.trim())
}

function cleanDeclarations(style) {
  for (const name of Array.from(style)) {
    if (/^(?:-webkit-)?(?:animation|transition|behavior|cursor|filter|backdrop-filter)/i.test(name)
      || (RESOURCE_CSS.test(style.getPropertyValue(name)) && !localPaint(name, style.getPropertyValue(name)))) style.removeProperty(name)
  }
  return style.cssText
}

function staticStyles(rules, depth = 0) {
  if (depth > 8 || rules.length > 4000) throw new Error('静态预览样式过于复杂。')
  let css = ''
  for (const rule of rules) {
    if (rule.type === 1) {
      css += `${rule.selectorText}{${cleanDeclarations(rule.style)}}`
    } else if ((rule.type === 4 || rule.type === 12) && !RESOURCE_CSS.test(rule.conditionText)) {
      css += `@${rule.type === 4 ? 'media' : 'supports'} ${rule.conditionText}{${staticStyles(rule.cssRules, depth + 1)}}`
    }
  }
  return css
}

function staticMarkup(doc, source) {
  const view = doc?.defaultView
  const inert = doc?.createElement?.('template').content?.ownerDocument
  if (!view || !inert || inert === doc || inert.defaultView || !view.XMLSerializer || !view.CSSStyleSheet) {
    throw new Error('当前容器不支持隔离解析静态预览。')
  }
  const html = inert.createElement('html')
  html.innerHTML = source
  const state = previewRootState(source)
  if (state) html.setAttribute('data-state', state)
  const policy = html.querySelector('head > meta[http-equiv]')
  if (policy?.getAttribute('content') !== PREVIEW_CSP || policy.getAttribute('http-equiv') !== 'Content-Security-Policy') {
    throw new Error('静态预览安全策略无效。')
  }
  const nodes = html.querySelectorAll('*')
  if (nodes.length > MAX_ELEMENTS) throw new Error('静态预览元素过多。')
  const sheet = new view.CSSStyleSheet()
  for (const node of nodes) {
    const svg = node.namespaceURI === SVG
    if (!(svg ? SVG_TAGS.has(node.localName) : node.namespaceURI === XHTML && HTML_TAGS.has(node.localName))) {
      node.remove()
      continue
    }
    for (const attribute of Array.from(node.attributes)) {
      const { name, value } = attribute
      if (name === 'style') node.setAttribute('style', cleanDeclarations(node.style))
      else if (name === 'src' && node.localName === 'img' && RASTER.test(value)) continue
      else if (!ATTRIBUTES.has(name) && !(svg && SVG_ATTRIBUTES.has(name) && (!RESOURCE_CSS.test(value) || localPaint(name, value)))) node.removeAttributeNode(attribute)
    }
    if (node.localName === 'style') {
      sheet.replaceSync(node.textContent)
      node.textContent = staticStyles(sheet.cssRules)
    }
  }
  const defaults = inert.createElement('style')
  defaults.textContent = 'html{height:100%}body{min-height:100%}'
  html.querySelector('head').prepend(defaults)
  const markup = new view.XMLSerializer().serializeToString(html)
  if (markup.length > MAX_SOURCE_BYTES * 2) throw new Error('静态预览内容过大。')
  return markup
}

function loadImage(doc, source, width, height, signal) {
  return new Promise((resolve, reject) => {
    const image = doc.createElement('img')
    const view = doc.defaultView
    const timer = view.setTimeout(() => finish('静态预览图片解码超时。'), LOAD_TIMEOUT)
    const abort = () => finish('静态预览已取消。')
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort', abort)
    function finish(error) {
      signal?.removeEventListener('abort', abort)
      view.clearTimeout(timer)
      image.onload = image.onerror = null
      if (error) {
        image.removeAttribute('src')
        reject(new Error(error))
      } else resolve(image)
    }
    image.onload = () => finish(image.naturalWidth === width && image.naturalHeight === height ? '' : '静态预览图片尺寸异常。')
    image.onerror = () => finish('当前容器禁止或无法解码静态预览图片。')
    image.referrerPolicy = 'no-referrer'
    try { image.src = source } catch { finish('当前容器拒绝加载静态预览图片。') }
  })
}

export async function createStaticPreview(doc, srcdoc, { width, height, signal, jpeg = false } = {}) {
  if (signal?.aborted) throw new Error('静态预览已取消。')
  if (![width, height].every(side => Number.isSafeInteger(side) && side >= 64 && side <= 4096) || width * height > MAX_PIXELS) {
    throw new Error('静态预览尺寸超限：边长 64–4096 像素，总计最多 4194304 像素。')
  }
  const markup = staticMarkup(doc, staticSource(srcdoc))
  const svg = `<svg xmlns="${SVG}" width="${width}" height="${height}" style="all:initial!important;width:${width}px!important;height:${height}px!important"><foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`
  const source = await loadImage(doc, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, width, height, signal)
  const canvas = doc.createElement('canvas')
  let png
  try {
    if (signal?.aborted) throw new Error('静态预览已取消。')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext?.('2d', { willReadFrequently: true })
    if (!context) throw new Error('当前容器无法校验静态预览像素。')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, width, height)
    context.drawImage(source, 0, 0)
    const { data } = context.getImageData(0, 0, width, height)
    const pixels = new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4)
    if (!pixels.some(pixel => pixel !== pixels[0])) throw new Error('未检测到可见的静态预览内容。')
    if (jpeg) {
      const url = canvas.toDataURL('image/jpeg', 0.92)
      if (!url.startsWith('data:image/jpeg;base64,')) throw new Error('设备无法生成文档图片。')
      return url
    }
    png = canvas.toDataURL('image/png')
    if (!png.startsWith('data:image/png;base64,')) throw new Error('静态预览图片生成失败。')
  } finally {
    source.removeAttribute('src')
    canvas.width = canvas.height = 0
  }
  const image = await loadImage(doc, png, width, height, signal)
  image.alt = '静态预览，不可交互'
  image.draggable = false
  return image
}
