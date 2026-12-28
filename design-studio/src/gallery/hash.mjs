import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'

const HASH_RE = /^[0-9a-f]{64}$/

export function isSha256(value) {
  return typeof value === 'string' && HASH_RE.test(value)
}

function bytesOf(input) {
  if (Buffer.isBuffer(input)) return input
  if (input instanceof Uint8Array) return Buffer.from(input)
  if (typeof input === 'string') return Buffer.from(input, 'utf8')
  throw new TypeError('SHA-256 输入必须是字符串、Buffer 或 Uint8Array')
}

export function sha256(input) {
  return crypto.createHash('sha256').update(bytesOf(input)).digest('hex')
}

export const sha256Hex = sha256

export function verifySha256(input, expected) {
  if (!isSha256(expected)) return false
  const actual = Buffer.from(sha256(input), 'ascii')
  const wanted = Buffer.from(expected, 'ascii')
  return actual.length === wanted.length && crypto.timingSafeEqual(actual, wanted)
}

export function assertSha256(input, expected, label = '内容') {
  if (!isSha256(expected)) throw new TypeError('expected 必须是 64 位小写 SHA-256')
  const actual = sha256(input)
  if (!verifySha256(input, expected)) {
    const error = new Error(`${label} SHA-256 校验失败`)
    error.code = 'HASH_MISMATCH'
    error.expected = expected
    error.actual = actual
    throw error
  }
  return actual
}

function openFlags() {
  return fs.constants.O_RDONLY | (typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0)
}

function assertRegularFile(stat, filePath) {
  if (!stat.isFile()) {
    const error = new Error(`只能对普通文件计算文件哈希: ${filePath}`)
    error.code = 'NOT_FILE'
    throw error
  }
}

function assertPathRegular(stat, filePath) {
  if (stat.isSymbolicLink()) {
    const error = new Error(`不允许对软链接计算文件哈希: ${filePath}`)
    error.code = 'SYMLINK'
    throw error
  }
  assertRegularFile(stat, filePath)
}

function sameFileIdentity(left, right) {
  return left.dev === right.dev && left.ino === right.ino
}

export function sha256FileSync(filePath) {
  const pathStat = fs.lstatSync(filePath, { bigint: true })
  assertPathRegular(pathStat, filePath)
  const handle = fs.openSync(filePath, openFlags())
  try {
    const stat = fs.fstatSync(handle, { bigint: true })
    assertRegularFile(stat, filePath)
    if (!sameFileIdentity(pathStat, stat)) throw Object.assign(new Error(`文件路径在打开时被替换: ${filePath}`), { code: 'FILE_CHANGED' })
    if (stat.size > BigInt(Number.MAX_SAFE_INTEGER)) throw Object.assign(new Error(`文件超过安全读取大小: ${filePath}`), { code: 'FILE_TOO_LARGE' })
    const size = Number(stat.size)
    const hash = crypto.createHash('sha256')
    const buffer = Buffer.allocUnsafe(1024 * 1024)
    let offset = 0
    while (offset < size) {
      const read = fs.readSync(handle, buffer, 0, Math.min(buffer.length, size - offset), offset)
      if (read === 0) break
      hash.update(buffer.subarray(0, read))
      offset += read
    }
    const after = fs.fstatSync(handle, { bigint: true })
    if (offset !== size || after.dev !== stat.dev || after.ino !== stat.ino || after.size !== stat.size || after.mtimeNs !== stat.mtimeNs || after.ctimeNs !== stat.ctimeNs) {
      const error = new Error(`文件读取过程中发生变化: ${filePath}`)
      error.code = 'FILE_CHANGED'
      throw error
    }
    return hash.digest('hex')
  } finally {
    fs.closeSync(handle)
  }
}

export async function sha256File(filePath) {
  const pathStat = await fsp.lstat(filePath, { bigint: true })
  assertPathRegular(pathStat, filePath)
  const handle = await fsp.open(filePath, openFlags())
  try {
    const stat = await handle.stat({ bigint: true })
    assertRegularFile(stat, filePath)
    if (!sameFileIdentity(pathStat, stat)) throw Object.assign(new Error(`文件路径在打开时被替换: ${filePath}`), { code: 'FILE_CHANGED' })
    if (stat.size > BigInt(Number.MAX_SAFE_INTEGER)) throw Object.assign(new Error(`文件超过安全读取大小: ${filePath}`), { code: 'FILE_TOO_LARGE' })
    const size = Number(stat.size)
    const hash = crypto.createHash('sha256')
    let offset = 0
    const stream = handle.createReadStream({ autoClose: false })
    for await (const chunk of stream) {
      hash.update(chunk)
      offset += chunk.length
      if (offset > size) {
        const error = new Error(`文件读取过程中大小发生变化: ${filePath}`)
        error.code = 'FILE_CHANGED'
        throw error
      }
    }
    const after = await handle.stat({ bigint: true })
    if (offset !== size || after.dev !== stat.dev || after.ino !== stat.ino || after.size !== stat.size || after.mtimeNs !== stat.mtimeNs || after.ctimeNs !== stat.ctimeNs) {
      const error = new Error(`文件读取过程中发生变化: ${filePath}`)
      error.code = 'FILE_CHANGED'
      throw error
    }
    return hash.digest('hex')
  } finally {
    await handle.close()
  }
}

export async function verifyFileSha256(filePath, expected) {
  if (!isSha256(expected)) return false
  const actual = await sha256File(filePath)
  const wanted = Buffer.from(expected, 'ascii')
  const observed = Buffer.from(actual, 'ascii')
  return observed.length === wanted.length && crypto.timingSafeEqual(observed, wanted)
}

export const SHA256_RE = HASH_RE
