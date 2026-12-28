import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CAPTURE_CHANNEL,
  CapturePocError,
  MAX_CAPTURE_PIXELS,
  MAX_PNG_BYTES,
  createCaptureAgentSource,
  createCaptureController,
  inspectPng,
} from './index.mjs'

function makePng(width = 1, height = 1) {
  return Uint8Array.from([
    137, 80, 78, 71, 13, 10, 26, 10,
    0, 0, 0, 13, 73, 72, 68, 82,
    (width >>> 24) & 255, (width >>> 16) & 255, (width >>> 8) & 255, width & 255,
    (height >>> 24) & 255, (height >>> 16) & 255, (height >>> 8) & 255, height & 255,
  ])
}

function eventTarget() {
  const listeners = new Set()
  return {
    addEventListener(type, listener) { if (type === 'message') listeners.add(listener) },
    removeEventListener(type, listener) { if (type === 'message') listeners.delete(listener) },
    emit(event) { for (const listener of [...listeners]) listener(event) },
    get size() { return listeners.size },
  }
}

test('validates PNG signature, IHDR dimensions, pixel budget, and byte budget', () => {
  assert.deepEqual(inspectPng(makePng(390, 844)), { width: 390, height: 844, bytes: 24 })
  assert.throws(() => inspectPng(Uint8Array.from([1, 2, 3])), error => error instanceof CapturePocError && error.code === 'invalid-png-size')
  assert.throws(() => inspectPng(makePng(), { maxBytes: 23 }), error => error.code === 'invalid-png-size')
  assert.throws(() => inspectPng(makePng(1001, 1000)), error => error.code === 'png-dimensions-out-of-range')
  assert.throws(() => inspectPng(makePng(1601, 1)), error => error.code === 'png-dimensions-out-of-range')
  assert.equal(MAX_CAPTURE_PIXELS, 1_000_000)
  assert.equal(MAX_PNG_BYTES, 1_048_576)
})

test('requires a canonical, exact, non-opaque parent origin', () => {
  assert.throws(() => createCaptureAgentSource('*'), TypeError)
  assert.throws(() => createCaptureAgentSource('null'), TypeError)
  assert.throws(() => createCaptureAgentSource('https://studio.example/path'), TypeError)
  const source = createCaptureAgentSource('https://studio.example')
  assert.match(source, /aicode-design-capture-poc/)
  assert.ok(source.includes('const EXPECTED_PARENT_ORIGIN = "https://studio.example";'))
  assert.doesNotMatch(source, /allow-same-origin/)
  assert.ok(!source.includes('fetch(') && !source.includes('XMLHttpRequest') && !source.includes('sendBeacon'))
  assert.doesNotThrow(() => new Function(source))
})

test('one capture at a time; correlates source, opaque origin, requestId, and nonce', async () => {
  const target = eventTarget()
  let request
  const frameWindow = {
    postMessage(message, origin) {
      request = message
      assert.equal(origin, '*')
    },
  }
  const controller = createCaptureController({
    eventTarget: target,
    frame: { contentWindow: frameWindow },
    timeoutMs: 1000,
    requestIdFactory: () => 'request-1',
    nonceFactory: () => 'nonce-1',
  })
  const resultPromise = controller.request()
  assert.equal(controller.busy, true)
  assert.equal(request.channel, CAPTURE_CHANNEL)
  assert.equal(request.type, 'capture:request')
  await assert.rejects(controller.request(), error => error.code === 'capture-in-progress')

  const png = makePng(390, 844)
  const pngBase64 = Buffer.from(png).toString('base64')
  const response = {
    channel: CAPTURE_CHANNEL,
    version: 1,
    type: 'capture:result',
    requestId: 'request-1',
    nonce: 'nonce-1',
    payload: { pngBase64, width: 390, height: 844, partial: true, warnings: ['canvas-content-omitted'] },
  }
  target.emit({ source: {}, origin: 'null', data: response })
  target.emit({ source: frameWindow, origin: 'https://studio.example', data: response })
  target.emit({ source: frameWindow, origin: 'null', data: { ...response, nonce: 'wrong' } })
  assert.equal(controller.busy, true)
  target.emit({ source: frameWindow, origin: 'null', data: response })

  const result = await resultPromise
  assert.equal(result.width, 390)
  assert.equal(result.height, 844)
  assert.equal(result.partial, true)
  assert.deepEqual(result.warnings, ['canvas-content-omitted'])
  assert.deepEqual(result.png, png)
  assert.equal(controller.busy, false)
  controller.dispose()
  assert.equal(target.size, 0)
})

test('rejects a response with a mismatched declared PNG dimension', async () => {
  const target = eventTarget()
  const frameWindow = { postMessage() {} }
  const controller = createCaptureController({
    eventTarget: target,
    frame: { contentWindow: frameWindow },
    timeoutMs: 1000,
    requestIdFactory: () => 'request-2',
    nonceFactory: () => 'nonce-2',
  })
  const result = controller.request()
  target.emit({
    source: frameWindow,
    origin: 'null',
    data: {
      channel: CAPTURE_CHANNEL,
      version: 1,
      type: 'capture:result',
      requestId: 'request-2',
      nonce: 'nonce-2',
      payload: { pngBase64: Buffer.from(makePng(2, 2)).toString('base64'), width: 1, height: 2, partial: true, warnings: [] },
    },
  })
  await assert.rejects(result, error => error.code === 'png-dimension-mismatch')
  controller.dispose()
})

test('times out and removes the pending request', async () => {
  const target = eventTarget()
  const controller = createCaptureController({
    eventTarget: target,
    frame: { contentWindow: { postMessage() {} } },
    timeoutMs: 100,
    requestIdFactory: () => 'request-timeout',
    nonceFactory: () => 'nonce-timeout',
  })
  await assert.rejects(controller.request(), error => error.code === 'capture-timeout')
  assert.equal(controller.busy, false)
  controller.dispose()
})
