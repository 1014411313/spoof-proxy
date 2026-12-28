import { inflateRawSync, gunzipSync } from 'node:zlib'
import { DEFAULT_LIMITS, isJunkPath, validateArchivePath } from './path-policy.mjs'

export const ZIP_LIMITS = Object.freeze({
  maxFiles: DEFAULT_LIMITS.maxFiles,
  maxFileBytes: DEFAULT_LIMITS.maxFileBytes,
  maxTotalBytes: DEFAULT_LIMITS.maxTotalBytes,
  maxArchiveBytes: DEFAULT_LIMITS.maxArchiveBytes,
})
export const TGZ_LIMITS = Object.freeze({
  maxFiles: 2000,
  maxFileBytes: 8 * 1024 * 1024,
  maxTotalBytes: 100 * 1024 * 1024,
  maxArchiveBytes: 40 * 1024 * 1024,
})

export class ArchiveValidationError extends Error {
  constructor(format, code, message, path = '') {
    super(`${format} ${code}${path ? `: ${path}` : ''}${message ? ` (${message})` : ''}`)
    this.name = 'ArchiveValidationError'
    this.format = format
    this.code = code
    this.path = path
  }
}

function fail(format, code, message = '', path = '') {
  throw new ArchiveValidationError(format, code, message, path)
}

function asBuffer(input, format) {
  if (Buffer.isBuffer(input)) return input
  if (input instanceof Uint8Array) return Buffer.from(input)
  fail(format, 'input', '输入必须是 Buffer 或 Uint8Array')
}

function bytesOf(input) {
  if (Buffer.isBuffer(input)) return input
  if (input instanceof Uint8Array) return Buffer.from(input)
  return null
}

function limitsOf(input, defaults) {
  const value = input && typeof input === 'object' ? input : {}
  const out = { ...defaults }
  for (const key of Object.keys(out)) {
    if (value[key] !== undefined) {
      if (!Number.isSafeInteger(value[key]) || value[key] < 0) throw new TypeError(`${key} 必须是非负安全整数`)
      out[key] = value[key]
    }
  }
  return out
}

function decodeName(buffer, format) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer) } catch { fail(format, 'name', '文件名不是有效 UTF-8') }
}

function checkPath(raw, format, { directory = false, allowJunk = true } = {}) {
  if (typeof raw !== 'string' || !raw) fail(format, 'path-empty', '条目路径不能为空')
  const value = raw
  const basic = value.replace(/\/$/, '')
  const hasUnsafePrefix = basic.startsWith('/') || /^[A-Za-z]:([\\/]|$)/.test(basic) || basic.includes('\\') || /[\u0000-\u001f\u007f]/.test(basic) || basic.split('/').some((part) => part === '..' || part === '.')
  if (hasUnsafePrefix) fail(format, 'path', '路径穿越、绝对路径或控制字符', value)
  if (allowJunk && isJunkPath(value)) return { skipped: true, path: value }
  const checked = validateArchivePath(basic, { allowHidden: false, allowSensitive: false, allowDirectory: directory, maxPathDepth: 16 })
  if (!checked.ok) fail(format, checked.issues[0].code, checked.issues[0].message, value)
  return { skipped: false, path: checked.path.replace(/\/$/, '') }
}

function modeType(mode) {
  return (Number(mode) >>> 12) & 0xf
}

function validateEntryMetadata(entry, limits, format = 'archive') {
  const raw = entry?.path ?? entry?.name
  const directory = Boolean(entry?.directory || entry?.isDirectory || entry?.type === 'directory' || (typeof raw === 'string' && raw.endsWith('/')))
  const checked = checkPath(raw, format, { directory, allowJunk: entry?.allowJunk !== false })
  if (entry?.symlink || entry?.hardlink || entry?.link || entry?.device || entry?.fifo || ['symlink', 'symbolic-link', 'hardlink', 'hard-link', 'link', 'device', 'fifo'].includes(entry?.type)) fail(format, 'link', '不接受软链接、硬链接、设备或管道', checked.path)
  if (entry?.encrypted || (Number(entry?.flags) & 1) !== 0) fail(format, 'encrypted', '不接受加密条目', checked.path)
  if (checked.skipped || directory) return { ...entry, path: checked.path, skipped: true, directory }
  if (entry?.mode !== undefined) {
    const type = modeType(entry.mode)
    if (type !== 0 && type !== 8 && !(directory && type === 4)) fail(format, 'link', '条目不是普通文件或目录', checked.path)
  }
  const data = bytesOf(entry?.data)
  const size = entry?.size ?? entry?.uncompressedSize ?? (data ? data.length : undefined)
  if (!Number.isSafeInteger(size) || size < 0) fail(format, 'size', '条目大小不是安全整数', checked.path)
  if (size > limits.maxFileBytes) fail(format, 'file-too-large', `单文件上限 ${limits.maxFileBytes}`, checked.path)
  return { ...entry, path: checked.path, size, skipped: false, directory: false }
}

export function validateArchiveEntries(entries, limits = {}, format = 'archive') {
  if (!Array.isArray(entries)) throw new TypeError('entries 必须是数组')
  const caps = limitsOf(limits, format === 'tgz' ? TGZ_LIMITS : ZIP_LIMITS)
  if (entries.length > caps.maxFiles * 2) fail(format, 'too-many-entries', `条目数超过 ${caps.maxFiles * 2}`)
  const seen = new Set()
  let total = 0
  const checked = []
  for (const entry of entries) {
    const item = validateEntryMetadata(entry, caps, format)
    if (item.skipped) {
      checked.push(item)
      continue
    }
    const key = item.path.toLocaleLowerCase('en-US')
    if (seen.has(key)) fail(format, 'duplicate', '路径重复（不区分大小写）', item.path)
    seen.add(key)
    total += item.size
    if (!Number.isSafeInteger(total) || total > caps.maxTotalBytes) fail(format, 'total-too-large', `总大小上限 ${caps.maxTotalBytes}`)
    if (seen.size > caps.maxFiles) fail(format, 'too-many-files', `文件数上限 ${caps.maxFiles}`)
    checked.push(item)
  }
  return { ok: true, entries: checked, files: checked.filter((entry) => !entry.skipped), totalBytes: total, fileCount: seen.size }
}

function crc32(buffer) {
  let result = 0xffffffff
  for (let byte of buffer) {
    for (let bit = 0; bit < 8; bit++) {
      const mix = (result ^ byte) & 1
      result >>>= 1
      if (mix) result ^= 0xedb88320
      byte >>>= 1
    }
  }
  return (result ^ 0xffffffff) >>> 0
}

export { crc32 }

function findEocd(buffer) {
  const start = Math.max(0, buffer.length - 22 - 0xffff)
  for (let index = buffer.length - 22; index >= start; index--) if (buffer.readUInt32LE(index) === 0x06054b50) return index
  return -1
}

function stripWrapper(files) {
  const paths = files.map((file) => file.path)
  const tops = new Set(paths.map((value) => value.includes('/') ? value.slice(0, value.indexOf('/')) : ''))
  if (paths.length && tops.size === 1 && !tops.has('')) {
    const wrapper = [...tops][0]
    return { wrapper, files: files.map((file) => ({ ...file, path: file.path.slice(wrapper.length + 1) })) }
  }
  return { wrapper: '', files }
}

export function readZip(input, options = {}) {
  const buffer = asBuffer(input, 'zip')
  const caps = limitsOf(options, ZIP_LIMITS)
  if (buffer.length > caps.maxArchiveBytes) fail('zip', 'archive-too-large', `压缩包上限 ${caps.maxArchiveBytes}`)
  if (buffer.length < 22) fail('zip', 'bad-header', '压缩包过短')
  const eocd = findEocd(buffer)
  if (eocd < 0) fail('zip', 'bad-header', '找不到中央目录结尾')
  const disk = buffer.readUInt16LE(eocd + 4)
  const centralDisk = buffer.readUInt16LE(eocd + 6)
  const diskCount = buffer.readUInt16LE(eocd + 8)
  const count = buffer.readUInt16LE(eocd + 10)
  const centralSize = buffer.readUInt32LE(eocd + 12)
  const centralOffset = buffer.readUInt32LE(eocd + 16)
  const commentLength = buffer.readUInt16LE(eocd + 20)
  if (disk !== 0 || centralDisk !== 0 || diskCount !== count) fail('zip', 'multi-disk', '不接受分卷 ZIP')
  if (eocd + 22 + commentLength !== buffer.length) fail('zip', 'bad-comment', 'ZIP 注释长度不匹配')
  if (count === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) fail('zip', 'zip64', '不接受 ZIP64')
  if (count > caps.maxFiles * 2) fail('zip', 'too-many-entries', `条目数超过 ${caps.maxFiles * 2}`)
  if (centralOffset + centralSize > eocd || centralOffset < 0) fail('zip', 'bad-directory', '中央目录越界')

  const entries = []
  let cursor = centralOffset
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > eocd || buffer.readUInt32LE(cursor) !== 0x02014b50) fail('zip', 'bad-directory', '中央目录条目损坏')
    const flags = buffer.readUInt16LE(cursor + 8)
    const method = buffer.readUInt16LE(cursor + 10)
    const crc = buffer.readUInt32LE(cursor + 16)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const uncompressedSize = buffer.readUInt32LE(cursor + 24)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const madeBy = buffer.readUInt16LE(cursor + 4) >>> 8
    const externalAttributes = buffer.readUInt32LE(cursor + 38)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const end = cursor + 46 + nameLength + extraLength + commentLength
    if (end > eocd) fail('zip', 'bad-directory', '中央目录长度越界')
    const name = decodeName(buffer.subarray(cursor + 46, cursor + 46 + nameLength), 'zip')
    const directory = name.endsWith('/') || ((externalAttributes & 0x10) !== 0)
    const unixMode = (externalAttributes >>> 16) & 0xffff
    if (madeBy === 3 && unixMode && modeType(unixMode) !== 0 && modeType(unixMode) !== 8 && !(directory && modeType(unixMode) === 4)) fail('zip', 'link', '条目不是普通文件或目录', name)
    const metadata = validateEntryMetadata({ path: name, directory, encrypted: (flags & 1) !== 0, mode: madeBy === 3 ? unixMode : undefined, size: uncompressedSize }, caps, 'zip')
    entries.push({ ...metadata, name, flags, method, crc, compressedSize, uncompressedSize, localOffset, centralEnd: end })
    cursor = end
  }
  if (cursor !== centralOffset + centralSize) fail('zip', 'bad-directory', '中央目录大小与条目边界不一致')
  const checked = validateArchiveEntries(entries, caps, 'zip')
  const files = []
  const spans = []
  for (const entry of checked.entries) {
    if (entry.skipped) continue
    if (entry.method !== 0 && entry.method !== 8) fail('zip', 'method', `不支持压缩方法 ${entry.method}`, entry.path)
    if (entry.localOffset + 30 > centralOffset || buffer.readUInt32LE(entry.localOffset) !== 0x04034b50) fail('zip', 'bad-local-header', '本地文件头损坏', entry.path)
    const localFlags = buffer.readUInt16LE(entry.localOffset + 6)
    const localMethod = buffer.readUInt16LE(entry.localOffset + 8)
    const localNameLength = buffer.readUInt16LE(entry.localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(entry.localOffset + 28)
    const localNameEnd = entry.localOffset + 30 + localNameLength
    if (localNameEnd > centralOffset || decodeName(buffer.subarray(entry.localOffset + 30, localNameEnd), 'zip') !== entry.name || localMethod !== entry.method || (localFlags & 0x0009) !== (entry.flags & 0x0009)) fail('zip', 'header-mismatch', '中央目录与本地文件头不一致', entry.path)
    const start = localNameEnd + localExtraLength
    const end = start + entry.compressedSize
    if (start < 0 || end < start || end > centralOffset || end > buffer.length) fail('zip', 'bad-data', '压缩数据越界', entry.path)
    spans.push([entry.localOffset, end, entry.path])
    const raw = buffer.subarray(start, end)
    let data
    if (entry.method === 0) data = Buffer.from(raw)
    else {
      try { data = inflateRawSync(raw, { maxOutputLength: caps.maxFileBytes }) } catch { fail('zip', 'inflate', '解压失败或超过单文件上限', entry.path) }
    }
    if (data.length !== entry.uncompressedSize || data.length > caps.maxFileBytes) fail('zip', 'size-mismatch', '实际解压大小与声明不符', entry.path)
    if (crc32(data) !== entry.crc) fail('zip', 'crc', 'CRC 校验失败', entry.path)
    files.push({ path: entry.path, data })
  }
  spans.sort((a, b) => a[0] - b[0])
  for (let index = 1; index < spans.length; index++) if (spans[index][0] < spans[index - 1][1]) fail('zip', 'overlap', '文件数据范围重叠', spans[index][2])
  const wrapped = options.stripWrapper === false ? { wrapper: '', files } : stripWrapper(files)
  return { format: 'zip', files: wrapped.files, skipped: checked.entries.filter((entry) => entry.skipped).map((entry) => entry.path), wrapper: wrapped.wrapper, totalBytes: wrapped.files.reduce((sum, file) => sum + file.data.length, 0) }
}

function readString(buffer, start, length, format = 'tgz') {
  const field = buffer.subarray(start, start + length)
  const nul = field.indexOf(0)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(field.subarray(0, nul < 0 ? field.length : nul)) } catch { fail(format, 'encoding', 'tar 文本字段不是有效 UTF-8') }
}

function readTarNumber(buffer, start, length) {
  const raw = buffer.subarray(start, start + length)
  let end = raw.indexOf(0)
  if (end < 0) end = raw.length
  const value = raw.subarray(0, end).toString('ascii').trim().replace(/^\+/, '')
  if (!value) return 0
  if (!/^[0-7]+$/.test(value)) fail('tgz', 'number', 'tar 数值字段不是八进制')
  const number = Number.parseInt(value, 8)
  if (!Number.isSafeInteger(number)) fail('tgz', 'number', 'tar 数值超出安全范围')
  return number
}

function paxPath(buffer) {
  let offset = 0
  let value = ''
  while (offset < buffer.length) {
    if (buffer[offset] === 0) break
    const space = buffer.indexOf(0x20, offset)
    if (space <= offset) fail('tgz', 'pax', 'PAX 记录长度无效')
    const lengthText = buffer.subarray(offset, space).toString('ascii')
    if (!/^[1-9][0-9]*$/.test(lengthText)) fail('tgz', 'pax', 'PAX 记录长度无效')
    const length = Number(lengthText)
    if (!Number.isSafeInteger(length) || offset + length > buffer.length || buffer[offset + length - 1] !== 0x0a) fail('tgz', 'pax', 'PAX 记录越界')
    const record = buffer.subarray(space + 1, offset + length - 1)
    const equal = record.indexOf(0x3d)
    if (equal > 0 && record.subarray(0, equal).toString('utf8') === 'path') {
      try { value = new TextDecoder('utf-8', { fatal: true }).decode(record.subarray(equal + 1)) } catch { fail('tgz', 'encoding', 'PAX 路径不是有效 UTF-8') }
    }
    offset += length
  }
  return value
}

function tarChecksum(header) {
  let sum = 0
  for (let index = 0; index < 512; index++) sum += index >= 148 && index < 156 ? 32 : header[index]
  return sum
}

export function readTgz(input, options = {}) {
  const compressed = asBuffer(input, 'tgz')
  const caps = limitsOf(options, TGZ_LIMITS)
  if (compressed.length > caps.maxArchiveBytes) fail('tgz', 'archive-too-large', `压缩包上限 ${caps.maxArchiveBytes}`)
  let buffer = compressed
  if (compressed.length >= 2 && compressed[0] === 0x1f && compressed[1] === 0x8b) {
    try { buffer = gunzipSync(compressed, { maxOutputLength: caps.maxTotalBytes + caps.maxFiles * 1024 + 1024 * 1024 }) } catch { fail('tgz', 'inflate', 'gzip 解压失败或超过总大小上限') }
  }
  const files = []
  const skipped = []
  const seen = new Set()
  let total = 0
  let offset = 0
  let pendingPath = ''
  let entryCount = 0
  const requirePrefix = options.requirePackagePrefix !== false
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512)
    if (header.every((byte) => byte === 0)) break
    entryCount++
    if (entryCount > caps.maxFiles * 2) fail('tgz', 'too-many-entries', `条目数超过 ${caps.maxFiles * 2}`)
    if (tarChecksum(header) !== readTarNumber(header, 148, 8)) fail('tgz', 'checksum', 'tar 校验和失败')
    const type = String.fromCharCode(header[156] || 0)
    const mode = readTarNumber(header, 100, 8)
    const typeBits = mode & 0o170000
    if (typeBits !== 0 && typeBits !== 0o100000 && !(type === '5' && typeBits === 0o040000)) fail('tgz', 'link', 'tar mode 不是普通文件或目录')
    const size = readTarNumber(header, 124, 12)
    if (size > caps.maxFileBytes && !['5', 'x', 'g'].includes(type)) fail('tgz', 'file-too-large', `单文件上限 ${caps.maxFileBytes}`)
    const start = offset + 512
    const end = start + size
    if (end < start || end > buffer.length) fail('tgz', 'truncated', 'tar 数据越界')
    const paddedEnd = start + Math.ceil(size / 512) * 512
    if (paddedEnd > buffer.length) fail('tgz', 'truncated', 'tar 数据未对齐')
    const prefix = readString(header, 345, 155)
    const headerName = readString(header, 0, 100)
    const name = pendingPath || (prefix ? `${prefix}/${headerName}` : headerName)
    pendingPath = ''
    if (type === 'x') {
      pendingPath = paxPath(buffer.subarray(start, end))
      offset = paddedEnd
      continue
    }
    if (type === 'g') {
      offset = paddedEnd
      continue
    }
    const directory = type === '5' || name.endsWith('/')
    const checked = checkPath(name, 'tgz', { directory, allowJunk: true })
    if (checked.skipped) {
      skipped.push(checked.path)
      offset = paddedEnd
      continue
    }
    if (directory) {
      offset = paddedEnd
      continue
    }
    if (type === '1' || type === '2' || type === '3' || type === '4' || type === '6') fail('tgz', 'link', '不接受链接、设备或管道条目', checked.path)
    if (type !== '\0' && type !== '0' && type !== '7') fail('tgz', 'type', `不支持 tar 类型 ${type}`, checked.path)
    const relative = requirePrefix ? (checked.path.startsWith('package/') ? checked.path.slice('package/'.length) : fail('tgz', 'prefix', '条目必须位于 package/ 下', checked.path)) : checked.path
    const finalPath = checkPath(relative, 'tgz', { allowJunk: true })
    if (finalPath.skipped) {
      skipped.push(finalPath.path)
      offset = paddedEnd
      continue
    }
    if (seen.has(finalPath.path.toLocaleLowerCase('en-US'))) fail('tgz', 'duplicate', '路径重复（不区分大小写）', finalPath.path)
    seen.add(finalPath.path)
    total += size
    if (!Number.isSafeInteger(total) || total > caps.maxTotalBytes) fail('tgz', 'total-too-large', `总大小上限 ${caps.maxTotalBytes}`)
    files.push({ path: finalPath.path, data: Buffer.from(buffer.subarray(start, end)) })
    if (files.length > caps.maxFiles) fail('tgz', 'too-many-files', `文件数上限 ${caps.maxFiles}`)
    offset = paddedEnd
  }
  return { format: 'tgz', files, skipped, wrapper: '', totalBytes: total }
}

export const readTar = readTgz
export { ArchiveValidationError as ZipError, ArchiveValidationError as TarError }
export const TAR_LIMITS = TGZ_LIMITS
export const validateZipEntries = (entries, limits = {}) => validateArchiveEntries(entries, limits, 'zip')
export const validateTgzEntries = (entries, limits = {}) => validateArchiveEntries(entries, limits, 'tgz')
