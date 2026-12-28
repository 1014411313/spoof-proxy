export type PreviewState = 'idle' | 'loading' | 'ready' | 'refreshing' | 'error' | 'closed'
export type PreviewContext = Readonly<{ workspace: string; contextKey: string }>
export type PreviewFailureCode = 'frame-load-failed' | 'frame-load-timeout'
export type PreviewFailure = Readonly<{ code: PreviewFailureCode }>
export type PreviewRequestReason = 'start' | 'context-switch' | 'refresh'
export type PreviewSessionEvent =
  | Readonly<{ type: 'state'; state: PreviewState; requestId: number; context: PreviewContext | null; failure: PreviewFailure | null }>
  | Readonly<{ type: 'request'; requestId: number; context: PreviewContext; reason: PreviewRequestReason }>
  | Readonly<{ type: 'frame-error' | 'frame-timeout'; requestId: number; context: PreviewContext; failure: PreviewFailure }>
  | Readonly<{ type: 'message'; requestId: number; context: PreviewContext; message: unknown }>
export type PreviewSessionSnapshot = Readonly<{
  state: PreviewState
  requestId: number
  context: PreviewContext | null
  failure: PreviewFailure | null
  queuedMessages: number
}>
export type Clock = Readonly<{
  setTimeout(callback: () => void, delay: number): unknown
  clearTimeout(handle: unknown): void
}>
export type PreviewSessionOptions = Readonly<{
  clock: Clock
  frameLoadTimeoutMs?: number
  refreshDebounceMs?: number
  maxQueuedMessages?: number
}>
export type EnqueueMessageResult = 'sent' | 'queued' | 'rejected'

export declare const PREVIEW_STATES: readonly PreviewState[]
export declare const DEFAULT_FRAME_LOAD_TIMEOUT_MS: number
export declare const DEFAULT_REFRESH_DEBOUNCE_MS: number
export declare const DEFAULT_MAX_QUEUED_MESSAGES: number

export declare class PreviewSession {
  constructor(options: PreviewSessionOptions)
  getSnapshot(): PreviewSessionSnapshot
  subscribe(listener: (event: PreviewSessionEvent) => void): () => boolean
  start(context: PreviewContext): boolean
  switchContext(context: PreviewContext): boolean
  refresh(): boolean
  onFrameLoad(requestId: number): boolean
  onFrameError(requestId: number): boolean
  enqueueMessage(message: unknown): EnqueueMessageResult
  stop(): boolean
}
