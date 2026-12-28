import test from 'node:test'
import assert from 'node:assert/strict'
import { ThumbnailManager } from './cache.mjs'

function deferred() {
  let resolve
  let reject
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function createManager({ renderThumbnail, ...options } = {}) {
  let renders = 0
  const manager = new ThumbnailManager({
    renderer: {
      cacheKey: 'test-renderer-v1',
      renderThumbnail: renderThumbnail || (async (input) => {
        renders++
        return { input, render: renders }
      }),
    },
    ...options,
  })
  return { manager, get renders() { return renders } }
}

function request(overrides = {}) {
  return {
    workspaceId: 'workspace-a',
    filePath: 'pages/home.html',
    fingerprint: 'hash-1',
    screenId: 'home-screen',
    renderOptions: { width: 320, height: 640 },
    ...overrides,
  }
}

test('validates the injected renderer and cache limits', () => {
  assert.throws(() => new ThumbnailManager(), /renderer\.renderThumbnail/)
  assert.throws(() => new ThumbnailManager({ renderer: { renderThumbnail() {} }, maxEntries: 0 }), /maxEntries/)
  assert.throws(() => new ThumbnailManager({ renderer: { renderThumbnail() {} }, ttlMs: 0 }), /ttlMs/)
})

test('deduplicates async renders and keys by screen, fingerprint, renderer, and canonical options', async () => {
  let resolveRender
  let renders = 0
  const { manager } = createManager({
    renderThumbnail: async (input, { signal }) => {
      renders++
      assert.equal(signal instanceof AbortSignal, true)
      if (renders === 1) {
        assert.equal(input.fingerprint, 'hash-1')
        assert.deepEqual(input.renderOptions, { height: 640, width: 320 })
        return new Promise((resolve) => { resolveRender = resolve })
      }
      return { input, render: renders }
    },
  })
  const first = manager.getThumbnail(request({ renderOptions: { width: 320, height: 640 } }))
  const second = manager.getThumbnail(request({ renderOptions: { height: 640, width: 320 } }))
  await Promise.resolve()
  assert.equal(renders, 1)
  const image = { kind: 'opaque-renderer-output' }
  resolveRender(image)
  assert.equal(await first, image)
  assert.equal(await second, image)
  assert.equal(await manager.getThumbnail(request({ filePath: 'pages\\home.html' })), image)
  assert.equal(renders, 1)

  const changedFingerprint = await manager.getThumbnail(request({ fingerprint: 'hash-2' }))
  const changedScreen = await manager.getThumbnail(request({ screenId: 'other-screen' }))
  const changedOptions = await manager.getThumbnail(request({ renderOptions: { width: 321, height: 640 } }))
  assert.equal(changedFingerprint.input.fingerprint, 'hash-2')
  assert.equal(changedScreen.input.screenId, 'other-screen')
  assert.equal(changedOptions.input.renderOptions.width, 321)
  assert.equal(renders, 4)
  assert.equal(manager.stats().entries, 4)
})

test('TTL expiry causes a new render without treating missing output as an image', async () => {
  let time = 10
  let renders = 0
  const { manager } = createManager({
    ttlMs: 100,
    now: () => time,
    renderThumbnail: async () => {
      renders++
      return renders === 1 ? { render: 1 } : { render: 2 }
    },
  })
  assert.deepEqual(await manager.getThumbnail(request()), { render: 1 })
  assert.deepEqual(await manager.getThumbnail(request()), { render: 1 })
  time = 110
  assert.deepEqual(await manager.getThumbnail(request()), { render: 2 })
  assert.equal(renders, 2)

  const { manager: emptyManager } = createManager({ renderThumbnail: async () => null })
  await assert.rejects(emptyManager.getThumbnail(request()), /no thumbnail/)
  assert.equal(emptyManager.stats().entries, 0)
})

test('invalidateFile drops cache entries and aborts pending stale renders', async () => {
  const pending = deferred()
  let firstRenderCount = 0
  let rendererSignal
  const { manager } = createManager({
    renderThumbnail: (_input, { signal }) => {
      firstRenderCount++
      rendererSignal = signal
      return pending.promise
    },
  })
  const running = manager.getThumbnail(request())
  await Promise.resolve()
  assert.equal(manager.invalidateFile({ filePath: 'pages/home.html' }), 1)
  assert.equal(firstRenderCount, 1)
  assert.equal(rendererSignal.aborted, true)
  await assert.rejects(running, { name: 'AbortError' })
  pending.resolve({ stale: true })
  await Promise.resolve()
  assert.equal(manager.stats().entries, 0)
  assert.equal(manager.stats().inFlight, 0)

  const stale = deferred()
  let retryRenders = 0
  const retryManager = createManager({ renderThumbnail: () => {
    retryRenders++
    return retryRenders === 1 ? stale.promise : Promise.resolve({ fresh: true })
  } }).manager
  const original = retryManager.getThumbnail(request())
  await Promise.resolve()
  retryManager.invalidateFile({ filePath: 'pages/home.html' })
  await assert.rejects(original, { name: 'AbortError' })
  stale.resolve({ stale: true })
  assert.deepEqual(await retryManager.getThumbnail(request()), { fresh: true })
  assert.equal(retryRenders, 2)
})

test('invalidation before the scheduled renderer call skips stale work', async () => {
  let renders = 0
  const { manager } = createManager({ renderThumbnail: async () => {
    renders++
    return { render: renders }
  } })
  const pending = manager.getThumbnail(request())
  manager.invalidateFile({ filePath: 'pages/home.html' })
  await assert.rejects(pending, { name: 'AbortError' })
  await Promise.resolve()
  assert.equal(renders, 0)
  assert.equal(manager.stats().entries, 0)
})

test('workspace switch clears entries and cancels requests from the previous workspace', async () => {
  const pending = deferred()
  const { manager } = createManager({ renderThumbnail: (input) => input.workspaceId === 'workspace-a' ? pending.promise : Promise.resolve({ workspace: input.workspaceId }) })
  const running = manager.getThumbnail(request())
  await Promise.resolve()
  const switched = await manager.getThumbnail(request({ workspaceId: 'workspace-b', fingerprint: 'hash-b' }))
  assert.deepEqual(switched, { workspace: 'workspace-b' })
  await assert.rejects(running, { name: 'AbortError' })
  pending.resolve({ stale: true })
  assert.equal(manager.stats().workspaceId, 'workspace-b')
  assert.equal(manager.stats().entries, 1)
  assert.equal(manager.invalidateFile({ workspaceId: 'workspace-a', filePath: 'pages/home.html' }), 0)
})

test('evicts least recently used screen and caps cache entries', async () => {
  const { manager } = createManager({ maxActiveScreens: 2, maxEntries: 3 })
  await manager.getThumbnail(request({ screenId: 'a', filePath: 'a.html' }))
  await manager.getThumbnail(request({ screenId: 'b', filePath: 'b.html' }))
  await manager.getThumbnail(request({ screenId: 'a', filePath: 'a.html', fingerprint: 'hash-2' }))
  await manager.getThumbnail(request({ screenId: 'c', filePath: 'c.html' }))
  assert.equal(manager.stats().activeScreens, 2)
  assert.equal(manager.stats().entries, 3)

  const before = manager.stats().entries
  await manager.getThumbnail(request({ screenId: 'a', filePath: 'a.html' }))
  assert.equal(manager.stats().entries, before)
  const newB = await manager.getThumbnail(request({ screenId: 'b', filePath: 'b.html' }))
  assert.equal(newB.input.screenId, 'b')
  assert.equal(manager.stats().activeScreens, 2)

  const limited = createManager({ maxEntries: 2 }).manager
  await limited.getThumbnail(request({ filePath: 'one.html', screenId: 'one' }))
  await limited.getThumbnail(request({ filePath: 'two.html', screenId: 'two' }))
  await limited.getThumbnail(request({ filePath: 'three.html', screenId: 'three' }))
  assert.equal(limited.stats().entries, 2)
})

test('clear cancels work and resets workspace state', async () => {
  const pending = deferred()
  const { manager } = createManager({ renderThumbnail: () => pending.promise })
  const running = manager.getThumbnail(request())
  await Promise.resolve()
  manager.clear()
  await assert.rejects(running, { name: 'AbortError' })
  assert.deepEqual(manager.stats(), {
    workspaceId: null,
    entries: 0,
    inFlight: 0,
    activeScreens: 0,
    maxEntries: 128,
    maxActiveScreens: 16,
    ttlMs: 30_000,
  })
})

test('rejects malformed request identities and render options', async () => {
  const { manager } = createManager()
  await assert.rejects(manager.getThumbnail(request({ workspaceId: ' ' })), /workspaceId/)
  await assert.rejects(manager.getThumbnail(request({ fingerprint: '' })), /fingerprint/)
  await assert.rejects(manager.getThumbnail(request({ renderOptions: { width: Number.NaN } })), /non-finite/)
  const cyclic = {}
  cyclic.self = cyclic
  await assert.rejects(manager.getThumbnail(request({ renderOptions: cyclic })), /cycle/)
})
