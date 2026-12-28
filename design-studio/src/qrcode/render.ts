import { QrError } from './errors'
import { generateQrMatrix, isQrMatrix, qrPath, type QrMatrix, type QrOptions } from './qr'

export const QR_QUIET_ZONE = 4
export const QR_DEFAULT_FOREGROUND = '#000000'
export const QR_DEFAULT_BACKGROUND = '#ffffff'
export const QR_DEFAULT_SIZE = 256

export interface QrRenderOptions {
  readonly size?: number
  readonly quietZone?: number
  readonly foreground?: string
  readonly background?: string
}

export interface QrPngInput {
  readonly width: number
  readonly height: number
  readonly data: Uint8ClampedArray
}

export interface QrCanvasContext {
  fillStyle: unknown
  fillRect(x: number, y: number, width: number, height: number): void
  save(): void
  restore(): void
}

export interface QrCanvasSurface {
  width: number
  height: number
  getContext(contextId: '2d'): QrCanvasContext | null
}

export type QrPngEncoder = (input: QrPngInput) => Uint8Array | ArrayBuffer | Promise<Uint8Array | ArrayBuffer>

export function qrSvg(matrix: QrMatrix, options: QrRenderOptions = {}): string {
  assertRenderOptionsObject(options)
  if (!isQrMatrix(matrix)) throw new QrError('invalid-matrix', '二维码矩阵必须是 21–57 阶正方形布尔矩阵。')
  const size = options.size ?? QR_DEFAULT_SIZE
  const quietZone = options.quietZone ?? QR_QUIET_ZONE
  const foreground = options.foreground ?? QR_DEFAULT_FOREGROUND
  const background = options.background ?? QR_DEFAULT_BACKGROUND
  const dimension = matrix.length + quietZone * 2
  validateRenderOptions(size, quietZone, foreground, background, dimension)
  const escapedForeground = escapeXmlAttribute(foreground)
  const escapedBackground = escapeXmlAttribute(background)
  const path = qrPath(matrix, quietZone)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${dimension} ${dimension}" shape-rendering="crispEdges"><rect width="${dimension}" height="${dimension}" fill="${escapedBackground}"/><path d="${path}" fill="${escapedForeground}"/></svg>`
}

export function createQrSvg(text: string, qrOptions: QrOptions = {}, renderOptions: QrRenderOptions = {}): string {
  return qrSvg(generateQrMatrix(text, qrOptions).matrix, renderOptions)
}

export function drawQrCanvas(context: QrCanvasContext, matrix: QrMatrix, options: QrRenderOptions = {}): void {
  assertRenderOptionsObject(options)
  if (!isQrMatrix(matrix)) throw new QrError('invalid-matrix', '二维码矩阵必须是 21–57 阶正方形布尔矩阵。')
  const size = options.size ?? QR_DEFAULT_SIZE
  const quietZone = options.quietZone ?? QR_QUIET_ZONE
  const foreground = options.foreground ?? QR_DEFAULT_FOREGROUND
  const background = options.background ?? QR_DEFAULT_BACKGROUND
  const gridSize = matrix.length + quietZone * 2
  validateRenderOptions(size, quietZone, foreground, background, gridSize)
  const cellSize = size / gridSize
  context.save()
  try {
    context.fillStyle = background
    context.fillRect(0, 0, size, size)
    context.fillStyle = foreground
    for (let y = 0; y < matrix.length; y++) {
      for (let x = 0; x < matrix.length; x++) {
        if (matrix[y][x]) {
          const left = Math.round((x + quietZone) * cellSize)
          const top = Math.round((y + quietZone) * cellSize)
          const right = Math.round((x + quietZone + 1) * cellSize)
          const bottom = Math.round((y + quietZone + 1) * cellSize)
          context.fillRect(left, top, right - left, bottom - top)
        }
      }
    }
  } finally {
    context.restore()
  }
}

export function createQrCanvas<TCanvas extends QrCanvasSurface>(text: string, canvas: TCanvas, qrOptions: QrOptions = {}, renderOptions: QrRenderOptions = {}): TCanvas {
  assertRenderOptionsObject(renderOptions)
  if (typeof canvas !== 'object' || canvas === null || typeof canvas.getContext !== 'function') {
    throw new QrError('canvas-unavailable', '需要提供支持 2D 绘制的 Canvas。')
  }
  const size = renderOptions.size ?? QR_DEFAULT_SIZE
  if (!Number.isInteger(size) || size < 29 || size > 4096) {
    throw new QrError('invalid-option', 'Canvas 输出尺寸必须是 29–4096 的整数像素。', { size })
  }
  const matrix = generateQrMatrix(text, qrOptions).matrix
  const quietZone = renderOptions.quietZone ?? QR_QUIET_ZONE
  validateRenderOptions(size, quietZone, renderOptions.foreground ?? QR_DEFAULT_FOREGROUND, renderOptions.background ?? QR_DEFAULT_BACKGROUND, matrix.length + quietZone * 2)
  const context = canvas.getContext('2d')
  if (!context) throw new QrError('canvas-unavailable', '无法取得 Canvas 2D 绘图上下文。')
  canvas.width = size
  canvas.height = size
  drawQrCanvas(context, matrix, { ...renderOptions, size })
  return canvas
}

export async function qrPng(matrix: QrMatrix, encodePng: QrPngEncoder, options: QrRenderOptions = {}): Promise<Uint8Array | ArrayBuffer> {
  assertRenderOptionsObject(options)
  if (!isQrMatrix(matrix)) throw new QrError('invalid-matrix', '二维码矩阵必须是 21–57 阶正方形布尔矩阵。')
  if (typeof encodePng !== 'function') throw new QrError('png-encoder-required', 'PNG 输出需要注入一个 RGBA PNG 编码器。')
  const size = options.size ?? QR_DEFAULT_SIZE
  const quietZone = options.quietZone ?? QR_QUIET_ZONE
  const foreground = options.foreground ?? QR_DEFAULT_FOREGROUND
  const background = options.background ?? QR_DEFAULT_BACKGROUND
  const gridSize = matrix.length + quietZone * 2
  validateRenderOptions(size, quietZone, foreground, background, gridSize)
  const cellSize = size / gridSize
  const data = new Uint8ClampedArray(size * size * 4)
  const foregroundRgba = parseColor(foreground)
  const backgroundRgba = parseColor(background)
  for (let y = 0; y < size; y++) {
    const gridY = (y + 0.5) / cellSize - quietZone
    const moduleY = Math.floor(gridY)
    const centerIsDarkY = moduleY >= 0 && moduleY < matrix.length && gridY >= moduleY && gridY < moduleY + 1
    for (let x = 0; x < size; x++) {
      const gridX = (x + 0.5) / cellSize - quietZone
      const moduleX = Math.floor(gridX)
      const index = (y * size + x) * 4
      const dark = centerIsDarkY && moduleX >= 0 && moduleX < matrix.length && gridX >= moduleX && gridX < moduleX + 1 && matrix[moduleY][moduleX]
      const color = dark ? foregroundRgba : backgroundRgba
      data[index] = color[0]
      data[index + 1] = color[1]
      data[index + 2] = color[2]
      data[index + 3] = color[3]
    }
  }
  try {
    const encoded = await encodePng({ width: size, height: size, data })
    if (encoded instanceof Uint8Array || encoded instanceof ArrayBuffer) return encoded
    throw new QrError('png-encoding-failed', 'PNG 编码器必须返回 Uint8Array 或 ArrayBuffer。')
  } catch (error) {
    if (error instanceof QrError) throw error
    throw new QrError('png-encoding-failed', 'PNG 编码器未能生成图像。', { cause: error instanceof Error ? error.message : String(error) })
  }
}

export async function createQrPng(text: string, encodePng: QrPngEncoder, qrOptions: QrOptions = {}, renderOptions: QrRenderOptions = {}): Promise<Uint8Array | ArrayBuffer> {
  const matrix = generateQrMatrix(text, qrOptions).matrix
  return qrPng(matrix, encodePng, renderOptions)
}

function assertRenderOptionsObject(value: unknown): asserts value is QrRenderOptions {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new QrError('invalid-option', '二维码渲染选项必须是对象。')
  }
}

function validateRenderOptions(size: number, quietZone: number, foreground: string, background: string, minimumSize = 29): void {
  if (!Number.isInteger(size) || size < minimumSize || size > 4096) {
    throw new QrError('invalid-option', `二维码输出尺寸必须是 ${minimumSize}–4096 的整数像素，并保证每个模块至少约 1 像素。`, { size, minimumSize })
  }
  if (!Number.isInteger(quietZone) || quietZone < QR_QUIET_ZONE || quietZone > 64) {
    throw new QrError('invalid-option', '二维码留白必须是 4–64 的整数模块。', { quietZone })
  }
  if (!isHexColor(foreground) || !isHexColor(background)) {
    throw new QrError('invalid-option', '二维码前景和背景仅支持 #rgb、#rgba、#rrggbb 或 #rrggbbaa 颜色。')
  }
  const foregroundRgba = parseColor(foreground)
  const backgroundRgba = parseColor(background)
  if (foregroundRgba.every((channel, index) => channel === backgroundRgba[index])) {
    throw new QrError('invalid-option', '二维码前景色与背景色必须不同。')
  }
}

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value)
}

function parseColor(value: string): readonly [number, number, number, number] {
  let hex = value.slice(1)
  if (hex.length === 3 || hex.length === 4) hex = [...hex].map((channel) => channel + channel).join('')
  if (hex.length === 6) hex += 'ff'
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), parseInt(hex.slice(6, 8), 16)]
}

function escapeXmlAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&apos;')
}
