import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  LIMITS,
  auditManifest,
  auditProbeBoundary,
  auditSandboxProtocol,
  collectPageAssetReferences,
  normalizePackagePath,
  runPhaseOneChecks,
  smokeCoreImports,
} from '../scripts/phase1-check.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const STUDIO_PAGE = path.join(ROOT, 'src', 'pages', 'studio.html')
const validManifest = (overrides = {}) => ({
  manifestVersion: 1,
  id: 'community.design-studio',
  name: { default: 'Design Studio', 'zh-CN': '设计工作台' },
  version: '1.0.0',
  publisher: 'community',
  repository: 'https://github.com/community/design-studio',
  description: { default: 'Workspace design studio.', 'zh-CN': '工作区设计工作台。' },
  license: 'MIT',
  engines: { pluginApi: '^1.0.0' },
  contributes: {
    workspaceTools: [{ id: 'studio', title: { default: 'Studio' }, pageFile: 'pages/studio.html' }],
  },
  ...overrides,
})

function tempProject(t, manifest, files = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'design-studio-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writeFileSync(path.join(root, 'plugin.json'), JSON.stringify(manifest, null, 2))
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(root, relative)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

test('manifest input and declared entry/page paths are validated (valid fixture passes, malformed structure and missing entry fail)', async (t) => {
  const page = '<!doctype html><meta charset="utf-8"><title>test</title>'
  const validRoot = tempProject(t, validManifest({
    runtime: { type: 'javascript', entry: 'dist/main.mjs' },
    contributes: {
      workspaceTools: [{ id: 'studio', title: { default: 'Studio' }, pageFile: 'pages/studio.html' }],
    },
  }), { 'dist/main.mjs': 'export const ok = true', 'pages/studio.html': page })
  const valid = auditManifest(validRoot)
  assert.deepEqual(valid.errors, [])
  assert.deepEqual(valid.references.map(({ field, value }) => [field, value]), [
    ['runtime.entry', 'dist/main.mjs'],
    ['contributes.workspaceTools[0].pageFile', 'pages/studio.html'],
  ])

  const missingRuntimeEntry = tempProject(t, validManifest({
    runtime: { type: 'javascript', entry: 'dist/missing.js' },
    contributes: { workspaceTools: [{ id: 'studio', title: 'Studio', pageFile: 'pages/studio.html' }] },
  }), { 'pages/studio.html': page })
  assert.ok(auditManifest(missingRuntimeEntry).errors.some(({ field, code }) => field === 'runtime.entry' && code === 'missing-file'))

  const malformed = tempProject(t, validManifest({ manifestVersion: 2, publisher: 'other', unsupported: true }), {})
  const errors = auditManifest(malformed).errors
  assert.ok(errors.some(({ field, code }) => field === 'manifestVersion' && code === 'must-equal-1'))
  assert.ok(errors.some(({ field, code }) => field === 'publisher' && code === 'publisher-must-match-id-prefix'))
  assert.ok(errors.some(({ field, code }) => field === 'unsupported' && code === 'unsupported-top-level-field'))

  const absent = path.join(os.tmpdir(), `design-studio-no-manifest-${process.pid}-${Date.now()}`)
  mkdirSync(absent)
  t.after(() => rmSync(absent, { recursive: true, force: true }))
  assert.deepEqual(auditManifest(absent).errors, [{ field: 'plugin.json', code: 'missing-manifest' }])
})

test('manifest page references, assets, byte limits and unsafe path variants are checked', async (t) => {
  const page = '<!doctype html><link rel="stylesheet" href="assets/studio.css"><script src="assets/studio.js"></script>'
  const root = tempProject(t, validManifest(), {
    'pages/studio.html': page,
    'pages/assets/studio.css': '.studio { background: url("../images/mark.png") }',
    'pages/assets/studio.js': 'globalThis.studio = true',
    'pages/images/mark.png': 'fake-png-payload',
  })
  assert.deepEqual(auditManifest(root).errors, [])

  const missingAsset = tempProject(t, validManifest(), {
    'pages/studio.html': '<link rel="stylesheet" href="./assets/missing.css">',
  })
  assert.ok(auditManifest(missingAsset).errors.some(({ field, code }) => field.includes('link[href]') && code === 'missing-file'))

  const oversized = tempProject(t, validManifest(), { 'pages/studio.html': 'x'.repeat(LIMITS.pageBytes + 1) })
  assert.ok(auditManifest(oversized).errors.some(({ field, code }) => field.endsWith('pageFile') && code === 'declared-file-size-limit'))

  assert.deepEqual(normalizePackagePath('pages/studio.html'), { ok: true, relative: 'pages/studio.html' })
  for (const unsafe of ['', './pages/studio.html', '../outside.html', 'pages/../outside.html', 'pages//studio.html', 'pages/./studio.html', '/tmp/studio.html', 'C:\\studio.html', 'pages\\studio.html']) {
    assert.equal(normalizePackagePath(unsafe).ok, false, `expected unsafe path to be rejected: ${unsafe}`)
  }
})

test('page asset reference discovery covers local scripts, styles, CSS URLs, external and packaged resources', () => {
  const refs = collectPageAssetReferences(`
    <link rel="stylesheet" href="./theme.css">
    <script src="./app.mjs"></script>
    <img src="./assets/cover.png" srcset="./assets/cover-2x.png 2x">
    <style>.hero { background: url('./assets/hero.webp') }</style>
    <a href="https://example.invalid/docs">external navigation</a>
  `, 'pages/index.html')
  assert.deepEqual(refs.map(({ value }) => value), [
    './theme.css',
    './app.mjs',
    './assets/cover.png',
    './assets/cover-2x.png',
    './assets/hero.webp',
  ])
})

test('the sandbox iframe protocol requires exact parent/frame source and origin checks, a typed envelope, and no same-origin sandbox token', () => {
  const html = readFileSync(STUDIO_PAGE, 'utf8')
  assert.deepEqual(auditSandboxProtocol(html), [])

  const missingOpaqueOrigin = html.replace("event.origin !== 'null'", "event.origin !== parentOrigin")
  assert.ok(auditSandboxProtocol(missingOpaqueOrigin).some(({ field }) => field === 'protocol.opaque-frame-origin'))

  const weakenedSandbox = html.replace('sandbox="allow-scripts"', 'sandbox="allow-scripts allow-same-origin"')
  assert.ok(auditSandboxProtocol(weakenedSandbox).some(({ field, code }) => field === 'preview-frame.sandbox' && code === 'same-origin-not-isolated'))

  const weakenedSource = html.replace('event.source !== frame.contentWindow', 'false')
  assert.ok(auditSandboxProtocol(weakenedSource).some(({ field }) => field === 'protocol.source-frame'))

  const wildcardTarget = html.replace('window.parent.postMessage(message, parentOrigin)', 'window.parent.postMessage(message, \'*\')')
  assert.ok(auditSandboxProtocol(wildcardTarget).some(({ field }) => field === 'protocol.parent-target-origin'))
})

test('core JavaScript modules import and expose their expected entry points without Android or user-home writes', async () => {
  assert.deepEqual(await smokeCoreImports(ROOT), [])
})

test('vendor probe boundary detects byte-level rewrites and extra files, while not requiring a copied probe', async (t) => {
  const missingRoot = mkdtempSync(path.join(os.tmpdir(), 'design-studio-no-probe-'))
  t.after(() => rmSync(missingRoot, { recursive: true, force: true }))
  assert.deepEqual(auditProbeBoundary(missingRoot), { present: false, errors: [] })

  const cleanRoot = mkdtempSync(path.join(os.tmpdir(), 'design-studio-probe-'))
  t.after(() => rmSync(cleanRoot, { recursive: true, force: true }))
  const probe = path.join(cleanRoot, 'vendor', 'local-preview-probe')
  mkdirSync(path.join(probe, 'pages'), { recursive: true })
  const protectedPaths = ['plugin.json', 'pages/probe.html', 'pages/sample.html']
  for (const relative of protectedPaths) {
    const target = path.join(probe, relative)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, `fixture:${relative}`)
  }
  const protectedFileErrors = auditProbeBoundary(cleanRoot).errors
  assert.equal(protectedFileErrors.filter(({ code }) => code === 'probe-content-changed').length, protectedPaths.length)

  writeFileSync(path.join(probe, 'pages', 'probe.html'), `${readFileSync(path.join(probe, 'pages', 'probe.html'), 'utf8')}\n`)
  writeFileSync(path.join(probe, 'pages', 'extra.html'), '<p>unexpected change</p>')
  const changed = auditProbeBoundary(cleanRoot).errors
  assert.ok(changed.some(({ field, code }) => field.endsWith('pages/probe.html') && code === 'probe-content-changed'))
  assert.ok(changed.some(({ field, code }) => field.endsWith('pages/extra.html') && code === 'unexpected-probe-file'))
})

test('Phase 1 gate returns independent result groups for the live workspace', async () => {
  const checks = await runPhaseOneChecks(ROOT)
  assert.deepEqual(checks.protocol, [])
  assert.deepEqual(checks.imports, [])
  assert.deepEqual(checks.probe, [])
  assert.ok(Array.isArray(checks.manifest))
})
