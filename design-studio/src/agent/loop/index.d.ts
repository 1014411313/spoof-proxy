export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue }

export type ModelRole = 'user' | 'assistant' | 'tool'

export interface ImageInput {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
  path?: string
  base64?: string
}

export interface ModelToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
  argumentsTruncated?: boolean
}

export interface ProviderState {
  signature?: string
  thinkingBlocksJson?: string
  [key: string]: unknown
}

export interface ModelMessage {
  role: ModelRole
  content: string
  images?: ImageInput[]
  toolCalls?: ModelToolCall[]
  toolCallId?: string
  name?: string
  reasoning?: string
  providerState?: ProviderState
}

export interface JsonSchema {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null' | Array<'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null'>
  properties?: Record<string, JsonSchema>
  required?: string[]
  items?: JsonSchema
  additionalProperties?: boolean | JsonSchema
  enum?: JsonValue[]
  const?: JsonValue
  allOf?: JsonSchema[]
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  not?: JsonSchema
  [keyword: string]: unknown
}

export interface AppToolDefinition {
  name: string
  type: 'builtin' | 'mcp' | 'app'
  inputSchema?: JsonSchema
}

export interface PluginToolDefinition {
  name: string
  description: string
  inputSchema?: JsonSchema
  handler(args: Record<string, unknown>, context: PluginToolContext): unknown | Promise<unknown>
}

export interface PluginToolContext {
  signal: AbortSignal
  sessionId?: string
  toolCallId: string
  toolName: string
}

export type ModelToolDefinition =
  | { type: 'app'; name: string }
  | { type: 'custom'; name: string; description: string; inputSchema: JsonSchema }

export interface ModelOutputImage {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
  base64: string
}

export interface ModelFinal {
  content: string
  reasoning?: string
  providerState?: ProviderState
  toolCalls?: ModelToolCall[]
  toolCallsTruncated?: boolean
  images?: ModelOutputImage[]
  imageCount?: number
  imagesTruncated?: boolean
  usage?: { input?: number; output?: number; cachedInput?: number; cacheCreation?: number }
  stopReason?: string
  stopDetail?: string
  durationMs?: number
}

export interface ModelHandleApi {
  listProviders?(): Promise<unknown>
  listModels?(input: { providerId: string }): Promise<unknown>
  create(input: { providerId: string; model: string; name?: string; systemPrompt?: string; params?: Record<string, unknown> }): Promise<{ handle: string | { id?: string; handleId?: string; [key: string]: unknown } }>
  close?(input: { handleId: string }): Promise<{ ok: boolean }>
  start(input: {
    handleId: string
    messages: ModelMessage[]
    tools: ModelToolDefinition[]
    systemPrompt?: string
    params: Record<string, unknown>
  }): Promise<{ streamId: string }>
  read(input: { streamId: string; cursor?: unknown; maxEvents: number; waitMs: number }): Promise<{
    events: Array<Record<string, unknown>>
    cursor: unknown
    done: boolean
    status?: 'success' | 'error' | 'cancelled'
    final?: ModelFinal
    error?: { code?: string; message?: string; partialContent?: string }
  }>
  cancel(input: { streamId: string }): Promise<{ ok: boolean }>
}

export interface HostToolResult {
  status: 'success' | 'error' | 'partial'
  data?: unknown
  message?: string
  code?: string
  images?: ImageInput[]
  imagesTruncated?: boolean
  dataTruncated?: boolean
}

export interface Approval {
  id: string
  toolName?: string
  title?: string
  summary?: string
  details?: string
  argsPreview?: string
  sessionId?: string
  rememberablePatterns?: unknown[]
  rememberDisabledReason?: string
  [key: string]: unknown
}

export interface HostToolsApi {
  list(input: { includeSchema: true }): Promise<{ tools: Array<AppToolDefinition & { description?: string; permissionPolicy?: string; capabilities?: unknown }> }>
  execute(input: { name: string; arguments: Record<string, unknown>; sessionId: string; context?: Record<string, unknown>; timeoutMs: number }): Promise<HostToolResult>
  pending(input: { sessionId: string }): Promise<{ approval: Approval | null }>
  resolve(input: { requestId: string; choice: 'once' | 'always' | 'reject' }): Promise<{ ok: boolean }>
}

export interface Tokenizer {
  countInput(messages: ModelMessage[], context: { providerId: string; model: string }): number | Promise<number>
  countOutput?(final: ModelFinal, context: { providerId: string; model: string }): number | Promise<number>
}

export interface AgentLoopDependencies {
  model: ModelHandleApi
  hostTools?: HostToolsApi
  pluginTools?: PluginToolDefinition[]
  tokenizer?: Tokenizer
  onProgress?: (event: AgentLoopProgress) => void
}

export interface AgentLoopOptions {
  providerId: string
  modelName?: string
  model?: string
  pluginId?: string
  sessionId?: string
  handleName?: string
  systemPrompt?: string
  params?: Record<string, unknown>
  appTools?: AppToolDefinition[]
  pluginTools?: PluginToolDefinition[]
  maxTools?: number
  maxRounds?: number
  maxToolCalls?: number
  maxTokens?: number | null
  maxOutputTokens?: number
  approvalPollMs?: number
  toolTimeoutMs?: number
  context?: Record<string, unknown>
  onProgress?: (event: AgentLoopProgress) => void
  registry?: ToolRegistry
}

export interface ToolRegistry {
  readonly definitions: readonly ModelToolDefinition[]
  readonly routes: Map<string, unknown>
}

export interface AgentLoopMetrics {
  rounds: number
  toolCalls: number
  tokens: number | null
}

export interface AgentLoopApprovalState {
  state: 'idle' | 'pending' | 'resolving' | 'resolved' | 'rejected' | 'expired' | 'failed' | 'cancelled'
  approval: Approval | null
  choice: 'once' | 'always' | 'reject' | null
  error: string | null
}

export interface AgentLoopProgress {
  type: string
  metrics: AgentLoopMetrics
  approval: AgentLoopApprovalState
  [key: string]: unknown
}

export interface AgentLoopResult {
  status: 'success' | 'error' | 'cancelled' | 'limit'
  messages: ModelMessage[]
  final?: ModelFinal
  metrics: AgentLoopMetrics
  approval: AgentLoopApprovalState
  error?: { code: string; message: string }
}

export class AgentLoopError extends Error {
  readonly code: string
  readonly details: Readonly<Record<string, unknown>>
  constructor(code: string, message: string, details?: Record<string, unknown>)
}

export const AGENT_LOOP_DEFAULTS: Readonly<{
  maxTools: 14
  maxRounds: 4
  maxToolCalls: 64
  maxTokens: 32000
  maxOutputTokens: 2048
  approvalPollMs: 500
  toolTimeoutMs: 120000
}>

export function validateMessages(messages: unknown): ModelMessage[]
export function createToolRegistry(options?: { appTools?: AppToolDefinition[]; pluginTools?: PluginToolDefinition[]; maxTools?: number }): ToolRegistry
export function discoverToolRegistry(hostTools: HostToolsApi, pluginTools?: PluginToolDefinition[], options?: { maxTools?: number }): Promise<ToolRegistry>
export function createAgentLoop(dependencies: AgentLoopDependencies, options: AgentLoopOptions): {
  run(messages: ModelMessage[], options?: { systemPrompt?: string; params?: Record<string, unknown> }): Promise<AgentLoopResult>
  cancel(reason?: string): Promise<{ ok: boolean; streamCancelled?: boolean; state?: string }>
  resolveApproval(requestId: string, choice: 'once' | 'always' | 'reject'): Promise<{ ok: boolean; state: string }>
  getApprovalState(): AgentLoopApprovalState
  close(): Promise<{ ok: boolean }>
}
