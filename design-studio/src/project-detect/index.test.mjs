import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PROJECT_DETECT_LIMITS,
  PROJECT_DETECT_LIMIT_MODEL,
  PROJECT_TARGET_IDS,
  createProjectDetector,
  detectProject,
  getProjectTarget,
  isProjectTarget,
} from './index.mjs'

function memoryAdapter(files, { failRead = [], failList = false, truncated = false } = {}) {
  const reads = []
  const calls = []
  const records = new Map(Object.entries(files))
  return {
    reads,
    calls,
    async listFiles(options) {
      calls.push(options)
      if (failList) throw Object.assign(new Error('adapter listing failed'), { code: 'EACCES' })
      const listed = [...records.keys()]
      return truncated ? { files: listed.slice(0, options.maxFiles), truncated: true } : listed
    },
    async readText(file, options) {
      reads.push({ file, options })
      if (failRead.includes(file)) throw Object.assign(new Error('adapter read failed'), { code: 'EACCES' })
      if (!records.has(file)) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
      return records.get(file)
    },
  }
}

const packageFile = (dependencies, name = 'sample') => JSON.stringify({ name, dependencies })
const detectFiles = (files, fileContents = {}) => {
  const contents = new Map(Object.entries(fileContents))
  const adapter = {
    async listFiles(options) {
      return files.length > options.maxFiles
        ? { files: files.slice(0, options.maxFiles), truncated: true }
        : files
    },
    async readText(file) {
      if (!contents.has(file)) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
      return contents.get(file)
    },
  }
  return detectProject(adapter)
}

test('exposes bounded adapter-only policy, supported targets, and target aliases', () => {
  assert.deepEqual(PROJECT_TARGET_IDS, ['react', 'vue', 'next', 'svelte', 'astro', 'angular', 'flutter', 'uniapp', 'taro', 'weapp', 'lvgl', 'qml', 'html'])
  assert.equal(PROJECT_DETECT_LIMITS.maxFiles, 12000)
  assert.equal(PROJECT_DETECT_LIMIT_MODEL.commandExecution, 'never')
  assert.equal(PROJECT_DETECT_LIMIT_MODEL.networkAccess, 'never')
  assert.equal(PROJECT_DETECT_LIMIT_MODEL.loginCookies, 'never')
  assert.equal(PROJECT_DETECT_LIMIT_MODEL.adapterMustEnforceWorkspaceAndSymlinkBoundary, true)
  assert.equal(isProjectTarget('uni-app'), true)
  assert.equal(getProjectTarget('wechat').id, 'weapp')
})

test('detects React and only returns advisory edit and preview capabilities', async () => {
  const result = await detectFiles(['package.json', 'src/main.tsx'], { 'package.json': packageFile({ react: '^18.0.0' }) })
  assert.equal(result.status, 'detected')
  assert.equal(result.framework, 'react')
  assert.equal(result.projectName, 'sample')
  assert.equal(result.capabilities.edit.availability, 'advisory')
  assert.equal(result.capabilities.preview.availability, 'conditional')
  assert.equal(result.capabilities.canEdit, false)
  assert.equal(result.capabilities.canPreview, false)
  assert.equal(result.capabilities.canSuggestEdit, true)
  assert.equal(result.capabilities.canSuggestPreview, true)
  assert.equal(result.capabilities.edit.writesFiles, false)
  assert.equal(result.capabilities.preview.executesCommands, false)
  assert.equal(result.safety.commandsExecuted, false)
  assert.equal(result.safety.networkRequests, false)
  assert.equal(result.safety.loginCookiesSent, false)
  assert.equal(result.safety.filesWritten, false)
})

test('detects all supported web framework dependency and manifest signals', async () => {
  const cases = [
    ['vue', { vue: '^3' }],
    ['next', { next: '^15', react: '^19' }],
    ['svelte', { svelte: '^5' }],
    ['astro', { astro: '^5' }],
    ['angular', { '@angular/core': '^19' }],
  ]
  for (const [framework, dependencies] of cases) {
    assert.equal((await detectFiles(['package.json'], { 'package.json': packageFile(dependencies) })).framework, framework)
  }
  assert.equal((await detectFiles(['angular.json'])).framework, 'angular')
  assert.equal((await detectFiles(['astro.config.mjs'])).framework, 'astro')
  assert.equal((await detectFiles(['svelte.config.js'])).framework, 'svelte')
  assert.equal((await detectFiles(['next.config.ts'])).framework, 'next')
})

test('recognizes uni-app, Taro, and WeChat native mini programs structurally', async () => {
  const uniapp = await detectFiles(['manifest.json', 'pages.json', 'src/pages/index.vue'])
  assert.equal(uniapp.framework, 'uniapp')
  assert.equal(uniapp.capabilities.preview.mode, 'h5-or-mini-program-devtools')

  const taro = await detectFiles(['package.json', 'config/index.ts'], { 'package.json': packageFile({ '@tarojs/taro': '^4', react: '^19' }) })
  assert.equal(taro.framework, 'taro')
  assert.equal(taro.candidates.includes('react'), false)

  const weapp = await detectFiles(['project.config.json', 'app.json', 'pages/home/index.wxml'])
  assert.equal(weapp.framework, 'weapp')
  assert.equal(weapp.capabilities.preview.availability, 'manual')

  const nestedWeapp = await detectFiles(['project.config.json', 'miniprogram/app.json'], {
    'project.config.json': JSON.stringify({ miniprogramRoot: 'miniprogram/' }),
  })
  assert.equal(nestedWeapp.framework, 'weapp')
})

test('detects Flutter SDK declaration, LVGL headers, and QML project evidence', async () => {
  const flutter = await detectFiles(['pubspec.yaml', 'lib/main.dart'], {
    'pubspec.yaml': 'name: demo_app\ndependencies:\n  flutter:\n    sdk: flutter\n',
  })
  assert.equal(flutter.framework, 'flutter')
  assert.equal(flutter.projectName, 'demo_app')
  assert.equal(flutter.capabilities.preview.mode, 'flutter-web-or-screenshot')

  const falseFlutter = await detectFiles(['pubspec.yaml'], {
    'pubspec.yaml': 'name: dart_package\ndependencies:\n  flutter:\n    assets:\n      - images/\n',
  })
  assert.equal(falseFlutter.framework, null)
  assert.equal(falseFlutter.status, 'unsupported')
  const dartPackage = await detectFiles(['pubspec.yaml', 'lib/main.dart'], {
    'pubspec.yaml': 'name: dart_package\ndependencies:\n  http: ^1.0.0\n',
  })
  assert.equal(dartPackage.framework, null)

  assert.equal((await detectFiles(['lib/lvgl.h', 'src/main.c'])).framework, 'lvgl')
  assert.equal((await detectFiles(['CMakeLists.txt'], {
    'CMakeLists.txt': 'find_package(Qt6 REQUIRED COMPONENTS Quick Qml)\n',
  })).framework, 'qml')
})

test('reports ambiguity rather than choosing between equally supported targets', async () => {
  const result = await detectFiles(['package.json'], {
    'package.json': packageFile({ next: '^15', '@angular/core': '^19' }),
  })
  assert.equal(result.status, 'ambiguous')
  assert.equal(result.framework, null)
  assert.deepEqual(result.candidates, ['next', 'angular'])
  assert.equal(result.capabilities.canSuggestEdit, false)
  assert.equal(result.capabilities.canSuggestPreview, false)
})

test('distinguishes missing data, unsupported data, adapter errors, and known empty results', async () => {
  const empty = await detectFiles([])
  assert.equal(empty.status, 'no-data')
  assert.equal(empty.dataStatus, 'no-data')
  const unsupported = await detectFiles(['README.md'])
  assert.equal(unsupported.status, 'unsupported')
  assert.equal(unsupported.dataStatus, 'known')
  const missing = await detectProject(null)
  assert.equal(missing.status, 'error')
  assert.equal(missing.dataStatus, 'unknown')
  const invalidList = await detectProject({ async listFiles() { return null } })
  assert.equal(invalidList.status, 'error')
  assert.equal(invalidList.dataStatus, 'unknown')
  assert.equal(invalidList.errors[0].code, 'invalid-file-list')

  const failed = await detectProject(memoryAdapter({}, { failList: true }))
  assert.equal(failed.status, 'error')
  assert.equal(failed.errors[0].code, 'list-failed')
})

test('adapter detection requests safe bounded listing and only reads configuration files', async () => {
  const adapter = memoryAdapter({
    'package.json': packageFile({ vue: '^3' }),
    'src/main.ts': 'not read',
    '.env': 'COOKIE=must-not-read',
    '.git/config': 'must-not-read',
    'node_modules/pkg/package.json': packageFile({ next: '^15' }),
    'vendor/pkg/package.json': packageFile({ astro: '^5' }),
  })
  const result = await detectProject(adapter, { root: 'app' })
  assert.equal(result.framework, 'vue')
  assert.equal(adapter.calls.length, 1)
  assert.deepEqual(adapter.calls[0], {
    root: 'app', recursive: true, includeHidden: false, includeSensitive: false, includeDirectories: false, includeSymlinks: false, maxFiles: PROJECT_DETECT_LIMITS.maxFiles,
  })
  assert.deepEqual(adapter.reads.map(({ file }) => file), ['package.json'])
  assert.equal(result.files.includes('.env'), false)
  assert.equal(result.files.includes('.git/config'), false)
  assert.equal(result.files.includes('node_modules/pkg/package.json'), false)
  assert.equal(result.files.includes('vendor/pkg/package.json'), false)
  assert.equal(result.safety.hiddenPathsRead, false)
  assert.equal(result.safety.workspaceBoundaryEnforcedByDetector, false)
  assert.ok(result.limitationCodes.includes('adapter-boundary'))

  const symlink = await detectProject({
    async listFiles() { return [{ path: 'package.json', type: 'symlink', content: packageFile({ react: '^18' }) }] },
    async readText() { throw new Error('must not be called for excluded symlinks') },
  })
  assert.equal(symlink.framework, null)
  assert.equal(symlink.scan.excluded.invalid, 1)
})

test('returns safe unknown result for invalid roots and surfaces adapter read failures as limitations', async () => {
  const invalidRoot = await detectProject(memoryAdapter({ 'package.json': packageFile({ react: '^18' }) }), { root: '../outside' })
  assert.equal(invalidRoot.status, 'error')
  assert.equal(invalidRoot.errors[0].code, 'unsafe-root')
  assert.equal(invalidRoot.root, null)
  assert.equal(invalidRoot.capabilities.canSuggestEdit, false)

  const failedRead = await detectProject(memoryAdapter({ 'package.json': packageFile({ react: '^18' }) }, { failRead: ['package.json'] }))
  assert.equal(failedRead.framework, null)
  assert.equal(failedRead.dataStatus, 'partial')
  assert.equal(failedRead.scan.readFailures, 1)
  assert.ok(failedRead.limitationCodes.includes('read-failed'))

  const configLimit = await detectProject(memoryAdapter(Object.fromEntries(Array.from({ length: PROJECT_DETECT_LIMITS.maxReadableFiles + 1 }, (_, index) => [`config-${index}.pro`, 'QT += quick']))))
  assert.equal(configLimit.scan.readableFiles, PROJECT_DETECT_LIMITS.maxReadableFiles)
  assert.ok(configLimit.limitationCodes.includes('config-file-limit'))
})

test('caps accepted files, text size, and reports truncation', async () => {
  const largeEntries = Array.from({ length: PROJECT_DETECT_LIMITS.maxFiles + 5 }, (_, index) => `src/${index}.ts`)
  const capped = await detectFiles(largeEntries)
  assert.equal(capped.files.length, PROJECT_DETECT_LIMITS.maxFiles)
  assert.equal(capped.scan.truncated, true)
  assert.ok(capped.limitationCodes.includes('file-list-truncated'))

  const adapter = memoryAdapter({
    'package.json': 'x'.repeat(PROJECT_DETECT_LIMITS.maxTextBytes + 1),
    'src/App.tsx': '',
  })
  const tooLarge = await detectProject(adapter)
  assert.equal(tooLarge.framework, 'react')
  assert.ok(tooLarge.limitationCodes.includes('read-too-large'))
  assert.equal(tooLarge.scan.readFailures, 1)
})

test('factory is adapter-driven and does not add execution or mutation behavior', async () => {
  const detector = createProjectDetector(memoryAdapter({ 'index.html': '<main>Preview</main>' }))
  const result = await detector.detect()
  assert.equal(result.framework, 'html')
  assert.equal(result.capabilities.edit.writesFiles, false)
  assert.equal(result.capabilities.preview.executesCommands, false)
})
