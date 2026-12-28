/** 可在面板中选择的设计载体。ID 会原样写入 DesignRequest。 */
export type DesignCarrierId =
  | 'web-page'
  | 'mobile-app'
  | 'tablet-app'
  | 'desktop-app'
  | 'dashboard'
  | 'landing-page'
  | 'ecommerce'
  | 'admin-console'
  | 'design-system'
  | 'mobile-game'
  | 'social-post'
  | 'presentation'
  | 'poster'
  | 'email-template'
  | 'icon-set'
  | 'miniprogram'
  | 'embedded'
  | 'resume'
  | 'document'
  | 'bigscreen'
  | 'diagram'
  | 'dshplugin'
  | 'framed'

export interface DesignCarrierOption {
  readonly id: DesignCarrierId
  readonly label: string
  readonly hint: string
}

export const DESIGN_CARRIERS: readonly DesignCarrierOption[] = Object.freeze([
  { id: 'web-page', label: '网页 / Web', hint: '响应式网页与站点' },
  { id: 'mobile-app', label: '移动应用', hint: 'iOS / Android 界面' },
  { id: 'tablet-app', label: '平板应用', hint: '大屏触控布局' },
  { id: 'desktop-app', label: '桌面应用', hint: '桌面端工作流' },
  { id: 'dashboard', label: '数据看板', hint: '指标与运营面板' },
  { id: 'landing-page', label: '落地页', hint: '活动或产品推广页' },
  { id: 'ecommerce', label: '电商页面', hint: '商品、购物与结算' },
  { id: 'admin-console', label: '管理后台', hint: '配置与权限管理' },
  { id: 'design-system', label: '设计系统', hint: '组件与规范集合' },
  { id: 'mobile-game', label: '移动游戏', hint: '游戏 HUD 与页面' },
  { id: 'social-post', label: '社交内容', hint: '帖子、封面或分享图' },
  { id: 'presentation', label: '演示文稿', hint: '汇报与演讲页面' },
  { id: 'poster', label: '海报 / 印刷', hint: '海报与宣传物料' },
  { id: 'email-template', label: '邮件模板', hint: '营销或通知邮件' },
  { id: 'icon-set', label: '图标集合', hint: '图标与符号资产' },
  { id: 'miniprogram', label: '小程序', hint: '小程序页面与流程' },
  { id: 'embedded', label: '嵌入式屏幕', hint: '中控与设备操作界面' },
  { id: 'resume', label: '简历', hint: 'A4 个人简历' },
  { id: 'document', label: '单据与证书', hint: 'A4 报价单、发票与证书' },
  { id: 'bigscreen', label: '数据大屏', hint: '横向展示大屏' },
  { id: 'diagram', label: '路线图与导图', hint: '流程与结构示意' },
  { id: 'dshplugin', label: '插件界面', hint: '插件工作台与设置' },
  { id: 'framed', label: '自定义外壳', hint: '带设备框的界面' },
])

export type DesignStyleId =
  | 'modern-minimal'
  | 'editorial'
  | 'glass'
  | 'neo-brutalist'
  | 'industrial'
  | 'retro-future'
  | 'organic'
  | 'high-contrast'
  | 'brand-custom'

export interface DesignStyleOption {
  readonly id: DesignStyleId
  readonly label: string
}

export const DESIGN_STYLES: readonly DesignStyleOption[] = Object.freeze([
  { id: 'modern-minimal', label: '现代极简' },
  { id: 'editorial', label: '编辑风格' },
  { id: 'glass', label: '玻璃拟态' },
  { id: 'neo-brutalist', label: '新粗野主义' },
  { id: 'industrial', label: '工业系统' },
  { id: 'retro-future', label: '复古未来' },
  { id: 'organic', label: '有机自然' },
  { id: 'high-contrast', label: '高对比无障碍' },
  { id: 'brand-custom', label: '品牌定制' },
])

export type DesignSpecificationId = 'aicode' | 'material-3' | 'apple-hig' | 'tailwind' | 'custom'

export interface DesignSpecificationOption {
  readonly id: DesignSpecificationId
  readonly label: string
  readonly hint: string
}

export const DESIGN_SPECIFICATIONS: readonly DesignSpecificationOption[] = Object.freeze([
  { id: 'aicode', label: 'AiCode 默认规范', hint: '适配 AiCode 主题变量与交互约定' },
  { id: 'material-3', label: 'Material 3', hint: 'Android 与跨平台组件规范' },
  { id: 'apple-hig', label: 'Apple HIG', hint: 'Apple 平台人机界面指南' },
  { id: 'tailwind', label: 'Tailwind UI', hint: '原子化 CSS 与响应式约定' },
  { id: 'custom', label: '自定义规范', hint: '通过补充说明描述约束' },
])

export type DesignTemplateId = 'blank' | 'reference' | 'existing-page' | 'design-system' | 'marketing'

export interface DesignTemplateOption {
  readonly id: DesignTemplateId
  readonly label: string
  readonly hint: string
}

export const DESIGN_TEMPLATES: readonly DesignTemplateOption[] = Object.freeze([
  { id: 'blank', label: '空白起点', hint: '从信息架构和基础布局开始' },
  { id: 'reference', label: '参考图起点', hint: '优先还原参考图中的结构' },
  { id: 'existing-page', label: '现有页面延展', hint: '沿用现有页面的视觉语言' },
  { id: 'design-system', label: '设计系统起点', hint: '先建立可复用组件与令牌' },
  { id: 'marketing', label: '营销模板', hint: '从标题、卖点与行动按钮开始' },
])

export interface DesignSize {
  readonly width: number
  readonly height: number
}

/** 参考图只描述元数据，不携带 File、Blob 或宿主对象。 */
export interface DesignReferenceMetadata {
  readonly name: string
  readonly path?: string
  readonly mimeType?: string
  readonly width?: number
  readonly height?: number
  readonly sizeBytes?: number
}

export type DesignRequestMode = 'direct' | 'directions'

/** 面板提交给宿主的唯一结构化数据。保存路径按相对路径规范归一化。 */
export interface DesignRequest {
  readonly brief?: string
  readonly carrier: DesignCarrierId
  readonly size: DesignSize
  readonly style: DesignStyleId
  readonly specification: DesignSpecificationId
  readonly customSpecification?: string
  readonly reference?: DesignReferenceMetadata
  readonly saveLocation: string
  readonly template: DesignTemplateId
  readonly mode: DesignRequestMode
  readonly directionCount?: number
}

export type DesignRequestCallback = (request: DesignRequest) => void | Promise<void>
export type ReferencePickerCallback = () => DesignReferenceMetadata | null | Promise<DesignReferenceMetadata | null>
export type SystemBackHandlerRegistration = (handler: () => void) => void | (() => void)

/**
 * 面板不读取宿主 API；宿主只注入这些回调。所有副作用都从回调边界离开面板。
 * onPickReference 可由宿主打开系统相册或文件选择器并只返回元数据；面板不会访问 FileSystem、网络或全局状态。
 * registerSystemBackHandler 用于接收宿主导航栈的系统返回事件；返回的卸载回调用于 mount 清理。
 */
export interface DesignPanelContext {
  readonly onSubmit: DesignRequestCallback
  readonly onOpenSession?: () => Promise<void>
  readonly onOpenDesign?: () => Promise<void>
  readonly onBack?: () => void
  readonly onCancel?: () => void
  readonly onPickReference?: ReferencePickerCallback
  readonly registerSystemBackHandler?: SystemBackHandlerRegistration
}

export const DESIGN_SIZE_LIMITS = Object.freeze({ min: 1, max: 20000 })
export const DESIGN_PATH_MAX_LENGTH = 4096
