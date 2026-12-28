import { ShareError, assertFiniteNonNegative, assertSafeInteger, isPlainObject } from './errors.mjs'

export const SHARE_SCHEMA_VERSION = 1
export const PROVIDER_KINDS = Object.freeze(['lan', 'public'])
export const SHARE_STATES = Object.freeze(['disabled', 'idle', 'starting', 'active', 'reconnecting', 'stopping', 'stopped', 'expired', 'error'])
export const STOP_REASONS = Object.freeze(['manual', 'idle', 'target-changed', 'shutdown', 'provider-error', 'expired'])
export const MAX_SESSION_ID_LENGTH = 128
export const MAX_TARGET_KEY_LENGTH = 4096
export const MAX_PATH_LENGTH = 4096
export const MAX_URL_LENGTH = 8192

const providerSet = new Set(PROVIDER_KINDS)
const stateSet = new Set(SHARE_STATES)
const reasonSet = new Set(STOP_REASONS)

function text(value, field, max) {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    throw new ShareError('invalid-input', `${field} 必须是 1–${max} 个字符的字符串`, { field })
  }
  return value
}

export function normalizeSessionId(value) {
  const id = text(value, 'sessionId', MAX_SESSION_ID_LENGTH)
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)) throw new ShareError('invalid-input', 'sessionId 格式不安全', { field: 'sessionId' })
  return id
}

export function normalizeTargetKey(value) {
  return text(value, 'targetKey', MAX_TARGET_KEY_LENGTH)
}

export function normalizeProviderKind(value) {
  const kind = text(value, 'provider', 16).toLowerCase()
  if (!providerSet.has(kind)) throw new ShareError('invalid-input', `不支持的分享 provider：${kind}`, { field: 'provider' })
  return kind
}

export function normalizeSharePath(value = '/') {
  const path = text(value, 'path', MAX_PATH_LENGTH)
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\') || path.includes('\0')) {
    throw new ShareError('invalid-input', '分享路径必须是单一根路径，不能跳转到其他主机', { field: 'path' })
  }
  try {
    const parsed = new URL(path, 'http://share.invalid')
    if (parsed.origin !== 'http://share.invalid' || !parsed.pathname.startsWith('/')) throw new Error('invalid path')
    return parsed.pathname + parsed.search + parsed.hash
  } catch {
    throw new ShareError('invalid-input', '分享路径格式无效', { field: 'path' })
  }
}

export function normalizeTimestamp(value, field = 'timestamp') {
  return assertFiniteNonNegative(value, field)
}

export function normalizeIdleMs(value, fallback = null) {
  if (value === null || value === undefined) return fallback
  assertSafeInteger(value, 'idleMs', { min: 1, max: 365 * 24 * 60 * 60 * 1000 })
  return value
}

export function normalizeUrl(value, field = 'url') {
  const raw = text(value, field, MAX_URL_LENGTH)
  let parsed
  try { parsed = new URL(raw) } catch { throw new ShareError('invalid-endpoint', `${field} 不是有效 URL`, { field }) }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash) {
    throw new ShareError('invalid-endpoint', `${field} 协议或凭据不安全`, { field })
  }
  return parsed.toString()
}

export function validateEndpoint(value, kind = null) {
  if (!isPlainObject(value)) throw new ShareError('invalid-endpoint', 'provider endpoint 必须是对象')
  const url = normalizeUrl(value.url)
  const parsed = new URL(url)
  if (kind === 'public' && parsed.protocol !== 'https:') throw new ShareError('invalid-endpoint', '公网 provider 必须返回 HTTPS URL')
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new ShareError('invalid-endpoint', 'endpoint 端口无效')
  return Object.freeze({
    url,
    protocol: parsed.protocol.slice(0, -1),
    host: parsed.hostname,
    port,
    path: parsed.pathname + parsed.search,
  })
}

export function finiteOrNull(value, { min = -Infinity, max = Infinity } = {}) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null
}

export function snapshotRecord(value) {
  if (!isPlainObject(value)) throw new ShareError('invalid-input', '分享状态必须是对象')
  const state = value.state
  if (typeof state !== 'string' || !stateSet.has(state)) throw new ShareError('invalid-input', '分享状态无效', { state })
  const provider = value.provider === null || value.provider === undefined ? null : normalizeProviderKind(value.provider)
  const stopReason = value.stopReason === null || value.stopReason === undefined ? null : String(value.stopReason)
  if (stopReason !== null && !reasonSet.has(stopReason)) throw new ShareError('invalid-input', '停止原因无效', { stopReason })
  return Object.freeze({
    schemaVersion: SHARE_SCHEMA_VERSION,
    sessionId: normalizeSessionId(value.sessionId),
    targetKey: normalizeTargetKey(value.targetKey),
    provider,
    state,
    path: normalizeSharePath(value.path || '/'),
    endpoint: value.endpoint == null ? null : validateEndpoint(value.endpoint, provider),
    qr: value.qr == null ? null : value.qr,
    createdAt: finiteOrNull(value.createdAt, { min: 0 }),
    startedAt: finiteOrNull(value.startedAt, { min: 0 }),
    lastActivityAt: finiteOrNull(value.lastActivityAt, { min: 0 }),
    expiresAt: finiteOrNull(value.expiresAt, { min: 0 }),
    remainingMs: finiteOrNull(value.remainingMs, { min: 0 }),
    stopReason,
    error: typeof value.error === 'string' && value.error ? value.error.slice(0, 256) : null,
  })
}
