const decimal = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/u
const length = /^(?:\d+(?:\.\d+)?|\.\d+)(?:px|%|em|rem|vw|vh|vmin|vmax)?$/u
const family = /^[a-z0-9 _\u3400-\u9fff,-]+$/iu
const color = /^(?:#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})|rgba?\([\d., /%]+\)|hsla?\([\d., /%]+\)|transparent|currentcolor|[a-z]+)$/iu

function size(value, negative = false) {
  const number = negative ? value.replace(/^-/, '') : value
  if (!length.test(number) || Number.parseFloat(number) > 16384) return ''
  return decimal.test(value) ? `${value}px` : value
}

function spacing(value, margin = false) {
  const parts = value.split(/\s+/u)
  const values = parts.map(part => margin && part === 'auto' ? part : size(part, margin))
  return values.length <= 4 && values.every(Boolean) ? values.join(' ') : ''
}

const convert = {
  color: value => color.test(value) ? value : '',
  dimension: value => ['auto', 'none', 'min-content', 'max-content', 'fit-content'].includes(value) ? value : size(value),
  size: value => size(value),
  letter: value => value === 'normal' ? value : size(value, true),
  padding: value => spacing(value),
  margin: value => spacing(value, true),
  line: value => value === 'normal' || decimal.test(value) && +value >= 0 && +value <= 100 ? value : size(value),
  opacity: value => decimal.test(value) && +value >= 0 && +value <= 1 ? value : '',
  family: value => family.test(value) ? value : '',
  shadow: value => value === 'none' || /^(?:inset )?(?:-?[\d.]+(?:px|em|rem)? ){2,4}(?:#[a-f0-9]{3,8}|rgba?\([\d., /%]+\)|[a-z]+)$/iu.test(value) ? value : '',
}

const sides = [['top', '上'], ['right', '右'], ['bottom', '下'], ['left', '左']]
const alignment = 'flex-start:起点 center:居中 flex-end:终点'
export const FIELD_GROUPS = [
  ['常用', [
    ['color', '文字颜色', 'color', '#222222'], ['background-color', '背景颜色', 'color', '#ffffff'],
    ['font-size', '字号', 'size', '16'], ['font-weight', '字重', '300:细体 400:常规 500:中等 600:半粗 700:粗体 800:特粗 900:极粗'],
    ['border-radius', '圆角', 'padding', '12'], ['opacity', '不透明度', 'opacity', '0 到 1'],
  ]],
  ['文字排版', [
    ['font-family', '字体', 'family', '系统字体名'], ['font-style', '字形', 'normal:正常 italic:斜体'],
    ['letter-spacing', '字距', 'letter', '1px'], ['line-height', '行高', 'line', '1.5 或 24px'],
    ['text-align', '对齐', 'left:左对齐 center:居中 right:右对齐 justify:两端对齐'],
    ['text-decoration', '修饰', 'none:无 underline:下划线 line-through:删除线 overline:上划线'],
  ]],
  ['尺寸与间距', [
    ['width', '宽度', 'dimension', '100%'], ['height', '高度', 'dimension', 'auto'],
    ['min-width', '最小宽度', 'dimension'], ['min-height', '最小高度', 'dimension'],
    ['max-width', '最大宽度', 'dimension'], ['max-height', '最大高度', 'dimension'],
    ['padding', '内边距', 'padding', '8 16'], ['margin', '外边距', 'margin', '0 auto'],
    ...sides.flatMap(([side, name]) => [[`padding-${side}`, `${name}内边距`, 'size'], [`margin-${side}`, `${name}外边距`, 'margin']]),
  ]],
  ['布局', [
    ['display', '显示方式', 'block:块级 inline:行内 inline-block:行内块 flex:弹性布局 inline-flex:行内弹性 grid:网格 none:隐藏'],
    ['position', '定位方式', 'static:常规 relative:相对 absolute:绝对 sticky:吸附'],
    ['flex-direction', '排列方向', 'row:横向 column:纵向 row-reverse:反向横排 column-reverse:反向竖排'],
    ['flex-wrap', '换行', 'nowrap:不换行 wrap:换行 wrap-reverse:反向换行'],
    ['align-items', '交叉轴', `${alignment} stretch:拉伸 baseline:基线`],
    ['justify-content', '主轴', `${alignment} space-between:两端分散 space-around:环绕 space-evenly:等间距`],
    ['gap', '元素间距', 'padding'], ['row-gap', '行间距', 'size'], ['column-gap', '列间距', 'size'],
  ]],
  ['边框与阴影', [
    ['border-width', '线宽', 'padding'], ['border-color', '边框色', 'color'],
    ['border-style', '线型', 'none:无 solid:实线 dotted:点线 dashed:虚线 double:双线'],
    ['box-shadow', '阴影', 'shadow', '0 2px 8px #0002'],
  ]],
  ['图片适配', [['object-fit', '适配方式', 'cover:铺满 contain:完整显示 fill:拉伸 none:原尺寸 scale-down:仅缩小']]],
  ['图形', [['fill', '填充色', 'color'], ['stroke', '描边色', 'color'], ['stroke-width', '描边宽度', 'size']]],
]

const fields = new Map(FIELD_GROUPS.flatMap(([, group]) => group.map(field => [field[0], field])))

export function fieldLabel(name) {
  return fields.get(name)?.[1] || name
}

export function choices(type) {
  return type.includes(':') ? type.split(' ').map(option => option.split(':')) : null
}

export function fieldValue(name, input) {
  const field = fields.get(name)
  if (!field || typeof input !== 'string' || input.length > 128) return ''
  const value = input.trim()
  const type = field[2]
  const normalized = choices(type)?.some(([option]) => value === option) ? value : convert[type]?.(value)
  if (!normalized || globalThis.CSS?.supports?.(name, normalized) === false) return ''
  return normalized
}

export function colorHex(value) {
  const rgb = /^rgb\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\)$/u.exec(value)
  if (rgb && rgb.slice(1).every(n => Number(n) <= 255)) return '#' + rgb.slice(1).map(n => Number(n).toString(16).padStart(2, '0')).join('')
  if (/^#[0-9a-f]{3}$/iu.test(value)) return '#' + [...value.slice(1)].map(n => n + n).join('')
  return /^#[0-9a-f]{6}$/iu.test(value) ? value : ''
}
