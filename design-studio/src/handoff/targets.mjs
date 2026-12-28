export const CODE_TARGETS = Object.freeze([
  Object.freeze({ id: 'react', label: 'React', platform: 'web', language: 'TypeScript / JSX' }),
  Object.freeze({ id: 'vue', label: 'Vue', platform: 'web', language: 'TypeScript / Vue SFC' }),
  Object.freeze({ id: 'next', label: 'Next.js', platform: 'web', language: 'TypeScript / React' }),
  Object.freeze({ id: 'html', label: 'HTML', platform: 'web', language: 'HTML / CSS / JavaScript' }),
  Object.freeze({ id: 'flutter', label: 'Flutter', platform: 'mobile', language: 'Dart' }),
  Object.freeze({ id: 'uniapp', label: 'uni-app', platform: 'mini-program', language: 'Vue / JavaScript' }),
  Object.freeze({ id: 'weapp', label: '微信原生小程序', platform: 'mini-program', language: 'WXML / WXSS / JavaScript' }),
  Object.freeze({ id: 'lvgl', label: 'LVGL', platform: 'embedded', language: 'C' }),
  Object.freeze({ id: 'qml', label: 'Qt Quick / QML', platform: 'embedded', language: 'QML / JavaScript' }),
])

export const CODE_TARGET_IDS = Object.freeze(CODE_TARGETS.map(({ id }) => id))
const targetIds = new Set(CODE_TARGET_IDS)
const targetById = new Map(CODE_TARGETS.map((target) => [target.id, target]))

export function isCodeTarget(value) {
  return typeof value === 'string' && targetIds.has(value)
}

export function getCodeTarget(value) {
  return targetById.get(value) || null
}

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parsePackageJson(input) {
  if (plainObject(input)) return { value: input, error: false }
  if (input === undefined || input === null || (typeof input === 'string' && !input.trim())) return { value: {}, error: false }
  if (typeof input !== 'string') return { value: {}, error: true }
  try {
    const value = JSON.parse(input)
    return plainObject(value) ? { value, error: false } : { value: {}, error: true }
  } catch {
    return { value: {}, error: true }
  }
}

function dependencySet(pkg) {
  const out = new Set()
  for (const group of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const deps = pkg[group]
    if (!plainObject(deps)) continue
    for (const [name, version] of Object.entries(deps)) {
      if (typeof version === 'string' && version.trim()) out.add(name)
    }
  }
  return out
}

function stripYamlComment(line) {
  let quote = ''
  for (let index = 0; index < line.length; index++) {
    const char = line[index]
    if (quote) {
      if (char === '\\' && quote === '"') {
        index++
      } else if (char === quote) {
        quote = ''
      }
    } else if (char === "'" || char === '"') {
      quote = char
    } else if (char === '#') {
      return line.slice(0, index)
    }
  }
  return line
}

function hasFlutterSdk(pubspec) {
  if (typeof pubspec !== 'string') return false
  let section = ''
  let dependencyIndent = -1
  let flutterDependency = false
  for (const raw of pubspec.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')) {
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
      continue
    }
    if (indent === dependencyIndent) {
      const entry = /^([A-Za-z0-9_-]+)[ \t]*:[ \t]*(.*)$/.exec(body)
      flutterDependency = entry?.[1] === 'flutter'
      const value = entry?.[2] || ''
      if (flutterDependency && /(?:^|[{,])[ \t]*sdk[ \t]*:[ \t]*['"]?flutter['"]?(?:[ \t]*[,}]|$)/.test(value)) return true
      continue
    }
    if (flutterDependency && /^(?:sdk)[ \t]*:[ \t]*['"]?flutter['"]?[ \t]*$/.test(body)) return true
  }
  return false
}

function normalizeFileList(files) {
  if (!Array.isArray(files)) return []
  return files.filter((file) => typeof file === 'string').map((file) => file.replace(/\\/g, '/').replace(/^\.\//, '')).filter(Boolean)
}

function normalizeContents(contents) {
  if (!plainObject(contents)) return []
  return Object.entries(contents)
    .filter(([, value]) => typeof value === 'string')
    .map(([name, value]) => [name.replace(/\\/g, '/').replace(/^\.\//, ''), value])
}

function hasFile(files, pattern) {
  return files.some((file) => pattern.test(file))
}

function hasFileNamed(files, name) {
  return files.some((file) => file === name || file.endsWith('/' + name))
}

function hasLvglSignal(files, contents) {
  if (hasFile(files, /(?:^|\/)lvgl\.h$/i) || hasFile(files, /(?:^|\/)lv_version\.h$/i)) return true
  return contents.some(([name, text]) => /(?:^|\/)lv_(?:version|conf)\.h$/i.test(name) && /\bLVGL_VERSION_(?:MAJOR|MINOR)\b/.test(text))
}

function hasQmlSignal(files, contents) {
  if (hasFile(files, /\.qmlproject$/i)) return true
  const qmlFiles = files.filter((file) => /\.qml$/i.test(file))
  if (hasFile(files, /(?:^|\/)qmldir$/i) && qmlFiles.length) return true
  for (const [name, text] of contents) {
    if (/CMakeLists\.txt$/i.test(name) && /\b(?:find_package\s*\(\s*Qt[56]?[^)]*\b(?:Quick|Qml)\b|qt(?:6)?_add_qml_module\s*\()/i.test(text)) return true
    if (/\.pro$/i.test(name) && /\bQT\s*\+?=\s*[^\r\n]*\b(?:quick|qml)\b/i.test(text)) return true
  }
  return false
}

function addCandidate(candidates, id, evidence) {
  const current = candidates.get(id) || []
  current.push(evidence)
  candidates.set(id, current)
}

export function detectFramework(input = {}) {
  if (!plainObject(input)) return { framework: null, candidates: [], confidence: 'none', evidence: [], reason: 'invalid-input' }
  const parsed = parsePackageJson(input.packageJson)
  const dependencies = dependencySet(parsed.value)
  const files = normalizeFileList(input.files)
  const contents = normalizeContents(input.fileContents)
  const candidates = new Map()
  const warnings = parsed.error ? ['invalid-package-json'] : []

  if (hasFlutterSdk(input.pubspecYaml)) addCandidate(candidates, 'flutter', 'pubspec.yaml: dependencies.flutter.sdk')
  if (dependencies.has('@dcloudio/uni-app') || (hasFileNamed(files, 'manifest.json') && hasFileNamed(files, 'pages.json'))) addCandidate(candidates, 'uniapp', 'uni-app dependency or HBuilderX manifest and pages config')
  if (dependencies.has('next') || hasFile(files, /(?:^|\/)next\.config\.(?:js|mjs|cjs|ts)$/i)) addCandidate(candidates, 'next', 'Next.js dependency or config')
  if (dependencies.has('vue')) addCandidate(candidates, 'vue', 'package.json: vue')
  if (dependencies.has('react') && !dependencies.has('react-native')) addCandidate(candidates, 'react', 'package.json: react')
  if (hasFile(files, /(?:^|\/)project\.config\.json$/i) && hasFile(files, /(?:^|\/)app\.json$/i)) addCandidate(candidates, 'weapp', 'project.config.json and app.json')
  if (hasLvglSignal(files, contents)) addCandidate(candidates, 'lvgl', 'LVGL header or version declaration')
  if (hasQmlSignal(files, contents)) addCandidate(candidates, 'qml', 'QML project, module, or source marker')

  if (candidates.has('next')) candidates.delete('react')
  if (candidates.has('uniapp')) candidates.delete('vue')

  if (candidates.size === 0 && hasFile(files, /(?:^|\/)(?:index|public\/index|src\/index)\.html$/i)) {
    addCandidate(candidates, 'html', 'HTML entry file')
  }

  const ids = [...candidates.keys()].filter(isCodeTarget).sort()
  const evidence = ids.flatMap((id) => candidates.get(id).map((item) => `${id}: ${item}`)).sort()
  if (ids.length === 1) return { framework: ids[0], candidates: ids, confidence: ids[0] === 'html' ? 'probable' : 'high', evidence, warnings, reason: 'matched' }
  if (ids.length > 1) return { framework: null, candidates: ids, confidence: 'ambiguous', evidence, warnings, reason: 'multiple-target-signals' }
  return { framework: null, candidates: [], confidence: 'none', evidence, warnings, reason: parsed.error ? 'invalid-package-json' : 'no-supported-target-signal' }
}
