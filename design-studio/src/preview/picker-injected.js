(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(null)
    return
  }
  var api = factory(root)
  root.AICodePreviewPicker = api
  if (root && root.document && root.parent && root.parent !== root) {
    api.install()
  }
})(typeof globalThis === 'object' ? globalThis : this, function (host) {
  'use strict'

  var CHANNEL = 'aicode-design-studio'
  var VERSION = 1
  var SANDBOX_ORIGIN = 'null'
  var MAX_PAYLOAD_BYTES = 32 * 1024
  var MAX_MESSAGE_BYTES = 40 * 1024
  var MAX_TEXT = 2048
  var MAX_SELECTOR = 1024
  var MAX_JSON_DEPTH = 8
  var MAX_JSON_KEYS = 128
  var TYPES = [
    'preview:ready',
    'element:hover',
    'element:select',
    'region:select',
    'text-edit-request',
    'preview:navigate',
    'preview:runtime-error',
    'preview:resource-error',
    'preview:state-change',
  ]
  var TYPE_SET = new Set(TYPES)
  var RESERVED_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
  var installed = null

  function isObject(value) {
    return typeof value === 'object' && value !== null
  }

  function isPlainObject(value) {
    if (!isObject(value) || Array.isArray(value)) return false
    var proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value)
  }

  function utf8ByteLength(value) {
    if (typeof TextEncoder === 'function') return new TextEncoder().encode(value).byteLength
    var bytes = 0
    for (var index = 0; index < value.length; index += 1) {
      var code = value.charCodeAt(index)
      if (code < 0x80) bytes += 1
      else if (code < 0x800) bytes += 2
      else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
        var next = value.charCodeAt(index + 1)
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4
          index += 1
        } else bytes += 3
      } else bytes += 3
    }
    return bytes
  }

  function serializedByteLength(value) {
    try {
      var json = JSON.stringify(value)
      return typeof json === 'string' ? utf8ByteLength(json) : null
    } catch (_) {
      return null
    }
  }

  function hasOnlyKeys(value, allowed, required) {
    if (!isPlainObject(value)) return false
    var allowedSet = new Set(allowed)
    var keys = Object.keys(value)
    if (keys.some(function (key) { return !allowedSet.has(key) || RESERVED_KEYS.has(key) })) return false
    return (required || []).every(function (key) { return Object.prototype.hasOwnProperty.call(value, key) })
  }

  function safeString(value, min, max) {
    return typeof value === 'string'
      && value.length >= min
      && value.length <= max
      && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
  }

  function isJsonValue(value, depth, seen) {
    depth = depth || 0
    seen = seen || new WeakSet()
    if (value === null || typeof value === 'boolean') return true
    if (typeof value === 'string') return value.length <= 8192
    if (typeof value === 'number') return Number.isFinite(value)
    if (!isObject(value) || depth > MAX_JSON_DEPTH || seen.has(value)) return false
    seen.add(value)
    var valid = true
    if (Array.isArray(value)) {
      valid = value.length <= MAX_JSON_KEYS && value.every(function (item) { return isJsonValue(item, depth + 1, seen) })
    } else if (isPlainObject(value)) {
      var keys = Object.keys(value)
      valid = keys.length <= MAX_JSON_KEYS && keys.every(function (key) {
        return key.length <= 128 && !RESERVED_KEYS.has(key) && isJsonValue(value[key], depth + 1, seen)
      })
    } else valid = false
    seen.delete(value)
    return valid
  }

  function isPoint(value) {
    return hasOnlyKeys(value, ['x', 'y'], ['x', 'y'])
      && isFiniteNumber(value.x) && isFiniteNumber(value.y)
      && Math.abs(value.x) <= 100000 && Math.abs(value.y) <= 100000
  }

  function isRect(value) {
    return hasOnlyKeys(value, ['x', 'y', 'width', 'height'], ['x', 'y', 'width', 'height'])
      && isFiniteNumber(value.x) && isFiniteNumber(value.y)
      && isFiniteNumber(value.width) && isFiniteNumber(value.height)
      && Math.abs(value.x) <= 100000 && Math.abs(value.y) <= 100000
      && value.width >= 0 && value.height >= 0
      && value.width <= 100000 && value.height <= 100000
  }

  function isViewport(value) {
    return hasOnlyKeys(value, ['width', 'height'], ['width', 'height'])
      && Number.isInteger(value.width) && Number.isInteger(value.height)
      && value.width > 0 && value.height > 0
      && value.width <= 100000 && value.height <= 100000
  }

  function isElementSummary(value) {
    if (!hasOnlyKeys(value, ['tag', 'selector', 'text', 'role', 'ariaLabel', 'id', 'classes'], ['tag', 'selector'])) return false
    if (!safeString(value.tag, 1, 64) || !/^[a-z][a-z0-9-]*$/i.test(value.tag)) return false
    if (!safeString(value.selector, 1, MAX_SELECTOR)) return false
    if (value.text !== undefined && !safeString(value.text, 0, MAX_TEXT)) return false
    if (value.role !== undefined && !safeString(value.role, 0, 256)) return false
    if (value.ariaLabel !== undefined && !safeString(value.ariaLabel, 0, 256)) return false
    if (value.id !== undefined && !safeString(value.id, 0, 256)) return false
    return value.classes === undefined
      || (Array.isArray(value.classes) && value.classes.length <= 32 && value.classes.every(function (item) { return safeString(item, 1, 128) }))
  }

  function isStringArray(value, maxItems, maxLength) {
    return Array.isArray(value) && value.length <= maxItems && value.every(function (item) { return safeString(item, 1, maxLength) })
  }

  function decodeSafeUrl(value) {
    var decoded = value
    for (var round = 0; round < 5; round += 1) {
      var next
      try { next = decodeURIComponent(decoded) } catch (_) { return null }
      if (next === decoded) return decoded
      decoded = next
    }
    return null
  }

  function isSafeUrl(value) {
    if (!safeString(value, 1, 2048) || /[\u0000-\u0020\\]/.test(value)) return false
    var decoded = decodeSafeUrl(value)
    if (!decoded || /[\u0000-\u0020\\]/.test(decoded)) return false
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(decoded)) return false
    var pathname = decoded.split(/[?#]/, 1)[0]
    return pathname.split('/').every(function (segment) { return segment !== '..' })
  }

  function validatePayload(type, payload) {
    if (!isPlainObject(payload)) return false
    switch (type) {
      case 'preview:ready':
        return hasOnlyKeys(payload, ['title', 'viewport', 'capabilities'])
          && (payload.title === undefined || safeString(payload.title, 0, 256))
          && (payload.viewport === undefined || isViewport(payload.viewport))
          && (payload.capabilities === undefined || isStringArray(payload.capabilities, 32, 64))
      case 'element:hover':
        return hasOnlyKeys(payload, ['element', 'rect', 'point'], ['element', 'rect', 'point'])
          && (payload.element === null || isElementSummary(payload.element))
          && (payload.rect === null || isRect(payload.rect))
          && isPoint(payload.point)
      case 'element:select':
        return hasOnlyKeys(payload, ['element', 'rect', 'point'], ['element', 'rect'])
          && isElementSummary(payload.element)
          && isRect(payload.rect)
          && (payload.point === undefined || isPoint(payload.point))
      case 'region:select':
        return hasOnlyKeys(payload, ['rect', 'elements'], ['rect', 'elements'])
          && isRect(payload.rect)
          && Array.isArray(payload.elements)
          && payload.elements.length <= 128
          && payload.elements.every(isElementSummary)
      case 'text-edit-request':
        return hasOnlyKeys(payload, ['element', 'text', 'range'], ['element', 'text'])
          && isElementSummary(payload.element)
          && safeString(payload.text, 0, 4096)
          && (payload.range === undefined || (hasOnlyKeys(payload.range, ['start', 'end'], ['start', 'end'])
            && Number.isInteger(payload.range.start) && Number.isInteger(payload.range.end)
            && payload.range.start >= 0 && payload.range.end >= payload.range.start && payload.range.end <= 100000))
      case 'preview:navigate':
        return hasOnlyKeys(payload, ['url'], ['url']) && isSafeUrl(payload.url)
      case 'preview:runtime-error':
        return hasOnlyKeys(payload, ['message', 'name', 'stack', 'line', 'column'], ['message'])
          && safeString(payload.message, 1, 4096)
          && (payload.name === undefined || safeString(payload.name, 0, 256))
          && (payload.stack === undefined || safeString(payload.stack, 0, 8192))
          && (payload.line === undefined || (Number.isInteger(payload.line) && payload.line >= 0 && payload.line <= 100000000))
          && (payload.column === undefined || (Number.isInteger(payload.column) && payload.column >= 0 && payload.column <= 100000000))
      case 'preview:resource-error':
        return hasOnlyKeys(payload, ['tag', 'src', 'message'], ['tag'])
          && safeString(payload.tag, 1, 64)
          && /^[a-z][a-z0-9-]*$/i.test(payload.tag)
          && (payload.src === undefined || safeString(payload.src, 0, 2048))
          && (payload.message === undefined || safeString(payload.message, 0, 1024))
      case 'preview:state-change':
        return hasOnlyKeys(payload, ['state', 'detail'], ['state'])
          && safeString(payload.state, 1, 128)
          && /^[a-z][a-z0-9._:-]*$/i.test(payload.state)
          && (payload.detail === undefined || safeString(payload.detail, 0, 1024))
      default:
        return false
    }
  }

  function validateMessage(value, maxPayloadBytes) {
    try {
      if (!hasOnlyKeys(value, ['channel', 'version', 'type', 'requestId', 'payload'], ['channel', 'version', 'type', 'payload'])) return false
      if (value.channel !== CHANNEL || value.version !== VERSION || typeof value.type !== 'string' || !TYPE_SET.has(value.type)) return false
      if (value.requestId !== undefined && (!safeString(value.requestId, 1, 128) || /\s/.test(value.requestId))) return false
      if (!isJsonValue(value.payload)) return false
      var payloadBytes = serializedByteLength(value.payload)
      if (payloadBytes === null || payloadBytes > Math.min(MAX_PAYLOAD_BYTES, Math.max(1, Math.floor(maxPayloadBytes || MAX_PAYLOAD_BYTES)))) return false
      if (!validatePayload(value.type, value.payload)) return false
      var messageBytes = serializedByteLength(value)
      return messageBytes !== null && messageBytes <= MAX_MESSAGE_BYTES
    } catch (_) {
      return false
    }
  }

  function validateParentEvent(event, source, origin) {
    return !!event && event.source === source && typeof origin === 'string' && origin !== '*' && event.origin === origin && validateMessage(event.data)
  }

  function createMessage(type, payload, requestId) {
    var message = { channel: CHANNEL, version: VERSION, type: type, payload: payload }
    if (requestId !== undefined) message.requestId = requestId
    return validateMessage(message) ? message : null
  }

  function clip(value, max) {
    var text = String(value == null ? '' : value)
    return text.length > max ? text.slice(0, max - 1) + '…' : text
  }

  function cleanText(value, max) {
    return clip(String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim(), max)
  }

  function normalizedTag(element) {
    var tag = element && typeof element.tagName === 'string' ? element.tagName.toLowerCase() : 'element'
    return /^[a-z][a-z0-9-]*$/.test(tag) ? tag : 'element'
  }

  function cssEscape(value, win) {
    if (win && win.CSS && typeof win.CSS.escape === 'function') return win.CSS.escape(value)
    return String(value).replace(/[^a-zA-Z0-9_-]/g, function (char) { return '\\' + char })
  }

  function cssPath(element, doc, win) {
    if (!element || element.nodeType !== 1) return 'element'
    var parts = []
    var current = element
    var depth = 0
    while (current && current.nodeType === 1 && current !== doc.documentElement && depth < 6) {
      var tag = normalizedTag(current)
      var id = typeof current.id === 'string' ? current.id : ''
      if (id && /^[A-Za-z_][\w-]*$/.test(id)) {
        var idSelector = '#' + cssEscape(id, win)
        try {
          if (doc.querySelectorAll(idSelector).length === 1) {
            parts.unshift(idSelector)
            break
          }
        } catch (_) {}
      }
      var selector = tag
      var classes = current.classList ? Array.prototype.slice.call(current.classList).filter(function (name) {
        return /^[A-Za-z_][\w-]*$/.test(name) && !/^(?:is-|has-|active$|hover$|focus$|selected$|open$)/i.test(name)
      }).slice(0, 2) : []
      if (classes.length) selector += classes.map(function (name) { return '.' + cssEscape(name, win) }).join('')
      var parent = current.parentElement
      if (parent) {
        var same = Array.prototype.filter.call(parent.children, function (child) { return child.tagName === current.tagName })
        if (same.length > 1) selector += ':nth-of-type(' + (same.indexOf(current) + 1) + ')'
      }
      parts.unshift(selector)
      current = parent
      depth += 1
    }
    if (parts.length > 1 && parts[0] === 'body') parts.shift()
    return clip(parts.join(' > ') || normalizedTag(element), MAX_SELECTOR)
  }

  function rectOf(element) {
    var rect = element && typeof element.getBoundingClientRect === 'function' ? element.getBoundingClientRect() : null
    if (!rect) return null
    return {
      x: Math.round(Number(rect.left) * 10) / 10,
      y: Math.round(Number(rect.top) * 10) / 10,
      width: Math.max(0, Math.round(Number(rect.width) * 10) / 10),
      height: Math.max(0, Math.round(Number(rect.height) * 10) / 10),
    }
  }

  function pointOf(x, y) {
    return { x: Math.round(Number(x) * 10) / 10, y: Math.round(Number(y) * 10) / 10 }
  }

  function textOf(element) {
    return cleanText(element && element.textContent || '', MAX_TEXT)
  }

  function summaryOf(element, doc, win) {
    if (!element || element.nodeType !== 1) return null
    var summary = {
      tag: normalizedTag(element),
      selector: cssPath(element, doc, win),
    }
    var text = textOf(element)
    var role = element.getAttribute && element.getAttribute('role')
    var ariaLabel = element.getAttribute && element.getAttribute('aria-label')
    var id = typeof element.id === 'string' ? element.id : ''
    var classes = element.classList ? Array.prototype.slice.call(element.classList).filter(function (name) { return safeString(name, 1, 128) }).slice(0, 32) : []
    if (text) summary.text = text
    if (role) summary.role = cleanText(role, 256)
    if (ariaLabel) summary.ariaLabel = cleanText(ariaLabel, 256)
    if (id) summary.id = cleanText(id, 256)
    if (classes.length) summary.classes = classes.map(function (name) { return cleanText(name, 128) }).filter(Boolean)
    return summary
  }

  function deriveParentOrigin(win, doc, options) {
    var configured = options && typeof options.parentOrigin === 'string' ? options.parentOrigin : ''
    if (!configured && win && win.__AICODE_PREVIEW_CONFIG__ && typeof win.__AICODE_PREVIEW_CONFIG__.parentOrigin === 'string') configured = win.__AICODE_PREVIEW_CONFIG__.parentOrigin
    if (configured && configured !== '*') return configured
    var referrer = doc && typeof doc.referrer === 'string' ? doc.referrer : ''
    if (referrer) {
      try { return new URL(referrer).origin } catch (_) {}
    }
    var origins = win && win.location && win.location.ancestorOrigins
    if (origins && origins.length && typeof origins[0] === 'string' && origins[0]) return origins[0]
    return ''
  }

  function underPoint(doc, hostElement, x, y) {
    var elements = typeof doc.elementsFromPoint === 'function' ? doc.elementsFromPoint(x, y) : [doc.elementFromPoint(x, y)]
    for (var index = 0; index < elements.length; index += 1) {
      var element = elements[index]
      if (!element || element === hostElement || (hostElement && hostElement.contains && hostElement.contains(element))) continue
      var tag = String(element.tagName || '').toLowerCase()
      if (tag === 'html' || tag === 'head' || tag === 'body' || tag === 'script' || tag === 'style' || tag === 'link' || tag === 'meta') continue
      return element
    }
    return null
  }

  function normalizeRegion(start, end) {
    var left = Math.min(start.x, end.x)
    var top = Math.min(start.y, end.y)
    var right = Math.max(start.x, end.x)
    var bottom = Math.max(start.y, end.y)
    return { x: left, y: top, width: right - left, height: bottom - top }
  }

  function intersectsMostly(element, region) {
    var rect = rectOf(element)
    if (!rect || rect.width < 1 || rect.height < 1) return false
    var overlapWidth = Math.max(0, Math.min(rect.x + rect.width, region.x + region.width) - Math.max(rect.x, region.x))
    var overlapHeight = Math.max(0, Math.min(rect.y + rect.height, region.y + region.height) - Math.max(rect.y, region.y))
    return overlapWidth * overlapHeight >= rect.width * rect.height * 0.8
  }

  function collectRegionElements(doc, hostElement, region, win) {
    var result = []
    var all = doc.querySelectorAll ? doc.querySelectorAll('*') : []
    for (var index = 0; index < all.length && result.length < 128 && index < 4096; index += 1) {
      var element = all[index]
      if (element === hostElement || (hostElement && hostElement.contains && hostElement.contains(element))) continue
      if (!intersectsMostly(element, region)) continue
      var summary = summaryOf(element, doc, win)
      if (!summary) continue
      var compact = { tag: summary.tag, selector: clip(summary.selector, 512) }
      if (summary.text) compact.text = clip(summary.text, 128)
      if (summary.role) compact.role = clip(summary.role, 128)
      if (summary.ariaLabel) compact.ariaLabel = clip(summary.ariaLabel, 128)
      if (summary.id) compact.id = clip(summary.id, 128)
      if (summary.classes && summary.classes.length) compact.classes = summary.classes.slice(0, 6).map(function (name) { return clip(name, 64) })
      var next = result.concat(compact)
      if (serializedByteLength({ rect: region, elements: next }) <= MAX_PAYLOAD_BYTES) result.push(compact)
    }
    return result
  }

  function makeStyle(doc) {
    var style = doc.createElement('style')
    style.setAttribute('data-aicode-preview-picker', '')
    style.textContent = ':host{all:initial} .aicode-preview-picker-layer{position:fixed;inset:0;z-index:2147483646;pointer-events:none} .aicode-preview-picker-box,.aicode-preview-picker-tag{position:fixed;display:none;pointer-events:none;box-sizing:border-box} .aicode-preview-picker-box{border:2px solid #4d6bfe;background:rgba(77,107,254,.1);border-radius:3px} .aicode-preview-picker-box.region{border-style:dashed;background:rgba(77,107,254,.06)} .aicode-preview-picker-tag{max-width:60vw;padding:2px 6px;border-radius:4px;background:#4d6bfe;color:#fff;font:500 11px/16px system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis} @media (prefers-reduced-motion:reduce){.aicode-preview-picker-box{transition:none!important}}'
    return style
  }

  function install(options) {
    options = options || {}
    var win = options.window || (host && host.window) || (typeof window !== 'undefined' ? window : null)
    var doc = options.document || (win && win.document) || (host && host.document) || null
    if (!win || !doc || !doc.documentElement || !win.parent || win.parent === win) throw new TypeError('The preview picker must run inside an iframe document')
    if (installed && installed.window === win) return installed.api

    var parentWindow = win.parent
    var expectedParentOrigin = deriveParentOrigin(win, doc, options)
    var active = options.active !== false
    var destroyed = false
    var pointer = null
    var dragging = false
    var suppressClickUntil = 0
    var lastHover = null
    var hostElement = null
    var shadow = null
    var layer = null
    var box = null
    var tag = null
    var listeners = []

    function on(target, type, handler, capture, passive) {
      target.addEventListener(type, handler, { capture: !!capture, passive: !!passive })
      listeners.push(function () { target.removeEventListener(type, handler, { capture: !!capture }) })
    }

    function setBox(rect, className, labelText) {
      if (!box || !tag) return
      if (!rect) {
        box.style.display = 'none'
        tag.style.display = 'none'
        return
      }
      box.className = 'aicode-preview-picker-box' + (className ? ' ' + className : '')
      box.style.display = 'block'
      box.style.left = rect.x + 'px'
      box.style.top = rect.y + 'px'
      box.style.width = rect.width + 'px'
      box.style.height = rect.height + 'px'
      if (labelText) {
        tag.textContent = clip(labelText, 180)
        tag.style.display = 'block'
        tag.style.left = Math.max(4, Math.min(rect.x, Math.max(4, win.innerWidth - 240))) + 'px'
        tag.style.top = rect.y > 24 ? rect.y - 22 + 'px' : Math.min(win.innerHeight - 22, rect.y + rect.height + 4) + 'px'
      } else tag.style.display = 'none'
    }

    function post(type, payload, requestId) {
      if (destroyed || parentWindow === win || !parentWindow || !expectedParentOrigin || typeof parentWindow.postMessage !== 'function') return false
      var message = createMessage(type, payload, requestId)
      if (!message) return false
      try {
        parentWindow.postMessage(message, expectedParentOrigin)
        return true
      } catch (_) {
        return false
      }
    }

    function hoverAt(x, y) {
      var element = underPoint(doc, hostElement, x, y)
      var summary = summaryOf(element, doc, win)
      var rect = rectOf(element)
      var point = pointOf(x, y)
      var signature = JSON.stringify({ selector: summary && summary.selector, rect: rect })
      if (signature === lastHover) return
      lastHover = signature
      setBox(rect, '', summary ? summary.tag : '')
      post('element:hover', { element: summary, rect: rect, point: point })
    }

    function startPointer(event) {
      if (!active || destroyed || event.button !== 0 || event.isPrimary === false) return
      var point = pointOf(event.clientX, event.clientY)
      pointer = { id: event.pointerId, start: point, current: point }
      dragging = false
      lastHover = null
      if (event.target && typeof event.target.setPointerCapture === 'function' && event.pointerId !== undefined) {
        try { event.target.setPointerCapture(event.pointerId) } catch (_) {}
      }
      if (event.cancelable) event.preventDefault()
    }

    function movePointer(event) {
      if (!active || destroyed || (pointer && pointer.id !== event.pointerId)) return
      var point = pointOf(event.clientX, event.clientY)
      if (!pointer) {
        hoverAt(point.x, point.y)
        return
      }
      pointer.current = point
      if (!dragging && Math.hypot(point.x - pointer.start.x, point.y - pointer.start.y) > 6) dragging = true
      if (dragging) {
        var region = normalizeRegion(pointer.start, point)
        setBox(region, 'region', '区域 ' + Math.round(region.width) + '×' + Math.round(region.height))
      } else hoverAt(point.x, point.y)
    }

    function selectElement(element, x, y) {
      var summary = summaryOf(element, doc, win)
      var rect = rectOf(element)
      if (!summary || !rect) return false
      setBox(rect, '', summary.tag)
      var link = element.closest ? element.closest('a[href]') : null
      if (link) {
        var href = link.getAttribute('href') || ''
        if (isSafeUrl(href)) post('preview:navigate', { url: href })
      }
      return post('element:select', { element: summary, rect: rect, point: pointOf(x, y) })
    }

    function finishPointer(event) {
      if (!pointer || pointer.id !== event.pointerId) return
      var end = pointOf(event.clientX, event.clientY)
      var wasDragging = dragging
      var start = pointer.start
      pointer = null
      dragging = false
      suppressClickUntil = Date.now() + 80
      if (event.cancelable) event.preventDefault()
      if (wasDragging) {
        var region = normalizeRegion(start, end)
        if (region.width >= 7 && region.height >= 7) {
          var elements = collectRegionElements(doc, hostElement, region, win)
          setBox(region, 'region', '区域 ' + Math.round(region.width) + '×' + Math.round(region.height))
          post('region:select', { rect: region, elements: elements })
          return
        }
      }
      var element = underPoint(doc, hostElement, end.x, end.y)
      if (element) selectElement(element, end.x, end.y)
    }

    function cancel(event) {
      if (!active || destroyed) return
      if (event && event.isComposing) return
      if (event && event.key !== 'Escape') return
      if (event && event.cancelable) event.preventDefault()
      if (event && typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
      active = false
      pointer = null
      dragging = false
      lastHover = null
      setBox(null)
      post('preview:state-change', { state: 'picker-cancelled' })
    }

    function captureClick(event) {
      if (!active || destroyed) return
      if (event.cancelable) event.preventDefault()
      if (event.stopImmediatePropagation) event.stopImmediatePropagation()
      else event.stopPropagation()
      var element = underPoint(doc, hostElement, event.clientX, event.clientY) || (event.target && event.target.nodeType === 1 ? event.target : null)
      if (!element) return
      if (Date.now() <= suppressClickUntil) return
      selectElement(element, event.clientX, event.clientY)
    }

    function emitTextEdit(event) {
      if (!active || destroyed) return
      if (event.cancelable) event.preventDefault()
      if (event.stopImmediatePropagation) event.stopImmediatePropagation()
      var element = underPoint(doc, hostElement, event.clientX, event.clientY) || (event.target && event.target.nodeType === 1 ? event.target : null)
      var summary = summaryOf(element, doc, win)
      if (!summary) return
      post('text-edit-request', { element: summary, text: textOf(element) })
    }

    function runtimeError(event) {
      if (!event) return
      var target = event.target
      var message = typeof event.message === 'string' ? event.message : ''
      if (!message && event.error && typeof event.error.message === 'string') message = event.error.message
      if (target && target !== win && target.nodeType === 1 && !message) {
        var src = target.currentSrc || target.src || target.href || ''
        post('preview:resource-error', {
          tag: normalizedTag(target),
          src: cleanText(src, 2048),
          message: '资源加载失败',
        })
        return
      }
      if (!message) message = '运行时错误'
      var error = event.error
      var runtimePayload = { message: cleanText(message, 4096) || '运行时错误' }
      if (error && typeof error.name === 'string') runtimePayload.name = cleanText(error.name, 256)
      if (error && typeof error.stack === 'string') runtimePayload.stack = cleanText(error.stack, 8192)
      if (Number.isInteger(event.lineno)) runtimePayload.line = event.lineno
      if (Number.isInteger(event.colno)) runtimePayload.column = event.colno
      post('preview:runtime-error', runtimePayload)
    }

    function resourceError(event) {
      var target = event && event.target
      if (!target || target === win || target.nodeType !== 1) return
      var src = target.currentSrc || target.src || target.href || ''
      post('preview:resource-error', {
        tag: normalizedTag(target),
        src: cleanText(src, 2048),
        message: '资源加载失败',
      })
    }

    function postNavigation() {
      var href = ''
      try { href = String(win.location && win.location.href || '') } catch (_) {}
      if (!isSafeUrl(href)) return
      post('preview:navigate', { url: clip(href, 2048) })
    }

    function handleParentMessage(event) {
      if (!validateParentEvent(event, parentWindow, expectedParentOrigin)) return false
      var message = event.data
      if (message.type === 'preview:state-change') {
        var state = message.payload.state
        if (state === 'picker-start' || state === 'pick-start') active = true
        else if (state === 'picker-stop' || state === 'pick-stop') {
          active = false
          pointer = null
          dragging = false
          setBox(null)
        } else if (state === 'picker-cancel' || state === 'pick-cancel') cancel({ key: 'Escape' })
      }
      return true
    }

    hostElement = doc.createElement('aicode-preview-picker')
    hostElement.setAttribute('data-aicode-preview-picker', '')
    shadow = typeof hostElement.attachShadow === 'function' ? hostElement.attachShadow({ mode: 'closed' }) : hostElement
    shadow.appendChild(makeStyle(doc))
    layer = doc.createElement('div')
    layer.className = 'aicode-preview-picker-layer'
    box = doc.createElement('div')
    box.className = 'aicode-preview-picker-box'
    tag = doc.createElement('div')
    tag.className = 'aicode-preview-picker-tag'
    layer.appendChild(box)
    layer.appendChild(tag)
    shadow.appendChild(layer)
    doc.documentElement.appendChild(hostElement)

    on(doc, 'pointerdown', startPointer, true, false)
    on(doc, 'pointermove', movePointer, true, true)
    on(doc, 'pointerup', finishPointer, true, false)
    on(doc, 'pointercancel', function () { pointer = null; dragging = false; setBox(null) }, true, true)
    on(doc, 'click', captureClick, true, false)
    on(doc, 'dblclick', emitTextEdit, true, false)
    on(doc, 'keydown', cancel, true, false)
    on(win, 'error', runtimeError, true, false)
    on(win, 'unhandledrejection', function (event) {
      var reason = event && event.reason
      var rejectionPayload = { message: cleanText(reason && reason.message || reason || '未处理的 Promise 拒绝', 4096) || '未处理的 Promise 拒绝' }
      if (reason && reason.name) rejectionPayload.name = cleanText(reason.name, 256)
      if (reason && reason.stack) rejectionPayload.stack = cleanText(reason.stack, 8192)
      post('preview:runtime-error', rejectionPayload)
    }, true, false)
    on(win, 'hashchange', postNavigation, false, true)
    on(win, 'popstate', postNavigation, false, true)
    on(win, 'message', handleParentMessage, false, true)

    var api = {
      window: win,
      document: doc,
      start: function () { active = true; return true },
      stop: function () { active = false; pointer = null; dragging = false; setBox(null); return true },
      destroy: function () {
        if (destroyed) return
        destroyed = true
        listeners.splice(0).forEach(function (remove) { remove() })
        if (hostElement && hostElement.parentNode) hostElement.parentNode.removeChild(hostElement)
        if (installed && installed.api === api) installed = null
      },
      selfCheck: runSelfCheck,
    }
    installed = { window: win, api: api }
    post('preview:ready', {
      title: typeof doc.title === 'string' ? clip(doc.title, 256) : '',
      viewport: { width: Math.max(1, Math.floor(win.innerWidth || 1)), height: Math.max(1, Math.floor(win.innerHeight || 1)) },
      capabilities: ['hover', 'element-select', 'region-select', 'text-edit-request', 'escape-cancel'],
    })
    return api
  }

  function runSelfCheck() {
    var element = { tag: 'button', selector: '#save', text: '保存' }
    var valid = createMessage('element:select', { element: element, rect: { x: 0, y: 0, width: 10, height: 10 } })
    var source = {}
    var checks = {
      validMessage: !!valid && validateMessage(valid),
      rejectsUnknownType: !validateMessage({ channel: CHANNEL, version: VERSION, type: 'unknown', payload: {} }),
      rejectsOversize: !validateMessage({ channel: CHANNEL, version: VERSION, type: 'preview:state-change', payload: { state: 'too-large', detail: 'x'.repeat(MAX_PAYLOAD_BYTES) } }),
      rejectsWrongSource: !validateParentEvent({ source: {}, origin: 'https://preview.invalid', data: valid }, source, 'https://preview.invalid'),
      rejectsUnsafeNavigation: !createMessage('preview:navigate', { url: '../private/index.html' }) && !createMessage('preview:navigate', { url: '%2e%2e/%2e%2e/private' }),
      allowsSafeNavigation: !!createMessage('preview:navigate', { url: '/preview/home?mode=dark' }) && !!createMessage('preview:navigate', { url: '#section' }),
      rectNormalizes: JSON.stringify(normalizeRegion({ x: 9, y: 8 }, { x: 1, y: 2 })) === JSON.stringify({ x: 1, y: 2, width: 8, height: 6 }),
    }
    return { ok: Object.keys(checks).every(function (key) { return checks[key] }), checks: checks }
  }

  return {
    CHANNEL: CHANNEL,
    VERSION: VERSION,
    SANDBOX_ORIGIN: SANDBOX_ORIGIN,
    TYPES: TYPES.slice(),
    install: install,
    validateMessage: validateMessage,
    createMessage: createMessage,
    utf8ByteLength: utf8ByteLength,
    normalizeRegion: normalizeRegion,
    rectOf: rectOf,
    summaryOf: summaryOf,
    runSelfCheck: runSelfCheck,
  }
})
