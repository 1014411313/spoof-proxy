const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

export const PROJECT_DETECT_SCHEMA_VERSION = 1

export const PROJECT_DETECT_LIMITS = Object.freeze({
  maxFiles: 12000,
  maxPathLength: 512,
  maxReadableFiles: 24,
  maxTextBytes: 512 * 1024,
  maxTotalTextBytes: 4 * 1024 * 1024,
  maxEvidence: 32,
})

const TARGET_ORDER = Object.freeze([
  'react',
  'vue',
  'next',
  'svelte',
  'astro',
  'angular',
  'flutter',
  'uniapp',
  'taro',
  'weapp',
  'lvgl',
  'qml',
  'html',
])

const TARGETS = [
  {
    id: 'react',
    label: 'React',
    platform: 'web',
    language: 'TypeScript / JSX',
    edit: { mode: 'handoff-plan', suggestion: '按页面、路由和共用组件生成改造交接建议；由调用方负责写回源码。' },
    preview: { mode: 'local-web', availability: 'conditional', suggestion: '使用调用方已经提供的本机开发服务器或静态入口预览。', requires: ['本机预览 URL 或静态 HTML 入口'] },
    limitations: ['只根据安全文件清单判断构建配置；开发服务器由调用方管理。'],
  },
  {
    id: 'vue',
    label: 'Vue',
    platform: 'web',
    language: 'TypeScript / Vue SFC',
    edit: { mode: 'handoff-plan', suggestion: '按 Vue 页面、路由和共用组件生成改造交接建议；由调用方负责写回源码。' },
    preview: { mode: 'local-web', availability: 'conditional', suggestion: '使用调用方已经提供的本机开发服务器或静态入口预览。', requires: ['本机预览 URL 或静态 HTML 入口'] },
    limitations: ['无法仅凭清单区分 Vue 2、Vue 3 或具体构建器。'],
  },
  {
    id: 'next',
    label: 'Next.js',
    platform: 'web',
    language: 'TypeScript / React',
    edit: { mode: 'handoff-plan', suggestion: '按 App Router 或 Pages Router 的页面边界生成改造交接建议；由调用方负责写回源码。' },
    preview: { mode: 'local-web', availability: 'conditional', suggestion: '使用调用方已经提供的本机 Next.js 开发服务器 URL 预览。', requires: ['本机预览 URL'] },
    limitations: ['未执行 Next.js 配置、路由或服务器代码；无法保证服务端数据在预览时可用。'],
  },
  {
    id: 'svelte',
    label: 'Svelte',
    platform: 'web',
    language: 'TypeScript / Svelte',
    edit: { mode: 'handoff-plan', suggestion: '按 Svelte 页面和组件边界生成改造交接建议；由调用方负责写回源码。' },
    preview: { mode: 'local-web', availability: 'conditional', suggestion: '使用调用方已经提供的本机开发服务器或静态入口预览。', requires: ['本机预览 URL 或静态 HTML 入口'] },
    limitations: ['无法仅凭清单区分 Svelte、SvelteKit 或其适配器。'],
  },
  {
    id: 'astro',
    label: 'Astro',
    platform: 'web',
    language: 'TypeScript / Astro',
    edit: { mode: 'handoff-plan', suggestion: '按 Astro 页面、布局和 islands 组件边界生成改造交接建议；由调用方负责写回源码。' },
    preview: { mode: 'local-web', availability: 'conditional', suggestion: '使用调用方已经提供的本机 Astro 开发服务器 URL 预览。', requires: ['本机预览 URL'] },
    limitations: ['未执行内容集合、集成插件或服务端渲染逻辑；预览依赖调用方提供的运行态。'],
  },
  {
    id: 'angular',
    label: 'Angular',
    platform: 'web',
    language: 'TypeScript / Angular templates',
    edit: { mode: 'handoff-plan', suggestion: '按 Angular 组件、路由和模块边界生成改造交接建议；由调用方负责写回源码。' },
    preview: { mode: 'local-web', availability: 'conditional', suggestion: '使用调用方已经提供的本机 Angular 开发服务器 URL 预览。', requires: ['本机预览 URL'] },
    limitations: ['未执行 Angular 编译器、路由守卫或运行时依赖检查。'],
  },
  {
    id: 'flutter',
    label: 'Flutter',
    platform: 'mobile',
    language: 'Dart',
    edit: { mode: 'handoff-plan', suggestion: '按 Flutter screens、widgets 和主题边界生成改造交接建议；由调用方负责写回 Dart 源码。' },
    preview: { mode: 'flutter-web-or-screenshot', availability: 'conditional', suggestion: '优先使用调用方提供的 Flutter Web 本机 URL；没有 Web 端时使用模拟器或真机截图。', requires: ['Flutter Web 本机 URL，或模拟器/真机截图'] },
    limitations: ['pubspec 只能证明工程声明，不能证明本机安装了 Flutter SDK 或启用了 Web。'],
  },
  {
    id: 'uniapp',
    label: 'uni-app',
    platform: 'mini-program',
    language: 'Vue / JavaScript / TypeScript',
    edit: { mode: 'handoff-plan', suggestion: '按 pages.json、页面和共用组件生成 uni-app 改造交接建议；由调用方负责写回源码。' },
    preview: { mode: 'h5-or-mini-program-devtools', availability: 'conditional', suggestion: 'H5 使用调用方提供的本机 URL；原生小程序使用开发者工具或设备截图。', requires: ['H5 本机 URL，或小程序开发者工具/设备截图'] },
    limitations: ['未判断 HBuilderX、H5 或具体小程序平台的可用运行时；原生预览不在本模块内启动。'],
  },
  {
    id: 'taro',
    label: 'Taro',
    platform: 'mini-program',
    language: 'React / Vue / TypeScript',
    edit: { mode: 'handoff-plan', suggestion: '按 Taro 页面配置和跨端组件边界生成改造交接建议；由调用方负责写回源码。' },
    preview: { mode: 'h5-or-mini-program-devtools', availability: 'conditional', suggestion: 'H5 使用调用方提供的本机 URL；目标小程序使用对应开发者工具或设备截图。', requires: ['H5 本机 URL，或目标小程序开发者工具/设备截图'] },
    limitations: ['未推断 Taro 的目标端、编译器版本或运行时插件；跨端差异需要调用方验收。'],
  },
  {
    id: 'weapp',
    label: '微信原生小程序',
    platform: 'mini-program',
    language: 'WXML / WXSS / JavaScript',
    edit: { mode: 'handoff-plan', suggestion: '按 app.json、页面 WXML/WXSS 和组件边界生成改造交接建议；由调用方负责写回源码。' },
    preview: { mode: 'wechat-devtools-or-screenshot', availability: 'manual', suggestion: '使用微信开发者工具或设备截图验收；本模块不在浏览器中运行 WXML。', requires: ['微信开发者工具画面或设备截图'] },
    limitations: ['WXML/WXSS 不由本模块执行；无法仅凭文件清单完成浏览器像素预览。'],
  },
  {
    id: 'lvgl',
    label: 'LVGL',
    platform: 'embedded',
    language: 'C',
    edit: { mode: 'handoff-plan', suggestion: '按 LVGL 屏幕、控件状态和 C 源文件边界生成改造交接建议；由调用方负责写回源码。' },
    preview: { mode: 'embedded-renderer-or-screenshot', availability: 'conditional', suggestion: '使用调用方提供的 LVGL 渲染器、模拟器或设备截图验收。', requires: ['外部 LVGL 渲染结果或设备截图'] },
    limitations: ['未编译 C 工程，无法证明工具链、屏幕驱动、颜色深度或字体资源可用。'],
  },
  {
    id: 'qml',
    label: 'Qt Quick / QML',
    platform: 'embedded',
    language: 'QML / JavaScript / C++',
    edit: { mode: 'handoff-plan', suggestion: '按 QML 页面、组件和状态边界生成改造交接建议；由调用方负责写回源码。' },
    preview: { mode: 'qt-renderer-or-screenshot', availability: 'conditional', suggestion: '使用调用方提供的 Qt/QML 渲染结果、模拟器或设备截图验收。', requires: ['外部 Qt/QML 渲染结果或设备截图'] },
    limitations: ['未执行 Qt 构建或 QML 引擎；无法证明 Qt 版本、插件或目标设备可用。'],
  },
  {
    id: 'html',
    label: '纯 HTML',
    platform: 'web',
    language: 'HTML / CSS / JavaScript',
    edit: { mode: 'handoff-plan', suggestion: '按 HTML 页面和静态资源边界生成改造交接建议；由调用方负责写回源码。' },
    preview: { mode: 'local-web', availability: 'conditional', suggestion: '使用调用方提供的本机静态页面 URL 或安全文件预览。', requires: ['本机预览 URL 或安全 HTML 入口'] },
    limitations: ['没有发现受支持的框架配置，结果只代表静态 HTML 入口。'],
  },
]

const TARGET_BY_ID = new Map(TARGETS.map((target) => [target.id, target]))
export const PROJECT_TARGETS = Object.freeze(TARGETS.map((target) => Object.freeze({
  id: target.id,
  label: target.label,
  platform: target.platform,
  language: target.language,
})))
export const PROJECT_TARGET_IDS = Object.freeze(TARGET_ORDER.slice())

export const PROJECT_DETECT_LIMIT_MODEL = Object.freeze({
  schemaVersion: PROJECT_DETECT_SCHEMA_VERSION,
  maxFiles: PROJECT_DETECT_LIMITS.maxFiles,
  maxPathLength: PROJECT_DETECT_LIMITS.maxPathLength,
  maxReadableFiles: PROJECT_DETECT_LIMITS.maxReadableFiles,
  maxTextBytes: PROJECT_DETECT_LIMITS.maxTextBytes,
  maxTotalTextBytes: PROJECT_DETECT_LIMITS.maxTotalTextBytes,
  maxEvidence: PROJECT_DETECT_LIMITS.maxEvidence,
  hiddenPaths: 'excluded',
  generatedDirectories: 'excluded',
  commandExecution: 'never',
  networkAccess: 'never',
  loginCookies: 'never',
  fileWrites: 'never',
  adapterMustEnforceWorkspaceAndSymlinkBoundary: true,
})

const HIDDEN_SEGMENT = /^\./
const SENSITIVE_NAME = /^(?:\.env(?:\..*)?|credentials?(?:\.[^/]*)?|secrets?(?:\.[^/]*)?|id_(?:rsa|ed25519|ecdsa)|known_hosts|authorized_keys|npmrc|netrc|pypirc|htpasswd)$/i
const PRIVATE_KEY_EXTENSION = /\.(?:pem|key|p12|pfx|der)$/i
const GENERATED_DIRECTORY = /^(?:node_modules|dist|build|out|coverage|\.next|\.nuxt|\.output|\.svelte-kit|\.astro|\.cache|\.turbo|vendor|exports|refs|handoff|drafts)$/i
const SAFE_PACKAGE_FILE = /(?:^|\/)package\.json$/i
const SAFE_CONFIG_FILE = /(?:^|\/)(?:pubspec\.yaml|package\.json|manifest\.json|pages\.json|project\.config\.json|app\.json|angular\.json|next\.config\.(?:js|mjs|cjs|ts)|svelte\.config\.(?:js|mjs|cjs|ts)|astro\.config\.(?:js|mjs|cjs|ts)|vite\.config\.(?:js|mjs|cjs|ts)|CMakeLists\.txt|[^/]+\.pro|[^/]+\.qmlproject|qmldir|lv_version\.h|lv_conf\.h)$/i
const CONFIG_BASENAME = /(?:^|\/)(?:pubspec\.yaml|package\.json|manifest\.json|pages\.json|project\.config\.json|app\.json|angular\.json|next\.config\.(?:js|mjs|cjs|ts)|svelte\.config\.(?:js|mjs|cjs|ts)|astro\.config\.(?:js|mjs|cjs|ts)|vite\.config\.(?:js|mjs|cjs|ts)|CMakeLists\.txt|[^/]+\.pro|[^/]+\.qmlproject|qmldir|lv_version\.h|lv_conf\.h)$/i
const MAX_PACKAGE_FILES = 8
const MAX_CONFIG_FILES = PROJECT_DETECT_LIMITS.maxReadableFiles

const BASE_LIMITATIONS = Object.freeze([
  Object.freeze({ code: 'adapter-only', severity: 'info', message: '只使用 adapter 提供的安全相对文件清单和白名单配置文本。' }),
  Object.freeze({ code: 'adapter-boundary', severity: 'warning', message: 'adapter 必须在自身实现中限制到授权工作区，并在列举和读取时拒绝软链接越界。' }),
  Object.freeze({ code: 'no-command-execution', severity: 'blocking', message: '不执行脚本、构建、开发服务器或任何命令。' }),
  Object.freeze({ code: 'no-network', severity: 'blocking', message: '不发起网络请求，不访问远端服务。' }),
  Object.freeze({ code: 'no-login-cookie', severity: 'blocking', message: '不读取、携带或返回登录 Cookie、Authorization 或其它会话凭据。' }),
  Object.freeze({ code: 'hidden-paths-excluded', severity: 'blocking', message: '隐藏目录、敏感文件和生成目录不会被读取或作为检测证据。' }),
  Object.freeze({ code: 'no-write', severity: 'blocking', message: '只返回检测与建议，不修改项目文件。' }),
])

function freezeArray(items) {
  return Object.freeze(items.slice())
}

function freezeRecord(record) {
  return Object.freeze({ ...record })
}

function trimErrorCode(error) {
  const code = error && typeof error === 'object' && typeof error.code === 'string' ? error.code : ''
  return code.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 48) || 'adapter-error'
}

function isSensitiveSegment(segment) {
  return HIDDEN_SEGMENT.test(segment) || SENSITIVE_NAME.test(segment) || PRIVATE_KEY_EXTENSION.test(segment)
}

function normalizeRelativePath(value) {
  if (typeof value !== 'string' || !value || value.length > PROJECT_DETECT_LIMITS.maxPathLength || value.includes('\0')) return { path: '', reason: 'invalid' }
  const raw = value.replace(/\\/g, '/')
  if (raw.startsWith('/') || /^[A-Za-z]:\//.test(raw)) return { path: '', reason: 'absolute' }
  const parts = raw.split('/')
  const clean = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') return { path: '', reason: 'traversal' }
    if (part.includes(':')) return { path: '', reason: 'invalid' }
    if (isSensitiveSegment(part)) return { path: '', reason: 'sensitive' }
    if (GENERATED_DIRECTORY.test(part)) return { path: '', reason: 'generated' }
    clean.push(part)
  }
  return clean.length ? { path: clean.join('/'), reason: '' } : { path: '', reason: 'invalid' }
}

function normalizeScope(value) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string' || !value.trim() || value.length > PROJECT_DETECT_LIMITS.maxPathLength || value.includes('\0')) return null
  const raw = value.trim().replace(/\\/g, '/')
  const parts = raw.split('/').filter(Boolean)
  if (parts.some((part) => part === '..' || part.includes(':') || isSensitiveSegment(part) || GENERATED_DIRECTORY.test(part))) return null
  return raw
}

function filePathOf(entry) {
  if (typeof entry === 'string') return entry
  if (!plainObject(entry)) return ''
  if (typeof entry.path === 'string') return entry.path
  if (typeof entry.relativePath === 'string') return entry.relativePath
  if (typeof entry.name === 'string') return entry.name
  return ''
}

function isDirectoryEntry(entry) {
  if (!plainObject(entry)) return false
  if (entry.type === 'directory' || entry.type === 'dir') return true
  if (entry.isDirectory === true) return true
  return false
}

function isSymlinkEntry(entry) {
  return plainObject(entry) && (entry.type === 'symlink' || entry.type === 'link' || entry.isSymbolicLink === true || entry.symlink === true)
}

function normalizeFileEntries(value, maxFiles = PROJECT_DETECT_LIMITS.maxFiles) {
  const rawFiles = Array.isArray(value) ? value : plainObject(value) && Array.isArray(value.files) ? value.files : null
  if (!rawFiles) return { files: [], meta: { returned: 0, accepted: 0, excluded: { hidden: 0, sensitive: 0, generated: 0, invalid: 0, directories: 0 }, truncated: false, invalidList: true } }
  const files = []
  const seen = new Set()
  const excluded = { hidden: 0, sensitive: 0, generated: 0, invalid: 0, directories: 0 }
  let truncated = (plainObject(value) && value.truncated === true) || rawFiles.length > maxFiles
  for (let index = 0; index < Math.min(rawFiles.length, maxFiles); index++) {
    const entry = rawFiles[index]
    if (isSymlinkEntry(entry)) {
      excluded.invalid++
      continue
    }
    if (isDirectoryEntry(entry)) {
      excluded.directories++
      continue
    }
    if (plainObject(entry) && (entry.hidden === true || entry.sensitive === true)) {
      if (entry.sensitive === true) excluded.sensitive++
      else excluded.hidden++
      continue
    }
    const normalized = normalizeRelativePath(filePathOf(entry))
    if (!normalized.path) {
      excluded[normalized.reason === 'sensitive' ? 'sensitive' : normalized.reason === 'generated' ? 'generated' : 'invalid']++
      continue
    }
    if (seen.has(normalized.path)) continue
    seen.add(normalized.path)
    files.push(normalized.path)
  }
  files.sort((left, right) => left.localeCompare(right))
  return { files, meta: { returned: rawFiles.length, accepted: files.length, excluded, truncated, invalidList: false } }
}

function parentPath(value) {
  const index = value.lastIndexOf('/')
  return index < 0 ? '' : value.slice(0, index)
}

function baseName(value) {
  const index = value.lastIndexOf('/')
  return index < 0 ? value : value.slice(index + 1)
}

function fileDepth(value) {
  return value ? value.split('/').length : 0
}

function hasFile(files, pattern) {
  return files.some((file) => pattern.test(file))
}

function pairInDirectory(files, leftName, rightName) {
  const left = new Set(files.filter((file) => baseName(file).toLowerCase() === leftName.toLowerCase()).map(parentPath))
  return files.some((file) => baseName(file).toLowerCase() === rightName.toLowerCase() && left.has(parentPath(file)))
}

function normalizeText(value) {
  if (typeof value === 'string') return value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (value instanceof Uint8Array && value.byteLength <= PROJECT_DETECT_LIMITS.maxTextBytes) {
    try { return new TextDecoder().decode(value) } catch { return null }
  }
  return null
}

function textBytes(value) {
  if (typeof value !== 'string') return Number.NaN
  return new TextEncoder().encode(value).byteLength
}

function contentFromEntries(entries) {
  const contents = new Map()
  let totalBytes = 0
  const maxEntries = Math.min(entries?.length || 0, PROJECT_DETECT_LIMITS.maxFiles)
  for (let index = 0; index < maxEntries; index++) {
    if (contents.size >= PROJECT_DETECT_LIMITS.maxReadableFiles) break
    const entry = entries[index]
    if (!plainObject(entry) || isSymlinkEntry(entry) || typeof entry.content !== 'string' || entry.content.length > PROJECT_DETECT_LIMITS.maxTextBytes) continue
    const normalized = normalizeRelativePath(filePathOf(entry))
    if (!normalized.path || !SAFE_CONFIG_FILE.test(normalized.path) || contents.has(normalized.path)) continue
    const bytes = textBytes(entry.content)
    if (bytes > PROJECT_DETECT_LIMITS.maxTextBytes || totalBytes + bytes > PROJECT_DETECT_LIMITS.maxTotalTextBytes) continue
    contents.set(normalized.path, normalizeText(entry.content))
    totalBytes += bytes
  }
  return contents
}

function safeContentPath(file) {
  return SAFE_CONFIG_FILE.test(file) && !file.split('/').some((part) => isSensitiveSegment(part))
}

function dependenciesOf(pkg) {
  const dependencies = new Set()
  if (!plainObject(pkg)) return dependencies
  for (const group of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'resolutions']) {
    const values = pkg[group]
    if (!plainObject(values)) continue
    for (const [name, version] of Object.entries(values)) if (typeof version === 'string' && version.trim()) dependencies.add(name)
  }
  return dependencies
}

function parsePackage(value) {
  if (plainObject(value)) return { package: value, invalid: false }
  if (typeof value !== 'string' || !value.trim()) return { package: null, invalid: true }
  try {
    const parsed = JSON.parse(value)
    return plainObject(parsed) ? { package: parsed, invalid: false } : { package: null, invalid: true }
  } catch {
    return { package: null, invalid: true }
  }
}

function stripYamlComment(line) {
  let quote = ''
  for (let index = 0; index < line.length; index++) {
    const char = line[index]
    if (quote) {
      if (char === '\\' && quote === '"') index++
      else if (char === quote) quote = ''
    } else if (char === "'" || char === '"') quote = char
    else if (char === '#') return line.slice(0, index)
  }
  return line
}

function hasFlutterSdk(value) {
  if (typeof value !== 'string') return false
  let section = ''
  let dependencyIndent = -1
  let flutterDependency = false
  for (const raw of value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = stripYamlComment(raw).replace(/[ \t]+$/, '')
    if (!line.trim()) continue
    const body = line.trimStart()
    const indent = line.length - body.length
    if (indent === 0) {
      const heading = /^([A-Za-z_][\w-]*)[ \t]*:[ \t]*(.*)$/.exec(body)
      section = heading?.[1] || ''
      dependencyIndent = -1
      flutterDependency = false
      continue
    }
    if (!['dependencies', 'dev_dependencies', 'dependency_overrides'].includes(section)) continue
    if (dependencyIndent < 0) dependencyIndent = indent
    if (indent < dependencyIndent) {
      section = ''
      flutterDependency = false
      continue
    }
    if (indent === dependencyIndent) {
      const entry = /^([A-Za-z0-9_-]+)[ \t]*:[ \t]*(.*)$/.exec(body)
      flutterDependency = entry?.[1] === 'flutter'
      const rest = entry?.[2] || ''
      if (flutterDependency && /(?:^|[{,])[ \t]*sdk[ \t]*:[ \t]*['"]?flutter['"]?(?:[ \t]*[,}]|$)/.test(rest)) return true
      continue
    }
    if (flutterDependency && /^sdk[ \t]*:[ \t]*['"]?flutter['"]?[ \t]*$/.test(body)) return true
  }
  return false
}

function flutterName(value) {
  if (typeof value !== 'string') return null
  const match = /^(?:name)[ \t]*:[ \t]*([^#\r\n]+)/m.exec(value)
  const name = match?.[1]?.trim().replace(/^['"]|['"]$/g, '')
  return name && /^[A-Za-z0-9_.-]{1,120}$/.test(name) ? name : null
}

function cleanProjectName(value) {
  if (typeof value !== 'string') return null
  const name = value.trim().replace(/[\r\n\t]+/g, ' ')
  return name && name.length <= 120 ? name : null
}

function createCandidate() {
  return { score: 0, evidence: [], details: [] }
}

function addCandidate(candidates, id, score, path, message, kind = 'marker') {
  if (!TARGET_BY_ID.has(id)) return
  const candidate = candidates.get(id) || createCandidate()
  candidate.score = Math.max(candidate.score, score)
  const evidence = `${path}: ${message}`
  if (!candidate.evidence.includes(evidence) && candidate.evidence.length < PROJECT_DETECT_LIMITS.maxEvidence) {
    candidate.evidence.push(evidence)
    candidate.details.push({ path, kind, message })
  }
  candidates.set(id, candidate)
}

function removeCandidates(candidates, ids) {
  for (const id of ids) candidates.delete(id)
}

function packageRecords(files, contents) {
  const records = []
  for (const file of files.filter((item) => SAFE_PACKAGE_FILE.test(item)).sort((a, b) => fileDepth(a) - fileDepth(b) || a.localeCompare(b)).slice(0, MAX_PACKAGE_FILES)) {
    const source = contents.get(file)
    if (source === undefined) continue
    const parsed = parsePackage(source)
    records.push({ path: file, package: parsed.package, invalid: parsed.invalid })
  }
  return records
}

function detectPackageSignals(candidates, records) {
  let invalid = false
  let name = null
  for (const record of records) {
    if (record.invalid) {
      invalid = true
      continue
    }
    const pkg = record.package
    if (!name && record.path.split('/').length <= 1) name = cleanProjectName(pkg.name)
    const deps = dependenciesOf(pkg)
    if (deps.has('@dcloudio/uni-app')) addCandidate(candidates, 'uniapp', 110, record.path, 'uni-app 依赖', 'dependency')
    if (deps.has('@tarojs/taro') || deps.has('@tarojs/cli') || deps.has('@tarojs/components')) addCandidate(candidates, 'taro', 110, record.path, 'Taro 依赖', 'dependency')
    if (deps.has('next')) addCandidate(candidates, 'next', 110, record.path, 'Next.js 依赖', 'dependency')
    if (deps.has('astro')) addCandidate(candidates, 'astro', 110, record.path, 'Astro 依赖', 'dependency')
    if (deps.has('@sveltejs/kit') || deps.has('svelte')) addCandidate(candidates, 'svelte', 105, record.path, 'Svelte 依赖', 'dependency')
    if (deps.has('@angular/core') || deps.has('@angular/cli')) addCandidate(candidates, 'angular', 110, record.path, 'Angular 依赖', 'dependency')
    if (deps.has('vue')) addCandidate(candidates, 'vue', 100, record.path, 'Vue 依赖', 'dependency')
    if (deps.has('react') && !deps.has('react-native')) addCandidate(candidates, 'react', 100, record.path, 'React 依赖', 'dependency')
  }
  return { invalid, name }
}

function detectFileSignals(candidates, files, contents) {
  const hasManifestPair = pairInDirectory(files, 'manifest.json', 'pages.json')
  if (hasManifestPair) addCandidate(candidates, 'uniapp', 105, files.find((file) => baseName(file).toLowerCase() === 'manifest.json') || 'manifest.json', 'manifest.json 与 pages.json', 'manifest')

  const hasWeappPair = pairInDirectory(files, 'project.config.json', 'app.json')
  const weappConfig = files.find((file) => baseName(file).toLowerCase() === 'project.config.json' && contents.has(file))
  let nestedWeappRoot = ''
  if (weappConfig) {
    try {
      const config = JSON.parse(contents.get(weappConfig))
      const root = typeof config.miniprogramRoot === 'string' ? config.miniprogramRoot.trim().replaceAll(String.fromCharCode(92), '/').replace(/^\.\//, '').replace(/\/+$/, '') : ''
      if (root && !root.split('/').some((part) => part.startsWith('.') || part === '..')) nestedWeappRoot = root
    } catch {}
  }
  const configDir = weappConfig ? parentPath(weappConfig) : ''
  const nestedWeappPair = !!nestedWeappRoot && files.includes([configDir, nestedWeappRoot, 'app.json'].filter(Boolean).join('/'))
  if (hasWeappPair || nestedWeappPair) addCandidate(candidates, 'weapp', 105, weappConfig || 'project.config.json', nestedWeappPair ? 'project.config.json 与 miniprogramRoot/app.json' : 'project.config.json 与 app.json', 'manifest')

  for (const file of files) {
    if (/next\.config\.(?:js|mjs|cjs|ts)$/i.test(file)) addCandidate(candidates, 'next', 105, file, 'Next.js 配置文件', 'config')
    if (/svelte\.config\.(?:js|mjs|cjs|ts)$/i.test(file)) addCandidate(candidates, 'svelte', 105, file, 'Svelte 配置文件', 'config')
    if (/astro\.config\.(?:js|mjs|cjs|ts)$/i.test(file)) addCandidate(candidates, 'astro', 105, file, 'Astro 配置文件', 'config')
    if (/(?:^|\/)angular\.json$/i.test(file)) addCandidate(candidates, 'angular', 105, file, 'Angular 工作区配置', 'config')
    if (/\.svelte$/i.test(file)) addCandidate(candidates, 'svelte', 60, file, 'Svelte 组件文件', 'source')
    if (/\.astro$/i.test(file)) addCandidate(candidates, 'astro', 60, file, 'Astro 页面或组件文件', 'source')
    if (/\.vue$/i.test(file)) addCandidate(candidates, 'vue', 60, file, 'Vue 单文件组件', 'source')
    if (/(?:^|\/)[^/]+\.component\.(?:ts|js)$/i.test(file)) addCandidate(candidates, 'angular', 60, file, 'Angular 组件文件', 'source')
    if (/(?:^|\/)(?:src\/)?(?:App|main)\.(?:jsx|tsx)$/i.test(file)) addCandidate(candidates, 'react', 60, file, 'React 入口文件', 'source')
    if (/(?:^|\/)config\/index\.(?:js|ts|mjs|cjs)$/i.test(file) || /(?:^|\/)src\/app\.config\.(?:js|ts|json)$/i.test(file)) addCandidate(candidates, 'taro', 75, file, 'Taro 配置或页面配置', 'config')
    if (/\.qmlproject$/i.test(file)) addCandidate(candidates, 'qml', 100, file, 'Qt Design Studio 工程文件', 'config')
    if (/(?:^|\/)qmldir$/i.test(file) && hasFile(files, /\.qml$/i)) addCandidate(candidates, 'qml', 85, file, 'qmldir 与 QML 文件', 'config')
    if (/(?:^|\/)(?:lvgl|lv_version)\.h$/i.test(file)) addCandidate(candidates, 'lvgl', 100, file, 'LVGL 公共头文件', 'header')
    if (/(?:^|\/)lv_conf\.h$/i.test(file)) addCandidate(candidates, 'lvgl', 85, file, 'LVGL 配置头文件', 'header')
  }

  const hasFlutterManifest = files.some((file) => baseName(file).toLowerCase() === 'pubspec.yaml')
  if (hasFlutterManifest) {
    const manifest = files.find((file) => baseName(file).toLowerCase() === 'pubspec.yaml')
    const source = contents.get(manifest)
    if (hasFlutterSdk(source)) addCandidate(candidates, 'flutter', 110, manifest, 'pubspec.yaml 声明 Flutter SDK', 'manifest')

  }

  for (const file of files.filter((item) => /(?:^|\/)CMakeLists\.txt$/i.test(item) || /\.pro$/i.test(item))) {
    const source = contents.get(file) || ''
    if (/(?:find_package\s*\(\s*Qt[56]?[^)]*\b(?:Quick|Qml)\b|qt(?:6)?_add_qml_module\s*\()/i.test(source)) addCandidate(candidates, 'qml', 110, file, 'Qt Quick/QML 构建配置', 'build')
    if (/\bQT\s*(?:\+?=|\*=)[^\r\n]*\b(?:quick|qml)\b/i.test(source)) addCandidate(candidates, 'qml', 105, file, 'qmake Qt Quick/QML 配置', 'build')
  }

  const lvVersion = files.find((file) => /(?:^|\/)lv_version\.h$/i.test(file))
  if (lvVersion && contents.has(lvVersion) && /\bLVGL_VERSION_(?:MAJOR|MINOR)\b/.test(contents.get(lvVersion))) addCandidate(candidates, 'lvgl', 110, lvVersion, 'LVGL 版本宏', 'header')
}

function suppressGenericCandidates(candidates) {
  if (candidates.has('next')) removeCandidates(candidates, ['react'])
  if (candidates.has('uniapp')) removeCandidates(candidates, ['vue'])
  if (candidates.has('taro')) removeCandidates(candidates, ['react', 'vue'])
  if (candidates.has('astro')) removeCandidates(candidates, ['react', 'vue', 'svelte'])
}

function orderedCandidateIds(candidates) {
  return TARGET_ORDER.filter((id) => candidates.has(id))
}

function targetForCandidates(candidates) {
  const ids = orderedCandidateIds(candidates)
  if (!ids.length) return { framework: null, ids, confidence: 'none' }
  const topScore = Math.max(...ids.map((id) => candidates.get(id).score))
  const top = ids.filter((id) => candidates.get(id).score === topScore)
  if (top.length !== 1) return { framework: null, ids, confidence: 'ambiguous' }
  const score = candidates.get(top[0]).score
  return { framework: top[0], ids, confidence: score >= 100 ? 'high' : score >= 70 ? 'medium' : 'low' }
}

function globalLimitations(target, scanMeta, warnings) {
  const result = BASE_LIMITATIONS.map((item) => ({ ...item }))
  const targetDefinition = target ? TARGET_BY_ID.get(target) : null
  for (const message of targetDefinition?.limitations || []) result.push({ code: 'target-limitation', severity: 'warning', message })
  if (scanMeta.truncated) result.push({ code: 'file-list-truncated', severity: 'warning', message: `文件清单达到上限 ${PROJECT_DETECT_LIMITS.maxFiles}，未据此之外的文件作判断。` })
  if (scanMeta.excluded.hidden + scanMeta.excluded.sensitive > 0) result.push({ code: 'excluded-sensitive-input', severity: 'info', message: '部分隐藏或敏感路径已排除，未读取其内容。' })
  for (const warning of warnings) result.push({ code: warning.code, severity: 'warning', message: warning.message })
  const seen = new Set()
  return result.filter((item) => {
    const key = `${item.code}:${item.message}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function unknownCapability(reason) {
  return freezeRecord({
    supported: false,
    availability: 'unknown',
    mode: 'none',
    suggestion: reason,
    requires: freezeArray([]),
    limitations: freezeArray(['框架未唯一确定，先补充安全文件清单或选择目标框架。']),
    writesFiles: false,
    executesCommands: false,
  })
}

function buildCapabilities(framework) {
  const definition = framework ? TARGET_BY_ID.get(framework) : null
  if (!definition) {
    const edit = unknownCapability('不能在未确定框架时给出改造建议。')
    const preview = unknownCapability('不能在未确定框架时给出预览建议。')
    return freezeRecord({ edit, preview, implement: edit, canEdit: false, canPreview: false, canSuggestEdit: false, canSuggestPreview: false, writesFiles: false, executesCommands: false })
  }
  const edit = freezeRecord({
    supported: true,
    availability: 'advisory',
    mode: definition.edit.mode,
    suggestion: definition.edit.suggestion,
    requires: freezeArray(['调用方提供目标页面、写回 adapter 和人工验收范围']),
    limitations: freezeArray(['本模块不生成、不写回、不删除项目文件。']),
    writesFiles: false,
    executesCommands: false,
  })
  const preview = freezeRecord({
    supported: true,
    availability: definition.preview.availability,
    mode: definition.preview.mode,
    suggestion: definition.preview.suggestion,
    requires: freezeArray(definition.preview.requires),
    limitations: freezeArray(['本模块不启动开发服务器、不访问远端、不携带登录凭据。']),
    writesFiles: false,
    executesCommands: false,
  })
  return freezeRecord({ edit, preview, implement: edit, canEdit: false, canPreview: false, canSuggestEdit: true, canSuggestPreview: true, writesFiles: false, executesCommands: false })
}

function resultForError(code, message, options = {}) {
  const scan = freezeRecord({ requestedMaxFiles: PROJECT_DETECT_LIMITS.maxFiles, returned: 0, accepted: 0, excluded: freezeRecord({ hidden: 0, sensitive: 0, generated: 0, invalid: 0, directories: 0 }), truncated: false, readableFiles: 0, readFailures: 0 })
  const limitations = globalLimitations(null, scan, [{ code, message }])
  return freezeResult({
    schemaVersion: PROJECT_DETECT_SCHEMA_VERSION,
    status: 'error',
    dataStatus: 'unknown',
    framework: null,
    label: '',
    platform: '',
    language: '',
    confidence: 'none',
    candidates: freezeArray([]),
    evidence: freezeArray([]),
    evidenceDetails: freezeArray([]),
    files: freezeArray([]),
    projectName: null,
    root: null,
    scan,
    capabilities: buildCapabilities(null),
    limitations,
    limitationCodes: freezeArray(limitations.map((item) => item.code)),
    safety: safetyModel(),
    errors: freezeArray([freezeRecord({ code, message })]),
  })
}

function safetyModel() {
  return freezeRecord({
    adapterOnly: true,
    workspaceBoundaryEnforcedByDetector: false,
    adapterMustEnforceWorkspaceBoundary: true,
    commandsExecuted: false,
    networkRequests: false,
    loginCookiesSent: false,
    hiddenPathsRead: false,
    filesWritten: false,
  })
}

function freezeResult(result) {
  const nested = { ...result }
  if (nested.scan && !Object.isFrozen(nested.scan)) nested.scan = freezeRecord(nested.scan)
  if (nested.limitations && !Object.isFrozen(nested.limitations)) nested.limitations = freezeArray(nested.limitations.map((item) => Object.isFrozen(item) ? item : freezeRecord(item)))
  if (nested.errors && !Object.isFrozen(nested.errors)) nested.errors = freezeArray(nested.errors.map((item) => Object.isFrozen(item) ? item : freezeRecord(item)))
  return Object.freeze(nested)
}

function analyzeFiles(normalized, contents, options = {}) {
  const { files, meta } = normalized
  const candidates = new Map()
  const warnings = []
  const records = packageRecords(files, contents)
  const packageResult = detectPackageSignals(candidates, records)
  if (packageResult.invalid) warnings.push({ code: 'invalid-package-json', message: '至少一个安全 package.json 无法解析，已忽略其依赖信号。' })
  detectFileSignals(candidates, files, contents)
  suppressGenericCandidates(candidates)

  if (!candidates.size && (hasFile(files, /(?:^|\/)index\.html$/i) || hasFile(files, /(?:^|\/)public\/index\.html$/i))) {
    const entry = files.find((file) => /(?:^|\/)index\.html$/i.test(file)) || 'index.html'
    addCandidate(candidates, 'html', 35, entry, 'HTML 入口文件', 'entry')
  }

  const selected = targetForCandidates(candidates)
  const descriptor = selected.framework ? TARGET_BY_ID.get(selected.framework) : null
  const status = meta.invalidList ? 'error' : selected.framework ? 'detected' : selected.ids.length ? 'ambiguous' : files.length ? 'unsupported' : 'no-data'
  const dataStatus = meta.invalidList ? 'unknown' : files.length ? 'known' : 'no-data'
  const safeProjectName = packageResult.name || (selected.framework === 'flutter' ? flutterName(contents.get(files.find((file) => baseName(file).toLowerCase() === 'pubspec.yaml') || '')) : null)
  const candidateDetails = selected.ids.map((id) => Object.freeze({ id, score: candidates.get(id).score, evidence: freezeArray(candidates.get(id).evidence), details: freezeArray(candidates.get(id).details.map((item) => freezeRecord(item))) }))
  const evidence = selected.framework ? candidates.get(selected.framework).evidence : selected.ids.flatMap((id) => candidates.get(id).evidence).slice(0, PROJECT_DETECT_LIMITS.maxEvidence)
  const evidenceDetails = selected.framework ? candidates.get(selected.framework).details : selected.ids.flatMap((id) => candidates.get(id).details).slice(0, PROJECT_DETECT_LIMITS.maxEvidence)
  if (meta.invalidList) warnings.push({ code: 'invalid-file-list', message: 'adapter.listFiles() 没有返回数组。' })
  if (meta.excluded.invalid > 0) warnings.push({ code: 'invalid-file-paths', message: '部分文件路径格式无效，已忽略。' })
  if (meta.truncated) warnings.push({ code: 'file-list-truncated', message: `文件清单最多处理 ${PROJECT_DETECT_LIMITS.maxFiles} 项。` })
  const limitations = globalLimitations(selected.framework, meta, warnings)
  const scan = freezeRecord({
    requestedMaxFiles: PROJECT_DETECT_LIMITS.maxFiles,
    returned: meta.returned,
    accepted: meta.accepted,
    excluded: freezeRecord({ ...meta.excluded }),
    truncated: meta.truncated,
    readableFiles: contents.size,
    readFailures: warnings.filter((item) => item.code === 'read-failed' || item.code === 'read-too-large').length,
  })
  const capabilities = buildCapabilities(selected.framework)
  return freezeResult({
    schemaVersion: PROJECT_DETECT_SCHEMA_VERSION,
    status,
    dataStatus,
    framework: selected.framework,
    label: descriptor?.label || '',
    platform: descriptor?.platform || '',
    language: descriptor?.language || '',
    confidence: selected.confidence,
    candidates: freezeArray(selected.ids),
    candidateDetails: freezeArray(candidateDetails),
    evidence: freezeArray(evidence),
    evidenceDetails: freezeArray(evidenceDetails.map((item) => freezeRecord(item))),
    files: freezeArray(files),
    projectName: safeProjectName,
    root: normalizeScope(options.root) || null,
    scan,
    capabilities,
    limitations,
    limitationCodes: freezeArray(limitations.map((item) => item.code)),
    safety: safetyModel(),
    errors: meta.invalidList ? freezeArray([freezeRecord({ code: 'invalid-file-list', message: 'adapter.listFiles() 没有返回数组。' })]) : freezeArray([]),
  })
}

async function readAdapterText(adapter, file, maxBytes) {
  const reader = typeof adapter.readText === 'function' ? adapter.readText.bind(adapter) : typeof adapter.readFile === 'function' ? adapter.readFile.bind(adapter) : null
  if (!reader) return { text: null, code: 'read-unavailable' }
  try {
    const value = await reader(file, { encoding: 'utf8', maxBytes })
    if (typeof value === 'string' && value.length > maxBytes) return { text: null, code: 'read-too-large' }
    if (value instanceof Uint8Array && value.byteLength > maxBytes) return { text: null, code: 'read-too-large' }
    const text = normalizeText(value)
    if (text === null) return { text: null, code: 'invalid-text' }
    if (textBytes(text) > maxBytes) return { text: null, code: 'read-too-large' }
    return { text, code: '' }
  } catch (error) {
    return { text: null, code: trimErrorCode(error) }
  }
}

async function adapterInput(adapter, options = {}) {
  if (!adapter || typeof adapter.listFiles !== 'function') return { error: resultForError('adapter-required', '必须提供只读 adapter.listFiles()，检测器不会直接访问文件系统。', options) }
  const root = normalizeScope(options.root)
  if (root === null) return { error: resultForError('unsafe-root', '检测根路径不能包含隐藏、敏感或越界片段。', options) }
  let listed
  try {
    listed = await adapter.listFiles({
      root: root || undefined,
      recursive: true,
      includeHidden: false,
      includeSensitive: false,
      includeDirectories: false,
      includeSymlinks: false,
      maxFiles: PROJECT_DETECT_LIMITS.maxFiles,
    })
  } catch (error) {
    return { error: resultForError('list-failed', 'adapter.listFiles() 读取失败，未执行其它操作。', { ...options, root }) }
  }
  const normalized = normalizeFileEntries(listed)
  const rawEntries = Array.isArray(listed) ? listed : plainObject(listed) && Array.isArray(listed.files) ? listed.files : []
  const contents = contentFromEntries(rawEntries)
  const readable = normalized.files.filter((file) => safeContentPath(file)).filter((file) => !contents.has(file)).sort((a, b) => {
    const aRank = SAFE_PACKAGE_FILE.test(a) ? 0 : /pubspec\.yaml$/i.test(a) ? 1 : /(?:CMakeLists|\.pro$|lv_version\.h$|\.qmlproject$)/i.test(a) ? 2 : 3
    const bRank = SAFE_PACKAGE_FILE.test(b) ? 0 : /pubspec\.yaml$/i.test(b) ? 1 : /(?:CMakeLists|\.pro$|lv_version\.h$|\.qmlproject$)/i.test(b) ? 2 : 3
    return aRank - bRank || fileDepth(a) - fileDepth(b) || a.localeCompare(b)
  })
  const readList = readable.filter((file) => CONFIG_BASENAME.test(file))
  const readableLimit = Math.max(0, MAX_CONFIG_FILES - contents.size)
  const boundedReadList = readList.slice(0, readableLimit)
  const warnings = []
  if (readList.length > readableLimit) warnings.push({ code: 'config-file-limit', message: `白名单配置读取上限为 ${MAX_CONFIG_FILES} 项。` })
  let readFailures = 0
  let totalTextBytes = [...contents.values()].reduce((total, text) => total + textBytes(text), 0)
  for (const file of boundedReadList) {
    if (contents.has(file)) continue
    const remainingBytes = PROJECT_DETECT_LIMITS.maxTotalTextBytes - totalTextBytes
    if (remainingBytes <= 0) {
      warnings.push({ code: 'read-total-too-large', message: `白名单配置文本总量已达到 ${PROJECT_DETECT_LIMITS.maxTotalTextBytes} 字节上限。` })
      break
    }
    const result = await readAdapterText(adapter, file, Math.min(PROJECT_DETECT_LIMITS.maxTextBytes, remainingBytes))
    if (result.text !== null) {
      contents.set(file, result.text)
      totalTextBytes += textBytes(result.text)
    } else {
      readFailures++
      warnings.push({ code: result.code === 'read-too-large' ? 'read-too-large' : 'read-failed', message: `白名单配置 ${file} 未读取，已仅使用文件名信号。` })
    }
  }
  normalized.meta = { ...normalized.meta, accepted: normalized.files.length }
  const result = analyzeFiles(normalized, contents, { ...options, root: root || null })
  if (warnings.length) {
    const merged = [...result.limitations]
    for (const warning of warnings) merged.push({ code: warning.code, severity: 'warning', message: warning.message })
    const deduped = []
    const seen = new Set()
    for (const item of merged) {
      const key = `${item.code}:${item.message}`
      if (seen.has(key)) continue
      seen.add(key)
      deduped.push(item)
    }
    const scan = freezeRecord({ ...result.scan, readableFiles: contents.size, readFailures })
    const dataStatus = readFailures > 0 && result.dataStatus === 'known' ? 'partial' : result.dataStatus
    return freezeResult({ ...result, dataStatus, scan, limitations: freezeArray(deduped), limitationCodes: freezeArray(deduped.map((item) => item.code)) })
  }
  return result
}

export async function detectProject(adapter, options = {}) {
  const result = await adapterInput(adapter, options)
  return result.error || result
}

export async function detectFramework(adapter, options = {}) {
  return detectProject(adapter, options)
}

export function createProjectDetector(adapter, options = {}) {
  return Object.freeze({
    schemaVersion: PROJECT_DETECT_SCHEMA_VERSION,
    limits: PROJECT_DETECT_LIMIT_MODEL,
    async detect(overrides = {}) {
      return detectProject(adapter, { ...options, ...overrides })
    },
    detectFramework(overrides = {}) {
      return detectFramework(adapter, { ...options, ...overrides })
    },
  })
}

export function getProjectTarget(value) {
  if (typeof value !== 'string') return null
  const normalized = value === 'uni-app' ? 'uniapp' : value === 'wechat' || value === 'wechat-mini-program' ? 'weapp' : value
  return PROJECT_TARGETS.find((target) => target.id === normalized) || null
}

export function isProjectTarget(value) {
  return getProjectTarget(value) !== null
}
