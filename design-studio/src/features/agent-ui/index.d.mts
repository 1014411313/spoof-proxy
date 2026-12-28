export type ApprovalChoice = 'once' | 'always' | 'reject'
export type PlanApprovalChoice = 'approve' | 'refine'
export interface UserQuestionAnswer {
  question: string
  selected: string[]
  customText?: string
}
export type AgentUiEventHandler = (event: Record<string, unknown>) => void

export interface AgentUiContext {
  sessionId?: string
  visible?: boolean
  state?: Record<string, unknown>
  snapshot?: Record<string, unknown>
  getState?: () => Record<string, unknown>
  subscribe?: (handler: AgentUiEventHandler) => (() => void) | { unsubscribe?: () => void; dispose?: () => void } | void
  onBack?: (handler: () => boolean) => Promise<(() => void) | void> | (() => void) | void
  appState?: string
  callbacks?: {
    chat?: {
      listMessages?: (sessionId: string, options?: { limit?: number; before?: number; after?: number }) => Promise<{ sessionId?: string; messages: unknown[]; hasMore?: boolean } | unknown[]>
      sendMessage?: (sessionId: string, text: string) => Promise<unknown>
      stop?: (sessionId: string) => Promise<unknown>
      getRunState?: (sessionId: string) => Promise<unknown>
      waitForRun?: (sessionId: string, options?: { timeoutMs?: number }) => Promise<unknown>
      listApprovals?: (sessionId: string) => Promise<unknown>
      resolveToolApproval?: (sessionId: string, requestId: string, choice: ApprovalChoice) => Promise<unknown>
      resolveQuestion?: (sessionId: string, requestId: string, answers: UserQuestionAnswer[]) => Promise<{ ok: boolean }>
      resolvePlanApproval?: (sessionId: string, requestId: string, choice: PlanApprovalChoice) => Promise<{ ok: boolean }>
    }
    model?: {
      listProviders?: () => Promise<unknown>
      listModels?: (input: { providerId: string }) => Promise<unknown>
      create?: (input: { providerId: string; model: string; name?: string; systemPrompt?: string; params?: Record<string, unknown> }) => Promise<unknown>
      close?: (input: { handleId: string }) => Promise<unknown>
      start?: (input: Record<string, unknown>) => Promise<unknown>
      read?: (input: Record<string, unknown>) => Promise<unknown>
      cancel?: (input: { streamId: string }) => Promise<unknown>
    }
    tools?: {
      list?: (options?: { includeSchema?: boolean }) => Promise<unknown>
      execute?: (name: string, args: Record<string, unknown>, options?: { sessionId?: string; context?: Record<string, unknown>; timeoutMs?: number }) => Promise<unknown>
      pending?: (sessionId?: string) => Promise<unknown>
      resolve?: (requestId: string, choice: ApprovalChoice) => Promise<unknown>
    }
    app?: {
      isForeground?: () => Promise<boolean | { foreground?: boolean }>
    }
    ui?: {
      onBack?: (handler: () => boolean) => Promise<(() => void) | void> | (() => void) | void
    }
    subscribe?: (handler: AgentUiEventHandler) => (() => void) | { unsubscribe?: () => void; dispose?: () => void } | void
  }
}

export interface AgentUiUnmount {
  (): void
  update(event: Record<string, unknown>): void
  getState(): Record<string, unknown>
  dispose(): void
  unmount(): void
  send(text?: string, retry?: boolean): Promise<void>
  stop(): Promise<void>
}

export declare function mount(root: HTMLElement | string, context?: AgentUiContext): AgentUiUnmount
export declare const DESIGN_TOOL_LABELS: Readonly<Record<string, string>>
export declare const MAX_INPUT_LENGTH: number
export declare const MAX_IMAGES: number
export declare const MAX_IMAGE_BYTES: number
export declare const MAX_TOTAL_IMAGE_BYTES: number
export default mount
