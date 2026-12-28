export type DesignType = 'app' | 'miniprogram' | 'tablet' | 'web'
export type PageSettingsTheme = 'light' | 'dark' | 'system'
export type PageSettingsOrientation = 'portrait' | 'landscape'

export interface PageSettingsDevice {
  id: string
  name: string
  kind: 'phone' | 'tablet'
  orientation: PageSettingsOrientation
  width: number
  height: number
  source: 'preset' | 'custom' | 'external'
}

export interface PageSettingsSafeArea {
  enabled: boolean
  top: number
  bottom: number
  left: number
  right: number
}

export interface PageStateOption {
  id: string
  label: string
}

export interface PageSettingsValue {
  kind: DesignType
  designType: DesignType
  width: number
  height: number
  size: string
  orientation: PageSettingsOrientation
  safeArea: PageSettingsSafeArea
  safeAreaEnabled: boolean
  safeAreaInsets: Omit<PageSettingsSafeArea, 'enabled'>
  theme: PageSettingsTheme
  pageState: string
  states: PageStateOption[]
  devices: string[]
  selectedDeviceIds: string[]
  selectedDevices: PageSettingsDevice[]
  source: 'page-settings-ui'
}

export interface PageSettingsSnapshot {
  status?: 'loading' | 'ready' | 'error' | string
  error?: unknown
  settings?: Partial<PageSettingsValue> & Record<string, unknown>
  pageSettings?: Record<string, unknown>
  [key: string]: unknown
}

export interface PageSettingsUICallbackContext {
  source: 'page-settings-ui'
  dirty?: boolean
  restore?: boolean
  previous?: PageSettingsValue
  settings?: PageSettingsValue
}

export interface PageSettingsUIContext {
  title?: string
  subtitle?: string
  disabled?: boolean
  listenSystemBack?: boolean
  state?: PageSettingsSnapshot
  settings?: Record<string, unknown>
  pageSettings?: Record<string, unknown>
  original?: Record<string, unknown>
  originalSettings?: Record<string, unknown>
  initialSettings?: Record<string, unknown>
  pageKey?: string
  screenKey?: string
  getState?: () => PageSettingsSnapshot
  subscribe?: (listener: (state: PageSettingsSnapshot) => void) => void | (() => void) | { unsubscribe(): void } | { dispose(): void }
  registerSystemBackHandler?: (handler: (event?: Event) => boolean) => void | (() => void) | { unsubscribe(): void } | { dispose(): void }
  registerBackHandler?: PageSettingsUIContext['registerSystemBackHandler']
  onSave?: (settings: PageSettingsValue, context: PageSettingsUICallbackContext) => unknown | Promise<unknown>
  save?: PageSettingsUIContext['onSave']
  onSaveSettings?: PageSettingsUIContext['onSave']
  saveSettings?: PageSettingsUIContext['onSave']
  onSavePageSettings?: PageSettingsUIContext['onSave']
  onRestore?: (settings: PageSettingsValue, context: PageSettingsUICallbackContext) => unknown | Promise<unknown>
  restore?: PageSettingsUIContext['onRestore']
  onRestoreSettings?: PageSettingsUIContext['onRestore']
  restoreSettings?: PageSettingsUIContext['onRestore']
  onRestorePageSettings?: PageSettingsUIContext['onRestore']
  onChange?: (settings: PageSettingsValue, context: PageSettingsUICallbackContext) => unknown
  onSettingsChange?: PageSettingsUIContext['onChange']
  settingsChange?: PageSettingsUIContext['onChange']
  onSaved?: (settings: PageSettingsValue, context: PageSettingsUICallbackContext) => unknown
  afterSave?: PageSettingsUIContext['onSaved']
  onBack?: (context: PageSettingsUICallbackContext) => unknown | Promise<unknown>
  onClose?: PageSettingsUIContext['onBack']
  close?: PageSettingsUIContext['onBack']
  onCancel?: PageSettingsUIContext['onBack']
  onSystemBack?: PageSettingsUIContext['onBack']
  systemBack?: PageSettingsUIContext['onBack']
  onRetry?: (context: PageSettingsUICallbackContext) => unknown | Promise<unknown>
  retry?: PageSettingsUIContext['onRetry']
  callbacks?: Partial<PageSettingsUIContext>
}

export declare const PAGE_SETTINGS_LIMITS: Readonly<{ min: number; maxWidth: number; maxHeight: number; maxSafeInset: number; maxDevices: number; maxStates: number }>
export declare const DESIGN_TYPES: readonly Readonly<{ id: DesignType; label: string; shortLabel: string }>[]
export declare const PAGE_STATES: readonly Readonly<{ id: string; label: string }>[]
export declare const DEVICE_PRESETS: readonly Readonly<PageSettingsDevice>[]
export declare function validateDimensions(width: unknown, height: unknown): { valid: true; width: number; height: number; size: string; orientation: PageSettingsOrientation } | { valid: false; message: string }
export declare function parseSize(value: unknown): { valid: true; width: number; height: number; size: string; orientation: PageSettingsOrientation } | { valid: false; message: string }
export declare function validateSafeAreaInsets(value: unknown): { valid: true; top: number; bottom: number; left: number; right: number } | { valid: false; message: string; field?: string }
export declare function validateStateId(value: unknown): { valid: true; id: string } | { valid: false; message: string }
export declare function normalizePageSettings(value: unknown): Omit<PageSettingsValue, 'designType' | 'safeAreaEnabled' | 'safeAreaInsets' | 'selectedDevices' | 'source' | 'orientation'> & { size: string }
export declare function mount(root: Element | ShadowRoot, context?: PageSettingsUIContext): () => void
export default mount
