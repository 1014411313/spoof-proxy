import test from 'node:test'
import assert from 'node:assert/strict'
import { PreviewSession } from '../../src/preview-state/index.mjs'

class FakeClock {
  #time = 0
  #next = 0
  #jobs = new Map()

  setTimeout(callback, delay) {
    const id = ++this.#next
    this.#jobs.set(id, { callback, time: this.#time + delay })
    return id
  }

  clearTimeout(id) {
    this.#jobs.delete(id)
  }

  tick(duration) {
    const end = this.#time + duration
    for (;;) {
      const next = [...this.#jobs.entries()]
        .filter(([, job]) => job.time <= end)
        .sort((left, right) => left[1].time - right[1].time || left[0] - right[0])[0]
      if (!next) break
      const [id, job] = next
      this.#jobs.delete(id)
      this.#time = job.time
      job.callback()
    }
    this.#time = end
  }

  get pending() {
    return this.#jobs.size
  }
}

test('preview sessions ignore stale frame events after context switch and flush only current queued messages', () => {
  const clock = new FakeClock()
  const session = new PreviewSession({ clock, frameLoadTimeoutMs: 100 })
  const events = []
  session.subscribe((event) => events.push(event))
  assert.equal(session.start({ workspace: '/work/a', contextKey: 'a' }), true)
  const oldRequest = events.find((event) => event.type === 'request')
  assert.equal(session.enqueueMessage('discarded'), 'queued')
  assert.equal(session.switchContext({ workspace: '/work/b', contextKey: 'b' }), true)
  const requests = events.filter((event) => event.type === 'request')
  const currentRequest = requests[1]
  assert.equal(session.onFrameLoad(oldRequest.requestId), false)
  assert.equal(session.enqueueMessage('current'), 'queued')
  assert.equal(session.onFrameLoad(currentRequest.requestId), true)
  assert.deepEqual(events.filter((event) => event.type === 'message').map((event) => event.message), ['current'])
  assert.equal(session.getSnapshot().state, 'ready')
  assert.equal(clock.pending, 0)
})

test('preview refresh debounces and timeout, stop, and queue boundaries remain deterministic', () => {
  const clock = new FakeClock()
  const session = new PreviewSession({ clock, frameLoadTimeoutMs: 10, refreshDebounceMs: 5, maxQueuedMessages: 1 })
  const events = []
  session.subscribe((event) => events.push(event))
  session.start({ workspace: '/work/a', contextKey: 'a' })
  assert.equal(session.enqueueMessage('one'), 'queued')
  assert.equal(session.enqueueMessage('overflow'), 'rejected')
  clock.tick(10)
  assert.equal(session.getSnapshot().failure.code, 'frame-load-timeout')
  assert.equal(session.refresh(), true)
  assert.equal(session.refresh(), true)
  const id = session.getSnapshot().requestId
  clock.tick(4)
  assert.equal(events.filter((event) => event.type === 'request').length, 1)
  clock.tick(1)
  assert.equal(events.filter((event) => event.type === 'request').length, 2)
  assert.equal(events.filter((event) => event.type === 'request').at(-1).requestId, id)
  assert.equal(session.stop(), true)
  assert.equal(clock.pending, 0)
  assert.equal(session.onFrameLoad(id), false)
  assert.equal(session.enqueueMessage('closed'), 'rejected')
  assert.equal(session.getSnapshot().state, 'closed')
})
