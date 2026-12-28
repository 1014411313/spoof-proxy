import test from 'node:test'
import assert from 'node:assert/strict'
import { createStudioOverlay } from '../src/ui/studio-overlay.mjs'

const FRAME_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB'

class FakeClock {
  #now = 0
  #nextId = 0
  #jobs = new Map()

  setTimeout(callback, delay = 0) {
    const id = ++this.#nextId
    this.#jobs.set(id, { callback, at: this.#now + Math.max(0, Number(delay) || 0) })
    return id
  }

  clearTimeout(id) {
    this.#jobs.delete(id)
  }

  tick(duration) {
    const end = this.#now + duration
    for (;;) {
      const next = [...this.#jobs.entries()]
        .filter(([, job]) => job.at <= end)
        .sort((left, right) => left[1].at - right[1].at || left[0] - right[0])[0]
      if (!next) break
      const [id, job] = next
      this.#jobs.delete(id)
      this.#now = job.at
      job.callback()
    }
    this.#now = end
  }

  get pending() {
    return this.#jobs.size
  }
}

async function withFakeClock(run) {
  const originalSetTimeout = globalThis.setTimeout
  const originalClearTimeout = globalThis.clearTimeout
  const clock = new FakeClock()
  globalThis.setTimeout = clock.setTimeout.bind(clock)
  globalThis.clearTimeout = clock.clearTimeout.bind(clock)
  try {
    return await run(clock)
  } finally {
    globalThis.setTimeout = originalSetTimeout
    globalThis.clearTimeout = originalClearTimeout
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

async function settle() {
  for (let index = 0; index < 8; index += 1) await Promise.resolve()
}

function makeHarness({ createOverlay, renderPng, invoke, timeoutMs = 10_000, retryMs = 250 } = {}) {
  const createCalls = []
  const invokeCalls = []
  const closeCalls = []
  const renderCalls = []
  const states = []
  let requestNumber = 0

  const overlay = createStudioOverlay({
    bridge: {
      overlay: {
        create: async (options) => {
          createCalls.push(options)
          return createOverlay ? createOverlay(options) : { overlayId: 'overlay-1' }
        },
        close: async (overlayId) => {
          closeCalls.push(overlayId)
        },
      },
      invoke: async (method, params) => {
        invokeCalls.push({ method, params })
        return invoke ? invoke(method, params) : { ok: true }
      },
    },
    document: {},
    makeRequestId: () => `request-${++requestNumber}`,
    renderPng: (screenId, signal, dimensions) => {
      renderCalls.push({ screenId, signal, dimensions })
      return renderPng ? renderPng(screenId, signal, dimensions) : FRAME_PNG
    },
    timeoutMs,
    retryMs,
  })
  overlay.subscribe((state) => states.push({ ...state }))
  return { overlay, createCalls, invokeCalls, closeCalls, renderCalls, states }
}

function message(overlayId, type, requestId) {
  return { overlayId, type, ...(requestId === undefined ? {} : { requestId }) }
}

function payloads(harness) {
  return harness.invokeCalls.map(({ params }) => params.payload)
}

test('studio sender renders and sends only after matching window and request acknowledgements', async () => {
  await withFakeClock(async () => {
    const harness = makeHarness()
    await harness.overlay.show({ deviceId: 'device-1', screenId: 'screen-1', width: 640, height: 480 })
    const requestId = payloads(harness).find((payload) => payload.type === 'studio.ping').requestId

    assert.deepEqual(harness.createCalls, [{ surface: 'preview', visibilityPolicy: 'foreground' }])
    harness.overlay.receive(message('other-overlay', 'studio.ready', requestId))
    harness.overlay.receive(message('overlay-1', 'studio.ready', 'stale-request'))
    await settle()
    assert.equal(harness.renderCalls.length, 0)

    harness.overlay.receive(message('overlay-1', 'studio.ready', requestId))
    await settle()
    assert.deepEqual(harness.renderCalls.map(({ screenId, dimensions }) => ({ screenId, dimensions })), [
      { screenId: 'screen-1', dimensions: { width: 640, height: 480 } },
    ])
    assert.equal(harness.renderCalls[0].signal.aborted, false)
    assert.deepEqual(payloads(harness).find((payload) => payload.type === 'studio.frame'), {
      type: 'studio.frame',
      requestId,
      png: FRAME_PNG,
      width: 640,
      height: 480,
    })

    harness.overlay.receive(message('other-overlay', 'studio.shown', requestId))
    harness.overlay.receive(message('overlay-1', 'studio.shown', 'stale-request'))
    assert.notEqual(harness.states.at(-1).status, 'shown')
    harness.overlay.receive(message('overlay-1', 'studio.shown', requestId))
    assert.deepEqual(harness.states.at(-1), {
      status: 'shown',
      deviceId: 'device-1',
      message: '静态预览已显示在悬浮窗中。',
    })
    assert.equal(harness.invokeCalls.filter(({ params }) => params.payload.type === 'studio.frame').length, 1)
  })
})

test('slow window creation is closed when the sender exits before creation completes', async () => {
  await withFakeClock(async (clock) => {
    const creation = deferred()
    const harness = makeHarness({ createOverlay: () => creation.promise, timeoutMs: 40 })
    const showing = harness.overlay.show({ deviceId: 'device-1', screenId: 'screen-1', width: 320, height: 240 })

    assert.equal(clock.pending, 1)
    harness.overlay.close()
    assert.equal(clock.pending, 0)
    creation.resolve({ overlayId: 'late-overlay' })
    await showing
    await settle()

    assert.deepEqual(harness.closeCalls, ['late-overlay'])
    assert.deepEqual(harness.invokeCalls, [])
    assert.equal(harness.renderCalls.length, 0)
    assert.equal(harness.states.at(-1).status, 'idle')
  })
})

test('switching screens aborts the old render and discards its late frame', async () => {
  await withFakeClock(async () => {
    const oldRender = deferred()
    const newRender = deferred()
    const harness = makeHarness({
      renderPng: (screenId) => screenId === 'screen-old' ? oldRender.promise : newRender.promise,
    })
    await harness.overlay.show({ deviceId: 'device-1', screenId: 'screen-old', width: 320, height: 240 })
    harness.overlay.receive(message('overlay-1', 'studio.ready', 'request-1'))
    assert.equal(harness.renderCalls.length, 1)

    await harness.overlay.show({ deviceId: 'device-1', screenId: 'screen-new', width: 800, height: 600 })
    assert.equal(harness.renderCalls[0].signal.aborted, true)
    oldRender.resolve(FRAME_PNG)
    await settle()
    assert.equal(payloads(harness).some((payload) => payload.type === 'studio.frame'), false)

    harness.overlay.receive(message('overlay-1', 'studio.ready', 'request-1'))
    assert.equal(harness.renderCalls.length, 1)
    harness.overlay.receive(message('overlay-1', 'studio.ready', 'request-2'))
    assert.equal(harness.renderCalls.length, 2)
    newRender.resolve(FRAME_PNG)
    await settle()

    assert.deepEqual(payloads(harness).filter((payload) => payload.type === 'studio.frame'), [{
      type: 'studio.frame',
      requestId: 'request-2',
      png: FRAME_PNG,
      width: 800,
      height: 600,
    }])
  })
})

test('explicit close aborts rendering, clears the overlay, and drops a late render result', async () => {
  await withFakeClock(async (clock) => {
    const rendering = deferred()
    const harness = makeHarness({ renderPng: () => rendering.promise })
    await harness.overlay.show({ deviceId: 'device-1', screenId: 'screen-1', width: 320, height: 240 })
    harness.overlay.receive(message('overlay-1', 'studio.ready', 'request-1'))
    assert.equal(harness.renderCalls.length, 1)

    harness.overlay.close()
    assert.equal(harness.renderCalls[0].signal.aborted, true)
    assert.equal(clock.pending, 0)
    await settle()
    assert.deepEqual(harness.closeCalls, ['overlay-1'])
    assert.equal(payloads(harness).some((payload) => payload.type === 'studio.clear'), true)
    assert.equal(harness.states.at(-1).status, 'idle')

    rendering.resolve(FRAME_PNG)
    await settle()
    assert.equal(payloads(harness).some((payload) => payload.type === 'studio.frame'), false)
    assert.equal(harness.states.at(-1).status, 'idle')
  })
})

test('a remote close only idles the matching overlay and ignores subsequent late messages', async () => {
  await withFakeClock(async () => {
    const harness = makeHarness()
    await harness.overlay.show({ deviceId: 'device-1', screenId: 'screen-1', width: 320, height: 240 })

    harness.overlay.receive(message('other-overlay', 'studio.closed'))
    assert.equal(harness.states.at(-1).status, 'pending')
    harness.overlay.receive(message('overlay-1', 'studio.closed'))
    harness.overlay.receive(message('overlay-1', 'studio.ready', 'request-1'))
    await settle()

    assert.equal(harness.states.at(-1).status, 'idle')
    assert.equal(harness.renderCalls.length, 0)
    assert.deepEqual(harness.closeCalls, [])
    assert.equal(payloads(harness).some((payload) => payload.type === 'studio.clear'), false)
  })
})

test('timeouts distinguish connection expiry from an unacknowledged displayed frame', async (t) => {
  await t.test('connection expiry', async () => {
    await withFakeClock(async (clock) => {
      const harness = makeHarness({ timeoutMs: 50 })
      await harness.overlay.show({ deviceId: 'device-1', screenId: 'screen-1', width: 320, height: 240 })
      clock.tick(50)
      assert.deepEqual(harness.states.at(-1), {
        status: 'error',
        deviceId: 'device-1',
        message: '悬浮预览超时，请重试。',
      })
      assert.deepEqual(harness.closeCalls, ['overlay-1'])
      assert.equal(clock.pending, 0)
    })
  })

  await t.test('display acknowledgement expiry', async () => {
    await withFakeClock(async (clock) => {
      const harness = makeHarness({ timeoutMs: 50 })
      await harness.overlay.show({ deviceId: 'device-1', screenId: 'screen-1', width: 320, height: 240 })
      harness.overlay.receive(message('overlay-1', 'studio.ready', 'request-1'))
      await settle()
      clock.tick(50)
      assert.deepEqual(harness.states.at(-1), {
        status: 'error',
        deviceId: 'device-1',
        message: '等待图片显示回执超时，请重试。',
      })
      assert.deepEqual(harness.closeCalls, ['overlay-1'])
      assert.equal(clock.pending, 0)
    })
  })
})

test('permission errors from window creation and bridge replies are mapped to actionable messages', async (t) => {
  await t.test('system overlay permission', async () => {
    await withFakeClock(async () => {
      const error = new Error('permission denied')
      error.code = 'OVERLAY_SYSTEM_PERMISSION_MISSING'
      const harness = makeHarness({ createOverlay: () => Promise.reject(error) })
      await harness.overlay.show({ deviceId: 'device-1', screenId: 'screen-1', width: 320, height: 240 })
      assert.equal(harness.states.at(-1).message, '请在系统设置中允许 AiCode 显示在其他应用上层。')
      assert.equal(harness.states.at(-1).status, 'error')
    })
  })

  await t.test('plugin overlay authorization', async () => {
    await withFakeClock(async () => {
      const harness = makeHarness({
        invoke: (method, params) => {
          if (method === 'ui.studio.overlay' && params.payload.type === 'studio.ping') {
            const error = new Error('not authorized')
            error.code = 'OVERLAY_NOT_AUTHORIZED'
            return Promise.reject(error)
          }
          return { ok: true }
        },
      })
      await harness.overlay.show({ deviceId: 'device-1', screenId: 'screen-1', width: 320, height: 240 })
      await settle()
      assert.equal(harness.states.at(-1).message, '请在悬浮测试插件详情中开启浮层授权。')
      assert.equal(harness.states.at(-1).status, 'error')
    })
  })
})
