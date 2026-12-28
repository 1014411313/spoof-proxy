import assert from 'node:assert/strict'
import test from 'node:test'
import { PreviewSession } from './index.mjs'

class FakeClock {
  #now = 0
  #nextHandle = 0
  #jobs = new Map()

  setTimeout(callback, delay) {
    const handle = ++this.#nextHandle
    this.#jobs.set(handle, { callback, dueAt: this.#now + delay })
    return handle
  }

  clearTimeout(handle) {
    this.#jobs.delete(handle)
  }

  tick(duration) {
    const target = this.#now + duration
    for (;;) {
      const next = [...this.#jobs.entries()]
        .filter(([, job]) => job.dueAt <= target)
        .sort((left, right) => left[1].dueAt - right[1].dueAt || left[0] - right[0])[0]
      if (!next) break
      const [handle, job] = next
      this.#now = job.dueAt
      this.#jobs.delete(handle)
      job.callback()
    }
    this.#now = target
  }

  get pending() {
    return this.#jobs.size
  }
}

const contextA = { workspace: '/work/a', contextKey: 'preview-a' }
const contextB = { workspace: '/work/b', contextKey: 'preview-b' }

function collect(session) {
  const events = []
  session.subscribe((event) => events.push(event))
  return events
}

function eventsOf(events, type) {
  return events.filter((event) => event.type === type)
}

test('starts, becomes ready only for the current request, and delivers queued messages', () => {
  const clock = new FakeClock()
  const session = new PreviewSession({ clock, frameLoadTimeoutMs: 100 })
  const events = collect(session)

  assert.equal(session.getSnapshot().state, 'idle')
  assert.equal(session.start(contextA), true)
  const firstRequest = eventsOf(events, 'request')[0]
  assert.equal(session.getSnapshot().state, 'loading')
  assert.equal(session.enqueueMessage({ kind: 'first' }), 'queued')
  assert.equal(session.onFrameLoad(firstRequest.requestId - 1), false)
  assert.equal(session.onFrameLoad(firstRequest.requestId), true)
  assert.equal(session.getSnapshot().state, 'ready')
  assert.equal(session.getSnapshot().queuedMessages, 0)
  assert.deepEqual(eventsOf(events, 'message').map((event) => event.message), [{ kind: 'first' }])
  assert.equal(session.enqueueMessage({ kind: 'second' }), 'sent')
  assert.deepEqual(eventsOf(events, 'message').map((event) => event.message), [{ kind: 'first' }, { kind: 'second' }])
  assert.equal(clock.pending, 0)
})

test('workspace and context key changes invalidate requests and queued messages', () => {
  const clock = new FakeClock()
  const session = new PreviewSession({ clock, frameLoadTimeoutMs: 100 })
  const events = collect(session)

  session.start(contextA)
  const oldRequest = eventsOf(events, 'request')[0]
  session.enqueueMessage('belongs to A')
  assert.equal(session.switchContext(contextB), true)
  const newRequest = eventsOf(events, 'request')[1]
  assert.equal(session.getSnapshot().context.workspace, contextB.workspace)
  assert.equal(session.getSnapshot().context.contextKey, contextB.contextKey)
  assert.equal(session.getSnapshot().queuedMessages, 0)
  assert.equal(session.onFrameLoad(oldRequest.requestId), false)
  assert.equal(session.onFrameLoad(newRequest.requestId), true)
  assert.deepEqual(eventsOf(events, 'message'), [])
  assert.equal(session.switchContext({ ...contextB }), false)
})

test('refreshes are debounced and only the last request id is accepted', () => {
  const clock = new FakeClock()
  const session = new PreviewSession({ clock, frameLoadTimeoutMs: 1_000, refreshDebounceMs: 50 })
  const events = collect(session)

  session.start(contextA)
  const firstRequest = eventsOf(events, 'request')[0]
  session.onFrameLoad(firstRequest.requestId)
  assert.equal(session.refresh(), true)
  const firstRefreshId = session.getSnapshot().requestId
  assert.equal(session.refresh(), true)
  const finalRefreshId = session.getSnapshot().requestId
  assert.ok(finalRefreshId > firstRefreshId)
  assert.equal(session.getSnapshot().state, 'refreshing')
  clock.tick(49)
  assert.equal(eventsOf(events, 'request').length, 1)
  clock.tick(1)
  assert.equal(eventsOf(events, 'request').length, 2)
  assert.equal(eventsOf(events, 'request')[1].requestId, finalRefreshId)
  assert.equal(session.onFrameLoad(firstRefreshId), false)
  assert.equal(session.onFrameLoad(finalRefreshId), true)
  assert.equal(session.getSnapshot().state, 'ready')
})

test('iframe timeout and load failures enter error, and refresh can recover', () => {
  const clock = new FakeClock()
  const session = new PreviewSession({ clock, frameLoadTimeoutMs: 25, refreshDebounceMs: 0 })
  const events = collect(session)

  session.start(contextA)
  const firstRequest = eventsOf(events, 'request')[0]
  clock.tick(25)
  assert.equal(session.getSnapshot().state, 'error')
  assert.equal(session.getSnapshot().failure.code, 'frame-load-timeout')
  assert.equal(session.onFrameLoad(firstRequest.requestId), false)

  assert.equal(session.refresh(), true)
  const refreshRequest = eventsOf(events, 'request')[1]
  assert.equal(session.onFrameError(refreshRequest.requestId), true)
  assert.equal(session.getSnapshot().state, 'error')
  assert.equal(session.getSnapshot().failure.code, 'frame-load-failed')
  assert.equal(eventsOf(events, 'frame-timeout').length, 1)
  assert.equal(eventsOf(events, 'frame-error').length, 1)
})

test('queue is bounded and stop cancels timers, clears messages, and rejects stale events', () => {
  const clock = new FakeClock()
  const session = new PreviewSession({ clock, frameLoadTimeoutMs: 100, refreshDebounceMs: 20, maxQueuedMessages: 1 })
  const events = collect(session)

  session.start(contextA)
  const request = eventsOf(events, 'request')[0]
  assert.equal(session.enqueueMessage('kept until stop'), 'queued')
  assert.equal(session.enqueueMessage('overflow'), 'rejected')
  assert.equal(session.refresh(), true)
  assert.equal(clock.pending, 1)
  assert.equal(session.stop(), true)
  assert.equal(session.stop(), false)
  assert.equal(session.getSnapshot().state, 'closed')
  assert.equal(session.getSnapshot().context, null)
  assert.equal(session.getSnapshot().queuedMessages, 0)
  assert.equal(clock.pending, 0)
  clock.tick(1_000)
  assert.equal(session.onFrameLoad(request.requestId), false)
  assert.equal(session.enqueueMessage('after stop'), 'rejected')
  assert.equal(eventsOf(events, 'request').length, 1)
})

test('invalid contexts and timing options are rejected', () => {
  assert.throws(() => new PreviewSession(), TypeError)
  assert.throws(() => new PreviewSession({ clock: new FakeClock(), frameLoadTimeoutMs: Number.NaN }), RangeError)
  assert.throws(() => new PreviewSession({ clock: new FakeClock(), maxQueuedMessages: -1 }), RangeError)
  const session = new PreviewSession({ clock: new FakeClock() })
  assert.throws(() => session.start({ workspace: '', contextKey: 'key' }), TypeError)
  assert.equal(session.enqueueMessage('before start'), 'rejected')
  assert.equal(session.getSnapshot().state, 'idle')
})
