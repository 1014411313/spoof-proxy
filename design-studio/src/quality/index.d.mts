export type Severity = 'error' | 'warning' | 'info'

export declare const Severity: Readonly<{
  error: 'error'
  warning: 'warning'
  info: 'info'
}>

export interface Finding {
  code: string
  severity: Severity
  file: string
  message: string
  line?: number
}

export type MobileFindingCode =
  | 'mobile-viewport-missing'
  | 'mobile-landscape-size'
  | 'mobile-safe-area-missing'
  | 'mobile-narrow-adaptation-unknown'

export interface QualityBrowserResult {
  status: 'not-run' | 'passed' | 'failed'
  findings?: Finding[]
  message?: string
}

export interface QualityReport {
  root?: string
  kind?: string
  findings: Finding[]
  summary: {
    error: number
    warning: number
    info: number
    total: number
  }
  checkedFiles: number
  metrics: {
    bytes: number
    resources: number
  }
  browserCheck: QualityBrowserResult
}

export interface QualityBrowserAdapter {
  check(input: unknown): Promise<QualityBrowserResult>
}

export interface QualityLimits {
  maxFiles?: number
  maxFileBytes?: number
  maxTotalBytes?: number
  maxResources?: number
  maxPathDepth?: number
}

export interface StaticQualityInput {
  root?: string
  kind?: string
  files: Map<string, string | Uint8Array> | Record<string, string | Uint8Array> | Array<{
    path: string
    content: string | Uint8Array
  }>
  limits?: QualityLimits
}

export declare function checkStaticQuality(input: StaticQualityInput): QualityReport
export declare function formatQualityReport(report: QualityReport): string
export declare const qualityLimits: Readonly<{
  maxFiles: number
  maxFileBytes: number
  maxTotalBytes: number
  maxResources: number
  maxPathDepth: number
}>
