export const PREVIEW_STATES = Object.freeze(['idle', 'loading', 'ready', 'refreshing', 'error', 'closed'])
export const DEFAULT_FRAME_LOAD_TIMEOUT_MS = 10_000
export const DEFAULT_REFRESH_DEBOUNCE_MS = 100
export const DEFAULT_MAX_QUEUED_MESSAGES = 100

function normalizeDelay(value, fallback, name) {
  const delay = value === undefined ? fallback : value
  if (typeof delay !== 'number' || !Number.isFinite(delay) || delay < 0) {
    throw new RangeError(`${name} must be a finite non-negative number`)
  }
  return Math.floor(delay)
}

function normalizeContext(context) {
  if (!context || typeof context !== 'object' || Array.isArray(context)) {
    throw new TypeError('Preview context must be an object')
  }
  if (typeof context.workspace !== 'string' || context.workspace.trim().length === 0) {
    throw new TypeError('Preview context workspace must be a non-empty string')
  }
  if (typeof context.contextKey !== 'string' || context.contextKey.trim().length === 0) {
    throw new TypeError('Preview context contextKey must be a non-empty string')
  }
  return Object.freeze({ workspace: context.workspace, contextKey: context.contextKey })
}

function sameContext(left, right) {
  return left?.workspace === right.workspace && left?.contextKey === right.contextKey
}

function freezeFailure(code) {
  return Object.freeze({ code })
}

export class PreviewSession {
  #clock
  #frameLoadTimeoutMs
  #refreshDebounceMs
  #maxQueuedMessages
  #state = 'idle'
  #context = null
  #requestId = 0
  #requestIssued = false
  #failure = null
  #frameTimer = null
  #refreshTimer = null
  #queuedMessages = []
  #listeners = new Set()

  constructor({
    clock,
    frameLoadTimeoutMs = DEFAULT_FRAME_LOAD_TIMEOUT_MS,
    refreshDebounceMs = DEFAULT_REFRESH_DEBOUNCE_MS,
    maxQueuedMessages = DEFAULT_MAX_QUEUED_MESSAGES,
  } = {}) {
    if (!clock || typeof clock.setTimeout !== 'function' || typeof clock.clearTimeout !== 'function') {
      throw new TypeError('Clock must provide setTimeout and clearTimeout')
    }
    if (!Number.isSafeInteger(maxQueuedMessages) || maxQueuedMessages < 0) {
      throw new RangeError('maxQueuedMessages must be a non-negative safe integer')
    }
    this.#clock = clock
    this.#frameLoadTimeoutMs = normalizeDelay(frameLoadTimeoutMs, DEFAULT_FRAME_LOAD_TIMEOUT_MS, 'frameLoadTimeoutMs')
    this.#refreshDebounceMs = normalizeDelay(refreshDebounceMs, DEFAULT_REFRESH_DEBOUNCE_MS, 'refreshDebounceMs')
    this.#maxQueuedMessages = maxQueuedMessages
  }

  getSnapshot() {
    return Object.freeze({
      state: this.#state,
      requestId: this.#requestId,
      context: this.#context,
      failure: this.#failure,
      queuedMessages: this.#queuedMessages.length,
    })
  }

  subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('Preview session listener must be a function')
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  start(context) {
    if (this.#state !== 'idle') return false
    this.#activateContext(normalizeContext(context), 'start')
    return true
  }

  switchContext(context) {
    if (this.#state === 'closed') return false
    const nextContext = normalizeContext(context)
    if (this.#state !== 'idle' && sameContext(this.#context, nextContext)) return false
    this.#activateContext(nextContext, this.#state === 'idle' ? 'start' : 'context-switch')
    return true
  }

  refresh() {
    if (this.#state === 'idle' || this.#state === 'closed' || !this.#context) return false
    this.#cancelFrameTimer()
    this.#cancelRefreshTimer()
    this.#requestId += 1
    const requestId = this.#requestId
    this.#requestIssued = false
    this.#failure = null
    this.#transition('refreshing')
    if (this.#requestId !== requestId || this.#state !== 'refreshing') return true
    if (this.#refreshDebounceMs === 0) {
      this.#dispatchRequest(requestId, 'refresh')
      return true
    }
    const timer = { handle: undefined }
    this.#refreshTimer = timer
    timer.handle = this.#clock.setTimeout(() => {
      if (this.#refreshTimer !== timer) return
      this.#refreshTimer = null
      if (this.#requestId !== requestId || this.#state !== 'refreshing') return
      this.#dispatchRequest(requestId, 'refresh')
    }, this.#refreshDebounceMs)
    return true
  }

  onFrameLoad(requestId) {
    if (!this.#isPendingRequest(requestId)) return false
    this.#cancelFrameTimer()
    this.#requestIssued = false
    this.#failure = null
    this.#transition('ready')
    this.#flushMessages(requestId)
    return true
  }

  onFrameError(requestId) {
    if (!this.#isPendingRequest(requestId)) return false
    this.#cancelFrameTimer()
    this.#requestIssued = false
    this.#failure = freezeFailure('frame-load-failed')
    this.#transition('error')
    this.#emit(Object.freeze({
      type: 'frame-error',
      requestId,
      context: this.#context,
      failure: this.#failure,
    }))
    return true
  }

  enqueueMessage(message) {
    if (this.#state === 'idle' || this.#state === 'closed') return 'rejected'
    if (this.#state === 'ready' && this.#context) {
      this.#emitMessage(message, this.#requestId)
      return 'sent'
    }
    if (this.#queuedMessages.length >= this.#maxQueuedMessages) return 'rejected'
    this.#queuedMessages.push(message)
    return 'queued'
  }

  stop() {
    if (this.#state === 'closed') return false
    this.#cancelFrameTimer()
    this.#cancelRefreshTimer()
    this.#requestId += 1
    this.#requestIssued = false
    this.#queuedMessages = []
    this.#context = null
    this.#failure = null
    this.#transition('closed')
    this.#listeners.clear()
    return true
  }

  #activateContext(context, reason) {
    this.#cancelFrameTimer()
    this.#cancelRefreshTimer()
    this.#queuedMessages = []
    this.#context = context
    this.#requestId += 1
    this.#requestIssued = false
    this.#failure = null
    const requestId = this.#requestId
    this.#transition('loading')
    this.#dispatchRequest(requestId, reason)
  }

  #dispatchRequest(requestId, reason) {
    if (requestId !== this.#requestId || this.#state === 'closed' || !this.#context) return false
    this.#requestIssued = true
    this.#cancelFrameTimer()
    const timer = { handle: undefined }
    this.#frameTimer = timer
    timer.handle = this.#clock.setTimeout(() => {
      if (this.#frameTimer !== timer) return
      this.#frameTimer = null
      if (!this.#isPendingRequest(requestId)) return
      this.#requestIssued = false
      this.#failure = freezeFailure('frame-load-timeout')
      this.#transition('error')
      this.#emit(Object.freeze({
        type: 'frame-timeout',
        requestId,
        context: this.#context,
        failure: this.#failure,
      }))
    }, this.#frameLoadTimeoutMs)
    this.#emit(Object.freeze({
      type: 'request',
      requestId,
      context: this.#context,
      reason,
    }))
    return true
  }

  #isPendingRequest(requestId) {
    return Number.isSafeInteger(requestId)
      && requestId === this.#requestId
      && this.#requestIssued
      && (this.#state === 'loading' || this.#state === 'refreshing')
  }

  #flushMessages(requestId) {
    while (this.#queuedMessages.length > 0
      && this.#state === 'ready'
      && this.#requestId === requestId
      && this.#context) {
      this.#emitMessage(this.#queuedMessages.shift(), requestId)
    }
  }

  #emitMessage(message, requestId) {
    this.#emit(Object.freeze({
      type: 'message',
      requestId,
      context: this.#context,
      message,
    }))
  }

  #transition(state) {
    this.#state = state
    this.#emit(Object.freeze({
      type: 'state',
      state,
      requestId: this.#requestId,
      context: this.#context,
      failure: this.#failure,
    }))
  }

  #emit(event) {
    for (const listener of [...this.#listeners]) listener(event)
  }

  #cancelFrameTimer() {
    const timer = this.#frameTimer
    this.#frameTimer = null
    if (timer) this.#clock.clearTimeout(timer.handle)
  }

  #cancelRefreshTimer() {
    const timer = this.#refreshTimer
    this.#refreshTimer = null
    if (timer) this.#clock.clearTimeout(timer.handle)
  }
}
