import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createBackupSection,
  createExportManifest,
  createPersistenceStore,
  exportBackupBundle,
  normalizeBackupPath,
  restoreBackupBundle,
  resolveLayeredData,
  validateBackupBundle,
  validateExportManifest,
  withFileLock,
  PERSISTENCE_BACKUP_LIMITS,
} from './index.mjs'

class MemoryAdapter {
  constructor() {
    this.files = new Map()
  }

  async readFile(path, maxBytes) {
    if (!this.files.has(path)) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    const value = this.files.get(path)
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value
    if (bytes.byteLength > maxBytes) throw Object.assign(new Error('too large'), { code: 'TOO_LARGE' })
    return typeof value === 'string' ? value : new Uint8Array(bytes)
  }

  async writeFile(path, value) {
    this.files.set(path, typeof value === 'string' ? value : new Uint8Array(value))
    return true
  }

  async createExclusiveFile(path, value) {
    if (this.files.has(path)) return false
    this.files.set(path, typeof value === 'string' ? value : new Uint8Array(value))
    return true
  }

  async removeFileIfToken(path, token) {
    if (!this.files.has(path)) return false
    const raw = this.files.get(path)
    let parsed
    try {
      parsed = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw))
    } catch {
      return false
    }
    if (parsed.token !== token) return false
    this.files.delete(path)
    return true
  }
}

test('scope 文件隔离、结构校验与旧 schema 迁移', async () => {
  const adapter = new MemoryAdapter()
  const store = createPersistenceStore({ adapter, basePath: '/plugin/data', now: () => '2026-12-24T00:00:00.000Z' })

  await store.set({ scope: 'global' }, 'theme/color', 'mint')
  await store.set({ scope: 'workspace', workspaceId: 'ws-1' }, 'theme/color', 'blue')
  await store.set({ scope: 'project', projectId: 'project-1' }, 'theme/font', 'sans')

  assert.equal(await store.get({ scope: 'global' }, 'theme/color'), 'mint')
  assert.equal(await store.get({ scope: 'workspace', workspaceId: 'ws-1' }, 'theme/color'), 'blue')
  assert.equal(await store.get({ scope: 'workspace', workspaceId: 'ws-2' }, 'theme/color', 'unknown'), 'unknown')
  assert.deepEqual(resolveLayeredData({ global: { nested: { a: 1 }, color: 'mint' }, workspace: { nested: { b: 2 }, color: 'blue' }, project: { color: 'black' } }), {
    nested: { a: 1, b: 2 }, color: 'black',
  })

  const path = store.filePath({ scope: 'global' })
  adapter.files.set(path, JSON.stringify({ scope: 'global', data: { old: true } }))
  const loaded = await store.read({ scope: 'global' })
  assert.equal(loaded.schemaVersion, 1)
  assert.deepEqual(loaded.data, { old: true })
})

test('并发 read-modify-write 通过 adapter 文件锁保留所有键', async () => {
  const adapter = new MemoryAdapter()
  const store = createPersistenceStore({ adapter, basePath: '/plugin/data' })
  await Promise.all(Array.from({ length: 12 }, (_, index) => store.set({ scope: 'global' }, `items/key-${index}`, index)))
  const document = await store.read({ scope: 'global' })
  assert.equal(Object.keys(document.data.items).length, 12)
  for (let index = 0; index < 12; index++) assert.equal(document.data.items[`key-${index}`], index)
})

test('迁移文件写入使用锁，锁状态校验失败不会覆盖未知锁', async () => {
  const adapter = new MemoryAdapter()
  const store = createPersistenceStore({ adapter, basePath: '/plugin/data' })
  await store.write({ scope: 'global' }, { ready: true })
  assert.equal(await store.get({ scope: 'global' }, 'ready'), true)

  const lockPath = `${store.filePath({ scope: 'global' })}.lock`
  adapter.files.set(lockPath, '{bad')
  const lockState = await store.set({ scope: 'global' }, 'ready', false)
  assert.equal(lockState.ok, true)
  assert.equal(lockState.lockAcquired, false)
  assert.equal(lockState.lockState, 'corrupt')
  assert.equal(lockState.lockPath, lockPath)
  assert.equal(adapter.files.get(lockPath), '{bad')
  assert.equal(await store.get({ scope: 'global' }, 'ready'), false)
  await assert.rejects(() => store.write({ scope: 'global' }, { invalid: Number.NaN }), { code: 'invalid-schema' })
})

test('backup manifest checksums、路径、安全限制与 AiCode section quotas', () => {
  const section = createBackupSection('demo.plugin', { 'nested/config.json': '{"ok":true}', empty: new Uint8Array() })
  const manifest = createExportManifest([section], '2026-12-24T00:00:00.000Z')
  assert.equal(manifest.sections[0].fileCount, 2)
  assert.equal(validateExportManifest(manifest), manifest)
  assert.equal(validateBackupBundle({ manifest, sections: [section] }).sections.length, 1)
  assert.equal(normalizeBackupPath('nested\\config.json'), 'nested/config.json')
  assert.throws(() => normalizeBackupPath('../escape'), { code: 'invalid-path' })
  assert.throws(() => createBackupSection('demo.plugin', Object.fromEntries(Array.from({ length: PERSISTENCE_BACKUP_LIMITS.maxFilesPerSection + 1 }, (_, index) => [`${index}.txt`, 'x']))), { code: 'too-large' })
  assert.throws(() => validateBackupBundle({ manifest, sections: [{ ...section, files: section.files.map((file) => ({ ...file, sha256: '0'.repeat(64) })) }] }), { code: 'corrupt' })
})

test('export enforces 8 MiB file limit, 8 files per section and 64 MiB total', async () => {
  const adapter = new MemoryAdapter()
  adapter.files.set('/staging/a.json', new Uint8Array(PERSISTENCE_BACKUP_LIMITS.maxFileBytes + 1))
  await assert.rejects(() => exportBackupBundle({
    adapter,
    sections: [{ pluginId: 'demo.plugin', directory: '/staging', files: ['a.json'] }],
  }), { code: 'too-large' })

  await assert.rejects(() => exportBackupBundle({
    adapter,
    sections: [{ pluginId: 'demo.plugin', directory: '/staging', files: Array.from({ length: 9 }, (_, index) => `${index}.json`) }],
  }), { code: 'too-large' })

  const smallSection = createBackupSection('full.plugin', { 'one.bin': 'a' })
  const manifest = createExportManifest([smallSection])
  assert.throws(() => validateExportManifest({
    ...manifest,
    sections: [{ ...manifest.sections[0], totalBytes: PERSISTENCE_BACKUP_LIMITS.maxSectionBytes + 1 }],
  }), { code: 'too-large' })
  assert.throws(() => validateBackupBundle({ manifest, sections: [{ ...smallSection, fileCount: 9 }] }), { code: 'invalid-schema' })
})

test('restore implements skip, overwrite and collision-safe keep-both', async () => {
  const adapter = new MemoryAdapter()
  const section = createBackupSection('demo.plugin', { 'settings.json': 'new' })
  const manifest = createExportManifest([section], '2026-12-24T00:00:00.000Z')
  const bundle = { manifest, sections: [section] }
  const target = '/restore/plugins/demo.plugin/settings.json'
  adapter.files.set(target, 'local')

  const skipped = await restoreBackupBundle({ adapter, bundle, root: '/restore', conflictStrategy: 'skip' })
  assert.equal(adapter.files.get(target), 'local')
  assert.equal(skipped.skipped[0].reason, 'conflict')

  const kept = await restoreBackupBundle({ adapter, bundle, root: '/restore', conflictStrategy: 'keep-both', now: () => 1234 })
  assert.equal(adapter.files.get(target), 'local')
  assert.equal(new TextDecoder().decode(adapter.files.get('/restore/plugins/demo.plugin/settings.imported-1234.json')), 'new')
  assert.equal(kept.written[0].mode, 'kept-both')

  const overwritten = await restoreBackupBundle({ adapter, bundle, root: '/restore', conflictStrategy: 'overwrite' })
  assert.equal(new TextDecoder().decode(adapter.files.get(target)), 'new')
  assert.equal(overwritten.written[0].mode, 'overwritten')

  const noLockAdapter = new MemoryAdapter()
  noLockAdapter.createExclusiveFile = async (path, value) => {
    if (path.endsWith('.lock')) return false
    return MemoryAdapter.prototype.createExclusiveFile.call(noLockAdapter, path, value)
  }
  noLockAdapter.readFile = async (path, maxBytes) => {
    if (path.endsWith('.lock')) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    return MemoryAdapter.prototype.readFile.call(noLockAdapter, path, maxBytes)
  }
  const failedLock = await restoreBackupBundle({ adapter: noLockAdapter, bundle, root: '/restore', conflictStrategy: 'skip', lockOptions: { timeoutMs: 0 } })
  assert.equal(failedLock.lockFailures[0].lockState, 'timeout')
  assert.equal(failedLock.lockStates[0].lockAcquired, false)
  assert.equal(new TextDecoder().decode(noLockAdapter.files.get('/restore/plugins/demo.plugin/settings.json')), 'new')
})

test('cross-process lock uses token ownership and stale lock reclamation', async () => {
  const adapter = new MemoryAdapter()
  let now = 100
  adapter.files.set('/state.lock', JSON.stringify({ token: 'old-owner', createdAt: 1 }))
  const ran = await withFileLock(adapter, '/state', async () => 'ok', { now: () => now, staleMs: 10, timeoutMs: 20 })
  assert.equal(ran.value, 'ok')
  assert.equal(ran.lockAcquired, true)
  assert.equal(adapter.files.has('/state.lock'), false)
})
