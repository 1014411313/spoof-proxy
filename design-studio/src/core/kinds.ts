import { CoreError, coreError, err, ok, type ParseResult } from './errors'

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
  | 'dshplugin'
  | 'framed'

export type CanvasSize = readonly [width: number, height: number]

export const KIND_SIZE: Readonly<Record<DesignKind, CanvasSize>> = Object.freeze({
  web: [1280, 800],
  app: [390, 844],
  miniprogram: [375, 812],
  tablet: [820, 1180],
  desktop: [1280, 800],
  embedded: [800, 480],
  poster: [1080, 1350],
  slides: [1280, 720],
  email: [640, 960],
  resume: [794, 1123],
  document: [794, 1123],
  bigscreen: [1920, 1080],
  diagram: [1600, 1000],
  dshplugin: [1280, 800],
  framed: [1280, 800],
})

export const KINDS: readonly DesignKind[] = Object.freeze(Object.keys(KIND_SIZE) as DesignKind[])
export const PAPER_KINDS: readonly DesignKind[] = Object.freeze(['resume', 'document'])

export const KIND_ALIASES: Readonly<Record<string, DesignKind>> = Object.freeze({
  website: 'web',
  site: 'web',
  page: 'web',
  landing: 'web',
  dashboard: 'web',
  phone: 'app',
  mobile: 'app',
  ios: 'app',
  android: 'app',
  mini: 'miniprogram',
  miniapp: 'miniprogram',
  weapp: 'miniprogram',
  wechat: 'miniprogram',
  小程序: 'miniprogram',
  pad: 'tablet',
  ipad: 'tablet',
  pc: 'desktop',
  electron: 'desktop',
  tauri: 'desktop',
  mac: 'desktop',
  macos: 'desktop',
  windows: 'desktop',
  win: 'desktop',
  桌面: 'desktop',
  桌面软件: 'desktop',
  hmi: 'embedded',
  mcu: 'embedded',
  stm32: 'embedded',
  lvgl: 'embedded',
  qml: 'embedded',
  qt: 'embedded',
  嵌入式: 'embedded',
  嵌入式屏幕: 'embedded',
  工控屏: 'embedded',
  中控屏: 'embedded',
  social: 'poster',
  image: 'poster',
  banner: 'poster',
  card: 'poster',
  flyer: 'poster',
  cover: 'poster',
  slide: 'slides',
  deck: 'slides',
  ppt: 'slides',
  presentation: 'slides',
  mail: 'email',
  newsletter: 'email',
  edm: 'email',
  cv: 'resume',
  'résumé': 'resume',
  简历: 'resume',
  履历: 'resume',
  个人简历: 'resume',
  documents: 'document',
  invoice: 'document',
  receipt: 'document',
  quote: 'document',
  quotation: 'document',
  certificate: 'document',
  'business card': 'document',
  单据: 'document',
  发票: 'document',
  收据: 'document',
  报价单: 'document',
  证书: 'document',
  奖状: 'document',
  合同: 'document',
  名片: 'document',
  单据证书: 'document',
  dataviz: 'bigscreen',
  datascreen: 'bigscreen',
  'data screen': 'bigscreen',
  'big screen': 'bigscreen',
  大屏: 'bigscreen',
  数据大屏: 'bigscreen',
  可视化大屏: 'bigscreen',
  驾驶舱: 'bigscreen',
  mindmap: 'diagram',
  'mind-map': 'diagram',
  roadmap: 'diagram',
  architecture: 'diagram',
  arch: 'diagram',
  flowchart: 'diagram',
  思维导图: 'diagram',
  导图: 'diagram',
  脑图: 'diagram',
  路线图: 'diagram',
  技术路线图: 'diagram',
  架构图: 'diagram',
  图表: 'diagram',
  路线图与导图: 'diagram',
  '路线图·导图': 'diagram',
  dsh: 'dshplugin',
  'dsh-plugin': 'dshplugin',
  dshplug: 'dshplugin',
  harness: 'dshplugin',
  dsh插件: 'dshplugin',
  'dsh 插件': 'dshplugin',
  frame: 'framed',
  外框: 'framed',
  自定外框: 'framed',
  套外框: 'framed',
  外壳: 'framed',
  自定义外壳: 'framed',
})

export const META_ALIASES: Readonly<Record<string, DesignKind>> = Object.freeze({
  phone: 'app', mobile: 'app', ios: 'app', android: 'app',
  mini: 'miniprogram', miniapp: 'miniprogram', weapp: 'miniprogram', wechat: 'miniprogram', 小程序: 'miniprogram',
  pad: 'tablet', ipad: 'tablet',
  pc: 'desktop', electron: 'desktop', tauri: 'desktop', mac: 'desktop', macos: 'desktop', windows: 'desktop', win: 'desktop', 桌面: 'desktop', 桌面软件: 'desktop',
  hmi: 'embedded', mcu: 'embedded', stm32: 'embedded', lvgl: 'embedded', qml: 'embedded', qt: 'embedded', 嵌入式: 'embedded', 嵌入式屏幕: 'embedded', 工控屏: 'embedded', 中控屏: 'embedded',
  social: 'poster', image: 'poster',
  slide: 'slides', deck: 'slides', ppt: 'slides',
  mail: 'email',
  cv: 'resume', 简历: 'resume', 履历: 'resume',
  invoice: 'document', receipt: 'document', quote: 'document', certificate: 'document',
  单据: 'document', 发票: 'document', 收据: 'document', 报价单: 'document', 证书: 'document', 奖状: 'document', 合同: 'document', 名片: 'document',
  dataviz: 'bigscreen', datascreen: 'bigscreen', 大屏: 'bigscreen', 数据大屏: 'bigscreen', 可视化大屏: 'bigscreen', 驾驶舱: 'bigscreen',
  mindmap: 'diagram', roadmap: 'diagram', architecture: 'diagram', flowchart: 'diagram', 思维导图: 'diagram', 导图: 'diagram', 路线图: 'diagram', 架构图: 'diagram', 图表: 'diagram', 路线图与导图: 'diagram', '路线图·导图': 'diagram',
  dsh: 'dshplugin', 'dsh-plugin': 'dshplugin', dsh插件: 'dshplugin',
  frame: 'framed', 外框: 'framed', 自定外框: 'framed', 套外框: 'framed', 外壳: 'framed', 自定义外壳: 'framed',
})

export function minSide(kind: DesignKind | string): number {
  return kind === 'embedded' ? 64 : 100
}

export function isDesignKind(value: unknown): value is DesignKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(KIND_SIZE, value)
}

export function parseKind(input: unknown, aliases: Readonly<Record<string, DesignKind>> = KIND_ALIASES): ParseResult<DesignKind> {
  if (typeof input !== 'string') return err(coreError('invalid-kind', '设计类型必须是字符串'))
  const value = input.trim().toLowerCase()
  if (!value) return err(coreError('invalid-kind', '设计类型不能为空'))
  if (isDesignKind(value)) return ok(value)
  const alias = aliases[value]
  return alias ? ok(alias) : err(coreError('invalid-kind', `不支持的设计类型：${input}`))
}

export function parseSize(input: unknown): ParseResult<string> {
  if (typeof input !== 'string' && typeof input !== 'number') return err(coreError('invalid-size', '画幅必须是 WxH 字符串'))
  const match = /^\s*(\d{2,5})\s*[x×*,]\s*(\d{2,5})\s*$/i.exec(String(input))
  if (!match) return err(coreError('invalid-size', `画幅格式不对：${String(input)}`))
  const width = Number(match[1])
  const height = Number(match[2])
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 64 || height < 64 || width > 8000 || height > 8000) {
    return err(coreError('invalid-size', `画幅超出范围：${String(input)}`))
  }
  return ok(`${width}x${height}`)
}

export function parseStrictSize(input: unknown, kind: DesignKind | string): ParseResult<string> {
  const parsed = parseSize(input)
  if (!parsed.ok) return parsed
  if (!sizeFits(parsed.value, kind)) {
    return err(coreError('invalid-size', `画幅不适合 ${kind}：${parsed.value}`, { kind, size: parsed.value }))
  }
  return parsed
}

export function sizeFits(input: unknown, kind: DesignKind | string): boolean {
  if (typeof input !== 'string') return false
  const match = /^(\d{2,5})x(\d{2,5})$/.exec(input)
  if (!match) return false
  const width = Number(match[1])
  const height = Number(match[2])
  const minimum = minSide(kind)
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width >= minimum && height >= minimum && width <= 8000 && height <= 8000
}

export function defaultCanvas(kind: DesignKind): CanvasSize {
  return KIND_SIZE[kind]
}

export function sizeTuple(size: string): CanvasSize {
  const match = /^(\d{2,5})x(\d{2,5})$/.exec(size)
  if (!match) throw new CoreError('invalid-size', `画幅格式不对：${size}`)
  return [Number(match[1]), Number(match[2])]
}
