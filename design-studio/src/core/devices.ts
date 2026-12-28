import { coreError } from './errors'
import { minSide, sizeFits, type DesignKind } from './kinds'

export interface DevicePreset {
  readonly id: string
  readonly kind: DesignKind
  readonly size: string
}

export const DEVICE_PRESETS: readonly DevicePreset[] = Object.freeze([
  { id: 'devSmall', kind: 'app', size: '375x667' },
  { id: 'devPhone', kind: 'app', size: '390x844' },
  { id: 'szIp16', kind: 'app', size: '393x852' },
  { id: 'szIp16Pro', kind: 'app', size: '402x874' },
  { id: 'devLarge', kind: 'app', size: '430x932' },
  { id: 'szIp16Max', kind: 'app', size: '440x956' },
  { id: 'devCover', kind: 'app', size: '344x882' },
  { id: 'devInner', kind: 'tablet', size: '690x829' },
  { id: 'devWide', kind: 'tablet', size: '884x1104' },
  { id: 'devFlip', kind: 'app', size: '360x880' },
  { id: 'devPad', kind: 'tablet', size: '820x1180' },
  { id: 'devLandscape', kind: 'tablet', size: '1180x820' },
  { id: 'devLaptop', kind: 'desktop', size: '1280x800' },
  { id: 'devDesktop', kind: 'desktop', size: '1440x900' },
])

export const SIZE_SETS: Readonly<Partial<Record<DesignKind, readonly DevicePreset[]>>> = Object.freeze({
  web: [
    { id: 'szPhone', kind: 'app', size: '390x844' },
    { id: 'szTablet', kind: 'tablet', size: '820x1180' },
    { id: 'szDesktop', kind: 'web', size: '1440x900' },
  ],
  app: [
    { id: 'szSmall', kind: 'app', size: '375x667' },
    { id: 'szStd', kind: 'app', size: '390x844' },
    { id: 'szLarge', kind: 'app', size: '430x932' },
  ],
  miniprogram: [
    { id: 'szSmall', kind: 'miniprogram', size: '375x667' },
    { id: 'szStd', kind: 'miniprogram', size: '375x812' },
    { id: 'szLarge', kind: 'miniprogram', size: '414x896' },
  ],
  tablet: [
    { id: 'szSmall', kind: 'tablet', size: '744x1133' },
    { id: 'szStd', kind: 'tablet', size: '820x1180' },
    { id: 'szLarge', kind: 'tablet', size: '1032x1376' },
  ],
  desktop: [
    { id: 'szSmall', kind: 'desktop', size: '1024x680' },
    { id: 'szStd', kind: 'desktop', size: '1280x800' },
    { id: 'szLarge', kind: 'desktop', size: '1440x900' },
  ],
})

export const MAX_DEVICE_SIZES = 20
const CUSTOM_DEVICE_ID = 'szCustom'

export function validDeviceList(value: unknown, kind: DesignKind | string = 'web', max = MAX_DEVICE_SIZES): value is readonly string[] {
  return Array.isArray(value) && Number.isSafeInteger(max) && max >= 0 && value.length <= max && value.every((size) => typeof size === 'string' && sizeFits(size, kind))
}

export function deviceOptions(kind: DesignKind, selected: readonly string[] = []): readonly DevicePreset[] {
  const preferred = kind === 'web' ? 'web' : kind === 'miniprogram' ? 'app' : kind
  const list = DEVICE_PRESETS.slice().sort((left, right) => Number(right.kind === preferred) - Number(left.kind === preferred))
  for (const preset of SIZE_SETS[kind] ?? []) if (!list.some((item) => item.size === preset.size)) list.push(preset)
  for (const size of selected) {
    if (typeof size !== 'string' || !/^\d{2,4}x\d{2,4}$/.test(size) || !size.split('x').every((part) => {
      const value = Number(part)
      return Number.isSafeInteger(value) && value >= minSide(kind) && value <= 8000
    })) continue
    if (!list.some((preset) => preset.size === size)) list.push({ id: CUSTOM_DEVICE_ID, kind, size })
  }
  return list
}

export function normalizeDeviceSelection(input: unknown, kind: DesignKind, max = MAX_DEVICE_SIZES): readonly string[] {
  if (!Array.isArray(input)) throw coreError('invalid-schema', '设备尺寸必须是数组')
  if (input.length > max) throw coreError('too-large', `设备数量不能超过 ${max}`)
  const result: string[] = []
  for (const size of input) {
    if (typeof size !== 'string' || !sizeFits(size, kind)) throw coreError('invalid-size', `无效的设备画幅：${String(size)}`)
    if (!result.includes(size)) result.push(size)
  }
  return result
}
