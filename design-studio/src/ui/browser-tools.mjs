import { checkStaticQuality } from '../quality/index.mjs'
import { DEFAULT_PICKER_BRIDGE, hasUnsafePreviewMarkup, PREVIEW_CSP, PREVIEW_PROTOCOL_VERSION } from '../preview-runtime/index.mjs'
import { bytesFromPngDataUrl, compareDecodedFrames, createDifferenceDataUrl, decodeImageBytes, formatImageCompareResult } from '../features/handoff-ui/image-diff.mjs'
import { extractPageDesign } from './design-system-panel-loader.mjs'
import { previewOptions, withPreviewState } from './mock-preview.mjs'
import { startLayoutCheck } from './quality-measure.mjs'
import { createStaticPreview } from './static-preview.mjs'
import { offerHandoff } from './browser-handoff.mjs'
import { importFrame } from './browser-import-frame.mjs'

const FIELDS = {
  preview_page: ['target', 'kind', 'size', 'devices', 'screens'],
  check_design: ['screens', 'sizes', 'dark', 'click', 'images'],
  look_design: ['screens', 'size', 'at', 'selector', 'dark', 'click'],
  extract_design_system: ['sources', 'name', 'default'],
  handoff_design: ['framework', 'dest', 'batch', 'screens'],
  compare_design: ['url', 'screen', 'state', 'size', 'at', 'dark', 'whole'],
  save_frame: ['dir'],
}
const KINDS = ['web', 'app', 'miniprogram', 'tablet', 'desktop', 'embedded', 'poster', 'slides', 'email', 'resume', 'document', 'bigscreen', 'diagram', 'plugin', 'framed']
const FRAMEWORKS = ['same', 'react', 'vue', 'next', 'html', 'uniapp', 'weapp', 'flutter', 'lvgl', 'qml']
const MAX_SOURCE_BYTES = 2 * 1024 * 1024
const MAX_BASE64 = 1_500_000
const MAX_IMAGES = 3
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u
const STATE = /^[A-Za-z0-9_-]{1,32}$/u
const POLICY = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`
const BRIDGE_START = '<script data-aicode-preview-bridge>window.__AICODE_PREVIEW_CONFIG__='
const BRIDGE_END = `;${DEFAULT_PICKER_BRIDGE}</script>`
const SENSITIVE = /(?:password|secret|access[-_]?token|api[-_]?key)/i

class ToolError extends Error {}

function requireValue(condition, message) {
  if (!condition) throw new ToolError(message)
}

function clean(value, max = 4096) {
  return typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value && !CONTROL.test(value)
}

function sizeOf(value, fallback) {
  if (!value) return { width: fallback.width, height: fallback.height }
  const [width, height = fallback?.height] = value.split('x').map(Number)
  return { width, height }
}

function validSize(value, allowWidth = false) {
  if (typeof value !== 'string' || !/^\d{2,5}(?:x\d{2,5})?$/.test(value)) return false
  const { width, height } = sizeOf(value)
  const valid = number => Number.isInteger(number) && number >= 64 && number <= 8000
  return valid(width) && (valid(height) || (allowWidth && height === undefined))
}

function splitRef(value) {
  const [name, state] = value.split('?state=')
  requireValue(name && !/[:\\%?#]/.test(name) && !name.startsWith('//') && !name.split('/').some(part => part.startsWith('.'))
    && (state === undefined || STATE.test(state)) && value === (state ? `${name}?state=${state}` : name),
  '仅支持已加载的本地屏名、文件名或路由及 ?state=状态名。')
  return { name: name.replace(/^\//, ''), state }
}

function validate(tool, args) {
  requireValue(typeof tool === 'string' && Object.hasOwn(FIELDS, tool), '不支持此浏览器设计工具。')
  requireValue(args && typeof args === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(args)), '工具参数必须为普通对象。')
  const arrayLimits = { sources: 5, devices: 20, sizes: 4, screens: tool === 'handoff_design' ? 12 : tool === 'look_design' ? 4 : 60 }
  for (const field of Reflect.ownKeys(args)) {
    const descriptor = Object.getOwnPropertyDescriptor(args, field)
    requireValue(FIELDS[tool].includes(field) && descriptor?.enumerable && Object.hasOwn(descriptor, 'value'), '包含不支持的工具参数。')
    const value = descriptor.value
    if (Object.hasOwn(arrayLimits, field)) {
      requireValue(Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype && value.length <= arrayLimits[field]
        && Reflect.ownKeys(value).length === value.length + 1, `${field} 列表无效或过长。`)
      for (let i = 0; i < value.length; i++) {
        const item = Object.getOwnPropertyDescriptor(value, String(i))?.value
        requireValue(clean(item), `${field} 需要非空字符串列表。`)
        if (field === 'screens') splitRef(item)
        if (field === 'devices' || field === 'sizes') requireValue(validSize(item), '设备尺寸应为 64–8000 像素的 宽x高。')
      }
    } else if (['dark', 'default', 'whole', 'images'].includes(field)) {
      requireValue(typeof value === 'boolean', `${field} 必须为布尔值。`)
    } else if (field === 'batch') {
      requireValue(Number.isSafeInteger(value) && value >= 1 && value <= 10000, '批次必须是 1–10000 的整数。')
    } else {
      requireValue(clean(value, { selector: 1024, click: 1024, name: 200 }[field]), `${field} 必须是有效的非空字符串。`)
    }
  }
  if (tool === 'extract_design_system') requireValue(args.sources?.length, '请提供 1–5 个本地来源。')
  if (args.kind) requireValue(KINDS.includes(args.kind), '不支持此设计载体。')
  if (args.framework) requireValue(FRAMEWORKS.includes(args.framework), '不支持此交接框架。')
  if (args.screen) splitRef(args.screen)
  if (args.state) requireValue(STATE.test(args.state), '指定状态无效。')
  if (args.size) requireValue(validSize(args.size, tool !== 'preview_page'), '尺寸应为 64–8000 像素的 宽x高 或允许的单宽度。')
  requireValue(!args.click && !args.dark, '安全静态预览不执行点击，也不能模拟深色模式；请移除 click 或 dark 后再试。')
  requireValue(!args.selector && (!args.at || args.at === 'top'), '仅支持顶部静态视口，不能裁切选择器、滚动到底部或整页截图。')
}

function localPath(path, context) {
  const workspace = context?.workspace
  requireValue(clean(workspace) && workspace.startsWith('/') && !workspace.startsWith('//') && workspace !== '/', '无法确认当前工作区。')
  const root = workspace.replace(/\/+$/, '')
  requireValue(clean(path) && !/[\\%?#:]/.test(path) && !path.includes('//') && (path === root || path.startsWith(`${root}/`))
    && !path.slice(root.length).split('/').some(part => part.startsWith('.')), '只支持当前工作区内的本地绝对路径，不访问网站或开发服务器。')
  return path.replace(/\/$/, '')
}

function matchesTarget(path, target) {
  return path === target || path === `${target}/index.html` || path === `${target}/index.htm`
}

function validHtml(value) {
  if (typeof value !== 'string' || value.length > MAX_SOURCE_BYTES || new TextEncoder().encode(value).length > MAX_SOURCE_BYTES) return false
  const head = /<head\b[^>]*>/i.exec(value)
  const start = value.indexOf(BRIDGE_START)
  const end = value.indexOf(BRIDGE_END, start)
  if (!head || !value.startsWith(POLICY, head.index + head[0].length) || value.indexOf(POLICY) !== value.lastIndexOf(POLICY)
    || start < head.index + head[0].length + POLICY.length || end < 0 || end - start > 16384) return false
  let config
  try { config = JSON.parse(value.slice(start + BRIDGE_START.length, end)) } catch { return false }
  if (config?.version !== PREVIEW_PROTOCOL_VERSION || typeof config.fingerprint !== 'string' || !/^[a-f0-9]{32}$/.test(config.fingerprint)
    || !clean(config.entry) || (config.requestId !== undefined && !clean(config.requestId, 128))) return false
  const content = value.slice(0, start) + value.slice(end + BRIDGE_END.length)
  return !hasUnsafePreviewMarkup(content.replace(POLICY, ''))
}

function screensOf(api) {
  const { context } = api
  const current = context.getCurrentPreviewSource?.()
  const exported = typeof api.getScreens === 'function'
  const list = exported ? api.getScreens() : context.initialScreens
  if (!Array.isArray(list)) return []
  const screens = []
  for (const screen of list.slice(0, 256)) {
    if (!clean(screen?.id) || (screen.status && screen.status !== 'ready')) continue
    const safe = screen.preview?.kind === 'aicode-preview' && screen.preview.sanitized === true
    const html = screen.html ?? (safe ? screen.preview.srcdoc : null)
    if (!validHtml(html)) continue
    const path = screen.path || (screen.id === current?.id && current.url) || ''
    if (path) localPath(path, context)
    const { width, height, id } = screen
    const title = clean(screen.title, 240) ? screen.title : path?.split('/').pop() || id
    screens.push({ id, title, path, html, width, height, active: id === current?.id || (!!path && path === current?.url), loaded: true })
  }
  return screens
}

function applyState(screen, state) {
  if (!state) return screen
  const { states } = previewOptions(screen.html)
  requireValue(states.some(item => item.name === state), '该屏没有声明请求的状态，未切换或执行页面脚本。')
  return { ...screen, state, html: withPreviewState(screen.html, state), loaded: false, title: `${screen.title}?state=${state}` }
}

function choose(screens, refs, currentOnly = false) {
  requireValue(screens.length, '没有可用的安全 HTML 预览，请先打开本地设计。')
  if (!refs?.length) return currentOnly ? [screens.find(screen => screen.active) || screens[0]] : screens
  return refs.map(ref => {
    const { name, state } = splitRef(ref)
    const matches = screens.filter(screen => screen.id === name || screen.title === name || screen.path.endsWith(`/${name}`)
      || screen.path.replace(/\.html?$/i, '').endsWith(`/${name}`))
    requireValue(matches.length === 1, '指定屏幕不存在或与多个画面重名，请使用已打开屏幕的唯一名称或相对路径。')
    return applyState(matches[0], state)
  })
}

async function readPreview(path, screens, context) {
  const existing = screens.find(screen => matchesTarget(screen.path, path))
  if (existing) return existing
  requireValue(!/\.(?:png|jpe?g|webp|gif|svg)$/i.test(path), '只支持本地 HTML 或项目目录，不能直接读取截图文件。')
  requireValue(typeof context.aicode?.invoke === 'function', '宿主未提供本地安全预览读取能力。')
  const requestId = `design-tool-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  const result = await context.aicode.invoke('ui.studio.preview', { path, requestId, verifyPath: true })
  const { source, srcdoc } = result || {}
  requireValue(result?.ok === true && result.status === 'ready' && result.kind === 'aicode-preview' && result.sanitized === true
    && source?.kind === 'file' && matchesTarget(source.url, path) && /\.html?$/i.test(source.url) && validHtml(srcdoc),
  '未取得与目标一致的本地安全 HTML 快照，未继续处理。')
  return { title: source.url.split('/').pop(), path: source.url, html: srcdoc, loaded: false }
}

async function navigate(api, panel) {
  requireValue(typeof api.navigate === 'function' && await api.navigate(panel) === true, '工作台未确认面板导航成功，请手动打开相应面板。')
}

async function previewPage(args, api) {
  const target = localPath(args.target, api.context)
  const screens = screensOf(api)
  const existing = screens.find(screen => matchesTarget(screen.path, target))
  let screen
  if (existing && typeof api.select === 'function') {
    requireValue(await api.select(existing.id) === true, '工作台未能切换到目标预览。')
    await navigate(api, 'preview')
    screen = existing
  } else {
    const path = /\.html?$/i.test(target) ? target : (await readPreview(target, screens, api.context)).path
    requireValue(typeof api.open === 'function' && await api.open(path, []) === true, '本地安全预览打开失败。')
    screen = screensOf(api).find(item => item.path === path)
    requireValue(screen, '工作台未返回与请求路径相符的安全预览。')
  }
  const lines = [`已打开本地安全预览：${screen.path}。工作区脚本不执行。`]
  if (args.kind || args.size || args.devices?.length || args.screens?.length) {
    lines.push('使用工作台已有画幅和页面元数据，未覆盖 kind、size、devices 或模拟开发服务器路由。')
  }
  return { text: lines.join('\n'), path: screen.path }
}

function pngImage(url, { width, height }) {
  const png = bytesFromPngDataUrl(url)
  requireValue(png.width === width && png.height === height, '渲染 PNG 与请求尺寸不一致。')
  const { bytes } = png
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let hasData = false
  for (let pos = 33; pos + 12 <= bytes.length;) {
    const length = view.getUint32(pos)
    const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8))
    pos += length + 12
    if (pos > bytes.length || type === 'IHDR') break
    if (type === 'IDAT' && length > 0) hasData = true
    if (type === 'IEND') {
      if (hasData && !length && pos === bytes.length) return { ...png, base64: url.slice('data:image/png;base64,'.length) }
      break
    }
  }
  throw new ToolError('渲染 PNG 数据缺失、截断或包含多余数据。')
}

async function render(screen, size, api) {
  const { width, height } = size
  requireValue([width, height].every(n => Number.isInteger(n) && n >= 64 && n <= 4096) && width * height <= 4_194_304,
    '截图尺寸缺失或超过安全上限：边长 64–4096，总计不超过 4194304 像素。')
  const native = screen.loaded && screen.width === width && screen.height === height && typeof api.context.renderPreviewPng === 'function'
  const signal = api.signal ?? new AbortController().signal
  requireValue(!signal.aborted, '截图已取消。')
  const url = native ? await api.context.renderPreviewPng(screen.id, signal)
    : (await createStaticPreview(globalThis.document, screen.html, { width, height, signal })).src
  return pngImage(url, size)
}

function attach(pngs, { base64 }, id) {
  if (pngs.length >= MAX_IMAGES || base64.length + pngs.reduce((n, image) => n + image.base64.length, 0) > MAX_BASE64) return false
  pngs.push({ id, base64 })
  return true
}

function result(lines, pngs = []) {
  const text = lines.join('\n')
  const bounded = text.length > 24000 ? `${text.slice(0, 23950).replace(/[\ud800-\udbff]$/, '')}\n（结果过长，后文已省略。）` : text
  return pngs.length ? { text: bounded, pngs } : { text: bounded }
}

async function lookDesign(args, api) {
  const screens = choose(screensOf(api), args.screens, true)
  const lines = ['顶部静态视口 PNG，不运行工作区脚本，不代表实时页面截图。']
  const pngs = []
  for (const [index, screen] of screens.slice(0, MAX_IMAGES).entries()) {
    const size = sizeOf(args.size, screen)
    const image = await render(screen, size, api)
    const id = `look-${index + 1}`
    if (!attach(pngs, image, id)) break
    lines.push(`${id}：${screen.title} · ${size.width}×${size.height}`)
  }
  requireValue(pngs.length, 'PNG 超过附件大小上限，请缩小视口后重试。')
  if (pngs.length < screens.length) lines.push(`仅附 ${pngs.length}/${screens.length} 屏：最多 3 张，合计最多 1500000 个 Base64 字符。`)
  return result(lines, pngs)
}

function staticHtml(html) {
  return html.replace(POLICY, '')
    .replace(/<script\b[^>]*\bdata-aicode-preview-bridge\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/data:[\w.+/-]+;base64,[a-z0-9+/]+=*/gi, '#')
}

async function checkDesign(args, api) {
  const all = choose(screensOf(api), args.screens)
  const screens = all.slice(0, 60)
  const files = new Map()
  const views = []
  for (const [index, screen] of screens.entries()) {
    const path = screen.path?.slice(api.context.workspace.replace(/\/+$/, '').length + 1)
    files.set(path && !files.has(path) ? path : `snapshot-${index + 1}.html`, staticHtml(screen.html))
    const preview = { kind: 'aicode-preview', sanitized: true, srcdoc: screen.html }
    for (const size of args.sizes?.length ? args.sizes : [null]) {
      views.push({ ...screen, ...sizeOf(size, screen), preview, status: 'ready', source: screen })
    }
  }
  const report = checkStaticQuality({ files })
  const measurement = startLayoutCheck(globalThis.document, views, api.signal ?? new AbortController().signal)
  const layout = measurement.done ? await measurement.done : measurement.initial
  const { total, error, warning, info } = report.summary
  const lines = [
    `静态质量检查：${report.checkedFiles}/${all.length} 个安全快照，发现 ${total} 项（错误 ${error}，提醒 ${warning}，提示 ${info}）。`,
    '仅检查清洗后的 HTML；资源可能已重写，未核验原始工程或交互。',
    `本机布局测量：已测 ${layout.measured}/${layout.total} 个视口，发现 ${layout.issues.length} 项。${layout.status === 'complete' ? '' : '未测部分不能视为通过。'}`,
  ]
  const pngs = []
  if (args.images !== false) {
    const severe = layout.issues.filter(issue => issue.severity === 'high')
    const affected = layout.screens.filter(item => severe.some(issue => issue.id.startsWith(`layout-${item.index}-`)))
    for (const item of affected.slice(0, 2)) {
      const view = views[item.index]
      try {
        const image = await render(view.source, view, api)
        const id = `issue-${item.index + 1}`
        if (attach(pngs, image, id)) lines.push(`${id}：${item.label} 严重问题所在静态视口（非元素裁切）。`)
        else lines.push('严重问题视口图超过附件大小上限。')
      } catch { lines.push('当前环境无法生成该问题的静态视口图。') }
    }
  }
  for (const issue of layout.issues.slice(0, 40)) lines.push(`- ${issue.screen} · ${issue.title} · ${issue.selector}：${issue.evidence}`)
  for (const item of report.findings.slice(0, 40)) lines.push(`- ${item.file}${item.line ? `:${item.line}` : ''} [${item.code}] ${item.message}`)
  if (layout.issues.length > 40 || total > 40) lines.push('静态和布局问题各展示前 40 项。')
  lines.push(layout.message)
  return result(lines, pngs)
}

async function extractDesignSystem(args, api) {
  const paths = [...new Set(args.sources.map(value => localPath(value, api.context)))]
  const screens = screensOf(api)
  const lines = [`${args.name || '设计系统'} · 本地 CSS 声明只读提取（非运行时计算样式）。`, '未写入文件，未修改默认设计规范。']
  for (const path of paths) {
    const screen = await readPreview(path, screens, api.context)
    const { variables, colors: declarations } = extractPageDesign(screen.html)
    const safe = variables.filter(item => !SENSITIVE.test(item.name) && !/(?:url\s*\(|data:|https?:|[\r\n])/i.test(item.value))
    const colors = declarations.filter(item => !item.property.startsWith('--') && !SENSITIVE.test(item.property))
    lines.push(`${screen.path}：可展示变量 ${safe.length} 项，颜色声明 ${colors.length} 项。`)
    for (const item of safe.slice(0, 40)) lines.push(`- ${item.name}: ${item.value}`)
    for (const item of colors.slice(0, 24)) lines.push(`- ${item.property}: ${item.value}`)
    if (safe.length > 40 || colors.length > 24) lines.push('该来源仅列前 40 个变量及前 24 项颜色声明。')
  }
  return result(lines)
}

async function compareDesign(args, api) {
  const path = localPath(args.url, api.context)
  const screens = screensOf(api)
  const [selected] = choose(screens, args.screen ? [args.screen] : [], true)
  requireValue(!args.state || !args.screen?.includes('?state='), '请仅指定一种设计状态。')
  const reference = applyState(selected, args.state)
  const target = await readPreview(path, screens, api.context)
  const size = sizeOf(args.size, reference)
  async function pixels(screen) {
    const { bytes, mime } = await render(screen, size, api)
    return decodeImageBytes(bytes, mime, globalThis.document)
  }
  const design = await pixels(reference)
  const actual = await pixels(target)
  const comparison = compareDecodedFrames(design, actual, { pixelThreshold: 0 })
  requireValue(comparison.valid === true && comparison.result?.status === 'compared', '静态视口像素不兼容，未生成差异统计。')
  const lines = [`本机静态像素比对：${reference.title} 与 ${target.path}。仅比较顶部完整视口，不提取外壳内容槽位，不运行脚本。`, formatImageCompareResult(comparison)]
  if (reference.path === target.path) lines.push('参考和实现路径相同，不能据此认定独立实现已通过验收。')
  const pngs = []
  try {
    const difference = createDifferenceDataUrl(design, actual, comparison.result, globalThis.document)
    if (difference) attach(pngs, pngImage(difference, size), 'difference')
  } catch {}
  if (!pngs.length) lines.push('差异图不可用或超过附件上限，仅返回实际统计。')
  return result(lines, pngs)
}

async function handoffDesign(args, api) {
  const dest = args.dest ? localPath(args.dest, api.context) : '未指定'
  const screens = choose(screensOf(api), args.screens)
  const batch = args.batch ?? 1
  const start = args.screens?.length ? 0 : (batch - 1) * 12
  const selected = screens.slice(start, start + 12)
  requireValue(selected.length, '当前批次没有可交接的设计屏。')
  const lines = [`交接清单 · 第 ${batch} 批 · ${selected.length} 屏 · ${args.framework || 'same'} · 目标目录：${dest}`]
  for (const screen of selected) {
    const size = validSize(`${screen.width}x${screen.height}`) ? `${screen.width}×${screen.height}` : '尺寸未知'
    lines.push(`- ${screen.title} · ${size} · ${screen.path || '路径未知'}`)
  }
  const offered = await offerHandoff({ api, args, selected, lines, dest, render })
  if (offered) return offered
  await navigate(api, 'handoff')
  lines.push('已转到交接验收面板，请用户核对清单并手动确认。未写入交接文件、生成实现代码或发送会话任务。')
  return result(lines)
}

async function saveFrame(args, api) {
  const dir = localPath(args.dir, api.context)
  const imported = await importFrame(dir, api)
  if (imported) {
    if (imported.saved && !api.signal?.aborted) await navigate(api, 'frames').catch(() => {})
    return { text: imported.text }
  }
  await navigate(api, 'frames')
  return { text: `已转到画框面板，需用户手动确认。请求目录：${dir}。未读取或导入该目录，未保存画框、未写文件。` }
}

const handlers = {
  preview_page: previewPage,
  check_design: checkDesign,
  look_design: lookDesign,
  extract_design_system: extractDesignSystem,
  handoff_design: handoffDesign,
  compare_design: compareDesign,
  save_frame: saveFrame,
}

export async function runBrowserTool(tool, args, api) {
  try {
    validate(tool, args)
    requireValue(!api?.signal?.aborted, '工作台任务已取消。')
    requireValue(api?.context && typeof api.context === 'object', '当前工作台上下文不可用。')
    return await handlers[tool](args, api)
  } catch (error) {
    if (error instanceof ToolError) throw error
    throw new Error('本地设计工具执行失败，请检查安全预览、浏览器渲染能力和工作区连接后重试。')
  }
}
