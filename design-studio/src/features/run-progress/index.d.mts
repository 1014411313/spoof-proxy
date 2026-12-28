export type RunPhase = 'idle' | 'thinking' | 'writing' | 'checking' | 'exporting' | 'waiting-user' | 'failed' | 'cancelled' | 'completed'
export type MobileAppState = 'foreground' | 'background' | 'unknown'
export type NotificationPermissionState = 'granted' | 'denied' | 'default' | 'prompt' | 'unavailable' | 'not-requested' | 'unknown'
export type BackgroundExecutionPolicy = 'guaranteed' | 'foreground-only' | 'not-guaranteed'

export interface ActiveScreen {
  readonly id: string
  readonly name: string
}

export interface RunProgressState {
  readonly runId: string
  readonly phase: RunPhase
  readonly progressText: string
  readonly startedAt: number | null
  readonly lastProgressAt: number | null
  readonly endedAt: number | null
  readonly activeScreen: ActiveScreen | null
  readonly toolName: string
  readonly toolCallId: string
  readonly error: string
  readonly eventKey: string
  readonly streamId: string
  readonly appState: MobileAppState
  readonly notificationPermission: NotificationPermissionState
  readonly backgroundPolicy: BackgroundExecutionPolicy
}

export interface RunProgressView {
  readonly phaseLabel: string
  readonly active: boolean
  readonly stale: boolean
  readonly elapsedMs: number | null
  readonly silenceMs: number | null
  readonly activityText: string
}

export interface RunProgressContext {
  state?: object
  getState?: () => object
  workspace?: string
  contextKey?: string
  sessionId?: string
  designStore?: { subscribe?: (listener: (snapshot: object) => void) => unknown }
  aicode?: {
    context?: () => Promise<{ workspace?: string; contextKey?: string; sessionId?: string; visible?: boolean }>
    chat?: { getRunState?: (sessionId: string) => Promise<unknown> }
    events?: { on?: (listener: (event: unknown) => void) => void | (() => void) | { unsubscribe(): void } | Promise<unknown> }
  }
  callbacks?: { subscribe?: (listener: (event: unknown) => void) => unknown }
  subscribe?: (listener: (event: unknown) => void) => void | (() => void) | { unsubscribe(): void } | { dispose(): void }
  onCancel?: (details: { runId: string; phase: RunPhase }) => unknown | Promise<unknown>
  cancel?: (details: { runId: string; phase: RunPhase }) => unknown | Promise<unknown>
  confirmCancel?: (message: string) => boolean | Promise<boolean>
  onClose?: (snapshot: RunProgressState) => void
  signal?: AbortSignal
  now?: () => number
  staleAfterMs?: number
  trackDocumentVisibility?: boolean
  appState?: string
  notificationPermission?: string
  backgroundPolicy?: string | boolean
  backgroundExecution?: string | boolean
  toolPhases?: Record<string, RunPhase>
}

export const RUN_PHASE_LABELS: Readonly<Record<RunPhase, string>>
export function isRecord(value: unknown): value is Record<string, unknown>
export function boundedText(value: unknown, maximum?: number): string
export function isRunActive(state: RunProgressState): boolean
export function createRunProgressState(snapshot?: object, options?: { now?: number }): RunProgressState
export function reduceRunProgress(state: RunProgressState, event: unknown, options?: { now?: number; toolPhases?: Record<string, RunPhase> }): RunProgressState
export function formatRunDuration(milliseconds: number): string
export function getRunProgressView(state: RunProgressState, options?: { now?: number; staleAfterMs?: number }): RunProgressView
export function mount(root: string | Element, context?: RunProgressContext): (() => void) & {
  update(event: unknown): void
  getState(): RunProgressState
  dispose(): void
  unmount(): void
  cancel(): Promise<void>
}
export function unmount(cleanup: unknown): void
export default mount
