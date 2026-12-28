import { randomUUID } from 'node:crypto'
import { persistenceError } from './errors.mjs'

export const PERSISTENCE_ADAPTER_METHODS = Object.freeze([
  'readFile',
  'writeFile',
  'createExclusiveFile',
  'removeFileIfToken',
])

export function assertPersistenceAdapter(adapter) {
  if (!adapter || typeof adapter !== 'object') throw persistenceError('invalid-input', '必须注入持久化文件 adapter')
  const missing = PERSISTENCE_ADAPTER_METHODS.filter((method) => typeof adapter[method] !== 'function')
  if (missing.length) throw persistenceError('invalid-input', `持久化 adapter 缺少方法：${missing.join(', ')}`, { missing })
  return adapter
}

export function isMissingFileError(error) {
  return error?.code === 'ENOENT' || error?.code === 'NOT_FOUND' || error?.status === 404
}

export async function withFileLock(adapterInput, path, operation, options = {}) {
  const adapter = assertPersistenceAdapter(adapterInput)
  if (typeof path !== 'string' || !path || typeof operation !== 'function') {
    throw persistenceError('invalid-input', '锁路径和操作函数不能为空')
  }
  const timeoutMs = options.timeoutMs ?? 5000
  const staleMs = options.staleMs ?? 30000
  const now = options.now ?? Date.now
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || !Number.isFinite(staleMs) || staleMs <= 0 || typeof now !== 'function') {
    throw persistenceError('invalid-input', '文件锁参数无效')
  }

  const lockPath = `${path}.lock`
  const token = randomUUID()
  const startedAt = now()
  const owner = JSON.stringify({ token, createdAt: startedAt })
  let delayMs = 10
  let acquired = false

  while (!acquired) {
    try {
      acquired = await adapter.createExclusiveFile(lockPath, owner)
      if (acquired) break
    } catch (error) {
      if (!isExistsError(error)) return runUnlocked(operation, lockFailure('error', lockPath, error))
    }

    let lockContents
    try {
      lockContents = await adapter.readFile(lockPath, 4096)
    } catch (error) {
      if (isMissingFileError(error)) {
        if (now() - startedAt >= timeoutMs) return runUnlocked(operation, lockFailure('timeout', lockPath))
        await wait(delayMs)
        delayMs = Math.min(delayMs * 2, 250)
        continue
      }
      return runUnlocked(operation, lockFailure('error', lockPath, error))
    }
    let current
    try {
      const lockText = typeof lockContents === 'string' ? lockContents : decodeUtf8(lockContents)
      current = JSON.parse(lockText)
    } catch {
      return runUnlocked(operation, lockFailure('corrupt', lockPath))
    }
    if (!current || typeof current.token !== 'string' || !Number.isFinite(current.createdAt)) {
      return runUnlocked(operation, lockFailure('corrupt', lockPath))
    }
    const currentTime = now()
    if (currentTime >= current.createdAt && currentTime - current.createdAt > staleMs) {
      try {
        const removed = await adapter.removeFileIfToken(lockPath, current.token)
        if (removed) continue
      } catch (error) {
        return runUnlocked(operation, lockFailure('error', lockPath, error))
      }
    }

    if (now() - startedAt >= timeoutMs) return runUnlocked(operation, lockFailure('timeout', lockPath))
    await wait(delayMs)
    delayMs = Math.min(delayMs * 2, 250)
  }

  try {
    const value = await operation({ lockAcquired: true, lockState: 'acquired' })
    return { ok: true, lockAcquired: true, lockState: 'acquired', value }
  } finally {
    const released = await adapter.removeFileIfToken(lockPath, token)
    if (!released) throw persistenceError('busy', '持久化锁持有者已变化，未释放其他持有者的锁', { lockPath, lockState: 'owner-changed' })
  }
}

export function normalizeBytes(value, label = '文件') {
  if (value instanceof Uint8Array) return new Uint8Array(value)
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0))
  if (typeof value === 'string') return new TextEncoder().encode(value)
  throw persistenceError('invalid-input', `${label}内容必须是字符串或字节数组`)
}

function decodeUtf8(value) {
  if (value instanceof Uint8Array) return new TextDecoder('utf-8', { fatal: true }).decode(value)
  if (value instanceof ArrayBuffer) return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(value))
  throw persistenceError('corrupt', '持久化锁内容编码无效')
}

function isExistsError(error) {
  return error?.code === 'EEXIST' || error?.code === 'ALREADY_EXISTS'
}

async function runUnlocked(operation, failure) {
  const value = await operation(failure)
  return { ...failure, ok: true, value }
}

function lockFailure(lockState, lockPath, cause) {
  return Object.freeze({
    ok: false,
    lockAcquired: false,
    lockState,
    ...(cause === undefined ? {} : { causeCode: typeof cause?.code === 'string' ? cause.code : 'unknown' }),
    lockPath,
  })
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
