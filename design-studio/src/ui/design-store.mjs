const MAX_SCOPE_LENGTH = 4096
const MAX_SCREEN_COUNT = 256
const MAX_VALUE_DEPTH = 16
const MAX_VALUE_NODES = 20000
const MAX_VALUE_STRING_LENGTH = 3 * 1024 * 1024
const MAX_VALUE_STRING_TOTAL = 8 * 1024 * 1024
const MAX_CANVAS_PAN = 1_000_000
const MAX_PREVIEW_SRCDOC_BYTES = 2 * 1024 * 1024
const PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' data:",
  "style-src 'unsafe-inline' data:",
  'img-src data:',
  'font-src data:',
  'media-src data:',
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')
const PREVIEW_CSP_META = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`
const SCREEN_KEYS = new Set(['id', 'title', 'width', 'height', 'preview', 'thumbnailUrl', 'status', 'error', 'device', 'orientation'])
const PREVIEW_KEYS = new Set(['kind', 'sanitized', 'srcdoc'])

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function cloneJsonValue(value, limits = {}) {
  const maxDepth = limits.maxDepth ?? MAX_VALUE_DEPTH
  const maxNodes = limits.maxNodes ?? MAX_VALUE_NODES
  const maxStringLength = limits.maxStringLength ?? MAX_VALUE_STRING_LENGTH
  let nodes = 0
  let stringTotal = 0
  const ancestors = new Set()

  function clone(current, depth) {
    nodes += 1
    if (nodes > maxNodes || depth > maxDepth) throw new TypeError('JSON value exceeds the supported bounds')
    if (current === null || typeof current === 'boolean') return current
    if (typeof current === 'string') {
      if (current.length > maxStringLength) throw new TypeError('JSON string exceeds the supported bounds')
      stringTotal += current.length
      if (stringTotal > MAX_VALUE_STRING_TOTAL) throw new TypeError('JSON value exceeds the supported bounds')
      return current
    }
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) throw new TypeError('JSON numbers must be finite')
      return current
    }
    if (typeof current !== 'object') throw new TypeError('Value is not JSON-safe')
    if (ancestors.has(current)) throw new TypeError('Cyclic values are not JSON-safe')

    ancestors.add(current)
    let result
    if (Array.isArray(current)) {
      if (Object.getPrototypeOf(current) !== Array.prototype) throw new TypeError('JSON arrays must be plain arrays')
      if (current.length > maxNodes) throw new TypeError('JSON array exceeds the supported bounds')
      const ownKeys = Reflect.ownKeys(current)
      if (ownKeys.some((key) => key !== 'length' && (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= current.length))) {
        throw new TypeError('JSON arrays cannot contain extra properties')
      }
      result = []
      for (let index = 0; index < current.length; index += 1) {
        if (!Object.hasOwn(current, index)) throw new TypeError('Sparse arrays are not JSON-safe')
        const descriptor = Object.getOwnPropertyDescriptor(current, String(index))
        if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError('JSON arrays must contain data properties')
        result.push(clone(descriptor.value, depth + 1))
      }
    } else {
      if (!isPlainObject(current)) throw new TypeError('Objects must be plain JSON objects')
      const keys = Reflect.ownKeys(current)
      if (keys.length > maxNodes) throw new TypeError('JSON object exceeds the supported bounds')
      result = {}
      for (const key of keys) {
        if (typeof key !== 'string' || key.length > 256) throw new TypeError('JSON object keys must be bounded strings')
        const descriptor = Object.getOwnPropertyDescriptor(current, key)
        if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError('JSON objects must contain enumerable data properties')
        stringTotal += key.length
        if (stringTotal > MAX_VALUE_STRING_TOTAL) throw new TypeError('JSON value exceeds the supported bounds')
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

function freezeDeep(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value
  for (const key of Reflect.ownKeys(value)) freezeDeep(value[key])
  return Object.freeze(value)
}

function assertScopeValue(value, name) {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_SCOPE_LENGTH) {
    throw new TypeError(`${name} must be a non-empty bounded string`)
  }
  return value
}

function hasOnlyKeys(value, keys, name) {
  if (!isPlainObject(value)) throw new TypeError(`${name} must be a plain object`)
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !keys.has(key)) throw new TypeError(`${name} contains an unsupported field`)
  }
}

function isSafePreview(value) {
  if (!isPlainObject(value)) return false
  try {
    hasOnlyKeys(value, PREVIEW_KEYS, 'preview')
  } catch {
    return false
  }
  if (value.kind !== 'aicode-preview' || value.sanitized !== true) return false
  if (typeof value.srcdoc !== 'string' || !value.srcdoc.trim() || value.srcdoc.length > MAX_PREVIEW_SRCDOC_BYTES) return false
  if (new TextEncoder().encode(value.srcdoc).byteLength > MAX_PREVIEW_SRCDOC_BYTES) return false
  if (value.srcdoc.split(PREVIEW_CSP_META).length - 1 !== 1) return false
  const head = /<head[^>]*>/i.exec(value.srcdoc)
  return !!head && value.srcdoc.indexOf(PREVIEW_CSP_META) === head.index + head[0].length
}

function isSafeThumbnail(value) {
  if (typeof value !== 'string' || value.length > 3 * 1024 * 1024 || !value.startsWith('data:image/')) return false
  if (!/^(?:png|jpeg|webp);base64,/i.test(value.slice('data:image/'.length))) return false
  const payload = value.slice(value.indexOf(',') + 1)
  return payload.length % 4 === 0 && /^[a-zA-Z0-9+/]*={0,2}$/.test(payload)
}

function cloneScreen(screen, index) {
  const cloned = cloneJsonValue(screen, { maxNodes: 5000 })
  hasOnlyKeys(cloned, SCREEN_KEYS, `screens[${index}]`)
  if (typeof cloned.id !== 'string' || !cloned.id.trim() || cloned.id.length > 160) throw new TypeError(`screens[${index}].id is invalid`)
  if (typeof cloned.title !== 'string' || !cloned.title.trim() || cloned.title.length > 240) throw new TypeError(`screens[${index}].title is invalid`)
  if (!Number.isInteger(cloned.width) || cloned.width < 64 || cloned.width > 8000) throw new TypeError(`screens[${index}].width is invalid`)
  if (!Number.isInteger(cloned.height) || cloned.height < 64 || cloned.height > 8000) throw new TypeError(`screens[${index}].height is invalid`)
  if (Object.hasOwn(cloned, 'preview') && !isSafePreview(cloned.preview)) throw new TypeError(`screens[${index}].preview is invalid`)
  if (Object.hasOwn(cloned, 'thumbnailUrl') && !isSafeThumbnail(cloned.thumbnailUrl)) throw new TypeError(`screens[${index}].thumbnailUrl is invalid`)
  if (Object.hasOwn(cloned, 'status') && !['loading', 'ready', 'error', 'empty'].includes(cloned.status)) throw new TypeError(`screens[${index}].status is invalid`)
  if (Object.hasOwn(cloned, 'error') && (typeof cloned.error !== 'string' || cloned.error.length > 800)) throw new TypeError(`screens[${index}].error is invalid`)
  if (Object.hasOwn(cloned, 'device') && !['none', 'phone', 'tablet', 'desktop'].includes(cloned.device)) throw new TypeError(`screens[${index}].device is invalid`)
  if (Object.hasOwn(cloned, 'orientation') && !['portrait', 'landscape'].includes(cloned.orientation)) throw new TypeError(`screens[${index}].orientation is invalid`)
  return cloned
}

function cloneScreens(value) {
  if (!Array.isArray(value) || value.length > MAX_SCREEN_COUNT) throw new TypeError('screens must be a bounded Screen[]')
  const screens = value.map(cloneScreen)
  const ids = new Set()
  for (const screen of screens) {
    if (ids.has(screen.id)) throw new TypeError(`Duplicate screen id: ${screen.id}`)
    ids.add(screen.id)
  }
  return screens
}

function makeSnapshot(scope, revision, screens, selectedScreenId, selection, pageSettings, canvasView) {
  return freezeDeep({
    workspace: scope.workspace,
    contextKey: scope.contextKey,
    revision,
    screens,
    selectedScreenId,
    selection,
    pageSettings,
    canvasView,
    focusedId: selectedScreenId,
    zoom: canvasView.zoom,
  })
}

function validateAction(action) {
  if (!isPlainObject(action)) throw new TypeError('action must be a plain object')
  cloneJsonValue(action)
  if (typeof action.type !== 'string') throw new TypeError('action.type must be a string')
}

export function createDesignStore({ workspace, contextKey } = {}) {
  let scope = {
    workspace: assertScopeValue(workspace, 'workspace'),
    contextKey: assertScopeValue(contextKey, 'contextKey'),
  }
  let revision = 0
  let screens = []
  let selectedScreenId = null
  let selection = null
  let pageSettings = null
  let canvasView = { zoom: 1, pan: { x: 0, y: 0 }, view: 'overview' }
  let snapshot = makeSnapshot(scope, revision, screens, selectedScreenId, selection, pageSettings, canvasView)
  const listeners = new Set()

  function publish() {
    snapshot = makeSnapshot(scope, revision, screens, selectedScreenId, selection, pageSettings, canvasView)
    for (const listener of [...listeners]) {
      if (!listeners.has(listener)) continue
      try {
        listener(snapshot)
      } catch {
        // Listener failures do not prevent other subscribers from observing the committed snapshot.
      }
    }
  }

  function dispatch(action) {
    validateAction(action)
    switch (action.type) {
      case 'screens.replace': {
        hasOnlyKeys(action, new Set(['type', 'screens']), 'screens.replace')
        screens = cloneScreens(action.screens)
        if (!screens.some((screen) => screen.id === selectedScreenId)) selectedScreenId = null
        selection = null
        break
      }
      case 'screen.select': {
        hasOnlyKeys(action, new Set(['type', 'screenId']), 'screen.select')
        if (typeof action.screenId !== 'string' || !screens.some((screen) => screen.id === action.screenId)) {
          throw new RangeError('screen.select must reference an existing screen')
        }
        if (selectedScreenId !== action.screenId) selection = null
        selectedScreenId = action.screenId
        break
      }
      case 'element.select': {
        hasOnlyKeys(action, new Set(['type', 'selection']), 'element.select')
        if (!Object.hasOwn(action, 'selection')) throw new TypeError('element.select requires selection')
        selection = action.selection === null ? null : cloneJsonValue(action.selection, { maxNodes: 5000 })
        break
      }
      case 'page-settings.set': {
        hasOnlyKeys(action, new Set(['type', 'settings']), 'page-settings.set')
        if (!Object.hasOwn(action, 'settings') || !isPlainObject(action.settings)) {
          throw new TypeError('page-settings.set.settings must be a plain JSON object')
        }
        pageSettings = freezeDeep(cloneJsonValue(action.settings, { maxNodes: 10000 }))
        break
      }
      case 'canvas.view': {
        hasOnlyKeys(action, new Set(['type', 'zoom', 'pan', 'view']), 'canvas.view')
        const fields = ['zoom', 'pan', 'view'].filter((field) => Object.hasOwn(action, field))
        if (!fields.length) throw new TypeError('canvas.view requires zoom, pan, or view')
        const next = { ...canvasView, pan: { ...canvasView.pan } }
        if (Object.hasOwn(action, 'zoom')) {
          if (typeof action.zoom !== 'number' || !Number.isFinite(action.zoom) || action.zoom < 0.35 || action.zoom > 2.5) {
            throw new RangeError('canvas.view.zoom must be between 0.35 and 2.5')
          }
          next.zoom = action.zoom
        }
        if (Object.hasOwn(action, 'pan')) {
          if (!isPlainObject(action.pan)) throw new TypeError('canvas.view.pan must be a plain object')
          hasOnlyKeys(action.pan, new Set(['x', 'y']), 'canvas.view.pan')
          if (!Number.isFinite(action.pan.x) || !Number.isFinite(action.pan.y)
            || Math.abs(action.pan.x) > MAX_CANVAS_PAN || Math.abs(action.pan.y) > MAX_CANVAS_PAN) {
            throw new RangeError('canvas.view.pan coordinates are invalid')
          }
          next.pan = { x: action.pan.x, y: action.pan.y }
        }
        if (Object.hasOwn(action, 'view')) {
          if (action.view !== 'overview' && action.view !== 'focus') throw new TypeError('canvas.view.view is invalid')
          next.view = action.view
        }
        canvasView = next
        break
      }
      case 'context.reset': {
        hasOnlyKeys(action, new Set(['type', 'workspace', 'contextKey']), 'context.reset')
        const nextScope = {
          workspace: assertScopeValue(action.workspace, 'workspace'),
          contextKey: assertScopeValue(action.contextKey, 'contextKey'),
        }
        if (scope.workspace === nextScope.workspace && scope.contextKey === nextScope.contextKey) return snapshot
        scope = nextScope
        screens = []
        selectedScreenId = null
        selection = null
        pageSettings = null
        canvasView = { zoom: 1, pan: { x: 0, y: 0 }, view: 'overview' }
        break
      }
      default:
        throw new TypeError(`Unsupported design store action: ${action.type}`)
    }
    revision += 1
    publish()
    return snapshot
  }

  return Object.freeze({
    getState: () => snapshot,
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('listener must be a function')
      listeners.add(listener)
      try {
        listener(snapshot)
      } catch {
        // Subscription is retained even if its initial notification fails.
      }
      return () => listeners.delete(listener)
    },
    dispatch,
  })
}
