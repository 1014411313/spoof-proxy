export type AnnotationTool = 'pen' | 'highlighter' | 'arrow' | 'rectangle' | 'ellipse' | 'text' | 'eraser'
export type AnnotationMessageType = 'preview:ready' | 'annotation:pointer' | 'element:select' | 'region:select'
export type AnnotationPointerPhase = 'down' | 'move' | 'up' | 'cancel'

export interface AnnotationPointerPayload {
  phase: AnnotationPointerPhase
  point: AnnotationPoint
  viewport?: AnnotationViewport
  pointerId?: string | number
}
export type AnnotationStatus = 'loading' | 'ready' | 'error'

export interface AnnotationPoint {
  x: number
  y: number
}

export interface AnnotationViewport {
  width: number
  height: number
}

export interface StructuredAnnotation {
  id: string
  type: Exclude<AnnotationTool, 'eraser'>
  color: string
  width: number
  opacity?: number
  points?: AnnotationPoint[]
  point?: AnnotationPoint
  text?: string
  fontSize?: number
}

export interface AnnotationDocument {
  version: 1
  coordinateSpace: 'iframe-viewport-css-pixels'
  viewport: AnnotationViewport
  annotations: StructuredAnnotation[]
}

export interface AnnotationPreviewMessage {
  channel: 'aicode-design-studio'
  version: 1
  type: AnnotationMessageType
  payload: Record<string, unknown> | AnnotationPointerPayload
  requestId?: string
}

export interface AnnotationMessageEvent {
  source: unknown
  origin: string
  data: AnnotationPreviewMessage
}

export type AnnotationMessageListener = (messageOrEvent: AnnotationPreviewMessage | AnnotationMessageEvent) => boolean
export type AnnotationCallback = (document: AnnotationDocument) => void | Promise<unknown>
export type AnnotationBackCallback = () => void | Promise<void>

export interface AnnotationScreen extends AnnotationViewport {
  id: string
  title: string
}

export interface AnnotationUIContext {
  title?: string
  disabled?: boolean
  actionsDisabled?: boolean
  color?: string
  width?: number
  viewport?: AnnotationViewport
  annotations?: StructuredAnnotation[]
  previewImage?: string
  screens?: AnnotationScreen[]
  screenId?: string
  status?: AnnotationStatus
  statusMessage?: string
  draftUnavailableReason?: string
  onSelectScreen?: (screenId: string) => void | Promise<unknown>
  callbacks?: {
    onAddToConversation?: AnnotationCallback
    onAddAnnotationToConversation?: AnnotationCallback
    addAnnotationToConversation?: AnnotationCallback
    onBack?: AnnotationBackCallback
    onReturn?: AnnotationBackCallback
    onAnnotationsChange?: (document: AnnotationDocument) => void
    onChange?: (document: AnnotationDocument) => void
    validateIframeMessageEvent?: (event: unknown) => boolean | { ok: boolean }
    validateAnnotationMessage?: (message: AnnotationPreviewMessage, event?: unknown) => boolean | { ok: boolean }
    validatePreviewMessage?: (message: AnnotationPreviewMessage, event?: unknown) => boolean | { ok: boolean }
    isTrustedPreviewMessage?: (message: AnnotationPreviewMessage, event?: unknown) => boolean | { ok: boolean }
  }
  onAddToConversation?: AnnotationCallback
  onAddAnnotationToConversation?: AnnotationCallback
  addAnnotationToConversation?: AnnotationCallback
  onBack?: AnnotationBackCallback
  onReturn?: AnnotationBackCallback
  onAnnotationsChange?: (document: AnnotationDocument) => void
  onChange?: (document: AnnotationDocument) => void
  validateIframeMessageEvent?: (event: unknown) => boolean | { ok: boolean }
  validateAnnotationMessage?: (message: AnnotationPreviewMessage, event?: unknown) => boolean | { ok: boolean }
  validatePreviewMessage?: (message: AnnotationPreviewMessage, event?: unknown) => boolean | { ok: boolean }
  isTrustedPreviewMessage?: (message: AnnotationPreviewMessage, event?: unknown) => boolean | { ok: boolean }
  subscribePreviewMessages?: (listener: AnnotationMessageListener) => void | (() => void) | { unsubscribe(): void }
  subscribeMessages?: (listener: AnnotationMessageListener) => void | (() => void) | { unsubscribe(): void }
}

export interface AnnotationController {
  (): void
  handleMessage(messageOrEvent: AnnotationPreviewMessage | AnnotationMessageEvent): boolean
  getAnnotations(): AnnotationDocument | null
  setAnnotations(value: AnnotationDocument | StructuredAnnotation[]): boolean
  serialize(): AnnotationDocument | null
  setStatus(status: AnnotationStatus, message?: string): boolean
  updatePreview(image: string, viewport?: AnnotationViewport): boolean
  setScreens(screens: AnnotationScreen[], selectedId?: string): string
  setScreenPreview(screenId: string, image: string, viewport: AnnotationViewport, title?: string): boolean
  setScreenError(screenId: string, message: string): boolean
}

export declare const ANNOTATION_TOOLS: readonly Readonly<{ id: AnnotationTool; label: string; shortcut: string }>[]
export declare const ANNOTATION_COLORS: readonly string[]
export declare function normalizeViewport(value: unknown): AnnotationViewport | null
export declare function serializeAnnotations(annotations: unknown, viewport: unknown): AnnotationDocument
export declare function mount(root: Element | ShadowRoot, context?: AnnotationUIContext): AnnotationController
export default mount
