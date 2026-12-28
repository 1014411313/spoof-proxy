import { validateColor } from '../features/design-system/index.mjs'

const MAX_PREVIEW_LENGTH = 2 * 1024 * 1024
const MAX_VARIABLES = 160
const MAX_COLORS = 48
const MAX_CHANGES = 24
const MAX_VALUE_LENGTH = 400
const MAX_WORKSPACE_LENGTH = 4096
const MAX_CONTEXT_KEY_LENGTH = 256
const MAX_SESSION_ID_LENGTH = 256
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u
const COLOR_PROPERTIES = /^(?:color|background(?:-color)?|border(?:-[a-z-]+)?-color|outline(?:-color)?|text-decoration-color|text-shadow|box-shadow|fill|stroke|caret-color|accent-color)$/i
const COLOR_PATTERN = /#[\da-f]{3,4}(?![\da-f])|#[\da-f]{6}(?![\da-f])|#[\da-f]{8}(?![\da-f])|(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\s*\([^)]*\)|\b(?:transparent|black|silver|gray|grey|white|maroon|red|purple|fuchsia|green|lime|olive|yellow|navy|blue|teal|aqua|orange|rebeccapurple)\b/giu
const FORBIDDEN_CSS_VALUE = /(?:url|expression)\s*\(|(?:javascript|vbscript|data)\s*:/i

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function cleanupOf(value) {
  if (typeof value === 'function') return value
  if (value && typeof value.dispose === 'function') return () => value.dispose()
  if (value && typeof value.unmount === 'function') return () => value.unmount()
  if (value && typeof value.unsubscribe === 'function') return () => value.unsubscribe()
  return () => {}
}

function callbackEntry(context, names) {
  for (const container of [context, context?.callbacks, context?.actions, context?.handlers]) {
    if (!isRecord(container)) continue
    for (const name of names) {
      if (typeof container[name] === 'function') return { callback: container[name], owner: container }
    }
  }
  return null
}

function scopeValue(value, maxLength) {
  if (typeof value !== 'string') return ''
  const normalized = value.trim()
  return normalized && normalized.length <= maxLength && !CONTROL_CHARACTERS.test(normalized) ? normalized : ''
}

function scopeFrom(value) {
  return {
    workspace: scopeValue(value?.workspace, MAX_WORKSPACE_LENGTH),
    contextKey: scopeValue(value?.contextKey, MAX_CONTEXT_KEY_LENGTH),
    sessionId: scopeValue(value?.sessionId, MAX_SESSION_ID_LENGTH),
  }
}

function sameScope(left, right) {
  return left.workspace === right.workspace
    && left.contextKey === right.contextKey
    && left.sessionId === right.sessionId
}

function fileNameFrom(context) {
  let source
  try {
    source = typeof context?.getCurrentPreviewSource === 'function'
      ? context.getCurrentPreviewSource()
      : context?.currentPreviewSource
  } catch {
    source = null
  }
  const url = typeof source?.url === 'string' ? source.url : ''
  const clean = url.replaceAll('\\', '/').split(/[?#]/u, 1)[0]
  const candidate = clean.split('/').filter(Boolean).at(-1) || '当前页面'
  const name = candidate.replace(/[\u0000-\u001f\u007f]/gu, '').slice(0, 160)
  return name && name !== '.' && name !== '..' ? name : '当前页面'
}

function declarationPairs(body) {
  const result = []
  let start = 0
  let quote = ''
  let depth = 0
  for (let index = 0; index <= body.length; index += 1) {
    const char = body[index]
    if (quote) {
      if (char === '\\') index += 1
      else if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '(') depth += 1
    else if (char === ')' && depth > 0) depth -= 1
    else if ((char === ';' || index === body.length) && depth === 0) {
      const declaration = body.slice(start, index).trim()
      start = index + 1
      if (!declaration) continue
      let colon = -1
      let innerDepth = 0
      let innerQuote = ''
      for (let cursor = 0; cursor < declaration.length; cursor += 1) {
        const part = declaration[cursor]
        if (innerQuote) {
          if (part === '\\') cursor += 1
          else if (part === innerQuote) innerQuote = ''
        } else if (part === '"' || part === "'") innerQuote = part
        else if (part === '(') innerDepth += 1
        else if (part === ')' && innerDepth > 0) innerDepth -= 1
        else if (part === ':' && innerDepth === 0) { colon = cursor; break }
      }
      if (colon < 1) continue
      const property = declaration.slice(0, colon).trim().toLowerCase()
      let value = declaration.slice(colon + 1).trim().replace(/\s*!important\s*$/iu, '').trim()
      if (property.startsWith('/*') || !value) continue
      value = value.replace(/\/\*[\s\S]*?\*\//gu, ' ').trim()
      if (value) result.push([property, value])
    }
  }
  return result
}

function skipCssComment(css, index) {
  if (css[index] !== '/' || css[index + 1] !== '*') return index
  const close = css.indexOf('*/', index + 2)
  return close < 0 ? css.length : close + 2
}

function scanCssRules(css, onDeclaration, depth = 0, start = 0, end = css.length) {
  if (depth > 8) return
  let cursor = start
  while (cursor < end) {
    while (cursor < end && /\s/u.test(css[cursor])) cursor += 1
    while (cursor < end && css[cursor] === '/' && css[cursor + 1] === '*') cursor = skipCssComment(css, cursor)
    if (cursor >= end) break
    let open = cursor
    let quote = ''
    let parentheses = 0
    let brackets = 0
    while (open < end) {
      const char = css[open]
      if (quote) {
        if (char === '\\') open += 2
        else {
          if (char === quote) quote = ''
          open += 1
        }
        continue
      }
      if (char === '/' && css[open + 1] === '*') {
        open = skipCssComment(css, open)
        continue
      }
      if (char === '"' || char === "'") quote = char
      else if (char === '(') parentheses += 1
      else if (char === ')' && parentheses > 0) parentheses -= 1
      else if (char === '[') brackets += 1
      else if (char === ']' && brackets > 0) brackets -= 1
      else if (char === '{' && parentheses === 0 && brackets === 0) break
      else if (char === ';' && parentheses === 0 && brackets === 0) {
        open += 1
        break
      }
      open += 1
    }
    if (open >= end) break
    const delimiter = css[open]
    if (delimiter !== '{') {
      cursor = open + 1
      continue
    }
    let close = open + 1
    let nested = 1
    quote = ''
    while (close < end && nested > 0) {
      const char = css[close]
      if (quote) {
        if (char === '\\') close += 2
        else {
          if (char === quote) quote = ''
          close += 1
        }
        continue
      }
      if (char === '/' && css[close + 1] === '*') {
        close = skipCssComment(css, close)
        continue
      }
      if (char === '"' || char === "'") quote = char
      else if (char === '{') nested += 1
      else if (char === '}') nested -= 1
      close += 1
    }
    if (nested !== 0) break
    const prelude = css.slice(cursor, open).trim()
    const bodyEnd = close - 1
    if (prelude.startsWith('@')) {
      if (/^@(?:media|supports|container|layer|document|scope)\b/iu.test(prelude)) {
        scanCssRules(css, onDeclaration, depth + 1, open + 1, bodyEnd)
      }
    } else if (prelude) {
      for (const [property, value] of declarationPairs(css.slice(open + 1, bodyEnd))) onDeclaration(property, value, prelude)
    }
    cursor = close
  }
}

function tagEndIndex(html, start) {
  let quote = ''
  for (let index = start + 1; index < html.length; index += 1) {
    const char = html[index]
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '>') return index
  }
  return -1
}

function inlineStyleAttribute(tag) {
  const name = /^<\s*[A-Za-z][A-Za-z0-9:-]*/u.exec(tag)
  if (!name) return ''
  let cursor = name[0].length
  while (cursor < tag.length) {
    while (cursor < tag.length && /\s|\//u.test(tag[cursor])) cursor += 1
    if (cursor >= tag.length || tag[cursor] === '>') break
    const start = cursor
    while (cursor < tag.length && !/[\s=/>]/u.test(tag[cursor])) cursor += 1
    const attribute = tag.slice(start, cursor).toLowerCase()
    while (cursor < tag.length && /\s/u.test(tag[cursor])) cursor += 1
    let value = ''
    if (tag[cursor] === '=') {
      cursor += 1
      while (cursor < tag.length && /\s/u.test(tag[cursor])) cursor += 1
      const quote = tag[cursor] === '"' || tag[cursor] === "'" ? tag[cursor++] : ''
      const valueStart = cursor
      if (quote) {
        while (cursor < tag.length && tag[cursor] !== quote) cursor += 1
        value = tag.slice(valueStart, cursor)
        cursor += 1
      } else {
        while (cursor < tag.length && !/[\s>]/u.test(tag[cursor])) cursor += 1
        value = tag.slice(valueStart, cursor)
      }
    }
    if (attribute === 'style') return value
    if (cursor === start) cursor += 1
  }
  return ''
}

function styleSources(html) {
  const markup = html
    .replace(/<!--[\s\S]*?-->/gu, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/giu, ' ')
  const styles = []
  let cursor = 0
  while (cursor < markup.length) {
    const open = markup.indexOf('<', cursor)
    if (open < 0) break
    const end = tagEndIndex(markup, open)
    if (end < 0) break
    const tag = markup.slice(open, end + 1)
    const tagName = /^<\s*([A-Za-z][A-Za-z0-9:-]*)/u.exec(tag)?.[1]?.toLowerCase() || ''
    if (tagName === 'style' && !/^<\s*\//u.test(tag)) {
      const close = /<\/style\s*>/giu
      close.lastIndex = end + 1
      const match = close.exec(markup)
      if (!match) break
      styles.push({ text: markup.slice(end + 1, match.index), inline: false })
      cursor = close.lastIndex
      continue
    }
    if (tagName && !/^<\s*\//u.test(tag)) {
      const inline = inlineStyleAttribute(tag)
      if (inline) styles.push({ text: inline, inline: true })
    }
    cursor = end + 1
  }
  return styles
}

function safeObservedValue(value) {
  if (typeof value !== 'string') return ''
  const clean = value.trim().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, '')
  if (!clean || clean.length > MAX_VALUE_LENGTH || /[{}<>]/u.test(clean) || /\/\*|\*\//u.test(clean)) return ''
  return clean
}

export function extractPageDesign(html) {
  if (typeof html !== 'string' || !html.trim() || html.length > MAX_PREVIEW_LENGTH) {
    return { available: false, variables: [], colors: [] }
  }
  const variables = new Map()
  const colors = new Map()
  const acceptDeclaration = (property, rawValue, selector) => {
    const value = safeObservedValue(rawValue)
    if (!value) return
    if (/^--[A-Za-z0-9_-]{1,60}$/u.test(property)) {
      variables.set(property, { name: property, value, isColor: !!validateColor(value) })
    }
    const candidates = COLOR_PROPERTIES.test(property)
      ? [value, ...[...value.matchAll(COLOR_PATTERN)].map((match) => match[0])]
      : [...value.matchAll(COLOR_PATTERN)].map((match) => match[0])
    for (const candidate of candidates) {
      const color = validateColor(candidate)
      if (!color) continue
      const key = `${property}\u0000${color}`
      if (!colors.has(key)) colors.set(key, { value: color, property, selector: selector.slice(0, 120) })
    }
  }
  for (const css of styleSources(html)) {
    if (css.inline) {
      for (const [property, value] of declarationPairs(css.text)) acceptDeclaration(property, value, '行内样式')
    } else scanCssRules(css.text, acceptDeclaration)
  }
  const variableList = [...variables.values()].slice(0, MAX_VARIABLES)
  for (const { name, value } of variableList) {
    const color = validateColor(value)
    if (color) {
      const key = `variable\u0000${color}`
      if (!colors.has(key)) colors.set(key, { value: color, property: name, selector: '页面变量' })
    }
  }
  return {
    available: true,
    variables: variableList,
    colors: [...colors.values()].slice(0, MAX_COLORS),
  }
}

function validRequestValue(input) {
  if (typeof input !== 'string') return null
  const value = input.trim()
  if (!value || value.length > MAX_VALUE_LENGTH || CONTROL_CHARACTERS.test(value)
    || /[;{}<>]/u.test(value) || /\/\*|\*\//u.test(value) || FORBIDDEN_CSS_VALUE.test(value)) return null
  let quote = ''
  let depth = 0
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]
    if (quote) {
      if (char === '\\') return null
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '(') depth += 1
    else if (char === ')' && --depth < 0) return null
  }
  return !quote && depth === 0 ? value : null
}

function validateChanges(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > MAX_CHANGES) throw new TypeError('请至少选择一项，并将请求控制在 24 个变量以内。')
  const seen = new Set()
  const changes = []
  for (const item of input) {
    if (!isRecord(item) || typeof item.name !== 'string' || !/^--[A-Za-z0-9_-]{1,60}$/u.test(item.name)) {
      throw new TypeError('变量名无效，未发送请求。')
    }
    if (seen.has(item.name)) throw new TypeError('变量名重复，未发送请求。')
    const value = validRequestValue(item.value)
    if (!value) throw new TypeError(`变量 ${item.name} 的确认值无效，未发送请求。`)
    seen.add(item.name)
    changes.push({ name: item.name, value })
  }
  return changes
}

function requestMessage(changes, fileName) {
  return [
    '用户已确认以下当前页面 CSS 自定义变量修改请求。',
    `当前文件名：${JSON.stringify(fileName)}`,
    `已确认变量和值：${JSON.stringify(changes)}`,
    '请先在当前会话中回应这项请求，不要直接改写原稿或声称已经保存。若用户之后另行明确要求实际修改，必须走当前 workspace 的正常权限与审批流程；只有完成实际读写并核实后才能报告已修改。此次发送仅表示请求已排队。',
  ].join('\n')
}

async function verifyMessageTarget(context, mountScope) {
  const getContext = context?.aicode?.context
  if (typeof getContext !== 'function') throw new Error('无法确认当前工作区与会话，请重新打开设计系统面板。')
  let current
  try {
    current = await getContext.call(context.aicode)
  } catch {
    throw new Error('无法确认当前工作区与会话，请重新打开设计系统面板。')
  }
  if (!current || current.visible === false || !sameScope(scopeFrom(current), mountScope)) {
    throw new Error('当前工作区、会话或面板可见性已变化，请重新打开设计系统面板。')
  }
}

function safeCurrentPreview(context) {
  try {
    return typeof context?.getCurrentPreviewHtml === 'function' ? context.getCurrentPreviewHtml() : ''
  } catch {
    return ''
  }
}

function currentPageDesign(context) {
  return {
    ...extractPageDesign(safeCurrentPreview(context)),
    fileName: fileNameFrom(context),
  }
}

export function createDesignSystemPanelLoader({ loadModule = () => import('../features/design-system/index.mjs') } = {}) {
  return async () => {
    const module = await loadModule()
    const mountFeature = typeof module?.mount === 'function' ? module.mount : module?.default
    if (typeof mountFeature !== 'function') throw new TypeError('The design-system panel requires a design-system mount export.')

    return {
      mount(root, context = {}) {
        let disposed = false
        const panelContext = { ...context }
        let pageDesign = currentPageDesign(context)
        let previewSnapshot = safeCurrentPreview(context)
        panelContext.pageDesign = pageDesign

        const suppliedSend = callbackEntry(context, ['onSendPageDesignRequest', 'sendPageDesignRequest'])
        const suppliedRefresh = callbackEntry(context, ['onRefreshPageDesign', 'refreshPageDesign'])
        if (!suppliedRefresh) {
          panelContext.onRefreshPageDesign = () => {
            if (disposed) throw new Error('设计系统面板已卸载，无法读取页面。')
            pageDesign = currentPageDesign(context)
            previewSnapshot = safeCurrentPreview(context)
            return pageDesign
          }
        }

        const mountScope = scopeFrom(context)
        const chat = context?.aicode?.chat
        const hasSafeScope = !!mountScope.workspace && !!mountScope.contextKey && !!mountScope.sessionId
          && typeof context?.aicode?.context === 'function'
        if (!suppliedSend && hasSafeScope && isRecord(chat) && typeof chat.sendMessage === 'function') {
          panelContext.onSendPageDesignRequest = async (input) => {
            if (disposed) throw new Error('设计系统面板已卸载，请重新打开后再发送。')
            const changes = validateChanges(input?.changes)
            const fileName = fileNameFrom(context)
            if (safeCurrentPreview(context) !== previewSnapshot || fileName !== pageDesign.fileName) {
              throw new Error('当前页面已变化，请重新读取页面样式后再发送。')
            }
            await verifyMessageTarget(context, mountScope)
            if (disposed) throw new Error('设计系统面板已卸载，请重新打开后再发送。')
            if (safeCurrentPreview(context) !== previewSnapshot || fileNameFrom(context) !== pageDesign.fileName) {
              throw new Error('当前页面已变化，请重新读取页面样式后再发送。')
            }
            const response = await chat.sendMessage.call(chat, mountScope.sessionId, requestMessage(changes, fileName))
            if (disposed) throw new Error('设计系统面板已卸载，无法确认请求状态。')
            if (!isRecord(response) || response.accepted !== true
              || (Object.hasOwn(response, 'sessionId') && response.sessionId !== mountScope.sessionId)) {
              throw new Error('当前 AiCode 会话未接受页面修改请求。')
            }
            return { status: 'queued', service: 'ai-session', accepted: true }
          }
        }

        const callbacks = isRecord(context.callbacks) ? { ...context.callbacks } : {}
        if (suppliedSend) callbacks.onSendPageDesignRequest = suppliedSend.callback.bind(suppliedSend.owner)
        else if (panelContext.onSendPageDesignRequest) callbacks.onSendPageDesignRequest = panelContext.onSendPageDesignRequest
        if (suppliedRefresh) callbacks.onRefreshPageDesign = suppliedRefresh.callback.bind(suppliedRefresh.owner)
        else callbacks.onRefreshPageDesign = panelContext.onRefreshPageDesign
        panelContext.callbacks = callbacks

        let cleanup
        try {
          cleanup = cleanupOf(mountFeature(root, panelContext))
        } catch (error) {
          throw error
        }
        return () => {
          if (disposed) return
          disposed = true
          cleanup()
        }
      },
    }
  }
}

export const createDesignSystemLoader = createDesignSystemPanelLoader

export default createDesignSystemPanelLoader
