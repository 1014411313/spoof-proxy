import { assertPersistenceAdapter, isMissingFileError, withFileLock } from './adapter.mjs'
import { persistenceError } from './errors.mjs'
import { migratePersistenceDocument } from './migrations.mjs'
import {
  PERSISTENCE_SCHEMA_VERSION,
  assertJsonValue,
  scopeKey,
  validateDataKey,
  validatePersistenceDocument,
  validatePersistenceScope,
} from './schema.mjs'

export const LAYER_PRECEDENCE = Object.freeze(['global', 'workspace', 'project'])
export const MAX_PERSISTENCE_DOCUMENT_BYTES = 64 * 1024 * 1024

const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
const legacyMigration = Object.freeze({
  id: '0_to_1',
  from: 0,
  to: 1,
  migrate(document) {
    return { ...document, schemaVersion: 1 }
  },
})

export function createPersistenceStore({ adapter: adapterInput, basePath, migrations = [legacyMigration], now = () => new Date().toISOString() }) {
  const adapter = assertPersistenceAdapter(adapterInput)
  if (typeof basePath !== 'string' || !basePath.trim()) throw persistenceError('invalid-input', '持久化 basePath 不能为空')
  if (typeof now !== 'function') throw persistenceError('invalid-input', 'now 必须是函数')
  const root = basePath.replace(/\/+$/, '')

  const filePath = (scope) => `${root}/${scopeKey(scope)}.json`

  async function read(scopeInput) {
    const scope = validatePersistenceScope(scopeInput)
    const path = filePath(scope)
    let raw
    try {
      raw = await adapter.readFile(path, MAX_PERSISTENCE_DOCUMENT_BYTES)
    } catch (error) {
      if (isMissingFileError(error)) return emptyDocument(scope)
      throw persistenceError('io', '读取插件持久化数据失败', { path })
    }
    const text = typeof raw === 'string' ? raw : decodeUtf8(raw, path)
    if (new TextEncoder().encode(text).byteLength > MAX_PERSISTENCE_DOCUMENT_BYTES) {
      throw persistenceError('too-large', '插件持久化数据超出读取上限', { path })
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      throw persistenceError('corrupt', '插件持久化 JSON 无效，原文件已保留', { path })
    }
    const legacy = normalizeLegacyDocument(parsed, scope)
    const migrated = await migratePersistenceDocument(legacy, migrations)
    return validatePersistenceDocument(migrated, scope)
  }

  async function write(scopeInput, data) {
    const scope = validatePersistenceScope(scopeInput)
    const document = {
      schemaVersion: PERSISTENCE_SCHEMA_VERSION,
      ...scope,
      data,
      updatedAt: now(),
    }
    const checked = validatePersistenceDocument(document, scope)
    const text = encodeDocument(checked)
    if (new TextEncoder().encode(text).byteLength > MAX_PERSISTENCE_DOCUMENT_BYTES) {
      throw persistenceError('too-large', '插件持久化数据超出写入上限')
    }
    const path = filePath(scope)
    return withFileLock(adapter, path, () => adapter.writeFile(path, text), { now: () => Date.now() })
  }

  async function get(scope, key, fallback = undefined) {
    const document = await read(scope)
    const value = getDataValue(document.data, key)
    return value === undefined ? fallback : value
  }

  async function set(scope, key, value) {
    validateDataKey(key)
    return withFileLock(adapter, filePath(scope), async () => {
      const current = await read(scope)
      const data = setDataValue(current.data, key, value)
      const document = validatePersistenceDocument({ schemaVersion: PERSISTENCE_SCHEMA_VERSION, ...currentScope(current), data, updatedAt: now() }, scope)
      const text = encodeDocument(document)
      if (new TextEncoder().encode(text).byteLength > MAX_PERSISTENCE_DOCUMENT_BYTES) {
        throw persistenceError('too-large', '插件持久化数据超出写入上限')
      }
      return adapter.writeFile(filePath(scope), text)
    }, { now: () => Date.now() })
  }

  async function remove(scope, key) {
    validateDataKey(key)
    return withFileLock(adapter, filePath(scope), async () => {
      const current = await read(scope)
      const data = deleteDataValue(current.data, key)
      const document = validatePersistenceDocument({ schemaVersion: PERSISTENCE_SCHEMA_VERSION, ...currentScope(current), data, updatedAt: now() }, scope)
      return adapter.writeFile(filePath(scope), encodeDocument(document))
    }, { now: () => Date.now() })
  }

  return Object.freeze({ read, write, get, set, remove, filePath })
}

export function resolveLayeredData(layers = {}) {
  if (!plain(layers)) throw persistenceError('invalid-schema', 'layer 数据必须为对象')
  let resolved = {}
  for (const layer of LAYER_PRECEDENCE) {
    const data = layers[layer]
    if (data === undefined || data === null) continue
    if (!plain(data)) throw persistenceError('invalid-schema', `${layer} layer 必须为对象`)
    assertJsonValue(data, `$.${layer}`)
    resolved = deepMerge(resolved, data)
  }
  return resolved
}

function emptyDocument(scope) {
  return Object.freeze({ schemaVersion: PERSISTENCE_SCHEMA_VERSION, ...scope, data: Object.freeze({}), updatedAt: new Date(0).toISOString() })
}

function normalizeLegacyDocument(value, expectedScope) {
  if (!plain(value)) throw persistenceError('invalid-schema', '插件持久化数据必须为对象')
  if (value.schemaVersion !== undefined) {
    if (!Number.isInteger(value.schemaVersion) || value.schemaVersion < 0) throw persistenceError('invalid-schema', '持久化 schemaVersion 无效')
    const embeddedScope = value.scope === undefined ? expectedScope : validatePersistenceScope(value)
    if (scopeKey(embeddedScope) !== scopeKey(expectedScope)) throw persistenceError('invalid-schema', '持久化数据 scope 与当前目标不匹配')
    return { ...value, ...expectedScope }
  }
  const embeddedScope = value.scope === undefined ? expectedScope : validatePersistenceScope(value)
  if (scopeKey(embeddedScope) !== scopeKey(expectedScope)) {
    throw persistenceError('invalid-schema', '旧持久化数据 scope 与当前目标不匹配')
  }
  const data = value.data === undefined ? Object.fromEntries(Object.entries(value).filter(([key]) => !['scope', 'workspaceId', 'projectId', 'updatedAt'].includes(key))) : value.data
  if (!plain(data)) throw persistenceError('invalid-schema', '旧持久化数据 data 必须为对象')
  return {
    schemaVersion: 0,
    ...expectedScope,
    data,
    ...(typeof value.updatedAt === 'string' ? { updatedAt: value.updatedAt } : {}),
  }
}

function currentScope(document) {
  if (document.scope === 'workspace') return { scope: 'workspace', workspaceId: document.workspaceId }
  if (document.scope === 'project') return { scope: 'project', projectId: document.projectId }
  return { scope: 'global' }
}

function getDataValue(data, keyInput) {
  const key = validateDataKey(keyInput)
  let current = data
  for (const part of key.split('/')) {
    if (!plain(current) || !Object.hasOwn(current, part)) return undefined
    current = current[part]
  }
  return current
}

function setDataValue(data, keyInput, value) {
  const key = validateDataKey(keyInput)
  const parts = key.split('/')
  const root = cloneObject(data)
  let cursor = root
  let original = data
  for (const part of parts.slice(0, -1)) {
    const nextOriginal = plain(original) && Object.hasOwn(original, part) ? original[part] : undefined
    const child = cloneObject(nextOriginal)
    Object.defineProperty(cursor, part, { value: child, enumerable: true, writable: true, configurable: true })
    cursor = child
    original = nextOriginal
  }
  Object.defineProperty(cursor, parts.at(-1), { value, enumerable: true, writable: true, configurable: true })
  return root
}

function deleteDataValue(data, keyInput) {
  const key = validateDataKey(keyInput)
  const parts = key.split('/')
  const root = cloneObject(data)
  let cursor = root
  for (const part of parts.slice(0, -1)) {
    if (!plain(cursor[part])) return root
    const child = cloneObject(cursor[part])
    Object.defineProperty(cursor, part, { value: child, enumerable: true, writable: true, configurable: true })
    cursor = child
  }
  delete cursor[parts.at(-1)]
  return root
}

function cloneObject(value) {
  if (!plain(value)) return {}
  const copy = {}
  for (const [key, item] of Object.entries(value)) {
    Object.defineProperty(copy, key, { value: item, enumerable: true, writable: true, configurable: true })
  }
  return copy
}

function deepMerge(base, override) {
  const result = cloneObject(base)
  for (const [key, value] of Object.entries(override)) {
    const current = result[key]
    Object.defineProperty(result, key, {
      value: plain(current) && plain(value) ? deepMerge(current, value) : value,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return result
}

function encodeDocument(document) {
  try {
    return JSON.stringify(document)
  } catch {
    throw persistenceError('invalid-schema', '插件持久化数据必须可序列化为 JSON')
  }
}

function decodeUtf8(value, path) {
  try {
    if (value instanceof Uint8Array) return new TextDecoder('utf-8', { fatal: true }).decode(value)
    if (value instanceof ArrayBuffer) return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(value))
  } catch {
    throw persistenceError('corrupt', '插件持久化数据不是有效 UTF-8', { path })
  }
  throw persistenceError('corrupt', '插件持久化 adapter 返回类型无效', { path })
}
