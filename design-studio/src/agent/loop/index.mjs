const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const TOOL_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const DEFAULTS = Object.freeze({
  maxTools: 14,
  maxRounds: 4,
  maxToolCalls: 64,
  maxTokens: 32000,
  maxOutputTokens: 2048,
  approvalPollMs: 500,
  toolTimeoutMs: 120000,
})

export class AgentLoopError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'AgentLoopError'
    this.code = code
    this.details = Object.freeze({ ...details })
  }
}

function fail(code, message, details) {
  throw new AgentLoopError(code, message, details)
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function byteLength(value) {
  return new TextEncoder().encode(value).byteLength
}

function jsonByteLength(value, code = 'PARAM_INVALID') {
  let serialized
  try {
    serialized = JSON.stringify(value)
  } catch (error) {
    fail(code, `无法序列化 JSON 数据：${error instanceof Error ? error.message : String(error)}`)
  }
  if (typeof serialized !== 'string') fail(code, 'JSON 数据不可序列化')
  return byteLength(serialized)
}

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key)
}

function extractHandleId(handle) {
  if (typeof handle === 'string' && handle.length > 0) return handle
  if (isRecord(handle)) {
    if (typeof handle.id === 'string' && handle.id.length > 0) return handle.id
    if (typeof handle.handleId === 'string' && handle.handleId.length > 0) return handle.handleId
  }
  fail('MODEL_PROTOCOL_INVALID', 'model.create 未返回可用的 handle ID')
}

function checkCounter(value, label, maximum) {
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum) {
    fail('LOOP_CONFIG_INVALID', `${label} 必须是 0 到 ${maximum} 的安全整数`, { value })
  }
  return value
}

function imageBytes(base64) {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  return base64.length === 0 ? 0 : base64.length * 3 / 4 - padding
}

function validateImage(image, counters, index, limit = 1024 * 1024, totalLimit = 2 * 1024 * 1024) {
  if (!isRecord(image)) fail('PARAM_INVALID', `第 ${index + 1} 张图片必须是对象`)
  if (!IMAGE_TYPES.has(image.mimeType)) fail('IMAGE_TYPE_UNSUPPORTED', `不支持图片类型：${String(image.mimeType)}`)
  if (typeof image.path === 'string') {
    if (image.path.length === 0 || image.path.includes('\0')) fail('PARAM_INVALID', `第 ${index + 1} 张图片路径无效`)
    counters.pathImages += 1
    return { mimeType: image.mimeType, path: image.path }
  }
  if (typeof image.base64 !== 'string' || !BASE64_RE.test(image.base64)) {
    fail('PARAM_INVALID', `第 ${index + 1} 张图片的 Base64 无效`)
  }
  const decodedBytes = imageBytes(image.base64)
  if (decodedBytes > limit) fail('IMAGE_TOO_LARGE', `第 ${index + 1} 张图片超过 ${limit} 字节`)
  counters.base64Bytes += decodedBytes
  if (counters.base64Bytes > totalLimit) fail('IMAGE_TOO_LARGE', `单次请求 Base64 图片总量超过 ${totalLimit} 字节`)
  return { mimeType: image.mimeType, base64: image.base64 }
}

function validateOutputImage(image, counters, index) {
  if (!isRecord(image)) fail('MODEL_PROTOCOL_INVALID', `第 ${index + 1} 张输出图片必须是对象`)
  if (!IMAGE_TYPES.has(image.mimeType)) fail('IMAGE_TYPE_UNSUPPORTED', `不支持图片类型：${String(image.mimeType)}`)
  if (typeof image.base64 !== 'string' || !BASE64_RE.test(image.base64)) fail('MODEL_PROTOCOL_INVALID', `第 ${index + 1} 张输出图片 Base64 无效`)
  const decodedBytes = imageBytes(image.base64)
  if (decodedBytes > 1.5 * 1024 * 1024) fail('IMAGE_TOO_LARGE', `第 ${index + 1} 张输出图片超过 1.5 MiB`)
  counters.base64Bytes += decodedBytes
  if (counters.base64Bytes > 2 * 1024 * 1024) fail('IMAGE_TOO_LARGE', '输出图片总量超过 2 MiB')
  return { mimeType: image.mimeType, base64: image.base64 }
}

export function validateMessages(messages) {
  if (!Array.isArray(messages) || messages.length > 200) fail('PARAM_INVALID', 'messages 必须是最多 200 条的数组')
  const counters = { pathImages: 0, base64Bytes: 0, imageCount: 0, contentBytes: 0 }
  const expectedCalls = new Map()
  const normalized = messages.map((raw, index) => {
    if (!isRecord(raw)) fail('PARAM_INVALID', `第 ${index + 1} 条消息必须是对象`)
    if (!['user', 'assistant', 'tool'].includes(raw.role)) fail('PARAM_INVALID', `第 ${index + 1} 条消息 role 无效`)
    if (typeof raw.content !== 'string') fail('PARAM_INVALID', `第 ${index + 1} 条消息 content 必须是字符串`)
    const contentBytes = byteLength(raw.content)
    if (contentBytes > 128 * 1024) fail('REQUEST_TOO_LARGE', `第 ${index + 1} 条消息 content 超过 128 KiB`)
    counters.contentBytes += contentBytes
    if (counters.contentBytes > 512 * 1024) fail('REQUEST_TOO_LARGE', '消息正文合计超过 512 KiB')
    if (expectedCalls.size > 0 && raw.role !== 'tool') {
      fail('PARAM_INVALID', 'assistant.toolCalls 必须先与所有 tool 消息配对')
    }
    const message = { ...raw }
    if (raw.role === 'assistant') {
      if (hasOwn(raw, 'images')) fail('PARAM_INVALID', 'assistant 消息不支持 images')
      if (raw.reasoning !== undefined) {
        if (typeof raw.reasoning !== 'string' || byteLength(raw.reasoning) > 64 * 1024) {
          fail('PARAM_INVALID', 'assistant.reasoning 必须是最多 64 KiB 的字符串')
        }
      }
      if (raw.providerState !== undefined) {
        if (!isRecord(raw.providerState)) fail('PARAM_INVALID', 'assistant.providerState 必须是对象')
        let providerBytes = 0
        for (const key of ['signature', 'thinkingBlocksJson']) {
          const value = raw.providerState[key]
          if (value !== undefined && typeof value !== 'string') fail('PARAM_INVALID', `providerState.${key} 必须是字符串`)
          if (typeof value === 'string') providerBytes += byteLength(value)
        }
        if (providerBytes > 256 * 1024) fail('PARAM_INVALID', 'providerState 合计超过 256 KiB')
      }
      if (raw.toolCalls !== undefined) {
        if (!Array.isArray(raw.toolCalls) || raw.toolCalls.length > 32) fail('PARAM_INVALID', 'assistant.toolCalls 最多 32 条')
        let argumentBytes = 0
        const seen = new Set()
        for (const call of raw.toolCalls) {
          if (!isRecord(call) || typeof call.id !== 'string' || call.id.length === 0 || typeof call.name !== 'string' || call.name.length === 0 || !isRecord(call.arguments)) {
            fail('PARAM_INVALID', 'toolCall 必须包含 id、name 与对象 arguments')
          }
          if (seen.has(call.id) || expectedCalls.has(call.id)) fail('PARAM_INVALID', `toolCall ID 重复：${call.id}`)
          seen.add(call.id)
          const size = jsonByteLength(call.arguments)
          if (size > 64 * 1024) fail('PARAM_INVALID', `toolCall ${call.id} arguments 超过 64 KiB`)
          argumentBytes += size
          expectedCalls.set(call.id, call.name)
        }
        if (argumentBytes > 64 * 1024) fail('PARAM_INVALID', 'assistant.toolCalls arguments 合计超过 64 KiB')
      }
    } else {
      if (raw.role === 'tool') {
        if (typeof raw.toolCallId !== 'string' || !expectedCalls.has(raw.toolCallId)) {
          fail('PARAM_INVALID', `toolCallId 未匹配前置 assistant 调用：${String(raw.toolCallId)}`)
        }
        if (typeof raw.name !== 'string' || expectedCalls.get(raw.toolCallId) !== raw.name) {
          fail('PARAM_INVALID', `tool 消息名称与 toolCall 不匹配：${String(raw.toolCallId)}`)
        }
        expectedCalls.delete(raw.toolCallId)
      }
      if (raw.role === 'user' && hasOwn(raw, 'toolCallId')) fail('PARAM_INVALID', 'user 消息不能包含 toolCallId')
      if (raw.images !== undefined) {
        if (!Array.isArray(raw.images) || raw.images.length > 4) fail('PARAM_INVALID', '单条消息最多 4 张图片')
        counters.imageCount += raw.images.length
        if (counters.imageCount > 8) fail('PARAM_INVALID', '单次请求最多 8 张图片')
        message.images = raw.images.map((image, imageIndex) => validateImage(image, counters, imageIndex))
      }
    }
    return message
  })
  if (expectedCalls.size > 0) fail('PARAM_INVALID', 'messages 末尾仍有未配对的 toolCall')
  return normalized
}

function validateSchemaShape(schema, depth = 0) {
  if (!isRecord(schema) || depth > 32) fail('PARAM_INVALID', 'inputSchema 必须是有限深度的 JSON Schema 对象')
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type]
    if (types.length === 0 || types.some((type) => !['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'].includes(type))) {
      fail('PARAM_INVALID', 'inputSchema.type 无效')
    }
  }
  if (schema.properties !== undefined) {
    if (!isRecord(schema.properties)) fail('PARAM_INVALID', 'inputSchema.properties 必须是对象')
    for (const child of Object.values(schema.properties)) validateSchemaShape(child, depth + 1)
  }
  if (schema.items !== undefined) validateSchemaShape(schema.items, depth + 1)
  for (const keyword of ['allOf', 'anyOf', 'oneOf']) {
    if (schema[keyword] !== undefined) {
      if (!Array.isArray(schema[keyword]) || schema[keyword].length === 0) fail('PARAM_INVALID', `inputSchema.${keyword} 必须是非空数组`)
      for (const child of schema[keyword]) validateSchemaShape(child, depth + 1)
    }
  }
  if (schema.not !== undefined) validateSchemaShape(schema.not, depth + 1)
  if (isRecord(schema.additionalProperties)) validateSchemaShape(schema.additionalProperties, depth + 1)
}

function typeMatches(value, type) {
  if (type === 'null') return value === null
  if (type === 'object') return isRecord(value)
  if (type === 'array') return Array.isArray(value)
  if (type === 'string') return typeof value === 'string'
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value)
  if (type === 'integer') return Number.isSafeInteger(value)
  if (type === 'boolean') return typeof value === 'boolean'
  return true
}

function validateAgainstSchema(value, schema, path = '$', depth = 0) {
  if (depth > 32) return [`${path}: schema nesting limit exceeded`]
  const errors = []
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type]
    if (!types.some((type) => typeMatches(value, type))) errors.push(`${path}: expected ${types.join('|')}`)
  }
  if (hasOwn(schema, 'const') && !sameJson(value, schema.const)) errors.push(`${path}: does not match const`)
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => sameJson(value, item))) errors.push(`${path}: is not in enum`)
  if (typeof value === 'string') {
    const length = Array.from(value).length
    if (Number.isFinite(schema.minLength) && length < schema.minLength) errors.push(`${path}: shorter than minLength`)
    if (Number.isFinite(schema.maxLength) && length > schema.maxLength) errors.push(`${path}: longer than maxLength`)
    if (typeof schema.pattern === 'string') {
      try {
        if (!new RegExp(schema.pattern).test(value)) errors.push(`${path}: does not match pattern`)
      } catch {
        errors.push(`${path}: schema pattern is invalid`)
      }
    }
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (Number.isFinite(schema.minimum) && value < schema.minimum) errors.push(`${path}: below minimum`)
    if (Number.isFinite(schema.maximum) && value > schema.maximum) errors.push(`${path}: above maximum`)
    if (Number.isFinite(schema.exclusiveMinimum) && value <= schema.exclusiveMinimum) errors.push(`${path}: below exclusiveMinimum`)
    if (Number.isFinite(schema.exclusiveMaximum) && value >= schema.exclusiveMaximum) errors.push(`${path}: above exclusiveMaximum`)
    if (Number.isFinite(schema.multipleOf) && schema.multipleOf > 0 && Math.abs(value / schema.multipleOf - Math.round(value / schema.multipleOf)) > 1e-10) {
      errors.push(`${path}: is not a multipleOf value`)
    }
  }
  if (Array.isArray(value)) {
    if (Number.isFinite(schema.minItems) && value.length < schema.minItems) errors.push(`${path}: fewer than minItems`)
    if (Number.isFinite(schema.maxItems) && value.length > schema.maxItems) errors.push(`${path}: more than maxItems`)
    if (schema.items !== undefined && isRecord(schema.items)) {
      value.forEach((item, index) => errors.push(...validateAgainstSchema(item, schema.items, `${path}[${index}]`, depth + 1)))
    }
    if (schema.uniqueItems === true) {
      for (let index = 0; index < value.length; index++) {
        if (value.slice(0, index).some((item) => sameJson(item, value[index]))) {
          errors.push(`${path}: duplicate array item`)
          break
        }
      }
    }
  }
  if (isRecord(value)) {
    const properties = isRecord(schema.properties) ? schema.properties : {}
    if (Array.isArray(schema.required)) {
      for (const required of schema.required) if (typeof required === 'string' && !hasOwn(value, required)) errors.push(`${path}.${required}: required`)
    }
    if (Number.isFinite(schema.minProperties) && Object.keys(value).length < schema.minProperties) errors.push(`${path}: fewer than minProperties`)
    if (Number.isFinite(schema.maxProperties) && Object.keys(value).length > schema.maxProperties) errors.push(`${path}: more than maxProperties`)
    for (const [key, childValue] of Object.entries(value)) {
      if (hasOwn(properties, key)) errors.push(...validateAgainstSchema(childValue, properties[key], `${path}.${key}`, depth + 1))
      else if (schema.additionalProperties === false) errors.push(`${path}.${key}: additional property is not allowed`)
      else if (isRecord(schema.additionalProperties)) errors.push(...validateAgainstSchema(childValue, schema.additionalProperties, `${path}.${key}`, depth + 1))
    }
  }
  if (Array.isArray(schema.allOf)) {
    for (const child of schema.allOf) errors.push(...validateAgainstSchema(value, child, path, depth + 1))
  }
  if (Array.isArray(schema.anyOf) && !schema.anyOf.some((child) => validateAgainstSchema(value, child, path, depth + 1).length === 0)) errors.push(`${path}: does not match anyOf`)
  if (Array.isArray(schema.oneOf) && schema.oneOf.filter((child) => validateAgainstSchema(value, child, path, depth + 1).length === 0).length !== 1) errors.push(`${path}: does not match exactly one oneOf branch`)
  if (isRecord(schema.not) && validateAgainstSchema(value, schema.not, path, depth + 1).length === 0) errors.push(`${path}: matches prohibited schema`)
  return errors
}

function sameJson(left, right) {
  try {
    return JSON.stringify(left) === JSON.stringify(right)
  } catch {
    return false
  }
}

function validateToolSchema(schema, name) {
  const normalized = schema === undefined ? { type: 'object', properties: {} } : schema
  validateSchemaShape(normalized)
  if (normalized.required !== undefined && !Array.isArray(normalized.required)) {
    fail('PARAM_INVALID', `工具 ${name} 的 required 必须是字符串数组`)
  }
  if (Array.isArray(normalized.required) && normalized.required.some((field) => typeof field !== 'string')) {
    fail('PARAM_INVALID', `工具 ${name} 的 required 必须是字符串数组`)
  }
  if (normalized.required?.some((field) => !isRecord(normalized.properties) || !hasOwn(normalized.properties, field))) {
    fail('PARAM_INVALID', `工具 ${name} 的 required 字段必须声明在 properties 中`)
  }
  const size = jsonByteLength(normalized)
  if (size > 64 * 1024) fail('PARAM_INVALID', `工具 ${name} 的 inputSchema 超过 64 KiB`)
  return normalized
}

function normalizeAppTool(row) {
  if (!isRecord(row) || typeof row.name !== 'string' || row.name.length === 0) fail('PARAM_INVALID', 'app 工具必须包含 name')
  if (row.type === 'plugin' || row.name.startsWith('plugin__')) {
    fail('TOOL_NOT_ALLOWED', `plugin 工具不能作为 app 工具传递：${row.name}`)
  }
  if (row.type !== 'builtin' && row.type !== 'mcp' && row.type !== 'app') fail('PARAM_INVALID', `app 工具类型无效：${String(row.type)}`)
  return {
    definition: { type: 'app', name: row.name },
    route: { kind: 'app', schema: row.inputSchema === undefined ? null : validateToolSchema(row.inputSchema, row.name) },
  }
}

function normalizePluginTool(row) {
  if (!isRecord(row) || typeof row.name !== 'string' || !TOOL_NAME_RE.test(row.name)) fail('PARAM_INVALID', 'plugin 工具 name 必须符合 [A-Za-z0-9_-]{1,64}')
  if (typeof row.description !== 'string' || Array.from(row.description).length > 600) fail('PARAM_INVALID', `plugin 工具 ${row.name} 的 description 必须是最多 600 字符的字符串`)
  if (typeof row.handler !== 'function') fail('PARAM_INVALID', `plugin 工具 ${row.name} 缺少直接 handler`)
  const schema = validateToolSchema(row.inputSchema, row.name)
  return {
    definition: { type: 'custom', name: row.name, description: row.description, inputSchema: schema },
    route: { kind: 'plugin', schema, handler: row.handler },
  }
}

export function createToolRegistry({ appTools = [], pluginTools = [], maxTools = DEFAULTS.maxTools } = {}) {
  checkCounter(maxTools, 'maxTools', 14)
  if (!Array.isArray(appTools) || !Array.isArray(pluginTools)) fail('LOOP_CONFIG_INVALID', 'appTools 与 pluginTools 必须是数组')
  const definitions = []
  const routes = new Map()
  let schemaTotal = 0
  const add = ({ definition, route }) => {
    if (routes.has(definition.name)) fail('PARAM_INVALID', `工具名称重复：${definition.name}`)
    if (definitions.length >= maxTools) fail('TOOL_LIMIT', `工具定义超过上限 ${maxTools}`)
    if (route.kind === 'plugin') schemaTotal += jsonByteLength(definition.inputSchema)
    if (schemaTotal > 256 * 1024) fail('PARAM_INVALID', '全部 plugin 工具 schema 合计超过 256 KiB')
    definitions.push(definition)
    routes.set(definition.name, route)
  }
  for (const row of appTools) add(normalizeAppTool(row))
  for (const row of pluginTools) add(normalizePluginTool(row))
  return Object.freeze({ definitions: Object.freeze(definitions), routes })
}

export async function discoverToolRegistry(hostTools, pluginTools = [], options = {}) {
  if (!hostTools || typeof hostTools.list !== 'function') fail('LOOP_CONFIG_INVALID', 'discoverToolRegistry 需要 hostTools.list')
  const response = await hostTools.list({ includeSchema: true })
  if (!isRecord(response) || !Array.isArray(response.tools)) fail('TOOL_CATALOG_INVALID', 'host.tools.list 未返回 tools 数组')
  const appTools = response.tools.filter((item) => isRecord(item) && (item.type === 'builtin' || item.type === 'mcp'))
  return createToolRegistry({ appTools, pluginTools, ...options })
}

function normalizeToolCall(call, index) {
  if (!isRecord(call) || typeof call.id !== 'string' || call.id.length === 0 || typeof call.name !== 'string' || call.name.length === 0) {
    fail('MODEL_PROTOCOL_INVALID', `第 ${index + 1} 个模型 toolCall 缺少 id 或 name`)
  }
  if (!isRecord(call.arguments)) fail('MODEL_PROTOCOL_INVALID', `toolCall ${call.id} 的 arguments 必须是对象`)
  const argumentBytes = jsonByteLength(call.arguments, 'MODEL_PROTOCOL_INVALID')
  if (argumentBytes > 64 * 1024) fail('MODEL_PROTOCOL_INVALID', `toolCall ${call.id} 的 arguments 超过 64 KiB`)
  return { id: call.id, name: call.name, arguments: call.arguments }
}

function normalizeFinal(final) {
  if (!isRecord(final)) fail('MODEL_PROTOCOL_INVALID', 'model final 必须是对象')
  const content = final.content
  if (typeof content !== 'string') fail('MODEL_PROTOCOL_INVALID', 'model final.content 必须是字符串')
  if (byteLength(content) > 256 * 1024) fail('MODEL_PROTOCOL_INVALID', 'model final.content 超过 256 KiB')
  let reasoning
  if (final.reasoning !== undefined && final.reasoning !== null) {
    if (typeof final.reasoning !== 'string' || byteLength(final.reasoning) > 64 * 1024) fail('MODEL_PROTOCOL_INVALID', 'model final.reasoning 超过 64 KiB 或不是字符串')
    reasoning = final.reasoning
  }
  let providerState
  if (final.providerState !== undefined && final.providerState !== null) {
    if (!isRecord(final.providerState)) fail('MODEL_PROTOCOL_INVALID', 'model final.providerState 必须是对象')
    let providerBytes = 0
    for (const key of ['signature', 'thinkingBlocksJson']) {
      const value = final.providerState[key]
      if (value !== undefined && typeof value !== 'string') fail('MODEL_PROTOCOL_INVALID', `providerState.${key} 必须是字符串`)
      if (typeof value === 'string') providerBytes += byteLength(value)
    }
    if (providerBytes > 256 * 1024) fail('MODEL_PROTOCOL_INVALID', 'model final.providerState 超过 256 KiB')
    providerState = final.providerState
  }
  let images
  if (final.images !== undefined) {
    const counters = { pathImages: 0, base64Bytes: 0, imageCount: 0 }
    if (!Array.isArray(final.images) || final.images.length > 8) fail('MODEL_PROTOCOL_INVALID', 'model final.images 无效')
    images = final.images.map((image, index) => validateOutputImage(image, counters, index))
  }
  const rawCalls = final.toolCalls ?? []
  if (!Array.isArray(rawCalls) || rawCalls.length > 32) fail('MODEL_PROTOCOL_INVALID', 'model final.toolCalls 最多 32 条')
  let argumentTotal = 0
  let toolCallsTruncated = false
  const seen = new Set()
  const toolCalls = []
  rawCalls.forEach((call, index) => {
    if (isRecord(call) && call.argumentsTruncated === true) {
      if (typeof call.id !== 'string' || call.id.length === 0 || typeof call.name !== 'string' || call.name.length === 0) {
        fail('MODEL_PROTOCOL_INVALID', `第 ${index + 1} 个被截断的模型 toolCall 缺少 id 或 name`)
      }
      toolCallsTruncated = true
      return
    }
    const normalized = normalizeToolCall(call, index)
    if (seen.has(normalized.id)) fail('MODEL_PROTOCOL_INVALID', `模型重复 toolCall ID：${normalized.id}`)
    seen.add(normalized.id)
    argumentTotal += jsonByteLength(normalized.arguments)
    if (argumentTotal > 64 * 1024) fail('MODEL_PROTOCOL_INVALID', '模型 toolCalls arguments 合计超过 64 KiB')
    toolCalls.push(normalized)
  })
  const normalized = { content, toolCalls }
  if (toolCallsTruncated) normalized.toolCallsTruncated = true
  if (reasoning !== undefined) normalized.reasoning = reasoning
  if (providerState !== undefined) normalized.providerState = providerState
  if (images !== undefined) normalized.images = images
  if (final.imageCount !== undefined) normalized.imageCount = final.imageCount
  if (final.imagesTruncated !== undefined) normalized.imagesTruncated = final.imagesTruncated
  if (final.stopReason !== undefined) normalized.stopReason = final.stopReason
  if (final.stopDetail !== undefined) normalized.stopDetail = final.stopDetail
  if (final.usage !== undefined) normalized.usage = final.usage
  if (final.durationMs !== undefined) normalized.durationMs = final.durationMs
  return normalized
}

function validateRequestSize(request) {
  if (jsonByteLength(request, 'REQUEST_TOO_LARGE') > 3 * 1024 * 1024) fail('REQUEST_TOO_LARGE', 'model.start params 超过 3 MiB')
}

function usageValue(usage, key) {
  if (!isRecord(usage)) return null
  const value = usage[key]
  return Number.isFinite(value) && value >= 0 ? value : null
}

function parseToolResult(result) {
  if (!isRecord(result) || !['success', 'error', 'partial'].includes(result.status)) {
    fail('TOOL_RESULT_INVALID', '工具执行结果必须包含 success、error 或 partial status')
  }
  const output = result.status === 'success'
    ? (hasOwn(result, 'data') ? result.data : result.message ?? '')
    : { status: result.status, code: result.code, message: result.message, ...(hasOwn(result, 'data') ? { data: result.data } : {}) }
  let content
  if (typeof output === 'string') content = output
  else {
    try {
      content = JSON.stringify(output)
    } catch (error) {
      content = JSON.stringify({ status: 'error', code: 'TOOL_RESULT_INVALID', message: error instanceof Error ? error.message : String(error) })
    }
    if (content === undefined) content = 'null'
  }
  const toolMessage = { content }
  if (byteLength(toolMessage.content) > 128 * 1024) {
    toolMessage.content = JSON.stringify({ status: 'error', code: 'TOOL_RESULT_TOO_LARGE', message: '工具结果超过单条模型消息 128 KiB 限制' })
  }
  if (Array.isArray(result.images) && result.images.length > 0) {
    const counters = { pathImages: 0, base64Bytes: 0, imageCount: 0 }
    if (result.images.length > 4) fail('TOOL_RESULT_INVALID', '单个工具结果图片超过 4 张')
    toolMessage.images = result.images.map((image, index) => {
      if (isRecord(image) && typeof image.path === 'string') return validateImage({ mimeType: image.mimeType, path: image.path }, counters, index)
      return validateImage(image, counters, index)
    })
  }
  return toolMessage
}

function errorOutput(error) {
  return {
    content: JSON.stringify({
      status: 'error',
      code: error instanceof AgentLoopError ? error.code : (typeof error?.code === 'string' ? error.code : 'TOOL_EXECUTION_FAILED'),
      message: error instanceof Error ? error.message : String(error),
    }),
  }
}

function isAbortError(error) {
  return error instanceof AgentLoopError && error.code === 'LOOP_CANCELLED'
}

function delay(milliseconds, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const timer = setTimeout(done, milliseconds)
    function done() {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }
    function onAbort() {
      clearTimeout(timer)
      done()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function raceAbort(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(new AgentLoopError('LOOP_CANCELLED', 'Agent loop 已取消'))
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new AgentLoopError('LOOP_CANCELLED', 'Agent loop 已取消'))
    signal.addEventListener('abort', onAbort, { once: true })
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

function cloneMessages(messages) {
  return messages.map((message) => ({
    ...message,
    ...(Array.isArray(message.images) ? { images: message.images.map((image) => ({ ...image })) } : {}),
    ...(Array.isArray(message.toolCalls) ? { toolCalls: message.toolCalls.map((call) => ({ ...call, arguments: { ...call.arguments } })) } : {}),
  }))
}

function validateSessionId(sessionId) {
  if (typeof sessionId !== 'string' || !/^plugin:[A-Za-z0-9._-]+(?::[A-Za-z0-9._:-]+)?$/.test(sessionId)) {
    fail('SESSION_FORBIDDEN', 'sessionId 必须位于 plugin:<pluginId> 命名空间')
  }
}

class AgentLoopController {
  constructor(dependencies, options, registry) {
    this.model = dependencies.model
    this.hostTools = dependencies.hostTools
    this.tokenizer = dependencies.tokenizer
    this.onProgress = dependencies.onProgress
    this.registry = registry
    this.options = options
    this.handleId = null
    this.activeStreamId = null
    this.active = false
    this.closed = false
    this.runPromise = null
    this.abortController = null
    this.approval = { state: 'idle', approval: null, choice: null, error: null }
    this.approvalVersion = 0
    this.metrics = { rounds: 0, toolCalls: 0, tokens: 0 }
    this.activeToolPromise = null
  }

  emit(event) {
    try {
      this.onProgress?.({ ...event, metrics: { ...this.metrics }, approval: this.getApprovalState() })
    } catch {
      return
    }
  }

  getApprovalState() {
    return {
      state: this.approval.state,
      approval: this.approval.approval ? { ...this.approval.approval } : null,
      choice: this.approval.choice,
      error: this.approval.error,
    }
  }

  setApproval(state, approval = this.approval.approval, choice = this.approval.choice, error = null) {
    this.approval = { state, approval, choice, error }
    this.emit({ type: 'approval', state, approval: approval ? { ...approval } : null, choice, error })
  }

  async ensureHandle(signal) {
    if (this.handleId) return this.handleId
    const creating = this.model.create({
      providerId: this.options.providerId,
      model: this.options.modelName,
      ...(this.options.handleName !== undefined ? { name: this.options.handleName } : {}),
      ...(this.options.systemPrompt !== undefined ? { systemPrompt: this.options.systemPrompt } : {}),
      ...(Object.keys(this.options.params).length > 0 ? { params: this.options.params } : {}),
    })
    let created
    try {
      created = await raceAbort(creating, signal)
    } catch (error) {
      if (isAbortError(error)) {
        Promise.resolve(creating).then((late) => {
        if (!isRecord(late) || !hasOwn(late, 'handle') || typeof this.model.close !== 'function') return
        const handleId = extractHandleId(late.handle)
        return this.model.close({ handleId })
      }).catch(() => undefined)
      }
      throw error
    }
    if (!isRecord(created) || !hasOwn(created, 'handle')) fail('MODEL_PROTOCOL_INVALID', 'model.create 未返回 {handle}')
    this.handleId = extractHandleId(created.handle)
    return this.handleId
  }

  run(messages, runOptions = {}) {
    if (this.closed) return Promise.reject(new AgentLoopError('LOOP_CLOSED', 'Agent loop 已关闭'))
    if (this.active) return Promise.reject(new AgentLoopError('LOOP_BUSY', 'Agent loop 已有运行中的请求'))
    const controller = new AbortController()
    this.abortController = controller
    this.active = true
    this.metrics = { rounds: 0, toolCalls: 0, tokens: 0 }
    this.approvalVersion += 1
    this.approval = { state: 'idle', approval: null, choice: null, error: null }
    const work = this.runInternal(messages, runOptions, controller.signal)
    this.runPromise = work.finally(() => {
      this.active = false
      this.activeStreamId = null
      this.activeToolPromise = null
      this.abortController = null
      this.emit({ type: 'run-settled' })
    })
    return this.runPromise
  }

  async runInternal(messages, runOptions, signal) {
    let history
    try {
      if (!isRecord(runOptions)) fail('LOOP_CONFIG_INVALID', 'run options 必须是对象')
      if (runOptions.systemPrompt !== undefined && typeof runOptions.systemPrompt !== 'string') fail('LOOP_CONFIG_INVALID', 'run systemPrompt 必须是字符串')
      if (runOptions.params !== undefined && !isRecord(runOptions.params)) fail('LOOP_CONFIG_INVALID', 'run params 必须是对象')
      history = cloneMessages(validateMessages(messages))
      validateMessages(history)
      if (this.options.maxTokens !== null && typeof this.tokenizer?.countInput !== 'function') {
        fail('TOKENIZER_REQUIRED', '设置 maxTokens 时必须注入 tokenizer.countInput')
      }
      if (this.registry.definitions.length > this.options.maxTools) fail('TOOL_LIMIT', `工具定义超过上限 ${this.options.maxTools}`)
      await this.ensureHandle(signal)
      this.emit({ type: 'run-start' })
      for (let round = 1; round <= this.options.maxRounds; round++) {
        if (signal.aborted) return this.result('cancelled', history, null, { code: 'LOOP_CANCELLED', message: 'Agent loop 已取消' })
        history = cloneMessages(validateMessages(history))
        const systemPrompt = runOptions.systemPrompt ?? this.options.systemPrompt
        const inputTokens = this.options.maxTokens === null ? 0 : await this.countInputTokens(history, signal, systemPrompt)
        const remaining = this.options.maxTokens === null ? Number.MAX_SAFE_INTEGER : this.options.maxTokens - this.metrics.tokens
        if (this.options.maxTokens !== null && inputTokens >= remaining) {
          return this.result('limit', history, null, { code: 'TOKEN_LIMIT', message: '输入 token 预算已用尽' })
        }
        const outputBudget = this.options.maxTokens === null ? this.options.maxOutputTokens : Math.min(this.options.maxOutputTokens, remaining - inputTokens)
        if (outputBudget < 1) return this.result('limit', history, null, { code: 'TOKEN_LIMIT', message: '没有剩余输出 token 预算' })
        const params = { ...this.options.params, ...(isRecord(runOptions.params) ? runOptions.params : {}), maxOutputTokens: outputBudget }
        const request = {
          handleId: this.handleId,
          messages: history,
          tools: this.registry.definitions,
          ...(systemPrompt !== undefined ? { systemPrompt } : {}),
          params,
        }
        validateRequestSize(request)
        this.metrics.rounds = round
        this.emit({ type: 'model-start', round, inputTokens, outputBudget })
        let response
        try {
          response = await this.readModel(request, signal)
        } catch (error) {
          if (signal.aborted || isAbortError(error)) return this.result('cancelled', history, null, { code: 'LOOP_CANCELLED', message: 'Agent loop 已取消' })
          const code = typeof error?.code === 'string' ? error.code : 'MODEL_ERROR'
          return this.result('error', history, null, { code, message: error instanceof Error ? error.message : String(error) })
        }
        if (response.status === 'cancelled') return this.result('cancelled', history, null, { code: 'LOOP_CANCELLED', message: '模型流已取消' })
        if (response.status !== 'success') {
          return this.result(response.status === 'cancelled' ? 'cancelled' : 'error', history, null, response.error ?? { code: response.status === 'cancelled' ? 'LOOP_CANCELLED' : 'MODEL_ERROR', message: response.status === 'cancelled' ? '模型流已取消' : '模型请求失败' })
        }
        let final
        try {
          final = normalizeFinal(response.final)
        } catch (error) {
          return this.result('error', history, null, { code: error.code ?? 'MODEL_PROTOCOL_INVALID', message: error.message })
        }
        try {
          await this.accountTokens(inputTokens, final, signal)
        } catch (error) {
          if (final.toolCalls.length > 0) {
            history.push(this.assistantMessage(final))
            for (const call of final.toolCalls) history.push(this.toolMessage(call, errorOutput(error)))
          }
          return this.result('limit', history, final, { code: error.code ?? 'TOKEN_LIMIT', message: error.message })
        }
        if (final.toolCalls.length === 0) {
          history.push(this.assistantMessage(final))
          return this.result('success', history, final)
        }
        const calls = final.toolCalls
        history.push(this.assistantMessage(final))
        this.metrics.toolCalls += calls.length
        if (this.metrics.toolCalls > this.options.maxToolCalls) {
          for (const call of calls) history.push(this.toolMessage(call, errorOutput(new AgentLoopError('CALL_LIMIT', `工具调用超过上限 ${this.options.maxToolCalls}`))))
          return this.result('limit', history, final, { code: 'CALL_LIMIT', message: `工具调用超过上限 ${this.options.maxToolCalls}` })
        }
        if (round >= this.options.maxRounds) {
          for (const call of calls) history.push(this.toolMessage(call, errorOutput(new AgentLoopError('ROUND_LIMIT', `工具轮数超过上限 ${this.options.maxRounds}`))))
          return this.result('limit', history, final, { code: 'ROUND_LIMIT', message: `工具轮数超过上限 ${this.options.maxRounds}` })
        }
        let cancelled = false
        for (let index = 0; index < calls.length; index++) {
          const call = calls[index]
          if (signal.aborted) {
            cancelled = true
            history.push(this.toolMessage(call, errorOutput(new AgentLoopError('LOOP_CANCELLED', 'Agent loop 已取消'))))
            for (const rest of calls.slice(index + 1)) history.push(this.toolMessage(rest, errorOutput(new AgentLoopError('LOOP_CANCELLED', 'Agent loop 已取消'))))
            break
          }
          this.emit({ type: 'tool-start', toolCallId: call.id, name: call.name, round })
          const output = await this.executeTool(call, signal)
          history.push(this.toolMessage(call, output))
          this.emit({ type: 'tool-result', toolCallId: call.id, name: call.name, round, output })
          if (output.cancelled || signal.aborted) {
            cancelled = true
            for (const rest of calls.slice(index + 1)) history.push(this.toolMessage(rest, errorOutput(new AgentLoopError('LOOP_CANCELLED', 'Agent loop 已取消'))))
            break
          }
        }
        if (cancelled) return this.result('cancelled', history, final, { code: 'LOOP_CANCELLED', message: 'Agent loop 已取消' })
      }
      return this.result('limit', history, null, { code: 'ROUND_LIMIT', message: `工具轮数超过上限 ${this.options.maxRounds}` })
    } catch (error) {
      const code = error instanceof AgentLoopError ? error.code : (typeof error?.code === 'string' ? error.code : 'AGENT_LOOP_ERROR')
      const message = error instanceof Error ? error.message : String(error)
      if (isAbortError(error) || signal.aborted) return this.result('cancelled', history ?? [], null, { code: 'LOOP_CANCELLED', message: 'Agent loop 已取消' })
      this.emit({ type: 'run-error', code, message })
      return this.result(code === 'TOKEN_LIMIT' || code === 'CALL_LIMIT' || code === 'ROUND_LIMIT' ? 'limit' : 'error', history ?? [], null, { code, message })
    }
  }

  assistantMessage(final) {
    const message = { role: 'assistant', content: final.content }
    if (final.reasoning !== undefined) message.reasoning = final.reasoning
    if (final.providerState !== undefined) message.providerState = final.providerState
    if (final.toolCalls.length > 0) message.toolCalls = final.toolCalls
    return message
  }

  toolMessage(call, output) {
    const message = { role: 'tool', toolCallId: call.id, name: call.name, content: output.content }
    if (output.images !== undefined) message.images = output.images
    return message
  }

  result(status, messages, final, error) {
    const result = {
      status,
      messages: messages ?? [],
      metrics: { ...this.metrics },
      approval: this.getApprovalState(),
    }
    if (final !== null && final !== undefined) result.final = final
    if (error) result.error = error
    this.emit({ type: 'run-complete', status, error: error ?? null })
    return result
  }

  async countInputTokens(messages, signal, systemPrompt) {
    const value = await raceAbort(this.tokenizer.countInput(messages, {
      providerId: this.options.providerId,
      model: this.options.modelName,
      systemPrompt,
      tools: this.registry.definitions,
    }), signal)
    if (!Number.isFinite(value) || value < 0) fail('TOKEN_COUNT_INVALID', 'tokenizer.countInput 必须返回有限非负数')
    return value
  }

  async accountTokens(inputTokens, final, signal) {
    const reportedInput = usageValue(final.usage, 'input')
    const actualInput = reportedInput ?? (this.options.maxTokens === null ? null : inputTokens)
    let outputTokens = usageValue(final.usage, 'output')
    if (outputTokens === null && typeof this.tokenizer?.countOutput === 'function') {
      outputTokens = await raceAbort(this.tokenizer.countOutput(final, { providerId: this.options.providerId, model: this.options.modelName }), signal)
    }
    if (actualInput !== null && (!Number.isFinite(actualInput) || actualInput < 0)) fail('TOKEN_COUNT_INVALID', 'input token 计数必须是有限非负数')
    if (outputTokens !== null && (!Number.isFinite(outputTokens) || outputTokens < 0)) fail('TOKEN_COUNT_INVALID', 'output token 计数必须是有限非负数')
    if (actualInput === null || outputTokens === null) {
      this.metrics.tokens = null
      if (this.options.maxTokens !== null) fail('TOKEN_USAGE_UNKNOWN', 'token budget 需要有效的 input/output token 计数')
      return
    }
    this.metrics.tokens = this.metrics.tokens === null ? actualInput + outputTokens : this.metrics.tokens + actualInput + outputTokens
    if (!Number.isFinite(this.metrics.tokens) || (this.options.maxTokens !== null && this.metrics.tokens > this.options.maxTokens)) {
      fail('TOKEN_LIMIT', `模型响应使 token 预算超过上限 ${this.options.maxTokens}`, { tokens: this.metrics.tokens })
    }
  }

  async readModel(request, signal) {
    const starting = this.model.start(request)
    const started = await raceAbort(starting, signal).catch((error) => {
      if (isAbortError(error)) {
        Promise.resolve(starting).then((result) => {
          if (isRecord(result) && typeof result.streamId === 'string') return this.cancelStream(result.streamId)
          return undefined
        }).catch(() => undefined)
      }
      throw error
    })
    if (!isRecord(started) || typeof started.streamId !== 'string' || started.streamId.length === 0) {
      fail('MODEL_PROTOCOL_INVALID', 'model.start 未返回 streamId')
    }
    this.activeStreamId = started.streamId
    if (signal.aborted) {
      await this.cancelStream(started.streamId)
      return { status: 'cancelled' }
    }
    let cursor
    try {
      while (true) {
        const page = await raceAbort(this.model.read({ streamId: started.streamId, cursor, maxEvents: 128, waitMs: 1000 }), signal)
        if (!isRecord(page) || !Array.isArray(page.events) || typeof page.done !== 'boolean' || !hasOwn(page, 'cursor')) {
          fail('MODEL_PROTOCOL_INVALID', 'model.read 必须返回 events、cursor、done')
        }
        for (const event of page.events) {
          if (!isRecord(event) || typeof event.type !== 'string') continue
          this.emit({ type: 'model-event', streamId: started.streamId, event })
        }
        if (page.cursor !== undefined) cursor = page.cursor
        if (page.done) {
          if (page.status === 'cancelled') return { status: 'cancelled' }
          if (page.status === 'error') {
            if (!isRecord(page.error) || typeof page.error.code !== 'string' || typeof page.error.message !== 'string') {
              fail('MODEL_PROTOCOL_INVALID', 'model.read error 必须包含 code 与 message')
            }
            return { status: 'error', error: page.error }
          }
          if (page.status !== 'success') fail('MODEL_PROTOCOL_INVALID', `model.read done status 无效：${String(page.status)}`)
          if (!isRecord(page.final) || typeof page.final.content !== 'string') fail('MODEL_PROTOCOL_INVALID', 'model.read success 必须包含有 content 字符串的 final')
          return { status: 'success', final: page.final }
        }
        if (signal.aborted) {
          await this.cancelStream(started.streamId)
          return { status: 'cancelled' }
        }
      }
    } finally {
      if (this.activeStreamId === started.streamId) this.activeStreamId = null
    }
  }

  async cancelStream(streamId) {
    try {
      await this.model.cancel({ streamId })
    } catch {
      return false
    }
    return true
  }

  async executeTool(call, signal) {
    const route = this.registry.routes.get(call.name)
    if (!route) {
      const code = call.name.startsWith('plugin__') ? 'TOOL_NOT_ALLOWED' : 'TOOL_NOT_FOUND'
      return errorOutput(new AgentLoopError(code, `工具未注册：${call.name}`))
    }
    const schemaErrors = route.schema ? validateAgainstSchema(call.arguments, route.schema) : []
    if (schemaErrors.length > 0) return errorOutput(new AgentLoopError('PARAM_INVALID', `工具 ${call.name} 参数不符合 schema：${schemaErrors.slice(0, 8).join('; ')}`))
    if (route.kind === 'plugin') {
      try {
        const output = await raceAbort(Promise.resolve().then(() => route.handler(call.arguments, {
          signal,
          sessionId: this.options.sessionId,
          toolCallId: call.id,
          toolName: call.name,
        })), signal)
        if (isRecord(output) && ['success', 'error', 'partial'].includes(output.status)) return parseToolResult(output)
        return parseToolResult({ status: 'success', data: output })
      } catch (error) {
        if (isAbortError(error)) return { ...errorOutput(error), cancelled: true }
        return errorOutput(error)
      }
    }
    if (!this.hostTools || typeof this.hostTools.execute !== 'function') return errorOutput(new AgentLoopError('TOOL_EXECUTOR_UNAVAILABLE', 'app 工具需要注入 hostTools.execute'))
    let stopPolling = null
    let monitor = null
    try {
      const execution = Promise.resolve().then(() => this.hostTools.execute({
        name: call.name,
        arguments: call.arguments,
        sessionId: this.options.sessionId,
        ...(this.options.context !== undefined ? { context: this.options.context } : {}),
        timeoutMs: this.options.toolTimeoutMs,
      }))
      this.activeToolPromise = execution
      stopPolling = { stopped: false, controller: new AbortController() }
      monitor = this.monitorApproval(stopPolling, signal).catch((error) => {
        this.emit({ type: 'approval-poll-error', message: error instanceof Error ? error.message : String(error) })
      })
      const result = await raceAbort(execution, signal)
      stopPolling.stopped = true
      stopPolling.controller.abort()
      await monitor
      if (isRecord(result) && result.status === 'error') this.updateApprovalForToolError(result)
      const parsed = parseToolResult(result)
      if (!['resolved', 'rejected', 'expired'].includes(this.approval.state)) this.settleApprovalAfterTool(result)
      return parsed
    } catch (error) {
      if (isAbortError(error)) return { ...errorOutput(error), cancelled: true }
      this.updateApprovalForThrownError(error)
      return errorOutput(error)
    } finally {
      if (stopPolling) {
        stopPolling.stopped = true
        stopPolling.controller.abort()
      }
      if (monitor) {
        try {
          await monitor
        } catch {
          this.emit({ type: 'approval-poll-error', message: '审批轮询已停止' })
        }
      }
      this.activeToolPromise = null
      this.emit({ type: 'tool-execution-settled', toolCallId: call.id })
    }
  }

  async monitorApproval(control, signal) {
    if (!this.hostTools || typeof this.hostTools.pending !== 'function') return
    while (!control.stopped && !control.controller.signal.aborted && !signal.aborted) {
      let response
      try {
        response = await raceAbort(this.hostTools.pending({ sessionId: this.options.sessionId }), control.controller.signal)
      } catch (error) {
        if (control.controller.signal.aborted || signal.aborted) return
        throw error
      }
      if (isRecord(response) && isRecord(response.approval)) {
        const approval = response.approval
        if (typeof approval.id === 'string' && (approval.sessionId === undefined || approval.sessionId === this.options.sessionId)) {
          if (!['resolving', 'resolved', 'rejected', 'expired', 'failed', 'cancelled'].includes(this.approval.state)) {
            const changed = this.approval.approval?.id !== approval.id
            this.approval = { state: 'pending', approval, choice: null, error: null }
            if (changed) this.emit({ type: 'approval-pending', approval: { ...approval } })
          }
        }
      }
      if (control.stopped || control.controller.signal.aborted || signal.aborted) return
      await delay(this.options.approvalPollMs, control.controller.signal)
    }
  }

  async resolveApproval(requestId, choice) {
    if (!['once', 'always', 'reject'].includes(choice)) fail('APPROVAL_CHOICE_INVALID', '审批 choice 必须是 once、always 或 reject')
    const approval = this.approval.approval
    if (this.approval.state !== 'pending' || !approval || approval.id !== requestId) {
      fail('APPROVAL_STATE_INVALID', '没有可解析的匹配 pending 审批')
    }
    if (choice === 'always' && (!Array.isArray(approval.rememberablePatterns) || approval.rememberablePatterns.length === 0)) {
      fail('APPROVAL_ALWAYS_UNAVAILABLE', 'rememberablePatterns 为空时不能选择 always')
    }
    if (!this.hostTools || typeof this.hostTools.resolve !== 'function') fail('APPROVAL_RESOLVER_UNAVAILABLE', '未注入 hostTools.resolve')
    const version = ++this.approvalVersion
    this.setApproval('resolving', approval, choice)
    try {
      const response = await this.hostTools.resolve({ requestId, choice })
      if (!isRecord(response) || response.ok !== true) fail('APPROVAL_NOT_FOUND', '审批已失效或宿主未确认 resolution')
      if (this.approvalVersion === version && this.approval.state === 'resolving') {
        this.setApproval(choice === 'reject' ? 'rejected' : 'resolved', approval, choice)
      }
      return { ok: true, state: this.approval.state }
    } catch (error) {
      if (this.approvalVersion === version && this.approval.state === 'resolving') {
        const code = typeof error?.code === 'string' ? error.code : ''
        const state = code === 'APPROVAL_NOT_FOUND' ? 'expired' : 'failed'
        this.setApproval(state, approval, choice, error instanceof Error ? error.message : String(error))
      }
      throw error
    }
  }

  updateApprovalForToolError(result) {
    const code = result.code
    if (code === 'TOOL_APPROVAL_TIMEOUT' || code === 'APPROVAL_NOT_FOUND') {
      this.setApproval('expired', this.approval.approval, this.approval.choice, result.message ?? code)
    } else if ((code === 'TOOL_USER_REJECTED' || code === 'TOOL_DENIED') && !['resolved', 'rejected'].includes(this.approval.state)) {
      this.setApproval('rejected', this.approval.approval, this.approval.choice, result.message ?? code)
    }
  }

  settleApprovalAfterTool(result) {
    if (result?.status === 'success' && this.approval.state === 'pending') {
      this.setApproval('resolved', this.approval.approval, this.approval.choice)
    }
  }

  updateApprovalForThrownError(error) {
    const code = typeof error?.code === 'string' ? error.code : ''
    if (code === 'TOOL_APPROVAL_TIMEOUT' || code === 'APPROVAL_NOT_FOUND') {
      this.setApproval('expired', this.approval.approval, this.approval.choice, error.message)
    } else if ((code === 'TOOL_USER_REJECTED' || code === 'TOOL_DENIED') && !['resolved', 'rejected'].includes(this.approval.state)) {
      this.setApproval('rejected', this.approval.approval, this.approval.choice, error.message)
    } else if (this.approval.state === 'pending' || this.approval.state === 'resolving') {
      this.setApproval('failed', this.approval.approval, this.approval.choice, error instanceof Error ? error.message : String(error))
    }
  }

  async cancel(reason = 'user') {
    if (!this.active) return { ok: false, state: 'idle' }
    const streamId = this.activeStreamId
    const activeToolPromise = this.activeToolPromise
    const initialApprovalState = this.approval.state
    const initialApproval = this.approval.approval
    this.abortController?.abort(reason)
    let streamCancelled = false
    if (streamId) streamCancelled = await this.cancelStream(streamId)
    let pendingApproval = initialApproval
    if (!pendingApproval && activeToolPromise && this.hostTools?.pending) {
      try {
        const response = await this.hostTools.pending({ sessionId: this.options.sessionId })
        if (isRecord(response) && isRecord(response.approval) && typeof response.approval.id === 'string') pendingApproval = response.approval
      } catch {
        pendingApproval = null
      }
    }
    if (initialApprovalState === 'resolving') {
      this.approvalVersion += 1
      this.setApproval('cancelled', pendingApproval, this.approval.choice)
    } else if (pendingApproval && this.hostTools?.resolve && ['pending', 'idle'].includes(initialApprovalState)) {
      try {
        await this.hostTools.resolve({ requestId: pendingApproval.id, choice: 'reject' })
        this.setApproval('cancelled', pendingApproval, 'reject')
      } catch (error) {
        this.setApproval('cancelled', pendingApproval, 'reject', error instanceof Error ? error.message : String(error))
      }
    } else if (initialApprovalState === 'pending') {
      this.approvalVersion += 1
      this.setApproval('cancelled', pendingApproval, this.approval.choice)
    }
    this.emit({ type: 'cancelled', reason, streamCancelled })
    return { ok: true, streamCancelled }
  }

  async close() {
    if (this.closed) return { ok: true }
    this.closed = true
    if (this.active) await this.cancel('close')
    if (this.runPromise) await this.runPromise.catch(() => undefined)
    const handleId = this.handleId
    this.handleId = null
    if (handleId && typeof this.model.close === 'function') await this.model.close({ handleId })
    return { ok: true }
  }
}

function normalizeOptions(options) {
  const maxTokens = options.maxTokens === null ? null : (options.maxTokens ?? DEFAULTS.maxTokens)
  if (maxTokens !== null) checkCounter(maxTokens, 'maxTokens', 10_000_000)
  if (options.params !== undefined && !isRecord(options.params)) fail('LOOP_CONFIG_INVALID', 'params 必须是对象')
  if (options.handleName !== undefined && typeof options.handleName !== 'string') fail('LOOP_CONFIG_INVALID', 'handleName 必须是字符串')
  if (options.systemPrompt !== undefined && typeof options.systemPrompt !== 'string') fail('LOOP_CONFIG_INVALID', 'systemPrompt 必须是字符串')
  const result = {
    providerId: options.providerId,
    modelName: options.modelName ?? options.model,
    ...(options.handleName !== undefined ? { handleName: options.handleName } : {}),
    ...(options.systemPrompt !== undefined ? { systemPrompt: options.systemPrompt } : {}),
    params: isRecord(options.params) ? { ...options.params } : {},
    maxTools: options.maxTools ?? DEFAULTS.maxTools,
    maxRounds: options.maxRounds ?? DEFAULTS.maxRounds,
    maxToolCalls: options.maxToolCalls ?? DEFAULTS.maxToolCalls,
    maxTokens,
    maxOutputTokens: options.maxOutputTokens ?? DEFAULTS.maxOutputTokens,
    approvalPollMs: options.approvalPollMs ?? DEFAULTS.approvalPollMs,
    toolTimeoutMs: options.toolTimeoutMs ?? DEFAULTS.toolTimeoutMs,
    pluginId: options.pluginId,
    sessionId: options.sessionId,
    context: options.context,
  }
  if (typeof result.providerId !== 'string' || result.providerId.length === 0 || typeof result.modelName !== 'string' || result.modelName.length === 0) {
    fail('LOOP_CONFIG_INVALID', '必须提供 providerId 与 modelName')
  }
  checkCounter(result.maxTools, 'maxTools', 14)
  checkCounter(result.maxRounds, 'maxRounds', 100)
  checkCounter(result.maxToolCalls, 'maxToolCalls', 10000)
  checkCounter(result.maxOutputTokens, 'maxOutputTokens', 1_000_000)
  checkCounter(result.approvalPollMs, 'approvalPollMs', 20000)
  checkCounter(result.toolTimeoutMs, 'toolTimeoutMs', 600000)
  if (result.maxRounds < 1 || result.maxToolCalls < 1 || result.maxOutputTokens < 1 || result.approvalPollMs < 1 || result.toolTimeoutMs < 1000) {
    fail('LOOP_CONFIG_INVALID', 'maxRounds、maxToolCalls、maxOutputTokens、approvalPollMs、toolTimeoutMs 超出有效下限')
  }
  if (result.sessionId === undefined && typeof result.pluginId === 'string' && result.pluginId.length > 0) {
    result.sessionId = `plugin:${result.pluginId}`
  }
  if (result.sessionId !== undefined) validateSessionId(result.sessionId)
  return result
}

export function createAgentLoop(dependencies, options = {}) {
  if (!isRecord(dependencies) || !isRecord(dependencies.model)) fail('LOOP_CONFIG_INVALID', '必须注入 model handle API')
  for (const method of ['create', 'start', 'read', 'cancel']) {
    if (typeof dependencies.model[method] !== 'function') fail('LOOP_CONFIG_INVALID', `model.${method} 必须是函数`)
  }
  const normalized = normalizeOptions(options)
  const registry = options.registry ?? createToolRegistry({
    appTools: options.appTools ?? [],
    pluginTools: dependencies.pluginTools ?? options.pluginTools ?? [],
    maxTools: normalized.maxTools,
  })
  if (!registry || !Array.isArray(registry.definitions) || !(registry.routes instanceof Map)) fail('LOOP_CONFIG_INVALID', 'registry 结构无效')
  if (registry.definitions.some((definition) => definition.type === 'app')) {
    if (typeof normalized.sessionId !== 'string') fail('LOOP_CONFIG_INVALID', 'app 工具需要 pluginId 或 plugin:<id> sessionId')
    if (!dependencies.hostTools || typeof dependencies.hostTools.execute !== 'function') {
      fail('LOOP_CONFIG_INVALID', 'app 工具需要注入 hostTools.execute')
    }
    if (typeof dependencies.hostTools.pending !== 'function' || typeof dependencies.hostTools.resolve !== 'function') {
      fail('LOOP_CONFIG_INVALID', 'app 工具需要注入 hostTools.pending 与 hostTools.resolve')
    }
  }
  return new AgentLoopController({ ...dependencies, onProgress: dependencies.onProgress ?? options.onProgress }, normalized, registry)
}

export { DEFAULTS as AGENT_LOOP_DEFAULTS }
