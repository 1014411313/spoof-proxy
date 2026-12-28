import { createHash } from 'node:crypto'

const VAR_NAME = /^--[A-Za-z0-9_-]{1,60}$/
const MAX_CSS_BYTES = 512 * 1024
const NAMED_COLORS = Object.freeze({
  black: [0, 0, 0],
  blue: [0, 0, 255],
  gray: [128, 128, 128],
  green: [0, 128, 0],
  grey: [128, 128, 128],
  orange: [255, 165, 0],
  red: [255, 0, 0],
  white: [255, 255, 255],
})

const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
const finite = (value) => typeof value === 'number' && Number.isFinite(value)
const plainRecord = (value) => value !== null && typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
function trimComments(value) {
  let result = ''
  let quote = ''
  for (let index = 0; index < value.length; index++) {
    const char = value[index]
    if (quote) {
      result += char
      if (char.charCodeAt(0) === 92) {
        result += value[++index] || ''
        continue
      }
      if (char === '\\\\') result += value[++index] || ''
      else if (char === quote) quote = ''
    } else if (char === '"' || char === "'") {
      quote = char
      result += char
    } else if (char === '/' && value[index + 1] === '*') {
      const close = value.indexOf('*/', index + 2)
      if (close < 0) return ''
      result += ' '
      index = close + 1
    } else result += char
  }
  return result.trim()
}

function maskCss(css) {
  return css.replace(
    /url\(\s*(?:"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'|(?:\\(?:[0-9a-f]{1,6}[ \t\r\n\f]?|[^\r\n\f])|[^)'"\s\\])+)\s*\)|\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'|\\[\s\S]/gi,
    (part) => (part.startsWith('/*') ? part.replace(/[^\n]/g, ' ') : part.replace(/[^\n]/g, '_')),
  )
}

function isRootSelector(selector) {
  const parts = selector.split(',').map((part) => part.trim().toLowerCase())
  return parts.length > 0 && parts.every((part) => part === ':root' || part === 'html')
}

function rootBlocks(masked) {
  const blocks = []
  const stack = []
  let start = 0
  let parentheses = 0
  let brackets = 0
  for (let index = 0; index < masked.length; index++) {
    const char = masked[index]
    if (char === '(') parentheses++
    else if (char === ')' && parentheses > 0) parentheses--
    else if (!parentheses && char === '[') brackets++
    else if (!parentheses && char === ']' && brackets > 0) brackets--
    else if (!parentheses && !brackets && char === '{') {
      const selector = masked.slice(start, index).trim()
      const item = { selector, depth: stack.length + 1, open: index }
      stack.push(item)
      if (item.depth === 1 && isRootSelector(selector)) blocks.push(item)
      start = index + 1
    } else if (!parentheses && !brackets && char === '}') {
      const closed = stack.pop()
      if (closed && closed.depth === 1 && isRootSelector(closed.selector)) closed.close = index
      start = index + 1
    } else if (!parentheses && !brackets && char === ';' && stack.length === 0) {
      start = index + 1
    }
  }
  return blocks.filter((block) => Number.isInteger(block.close))
}

function declarationSegments(masked, from, to) {
  const out = []
  let start = from
  let parentheses = 0
  let brackets = 0
  let braces = 0
  for (let index = from; index < to; index++) {
    const char = masked[index]
    if (char === '(') parentheses++
    else if (char === ')' && parentheses > 0) parentheses--
    else if (!parentheses && char === '[') brackets++
    else if (!parentheses && char === ']' && brackets > 0) brackets--
    else if (!parentheses && !brackets && char === '{') {
      braces++
      if (braces === 1) start = index + 1
    } else if (!parentheses && !brackets && char === '}' && braces > 0) {
      braces--
      if (braces === 0) start = index + 1
    } else if (!parentheses && !brackets && !braces && char === ';') {
      out.push({ start, end: index })
      start = index + 1
    }
  }
  if (braces === 0 && masked.slice(start, to).trim()) out.push({ start, end: to })
  return out
}

function variableDeclarations(css, masked, block) {
  const declarations = []
  for (const segment of declarationSegments(masked, block.open + 1, block.close)) {
    const maskedText = masked.slice(segment.start, segment.end)
    const match = /^\s*(--[A-Za-z0-9_-]{1,60})\s*:\s*/.exec(maskedText)
    if (!match) continue
    const rawText = css.slice(segment.start, segment.end)
    const colonEnd = match[0].length
    let valueStart = colonEnd
    while (valueStart < rawText.length && /\s/.test(rawText[valueStart])) valueStart++
    let valueEnd = rawText.length
    while (valueEnd > valueStart && /\s/.test(rawText[valueEnd - 1])) valueEnd--
    const maskedTail = maskedText.slice(valueStart, valueEnd)
    const important = /\s*!important\s*$/i.exec(maskedTail)
    if (important) {
      valueEnd = valueStart + important.index
      while (valueEnd > valueStart && /\s/.test(rawText[valueEnd - 1])) valueEnd--
    }
    const rawValue = rawText.slice(valueStart, valueEnd)
    const value = trimComments(rawValue)
    if (!value) continue
    declarations.push({
      name: match[1],
      value,
      rawValue,
      important: !!important,
      start: segment.start + valueStart,
      end: segment.start + valueEnd,
      selector: block.selector,
    })
  }
  return declarations
}

export function parseCssVariables(input) {
  if (typeof input !== 'string') return { declarations: [], variables: {}, errors: ['CSS 内容必须是字符串'] }
  if (Buffer.byteLength(input, 'utf8') > MAX_CSS_BYTES) return { declarations: [], variables: {}, errors: ['CSS 文件超过 512 KB'] }
  const masked = maskCss(input)
  const declarations = rootBlocks(masked).flatMap((block) => variableDeclarations(input, masked, block))
  const variables = Object.create(null)
  for (const declaration of declarations) variables[declaration.name] = declaration.value
  return { declarations, variables, errors: [] }
}

function hueToDegrees(value) {
  const match = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(deg|rad|turn)?$/i.exec(value)
  if (!match) return null
  const number = Number(match[1])
  const unit = (match[2] || 'deg').toLowerCase()
  const degrees = unit === 'rad' ? number * 180 / Math.PI : unit === 'turn' ? number * 360 : number
  return Number.isFinite(degrees) ? ((degrees % 360) + 360) % 360 : null
}

function parseAlpha(value) {
  if (value === undefined) return 1
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)%?$/.test(value)) return null
  const percent = value.endsWith('%')
  const number = Number.parseFloat(value)
  const alpha = percent ? number / 100 : number
  return Number.isFinite(alpha) && alpha >= 0 && alpha <= 1 ? alpha : null
}

function parseRgbChannel(value) {
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)%?$/.test(value)) return null
  const percent = value.endsWith('%')
  const number = Number.parseFloat(value)
  if (!Number.isFinite(number)) return null
  const channel = percent ? number * 2.55 : number
  return channel >= 0 && channel <= 255 ? Math.round(channel) : null
}

function parseFunctionalParts(body) {
  const slash = body.split('/')
  if (slash.length > 2) return null
  const channelText = slash[0].trim()
  let channels
  let alpha = slash.length === 2 ? slash[1].trim() : undefined
  if (channelText.includes(',')) {
    if (slash.length !== 1) return null
    channels = channelText.split(',').map((part) => part.trim())
    if (channels.some((part) => !part)) return null
    if (channels.length === 4) alpha = channels.pop()
  } else {
    channels = channelText.split(/\s+/).filter(Boolean)
  }
  return channels.length === 3 && alpha !== '' ? { channels, alpha } : null
}

function hslToRgb(hue, saturation, lightness) {
  const h = ((hue % 360) + 360) % 360 / 360
  const s = saturation / 100
  const l = lightness / 100
  const chroma = (1 - Math.abs(2 * l - 1)) * s
  const section = h * 6
  const x = chroma * (1 - Math.abs(section % 2 - 1))
  let rgb
  if (section < 1) rgb = [chroma, x, 0]
  else if (section < 2) rgb = [x, chroma, 0]
  else if (section < 3) rgb = [0, chroma, x]
  else if (section < 4) rgb = [0, x, chroma]
  else if (section < 5) rgb = [x, 0, chroma]
  else rgb = [chroma, 0, x]
  const offset = l - chroma / 2
  return rgb.map((channel) => Math.round((channel + offset) * 255))
}

function fromOklab(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
  return linear.map((channel) => {
    const safe = clamp(channel, 0, 1)
    const gamma = safe <= 0.0031308 ? 12.92 * safe : 1.055 * safe ** (1 / 2.4) - 0.055
    return Math.round(clamp(gamma, 0, 1) * 255)
  })
}

export function parseColor(input) {
  if (typeof input !== 'string') return null
  const value = input.trim().toLowerCase()
  if (!value || value === 'transparent' || value === 'currentcolor' || value === 'inherit') return null
  if (Object.hasOwn(NAMED_COLORS, value)) return { rgb: [...NAMED_COLORS[value]], alpha: 1 }
  const hex = /^#([0-9a-f]{3,8})$/i.exec(value)
  if (hex) {
    const digits = hex[1]
    if (![3, 4, 6, 8].includes(digits.length)) return null
    const expanded = digits.length <= 4 ? [...digits].map((digit) => digit + digit).join('') : digits
    const rgb = [0, 2, 4].map((index) => Number.parseInt(expanded.slice(index, index + 2), 16))
    const alpha = expanded.length === 8 ? Number.parseInt(expanded.slice(6, 8), 16) / 255 : 1
    return { rgb, alpha }
  }

  const functionMatch = /^(rgb|rgba|hsl|hsla|oklch)\((.*)\)$/i.exec(value)
  if (!functionMatch) return null
  const [, kind, body] = functionMatch
  const parts = parseFunctionalParts(body)
  if (!parts) return null
  const alpha = parseAlpha(parts.alpha)
  if (alpha === null) return null
  if (kind.startsWith('rgb')) {
    const rgb = parts.channels.map(parseRgbChannel)
    return rgb.every(Number.isInteger) ? { rgb, alpha } : null
  }
  if (kind.startsWith('hsl')) {
    const hue = hueToDegrees(parts.channels[0])
    const saturation = /^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(parts.channels[1]) ? Number.parseFloat(parts.channels[1]) : NaN
    const lightness = /^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(parts.channels[2]) ? Number.parseFloat(parts.channels[2]) : NaN
    if (hue === null || !Number.isFinite(saturation) || !Number.isFinite(lightness) || saturation < 0 || saturation > 100 || lightness < 0 || lightness > 100) return null
    return { rgb: hslToRgb(hue, saturation, lightness), alpha }
  }
  const lightnessText = parts.channels[0]
  const lightnessPercent = /^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(lightnessText)
  const lightnessNumber = /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(lightnessText)
  const lightness = lightnessPercent ? Number.parseFloat(lightnessText) / 100 : Number(lightnessText)
  const chromaText = parts.channels[1]
  const chromaPercent = /^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(chromaText)
  const chromaNumber = /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(chromaText)
  const chroma = chromaPercent ? Number.parseFloat(chromaText) * 0.004 : Number(chromaText)
  const hue = parts.channels[2] === 'none' ? 0 : hueToDegrees(parts.channels[2])
  if ((!lightnessPercent && !lightnessNumber) || (!chromaPercent && !chromaNumber) || !Number.isFinite(lightness) || lightness < 0 || lightness > 1 || !Number.isFinite(chroma) || chroma < 0 || hue === null) return null
  const radians = hue * Math.PI / 180
  return { rgb: fromOklab(lightness, chroma * Math.cos(radians), chroma * Math.sin(radians)), alpha }
}

export function colorToHex(color) {
  const parsed = Array.isArray(color) ? { rgb: color.slice(0, 3), alpha: color[3] ?? 1 } : plainRecord(color) ? color : null
  if (!parsed || !Array.isArray(parsed.rgb) || parsed.rgb.length !== 3 || !parsed.rgb.every((value) => finite(value) && value >= 0 && value <= 255) ||
    !finite(parsed.alpha) || parsed.alpha < 0 || parsed.alpha > 1) return null
  const rgb = parsed.rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')
  if (parsed.alpha === 1) return `#${rgb}`
  return `#${rgb}${Math.round(parsed.alpha * 255).toString(16).padStart(2, '0')}`
}

function colorInput(input) {
  if (typeof input === 'string') return parseColor(input)
  if (Array.isArray(input) && input.length >= 3) {
    const rgb = input.slice(0, 3)
    const alpha = input.length > 3 ? input[3] : 1
    return rgb.every((value) => finite(value) && value >= 0 && value <= 255) && finite(alpha) && alpha >= 0 && alpha <= 1 ? { rgb, alpha } : null
  }
  if (plainRecord(input) && Array.isArray(input.rgb)) return colorInput([...input.rgb, input.alpha ?? 1])
  return null
}

function linearChannel(value) {
  const channel = value / 255
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

export function relativeLuminance(input) {
  const color = colorInput(input)
  if (!color || color.alpha !== 1) return null
  const [red, green, blue] = color.rgb.map(linearChannel)
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

export function contrastRatio(foreground, background) {
  const fg = colorInput(foreground)
  const bg = colorInput(background)
  if (!fg || !bg) return null
  const opaqueBg = bg.alpha === 1 ? bg.rgb : null
  if (!opaqueBg) return null
  const composite = fg.alpha === 1 ? fg.rgb : fg.rgb.map((channel, index) => channel * fg.alpha + opaqueBg[index] * (1 - fg.alpha))
  const first = relativeLuminance(composite)
  const second = relativeLuminance(opaqueBg)
  if (!finite(first) || !finite(second)) return null
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

export function contrastReport(foreground, background) {
  const ratio = contrastRatio(foreground, background)
  if (ratio === null) return { ratio: null, aaNormal: null, aaLarge: null, aaaNormal: null, aaaLarge: null }
  return {
    ratio,
    aaNormal: ratio >= 4.5,
    aaLarge: ratio >= 3,
    aaaNormal: ratio >= 7,
    aaaLarge: ratio >= 4.5,
  }
}

export function parseFontStack(input) {
  if (typeof input !== 'string') return null
  const value = input.trim()
  if (!value || value.length > 200 || /[;{}<>\\\n\r]|\/\*|\*\/|@import|url\s*\(|expression\s*\(/i.test(value)) return null
  const families = []
  let current = ''
  let quote = ''
  for (const char of value) {
    if (quote) {
      if (char === quote) quote = ''
      else if (char === '\\') return null
      else current += char
    } else if (char === '"' || char === "'") {
      if (current.trim()) return null
      quote = char
    } else if (char === ',') {
      const family = current.trim()
      if (!family) return null
      families.push(family)
      current = ''
    } else current += char
  }
  if (quote) return null
  const finalFamily = current.trim()
  if (!finalFamily) return null
  families.push(finalFamily)
  if (families.some((family) => !/^[\p{L}\p{N} _.-]{1,80}$/u.test(family))) return null
  return { value, families }
}

const LENGTH_RE = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(px|rem|em|%|vw|vh|vmin|vmax|ch|ex)?$/i

export function parseLength(input, { allowNegative = false, max = 100000 } = {}) {
  if (typeof input === 'number') {
    if (!finite(input) || (!allowNegative && input < 0) || Math.abs(input) > max) return null
    return { value: input, unit: 'px', css: `${input}px` }
  }
  if (typeof input !== 'string') return null
  const value = input.trim()
  const match = LENGTH_RE.exec(value)
  if (!match) return null
  const number = Number(match[1])
  const unit = (match[2] || 'px').toLowerCase()
  if (!finite(number) || (!allowNegative && number < 0) || Math.abs(number) > max) return null
  return { value: number, unit, css: `${number}${unit}` }
}

export function parseRadius(input) {
  return parseLength(input, { max: 512 })
}

export function parseSpacing(input) {
  return parseLength(input, { max: 100000 })
}

function splitTopLevel(input, separator) {
  const parts = []
  let start = 0
  let depth = 0
  let quote = ''
  for (let index = 0; index < input.length; index++) {
    const char = input[index]
    if (quote) {
      if (char === '\\') index++
      else if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '(') depth++
    else if (char === ')' && depth > 0) depth--
    else if (char === separator && depth === 0) {
      parts.push(input.slice(start, index).trim())
      start = index + 1
    }
  }
  if (quote || depth !== 0) return null
  parts.push(input.slice(start).trim())
  return parts
}

function splitShadowWords(input) {
  const words = []
  let start = -1
  let depth = 0
  for (let index = 0; index < input.length; index++) {
    const char = input[index]
    if (char === '(') depth++
    else if (char === ')' && depth > 0) depth--
    if (/\s/.test(char) && depth === 0) {
      if (start >= 0) words.push(input.slice(start, index))
      start = -1
    } else if (start < 0) start = index
  }
  if (depth !== 0) return null
  if (start >= 0) words.push(input.slice(start))
  return words
}

export function parseShadow(input) {
  if (typeof input !== 'string' || input.length > 512 || /[;{}<>\\\n\r]|\/\*|\*\//.test(input)) return null
  const value = input.trim()
  if (value === 'none') return { value, layers: [] }
  const parts = splitTopLevel(value, ',')
  if (!parts || !parts.length || parts.length > 8 || parts.some((part) => !part)) return null
  const layers = []
  for (const part of parts) {
    const words = splitShadowWords(part)
    if (!words) return null
    let inset = false
    let color = null
    const lengths = []
    for (const word of words) {
      if (word === 'inset' && !inset) {
        inset = true
        continue
      }
      const parsedColor = parseColor(word)
      if (parsedColor) {
        if (color) return null
        color = { ...parsedColor, hex: colorToHex(parsedColor) }
        continue
      }
      const reference = /^var\(\s*(--[A-Za-z0-9_-]{1,60})\s*\)$/.exec(word)
      if (reference && !color) {
        color = { reference: reference[1] }
        continue
      }
      const length = parseLength(word, { allowNegative: true, max: 10000 })
      if (!length) return null
      lengths.push(length)
    }
    if (lengths.length < 2 || lengths.length > 4) return null
    if (lengths.length > 2 && lengths[2].value < 0) return null
    layers.push({ inset, lengths, color })
  }
  return { value, layers }
}

function categoryOf(name) {
  if (/^--(?:color|colour)-[A-Za-z0-9_-]+$/.test(name)) return 'color'
  if (/^--font-[A-Za-z0-9_-]+$/.test(name)) return 'font'
  if (/^--radius-[A-Za-z0-9_-]+$/.test(name)) return 'radius'
  if (/^--(?:space|spacing|gap|inset)-[A-Za-z0-9_-]+$/.test(name)) return 'spacing'
  if (/^--(?:text|font-size|size)-[A-Za-z0-9_-]+$/.test(name)) return 'size'
  if (/^--shadow-[A-Za-z0-9_-]+$/.test(name)) return 'shadow'
  return 'other'
}

export function normalizeToken(name, input) {
  if (!VAR_NAME.test(name) || typeof input !== 'string') return null
  const value = input.trim()
  const category = categoryOf(name)
  if (category === 'color') {
    const reference = /^var\(\s*(--[A-Za-z0-9_-]{1,60})\s*\)$/.exec(value)
    if (reference) return { name, category, value, reference: reference[1] }
    const color = parseColor(value)
    return color ? { name, category, value, color, hex: colorToHex(color) } : null
  }
  if (category === 'font') {
    const font = parseFontStack(value)
    return font ? { name, category, ...font } : null
  }
  if (category === 'radius') {
    const radius = parseRadius(value)
    return radius ? { name, category, ...radius } : null
  }
  if (category === 'spacing' || category === 'size') {
    const length = parseSpacing(value)
    return length && (category !== 'size' || length.value > 0) ? { name, category, ...length } : null
  }
  if (category === 'shadow') {
    const shadow = parseShadow(value)
    return shadow ? { name, category, ...shadow } : null
  }
  return { name, category, value }
}

export function normalizeTokens(input) {
  const parsed = typeof input === 'string' ? parseCssVariables(input) : input
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.declarations)) {
    return { variables: {}, colors: {}, fonts: {}, radius: {}, spacing: {}, sizes: {}, shadows: {}, other: {}, errors: ['需要 CSS 文本或 parseCssVariables() 的结果'] }
  }
  const variables = Object.create(null)
  for (const declaration of parsed.declarations) variables[declaration.name] = declaration.value
  const model = { variables, colors: {}, fonts: {}, radius: {}, spacing: {}, sizes: {}, shadows: {}, other: {}, errors: [...(parsed.errors || [])] }
  for (const [name, value] of Object.entries(variables)) {
    const token = normalizeToken(name, value)
    if (!token) {
      model.errors.push(`${name} 的值无法规范化`)
      continue
    }
    const group = token.category === 'color' ? 'colors' : token.category === 'font' ? 'fonts' : token.category === 'radius' ? 'radius' : token.category === 'spacing' ? 'spacing' : token.category === 'size' ? 'sizes' : token.category === 'shadow' ? 'shadows' : 'other'
    model[group][name] = token
  }
  return model
}

function safeCustomValue(input) {
  const value = input.trim()
  if (!value || value.length > 512 || /[;{}<>\\\n\r"'!]|\/\*|\*\/|\/\//.test(value) ||
    /(?:url|expression)\s*\(/i.test(value) || !/^[A-Za-z0-9 _.,()%+#*\/-]+$/.test(value)) return null
  let depth = 0
  for (const char of value) {
    if (char === '(') depth++
    else if (char === ')' && --depth < 0) return null
  }
  return depth === 0 ? value : null
}

function normalizeWriteValue(name, input) {
  if (!VAR_NAME.test(name) || typeof input !== 'string' || input.length > 512) return { ok: false, reason: '变量名或值格式无效' }
  const token = normalizeToken(name, input)
  if (!token) return { ok: false, reason: '不支持该变量类型或值' }
  if (token.category === 'color') return { ok: true, value: token.hex || token.value }
  if (token.category === 'font') return { ok: true, value: token.value }
  if (token.category === 'radius' || token.category === 'spacing' || token.category === 'size') return { ok: true, value: token.css }
  if (token.category === 'shadow') return { ok: true, value: token.value }
  const safe = safeCustomValue(input)
  return safe ? { ok: true, value: safe } : { ok: false, reason: 'CSS 变量值包含不安全语法' }
}

function relativePath(input) {
  if (typeof input !== 'string' || !input || input.includes('\0')) return null
  const path = input.replace(/\\/g, '/')
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.split('/').some((part) => !part || part === '.' || part === '..' || part.startsWith('.'))) return null
  return path
}

function fingerprint(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function normalizeUpdates(updates) {
  if (Array.isArray(updates)) return updates
  if (plainRecord(updates)) return Object.entries(updates)
  return []
}

export async function planCssVariableWrites(adapter, updates) {
  if (!adapter || ['listFiles', 'readText', 'isOwnedFile', 'isSymlink'].some((method) => typeof adapter[method] !== 'function')) {
    return { ok: false, files: [], missing: [], errors: ['adapter 必须提供 listFiles()、readText(path)、isOwnedFile(path)、isSymlink(path)'] }
  }
  const entries = normalizeUpdates(updates)
  const normalized = new Map()
  const errors = []
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length < 2 || typeof entry[0] !== 'string') {
      errors.push({ name: '', reason: '更新项必须是 [变量名, 值]' })
      continue
    }
    const [name, input] = entry
    const result = normalizeWriteValue(name, input)
    if (!result.ok) errors.push({ name, reason: result.reason })
    else normalized.set(name, result.value)
  }
  if (!normalized.size) return { ok: errors.length === 0, files: [], missing: [], errors }

  let listed
  try { listed = await adapter.listFiles({ extensions: ['.css'] }) } catch (error) {
    return { ok: false, files: [], missing: [...normalized.keys()], errors: [...errors, { name: '', reason: `读取文件清单失败：${String(error?.message || error).slice(0, 120)}` }] }
  }
  if (!Array.isArray(listed)) return { ok: false, files: [], missing: [...normalized.keys()], errors: [...errors, { name: '', reason: 'adapter.listFiles() 必须返回数组' }] }
  const files = []
  const seenPaths = new Set()
  for (const item of listed) {
    const record = typeof item === 'string' ? { path: item } : item
    const path = relativePath(record?.path)
    if (!path || !/\.css$/i.test(path) || record?.owned === false || record?.symlink === true) continue
    if (seenPaths.has(path)) continue
    seenPaths.add(path)
    try {
      if (!(await adapter.isOwnedFile(path)) || await adapter.isSymlink(path)) continue
      files.push(path)
    } catch (error) {
      errors.push({ name: '', path, reason: `安全检查失败：${String(error?.message || error).slice(0, 120)}` })
    }
  }
  files.sort((left, right) => (left === 'tokens.css' ? -1 : right === 'tokens.css' ? 1 : left.localeCompare(right)))

  const staged = []
  const found = new Set()
  for (const path of files) {
    let source
    try { source = await adapter.readText(path) } catch (error) {
      errors.push({ name: '', path, reason: `读取失败：${String(error?.message || error).slice(0, 120)}` })
      continue
    }
    if (typeof source !== 'string') {
      errors.push({ name: '', path, reason: 'adapter.readText(path) 必须返回字符串' })
      continue
    }
    if (Buffer.byteLength(source, 'utf8') > MAX_CSS_BYTES) {
      errors.push({ name: '', path, reason: 'CSS 文件超过 512 KB，未规划写回' })
      continue
    }
    const parsed = parseCssVariables(source)
    const edits = []
    for (const declaration of parsed.declarations) {
      if (!normalized.has(declaration.name)) continue
      found.add(declaration.name)
      const after = normalized.get(declaration.name)
      if (declaration.value === after) continue
      if (declaration.rawValue.includes('/*') || declaration.rawValue.includes('*/')) {
        errors.push({ name: declaration.name, path, reason: '变量值内含注释，拒绝覆盖以保留原文' })
        continue
      }
      edits.push({ name: declaration.name, start: declaration.start, end: declaration.end, before: declaration.value, after })
    }
    if (!edits.length) continue
    let content = source
    for (const edit of edits.slice().sort((left, right) => right.start - left.start)) {
      content = content.slice(0, edit.start) + edit.after + content.slice(edit.end)
    }
    staged.push({ path, expectedHash: fingerprint(source), content, changes: edits.map(({ name, before, after }) => ({ name, before, after })) })
  }
  const missing = [...normalized.keys()].filter((name) => !found.has(name))
  return { ok: errors.length === 0 && missing.length === 0, files: staged, missing, errors }
}

export const TOKEN_ADAPTER_METHODS = Object.freeze(['listFiles', 'readText', 'isOwnedFile', 'isSymlink'])
