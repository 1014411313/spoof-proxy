export type QrErrorCode =
  | 'invalid-input'
  | 'invalid-character'
  | 'invalid-option'
  | 'too-long'
  | 'invalid-matrix'
  | 'canvas-unavailable'
  | 'png-encoder-required'
  | 'png-encoding-failed'

export class QrError extends Error {
  readonly code: QrErrorCode
  readonly details: Readonly<Record<string, unknown>>

  constructor(code: QrErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'QrError'
    this.code = code
    this.details = Object.freeze({ ...details })
  }
}
