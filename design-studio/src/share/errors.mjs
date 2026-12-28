export class ShareError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'ShareError'
    this.code = code
    this.details = Object.freeze({ ...details })
  }
}

export function shareError(code, message, details = {}) {
  return new ShareError(code, message, details)
}

export function errorMessage(error, fallback = '分享服务失败') {
  const raw = error instanceof Error ? error.message : String(error ?? '')
  const message = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  return message.slice(0, 256) || fallback
}

export function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export function assertPlainObject(value, field) {
  if (!isPlainObject(value)) throw new ShareError('invalid-input', `${field} 必须是对象`, { field })
  return value
}

export function assertFiniteNonNegative(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new ShareError('invalid-input', `${field} 必须是有限的非负数`, { field })
  }
  return value
}

export function assertSafeInteger(value, field, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new ShareError('invalid-input', `${field} 必须是 ${min}–${max} 的安全整数`, { field })
  }
  return value
}
