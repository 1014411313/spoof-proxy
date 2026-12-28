import { asCoreError, coreError, err, ok, type ParseResult } from './errors'
import { callAdapter, fileKind, realpathSafe, readDirectorySafe, type CoreFsReadAdapter, type FileStatLike } from './fs-adapter'

export interface FileTarget {
  readonly kind: 'file'
  readonly file: string
  readonly root: string
  readonly directory: boolean
}

export interface ProxyTarget {
  readonly kind: 'proxy'
  readonly port: number
  readonly path: string
}

export type DesignTarget = FileTarget | ProxyTarget

export interface ResolveTargetOptions {
  readonly cwd?: string
  readonly home?: string
  readonly platform?: 'win32' | 'linux' | 'darwin' | 'other'
  readonly fs: CoreFsReadAdapter
}

const HTML_EXT = /\.html?$/i
const LOCAL_URL = /^(?:https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})(\/[^\s]*)?$/i
const POSIX_ABSOLUTE = /^\//
const WINDOWS_ABSOLUTE = /^[A-Za-z]:[\\/]/

export function fromBashPath(value: string, platform: ResolveTargetOptions['platform'] = 'other'): string {
  if (platform !== 'win32') return value
  const match = /^\/([a-zA-Z])(?:\/(.*))?$/.exec(value)
  return match ? `${match[1].toUpperCase()}:\\${(match[2] || '').replace(/\//g, '\\')}` : value
}

export function normalizePath(value: string, cwd: string): string {
  const windows = /^[A-Za-z]:[\\/]/.test(value)
  const separator = windows ? /[\\/]+/ : /\/+/ 
  const prefix = windows ? value.slice(0, 2).toUpperCase() + '\\' : value.startsWith('/') ? '/' : ''
  const body = windows ? value.slice(2) : value.replace(/^\/+/, '')
  const parts = body.split(separator)
  const output: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (output.length && output[output.length - 1] !== '..') output.pop()
      else if (!prefix) output.push('..')
    } else output.push(part)
  }
  const joined = output.join(windows ? '\\' : '/')
  if (prefix) return prefix + joined
  if (value.startsWith('/')) return '/' + joined
  return joined || cwd
}

export function resolvePath(value: string, cwd: string, home?: string, platform: ResolveTargetOptions['platform'] = 'other'): string {
  let pathValue = fromBashPath(value, platform)
  if (pathValue === '~' || pathValue.startsWith('~/') || pathValue.startsWith('~\\')) {
    if (!home) throw coreError('invalid-path', '波浪线路径需要 home 目录')
    pathValue = home + pathValue.slice(1)
  }
  if (WINDOWS_ABSOLUTE.test(pathValue) || POSIX_ABSOLUTE.test(pathValue)) return normalizePath(pathValue, cwd)
  return normalizePath(`${cwd}/${pathValue}`, cwd)
}

function proxyTarget(portValue: string | number, pathname = '/'): ParseResult<ProxyTarget> {
  const port = Number(portValue)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return err(coreError('invalid-path', `端口不对：${String(portValue)}`))
  return ok({ kind: 'proxy', port, path: pathname.startsWith('/') ? pathname : `/${pathname}` })
}

function unquote(value: string): string {
  const match = /^(["'“])(.*)(["'”])$/.exec(value)
  if (match && (match[1] === match[3] || (match[1] === '“' && match[3] === '”'))) return match[2].trim()
  return value
}

function decodeFilePath(raw: string): string {
  if (!raw.includes('%')) return raw
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function htmlEntries(entries: readonly { name: string; kind: string; birthTimeMs?: number; mtimeMs?: number }[]): string[] {
  return entries
    .filter((entry) => entry.kind === 'file' && HTML_EXT.test(entry.name) && !entry.name.startsWith('.') && !entry.name.startsWith('_'))
    .map((entry) => ({ ...entry, at: entry.birthTimeMs ?? entry.mtimeMs ?? 0 }))
    .sort((left, right) => left.at - right.at || left.name.localeCompare(right.name))
    .map((entry) => entry.name)
}

async function selectDirectoryEntry(directory: string, fs: CoreFsReadAdapter): Promise<string | null> {
  const entries = await readDirectorySafe(fs, directory)
  const files = htmlEntries(entries)
  return files.find((name) => name.toLowerCase() === 'index.html') ?? files[0] ?? null
}

async function resolveFilePath(raw: string, options: ResolveTargetOptions): Promise<ParseResult<FileTarget>> {
  const cwd = options.cwd ?? '.'
  let file = raw
  if (/^file:\/\//i.test(file)) {
    file = file.slice(7).replace(/^\/{2}/, '/')
    if (options.platform === 'win32' && /^\/[a-z]:[\\/]/i.test(file)) file = file.slice(1)
  }
  const original = resolvePath(file, cwd, options.home, options.platform)
  const originalStat = file.includes('%') ? await callAdapter(options.fs.stat(original)) : null
  file = originalStat ? original : resolvePath(decodeFilePath(file), cwd, options.home, options.platform)
  const stat = originalStat ?? await callAdapter(options.fs.stat(file))
  if (!stat) return err(coreError('not-found', `找不到：${file}`, { path: file }))
  const kind = fileKind(stat)
  if (kind === 'symlink') return err(coreError('invalid-path', `不能预览软链接：${file}`, { path: file }))
  if (kind === 'directory') {
    const canonical = await realpathSafe(options.fs, file)
    const selected = await selectDirectoryEntry(canonical, options.fs)
    if (!selected) return err(coreError('not-html', `这个文件夹里没有 HTML 文件：${file}`, { path: file }))
    const targetFile = normalizePath(`${canonical}/${selected}`, cwd)
    return ok({ kind: 'file', file: targetFile, root: canonical, directory: true })
  }
  if (kind !== 'file') return err(coreError('invalid-path', `只能预览普通 HTML 文件：${file}`, { path: file }))
  if (!HTML_EXT.test(file)) return err(coreError('not-html', `只能预览 .html 文件：${file}`, { path: file }))
  const separator = file.includes('\\') && !file.includes('/') ? '\\' : '/'
  const parentIndex = file.lastIndexOf(separator)
  const parentPath = parentIndex === 0 ? separator : file.slice(0, Math.max(0, parentIndex))
  const name = file.slice(parentIndex + 1)
  const parent = await realpathSafe(options.fs, parentPath)
  const canonical = await realpathSafe(options.fs, file)
  const root = parent === separator ? parent : parent.replace(/[\\/]$/, '')
  const expected = root === separator ? `${separator}${name}` : `${root}${separator}${name}`
  if (canonical !== expected) return err(coreError('invalid-path', `不能预览软链接目标：${file}`, { path: file }))
  return ok({ kind: 'file', file: canonical, root, directory: false })
}

export async function parseTarget(input: unknown, options: ResolveTargetOptions): Promise<ParseResult<DesignTarget>> {
  if (typeof input !== 'string') return err(coreError('invalid-input', '地址必须是字符串'))
  const value = unquote(input.trim())
  if (!value) return err(coreError('invalid-input', '地址是空的'))
  if (/^\d{2,5}$/.test(value)) return proxyTarget(value)
  const local = LOCAL_URL.exec(value)
  if (local) return proxyTarget(local[2], local[3] || '/')
  if (/^https?:\/\//i.test(value)) return err(coreError('invalid-path', '只能预览本机页面或本地 HTML 文件'))
  try {
    return await resolveFilePath(value, options)
  } catch (error) {
    return err(asCoreError(error))
  }
}

export function targetLabel(target: DesignTarget): string {
  if (target.kind === 'proxy') return `localhost:${target.port}${target.path === '/' ? '' : target.path}`
  const separator = target.file.includes('\\') ? '\\' : '/'
  return target.file.slice(target.file.lastIndexOf(separator) + 1)
}

export function targetEquals(left: DesignTarget | null | undefined, right: DesignTarget | null | undefined): boolean {
  if (!left || !right || left.kind !== right.kind) return false
  if (left.kind === 'proxy' && right.kind === 'proxy') return left.port === right.port && left.path === right.path
  if (left.kind === 'file' && right.kind === 'file') return left.file === right.file && left.root === right.root
  return false
}

export function targetUrl(target: DesignTarget, origin: string): string {
  if (target.kind === 'proxy') return origin.replace(/\/$/, '') + target.path
  const relative = target.file.startsWith(target.root) ? target.file.slice(target.root.length).replace(/^[/\\]/, '') : target.file
  const encoded = relative.split(/[\\/]/).map(encodeURIComponent).join('/')
  return `${origin.replace(/\/$/, '')}/${encoded}`
}

export async function assertTargetReadable(target: DesignTarget, fs: CoreFsReadAdapter): Promise<ParseResult<FileStatLike>> {
  if (target.kind === 'proxy') return err(coreError('invalid-path', '开发服务器目标没有本地文件'))
  const stat = await callAdapter(fs.stat(target.file))
  return stat ? ok(stat) : err(coreError('not-found', `找不到：${target.file}`))
}
