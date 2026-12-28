import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const babel = require('@babel/core')
const transformTypescript = require('@babel/plugin-transform-typescript')
const sourcePath = fileURLToPath(new URL('../../src/preview/preview-message.ts', import.meta.url))
const source = readFileSync(sourcePath, 'utf8')
const { code } = babel.transformSync(source, {
  filename: sourcePath,
  configFile: false,
  babelrc: false,
  sourceType: 'module',
  plugins: [[transformTypescript, { allowDeclareFields: true }]],
})
const protocol = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)

const makeMessage = (overrides = {}) => ({
  channel: protocol.PREVIEW_CHANNEL,
  version: protocol.PREVIEW_VERSION,
  type: 'preview:ready',
  payload: {},
  ...overrides,
})

test('parent accepts a valid sandbox event only for the exact iframe source and null origin', () => {
  const iframeWindow = { frame: 'expected' }
  const parent = protocol.createPreviewBridge({
    role: 'parent',
    targetWindow: { postMessage() {} },
    expectedSource: iframeWindow,
  })
  const message = protocol.createPreviewMessage('preview:ready', { title: 'ready' }, 'req-1')

  assert.deepEqual(parent.receive({ source: iframeWindow, origin: 'null', data: message }), message)
  assert.equal(parent.receive({ source: { frame: 'expected' }, origin: 'null', data: message }), null)
  assert.equal(parent.receive({ source: iframeWindow, origin: 'https://attacker.invalid', data: message }), null)
})

test('unknown channel, version, and message type are rejected with distinct validation codes', () => {
  const valid = makeMessage()
  const cases = [
    [{ ...valid, channel: 'other-channel' }, 'wrong-channel'],
    [{ ...valid, version: protocol.PREVIEW_VERSION + 1 }, 'wrong-version'],
    [{ ...valid, type: 'preview:unknown' }, 'unknown-type'],
  ]

  for (const [message, code] of cases) {
    assert.deepEqual(protocol.validatePreviewMessage(message), { ok: false, code })
  }
})

test('payload byte limit accepts its exact boundary and rejects the first byte over it', () => {
  const elements = Array.from({ length: 15 }, (_, index) => ({
    tag: 'div',
    selector: `#${String(index)}${'s'.repeat(1023 - String(index).length)}`,
    text: 't'.repeat(1000),
  }))
  const payload = { rect: { x: 0, y: 0, width: 100, height: 100 }, elements }
  let bytesToAdd = protocol.MAX_PAYLOAD_BYTES - Buffer.byteLength(JSON.stringify(payload), 'utf8')
  for (const element of elements.slice(-2)) {
    const addition = Math.min(2048 - element.text.length, bytesToAdd)
    element.text += 'x'.repeat(addition)
    bytesToAdd -= addition
  }
  assert.equal(bytesToAdd, 0)

  const message = makeMessage({ type: 'region:select', payload })
  assert.equal(Buffer.byteLength(JSON.stringify(payload), 'utf8'), protocol.MAX_PAYLOAD_BYTES)
  assert.equal(protocol.validatePreviewMessage(message).ok, true)

  elements.at(-1).text += 'x'
  assert.equal(Buffer.byteLength(JSON.stringify(payload), 'utf8'), protocol.MAX_PAYLOAD_BYTES + 1)
  const result = protocol.validatePreviewMessage(message)
  assert.equal(result.ok, false)
  assert.equal(result.code, 'payload-too-large')

  const iframeWindow = {}
  const parent = protocol.createPreviewBridge({
    role: 'parent',
    targetWindow: { postMessage() {} },
    expectedSource: iframeWindow,
  })
  assert.equal(parent.receive({ source: iframeWindow, origin: 'null', data: message }), null)
})

test('dangerous navigation schemes and path-shaped extra fields are rejected', async (t) => {
  const blockedUrls = [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'blob:https://example.invalid/id',
    'https://example.invalid/with space',
  ]

  for (const url of blockedUrls) {
    await t.test(`rejects unsafe URL ${url}`, () => {
      const result = protocol.validatePreviewMessage(makeMessage({ type: 'preview:navigate', payload: { url } }))
      assert.equal(result.ok, false)
      assert.equal(result.code, 'invalid-payload')
    })
  }

  const pathPayload = protocol.validatePreviewMessage(makeMessage({
    type: 'preview:navigate',
    payload: { url: 'https://example.invalid/preview', path: '../../etc/passwd' },
  }))
  assert.equal(pathPayload.ok, false)
  assert.equal(pathPayload.code, 'invalid-payload')

  for (const url of [
    '../private/index.html',
    '../../etc/passwd',
    '%2e%2e/%2e%2e/etc/passwd',
    '/%2e%2e/%2e%2e/etc/passwd',
    '/%252e%252e/%252e%252e/etc/passwd',
    '//attacker.invalid/redirect',
    'https://attacker.invalid/redirect',
    'http://attacker.invalid/redirect',
    String.raw`\\attacker.invalid\share\..\secret`,
  ]) {
    await t.test(`rejects traversal-like URL ${url}`, () => {
      const result = protocol.validatePreviewMessage(makeMessage({ type: 'preview:navigate', payload: { url } }))
      assert.equal(result.ok, false)
      assert.equal(result.code, 'invalid-payload')
    })
  }

  assert.equal(protocol.validatePreviewMessage(makeMessage({
    type: 'preview:navigate',
    payload: { url: '/preview/home?mode=dark' },
  })).ok, true)
})

test('request IDs preserve send and receive order while repeated IDs remain independently valid', () => {
  const posted = []
  const parentWindow = { parent: true }
  const iframe = protocol.createPreviewBridge({
    role: 'iframe',
    targetWindow: { postMessage: (message, targetOrigin) => posted.push({ message, targetOrigin }) },
    expectedSource: parentWindow,
    expectedOrigin: 'https://studio.example.invalid',
  })
  const ids = ['req-2', 'req-1', 'req-1']

  for (const requestId of ids) iframe.send('preview:state-change', { state: 'refresh' }, requestId)
  assert.deepEqual(posted.map(({ message }) => message.requestId), ids)
  assert.deepEqual(posted.map(({ targetOrigin }) => targetOrigin), ids.map(() => 'https://studio.example.invalid'))

  const received = ids.map((requestId) => iframe.receive({
    source: parentWindow,
    origin: 'https://studio.example.invalid',
    data: makeMessage({ type: 'preview:state-change', payload: { state: 'refresh' }, requestId }),
  }))
  assert.deepEqual(received.map((message) => message?.requestId), ids)
})

test('request IDs are opaque and are not expired or discarded by the stateless validator', () => {
  const atLimit = 'r'.repeat(protocol.MAX_REQUEST_ID_LENGTH)
  const oldOpaqueId = 'expired-2018-01-01T00:00:00.000Z'

  assert.equal(protocol.validatePreviewMessage(makeMessage({ requestId: atLimit })).ok, true)
  assert.equal(protocol.validatePreviewMessage(makeMessage({ requestId: oldOpaqueId })).ok, true)
  const iframeWindow = {}
  const parent = protocol.createPreviewBridge({
    role: 'parent',
    targetWindow: { postMessage() {} },
    expectedSource: iframeWindow,
  })
  assert.equal(parent.receive({
    source: iframeWindow,
    origin: 'null',
    data: makeMessage({ requestId: oldOpaqueId }),
  })?.requestId, oldOpaqueId)
  assert.deepEqual(protocol.validatePreviewMessage(makeMessage({ requestId: '' })), {
    ok: false,
    code: 'invalid-request-id',
  })
  assert.deepEqual(protocol.validatePreviewMessage(makeMessage({ requestId: 'has whitespace' })), {
    ok: false,
    code: 'invalid-request-id',
  })
  assert.deepEqual(protocol.validatePreviewMessage(makeMessage({ requestId: 'r'.repeat(protocol.MAX_REQUEST_ID_LENGTH + 1) })), {
    ok: false,
    code: 'invalid-request-id',
  })
})
