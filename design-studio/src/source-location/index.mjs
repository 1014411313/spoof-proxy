import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const MAX_SELECTOR_LENGTH = 1024
export const MAX_SOURCE_PATH_LENGTH = 4096
export const MAX_SOURCE_LINE = 100_000_000
export const MAX_SOURCE_COLUMN = 100_000_000

const FRAMEWORKS = new Set(['html', 'react', 'vue', 'svelte'])
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]'])
const FRAME_MARKERS = new Set(['preview', 'preview-frame', 'preview_frame', 'preview-frame-source'])

export class SourceLocationError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'SourceLocationError'
    this.code = code
    this.details = Object.freeze({ ...details })
  }
}

function fail(code, message, details) {
  throw new SourceLocationError(code, message, details)
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function ownValue(value, key) {
  if (!isRecord(value)) return undefined
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined
  } catch {
    return undefined
  }
}

function cleanText(value, field, maxLength) {
  if (typeof value !== 'string') fail('invalid-input', `${field} 必须是字符串`, { field })
  const text = value.trim()
  if (!text || text.length > maxLength || /[\u0000-\u001f\u007f]/.test(text)) {
    fail('invalid-input', `${field} 为空、过长或包含控制字符`, { field })
  }
  return text
}

function inside(root, candidate) {
  const relative = path.relative(root, candidate)
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`))
}

function normalizedFramework(input) {
  const explicit = ownValue(input, 'framework')
  if (explicit !== undefined && explicit !== null) {
    if (typeof explicit !== 'string') fail('invalid-framework', 'framework 必须是字符串')
    const framework = explicit.trim().toLowerCase()
    if (framework === 'next' || framework === 'nextjs') return 'react'
    return FRAMEWORKS.has(framework) ? framework : 'unknown'
  }
  if (ownValue(input, '_debugSource') !== undefined || ownValue(input, '__source') !== undefined || ownValue(input, '_owner') !== undefined) return 'react'
  if (ownValue(input, '__svelte_meta') !== undefined || ownValue(input, '$$') !== undefined) return 'svelte'
  if (ownValue(input, '__file') !== undefined || ownValue(input, 'vnode') !== undefined) return 'vue'
  if (typeof ownValue(input, 'selector') === 'string') return 'html'
  return 'unknown'
}

function markerMatches(value) {
  return typeof value === 'string' && FRAME_MARKERS.has(value.trim().toLowerCase())
}

function isPreviewFrame(input, context) {
  if (ownValue(input, 'isPreviewFrame') === true || ownValue(input, 'fromPreviewFrame') === true || ownValue(input, 'isPreview') === true) return true
  if (ownValue(context, 'isPreviewFrame') === true || ownValue(context, 'isPreview') === true) return true
  if (markerMatches(context) || markerMatches(ownValue(context, 'frameRole')) || markerMatches(ownValue(context, 'frameType')) || markerMatches(ownValue(context, 'frameId')) || markerMatches(ownValue(context, 'sourceContext'))) return true
  if (markerMatches(ownValue(input, 'frameRole')) || markerMatches(ownValue(input, 'frameType')) || markerMatches(ownValue(input, 'frameId')) || markerMatches(ownValue(input, 'sourceContext')) || markerMatches(ownValue(input, 'frameContext'))) return true
  for (const value of [ownValue(input, 'context'), ownValue(input, 'frame'), ownValue(input, 'sourceFrame'), ownValue(context, 'frame'), ownValue(context, 'sourceFrame')]) {
    if (markerMatches(value)) return true
    if (isRecord(value)) {
      if (ownValue(value, 'isPreviewFrame') === true) return true
      if (['role', 'name', 'type', 'kind', 'id', 'frameId'].some((key) => markerMatches(ownValue(value, key)))) return true
    }
  }
  return false
}

function addObject(output, value) {
  if (isRecord(value) && !output.includes(value)) output.push(value)
}

function collectCandidates(input, framework, adapted) {
  const candidates = []
  addObject(candidates, adapted)
  addObject(candidates, input)
  for (const key of ['source', 'location', 'loc', 'start', 'element']) addObject(candidates, ownValue(input, key))

  if (framework === 'react') {
    for (const key of ['_debugSource', '__source', '_source', '_owner']) addObject(candidates, ownValue(input, key))
    const owner = ownValue(input, '_owner')
    for (const key of ['_debugSource', '__source', '_source']) addObject(candidates, ownValue(owner, key))
  }
  if (framework === 'vue') {
    for (const key of ['type', 'component', 'vnode', 'instance', 'proxy']) addObject(candidates, ownValue(input, key))
    for (const owner of [...candidates]) {
      addObject(candidates, ownValue(owner, 'type'))
      addObject(candidates, ownValue(owner, 'component'))
      addObject(candidates, ownValue(owner, 'vnode'))
    }
  }
  if (framework === 'svelte') {
    addObject(candidates, ownValue(input, '__svelte_meta'))
    addObject(candidates, ownValue(input, '$$'))
    for (const owner of [...candidates]) {
      addObject(candidates, ownValue(owner, 'loc'))
      addObject(candidates, ownValue(owner, 'location'))
    }
  }
  for (const owner of [...candidates]) {
    addObject(candidates, ownValue(owner, 'loc'))
    addObject(candidates, ownValue(owner, 'location'))
    addObject(candidates, ownValue(owner, 'start'))
    addObject(candidates, ownValue(owner, 'source'))
  }
  for (const owner of [...candidates]) {
    addObject(candidates, ownValue(owner, 'start'))
  }
  return candidates
}

function parseInlineLocation(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  const withColumn = /^(.*):([1-9]\d*):(0|[1-9]\d*)$/.exec(text)
  const match = withColumn ?? /^(.*):([1-9]\d*)$/.exec(text)
  if (!match || !match[1]) return null
  const line = Number(match[2])
  const column = withColumn ? Number(match[3]) : undefined
  if (!Number.isSafeInteger(line) || line > MAX_SOURCE_LINE || (column !== undefined && (!Number.isSafeInteger(column) || column > MAX_SOURCE_COLUMN))) return null
  return { file: match[1], line, column }
}

function candidatePath(candidate) {
  if (typeof candidate === 'string') return parseInlineLocation(candidate)?.file ?? candidate
  if (!isRecord(candidate)) return null
  for (const key of ['file', 'fileName', 'filename', 'sourcePath', 'path', '__file', 'url', 'src']) {
    const value = ownValue(candidate, key)
    if (typeof value === 'string' && value.trim()) return value
  }
  const source = ownValue(candidate, 'source')
  if (typeof source === 'string' && /(?:\/|\\|\.[a-z\d]{1,8}(?:[?#:]|$)|^(?:file|webpack|vite|https?):\/\/)/i.test(source.trim())) return source
  return null
}

function firstValue(candidates, keys) {
  for (const candidate of candidates) {
    for (const key of keys) {
      const value = ownValue(candidate, key)
      if (value !== undefined && value !== null) return value
    }
  }
  return undefined
}

function normalizeLine(value) {
  if (value === undefined || value === null) return undefined
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_SOURCE_LINE) fail('invalid-line', '源码行号必须是有效的正整数', { field: 'line' })
  return value
}

function normalizeColumn(value) {
  if (value === undefined || value === null) return undefined
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_SOURCE_COLUMN) fail('invalid-column', '源码列号必须是有效的非负整数', { field: 'column' })
  return value
}

function localUrlPath(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    fail('invalid-source-path', '源码 URL 格式无效', { field: 'path' })
  }
  if (!LOCAL_HOSTS.has(url.hostname.toLowerCase())) fail('outside-workspace', '源码 URL 必须指向当前本机工作区', { field: 'path' })
  let pathname
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    fail('invalid-source-path', '源码 URL 包含无效编码', { field: 'path' })
  }
  if (pathname.startsWith('/@fs/')) return { value: pathname.slice('/@fs'.length), absolute: true }
  return { value: pathname.replace(/^\/+/, ''), absolute: false }
}

function virtualModulePath(value) {
  const match = /^(?:webpack(?:-internal)?|vite|turbopack):\/\/(.*)$/i.exec(value)
  if (!match) return null
  let remainder = match[1]
  while (remainder.startsWith('/')) remainder = remainder.slice(1)
  if (!remainder) return null
  const firstSlash = remainder.indexOf('/')
  if (firstSlash > 0) {
    const first = remainder.slice(0, firstSlash)
    if (first !== '.' && !/^[a-z]:$/i.test(first)) remainder = remainder.slice(firstSlash + 1)
  }
  return { value: remainder.replace(/^\.\//, ''), absolute: false }
}

function sourcePathInput(rawValue) {
  if (typeof rawValue !== 'string') fail('invalid-source-path', '源码路径必须是字符串', { field: 'path' })
  let value = rawValue.trim()
  if (!value || value.length > MAX_SOURCE_PATH_LENGTH || value.includes('\0')) {
    fail('invalid-source-path', '源码路径为空、过长或包含 NUL 字符', { field: 'path' })
  }
  if (/^<.*>$/.test(value) || /^(?:node:|data:|blob:|javascript:|devtools:|chrome-extension:)/i.test(value)) return null
  if (/^file:\/\//i.test(value)) {
    try {
      return { value: fileURLToPath(new URL(value)), absolute: true }
    } catch {
      fail('invalid-source-path', 'file URL 格式无效', { field: 'path' })
    }
  }
  const virtual = virtualModulePath(value)
  if (virtual) return virtual
  if (/^https?:\/\//i.test(value)) return localUrlPath(value)
  if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/^[a-z]:[\\/]/i.test(value)) return null

  value = value.split(/[?#]/, 1)[0]
  if (!value) return null
  if (value.includes('%')) {
    try {
      value = decodeURIComponent(value)
    } catch {
      fail('invalid-source-path', '源码路径包含无效 URL 编码', { field: 'path' })
    }
  }
  if (value.startsWith('/@fs/')) return { value: value.slice('/@fs'.length), absolute: true }
  return { value, absolute: path.isAbsolute(value) }
}

function ignoredWorkspacePath(relativePath, absolutePath) {
  const segments = relativePath.split('/').filter(Boolean)
  if (segments.some((segment) => segment.toLowerCase() === 'node_modules')) return true
  if (segments.some((segment) => /^(?:chunk|chunks)$/i.test(segment))) return true
  const basename = path.basename(absolutePath).toLowerCase()
  if (/^(?:chunk|chunks?)(?:[-_.].*)?\.(?:[cm]?js|map)$/i.test(basename)) return true
  if (/^[^/]+\.chunk\.(?:[cm]?js|map)$/i.test(basename)) return true
  if (/^(?:webpack|vite)\/(?:bootstrap|runtime)(?:\/|$)/i.test(relativePath)) return true
  return false
}

function resolveSourcePath(rawValue, workspaceRoot, cwd, pathAdapter, canonicalWorkspaceRoot) {
  const parsed = sourcePathInput(rawValue)
  if (!parsed) return null
  let candidate = path.resolve(parsed.absolute ? parsed.value : cwd, ...(parsed.absolute ? [] : [parsed.value]))
  if (!inside(workspaceRoot, candidate)) fail('outside-workspace', '源码路径必须位于当前工作区内', { field: 'path' })

  if (pathAdapter) {
    let realCandidate
    try {
      realCandidate = pathAdapter.realpath(candidate)
    } catch {
      fail('source-path-unresolvable', '源码路径无法在工作区内解析', { field: 'path' })
    }
    if (typeof realCandidate !== 'string' || !realCandidate.trim()) {
      fail('source-path-unresolvable', '路径 adapter 没有返回有效的真实路径', { field: 'path' })
    }
    candidate = path.resolve(realCandidate)
    if (!inside(canonicalWorkspaceRoot, candidate)) fail('outside-workspace', '源码路径经符号链接解析后越过当前工作区', { field: 'path' })
  }

  const relativePath = path.relative(canonicalWorkspaceRoot, candidate).split(path.sep).join('/')
  if (!relativePath || ignoredWorkspacePath(relativePath, candidate)) return null
  return { file: candidate, relativePath }
}

function selectorFrom(input, candidates) {
  let value = firstValue(candidates, ['selector'])
  if (value === undefined) {
    const element = ownValue(input, 'element')
    value = ownValue(element, 'selector')
  }
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') fail('invalid-selector', 'CSS selector 必须是字符串', { field: 'selector' })
  const selector = value.trim()
  if (!selector || selector.length > MAX_SELECTOR_LENGTH || /[\u0000-\u001f\u007f]/.test(selector)) {
    fail('invalid-selector', 'CSS selector 为空、过长或包含控制字符', { field: 'selector' })
  }
  return selector
}

function sourceCoordinates(candidates) {
  const positions = [...candidates]
  for (const candidate of [...candidates]) {
    addObject(positions, ownValue(candidate, 'loc'))
    addObject(positions, ownValue(candidate, 'location'))
    addObject(positions, ownValue(candidate, 'start'))
  }
  const directLine = firstValue(positions, ['line', 'lineNumber', 'startLine'])
  const directColumn = firstValue(positions, ['column', 'columnNumber', 'startColumn'])
  const nestedPosition = positions.find((candidate) => ownValue(candidate, 'line') !== undefined || ownValue(candidate, 'lineNumber') !== undefined)
  const inline = positions
    .flatMap((candidate) => [ownValue(candidate, 'loc'), ownValue(candidate, 'location')])
    .map(parseInlineLocation)
    .find(Boolean)
  const line = normalizeLine(directLine === undefined ? (nestedPosition ? firstValue([nestedPosition], ['line', 'lineNumber']) : inline?.line) : directLine)
  const column = normalizeColumn(directColumn === undefined ? (nestedPosition ? firstValue([nestedPosition], ['column', 'columnNumber']) : inline?.column) : directColumn)
  return { line, column: line === undefined ? undefined : column }
}

function locationObjects(input, framework, adapted) {
  const candidates = collectCandidates(input, framework, adapted)
  const selector = selectorFrom(input, candidates)
  let rawPath
  for (const candidate of candidates) {
    rawPath = candidatePath(candidate)
    if (rawPath !== null && rawPath !== undefined) break
  }
  const inline = candidates
    .flatMap((candidate) => [ownValue(candidate, 'loc'), ownValue(candidate, 'location')])
    .map(parseInlineLocation)
    .find(Boolean)
  if ((rawPath === undefined || rawPath === null) && inline) rawPath = inline.file
  const coordinates = sourceCoordinates(candidates)
  if (coordinates.line === undefined && inline) coordinates.line = inline.line
  if (coordinates.column === undefined && coordinates.line !== undefined && inline) coordinates.column = inline.column
  return { candidates, selector, rawPath, ...coordinates }
}

export function createSourceLocationResolver(options = {}) {
  if (!isRecord(options)) fail('invalid-options', 'resolver options 必须是对象')
  const rootInput = cleanText(ownValue(options, 'workspaceRoot'), 'workspaceRoot', MAX_SOURCE_PATH_LENGTH)
  const workspaceRoot = path.resolve(rootInput)
  const cwdInput = ownValue(options, 'cwd')
  const cwd = cwdInput === undefined ? workspaceRoot : path.resolve(cleanText(cwdInput, 'cwd', MAX_SOURCE_PATH_LENGTH))
  const adapters = ownValue(options, 'adapters') ?? {}
  if (!isRecord(adapters)) fail('invalid-adapters', 'adapters 必须是对象')
  const pathAdapter = ownValue(options, 'pathAdapter') ?? null
  if (pathAdapter !== null && (!isRecord(pathAdapter) || typeof ownValue(pathAdapter, 'realpath') !== 'function')) {
    fail('invalid-path-adapter', 'pathAdapter 必须提供同步 realpath(path) 方法')
  }

  let canonicalWorkspaceRoot = workspaceRoot
  if (pathAdapter) {
    let realRoot
    try {
      realRoot = pathAdapter.realpath(workspaceRoot)
    } catch {
      fail('workspace-root-unresolvable', '工作区根路径无法解析', { field: 'workspaceRoot' })
    }
    if (typeof realRoot !== 'string' || !realRoot.trim()) fail('workspace-root-unresolvable', '路径 adapter 没有返回有效的工作区根路径', { field: 'workspaceRoot' })
    canonicalWorkspaceRoot = path.resolve(realRoot)
  }

  return Object.freeze({
    resolve(input, context = undefined) {
      if (!isRecord(input)) fail('invalid-input', '源码定位输入必须是对象')
      if (isPreviewFrame(input, context)) return null
      const framework = normalizedFramework(input)
      const adapter = ownValue(adapters, framework)
      let adapted = null
      if (adapter !== undefined) {
        if (typeof adapter !== 'function') fail('invalid-adapter', `adapters.${framework} 必须是函数`, { framework })
        try {
          adapted = adapter(input, Object.freeze({ framework, workspaceRoot: canonicalWorkspaceRoot }))
        } catch {
          fail('adapter-failed', `adapters.${framework} 执行失败`, { framework })
        }
        if (adapted !== null && adapted !== undefined && !isRecord(adapted)) {
          fail('invalid-adapter-result', `adapters.${framework} 必须返回对象或 null`, { framework })
        }
      }

      const location = locationObjects(input, framework, adapted)
      let resolvedPath = null
      if (location.rawPath !== undefined && location.rawPath !== null) {
        resolvedPath = resolveSourcePath(location.rawPath, workspaceRoot, cwd, pathAdapter, canonicalWorkspaceRoot)
        if (!resolvedPath) return null
      }
      if (!resolvedPath && !location.selector) return null
      const result = {
        kind: 'source-location',
        framework,
        ...(location.selector ? { selector: location.selector } : {}),
        ...(resolvedPath ? { file: resolvedPath.file, relativePath: resolvedPath.relativePath } : {}),
        ...(resolvedPath && location.line !== undefined ? { line: location.line } : {}),
        ...(resolvedPath && location.column !== undefined ? { column: location.column } : {}),
      }
      return Object.freeze(result)
    },
  })
}

export function normalizeSourceLocation(input, options = {}, context = undefined) {
  return createSourceLocationResolver(options).resolve(input, context)
}
