export type CoreErrorCode =
  | 'invalid-input'
  | 'invalid-kind'
  | 'invalid-size'
  | 'invalid-path'
  | 'not-found'
  | 'not-html'
  | 'invalid-schema'
  | 'invalid-json'
  | 'too-large'
  | 'busy'
  | 'corrupt'
  | 'conflict'
  | 'io'

export class CoreError extends Error {
  readonly code: CoreErrorCode
  readonly details: Readonly<Record<string, unknown>>

  constructor(code: CoreErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'CoreError'
    this.code = code
    this.details = Object.freeze({ ...details })
  }
}

export function coreError(code: CoreErrorCode, message: string, details: Record<string, unknown> = {}): CoreError {
  return new CoreError(code, message, details)
}

export type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: CoreError }

export function ok<T>(value: T): ParseResult<T> {
  return { ok: true, value }
}

export function err<T = never>(error: CoreError): ParseResult<T> {
  return { ok: false, error }
}

export function asCoreError(error: unknown, fallback: CoreErrorCode = 'io'): CoreError {
  if (error instanceof CoreError) return error
  return coreError(fallback, error instanceof Error ? error.message : String(error))
}

export function errorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return ''
}

export function isMissingError(error: unknown): boolean {
  return errorCode(error) === 'ENOENT' || errorCode(error) === 'NOT_FOUND'
}

export function isExistsError(error: unknown): boolean {
  return errorCode(error) === 'EEXIST' || errorCode(error) === 'ALREADY_EXISTS'
}
