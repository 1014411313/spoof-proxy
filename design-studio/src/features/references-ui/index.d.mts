export interface ReferenceImage {
  id?: string | number
  name?: string
  title?: string
  source?: string | { name?: string; url?: string }
  origin?: string
  width?: number
  height?: number
  dimensions?: { width?: number; height?: number }
  sizeBytes?: number
  bytes?: number
  color?: string
  dominantColor?: string
  primaryColor?: string
  palette?: string[]
  license?: string | { name?: string; url?: string }
  licence?: string
  previewUrl?: string
  thumbnailUrl?: string
  imageUrl?: string
  preview?: string
  thumbnail?: string
  [key: string]: unknown
}

export interface ReferenceImportOptions {
  source: 'html-file-input' | 'host-picker' | 'host-paste' | 'clipboard-event'
  signal: AbortSignal
  maxBytes: number
  onProgress: (percent: number) => void
}

export interface ReferencesUiContext {
  title?: string
  description?: string
  label?: string
  disabled?: boolean
  multiple?: boolean
  maxImageBytes?: number
  designUseHint?: string
  status?: 'loading' | 'error' | 'ready'
  loading?: boolean
  error?: unknown
  references?: ReferenceImage[]
  items?: ReferenceImage[]
  assets?: ReferenceImage[]
  getReferences?: () => ReferenceImage[] | { status?: string; items?: ReferenceImage[]; references?: ReferenceImage[] }
  subscribe?: (listener: (snapshot: ReferenceImage[] | { status?: string; items?: ReferenceImage[]; references?: ReferenceImage[]; assets?: ReferenceImage[]; error?: unknown }) => void) => void | (() => void) | { unsubscribe(): void }
  onPickImage?: (options: { accept: string; multiple: boolean; maxBytes: number }) => unknown | Promise<unknown>
  pickImage?: ReferencesUiContext['onPickImage']
  onPasteImage?: (options: { maxBytes: number }) => unknown | Promise<unknown>
  pasteImage?: ReferencesUiContext['onPasteImage']
  onImportImage?: (file: File, options: ReferenceImportOptions) => ReferenceImage | ReferenceImage[] | { item?: ReferenceImage; items?: ReferenceImage[]; references?: ReferenceImage[] } | void | Promise<ReferenceImage | ReferenceImage[] | { item?: ReferenceImage; items?: ReferenceImage[]; references?: ReferenceImage[] } | void>
  importImage?: ReferencesUiContext['onImportImage']
  onRemoveReference?: (reference: ReferenceImage) => void | Promise<void>
  removeReference?: ReferencesUiContext['onRemoveReference']
  onAddToDesign?: (reference: ReferenceImage) => void | { message?: string; path?: string; status?: string } | Promise<void | { message?: string; path?: string; status?: string }>
  addToDesign?: ReferencesUiContext['onAddToDesign']
  onRetry?: () => void | Promise<void>
  retry?: ReferencesUiContext['onRetry']
  callbacks?: Partial<ReferencesUiContext>
}

export declare function mount(root: Element | ShadowRoot | string, context?: ReferencesUiContext): () => void
export default mount
