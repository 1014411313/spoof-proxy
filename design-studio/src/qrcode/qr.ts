import { QrError } from './errors'

const BLOCKS_M: ReadonlyArray<readonly [ecCodewords: number, firstCount: number, firstData: number, secondCount: number, secondData: number] | null> = [
  null,
  [10, 1, 16, 0, 0],
  [16, 1, 28, 0, 0],
  [26, 1, 44, 0, 0],
  [18, 2, 32, 0, 0],
  [24, 2, 43, 0, 0],
  [16, 4, 27, 0, 0],
  [18, 4, 31, 0, 0],
  [22, 2, 38, 2, 39],
  [22, 3, 36, 2, 37],
  [26, 4, 43, 1, 44],
]

const ALIGN: ReadonlyArray<readonly number[] | null> = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]]

export const QR_MIN_VERSION = 1
export const QR_MAX_VERSION = 10
export const QR_ERROR_CORRECTION_LEVEL = 'M' as const
export const QR_MAX_BYTE_LENGTH = 213
export type QrMatrix = readonly (readonly boolean[])[]

export interface QrOptions {
  readonly minVersion?: number
  readonly maxVersion?: number
  readonly version?: number
  readonly mask?: number
}

export interface QrResult {
  readonly matrix: boolean[][]
  readonly version: number
  readonly size: number
  readonly mask: number
  readonly byteLength: number
  readonly errorCorrectionLevel: typeof QR_ERROR_CORRECTION_LEVEL
}

const MASKS: ReadonlyArray<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

function getBlockInfo(version: number): NonNullable<typeof BLOCKS_M[number]> {
  const info = BLOCKS_M[version]
  if (!info) throw new QrError('invalid-option', '二维码版本必须是 1–10 的整数。', { version })
  return info
}

function dataCapacity(version: number): number {
  const [, firstCount, firstData, secondCount, secondData] = getBlockInfo(version)
  return firstCount * firstData + secondCount * secondData
}

function gfMultiply(x: number, y: number): number {
  let product = 0
  for (let bit = 7; bit >= 0; bit--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d)
    product ^= ((y >>> bit) & 1) * x
  }
  return product & 0xff
}

function rsDivisor(degree: number): number[] {
  const divisor = new Array<number>(degree).fill(0)
  divisor[degree - 1] = 1
  let root = 1
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      divisor[j] = gfMultiply(divisor[j], root)
      if (j + 1 < degree) divisor[j] ^= divisor[j + 1]
    }
    root = gfMultiply(root, 2)
  }
  return divisor
}

function rsRemainder(data: readonly number[], divisor: readonly number[]): number[] {
  const remainder = new Array<number>(divisor.length).fill(0)
  for (const byte of data) {
    const factor = byte ^ remainder[0]
    for (let i = 0; i + 1 < remainder.length; i++) remainder[i] = remainder[i + 1]
    remainder[remainder.length - 1] = 0
    for (let i = 0; i < divisor.length; i++) remainder[i] ^= gfMultiply(divisor[i], factor)
  }
  return remainder
}

function encodeData(bytes: Uint8Array, version: number): number[] {
  const bits: number[] = []
  const appendBits = (value: number, length: number): void => {
    for (let bit = length - 1; bit >= 0; bit--) bits.push((value >>> bit) & 1)
  }
  const capacityBits = dataCapacity(version) * 8
  appendBits(0b0100, 4)
  appendBits(bytes.length, version < 10 ? 8 : 16)
  for (const byte of bytes) appendBits(byte, 8)
  appendBits(0, Math.min(4, capacityBits - bits.length))
  while (bits.length % 8 !== 0) bits.push(0)

  const data = new Array<number>(bits.length / 8)
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0
    for (let bit = 0; bit < 8; bit++) byte = (byte << 1) | bits[i + bit]
    data[i / 8] = byte
  }
  for (let pad = 0; data.length < capacityBits / 8; pad++) data.push(pad % 2 === 0 ? 0xec : 0x11)
  return data
}

function interleave(data: readonly number[], version: number): number[] {
  const [ecCodewords, firstCount, firstData, secondCount, secondData] = getBlockInfo(version)
  const divisor = rsDivisor(ecCodewords)
  const blocks: { data: number[]; ec: number[] }[] = []
  let offset = 0
  for (let index = 0; index < firstCount + secondCount; index++) {
    const blockLength = index < firstCount ? firstData : secondData
    const block = data.slice(offset, offset + blockLength)
    offset += blockLength
    blocks.push({ data: block, ec: rsRemainder(block, divisor) })
  }

  const out: number[] = []
  for (let index = 0; index < Math.max(firstData, secondData); index++) {
    for (const block of blocks) if (index < block.data.length) out.push(block.data[index])
  }
  for (let index = 0; index < ecCodewords; index++) {
    for (const block of blocks) out.push(block.ec[index])
  }
  return out
}

export function formatBits(mask: number): number {
  if (!Number.isInteger(mask) || mask < 0 || mask >= MASKS.length) {
    throw new QrError('invalid-option', '二维码掩码必须是 0–7 的整数。', { mask })
  }
  const data = mask
  let remainder = data
  for (let bit = 0; bit < 10; bit++) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537)
  return ((data << 10) | remainder) ^ 0x5412
}

function versionBits(version: number): number {
  let remainder = version
  for (let bit = 0; bit < 12; bit++) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25)
  return (version << 12) | remainder
}

function drawFormat(matrix: boolean[][], functions: boolean[][], mask: number): void {
  const size = matrix.length
  const bits = formatBits(mask)
  const set = (x: number, y: number, dark: boolean): void => {
    matrix[y][x] = dark
    functions[y][x] = true
  }
  const bit = (index: number): boolean => ((bits >>> index) & 1) !== 0
  for (let index = 0; index <= 5; index++) set(8, index, bit(index))
  set(8, 7, bit(6))
  set(8, 8, bit(7))
  set(7, 8, bit(8))
  for (let index = 9; index < 15; index++) set(14 - index, 8, bit(index))
  for (let index = 0; index < 8; index++) set(size - 1 - index, 8, bit(index))
  for (let index = 8; index < 15; index++) set(8, size - 15 + index, bit(index))
  set(8, size - 8, true)
}

function createBase(version: number): { matrix: boolean[][]; functions: boolean[][] } {
  const size = version * 4 + 17
  const matrix = Array.from({ length: size }, () => new Array<boolean>(size).fill(false))
  const functions = Array.from({ length: size }, () => new Array<boolean>(size).fill(false))
  const set = (x: number, y: number, dark: boolean): void => {
    matrix[y][x] = dark
    functions[y][x] = true
  }

  for (let index = 0; index < size; index++) {
    set(6, index, index % 2 === 0)
    set(index, 6, index % 2 === 0)
  }

  for (const [centerX, centerY] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = centerX + dx
        const y = centerY + dy
        if (x < 0 || y < 0 || x >= size || y >= size) continue
        const distance = Math.max(Math.abs(dx), Math.abs(dy))
        set(x, y, distance !== 2 && distance !== 4)
      }
    }
  }

  const alignmentPositions = ALIGN[version]
  if (!alignmentPositions) throw new QrError('invalid-option', '二维码版本数据无效。', { version })
  for (let row = 0; row < alignmentPositions.length; row++) {
    for (let column = 0; column < alignmentPositions.length; column++) {
      const last = alignmentPositions.length - 1
      if ((row === 0 && column === 0) || (row === 0 && column === last) || (row === last && column === 0)) continue
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const dark = Math.max(Math.abs(dx), Math.abs(dy)) !== 1
          set(alignmentPositions[column] + dx, alignmentPositions[row] + dy, dark)
        }
      }
    }
  }

  drawFormat(matrix, functions, 0)
  if (version >= 7) {
    const bits = versionBits(version)
    for (let bit = 0; bit < 18; bit++) {
      const dark = ((bits >>> bit) & 1) !== 0
      const x = size - 11 + (bit % 3)
      const y = Math.floor(bit / 3)
      set(x, y, dark)
      set(y, x, dark)
    }
  }
  return { matrix, functions }
}

function placeData(matrix: boolean[][], functions: readonly (readonly boolean[])[], codewords: readonly number[]): void {
  const size = matrix.length
  let bitIndex = 0
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vertical = 0; vertical < size; vertical++) {
      for (let side = 0; side < 2; side++) {
        const x = right - side
        const upward = ((right + 1) & 2) === 0
        const y = upward ? size - 1 - vertical : vertical
        if (functions[y][x] || bitIndex >= codewords.length * 8) continue
        matrix[y][x] = ((codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1) !== 0
        bitIndex++
      }
    }
  }
}

function applyMask(matrix: boolean[][], functions: readonly (readonly boolean[])[], mask: number): void {
  const predicate = MASKS[mask]
  if (!predicate) throw new QrError('invalid-option', '二维码掩码必须是 0–7 的整数。', { mask })
  for (let y = 0; y < matrix.length; y++) {
    for (let x = 0; x < matrix.length; x++) {
      if (!functions[y][x] && predicate(x, y)) matrix[y][x] = !matrix[y][x]
    }
  }
}

function penalty(matrix: readonly (readonly boolean[])[]): number {
  const size = matrix.length
  let score = 0
  const lines: boolean[][] = matrix.map((row) => [...row])
  for (let x = 0; x < size; x++) lines.push(matrix.map((row) => row[x]))
  const finderPattern = [true, false, true, true, true, false, true]

  for (const line of lines) {
    let run = 1
    for (let index = 1; index <= size; index++) {
      if (index < size && line[index] === line[index - 1]) run++
      else {
        if (run >= 5) score += 3 + run - 5
        run = 1
      }
    }

    for (let index = 0; index + finderPattern.length <= size; index++) {
      if (!finderPattern.every((value, offset) => line[index + offset] === value)) continue
      const lightBefore = index >= 4 && [1, 2, 3, 4].every((offset) => !line[index - offset])
      const lightAfter = index + 11 <= size && [7, 8, 9, 10].every((offset) => !line[index + offset])
      if (lightBefore || lightAfter) score += 40
    }
  }

  for (let y = 0; y + 1 < size; y++) {
    for (let x = 0; x + 1 < size; x++) {
      const color = matrix[y][x]
      if (matrix[y][x + 1] === color && matrix[y + 1][x] === color && matrix[y + 1][x + 1] === color) score += 3
    }
  }

  let dark = 0
  for (const row of matrix) for (const cell of row) if (cell) dark++
  score += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10
  return score
}

function encodeMatrix(bytes: Uint8Array, version: number, forcedMask?: number): Omit<QrResult, 'byteLength' | 'errorCorrectionLevel'> {
  const codewords = interleave(encodeData(bytes, version), version)
  let bestMatrix: boolean[][] | null = null
  let bestPenalty = Infinity
  let bestMask = -1

  const startMask = forcedMask === undefined ? 0 : forcedMask
  const endMask = forcedMask === undefined ? MASKS.length : forcedMask + 1
  for (let mask = startMask; mask < endMask; mask++) {
    const { matrix, functions } = createBase(version)
    placeData(matrix, functions, codewords)
    applyMask(matrix, functions, mask)
    drawFormat(matrix, functions, mask)
    const score = forcedMask === undefined ? penalty(matrix) : 0
    if (bestMatrix === null || score < bestPenalty) {
      bestMatrix = matrix
      bestPenalty = score
      bestMask = mask
    }
  }

  if (!bestMatrix || bestMask < 0) throw new QrError('invalid-option', '无法生成二维码矩阵。', { version, mask: forcedMask })
  return { matrix: bestMatrix, version, size: bestMatrix.length, mask: bestMask }
}

function encodeUtf8(text: string): Uint8Array {
  const bytes: number[] = []
  for (let index = 0; index < text.length;) {
    const codePoint = text.codePointAt(index) as number
    index += codePoint > 0xffff ? 2 : 1
    if (codePoint < 0x80) bytes.push(codePoint)
    else if (codePoint < 0x800) bytes.push(0xc0 | (codePoint >>> 6), 0x80 | (codePoint & 0x3f))
    else if (codePoint < 0x10000) bytes.push(0xe0 | (codePoint >>> 12), 0x80 | ((codePoint >>> 6) & 0x3f), 0x80 | (codePoint & 0x3f))
    else bytes.push(0xf0 | (codePoint >>> 18), 0x80 | ((codePoint >>> 12) & 0x3f), 0x80 | ((codePoint >>> 6) & 0x3f), 0x80 | (codePoint & 0x3f))
  }
  return Uint8Array.from(bytes)
}

function validateOptions(options: QrOptions): { minVersion: number; maxVersion: number; forcedVersion?: number; forcedMask?: number } {
  const hasVersion = options.version !== undefined
  const hasRange = options.minVersion !== undefined || options.maxVersion !== undefined
  if (hasVersion && hasRange) throw new QrError('invalid-option', '固定二维码版本不能与版本范围同时设置。')

  const minVersion = hasVersion ? options.version as number : options.minVersion ?? QR_MIN_VERSION
  const maxVersion = hasVersion ? options.version as number : options.maxVersion ?? QR_MAX_VERSION
  if (!Number.isInteger(minVersion) || !Number.isInteger(maxVersion) || minVersion < QR_MIN_VERSION || maxVersion > QR_MAX_VERSION || minVersion > maxVersion) {
    throw new QrError('invalid-option', '二维码版本范围必须是 1–10 的整数，且起始版本不大于结束版本。', { minVersion, maxVersion })
  }
  if (options.mask !== undefined && (!Number.isInteger(options.mask) || options.mask < 0 || options.mask >= MASKS.length)) {
    throw new QrError('invalid-option', '二维码掩码必须是 0–7 的整数。', { mask: options.mask })
  }
  return { minVersion, maxVersion, forcedVersion: hasVersion ? options.version : undefined, forcedMask: options.mask }
}

export function generateQrMatrix(text: string, options: QrOptions = {}): QrResult {
  if (typeof text !== 'string') throw new QrError('invalid-input', '二维码输入必须是字符串。', { receivedType: typeof text })
  if (text.length === 0) throw new QrError('invalid-input', '二维码输入不能为空。')
  if (!text.trim()) throw new QrError('invalid-input', '二维码输入不能只有空白字符。')
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1)
      if (next < 0xdc00 || next > 0xdfff || index + 1 >= text.length) {
        throw new QrError('invalid-character', '二维码输入包含未配对的 UTF-16 代理项。', { index })
      }
      index++
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new QrError('invalid-character', '二维码输入包含未配对的 UTF-16 代理项。', { index })
    }
  }
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new QrError('invalid-option', '二维码选项必须是对象。')
  }

  if (text.length > QR_MAX_BYTE_LENGTH) {
    throw new QrError('too-long', `二维码输入不能超过 ${QR_MAX_BYTE_LENGTH} 个 UTF-16 代码单元。`, {
      codeUnitLength: text.length,
      maxByteLength: QR_MAX_BYTE_LENGTH,
    })
  }
  const bytes = encodeUtf8(text)
  const { minVersion, maxVersion, forcedVersion, forcedMask } = validateOptions(options)
  let version = forcedVersion ?? minVersion
  const hasCapacity = (candidate: number): boolean => 4 + (candidate < 10 ? 8 : 16) + bytes.length * 8 <= dataCapacity(candidate) * 8
  if (forcedVersion === undefined) {
    while (version <= maxVersion && !hasCapacity(version)) version++
  }
  if (version > maxVersion || !hasCapacity(version)) {
    const capacityBytes = dataCapacity(maxVersion) - (maxVersion < 10 ? 2 : 3)
    throw new QrError('too-long', `二维码内容超出所选版本的字节容量：${minVersion}–${maxVersion} 版最多容纳 ${capacityBytes} 个 UTF-8 字节，不能编码 ${bytes.length} 字节。`, {
      byteLength: bytes.length,
      minVersion,
      maxVersion,
      capacityBytes,
    })
  }
  if (bytes.length > QR_MAX_BYTE_LENGTH) {
    throw new QrError('too-long', `二维码内容不能超过 ${QR_MAX_BYTE_LENGTH} 个 UTF-8 字节。`, {
      byteLength: bytes.length,
      maxByteLength: QR_MAX_BYTE_LENGTH,
    })
  }

  const encoded = encodeMatrix(bytes, version, forcedMask)
  return { ...encoded, byteLength: bytes.length, errorCorrectionLevel: QR_ERROR_CORRECTION_LEVEL }
}

export function qrMatrix(text: string, mask?: number): boolean[][] {
  if (mask !== undefined && (!Number.isInteger(mask) || mask < 0 || mask >= MASKS.length)) {
    throw new QrError('invalid-option', '二维码掩码必须是 0–7 的整数。', { mask })
  }
  return generateQrMatrix(text, { ...(mask === undefined ? {} : { mask }) }).matrix
}

export function isQrMatrix(value: unknown): value is boolean[][] {
  if (!Array.isArray(value) || value.length < 21 || value.length > QR_MAX_VERSION * 4 + 17 || (value.length - 17) % 4 !== 0) return false
  for (let y = 0; y < value.length; y++) {
    if (!Object.prototype.hasOwnProperty.call(value, y)) return false
    const row: unknown = value[y]
    if (!Array.isArray(row) || row.length !== value.length) return false
    for (let x = 0; x < row.length; x++) {
      if (!Object.prototype.hasOwnProperty.call(row, x) || typeof row[x] !== 'boolean') return false
    }
  }
  return true
}

export function qrPath(matrix: QrMatrix, quietZone = 4): string {
  if (!isQrMatrix(matrix)) throw new QrError('invalid-matrix', '二维码矩阵必须是 21–57 阶正方形布尔矩阵。')
  if (!Number.isInteger(quietZone) || quietZone < 0 || quietZone > 64) {
    throw new QrError('invalid-option', '二维码留白必须是 0–64 的整数。', { quietZone })
  }
  let path = ''
  for (let y = 0; y < matrix.length; y++) {
    for (let x = 0; x < matrix.length; x++) {
      if (matrix[y][x]) path += `M${x + quietZone} ${y + quietZone}h1v1h-1z`
    }
  }
  return path
}
