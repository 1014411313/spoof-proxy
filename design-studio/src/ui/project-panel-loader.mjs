import { FILE_TREE_LIMIT, fileTreeError } from './file-tree-errors.mjs'

const MAX_PROJECT_NAME_LENGTH = 120
const MAX_DIRECTORY_LENGTH = 512
const MAX_WORKSPACE_LENGTH = 4096
const MAX_CONTEXT_KEY_LENGTH = 256
const MAX_SESSION_ID_LENGTH = 256
const MAX_PATH_LENGTH = 4096
const MAX_ENTRY_NAME_LENGTH = 512
const MAX_RECENT_OPENED = 12
const MAX_RECENT_SCOPES = 64
const recentOpenedByScope = new Map()
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u
const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.[^.]*)?$/iu
const SENSITIVE_ENTRY_NAMES = new Set([
  '.env',
  '.env.local',
  '.env.production',
  '.git',
  '.gitconfig',
  '.git-credentials',
  '.gnupg',
  '.npmrc',
  '.ssh',
  'authorized_keys',
  'id_ed25519',
  'id_rsa',
])

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isSafeText(value, maxLength) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength && !CONTROL_CHARACTERS.test(value)
}

function isSafeProjectSegment(segment) {
  return segment.length > 0
    && segment !== '.'
    && segment !== '..'
    && !segment.startsWith('.')
    && !segment.startsWith('~')
    && !/[<>:"|?*]/u.test(segment)
    && !CONTROL_CHARACTERS.test(segment)
}

export function isValidProjectName(value) {
  if (!isSafeText(value, MAX_PROJECT_NAME_LENGTH)) return false
  const name = value.trim()
  return name !== '.'
    && name !== '..'
    && !/[\\/]/u.test(name)
    && !/[<>:"|?*]/u.test(name)
    && !WINDOWS_RESERVED_NAME.test(name)
}

export function isSafeRelativeDirectory(value) {
  if (!isSafeText(value, MAX_DIRECTORY_LENGTH)) return false
  const directory = value.trim()
  if (directory === '.' || directory === '..' || directory.startsWith('/') || directory.startsWith('\\')) return false
  if (/^[A-Za-z]:/u.test(directory) || directory.includes('\\')) return false
  const segments = directory.split('/')
  return segments.length > 0 && segments.every(isSafeProjectSegment)
}

export function validateProjectRequest(value) {
  if (!isRecord(value)) throw new TypeError('项目创建请求必须是对象。')
  const name = typeof value.name === 'string' ? value.name.trim() : ''
  const directory = typeof value.directory === 'string' ? value.directory.trim() : ''
  if (!isValidProjectName(name)) throw new TypeError('项目名必须是安全的非空名称。')
  if (!isSafeRelativeDirectory(directory)) throw new TypeError('项目目录必须是当前 workspace 内的安全相对目录。')
  return Object.freeze({ name, directory })
}

function validateContext(context) {
  if (!isRecord(context)) throw new TypeError('项目面板需要可信的 workspace 上下文。')
  const workspace = typeof context.workspace === 'string' ? context.workspace.trim() : ''
  const contextKey = typeof context.contextKey === 'string' ? context.contextKey.trim() : ''
  const sessionId = typeof context.sessionId === 'string' ? context.sessionId.trim() : ''
  if (!isSafeText(workspace, MAX_WORKSPACE_LENGTH)) throw new TypeError('缺少有效的 context.workspace。')
  if (!isSafeText(contextKey, MAX_CONTEXT_KEY_LENGTH)) throw new TypeError('缺少有效的 context.contextKey。')
  if (sessionId && !isSafeText(sessionId, MAX_SESSION_ID_LENGTH)) throw new TypeError('context.sessionId 格式无效。')
  return Object.freeze({ workspace, contextKey, sessionId })
}

function sameContext(left, right) {
  return left.workspace === right.workspace
    && left.contextKey === right.contextKey
    && left.sessionId === right.sessionId
}

function sameFilesystemScope(left, right) {
  return left.workspace === right.workspace && left.contextKey === right.contextKey
}

function validateFilesystemContext(context) {
  if (!isRecord(context)) throw new TypeError('项目面板需要可信的 workspace 上下文。')
  const workspace = typeof context.workspace === 'string' ? context.workspace.trim() : ''
  const contextKey = typeof context.contextKey === 'string' ? context.contextKey.trim() : ''
  if (context.visible === false) throw new Error('当前 workspace 上下文已变化，页面已不在前台。')
  if (!isSafeText(workspace, MAX_WORKSPACE_LENGTH)) throw new TypeError('缺少有效的 context.workspace。')
  if (!isSafeText(contextKey, MAX_CONTEXT_KEY_LENGTH)) throw new TypeError('缺少有效的 context.contextKey。')
  return Object.freeze({ workspace, contextKey })
}

function absoluteWorkspaceRoot(workspace) {
  if (typeof workspace !== 'string' || !workspace.startsWith('/') || workspace === '/') return null
  const root = workspace.replace(/\/+$/u, '')
  return root && root !== '/' ? root : null
}

function sensitivePathSegment(segment) {
  return segment.startsWith('.') || SENSITIVE_ENTRY_NAMES.has(segment.toLowerCase())
}

function decodePathSegment(segment) {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function safePathSegment(segment) {
  if (!segment || segment === '..' || segment.includes('/') || segment.includes('\\') || CONTROL_CHARACTERS.test(segment)) return false
  const decoded = decodePathSegment(segment)
  if (!decoded || decoded === '..' || decoded.includes('/') || decoded.includes('\\') || CONTROL_CHARACTERS.test(decoded)) return false
  return !sensitivePathSegment(decoded) && !decoded.startsWith('~')
}

function normalizeRelativePath(value, { allowRoot = false } = {}) {
  if (typeof value !== 'string' || value.length > MAX_PATH_LENGTH || CONTROL_CHARACTERS.test(value)) {
    throw new TypeError('路径为空、过长或包含无效字符。')
  }
  if (value.includes('\\') || /^[A-Za-z]:[\\/]/u.test(value)) throw new TypeError('路径格式不受支持。')
  const raw = value.trim()
  if (!raw) {
    if (allowRoot) return []
    throw new TypeError('路径不能为空。')
  }
  const parts = raw.split('/')
  const normalized = []
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]
    if (!part) {
      if (index === 0 || index === parts.length - 1) continue
      throw new TypeError('路径包含空路径段。')
    }
    if (part === '.') continue
    if (part === '..' || !safePathSegment(part)) throw new TypeError('路径包含不安全的路径段。')
    normalized.push(part)
  }
  if (!normalized.length && !allowRoot) throw new TypeError('路径不能为空。')
  return normalized
}

function safeWorkspacePath(value, scope, { allowRoot = false } = {}) {
  const root = absoluteWorkspaceRoot(scope.workspace)
  if (!root) throw new TypeError('当前 workspace 不是可核验的绝对路径。')
  if (typeof value !== 'string' || value.length > MAX_PATH_LENGTH || CONTROL_CHARACTERS.test(value)) {
    throw new TypeError('路径为空、过长或包含无效字符。')
  }
  const raw = value.trim()
  if (!raw) return allowRoot ? root : (() => { throw new TypeError('路径不能为空。') })()
  if (raw.includes('\\') || /^[A-Za-z]:[\\/]/u.test(raw)) throw new TypeError('路径格式不受支持。')
  let relativePath = raw
  if (raw.startsWith('/')) {
    if (raw !== root && !raw.startsWith(`${root}/`)) throw new TypeError('路径必须位于当前 workspace 内。')
    relativePath = raw === root ? '' : raw.slice(root.length + 1)
  }
  const parts = normalizeRelativePath(relativePath, { allowRoot: true })
  return parts.length ? `${root}/${parts.join('/')}` : root
}

function recentScopeKey(scope) {
  return JSON.stringify([scope.workspace, scope.contextKey])
}

function isHtmlPath(value) {
  if (typeof value !== 'string') return false
  const normalized = value.toLowerCase()
  return normalized.endsWith('.html') || normalized.endsWith('.htm')
}

function recentHtmlPath(value, scope) {
  if (typeof value !== 'string' || value.length > MAX_PATH_LENGTH || CONTROL_CHARACTERS.test(value)) return ''
  let relative = value.trim()
  const root = absoluteWorkspaceRoot(scope.workspace)
  if (relative.startsWith('/')) {
    if (!root || (relative !== root && !relative.startsWith(`${root}/`))) return ''
    relative = relative === root ? '' : relative.slice(root.length + 1)
  }
  try {
    const normalized = normalizeRelativePath(relative).join('/')
    return isHtmlPath(normalized) ? normalized : ''
  } catch {
    return ''
  }
}

function recentOpened(scope) {
  return (recentOpenedByScope.get(recentScopeKey(scope)) || []).map((item) => ({ ...item }))
}

function recordRecentOpened(scope, path) {
  if (!path) return
  const key = recentScopeKey(scope)
  const prior = recentOpenedByScope.get(key) || []
  const next = [{ path, openedAt: Date.now() }, ...prior.filter((item) => item.path !== path)].slice(0, MAX_RECENT_OPENED)
  if (!recentOpenedByScope.has(key) && recentOpenedByScope.size >= MAX_RECENT_SCOPES) {
    recentOpenedByScope.delete(recentOpenedByScope.keys().next().value)
  }
  recentOpenedByScope.delete(key)
  recentOpenedByScope.set(key, next)
}

function callbackPayload(value, scope) {
  const payload = isRecord(value) ? value : {}
  if (payload.contextKey !== undefined && payload.contextKey !== scope.contextKey) {
    throw new Error('请求 contextKey 与当前面板上下文不一致。')
  }
  return payload
}

function listEntries(value) {
  if (Array.isArray(value)) return value
  if (isRecord(value)) {
    if (Array.isArray(value.entries)) return value.entries
    if (Array.isArray(value.items)) return value.items
    if (Array.isArray(value.files)) return value.files
  }
  return null
}

function entryIsDirectory(entry) {
  return isRecord(entry) && (entry.isDir === true || entry.isDirectory === true || entry.directory === true
    || entry.type === 'directory' || entry.type === 'dir' || entry.kind === 'directory' || entry.kind === 'dir')
}

function entryName(entry) {
  if (!isRecord(entry) || typeof entry.name !== 'string' || entry.name.length > MAX_ENTRY_NAME_LENGTH) return null
  const name = entry.name
  return safePathSegment(name) ? name : null
}

function entrySize(entry) {
  return typeof entry?.size === 'number' && Number.isFinite(entry.size) && entry.size >= 0 ? entry.size : null
}

function mapDirectoryEntry(entry, workspace) {
  const name = entryName(entry)
  if (!name || !entryIsDirectory(entry) || entry.isSymlink === true) return null
  return { name, path: `${workspace}/${name}`, isDirectory: true }
}

function mapTreeEntry(entry, workspace) {
  const name = entryName(entry)
  if (!name || (entry.isSymlink !== undefined && entry.isSymlink !== false)
    || (entry.isSymbolicLink !== undefined && entry.isSymbolicLink !== false)) return null
  const size = entrySize(entry)
  if (entry.size !== undefined && size === null) return null
  const isDirectory = entryIsDirectory(entry)
  if (!isDirectory && entry.isDir !== false && entry.isDirectory !== false && entry.directory !== false
    && entry.type !== 'file' && entry.kind !== 'file') return null
  return { name, path: `${workspace}/${name}`, isDirectory, size }
}

function explicitCallback(context, names) {
  for (const source of [context, context?.callbacks]) {
    if (!isRecord(source)) continue
    for (const name of names) if (typeof source[name] === 'function') return source[name]
  }
  return null
}

function cleanupOf(value) {
  if (typeof value === 'function') return value
  if (value && typeof value.dispose === 'function') return () => value.dispose()
  if (value && typeof value.unmount === 'function') return () => value.unmount()
  return () => {}
}

async function verifyFilesystemContext(aicode, expected) {
  if (typeof aicode?.context !== 'function') throw new Error('无法重新核验当前 workspace 上下文。')
  const current = validateFilesystemContext(await aicode.context.call(aicode))
  if (!sameFilesystemScope(current, expected)) throw new Error('当前 workspace 上下文已变化，已拒绝文件操作。')
  return current
}

export function projectTaskMessage(request, context, createdDirectory) {
  const executionStep = createdDirectory === undefined
    ? '执行顺序：请先在当前 workspace 按正常工具权限和审批流程创建目标目录；确认目录创建成功后，再在该目录中写入项目文件。'
    : `执行顺序：目标目录已由宿主创建：${JSON.stringify(createdDirectory)}；请直接在该目录内生成项目实现，不要重新创建目录。`
  const completionNotice = createdDirectory === undefined
    ? '本次消息只表示项目创建请求已入队，不代表目录、文件或项目已经完成。'
    : '目录已由宿主创建；本次消息只表示 AI 实现任务已入队，不代表项目文件已生成或核实完成。'
  return [
    '项目创建请求：请在当前 workspace 中创建项目。',
    `当前 workspace：${JSON.stringify(context.workspace)}`,
    `contextKey：${JSON.stringify(context.contextKey)}`,
    `项目名：${JSON.stringify(request.name)}`,
    `安全相对目录：${JSON.stringify(request.directory)}`,
    executionStep,
    `请遵守当前会话的正常权限与审批，不要绕过审批或把未执行的操作当作已执行。只有实际创建目录、写入文件并完成核实后，才可以如实报告完成；${completionNotice}`, 
  ].join('\n')
}

async function verifyCurrentContext(aicode, expected, required = false, allowedSessionId = '') {
  if (typeof aicode?.context !== 'function') {
    if (required) throw new Error('无法重新核验当前 workspace 上下文，已拒绝创建项目目录。')
    return
  }
  const current = validateContext(await aicode.context.call(aicode))
  const sessionMatches = expected.sessionId
    ? current.sessionId === expected.sessionId
    : !current.sessionId || current.sessionId === allowedSessionId
  if (current.workspace !== expected.workspace || current.contextKey !== expected.contextKey || !sessionMatches) {
    throw new Error('当前 workspace 上下文已变化，已拒绝提交项目创建请求。')
  }
}

function projectDirectoryPath(workspace, directory) {
  const root = workspace.replace(/\/+$/u, '')
  const path = `${root}/${directory}`
  if (!path.startsWith(`${root}/`)) throw new TypeError('项目目录必须仍位于当前 workspace 内。')
  return path
}

async function sendProjectTask(chat, scope, request, createdDirectory) {
  const response = await chat.sendMessage.call(
    chat,
    scope.sessionId,
    projectTaskMessage(request, scope, createdDirectory),
  )
  if (!isRecord(response) || response.accepted !== true) {
    throw new Error('宿主未接受项目创建任务：sendMessage 返回的 accepted 不是 true。')
  }
  if (Object.prototype.hasOwnProperty.call(response, 'sessionId') && response.sessionId !== scope.sessionId) {
    throw new Error('宿主返回的项目创建任务不属于当前可信 session。')
  }
  return { status: 'queued', service: 'ai-session', accepted: true }
}

function explicitCreateCallback(context) {
  if (typeof context.onCreateProject === 'function') return context.onCreateProject
  if (!isRecord(context.callbacks)) return null
  if (typeof context.callbacks.onCreateProject === 'function') return context.callbacks.onCreateProject
  return null
}

async function treeStep(action, fallback, scope) {
  try {
    const result = await action()
    if (result?.contextKey !== undefined && result.contextKey !== scope.contextKey) throw fileTreeError('FS_CONTEXT_CHANGED')
    if (fallback === 'FS_LIST_FAILED' && result?.truncated === true) throw fileTreeError('FS_LIST_TOO_LARGE')
    if (result === false || result?.ok === false || result?.success === false || result?.status === 'error'
      || result?.denied === true || result?.error != null || result?.truncated === true) {
      const code = result?.code ?? result?.error?.code
      throw fileTreeError(code === 'SYMLINK_UNCONFIRMED' ? 'FS_PATH_UNVERIFIED' : code, fallback)
    }
    return result
  } catch (error) {
    throw fileTreeError(error?.code === 'SYMLINK_UNCONFIRMED' ? 'FS_PATH_UNVERIFIED' : error?.code, fallback)
  }
}

function createHostCallbacks(context, scope, isActive) {
  const aicode = context?.aicode
  const fs = aicode?.fs
  const explicitListProjects = explicitCallback(context, ['onListProjects', 'listProjects', 'loadProjects', 'getRecentProjects'])
  const explicitBrowseFiles = explicitCallback(context, ['onBrowseFiles', 'browseFiles', 'listFiles'])
  const explicitOpenPath = explicitCallback(context, ['onOpenPath', 'openPath', 'onOpenHtml', 'openHtml'])
  if (!isRecord(fs) || typeof aicode?.context !== 'function' || !absoluteWorkspaceRoot(scope.workspace)) {
    return { listProjects: explicitListProjects, browseFiles: explicitBrowseFiles, openPath: explicitOpenPath }
  }

  const listProjects = explicitListProjects

  const browseFiles = explicitBrowseFiles
    || (typeof fs.stat === 'function' && typeof fs.list === 'function' ? async (input = {}) => {
      if (!isActive()) return []
      const verify = () => treeStep(() => verifyFilesystemContext(aicode, scope), 'FS_CONTEXT_CHANGED', scope)
      await verify()
      if (!isActive()) return []
      if (input?.contextKey !== undefined && input.contextKey !== scope.contextKey) throw fileTreeError('FS_CONTEXT_CHANGED')
      let target
      try { target = safeWorkspacePath(input?.path ?? scope.workspace, scope, { allowRoot: true }) }
      catch { throw fileTreeError('FS_PATH_UNVERIFIED') }
      const stat = await treeStep(() => fs.stat.call(fs, target, { contextKey: scope.contextKey }), 'FS_STAT_FAILED', scope)
      if (!isActive()) return []
      if (!isRecord(stat) || typeof stat.exists !== 'boolean') throw fileTreeError('FS_STAT_INVALID')
      if ((stat.isSymlink !== undefined && stat.isSymlink !== false) || (stat.isSymbolicLink !== undefined && stat.isSymbolicLink !== false)) {
        throw fileTreeError('FS_PATH_UNVERIFIED')
      }
      if (!stat.exists) throw fileTreeError('FS_NOT_FOUND')
      const isDirectory = stat.isDir ?? stat.isDirectory
      if (typeof isDirectory !== 'boolean' || (stat.isDirectory !== undefined && stat.isDirectory !== isDirectory)) throw fileTreeError('FS_STAT_INVALID')
      if (!isDirectory) throw fileTreeError('FS_NOT_DIRECTORY')
      await verify()
      if (!isActive()) return []
      const result = await treeStep(() => fs.list.call(fs, target, { contextKey: scope.contextKey }), 'FS_LIST_FAILED', scope)
      await verify()
      if (!isActive()) return []
      const entries = listEntries(result)
      if (!entries) throw fileTreeError('FS_LIST_INVALID')
      if (entries.length > FILE_TREE_LIMIT || (input?.includeSiblings && entries.length >= FILE_TREE_LIMIT)) throw fileTreeError('FS_LIST_TOO_LARGE')
      return entries.map((entry) => mapTreeEntry(entry, target)).filter(Boolean)
    } : null)

  return { listProjects, browseFiles, openPath: explicitOpenPath }
}

export function createProjectPanelLoader({ loadModule = () => import('../features/project-ui/index.mjs') } = {}) {
  return async () => {
    const module = await loadModule()
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('The project panel requires a project-ui mount export.')
    return {
      mount(root, context = {}) {
        const scope = validateContext(context)
        const supplied = explicitCreateCallback(context)
        const chat = context?.aicode?.chat
        const canCreateProject = isRecord(chat) && typeof chat.sendMessage === 'function'
          && (Boolean(scope.sessionId) || typeof chat.createSession === 'function')
        let disposed = false
        const panelContext = { ...context, ...scope }
        const hostCallbacks = createHostCallbacks(context, scope, () => !disposed)
        panelContext.canOpenSiblings = Boolean(hostCallbacks.openPath && hostCallbacks.browseFiles && context.supportsScreenGroup === true)
        if (context.designStore && typeof context.onSelectPreviewScreen === 'function' && !context.onSelectScreen) {
          panelContext.onSelectScreen = ({ screenId }) => {
            if (disposed || !context.onSelectPreviewScreen(screenId)) throw new Error('画面已变化，请重新打开。')
            if (context.designStore.getState().selectedScreenId !== screenId) context.designStore.dispatch({ type: 'screen.select', screenId })
            return context.navigate?.('edit')
          }
        }
        const resolveSession = async (request) => {
          if (scope.sessionId) return scope
          if (typeof context.aicode?.chat?.createSession !== 'function') throw new Error('当前页面没有聊天会话，且宿主不支持创建新会话。')
          await verifyCurrentContext(context.aicode, scope, true)
          const created = await context.aicode.chat.createSession.call(context.aicode.chat, {
            title: `${request.name}：设计项目`,
            mode: 'build',
          })
          const sessionId = typeof created?.session?.id === 'string' ? created.session.id.trim() : ''
          if (!isSafeText(sessionId, MAX_SESSION_ID_LENGTH)) throw new Error('AiCode 未返回有效的新会话，项目操作未执行。')
          await verifyCurrentContext(context.aicode, scope, true, sessionId)
          return Object.freeze({ ...scope, sessionId })
        }
        const onCreateProject = supplied || (canCreateProject ? async (input) => {
          const request = validateProjectRequest(input)
          const fs = context?.aicode?.fs
          await verifyCurrentContext(context.aicode, scope, isRecord(fs))
          if (!fs) {
            const activeScope = await resolveSession(request)
            if (disposed) throw new Error('项目页面已关闭，请重新打开后再试。')
            return sendProjectTask(chat, activeScope, request)
          }
          if (typeof fs.stat !== 'function' || typeof fs.mkdir !== 'function') {
            throw new TypeError('项目目录创建需要 aicode.fs.stat 和 aicode.fs.mkdir。')
          }

          const directory = projectDirectoryPath(scope.workspace, request.directory)
          const stat = await fs.stat.call(fs, directory, { contextKey: scope.contextKey })
          if (!isRecord(stat) || typeof stat.exists !== 'boolean') {
            throw new Error('宿主未返回有效的项目目录状态，已拒绝创建项目目录。')
          }
          if (stat.exists) throw new Error('目标已存在，拒绝覆盖。')

          const activeScope = await resolveSession(request)
          if (disposed) throw new Error('项目页面已关闭，请重新打开后再试。')
          await verifyCurrentContext(context.aicode, scope, true, activeScope.sessionId)
          if (disposed) throw new Error('项目页面已关闭，请重新打开后再试。')
          await fs.mkdir.call(fs, directory, { contextKey: scope.contextKey })
          try {
            await verifyCurrentContext(context.aicode, scope, true, activeScope.sessionId)
            if (disposed) throw new Error('项目页面已关闭，请重新打开后再试。')
            const task = await sendProjectTask(chat, activeScope, request, directory)
            return { status: 'created-and-queued', directory, task }
          } catch (error) {
            const detail = error instanceof Error ? error.message : String(error)
            throw new Error(`目录已创建，AI任务未排队：${detail}`, { cause: error })
          }
        } : null)
        if (onCreateProject) panelContext.onCreateProject = onCreateProject
        let openRequestSequence = 0
        const onOpenPath = hostCallbacks.openPath ? async (input = {}) => {
          const requestId = ++openRequestSequence
          if (disposed) return false
          if (typeof context.aicode?.context === 'function') await verifyFilesystemContext(context.aicode, scope)
          if (disposed || requestId !== openRequestSequence) return false
          const request = callbackPayload(input, scope)
          const path = safeWorkspacePath(request.path, scope)
          const relativePath = recentHtmlPath(path, scope)
          if (!relativePath) throw new TypeError('只能打开当前 workspace 内的 HTML 文件。')
          const { siblings: ignored, includeSiblings, ...options } = request
          if (includeSiblings === true && panelContext.canOpenSiblings) {
            const directory = path.slice(0, path.lastIndexOf('/'))
            const entries = await hostCallbacks.browseFiles({ path: directory, contextKey: scope.contextKey, includeSiblings: true })
            if (disposed || requestId !== openRequestSequence) return false
            if (entries.length >= FILE_TREE_LIMIT) throw fileTreeError('FS_LIST_TOO_LARGE')
            const siblings = entries.filter(item => !item.isDirectory && isHtmlPath(item.name) && item.path !== path)
              .map(item => safeWorkspacePath(`${directory}/${item.name}`, scope))
            if (siblings.length > 11) throw new Error('一次最多打开 12 屏，请关闭多屏或把需要的网页放在单独的文件夹中。')
            if (siblings.some(file => file === path || file.slice(0, file.lastIndexOf('/')) !== directory) || new Set(siblings).size !== siblings.length) {
              throw new Error('同目录存在无法确认的文件名，请单独打开网页。')
            }
            options.siblings = siblings.sort((left, right) => left.localeCompare(right, 'zh-CN', { numeric: true }))
          }
          const result = await hostCallbacks.openPath({ ...options, path, workspace: scope.workspace, contextKey: scope.contextKey })
          if (disposed || requestId !== openRequestSequence) return false
          if (result !== true) return result
          if (typeof context.aicode?.context === 'function') await verifyFilesystemContext(context.aicode, scope)
          if (disposed || requestId !== openRequestSequence) return false
          recordRecentOpened(scope, relativePath)
          if (typeof context.onProjectOpened === 'function') {
            try {
              const transition = context.onProjectOpened()
              if (transition && typeof transition.catch === 'function') transition.catch(() => {})
            } catch {}
          }
          return true
        } : null
        panelContext.recentOpened = recentOpened(scope)
        if (onOpenPath) panelContext.onOpenPath = onOpenPath
        for (const [name, callback] of Object.entries({
          onListProjects: hostCallbacks.listProjects,
          onBrowseFiles: hostCallbacks.browseFiles,
          onOpenPath,
        })) {
          if (typeof callback === 'function') panelContext[name] = callback
        }
        if (isRecord(context.callbacks)) {
          panelContext.callbacks = {
            ...context.callbacks,
            ...(onCreateProject ? { onCreateProject } : {}),
            ...(typeof hostCallbacks.listProjects === 'function' ? { onListProjects: hostCallbacks.listProjects } : {}),
            ...(typeof hostCallbacks.browseFiles === 'function' ? { onBrowseFiles: hostCallbacks.browseFiles } : {}),
            ...(typeof onOpenPath === 'function' ? { onOpenPath } : {}),
          }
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
