import { EMBEDDED_FRAMEWORKS } from './project.mjs'

const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const FRAMEWORK_SET = new Set(EMBEDDED_FRAMEWORKS)

export const EMBEDDED_SCREEN_LIMITS = Object.freeze({
  lvgl: Object.freeze({ minWidth: 64, minHeight: 64, maxWidth: 4096, maxHeight: 4096, maxPixels: 4096 * 4096, supportsRotation: true }),
  qml: Object.freeze({ minWidth: 64, minHeight: 64, maxWidth: 8000, maxHeight: 8000, maxPixels: 8000 * 8000, supportsRotation: true }),
})

function invalid(path, code) {
  return { path, code }
}

export function validateEmbeddedScreen(input, { framework, project } = {}) {
  const errors = []
  if (!FRAMEWORK_SET.has(framework)) errors.push(invalid('framework', 'unsupported-framework'))
  if (!plainObject(input)) return { valid: false, errors: [...errors, invalid('$', 'expected-object')], screen: null }
  const limits = EMBEDDED_SCREEN_LIMITS[framework]
  for (const key of ['width', 'height']) {
    const value = input[key]
    if (!Number.isSafeInteger(value) || value < (limits?.[key === 'width' ? 'minWidth' : 'minHeight'] ?? 64)
      || value > (limits?.[key === 'width' ? 'maxWidth' : 'maxHeight'] ?? 0)) {
      errors.push(invalid(key, 'out-of-range'))
    }
  }
  if (Number.isSafeInteger(input.width) && Number.isSafeInteger(input.height) && limits
    && input.width > 0 && input.height > 0 && input.width * input.height > limits.maxPixels) {
    errors.push(invalid('size', 'pixel-count-exceeded'))
  }
  if (input.pixelFormat !== undefined && (typeof input.pixelFormat !== 'string' || !/^[A-Za-z0-9_]{1,40}$/.test(input.pixelFormat))) {
    errors.push(invalid('pixelFormat', 'invalid-pixel-format'))
  }
  if (input.colorDepth !== undefined && (!Number.isSafeInteger(input.colorDepth) || ![1, 8, 16, 24, 32].includes(input.colorDepth))) {
    errors.push(invalid('colorDepth', 'unsupported-color-depth'))
  }
  if (input.rotation !== undefined && ![0, 90, 180, 270].includes(input.rotation)) errors.push(invalid('rotation', 'invalid-rotation'))
  if (input.scaleMode !== undefined && !['fixed', 'fit', 'fill'].includes(input.scaleMode)) errors.push(invalid('scaleMode', 'invalid-scale-mode'))
  if (input.id !== undefined && (typeof input.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(input.id))) errors.push(invalid('id', 'invalid-id'))
  if (input.name !== undefined && (typeof input.name !== 'string' || input.name.trim().length < 1 || input.name.length > 120)) errors.push(invalid('name', 'invalid-name'))
  const detectedDepth = project?.lvgl?.colorDepth ?? project?.details?.lvgl?.colorDepth ?? null
  if (framework === 'lvgl' && Number.isSafeInteger(detectedDepth) && input.colorDepth !== undefined && input.colorDepth !== detectedDepth) {
    errors.push(invalid('colorDepth', 'conflicts-with-project'))
  }
  if (errors.length) return { valid: false, errors, screen: null }
  const width = input.width
  const height = input.height
  const screen = {
    id: input.id ?? null,
    name: input.name?.trim() || null,
    width,
    height,
    pixels: width * height,
    orientation: width === height ? 'square' : width > height ? 'landscape' : 'portrait',
    pixelFormat: input.pixelFormat ?? null,
    colorDepth: input.colorDepth ?? (framework === 'lvgl' && Number.isSafeInteger(detectedDepth) ? detectedDepth : null),
    colorDepthStatus: input.colorDepth !== undefined || (framework === 'lvgl' && Number.isSafeInteger(detectedDepth)) ? 'known' : 'unknown',
    rotation: input.rotation ?? 0,
    scaleMode: input.scaleMode ?? 'fixed',
    framework,
  }
  return { valid: true, errors: [], screen, limits }
}

export function createEmbeddedScreen(input, options) {
  return validateEmbeddedScreen(input, options)
}
