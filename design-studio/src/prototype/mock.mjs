import { attempt, ok, PrototypeError } from './result.mjs'

export const MAX_EXPRESSION_LENGTH = 4096
export const MAX_TOKENS = 512
export const MAX_DATA_STRING_LENGTH = 1024 * 1024
export const BAD_PATH_SEGMENTS = Object.freeze(['__proto__', 'prototype', 'constructor'])
const BAD = new Set(BAD_PATH_SEGMENTS)
const URL_ATTRIBUTES = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'data', 'poster'])
const BLOCKED_ATTRIBUTE_TAGS = new Set(['META', 'BASE', 'SCRIPT', 'LINK', 'STYLE', 'IFRAME', 'FRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'ANIMATE', 'SET', 'ANIMATEMOTION', 'ANIMATETRANSFORM', 'HANDLER', 'FOREIGNOBJECT'])
const IMAGE_DATA_URL = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon|svg\+xml)[;,]/i
const NUMBER_RE = /\d+(?:\.\d+)?/y
const IDENTIFIER_RE = /[\p{L}_$][\p{L}\p{N}_$]*/uy
const OPERATORS = ['===', '!==', '==', '!=', '<=', '>=', '&&', '||', '<', '>', '+', '-', '*', '/', '%', '!', '?', ':', '(', ')', '[', ']', '.', ',', ';', '=']
const PRECEDENCE = Object.freeze({ '||': 1, '&&': 2, '==': 3, '!=': 3, '===': 3, '!==': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 })
const COMPARE = new Set(['==', '!=', '===', '!==', '<', '>', '<=', '>='])

function expressionError(message, details = {}) {
  throw new PrototypeError('invalid-expression', message, details)
}

function lex(source) {
  if (typeof source !== 'string') expressionError('表达式必须是字符串')
  if (source.length > MAX_EXPRESSION_LENGTH) expressionError(`表达式超过 ${MAX_EXPRESSION_LENGTH} 个字符`)
  const tokens = []
  for (let index = 0; index < source.length;) {
    const char = source[index]
    if (/\s/.test(char)) { index++; continue }
    if (char === '"' || char === "'" || char === '`') {
      let cursor = index + 1
      let value = ''
      let closed = false
      while (cursor < source.length) {
        const next = source[cursor]
        if (next === char) { closed = true; cursor++; break }
        if (next === '\\' && cursor + 1 < source.length) {
          cursor++
          const escaped = source[cursor]
          value += escaped === 'n' ? '\n' : escaped === 't' ? '\t' : escaped
        } else value += next
        cursor++
      }
      if (!closed) expressionError('引号没配对')
      tokens.push({ kind: 'literal', value })
      index = cursor
    } else {
      NUMBER_RE.lastIndex = index
      const number = NUMBER_RE.exec(source)
      if (number) {
        tokens.push({ kind: 'literal', value: Number(number[0]) })
        index += number[0].length
      } else {
        IDENTIFIER_RE.lastIndex = index
        const identifier = IDENTIFIER_RE.exec(source)
        if (identifier) {
          const word = identifier[0]
          if (word === 'true' || word === 'false') tokens.push({ kind: 'literal', value: word === 'true' })
          else if (word === 'null' || word === 'undefined') tokens.push({ kind: 'literal', value: null })
          else tokens.push({ kind: 'identifier', value: word })
          index += word.length
        } else {
          if (source.startsWith('?.', index)) expressionError('不支持可选链「?.」')
          if (source.startsWith('??', index)) expressionError('不支持空值合并「??」')
          const operator = OPERATORS.find((item) => source.startsWith(item, index))
          if (!operator) expressionError(`不支持字符「${char}」`)
          tokens.push({ kind: 'operator', value: operator })
          index += operator.length
        }
      }
    }
    if (tokens.length > MAX_TOKENS) expressionError(`表达式超过 ${MAX_TOKENS} 个词元`)
  }
  return tokens
}

function parser(tokens) {
  let position = 0
  const current = () => tokens[position]
  const isOperator = (value) => current()?.kind === 'operator' && current().value === value
  const consume = (value) => {
    if (!isOperator(value)) expressionError(`这里需要「${value}」`)
    position++
  }

  function path() {
    const head = tokens[position++]
    if (!head || head.kind !== 'identifier') expressionError('路径必须从字段名开始')
    const segments = [{ type: 'literal', value: head.value }]
    for (;;) {
      if (isOperator('.')) {
        position++
        const next = current()
        if (!next || !(next.kind === 'identifier' || (next.kind === 'literal' && typeof next.value === 'number' && Number.isSafeInteger(next.value)))) expressionError('「.」后面要写字段名或整数序号')
        segments.push({ type: 'literal', value: String(next.value) })
        position++
      } else if (isOperator('[')) {
        position++
        segments.push(expression())
        consume(']')
      } else break
    }
    return { type: 'path', segments }
  }

  function primary() {
    const token = current()
    if (!token) expressionError('表达式没写完')
    if (token.kind === 'literal') { position++; return { type: 'literal', value: token.value } }
    if (token.kind === 'identifier') return path()
    if (isOperator('(')) {
      position++
      const value = expression()
      consume(')')
      return value
    }
    expressionError(`不支持「${token.value}」`)
  }

  function unary() {
    if (isOperator('!') || isOperator('-') || isOperator('+')) {
      const operator = tokens[position++].value
      return { type: 'unary', operator, value: unary() }
    }
    return primary()
  }

  function binary(minimum) {
    let left = unary()
    for (;;) {
      const token = current()
      const precedence = token?.kind === 'operator' ? PRECEDENCE[token.value] || 0 : 0
      if (!precedence || precedence < minimum) return left
      position++
      left = { type: 'binary', operator: token.value, left, right: binary(precedence + 1) }
    }
  }

  function expression() {
    const condition = binary(1)
    if (!isOperator('?')) return condition
    position++
    const whenTrue = expression()
    consume(':')
    const whenFalse = expression()
    return { type: 'conditional', condition, whenTrue, whenFalse }
  }

  return {
    expression,
    path,
    isOperator,
    consume,
    done: () => position >= tokens.length,
    current,
  }
}

export function parseExpression(source) {
  return attempt(() => {
    const state = parser(lex(source))
    const ast = state.expression()
    if (!state.done()) expressionError(`表达式多了「${state.current().value}」`)
    return ast
  })
}

function parsePathAst(state) {
  const token = state.current()
  if (!token || token.kind !== 'identifier') expressionError('赋值左侧必须是数据字段路径')
  const target = state.path()
  for (const segment of target.segments) {
    if (segment.type === 'literal' && BAD.has(String(segment.value))) expressionError(`路径中不允许「${segment.value}」`)
  }
  return target
}

export function parsePatch(source) {
  return attempt(() => {
    const state = parser(lex(source))
    const operations = []
    while (!state.done()) {
      if (state.isOperator(';') || state.isOperator(',')) { state.consume(state.current().value); continue }
      const target = parsePathAst(state)
      state.consume('=')
      const value = state.expression()
      operations.push({ target, value })
      if (!state.done() && !state.isOperator(';') && !state.isOperator(',')) expressionError(`赋值后多了「${state.current().value}」`)
    }
    if (!operations.length) expressionError('patch 不能为空')
    return operations
  })
}

function splitTopLevel(source) {
  const parts = []
  let current = ''
  let quote = ''
  let escaped = false
  let depth = 0
  for (const char of source) {
    if (quote) {
      current += char
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'" || char === '`') { quote = char; current += char; continue }
    if ('(['.includes(char)) depth++
    else if (')]'.includes(char)) depth--
    if (char === ';' && depth === 0) { parts.push(current.trim()); current = ''; continue }
    current += char
  }
  parts.push(current.trim())
  return parts.filter(Boolean)
}

export function parsePairs(source) {
  return attempt(() => {
    if (typeof source !== 'string') expressionError('条件列表必须是字符串')
    const output = []
    for (const part of splitTopLevel(source)) {
      const colon = part.indexOf(':')
      if (colon <= 0) expressionError('条件项要写成「名字: 表达式」')
      const name = part.slice(0, colon).trim()
      if (!/^[^\s"'<>=/]+(?:\s+[^\s"'<>=/]+)*$/.test(name)) expressionError(`名字「${name}」不合法`)
      const ast = parseExpression(part.slice(colon + 1).trim())
      if (!ast.ok) throw ast.error
      output.push({ name, expression: ast.value })
    }
    if (!output.length) expressionError('条件列表不能为空')
    return output
  })
}

export function parseEach(source) {
  return attempt(() => {
    if (typeof source !== 'string') expressionError('each 绑定必须是字符串')
    const match = /^\s*([\p{L}_$][\p{L}\p{N}_$]*)\s*(?:,\s*([\p{L}_$][\p{L}\p{N}_$]*)\s*)?\s+in\s+([\s\S]+)$/u.exec(source)
    if (!match) expressionError('each 要写成「item in items」或「item, index in items」')
    if (BAD.has(match[1]) || (match[2] && BAD.has(match[2])) || (match[2] && match[1] === match[2])) expressionError('each 别名不合法')
    const list = parseExpression(match[3])
    if (!list.ok) throw list.error
    if (list.value.type !== 'path') expressionError('each 的 in 后面必须是数组路径')
    return { item: match[1], index: match[2] || '', list: list.value }
  })
}

function own(value, key) {
  return value !== null && (typeof value === 'object' || typeof value === 'string') && Object.hasOwn(Object(value), key)
}

function dig(root, keys) {
  let value = root
  for (const key of keys) {
    if (!own(value, key)) return { found: false, value: undefined }
    value = value[key]
  }
  return { found: true, value }
}

function evaluatePath(ast, environment) {
  const keys = ast.segments.map((segment, index) => index === 0 ? segment.value : evaluateAst(segment, environment))
  for (const key of keys) {
    if (typeof key !== 'string' && !(typeof key === 'number' && Number.isSafeInteger(key) && key >= 0)) expressionError('路径键必须是字符串或非负整数')
    if (BAD.has(String(key))) expressionError(`路径中不允许「${key}」`)
  }
  const alias = environment.scope?.[String(keys[0])]
  if (alias?.absolute) return { absolute: [...alias.absolute, ...keys.slice(1).map(String)] }
  if (alias) return { relative: alias.value, rest: keys.slice(1).map(String) }
  return { absolute: keys.map(String) }
}

function resolve(ast, environment) {
  if (ast.type !== 'path') expressionError('需要数据路径表达式')
  const result = evaluatePath(ast, environment)
  if (result.absolute) return result
  const read = dig(result.relative, result.rest)
  return { value: read.value, found: read.found }
}

function evaluateAst(ast, environment, soft = false) {
  if (ast.type === 'literal') return ast.value
  if (ast.type === 'path') {
    const result = resolve(ast, environment)
    if (result.absolute) {
      const read = environment.read(result.absolute, soft)
      return read.value
    }
    return result.value
  }
  if (ast.type === 'unary') {
    const value = evaluateAst(ast.value, environment, soft || ast.operator === '!')
    if (ast.operator === '!') return !value
    if (ast.operator === '-') return -value
    return +value
  }
  if (ast.type === 'conditional') return evaluateAst(ast.condition, environment, true) ? evaluateAst(ast.whenTrue, environment, soft) : evaluateAst(ast.whenFalse, environment, soft)
  if (ast.type === 'binary') {
    if (ast.operator === '&&') {
      const left = evaluateAst(ast.left, environment, true)
      return left ? evaluateAst(ast.right, environment, soft) : left
    }
    if (ast.operator === '||') {
      const left = evaluateAst(ast.left, environment, true)
      return left || evaluateAst(ast.right, environment, soft)
    }
    const compared = COMPARE.has(ast.operator)
    const left = evaluateAst(ast.left, environment, soft || compared)
    const right = evaluateAst(ast.right, environment, soft || compared)
    switch (ast.operator) {
      case '==': return left == right
      case '!=': return left != right
      case '===': return left === right
      case '!==': return left !== right
      case '<': return left < right
      case '>': return left > right
      case '<=': return left <= right
      case '>=': return left >= right
      case '+': return (left == null ? (typeof right === 'number' ? 0 : '') : left) + (right == null ? (typeof left === 'number' ? 0 : '') : right)
      case '-': return left - right
      case '*': return left * right
      case '/': return left / right
      case '%': return left % right
      default: expressionError('内部运算符不在白名单中')
    }
  }
  expressionError('表达式节点不合法')
}

function astField(ast, key, required = true) {
  const descriptor = Object.getOwnPropertyDescriptor(ast, key)
  if (!descriptor) {
    if (required) expressionError(`表达式节点缺少「${key}」`)
    return undefined
  }
  if (!Object.hasOwn(descriptor, 'value')) expressionError(`表达式节点「${key}」不能是访问器`)
  return descriptor.value
}

function exactAstKeys(ast, expected) {
  if (!ast || typeof ast !== 'object' || Array.isArray(ast) || (Object.getPrototypeOf(ast) !== Object.prototype && Object.getPrototypeOf(ast) !== null)) expressionError('表达式节点必须是普通对象')
  const keys = Reflect.ownKeys(ast)
  if (keys.some((key) => typeof key !== 'string') || keys.length !== expected.length || keys.some((key) => !expected.includes(key))) expressionError('表达式节点包含不支持的字段')
}

function normalizeAst(ast, depth = 0, budget = { nodes: 0 }) {
  budget.nodes++
  if (budget.nodes > MAX_TOKENS || depth > 80) expressionError('表达式节点超过安全上限')
  const type = astField(ast, 'type')
  if (type === 'literal') {
    exactAstKeys(ast, ['type', 'value'])
    const value = astField(ast, 'value')
    if (!(value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)))) expressionError('字面量类型不受支持')
    if (typeof value === 'string' && value.length > MAX_EXPRESSION_LENGTH) expressionError('字面量超过安全上限')
    return { type, value }
  }
  if (type === 'path') {
    exactAstKeys(ast, ['type', 'segments'])
    const segments = astField(ast, 'segments')
    let rawSegments
    try { rawSegments = denseArray(segments, 80) } catch { expressionError('路径段无效') }
    if (!rawSegments.length) expressionError('路径段无效')
    const normalized = []
    for (let index = 0; index < rawSegments.length; index++) {
      const segment = rawSegments[index]
      if (index === 0) {
        exactAstKeys(segment, ['type', 'value'])
        const value = astField(segment, 'value')
        if (astField(segment, 'type') !== 'literal' || typeof value !== 'string' || !value) expressionError('路径根必须是字段名')
        normalized.push({ type: 'literal', value })
      } else if (segment && typeof segment === 'object' && !Array.isArray(segment) && Object.getOwnPropertyDescriptor(segment, 'type')?.value === 'literal') {
        exactAstKeys(segment, ['type', 'value'])
        const value = astField(segment, 'value')
        if (!(typeof value === 'string' || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)) || BAD.has(String(value))) expressionError('路径字段不合法')
        normalized.push({ type: 'literal', value })
      } else normalized.push(normalizeAst(segment, depth + 1, budget))
    }
    return { type, segments: normalized }
  }
  if (type === 'unary') {
    exactAstKeys(ast, ['type', 'operator', 'value'])
    const operator = astField(ast, 'operator')
    if (!['!', '+', '-'].includes(operator)) expressionError('一元运算符不在白名单中')
    return { type, operator, value: normalizeAst(astField(ast, 'value'), depth + 1, budget) }
  }
  if (type === 'binary') {
    exactAstKeys(ast, ['type', 'operator', 'left', 'right'])
    const operator = astField(ast, 'operator')
    if (!Object.hasOwn(PRECEDENCE, operator)) expressionError('二元运算符不在白名单中')
    return { type, operator, left: normalizeAst(astField(ast, 'left'), depth + 1, budget), right: normalizeAst(astField(ast, 'right'), depth + 1, budget) }
  }
  if (type === 'conditional') {
    exactAstKeys(ast, ['type', 'condition', 'whenTrue', 'whenFalse'])
    return {
      type,
      condition: normalizeAst(astField(ast, 'condition'), depth + 1, budget),
      whenTrue: normalizeAst(astField(ast, 'whenTrue'), depth + 1, budget),
      whenFalse: normalizeAst(astField(ast, 'whenFalse'), depth + 1, budget),
    }
  }
  expressionError('表达式节点类型不在白名单中')
}

function normalizePairsInput(source) {
  let pairs
  try { pairs = denseArray(source, MAX_TOKENS) } catch { expressionError('条件项必须是稠密有界数组') }
  if (!pairs.length) expressionError('条件项不能为空')
  return pairs.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || (Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null)) expressionError('条件项格式无效')
    const keys = Reflect.ownKeys(item)
    if (keys.some((key) => typeof key !== 'string') || keys.length !== 2 || !keys.includes('name') || !keys.includes('expression')) expressionError('条件项包含不支持的字段')
    const name = Object.getOwnPropertyDescriptor(item, 'name')
    const expression = Object.getOwnPropertyDescriptor(item, 'expression')
    if (!name || !Object.hasOwn(name, 'value') || typeof name.value !== 'string' || !expression || !Object.hasOwn(expression, 'value')) expressionError('条件项需要字符串名字和表达式')
    return { name: name.value, expression: normalizeAst(expression.value) }
  })
}

function normalizeEachInput(specification) {
  if (typeof specification === 'string') {
    const parsed = parseEach(specification)
    if (!parsed.ok) throw parsed.error
    return parsed.value
  }
  exactAstKeys(specification, ['item', 'index', 'list'])
  const item = astField(specification, 'item')
  const index = astField(specification, 'index')
  if (typeof item !== 'string' || !/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(item) || BAD.has(item)) expressionError('each item 名不合法')
  if (typeof index !== 'string' || (index && (!/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(index) || BAD.has(index) || index === item))) expressionError('each index 名不合法')
  const list = normalizeAst(astField(specification, 'list'))
  if (list.type !== 'path') expressionError('each list 必须是数据路径')
  return { item, index, list }
}

export function evaluateExpression(astOrSource, model, scope = null) {
  return attempt(() => {
    const safeModel = cloneJson(model)
    const safeScope = normalizeScope(scope)
    let ast = astOrSource
    if (typeof astOrSource === 'string') {
      const parsed = parseExpression(astOrSource)
      if (!parsed.ok) throw parsed.error
      ast = parsed.value
    }
    return evaluateAst(normalizeAst(ast), makeEnvironment(safeModel, safeScope))
  })
}

function denseArray(value, maximum = 100000) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || !Number.isSafeInteger(value.length) || value.length > maximum) throw new PrototypeError('invalid-input', '数组类型或长度无效')
  const keys = Reflect.ownKeys(value)
  if (keys.length !== value.length + 1 || keys.some((key) => typeof key === 'symbol' || (key !== 'length' && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)))) throw new PrototypeError('invalid-input', '数组不能有空位或额外属性')
  const output = []
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw new PrototypeError('invalid-input', '数组项不能缺失或是访问器')
    output.push(descriptor.value)
  }
  return output
}

function normalizePath(path, scope = null) {
  scope = normalizeScope(scope)
  if (Array.isArray(path)) {
    const items = denseArray(path, 80)
    if (!items.length) throw new PrototypeError('invalid-path', '路径不能为空')
    if (items.some((item) => typeof item === 'number' && (!Number.isSafeInteger(item) || item < 0))) throw new PrototypeError('invalid-path', '数组路径序号必须是非负安全整数')
    const keys = items.map((item) => typeof item === 'number' ? String(item) : item)
    if (keys.some((item) => typeof item !== 'string' || !item.length || BAD.has(item))) throw new PrototypeError('invalid-path', '路径包含无效字段')
    return resolvePathKeys(keys, scope)
  }
  if (typeof path !== 'string') throw new PrototypeError('invalid-path', '路径必须是字符串或字符串数组')
  const parsed = parseExpression(path)
  if (!parsed.ok) throw new PrototypeError('invalid-path', parsed.error.message, parsed.error.details)
  if (parsed.value.type !== 'path') throw new PrototypeError('invalid-path', `「${path}」不是数据路径`)
  try {
    const resolved = evaluatePath(parsed.value, { data: null, scope, read: () => ({ found: false, value: undefined }) })
    if (resolved.absolute) return resolved.absolute
    throw new PrototypeError('invalid-path', '不能通过值别名修改数据路径')
  } catch (error) {
    if (error instanceof PrototypeError && error.code === 'invalid-expression') throw new PrototypeError('invalid-path', error.message, error.details)
    throw error
  }
}

function resolvePathKeys(keys, scope) {
  const alias = scope?.[keys[0]]
  if (!alias) return keys
  if (!alias.absolute) throw new PrototypeError('invalid-path', '不能通过值别名修改数据路径')
  return [...alias.absolute, ...keys.slice(1)]
}

function cloneJson(value, depth = 0, budget = { nodes: 0, characters: 0 }) {
  budget.nodes++
  if (budget.nodes > 100000) throw new PrototypeError('invalid-data', '模拟数据项目数超过安全上限')
  if (depth > 80) throw new PrototypeError('invalid-data', '模拟数据嵌套超过安全上限')
  if (typeof value === 'string') {
    budget.characters += value.length
    if (value.length > MAX_DATA_STRING_LENGTH || budget.characters > 10 * MAX_DATA_STRING_LENGTH) throw new PrototypeError('invalid-data', '模拟数据字符串超过安全上限')
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (Array.isArray(value)) return denseArray(value).map((item) => cloneJson(item, depth + 1, budget))
  if (value && typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    for (const key of Object.getOwnPropertyNames(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) throw new PrototypeError('invalid-data', `模拟数据字段「${key}」必须是可枚举数据字段`)
    }
    const copy = {}
    for (const key of Object.keys(value)) {
      if (BAD.has(key)) throw new PrototypeError('invalid-data', `模拟数据中不允许字段「${key}」`)
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      Object.defineProperty(copy, key, { value: cloneJson(descriptor.value, depth + 1, budget), enumerable: true, configurable: true, writable: true })
    }
    return copy
  }
  throw new PrototypeError('invalid-data', '模拟数据必须是 JSON 可表示的数据')
}

function put(root, keys, value) {
  let target = root
  for (let index = 0; index < keys.length - 1; index++) {
    const key = keys[index]
    const next = keys[index + 1]
    if (!target || typeof target !== 'object') throw new PrototypeError('invalid-path', '不能向标量字段写入子字段')
    if (!own(target, key) || target[key] === null || typeof target[key] !== 'object') target[key] = /^\d+$/.test(next) ? [] : {}
    target = target[key]
  }
  if (!target || typeof target !== 'object') throw new PrototypeError('invalid-path', '不能向标量字段写入子字段')
  target[keys[keys.length - 1]] = cloneJson(value)
}

function normalizeScope(scope) {
  if (scope == null) return null
  if (typeof scope !== 'object' || Array.isArray(scope) || (Object.getPrototypeOf(scope) !== Object.prototype && Object.getPrototypeOf(scope) !== null)) throw new PrototypeError('invalid-input', 'scope 必须是普通对象')
  const output = Object.create(null)
  for (const key of Reflect.ownKeys(scope)) {
    if (typeof key !== 'string' || !/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(key) || BAD.has(key)) throw new PrototypeError('invalid-input', 'scope 键名无效')
    const descriptor = Object.getOwnPropertyDescriptor(scope, key)
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw new PrototypeError('invalid-input', 'scope 不能包含访问器')
    const alias = descriptor.value
    if (!alias || typeof alias !== 'object' || Array.isArray(alias) || (Object.getPrototypeOf(alias) !== Object.prototype && Object.getPrototypeOf(alias) !== null)) throw new PrototypeError('invalid-input', 'scope 别名格式无效')
    const aliasKeys = Reflect.ownKeys(alias)
    if (aliasKeys.some((name) => typeof name !== 'string') || aliasKeys.length !== 1) throw new PrototypeError('invalid-input', 'scope 别名格式无效')
    const aliasDescriptor = Object.getOwnPropertyDescriptor(alias, aliasKeys[0])
    if (!aliasDescriptor || !Object.hasOwn(aliasDescriptor, 'value')) throw new PrototypeError('invalid-input', 'scope 别名不能是访问器')
    if (aliasKeys[0] === 'absolute' || aliasKeys[0] === 'abs') {
      const absolute = denseArray(aliasDescriptor.value, 80)
      if (!absolute.length || absolute.some((segment) => typeof segment !== 'string' || !segment || BAD.has(segment))) throw new PrototypeError('invalid-input', 'scope 路径无效')
      output[key] = { absolute: [...absolute] }
    } else if (aliasKeys[0] === 'value' || aliasKeys[0] === 'val') output[key] = { value: cloneJson(aliasDescriptor.value) }
    else throw new PrototypeError('invalid-input', 'scope 别名格式无效')
  }
  return output
}

function makeEnvironment(model, scope) {
  scope = normalizeScope(scope)
  return {
    data: model,
    scope,
    read(keys) {
      const result = dig(model, keys)
      return result.found ? { found: true, value: cloneJson(result.value) } : result
    },
  }
}

function safeUrl(value) {
  const compact = String(value).replace(/[\u0000-\u0020\u007f]/g, '')
  let protocol = ''
  try { protocol = new URL(value, 'https://prototype.invalid/').protocol.toLowerCase() } catch { protocol = `${compact.split(':')[0].toLowerCase()}:` }
  if (protocol === 'javascript:' || protocol === 'vbscript:') return false
  return protocol !== 'data:' || IMAGE_DATA_URL.test(compact)
}

function safeAttribute(name, tagName) {
  const attribute = name.toLowerCase()
  const tag = String(tagName || '').toUpperCase()
  return /^[A-Za-z_:][A-Za-z0-9_.:-]*$/.test(attribute) && !/^on/.test(attribute) && attribute !== 'srcdoc' && attribute !== 'style' && attribute !== 'http-equiv' && !attribute.startsWith('data-mock') && !BLOCKED_ATTRIBUTE_TAGS.has(tag)
}

export class MockModel {
  #initial
  #data

  constructor(initial = {}) {
    if (!initial || typeof initial !== 'object' || Array.isArray(initial)) throw new PrototypeError('invalid-data', 'mock 数据顶层必须是对象')
    this.#initial = cloneJson(initial)
    this.#data = cloneJson(initial)
  }

  snapshot() {
    return attempt(() => cloneJson(this.#data), 'invalid-data')
  }

  read(path, scope = null) {
    return attempt(() => {
      const keys = normalizePath(path, scope)
      const result = dig(this.#data, keys)
      return { found: result.found, value: result.found ? cloneJson(result.value) : undefined }
    }, 'invalid-path')
  }

  get(path, scope = null) {
    const result = this.read(path, scope)
    if (!result.ok) return result
    return ok(result.value.value)
  }

  set(path, value, scope = null) {
    return attempt(() => {
      const keys = normalizePath(path, scope)
      const stored = value === undefined ? null : value
      const next = cloneJson(this.#data)
      put(next, keys, stored)
      this.#data = next
      return cloneJson(stored)
    })
  }

  patch(changes, scope = null) {
    return attempt(() => {
      let operations
      if (typeof changes === 'string') {
        const parsed = parsePatch(changes)
        if (!parsed.ok) throw parsed.error
        operations = parsed.value
      } else if (Array.isArray(changes) && changes.length && changes.length <= MAX_TOKENS) {
        operations = denseArray(changes, MAX_TOKENS).map((item) => {
          if (!item || typeof item !== 'object' || Array.isArray(item) || (Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null)) throw new PrototypeError('invalid-input', 'patch 项必须是普通对象')
          const keys = Reflect.ownKeys(item)
          if (keys.some((key) => typeof key !== 'string') || keys.length !== 2 || !keys.includes('path') || !keys.includes('value')) throw new PrototypeError('invalid-input', 'patch 项必须且只能包含 path 和 value')
          const path = Object.getOwnPropertyDescriptor(item, 'path')
          const value = Object.getOwnPropertyDescriptor(item, 'value')
          if (!path || !Object.hasOwn(path, 'value') || !value || !Object.hasOwn(value, 'value')) throw new PrototypeError('invalid-input', 'patch 项不能包含访问器')
          return { path: path.value, value: value.value }
        })
      } else throw new PrototypeError('invalid-input', 'patch 必须是非空有界表达式或操作数组')
      let next = cloneJson(this.#data)
      for (const operation of operations) {
        if (Object.hasOwn(operation, 'target')) {
          const env = makeEnvironment(next, scope)
          const keys = normalizePathAst(operation.target, env)
          const value = evaluateAst(operation.value, env)
          put(next, keys, value === undefined ? null : value)
        } else put(next, normalizePath(operation.path, scope), operation.value)
      }
      this.#data = next
      return cloneJson(next)
    })
  }

  show(expression, scope = null) {
    return attempt(() => {
      const parsed = typeof expression === 'string' ? parseExpression(expression) : ok(normalizeAst(expression))
      if (!parsed.ok) throw parsed.error
      return !!evaluateAst(parsed.value, makeEnvironment(this.#data, scope), true)
    })
  }

  each(specification, scope = null) {
    return attempt(() => {
      const parsed = ok(normalizeEachInput(specification))
      const environment = makeEnvironment(this.#data, scope)
      const resolved = evaluatePath(parsed.value.list, environment)
      let items
      let found
      let absolute
      if (resolved.absolute) {
        const read = dig(this.#data, resolved.absolute)
        items = read.value
        found = read.found
        absolute = resolved.absolute
      } else {
        items = resolved.value
        found = resolved.found
      }
      if (!found) return { found: false, items: [] }
      if (!Array.isArray(items)) throw new PrototypeError('invalid-shape', 'each 绑定的路径不是数组')
      const rows = items.slice(0, 500).map((item, index) => {
        const childScope = Object.assign(Object.create(null), normalizeScope(scope) || {})
        childScope[parsed.value.item] = absolute ? { abs: [...absolute, String(index)] } : { val: cloneJson(item) }
        if (parsed.value.index) childScope[parsed.value.index] = { val: index }
        return { item: cloneJson(item), index, scope: childScope }
      })
      return { found: true, items: rows, truncated: items.length > rows.length }
    })
  }

  model(path, value, scope = null) {
    if (arguments.length >= 2) return this.set(path, value, scope)
    return this.get(path)
  }

  class(source, scope = null) {
    return this.classBindings(source, scope)
  }

  classBindings(source, scope = null) {
    return attempt(() => {
      const parsed = typeof source === 'string' ? parsePairs(source) : ok(normalizePairsInput(source))
      if (!parsed.ok) throw parsed.error
      const active = []
      for (const pair of parsed.value) {
        const name = pair.name.trim()
        const tokens = name.split(/\s+/)
        if (tokens.some((token) => !/^[A-Za-z0-9_-]+$/.test(token))) throw new PrototypeError('invalid-input', `class 名「${name}」不合法`)
        if (evaluateAst(pair.expression, makeEnvironment(this.#data, scope), true)) active.push(...tokens)
      }
      return [...new Set(active)]
    })
  }

  attr(source, options = {}) {
    return attempt(() => {
      if (!options || typeof options !== 'object' || Array.isArray(options) || (Object.getPrototypeOf(options) !== Object.prototype && Object.getPrototypeOf(options) !== null)) throw new PrototypeError('invalid-input', 'attr options 必须是普通对象')
      const optionKeys = Reflect.ownKeys(options)
      if (optionKeys.some((key) => typeof key !== 'string' || !['scope', 'tagName'].includes(key))) throw new PrototypeError('invalid-input', 'attr options 包含未知字段')
      const scopeDescriptor = Object.getOwnPropertyDescriptor(options, 'scope')
      const tagDescriptor = Object.getOwnPropertyDescriptor(options, 'tagName')
      if ((scopeDescriptor && !Object.hasOwn(scopeDescriptor, 'value')) || (tagDescriptor && !Object.hasOwn(tagDescriptor, 'value'))) throw new PrototypeError('invalid-input', 'attr options 不能包含访问器')
      const scope = scopeDescriptor?.value ?? null
      const tagName = tagDescriptor?.value ?? ''
      if (tagName !== '' && typeof tagName !== 'string') throw new PrototypeError('invalid-input', 'tagName 必须是字符串')
      const parsed = typeof source === 'string' ? parsePairs(source) : ok(normalizePairsInput(source))
      if (!parsed.ok) throw parsed.error
      const changes = []
      for (const pair of parsed.value) {
        const name = pair.name.toLowerCase()
        if (!safeAttribute(name, tagName)) throw new PrototypeError('unsafe-attribute', `不能设置属性「${name}」`)
        const value = evaluateAst(pair.expression, makeEnvironment(this.#data, scope))
        if (value == null || value === false) {
          changes.push({ name, present: false, value: null })
          continue
        }
        const text = value === true ? '' : String(value)
        if (URL_ATTRIBUTES.has(name) && !safeUrl(text)) throw new PrototypeError('unsafe-url', `属性「${name}」不能设置为脚本或非图片 data 地址`)
        changes.push({ name, present: true, value: text })
      }
      return changes
    })
  }

  reset() {
    return attempt(() => {
      this.#data = cloneJson(this.#initial)
      return cloneJson(this.#data)
    }, 'invalid-data')
  }
}

function normalizePathAst(ast, environment) {
  const resolved = evaluatePath(ast, environment)
  if (!resolved.absolute) throw new PrototypeError('invalid-path', '不能通过值别名修改数据路径')
  return resolved.absolute
}

export function createMockModel(initial = {}) {
  return attempt(() => new MockModel(initial), 'invalid-data')
}

export function safeAttributeName(name, tagName = '') {
  if (typeof name !== 'string' || !name.trim()) return false
  return safeAttribute(name.trim(), tagName)
}
