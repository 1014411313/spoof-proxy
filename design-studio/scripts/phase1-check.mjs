import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const LIMITS = Object.freeze({
  pageBytes: 2 * 1024 * 1024,
  runtimeEntryBytes: 2 * 1024 * 1024,
  iconBytes: 256 * 1024,
  dependencyFileBytes: 256 * 1024,
  packageAssetBytes: 32 * 1024 * 1024,
})

const PROBE_BASELINE = Object.freeze({
  'pages/probe.html': '660e5c76785c5a2bb2600ca0c76dd269ae54aa488808e72d3ee278a2dc0d4802',
  'pages/sample.html': '6f71318ff8250cfaedebdfbd7b599c106c9626993ebd19f36ea78916c332d880',
  'plugin.json': '425edbb4c99123eb555cfc54d28df8e72da68a0788ab5841f7b376fa2c344c48',
})

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const MANIFEST_FIELDS = new Set(['$schema', 'manifestVersion', 'id', 'name', 'version', 'publisher', 'repository', 'description', 'license', 'icon', 'engines', 'runtime', 'contributes', 'configPage'])
const CONTRIBUTION_FIELDS = new Set(['skills', 'agents', 'tools', 'hooks', 'modelAccess', 'mcp', 'providers', 'executionBackends', 'workflows', 'sessions', 'workspaceTools', 'uiEntries', 'shizuku', 'overlay', 'backup', 'configPage'])
const numericVersion = (value) => typeof value === 'string' && value.split('.').length === 3
  && value.split('.').every((part) => part.length > 0 && [...part].every((char) => char >= '0' && char <= '9'))
const validPluginApiRange = (value) => {
  if (typeof value !== 'string') return false
  const range = value.trim()
  if (range.startsWith('^') || range.startsWith('~')) return numericVersion(range.slice(1))
  if (numericVersion(range)) return true
  const [lower, upper, ...rest] = range.split(/\s+/)
  return rest.length === 0 && lower?.startsWith('>=') && upper?.startsWith('<')
    && numericVersion(lower.slice(2)) && numericVersion(upper.slice(1))
}
const inside = (root, target) => {
  const relative = path.relative(root, target)
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

export function normalizePackagePath(input) {
  if (typeof input !== 'string' || !input.trim()) return { ok: false, code: 'empty-path' }
  const raw = input.trim()
  if (raw.includes('\\') || path.isAbsolute(raw) || /^[a-z]:/i.test(raw)) return { ok: false, code: 'absolute-or-invalid-path' }
  const segments = raw.split('/')
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return { ok: false, code: 'unsafe-path-segment' }
  return { ok: true, relative: segments.join('/') }
}

function packagePath(root, input) {
  const normalized = normalizePackagePath(input)
  if (!normalized.ok) return normalized
  const segments = normalized.relative.split('/')
  const rootPath = path.resolve(root)
  const resolvedPath = path.resolve(rootPath, ...segments)
  if (!inside(rootPath, resolvedPath)) return { ok: false, code: 'path-outside-project' }
  if (!existsSync(resolvedPath)) return { ok: false, code: 'missing-file', path: resolvedPath }
  let realRoot
  let realPath
  try {
    realRoot = realpathSync(rootPath)
    realPath = realpathSync(resolvedPath)
  } catch {
    return { ok: false, code: 'unreadable-path', path: resolvedPath }
  }
  if (!inside(realRoot, realPath)) return { ok: false, code: 'symlink-outside-project', path: resolvedPath }
  let stat
  try {
    stat = statSync(realPath)
  } catch {
    return { ok: false, code: 'unreadable-path', path: resolvedPath }
  }
  if (!stat.isFile()) return { ok: false, code: 'not-a-file', path: resolvedPath }
  return { ok: true, path: resolvedPath, relative: segments.join('/'), size: stat.size }
}

function pushReference(references, value, field, maxBytes) {
  if (typeof value === 'string' && value.trim()) references.push({ value: value.trim(), field, maxBytes })
}

export function collectManifestReferences(manifest) {
  const references = []
  if (isObject(manifest.runtime)) {
    pushReference(references, manifest.runtime.entry, 'runtime.entry', LIMITS.runtimeEntryBytes)
    if (isObject(manifest.runtime.dependencies)) {
      pushReference(references, manifest.runtime.dependencies.file, 'runtime.dependencies.file', LIMITS.dependencyFileBytes)
    }
  }
  if (typeof manifest.icon === 'string' && /\.(?:png|webp)$/i.test(manifest.icon)) {
    pushReference(references, manifest.icon, 'icon', LIMITS.iconBytes)
  }
  pushReference(references, manifest.configPage, 'configPage', LIMITS.pageBytes)

  const contributes = isObject(manifest.contributes) ? manifest.contributes : {}
  pushReference(references, contributes.configPage, 'contributes.configPage', LIMITS.pageBytes)
  for (const [group, field, maxBytes] of [
    ['skills', 'file', LIMITS.packageAssetBytes],
    ['agents', 'file', LIMITS.packageAssetBytes],
    ['tools', 'inputSchema', LIMITS.dependencyFileBytes],
    ['mcp', 'file', LIMITS.dependencyFileBytes],
    ['workspaceTools', 'pageFile', LIMITS.pageBytes],
    ['uiEntries', 'page', LIMITS.pageBytes],
  ]) {
    const entries = contributes[group]
    if (!Array.isArray(entries)) continue
    entries.forEach((entry, index) => {
      if (isObject(entry)) pushReference(references, entry[field], `contributes.${group}[${index}].${field}`, maxBytes)
    })
  }
  if (isObject(contributes.overlay) && Array.isArray(contributes.overlay.surfaces)) {
    contributes.overlay.surfaces.forEach((surface, index) => {
      if (isObject(surface)) pushReference(references, surface.page, `contributes.overlay.surfaces[${index}].page`, LIMITS.pageBytes)
    })
  }
  return references
}

function validateManifestStructure(manifest) {
  const errors = []
  const required = ['manifestVersion', 'id', 'name', 'version', 'publisher', 'repository', 'description', 'license', 'engines', 'contributes']
  if (!isObject(manifest)) return [{ field: 'plugin.json', code: 'expected-object' }]
  for (const field of Object.keys(manifest)) {
    if (!MANIFEST_FIELDS.has(field)) errors.push({ field, code: 'unsupported-top-level-field' })
  }
  for (const field of required) {
    if (!Object.hasOwn(manifest, field)) errors.push({ field, code: 'required-field-missing' })
  }
  if (manifest.manifestVersion !== 1) errors.push({ field: 'manifestVersion', code: 'must-equal-1' })
  if (typeof manifest.id !== 'string' || !/^[a-z][a-z0-9-]{0,31}\.[a-z][a-z0-9-]{0,31}$/.test(manifest.id)) {
    errors.push({ field: 'id', code: 'invalid-plugin-id' })
  }
  if (typeof manifest.publisher !== 'string' || typeof manifest.id !== 'string' || manifest.publisher !== manifest.id.split('.')[0]) {
    errors.push({ field: 'publisher', code: 'publisher-must-match-id-prefix' })
  }
  if (typeof manifest.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(manifest.version)) {
    errors.push({ field: 'version', code: 'invalid-semver' })
  }
  for (const field of ['name', 'description']) {
    const value = manifest[field]
    const valid = typeof value === 'string' || isObject(value) && Object.values(value).length > 0
      && Object.values(value).every((text) => typeof text === 'string')
    if (!valid) errors.push({ field, code: 'expected-text-or-language-map' })
  }
  try {
    const repository = new URL(manifest.repository)
    if (repository.protocol !== 'https:' || repository.username || repository.password || repository.search || repository.hash) {
      errors.push({ field: 'repository', code: 'expected-public-https-url' })
    }
  } catch {
    errors.push({ field: 'repository', code: 'expected-https-url' })
  }
  if (!isObject(manifest.engines) || !validPluginApiRange(manifest.engines.pluginApi)) {
    errors.push({ field: 'engines.pluginApi', code: 'required-version-range' })
  }
  const contributes = isObject(manifest.contributes) ? manifest.contributes : {}
  for (const field of Object.keys(contributes)) {
    if (!CONTRIBUTION_FIELDS.has(field)) errors.push({ field: `contributes.${field}`, code: 'unsupported-contribution' })
  }
  if (!isObject(manifest.contributes) || !Object.values(contributes).some((value) =>
    Array.isArray(value) ? value.length > 0 : isObject(value) ? Object.keys(value).length > 0 : typeof value === 'string' && value.length > 0)) {
    errors.push({ field: 'contributes', code: 'expected-non-empty-contribution' })
  }
  if (isObject(manifest.runtime)) {
    const runtimeFields = new Set(['type', 'entry', 'command', 'dependencies', 'resident', 'timeoutMs', 'idleTimeoutMs', 'startupTimeoutMs', 'maxRestarts', 'restartDelayMs', 'env'])
    for (const field of Object.keys(manifest.runtime)) {
      if (!runtimeFields.has(field)) errors.push({ field: `runtime.${field}`, code: 'unsupported-runtime-field' })
    }
    if (manifest.runtime.dependencies !== undefined) {
      const dependencies = manifest.runtime.dependencies
      if (!isObject(dependencies) || !['npm', 'pip'].includes(dependencies.tool) || typeof dependencies.file !== 'string') {
        errors.push({ field: 'runtime.dependencies', code: 'invalid-dependency-reference' })
      }
    }
    if (manifest.runtime.resident !== undefined && typeof manifest.runtime.resident !== 'boolean') {
      errors.push({ field: 'runtime.resident', code: 'expected-boolean' })
    }
    if (!['javascript', 'python'].includes(manifest.runtime.type)) errors.push({ field: 'runtime.type', code: 'unsupported-runtime-type' })
    if (typeof manifest.runtime.entry !== 'string' || !manifest.runtime.entry.trim()) errors.push({ field: 'runtime.entry', code: 'required-entry' })
    if (typeof manifest.runtime.entry === 'string' && manifest.runtime.type === 'javascript' && !/\.(?:js|mjs|cjs)$/i.test(manifest.runtime.entry)) {
      errors.push({ field: 'runtime.entry', code: 'javascript-entry-extension' })
    }
    if (typeof manifest.runtime.entry === 'string' && manifest.runtime.type === 'python' && !/\.py$/i.test(manifest.runtime.entry)) {
      errors.push({ field: 'runtime.entry', code: 'python-entry-extension' })
    }
  }
  const runtimeRequired = ['tools', 'hooks', 'executionBackends', 'workflows', 'sessions'].some((group) =>
    Array.isArray(contributes[group]) && contributes[group].length > 0)
    || Array.isArray(contributes.uiEntries) && contributes.uiEntries.some((entry) => isObject(entry) && typeof entry.handler === 'string')
  if (runtimeRequired && !isObject(manifest.runtime)) errors.push({ field: 'runtime', code: 'runtime-required-for-handlers' })
  if (isObject(contributes.modelAccess) && typeof contributes.modelAccess.purpose !== 'string') {
    errors.push({ field: 'contributes.modelAccess.purpose', code: 'required-purpose' })
  }
  if (typeof contributes.configPage === 'string' && !contributes.configPage.trim()) {
    errors.push({ field: 'contributes.configPage', code: 'required-page-path' })
  }
  for (const group of ['skills', 'agents', 'tools', 'hooks', 'mcp', 'providers', 'workspaceTools', 'uiEntries']) {
    if (!Object.hasOwn(manifest.contributes || {}, group)) continue
    const entries = manifest.contributes[group]
    if (!Array.isArray(entries)) {
      errors.push({ field: `contributes.${group}`, code: 'expected-array' })
      continue
    }
    const ids = new Set()
    entries.forEach((entry, index) => {
      const field = `contributes.${group}[${index}]`
      if (!isObject(entry)) {
        errors.push({ field, code: 'expected-object' })
        return
      }
      if (typeof entry.id !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(entry.id)) errors.push({ field: `${field}.id`, code: 'required-id' })
      else if (ids.has(entry.id)) errors.push({ field: `${field}.id`, code: 'duplicate-id' })
      else ids.add(entry.id)
      const requiredFields = {
        skills: ['file'],
        agents: ['file'],
        tools: ['title', 'inputSchema', 'handler'],
        hooks: ['event', 'handler'],
        mcp: ['file'],
        providers: ['name', 'format', 'baseUrl'],
        workspaceTools: ['title', 'pageFile'],
      }[group] || []
      for (const key of requiredFields) {
        const value = entry[key]
        const present = typeof value === 'string' ? value.trim().length > 0 : isObject(value) && Object.keys(value).length > 0
        if (!present) errors.push({ field: `${field}.${key}`, code: 'required-value' })
      }
      if (group === 'uiEntries') {
        const hasPage = typeof entry.page === 'string' && entry.page.trim().length > 0
        const hasHandler = typeof entry.handler === 'string' && entry.handler.trim().length > 0
        if (hasPage === hasHandler) errors.push({ field, code: 'exactly-one-of-page-or-handler-required' })
        if (typeof entry.slot !== 'string' || !entry.slot.trim()) errors.push({ field: `${field}.slot`, code: 'required-slot' })
      }
    })
  }
  return errors
}

function resolveLocalAsset(pageRelative, rawValue) {
  const value = rawValue.trim().split(/[?#]/, 1)[0]
  if (!value || value.startsWith('#')) return null
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) return null
  if (value.startsWith('/__aicode/')) return null
  if (value.startsWith('//')) return null
  if (value.includes('\\')) return { ok: false, code: 'asset-path-invalid-separator' }
  if (value.startsWith('/')) return { ok: true, relative: value.slice(1) }
  const stack = path.posix.dirname(pageRelative) === '.' ? [] : path.posix.dirname(pageRelative).split('/')
  for (const segment of value.split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (!stack.length) return { ok: false, code: 'asset-path-outside-project' }
      stack.pop()
    } else stack.push(segment)
  }
  return stack.length ? { ok: true, relative: stack.join('/') } : null
}

function resourceValuesFromTag(tagName, attributes, pagePath) {
  const refs = []
  const get = (name) => attributes.get(name) || ''
  if (['script', 'img', 'source', 'video', 'audio', 'track', 'iframe', 'embed'].includes(tagName)) {
    pushReference(refs, get('src'), `${pagePath}:${tagName}[src]`, LIMITS.packageAssetBytes)
  }
  if (tagName === 'video') pushReference(refs, get('poster'), `${pagePath}:video[poster]`, LIMITS.packageAssetBytes)
  if (tagName === 'object') pushReference(refs, get('data'), `${pagePath}:object[data]`, LIMITS.packageAssetBytes)
  if (tagName === 'link') {
    const rel = get('rel').toLowerCase().split(/\s+/)
    if (rel.some((item) => ['stylesheet', 'icon', 'preload', 'modulepreload', 'manifest', 'prefetch'].includes(item))) {
      pushReference(refs, get('href'), `${pagePath}:link[href]`, LIMITS.packageAssetBytes)
    }
  }
  if (attributes.has('srcset') && ['img', 'source'].includes(tagName)) {
    for (const candidate of get('srcset').split(',')) pushReference(refs, candidate.trim().split(/\s+/)[0], `${pagePath}:${tagName}[srcset]`, LIMITS.packageAssetBytes)
  }
  for (const [name, value] of attributes) {
    if (name === 'style') {
      for (const match of value.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s][^)]*?))\s*\)/gi)) {
        pushReference(refs, match[1] ?? match[2] ?? match[3], `${pagePath}:style-url`, LIMITS.packageAssetBytes)
      }
    }
  }
  return refs
}

export function collectPageAssetReferences(html, pagePath = 'page.html') {
  const references = []
  const tagRe = /<\s*([a-z][\w:-]*)\b([^<>]*?)>/gi
  for (const match of html.matchAll(tagRe)) {
    const tagName = match[1].toLowerCase()
    const attributes = new Map()
    const attrRe = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
    for (const attr of match[2].matchAll(attrRe)) {
      attributes.set(attr[1].toLowerCase(), attr[2] ?? attr[3] ?? attr[4] ?? '')
    }
    references.push(...resourceValuesFromTag(tagName, attributes, pagePath))
  }
  for (const match of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    for (const url of match[1].matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s][^)]*?))\s*\)/gi)) {
      pushReference(references, url[1] ?? url[2] ?? url[3], `${pagePath}:inline-style-url`, LIMITS.packageAssetBytes)
    }
  }
  return references
}

function auditPageAssets(root, pageRelative, errors, visited = new Set()) {
  if (visited.has(pageRelative)) return
  visited.add(pageRelative)
  const page = packagePath(root, pageRelative)
  if (!page.ok) {
    errors.push({ field: pageRelative, code: page.code })
    return
  }
  if (page.size > LIMITS.pageBytes) errors.push({ field: pageRelative, code: 'page-size-limit' })
  const source = readFileSync(page.path, 'utf8')
  const references = collectPageAssetReferences(source, pageRelative)
  if (/\.css$/i.test(pageRelative)) {
    for (const match of source.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s][^)]*?))\s*\)/gi)) {
      pushReference(references, match[1] ?? match[2] ?? match[3], `${pageRelative}:css-url`, LIMITS.packageAssetBytes)
    }
    for (const match of source.matchAll(/@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^\s;)]+))/gi)) {
      pushReference(references, match[1] ?? match[2] ?? match[3], `${pageRelative}:css-import`, LIMITS.packageAssetBytes)
    }
  }
  for (const reference of references) {
    const normalizedAsset = resolveLocalAsset(pageRelative, reference.value)
    if (!normalizedAsset) continue
    if (!normalizedAsset.ok) {
      errors.push({ field: reference.field, value: reference.value, code: normalizedAsset.code })
      continue
    }
    const assetRelative = normalizedAsset.relative
    const asset = packagePath(root, assetRelative)
    if (!asset.ok) {
      errors.push({ field: reference.field, value: reference.value, code: asset.code })
      continue
    }
    if (asset.size > reference.maxBytes) {
      errors.push({ field: reference.field, value: reference.value, code: 'resource-size-limit' })
      continue
    }
    if (/\.css$/i.test(assetRelative)) auditPageAssets(root, assetRelative, errors, visited)
  }
}

export function auditManifest(root = PROJECT_ROOT) {
  const errors = []
  const manifestPath = path.join(root, 'plugin.json')
  if (!existsSync(manifestPath)) return { manifest: null, references: [], errors: [{ field: 'plugin.json', code: 'missing-manifest' }] }
  let manifest
  try {
    const source = readFileSync(manifestPath, 'utf8')
    if (Buffer.byteLength(source) > 256 * 1024) errors.push({ field: 'plugin.json', code: 'manifest-size-limit' })
    manifest = JSON.parse(source)
  } catch (error) {
    return { manifest: null, references: [], errors: [{ field: 'plugin.json', code: 'invalid-json', detail: error.message }] }
  }
  errors.push(...validateManifestStructure(manifest))
  const references = collectManifestReferences(manifest)
  for (const reference of references) {
    const resolved = packagePath(root, reference.value)
    if (!resolved.ok) {
      errors.push({ field: reference.field, value: reference.value, code: resolved.code })
      continue
    }
    if (resolved.size > reference.maxBytes) errors.push({ field: reference.field, value: reference.value, code: 'declared-file-size-limit' })
    if (reference.field === 'runtime.entry' && isObject(manifest.runtime)) {
      const expected = manifest.runtime.type === 'python' ? '.py' : ['.js', '.mjs', '.cjs'].find((ext) => resolved.relative.toLowerCase().endsWith(ext))
      if (!expected || !resolved.relative.toLowerCase().endsWith(expected)) errors.push({ field: reference.field, code: 'entry-extension-mismatch' })
    }
    if (/page(?:File)?$/.test(reference.field) || reference.field === 'configPage' || reference.field === 'contributes.configPage') {
      if (!/\.html?$/i.test(resolved.relative)) errors.push({ field: reference.field, value: reference.value, code: 'page-extension-mismatch' })
      else auditPageAssets(root, resolved.relative, errors)
    }
  }
  return { manifest, references, errors }
}

export function auditSandboxProtocol(html) {
  const errors = []
  const iframe = [...html.matchAll(/<iframe\b([^>]*)>/gi)]
    .find((match) => /\bid\s*=\s*["']preview-frame["']/i.test(match[1]))
  if (!iframe) errors.push({ field: 'preview-frame', code: 'missing-preview-iframe' })
  else {
    const sandbox = /\bsandbox\s*=\s*["']([^"']*)["']/i.exec(iframe[1])?.[1]?.split(/\s+/) || []
    if (!sandbox.includes('allow-scripts')) errors.push({ field: 'preview-frame.sandbox', code: 'scripts-not-enabled' })
    if (sandbox.includes('allow-same-origin')) errors.push({ field: 'preview-frame.sandbox', code: 'same-origin-not-isolated' })
  }
  for (const [field, pattern] of [
    ['protocol.message-schema', /channel:\s*CHANNEL[\s\S]{0,180}?version:\s*VERSION[\s\S]{0,180}?type[\s\S]{0,180}?payload/],
    ['protocol.request-correlation', /envelope\.requestId[\s\S]{0,160}?currentRequestId/],
    ['protocol.channel', /const\s+CHANNEL\s*=\s*['"]aicode-design-studio['"]/],
    ['protocol.version', /const\s+VERSION\s*=\s*1\s*;/],
    ['protocol.payload-limit-value', /const\s+MAX_PAYLOAD_BYTES\s*=\s*32\s*\*\s*1024\s*;/],
    ['protocol.message-limit-value', /const\s+MAX_MESSAGE_BYTES\s*=\s*40\s*\*\s*1024\s*;/],
    ['protocol.payload-size-check', /byteLength\(JSON\.stringify\(data\.payload\)\)\s*>\s*MAX_PAYLOAD_BYTES/],
    ['protocol.allowed-types', /MESSAGE_TYPES\s*=\s*new\s+Set\s*\(/],
    ['protocol.envelope-channel', /data\.channel\s*!==\s*CHANNEL/],
    ['protocol.envelope-version', /data\.version\s*!==\s*VERSION/],
    ['protocol.source-parent', /event\.source\s*!==\s*window\.parent/],
    ['protocol.origin-parent', /event\.origin\s*!==\s*parentOrigin/],
    ['protocol.source-frame', /event\.source\s*!==\s*frame\.contentWindow/],
    ['protocol.opaque-frame-origin', /event\.origin\s*!==\s*['"]null['"]/],
    ['protocol.parent-target-origin', /window\.parent\.postMessage\(message,\s*parentOrigin\)/],
    ['protocol.message-size-limit', /byteLength\(serialized\)\s*>\s*MAX_MESSAGE_BYTES/],
  ]) {
    if (!pattern.test(html)) errors.push({ field, code: 'protocol-guard-missing' })
  }
  if (/postMessage\(message,\s*['"]\*['"]\)/.test(html)) errors.push({ field: 'protocol.parent-target-origin', code: 'wildcard-target-origin' })
  return errors
}

function walkFiles(directory, prefix = '') {
  const files = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name
    const absolute = path.join(directory, entry.name)
    if (entry.isSymbolicLink()) files.push({ relative, absolute, symlink: true })
    else if (entry.isDirectory()) files.push(...walkFiles(absolute, relative))
    else if (entry.isFile()) files.push({ relative, absolute, symlink: false })
  }
  return files
}

export function auditProbeBoundary(root = PROJECT_ROOT) {
  const probeRoot = path.join(root, 'vendor', 'local-preview-probe')
  if (!existsSync(probeRoot)) return { present: false, errors: [] }
  const errors = []
  const actual = new Map()
  for (const file of walkFiles(probeRoot, 'vendor/local-preview-probe')) {
    const relative = file.relative.slice('vendor/local-preview-probe/'.length)
    if (file.symlink) {
      errors.push({ field: `vendor/local-preview-probe/${relative}`, code: 'probe-symlink-forbidden' })
      continue
    }
    actual.set(relative, file.absolute)
  }
  for (const relative of Object.keys(PROBE_BASELINE)) {
    const absolute = actual.get(relative)
    if (!absolute) {
      errors.push({ field: `vendor/local-preview-probe/${relative}`, code: 'probe-file-missing' })
      continue
    }
    const digest = sha256(readFileSync(absolute))
    if (digest !== PROBE_BASELINE[relative]) errors.push({ field: `vendor/local-preview-probe/${relative}`, code: 'probe-content-changed' })
  }
  for (const relative of actual.keys()) {
    if (!Object.hasOwn(PROBE_BASELINE, relative)) errors.push({ field: `vendor/local-preview-probe/${relative}`, code: 'unexpected-probe-file' })
  }
  return { present: true, errors }
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function smokeCoreImports(root = PROJECT_ROOT) {
  const modules = [
    ['src/handoff/targets.mjs', ['CODE_TARGETS', 'detectFramework']],
    ['src/handoff/document.mjs', ['validateHandoffDocument', 'createHandoffDocument']],
    ['src/handoff/comparison.mjs', ['validateScreenshotRecord', 'createScreenshotComparison']],
    ['src/handoff/strategy.mjs', ['createTargetStrategyRegistry']],
    ['src/quality/index.mjs', ['checkStaticQuality', 'formatQualityReport']],
    ['src/thumbnails/cache.mjs', ['ThumbnailManager', 'createThumbnailManager']],
    ['src/pixel-diff/index.mjs', ['comparePixelFrames', 'formatPixelDiffResult']],
  ]
  const failures = []
  for (const [relative, exports] of modules) {
    try {
      const namespace = await import(pathToFileURL(path.join(root, relative)).href)
      for (const name of exports) if (!(name in namespace)) failures.push({ field: relative, code: `missing-export:${name}` })
    } catch (error) {
      failures.push({ field: relative, code: 'module-import-failed', detail: error.message })
    }
  }
  return failures
}

export async function runPhaseOneChecks(root = PROJECT_ROOT) {
  const manifest = auditManifest(root)
  const pagePath = path.join(root, 'src', 'pages', 'studio.html')
  let protocol = [{ field: 'src/pages/studio.html', code: 'missing-studio-page' }]
  if (existsSync(pagePath)) protocol = auditSandboxProtocol(readFileSync(pagePath, 'utf8'))
  const imports = await smokeCoreImports(root)
  const probe = auditProbeBoundary(root)
  return { manifest: manifest.errors, protocol, imports, probe: probe.errors }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const checks = await runPhaseOneChecks()
  const groups = [
    ['plugin.json / paths / page assets', checks.manifest],
    ['sandbox iframe message protocol', checks.protocol],
    ['core module import smoke', checks.imports],
    ['vendor/local-preview-probe boundary', checks.probe],
  ]
  let failed = 0
  for (const [name, errors] of groups) {
    if (errors.length) {
      failed++
      console.error(`FAIL ${name}: ${JSON.stringify(errors)}`)
    } else console.log(`PASS ${name}`)
  }
  process.exitCode = failed ? 1 : 0
}
