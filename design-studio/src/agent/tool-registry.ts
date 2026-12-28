import type {
  CheckDesignInput,
  CompareDesignInput,
  DesignToolCallResult,
  DesignToolId,
  ExtractDesignSystemInput,
  FindComponentsInput,
  FindIconsInput,
  FindPhotosInput,
  HandoffDesignInput,
  LookDesignInput,
  PickStyleInput,
  PreviewPageInput,
  ReadDesignChangesInput,
  SaveFrameInput,
  TextAndImagesToolOutput,
  TextToolOutput,
  UseFontsInput,
  UseIconsInput,
  PreviewPageOutput,
  ReadDesignChangesOutput,
} from './tool-types'

export type ToolInput =
  | PreviewPageInput
  | ReadDesignChangesInput
  | CheckDesignInput
  | LookDesignInput
  | ExtractDesignSystemInput
  | SaveFrameInput
  | FindPhotosInput
  | FindIconsInput
  | UseIconsInput
  | FindComponentsInput
  | UseFontsInput
  | PickStyleInput
  | HandoffDesignInput
  | CompareDesignInput

export type ToolPayload = TextToolOutput | TextAndImagesToolOutput | PreviewPageOutput | ReadDesignChangesOutput
export type ToolOutput = DesignToolCallResult<ToolPayload>

export interface ToolContract<I extends ToolInput = ToolInput, O extends ToolOutput = ToolOutput> {
  readonly id: DesignToolId
  readonly handler: `tools.${DesignToolId}`
  readonly availability: 'offline' | 'paired-service'
  readonly title: Readonly<{ default: string; 'zh-CN': string }>
  readonly description: Readonly<{ default: string; 'zh-CN': string }>
  readonly inputSchema: string
  readonly outputSchema: string
  readonly inputType: string
  readonly outputType: string
  readonly __inputType?: I
  readonly __outputType?: O
}

type ContractDefinition<I extends ToolInput, O extends ToolOutput> = Omit<ToolContract<I, O>, '__inputType' | '__outputType'>

const contract = <I extends ToolInput, O extends ToolOutput>(definition: ContractDefinition<I, O>): ToolContract<I, O> => Object.freeze(definition)

const text = 'schemas/agent'
const input = (id: string) => `${text}/${id}.input.json`
const output = (id: string) => `${text}/${id}.output.json`
const title = (defaultTitle: string, zh: string) => ({ default: defaultTitle, 'zh-CN': zh })
const description = (defaultDescription: string, zh: string) => ({ default: defaultDescription, 'zh-CN': zh })

export const TOOL_CONTRACTS = Object.freeze([
  contract<PreviewPageInput, DesignToolCallResult<PreviewPageOutput>>({
    id: 'preview_page', handler: 'tools.preview_page', availability: 'paired-service',
    title: title('Preview design', '预览设计'),
    description: description('Preview static HTML in the connected mobile workbench. Before calling from chat, briefly remind the user to switch back to the built-in browser workbench and keep it in the foreground. Preview waits only briefly if the browser is hidden. Set target to the absolute path of a workspace HTML file or directory with an index page, not a URL. This tool never launches the browser or grants permission.', '在已连接的手机工作台静态预览本地 HTML。从聊天调用前，先简短提醒用户切回内置浏览器工作台并保持在前台。浏览器隐藏时，预览只会短暂等候。target 填工作区内的绝对路径（HTML 文件或含 index.html/index.htm 的目录），不接受网址。工具不会自动打开浏览器或授权。'),
    inputSchema: input('preview_page'), outputSchema: output('preview_page'), inputType: 'PreviewPageInput', outputType: 'DesignToolCallResult<PreviewPageOutput>',
  }),
  contract<ReadDesignChangesInput, DesignToolCallResult<ReadDesignChangesOutput>>({
    id: 'read_design_changes', handler: 'tools.read_design_changes', availability: 'paired-service',
    title: title('Read design changes', '读取设计变更'),
    description: description('Use the targetKey from preview_page to read summaries of successful saves for that page in this mobile workbench session. Returns unread entries unless from specifies a starting sequence number. Returned entries are marked as read.', '用 preview_page 提供的 targetKey 查看本次手机工作台会话中该页已保存的变更摘要。默认返回未读项，也可用 from 指定起始序号；返回的条目标为已读。'),
    inputSchema: input('read_design_changes'), outputSchema: output('read_design_changes'), inputType: 'ReadDesignChangesInput', outputType: 'DesignToolCallResult<ReadDesignChangesOutput>',
  }),
  contract<CheckDesignInput, DesignToolCallResult<TextAndImagesToolOutput>>({
    id: 'check_design', handler: 'tools.check_design', availability: 'paired-service',
    title: title('Check design', '检查设计'),
    description: description('Check sanitized HTML and measure static layouts of loaded screens in the connected mobile workbench. Unmeasured views are not passes. For severe issues, open any temporary PNG paths with viewImage before the service stops.', '在已连接的手机工作台检查已载入的安全 HTML 快照，测量静态布局。未测视口不算通过。严重问题若附 PNG 临时路径，请在服务停止前用 viewImage 查看。'),
    inputSchema: input('check_design'), outputSchema: output('check_design'), inputType: 'CheckDesignInput', outputType: 'DesignToolCallResult<TextAndImagesToolOutput>',
  }),
  contract<LookDesignInput, DesignToolCallResult<TextAndImagesToolOutput>>({
    id: 'look_design', handler: 'tools.look_design', availability: 'paired-service',
    title: title('Look at design', '查看设计'),
    description: description('Render up to three static top-of-page viewports from loaded screens in the connected mobile workbench, not chat or live interactions. Open the temporary PNG paths with viewImage before the service stops.', '在已连接的手机工作台渲染已载入页面的顶部静态视口，最多 3 张，不截取聊天或试用内容。请在服务停止前用 viewImage 查看返回的 PNG 临时路径。'),
    inputSchema: input('look_design'), outputSchema: output('look_design'), inputType: 'LookDesignInput', outputType: 'DesignToolCallResult<TextAndImagesToolOutput>',
  }),
  contract<ExtractDesignSystemInput, DesignToolCallResult<TextAndImagesToolOutput>>({
    id: 'extract_design_system', handler: 'tools.extract_design_system', availability: 'paired-service',
    title: title('Extract design guidelines', '提取设计规范'),
    description: description('Read CSS variables and color declarations from local HTML in the connected mobile workbench. Supply 1–5 absolute workspace paths in sources. Does not visit websites, write files or change defaults.', '在已连接的手机工作台从本地 HTML 只读提取 CSS 变量和颜色声明。sources 填当前工作区内 1–5 个绝对路径；不访问外站、不写文件、不修改默认设计规范。'),
    inputSchema: input('extract_design_system'), outputSchema: output('extract_design_system'), inputType: 'ExtractDesignSystemInput', outputType: 'DesignToolCallResult<TextAndImagesToolOutput>',
  }),
  contract<SaveFrameInput, DesignToolCallResult<TextAndImagesToolOutput>>({
    id: 'save_frame', handler: 'tools.save_frame', availability: 'paired-service',
    title: title('Save frame', '保存外壳'),
    description: description('Submit a frame directory for review in the connected mobile workbench. Set dir to an absolute workspace path. Keep the workbench in the foreground. Saving requires explicit user confirmation. Opening the panel does not mean the frame was saved.', '在已连接的手机工作台提交画框目录供核对，dir 填当前工作区内的绝对路径。工作台须保持在前台，保存需用户手动确认。打开面板不代表已保存。'),
    inputSchema: input('save_frame'), outputSchema: output('save_frame'), inputType: 'SaveFrameInput', outputType: 'DesignToolCallResult<TextAndImagesToolOutput>',
  }),
  contract<FindPhotosInput, DesignToolCallResult<TextToolOutput>>({
    id: 'find_photos', handler: 'tools.find_photos', availability: 'offline',
    title: title('Find photos', '查找图片'),
    description: description('Search 64 AI-generated examples by OrderG-X (CC0 1.0), not real photographs. View offline thumbnails in Assets or Gallery. This tool returns text only, not images or file paths.', '搜索 OrderG-X 用 AI 生成的 64 张示例图（CC0 1.0），不是实拍照片。可在「素材」或「图库」看离线缩略图。助手只返回文字记录，不提供图片或图片路径。'),
    inputSchema: input('find_photos'), outputSchema: output('find_photos'), inputType: 'FindPhotosInput', outputType: 'DesignToolCallResult<TextToolOutput>',
  }),
  contract<FindIconsInput, DesignToolCallResult<TextToolOutput>>({
    id: 'find_icons', handler: 'tools.find_icons', availability: 'offline',
    title: title('Find icons', '查找图标'),
    description: description('Search 1,506 Tabler and Phosphor icons offline by Chinese or English keywords. Preview them in Assets. This tool returns text records without file paths.', '用中英文关键词离线搜索 1506 个 Tabler 和 Phosphor 图标。可在「素材」看预览。助手只返回文字记录，不提供图标文件路径。'),
    inputSchema: input('find_icons'), outputSchema: output('find_icons'), inputType: 'FindIconsInput', outputType: 'DesignToolCallResult<TextToolOutput>',
  }),
  contract<UseIconsInput, DesignToolCallResult<TextToolOutput>>({
    id: 'use_icons', handler: 'tools.use_icons', availability: 'offline',
    title: title('Use icons', '应用图标'),
    description: description('Return inline SVG source for selected icons that are bundled in the offline catalog. This tool does not write to a workspace directory.', '返回随包离线目录中已内嵌图标的 SVG 源码；此工具不会写入工作区目录。'),
    inputSchema: input('use_icons'), outputSchema: output('use_icons'), inputType: 'UseIconsInput', outputType: 'DesignToolCallResult<TextToolOutput>',
  }),
  contract<FindComponentsInput, DesignToolCallResult<TextToolOutput>>({
    id: 'find_components', handler: 'tools.find_components', availability: 'offline',
    title: title('Find components', '查找组件'),
    description: description('Search reusable interaction and motion components, or retrieve a compact source snippet by id.', '搜索可复用的交互与动效组件，或按 id 获取精简源码片段。'),
    inputSchema: input('find_components'), outputSchema: output('find_components'), inputType: 'FindComponentsInput', outputType: 'DesignToolCallResult<TextToolOutput>',
  }),
  contract<UseFontsInput, DesignToolCallResult<TextToolOutput>>({
    id: 'use_fonts', handler: 'tools.use_fonts', availability: 'offline',
    title: title('Use fonts', '应用字体'),
    description: description('Match a font by its exact name or ID in the offline catalog and return copyable CSS. No files are installed or written.', '按字体名称或 ID 精确匹配离线目录，返回可复制的 CSS。使用设备已有字体，不安装字体或写入文件。'),
    inputSchema: input('use_fonts'), outputSchema: output('use_fonts'), inputType: 'UseFontsInput', outputType: 'DesignToolCallResult<TextToolOutput>',
  }),
  contract<PickStyleInput, DesignToolCallResult<TextToolOutput>>({
    id: 'pick_style', handler: 'tools.pick_style', availability: 'offline',
    title: title('Pick a style', '选择风格'),
    description: description('Suggest visual directions from a design subject when an original style has not been decided.', '在尚未确定原创风格时，根据设计题材提供视觉方向灵感。'),
    inputSchema: input('pick_style'), outputSchema: output('pick_style'), inputType: 'PickStyleInput', outputType: 'DesignToolCallResult<TextToolOutput>',
  }),
  contract<HandoffDesignInput, DesignToolCallResult<TextToolOutput>>({
    id: 'handoff_design', handler: 'tools.handoff_design', availability: 'paired-service',
    title: title('Handoff design', '交接设计'),
    description: description('List loaded screens for handoff in the connected mobile workbench. Keep the workbench in the foreground. Exporting a handoff ZIP requires explicit user confirmation. The list is not proof of export, and no framework code is generated.', '在已连接的手机工作台按批列出已载入的设计屏。工作台须保持在前台，导出交接 ZIP 需用户手动确认。列出清单不代表已导出，也不生成目标框架代码。'),
    inputSchema: input('handoff_design'), outputSchema: output('handoff_design'), inputType: 'HandoffDesignInput', outputType: 'DesignToolCallResult<TextToolOutput>',
  }),
  contract<CompareDesignInput, DesignToolCallResult<TextAndImagesToolOutput>>({
    id: 'compare_design', handler: 'tools.compare_design', availability: 'paired-service',
    title: title('Compare design', '比对设计'),
    description: description('Compare a loaded design with local HTML in the connected mobile workbench, pixel by pixel across the entire static viewport at the top of each page. Set url to an absolute workspace path. If a temporary difference PNG is returned, open its path with viewImage before the service stops.', '在已连接的手机工作台逐像素比对已载入的设计与本地 HTML，仅比较页面顶部的完整静态视口。url 填当前工作区内的绝对路径。若返回差异图 PNG 临时路径，请在服务停止前用 viewImage 查看。'),
    inputSchema: input('compare_design'), outputSchema: output('compare_design'), inputType: 'CompareDesignInput', outputType: 'DesignToolCallResult<TextAndImagesToolOutput>',
  }),
] as const)

export type ToolId = typeof TOOL_CONTRACTS[number]['id']
export const TOOL_CONTRACT_BY_ID: Readonly<Record<ToolId, (typeof TOOL_CONTRACTS)[number]>> = Object.freeze(
  Object.fromEntries(TOOL_CONTRACTS.map((tool) => [tool.id, tool])) as Record<ToolId, (typeof TOOL_CONTRACTS)[number]>,
)

export const TOOL_COUNT = TOOL_CONTRACTS.length
