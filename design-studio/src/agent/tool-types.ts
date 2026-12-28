export type DesignKind =
  | 'web'
  | 'app'
  | 'miniprogram'
  | 'tablet'
  | 'desktop'
  | 'embedded'
  | 'poster'
  | 'slides'
  | 'email'
  | 'resume'
  | 'document'
  | 'bigscreen'
  | 'diagram'
  | 'plugin'
  | 'framed'

export type IconSet = 'tabler' | 'phosphor'
export type IconWeight = 'outline' | 'filled' | 'regular' | 'bold' | 'fill'
export type MotionCategory =
  | 'mobile'
  | 'shop'
  | 'web'
  | 'chart'
  | 'embedded'
  | 'ai'
  | 'bg'
  | 'button'
  | 'input'
  | 'slider'
  | 'nav'
  | 'card'
  | 'gesture'
  | 'loading'
  | 'text'
export type CodeFramework = 'same' | 'react' | 'vue' | 'next' | 'html' | 'uniapp' | 'weapp' | 'flutter' | 'lvgl' | 'qml'
export type Orientation = 'landscape' | 'portrait' | 'square'
export type CaptureRegion = 'top' | 'bottom' | 'full'

export interface PreviewPageInput {
  target: string
  kind?: DesignKind
  size?: string
  devices?: string[]
  screens?: string[]
}

export interface ReadDesignChangesInput {
  targetKey: string
  from?: number
  limit?: number
}

export interface CheckDesignInput {
  screens?: string[]
  sizes?: string[]
  dark?: boolean
  click?: string
  images?: boolean
}

export interface LookDesignInput {
  screens?: string[]
  size?: string
  at?: CaptureRegion
  selector?: string
  dark?: boolean
  click?: string
}

export interface ExtractDesignSystemInput {
  sources: string[]
  name?: string
  default?: boolean
}

export interface SaveFrameInput {
  dir: string
}

export interface FindPhotosInput {
  query: string
  kind?: 'photo' | 'object' | 'texture' | 'art'
  dir?: string
  count?: number
  ratio?: Orientation
}

export interface FindIconsInput {
  query: string
  set?: IconSet
  weight?: IconWeight
  count?: number
}

export interface UseIconsInput {
  ids: string[]
  dir?: string
}

export interface FindComponentsInput {
  query?: string
  category?: MotionCategory
  needs?: 'css' | 'js'
  id?: string
  count?: number
}

export interface UseFontsInput {
  font: string
  var?: string
  file?: string
  dir?: string
}

export interface PickStyleInput {
  subject: string
  kind?: DesignKind
  count?: number
}

export interface HandoffDesignInput {
  framework?: CodeFramework
  dest?: string
  batch?: number
  screens?: string[]
}

export interface CompareDesignInput {
  url: string
  screen?: string
  state?: string
  size?: string
  at?: Exclude<CaptureRegion, 'full'>
  dark?: boolean
  whole?: boolean
}

export type DesignToolId =
  | 'preview_page'
  | 'read_design_changes'
  | 'check_design'
  | 'look_design'
  | 'extract_design_system'
  | 'save_frame'
  | 'find_photos'
  | 'find_icons'
  | 'use_icons'
  | 'find_components'
  | 'use_fonts'
  | 'pick_style'
  | 'handoff_design'
  | 'compare_design'

export interface TextToolOutput {
  text: string
}

export interface DesignToolError {
  code: string
  message: string
}

export type DesignToolCallStatus = 'ok' | 'invalid-input' | 'forbidden' | 'unavailable' | 'failed'

export type DesignToolCallResult<T> =
  | { ok: true; tool: DesignToolId; status: 'ok'; service: string; result?: T }
  | { ok: false; tool: DesignToolId; status: Exclude<DesignToolCallStatus, 'ok'>; service?: string; error: DesignToolError }

export interface ImageAttachmentReference {
  readonly id: string
}

export interface TextAndImagesToolOutput extends TextToolOutput {
  images?: ImageAttachmentReference[]
}

export interface PreviewPageOutput extends TextToolOutput {
  url?: string
  targetKey?: string
}

export interface DesignChangeEntry {
  readonly seq: number
  readonly kind: string
  readonly label: string
  readonly pageKeys: string[]
  readonly files: string[]
  readonly expectedHashes: Record<string, string>
  readonly settings: boolean
  readonly settingsFiles: string[]
  readonly scope: string
  readonly root: string
  readonly at: number
  readonly [key: string]: unknown
}

export interface ReadDesignChangesOutput {
  receipt?: string
  designId?: string
  targetKey?: string
  entries: DesignChangeEntry[]
  more: boolean
  files?: Record<string, unknown>
  settings?: Record<string, unknown>
  screens?: string[]
  display?: Record<string, unknown>
}
