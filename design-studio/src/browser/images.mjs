import { randomBytes } from 'node:crypto'
import { lstat, mkdtemp, open, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const MAX_IMAGES_PER_SAVE = 3
const MAX_BASE64_PER_SAVE = 1_500_000
const MAX_OWNED_FILES = 12
const MAX_OWNED_BYTES = 4 * 1024 * 1024
const MAX_IMAGE_DIMENSION = 4096
const MAX_IMAGE_PIXELS = 4_194_304
const MAX_SNAPSHOT_LENGTH = 524_288
const PNG_URL_PREFIX = 'data:image/png;base64,'
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index++) {
    let value = index
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[index] = value >>> 0
  }
  return table
})()

function crc32(bytes, start, end) {
  let crc = 0xffffffff
  for (let index = start; index < end; index++) crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function fieldsOf(item) {
  if (!item || typeof item !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(item))
    || Reflect.ownKeys(item).length !== 2) throw new TypeError('图片对象必须且只能包含 id 和 base64。')
  const id = Object.getOwnPropertyDescriptor(item, 'id')?.value
  const base64 = Object.getOwnPropertyDescriptor(item, 'base64')?.value
  if (typeof id !== 'string' || id.length > 128 || !id.trim() || /[\u0000-\u001f\u007f-\u009f]/u.test(id)) {
    throw new TypeError('图片 id 必须是有效的非空字符串。')
  }
  if (typeof base64 !== 'string') throw new TypeError('PNG 必须使用标准 Base64 编码。')
  return { id, base64 }
}

function decodeBase64(value) {
  if (!value.length || value.length % 4 !== 0) throw new TypeError('PNG Base64 编码长度无效。')
  const bytes = Buffer.from(value, 'base64')
  if (bytes.toString('base64') !== value) throw new TypeError('PNG Base64 编码不规范。')
  return bytes
}

function validPng(bytes) {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) throw new TypeError('图片不是包含 PNG 签名的有效 PNG。')
  let offset = 8
  let seenHeader = false
  let seenPalette = false
  let seenData = false
  let dataLength = 0
  let dataEnded = false
  let colorType
  let bitDepth

  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const chunkEnd = offset + 12 + length
    if (chunkEnd > bytes.length) throw new TypeError('PNG 数据块超出文件范围。')
    const type = bytes.toString('latin1', offset + 4, offset + 8)
    if (!/^[A-Za-z]{4}$/u.test(type)) throw new TypeError('PNG 数据块类型无效。')
    const expectedCrc = bytes.readUInt32BE(offset + 8 + length)
    if (crc32(bytes, offset + 4, offset + 8 + length) !== expectedCrc) throw new TypeError('PNG 数据块校验失败。')

    if (!seenHeader) {
      if (type !== 'IHDR' || length !== 13) throw new TypeError('PNG 缺少有效 IHDR。')
      const width = bytes.readUInt32BE(offset + 8)
      const height = bytes.readUInt32BE(offset + 12)
      bitDepth = bytes[offset + 16]
      colorType = bytes[offset + 17]
      const depths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }
      if (width < 1 || height < 1 || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION
        || width * height > MAX_IMAGE_PIXELS || !depths[colorType]?.includes(bitDepth)
        || bytes[offset + 18] !== 0 || bytes[offset + 19] !== 0 || bytes[offset + 20] > 1) {
        throw new TypeError('PNG IHDR 尺寸或编码参数无效。')
      }
      seenHeader = true
    } else if (type === 'IHDR') {
      throw new TypeError('PNG 只能包含一个 IHDR。')
    } else if (type === 'PLTE') {
      if (seenData || seenPalette || length < 3 || length > 768 || length % 3 !== 0 || colorType === 0 || colorType === 4) {
        throw new TypeError('PNG 调色板位置或长度无效。')
      }
      if (colorType === 3 && length / 3 > 2 ** bitDepth) throw new TypeError('PNG 调色板超出颜色深度。')
      seenPalette = true
    } else if (type === 'IDAT') {
      if (dataEnded || (colorType === 3 && !seenPalette)) throw new TypeError('PNG 图像数据块顺序无效。')
      seenData = true
      dataLength += length
    } else if (type === 'IEND') {
      if (length !== 0 || !dataLength || chunkEnd !== bytes.length) throw new TypeError('PNG 结束块缺失、无效或后面有多余数据。')
      return bytes
    } else {
      if (seenData) dataEnded = true
      if ((bytes[offset + 4] & 0x20) === 0) throw new TypeError('PNG 包含不支持的关键数据块。')
    }

    offset = chunkEnd
  }
  throw new TypeError('PNG 缺少图像数据或有效结束块。')
}

export function validateSnapshot(image) {
  if (typeof image !== 'string' || image.length > MAX_SNAPSHOT_LENGTH || !image.startsWith(PNG_URL_PREFIX)) {
    throw new TypeError('缩略图必须是长度不超过 524288 的 PNG 数据地址。')
  }
  validPng(decodeBase64(image.slice(PNG_URL_PREFIX.length)))
  return image
}

function validateBatch(pngs) {
  if (!Array.isArray(pngs) || Object.getPrototypeOf(pngs) !== Array.prototype
    || pngs.length > MAX_IMAGES_PER_SAVE || Reflect.ownKeys(pngs).length !== pngs.length + 1) {
    throw new TypeError('图片列表最多包含 3 张 PNG。')
  }
  const inputs = []
  const ids = new Set()
  let totalBase64 = 0
  for (let index = 0; index < pngs.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(pngs, String(index))
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError('图片列表不能包含空项或访问器。')
    const input = fieldsOf(descriptor.value)
    if (ids.has(input.id)) throw new TypeError('同一批图片 id 不能重复。')
    ids.add(input.id)
    totalBase64 += input.base64.length
    if (totalBase64 > MAX_BASE64_PER_SAVE) throw new RangeError('单批 PNG Base64 总量超过 1500000 个字符。')
    inputs.push(input.base64)
  }
  return inputs.map(value => validPng(decodeBase64(value)))
}

export function createImages() {
  let directory
  let closeRequested = false
  let closing
  let queue = Promise.resolve()
  let ownedBytes = 0
  const ownedFiles = new Map()

  function enqueue(operation) {
    const result = queue.then(operation)
    queue = result.then(() => undefined, () => undefined)
    return result
  }

  async function ownsDirectory() {
    if (!directory) return false
    const current = await lstat(directory.path)
    return current.isDirectory() && current.dev === directory.dev && current.ino === directory.ino
      && (current.mode & 0o777) === 0o700
  }

  async function ensureDirectory() {
    if (directory) {
      if (!await ownsDirectory()) throw new Error('临时图片目录已变更。')
      return directory.path
    }
    const path = await mkdtemp(join(resolve(tmpdir()), 'aicode-design-studio-images-'))
    try {
      const info = await lstat(path)
      if (!info.isDirectory() || (info.mode & 0o777) !== 0o700) throw new Error('临时图片目录权限无效。')
      directory = { path, dev: info.dev, ino: info.ino }
      return path
    } catch (error) {
      await rmdir(path).catch(() => {})
      throw error
    }
  }

  async function removeOwnedPath(path) {
    const owned = ownedFiles.get(path)
    if (!owned) return
    try {
      const current = await lstat(path)
      if (current.isFile() && current.dev === owned.dev && current.ino === owned.ino && current.birthtimeMs === owned.birthtimeMs) {
        await unlink(path)
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    ownedFiles.delete(path)
    ownedBytes -= owned.size
  }

  async function write(bytes, created) {
    const root = await ensureDirectory()
    const path = join(root, `${randomBytes(24).toString('hex')}.png`)
    const handle = await open(path, 'wx', 0o600)
    try {
      const { dev, ino, birthtimeMs } = await handle.stat()
      ownedFiles.set(path, { dev, ino, birthtimeMs, size: bytes.length })
      ownedBytes += bytes.length
      created.push({ id: path })
      await handle.chmod(0o600)
      await handle.writeFile(bytes)
    } finally {
      await handle.close()
    }
  }

  async function removeOwnedFiles() {
    try {
      if (!await ownsDirectory()) return
      let firstError
      for (const path of ownedFiles.keys()) {
        try {
          await removeOwnedPath(path)
        } catch (error) {
          firstError ??= error
        }
      }
      if (firstError) throw firstError
      await rmdir(directory.path)
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error?.code)) throw error
    }
  }

  async function save(pngs) {
    if (closeRequested) throw new Error('图片附件管理器已关闭。')
    return enqueue(async () => {
      const inputs = validateBatch(pngs)
      const bytes = inputs.reduce((sum, image) => sum + image.length, 0)
      if (ownedFiles.size + inputs.length > MAX_OWNED_FILES || ownedBytes + bytes > MAX_OWNED_BYTES) {
        throw new RangeError('本次图片附件已达到文件数量或总量上限。')
      }
      const created = []
      try {
        for (const input of inputs) await write(input, created)
        return created
      } catch (error) {
        for (const { id: path } of created) await removeOwnedPath(path).catch(() => {})
        throw error
      }
    })
  }

  function close() {
    if (closing) return closing
    closeRequested = true
    closing = enqueue(removeOwnedFiles)
    closing.catch(() => { closing = undefined })
    return closing
  }

  return { save, close }
}
