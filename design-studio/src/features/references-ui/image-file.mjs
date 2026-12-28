export const MAX_IMAGE_BYTES = 1024 * 1024
export const MAX_IMAGE_EDGE = 4096
export const MAX_IMAGE_PIXELS = 16_000_000
export const MAX_REFERENCES = 8
export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp'

const TYPES = new Set(IMAGE_ACCEPT.split(','))

function stopped(signal) {
  if (signal?.aborted) throw new Error('已取消导入。')
}

function ascii(bytes, offset, text) {
  return [...text].every((character, index) => bytes[offset + index] === character.charCodeAt(0))
}

function imageInfo(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length >= 33 && bytes[0] === 137 && ascii(bytes, 1, 'PNG\r\n\x1a\n')
    && view.getUint32(8) === 13 && ascii(bytes, 12, 'IHDR')) {
    return { type: 'image/png', extension: 'png', width: view.getUint32(16), height: view.getUint32(20) }
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')
    && view.getUint32(4, true) + 8 === bytes.length) {
    for (let offset = 12; offset + 8 <= bytes.length;) {
      const length = view.getUint32(offset + 4, true)
      const start = offset + 8
      if (start + length > bytes.length) break
      if (ascii(bytes, offset, 'VP8X') && length >= 10) {
        if (bytes[start] & 2) throw new Error('暂不支持动态 WebP，请改用静态图片。')
        const read24 = (position) => bytes[position] + (bytes[position + 1] << 8) + (bytes[position + 2] << 16)
        return { type: 'image/webp', extension: 'webp', width: read24(start + 4) + 1, height: read24(start + 7) + 1 }
      }
      if (ascii(bytes, offset, 'VP8L') && length >= 5 && bytes[start] === 47) {
        const packed = view.getUint32(start + 1, true)
        return { type: 'image/webp', extension: 'webp', width: (packed & 0x3fff) + 1, height: ((packed >>> 14) & 0x3fff) + 1 }
      }
      if (ascii(bytes, offset, 'VP8 ') && length >= 10 && ascii(bytes, start + 3, '\x9d\x01\x2a')) {
        return { type: 'image/webp', extension: 'webp', width: view.getUint16(start + 6, true) & 0x3fff, height: view.getUint16(start + 8, true) & 0x3fff }
      }
      offset = start + length + (length % 2)
    }
  }
  if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216) {
    let offset = 2
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 255) break
      while (bytes[offset] === 255) offset += 1
      const marker = bytes[offset++]
      if (marker === 217 || marker === 218) break
      if (marker === 1 || marker >= 208 && marker <= 215) continue
      if (offset + 2 > bytes.length) break
      const length = view.getUint16(offset)
      if (length < 2 || offset + length > bytes.length) break
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker) && length >= 8) {
        return { type: 'image/jpeg', extension: 'jpg', width: view.getUint16(offset + 5), height: view.getUint16(offset + 3) }
      }
      offset += length
    }
  }
  throw new Error('图片内容无效，仅支持 PNG、JPEG、静态 WebP；不支持 SVG 或网址。')
}

export function assertImageDimensions(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new Error('无法读取图片尺寸。')
  if (width > MAX_IMAGE_EDGE || height > MAX_IMAGE_EDGE || width * height > MAX_IMAGE_PIXELS) {
    throw new Error('图片过大：每边最多 4096 像素，总计最多 1600 万像素。')
  }
}

export async function readLocalImage(file, { maxBytes = MAX_IMAGE_BYTES, signal, view = globalThis } = {}) {
  stopped(signal)
  if (!file || typeof file !== 'object' || typeof file.name !== 'string'
    || typeof file.type !== 'string' || !Number.isInteger(file.size) || file.size < 1) {
    throw new Error('无法读取所选图片。')
  }
  if (!TYPES.has(file.type.toLowerCase()) || /\.svgz?$/iu.test(file.name) || /^(?:https?:|data:|blob:|\/\/)/iu.test(file.name)) {
    throw new Error('请选择 PNG、JPEG 或静态 WebP 图片，不支持 SVG 或网址。')
  }
  const requestedLimit = Number(maxBytes)
  const limit = Number.isFinite(requestedLimit) && requestedLimit > 0 ? Math.min(MAX_IMAGE_BYTES, Math.floor(requestedLimit)) : MAX_IMAGE_BYTES
  if (file.size > limit) throw new Error(`图片超过大小上限 ${limit < 1024 ? `${limit} B` : `${Math.round(limit / 1024)} KiB`}。`)
  let buffer
  if (typeof file.arrayBuffer === 'function') buffer = await file.arrayBuffer()
  else {
    const Reader = view?.FileReader
    if (typeof Reader !== 'function') throw new Error('当前设备无法读取所选图片，请换一张图片。')
    buffer = await new Promise((resolve, reject) => {
      const reader = new Reader()
      const abort = () => { try { reader.abort() } catch {}; finish(new Error('已取消导入。')) }
      const finish = (error, value) => {
        signal?.removeEventListener?.('abort', abort)
        reader.onload = reader.onerror = reader.onabort = null
        error ? reject(error) : resolve(value)
      }
      reader.onload = () => finish(null, reader.result)
      reader.onerror = () => finish(new Error('读取图片失败，请重试。'))
      reader.onabort = () => finish(new Error('已取消导入。'))
      signal?.addEventListener?.('abort', abort, { once: true })
      try { reader.readAsArrayBuffer(file) } catch { finish(new Error('读取图片失败，请重试。')) }
    })
  }
  stopped(signal)
  if (Object.prototype.toString.call(buffer) !== '[object ArrayBuffer]' || buffer.byteLength !== file.size || buffer.byteLength > limit) {
    throw new Error('图片内容或文件大小不一致，请重新选择。')
  }
  const bytes = new Uint8Array(buffer)
  const info = imageInfo(bytes)
  if (info.type !== file.type.toLowerCase()) throw new Error('图片类型与内容不一致，请重新选择。')
  assertImageDimensions(info.width, info.height)
  return { ...info, bytes, sizeBytes: bytes.byteLength }
}
