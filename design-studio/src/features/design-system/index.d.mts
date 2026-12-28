export type TokenGroupId = 'colors' | 'fonts' | 'sizes' | 'spacing' | 'radii' | 'shadows'
export type TokenKind = 'color' | 'css' | 'number' | 'shadow'

export interface TokenGroupDefinition {
  readonly id: TokenGroupId
  readonly label: string
  readonly kind: TokenKind
  readonly keys: readonly string[]
  readonly labels: Readonly<Record<string, string>>
}

export interface DesignTokens {
  colors: Record<'bg' | 'surface' | 'surface2' | 'text' | 'muted' | 'primary' | 'accent' | 'line' | 'success' | 'warning' | 'danger', string>
  fonts: Record<'sans' | 'display' | 'mono', string>
  sizes: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | '4xl', string>
  spacing: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | '4xl', string>
  radii: Record<'sm' | 'md' | 'lg' | 'xl' | 'full', string>
  shadows: Record<'sm' | 'md' | 'lg', string>
}

export interface TokenValidationError {
  path: string
  message: string
}

export interface TokenValidationResult {
  ok: boolean
  value: DesignTokens
  errors: TokenValidationError[]
}

export interface DesignSystemRecord {
  id: string
  name: string
  description?: string
  tokens: DesignTokens
  default?: boolean
  source?: string
  updatedAt?: number
  [key: string]: unknown
}

export interface DesignComponentRecord {
  id: string
  name: string
  description?: string
  usage?: string
  category?: string
  source?: string
  disabled?: boolean
}

export interface DesignSystemState {
  status?: 'loading' | 'error' | 'ready' | string
  error?: unknown
  tokens?: unknown
  savedTokens?: unknown
  initialTokens?: unknown
  baselineTokens?: unknown
  originalTokens?: unknown
  systems?: unknown
  designSystems?: unknown
  guidelines?: unknown
  rules?: unknown
  guidelinesText?: unknown
  components?: unknown
  componentList?: unknown
  selectedSystemId?: string
  activeSystemId?: string
  defaultSystemId?: string
  [key: string]: unknown
}

export interface DesignSystemActionPayload {
  action: string
  group?: TokenGroupId
  key?: string
  value?: string
  previousValue?: string
  cssVariable?: string
  count?: number
  name?: string
  description?: string
  rules?: string
  text?: string
  id?: string
  tokens?: DesignTokens
  system?: DesignSystemRecord
  component?: DesignComponentRecord
  components?: DesignComponentRecord[]
  [key: string]: unknown
}

export type DesignSystemCallbackResult = void | {
  tokens?: unknown
  system?: unknown
  systems?: unknown
  [key: string]: unknown
}

export type DesignSystemCallback = (payload: DesignSystemActionPayload) => DesignSystemCallbackResult | Promise<DesignSystemCallbackResult>

export interface DesignSystemCallbacks {
  onTokenChange?: DesignSystemCallback
  onSaveToken?: DesignSystemCallback
  onRestoreToken?: DesignSystemCallback
  onRestoreAll?: DesignSystemCallback
  onApplySystem?: DesignSystemCallback
  onCreateSystem?: DesignSystemCallback
  onCopySystem?: DesignSystemCallback
  onRules?: DesignSystemCallback
  onComponents?: DesignSystemCallback
  onSelectComponent?: DesignSystemCallback
  getComponents?: DesignSystemCallback
  onLoadComponents?: DesignSystemCallback
  [key: string]: ((payload: DesignSystemActionPayload) => unknown) | undefined
}

export interface DesignSystemContext extends DesignSystemState, DesignSystemCallbacks {
  state?: DesignSystemState
  callbacks?: DesignSystemCallbacks
  getState?: () => DesignSystemState | unknown
  subscribe?: (listener: (next: DesignSystemState | unknown) => void) => void | (() => void)
  [key: string]: unknown
}

export declare const TOKEN_GROUPS: readonly TokenGroupDefinition[]
export declare const DEFAULT_TOKENS: Readonly<DesignTokens>
export declare const STYLE_TEXT: string
export declare function validateCssValue(value: unknown, fallback?: string): string
export declare function validateColor(value: unknown): string | null
export declare function validateNumber(value: unknown, options?: { min?: number; max?: number; units?: RegExp }): string | null
export declare function validateTokens(input: unknown): TokenValidationResult
export declare function isValidTokens(input: unknown): boolean
export declare function normalizeTokens(input: unknown): DesignTokens
export declare function tokenCssName(group: string, key: string): string
export declare function tokensToCss(tokens: unknown): string
export declare function injectTokens(target: { style?: CSSStyleDeclaration } | CSSStyleDeclaration, tokens: unknown): CSSStyleDeclaration
export declare function mount(root: { appendChild(node: unknown): unknown; ownerDocument?: Document }, context?: DesignSystemContext): () => void
