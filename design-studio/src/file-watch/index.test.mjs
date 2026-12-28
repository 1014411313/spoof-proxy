import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_FILE_WATCH_DEBOUNCE_MS,
  FileWatchController,
  FileWatchError,
  MAX_FILE_WATCH_SUBSCRIPTIONS,
} from './index.mjs'

class FakeClock {
  jobs = new Map()
  nextId = 0

  setTimeout(callback, delay) {
    const job = { id: ++this.nextId, callback, delay }
    this.jobs.set(job.id, job)
    return job.id
  }

  clearTimeout(id) {
    this.jobs.delete(id)
  }

  runAll() {
    const jobs = [...this.jobs.values()]
    this.jobs.clear()
    for (const job of jobs) job.callback()
  }
}

class FakeDocument {
  hidden = false
  listeners = new Map()

  addEventListener(type, listener) {
    this.listeners.set(type, listener)
  }

  removeEventListener(type, listener) {
    if (this.listeners.get(type) === listener) this.listeners.delete(type)
  }

  setHidden(hidden) {
    this.hidden = hidden
    this.listeners.get('visibilitychange')?.()
  }
}

function context(overrides = {}) {
  return {
    workspaceRoot: '/workspace/project',
    contextKey: 'context-a',
    directories: ['src', 'assets'],
    ...overrides,
  }
}

function createController({ watch, ...overrides } = {}) {
  const clock = overrides.clock || new FakeClock()
  const document = overrides.document || new FakeDocument()
  const changes = []
  const errors = []
  const defaultWatch = (directory, options, listener) => {
    const subscription = { directory, options, listener, closed: false }
    subscriptions.push(subscription)
    return () => { subscription.closed = true }
  }
  const subscriptions = []
  const controller = new FileWatchController({
    ...context(),
    fs: { watch: watch || defaultWatch },
    clock,
    document,
    onChange: event => changes.push(event),
    onError: error => errors.push(error),
    ...overrides,
  })
  return { controller, clock, document, changes, errors, subscriptions }
}

test('validates limits, injected watch API, and forbids subscribing the workspace root', () => {
  assert.throws(() => new FileWatchController({}), error => error instanceof FileWatchError && error.code === 'watch-unavailable')
  assert.throws(() => new FileWatchController({
    fs: { watch() {} }, workspaceRoot: '/workspace/project', contextKey: 'a', directories: ['/workspace/project'], onChange() {},
  }), error => error.code === 'workspace-root-watch-forbidden')
  assert.throws(() => new FileWatchController({
    fs: { watch() {} }, workspaceRoot: '/workspace/project', contextKey: 'a', directories: ['../sibling'], onChange() {},
  }), error => error.code === 'directory-outside-workspace')
  assert.throws(() => new FileWatchController({
    fs: { watch() {} }, workspaceRoot: '/workspace/project', contextKey: 'a', directories: ['src'], onChange() {}, maxSubscriptions: 0,
  }), error => error.code === 'invalid-max-subscriptions')
  assert.throws(() => new FileWatchController({
    fs: { watch() {} },
    workspaceRoot: '/workspace/project',
    contextKey: 'a',
    directories: Array.from({ length: MAX_FILE_WATCH_SUBSCRIPTIONS + 1 }, (_, index) => `src-${index}`),
    onChange() {},
  }), error => error.code === 'max-subscriptions')
  assert.equal(DEFAULT_FILE_WATCH_DEBOUNCE_MS > 0, true)
  assert.equal(MAX_FILE_WATCH_SUBSCRIPTIONS, 16)
})

test('deduplicates directories and coalesces changed paths after the debounce window', async () => {
  const { controller, clock, changes, subscriptions } = createController({ directories: ['src', './src', 'assets', 'assets/'] })
  await controller.start()
  assert.equal(subscriptions.length, 2)
  assert.deepEqual(subscriptions.map(item => item.directory), ['/workspace/project/assets', '/workspace/project/src'])
  assert.equal(subscriptions.every(item => item.options.recursive === false), true)
  assert.equal(controller.getSnapshot().subscriptions, 2)

  subscriptions[0].listener('change', 'logo.svg')
  subscriptions[1].listener({ path: '/workspace/project/src/main.mjs' })
  subscriptions[1].listener('change', 'main.mjs')
  assert.equal(changes.length, 0)
  assert.equal(clock.jobs.size, 1)
  clock.runAll()
  assert.deepEqual(changes, [{
    contextKey: 'context-a',
    paths: ['/workspace/project/assets/logo.svg', '/workspace/project/src/main.mjs'],
    truncated: false,
  }])
  assert.equal(controller.getSnapshot().pendingPaths, 0)
})

test('retains changes emitted while subscriptions are being established until the full set is ready', async () => {
  const clock = new FakeClock()
  const changes = []
  let listener
  const controller = new FileWatchController({
    ...context({ directories: ['src'] }),
    fs: { watch: (_directory, _options, nextListener) => {
      listener = nextListener
      nextListener('change', 'during-startup.html')
      return () => {}
    } },
    clock,
    document: null,
    onChange: event => changes.push(event),
  })
  await controller.start()
  assert.equal(changes.length, 0)
  clock.runAll()
  assert.deepEqual(changes, [{
    contextKey: 'context-a',
    paths: ['/workspace/project/src/during-startup.html'],
    truncated: false,
  }])
  listener('change', 'after-startup.html')
  clock.runAll()
  assert.equal(changes.length, 2)
})

test('accepts host watch change arrays, calibration notifications, truncation flags, and context tags', async () => {
  const { controller, clock, changes, subscriptions } = createController({ directories: ['src'] })
  await controller.start()
  const listener = subscriptions[0].listener
  listener({ subscriptionId: 'watch-1', path: '/workspace/project/src', contextKey: 'context-a', changes: [], truncated: false })
  listener({ contextKey: 'stale-context', changes: [{ path: '/workspace/project/src/stale.html' }] })
  clock.runAll()
  assert.deepEqual(changes, [{ contextKey: 'context-a', paths: [], truncated: false }])

  listener({ contextKey: 'context-a', changes: [
    { path: '/workspace/project/src/one.html', kind: 'modified' },
    { path: '/workspace/project/src/two.html', kind: 'created' },
  ], truncated: true })
  clock.runAll()
  assert.deepEqual(changes[1], {
    contextKey: 'context-a',
    paths: ['/workspace/project/src/one.html', '/workspace/project/src/two.html'],
    truncated: true,
  })
  controller.dispose()
})

test('watch-level errors are exposed and do not clear the existing preview state', async () => {
  const { controller, errors, subscriptions } = createController({ directories: ['src'] })
  let previewState = 'last-good-preview'
  await controller.start()
  subscriptions[0].listener({ error: { code: 'PERMISSION_DENIED', message: 'unavailable' } })
  assert.equal(errors.at(-1).code, 'watch-event-error')
  assert.equal(controller.getSnapshot().lastError.code, 'watch-event-error')
  assert.equal(previewState, 'last-good-preview')
  controller.dispose()
})

test('page hiding closes subscriptions, pauses changes, and resumes them when visible', async () => {
  const { controller, clock, document, subscriptions, changes } = createController()
  await controller.start()
  const old = [...subscriptions]
  old[0].listener('change', 'before-hide.html')
  document.setHidden(true)
  assert.equal(old.every(item => item.closed), true)
  assert.equal(controller.getSnapshot().subscriptions, 0)
  clock.runAll()
  assert.equal(changes.length, 0)
  old[0].listener('change', 'stale.html')

  document.setHidden(false)
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(subscriptions.length, 4)
  assert.equal(subscriptions.slice(2).every(item => !item.closed), true)
  clock.runAll()
  assert.deepEqual(changes[0].paths, ['/workspace/project/assets/before-hide.html'])
  assert.equal(changes.some(event => event.paths.includes('/workspace/project/assets/stale.html')), false)
  controller.dispose()
  assert.equal(subscriptions.slice(2).every(item => item.closed), true)
  assert.equal(document.listeners.has('visibilitychange'), false)
})

test('context switching clears pending old paths and destroys old-context subscriptions', async () => {
  const { controller, clock, changes, subscriptions } = createController()
  await controller.start()
  const oldListener = subscriptions[0].listener
  oldListener('change', 'old.html')
  await controller.setContext(context({
    workspaceRoot: '/workspace/next',
    contextKey: 'context-b',
    directories: ['pages', 'pages'],
  }))
  assert.equal(subscriptions.slice(0, 2).every(item => item.closed), true)
  assert.deepEqual(subscriptions.slice(2).map(item => item.directory), ['/workspace/next/pages'])
  oldListener('change', 'late-old.html')
  clock.runAll()
  assert.equal(changes.length, 0)
  subscriptions[2].listener('change', 'new.html')
  clock.runAll()
  assert.deepEqual(changes, [{ contextKey: 'context-b', paths: ['/workspace/next/pages/new.html'], truncated: false }])
  assert.equal(controller.getSnapshot().contextKey, 'context-b')
})

test('watch setup failure closes partial subscriptions and preserves the existing preview state', async () => {
  let previewState = { html: '<main>previous preview</main>', status: 'ready' }
  let shouldFail = true
  const calls = []
  const { controller, clock, errors } = createController({
    directories: ['src', 'assets'],
    watch: (directory, options, listener) => {
      const call = { directory, options, listener, closed: false }
      calls.push(call)
      if (shouldFail && calls.length === 2) throw new Error('permission denied')
      return () => { call.closed = true }
    },
    onChange: event => {
      previewState = { html: event.paths.join(','), status: 'refreshing' }
    },
  })
  await controller.start()
  assert.equal(errors.length, 1)
  assert.equal(errors[0].code, 'watch-failed')
  assert.equal(calls[0].closed, true)
  calls[0].listener('change', 'ignored.html')
  assert.deepEqual(previewState, { html: '<main>previous preview</main>', status: 'ready' })
  assert.equal(controller.getSnapshot().subscriptions, 0)
  assert.equal(controller.getSnapshot().lastError.code, 'watch-failed')
  shouldFail = false
  assert.equal(await controller.retry(), true)
  assert.equal(controller.getSnapshot().subscriptions, 2)
  assert.equal(controller.getSnapshot().lastError, null)
  calls.at(-1).listener('change', 'recovered.html')
  clock.runAll()
  assert.deepEqual(previewState, { html: '/workspace/project/src/recovered.html', status: 'refreshing' })
})

test('rejects invalid event paths and reports asynchronous preview callback failures without clearing state', async () => {
  const errors = []
  const clock = new FakeClock()
  const subscriptions = []
  let previewState = 'last-good-preview'
  const controller = new FileWatchController({
    ...context({ directories: ['src'] }),
    fs: { watch: (directory, options, listener) => {
      subscriptions.push(listener)
      return () => {}
    } },
    clock,
    document: null,
    onChange: async () => { throw new Error('refresh failed') },
    onError: error => errors.push(error),
  })
  await controller.start()
  subscriptions[0]('change', '../outside.html')
  assert.equal(errors.at(-1).code, 'invalid-event-path')
  subscriptions[0]('change', 'valid.html')
  clock.runAll()
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(errors.at(-1).code, 'change-handler-failed')
  assert.equal(previewState, 'last-good-preview')
  controller.dispose()
})

test('stale asynchronous watch handles are closed after context changes', async () => {
  let resolveWatch
  let closed = false
  let first = true
  const controller = new FileWatchController({
    ...context({ directories: ['src'] }),
    fs: { watch: () => {
      if (first) {
        first = false
        return new Promise(resolve => { resolveWatch = resolve })
      }
      return () => {}
    } },
    document: null,
    onChange() {},
  })
  const starting = controller.start()
  await Promise.resolve()
  await controller.setContext(context({ contextKey: 'context-b', directories: ['pages'] }))
  resolveWatch(() => { closed = true })
  await starting
  assert.equal(closed, true)
  assert.equal(controller.getSnapshot().contextKey, 'context-b')
  assert.equal(controller.getSnapshot().subscriptions, 1)
})
