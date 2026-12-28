export type ResourceKind = 'icon' | 'font' | 'photo' | 'material' | 'motion' | 'frame'
export type VerificationStatus = 'verified' | 'unverified' | 'mismatch' | 'rejected'
export type DownloadStatus = 'not-requested' | 'fetching' | 'downloaded' | 'integrity-mismatch' | 'failed' | 'cancelled'

export interface ResourceSource {
  readonly name: string
  readonly url: string
  readonly package: string
  readonly version: string
}

export interface ResourceRecord {
  readonly id: string
  readonly kind: ResourceKind
  readonly title: string
  readonly description: string
  readonly tags: readonly string[]
  readonly sha256: string | null
  readonly size: number | null
  readonly dimensions: Readonly<{ width: number; height: number }> | null
  readonly source: ResourceSource | null
  readonly license: string | null
  readonly file: string
  readonly metadata: Readonly<Record<string, unknown>>
}

export interface VerificationRecord {
  readonly algorithm: 'sha256'
  readonly expectedSha256: string | null
  readonly actualSha256: string
  readonly status: VerificationStatus
  readonly verifiedAt: number
  readonly method: 'catalog-sha256' | 'catalog-sha256+adapter' | 'adapter' | 'observed-only'
}

export interface DownloadState {
  readonly status: DownloadStatus
  readonly updatedAt: number | null
  readonly verification: VerificationRecord | null
  readonly errorCode: string | null
}

export type ResourceBytes = Uint8Array | ArrayBuffer | ArrayBufferView
export type FetchResult = ResourceBytes | { readonly data: ResourceBytes }

export interface ResourceIndexOptions {
  readonly fetchAdapter?: ((resource: ResourceRecord, context: { signal?: AbortSignal; expectedSha256: string | null; maxBytes: number }) => FetchResult | Promise<FetchResult>) | null
  readonly verifyAdapter?: ((resource: ResourceRecord, bytes: Uint8Array, context: { signal?: AbortSignal; expectedSha256: string | null; actualSha256: string; maxBytes: number }) => boolean | Promise<boolean>) | null
  readonly now?: () => number
  readonly maxResourceBytes?: number
}

export interface SearchOptions {
  readonly kind?: ResourceKind | 'all' | null
  readonly query?: string
  readonly source?: string | null
  readonly license?: string | null
  readonly page?: number
  readonly pageSize?: number
}

export interface SearchResult {
  readonly items: readonly ResourceRecord[]
  readonly page: number
  readonly pageSize: number
  readonly total: number
  readonly totalPages: number
}

export class ResourceIndexError extends Error {
  readonly code: string
  constructor(code: string, message: string)
}

export interface ResourceIndex {
  readonly kinds: readonly ResourceKind[]
  readonly size: number
  search(options?: SearchOptions): SearchResult
  get(kind: ResourceKind, id: string): ResourceRecord | null
  getDownloadState(kind: ResourceKind, id: string): DownloadState | null
  listDownloadStates(options?: { kind?: ResourceKind | null }): readonly { readonly resource: ResourceRecord; readonly state: DownloadState }[]
  download(kind: ResourceKind, id: string, options?: { signal?: AbortSignal; allowUnverified?: boolean }): Promise<{ readonly resource: ResourceRecord; readonly bytes: Uint8Array; readonly verification: VerificationRecord }>
}

export const RESOURCE_KINDS: readonly ResourceKind[]
export function createResourceIndex(resources: readonly unknown[], options?: ResourceIndexOptions): ResourceIndex
