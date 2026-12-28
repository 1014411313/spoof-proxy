import { DEFAULT_EXPORT_LIMITS, ExportError } from './index.mjs'

export const PDF_EXPORT_LIMITS = Object.freeze({
  maxScreens: DEFAULT_EXPORT_LIMITS.maxScreens,
  maxIdLength: DEFAULT_EXPORT_LIMITS.maxIdLength,
  maxTitleLength: DEFAULT_EXPORT_LIMITS.maxTitleLength,
  maxInputBytes: 1024 * 1024,
  maxOutputBytes: 1024 * 1024,
  minDimension: 64,
  maxDimension: 4096,
})

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/
const JPEG_SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

function fail(code, message, details = {}) {
  throw new ExportError(code, message, details)
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function ownValue(value, key, field) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  if (!descriptor) return undefined
  if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) fail('invalid-input', `${field} 不能是访问器`, { field })
  return descriptor.value
}

function validateDimension(value, field) {
  if (!Number.isSafeInteger(value)) fail('invalid-input', `${field} 必须是整数`, { field, value })
  if (value < PDF_EXPORT_LIMITS.minDimension || value > PDF_EXPORT_LIMITS.maxDimension) {
    fail('invalid-input', `${field} 必须在 ${PDF_EXPORT_LIMITS.minDimension}–${PDF_EXPORT_LIMITS.maxDimension} 之间`, {
      field,
      value,
      min: PDF_EXPORT_LIMITS.minDimension,
      max: PDF_EXPORT_LIMITS.maxDimension,
    })
  }
  return value
}

function validateJpeg(bytes, width, height, field) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) {
    fail('invalid-jpeg', `${field} 必须是以 SOI 开始、以 EOI 结束的 JPEG`, { field })
  }

  let offset = 2
  let frame = null
  let hasScan = false
  while (offset < bytes.length - 2) {
    if (bytes[offset] !== 0xff) fail('invalid-jpeg', `${field} 的 JPEG 标记无效`, { field, offset })
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1
    if (offset >= bytes.length) fail('invalid-jpeg', `${field} 的 JPEG 标记不完整`, { field, offset })
    const marker = bytes[offset]
    offset += 1
    if (marker === 0xda) {
      if (offset + 2 > bytes.length) fail('invalid-jpeg', `${field} 的 JPEG 扫描段不完整`, { field, offset })
      const segmentLength = (bytes[offset] << 8) | bytes[offset + 1]
      if (segmentLength < 2 || offset + segmentLength > bytes.length) {
        fail('invalid-jpeg', `${field} 的 JPEG 扫描段无效`, { field, offset })
      }
      hasScan = true
      break
    }
    if (marker === 0xd9 || marker === 0xd8 || marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      fail('invalid-jpeg', `${field} 在扫描数据前包含不支持的 JPEG 标记`, { field, marker })
    }
    if (offset + 2 > bytes.length) fail('invalid-jpeg', `${field} 的 JPEG 段长度不完整`, { field, offset })
    const segmentLength = (bytes[offset] << 8) | bytes[offset + 1]
    if (segmentLength < 2 || offset + segmentLength > bytes.length) {
      fail('invalid-jpeg', `${field} 的 JPEG 段长度无效`, { field, offset, segmentLength })
    }
    if (JPEG_SOF_MARKERS.has(marker)) {
      if (frame) fail('invalid-jpeg', `${field} 包含多个 JPEG 帧头`, { field })
      if (segmentLength < 8) fail('invalid-jpeg', `${field} 的 JPEG 帧头过短`, { field })
      frame = {
        height: (bytes[offset + 3] << 8) | bytes[offset + 4],
        width: (bytes[offset + 5] << 8) | bytes[offset + 6],
        components: bytes[offset + 7],
      }
    }
    offset += segmentLength
  }

  if (!hasScan || !frame) fail('invalid-jpeg', `${field} 缺少 JPEG 帧头或扫描数据`, { field })
  if (frame.width !== width || frame.height !== height) {
    fail('invalid-jpeg', `${field} 声明的尺寸与 JPEG 像素尺寸不一致`, {
      field,
      width,
      height,
      jpegWidth: frame.width,
      jpegHeight: frame.height,
    })
  }
  if (frame.components !== 3) fail('invalid-jpeg', `${field} 必须是三通道 RGB JPEG`, { field, components: frame.components })
}

function normalizeInput(input) {
  if (!isPlainObject(input)) fail('invalid-input', 'PDF 导出参数必须是普通对象', { field: '$' })
  const screens = ownValue(input, 'screens', 'screens')
  if (!Array.isArray(screens) || screens.length === 0) fail('invalid-input', 'screens 必须是非空数组', { field: 'screens' })
  if (screens.length > PDF_EXPORT_LIMITS.maxScreens) {
    fail('too-large', `screens 超出上限：${screens.length} > ${PDF_EXPORT_LIMITS.maxScreens}`, {
      field: 'screens',
      actual: screens.length,
      limit: PDF_EXPORT_LIMITS.maxScreens,
    })
  }

  const ids = new Set()
  const normalized = []
  let totalInputBytes = 0
  for (let index = 0; index < screens.length; index += 1) {
    const field = `screens[${index}]`
    const screen = ownValue(screens, String(index), field)
    if (!isPlainObject(screen)) fail('invalid-input', `${field} 必须是普通对象`, { field })
    const id = ownValue(screen, 'id', `${field}.id`)
    if (typeof id !== 'string' || !ID_RE.test(id) || id.length > PDF_EXPORT_LIMITS.maxIdLength) {
      fail('invalid-input', `${field}.id 必须是安全屏幕标识符`, { field: `${field}.id` })
    }
    if (ids.has(id)) fail('duplicate-id', `屏幕 ID 重复：${id}`, { field: `${field}.id`, id })
    ids.add(id)

    const title = ownValue(screen, 'title', `${field}.title`)
    if (title !== undefined && (typeof title !== 'string' || title.length > PDF_EXPORT_LIMITS.maxTitleLength || title.includes('\0'))) {
      fail('invalid-input', `${field}.title 必须是不含 NUL 且不超过 ${PDF_EXPORT_LIMITS.maxTitleLength} 个字符的字符串`, {
        field: `${field}.title`,
      })
    }
    const width = validateDimension(ownValue(screen, 'width', `${field}.width`), `${field}.width`)
    const height = validateDimension(ownValue(screen, 'height', `${field}.height`), `${field}.height`)
    const jpeg = ownValue(screen, 'jpeg', `${field}.jpeg`)
    if (!(jpeg instanceof Uint8Array) || jpeg.constructor !== Uint8Array) {
      fail('invalid-input', `${field}.jpeg 必须是 Uint8Array`, { field: `${field}.jpeg` })
    }
    if (jpeg.length === 0) fail('invalid-jpeg', `${field}.jpeg 不能为空`, { field: `${field}.jpeg` })
    totalInputBytes += jpeg.byteLength
    if (totalInputBytes > PDF_EXPORT_LIMITS.maxInputBytes) {
      fail('too-large', `jpegBytes 超出上限：${totalInputBytes} > ${PDF_EXPORT_LIMITS.maxInputBytes}`, {
        field: 'jpegBytes',
        actual: totalInputBytes,
        limit: PDF_EXPORT_LIMITS.maxInputBytes,
      })
    }
    validateJpeg(jpeg, width, height, `${field}.jpeg`)
    normalized.push({ id, title: title || id, width, height, jpeg })
  }
  return normalized
}

function buffer(...parts) {
  let byteLength = 0
  for (const part of parts) byteLength += part.byteLength
  const result = new Uint8Array(byteLength)
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.byteLength
  }
  return result
}

function ascii(value) {
  const bytes = new Uint8Array(value.length)
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code > 0x7f) fail('invalid-pdf-text', 'PDF 结构只能包含 ASCII 字符')
    bytes[index] = code
  }
  return bytes
}

function encodePdfText(value) {
  let hex = 'FEFF'
  for (let index = 0; index < value.length; index += 1) {
    let code = value.charCodeAt(index)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = index + 1 < value.length ? value.charCodeAt(index + 1) : 0
      if (next >= 0xdc00 && next <= 0xdfff) {
        hex += code.toString(16).padStart(4, '0') + next.toString(16).padStart(4, '0')
        index += 1
        continue
      }
      code = 0xfffd
    } else if (code >= 0xdc00 && code <= 0xdfff) code = 0xfffd
    hex += code.toString(16).padStart(4, '0')
  }
  return `<${hex.toUpperCase()}>`
}

function pageDimensions(width, height) {
  return { width: width * 0.75, height: height * 0.75 }
}

function makePdf(screens) {
  const objectCount = 3 + screens.length * 3
  const chunks = [Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])]
  const offsets = [0]
  let byteLength = chunks[0].byteLength

  function appendObject(objectNumber, parts) {
    const prefix = ascii(`${objectNumber} 0 obj\n`)
    const suffix = ascii('\nendobj\n')
    offsets[objectNumber] = byteLength
    chunks.push(prefix, ...parts, suffix)
    for (const part of [prefix, ...parts, suffix]) byteLength += part.byteLength
  }

  const pageObjectNumbers = screens.map((_, index) => 4 + index * 3)
  appendObject(1, [ascii('<< /Type /Catalog /Pages 2 0 R /PageLabels 3 0 R >>')])
  appendObject(2, [ascii(`<< /Type /Pages /Count ${screens.length} /Kids [${pageObjectNumbers.map((number) => `${number} 0 R`).join(' ')}] >>`)])
  appendObject(3, [ascii(`<< /Nums [${screens.map((screen, index) => `${index} << /P ${encodePdfText(screen.title)} >>`).join(' ')}] >>`)])

  for (let index = 0; index < screens.length; index += 1) {
    const screen = screens[index]
    const pageObject = 4 + index * 3
    const imageObject = pageObject + 1
    const contentObject = pageObject + 2
    const dimensions = pageDimensions(screen.width, screen.height)
    const content = ascii(`q\n${dimensions.width} 0 0 ${dimensions.height} 0 0 cm\n/Im0 Do\nQ`)
    const page = ascii(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${dimensions.width} ${dimensions.height}] /Resources << /XObject << /Im0 ${imageObject} 0 R >> >> /Contents ${contentObject} 0 R >>`)
    const imagePrefix = ascii(`<< /Type /XObject /Subtype /Image /Width ${screen.width} /Height ${screen.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /DecodeParms << /ColorTransform 1 >> /Length ${screen.jpeg.byteLength} >>\nstream\n`)
    const imageSuffix = ascii('\nendstream')
    const contentObjectParts = [ascii(`<< /Length ${content.byteLength} >>\nstream\n`), content, ascii('\nendstream')]
    appendObject(pageObject, [page])
    appendObject(imageObject, [imagePrefix, screen.jpeg, imageSuffix])
    appendObject(contentObject, contentObjectParts)
  }

  const xrefOffset = byteLength
  let xref = `xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`
  for (let objectNumber = 1; objectNumber <= objectCount; objectNumber += 1) {
    xref += `${String(offsets[objectNumber]).padStart(10, '0')} 00000 n \n`
  }
  xref += `trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  chunks.push(ascii(xref))
  return buffer(...chunks)
}

export function createPdfExport(input) {
  const screens = normalizeInput(input)
  const content = makePdf(screens)
  if (content.byteLength > PDF_EXPORT_LIMITS.maxOutputBytes) {
    fail('too-large', `pdfOutputBytes 超出上限：${content.byteLength} > ${PDF_EXPORT_LIMITS.maxOutputBytes}`, {
      field: 'pdfOutputBytes',
      actual: content.byteLength,
      limit: PDF_EXPORT_LIMITS.maxOutputBytes,
    })
  }
  return { content, bytes: content.byteLength, mediaType: 'application/pdf' }
}
