import { createHash } from 'node:crypto'

export const RESOURCE_KINDS = Object.freeze(['icon', 'font', 'photo', 'material', 'motion', 'frame'])
const KNOWN_KINDS = new Set(RESOURCE_KINDS)
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SHA256_RE = /^[a-f0-9]{64}$/
const MAX_QUERY_LENGTH = 200
const MAX_PAGE_SIZE = 100
const DEFAULT_MAX_RESOURCE_BYTES = 64 * 1024 * 1024

export class ResourceIndexError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ResourceIndexError'
    this.code = code
  }
}

function fail(code, message) {
  throw new ResourceIndexError(code, message)
}

function cleanText(value, field, { optional = false, maxLength = 500 } = {}) {
  if (value == null && optional) return ''
  if (typeof value !== 'string' || value.length > maxLength) fail('invalid-resource', `${field} must be a string up to ${maxLength} characters`)
  return value.trim()
}

function normalizeSource(value) {
  if (value == null) return null
  if (typeof value === 'string') return Object.freeze({ name: '', url: value, package: '', version: '' })
  if (typeof value !== 'object' || Array.isArray(value)) fail('invalid-resource', 'source must be a string, object, or null')
  return Object.freeze({
    name: cleanText(value.name ?? '', 'source.name', { maxLength: 160 }),
    url: cleanText(value.url ?? '', 'source.url', { maxLength: 2048 }),
    package: cleanText(value.package ?? '', 'source.package', { maxLength: 160 }),
    version: cleanText(value.version ?? '', 'source.version', { maxLength: 80 }),
  })
}

function normalizeResource(input, seen) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('invalid-resource', 'resource must be an object')
  if (!KNOWN_KINDS.has(input.kind)) fail('invalid-kind', `unsupported resource kind: ${String(input.kind)}`)
  if (typeof input.id !== 'string' || !ID_RE.test(input.id)) fail('invalid-resource', 'resource id has an invalid format')
  const key = `${input.kind}:${input.id}`
  if (seen.has(key)) fail('duplicate-resource', `duplicate resource: ${key}`)
  seen.add(key)
  if (input.sha256 != null && (typeof input.sha256 !== 'string' || !SHA256_RE.test(input.sha256.toLowerCase()))) fail('invalid-resource', `${key} has an invalid SHA-256 digest`)
  if (input.size != null && (!Number.isSafeInteger(input.size) || input.size < 0)) fail('invalid-resource', `${key} has an invalid size`)
  const dimensions = input.dimensions == null ? null : input.dimensions
  if (dimensions != null && (!dimensions || typeof dimensions !== 'object' || Array.isArray(dimensions) || !Number.isSafeInteger(dimensions.width) || dimensions.width <= 0 || !Number.isSafeInteger(dimensions.height) || dimensions.height <= 0)) fail('invalid-resource', `${key} has invalid dimensions`)
  const tags = input.tags == null ? [] : input.tags
  if (!Array.isArray(tags) || tags.length > 100 || tags.some((tag) => typeof tag !== 'string' || tag.length > 100)) fail('invalid-resource', `${key} has invalid tags`)
  const license = input.license == null ? null : cleanText(input.license, 'license', { maxLength: 120 })
  if (license === '') fail('invalid-resource', `${key} has an empty license; use null when unknown`)
  const metadata = input.metadata == null ? {} : input.metadata
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) fail('invalid-resource', `${key} metadata must be an object`)
  const file = input.file == null ? '' : cleanText(input.file, 'file', { maxLength: 512 })
  if (file.startsWith('/') || /^[a-z]:/i.test(file) || file.includes('\\') || file.includes(String.fromCharCode(0)) || file.split('/').includes('..')) fail('invalid-resource', `${key} has an unsafe relative file path`)
  const title = cleanText(input.title, 'title', { maxLength: 240 })
  if (!title) fail('invalid-resource', `${key} has an empty title`)
  return Object.freeze({
    id: input.id,
    kind: input.kind,
    title,
    description: cleanText(input.description ?? '', 'description', { maxLength: 2000 }),
    tags: Object.freeze([...new Set(tags.map((tag) => tag.trim()).filter(Boolean))]),
    sha256: input.sha256 == null ? null : input.sha256.toLowerCase(),
    size: input.size == null ? null : input.size,
    dimensions: dimensions == null ? null : Object.freeze({ width: dimensions.width, height: dimensions.height }),
    source: normalizeSource(input.source),
    license,
    file,
    metadata: Object.freeze({ ...metadata }),
  })
}

function normalizePage(value, fallback, field, min, max) {
  if (value == null || value === '') return fallback
  if (typeof value !== 'number' && typeof value !== 'string') fail('invalid-pagination', `${field} must be an integer between ${min} and ${max}`)
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isSafeInteger(number) || number < min || number > max) fail('invalid-pagination', `${field} must be an integer between ${min} and ${max}`)
  return number
}

function queryTerms(query) {
  const normalized = query.normalize('NFKC').toLocaleLowerCase()
  return normalized.split(/[\s,，、;；:：/|+&()（）\[\]【】"'“”]+/).filter(Boolean)
}

function bytesOf(value, maxBytes) {
  if (value instanceof Uint8Array || ArrayBuffer.isView(value)) {
    if (value.byteLength > maxBytes) fail('too-large', 'downloaded bytes exceed the configured resource size limit')
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice()
  }
  if (value instanceof ArrayBuffer) {
    if (value.byteLength > maxBytes) fail('too-large', 'downloaded bytes exceed the configured resource size limit')
    return new Uint8Array(value.slice(0))
  }
  if (value && typeof value === 'object' && 'data' in value) return bytesOf(value.data, maxBytes)
  fail('invalid-fetch-result', 'fetch adapter must return bytes or an object containing byte data')
}

function abortIfNeeded(signal) {
  if (!signal?.aborted) return
  throw new ResourceIndexError('aborted', 'resource download was aborted')
}

function safeAdapterError(error, fallbackCode) {
  if (error instanceof ResourceIndexError) return error
  return new ResourceIndexError(fallbackCode, fallbackCode === 'fetch-failed' ? 'resource fetch failed' : 'resource verification failed')
}

export function createResourceIndex(resources, { fetchAdapter = null, verifyAdapter = null, now = Date.now, maxResourceBytes = DEFAULT_MAX_RESOURCE_BYTES } = {}) {
  if (!Array.isArray(resources)) fail('invalid-index', 'resources must be an array')
  if (typeof now !== 'function') fail('invalid-adapter', 'now must be a function')
  if (fetchAdapter != null && typeof fetchAdapter !== 'function') fail('invalid-adapter', 'fetchAdapter must be a function or null')
  if (verifyAdapter != null && typeof verifyAdapter !== 'function') fail('invalid-adapter', 'verifyAdapter must be a function or null')
  if (!Number.isSafeInteger(maxResourceBytes) || maxResourceBytes < 0) fail('invalid-adapter', 'maxResourceBytes must be a non-negative safe integer')
  const seen = new Set()
  const items = resources.map((item) => normalizeResource(item, seen))
  const byKey = new Map(items.map((item) => [`${item.kind}:${item.id}`, item]))
  const states = new Map()
  const inFlight = new Map()

  function lookup(kind, id) {
    if (!KNOWN_KINDS.has(kind)) fail('invalid-kind', `unsupported resource kind: ${String(kind)}`)
    return byKey.get(`${kind}:${id}`) ?? null
  }

  function getDownloadState(kind, id) {
    if (!lookup(kind, id)) return null
    return states.get(`${kind}:${id}`) ?? Object.freeze({ status: 'not-requested', updatedAt: null, verification: null, errorCode: null })
  }

  function setState(resource, status, { verification = null, errorCode = null } = {}) {
    const state = Object.freeze({ status, updatedAt: now(), verification, errorCode })
    states.set(`${resource.kind}:${resource.id}`, state)
    return state
  }

  function search(options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) fail('invalid-query', 'search options must be an object')
    const { kind = null, query = '', source = null, license = null, page = 1, pageSize = 20 } = options
    if (kind != null && kind !== 'all' && !KNOWN_KINDS.has(kind)) fail('invalid-kind', `unsupported resource kind: ${String(kind)}`)
    if (typeof query !== 'string' || query.length > MAX_QUERY_LENGTH) fail('invalid-query', `query must be a string up to ${MAX_QUERY_LENGTH} characters`)
    const normalizedQuery = query.normalize('NFKC').trim().toLocaleLowerCase()
    const terms = queryTerms(normalizedQuery)
    const sourceFilter = source == null || source === '' ? null : cleanText(source, 'source filter', { maxLength: 200 }).toLocaleLowerCase()
    const licenseFilter = license == null || license === '' ? null : cleanText(license, 'license filter', { maxLength: 120 }).toLocaleLowerCase()
    const currentPage = normalizePage(page, 1, 'page', 1, Number.MAX_SAFE_INTEGER)
    const limit = normalizePage(pageSize, 20, 'pageSize', 1, MAX_PAGE_SIZE)
    const filtered = items.filter((item) => {
      if (kind && kind !== 'all' && item.kind !== kind) return false
      if (sourceFilter && ![item.source?.name, item.source?.url, item.source?.package].some((value) => typeof value === 'string' && value.toLocaleLowerCase().includes(sourceFilter))) return false
      if (licenseFilter && !item.license?.toLocaleLowerCase().includes(licenseFilter)) return false
      if (!terms.length) return true
      const searchable = [item.id, item.title, item.description, item.kind, item.license ?? '', item.source?.name ?? '', item.source?.url ?? '', item.source?.package ?? '', ...item.tags].join('\n').normalize('NFKC').toLocaleLowerCase()
      return terms.every((term) => searchable.includes(term))
    })
    const total = filtered.length
    const start = (currentPage - 1) * limit
    return Object.freeze({
      items: Object.freeze(filtered.slice(start, start + limit)),
      page: currentPage,
      pageSize: limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    })
  }

  async function download(kind, id, options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) fail('invalid-download-options', 'download options must be an object')
    const { signal, allowUnverified = false } = options
    if (signal != null && (typeof signal !== 'object' || typeof signal.aborted !== 'boolean')) fail('invalid-download-options', 'signal must be an AbortSignal')
    if (allowUnverified !== true && allowUnverified !== false) fail('invalid-download-options', 'allowUnverified must be a boolean')
    const resource = lookup(kind, id)
    if (!resource) fail('not-found', `resource not found: ${String(kind)}:${String(id)}`)
    const key = `${kind}:${id}`
    if (resource.size != null && resource.size > maxResourceBytes) fail('too-large', 'catalog resource size exceeds the configured resource size limit')
    if (inFlight.has(key)) return inFlight.get(key)
    if (typeof fetchAdapter !== 'function') fail('adapter-unconfigured', 'fetch adapter is not configured')
    if (!resource.sha256 && typeof verifyAdapter !== 'function' && allowUnverified !== true) fail('integrity-unavailable', 'resource has no catalog SHA-256; configure a verification adapter or explicitly allow unverified bytes')
    const promise = Promise.resolve().then(async () => {
      try {
        abortIfNeeded(signal)
        setState(resource, 'fetching')
        let response
        try {
          response = await fetchAdapter(resource, { signal, expectedSha256: resource.sha256, maxBytes: maxResourceBytes })
        } catch {
          throw new ResourceIndexError('fetch-failed', 'resource fetch failed')
        }
        abortIfNeeded(signal)
        const bytes = bytesOf(response, maxResourceBytes)
        if (bytes.byteLength > maxResourceBytes) fail('too-large', 'downloaded bytes exceed the configured resource size limit')
        if (resource.size != null && bytes.byteLength !== resource.size) fail('size-mismatch', 'downloaded byte length does not match the catalog size')
        const actualSha256 = createHash('sha256').update(bytes).digest('hex')
        const expectedMatches = resource.sha256 !== null && actualSha256 === resource.sha256
        if (resource.sha256 && !expectedMatches) {
          const verification = Object.freeze({ algorithm: 'sha256', expectedSha256: resource.sha256, actualSha256, status: 'mismatch', verifiedAt: now(), method: 'catalog-sha256' })
          setState(resource, 'integrity-mismatch', { verification, errorCode: 'integrity-mismatch' })
          fail('integrity-mismatch', 'downloaded bytes do not match the catalog SHA-256')
        }
        let adapterVerified = false
        if (typeof verifyAdapter === 'function') {
          try {
            adapterVerified = await verifyAdapter(resource, bytes.slice(), { signal, expectedSha256: resource.sha256, actualSha256, maxBytes: maxResourceBytes }) === true
          } catch {
            const verification = Object.freeze({ algorithm: 'sha256', expectedSha256: resource.sha256, actualSha256, status: 'rejected', verifiedAt: now(), method: expectedMatches ? 'catalog-sha256+adapter' : 'adapter' })
            setState(resource, 'fetching', { verification })
            throw new ResourceIndexError('verify-failed', 'resource verification failed')
          }
          abortIfNeeded(signal)
          if (!adapterVerified) {
            const verification = Object.freeze({ algorithm: 'sha256', expectedSha256: resource.sha256, actualSha256, status: 'rejected', verifiedAt: now(), method: expectedMatches ? 'catalog-sha256+adapter' : 'adapter' })
            setState(resource, 'fetching', { verification })
            fail('verification-rejected', 'verification adapter rejected the downloaded bytes')
          }
        }
        const verified = (expectedMatches && typeof verifyAdapter !== 'function') || adapterVerified
        const verification = Object.freeze({
          algorithm: 'sha256',
          expectedSha256: resource.sha256,
          actualSha256,
          status: verified ? 'verified' : 'unverified',
          verifiedAt: now(),
          method: expectedMatches ? (typeof verifyAdapter === 'function' ? 'catalog-sha256+adapter' : 'catalog-sha256') : (adapterVerified ? 'adapter' : 'observed-only'),
        })
        if (!verified && allowUnverified !== true) fail('integrity-unavailable', 'SHA-256 was recorded but no trusted digest or successful verifier is available')
        setState(resource, 'downloaded', { verification })
        return Object.freeze({ resource, bytes, verification })
      } catch (error) {
        const safeError = safeAdapterError(error, 'download-failed')
        const current = states.get(key)
        if (current?.status !== 'integrity-mismatch') setState(resource, safeError.code === 'aborted' ? 'cancelled' : 'failed', { verification: current?.verification ?? null, errorCode: safeError.code })
        throw safeError
      } finally {
        inFlight.delete(key)
      }
    })
    inFlight.set(key, promise)
    return promise
  }

  return Object.freeze({
    kinds: RESOURCE_KINDS,
    size: items.length,
    search,
    get(kind, id) { return lookup(kind, id) },
    getDownloadState,
    listDownloadStates({ kind = null } = {}) {
      if (kind != null && !KNOWN_KINDS.has(kind)) fail('invalid-kind', `unsupported resource kind: ${String(kind)}`)
      return Object.freeze(items.filter((item) => kind == null || item.kind === kind).map((item) => Object.freeze({ resource: item, state: getDownloadState(item.kind, item.id) })))
    },
    download,
  })
}
