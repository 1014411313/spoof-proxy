const FRAMEWORKS = Object.freeze(['lvgl', 'qml'])
const MAX_FILES = 12000
const MAX_PATH_LENGTH = 512
const MAX_FILE_TEXT_LENGTH = 2 * 1024 * 1024
const MAX_TOTAL_TEXT_LENGTH = 8 * 1024 * 1024
const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function normalizePath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PATH_LENGTH || value.includes('\0')) return null
  const raw = value.replace(/\\/g, '/')
  if (raw.startsWith('/') || /^[a-z]:\//i.test(raw)) return null
  const parts = raw.split('/')
  if (parts.some((part) => part === '..')) return null
  const clean = parts.filter((part) => part && part !== '.')
  return clean.length ? clean.join('/') : null
}

function readInput(input) {
  if (!plainObject(input)) return { error: 'expected-object' }
  if (input.files !== undefined && !Array.isArray(input.files)) return { error: 'expected-file-list' }
  if (input.fileContents !== undefined && !(input.fileContents instanceof Map) && !plainObject(input.fileContents)) {
    return { error: 'expected-file-contents' }
  }
  const files = new Set()
  for (const value of input.files || []) {
    const file = normalizePath(value)
    if (!file) return { error: 'invalid-file-path' }
    files.add(file)
    if (files.size > MAX_FILES) return { error: 'too-many-files' }
  }
  const contents = new Map()
  const entries = input.fileContents instanceof Map ? [...input.fileContents] : Object.entries(input.fileContents || {})
  let total = 0
  for (const [raw, text] of entries) {
    const file = normalizePath(raw)
    if (!file) return { error: 'invalid-file-path' }
    if (typeof text !== 'string' || text.length > MAX_FILE_TEXT_LENGTH) return { error: 'invalid-file-content' }
    total += text.length
    if (total > MAX_TOTAL_TEXT_LENGTH) return { error: 'file-contents-too-large' }
    contents.set(file, text)
    files.add(file)
    if (files.size > MAX_FILES) return { error: 'too-many-files' }
  }
  return { files: [...files].sort(), contents }
}

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, ' ')
}

function numberMacro(text, name) {
  const clean = stripComments(text)
  const match = new RegExp('^[ \\t]*#[ \\t]*define[ \\t]+' + name + '[ \\t]+\\(?[ \\t]*(\\d+)[uUlL]*\\)?(?:[ \\t]|$)', 'm').exec(clean)
  return match ? Number(match[1]) : null
}

function detectLvgl(files, contents) {
  const headers = files.filter((file) => /(?:^|\/)(?:lvgl|lv_version)\.h$/i.test(file))
  if (!headers.length) return null
  const ranked = [...headers].sort((a, b) => {
    const rank = (file) => /(?:^|\/)include\/lvgl\//i.test(file) ? 0 : /(?:^|\/)lvgl\//i.test(file) ? 1 : 2
    return rank(a) - rank(b) || a.localeCompare(b)
  })
  const versionFile = ranked.find((file) => /(?:^|\/)lv_version\.h$/i.test(file)) || ranked[0]
  const versionText = contents.get(versionFile) || ''
  const major = numberMacro(versionText, 'LVGL_VERSION_MAJOR')
  const minor = numberMacro(versionText, 'LVGL_VERSION_MINOR')
  const patch = numberMacro(versionText, 'LVGL_VERSION_PATCH')
  const libraryPath = versionFile.replace(/(?:^|\/)include\/lvgl\/lv_version\.h$/i, '').replace(/(?:^|\/)(?:src\/)?lv_version\.h$/i, '') || '.'
  const confFiles = files.filter((file) => /(?:^|\/)lv_conf\.h$/i.test(file)).sort((a, b) => {
    const rank = (file) => file === 'lv_conf.h' ? 0 : file.startsWith(libraryPath + '/') ? 2 : 1
    return rank(a) - rank(b) || a.localeCompare(b)
  })
  const confPath = confFiles[0] || null
  const conf = stripComments(confPath ? contents.get(confPath) || '' : '')
  const formatMatch = /^[ \t]*#[ \t]*define[ \t]+LV_COLOR_FORMAT_DEFAULT[ \t]+([A-Za-z0-9_]+)/m.exec(conf)?.[1]
  const formatDepth = {
    LV_COLOR_FORMAT_I1: 1,
    LV_COLOR_FORMAT_L8: 8,
    LV_COLOR_FORMAT_RGB565: 16,
    LV_COLOR_FORMAT_RGB565_SWAPPED: 16,
    LV_COLOR_FORMAT_RGB888: 24,
    LV_COLOR_FORMAT_XRGB8888: 32,
    LV_COLOR_FORMAT_ARGB8888: 32,
  }
  const colorDepth = formatDepth[formatMatch] ?? numberMacro(conf, 'LV_COLOR_DEPTH')
  const buildFiles = files.filter((file) => file !== versionFile && (libraryPath === '.' || (file !== libraryPath && !file.startsWith(libraryPath + '/'))))
  const buildSystem = buildFiles.some((file) => /(?:^|\/)platformio\.ini$/i.test(file)) ? 'platformio'
    : buildFiles.some((file) => /\.ioc$/i.test(file) || /(?:^|\/)\.cproject$/i.test(file)) ? 'stm32cubeide'
      : buildFiles.some((file) => /\.uvprojx$/i.test(file)) ? 'keil'
        : buildFiles.some((file) => /(?:^|\/)CMakeLists\.txt$/i.test(file)) ? 'cmake'
          : buildFiles.some((file) => /(?:^|\/)Makefile$/i.test(file)) ? 'make' : null
  const versionKnown = Number.isInteger(major) && major > 0 && Number.isInteger(minor) && minor >= 0
  return {
    framework: 'lvgl',
    version: versionKnown ? { major, minor, patch } : null,
    versionStatus: versionKnown ? (major === 8 || major === 9 ? 'recognized' : 'unsupported-major') : 'unknown',
    libraryPath,
    buildSystem,
    colorDepth,
    colorDepthStatus: Number.isSafeInteger(colorDepth) && colorDepth >= 1 ? 'known' : 'unknown',
    pixelFormat: formatMatch || null,
    confPath,
    headers: ranked,
  }
}

function detectQml(files, contents) {
  const cmakeFiles = files.filter((file) => /(?:^|\/)CMakeLists\.txt$/i.test(file))
  const cmakeText = cmakeFiles.map((file) => stripComments(contents.get(file) || '')).join('\n')
  const packages = [...cmakeText.matchAll(/\bfind_package\s*\(\s*Qt([56])?\b([^)]*)\)/gi)]
  const module = /\bqt(?:6)?_add_qml_module\s*\(/i.test(cmakeText)
  const hasQuick = packages.some((match) => /(?:^|\s|")(?:Quick|Qml)(?=\s|"|$)/i.test(match[2]))
  const cmakeSignal = hasQuick || module
  const qmakeFiles = files.filter((file) => /\.pro$/i.test(file))
  let qmakeMajor = null
  let qmakeSignal = false
  for (const file of qmakeFiles) {
    const text = stripComments(contents.get(file) || '').replace(/\\\r?\n/g, ' ')
    if (!/\bQT[ \t]*(?:\+?=|\*=)[^\r\n]*\b(?:quick|qml)\b/i.test(text)) continue
    qmakeSignal = true
    const version = /^[ \t]*(?:QT_MAJOR_VERSION[ \t]*=[ \t]*([56])\b|QT_VERSION[ \t]*=[ \t]*([56])\.)/m.exec(text)
    qmakeMajor = version ? Number(version[1] || version[2]) : null
    break
  }
  const qmlProject = files.some((file) => /\.qmlproject$/i.test(file))
  const qmlFiles = files.filter((file) => /\.qml$/i.test(file))
  const qmldirs = files.filter((file) => /(?:^|\/)qmldir$/i.test(file))
  const hasQmldir = qmldirs.length > 0
  const qmlModule = qmldirs.some((file) => {
    const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : ''
    return qmlFiles.some((qml) => dir ? qml.startsWith(dir + '/') : true)
  })
  if (!(cmakeSignal || qmakeSignal || qmlProject || qmlModule)) return null

  const majors = new Set(packages.map((match) => Number(match[1])).filter(Boolean))
  let major = majors.size === 1 ? [...majors][0] : null
  if (!major && majors.size === 0 && module) major = 6
  if (!major && qmakeSignal) major = qmakeMajor
  const buildSystem = cmakeSignal ? 'cmake' : qmakeSignal ? 'qmake' : qmlProject ? 'qt-design-studio' : null
  return { framework: 'qml', qtMajor: major, buildSystem, qmlFiles: qmlFiles.length, hasQmldir }
}

export function detectEmbeddedProject(input) {
  const parsed = readInput(input)
  if (parsed.error) return { framework: null, candidates: [], confidence: 'none', evidence: [], reason: parsed.error }
  const { files, contents } = parsed
  const lvgl = detectLvgl(files, contents)
  const qml = detectQml(files, contents)
  const candidates = [lvgl && 'lvgl', qml && 'qml'].filter(Boolean)
  const evidence = []
  if (lvgl) evidence.push('LVGL public header: ' + lvgl.headers[0])
  if (qml) evidence.push('Qt Quick/QML project markers detected')
  if (candidates.length > 1) return { framework: null, candidates, confidence: 'ambiguous', evidence, reason: 'multiple-target-signals', details: { lvgl, qml } }
  if (lvgl) return { framework: 'lvgl', candidates, confidence: 'high', evidence, reason: 'matched', details: { lvgl } }
  if (qml) return { framework: 'qml', candidates, confidence: 'high', evidence, reason: 'matched', details: { qml } }
  return { framework: null, candidates: [], confidence: 'none', evidence: [], reason: 'no-supported-target-signal', details: {} }
}

export const EMBEDDED_FRAMEWORKS = FRAMEWORKS
