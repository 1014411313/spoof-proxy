import { DEFAULT_PICKER_BRIDGE, PREVIEW_CHANNEL, PREVIEW_CSP, PREVIEW_PROTOCOL_VERSION } from '../preview-runtime/index.mjs'
import { createStaticPreview } from './static-preview.mjs'

const PREVIEW_CSP_META = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`
const MAX_PREVIEW_SRCDOC_BYTES = 2 * 1024 * 1024
const DEFAULT_DIMENSIONS = Object.freeze({ width: 393, height: 873 })
const DESIGN_KIND_SIZES = Object.freeze({
  web: [1280, 800],
  app: [DEFAULT_DIMENSIONS.width, DEFAULT_DIMENSIONS.height],
  miniprogram: [375, 812],
  tablet: [820, 1180],
  desktop: [1280, 800],
  embedded: [800, 480],
  poster: [1080, 1350],
  slides: [1280, 720],
  email: [640, 960],
  resume: [794, 1123],
  document: [794, 1123],
  bigscreen: [1920, 1080],
  diagram: [1600, 1000],
  dshplugin: [1280, 800],
  framed: [1280, 800],
})
const DESIGN_KIND_ALIASES = Object.freeze({
  phone: 'app', mobile: 'app', ios: 'app', android: 'app',
  mini: 'miniprogram', miniapp: 'miniprogram', weapp: 'miniprogram', wechat: 'miniprogram',
  pad: 'tablet', ipad: 'tablet', pc: 'desktop', electron: 'desktop', tauri: 'desktop',
  mac: 'desktop', macos: 'desktop', windows: 'desktop', win: 'desktop',
  hmi: 'embedded', mcu: 'embedded', stm32: 'embedded', lvgl: 'embedded', qml: 'embedded', qt: 'embedded',
  social: 'poster', image: 'poster', slide: 'slides', deck: 'slides', ppt: 'slides', mail: 'email',
  '小程序': 'miniprogram', '桌面': 'desktop', '桌面软件': 'desktop', '嵌入式': 'embedded', '嵌入式屏幕': 'embedded',
  '工控屏': 'embedded', '中控屏': 'embedded', '大屏': 'bigscreen', '数据大屏': 'bigscreen', '可视化大屏': 'bigscreen',
  '驾驶舱': 'bigscreen', '思维导图': 'diagram', '导图': 'diagram', '路线图': 'diagram', '架构图': 'diagram',
  '图表': 'diagram', '简历': 'resume', '履历': 'resume', '发票': 'document', '收据': 'document', '报价单': 'document',
  '证书': 'document', '奖状': 'document', '合同': 'document', '名片': 'document', '外框': 'framed', '外壳': 'framed',
  cv: 'resume', invoice: 'document', receipt: 'document', quote: 'document', certificate: 'document',
  dataviz: 'bigscreen', datascreen: 'bigscreen', mindmap: 'diagram', roadmap: 'diagram',
  architecture: 'diagram', flowchart: 'diagram', dsh: 'dshplugin', 'dsh-plugin': 'dshplugin', frame: 'framed',
})
const PHONE_HEIGHTS = Object.freeze({ 320: 568, 360: 800, 375: 667, 390: 844, 393: 873, 402: 874, 412: 915, 414: 896, 428: 926, 430: 932, 440: 956 })
const TABLET_HEIGHTS = Object.freeze({ 744: 1133, 768: 1024, 810: 1080, 820: 1180, 834: 1194, 1024: 1366, 1032: 1376 })

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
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

function tagAttributes(source, start, end) {
  const tag = source.slice(start, end)
  const match = /^<\s*[a-z][\w:-]*/i.exec(tag)
  if (!match) return null
  const attributes = Object.create(null)
  const text = tag.slice(match[0].length, -1)
  let index = 0
  while (index < text.length) {
    while (index < text.length && /[\s/]/.test(text[index])) index += 1
    const nameMatch = /^[^\s=/>]+/.exec(text.slice(index))
    if (!nameMatch) break
    const name = nameMatch[0].toLowerCase()
    index += nameMatch[0].length
    while (index < text.length && /\s/.test(text[index])) index += 1
    let value = ''
    if (text[index] === '=') {
      index += 1
      while (index < text.length && /\s/.test(text[index])) index += 1
      const quote = text[index]
      if (quote === '"' || quote === "'") {
        index += 1
        const valueStart = index
        while (index < text.length && text[index] !== quote) index += 1
        value = text.slice(valueStart, index)
        if (text[index] === quote) index += 1
      } else {
        const valueMatch = /^[^\s>]+/.exec(text.slice(index))
        if (valueMatch) {
          value = valueMatch[0].replace(/\/$/, '')
          index += valueMatch[0].length
        }
      }
    }
    if (!Object.hasOwn(attributes, name)) attributes[name] = value
  }
  return attributes
}

function readHeadMeta(srcdoc) {
  if (typeof srcdoc !== 'string' || !srcdoc) return []
  const output = []
  let cursor = 0
  let inHead = false
  while (cursor < srcdoc.length) {
    const start = srcdoc.indexOf('<', cursor)
    if (start < 0) break
    if (srcdoc.startsWith('<!--', start)) {
      const close = srcdoc.indexOf('-->', start + 4)
      cursor = close < 0 ? srcdoc.length : close + 3
      continue
    }
    const end = findTagEnd(srcdoc, start)
    if (end < 0) break
    const text = srcdoc.slice(start, end)
    const match = /^<\s*(\/?)\s*([a-z][\w:-]*)/i.exec(text)
    cursor = end
    if (!match) continue
    const closing = match[1] === '/'
    const name = match[2].toLowerCase()
    if (name === 'head') {
      inHead = !closing
      continue
    }
    if (closing || !inHead) continue
    if (name === 'script' || name === 'style' || name === 'textarea' || name === 'title') {
      const close = new RegExp(`<\\s*\\/\\s*${name}\\s*>`, 'ig')
      close.lastIndex = end
      const found = close.exec(srcdoc)
      if (found) cursor = found.index + found[0].length
      continue
    }
    if (name === 'meta') {
      const attributes = tagAttributes(srcdoc, start, end)
      if (attributes) output.push(attributes)
    }
  }
  return output
}

function parseDimensionToken(value) {
  const match = /^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i.exec(String(value || '').trim())
  if (!match) return null
  const width = Number(match[1])
  const height = Number(match[2])
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 64 || height < 64 || width > 8000 || height > 8000) return null
  return { width, height }
}

function parseDeclaredSize(content, kind) {
  const tokens = String(content || '').toLowerCase().replace(/\s*([x×*])\s*/g, '$1').split(/[\s,;]+/).filter(Boolean)
  for (const token of tokens) {
    const dimensions = parseDimensionToken(token)
    if (dimensions) return dimensions
  }
  for (const token of tokens) {
    const widthMatch = /^(\d{2,5})(?:px)?$/.exec(token)
    if (!widthMatch) continue
    const width = Number(widthMatch[1])
    if (width < 64 || width > 8000) continue
    if (kind === 'app' || kind === 'miniprogram') {
      const height = PHONE_HEIGHTS[width] || Math.round(width * DESIGN_KIND_SIZES[kind][1] / DESIGN_KIND_SIZES[kind][0])
      return { width, height }
    }
    if (kind === 'tablet') {
      const height = TABLET_HEIGHTS[width] || Math.round(width * DESIGN_KIND_SIZES.tablet[1] / DESIGN_KIND_SIZES.tablet[0])
      return { width, height }
    }
    const base = DESIGN_KIND_SIZES[kind] || DESIGN_KIND_SIZES.web
    return { width, height: Math.round(width * base[1] / base[0]) }
  }
  return null
}

export function previewDimensions(srcdoc) {
  const metas = readHeadMeta(srcdoc)
  const designMetas = metas.filter((meta) => String(meta.name || '').trim().toLowerCase() === 'dsh-design')
  const pageKind = designMetas.map((meta) => String(meta.content || '').toLowerCase().split(/[\s,;]+/).filter(Boolean)
    .map((token) => DESIGN_KIND_ALIASES[token] || token)
    .find((token) => Object.hasOwn(DESIGN_KIND_SIZES, token)) || '')
    .find(Boolean) || ''
  const declarations = []
  for (const meta of metas) {
    const name = String(meta.name || '').trim().toLowerCase()
    if (name !== 'dsh-size' && name !== 'dsh-viewport' && name !== 'dsh-design') continue
    const content = String(meta.content || '').trim()
    const tokens = content.toLowerCase().split(/[\s,;]+/).filter(Boolean)
    const declaredKind = tokens.map((token) => DESIGN_KIND_ALIASES[token] || token)
      .find((token) => Object.hasOwn(DESIGN_KIND_SIZES, token)) || pageKind
    const explicit = parseDeclaredSize(content, declaredKind)
    if (explicit) declarations.push({ priority: name === 'dsh-size' || name === 'dsh-viewport' ? 0 : 1, dimensions: explicit })
    else if (name === 'dsh-design' && declaredKind) declarations.push({ priority: 2, dimensions: { width: DESIGN_KIND_SIZES[declaredKind][0], height: DESIGN_KIND_SIZES[declaredKind][1] } })
  }
  declarations.sort((left, right) => left.priority - right.priority)
  return { ...(declarations[0]?.dimensions || DEFAULT_DIMENSIONS) }
}

function previewScriptBlocks(source) {
  const blocks = []
  let cursor = 0
  while (cursor < source.length) {
    const start = source.indexOf('<', cursor)
    if (start < 0) break
    if (source.startsWith('<!--', start)) {
      const close = source.indexOf('-->', start + 4)
      cursor = close < 0 ? source.length : close + 3
      continue
    }
    const end = findTagEnd(source, start)
    if (end < 0) break
    const text = source.slice(start, end)
    const match = /^<\s*(\/?)\s*([a-z][\w:-]*)/i.exec(text)
    cursor = end
    if (!match || match[1] === '/' || match[2].toLowerCase() !== 'script') continue
    const attributes = tagAttributes(source, start, end)
    const close = /<\s*\/\s*script\s*>/ig
    close.lastIndex = end
    const found = close.exec(source)
    if (!found) break
    blocks.push({ attributes, body: source.slice(end, found.index) })
    cursor = found.index + found[0].length
  }
  return blocks
}

function isSafePreviewSrcdoc(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_PREVIEW_SRCDOC_BYTES) return false
  if (new TextEncoder().encode(value).byteLength > MAX_PREVIEW_SRCDOC_BYTES) return false
  const policyMetaCount = value.split(PREVIEW_CSP_META).length - 1
  if (policyMetaCount !== 1) return false
  const head = /<head[^>]*>/i.exec(value)
  if (!head || value.indexOf(PREVIEW_CSP_META) !== head.index + head[0].length) return false
  const scripts = previewScriptBlocks(value)
  if (scripts.length !== 1 || !Object.hasOwn(scripts[0].attributes || {}, 'data-aicode-preview-bridge')) return false
  return scripts[0].body.startsWith('window.__AICODE_PREVIEW_CONFIG__=') && scripts[0].body.endsWith(DEFAULT_PICKER_BRIDGE)
}

function contextScreens(context, exported = null) {
  const supplied = Array.isArray(context?.screens) ? context.screens : Array.isArray(context?.initialScreens) ? context.initialScreens : []
  if (!exported) {
    try {
      const value = typeof context?.getExportScreens === 'function' ? context.getExportScreens.call(context) : null
      if (Array.isArray(value)) exported = value.filter(isRecord)
      else if (value && typeof value.then === 'function') void Promise.resolve(value).catch(() => {})
    } catch {}
  }
  if (!exported?.length) return supplied
  const byId = new Map()
  for (const screen of supplied) if (isRecord(screen) && typeof screen.id === 'string' && screen.id) byId.set(screen.id, screen)
  for (const screen of exported) {
    if (typeof screen.id !== 'string' || !screen.id) continue
    const previous = byId.get(screen.id) || {}
    byId.set(screen.id, { ...previous, ...screen, preview: previous.preview || screen.preview })
  }
  return [...byId.values()]
}

function safeScreenHtml(screen) {
  const preview = screen?.preview
  if (preview?.kind === 'aicode-preview' && preview.sanitized === true && isSafePreviewSrcdoc(preview.srcdoc)) return preview.srcdoc
  return isSafePreviewSrcdoc(screen?.html) ? screen.html : ''
}

function currentSource(context) {
  try {
    const value = typeof context?.getCurrentPreviewSource === 'function'
      ? context.getCurrentPreviewSource()
      : context?.currentPreviewSource
    if (!isRecord(value)) return null
    const result = Object.create(null)
    for (const key of ['id', 'screenId', 'kind', 'url', 'path', 'title', 'label']) {
      if (typeof value[key] === 'string' && value[key].trim()) result[key] = value[key].trim().slice(0, 2048)
    }
    return Object.keys(result).length ? result : null
  } catch {
    return null
  }
}

function safeRelativePath(value, workspace = '') {
  if (typeof value !== 'string' || !value.trim()) return ''
  let path = value.trim().replaceAll('\\', '/')
  const root = workspace.replaceAll('\\', '/').replace(/\/+$/u, '')
  if (root && path.startsWith(`${root}/`)) path = path.slice(root.length + 1)
  else if (path.startsWith('/') || /^[a-z]:/iu.test(path) || /^[a-z][a-z0-9+.-]*:/iu.test(path)) return ''
  if (/[\u0000-\u001f\u007f]/u.test(path)) return ''
  const parts = path.split('/').filter((part) => part && part !== '.')
  if (!parts.length || parts.some((part) => part === '..')) return ''
  return parts.join('/').slice(0, 2048)
}

function pathFromSource(source, workspace) {
  if (!source) return ''
  const direct = safeRelativePath(source.path, workspace)
  if (direct) return direct
  const url = typeof source.url === 'string' ? source.url.replace(/[?#][\s\S]*$/u, '') : ''
  if (!url) return ''
  if (/^file:\/\//iu.test(url)) return safeRelativePath(url.replace(/^file:\/\//iu, ''), workspace)
  return safeRelativePath(url, workspace)
}

function screenPath(screen, workspace) {
  return safeRelativePath(screen?.path, workspace) || safeRelativePath(screen?.sourcePath, workspace) || safeRelativePath(screen?.filePath, workspace)
}

function deviceScreen(context, device, screens = contextScreens(context)) {
  const source = currentSource(context)
  const workspace = scopeValue(context.workspace, 4096)
  const sourcePath = pathFromSource(source, workspace)
  const sourceId = source?.id || source?.screenId
  let currentId = sourceId
  if (!currentId && sourcePath) {
    const matches = screens.filter((screen) => screenPath(screen, workspace) === sourcePath)
    if (matches.length === 1) currentId = matches[0].id
  }
  currentId ||= context.selectedScreenId || context.focusedId
  const viewport = device.source === 'preset' || device.source === 'custom'
  const id = viewport ? currentId || (screens.length === 1 ? screens[0]?.id : '') : device.id
  const screen = screens.find((item) => item?.id === id)
  if (screens.length && !screen) return null
  const path = screenPath(screen, workspace)
  const sourceMatches = (!currentId || currentId === id) && (sourceId || !path || !sourcePath || path === sourcePath)
    && (!!currentId || screens.length <= 1)
  if (!sourceMatches && (viewport || !screen)) return null
  return { id, screen, source, sourceMatches, path: path || (sourceMatches ? sourcePath : '') }
}

function screenPreview(context, target) {
  if (!target) return ''
  const html = safeScreenHtml(target.screen)
  if (html || !target.sourceMatches) return html
  try {
    const value = typeof context.getCurrentPreviewHtml === 'function' ? context.getCurrentPreviewHtml() : null
    if (isSafePreviewSrcdoc(value)) return value
  } catch {}
  return ''
}

function scopeValue(value, maxLength) {
  if (typeof value !== 'string') return ''
  const normalized = value.trim()
  return normalized && normalized.length <= maxLength && !/[\u0000-\u001f\u007f]/u.test(normalized) ? normalized : ''
}

function scopeFrom(context) {
  return {
    workspace: scopeValue(context?.workspace, 4096),
    contextKey: scopeValue(context?.contextKey, 4096),
    sessionId: scopeValue(context?.sessionId, 256),
  }
}

function sameScope(left, right) {
  return !!left && !!right && left.workspace === right.workspace
    && left.contextKey === right.contextKey && left.sessionId === right.sessionId
}

function sameRecord(left, right) {
  if (!left || !right) return left === right
  const keys = new Set([...Object.keys(left), ...Object.keys(right)])
  for (const key of keys) if (left[key] !== right[key]) return false
  return true
}

async function exportedScreens(context) {
  if (typeof context?.getExportScreens !== 'function') return []
  try {
    const value = await context.getExportScreens.call(context)
    return Array.isArray(value) ? value.filter(isRecord) : []
  } catch {
    return []
  }
}

async function safeDeviceScreen(context, device) {
  const target = deviceScreen(context, device, contextScreens(context, await exportedScreens(context)))
  const html = screenPreview(context, target)
  if (!html) return null
  const { id, screen, source, path, sourceMatches } = target
  const title = sourceMatches ? source?.title || source?.label : ''
  return {
    id: id || device.id,
    title: typeof screen?.title === 'string' && screen.title.trim() ? screen.title.trim().slice(0, 240) : title || device.name,
    path,
    html,
    source,
  }
}

function adaptTaskMessage(device, target, actionContext, scope) {
  const currentPath = pathFromSource(target.source, scope.workspace)
  const selected = actionContext?.selectedElement
  const selectedForDevice = selected?.device?.id === device.id && selected?.element ? selected.element : null
  const details = {
    device: { id: device.id, name: device.name, width: device.width, height: device.height },
    screen: { id: target.id, title: target.title, path: target.path || '(安全预览快照未提供路径)' },
    currentSource: target.source ? {
      kind: target.source.kind || '',
      id: target.source.id || target.source.screenId || '',
      path: currentPath,
      title: target.source.title || target.source.label || '',
    } : null,
    selectedElement: selectedForDevice,
  }
  return [
    '用户已确认将以下设备视口适配任务提交到当前 AI 会话。',
    '请基于所列的目标设计屏和安全预览快照提出适配方案。只能针对该 screen id/path 操作，不要串用同目录的其他屏；不要声称已生成或核验运行时截图。',
    '请按正常审批流程处理；如需修改文件或执行操作，仍须先取得用户审批。当前仅将请求排入会话，不代表已经批准或完成。',
    `已核验 workspace：${scope.workspace}`,
    `设备与屏幕信息：${JSON.stringify(details)}`,
  ].join('\n')
}

function createCheckDeviceCallback(context, isDisposed) {
  if (typeof context?.navigate !== 'function') return null
  return async () => {
    if (isDisposed()) throw new Error('设备面板已关闭，无法打开质量检查。')
    const opened = await context.navigate('quality')
    if (isDisposed()) throw new Error('设备面板已关闭，质量检查未打开。')
    if (opened === false) throw new Error('无法打开质量检查面板。')
    return { status: 'opened', message: '已打开质量检查；结果由质量检查面板对安全预览进行静态分析，不生成运行时截图。' }
  }
}

function createAdaptDeviceCallback(context, isDisposed, view) {
  const scope = scopeFrom(context)
  const bridge = context?.aicode
  const chat = bridge?.chat
  if (!scope.workspace || !scope.contextKey || !scope.sessionId || typeof bridge?.context !== 'function'
    || !isRecord(chat) || typeof chat.sendMessage !== 'function') return null
  const confirmSend = typeof context?.confirm === 'function'
    ? context.confirm.bind(context)
    : typeof view?.confirm === 'function' ? view.confirm.bind(view) : null
  if (!confirmSend) return null

  const verifyCurrent = async (device, expectedTarget, expectedSource) => {
    if (isDisposed()) throw new Error('设备面板已关闭，适配请求未发送。')
    let current
    try {
      current = await bridge.context.call(bridge)
    } catch {
      throw new Error('无法重新确认当前工作区和会话，适配请求未发送。')
    }
    if (isDisposed()) throw new Error('设备面板已关闭，适配请求未发送。')
    if (!isRecord(current) || current.visible === false || !sameScope(scope, scopeFrom(current))) {
      throw new Error('当前可见工作区、contextKey 或 sessionId 已变化，适配请求未发送。')
    }
    const latestSource = currentSource(context)
    if (!sameRecord(expectedSource, latestSource)) throw new Error('当前页面源已变化，适配请求未发送。')
    const latestTarget = await safeDeviceScreen(context, device)
    if (!latestTarget || latestTarget.id !== expectedTarget.id || latestTarget.path !== expectedTarget.path
      || latestTarget.title !== expectedTarget.title || latestTarget.html !== expectedTarget.html) {
      throw new Error('目标安全预览或屏幕路径已变化，适配请求未发送。')
    }
    return latestTarget
  }

  return async (device, actionContext = {}) => {
    if (isDisposed()) throw new Error('设备面板已关闭，适配请求未发送。')
    if (!device || typeof device.id !== 'string') throw new Error('设备信息无效，适配请求未发送。')
    const target = await safeDeviceScreen(context, device)
    if (!target) throw new Error('当前设备没有对应的安全预览，无法提交适配请求。')
    const source = currentSource(context)
    if (!source) throw new Error('无法确认当前页面源，适配请求未发送。')
    const prompt = `将把以下适配请求提交给 AI，会按正常审批流程处理；本次只会排队请求，不代表适配已完成。\n设备：${device.name}（${device.width} × ${device.height}）\n目标屏：${target.title}${target.path ? ` · ${target.path}` : ''}\n\n是否继续提交？`
    let approved = false
    try { approved = confirmSend(prompt) === true } catch {}
    if (!approved) return { status: 'cancelled', accepted: false }
    const verifiedTarget = await verifyCurrent(device, target, source)
    if (isDisposed()) throw new Error('设备面板已关闭，适配请求未发送。')
    const message = adaptTaskMessage(device, verifiedTarget, actionContext, scope)
    const response = await chat.sendMessage.call(chat, scope.sessionId, message)
    if (isDisposed()) throw new Error('设备面板已关闭，无法确认适配请求状态。')
    await verifyCurrent(device, verifiedTarget, source)
    if (!isRecord(response) || response.accepted !== true
      || (Object.hasOwn(response, 'sessionId') && response.sessionId !== scope.sessionId)) {
      throw new Error('当前 AI 会话未接受该适配请求，或回执会话不匹配。')
    }
    return { status: 'queued', service: 'ai-session', accepted: true, sessionId: scope.sessionId }
  }
}

function devicesFromScreens(module, context) {
  if (typeof module?.normalizeDevices !== 'function' || !Array.isArray(module?.DEFAULT_DEVICES)) return undefined
  const screens = contextScreens(context)
  if (!screens.length) return module.normalizeDevices(Array.isArray(context?.devices) ? context.devices : module.DEFAULT_DEVICES)
  const screenDevices = screens.flatMap((screen, index) => {
    const width = Number(screen?.width)
    const height = Number(screen?.height)
    if (!Number.isInteger(width) || !Number.isInteger(height)) return []
    const suppliedKind = typeof screen?.device === 'string' ? screen.device.toLowerCase() : ''
    const kind = suppliedKind === 'phone' || suppliedKind === 'tablet' || suppliedKind === 'desktop'
      ? suppliedKind
      : width <= 480 ? 'phone' : width <= 1024 ? 'tablet' : 'desktop'
    return [{
      id: typeof screen?.id === 'string' && screen.id.trim() ? screen.id.trim() : `screen-${index + 1}`,
      name: typeof screen?.title === 'string' && screen.title.trim() ? screen.title.trim() : `画面 ${index + 1}`,
      width,
      height,
      kind,
      source: 'external',
    }]
  })
  return module.normalizeDevices([...screenDevices, ...module.DEFAULT_DEVICES])
}

function setText(node, text) {
  node.textContent = String(text || '')
}

function isSafePreviewFrame(node) {
  if (!node || node.nodeType !== 1 || String(node.tagName || '').toLowerCase() !== 'iframe') return false
  if (node.hasAttribute?.('src') === true) return false
  const srcdoc = typeof node.getAttribute === 'function' ? node.getAttribute('srcdoc') : node.srcdoc
  return isSafePreviewSrcdoc(srcdoc)
}

function safeSelectedElement(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const result = Object.create(null)
  for (const key of ['tag', 'selector', 'text', 'id', 'role', 'ariaLabel']) {
    const candidate = value[key]
    if (typeof candidate === 'string' && candidate.trim()) result[key] = candidate.trim().slice(0, key === 'selector' || key === 'text' ? 2048 : 256)
  }
  if (Array.isArray(value.classes)) {
    result.classes = value.classes.filter((item) => typeof item === 'string').slice(0, 12).map((item) => item.slice(0, 96))
  }
  return Object.keys(result).length ? result : null
}

function cleanupFrameRecord(record, view) {
  if (record.timer !== null) view?.clearTimeout?.(record.timer)
  if (record.fitTimer !== null) view?.clearTimeout?.(record.fitTimer)
  if (record.fitFrame !== null) view?.cancelAnimationFrame?.(record.fitFrame)
  record.timer = null
  record.fitTimer = null
  record.fitFrame = null
  if (record.messageHandler) view?.removeEventListener?.('message', record.messageHandler)
  if (record.policyHandler) view?.removeEventListener?.('securitypolicyviolation', record.policyHandler)
  if (record.resizeHandler) view?.removeEventListener?.('resize', record.resizeHandler)
  record.resizeObserver?.disconnect?.()
  record.messageHandler = null
  record.policyHandler = null
  record.resizeHandler = null
  record.resizeObserver = null
}

function installSafePreview(context, device, document, view, timers, { pickButton, onSelectElement } = {}, suppliedFrame = null, suppliedSrcdoc = '') {
  const panel = document.createElement('div')
  panel.className = 'device-ui__safe-preview'
  panel.setAttribute('data-status', 'loading')
  let frame = suppliedFrame || document.createElement('iframe')
  let staticImage = null
  let staticRequest = null
  let attemptCount = 0
  let picking = false
  let interactive = false
  const configureFrame = (target) => {
    target.className = 'device-ui__safe-preview-frame'
    target.setAttribute('sandbox', 'allow-scripts')
    target.removeAttribute('src')
    target.setAttribute('referrerpolicy', 'no-referrer')
    target.setAttribute('allow', '')
    target.title = `${device.name}安全预览，${device.width} × ${device.height}`
    target.style.width = `${device.width}px`
    target.style.height = `${device.height}px`
    target.style.maxWidth = 'none'
    target.style.maxHeight = 'none'
    target.style.position = 'absolute'
    target.style.left = '50%'
    target.style.top = '50%'
    target.style.transformOrigin = 'center center'
  }
  configureFrame(frame)
  const status = document.createElement('div')
  status.className = 'device-ui__safe-preview-status'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  const statusTitle = document.createElement('strong')
  const statusCopy = document.createElement('span')
  const actions = document.createElement('div')
  actions.className = 'device-ui__safe-preview-actions'
  const retry = document.createElement('button')
  retry.type = 'button'
  retry.className = 'device-ui__button device-ui__button--small'
  retry.textContent = '重新加载预览'
  const openProject = document.createElement('button')
  openProject.type = 'button'
  openProject.className = 'device-ui__button device-ui__button--small device-ui__button--primary'
  openProject.textContent = '打开项目'
  actions.append(retry, openProject)
  status.append(statusTitle, statusCopy, actions)
  panel.append(frame, status)
  const record = { timer: null, fitTimer: null, fitFrame: null, messageHandler: null, policyHandler: null, resizeHandler: null, resizeObserver: null, ready: false, disposed: false }
  const fitFrame = () => {
    if (record.disposed) return
    const width = Number(panel.clientWidth) || 0
    const height = Number(panel.clientHeight) || 0
    if (!width || !height) return
    const scale = Math.max(0.01, Math.min(width / device.width, height / device.height))
    frame.style.transform = `translate(-50%, -50%) scale(${scale})`
  }
  const ResizeObserverCtor = view?.ResizeObserver || globalThis.ResizeObserver
  if (typeof ResizeObserverCtor === 'function') {
    record.resizeObserver = new ResizeObserverCtor(fitFrame)
    record.resizeObserver.observe(panel)
  } else {
    record.resizeHandler = fitFrame
    view?.addEventListener?.('resize', fitFrame)
    if (typeof view?.requestAnimationFrame === 'function') record.fitFrame = view.requestAnimationFrame(fitFrame)
    else if (typeof view?.setTimeout === 'function') record.fitTimer = view.setTimeout(fitFrame, 0)
  }
  fitFrame()
  const timeoutMs = Math.max(250, Math.min(15000, Number(timers?.timeoutMs) || 5000))

  function togglePicking() {
    if (!record.ready || record.disposed || !interactive || !frame.contentWindow) return
    picking = !picking
    pickButton.textContent = picking ? '取消点选' : '点选改字'
    pickButton.setAttribute('aria-pressed', String(picking))
    frame.contentWindow.postMessage({ channel: PREVIEW_CHANNEL, version: PREVIEW_PROTOCOL_VERSION, type: picking ? 'picker:start' : 'picker:stop' }, '*')
  }

  function showState(kind, title, detail, showActions = true) {
    panel.dataset.status = kind
    if (pickButton) pickButton.hidden = !interactive || kind !== 'ready'
    status.hidden = kind === 'ready'
    setText(statusTitle, title)
    setText(statusCopy, detail)
    actions.hidden = !showActions
    const snapshot = kind === 'static'
    const hint = panel.closest?.('.device-ui__card')?.querySelector('[data-role="element-context"]')
    if (hint && hint.dataset.selected !== 'true') hint.hidden = kind !== 'ready'
    panel.style.cssText = snapshot ? 'display:grid;grid-template:minmax(0,1fr) auto / minmax(0,1fr)' : ''
    status.style.cssText = snapshot ? 'position:static;display:flex;align-items:center;justify-content:center;flex-wrap:wrap;width:100%;padding:3px 4px;gap:5px' : ''
    statusTitle.style.fontSize = snapshot ? '11px' : ''
    statusCopy.hidden = snapshot
    openProject.hidden = snapshot
    openProject.style.display = snapshot ? 'none' : ''
    retry.textContent = snapshot ? '重试嵌入' : '重新加载预览'
  }

  function releaseFrame(target) {
    target.remove()
    try { target.srcdoc = '' } catch { target.removeAttribute('srcdoc') }
  }

  function stopAttempt() {
    staticRequest?.abort()
    staticRequest = null
    if (staticImage) {
      staticImage.removeAttribute('src')
      staticImage.remove()
      staticImage = null
    }
    if (record.timer !== null) view?.clearTimeout?.(record.timer)
    record.timer = null
    if (record.messageHandler) view?.removeEventListener?.('message', record.messageHandler)
    if (record.policyHandler) view?.removeEventListener?.('securitypolicyviolation', record.policyHandler)
    record.messageHandler = null
    record.policyHandler = null
  }

  async function tryStaticPreview(srcdoc, title, detail) {
    if (record.disposed || record.ready || staticRequest) return
    stopAttempt()
    releaseFrame(frame)
    if (!view?.AbortController) {
      showState('error', title, detail)
      return
    }
    const request = new view.AbortController()
    staticRequest = request
    showState('loading', '正在生成静态预览', '嵌入预览不可用，正在生成只读图片。', false)
    try {
      const image = await createStaticPreview(document, srcdoc, { width: device.width, height: device.height, signal: request.signal })
      if (record.disposed || request.signal.aborted) {
        image.removeAttribute('src')
        return
      }
      staticImage = image
      image.className = 'device-ui__safe-preview-image'
      image.alt = `${device.name}静态预览，${device.width} × ${device.height}，不可交互`
      image.style.cssText = 'display:block;width:100%;height:100%;min-width:0;min-height:0;object-fit:contain;pointer-events:none'
      panel.insertBefore(image, status)
      showState('static', '静态预览 · 仅查看', '')
    } catch {
      if (!record.disposed && !request.signal.aborted) showState('error', title, `${detail} 静态图也无法显示，可重新加载或打开项目。`)
    } finally {
      if (staticRequest === request) staticRequest = null
    }
  }

  function openProjectPage() {
    if (typeof context?.navigate !== 'function') {
      showState('error', '无法打开项目', '宿主尚未提供项目导航能力。')
      return
    }
    Promise.resolve()
      .then(() => context.navigate('project'))
      .catch((error) => {
        if (!record.disposed) showState('error', '无法打开项目', error instanceof Error ? error.message : '项目导航失败。')
      })
  }

  function startAttempt() {
    if (record.disposed) return
    stopAttempt()
    record.ready = false
    if (attemptCount > 0) {
      const previous = frame
      frame = document.createElement('iframe')
      configureFrame(frame)
      panel.insertBefore(frame, status)
      releaseFrame(previous)
    }
    attemptCount += 1
    const target = deviceScreen(context, device)
    const screenId = target?.id
    interactive = !!screenId && typeof context.onDevicePreviewMessage === 'function'
    const srcdoc = target && (suppliedSrcdoc || screenPreview(context, target))
    if (!srcdoc) {
      if (suppliedFrame) releaseFrame(frame)
      showState('empty', '当前没有可用的安全预览', '需要先在项目中加载 HTML。这里不会执行未经安全封装的 HTML。')
      return
    }
    if (!view || typeof view.addEventListener !== 'function' || typeof view.setTimeout !== 'function') {
      void tryStaticPreview(srcdoc, '无法确认沙盒预览状态', '当前容器没有提供 iframe 消息监听能力。')
      return
    }
    showState('loading', '正在等待安全沙盒确认', '收到对应沙盒的 ready 消息前，不会声称网页已渲染。', false)
    record.messageHandler = (event) => {
      if (record.disposed || !frame.contentWindow || event.source !== frame.contentWindow || event.origin !== 'null') return
      const data = event.data
      if (!data || typeof data !== 'object' || Array.isArray(data)
        || data.channel !== PREVIEW_CHANNEL || data.version !== PREVIEW_PROTOCOL_VERSION) return
      if (data.type === 'preview:navigate') {
        if (record.ready && interactive && !picking && !context.onDevicePreviewMessage(screenId, data)) {
          context.toast?.('请在项目中一起打开链接指向的页面。')
        }
        return
      }
      if (data.type === 'element:select') {
        if (!record.ready) return
        const selected = safeSelectedElement(data.payload?.element)
        if (!selected) return
        if (interactive) {
          if (picking && context.onDevicePreviewMessage(screenId, data, context.signal)) togglePicking()
        } else if (typeof onSelectElement === 'function') onSelectElement(selected)
        return
      }
      if (data.type !== 'preview:ready') return
      const viewport = data.payload?.viewport
      if (!viewport || !Number.isFinite(viewport.width) || !Number.isFinite(viewport.height)
        || viewport.width < 1 || viewport.height < 1) return
      record.ready = true
      if (record.timer !== null) view.clearTimeout(record.timer)
      record.timer = null
      if (record.policyHandler) view.removeEventListener('securitypolicyviolation', record.policyHandler)
      record.policyHandler = null
      showState('ready', '已确认沙盒渲染', `隔离预览已报告 ${Math.round(viewport.width)} × ${Math.round(viewport.height)} 视口。`, false)
    }
    record.policyHandler = (event) => {
      const directive = String(event?.effectiveDirective || event?.violatedDirective || '').toLowerCase()
      if (!/(?:^|-)frame-src$|(?:^|-)child-src$|^default-src$/.test(directive)) return
      if (event.disposition === 'report' || (event.target && event.target !== frame && event.target !== document && event.target !== view)) return
      if (event.target !== frame && event.blockedURI && event.blockedURI !== 'about:srcdoc') return
      void tryStaticPreview(srcdoc, 'AiCode CSP 阻止了预览', '当前容器不允许嵌入该沙盒网页。')
    }
    view.addEventListener('message', record.messageHandler)
    view.addEventListener('securitypolicyviolation', record.policyHandler)
    record.timer = view.setTimeout(() => {
      void tryStaticPreview(srcdoc, '未能确认沙盒预览', '容器可能限制了 iframe 或其 CSP；网页渲染未确认。')
    }, timeoutMs)
    try {
      frame.srcdoc = srcdoc
    } catch {
      void tryStaticPreview(srcdoc, '安全预览加载失败', '容器拒绝设置沙盒 srcdoc；网页渲染未确认。')
    }
  }

  if (typeof context.onDevicePreviewMessage === 'function') pickButton?.addEventListener('click', togglePicking)
  retry.addEventListener('click', startAttempt)
  openProject.addEventListener('click', openProjectPage)
  startAttempt()
  return {
    node: panel,
    dispose() {
      if (record.disposed) return
      record.disposed = true
      pickButton?.removeEventListener?.('click', togglePicking)
      stopAttempt()
      cleanupFrameRecord(record, view)
      releaseFrame(frame)
      panel.remove()
    },
  }
}

function initialDeviceSnapshot(context) {
  const result = isRecord(context?.state) ? { ...context.state } : {}
  try {
    if (typeof context?.getState === 'function') Object.assign(result, context.getState())
  } catch {}
  try {
    if (typeof context?.designStore?.getState === 'function') Object.assign(result, context.designStore.getState())
  } catch {}
  return result
}

function cleanupOf(value) {
  if (typeof value === 'function') return value
  if (value && typeof value.dispose === 'function') return () => value.dispose()
  if (value && typeof value.unmount === 'function') return () => value.unmount()
  return () => {}
}

const CALLBACK_GROUPS = Object.freeze({
  check: ['onCheckMobileDevice', 'onCheckDevice', 'onDeviceCheck', 'checkDevice'],
  adapt: ['onAdaptMobileDevice', 'onAdaptDevice', 'onDeviceAdapt', 'adaptDevice'],
  selectElement: ['onSelectElement', 'onElementSelected', 'selectElement'],
  devicesChange: ['onDevicesChange', 'onDeviceSelectionChange', 'devicesChange'],
  retry: ['onRetry', 'retry'],
})

function featureCallbacks(context) {
  const supplied = isRecord(context?.callbacks) ? context.callbacks : null
  const callbacks = supplied ? { ...supplied } : {}
  for (const names of Object.values(CALLBACK_GROUPS)) {
    const suppliedName = names.find((name) => typeof supplied?.[name] === 'function')
    if (suppliedName) {
      callbacks[suppliedName] = supplied[suppliedName].bind(supplied)
      continue
    }
    for (const name of names) {
      if (typeof context?.[name] === 'function') {
        callbacks[name] = context[name].bind(context)
        break
      }
      const bucket = [context?.actions, context?.handlers].find((item) => isRecord(item) && typeof item[name] === 'function')
      if (bucket) {
        callbacks[name] = bucket[name].bind(bucket)
        break
      }
    }
  }
  return callbacks
}

export function createDevicePanelLoader({
  loadModule = () => import('../features/device-ui/index.mjs'),
  previewReadyTimeoutMs = 5000,
} = {}) {
  return async () => {
    const module = await loadModule()
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('The device panel requires a device-ui mount export.')
    return {
      mount(root, context = {}) {
        if (!root || typeof root.appendChild !== 'function') throw new TypeError('The device panel requires a DOM root.')
        const document = root.ownerDocument || globalThis.document
        if (!document) throw new TypeError('A DOM document is required to mount the device panel.')
        const view = document.defaultView
        const records = new Set()
        const subscriptions = new Set()
        const stopSubscriptions = () => {
          for (const stop of [...subscriptions]) stop()
        }
        const MutationObserverCtor = view?.MutationObserver || globalThis.MutationObserver
        const observer = typeof MutationObserverCtor === 'function' ? new MutationObserverCtor(() => {
          for (const record of [...records]) {
            if (record.node?.isConnected === false) {
              record.dispose()
              records.delete(record)
            }
          }
        }) : null
        if (observer) observer.observe(document, { childList: true, subtree: true })
        let disposed = false
        let featureCleanup = () => {}
        const liveContext = { ...context }
        let snapshot = initialDeviceSnapshot(context)
        let devices = devicesFromScreens(module, { ...liveContext, ...snapshot, screens: Array.isArray(snapshot.screens) ? snapshot.screens : liveContext.screens })
          || (Array.isArray(liveContext.devices) && typeof module.normalizeDevices === 'function'
            ? module.normalizeDevices(liveContext.devices)
            : Array.isArray(module.DEFAULT_DEVICES) ? module.DEFAULT_DEVICES : [])
        let selectedDeviceIds = Array.isArray(snapshot.selectedDeviceIds)
          ? snapshot.selectedDeviceIds.filter((id) => typeof id === 'string' && devices.some((device) => device.id === id))
          : devices.map((device) => device.id)
        if (!selectedDeviceIds.length && devices.length && !Array.isArray(snapshot.selectedDeviceIds)) selectedDeviceIds = devices.map((device) => device.id)
        liveContext.screens = [snapshot.screens, liveContext.screens, snapshot.initialScreens, liveContext.initialScreens].find(Array.isArray) || []
        liveContext.initialScreens = Array.isArray(snapshot.initialScreens) ? snapshot.initialScreens : liveContext.screens
        if (typeof snapshot.selectedScreenId === 'string' || snapshot.selectedScreenId === null) liveContext.selectedScreenId = snapshot.selectedScreenId
        if (isRecord(snapshot.currentPreviewSource)) liveContext.currentPreviewSource = snapshot.currentPreviewSource
        liveContext.focusedId = typeof snapshot.focusedId === 'string' ? snapshot.focusedId : liveContext.focusedId || null
        let panelContext

        const featureSnapshot = () => ({
          ...snapshot,
          screens: liveContext.screens,
          initialScreens: liveContext.initialScreens,
          devices,
          selectedDeviceIds,
          focusedDeviceId: liveContext.focusedId || '',
        })

        function applySnapshot(next) {
          if (!isRecord(next) || disposed) return
          const previousDeviceIds = new Set(devices.map((device) => device.id))
          snapshot = { ...snapshot, ...next }
          const nextScreens = Array.isArray(next.screens) ? next.screens : Array.isArray(next.initialScreens) ? next.initialScreens : null
          if (nextScreens) {
            liveContext.screens = nextScreens
            liveContext.initialScreens = nextScreens
            const updatedDevices = devicesFromScreens(module, { ...liveContext, ...snapshot, screens: nextScreens }) || devices
            const selected = new Set(selectedDeviceIds.filter((id) => updatedDevices.some((device) => device.id === id)))
            for (const device of updatedDevices) if (!previousDeviceIds.has(device.id)) selected.add(device.id)
            devices = updatedDevices
            selectedDeviceIds = Array.from(selected)
          }
          if (typeof next.focusedId === 'string' || next.focusedId === null) liveContext.focusedId = next.focusedId
          if (typeof next.selectedScreenId === 'string' || next.selectedScreenId === null) liveContext.selectedScreenId = next.selectedScreenId
          if (Array.isArray(next.selectedDeviceIds)) {
            selectedDeviceIds = next.selectedDeviceIds.filter((id) => typeof id === 'string' && devices.some((device) => device.id === id))
          }
          if (typeof next.getCurrentPreviewHtml === 'function') liveContext.getCurrentPreviewHtml = next.getCurrentPreviewHtml
          if (typeof next.getCurrentPreviewSource === 'function') liveContext.getCurrentPreviewSource = next.getCurrentPreviewSource
          if (typeof next.getExportScreens === 'function') liveContext.getExportScreens = next.getExportScreens
          if (isRecord(next.currentPreviewSource) || next.currentPreviewSource === null) liveContext.currentPreviewSource = next.currentPreviewSource
          if (typeof next.renderPreview === 'function') liveContext.renderPreview = next.renderPreview
          if (typeof next.navigate === 'function') liveContext.navigate = next.navigate
          if (panelContext) {
            panelContext.screens = liveContext.screens
            panelContext.initialScreens = liveContext.initialScreens
            panelContext.devices = devices
            panelContext.focusedId = liveContext.focusedId
          }
        }

        const sourceSubscribe = typeof context.subscribe === 'function'
          ? context.subscribe.bind(context)
          : typeof context.designStore?.subscribe === 'function' ? context.designStore.subscribe.bind(context.designStore) : null
        const subscribeLatest = sourceSubscribe ? (listener) => {
          if (typeof listener !== 'function') throw new TypeError('Device panel subscriber must be a function.')
          if (disposed) return () => {}
          let active = true
          const result = sourceSubscribe((next) => {
            if (!active || disposed) return
            applySnapshot(next)
            try { listener(featureSnapshot()) } catch {}
          })
          const stopSource = cleanupOf(result)
          const stop = () => {
            if (!active) return
            active = false
            subscriptions.delete(stop)
            stopSource()
          }
          subscriptions.add(stop)
          return stop
        } : context.subscribe

        const callbacks = featureCallbacks(liveContext)
        const checkDevice = CALLBACK_GROUPS.check.some((name) => typeof callbacks[name] === 'function')
        const adaptDevice = CALLBACK_GROUPS.adapt.some((name) => typeof callbacks[name] === 'function')
        if (!checkDevice) {
          const callback = createCheckDeviceCallback(liveContext, () => disposed)
          if (callback) callbacks.onCheckDevice = callback
        }
        if (!adaptDevice) {
          const callback = createAdaptDeviceCallback(liveContext, () => disposed, view)
          if (callback) callbacks.onAdaptDevice = callback
        }

        panelContext = {
          ...liveContext,
          callbacks,
          getState: featureSnapshot,
          getDeviceScreenId: (device) => deviceScreen(liveContext, device)?.id || '',
          screens: liveContext.screens,
          initialScreens: liveContext.initialScreens,
          focusedId: liveContext.focusedId,
          devices,
          ...(subscribeLatest ? { subscribe: subscribeLatest } : {}),
          renderPreview(device, previewContext = {}) {
            const container = previewContext?.container
            const initialChildren = new Set(container?.childNodes ? [...container.childNodes] : [])
            const finish = (explicit) => {
              if (disposed) {
                if (String(explicit?.tagName || '').toLowerCase() === 'iframe') {
                  explicit.removeAttribute?.('src')
                  explicit.srcdoc = ''
                }
                explicit?.remove?.()
                for (const node of [...(container?.childNodes || [])]) {
                  if (!initialChildren.has(node)) {
                    if (String(node?.tagName || '').toLowerCase() === 'iframe') {
                      node.removeAttribute?.('src')
                      node.srcdoc = ''
                    }
                    node.remove?.()
                  }
                }
                return document.createElement('div')
              }
              let frame = isSafePreviewFrame(explicit) ? explicit : null
              if (!frame && container?.childNodes) {
                const appended = [...container.childNodes].filter((node) => !initialChildren.has(node))
                if (appended.length === 1 && isSafePreviewFrame(appended[0])) frame = appended[0]
                for (const node of appended) node.remove?.()
              }
              const srcdoc = frame ? frame.getAttribute('srcdoc') || frame.srcdoc : ''
              const result = installSafePreview(liveContext, device, document, view, { timeoutMs: previewReadyTimeoutMs }, previewContext, frame, srcdoc)
              records.add(result)
              return result.node
            }
            const originalRenderPreview = liveContext.renderPreview
            if (typeof originalRenderPreview !== 'function') return finish(null)
            try {
              const explicit = originalRenderPreview.call(liveContext, device, previewContext)
              if (explicit && typeof explicit.then === 'function') return Promise.resolve(explicit).then(finish, () => finish(null))
              return finish(explicit)
            } catch {
              return finish(null)
            }
          },
        }
        try {
          featureCleanup = cleanupOf(mountFeature(root, panelContext))
        } catch (error) {
          disposed = true
          stopSubscriptions()
          observer?.disconnect()
          for (const record of records) record.dispose()
          records.clear()
          throw error
        }
        return () => {
          if (disposed) return
          disposed = true
          try { featureCleanup() } finally {
            stopSubscriptions()
            observer?.disconnect()
            for (const record of records) record.dispose()
            records.clear()
          }
        }
      },
    }
  }
}

export default createDevicePanelLoader
