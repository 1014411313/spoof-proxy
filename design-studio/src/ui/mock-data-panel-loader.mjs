import { MAX_BYTES, isRecord, mockObject, parseMockObject, textSize } from '../features/mock-data-ui/data.mjs'

const STORAGE_DIRECTORY = 'data://design-studio/mock-data'
const DRAFT_KIND = 'aicode-design-studio.mock-data'
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ud800-\udfff]/u
const UNSAFE_PATH = /[\\?#:%]/u
const INVALID_CONTEXT = '工作区、会话或预览已变化，请重新打开模拟数据面板。'
const UNAVAILABLE = '未能安全读取同目录的 mock.json。请检查文件与读取权限，或手动粘贴 JSON。'
const MISSING = '同目录下没有 mock.json，可以手动粘贴 JSON。'

function validString(value) {
  return typeof value === 'string' && value.length <= 4096 && !!value.trim() && !UNSAFE.test(value)
}

function workspaceOf(value) {
  if (!validString(value) || !value.startsWith('/') || UNSAFE_PATH.test(value)) return ''
  const path = value.replace(/\/+$/u, '')
  return path.slice(1).split('/').some((part) => !part || part === '.' || part === '..') ? '' : path
}

function previewOf(context) {
  try {
    const workspace = workspaceOf(context.workspace)
    const { contextKey, sessionId = '' } = context
    if (!workspace || !validString(contextKey) || (sessionId !== '' && !validString(sessionId)) || context.visible === false) return null
    const source = context.getCurrentPreviewSource?.()
    const path = source?.url
    const html = context.getCurrentPreviewHtml?.()
    if (!isRecord(source) || (source.kind !== undefined && source.kind !== 'file') || source.sanitized === false
      || typeof html !== 'string' || !html.trim() || html.length > 2 * 1024 * 1024
      || !validString(path) || !path.startsWith(`${workspace}/`) || !/\.html?$/iu.test(path) || UNSAFE_PATH.test(path)) return null
    const parts = path.slice(workspace.length + 1).split('/')
    if (parts.some((part) => !part || part.startsWith('.') || /^(?:id_rsa|id_ed25519|authorized_keys)$/iu.test(part))) return null
    const mockPath = `${path.slice(0, path.lastIndexOf('/'))}/mock.json`
    if (mockPath.length > 4096) return null
    return { workspace, contextKey, sessionId, path, mockPath, html, requestId: context.previewRequestId }
  } catch { return null }
}

function sameContext(current, scope) {
  return !!current && current.visible !== false && workspaceOf(current.workspace) === scope.workspace
    && current.contextKey === scope.contextKey && (current.sessionId ?? '') === scope.sessionId
}

function validResponse(result) {
  return isRecord(result) && result.ok !== false && result.denied !== true
    && result.error === undefined && result.truncated !== true
}

function readContent(result, expectedSize) {
  if (!validResponse(result)) throw new Error('文件读取失败。')
  const size = textSize(result.content)
  if ((result.size !== undefined && result.size !== size) || (expectedSize !== undefined && expectedSize !== size)) {
    throw new Error('文件不完整或已变化，请重新加载。')
  }
  return result.content
}

function fileSize(stat, requireLinkProof) {
  if (!validResponse(stat) || stat.exists !== true || stat.isDir !== false || stat.isFile === false
    || (requireLinkProof && stat.isSymlink !== false) || stat.isSymlink === true || stat.isSymbolicLink === true
    || !Number.isSafeInteger(stat.size) || stat.size < 0) throw new Error('无法确认文件安全性，操作已停止。')
  if (stat.size > MAX_BYTES) throw new RangeError('文件超过 512 KiB 读取上限。')
  return stat.size
}

function editorContext(context, cryptoImpl, isActive) {
  const scope = previewOf(context)
  const bridge = context.aicode
  const fs = bridge?.fs
  const scoped = !!scope && typeof bridge?.context === 'function'
  const readable = scoped && typeof fs?.stat === 'function' && typeof fs?.read === 'function'
  const canInvoke = scoped && typeof bridge?.invoke === 'function'
  const drafts = readable && typeof cryptoImpl?.subtle?.digest === 'function'
  const writable = drafts && typeof fs.mkdir === 'function' && typeof fs.write === 'function'
  const options = { contextKey: scope?.contextKey }
  const readOptions = { ...options, encoding: 'utf8', maxBytes: MAX_BYTES }
  const callbacks = {}

  function checkPreview() {
    if (!isActive()) throw new Error('模拟数据面板已关闭。')
    const current = previewOf(context)
    if (scope ? !sameContext(current, scope) || current.path !== scope.path || current.html !== scope.html
      || current.requestId !== scope.requestId : current !== null) throw new Error(INVALID_CONTEXT)
  }

  function noteUpdatedPreview() {
    if (!isActive()) throw new Error('模拟数据面板已关闭。')
    const current = previewOf(context)
    if (!scope || !sameContext(current, scope) || current.path !== scope.path || current.requestId !== scope.requestId) {
      throw new Error(INVALID_CONTEXT)
    }
    scope.html = current.html
  }

  function validApplyResult(result) {
    if (!isRecord(result) || !Number.isSafeInteger(result.bindings) || result.bindings < 0
      || !Array.isArray(result.warnings) || result.warnings.length > 20
      || result.warnings.some((warning) => typeof warning !== 'string' || warning.length > 500)
      || !Number.isSafeInteger(result.screens) || result.screens < 1 || result.screens > 100) {
      throw new Error('预览应用未返回有效的安全结果。')
    }
    return { bindings: result.bindings, warnings: [...result.warnings], screens: result.screens }
  }

  function appliedData() {
    if (typeof context.getAppliedMockData !== 'function') return null
    checkPreview()
    const data = context.getAppliedMockData()
    return data === null || data === undefined ? null : mockObject(data)
  }

  function applyMockData(data) {
    if (typeof context.onApplyMockPreview !== 'function') throw new Error('当前工作台不支持模拟数据预览应用。')
    checkPreview()
    const value = data === null ? null : mockObject(data)
    const result = context.onApplyMockPreview(value)
    if (result && typeof result.then === 'function') throw new Error('预览应用回调必须同步返回安全摘要。')
    const summary = validApplyResult(result)
    noteUpdatedPreview()
    return summary
  }

  async function checkpoint() {
    checkPreview()
    let current
    try { current = await bridge.context() } catch { throw new Error(INVALID_CONTEXT) }
    checkPreview()
    if (!validResponse(current) || !sameContext(current, scope)) throw new Error(INVALID_CONTEXT)
  }

  async function perform(operation, failureMessage = UNAVAILABLE) {
    await checkpoint()
    checkPreview()
    let result
    try { result = await operation() } catch {
      await checkpoint()
      throw new Error(failureMessage)
    }
    await checkpoint()
    return result
  }

  async function loadSource() {
    if (canInvoke) {
      const result = await perform(() => bridge.invoke('ui.studio.readMock', { path: scope.path }))
      if (result?.ok !== true || !validResponse(result)) {
        throw new Error(result?.error?.code === 'mock-not-found' ? MISSING : UNAVAILABLE)
      }
      return parseMockObject(readContent(result))
    }
    let directory = scope.workspace
    const parts = scope.path.slice(scope.workspace.length + 1).split('/')
    parts.pop()
    for (const part of ['', ...parts]) {
      if (part) directory += `/${part}`
      const stat = await perform(() => fs.stat(directory, options))
      if (!validResponse(stat) || stat.exists !== true || stat.isDir !== true || stat.isSymlink !== false
        || stat.isSymbolicLink === true) throw new Error(UNAVAILABLE)
    }
    fileSize(await perform(() => fs.stat(scope.path, options)), true)
    const stat = await perform(() => fs.stat(scope.mockPath, options))
    if (validResponse(stat) && stat.exists === false) throw new Error(MISSING)
    const size = fileSize(stat, true)
    const result = await perform(() => fs.read(scope.mockPath, readOptions))
    return parseMockObject(readContent(result, size))
  }

  async function draftPath() {
    const key = JSON.stringify([scope.workspace, scope.contextKey, scope.path])
    const digest = await perform(() => cryptoImpl.subtle.digest('SHA-256', new TextEncoder().encode(key)), '无法确定草稿位置。')
    const bytes = new Uint8Array(digest)
    if (bytes.length !== 32) throw new Error('无法确定草稿位置。')
    return `${STORAGE_DIRECTORY}/${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}.json`
  }

  async function readDraft(path) {
    const stat = await perform(() => fs.stat(path, options), '无法检查私有草稿。')
    if (validResponse(stat) && stat.exists === false && stat.isSymlink !== true && stat.isSymbolicLink !== true) return null
    const size = fileSize(stat, false)
    const result = await perform(() => fs.read(path, readOptions), '私有草稿读取失败。')
    const text = readContent(result, size)
    let envelope
    try { envelope = JSON.parse(text) } catch { throw new Error('私有草稿损坏，已停止操作。') }
    if (!isRecord(envelope) || Object.keys(envelope).length !== 6 || envelope.kind !== DRAFT_KIND || envelope.version !== 1
      || envelope.workspace !== scope.workspace || envelope.contextKey !== scope.contextKey || envelope.path !== scope.path) {
      throw new Error('私有草稿与当前页面不匹配，已停止操作。')
    }
    return { text, data: mockObject(envelope.data) }
  }

  let draftRevision
  if (canInvoke || readable) callbacks.onLoadSource = loadSource
  if (drafts) callbacks.onLoadDraft = async () => {
    const draft = await readDraft(await draftPath())
    if (!draft) throw new Error('此页面还没有私有草稿。')
    draftRevision = draft.text
    return draft.data
  }
  if (writable) callbacks.onSaveDraft = async (data, meta) => {
    if (meta?.confirmed !== true) throw new Error('请先确认保存私有草稿。')
    const { workspace, contextKey, path } = scope
    const text = JSON.stringify({ kind: DRAFT_KIND, version: 1, workspace, contextKey, path, data: mockObject(data) })
    textSize(text)
    const target = await draftPath()
    const existing = await readDraft(target)
    if (draftRevision !== undefined && draftRevision !== existing?.text) throw new Error('私有草稿已变化，请先重新打开草稿。')
    const created = await perform(() => fs.mkdir(STORAGE_DIRECTORY, options), '无法创建私有草稿目录。')
    if (created === false || (isRecord(created) && !validResponse(created))) throw new Error('无法创建私有草稿目录。')
    const written = await perform(() => fs.write(target, text, options), '无法写入私有草稿。')
    if (written === false || (isRecord(written) && !validResponse(written)) || (await readDraft(target))?.text !== text) {
      throw new Error('未能核实草稿内容，请重新打开草稿检查。')
    }
    draftRevision = text
  }
  callbacks.onPaste = (text) => { checkPreview(); return parseMockObject(text) }
  callbacks.onChange = (data) => { checkPreview(); return { data: mockObject(data) } }
  let applied = null
  if (scope && typeof context.onApplyMockPreview === 'function') {
    try { applied = appliedData() } catch {}
    callbacks.onApplyMockPreview = applyMockData
    callbacks.getAppliedMockData = appliedData
  }
  return {
    state: applied ? { status: 'ready', data: applied, initial: applied } : { status: 'empty' },
    registerSystemBackHandler: context.registerSystemBackHandler,
    description: '模拟数据只用于预览，不会改动原文件。',
    mockPanel: { source: scope ? scope.mockPath.slice(scope.workspace.length + 1) : '' },
    callbacks,
  }
}

export function createMockDataPanelLoader({ loadModule = () => import('../features/mock-data-ui/index.mjs'), cryptoImpl = globalThis.crypto } = {}) {
  return async () => {
    const module = await loadModule()
    const mountFeature = module?.mount ?? module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('模拟数据面板缺少挂载入口。')
    return {
      mount(root, context = {}) {
        let disposed = false
        const instance = mountFeature(root, editorContext(context, cryptoImpl, () => !disposed))
        return () => {
          if (disposed) return
          disposed = true
          if (typeof instance === 'function') instance()
          else if (typeof instance?.dispose === 'function') instance.dispose()
          else instance?.unmount?.()
        }
      },
    }
  }
}

export default createMockDataPanelLoader
