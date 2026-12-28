export interface HistoryVersion {
  versionNumber?: string | number
  number?: string | number
  n?: string | number
  version?: string | number
  revision?: string | number
  createdAt?: string | number | Date
  timestamp?: string | number | Date
  time?: string | number | Date
  at?: string | number | Date
  updatedAt?: string | number | Date
  date?: string | number | Date
  summary?: string
  label?: string
  description?: string
  message?: string
  title?: string
  current?: boolean
  isCurrent?: boolean
  active?: boolean
  author?: string
  by?: string
  editor?: string
  html?: string
  [key: string]: unknown
}

export interface HistoryState {
  versions: HistoryVersion[]
  currentVersionId?: string | number | null
  currentVersion?: HistoryVersion | string | number | null
  status?: 'ready' | 'loading' | 'pending' | 'empty' | 'error' | 'failed' | string
  error?: string | Error | null
  errorMessage?: string
  canUndo?: boolean
  canRedo?: boolean
  [key: string]: unknown
}

export type HistoryStateInput = HistoryState | HistoryVersion[]
export type HistoryStateListener = (state: HistoryStateInput) => void
export type HistoryUnsubscribe = () => void
export type HistoryMaybePromise<T> = T | Promise<T>

export interface HistoryContext {
  getState?: () => HistoryMaybePromise<HistoryStateInput>
  loadHistory?: () => HistoryMaybePromise<HistoryStateInput>
  getHistory?: () => HistoryMaybePromise<HistoryStateInput>
  getVersions?: () => HistoryMaybePromise<HistoryStateInput>
  subscribe?: (listener: HistoryStateListener) => void | HistoryUnsubscribe
  onViewVersion?: (version: HistoryVersion) => HistoryMaybePromise<HistoryStateInput | void>
  onCompareVersions?: (left: HistoryVersion, right: HistoryVersion) => HistoryMaybePromise<HistoryStateInput | void>
  onRestoreVersion?: (version: HistoryVersion) => HistoryMaybePromise<HistoryStateInput | void>
  onSaveVersion?: () => HistoryMaybePromise<HistoryStateInput | void>
  onRestoreAsCopy?: (request: { version: HistoryVersion; versionId: string; outputPath: string }) => HistoryMaybePromise<unknown>
  onUndo?: () => HistoryMaybePromise<HistoryStateInput | void>
  onRedo?: () => HistoryMaybePromise<HistoryStateInput | void>
  state?: HistoryStateInput
  history?: HistoryStateInput
  data?: HistoryStateInput
  versions?: HistoryVersion[]
  getSafePreview?: () => HistoryMaybePromise<string | { sanitized: true; srcdoc: string } | { safe: true; html: string }>
  getCurrentSafePreview?: HistoryContext['getSafePreview']
  getCurrentPreviewHtml?: () => HistoryMaybePromise<string>
  getExportScreens?: () => HistoryMaybePromise<Array<{ id: string; title?: string; html: string }>>
  historyCapabilities?: {
    canSave: boolean
    canRestoreAsCopy: boolean
    allowExternalRestore?: boolean
    saveReason?: string
    restoreReason?: string
  }
  callbacks?: Partial<Omit<HistoryContext, 'callbacks' | 'actions'>>
  actions?: Partial<Omit<HistoryContext, 'callbacks' | 'actions'>>
}

export type HistoryMountRoot = HTMLElement & {
  appendChild(node: Node): Node
}

export declare function mount(root: HistoryMountRoot, context?: HistoryContext): () => void
export default mount
