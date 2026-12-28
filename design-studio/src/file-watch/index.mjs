export const DEFAULT_FILE_WATCH_DEBOUNCE_MS = 120
export const MAX_FILE_WATCH_SUBSCRIPTIONS = 16

const defaultClock = Object.freeze({
  setTimeout(callback, delay) {
    return globalThis.setTimeout(callback, delay)
  },
  clearTimeout(handle) {
    return globalThis.clearTimeout(handle)
  },
})

export class FileWatchError extends Error {
  constructor(code, message, cause) {
    super(message)
    this.name = 'FileWatchError'
    this.code = code
    if (cause !== undefined) this.cause = cause
  }
}

function fail(code, message, cause) {
  throw new FileWatchError(code, message, cause)
}

function isAbsolutePath(value) {
  return value.startsWith('/') || /^[a-zA-Z]:\//.test(value)
}

function normalizePath(value, field) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    fail('invalid-path', `${field} 必须是非空且不含 NUL 的路径`)
  }
  const input = value.trim().replaceAll('\\', '/')
  if (!isAbsolutePath(input)) fail('invalid-path', `${field} 必须是绝对路径`)
  const drive = /^[a-zA-Z]:/.exec(input)?.[0] || ''
  const absolute = input.startsWith('/')
  const segments = input.slice(drive.length).split('/').filter(Boolean)
  const normalized = []
  for (const segment of segments) {
    if (segment === '.') continue
    if (segment === '..') {
      if (normalized.length === 0) fail('invalid-path', `${field} 不能越过文件系统根目录`)
      normalized.pop()
    } else {
      normalized.push(segment)
    }
  }
  const prefix = drive ? `${drive.toUpperCase()}/` : absolute ? '/' : ''
  const result = `${prefix}${normalized.join('/')}`
  return result.length > 1 && result.endsWith('/') ? result.slice(0, -1) : result
}

function pathKey(value) {
  return /^[A-Z]:\//.test(value) ? value.toLowerCase() : value
}

function isWithin(root, value) {
  const rootKey = pathKey(root)
  const valueKey = pathKey(value)
  return valueKey === rootKey || valueKey.startsWith(rootKey.endsWith('/') ? rootKey : `${rootKey}/`)
}

function resolveDirectory(value, workspaceRoot) {
  const input = typeof value === 'string' ? value.trim().replaceAll('\\', '/') : ''
  if (!input || input.includes('\0')) fail('invalid-directory', '订阅目录必须是非空且不含 NUL 的路径')
  if (isAbsolutePath(input)) return normalizePath(input, 'directory')
  const relative = input.split('/').filter(Boolean)
  const resolved = [...workspaceRoot.split('/').filter(Boolean)]
  const drive = /^[A-Z]:$/.test(resolved[0] || '') ? resolved.shift() : ''
  for (const segment of relative) {
    if (segment === '.') continue
    if (segment === '..') {
      if (resolved.length === 0) fail('directory-outside-workspace', '订阅目录不能越过工作区根目录')
      resolved.pop()
    } else {
      resolved.push(segment)
    }
  }
  const result = drive
    ? `${drive}/${resolved.join('/')}`
    : `/${resolved.join('/')}`
  return normalizePath(result, 'directory')
}

function normalizeContext(context, maxSubscriptions) {
  if (!context || typeof context !== 'object' || Array.isArray(context)) {
    fail('invalid-context', '文件监听上下文必须是对象')
  }
  if (typeof context.contextKey !== 'string' || !context.contextKey.trim()) {
    fail('invalid-context', 'contextKey 必须是非空字符串')
  }
  const workspaceRoot = normalizePath(context.workspaceRoot, 'workspaceRoot')
  if (!Array.isArray(context.directories)) fail('invalid-directories', 'directories 必须是目录数组')
  const unique = new Map()
  for (const value of context.directories) {
    const directory = resolveDirectory(value, workspaceRoot)
    if (!isWithin(workspaceRoot, directory)) {
      fail('directory-outside-workspace', '订阅目录必须位于当前工作区内')
    }
    if (pathKey(directory) === pathKey(workspaceRoot)) {
      fail('workspace-root-watch-forbidden', '禁止订阅工作区根目录；请只传入明确的子目录')
    }
    unique.set(pathKey(directory), directory)
  }
  if (unique.size > maxSubscriptions) {
    fail('max-subscriptions', `订阅目录去重后超过上限 ${maxSubscriptions}`)
  }
  return Object.freeze({
    workspaceRoot,
    contextKey: context.contextKey.trim(),
    directories: Object.freeze([...unique.values()].sort()),
  })
}

function sameContext(left, right) {
  return left?.contextKey === right.contextKey
    && pathKey(left.workspaceRoot) === pathKey(right.workspaceRoot)
    && left.directories.length === right.directories.length
    && left.directories.every((directory, index) => pathKey(directory) === pathKey(right.directories[index]))
}

function cleanupFor(handle) {
  if (typeof handle === 'function') return handle
  if (handle && typeof handle.close === 'function') return () => handle.close()
  if (handle && typeof handle.unsubscribe === 'function') return () => handle.unsubscribe()
  if (handle && typeof handle.dispose === 'function') return () => handle.dispose()
  fail('invalid-watch-handle', 'fs.watch 必须返回清理函数或可关闭的订阅句柄')
}

function changedPathsFrom(event, secondArgument) {
  if (secondArgument !== undefined && secondArgument !== null) return [secondArgument]
  if (typeof event === 'string') return [event]
  if (!event || typeof event !== 'object' || Array.isArray(event)) return []
  if (Array.isArray(event.changes)) return event.changes.map(change => change?.path)
  const singlePath = event.path ?? event.filePath ?? event.filename
  return singlePath === undefined || singlePath === null ? [] : [singlePath]
}

function resolveChangedPath(directory, value) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    fail('invalid-event-path', '监听事件没有有效的变化文件路径')
  }
  const input = value.trim().replaceAll('\\', '/')
  const absolute = isAbsolutePath(input)
    ? normalizePath(input, 'changedPath')
    : normalizePath(`${directory}/${input}`, 'changedPath')
  if (!isWithin(directory, absolute) || pathKey(directory) === pathKey(absolute)) {
    fail('invalid-event-path', '变化文件路径不在对应的订阅目录内')
  }
  return absolute
}

function errorSummary(error) {
  return Object.freeze({ code: error.code, message: error.message })
}

export class FileWatchController {
  #fs
  #clock
  #document
  #onChange
  #onError
  #debounceMs
  #maxSubscriptions
  #context
  #active = false
  #closed = false
  #visible
  #epoch = 0
  #subscriptions = new Map()
  #pendingPaths = new Set()
  #pendingRefresh = false
  #pendingTruncated = false
  #timer = null
  #lastError = null
  #visibilityHandler

  constructor({
    fs,
    workspaceRoot,
    contextKey,
    directories,
    onChange,
    onError = () => {},
    document = globalThis.document,
    clock = defaultClock,
    debounceMs = DEFAULT_FILE_WATCH_DEBOUNCE_MS,
    maxSubscriptions = MAX_FILE_WATCH_SUBSCRIPTIONS,
  } = {}) {
    if (!fs || typeof fs.watch !== 'function') fail('watch-unavailable', '注入的文件系统必须提供 fs.watch()')
    if (typeof onChange !== 'function') fail('invalid-on-change', 'onChange 必须是函数')
    if (typeof onError !== 'function') fail('invalid-on-error', 'onError 必须是函数')
    if (!clock || typeof clock.setTimeout !== 'function' || typeof clock.clearTimeout !== 'function') {
      fail('invalid-clock', 'clock 必须提供 setTimeout() 和 clearTimeout()')
    }
    if (!Number.isFinite(debounceMs) || debounceMs < 0) fail('invalid-debounce', 'debounceMs 必须是有限非负数')
    if (!Number.isSafeInteger(maxSubscriptions) || maxSubscriptions < 1 || maxSubscriptions > MAX_FILE_WATCH_SUBSCRIPTIONS) {
      fail('invalid-max-subscriptions', `maxSubscriptions 必须是 1 到 ${MAX_FILE_WATCH_SUBSCRIPTIONS} 之间的安全整数`)
    }
    this.#fs = fs
    this.#clock = clock
    this.#document = document && typeof document.addEventListener === 'function' ? document : null
    this.#onChange = onChange
    this.#onError = onError
    this.#debounceMs = Math.floor(debounceMs)
    this.#maxSubscriptions = maxSubscriptions
    this.#visible = !this.#document || !this.#document.hidden
    this.#context = normalizeContext({ workspaceRoot, contextKey, directories }, maxSubscriptions)
    this.#visibilityHandler = () => this.setPageVisible(!this.#document.hidden)
  }

  getSnapshot() {
    return Object.freeze({
      active: this.#active,
      closed: this.#closed,
      visible: this.#visible,
      contextKey: this.#context.contextKey,
      workspaceRoot: this.#context.workspaceRoot,
      directories: this.#context.directories,
      subscriptions: this.#subscriptions.size,
      maxSubscriptions: this.#maxSubscriptions,
      pendingPaths: this.#pendingPaths.size,
      pendingRefresh: this.#pendingRefresh,
      pendingTruncated: this.#pendingTruncated,
      lastError: this.#lastError ? errorSummary(this.#lastError) : null,
    })
  }

  async start() {
    if (this.#closed || this.#active) return false
    this.#active = true
    this.#document?.addEventListener('visibilitychange', this.#visibilityHandler)
    if (this.#visible) await this.#attach(this.#epoch)
    return true
  }

  async setContext(context) {
    if (this.#closed) return false
    const nextContext = normalizeContext(context, this.#maxSubscriptions)
    if (sameContext(this.#context, nextContext)) return false
    this.#epoch += 1
    this.#cancelTimer()
    this.#pendingPaths.clear()
    this.#pendingRefresh = false
    this.#pendingTruncated = false
    this.#closeSubscriptions()
    this.#context = nextContext
    this.#lastError = null
    if (this.#active && this.#visible) await this.#attach(this.#epoch)
    return true
  }

  async retry() {
    if (this.#closed || !this.#active || !this.#visible) return false
    this.#epoch += 1
    this.#cancelTimer()
    this.#closeSubscriptions()
    await this.#attach(this.#epoch)
    return true
  }

  async setPageVisible(visible) {
    if (this.#closed || typeof visible !== 'boolean' || visible === this.#visible) return false
    this.#visible = visible
    this.#epoch += 1
    if (!visible) {
      this.#cancelTimer()
      this.#closeSubscriptions()
      return true
    }
    if (this.#active) await this.#attach(this.#epoch)
    if (this.#pendingPaths.size > 0) this.#scheduleFlush(this.#epoch)
    return true
  }

  dispose() {
    if (this.#closed) return false
    this.#closed = true
    this.#active = false
    this.#epoch += 1
    this.#cancelTimer()
    this.#pendingPaths.clear()
    this.#pendingRefresh = false
    this.#pendingTruncated = false
    this.#document?.removeEventListener('visibilitychange', this.#visibilityHandler)
    this.#closeSubscriptions()
    return true
  }

  async #attach(epoch) {
    if (this.#closed || !this.#active || !this.#visible || epoch !== this.#epoch) return false
    const opened = []
    const attempt = { ready: false, paths: new Set(), refresh: false, truncated: false }
    try {
      for (const directory of this.#context.directories) {
        if (epoch !== this.#epoch || this.#closed || !this.#visible) break
        const listener = (event, filename) => {
          if (epoch !== this.#epoch || this.#closed || !this.#active || !this.#visible) return
          try {
            if (event && typeof event === 'object' && event.contextKey !== undefined && event.contextKey !== this.#context.contextKey) return
            if (event && typeof event === 'object' && event.error) {
              this.#report(new FileWatchError('watch-event-error', '文件订阅返回错误；保留当前预览状态', event.error))
              return
            }
            const changedPaths = changedPathsFrom(event, filename)
            const resolvedPaths = changedPaths
              .filter(value => value !== undefined && value !== null)
              .map(value => resolveChangedPath(directory, value))
            const truncated = Boolean(event && typeof event === 'object' && event.truncated === true)
            if (attempt.ready) {
              for (const changedPath of resolvedPaths) this.#pendingPaths.add(changedPath)
              this.#pendingRefresh = true
              this.#pendingTruncated ||= truncated
              this.#scheduleFlush(epoch)
            } else {
              for (const changedPath of resolvedPaths) attempt.paths.add(changedPath)
              attempt.refresh = true
              attempt.truncated ||= truncated
            }
          } catch (error) {
            this.#report(error instanceof FileWatchError ? error : new FileWatchError('invalid-event-path', '无法解析监听事件路径', error))
          }
        }
        const handle = await this.#fs.watch(directory, {
          contextKey: this.#context.contextKey,
          recursive: false,
        }, listener)
        const cleanup = cleanupFor(handle)
        if (epoch !== this.#epoch || this.#closed || !this.#active || !this.#visible) {
          this.#runCleanup(cleanup)
          break
        }
        opened.push([directory, cleanup])
      }
      if (epoch !== this.#epoch || this.#closed || !this.#active || !this.#visible) {
        for (const [, cleanup] of opened) this.#runCleanup(cleanup)
        return false
      }
      this.#subscriptions = new Map(opened)
      attempt.ready = true
      for (const changedPath of attempt.paths) this.#pendingPaths.add(changedPath)
      attempt.paths.clear()
      this.#pendingRefresh ||= attempt.refresh
      this.#pendingTruncated ||= attempt.truncated
      this.#lastError = null
      if (this.#pendingRefresh) this.#scheduleFlush(epoch)
      return true
    } catch (cause) {
      for (const [, cleanup] of opened) this.#runCleanup(cleanup)
      if (epoch === this.#epoch && !this.#closed) {
        this.#subscriptions.clear()
        this.#report(new FileWatchError('watch-failed', '无法建立全部文件监听；本次不会触发预览更新', cause))
      }
      return false
    }
  }

  #scheduleFlush(epoch) {
    if (!this.#visible || this.#closed || !this.#pendingRefresh) return
    this.#cancelTimer()
    this.#timer = this.#clock.setTimeout(() => {
      this.#timer = null
      if (epoch !== this.#epoch || this.#closed || !this.#active || !this.#visible) return
      const paths = Object.freeze([...this.#pendingPaths].sort())
      const truncated = this.#pendingTruncated
      this.#pendingPaths.clear()
      this.#pendingRefresh = false
      this.#pendingTruncated = false
      const event = Object.freeze({ contextKey: this.#context.contextKey, paths, truncated })
      try {
        const result = this.#onChange(event)
        if (result && typeof result.then === 'function') {
          Promise.resolve(result).catch(cause => {
            this.#report(new FileWatchError('change-handler-failed', '处理文件变化失败；监听器不会清空现有预览状态', cause))
          })
        }
      } catch (cause) {
        this.#report(new FileWatchError('change-handler-failed', '处理文件变化失败；监听器不会清空现有预览状态', cause))
      }
    }, this.#debounceMs)
  }

  #cancelTimer() {
    if (this.#timer === null) return
    this.#clock.clearTimeout(this.#timer)
    this.#timer = null
  }

  #closeSubscriptions() {
    const subscriptions = this.#subscriptions
    this.#subscriptions = new Map()
    for (const [, cleanup] of subscriptions) this.#runCleanup(cleanup)
  }

  #runCleanup(cleanup) {
    try {
      const result = cleanup()
      if (result && typeof result.then === 'function') {
        Promise.resolve(result).catch(cause => {
          this.#report(new FileWatchError('close-failed', '关闭文件监听失败', cause))
        })
      }
    } catch (cause) {
      this.#report(new FileWatchError('close-failed', '关闭文件监听失败', cause))
    }
  }

  #report(error) {
    this.#lastError = error
    try {
      const result = this.#onError(error)
      if (result && typeof result.then === 'function') Promise.resolve(result).catch(() => {})
    } catch {}
  }
}

export function createFileWatch(options) {
  return new FileWatchController(options)
}
