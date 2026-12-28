import type { HostCall, JsonRecord } from './health';

type OverlayEvent = JsonRecord;
type OverlayContext = {
  hostCall: HostCall;
  emit: (message: OverlayEvent) => void;
};

type OverlayHandler = (args: unknown, context: OverlayContext) => Promise<JsonRecord>;

const DATA_URL_PREFIX = 'data:image/png;base64,';
const PNG_BASE64_PREFIX = 'iVBORw0KGgo';
const MAX_PNG_URL_LENGTH = 524_288;
const MAX_FRAME_DIMENSION = 4096;
const MAX_FRAME_PIXELS = 4_194_304;
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const CONTROL_CHARACTER_RE = /[\s\u0000-\u001f\u007f-\u009f]/u;
const REQUEST_ID_RE = /^[A-Za-z0-9-]{1,64}$/;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export const overlayHandlerNames = Object.freeze([
  'overlay.message',
  'overlay.closed',
  'ui.studio.overlay'
]);

function invalid(message: string): Error {
  return new Error(`浮层参数无效：${message}`);
}

function asRecord(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : null;
}

function requireRecord(value: unknown, label: string): JsonRecord {
  const result = asRecord(value);
  if (!result) throw invalid(`${label} 必须是对象。`);
  return result;
}

function requireExactKeys(value: JsonRecord, keys: readonly string[], label: string): void {
  const actual = Object.keys(value);
  if (Object.getOwnPropertySymbols(value).length > 0) throw invalid(`${label} 不能包含未知字段。`);
  if (actual.length !== keys.length || keys.some((key) => !Object.prototype.hasOwnProperty.call(value, key))) {
    throw invalid(`${label} 只能包含 ${keys.join('、')}。`);
  }
}

function requireOverlayId(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.trim().length === 0 || CONTROL_CHARACTER_RE.test(value)) {
    throw invalid('overlayId 必须是有效的非空宿主 ID。');
  }
  return value;
}

function requireRequestId(value: unknown): string {
  if (typeof value !== 'string' || !REQUEST_ID_RE.test(value)) {
    throw invalid('requestId 只能包含 1 至 64 个 ASCII 字母、数字或短横线。');
  }
  return value;
}

function requireFrameDimension(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_FRAME_DIMENSION) {
    throw invalid(`${label} 必须是 1 至 ${MAX_FRAME_DIMENSION} 的安全整数。`);
  }
  return value;
}

function decodeBase64(value: string): Uint8Array {
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  const output = new Uint8Array((value.length / 4) * 3 - padding);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let offset = 0;
  for (let index = 0; index < value.length; index += 4) {
    const a = alphabet.indexOf(value[index]);
    const b = alphabet.indexOf(value[index + 1]);
    const c = value[index + 2] === '=' ? 0 : alphabet.indexOf(value[index + 2]);
    const d = value[index + 3] === '=' ? 0 : alphabet.indexOf(value[index + 3]);
    const first = (a << 2) | (b >> 4);
    const second = ((b & 15) << 4) | (c >> 2);
    const third = ((c & 3) << 6) | d;
    if (offset < output.length) output[offset++] = first;
    if (offset < output.length) output[offset++] = second;
    if (offset < output.length) output[offset++] = third;
  }
  return output;
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return bytes[offset] * 0x1000000
    + bytes[offset + 1] * 0x10000
    + bytes[offset + 2] * 0x100
    + bytes[offset + 3];
}

function hasPngSignature(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

function validatePng(value: unknown, width: number, height: number): string {
  if (typeof value !== 'string' || value.length > MAX_PNG_URL_LENGTH || !value.startsWith(DATA_URL_PREFIX)) {
    throw invalid(`png 必须是长度不超过 ${MAX_PNG_URL_LENGTH} 的 PNG data URL。`);
  }
  const encoded = value.slice(DATA_URL_PREFIX.length);
  if (!encoded.startsWith(PNG_BASE64_PREFIX) || !BASE64_RE.test(encoded)) {
    throw invalid('png 必须是以 iVBORw0KGgo 开头的纯 Base64 PNG data URL。');
  }

  const bytes = decodeBase64(encoded);
  if (bytes.length >= 24) {
    if (!hasPngSignature(bytes) || readUint32(bytes, 8) !== 13
      || String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== 'IHDR') {
      throw invalid('png 的 PNG IHDR 头无效。');
    }
    const pngWidth = readUint32(bytes, 16);
    const pngHeight = readUint32(bytes, 20);
    if (pngWidth !== width || pngHeight !== height) {
      throw invalid('png 的 IHDR 尺寸必须与 width、height 一致。');
    }
  }
  return value;
}

function normalizePayload(value: unknown): JsonRecord {
  const payload = requireRecord(value, 'payload');
  if (typeof payload.type !== 'string') throw invalid('payload.type 无效。');

  switch (payload.type) {
    case 'studio.ping':
      requireExactKeys(payload, ['type', 'requestId'], 'studio.ping payload');
      return { type: 'studio.ping', requestId: requireRequestId(payload.requestId) };
    case 'studio.clear':
      requireExactKeys(payload, ['type', 'requestId'], 'studio.clear payload');
      return { type: 'studio.clear', requestId: requireRequestId(payload.requestId) };
    case 'studio.frame': {
      requireExactKeys(payload, ['type', 'requestId', 'width', 'height', 'png'], 'studio.frame payload');
      const requestId = requireRequestId(payload.requestId);
      const width = requireFrameDimension(payload.width, 'width');
      const height = requireFrameDimension(payload.height, 'height');
      if (width * height > MAX_FRAME_PIXELS) throw invalid('width 与 height 的总像素不能超过 4194304。');
      const png = validatePng(payload.png, width, height);
      return { type: 'studio.frame', requestId, width, height, png };
    }
    default:
      throw invalid('payload.type 仅支持 studio.ping、studio.clear 或 studio.frame。');
  }
}

function emitOverlayEvent(context: OverlayContext, overlayId: string, type: string, requestId?: string): void {
  context.emit({
    jsonrpc: '2.0',
    method: 'plugin.event',
    params: {
      name: 'studio.overlay',
      payload: {
        overlayId,
        type,
        ...(requestId === undefined ? {} : { requestId })
      }
    }
  });
}

async function sendOverlayMessage(argsValue: unknown, context: OverlayContext): Promise<JsonRecord> {
  const args = requireRecord(argsValue, 'args');
  requireExactKeys(args, ['overlayId', 'payload'], 'overlay.message args');
  const overlayId = requireOverlayId(args.overlayId);
  const payload = requireRecord(args.payload, 'payload');
  requireExactKeys(payload, ['type', 'requestId'], 'overlay.message payload');
  if (payload.type !== 'studio.ready' && payload.type !== 'studio.shown' && payload.type !== 'studio.failed') {
    throw invalid('overlay.message 仅允许 studio.ready、studio.shown 或 studio.failed。');
  }
  const requestId = requireRequestId(payload.requestId);
  emitOverlayEvent(context, overlayId, payload.type, requestId);
  return { ok: true };
}

async function sendOverlayClosed(argsValue: unknown, context: OverlayContext): Promise<JsonRecord> {
  const args = requireRecord(argsValue, 'args');
  const overlayId = requireOverlayId(args.overlayId);
  emitOverlayEvent(context, overlayId, 'studio.closed');
  return { ok: true };
}

async function postStudioOverlay(argsValue: unknown, context: OverlayContext): Promise<JsonRecord> {
  const args = requireRecord(argsValue, 'args');
  requireExactKeys(args, ['overlayId', 'payload'], 'ui.studio.overlay args');
  const overlayId = requireOverlayId(args.overlayId);
  const payload = normalizePayload(args.payload);
  await context.hostCall('host.overlay.postMessage', { overlayId, payload });
  return { ok: true };
}

export const handlers: Record<string, OverlayHandler> = {
  'ui.studio.overlay': postStudioOverlay,
  'overlay.message': sendOverlayMessage,
  'overlay.closed': sendOverlayClosed
};
