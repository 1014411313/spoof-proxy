export class PrototypeError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'PrototypeError'
    this.code = code
    this.details = Object.freeze({ ...details })
  }
}

export function ok(value) {
  return { ok: true, value }
}

export function fail(code, message, details = {}) {
  return { ok: false, error: new PrototypeError(code, message, details) }
}

export function asFailure(error, fallbackCode = 'invalid-input') {
  if (error instanceof PrototypeError) return { ok: false, error }
  return fail(fallbackCode, error instanceof Error ? error.message : String(error))
}

export function attempt(operation, fallbackCode = 'invalid-input') {
  try {
    return ok(operation())
  } catch (error) {
    return asFailure(error, fallbackCode)
  }
}
