export type ExportFormat = 'html' | 'zip' | 'pdf' | 'png'
export type ExportCapabilityFormat = 'pdf' | 'pptx' | 'png'

export interface ExportLink {
  readonly to: string
  readonly label?: string
}

export interface ExportAsset {
  readonly path: string
  readonly data?: string | Uint8Array | ArrayBuffer
  readonly bytes?: number
  readonly mime?: string
}

export interface ExportScreen {
  readonly id: string
  readonly title?: string
  readonly html: string
  readonly css?: string
  readonly width?: number
  readonly height?: number
  readonly order?: number
  readonly hidden?: boolean
  readonly state?: string
  readonly links?: readonly ExportLink[]
  readonly stylesheets?: readonly string[]
  readonly assets?: readonly ExportAsset[]
  readonly data?: unknown
}

export interface HtmlDemo {
  readonly schemaVersion?: 1
  readonly title?: string
  readonly entryScreenId?: string
  readonly screens: readonly ExportScreen[]
  readonly assets?: readonly ExportAsset[]
  readonly data?: unknown
  readonly metadata?: unknown
}

export interface ExportTask {
  readonly schemaVersion?: 1
  readonly format: ExportFormat
  readonly screenIds?: 'all' | readonly string[]
  readonly outputPath?: string
  readonly title?: string
  readonly options?: Readonly<Record<string, unknown>>
  readonly demo?: HtmlDemo
  readonly maxScreens?: number
}

export interface ExportCapability {
  readonly format: ExportCapabilityFormat | 'html' | 'zip'
  readonly available: boolean
  readonly verified: boolean
  readonly source: string
  readonly reason?: string
}

export interface RenderContext {
  readonly task: ExportTask
  readonly demo: HtmlDemo
  readonly format: ExportFormat
  readonly index: number
  readonly signal?: AbortSignal
}

export interface RenderedScreen {
  readonly data: string | Uint8Array | ArrayBuffer
  readonly bytes?: number
  readonly mime?: string
  readonly width?: number
  readonly height?: number
  readonly metadata?: Readonly<Record<string, unknown>>
}

export interface Renderer {
  renderScreen(screen: ExportScreen, context: RenderContext): RenderedScreen | string | Uint8Array | ArrayBuffer | Promise<RenderedScreen | string | Uint8Array | ArrayBuffer>
  render?(screen: ExportScreen, context: RenderContext): RenderedScreen | string | Uint8Array | ArrayBuffer | Promise<RenderedScreen | string | Uint8Array | ArrayBuffer>
}

export interface WriterPayload {
  readonly task: ExportTask
  readonly demo: HtmlDemo
  readonly screens: readonly (RenderedScreen & { readonly screen: ExportScreen; readonly bytes: number })[]
  readonly capability: ExportCapability
  readonly signal?: AbortSignal
}

export interface Writer {
  write(payload: WriterPayload): unknown | Promise<unknown>
  writeExport?(payload: WriterPayload): unknown | Promise<unknown>
}

export type ExportCapabilityProbe = (input: { readonly format: ExportCapabilityFormat }) => boolean | ExportCapability | Promise<boolean | ExportCapability>

export interface InlineAssetReader {
  (relativePath: string, context: { readonly path: string; readonly field: string }): string | Uint8Array | ArrayBuffer | null | undefined | Promise<string | Uint8Array | ArrayBuffer | null | undefined>
}

export interface ExportLimits {
  readonly maxScreens?: number
  readonly maxScreenHtmlBytes?: number
  readonly maxTotalHtmlBytes?: number
  readonly maxScreenCssBytes?: number
  readonly maxTotalCssBytes?: number
  readonly maxAssetEntries?: number
  readonly maxAssetBytes?: number
  readonly maxTotalAssetBytes?: number
  readonly maxTitleLength?: number
  readonly maxIdLength?: number
  readonly maxPathLength?: number
  readonly maxOptionsBytes?: number
  readonly maxInlineBytes?: number
  readonly maxInlineAssets?: number
  readonly maxCssDepth?: number
  readonly maxOutputBytes?: number
  readonly maxZipEntries?: number
  readonly maxZipEntryBytes?: number
  readonly maxZipTotalBytes?: number
  readonly maxZipPathDepth?: number
  readonly maxDataNodes?: number
}
