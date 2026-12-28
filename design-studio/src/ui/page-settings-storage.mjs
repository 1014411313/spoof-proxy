const MAX_SCOPE_LENGTH = 4096
const MAX_SETTINGS_DEPTH = 16
const MAX_SETTINGS_NODES = 10000
const MAX_SETTINGS_STRING_LENGTH = 512 * 1024
const MAX_SETTINGS_STRING_TOTAL = 512 * 1024
const MAX_STORAGE_BYTES = 512 * 1024
const STORAGE_DIRECTORY = 'data://design-studio/page-settings'
const ENVELOPE_KIND = 'aicode-design-studio.page-settings'
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u
const ENVELOPE_KEYS = new Set(['kind', 'version', 'scope', 'settings'])
const SCOPE_KEYS = new Set(['workspace', 'contextKey'])

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function storageScope(context) {
  const workspace = context?.workspace
  const contextKey = context?.contextKey
  if (typeof workspace !== 'string' || !workspace.startsWith('/') || workspace.length > MAX_SCOPE_LENGTH
    || typeof contextKey !== 'string' || !contextKey.trim() || contextKey.length > MAX_SCOPE_LENGTH) return null
  if (CONTROL_CHARACTERS.test(workspace) || CONTROL_CHARACTERS.test(contextKey)) return null
  return { workspace, contextKey }
}

function hasStorageCapabilities(context, cryptoImpl) {
  const fs = context?.aicode?.fs
  return !!storageScope(context)
    && typeof context?.aicode?.context === 'function'
    && typeof fs?.stat === 'function'
    && typeof fs?.read === 'function'
    && typeof fs?.mkdir === 'function'
    && typeof fs?.write === 'function'
    && typeof cryptoImpl?.subtle?.digest === 'function'
}

function cloneJsonValue(value) {
  let nodes = 0
  let stringTotal = 0
  const ancestors = new Set()

  function clone(current, depth) {
    nodes += 1
    if (nodes > MAX_SETTINGS_NODES || depth > MAX_SETTINGS_DEPTH) {
      throw new TypeError('页面设置超出支持的 JSON 结构上限。')
    }
    if (current === null || typeof current === 'boolean') return current
    if (typeof current === 'string') {
      if (current.length > MAX_SETTINGS_STRING_LENGTH) throw new TypeError('页面设置字符串超出支持的长度。')
      stringTotal += current.length
      if (stringTotal > MAX_SETTINGS_STRING_TOTAL) throw new TypeError('页面设置字符串总量超出支持的上限。')
      return current
    }
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) throw new TypeError('页面设置中的数字必须是有限值。')
      return current
    }
    if (typeof current !== 'object') throw new TypeError('页面设置只能包含 JSON 值。')
    if (ancestors.has(current)) throw new TypeError('页面设置不能包含循环引用。')

    ancestors.add(current)
    let result
    if (Array.isArray(current)) {
      if (Object.getPrototypeOf(current) !== Array.prototype || current.length > MAX_SETTINGS_NODES) {
        throw new TypeError('页面设置数组必须是有界普通数组。')
      }
      const ownKeys = Reflect.ownKeys(current)
      if (ownKeys.some((key) => key !== 'length' && (typeof key !== 'string'
        || !/^(0|[1-9]\d*)$/u.test(key) || Number(key) >= current.length))) {
        throw new TypeError('页面设置数组不能包含额外属性。')
      }
      result = []
      for (let index = 0; index < current.length; index += 1) {
        if (!Object.hasOwn(current, index)) throw new TypeError('页面设置不能包含稀疏数组。')
        const descriptor = Object.getOwnPropertyDescriptor(current, String(index))
        if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
          throw new TypeError('页面设置数组必须只包含数据属性。')
        }
        result.push(clone(descriptor.value, depth + 1))
      }
    } else {
      if (!isPlainObject(current)) throw new TypeError('页面设置对象必须是普通 JSON 对象。')
      const keys = Reflect.ownKeys(current)
      if (keys.length > MAX_SETTINGS_NODES) throw new TypeError('页面设置对象超出支持的字段数。')
      result = {}
      for (const key of keys) {
        if (typeof key !== 'string' || key.length > 256) throw new TypeError('页面设置对象键必须是有界字符串。')
        stringTotal += key.length
        if (stringTotal > MAX_SETTINGS_STRING_TOTAL) throw new TypeError('页面设置字符串总量超出支持的上限。')
        const descriptor = Object.getOwnPropertyDescriptor(current, key)
        if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
          throw new TypeError('页面设置对象必须只包含可枚举数据属性。')
        }
        Object.defineProperty(result, key, {
          value: clone(descriptor.value, depth + 1),
          enumerable: true,
          configurable: true,
          writable: true,
        })
      }
    }
    ancestors.delete(current)
    return result
  }

  return clone(value, 0)
}

function assertPlainObject(value, name) {
  if (!isPlainObject(value)) throw new TypeError(`${name}必须是普通对象。`)
}

function assertExactKeys(value, keys, name) {
  assertPlainObject(value, name)
  const ownKeys = Reflect.ownKeys(value)
  if (ownKeys.length !== keys.size || ownKeys.some((key) => typeof key !== 'string' || !keys.has(key))) {
    throw new TypeError(`${name}字段无效。`)
  }
  for (const key of ownKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(`${name}必须只包含数据属性。`)
    }
  }
}

function sameScope(left, right) {
  return !!left && !!right && left.workspace === right.workspace && left.contextKey === right.contextKey
}

function assertAvailable(context, cryptoImpl) {
  if (!storageScope(context)) {
    throw new Error('页面设置私有存储不可用：需要有效的绝对 workspace 路径和 contextKey。')
  }
  if (!hasStorageCapabilities(context, cryptoImpl)) {
    throw new Error('页面设置私有存储不可用：宿主需提供 context、fs.stat/read/mkdir/write 和 WebCrypto SHA-256。')
  }
}

function assertActive(isActive) {
  if (!isActive()) throw new Error('页面设置存储已卸载，操作已停止。')
}

function isNotFound(error) {
  return error?.code === 'NOT_FOUND' || error?.code === 'ENOENT' || error?.name === 'NotFoundError'
}

function textBytes(value) {
  return new TextEncoder().encode(value).byteLength
}

function toHex(bytes) {
  let result = ''
  for (const byte of bytes) {
    const hex = byte.toString(16)
    result += hex.length === 1 ? `0${hex}` : hex
  }
  return result
}

function getReadText(value) {
  if (typeof value === 'string') return value
  if (isPlainObject(value) && typeof value.content === 'string') return value.content
  throw new TypeError('宿主未返回页面设置文本内容。')
}

export function canStorePageSettings(context, cryptoImpl = globalThis.crypto) {
  try {
    return hasStorageCapabilities(context, cryptoImpl)
  } catch {
    return false
  }
}

export function createPageSettingsStorage(context, { isActive = () => true, cryptoImpl = globalThis.crypto } = {}) {
  assertAvailable(context, cryptoImpl)
  if (typeof isActive !== 'function') throw new TypeError('页面设置存储 isActive 必须是函数。')

  const scope = storageScope(context)
  const bridge = context.aicode
  const fs = bridge.fs

  async function checkpoint() {
    assertActive(isActive)
    let current
    try {
      current = storageScope(await bridge.context.call(bridge))
    } catch (error) {
      assertActive(isActive)
      throw new Error('无法核验当前 workspace 上下文，页面设置存储操作已停止。', { cause: error })
    }
    assertActive(isActive)
    if (!sameScope(scope, current)) throw new Error('当前 workspace 上下文已变化，页面设置存储操作已停止。')
  }

  async function perform(operation) {
    await checkpoint()
    let value
    let operationFailed = false
    let operationError
    try {
      value = await operation()
    } catch (error) {
      operationFailed = true
      operationError = error
    }
    await checkpoint()
    if (operationFailed) throw operationError
    return value
  }

  async function storagePath() {
    await checkpoint()
    const input = new TextEncoder().encode(JSON.stringify([scope.workspace, scope.contextKey]))
    const digest = await perform(() => cryptoImpl.subtle.digest('SHA-256', input))
    const bytes = new Uint8Array(digest)
    if (bytes.byteLength !== 32) throw new Error('WebCrypto 未返回有效的 SHA-256 摘要。')
    return `${STORAGE_DIRECTORY}/${toHex(bytes)}.json`
  }

  async function save(settings) {
    assertPlainObject(settings, '页面设置')
    const savedSettings = cloneJsonValue(settings)
    const envelope = {
      kind: ENVELOPE_KIND,
      version: 1,
      scope,
      settings: savedSettings,
    }
    const content = JSON.stringify(envelope)
    if (textBytes(content) > MAX_STORAGE_BYTES) {
      throw new RangeError('页面设置序列化内容超过 512 KiB 宿主读取上限。')
    }

    const path = await storagePath()
    await perform(() => fs.mkdir.call(fs, STORAGE_DIRECTORY, { contextKey: scope.contextKey }))
    await checkpoint()

    let writeFailed = false
    let writeError
    try {
      await fs.write.call(fs, path, content, { contextKey: scope.contextKey })
    } catch (error) {
      writeFailed = true
      writeError = error
    }
    try {
      await checkpoint()
    } catch (error) {
      throw new Error('保存请求已执行，但页面已卸载或 workspace 上下文无法核对；请在原上下文核对保存结果。', { cause: error })
    }
    if (writeFailed) throw writeError
    return { settings: savedSettings, path }
  }

  async function load() {
    const path = await storagePath()
    let stat
    try {
      stat = await perform(() => fs.stat.call(fs, path, { contextKey: scope.contextKey }))
    } catch (error) {
      if (isNotFound(error)) return null
      throw error
    }
    if (!isPlainObject(stat) || typeof stat.exists !== 'boolean') {
      throw new Error('宿主未返回有效的页面设置文件状态。')
    }
    if (!stat.exists) return null
    if (typeof stat.size === 'number' && stat.size > MAX_STORAGE_BYTES) {
      throw new RangeError('页面设置文件超过 512 KiB 宿主读取上限。')
    }

    let result
    try {
      result = await perform(() => fs.read.call(fs, path, {
        contextKey: scope.contextKey,
        encoding: 'utf8',
        maxBytes: MAX_STORAGE_BYTES,
      }))
    } catch (error) {
      if (isNotFound(error)) return null
      throw error
    }
    const content = getReadText(result)
    if (textBytes(content) > MAX_STORAGE_BYTES) throw new RangeError('页面设置文件超过 512 KiB 宿主读取上限。')

    let envelope
    try {
      envelope = JSON.parse(content)
    } catch (error) {
      throw new TypeError('页面设置文件不是有效 JSON。', { cause: error })
    }
    assertExactKeys(envelope, ENVELOPE_KEYS, '页面设置 envelope')
    if (envelope.kind !== ENVELOPE_KIND || envelope.version !== 1) {
      throw new TypeError('页面设置文件类型或版本不受支持。')
    }
    assertExactKeys(envelope.scope, SCOPE_KEYS, '页面设置 scope')
    if (!sameScope(scope, envelope.scope)) throw new Error('页面设置文件 scope 不匹配，已拒绝读取。')
    assertPlainObject(envelope.settings, '页面设置')
    return cloneJsonValue(envelope.settings)
  }

  return Object.freeze({ save, load })
}
