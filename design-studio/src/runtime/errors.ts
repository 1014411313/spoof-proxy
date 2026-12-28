export type RuntimeErrorCode = string

export interface RuntimeErrorShape {
  readonly code: RuntimeErrorCode
  readonly message: string
  readonly details?: Readonly<Record<string, unknown>>
}

export class RuntimeError extends Error implements RuntimeErrorShape {
  readonly code: RuntimeErrorCode
  readonly details: Readonly<Record<string, unknown>>

  constructor(code: RuntimeErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'RuntimeError'
    this.code = code || 'RUNTIME_ERROR'
    this.details = Object.freeze({ ...details })
  }

  toJSON(): RuntimeErrorShape {
    return {
      code: this.code,
      message: this.message,
      ...(Object.keys(this.details).length ? { details: this.details } : {}),
    }
  }
}

export function runtimeError(
  code: RuntimeErrorCode,
  message: string,
  details: Record<string, unknown> = {},
): RuntimeError {
  return new RuntimeError(code, message, details)
}

export function asRuntimeError(
  error: unknown,
  fallbackCode = 'HOST_ERROR',
  fallbackMessage = '宿主操作失败',
): RuntimeError {
  if (error instanceof RuntimeError) return error
  if (error && typeof error === 'object') {
    const candidate = error as { code?: unknown; message?: unknown; details?: unknown }
    const code = typeof candidate.code === 'string' && candidate.code.trim()
      ? candidate.code
      : fallbackCode
    const message = typeof candidate.message === 'string' && candidate.message.trim()
      ? candidate.message
      : fallbackMessage
    const details = candidate.details && typeof candidate.details === 'object'
      && !Array.isArray(candidate.details)
      ? candidate.details as Record<string, unknown>
      : {}
    return new RuntimeError(code, message, details)
  }
  if (typeof error === 'string' && error.trim()) return new RuntimeError(fallbackCode, error)
  return new RuntimeError(fallbackCode, fallbackMessage)
}

export function isRuntimeError(error: unknown): error is RuntimeError {
  return error instanceof RuntimeError
}
