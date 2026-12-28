import { randomBytes, timingSafeEqual } from 'node:crypto'
import { ShareError, assertSafeInteger, isPlainObject } from './errors.mjs'

export const CREDENTIAL_SCHEMA_VERSION = 1
export const DEFAULT_TOKEN_BYTES = 16
export const DEFAULT_COOKIE_BYTES = 24
export const DEFAULT_COOKIE_NAME = 'aicode_share'
export const DEFAULT_COOKIE_TTL_MS = 24 * 60 * 60 * 1000
export const MAX_COOKIE_NAME_LENGTH = 64
export const MAX_TOKEN_BYTES = 64
export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/

function text(value, field, max = 256) {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    throw new ShareError('invalid-input', `${field} 必须是 1–${max} 个字符的字符串`, { field })
  }
  return value
}

function normalizeToken(value, field = 'token') {
  if (typeof value !== 'string' || !SHARE_TOKEN_RE.test(value)) {
    throw new ShareError('invalid-input', `${field} 格式不安全`, { field })
  }
  return value
}

function normalizeCookieName(value) {
  const name = text(value, 'cookieName', MAX_COOKIE_NAME_LENGTH)
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name)) {
    throw new ShareError('invalid-input', 'cookieName 格式不安全', { field: 'cookieName' })
  }
  return name
}

function tokenEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}

function randomToken(random, bytes, field) {
  let generated
  try { generated = random(bytes) } catch (error) { throw new ShareError('credential-random-failed', `${field} 生成失败`, { cause: error?.message || String(error) }) }
  if (!(generated instanceof Uint8Array) && !Buffer.isBuffer(generated)) throw new ShareError('credential-random-failed', `${field} 生成器必须返回字节数组`)
  if (generated.length !== bytes) throw new ShareError('credential-random-failed', `${field} 生成长度不正确`)
  return Buffer.from(generated).toString('base64url')
}

function validTime(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

export function createOneTimeCredential({
  random = randomBytes,
  bytes = DEFAULT_TOKEN_BYTES,
  cookieBytes = DEFAULT_COOKIE_BYTES,
  cookieName = DEFAULT_COOKIE_NAME,
  ttlMs = DEFAULT_COOKIE_TTL_MS,
  now = Date.now,
} = {}) {
  assertSafeInteger(bytes, 'bytes', { min: 16, max: MAX_TOKEN_BYTES })
  assertSafeInteger(cookieBytes, 'cookieBytes', { min: 16, max: MAX_TOKEN_BYTES })
  assertSafeInteger(ttlMs, 'ttlMs', { min: 1, max: 365 * 24 * 60 * 60 * 1000 })
  const name = normalizeCookieName(cookieName)
  const token = normalizeToken(randomToken(random, bytes, '口令'))
  const cookieValue = normalizeToken(randomToken(random, cookieBytes, 'Cookie'))
  const createdAt = now()
  if (!validTime(createdAt)) throw new ShareError('invalid-input', 'now() 必须返回有限数字')
  const expiresAt = createdAt + ttlMs
  let consumedAt = null

  const credential = {
    schemaVersion: CREDENTIAL_SCHEMA_VERSION,
    kind: 'one-time',
    cookieName: name,
    token,
    ttlMs,
    createdAt,
    expiresAt,
    get consumed() { return consumedAt !== null },
    get consumedAt() { return consumedAt },
    get cookieValue() { return cookieValue },
    isExpired(at = now()) {
      return !validTime(at) || at >= expiresAt
    },
    verify(candidate, at = now()) {
      return consumedAt === null && !credential.isExpired(at) && tokenEqual(token, candidate)
    },
    verifyPassword(candidate, at = now()) {
      return credential.verify(candidate, at)
    },
    verifyCookie(candidate, at = now()) {
      return !credential.isExpired(at) && tokenEqual(cookieValue, candidate)
    },
    consume(candidate, at = now()) {
      if (!credential.verify(candidate, at)) return false
      consumedAt = at
      return true
    },
    redeem(candidate, at = now()) {
      if (!credential.consume(candidate, at)) return null
      return Object.freeze({ cookieName: name, value: cookieValue, expiresAt })
    },
    cookie({ secure = false, maxAgeMs = ttlMs } = {}) {
      assertSafeInteger(maxAgeMs, 'maxAgeMs', { min: 0, max: 365 * 24 * 60 * 60 * 1000 })
      return `${name}=${cookieValue}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}; Max-Age=${Math.floor(maxAgeMs / 1000)}`
    },
    snapshot({ includeSecrets = true } = {}) {
      return {
        schemaVersion: CREDENTIAL_SCHEMA_VERSION,
        kind: 'one-time',
        cookieName: name,
        ttlMs,
        createdAt,
        expiresAt,
        consumedAt,
        consumed: consumedAt !== null,
        ...(includeSecrets ? { token, cookieValue } : {}),
      }
    },
  }
  return credential
}

export function createSessionCredential(options = {}) {
  return createOneTimeCredential(options)
}

export function parseCookieHeader(header, name) {
  if (typeof header !== 'string' || typeof name !== 'string' || !name) return ''
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim()
  }
  return ''
}

export function consumeOneTimeCredential(credential, candidate, at = Date.now()) {
  return !!credential && typeof credential.consume === 'function' && credential.consume(candidate, at)
}

export function serializeCredential(credential, { includeSecrets = false } = {}) {
  if (!credential || typeof credential.snapshot !== 'function') throw new ShareError('invalid-input', 'credential 无效')
  return credential.snapshot({ includeSecrets })
}

export function parseCredentialSnapshot(value, { now = Date.now } = {}) {
  if (!isPlainObject(value) || value.schemaVersion !== CREDENTIAL_SCHEMA_VERSION || value.kind !== 'one-time') return null
  if (typeof value.token !== 'string' || typeof value.cookieValue !== 'string') return null
  try {
    const tokenBytes = Buffer.from(value.token, 'base64url')
    const cookieBytes = Buffer.from(value.cookieValue, 'base64url')
    if (!tokenBytes.length || !cookieBytes.length) return null
    const credential = createOneTimeCredential({
      random: (length) => length === tokenBytes.length ? tokenBytes : cookieBytes,
      bytes: tokenBytes.length,
      cookieBytes: cookieBytes.length,
      cookieName: value.cookieName,
      ttlMs: value.ttlMs,
      now: () => Number(value.createdAt),
    })
    if (credential.expiresAt !== Number(value.expiresAt)) return null
    if (value.consumed === true && !credential.consume(value.token, Number(value.consumedAt))) return null
    if (credential.isExpired(now()) && value.consumed !== true) return null
    return credential
  } catch {
    return null
  }
}
