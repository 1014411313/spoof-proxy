export type PrototypeDirection = 'none' | 'forward' | 'back' | 'fallback' | 'reset'
export type PrototypePhase = 'loading' | 'waiting' | 'active' | 'exited' | 'error'

export interface PreviewNavigateMessage {
  readonly channel: 'aicode-design-studio'
  readonly version: 1
  readonly type: 'preview:navigate'
  readonly requestId?: string
  readonly payload: { readonly url: string }
}

export interface PrototypeSnapshot {
  readonly phase: PrototypePhase
  readonly startUrl: string
  readonly currentUrl: string
  readonly history: readonly string[]
  readonly notice: string
}

export interface PrototypeUiContext {
  initialUrl?: string
  fallbackUrl?: string
  loading?: boolean
  subscribe?: (listener: (message: unknown) => void) => void | (() => void) | { unsubscribe(): void }
  registerBackHandler?: (handler: () => boolean) => void | (() => void) | { unsubscribe(): void }
  onNavigate?: (url: string, details: { direction: PrototypeDirection; reason: 'message' | 'back' | 'reset' }) => void
  onExit?: (snapshot: PrototypeSnapshot) => void
  onChange?: (snapshot: PrototypeSnapshot) => void
}

export function isPreviewNavigateMessage(value: unknown): value is PreviewNavigateMessage
export type PreviewUiMessage = PreviewNavigateMessage | {
  readonly channel: 'aicode-design-studio'
  readonly version: 1
  readonly type: 'preview:ready' | 'preview:runtime-error' | 'preview:resource-error'
  readonly requestId?: string
  readonly payload: Readonly<Record<string, unknown>>
}
export function isPreviewUiMessage(value: unknown): value is PreviewUiMessage
export function createPrototypeState(initialUrl?: string, options?: { loading?: boolean }): {
  phase: PrototypePhase
  startUrl: string
  currentUrl: string
  history: string[]
  notice: string
  noticeKind: 'info' | 'error'
}
export function recordPrototypeNavigation(state: ReturnType<typeof createPrototypeState>, url: string): {
  state: ReturnType<typeof createPrototypeState>
  direction: PrototypeDirection
  changed: boolean
}
export function returnPrototypeState(state: ReturnType<typeof createPrototypeState>, fallbackUrl?: string): {
  state: ReturnType<typeof createPrototypeState>
  url: string
  direction: PrototypeDirection
  changed: boolean
}
export function resetPrototypeState(state: ReturnType<typeof createPrototypeState>): ReturnType<typeof createPrototypeState>
export function exitPrototypeState(state: ReturnType<typeof createPrototypeState>): ReturnType<typeof createPrototypeState>
export function mount(root: string | Element, context?: PrototypeUiContext): () => void
export function unmount(cleanup: unknown): void
export default mount
