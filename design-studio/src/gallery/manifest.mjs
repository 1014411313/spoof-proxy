import { DEFAULT_LIMITS, safePath, validateRelativePath } from './path-policy.mjs'

export const MANIFEST_FORMAT = 1
export const MANIFEST_FILE = 'design.json'
export const DESIGN_TYPES = Object.freeze(['template', 'system', 'style'])
export const DESIGN_KINDS = Object.freeze([
  'web', 'app', 'miniprogram', 'tablet', 'desktop', 'embedded', 'poster', 'slides',
  'email', 'resume', 'document', 'bigscreen', 'diagram', 'dshplugin', 'framed',
])
export const LICENSES = Object.freeze(['CC0-1.0', 'CC-BY-4.0', 'CC-BY-3.0', 'MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC'])
export const LANGUAGES = Object.freeze(['zh', 'en', 'both'])

const STYLE_IDS = new Set(['minimal', 'warm', 'editorial', 'dark', 'playful', 'fresh', 'tech', 'glass', 'soft', 'guochao', 'ink', 'cyber', 'cute', 'retro', 'sale', 'japandi', 'swiss', 'brutal', 'cream', 'sport', 'custom'])
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/
const HASH_RE = /^[0-9a-f]{64}$/
const SIZE_RE = /^(\d{2,5})x(\d{2,5})$/
const SAFE_TAG_RE = /^[a-z0-9][a-z0-9-]{0,31}$/
const CATEGORY_RE = /^[a-z0-9][a-z0-9-]{1,23}$/
const DERIVED_ID_RE = /^[a-z0-9-]{1,39}__[a-z0-9-]{3,40}@[0-9a-f]{7,40}$/
const DERIVED_URL_RE = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?::\d{1,5})?(?:[/?#][^\s"'<>`\\\u0000-\u001f\u007f]*)?$/i
const KNOWN_KEYS = new Set([
  'format', 'type', 'id', 'title', 'description', 'kind', 'size', 'os', 'entry', 'screens',
  'files', 'style', 'categories', 'tags', 'lang', 'dark', 'license', 'assets', 'author',
  'ai', 'derivedFrom', 'createdAt', 'updatedAt', 'revision', 'shareHash',
])
const SCREEN_KEYS = new Set(['file', 'title', 'width', 'height'])
const FILE_KEYS = new Set(['path', 'size', 'sha256', 'mediaType'])
const ASSET_KEYS = new Set(['path', 'source', 'url', 'license', 'sha256', 'size'])
const AUTHOR_KEYS = new Set(['name', 'login', 'id'])

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key)
const lengthOf = (value) => [...String(value)].length

function add(issues, path, code, message) {
  issues.push({ path, code, message })
}

function textField(value, path, issues, { required = false, max = 120 } = {}) {
  if (value === undefined && !required) return
  if (!isRecord(value)) {
    add(issues, path, 'manifest-field', '必须是包含 zh/en 的对象')
    return
  }
  const keys = Object.keys(value)
  if (keys.some((key) => key !== 'zh' && key !== 'en')) add(issues, path, 'manifest-field', '只允许 zh 和 en 字段')
  if (!keys.length || keys.every((key) => typeof value[key] !== 'string' || !value[key].trim())) add(issues, path, 'manifest-field', '至少提供一种非空语言文本')
  for (const key of keys) {
    const item = value[key]
    if (typeof item !== 'string') add(issues, `${path}.${key}`, 'manifest-field', '必须是字符串')
    else if (!item.trim()) add(issues, `${path}.${key}`, 'manifest-field', '不能为空')
    else if (item.length > max * (key === 'en' ? 2 : 1)) add(issues, `${path}.${key}`, 'manifest-field', `长度不能超过 ${max} 字`)
    else if (/[\u0000-\u001f\u007f\u2028\u2029]/.test(item)) add(issues, `${path}.${key}`, 'manifest-field', '不能包含控制字符或换行')
    else if (/\b(?:https?:\/\/|www\.)/i.test(item)) add(issues, `${path}.${key}`, 'manifest-field', '文本字段不能包含网址')
  }
}

function checkSize(value, path, issues, kind = '') {
  if (value === undefined) return
  if (typeof value !== 'string' || !SIZE_RE.test(value)) {
    add(issues, path, 'manifest-size', '必须是 WxH，例如 390x844')
    return
  }
  const [, width, height] = SIZE_RE.exec(value)
  const w = Number(width)
  const h = Number(height)
  const minimum = kind === 'embedded' ? 64 : 100
  if (w < minimum || h < minimum || w > 8000 || h > 8000) add(issues, path, 'manifest-size', `尺寸必须在 ${minimum}..8000 范围内`)
}

function checkSafePackagePath(value, path, issues) {
  const result = validateRelativePath(value, { allowHidden: false, allowSensitive: false, maxPathDepth: 8 })
  if (!result.ok) add(issues, path, result.issues[0].code, result.issues[0].message)
  return result.ok
}

function checkScreens(value, issues, maxScreens) {
  if (!Array.isArray(value) || value.length === 0) {
    add(issues, 'screens', 'manifest-screens', '至少需要一屏')
    return
  }
  if (value.length > maxScreens) add(issues, 'screens', 'manifest-count', `屏数不能超过 ${maxScreens}`)
  const seen = new Set()
  value.forEach((screen, index) => {
    const path = `screens[${index}]`
    if (!isRecord(screen) || typeof screen.file !== 'string') {
      add(issues, path, 'manifest-screen', '必须包含 file 字段')
      return
    }
    if (Object.keys(screen).some((key) => !SCREEN_KEYS.has(key))) add(issues, path, 'manifest-unknown-field', '只允许 file/title/width/height')
    if (!/^\w[\w.-]{0,127}\.html?$/i.test(screen.file) || !checkSafePackagePath(screen.file, `${path}.file`, issues)) add(issues, `${path}.file`, 'manifest-screen', '屏文件必须是包根目录的 HTML 文件')
    const key = screen.file.toLowerCase()
    if (seen.has(key)) add(issues, `${path}.file`, 'manifest-duplicate', '屏文件不能重复（不区分大小写）')
    seen.add(key)
    if (screen.title !== undefined) textField(screen.title, `${path}.title`, issues, { max: 40 })
    for (const dimension of ['width', 'height']) if (screen[dimension] !== undefined && (!Number.isSafeInteger(screen[dimension]) || screen[dimension] < 1 || screen[dimension] > 8000)) add(issues, `${path}.${dimension}`, 'manifest-size', '必须是 1..8000 的整数')
  })
}

function checkFiles(value, issues, maxFiles, maxTotalBytes) {
  if (value === undefined) return
  if (!Array.isArray(value)) {
    add(issues, 'files', 'manifest-files', '必须是文件记录数组')
    return
  }
  if (value.length > maxFiles) add(issues, 'files', 'manifest-count', `文件数不能超过 ${maxFiles}`)
  const seen = new Set()
  let total = 0
  value.forEach((file, index) => {
    const path = `files[${index}]`
    if (!isRecord(file) || typeof file.path !== 'string') {
      add(issues, path, 'manifest-file', '必须包含 path 字段')
      return
    }
    if (Object.keys(file).some((key) => !FILE_KEYS.has(key))) add(issues, path, 'manifest-unknown-field', '只允许 path/size/sha256/mediaType')
    if (!checkSafePackagePath(file.path, `${path}.path`, issues)) return
    const key = file.path.toLowerCase()
    if (seen.has(key)) add(issues, `${path}.path`, 'manifest-duplicate', '文件路径不能重复（不区分大小写）')
    seen.add(key)
    if (file.size !== undefined && (!Number.isSafeInteger(file.size) || file.size < 0)) add(issues, `${path}.size`, 'manifest-size', '必须是非负安全整数')
    else if (Number.isSafeInteger(file.size)) total += file.size
    if (file.sha256 !== undefined && (typeof file.sha256 !== 'string' || !HASH_RE.test(file.sha256))) add(issues, `${path}.sha256`, 'manifest-hash', '必须是 64 位小写 SHA-256')
    if (file.mediaType !== undefined && (typeof file.mediaType !== 'string' || file.mediaType.length > 128 || /[\u0000-\u001f\u007f]/.test(file.mediaType))) add(issues, `${path}.mediaType`, 'manifest-field', 'mediaType 格式不对')
  })
  if (total > maxTotalBytes) add(issues, 'files', 'manifest-total-size', `文件记录总大小不能超过 ${maxTotalBytes}`)
}

function checkAssets(value, issues, maxFiles) {
  if (value === undefined) return
  if (!Array.isArray(value) || value.length > maxFiles) {
    add(issues, 'assets', 'manifest-assets', `必须是最多 ${maxFiles} 项的数组`)
    return
  }
  value.forEach((asset, index) => {
    const path = `assets[${index}]`
    if (!isRecord(asset) || typeof asset.path !== 'string') {
      add(issues, path, 'manifest-asset', '必须包含 path 字段')
      return
    }
    if (Object.keys(asset).some((key) => !ASSET_KEYS.has(key))) add(issues, path, 'manifest-unknown-field', 'asset 字段不在允许列表')
    checkSafePackagePath(asset.path, `${path}.path`, issues)
    if (asset.source !== undefined && !['self', 'cc0', 'pd'].includes(asset.source)) add(issues, `${path}.source`, 'manifest-asset', 'source 只能是 self/cc0/pd')
    if (asset.source && asset.source !== 'self' && (typeof asset.url !== 'string' || !/^https:\/\/[^\s]{4,300}$/i.test(asset.url))) add(issues, `${path}.url`, 'manifest-asset', '外部素材必须提供 https 来源地址')
    if (asset.size !== undefined && (!Number.isSafeInteger(asset.size) || asset.size < 0)) add(issues, `${path}.size`, 'manifest-size', '必须是非负安全整数')
    if (asset.sha256 !== undefined && (typeof asset.sha256 !== 'string' || !HASH_RE.test(asset.sha256))) add(issues, `${path}.sha256`, 'manifest-hash', '必须是 64 位小写 SHA-256')
  })
}

function checkAuthor(value, issues) {
  if (value === undefined) return
  if (!isRecord(value)) {
    add(issues, 'author', 'manifest-author', '必须是对象')
    return
  }
  if (Object.keys(value).some((key) => !AUTHOR_KEYS.has(key))) add(issues, 'author', 'manifest-unknown-field', '只允许 name/login/id')
  if (value.name !== undefined && (typeof value.name !== 'string' || !value.name.trim() || lengthOf(value.name) > 40 || /[\u0000-\u001f\u007f]/.test(value.name))) add(issues, 'author.name', 'manifest-author', 'name 必须是 1..40 字符且不能含控制字符')
  if (value.login !== undefined && (typeof value.login !== 'string' || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(value.login))) add(issues, 'author.login', 'manifest-author', 'login 格式不对')
  if (value.id !== undefined && (!Number.isSafeInteger(value.id) || value.id <= 0)) add(issues, 'author.id', 'manifest-author', 'id 必须是正整数')
}

export function validateManifest(manifest, options = {}) {
  const limits = { ...DEFAULT_LIMITS, ...options }
  const issues = []
  if (!isRecord(manifest)) return { ok: false, issues: [{ path: '', code: 'manifest-type', message: 'manifest 必须是 JSON 对象' }] }
  for (const key of Object.keys(manifest)) if (!KNOWN_KEYS.has(key)) add(issues, key, 'manifest-unknown-field', 'manifest 含有未定义字段')
  if (manifest.format !== MANIFEST_FORMAT) add(issues, 'format', 'manifest-format', `format 必须是 ${MANIFEST_FORMAT}`)
  if (!DESIGN_TYPES.includes(manifest.type)) add(issues, 'type', 'manifest-type', `type 只能是 ${DESIGN_TYPES.join('/')}`)
  if (manifest.id !== undefined && (typeof manifest.id !== 'string' || !ID_RE.test(manifest.id))) add(issues, 'id', 'manifest-id', 'id 只能包含小写字母、数字和连字符')
  textField(manifest.title, 'title', issues, { required: true, max: 64 })
  textField(manifest.description, 'description', issues, { max: 240 })
  if (manifest.kind !== undefined && !DESIGN_KINDS.includes(manifest.kind)) add(issues, 'kind', 'manifest-kind', 'kind 不是支持的设计类型')
  checkSize(manifest.size, 'size', issues, manifest.kind)
  if (manifest.os !== undefined && !['mac', 'windows', 'linux', 'web'].includes(manifest.os)) add(issues, 'os', 'manifest-field', 'os 不是支持的值')
  if (manifest.entry !== undefined && !checkSafePackagePath(manifest.entry, 'entry', issues)) add(issues, 'entry', 'manifest-path', 'entry 必须是包内相对路径')
  if (manifest.os !== undefined && !['mac', 'windows', 'linux', 'web'].includes(manifest.os)) add(issues, 'os', 'manifest-field', 'os 不是支持的值')
  if (manifest.type === 'template') checkScreens(manifest.screens, issues, Math.min(limits.maxScreens ?? 60, 60))
  else if (manifest.screens !== undefined) checkScreens(manifest.screens, issues, limits.maxScreens ?? 60)
  checkFiles(manifest.files, issues, limits.maxFiles, limits.maxTotalBytes)
  if (manifest.style !== undefined && (typeof manifest.style !== 'string' || !STYLE_IDS.has(manifest.style))) add(issues, 'style', 'manifest-style', 'style 不是支持的风格 id')
  for (const [field, max, pattern] of [['categories', 2, CATEGORY_RE], ['tags', 8, SAFE_TAG_RE]]) {
    if (manifest[field] === undefined) continue
    if (!Array.isArray(manifest[field]) || manifest[field].length > max || manifest[field].some((item) => typeof item !== 'string' || !pattern.test(item))) add(issues, field, 'manifest-tags', `${field} 最多 ${max} 项且只能使用安全标签`) 
  }
  if (manifest.lang !== undefined && !LANGUAGES.includes(manifest.lang)) add(issues, 'lang', 'manifest-field', 'lang 只能是 zh/en/both')
  if (manifest.dark !== undefined && typeof manifest.dark !== 'boolean') add(issues, 'dark', 'manifest-field', 'dark 必须是布尔值')
  if (manifest.license !== undefined && !LICENSES.includes(manifest.license)) add(issues, 'license', 'manifest-license', 'license 不是支持的许可证')
  checkAssets(manifest.assets, issues, limits.maxFiles)
  checkAuthor(manifest.author, issues)
  if (manifest.ai !== undefined && (!isRecord(manifest.ai) || typeof manifest.ai.generated !== 'boolean' || Object.keys(manifest.ai).some((key) => !['generated', 'tool'].includes(key)))) add(issues, 'ai', 'manifest-ai', 'ai 必须是 { generated: boolean, tool?: string }')
  if (isRecord(manifest.ai) && manifest.ai.tool !== undefined && (typeof manifest.ai.tool !== 'string' || manifest.ai.tool.length > 80 || /[\u0000-\u001f\u007f]/.test(manifest.ai.tool))) add(issues, 'ai.tool', 'manifest-ai', 'tool 格式不对')
  if (manifest.derivedFrom !== undefined && (typeof manifest.derivedFrom !== 'string' || manifest.derivedFrom.length > 300 || (!DERIVED_ID_RE.test(manifest.derivedFrom) && !DERIVED_URL_RE.test(manifest.derivedFrom)))) add(issues, 'derivedFrom', 'manifest-license', 'derivedFrom 必须是受限来源 id 或 https 地址')
  if (manifest.shareHash !== undefined && (typeof manifest.shareHash !== 'string' || !/^[0-9a-f]{32}$/.test(manifest.shareHash))) add(issues, 'shareHash', 'manifest-hash', 'shareHash 必须是 32 位小写十六进制')
  for (const field of ['createdAt', 'updatedAt']) if (manifest[field] !== undefined && (typeof manifest[field] !== 'string' || Number.isNaN(Date.parse(manifest[field])) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(manifest[field]))) add(issues, field, 'manifest-date', '必须是 UTC ISO 日期字符串')
  if (manifest.revision !== undefined && (typeof manifest.revision !== 'string' || !/^[0-9a-f]{7,64}$/.test(manifest.revision))) add(issues, 'revision', 'manifest-hash', 'revision 必须是 7..64 位小写十六进制')
  if (manifest.entry && Array.isArray(manifest.screens) && !manifest.screens.some((screen) => screen && screen.file === manifest.entry)) add(issues, 'entry', 'manifest-reference', 'entry 必须引用 screens 中的文件')
  return { ok: issues.length === 0, issues, value: manifest }
}

export function parseManifest(input, options = {}) {
  let bytes
  if (typeof input === 'string') bytes = Buffer.from(input, 'utf8')
  else if (input instanceof Uint8Array || Buffer.isBuffer(input)) bytes = Buffer.from(input)
  else if (isRecord(input)) return validateManifest(input, options)
  else return { ok: false, issues: [{ path: '', code: 'manifest-type', message: 'manifest 输入必须是对象、字符串或字节数组' }] }
  const max = options.maxManifestBytes ?? DEFAULT_LIMITS.maxManifestBytes
  if (bytes.length > max) return { ok: false, issues: [{ path: '', code: 'manifest-too-large', message: `manifest 超过 ${max} 字节` }] }
  let value
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch (error) {
    return { ok: false, issues: [{ path: '', code: 'manifest-json', message: `manifest JSON 无效: ${error.message}` }] }
  }
  const result = validateManifest(value, options)
  return { ...result, value }
}

export function assertManifest(manifest, options = {}) {
  const result = validateManifest(manifest, options)
  if (!result.ok) throw new Error(`manifest 校验失败: ${result.issues.map((item) => `${item.path || '(root)'} ${item.message}`).join('; ')}`)
  return manifest
}

export const MANIFEST_SCHEMA = Object.freeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  additionalProperties: false,
  required: ['format', 'type', 'title'],
  allOf: [{ if: { properties: { type: { const: 'template' } } }, then: { required: ['screens'] } }],
  properties: {
    format: { const: MANIFEST_FORMAT },
    type: { enum: [...DESIGN_TYPES] },
    id: { type: 'string', pattern: ID_RE.source },
    title: { type: 'object', additionalProperties: false, minProperties: 1, properties: { zh: { type: 'string', minLength: 1, maxLength: 64 }, en: { type: 'string', minLength: 1, maxLength: 128 } } },
    description: { type: 'object', additionalProperties: false, minProperties: 1, properties: { zh: { type: 'string', minLength: 1, maxLength: 240 }, en: { type: 'string', minLength: 1, maxLength: 480 } } },
    kind: { enum: [...DESIGN_KINDS] },
    size: { type: 'string', pattern: SIZE_RE.source },
    os: { enum: ['mac', 'windows', 'linux', 'web'] },
    entry: { type: 'string' },
    screens: { type: 'array', minItems: 1, maxItems: 60, items: { type: 'object', required: ['file'], additionalProperties: false, properties: { file: { type: 'string', pattern: '^\\w[\\w.-]{0,127}\\.html?$' }, title: { type: 'object', additionalProperties: false, minProperties: 1, properties: { zh: { type: 'string', minLength: 1, maxLength: 40 }, en: { type: 'string', minLength: 1, maxLength: 80 } } }, width: { type: 'integer', minimum: 1, maximum: 8000 }, height: { type: 'integer', minimum: 1, maximum: 8000 } } } },
    files: { type: 'array', maxItems: 200, items: { type: 'object', required: ['path'], additionalProperties: false, properties: { path: { type: 'string' }, size: { type: 'integer', minimum: 0 }, sha256: { type: 'string', pattern: HASH_RE.source }, mediaType: { type: 'string' } } } },
    style: { type: 'string' },
    categories: { type: 'array', maxItems: 2, items: { type: 'string', pattern: CATEGORY_RE.source } },
    tags: { type: 'array', maxItems: 8, items: { type: 'string', pattern: SAFE_TAG_RE.source } },
    lang: { enum: [...LANGUAGES] },
    dark: { type: 'boolean' },
    license: { enum: [...LICENSES] },
    assets: { type: 'array', maxItems: 200, items: { type: 'object', required: ['path', 'source'], additionalProperties: false, properties: { path: { type: 'string' }, source: { enum: ['self', 'cc0', 'pd'] }, url: { type: 'string', maxLength: 300 }, license: { type: 'string', maxLength: 32 }, sha256: { type: 'string', pattern: HASH_RE.source }, size: { type: 'integer', minimum: 0 } } } },
    author: { type: 'object', additionalProperties: false, properties: { name: { type: 'string', minLength: 1, maxLength: 40 }, login: { type: 'string', pattern: '^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$' }, id: { type: 'integer', minimum: 1 } } },
    ai: { type: 'object', required: ['generated'], additionalProperties: false, properties: { generated: { type: 'boolean' }, tool: { type: 'string', maxLength: 80 } } },
    derivedFrom: { type: 'string' },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
    revision: { type: 'string', pattern: '^[0-9a-f]{7,64}$' },
    shareHash: { type: 'string', pattern: '^[0-9a-f]{32}$' },
  },
})

export function manifestPath(value) {
  return safePath(value, { allowHidden: false, allowSensitive: false })
}
