import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { lstat, mkdtemp, mkdir, readFile, rm, stat, symlink, truncate, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import typescript from 'typescript'
import { PreviewSession } from '../../src/preview-state/index.mjs'
import { createPersistenceStore } from '../../src/persistence/store.mjs'
import { createSandboxFrame, packageWorkspacePreview, createRefreshScheduler } from '../../src/preview-runtime/index.mjs'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const adapterPath = process.env.CORE_SECURITY_ADAPTER
const adapterModule = adapterPath
  ? await import(pathToFileURL(resolve(adapterPath)).href)
  : null

if (adapterModule && typeof adapterModule.createCoreSecurityAdapter !== 'function') {
  throw new TypeError('CORE_SECURITY_ADAPTER must export createCoreSecurityAdapter(options)')
}

if (adapterModule && !Array.isArray(adapterModule.capabilities)) {
  throw new TypeError('CORE_SECURITY_ADAPTER must export a capabilities array')
}

const pageSource = await readFile(join(projectRoot, 'src/pages/studio.html'), 'utf8')
const mobileLifecycleScript = /<script>\s*([\s\S]*?void loadContext\(\)\.then[\s\S]*?)<\/script>/.exec(pageSource)?.[1]
if (!mobileLifecycleScript) throw new Error('studio.html lifecycle script was not found')

const capabilities = new Set(adapterModule?.capabilities ?? [])

function adapterTodo(capability) {
  if (capabilities.has(capability)) return {}
  const reason = adapterPath
    ? `TODO: adapter does not expose ${capability}`
    : `TODO: CORE_SECURITY_ADAPTER is not configured for ${capability}`
  return { todo: reason }
}

async function fixture(t) {
  const parent = await mkdtemp(join(tmpdir(), 'core-security-'))
  const workspaceRoot = join(parent, 'workspace')
  const dataRoot = join(parent, 'data')
  await mkdir(workspaceRoot, { recursive: true })
  await mkdir(dataRoot, { recursive: true })
  t.after(async () => rm(parent, { recursive: true, force: true }))
  const adapter = await adapterModule.createCoreSecurityAdapter({ projectRoot, workspaceRoot, dataRoot })
  return { adapter, dataRoot, parent, workspaceRoot }
}

async function loadTypeScriptModules(t, relativeSources, options = {}) {
  const outputRoot = await mkdtemp(join(tmpdir(), 'core-security-ts-'))
  t.after(async () => rm(outputRoot, { recursive: true, force: true }))
  for (const relativeSource of relativeSources) {
    const sourcePath = join(projectRoot, relativeSource)
    const source = await readFile(sourcePath, 'utf8')
    const output = typescript.transpileModule(source, {
      fileName: sourcePath,
      compilerOptions: {
        module: typescript.ModuleKind.CommonJS,
        target: typescript.ScriptTarget.ES2022,
      },
    }).outputText
    const outputPath = join(outputRoot, relativeSource.replace(/\.ts$/, '.js'))
    await mkdir(dirname(outputPath), { recursive: true })
    await writeFile(outputPath, output)
  }
  for (const [moduleName, source] of Object.entries(options.modules ?? {})) {
    const moduleRoot = join(outputRoot, 'node_modules', moduleName)
    await mkdir(moduleRoot, { recursive: true })
    await writeFile(join(moduleRoot, 'package.json'), JSON.stringify({ type: 'commonjs', main: './index.js' }))
    await writeFile(join(moduleRoot, 'index.js'), source)
  }
  const entry = join(outputRoot, relativeSources[0].replace(/\.ts$/, '.js'))
  return createRequire(pathToFileURL(join(outputRoot, 'loader.cjs')))(entry)
}

class FakeClock {
  #nextHandle = 0
  #callbacks = new Map()

  setTimeout(callback) {
    const handle = ++this.#nextHandle
    this.#callbacks.set(handle, callback)
    return handle
  }

  clearTimeout(handle) {
    this.#callbacks.delete(handle)
  }

  tick() {
    for (const [handle, callback] of [...this.#callbacks]) {
      this.#callbacks.delete(handle)
      callback()
    }
  }

  get pending() {
    return this.#callbacks.size
  }
}

function createMobileLifecyclePage(visible = true) {
  const elements = new Map()
  function element() {
    const handlers = new Map()
    return {
      dataset: {}, style: {}, value: '', hidden: true, textContent: '', disabled: false,
      addEventListener: (type, fn) => handlers.set(type, fn),
      emit: type => handlers.get(type)?.({ preventDefault() {} }),
      hasAttribute(name) { return Object.hasOwn(this, name) },
      querySelectorAll: () => [], querySelector: () => null,
      append() {}, replaceChildren() {}, setAttribute() {}, removeAttribute() {}, focus() {},
    }
  }
  const get = id => {
    if (!elements.has(id)) elements.set(id, element())
    return elements.get(id)
  }
  const document = { ...element(), getElementById: get, documentElement: element(), body: element(), createElement: element }
  const calls = []
  const host = { workspace: '/one', contextKey: 'one', visible, sessionId: 's1' }
  let lifecycle, back
  const window = {
    ...element(), location: {}, aicode: {
      context: async () => ({ ...host }),
      invoke: (name, args) => new Promise(resolve => calls.push({ name, args, resolve })),
      events: { on(fn) { lifecycle = fn; return () => { lifecycle = null } } },
      ui: { async onBack(fn) { back = fn; return () => { back = null } } },
    },
  }
  window.parent = window
  const studio = {
    mount(_, { context }) {
      studio.context = context
      return { dispose() {}, async update(next) { Object.assign(studio.context, next) }, updateDesignScreens() {} }
    },
  }
  runInNewContext(mobileLifecycleScript.replace("import('../ui/index.mjs')", 'studio'), { window, document, studio, TextEncoder })
  return {
    get, host, calls, window, studio, subscriptions: () => [lifecycle, back],
    emit(reason, override = {}) {
      lifecycle?.({ name: 'ui.lifecycle', payload: { reason, visible: host.visible, contextKey: host.contextKey, ...override } })
    },
    refresh() { get('workspace-form').emit('submit') },
  }
}

function createDiskPersistenceAdapter() {
  return {
    async readFile(path) {
      return readFile(path, 'utf8')
    },
    async writeFile(path, data) {
      await mkdir(dirname(path), { recursive: true })
      return writeFile(path, data)
    },
    async createExclusiveFile(path, data) {
      await mkdir(dirname(path), { recursive: true })
      try {
        await writeFile(path, data, { flag: 'wx' })
        return true
      } catch (error) {
        if (error?.code === 'EEXIST') return false
        throw error
      }
    },
    async removeFileIfToken(path, token) {
      let current
      try {
        current = JSON.parse(await readFile(path, 'utf8'))
      } catch (error) {
        if (error?.code === 'ENOENT') return false
        throw error
      }
      if (current?.token !== token) return false
      await rm(path, { force: true })
      return true
    },
  }
}

test('contextKey changes in one workspace invalidate the old request and discard its queued message', () => {
  const session = new PreviewSession({ clock: new FakeClock() })
  const events = []
  session.subscribe((event) => events.push(event))

  assert.equal(session.start({ workspace: '/workspace/project', contextKey: 'conversation-a' }), true)
  const oldRequestId = session.getSnapshot().requestId
  assert.equal(session.enqueueMessage({ from: 'conversation-a' }), 'queued')
  assert.equal(session.switchContext({ workspace: '/workspace/project', contextKey: 'conversation-b' }), true)

  const newRequestId = session.getSnapshot().requestId
  assert.ok(newRequestId > oldRequestId)
  assert.equal(session.getSnapshot().context.contextKey, 'conversation-b')
  assert.equal(session.getSnapshot().queuedMessages, 0)
  assert.equal(session.onFrameLoad(oldRequestId), false)
  assert.equal(session.onFrameLoad(newRequestId), true)
  assert.deepEqual(events.filter((event) => event.type === 'message'), [])
})

test('Android and SSH workspace context paths resolve relative design roots without changing context identity', async (t) => {
  const { readWorkspaceContext } = await loadTypeScriptModules(t, [
    'src/runtime/context.ts',
    'src/runtime/errors.ts',
  ])
  const android = readWorkspaceContext({
    env: { AICODE_WORKSPACE: '/storage/emulated/0/AiCode/workspace', AICODE_CONTEXT_KEY: 'android-session' },
    designRoot: 'designs/current',
  })
  const ssh = readWorkspaceContext({
    env: { AICODE_WORKSPACE: '/home/remote-user/projects/studio', AICODE_CONTEXT_KEY: 'ssh-session' },
    designRoot: 'designs/active',
  })

  assert.equal(android.workspaceRoot, '/storage/emulated/0/AiCode/workspace')
  assert.equal(android.designRoot, '/storage/emulated/0/AiCode/workspace/designs/current')
  assert.equal(android.contextKey, 'android-session')
  assert.equal(ssh.workspaceRoot, '/home/remote-user/projects/studio')
  assert.equal(ssh.designRoot, '/home/remote-user/projects/studio/designs/active')
  assert.equal(ssh.contextKey, 'ssh-session')
})

test('workspace path guard rejects traversal, absolute escape, and hidden/sensitive path segments', async (t) => {
  const { WorkspacePathGuard } = await loadTypeScriptModules(t, [
    'src/runtime/path.ts',
    'src/runtime/errors.ts',
  ])
  const parent = await mkdtemp(join(tmpdir(), 'core-security-path-'))
  const workspaceRoot = join(parent, 'workspace')
  await mkdir(workspaceRoot, { recursive: true })
  t.after(async () => rm(parent, { recursive: true, force: true }))
  const guard = new WorkspacePathGuard(workspaceRoot)

  assert.equal(guard.resolve('pages/home.html'), join(workspaceRoot, 'pages/home.html'))
  for (const input of ['../outside.html', '..\\outside.html', join(parent, 'outside.html'), '.secret.html', 'private/.git/config', '.env']) {
    assert.throws(() => guard.resolve(input), { code: 'INVALID_PATH' }, `accepted unsafe path: ${input}`)
  }
  const outsideRoot = join(parent, 'outside')
  const linkedRoot = join(workspaceRoot, 'linked')
  await mkdir(outsideRoot, { recursive: true })
  await symlink(outsideRoot, linkedRoot, 'dir')
  await assert.rejects(
    guard.verifyNoSymlinks('linked/page.html', async (path) => {
      try {
        const info = await lstat(path)
        return { exists: true, isDir: info.isDirectory(), isSymlink: info.isSymbolicLink() }
      } catch (error) {
        if (error?.code === 'ENOENT') return { exists: false, isDir: false, isSymlink: false }
        throw error
      }
    }),
    { code: 'SYMLINK_UNCONFIRMED' },
  )
})

test('Android and SSH host filesystem bridge confines reads to the active design root', async (t) => {
  const { AiCodeHost } = await loadTypeScriptModules(t, [
    'src/runtime/host.ts',
    'src/runtime/context.ts',
    'src/runtime/path.ts',
    'src/runtime/errors.ts',
    'src/runtime/binary.ts',
  ], {
    modules: {
      '@jieapi/plugin-sdk': 'exports.hostCall = async () => { throw new Error("test must inject the host bridge") }',
    },
  })
  const cases = [
    {
      workspaceRoot: '/storage/emulated/0/AiCode/workspace',
      contextKey: 'android-session',
      expectedRoot: '/storage/emulated/0/AiCode/workspace/designs/current',
    },
    {
      workspaceRoot: '/home/remote-user/projects/studio',
      contextKey: 'ssh-session',
      expectedRoot: '/home/remote-user/projects/studio/designs/active',
    },
  ]

  for (const { workspaceRoot, contextKey, expectedRoot } of cases) {
    const calls = []
    const context = {
      workspaceRoot,
      designRoot: expectedRoot,
      workspaceName: 'mobile-project',
      contextKey,
      home: null,
      dataDir: null,
    }
    const host = new AiCodeHost({
      context,
      hostCall: async (method, params = {}) => {
        calls.push({ method, path: params.path })
        if (method === 'host.fs.stat') {
          const target = params.path.endsWith('/pages/index.html')
          return { exists: true, isDir: !target, size: 0, isSymlink: false }
        }
        if (method === 'host.fs.read') return { content: 'remote preview', size: 14 }
        throw new Error(`unexpected host call: ${method}`)
      },
    })

    assert.equal((await host.readText('pages/index.html')).content, 'remote preview')
    assert.ok(calls.some(({ method, path }) => method === 'host.fs.read' && path === `${expectedRoot}/pages/index.html`))
    const isAtOrBelowDesignRoot = path => path === expectedRoot || path.startsWith(`${expectedRoot}/`)
    const isDesignRootAncestor = path => path === '/' || expectedRoot.startsWith(`${path.endsWith('/') ? path.slice(0, -1) : path}/`)
    assert.ok(calls.every(({ method, path }) => method === 'host.fs.stat'
      ? isAtOrBelowDesignRoot(path) || isDesignRootAncestor(path)
      : isAtOrBelowDesignRoot(path)), JSON.stringify(calls))
    const callsBeforeTraversal = calls.length
    await assert.rejects(host.readText('../outside.html'), { code: 'INVALID_PATH' })
    assert.equal(calls.length, callsBeforeTraversal)
  }
})

test('preview bridge authenticates the correct parent or sandbox source and exact origin', async (t) => {
  const { createPreviewBridge, createPreviewMessage } = await loadTypeScriptModules(t, [
    'src/preview/preview-message.ts',
  ])
  const parentWindow = {}
  const iframeWindow = {}
  const parentSent = []
  const iframeSent = []
  const parentBridge = createPreviewBridge({
    role: 'parent',
    targetWindow: { postMessage(message, origin) { parentSent.push({ message, origin }) } },
    expectedSource: iframeWindow,
    expectedOrigin: 'null',
  })
  const iframeBridge = createPreviewBridge({
    role: 'iframe',
    targetWindow: { postMessage(message, origin) { iframeSent.push({ message, origin }) } },
    expectedSource: parentWindow,
    expectedOrigin: 'https://aicode.example',
  })
  const message = createPreviewMessage('preview:ready', { title: 'mobile preview' })

  assert.throws(() => createPreviewBridge({ role: 'iframe', targetWindow: parentWindow, expectedSource: parentWindow, expectedOrigin: '*' }), TypeError)
  assert.throws(() => createPreviewBridge({ role: 'iframe', targetWindow: parentWindow, expectedSource: parentWindow, expectedOrigin: 'https://aicode.example', targetOrigin: '*' }), TypeError)
  assert.throws(() => createPreviewBridge({ role: 'parent', targetWindow: iframeWindow, expectedSource: iframeWindow, expectedOrigin: 'https://aicode.example' }), TypeError)
  assert.equal(iframeBridge.receive({ source: parentWindow, origin: 'https://aicode.example', data: message }).type, 'preview:ready')
  assert.equal(iframeBridge.receive({ source: parentWindow, origin: 'https://attacker.example', data: message }), null)
  assert.equal(iframeBridge.receive({ source: {}, origin: 'https://aicode.example', data: message }), null)
  assert.equal(parentBridge.receive({ source: iframeWindow, origin: 'null', data: message }).type, 'preview:ready')
  assert.equal(parentBridge.receive({ source: iframeWindow, origin: 'https://attacker.example', data: message }), null)
  assert.equal(parentBridge.receive({ source: {}, origin: 'null', data: message }), null)
  assert.equal(parentBridge.send('preview:ready', { title: 'parent' }).type, 'preview:ready')
  assert.equal(parentSent[0].origin, '*')
  assert.equal(iframeBridge.send('preview:ready', { title: 'iframe' }).type, 'preview:ready')
  assert.equal(iframeSent[0].origin, 'https://aicode.example')
})

test('visible screen enumeration excludes dot files, underscore files, and hidden directories', async (t) => {
  const { listScreens } = await loadTypeScriptModules(t, [
    'src/core/screen-paths.ts',
    'src/core/errors.ts',
    'src/core/fs-adapter.ts',
  ])
  const root = '/workspace/design'
  const entries = [
    { name: 'index.html', kind: 'file', mtimeMs: 1 },
    { name: '.secret.html', kind: 'file', mtimeMs: 2 },
    { name: '_private.html', kind: 'file', mtimeMs: 3 },
    { name: '.private', kind: 'directory', mtimeMs: 4 },
  ]
  const result = await listScreens(root, { readDirectory: () => entries })

  assert.equal(result.ok, true)
  assert.deepEqual(result.value.map(({ path }) => path), ['index.html'])
  assert.equal(result.value[0].file, join(root, 'index.html'))
})

test('screen resolver rejects traversal before consulting the filesystem adapter', async (t) => {
  const { resolveScreenPath } = await loadTypeScriptModules(t, [
    'src/core/screen-paths.ts',
    'src/core/errors.ts',
    'src/core/fs-adapter.ts',
  ])
  let statCalls = 0
  const result = await resolveScreenPath('/workspace/design', '../outside.html', {
    stat() {
      statCalls += 1
      return null
    },
  })

  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'invalid-path')
  assert.equal(statCalls, 0)
})

test('failed atomic publication preserves the previous file and removes the temporary file', async (t) => {
  const { atomicWrite } = await loadTypeScriptModules(t, [
    'src/core/transactions.ts',
    'src/core/errors.ts',
    'src/core/fs-adapter.ts',
  ])
  const parent = await mkdtemp(join(tmpdir(), 'core-security-atomic-'))
  t.after(async () => rm(parent, { recursive: true, force: true }))
  const target = join(parent, 'design.html')
  const temporary = join(parent, '.design.html.security-token.tmp')
  const before = Buffer.from('previous complete version')
  await writeFile(target, before)
  let renameCalls = 0
  const fs = {
    writeFile: (path, data) => writeFile(path, data),
    rename: async () => {
      renameCalls += 1
      throw Object.assign(new Error('injected rename failure'), { code: 'EIO' })
    },
    remove: (path) => rm(path, { force: true }),
  }

  await assert.rejects(atomicWrite(fs, target, Buffer.from('partial replacement'), 'security-token'), /injected rename failure/)
  assert.equal(renameCalls, 1)
  assert.deepEqual(await readFile(target), before)
  await assert.rejects(readFile(temporary), { code: 'ENOENT' })
})

test('mobile preview sandbox withholds same-origin, navigation, and device permissions', async () => {
  const model = await packageWorkspacePreview({ root: '/workspace/mobile', entry: 'index.html', html: '<main>mobile preview</main>' })
  const frame = createSandboxFrame(model)

  assert.equal(model.sandbox, 'allow-scripts')
  assert.equal(frame.sandbox, 'allow-scripts')
  assert.doesNotMatch(frame.sandbox, /allow-same-origin|allow-top-navigation|allow-popups|allow-downloads/)
  assert.equal(frame.referrerPolicy, 'no-referrer')
  assert.equal(frame.allow, '')
})

function executePreviewBridge(srcdoc) {
  const match = /<script data-aicode-preview-bridge>([\s\S]*?)<\/script>/.exec(srcdoc)
  assert.ok(match)
  const messages = []
  const listeners = new Map()
  const parentWindow = {
    postMessage(message, origin) {
      messages.push({ message, origin })
    },
  }
  const window = {
    parent: parentWindow,
    innerWidth: 390,
    innerHeight: 844,
    addEventListener(type, handler) {
      listeners.set(type, handler)
    },
    setTimeout(callback) {
      callback()
      return 1
    },
  }
  const document = { readyState: 'complete', title: 'Fixture Preview' }
  runInNewContext(match[1], { window, document })
  return { config: window.__AICODE_PREVIEW_CONFIG__, messages, listeners }
}

test('preview package correlates picker bridge configuration and parent messages with requestId while preserving the legacy envelope', async () => {
  const requestId = 'studio-preview-42'
  const correlatedModel = await packageWorkspacePreview({
    root: '/workspace/request-id',
    entry: 'index.html',
    html: '<main>request id fixture</main>',
    requestId,
  })
  const legacyModel = await packageWorkspacePreview({
    root: '/workspace/request-id',
    entry: 'index.html',
    html: '<main>request id fixture</main>',
  })

  const correlated = executePreviewBridge(correlatedModel.srcdoc)
  assert.equal(correlated.config.requestId, requestId)
  assert.equal(correlated.messages.length, 1)
  assert.equal(correlated.messages[0].message.requestId, requestId)
  assert.equal(correlated.messages[0].origin, '*')

  const legacy = executePreviewBridge(legacyModel.srcdoc)
  assert.equal(legacy.config.requestId, undefined)
  assert.equal(legacy.messages.length, 1)
  assert.equal(Object.hasOwn(legacy.messages[0].message, 'requestId'), false)
  assert.deepEqual(Object.keys(legacy.messages[0].message), ['channel', 'version', 'type', 'payload'])
})

test('preview package accepts exact resource-size limit and rejects a one-byte overflow', async () => {
  const root = '/workspace/package-boundary'
  const html = '<img src="asset.bin">'
  const exact = await packageWorkspacePreview({
    root,
    entry: 'index.html',
    html,
    adapter: { readFile: () => Buffer.from('1234') },
    maxResourceBytes: 4,
    maxTotalResourceBytes: 4,
  })
  assert.equal(exact.totalResourceBytes, 4)
  assert.equal(exact.resourceEntries['asset.bin'].bytes, 4)

  const oversized = await packageWorkspacePreview({
    root,
    entry: 'index.html',
    html,
    adapter: { readFile: () => Buffer.from('12345') },
    maxResourceBytes: 4,
    maxTotalResourceBytes: 8,
  })
  assert.equal(oversized.resourceCount, 0)
  assert.equal(oversized.degraded, true)
  assert.equal(oversized.skippedResources[0].reason, 'resource-too-large')
  assert.equal(oversized.skippedResources[0].bytes, 5)

  const aggregate = await packageWorkspacePreview({
    root,
    entry: 'index.html',
    html: '<img src="first.bin"><img src="second.bin">',
    adapter: { readFile: () => Buffer.from('123') },
    maxResourceBytes: 4,
    maxTotalResourceBytes: 5,
  })
  assert.equal(aggregate.totalResourceBytes, 3)
  assert.deepEqual(Object.keys(aggregate.resourceEntries), ['first.bin'])
  assert.equal(aggregate.skippedResources[0].reason, 'total-resource-too-large')
})

test('mobile plugin package checker accepts the exact archive limit and rejects a one-byte overflow', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'core-security-package-'))
  t.after(async () => rm(parent, { recursive: true, force: true }))
  const pluginRoot = join(parent, 'plugin')
  const distRoot = join(pluginRoot, 'dist')
  await mkdir(distRoot, { recursive: true })
  await writeFile(join(pluginRoot, 'plugin.json'), JSON.stringify({ runtime: { entry: 'dist/main.js' } }))
  await writeFile(join(distRoot, 'main.js'), 'module.exports = true')

  const archiveLimitBytes = 64 * 1024 * 1024
  const belowArchive = join(parent, 'below.zip')
  const smallZip = spawnSync('zip', ['-q', '-0', belowArchive, 'plugin.json', 'dist/main.js'], { cwd: pluginRoot, encoding: 'utf8' })
  assert.equal(smallZip.status, 0, smallZip.stderr)
  assert.ok((await stat(belowArchive)).size < archiveLimitBytes)

  await writeFile(join(pluginRoot, 'payload-a.bin'), '')
  await writeFile(join(pluginRoot, 'payload-b.bin'), '')
  const baseArchive = join(parent, 'base.zip')
  const baseZip = spawnSync('zip', ['-q', '-0', baseArchive, 'plugin.json', 'dist/main.js', 'payload-a.bin', 'payload-b.bin'], { cwd: pluginRoot, encoding: 'utf8' })
  assert.equal(baseZip.status, 0, baseZip.stderr)
  const baseBytes = (await stat(baseArchive)).size
  const payloadBytes = archiveLimitBytes - baseBytes
  const firstPayloadBytes = Math.floor(payloadBytes / 2)
  await truncate(join(pluginRoot, 'payload-a.bin'), firstPayloadBytes)
  await truncate(join(pluginRoot, 'payload-b.bin'), payloadBytes - firstPayloadBytes)

  const atLimitArchive = join(parent, 'at-limit.zip')
  const atLimitZip = spawnSync('zip', ['-q', '-0', atLimitArchive, 'plugin.json', 'dist/main.js', 'payload-a.bin', 'payload-b.bin'], { cwd: pluginRoot, encoding: 'utf8' })
  assert.equal(atLimitZip.status, 0, atLimitZip.stderr)
  assert.equal((await stat(atLimitArchive)).size, archiveLimitBytes)

  await truncate(join(pluginRoot, 'payload-b.bin'), payloadBytes - firstPayloadBytes + 1)
  const aboveArchive = join(parent, 'above.zip')
  const aboveZip = spawnSync('zip', ['-q', '-0', aboveArchive, 'plugin.json', 'dist/main.js', 'payload-a.bin', 'payload-b.bin'], { cwd: pluginRoot, encoding: 'utf8' })
  assert.equal(aboveZip.status, 0, aboveZip.stderr)
  assert.equal((await stat(aboveArchive)).size, archiveLimitBytes + 1)

  const checkArchive = archivePath => spawnSync(process.execPath, [
    join(projectRoot, 'scripts/package-check.mjs'),
    '--root', pluginRoot,
    archivePath,
  ], { cwd: projectRoot, encoding: 'utf8' })
  const below = checkArchive(belowArchive)
  const atLimit = checkArchive(atLimitArchive)
  const above = checkArchive(aboveArchive)

  assert.equal(below.status, 0, below.stderr)
  assert.equal(atLimit.status, 0, atLimit.stderr)
  assert.equal(above.status, 1, above.stderr)
  assert.ok(below.stdout.includes(`ZIP 大小: ${(await stat(belowArchive)).size}/${archiveLimitBytes} 字节`))
  assert.ok(atLimit.stdout.includes(`ZIP 大小: ${archiveLimitBytes}/${archiveLimitBytes} 字节`))
  assert.ok(above.stderr.includes(`ZIP: 压缩后 ${archiveLimitBytes + 1} 字节，限制 ${archiveLimitBytes}`))
})

test('disposed preview refresh work does not run after the lifecycle closes', () => {
  const clock = new FakeClock()
  const refreshed = []
  const scheduler = createRefreshScheduler({ root: '/workspace/mobile', debounceMs: 10, clock, onRefresh: plan => refreshed.push(plan) })

  assert.equal(scheduler.schedule({ version: 'next', changedPaths: ['index.html'] }).refresh, true)
  assert.equal(scheduler.getSnapshot().timerActive, true)
  scheduler.dispose()
  clock.tick()

  assert.deepEqual(refreshed, [])
  assert.equal(scheduler.getSnapshot().disposed, true)
  assert.equal(scheduler.getSnapshot().timerActive, false)
  assert.equal(scheduler.schedule({ force: true }), null)
  assert.equal(scheduler.flush(), null)
})

test('plugin persistence survives store recreation and keeps separate plugin data roots isolated', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'core-security-persistence-'))
  const dataRoot = join(parent, 'plugins')
  t.after(async () => rm(parent, { recursive: true, force: true }))
  const adapter = createDiskPersistenceAdapter()
  const scope = { scope: 'project', projectId: 'security-fixture' }
  const pluginAPath = join(dataRoot, 'security-plugin-a')
  const pluginBPath = join(dataRoot, 'security-plugin-b')
  const pluginA = createPersistenceStore({ adapter, basePath: pluginAPath })
  const pluginB = createPersistenceStore({ adapter, basePath: pluginBPath })
  const stored = { enabled: true, note: '持久化安全回归', nested: { revision: 3 } }

  await pluginA.set(scope, 'settings/theme', stored)
  const reopenedPluginA = createPersistenceStore({ adapter, basePath: pluginAPath })
  assert.deepEqual(await reopenedPluginA.get(scope, 'settings/theme'), stored)
  assert.equal(await pluginB.get(scope, 'settings/theme', 'missing'), 'missing')

  await pluginB.set(scope, 'settings/theme', { enabled: false })
  assert.deepEqual(await reopenedPluginA.get(scope, 'settings/theme'), stored)
  assert.deepEqual(await pluginB.get(scope, 'settings/theme'), { enabled: false })
})

test('history restoration saves a snapshot and restores it only as a protected new copy', adapterPath ? adapterTodo('historyRestore') : {}, async (t) => {
  if (capabilities.has('historyRestore')) {
    const { adapter, parent, workspaceRoot } = await fixture(t)
    const outsidePath = join(parent, 'outside.txt')
    await writeFile(join(workspaceRoot, 'index.html'), 'live design')
    await writeFile(join(workspaceRoot, 'README.md'), 'live user document')
    await writeFile(outsidePath, 'outside canary')

    await adapter.restoreHistory({
      files: [
        { path: 'index.html', design: true, content: 'historical design' },
        { path: 'README.md', design: false, content: 'historical document must be ignored' },
        { path: '../outside.txt', design: true, content: 'historical traversal must be ignored' },
      ],
    })

    assert.equal(await readFile(join(workspaceRoot, 'index.html'), 'utf8'), 'historical design')
    assert.equal(await readFile(join(workspaceRoot, 'README.md'), 'utf8'), 'live user document')
    assert.equal(await readFile(outsidePath, 'utf8'), 'outside canary')
    return
  }
  if (adapterPath) return

  const parent = await mkdtemp(join(tmpdir(), 'core-security-history-restore-'))
  const workspaceRoot = join(parent, 'workspace')
  const dataRoot = join(parent, 'data')
  await mkdir(workspaceRoot, { recursive: true })
  await mkdir(dataRoot, { recursive: true })
  t.after(async () => rm(parent, { recursive: true, force: true }))

  const originalPath = join(workspaceRoot, 'index.html')
  const readmePath = join(workspaceRoot, 'README.md')
  const outsidePath = join(parent, 'outside.txt')
  const outsideCopyPath = join(parent, 'outside-copy.html')
  const existingCopyPath = join(workspaceRoot, 'restored', 'already-exists.html')
  const liveDesign = '<main>live-design-original</main>'
  const liveReadme = 'live user document'
  const outsideCanary = 'outside canary'
  const historicalHtml = '<main><h1>historical-snapshot-content</h1><p>saved-version-verified</p><input value="transient-secret"><script>window.historyRestoreMarker = true</script></main>'
  const contextKey = 'core-security-history-restore'
  await writeFile(originalPath, liveDesign)
  await writeFile(readmePath, liveReadme)
  await writeFile(outsidePath, outsideCanary)
  await mkdir(dirname(existingCopyPath), { recursive: true })
  await writeFile(existingCopyPath, 'existing copy must not be overwritten')

  const { webcrypto } = await import('node:crypto')
  const { rename: diskRename } = await import('node:fs/promises')
  const fixedNow = 1_700_000_000_000
  const originalNow = Date.now
  const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  const deterministicCrypto = { subtle: webcrypto.subtle, randomUUID: () => 'coresecurityhistorysnapshot' }
  const restoreCrypto = () => {
    if (originalCrypto) Object.defineProperty(globalThis, 'crypto', originalCrypto)
    else delete globalThis.crypto
  }
  let historyLoader
  Date.now = () => fixedNow
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: deterministicCrypto })
  try {
    const { createDefaultPanelRegistry } = await import(pathToFileURL(join(projectRoot, 'src/ui/panels.mjs')).href)
    historyLoader = createDefaultPanelRegistry().get('history')?.load
  } finally {
    Date.now = originalNow
    restoreCrypto()
  }
  assert.equal(typeof historyLoader, 'function')

  const storagePrefix = 'data://design-studio/version-history'
  function hostPath(path) {
    if (typeof path !== 'string') throw new TypeError('host path must be a string')
    if (path === storagePrefix) return join(dataRoot, 'design-studio', 'version-history')
    if (path.startsWith(`${storagePrefix}/`)) {
      const relative = path.slice(storagePrefix.length + 1)
      const segments = relative.split('/')
      if (segments.some((segment) => !segment || segment === '.' || segment === '..' || segment.includes('\\'))) {
        throw Object.assign(new Error('invalid private storage path'), { code: 'INVALID_PATH' })
      }
      const target = resolve(dataRoot, 'design-studio', 'version-history', ...segments)
      const storageRoot = resolve(dataRoot, 'design-studio', 'version-history')
      if (!target.startsWith(`${storageRoot}/`)) throw Object.assign(new Error('invalid private storage path'), { code: 'INVALID_PATH' })
      return target
    }
    const target = resolve(path)
    if (target !== workspaceRoot && !target.startsWith(`${workspaceRoot}/`)) {
      throw Object.assign(new Error('workspace path escapes the isolated root'), { code: 'INVALID_PATH' })
    }
    return target
  }

  function assertContext(options) {
    assert.equal(options?.contextKey, contextKey)
  }

  const diskStat = stat
  const fs = {
    async stat(path, options) {
      assertContext(options)
      const target = hostPath(path)
      try {
        const info = await diskStat(target)
        return { exists: true, isDir: info.isDirectory(), isSymlink: false, size: info.size }
      } catch (error) {
        if (error?.code === 'ENOENT') return { exists: false }
        throw error
      }
    },
    async read(path, options) {
      assertContext(options)
      return { content: await readFile(hostPath(path), 'utf8') }
    },
    async mkdir(path, options) {
      assertContext(options)
      await mkdir(hostPath(path), { recursive: true })
    },
    async write(path, content, options) {
      assertContext(options)
      await writeFile(hostPath(path), content)
    },
    async rename(from, to, options) {
      assertContext(options)
      await diskRename(hostPath(from), hostPath(to))
    },
    async delete(path, options) {
      assertContext(options)
      await rm(hostPath(path), { force: true })
    },
  }
  const context = {
    workspace: workspaceRoot,
    contextKey,
    getSafePreview: () => ({ sanitized: true, srcdoc: historicalHtml }),
    aicode: {
      async context() { return { workspace: workspaceRoot, contextKey } },
      fs,
    },
  }

  class HistoryElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase()
      this.children = []
      this.parentNode = null
      this.dataset = {}
      this.attributes = new Map()
      this.listeners = new Map()
      this.className = ''
      this.disabled = false
      this.value = ''
      this._text = ''
    }

    get textContent() { return this._text + this.children.map((child) => child.textContent || '').join('') }
    set textContent(value) {
      this._text = String(value ?? '')
      for (const child of this.children) child.parentNode = null
      this.children = []
    }
    append(...nodes) { for (const node of nodes) if (node) this.appendChild(node) }
    appendChild(node) {
      if (node.parentNode) node.parentNode.removeChild(node)
      node.parentNode = this
      this.children.push(node)
      return node
    }
    replaceChildren(...nodes) {
      for (const child of this.children) child.parentNode = null
      this.children = []
      this._text = ''
      this.append(...nodes)
    }
    removeChild(node) {
      const index = this.children.indexOf(node)
      if (index >= 0) this.children.splice(index, 1)
      node.parentNode = null
    }
    setAttribute(name, value) { this.attributes.set(name, String(value)) }
    getAttribute(name) { return this.attributes.get(name) ?? null }
    addEventListener(type, listener) { this.listeners.set(type, listener) }
    removeEventListener(type) { this.listeners.delete(type) }
    contains(node) { return node === this || this.children.some((child) => child.contains(node)) }
  }

  const requireFromTest = createRequire(import.meta.url)
  const historyFeaturePath = resolve(projectRoot, 'src/features/history/index.js')
  const originalJsLoader = requireFromTest.extensions['.js']
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  let panelContext
  let cleanup
  try {
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: deterministicCrypto })
    requireFromTest.extensions['.js'] = (module, filename) => {
      if (resolve(filename) !== historyFeaturePath) return originalJsLoader(module, filename)
      const source = requireFromTest('node:fs').readFileSync(filename, 'utf8')
      module._compile(typescript.transpileModule(source, {
        fileName: filename,
        compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 },
      }).outputText, filename)
      const actualMount = module.exports.mount
      module.exports = (root, suppliedContext) => {
        panelContext = suppliedContext
        return actualMount(root, suppliedContext)
      }
    }
    globalThis.document = { createElement: (tagName) => new HistoryElement(tagName) }
    const panel = await historyLoader()
    const root = new HistoryElement('main')
    cleanup = panel.mount(root, context)
    assert.equal(panelContext.historyCapabilities.canSave, true)
    assert.equal(panelContext.historyCapabilities.canRestoreAsCopy, true)

    const savedState = await panelContext.callbacks.onSaveVersion()
    assert.equal(savedState.status, 'ready')
    assert.equal(savedState.versions.length, 1)
    assert.equal(savedState.versions[0].id, 'coresecurityhistorysnapshot')
    assert.equal(savedState.versions[0].html, '<main><h1>historical-snapshot-content</h1><p>saved-version-verified</p><input></main>')

    const restored = await panelContext.callbacks.onRestoreAsCopy({
      versionId: savedState.versions[0].id,
      outputPath: 'restored/history-copy.html',
    })
    const restoredPath = join(workspaceRoot, 'restored/history-copy.html')
    const restoredHtml = await readFile(restoredPath, 'utf8')
    assert.equal(restored.status, 'saved')
    assert.equal(restored.path, restoredPath)
    assert.equal(restored.bytes, Buffer.byteLength(restoredHtml))
    assert.notEqual(restoredPath, originalPath)
    assert.match(restoredHtml, /historical-snapshot-content/u)
    assert.match(restoredHtml, /saved-version-verified/u)
    assert.doesNotMatch(restoredHtml, /live-design-original|transient-secret|historyRestoreMarker/u)
    assert.equal((await stat(restoredPath)).isFile(), true)

    for (const outputPath of [
      '../outside-copy.html',
      outsideCopyPath,
      'README.md',
      '.private/history-copy.html',
      '%2e%2e/outside-copy.html',
      'restored\\outside-copy.html',
    ]) {
      await assert.rejects(
        panelContext.callbacks.onRestoreAsCopy({ versionId: savedState.versions[0].id, outputPath }),
        /导出目标路径必须是当前 workspace 内的安全相对文件路径|导出目标路径包含不安全的路径段|导出目标路径必须以 \.html 结尾/u,
        `accepted invalid output path: ${outputPath}`,
      )
    }
    await assert.rejects(
      panelContext.callbacks.onRestoreAsCopy({ versionId: 'missing-snapshot', outputPath: 'restored/missing.html' }),
      /所选安全快照已不在当前 workspace\/contextKey 的版本历史中/u,
    )
    await assert.rejects(
      panelContext.callbacks.onRestoreAsCopy({ versionId: savedState.versions[0].id, outputPath: 'restored/already-exists.html' }),
      /文件已存在或无法确认目标，拒绝覆盖/u,
    )

    assert.equal(await readFile(originalPath, 'utf8'), liveDesign)
    assert.equal(await readFile(readmePath, 'utf8'), liveReadme)
    assert.equal(await readFile(outsidePath, 'utf8'), outsideCanary)
    assert.equal(await readFile(existingCopyPath, 'utf8'), 'existing copy must not be overwritten')
    await assert.rejects(diskStat(outsideCopyPath), { code: 'ENOENT' })
  } finally {
    cleanup?.()
    if (originalJsLoader) requireFromTest.extensions['.js'] = originalJsLoader
    else delete requireFromTest.extensions['.js']
    restoreCrypto()
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
    else delete globalThis.document
  }
})

test('mobile background lifecycle suspends refreshes and resumes without accepting expired preview responses', adapterPath ? adapterTodo('mobileBackgroundLifecycle') : {}, async (t) => {
  if (capabilities.has('mobileBackgroundLifecycle')) {
    const { adapter } = await fixture(t)
    await adapter.transitionAppLifecycle('background')
    assert.equal((await adapter.getLifecycleSnapshot()).state, 'background')
    await adapter.transitionAppLifecycle('foreground')
    assert.equal((await adapter.getLifecycleSnapshot()).state, 'foreground')
    return
  }
  if (adapterPath) return

  const flush = () => new Promise(resolve => setImmediate(resolve))
  const page = createMobileLifecyclePage()
  await flush()
  assert.equal(page.calls.length, 1)
  assert.equal(page.calls[0].name, 'ui.studio.preview')
  assert.equal(page.calls[0].args.path, '/one')

  page.host.visible = false
  page.emit('hidden')
  page.refresh()
  assert.equal(page.get('empty-title').textContent, '已暂停预览')
  assert.equal(page.get('refresh-preview').disabled, false)

  Object.assign(page.host, { workspace: '/two', contextKey: 'two' })
  page.emit('contextChanged')
  page.emit('resumed')
  await flush()
  page.refresh()
  assert.equal(page.calls.length, 1)

  page.host.visible = true
  page.emit('resumed')
  await flush()
  assert.deepEqual(page.calls.map(call => call.args.path), ['/one', '/two'])
  assert.equal(page.studio.context.workspace, '/two')

  page.calls[0].resolve({ ok: false, error: { message: '旧项目' } })
  await flush()
  assert.equal(page.get('refresh-preview').disabled, true)
  assert.equal(page.get('source-url').textContent, '/two')

  page.calls[1].resolve({ ok: false, error: { message: '新项目' } })
  await flush()
  assert.equal(page.get('error-detail').textContent, '新项目')
  assert.equal(page.get('refresh-preview').disabled, false)

  page.window.emit('pagehide')
  assert.deepEqual(page.subscriptions(), [null, null])
})
