import { coreError, err, ok, type ParseResult } from './errors'
import { decodeText, utf8ByteLength } from './fs-adapter'

export const MOCK_FILE = 'mock.json'
export const MOCK_MAX_BYTES = 1024 * 1024

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonValue[] | { readonly [key: string]: JsonValue }
export interface MockDocument {
  readonly data: Readonly<Record<string, JsonValue>>
  readonly fingerprint: string
  readonly error?: string
}

export interface ParseMockOptions {
  readonly maxBytes?: number
  readonly fingerprint?: (text: string) => string
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isJsonValue(value: unknown, depth = 0): value is JsonValue {
  if (depth > 100) return false
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return Number.isFinite(value as number) || typeof value !== 'number'
  if (Array.isArray(value)) return value.length <= 100_000 && value.every((item) => isJsonValue(item, depth + 1))
  if (isPlainObject(value)) return Object.keys(value).length <= 100_000 && Object.values(value).every((item) => isJsonValue(item, depth + 1))
  return false
}

function defaultFingerprint(text: string): string {
  let hash = 2166136261
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function failure(text: string, message: string, options: ParseMockOptions): MockDocument {
  return { data: {}, fingerprint: (options.fingerprint ?? defaultFingerprint)(text), error: message }
}

export function parseMock(text: unknown, options: ParseMockOptions = {}): ParseResult<MockDocument> {
  if (typeof text !== 'string') return err(coreError('invalid-input', 'mock.json 必须是字符串'))
  const source = text.replace(/^\uFEFF/, '')
  const maxBytes = options.maxBytes ?? MOCK_MAX_BYTES
  const fingerprint = options.fingerprint ?? defaultFingerprint
  if (utf8ByteLength(source) > maxBytes) return ok(failure(source, `mock.json 太大（超过 ${maxBytes} 字节）`, options))
  try {
    const value: unknown = JSON.parse(source)
    if (!isPlainObject(value) || !isJsonValue(value)) return ok(failure(source, 'mock.json 要是一个对象，现在不是', options))
    return ok({ data: value as Readonly<Record<string, JsonValue>>, fingerprint: fingerprint(source) })
  } catch (error) {
    return ok(failure(source, `mock.json 不是合法的 JSON：${error instanceof Error ? error.message : String(error)}`, options))
  }
}

export function parseMockBytes(bytes: Uint8Array | null | undefined, options: ParseMockOptions = {}): ParseResult<MockDocument | null> {
  if (bytes === null || bytes === undefined) return ok(null)
  const maxBytes = options.maxBytes ?? MOCK_MAX_BYTES
  if (bytes.byteLength > maxBytes) {
    const text = `__too_large__:${bytes.byteLength}`
    return ok(failure(text, `mock.json 太大（超过 ${maxBytes} 字节）`, options))
  }
  return parseMock(decodeText(bytes), options)
}

export function readMockValue(data: unknown, path: readonly (string | number)[] | string): JsonValue | undefined {
  const keys = typeof path === 'string' ? path.split('.').filter(Boolean) : Array.from(path, String)
  let current: unknown = data
  for (const key of keys) {
    if (key === '__proto__' || key === 'prototype' || key === 'constructor' || current === null || current === undefined || (typeof current !== 'object' && typeof current !== 'string')) return undefined
    if (!Object.prototype.hasOwnProperty.call(Object(current), key)) return undefined
    current = (current as Record<string, unknown>)[key]
  }
  return isJsonValue(current) ? current : undefined
}

export function mockError(document: MockDocument | null | undefined): string | null {
  return document?.error ?? null
}
