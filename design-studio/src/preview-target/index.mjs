import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HTML_EXT = /\.html?$/i
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]'])
const SECRET_SEGMENT = /^\.(?:git|svn|hg|ssh|gnupg|aws|azure|docker|kube|env(?:\..*)?|envrc|npmrc|yarnrc(?:\.yml)?|netrc|pypirc|htpasswd|git-credentials)$/i
const SECRET_NAME = /^(?:id_rsa|id_ed25519|id_ecdsa|credentials?(?:\.[^/]*)?|secrets?(?:\.[^/]*)?|authorized_keys|known_hosts|config\.json)$/i
const PRIVATE_KEY_EXT = /\.(?:pem|key|p12|pfx)$/i
const MAX_SCREENS = 60

export const PREVIEW_TARGET_ERROR_CODES = Object.freeze([
  'invalid-path', 'path-traversal', 'hidden-sensitive-path', 'adapter-required', 'not-found',
  'permission-denied', 'adapter-error', 'outside-workspace', 'invalid-workspace', 'no-html-files',
  'invalid-target-kind', 'not-html', 'invalid-server-path', 'unsafe-server-path', 'invalid-port',
  'non-local-server', 'invalid-file-url', 'unsupported-target-protocol', 'invalid-page-path',
  'invalid-resource-root', 'resource-out-of-scope', 'resource-not-file', 'invalid-resource-url',
  'unsafe-resource-url', 'invalid-input',
])

export class PreviewTargetError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'PreviewTargetError'
    this.code = code
    this.details = Object.freeze({ ...details })
  }
}

function fail(code, message, details) {
  throw new PreviewTargetError(code, message, details)
}

function asPath(value, field) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    fail('invalid-path', `${field} 必须是非空且不含 NUL 的路径`, { field })
  }
  return value.trim()
}

function inside(root, candidate) {
  const rel = path.relative(root, candidate)
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`))
}

function normalizeQuoted(value) {
  const text = String(value ?? '').trim()
  if (text.length >= 2) {
    const first = text[0]
    const last = text.at(-1)
    if ((first === '"' && last === '"') || (first === "'" && last === "'") || (first === '“' && last === '”')) {
      return text.slice(1, -1).trim()
    }
  }
  return text
}

function isSensitiveSegment(segment) {
  const name = segment.toLowerCase()
  return segment.startsWith('.') || SECRET_SEGMENT.test(name) || SECRET_NAME.test(name) || PRIVATE_KEY_EXT.test(name)
}

function assertSafeSegments(segments, field = 'path') {
  for (const segment of segments) {
    if (segment === '..') fail('path-traversal', `${field} 不允许越过目标根目录`, { segment })
    if (isSensitiveSegment(segment)) fail('hidden-sensitive-path', `${field} 不允许访问隐藏或敏感文件`, { segment })
  }
}

function assertNoTraversalInput(value) {
  for (const rawSegment of String(value).split(/[\\/]+/)) {
    let segment = rawSegment
    try { segment = decodeURIComponent(rawSegment) } catch {}
    if (segment.split(/[\\/]+/).some((part) => part === '..')) {
      fail('path-traversal', '目标路径不允许包含 .. 路径段', { target: String(value) })
    }
  }
}

function workspaceRelative(workspaceRoot, candidate) {
  const rel = path.relative(workspaceRoot, candidate)
  return rel ? rel.split(path.sep) : []
}

async function adapterCall(adapter, method, value, details = {}) {
  const selected = method === 'readdir' && typeof adapter?.readdir !== 'function' ? 'readDirectory' : method
  if (!adapter || typeof adapter[selected] !== 'function') {
    fail('adapter-required', `文件系统 adapter 缺少 ${selected}()`, { method: selected })
  }
  try {
    const result = await adapter[selected](value)
    if ((selected === 'stat' || selected === 'realpath') && result == null) fail('not-found', `找不到路径：${value}`, { ...details, path: value })
    if (selected === 'readDirectory' && Array.isArray(result)) return result.map((item) => typeof item === 'string' ? item : ({ ...item, type: item?.kind, birthtimeMs: item?.birthtimeMs ?? item?.birthTimeMs }))
    return result
  } catch (error) {
    if (error instanceof PreviewTargetError) throw error
    const code = error && typeof error === 'object' && 'code' in error ? error.code : ''
    if (code === 'ENOENT' || code === 'NOT_FOUND') {
      fail('not-found', `找不到路径：${value}`, { ...details, path: value })
    }
    if (code === 'EACCES' || code === 'EPERM') {
      fail('permission-denied', `没有权限访问路径：${value}`, { ...details, path: value })
    }
    fail('adapter-error', `文件系统 adapter 读取路径失败：${value}`, {
      ...details,
      path: value,
      adapterCode: typeof code === 'string' ? code : '',
    })
  }
}

async function realPath(adapter, value, details) {
  const result = await adapterCall(adapter, 'realpath', value, details)
  if (result == null) fail('not-found', `找不到路径：${value}`, { ...details, path: value })
  if (typeof result !== 'string' || !result) {
    fail('adapter-error', `realpath() 没有返回有效路径：${value}`, { ...details, path: value })
  }
  return path.resolve(result)
}

async function fileStats(adapter, value, details) {
  const result = await adapterCall(adapter, 'stat', value, details)
  if (!result || typeof result !== 'object') {
    fail('adapter-error', `stat() 没有返回有效信息：${value}`, { ...details, path: value })
  }
  return result
}

function isFile(stats) {
  return typeof stats.isFile === 'function' ? stats.isFile() : stats.kind === 'file' || stats.type === 'file' || stats.isFile === true
}

function isDirectory(stats) {
  return typeof stats.isDirectory === 'function' ? stats.isDirectory() : stats.kind === 'directory' || stats.type === 'directory' || stats.isDirectory === true
}

function manifestFiles(manifest) {
  if (!manifest || !Array.isArray(manifest.screens)) return []
  const result = []
  for (const item of manifest.screens) {
    const name = typeof item === 'string' ? item : item && typeof item.file === 'string' ? item.file : ''
    if (!name || name.includes('/') || name.includes('\\') || !HTML_EXT.test(name) || isSensitiveSegment(name)) continue
    if (!result.includes(name.toLowerCase())) result.push(name.toLowerCase())
  }
  return result
}

async function manifestOrder(adapter, root) {
  if (!adapter || typeof adapter.readFile !== 'function') return []
  const candidate = path.join(root, 'design.json')
  try {
    const canonical = await realPath(adapter, candidate, { role: 'manifest' })
    if (!inside(root, canonical)) return []
    const stats = await fileStats(adapter, canonical, { role: 'manifest' })
    if (!isFile(stats) || (Number.isFinite(stats.size) && stats.size > 256 * 1024)) return []
    const source = await adapter.readFile(canonical)
    if (source == null) return []
    const text = typeof source === 'string' ? source : source instanceof Uint8Array ? new TextDecoder().decode(source) : ''
    return manifestFiles(JSON.parse(text))
  } catch {
    return []
  }
}

export function sortDesignScreens(screens, order = []) {
  if (!Array.isArray(screens)) return []
  const rank = new Map()
  for (const [index, name] of (Array.isArray(order) ? order : []).entries()) {
    if (typeof name === 'string' && !rank.has(name.toLowerCase())) rank.set(name.toLowerCase(), index)
  }
  return screens
    .filter((screen) => screen && typeof screen.name === 'string' && HTML_EXT.test(screen.name) && !isSensitiveSegment(screen.name))
    .map((screen, index) => ({
      name: screen.name,
      born: Number.isFinite(screen.birthtimeMs) && screen.birthtimeMs > 0
        ? screen.birthtimeMs
        : Number.isFinite(screen.ctimeMs) && screen.ctimeMs > 0 ? screen.ctimeMs : 0,
      index,
    }))
    .sort((a, b) => {
      const ar = rank.get(a.name.toLowerCase())
      const br = rank.get(b.name.toLowerCase())
      if (ar !== undefined || br !== undefined) {
        if (ar === undefined) return 1
        if (br === undefined) return -1
        if (ar !== br) return ar - br
      }
      return a.born - b.born || a.name.localeCompare(b.name) || a.index - b.index
    })
    .slice(0, MAX_SCREENS)
    .map(({ name }) => name)
}

async function listDirectoryScreens(root, adapter) {
  const entries = await adapterCall(adapter, 'readdir', root, { role: 'design-directory' })
  if (!Array.isArray(entries)) fail('adapter-error', `readdir() 没有返回数组：${root}`, { path: root })
  const candidates = []
  for (const item of entries) {
    const name = typeof item === 'string' ? item : item && typeof item.name === 'string' ? item.name : ''
    if (!name || name.includes('/') || name.includes('\\\\') || !HTML_EXT.test(name) || name.startsWith('_') || isSensitiveSegment(name)) continue
    const directoryBirth = item && typeof item === 'object' ? item.birthtimeMs ?? item.birthTimeMs : undefined
    const candidate = path.join(root, name)
    let canonical
    let stats
    try {
      canonical = await realPath(adapter, candidate, { role: 'design-screen' })
      if (!inside(root, canonical)) continue
      assertSafeSegments(workspaceRelative(root, canonical), 'screen path')
      stats = await fileStats(adapter, canonical, { role: 'design-screen' })
    } catch (error) {
      if (error instanceof PreviewTargetError && ['hidden-sensitive-path', 'not-found', 'permission-denied'].includes(error.code)) continue
      throw error
    }
    if (!isFile(stats)) continue
    candidates.push({ name, birthtimeMs: Number.isFinite(directoryBirth) ? directoryBirth : stats.birthtimeMs, ctimeMs: stats.ctimeMs })
  }
  return sortDesignScreens(candidates, await manifestOrder(adapter, root))
}

function localServerPath(rawPath, query = '') {
  const parts = String(rawPath || '/').split('/')
  for (const raw of parts) {
    let decoded = raw
    try {
      for (let depth = 0; depth < 4; depth++) {
        const next = decodeURIComponent(decoded)
        if (next === decoded) break
        decoded = next
      }
    } catch {
      fail('invalid-server-path', '开发服务器路由包含无效 URL 编码', { path: rawPath })
    }
    if (/%[\\da-f]{2}/i.test(decoded)) fail('invalid-server-path', '开发服务器路由编码层数过多', { path: rawPath })
    if (decoded.includes('\0')) fail('invalid-server-path', '开发服务器路由包含 NUL 字符', { path: rawPath })
    if (decoded.split(/[\\/]/).some((part) => part === '..' || SECRET_SEGMENT.test(part) || SECRET_NAME.test(part) || PRIVATE_KEY_EXT.test(part))) {
      fail('unsafe-server-path', '开发服务器路由不能访问路径外部或敏感文件', { path: rawPath })
    }
  }
  const pathname = rawPath && rawPath.startsWith('/') ? rawPath : `/${rawPath || ''}`
  return `${pathname || '/'}${query}`
}

export function parseDevServerTarget(input) {
  if (typeof input !== 'string' && !(typeof input === 'number' && Number.isInteger(input))) return null
  const value = normalizeQuoted(input)
  if (typeof input === 'number' && Number.isInteger(input)) return serverTarget(input, 'localhost', '/', 'http:')
  if (typeof input !== 'string' || !value) return null
  if (/^\d+$/.test(value)) return serverTarget(Number(value), 'localhost', '/', 'http:')
  const match = /^(?:(https?):\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d+)(\/[^?#]*)?(\?[^#]*)?(?:#(.*))?$/i.exec(value)
  if (!match) {
    if (/^https?:\/\//i.test(value)) {
      fail('non-local-server', '只允许 localhost、127.0.0.1 或 ::1 上的开发服务器', { target: value })
    }
    return null
  }
  const protocol = `${(match[1] || 'http').toLowerCase()}:`
  const pathname = localServerPath(match[4] || '/', match[5] || '')
  const target = serverTarget(Number(match[3]), match[2].toLowerCase(), pathname, protocol)
  return Object.freeze({ ...target, hash: match[6] ? `#${match[6]}` : '' })
}

function serverTarget(port, host, pathname, protocol) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    fail('invalid-port', `开发服务器端口必须在 1 到 65535 之间：${port}`, { port })
  }
  if (!LOCAL_HOSTS.has(host.toLowerCase())) fail('non-local-server', `不允许访问非本机开发服务器：${host}`, { host })
  const origin = `${protocol}//${host}:${port}`
  return Object.freeze({ kind: 'proxy', protocol, host, port, path: pathname, pathname, origin, url: `${origin}${pathname}` })
}

function parseFileInput(input) {
  const value = normalizeQuoted(input)
  if (!value || value.includes('\0')) fail('invalid-path', '目标路径不能为空或包含 NUL 字符')
  if (/^file:/i.test(value)) {
    assertNoTraversalInput(value)
    let url
    try { url = new URL(value) } catch { fail('invalid-file-url', 'file URL 格式无效') }
    if (url.protocol !== 'file:' || (url.hostname && url.hostname !== 'localhost')) {
      fail('invalid-file-url', 'file URL 只能指向本机')
    }
    try { return fileURLToPath(url) } catch { fail('invalid-file-url', 'file URL 路径无效') }
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/^[a-z]:[\\/]/i.test(value)) {
    fail('unsupported-target-protocol', '目标只支持本地 HTML 路径或 localhost 开发服务器', { target: value })
  }
  return value
}

function chooseEntry(screens) {
  return screens.find((name) => name === 'index.html') || screens.find((name) => name.toLowerCase() === 'index.html') || screens[0] || ''
}

export async function resolvePreviewTarget(input, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    fail('invalid-input', '目标选项必须是对象')
  }
  if (typeof input !== 'string' && !(typeof input === 'number' && Number.isInteger(input))) {
    fail('invalid-input', '目标必须是本地路径字符串或整数端口')
  }
  const server = parseDevServerTarget(input)
  if (server) return server
  const raw = parseFileInput(input)
  assertNoTraversalInput(raw)
  const workspaceInput = asPath(options.workspaceRoot, 'workspaceRoot')
  const cwdInput = typeof options.cwd === 'string' && options.cwd.trim() ? options.cwd.trim() : workspaceInput
  const workspace = path.resolve(workspaceInput)
  const cwd = path.resolve(cwdInput)
  const requested = path.resolve(cwd, raw)
  if (!inside(workspace, requested)) {
    fail('outside-workspace', '目标路径必须位于当前工作区内', { workspaceRoot: workspace, target: requested })
  }
  assertSafeSegments(workspaceRelative(workspace, requested), 'target path')

  const adapter = options.adapter
  const workspaceReal = await realPath(adapter, workspace, { role: 'workspace-root' })
  const workspaceStats = await fileStats(adapter, workspaceReal, { role: 'workspace-root' })
  if (!isDirectory(workspaceStats)) fail('invalid-workspace', '当前工作区根路径不是目录', { workspaceRoot: workspace })

  const selectedReal = await realPath(adapter, requested, { role: 'target' })
  if (!inside(workspaceReal, selectedReal)) {
    fail('outside-workspace', '目标路径经软链接解析后越过当前工作区', { workspaceRoot: workspaceReal, target: selectedReal })
  }
  assertSafeSegments(workspaceRelative(workspaceReal, selectedReal), 'resolved target path')
  const selectedStats = await fileStats(adapter, selectedReal, { role: 'target' })
  if (isDirectory(selectedStats)) {
    const screens = await listDirectoryScreens(selectedReal, adapter)
    if (!screens.length) fail('no-html-files', `设计目录中没有可预览的 HTML 文件：${selectedReal}`, { root: selectedReal })
    const entry = chooseEntry(screens)
    return Object.freeze({ kind: 'file', root: selectedReal, file: path.join(selectedReal, entry), scope: 'directory', directory: true, screens: Object.freeze(screens) })
  }
  if (!isFile(selectedStats)) fail('invalid-target-kind', '目标必须是 HTML 文件或设计目录', { target: selectedReal })
  if (!HTML_EXT.test(selectedReal)) fail('not-html', `只能预览 .html 或 .htm 文件：${selectedReal}`, { target: selectedReal })
  const root = path.dirname(selectedReal)
  const screens = await listDirectoryScreens(root, adapter)
  return Object.freeze({ kind: 'file', root, file: selectedReal, scope: 'file', directory: false, screens: Object.freeze(screens) })
}

function splitResourceUrl(value) {
  const text = String(value ?? '').trim()
  if (text.includes('\0')) fail('invalid-resource-url', '资源 URL 不能包含 NUL 字符')
  const hashIndex = text.indexOf('#')
  const beforeHash = hashIndex >= 0 ? text.slice(0, hashIndex) : text
  const hash = hashIndex >= 0 ? text.slice(hashIndex) : ''
  const queryIndex = beforeHash.indexOf('?')
  const pathname = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash
  const query = queryIndex >= 0 ? beforeHash.slice(queryIndex) : ''
  return { text, pathname, query, hash }
}

function relativePagePath(value) {
  const text = asPath(value, 'page').replaceAll('\\', '/')
  if (text.startsWith('/') || /^[a-z]:/i.test(text)) {
    fail('invalid-page-path', '页面路径必须相对于设计目录根路径', { page: text })
  }
  const parts = text.split('/').filter((part) => part && part !== '.')
  assertSafeSegments(parts, 'page path')
  if (!parts.length) fail('invalid-page-path', '页面路径不能为空', { page: text })
  return parts.join('/')
}

async function checkResourceAdapter(adapter, root, candidate) {
  if (!adapter) return { path: candidate, exists: null }
  const realRoot = await realPath(adapter, root, { role: 'resource-root' })
  const rootStats = await fileStats(adapter, realRoot, { role: 'resource-root' })
  if (!isDirectory(rootStats)) fail('invalid-resource-root', '资源根路径不是目录', { root: realRoot })
  let current = candidate
  let finalReal = null
  let exists = false
  for (;;) {
    try {
      finalReal = await realPath(adapter, current, { role: 'resource' })
      exists = current === candidate
      break
    } catch (error) {
      if (!(error instanceof PreviewTargetError) || error.code !== 'not-found') throw error
      if (current === root) {
        finalReal = realRoot
        break
      }
      const parent = path.dirname(current)
      if (parent === current || !inside(root, parent)) {
        fail('resource-out-of-scope', '资源 URL 越过设计目录根路径', { path: candidate })
      }
      current = parent
    }
  }
  if (!finalReal || !inside(realRoot, finalReal)) {
    fail('resource-out-of-scope', '资源经软链接解析后越过设计目录根路径', { root: realRoot, path: candidate })
  }
  assertSafeSegments(workspaceRelative(realRoot, finalReal), 'resolved resource path')
  if (exists) {
    const stats = await fileStats(adapter, finalReal, { role: 'resource' })
    if (!isFile(stats)) fail('resource-not-file', '资源 URL 必须指向文件', { path: finalReal })
  }
  return { path: exists ? finalReal : candidate, exists }
}

export async function resolveResourceUrl(resourceUrl, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    fail('invalid-input', '资源选项必须是对象')
  }
  if (typeof resourceUrl !== 'string') fail('invalid-input', '资源 URL 必须是字符串')
  const { root, page, adapter } = options
  const rootPath = path.resolve(asPath(root, 'root'))
  const pageInput = relativePagePath(page)
  const { text, pathname, query, hash } = splitResourceUrl(resourceUrl)
  if (!text || text.startsWith('#') || text.startsWith('?')) {
    const candidate = path.resolve(rootPath, ...pageInput.split('/'))
    const checked = await checkResourceAdapter(adapter, rootPath, candidate)
    return Object.freeze({ kind: 'local', path: checked.path, relativePath: pageInput, exists: checked.exists, query, hash, url: `${pathname}${query}${hash}` })
  }
  if (/^(?:https?:)?\/\//i.test(text) || /^blob:/i.test(text)) {
    return Object.freeze({ kind: 'external', url: text })
  }
  if (/^data:/i.test(text)) {
    if (!/^data:image\/(?:png|gif|jpe?g|webp|avif|x-icon);/i.test(text)) {
      fail('unsafe-resource-url', '只允许内嵌图片 data URL', { url: text.slice(0, 200) })
    }
    return Object.freeze({ kind: 'external', url: text })
  }
  if (/^(?:javascript|vbscript|file):/i.test(text) || /^[a-z][a-z\d+.-]*:/i.test(text)) {
    fail('unsafe-resource-url', '资源 URL 使用了不允许的协议', { url: text.slice(0, 200) })
  }
  if (pathname.includes('\\')) fail('invalid-resource-url', '资源 URL 必须使用正斜线', { url: text.slice(0, 200) })
  const pagePath = pageInput.replaceAll('\\', '/')
  const pageSegments = pagePath.split('/').filter(Boolean)
  assertSafeSegments(pageSegments, 'page path')
  const parts = pathname.startsWith('/') ? [] : pageSegments.slice(0, -1)
  const encodedParts = pathname.split('/')
  for (const rawSegment of encodedParts) {
    let decoded = rawSegment
    try {
      for (let depth = 0; depth < 4; depth++) {
        const next = decodeURIComponent(decoded)
        if (next === decoded) break
        decoded = next
      }
    } catch {
      fail('invalid-resource-url', '资源 URL 包含无效编码', { url: text.slice(0, 200) })
    }
    if (/%[\\da-f]{2}/i.test(decoded)) fail('invalid-resource-url', '资源 URL 编码层数过多', { url: text.slice(0, 200) })
    if (decoded.includes('\0')) fail('invalid-resource-url', '资源 URL 包含 NUL 字符', { url: text.slice(0, 200) })
    const segments = decoded.split(/[\\/]/)
    for (const segment of segments) {
      if (!segment || segment === '.') continue
      if (segment === '..') {
        if (!parts.length) fail('resource-out-of-scope', '相对资源 URL 越过设计目录根路径', { url: text.slice(0, 200) })
        parts.pop()
        continue
      }
      if (isSensitiveSegment(segment)) fail('hidden-sensitive-path', '资源 URL 不允许访问隐藏或敏感文件', { segment })
      parts.push(segment)
    }
  }
  const relativePath = parts.join('/')
  if (!relativePath) fail('invalid-resource-url', '资源 URL 没有指向文件', { url: text.slice(0, 200) })
  const candidate = path.resolve(rootPath, ...parts)
  if (!inside(rootPath, candidate)) fail('resource-out-of-scope', '资源 URL 越过设计目录根路径', { path: candidate })
  const checked = await checkResourceAdapter(adapter, rootPath, candidate)
  return Object.freeze({ kind: 'local', path: checked.path, relativePath, exists: checked.exists, query, hash, url: `${pathname}${query}${hash}` })
}
