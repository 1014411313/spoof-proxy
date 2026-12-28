import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createResourceIndex } from './index.mjs'

const DEFAULT_VENDOR_ROOT = fileURLToPath(new URL('../../vendor/dsh-design-studio/', import.meta.url))
const ICON_SOURCE_BY_SET = Object.freeze({
  tabler: { name: 'Tabler Icons', url: 'https://github.com/tabler/tabler-icons' },
  phosphor: { name: 'Phosphor Icons', url: 'https://github.com/phosphor-icons/core' },
})
const MATERIAL_LICENSE = 'CC0-1.0'
const FONT_LICENSE = 'OFL-1.1'

function readJson(root, relativePath) {
  const file = path.resolve(root, relativePath)
  const text = readFileSync(file, 'utf8')
  return JSON.parse(text.replace(/^\uFEFF/, ''))
}

function strings(values) {
  return Array.isArray(values) ? values.filter((item) => typeof item === 'string') : []
}

function packageSource(index, extra = {}) {
  return { name: index.package, package: index.package, version: index.version, ...extra }
}

export function normalizeVendorIndexes(indexes) {
  if (!indexes || typeof indexes !== 'object' || Array.isArray(indexes)) throw new TypeError('vendor indexes must be an object')
  const { icons, fonts, photos, materials, motions = [], frames = [] } = indexes
  for (const [name, entries] of [['motions', motions], ['frames', frames]]) if (!Array.isArray(entries)) throw new TypeError(`${name} must be an array`)
  const resources = []
  if (icons) {
    if (!Array.isArray(icons.icons)) throw new TypeError('icons index must contain an icons array')
    for (const item of icons.icons) {
      const iconSet = String(item.set ?? '').toLocaleLowerCase()
      resources.push({
        kind: 'icon', id: item.id, title: item.zh || item.name || item.id,
        description: item.name || '', tags: [...strings(item.tags), item.cat, item.set, item.weight].filter(Boolean),
        sha256: item.sha256 ?? null, size: item.size ?? null, file: item.file ?? '', license: icons.license ?? null,
        source: packageSource(icons, ICON_SOURCE_BY_SET[iconSet] ?? {}),
        metadata: { set: item.set ?? null, weight: item.weight ?? null, category: item.cat ?? null, viewBox: item.viewBox ?? null, builtin: item.builtin ?? null },
      })
    }
  }
  if (fonts) {
    if (!Array.isArray(fonts.fonts)) throw new TypeError('fonts index must contain a fonts array')
    for (const item of fonts.fonts) {
      resources.push({
        kind: 'font', id: item.id, title: item.zh || item.family || item.id,
        description: [item.family, item.nzh, item.nen].filter(Boolean).join(' — '), tags: [item.family, item.en, item.cat, item.lang, item.subset].filter((value) => typeof value === 'string'),
        sha256: item.sha256 ?? null, size: item.size ?? null, file: item.file ?? '', license: item.license ?? fonts.license ?? FONT_LICENSE,
        source: packageSource(fonts, item.source ? { url: item.source } : {}),
        metadata: { family: item.family ?? null, language: item.lang ?? null, category: item.cat ?? null, weights: item.weights ?? null, subset: item.subset ?? null },
      })
    }
  }
  if (photos) {
    if (!Array.isArray(photos.photos)) throw new TypeError('photos index must contain a photos array')
    for (const item of photos.photos) {
      resources.push({
        kind: 'photo', id: item.id, title: item.alt || item.id, description: item.altEn || '', tags: [item.theme, ...strings(item.tags)],
        sha256: item.sha256 ?? null, size: item.size ?? null, dimensions: { width: item.w, height: item.h }, file: `photos/${item.id}.jpg`,
        license: photos.license ?? null, source: packageSource(photos, { name: 'AI-generated sample photo' }),
        metadata: { theme: item.theme ?? null, alt: item.alt ?? null, altEn: item.altEn ?? null },
      })
    }
  }
  if (materials) {
    if (!Array.isArray(materials.items)) throw new TypeError('materials index must contain an items array')
    for (const item of materials.items) {
      const pack = materials.packs?.[item.kind]
      resources.push({
        kind: 'material', id: item.id, title: item.alt || item.id,
        description: [item.altEn, item.look].filter(Boolean).join(' — '), tags: [item.theme, ...strings(item.tags), ...(Array.isArray(item.fits) ? item.fits.flat().filter((tag) => typeof tag === 'string') : [])],
        sha256: item.sha256 ?? null, size: item.size ?? null, dimensions: { width: item.w, height: item.h }, file: `${item.kind}/${item.id}.webp`,
        license: materials.license ?? MATERIAL_LICENSE,
        source: { name: 'The Cleveland Museum of Art', url: item.source ?? '', package: pack?.package ?? '', version: pack?.version ?? '' },
        metadata: { subtype: item.kind ?? null, theme: item.theme ?? null, hex: item.hex ?? [], on: item.on ?? null, paper: item.paper ?? null, quiet: item.quiet ?? null },
      })
    }
  }
  for (const item of motions) {
    if (!item || typeof item !== 'object') throw new TypeError('motion entries must be objects')
    const motionSource = item.source && typeof item.source === 'object' ? item.source : null
    const motionSourceUrl = typeof item.source === 'string' ? item.source : motionSource?.url ?? ''
    resources.push({
      kind: 'motion', id: item.id, title: item.zh || item.en || item.id,
      description: [item.en, item.desc, item.desc_en].filter(Boolean).join(' — '), tags: [item.cat, item.needs, item.play, ...strings(item.tags)].filter(Boolean),
      sha256: item.sha256 ?? null, size: item.size ?? null, file: item.file ?? (item.id ? `assets/motion/${item.id}.html` : ''),
      license: motionSource?.license ?? null,
      source: motionSource || motionSourceUrl ? { name: motionSource?.name ?? '', url: motionSourceUrl, package: 'dsh-design-studio', version: '' } : { name: 'dsh-design-studio', package: 'dsh-design-studio', version: '' },
      metadata: { category: item.cat ?? null, needs: item.needs ?? null, play: item.play ?? null },
    })
  }
  for (const frame of frames) {
    if (!frame || typeof frame !== 'object') throw new TypeError('frame entries must be objects')
    resources.push({
      kind: 'frame', id: frame.id, title: frame.zh || frame.name || frame.id,
      description: frame.desc ?? frame.description ?? '', tags: strings(frame.tags),
      sha256: frame.sha256 ?? null, size: frame.size ?? null, file: frame.file ?? '', license: frame.license ?? null,
      source: frame.source ?? null, metadata: frame.metadata ?? {},
    })
  }
  return resources
}

function readMotionMetas(root) {
  const motionDir = path.join(root, 'assets', 'motion')
  return readdirSync(motionDir).filter((name) => /^[a-z][a-z0-9-]{1,40}\.html$/.test(name)).map((name) => {
    const html = readFileSync(path.join(motionDir, name), 'utf8')
    const match = html.match(/<script type="application\/json" id="meta">([\s\S]*?)<\/script>/)
    if (!match) return null
    try {
      const meta = JSON.parse(match[1])
      if (meta.id !== name.slice(0, -5)) return null
      return { ...meta, file: `assets/motion/${name}` }
    } catch {
      return null
    }
  }).filter(Boolean)
}

export function loadVendorIndexes({ root = DEFAULT_VENDOR_ROOT, includeMotion = false, motionEntries = null, frameEntries = null, includeBundledFrames = false } = {}) {
  const indexes = {
    icons: readJson(root, 'lib/icons-index.json'),
    fonts: readJson(root, 'lib/fonts-index.json'),
    photos: readJson(root, 'lib/photos-index.json'),
    materials: readJson(root, 'lib/materials-index.json'),
  }
  let motions = motionEntries
  if (motions == null && includeMotion) motions = readMotionMetas(root)
  let frames = frameEntries
  if (frames == null && includeBundledFrames) {
    const manifest = readJson(root, 'skills/ui-design/frames/dsh/frame.json')
    frames = (manifest.frames ?? []).map((frame) => ({
      id: `${manifest.id}-${frame.id}`, name: `${manifest.name} — ${frame.name}`, desc: frame.desc ?? manifest.desc ?? '',
      file: `skills/ui-design/frames/${manifest.id}/${frame.file}`, license: 'MIT',
      source: { name: 'dsh-design-studio', package: 'dsh-design-studio' },
      metadata: { frameId: frame.id, manifestId: manifest.id, size: manifest.size, slots: frame.slots ?? {}, dshSlot: frame.dshSlot ?? null },
    }))
  }
  return normalizeVendorIndexes({ ...indexes, motions: motions ?? [], frames: frames ?? [] })
}

export function createVendorResourceIndex(options = {}) {
  const { indexOptions = {}, ...loaderOptions } = options
  return createResourceIndex(loadVendorIndexes(loaderOptions), indexOptions)
}
