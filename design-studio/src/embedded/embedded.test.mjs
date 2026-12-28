import test from 'node:test'
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { detectEmbeddedProject } from './project.mjs'
import { createEmbeddedScreen, validateEmbeddedScreen } from './screen.mjs'
import { createEmbeddedIconExport, createEmbeddedIconManifest, validateEmbeddedIcon } from './icons.mjs'
import { createEmbeddedAdapterRegistry, validateEmbeddedAdapterRequest } from './adapters.mjs'
import { createEmbeddedConsentMachine } from './consent.mjs'

function crc32(data) {
  let crc = 0xffffffff
  for (const byte of data) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, content) {
  const name = Buffer.from(type)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(content.length)
  const check = Buffer.alloc(4)
  check.writeUInt32BE(crc32(Buffer.concat([name, content])))
  return Buffer.concat([length, name, content, check])
}

const PNG_1X1 = (() => {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(1, 0)
  header.writeUInt32BE(1, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(Buffer.from([0, 255, 255, 255, 255]))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]).toString('base64')
})()

const lvglInput = {
  files: ['lvgl/lvgl.h', 'lvgl/lv_version.h', 'lv_conf.h', 'platformio.ini'],
  fileContents: {
    'lvgl/lv_version.h': '#define LVGL_VERSION_MAJOR 9\n#define LVGL_VERSION_MINOR 6\n#define LVGL_VERSION_PATCH 2\n',
    'lv_conf.h': '#define LV_COLOR_DEPTH 16\n',
    'platformio.ini': '[env:board]\n',
  },
}

const binding = (overrides = {}) => ({
  sessionId: 'session_1',
  projectId: 'project_1',
  projectFingerprint: 'a'.repeat(64),
  framework: 'lvgl',
  action: 'screenshot',
  screenId: 'home',
  state: 'default',
  screen: { width: 800, height: 480 },
  ...overrides,
})

function icon(overrides = {}) {
  return {
    name: 'home',
    width: 1,
    height: 1,
    mono: true,
    color: '#123abc',
    png: PNG_1X1,
    alpha: Buffer.from([255]).toString('base64'),
    ...overrides,
  }
}

test('LVGL recognition reports version, build system, and distinct unsupported/unknown outcomes', () => {
  const found = detectEmbeddedProject(lvglInput)
  assert.equal(found.framework, 'lvgl')
  assert.deepEqual(found.details.lvgl.version, { major: 9, minor: 6, patch: 2 })
  assert.equal(found.details.lvgl.versionStatus, 'recognized')
  assert.equal(found.details.lvgl.buildSystem, 'platformio')
  assert.equal(found.details.lvgl.colorDepth, 16)
  assert.equal(found.details.lvgl.confPath, 'lv_conf.h')

  const unknown = detectEmbeddedProject({ files: ['lvgl/lvgl.h'] })
  assert.equal(unknown.details.lvgl.version, null)
  assert.equal(unknown.details.lvgl.versionStatus, 'unknown')
  const unsupported = detectEmbeddedProject({
    files: ['lvgl/lvgl.h', 'lvgl/lv_version.h'],
    fileContents: { 'lvgl/lv_version.h': '#define LVGL_VERSION_MAJOR 10\n#define LVGL_VERSION_MINOR 0\n' },
  })
  assert.equal(unsupported.details.lvgl.versionStatus, 'unsupported-major')
})

test('QML recognition and ambiguous project signals are explicit', () => {
  const qml = detectEmbeddedProject({
    files: ['CMakeLists.txt', 'qml/Main.qml'],
    fileContents: { 'CMakeLists.txt': 'find_package(Qt6 REQUIRED COMPONENTS Quick Qml)\n' },
  })
  assert.equal(qml.framework, 'qml')
  assert.equal(qml.details.qml.qtMajor, 6)
  assert.equal(qml.details.qml.buildSystem, 'cmake')

  const ambiguous = detectEmbeddedProject({
    files: ['lvgl/lvgl.h', 'lvgl/lv_version.h', 'qml.qmlproject'],
    fileContents: { 'lvgl/lv_version.h': '#define LVGL_VERSION_MAJOR 9\n#define LVGL_VERSION_MINOR 2\n' },
  })
  assert.equal(ambiguous.confidence, 'ambiguous')
  assert.deepEqual(new Set(ambiguous.candidates), new Set(['lvgl', 'qml']))
})

test('project recognition rejects traversal, malformed payloads, and bounded input overflow', () => {
  assert.equal(detectEmbeddedProject({ files: ['../lvgl/lvgl.h'] }).reason, 'invalid-file-path')
  assert.equal(detectEmbeddedProject({ fileContents: { 'main.qml': 'x'.repeat(2 * 1024 * 1024 + 1) } }).reason, 'invalid-file-content')
  assert.equal(detectEmbeddedProject(null).reason, 'expected-object')
})

test('screen constraints validate target limits and preserve unknown color depth', () => {
  const lvgl = createEmbeddedScreen({ id: 'panel', width: 4096, height: 4096 }, { framework: 'lvgl' })
  assert.equal(lvgl.valid, true)
  assert.equal(lvgl.screen.colorDepth, null)
  assert.equal(lvgl.screen.colorDepthStatus, 'unknown')
  assert.equal(validateEmbeddedScreen({ width: 4097, height: 480 }, { framework: 'lvgl' }).valid, false)
  assert.equal(validateEmbeddedScreen({ width: 800, height: 480, colorDepth: 24 }, {
    framework: 'lvgl', project: { lvgl: { colorDepth: 16 } },
  }).errors.some((error) => error.code === 'conflicts-with-project'), true)
  assert.equal(createEmbeddedScreen({ width: 800, height: 480 }, { framework: 'qml' }).screen.colorDepthStatus, 'unknown')
  assert.equal(validateEmbeddedScreen({ width: 800, height: 480, colorDepth: 24 }, {
    framework: 'lvgl', project: detectEmbeddedProject(lvglInput),
  }).errors.some((error) => error.code === 'conflicts-with-project'), true)
})

test('icon export validates PNG dimensions, alpha byte counts, duplicate structure, and empty status', () => {
  const parsed = validateEmbeddedIcon(icon())
  assert.equal(parsed.valid, true)
  assert.equal(parsed.icon.pixelCount, 1)
  assert.equal(validateEmbeddedIcon(icon({ alpha: Buffer.from([1, 2]).toString('base64') })).valid, false)
  assert.equal(validateEmbeddedIcon(icon({ png: Buffer.from([1, 2, 3]).toString('base64') })).valid, false)
  assert.equal(validateEmbeddedIcon(icon({ width: 2 })).valid, false)

  const good = createEmbeddedIconExport({ target: 'lvgl', major: 9, screenId: 'home', icons: [icon()] })
  assert.equal(good.valid, true)
  assert.equal(good.export.status, 'exported')
  assert.equal(createEmbeddedIconExport({ target: 'lvgl', screenId: 'home', icons: [icon(), icon()] }).valid, false)
  const empty = createEmbeddedIconExport({ target: 'qml', screenId: 'home', icons: [] })
  assert.equal(empty.export.status, 'empty')

  const manifest = createEmbeddedIconManifest([good.export, { ...good.export, screenId: 'settings' }])
  assert.equal(manifest.valid, true)
  assert.equal(manifest.manifest.screenCount, 2)
  assert.equal(manifest.manifest.assets[0].screens.length, 2)
})

test('compile and screenshot adapters use validated framework/action interfaces', async () => {
  const calls = []
  const created = createEmbeddedAdapterRegistry({
    lvgl: {
      compile: async (request) => { calls.push(request); return { status: 'compiled', artifact: { path: 'out/ui.bin', format: 'bin' } } },
      screenshot: async (request) => ({ status: 'captured', image: { format: 'png', width: request.screen.width, height: request.screen.height } }),
    },
  })
  assert.equal(created.valid, true)
  const base = {
    framework: 'lvgl', projectId: 'panel_project', projectFingerprint: 'b'.repeat(64),
    screenId: 'home', screen: { width: 800, height: 480 },
  }
  assert.equal(validateEmbeddedAdapterRequest({ ...base, action: 'compile' }).valid, true)
  assert.equal((await created.registry.run({ ...base, action: 'compile' })).result.artifact.path, 'out/ui.bin')
  assert.equal((await created.registry.run({ ...base, action: 'screenshot' })).result.image.width, 800)
  assert.equal(calls.length, 1)
  assert.equal((await created.registry.run({ ...base, action: 'compile', screen: { width: 0, height: 480 } })).status, 'invalid-input')

  const throwing = createEmbeddedAdapterRegistry({ qml: { compile: async () => { throw new Error('private detail') } } })
  const failure = await throwing.registry.run({ ...base, framework: 'qml', action: 'compile' })
  assert.deepEqual(failure.result, { status: 'failed', error: { code: 'adapter-threw' } })
})

test('consent requires matching user decision, expires, consumes once, and reports bounded-capacity state', () => {
  let time = 1000
  const consent = createEmbeddedConsentMachine({ now: () => time, ttlMs: 1000, terminalTtlMs: 1000, maxEntries: 1 })
  const first = consent.request(binding())
  assert.equal(first.status, 'pending')
  assert.equal(consent.authorize(first.request.id, binding()).allowed, false)
  assert.equal(consent.approve(first.request.id, binding({ state: 'other' })).status, 'mismatch')
  assert.equal(consent.approve(first.request.id, binding(), { approved: true }).status, 'approved')
  const authorized = consent.authorize(first.request.id, binding())
  assert.equal(authorized.allowed, true)
  assert.equal(consent.authorize(first.request.id, binding()).status, 'running')
  assert.equal(consent.finish(first.request.id, 'succeeded').status, 'completed')
  assert.equal(consent.finish(first.request.id, 'failed').status, 'completed')

  const second = consent.request(binding({ screenId: 'settings' }))
  assert.equal(second.status, 'pending')
  assert.equal(consent.request(binding({ screenId: 'third' })).status, 'busy')
  time += 1000
  assert.equal(consent.inspect(second.request.id).status, 'expired')
  time += 1000
  assert.equal(consent.inspect(second.request.id).status, 'unknown')
})
