import { randomBytes } from 'node:crypto'

const ACTIONS = new Set(['compile', 'screenshot'])
const FRAMEWORKS = new Set(['lvgl', 'qml'])
const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const SAFE_ID = /^[A-Za-z0-9_-]{1,200}$/
const SAFE_STATE = /^[A-Za-z0-9_-]{0,64}$/
const TERMINAL = new Set(['rejected', 'canceled', 'expired', 'completed', 'failed'])

function validateBinding(value) {
  if (!plainObject(value)) return { valid: false, errors: [{ path: '$', code: 'expected-object' }] }
  const errors = []
  if (typeof value.sessionId !== 'string' || !SAFE_ID.test(value.sessionId)) errors.push({ path: 'sessionId', code: 'invalid-session-id' })
  if (typeof value.projectId !== 'string' || !SAFE_ID.test(value.projectId)) errors.push({ path: 'projectId', code: 'invalid-project-id' })
  if (typeof value.projectFingerprint !== 'string' || !/^[a-f0-9]{32,128}$/i.test(value.projectFingerprint)) {
    errors.push({ path: 'projectFingerprint', code: 'invalid-fingerprint' })
  }
  if (!FRAMEWORKS.has(value.framework)) errors.push({ path: 'framework', code: 'unsupported-framework' })
  if (!ACTIONS.has(value.action)) errors.push({ path: 'action', code: 'unsupported-action' })
  if (typeof value.screenId !== 'string' || !SAFE_ID.test(value.screenId)) errors.push({ path: 'screenId', code: 'invalid-screen-id' })
  if (value.state !== undefined && (typeof value.state !== 'string' || !SAFE_STATE.test(value.state))) errors.push({ path: 'state', code: 'invalid-state' })
  if (!plainObject(value.screen) || !Number.isSafeInteger(value.screen.width) || !Number.isSafeInteger(value.screen.height)
    || value.screen.width < 1 || value.screen.height < 1) errors.push({ path: 'screen', code: 'invalid-screen' })
  if (plainObject(value.screen)) {
    if (value.screen.pixelFormat !== undefined && (typeof value.screen.pixelFormat !== 'string' || !/^[A-Za-z0-9_]{1,40}$/.test(value.screen.pixelFormat))) errors.push({ path: 'screen.pixelFormat', code: 'invalid-pixel-format' })
    if (value.screen.colorDepth !== undefined && value.screen.colorDepth !== null && (!Number.isSafeInteger(value.screen.colorDepth) || ![1, 8, 16, 24, 32].includes(value.screen.colorDepth))) errors.push({ path: 'screen.colorDepth', code: 'invalid-color-depth' })
    if (value.screen.rotation !== undefined && ![0, 90, 180, 270].includes(value.screen.rotation)) errors.push({ path: 'screen.rotation', code: 'invalid-rotation' })
    if (value.screen.scaleMode !== undefined && !['fixed', 'fit', 'fill'].includes(value.screen.scaleMode)) errors.push({ path: 'screen.scaleMode', code: 'invalid-scale-mode' })
  }
  return errors.length ? { valid: false, errors } : {
    valid: true,
    errors: [],
    binding: {
      sessionId: value.sessionId,
      projectId: value.projectId,
      projectFingerprint: value.projectFingerprint.toLowerCase(),
      framework: value.framework,
      action: value.action,
      screenId: value.screenId,
      state: value.state ?? '',
      screen: {
        width: value.screen.width,
        height: value.screen.height,
        pixelFormat: value.screen.pixelFormat ?? null,
        colorDepth: value.screen.colorDepth ?? null,
        rotation: value.screen.rotation ?? 0,
        scaleMode: value.screen.scaleMode ?? 'fixed',
      },
    },
  }
}

function sameBinding(a, b) {
  return a.sessionId === b.sessionId && a.projectId === b.projectId && a.projectFingerprint === b.projectFingerprint
    && a.framework === b.framework && a.action === b.action && a.screenId === b.screenId && a.state === b.state
    && a.screen.width === b.screen.width && a.screen.height === b.screen.height
    && a.screen.pixelFormat === b.screen.pixelFormat && a.screen.colorDepth === b.screen.colorDepth
    && a.screen.rotation === b.screen.rotation && a.screen.scaleMode === b.screen.scaleMode
}

function safeNow(now) {
  const value = now()
  return Number.isSafeInteger(value) && value >= 0 ? value : null
}

export function createEmbeddedConsentMachine({ now = Date.now, ttlMs = 2 * 60 * 1000, runTtlMs = 10 * 60 * 1000, terminalTtlMs = 5 * 60 * 1000, maxEntries = 256 } = {}) {
  if (typeof now !== 'function') throw new TypeError('now must be a function')
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 60 * 60 * 1000) throw new RangeError('ttlMs is out of range')
  if (!Number.isSafeInteger(runTtlMs) || runTtlMs < 1000 || runTtlMs > 60 * 60 * 1000) throw new RangeError('runTtlMs is out of range')
  if (!Number.isSafeInteger(terminalTtlMs) || terminalTtlMs < 1000 || terminalTtlMs > 24 * 60 * 60 * 1000) throw new RangeError('terminalTtlMs is out of range')
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 10000) throw new RangeError('maxEntries is out of range')

  const entries = new Map()
  function age(nowValue) {
    for (const [id, entry] of entries) {
      if ((entry.status === 'pending' || entry.status === 'approved') && nowValue >= entry.expiresAt) {
        entry.status = 'expired'
        entry.updatedAt = nowValue
      } else if (entry.status === 'running' && nowValue >= entry.runExpiresAt) {
        entry.status = 'failed'
        entry.updatedAt = nowValue
      } else if (TERMINAL.has(entry.status) && nowValue - entry.updatedAt >= terminalTtlMs) entries.delete(id)
    }
  }
  function summary(entry) {
    return entry ? {
      id: entry.id,
      status: entry.status,
      binding: { ...entry.binding, screen: { ...entry.binding.screen } },
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      expiresAt: entry.expiresAt,
      runExpiresAt: entry.runExpiresAt ?? null,
    } : null
  }
  function lookup(id, at) {
    if (at === null) return { status: 'invalid-input', request: null }
    age(at)
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/i.test(id)) return { status: 'invalid-input', request: null }
    const entry = entries.get(id)
    return entry ? { status: entry.status, request: summary(entry), entry } : { status: 'unknown', request: null }
  }

  return Object.freeze({
    request(bindingInput) {
      const at = safeNow(now)
      if (at === null) return { status: 'invalid-input', errors: [{ path: 'clock', code: 'invalid-time' }], request: null }
      const parsed = validateBinding(bindingInput)
      if (!parsed.valid) return { status: 'invalid-input', errors: parsed.errors, request: null }
      age(at)
      if (entries.size >= maxEntries) {
        const evictable = [...entries.values()].filter((entry) => TERMINAL.has(entry.status)).sort((a, b) => a.updatedAt - b.updatedAt)
        if (evictable.length) entries.delete(evictable[0].id)
      }
      if (entries.size >= maxEntries) return { status: 'busy', errors: [], request: null }
      const id = randomBytes(32).toString('hex')
      const entry = {
        id,
        binding: parsed.binding,
        status: 'pending',
        createdAt: at,
        updatedAt: at,
        expiresAt: at + ttlMs,
      }
      entries.set(id, entry)
      return { status: 'pending', errors: [], request: summary(entry) }
    },
    approve(id, bindingInput, options = {}) {
      const at = safeNow(now)
      const found = lookup(id, at)
      if (!plainObject(options) || (options.approved !== undefined && typeof options.approved !== 'boolean')) {
        return { status: 'invalid-input', request: found.request }
      }
      const approved = options.approved ?? true
      if (found.status === 'invalid-input' || found.status === 'unknown' || found.status === 'expired') return { status: found.status, request: found.request }
      if (found.status !== 'pending') return { status: found.status, request: found.request }
      const parsed = validateBinding(bindingInput)
      if (!parsed.valid || !sameBinding(found.entry.binding, parsed.binding)) return { status: 'mismatch', request: summary(found.entry) }
      if (typeof approved !== 'boolean') return { status: 'invalid-input', request: summary(found.entry) }
      found.entry.status = approved ? 'approved' : 'rejected'
      found.entry.updatedAt = at
      return { status: found.entry.status, request: summary(found.entry) }
    },
    authorize(id, bindingInput) {
      const at = safeNow(now)
      const found = lookup(id, at)
      if (found.status === 'invalid-input' || found.status === 'unknown' || found.status === 'expired') return { status: found.status, allowed: false, request: found.request }
      if (found.status !== 'approved') return { status: found.status, allowed: false, request: found.request }
      const parsed = validateBinding(bindingInput)
      if (!parsed.valid || !sameBinding(found.entry.binding, parsed.binding)) return { status: 'mismatch', allowed: false, request: summary(found.entry) }
      found.entry.status = 'running'
      found.entry.runExpiresAt = at + runTtlMs
      found.entry.updatedAt = at
      return { status: 'authorized', allowed: true, request: summary(found.entry) }
    },
    cancel(id) {
      const at = safeNow(now)
      const found = lookup(id, at)
      if (found.status !== 'pending' && found.status !== 'approved') return { status: found.status, request: found.request }
      found.entry.status = 'canceled'
      found.entry.updatedAt = at
      return { status: 'canceled', request: summary(found.entry) }
    },
    finish(id, outcome) {
      if (outcome !== 'succeeded' && outcome !== 'failed') return { status: 'invalid-input', request: null }
      const at = safeNow(now)
      const found = lookup(id, at)
      if (found.status !== 'running') return { status: found.status, request: found.request }
      found.entry.status = outcome === 'succeeded' ? 'completed' : 'failed'
      found.entry.updatedAt = at
      return { status: found.entry.status, request: summary(found.entry) }
    },
    inspect(id) {
      const found = lookup(id, safeNow(now))
      return { status: found.status, request: found.request }
    },
    get size() { return entries.size },
  })
}

export const EMBEDDED_CONSENT_STATES = Object.freeze(['pending', 'approved', 'running', 'rejected', 'canceled', 'expired', 'completed', 'failed'])
