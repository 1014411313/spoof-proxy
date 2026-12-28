import { persistenceError } from './errors.mjs'

export const PERSISTENCE_SCHEMA_VERSION = 1
export const PERSISTENCE_SCOPES = Object.freeze(['workspace', 'project', 'global'])
export const PERSISTENCE_BACKUP_LIMITS = Object.freeze({
  maxFilesPerSection: 8,
  maxFileBytes: 8 * 1024 * 1024,
  maxSectionBytes: 64 * 1024 * 1024,
  maxDepth: 8,
})

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const plainObject = (value) => object(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const keyPattern = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,254}$/
const migrationPattern = /^\d+_to_\d+$/

export function validatePersistenceScope(value) {
  if (!object(value) || !PERSISTENCE_SCOPES.includes(value.scope)) {
    throw persistenceError('invalid-schema', '持久化 scope 无效')
  }
  if (value.scope === 'workspace' && !isValidIdentity(value.workspaceId)) {
    throw persistenceError('invalid-schema', 'workspace scope 缺少有效 workspaceId')
  }
  if (value.scope === 'project' && !isValidIdentity(value.projectId)) {
    throw persistenceError('invalid-schema', 'project scope 缺少有效 projectId')
  }
  return Object.freeze(value.scope === 'workspace'
    ? { scope: 'workspace', workspaceId: value.workspaceId }
    : value.scope === 'project'
      ? { scope: 'project', projectId: value.projectId }
      : { scope: 'global' })
}

export function isValidIdentity(value) {
  return typeof value === 'string' && idPattern.test(value)
}

export function validatePersistenceDocument(value, expectedScope) {
  if (!plainObject(value)) throw persistenceError('invalid-schema', '持久化数据必须为普通对象')
  if (value.schemaVersion !== PERSISTENCE_SCHEMA_VERSION) {
    throw persistenceError('invalid-schema', '持久化 schema 版本不受支持', { found: value.schemaVersion, supported: PERSISTENCE_SCHEMA_VERSION })
  }
  const scope = validatePersistenceScope(value)
  if (expectedScope !== undefined && !samePersistenceScope(scope, validatePersistenceScope(expectedScope))) {
    throw persistenceError('invalid-schema', '持久化 scope 与目标不匹配')
  }
  if (!plainObject(value.data)) throw persistenceError('invalid-schema', '持久化 data 必须为普通对象')
  assertJsonValue(value.data, '$.data', new Set())
  if (value.updatedAt !== undefined && (typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt)))) {
    throw persistenceError('invalid-schema', 'updatedAt 必须为有效日期')
  }
  return Object.freeze({
    schemaVersion: PERSISTENCE_SCHEMA_VERSION,
    ...scope,
    data: value.data,
    ...(value.updatedAt === undefined ? {} : { updatedAt: value.updatedAt }),
  })
}

export function createPersistenceDocument(scopeInput, data, updatedAt = new Date().toISOString()) {
  const scope = validatePersistenceScope(scopeInput)
  return validatePersistenceDocument({ schemaVersion: PERSISTENCE_SCHEMA_VERSION, ...scope, data, updatedAt }, scope)
}

export function samePersistenceScope(left, right) {
  if (left.scope !== right.scope) return false
  if (left.scope === 'workspace') return left.workspaceId === right.workspaceId
  if (left.scope === 'project') return left.projectId === right.projectId
  return true
}

export function scopeKey(scopeInput) {
  const scope = validatePersistenceScope(scopeInput)
  if (scope.scope === 'workspace') return `workspace:${scope.workspaceId}`
  if (scope.scope === 'project') return `project:${scope.projectId}`
  return 'global'
}

export function validateMigration(migration) {
  if (!object(migration) || !Number.isInteger(migration.from) || migration.from < 0
    || !Number.isInteger(migration.to) || migration.to !== migration.from + 1
    || typeof migration.id !== 'string' || !migrationPattern.test(migration.id)
    || migration.id !== `${migration.from}_to_${migration.to}` || typeof migration.migrate !== 'function') {
    throw persistenceError('invalid-schema', '迁移必须是连续、单步且有唯一版本号的定义')
  }
  return migration
}

export function assertJsonValue(value, path = '$', ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw persistenceError('invalid-schema', `${path} 不能包含非有限数字`)
    return true
  }
  if (Array.isArray(value)) {
    if (ancestors.has(value)) throw persistenceError('invalid-schema', `${path} 包含循环引用`)
    ancestors.add(value)
    value.forEach((item, index) => assertJsonValue(item, `${path}[${index}]`, ancestors))
    ancestors.delete(value)
    return true
  }
  if (plainObject(value)) {
    if (ancestors.has(value)) throw persistenceError('invalid-schema', `${path} 包含循环引用`)
    ancestors.add(value)
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined || typeof item === 'function' || typeof item === 'symbol' || typeof item === 'bigint') {
        throw persistenceError('invalid-schema', `${path}.${key} 不是 JSON 值`)
      }
      assertJsonValue(item, `${path}.${key}`, ancestors)
    }
    ancestors.delete(value)
    return true
  }
  throw persistenceError('invalid-schema', `${path} 不是 JSON 值`)
}

export function validateDataKey(key) {
  if (typeof key !== 'string' || !keyPattern.test(key) || key.split('/').some((part) => part === '' || part === '.' || part === '..')) {
    throw persistenceError('invalid-path', '持久化键无效')
  }
  return key
}
