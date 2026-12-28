import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { importTypeScript } from '../../test/unit/support/load-typescript.mjs'
import { buildComponentAssets } from '../../scripts/build-component-assets.mjs'

const { createOfflineDesignComponentService } = (await importTypeScript('src/handlers/offline-design-components.ts')).module
const root = path.resolve(new URL('../..', import.meta.url).pathname)
const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'design-components-service-'))
const built = await buildComponentAssets({ root, outDir: path.join(tempRoot, 'assets/data') })
const motion = JSON.parse(await readFile(path.join(root, 'src/assets/data/motion.json'), 'utf8'))
const source = JSON.parse(await readFile(built.path, 'utf8'))
const DATA_ROOT = '/fixture/assets/data'
const DATA = {
  'motion.json': motion,
  'components-source.json': source,
}

function fixture(overrides = {}, extra = {}) {
  const calls = []
  const data = { ...DATA, ...overrides }
  const service = createOfflineDesignComponentService({
    dataRoot: DATA_ROOT,
    readJson(requestedPath) {
      calls.push(requestedPath)
      assert.ok(requestedPath.startsWith(`${DATA_ROOT}/`))
      const file = requestedPath.slice(`${DATA_ROOT}/`.length)
      assert.ok(['motion.json', 'components-source.json'].includes(file), `unexpected file: ${file}`)
      return data[file]
    },
    ...extra,
  })
  return { service, calls }
}

function noEnvelope(result) {
  assert.equal(result.offline, true)
  assert.equal(Object.hasOwn(result, 'tool'), false)
  assert.equal(Object.hasOwn(result, 'result'), false)
  assert.equal(result.count, result.items.length)
}

test.after(async () => {
  await rm(tempRoot, { recursive: true, force: true })
})

test('loads the real 168-record directory with stable Chinese and English search order', async () => {
  assert.equal(motion.components.length, 168)
  assert.equal(source.components.length, 168)
  const { service, calls } = fixture()
  const chinese = await service.findComponents({ query: '果冻点赞', count: 1 })
  const english = await service.findComponents({ query: 'jelly like', count: 1 })
  noEnvelope(chinese)
  noEnvelope(english)
  assert.equal(chinese.status, 'ok')
  assert.deepEqual(chinese.items.map((item) => item.id), ['like-jelly'])
  assert.deepEqual(english.items.map((item) => item.id), chinese.items.map((item) => item.id))
  assert.equal(chinese.items[0].category, 'button')
  assert.equal(chinese.items[0].resource.status, 'metadata-only')
  assert.equal(chinese.items[0].resource.path, null)
  assert.equal(chinese.items[0].resource.relativePath, null)
  assert.equal(chinese.items[0].provenance.upstreamPath, 'vendor/dsh-design-studio/assets/motion/like-jelly.html')
  assert.equal(chinese.total, 1)
  assert.deepEqual([...new Set(calls.map((item) => item.split('/').at(-1)))], ['motion.json'])
})

test('returns real source by id, keeps the provenance comment, and never reads outside the allowlist', async () => {
  const { service, calls } = fixture()
  const result = await service.findComponents({ id: 'dock-magnify' })
  noEnvelope(result)
  assert.equal(result.status, 'ok')
  assert.equal(result.matchMode, 'id')
  assert.equal(result.items[0].source.name, 'Magic UI Dock')
  assert.equal(result.items[0].source.license, 'MIT')
  assert.equal(result.items[0].license, 'MIT')
  assert.equal(result.items[0].licenseStatus, 'declared')
  assert.equal(result.items[0].resource.status, 'inline')
  assert.equal(result.items[0].resource.path, null)
  assert.match(result.items[0].resource.content, /改写自 Magic UI 的 Dock/)
  assert.match(result.items[0].snippet.css, /改写自 Magic UI 的 Dock/)
  assert.match(result.items[0].snippet.html, /data-comp="dock-magnify"/)
  assert.match(result.items[0].snippet.js, /pointermove/)
  assert.ok(result.items[0].resource.bytes > 0 && result.items[0].resource.bytes <= 24 * 1024)
  assert.deepEqual(calls.map((item) => item.split('/').at(-1)), ['motion.json', 'components-source.json'])
})

test('keeps null component sources distinct while carrying the upstream MIT declaration', async () => {
  const { service } = fixture()
  const result = await service.findComponents({ id: 'like-jelly' })
  noEnvelope(result)
  assert.equal(result.items[0].source, null)
  assert.equal(result.items[0].license, 'MIT')
  assert.equal(result.items[0].licenseStatus, 'declared')
  assert.equal(result.items[0].licenseSource, 'upstream-project')
  assert.match(result.items[0].licenseNote, /上游项目的 MIT/)
  const derived = await service.findComponents({ id: 'dock-magnify' })
  assert.equal(derived.items[0].source.name, 'Magic UI Dock')
  assert.equal(derived.items[0].licenseSource, 'component-source')
})

test('distinguishes empty matches from missing catalog or missing source data', async () => {
  const { service } = fixture()
  const miss = await service.findComponents({ query: 'zzzz-no-component', count: 20 })
  noEnvelope(miss)
  assert.equal(miss.status, 'no-resources')
  assert.equal(miss.total, 0)
  assert.deepEqual(miss.items, [])

  const missingCatalog = await fixture({ 'motion.json': undefined }).service.findComponents({ query: 'button' })
  noEnvelope(missingCatalog)
  assert.equal(missingCatalog.status, 'unavailable')
  assert.equal(missingCatalog.total, null)
  assert.equal(missingCatalog.issues[0].code, 'missing-index')

  const missingSource = await fixture({ 'components-source.json': null }).service.findComponents({ id: 'dock-magnify' })
  noEnvelope(missingSource)
  assert.equal(missingSource.status, 'unavailable')
  assert.equal(missingSource.items[0].resource.status, 'source-unavailable')
  assert.equal(missingSource.issues.at(-1).code, 'missing-index')

  const partial = { ...source, components: source.components.filter((entry) => entry.id !== 'dock-magnify') }
  const missingEntry = await fixture({ 'components-source.json': partial }).service.findComponents({ id: 'dock-magnify' })
  noEnvelope(missingEntry)
  assert.equal(missingEntry.status, 'unavailable')
  assert.equal(missingEntry.items[0].resource.status, 'source-unavailable')
  assert.equal(missingEntry.issues.at(-1).code, 'missing-source')
})

test('rejects injection, out-of-schema filters, and count bounds without touching source data', async () => {
  const { service, calls } = fixture()
  for (const args of [
    { id: '../dock-magnify' },
    { id: 'dock-magnify/../../x' },
    { id: 'dock-magnify.html' },
    { category: 'button/' },
    { category: 'BUTTON' },
    { needs: 'typescript' },
    { count: 0 },
    { count: 21 },
    { count: 1.5 },
    { count: '2' },
    { query: 7 },
    { extra: true },
  ]) {
    const result = await service.findComponents(args)
    noEnvelope(result)
    assert.equal(result.status, 'invalid-input')
    assert.deepEqual(result.items, [])
  }
  assert.deepEqual(calls, [])
  const unknownId = await service.findComponents({ id: 'does-not-exist' })
  assert.equal(unknownId.status, 'no-resources')
  assert.equal(unknownId.total, 0)
})

test('returns structured adapter errors and applies category, needs, and count together', async () => {
  const broken = createOfflineDesignComponentService({
    dataRoot: DATA_ROOT,
    readJson() { throw new Error('fixture adapter failed') },
  })
  const unavailable = await broken.findComponents({ query: 'button' })
  noEnvelope(unavailable)
  assert.equal(unavailable.status, 'unavailable')
  assert.equal(unavailable.issues[0].code, 'adapter-error')

  const { service } = fixture()
  const filtered = await service.findComponents({ category: 'button', needs: 'css', count: 1 })
  noEnvelope(filtered)
  assert.equal(filtered.status, 'ok')
  assert.equal(filtered.count, 1)
  assert.equal(filtered.items[0].category, 'button')
  assert.equal(filtered.items[0].needs, 'css')
  assert.equal(filtered.matchMode, 'catalog-order')
  assert.deepEqual(filtered.items, (await service.findComponents({ category: 'button', needs: 'css', count: 2 })).items.slice(0, 1))
})
