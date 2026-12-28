const FRAME_DATA_URL = new URL('../assets/data/frames.json', import.meta.url)
const STORAGE_DIRECTORY = 'data://design-studio/frames'
const STORAGE_KIND = 'aicode-design-studio.frames'
const STORAGE_VERSION = 1
const MAX_SCOPE_LENGTH = 4096
const MAX_STORAGE_BYTES = 512 * 1024
const MAX_FRAME_COUNT = 500
const MAX_PREVIEW_LENGTH = 20_000_000
const MAX_STORED_PREVIEW_LENGTH = 400_000
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u
const FRAME_TYPES = new Set(['phone', 'phone-landscape', 'tablet-portrait', 'tablet-landscape', 'desktop'])
const PNG_DATA_URL = /^data:image\/png;base64,(?:[a-z\d+/]{4})*(?:[a-z\d+/]{2}==|[a-z\d+/]{3}=)?$/iu

function isRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function cleanText(value, fallback = '', maxLength = 512) {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback
  const result = String(value).trim().slice(0, maxLength)
  return CONTROL_CHARACTERS.test(result) ? fallback : result || fallback
}

function safeId(value) {
  const result = cleanText(value, '', 128)
  return /^[\w.:-]+$/u.test(result) ? result : ''
}

function safePng(value) {
  if (typeof value !== 'string' || value.length > MAX_PREVIEW_LENGTH || !PNG_DATA_URL.test(value)) return ''
  return value
}

function storablePng(value) {
  const preview = safePng(value)
  return preview.length <= MAX_STORED_PREVIEW_LENGTH ? preview : ''
}

function dimensionsOf(value) {
  let width = Number(value?.width)
  let height = Number(value?.height)
  if (Array.isArray(value?.size)) {
    width = Number(value.size[0])
    height = Number(value.size[1])
  } else if (isRecord(value?.size)) {
    width = Number(value.size.width ?? value.size.w)
    height = Number(value.size.height ?? value.size.h)
  }
  if (![width, height].every((side) => Number.isSafeInteger(side) && side >= 64 && side <= 8000)) return null
  return { width, height }
}

function typeFor(width, height, requested = '') {
  if (FRAME_TYPES.has(requested)) return requested
  if (width > 1024) return 'desktop'
  if (width <= 560 && height > width) return 'phone'
  if (width <= 560) return 'phone-landscape'
  return width >= height ? 'tablet-landscape' : 'tablet-portrait'
}

function normalizeFrame(value, index, { bundled = false } = {}) {
  if (!isRecord(value)) return null
  const id = safeId(value.id)
  const title = cleanText(value.title ?? value.name, '', 120)
  const size = dimensionsOf(value)
  if (!id || !title || !size) return null
  const type = typeFor(size.width, size.height, cleanText(value.type))
  const preview = safePng(value.preview)
  const description = cleanText(value.description, '', 2000)
  const positions = Array.isArray(value.positions)
    ? value.positions.slice(0, 20).map((item) => cleanText(item, '', 120)).filter(Boolean)
    : []
  return {
    id,
    title,
    name: title,
    description,
    type,
    width: size.width,
    height: size.height,
    size,
    positions,
    preview,
    version: cleanText(value.version, '', 80),
    locked: bundled || value.locked === true,
    builtIn: bundled || value.builtIn === true,
    canRename: !bundled && value.canRename !== false,
    canDelete: !bundled && value.canDelete !== false,
  }
}

function framesFromBundle(value) {
  if (!isRecord(value) || !Array.isArray(value.frames)) throw new TypeError('随包外框清单无效。')
  const frames = []
  for (const group of value.frames.slice(0, MAX_FRAME_COUNT)) {
    if (!isRecord(group) || !Array.isArray(group.frames)) continue
    const groupSize = dimensionsOf({ size: group.size })
    if (!groupSize) continue
    for (const item of group.frames) {
      if (!isRecord(item)) continue
      const title = cleanText(item.name ?? item.title, '', 120)
      const itemId = safeId(item.id)
      if (!title || !itemId) continue
      const frame = normalizeFrame({
        id: `bundled-${safeId(group.id) || 'frame'}-${itemId}`,
        title,
        description: item.desc ?? group.desc ?? '',
        type: typeFor(groupSize.width, groupSize.height),
        size: groupSize,
        positions: [title],
      }, frames.length, { bundled: true })
      if (frame) frames.push(frame)
      if (frames.length >= MAX_FRAME_COUNT) break
    }
    if (frames.length >= MAX_FRAME_COUNT) break
  }
  return frames
}

async function loadBundledFrameData(fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') throw new Error('当前容器没有提供读取随包外框清单的 fetch 能力。')
  const response = await fetchImpl(FRAME_DATA_URL.href, { credentials: 'same-origin' })
  if (!response?.ok) throw new Error(`读取随包外框清单失败（${response?.status ?? 'unknown'}）。`)
  return response.json()
}

function storageScope(context) {
  const workspace = context?.workspace
  const contextKey = context?.contextKey
  if (typeof workspace !== 'string' || !workspace.startsWith('/') || workspace.length > MAX_SCOPE_LENGTH
    || typeof contextKey !== 'string' || !contextKey.trim() || contextKey.length > MAX_SCOPE_LENGTH
    || CONTROL_CHARACTERS.test(workspace) || CONTROL_CHARACTERS.test(contextKey)) return null
  return { workspace, contextKey }
}

function canStoreFrames(context, cryptoImpl) {
  const fs = context?.aicode?.fs
  return !!storageScope(context)
    && typeof context?.aicode?.context === 'function'
    && typeof fs?.stat === 'function'
    && typeof fs?.read === 'function'
    && typeof fs?.mkdir === 'function'
    && typeof fs?.write === 'function'
    && typeof cryptoImpl?.subtle?.digest === 'function'
}

function sameScope(left, right) {
  return !!left && !!right && left.workspace === right.workspace && left.contextKey === right.contextKey
}

function assertActive(isActive) {
  if (!isActive()) throw new Error('画框面板已卸载，操作已停止。')
}

function isNotFound(error) {
  return error?.code === 'NOT_FOUND' || error?.code === 'ENOENT' || error?.name === 'NotFoundError'
}

function byteLength(value) {
  return new TextEncoder().encode(value).byteLength
}

function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function cleanupOf(value) {
  if (typeof value === 'function') return value
  if (value && typeof value.unsubscribe === 'function') return () => value.unsubscribe()
  if (value && typeof value.dispose === 'function') return () => value.dispose()
  if (value && typeof value.unmount === 'function') return () => value.unmount()
  return () => {}
}

function suppliedCallback(context, names) {
  for (const source of [context?.callbacks, context?.actions, context?.io, context]) {
    if (!isRecord(source)) continue
    for (const name of names) if (typeof source[name] === 'function') return source[name].bind(source)
  }
  return null
}

function createScopedStorage(context, { isActive, cryptoImpl }) {
  const scope = storageScope(context)
  if (!scope || !canStoreFrames(context, cryptoImpl)) return null
  const bridge = context.aicode
  const fs = bridge.fs

  async function checkpoint() {
    assertActive(isActive)
    let current
    try {
      current = storageScope(await bridge.context.call(bridge))
    } catch (error) {
      assertActive(isActive)
      throw new Error('无法核验当前 workspace 上下文，画框存储操作已停止。', { cause: error })
    }
    assertActive(isActive)
    if (!sameScope(scope, current)) throw new Error('当前 workspace 上下文已变化，画框存储操作已停止。')
  }

  async function perform(operation) {
    await checkpoint()
    let value
    let failed = false
    let failure
    try {
      value = await operation()
    } catch (error) {
      failed = true
      failure = error
    }
    await checkpoint()
    if (failed) throw failure
    return value
  }

  async function path() {
    const input = new TextEncoder().encode(JSON.stringify([scope.workspace, scope.contextKey]))
    const digest = await perform(() => cryptoImpl.subtle.digest('SHA-256', input))
    const bytes = new Uint8Array(digest)
    if (bytes.byteLength !== 32) throw new Error('WebCrypto 未返回有效的 SHA-256 摘要。')
    return `${STORAGE_DIRECTORY}/${hex(bytes)}.json`
  }

  function normalizeStoredFrames(value) {
    if (!Array.isArray(value) || value.length > MAX_FRAME_COUNT) throw new TypeError('个人外框列表无效。')
    const seen = new Set()
    return value.map((item, index) => {
      const frame = normalizeFrame(item, index)
      if (!frame || frame.builtIn) throw new TypeError('个人外框记录无效。')
      if (seen.has(frame.id)) throw new TypeError('个人外框 ID 重复。')
      seen.add(frame.id)
      return frame
    })
  }

  async function load() {
    const file = await path()
    let stat
    try {
      stat = await perform(() => fs.stat.call(fs, file, { contextKey: scope.contextKey }))
    } catch (error) {
      if (isNotFound(error)) return []
      throw error
    }
    if (!isRecord(stat) || typeof stat.exists !== 'boolean') throw new Error('宿主未返回有效的个人外框文件状态。')
    if (!stat.exists) return []
    if (typeof stat.size === 'number' && stat.size > MAX_STORAGE_BYTES) throw new RangeError('个人外框文件超过 512 KiB 读取上限。')
    let result
    try {
      result = await perform(() => fs.read.call(fs, file, {
        contextKey: scope.contextKey,
        encoding: 'utf8',
        maxBytes: MAX_STORAGE_BYTES,
      }))
    } catch (error) {
      if (isNotFound(error)) return []
      throw error
    }
    const content = typeof result === 'string' ? result : isRecord(result) ? result.content : null
    if (typeof content !== 'string') throw new TypeError('宿主未返回个人外框文本。')
    if (byteLength(content) > MAX_STORAGE_BYTES) throw new RangeError('个人外框文件超过 512 KiB 读取上限。')
    let envelope
    try { envelope = JSON.parse(content) } catch (error) { throw new TypeError('个人外框文件不是有效 JSON。', { cause: error }) }
    if (!isRecord(envelope) || envelope.kind !== STORAGE_KIND || envelope.version !== STORAGE_VERSION
      || !isRecord(envelope.scope) || !sameScope(scope, envelope.scope)) {
      throw new Error('个人外框文件类型、版本或 workspace scope 不匹配，已拒绝读取。')
    }
    return normalizeStoredFrames(envelope.frames)
  }

  async function save(frames) {
    const normalized = normalizeStoredFrames(frames)
    const content = JSON.stringify({ kind: STORAGE_KIND, version: STORAGE_VERSION, scope, frames: normalized })
    if (byteLength(content) > MAX_STORAGE_BYTES) throw new RangeError('个人外框序列化内容超过 512 KiB。')
    const file = await path()
    await perform(() => fs.mkdir.call(fs, STORAGE_DIRECTORY, { contextKey: scope.contextKey }))
    let failed = false
    let failure
    try {
      await fs.write.call(fs, file, content, { contextKey: scope.contextKey })
    } catch (error) {
      failed = true
      failure = error
    }
    try { await checkpoint() } catch (error) {
      throw new Error('保存请求已执行，但画框面板已卸载或 workspace 上下文无法核对；请在原上下文核对保存结果。', { cause: error })
    }
    if (failed) throw failure
    return normalized
  }

  return Object.freeze({ load, save })
}

function screenList(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  return value.slice(0, 200).flatMap((screen) => {
    if (!isRecord(screen)) return []
    const id = safeId(screen.id)
    const title = cleanText(screen.title, '', 120)
    const size = dimensionsOf(screen)
    if (!id || !title || !size || seen.has(id)) return []
    seen.add(id)
    return [{ id, title, ...size, type: typeFor(size.width, size.height, cleanText(screen.type)) }]
  })
}

function focusedScreenId(context) {
  let state = null
  try {
    if (typeof context?.designStore?.getState === 'function') state = context.designStore.getState()
    else if (typeof context?.getState === 'function') state = context.getState()
  } catch {}
  return safeId(state?.focusedId ?? context?.focusedId)
}

function customFrameFromScreen(screen, preview, name, type) {
  return {
    id: `personal-${Date.now().toString(36)}-${(++customFrameSequence).toString(36)}`,
    title: cleanText(name, screen.title, 120),
    description: `根据当前页面“${screen.title}”保存的本机外框。`,
    type: typeFor(screen.width, screen.height, type),
    width: screen.width,
    height: screen.height,
    size: { width: screen.width, height: screen.height },
    positions: ['当前页面'],
    preview: storablePng(preview),
    version: '本机',
    locked: false,
    builtIn: false,
    canRename: true,
    canDelete: true,
  }
}

let customFrameSequence = 0

export function createFramesPanelLoader({
  loadModule = () => import('../features/frames-ui/index.mjs'),
  loadBundledFrames = () => loadBundledFrameData(),
  cryptoImpl = globalThis.crypto,
} = {}) {
  return async () => {
    const module = await loadModule()
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('The frames panel requires a frames-ui mount export.')

    return {
      mount(root, context = {}) {
        let disposed = false
        let bundlePromise = null
        let frameLoadPromise = null
        let framesStatus = 'loading'
        let framesError = ''
        let bundledFrames = []
        let personalFrames = []
        let storageError = ''
        let previewError = ''
        let currentScreen = null
        let latestFocusedId = focusedScreenId(context)
        let screenRequest = 0
        let screenController = null
        let stopSourceSubscription = () => {}
        let sourceSubscribed = false
        const subscribers = new Set()
        const storage = createScopedStorage(context, { isActive: () => !disposed, cryptoImpl })
        const suppliedLoad = suppliedCallback(context, ['loadFrames', 'listFrames', 'getFrames', 'loadFrameLibrary', 'onLoadFrames', 'getFrameLibrary', 'onListFrames'])
        const suppliedSave = suppliedCallback(context, ['onSaveFrame', 'saveFrame', 'saveCurrentScreen', 'onSaveCurrentScreen', 'onSaveCurrentFrame', 'saveCurrentFrame'])
        const suppliedRename = suppliedCallback(context, ['onRenameFrame', 'renameFrame', 'updateFrameName', 'onRename'])
        const suppliedDelete = suppliedCallback(context, ['onDeleteFrame', 'deleteFrame', 'removeFrame', 'onDelete', 'remove'])
        const suppliedGetScreen = suppliedCallback(context, ['getCurrentScreen', 'readCurrentScreen', 'loadCurrentScreen', 'onGetCurrentScreen', 'getScreen', 'getPreviewSource'])

        const snapshot = () => ({
          status: framesStatus,
          error: framesError,
          frames: [...bundledFrames, ...personalFrames],
          currentScreen,
          storageError,
          previewError,
        })
        const notify = () => {
          if (disposed) return
          const value = snapshot()
          for (const listener of [...subscribers]) {
            try { listener(value) } catch {}
          }
        }
        const setStorageError = (error) => {
          storageError = error instanceof Error ? error.message : cleanText(error, '个人外框存储不可用。')
          if (typeof context.onStorageError === 'function') {
            try { context.onStorageError(error) } catch {}
          }
        }

        async function loadFrames() {
          if (suppliedLoad) return suppliedLoad()
          if (frameLoadPromise) return frameLoadPromise
          framesStatus = 'loading'
          framesError = ''
          notify()
          frameLoadPromise = (async () => {
            try {
              bundlePromise ||= Promise.resolve().then(() => loadBundledFrames())
              const rawBundle = await bundlePromise
              if (disposed) throw new Error('画框面板已卸载。')
              bundledFrames = framesFromBundle(rawBundle)
              if (storage) {
                try { personalFrames = await storage.load() } catch (error) {
                  personalFrames = []
                  if (!disposed) setStorageError(error)
                }
              } else {
                personalFrames = []
                if (!storageError) storageError = '宿主没有提供按 workspace 隔离的本机私有存储；随包外框仍可浏览。'
              }
              if (disposed) throw new Error('画框面板已卸载。')
              framesStatus = 'ready'
              framesError = ''
              notify()
              return { frames: [...bundledFrames, ...personalFrames], status: 'ready', storageError }
            } catch (error) {
              frameLoadPromise = null
              bundlePromise = null
              if (!disposed) {
                framesStatus = 'error'
                framesError = error instanceof Error ? error.message : '读取外框库失败。'
                notify()
              }
              throw error
            }
          })()
          return frameLoadPromise
        }

        async function refreshCurrentScreen() {
          const requestId = ++screenRequest
          screenController?.abort()
          screenController = typeof AbortController === 'function' ? new AbortController() : null
          const signal = screenController?.signal
          previewError = ''
          currentScreen = null
          notify()
          try {
            let screens
            if (suppliedGetScreen) {
              const supplied = await suppliedGetScreen()
              if (disposed || requestId !== screenRequest) return null
              const safe = screenList(Array.isArray(supplied) ? supplied : [supplied])
              screens = safe
            } else if (typeof context.getExportScreens === 'function') {
              const result = await context.getExportScreens.call(context)
              if (disposed || requestId !== screenRequest) return null
              screens = screenList(result)
            } else {
              currentScreen = null
              notify()
              return null
            }
            if (!screens.length) {
              currentScreen = null
              previewError = '当前页面没有可导出的安全预览。'
              notify()
              return null
            }
            const selectedId = latestFocusedId || focusedScreenId(context)
            const screen = screens.find((item) => item.id === selectedId) || screens[0]
            let preview = ''
            if (typeof context.renderPreviewPng === 'function') {
              const result = await context.renderPreviewPng.call(context, screen.id, signal)
              if (disposed || requestId !== screenRequest || signal?.aborted) return null
              preview = safePng(result)
              if (!preview) previewError = '页面预览未返回有效 PNG；可继续保存尺寸信息，但不显示截图。'
            } else {
              previewError = '宿主没有提供 PNG 预览能力；可继续管理外框尺寸。'
            }
            if (disposed || requestId !== screenRequest || signal?.aborted) return null
            currentScreen = {
              id: screen.id,
              title: screen.title,
              width: screen.width,
              height: screen.height,
              type: screen.type,
              source: `export-screen:${screen.id}`,
              preview,
            }
            notify()
            return currentScreen
          } catch (error) {
            if (disposed || requestId !== screenRequest || signal?.aborted) return null
            previewError = error instanceof Error ? error.message : '读取当前页面预览失败。'
            currentScreen = null
            notify()
            if (typeof context.onPreviewError === 'function') {
              try { context.onPreviewError(error) } catch {}
            }
            return null
          }
        }

        async function resolveCurrentScreen() {
          if (!currentScreen) await refreshCurrentScreen()
          return disposed ? null : currentScreen
        }

        function startSourceSubscription() {
          if (sourceSubscribed) return
          sourceSubscribed = true
          const sourceSubscribe = typeof context.subscribe === 'function'
            ? context.subscribe.bind(context)
            : typeof context.designStore?.subscribe === 'function' ? context.designStore.subscribe.bind(context.designStore) : null
          if (sourceSubscribe) {
            try {
              stopSourceSubscription = cleanupOf(sourceSubscribe((next) => {
                if (disposed) return
                if (isRecord(next) && Object.hasOwn(next, 'focusedId')) latestFocusedId = safeId(next.focusedId)
                else latestFocusedId = focusedScreenId(context)
                void refreshCurrentScreen()
              }))
            } catch (error) {
              previewError = error instanceof Error ? error.message : '订阅当前页面失败。'
            }
          }
          void refreshCurrentScreen()
        }

        const callbacks = isRecord(context.callbacks) ? { ...context.callbacks } : {}
        if (!suppliedLoad) callbacks.loadFrames = loadFrames
        if (!suppliedSave && storage) callbacks.onSaveFrame = async (payload = {}) => {
          if (disposed) throw new Error('画框面板已卸载，不能保存个人外框。')
          const screen = await resolveCurrentScreen()
          if (!screen) throw new Error('当前页面不可用，未保存个人外框。')
          const name = cleanText(payload.name, screen.title, 120)
          const requestedPreview = safePng(payload.preview || screen.preview)
          previewError = requestedPreview && !storablePng(requestedPreview)
            ? 'PNG 预览超过本机画框大小限制；已保留名称与尺寸，不保存截图。'
            : ''
          const frame = customFrameFromScreen(screen, requestedPreview, name, cleanText(payload.type))
          const next = [...personalFrames, frame]
          personalFrames = await storage.save(next)
          storageError = ''
          notify()
          return { frame }
        }
        if (!suppliedRename && storage) callbacks.onRenameFrame = async (payload = {}) => {
          if (disposed) throw new Error('画框面板已卸载，不能重命名个人外框。')
          const id = safeId(payload.id)
          const name = cleanText(payload.name, '', 120)
          if (!id || !name) throw new TypeError('个人外框 ID 或名称无效。')
          const index = personalFrames.findIndex((frame) => frame.id === id)
          if (index < 0) throw new Error('只能重命名本机个人外框。')
          const next = [...personalFrames]
          next[index] = { ...next[index], title: name, name }
          personalFrames = await storage.save(next)
          notify()
          return { frame: personalFrames[index] }
        }
        if (!suppliedDelete && storage) callbacks.onDeleteFrame = async (payload = {}) => {
          if (disposed) throw new Error('画框面板已卸载，不能删除个人外框。')
          const id = safeId(payload.id)
          if (!id) throw new TypeError('个人外框 ID 无效。')
          if (!personalFrames.some((frame) => frame.id === id)) throw new Error('只能删除本机个人外框。')
          personalFrames = await storage.save(personalFrames.filter((frame) => frame.id !== id))
          notify()
          return { frames: [...bundledFrames, ...personalFrames] }
        }
        if (!suppliedGetScreen) callbacks.getCurrentScreen = resolveCurrentScreen

        const panelContext = {
          ...context,
          callbacks,
          getState: snapshot,
          loadFrames: suppliedLoad || loadFrames,
          getCurrentScreen: suppliedGetScreen || resolveCurrentScreen,
          subscribe(listener) {
            if (typeof listener !== 'function') throw new TypeError('Frames-panel subscriber must be a function.')
            if (disposed) return () => {}
            subscribers.add(listener)
            let active = true
            const stop = () => {
              if (!active) return
              active = false
              subscribers.delete(listener)
            }
            listener(snapshot())
            void loadFrames().then(() => {
              if (!disposed && active) listener(snapshot())
            }).catch((error) => {
              if (!disposed && active) listener({ ...snapshot(), status: 'error', error: error instanceof Error ? error.message : '读取外框库失败。' })
            })
            startSourceSubscription()
            return stop
          },
        }

        let featureCleanup
        try {
          featureCleanup = cleanupOf(mountFeature(root, panelContext))
        } catch (error) {
          disposed = true
          screenController?.abort()
          stopSourceSubscription()
          subscribers.clear()
          throw error
        }
        void loadFrames().catch(() => {})
        startSourceSubscription()

        return () => {
          if (disposed) return
          disposed = true
          screenRequest += 1
          screenController?.abort()
          screenController = null
          try {
            featureCleanup()
          } finally {
            stopSourceSubscription()
            subscribers.clear()
          }
        }
      },
    }
  }
}

export default createFramesPanelLoader
