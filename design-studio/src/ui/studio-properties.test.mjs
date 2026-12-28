import test from 'node:test'
import assert from 'node:assert/strict'
import { createProperties } from './studio-properties.mjs'

function harness() {
  let raw = '<main>before</main>'
  let fingerprint = 'a'
  let html = '<main>before preview</main>'
  const notices = []
  const state = { workspace: '/workspace', contextKey: 'ctx', sessionId: 'session-1', source: { url: '/workspace/index.html' }, html, fingerprint, items: [] }
  globalThis.document = {}
  globalThis.window = { aicode: { fs: { async read() { return { content: raw, size: new TextEncoder().encode(raw).length } } } } }
  const api = {
    state: () => ({ ...state }),
    notice: text => notices.push(text),
    reset() {},
    close() {},
    async save(path, before, content) {
      assert.equal(path, state.source.url)
      if (raw !== before) return { ok: false, conflict: true }
      raw = content
      return { ok: true }
    },
    async refresh() { return true },
  }
  return {
    properties: createProperties(api), notices, api,
    setPage(nextRaw, nextHtml, nextFingerprint) {
      raw = nextRaw
      state.html = nextHtml
      state.fingerprint = nextFingerprint
    },
    get raw() { return raw },
    state,
  }
}

test('AI snapshots retain distinct current preview states and support undo/redo', async () => {
  const h = harness()
  const ticket = await h.properties.beforeAI()
  assert.ok(ticket)
  h.setPage('<main>after</main>', '<main>after preview</main>', 'b')
  assert.equal(await h.properties.afterAI(ticket), true)
  assert.equal(h.raw, '<main>after</main>')
  assert.equal(await h.properties.undo(), true)
  assert.equal(h.raw, '<main>before</main>')
  assert.equal(await h.properties.redo(), true)
  assert.equal(h.raw, '<main>after</main>')
})

test('undo refuses an external file update and preserves the history cursor', async () => {
  const h = harness()
  const ticket = await h.properties.beforeAI()
  h.setPage('<main>after</main>', '<main>after preview</main>', 'b')
  assert.equal(await h.properties.afterAI(ticket), true)
  h.setPage('<main>external</main>', '<main>external preview</main>', 'c')
  assert.equal(await h.properties.undo(), false)
  assert.equal(h.raw, '<main>external</main>')
  assert.ok(h.notices.some(text => text.includes('原文已变化')))
  h.setPage('<main>after</main>', '<main>after preview</main>', 'b')
  assert.equal(await h.properties.undo(), true)
  assert.equal(h.raw, '<main>before</main>')
})

test('原文变化但仍取到旧预览时只重取一次，失败时保留撤销历史，不展示旧图', async () => {
  const h = harness()
  const ticket = await h.properties.beforeAI()
  h.setPage('<main>new</main>', h.state.html, h.state.fingerprint)
  let retries = 0
  h.api.refresh = async () => { retries++; return true }
  assert.equal(await h.properties.afterAI(ticket), true)
  assert.equal(retries, 1)
  assert.match(h.notices.at(-1), /未取得新版预览/)
  assert.equal(await h.properties.undo(), true)
  assert.equal(h.raw, '<main>before</main>')
})

test('AI tickets cannot cross a session boundary', async () => {
  const h = harness()
  const ticket = await h.properties.beforeAI()
  h.state.sessionId = 'session-2'
  h.setPage('<main>after</main>', '<main>after preview</main>', 'b')
  assert.equal(await h.properties.afterAI(ticket), false)
  assert.equal(await h.properties.undo(), false)
  assert.equal(h.raw, '<main>after</main>')
})

test('AI snapshots are rejected when the page fingerprint changes during a read', async () => {
  const h = harness()
  const originalRead = window.aicode.fs.read
  window.aicode.fs.read = async (...args) => {
    const result = await originalRead(...args)
    h.state.fingerprint = 'unexpected'
    return result
  }
  assert.equal(await h.properties.beforeAI(), null)
  assert.ok(h.notices.some(text => text.includes('页面或选择已变化')))
})
