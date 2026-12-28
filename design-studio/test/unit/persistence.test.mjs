import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PersistenceError,
  PERSISTENCE_SCOPES,
  createBackupSection,
  createExportManifest,
  normalizeBackupPath,
  scopeKey,
  validateBackupBundle,
  validateDataKey,
  validatePersistenceDocument,
  validatePersistenceScope,
} from '../../src/persistence/index.mjs'

test('persistence scopes and data keys enforce identity and path boundaries', () => {
  assert.deepEqual(PERSISTENCE_SCOPES, ['workspace', 'project', 'global'])
  assert.equal(scopeKey({ scope: 'workspace', workspaceId: 'ws-1' }), 'workspace:ws-1')
  assert.equal(scopeKey({ scope: 'project', projectId: 'project-1' }), 'project:project-1')
  assert.equal(scopeKey({ scope: 'global' }), 'global')
  assert.deepEqual(validatePersistenceScope({ scope: 'workspace', workspaceId: 'ws-1', ignored: true }), {
    scope: 'workspace', workspaceId: 'ws-1',
  })
  assert.equal(validateDataKey('settings/theme/color'), 'settings/theme/color')
  assert.throws(() => scopeKey({ scope: 'workspace', workspaceId: '../bad' }), (error) => error instanceof PersistenceError && error.code === 'invalid-schema')
  assert.throws(() => validateDataKey('settings/../secret'), (error) => error.code === 'invalid-path')
  assert.throws(() => validateDataKey(''), (error) => error.code === 'invalid-path')
})

test('persistence document schema rejects mismatched scope and non-JSON values', () => {
  const document = {
    schemaVersion: 1,
    scope: 'global',
    data: { theme: { color: 'mint' }, enabled: true },
    updatedAt: '2026-12-24T00:00:00.000Z',
  }
  assert.equal(validatePersistenceDocument(document, { scope: 'global' }).data.theme.color, 'mint')
  assert.throws(() => validatePersistenceDocument(document, { scope: 'project', projectId: 'project-1' }), { code: 'invalid-schema' })
  assert.throws(() => validatePersistenceDocument({ ...document, data: { count: Number.NaN } }), { code: 'invalid-schema' })
  assert.throws(() => validatePersistenceDocument({ ...document, updatedAt: 'invalid' }), { code: 'invalid-schema' })
})

test('backup sections normalize safe paths and bundle validation detects tampering', () => {
  const section = createBackupSection('demo.plugin', {
    'nested\\config.json': '{"enabled":true}',
    'empty.bin': new Uint8Array(),
  })
  const manifest = createExportManifest([section], '2026-12-24T00:00:00.000Z')
  const bundle = { manifest, sections: [section] }
  assert.equal(normalizeBackupPath('nested\\config.json'), 'nested/config.json')
  assert.equal(validateBackupBundle(bundle).sections.length, 1)
  assert.throws(() => normalizeBackupPath('../escape'), { code: 'invalid-path' })
  assert.throws(() => validateBackupBundle({
    manifest,
    sections: [{ ...section, files: section.files.map((file) => ({ ...file, sha256: '0'.repeat(64) })) }],
  }), { code: 'corrupt' })
})
