import { validateManifest } from './manifest.mjs'
import { isSha256 } from './hash.mjs'
import { validateRelativePath } from './path-policy.mjs'

export const MARKET_FORMAT = 1
export const MARKET_POLICY = 1
export const MARKET_ID_RE = /^[a-z0-9-]{1,39}__[a-z0-9-]{3,40}$/
export const MARKET_REV_RE = /^[0-9a-f]{7,64}$/
export const MARKET_VERSION_RE = /^\d{4}\.\d{3,4}\.\d{1,4}$/
const TITLE_KEYS = new Set(['zh', 'en'])
const ENTRY_KEYS = new Set(['id', 'type', 'rev', 'title', 'description', 'kind', 'size', 'os', 'style', 'categories', 'tags', 'lang', 'dark', 'license', 'author', 'ai', 'screens', 'files', 'thumb', 'shots', 'pack', 'policy', 'minPlugin', 'manifestSha256', 'submission', 'digest', 'bytes', 'palette', 'disclosure', 'featured', 'motion', 'added', 'updated', 'check', 'tier', 'shareHash', 'derivedFrom'])
const MEDIA_KEYS = new Set(['p', 'sha256', 'size'])
const PACK_KEYS = new Set(['v', 'path'])
const AUTHOR_KEYS = new Set(['login', 'id', 'name'])
const INDEX_KEYS = new Set(['format', 'policy', 'serial', 'generated', 'generatedAt', 'commit', 'minPlugin', 'title', 'sources', 'designs', 'systems', 'styles', 'metadata', 'revoked', 'restored'])
const META_KEYS = new Set(['types', 'kinds', 'styles', 'categories', 'tags', 'sortKeys'])
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function add(issues, path, code, message) {
  issues.push({ path, code, message })
}

function checkText(value, path, issues, max = 120, required = false) {
  if (value === undefined && !required) return
  if (!isRecord(value)) {
    add(issues, path, 'market-text', '必须是 {zh?, en?} 对象')
    return
  }
  if (!Object.keys(value).length || Object.keys(value).some((key) => !TITLE_KEYS.has(key))) add(issues, path, 'market-text', '只允许 zh/en 且至少提供一种语言')
  for (const [key, text] of Object.entries(value)) if (typeof text !== 'string' || !text.trim() || text.length > max * (key === 'en' ? 2 : 1) || /[\u0000-\u001f\u007f\u2028\u2029]/.test(text)) add(issues, `${path}.${key}`, 'market-text', '文本长度或字符不符合限制')
}

function checkMedia(value, path, issues, expectedPath = null, maxBytes = 2 * 1024 * 1024) {
  if (!isRecord(value) || Object.keys(value).some((key) => !MEDIA_KEYS.has(key))) {
    add(issues, path, 'market-media', '媒体记录必须包含 p/sha256/size 且不能有未知字段')
    return
  }
  if (typeof value.p !== 'string' || !validateRelativePath(value.p).ok) add(issues, `${path}.p`, 'market-path', '媒体路径必须是安全相对路径')
  if (expectedPath && value.p !== expectedPath) add(issues, `${path}.p`, 'market-path', `媒体路径必须是 ${expectedPath}`)
  if (!isSha256(value.sha256)) add(issues, `${path}.sha256`, 'market-hash', '媒体 sha256 必须是 64 位小写十六进制')
  if (!Number.isSafeInteger(value.size) || value.size <= 0 || value.size > maxBytes) add(issues, `${path}.size`, 'market-size', `媒体大小必须在 1..${maxBytes} 字节`) 
}

function checkScreens(value, path, issues) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 60) {
    add(issues, path, 'market-screens', 'screens 必须是 1..60 项数组')
    return
  }
  const seen = new Set()
  value.forEach((screen, index) => {
    const itemPath = `${path}[${index}]`
    if (!isRecord(screen) || typeof screen.file !== 'string') {
      add(issues, itemPath, 'market-screen', '屏记录必须有 file')
      return
    }
    if (!/^\w[\w.-]{0,127}\.html?$/i.test(screen.file)) add(issues, `${itemPath}.file`, 'market-path', 'screen file 必须是根目录 HTML 文件')
    const key = screen.file.toLowerCase()
    if (seen.has(key)) add(issues, `${itemPath}.file`, 'market-duplicate', 'screen file 不能重复')
    seen.add(key)
    checkText(screen.title, `${itemPath}.title`, issues, 40)
  })
}

function checkFiles(value, path, issues) {
  if (!Array.isArray(value) || value.length > 200) {
    add(issues, path, 'market-files', 'files 必须是最多 200 项数组')
    return
  }
  const seen = new Set()
  let total = 0
  value.forEach((file, index) => {
    const itemPath = `${path}[${index}]`
    if (!isRecord(file) || typeof file.p !== 'string') {
      add(issues, itemPath, 'market-file', '文件记录必须有 p')
      return
    }
    if (Object.keys(file).some((key) => !new Set(['p', 'sha256', 'size']).has(key))) add(issues, itemPath, 'market-unknown-field', '文件记录只允许 p/sha256/size')
    if (!validateRelativePath(file.p).ok) add(issues, `${itemPath}.p`, 'market-path', '文件路径必须是安全相对路径')
    const key = file.p.toLowerCase()
    if (seen.has(key)) add(issues, `${itemPath}.p`, 'market-duplicate', '文件路径不能重复')
    seen.add(key)
    if (!isSha256(file.sha256)) add(issues, `${itemPath}.sha256`, 'market-hash', '文件 sha256 必须是 64 位小写十六进制')
    if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > 4 * 1024 * 1024) add(issues, `${itemPath}.size`, 'market-size', '文件大小超出范围')
    else total += file.size
  })
  if (total > 12 * 1024 * 1024) add(issues, path, 'market-size', '文件总大小超出范围')
}

function checkAuthor(value, path, issues) {
  if (!isRecord(value) || Object.keys(value).some((key) => !AUTHOR_KEYS.has(key))) add(issues, path, 'market-author', 'author 只允许 login/id/name')
  else {
    if (typeof value.login !== 'string' || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(value.login)) add(issues, `${path}.login`, 'market-author', 'login 格式不对')
    if (!Number.isSafeInteger(value.id) || value.id <= 0) add(issues, `${path}.id`, 'market-author', 'id 必须是正整数')
    if (value.name !== undefined && (typeof value.name !== 'string' || value.name.length > 40 || /[\u0000-\u001f\u007f]/.test(value.name))) add(issues, `${path}.name`, 'market-author', 'name 格式不对')
  }
}

function checkEntry(entry, path, issues, expectedType = '') {
  if (!isRecord(entry)) {
    add(issues, path, 'market-entry', '条目必须是对象')
    return
  }
  if (Object.keys(entry).some((key) => !ENTRY_KEYS.has(key))) add(issues, path, 'market-unknown-field', '市场条目含有未定义字段')
  if (typeof entry.id !== 'string' || !MARKET_ID_RE.test(entry.id)) add(issues, `${path}.id`, 'market-id', 'id 格式应为 author__slug')
  if (!['template', 'system', 'style'].includes(entry.type) || (expectedType && entry.type !== expectedType)) add(issues, `${path}.type`, 'market-type', 'type 不是当前目录允许的类型')
  if (typeof entry.rev !== 'string' || !MARKET_REV_RE.test(entry.rev)) add(issues, `${path}.rev`, 'market-revision', 'rev 必须是 7..64 位小写十六进制')
  checkText(entry.title, `${path}.title`, issues, 64, true)
  checkText(entry.description, `${path}.description`, issues, 240)
  if (entry.kind !== undefined && (typeof entry.kind !== 'string' || entry.kind.length > 32)) add(issues, `${path}.kind`, 'market-field', 'kind 格式不对')
  if (entry.size !== undefined && (typeof entry.size !== 'string' || !/^\d{2,5}x\d{2,5}$/.test(entry.size))) add(issues, `${path}.size`, 'market-field', 'size 格式不对')
  if (entry.style !== undefined && ((entry.type === 'style' && !isRecord(entry.style)) || (entry.type !== 'style' && (typeof entry.style !== 'string' || entry.style.length > 32)))) add(issues, `${path}.style`, 'market-field', 'style 格式不对')
  for (const [field, max] of [['categories', 2], ['tags', 8]]) if (entry[field] !== undefined && (!Array.isArray(entry[field]) || entry[field].length > max || entry[field].some((item) => typeof item !== 'string' || !/^[a-z0-9][a-z0-9-]{1,23}$/.test(item)))) add(issues, `${path}.${field}`, 'market-tags', `${field} 格式不对`)
  if (entry.lang !== undefined && !['zh', 'en', 'both'].includes(entry.lang)) add(issues, `${path}.lang`, 'market-field', 'lang 格式不对')
  if (entry.dark !== undefined && typeof entry.dark !== 'boolean') add(issues, `${path}.dark`, 'market-field', 'dark 必须是布尔值')
  if (entry.license !== undefined && (typeof entry.license !== 'string' || entry.license.length > 32)) add(issues, `${path}.license`, 'market-field', 'license 格式不对')
  if (entry.author !== undefined) checkAuthor(entry.author, `${path}.author`, issues)
  if (entry.type !== 'style' && entry.screens !== undefined) checkScreens(entry.screens, `${path}.screens`, issues)
  if (entry.files !== undefined) checkFiles(entry.files, `${path}.files`, issues)
  if (entry.thumb !== undefined) checkMedia(entry.thumb, `${path}.thumb`, issues, `thumbs/${entry.id}.webp`)
  if (entry.shots !== undefined) {
    if (!Array.isArray(entry.shots) || entry.shots.length > 60) add(issues, `${path}.shots`, 'market-media', 'shots 必须是最多 60 项数组')
    else entry.shots.forEach((shot, index) => checkMedia(shot, `${path}.shots[${index}]`, issues, null))
  }
  if (entry.pack !== undefined) {
    if (!isRecord(entry.pack) || Object.keys(entry.pack).some((key) => !PACK_KEYS.has(key)) || !MARKET_VERSION_RE.test(String(entry.pack?.v || '')) || entry.pack.path !== `d/${entry.id}/${entry.rev}/`) add(issues, `${path}.pack`, 'market-pack', 'pack 必须指向 d/{id}/{rev}/ 且版本合法')
  }
  if (entry.os !== undefined && !['mac', 'windows', 'linux', 'web'].includes(entry.os)) add(issues, `${path}.os`, 'market-field', 'os 格式不对')
  if (entry.ai !== undefined && (!isRecord(entry.ai) || typeof entry.ai.generated !== 'boolean' || (entry.ai.tool !== undefined && (typeof entry.ai.tool !== 'string' || entry.ai.tool.length > 80)))) add(issues, `${path}.ai`, 'market-field', 'ai 格式不对')
  if (entry.derivedFrom !== undefined && (typeof entry.derivedFrom !== 'string' || entry.derivedFrom.length > 300)) add(issues, `${path}.derivedFrom`, 'market-field', 'derivedFrom 格式不对')
  if (entry.policy !== undefined && (!Number.isSafeInteger(entry.policy) || entry.policy < 1)) add(issues, `${path}.policy`, 'market-policy', 'policy 必须是正整数')
  if (entry.minPlugin !== undefined && (typeof entry.minPlugin !== 'string' || !/^\d+\.\d+\.\d+$/.test(entry.minPlugin))) add(issues, `${path}.minPlugin`, 'market-version', 'minPlugin 版本格式不对')
  if (entry.manifestSha256 !== undefined && !isSha256(entry.manifestSha256)) add(issues, `${path}.manifestSha256`, 'market-hash', 'manifestSha256 格式不对')
  if (entry.digest !== undefined && !isSha256(entry.digest)) add(issues, `${path}.digest`, 'market-hash', 'digest 格式不对')
  if (entry.bytes !== undefined && (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || entry.bytes > 100 * 1024 * 1024)) add(issues, `${path}.bytes`, 'market-size', 'bytes 格式不对')
  if (entry.palette !== undefined && !isRecord(entry.palette)) add(issues, `${path}.palette`, 'market-field', 'palette 必须是对象')
  if (entry.disclosure !== undefined && !isRecord(entry.disclosure)) add(issues, `${path}.disclosure`, 'market-field', 'disclosure 必须是对象')
  for (const field of ['featured', 'motion', 'dark']) if (entry[field] !== undefined && typeof entry[field] !== 'boolean') add(issues, `${path}.${field}`, 'market-field', `${field} 必须是布尔值`)
  for (const field of ['added', 'updated']) if (entry[field] !== undefined && (typeof entry[field] !== 'string' || Number.isNaN(Date.parse(entry[field])))) add(issues, `${path}.${field}`, 'market-date', `${field} 必须是 ISO 日期字符串`)
  if (entry.check !== undefined && !isRecord(entry.check)) add(issues, `${path}.check`, 'market-field', 'check 必须是对象')
  if (entry.shareHash !== undefined && (typeof entry.shareHash !== 'string' || !/^[0-9a-f]{32}$/.test(entry.shareHash))) add(issues, `${path}.shareHash`, 'market-hash', 'shareHash 格式不对')
  if (entry.tier !== undefined && !['S', 'A', 'B', 'archive'].includes(entry.tier)) add(issues, `${path}.tier`, 'market-field', 'tier 格式不对')
  if (entry.type === 'style' && entry.style !== undefined && !isRecord(entry.style)) add(issues, `${path}.style`, 'market-style', 'style type 条目必须提供风格对象')
  if (entry.style && typeof entry.style === 'object' && !Array.isArray(entry.style)) {
    const style = entry.style
    for (const field of ['dzh', 'den', 'nzh', 'nen']) if (style[field] !== undefined && (typeof style[field] !== 'string' || style[field].length > 1000)) add(issues, `${path}.style.${field}`, 'market-style', '风格说明文本长度或类型不对')
    if (style.head !== undefined && !['SANS', 'SERIF', 'ROUND', 'MONO', 'GROTESK'].includes(style.head)) add(issues, `${path}.style.head`, 'market-style', '字体分类不支持')
    if (style.c !== undefined && (!isRecord(style.c) || Object.values(style.c).some((color) => typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color)))) add(issues, `${path}.style.c`, 'market-style', '颜色必须为 #rrggbb')
  }
  if (entry.submission !== undefined && (typeof entry.submission !== 'string' || entry.submission.length > 300 || /[\u0000-\u001f\u007f]/.test(entry.submission) || !/^https:\/\/[^\s]+$/i.test(entry.submission))) add(issues, `${path}.submission`, 'market-field', 'submission 必须是 https 地址')
}

export function validateMarketEntry(entry, options = {}) {
  const issues = []
  checkEntry(entry, 'entry', issues, options.type || '')
  return { ok: issues.length === 0, issues }
}

export function validateMarketIndex(index, options = {}) {
  const issues = []
  if (!isRecord(index)) return { ok: false, issues: [{ path: '', code: 'market-index', message: '市场索引必须是对象' }] }
  if (Object.keys(index).some((key) => !INDEX_KEYS.has(key))) add(issues, '', 'market-unknown-field', '市场索引含有未定义字段')
  if (index.format !== MARKET_FORMAT) add(issues, 'format', 'market-format', `format 必须是 ${MARKET_FORMAT}`)
  if (index.policy !== undefined && index.policy !== MARKET_POLICY) add(issues, 'policy', 'market-policy', `policy 必须是 ${MARKET_POLICY}`)
  if (index.commit !== undefined && (typeof index.commit !== 'string' || index.commit.length > 64)) add(issues, 'commit', 'market-field', 'commit 格式不对')
  if (index.minPlugin !== undefined && (typeof index.minPlugin !== 'string' || !/^\d+\.\d+\.\d+$/.test(index.minPlugin))) add(issues, 'minPlugin', 'market-version', 'minPlugin 格式不对')
  if (index.title !== undefined) checkText(index.title, 'title', issues, 64)
  if (!Number.isSafeInteger(index.serial) || index.serial < 0) add(issues, 'serial', 'market-serial', 'serial 必须是非负整数')
  for (const field of ['generated', 'generatedAt']) if (index[field] !== undefined && (typeof index[field] !== 'string' || Number.isNaN(Date.parse(index[field])))) add(issues, field, 'market-date', `${field} 必须是 ISO 日期字符串`)
  const seen = new Set()
  for (const [field, expectedType] of [['designs', 'template'], ['systems', 'system'], ['styles', 'style']]) {
    if (index[field] === undefined) continue
    if (!Array.isArray(index[field])) {
      add(issues, field, 'market-index', `${field} 必须是数组`)
      continue
    }
    if (index[field].length > 10000) add(issues, field, 'market-count', `${field} 数量超出上限`)
    index[field].forEach((entry, index) => {
      checkEntry(entry, `${field}[${index}]`, issues, expectedType)
      if (entry && typeof entry.id === 'string') {
        if (seen.has(entry.id)) add(issues, `${field}[${index}].id`, 'market-duplicate', '同一市场索引内 id 不能重复')
        seen.add(entry.id)
      }
    })
  }
  if (index.sources !== undefined) {
    if (!isRecord(index.sources) || Object.keys(index.sources).some((key) => !['registries', 'cdn', 'packages'].includes(key))) add(issues, 'sources', 'market-sources', 'sources 字段格式不支持')
    else for (const field of ['registries', 'cdn']) if (index.sources[field] !== undefined && (!Array.isArray(index.sources[field]) || index.sources[field].some((value) => typeof value !== 'string' || value.length > 300))) add(issues, `sources.${field}`, 'market-sources', 'source 列表格式不对')
  }
  if (index.metadata !== undefined) {
    if (!isRecord(index.metadata) || Object.keys(index.metadata).some((key) => !META_KEYS.has(key))) add(issues, 'metadata', 'market-metadata', 'metadata 含有未定义字段')
    else for (const [key, values] of Object.entries(index.metadata)) if (!Array.isArray(values) || values.length > 1000 || values.some((value) => {
      if (typeof value === 'string') return value.length > 64
      return !isRecord(value) || typeof value.id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,23}$/.test(value.id) || Object.keys(value).some((field) => !['id', 'zh', 'en'].includes(field)) || (value.zh !== undefined && typeof value.zh !== 'string') || (value.en !== undefined && typeof value.en !== 'string')
    })) add(issues, `metadata.${key}`, 'market-metadata', '词表格式不对')
  }
  for (const field of ['revoked', 'restored']) if (index[field] !== undefined) {
    if (!Array.isArray(index[field]) || index[field].length > 10000) add(issues, field, 'market-revocation', '撤销列表格式不对')
    else index[field].forEach((item, itemIndex) => {
      if (!isRecord(item) || typeof item.id !== 'string' || !MARKET_ID_RE.test(item.id) || (item.rev !== undefined && !MARKET_REV_RE.test(item.rev))) add(issues, `${field}[${itemIndex}]`, 'market-revocation', '撤销记录 id/rev 格式不对')
    })
  }
  return { ok: issues.length === 0, issues }
}

export function createWorkIndex(works = [], options = {}) {
  if (!Array.isArray(works)) throw new TypeError('works 必须是数组')
  const output = []
  const seen = new Set()
  for (const work of works) {
    if (!isRecord(work)) continue
    const candidate = { ...work }
    const result = validateManifest(candidate, options)
    if (!result.ok) continue
    const id = typeof candidate.id === 'string' ? candidate.id : ''
    const key = id || `${candidate.title?.zh || candidate.title?.en || ''}:${candidate.entry || candidate.screens?.[0]?.file || ''}`
    if (seen.has(key)) continue
    seen.add(key)
    output.push(Object.freeze({
      id: id || null,
      type: candidate.type,
      title: candidate.title,
      description: candidate.description || {},
      kind: candidate.kind || null,
      entry: candidate.entry || candidate.screens?.[0]?.file || null,
      screens: candidate.screens?.map((screen) => ({ file: screen.file, title: screen.title || null })) || [],
      revision: candidate.revision || null,
      license: candidate.license || null,
      author: candidate.author || null,
      updatedAt: candidate.updatedAt || candidate.createdAt || null,
    }))
  }
  return Object.freeze(output)
}

export function indexDesignWorks(works, options = {}) {
  return createWorkIndex(works, options)
}

export function marketEntry(entry, options = {}) {
  const result = validateMarketEntry(entry, options)
  if (!result.ok) throw new Error(`市场条目无效: ${result.issues.map((item) => `${item.path} ${item.message}`).join('; ')}`)
  return Object.freeze({ ...entry })
}

export function createMarketIndex(input = {}) {
  const index = {
    format: MARKET_FORMAT,
    policy: MARKET_POLICY,
    serial: 0,
    designs: [],
    systems: [],
    styles: [],
    ...input,
  }
  const result = validateMarketIndex(index)
  if (!result.ok) throw new Error(`市场索引无效: ${result.issues.map((item) => `${item.path} ${item.message}`).join('; ')}`)
  return Object.freeze(index)
}
