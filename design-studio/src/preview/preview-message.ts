export const PREVIEW_CHANNEL = 'aicode-design-studio' as const
export const PREVIEW_VERSION = 1 as const
export const SANDBOX_ORIGIN = 'null' as const
export const MAX_PAYLOAD_BYTES = 32 * 1024
export const MAX_MESSAGE_BYTES = 40 * 1024
export const MAX_REQUEST_ID_LENGTH = 128
export const MAX_JSON_STRING_LENGTH = 8 * 1024
export const MAX_JSON_DEPTH = 8
export const MAX_JSON_KEYS = 128
export const MAX_JSON_ARRAY_ITEMS = 128

export const PREVIEW_MESSAGE_TYPES = [
  'preview:ready',
  'element:hover',
  'element:select',
  'region:select',
  'text-edit-request',
  'preview:navigate',
  'preview:runtime-error',
  'preview:resource-error',
  'preview:state-change',
] as const

export type PreviewMessageType = (typeof PREVIEW_MESSAGE_TYPES)[number]

export const PREVIEW_MESSAGE_TYPE = Object.freeze({
  ready: 'preview:ready',
  elementHover: 'element:hover',
  elementSelect: 'element:select',
  regionSelect: 'region:select',
  textEditRequest: 'text-edit-request',
  navigate: 'preview:navigate',
  runtimeError: 'preview:runtime-error',
  resourceError: 'preview:resource-error',
  stateChange: 'preview:state-change',
}) as {
  readonly ready: 'preview:ready'
  readonly elementHover: 'element:hover'
  readonly elementSelect: 'element:select'
  readonly regionSelect: 'region:select'
  readonly textEditRequest: 'text-edit-request'
  readonly navigate: 'preview:navigate'
  readonly runtimeError: 'preview:runtime-error'
  readonly resourceError: 'preview:resource-error'
  readonly stateChange: 'preview:state-change'
}

export interface PreviewPoint {
  x: number
  y: number
}

export interface PreviewRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PreviewViewport {
  width: number
  height: number
}

export interface PreviewElementSummary {
  tag: string
  selector: string
  text?: string
  role?: string
  ariaLabel?: string
  id?: string
  classes?: string[]
}

export interface PreviewReadyPayload {
  title?: string
  viewport?: PreviewViewport
  capabilities?: string[]
}

export interface PreviewHoverPayload {
  element: PreviewElementSummary | null
  rect: PreviewRect | null
  point: PreviewPoint
}

export interface PreviewSelectPayload {
  element: PreviewElementSummary
  rect: PreviewRect
  point?: PreviewPoint
}

export interface PreviewRegionPayload {
  rect: PreviewRect
  elements: PreviewElementSummary[]
}

export interface PreviewTextEditPayload {
  element: PreviewElementSummary
  text: string
  range?: { start: number; end: number }
}

export interface PreviewNavigatePayload {
  url: string
}

export interface PreviewRuntimeErrorPayload {
  message: string
  name?: string
  stack?: string
  line?: number
  column?: number
}

export interface PreviewResourceErrorPayload {
  tag: string
  src?: string
  message?: string
}

export interface PreviewStateChangePayload {
  state: string
  detail?: string
}

export type PreviewPayload =
  | PreviewReadyPayload
  | PreviewHoverPayload
  | PreviewSelectPayload
  | PreviewRegionPayload
  | PreviewTextEditPayload
  | PreviewNavigatePayload
  | PreviewRuntimeErrorPayload
  | PreviewResourceErrorPayload
  | PreviewStateChangePayload

export interface PreviewMessage<T extends PreviewPayload = PreviewPayload> {
  channel: typeof PREVIEW_CHANNEL
  version: typeof PREVIEW_VERSION
  type: PreviewMessageType
  requestId?: string
  payload: T
}

export type PreviewJsonPrimitive = string | number | boolean | null
export type PreviewJsonValue = PreviewJsonPrimitive | PreviewJsonValue[] | { [key: string]: PreviewJsonValue }

export type PreviewValidationCode =
  | 'not-object'
  | 'wrong-channel'
  | 'wrong-version'
  | 'unknown-type'
  | 'missing-payload'
  | 'invalid-request-id'
  | 'non-json-payload'
  | 'payload-too-large'
  | 'message-too-large'
  | 'invalid-payload'
  | 'source-mismatch'
  | 'origin-mismatch'
  | 'expected-origin-required'
  | 'invalid-event'

export interface PreviewValidationSuccess {
  ok: true
  message: PreviewMessage
  payloadBytes: number
}

export interface PreviewValidationFailure {
  ok: false
  code: PreviewValidationCode
  payloadBytes?: number
}

export type PreviewValidation = PreviewValidationSuccess | PreviewValidationFailure

export interface PreviewEventValidationOptions {
  expectedOrigin?: string
  maxPayloadBytes?: number
}

export interface PreviewBridgeOptions {
  role: 'parent' | 'iframe'
  targetWindow: { postMessage(message: PreviewMessage, targetOrigin: string): void }
  expectedSource: unknown
  expectedOrigin?: string
  targetOrigin?: string
  maxPayloadBytes?: number
}

export interface PreviewBridge {
  send<T extends PreviewPayload>(type: PreviewMessageType, payload: T, requestId?: string): PreviewMessage<T>
  receive(event: unknown): PreviewMessage | null
}

const TYPE_SET = new Set<string>(PREVIEW_MESSAGE_TYPES)
const NO_PROTO_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isObject(value) || Array.isArray(value)) return false
  try {
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
  } catch {
    return false
  }
}

function ownKeys(value: Record<string, unknown>): string[] {
  try {
    return Object.keys(value)
  } catch {
    return []
  }
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[], required: readonly string[] = []): boolean {
  const keys = ownKeys(value)
  const allowedSet = new Set(allowed)
  if (keys.some((key) => !allowedSet.has(key) || NO_PROTO_KEYS.has(key))) return false
  return required.every((key) => Object.prototype.hasOwnProperty.call(value, key))
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isBoundedString(value: unknown, min: number, max: number): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
}

function isJsonValue(value: unknown, depth = 0, seen = new WeakSet<object>()): value is PreviewJsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return typeof value !== 'string' || value.length <= MAX_JSON_STRING_LENGTH
  }
  if (typeof value === 'number') return Number.isFinite(value)
  if (depth > MAX_JSON_DEPTH || typeof value !== 'object') return false
  if (seen.has(value)) return false
  seen.add(value)
  let valid = true
  if (Array.isArray(value)) {
    if (value.length > MAX_JSON_ARRAY_ITEMS) valid = false
    else for (const item of value) {
      if (!isJsonValue(item, depth + 1, seen)) {
        valid = false
        break
      }
    }
  } else if (isPlainObject(value)) {
    const keys = ownKeys(value)
    if (keys.length > MAX_JSON_KEYS || keys.some((key) => NO_PROTO_KEYS.has(key) || key.length > 128)) valid = false
    else for (const key of keys) {
      if (!isJsonValue(value[key], depth + 1, seen)) {
        valid = false
        break
      }
    }
  } else {
    valid = false
  }
  seen.delete(value)
  return valid
}

export function utf8ByteLength(value: string): number {
  const Encoder = (globalThis as { TextEncoder?: new () => { encode(input: string): { byteLength: number } } }).TextEncoder
  if (Encoder) return new Encoder().encode(value).byteLength
  let bytes = 0
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        index += 1
      } else bytes += 3
    } else bytes += 3
  }
  return bytes
}

function serializedByteLength(value: unknown): number | null {
  try {
    const json = JSON.stringify(value)
    return typeof json === 'string' ? utf8ByteLength(json) : null
  } catch {
    return null
  }
}

function isPoint(value: unknown): value is PreviewPoint {
  if (!isPlainObject(value) || !hasOnlyKeys(value, ['x', 'y'], ['x', 'y'])) return false
  return isFiniteNumber(value.x) && isFiniteNumber(value.y) && Math.abs(value.x) <= 100000 && Math.abs(value.y) <= 100000
}

function isRect(value: unknown): value is PreviewRect {
  if (!isPlainObject(value) || !hasOnlyKeys(value, ['x', 'y', 'width', 'height'], ['x', 'y', 'width', 'height'])) return false
  const x = value.x
  const y = value.y
  const width = value.width
  const height = value.height
  return isFiniteNumber(x) && isFiniteNumber(y) && isFiniteNumber(width) && isFiniteNumber(height)
    && Math.abs(x) <= 100000 && Math.abs(y) <= 100000
    && width >= 0 && height >= 0 && width <= 100000 && height <= 100000
}

function isViewport(value: unknown): value is PreviewViewport {
  if (!isPlainObject(value) || !hasOnlyKeys(value, ['width', 'height'], ['width', 'height'])) return false
  const width = value.width
  const height = value.height
  return typeof width === 'number' && typeof height === 'number'
    && Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
    && width <= 100000 && height <= 100000
}

function isElementSummary(value: unknown): value is PreviewElementSummary {
  if (!isPlainObject(value) || !hasOnlyKeys(value, ['tag', 'selector', 'text', 'role', 'ariaLabel', 'id', 'classes'], ['tag', 'selector'])) return false
  if (!isBoundedString(value.tag, 1, 64) || !/^[a-z][a-z0-9-]*$/i.test(value.tag)) return false
  if (!isBoundedString(value.selector, 1, 1024)) return false
  for (const key of ['text', 'role', 'ariaLabel', 'id'] as const) {
    if (value[key] !== undefined && !isBoundedString(value[key], 0, key === 'text' ? 2048 : 256)) return false
  }
  if (value.classes !== undefined) {
    if (!Array.isArray(value.classes) || value.classes.length > 32 || value.classes.some((item) => !isBoundedString(item, 1, 128))) return false
  }
  return true
}

function isStringArray(value: unknown, maxItems: number, maxLength: number): value is string[] {
  return Array.isArray(value) && value.length <= maxItems && value.every((item) => isBoundedString(item, 1, maxLength))
}

function decodeNavigationUrl(value: string): string | null {
  let decoded = value
  for (let round = 0; round < 5; round += 1) {
    let next: string
    try {
      next = decodeURIComponent(decoded)
    } catch {
      return null
    }
    if (next === decoded) return decoded
    decoded = next
  }
  return null
}

export function isSafeNavigationUrl(value: unknown): value is string {
  if (!isBoundedString(value, 1, 2048) || /[\u0000-\u0020\\]/.test(value)) return false
  const decoded = decodeNavigationUrl(value)
  if (!decoded || /[\u0000-\u0020\\]/.test(decoded)) return false
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(decoded)) return false
  const path = decoded.split(/[?#]/, 1)[0]
  return path.split('/').every((segment) => segment !== '..')
}

function isRange(value: unknown): value is { start: number; end: number } {
  if (!isPlainObject(value) || !hasOnlyKeys(value, ['start', 'end'], ['start', 'end'])) return false
  const start = value.start
  const end = value.end
  return typeof start === 'number' && typeof end === 'number'
    && Number.isInteger(start) && Number.isInteger(end)
    && start >= 0 && end >= start && end <= 100000
}

function isErrorLine(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100000000
}

function validatePayload(type: PreviewMessageType, payload: unknown): payload is PreviewPayload {
  if (!isPlainObject(payload)) return false
  switch (type) {
    case 'preview:ready':
      return hasOnlyKeys(payload, ['title', 'viewport', 'capabilities'])
        && (payload.title === undefined || isBoundedString(payload.title, 0, 256))
        && (payload.viewport === undefined || isViewport(payload.viewport))
        && (payload.capabilities === undefined || isStringArray(payload.capabilities, 32, 64))
    case 'element:hover':
      return hasOnlyKeys(payload, ['element', 'rect', 'point'], ['element', 'rect', 'point'])
        && (payload.element === null || isElementSummary(payload.element))
        && (payload.rect === null || isRect(payload.rect))
        && isPoint(payload.point)
    case 'element:select':
      return hasOnlyKeys(payload, ['element', 'rect', 'point'], ['element', 'rect'])
        && isElementSummary(payload.element)
        && isRect(payload.rect)
        && (payload.point === undefined || isPoint(payload.point))
    case 'region:select':
      return hasOnlyKeys(payload, ['rect', 'elements'], ['rect', 'elements'])
        && isRect(payload.rect)
        && Array.isArray(payload.elements)
        && payload.elements.length <= 128
        && payload.elements.every(isElementSummary)
    case 'text-edit-request':
      return hasOnlyKeys(payload, ['element', 'text', 'range'], ['element', 'text'])
        && isElementSummary(payload.element)
        && isBoundedString(payload.text, 0, 4096)
        && (payload.range === undefined || isRange(payload.range))
    case 'preview:navigate':
      return hasOnlyKeys(payload, ['url'], ['url']) && isSafeNavigationUrl(payload.url)
    case 'preview:runtime-error':
      return hasOnlyKeys(payload, ['message', 'name', 'stack', 'line', 'column'], ['message'])
        && isBoundedString(payload.message, 1, 4096)
        && (payload.name === undefined || isBoundedString(payload.name, 0, 256))
        && (payload.stack === undefined || isBoundedString(payload.stack, 0, 8192))
        && (payload.line === undefined || isErrorLine(payload.line))
        && (payload.column === undefined || isErrorLine(payload.column))
    case 'preview:resource-error':
      return hasOnlyKeys(payload, ['tag', 'src', 'message'], ['tag'])
        && isBoundedString(payload.tag, 1, 64)
        && /^[a-z][a-z0-9-]*$/i.test(payload.tag)
        && (payload.src === undefined || isBoundedString(payload.src, 0, 2048))
        && (payload.message === undefined || isBoundedString(payload.message, 0, 1024))
    case 'preview:state-change':
      return hasOnlyKeys(payload, ['state', 'detail'], ['state'])
        && isBoundedString(payload.state, 1, 128)
        && /^[a-z][a-z0-9._:-]*$/i.test(payload.state)
        && (payload.detail === undefined || isBoundedString(payload.detail, 0, 1024))
    default:
      return false
  }
}

function failure(code: PreviewValidationCode, payloadBytes?: number): PreviewValidationFailure {
  return payloadBytes === undefined ? { ok: false, code } : { ok: false, code, payloadBytes }
}

export function validatePreviewMessage(value: unknown, options: { maxPayloadBytes?: number } = {}): PreviewValidation {
  try {
    if (!isPlainObject(value)) return failure('not-object')
    if (!hasOnlyKeys(value, ['channel', 'version', 'type', 'requestId', 'payload'], ['channel', 'version', 'type', 'payload'])) return failure('not-object')
    if (value.channel !== PREVIEW_CHANNEL) return failure('wrong-channel')
    if (value.version !== PREVIEW_VERSION) return failure('wrong-version')
    if (typeof value.type !== 'string' || !TYPE_SET.has(value.type)) return failure('unknown-type')
    if (!Object.prototype.hasOwnProperty.call(value, 'payload')) return failure('missing-payload')
    if (value.requestId !== undefined && (!isBoundedString(value.requestId, 1, MAX_REQUEST_ID_LENGTH) || /\s/.test(value.requestId))) return failure('invalid-request-id')
    if (!isJsonValue(value.payload)) return failure('non-json-payload')
    const payloadBytes = serializedByteLength(value.payload)
    if (payloadBytes === null) return failure('non-json-payload')
    const maxPayloadBytes = Math.min(MAX_PAYLOAD_BYTES, Math.max(1, Math.floor(options.maxPayloadBytes ?? MAX_PAYLOAD_BYTES)))
    if (payloadBytes > maxPayloadBytes) return failure('payload-too-large', payloadBytes)
    if (!validatePayload(value.type as PreviewMessageType, value.payload)) return failure('invalid-payload', payloadBytes)
    const messageBytes = serializedByteLength(value)
    if (messageBytes === null || messageBytes > MAX_MESSAGE_BYTES) return failure('message-too-large', payloadBytes)
    return { ok: true, message: value as unknown as PreviewMessage, payloadBytes }
  } catch {
    return failure('non-json-payload')
  }
}

export function isPreviewMessage(value: unknown, options?: { maxPayloadBytes?: number }): value is PreviewMessage {
  return validatePreviewMessage(value, options).ok
}

export function createPreviewMessage<T extends PreviewPayload>(type: PreviewMessageType, payload: T, requestId?: string): PreviewMessage<T> {
  if (!TYPE_SET.has(type)) throw new TypeError('Unsupported preview message type')
  const value: Record<string, unknown> = { channel: PREVIEW_CHANNEL, version: PREVIEW_VERSION, type, payload }
  if (requestId !== undefined) value.requestId = requestId
  const result = validatePreviewMessage(value)
  if (!result.ok) throw new TypeError(`Invalid preview message: ${result.code}`)
  return result.message as PreviewMessage<T>
}

export function tryCreatePreviewMessage<T extends PreviewPayload>(type: PreviewMessageType, payload: T, requestId?: string): PreviewMessage<T> | null {
  try {
    return createPreviewMessage(type, payload, requestId)
  } catch {
    return null
  }
}

function validateEventShape(event: unknown): event is { source: unknown; origin: unknown; data: unknown } {
  if (!isObject(event)) return false
  try {
    return 'source' in event && 'origin' in event && 'data' in event
  } catch {
    return false
  }
}

export function validateIframeMessageEvent(event: unknown, iframeWindow: unknown, options: PreviewEventValidationOptions = {}): PreviewValidation {
  if (!validateEventShape(event)) return failure('invalid-event')
  if (event.source !== iframeWindow) return failure('source-mismatch')
  const expectedOrigin = options.expectedOrigin ?? SANDBOX_ORIGIN
  if (expectedOrigin !== SANDBOX_ORIGIN || event.origin !== SANDBOX_ORIGIN) return failure('origin-mismatch')
  return validatePreviewMessage(event.data, options)
}

export function validateParentMessageEvent(event: unknown, parentWindow: unknown, expectedOrigin?: string, options: { maxPayloadBytes?: number } = {}): PreviewValidation {
  if (!validateEventShape(event)) return failure('invalid-event')
  if (event.source !== parentWindow) return failure('source-mismatch')
  if (typeof expectedOrigin !== 'string' || expectedOrigin.length === 0 || expectedOrigin === '*') return failure('expected-origin-required')
  if (event.origin !== expectedOrigin) return failure('origin-mismatch')
  return validatePreviewMessage(event.data, options)
}

export function isTrustedIframeMessageEvent(event: unknown, iframeWindow: unknown, options?: PreviewEventValidationOptions): event is { source: unknown; origin: string; data: PreviewMessage } {
  return validateIframeMessageEvent(event, iframeWindow, options).ok
}

export function isTrustedParentMessageEvent(event: unknown, parentWindow: unknown, expectedOrigin: string, options?: { maxPayloadBytes?: number }): event is { source: unknown; origin: string; data: PreviewMessage } {
  return validateParentMessageEvent(event, parentWindow, expectedOrigin, options).ok
}

export function createPreviewBridge(options: PreviewBridgeOptions): PreviewBridge {
  if (!options || !options.targetWindow || typeof options.targetWindow.postMessage !== 'function') throw new TypeError('A postMessage target is required')
  if (options.role !== 'parent' && options.role !== 'iframe') throw new TypeError('Unknown preview bridge role')
  if (options.role === 'parent' && options.expectedOrigin !== undefined && options.expectedOrigin !== SANDBOX_ORIGIN) {
    throw new TypeError('The parent bridge must validate the sandbox iframe origin')
  }
  if (options.role === 'iframe' && (!options.expectedOrigin || options.expectedOrigin === '*')) {
    throw new TypeError('The iframe bridge requires an exact parent origin')
  }
  const targetOrigin = options.targetOrigin ?? (options.role === 'parent' ? '*' : options.expectedOrigin)
  if (typeof targetOrigin !== 'string' || targetOrigin.length === 0 || (options.role === 'iframe' && targetOrigin === '*')) throw new TypeError('An exact target origin is required')
  if (options.role === 'parent' && targetOrigin !== '*') throw new TypeError('Sandboxed opaque-origin iframes require wildcard delivery to their exact contentWindow')
  return {
    send<T extends PreviewPayload>(type: PreviewMessageType, payload: T, requestId?: string): PreviewMessage<T> {
      const message = createPreviewMessage(type, payload, requestId)
      options.targetWindow.postMessage(message, targetOrigin)
      return message
    },
    receive(event: unknown): PreviewMessage | null {
      const result = options.role === 'parent'
        ? validateIframeMessageEvent(event, options.expectedSource, { expectedOrigin: options.expectedOrigin ?? SANDBOX_ORIGIN, maxPayloadBytes: options.maxPayloadBytes })
        : validateParentMessageEvent(event, options.expectedSource, options.expectedOrigin, { maxPayloadBytes: options.maxPayloadBytes })
      return result.ok ? result.message : null
    },
  }
}

export interface PreviewSelfCheckResult {
  ok: boolean
  checks: Record<string, boolean>
}

export function runPreviewMessageSelfCheck(): PreviewSelfCheckResult {
  const source = {}
  const iframe = {}
  const element: PreviewElementSummary = { tag: 'button', selector: '#save', text: '保存' }
  const payload: PreviewSelectPayload = { element, rect: { x: 1, y: 2, width: 80, height: 32 } }
  const valid = createPreviewMessage('element:select', payload, 'req-1')
  const checks = {
    validMessage: isPreviewMessage(valid),
    wrongChannel: !isPreviewMessage({ ...valid, channel: 'other' }),
    wrongSource: !validateIframeMessageEvent({ source: {}, origin: SANDBOX_ORIGIN, data: valid }, iframe).ok,
    wrongOrigin: !validateIframeMessageEvent({ source, origin: 'https://attacker.invalid', data: valid }, source).ok,
    wrongParentOrigin: !validateParentMessageEvent({ source, origin: 'https://attacker.invalid', data: valid }, source, 'https://studio.invalid').ok,
    correctSourceAndOrigin: validateIframeMessageEvent({ source, origin: SANDBOX_ORIGIN, data: valid }, source).ok,
    unknownType: !isPreviewMessage({ ...valid, type: 'preview:unknown' }),
    unsafeNavigation: !isPreviewMessage({ ...valid, type: PREVIEW_MESSAGE_TYPE.navigate, payload: { url: '../private/index.html' } })
      && !isPreviewMessage({ ...valid, type: PREVIEW_MESSAGE_TYPE.navigate, payload: { url: '%2e%2e/%2e%2e/etc/passwd' } }),
    safeNavigation: isPreviewMessage({ ...valid, type: PREVIEW_MESSAGE_TYPE.navigate, payload: { url: '/preview/home?mode=dark' } })
      && isPreviewMessage({ ...valid, type: PREVIEW_MESSAGE_TYPE.navigate, payload: { url: '#section' } }),
    oversizedPayload: !isPreviewMessage({ ...valid, type: 'preview:state-change', payload: { state: 'too-large', detail: 'x'.repeat(MAX_PAYLOAD_BYTES) } }),
  }
  return { ok: Object.values(checks).every(Boolean), checks }
}

export const selfCheckPreviewMessage = runPreviewMessageSelfCheck
