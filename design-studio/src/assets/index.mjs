const DATA_BASE_URL = new URL('./data/', import.meta.url)
const COLLECTIONS = ['icon', 'font', 'photo', 'material', 'style', 'embedded-style', 'motion', 'frame']
const PREVIEW_FILES = Object.freeze(['object-previews.json', 'texture-previews.json', 'art-previews.json', 'photo-previews.json', 'design-previews.json', 'component-previews.json', 'icon-previews.json'])

export async function loadAssetPreviews(loadJson, includeIcons = false) {
  const files = PREVIEW_FILES.filter(file => includeIcons || file !== 'icon-previews.json')
  const groups = await Promise.all(files.map(async file => {
    try {
      const entries = await loadJson(file)
      return entries && typeof entries === 'object' && !Array.isArray(entries) ? entries : {}
    } catch {
      return {}
    }
  }))
  const images = Object.assign(Object.create(null), ...groups)
  return ({ type, id }) => {
    const url = images[type === 'icon' ? id : `${type}:${id}`]
    return typeof url === 'string' && url.startsWith(type === 'icon' ? 'data:image/svg+xml;base64,' : 'data:image/webp;base64,') ? url : ''
  }
}
const INDEX_ALIASES = {
  icons: 'icon',
  fonts: 'font',
  photos: 'photo',
  materials: 'material',
  styles: 'style',
  'embedded-styles': 'embedded-style',
  motions: 'motion',
  frames: 'frame',
}
const defaultLoadJson = async (url) => {
  if (typeof fetch !== 'function') throw new Error('A loadJson adapter is required when fetch is unavailable.')
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Asset index request failed (${response.status}): ${url}`)
  return response.json()
}

const cleanText = (value) => String(value ?? '').normalize('NFKC').toLocaleLowerCase().trim()
const asList = (value) => Array.isArray(value) ? value : value == null ? [] : [value]
const isAllowedRoot = (root) => {
  if (typeof root !== 'string' || !root.trim()) return false
  if (/^[a-z]:[\\\\/]/i.test(root) || root.startsWith('\\\\\\\\')) return true
  const scheme = root.match(/^([a-z][a-z\\d+.-]*):/i)?.[1]?.toLowerCase()
  if (!scheme) return true
  return ['file', 'http', 'https'].includes(scheme) && root.startsWith(`${scheme}://`)
}
const joinPath = (root, relativePath) => {
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(root)) return new URL(relativePath, root.endsWith('/') ? root : `${root}/`).href
  return `${root.replace(/[\\/]+$/, '')}/${relativePath}`
}

function safeRelativePath(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  const path = value.replace(/\\/g, '/')
  if (path.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(path)) return null
  const parts = path.split('/')
  if (parts.some((part) => !part || part === '.' || part === '..')) return null
  try {
    if (parts.some((part) => {
      const decoded = decodeURIComponent(part)
      return decoded === '.' || decoded === '..' || /[\\/]/.test(decoded)
    })) return null
  } catch {
    return null
  }
  return parts.join('/')
}

function sourceFor(collection, entry, manifest) {
  if (entry.source && typeof entry.source === 'object') return entry.source
  if (typeof entry.source === 'string' && entry.source) return { url: entry.source }
  if (collection.sources?.[entry.set]) return { name: entry.set, url: collection.sources[entry.set] }
  if (collection.source && typeof collection.source === 'object') return { ...collection.source }
  if (typeof collection.source === 'string' && collection.source) return { url: collection.source }
  return {
    name: manifest.upstream.name,
    url: manifest.upstream.repository,
    path: collection.sourceFile || collection.index,
  }
}

function licenseFor(collection, entry) {
  return entry.license || collection.license || 'NOT_DECLARED'
}

function resourceFor(type, entry, collection) {
  if (type === 'icon') return { package: collection.package, relativePath: entry.file }
  if (type === 'font') return { package: collection.package, relativePath: entry.file }
  if (type === 'photo') return { package: collection.package, relativePath: `photos/${entry.id}.jpg` }
  if (type === 'material') return { package: collection.package.replace('{kind}', entry.kind), relativePath: `${entry.kind}/${entry.id}.webp` }
  if (type === 'motion') return { package: collection.package, relativePath: `assets/motion/${entry.id}.html` }
  if (type === 'frame') return { package: collection.package, relativePath: `skills/ui-design/frames/dsh/${entry.file}` }
  return null
}

function recordFor(type, entry, collection, manifest) {
  const styleType = type === 'embedded-style' ? 'embedded-style' : type
  const keywords = [
    entry.id,
    entry.name,
    entry.zh,
    entry.en,
    entry.family,
    entry.alt,
    entry.altEn,
    entry.look,
    entry.desc,
    entry.desc_en,
    entry.dzh,
    entry.den,
    entry.nzh,
    entry.nen,
    entry.hint,
    entry.hint_en,
    entry.cat,
    entry.theme,
    entry.kind,
    entry.set,
    entry.weight,
    entry.lang,
    entry.needs,
    entry.play,
    ...(Array.isArray(entry.tags) ? entry.tags : []),
    ...(Array.isArray(entry.fits) ? entry.fits.flat() : []),
  ].filter((x) => typeof x === 'string' && x)
  if (type === 'style' || type === 'embedded-style') keywords.push('style', '风格', type === 'embedded-style' ? 'embedded' : 'normal')
  const resource = resourceFor(type, entry, collection)
  return {
    ...entry,
    type: styleType,
    category: entry.cat || entry.theme || (type === 'embedded-style' ? 'embedded' : type),
    title: entry.zh || entry.name || entry.family || entry.alt || entry.id,
    keywords: [...new Set(keywords)],
    license: licenseFor(collection, entry),
    source: sourceFor(collection, entry, manifest),
    provenance: {
      upstream: manifest.upstream.name,
      upstreamVersion: manifest.upstream.version,
      index: collection.index,
      upstreamPath: collection.sourceFile || null,
      indexPackage: collection.package,
      indexPackageVersion: collection.packageVersion || null,
    },
    resource,
  }
}

function normalizeIndex(type, raw, collection, manifest) {
  if (type === 'frame') {
    return asList(raw[collection.entries]).flatMap((frame) => asList(frame.frames).map((position) => recordFor(type, {
      ...position,
      id: `${frame.id}:${position.id}`,
      parentId: frame.id,
      name: position.name,
      nameEn: frame.nameEn,
      desc: position.desc || frame.desc,
      slots: position.slots,
      file: position.file,
    }, collection, manifest)))
  }
  return asList(raw[collection.entries]).map((entry) => recordFor(type, entry, collection, manifest))
}

function termsOf(query, vocabulary) {
  const raw = cleanText(query)
  if (!raw) return []
  const terms = new Set(raw.split(/[\s,，、;；:：/|+&()（）\[\]【】"'“”]+/).filter(Boolean))
  terms.add(raw)
  for (const word of vocabulary) {
    const value = cleanText(word)
    if (value.length > 1 && /[\u3400-\u9fff]/u.test(value) && raw.includes(value)) terms.add(value)
  }
  return [...terms]
}

function scoreRecord(record, terms) {
  const values = [record.id, record.title, record.name, record.nameEn, record.zh, record.en, record.family, record.alt, record.altEn, record.desc, record.desc_en, record.dzh, record.den, record.nzh, record.nen, record.look, record.cat, record.theme, record.kind, record.set, record.weight, record.license, record.source?.name, record.source?.author, record.source?.url, ...record.keywords]
    .filter((value) => typeof value === 'string')
    .map(cleanText)
  let score = 0
  for (const term of terms) {
    if (record.id && cleanText(record.id) === term) score += 100
    else if (values.some((value) => value === term)) score += 16
    else if (values.some((value) => value.includes(term))) score += 4
  }
  return score
}

export function filterAssets(items, filters = {}) {
  const typeSet = new Set(asList(filters.types ?? filters.type).map((x) => INDEX_ALIASES[x] || x))
  const categories = new Set(asList(filters.categories ?? filters.category).map(cleanText))
  const licenses = new Set(asList(filters.licenses ?? filters.license).map(cleanText))
  const sets = new Set(asList(filters.set).map(cleanText))
  const themes = new Set(asList(filters.theme).map(cleanText))
  return items.filter((item) => {
    if (typeSet.size && !typeSet.has(item.type)) return false
    if (categories.size && !categories.has(cleanText(item.category))) return false
    if (licenses.size && !licenses.has(cleanText(item.license))) return false
    if (sets.size && !sets.has(cleanText(item.set))) return false
    if (themes.size && !themes.has(cleanText(item.theme))) return false
    if (filters.builtinOnly && !item.builtin) return false
    if (filters.package && item.resource?.package !== filters.package) return false
    return true
  })
}

export function resolveResourcePath(resource, roots = {}) {
  if (!resource || typeof resource !== 'object') return { status: 'invalid', path: null }
  const relativePath = safeRelativePath(resource.relativePath)
  if (!relativePath || typeof resource.package !== 'string' || !resource.package) return { status: 'invalid', path: null }
  const root = roots[resource.package]
  if (typeof root !== 'string' || !root.trim()) {
    return { status: 'unmapped', package: resource.package, relativePath, path: null }
  }
  if (!isAllowedRoot(root)) return { status: 'invalid', package: resource.package, relativePath, path: null }
  try {
    return { status: 'resolved', package: resource.package, relativePath, path: joinPath(root, relativePath) }
  } catch {
    return { status: 'invalid', package: resource.package, relativePath, path: null }
  }
}

export function createAssetCatalog({ baseUrl = DATA_BASE_URL, loadJson = defaultLoadJson, roots = {}, data = {} } = {}) {
  const indexCache = new Map()
  let manifestPromise
  const manifest = async () => {
    const inlineManifest = data['manifest.json'] || data.manifest
    if (inlineManifest) return inlineManifest
    manifestPromise ||= loadJson(new URL('manifest.json', baseUrl).href)
    return manifestPromise
  }
  const loadIndex = async (type, currentManifest) => {
    const collection = currentManifest.collections[type]
    const cacheKey = `${type}:${collection.index}`
    if (indexCache.has(cacheKey)) return indexCache.get(cacheKey)
    const inlineIndex = data[collection.index] || data[type]
    const source = inlineIndex
      ? Promise.resolve(inlineIndex)
      : loadJson(new URL(collection.index, baseUrl).href)
    const promise = source.then((raw) => {
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw[collection.entries])) throw new TypeError(`Invalid asset index: ${collection.index}`)
      return normalizeIndex(type, raw, collection, currentManifest)
    })
    indexCache.set(cacheKey, promise)
    try {
      return await promise
    } catch (error) {
      indexCache.delete(cacheKey)
      throw error
    }
  }
  const load = async ({ types, refresh = false } = {}) => {
    if (refresh) {
      indexCache.clear()
      manifestPromise = undefined
    }
    const currentManifest = await manifest()
    const requested = types == null ? Object.keys(currentManifest.collections) : asList(types).map((type) => INDEX_ALIASES[type] || type)
    const uniqueTypes = [...new Set(requested)]
    for (const type of uniqueTypes) if (!currentManifest.collections[type]) throw new RangeError(`Unknown asset type: ${type}`)
    const groups = await Promise.all(uniqueTypes.map(async (type) => loadIndex(type, currentManifest)))
    return groups.flat()
  }
  const search = async (query = '', options = {}) => {
    const items = filterAssets(await load({ types: options.types ?? options.type }), options)
    if (!String(query || '').trim()) return items
    const vocabulary = items.flatMap((item) => item.keywords)
    const terms = termsOf(query, vocabulary)
    return items.map((item, position) => ({ item, position, score: scoreRecord(item, terms) }))
      .filter((row) => row.score > 0)
      .sort((a, b) => b.score - a.score || a.position - b.position)
      .slice(0, options.limit == null ? undefined : Math.max(0, Math.floor(Number(options.limit)) || 0))
      .map((row) => row.item)
  }
  const find = async (type, id) => {
    const canonicalType = INDEX_ALIASES[type] || type
    return (await load({ types: [canonicalType] })).find((item) => item.id === id) || null
  }
  const readInlineAsset = async (type, id) => {
    const canonicalType = INDEX_ALIASES[type] || type
    const item = await find(canonicalType, id)
    if (!item) return null
    if (canonicalType !== 'icon' || !item.builtin) return null
    const inlineData = data['icons-builtin.json'] || data.iconsBuiltin || await loadJson(new URL('icons-builtin.json', baseUrl).href)
    const content = inlineData?.[item.id]
    return typeof content === 'string' ? { type: 'image/svg+xml', content } : null
  }
  const resolveAssetPath = async (type, id, overrides = {}) => {
    const item = typeof type === 'object' && type !== null ? type : await find(type, id)
    if (!item) return { status: 'not-found', path: null }
    return resolveResourcePath(item.resource, { ...roots, ...overrides })
  }
  const filter = async (options = {}) => filterAssets(await load({ types: options.types ?? options.type }), options)
  return Object.freeze({ load, search, filter, find, readInlineAsset, resolveAssetPath, resolveResourcePath: (resource, overrides = {}) => resolveResourcePath(resource, { ...roots, ...overrides }), manifest })
}

export { COLLECTIONS, DATA_BASE_URL, PREVIEW_FILES }
export default createAssetCatalog
