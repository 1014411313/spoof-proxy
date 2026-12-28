import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createAssetCatalog, loadAssetPreviews, resolveResourcePath } from './index.mjs'

const dataUrl = (name) => new URL(`./data/${name}`, import.meta.url)
const loadData = async (name) => JSON.parse(await readFile(dataUrl(name), 'utf8'))
const fixture = async () => ({
  manifest: await loadData('manifest.json'),
  'icons-index.json': await loadData('icons-index.json'),
  'icons-builtin.json': await loadData('icons-builtin.json'),
  'fonts-index.json': await loadData('fonts-index.json'),
  'photos-index.json': await loadData('photos-index.json'),
  'materials-index.json': await loadData('materials-index.json'),
  'styles.json': await loadData('styles.json'),
  'motion.json': await loadData('motion.json'),
  'frames.json': await loadData('frames.json'),
})

test('loads the offline catalog and normalizes provenance and licenses', async () => {
  const catalog = createAssetCatalog({ data: await fixture() })
  const items = await catalog.load()
  assert.equal(items.length, 1984)
  assert.equal(items.filter((item) => item.type === 'style').length, 20)
  assert.equal(items.filter((item) => item.type === 'embedded-style').length, 5)
  assert.equal(items.filter((item) => item.type === 'frame').length, 4)
  assert.equal((await catalog.filter({ types: 'icons', builtinOnly: true })).length, 110)
  assert.equal((await catalog.find('material', 'object-peacock-vase')).license, 'CC0-1.0')
  assert.equal((await catalog.find('font', 'noto-sans-sc')).license, 'OFL-1.1')
  assert.equal((await catalog.find('photo', 'drink-01')).license, 'CC0-1.0')
  assert.equal((await catalog.find('material', 'object-peacock-vase')).source.url, 'https://clevelandart.org/art/1960.186')
})

test('bundled examples, museum images and icons have the stated licenses and offline thumbnails', async () => {
  const catalog = createAssetCatalog({ data: await fixture() })
  const previewFor = await loadAssetPreviews(loadData, true)
  for (const [type, count, license] of [['photo', 64, 'CC0-1.0'], ['material', 199, 'CC0-1.0'], ['icon', 1506, 'MIT']]) {
    const entries = await catalog.load({ types: type })
    assert.equal(entries.length, count)
    for (const entry of entries) {
      assert.equal(entry.license, license, entry.id)
      assert.match(previewFor(entry), type === 'icon' ? /^data:image\/svg\+xml;base64,.+/ : /^data:image\/webp;base64,.+/, entry.id)
    }
  }
})

test('searches Chinese and English keywords and filters by type', async () => {
  const catalog = createAssetCatalog({ data: await fixture() })
  const chinese = await catalog.search('咖啡', { type: 'photo' })
  const english = await catalog.search('modern hotel room', { types: ['photos'] })
  assert.ok(chinese.length > 0)
  assert.ok(chinese.every((item) => item.type === 'photo'))
  assert.ok(english.some((item) => item.id === 'hotel-03'))
  assert.equal((await catalog.search('modern hotel room', { type: 'font' })).length, 0)
  assert.ok((await catalog.search('电源', { type: 'icon' })).some((item) => item.id === 'tabler-power-outline'))
})

test('keeps builtin SVG offline and resolves large assets only from mapped roots', async () => {
  const data = await fixture()
  const catalog = createAssetCatalog({
    data,
    roots: {
      'dsh-design-icons': '/bundled/icons',
      'dsh-design-fonts': '/bundled/fonts',
      'dsh-design-photos': '/bundled/photos',
      'dsh-design-materials-object': '/bundled/materials',
    },
  })
  const inline = await catalog.readInlineAsset('icon', 'tabler-power-outline')
  assert.equal(inline.type, 'image/svg+xml')
  assert.match(inline.content, /^<svg /)
  assert.equal(await catalog.readInlineAsset('icon', 'phosphor-power-regular'), null)
  assert.deepEqual(await catalog.resolveAssetPath('icon', 'phosphor-power-regular'), {
    status: 'resolved',
    package: 'dsh-design-icons',
    relativePath: 'icons/phosphor-power-regular.svg',
    path: '/bundled/icons/icons/phosphor-power-regular.svg',
  })
  assert.equal((await catalog.resolveAssetPath('font', 'noto-sans-sc')).path, '/bundled/fonts/fonts/noto-sans-sc.woff2')
  assert.equal((await catalog.resolveAssetPath('photo', 'drink-01')).path, '/bundled/photos/photos/drink-01.jpg')
  assert.equal((await catalog.resolveAssetPath('motion', 'like-jelly')).status, 'unmapped')
  assert.equal((await catalog.resolveAssetPath('material', 'object-peacock-vase')).path, '/bundled/materials/object/object-peacock-vase.webp')
})

test('rejects traversal paths and resolves URL package roots', () => {
  assert.equal(resolveResourcePath({ package: 'p', relativePath: '../secret' }, { p: '/root' }).status, 'invalid')
  assert.equal(resolveResourcePath({ package: 'p', relativePath: '%2e%2e/secret' }, { p: '/root' }).status, 'invalid')
  assert.equal(resolveResourcePath({ package: 'p', relativePath: 'icons/a.svg' }, { p: 'file:///bundle/p' }).path, 'file:///bundle/p/icons/a.svg')
  assert.equal(resolveResourcePath({ package: 'p', relativePath: 'icons/a.svg' }, { p: 'javascript:alert(1)' }).status, 'invalid')
})

test('uses the JSON adapter to load snapshots without network access', async () => {
  const calls = []
  const catalog = createAssetCatalog({
    baseUrl: new URL('./data/', import.meta.url),
    loadJson: async (url) => {
      calls.push(url)
      return JSON.parse(await readFile(fileURLToPath(url), 'utf8'))
    },
  })
  const icons = await catalog.load({ types: ['icon'] })
  assert.equal(icons.length, 1506)
  assert.equal(calls.length, 2)
  assert.ok(calls.every((url) => url.startsWith('file:')))
})
