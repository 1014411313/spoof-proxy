import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createResourceIndex, ResourceIndexError } from './index.mjs'
import { createVendorResourceIndex, loadVendorIndexes } from './vendor.mjs'

const bytes = new TextEncoder().encode('resource bytes')
const digest = createHash('sha256').update(bytes).digest('hex')
const fixture = [
  { kind: 'icon', id: 'arrow-right', title: '右箭头', tags: ['图标', 'arrow'], sha256: digest, size: bytes.length, source: { name: 'Fixture Icons', url: 'https://example.test/icons' }, license: 'MIT' },
  { kind: 'font', id: 'noto-sans-sc', title: '思源黑体', tags: ['中文', 'sans'], source: { name: 'Font package', package: 'fixture-fonts', version: '1.0.0' }, license: 'OFL-1.1' },
  { kind: 'photo', id: 'cafe-01', title: '咖啡店内景', description: 'warm restaurant interior', tags: ['餐饮', '室内'], license: null },
  { kind: 'material', id: 'material-blue', title: '蓝色纹理', tags: ['纹理', 'blue'], license: 'CC0-1.0' },
  { kind: 'motion', id: 'loading-ring', title: '加载环', tags: ['loading'], license: null },
  { kind: 'frame', id: 'browser-panel', title: '浏览器侧栏', tags: ['browser'], license: null },
]

test('normalizes all six resource kinds and preserves unknown licenses as null', () => {
  const index = createResourceIndex(fixture)
  assert.equal(index.size, 6)
  assert.deepEqual(index.kinds, ['icon', 'font', 'photo', 'material', 'motion', 'frame'])
  assert.equal(index.get('photo', 'cafe-01').license, null)
  assert.deepEqual(index.get('icon', 'arrow-right').source, {
    name: 'Fixture Icons', url: 'https://example.test/icons', package: '', version: '',
  })
  assert.throws(() => index.get('unknown', 'x'), { code: 'invalid-kind' })
})

test('rejects malformed structure, duplicate identifiers, unsafe paths, and unknown kinds', () => {
  assert.throws(() => createResourceIndex([{ ...fixture[0], kind: 'photo' }, { ...fixture[0], kind: 'photo' }]), { code: 'duplicate-resource' })
  assert.throws(() => createResourceIndex([{ ...fixture[0], kind: 'image' }]), { code: 'invalid-kind' })
  assert.throws(() => createResourceIndex([{ ...fixture[0], file: '../secret' }]), { code: 'invalid-resource' })
  assert.throws(() => createResourceIndex([{ ...fixture[0], file: 'C:/secret' }]), { code: 'invalid-resource' })
  assert.throws(() => createResourceIndex([{ ...fixture[0], file: `bad${String.fromCharCode(0)}path` }]), { code: 'invalid-resource' })
  assert.throws(() => createResourceIndex([{ ...fixture[0], sha256: 'not-a-digest' }]), { code: 'invalid-resource' })
  assert.throws(() => createResourceIndex([{ ...fixture[0], license: '' }]), { code: 'invalid-resource' })
})

test('search filters kind, source, license, and terms with stable pagination', () => {
  const index = createResourceIndex(fixture)
  const result = index.search({ query: '餐饮 室内', kind: 'photo', page: 1, pageSize: 1 })
  assert.equal(result.total, 1)
  assert.equal(result.totalPages, 1)
  assert.equal(result.items[0].id, 'cafe-01')
  assert.equal(index.search({ source: 'fixture icons', license: 'mit' }).total, 1)
  assert.deepEqual(index.search({ kind: 'material', pageSize: 1 }), {
    items: [index.get('material', 'material-blue')], page: 1, pageSize: 1, total: 1, totalPages: 1,
  })
  assert.equal(index.search({ query: 'not-present' }).total, 0)
  assert.equal(index.search({ query: '' }).total, fixture.length)
})

test('rejects invalid external query and pagination values', () => {
  const index = createResourceIndex(fixture)
  for (const input of [{ query: 3 }, { query: 'x'.repeat(201) }, { page: 0 }, { pageSize: 101 }, { pageSize: 1.2 }]) {
    assert.throws(() => index.search(input), ResourceIndexError)
  }
  assert.throws(() => index.search({ kind: 'video' }), { code: 'invalid-kind' })
})

test('records a matching SHA-256 and downloaded state through injected adapters', async () => {
  let calls = 0
  let tick = 100
  const index = createResourceIndex(fixture, {
    now: () => ++tick,
    fetchAdapter: async (resource, context) => {
      calls++
      assert.equal(resource.id, 'arrow-right')
      assert.equal(context.expectedSha256, digest)
      assert.equal(context.maxBytes, 64 * 1024 * 1024)
      return bytes
    },
  })
  assert.equal(index.getDownloadState('icon', 'arrow-right').status, 'not-requested')
  const result = await index.download('icon', 'arrow-right')
  assert.equal(calls, 1)
  assert.equal(new TextDecoder().decode(result.bytes), 'resource bytes')
  assert.equal(result.verification.status, 'verified')
  assert.equal(result.verification.actualSha256, digest)
  assert.equal(result.verification.method, 'catalog-sha256')
  assert.equal(index.getDownloadState('icon', 'arrow-right').status, 'downloaded')
  assert.ok(index.getDownloadState('icon', 'arrow-right').updatedAt >= result.verification.verifiedAt)
})

test('enforces configured and catalog byte-size limits before recording a digest', async () => {
  const oversized = createResourceIndex(fixture.filter((item) => item.id === 'arrow-right'), {
    fetchAdapter: () => new Uint8Array(bytes.length + 1),
    maxResourceBytes: bytes.length,
  })
  await assert.rejects(oversized.download('icon', 'arrow-right'), { code: 'too-large' })
  assert.equal(oversized.getDownloadState('icon', 'arrow-right').status, 'failed')

  const wrongCatalogSize = createResourceIndex(fixture.filter((item) => item.id === 'arrow-right').map((item) => ({ ...item, size: item.size + 1 })), {
    fetchAdapter: () => bytes,
  })
  await assert.rejects(wrongCatalogSize.download('icon', 'arrow-right'), { code: 'size-mismatch' })
  assert.equal(wrongCatalogSize.getDownloadState('icon', 'arrow-right').status, 'failed')
})

test('records a digest mismatch and never reports mismatching bytes as downloaded', async () => {
  const mismatchBytes = new TextEncoder().encode('changed bytes')
  const mismatchFixture = fixture.map((item) => item.id === 'arrow-right' ? { ...item, size: mismatchBytes.byteLength } : item)
  const index = createResourceIndex(mismatchFixture, { fetchAdapter: () => mismatchBytes })
  await assert.rejects(index.download('icon', 'arrow-right'), { code: 'integrity-mismatch' })
  const state = index.getDownloadState('icon', 'arrow-right')
  assert.equal(state.status, 'integrity-mismatch')
  assert.equal(state.verification.status, 'mismatch')
  assert.notEqual(state.verification.actualSha256, state.verification.expectedSha256)
})

test('requires a trusted digest or a successful verifier for unpinned resources', async () => {
  let fetchCalls = 0
  const unpinned = fixture.filter((item) => item.id === 'cafe-01')
  const index = createResourceIndex(unpinned, { fetchAdapter: () => { fetchCalls++; return bytes } })
  await assert.rejects(index.download('photo', 'cafe-01'), { code: 'integrity-unavailable' })
  assert.equal(fetchCalls, 0)
  assert.equal(index.getDownloadState('photo', 'cafe-01').status, 'not-requested')

  const verifiedIndex = createResourceIndex(unpinned, {
    fetchAdapter: () => bytes,
    verifyAdapter: async (resource, value, context) => resource.id === 'cafe-01' && value.length === bytes.length && context.actualSha256 === digest,
  })
  const verified = await verifiedIndex.download('photo', 'cafe-01')
  assert.equal(verified.verification.status, 'verified')
  assert.equal(verified.verification.method, 'adapter')

  const rejectedIndex = createResourceIndex(unpinned, { fetchAdapter: () => bytes, verifyAdapter: () => false })
  await assert.rejects(rejectedIndex.download('photo', 'cafe-01'), { code: 'verification-rejected' })
  assert.equal(rejectedIndex.getDownloadState('photo', 'cafe-01').status, 'failed')
  assert.equal(rejectedIndex.getDownloadState('photo', 'cafe-01').verification.status, 'rejected')
})

test('allows explicitly opted-in unverified fetches but labels observed digests accurately', async () => {
  const index = createResourceIndex(fixture.filter((item) => item.id === 'cafe-01'), { fetchAdapter: () => bytes })
  const result = await index.download('photo', 'cafe-01', { allowUnverified: true })
  assert.equal(result.verification.status, 'unverified')
  assert.equal(result.verification.expectedSha256, null)
  assert.equal(result.verification.actualSha256, digest)
  assert.equal(result.verification.method, 'observed-only')
})

test('reuses an in-flight download and records fetch failures', async () => {
  let release
  let calls = 0
  const pendingBytes = new Promise((resolve) => { release = resolve })
  const index = createResourceIndex(fixture, { fetchAdapter: async () => { calls++; return pendingBytes } })
  const first = index.download('icon', 'arrow-right')
  const second = index.download('icon', 'arrow-right')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(index.getDownloadState('icon', 'arrow-right').status, 'fetching')
  release(bytes)
  await Promise.all([first, second])
  assert.equal(calls, 1)

  const failure = createResourceIndex(fixture.filter((item) => item.id === 'arrow-right'), { fetchAdapter: () => { throw new Error('private fetch detail') } })
  await assert.rejects(failure.download('icon', 'arrow-right'), (error) => error.code === 'fetch-failed' && !error.message.includes('private fetch detail'))
  assert.equal(failure.getDownloadState('icon', 'arrow-right').status, 'failed')
  assert.equal(failure.getDownloadState('icon', 'arrow-right').errorCode, 'fetch-failed')
})

test('requires an adapter before fetch, handles abort, and reports unknown ids separately', async () => {
  const index = createResourceIndex(fixture)
  await assert.rejects(index.download('icon', 'arrow-right'), { code: 'adapter-unconfigured' })
  await assert.rejects(index.download('icon', 'missing'), { code: 'not-found' })
  assert.equal(index.get('icon', 'missing'), null)
  assert.equal(index.getDownloadState('icon', 'missing'), null)
  const controller = new AbortController()
  controller.abort()
  const aborting = createResourceIndex(fixture, { fetchAdapter: () => bytes })
  await assert.rejects(aborting.download('icon', 'arrow-right', { signal: controller.signal }), { code: 'aborted' })
  assert.equal(aborting.getDownloadState('icon', 'arrow-right').status, 'cancelled')
})

test('loads vendor metadata offline and optionally adapts motion and frame manifests', () => {
  const base = loadVendorIndexes()
  assert.equal(base.length, 1506 + 18 + 64 + 199)
  assert.ok(base.some((item) => item.kind === 'font' && item.license === 'OFL-1.1'))
  assert.ok(base.some((item) => item.kind === 'material' && item.license === 'CC0-1.0'))
  assert.ok(base.some((item) => item.kind === 'photo' && item.license === null))
  assert.equal(base.find((item) => item.kind === 'photo').file.startsWith('photos/'), true)
  assert.equal(base.find((item) => item.kind === 'material').file.startsWith('object/'), true)
  assert.equal(base.find((item) => item.kind === 'icon').license, null)
  const index = createVendorResourceIndex({ includeMotion: true, includeBundledFrames: true })
  assert.equal(index.search({ kind: 'motion' }).total, 168)
  assert.equal(index.search({ kind: 'frame' }).total, 4)
  assert.equal(index.search({ kind: 'motion', query: '光束' }).items[0].id, 'animated-beam')
  assert.equal(index.search({ kind: 'frame', query: '侧栏' }).total, 2)
  assert.ok(index.listDownloadStates({ kind: 'frame' }).every(({ state }) => state.verification === null))
})

test('accepts caller-injected frame and motion metadata without reading external sources', () => {
  const index = createVendorResourceIndex({
    motionEntries: [{ id: 'injected-motion', zh: '外部注入动效', source: { name: 'Creator', url: 'https://example.test/motion', license: 'MIT' } }],
    frameEntries: [{ id: 'injected-frame', name: '外部注入外框', source: { name: 'Local pack', package: 'local-frames' } }],
  })
  assert.equal(index.search({ kind: 'motion' }).items[0].license, 'MIT')
  assert.equal(index.search({ kind: 'frame' }).items[0].source.package, 'local-frames')
})
