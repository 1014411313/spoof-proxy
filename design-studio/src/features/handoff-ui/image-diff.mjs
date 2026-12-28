import {
  comparePixelFrames,
  DEFAULT_MAX_PIXELS,
  MAX_IMAGE_DIMENSION,
  formatPixelDiffResult,
} from '../../pixel-diff/index.mjs'

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024
export const MAX_IMAGE_PIXELS = DEFAULT_MAX_PIXELS
export const MAX_DATA_URL_LENGTH = Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 128
export const PNG_MIME = 'image/png'
export const JPEG_MIME = 'image/jpeg'

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const JPEG_SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u

function isBytes(value) {
  return value instanceof Uint8Array || value instanceof Uint8ClampedArray
}

function toBytes(value) {
  if (isBytes(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  return null
}

function isAllowedDimension(width, height) {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height)
    && width > 0 && height > 0 && width <= MAX_IMAGE_DIMENSION && height <= MAX_IMAGE_DIMENSION
    && Number.isSafeInteger(width * height) && width * height <= MAX_IMAGE_PIXELS
}

function messageForError(error) {
  return error instanceof Error ? error.message : typeof error === 'string' ? error : '未知错误'
}

function checkSignal(signal) {
  if (signal?.aborted) throw new Error('图片处理已取消。')
}

function imageMime(value) {
  const mime = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (mime === 'image/png') return PNG_MIME
  if (mime === 'image/jpeg' || mime === 'image/jpg') return JPEG_MIME
  return ''
}

function sameBytes(left, right, length) {
  for (let index = 0; index < length; index += 1) if (left[index] !== right[index]) return false
  return true
}

function readPngDimensions(bytes) {
  if (bytes.length < 24 || !sameBytes(bytes, PNG_SIGNATURE, PNG_SIGNATURE.length)) throw new Error('图片不是有效 PNG。')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) throw new Error('PNG 缺少有效 IHDR。')
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  if (!isAllowedDimension(width, height)) throw new Error('PNG 尺寸超过本机比较上限。')
  return { width, height, mime: PNG_MIME }
}

function readJpegDimensions(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('图片不是有效 JPEG。')
  let offset = 2
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) throw new Error('JPEG 标记无效。')
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1
    if (offset >= bytes.length) break
    const marker = bytes[offset]
    offset += 1
    if (marker === 0xd9 || marker === 0xda) break
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (offset + 2 > bytes.length) throw new Error('JPEG 段长度无效。')
    const length = (bytes[offset] << 8) | bytes[offset + 1]
    if (length < 2 || offset + length > bytes.length) throw new Error('JPEG 段超出图片大小。')
    if (JPEG_SOF_MARKERS.has(marker)) {
      if (length < 7) throw new Error('JPEG 尺寸段无效。')
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4]
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6]
      if (!isAllowedDimension(width, height)) throw new Error('JPEG 尺寸超过本机比较上限。')
      return { width, height, mime: JPEG_MIME }
    }
    offset += length
  }
  throw new Error('JPEG 缺少有效尺寸信息。')
}

export function readImageHeader(value, expectedMime = '') {
  const bytes = toBytes(value)
  if (!bytes || bytes.length < 4 || bytes.length > MAX_IMAGE_BYTES) throw new Error('图片为空或超过 8 MiB 大小上限。')
  const requested = imageMime(expectedMime)
  const isPng = bytes.length >= PNG_SIGNATURE.length && sameBytes(bytes, PNG_SIGNATURE, PNG_SIGNATURE.length)
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8
  if (requested === PNG_MIME && !isPng) throw new Error('文件内容不是 PNG，已拒绝读取。')
  if (requested === JPEG_MIME && !isJpeg) throw new Error('文件内容不是 JPEG，已拒绝读取。')
  if (isPng) return readPngDimensions(bytes)
  if (isJpeg) return readJpegDimensions(bytes)
  throw new Error('仅支持真实 PNG 或 JPEG 图片。')
}

function decodeBase64(encoded) {
  if (typeof encoded !== 'string' || !encoded || encoded.length % 4 !== 0
    || !/^(?:[A-Za-z\d+/]{4})*(?:[A-Za-z\d+/]{2}==|[A-Za-z\d+/]{3}=)?$/u.test(encoded)) {
    throw new Error('图片 Base64 数据无效。')
  }
  if (typeof globalThis.atob !== 'function') throw new Error('当前设备缺少图片 Base64 解码能力。')
  let binary
  try { binary = globalThis.atob(encoded) } catch (error) { throw new Error(`图片 Base64 数据无效：${messageForError(error)}`) }
  if (binary.length < 1 || binary.length > MAX_IMAGE_BYTES) throw new Error('图片为空或超过 8 MiB 大小上限。')
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export function bytesFromPngDataUrl(value) {
  if (typeof value !== 'string' || value.length > MAX_DATA_URL_LENGTH) throw new Error('安全预览 PNG 超过本机图片大小上限。')
  const match = /^data:(image\/png);base64,(.*)$/iu.exec(value)
  if (!match) throw new Error('安全预览未返回受支持的 PNG 数据。')
  const bytes = decodeBase64(match[2])
  const header = readImageHeader(bytes, PNG_MIME)
  return { bytes, ...header }
}

function blobFor(bytes, mime, view) {
  const BlobConstructor = view?.Blob || globalThis.Blob
  if (typeof BlobConstructor !== 'function') throw new Error('当前设备缺少本机图片读取能力。')
  return new BlobConstructor([bytes], { type: mime })
}

export async function decodeImageBytes(bytes, mime, doc, { signal } = {}) {
  checkSignal(signal)
  const normalizedMime = imageMime(mime)
  if (!normalizedMime) throw new Error('仅支持 PNG 或 JPEG 图片。')
  const header = readImageHeader(bytes, normalizedMime)
  const view = doc?.defaultView || globalThis
  const createBitmap = view?.createImageBitmap || globalThis.createImageBitmap
  const canBitmap = typeof createBitmap === 'function'
  if (!doc || typeof doc.createElement !== 'function') throw new Error('当前设备不支持图片像素读取能力，无法比较。')
  const canvas = doc.createElement('canvas')
  if (!canvas || typeof canvas.getContext !== 'function') throw new Error('当前设备不支持图片像素读取能力，无法比较。')
  canvas.width = header.width
  canvas.height = header.height
  const context = canvas.getContext('2d', { willReadFrequently: true }) || canvas.getContext('2d')
  if (!context || typeof context.drawImage !== 'function' || typeof context.getImageData !== 'function') {
    throw new Error('当前设备不支持图片像素读取能力，无法比较。')
  }
  let bitmap
  let image
  try {
    if (canBitmap) {
      const blob = blobFor(bytes, normalizedMime, view)
      bitmap = await createBitmap.call(view, blob)
      checkSignal(signal)
      if (!bitmap || bitmap.width !== header.width || bitmap.height !== header.height) {
        throw new Error('图片解码尺寸与文件声明不一致，已拒绝比较。')
      }
    } else {
      image = await decodeWithImageElement(bytes, normalizedMime, header.width, header.height, doc, signal)
      checkSignal(signal)
    }
    context.drawImage(bitmap || image, 0, 0, header.width, header.height)
    const imageData = context.getImageData(0, 0, header.width, header.height)
    if (!imageData?.data || imageData.data.length !== header.width * header.height * 4) {
      throw new Error('当前设备无法读取完整图片像素，无法比较。')
    }
    return {
      width: header.width,
      height: header.height,
      channels: 4,
      data: new Uint8ClampedArray(imageData.data),
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('图片处理已取消')) throw error
    throw new Error(`图片解码失败：${messageForError(error)}`, { cause: error })
  } finally {
    bitmap?.close?.()
    image?.removeAttribute?.('src')
    canvas.width = 1
    canvas.height = 1
  }
}

function base64FromBytes(bytes) {
  if (typeof globalThis.btoa !== 'function') throw new Error('当前设备缺少图片显示能力。')
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)))
  }
  return globalThis.btoa(binary)
}

function dataUrlForBytes(bytes, mime) {
  return `data:${mime};base64,${base64FromBytes(bytes)}`
}

async function decodeWithImageElement(bytes, mime, width, height, doc, signal) {
  if (typeof doc?.createElement !== 'function') throw new Error('当前设备不支持图片像素读取能力，无法比较。')
  const image = doc.createElement('img')
  if (!image || typeof image.addEventListener !== 'function') throw new Error('当前设备不支持图片像素读取能力，无法比较。')
  checkSignal(signal)
  await new Promise((resolve, reject) => {
    let settled = false
    const finish = (error = null) => {
      if (settled) return
      settled = true
      signal?.removeEventListener?.('abort', onAbort)
      image.removeEventListener?.('load', onLoad)
      image.removeEventListener?.('error', onError)
      if (error) reject(error)
      else resolve()
    }
    const onAbort = () => finish(new Error('图片处理已取消。'))
    const onLoad = () => {
      const decodedWidth = Number(image.naturalWidth || image.width)
      const decodedHeight = Number(image.naturalHeight || image.height)
      finish(decodedWidth && decodedHeight && decodedWidth === width && decodedHeight === height
        ? null
        : new Error('图片解码尺寸与文件声明不一致，已拒绝比较。'))
    }
    const onError = () => finish(new Error('当前设备无法解码 PNG/JPEG 图片。'))
    signal?.addEventListener?.('abort', onAbort, { once: true })
    image.addEventListener('load', onLoad, { once: true })
    image.addEventListener('error', onError, { once: true })
    try { image.src = dataUrlForBytes(bytes, mime) } catch (error) { finish(new Error(`图片加载失败：${messageForError(error)}`, { cause: error })) }
  })
  return image
}

export function displaySourceForFile(file, bytes, mime, doc) {
  const view = doc?.defaultView || globalThis
  const urlApi = view?.URL || globalThis.URL
  if (typeof urlApi?.createObjectURL === 'function') {
    const source = urlApi.createObjectURL(file)
    return { source, revoke: () => urlApi.revokeObjectURL?.(source) }
  }
  return { source: `data:${mime};base64,${base64FromBytes(bytes)}`, revoke: () => {} }
}

export function compareDecodedFrames(reference, actual, options = {}) {
  return comparePixelFrames(reference, actual, {
    maxPixels: MAX_IMAGE_PIXELS,
    ...options,
  })
}

export function createDifferenceDataUrl(reference, actual, result, doc) {
  if (result?.status !== 'compared' || !doc || typeof doc.createElement !== 'function') return ''
  const width = reference?.width
  const height = reference?.height
  if (!isAllowedDimension(width, height) || actual?.width !== width || actual?.height !== height) return ''
  if (!isBytes(reference?.data) || !isBytes(actual?.data) || reference.data.length !== width * height * 4 || actual.data.length !== width * height * 4) return ''
  const canvas = doc.createElement('canvas')
  if (!canvas || typeof canvas.getContext !== 'function') return ''
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true }) || canvas.getContext('2d')
  if (!context || typeof context.createImageData !== 'function' || typeof context.putImageData !== 'function' || typeof canvas.toDataURL !== 'function') return ''
  const imageData = context.createImageData(width, height)
  const threshold = Number.isInteger(result.pixelThreshold) ? result.pixelThreshold : 0
  for (let index = 0; index < width * height; index += 1) {
    const offset = index * 4
    let maximumDelta = 0
    for (let channel = 0; channel < 4; channel += 1) {
      maximumDelta = Math.max(maximumDelta, Math.abs(reference.data[offset + channel] - actual.data[offset + channel]))
    }
    if (maximumDelta > threshold) {
      imageData.data[offset] = 222
      imageData.data[offset + 1] = 61
      imageData.data[offset + 2] = 82
      imageData.data[offset + 3] = 255
    } else {
      imageData.data[offset] = 239
      imageData.data[offset + 1] = 242
      imageData.data[offset + 2] = 248
      imageData.data[offset + 3] = 255
    }
  }
  try {
    context.putImageData(imageData, 0, 0)
    const source = canvas.toDataURL('image/png')
    if (typeof source !== 'string' || !/^data:image\/png;base64,/iu.test(source) || source.length > MAX_DATA_URL_LENGTH) return ''
    return source
  } catch {
    return ''
  } finally {
    canvas.width = 1
    canvas.height = 1
  }
}

export async function readLocalImage(file, doc, { signal } = {}) {
  checkSignal(signal)
  if (!file || typeof file.arrayBuffer !== 'function') throw new Error('未读取到本机图片，请重新选择。')
  const declaredMime = typeof file.type === 'string' && file.type.trim() ? imageMime(file.type) : ''
  if (file.type && !declaredMime) throw new Error('仅支持用户主动选择的 PNG 或 JPEG 图片。')
  if (CONTROL_CHARACTERS.test(typeof file.name === 'string' ? file.name : '')) throw new Error('图片文件名包含不可用字符。')
  const declaredSize = Number(file.size)
  if (!Number.isSafeInteger(declaredSize) || declaredSize < 1 || declaredSize > MAX_IMAGE_BYTES) throw new Error('本机图片为空或超过 8 MiB 大小上限。')
  let buffer
  try { buffer = await file.arrayBuffer() } catch (error) { throw new Error(`无法读取本机图片：${messageForError(error)}`, { cause: error }) }
  checkSignal(signal)
  const bytes = toBytes(buffer)
  if (!bytes || bytes.length < 1 || bytes.length > MAX_IMAGE_BYTES) throw new Error('本机图片为空或超过 8 MiB 大小上限。')
  const header = readImageHeader(bytes, declaredMime)
  const mime = header.mime
  const frame = await decodeImageBytes(bytes, mime, doc, { signal })
  checkSignal(signal)
  const display = displaySourceForFile(file, bytes, mime, doc)
  return { fileName: typeof file.name === 'string' ? file.name.slice(0, 240) : '本机图片', mime, bytes, ...header, frame, ...display }
}

export function formatImageCompareResult(output) {
  if (!output || output.valid === false) return '图片无法比较：像素输入无效。'
  return formatPixelDiffResult(output)
}
