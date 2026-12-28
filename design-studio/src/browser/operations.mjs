import { createHash, randomUUID } from 'node:crypto'
import { FILE_TREE_LIMIT, fileTreeError } from '../ui/file-tree-errors.mjs'
import { approvalReader } from '../ui/studio-chat-run.mjs'

const READ_LIMIT = 512 * 1024
const WRITE_LIMIT = 1024 * 1024
const MAX_TEMPORARY = 64
const MAX_SESSIONS = 16
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ud800-\udfff]/u
const UNSAFE_PATH = /[\\?#:%]/u
const PRIVATE_ROOT = 'data://design-studio'
const PRIVATE_PATH = /^data:\/\/design-studio\/(mock-data|frames|version-history|page-settings|page-notes)(?:\/([a-f0-9]{64})\.json)?$/u
const REFERENCE_TEMP = /^refs\/\.aicode-reference-[A-Za-z0-9_-]{1,80}\.tmp$/u
const EXPORT_TEMP = /^(.+\.(html|zip|png|pdf|pptx))\.aicode-tmp-[A-Za-z0-9_-]{1,80}$/iu
const TEXT_FILE = /(?:\.(?:html?|css|m?js)|\/(?:mock|frame)\.json)$/iu
const BINARY_FILE = /\.(?:avif|bmp|gif|ico|jpe?g|png|webp|svg|otf|ttf|woff2?|zip|pdf|pptx)$/iu
const ARGUMENTS = Object.freeze({
  'fs.stat': ['path', 'contextKey'],
  'fs.list': ['path', 'contextKey'],
  'fs.read': ['path', 'contextKey', 'encoding', 'maxBytes'],
  'fs.readBinary': ['path', 'contextKey', 'maxBytes'],
  'fs.write': ['path', 'contextKey', 'content'],
  'fs.writeBinary': ['path', 'contextKey', 'base64'],
  'fs.rename': ['from', 'to', 'contextKey'],
  'fs.mkdir': ['path', 'contextKey'],
  'fs.delete': ['path', 'contextKey'],
  'chat.createSession': ['title', 'mode'],
  'chat.getSession': ['sessionId'],
  'chat.listMessages': ['sessionId', 'limit', 'before', 'after'],
  'chat.getRunState': ['sessionId'],
  'chat.sendMessage': ['sessionId', 'text'],
  'chat.openSession': ['sessionId'],
  'chat.setDraft': ['sessionId', 'text', 'append'],
  'clipboard.write': ['text'],
  'share.text': ['text', 'title'],
})

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function argumentsFor(method, input) {
  if (typeof method !== 'string' || !Object.hasOwn(ARGUMENTS, method)) throw new Error('方法未授权。')
  if (!record(input) || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) throw new TypeError('操作参数必须是普通对象。')
  const args = Object.create(null)
  for (const key of Reflect.ownKeys(input)) {
    const field = Object.getOwnPropertyDescriptor(input, key)
    if (!ARGUMENTS[method].includes(key) || !field?.enumerable || !Object.hasOwn(field, 'value')) throw new TypeError('参数包含未授权字段。')
    args[key] = field.value
  }
  return args
}

function string(value, name, max = 4096) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || UNSAFE.test(value)) throw new TypeError(`${name} 无效。`)
  return value
}

function sizedText(value, max) {
  if (typeof value !== 'string' || value.length > max || Buffer.byteLength(value) > max) throw new RangeError('文本无效或超过字节限制。')
  return value
}

function binary(value, max) {
  if (typeof value !== 'string' || value.length > Math.ceil(max / 3) * 4 || value.length % 4 !== 0) throw new RangeError('Base64 无效或超过字节限制。')
  const bytes = Buffer.from(value, 'base64')
  if (bytes.length > max || bytes.toString('base64') !== value) throw new RangeError('Base64 无效或超过字节限制。')
  return bytes
}

function size(value) {
  return Number.isSafeInteger(value) && value >= 0
}

function safeSegment(part) {
  return !!part && !part.startsWith('.') && !part.startsWith('~') && !UNSAFE_PATH.test(part) && !UNSAFE.test(part)
    && !/^(?:id_rsa|id_ed25519|authorized_keys)$/iu.test(part)
}

function physicalCheck(workspace, path, info) {
  const parts = path.slice(1).split('/').map(shellQuote).join(' ')
  const command = [
    `workspace=${shellQuote(workspace)}`,
    'prefix=',
    `for part in ${parts}; do`,
    '  command -p test -d "${prefix:-/}" && command -p test -x "${prefix:-/}" || exit 1',
    '  prefix="$prefix/$part"',
    '  command -p test ! -L "$prefix" || exit 1',
    'done',
    'command -p cd -P "$workspace" || exit 1',
    'physical=$(command -p pwd -P) || exit 1',
    'command -p test "$physical" = "$workspace" && command -p test . -ef "$workspace" || exit 1',
    `command -p test ${!info.exists ? '! -e' : info.isDir ? '-d' : '-f'} "$prefix" || exit 1`,
    `command -p printf 'AICODE_REALPATH_V1:%s\\n' "$prefix"`,
  ].join('\n')
  if (Buffer.byteLength(command) > 4000) throw fileTreeError('FS_PATH_UNVERIFIED')
  return command
}

function shellQuote(value) {
  return `'${value.replace(/'/gu, "'\\''")}'`
}

function validateStat(value) {
  if (!record(value) || typeof value.exists !== 'boolean' || ((value.exists || value.isDir !== undefined) && typeof value.isDir !== 'boolean')
    || (value.exists && !value.isDir && !size(value.size)) || (value.size !== undefined && !size(value.size))
    || (value.exists && value.isFile !== undefined && value.isFile !== !value.isDir)) throw fileTreeError('FS_STAT_INVALID')
  if ((value.isSymlink !== undefined && value.isSymlink !== false) || (value.isSymbolicLink !== undefined && value.isSymbolicLink !== false)) {
    throw fileTreeError('FS_PATH_UNVERIFIED')
  }
  return {
    exists: value.exists,
    ...(typeof value.isDir === 'boolean' ? { isDir: value.isDir } : {}),
    ...(value.size !== undefined ? { size: value.size } : {}),
    ...(value.isSymlink === false || value.isSymbolicLink === false ? { isSymlink: false } : {}),
  }
}

function privateDigest(scope) {
  return createHash('sha256').update(JSON.stringify(scope)).digest('hex')
}

function existsError() {
  return Object.assign(new Error('目标已存在，拒绝覆盖。'), { code: 'FILE_EXISTS' })
}

function imageExtension(bytes) {
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png'
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpg'
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  throw new Error('参考图必须是 PNG、JPEG 或 WebP。')
}

export function createOperations({ hostCall, context, resolvePath, assertCurrent } = {}) {
  if (typeof hostCall !== 'function' || typeof resolvePath !== 'function' || typeof assertCurrent !== 'function') {
    throw new TypeError('需要 hostCall、resolvePath 和 assertCurrent 函数。')
  }
  const originalWorkspace = string(context?.workspace, 'workspace')
  const workspace = originalWorkspace.replace(/\/+$/u, '')
  if (!workspace.startsWith('/') || UNSAFE_PATH.test(workspace) || workspace.slice(1).split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new TypeError('workspace 必须是有效的绝对路径。')
  }
  const contextKey = string(context?.contextKey, 'contextKey')
  const scopeDigest = privateDigest([workspace, contextKey])
  const sessions = new Set()
  if (context.sessionId != null && context.sessionId !== '') sessions.add(string(context.sessionId, 'sessionId', 256))
  const temporary = new Map()
  const busy = new Set()
  let creating = false
  let closed = false
  let cleanupDisabled = false
  let closing
  let idle

  function current(cleanup = false) {
    if (context.contextKey !== contextKey || context.workspace !== originalWorkspace) cleanupDisabled = true
    if (cleanupDisabled || (!cleanup && closed)) throw fileTreeError('FS_CONTEXT_CHANGED')
    if (!cleanup) {
      let active
      try { active = assertCurrent() } catch { throw fileTreeError('FS_CONTEXT_CHANGED') }
      if (active === false) throw fileTreeError('FS_CONTEXT_CHANGED')
    }
  }

  async function call(method, params, { cleanup = false, scoped = false, commit, failure } = {}) {
    current(cleanup)
    let result
    try {
      result = await hostCall(method, scoped ? { ...params, contextKey } : params)
    } catch (error) {
      if (!failure) throw error
      current(cleanup)
      throw fileTreeError(error?.code === 'SYMLINK_UNCONFIRMED' ? 'FS_PATH_UNVERIFIED' : failure)
    }
    if (failure) current(cleanup)
    if ((scoped || failure) && result?.contextKey !== undefined && result.contextKey !== contextKey) {
      cleanupDisabled = true
      throw fileTreeError('FS_CONTEXT_CHANGED')
    }
    if (failure === 'FS_LIST_FAILED' && result?.truncated === true) throw fileTreeError('FS_LIST_TOO_LARGE')
    if (result === false || result?.ok === false || result?.success === false || result?.denied === true || result?.error !== undefined
      || result?.truncated === true || (failure && result?.status === 'error')) {
      if (failure) throw fileTreeError((result?.code ?? result?.error?.code) === 'SYMLINK_UNCONFIRMED' ? 'FS_PATH_UNVERIFIED' : failure)
      throw new Error('宿主未确认操作成功。')
    }
    commit?.(result)
    if (!failure) current(cleanup)
    return result
  }

  function workspacePath(value) {
    const raw = string(value, 'path')
    if (UNSAFE_PATH.test(raw) || raw.split('/').includes('..')) throw new Error('工作区路径无效。')
    const path = string(resolvePath(raw), '解析后的路径')
    if (path !== workspace && (!path.startsWith(`${workspace}/`) || !path.slice(workspace.length + 1).split('/').every(safeSegment))) {
      throw new Error('路径不在工作区内或包含敏感段。')
    }
    return path
  }

  function targetFor(value) {
    const input = string(value, 'path')
    if (input.startsWith('data://')) {
      const match = PRIVATE_PATH.exec(input)
      if (!match) throw new Error('私有存储路径不属于 Design Studio。')
      const [, kind, digest] = match
      if (digest && kind !== 'page-notes' && kind !== 'mock-data' && digest !== scopeDigest) throw new Error('私有存储与当前工作区不匹配。')
      return { path: input, kind, digest }
    }
    const relative = input.startsWith(`${workspace}/`) ? input.slice(workspace.length + 1) : input
    if (REFERENCE_TEMP.test(relative)) {
      const path = workspacePath(`${workspace}/${relative.replace('refs/.', 'refs/')}`)
      return { path, reference: true }
    }
    return { path: workspacePath(input) }
  }

  function validatePrivate(target, content) {
    let envelope
    try { envelope = JSON.parse(content) } catch { throw new Error('私有存储不是有效 JSON。') }
    const { kind, digest } = target
    const scope = kind === 'mock-data' ? envelope : envelope?.scope
    if (!record(envelope) || !record(scope) || scope.workspace !== workspace || scope.contextKey !== contextKey
      || envelope.kind !== `aicode-design-studio.${kind}` || envelope.version !== 1) throw new Error('私有存储与当前工作区不匹配。')
    let valid = false
    if (kind === 'page-notes' || kind === 'mock-data') {
      const mock = kind === 'mock-data'
      const page = string(mock ? scope.path : scope.page, '页面路径')
      const absolute = workspacePath(page)
      if (!/\.html?$/iu.test(page) || (mock ? page !== absolute : absolute !== `${workspace}/${page}`)
        || digest !== privateDigest([workspace, contextKey, page])) throw new Error('私有存储与当前页面不匹配。')
      valid = Object.keys(envelope).length === 6 && (mock ? record(envelope.data)
        : Object.keys(scope).length === 3 && typeof envelope.revision === 'string' && envelope.revision.length > 0 && envelope.revision.length <= 128
          && Array.isArray(envelope.annotations) && Array.isArray(envelope.fixNotes))
    } else if (Object.keys(envelope).length === 4 && Object.keys(scope).length === 2) {
      if (kind === 'page-settings') valid = record(envelope.settings)
      if (kind === 'frames') valid = Array.isArray(envelope.frames) && envelope.frames.length <= 500
      if (kind === 'version-history') valid = Array.isArray(envelope.snapshots) && envelope.snapshots.length <= 12
    }
    if (!valid) throw new Error('私有存储格式无效。')
  }

  function verifyIdentity(file, raw, info) {
    if (!info.exists || info.isDir || info.size !== file.size || (raw.isFile !== undefined && raw.isFile !== true)) throw new Error('临时文件已变化。')
    for (const key of ['dev', 'ino', 'mtimeMs', 'ctimeMs', 'birthtimeMs']) {
      if (Object.hasOwn(file.identity, key) && file.identity[key] !== raw[key]) throw new Error('临时文件已变化。')
      if (raw[key] !== undefined) {
        if (!Number.isFinite(raw[key]) || raw[key] < 0) throw new Error('无法核验临时文件。')
        file.identity[key] = raw[key]
      }
    }
  }

  async function stat(path, allowMissingParents = false, { scoped = false, cleanup = false, file, editing = false } = {}) {
    const isPrivate = path.startsWith('data://')
    const root = isPrivate ? PRIVATE_ROOT : workspace
    const parts = path === root ? [] : path.slice(root.length + 1).split('/')
    if (parts.length > 64) throw fileTreeError('FS_PATH_UNVERIFIED')
    let cursor = root
    let needsProof = false
    let info, raw
    for (let index = 0; index <= parts.length; index++) {
      if (index > 0) cursor += `/${parts[index - 1]}`
      raw = await call('host.fs.stat', { path: cursor }, { scoped, cleanup, failure: 'FS_STAT_FAILED' })
      info = validateStat(raw)
      needsProof ||= info.isSymlink === undefined
      if (!info.exists) {
        if ((!isPrivate && cursor === workspace) || (cursor !== path && !allowMissingParents)) throw fileTreeError('FS_NOT_FOUND')
        break
      }
      if ((cursor !== path || cursor === workspace) && !info.isDir) throw fileTreeError('FS_NOT_DIRECTORY')
    }
    if (!isPrivate && needsProof) {
      const command = physicalCheck(workspace, cursor, info)
      const response = await call('host.bash', { command, timeout: 5 }, { scoped, cleanup, failure: 'FS_PATH_UNVERIFIED' })
      // 宿主 bash 沙箱挂载失败（tawcroot exit 93）时无法逐级验证符号链接；退回已在上方逐级确认的 host.fs.stat 结果。
      const executorFailed = response?.exitCode === 93 && typeof response.output === 'string' && /^tawcroot\b/m.test(response.output)
      const verified = (!editing && executorFailed) || (response?.exitCode === 0 && response.truncated === false && typeof response.output === 'string'
        && response.output.replace(/\r?\n$/u, '') === `AICODE_REALPATH_V1:${cursor}`)
      if (!verified) throw fileTreeError('FS_PATH_UNVERIFIED')
      info.isSymlink = false
    }
    if (file) verifyIdentity(file, raw, info)
    return cursor === path ? info : { exists: false }
  }

  async function list(path) {
    const info = await stat(path)
    if (!info.exists) throw fileTreeError('FS_NOT_FOUND')
    if (!info.isDir) throw fileTreeError('FS_NOT_DIRECTORY')
    const result = await call('host.fs.list', { path }, { failure: 'FS_LIST_FAILED' })
    if (!Array.isArray(result?.entries)) throw fileTreeError('FS_LIST_INVALID')
    if (result.entries.length > FILE_TREE_LIMIT) throw fileTreeError('FS_LIST_TOO_LARGE')
    const entries = []
    for (const item of result.entries) {
      if (!record(item) || typeof item.name !== 'string' || !safeSegment(item.name) || item.name.includes('/') || item.name.length > 255
        || /^aicode-temp-[a-f0-9-]{36}\.tmp$/u.test(item.name) || typeof item.isDir !== 'boolean'
        || (item.isSymlink !== undefined && item.isSymlink !== false) || (item.isSymbolicLink !== undefined && item.isSymbolicLink !== false)
        || (item.size !== undefined && !size(item.size))) continue
      entries.push({ name: item.name, isDir: item.isDir, ...(size(item.size) ? { size: item.size } : {}), ...(item.isSymlink === false ? { isSymlink: false } : {}) })
    }
    return { entries }
  }

  async function read(target, args, isBinary) {
    const { path, kind, digest } = target
    if (kind ? !digest || isBinary : !(isBinary ? BINARY_FILE : TEXT_FILE).test(path)) throw new Error('不允许读取这种文件。')
    if (args.encoding !== undefined && args.encoding !== 'utf8') throw new TypeError('只允许 utf8 编码。')
    const max = args.maxBytes === undefined ? READ_LIMIT : args.maxBytes
    if (!size(max) || max > READ_LIMIT) throw new RangeError('maxBytes 必须是 0 至 512 KiB 的整数。')
    const info = await stat(path)
    if (!info.exists || info.isDir || info.size > max) throw new Error('文件不存在、是目录或超过读取限制。')
    const result = await call(isBinary ? 'host.fs.readBinary' : 'host.fs.read', { path })
    const actual = isBinary ? binary(result?.base64, max).length : Buffer.byteLength(sizedText(result?.content, max))
    if (actual !== info.size || (result.size !== undefined && result.size !== actual)) throw new Error('文件大小与读取结果不一致。')
    if (kind) validatePrivate(target, result.content)
    return isBinary ? { base64: result.base64, size: actual } : { content: result.content, size: actual }
  }

  async function write(target, args, isBinary) {
    const { path, kind, digest, reference } = target
    if (kind) {
      if (!digest || isBinary) throw new Error('只允许写入私有 JSON 文件。')
      const content = sizedText(args.content, READ_LIMIT)
      validatePrivate(target, content)
      const info = await stat(path)
      if (info.exists && info.isDir) throw new Error('私有文件目标是目录。')
      return call('host.fs.write', { path, content })
    }
    const match = EXPORT_TEMP.exec(path)
    if ((!reference && !match) || isBinary !== (reference === true || match?.[2].toLowerCase() !== 'html')) throw new Error('只允许写入指定类型的临时文件。')
    if (temporary.size + busy.size > MAX_TEMPORARY || temporary.has(path)) throw new Error('临时文件已存在或数量超过限制。')
    const bytes = isBinary ? binary(args.base64, WRITE_LIMIT) : Buffer.from(sizedText(args.content, READ_LIMIT))
    if (!bytes.length) throw new Error('导出内容不能为空。')
    const extension = reference ? imageExtension(bytes) : null
    const destination = reference ? null : workspacePath(match[1])
    const physical = `${path.slice(0, path.lastIndexOf('/'))}/aicode-temp-${randomUUID()}.tmp`
    if (workspacePath(physical) !== physical) throw new Error('临时文件路径无效。')
    if ((await stat(path, false, { scoped: true })).exists || (await stat(physical, false, { scoped: true })).exists) throw existsError()
    const file = { physical, extension, destination, size: bytes.length, identity: {} }
    if (bytes.length <= READ_LIMIT) file.hash = createHash('sha256').update(bytes).digest('hex')
    const params = isBinary ? { path: physical, base64: args.base64 } : { path: physical, content: args.content }
    const result = await call(isBinary ? 'host.fs.writeBinary' : 'host.fs.write', params, {
      scoped: true, commit: () => temporary.set(path, file),
    })
    if (file.hash && !closed) {
      await call('host.fs.stat', { path: physical }, {
        scoped: true,
        commit(raw) {
          try { verifyIdentity(file, raw, validateStat(raw)) } catch (error) {
            temporary.delete(path)
            throw error
          }
        },
      })
    }
    return reference ? result : { ok: true, temporaryBasename: physical.slice(physical.lastIndexOf('/') + 1) }
  }

  async function removeTemporary(path, file, cleanup = false) {
    if (!file.hash || temporary.get(path) !== file) throw new Error('无法核验临时文件。')
    const options = { scoped: true, cleanup, file }
    await stat(file.physical, false, options)
    const result = await call('host.fs.readBinary', { path: file.physical }, options)
    const bytes = binary(result?.base64, file.size)
    if (bytes.length !== file.size || result.size !== file.size || createHash('sha256').update(bytes).digest('hex') !== file.hash) {
      throw new Error('临时文件已变化。')
    }
    await stat(file.physical, false, options)
    return call('host.fs.delete', { path: file.physical }, { scoped: true, cleanup, commit: () => temporary.delete(path) })
  }

  async function finish(target, to) {
    const file = temporary.get(target.path)
    if (!file || Boolean(file.extension) !== Boolean(target.reference)) throw new Error('只能操作本次运行已写入的临时文件。')
    if (to === undefined) return removeTemporary(target.path, file)
    const destination = workspacePath(to)
    const refs = `${workspace}/refs/`
    if (file.extension ? !destination.startsWith(refs) || destination.slice(refs.length).includes('/')
      || !destination.endsWith(`.${file.extension}`) : destination !== file.destination) throw new Error('临时文件与目标路径不匹配。')
    if ((await stat(destination, false, { scoped: true })).exists) throw existsError()
    const info = await stat(file.physical, false, { scoped: true })
    if (!info.exists || info.isDir || info.size !== file.size) throw new Error('临时文件已变化。')
    return call('host.fs.rename', { from: file.physical, to: destination }, {
      scoped: true, commit: () => temporary.delete(target.path),
    })
  }

  async function fileOperation(method, args) {
    const browse = method === 'fs.stat' || method === 'fs.list'
    if (args.contextKey !== undefined && args.contextKey !== contextKey) {
      if (browse) throw fileTreeError('FS_CONTEXT_CHANGED')
      throw new Error('contextKey 不属于当前工作区。')
    }
    let target
    try { target = targetFor(method === 'fs.rename' ? args.from : args.path) }
    catch (error) {
      if (browse) throw fileTreeError('FS_PATH_UNVERIFIED')
      throw error
    }
    const { path, kind, digest, reference } = target
    if (method === 'fs.stat') {
      const file = temporary.get(path)
      return stat(file?.physical ?? path, true, { scoped: !!file })
    }
    if (method === 'fs.list') {
      if (kind || reference) throw fileTreeError('FS_PATH_UNVERIFIED')
      return list(path)
    }
    if (method === 'fs.read' || method === 'fs.readBinary') return read(target, args, method === 'fs.readBinary')
    if (method === 'fs.mkdir') {
      if (digest || reference) throw new Error('无效的目录。')
      const info = await stat(path, true)
      if (info.exists && !info.isDir) throw new Error('目标不是目录。')
      return call('host.fs.mkdir', { path })
    }
    if (busy.size >= MAX_TEMPORARY || busy.has(path)) throw new Error('当前文件操作尚未完成。')
    busy.add(path)
    try {
      if (method === 'fs.write' || method === 'fs.writeBinary') return await write(target, args, method === 'fs.writeBinary')
      if (method === 'fs.rename') return await finish(target, string(args.to, 'to'))
      if (method === 'fs.delete') return await finish(target)
      throw new Error('文件方法未授权。')
    } finally {
      busy.delete(path)
      if (!busy.size) idle?.()
    }
  }

  const readApproval = approvalReader(sessionId => call('host.chat.listApprovals', { sessionId }))

  async function chatOperation(method, args) {
    if (method === 'chat.createSession') {
      if (creating || sessions.size >= MAX_SESSIONS) throw new Error('已有会话正在创建或本次会话数量超过限制。')
      if (args.title !== undefined) string(args.title, 'title', 100)
      if (args.mode !== undefined && args.mode !== 'build' && args.mode !== 'plan') throw new TypeError('mode 仅允许 build 或 plan。')
      creating = true
      try {
        const result = await call('host.chat.createSession', { ...args })
        const id = string(result?.session?.id, '新会话 ID', 256)
        sessions.add(id)
        return { session: { id } }
      } finally {
        creating = false
      }
    }
    const requested = method === 'chat.setDraft' && args.sessionId === undefined && sessions.size === 1 ? [...sessions][0] : args.sessionId
    const sessionId = string(requested, 'sessionId', 256)
    if (!sessions.has(sessionId)) throw new Error('仅允许操作当前会话或本次新建的会话。')
    if (method === 'chat.sendMessage' || method === 'chat.setDraft') {
      if (typeof args.text !== 'string' || !args.text.trim() || args.text.length > 32000 || args.text.includes('\0')) throw new TypeError('会话文本无效或超过 32000 字符。')
      if (args.append !== undefined && typeof args.append !== 'boolean') throw new TypeError('append 必须是布尔值。')
    }
    if (method === 'chat.listMessages') {
      const limit = args.limit === undefined ? 12 : args.limit
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new RangeError('limit 必须是 1 至 50 的整数。')
      if (args.before !== undefined && args.after !== undefined) throw new TypeError('before 与 after 不能同时提供。')
      const params = { sessionId, limit }
      for (const key of ['before', 'after']) {
        if (args[key] === undefined) continue
        if (!Number.isSafeInteger(args[key]) || args[key] < 0) throw new TypeError(`${key} 必须是非负整数。`)
        params[key] = args[key]
      }
      const listed = await call('host.chat.listMessages', params)
      if (!record(listed) || listed.sessionId !== sessionId || !Array.isArray(listed.messages)
        || listed.messages.length > limit || typeof listed.hasMore !== 'boolean') throw new Error('宿主返回的消息不匹配。')
      const messages = []
      for (const message of listed.messages) {
        if (!record(message) || (message.role !== 'user' && message.role !== 'assistant') || typeof message.content !== 'string') continue
        messages.push({ role: message.role, content: message.content.slice(0, 8000) })
      }
      return { sessionId, messages, hasMore: listed.hasMore }
    }
    const result = await call(`host.${method}`, { ...args, sessionId })
    if (!record(result) || (result.sessionId !== undefined && result.sessionId !== sessionId)) throw new Error('宿主返回的会话不匹配。')
    if (method === 'chat.getSession') {
      if (result.session?.id !== sessionId) throw new Error('宿主返回的会话不匹配。')
      const { id, title, mode } = result.session
      return { session: { id, ...(typeof title === 'string' ? { title } : {}), ...(typeof mode === 'string' ? { mode } : {}) } }
    }
    if (method === 'chat.getRunState') {
      if (result.sessionId !== sessionId || (result.run !== null && !record(result.run))) throw new Error('宿主未返回有效运行状态。')
      if (result.run?.sessionId !== undefined && result.run.sessionId !== sessionId) throw new Error('宿主返回的会话不匹配。')
      const response = { sessionId, run: null }
      const pendingApproval = await readApproval(sessionId)
      current()
      if (typeof pendingApproval === 'boolean') response.pendingApproval = pendingApproval
      if (result.run === null) return response
      const { running, status, error, runId } = result.run
      if (typeof running !== 'boolean' && typeof status !== 'string') throw new Error('宿主未返回有效运行状态。')
      const run = {}
      if (runId != null) run.runId = string(runId, 'runId', 256)
      if (result.run.queued === true) run.queued = true
      if (typeof running === 'boolean') run.running = running
      if (typeof status === 'string') run.status = status
      if (typeof error === 'string') run.error = error
      for (const key of ['startedAt', 'finishedAt']) {
        const value = result.run[key]
        if (value !== undefined) run[key] = Number.isFinite(value) && value >= 0 ? value : null
      }
      return { ...response, run }
    }
    if (typeof result.accepted !== 'boolean') throw new Error('宿主未确认会话操作。')
    return { sessionId, accepted: result.accepted }
  }

  async function operation(method, input = {}) {
    current()
    const args = argumentsFor(method, input)
    if (method.startsWith('fs.')) return fileOperation(method, args)
    if (method.startsWith('chat.')) return chatOperation(method, args)
    if (method === 'clipboard.write') return call('host.clipboard.write', { text: sizedText(args.text, WRITE_LIMIT) })
    if (method === 'share.text') {
      if (typeof args.text !== 'string' || !args.text.trim() || args.text.length > 100000) throw new TypeError('分享文本无效或过大。')
      if (args.title !== undefined) string(args.title, 'title', 100)
      return call('host.share.text', { ...args })
    }
    throw new Error('方法未授权。')
  }

  async function release() {
    if (busy.size) await new Promise(resolve => { idle = resolve })
    for (const [path, file] of temporary) {
      if (cleanupDisabled) break
      try { await removeTemporary(path, file, true) } catch {}
    }
    temporary.clear()
    sessions.clear()
  }

  operation.hasSession = id => !closed && sessions.has(id)
  operation.saveDesign = async ({ path, contextKey: key, before, content }, active) => {
    current()
    if (key !== contextKey || workspacePath(path) !== path || !/\.html?$/iu.test(path) || !active()) {
      throw new Error('请重新打开当前页面后再保存。')
    }
    if (!sizedText(content, READ_LIMIT).trim() || !sizedText(before, READ_LIMIT).trim() || content.includes('\0')) {
      throw new Error('页面内容无效。')
    }
    if (busy.has(path)) throw new Error('当前文件操作尚未完成。')
    busy.add(path)
    try {
      const info = await stat(path, false, { scoped: true, editing: true })
      const expected = Buffer.byteLength(before)
      if (!info.exists || info.isDir || info.size !== expected || !active()) return { ok: false, conflict: true }
      const original = await call('host.fs.read', { path }, { scoped: true })
      if (original?.content !== before || (original.size !== undefined && original.size !== expected) || !active()) {
        return { ok: false, conflict: true }
      }
      if (content !== before) {
        await call('host.fs.write', { path, content }, { scoped: true })
        if (!active()) throw new Error('页面已切换，无法核验保存结果，请重新读取。')
        const saved = await call('host.fs.read', { path }, { scoped: true })
        if (!active() || saved?.content !== content || (saved.size !== undefined && saved.size !== Buffer.byteLength(content))) {
          throw new Error('无法核验保存结果，请重新读取。')
        }
      }
      return { ok: true }
    } finally {
      busy.delete(path)
      if (!busy.size) idle?.()
    }
  }
  operation.allowChatSession = (id) => {
    if (typeof id === 'string' && id.trim() === id && id.length > 0 && id.length <= 256 && !UNSAFE.test(id)) sessions.add(id)
  }
  operation.close = ({ contextChanged = false } = {}) => {
    closed = true
    cleanupDisabled ||= contextChanged
    closing ??= Promise.resolve().then(release)
    return closing
  }
  return operation
}

export default createOperations
