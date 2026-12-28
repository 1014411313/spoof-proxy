import { asCoreError, coreError, err, ok, type ParseResult } from './errors'
import { callAdapter, fileKind, readDirectorySafe, realpathSafe, type CoreFsReadAdapter } from './fs-adapter'

export interface ScreenPath {
  readonly path: string
  readonly state?: string
}

export interface ScreenFile {
  readonly path: string
  readonly file: string
}

const HTML_EXT = /\.html?$/i
const STATE_RE = /^[A-Za-z0-9_-]{1,32}$/
const CONTROL_RE = /[\u0000-\u001f\u007f]/
const MAX_DECODE_DEPTH = 3

function splitPath(input: string): string[] {
  return input.replace(/\\/g, '/').split('/')
}

function decodeRepeated(value: string): string | null {
  let current = value
  for (let depth = 0; depth < MAX_DECODE_DEPTH; depth++) {
    if (/%2e|%2f|%5c|%25/i.test(current)) return null
    if (!current.includes('%')) return current
    try {
      const decoded = decodeURIComponent(current)
      if (decoded === current) return current
      current = decoded
    } catch {
      return null
    }
  }
  return current.includes('%') ? null : current
}

export function parseScreenPath(input: unknown): ParseResult<ScreenPath> {
  if (typeof input !== 'string') return err(coreError('invalid-path', '页面路径必须是字符串'))
  const raw = input.trim()
  if (!raw || CONTROL_RE.test(raw)) return err(coreError('invalid-path', '页面路径为空或含控制字符'))
  const decoded = decodeRepeated(raw)
  if (!decoded || CONTROL_RE.test(decoded)) return err(coreError('invalid-path', '页面路径包含非法编码或控制字符'))
  const value = decoded
  const queryIndex = value.indexOf('?')
  const pathname = queryIndex >= 0 ? value.slice(0, queryIndex) : value
  const query = queryIndex >= 0 ? value.slice(queryIndex + 1) : ''
  if (!pathname || pathname.startsWith('/') || /^[A-Za-z]:/.test(pathname) || pathname.startsWith('\\')) {
    return err(coreError('invalid-path', `页面路径必须是相对路径：${value}`))
  }
  const parts = splitPath(pathname)
  if (parts.some((part) => !part || part === '.' || part === '..' || part.startsWith('.') || part.includes(':') || part.includes('\\'))) {
    return err(coreError('invalid-path', `页面路径不安全：${value}`))
  }
  if (!HTML_EXT.test(parts[parts.length - 1] || '')) return err(coreError('not-html', `页面路径必须是 HTML：${value}`))
  let state: string | undefined
  if (query) {
    const params = query.split('&')
    for (const parameter of params) {
      const [rawKey, rawValue = ''] = parameter.split('=', 2)
      if (rawKey === 'state') {
        try { state = decodeURIComponent(rawValue) } catch { return err(coreError('invalid-path', `状态参数编码不对：${value}`)) }
        if (!STATE_RE.test(state)) return err(coreError('invalid-path', `状态名不安全：${state}`))
      } else if (rawKey) {
        return err(coreError('invalid-path', `页面路径只允许 state 参数：${value}`))
      }
    }
  }
  return ok({ path: parts.join('/'), ...(state ? { state } : {}) })
}

export function joinSafePath(root: string, relative: string): ParseResult<string> {
  const parsed = parseScreenPath(relative)
  if (!parsed.ok) return parsed
  const separator = root.includes('\\') && !root.includes('/') ? '\\' : '/'
  return ok(`${root.replace(/[\\/]$/, '')}${separator}${parsed.value.path.split('/').join(separator)}`)
}

export async function resolveScreenPath(root: string, input: unknown, fs: CoreFsReadAdapter): Promise<ParseResult<ScreenFile & ScreenPath>> {
  const parsed = parseScreenPath(input)
  if (!parsed.ok) return parsed
  const absolute = joinSafePath(root, parsed.value.path)
  if (!absolute.ok) return absolute
  let stat
  try { stat = await callAdapter(fs.stat(absolute.value)) } catch (error) { return err(asCoreError(error)) }
  if (!stat) return err(coreError('not-found', `找不到页面：${parsed.value.path}`, { path: parsed.value.path }))
  if (fileKind(stat) !== 'file') return err(coreError('invalid-path', `页面不是普通文件：${parsed.value.path}`))
  let rootPath: string
  let filePath: string
  try {
    rootPath = await realpathSafe(fs, root)
    filePath = await realpathSafe(fs, absolute.value)
  } catch (error) { return err(asCoreError(error, 'invalid-path')) }
  const normalizedRoot = rootPath.replace(/[\\/]$/, '')
  const separator = normalizedRoot.includes('\\') && !normalizedRoot.includes('/') ? '\\' : '/'
  if (filePath !== normalizedRoot && !filePath.startsWith(normalizedRoot + separator)) {
    return err(coreError('invalid-path', `页面真实路径越出设计根目录：${parsed.value.path}`, { root: normalizedRoot, file: filePath }))
  }
  if (!HTML_EXT.test(filePath)) return err(coreError('not-html', `页面真实路径不是 HTML：${parsed.value.path}`))
  return ok({ ...parsed.value, file: filePath })
}

export async function listScreens(root: string, fs: CoreFsReadAdapter, order: readonly string[] = []): Promise<ParseResult<readonly ScreenFile[]>> {
  let entries
  try { entries = await readDirectorySafe(fs, root) } catch (error) { return err(asCoreError(error)) }
  const available = new Map<string, { readonly name: string; readonly at: number }>()
  for (const entry of entries) {
    if (entry.kind !== 'file' || entry.name.startsWith('.') || entry.name.startsWith('_') || !HTML_EXT.test(entry.name)) continue
    const path = parseScreenPath(entry.name)
    if (!path.ok) continue
    available.set(path.value.path.toLowerCase(), { name: path.value.path, at: entry.birthTimeMs ?? entry.mtimeMs ?? 0 })
  }
  const ranked = new Map(order.map((name, index) => [name.toLowerCase(), index]))
  const files = [...available.values()].sort((left, right) => {
    const leftRank = ranked.get(left.name.toLowerCase())
    const rightRank = ranked.get(right.name.toLowerCase())
    if (leftRank !== undefined || rightRank !== undefined) return (leftRank ?? Number.MAX_SAFE_INTEGER) - (rightRank ?? Number.MAX_SAFE_INTEGER)
    return left.at - right.at || left.name.localeCompare(right.name)
  })
  const output: ScreenFile[] = []
  for (const item of files) {
    const absolute = joinSafePath(root, item.name)
    if (absolute.ok) output.push({ path: item.name, file: absolute.value })
  }
  return ok(output)
}

export function screenKey(screen: ScreenPath): string {
  return screen.state ? `${screen.path}?state=${screen.state}` : screen.path
}

export function expandScreenStates(screens: readonly ScreenPath[], states: Readonly<Record<string, readonly string[]>>, maxPerScreen = 6, maxExtra = 12): readonly ScreenPath[] {
  if (!Number.isSafeInteger(maxPerScreen) || maxPerScreen < 1 || !Number.isSafeInteger(maxExtra) || maxExtra < 0) throw coreError('invalid-input', '状态展开上限必须是非负整数')
  const output: ScreenPath[] = []
  let extra = 0
  for (const screen of screens) {
    const declared = states[screen.path] ?? []
    const valid = [...new Set(declared)].filter((state) => STATE_RE.test(state))
    if (valid.length < 2 || screen.state) {
      output.push(screen)
      continue
    }
    output.push({ path: screen.path, state: valid[0] })
    for (const state of valid.slice(1, maxPerScreen)) {
      if (extra >= maxExtra) break
      output.push({ path: screen.path, state })
      extra++
    }
  }
  return output
}
