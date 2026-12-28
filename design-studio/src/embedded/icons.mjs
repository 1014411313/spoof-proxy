import { inflateSync } from 'node:zlib'

const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const ICON_NAME = /^[a-z0-9_]{1,60}$/
const COLOR = /^#[0-9a-f]{6}$/i
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
const MAX_ICONS_PER_SCREEN = 512
const MAX_PAYLOAD_BYTES = 8 * 1024 * 1024
const MAX_TOTAL_PAYLOAD_BYTES = 32 * 1024 * 1024

function decodeBase64(value, maxBytes = MAX_PAYLOAD_BYTES) {
  if (typeof value !== 'string' || !value || value.length > Math.ceil(maxBytes * 4 / 3) + 4 || !BASE64.test(value)) return null
  if (typeof Buffer !== 'undefined') return Buffer.from(value, 'base64')
  try {
    const binary = atob(value)
    return Uint8Array.from(binary, (char) => char.charCodeAt(0))
  } catch {
    return null
  }
}

function uint32(data, offset) {
  return data[offset] * 0x1000000 + (data[offset + 1] << 16) + (data[offset + 2] << 8) + data[offset + 3]
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let value = n
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[n] = value >>> 0
  }
  return table
})()

function crc32(data, start, end) {
  let crc = 0xffffffff
  for (let index = start; index < end; index++) crc = CRC_TABLE[(crc ^ data[index]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function isPng(value, width, height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || width > 1024 || height < 1 || height > 1024) return null
  const data = decodeBase64(value)
  if (!data || data.length < 45 || !PNG_SIGNATURE.every((byte, index) => data[index] === byte)) return null
  let offset = 8
  let seenHeader = false
  let seenPalette = false
  let seenData = false
  let dataEnded = false
  let seenEnd = false
  let bitDepth = 0
  let colorType = -1
  const compressed = []
  while (offset + 12 <= data.length) {
    const length = uint32(data, offset)
    const end = offset + 12 + length
    if (length > MAX_PAYLOAD_BYTES || end > data.length) return null
    const type = String.fromCharCode(data[offset + 4], data[offset + 5], data[offset + 6], data[offset + 7])
    const expectedCrc = uint32(data, offset + 8 + length)
    if (crc32(data, offset + 4, offset + 8 + length) !== expectedCrc) return null
    if (!seenHeader) {
      bitDepth = data[offset + 16]
      colorType = data[offset + 17]
      if (type !== 'IHDR' || length !== 13 || uint32(data, offset + 8) !== width || uint32(data, offset + 12) !== height
        || ![0, 2, 3, 4, 6].includes(colorType) || !({ 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }[colorType].includes(bitDepth))
        || data[offset + 18] !== 0 || data[offset + 19] !== 0 || data[offset + 20] !== 0) return null
      seenHeader = true
    } else if (type === 'PLTE') {
      if (seenData || length < 3 || length > 768 || length % 3 !== 0) return null
      seenPalette = true
    } else if (type === 'IDAT') {
      if (dataEnded || (colorType === 3 && !seenPalette)) return null
      seenData = true
      compressed.push(data.subarray(offset + 8, offset + 8 + length))
    } else if (type === 'IEND') {
      if (length !== 0 || !seenData || end !== data.length) return null
      seenEnd = true
      break
    } else if (seenData) dataEnded = true
    offset = end
  }
  if (!seenHeader || !seenData || !seenEnd) return null
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 })[colorType]
  const rowBytes = Math.ceil(width * channels * bitDepth / 8) + 1
  const expectedBytes = rowBytes * height
  try {
    const raw = inflateSync(Buffer.concat(compressed), { maxOutputLength: expectedBytes })
    return raw.length === expectedBytes ? data : null
  } catch {
    return null
  }
}

function canonicalName(value) {
  return typeof value === 'string' && ICON_NAME.test(value)
}

function parseIcon(value, index, errors) {
  const path = `icons[${index}]`
  if (!plainObject(value)) {
    errors.push({ path, code: 'expected-object' })
    return null
  }
  const name = value.name
  if (!canonicalName(name)) errors.push({ path: `${path}.name`, code: 'invalid-name' })
  const width = value.width ?? value.w
  const height = value.height ?? value.h
  if (!Number.isSafeInteger(width) || width < 1 || width > 1024) errors.push({ path: `${path}.width`, code: 'out-of-range' })
  if (!Number.isSafeInteger(height) || height < 1 || height > 1024) errors.push({ path: `${path}.height`, code: 'out-of-range' })
  const mono = value.mono === true
  if (value.mono !== undefined && typeof value.mono !== 'boolean') errors.push({ path: `${path}.mono`, code: 'invalid-boolean' })
  const color = value.color ?? ''
  if (mono && !COLOR.test(color)) errors.push({ path: `${path}.color`, code: 'invalid-color' })
  if (!mono && color !== '' && !COLOR.test(color)) errors.push({ path: `${path}.color`, code: 'invalid-color' })
  const png = isPng(value.png, width, height)
  if (!png) errors.push({ path: `${path}.png`, code: 'invalid-png-base64' })
  let alpha = null
  if (mono) {
    alpha = decodeBase64(value.alpha ?? value.a, 1024 * 1024)
    if (!alpha) errors.push({ path: `${path}.alpha`, code: 'invalid-base64' })
    else if (Number.isSafeInteger(width) && Number.isSafeInteger(height) && alpha.length !== width * height) {
      errors.push({ path: `${path}.alpha`, code: 'pixel-count-mismatch' })
    }
  } else if (value.alpha !== undefined || value.a !== undefined) {
    errors.push({ path: `${path}.alpha`, code: 'unexpected-alpha-data' })
  }
  const payloadBytes = (png?.length || 0) + (alpha?.length || 0)
  if (payloadBytes > MAX_PAYLOAD_BYTES) errors.push({ path, code: 'payload-too-large' })
  return errors.some((item) => item.path === path || item.path.startsWith(path + '.')) ? null : {
    name,
    width,
    height,
    mono,
    color: mono ? color.toLowerCase() : '',
    png: value.png,
    alpha: mono ? (value.alpha ?? value.a) : null,
    pixelCount: width * height,
    payloadBytes,
  }
}

export function validateEmbeddedIcon(value) {
  const errors = []
  const icon = parseIcon(value, 0, errors)
  return { valid: errors.length === 0, errors, icon }
}

export function createEmbeddedIconExport(input) {
  const errors = []
  if (!plainObject(input)) return { valid: false, errors: [{ path: '$', code: 'expected-object' }], export: null }
  if (!['lvgl', 'qml'].includes(input.target)) errors.push({ path: 'target', code: 'unsupported-target' })
  if (input.target === 'lvgl' && input.major !== undefined && ![8, 9].includes(input.major)) errors.push({ path: 'major', code: 'unsupported-major' })
  if (typeof input.screenId !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(input.screenId)) errors.push({ path: 'screenId', code: 'invalid-screen-id' })
  if (input.state !== undefined && (typeof input.state !== 'string' || !/^[A-Za-z0-9_-]{0,64}$/.test(input.state))) errors.push({ path: 'state', code: 'invalid-state' })
  if (!Array.isArray(input.icons)) errors.push({ path: 'icons', code: 'expected-array' })
  else if (input.icons.length > MAX_ICONS_PER_SCREEN) errors.push({ path: 'icons', code: 'too-many-icons' })
  const icons = Array.isArray(input.icons) ? input.icons.map((icon, index) => parseIcon(icon, index, errors)).filter(Boolean) : []
  if (icons.reduce((total, item) => total + item.payloadBytes, 0) > MAX_TOTAL_PAYLOAD_BYTES) {
    errors.push({ path: 'icons', code: 'payload-too-large' })
  }
  if (Array.isArray(input.missed)) {
    if (input.missed.length > 40 || input.missed.some((item) => typeof item !== 'string' || item.length > 60)) {
      errors.push({ path: 'missed', code: 'invalid-missed-list' })
    }
  } else if (input.missed !== undefined) errors.push({ path: 'missed', code: 'expected-array' })
  const keys = new Set()
  for (let index = 0; index < icons.length; index++) {
    const icon = icons[index]
    const key = `${icon.name}|${icon.width}x${icon.height}|${icon.mono ? icon.color : 'color'}`
    if (keys.has(key)) errors.push({ path: `icons[${index}]`, code: 'duplicate-icon' })
    keys.add(key)
  }
  if (errors.length) return { valid: false, errors, export: null }
  const missed = [...new Set(input.missed || [])]
  return {
    valid: true,
    errors: [],
    export: {
      target: input.target,
      major: input.target === 'lvgl' ? input.major ?? 9 : null,
      screenId: input.screenId,
      state: input.state ?? '',
      status: missed.length ? 'partial' : icons.length ? 'exported' : 'empty',
      count: icons.length,
      missed,
      icons,
    },
  }
}

export function createEmbeddedIconManifest(exports) {
  if (!Array.isArray(exports)) return { valid: false, errors: [{ path: '$', code: 'expected-array' }], manifest: null }
  const errors = []
  const validated = []
  exports.forEach((entry, index) => {
    if (!plainObject(entry) || !['lvgl', 'qml'].includes(entry.target) || !Array.isArray(entry.icons)
      || typeof entry.screenId !== 'string') {
      errors.push({ path: `[${index}]`, code: 'invalid-export-record' })
      return
    }
    const check = createEmbeddedIconExport(entry)
    if (!check.valid) errors.push(...check.errors.map((error) => ({ ...error, path: `[${index}].${error.path}` })))
    else validated.push(check.export)
  })
  if (errors.length) return { valid: false, errors, manifest: null }
  const assets = new Map()
  for (const entry of validated) for (const icon of entry.icons) {
    const key = `${icon.name}|${icon.width}x${icon.height}|${icon.mono ? icon.color : 'color'}`
    const asset = assets.get(key) || {
      name: icon.name,
      width: icon.width,
      height: icon.height,
      mono: icon.mono,
      color: icon.color,
      png: icon.png,
      alpha: icon.alpha,
      payloadBytes: icon.payloadBytes,
      screens: [],
    }
    const screen = { id: entry.screenId, state: entry.state }
    if (!asset.screens.some((item) => item.id === screen.id && item.state === screen.state)) asset.screens.push(screen)
    assets.set(key, asset)
  }
  const screenCount = new Set(validated.map((entry) => entry.screenId)).size
  return {
    valid: true,
    errors: [],
    manifest: {
      version: 1,
      target: validated[0]?.target ?? null,
      major: validated[0]?.major ?? null,
      screenCount,
      status: validated.some((entry) => entry.status === 'partial') ? 'partial'
        : validated.some((entry) => entry.status === 'exported') ? 'exported' : 'empty',
      exports: validated.map(({ icons, ...entry }) => ({ ...entry, iconCount: icons.length })),
      assets: [...assets.values()].sort((a, b) => a.name.localeCompare(b.name) || a.width - b.width || a.height - b.height || a.color.localeCompare(b.color)),
    },
  }
}
