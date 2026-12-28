import { RuntimeError } from './errors'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const REVERSE = new Uint8Array(256)
REVERSE.fill(255)
for (let index = 0; index < ALPHABET.length; index += 1) REVERSE[ALPHABET.charCodeAt(index)] = index

export type BinaryChunk = Uint8Array | ArrayBuffer | ReadonlyArray<number>
export type BinaryChunks = BinaryChunk | Iterable<BinaryChunk> | AsyncIterable<BinaryChunk>

export function decodeBase64(value: unknown): Uint8Array {
  if (typeof value !== 'string' || value.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new RuntimeError('HOST_INVALID_RESPONSE', '宿主返回了无效的 Base64 数据')
  }
  if (!value.length) return new Uint8Array(0)
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  const output = new Uint8Array((value.length / 4) * 3 - padding)
  let outputIndex = 0
  for (let index = 0; index < value.length; index += 4) {
    const a = REVERSE[value.charCodeAt(index)]
    const b = REVERSE[value.charCodeAt(index + 1)]
    const c = value[index + 2] === '=' ? 0 : REVERSE[value.charCodeAt(index + 2)]
    const d = value[index + 3] === '=' ? 0 : REVERSE[value.charCodeAt(index + 3)]
    const word = (a << 18) | (b << 12) | (c << 6) | d
    if (outputIndex < output.length) output[outputIndex++] = (word >>> 16) & 255
    if (outputIndex < output.length) output[outputIndex++] = (word >>> 8) & 255
    if (outputIndex < output.length) output[outputIndex++] = word & 255
  }
  return output
}

export function encodeBase64(bytes: Uint8Array): string {
  let output = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]
    const hasB = index + 1 < bytes.length
    const hasC = index + 2 < bytes.length
    const b = hasB ? bytes[index + 1] : 0
    const c = hasC ? bytes[index + 2] : 0
    output += ALPHABET[a >>> 2]
    output += ALPHABET[((a & 3) << 4) | (b >>> 4)]
    output += hasB ? ALPHABET[((b & 15) << 2) | (c >>> 6)] : '='
    output += hasC ? ALPHABET[c & 63] : '='
  }
  return output
}

export function toUint8Array(value: BinaryChunk): Uint8Array {
  if (value instanceof Uint8Array) return new Uint8Array(value)
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0))
  if (!Array.isArray(value)) {
    throw new RuntimeError('INVALID_INPUT', '二进制分块必须是 Uint8Array、ArrayBuffer 或字节数组')
  }
  const output = new Uint8Array(value.length)
  for (let index = 0; index < value.length; index += 1) {
    const byte = value[index]
    if (!Number.isInteger(byte) || byte < 0 || byte > 255) {
      throw new RuntimeError('INVALID_INPUT', '二进制分块包含无效字节', { index })
    }
    output[index] = byte
  }
  return output
}

export function splitBytes(bytes: Uint8Array, chunkSize: number): Uint8Array[] {
  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    throw new RuntimeError('INVALID_INPUT', 'chunkSize 必须是正整数', { chunkSize })
  }
  const chunks: Uint8Array[] = []
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(bytes.slice(offset, Math.min(offset + chunkSize, bytes.length)))
  }
  return chunks
}

export async function collectBytes(input: BinaryChunks, maxBytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let total = 0
  const add = (chunk: BinaryChunk): void => {
    const bytes = toUint8Array(chunk)
    total += bytes.byteLength
    if (total > maxBytes) {
      throw new RuntimeError('TOO_LARGE', '二进制内容超过大小限制', { maxBytes })
    }
    chunks.push(bytes)
  }
  if (input instanceof Uint8Array || input instanceof ArrayBuffer || Array.isArray(input)) {
    add(input)
  } else if (input && typeof (input as AsyncIterable<BinaryChunk>)[Symbol.asyncIterator] === 'function') {
    for await (const chunk of input as AsyncIterable<BinaryChunk>) add(chunk)
  } else if (input && typeof (input as Iterable<BinaryChunk>)[Symbol.iterator] === 'function') {
    for (const chunk of input as Iterable<BinaryChunk>) add(chunk)
  } else {
    throw new RuntimeError('INVALID_INPUT', '二进制分块输入无效')
  }
  const output = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.byteLength
  }
  return output
}
