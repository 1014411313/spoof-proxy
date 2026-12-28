const DEFAULT_TTL_MS = 30_000
const DEFAULT_MAX_ENTRIES = 128
const DEFAULT_MAX_ACTIVE_SCREENS = 16
const MAX_ID_LENGTH = 4_096
const MAX_OPTIONS_LENGTH = 32_768

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function requiredText(value, field) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > MAX_ID_LENGTH) {
    throw new TypeError(`${field} must be a non-empty string no longer than ${MAX_ID_LENGTH} characters`)
  }
  return value.trim().replace(/\\/g, '/')
}

function stableValue(value, seen) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('renderOptions cannot contain a non-finite number')
    return value
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) throw new TypeError('renderOptions cannot contain a cycle')
    seen.add(value)
    const result = value.map((item) => stableValue(item, seen))
    seen.delete(value)
    return result
  }
  if (!isPlainObject(value)) throw new TypeError('renderOptions must contain only JSON-compatible values')
  if (seen.has(value)) throw new TypeError('renderOptions cannot contain a cycle')
  seen.add(value)
  const result = Object.create(null)
  for (const key of Object.keys(value).sort()) {
    const item = value[key]
    if (item === undefined) throw new TypeError('renderOptions cannot contain undefined')
    result[key] = stableValue(item, seen)
  }
  seen.delete(value)
  return result
}

function canonicalOptions(value) {
  if (value === undefined) value = {}
  if (!isPlainObject(value)) throw new TypeError('renderOptions must be a plain object')
  const json = JSON.stringify(stableValue(value, new Set()))
  if (json.length > MAX_OPTIONS_LENGTH) throw new TypeError(`renderOptions exceeds ${MAX_OPTIONS_LENGTH} characters`)
  return json
}

function abortError(message = 'Thumbnail generation was invalidated') {
  const error = new Error(message)
  error.name = 'AbortError'
  return error
}

function positiveInteger(value, field) {
  if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`${field} must be a positive safe integer`)
  return value
}

function positiveDuration(value, field) {
  if (!Number.isFinite(value) || value <= 0) throw new TypeError(`${field} must be a positive finite number`)
  return value
}

export class ThumbnailManager {
  constructor({ renderer, ttlMs = DEFAULT_TTL_MS, maxEntries = DEFAULT_MAX_ENTRIES, maxActiveScreens = DEFAULT_MAX_ACTIVE_SCREENS, now = Date.now } = {}) {
    if (!renderer || typeof renderer.renderThumbnail !== 'function') {
      throw new TypeError('renderer.renderThumbnail must be provided by the host')
    }
    if (typeof now !== 'function') throw new TypeError('now must be a function')
    this.renderer = renderer
    this.ttlMs = positiveDuration(ttlMs, 'ttlMs')
    this.maxEntries = positiveInteger(maxEntries, 'maxEntries')
    this.maxActiveScreens = positiveInteger(maxActiveScreens, 'maxActiveScreens')
    this.now = now
    this.rendererKey = typeof renderer.cacheKey === 'string' && renderer.cacheKey.trim()
      ? renderer.cacheKey.trim()
      : typeof renderer.version === 'string' && renderer.version.trim()
        ? renderer.version.trim()
        : 'default'
    this.cache = new Map()
    this.inFlight = new Map()
    this.activeScreens = new Map()
    this.workspaceId = null
    this.sequence = 0
  }

  getThumbnail(input) {
    if (!isPlainObject(input)) return Promise.reject(new TypeError('thumbnail input must be an object'))

    let workspaceId
    let filePath
    let fingerprint
    let screenId
    let optionsJson
    try {
      workspaceId = requiredText(input.workspaceId, 'workspaceId')
      filePath = requiredText(input.filePath, 'filePath')
      fingerprint = requiredText(input.fingerprint, 'fingerprint')
      screenId = input.screenId === undefined ? filePath : requiredText(input.screenId, 'screenId')
      optionsJson = canonicalOptions(input.renderOptions)
    } catch (error) {
      return Promise.reject(error)
    }

    if (this.workspaceId !== workspaceId) this.switchWorkspace(workspaceId)

    const screenKey = JSON.stringify([workspaceId, screenId])
    this.touchScreen(screenKey)
    const key = JSON.stringify(['thumbnail-v1', workspaceId, filePath, fingerprint, screenId, this.rendererKey, optionsJson])
    const now = this.now()
    this.removeExpired(now)

    const cached = this.cache.get(key)
    if (cached) {
      cached.lastUse = ++this.sequence
      return Promise.resolve(cached.value)
    }

    const pending = this.inFlight.get(key)
    if (pending) return pending.promise

    const controller = new AbortController()
    const flight = { controller, promise: null, screenKey, workspaceId, filePath }
    const renderInput = Object.freeze({
      workspaceId,
      filePath,
      fingerprint,
      screenId,
      renderOptions: JSON.parse(optionsJson),
    })
    let removeAbortListener = () => {}
    const aborted = new Promise((resolve, reject) => {
      const onAbort = () => reject(abortError())
      controller.signal.addEventListener('abort', onAbort, { once: true })
      removeAbortListener = () => controller.signal.removeEventListener('abort', onAbort)
      if (controller.signal.aborted) onAbort()
    })
    const rendering = Promise.resolve().then(() => {
      if (controller.signal.aborted) throw abortError()
      return this.renderer.renderThumbnail(renderInput, { signal: controller.signal })
    })
    flight.promise = Promise.race([rendering, aborted])
      .then((value) => {
        if (this.inFlight.get(key) !== flight || controller.signal.aborted) throw abortError()
        if (value === undefined || value === null) throw new TypeError('renderer returned no thumbnail')
        const entry = {
          key,
          screenKey,
          workspaceId,
          filePath,
          fingerprint,
          value,
          expiresAt: this.now() + this.ttlMs,
          lastUse: ++this.sequence,
        }
        this.cache.set(key, entry)
        this.evictOverflow()
        return value
      })
      .finally(() => {
        removeAbortListener()
        if (this.inFlight.get(key) === flight) this.inFlight.delete(key)
      })
    this.inFlight.set(key, flight)
    return flight.promise
  }

  invalidateFile({ workspaceId = this.workspaceId, filePath } = {}) {
    if (workspaceId === null) return 0
    const normalizedWorkspace = requiredText(workspaceId, 'workspaceId')
    const normalizedPath = requiredText(filePath, 'filePath')
    let removed = 0
    for (const [key, entry] of this.cache) {
      if (entry.workspaceId === normalizedWorkspace && entry.filePath === normalizedPath) {
        this.cache.delete(key)
        removed++
      }
    }
    for (const [key, flight] of this.inFlight) {
      if (flight.workspaceId === normalizedWorkspace && flight.filePath === normalizedPath) {
        this.inFlight.delete(key)
        flight.controller.abort()
        removed++
      }
    }
    return removed
  }

  switchWorkspace(workspaceId) {
    const nextWorkspaceId = requiredText(workspaceId, 'workspaceId')
    if (this.workspaceId === nextWorkspaceId) return false
    this.clearState()
    this.workspaceId = nextWorkspaceId
    return true
  }

  clear() {
    this.clearState()
    this.workspaceId = null
  }

  stats() {
    return Object.freeze({
      workspaceId: this.workspaceId,
      entries: this.cache.size,
      inFlight: this.inFlight.size,
      activeScreens: this.activeScreens.size,
      maxEntries: this.maxEntries,
      maxActiveScreens: this.maxActiveScreens,
      ttlMs: this.ttlMs,
    })
  }

  touchScreen(screenKey) {
    this.activeScreens.set(screenKey, ++this.sequence)
    while (this.activeScreens.size > this.maxActiveScreens) {
      let oldestKey
      let oldestUse = Infinity
      for (const [candidateKey, lastUse] of this.activeScreens) {
        if (lastUse < oldestUse) {
          oldestKey = candidateKey
          oldestUse = lastUse
        }
      }
      this.activeScreens.delete(oldestKey)
      for (const [key, entry] of this.cache) {
        if (entry.screenKey === oldestKey) this.cache.delete(key)
      }
      for (const [key, flight] of this.inFlight) {
        if (flight.screenKey === oldestKey) {
          this.inFlight.delete(key)
          flight.controller.abort()
        }
      }
    }
  }

  removeExpired(now) {
    for (const [key, entry] of this.cache) {
      if (entry.expiresAt <= now) this.cache.delete(key)
    }
  }

  evictOverflow() {
    while (this.cache.size > this.maxEntries) {
      let oldestKey
      let oldestUse = Infinity
      for (const [key, entry] of this.cache) {
        if (entry.lastUse < oldestUse) {
          oldestKey = key
          oldestUse = entry.lastUse
        }
      }
      if (oldestKey === undefined) return
      this.cache.delete(oldestKey)
    }
  }

  clearState() {
    for (const flight of this.inFlight.values()) flight.controller.abort()
    this.inFlight.clear()
    this.cache.clear()
    this.activeScreens.clear()
  }
}

export function createThumbnailManager(options) {
  return new ThumbnailManager(options)
}
