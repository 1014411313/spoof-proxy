import { persistenceError } from './errors.mjs'
import { PERSISTENCE_SCHEMA_VERSION, validateMigration } from './schema.mjs'

export async function migratePersistenceDocument(document, migrations = [], targetVersion = PERSISTENCE_SCHEMA_VERSION) {
  if (!Number.isInteger(targetVersion) || targetVersion < 1) {
    throw persistenceError('invalid-schema', '目标 schema 版本无效')
  }
  if (document === null || typeof document !== 'object' || Array.isArray(document)
    || !Number.isInteger(document.schemaVersion) || document.schemaVersion < 0) {
    throw persistenceError('invalid-schema', '待迁移数据缺少有效 schemaVersion')
  }
  if (!Array.isArray(migrations)) throw persistenceError('invalid-schema', '迁移定义必须为数组')
  let current = document
  const steps = new Map()
  for (const candidate of migrations) {
    const migration = validateMigration(candidate)
    if (steps.has(migration.from)) throw persistenceError('invalid-schema', `迁移起始版本重复：${migration.from}`)
    steps.set(migration.from, migration)
  }
  while (current.schemaVersion < targetVersion) {
    const migration = steps.get(current.schemaVersion)
    if (!migration) throw persistenceError('invalid-schema', `缺少 ${current.schemaVersion} 到 ${current.schemaVersion + 1} 的迁移`)
    const migrated = await migration.migrate(current)
    if (migrated === null || typeof migrated !== 'object' || Array.isArray(migrated)
      || migrated.schemaVersion !== migration.to) {
      throw persistenceError('invalid-schema', `迁移 ${migration.id} 未返回预期 schema 版本`)
    }
    current = migrated
  }
  if (current.schemaVersion > targetVersion) {
    throw persistenceError('invalid-schema', `数据 schema ${current.schemaVersion} 高于支持版本 ${targetVersion}`)
  }
  return current
}
