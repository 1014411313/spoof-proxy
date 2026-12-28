import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CODE_TARGETS,
  CODE_TARGET_IDS,
  getCodeTarget,
  isCodeTarget,
  detectFramework,
} from '../../src/handoff/targets.mjs'

test('code target registry exposes immutable, unique supported target IDs', () => {
  assert.deepEqual(CODE_TARGET_IDS, ['react', 'vue', 'next', 'html', 'flutter', 'uniapp', 'weapp', 'lvgl', 'qml'])
  assert.deepEqual(CODE_TARGETS.map(({ id }) => id), CODE_TARGET_IDS)
  assert.equal(new Set(CODE_TARGET_IDS).size, CODE_TARGET_IDS.length)
  assert.equal(Object.isFrozen(CODE_TARGETS), true)
  assert.equal(Object.isFrozen(CODE_TARGETS[0]), true)
  assert.equal(isCodeTarget('react'), true)
  assert.equal(isCodeTarget('React'), false)
  assert.equal(isCodeTarget(null), false)
  assert.equal(getCodeTarget('qml').language, 'QML / JavaScript')
  assert.equal(getCodeTarget('unknown'), null)
})

test('framework detection prioritizes Next and uni-app over their base frameworks', () => {
  const next = detectFramework({
    packageJson: JSON.stringify({ dependencies: { react: '^19', next: '^15' } }),
    files: ['next.config.ts'],
  })
  assert.equal(next.framework, 'next')
  assert.deepEqual(next.candidates, ['next'])
  assert.equal(next.confidence, 'high')

  const uniapp = detectFramework({
    packageJson: { dependencies: { vue: '^3', '@dcloudio/uni-app': '^3' } },
  })
  assert.equal(uniapp.framework, 'uniapp')
  assert.deepEqual(uniapp.candidates, ['uniapp'])
})

test('framework detection reports genuine ambiguity and avoids treating React Native as React', () => {
  const ambiguous = detectFramework({
    packageJson: { dependencies: { react: '^19', vue: '^3' } },
  })
  assert.equal(ambiguous.framework, null)
  assert.equal(ambiguous.confidence, 'ambiguous')
  assert.deepEqual(ambiguous.candidates, ['react', 'vue'])
  assert.equal(ambiguous.reason, 'multiple-target-signals')

  const native = detectFramework({ packageJson: { dependencies: { 'react-native': '^0.8' } } })
  assert.equal(native.framework, null)
  assert.deepEqual(native.candidates, [])
})

test('framework detection handles HTML fallback, mini-program and embedded project signals', () => {
  const html = detectFramework({ files: ['./src/index.html'] })
  assert.equal(html.framework, 'html')
  assert.equal(html.confidence, 'probable')

  const weapp = detectFramework({ files: ['app.json', 'project.config.json'] })
  assert.equal(weapp.framework, 'weapp')

  const flutter = detectFramework({
    pubspecYaml: '# sample\r\ndependencies:\r\n  flutter:\r\n    sdk: flutter # SDK dependency\r\n',
  })
  assert.equal(flutter.framework, 'flutter')

  const qml = detectFramework({
    fileContents: { 'CMakeLists.txt': 'find_package(Qt6 REQUIRED COMPONENTS Quick Qml)' },
  })
  assert.equal(qml.framework, 'qml')
})

test('framework detection rejects invalid input and leaves unsupported signals undetected', () => {
  assert.deepEqual(detectFramework(null), {
    framework: null,
    candidates: [],
    confidence: 'none',
    evidence: [],
    reason: 'invalid-input',
  })
  const none = detectFramework({ files: ['README.md', 'src/main.js'] })
  assert.equal(none.framework, null)
  assert.equal(none.confidence, 'none')
  assert.equal(none.reason, 'no-supported-target-signal')
})
