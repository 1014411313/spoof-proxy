import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const require = createRequire(import.meta.url)
const typescript = require('typescript')
const root = dirname(fileURLToPath(import.meta.url))
const modules = new Map()

function loadTypeScriptModule(filename) {
  const absolutePath = resolve(filename)
  const cached = modules.get(absolutePath)
  if (cached) return cached.exports

  const module = { exports: {} }
  modules.set(absolutePath, module)
  const source = require('node:fs').readFileSync(absolutePath, 'utf8')
  const compiled = typescript.transpileModule(source, {
    fileName: absolutePath,
    reportDiagnostics: true,
    compilerOptions: {
      module: typescript.ModuleKind.CommonJS,
      target: typescript.ScriptTarget.ES2020,
      strict: true,
    },
  })
  const errors = compiled.diagnostics?.filter((diagnostic) => diagnostic.category === typescript.DiagnosticCategory.Error) ?? []
  assert.equal(errors.length, 0, typescript.formatDiagnostics(errors, {
    getCanonicalFileName: (name) => name,
    getCurrentDirectory: () => process.cwd(),
    getNewLine: () => '\n',
  }))
  const localRequire = (specifier) => {
    if (!specifier.startsWith('.')) return require(specifier)
    return loadTypeScriptModule(resolve(dirname(absolutePath), `${specifier}.ts`))
  }
  new Function('exports', 'require', 'module', '__filename', '__dirname', compiled.outputText)(
    module.exports,
    localRequire,
    module,
    absolutePath,
    dirname(absolutePath),
  )
  return module.exports
}

const {
  QR_ERROR_CORRECTION_LEVEL,
  QR_MAX_BYTE_LENGTH,
  createQrCanvas,
  createQrPng,
  createQrSvg,
  drawQrCanvas,
  formatBits,
  generateQrMatrix,
  isQrMatrix,
  qrMatrix,
  qrPath,
  qrPng,
  qrSvg,
} = loadTypeScriptModule(resolve(root, 'index.ts'))

test('generates correctly sized versions with M correction and byte-accurate capacities', () => {
  const capacities = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213]
  for (let version = 1; version <= 10; version++) {
    const result = generateQrMatrix('A'.repeat(capacities[version - 1]), { version })
    assert.equal(result.version, version)
    assert.equal(result.size, 17 + version * 4)
    assert.equal(result.byteLength, capacities[version - 1])
    assert.equal(result.errorCorrectionLevel, QR_ERROR_CORRECTION_LEVEL)
    assert.throws(
      () => generateQrMatrix('A'.repeat(capacities[version - 1] + 1), { version }),
      (error) => error.code === 'too-long',
    )
  }
  assert.equal(QR_MAX_BYTE_LENGTH, capacities.at(-1))
})

test('supports all eight masks, stores M-level format data and preserves version patterns', () => {
  assert.equal(formatBits(0), 0b101010000010010)
  for (let version = 1; version <= 10; version++) {
    for (let mask = 0; mask <= 7; mask++) {
      const result = generateQrMatrix(`QR-M-${version}-${mask}`, { version, mask })
      assert.equal(result.mask, mask)
      assert.equal(result.matrix.length, version * 4 + 17)
      assert.equal(result.matrix[0].slice(0, 7).every((cell) => cell), true)
      assert.equal(result.matrix[0][7], false)
      assert.equal(isQrMatrix(result.matrix), true)
    }
  }
  for (const value of [-1, 8, 1.5, Number.NaN]) assert.throws(() => formatBits(value), (error) => error.code === 'invalid-option')
})

test('selects the smallest fitting version and provides stable legacy matrix/path methods', () => {
  assert.equal(generateQrMatrix('hello').version, 1)
  assert.equal(generateQrMatrix('x'.repeat(200)).version, 10)
  const matrix = qrMatrix('deterministic input')
  assert.deepEqual(matrix, qrMatrix('deterministic input'))
  assert.deepEqual(qrMatrix('deterministic input', 5), generateQrMatrix('deterministic input', { mask: 5 }).matrix)
  assert.equal(qrPath(matrix).split('M').length - 1, matrix.flat().filter(Boolean).length)
  assert.throws(() => qrPath([[true]]), (error) => error.code === 'invalid-matrix')
  assert.throws(() => qrPath(matrix, 65), (error) => error.code === 'invalid-option')
  assert.throws(() => {
    const sparse = Array.from({ length: 21 }, () => new Array(21).fill(false))
    delete sparse[0][0]
    qrSvg(sparse)
  }, (error) => error.code === 'invalid-matrix')
})

test('rejects invalid input, unsupported version ranges, and malformed UTF-16', () => {
  for (const value of [undefined, null, 1, {}, []]) assert.throws(() => generateQrMatrix(value), (error) => error.code === 'invalid-input')
  for (const value of ['', ' \n\t']) assert.throws(() => generateQrMatrix(value), (error) => error.code === 'invalid-input')
  for (const value of ['\ud800', '\udc00', 'a\ud800b', 'a\udc00b']) {
    assert.throws(() => generateQrMatrix(value), (error) => error.code === 'invalid-character')
  }
  for (const options of [
    { version: 0 },
    { version: 11 },
    { version: 2.5 },
    { minVersion: 8, maxVersion: 7 },
    { version: 1, maxVersion: 5 },
    { mask: 9 },
    null,
    [],
  ]) assert.throws(() => generateQrMatrix('valid', options), (error) => error.code === 'invalid-option')
  assert.throws(() => generateQrMatrix('x'.repeat(182), { version: 9 }), (error) => error.code === 'too-long')
  assert.throws(() => qrMatrix('valid', -1), (error) => error.code === 'invalid-option')
})

test('encodes Unicode through UTF-8 bytes and rejects payloads beyond version 10', () => {
  const emoji = generateQrMatrix('🔒')
  assert.equal(emoji.byteLength, 4)
  assert.equal(emoji.version, 1)
  const payload = '汉'.repeat(71)
  assert.equal(generateQrMatrix(payload).byteLength, QR_MAX_BYTE_LENGTH)
  assert.equal(generateQrMatrix(payload).version, 10)
  assert.throws(() => generateQrMatrix(`${payload}x`), (error) => error.code === 'too-long' && error.details.byteLength === 214)
})

test('renders safe SVG with a white background, crisp modules and four-module quiet zone', () => {
  const matrix = qrMatrix('svg-payload')
  const svg = qrSvg(matrix, { size: 320, foreground: '#000', background: '#fff' })
  assert.match(svg, /viewBox="0 0 29 29"/)
  assert.match(svg, /width="320" height="320"/)
  assert.match(svg, /shape-rendering="crispEdges"/)
  assert.ok(svg.includes(`d="${qrPath(matrix)}"`))
  assert.ok(createQrSvg('svg-payload').startsWith('<svg '))
  for (const options of [
    { size: -1 },
    { quietZone: 3 },
    { foreground: 'url(javascript:alert(1))' },
    { foreground: '#fff', background: '#ffffffff' },
    { foreground: '#ffff', background: '#ffffffff' },
  ]) assert.throws(() => qrSvg(matrix, options), (error) => error.code === 'invalid-option')
  assert.match(qrSvg(matrix, { foreground: '#00000080', background: '#fff' }), /fill="#00000080"/)
})

test('draws a crisp, white-backed Canvas without requiring a global DOM', () => {
  const calls = []
  const context = {
    fillStyle: '',
    save() { calls.push(['save']) },
    restore() { calls.push(['restore']) },
    fillRect(...args) { calls.push([this.fillStyle, ...args]) },
  }
  const canvas = { width: 0, height: 0, getContext(type) { assert.equal(type, '2d'); return context } }
  assert.equal(createQrCanvas('canvas-payload', canvas, {}, { size: 300 }), canvas)
  assert.equal(canvas.width, 300)
  assert.equal(canvas.height, 300)
  assert.deepEqual(calls[0], ['save'])
  assert.deepEqual(calls[1], ['#ffffff', 0, 0, 300, 300])
  assert.ok(calls.some((call) => call[0] === '#000000' && call.length === 5 && call.slice(1).every(Number.isInteger)))
  assert.deepEqual(calls.at(-1), ['restore'])
  assert.throws(() => createQrCanvas('x', { getContext: () => null }), (error) => error.code === 'canvas-unavailable')
  assert.throws(() => createQrCanvas('x', canvas, {}, { quietZone: 3 }), (error) => error.code === 'invalid-option')
  assert.throws(() => drawQrCanvas(context, [[true]]), (error) => error.code === 'invalid-matrix')
})

test('passes crisp RGBA pixels to an injected PNG encoder and reports encoder errors', async () => {
  let input
  const encoded = await createQrPng('png-payload', (pixels) => { input = pixels; return new Uint8Array([1, 2, 3]) }, {}, { size: 116 })
  assert.deepEqual([...encoded], [1, 2, 3])
  assert.equal(input.width, 116)
  assert.equal(input.height, 116)
  assert.equal(input.data.length, 116 * 116 * 4)
  const pixel = (x, y) => [...input.data.slice((y * input.width + x) * 4, (y * input.width + x) * 4 + 4)]
  assert.deepEqual(pixel(0, 0), [255, 255, 255, 255])
  assert.deepEqual(pixel(16, 16), [0, 0, 0, 255])
  assert.deepEqual(pixel(44, 16), [255, 255, 255, 255])
  let transparentPixels
  await qrPng(qrMatrix('png-payload'), (pixels) => { transparentPixels = pixels; return new ArrayBuffer(4) }, {
    size: 116,
    foreground: '#00000080',
    background: '#fff',
  })
  assert.deepEqual([...transparentPixels.data.slice((16 * 116 + 16) * 4, (16 * 116 + 16) * 4 + 4)], [0, 0, 0, 128])
  await assert.rejects(createQrPng('payload', null), (error) => error.code === 'png-encoder-required')
  await assert.rejects(createQrPng('payload', () => null), (error) => error.code === 'png-encoding-failed')
  await assert.rejects(createQrPng('payload', async () => { throw new Error('encode failed') }), (error) => error.code === 'png-encoding-failed')
})
