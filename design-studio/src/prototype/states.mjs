import { attempt, fail, ok } from './result.mjs'

export const STATE_RE = /^[A-Za-z0-9_-]{1,32}$/
export const MAX_STATES = 8
const HEAD_MAX = 512 * 1024

function arrayItems(value, maximum) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || !Number.isSafeInteger(value.length) || value.length > maximum) return null
  const ownKeys = Reflect.ownKeys(value)
  if (ownKeys.length !== value.length + 1 || ownKeys.some((key) => typeof key === 'symbol' || (key !== 'length' && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)))) return null
  const items = []
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) return null
    items.push(descriptor.value)
  }
  return items
}

function stringItems(value, maximum) {
  const items = arrayItems(value, maximum)
  return items && items.every((item) => typeof item === 'string') ? items : null
}

function safeRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) return false
  return Reflect.ownKeys(value).every((key) => typeof key === 'string' && Object.getOwnPropertyDescriptor(value, key)?.enumerable && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'))
}

export function parseStates(raw) {
  const out = []
  const source = typeof raw === 'string' ? raw.slice(0, 65536) : ''
  for (const part of source.split(/[,，;；\n]+/)) {
    const match = /^\s*([A-Za-z0-9_-]{1,32})\s*(?:[:：=]\s*(.*?))?\s*$/.exec(part)
    if (!match || out.some((item) => item.name === match[1])) continue
    out.push({ name: match[1], label: String(match[2] || '').trim().slice(0, 24) || match[1] })
    if (out.length >= MAX_STATES) break
  }
  return out.length >= 2 ? out : []
}

export function statesOfHtml(html) {
  if (typeof html !== 'string' || html.length > 1024 * 1024) return []
  const source = html.replace(/<!--[\s\S]*?(?:-->|$)/g, '')
  const tags = /<meta\b[^>]*>/gi
  let match
  while ((match = tags.exec(source))) {
    if (!/\bname\s*=\s*["']?dsh-states["'\s/>]/i.test(match[0])) continue
    const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(match[0])
    return parseStates(content ? content[1] ?? content[2] : '')
  }
  return []
}

export function followsMock(html) {
  if (typeof html !== 'string' || html.length > 1024 * 1024) return false
  const source = html.replace(/<!--[\s\S]*?(?:-->|$)/g, '')
  const tags = /<meta\b[^>]*>/gi
  let match
  while ((match = tags.exec(source))) {
    if (/\bname\s*=\s*["']?dsh-states["'\s/>]/i.test(match[0])) return /\sdata-mock\s*=/i.test(match[0])
  }
  return false
}

export function parseQueryState(input, declaredStates = null) {
  if (typeof input !== 'string') return fail('invalid-input', '查询地址必须是字符串')
  if (input.length > 8192) return fail('invalid-input', '查询地址超过安全上限')
  if (declaredStates !== null && !stringItems(declaredStates, MAX_STATES)) return fail('invalid-input', `declaredStates 必须是最多 ${MAX_STATES} 项的字符串数组或 null`)
  try {
    const query = input.startsWith('?') ? input : input.includes('?') ? new URL(input, 'http://prototype.invalid/').search : input
    const params = new URLSearchParams(query)
    const values = params.getAll('state')
    if (!values.length || values[0] === '') return ok({ status: 'absent', state: null })
    const state = values[0]
    if (!STATE_RE.test(state)) return ok({ status: 'invalid', state: null, received: state })
    if (declaredStates && !stringItems(declaredStates, MAX_STATES).includes(state)) return ok({ status: 'unknown', state, received: state })
    return ok({ status: 'present', state })
  } catch (error) {
    return fail('invalid-url', error instanceof Error ? error.message : '查询地址无效')
  }
}

export function statesOfText(text, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options) || (Object.getPrototypeOf(options) !== Object.prototype && Object.getPrototypeOf(options) !== null)) return fail('invalid-input', 'options 必须是普通对象')
  const keys = Reflect.ownKeys(options)
  if (keys.some((key) => key !== 'maxBytes')) return fail('invalid-input', 'options 包含未知字段')
  const descriptor = Object.getOwnPropertyDescriptor(options, 'maxBytes')
  if (descriptor && !Object.hasOwn(descriptor, 'value')) return fail('invalid-input', 'maxBytes 不能是访问器')
  const maxBytes = descriptor ? descriptor.value : HEAD_MAX
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) return fail('invalid-input', 'maxBytes 必须是非负安全整数')
  if (typeof text !== 'string') return fail('invalid-input', 'HTML 文本必须是字符串')
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const limited = decoder.decode(encoder.encode(text).subarray(0, maxBytes))
  const headEnd = /<\/head\s*>/i.exec(limited)
  return ok(statesOfHtml(headEnd ? limited.slice(0, headEnd.index) : limited))
}

export function withState(url, state) {
  if (typeof url !== 'string') return fail('invalid-input', 'URL 必须是字符串')
  if (url.length > 8192) return fail('invalid-input', 'URL 超过安全上限')
  return attempt(() => {
    const parsed = new URL(url)
    if (typeof state === 'string' && state && STATE_RE.test(state)) parsed.searchParams.set('state', state)
    else parsed.searchParams.delete('state')
    return parsed.href
  }, 'invalid-url')
}

export function expandStates(list, statesOf, options = {}) {
  const screens = arrayItems(list, 10000)
  if (!screens || typeof statesOf !== 'function') return fail('invalid-input', 'list 必须是稠密有界数组且 statesOf 必须是函数')
  if (!options || typeof options !== 'object' || Array.isArray(options) || (Object.getPrototypeOf(options) !== Object.prototype && Object.getPrototypeOf(options) !== null)) return fail('invalid-input', 'options 必须是普通对象')
  const optionKeys = Reflect.ownKeys(options)
  if (optionKeys.some((key) => !['perScreen', 'extra', 'only'].includes(key))) return fail('invalid-input', 'options 包含未知字段')
  const readOption = (key, fallback) => {
    const descriptor = Object.getOwnPropertyDescriptor(options, key)
    if (!descriptor) return fallback
    if (!Object.hasOwn(descriptor, 'value')) throw new TypeError(`${key} 不能是访问器`)
    return descriptor.value
  }
  let perScreen
  let extra
  let only
  try {
    perScreen = readOption('perScreen', 6)
    extra = readOption('extra', 12)
    only = readOption('only', null)
  } catch (error) {
    return fail('invalid-input', error.message)
  }
  if (!Number.isSafeInteger(perScreen) || perScreen < 1 || !Number.isSafeInteger(extra) || extra < 0) return fail('invalid-input', '状态展开上限无效')
  if (only !== null && typeof only !== 'function') return fail('invalid-input', 'only 必须是函数或 null')
  const out = []
  let added = 0
  let skipped = 0
  for (const screen of screens) {
    let states
    let wanted
    try {
      if (!safeRecord(screen) || typeof screen.key !== 'string' || typeof screen.url !== 'string') return fail('invalid-input', '每个屏幕必须是普通对象并包含字符串 key 和 url')
      const stateRows = statesOf(screen)
      states = stateRows == null ? [] : arrayItems(stateRows, MAX_STATES)
      if (!states || states.some((item) => !safeRecord(item) || typeof item.name !== 'string' || !STATE_RE.test(item.name) || typeof item.label !== 'string' || item.label.length > 24) || new Set(states.map((item) => item.name)).size !== states.length) return fail('invalid-input', 'statesOf 必须返回有效且不重复的状态数组')
      wanted = only ? only(screen) : null
      if (wanted !== null && !(wanted instanceof Set)) return fail('invalid-input', 'only 必须返回 Set 或 null')
    } catch (error) {
      return fail('invalid-input', error instanceof Error ? error.message : String(error))
    }
    if (states.length < 2) { out.push(screen); continue }
    const named = wanted ? states.filter((item) => wanted.has(item.name)) : []
    const row = (item, first) => {
      const url = withState(screen.url, item.name)
      if (!url.ok) throw url.error
      return first
        ? { ...screen, url: url.value, base: screen.key, state: item.name, stateLabel: item.label }
        : { ...screen, key: `${screen.key}?state=${item.name}`, url: url.value, base: screen.key, state: item.name, stateLabel: item.label }
    }
    try {
      if (named.length) {
        for (const item of named) out.push(row(item, item === states[0]))
        continue
      }
      out.push(row(states[0], true))
      const rest = states.slice(1, perScreen)
      skipped += states.length - 1 - rest.length
      for (const item of rest) {
        if (added >= extra) { skipped++; continue }
        out.push(row(item, false))
        added++
      }
    } catch (error) {
      return fail(error.code || 'invalid-url', error.message)
    }
  }
  return ok({ list: out, skipped })
}

export function splitStateNames(names, pick) {
  if (!Array.isArray(names)) return ok({ names, only: null })
  const requested = arrayItems(names, 1000)
  if (!requested) return fail('invalid-input', 'names 必须是稠密有界数组')
  if (typeof pick !== 'function') return fail('invalid-input', 'pick 必须是函数')
  const bases = []
  const wanted = new Map()
  try {
    for (const name of requested.slice(0, 40)) {
      if (typeof name !== 'string' || name.length > 4096) return fail('invalid-input', '屏幕名称必须是有界字符串')
      let match = /^(.+?)\?state=([A-Za-z0-9_-]{1,32})$/.exec(name.trim())
      if (match) {
        const whole = pick(name)
        const base = whole ? pick(match[1]) : null
        if (whole && (!base || base.key !== whole.key)) match = null
      }
      bases.push(match ? match[1] : name)
      const hit = pick(match ? match[1] : name)
      if (!hit) continue
      if (!match) wanted.set(hit.key, null)
      else if (wanted.get(hit.key) !== null) wanted.set(hit.key, (wanted.get(hit.key) || new Set()).add(match[2]))
    }
  } catch (error) {
    return fail('invalid-input', error instanceof Error ? error.message : String(error))
  }
  return ok({ names: bases, only: wanted.size ? (screen) => wanted.get(screen.key) || null : null })
}

export function stateName(base, state, label) {
  if (!state) return String(base)
  return `${base}（状态 ${state}${label && label !== state ? `「${label}」` : ''}）`
}
