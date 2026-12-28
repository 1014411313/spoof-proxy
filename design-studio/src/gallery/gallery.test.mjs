import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { writeZip } from '../../vendor/dsh-design-studio/lib/gallery/zip.js'
import {
  checkDesignPackage,
  parseManifest,
  readTgz,
  readZip,
  scanDesignDirectory,
  sha256,
  sha256File,
  sha256FileSync,
  validateArchiveEntries,
  validateDesignFiles,
  validateMarketEntry,
  validateMarketIndex,
  validateRelativePath,
  verifyFileSha256,
  verifySha256,
} from './index.mjs'

function tarEntry(name, data, { type = '0', mode = '0000644' } = {}) {
  const header = Buffer.alloc(512)
  const put = (value, start, length) => Buffer.from(String(value)).copy(header, start, 0, length)
  put(name, 0, 100)
  put(mode, 100, 8)
  put('0000000', 108, 8)
  put('0000000', 116, 8)
  put(data.length.toString(8).padStart(11, '0') + '\0', 124, 12)
  put('00000000000', 136, 12)
  put('        ', 148, 8)
  put(type, 156, 1)
  put('ustar\0', 257, 6)
  put('00', 263, 2)
  let sum = 0
  for (const byte of header) sum += byte
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8)
  return Buffer.concat([header, data, Buffer.alloc((512 - data.length % 512) % 512)])
}

function archiveFixture(entries) {
  return zlib.gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]))
}

const manifestFixture = {
  format: 1,
  type: 'template',
  title: { zh: '书店首页' },
  kind: 'web',
  screens: [{ file: 'home.html' }],
}

test('manifest schema accepts the minimum legacy shape and validates references', () => {
  const result = parseManifest(JSON.stringify(manifestFixture))
  assert.equal(result.ok, true)
  assert.equal(result.value.title.zh, '书店首页')
  assert.equal(parseManifest({ format: 1, type: 'style', title: { en: 'Quiet' } }).ok, true)
  assert.equal(parseManifest({ ...manifestFixture, title: { zh: 'x' }, screens: [{ file: '../home.html' }] }).ok, false)
  assert.equal(parseManifest(Buffer.from([0xff, 0xfe])).ok, false)
})

test('relative-path policy rejects traversal, absolute, hidden, sensitive and excessive paths', () => {
  for (const unsafe of ['../secret', 'a/../secret', '/etc/passwd', 'C:/secret', 'a\\b', '.env', 'assets/.private', 'id_rsa', 'keys/server.pem']) {
    assert.equal(validateRelativePath(unsafe).ok, false, unsafe)
  }
  assert.equal(validateRelativePath('assets/cover.webp').ok, true)
  assert.equal(validateRelativePath('a/b/c/d/e/f/g/h/i.txt').ok, false)
})

test('ZIP read validates paths, duplicate names, symlink modes and file/total bounds', () => {
  const safe = writeZip([
    { path: 'design.json', data: Buffer.from(JSON.stringify(manifestFixture)) },
    { path: 'home.html', data: Buffer.from('<html>ok</html>') },
  ])
  assert.equal(readZip(safe).files.length, 2)
  assert.throws(() => readZip(safe, { maxTotalBytes: 8 }), /total-too-large/)
  assert.equal(checkDesignPackage(readZip(safe).files).ok, true)
  const withJunk = readZip(writeZip([{ path: 'Thumbs.db', data: Buffer.from('junk') }, { path: '__MACOSX/._home.html', data: Buffer.from('junk') }, { path: 'home.html', data: Buffer.from('ok') }]))
  assert.deepEqual(withJunk.files.map((file) => file.path), ['home.html'])
  assert.throws(() => readZip(writeZip([{ path: '../escape', data: Buffer.from('x') }])), /path/)
  assert.throws(() => readZip(writeZip([{ path: '.env', data: Buffer.from('x') }])), /hidden-file|sensitive-file/)
  assert.throws(() => validateArchiveEntries([{ path: 'a.txt', size: 3 }, { path: 'A.txt', size: 3 }]), /duplicate/)
  assert.throws(() => validateArchiveEntries([{ path: 'large.txt', size: 4 }], { maxFileBytes: 3 }), /file-too-large/)

  const linked = writeZip([{ path: 'linked', data: Buffer.from('target') }])
  const central = linked.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  linked.writeUInt32LE((0o120777 << 16) >>> 0, central + 38)
  linked.writeUInt16LE(3 << 8, central + 4)
  assert.throws(() => readZip(linked), /link/)
})

test('TGZ read accepts package-prefixed regular files and rejects traversal and symbolic links', () => {
  const safe = archiveFixture([
    tarEntry('package/assets/', Buffer.alloc(0), { type: '5', mode: '00040755' }),
    tarEntry('package/design.json', Buffer.from(JSON.stringify(manifestFixture))),
    tarEntry('package/home.html', Buffer.from('<html/>')),
  ])
  assert.deepEqual(readTgz(safe).files.map((file) => file.path), ['design.json', 'home.html'])
  assert.throws(() => readTgz(archiveFixture([tarEntry('package/../escape', Buffer.from('x'))])), /path/)
  assert.throws(() => readTgz(archiveFixture([tarEntry('package/link', Buffer.from('target'), { type: '2', mode: '0000777' })])), /link/)
})

test('package validator distinguishes unknown sizes, actual bounds and digest mismatch', () => {
  assert.equal(validateDesignFiles([{ path: 'a.txt' }]).issues[0].code, 'size-unknown')
  assert.equal(validateDesignFiles([{ path: 'a.txt', data: Buffer.from('abc'), size: 4 }]).issues[0].code, 'size-mismatch')
  assert.equal(validateDesignFiles([{ path: 'a.txt', data: Buffer.from('abc'), sha256: sha256('wrong') }]).issues[0].code, 'hash-mismatch')
  const valid = validateDesignFiles([{ path: 'a.txt', data: Buffer.from('abc'), sha256: sha256('abc') }])
  assert.equal(valid.ok, true)
  assert.equal(valid.totalBytes, 3)
  assert.equal(verifySha256('abc', sha256('abc')), true)
  assert.equal(verifySha256('abc', sha256('different')), false)
})

test('filesystem scanner refuses hidden files and symlinks and hashes stable regular files', async (t) => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-security-'))
  const root = path.join(parent, 'design')
  const outside = path.join(parent, 'outside')
  await fs.mkdir(root)
  await fs.mkdir(outside)
  t.after(() => fs.rm(parent, { recursive: true, force: true }))
  await fs.writeFile(path.join(root, 'home.html'), '<html/>')
  await fs.writeFile(path.join(root, '.env'), 'secret')
  await fs.writeFile(path.join(root, 'Thumbs.db'), 'junk')
  await fs.mkdir(path.join(root, '__MACOSX'))
  await fs.writeFile(path.join(root, '__MACOSX', '._home.html'), 'junk')
  await fs.writeFile(path.join(outside, 'secret.txt'), 'secret')
  try {
    await fs.symlink(outside, path.join(root, 'linked'))
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'ENOSYS') return t.skip(`symlink unsupported: ${error.code}`)
    throw error
  }
  const result = await scanDesignDirectory(root)
  assert.equal(result.ok, false)
  assert.ok(result.issues.some((item) => item.code === 'hidden-file' || item.code === 'sensitive-file'))
  assert.ok(result.issues.some((item) => item.code === 'symlink'))
  assert.equal(sha256FileSync(path.join(root, 'home.html')), await sha256File(path.join(root, 'home.html')))
  assert.equal(await verifyFileSha256(path.join(root, 'home.html'), sha256('<html/>')), true)
  const linkedFile = path.join(root, 'linked-file.html')
  await fs.symlink(path.join(root, 'home.html'), linkedFile)
  assert.throws(() => sha256FileSync(linkedFile), { code: 'SYMLINK' })
  await assert.rejects(sha256File(linkedFile), { code: 'SYMLINK' })
})

test('market models validate actual vendored catalog and an individual entry', async () => {
  const catalogPath = new URL('../../vendor/dsh-design-studio/gallery-seed/index.json', import.meta.url)
  const catalog = JSON.parse(await fs.readFile(catalogPath, 'utf8'))
  assert.equal(validateMarketIndex(catalog).ok, true)
  assert.equal(validateMarketEntry(catalog.designs[0]).ok, true)
  assert.equal(validateMarketEntry({ ...catalog.designs[0], files: [{ p: '../escape', size: 1, sha256: 'a'.repeat(64) }] }).ok, false)
})
