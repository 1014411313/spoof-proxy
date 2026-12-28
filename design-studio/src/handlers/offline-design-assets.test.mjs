import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { importTypeScript } from '../../test/unit/support/load-typescript.mjs'

const { createOfflineDesignAssetServices } = (await importTypeScript('src/handlers/offline-design-assets.ts')).module
const FILES = ['icons-index.json', 'icons-builtin.json', 'photos-index.json', 'styles.json', 'manifest.json']
const actual = Object.fromEntries(await Promise.all(FILES.map(async (file) => [file, JSON.parse(await readFile(new URL(`../../dist/assets/data/${file}`, import.meta.url), 'utf8'))])))

function snapshot(overrides = {}) {
  return {
    'icons-index.json': {
      package: 'icons-package', version: '1', icons: [
        { id: 'power-first', name: 'power', zh: '电源', set: 'tabler', weight: 'outline', builtin: true, file: 'icons/power-first.svg', tags: ['开机', 'power'] },
        { id: 'power-second', name: 'power', zh: '电源', set: 'tabler', weight: 'outline', builtin: false, file: 'icons/power-second.svg', tags: ['开机', 'power'] },
        { id: 'battery', name: 'battery', zh: '电池', set: 'phosphor', weight: 'bold', tags: ['power'] },
      ],
    },
    'icons-builtin.json': { 'power-first': '<svg viewBox="0 0 24 24"><path d="M1 1"/></svg>' },
    'photos-index.json': { photos: [
      { id: 'coffee-wide', alt: '咖啡', altEn: 'Coffee', tags: ['coffee'], theme: 'drink', w: 1200, h: 800 },
      { id: 'coffee-tall', alt: '咖啡', altEn: 'Coffee', tags: ['coffee'], theme: 'drink', w: 800, h: 1200 },
      { id: 'coffee-square', alt: '咖啡', altEn: 'Coffee', tags: ['coffee'], theme: 'drink', w: 800, h: 800 },
    ] },
    'styles.json': {
      styles: [{ id: 'minimal', zh: '极简白', en: 'Minimal', c: { bg: '#ffffff', text: '#000000' }, head: 'system-ui', w: 600, radius: 0, shadow: 'none' }],
      embeddedStyles: [{ id: 'industrial', zh: '工控暗钢', en: 'Industrial', c: { bg: '#111111' } }],
    },
    'manifest.json': {
      upstream: { name: 'upstream', version: '2', license: 'MIT', repository: 'https://example.invalid/upstream' },
      collections: {
        icon: { license: 'MIT', sourceFile: 'upstream/icons.json', sources: { tabler: 'https://example.invalid/tabler' } },
        photo: { license: 'NOT_DECLARED_IN_UPSTREAM_INDEX', licenseNote: 'Verify package terms before use.' },
        style: { license: 'MIT' },
        'embedded-style': { license: 'MIT' },
      },
    },
    ...overrides,
  }
}

function fixture(data = snapshot(), extra = {}) {
  const calls = []
  const services = createOfflineDesignAssetServices({
    dataRoot: '/plugin/assets/data',
    readJson(path) {
      calls.push(path)
      assert.ok(path.startsWith('/plugin/assets/data/'))
      const file = path.slice('/plugin/assets/data/'.length)
      assert.ok(FILES.includes(file), `must not load an unbundled file: ${file}`)
      return data[file]
    },
    ...extra,
  })
  return { services, calls }
}

function noEnvelope(result) {
  assert.equal(result.offline, true)
  assert.equal(Object.hasOwn(result, 'tool'), false)
  assert.equal(Object.hasOwn(result, 'result'), false)
  assert.equal(Object.hasOwn(result, 'ok'), false)
  assert.equal(result.count, result.items.length)
}

test('Chinese and English icon queries use bundled indexes, set and weight filters', async () => {
  const { services, calls } = fixture(actual)
  for (const query of ['电源', 'POWER', 'ｐｏｗｅｒ']) {
    const result = await services.icons.findIcons({ query, set: 'tabler', weight: 'outline', count: 2, license: 'mit' })
    noEnvelope(result)
    assert.equal(result.status, 'ok')
    assert.ok(result.count <= 2)
    assert.ok(result.items.some((item) => item.id === 'tabler-power-outline'))
    assert.ok(result.items.every((item) => item.type === 'icon' && item.set === 'tabler' && item.weight === 'outline' && item.resource.relativePath === null))
    const power = result.items.find((item) => item.id === 'tabler-power-outline')
    assert.equal(power.license, 'MIT')
    assert.equal(power.licenseStatus, 'declared')
    assert.equal(power.source.url, actual['manifest.json'].collections.icon.sources.tabler)
    assert.equal(power.source.name, 'tabler')
    assert.equal(power.resource.status, 'inline')
    assert.match(power.resource.content, /^<svg /)
    assert.equal(power.resource.path, null)
  }
  assert.ok(calls.some((path) => path.endsWith('/icons-builtin.json')))
})

test('photo query includes bilingual theme vocabulary, filters ratio and never invents local images', async () => {
  const { services } = fixture(actual)
  for (const query of ['咖啡', 'coffee']) {
    const result = await services.findPhotos({ query, kind: 'photo', ratio: 'portrait', count: 8, dir: '/must/not/be/read' })
    noEnvelope(result)
    assert.equal(result.status, 'ok')
    assert.ok(result.count > 0 && result.count <= 8)
    assert.ok(result.items.every((item) => item.type === 'photo' && item.kind === 'photo' && item.ratio === 'portrait'))
    assert.ok(result.items.some((item) => item.id.startsWith('drink-')))
    for (const item of result.items) {
      assert.equal(item.resource.status, 'metadata-only')
      assert.equal(item.resource.relativePath, null)
      assert.equal(item.resource.path, null)
      assert.equal(item.resource.content, null)
      assert.equal(item.license, 'CC0-1.0')
      assert.equal(item.licenseStatus, 'declared')
      assert.equal(item.licenseSource, 'collection')
      assert.equal(item.source.author, 'OrderG-X')
      assert.match(item.licenseNote, /AI.*不是实拍照片/)
      assert.equal(Object.hasOwn(item, 'url'), false)
    }
  }
  assert.equal((await services.findPhotos({ query: 'modern hotel room', count: 1 })).items[0].id, 'hotel-03')
})

test('unverified photo sources and explicit unknowns do not inherit the sample package terms', async () => {
  const other = snapshot()['photos-index.json']
  const packaged = actual['photos-index.json']
  for (const index of [other, { ...other, package: 'other', version: packaged.version },
    { ...other, package: packaged.package, version: 'unknown' }, { ...packaged, license: null },
    { ...packaged, photos: [{ ...packaged.photos[0], license: 'NOT_DECLARED', alt: 'coffee' }] }]) {
    const { services } = fixture({ ...actual, 'photos-index.json': index })
    const result = await services.findPhotos({ query: 'coffee' })
    assert.ok(result.count > 0)
    assert.match(result.text, /许可未注明不代表已获授权/)
    assert.ok(result.items.every((item) => item.licenseStatus === 'unknown' && item.licenseNote === null))
    assert.equal((await services.findPhotos({ query: 'coffee', license: 'CC0-1.0' })).total, 0)
  }
})

test('style subject search returns real colors and switches to embedded-style records only for embedded kind', async () => {
  const { services } = fixture(actual)
  for (const subject of ['极简白', 'Minimal']) {
    const result = await services.styles.pickStyle({ subject, kind: 'web', count: 2 })
    noEnvelope(result)
    assert.equal(result.items[0].id, 'minimal')
    assert.deepEqual(result.items[0].colors, actual['styles.json'].styles[0].c)
    assert.equal(result.items[0].resource.status, 'bundled-record')
    assert.equal(result.items[0].license, 'MIT')
    assert.ok(result.items.every((item) => item.type === 'style'))
  }
  const embedded = await services.pickStyle({ subject: 'Industrial HMI', kind: 'embedded', count: 3 })
  assert.equal(embedded.items[0].id, 'hmi-industrial')
  assert.ok(embedded.items.every((item) => item.type === 'embedded-style'))
  assert.ok(embedded.count <= 3)
})

test('unmatched style subjects use explicit deterministic catalog-order references rather than claim a keyword match', async () => {
  const { services } = fixture()
  const first = await services.pickStyle({ subject: 'xzqvplmok', count: 3 })
  assert.equal(first.status, 'ok')
  assert.equal(first.matchMode, 'catalog-order')
  assert.match(first.text, /不代表题材匹配/)
  assert.equal(first.items[0].id, 'minimal')
  assert.deepEqual(first, await services.pickStyle({ subject: 'xzqvplmok', count: 3 }))
})

test('count defaults, hard upper bounds, stable tie order and prefix consistency', async () => {
  const { services } = fixture()
  const short = await services.findIcons({ query: 'power', count: 1 })
  const longer = await services.findIcons({ query: 'power', count: 30 })
  assert.deepEqual(longer.items.map((item) => item.id), ['power-first', 'power-second', 'battery'])
  assert.deepEqual(short.items, longer.items.slice(0, 1))
  assert.equal(short.total, 3)
  assert.deepEqual(longer, await services.findIcons({ query: 'power', count: 30 }))
  assert.equal((await services.findIcons({ query: 'power' })).limit, 12)
  assert.equal((await services.findPhotos({ query: 'coffee' })).limit, 3)
  assert.equal((await services.pickStyle({ subject: 'minimal' })).limit, 1)
  const capped = fixture({ ...actual, 'icons-builtin.json': {} }).services
  assert.ok((await capped.findIcons({ query: 'power', count: 30 })).count <= 30)
  const many = snapshot()
  many['icons-index.json'].icons = Array.from({ length: 35 }, (_, index) => ({ id: `power-${index}`, name: `power ${index}`, tags: ['power'] }))
  const thirty = await fixture(many).services.findIcons({ query: 'power', count: 30 })
  assert.equal(thirty.total, 35)
  assert.equal(thirty.count, 30)
  assert.equal((await capped.findPhotos({ query: 'hotel', count: 8 })).count, 8)
  assert.equal((await capped.pickStyle({ subject: 'not-in-index', count: 3 })).count, 3)
})

test('license filtering preserves unknown labels and does not inherit the project license for undeclared assets', async () => {
  const data = snapshot()
  data['icons-index.json'].icons[0].license = 'NOT_DECLARED'
  data['icons-index.json'].icons[1].license = '未注明'
  data['icons-index.json'].icons[2].license = 'CC0-1.0'
  const { services } = fixture(data)
  for (const license of ['unknown', '未注明', 'NOT_DECLARED', 'NOT_DECLARED_IN_UPSTREAM_INDEX']) {
    const result = await services.findIcons({ query: 'power', license })
    assert.deepEqual(result.items.map((item) => item.license), ['NOT_DECLARED', '未注明'])
    assert.ok(result.items.every((item) => item.licenseStatus === 'unknown'))
  }
  const cc0 = await services.findIcons({ query: 'power', license: 'cc0-1.0' })
  assert.deepEqual(cc0.items.map((item) => item.id), ['battery'])
  assert.equal(cc0.items[0].licenseSource, 'entry')
  const unspecified = await services.findPhotos({ query: 'coffee', license: 'unknown' })
  assert.equal(unspecified.count, 3)
  assert.ok(unspecified.items.every((item) => item.license === 'NOT_DECLARED_IN_UPSTREAM_INDEX' && item.licenseStatus === 'unknown'))
  assert.match(unspecified.items[0].licenseNote, /Verify/)
  assert.equal((await services.findPhotos({ query: 'coffee', license: 'MIT' })).total, 0)
  const noCollectionLicense = fixture({ ...data, 'manifest.json': { upstream: { license: 'MIT' } } }).services
  const photos = await noCollectionLicense.findPhotos({ query: 'coffee' })
  assert.ok(photos.items.every((item) => item.license === 'NOT_DECLARED' && item.licenseStatus === 'unknown'))
})

test('an explicit blank or null license stays unknown instead of falling back to a declared collection license', async () => {
  const data = snapshot()
  data['icons-index.json'].icons[0].license = ''
  data['icons-index.json'].icons[1].license = null
  const result = await fixture(data).services.findIcons({ query: 'power', license: 'unknown' })
  assert.equal(result.count, 2)
  assert.ok(result.items.every((item) => item.license === 'NOT_DECLARED' && item.licenseStatus === 'unknown'))
})

test('no matches and supported-but-unbundled kinds return structured no-resources results', async () => {
  const { services, calls } = fixture()
  const miss = await services.findIcons({ query: 'nothing-like-this' })
  assert.equal(miss.status, 'no-resources')
  assert.equal(miss.total, 0)
  assert.equal(miss.count, 0)
  for (const kind of ['object', 'texture', 'art']) {
    const before = calls.length
    const result = await services.findPhotos({ query: 'vase', kind })
    assert.equal(result.status, 'no-resources')
    assert.equal(result.total, null)
    assert.equal(result.issues[0].code, 'kind-not-bundled')
    assert.equal(calls.length, before)
  }
})

test('missing indexes, invalid index shapes and empty arrays distinguish unavailable data from known zero matches', async () => {
  for (const [method, args, file] of [
    ['findIcons', { query: 'power' }, 'icons-index.json'],
    ['findPhotos', { query: 'coffee' }, 'photos-index.json'],
    ['pickStyle', { subject: 'minimal' }, 'styles.json'],
  ]) {
    for (const value of [null, undefined, [], { unexpected: [] }]) {
      const result = await fixture(snapshot({ [file]: value })).services[method](args)
      noEnvelope(result)
      assert.equal(result.status, 'no-resources')
      assert.equal(result.total, null)
      assert.deepEqual(result.items, [])
      assert.ok(result.issues.some((issue) => issue.file === file))
    }
  }
  const empty = await fixture(snapshot({ 'icons-index.json': { icons: [] } })).services.findIcons({ query: 'power' })
  assert.equal(empty.status, 'no-resources')
  assert.equal(empty.total, 0)
  const missingEmbedded = await fixture(snapshot({ 'styles.json': { styles: [] } })).services.pickStyle({ subject: 'control', kind: 'embedded' })
  assert.equal(missingEmbedded.total, null)
})

test('missing manifest and inline index degrade honestly without hiding metadata or fabricating licenses or SVGs', async () => {
  const { services } = fixture(snapshot({ 'manifest.json': null, 'icons-builtin.json': null }))
  const result = await services.findIcons({ query: 'power' })
  assert.equal(result.status, 'ok')
  assert.ok(result.items.every((item) => item.licenseStatus === 'unknown'))
  assert.ok(result.items.every((item) => item.resource.status === 'metadata-only' && item.resource.path === null && item.resource.content === null))
  assert.deepEqual(result.issues.map((issue) => issue.file).sort(), ['icons-builtin.json', 'manifest.json'])
  assert.deepEqual(result.items[0].source, { name: 'tabler', url: null, path: null, package: 'icons-package', version: '1', author: null })
})

test('invalid arguments and unknown options are rejected before any adapter reads', async () => {
  const { services, calls } = fixture()
  for (const raw of [null, [], 'power', 4, {}, { query: '' }, { query: '  ' }, { query: 5 }, { query: 'x'.repeat(1001) },
    { query: 'power\0' }, { query: 'power', set: 'unknown' }, { query: 'power', weight: 'thin' }, { query: 'power', network: true },
    { query: 'power', count: 0 }, { query: 'power', count: 31 }, { query: 'power', count: NaN }, { query: 'power', count: Infinity },
    { query: 'power', count: '2' }, { query: 'power', count: 1.5 }, { query: 'power', license: [] }, { query: 'power', license: '' },
    Object.assign(Object.create({ query: 'power' }), {}), { query: 'power', [Symbol('unknown')]: 1 }]) {
    assert.equal((await services.findIcons(raw)).status, 'invalid-input', `must reject ${String(raw)}`)
  }
  for (const args of [{ query: 'coffee', kind: 'vector' }, { query: 'coffee', ratio: '16:9' }, { query: 'coffee', count: 9 },
    { query: 'coffee', count: 1.5 }, { query: 'coffee', dir: 1 }, { query: 'coffee', dir: '' }, { query: 'coffee', dir: 'x'.repeat(4097) }]) {
    assert.equal((await services.findPhotos(args)).status, 'invalid-input')
  }
  for (const args of [{ subject: '' }, { query: 'minimal' }, { subject: 'minimal', kind: 'unknown' }, { subject: 'minimal', ratio: 'square' },
    { subject: 'minimal', count: 4 }, { subject: 'minimal', count: 1.2 }]) {
    assert.equal((await services.pickStyle(args)).status, 'invalid-input')
  }
  assert.deepEqual(calls, [])
})

test('adapter errors return redacted structured results; missing-file errors stay no-resources', async () => {
  for (const readJson of [
    () => { throw new Error('private token and local path') },
    async () => { throw new Error('private token and local path') },
  ]) {
    const services = createOfflineDesignAssetServices({ readJson })
    for (const [method, args] of [['findIcons', { query: 'power' }], ['findPhotos', { query: 'coffee' }], ['pickStyle', { subject: 'minimal' }]]) {
      const result = await services[method](args)
      noEnvelope(result)
      assert.equal(result.status, 'unavailable')
      assert.equal(result.total, null)
      assert.ok(result.issues.every((issue) => issue.code === 'adapter-error'))
      assert.doesNotMatch(JSON.stringify(result), /private token|local path/)
    }
  }
  const missing = createOfflineDesignAssetServices({ readJson() { throw Object.assign(new Error('missing'), { code: 'ENOENT' }) } })
  assert.equal((await missing.findIcons({ query: 'power' })).status, 'no-resources')
  assert.equal((await createOfflineDesignAssetServices().findIcons({ query: 'power' })).issues[0].code, 'adapter-unavailable')
})

test('inline adapter errors preserve metadata-only hits and invalid SVG records are not returned as usable icons', async () => {
  const data = snapshot()
  const failing = fixture(data, { readJson(path) { if (path.endsWith('icons-builtin.json')) throw new Error('private'); return data[path.split('/').at(-1)] } }).services
  const first = await failing.findIcons({ query: 'power', count: 1 })
  assert.equal(first.status, 'ok')
  assert.equal(first.items[0].resource.status, 'metadata-only')
  assert.equal(first.issues[0].code, 'adapter-error')
  for (const content of [null, {}, '', '<div>not SVG</div>']) {
    const result = await fixture(snapshot({ 'icons-builtin.json': { 'power-first': content } })).services.findIcons({ query: 'power', count: 1 })
    assert.equal(result.items[0].resource.content, null)
    assert.equal(result.issues[0].code, 'inline-asset-missing')
  }
})

test('sparse and malformed metadata retain unknown dimensions, ignore invalid IDs and do not resolve unsafe paths', async () => {
  const data = snapshot()
  data['photos-index.json'].photos = [
    null, { alt: 'coffee' }, { id: '../../escape', alt: 'coffee' },
    { id: 'coffee', alt: 'coffee', file: '../not-bundled.jpg', w: 1200 },
    { id: 'coffee', alt: 'coffee duplicate', w: 0, h: 0 },
    { id: 'coffee-negative', alt: 'coffee', file: 'https://remote.invalid/a.jpg', w: -1, h: 3 },
    { id: 'coffee-nan', alt: 'coffee', file: 'photos/%2e%2e/private.jpg', w: NaN, h: 0 },
  ]
  const services = fixture(data).services
  const result = await services.findPhotos({ query: 'coffee', count: 8 })
  assert.equal(result.count, 3)
  assert.ok(result.items.every((item) => item.ratio === null && item.height !== 0 && item.resource.relativePath === null))
  assert.equal(result.items[0].width, 1200)
  assert.equal(result.items[0].height, null)
  assert.equal(result.items[1].width, null)
  assert.equal(result.items[2].width, null)
  assert.equal(result.issues[0].code, 'invalid-records')
  assert.equal((await services.findPhotos({ query: 'coffee', ratio: 'landscape' })).count, 0)
})

test('only the five fixed local files are passed to adapters, regardless of workspace scope, dir or manifest paths', async () => {
  const data = snapshot()
  data['manifest.json'].collections.icon.index = 'https://remote.invalid/index.json'
  const { services, calls } = fixture(data)
  const scope = new Proxy({}, { get() { throw new Error('workspace scope must not be inspected') } })
  await services.findIcons({ query: 'power' }, scope)
  await services.findPhotos({ query: 'coffee', dir: '/workspace/private' }, scope)
  await services.pickStyle({ subject: 'minimal' }, scope)
  assert.deepEqual([...new Set(calls.map((path) => path.slice('/plugin/assets/data/'.length)))].sort(), [...FILES].sort())
  const source = await readFile(new URL('./offline-design-assets.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /\bfetch\s*\(|\bhttps?\.(?:get|request)\s*\(|hostCall|node:fs|process\.cwd/)
})

test('dataRoot is injectable, defaults to packaged dist assets and rejects network roots before reading', async () => {
  const calls = []
  await createOfflineDesignAssetServices({ readJson(path) { calls.push(path); return null } }).findIcons({ query: 'power' })
  assert.deepEqual(calls.sort(), ['dist/assets/data/icons-index.json', 'dist/assets/data/manifest.json'])
  for (const dataRoot of ['https://remote.invalid/data', 'file:///tmp/data', '//server/data', '\\\\server\\data', '', '/tmp/\0data']) {
    const result = await createOfflineDesignAssetServices({ dataRoot, readJson() { assert.fail('invalid root must not be read') } }).findIcons({ query: 'power' })
    assert.equal(result.status, 'unavailable')
    assert.equal(result.issues[0].code, 'invalid-data-root')
  }
})
