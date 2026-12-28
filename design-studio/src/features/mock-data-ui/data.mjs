export const MAX_BYTES = 512 * 1024
export const MAX_DEPTH = 8
export const MAX_FIELDS = 200
export const MAX_TEXT_LENGTH = 2000
export const MAX_KEY_LENGTH = 120
export const MAX_ARRAY_ITEMS = 100
export const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function cloneData(value, state = { fields: 0 }, depth = 0) {
  if (depth > MAX_DEPTH) throw new RangeError(`数据层级不能超过 ${MAX_DEPTH} 层。`)
  state.fields += 1
  if (state.fields > MAX_FIELDS) throw new RangeError(`字段数量不能超过 ${MAX_FIELDS} 个。`)
  if (typeof value === 'string') {
    if (value.length > MAX_TEXT_LENGTH) throw new RangeError(`文本长度不能超过 ${MAX_TEXT_LENGTH} 个字符。`)
    return value
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('数据中不能包含非有限数字。')
    return value
  }
  if (value === null || typeof value === 'boolean') return value
  const array = Array.isArray(value)
  if ((!array && !isRecord(value)) || (array ? Object.getPrototypeOf(value) !== Array.prototype
    : ![Object.prototype, null].includes(Object.getPrototypeOf(value)))) throw new TypeError('仅支持 JSON 数据类型。')
  if (array && value.length > MAX_ARRAY_ITEMS) throw new RangeError(`列表最多包含 ${MAX_ARRAY_ITEMS} 项。`)
  const keys = Reflect.ownKeys(value)
  if (keys.length > MAX_FIELDS) throw new RangeError(`单个对象最多包含 ${MAX_FIELDS} 个字段。`)
  if (array && keys.length !== value.length + 1) throw new TypeError('列表不能包含空位或额外属性。')
  const result = array ? [] : {}
  for (const key of keys) {
    if (array && key === 'length') continue
    if (typeof key !== 'string' || FORBIDDEN_KEYS.has(key)) throw new TypeError('数据包含不允许的字段名。')
    if (key.length > MAX_KEY_LENGTH) throw new RangeError(`字段名称不能超过 ${MAX_KEY_LENGTH} 个字符。`)
    if (array && key !== String(result.length)) throw new TypeError('列表不能包含空位或额外属性。')
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError('仅支持 JSON 数据属性。')
    Object.defineProperty(result, key, {
      value: cloneData(descriptor.value, state, depth + 1),
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
  return result
}

export function textSize(text) {
  if (typeof text !== 'string' || text.length > MAX_BYTES) throw new RangeError('需要不超过 512 KiB 的 JSON 文本。')
  const size = new TextEncoder().encode(text).length
  if (size > MAX_BYTES) throw new RangeError('JSON 超过 512 KiB，无法加载或保存。')
  return size
}

export function mockObject(value) {
  if (!isRecord(value)) throw new TypeError('模拟数据必须是 JSON 对象，不能是数组或单个值。')
  return cloneData(value)
}

export function parseMockObject(text) {
  textSize(text)
  let parsed
  try { parsed = JSON.parse(text.replace(/^\uFEFF/u, '')) } catch {
    throw new TypeError('模拟数据不是合法的 JSON，请检查引号、括号和逗号。')
  }
  return mockObject(parsed)
}
