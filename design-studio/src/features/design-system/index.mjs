const TOKEN_CSS_PREFIX = Object.freeze({ colors: '--color-', fonts: '--font-', sizes: '--text-', spacing: '--space-', radii: '--radius-', shadows: '--shadow-' })
const SPACING_KEYS = Object.freeze(['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl'])
const STYLE_ID = 'dsm-ui-style'
const MAX_CSS_VALUE = 400
const MAX_NAME_LENGTH = 80
const MAX_RULES_LENGTH = 64 * 1024
const MAX_COMPONENTS = 500
let mountSequence = 0

export const TOKEN_GROUPS = Object.freeze([
  Object.freeze({
    id: 'colors',
    label: '颜色',
    kind: 'color',
    keys: Object.freeze(['bg', 'surface', 'surface2', 'text', 'muted', 'primary', 'accent', 'line', 'success', 'warning', 'danger']),
    labels: Object.freeze({
      bg: '页面背景', surface: '卡片表面', surface2: '次级表面', text: '正文', muted: '弱化文字', primary: '主色', accent: '强调色', line: '边框', success: '成功', warning: '警告', danger: '危险',
    }),
  }),
  Object.freeze({
    id: 'fonts',
    label: '字体',
    kind: 'css',
    keys: Object.freeze(['sans', 'display', 'mono']),
    labels: Object.freeze({ sans: '正文字体', display: '标题字体', mono: '等宽字体' }),
  }),
  Object.freeze({
    id: 'sizes',
    label: '字号',
    kind: 'number',
    keys: Object.freeze(['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl']),
    labels: Object.freeze({ xs: '极小', sm: '小号', md: '正文', lg: '小标题', xl: '标题', '2xl': '大标题', '3xl': '特大', '4xl': '展示' }),
  }),
  Object.freeze({
    id: 'spacing',
    label: '间距',
    kind: 'number',
    keys: Object.freeze(['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl']),
    labels: Object.freeze({ xs: '极小', sm: '小号', md: '默认', lg: '大号', xl: '宽松', '2xl': '大留白', '3xl': '区块', '4xl': '页面' }),
  }),
  Object.freeze({
    id: 'radii',
    label: '圆角',
    kind: 'number',
    keys: Object.freeze(['sm', 'md', 'lg', 'xl', 'full']),
    labels: Object.freeze({ sm: '小圆角', md: '默认', lg: '大圆角', xl: '特大', full: '胶囊' }),
  }),
  Object.freeze({
    id: 'shadows',
    label: '阴影',
    kind: 'shadow',
    keys: Object.freeze(['sm', 'md', 'lg']),
    labels: Object.freeze({ sm: '轻微', md: '浮起', lg: '悬浮' }),
  }),
])

const GROUP_BY_ID = new Map(TOKEN_GROUPS.map((group) => [group.id, group]))
const GROUP_ALIASES = Object.freeze({
  color: 'colors', colors: 'colors', colour: 'colors',
  font: 'fonts', fonts: 'fonts', typography: 'fonts',
  size: 'sizes', sizes: 'sizes', fontSize: 'sizes', fontSizes: 'sizes', typographySizes: 'sizes',
  space: 'spacing', spaces: 'spacing', spacing: 'spacing', gaps: 'spacing',
  radius: 'radii', radii: 'radii', corner: 'radii', corners: 'radii',
  shadow: 'shadows', shadows: 'shadows', elevation: 'shadows',
})

const DEFAULT_TOKENS_MUTABLE = {
  colors: {
    bg: '#f7f7f5',
    surface: '#ffffff',
    surface2: '#f0f1f3',
    text: '#18181b',
    muted: '#6b6b73',
    primary: '#2563eb',
    accent: '#f59e0b',
    line: '#e4e4e7',
    success: '#168b68',
    warning: '#b56b12',
    danger: '#c84d5e',
  },
  fonts: {
    sans: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    display: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    mono: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace',
  },
  sizes: { xs: '12px', sm: '14px', md: '16px', lg: '20px', xl: '24px', '2xl': '32px', '3xl': '40px', '4xl': '52px' },
  spacing: { xs: '4px', sm: '8px', md: '12px', lg: '16px', xl: '24px', '2xl': '32px', '3xl': '48px', '4xl': '64px' },
  radii: { sm: '4px', md: '8px', lg: '12px', xl: '16px', full: '999px' },
  shadows: {
    sm: '0 1px 2px rgb(0 0 0 / 0.06)',
    md: '0 6px 20px rgb(0 0 0 / 0.08)',
    lg: '0 24px 56px -12px rgb(0 0 0 / 0.22)',
  },
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

export const DEFAULT_TOKENS = deepFreeze(DEFAULT_TOKENS_MUTABLE)

const KNOWN_COLOR_NAMES = new Set([
  'transparent', 'black', 'silver', 'gray', 'grey', 'white', 'maroon', 'red', 'purple', 'fuchsia', 'green', 'lime', 'olive', 'yellow', 'navy', 'blue', 'teal', 'aqua', 'orange', 'rebeccapurple',
])
const SAFE_COLOR_FUNCTIONS = /^(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)$/i
const SAFE_UNITS = /^(?:px|rem|em|ex|ch|vw|vh|vmin|vmax|%|pt|pc|in|cm|mm)$/i

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function clone(value) {
  if (Array.isArray(value)) return value.map(clone)
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, clone(child)]))
  return value
}

function cleanText(value, max = MAX_NAME_LENGTH) {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
}

function hasBalancedSyntax(value) {
  let quote = ''
  let depth = 0
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]
    if (quote) {
      if (char === '\\') index += 1
      else if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '(') depth += 1
    else if (char === ')' && --depth < 0) return false
  }
  return !quote && depth === 0
}

/**
 * Returns a CSS value only when it cannot close a declaration or invoke a
 * browser resource/script. This deliberately accepts a small declaration value,
 * never a selector or a complete CSS rule.
 */
export function validateCssValue(value, fallback = '') {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback
  const text = String(value).trim()
  if (!text || text.length > MAX_CSS_VALUE || /[;{}<>\\\u0000-\u001f\u007f]/.test(text)) return fallback
  if (/\/\*|\*\/|(?:javascript|vbscript|data)\s*:|url\s*\(|expression\s*\(|@import|@layer|@supports|behavior\s*:|-moz-binding|var\s*\(|!important/i.test(text)) return fallback
  if (!hasBalancedSyntax(text)) return fallback
  return text
}

/** Returns a normalized color or null. Hex, safe CSS color functions, and a curated name set are supported. */
export function validateColor(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  const hex = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.exec(text)
  if (hex) {
    let digits = hex[1].toLowerCase()
    if (digits.length === 3 || digits.length === 4) digits = [...digits].map((part) => part + part).join('')
    return `#${digits}`
  }
  const named = text.toLowerCase()
  if (KNOWN_COLOR_NAMES.has(named)) return named
  const fn = /^([a-z]+)\s*\(/i.exec(text)
  if (!fn || !SAFE_COLOR_FUNCTIONS.test(fn[1])) return null
  const safe = validateCssValue(text, '')
  return safe ? safe : null
}

/** Returns a non-negative CSS length, canonicalized to a unit value. */
export function validateNumber(value, { min = 0, max = 512, units = SAFE_UNITS } = {}) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < min || value > max) return null
    return `${Math.round(value * 100) / 100}px`
  }
  if (typeof value !== 'string') return null
  const text = value.trim()
  const match = /^([+]?(?:\d+\.?\d*|\.\d+))\s*([a-z%]+)?$/i.exec(text)
  if (!match) return null
  const amount = Number(match[1])
  const unit = match[2] || 'px'
  if (!Number.isFinite(amount) || amount < min || amount > max || !units.test(unit)) return null
  return `${Math.round(amount * 100) / 100}${unit.toLowerCase()}`
}

function validateFont(value) {
  const safe = validateCssValue(value, '')
  if (!safe || safe.length > 240 || /(?:url|local|src|font-face|unicode-range)\s*\(/i.test(safe)) return null
  if (!/^[\p{L}\p{N}\s,'"._+\-]+$/u.test(safe)) return null
  return safe
}

function validateShadow(value) {
  const safe = validateCssValue(value, '')
  if (!safe || safe.toLowerCase() === 'none') return safe ? 'none' : null
  if (!/^(?:inset\s+)?[-+]?\d*\.?\d+(?:px|rem|em|%)?(?:\s+[-+]?\d*\.?\d+(?:px|rem|em|%)?){2,4}(?:\s+(?:#[\da-f]{3,8}|[a-z]+|rgba?\([^)]*\)|hsla?\([^)]*\)|(?:rgb|hsl|oklch|lab|lch|color)\([^)]*\)))?(?:\s*,\s*(?:inset\s+)?[-+]?\d*\.?\d+(?:px|rem|em|%)?(?:\s+[-+]?\d*\.?\d+(?:px|rem|em|%)?){2,4}(?:\s+(?:#[\da-f]{3,8}|[a-z]+|rgba?\([^)]*\)|hsla?\([^)]*\)|(?:rgb|hsl|oklch|lab|lch|color)\([^)]*\)))?)*$/i.test(safe)) return null
  return safe
}

function groupValue(input, group) {
  if (!isRecord(input)) return undefined
  const direct = input[group.id]
  if (direct !== undefined) return direct
  for (const [alias, id] of Object.entries(GROUP_ALIASES)) if (id === group.id && input[alias] !== undefined) return input[alias]
  const flat = {}
  const prefix = TOKEN_CSS_PREFIX[group.id]
  for (const [key, value] of Object.entries(input)) {
    if (!key.startsWith(prefix)) continue
    const localKey = key.slice(prefix.length)
    const groupKey = group.id === 'colors' && localKey === 'surface-2'
      ? 'surface2'
      : group.id === 'spacing' && /^[1-8]$/.test(localKey)
        ? SPACING_KEYS[Number(localKey) - 1]
        : localKey
    flat[groupKey] = value
  }
  return Object.keys(flat).length ? flat : undefined
}

function valueForGroup(group, key, raw) {
  if (!isRecord(raw)) return undefined
  if (raw[key] !== undefined) return raw[key]
  if (group.id === 'sizes' && raw[`text-${key}`] !== undefined) return raw[`text-${key}`]
  return undefined
}

function sanitizeTokenValue(group, key, value) {
  if (group.kind === 'color') return validateColor(value)
  if (group.kind === 'number') return validateNumber(value, { max: key === 'full' ? 9999 : 512 })
  if (group.kind === 'shadow') return validateShadow(value)
  return validateFont(value)
}

function emptyErrors() {
  return []
}

/** Parse and sanitize a token model. Invalid values are reported and never returned in `value`. */
export function validateTokens(input) {
  const errors = emptyErrors()
  if (!isRecord(input)) return { ok: false, value: clone(DEFAULT_TOKENS), errors: [{ path: '', message: 'tokens 必须是对象' }] }
  const value = clone(DEFAULT_TOKENS)
  for (const group of TOKEN_GROUPS) {
    const raw = groupValue(input, group)
    if (raw === undefined) continue
    if (!isRecord(raw)) {
      errors.push({ path: group.id, message: `${group.label}必须是对象` })
      continue
    }
    for (const key of group.keys) {
      const rawValue = valueForGroup(group, key, raw)
      if (rawValue === undefined) continue
      const clean = sanitizeTokenValue(group, key, rawValue)
      if (clean === null || clean === '') errors.push({ path: `${group.id}.${key}`, message: `${group.label}中的值无效` })
      else value[group.id][key] = clean
    }
  }
  return { ok: errors.length === 0, value, errors }
}

export function isValidTokens(input) {
  return validateTokens(input).ok
}

/** Normalize untrusted state to the safe token model; invalid entries fall back to defaults. */
export function normalizeTokens(input) {
  return validateTokens(input).value
}

function tokenGroup(groupId) {
  const id = GROUP_ALIASES[groupId] || groupId
  return GROUP_BY_ID.get(id) || null
}

function tokenValue(tokens, groupId, key) {
  const group = tokenGroup(groupId)
  return group && tokens[group.id] && tokens[group.id][key] !== undefined ? tokens[group.id][key] : ''
}

export function tokenCssName(groupId, key) {
  const group = tokenGroup(groupId)
  if (!group || !group.keys.includes(key)) return ''
  const spacingIndex = group.id === 'spacing' ? SPACING_KEYS.indexOf(key) + 1 : 0
  const cssKey = group.id === 'colors' && key === 'surface2' ? 'surface-2' : spacingIndex || key
  return `${TOKEN_CSS_PREFIX[group.id]}${cssKey}`
}

function cssEntries(tokens) {
  const safe = normalizeTokens(tokens)
  const entries = []
  for (const group of TOKEN_GROUPS) for (const key of group.keys) entries.push([tokenCssName(group.id, key), safe[group.id][key]])
  return entries
}

/** Serialize only the known, sanitized tokens into a root rule. */
export function tokensToCss(tokens) {
  const lines = cssEntries(tokens).map(([name, value]) => `  ${name}: ${value};`)
  return `:root {\n${lines.join('\n')}\n}`
}

/** Inject known token properties into an HTMLElement, CSSStyleDeclaration, or style-like object. */
export function injectTokens(target, tokens) {
  if (!target || typeof target !== 'object') throw new TypeError('注入目标必须是元素或 style 对象')
  const style = target.style && typeof target.style.setProperty === 'function' ? target.style : target
  if (!style || typeof style.setProperty !== 'function') throw new TypeError('注入目标不支持 CSSStyleDeclaration')
  for (const [name, value] of cssEntries(tokens)) {
    style.setProperty(name, value)
    style.setProperty(`--dsm-${name.slice(2)}`, value)
  }
  return style
}

function tokenPath(tokens, group, key, value) {
  const next = clone(tokens)
  next[group][key] = value
  return next
}

function normalizeRules(value) {
  if (typeof value === 'string') return value.replace(/\u0000/g, '').slice(0, MAX_RULES_LENGTH)
  if (Array.isArray(value)) return value.filter((item) => typeof item === 'string').map((item) => cleanText(item, 1000)).filter(Boolean).join('\n').slice(0, MAX_RULES_LENGTH)
  if (isRecord(value)) return normalizeRules(value.text ?? value.rules ?? value.items ?? '')
  return ''
}

function normalizeComponent(value, index) {
  if (!isRecord(value)) return null
  const id = cleanText(value.id ?? value.key ?? value.name ?? `component-${index + 1}`, 100)
  const name = cleanText(value.name ?? value.label ?? id, 100)
  if (!id || !name) return null
  return {
    id,
    name,
    description: cleanText(value.description ?? value.summary, 500),
    usage: cleanText(value.usage ?? value.example, 1000),
    category: cleanText(value.category ?? value.kind, 80),
    source: cleanText(value.source ?? value.file, 200),
    disabled: value.disabled === true,
  }
}

function normalizeComponents(value) {
  if (!Array.isArray(value)) return []
  return value.slice(0, MAX_COMPONENTS).map(normalizeComponent).filter(Boolean)
}

function normalizePageDesign(value) {
  const source = isRecord(value) ? value : {}
  const variables = Array.isArray(source.variables) ? source.variables.slice(0, 160).flatMap((item) => {
    if (!isRecord(item) || typeof item.name !== 'string' || !/^--[A-Za-z0-9_-]{1,60}$/.test(item.name)) return []
    const raw = typeof item.value === 'string' ? item.value.trim() : ''
    if (!raw || raw.length > MAX_CSS_VALUE || /[{}<>\u0000-\u001f\u007f]/.test(raw)) return []
    return [{ name: item.name, value: raw, isColor: !!validateColor(raw) }]
  }) : []
  const colors = Array.isArray(source.colors) ? source.colors.slice(0, 48).flatMap((item) => {
    if (!isRecord(item)) return []
    const color = validateColor(item.value)
    if (!color) return []
    return [{ value: color, property: cleanText(item.property, 80), selector: cleanText(item.selector, 120) }]
  }) : []
  const fileName = cleanText(source.fileName, 160)
  return { available: source.available === true, variables, colors, fileName }
}

function normalizeSystem(value, index) {
  if (!isRecord(value)) return null
  const id = cleanText(value.id ?? value.key ?? `system-${index + 1}`, 120)
  const name = cleanText(value.name ?? value.title ?? id, MAX_NAME_LENGTH)
  if (!id || !name) return null
  const rawTokens = value.tokens ?? value.designSystem ?? value
  const tokens = normalizeTokens(rawTokens)
  const description = cleanText(value.description ?? value.summary, 500)
  const isDefault = value.default === true || value.isDefault === true
  return {
    id,
    name,
    description,
    tokens,
    default: isDefault,
    source: cleanText(value.source ?? value.dir, 240),
    updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0,
    raw: { id, name, description, tokens, default: isDefault },
  }
}

function normalizeSystems(value) {
  if (!Array.isArray(value)) return []
  return value.map(normalizeSystem).filter(Boolean)
}

function readRawState(context) {
  if (typeof context.getState === 'function') {
    try { return context.getState() } catch (error) { return { status: 'error', error } }
  }
  if (isRecord(context.state)) return context.state
  return context
}

function snapshotFrom(context, rawValue = readRawState(context)) {
  const raw = isRecord(rawValue) ? rawValue : {}
  const source = isRecord(raw.state) ? raw.state : raw
  const tokenSource = source.tokens ?? source.designSystem?.tokens ?? source.designSystem ?? context.tokens ?? DEFAULT_TOKENS
  const savedSource = source.savedTokens ?? source.initialTokens ?? source.baselineTokens ?? source.originalTokens ?? tokenSource
  const systemsSource = source.systems ?? source.designSystems ?? source.guidelines ?? context.systems
  const rulesSource = source.rules ?? source.guidelinesText ?? context.rules
  const componentsSource = source.components ?? source.componentList ?? context.components
  const tokenResult = validateTokens(tokenSource)
  const savedResult = validateTokens(savedSource)
  return {
    status: source.status === 'loading' || source.status === 'error' ? source.status : 'ready',
    error: source.error instanceof Error ? source.error.message : cleanText(source.error, 500),
    tokens: tokenResult.value,
    savedTokens: savedResult.value,
    tokenErrors: tokenResult.errors,
    systems: normalizeSystems(systemsSource),
    rules: normalizeRules(rulesSource),
    components: normalizeComponents(componentsSource),
    pageDesign: normalizePageDesign(source.pageDesign ?? context.pageDesign),
    selectedSystemId: cleanText(source.selectedSystemId ?? source.activeSystemId ?? source.defaultSystemId, 120),
  }
}

function errorMessage(error) {
  if (error && typeof error.message === 'string') return error.message.slice(0, 500)
  return String(error || '未知错误').slice(0, 500)
}

function callbackSources(context) {
  const nested = isRecord(context.callbacks) ? context.callbacks : {}
  return [nested, context]
}

function resolveCallback(context, names) {
  for (const source of callbackSources(context)) for (const name of names) if (typeof source[name] === 'function') return { fn: source[name], owner: source }
  return null
}

function makeElement(doc, tag, className, text) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = String(text)
  return node
}

function addStyle(doc) {
  if (doc.getElementById(STYLE_ID)) return
  const style = makeElement(doc, 'style')
  style.id = STYLE_ID
  style.textContent = STYLE_TEXT
  ;(doc.head || doc.documentElement).appendChild(style)
}

function safeSystemName(value) {
  return cleanText(value, MAX_NAME_LENGTH).replace(/[\\/]/g, '-').replace(/[.]{2,}/g, '.')
}

function callbackPayload(action, extra) {
  return { action, ...extra }
}

const STYLE_TEXT = `
.dsm-ui, .dsm-ui * { box-sizing: border-box; }
.dsm-ui {
  --dsm-ink: var(--text, #172033);
  --dsm-muted: var(--text-muted, #54627a);
  --dsm-subtle: var(--text-subtle, #606f84);
  --dsm-line: var(--line, #dfe5ee);
  --dsm-line-strong: var(--line-strong, #c4cfdf);
  --dsm-surface: var(--surface, #fff);
  --dsm-surface-soft: var(--surface-muted, #f7f9fc);
  --dsm-accent: var(--accent, #4268dc);
  --dsm-accent-soft: var(--accent-soft, #edf1ff);
  --dsm-success: var(--success, #167a5d);
  --dsm-success-soft: var(--success-soft, #eaf8f2);
  --dsm-warning: var(--warning, #9a6114);
  --dsm-warning-soft: var(--warning-soft, #fff6e8);
  --dsm-danger: var(--danger, #b54152);
  --dsm-danger-soft: var(--danger-soft, #fff0f2);
  width: 100%;
  min-width: 0;
  color: var(--dsm-ink);
  background: var(--bg, #f3f6fa);
  font: var(--ds-body, 13px)/1.45 var(--font, system-ui, sans-serif);
  overflow-wrap: anywhere;
}
.dsm-ui *, .dsm-ui *::before, .dsm-ui *::after { box-sizing: border-box; }

.dsm-ui button, .dsm-ui input, .dsm-ui textarea { font: inherit; -webkit-tap-highlight-color: transparent; }
.dsm-ui button { min-width: 0; max-width: 100%; cursor: pointer; }
.dsm-ui button:active:not(:disabled) { transform: translateY(1px); }
.dsm-ui summary { min-height: 44px; padding-block: 11px; cursor: pointer; }
.dsm-ui summary:focus-visible { outline: 2px solid var(--dsm-accent); outline-offset: -2px; }
.dsm-ui button:disabled, .dsm-ui input:disabled, .dsm-ui textarea:disabled { cursor: not-allowed; opacity: .58; }
.dsm-ui button:focus-visible, .dsm-ui input:focus-visible, .dsm-ui textarea:focus-visible { outline: 2px solid var(--dsm-accent); outline-offset: 2px; }
.dsm-ui [hidden] { display: none !important; }
.dsm-shell { width: min(1160px, 100%); min-width: 0; margin: 0 auto; padding: var(--ds-pad, 12px); }
.dsm-heading { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; margin-bottom: var(--ds-gap, 8px); }
.dsm-heading .dsm-button { padding: 6px 3px; border-color: transparent; background: var(--dsm-surface); color: var(--dsm-muted); }
.dsm-heading [aria-pressed="true"] { border-color: var(--dsm-accent); background: var(--dsm-accent-soft); color: var(--dsm-accent); font-weight: 750; }
.dsm-heading [aria-pressed="true"]::before { content: '✓'; }
.dsm-section { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--ds-gap, 8px); min-width: 0; }
.dsm-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: var(--ds-control, 44px); padding: 6px 10px; border: 1px solid var(--dsm-line-strong); border-radius: 9px; background: var(--dsm-surface); color: var(--dsm-ink); font-size: 12px; font-weight: 700; line-height: 1.25; transition: transform 200ms ease; -webkit-tap-highlight-color: transparent; }
.dsm-button:hover:not(:disabled) { border-color: var(--dsm-accent); background: var(--dsm-accent-soft); }
.dsm-button:active:not(:disabled) { transform: translateY(1px); }
.dsm-button--primary, .dsm-button--primary:hover:not(:disabled) { border-color: var(--dsm-accent); background: var(--dsm-accent); color: var(--on-accent, #fff); }
.dsm-button--quiet { border-color: transparent; background: transparent; color: var(--dsm-muted); }
.dsm-button--danger { border-color: #e7c7cc; background: var(--dsm-danger-soft); color: var(--dsm-danger); }
.dsm-notice:empty { display: none; }
.dsm-notice { min-height: 0; margin: 0 0 8px; padding: 0; color: var(--dsm-muted); font-size: 12px; }
.dsm-notice:not(:empty) { min-height: 36px; padding: 8px 11px; border: 1px solid var(--dsm-line); border-radius: 9px; background: var(--dsm-surface); }
.dsm-notice[data-tone="success"] { border-color: #c7eadd; background: var(--dsm-success-soft); color: var(--dsm-success); }
.dsm-notice[data-tone="warning"] { border-color: #f0dcbb; background: var(--dsm-warning-soft); color: var(--dsm-warning); }
.dsm-notice[data-tone="error"] { border-color: #efc6cc; background: var(--dsm-danger-soft); color: var(--dsm-danger); }
.dsm-layout { display: grid; grid-template-columns: minmax(0, 1.18fr) minmax(310px, .82fr); align-items: start; gap: var(--ds-gap, 8px); min-width: 0; }
.dsm-card { min-width: 0; border: 1px solid var(--dsm-line); border-radius: var(--ds-corner, 10px); background: var(--dsm-surface); }
.dsm-page-design { width: 100%; min-width: 0; margin-inline: auto; max-width: 840px; }
.dsm-page-tools { display: flex; flex-wrap: wrap; gap: 5px; justify-content: flex-end; flex: 0 1 auto; }
.dsm-page-tools .dsm-button { padding-inline: 7px; }
.dsm-page-design-head > div:first-child { flex: 1 0 94px; }
.dsm-page-design .dsm-page-color, .dsm-ui .dsm-pane-title small { font-size: 11px; }
.dsm-page-design .dsm-page-design-message { font-size: 12px; }
@media (max-width: 360px) {
  .dsm-page-variable:has(.dsm-color-input) { grid-template-columns: minmax(0, 1fr); padding: 3px 6px; }
  .dsm-page-variable:has(.dsm-color-input) .dsm-page-variable-input { padding-left: 4px; }
}
.dsm-page-design-head > div, .dsm-card-head > div { min-width: 0; }
.dsm-page-design .dsm-pane-title { margin-top: 12px; }
.dsm-page-design-message[data-tone="success"] { color: var(--dsm-success); }
.dsm-page-design-message[data-tone="error"], .dsm-page-design [aria-invalid="true"] + span { color: var(--dsm-danger); }
.dsm-page-design-message[data-tone="warning"] { color: var(--dsm-warning); }
.dsm-page-guide { min-width: 0; color: var(--dsm-muted); font-size: 12px; }
.dsm-page-variable-copy { min-width: 0; flex: 1; }
.dsm-page-variable-copy small { display: block; color: var(--dsm-subtle); margin-top: 2px; font-size: 11px; }
.dsm-page-variable-input { display: flex; align-items: center; min-width: 0; gap: 6px; }
.dsm-page-design-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; min-width: 0; }
.dsm-page-design-title { min-width: 0; margin: 0; color: var(--dsm-ink); font-size: 15px; font-weight: 760; }
.dsm-page-design-copy { margin: 4px 0 0; color: var(--dsm-muted); font-size: 11px; overflow-wrap: anywhere; }
.dsm-page-design-head .dsm-button { min-width: 44px; min-height: 44px; flex: 0 0 auto; }
.dsm-page-colors { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; margin-top: 6px; max-height: 108px; overflow: auto; }
.dsm-page-color { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; min-height: 32px; padding: 4px 7px; border: 1px solid var(--dsm-line); border-radius: 8px; background: var(--dsm-surface-soft); color: var(--dsm-ink); font-size: 10px; }
.dsm-page-color-chip { width: 19px; height: 19px; flex: 0 0 auto; border: 1px solid rgba(0,0,0,.14); border-radius: 5px; }
.dsm-page-color span:last-child { min-width: 0; overflow-wrap: anywhere; }
.dsm-page-variables { display: grid; gap: 4px; min-width: 0; max-height: clamp(138px, 38vh, 440px); overflow: auto; padding: 3px; }
.dsm-page-variable { display: grid; grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr); align-items: center; gap: 6px; min-width: 0; padding: 5px 6px 5px 0; border: 1px solid var(--dsm-line); border-radius: 9px; background: var(--dsm-surface-soft); }
.dsm-page-variable-name { display: flex; align-items: center; gap: 0; cursor: pointer; min-width: 0; color: var(--dsm-ink); font: 600 11px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; overflow-wrap: anywhere; }
.dsm-page-variable-name input { width: 44px; height: 44px; margin: 0; flex: 0 0 44px; appearance: none; display: grid; place-items: center; cursor: pointer; }
.dsm-page-variable-name input::before { content: ''; display: grid; place-items: center; width: 20px; height: 20px; border: 1px solid var(--dsm-line-strong); border-radius: 5px; }
.dsm-page-variable-name input:checked::before { content: '✓'; color: var(--on-accent, #fff); background: var(--dsm-accent); border-color: var(--dsm-accent); }
.dsm-page-variable:has(input:checked) { border-color: var(--dsm-accent); background: var(--dsm-accent-soft); }
.dsm-page-variable-value { width: 100%; min-width: 0; min-height: 44px; padding: 8px; border: 1px solid var(--dsm-line-strong); border-radius: 7px; background: var(--dsm-surface); color: var(--dsm-ink); font: 11px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; }
.dsm-page-variable-value[aria-invalid="true"] { border-color: var(--dsm-danger); background: var(--dsm-danger-soft); }
.dsm-page-design-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-top: 8px; }
.dsm-page-design-actions .dsm-button { min-height: 44px; }
.dsm-page-design-message { min-width: 0; margin: 8px 0 0; color: var(--dsm-muted); font-size: 11px; overflow-wrap: anywhere; }
.dsm-card-head {  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; min-width: 0; flex-wrap: wrap; padding: 10px; }
.dsm-card-head h2, .dsm-card-head h3 { margin: 0; color: var(--dsm-ink); font-size: 15px; line-height: 1.3; font-weight: 760; }
.dsm-card-head p { margin: 4px 0 0; color: var(--dsm-muted); font-size: 11px; }
.dsm-card-head-actions { display: flex; align-items: center; flex-wrap: wrap; justify-content: flex-end; gap: 7px; flex: 0 0 auto; }
.dsm-dirty { color: var(--dsm-warning); font-size: 11px; font-weight: 700; white-space: nowrap; }
.dsm-token-groups { display: grid; padding: 0 10px 4px; min-width: 0; }
.dsm-token-group { min-width: 0; border-top: 1px solid var(--dsm-line); }
.dsm-token-group-head { min-width: 0; }
.dsm-token-group[open] .dsm-token-group-title { color: var(--dsm-accent); }
.dsm-token-group-title { margin: 0; color: var(--dsm-ink); font-size: 13px; font-weight: 750; }
.dsm-token-group-hint { margin-inline-start: 8px; color: var(--dsm-subtle); font-size: 11px; }
.dsm-token-row { display: grid; grid-template-columns: minmax(92px, .65fr) minmax(0, 1.25fr) auto; align-items: center; gap: 9px; min-width: 0; min-height: 45px; padding: 6px 0; border-top: 1px solid var(--dsm-line); }
.dsm-token-label { min-width: 0; color: var(--dsm-muted); font-size: 12px; font-weight: 650; }
.dsm-token-label small { display: block; margin-top: 1px; color: var(--dsm-subtle); font-size: 10px; font-weight: 500; }
.dsm-token-control { display: flex; align-items: center; gap: 6px; min-width: 0; }
.dsm-token-input { width: 100%; min-width: 0; height: 44px; padding: 6px 8px; border: 1px solid var(--dsm-line-strong); border-radius: 7px; background: var(--dsm-surface); color: var(--dsm-ink); font-size: 12px; }
.dsm-token-input[aria-invalid="true"] { border-color: var(--dsm-danger); background: var(--dsm-danger-soft); }
.dsm-color-input { width: 44px; height: 44px; flex: 0 0 auto; padding: 3px; border: 1px solid var(--dsm-line-strong); border-radius: 7px; background: var(--dsm-surface); cursor: pointer; }
.dsm-color-input::-webkit-color-swatch-wrapper { padding: 0; }
.dsm-color-input::-webkit-color-swatch { border: 0; border-radius: 4px; }
.dsm-token-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 5px; min-width: 0; }
.dsm-token-action { min-height: 44px; min-width: 44px; padding: 5px 8px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--dsm-muted); font-size: 11px; font-weight: 700; white-space: nowrap; }
.dsm-token-action:hover:not(:disabled) { border-color: var(--dsm-line); background: var(--dsm-surface); color: var(--dsm-accent); }
.dsm-token-action--save:not(:disabled) { border-color: var(--dsm-accent); background: var(--dsm-accent-soft); color: var(--dsm-accent); }
.dsm-preview-body { padding: 0 16px 16px; }
.dsm-preview { min-width: 0; padding: 14px; border: 1px solid var(--dsm-line); border-radius: var(--dsm-radius-lg, 12px); background: var(--dsm-color-bg, #f7f7f5); color: var(--dsm-color-text, #18181b); font-family: var(--dsm-font-sans); box-shadow: var(--dsm-shadow-sm); }
.dsm-preview-top { display: flex; align-items: center; justify-content: space-between; gap: 9px; min-width: 0; }
.dsm-preview-top strong { min-width: 0; overflow-wrap: anywhere; color: var(--dsm-color-text); font-family: var(--dsm-font-display); font-size: var(--dsm-text-xl); line-height: 1.2; }
.dsm-preview-tag { display: inline-flex; align-items: center; flex: 0 0 auto; min-height: 23px; padding: 3px 8px; border-radius: var(--dsm-radius-full); background: var(--dsm-color-accent); color: #fff; font-size: var(--dsm-text-xs); }
.dsm-preview-copy { margin: var(--dsm-space-3, 12px) 0 0; color: var(--dsm-color-muted); font-size: var(--dsm-text-md); }
.dsm-preview-card { min-width: 0; margin-top: var(--dsm-space-4, 16px); padding: var(--dsm-space-3, 12px); border: 1px solid var(--dsm-color-line); border-radius: var(--dsm-radius-md); background: var(--dsm-color-surface); box-shadow: var(--dsm-shadow-md); }
.dsm-preview-card small { display: block; color: var(--dsm-color-muted); font-size: var(--dsm-text-sm); }
.dsm-preview-actions { display: flex; flex-wrap: wrap; gap: var(--dsm-space-2, 8px); margin-top: var(--dsm-space-3, 12px); }
.dsm-preview-button { display: inline-flex; align-items: center; min-width: 0; min-height: 34px; padding: 6px 11px; border: 0; border-radius: var(--dsm-radius-md); background: var(--dsm-color-primary); color: #fff; font-size: var(--dsm-text-sm); font-weight: 700; }
.dsm-preview-button--secondary { border: 1px solid var(--dsm-color-line); background: var(--dsm-color-surface); color: var(--dsm-color-text); }
.dsm-system-list, .dsm-rules-layout { display: grid; gap: 9px; min-width: 0; padding: 0 16px 16px; }
.dsm-system-empty, .dsm-empty { padding: 16px 12px; border: 1px dashed var(--dsm-line-strong); border-radius: 10px; background: var(--dsm-surface-soft); color: var(--dsm-muted); font-size: 12px; text-align: center; }
.dsm-system { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 10px; min-width: 0; padding: 10px; border: 1px solid var(--dsm-line); border-radius: 11px; background: var(--dsm-surface-soft); }
.dsm-system[data-active="true"] { border-color: #b8c9fa; background: var(--dsm-accent-soft); }
.dsm-swatches { display: flex; align-content: flex-start; flex-wrap: wrap; gap: 3px; width: 38px; padding-top: 2px; }
.dsm-swatch { width: 16px; height: 16px; border: 1px solid rgba(0,0,0,.1); border-radius: 4px; }
.dsm-system-main { min-width: 0; }
.dsm-system-title { display: flex; align-items: center; gap: 6px; min-width: 0; }
.dsm-system-title strong { min-width: 0; overflow-wrap: anywhere; font-size: 12px; }
.dsm-default { display: inline-flex; min-height: 19px; align-items: center; padding: 2px 6px; border-radius: 999px; background: var(--dsm-success-soft); color: var(--dsm-success); font-size: 9px; font-weight: 750; white-space: nowrap; }
.dsm-system-description { margin: 3px 0 0; color: var(--dsm-muted); font-size: 11px; }
.dsm-system-meta { display: flex; flex-wrap: wrap; gap: 5px 9px; margin-top: 4px; color: var(--dsm-subtle); font-size: 10px; }
.dsm-system-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.dsm-system-action { min-height: 44px; padding: 5px 8px; border: 1px solid var(--dsm-line); border-radius: 7px; background: var(--dsm-surface); color: var(--dsm-muted); font-size: 10px; font-weight: 700; }
.dsm-system-action:hover:not(:disabled) { border-color: var(--dsm-accent); color: var(--dsm-accent); }
.dsm-system-action--primary { border-color: var(--dsm-accent); background: var(--dsm-accent-soft); color: var(--dsm-accent); }
.dsm-rules-layout { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: start; }
.dsm-rules-pane, .dsm-components-pane { min-width: 0; }
.dsm-pane-title { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin: 0 0 7px; color: var(--dsm-ink); font-size: 12px; font-weight: 750; }
.dsm-pane-title small { color: var(--dsm-subtle); font-size: 10px; font-weight: 500; }
.dsm-rules-input { display: block; width: 100%; min-width: 0; min-height: 156px; resize: vertical; padding: 9px; border: 1px solid var(--dsm-line-strong); border-radius: 9px; background: var(--dsm-surface); color: var(--dsm-ink); font-size: 12px; line-height: 1.55; }
.dsm-rules-actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; margin-top: 7px; }
.dsm-component-list { display: grid; gap: 6px; max-height: 248px; overflow: auto; padding-right: 2px; }
.dsm-component { display: block; width: 100%; min-height: 44px; min-width: 0; padding: 8px 9px; border: 1px solid var(--dsm-line); border-radius: 8px; background: var(--dsm-surface-soft); color: var(--dsm-ink); text-align: left; }
.dsm-component:hover:not(:disabled) { border-color: #b8c9fa; background: var(--dsm-accent-soft); }
.dsm-component-name { display: block; overflow-wrap: anywhere; font-size: 12px; font-weight: 750; }
.dsm-component-description { display: block; margin-top: 2px; overflow-wrap: anywhere; color: var(--dsm-muted); font-size: 10px; }
.dsm-dialog-backdrop { position: fixed; z-index: 10000; inset: 0; top: var(--dsm-dialog-viewport-top, 0px); bottom: auto; height: 100vh; height: var(--dsm-dialog-viewport-height, 100vh); display: grid; grid-template-columns: minmax(0, 1fr); place-items: center; padding: 14px; background: rgba(20,31,52,.45); }
.dsm-dialog { width: min(460px, 100%); max-height: calc(100vh - 28px); max-height: calc(var(--dsm-dialog-viewport-height, 100vh) - 28px); min-width: 0; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding: 17px; border: 1px solid var(--dsm-line); border-radius: 14px; background: var(--dsm-surface); box-shadow: 0 20px 60px rgba(24,41,72,.2); }
.dsm-dialog h2 { margin: 0; font-size: 17px; }
.dsm-dialog p { margin: 5px 0 13px; color: var(--dsm-muted); font-size: 12px; }
.dsm-dialog-field { display: grid; gap: 5px; margin-top: 10px; }
.dsm-dialog-field label { color: var(--dsm-muted); font-size: 11px; font-weight: 700; }
.dsm-dialog-input { width: 100%; min-width: 0; height: 44px; color: var(--dsm-ink); background: var(--dsm-surface-soft); padding: 7px 9px; border: 1px solid var(--dsm-line-strong); border-radius: 8px; }
.dsm-dialog-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 7px; margin-top: 16px; }
.dsm-sr-only { position: absolute !important; width: 1px !important; height: 1px !important; padding: 0 !important; margin: -1px !important; overflow: hidden !important; clip: rect(0,0,0,0) !important; white-space: nowrap !important; border: 0 !important; }
@media (max-width: 980px) { .dsm-layout { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 680px) { .dsm-rules-layout { grid-template-columns: minmax(0, 1fr); } .dsm-token-row { grid-template-columns: minmax(80px, .6fr) minmax(0, 1fr); } .dsm-token-actions { grid-column: 2; justify-content: flex-start; margin-top: -3px; } .dsm-button, .dsm-token-action, .dsm-system-action { min-height: 44px; } .dsm-system-actions { flex-wrap: wrap; } }
@media (max-width: 430px) { .dsm-page-variable { gap: 4px; } .dsm-page-variable-value { min-height: 44px; } .dsm-shell { padding-inline: 10px; } .dsm-card-head { padding-inline: 12px; } .dsm-token-groups, .dsm-system-list, .dsm-rules-layout, .dsm-preview-body { padding-inline: 10px; } .dsm-token-row { grid-template-columns: minmax(0, .8fr) minmax(0, 1.2fr); gap: 4px; padding-block: 6px; } .dsm-token-actions { grid-column: 2; margin-top: 0; } .dsm-token-action { flex: 0 0 auto; } .dsm-dialog-backdrop { padding: 10px; } .dsm-dialog { max-height: calc(100vh - 20px); max-height: calc(var(--dsm-dialog-viewport-height, 100vh) - 20px); } .dsm-dialog-actions { justify-content: stretch; } .dsm-dialog-actions .dsm-button { flex: 1 1 120px; } }
@media (prefers-reduced-motion: reduce), (update: slow) { .dsm-ui *, .dsm-ui *::before, .dsm-ui *::after { scroll-behavior: auto !important; transition: none !important; animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; } }
`

function groupHint(group) {
  if (group.kind === 'color') return 'HEX 或安全的 CSS 颜色函数'
  if (group.kind === 'number') return '非负长度值'
  if (group.kind === 'shadow') return '阴影声明'
  return '安全字体栈'
}

function formatTokenLabel(group, key) {
  return group.labels[key] || key
}

function cssVariableLabel(group, key) {
  return tokenCssName(group.id, key)
}

function colorInputValue(value) {
  const match = /^#([\da-f]{6})$/i.exec(String(value || ''))
  return match ? `#${match[1]}` : '#000000'
}

function setStatus(state, message, tone = '') {
  state.notice = message
  state.noticeTone = tone
}

function changedKeys(base, draft, invalid = {}) {
  const result = new Set()
  for (const group of TOKEN_GROUPS) for (const key of group.keys) if (tokenValue(base, group.id, key) !== tokenValue(draft, group.id, key)) result.add(`${group.id}.${key}`)
  for (const [path, failed] of Object.entries(invalid)) if (failed) result.add(path)
  return [...result]
}

function systemTokens(system) {
  return normalizeTokens(system && system.tokens ? system.tokens : system)
}

function systemSwatches(system) {
  const tokens = systemTokens(system)
  return ['bg', 'surface', 'primary', 'accent', 'text'].map((key) => tokens.colors[key]).filter(Boolean)
}

function updateTokenRowState(row, state) {
  if (!row) return
  const group = row.dataset.tokenGroup
  const key = row.dataset.tokenKey
  const input = row.querySelector('[data-token-input]')
  const color = row.querySelector('[data-color-input]')
  const save = row.querySelector('[data-action="save-token"]')
  const restore = row.querySelector('[data-action="restore-token"]')
  const invalid = !!state.invalid[`${group}.${key}`]
  const dirty = tokenValue(state.baseTokens, group, key) !== tokenValue(state.draftTokens, group, key)
  row.dataset.dirty = dirty ? 'true' : 'false'
  if (input && row.ownerDocument?.activeElement !== input) input.value = tokenValue(state.draftTokens, group, key)
  if (color) color.value = colorInputValue(tokenValue(state.draftTokens, group, key))
  if (input) input.setAttribute('aria-invalid', invalid ? 'true' : 'false')
  if (save) save.disabled = !dirty || invalid || state.busy.has(`${group}.${key}`) || !state.callbacks.saveToken
  if (restore) restore.disabled = (!dirty && !invalid) || state.busy.has(`${group}.${key}`)
  const actions = row.querySelector('.dsm-token-actions')
  if (actions) actions.hidden = !dirty && !invalid
}

function updateTokenSummary(wrapper, state) {
  const count = changedKeys(state.baseTokens, state.draftTokens, state.invalid).length
  const dirty = wrapper.querySelector('[data-dirty-count]')
  if (dirty) dirty.textContent = count ? `已修改 ${count} 项` : '未修改'
  const restore = wrapper.querySelector('[data-action="restore-all"]')
  if (restore) restore.disabled = count === 0 || state.busy.has('__all__')
  for (const row of wrapper.querySelectorAll('[data-token-group][data-token-key]')) updateTokenRowState(row, state)
}

function updatePreview(wrapper, state) {
  const preview = wrapper.querySelector('[data-preview]')
  if (!preview) return
  try { injectTokens(preview, state.draftTokens) } catch {}
}

function applyExternalTokens(state, nextTokens) {
  const result = validateTokens(nextTokens)
  state.baseTokens = result.value
  state.draftTokens = result.value
  state.invalid = {}
}

async function callCallback(state, callbackInfo, payload) {
  if (!callbackInfo || typeof callbackInfo.fn !== 'function') throw new Error('当前操作未注入宿主回调')
  return callbackInfo.fn.call(callbackInfo.owner, payload)
}

function resultTokens(result) {
  if (!isRecord(result)) return null
  const candidate = result.tokens ?? result.tokenSet ?? result.designSystem?.tokens
  return candidate && isRecord(candidate) ? normalizeTokens(candidate) : null
}

function buildTokenRow(doc, group, key, state, wrapper) {
  const row = makeElement(doc, 'div', 'dsm-token-row')
  row.dataset.tokenGroup = group.id
  row.dataset.tokenKey = key
  row.dataset.dirty = 'false'
  const label = makeElement(doc, 'label', 'dsm-token-label')
  label.htmlFor = `${state.instanceId}-${group.id}-${key}`
  label.appendChild(doc.createTextNode(formatTokenLabel(group, key)))
  const variable = makeElement(doc, 'small', '', cssVariableLabel(group, key))
  label.appendChild(variable)
  row.appendChild(label)

  const control = makeElement(doc, 'div', 'dsm-token-control')
  const input = makeElement(doc, 'input', 'dsm-token-input')
  input.id = `${state.instanceId}-${group.id}-${key}`
  input.dataset.tokenInput = `${group.id}.${key}`
  input.value = tokenValue(state.draftTokens, group.id, key)
  input.autocomplete = 'off'
  input.spellcheck = false
  input.setAttribute('aria-label', `${formatTokenLabel(group, key)} ${cssVariableLabel(group, key)}`)
  if (group.kind === 'number') input.inputMode = 'decimal'
  if (group.kind === 'shadow') input.placeholder = '0 6px 20px rgba(0,0,0,.08)'
  if (group.kind === 'css') input.placeholder = 'system-ui, sans-serif'
  if (group.kind === 'color') {
    const color = makeElement(doc, 'input', 'dsm-color-input')
    color.type = 'color'
    color.value = colorInputValue(input.value)
    color.dataset.colorInput = `${group.id}.${key}`
    color.setAttribute('aria-label', `${formatTokenLabel(group, key)} 颜色选择器`)
    color.addEventListener('input', () => {
      const safe = validateColor(color.value)
      if (!safe) return
      input.value = safe
      state.invalid[`${group.id}.${key}`] = false
      state.draftTokens = tokenPath(state.draftTokens, group.id, key, safe)
      updatePreview(wrapper, state)
      updateTokenSummary(wrapper, state)
      notifyTokenChange(state, group.id, key, safe, wrapper)
    })
    control.appendChild(color)
  }
  input.addEventListener('input', () => {
    const safe = sanitizeTokenValue(group, key, input.value)
    const path = `${group.id}.${key}`
    if (safe === null || safe === '') {
      state.invalid[path] = true
      input.setAttribute('aria-invalid', 'true')
    } else {
      state.invalid[path] = false
      state.draftTokens = tokenPath(state.draftTokens, group.id, key, safe)
      if (group.kind === 'color' && /^#[\da-f]{6}$/i.test(safe)) {
        const color = row.querySelector('[data-color-input]')
        if (color) color.value = safe
      }
      updatePreview(wrapper, state)
      notifyTokenChange(state, group.id, key, safe, wrapper)
    }
    updateTokenSummary(wrapper, state)
  })
  input.addEventListener('blur', () => {
    const safe = sanitizeTokenValue(group, key, input.value)
    if (safe) {
      input.value = safe
      state.invalid[`${group.id}.${key}`] = false
      state.draftTokens = tokenPath(state.draftTokens, group.id, key, safe)
      updatePreview(wrapper, state)
      updateTokenSummary(wrapper, state)
    }
  })
  control.appendChild(input)
  row.appendChild(control)

  const actions = makeElement(doc, 'div', 'dsm-token-actions')
  const save = makeElement(doc, 'button', 'dsm-token-action dsm-token-action--save', '保存')
  save.type = 'button'
  save.dataset.action = 'save-token'
  save.addEventListener('click', () => saveToken(state, wrapper, group.id, key))
  save.hidden = !state.callbacks.saveToken
  actions.appendChild(save)
  const restore = makeElement(doc, 'button', 'dsm-token-action', '恢复')
  restore.type = 'button'
  restore.dataset.action = 'restore-token'
  restore.addEventListener('click', () => restoreToken(state, wrapper, group.id, key))
  actions.appendChild(restore)
  row.appendChild(actions)
  updateTokenRowState(row, state)
  return row
}

function notifyTokenChange(state, group, key, value, wrapper) {
  const callback = state.callbacks.changeToken
  if (!callback) return
  const payload = callbackPayload('change-token', { group, key, value, tokens: clone(state.draftTokens), cssVariable: tokenCssName(group, key) })
  Promise.resolve().then(() => callback.fn.call(callback.owner, payload)).catch((error) => {
    if (state.disposed) return
    setStatus(state, `预览已更新，但同步失败：${errorMessage(error)}`, 'warning')
    renderNotice(wrapper, state)
  })
}

async function saveToken(state, wrapper, group, key) {
  const path = `${group}.${key}`
  const value = tokenValue(state.draftTokens, group, key)
  if (!value || state.invalid[path] || state.busy.has(path)) return
  if (!state.callbacks.saveToken) {
    setStatus(state, '未注入“保存变量”回调，当前只能编辑预览。', 'warning')
    renderNotice(wrapper, state)
    return
  }
  state.busy.add(path)
  updateTokenSummary(wrapper, state)
  try {
    const result = await callCallback(state, state.callbacks.saveToken, callbackPayload('save-token', {
      group, key, value, previousValue: tokenValue(state.baseTokens, group, key), cssVariable: tokenCssName(group, key), tokens: clone(state.draftTokens),
    }))
    const returned = resultTokens(result)
    const savedValue = returned ? tokenValue(returned, group, key) : value
    state.baseTokens = tokenPath(state.baseTokens, group, key, savedValue)
    state.draftTokens = tokenPath(state.draftTokens, group, key, savedValue)
    setStatus(state, `已保存：${tokenCssName(group, key)}`, 'success')
  } catch (error) {
    setStatus(state, `保存失败：${errorMessage(error)}`, 'error')
  } finally {
    state.busy.delete(path)
    updateTokenSummary(wrapper, state)
    updatePreview(wrapper, state)
    renderNotice(wrapper, state)
  }
}

async function restoreToken(state, wrapper, group, key) {
  const path = `${group}.${key}`
  if (state.busy.has(path)) return
  const previous = tokenValue(state.draftTokens, group, key)
  const value = tokenValue(state.baseTokens, group, key)
  state.draftTokens = tokenPath(state.draftTokens, group, key, value)
  state.invalid[path] = false
  updateTokenSummary(wrapper, state)
  updatePreview(wrapper, state)
  if (!state.callbacks.restoreToken) {
    setStatus(state, `已在预览中恢复：${tokenCssName(group, key)}。`, 'success')
    renderNotice(wrapper, state)
    return
  }
  state.busy.add(path)
  updateTokenSummary(wrapper, state)
  try {
    const result = await callCallback(state, state.callbacks.restoreToken, callbackPayload('restore-token', {
      group, key, value, cssVariable: tokenCssName(group, key), tokens: clone(state.draftTokens),
    }))
    const returned = resultTokens(result)
    if (returned) {
      const savedValue = tokenValue(returned, group, key)
      state.baseTokens = tokenPath(state.baseTokens, group, key, savedValue)
      state.draftTokens = tokenPath(state.draftTokens, group, key, savedValue)
    }
    setStatus(state, `已恢复：${tokenCssName(group, key)}`, 'success')
  } catch (error) {
    state.draftTokens = tokenPath(state.draftTokens, group, key, previous)
    setStatus(state, `恢复失败：${errorMessage(error)}`, 'error')
  } finally {
    state.busy.delete(path)
    updateTokenSummary(wrapper, state)
    updatePreview(wrapper, state)
    renderNotice(wrapper, state)
  }
}

async function restoreAll(state, wrapper) {
  if (state.busy.has('__all__')) return
  const count = changedKeys(state.baseTokens, state.draftTokens, state.invalid).length
  if (!count) return
  const previous = clone(state.draftTokens)
  const previousInvalid = { ...state.invalid }
  const restored = clone(state.baseTokens)
  state.draftTokens = restored
  state.invalid = {}
  updatePreview(wrapper, state)
  updateTokenSummary(wrapper, state)
  if (!state.callbacks.restoreAll) {
    setStatus(state, `已恢复全部 ${count} 项预览。`, 'success')
    renderNotice(wrapper, state)
    return
  }
  state.busy.add('__all__')
  updateTokenSummary(wrapper, state)
  try {
    const result = await callCallback(state, state.callbacks.restoreAll, callbackPayload('restore-all', { count, tokens: clone(restored) }))
    const returned = resultTokens(result)
    if (returned) applyExternalTokens(state, returned)
    setStatus(state, `已恢复全部 ${count} 项。`, 'success')
  } catch (error) {
    state.draftTokens = previous
    state.invalid = previousInvalid
    setStatus(state, `全部恢复失败：${errorMessage(error)}`, 'error')
  } finally {
    state.busy.delete('__all__')
    updateTokenSummary(wrapper, state)
    updatePreview(wrapper, state)
    renderNotice(wrapper, state)
  }
}

function renderNotice(wrapper, state) {
  if (state.disposed || !wrapper) return
  const notice = wrapper.querySelector('[data-notice]')
  if (!notice) return
  notice.textContent = state.notice || ''
  notice.dataset.tone = state.noticeTone || ''
  notice.setAttribute('role', state.noticeTone === 'error' ? 'alert' : 'status')
}

function createDialogViewport(backdrop, doc) {
  const view = doc.defaultView
  const viewport = view?.visualViewport
  const update = () => {
    const height = Number(viewport?.height || view?.innerHeight)
    if (!Number.isFinite(height) || height <= 0) return
    const offsetTop = Number(viewport?.offsetTop || 0)
    backdrop.style.setProperty('--dsm-dialog-viewport-height', `${height}px`)
    backdrop.style.setProperty('--dsm-dialog-viewport-top', `${Number.isFinite(offsetTop) ? offsetTop : 0}px`)
  }
  update()
  viewport?.addEventListener?.('resize', update)
  viewport?.addEventListener?.('scroll', update)
  view?.addEventListener?.('resize', update)
  view?.addEventListener?.('orientationchange', update)
  return () => {
    viewport?.removeEventListener?.('resize', update)
    viewport?.removeEventListener?.('scroll', update)
    view?.removeEventListener?.('resize', update)
    view?.removeEventListener?.('orientationchange', update)
  }
}

function createSystemDialog(doc, state, wrapper, rerender, opener, setCloser) {
  const backdrop = makeElement(doc, 'div', 'dsm-dialog-backdrop')
  backdrop.dataset.dialog = 'create-system'
  let removeViewportListeners = createDialogViewport(backdrop, doc)
  const dialog = makeElement(doc, 'form', 'dsm-dialog')
  const titleId = `${state.instanceId}-create-title`
  dialog.setAttribute('role', 'dialog')
  dialog.setAttribute('aria-modal', 'true')
  dialog.setAttribute('aria-labelledby', titleId)
  const title = makeElement(doc, 'h2', '', '新建设计规范')
  title.id = titleId
  dialog.appendChild(title)
  const dialogMessage = makeElement(doc, 'p', '', '将当前样张的配色与样式保存为一套规范。')
  dialogMessage.setAttribute('role', 'status')
  dialog.appendChild(dialogMessage)
  const nameField = makeElement(doc, 'div', 'dsm-dialog-field')
  const nameLabel = makeElement(doc, 'label', '', '规范名称')
  const name = makeElement(doc, 'input', 'dsm-dialog-input')
  name.id = `${state.instanceId}-create-system-name`
  nameLabel.htmlFor = name.id
  name.type = 'text'
  name.required = true
  name.maxLength = MAX_NAME_LENGTH
  name.autocomplete = 'off'
  name.placeholder = '例如：清爽蓝白'
  nameField.appendChild(nameLabel)
  nameField.appendChild(name)
  dialog.appendChild(nameField)
  const descField = makeElement(doc, 'div', 'dsm-dialog-field')
  const descLabel = makeElement(doc, 'label', '', '说明（可选）')
  const desc = makeElement(doc, 'input', 'dsm-dialog-input')
  desc.id = `${state.instanceId}-create-system-description`
  descLabel.htmlFor = desc.id
  desc.type = 'text'
  desc.maxLength = 500
  desc.autocomplete = 'off'
  desc.placeholder = '这套规范适合什么场景？'
  descField.appendChild(descLabel)
  descField.appendChild(desc)
  dialog.appendChild(descField)
  let closed = false
  let submitting = false
  let unregisterBack = null
  const cleanupBackRegistration = (registration) => {
    if (typeof registration === 'function') return registration
    if (registration && typeof registration.unsubscribe === 'function') return () => registration.unsubscribe()
    if (registration && typeof registration.dispose === 'function') return () => registration.dispose()
    return null
  }
  const closeDialog = (force = false) => {
    if (closed || (submitting && !force)) return false
    closed = true
    try { unregisterBack?.() } catch {}
    unregisterBack = null
    removeViewportListeners?.()
    removeViewportListeners = null
    backdrop.remove()
    setCloser?.(null)
    opener?.focus?.()
    return true
  }
  const actions = makeElement(doc, 'div', 'dsm-dialog-actions')
  const cancel = makeElement(doc, 'button', 'dsm-button dsm-button--quiet', '取消')
  cancel.type = 'button'
  cancel.dataset.action = 'cancel-create-system'
  cancel.addEventListener('click', closeDialog)
  const create = makeElement(doc, 'button', 'dsm-button dsm-button--primary', '创建')
  create.type = 'submit'
  actions.appendChild(cancel)
  actions.appendChild(create)
  dialog.appendChild(actions)
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation?.()
      if (closeDialog()) return
      return
    }
    if (event.key !== 'Tab') return
    const focusable = [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])')]
      .filter((node) => !node.hidden && node.getAttribute('tabindex') !== '-1')
    if (!focusable.length) {
      event.preventDefault()
      dialog.tabIndex = -1
      dialog.focus()
      return
    }
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && doc.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && doc.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  })
  backdrop.addEventListener('click', (event) => { if (event.target === backdrop) closeDialog() })
  const registerBack = state.callbacks.registerSystemBack
  if (registerBack) {
    try {
      unregisterBack = cleanupBackRegistration(registerBack.fn.call(registerBack.owner, () => closeDialog()))
    } catch {}
  }
  setCloser?.(closeDialog)
  dialog.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (submitting) return
    const safeName = safeSystemName(name.value)
    if (!safeName) {
      name.setAttribute('aria-invalid', 'true')
      dialogMessage.textContent = '请输入有效的规范名称。'
      name.focus()
      return
    }
    if (!state.callbacks.createSystem) {
      closeDialog()
      setStatus(state, '未注入“创建设计规范”回调。', 'warning')
      renderNotice(wrapper, state)
      return
    }
    submitting = true
    cancel.disabled = true
    create.disabled = true
    try {
      const result = await callCallback(state, state.callbacks.createSystem, callbackPayload('create-system', {
        name: safeName, description: cleanText(desc.value, 500), tokens: clone(state.draftTokens),
      }))
      const created = result && result.system ? normalizeSystem(result.system, state.systems.length) : null
      if (created) state.systems = [created, ...state.systems.filter((item) => item.id !== created.id)]
      setStatus(state, `已创建设计规范「${safeName}」。`, 'success')
      submitting = false
      closeDialog()
      rerender()
    } catch (error) {
      submitting = false
      cancel.disabled = false
      create.disabled = false
      dialogMessage.setAttribute('role', 'alert')
      dialogMessage.textContent = `创建失败：${errorMessage(error)}`
    }
  })
  backdrop.appendChild(dialog)
  return backdrop
}

function buildSystemCard(doc, system, state, wrapper, rerender) {
  const card = makeElement(doc, 'article', 'dsm-system')
  card.dataset.systemId = system.id
  card.dataset.active = system.id === state.selectedSystemId ? 'true' : 'false'
  const swatches = makeElement(doc, 'span', 'dsm-swatches')
  swatches.setAttribute('aria-hidden', 'true')
  for (const color of systemSwatches(system)) {
    const swatch = makeElement(doc, 'i', 'dsm-swatch')
    swatch.style.backgroundColor = color
    swatches.appendChild(swatch)
  }
  card.appendChild(swatches)
  const main = makeElement(doc, 'div', 'dsm-system-main')
  const title = makeElement(doc, 'div', 'dsm-system-title')
  title.appendChild(makeElement(doc, 'strong', '', system.name))
  if (system.default) title.appendChild(makeElement(doc, 'span', 'dsm-default', '默认'))
  main.appendChild(title)
  if (system.description) main.appendChild(makeElement(doc, 'p', 'dsm-system-description', system.description))
  const meta = makeElement(doc, 'div', 'dsm-system-meta')
  meta.appendChild(makeElement(doc, 'span', '', `${Object.keys(system.tokens.colors).length} 个颜色`))
  meta.appendChild(makeElement(doc, 'span', '', `正文 ${system.tokens.fonts.sans.split(',')[0]}`))
  meta.appendChild(makeElement(doc, 'span', '', `圆角 ${system.tokens.radii.md}`))
  main.appendChild(meta)
  const actions = makeElement(doc, 'div', 'dsm-system-actions')
  const apply = makeElement(doc, 'button', 'dsm-system-action dsm-system-action--primary', '应用')
  apply.type = 'button'
  apply.dataset.action = 'apply-system'
  apply.addEventListener('click', () => applySystem(state, wrapper, system))
  actions.appendChild(apply)
  const copy = makeElement(doc, 'button', 'dsm-system-action', '复制')
  copy.type = 'button'
  copy.disabled = !state.callbacks.copySystem
  copy.dataset.action = 'copy-system'
  copy.addEventListener('click', () => copySystem(state, wrapper, system, rerender))
  actions.appendChild(copy)
  main.appendChild(actions)
  card.appendChild(main)
  return card
}

async function applySystem(state, wrapper, system) {
  const callback = state.callbacks.applySystem
  if (!callback) {
    applyExternalTokens(state, system.tokens)
    updatePreview(wrapper, state)
    updateTokenSummary(wrapper, state)
    setStatus(state, `已在预览中套用「${system.name}」；保存变量后才写入宿主。`, 'success')
    renderNotice(wrapper, state)
    return
  }
  try {
    const result = await callCallback(state, callback, callbackPayload('apply-system', { system: clone(system.raw || system), tokens: clone(system.tokens), id: system.id }))
    const returned = resultTokens(result)
    if (returned) applyExternalTokens(state, returned)
    state.selectedSystemId = system.id
    updatePreview(wrapper, state)
    updateTokenSummary(wrapper, state)
    setStatus(state, `已应用设计规范「${system.name}」。`, 'success')
  } catch (error) {
    setStatus(state, `应用失败：${errorMessage(error)}`, 'error')
  }
  renderNotice(wrapper, state)
}

async function copySystem(state, wrapper, system, rerender) {
  if (!state.callbacks.copySystem) {
    setStatus(state, '未注入“复制设计规范”回调。', 'warning')
    renderNotice(wrapper, state)
    return
  }
  try {
    const result = await callCallback(state, state.callbacks.copySystem, callbackPayload('copy-system', { system: clone(system.raw || system), tokens: clone(system.tokens), id: system.id }))
    const copied = result && result.system ? normalizeSystem(result.system, state.systems.length) : null
    if (copied) state.systems = [copied, ...state.systems]
    setStatus(state, `已提交复制「${system.name}」。`, 'success')
    if (copied && typeof rerender === 'function') rerender()
  } catch (error) {
    setStatus(state, `复制失败：${errorMessage(error)}`, 'error')
  }
  renderNotice(wrapper, state)
}

async function saveRules(state, wrapper, input) {
  const text = String(input.value || '').slice(0, MAX_RULES_LENGTH)
  if (!state.callbacks.rules) {
    state.rules = text
    setStatus(state, '规矩已更新到当前预览；未注入保存规矩回调。', 'warning')
    renderNotice(wrapper, state)
    return
  }
  try {
    await callCallback(state, state.callbacks.rules, callbackPayload('save-rules', { rules: text, text }))
    state.rules = text
    setStatus(state, '规矩已保存。', 'success')
  } catch (error) {
    setStatus(state, `规矩保存失败：${errorMessage(error)}`, 'error')
  }
  renderNotice(wrapper, state)
}

function selectComponent(state, wrapper, component) {
  const callback = state.callbacks.selectComponent
  if (!callback) {
    setStatus(state, `已选择组件「${component.name}」。`, 'success')
    renderNotice(wrapper, state)
    return
  }
  Promise.resolve(callCallback(state, callback, callbackPayload('select-component', { component: clone(component), components: clone(state.components) }))).then(() => {
    setStatus(state, `已选择组件「${component.name}」。`, 'success')
    renderNotice(wrapper, state)
  }).catch((error) => {
    setStatus(state, `组件操作失败：${errorMessage(error)}`, 'error')
    renderNotice(wrapper, state)
  })
}

function renderPreview(doc, state) {
  const body = makeElement(doc, 'div', 'dsm-preview-body')
  const preview = makeElement(doc, 'div', 'dsm-preview')
  preview.dataset.preview = 'true'
  injectTokens(preview, state.draftTokens)
  preview.setAttribute('aria-label', '设计规范实时预览')
  const top = makeElement(doc, 'div', 'dsm-preview-top')
  top.appendChild(makeElement(doc, 'strong', '', '实时样张'))
  top.appendChild(makeElement(doc, 'span', 'dsm-preview-tag', '强调色'))
  preview.appendChild(top)
  preview.appendChild(makeElement(doc, 'p', 'dsm-preview-copy', '颜色、字体、字号、间距、圆角和阴影会随着编辑即时更新。'))
  const card = makeElement(doc, 'div', 'dsm-preview-card')
  card.appendChild(makeElement(doc, 'small', '', '卡片表面 / 正文 / 弱化说明'))
  const actions = makeElement(doc, 'div', 'dsm-preview-actions')
  actions.appendChild(makeElement(doc, 'span', 'dsm-preview-button', '主要操作'))
  actions.appendChild(makeElement(doc, 'span', 'dsm-preview-button dsm-preview-button--secondary', '次要操作'))
  card.appendChild(actions)
  preview.appendChild(card)
  body.appendChild(preview)
  return body
}

function renderTokens(doc, state, wrapper) {
  const card = makeElement(doc, 'section', 'dsm-card')
  card.dataset.panel = 'tokens'
  const head = makeElement(doc, 'div', 'dsm-card-head')
  const copy = makeElement(doc, 'div')
  copy.appendChild(makeElement(doc, 'h2', '', '样张样式'))
  copy.appendChild(makeElement(doc, 'p', '', state.callbacks.saveToken ? '可逐项保存规范，不会改写当前网页。' : '仅供试色和预览，离开后不保留。'))
  head.appendChild(copy)
  const headActions = makeElement(doc, 'div', 'dsm-card-head-actions')
  const dirty = makeElement(doc, 'span', 'dsm-dirty', '未修改')
  dirty.dataset.dirtyCount = 'true'
  headActions.appendChild(dirty)
  const restore = makeElement(doc, 'button', 'dsm-button dsm-button--quiet', '恢复全部')
  restore.type = 'button'
  restore.dataset.action = 'restore-all'
  restore.addEventListener('click', () => restoreAll(state, wrapper))
  headActions.appendChild(restore)
  head.appendChild(headActions)
  card.appendChild(head)
  const groups = makeElement(doc, 'div', 'dsm-token-groups')
  for (const group of TOKEN_GROUPS) {
    const section = makeElement(doc, 'details', 'dsm-token-group')
    section.dataset.tokenGroup = group.id
    section.open = state.expanded.has(group.id)
    section.addEventListener('toggle', () => {
      if (section.open) state.expanded.add(group.id)
      else state.expanded.delete(group.id)
    })
    const groupHead = makeElement(doc, 'summary', 'dsm-token-group-head')
    groupHead.appendChild(makeElement(doc, 'span', 'dsm-token-group-title', group.label))
    groupHead.appendChild(makeElement(doc, 'span', 'dsm-token-group-hint', groupHint(group)))
    section.appendChild(groupHead)
    for (const key of group.keys) section.appendChild(buildTokenRow(doc, group, key, state, wrapper))
    groups.appendChild(section)
  }
  card.appendChild(groups)
  return card
}

function renderSystems(doc, state, wrapper, rerender, setDialogCloser) {
  const card = makeElement(doc, 'section', 'dsm-card')
  card.dataset.panel = 'systems'
  const head = makeElement(doc, 'div', 'dsm-card-head')
  const copy = makeElement(doc, 'div')
  copy.appendChild(makeElement(doc, 'h2', '', '设计规范'))
  copy.appendChild(makeElement(doc, 'p', '', state.callbacks.createSystem ? '可基于样张新建一套规范。' : '当前不能新建规范。'))
  head.appendChild(copy)
  const create = makeElement(doc, 'button', 'dsm-button dsm-button--primary', '新建')
  create.type = 'button'
  create.dataset.action = 'create-system'
  create.disabled = !state.callbacks.createSystem
  create.addEventListener('click', () => {
    const dialog = createSystemDialog(doc, state, wrapper, rerender, create, setDialogCloser)
    wrapper.appendChild(dialog)
    dialog.querySelector('input')?.focus()
  })
  head.appendChild(create)
  card.appendChild(head)
  const list = makeElement(doc, 'div', 'dsm-system-list')
  if (!state.systems.length) {
    const empty = makeElement(doc, 'div', 'dsm-system-empty')
    empty.appendChild(makeElement(doc, 'strong', '', '还没有设计规范'))
    if (state.callbacks.createSystem) empty.appendChild(doc.createTextNode(' 点击“新建”保存一套。'))
    list.appendChild(empty)
  } else for (const system of state.systems) list.appendChild(buildSystemCard(doc, system, state, wrapper, rerender))
  card.appendChild(list)
  return card
}

function renderRulesComponents(doc, state, wrapper) {
  const card = makeElement(doc, 'section', 'dsm-card')
  card.dataset.panel = 'rules-components'
  const head = makeElement(doc, 'div', 'dsm-card-head')
  const copy = makeElement(doc, 'div')
  copy.appendChild(makeElement(doc, 'h2', '', '项目规则与组件'))
  copy.appendChild(makeElement(doc, 'p', '', state.callbacks.rules ? '记录项目的设计要求。' : '可在这里查看规则，当前不能保存修改。'))
  head.appendChild(copy)
  card.appendChild(head)
  const layout = makeElement(doc, 'div', 'dsm-rules-layout')
  const rules = makeElement(doc, 'div', 'dsm-rules-pane')
  const rulesTitle = makeElement(doc, 'div', 'dsm-pane-title')
  rulesTitle.appendChild(makeElement(doc, 'span', '', '项目规矩'))
  rulesTitle.appendChild(makeElement(doc, 'small', '', state.callbacks.rules ? '可编辑' : '仅查看'))
  rules.appendChild(rulesTitle)
  const rulesInput = makeElement(doc, 'textarea', 'dsm-rules-input')
  rulesInput.dataset.rulesInput = 'true'
  rulesInput.setAttribute('aria-label', '项目设计规则')
  rulesInput.readOnly = !state.callbacks.rules
  rulesInput.value = state.rules
  rulesInput.maxLength = MAX_RULES_LENGTH
  rulesInput.placeholder = state.callbacks.rules ? '例如：主按钮只用主色；标题不超过两行。' : '暂无项目规则。'
  rulesInput.addEventListener('input', () => { state.rules = rulesInput.value.slice(0, MAX_RULES_LENGTH) })
  rules.appendChild(rulesInput)
  const ruleActions = makeElement(doc, 'div', 'dsm-rules-actions')
  const saveRulesButton = makeElement(doc, 'button', 'dsm-button dsm-button--primary', '保存规矩')
  saveRulesButton.type = 'button'
  saveRulesButton.dataset.action = 'save-rules'
  saveRulesButton.disabled = !state.callbacks.rules
  saveRulesButton.addEventListener('click', () => saveRules(state, wrapper, rulesInput))
  ruleActions.appendChild(saveRulesButton)
  rules.appendChild(ruleActions)
  layout.appendChild(rules)

  const components = makeElement(doc, 'div', 'dsm-components-pane')
  const componentsTitle = makeElement(doc, 'div', 'dsm-pane-title')
  componentsTitle.appendChild(makeElement(doc, 'span', '', '组件列表'))
  componentsTitle.appendChild(makeElement(doc, 'small', '', `${state.components.length} 项`))
  components.appendChild(componentsTitle)
  const list = makeElement(doc, 'div', 'dsm-component-list')
  list.dataset.components = 'true'
  if (!state.components.length && state.componentsLoading) list.appendChild(makeElement(doc, 'div', 'dsm-empty', '正在读取组件列表…'))
  else if (!state.components.length && state.componentsError) list.appendChild(makeElement(doc, 'div', 'dsm-empty', `组件列表读取失败：${state.componentsError}`))
  else if (!state.components.length) list.appendChild(makeElement(doc, 'div', 'dsm-empty', '此项目暂未提供组件。'))
  else for (const component of state.components) {
    const button = makeElement(doc, 'button', 'dsm-component')
    button.type = 'button'
    button.dataset.componentId = component.id
    button.disabled = component.disabled || !state.callbacks.selectComponent
    button.appendChild(makeElement(doc, 'span', 'dsm-component-name', component.name))
    if (component.description) button.appendChild(makeElement(doc, 'span', 'dsm-component-description', component.description))
    button.addEventListener('click', () => selectComponent(state, wrapper, component))
    list.appendChild(button)
  }
  components.appendChild(list)
  layout.appendChild(components)
  card.appendChild(layout)
  return card
}

function renderPageDesign(doc, state, wrapper, rerender) {
  const card = makeElement(doc, 'section', 'dsm-page-design')
  card.setAttribute('aria-labelledby', `${state.instanceId}-page-design-title`)
  const head = makeElement(doc, 'div', 'dsm-page-design-head')
  const copy = makeElement(doc, 'div')
  const title = makeElement(doc, 'h2', 'dsm-page-design-title', '当前页面样式')
  title.id = `${state.instanceId}-page-design-title`
  copy.appendChild(title)
  const pageName = state.pageDesign.fileName || (state.pageDesign.available ? '选中项将发给助手。' : '等待打开网页')
  copy.appendChild(makeElement(doc, 'p', 'dsm-page-design-copy', pageName))
  head.appendChild(copy)
  const refresh = makeElement(doc, 'button', 'dsm-button', '重新读取')
  refresh.type = 'button'
  refresh.dataset.action = 'refresh-page-design'
  refresh.disabled = !state.callbacks.refreshPageDesign || state.pageDesignBusy || state.pageDesignSending
  refresh.addEventListener('click', async () => {
    if (!state.callbacks.refreshPageDesign || state.pageDesignBusy || state.pageDesignSending) return
    state.pageDesignBusy = true
    state.pageDesignMessage = '正在读取当前页面…'
    state.pageDesignTone = ''
    rerender()
    try {
      const next = await callCallback(state, state.callbacks.refreshPageDesign, { action: 'refresh-page-design' })
      if (state.disposed) return
      state.pageDesign = normalizePageDesign(next)
      state.pageDrafts = Object.fromEntries(state.pageDesign.variables.map((item) => [item.name, item.value]))
      state.pageSelected = new Set()
      state.pageDesignMessage = state.pageDesign.available ? '已更新当前页面样式。' : '当前没有可读取的安全页面预览。'
      state.pageDesignTone = state.pageDesign.available ? 'success' : 'warning'
    } catch (error) {
      if (state.disposed) return
      state.pageDesignMessage = `读取失败：${errorMessage(error)}`
      state.pageDesignTone = 'error'
    } finally {
      state.pageDesignBusy = false
      if (!state.disposed) rerender()
    }
  })
  const tools = makeElement(doc, 'div', 'dsm-page-tools')
  if (state.navigate && (state.canOpen || state.pageDesign.available)) {
    const change = makeElement(doc, 'button', 'dsm-button', state.pageDesign.available ? '切换画面' : '打开项目')
    change.type = 'button'
    change.disabled = state.pageDesignBusy || state.pageDesignSending
    change.addEventListener('click', () => state.navigate(state.pageDesign.available ? 'canvas' : 'project'))
    tools.appendChild(change)
  }
  if (state.callbacks.refreshPageDesign) tools.appendChild(refresh)
  head.appendChild(tools)
  card.appendChild(head)

  if (!state.pageDesign.available) {
    card.appendChild(makeElement(doc, 'p', 'dsm-page-design-message', '没有当前安全页面预览。请先打开 HTML 页面或生成预览。'))
  } else if (!state.pageDesign.variables.length && !state.pageDesign.colors.length) {
    card.appendChild(makeElement(doc, 'p', 'dsm-page-design-message', '当前页面没有找到可查看的颜色或自定义样式变量。'))
  } else {
    if (state.pageDesign.colors.length) {
      card.appendChild(makeElement(doc, 'h3', 'dsm-pane-title', `页面用色 · ${state.pageDesign.colors.length} 项（只读）`))
      const colors = makeElement(doc, 'div', 'dsm-page-colors')
      colors.setAttribute('aria-label', '当前页面使用的颜色')
      for (const color of state.pageDesign.colors) {
        const item = makeElement(doc, 'span', 'dsm-page-color')
        item.setAttribute('aria-label', `${color.property}：${color.value}`)
        const chip = makeElement(doc, 'span', 'dsm-page-color-chip')
        chip.style.backgroundColor = color.value
        chip.setAttribute('aria-hidden', 'true')
        item.appendChild(chip)
        item.appendChild(makeElement(doc, 'span', '', `${color.property} · ${color.value}`))
        colors.appendChild(item)
      }
      card.appendChild(colors)
    } else {
      card.appendChild(makeElement(doc, 'p', 'dsm-page-design-message', '没有找到可预览的 CSS 颜色。'))
    }

    if (state.pageDesign.variables.length) {
      const variablesTitle = makeElement(doc, 'h3', 'dsm-pane-title', `可调样式 · ${state.pageDesign.variables.length} 项`)
      const hint = makeElement(doc, 'small', '', '勾选并确认新值')
      variablesTitle.appendChild(hint)
      card.appendChild(variablesTitle)
      const list = makeElement(doc, 'div', 'dsm-page-variables')
      for (const variable of state.pageDesign.variables) {
        const row = makeElement(doc, 'div', 'dsm-page-variable')
        const label = makeElement(doc, 'label', 'dsm-page-variable-name')
        const checkbox = makeElement(doc, 'input')
        checkbox.type = 'checkbox'
        checkbox.dataset.pageVariableSelect = variable.name
        checkbox.checked = state.pageSelected.has(variable.name)
        checkbox.disabled = state.pageDesignBusy || state.pageDesignSending
        checkbox.setAttribute('aria-label', `选择调整 ${variable.name}`)
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) state.pageSelected.add(variable.name)
          else state.pageSelected.delete(variable.name)
          updatePageRequestButton(wrapper, state)
        })
        label.appendChild(checkbox)
        const original = makeElement(doc, 'span', 'dsm-page-variable-copy', variable.name)
        original.appendChild(makeElement(doc, 'small', '', `原值 ${variable.value}`))
        label.appendChild(original)
        row.appendChild(label)
        const input = makeElement(doc, 'input', 'dsm-page-variable-value')
        input.type = 'text'
        input.value = state.pageDrafts[variable.name] ?? variable.value
        input.disabled = state.pageDesignBusy || state.pageDesignSending
        input.maxLength = MAX_CSS_VALUE
        if (input.value !== variable.value && !pageVariableValue(input.value)) input.setAttribute('aria-invalid', 'true')
        input.dataset.pageVariableValue = variable.name
        input.setAttribute('aria-label', `${variable.name} 的确认值`)
        input.setAttribute('autocomplete', 'off')
        const entry = makeElement(doc, 'div', 'dsm-page-variable-input')
        const palette = variable.isColor && /^#[\da-f]{6}$/i.test(variable.value) ? makeElement(doc, 'input', 'dsm-color-input') : null
        const updateValue = () => {
          state.pageDrafts[variable.name] = input.value
          if (palette && /^#[\da-f]{6}$/i.test(input.value)) palette.value = input.value
          input.setAttribute('aria-invalid', pageVariableValue(input.value) ? 'false' : 'true')
          updatePageRequestButton(wrapper, state)
        }
        if (palette) {
          palette.type = 'color'
          palette.disabled = input.disabled
          palette.value = /^#[\da-f]{6}$/i.test(input.value) ? input.value : variable.value
          palette.setAttribute('aria-label', `${variable.name} 选颜色`)
          palette.addEventListener('input', () => { input.value = palette.value; updateValue() })
          entry.appendChild(palette)
        }
        input.addEventListener('input', updateValue)
        entry.appendChild(input)
        row.appendChild(entry)
        list.appendChild(row)
      }
      card.appendChild(list)
      const actions = makeElement(doc, 'div', 'dsm-page-design-actions')
      const guide = makeElement(doc, 'span', 'dsm-page-guide')
      guide.dataset.pageRequestGuide = 'true'
      guide.setAttribute('role', 'status')
      actions.appendChild(guide)
      const send = makeElement(doc, 'button', 'dsm-button dsm-button--primary', state.pageDesignSending ? '正在发送…' : '发给助手')
      send.type = 'button'
      send.dataset.action = 'send-page-design-request'
      send.disabled = true
      send.addEventListener('click', () => sendPageDesignRequest(state, wrapper, rerender))
      actions.appendChild(send)
      card.appendChild(actions)
      if (!state.callbacks.sendPageDesignRequest) {
        card.appendChild(makeElement(doc, 'p', 'dsm-page-design-message', '当前没有可用会话。打开一个设计工作会话后，才能发送修改请求。'))
      } else {
        card.appendChild(makeElement(doc, 'p', 'dsm-page-design-message', '仅发送已勾选且改过的名称和新值，不改原文件。'))
      }
    } else {
      card.appendChild(makeElement(doc, 'p', 'dsm-page-design-message', '当前页面没有可调整的自定义变量。'))
      if (!state.callbacks.sendPageDesignRequest) {
        card.appendChild(makeElement(doc, 'p', 'dsm-page-design-message', '当前没有可用会话。打开一个设计工作会话后，才能发送修改请求。'))
      }
    }
  }
  if (state.pageDesignMessage) {
    const message = makeElement(doc, 'p', 'dsm-page-design-message', state.pageDesignMessage)
    message.dataset.tone = state.pageDesignTone
    message.setAttribute('role', state.pageDesignTone === 'error' ? 'alert' : 'status')
    card.appendChild(message)
  }
  return card
}

function pageVariableValue(input) {
  if (typeof input !== 'string') return null
  const value = input.trim()
  if (!value || value.length > MAX_CSS_VALUE || /[;{}<>\\\u0000-\u001f\u007f]/.test(value)
    || /\/\*|\*\/|(?:url|expression)\s*\(|(?:javascript|vbscript|data)\s*:/i.test(value)) return null
  return validateCssValue(value, '') || (/^var\(\s*--[A-Za-z0-9_-]{1,60}\s*\)$/i.test(value) ? value : null)
}

function updatePageRequestButton(wrapper, state) {
  const button = wrapper.querySelector('[data-action="send-page-design-request"]')
  const guide = wrapper.querySelector('[data-page-request-guide]')
  if (!button || !guide) return
  const checked = state.pageDesign.variables.filter(({ name }) => state.pageSelected.has(name))
  const changed = checked.filter(({ name, value }) => state.pageDrafts[name]?.trim() !== value)
  const invalid = changed.some(({ name }) => !pageVariableValue(state.pageDrafts[name]))
  guide.textContent = invalid ? '请修正无效值' : changed.length ? `将发送 ${changed.length} 项` : checked.length ? '请修改新值' : '请勾选要改的项'
  button.disabled = !state.callbacks.sendPageDesignRequest || state.pageDesignSending || state.pageDesignBusy || invalid || !changed.length
}

async function sendPageDesignRequest(state, wrapper, rerender) {
  if (!state.callbacks.sendPageDesignRequest || state.pageDesignSending || state.pageDesignBusy || state.disposed) return
  const changes = [...state.pageSelected].flatMap((name) => {
    const variable = state.pageDesign.variables.find((item) => item.name === name)
    const value = pageVariableValue(state.pageDrafts[name])
    return variable && value && value !== variable.value ? [{ name, value }] : []
  })
  if (!changes.length) {
    state.pageDesignMessage = '请选择变量并输入不同的新值，再发送请求。'
    state.pageDesignTone = 'warning'
    rerender()
    return
  }
  state.pageDesignSending = true
  state.pageDesignMessage = ''
  state.pageDesignTone = ''
  rerender()
  try {
    const result = await callCallback(state, state.callbacks.sendPageDesignRequest, { action: 'send-page-design-request', changes })
    if (state.disposed) return
    state.pageDesignMessage = result?.status === 'queued'
      ? '修改请求已排队，尚未更改文件。'
      : '修改请求已发送。'
    state.pageDesignTone = 'success'
  } catch (error) {
    if (state.disposed) return
    state.pageDesignMessage = `发送失败：${errorMessage(error)}`
    state.pageDesignTone = 'error'
  } finally {
    state.pageDesignSending = false
    if (!state.disposed) rerender()
  }
}

function renderLoading(doc) {
  const state = makeElement(doc, 'div', 'dsm-empty')
  state.setAttribute('role', 'status')
  state.textContent = '正在读取设计规范…'
  return state
}

/**
 * Mount the design-system editor.
 *
 * Context injection interface:
 * - state/getState(): { status, tokens, savedTokens, systems, rules, components }
 * - subscribe(listener): () => void (optional)
 * - callbacks or top-level callbacks:
 *   onTokenChange(payload), onSaveToken(payload), onRestoreToken(payload),
 *   onRestoreAll(payload), onApplySystem(payload), onCreateSystem(payload),
 *   onCopySystem(payload), onRules(payload), onSelectComponent(payload),
 *   getComponents(payload) (async list; alternatively state.components)
 * Payloads are objects with `action`; token actions also include group, key,
 * value, tokens and cssVariable. All UI-originated values have passed the
 * validators exported from this module. Callback return values may include
 * `{ tokens }` or `{ system }` to update the local preview/list.
 */
export function mount(root, context = {}) {
  if (!root || typeof root.appendChild !== 'function') throw new TypeError('mount(root, context) requires a DOM root.')
  if (!isRecord(context)) context = {}
  const doc = root.ownerDocument || globalThis.document
  if (!doc || typeof doc.createElement !== 'function') throw new TypeError('A DOM document is required to mount design-system UI.')
  addStyle(doc)

  const initial = snapshotFrom(context)
  const state = {
    ...initial,
    instanceId: `dsm-${++mountSequence}`,
    baseTokens: initial.savedTokens,
    draftTokens: initial.tokens,
    invalid: {},
    busy: new Set(),
    notice: '',
    noticeTone: '',
    componentsLoading: false,
    componentsError: '',
    disposed: false,
    callbacks: {
      changeToken: resolveCallback(context, ['onTokenChange', 'onChangeToken', 'changeToken', 'onTokenEdit']),
      saveToken: resolveCallback(context, ['onSaveToken', 'saveToken', 'onSaveVariable', 'saveVariable']),
      restoreToken: resolveCallback(context, ['onRestoreToken', 'restoreToken', 'onRestoreVariable', 'restoreVariable']),
      restoreAll: resolveCallback(context, ['onRestoreAll', 'restoreAll', 'onRestoreTokens', 'restoreTokens']),
      applySystem: resolveCallback(context, ['onApplySystem', 'applySystem', 'onApplyDesignSystem', 'applyDesignSystem', 'onApplyGuideline']),
      createSystem: resolveCallback(context, ['onCreateSystem', 'createSystem', 'onCreateDesignSystem', 'createDesignSystem']),
      copySystem: resolveCallback(context, ['onCopySystem', 'copySystem', 'onCopyDesignSystem', 'copyDesignSystem']),
      registerSystemBack: resolveCallback(context, ['registerSystemBackHandler']),
      rules: resolveCallback(context, ['onRules', 'onSaveRules', 'saveRules', 'onRuleChange']),
      listComponents: resolveCallback(context, ['onLoadComponents', 'getComponents', 'loadComponents', 'listComponents']),
      selectComponent: resolveCallback(context, ['onComponents', 'onComponent', 'onSelectComponent', 'onComponentSelect', 'selectComponent']),
      sendPageDesignRequest: resolveCallback(context, ['onSendPageDesignRequest', 'sendPageDesignRequest']),
      refreshPageDesign: resolveCallback(context, ['onRefreshPageDesign', 'refreshPageDesign']),
    },
    section: 'page',
    expanded: new Set(),
    navigate: typeof context.navigate === 'function' ? context.navigate.bind(context) : null,
    canOpen: Boolean(typeof context.workspace === 'string' && context.workspace.trim() && typeof context.contextKey === 'string' && context.contextKey.trim()),
    pageDesign: initial.pageDesign,
    pageDrafts: Object.fromEntries(initial.pageDesign.variables.map((item) => [item.name, item.value])),
    pageSelected: new Set(),
    pageDesignMessage: '',
    pageDesignTone: '',
    pageDesignSending: false,
    pageDesignBusy: false,
  }
  let disposed = false
  let unsubscribe = null
  let wrapper = null
  let closeCreateSystemDialog = null

  function refresh(nextValue) {
    if (disposed) return
    const next = snapshotFrom(context, nextValue)
    const dirty = changedKeys(state.baseTokens, state.draftTokens, state.invalid).length > 0
    state.status = next.status
    state.error = next.error
    state.tokenErrors = next.tokenErrors
    state.systems = next.systems
    state.rules = next.rules
    state.components = next.components
    state.pageDesign = next.pageDesign
    state.componentsLoading = false
    state.componentsError = ''
    state.selectedSystemId = next.selectedSystemId
    if (!dirty) {
      state.baseTokens = next.savedTokens
      state.draftTokens = next.tokens
      state.invalid = {}
    } else {
      state.baseTokens = next.savedTokens
    }
    render()
  }

  function render() {
    if (disposed) return
    closeCreateSystemDialog?.(true)
    closeCreateSystemDialog = null
    const active = doc.activeElement
    const activePath = active && active.dataset ? active.dataset.tokenInput || active.dataset.rulesInput || '' : ''
    const selectionStart = active && typeof active.selectionStart === 'number' ? active.selectionStart : null
    const selectionEnd = active && typeof active.selectionEnd === 'number' ? active.selectionEnd : null
    if (!wrapper) {
      wrapper = makeElement(doc, 'div', 'dsm-ui')
      root.appendChild(wrapper)
    }
    wrapper.replaceChildren()
    const shell = makeElement(doc, 'div', 'dsm-shell')
    const heading = makeElement(doc, 'div', 'dsm-heading')
    heading.setAttribute('role', 'group')
    heading.setAttribute('aria-label', '选择配色任务')
    const sections = new Map()
    const selectSection = (key) => {
      state.section = key
      for (const [name, { tab, region }] of sections) {
        tab.setAttribute('aria-pressed', String(name === key))
        region.hidden = name !== key
      }
    }
    for (const [key, label] of [['page', '当前网页'], ['sample', '试色预览'], ['library', '规范与组件']]) {
      const tab = makeElement(doc, 'button', 'dsm-button', label)
      const region = makeElement(doc, 'section', 'dsm-section')
      region.id = `${state.instanceId}-${key}`
      region.setAttribute('aria-label', label)
      tab.type = 'button'
      tab.dataset.section = key
      tab.setAttribute('aria-controls', region.id)
      tab.addEventListener('click', () => selectSection(key))
      heading.appendChild(tab)
      sections.set(key, { tab, region })
    }
    selectSection(state.section)
    shell.appendChild(heading)
    const notice = makeElement(doc, 'p', 'dsm-notice', '')
    notice.dataset.notice = 'true'
    shell.appendChild(notice)
    for (const { region } of sections.values()) shell.appendChild(region)
    sections.get('page').region.appendChild(renderPageDesign(doc, state, wrapper, render))
    const sample = sections.get('sample').region
    const library = sections.get('library').region
    if (state.status === 'loading' && !state.tokenErrors.length) {
      sample.appendChild(renderLoading(doc))
      library.appendChild(renderLoading(doc))
    } else {
      const layout = makeElement(doc, 'div', 'dsm-layout')
      layout.appendChild(renderTokens(doc, state, wrapper))
      const previewCard = makeElement(doc, 'section', 'dsm-card')
      const previewHead = makeElement(doc, 'div', 'dsm-card-head')
      const previewCopy = makeElement(doc, 'div')
      previewCopy.appendChild(makeElement(doc, 'h2', '', '效果示例'))
      previewCopy.appendChild(makeElement(doc, 'p', '', '样张使用 CSS tokens，不代表当前网页。'))
      previewHead.appendChild(previewCopy)
      previewCard.appendChild(previewHead)
      previewCard.appendChild(renderPreview(doc, state))
      layout.appendChild(previewCard)
      sample.appendChild(layout)
      library.appendChild(renderSystems(doc, state, wrapper, render, (closer) => { closeCreateSystemDialog = closer }))
      library.appendChild(renderRulesComponents(doc, state, wrapper))
    }
    if (state.status === 'error' && state.error) {
      setStatus(state, `读取失败：${state.error}`, 'error')
    } else if (state.tokenErrors.length) {
      setStatus(state, `有 ${state.tokenErrors.length} 项外部 token 无效，已使用安全默认值。`, 'warning')
    }
    wrapper.appendChild(shell)
    updatePageRequestButton(wrapper, state)
    renderNotice(wrapper, state)
    updateTokenSummary(wrapper, state)
    updatePreview(wrapper, state)
    if (activePath) {
      const escapedPath = typeof globalThis.CSS?.escape === 'function' ? globalThis.CSS.escape(activePath) : activePath.replace(/(["\\])/g, '\\$1')
      const focus = wrapper.querySelector(`[data-token-input="${escapedPath}"]`) || wrapper.querySelector('[data-rules-input]')
      if (focus) {
        focus.focus({ preventScroll: true })
        if (selectionStart !== null && typeof focus.setSelectionRange === 'function') focus.setSelectionRange(selectionStart, selectionEnd ?? selectionStart)
      }
    }
  }

  render()
  if (!state.components.length && state.callbacks.listComponents) {
    state.componentsLoading = true
    render()
    Promise.resolve().then(() => callCallback(state, state.callbacks.listComponents, callbackPayload('list-components', {}))).then((result) => {
      if (disposed) return
      const list = Array.isArray(result) ? result : isRecord(result) ? result.components ?? result.items : null
      state.components = normalizeComponents(list)
      state.componentsLoading = false
      render()
    }).catch((error) => {
      if (disposed) return
      state.componentsLoading = false
      state.componentsError = errorMessage(error)
      render()
    })
  }
  const subscribe = resolveCallback(context, ['subscribe', 'onSubscribe'])
  if (subscribe) {
    try {
      const maybe = subscribe.fn.call(subscribe.owner, refresh)
      if (typeof maybe === 'function') unsubscribe = maybe
    } catch (error) {
      setStatus(state, `订阅失败：${errorMessage(error)}`, 'error')
      render()
    }
  }

  return () => {
    if (disposed) return
    disposed = true
    state.disposed = true
    if (typeof unsubscribe === 'function') {
      try { unsubscribe() } catch {}
    }
    closeCreateSystemDialog?.(true)
    closeCreateSystemDialog = null
    if (wrapper && wrapper.parentNode) wrapper.parentNode.removeChild(wrapper)
    wrapper = null
  }
}

export { STYLE_TEXT }
