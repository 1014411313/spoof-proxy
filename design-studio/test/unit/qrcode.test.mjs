import test from 'node:test'
import assert from 'node:assert/strict'
import { importTypeScript } from './support/load-typescript.mjs'

const qr = (await importTypeScript('src/qrcode/qr.ts')).module
const { QrError } = (await importTypeScript('src/qrcode/errors.ts')).module
const render = (await importTypeScript('src/qrcode/render.ts')).module

function expectQrError(operation, code) {
  assert.throws(operation, (error) => error instanceof QrError && error.code === code)
}

test('QR encoding chooses a deterministic version and exposes valid matrix metadata', () => {
  const result = qr.generateQrMatrix('HELLO WORLD')
  assert.equal(result.version, 1)
  assert.equal(result.size, 21)
  assert.equal(result.byteLength, 11)
  assert.equal(result.errorCorrectionLevel, 'M')
  assert.ok(result.mask >= 0 && result.mask <= 7)
  assert.equal(qr.isQrMatrix(result.matrix), true)
  assert.deepEqual(qr.generateQrMatrix('HELLO WORLD'), result)
  assert.equal(qr.formatBits(0), 0x5412)
  assert.equal(qr.generateQrMatrix('中文').byteLength, Buffer.byteLength('中文', 'utf8'))
  assert.equal(qr.generateQrMatrix('x'.repeat(40)).version, 3)
})

test('QR encoder rejects invalid text, malformed UTF-16, options and capacity overflow', () => {
  expectQrError(() => qr.generateQrMatrix(''), 'invalid-input')
  expectQrError(() => qr.generateQrMatrix('  '), 'invalid-input')
  expectQrError(() => qr.generateQrMatrix(null), 'invalid-input')
  expectQrError(() => qr.generateQrMatrix('\ud800'), 'invalid-character')
  expectQrError(() => qr.generateQrMatrix('x', { version: 0 }), 'invalid-option')
  expectQrError(() => qr.generateQrMatrix('x', { minVersion: 3, maxVersion: 2 }), 'invalid-option')
  expectQrError(() => qr.generateQrMatrix('x', { version: 1, maxVersion: 2 }), 'invalid-option')
  expectQrError(() => qr.generateQrMatrix('x', { mask: 8 }), 'invalid-option')
  expectQrError(() => qr.generateQrMatrix('x'.repeat(20), { version: 1 }), 'too-long')
})

test('QR matrix and SVG path validators enforce square matrices and quiet-zone bounds', () => {
  const matrix = qr.generateQrMatrix('view prototype').matrix
  assert.equal(qr.isQrMatrix(matrix), true)
  assert.equal(qr.isQrMatrix([[true]]), false)
  assert.equal(qr.isQrMatrix(Array.from({ length: 21 }, () => Array(20).fill(false))), false)
  assert.match(qr.qrPath(matrix), /^M4 4h1v1h-1z/)
  expectQrError(() => qr.qrPath(matrix, -1), 'invalid-option')
  expectQrError(() => qr.qrPath([[true]]), 'invalid-matrix')
})

test('SVG and Canvas renderers preserve quiet zones, colors, and context state', () => {
  const matrix = qr.generateQrMatrix('render').matrix
  const svg = render.qrSvg(matrix, { size: 300, quietZone: 5, foreground: '#123456', background: '#abcdef' })
  assert.match(svg, /width="300" height="300" viewBox="0 0 31 31"/)
  assert.match(svg, /<rect width="31" height="31" fill="#abcdef"\/>/)
  assert.match(svg, /<path d="M5 5h1v1h-1z/)

  const calls = []
  const context = {
    fillStyle: '',
    save() { calls.push(['save']) },
    restore() { calls.push(['restore']) },
    fillRect(...args) { calls.push(['fillRect', ...args, this.fillStyle]) },
  }
  render.drawQrCanvas(context, matrix, { size: 29, quietZone: 4, foreground: '#000', background: '#fff' })
  assert.deepEqual(calls[0], ['save'])
  assert.deepEqual(calls[1], ['fillRect', 0, 0, 29, 29, '#fff'])
  assert.deepEqual(calls.at(-1), ['restore'])
  assert.ok(calls.some((call) => call[1] === 4 && call[2] === 4 && call.at(-1) === '#000'))
  expectQrError(() => render.qrSvg(matrix, { quietZone: 3 }), 'invalid-option')
  expectQrError(() => render.qrSvg(matrix, { foreground: '#fff', background: '#fff' }), 'invalid-option')
})

test('PNG encoding uses an injected deterministic encoder and maps encoder failures', async () => {
  const matrix = qr.generateQrMatrix('png').matrix
  let captured
  const output = await render.qrPng(matrix, (input) => {
    captured = input
    return new Uint8Array([1, 2, 3])
  }, { size: 29, quietZone: 4, foreground: '#000', background: '#fff' })
  assert.deepEqual([...output], [1, 2, 3])
  assert.equal(captured.width, 29)
  assert.equal(captured.height, 29)
  assert.equal(captured.data.length, 29 * 29 * 4)
  assert.deepEqual([...captured.data.slice(0, 4)], [255, 255, 255, 255])
  assert.deepEqual([...captured.data.slice((4 * 29 + 4) * 4, (4 * 29 + 4) * 4 + 4)], [0, 0, 0, 255])

  await assert.rejects(render.qrPng(matrix, null), (error) => error.code === 'png-encoder-required')
  await assert.rejects(render.qrPng(matrix, () => 'not bytes'), (error) => error.code === 'png-encoding-failed')
  await assert.rejects(render.qrPng(matrix, () => { throw new Error('encoder down') }), (error) =>
    error.code === 'png-encoding-failed' && error.details.cause === 'encoder down')
})
