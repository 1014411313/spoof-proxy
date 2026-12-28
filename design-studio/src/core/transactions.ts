import { CoreError, coreError, err, ok, type ParseResult } from './errors'
import { callAdapter, decodeText, textBytes, type CoreFsAdapter, type FileData } from './fs-adapter'

export interface LockStatus {
  readonly state: 'acquired' | 'bypassed' | 'released-with-error'
  readonly path: string
  readonly attempts: number
  readonly reason?: string
}

export interface LockOptions {
  readonly timeoutMs?: number
  readonly staleMs?: number
  readonly backoffMs?: number
  readonly failOpen?: boolean
}

export interface LockResult<T> {
  readonly value: T
  readonly status: LockStatus
}

export interface AtomicWriteOptions extends LockOptions {
  readonly file: string
  readonly lockFile?: string
  readonly tempFile?: string
}

function nowOf(fs: CoreFsAdapter): number {
  return fs.now ? fs.now() : Date.now()
}

async function sleepOf(fs: CoreFsAdapter, milliseconds: number): Promise<void> {
  if (fs.sleep) {
    await callAdapter(fs.sleep(milliseconds))
    return
  }
  await new Promise<void>((resolve) => setTimeout(resolve, milliseconds))
}

function tokenOf(fs: CoreFsAdapter): string {
  const token = fs.randomToken?.()
  return token && token.length > 0 ? token : `${nowOf(fs)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
}

function lockRecord(token: string, at: number): string {
  return JSON.stringify({ token, at })
}

function toBytes(value: Uint8Array | string | null): Uint8Array | null {
  return value === null ? null : typeof value === 'string' ? textBytes(value) : value
}

function lockToken(bytes: Uint8Array | string | null): { token: string; at: number } | null {
  if (!bytes) return null
  try {
    const value: unknown = JSON.parse(typeof bytes === 'string' ? bytes : decodeText(bytes))
    if (!value || typeof value !== 'object') return null
    const token = (value as { token?: unknown }).token
    const at = (value as { at?: unknown }).at
    return typeof token === 'string' && token && typeof at === 'number' && Number.isFinite(at) ? { token, at } : null
  } catch {
    return null
  }
}

async function removeToken(fs: CoreFsAdapter, path: string, token: string, at: number): Promise<boolean> {
  return await callAdapter(fs.removeIfLock(path, token, at))
}

async function renewOwner(fs: CoreFsAdapter, path: string, token: string, at: number, nextAt: number): Promise<boolean> {
  return await callAdapter(fs.renewLock(path, token, at, nextAt))
}

async function lockIsStale(fs: CoreFsAdapter, path: string, staleMs: number, ownToken: string): Promise<{ stale: boolean; token?: string; at?: number; bytes?: Uint8Array }> {
  const stat = await callAdapter(fs.stat(path))
  if (!stat) return { stale: false }
  const bytes = toBytes(await callAdapter(fs.readFile(path)))
  const current = lockToken(bytes)
  const at = current?.at ?? stat.mtimeMs ?? nowOf(fs)
  return { stale: current?.token !== ownToken && nowOf(fs) - at >= staleMs, ...(current ? { token: current.token, at: current.at } : {}), ...(bytes ? { bytes } : {}) }
}

export async function withFileLock<T>(fs: CoreFsAdapter, path: string, fn: () => Promise<T> | T, options: LockOptions = {}): Promise<LockResult<T>> {
  const timeoutMs = options.timeoutMs ?? 5000
  const staleMs = options.staleMs ?? 30_000
  const backoffMs = Math.max(1, options.backoffMs ?? 10)
  const deadline = nowOf(fs) + timeoutMs
  const failOpen = options.failOpen ?? true
  const token = tokenOf(fs)
  let attempts = 0
  let acquired = false
  let acquiredAt = 0
  let reason = ''
  try {
    const directorySeparator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
    if (directorySeparator > 0) await callAdapter(fs.mkdir(path.slice(0, directorySeparator)))
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error)
    if (!failOpen) throw coreError('io', `无法创建锁目录：${reason}`)
  }
  while (!acquired) {
    attempts++
    try {
      const at = nowOf(fs)
      await callAdapter(fs.createExclusive(path, lockRecord(token, at)))
      acquiredAt = at
      acquired = true
      break
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code) : ''
      if (code !== 'EEXIST' && code !== 'ALREADY_EXISTS') {
        reason = error instanceof Error ? error.message : String(error)
        if (!failOpen) throw coreError('io', `无法获取保存锁：${reason}`)
        break
      }
      const stale = await lockIsStale(fs, path, staleMs, token)
      if (stale.stale) {
        const removed = stale.token && stale.at !== undefined
          ? await removeToken(fs, path, stale.token, stale.at)
          : stale.bytes ? await callAdapter(fs.removeIfContents(path, stale.bytes)) : false
        if (removed) continue
      }
      if (nowOf(fs) >= deadline) {
        reason = '保存锁超时'
        if (!failOpen) throw coreError('busy', reason, { path, attempts })
        break
      }
      await sleepOf(fs, Math.min(backoffMs, Math.max(1, deadline - nowOf(fs))))
    }
  }
  if (!acquired) {
    const status: LockStatus = { state: 'bypassed', path, attempts, reason: reason || '保存锁未获取' }
    return { value: await fn(), status }
  }
  let value: T
  let heartbeat: ReturnType<typeof setTimeout> | undefined
  let heartbeatTask: Promise<void> | null = null
  let leaseLost = false
  let lockAt = acquiredAt
  const beat = async () => {
    if (leaseLost) return
    const nextAt = nowOf(fs)
    try {
      const renewed = await renewOwner(fs, path, token, lockAt, nextAt)
      if (!renewed) {
        leaseLost = true
        return
      }
      lockAt = nextAt
      heartbeat = setTimeout(() => {
        heartbeatTask = beat().finally(() => { heartbeatTask = null })
      }, Math.max(1, Math.floor(staleMs / 3)))
    } catch {
      leaseLost = true
    }
  }
  heartbeat = setTimeout(() => {
    heartbeatTask = beat().finally(() => { heartbeatTask = null })
  }, Math.max(1, Math.floor(staleMs / 3)))
  try {
    value = await fn()
    if (leaseLost) throw coreError('conflict', '保存锁租约丢失，事务结果不能保证唯一', { path })
  } finally {
    if (heartbeat !== undefined) clearTimeout(heartbeat)
    if (heartbeatTask) await heartbeatTask
    if (heartbeat !== undefined) clearTimeout(heartbeat)
    const released = await removeToken(fs, path, token, lockAt)
    if (!released) throw coreError('conflict', '保存锁已被替换，未能安全释放', { path })
  }
  return { value, status: { state: 'acquired', path, attempts } }
}

function temporaryPath(file: string, token: string): string {
  const separator = file.includes('\\') && !file.includes('/') ? '\\' : '/'
  const index = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\'))
  const directory = index >= 0 ? file.slice(0, index + 1) : ''
  const name = index >= 0 ? file.slice(index + 1) : file
  return `${directory}.${name}.${token}.tmp`
}

export async function atomicWrite(fs: CoreFsAdapter, file: string, data: FileData, token = tokenOf(fs)): Promise<void> {
  const temporary = temporaryPath(file, token)
  try {
    await callAdapter(fs.writeFile(temporary, data))
    await callAdapter(fs.rename(temporary, file))
  } finally {
    try { await callAdapter(fs.remove(temporary)) } catch { /* 已经 rename 或适配器返回不存在 */ }
  }
}

export interface JsonTransactionOptions<T> extends LockOptions {
  readonly fs: CoreFsAdapter
  readonly file: string
  readonly lockFile?: string
  readonly initial: () => T
  readonly parse?: (text: string) => T
  readonly serialize?: (value: T) => string
  readonly update: (current: T) => T | Promise<T>
}

export interface JsonTransactionResult<T> {
  readonly value: T
  readonly lock: LockStatus
  readonly written: boolean
}

export async function jsonTransaction<T>(options: JsonTransactionOptions<T>): Promise<ParseResult<JsonTransactionResult<T>>> {
  const parse = options.parse ?? ((text: string) => JSON.parse(text) as T)
  const serialize = options.serialize ?? ((value: T) => JSON.stringify(value, null, 2) + '\n')
  const lockFile = options.lockFile ?? `${options.file}.lock`
  try {
    const run = async (): Promise<{ value: T; written: boolean }> => {
      const bytes = toBytes(await callAdapter(options.fs.readFile(options.file)))
      let current = options.initial()
      if (bytes) {
        try { current = parse(decodeText(bytes)) } catch (error) { throw coreError('corrupt', `无法解析事务文件：${error instanceof Error ? error.message : String(error)}`) }
      }
      const next = await options.update(current)
      await atomicWrite(options.fs, options.file, textBytes(serialize(next)))
      return { value: next, written: true }
    }
    const result = await withFileLock(options.fs, lockFile, run, options)
    return ok({ value: result.value.value, lock: result.status, written: result.value.written })
  } catch (error) {
    if (error instanceof CoreError) return err(error)
    return err(coreError('io', error instanceof Error ? error.message : String(error)))
  }
}
