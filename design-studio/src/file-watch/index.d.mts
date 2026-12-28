export const DEFAULT_FILE_WATCH_DEBOUNCE_MS: number
export const MAX_FILE_WATCH_SUBSCRIPTIONS: number

export type FileWatchErrorCode =
  | 'invalid-path'
  | 'invalid-directory'
  | 'directory-outside-workspace'
  | 'workspace-root-watch-forbidden'
  | 'max-subscriptions'
  | 'invalid-context'
  | 'invalid-directories'
  | 'watch-unavailable'
  | 'invalid-on-change'
  | 'invalid-on-error'
  | 'invalid-clock'
  | 'invalid-debounce'
  | 'invalid-max-subscriptions'
  | 'invalid-watch-handle'
  | 'invalid-event-path'
  | 'watch-event-error'
  | 'watch-failed'
  | 'change-handler-failed'
  | 'close-failed'

export class FileWatchError extends Error {
  readonly code: FileWatchErrorCode
  readonly cause?: unknown
  constructor(code: FileWatchErrorCode, message: string, cause?: unknown)
}

export interface FileWatchContext {
  readonly workspaceRoot: string
  readonly contextKey: string
  readonly directories: readonly string[]
}

export interface FileWatchEvent {
  readonly contextKey: string
  readonly paths: readonly string[]
  readonly truncated: boolean
}

export type FileWatchListener = (
  event: string | {
    readonly path?: unknown
    readonly filePath?: unknown
    readonly filename?: unknown
    readonly contextKey?: unknown
    readonly changes?: readonly { readonly path?: unknown; readonly kind?: unknown }[]
    readonly truncated?: unknown
    readonly error?: unknown
  },
  filename?: unknown,
) => void

export interface FileWatchSubscription {
  close?(): void | Promise<void>
  unsubscribe?(): void | Promise<void>
  dispose?(): void | Promise<void>
}

export interface InjectedFsWatch {
  watch(
    directory: string,
    options: { readonly contextKey: string; readonly recursive: false },
    listener: FileWatchListener,
  ): (() => void | Promise<void>) | FileWatchSubscription | Promise<(() => void | Promise<void>) | FileWatchSubscription>
}

export interface FileWatchClock {
  setTimeout(callback: () => void, delay: number): unknown
  clearTimeout(handle: unknown): void
}

export interface FileWatchDocument {
  readonly hidden: boolean
  addEventListener(type: 'visibilitychange', listener: () => void): void
  removeEventListener(type: 'visibilitychange', listener: () => void): void
}

export interface FileWatchOptions extends FileWatchContext {
  readonly fs: InjectedFsWatch
  readonly onChange: (event: FileWatchEvent) => void | Promise<void>
  readonly onError?: (error: FileWatchError) => void | Promise<void>
  readonly document?: FileWatchDocument | null
  readonly clock?: FileWatchClock
  readonly debounceMs?: number
  readonly maxSubscriptions?: number
}

export interface FileWatchSnapshot extends FileWatchContext {
  readonly active: boolean
  readonly closed: boolean
  readonly visible: boolean
  readonly subscriptions: number
  readonly maxSubscriptions: number
  readonly pendingPaths: number
  readonly pendingRefresh: boolean
  readonly pendingTruncated: boolean
  readonly lastError: Readonly<{ code: FileWatchErrorCode; message: string }> | null
}

export class FileWatchController {
  constructor(options: FileWatchOptions)
  getSnapshot(): FileWatchSnapshot
  start(): Promise<boolean>
  setContext(context: FileWatchContext): Promise<boolean>
  retry(): Promise<boolean>
  setPageVisible(visible: boolean): Promise<boolean>
  dispose(): boolean
}

export function createFileWatch(options: FileWatchOptions): FileWatchController
