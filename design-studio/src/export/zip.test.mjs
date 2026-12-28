import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ExportError } from './index.mjs'
import { encodeZip } from './zip.mjs'

const decoder = new TextDecoder()

function readUint16(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8)
}

function readUint32(bytes, offset) {
  return (bytes[offset]
    | (bytes[offset + 1] << 8)
    | (bytes[offset + 2] << 16)
    | (bytes[offset + 3] << 24)) >>> 0
}

function centralDirectory(bytes) {
  const endOffset = bytes.length - 22
  assert.equal(readUint32(bytes, endOffset), 0x06054b50)
  const count = readUint16(bytes, endOffset + 10)
  const size = readUint32(bytes, endOffset + 12)
  const offset = readUint32(bytes, endOffset + 16)
  assert.equal(offset + size, endOffset)
  const entries = []
  let cursor = offset
  for (let index = 0; index < count; index += 1) {
    assert.equal(readUint32(bytes, cursor), 0x02014b50)
    const nameLength = readUint16(bytes, cursor + 28)
    const extraLength = readUint16(bytes, cursor + 30)
    const commentLength = readUint16(bytes, cursor + 32)
    const compressedSize = readUint32(bytes, cursor + 20)
    const uncompressedSize = readUint32(bytes, cursor + 24)
    const localOffset = readUint32(bytes, cursor + 42)
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength))
    entries.push({
      name,
      flags: readUint16(bytes, cursor + 8),
      method: readUint16(bytes, cursor + 10),
      time: readUint16(bytes, cursor + 12),
      date: readUint16(bytes, cursor + 14),
      compressedSize,
      uncompressedSize,
      localOffset,
    })
    cursor += 46 + nameLength + extraLength + commentLength
  }
  assert.equal(cursor, offset + size)
  return entries
}

function expectRejected(entries, options = {}) {
  assert.throws(
    () => encodeZip(entries, options),
    (error) => error instanceof ExportError,
  )
}

test('编码结果确定、按 UTF-8 字节排序且使用固定 store ZIP 元数据', () => {
  const entries = [
    { path: 'z.txt', data: '最后' },
    { path: 'a.txt', data: 'alpha' },
    { path: '目录/文件.txt', data: new Uint8Array([0, 1, 255]) },
  ]
  const first = encodeZip(entries)
  const second = encodeZip([...entries].reverse())
  assert.deepEqual(first, second)

  const central = centralDirectory(first)
  assert.deepEqual(central.map((entry) => entry.name), ['a.txt', 'z.txt', '目录/文件.txt'])
  for (const entry of central) {
    assert.equal(entry.flags, 0x0800)
    assert.equal(entry.method, 0)
    assert.equal(entry.time, 0)
    assert.equal(entry.date, 0x0021)
    assert.equal(entry.compressedSize, entry.uncompressedSize)
  }
})

test('支持空文件和 UTF-8 字符串，并返回独立 Uint8Array', () => {
  const bytes = encodeZip([
    { path: 'empty.txt', data: '' },
    { path: 'text.txt', data: '你好，ZIP' },
  ])
  assert.ok(bytes instanceof Uint8Array)
  assert.equal(bytes.byteOffset, 0)
  assert.equal(bytes.byteLength, bytes.length)
  const before = bytes.slice()
  bytes[0] ^= 0xff
  assert.notDeepEqual(bytes, before)
  const fresh = encodeZip([{ path: 'empty.txt', data: '' }, { path: 'text.txt', data: '你好，ZIP' }])
  assert.deepEqual(fresh, before)
})

test('拒绝重复、大小写冲突、危险路径、非法数据和各项限额', () => {
  expectRejected([{ path: 'a.txt', data: 'a' }, { path: 'a.txt', data: 'b' }])
  expectRejected([{ path: 'a.txt', data: 'a' }, { path: 'A.TXT', data: 'b' }])
  for (const path of [
    '../secret.txt',
    '/absolute.txt',
    'C:/absolute.txt',
    'folder\\file.txt',
    'folder/./file.txt',
    'folder//file.txt',
    '.git/config',
    'private.pem',
    'folder/file.txt%00',
    'folder/' + 'x'.repeat(1024) + '.txt',
  ]) expectRejected([{ path, data: 'x' }])
  expectRejected([{ path: 'bad.txt', data: new ArrayBuffer(1) }])
  expectRejected([{ path: 'bad.txt', data: ['x'] }])
  expectRejected([{ path: 'large.txt', data: '12345' }], { maxZipEntryBytes: 4 })
  expectRejected([{ path: 'a.txt', data: '123' }, { path: 'b.txt', data: '456' }], { maxZipTotalBytes: 5 })
  expectRejected([{ path: 'a.txt', data: 'x' }], { maxZipEntries: 0 })
  expectRejected([{ path: 'a/b/c.txt', data: 'x' }], { maxZipPathDepth: 2 })
  expectRejected([{ path: 'a.txt', data: 'x' }], { maxOutputBytes: 1 })
})

test('系统 unzip -tqq 可读取编码结果，且内容与输入完全一致', () => {
  const directory = mkdtempSync(join(tmpdir(), 'aicode-zip-test-'))
  const archivePath = join(directory, 'fixture.zip')
  const extractPath = join(directory, 'extract')
  try {
    const source = [
      { path: 'data/bytes.bin', data: new Uint8Array([0, 1, 2, 127, 128, 255]) },
      { path: 'index.html', data: '<h1>你好</h1>' },
      { path: 'empty.txt', data: '' },
    ]
    const archive = encodeZip(source)
    writeFileSync(archivePath, archive)
    execFileSync('unzip', ['-tqq', archivePath], { stdio: 'pipe' })
    execFileSync('unzip', ['-qq', archivePath, '-d', extractPath], { stdio: 'pipe' })
    assert.deepEqual(new Uint8Array(readFileSync(join(extractPath, 'data/bytes.bin'))), source[0].data)
    assert.equal(readFileSync(join(extractPath, 'index.html'), 'utf8'), source[1].data)
    assert.equal(readFileSync(join(extractPath, 'empty.txt')).byteLength, 0)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
