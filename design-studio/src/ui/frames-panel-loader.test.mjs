import assert from 'node:assert/strict'
import test from 'node:test'
import { webcrypto } from 'node:crypto'

import { createFramesPanelLoader } from './frames-panel-loader.mjs'

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const BUNDLE = {
  format: 1,
  frames: [{
    id: 'dsh',
    name: 'DSH 插件',
    desc: '随包插件框架',
    size: [1280, 800],
    frames: [
      { id: 'sidebar', name: '左侧栏入口', file: 'sidebar.html', desc: '侧栏入口槽位' },
      { id: 'settings', name: '设置分区', file: 'settings.html', desc: '设置分区槽位' },
    ],
  }],
}

function createHost({ workspace = '/workspace/one', contextKey = 'studio-one' } = {}) {
  let currentScope = { workspace, contextKey }
  const files = new Map()
  const calls = []
  return {
    files,
    calls,
    setScope(next) { currentScope = { ...next } },
    context: {
      workspace,
      contextKey,
      aicode: {
        async context() { return { ...currentScope } },
        fs: {
          async stat(path, options) {
            calls.push({ method: 'stat', path, options })
            return { exists: files.has(path), ...(files.has(path) ? { size: new TextEncoder().encode(files.get(path)).byteLength } : {}) }
          },
          async read(path, options) {
            calls.push({ method: 'read', path, options })
            if (!files.has(path)) throw Object.assign(new Error('missing'), { code: 'NOT_FOUND' })
            return { content: files.get(path) }
          },
          async mkdir(path, options) { calls.push({ method: 'mkdir', path, options }) },
          async write(path, content, options) {
            calls.push({ method: 'write', path, content, options })
            files.set(path, content)
          },
        },
      },
    },
  }
}

function createScreens() {
  return [{
    id: 'home',
    title: '首页',
    width: 390,
    height: 844,
    html: '<script>globalThis.pwned = true</script><img src="https://invalid.test/pixel.png">',
  }]
}

async function mountFrames(context, options = {}) {
  let panelContext
  let cleanupCount = 0
  const loader = await createFramesPanelLoader({
    loadModule: async () => ({
      mount(_root, nextContext) {
        panelContext = nextContext
        return () => { cleanupCount += 1 }
      },
    }),
    loadBundledFrames: async () => BUNDLE,
    cryptoImpl: webcrypto,
    ...options,
  })()
  const cleanup = loader.mount({}, context)
  return { panelContext, cleanup, get cleanupCount() { return cleanupCount } }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

function storageWrite(host) {
  return host.calls.filter((call) => call.method === 'write').at(-1)
}

test('loads bundled frame metadata and derives an image-only current-screen preview', async () => {
  const host = createHost()
  const screenCalls = []
  const previewCalls = []
  const mounted = await mountFrames({
    ...host.context,
    focusedId: 'home',
    getExportScreens() { screenCalls.push(true); return createScreens() },
    renderPreviewPng(id, signal) {
      previewCalls.push({ id, signal })
      return PNG
    },
  })

  await mounted.panelContext.loadFrames()
  const screen = await mounted.panelContext.getCurrentScreen()

  assert.equal(screenCalls.length >= 1, true)
  assert.equal(previewCalls.length >= 1, true)
  assert.equal(previewCalls.at(-1).id, 'home')
  assert.ok(previewCalls.at(-1).signal)
  assert.deepEqual(screen, {
    id: 'home',
    title: '首页',
    width: 390,
    height: 844,
    type: 'phone',
    source: 'export-screen:home',
    preview: PNG,
  })
  const frames = mounted.panelContext.getState().frames
  assert.deepEqual(frames.map((frame) => frame.id), ['bundled-dsh-sidebar', 'bundled-dsh-settings'])
  assert.ok(frames.every((frame) => frame.locked && frame.builtIn && !frame.canRename && !frame.canDelete))
  assert.equal(frames[0].type, 'desktop')
  assert.equal(Object.hasOwn(screen, 'html'), false)
  mounted.cleanup()
})

test('saves, renames, and deletes personal frames only in the scoped data URI', async () => {
  const host = createHost()
  const mounted = await mountFrames({
    ...host.context,
    focusedId: 'home',
    getExportScreens: () => createScreens(),
    renderPreviewPng: () => PNG,
  })
  await mounted.panelContext.loadFrames()
  await mounted.panelContext.getCurrentScreen()

  const saved = await mounted.panelContext.callbacks.onSaveFrame({ name: '我的首页', type: 'phone', preview: PNG })
  assert.equal(saved.frame.title, '我的首页')
  assert.equal(saved.frame.width, 390)
  assert.equal(saved.frame.height, 844)
  assert.equal(saved.frame.preview, PNG)
  assert.equal(saved.frame.locked, false)

  const firstWrite = storageWrite(host)
  assert.match(firstWrite.path, /^data:\/\/design-studio\/frames\/[a-f0-9]{64}\.json$/u)
  assert.equal(firstWrite.path.startsWith('/workspace/one/'), false)
  assert.deepEqual(firstWrite.options, { contextKey: 'studio-one' })
  const envelope = JSON.parse(firstWrite.content)
  assert.equal(envelope.kind, 'aicode-design-studio.frames')
  assert.deepEqual(envelope.scope, { workspace: '/workspace/one', contextKey: 'studio-one' })
  assert.equal(envelope.frames.length, 1)
  assert.equal(Object.hasOwn(envelope.frames[0], 'html'), false)

  const id = saved.frame.id
  const renamed = await mounted.panelContext.callbacks.onRenameFrame({ id, name: '首页（收藏）' })
  assert.equal(renamed.frame.title, '首页（收藏）')
  assert.equal(JSON.parse(storageWrite(host).content).frames[0].title, '首页（收藏）')

  const deleted = await mounted.panelContext.callbacks.onDeleteFrame({ id })
  assert.equal(deleted.frames.length, 2)
  assert.deepEqual(deleted.frames.map((frame) => frame.id), ['bundled-dsh-sidebar', 'bundled-dsh-settings'])
  assert.equal(JSON.parse(storageWrite(host).content).frames.length, 0)
  assert.ok(host.calls.every(({ path }) => path.startsWith('data://design-studio/frames')))
  mounted.cleanup()
})

test('keeps oversized PNGs out of the private frame envelope and reports the omission', async () => {
  const host = createHost()
  const oversizedPng = `data:image/png;base64,${'A'.repeat(400_000)}`
  const mounted = await mountFrames({
    ...host.context,
    getExportScreens: () => createScreens(),
    renderPreviewPng: () => oversizedPng,
  })
  await mounted.panelContext.loadFrames()
  await mounted.panelContext.getCurrentScreen()
  const saved = await mounted.panelContext.callbacks.onSaveFrame({ name: '仅保存尺寸' })

  assert.equal(saved.frame.preview, '')
  assert.equal(saved.frame.width, 390)
  assert.match(mounted.panelContext.getState().previewError, /超过本机画框大小限制/u)
  assert.ok(new TextEncoder().encode(storageWrite(host).content).byteLength < 512 * 1024)
  mounted.cleanup()
})

test('tracks the focused screen from the design store before producing its PNG preview', async () => {
  const host = createHost()
  let state = { focusedId: 'home' }
  const listeners = new Set()
  const rendered = []
  const mounted = await mountFrames({
    ...host.context,
    designStore: {
      getState() { return state },
      subscribe(listener) { listeners.add(listener); listener(state); return () => listeners.delete(listener) },
    },
    getExportScreens: () => [
      ...createScreens(),
      { id: 'settings', title: '设置', width: 390, height: 844, html: '<script>not executable</script>' },
    ],
    renderPreviewPng(id) { rendered.push(id); return PNG },
  })
  await flush()
  state = { focusedId: 'settings' }
  for (const listener of [...listeners]) listener(state)
  await flush()

  assert.equal(mounted.panelContext.getState().currentScreen.id, 'settings')
  assert.equal(rendered.at(-1), 'settings')
  mounted.cleanup()
})

test('separates personal frame storage by workspace and context key', async () => {
  const one = createHost({ workspace: '/workspace/one', contextKey: 'ctx-one' })
  const two = createHost({ workspace: '/workspace/two', contextKey: 'ctx-two' })
  const [first, second] = await Promise.all([
    mountFrames({ ...one.context, getExportScreens: () => createScreens(), renderPreviewPng: () => PNG }),
    mountFrames({ ...two.context, getExportScreens: () => createScreens(), renderPreviewPng: () => PNG }),
  ])
  await Promise.all([first.panelContext.loadFrames(), second.panelContext.loadFrames()])
  await Promise.all([first.panelContext.getCurrentScreen(), second.panelContext.getCurrentScreen()])
  await first.panelContext.callbacks.onSaveFrame({ name: '范围一' })
  await second.panelContext.callbacks.onSaveFrame({ name: '范围二' })

  assert.notEqual(storageWrite(one).path, storageWrite(two).path)
  assert.notEqual(storageWrite(one).options.contextKey, storageWrite(two).options.contextKey)
  first.cleanup()
  second.cleanup()
})

test('rejects a changed workspace before writing a personal frame', async () => {
  const host = createHost()
  const mounted = await mountFrames({
    ...host.context,
    getExportScreens: () => createScreens(),
    renderPreviewPng: () => PNG,
  })
  await mounted.panelContext.loadFrames()
  await mounted.panelContext.getCurrentScreen()
  host.setScope({ workspace: '/workspace/one', contextKey: 'different-context' })

  await assert.rejects(mounted.panelContext.callbacks.onSaveFrame({ name: '不应保存' }), /workspace 上下文已变化/u)
  assert.equal(storageWrite(host), undefined)
  mounted.cleanup()
})

test('stops a pending scoped write when the panel is disposed', async () => {
  const host = createHost()
  const originalContext = host.context.aicode.context
  let resolveContext
  let blockContext = false
  host.context.aicode.context = function () {
    if (blockContext) return new Promise((resolve) => { resolveContext = resolve })
    return originalContext()
  }
  const mounted = await mountFrames({
    ...host.context,
    getExportScreens: () => createScreens(),
    renderPreviewPng: () => PNG,
  })
  await mounted.panelContext.loadFrames()
  await mounted.panelContext.getCurrentScreen()
  blockContext = true

  const pendingSave = mounted.panelContext.callbacks.onSaveFrame({ name: '卸载时停止' })
  await flush()
  mounted.cleanup()
  resolveContext({ workspace: '/workspace/one', contextKey: 'studio-one' })
  await assert.rejects(pendingSave, /已卸载/u)
  assert.equal(storageWrite(host), undefined)
})

test('does not render or publish late preview results after unmount', async () => {
  const host = createHost()
  let resolveScreens
  let renderCount = 0
  let subscription
  const screenPromise = new Promise((resolve) => { resolveScreens = resolve })
  const mounted = await mountFrames({
    ...host.context,
    getExportScreens: () => screenPromise,
    renderPreviewPng() { renderCount += 1; return PNG },
    subscribe(listener) { subscription = listener; return () => { subscription = null } },
  })
  const received = []
  const unsubscribe = mounted.panelContext.subscribe((state) => received.push(state))
  const initialCount = received.length
  mounted.cleanup()
  resolveScreens(createScreens())
  await flush()
  subscription?.({ focusedId: 'home' })
  assert.equal(renderCount, 0)
  assert.equal(received.length, initialCount)
  unsubscribe()
  assert.equal(mounted.cleanupCount, 1)
})

test('exposes loading, empty-screen, and failed-bundle states without fabricating success', async () => {
  const host = createHost()
  let resolveBundle
  const bundlePromise = new Promise((resolve) => { resolveBundle = resolve })
  const loading = await mountFrames({
    ...host.context,
    getExportScreens: () => [],
    renderPreviewPng() { throw new Error('empty export must not render') },
  }, { loadBundledFrames: () => bundlePromise })
  assert.equal(loading.panelContext.getState().status, 'loading')
  resolveBundle(BUNDLE)
  await loading.panelContext.loadFrames()
  await loading.panelContext.getCurrentScreen()
  assert.equal(loading.panelContext.getState().status, 'ready')
  assert.equal(loading.panelContext.getState().currentScreen, null)
  assert.match(loading.panelContext.getState().previewError, /没有可导出的安全预览/u)
  loading.cleanup()

  const failed = await mountFrames(host.context, {
    loadBundledFrames: async () => { throw new Error('bundle unavailable') },
  })
  await assert.rejects(failed.panelContext.loadFrames(), /bundle unavailable/u)
  assert.equal(failed.panelContext.getState().status, 'error')
  assert.match(failed.panelContext.getState().error, /bundle unavailable/u)
  failed.cleanup()
})

test('keeps rendering safe frames when private storage is unavailable', async () => {
  const mounted = await mountFrames({
    workspace: '/workspace/one',
    contextKey: 'studio-one',
    getExportScreens: () => createScreens(),
    renderPreviewPng: () => PNG,
  })
  await mounted.panelContext.loadFrames()
  assert.equal(mounted.panelContext.getState().frames.length, 2)
  assert.match(mounted.panelContext.getState().storageError, /私有存储/u)
  assert.equal(mounted.panelContext.callbacks.onSaveFrame, undefined)
  mounted.cleanup()
})
