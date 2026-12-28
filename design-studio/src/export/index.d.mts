import type {
  ExportAsset,
  ExportCapability,
  ExportCapabilityProbe,
  ExportFormat,
  ExportLimits,
  ExportScreen,
  ExportTask,
  HtmlDemo,
  InlineAssetReader,
  Renderer,
  RenderedScreen,
  Writer,
  WriterPayload,
} from './contracts'

export type {
  ExportAsset,
  ExportCapability,
  ExportCapabilityFormat,
  ExportCapabilityProbe,
  ExportFormat,
  ExportLimits,
  ExportLink,
  ExportScreen,
  ExportTask,
  HtmlDemo,
  InlineAssetReader,
  RenderContext,
  Renderer,
  RenderedScreen,
  Writer,
  WriterPayload,
} from './contracts'

export declare const EXPORT_SCHEMA_VERSION: 1
export declare const HTML_DEMO_SCHEMA_VERSION: 1
export declare const EXPORT_FORMATS: readonly ExportFormat[]
export declare const INLINE_URL_KINDS: readonly ('html' | 'css' | 'image')[]
export declare const DEFAULT_EXPORT_LIMITS: Readonly<Required<ExportLimits>>

export declare class ExportError extends Error {
  readonly code: string
  readonly details: Readonly<Record<string, unknown>>
  constructor(code: string, message: string, details?: Record<string, unknown>)
}

export interface InlineOptions {
  readAsset?: InlineAssetReader
  read?: InlineAssetReader
  basePath?: string
  limits?: ExportLimits
}

export interface InlineDiagnostics {
  readonly inlined: readonly { readonly path: string; readonly kind: 'asset' | 'css'; readonly bytes: number; readonly mime: string }[]
  readonly external: readonly string[]
  readonly missing: readonly string[]
}

export interface InlineResult {
  readonly html?: string
  readonly css?: string
  readonly bytes: number
  readonly inlinedBytes: number
  readonly diagnostics: InlineDiagnostics
}

export interface ExportTaskValidation {
  readonly valid: boolean
  readonly errors: readonly { readonly path: string; readonly code: string; readonly message: string; readonly [key: string]: unknown }[]
  readonly limits?: Readonly<Required<ExportLimits>>
  readonly value?: ExportTask | null
}

export interface HtmlDemoValidation extends ExportTaskValidation {
  readonly totals?: Readonly<Record<string, unknown>>
}

export interface ZipValidation {
  readonly valid: boolean
  readonly path?: string | null
  readonly errors: readonly { readonly path: string; readonly code: string; readonly message: string; readonly [key: string]: unknown }[]
  readonly totalBytes?: number
}

export interface ExportCapabilities {
  readonly html: ExportCapability
  readonly zip: ExportCapability
  readonly pdf: ExportCapability
  readonly pptx: ExportCapability
  readonly ppt: ExportCapability
  readonly png: ExportCapability
}

export interface ExportDependencies {
  readonly renderer: Renderer
  readonly writer: Writer
  readonly demo?: HtmlDemo
  readonly capabilities?: Partial<Record<ExportFormat | 'pptx' | 'ppt', boolean | ExportCapability>>
  readonly probes?: Partial<Record<'pdf' | 'pptx' | 'ppt' | 'png', ExportCapabilityProbe>>
  readonly pdf?: ExportCapabilityProbe
  readonly pptx?: ExportCapabilityProbe
  readonly ppt?: ExportCapabilityProbe
  readonly png?: ExportCapabilityProbe
  readonly limits?: ExportLimits
  readonly signal?: AbortSignal
}

export interface ExportExecutionResult {
  readonly task: ExportTask
  readonly format: ExportFormat
  readonly screens: readonly (RenderedScreen & { readonly screen: ExportScreen; readonly bytes: number })[]
  readonly artifact: unknown
  readonly capability: ExportCapability
}

export declare function resolveInlineUrl(raw: string, options?: { basePath?: string; field?: string; maxPathLength?: number }): Readonly<Record<string, unknown>>
export declare const resolveLocalAssetUrl: typeof resolveInlineUrl
export declare function inlineHtml(html: string, options: InlineOptions): Promise<InlineResult & { readonly html: string }>
export declare function inlineCss(css: string, options: InlineOptions): Promise<InlineResult & { readonly css: string }>
export declare function inlineHtmlText(html: string, options: InlineOptions): Promise<string>
export declare function inlineCssText(css: string, options: InlineOptions): Promise<string>
export declare function createInlineStrategy(options: InlineOptions): Readonly<{
  resolveUrl(raw: string, localOptions?: Partial<InlineOptions>): Readonly<Record<string, unknown>>
  inlineHtml(html: string, localOptions?: Partial<InlineOptions>): Promise<InlineResult & { readonly html: string }>
  inlineCss(css: string, localOptions?: Partial<InlineOptions>): Promise<InlineResult & { readonly css: string }>
}>

export declare function validateHtmlDemo(input: unknown, options?: { limits?: ExportLimits }): HtmlDemoValidation
export declare function createHtmlDemo(input: unknown, options?: { limits?: ExportLimits }): Readonly<HtmlDemo>
export declare const createHtmlDemoModel: typeof createHtmlDemo
export declare function serializeHtmlDemo(demo: unknown, options?: { limits?: ExportLimits }): string
export declare function selectDemoScreens(demo: HtmlDemo, selection?: 'all' | readonly string[]): readonly ExportScreen[]

export declare function validateExportTask(input: unknown, options?: { limits?: ExportLimits }): ExportTaskValidation
export declare function createExportTask(input: unknown, options?: { limits?: ExportLimits }): Readonly<ExportTask>
export declare const validateExportJob: typeof validateExportTask
export declare const createExportJob: typeof createExportTask

export declare function detectExportCapabilities(options?: {
  probes?: Partial<Record<'pdf' | 'pptx' | 'ppt' | 'png', ExportCapabilityProbe>>
  pdf?: ExportCapabilityProbe
  pptx?: ExportCapabilityProbe
  ppt?: ExportCapabilityProbe
  png?: ExportCapabilityProbe
}): ExportCapabilities
export declare function detectExportCapabilitiesAsync(options?: {
  probes?: Partial<Record<'pdf' | 'pptx' | 'ppt' | 'png', ExportCapabilityProbe>>
  pdf?: ExportCapabilityProbe
  pptx?: ExportCapabilityProbe
  ppt?: ExportCapabilityProbe
  png?: ExportCapabilityProbe
}): Promise<ExportCapabilities>
export declare const probeExportCapabilities: typeof detectExportCapabilities
export declare const probeExportCapabilitiesAsync: typeof detectExportCapabilitiesAsync
export declare function getExportCapability(capabilities: Partial<ExportCapabilities>, format: string): ExportCapability
export declare function assertExportCapability(capabilities: Partial<ExportCapabilities>, format: string): ExportCapability
export declare function executeExportTask(input: ExportTask | unknown, dependencies: ExportDependencies): Promise<ExportExecutionResult>
export declare const runExportTask: typeof executeExportTask

export declare function validateZipPath(path: unknown, options?: { maxLength?: number; maxDepth?: number; allowDirectory?: boolean }): ZipValidation
export declare function assertSafeZipPath(path: string, options?: { maxLength?: number; maxDepth?: number; allowDirectory?: boolean }): string
export declare function isSafeZipPath(path: unknown, options?: { maxLength?: number; maxDepth?: number; allowDirectory?: boolean }): boolean
export declare function validateZipEntries(entries: unknown, options?: ExportLimits): ZipValidation
export declare function assertSafeZipEntries(entries: readonly { path: string; data: string | Uint8Array | ArrayBuffer }[], options?: ExportLimits): readonly { path: string; data: string | Uint8Array | ArrayBuffer }[]
export declare function createDemoManifest(demo: HtmlDemo, options?: { limits?: ExportLimits }): Readonly<Record<string, unknown>>
