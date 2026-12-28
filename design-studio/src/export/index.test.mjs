import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ExportError,
  createExportTask,
  createHtmlDemo,
  detectExportCapabilities,
  detectExportCapabilitiesAsync,
  executeExportTask,
  inlineHtml,
  resolveInlineUrl,
  validateExportTask,
  validateHtmlDemo,
  validateZipEntries,
  validateZipPath,
} from './index.mjs'

const demoFixture = () => createHtmlDemo({
  title: '多屏演示',
  entryScreenId: 'home',
  data: { user: { name: 'A' } },
  screens: [
    { id: 'home', title: '首页', html: '<img src="images/logo.png">', width: 390, height: 844, links: [{ to: 'detail' }] },
    { id: 'detail', title: '详情', html: '<h1>Detail</h1>', width: 390, height: 844 },
  ],
})

test('HTML/CSS/local image inline strategy resolves safe paths and preserves external URLs', async () => {
  const files = new Map([
    ['styles/main.css', '@import "theme.css"; .hero { background-image: url(../images/logo.png) }'],
    ['styles/theme.css', ':root { --x: 1 }'],
    ['images/logo.png', new Uint8Array([1, 2, 3])],
  ])
  const result = await inlineHtml('<link rel="stylesheet" href="styles/main.css"><img src="images/logo.png"><img src="https://cdn.example/x.png">', {
    basePath: 'index.html',
    readAsset: (path) => files.get(path),
  })
  assert.match(result.html, /<style data-export-source="styles\/main\.css">/)
  assert.match(result.html, /data:image\/png;base64,AQID/)
  assert.match(result.html, /https:\/\/cdn\.example\/x\.png/)
  assert.deepEqual(result.diagnostics.missing, [])
  assert.throws(() => resolveInlineUrl('javascript:alert(1)'), (error) => error.code === 'unsafe-url')
  assert.throws(() => resolveInlineUrl('../secret', { basePath: 'index.html' }), (error) => error.code === 'unsafe-url')
})

test('inline strategy reports missing assets and rejects limits explicitly', async () => {
  const result = await inlineHtml('<img src="missing.png">', { readAsset: () => null })
  assert.deepEqual(result.diagnostics.missing, ['missing.png'])
  const inert = await inlineHtml('<script>const x = "<img src=\'bad.png\'>";</script><!-- <img src="bad.png"> --><img src="ok.png">', {
    readAsset: (path) => path === 'ok.png' ? new Uint8Array([1]) : null,
  })
  assert.ok(inert.html.includes(`<script>const x = "<img src='bad.png'>";</script>`))
  assert.ok(inert.html.includes('<!-- <img src="bad.png"> -->'))
  assert.deepEqual(inert.diagnostics.missing, [])
  await assert.rejects(
    inlineHtml('<img src="a.png">', { readAsset: () => new Uint8Array([1, 2, 3]), limits: { maxInlineBytes: 1 } }),
    (error) => error instanceof ExportError && error.code === 'too-large' && error.details.limit === 1,
  )
})

test('multi-screen HTML demo model validates structure, references, and limits', () => {
  const demo = demoFixture()
  assert.equal(validateHtmlDemo(demo).valid, true)
  assert.equal(demo.screens.length, 2)
  assert.equal(Object.isFrozen(demo), true)
  const invalid = validateHtmlDemo({ screens: [{ id: 'home', html: '<p>x</p>', links: [{ to: 'missing' }] }] })
  assert.equal(invalid.valid, false)
  assert.ok(invalid.errors.some((error) => error.code === 'unknown-screen'))
  const limited = validateHtmlDemo({ screens: [{ id: 'home', html: 'x'.repeat(20) }] }, { limits: { maxScreenHtmlBytes: 4 } })
  assert.ok(limited.errors.some((error) => error.code === 'too-large'))
})

test('export task validation normalizes formats and rejects unsafe output paths', () => {
  const demo = demoFixture()
  const checked = validateExportTask({ format: 'zip', screenIds: ['home'], outputPath: 'exports/demo.zip', demo })
  assert.equal(checked.valid, true)
  assert.equal(checked.value.format, 'zip')
  assert.equal(createExportTask({ format: 'html', demo }).schemaVersion, 1)
  const invalid = validateExportTask({ format: 'pdf', outputPath: '../outside.pdf' })
  assert.equal(invalid.valid, false)
  assert.ok(invalid.errors.some((error) => error.code === 'unsafe-path'))
  assert.equal(validateExportTask({ format: 'pptx' }).errors.some((error) => error.code === 'unsupported-format'), true)
})

test('capability probing never reports unconfigured PDF/PPT/PNG as available', async () => {
  const demo = demoFixture()
  const defaults = detectExportCapabilities()
  assert.equal(defaults.html.available, true)
  assert.equal(defaults.pdf.available, false)
  assert.equal(defaults.pptx.available, false)
  assert.equal(defaults.pptx.reason, 'mobile-unsupported')
  assert.equal(defaults.png.available, false)
  const probed = await detectExportCapabilitiesAsync({
    pdf: async () => true,
    pptx: async () => ({ available: true, source: 'injected-test' }),
    png: async () => false,
  })
  assert.equal(probed.pdf.available, true)
  assert.equal(probed.pptx.available, false)
  assert.equal(probed.pptx.reason, 'mobile-unsupported')
  assert.equal(probed.png.available, false)
  assert.equal(detectExportCapabilities({ pptx: () => true }).pptx.available, false)
  await assert.rejects(
    executeExportTask({ format: 'pdf', demo }, {
      capabilities: { pdf: { available: true, source: 'unverified-host' } },
      renderer: { renderScreen() { return 'x' } },
      writer: { write() { return 'x' } },
    }),
    (error) => error.code === 'capability-unavailable' && error.details.reason === 'unverified',
  )
})

test('Renderer/Writer injection executes selected screens and rejects unavailable capability', async () => {
  const demo = demoFixture()
  const rendered = []
  const output = await executeExportTask({ format: 'html', screenIds: ['detail'], demo }, {
    capabilities: { html: true },
    renderer: { renderScreen(screen) { rendered.push(screen.id); return `<article>${screen.id}</article>` } },
    writer: { write(payload) { return { count: payload.screens.length, id: payload.screens[0].screen.id } } },
  })
  assert.deepEqual(rendered, ['detail'])
  assert.deepEqual(output.artifact, { count: 1, id: 'detail' })
  await assert.rejects(
    executeExportTask({ format: 'pdf', demo }, {
      capabilities: { pdf: { available: false, reason: 'host-not-injected' } },
      renderer: { renderScreen() { return 'x' } },
      writer: { write() { return 'x' } },
    }),
    (error) => error.code === 'capability-unavailable',
  )
})

test('ZIP paths and entry sets reject traversal, absolute paths, duplicates, and over-limit bytes', () => {
  assert.equal(validateZipPath('ppt/slides/slide1.xml').valid, true)
  assert.equal(validateZipPath('_rels/.rels').valid, true)
  assert.equal(validateZipPath('screens/home.html?mode=1').valid, true)
  for (const path of ['../secret', '/absolute', 'C:/secret', 'a\\b', 'a/./b', 'a//b', '.git/config', 'private.pem']) {
    assert.equal(validateZipPath(path).valid, false, path)
  }
  assert.equal(validateZipEntries([{ path: 'a.txt', data: 'a' }, { path: 'A.txt', data: 'b' }]).valid, false)
  const limited = validateZipEntries([{ path: 'a.txt', data: '12345' }], { maxZipEntryBytes: 4 })
  assert.ok(limited.errors.some((error) => error.code === 'too-large'))
})
