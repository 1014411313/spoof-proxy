import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ExportError } from './index.mjs'
import { createPdfExport, PDF_EXPORT_LIMITS } from './pdf.mjs'

const squareJpeg = Uint8Array.from(Buffer.from('/9j//gAQTGF2YzYxLjE5LjEwMQD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABOAAEBAAAAAAAAAAAAAAAAAAAABgEBAQEBAAAAAAAAAAAAAAAAAAcIBhABAAAAAAAAAAAAAAAAAAAAABEBAAAAAAAAAAAAAAAAAAAAAP/AABEIAEAAQAMBEgACEgADEgD/2gAMAwEAAhEDEQA/AJgcwLKAAAAAAJ0aEEBAAAAAAFEM9i/AAAAAACdGhBAQAAAAABRDPYvwAAAAAAnRoQQEAAAAAAUQz2L8AAAAAAJ0aEEBAAAAAAH/2Q==', 'base64'))
const landscapeJpeg = Uint8Array.from(Buffer.from('/9j//gAQTGF2YzYxLjE5LjEwMQD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABOAAEBAQAAAAAAAAAAAAAAAAAABgQBAQEBAAAAAAAAAAAAAAAAAAAGBxABAAAAAAAAAAAAAAAAAAAAABEBAAAAAAAAAAAAAAAAAAAAAP/AABEIAEAAUAMBEgACEgADEgD/2gAMAwEAAhEDEQA/ANglxmAAAAAAAAAqxFjcQAAAAAAABKC0GHAAAAAAAACrEWNxAAAAAAAAEoLQYcAAAAAAAAKsRY3EAAAAAAAASgtBhwAAAAAAAAqxFjcQAAAAAAAB/9k=', 'base64'))
const ffmpegAvailable = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0
const decoder = new TextDecoder('latin1')

function latin1(bytes) {
  return decoder.decode(bytes)
}

function readObjectOffset(text, objectNumber) {
  const xrefMatch = /startxref\n(\d+)\n%%EOF\n$/.exec(text)
  assert.ok(xrefMatch, 'PDF must end with startxref and EOF')
  const xrefOffset = Number(xrefMatch[1])
  assert.equal(text.slice(xrefOffset, xrefOffset + 5), 'xref\n')
  const xrefLines = text.slice(xrefOffset).split('\n')
  assert.match(xrefLines[1], /^0 \d+$/)
  const size = Number(xrefLines[1].split(' ')[1])
  assert.ok(objectNumber > 0 && objectNumber < size)
  const entry = xrefLines[2 + objectNumber]
  assert.match(entry, /^\d{10} 00000 n $/)
  const offset = Number(entry.slice(0, 10))
  assert.equal(text.slice(offset, offset + `${objectNumber} 0 obj\n`.length), `${objectNumber} 0 obj\n`)
  return offset
}

function readImageStream(bytes, text, objectNumber) {
  const objectOffset = readObjectOffset(text, objectNumber)
  const headerStart = objectOffset + `${objectNumber} 0 obj\n`.length
  const headerEnd = text.indexOf('\nstream\n', headerStart)
  assert.notEqual(headerEnd, -1)
  const header = text.slice(headerStart, headerEnd)
  assert.match(header, /\/Type \/XObject \/Subtype \/Image/)
  assert.match(header, /\/ColorSpace \/DeviceRGB \/BitsPerComponent 8 \/Filter \/DCTDecode/)
  const lengthMatch = /\/Length (\d+)/.exec(header)
  assert.ok(lengthMatch)
  const dataStart = headerEnd + '\nstream\n'.length
  const dataLength = Number(lengthMatch[1])
  assert.equal(text.slice(dataStart + dataLength, dataStart + dataLength + '\nendstream'.length), '\nendstream')
  return bytes.slice(dataStart, dataStart + dataLength)
}

function addJpegComment(jpeg, segmentLength) {
  const comment = new Uint8Array(jpeg.length + segmentLength + 2)
  comment.set([0xff, 0xd8, 0xff, 0xfe, segmentLength >> 8, segmentLength & 0xff])
  comment.set(new Uint8Array(segmentLength - 2).fill(0x61), 6)
  comment.set(jpeg.subarray(2), segmentLength + 4)
  return comment
}

function expectExportError(action, code, field) {
  assert.throws(action, (error) => {
    assert.ok(error instanceof ExportError)
    assert.equal(error.code, code)
    if (field) assert.equal(error.details.field, field)
    return true
  })
}

test('输出 PDF 结构正确、xref 可回读、JPEG 原样嵌入且每页尺寸保持宽高比', () => {
  const screens = [
    { id: 'home', title: '首页', width: 64, height: 64, jpeg: squareJpeg },
    { id: 'chart', title: '比例图', width: 80, height: 64, jpeg: landscapeJpeg },
  ]
  const result = createPdfExport({ screens })
  assert.equal(result.mediaType, 'application/pdf')
  assert.ok(result.content instanceof Uint8Array)
  assert.equal(result.bytes, result.content.byteLength)
  assert.ok(result.bytes <= 1024 * 1024)
  const text = latin1(result.content)
  assert.ok(text.startsWith('%PDF-1.4\n'))
  assert.ok(text.endsWith('%%EOF\n'))
  const catalogOffset = readObjectOffset(text, 1)
  const pageTreeOffset = readObjectOffset(text, 2)
  readObjectOffset(text, 3)
  assert.match(text.slice(catalogOffset, catalogOffset + 100), /\/PageLabels 3 0 R/)
  assert.match(text.slice(pageTreeOffset, pageTreeOffset + 120), /\/Count 2/)
  assert.ok(text.includes('/Nums [0 << /P <FEFF99969875> >> 1 << /P <FEFF6BD44F8B56FE> >>]'))

  for (const [index, screen] of screens.entries()) {
    const pageObject = 4 + index * 3
    const imageObject = pageObject + 1
    const contentObject = pageObject + 2
    const pageOffset = readObjectOffset(text, pageObject)
    const pageText = text.slice(pageOffset, text.indexOf('endobj', pageOffset))
    const pageWidth = screen.width * 0.75
    const pageHeight = screen.height * 0.75
    assert.ok(pageText.includes(`/MediaBox [0 0 ${pageWidth} ${pageHeight}]`))
    assert.ok(pageText.includes(`/Im0 ${imageObject} 0 R`))
    const contentOffset = readObjectOffset(text, contentObject)
    const contentStart = text.indexOf('stream\n', contentOffset) + 'stream\n'.length
    const contentLength = Number(/\/Length (\d+)/.exec(text.slice(contentOffset, contentStart))[1])
    const pageCommands = text.slice(contentStart, contentStart + contentLength)
    assert.equal(pageCommands, `q\n${pageWidth} 0 0 ${pageHeight} 0 0 cm\n/Im0 Do\nQ`)
    assert.deepEqual(readImageStream(result.content, text, imageObject), screen.jpeg)
  }
})

test('FFmpeg 回读 PDF 内嵌的真实 JPEG，并抽样确认图像两侧颜色', { skip: !ffmpegAvailable && 'ffmpeg is not installed' }, () => {
  const result = createPdfExport({ screens: [{ id: 'colors', title: '色块', width: 64, height: 64, jpeg: squareJpeg }] })
  const text = latin1(result.content)
  const extracted = readImageStream(result.content, text, 5)
  const directory = mkdtempSync(join(tmpdir(), 'pdf-jpeg-readback-'))
  try {
    const jpegPath = join(directory, 'embedded.jpg')
    const pixelsPath = join(directory, 'pixels.rgb')
    writeFileSync(jpegPath, extracted)
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', jpegPath, '-f', 'rawvideo', '-pix_fmt', 'rgb24', pixelsPath], { stdio: 'pipe' })
    const pixels = new Uint8Array(readFileSync(pixelsPath))
    assert.equal(pixels.byteLength, 64 * 64 * 3)
    const sample = (x, y) => Array.from(pixels.subarray((y * 64 + x) * 3, (y * 64 + x) * 3 + 3))
    const red = sample(8, 32)
    const blue = sample(55, 32)
    assert.ok(red[0] > 220 && red[1] < 50 && red[2] < 50, `left pixel should be red, got ${red}`)
    assert.ok(blue[2] > 200 && blue[0] < 50 && blue[1] < 70, `right pixel should be blue, got ${blue}`)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('拒绝缺字段、重复 ID、非法尺寸、错误 JPEG 类型、伪 JPEG 与尺寸不匹配', () => {
  expectExportError(() => createPdfExport({}), 'invalid-input', 'screens')
  expectExportError(() => createPdfExport({ screens: [] }), 'invalid-input', 'screens')
  expectExportError(() => createPdfExport({ screens: [{ id: 'one', width: 64, height: 64, jpeg: squareJpeg }, { id: 'one', width: 64, height: 64, jpeg: squareJpeg }] }), 'duplicate-id', 'screens[1].id')
  for (const width of [63, 4097, 64.5, NaN]) {
    expectExportError(() => createPdfExport({ screens: [{ id: 'bad', width, height: 64, jpeg: squareJpeg }] }), 'invalid-input', 'screens[0].width')
  }
  expectExportError(() => createPdfExport({ screens: [{ id: '../bad', width: 64, height: 64, jpeg: squareJpeg }] }), 'invalid-input', 'screens[0].id')
  expectExportError(() => createPdfExport({ screens: [{ id: 'bad', width: 64, height: 64, jpeg: new Uint8Array([1, 2, 3, 4]) }] }), 'invalid-jpeg', 'screens[0].jpeg')
  expectExportError(() => createPdfExport({ screens: [{ id: 'bad', width: 80, height: 64, jpeg: squareJpeg }] }), 'invalid-jpeg', 'screens[0].jpeg')
  expectExportError(() => createPdfExport({ screens: [{ id: 'bad', width: 64, height: 64, jpeg: new DataView(new ArrayBuffer(4)) }] }), 'invalid-input', 'screens[0].jpeg')
})

test('JPEG 输入总量和最终 PDF 产物均不得超过 1 MiB', () => {
  const oversized = new Uint8Array(PDF_EXPORT_LIMITS.maxInputBytes + 1)
  expectExportError(() => createPdfExport({ screens: [{ id: 'oversize', width: 64, height: 64, jpeg: oversized }] }), 'too-large', 'jpegBytes')

  const paddedJpeg = addJpegComment(squareJpeg, 700)
  const screens = Array.from({ length: PDF_EXPORT_LIMITS.maxScreens }, (_, index) => ({
    id: `page-${index}`,
    title: 'page',
    width: 64,
    height: 64,
    jpeg: paddedJpeg,
  }))
  assert.ok(paddedJpeg.byteLength * screens.length <= PDF_EXPORT_LIMITS.maxInputBytes)
  expectExportError(() => createPdfExport({ screens }), 'too-large', 'pdfOutputBytes')
})
