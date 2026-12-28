import test from 'node:test'
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { readFile, readdir, rename, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createImages, validateSnapshot } from '../src/browser/images.mjs'

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(name, data = Buffer.alloc(0)) {
  const type = Buffer.from(name, 'ascii')
  const output = Buffer.alloc(data.length + 12)
  output.writeUInt32BE(data.length, 0)
  type.copy(output, 4)
  data.copy(output, 8)
  output.writeUInt32BE(crc32(output.subarray(4, output.length - 4)), output.length - 4)
  return output
}

function pngBase64({ width = 1, height = 1, extraTextBytes = 0 } = {}) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const parts = [
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
  ]
  if (extraTextBytes) parts.push(chunk('tEXt', Buffer.concat([Buffer.from('Comment\0'), Buffer.alloc(extraTextBytes, 0x78)])))
  parts.push(chunk('IDAT', deflateSync(Buffer.from([0, 0, 0, 0, 0]))), chunk('IEND'))
  return Buffer.concat(parts).toString('base64')
}

function sizedPng(chars) {
  const overhead = Buffer.byteLength(pngBase64({ extraTextBytes: 1 }), 'base64') - 1
  const value = pngBase64({ extraTextBytes: chars * 3 / 4 - overhead })
  assert.equal(value.length, chars)
  return value
}

function image(id, base64 = pngBase64()) {
  return { id, base64 }
}

test('saves PNGs in order under private random paths and serializes concurrent batches', async t => {
  const manager = createImages()
  const otherManager = createImages()
  t.after(() => manager.close())
  t.after(() => otherManager.close())
  assert.deepEqual(await manager.save([]), [])
  const userPath = join(tmpdir(), `caller-image-${process.pid}-${Date.now()}.png`)
  const otherBatch = [image(userPath), image('look-1', pngBase64({ extraTextBytes: 7 }))]
  const otherSaved = await otherManager.save(otherBatch)
  const otherPath = otherSaved[0].id
  assert.notEqual(otherPath, userPath)
  for (const [index, item] of otherSaved.entries()) {
    assert.deepEqual(Object.keys(item), ['id'])
    assert.deepEqual(await readFile(item.id), Buffer.from(otherBatch[index].base64, 'base64'))
  }
  const batches = await Promise.all(Array.from({ length: 4 }, (_, batch) =>
    manager.save(Array.from({ length: 3 }, (_, index) => image(`${batch}-${index}`)))))
  const paths = batches.flatMap(batch => batch.map(item => item.id))
  assert.equal(new Set(paths).size, 12)
  assert.ok(paths.every(path => path.startsWith(join(resolve(tmpdir()), 'aicode-design-studio-images-')) && path.endsWith('.png')))
  assert.equal(new Set(paths.map(dirname)).size, 1)
  assert.notEqual(dirname(otherPath), dirname(paths[0]))
  assert.equal((await stat(dirname(paths[0]))).mode & 0o777, 0o700)
  for (const path of paths) {
    assert.equal((await stat(path)).mode & 0o777, 0o600)
    assert.deepEqual(await readFile(path), Buffer.from(pngBase64(), 'base64'))
  }

  const closing = manager.close()
  await assert.rejects(manager.save([image('after-close')]), /已关闭/u)
  await closing
  for (const path of paths) await assert.rejects(stat(path), { code: 'ENOENT' })
  await assert.rejects(stat(dirname(paths[0])), { code: 'ENOENT' })
  assert.deepEqual(await readFile(otherPath), Buffer.from(pngBase64(), 'base64'))
  await otherManager.close()
  await assert.rejects(stat(otherPath), { code: 'ENOENT' })
})

test('close drains pending saves exactly once and rejects any later writes', async () => {
  const manager = createImages()
  const pending = [manager.save([image('a')]), manager.save([image('b')])]
  const closing = manager.close()
  await assert.rejects(manager.save([image('too-late')]), /已关闭/u)
  const batches = await Promise.all(pending)
  await Promise.all([closing, manager.close()])
  for (const { id } of batches.flat()) await assert.rejects(stat(id), { code: 'ENOENT' })
  await manager.close()
  await assert.rejects(manager.save([]), /已关闭/u)
})

test('rejects malformed PNGs and structurally invalid inputs before saving a batch', async t => {
  const manager = createImages()
  t.after(() => manager.close())
  const valid = pngBase64()
  const wrongSignature = Buffer.from(valid, 'base64')
  wrongSignature[0] = 0
  const wrongCrc = Buffer.from(valid, 'base64')
  wrongCrc[29] ^= 0xff
  const truncated = Buffer.from(valid, 'base64').subarray(0, -12).toString('base64')
  const trailing = Buffer.concat([Buffer.from(valid, 'base64'), Buffer.from([0])]).toString('base64')
  const emptyData = Buffer.concat([Buffer.from(valid, 'base64').subarray(0, 33), chunk('IDAT'), chunk('IEND')]).toString('base64')
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const padded = valid.replace(/.(?==+$)/u, char => alphabet[alphabet.indexOf(char) + 1])
  assert.notEqual(padded, valid)
  assert.deepEqual(Buffer.from(padded, 'base64'), Buffer.from(valid, 'base64'))
  const [{ id: initial }] = await manager.save([image('initial')])
  for (const png of [
    'not base64', 'AA=A', padded, `${valid}    `, wrongSignature.toString('base64'), wrongCrc.toString('base64'),
    truncated, trailing, emptyData, pngBase64({ width: 0 }), pngBase64({ width: 4097 }), pngBase64({ width: 4096, height: 1025 }),
  ]) await assert.rejects(manager.save([image('ok'), image('bad', png)]))
  for (const input of [
    null, Array(1), [null], [{}], [{ id: 'only-id' }], [image('')], [image(123)],
    [image('duplicate'), image('duplicate')],
    [image('one', valid), { id: 'two', get base64() { throw new Error('getter must not run') } }],
    [image('unknown', valid), { id: 'extra', base64: valid, path: '/tmp/forbidden.png' }],
    Array.from({ length: 4 }, (_, index) => image(String(index), valid)),
  ]) await assert.rejects(manager.save(input), TypeError)
  assert.deepEqual(await readdir(dirname(initial)), [basename(initial)])
  const [saved] = await manager.save([image('valid-after-rejections', valid)])
  assert.deepEqual(await readFile(saved.id), Buffer.from(valid, 'base64'))
})

test('enforces per-save image count and aggregate Base64 character limits', async t => {
  const manager = createImages()
  t.after(() => manager.close())
  const large = sizedPng(500_000)
  await assert.rejects(manager.save([image('a', large), image('b', large), image('c', sizedPng(500_004))]), /1500000/u)
  assert.equal((await manager.save([image('a', large), image('b', large), image('c', large)])).length, 3)
})

test('caps lifetime file count and byte totals independently', async t => {
  const countManager = createImages()
  t.after(() => countManager.close())
  for (let index = 0; index < 4; index++) {
    assert.equal((await countManager.save(Array.from({ length: 3 }, (_, offset) => image(`${index}-${offset}`)))).length, 3)
  }
  await assert.rejects(countManager.save([image('thirteenth')]), /数量或总量上限/u)

  const byteManager = createImages()
  t.after(() => byteManager.close())
  const large = pngBase64({ extraTextBytes: 1_050_000 })
  assert.ok(large.length < 1_500_000)
  for (let index = 0; index < 3; index++) await byteManager.save([image(`large-${index}`, large)])
  await assert.rejects(byteManager.save([image('over-total', large)]), /数量或总量上限/u)
})

test('close preserves a replaced path instead of deleting a file it did not create', async t => {
  const manager = createImages()
  t.after(() => manager.close())
  const [{ id: path }] = await manager.save([image('owned')])
  await writeFile(`${path}.new`, 'not owned by manager', { flag: 'wx', mode: 0o600 })
  await rename(`${path}.new`, path)
  await manager.close()
  assert.equal(await readFile(path, 'utf8'), 'not owned by manager')
  assert.deepEqual(await readdir(dirname(path)), [basename(path)])
  await unlink(path)
  await rmdir(dirname(path))
})

test('validateSnapshot accepts only bounded PNG data URLs and preserves the original URL', () => {
  const prefix = 'data:image/png;base64,'
  const maxChars = Math.floor((524_288 - prefix.length) / 4) * 4
  const longest = prefix + sizedPng(maxChars)
  assert.equal(validateSnapshot(longest), longest)
  assert.throws(() => validateSnapshot(prefix + sizedPng(maxChars + 4)), /524288/u)
  const valid = pngBase64()
  for (const image of [
    undefined, null, {}, valid, `data:image/jpeg;base64,${valid}`, ` ${prefix}${valid}`,
    prefix, prefix + 'AAAA', prefix + valid + '\n', prefix + pngBase64({ width: 4097 }), prefix + valid.slice(0, -16),
  ]) assert.throws(() => validateSnapshot(image), TypeError)
})
