export type HandoffTarget = 'react' | 'vue' | 'next' | 'html' | 'flutter' | 'uniapp' | 'weapp' | 'lvgl' | 'qml'

export interface HandoffShot {
  src?: string
  url?: string
  path?: string
  file?: string
  image?: string
  dataUrl?: string
  role?: string
  type?: string
  label?: string
  title?: string
  size?: { width: number; height: number }
  width?: number
  height?: number
  verified?: boolean
}

export interface HandoffFinding {
  id?: string
  key?: string
  description?: string
  message?: string
  label?: string
  text?: string
  area?: string
  region?: string
  location?: string
  severity?: string
  x?: number
  y?: number
  w?: number
  h?: number
  design?: string
  impl?: string
}

export interface HandoffScreen {
  id?: string
  key?: string
  name?: string
  title?: string
  label?: string
  sourcePath?: string
  file?: string
  path?: string
  source?: { path?: string }
  route?: string
  output?: { route?: string }
  screenshots?: HandoffShot[] | Record<string, HandoffShot | string> | string | Uint8Array | ArrayBuffer
  shots?: HandoffShot[] | Record<string, HandoffShot | string> | string | Uint8Array | ArrayBuffer
  images?: HandoffShot[] | Record<string, HandoffShot | string> | string | Uint8Array | ArrayBuffer
  referenceScreenshot?: string | HandoffShot
  referenceImage?: string | HandoffShot
  actualScreenshot?: string | HandoffShot
  implementationScreenshot?: string | HandoffShot
  resultImage?: string | HandoffShot
  differenceScreenshot?: string | HandoffShot
  differenceImage?: string | HandoffShot
  diffImage?: string | HandoffShot
  result?: HandoffComparison
  comparison?: HandoffComparison
  diff?: HandoffComparison
  status?: string
  threshold?: number
  verified?: boolean
  note?: string
}

export interface HandoffComparison {
  screenId?: string
  status?: string
  verified?: boolean
  buildAvailable?: boolean
  diffPercent?: number | string
  differencePercent?: number | string
  percentage?: number | string
  percent?: number | string
  pct?: number | string
  differenceRatio?: number
  diffRatio?: number
  ratio?: number
  score?: number
  similarity?: number
  threshold?: number
  referenceScreenshot?: string | HandoffShot
  referenceImage?: string | HandoffShot
  actualScreenshot?: string | HandoffShot
  implementationScreenshot?: string | HandoffShot
  resultImage?: string | HandoffShot
  screenshot?: string | HandoffShot
  image?: string | HandoffShot
  jpg?: string | Uint8Array | ArrayBuffer
  diff?: HandoffComparison | string | Uint8Array | ArrayBuffer
  report?: HandoffComparison
  difference?: HandoffComparison | string | Uint8Array | ArrayBuffer
  reference?: string | HandoffShot
  actual?: string | HandoffShot
  pct?: number | string
  differenceScreenshot?: string | HandoffShot
  differenceImage?: string | HandoffShot
  diffImage?: string | HandoffShot
  findings?: HandoffFinding[]
  differences?: HandoffFinding[]
  boxes?: HandoffFinding[]
  note?: string
  message?: string
  error?: string
  [key: string]: unknown
}

export interface HandoffDocument {
  title?: string
  project?: {
    target?: HandoffTarget
    name?: string
    destination?: string
    detectedFramework?: string
  }
  design?: {
    kind?: string
    size?: { width: number; height: number }
  }
  screens?: HandoffScreen[]
  rows?: HandoffScreen[]
  screenResults?: HandoffComparison[] | Record<string, HandoffComparison>
  comparisons?: HandoffComparison[] | Record<string, HandoffComparison>
  results?: HandoffComparison[] | Record<string, HandoffComparison>
  [key: string]: unknown
}

export interface HandoffActionPayload {
  action: 'generate' | 'compare' | 'compare-screen'
  target: HandoffTarget
  framework: HandoffTarget
  directory: string
  destination: string
  dest: string
  projectName: string
  screenId: string | null
  screen: { id: string; title: string; sourcePath: string; route: string } | null
  screens: Array<{ id: string; title: string; sourcePath: string; route: string }>
  screenIds: string[]
}

export type HandoffActionCallback = (payload: HandoffActionPayload) => unknown | Promise<unknown>

export interface HandoffUIContext {
  workspace?: string
  contextKey?: string
  sessionId?: string
  visible?: boolean
  title?: string
  target?: HandoffTarget | string
  framework?: HandoffTarget | string
  directory?: string
  destination?: string
  dest?: string
  projectName?: string
  kind?: string
  size?: { width: number; height: number }
  design?: { kind?: string; size?: { width: number; height: number } }
  screens?: HandoffScreen[]
  rows?: HandoffScreen[]
  results?: HandoffComparison[] | Record<string, HandoffComparison>
  comparisons?: HandoffComparison[] | Record<string, HandoffComparison>
  directories?: string[]
  recentDirectories?: string[]
  threshold?: number
  buildAvailable?: boolean
  environment?: { buildAvailable?: boolean; available?: boolean; label?: string; name?: string }
  getExportScreens?: () => Array<{ id: string; title?: string; width: number; height: number }> | Promise<Array<{ id: string; title?: string; width: number; height: number }>>
  renderPreviewPng?: (screenId: string, signal?: AbortSignal) => string | Promise<string>
  aicode?: { context?: () => { workspace?: string; contextKey?: string; sessionId?: string; visible?: boolean } | Promise<{ workspace?: string; contextKey?: string; sessionId?: string; visible?: boolean }> }
  handoff?: HandoffDocument
  handoffDocument?: HandoffDocument
  document?: HandoffDocument
  data?: Record<string, unknown>
  state?: Record<string, unknown>
  onGenerate?: HandoffActionCallback
  generate?: HandoffActionCallback
  generateHandoff?: HandoffActionCallback
  onGenerateHandoff?: HandoffActionCallback
  generateCallback?: HandoffActionCallback
  onCompare?: HandoffActionCallback
  compare?: HandoffActionCallback
  compareScreen?: HandoffActionCallback
  compareScreens?: HandoffActionCallback
  onCompareScreen?: HandoffActionCallback
  compareCallback?: HandoffActionCallback
  onChange?: (value: HandoffActionPayload & { field: 'target' | 'directory' }) => void
  onStateChange?: (value: HandoffActionPayload & { field: 'target' | 'directory' }) => void
  change?: (value: HandoffActionPayload & { field: 'target' | 'directory' }) => void
  callbacks?: Record<string, unknown>
  actions?: Record<string, unknown>
  handlers?: Record<string, unknown>
}

export interface HandoffTargetOption {
  id: HandoffTarget
  label: string
  detail: string
  tone: string
}

export declare function mount(root: Element | string, context?: HandoffUIContext): () => void
export declare const FRAMEWORK_OPTIONS: readonly HandoffTargetOption[]
export default mount
