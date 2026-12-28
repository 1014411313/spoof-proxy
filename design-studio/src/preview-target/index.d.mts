export const PREVIEW_TARGET_ERROR_CODES: readonly string[]

export interface PreviewFsStat {
  readonly kind?: 'file' | 'directory' | 'symlink' | 'other'
  readonly type?: 'file' | 'directory' | 'symlink' | 'other'
  readonly size?: number
  readonly mtimeMs?: number
  readonly birthtimeMs?: number
  readonly birthTimeMs?: number
  isFile?(): boolean
  isDirectory?(): boolean
}

export interface PreviewDirectoryEntry {
  readonly name: string
  readonly kind?: 'file' | 'directory' | 'symlink' | 'other'
  readonly type?: 'file' | 'directory' | 'symlink' | 'other'
  readonly birthtimeMs?: number
  readonly birthTimeMs?: number
  readonly mtimeMs?: number
}

export interface PreviewTargetFsAdapter {
  stat(path: string): PreviewFsStat | null | Promise<PreviewFsStat | null>
  realpath(path: string): string | null | Promise<string | null>
  readdir?(path: string): readonly (string | PreviewDirectoryEntry)[] | Promise<readonly (string | PreviewDirectoryEntry)[]>
  readDirectory?(path: string): readonly (string | PreviewDirectoryEntry)[] | Promise<readonly (string | PreviewDirectoryEntry)[]>
  readFile?(path: string): string | Uint8Array | null | Promise<string | Uint8Array | null>
}

export interface ResolvedPreviewFileTarget {
  readonly kind: 'file'
  readonly root: string
  readonly file: string
  readonly scope: 'file' | 'directory'
  readonly directory: boolean
  readonly screens: readonly string[]
}

export interface ResolvedPreviewServerTarget {
  readonly kind: 'proxy'
  readonly protocol: 'http:' | 'https:'
  readonly host: string
  readonly port: number
  readonly path: string
  readonly pathname: string
  readonly origin: string
  readonly url: string
  readonly hash?: string
}

export type ResolvedPreviewTarget = ResolvedPreviewFileTarget | ResolvedPreviewServerTarget

export interface ResolvePreviewTargetOptions {
  readonly workspaceRoot: string
  readonly cwd?: string
  readonly adapter: PreviewTargetFsAdapter
}

export interface ResolvedResourceUrl {
  readonly kind: 'local'
  readonly path: string
  readonly relativePath: string
  readonly exists: boolean | null
  readonly query: string
  readonly hash: string
  readonly url: string
}

export interface ExternalResourceUrl {
  readonly kind: 'external'
  readonly url: string
}

export interface ResolveResourceUrlOptions {
  readonly root: string
  readonly page: string
  readonly adapter?: PreviewTargetFsAdapter
}

export class PreviewTargetError extends Error {
  readonly code: string
  readonly details: Readonly<Record<string, unknown>>
  constructor(code: string, message: string, details?: Record<string, unknown>)
}

export function sortDesignScreens(screens: readonly { name: string; birthtimeMs?: number; ctimeMs?: number }[], order?: readonly string[]): readonly string[]
export function parseDevServerTarget(input: unknown): ResolvedPreviewServerTarget | null
export function resolvePreviewTarget(input: string | number, options: ResolvePreviewTargetOptions): Promise<ResolvedPreviewTarget>
export function resolveResourceUrl(resourceUrl: string, options: ResolveResourceUrlOptions): Promise<ResolvedResourceUrl | ExternalResourceUrl>
