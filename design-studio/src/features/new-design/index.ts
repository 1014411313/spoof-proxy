import { PANEL_CSS } from './styles'
import {
  DESIGN_CARRIERS,
  DESIGN_PATH_MAX_LENGTH,
  DESIGN_SIZE_LIMITS,
  DESIGN_SPECIFICATIONS,
  DESIGN_STYLES,
  DESIGN_TEMPLATES,
  type DesignCarrierId,
  type DesignPanelContext,
  type DesignReferenceMetadata,
  type DesignRequest,
  type DesignRequestMode,
  type DesignSpecificationId,
  type DesignStyleId,
  type DesignTemplateId,
} from './types'

export * from './types'

const DEFAULT_CARRIER: DesignCarrierId = 'mobile-app'
const DEFAULT_SIZE: [number, number] = [393, 873]
const REFERENCE_PATH_MAX_LENGTH = DESIGN_PATH_MAX_LENGTH
const REFERENCE_NAME_MAX_LENGTH = 255
const MIME_TYPE_MAX_LENGTH = 127
const CUSTOM_SPECIFICATION_MAX_LENGTH = 1000
const MAX_BRIEF_LENGTH = 4000
const CARRIER_SIZES: Partial<Record<DesignCarrierId, [number, number]>> = {
  'web-page': [1280, 800], 'mobile-app': [393, 873], 'tablet-app': [820, 1180], 'desktop-app': [1280, 800],
  miniprogram: [375, 812], embedded: [800, 480], poster: [1080, 1350], presentation: [1280, 720],
  'email-template': [640, 960], resume: [794, 1123], document: [794, 1123], bigscreen: [1920, 1080],
  diagram: [1600, 1000], dshplugin: [1280, 800], framed: [1280, 800], 'mobile-game': [393, 873],
}
const DIRECTION_COUNT_MIN = 2
const DIRECTION_COUNT_MAX = 6

type ErrorMap = Record<string, string>

export interface DesignRequestValidation {
  readonly valid: boolean
  readonly request: DesignRequest | null
  readonly errors: Readonly<ErrorMap>
}

interface DesignRequestRecord {
  readonly [key: string]: unknown
}

function isRecord(value: unknown): value is DesignRequestRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

/**
 * 将用户填写的保存路径归一化为安全的相对路径。
 * 绝对路径、Windows 盘符、空片段和父级路径都会被拒绝，避免面板替宿主越权决定位置。
 */
export function normalizeDesignPath(value: unknown): string | null {
  const text = asTrimmedString(value)
  if (!text || text.length > DESIGN_PATH_MAX_LENGTH || /[\u0000-\u001f\u007f]/.test(text)) return null
  const normalized = text.replace(/\\/g, '/')
  if (/[<>:"|?*#]|%[0-9a-f]{2}/i.test(normalized)) return null
  const segments = normalized.split('/')
  if (segments.some((segment) => !segment.trim() || /^[.~]/.test(segment))) return null
  return segments.join('/') || null
}

function hasOption<T extends { readonly id: string }>(options: readonly T[], value: unknown): value is T['id'] {
  return typeof value === 'string' && options.some((option) => option.id === value)
}

function addStringError(errors: ErrorMap, field: string, value: unknown, label: string, maxLength: number, required = false): string {
  if (value === undefined || value === null) {
    if (required) errors[field] = `${label}不能为空。`
    return ''
  }
  if (typeof value !== 'string') {
    errors[field] = `${label}格式不正确。`
    return ''
  }
  const text = value.trim()
  if (required && !text) {
    errors[field] = `${label}不能为空。`
    return ''
  }
  if (text.length > maxLength) errors[field] = `${label}不能超过 ${maxLength} 个字符。`
  return text
}

function validateReference(value: unknown, errors: ErrorMap): DesignReferenceMetadata | undefined {
  if (value === undefined || value === null) return undefined
  if (!isRecord(value)) {
    errors.reference = '参考图信息有误，请检查后重试。'
    return undefined
  }

  const name = addStringError(errors, 'reference', value.name, '参考图名称', REFERENCE_NAME_MAX_LENGTH, true)
  const pathText = asTrimmedString(value.path)
  let path: string | undefined
  if (value.path !== undefined && value.path !== null && typeof value.path !== 'string') {
    errors.reference = '图片位置格式不正确。'
  } else if (pathText) {
    path = normalizeDesignPath(pathText) || undefined
    if (!path) errors.reference = '图片位置请填写项目内的有效相对位置。'
    else if (path.length > REFERENCE_PATH_MAX_LENGTH) errors.reference = `参考图路径不能超过 ${REFERENCE_PATH_MAX_LENGTH} 个字符。`
  }

  const mimeType = addStringError(errors, 'reference', value.mimeType, '图片格式（MIME）', MIME_TYPE_MAX_LENGTH)
  const metadata: { name: string; path?: string; mimeType?: string; width?: number; height?: number; sizeBytes?: number } = { name }
  if (path) metadata.path = path
  if (mimeType) metadata.mimeType = mimeType

  for (const field of ['width', 'height'] as const) {
    const raw = value[field]
    if (raw === undefined || raw === null || raw === '') continue
    if (!isIntegerInRange(raw, DESIGN_SIZE_LIMITS.min, DESIGN_SIZE_LIMITS.max)) {
      errors.reference = `参考图${field === 'width' ? '宽度' : '高度'}必须是 ${DESIGN_SIZE_LIMITS.min}–${DESIGN_SIZE_LIMITS.max} 的整数。`
    } else {
      ;(metadata as { width?: number; height?: number })[field] = raw
    }
  }
  if (value.sizeBytes !== undefined && value.sizeBytes !== null && value.sizeBytes !== '') {
    if (!isIntegerInRange(value.sizeBytes, 0, Number.MAX_SAFE_INTEGER)) errors.reference = '图片文件大小请填写非负整数。'
    else metadata.sizeBytes = value.sizeBytes
  }
  return metadata
}

/**
 * 校验并规范化结构化设计请求。DOM 面板和宿主都可复用这份无副作用校验。
 */
export function validateDesignRequest(input: unknown): DesignRequestValidation {
  const errors: ErrorMap = {}
  if (!isRecord(input)) return { valid: false, request: null, errors: { form: '设计请求格式不正确。' } }
  const brief = addStringError(errors, 'brief', input.brief, '设计需求', MAX_BRIEF_LENGTH)
  if (!hasOption(DESIGN_CARRIERS, input.carrier)) errors.carrier = '请选择一种设计载体。'
  if (!isRecord(input.size)) {
    errors.width = '请填写有效的画布宽度。'
    errors.height = '请填写有效的画布高度。'
  } else {
    if (!isIntegerInRange(input.size.width, DESIGN_SIZE_LIMITS.min, DESIGN_SIZE_LIMITS.max)) errors.width = `宽度必须是 ${DESIGN_SIZE_LIMITS.min}–${DESIGN_SIZE_LIMITS.max} 的整数。`
    if (!isIntegerInRange(input.size.height, DESIGN_SIZE_LIMITS.min, DESIGN_SIZE_LIMITS.max)) errors.height = `高度必须是 ${DESIGN_SIZE_LIMITS.min}–${DESIGN_SIZE_LIMITS.max} 的整数。`
  }
  if (!hasOption(DESIGN_STYLES, input.style)) errors.style = '请选择一种视觉风格。'
  if (!hasOption(DESIGN_SPECIFICATIONS, input.specification)) errors.specification = '请选择一套设计规范。'

  const customSpecification = input.specification === 'custom'
    ? addStringError(errors, 'customSpecification', input.customSpecification, '自定义规范说明', CUSTOM_SPECIFICATION_MAX_LENGTH)
    : ''
  if (input.specification === 'custom' && !customSpecification) errors.customSpecification = '选择自定义规范时，请填写规范说明。'

  const saveLocation = normalizeDesignPath(input.saveLocation)
  if (!saveLocation) errors.saveLocation = '请填写项目内的保存位置。'
  else if (saveLocation.length > DESIGN_PATH_MAX_LENGTH) errors.saveLocation = `保存位置不能超过 ${DESIGN_PATH_MAX_LENGTH} 个字符。`

  if (!hasOption(DESIGN_TEMPLATES, input.template)) errors.template = '请选择一个模板起点。'
  if (input.mode !== 'direct' && input.mode !== 'directions') errors.mode = '请选择执行方式。'
  const directionCountRaw = input.directionCount
  let directionCount: number | undefined
  if (input.mode === 'directions') {
    if (!isIntegerInRange(directionCountRaw, DIRECTION_COUNT_MIN, DIRECTION_COUNT_MAX)) errors.directionCount = `方向数量必须是 ${DIRECTION_COUNT_MIN}–${DIRECTION_COUNT_MAX} 的整数。`
    else directionCount = directionCountRaw
  }

  const reference = validateReference(input.reference, errors)
  if (Object.keys(errors).length) return { valid: false, request: null, errors }

  const request: DesignRequest = {
    ...(brief ? { brief } : {}),
    carrier: input.carrier as DesignCarrierId,
    size: {
      width: (input.size as DesignRequestRecord).width as number,
      height: (input.size as DesignRequestRecord).height as number,
    },
    style: input.style as DesignStyleId,
    specification: input.specification as DesignSpecificationId,
    saveLocation: saveLocation as string,
    template: input.template as DesignTemplateId,
    mode: input.mode as DesignRequestMode,
    ...(customSpecification ? { customSpecification } : {}),
    ...(reference ? { reference } : {}),
    ...(directionCount !== undefined ? { directionCount } : {}),
  }
  return { valid: true, request, errors: {} }
}

const panelMarkup = `
  <div class="nd-shell">
    <button class="nd-secondary-button nd-back" data-action="back" type="button" hidden>返回</button>
    <div class="nd-error-summary" data-error-summary role="alert" tabindex="-1" hidden>
      <strong>请检查以下信息</strong>
      <span data-error-summary-message></span>
    </div>
    <form class="nd-form" data-form novalidate>
      <div class="nd-section-grid">
        <section class="nd-section" aria-labelledby="nd-carrier-heading">
          <div class="nd-control">
            <h2 id="nd-carrier-heading"><label for="design-brief">想让助手做什么？</label></h2>
            <textarea class="nd-input" data-field="brief" id="design-brief" name="brief" rows="3" maxlength="${MAX_BRIEF_LENGTH}" aria-describedby="brief-error" placeholder="例如：做一个手机记账首页，能看本月支出，也能快速记一笔。"></textarea>
            <span class="nd-error" id="brief-error" data-error-for="brief" hidden></span>
          </div>
          <footer class="nd-footer">
            <div class="nd-status" data-status aria-live="polite">提交给 AiCode 助手，生成进度可在对话中查看。</div>
            <div class="nd-actions">
              <button class="nd-primary-button" data-action="open-session" type="button" hidden>查看会话进度</button>
              <button class="nd-secondary-button" data-action="open-design" type="button" hidden>打开网页</button>
              <button class="nd-primary-button" data-action="submit" type="submit">开始创建设计</button>
            </div>
          </footer>
        </section>
        <details class="nd-fold nd-advanced" data-advanced>
          <summary><span>高级设置</span><span class="nd-value">尺寸、风格、保存位置、模板等</span></summary>
        <div class="nd-options">
<div class="nd-control" data-input-group="carrier" aria-describedby="carrier-help carrier-error">
            <label class="nd-control-label" for="design-carrier">设计类型<span class="nd-required" aria-hidden="true">*</span></label>
            <select class="nd-select" data-field="carrier" id="design-carrier" name="carrier" aria-describedby="carrier-help carrier-error" required>
              ${DESIGN_CARRIERS.map((option) => `<option value="${option.id}"${option.id === DEFAULT_CARRIER ? ' selected' : ''}>${option.label}</option>`).join('')}
            </select>
            <span class="nd-help" id="carrier-help">选择类型后，画布尺寸会自动更新。</span>
            <span class="nd-error" id="carrier-error" data-error-for="carrier" hidden></span>
          </div>
          <div class="nd-control">
            <label class="nd-control-label" for="save-location">保存位置<span class="nd-required" aria-hidden="true">*</span></label>
            <input class="nd-input" data-field="saveLocation" id="save-location" name="saveLocation" type="text" value="src/features/designs/new-design" placeholder="例如：src/features/designs/new-design" maxlength="4096" aria-describedby="save-location-help saveLocation-error" required>
            <span class="nd-help" id="save-location-help">工作区内的文件夹，可保留默认值。</span>
            <span class="nd-error" id="saveLocation-error" data-error-for="saveLocation" hidden></span>
          </div>
        <details class="nd-fold" data-option="size">
          <summary><span>画布尺寸</span><span class="nd-value" data-size-summary></span></summary>
          <div class="nd-section">
          <div class="nd-control-grid nd-control-grid-three">
            <div class="nd-control">
              <label class="nd-control-label" for="design-width">画布宽度<span class="nd-required" aria-hidden="true">*</span></label>
              <input class="nd-input" data-field="width" id="design-width" name="width" type="number" inputmode="numeric" min="1" max="20000" step="1" value="${DEFAULT_SIZE[0]}" aria-describedby="size-help width-error" required>
              <span class="nd-error" id="width-error" data-error-for="width" hidden></span>
            </div>
            <div class="nd-control">
              <label class="nd-control-label" for="design-height">画布高度<span class="nd-required" aria-hidden="true">*</span></label>
              <input class="nd-input" data-field="height" id="design-height" name="height" type="number" inputmode="numeric" min="1" max="20000" step="1" value="${DEFAULT_SIZE[1]}" aria-describedby="size-help height-error" required>
              <span class="nd-error" id="height-error" data-error-for="height" hidden></span>
            </div>
          </div>
          <span class="nd-help" id="size-help">支持 ${DESIGN_SIZE_LIMITS.min}–${DESIGN_SIZE_LIMITS.max} 像素，宽高必须是整数。</span>
          <div class="nd-size-presets" aria-label="常用尺寸">
            <button class="nd-preset" data-width="1440" data-height="900" type="button">桌面 1440 × 900</button>
            <button class="nd-preset" data-width="393" data-height="873" type="button">常规手机 393 × 873</button>
            <button class="nd-preset" data-width="360" data-height="800" type="button">窄屏手机 360 × 800</button>
            <button class="nd-preset" data-width="414" data-height="896" type="button">宽屏手机 414 × 896</button>
            <button class="nd-preset" data-width="390" data-height="844" type="button">手机 390 × 844</button>
            <button class="nd-preset" data-width="873" data-height="393" type="button">手机横屏 873 × 393</button>
            <button class="nd-preset" data-width="1920" data-height="1080" type="button">演示 1920 × 1080</button>
            <button class="nd-preset" data-width="1080" data-height="1080" type="button">方形 1080 × 1080</button>
          </div>
          </div>
        </details>
        <details class="nd-fold" data-option="style">
          <summary><span id="nd-style-heading">风格与规范</span><span class="nd-value" data-style-summary></span></summary>
          <div class="nd-section">
          <fieldset class="nd-fieldset" data-field="style" data-input-group="style" aria-describedby="style-error">
            <legend class="nd-legend">风格<span class="nd-required" aria-hidden="true">*</span></legend>
            <div class="nd-choice-grid">
              ${DESIGN_STYLES.map((option, index) => `<div class="nd-choice"><input id="style-${index}" type="radio" name="style" value="${option.id}"${index === 0 ? ' checked' : ''}><label class="nd-choice-content" for="style-${index}"><span class="nd-choice-title">${option.label}</span></label></div>`).join('')}
            </div>
            <span class="nd-error" id="style-error" data-error-for="style" hidden></span>
          </fieldset>
          <fieldset class="nd-fieldset" data-field="specification" data-input-group="specification" aria-describedby="specification-help specification-error">
            <legend class="nd-legend">设计规范<span class="nd-required" aria-hidden="true">*</span></legend>
            <select class="nd-select" data-field="specification" id="design-specification" name="specification">
              ${DESIGN_SPECIFICATIONS.map((option) => `<option value="${option.id}">${option.label} · ${option.hint}</option>`).join('')}
            </select>
            <span class="nd-error" id="specification-error" data-error-for="specification" hidden></span>
            <span class="nd-help" id="specification-help">规范会影响组件形态、间距和交互表述。</span>
          </fieldset>
          <div class="nd-control" data-custom-specification hidden>
            <label class="nd-control-label" for="custom-specification">自定义规范说明<span class="nd-required" aria-hidden="true">*</span></label>
            <textarea class="nd-input" data-field="customSpecification" id="custom-specification" name="customSpecification" rows="3" maxlength="1000" placeholder="例如：沿用品牌色，并使用 8px 间距系统" aria-describedby="custom-specification-help customSpecification-error"></textarea>
            <span class="nd-help" id="custom-specification-help">最多 1000 个字符。</span>
            <span class="nd-error" id="customSpecification-error" data-error-for="customSpecification" hidden></span>
          </div>
          </div>
        </details>
        <details class="nd-fold" data-option="reference">
          <summary><span id="nd-reference-heading">参考图</span><span class="nd-value" data-image-summary>可选</span></summary>
          <div class="nd-reference-box" data-field="reference" aria-describedby="reference-help reference-error">
            <div class="nd-reference-header">
              <div><p class="nd-reference-title">填写参考图信息</p><p class="nd-reference-summary" data-reference-summary>当前无法直接选择文件，也可以跳过。</p></div>
              <div class="nd-reference-actions">
                <button class="nd-secondary-button" data-action="pick-reference" type="button">选择参考图</button>
                <button class="nd-secondary-button" data-action="clear-reference" type="button" aria-label="清除参考图信息">清除</button>
              </div>
            </div>
            <div class="nd-reference-fields nd-control-grid">
              <div class="nd-control">
                <label class="nd-control-label" for="reference-name">图片名称（添加时必填）</label>
                <input class="nd-input" data-reference-field="name" id="reference-name" name="referenceName" type="text" maxlength="255" placeholder="例如：dashboard-reference.png">
              </div>
              <div class="nd-control">
                <label class="nd-control-label" for="reference-path">图片位置（可选）</label>
                <input class="nd-input" data-reference-field="path" id="reference-path" name="referencePath" type="text" maxlength="4096" placeholder="references/dashboard.png">
              </div>
            </div>
            <details class="nd-reference-details">
              <summary>更多图片信息（可选）</summary>
              <div class="nd-reference-fields nd-control-grid">
                <div class="nd-control">
                  <label class="nd-control-label" for="reference-mime">图片格式（MIME）</label>
                  <input class="nd-input" data-reference-field="mimeType" id="reference-mime" name="referenceMimeType" type="text" maxlength="127" placeholder="image/png">
                </div>
                <div class="nd-control">
                  <label class="nd-control-label" for="reference-width">原图宽度</label>
                  <input class="nd-input" data-reference-field="width" id="reference-width" name="referenceWidth" type="number" inputmode="numeric" min="1" max="20000" step="1" placeholder="可选">
                </div>
                <div class="nd-control">
                  <label class="nd-control-label" for="reference-height">原图高度</label>
                  <input class="nd-input" data-reference-field="height" id="reference-height" name="referenceHeight" type="number" inputmode="numeric" min="1" max="20000" step="1" placeholder="可选">
                </div>
                <div class="nd-control">
                  <label class="nd-control-label" for="reference-size">文件大小（字节）</label>
                  <input class="nd-input" data-reference-field="sizeBytes" id="reference-size" name="referenceSizeBytes" type="number" inputmode="numeric" min="0" step="1" placeholder="可选">
                </div>
              </div>
            </details>
            <span class="nd-help" id="reference-help">只提交图片信息，不上传文件。位置请填写工作区内的相对路径。</span>
            <span class="nd-error" id="reference-error" data-error-for="reference" hidden></span>
          </div>
        </details>
        <details class="nd-fold" data-option="template">
          <summary><span id="nd-delivery-heading">模板与方案</span><span class="nd-value" data-template-summary></span></summary>
          <div class="nd-section">
          <fieldset class="nd-fieldset" data-field="template" data-input-group="template" aria-describedby="template-error">
            <legend class="nd-legend">模板起点<span class="nd-required" aria-hidden="true">*</span></legend>
            <div class="nd-choice-grid">
              ${DESIGN_TEMPLATES.map((option, index) => `<div class="nd-choice"><input id="template-${index}" type="radio" name="template" value="${option.id}"${index === 0 ? ' checked' : ''}><label class="nd-choice-content" for="template-${index}"><span class="nd-choice-title">${option.label}</span><span class="nd-choice-hint">${option.hint}</span></label></div>`).join('')}
            </div>
            <span class="nd-error" id="template-error" data-error-for="template" hidden></span>
          </fieldset>
          <fieldset class="nd-fieldset nd-output-options" data-field="mode" data-input-group="mode" aria-describedby="mode-error directionCount-error">
            <legend class="nd-legend">执行方式<span class="nd-required" aria-hidden="true">*</span></legend>
            <div class="nd-mode-grid">
              <div class="nd-mode-card"><input id="mode-direct" name="mode" type="radio" value="direct" checked><label for="mode-direct"><span class="nd-mode-title">直接做</span><span class="nd-mode-hint">按当前选择产出一个方向。</span></label></div>
              <div class="nd-mode-card"><input id="mode-directions" name="mode" type="radio" value="directions"><label for="mode-directions"><span class="nd-mode-title">多方向探索</span><span class="nd-mode-hint">先产出多个方向，便于比较取舍。</span></label></div>
            </div>
            <span class="nd-error" id="mode-error" data-error-for="mode" hidden></span>
          </fieldset>
          <div class="nd-control" data-direction-count hidden>
            <label class="nd-control-label" for="direction-count">方向数量<span class="nd-required" aria-hidden="true">*</span></label>
            <select class="nd-select" data-field="directionCount" id="direction-count" name="directionCount" aria-describedby="direction-count-help directionCount-error">
              <option value="2">2 个方向</option>
              <option value="3" selected>3 个方向</option>
              <option value="4">4 个方向</option>
              <option value="5">5 个方向</option>
              <option value="6">6 个方向</option>
            </select>
            <span class="nd-help" id="direction-count-help">最多比较 6 个方向。</span>
            <span class="nd-error" id="directionCount-error" data-error-for="directionCount" hidden></span>
          </div>
          </div>
        </details>
        </div>
        </details>
      </div>
    </form>
  </div>
`

function query<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector(selector)
  if (!element) throw new Error(`new-design: missing element ${selector}`)
  return element as T
}

function queryAll<T extends Element>(root: ParentNode, selector: string): T[] {
  return Array.from(root.querySelectorAll(selector)) as T[]
}

function inputValue(root: ParentNode, selector: string): string {
  return (query<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(root, selector)).value
}

function optionalNumber(root: ParentNode, selector: string): number | undefined {
  const value = inputValue(root, selector).trim()
  if (!value) return undefined
  return Number(value)
}

function checkedValue(root: ParentNode, name: string): string | undefined {
  return root.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value
}

function setHidden(element: HTMLElement, hidden: boolean): void {
  element.hidden = hidden
}

function makeRawRequest(panel: HTMLElement): Record<string, unknown> {
  const referenceName = inputValue(panel, '[data-reference-field="name"]').trim()
  const referencePath = inputValue(panel, '[data-reference-field="path"]').trim()
  const referenceMimeType = inputValue(panel, '[data-reference-field="mimeType"]').trim()
  const referenceWidth = optionalNumber(panel, '[data-reference-field="width"]')
  const referenceHeight = optionalNumber(panel, '[data-reference-field="height"]')
  const referenceSizeBytes = optionalNumber(panel, '[data-reference-field="sizeBytes"]')
  const hasReference = Boolean(referenceName || referencePath || referenceMimeType || referenceWidth !== undefined || referenceHeight !== undefined || referenceSizeBytes !== undefined)
  const mode = checkedValue(panel, 'mode')
  const output: Record<string, unknown> = {
    brief: inputValue(panel, '#design-brief'),
    carrier: inputValue(panel, '#design-carrier'),
    size: {
      width: optionalNumber(panel, '#design-width'),
      height: optionalNumber(panel, '#design-height'),
    },
    style: checkedValue(panel, 'style'),
    specification: inputValue(panel, '#design-specification'),
    customSpecification: inputValue(panel, '#custom-specification'),
    saveLocation: inputValue(panel, '#save-location'),
    template: checkedValue(panel, 'template'),
    mode,
  }
  if (mode === 'directions') output.directionCount = optionalNumber(panel, '#direction-count')
  if (hasReference) {
    output.reference = {
      name: referenceName,
      path: referencePath,
      mimeType: referenceMimeType,
      width: referenceWidth,
      height: referenceHeight,
      sizeBytes: referenceSizeBytes,
    }
  }
  return output
}

function setStatus(panel: HTMLElement, message: string, kind: 'normal' | 'success' | 'error' = 'normal'): void {
  const status = query<HTMLElement>(panel, '[data-status]')
  status.textContent = message
  if (kind === 'normal') status.removeAttribute('data-status-kind')
  else status.setAttribute('data-status-kind', kind)
}

function clearError(panel: HTMLElement, field: string): void {
  queryAll<HTMLElement>(panel, `[data-error-for="${field}"]`).forEach((error) => {
    error.hidden = true
    error.textContent = ''
  })
  queryAll<HTMLElement>(panel, `[data-field="${field}"], [data-input-group="${field}"]`).forEach((control) => control.setAttribute('aria-invalid', 'false'))
  queryAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(panel, `[data-input-group="${field}"] input, [data-input-group="${field}"] select, [data-input-group="${field}"] textarea, [data-field="${field}"] input, [data-field="${field}"] select, [data-field="${field}"] textarea`).forEach((control) => control.setAttribute('aria-invalid', 'false'))
}

function setError(panel: HTMLElement, field: string, message: string): void {
  queryAll<HTMLElement>(panel, `[data-error-for="${field}"]`).forEach((error) => {
    error.hidden = false
    error.textContent = message
  })
  queryAll<HTMLElement>(panel, `[data-field="${field}"], [data-input-group="${field}"]`).forEach((control) => control.setAttribute('aria-invalid', 'true'))
  queryAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(panel, `[data-input-group="${field}"] input, [data-input-group="${field}"] select, [data-input-group="${field}"] textarea, [data-field="${field}"] input, [data-field="${field}"] select, [data-field="${field}"] textarea`).forEach((control) => control.setAttribute('aria-invalid', 'true'))
}

function clearAllErrors(panel: HTMLElement): void {
  ;['form', 'brief', 'carrier', 'width', 'height', 'style', 'specification', 'customSpecification', 'reference', 'saveLocation', 'template', 'mode', 'directionCount'].forEach((field) => clearError(panel, field))
  const summary = query<HTMLElement>(panel, '[data-error-summary]')
  summary.hidden = true
  query<HTMLElement>(panel, '[data-error-summary-message]').textContent = ''
}

function updateConditionalFields(panel: HTMLElement): void {
  const specification = inputValue(panel, '#design-specification')
  setHidden(query<HTMLElement>(panel, '[data-custom-specification]'), specification !== 'custom')
  const mode = checkedValue(panel, 'mode')
  setHidden(query<HTMLElement>(panel, '[data-direction-count]'), mode !== 'directions')
}

function updateReferenceSummary(panel: HTMLElement): void {
  const name = inputValue(panel, '[data-reference-field="name"]').trim()
  const path = inputValue(panel, '[data-reference-field="path"]').trim()
  const width = inputValue(panel, '[data-reference-field="width"]').trim()
  const height = inputValue(panel, '[data-reference-field="height"]').trim()
  const summary = query<HTMLElement>(panel, '[data-reference-summary]')
  query<HTMLElement>(panel, '[data-image-summary]').textContent = name || path || '可选'
  if (!name && !path) {
    summary.textContent = query<HTMLButtonElement>(panel, '[data-action="pick-reference"]').disabled
      ? '当前无法直接选择文件，也可以跳过。' : '选择或填写一张参考图的信息。'
    return
  }
  const dimensions = width && height ? ` · ${width} × ${height}` : ''
  summary.textContent = `${name || '未命名参考图'}${dimensions}${path ? ` · ${path}` : ''}`
}

function fillReference(panel: HTMLElement, metadata: DesignReferenceMetadata): void {
  const fields: Record<string, string> = {
    name: metadata.name || '',
    path: metadata.path || '',
    mimeType: metadata.mimeType || '',
    width: metadata.width === undefined ? '' : String(metadata.width),
    height: metadata.height === undefined ? '' : String(metadata.height),
    sizeBytes: metadata.sizeBytes === undefined ? '' : String(metadata.sizeBytes),
  }
  for (const [name, value] of Object.entries(fields)) {
    query<HTMLInputElement>(panel, `[data-reference-field="${name}"]`).value = value
  }
  updateReferenceSummary(panel)
  clearError(panel, 'reference')
}

function firstInvalid(panel: HTMLElement, errors: Readonly<ErrorMap>): HTMLElement | null {
  const order = ['brief', 'carrier', 'saveLocation', 'width', 'height', 'style', 'specification', 'customSpecification', 'reference', 'template', 'mode', 'directionCount']
  for (const field of order) {
    if (!errors[field]) continue
    const target = panel.querySelector<HTMLElement>(`[data-field="${field}"], [data-input-group="${field}"]`)
    if (target) {
      if (target.matches('input, select, textarea')) return target
      if (field === 'reference' || target instanceof HTMLFieldSetElement || target.hasAttribute('data-input-group')) {
        return target.querySelector<HTMLElement>('input, select, textarea') || target
      }
      return target
    }
  }
  return null
}

function setErrorSummary(panel: HTMLElement, errors: Readonly<ErrorMap>): void {
  const entries = Object.entries(errors).filter(([field]) => field !== 'form')
  const summary = query<HTMLElement>(panel, '[data-error-summary]')
  const message = query<HTMLElement>(panel, '[data-error-summary-message]')
  summary.hidden = false
  message.textContent = entries.length ? entries.map(([, text]) => text).join(' ') : (errors.form || '请检查填写内容。')
}

/**
 * 挂载独立的新建设计面板。返回值只负责移除面板和本地监听器。
 * 面板通过 context 中的回调交互，不会探测或调用任何宿主 API。
 */
export function mount(root: HTMLElement, context: DesignPanelContext & { readonly browserMode?: boolean }): () => void {
  if (!root || typeof root.appendChild !== 'function') throw new TypeError('new-design: root must be an HTMLElement')
  if (!context || typeof context.onSubmit !== 'function') throw new TypeError('new-design: context.onSubmit must be a function')

  const ownerDocument = root.ownerDocument
  const panel = ownerDocument.createElement('section')
  panel.className = 'new-design-panel'
  panel.setAttribute('aria-label', '新建设计')
  panel.innerHTML = panelMarkup

  const style = ownerDocument.createElement('style')
  style.setAttribute('data-new-design-style', '')
  style.textContent = PANEL_CSS
  root.append(style, panel)

  const form = query<HTMLFormElement>(panel, '[data-form]')
  const submitButton = query<HTMLButtonElement>(panel, '[data-action="submit"]')
  const openSession = query<HTMLButtonElement>(panel, '[data-action="open-session"]')
  const openDesign = query<HTMLButtonElement>(panel, '[data-action="open-design"]')
  const listeners: Array<() => void> = []
  let submitting = false
  let opening = false
  let submitted = ''

  const listen = <T extends EventTarget>(target: T, type: string, handler: EventListener, options?: AddEventListenerOptions): void => {
    target.addEventListener(type, handler, options)
    listeners.push(() => target.removeEventListener(type, handler, options))
  }

  const backButton = query<HTMLButtonElement>(panel, '[data-action="back"]')
  const goBack = context.onBack || context.onCancel
  backButton.hidden = !goBack || Boolean(root.closest?.('.ui-panel-host'))
  const onBack = (): boolean => {
    const openFolds = queryAll<HTMLDetailsElement>(panel, 'details[open]')
    const active = ownerDocument.activeElement?.closest<HTMLDetailsElement>('details[open]')
    const fold = active && panel.contains(active) ? active : openFolds.pop()
    if (fold) {
      fold.open = false
      fold.querySelector('summary')?.focus()
      return true
    }
    if (!goBack) return false
    goBack()
    return true
  }

  listen(backButton, 'click', onBack)
  listen(panel, 'keydown', (event) => {
    if ((event as KeyboardEvent).key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    onBack()
  })
  if (context.registerSystemBackHandler) {
    const removeSystemBackHandler = context.registerSystemBackHandler(onBack)
    if (typeof removeSystemBackHandler === 'function') listeners.push(removeSystemBackHandler)
  }

  for (const [button, open] of [[openSession, context.onOpenSession], [openDesign, context.onOpenDesign]] as const) {
    if (!open) continue
    listen(button, 'click', async () => {
      if (opening || submitting || !submitted) return
      opening = true
      openSession.disabled = openDesign.disabled = submitButton.disabled = true
      try {
        await open()
        if (button === openSession && context.browserMode) {
          setStatus(panel, '若还在浏览器，请切回 AiCode 聊天查看进度。生成完成后，再回工作台打开网页。', 'success')
        }
      } catch (error) {
        setStatus(panel, error instanceof Error ? error.message : '暂时无法打开，请稍后再试。', 'error')
      } finally {
        opening = false
        openSession.disabled = openDesign.disabled = false
        refreshSubmit()
      }
    })
  }

  function refreshSubmit(): void {
    const width = inputValue(panel, '#design-width')
    const height = inputValue(panel, '#design-height')
    const style = DESIGN_STYLES.find(option => option.id === checkedValue(panel, 'style'))
    const specification = DESIGN_SPECIFICATIONS.find(option => option.id === inputValue(panel, '#design-specification'))
    const template = DESIGN_TEMPLATES.find(option => option.id === checkedValue(panel, 'template'))
    const mode = checkedValue(panel, 'mode') === 'directions' ? `${inputValue(panel, '#direction-count')} 个方案` : '直接做'
    query<HTMLElement>(panel, '[data-size-summary]').textContent = `${width || '—'} × ${height || '—'} px`
    query<HTMLElement>(panel, '[data-style-summary]').textContent = `${style?.label} · ${specification?.label}`
    query<HTMLElement>(panel, '[data-template-summary]').textContent = `${template?.label} · ${mode}`
    queryAll<HTMLButtonElement>(panel, '[data-width][data-height]').forEach((button) => {
      button.setAttribute('aria-pressed', String(width === button.dataset.width && height === button.dataset.height))
    })
    if (!submitted || submitting) return
    const unchanged = submitted === JSON.stringify(makeRawRequest(panel))
    submitButton.disabled = unchanged || opening
    submitButton.textContent = unchanged ? '已提交' : '提交修改后的需求'
    submitButton.hidden = unchanged && (!openSession.hidden || !openDesign.hidden)
    openSession.className = unchanged ? 'nd-primary-button' : 'nd-secondary-button'
    openDesign.className = unchanged && openSession.hidden ? 'nd-primary-button' : 'nd-secondary-button'
  }
  listen(form, 'input', refreshSubmit)
  listen(form, 'change', refreshSubmit)
  listen(form, 'submit', (event) => {
    event.preventDefault()
    if (submitting || opening) return
    const requestKey = JSON.stringify(makeRawRequest(panel))
    if (submitted === requestKey) return
    clearAllErrors(panel)
    const validation = validateDesignRequest(makeRawRequest(panel))
    if (!validation.valid || !validation.request) {
      for (const [field, message] of Object.entries(validation.errors)) {
        setError(panel, field, message)
        const fold = panel.querySelector(`[data-error-for="${field}"]`)?.closest('details')
        if (fold) fold.open = true
        if (field === 'reference') query<HTMLDetailsElement>(panel, '.nd-reference-details').open = true
      }
      setErrorSummary(panel, validation.errors)
      const invalid = firstInvalid(panel, validation.errors)
      ;(invalid || query<HTMLElement>(panel, '[data-error-summary]')).focus()
      setStatus(panel, '请先修正标记出的字段。', 'error')
      return
    }

    submitting = true
    form.setAttribute('aria-busy', 'true')
    openSession.disabled = openDesign.disabled = submitButton.disabled = true
    submitButton.textContent = '正在提交…'
    setStatus(panel, '设计请求已通过校验，正在提交…')
    Promise.resolve()
      .then(() => context.onSubmit(validation.request as DesignRequest))
      .then(() => {
        submitted = requestKey
        openSession.hidden = !context.onOpenSession
        openDesign.hidden = !context.onOpenDesign
        setStatus(panel, `需求已提交。请在会话中确认生成后，再打开 ${validation.request?.saveLocation}/index.html`, 'success')
      })
      .catch((error: unknown) => {
        const message = error instanceof Error && error.message ? error.message : '提交失败，请稍后重试。'
        setStatus(panel, message, 'error')
      })
      .finally(() => {
        submitting = false
        form.setAttribute('aria-busy', 'false')
        openSession.disabled = openDesign.disabled = submitButton.disabled = false
        submitButton.textContent = '开始创建设计'
        refreshSubmit()
      })
  })

  listen(query<HTMLSelectElement>(panel, '#design-carrier'), 'change', () => {
    const carrier = inputValue(panel, '#design-carrier') as DesignCarrierId
    const [width, height] = CARRIER_SIZES[carrier] || [1440, 900]
    query<HTMLInputElement>(panel, '#design-width').value = String(width)
    query<HTMLInputElement>(panel, '#design-height').value = String(height)
    clearError(panel, 'width')
    clearError(panel, 'height')
  })
  listen(query<HTMLSelectElement>(panel, '#design-specification'), 'change', () => {
    updateConditionalFields(panel)
    clearError(panel, 'specification')
    clearError(panel, 'customSpecification')
  })
  listen(panel, 'change', (event) => {
    const target = event.target as HTMLElement | null
    if (!target) return
    const input = target.closest<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea')
    if (!input) return
    const field = input.getAttribute('data-field') || input.closest<HTMLElement>('[data-input-group]')?.getAttribute('data-input-group')
    if (field) clearError(panel, field)
    if (input.name === 'mode') updateConditionalFields(panel)
    updateReferenceSummary(panel)
  })
  listen(panel, 'input', (event) => {
    const target = event.target as HTMLElement | null
    if (!target) return
    const input = target.closest<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
    if (!input) return
    const field = input.hasAttribute('data-reference-field') ? 'reference' : input.getAttribute('data-field')
    if (field) clearError(panel, field)
    updateReferenceSummary(panel)
  })

  queryAll<HTMLButtonElement>(panel, '[data-width][data-height]').forEach((button) => {
    listen(button, 'click', () => {
      query<HTMLInputElement>(panel, '#design-width').value = button.dataset.width || ''
      query<HTMLInputElement>(panel, '#design-height').value = button.dataset.height || ''
      clearError(panel, 'width')
      clearError(panel, 'height')
      refreshSubmit()
    })
  })

  const pickReference = query<HTMLButtonElement>(panel, '[data-action="pick-reference"]')
  if (!context.onPickReference) {
    pickReference.disabled = true
    pickReference.title = '当前环境不支持选择参考图'
    pickReference.setAttribute('aria-label', '选择参考图（当前不可用）')
  } else {
    listen(pickReference, 'click', () => {
      if (!context.onPickReference) return
      pickReference.disabled = true
      Promise.resolve()
        .then(() => context.onPickReference?.())
        .then((metadata) => {
          if (!metadata) return
          const referenceErrors: ErrorMap = {}
          const validation = validateReference(metadata, referenceErrors)
          if (!validation || Object.keys(referenceErrors).length) {
            setStatus(panel, '参考图元数据无效，请检查名称和路径。', 'error')
            return
          }
          fillReference(panel, validation)
          refreshSubmit()
          setStatus(panel, '已载入参考图元数据。', 'success')
        })
        .catch((error: unknown) => {
          const message = error instanceof Error && error.message ? error.message : '读取参考图元数据失败。'
          setStatus(panel, message, 'error')
        })
        .finally(() => {
          pickReference.disabled = false
        })
    })
  }

  listen(query<HTMLButtonElement>(panel, '[data-action="clear-reference"]'), 'click', () => {
    queryAll<HTMLInputElement>(panel, '[data-reference-field]').forEach((field) => { field.value = '' })
    clearError(panel, 'reference')
    updateReferenceSummary(panel)
    refreshSubmit()
  })

  updateConditionalFields(panel)
  updateReferenceSummary(panel)
  refreshSubmit()

  return () => {
    listeners.splice(0).forEach((remove) => remove())
    panel.remove()
    style.remove()
  }
}
