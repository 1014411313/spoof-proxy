import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CODE_TARGET_IDS,
  detectFramework,
  getCodeTarget,
  isCodeTarget,
} from './targets.mjs'
import {
  HANDOFF_SCHEMA_VERSION,
  createHandoffDocument,
  renderHandoffMarkdown,
  validateHandoffDocument,
} from './document.mjs'
import {
  createScreenComparisonReport,
  createScreenshotComparison,
  validateScreenshotRecord,
} from './comparison.mjs'
import {
  createTargetStrategy,
  createTargetStrategyRegistry,
  defaultTargetStrategyRegistry,
} from './strategy.mjs'

const validDocument = () => ({
  schemaVersion: HANDOFF_SCHEMA_VERSION,
  title: 'Design handoff',
  createdAt: '2026-12-24T12:00:00.000Z',
  project: { target: 'react', name: 'sample', destination: 'apps/sample' },
  design: { kind: 'web', size: { width: 1280, height: 800 }, stylesheets: ['tokens.css'] },
  screens: [{
    id: 'home',
    title: 'Home',
    source: { path: 'screens/home.html' },
    screenshots: [{ path: 'shots/home-1.png', role: 'reference', size: { width: 1280, height: 800 } }],
    output: { route: '/', files: ['src/pages/home.tsx'] },
    links: [],
  }],
  designSystem: { tokens: { '--color-primary': '#2358db' }, stylesheets: ['tokens.css'] },
  components: [{ name: 'Header', description: 'Shared navigation' }],
  interactions: [{ name: 'Open menu', description: 'Toggle navigation' }],
  acceptance: ['Match the reference viewport dimensions'],
})

const shot = (role, overrides = {}) => ({
  screenId: 'home',
  role,
  path: `shots/${role}.png`,
  size: { width: 100, height: 50 },
  scope: 'viewport',
  state: 'default',
  scroll: 'top',
  dark: false,
  ...overrides,
})

test('target catalog exposes only the requested code targets', () => {
  assert.deepEqual(CODE_TARGET_IDS, ['react', 'vue', 'next', 'html', 'flutter', 'uniapp', 'weapp', 'lvgl', 'qml'])
  for (const id of CODE_TARGET_IDS) assert.equal(isCodeTarget(id), true)
  assert.equal(isCodeTarget('taro'), false)
  assert.equal(getCodeTarget('flutter').language, 'Dart')
})

test('framework detection recognizes target evidence and reports ambiguity', () => {
  assert.equal(detectFramework({ packageJson: { dependencies: { react: '^19.0.0' } } }).framework, 'react')
  assert.equal(detectFramework({ packageJson: { dependencies: { next: '^15.0.0', react: '^19.0.0' } } }).framework, 'next')
  assert.equal(detectFramework({ packageJson: { dependencies: { '@dcloudio/uni-app': '^3.0.0', vue: '^3.0.0' } } }).framework, 'uniapp')
  assert.equal(detectFramework({ pubspecYaml: 'dependencies:\n  flutter:\n    sdk: flutter\n' }).framework, 'flutter')
  assert.equal(detectFramework({ files: ['project.config.json', 'miniprogram/app.json'] }).framework, 'weapp')
  assert.equal(detectFramework({ files: ['app.json'] }).framework, null)
  assert.equal(detectFramework({ files: ['manifest.json', 'pages.json'] }).framework, 'uniapp')
  assert.equal(detectFramework({ files: ['lvgl/src/lvgl.h'] }).framework, 'lvgl')
  assert.equal(detectFramework({ files: ['CMakeLists.txt'], fileContents: { 'CMakeLists.txt': 'find_package(Qt6 REQUIRED COMPONENTS Quick)' } }).framework, 'qml')
  assert.equal(detectFramework({ files: ['index.html'] }).framework, 'html')
  const ambiguous = detectFramework({ packageJson: { dependencies: { vue: '^3.0.0', react: '^19.0.0' } } })
  assert.equal(ambiguous.framework, null)
  assert.equal(ambiguous.confidence, 'ambiguous')
})

test('malformed project inputs are unknown instead of guessed', () => {
  const result = detectFramework({ packageJson: '{broken', files: ['src/main.tsx'] })
  assert.equal(result.framework, null)
  assert.equal(result.confidence, 'none')
  assert.equal(result.reason, 'invalid-package-json')
  assert.deepEqual(result.warnings, ['invalid-package-json'])
  assert.equal(detectFramework(null).reason, 'invalid-input')
})

test('handoff documents validate, render, and reject unsafe paths and broken references', () => {
  const created = createHandoffDocument(validDocument())
  assert.equal(created.errors.length, 0)
  assert.equal(created.document.schemaVersion, HANDOFF_SCHEMA_VERSION)
  const rendered = renderHandoffMarkdown(created.document)
  assert.equal(rendered.errors.length, 0)
  assert.match(rendered.markdown, /# Design handoff/)
  assert.match(rendered.markdown, /shots\/home-1\.png/)
  const invalid = validDocument()
  invalid.screens[0].source.path = '../outside.html'
  invalid.screens[0].links = [{ to: 'missing-screen', label: 'Broken' }]
  const checked = validateHandoffDocument(invalid)
  assert.equal(checked.valid, false)
  assert.ok(checked.errors.some((error) => error.code === 'unsafe-relative-path'))
  assert.ok(checked.errors.some((error) => error.code === 'unknown-screen-reference'))
})

test('screenshot validation checks shape and safe local artifact paths', () => {
  assert.equal(validateScreenshotRecord(shot('design')).valid, true)
  const invalid = validateScreenshotRecord(shot('design', { path: '/tmp/secret.png', size: { width: 0, height: 50 } }))
  assert.equal(invalid.valid, false)
  assert.ok(invalid.errors.some((error) => error.code === 'unsafe-relative-path'))
  assert.ok(invalid.errors.some((error) => error.code === 'invalid-size'))
})

test('comparison reports pending and incompatible evidence without claiming a score', () => {
  const pending = createScreenshotComparison({ design: shot('design'), implementation: shot('implementation') })
  assert.equal(pending.status, 'pending')
  assert.equal(pending.result.mismatchRatio, null)
  const incompatible = createScreenshotComparison({
    design: shot('design'),
    implementation: shot('implementation', { size: { width: 50, height: 50 } }),
    metrics: { engine: 'pixel', totalPixels: 5000, differingPixels: 0 },
  })
  assert.equal(incompatible.status, 'incompatible')
  assert.equal(incompatible.result.mismatchRatio, null)
  const scopeMismatch = createScreenshotComparison({
    design: shot('design'),
    implementation: shot('implementation', { scope: 'whole' }),
  })
  assert.equal(scopeMismatch.status, 'incompatible')
  assert.ok(scopeMismatch.result.mismatches.some((mismatch) => mismatch.field === 'scope'))
})

test('comparison metrics preserve known zero and validate report aggregation', () => {
  const compared = createScreenshotComparison({
    design: shot('design'),
    implementation: shot('implementation'),
    metrics: { engine: 'fixture-pixel-diff', totalPixels: 5000, differingPixels: 0, regions: [] },
  })
  assert.equal(compared.status, 'compared')
  assert.equal(compared.result.mismatchRatio, 0)
  assert.equal(compared.result.differingPixels, 0)
  const report = createScreenComparisonReport([
    { design: shot('design'), implementation: shot('implementation'), metrics: { engine: 'fixture', totalPixels: 5000, differingPixels: 250 } },
    { design: shot('design', { screenId: 'settings' }), implementation: shot('implementation', { screenId: 'settings' }) },
  ])
  assert.equal(report.valid, true)
  assert.equal(report.report.summary.comparedCount, 1)
  assert.equal(report.report.summary.pendingCount, 1)
  assert.equal(report.report.summary.mismatchRatio, 0.05)
  assert.equal(createScreenComparisonReport([
    { design: shot('design'), implementation: shot('implementation') },
    { design: shot('design'), implementation: shot('implementation') },
  ]).valid, false)
})

test('target strategy registry supplies pure per-target document and comparison interfaces', () => {
  assert.equal(defaultTargetStrategyRegistry.targets.length, CODE_TARGET_IDS.length)
  const strategy = defaultTargetStrategyRegistry.get('react')
  assert.equal(strategy.executionMode, 'pure')
  assert.equal(strategy.createDocument(validDocument()).errors.length, 0)
  assert.equal(strategy.createDocument({ ...validDocument(), project: { target: 'vue' } }).errors[0].code, 'strategy-target-mismatch')
  assert.equal(createTargetStrategy('qml').descriptor.platform, 'embedded')
  assert.throws(() => createTargetStrategy('unsupported'))
  assert.throws(() => createTargetStrategyRegistry([strategy, strategy]), /Duplicate strategy/)
  assert.throws(() => createTargetStrategyRegistry([{ target: 'react', createDocument() {} }]), /implement detectProject/)
})
