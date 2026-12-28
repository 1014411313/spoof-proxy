import { createHtmlExport } from '../export/html-document.mjs'

const MAX_SCOPE_LENGTH = 4096
const MAX_HISTORY_COUNT = 12
const MAX_HTML_BYTES = 256 * 1024
const MAX_STORAGE_BYTES = 512 * 1024
const STORAGE_DIRECTORY = 'data://design-studio/version-history'
const ENVELOPE_KIND = 'aicode-design-studio.version-history'
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/u
const SAVE_CALLBACKS = ['onSaveVersion', 'saveVersion', 'onSaveSnapshot', 'saveSnapshot']
const RESTORE_COPY_CALLBACKS = ['onRestoreAsCopy', 'restoreAsCopy', 'onRestoreVersionAsCopy', 'restoreVersionAsCopy']
const HISTORY_CALLBACKS = ['getState', 'loadHistory', 'getHistory', 'getVersions']

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function callbackFrom(context, names) {
  const sources = [context?.callbacks, context?.actions, context]
  for (const source of sources) {
    if (!isRecord(source)) continue
    for (const name of names) {
      if (typeof source[name] === 'function') return source[name].bind(source)
    }
  }
  return null
}

function scopeFrom(context) {
  const workspace = context?.workspace
  const contextKey = context?.contextKey
  if (typeof workspace !== 'string' || !workspace.startsWith('/') || workspace.length > MAX_SCOPE_LENGTH
    || typeof contextKey !== 'string' || !contextKey.trim() || contextKey.length > MAX_SCOPE_LENGTH
    || CONTROL_CHARACTERS.test(workspace) || CONTROL_CHARACTERS.test(contextKey)) return null
  return { workspace, contextKey }
}

function sameScope(left, right) {
  return !!left && !!right && left.workspace === right.workspace && left.contextKey === right.contextKey
}

function hasStorageCapabilities(context, cryptoImpl) {
  return !!scopeFrom(context)
    && typeof context?.aicode?.context === 'function'
    && typeof context?.aicode?.fs?.stat === 'function'
    && typeof context?.aicode?.fs?.read === 'function'
    && typeof context?.aicode?.fs?.mkdir === 'function'
    && typeof context?.aicode?.fs?.write === 'function'
    && typeof cryptoImpl?.subtle?.digest === 'function'
}

function assertActive(isActive) {
  if (!isActive()) throw new Error('版本历史面板已卸载，操作已停止。')
}

function isNotFound(error) {
  return error?.code === 'NOT_FOUND' || error?.code === 'ENOENT' || error?.name === 'NotFoundError'
}

function utf8Bytes(value) {
  return new TextEncoder().encode(value).byteLength
}

function toHex(bytes) {
  let result = ''
  for (const byte of bytes) result += byte.toString(16).padStart(2, '0')
  return result
}

function readText(value) {
  if (typeof value === 'string') return value
  if (isRecord(value) && typeof value.content === 'string') return value.content
  throw new TypeError('宿主未返回版本历史文本内容。')
}

function cleanLabel(value, fallback) {
  if (typeof value !== 'string') return fallback
  const cleaned = value.replace(CONTROL_CHARACTERS, ' ').trim().slice(0, 100)
  return cleaned || fallback
}

function normalizeSnapshot(value) {
  if (!isRecord(value) || typeof value.id !== 'string' || !SAFE_ID.test(value.id)
    || !Number.isFinite(value.createdAt) || value.createdAt < 0
    || typeof value.title !== 'string' || value.title.length > 100
    || typeof value.summary !== 'string' || value.summary.length > 160
    || typeof value.html !== 'string' || value.html.includes('\0')) {
    throw new TypeError('版本历史快照记录无效。')
  }
  const bytes = utf8Bytes(value.html)
  if (bytes < 1 || bytes > MAX_HTML_BYTES) throw new RangeError('安全 HTML 快照必须在 1 到 256 KiB 之间。')
  return {
    id: value.id,
    createdAt: value.createdAt,
    title: cleanLabel(value.title, '安全预览快照'),
    summary: cleanLabel(value.summary, `可信预览安全快照 · ${bytes} 字节`),
    html: value.html,
  }
}

function exactKeys(value, keys, name) {
  if (!isRecord(value) || Reflect.ownKeys(value).length !== keys.length
    || Reflect.ownKeys(value).some((key) => typeof key !== 'string' || !keys.includes(key))) {
    throw new TypeError(`${name}字段无效。`)
  }
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError(`${name}必须只包含数据属性。`)
  }
}

export function canStoreVersionHistory(context, cryptoImpl = globalThis.crypto) {
  try {
    return hasStorageCapabilities(context, cryptoImpl)
  } catch {
    return false
  }
}

export function createVersionHistoryStorage(context, { isActive = () => true, cryptoImpl = globalThis.crypto, now = Date.now, createId } = {}) {
  if (!hasStorageCapabilities(context, cryptoImpl)) {
    throw new Error('版本历史私有存储不可用：需要有效 workspace/contextKey、宿主 context/fs 能力和 WebCrypto SHA-256。')
  }
  if (typeof isActive !== 'function' || typeof now !== 'function') throw new TypeError('版本历史存储回调无效。')
  const scope = scopeFrom(context)
  const bridge = context.aicode
  const fs = bridge.fs
  let idCounter = 0

  async function checkpoint() {
    assertActive(isActive)
    let current
    try {
      current = scopeFrom(await bridge.context.call(bridge))
    } catch (error) {
      assertActive(isActive)
      throw new Error('无法核验当前 workspace 上下文，版本历史操作已停止。', { cause: error })
    }
    assertActive(isActive)
    if (!sameScope(scope, current)) throw new Error('当前 workspace 上下文已变化，版本历史操作已停止。')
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

  async function pathForScope() {
    const input = new TextEncoder().encode(JSON.stringify([scope.workspace, scope.contextKey]))
    const digest = await perform(() => cryptoImpl.subtle.digest('SHA-256', input))
    const bytes = new Uint8Array(digest)
    if (bytes.byteLength !== 32) throw new Error('WebCrypto 未返回有效的 SHA-256 摘要。')
    return `${STORAGE_DIRECTORY}/${toHex(bytes)}.json`
  }

  function makeId() {
    idCounter += 1
    const candidate = typeof createId === 'function'
      ? createId()
      : typeof cryptoImpl.randomUUID === 'function'
        ? cryptoImpl.randomUUID().replace(/-/gu, '')
        : `${Number(now()).toString(36)}${idCounter.toString(36)}`
    const value = String(candidate || '').replace(/[^A-Za-z0-9._~-]/gu, '').slice(0, 128)
    return SAFE_ID.test(value) ? value : `snapshot-${Number(now()).toString(36)}-${idCounter.toString(36)}`
  }

  async function readAll() {
    const path = await pathForScope()
    let stat
    try {
      stat = await perform(() => fs.stat.call(fs, path, { contextKey: scope.contextKey }))
    } catch (error) {
      if (isNotFound(error)) return []
      throw error
    }
    if (!isRecord(stat) || typeof stat.exists !== 'boolean') throw new Error('宿主未返回有效的版本历史文件状态。')
    if (!stat.exists) return []
    if (typeof stat.size === 'number' && stat.size > MAX_STORAGE_BYTES) throw new RangeError('版本历史文件超过 512 KiB 宿主读取上限。')
    let result
    try {
      result = await perform(() => fs.read.call(fs, path, { contextKey: scope.contextKey, encoding: 'utf8', maxBytes: MAX_STORAGE_BYTES }))
    } catch (error) {
      if (isNotFound(error)) return []
      throw error
    }
    const content = readText(result)
    if (utf8Bytes(content) > MAX_STORAGE_BYTES) throw new RangeError('版本历史文件超过 512 KiB 宿主读取上限。')
    let envelope
    try {
      envelope = JSON.parse(content)
    } catch (error) {
      throw new TypeError('版本历史文件不是有效 JSON。', { cause: error })
    }
    exactKeys(envelope, ['kind', 'version', 'scope', 'snapshots'], '版本历史 envelope')
    if (envelope.kind !== ENVELOPE_KIND || envelope.version !== 1) throw new TypeError('版本历史文件类型或版本不受支持。')
    exactKeys(envelope.scope, ['workspace', 'contextKey'], '版本历史 scope')
    if (!sameScope(scope, envelope.scope)) throw new Error('版本历史文件 scope 不匹配，已拒绝读取。')
    if (!Array.isArray(envelope.snapshots) || envelope.snapshots.length > MAX_HISTORY_COUNT) throw new TypeError('版本历史快照数量无效。')
    const snapshots = envelope.snapshots.map(normalizeSnapshot)
    const ids = new Set()
    for (const snapshot of snapshots) {
      if (ids.has(snapshot.id)) throw new TypeError('版本历史快照 ID 重复。')
      ids.add(snapshot.id)
    }
    return snapshots
  }

  async function writeAll(snapshots) {
    const path = await pathForScope()
    let accepted = []
    let content = ''
    for (const snapshot of snapshots.slice(0, MAX_HISTORY_COUNT)) {
      const next = [...accepted, normalizeSnapshot(snapshot)]
      const candidate = JSON.stringify({ kind: ENVELOPE_KIND, version: 1, scope, snapshots: next })
      if (utf8Bytes(candidate) > MAX_STORAGE_BYTES) break
      accepted = next
      content = candidate
    }
    if (!accepted.length && snapshots.length) throw new RangeError('新安全快照超过版本历史总容量，未保存。')
    if (!content) content = JSON.stringify({ kind: ENVELOPE_KIND, version: 1, scope, snapshots: [] })
    await perform(() => fs.mkdir.call(fs, STORAGE_DIRECTORY, { contextKey: scope.contextKey }))
    await perform(() => fs.write.call(fs, path, content, { contextKey: scope.contextKey }))
    return accepted
  }

  async function save(html) {
    if (typeof html !== 'string' || !html.trim() || html.includes('\0')) throw new TypeError('当前可信预览没有可保存的安全 HTML 内容。')
    const bytes = utf8Bytes(html)
    if (bytes > MAX_HTML_BYTES) throw new RangeError('当前安全预览超过 256 KiB 单快照上限，未保存。')
    const createdAt = Number(now())
    if (!Number.isFinite(createdAt) || createdAt < 0 || !Number.isFinite(new Date(createdAt).getTime())) {
      throw new TypeError('当前时间无效，未保存版本历史。')
    }
    const record = normalizeSnapshot({
      id: makeId(),
      createdAt,
      title: `安全预览快照 ${new Date(createdAt).toISOString()}`,
      summary: `可信预览安全快照 · ${bytes} 字节`,
      html,
    })
    const previous = await readAll()
    const accepted = await writeAll([record, ...previous])
    return accepted
  }

  return Object.freeze({ load: readAll, save })
}

function stripTransientContent(html) {
  const tags = /<!--(?:-?>|[\s\S]*?(?:--!?>|$))|<([a-z][^\t\n\f\r />]*)/gi
  const attributes = /[\t\n\f\r ]*(?:(>)|[=/]|([^\t\n\f\r =/>]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\t\n\f\r >]*))?)/y
  let output = ''
  let cursor = 0
  let tag
  while ((tag = tags.exec(html))) {
    if (!tag[1]) continue
    const name = tag[1].toLowerCase()
    attributes.lastIndex = tags.lastIndex
    let attribute
    while ((attribute = attributes.exec(html)) && !attribute[1]) {
      const key = attribute[2]?.toLowerCase()
      if ((name === 'input' && (key === 'value' || key === 'checked')) || (name === 'option' && key === 'selected')) {
        output += html.slice(cursor, attribute.index)
        cursor = attributes.lastIndex
      }
    }
    tags.lastIndex = attribute ? attributes.lastIndex : html.length
    if (!['script', 'textarea', 'style', 'title'].includes(name)) continue
    const openingEnd = tags.lastIndex
    const closing = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])[^>]*>`, 'gi')
    closing.lastIndex = openingEnd
    tags.lastIndex = closing.exec(html) ? closing.lastIndex : html.length
    if (name === 'style' || name === 'title') continue
    if (name === 'textarea') output += html.slice(cursor, openingEnd) + '</textarea>'
    else output += html.slice(cursor, tag.index)
    cursor = tags.lastIndex
  }
  return output + html.slice(cursor)
}

function mergeHistory(value, snapshots) {
  const base = Array.isArray(value) ? { versions: value } : isRecord(value) ? value : {}
  const versions = Array.isArray(base.versions) ? base.versions : Array.isArray(base.items) ? base.items : Array.isArray(base.history) ? base.history : []
  const merged = []
  const ids = new Set()
  for (const entry of [...snapshots, ...versions]) {
    const id = isRecord(entry) ? entry.id ?? entry.versionId ?? entry.key ?? entry.n ?? entry.version ?? entry.revision : null
    const key = id === null || id === undefined ? null : String(id)
    if (key !== null && ids.has(key)) continue
    if (key !== null) ids.add(key)
    merged.push(entry)
  }
  return { ...base, status: merged.length ? 'ready' : 'empty', versions: merged }
}

function safePreviewGetter(context) {
  const getSafePreview = callbackFrom(context, ['getSafePreview', 'getCurrentSafePreview'])
  if (getSafePreview) return async () => {
    const value = await getSafePreview()
    if (typeof value === 'string') return value
    if (isRecord(value) && value.sanitized === true && typeof value.srcdoc === 'string') return value.srcdoc
    if (isRecord(value) && value.safe === true && typeof value.html === 'string') return value.html
    throw new Error('当前 getSafePreview 未返回可核验的安全 HTML 快照。')
  }
  const getCurrentHtml = callbackFrom(context, ['getCurrentPreviewHtml'])
  if (getCurrentHtml) return async () => {
    const html = await getCurrentHtml()
    if (typeof html !== 'string') throw new Error('当前可信预览没有返回安全 HTML 内容。')
    return html
  }
  const getScreens = callbackFrom(context, ['getExportScreens'])
  if (getScreens) return async () => {
    const screens = await getScreens()
    if (!Array.isArray(screens) || screens.length !== 1 || typeof screens[0]?.html !== 'string') {
      throw new Error('当前导出回调未提供唯一的可信预览 HTML。')
    }
    return screens[0].html
  }
  return null
}

function explicitCallbackPresent(context, names) {
  return !!callbackFrom(context, names)
}

function cleanupOf(value) {
  if (typeof value === 'function') return value
  if (value && typeof value.unsubscribe === 'function') return () => value.unsubscribe()
  if (value && typeof value.dispose === 'function') return () => value.dispose()
  if (value && typeof value.unmount === 'function') return () => value.unmount()
  return () => {}
}

export function createHistoryPanelLoader({
  loadModule = () => import('../features/history/index.js'),
  createExportWriter,
  cryptoImpl = globalThis.crypto,
  now = Date.now,
  createId,
} = {}) {
  return async () => {
    const module = await loadModule()
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('The history panel requires a history mount export.')
    return {
      mount(root, context = {}) {
        let active = true
        const initialContext = isRecord(context) ? context : {}
        const callbacks = isRecord(initialContext.callbacks) ? { ...initialContext.callbacks } : {}
        const panelContext = { ...initialContext, callbacks }
        const safePreview = safePreviewGetter(initialContext)
        const explicitHistory = callbackFrom(initialContext, HISTORY_CALLBACKS)
        const hasStorage = canStoreVersionHistory(initialContext, cryptoImpl)
        let storage = null
        if (hasStorage) {
          try {
            storage = createVersionHistoryStorage(initialContext, { isActive: () => active, cryptoImpl, now, createId })
          } catch {}
        }
        const saveReason = !storage
          ? '宿主未提供有效 workspace/contextKey、data:// 私有存储或 WebCrypto；无法保存本地快照。'
          : !safePreview
            ? '当前上下文没有 getSafePreview、getCurrentPreviewHtml 或唯一的安全导出预览回调。'
            : ''
        const explicitSave = explicitCallbackPresent(initialContext, SAVE_CALLBACKS)
        if (!explicitSave && storage && safePreview) {
          panelContext.callbacks.onSaveVersion = async () => {
            if (!active) throw new Error('版本历史面板已卸载，未保存快照。')
            const html = await safePreview()
            if (!active) throw new Error('版本历史面板已卸载，未保存快照。')
            const confirmedHtml = await safePreview()
            if (!active) throw new Error('版本历史面板已卸载，未保存快照。')
            if (html !== confirmedHtml) throw new Error('当前可信预览在保存期间发生变化，未保存快照；请重试。')
            const snapshots = await storage.save(stripTransientContent(confirmedHtml))
            return mergeHistory(explicitHistory ? await explicitHistory() : null, snapshots)
          }
        }

        if (explicitHistory && storage) {
          panelContext.getState = async () => mergeHistory(await explicitHistory(), await storage.load())
          const explicitSubscribe = callbackFrom(initialContext, ['subscribe'])
          if (explicitSubscribe) {
            panelContext.subscribe = (listener) => explicitSubscribe((next) => {
              void storage.load().then((snapshots) => {
                if (active) listener(mergeHistory(next, snapshots))
              })
            })
          }
        } else if (!explicitHistory && storage) {
          panelContext.loadHistory = async () => {
            const snapshots = await storage.load()
            return { status: snapshots.length ? 'ready' : 'empty', versions: snapshots }
          }
        }

        const explicitRestore = explicitCallbackPresent(initialContext, RESTORE_COPY_CALLBACKS)
        let writer = null
        if (!explicitRestore && storage && typeof createExportWriter === 'function') {
          try {
            writer = createExportWriter(initialContext, () => active)
          } catch {}
        }
        if (!explicitRestore && writer && typeof writer.save === 'function') {
          panelContext.callbacks.onRestoreAsCopy = async (request = {}) => {
            if (!active) throw new Error('版本历史面板已卸载，未恢复文件。')
            const versionId = typeof request.versionId === 'string' ? request.versionId : request.version?.id
            if (typeof versionId !== 'string' || !SAFE_ID.test(versionId)) throw new TypeError('恢复请求没有有效的快照 ID。')
            const snapshots = await storage.load()
            if (!active) throw new Error('版本历史面板已卸载，未恢复文件。')
            const snapshot = snapshots.find((item) => item.id === versionId)
            if (!snapshot) throw new Error('所选安全快照已不在当前 workspace/contextKey 的版本历史中。')
            const latestSnapshots = await storage.load()
            if (!active) throw new Error('版本历史面板已卸载，未恢复文件。')
            const latest = latestSnapshots.find((item) => item.id === versionId)
            if (!latest || latest.html !== snapshot.html || latest.createdAt !== snapshot.createdAt) {
              throw new Error('所选安全快照在恢复期间已变化或删除，未创建新文件。')
            }
            const outputPath = request.outputPath
            const result = createHtmlExport({
              title: latest.title,
              screens: [{ id: 'restored-snapshot', title: latest.title, html: latest.html }],
            })
            if (!active) throw new Error('版本历史面板已卸载，未恢复文件。')
            return writer.save({ format: 'HTML', outputPath, result })
          }
        }
        panelContext.historyCapabilities = {
          canSave: explicitSave || Boolean(storage && safePreview),
          canRestoreAsCopy: explicitRestore || Boolean(writer && typeof writer.save === 'function'),
          saveReason,
          restoreReason: explicitRestore
            ? ''
            : !storage
              ? saveReason || '版本历史私有存储不可用，无法核验待恢复快照。'
              : !writer?.save
                ? '宿主未提供安全 HTML 无覆盖 writer；无法恢复为新文件副本。'
                : '',
          allowExternalRestore: explicitRestore,
        }

        let featureCleanup
        try {
          featureCleanup = cleanupOf(mountFeature(root, panelContext))
        } catch (error) {
          active = false
          throw error
        }
        return () => {
          if (!active) return
          active = false
          featureCleanup()
        }
      },
    }
  }
}

export default createHistoryPanelLoader
