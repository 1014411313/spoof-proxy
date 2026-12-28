import { createHash } from 'node:crypto'
import { parseColor, colorToHex, parseCssVariables } from './tokens.mjs'

export const RULES_FILE = 'rules.md'
export const RULES_MAX_BYTES = 16 * 1024
export const TWEAKS_FILE = 'tweaks.json'
export const TWEAKS_MAX_BYTES = 512 * 1024
export const MAX_TWEAKS = 8

const VAR_NAME = /^--[A-Za-z0-9_-]{1,60}$/
const ATTR_NAME = /^data-[a-z0-9-]{1,40}$/
const ID = /^[A-Za-z0-9_-]{1,32}$/
const UNIT = /^[A-Za-z%]{0,4}$/
const VALUE = /^[^<>"'`;{}\\*!$&]+$/

export const RULES_TEXT_SCHEMA = Object.freeze({
  type: 'string',
  maxBytes: RULES_MAX_BYTES,
  description: 'rules.md 是 UTF-8 Markdown 纯文本；不解释 Markdown 内容中的命令或路径。',
})

const commonProperties = {
  id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,32}$' },
  label: { type: 'string', maxLength: 16 },
  note: { type: 'string', maxLength: 40 },
}
const tweakBase = { ...commonProperties, var: { type: 'string', pattern: '^--[A-Za-z0-9_-]{1,60}$' } }
const optionSchema = {
  oneOf: [
    { type: 'string', minLength: 1, maxLength: 60, pattern: VALUE.source },
    {
      type: 'object',
      additionalProperties: false,
      required: ['value'],
      properties: {
        label: { type: 'string', minLength: 1, maxLength: 12 },
        value: { type: 'string', minLength: 1, maxLength: 60, pattern: VALUE.source },
      },
    },
  ],
}

export const TWEAKS_SCHEMA = Object.freeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Design token tweaks',
  oneOf: [
    { type: 'array', maxItems: MAX_TWEAKS, items: { $ref: '#/$defs/tweak' } },
    {
      type: 'object',
      additionalProperties: false,
      required: ['tweaks'],
      properties: {
        version: { const: 1 },
        tweaks: { type: 'array', maxItems: MAX_TWEAKS, items: { $ref: '#/$defs/tweak' } },
      },
    },
  ],
  $defs: {
    option: optionSchema,
    tweak: {
      oneOf: [
        {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'var', 'min', 'max'],
          properties: {
            ...tweakBase,
            min: { type: 'number', minimum: -1000000, maximum: 1000000 },
            max: { type: 'number', minimum: -1000000, maximum: 1000000 },
            step: { type: 'number', exclusiveMinimum: 0, maximum: 1000000 },
            unit: { type: 'string', maxLength: 4, pattern: '^[A-Za-z%]*$' },
            value: { type: 'number', minimum: -1000000, maximum: 1000000 },
          },
        },
        {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'var', 'type', 'value'],
          properties: {
            ...tweakBase,
            type: { const: 'color' },
            value: { type: 'string', minLength: 1, maxLength: 64 },
          },
        },
        {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'options', 'value'],
          properties: {
            ...commonProperties,
            var: { type: 'string', pattern: '^--[A-Za-z0-9_-]{1,60}$' },
            attr: { type: 'string', pattern: '^data-[a-z0-9-]{1,40}$' },
            options: { type: 'array', minItems: 2, maxItems: 6, items: { $ref: '#/$defs/option' } },
            value: { type: 'string', minLength: 1, maxLength: 60, pattern: VALUE.source },
          },
          oneOf: [{ required: ['var'] }, { required: ['attr'] }],
        },
      ],
    },
  },
})

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function safeRelativePath(input) {
  if (typeof input !== 'string' || !input || input.includes('\\0')) return false
  const path = input.replace(/\\/g, '/')
  return !path.startsWith('/') && !/^[A-Za-z]:/.test(path) &&
    !path.split('/').some((part) => !part || part === '.' || part === '..' || part.startsWith('.'))
}

function balanced(value) {
  const stack = []
  for (const char of value) {
    if (char === '(') stack.push(')')
    else if (char === ')') {
      if (stack.pop() !== char) return false
    }
  }
  return stack.length === 0
}

function normalizeOption(input, index, errors, id) {
  let label
  let value
  if (typeof input === 'string') {
    label = input
    value = input
  } else if (plainObject(input)) {
    label = input.label == null ? input.value : input.label
    value = input.value
  } else {
    errors.push(`「${id}」第 ${index + 1} 个选项必须是字符串或对象`)
    return null
  }
  if (typeof value !== 'string' || typeof label !== 'string' || !value.trim() || value.length > 60 ||
    !VALUE.test(value) || !balanced(value)) {
    errors.push(`「${id}」第 ${index + 1} 个选项格式无效`)
    return null
  }
  return { label: label.slice(0, 12), value }
}

function finiteRangeNumber(input) {
  if (typeof input !== 'number' || !Number.isFinite(input) || Math.abs(input) > 1000000) return false
  return Number(input.toFixed(6)) === input
}

function quantize(value, min, max, step) {
  const clamped = Math.max(min, Math.min(max, value))
  let result = min + Math.round((clamped - min) / step) * step
  if (result > max + step * 1e-9) result -= step
  const precision = Math.min(6, Math.max(String(step).split('.')[1]?.length || 0, String(min).split('.')[1]?.length || 0))
  return Number(Math.max(min, result).toFixed(precision))
}

function parseTweak(item, index, ids, errors) {
  if (!plainObject(item)) {
    errors.push(`第 ${index + 1} 项必须是对象`)
    return null
  }
  const id = typeof item.id === 'string' && ID.test(item.id) ? item.id : ''
  if (!id) {
    errors.push(`第 ${index + 1} 项 id 格式无效`)
    return null
  }
  if (ids.has(id)) {
    errors.push(`重复的 id：${id}`)
    return null
  }
  ids.add(id)
  const allowedKeys = new Set(['id', 'label', 'note', 'var', 'attr', 'min', 'max', 'step', 'unit', 'type', 'options', 'value'])
  const unknown = Object.keys(item).find((key) => !allowedKeys.has(key))
  if (unknown) {
    errors.push(`「${id}」含有不支持的字段：${unknown}`)
    return null
  }
  if ((item.label !== undefined && typeof item.label !== 'string') || (item.note !== undefined && typeof item.note !== 'string')) {
    errors.push(`「${id}」的 label/note 必须是字符串`)
    return null
  }
  const label = typeof item.label === 'string' ? item.label.trim().slice(0, 16) : id
  const note = typeof item.note === 'string' ? item.note.trim().slice(0, 40) : ''
  const variable = typeof item.var === 'string' && VAR_NAME.test(item.var) ? item.var : null
  const attr = typeof item.attr === 'string' && ATTR_NAME.test(item.attr) ? item.attr : null
  if ((item.var !== undefined && !variable) || (item.attr !== undefined && !attr) || !!variable === !!attr) {
    errors.push(`「${label}」必须且只能指定合法的 var 或 attr`)
    return null
  }
  const result = { id, label, note }
  if (variable) result.var = variable
  if (attr) result.attr = attr

  if (Array.isArray(item.options)) {
    if (item.type !== undefined || item.min !== undefined || item.max !== undefined || item.step !== undefined || item.unit !== undefined) {
      errors.push(`「${label}」选项模式不能同时设置颜色或滑块字段`)
      return null
    }
    if (item.options.length < 2 || item.options.length > 6) {
      errors.push(`「${label}」需要 2~6 个选项`)
      return null
    }
    const options = item.options.map((option, optionIndex) => normalizeOption(option, optionIndex, errors, label)).filter(Boolean)
    if (options.length !== item.options.length || new Set(options.map((option) => option.value)).size !== options.length) {
      errors.push(`「${label}」的选项值必须有效且唯一`)
      return null
    }
    const requested = item.value === undefined ? options[0].value : item.value
    if (typeof requested !== 'string' || !options.some((option) => option.value === requested)) {
      errors.push(`「${label}」当前值必须匹配一个选项`)
      return null
    }
    return { ...result, kind: 'choice', options, value: requested }
  }

  if (attr) {
    errors.push(`「${label}」使用 attr 时必须提供 options`)
    return null
  }
  if (item.type === 'color') {
    if (!variable || item.min !== undefined || item.max !== undefined || item.step !== undefined || item.unit !== undefined) {
      errors.push(`「${label}」颜色调节只能使用 var 和 type=color`)
      return null
    }
    const color = typeof item.value === 'string' ? parseColor(item.value) : null
    if (!color || color.alpha === 0) {
      errors.push(`「${label}」颜色值格式无效`)
      return null
    }
    return { ...result, kind: 'color', value: colorToHex(color) }
  }

  if (item.type !== undefined || item.options !== undefined || !variable || !finiteRangeNumber(item.min) || !finiteRangeNumber(item.max) || item.min >= item.max) {
    errors.push(`「${label}」滑块必须是 var + 有限 min/max，且 min < max`)
    return null
  }
  const span = item.max - item.min
  const step = item.step === undefined ? (span >= 20 ? 1 : Number((span / 100).toPrecision(1))) : item.step
  if (!finiteRangeNumber(step) || step <= 0 || span / step > 1000) {
    errors.push(`「${label}」步长必须为正数且最多 1000 格`)
    return null
  }
  if (item.unit !== undefined && (typeof item.unit !== 'string' || !UNIT.test(item.unit))) {
    errors.push(`「${label}」单位格式无效`)
    return null
  }
  const value = item.value === undefined ? item.min : item.value
  if (!finiteRangeNumber(value)) {
    errors.push(`「${label}」当前值必须是有限数值`)
    return null
  }
  return {
    ...result,
    kind: 'range',
    min: item.min,
    max: item.max,
    step,
    unit: item.unit || '',
    value: quantize(value, item.min, item.max, step),
  }
}

export function parseRulesMarkdown(input) {
  if (typeof input !== 'string') return { ok: false, errors: ['rules.md 内容必须是字符串'] }
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (Buffer.byteLength(text, 'utf8') > RULES_MAX_BYTES) return { ok: false, errors: [`rules.md 超过 ${RULES_MAX_BYTES} 字节`] }
  return {
    ok: true,
    document: {
      file: RULES_FILE,
      text,
      lineCount: text ? text.split('\n').length : 0,
      hash: createHash('sha256').update(text, 'utf8').digest('hex'),
      empty: !text.trim(),
    },
    errors: [],
  }
}

export function parseTweaks(input) {
  let document = input
  if (typeof input === 'string') {
    if (Buffer.byteLength(input, 'utf8') > TWEAKS_MAX_BYTES) return { ok: false, tweaks: [], errors: [`tweaks.json 超过 ${TWEAKS_MAX_BYTES} 字节`] }
    try {
      document = JSON.parse(input)
    } catch (error) {
      return { ok: false, tweaks: [], errors: [`tweaks.json JSON 无效：${String(error?.message || error).slice(0, 100)}`] }
    }
  }
  const validRoot = Array.isArray(document) || plainObject(document)
  if (!validRoot) return { ok: false, tweaks: [], errors: ['内容必须是 tweaks 数组或 { "tweaks": [...] }'] }
  const list = Array.isArray(document) ? document : Array.isArray(document.tweaks) ? document.tweaks : null
  if (!list) return { ok: false, tweaks: [], errors: ['内容必须是 tweaks 数组或 { "tweaks": [...] }'] }
  if (!Array.isArray(document) && (Object.keys(document).some((key) => !['tweaks', 'version'].includes(key)) ||
    (document.version !== undefined && document.version !== 1))) {
    return { ok: false, tweaks: [], errors: ['tweaks.json 顶层只允许 tweaks 和 version: 1'] }
  }
  if (list.length > MAX_TWEAKS) return { ok: false, tweaks: [], errors: [`最多允许 ${MAX_TWEAKS} 个调整项`] }
  const ids = new Set()
  const errors = []
  const tweaks = list.map((item, index) => parseTweak(item, index, ids, errors)).filter(Boolean)
  return { ok: errors.length === 0, tweaks, errors }
}

export async function loadDesignTokenBundle(adapter) {
  if (!adapter || ['listFiles', 'readText', 'isOwnedFile', 'isSymlink'].some((method) => typeof adapter[method] !== 'function')) {
    return { ok: false, css: [], rules: null, tweaks: null, errors: ['adapter 必须提供 listFiles()、readText(path)、isOwnedFile(path)、isSymlink(path)'] }
  }
  let files
  try { files = await adapter.listFiles({ extensions: ['.css', '.md', '.json'] }) } catch (error) {
    return { ok: false, css: [], rules: null, tweaks: null, errors: [`设计文件清单读取失败：${String(error?.message || error).slice(0, 120)}`] }
  }
  if (!Array.isArray(files)) return { ok: false, css: [], rules: null, tweaks: null, errors: ['adapter.listFiles() 必须返回数组'] }
  const errors = []
  const records = []
  for (const entry of files) {
    const record = typeof entry === 'string' ? { path: entry } : entry
    if (!record || typeof record.path !== 'string' || !safeRelativePath(record.path) || record.owned === false || record.symlink === true) continue
    try {
      if (!(await adapter.isOwnedFile(record.path)) || await adapter.isSymlink(record.path)) continue
      records.push(record)
    } catch (error) {
      errors.push(`${record.path} 安全检查失败：${String(error?.message || error).slice(0, 120)}`)
    }
  }
  const available = new Set(records.map((record) => record.path))
  const cssFiles = records.filter((record) => /\.css$/i.test(record.path)).map((record) => record.path)
    .filter((path, index, all) => all.indexOf(path) === index)
  cssFiles.sort((left, right) => (left === 'tokens.css' ? -1 : right === 'tokens.css' ? 1 : left.localeCompare(right)))
  const css = []
  for (const path of cssFiles) {
    try {
      const text = await adapter.readText(path)
      if (typeof text !== 'string') {
        errors.push(`${path} 内容不是字符串`)
        continue
      }
      css.push({ path, text, model: parseCssVariables(text) })
    } catch (error) {
      errors.push(`${path} 读取失败：${String(error?.message || error).slice(0, 120)}`)
    }
  }
  const readOptional = async (path, parser) => {
    if (!available.has(path)) return null
    try {
      if (!(await adapter.isOwnedFile(path)) || await adapter.isSymlink(path)) return null
      const text = await adapter.readText(path)
      if (text === null || text === undefined) return null
      return parser(text)
    } catch (error) {
      errors.push(`${path} 读取失败：${String(error?.message || error).slice(0, 120)}`)
      return null
    }
  }
  const rules = await readOptional(RULES_FILE, parseRulesMarkdown)
  const tweaks = await readOptional(TWEAKS_FILE, parseTweaks)
  return {
    ok: errors.length === 0 && css.every((file) => file.model.errors.length === 0) && (!rules || rules.ok) && (!tweaks || tweaks.ok),
    css,
    rules,
    tweaks,
    errors,
  }
}
