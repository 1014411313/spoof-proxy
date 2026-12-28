import { createCanvasPanelLoader } from './canvas-panel-loader.mjs'
import { createElementEditPanelLoader } from './element-edit-panel-loader.mjs'
import { createPageSettingsPanelLoader } from './page-settings-panel-loader.mjs'
import { createProjectPanelLoader } from './project-panel-loader.mjs'
import { createDevicePanelLoader } from './device-panel-loader.mjs'
import { createQualityPanelLoader } from './quality-panel-loader.mjs'
import { createHistoryPanelLoader } from './history-panel-loader.mjs'
import { createReferencesPanelLoader } from './references-panel-loader.mjs'
import { createGalleryPanelLoader } from './gallery-panel-loader.mjs'
import { createAnnotationPanelLoader } from './annotation-panel-loader.mjs'
import { createFramesPanelLoader } from './frames-panel-loader.mjs'
import { createMockDataPanelLoader } from './mock-data-panel-loader.mjs'
import { createPrototypePanelLoader, createPrototypeLinksPanelLoader } from './prototype-panel-loader.mjs'
import { DATA_BASE_URL, PREVIEW_FILES, loadAssetPreviews } from '../assets/index.mjs'
import { createDesignSystemPanelLoader } from './design-system-panel-loader.mjs'
import { createHtmlExport, createZipExport } from '../export/html-document.mjs'
import { createPdfExport } from '../export/pdf.mjs'
import { createPptxExport } from '../export/pptx.mjs'

const PANEL_ID = /^[a-z][a-z0-9-]{0,47}$/
const ASSET_JSON_FILES = new Set([
  ...PREVIEW_FILES,
  'manifest.json',
  'icons-index.json',
  'icons-builtin.json',
  'fonts-index.json',
  'photos-index.json',
  'materials-index.json',
  'styles.json',
  'motion.json',
  'frames.json',
])
const ASSET_UI_CATEGORIES = Object.freeze({
  icon: 'icons',
  font: 'fonts',
  photo: 'photos',
  material: 'materials',
  style: 'styles',
  'embedded-style': 'styles',
  motion: 'components',
  frame: 'templates',
})

function toAssetsUiItem(record, preview) {
  const source = record?.source
  const sourceName = source && typeof source === 'object' ? source.name || source.author || source.url || '' : source
  return {
    ...record,
    category: ASSET_UI_CATEGORIES[record?.type] || record?.category || record?.type || 'other',
    description: record?.description || record?.desc || record?.desc_en || '',
    source: sourceName || '',
    sourceUrl: source && typeof source === 'object' ? source.url || '' : record?.sourceUrl || '',
    tags: Array.isArray(record?.tags) ? record.tags : Array.isArray(record?.keywords) ? record.keywords : [],
    preview: preview || record?.preview || record?.thumbnail || '',
    offline: !!preview || record?.offline === true,
  }
}

export class PanelRegistry {
  #panels = new Map()

  register(panel) {
    if (!panel || typeof panel !== 'object') throw new TypeError('Panel descriptor must be an object')
    const id = String(panel.id || '')
    if (!PANEL_ID.test(id)) throw new TypeError(`Invalid panel id: ${id || '(empty)'}`)
    if (this.#panels.has(id)) throw new Error(`Panel already registered: ${id}`)
    if (typeof panel.load !== 'function') throw new TypeError(`Panel ${id} requires a load function`)
    this.#panels.set(id, Object.freeze({
      id,
      title: String(panel.title || id),
      description: String(panel.description || ''),
      icon: String(panel.icon || '•'),
      load: panel.load,
    }))
    return this
  }

  replace(panel) {
    if (!panel || typeof panel !== 'object') throw new TypeError('Panel descriptor must be an object')
    const id = String(panel.id || '')
    if (!PANEL_ID.test(id)) throw new TypeError(`Invalid panel id: ${id || '(empty)'}`)
    if (typeof panel.load !== 'function') throw new TypeError(`Panel ${id} requires a load function`)
    this.#panels.set(id, Object.freeze({
      id,
      title: String(panel.title || id),
      description: String(panel.description || ''),
      icon: String(panel.icon || '•'),
      load: panel.load,
    }))
    return this
  }

  unregister(id) {
    return this.#panels.delete(String(id || ''))
  }

  get(id) {
    return this.#panels.get(String(id || '')) || null
  }

  has(id) {
    return this.#panels.has(String(id || ''))
  }

  list() {
    return [...this.#panels.values()]
  }
}

export function createPackagedAssetJsonLoader({ baseUrl, origin, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required for packaged asset JSON.')
  const packageBase = new URL(baseUrl)
  const allowedOrigin = origin || globalThis.location?.origin || packageBase.origin
  if (packageBase.origin !== allowedOrigin) throw new TypeError('Packaged asset data must share the application origin.')
  if (!packageBase.pathname.endsWith('/')) packageBase.pathname += '/'

  return async (input) => {
    const url = new URL(input, packageBase)
    if (url.origin !== allowedOrigin || url.origin !== packageBase.origin) throw new TypeError('External asset data requests are blocked.')
    if (!url.pathname.startsWith(packageBase.pathname) || url.search || url.hash) throw new TypeError('Asset JSON URL is outside the packaged data directory.')
    let filename
    try { filename = decodeURIComponent(url.pathname.slice(packageBase.pathname.length)) } catch { throw new TypeError('Invalid packaged asset JSON path.') }
    if (!ASSET_JSON_FILES.has(filename) || filename.includes('/') || filename.includes('\\')) throw new TypeError('Asset JSON file is not in the packaged allowlist.')
    const response = await fetchImpl(url.href, { credentials: 'same-origin' })
    if (!response?.ok) throw new Error(`Packaged asset data request failed (${response?.status ?? 'unknown'}).`)
    return response.json()
  }
}

function createAssetConversationCallbacks(context, isDisposed) {
  const chat = context?.aicode?.chat
  const sessionId = typeof context?.sessionId === 'string' && context.sessionId.trim() && context.sessionId.length <= 256
    ? context.sessionId.trim()
    : null
  if (!chat || typeof chat.sendMessage !== 'function' || !sessionId) return {}

  const sendAssetRequest = async (record, action) => {
    const raw = record?.raw && typeof record.raw === 'object' && !Array.isArray(record.raw) ? record.raw : record
    const source = raw?.source && typeof raw.source === 'object' && !Array.isArray(raw.source) ? raw.source : null
    const detail = {
      id: String(raw?.id || record?.id || '').slice(0, 200),
      title: String(raw?.title || record?.title || '').slice(0, 240),
      type: String(raw?.type || record?.category || '').slice(0, 80),
      license: String(raw?.license || 'NOT_DECLARED').slice(0, 160),
      source: source ? {
        name: String(source.name || '').slice(0, 240),
        url: String(source.url || '').slice(0, 1024),
      } : null,
      resource: {
        status: String(raw?.resource?.status || (record?.preview ? 'preview-only' : 'metadata-only')).slice(0, 80),
        path: null,
      },
    }
    const intent = action === 'template'
      ? '请依据这条素材记录，说明当前设计中可直接复用的样式/结构；若资源文件未随包提供，不要假设可读取它。'
      : '请把这条素材的中英文元数据作为当前设计的参考；它不包含可用图片附件或本地文件路径，不要声称已经导入图片。'
    const text = `${intent}\n${JSON.stringify(detail, null, 2)}`
    await verifyMessageTarget(context, sessionId)
    if (isDisposed()) throw new Error('素材页面已关闭，任务未发送。')
    const result = await chat.sendMessage(sessionId, text)
    if (result?.accepted !== true || ('sessionId' in result && result.sessionId !== sessionId)) throw new Error('当前 AiCode 会话未接受素材任务。')
  }
  const supplied = isRecord(context.callbacks) ? context.callbacks : {}
  const callbacks = {}
  if (!['onUseAsTemplate', 'onUseTemplate', 'onTemplate'].some((name) => typeof context[name] === 'function' || typeof supplied[name] === 'function')) {
    callbacks.onUseAsTemplate = (record) => sendAssetRequest(record, 'template')
  }
  if (!['onAddToConversation', 'onAddAssetToConversation', 'onAddToChat'].some((name) => typeof context[name] === 'function' || typeof supplied[name] === 'function')) {
    callbacks.onAddToConversation = (record) => sendAssetRequest(record, 'conversation')
  }
  return callbacks
}

export function createAssetsPanelLoader({
  loadUiModule = () => import('../features/assets-ui/index.mjs'),
  loadCatalogModule = () => import('../assets/index.mjs'),
  baseUrl,
  origin,
  fetchImpl = globalThis.fetch,
} = {}) {
  return async () => {
    const [uiModule, catalogModule] = await Promise.all([loadUiModule(), loadCatalogModule()])
    const mountFeature = typeof uiModule?.mount === 'function' ? uiModule.mount : uiModule?.default
    if (typeof mountFeature !== 'function' || typeof catalogModule?.createAssetCatalog !== 'function') {
      throw new TypeError('The packaged assets panel requires assets-ui mount and createAssetCatalog exports.')
    }
    const packageBase = baseUrl || catalogModule.DATA_BASE_URL
    const loadJson = createPackagedAssetJsonLoader({ baseUrl: packageBase, origin, fetchImpl })
    const catalog = catalogModule.createAssetCatalog({ baseUrl: packageBase, loadJson })

    return {
      mount(root, context = {}) {
        let disposed = false
        let snapshot = { status: 'loading', items: [], error: null }
        const subscribers = new Set()
        const notify = () => {
          for (const subscriber of [...subscribers]) {
            try { subscriber(snapshot) } catch {}
          }
        }
        const load = async (refresh = false) => {
          snapshot = { status: 'loading', items: snapshot.items, error: null }
          notify()
          try {
            const [records, previewFor] = await Promise.all([catalog.load({ refresh }), loadAssetPreviews(loadJson, true)])
            if (disposed) return
            snapshot = { status: 'success', items: records.map(record => toAssetsUiItem(record, previewFor(record))), error: null }
          } catch (error) {
            if (disposed) return
            snapshot = { status: 'error', items: [], error }
          }
          notify()
        }
        const suppliedCallbacks = isRecord(context.callbacks) ? context.callbacks : {}
        const assetCallbacks = createAssetConversationCallbacks(context, () => disposed)
        const panelContext = {
          ...context,
          ...assetCallbacks,
          callbacks: { ...assetCallbacks, ...suppliedCallbacks },
          getState: () => snapshot,
          subscribe(listener) {
            if (typeof listener !== 'function') return () => {}
            subscribers.add(listener)
            listener(snapshot)
            return () => subscribers.delete(listener)
          },
          onRetry: () => load(true),
        }
        const cleanup = mountFeature(root, panelContext)
        void load()
        return () => {
          if (disposed) return
          disposed = true
          subscribers.clear()
          if (typeof cleanup === 'function') cleanup()
          else if (cleanup && typeof cleanup.dispose === 'function') cleanup.dispose()
          else if (cleanup && typeof cleanup.unmount === 'function') cleanup.unmount()
        }
      },
    }
  }
}

const AGENT_CALLBACK_METHODS = Object.freeze({
  chat: ['listMessages', 'sendMessage', 'stop', 'getRunState', 'waitForRun', 'listApprovals', 'resolveToolApproval', 'resolveQuestion', 'resolvePlanApproval'],
  tools: ['list', 'execute', 'pending', 'resolve'],
  model: ['listProviders', 'listModels'],
  app: ['isForeground'],
})

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function cleanupOf(value) {
  if (typeof value === 'function') return value
  if (value && typeof value.dispose === 'function') return () => value.dispose()
  if (value && typeof value.unmount === 'function') return () => value.unmount()
  return () => {}
}

function mappedCallbacks(aicode) {
  const callbacks = {}
  if (!isRecord(aicode)) return callbacks
  for (const [groupName, methodNames] of Object.entries(AGENT_CALLBACK_METHODS)) {
    const group = aicode[groupName]
    if (!isRecord(group)) continue
    const mapped = {}
    for (const methodName of methodNames) {
      if (typeof group[methodName] === 'function') mapped[methodName] = group[methodName].bind(group)
    }
    if (Object.keys(mapped).length) callbacks[groupName] = mapped
  }
  if (typeof aicode.events?.on === 'function') callbacks.subscribe = aicode.events.on.bind(aicode.events)
  return callbacks
}

export function createAgentPanelLoader({ loadModule = () => import('../features/agent-ui/index.mjs') } = {}) {
  return async () => {
    const module = await loadModule()
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('The agent panel requires an agent-ui mount export.')
    return {
      mount(root, context = {}) {
        const suppliedCallbacks = isRecord(context.callbacks) ? context.callbacks : {}
        const hostCallbacks = mappedCallbacks(context.aicode)
        const callbacks = { ...hostCallbacks }
        for (const [groupName, suppliedGroup] of Object.entries(suppliedCallbacks)) {
          if (isRecord(suppliedGroup)) callbacks[groupName] = { ...(callbacks[groupName] || {}), ...suppliedGroup }
          else callbacks[groupName] = suppliedGroup
        }
        return mountFeature(root, { ...context, callbacks })
      },
    }
  }
}

function trustedSessionId(value) {
  if (typeof value !== 'string') return null
  const sessionId = value.trim()
  return sessionId && sessionId.length <= 256 ? sessionId : null
}

async function verifyMessageTarget(context, sessionId) {
  if (!context.workspace && !context.contextKey && typeof context.aicode?.context !== 'function') return
  if (typeof context.aicode?.context !== 'function') throw new Error('无法确认当前工作区，任务未发送。')
  const current = await context.aicode.context()
  const currentSession = trustedSessionId(current?.sessionId)
  if (!current || current.visible === false || current.workspace !== context.workspace || current.contextKey !== context.contextKey
    || (currentSession !== sessionId && (currentSession || trustedSessionId(context.sessionId)))) {
    throw new Error('当前工作区或会话已变化，请重新打开设计工作台。')
  }
}

const HANDOFF_GENERATE_CALLBACK_NAMES = Object.freeze(['onGenerate', 'generate', 'generateHandoff', 'onGenerateHandoff', 'generateCallback'])
const HANDOFF_COMPARE_CALLBACK_NAMES = Object.freeze(['onCompare', 'compare', 'compareScreen', 'compareScreens', 'onCompareScreen', 'compareCallback'])
const HANDOFF_CALLBACK_NAMES = Object.freeze([...HANDOFF_GENERATE_CALLBACK_NAMES, ...HANDOFF_COMPARE_CALLBACK_NAMES])

function withoutHandoffCallbacks(context) {
  const panelContext = { ...context }
  for (const name of HANDOFF_CALLBACK_NAMES) delete panelContext[name]
  for (const key of ['callbacks', 'actions', 'handlers']) {
    if (!isRecord(context[key])) continue
    const container = { ...context[key] }
    for (const name of HANDOFF_CALLBACK_NAMES) delete container[name]
    panelContext[key] = container
  }
  return panelContext
}

function handoffTaskMessage(payload) {
  let serialized
  try {
    serialized = JSON.stringify(payload)
  } catch {
    throw new TypeError('交接请求无法序列化。')
  }
  if (typeof serialized !== 'string') throw new TypeError('交接请求无法序列化。')
  const field = (name) => JSON.stringify(payload?.[name]) ?? 'null'
  return [
    '交接请求：用户已点击“生成交接”。',
    `动作：${field('action')}`,
    `目标：${field('target')}`,
    `目标目录：${field('directory')}`,
    `屏幕：${field('screens')}`,
    `屏幕 ID：${field('screenIds')}`,
    `完整 handoff payload（JSON，保留所有字段）：${serialized}`,
    '请基于此 payload 处理真实项目中的交接请求。需要读取或修改实际项目文件时，必须走工作区已有权限与审批流程；未经许可或审批不得执行，也不得绕过。只有实际读取并检查的内容才可报告为已验证；在尚未实际读取项目文件前，不得臆造截图、代码实现、逐屏检查或比较结果。未能读取或验证的项目、屏幕、截图和检查项必须明确标记为未验证。此次请求仅表示交接任务已提交，不代表项目文件已被检查或交接结果已完成。',
  ].join('\n')
}

export function createHandoffPanelLoader({ loadModule = () => import('../features/handoff-ui/index.mjs') } = {}) {
  return async () => {
    const module = await loadModule()
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('The handoff panel requires a handoff-ui mount export.')
    return {
      mount(root, context = {}) {
        let disposed = false
        const panelContext = withoutHandoffCallbacks(context)
        const chat = context?.aicode?.chat
        const sessionId = trustedSessionId(context?.sessionId)
        if (isRecord(chat) && typeof chat.sendMessage === 'function' && sessionId) {
          panelContext.onGenerate = async (payload) => {
            await verifyMessageTarget(context, sessionId)
            if (disposed) throw new Error('交接页面已关闭，任务未发送。')
            const response = await chat.sendMessage.call(chat, sessionId, handoffTaskMessage(payload))
            if (!isRecord(response) || response.accepted !== true || ('sessionId' in response && response.sessionId !== sessionId)) {
              throw new Error('宿主未接受交接任务：sendMessage 返回的 accepted 不是 true。')
            }
            return { status: 'queued', service: 'ai-session', accepted: true }
          }
        }
        const cleanup = cleanupOf(mountFeature(root, panelContext))
        return () => {
          if (disposed) return
          disposed = true
          cleanup()
        }
      },
    }
  }
}

export function newDesignTaskMessage(request) {
  let serialized
  try {
    serialized = JSON.stringify(request)
  } catch {
    throw new TypeError('新建设计请求无法序列化。')
  }
  if (typeof serialized !== 'string') throw new TypeError('新建设计请求无法序列化。')
  const size = isRecord(request?.size) ? `${request.size.width} × ${request.size.height}` : '未提供'
  const kind = ({ 'mobile-app': 'app', 'tablet-app': 'tablet', 'desktop-app': 'desktop', 'email-template': 'email', presentation: 'slides', 'mobile-game': 'app', 'social-post': 'poster' })[request?.carrier]
    || (['miniprogram', 'embedded', 'poster', 'resume', 'document', 'bigscreen', 'diagram', 'dshplugin', 'framed'].includes(request?.carrier) ? request.carrier : 'web')
  return [
    '新建设计任务：请在当前工作区创建实现。若目标目录不存在，先通过当前会话正常工具权限/审批流程创建该目录，再在其中创建设计文件；没有实际完成时不要声称项目工作区或设计已创建。',
    `按以下要求在「${request?.saveLocation ?? ''}」创建实现：载体 ${request?.carrier ?? ''}；尺寸 ${size}；风格 ${request?.style ?? ''}；设计规范 ${request?.specification ?? ''}；模板 ${request?.template ?? ''}；模式 ${request?.mode ?? ''}。`,
    `完整 DesignRequest：${serialized}`,
    `请以 ${JSON.stringify(`${request.saveLocation}/index.html`)} 为入口，输出可离线预览的独立 HTML，内联样式。在每页 head 中声明 <meta name="dsh-design" content="${kind}"> 与 <meta name="dsh-size" content="${request.size.width}x${request.size.height}">。多屏或多方向请将各页放在同一目录，用相对链接连接并明确入口。已有文件先确认再修改。`,
    '请遵守原会话的审批流程，不绕过审批；不要声称任务已经执行，只有实际完成后才如实报告结果。',
  ].join('\n')
}

export function createNewDesignPanelLoader({ loadModule = () => import('../features/new-design/index.mjs') } = {}) {
  return async () => {
    const module = await loadModule()
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('The new-design panel requires a new-design mount export.')
    return {
      mount(root, context = {}) {
        const aicode = context?.aicode
        const chat = aicode?.chat
        if (!isRecord(aicode) || !isRecord(chat) || typeof chat.sendMessage !== 'function') {
          throw new TypeError('新建设计面板不可用：宿主未提供会话消息能力。')
        }
        let sessionId = trustedSessionId(context?.sessionId) || ''
        let submittedPath = ''
        let submittedBefore = null
        let disposed = false
        async function verifySubmission() {
          if (!submittedPath || !sessionId) throw new Error('请先提交设计需求。')
          await verifyMessageTarget(context, sessionId)
          if (disposed) throw new Error('新建设计页面已关闭，请重新打开。')
        }
        const panelContext = {
          ...context,
          sessionId,
          browserMode: typeof aicode.browser?.request === 'function',
          onBack: typeof context.onBack === 'function'
            ? context.onBack
            : typeof context.navigate === 'function' ? () => context.navigate('home') : undefined,
          onPickReference: undefined,
          onOpenSession: typeof chat.openSession === 'function' ? async () => {
            await verifySubmission()
            const result = await chat.openSession(sessionId)
            if (result?.accepted === false || (result?.sessionId && result.sessionId !== sessionId)) throw new Error('未能打开本次设计会话。')
            if (!disposed) await aicode.ui?.close?.()
          } : undefined,
          onOpenDesign: typeof context.onOpenPath === 'function' ? async () => {
            await verifySubmission()
            if (typeof aicode.fs?.stat === 'function') {
              const stat = await aicode.fs.stat(submittedPath, { contextKey: context.contextKey })
              await verifySubmission()
              if (!stat?.exists) throw new Error('网页尚未生成，请查看会话进度，完成后再打开。')
              if (stat.isDir || stat.isSymlink) throw new Error('生成的位置不是可打开的网页。')
              if (submittedBefore !== null && typeof aicode.fs?.read === 'function') {
                let latest = null
                try {
                  const current = await aicode.fs.read(submittedPath, { contextKey: context.contextKey })
                  if (typeof current?.content === 'string') latest = current.content
                } catch {}
                await verifySubmission()
                if (latest !== null && latest === submittedBefore) {
                  throw new Error('入口文件仍是提交前的内容，请等新网页写入完成后再打开。')
                }
              }
            }
            const opened = await context.onOpenPath({ path: submittedPath })
            if (opened !== true) throw new Error('未能打开网页，请在会话中确认保存位置。')
            await verifySubmission()
            context.onProjectOpened?.()
          } : undefined,
          registerSystemBackHandler: undefined,
          onSubmit: async (request) => {
            if (disposed) throw new Error('新建设计页面已关闭，请重新打开后再提交。')
            if (!sessionId) {
              if (typeof chat.createSession !== 'function') throw new Error('当前没有聊天会话，AiCode 也不支持创建会话。')
              if (typeof aicode.context !== 'function') throw new Error('无法确认当前工作区，未创建会话。')
              await verifyMessageTarget(context, null)
              if (disposed) throw new Error('新建设计页面已关闭，未创建会话。')
              const created = await chat.createSession.call(chat, { title: '新建设计', mode: 'build' })
              const createdId = trustedSessionId(created?.session?.id)
              if (!createdId) throw new Error('AiCode 未返回有效的新会话，设计任务未发送。')
              if (disposed) throw new Error('新建设计页面已关闭，设计任务未发送。')
              sessionId = createdId
            }
            await verifyMessageTarget(context, sessionId)
            panelContext.sessionId = sessionId
            if (disposed) throw new Error('新建设计页面已关闭，设计任务未发送。')
            let previous = null
            if (typeof request?.saveLocation === 'string' && typeof aicode.fs?.read === 'function') {
              try {
                const current = await aicode.fs.read(`${request.saveLocation}/index.html`, { contextKey: context.contextKey })
                if (typeof current?.content === 'string') previous = current.content
              } catch {}
            }
            if (disposed) throw new Error('新建设计页面已关闭，设计任务未发送。')
            const response = await chat.sendMessage.call(chat, sessionId, newDesignTaskMessage(request))
            if (!isRecord(response) || response.accepted !== true
              || (Object.prototype.hasOwnProperty.call(response, 'sessionId') && response.sessionId !== sessionId)) {
              throw new Error('宿主未接受新建设计任务：当前会话未确认请求。')
            }
            if (typeof request?.saveLocation === 'string') {
              submittedPath = `${request.saveLocation}/index.html`
              submittedBefore = previous
            } else submittedBefore = null
            return response
          },
        }
        if (typeof context.registerSystemBackHandler === 'function') {
          panelContext.registerSystemBackHandler = context.registerSystemBackHandler
        } else if (typeof aicode?.ui?.onBack === 'function') {
          panelContext.registerSystemBackHandler = (handler) => aicode.ui.onBack(handler)
        }
        const mounted = mountFeature(root, panelContext)
        const cleanup = cleanupOf(mounted)
        return () => {
          if (disposed) return
          disposed = true
          cleanup()
        }
      },
    }
  }
}

const EXPORT_PATH_CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u

function exportScope(context) {
  const workspace = context?.workspace
  const contextKey = context?.contextKey
  if (typeof workspace !== 'string' || !workspace.startsWith('/') || workspace.length > 4096
    || typeof contextKey !== 'string' || !contextKey || contextKey.length > 4096
    || EXPORT_PATH_CONTROL_CHARACTERS.test(workspace) || EXPORT_PATH_CONTROL_CHARACTERS.test(contextKey)) return null
  return { workspace: workspace.replace(/\/+$/u, ''), contextKey }
}

function sameExportScope(left, right) {
  return !!left && !!right && left.workspace === right.workspace && left.contextKey === right.contextKey
}

function safeExportPath(value, format) {
  if (typeof value !== 'string' || !value || value.length > 4096 || EXPORT_PATH_CONTROL_CHARACTERS.test(value)) {
    throw new Error('导出目标路径必须是当前 workspace 内的安全相对文件路径。')
  }
  let decoded = value
  for (let index = 0; index < 3; index += 1) {
    try {
      const next = decodeURIComponent(decoded)
      if (next === decoded) break
      decoded = next
    } catch {
      throw new Error('导出目标路径包含无效 URL 编码。')
    }
  }
  if (EXPORT_PATH_CONTROL_CHARACTERS.test(decoded) || decoded.startsWith('/') || decoded.startsWith('\\') || /^[A-Za-z]:/u.test(decoded)) {
    throw new Error('导出目标路径必须是当前 workspace 内的安全相对文件路径。')
  }
  const segments = decoded.split('/')
  if (!segments.length || segments.some((segment) => !segment || segment === '.' || segment === '..' || segment.startsWith('.') || segment.startsWith('~') || segment.includes('\\'))) {
    throw new Error('导出目标路径包含不安全的路径段。')
  }
  const extension = { HTML: '.html', ZIP: '.zip', PNG: '.png', PDF: '.pdf', PPT: '.pptx' }[format]
  if (!decoded.toLowerCase().endsWith(extension)) throw new Error(`导出目标路径必须以 ${extension} 结尾。`)
  return decoded
}

function base64(bytes) {
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)))
  }
  if (typeof btoa !== 'function') throw new Error('当前设备无法保存二进制文件。')
  return btoa(binary)
}

function randomSuffix() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID().replace(/-/g, '')
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

async function exportFormatCallback(context, format, request) {
  const source = typeof context?.getExportScreens === 'function' ? context.getExportScreens() : null
  if (!Array.isArray(source) || !source.length) throw new Error('当前没有经过安全预览核验的屏幕可导出。')
  const ids = Array.isArray(request?.screenIds) ? new Set(request.screenIds) : null
  const screens = source.filter((screen) => screen && typeof screen === 'object' && typeof screen.id === 'string' && (!ids || ids.has(screen.id)))
    .map((screen) => ({ id: screen.id, title: typeof screen.title === 'string' ? screen.title : screen.id, html: typeof screen.html === 'string' ? screen.html : '' }))
  if (!screens.length || (ids && ids.size !== screens.length)) throw new Error('所选画面已变化，请重新选择。')
  if (format === 'PDF' || format === 'PPT') {
    const pages = []
    let bytes = 0
    for (const { id, title } of screens) {
      if (request?.signal?.aborted) throw new Error('已取消导出。')
      const { width, height } = source.find((screen) => screen?.id === id)
      const url = await context.renderPreviewJpeg(id, request?.signal)
      const prefix = 'data:image/jpeg;base64,'
      if (typeof url !== 'string' || !url.startsWith(prefix)) throw new Error('无法生成文档图片。')
      if (url.length - prefix.length > Math.ceil((1024 * 1024 - bytes) / 3) * 4) throw new Error('文档图片超过 1 MiB，请缩小画幅或减少页数。')
      const binary = atob(url.slice(prefix.length))
      bytes += binary.length
      const jpeg = Uint8Array.from(binary, (character) => character.charCodeAt(0))
      pages.push({ id, title, width, height, jpeg })
    }
    return format === 'PDF' ? createPdfExport({ screens: pages }) : createPptxExport({ screens: pages })
  }
  if (format === 'PNG') {
    if (screens.length !== 1) throw new Error('每次只能保存一张 PNG 图片。')
    const dataUrl = await context.renderPreviewPng(screens[0].id, request?.signal)
    const prefix = 'data:image/png;base64,'
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith(prefix)) throw new Error('无法生成页面图片。')
    if (dataUrl.length - prefix.length > Math.ceil(1024 * 1024 / 3) * 4) throw new Error('图片超过 1 MiB，请先缩小画幅。')
    const binary = atob(dataUrl.slice(prefix.length))
    if (binary.length > 1024 * 1024 || !binary.startsWith('\x89PNG\r\n\x1a\n')) throw new Error('生成的 PNG 图片无效或超过 1 MiB。')
    const content = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++) content[index] = binary.charCodeAt(index)
    return { content, bytes: content.byteLength, mediaType: 'image/png' }
  }
  const configuredTitle = typeof context.exportTitle === 'function' ? context.exportTitle() : context.exportTitle
  const title = typeof configuredTitle === 'string' && configuredTitle ? configuredTitle.slice(0, 240) : 'Design Studio 安全快照'
  return format === 'HTML' ? createHtmlExport({ title, screens }) : createZipExport({ title, screens })
}

export function createExportWriter(context, isActive = () => true) {
  const fs = context?.aicode?.fs
  const initial = exportScope(context)
  const bridge = context?.aicode
  if (!initial || typeof bridge?.context !== 'function' || typeof fs?.stat !== 'function' || typeof fs?.mkdir !== 'function'
    || typeof fs?.write !== 'function' || typeof fs?.rename !== 'function') return null
  const canWriteBinary = typeof fs.writeBinary === 'function'

  async function currentScope() {
    if (!isActive()) throw new Error('导出面板已关闭，导出未保存。')
    const latest = await bridge.context.call(bridge)
    const current = latest?.visible === false ? null : exportScope(latest)
    if (!isActive()) throw new Error('导出面板已关闭，导出未保存。')
    if (!sameExportScope(initial, current)) throw new Error('当前 workspace 上下文已变化，导出未保存。')
    return current
  }

  async function save(request) {
    const format = request?.format
    if (!['PNG', 'ZIP', 'HTML', 'PDF', 'PPT'].includes(format)) throw new Error('无法保存这种文件格式。')
    if (format !== 'HTML' && !canWriteBinary) throw new Error(`当前设备无法保存 ${format} 文件。`)
    const relativePath = safeExportPath(request?.outputPath, format)
    const scope = await currentScope()
    const target = `${scope.workspace}/${relativePath}`
    const result = request?.result
    if (!result || (result.format && result.format !== format) || (format === 'HTML' ? typeof result.content !== 'string' : !(result.content instanceof Uint8Array))) {
      throw new Error('导出结果不完整，未执行文件写入。')
    }
    const actualBytes = format === 'HTML' ? new TextEncoder().encode(result.content).byteLength : result.content.byteLength
    if (actualBytes > 1024 * 1024) throw new Error('导出文件超过 1 MiB，未执行文件写入。')
    if (format === 'HTML' && actualBytes > 512 * 1024) throw new Error('网页超过 512 KiB，工作台无法重新打开。请减少内嵌图片或改用 ZIP。')
    const targetStat = await fs.stat.call(fs, target, { contextKey: scope.contextKey })
    await currentScope()
    if (targetStat?.exists !== false) throw new Error('文件已存在或无法确认目标，拒绝覆盖。请换一个文件名。')
    const slash = target.lastIndexOf('/')
    const parent = slash > scope.workspace.length ? target.slice(0, slash) : scope.workspace
    await fs.mkdir.call(fs, parent, { contextKey: scope.contextKey })
    await currentScope()

    let temporary = ''
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = `${target}.aicode-tmp-${randomSuffix()}`
      const info = await fs.stat.call(fs, candidate, { contextKey: scope.contextKey })
      if (info?.exists === false) {
        temporary = candidate
        break
      }
    }
    if (!temporary) throw new Error('无法分配不冲突的临时导出路径。')
    let written = false
    let receipt
    try {
      await currentScope()
      receipt = format === 'HTML'
        ? await fs.write.call(fs, temporary, result.content, { contextKey: scope.contextKey })
        : await fs.writeBinary.call(fs, temporary, base64(result.content), { contextKey: scope.contextKey })
      written = true
      await currentScope()
      const beforeRename = await fs.stat.call(fs, target, { contextKey: scope.contextKey })
      if (beforeRename?.exists !== false) throw new Error('保存时发现同名文件或无法确认目标，拒绝覆盖。')
      await currentScope()
      await fs.rename.call(fs, temporary, target, { contextKey: scope.contextKey })
      temporary = ''
      const finalStat = await fs.stat.call(fs, target, { contextKey: scope.contextKey })
      if (!finalStat?.exists || finalStat.isDir) throw new Error('导出文件已重命名，但宿主未确认最终文件状态。')
      await currentScope()
      return { status: 'saved', path: target, bytes: actualBytes, mediaType: result.mediaType }
    } catch (error) {
      if (!written) throw error
      let cleanupError = null
      if (temporary && typeof fs.delete === 'function') {
        try { await fs.delete.call(fs, temporary, { contextKey: scope.contextKey }) } catch (failure) { cleanupError = failure }
      } else if (temporary) {
        cleanupError = new Error('宿主未提供临时文件清理能力。')
      }
      if (cleanupError) {
        let location = temporary
        if (typeof bridge.browser?.request === 'function') {
          const name = receipt?.ok === true ? receipt.temporaryBasename : null
          const valid = typeof name === 'string' && /^aicode-temp-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.tmp$/u.test(name)
          location = valid ? `${parent}/${name}` : `请在导出文件同目录 ${parent} 中查找 aicode-temp-<UUID>.tmp。`
        }
        throw new Error(`导出失败，临时文件可能残留：${location}`, { cause: error })
      }
      throw error
    }
  }
  return { save, canWriteBinary }
}

export function createExportPanelLoader({ loadModule = () => import('../features/export/index.js') } = {}) {
  return async () => {
    const module = await (loadModule ? loadModule() : import('../features/export/index.js'))
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('The export panel requires an export mount export.')
    return {
      mount(root, context = {}) {
        let active = true
        const suppliedCallbacks = isRecord(context.callbacks) ? context.callbacks : {}
        const writer = createExportWriter(context, () => active)
        const panelContext = { ...context, callbacks: { ...suppliedCallbacks } }
        const screens = typeof context.getExportScreens === 'function' ? context.getExportScreens() : []
        const hasGeneric = ['onExport', 'exportDesign', 'runExport', 'export'].some((name) => typeof context[name] === 'function' || typeof suppliedCallbacks[name] === 'function')
        const hasExplicitFormat = ['html', 'HTML', 'exportHTML', 'exporthtml', 'zip', 'ZIP', 'exportZIP', 'exportzip', 'png', 'PNG', 'exportPNG', 'exportpng', 'pdf', 'PDF', 'exportPDF', 'exportpdf', 'ppt', 'PPT', 'exportPPT', 'exportppt']
          .some((name) => typeof context[name] === 'function' || typeof suppliedCallbacks[name] === 'function')
          || (isRecord(context.formats) && Object.values(context.formats).some((value) => typeof value === 'function'))
          || (isRecord(suppliedCallbacks.formats) && Object.values(suppliedCallbacks.formats).some((value) => typeof value === 'function'))
        const hasDeclaredFormats = Array.isArray(context.availableFormats) || Array.isArray(suppliedCallbacks.availableFormats)
        if (typeof context.getExportScreens === 'function' && !hasGeneric && !hasExplicitFormat && !hasDeclaredFormats) {
          panelContext.snapshotExport = true
          panelContext.format = 'HTML'
          panelContext.outputPath = `exports/design-${Date.now()}.html`
          panelContext.screens = Array.isArray(screens) ? screens.map(({ id, title, width, height }) => ({
            id, title, width, height, thumbnailUrl: context.getPreviewSnapshot?.(id) || '',
          })) : []
          const formats = []
          if (writer && panelContext.screens.length) {
            formats.push('HTML')
            if (writer.canWriteBinary) {
              formats.push('ZIP')
              if (typeof context.renderPreviewPng === 'function') formats.push('PNG')
              if (typeof context.renderPreviewJpeg === 'function') formats.push('PDF', 'PPT')
            }
            panelContext.requireOutputPath = (format) => formats.includes(format)
            for (const format of formats) {
              panelContext.callbacks[format.toLowerCase()] = async (request) => {
                if (!active) throw new Error('导出面板已关闭。')
                const output = await exportFormatCallback(context, format, request)
                if (!active || request?.signal?.aborted) throw new Error('已取消导出。')
                return { ...output, format, outputPath: request?.outputPath || '' }
              }
            }
            if (!['onSave', 'saveExport', 'save'].some((name) => typeof context[name] === 'function' || typeof suppliedCallbacks[name] === 'function')) {
              panelContext.onSave = async (request) => {
                const saved = await writer.save(request)
                if (active) context.onExportSaved?.(saved)
                return saved
              }
            }
          }
          panelContext.availableFormats = formats
        }
        const mounted = mountFeature(root, panelContext)
        const cleanup = cleanupOf(mounted)
        return () => {
          if (!active) return
          active = false
          cleanup()
        }
      },
    }
  }
}

export function createDefaultPanelRegistry() {
  return new PanelRegistry()
    .register({
      id: 'assets',
      title: '素材资源',
      description: '找图片、图标、字体和配色，点开看大图',
      icon: '◇',
      load: createAssetsPanelLoader(),
    })
    .register({
      id: 'quality',
      title: '质量检查',
      description: '检查当前页面的样式、结构和可访问性',
      icon: '✓',
      load: createQualityPanelLoader(),
    })
    .register({
      id: 'handoff',
      title: '交接验收',
      description: '整理验收目标、屏幕与交接清单',
      icon: '↗',
      load: createHandoffPanelLoader(),
    })
    .register({
      id: 'new-design',
      title: '新建设计',
      description: '创建并配置新的设计页面',
      icon: '✦',
      load: createNewDesignPanelLoader(),
    })
    .register({
      id: 'canvas',
      title: '画布',
      description: '浏览并编辑当前设计画布',
      icon: '▧',
      load: createCanvasPanelLoader(),
    })
    .register({
      id: 'element-edit',
      title: '元素编辑',
      description: '选中页面中的文字或图形，调整内容和样式',
      icon: '✎',
      load: createElementEditPanelLoader({ createExportWriter }),
    })
    .register({
      id: 'agent',
      title: '设计助手',
      description: '连接当前会话并查看设计助手状态',
      icon: '✦',
      load: createAgentPanelLoader(),
    })
    .register({
      id: 'project',
      title: '项目管理',
      description: '浏览文件、新建项目或查看最近打开的页面',
      icon: '▦',
      load: createProjectPanelLoader(),
    })
    .register({
      id: 'command',
      title: '命令面板',
      description: '浏览可用的设计工作区命令',
      icon: '⌘',
      load: () => import('../features/command-ui/index.mjs'),
    })
    .register({
      id: 'design-system',
      title: '设计系统',
      description: '查看当前页面的配色和样式变量，提交修改要求',
      icon: '◈',
      load: createDesignSystemPanelLoader(),
    })
    .register({
      id: 'page-settings',
      title: '页面设置',
      description: '调整当前设计页面的设置',
      icon: '⚙',
      load: createPageSettingsPanelLoader(),
    })
    .register({
      id: 'annotation',
      title: '标注面板',
      description: '管理界面标注与反馈',
      icon: '✎',
      load: createAnnotationPanelLoader(),
    })
    .register({
      id: 'notes',
      title: '页面便签',
      description: '记录当前页面的说明和待修问题',
      icon: '▤',
      load: () => import('../features/page-notes/index.mjs'),
    })
    .register({
      id: 'prototype',
      title: '原型预览',
      description: '查看页面静态图和页面间的跳转关系',
      icon: '▣',
      load: createPrototypePanelLoader(),
    })
    .register({
      id: 'export',
      title: '导出面板',
      description: '保存网页、压缩包、图片、PDF 或幻灯片',
      icon: '⇩',
      load: createExportPanelLoader(),
    })
    .register({
      id: 'history',
      title: '版本历史',
      description: '保存预览快照，比较版本或恢复为新文件',
      icon: '◷',
      load: createHistoryPanelLoader({ createExportWriter }),
    })
    .register({
      id: 'gallery',
      title: '设计图库',
      description: '浏览设计图库与可复用资源',
      icon: '▧',
      load: createGalleryPanelLoader({ loadJson: (name) => createPackagedAssetJsonLoader({ baseUrl: DATA_BASE_URL })(name) }),
    })
    .register({
      id: 'device',
      title: '设备预览',
      description: '按真实屏幕尺寸查看安全预览',
      icon: '▯',
      load: createDevicePanelLoader(),
    })
    .register({
      id: 'frames',
      title: '画框面板',
      description: '管理画布画框与尺寸',
      icon: '▣',
      load: createFramesPanelLoader(),
    })
    .register({
      id: 'run-progress',
      title: '运行进度',
      description: '查看任务进度、状态与操作',
      icon: '◌',
      load: () => import('../features/run-progress/index.mjs'),
    })
    .register({
      id: 'share',
      title: '预览与保存记录',
      description: '查看当前预览和上次导出的文件位置',
      icon: '↗',
      load: () => import('../features/share-ui/index.js'),
    })
    .register({
      id: 'references',
      title: '参考图',
      description: '管理参考图并连接创作内容',
      icon: '▧',
      load: createReferencesPanelLoader(),
    })
    .register({
      id: 'mock-data',
      title: '模拟数据',
      description: '编辑和检查原型模拟数据',
      icon: '{ }',
      load: createMockDataPanelLoader(),
    })
    .register({
      id: 'prototype-links',
      title: '原型链接',
      description: '查看多屏原型之间的导航关系',
      icon: '⌁',
      load: createPrototypeLinksPanelLoader(),
    })
}
