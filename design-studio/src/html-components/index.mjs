import { decodeEntities, lineAt, tokenize } from '../../vendor/dsh-design-studio/lib/gallery/html.js'

export const COMP_DIR = 'components'
export const COMP_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
export const LIMITS = Object.freeze({
  inputBytes: 8 * 1024 * 1024,
  fileBytes: 256 * 1024,
  outputBytes: 4 * 1024 * 1024,
  instances: 5000,
  depth: 8,
  params: 100,
  parameterBytes: 4096,
  bindBytes: 512,
})

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
const FORBIDDEN_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'base', 'meta', 'link', 'html', 'head', 'body', 'foreignobject', 'animate', 'set', 'animatemotion', 'animatetransform', 'handler'])
const PARAM = /^[\p{L}_$][\p{L}\p{N}_$-]*$/u
const PASS = new Set([
  'id', 'hidden', 'role', 'tabindex', 'title', 'data-back', 'data-href', 'data-to',
  'data-mock-show', 'data-mock-class', 'data-mock-set', 'data-mock-attr', 'data-mock-reset',
  'class', 'style',
])
const NO_PASS = new Set(['data-mock-text', 'data-mock-each', 'data-mock-model'])
const URL_ATTRS = new Set(['href', 'src', 'srcset', 'imagesrcset', 'action', 'formaction', 'xlink:href', 'data', 'poster', 'background', 'manifest'])
const BAD_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

class ExpansionError extends Error {
  constructor(code, message, doc, pos) {
    super(message)
    this.code = code
    this.doc = doc
    this.pos = pos
  }
}

function fail(code, message, doc, pos) {
  throw new ExpansionError(code, message, doc, pos)
}

function byteLength(value) {
  return encoder.encode(value).byteLength
}

function sourceText(value) {
  if (typeof value === 'string') return value
  if (value instanceof Uint8Array) {
    try { return decoder.decode(value) } catch { return null }
  }
  return null
}

function escapeText(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function escapeAttr(value) {
  return escapeText(value).replaceAll('"', '&quot;')
}

function isComponentRel(rel) {
  if (typeof rel !== 'string') return false
  const clean = rel.replaceAll('\\', '/')
  const match = /^components\/([^/]+)\.html$/.exec(clean)
  return Boolean(match && COMP_NAME.test(match[1]))
}

function attr(token, name) {
  return token.tag.attrs.find(item => item.name === name)
}

function safePathExpression(source, doc, pos) {
  const value = String(source).trim()
  if (!value || byteLength(value) > LIMITS.bindBytes) fail('bind', '绑定路径为空或超过长度限制', doc, pos)
  let i = 0
  const readIdentifier = () => {
    const rest = value.slice(i)
    const match = /^[\p{L}_$][\p{L}\p{N}_$]*/u.exec(rest)
    if (!match) return null
    i += match[0].length
    return match[0]
  }
  const readBracket = () => {
    i++
    while (/\s/.test(value[i] || '')) i++
    let segment
    if (value[i] === '"' || value[i] === "'") {
      const quote = value[i++]
      const start = i
      while (i < value.length && value[i] !== quote && value[i] !== '\\') i++
      if (value[i] !== quote) return null
      segment = value.slice(start, i++)
      while (/\s/.test(value[i] || '')) i++
      if (value[i] !== ']') return null
    } else {
      const start = i
      while (/\d/.test(value[i] || '')) i++
      if (i === start || value.length > start && !Number.isSafeInteger(Number(value.slice(start, i)))) return null
      segment = value.slice(start, i)
      while (/\s/.test(value[i] || '')) i++
      if (value[i] !== ']') return null
    }
    i++
    if (BAD_KEYS.has(segment)) return null
    return segment
  }

  const root = readIdentifier()
  if (!root || BAD_KEYS.has(root) || ['true', 'false', 'null', 'undefined'].includes(root)) fail('bind', `绑定表达式「${value}」不是安全的数据路径`, doc, pos)
  for (;;) {
    while (/\s/.test(value[i] || '')) i++
    if (i >= value.length) break
    if (value[i] === '.') {
      i++
      while (/\s/.test(value[i] || '')) i++
      const segment = readIdentifier()
      if (!segment || BAD_KEYS.has(segment)) fail('bind', `绑定表达式「${value}」不是安全的数据路径`, doc, pos)
      continue
    }
    if (value[i] === '[') {
      if (!readBracket()) fail('bind', `绑定表达式「${value}」不是安全的数据路径`, doc, pos)
      continue
    }
    fail('bind', `绑定表达式「${value}」不是安全的数据路径`, doc, pos)
  }
  return { path: value, root }
}

function validateResource(value, doc, pos, label) {
  const source = String(value ?? '').trim()
  if (!source) return
  if (byteLength(source) > LIMITS.parameterBytes) fail('resource-path', `${label} 超过长度限制`, doc, pos)
  if (label === 'srcset' || label === 'imagesrcset') {
    for (const candidate of source.split(',')) {
      const url = candidate.trim().split(/\s+/, 1)[0]
      if (url) validateResource(url, doc, pos, 'src')
    }
    return
  }
  const compact = source.replace(/[\u0000-\u0020\u007f]/g, '')
  if (/^(?:javascript|vbscript):/i.test(compact)) fail('resource-path', `${label} 不能使用脚本地址`, doc, pos)
  if (/^data:/i.test(compact)) {
    if (/srcset/i.test(label) || !/^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|svg\+xml)[;,]/i.test(compact)) fail('resource-path', `${label} 只允许安全的图片 data: 地址`, doc, pos)
    return
  }
  if (/^(?:https?:|mailto:|tel:|sms:|blob:)/i.test(compact) || source.startsWith('#')) return
  if (/^[a-z][a-z0-9+.-]*:/i.test(compact) || compact.startsWith('//') || compact.startsWith('/') || /^[a-z]:/i.test(compact)) {
    fail('resource-path', `${label} 不能离开设计目录`, doc, pos)
  }
  if (label === 'CSS url()' && source.startsWith('#')) return
  let path = source.replaceAll('\\', '/').split(/[?#]/, 1)[0]
  let stable = false
  for (let attempt = 0; attempt < 8; attempt++) {
    let decoded
    try { decoded = decodeURIComponent(path) } catch { fail('resource-path', `${label} 包含无效的路径编码`, doc, pos) }
    if (decoded === path) { stable = true; break }
    path = decoded
  }
  if (!stable) fail('resource-path', `${label} 路径编码嵌套过深`, doc, pos)
  if (path.startsWith('/') || /^[a-z]:/i.test(path) || path.split('/').some(part => part === '..' || part.includes('\0'))) {
    fail('resource-path', `${label} 不能越出设计目录`, doc, pos)
  }
}

function validateCss(css, doc, pos) {
  if (/\\|@import\b/i.test(css)) fail('resource-path', '组件样式不允许转义或 @import', doc, pos)
  if (/expression\s*\(|(?:^|[;{\s])behavior\s*:|-moz-binding\s*:/i.test(css)) fail('script', '组件样式包含不安全的脚本型声明', doc, pos)
  const url = /url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi
  for (const match of css.matchAll(url)) {
    validateResource((match[1] ?? match[2] ?? match[3]).trim(), doc, pos + match.index, 'CSS url()')
  }
}

function indexDocument(src, file, tokens = tokenize(src)) {
  const doc = { src, file, tokens }
  const stack = []
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    token.index = i
    token.parent = stack.at(-1) ?? null
    token.after = i + 1
    if (token.type === 'tag') {
      const name = token.tag.name
      if (name.startsWith('c-')) token.component = name.slice(2)
      if (!token.tag.selfClosing && !VOID.has(name)) {
        token.after = tokens.length
        stack.push(token)
      }
      continue
    }
    if (token.type !== 'endtag') continue
    let match = -1
    for (let j = stack.length - 1; j >= 0; j--) {
      if (stack[j].tag.name === token.tag.name) { match = j; break }
    }
    if (match < 0) continue
    for (let j = stack.length - 1; j >= match; j--) {
      const open = stack.pop()
      open.close = i
      open.matched = j === match
      open.after = j === match ? i + 1 : i
      if (j === match) token.openTag = open
    }
  }
  return doc
}

function declareParameter(def, name, fallback, pos) {
  if (!PARAM.test(name)) fail('syntax', `参数名「${name}」不合法`, def, pos)
  const key = name.toLowerCase()
  let parameter = def.params.get(key)
  if (!parameter) {
    if (def.params.size >= LIMITS.params) fail('too-many-params', `组件 ${def.name} 的参数超过 ${LIMITS.params} 个`, def, pos)
    parameter = { name: key, required: false, fallback: null }
    def.params.set(key, parameter)
  }
  if (fallback !== null) {
    if (byteLength(fallback) > LIMITS.parameterBytes) fail('too-large', `参数 ${name} 的默认值超过长度限制`, def, pos)
    if (parameter.fallback !== null && parameter.fallback !== fallback) fail('default', `参数 ${name} 声明了不同默认值`, def, pos)
    parameter.fallback = fallback
  }
  parameter.required = parameter.fallback === null
  return key
}

function interpolation(raw, def, pos, inAttribute = false) {
  if (!raw.includes('{{')) return null
  const result = []
  let from = 0
  while (from < raw.length) {
    const start = raw.indexOf('{{', from)
    if (start < 0) {
      if (from < raw.length) result.push(raw.slice(from))
      break
    }
    if (start > from) result.push(raw.slice(from, start))
    const end = raw.indexOf('}}', start + 2)
    if (end < 0) fail('syntax', '参数占位符缺少结束的 }}', def, pos + start)
    const body = raw.slice(start + 2, end)
    const bar = body.indexOf('|')
    const name = (bar < 0 ? body : body.slice(0, bar)).trim()
    const fallback = bar < 0 ? null : decodeEntities(body.slice(bar + 1).trim(), inAttribute).text
    result.push({ key: declareParameter(def, name, fallback, pos + start) })
    from = end + 2
  }
  return result
}

function validateDirective(a, doc) {
  if (a.name === 'data-mock-attr') {
    for (const clause of a.value.split(';')) {
      const colon = clause.indexOf(':')
      if (colon < 1) continue
      const name = clause.slice(0, colon).trim().toLowerCase()
      if (URL_ATTRS.has(name)) fail('resource-path', `data-mock-attr 不支持动态资源属性 ${name}`, doc, a.start)
      if (/^on/.test(name) || ['style', 'srcdoc', 'http-equiv'].includes(name) || name.startsWith('data-mock')) {
        fail('script', `data-mock-attr 不能设置 ${name}`, doc, a.start)
      }
    }
  }
  if (a.name === 'data-mock-each' || a.name === 'data-mock-set' || a.name === 'data-mock-model') {
    if (a.value.length > LIMITS.parameterBytes) fail('too-large', `${a.name} 超过长度限制`, doc, a.start)
  }
}

function definition(read, name) {
  const file = `${COMP_DIR}/${name}.html`
  if (!isComponentRel(file)) fail('name', `组件名「${name}」不合法`)
  let input
  try { input = read(file) } catch { input = null }
  const src = sourceText(input)
  if (src === null) fail('missing', `找不到或无法读取 ${file}`, { file, src: '' }, 0)
  if (byteLength(src) > LIMITS.fileBytes) fail('too-large', `${file} 超过 ${LIMITS.fileBytes} 字节`, { file, src }, 0)
  const doc = indexDocument(src, file)
  Object.assign(doc, { name, params: new Map(), styles: [], slot: null, root: null })
  const stackErrors = doc.tokens.filter(token => token.type === 'endtag' && !token.openTag)
  if (stackErrors.length) fail('syntax', `结束标签 </${stackErrors[0].tag.name}> 没有对应的开始标签`, doc, stackErrors[0].start)
  for (const token of doc.tokens) {
    if (!['text', 'tag', 'endtag', 'comment'].includes(token.type)) fail('root', '组件文件只能包含一个根元素、注释和样式块', doc, token.start)
    if (token.type === 'text') {
      if (token.raw === 'script') fail('script', '组件中禁止使用脚本', doc, token.start)
      if (token.raw === 'style') {
        if (token.text.includes('{{')) fail('style-param', '组件样式不支持参数插值', doc, token.start)
      } else if (!token.parent && token.text.trim()) fail('root', '组件根元素外不能有文字', doc, token.start)
      else if (token.raw === '' || token.raw === 'title' || token.raw === 'textarea') token.parts = interpolation(token.text, doc, token.start)
      continue
    }
    if (token.type !== 'tag') continue
    const tag = token.tag.name
    if (FORBIDDEN_TAGS.has(tag)) fail('script', `组件不能包含 <${tag}>`, doc, token.start)
    if (!token.parent && tag !== 'style') {
      if (doc.root || tag === 'slot') fail('root', '组件必须且只能有一个 HTML 根元素', doc, token.start)
      doc.root = token
    }
    if (tag === 'style') {
      if (token.parent) fail('root', '<style> 必须放在组件根元素外', doc, token.start)
      const close = doc.tokens[token.close]
      if (!close || close.type !== 'endtag' || close.tag.name !== 'style') fail('syntax', '<style> 标签没有闭合', doc, token.start)
      const css = doc.tokens.slice(token.index + 1, token.close).map(item => item.text ?? doc.src.slice(item.start, item.end)).join('')
      validateCss(css, doc, token.start)
      doc.styles.push(css)
    }
    if (tag === 'slot') {
      if (doc.slot || attr(token, 'name')) fail('slot', '组件只支持一个不具名 slot', doc, token.start)
      doc.slot = token
    }
    if (token.tag.eof || (!token.tag.selfClosing && !VOID.has(tag) && !token.matched)) {
      fail('syntax', `<${tag}> 标签没有闭合`, doc, token.start)
    }
    if (token.component && !COMP_NAME.test(token.component)) fail('name', `组件名「${token.component}」不合法`, doc, token.start)
    for (const a of token.tag.attrs) {
      if (a.dup) fail('syntax', `属性 ${a.name} 重复`, doc, a.start)
      if (/^on/i.test(a.name) || a.name === 'srcdoc') fail('script', `组件不能包含属性 ${a.name}`, doc, a.start)
      if (a.name === 'style' && a.raw.includes('{{')) fail('style-param', 'style 属性不支持参数插值', doc, a.start)
      if (a.name === 'style') validateCss(a.value, doc, a.start)
      if (URL_ATTRS.has(a.name)) validateResource(a.value, doc, a.start, a.name)
      if (a.name.startsWith('data-mock')) validateDirective(a, doc)
      if (token.component && NO_PASS.has(a.name)) fail('pass', `组件调用标签不能写 ${a.name}`, doc, a.start)
      if (a.name === 'data-if') {
        const raw = a.value.trim()
        const negated = raw.startsWith('!')
        const key = (negated ? raw.slice(1) : raw).trim()
        const parameter = declareParameter(doc, key, null, a.start)
        doc.params.get(parameter).required = false
        token.condition = { key: parameter, negated }
        continue
      }
      a.parts = interpolation(a.raw, doc, a.vStart, true)
      if (a.name.startsWith(':')) {
        if (!token.component || a.parts) fail('bind', ':参数只能用于组件调用，且不能包含占位符', doc, a.start)
        a.binding = safePathExpression(a.value, doc, a.start)
      }
    }
  }
  if (!doc.root) fail('root', '组件缺少根元素', doc, 0)
  for (const token of doc.tokens) {
    if (token.type === 'endtag' && token.tag.name === 'slot' && !token.openTag) fail('syntax', 'slot 结束标签没有对应的开始标签', doc, token.start)
  }
  return doc
}

function quoteExpression(value) {
  const source = String(value)
  let out = "'"
  for (const char of source) {
    if (char === '\\') out += '\\\\'
    else if (char === "'") out += `\\'`
    else if (char === '\n') out += '\\n'
    else if (char === '\r') out += '\\r'
    else if (char === '\t') out += '\\t'
    else out += char
  }
  return out + "'"
}

function valueExpression(value) {
  if (value.kind === 'path') {
    return value.fallback === null ? value.path : `(${value.path} == null ? ${quoteExpression(value.fallback)} : ${value.path})`
  }
  return value.kind === 'expr' ? value.expr : quoteExpression(value.value)
}

function bindValue(bindings, key, doc, pos) {
  const value = bindings.get(key)
  if (!value) fail('required', `组件缺少必填参数 ${key}`, doc, pos)
  return value
}

function interpolationValue(parts, ctx, doc, pos, inAttribute) {
  const resolved = parts.map(part => typeof part === 'string'
    ? { kind: 'static', value: decodeEntities(part, inAttribute).text }
    : bindValue(ctx.bindings, part.key, doc, pos))
  if (resolved.length === 1 && resolved[0].kind !== 'static') return resolved[0]
  if (!resolved.some(value => value.kind !== 'static')) return { kind: 'static', value: resolved.map(value => value.value).join('') }
  const expr = resolved.map(value => value.kind === 'static' ? quoteExpression(value.value) : valueExpression(value)).join(' + ')
  return { kind: 'expr', expr }
}

function valueFromAttribute(a, ctx, doc) {
  if (a.binding) return { kind: 'path', path: a.binding.path, fallback: null }
  if (!a.parts) return { kind: 'static', value: a.value, bare: a.end === a.start + a.name.length }
  return interpolationValue(a.parts, ctx, doc, a.start, true)
}

function safeStaticAttributes(token, doc) {
  for (const a of token.tag.attrs) {
    if (URL_ATTRS.has(a.name)) validateResource(a.value, doc, a.start, a.name)
  }
}

function errorDiagnostic(error, fallbackDoc, fallbackPos, page) {
  const doc = error.doc || fallbackDoc
  const pos = error.pos ?? fallbackPos ?? 0
  return {
    code: error.code || 'component-error',
    message: String(error.message || '组件展开失败').slice(0, 500),
    page,
    file: doc?.file || page || '',
    line: doc?.src ? lineAt(doc.src, pos) : 0,
  }
}

function createOutput(limit = LIMITS.outputBytes) {
  const parts = []
  let bytes = 0
  return {
    get bytes() { return bytes },
    write(value) {
      const text = String(value)
      if (!text) return
      const size = byteLength(text)
      if (bytes + size > limit) fail('too-large', `展开结果超过 ${LIMITS.outputBytes} 字节`)
      parts.push(text)
      bytes += size
    },
    mark() { return { length: parts.length, bytes } },
    rollback(mark) { parts.length = mark.length; bytes = mark.bytes },
    string() { return parts.join('') },
  }
}

function htmlPlaceholder(name, error) {
  return `<div data-dsh-comp-error="${escapeAttr(error.code || 'component-error')}" style="border:2px solid #be123c;background:#fff1f2;color:#881337;padding:8px">组件 ${escapeText(name.slice(0, 80))}：${escapeText(String(error.message).slice(0, 240))}</div>`
}

function passAttribute(a, ctx, doc, componentName) {
  const key = a.name.startsWith(':') ? a.name.slice(1) : a.name
  if (a.name.startsWith(':')) fail('bind', `:绑定只用于组件参数，不能透传 ${a.name}`, doc, a.start)
  if (/^on/i.test(key) || key === 'srcdoc') fail('script', `不能透传属性 ${key}`, doc, a.start)
  if (NO_PASS.has(key)) fail('pass', `不能透传 ${key}`, doc, a.start)
  const value = valueFromAttribute(a, ctx, doc)
  if (value.kind !== 'static') fail('bind', `透传属性 ${key} 必须是静态值`, doc, a.start)
  if (URL_ATTRS.has(key)) validateResource(value.value, doc, a.start, key)
  if (key === 'style') validateCss(value.value, doc, a.start)
  if (key === 'data-mock-attr') validateDirective({ ...a, value: value.value }, doc)
  if (!PASS.has(key) && !key.startsWith('aria-')) {
    return { warning: { code: 'unknown-attr', message: `组件 ${componentName} 没有参数或可透传属性 ${key}`, doc, pos: a.start } }
  }
  return { item: { name: key, value: value.value, raw: a.raw, bare: a.raw === '' } }
}

function renderAttributes(token, ctx, passes, doc, root, condition = null) {
  const staticAttrs = new Map()
  const dynamic = new Map()
  for (const a of token.tag.attrs) {
    if (a.name === 'data-if') continue
    if (URL_ATTRS.has(a.name) && !a.parts) validateResource(a.value, doc, a.start, a.name)
    const value = valueFromAttribute(a, ctx, doc)
    if (value.kind === 'static') {
      if (a.name === 'data-mock-attr') validateDirective({ ...a, value: value.value }, doc)
      staticAttrs.set(a.name, { name: a.name, value: value.value, raw: a.raw, bare: a.end === a.start + a.name.length })
      continue
    }
    if (URL_ATTRS.has(a.name)) fail('resource-path', `动态资源属性 ${a.name} 无法保证不越出设计目录`, doc, a.start)
    if (a.name.startsWith(':') || a.name !== 'data-mock-show' && (a.name === 'style' || a.name === 'srcdoc' || a.name === 'http-equiv' || a.name.startsWith('data-mock-'))) {
      fail('bind', `不允许动态设置 ${a.name}`, doc, a.start)
    }
    if (a.name === 'data-mock-show') staticAttrs.set(a.name, { name: a.name, value: valueExpression(value) })
    else dynamic.set(a.name, valueExpression(value))
  }
  if (condition) {
    const existing = staticAttrs.get('data-mock-show')?.value
    staticAttrs.set('data-mock-show', { name: 'data-mock-show', value: existing ? `(${existing}) && (${condition})` : condition })
  }
  for (const pass of passes) {
    const existing = staticAttrs.get(pass.name)
    const existingDynamic = dynamic.get(pass.name)
    if (existing && pass.name !== 'class' && pass.name !== 'style' || existingDynamic && pass.name !== 'class' && pass.name !== 'style') {
      fail('conflict', `调用属性和组件根元素都写了 ${pass.name}`, doc, token.start)
    }
    if (pass.name === 'class' || pass.name === 'style') {
      const separator = pass.name === 'class' ? ' ' : ';'
      if (existingDynamic) dynamic.set(pass.name, `${existingDynamic} + ${quoteExpression(separator)} + ${quoteExpression(pass.value)}`)
      else if (existing) staticAttrs.set(pass.name, { name: pass.name, value: `${existing.value}${existing.value && pass.value ? separator : ''}${pass.value}` })
      else staticAttrs.set(pass.name, pass)
    } else staticAttrs.set(pass.name, pass)
  }
  if (dynamic.size) {
    const directives = staticAttrs.get('data-mock-attr')?.value || ''
    const pairs = []
    if (directives) pairs.push(directives)
    for (const [name, expression] of dynamic) pairs.push(`${name}: ${expression}`)
    staticAttrs.delete('data-mock-attr')
    for (const name of dynamic.keys()) staticAttrs.delete(name)
    staticAttrs.set('data-mock-attr', { name: 'data-mock-attr', value: pairs.join('; ') })
  }
  if (root) staticAttrs.set('data-dsh-c', { name: 'data-dsh-c', value: ctx.marker })
  return [...staticAttrs.values()]
}

function writeTag(output, token, attributes, doc) {
  output.write(doc.src.slice(token.start, token.start + token.tag.name.length + 1))
  for (const a of attributes) {
    output.write(' ')
    output.write(a.name)
    if (!a.bare || a.value !== '') output.write(`="${escapeAttr(a.value)}"`)
  }
  output.write(token.tag.selfClosing ? '/>' : '>')
}

function validateSlot(html, file, page) {
  const doc = indexDocument(html, file)
  for (const token of doc.tokens) {
    if (!['text', 'tag', 'endtag', 'comment'].includes(token.type)) fail('root', 'slot 内容不能包含 doctype 或不支持的标记', doc, token.start)
    if (token.type !== 'tag') continue
    if (!token.tag.selfClosing && !VOID.has(token.tag.name) && !token.matched) fail('syntax', `<${token.tag.name}> 在 slot 内容中没有闭合`, doc, token.start)
    if (FORBIDDEN_TAGS.has(token.tag.name)) fail('script', `slot 内容不能包含 <${token.tag.name}>`, doc, token.start)
    if (token.tag.name === 'style') {
      const close = doc.tokens[token.close]
      if (!close || close.type !== 'endtag' || close.tag.name !== 'style') fail('syntax', 'slot 样式没有闭合', doc, token.start)
      const css = doc.tokens.slice(token.index + 1, token.close).map(item => item.text ?? doc.src.slice(item.start, item.end)).join('')
      validateCss(css, doc, token.start)
    }
    for (const a of token.tag.attrs) {
      if (/^on/i.test(a.name) || a.name === 'srcdoc') fail('script', `slot 内容不能包含属性 ${a.name}`, doc, a.start)
      if (URL_ATTRS.has(a.name)) validateResource(a.value, doc, a.start, a.name)
      if (a.name === 'data-mock-attr') validateDirective(a, doc)
    }
  }
  return doc
}

export function usesComponents(html) {
  if (typeof html !== 'string') return false
  return tokenize(html).some(token => token.type === 'tag' && token.tag.name.startsWith('c-'))
}

export async function expandComponentsAsync(html, options = {}) {
  if (typeof html !== 'string') return expandComponents(html, options)
  const config = options && typeof options === 'object' && !Array.isArray(options) ? options : {}
  const readSource = config.read
  if (typeof readSource !== 'function' || !usesComponents(html)) return expandComponents(html, options)

  const definitions = new Map()
  const expandedAt = new Map()
  let totalBytes = 0

  async function load(name, depth) {
    if (!COMP_NAME.test(name) || depth > LIMITS.depth) return
    const previousDepth = expandedAt.get(name)
    if (previousDepth !== undefined && previousDepth <= depth) return
    expandedAt.set(name, depth)

    const relativePath = `${COMP_DIR}/${name}.html`
    if (!definitions.has(relativePath)) {
      if (definitions.size >= 128) throw new Error('组件定义文件超过 128 个预览上限')
      let content
      try {
        content = await readSource(relativePath)
      } catch (error) {
        const code = error && typeof error === 'object' ? error.code : undefined
        if (code !== 'NOT_FOUND' && code !== 'ENOENT' && code !== 'missing') throw error
        content = null
      }
      if (typeof content !== 'string' && !(content instanceof Uint8Array)) content = null
      const size = typeof content === 'string' ? byteLength(content) : content?.byteLength ?? 0
      totalBytes += size
      if (totalBytes > 1024 * 1024) throw new Error('组件定义总量超过 1 MiB 预览上限')
      definitions.set(relativePath, content)
    }

    const content = definitions.get(relativePath)
    const source = sourceText(content)
    if (source === null || byteLength(source) > LIMITS.fileBytes) return
    const children = new Set(tokenize(source)
      .filter(token => token.type === 'tag' && token.tag.name.startsWith('c-'))
      .map(token => token.tag.name.slice(2)))
    if (depth < LIMITS.depth) {
      for (const child of children) await load(child, depth + 1)
    }
  }

  const roots = new Set(tokenize(html)
    .filter(token => token.type === 'tag' && token.tag.name.startsWith('c-'))
    .map(token => token.tag.name.slice(2)))
  for (const name of roots) await load(name, 1)

  return expandComponents(html, {
    ...config,
    read: relativePath => isComponentRel(relativePath) ? definitions.get(relativePath) ?? null : null,
  })
}

export function expandComponents(html, options = {}) {
  const result = { html: typeof html === 'string' ? html : '', used: [], deps: [], errors: [], warnings: [] }
  if (typeof html !== 'string') {
    result.errors.push({ code: 'invalid-input', message: 'HTML 输入必须是字符串', page: '', file: '', line: 0 })
    result.html = ''
    return result
  }
  const config = options && typeof options === 'object' && !Array.isArray(options) ? options : {}
  const page = typeof config.page === 'string' ? config.page : ''
  const read = config.read
  if (typeof read !== 'function') {
    result.errors.push({ code: 'invalid-input', message: 'read 必须是组件相对路径读取函数', page, file: page, line: 0 })
    result.html = ''
    return result
  }
  if (byteLength(html) > LIMITS.inputBytes) {
    result.errors.push({ code: 'too-large', message: `HTML 输入超过 ${LIMITS.inputBytes} 字节`, page, file: page, line: 0 })
    result.html = ''
    return result
  }
  const originalTokens = tokenize(html)
  if (!originalTokens.some(token => token.type === 'tag' && token.tag.name.startsWith('c-'))) return result
  const pageDoc = indexDocument(html, page, originalTokens)
  const defs = new Map()
  const used = new Set()
  const styles = new Map()
  const styleOrder = []
  const warnings = []
  const output = createOutput()
  let instances = 0
  let stopped = false
  let styleMarker = '\u0000dsh-component-styles\u0000'
  while (html.includes(styleMarker)) styleMarker += '\u0000'

  const head = originalTokens.find(token => token.type === 'tag' && token.tag.name === 'head' && (!token.parent || token.parent.tag.name === 'html'))
  const firstHeadStyle = head && originalTokens.findIndex(token => token.type === 'tag' && token.tag.name === 'style' && token.parent === head)
  const htmlOpen = head ? -1 : originalTokens.findIndex(token => token.type === 'tag' && token.tag.name === 'html')
  const doctype = head ? -1 : originalTokens.findIndex(token => token.type === 'doctype')
  const insertToken = head ? (firstHeadStyle >= 0 ? firstHeadStyle : head.close ?? head.after) : htmlOpen >= 0 ? htmlOpen + 1 : doctype >= 0 ? doctype + 1 : 0
  let markerWritten = false

  function getDefinition(name) {
    if (!defs.has(name)) {
      try { defs.set(name, definition(read, name)) }
      catch (error) { defs.set(name, error) }
    }
    const value = defs.get(name)
    if (value instanceof ExpansionError) throw value
    return value
  }

  function addWarning(code, message, doc, pos) {
    warnings.push(errorDiagnostic(new ExpansionError(code, message, doc, pos), pageDoc, pos, page))
  }

  function componentArguments(token, ctx, def) {
    const bindings = new Map()
    const passes = []
    for (const a of token.tag.attrs) {
      const bound = a.name.startsWith(':')
      const key = (bound ? a.name.slice(1) : a.name).toLowerCase()
      if (a.dup || bindings.has(key)) fail('syntax', `参数或属性 ${key} 重复`, ctx.doc, a.start)
      if (URL_ATTRS.has(key) && !bound) validateResource(a.value, ctx.doc, a.start, key)
      if (key === 'style' && a.raw.includes('{{')) fail('style-param', 'style 属性不支持参数插值', ctx.doc, a.start)
      if (key === 'data-state') fail('state', '组件调用不能设置 data-state', ctx.doc, a.start)
      if (NO_PASS.has(key)) fail('pass', `组件调用不能设置 ${key}`, ctx.doc, a.start)
      if (/^on/i.test(key) || key === 'srcdoc') fail('script', `组件调用不能设置 ${key}`, ctx.doc, a.start)
      let value
      if (bound) {
        if (!PARAM.test(key)) fail('bind', `参数名「${key}」不合法`, ctx.doc, a.start)
        const path = a.binding || safePathExpression(a.value, ctx.doc, a.start)
        value = { kind: 'path', path: path.path, fallback: null }
      } else {
        if (a.parts && !ctx.bindings) fail('bind', `${a.name} 插值只能来自组件参数；页面调用请使用 :${key}="数据路径"`, ctx.doc, a.start)
        value = valueFromAttribute(a, ctx, ctx.doc)
      }
      if (def.params.has(key)) bindings.set(key, value)
      else {
        const pass = passAttribute(a, ctx, ctx.doc, def.name)
        if (pass.warning) addWarning(pass.warning.code, pass.warning.message, pass.warning.doc, pass.warning.pos)
        else if (pass.item) passes.push(pass.item)
      }
    }
    for (const parameter of def.params.values()) {
      const value = bindings.get(parameter.name)
      if (!value && parameter.required) fail('required', `组件 ${def.name} 缺少必填参数 ${parameter.name}`, ctx.doc, token.start)
      if (!value) bindings.set(parameter.name, { kind: 'static', value: parameter.fallback ?? '', bare: false })
      else if (value.kind === 'path' && parameter.fallback !== null && value.fallback === null) {
        bindings.set(parameter.name, { ...value, fallback: parameter.fallback })
      }
    }
    return { bindings, passes }
  }

  function instance(out, token, ctx, root) {
    const name = token.component
    const mark = out.mark()
    const styleCount = styleOrder.length
    try {
      if (!COMP_NAME.test(name)) fail('name', `组件名「${name}」不合法`, ctx.doc, token.start)
      used.add(name)
      if (++instances > LIMITS.instances) fail('too-large', `组件实例超过 ${LIMITS.instances} 个`, ctx.doc, token.start)
      if (!token.tag.selfClosing && !token.matched) fail('syntax', `<c-${name}> 没有闭合`, ctx.doc, token.start)
      if (ctx.chain.includes(name)) fail('cycle', `组件循环引用：${[...ctx.chain, name].join(' → ')}`, ctx.doc, token.start)
      if (ctx.depth >= LIMITS.depth) fail('depth', `组件嵌套超过 ${LIMITS.depth} 层`, ctx.doc, token.start)
      const def = getDefinition(name)
      const args = componentArguments(token, ctx, def)
      let condition = null
      if (def.root.condition) {
        const value = bindValue(args.bindings, def.root.condition.key, def, def.root.start)
        if (value.kind === 'static') {
          const shown = value.bare || Boolean(value.value)
          if (shown === def.root.condition.negated) return
        } else condition = def.root.condition.negated ? `!(${valueExpression(value)})` : valueExpression(value)
      }
      let slot = null
      if (def.slot && !token.tag.selfClosing && token.close > token.index + 1) {
        const inner = ctx.doc.src.slice(token.end, ctx.doc.tokens[token.close].start)
        if (inner.trim()) {
          validateSlot(inner, ctx.doc.file, page)
          const slotOutput = createOutput(LIMITS.outputBytes)
          renderRange(slotOutput, ctx, token.index + 1, token.close)
          slot = slotOutput.string()
        }
      }
      for (const css of def.styles) {
        if (!styles.has(name)) {
          styles.set(name, `<style data-dsh-comp-css="${name}">${css}\n</style>`)
          styleOrder.push(name)
        }
      }
      const inner = {
        doc: def,
        bindings: args.bindings,
        passes: root ? [...ctx.passes, ...args.passes] : args.passes,
        slot,
        marker: root ? (ctx.marker || name) : name,
        condition,
        depth: ctx.depth + 1,
        chain: [...ctx.chain, name],
      }
      renderRange(out, inner, def.root.index, def.root.after)
    } catch (error) {
      if (!(error instanceof ExpansionError)) throw error
      out.rollback(mark)
      while (styleOrder.length > styleCount) {
        const removed = styleOrder.pop()
        styles.delete(removed)
      }
      result.errors.push(errorDiagnostic(error, ctx.doc, token.start, page))
      if (config.placeholders !== false) out.write(htmlPlaceholder(name, error))
      if (error.code === 'too-large') stopped = true
    }
  }

  function renderRange(out, ctx, from, end) {
    const doc = ctx.doc
    for (let i = from; i < end; i++) {
      if (doc === pageDoc && i === insertToken) {
        out.write(styleMarker)
        markerWritten = true
      }
      const token = doc.tokens[i]
      if (token.type === 'tag') {
        if (token.component !== undefined) {
          if (!stopped) instance(out, token, ctx, ctx.depth === 0 || token === doc.root)
          if (token.matched || token.tag.selfClosing) i = token.after - 1
          continue
        }
        if (ctx.bindings && token.tag.name === 'slot') {
          if (ctx.slot !== null) out.write(ctx.slot)
          else if (!token.tag.selfClosing && token.close !== undefined) renderRange(out, ctx, token.index + 1, token.close)
          i = token.after - 1
          continue
        }
        const isRoot = token === doc.root
        const rawText = ctx.bindings && ['title', 'textarea'].includes(token.tag.name) && doc.tokens[token.index + 1]?.type === 'text' && doc.tokens[token.index + 1].parts
          ? doc.tokens[token.index + 1]
          : null
        let condition = isRoot ? ctx.condition : null
        if (ctx.bindings && token.condition) {
          const value = bindValue(ctx.bindings, token.condition.key, doc, token.start)
          if (value.kind === 'static') {
            const shown = value.bare || Boolean(value.value)
            if (shown === token.condition.negated) { i = token.after - 1; continue }
          } else condition = token.condition.negated ? `!(${valueExpression(value)})` : valueExpression(value)
        }
        if (ctx.bindings && (isRoot || token.tag.attrs.some(a => a.parts) || token.condition || condition || rawText)) {
          const attrs = renderAttributes(token, ctx, isRoot ? ctx.passes : [], doc, isRoot, condition)
          if (rawText) {
            const value = interpolationValue(rawText.parts, ctx, doc, rawText.start, false)
            if (value.kind !== 'static') {
              attrs.push({ name: 'data-mock-text', value: valueExpression(value) })
              i++
            }
          }
          writeTag(out, token, attrs, doc)
          continue
        }
      }
      if (ctx.bindings && token.type === 'endtag' && token.tag.name === 'slot') continue
      if (ctx.bindings && token.type === 'text' && token.parts) {
        for (const part of token.parts) {
          if (typeof part === 'string') out.write(part)
          else {
            const value = bindValue(ctx.bindings, part.key, doc, token.start)
            if (value.kind === 'static') out.write(escapeText(value.value))
            else out.write(`<span data-mock-text="${escapeAttr(valueExpression(value))}"></span>`)
          }
        }
      } else out.write(doc.src.slice(token.start, token.end))
    }
  }

  const pageContext = { doc: pageDoc, bindings: null, passes: [], slot: null, marker: '', depth: 0, chain: [] }
  try {
    renderRange(output, pageContext, 0, originalTokens.length)
    if (!markerWritten) output.write(styleMarker)
    const rendered = output.string()
    const styleMarkup = styleOrder.map(name => styles.get(name)).join('')
    result.html = rendered.replace(styleMarker, styleMarkup)
    if (byteLength(result.html) > LIMITS.outputBytes) fail('too-large', `展开结果超过 ${LIMITS.outputBytes} 字节`, pageDoc, 0)
  } catch (error) {
    if (!(error instanceof ExpansionError)) throw error
    result.errors.push(errorDiagnostic(error, pageDoc, 0, page))
    result.html = ''
  }
  result.used = [...used].sort()
  result.deps = result.used.map(name => `${COMP_DIR}/${name}.html`).sort()
  result.warnings = warnings
  return result
}

export { isComponentRel }
