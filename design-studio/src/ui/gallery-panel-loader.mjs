import { loadAssetPreviews } from '../assets/index.mjs'

const DATA_FILES = Object.freeze([
  'styles.json',
  'motion.json',
  'frames.json',
  'materials-index.json',
  'photos-index.json',
])
const CHAT_CALLBACK_NAMES = Object.freeze(['onUseGalleryItem', 'onAddToConversation', 'onAddAssetToConversation', 'onAddToChat'])
const MAX_SESSION_ID_LENGTH = 256
const MAX_SCOPE_LENGTH = 4096
const MAX_MESSAGE_LENGTH = 16000
const MAX_COMPONENT_SOURCE_RESPONSE_LENGTH = 64 * 1024
const MAX_COMPONENT_SOURCE_LENGTH = 24 * 1024
const COMPONENT_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/u
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function cleanupOf(value) {
  if (typeof value === 'function') return value
  if (value && typeof value.dispose === 'function') return () => value.dispose()
  if (value && typeof value.unmount === 'function') return () => value.unmount()
  if (value && typeof value.unsubscribe === 'function') return () => value.unsubscribe()
  return () => {}
}

function safeValue(value, maxLength = 6000) {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u001f\u007f]/gu, '').slice(0, maxLength)
}

function scopeValue(value, maxLength) {
  if (typeof value !== 'string') return ''
  const normalized = value.trim()
  return normalized && normalized.length <= maxLength && !CONTROL_CHARACTERS.test(normalized) ? normalized : ''
}

function scopeOf(context) {
  return {
    workspace: scopeValue(context?.workspace, MAX_SCOPE_LENGTH),
    contextKey: scopeValue(context?.contextKey, MAX_SCOPE_LENGTH),
    sessionId: scopeValue(context?.sessionId, MAX_SESSION_ID_LENGTH),
  }
}

function sameScope(left, right) {
  return !!left && !!right
    && left.workspace === right.workspace
    && left.contextKey === right.contextKey
    && left.sessionId === right.sessionId
}

function callbackEntry(context, names) {
  for (const name of names) {
    if (typeof context?.[name] === 'function') return { callback: context[name], owner: context }
  }
  for (const key of ['callbacks', 'actions', 'handlers']) {
    const bucket = context?.[key]
    if (!isRecord(bucket)) continue
    for (const name of names) {
      if (typeof bucket[name] === 'function') return { callback: bucket[name], owner: bucket }
    }
  }
  return null
}

function listAt(value, key) {
  if (!isRecord(value) || !Array.isArray(value[key])) throw new TypeError(`随包图库索引格式无效：${key}`)
  return value[key]
}

function packagedGalleryCatalog(records, previewFor) {
  const styles = records['styles.json']
  const motion = records['motion.json']
  const frames = records['frames.json']
  const materials = records['materials-index.json']
  const photos = records['photos-index.json']
  const styleEntries = [
    ...listAt(styles, 'styles').map((item) => ({ ...item, type: 'style', license: item.license || 'MIT' })),
    ...listAt(styles, 'embeddedStyles').map((item) => ({ ...item, type: 'embedded-style', license: item.license || 'MIT' })),
  ]
  const components = listAt(motion, 'components').map((item) => ({ ...item, type: 'motion', license: item.license || 'MIT' }))
  const templates = listAt(frames, 'frames').flatMap((group) => {
    const positions = Array.isArray(group?.frames) ? group.frames : []
    return positions.map((item) => ({
      ...item,
      id: `${safeValue(group?.id, 80)}:${safeValue(item?.id, 80)}`,
      group: safeValue(group?.id, 80),
      shell: safeValue(group?.name, 200),
      description: item?.desc || group?.desc || '',
      type: 'frame',
      license: item?.license || 'MIT',
      resource: { package: 'dsh-design-studio', relativePath: `skills/ui-design/frames/dsh/${safeValue(item?.file, 240)}` },
    }))
  })
  const materialEntries = listAt(materials, 'items').map((item) => ({ ...item, type: 'material', license: item.license || 'CC0-1.0', description: item.look || item.alt || '' }))
  const photoEntries = listAt(photos, 'photos').map((item) => ({ ...item, type: 'photo', license: item.license || 'CC0-1.0', description: item.alt || '' }))
  const catalog = { templates, styles: styleEntries, components, materials: materialEntries, photos: photoEntries }
  for (const group of Object.values(catalog)) {
    for (const item of group) item.previewUrl = previewFor(item)
  }
  return catalog
}

function fieldText(value, maxLength = 6000, depth = 0) {
  if (typeof value === 'string') return safeValue(value, maxLength)
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value)) return depth > 4 ? [] : value.slice(0, 80).map((entry) => fieldText(entry, 300, depth + 1)).filter((entry) => entry !== '')
  if (!isRecord(value) || depth > 4) return ''
  const result = Object.create(null)
  Object.entries(value).slice(0, 80).forEach(([key, entry]) => {
    if (/^[a-zA-Z0-9_-]{1,64}$/u.test(key)) result[key] = fieldText(entry, 1000, depth + 1)
  })
  return result
}

export function galleryItemMessage(record) {
  if (!isRecord(record)) throw new TypeError('图库资源记录无效，未发送。')
  const category = safeValue(record.category, 80)
  const type = safeValue(record.type || record.kind, 80)
  const unavailable = category === 'photos' || type === 'photo'
    ? '图库提供 AI 生成的示例图预览，不是实拍。原始照片文件未随包提供；本次仅发送文字，不要声称已查看或导入照片。'
    : category === 'materials' || type === 'material'
      ? '图库可看本地预览图，原始材质图像文件未随包提供；本次仅发送文字，不要声称已查看或导入图像。'
      : category === 'templates' || type === 'frame'
        ? '该条目是图库当前读取到的外框/槽位元数据；本次请求未读取或附加对应源文件，不要声称已导入外框文件。'
        : category === 'components' || type === 'motion'
          ? '该条目是图库当前读取到的交互说明/提示词；本次请求未读取或附加独立演示组件源码。'
          : '仅使用下面实际随包提供的风格记录和令牌；不要推断未包含的文件。'
  const raw = record
  const payload = {
    id: safeValue(raw.id, 200),
    title: fieldText(raw.title || raw.zh || raw.name || raw.alt, 300),
    category,
    type,
    description: fieldText(raw.description || raw.desc || raw.dzh || raw.alt || raw.look, 5000),
    prompt: fieldText(raw.prompt || raw.nzh || raw.den, 6000),
    tags: fieldText(raw.tags || [], 80),
    license: fieldText(raw.license || '未注明', 200),
    source: fieldText(raw.source || raw.author || raw.provenance?.upstream || '随包目录', 1000),
    colors: isRecord(raw.c) ? fieldText(raw.c, 1500) : isRecord(raw.style?.c) ? fieldText(raw.style.c, 1500) : undefined,
    resource: isRecord(raw.resource) ? {
      package: fieldText(raw.resource.package, 200),
      relativePath: fieldText(raw.resource.relativePath, 500),
      availability: '本次图库发送未读取或附加此路径对应文件内容',
    } : { availability: '以本地 JSON 记录为准；本次未附加文件内容。' },
  }
  const message = [
    '用户从 Design Studio 随包设计图库选择了一条资源，并请求将它加入当前会话。',
    unavailable,
    `资源记录（JSON）：${JSON.stringify(payload)}`,
    '请以这份实际记录为准，说明它可如何用于当前设计；如果需要源文件，先明确告知用户当前包里没有该文件，不要访问线上商店或假装已经安装/导入。',
  ].join('\n')
  if (message.length > MAX_MESSAGE_LENGTH) throw new TypeError('图库资源摘要超过当前会话发送上限，未发送。')
  return message
}

function normalizedResponse(response, sessionId) {
  return isRecord(response)
    && response.accepted === true
    && (!Object.hasOwn(response, 'sessionId') || response.sessionId === sessionId)
}

function componentSourceFromResponse(response, expectedId) {
  const responseText = response?.result?.text
  if (!isRecord(response) || response.ok !== true || response.status !== 'ok'
    || typeof responseText !== 'string' || responseText.length > MAX_COMPONENT_SOURCE_RESPONSE_LENGTH) {
    throw new Error('宿主未返回可用的随包组件源码；组件数据可能缺失或校验未通过。')
  }
  const jsonStart = responseText.lastIndexOf(String.fromCharCode(10) + '{')
  if (jsonStart < 0) throw new Error('随包组件源码响应格式无效，未显示任何代码。')
  let payload
  try { payload = JSON.parse(responseText.slice(jsonStart + 1)) } catch {
    throw new Error('随包组件源码响应无法解析，未显示任何代码。')
  }
  const item = Array.isArray(payload?.items) ? payload.items[0] : null
  const snippet = item?.snippet
  if (payload?.offline !== true || payload.matchMode !== 'id' || payload.count !== 1 || item?.id !== expectedId
    || item?.resource?.status !== 'inline' || !isRecord(snippet)
    || typeof snippet.html !== 'string' || !snippet.html.trim()
    || typeof snippet.css !== 'string' || !snippet.css.trim()
    || typeof snippet.js !== 'string' || !snippet.html.includes(`data-comp="${expectedId}"`)
    || [snippet.html, snippet.css, snippet.js].some((part) => part.length > MAX_COMPONENT_SOURCE_LENGTH || part.includes(String.fromCharCode(0)))) {
    throw new Error('此 ID 的随包源码缺失或未通过完整性校验；未显示替代代码。')
  }
  const code = [`<style data-comp>`, snippet.css, `</style>`, snippet.html,
    ...(snippet.js ? [`<script data-comp>`, snippet.js, `</script>`] : [])].join(String.fromCharCode(10))
  if (code.length > MAX_COMPONENT_SOURCE_LENGTH) throw new Error('组件源码超过安全显示上限，未显示不完整代码。')
  const source = isRecord(item.source) && typeof item.source.name === 'string' ? safeValue(item.source.name, 200) : '随包目录'
  return { id: expectedId, code, license: safeValue(item.license || '未注明', 200), source }
}

function createComponentSourceCallback(context, isDisposed) {
  const localApi = context?.aicode
  const pageApi = globalThis.window?.aicode
  const api = localApi && typeof localApi.invoke === 'function' ? localApi
    : pageApi && typeof pageApi.invoke === 'function' ? pageApi : null
  if (!api) return { unavailable: '当前页面未注入 aicode.invoke，无法安全读取随包组件源码。' }
  const contextApi = typeof localApi?.context === 'function' ? localApi : pageApi
  const getCurrentContext = contextApi?.context
  const mountedScope = scopeOf(context)
  if (!mountedScope.workspace || !mountedScope.contextKey || !mountedScope.sessionId || typeof getCurrentContext !== 'function') {
    return { unavailable: '宿主未提供可验证的 workspace/contextKey/sessionId，无法安全读取组件源码。' }
  }

  const verify = async () => {
    if (isDisposed()) throw new Error('图库面板已关闭，源码未显示。')
    let currentContext
    try { currentContext = await getCurrentContext.call(contextApi) } catch {
      throw new Error('无法重新确认当前 workspace 与会话，源码未显示。')
    }
    if (isDisposed()) throw new Error('图库面板已关闭，源码未显示。')
    if (!isRecord(currentContext) || currentContext.visible === false || !sameScope(mountedScope, scopeOf(currentContext))) {
      throw new Error('当前 workspace、contextKey 或 sessionId 已变化，源码未显示。')
    }
    return mountedScope
  }

  const load = async (id) => {
    if (typeof id !== 'string' || !COMPONENT_ID.test(id)) throw new Error('组件 ID 无效，未请求源码。')
    await verify()
    let response
    try { response = await api.invoke.call(api, 'tools.find_components', { id }) } catch {
      throw new Error('宿主未能读取随包组件源码；请检查 aicode.invoke 与组件数据可用性。')
    }
    await verify()
    return componentSourceFromResponse(response, id)
  }
  return { load }
}

function createSendCallback(context, isDisposed) {
  const custom = callbackEntry(context, CHAT_CALLBACK_NAMES)
  const chat = context?.aicode?.chat
  const hasChat = isRecord(chat) && typeof chat.sendMessage === 'function'
  const mountedScope = scopeOf(context)
  if (!custom && !hasChat) return null

  const getCurrentContext = context?.aicode?.context
  if (!mountedScope.sessionId) return { unavailable: '当前没有有效 sessionId，无法发送到 AI 会话。' }
  if (!mountedScope.workspace || !mountedScope.contextKey || typeof getCurrentContext !== 'function') {
    return { unavailable: '宿主未提供可验证的 workspace/contextKey/sessionId，无法安全确认发送目标。' }
  }

  const verify = async () => {
    if (isDisposed()) throw new Error('图库面板已关闭，资源未发送。')
    let currentContext
    try {
      currentContext = await getCurrentContext.call(context.aicode)
    } catch {
      throw new Error('无法重新确认当前 workspace 与会话，资源未发送。')
    }
    if (isDisposed()) throw new Error('图库面板已关闭，资源未发送。')
    if (!isRecord(currentContext) || currentContext.visible === false) throw new Error('当前 workspace 或会话不可用，资源未发送。')
    const current = scopeOf(currentContext)
    if (!sameScope(mountedScope, current)) throw new Error('当前 workspace、contextKey 或 sessionId 已变化，资源未发送。')
    return current
  }

  const send = async (record, options = {}) => {
    const target = await verify()
    const message = galleryItemMessage(record)
    if (isDisposed()) throw new Error('图库面板已关闭，资源未发送。')
    const response = custom
      ? await custom.callback.call(custom.owner, record, { ...options, sessionId: target.sessionId })
      : await chat.sendMessage.call(chat, target.sessionId, message)
    await verify()
    if (!normalizedResponse(response, target.sessionId)) {
      throw new Error('当前 AI 会话未确认接受该资源（accepted 必须为 true，且回执 sessionId 必须匹配）。')
    }
    return { status: 'queued', service: 'ai-session', accepted: true, sessionId: target.sessionId }
  }
  return { send }
}

export function createGalleryPanelLoader({
  loadModule = () => import('../features/gallery-ui/index.js'),
  loadJson,
} = {}) {
  if (typeof loadJson !== 'function') throw new TypeError('Gallery panel loader requires loadJson(filename) for packaged JSON indexes.')
  return async () => {
    const module = await loadModule()
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('The gallery panel requires a gallery-ui mount export.')

    return {
      mount(root, context = {}) {
        let disposed = false
        let snapshot = { status: 'loading', catalog: null, error: null }
        let requestId = 0
        const subscribers = new Set()
        const notify = () => {
          for (const subscriber of [...subscribers]) {
            try { subscriber(snapshot) } catch {}
          }
        }
        const load = async () => {
          const currentRequest = ++requestId
          snapshot = { status: 'loading', catalog: snapshot.catalog, error: null }
          notify()
          try {
            const [pairs, previewFor] = await Promise.all([
              Promise.all(DATA_FILES.map(async (filename) => [filename, await loadJson(filename)])),
              loadAssetPreviews(loadJson),
            ])
            if (disposed || currentRequest !== requestId) return snapshot
            const records = Object.fromEntries(pairs)
            const catalog = packagedGalleryCatalog(records, previewFor)
            snapshot = { status: 'success', catalog, error: null }
          } catch (error) {
            if (disposed || currentRequest !== requestId) return snapshot
            snapshot = { status: 'error', catalog: snapshot.catalog, error }
          }
          notify()
          return snapshot
        }
        const send = createSendCallback(context, () => disposed)
        const componentSource = createComponentSourceCallback(context, () => disposed)
        const suppliedCallbacks = isRecord(context.callbacks) ? context.callbacks : {}
        const suppliedActions = isRecord(context.actions) ? context.actions : {}
        const suppliedHandlers = isRecord(context.handlers) ? context.handlers : {}
        const panelContext = {
          ...context,
          callbacks: { ...suppliedCallbacks },
          actions: { ...suppliedActions },
          handlers: { ...suppliedHandlers },
          getGalleryState: () => snapshot,
          subscribeGallery(listener) {
            if (typeof listener !== 'function') return () => {}
            subscribers.add(listener)
            listener(snapshot)
            return () => subscribers.delete(listener)
          },
          onRetryGalleryLoad: load,
        }
        if (send?.send) panelContext.onUseGalleryItem = send.send
        else panelContext.gallerySendUnavailableMessage = send?.unavailable || '当前宿主未接入 AI 会话发送能力。'
        if (componentSource?.load) panelContext.onLoadGalleryComponentSource = componentSource.load
        else panelContext.galleryComponentSourceUnavailableMessage = componentSource?.unavailable || '当前宿主未接入组件源码读取能力。'
        let cleanup = () => {}
        try {
          cleanup = cleanupOf(mountFeature(root, panelContext))
        } catch (error) {
          disposed = true
          requestId += 1
          subscribers.clear()
          throw error
        }
        void load()
        return () => {
          if (disposed) return
          disposed = true
          requestId += 1
          subscribers.clear()
          cleanup()
        }
      },
    }
  }
}

export default createGalleryPanelLoader
