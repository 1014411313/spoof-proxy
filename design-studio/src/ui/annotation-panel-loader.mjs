const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u
const SCREEN_ID = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/u
const MAX_SCREEN_COUNT = 100
const MAX_VIEWPORT_DIMENSION = 8192
const MAX_VIEWPORT_PIXELS = 16_777_216
const MAX_PNG_DATA_URL_LENGTH = 16 * 1024 * 1024
const MAX_DRAFT_TEXT_LENGTH = 32_000
const PNG_PREFIX = 'data:image/png;base64,'

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function trustedString(value, maximum) {
  if (typeof value !== 'string') return null
  const result = value.trim()
  return result && result.length <= maximum && !CONTROL_CHARACTERS.test(result) ? result : null
}

function scopeFrom(value) {
  if (!isRecord(value) || value.visible === false) return null
  const workspace = trustedString(value.workspace, 4096)
  const contextKey = trustedString(value.contextKey, 4096)
  const sessionId = trustedString(value.sessionId, 256)
  if (!workspace || !workspace.startsWith('/') || workspace === '/' || workspace.includes('\\')
    || workspace.split('/').some((part) => part === '.' || part === '..') || !contextKey || !sessionId) return null
  return Object.freeze({ workspace: workspace.replace(/\/+$/u, ''), contextKey, sessionId })
}

function sameScope(left, right) {
  return !!left && !!right && left.workspace === right.workspace && left.contextKey === right.contextKey && left.sessionId === right.sessionId
}

function normalizeViewport(value) {
  if (!isRecord(value) || !Number.isFinite(value.width) || !Number.isFinite(value.height)) return null
  const width = Math.floor(value.width)
  const height = Math.floor(value.height)
  if (width < 1 || height < 1 || width > MAX_VIEWPORT_DIMENSION || height > MAX_VIEWPORT_DIMENSION
    || width * height > MAX_VIEWPORT_PIXELS) return null
  return { width, height }
}

function normalizeScreens(value) {
  if (!Array.isArray(value) || value.length > MAX_SCREEN_COUNT) return []
  const screens = []
  const ids = new Set()
  for (const item of value) {
    if (!isRecord(item) || typeof item.id !== 'string' || !SCREEN_ID.test(item.id) || ids.has(item.id)) return []
    const viewport = normalizeViewport({ width: item.width, height: item.height })
    if (!viewport) return []
    const title = typeof item.title === 'string'
      ? item.title.replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ').trim().slice(0, 120)
      : ''
    ids.add(item.id)
    screens.push(Object.freeze({ id: item.id, title: title || item.id, ...viewport }))
  }
  return screens
}

function isPngDataUrl(value) {
  if (typeof value !== 'string' || value.length > MAX_PNG_DATA_URL_LENGTH || !value.startsWith(PNG_PREFIX)) return false
  const encoded = value.slice(PNG_PREFIX.length)
  if (!encoded || encoded.length % 4 !== 0 || !/^(?:[A-Za-z\d+/]{4})*(?:[A-Za-z\d+/]{2}==|[A-Za-z\d+/]{3}=)?$/u.test(encoded)) return false
  try {
    const decode = globalThis.atob
    if (typeof decode !== 'function') return encoded.startsWith('iVBORw0KGgo')
    const header = decode(encoded.slice(0, 16))
    return header.startsWith('\x89PNG\r\n\x1a\n')
  } catch {
    return false
  }
}

function cleanupOf(value) {
  if (typeof value === 'function') return value
  if (typeof value?.dispose === 'function') return () => value.dispose()
  if (typeof value?.unmount === 'function') return () => value.unmount()
  return () => {}
}

function messageForError(error) {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '未知错误'
  return String(message || '未知错误').slice(0, 1800)
}

export function createAnnotationPanelLoader({ loadModule = () => import('../features/annotation-ui/index.mjs') } = {}) {
  return async () => {
    const module = await loadModule()
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('标注面板缺少可用的挂载入口。')

    return {
      mount(root, context = {}) {
        const source = isRecord(context) ? context : {}
        const bridge = source.aicode
        const chat = bridge?.chat
        const scope = scopeFrom(source)
        const canDraft = !!scope && typeof bridge?.context === 'function' && typeof chat?.setDraft === 'function'
        const canReadScreens = typeof source.getExportScreens === 'function'
        const canRender = typeof source.renderPreviewPng === 'function'
        let active = true
        let selectedId = ''
        let generation = 0
        let renderController = null
        let featureCleanup = () => {}
        let feature = null

        function assertActive(signal) {
          if (!active || signal?.aborted) throw new Error('标注面板已关闭或安全预览已取消。')
        }

        async function checkpoint(signal) {
          assertActive(signal)
          if (!scope || typeof bridge?.context !== 'function') throw new Error('无法确认当前工作区与会话，操作已停止。')
          let current
          try {
            current = scopeFrom(await bridge.context.call(bridge))
          } catch (error) {
            assertActive(signal)
            throw new Error('无法核验当前工作区与会话，操作已停止。', { cause: error })
          }
          assertActive(signal)
          if (!sameScope(scope, current)) throw new Error('当前工作区或会话已变化，操作已停止。')
        }

        async function readCurrentScreens(signal) {
          assertActive(signal)
          if (!canReadScreens) throw new Error('当前没有安全预览画面来源。')
          let result
          try { result = await source.getExportScreens.call(source) } catch (error) {
            assertActive(signal)
            throw new Error(`无法读取安全预览画面：${messageForError(error)}`, { cause: error })
          }
          assertActive(signal)
          if (Array.isArray(result) && result.length === 0) return []
          const screens = normalizeScreens(result)
          if (!screens.length) throw new Error('安全预览画面列表无效或包含重复、越界的画面 ID/尺寸。')
          return screens
        }

        async function validateScreen(screenId, signal) {
          await checkpoint(signal)
          const screens = await readCurrentScreens(signal)
          await checkpoint(signal)
          const screen = screens.find((item) => item.id === screenId)
          if (!screen) throw new Error('所选安全画面已变化，请重新选择。')
          return screen
        }

        async function renderScreen(screenId) {
          if (!active) throw new Error('标注面板已关闭，安全画面未生成。')
          if (!canRender) throw new Error('当前宿主未提供安全 PNG 画面渲染能力。')
          renderController?.abort()
          const controller = typeof AbortController === 'function' ? new AbortController() : null
          renderController = controller
          const signal = controller?.signal
          const token = ++generation
          selectedId = screenId
          const screen = await validateScreen(screenId, signal)
          assertActive(signal)
          if (token !== generation || selectedId !== screenId) throw new Error('安全预览画面已切换，旧图片已丢弃。')
          const image = await source.renderPreviewPng.call(source, screen.id, signal)
          assertActive(signal)
          if (token !== generation || selectedId !== screenId) throw new Error('安全预览画面已切换，旧图片已丢弃。')
          const currentScreen = await validateScreen(screenId, signal)
          assertActive(signal)
          if (currentScreen.width !== screen.width || currentScreen.height !== screen.height || !isPngDataUrl(image)) {
            throw new Error('安全预览未返回与所选画面尺寸匹配的真实 PNG 图片。')
          }
          if (!feature?.setScreenPreview?.(screenId, image, { width: currentScreen.width, height: currentScreen.height }, currentScreen.title)) {
            throw new Error('无法将安全 PNG 画面应用到标注画布。')
          }
          return { screenId, width: currentScreen.width, height: currentScreen.height }
        }

        async function addToDraft(document) {
          assertActive()
          if (!canDraft) throw new Error('当前工作区或会话不可核验，或宿主不支持 setDraft；标注未加入草稿。')
          if (!document || typeof document !== 'object' || !Array.isArray(document.annotations) || !document.annotations.length) {
            throw new TypeError('没有可加入草稿的结构化标注。')
          }
          const screenId = selectedId
          const screen = await validateScreen(screenId)
          if (selectedId !== screenId) throw new Error('画面已切换，标注未加入草稿。')
          if (!document.viewport || document.viewport.width !== screen.width || document.viewport.height !== screen.height) {
            throw new Error('画面尺寸已变化，标注未加入草稿。')
          }
          let serialized
          try { serialized = JSON.stringify(document) } catch (error) {
            throw new TypeError('结构化标注无法序列化，未加入草稿。', { cause: error })
          }
          if (typeof serialized !== 'string' || serialized.length > MAX_DRAFT_TEXT_LENGTH) {
            throw new RangeError('结构化标注超过 32,000 字符草稿上限，请减少标注后重试。')
          }
          const text = [
            '',
            '〔界面标注草稿｜尚未发送〕',
            `画面：${JSON.stringify(screen.title)}（${screen.id}）`,
            `画面尺寸：${screen.width} × ${screen.height} CSS 像素`,
            '坐标系：安全预览画面 CSS 像素；以下为结构化标注数据。',
            serialized,
            '请依据上述标注修改对应画面。这里只更新输入草稿，不是图片附件，也未自动发送。',
            '',
          ].join('\n')
          if (text.length > MAX_DRAFT_TEXT_LENGTH) throw new RangeError('标注草稿超过 32,000 字符上限，请减少标注后重试。')
          await checkpoint()
          assertActive()
          if (selectedId !== screenId) throw new Error('画面已切换，标注未加入草稿。')
          await chat.setDraft.call(chat, text, { sessionId: scope.sessionId, append: true })
          await checkpoint()
          assertActive()
          return { status: 'drafted', message: '结构化标注已追加到当前会话草稿；尚未发送。' }
        }

        const suppliedCallbacks = isRecord(source.callbacks) ? { ...source.callbacks } : {}
        delete suppliedCallbacks.onAddToConversation
        delete suppliedCallbacks.onAddAnnotationToConversation
        delete suppliedCallbacks.addAnnotationToConversation
        const panelContext = {
          ...source,
          callbacks: suppliedCallbacks,
          screens: [],
          screenId: '',
          viewport: undefined,
          previewImage: '',
          annotations: [],
          status: canReadScreens && canRender ? 'loading' : 'error',
          statusMessage: canReadScreens && canRender ? '正在读取安全预览画面' : '安全画面标注不可用：宿主未提供安全画面读取或 PNG 渲染能力。',
          draftUnavailableReason: canDraft ? '' : '当前工作区或会话不可核验，或宿主不支持 setDraft；标注不能加入草稿。',
          onSelectScreen: renderScreen,
          onAddToConversation: canDraft ? addToDraft : undefined,
        }
        delete panelContext.onAddAnnotationToConversation
        delete panelContext.addAnnotationToConversation
        delete panelContext.getExportScreens
        delete panelContext.renderPreviewPng
        delete panelContext.getPreviewSnapshot
        delete panelContext.getCurrentPreviewHtml
        delete panelContext.getCurrentPreviewSource
        delete panelContext.getSafePreview
        delete panelContext.getCurrentSafePreview
        delete panelContext.initialScreens
        delete panelContext.aicode

        try {
          const mounted = mountFeature(root, panelContext)
          feature = mounted
          featureCleanup = cleanupOf(mounted)
        } catch (error) {
          active = false
          throw error
        }

        const dispose = () => {
          if (!active) return
          active = false
          generation += 1
          renderController?.abort()
          featureCleanup()
        }

        void (async () => {
          if (!canReadScreens || !canRender) {
            feature?.setScreens?.([], '')
            feature?.setStatus?.('error', panelContext.statusMessage)
            return
          }
          try {
            await checkpoint()
            const screens = await readCurrentScreens()
            await checkpoint()
            if (!active) return
            if (!screens.length) {
              feature?.setScreens?.([], '')
              feature?.setStatus?.('error', '当前没有可标注的安全预览画面。')
              return
            }
            const selected = feature?.setScreens?.(screens, screens[0].id) || screens[0].id
            selectedId = selected
            await renderScreen(selected)
          } catch (error) {
            if (!active) return
            feature?.setStatus?.('error', `安全画面不可用：${messageForError(error)}`)
            feature?.setScreenError?.(selectedId, `安全画面不可用：${messageForError(error)}`)
          }
        })()
        return dispose
      },
    }
  }
}

export default createAnnotationPanelLoader
