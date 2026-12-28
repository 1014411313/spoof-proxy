export interface StrictPreviewFinding {
  readonly code: string
  readonly element: string | null
  readonly attribute: string | null
  readonly action: 'removed' | 'disabled' | 'truncated'
}

export interface StrictPreviewOptions {
  mode?: 'sanitize' | 'reject'
  maxHtmlBytes?: number
  maxFindings?: number
}

export interface StrictPreviewIsolation {
  readonly required: 'sandboxed-iframe'
  readonly scriptsAllowed: false
  readonly parentDomExecution: false
}

export interface StrictPreviewResult {
  readonly ok: boolean
  readonly blocked: boolean
  readonly mode: 'sanitize' | 'reject'
  readonly findings: readonly StrictPreviewFinding[]
  readonly safeHtml: string | null
  readonly previewHtml: string | null
  readonly inputBytes: number
  readonly isolation: StrictPreviewIsolation
}

export declare const STRICT_PREVIEW_LIMITS: Readonly<{
  maxHtmlBytes: number
  maxFindings: number
}>

export declare const STRICT_PREVIEW_POLICY: Readonly<{
  scripts: 'remove-subtree'
  eventHandlers: 'remove-attributes'
  externalRequests: 'remove-attributes-and-css'
  dangerousUrls: 'remove-attributes'
  navigation: 'remove-destinations-and-downloads'
  embeddedDocuments: 'remove-subtree'
  forms: 'remove-submission-and-disable-controls'
  parentDomExecution: 'never'
  userHtmlAsInstructions: 'never'
}>

export declare class StrictPreviewError extends Error {
  readonly code: string
  readonly details: Readonly<Record<string, unknown>>
  constructor(code: string, message: string, details?: Record<string, unknown>)
}

export declare function createStrictPreview(source: string, options?: StrictPreviewOptions): StrictPreviewResult
export declare function isSafeInlineBitmap(value: unknown): boolean
export declare const sanitizeStrictPreviewHtml: typeof createStrictPreview
export declare const inspectStrictPreviewHtml: typeof createStrictPreview
