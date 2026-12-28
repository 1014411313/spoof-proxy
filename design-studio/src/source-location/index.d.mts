export const MAX_SELECTOR_LENGTH: number
export const MAX_SOURCE_PATH_LENGTH: number
export const MAX_SOURCE_LINE: number
export const MAX_SOURCE_COLUMN: number

export type SourceFramework = 'html' | 'react' | 'vue' | 'svelte' | 'unknown'

export interface SourceLocation {
  readonly kind: 'source-location'
  readonly framework: SourceFramework
  readonly selector?: string
  readonly file?: string
  readonly relativePath?: string
  readonly line?: number
  readonly column?: number
}

export interface SourceLocationAdapterResult {
  readonly selector?: string
  readonly file?: string
  readonly fileName?: string
  readonly filename?: string
  readonly sourcePath?: string
  readonly path?: string
  readonly line?: number
  readonly lineNumber?: number
  readonly column?: number
  readonly columnNumber?: number
  readonly [key: string]: unknown
}

export type SourceLocationAdapter = (
  input: Readonly<Record<string, unknown>>,
  context: Readonly<{ framework: SourceFramework; workspaceRoot: string }>,
) => SourceLocationAdapterResult | null | undefined

export interface SourceLocationPathAdapter {
  realpath(path: string): string
}

export interface SourceLocationResolverOptions {
  readonly workspaceRoot: string
  readonly cwd?: string
  readonly adapters?: Partial<Record<SourceFramework, SourceLocationAdapter>>
  readonly pathAdapter?: SourceLocationPathAdapter
}

export class SourceLocationError extends Error {
  readonly code: string
  readonly details: Readonly<Record<string, unknown>>
  constructor(code: string, message: string, details?: Record<string, unknown>)
}

export interface SourceLocationContext {
  readonly isPreview?: boolean
  readonly isPreviewFrame?: boolean
  readonly frameRole?: string
  readonly frameType?: string
  readonly frameId?: string
  readonly sourceContext?: string
  readonly frame?: string | Readonly<Record<string, unknown>>
  readonly sourceFrame?: string | Readonly<Record<string, unknown>>
}

export interface SourceLocationResolver {
  resolve(input: unknown, context?: SourceLocationContext): SourceLocation | null
}

export function createSourceLocationResolver(options: SourceLocationResolverOptions): SourceLocationResolver
export function normalizeSourceLocation(
  input: unknown,
  options: SourceLocationResolverOptions,
  context?: SourceLocationContext,
): SourceLocation | null
