import {
  DEFAULT_EXPORT_LIMITS,
  ExportError,
  validateZipEntries,
  validateZipPath,
} from './index.mjs'

const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50
const CENTRAL_DIRECTORY_HEADER_SIGNATURE = 0x02014b50
const END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50
const LOCAL_FILE_HEADER_SIZE = 30
const CENTRAL_DIRECTORY_HEADER_SIZE = 46
const END_OF_CENTRAL_DIRECTORY_SIZE = 22
const UTF8_FLAG = 0x0800
const STORE_METHOD = 0
const ZIP_VERSION = 20
const DOS_TIME = 0
const DOS_DATE = 0x0021
const UINT16_MAX = 0xffff
const UINT32_MAX = 0xffffffff
const TEXT_ENCODER = typeof TextEncoder === 'function' ? new TextEncoder() : null
const ZIP_LIMIT_KEYS = Object.freeze([
  'maxZipEntries',
  'maxZipEntryBytes',
  'maxZipTotalBytes',
  'maxZipPathDepth',
  'maxPathLength',
  'maxOutputBytes',
])
const ZIP_LIMIT_DEFAULTS = Object.freeze({
  maxZipEntries: DEFAULT_EXPORT_LIMITS.maxZipEntries,
  maxZipEntryBytes: DEFAULT_EXPORT_LIMITS.maxZipEntryBytes,
  maxZipTotalBytes: DEFAULT_EXPORT_LIMITS.maxZipTotalBytes,
  maxZipPathDepth: DEFAULT_EXPORT_LIMITS.maxZipPathDepth,
  maxPathLength: DEFAULT_EXPORT_LIMITS.maxPathLength,
  maxOutputBytes: DEFAULT_EXPORT_LIMITS.maxOutputBytes,
})

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < table.length; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1)
    table[index] = value >>> 0
  }
  return table
})()

function fail(code, message, details = {}) {
  throw new ExportError(code, message, details)
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function utf8Encode(value) {
  if (TEXT_ENCODER) return TEXT_ENCODER.encode(value)
  const bytes = []
  for (let index = 0; index < value.length; index += 1) {
    let codePoint = value.charCodeAt(index)
    if (codePoint >= 0xd800 && codePoint <= 0xdbff) {
      const next = index + 1 < value.length ? value.charCodeAt(index + 1) : 0
      if (next >= 0xdc00 && next <= 0xdfff) {
        codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (next - 0xdc00)
        index += 1
      } else {
        codePoint = 0xfffd
      }
    } else if (codePoint >= 0xdc00 && codePoint <= 0xdfff) {
      codePoint = 0xfffd
    }
    if (codePoint <= 0x7f) bytes.push(codePoint)
    else if (codePoint <= 0x7ff) bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f))
    else if (codePoint <= 0xffff) bytes.push(0xe0 | (codePoint >> 12), 0x80 | ((codePoint >> 6) & 0x3f), 0x80 | (codePoint & 0x3f))
    else bytes.push(0xf0 | (codePoint >> 18), 0x80 | ((codePoint >> 12) & 0x3f), 0x80 | ((codePoint >> 6) & 0x3f), 0x80 | (codePoint & 0x3f))
  }
  return Uint8Array.from(bytes)
}

function dataBytes(value, field) {
  if (typeof value === 'string') return utf8Encode(value)
  if (value instanceof Uint8Array) return value
  fail('invalid-input', `${field} 必须是字符串或 Uint8Array`, { field })
}

function getLimits(options) {
  const source = options.limits === undefined ? options : options.limits
  if (!isPlainObject(source)) fail('invalid-input', 'limits 必须是普通对象', { field: 'limits' })
  const limits = { ...ZIP_LIMIT_DEFAULTS }
  for (const key of ZIP_LIMIT_KEYS) {
    if (source[key] === undefined) continue
    if (!Number.isSafeInteger(source[key]) || source[key] < 0) {
      fail('invalid-input', `limits.${key} 必须是非负安全整数`, { field: `limits.${key}`, value: source[key] })
    }
    limits[key] = source[key]
  }
  return limits
}

function throwValidationError(checked) {
  const first = checked.errors[0] || { code: 'invalid-schema', message: 'ZIP entries 校验失败' }
  throw new ExportError(first.code || 'invalid-schema', first.message || 'ZIP entries 校验失败', {
    errors: checked.errors,
    totalBytes: checked.totalBytes,
  })
}

function crc32(bytes) {
  let value = 0xffffffff
  for (const byte of bytes) value = CRC32_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8)
  return (value ^ 0xffffffff) >>> 0
}

function compareBytes(left, right) {
  const length = Math.min(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index]
  }
  return left.length - right.length
}

function writeUint16(target, offset, value) {
  target[offset] = value & 0xff
  target[offset + 1] = (value >>> 8) & 0xff
}

function writeUint32(target, offset, value) {
  target[offset] = value & 0xff
  target[offset + 1] = (value >>> 8) & 0xff
  target[offset + 2] = (value >>> 16) & 0xff
  target[offset + 3] = (value >>> 24) & 0xff
}

function ensureClassicZipField(value, field) {
  if (value > UINT32_MAX) fail('too-large', `${field} 超出经典 ZIP 上限：${value} > ${UINT32_MAX}`, { field, actual: value, limit: UINT32_MAX })
}

export function encodeZip(entries, options = {}) {
  if (!isPlainObject(options)) fail('invalid-input', 'ZIP 编码选项必须是普通对象', { field: 'options' })
  const limits = getLimits(options)
  const checked = validateZipEntries(entries, options)
  if (!checked.valid) throwValidationError(checked)
  if (entries.length > UINT16_MAX) fail('too-large', `ZIP 条目数超出经典 ZIP 上限：${entries.length} > ${UINT16_MAX}`, { field: 'entries', actual: entries.length, limit: UINT16_MAX })

  const normalized = entries.map((entry, index) => {
    const pathResult = validateZipPath(entry.path, {
      maxLength: limits.maxPathLength,
      maxDepth: limits.maxZipPathDepth,
    })
    if (!pathResult.valid) {
      const first = pathResult.errors[0] || { code: 'invalid-path', message: 'ZIP 路径无效' }
      throw new ExportError(first.code, first.message, first)
    }
    const data = dataBytes(entry.data, `entries[${index}].data`)
    const name = utf8Encode(pathResult.path)
    if (name.length > UINT16_MAX) {
      fail('too-large', `entries[${index}].path 的 UTF-8 字节长度超出上限`, { field: `entries[${index}].path`, actual: name.length, limit: UINT16_MAX })
    }
    ensureClassicZipField(data.length, `entries[${index}].data`)
    return {
      path: pathResult.path,
      name,
      data,
      crc: crc32(data),
    }
  })

  normalized.sort((left, right) => compareBytes(left.name, right.name))

  let localSize = 0
  let centralSize = 0
  for (const entry of normalized) {
    localSize += LOCAL_FILE_HEADER_SIZE + entry.name.length + entry.data.length
    centralSize += CENTRAL_DIRECTORY_HEADER_SIZE + entry.name.length
  }
  const totalSize = localSize + centralSize + END_OF_CENTRAL_DIRECTORY_SIZE
  ensureClassicZipField(totalSize, 'zipOutputBytes')
  if (totalSize > limits.maxOutputBytes) {
    fail('too-large', `zipOutputBytes 超出上限：${totalSize} > ${limits.maxOutputBytes}`, { field: 'zipOutputBytes', actual: totalSize, limit: limits.maxOutputBytes })
  }

  const output = new Uint8Array(totalSize)
  let cursor = 0
  const centralEntries = []
  for (const entry of normalized) {
    const localOffset = cursor
    writeUint32(output, cursor, LOCAL_FILE_HEADER_SIGNATURE)
    writeUint16(output, cursor + 4, ZIP_VERSION)
    writeUint16(output, cursor + 6, UTF8_FLAG)
    writeUint16(output, cursor + 8, STORE_METHOD)
    writeUint16(output, cursor + 10, DOS_TIME)
    writeUint16(output, cursor + 12, DOS_DATE)
    writeUint32(output, cursor + 14, entry.crc)
    writeUint32(output, cursor + 18, entry.data.length)
    writeUint32(output, cursor + 22, entry.data.length)
    writeUint16(output, cursor + 26, entry.name.length)
    writeUint16(output, cursor + 28, 0)
    output.set(entry.name, cursor + LOCAL_FILE_HEADER_SIZE)
    output.set(entry.data, cursor + LOCAL_FILE_HEADER_SIZE + entry.name.length)
    cursor += LOCAL_FILE_HEADER_SIZE + entry.name.length + entry.data.length
    centralEntries.push({ ...entry, localOffset })
  }

  const centralOffset = cursor
  for (const entry of centralEntries) {
    writeUint32(output, cursor, CENTRAL_DIRECTORY_HEADER_SIGNATURE)
    writeUint16(output, cursor + 4, ZIP_VERSION)
    writeUint16(output, cursor + 6, ZIP_VERSION)
    writeUint16(output, cursor + 8, UTF8_FLAG)
    writeUint16(output, cursor + 10, STORE_METHOD)
    writeUint16(output, cursor + 12, DOS_TIME)
    writeUint16(output, cursor + 14, DOS_DATE)
    writeUint32(output, cursor + 16, entry.crc)
    writeUint32(output, cursor + 20, entry.data.length)
    writeUint32(output, cursor + 24, entry.data.length)
    writeUint16(output, cursor + 28, entry.name.length)
    writeUint16(output, cursor + 30, 0)
    writeUint16(output, cursor + 32, 0)
    writeUint16(output, cursor + 34, 0)
    writeUint16(output, cursor + 36, 0)
    writeUint32(output, cursor + 38, 0)
    writeUint32(output, cursor + 42, entry.localOffset)
    output.set(entry.name, cursor + CENTRAL_DIRECTORY_HEADER_SIZE)
    cursor += CENTRAL_DIRECTORY_HEADER_SIZE + entry.name.length
  }

  writeUint32(output, cursor, END_OF_CENTRAL_DIRECTORY_SIGNATURE)
  writeUint16(output, cursor + 4, 0)
  writeUint16(output, cursor + 6, 0)
  writeUint16(output, cursor + 8, normalized.length)
  writeUint16(output, cursor + 10, normalized.length)
  writeUint32(output, cursor + 12, centralSize)
  writeUint32(output, cursor + 16, centralOffset)
  writeUint16(output, cursor + 20, 0)
  return output
}
