import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { createGalleryPanelLoader, galleryItemMessage } from './gallery-panel-loader.mjs'

const filenames = [
  'styles.json', 'motion.json', 'frames.json', 'materials-index.json', 'photos-index.json',
  'art-previews.json', 'component-previews.json', 'design-previews.json',
  'object-previews.json', 'photo-previews.json', 'texture-previews.json',
]
const dataUrl = (name) => new URL(`../assets/data/${name}`, import.meta.url)
const readData = async (name) => JSON.parse(await readFile(dataUrl(name), 'utf8'))

async function waitForStatus(panelContext, expected = 'success') {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const snapshot = panelContext.getGalleryState()
    if (snapshot.status === expected) return snapshot
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.equal(panelContext.getGalleryState().status, expected)
  return panelContext.getGalleryState()
}

async function loadGallery({ loadJson, context = {}, onMount } = {}) {
  const loader = await createGalleryPanelLoader({
    loadJson,
    loadModule: async () => ({
      mount(_root, panelContext) {
        onMount?.(panelContext)
        return () => {}
      },
    }),
  })()
  const cleanup = loader.mount({}, context)
  return { cleanup }
}

test('gallery loader requires the filename-based packaged JSON adapter', () => {
  assert.throws(() => createGalleryPanelLoader(), /loadJson\(filename\)/u)
})

test('loads the five local catalogs and all 460 gallery previews without the icon pack', async () => {
  const calls = []
  let panelContext
  await loadGallery({
    loadJson: async (filename) => {
      calls.push(filename)
      return readData(filename)
    },
    onMount(context) { panelContext = context },
  })
  await waitForStatus(panelContext)

  assert.deepEqual(calls.sort(), [...filenames].sort())
  const snapshot = panelContext.getGalleryState()
  assert.equal(snapshot.status, 'success')
  assert.equal(snapshot.catalog.templates.length, 4)
  assert.equal(snapshot.catalog.styles.length, 25)
  assert.equal(snapshot.catalog.components.length, 168)
  assert.equal(snapshot.catalog.materials.length, 199)
  assert.equal(snapshot.catalog.photos.length, 64)
  assert.equal(snapshot.catalog.styles.find((item) => item.id === 'minimal').c.bg, '#FAFAF9')
  assert.equal(snapshot.catalog.components.find((item) => item.id === 'like-jelly').type, 'motion')
  assert.equal(snapshot.catalog.photos[0].description, snapshot.catalog.photos[0].alt)
  for (const item of Object.values(snapshot.catalog).flat()) {
    assert.match(item.previewUrl, /^data:image\/webp;base64,UklGR/u, item.id)
  }
})

test('resolves current scope before and after queue acceptance and sends only the selected bounded metadata', async () => {
  const calls = []
  const scope = { workspace: '/workspace/project', contextKey: 'studio', sessionId: 'session-1' }
  let panelContext
  await loadGallery({
    loadJson: async (filename) => readData(filename),
    context: {
      ...scope,
      aicode: {
        async context() { calls.push(['context']); return { ...scope } },
        chat: {
          async sendMessage(sessionId, message) {
            calls.push(['sendMessage', sessionId, message])
            return { accepted: true, sessionId }
          },
        },
      },
    },
    onMount(context) { panelContext = context },
  })
  await waitForStatus(panelContext)

  const photo = panelContext.getGalleryState().catalog.photos.find((item) => item.id === 'food-01')
  assert.deepEqual(await panelContext.onUseGalleryItem(photo, { category: 'photos' }), {
    status: 'queued', service: 'ai-session', accepted: true, sessionId: scope.sessionId,
  })
  assert.equal(calls.filter(([kind]) => kind === 'context').length, 2)
  const sent = calls.find(([kind]) => kind === 'sendMessage')
  assert.equal(sent[1], scope.sessionId)
  assert.match(sent[2], /照片文件未随包提供/u)
  assert.match(sent[2], /food-01/u)
  assert.match(sent[2], /AI 生成/u)
  assert.doesNotMatch(sent[2], /data:image|base64/u)
  assert.doesNotMatch(sent[2], /https?:\/\//u)
})

test('uses a supplied gallery/conversation callback and preserves unrelated callbacks', async () => {
  const calls = []
  const scope = { workspace: '/workspace/project', contextKey: 'studio', sessionId: 'session-custom' }
  let panelContext
  const custom = async (record, options) => {
    calls.push({ record, options })
    return { accepted: true, sessionId: scope.sessionId }
  }
  const unrelated = () => 'kept'
  await loadGallery({
    loadJson: async (filename) => readData(filename),
    context: {
      ...scope,
      callbacks: { onAddAssetToConversation: custom, onOther: unrelated },
      aicode: { async context() { return { ...scope } }, chat: { async sendMessage() { throw new Error('must not use fallback') } } },
    },
    onMount(context) { panelContext = context },
  })
  await waitForStatus(panelContext)
  const style = panelContext.getGalleryState().catalog.styles[0]

  const response = await panelContext.onUseGalleryItem(style, { category: 'styles' })
  assert.equal(response.sessionId, scope.sessionId)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].record, style)
  assert.equal(calls[0].options.sessionId, scope.sessionId)
  assert.equal(panelContext.callbacks.onOther, unrelated)
})

test('does not send when mounted workspace, context key or session becomes stale', async () => {
  const mounted = { workspace: '/workspace/project', contextKey: 'studio', sessionId: 'session-1' }
  for (const key of ['workspace', 'contextKey', 'sessionId']) {
    let current = { ...mounted }
    let sendCount = 0
    let panelContext
    await loadGallery({
      loadJson: async (filename) => readData(filename),
      context: {
        ...mounted,
        aicode: {
          async context() { return { ...current } },
          chat: { async sendMessage() { sendCount += 1; return { accepted: true, sessionId: mounted.sessionId } } },
        },
      },
      onMount(context) { panelContext = context },
    })
    await waitForStatus(panelContext)
    current = { ...current, [key]: key === 'workspace' ? '/workspace/other' : `${current[key]}-other` }
    await assert.rejects(panelContext.onUseGalleryItem({ id: 'style-1', title: '风格', type: 'style', category: 'styles' }), /已变化/u)
    assert.equal(sendCount, 0)
  }
})

test('checks scope again after the send callback and rejects declined or mismatched responses', async () => {
  const mounted = { workspace: '/workspace/project', contextKey: 'studio', sessionId: 'session-1' }
  let current = { ...mounted }
  let sendCount = 0
  let panelContext
  await loadGallery({
    loadJson: async (filename) => readData(filename),
    context: {
      ...mounted,
      aicode: {
        async context() { return { ...current } },
        chat: {
          async sendMessage() {
            sendCount += 1
            current = { ...current, sessionId: 'session-2' }
            return { accepted: true, sessionId: mounted.sessionId }
          },
        },
      },
    },
    onMount(context) { panelContext = context },
  })
  await waitForStatus(panelContext)
  await assert.rejects(panelContext.onUseGalleryItem({ id: 'template-1', title: '外框', type: 'frame', category: 'templates' }), /已变化/u)
  assert.equal(sendCount, 1)

  for (const response of [{ accepted: false }, { accepted: true, sessionId: 'other-session' }]) {
    let currentScope = { ...mounted }
    let callbacks
    await loadGallery({
      loadJson: async (filename) => readData(filename),
      context: {
        ...mounted,
        aicode: { async context() { return { ...currentScope } }, chat: { async sendMessage() { return response } } },
      },
      onMount(context) { callbacks = context },
    })
    await waitForStatus(callbacks)
    await assert.rejects(callbacks.onUseGalleryItem({ id: 'component-1', title: '组件', type: 'motion', category: 'components' }), /未确认接受/u)
  }
})

test('reports missing session or scope capabilities without creating a send callback', async () => {
  for (const context of [
    { workspace: '/workspace/project', contextKey: 'studio', aicode: { async context() { return {} }, chat: { async sendMessage() { throw new Error('no') } } } },
    { sessionId: 'session-1', aicode: { chat: { async sendMessage() { throw new Error('no') } } } },
  ]) {
    let panelContext
    await loadGallery({ loadJson: async (filename) => readData(filename), context, onMount(value) { panelContext = value } })
    await waitForStatus(panelContext)
    assert.equal(panelContext.onUseGalleryItem, undefined)
    assert.match(panelContext.gallerySendUnavailableMessage, /sessionId|workspace/u)
  }
})

test('stops loader subscribers and rejects sends after disposal', async () => {
  const scope = { workspace: '/workspace/project', contextKey: 'studio', sessionId: 'session-1' }
  let panelContext
  let sendCount = 0
  let cleanup
  const loaded = await loadGallery({
    loadJson: async (filename) => readData(filename),
    context: {
      ...scope,
      aicode: {
        async context() { return { ...scope } },
        chat: { async sendMessage() { sendCount += 1; return { accepted: true, sessionId: scope.sessionId } } },
      },
    },
    onMount(context) { panelContext = context },
  })
  cleanup = loaded.cleanup
  await waitForStatus(panelContext)
  cleanup()
  await assert.rejects(panelContext.onUseGalleryItem({ id: 'style-1', title: '风格', type: 'style', category: 'styles' }), /已关闭/u)
  assert.equal(sendCount, 0)
  assert.equal(panelContext.getGalleryState().status, 'success')
})

test('shows a recoverable error and reloads the packaged data on retry', async () => {
  let shouldFail = true
  const calls = []
  let panelContext
  await loadGallery({
    loadJson: async (filename) => {
      calls.push(filename)
      if (shouldFail && filename === 'motion.json') throw new Error('本地索引不可读')
      return readData(filename)
    },
    onMount(context) { panelContext = context },
  })
  await waitForStatus(panelContext, 'error')
  assert.equal(panelContext.getGalleryState().status, 'error')
  assert.match(panelContext.getGalleryState().error.message, /本地索引不可读/u)

  shouldFail = false
  await panelContext.onRetryGalleryLoad()
  assert.equal(panelContext.getGalleryState().status, 'success')
  assert.equal(panelContext.getGalleryState().catalog.components.length, 168)
  assert.equal(calls.filter((filename) => filename === 'motion.json').length, 2)
})

test('metadata-only message is explicit and serialized within a bounded plain-text request', () => {
  const message = galleryItemMessage({
    id: 'photo-1',
    title: { zh: '照片描述' },
    category: 'photos',
    type: 'photo',
    alt: '海边日落',
    license: '未声明',
    tags: ['海边', '落日'],
    resource: { package: 'not-installed', relativePath: 'photos/photo-1.jpg' },
  })
  assert.match(message, /照片文件未随包提供/u)
  assert.match(message, /photos\/photo-1\.jpg/u)
  assert.doesNotMatch(message, /附件|已导入/u)
  assert.ok(message.length < 16000)
  assert.ok(filenames.every((name) => !name.startsWith('http')))
})

test('loads component source only by ID through aicode.invoke and returns bounded text without executing it', async () => {
  const scope = { workspace: '/workspace/project', contextKey: 'studio', sessionId: 'session-source' }
  const calls = []
  let panelContext
  const packaged = {
    offline: true,
    matchMode: 'id',
    count: 1,
    items: [{
      id: 'component-1',
      resource: { status: 'inline' },
      snippet: { html: '<div data-comp="component-1"></div>', css: '.item { color: red }', js: 'console.log("preview only")' },
      source: { name: 'MIT sample' },
      license: 'MIT',
    }],
  }
  await loadGallery({
    loadJson: async (filename) => readData(filename),
    context: {
      ...scope,
      aicode: {
        async context() { return { ...scope } },
        async invoke(handler, args) {
          calls.push([handler, args])
          return { ok: true, status: 'ok', result: { text: ['真实组件源码。', JSON.stringify(packaged, null, 2)].join(String.fromCharCode(10)) } }
        },
      },
    },
    onMount(value) { panelContext = value },
  })
  await waitForStatus(panelContext)
  const source = await panelContext.onLoadGalleryComponentSource('component-1')
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], ['tools.find_components', { id: 'component-1' }])
  assert.equal(source.id, 'component-1')
  assert.match(source.code, /<style data-comp>/u)
  assert.equal(source.code.includes('console.log'), true)
  assert.equal(source.license, 'MIT')
})

test('rejects stale, disposed, missing, and oversized component source responses', async () => {
  const mounted = { workspace: '/workspace/project', contextKey: 'studio', sessionId: 'session-source' }
  let current = { ...mounted }
  let panelContext
  let invokeCount = 0
  const packaged = { offline: true, matchMode: 'id', count: 1, items: [{ id: 'component-1', resource: { status: 'inline' }, snippet: { html: '<div data-comp="component-1"></div>', css: '.item {}', js: '' } }] }
  let cleanup
  const loaded = await loadGallery({
    loadJson: async (filename) => readData(filename),
    context: {
      ...mounted,
      aicode: {
        async context() { return { ...current } },
        async invoke() {
          invokeCount += 1
          current = { ...current, sessionId: 'session-changed' }
          return { ok: true, status: 'ok', result: { text: ['real', JSON.stringify(packaged)].join(String.fromCharCode(10)) } }
        },
      },
    },
    onMount(value) { panelContext = value },
  })
  cleanup = loaded.cleanup
  await waitForStatus(panelContext)
  await assert.rejects(panelContext.onLoadGalleryComponentSource('component-1'), /已变化/u)
  assert.equal(invokeCount, 1)
  cleanup()
  await assert.rejects(panelContext.onLoadGalleryComponentSource('component-1'), /已关闭/u)

  current = { ...mounted }
  const invalidResponses = [
    { ok: false, status: 'unavailable', result: { text: '源码包缺失' } },
    { ok: true, status: 'ok', result: { text: ['real', JSON.stringify({ ...packaged, items: [{ ...packaged.items[0], resource: { status: 'source-unavailable' } }] })].join(String.fromCharCode(10)) } },
    { ok: true, status: 'ok', result: { text: ['real', JSON.stringify({ ...packaged, items: [{ ...packaged.items[0], snippet: { html: '<div data-comp="component-1"></div>', css: '.item {}', js: 'x'.repeat(24577) } }] })].join(String.fromCharCode(10)) } },
  ]
  for (const response of invalidResponses) {
    let value
    await loadGallery({
      loadJson: async (filename) => readData(filename),
      context: { ...mounted, aicode: { async context() { return { ...mounted } }, async invoke() { return response } } },
      onMount(context) { value = context },
    })
    await waitForStatus(value)
    await assert.rejects(value.onLoadGalleryComponentSource('component-1'), /未返回|缺失|上限/u)
  }
})

test('rejects a pending component-source result when the panel is disposed', async () => {
  const scope = { workspace: '/workspace/project', contextKey: 'studio', sessionId: 'session-source' }
  let resolveInvoke
  let startedResolve
  const started = new Promise((resolve) => { startedResolve = resolve })
  let panelContext
  const loaded = await loadGallery({
    loadJson: async (filename) => readData(filename),
    context: {
      ...scope,
      aicode: {
        async context() { return { ...scope } },
        invoke() {
          startedResolve()
          return new Promise((resolve) => { resolveInvoke = resolve })
        },
      },
    },
    onMount(value) { panelContext = value },
  })
  await waitForStatus(panelContext)
  const request = panelContext.onLoadGalleryComponentSource('component-1')
  await started
  loaded.cleanup()
  resolveInvoke({ ok: true, status: 'ok', result: { text: ['real', JSON.stringify({
    offline: true,
    matchMode: 'id',
    count: 1,
    items: [{ id: 'component-1', resource: { status: 'inline' }, snippet: { html: '<div data-comp="component-1"></div>', css: '.item {}', js: '' } }],
  })].join(String.fromCharCode(10)) } })
  await assert.rejects(request, /已关闭/u)
})
