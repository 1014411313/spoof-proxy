import type { ResourceIndex, ResourceIndexOptions, ResourceKind, ResourceRecord } from './index.mjs'

export interface VendorMotionEntry {
  readonly id: string
  readonly zh?: string
  readonly en?: string
  readonly cat?: string
  readonly desc?: string
  readonly desc_en?: string
  readonly needs?: string
  readonly play?: string
  readonly sha256?: string | null
  readonly size?: number | null
  readonly file?: string
  readonly tags?: readonly string[]
  readonly license?: string | null
  readonly source?: string | { readonly name?: string; readonly url?: string; readonly license?: string; readonly author?: string } | null
}

export interface VendorFrameEntry {
  readonly id: string
  readonly name?: string
  readonly zh?: string
  readonly desc?: string
  readonly description?: string
  readonly sha256?: string | null
  readonly size?: number | null
  readonly file?: string
  readonly license?: string | null
  readonly source?: string | { readonly name?: string; readonly url?: string; readonly package?: string; readonly version?: string } | null
  readonly metadata?: Readonly<Record<string, unknown>>
  readonly tags?: readonly string[]
}

export interface VendorLoaderOptions {
  readonly root?: string
  readonly includeMotion?: boolean
  readonly motionEntries?: readonly VendorMotionEntry[] | null
  readonly frameEntries?: readonly VendorFrameEntry[] | null
  readonly includeBundledFrames?: boolean
}

export function normalizeVendorIndexes(indexes: {
  readonly icons?: unknown
  readonly fonts?: unknown
  readonly photos?: unknown
  readonly materials?: unknown
  readonly motions?: readonly VendorMotionEntry[]
  readonly frames?: readonly VendorFrameEntry[]
}): ResourceRecord[]
export function loadVendorIndexes(options?: VendorLoaderOptions): ReturnType<typeof normalizeVendorIndexes>
export function createVendorResourceIndex(options?: VendorLoaderOptions & { readonly indexOptions?: ResourceIndexOptions }): ResourceIndex
