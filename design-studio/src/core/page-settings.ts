import { coreError, err, ok, type ParseResult } from './errors'
import { validDeviceList } from './devices'
import { utf8ByteLength } from './fs-adapter'
import { isDesignKind, sizeFits, type DesignKind } from './kinds'

export const PAGE_SETTINGS_FORMAT = 'dsh-design-studio/page-settings@1'
export const MAX_PAGE_SETTINGS_BYTES = 512 * 1024
export const MAX_SCREENS = 300
export const MAX_DEVICES = 20

export interface PageSpec {
  readonly kind: DesignKind
  readonly size: string
}

export interface PageSetting {
  readonly original: PageSpec
  readonly current?: PageSpec
  readonly followSource?: boolean
}

export interface PageSettings {
  readonly screens: Readonly<Record<string, PageSetting>>
  readonly devices?: readonly string[]
}

interface MutablePageSettings {
  screens: Record<string, PageSetting>
  devices?: readonly string[]
}

export interface StoredPageSettings extends PageSettings {
  readonly format: typeof PAGE_SETTINGS_FORMAT
}

export interface PageSettingsPatch {
  readonly originals?: Readonly<Record<string, PageSpec>>
  readonly page?: string
  readonly current?: PageSpec
  readonly followSource?: boolean
  readonly expected?: PageSpec
  readonly devices?: readonly string[]
  readonly expectedDevices?: readonly string[]
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function validPageSpec(value: unknown): value is PageSpec {
  return plainObject(value) && isDesignKind(value.kind) && typeof value.size === 'string' && sizeFits(value.size, value.kind)
}

function copySpec(value: PageSpec): PageSpec {
  return { kind: value.kind, size: value.size }
}

export function validDevices(value: unknown): value is readonly string[] {
  return validDeviceList(value, 'web', MAX_DEVICES)
}

export function parsePageSettings(input: unknown, options: { readonly markedOnly?: boolean } = {}): ParseResult<PageSettings> {
  if (!plainObject(input)) return err(coreError('invalid-schema', '页面设置必须是对象'))
  const source = input
  const format = source.format
  if (options.markedOnly && format !== PAGE_SETTINGS_FORMAT) return err(coreError('invalid-schema', '页面设置格式标记不匹配'))
  if (format !== undefined && format !== PAGE_SETTINGS_FORMAT) return err(coreError('invalid-schema', '页面设置格式不匹配'))
  if (Object.keys(source).some((key) => !['format', 'screens', 'devices'].includes(key))) return err(coreError('invalid-schema', '页面设置包含未知字段'))
  if (source.screens === undefined && source.devices === undefined) return err(coreError('invalid-schema', '页面设置缺少 screens 或 devices'))
  if (source.screens !== undefined && !plainObject(source.screens)) return err(coreError('invalid-schema', 'screens 必须是对象'))
  const screens: Record<string, PageSetting> = {}
  const entries = Object.entries(source.screens ?? {})
  if (entries.length > MAX_SCREENS) return err(coreError('too-large', `页面数量不能超过 ${MAX_SCREENS}`, { max: MAX_SCREENS }))
  for (const [key, value] of entries) {
    if (!key || key.includes('/') || key.includes('\\') || key === '.' || key === '..') return err(coreError('invalid-schema', `页面键不安全：${key}`))
    if (!plainObject(value) || !validPageSpec(value.original)) return err(coreError('invalid-schema', `页面 ${key} 缺少有效 original`))
    if (value.current !== undefined && !validPageSpec(value.current)) return err(coreError('invalid-schema', `页面 ${key} 的 current 无效`))
    if (value.followSource !== undefined && typeof value.followSource !== 'boolean') return err(coreError('invalid-schema', `页面 ${key} 的 followSource 无效`))
    if (value.followSource === true && value.current !== undefined) return err(coreError('invalid-schema', `页面 ${key} 不能同时设置 current 和 followSource`))
    screens[key] = {
      original: copySpec(value.original),
      ...(value.current !== undefined ? { current: copySpec(value.current) } : {}),
      ...(value.followSource === true ? { followSource: true } : {}),
    }
  }
  if (source.devices !== undefined && !validDevices(source.devices)) return err(coreError('invalid-schema', 'devices 必须是最多 20 个有效画幅'))
  const devices = source.devices === undefined ? undefined : [...new Set(source.devices)]
  return ok({ screens, ...(devices ? { devices } : source.devices !== undefined ? { devices: [] } : {}) })
}

export function parsePageSettingsJson(text: unknown, options: { readonly maxBytes?: number; readonly markedOnly?: boolean } = {}): ParseResult<PageSettings> {
  if (typeof text !== 'string') return err(coreError('invalid-input', '页面设置 JSON 必须是字符串'))
  const maxBytes = options.maxBytes ?? MAX_PAGE_SETTINGS_BYTES
  if (utf8ByteLength(text) > maxBytes) return err(coreError('too-large', '页面设置文件过大', { maxBytes }))
  try {
    const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
    return parsePageSettings(value, options)
  } catch (error) {
    return err(coreError('invalid-json', `页面设置不是合法 JSON：${error instanceof Error ? error.message : String(error)}`))
  }
}

export function serializePageSettings(settings: PageSettings): ParseResult<string> {
  const parsed = parsePageSettings(settings)
  if (!parsed.ok) return parsed
  return ok(`${JSON.stringify({ ...parsed.value, format: PAGE_SETTINGS_FORMAT }, null, 2)}\n`)
}

export function portablePageSettings(settings: PageSettings, keys: readonly string[]): PageSettings {
  const screens: Record<string, PageSetting> = {}
  for (const key of keys) {
    const row = settings.screens[key]
    if (!row) continue
    screens[key] = {
      original: copySpec(row.original),
      ...(row.current ? { current: copySpec(row.current) } : row.followSource ? { followSource: true } : {}),
    }
  }
  return { screens, ...(settings.devices ? { devices: [...new Set(settings.devices)] } : {}) }
}

function sameSpec(a: PageSpec | undefined, b: PageSpec | undefined): boolean {
  return a?.kind === b?.kind && a?.size === b?.size
}

export function patchPageSettings(settings: PageSettings, keys: readonly string[], patch: PageSettingsPatch): ParseResult<PageSettings> {
  const current = parsePageSettings(settings)
  if (!current.ok) return current
  const next: MutablePageSettings = { screens: { ...current.value.screens }, ...(current.value.devices ? { devices: [...current.value.devices] } : {}) }
  for (const [key, original] of Object.entries(patch.originals ?? {})) {
    if (!keys.includes(key) || !validPageSpec(original)) return err(coreError('invalid-schema', `无效的页面或原始尺寸：${key}`))
    if (!next.screens[key]) next.screens[key] = { original: copySpec(original) }
  }
  if (patch.page !== undefined) {
    const row = next.screens[patch.page]
    if (!keys.includes(patch.page) || !row) return err(coreError('conflict', '这屏的原始设置还未就绪'))
    if (!validPageSpec(patch.current)) return err(coreError('invalid-schema', '无效的类型或尺寸'))
    const effective = row.current ?? row.original
    if (patch.expected && !sameSpec(effective, patch.expected)) return err(coreError('conflict', '页面设置已更新，请重新打开菜单'))
    next.screens[patch.page] = patch.followSource
      ? { original: row.original, followSource: true }
      : { original: row.original, current: copySpec(patch.current) }
  }
  if (patch.devices !== undefined) {
    if (patch.expectedDevices !== undefined && JSON.stringify(current.value.devices ?? []) !== JSON.stringify(patch.expectedDevices)) {
      return err(coreError('conflict', '设备组合已更新，请重新打开页面设置'))
    }
    if (!validDevices(patch.devices)) return err(coreError('invalid-schema', '无效的设备尺寸'))
    next.devices = [...new Set(patch.devices)]
  }
  return parsePageSettings(next)
}
