export const DEFAULT_MAX_PIXELS: number
export const DEFAULT_MAX_REGIONS: number
export const MAX_IMAGE_DIMENSION: number
export const MAX_REGION_LIMIT: number

export interface PixelFrame {
  readonly width: number
  readonly height: number
  readonly data: Uint8Array | Uint8ClampedArray
  readonly channels?: 1 | 3 | 4
}

export interface PixelDiffOptions {
  readonly pixelThreshold?: number
  readonly maxMismatchRatio?: number
  readonly maxPixels?: number
  readonly maxRegions?: number
  readonly connectivity?: 4 | 8
}

export interface PixelDiffError {
  readonly path: string
  readonly code: string
}

export interface PixelDiffRegion {
  readonly bounds: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
  readonly differingPixels: number
}

export interface PixelDiffComparedResult {
  readonly status: 'compared'
  readonly referenceSize: { readonly width: number; readonly height: number }
  readonly actualSize: { readonly width: number; readonly height: number }
  readonly size: { readonly width: number; readonly height: number }
  readonly channels: 1 | 3 | 4
  readonly totalPixels: number
  readonly differingPixels: number
  readonly unchangedPixels: number
  readonly mismatchRatio: number
  readonly mismatchPercent: number
  readonly maxChannelDelta: number
  readonly meanChannelDelta: number
  readonly pixelThreshold: number
  readonly maxMismatchRatio: number | null
  readonly passed: boolean | null
  readonly connectivity: 4 | 8
  readonly regions: readonly PixelDiffRegion[]
  readonly regionCount: number
  readonly regionsTruncated: boolean
}

export interface PixelDiffIncompatibleResult {
  readonly status: 'incompatible'
  readonly referenceSize: { readonly width: number; readonly height: number }
  readonly actualSize: { readonly width: number; readonly height: number }
  readonly referenceChannels: 1 | 3 | 4
  readonly actualChannels: 1 | 3 | 4
  readonly reasons: readonly ('size-mismatch' | 'channel-mismatch')[]
  readonly totalPixels: null
  readonly differingPixels: null
  readonly unchangedPixels: null
  readonly mismatchRatio: null
  readonly mismatchPercent: null
  readonly regions: readonly []
  readonly regionCount: 0
  readonly regionsTruncated: false
}

export interface PixelDiffTooLargeResult {
  readonly status: 'too-large'
  readonly referenceSize: { readonly width: number; readonly height: number }
  readonly actualSize: { readonly width: number; readonly height: number }
  readonly totalPixels: null
  readonly differingPixels: null
  readonly unchangedPixels: null
  readonly mismatchRatio: null
  readonly mismatchPercent: null
  readonly regions: readonly []
  readonly regionCount: null
  readonly regionsTruncated: false
  readonly maxPixels: number
  readonly requestedPixels: number
}

export type PixelDiffResult = PixelDiffComparedResult | PixelDiffIncompatibleResult | PixelDiffTooLargeResult

export type PixelDiffOutput =
  | { readonly valid: true; readonly errors: readonly []; readonly result: PixelDiffResult }
  | { readonly valid: false; readonly errors: readonly PixelDiffError[]; readonly result: null }

export function comparePixelFrames(
  reference: PixelFrame,
  actual: PixelFrame,
  options?: PixelDiffOptions,
): PixelDiffOutput

export function formatPixelDiffResult(
  output: unknown,
  options?: { readonly maxRegions?: number },
): string
