import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, utimes, link } from 'node:fs/promises'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIXED_DATE = new Date('1980-01-01T00:00:00.000Z')
const SAFE_FILE_NAME = /^[^/\\]+$/
const DATA_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/i
const EXCLUDED_ROOTS = new Set(['src', 'vendor', 'node_modules', 'test', 'docs', 'skills', '.git', '.aicode'])
const MODULE_EXTENSIONS = ['.js', '.mjs', '.cjs', '.json', '.node']
const TEST_PATH = /(?:^|\/)(?:__tests__|tests?|specs?)(?:\/|\.)|\.(?:test|spec)\./i
const DATA_KEYS = new Set(['index', 'inlineIndex', 'asset', 'assetFile', 'data', 'file'])

function fail(message) {
  throw new Error(message)
}

function relativePath(value, label = '路径') {
  if (typeof value !== 'string' || value.length === 0) fail(`${label}必须是非空字符串`)
  if (value.includes('\0')) fail(`${label}包含 NUL 字符`)
  if (value.includes('\\')) fail(`${label}不能包含反斜杠`)
  if (value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value)) fail(`${label}不能是绝对路径：${value}`)
  const parts = value.split('/')
  if (parts.some((part) => !part || part === '.' || part === '..')) fail(`${label}包含非法路径段：${value}`)
  return parts.join('/')
}

function inside(root, target) {
  const rel = path.relative(root, target)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

function samePath(left, right) {
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

async function verifyCase(root, relative, label) {
  let current = root
  for (const part of relative.split('/')) {
    let names
    try {
      names = await readdir(current)
    } catch {
      fail(`${label} 父目录不可读：${relative}`)
    }
    if (!names.includes(part)) {
      const match = names.find((name) => name.toLowerCase() === part.toLowerCase())
      if (match) fail(`${label} 大小写不一致：清单写 ${relative}，磁盘为 ${match}`)
      fail(`${label} 不存在：${relative}`)
    }
    current = path.join(current, part)
  }
}

async function canonicalRoot(rootOption) {
  if (typeof rootOption !== 'string' || !rootOption.trim()) fail('项目根目录必须是非空路径')
  const root = path.resolve(rootOption)
  let info
  try {
    info = await lstat(root)
  } catch {
    fail(`项目根目录不存在：${root}`)
  }
  if (info.isSymbolicLink() || !info.isDirectory()) fail(`项目根目录不是普通目录：${root}`)
  const canonical = await realpath(root)
  if (!samePath(canonical, root)) fail(`项目根目录必须是规范路径：${root}`)
  return canonical
}

async function regularFile(root, relative, label = relative) {
  const safe = relativePath(relative, label)
  const target = path.resolve(root, ...safe.split('/'))
  if (!inside(root, target)) fail(`${label}越出项目根目录：${relative}`)
  await verifyCase(root, safe, label)
  let info
  try {
    info = await lstat(target)
  } catch {
    fail(`文件不存在：${safe}`)
  }
  if (info.isSymbolicLink() || !info.isFile()) fail(`文件必须是无符号链接的普通文件：${safe}`)
  if (!samePath(await realpath(target), target)) fail(`文件必须位于项目根目录内：${safe}`)
  return { relative: safe, target, info }
}

async function directory(root, relative, label = relative) {
  const safe = relativePath(relative, label)
  const target = path.resolve(root, ...safe.split('/'))
  if (!inside(root, target)) fail(`${label}越出项目根目录：${relative}`)
  await verifyCase(root, safe, label)
  let info
  try {
    info = await lstat(target)
  } catch {
    fail(`目录不存在：${safe}`)
  }
  if (info.isSymbolicLink() || !info.isDirectory()) fail(`目录必须是无符号链接的普通目录：${safe}`)
  if (!samePath(await realpath(target), target)) fail(`目录必须位于项目根目录内：${safe}`)
  return { relative: safe, target }
}

async function collectDirectoryFiles(root, relativeDirectory, output = new Map()) {
  const current = await directory(root, relativeDirectory)
  const entries = await readdir(current.target, { withFileTypes: true })
  entries.sort((left, right) => left.name.localeCompare(right.name, 'en'))
  for (const entry of entries) {
    const child = `${current.relative}/${entry.name}`
    if (entry.isSymbolicLink()) fail(`打包输入不支持符号链接：${child}`)
    if (entry.isDirectory()) await collectDirectoryFiles(root, child, output)
    else if (entry.isFile()) output.set(child, await regularFile(root, child))
    else fail(`打包输入不是普通文件或目录：${child}`)
  }
  return output
}

function moduleSpecifiers(source) {
  const found = []
  const add = (pattern, kind) => {
    for (const match of source.matchAll(pattern)) found.push({ specifier: match[2], kind })
  }
  add(/\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g, 'dynamic import')
  add(/\brequire\s*\(\s*(['"])([^'"]+)\1\s*\)/g, 'require')
  add(/\b(?:import|export)\s+(?:(?:[\w$*{},\s]+?)\s+from\s*)?(['"])([^'"]+)\1/g, 'import')
  const seen = new Set()
  return found.filter(({ specifier, kind }) => {
    const key = `${kind}:${specifier}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function htmlAttribute(tag, attribute) {
  const match = [...tag.matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
    .find((item) => item[1].toLowerCase() === attribute.toLowerCase())
  return match ? (match[2] ?? match[3] ?? match[4] ?? '') : ''
}

function stripUrl(value) {
  return value.split(/[?#]/, 1)[0]
}

function localSpecifier(value) {
  if (typeof value !== 'string' || !value || value.startsWith('#') || value.startsWith('//')) return null
  const clean = stripUrl(value.trim())
  if (!clean || clean.startsWith('/__aicode/') || /^[A-Za-z][A-Za-z\d+.-]*:/.test(clean)) return null
  return clean
}

function archiveBase(importer, specifier) {
  const local = localSpecifier(specifier)
  if (!local) return null
  const directoryHint = local.endsWith('/')
  const raw = local.startsWith('/') ? local.slice(1) : path.posix.join(path.posix.dirname(importer), local)
  const normalized = path.posix.normalize(raw)
  if (normalized === '.' || normalized.startsWith('../') || normalized.startsWith('/')) fail(`运行时依赖越出 ZIP 根目录：${specifier}（来自 ${importer}）`)
  return { relative: relativePath(normalized.replace(/\/$/, ''), '运行时依赖'), directoryHint }
}

async function existingCaseAware(root, relative) {
  const safe = relativePath(relative, '运行时依赖')
  let current = root
  const parts = safe.split('/')
  for (const part of parts) {
    let names
    try {
      names = await readdir(current)
    } catch {
      return null
    }
    if (!names.includes(part)) {
      const folded = names.find((name) => name.toLowerCase() === part.toLowerCase())
      if (folded) fail(`运行时依赖大小写不一致：清单写 ${safe}，磁盘为 ${path.posix.join(...parts.slice(0, parts.indexOf(part)), folded)}`)
      return null
    }
    current = path.join(current, part)
    const info = await lstat(current)
    if (info.isSymbolicLink()) fail(`运行时依赖不支持符号链接：${safe}`)
  }
  const info = await lstat(current)
  return info.isFile() ? current : null
}

async function resolveRuntimeFile(root, base, importer) {
  const candidates = path.posix.extname(base)
    ? [base]
    : [base, ...MODULE_EXTENSIONS.map((extension) => `${base}${extension}`), ...MODULE_EXTENSIONS.map((extension) => `${base}/index${extension}`)]
  for (const candidate of candidates) {
    const target = await existingCaseAware(root, candidate)
    if (target) return { relative: candidate, target }
  }
  fail(`运行时依赖不存在：${importer} -> ${base}（尝试 ${candidates.join(', ')}）`)
}

async function collectRuntimeClosure(root, starts) {
  const files = new Map()
  const queue = []
  const queued = new Set()
  const add = async (relative, importer) => {
    const safe = relativePath(relative, '运行时文件')
    if (queued.has(safe)) return
    const found = await regularFile(root, safe, `运行时文件（${importer}）`)
    queued.add(safe)
    files.set(safe, found)
    queue.push(safe)
  }
  for (const start of starts) await add(start, 'manifest')
  while (queue.length) {
    const current = queue.shift()
    const extension = path.posix.extname(current).toLowerCase()
    if (!['.js', '.mjs', '.cjs', '.html', '.css'].includes(extension)) continue
    const source = await readFile(files.get(current).target, 'utf8')
    const addReference = async (specifier, kind) => {
      const base = archiveBase(current, specifier)
      if (!base) return
      const context = `${current} -> ${kind} ${specifier}`
      if (base.directoryHint) {
        if (kind === 'new URL' && current.startsWith('dist/browser/') && base.relative === 'dist') return
        await directory(root, base.relative, context)
        const directoryFiles = await collectDirectoryFiles(root, base.relative)
        if (!directoryFiles.size) fail(`运行时目录为空：${context}`)
        for (const [relative, file] of directoryFiles) {
          if (!files.has(relative)) {
            files.set(relative, file)
            queued.add(relative)
            queue.push(relative)
          }
        }
        return
      }
      const found = await resolveRuntimeFile(root, base.relative, context)
      await add(found.relative, context)
    }
    if (extension === '.html') {
      const scriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi
      for (const match of source.matchAll(scriptPattern)) {
        const sourceAttribute = htmlAttribute(match[1], 'src')
        if (sourceAttribute) await addReference(sourceAttribute, 'script src')
        if (!sourceAttribute) for (const dependency of moduleSpecifiers(match[2])) await addReference(dependency.specifier, dependency.kind)
      }
      for (const match of source.matchAll(/<(?:link|img|source|video|audio|object)\b([^>]*)>/gi)) {
        const value = htmlAttribute(match[1], match[0].toLowerCase().startsWith('<link') ? 'href' : 'src')
        if (value) await addReference(value, 'HTML resource')
        const srcset = htmlAttribute(match[1], 'srcset')
        if (srcset) {
          for (const candidate of srcset.split(',').map((item) => item.trim().split(/\s+/, 1)[0]).filter(Boolean)) {
            await addReference(candidate, 'HTML srcset')
          }
        }
      }
    } else if (extension === '.css') {
      for (const match of source.matchAll(/@import\s*(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^\s)]+))/gi)) {
        await addReference(match[1] ?? match[2] ?? match[3], 'CSS import')
      }
      for (const match of source.matchAll(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^\s)]+))\s*\)/gi)) {
        await addReference(match[1] ?? match[2] ?? match[3], 'CSS resource')
      }
    } else {
      for (const dependency of moduleSpecifiers(source)) await addReference(dependency.specifier, dependency.kind)
      for (const match of source.matchAll(/new\s+URL\(\s*(['"])([^'"]+)\1\s*,\s*import\.meta\.url\s*\)/g)) {
        await addReference(match[2], 'new URL')
      }
      for (const match of source.matchAll(/resolve\)?\s*\(\s*__dirname\s*,\s*(['"])([^'"]+)\1/g)) {
        if (/\.(?:js|mjs|cjs|json|node)$/i.test(match[2])) await addReference(match[2], 'resolve(__dirname)')
      }
    }
  }
  return files
}

function addDataNamesFromValue(value, key, names) {
  if (typeof value === 'string' && (value === 'components-source.json' || (DATA_KEYS.has(key) && SAFE_FILE_NAME.test(value) && DATA_FILE_NAME.test(value)))) names.add(value)
  if (Array.isArray(value)) {
    for (const item of value) addDataNamesFromValue(item, key, names)
  } else if (value && typeof value === 'object') {
    for (const [childKey, childValue] of Object.entries(value)) addDataNamesFromValue(childValue, childKey, names)
  }
}

function addDataNamesFromSource(source, available, names) {
  for (const match of source.matchAll(/['"`]([^'"`]+\.json)['"`]/gi)) {
    const value = match[1]
    const base = value.includes('/') ? value.slice(value.lastIndexOf('/') + 1) : value
    if (!SAFE_FILE_NAME.test(base) || !DATA_FILE_NAME.test(base)) continue
    if (base !== 'components-source.json' && (available.has(base) || base === 'manifest.json')) names.add(base)
  }
  for (const match of source.matchAll(/(?:assets\/data|data)[\\/]([A-Za-z0-9][A-Za-z0-9._-]*\.json)/gi)) {
    if (match[1] !== 'components-source.json') names.add(match[1])
  }
}

async function inferDataFiles(root, closure) {
  const dataDirectory = path.join(root, 'dist', 'assets', 'data')
  let dataEntries
  try {
    dataEntries = await readdir(dataDirectory, { withFileTypes: true })
  } catch {
    return { files: [], names: new Set() }
  }
  const available = new Set(dataEntries.filter((entry) => entry.isFile() && DATA_FILE_NAME.test(entry.name)).map((entry) => entry.name))
  const names = new Set()
  if (available.has('manifest.json')) names.add('manifest.json')
  const manifestPath = path.join(dataDirectory, 'manifest.json')
  if (available.has('manifest.json')) {
    let manifest
    try {
      manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    } catch {
      fail('dist/assets/data/manifest.json 不是有效 JSON')
    }
    addDataNamesFromValue(manifest, '', names)
  }
  for (const [relative, file] of closure) {
    if (!/\.(?:js|mjs|cjs|html|css)$/i.test(relative)) continue
    const source = await readFile(file.target, 'utf8')
    addDataNamesFromSource(source, available, names)
  }
  const mainModuleSource = closure.has('dist/main.js') ? await readFile(closure.get('dist/main.js').target, 'utf8') : ''
  const componentServicePresent = /\bcreateOfflineDesignComponentService\b|offline[-_]design[-_]components(?:\.js)?/i.test(mainModuleSource)
  if (componentServicePresent && /components-source\.json/i.test(mainModuleSource)) names.add('components-source.json')
  const files = []
  for (const name of [...names].sort((left, right) => left.localeCompare(right, 'en'))) {
    const relative = `dist/assets/data/${name}`
    const found = await regularFile(root, relative, '运行时数据')
    files.push(found)
  }
  return { files, names }
}

function collectManifestReferences(manifest) {
  const references = []
  const add = (value, context) => {
    if (typeof value === 'string' && (value.includes('/') || /\.(?:html?|js|mjs|cjs|json|md)$/i.test(value))) references.push({ value, context })
  }
  add(manifest.runtime?.entry, 'runtime.entry')
  add(manifest.runtime?.dependencies?.file, 'runtime.dependencies.file')
  if (typeof manifest.configPage === 'string') add(manifest.configPage, 'configPage')
  const contributes = manifest.contributes
  if (!contributes || typeof contributes !== 'object') return references
  for (const [index, item] of (Array.isArray(contributes.skills) ? contributes.skills : []).entries()) add(item?.file, `skills[${index}].file`)
  for (const [index, item] of (Array.isArray(contributes.agents) ? contributes.agents : []).entries()) add(item?.file, `agents[${index}].file`)
  for (const [index, item] of (Array.isArray(contributes.tools) ? contributes.tools : []).entries()) add(item?.inputSchema, `tools[${index}].inputSchema`)
  for (const [index, item] of (Array.isArray(contributes.mcp) ? contributes.mcp : []).entries()) add(item?.file, `mcp[${index}].file`)
  for (const [index, item] of (Array.isArray(contributes.workspaceTools) ? contributes.workspaceTools : []).entries()) add(item?.pageFile, `workspaceTools[${index}].pageFile`)
  for (const [index, item] of (Array.isArray(contributes.uiEntries) ? contributes.uiEntries : []).entries()) add(item?.page, `uiEntries[${index}].page`)
  add(contributes.configPage, 'contributes.configPage')
  add(contributes.overlay?.page, 'overlay.page')
  for (const [index, item] of (Array.isArray(contributes.overlay?.surfaces) ? contributes.overlay.surfaces : []).entries()) add(item?.page, `overlay.surfaces[${index}].page`)
  return references
}

export async function browserRuntimeFiles(root) {
  const starts = []
  for (const name of ['studio-launch.html', 'studio-dock.html', 'studio-overlay.html']) {
    const page = `dist/pages/${name}`
    if (await existingCaseAware(root, page)) starts.push(page)
  }
  const backend = await directory(root, 'dist/browser', '后台浏览器运行时')
  for (const entry of await readdir(backend.target, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) fail(`后台浏览器运行时不支持符号链接：dist/browser/${entry.name}`)
    if (entry.isFile() && /\.mjs$/i.test(entry.name) && !TEST_PATH.test(entry.name)) starts.push(`dist/browser/${entry.name}`)
  }
  const manifest = await regularFile(root, 'dist/browser/public.json', '公开前端资源清单')
  const bytes = await readFile(manifest.target)
  let paths
  try {
    paths = JSON.parse(bytes.toString('utf8'))
  } catch (error) {
    fail(`${manifest.relative} 不是有效 JSON：${error.message}`)
  }
  if (!Array.isArray(paths)) fail(`${manifest.relative} 必须是 JSON 字符串数组`)
  const publicFiles = new Set()
  for (const value of paths) {
    const safe = relativePath(value, '公开前端资源')
    const allowedAsset = /^(?:assets|content-security|export|features|handoff|pixel-diff|preview-runtime|prototype|quality|ui)\/.*\.(?:css|gif|jpe?g|m?js|png|svg|webp|woff2?|ttf|otf|json)$/i.test(safe)
    if ((safe !== 'pages/studio.html' && !allowedAsset) || TEST_PATH.test(safe) || /[\x00-\x1f%:#?]|(?:^|\/)\./.test(safe)
        || /^(?:ui\/studio-overlay\.mjs|assets\/data\/components-source\.json)$/i.test(safe)) fail(`禁止公开非前端资源：${safe}`)
    const relative = `dist/${safe}`
    if (publicFiles.has(relative)) fail(`${manifest.relative} 中的路径重复：${safe}`)
    publicFiles.add(relative)
  }
  const frontend = await collectRuntimeClosure(root, ['dist/pages/studio.html', 'dist/ui/browser-bridge.js'])
  for (const relative of frontend.keys()) {
    if (relative === 'dist/ui/studio-overlay.mjs' || relative === 'dist/assets/data/components-source.json') continue
    if (!publicFiles.has(relative)) fail(`${manifest.relative} 缺少 ${relative}`)
  }
  for (const relative of publicFiles) {
    if (!frontend.has(relative)) fail(`${manifest.relative} 不能公开工作台依赖之外的文件：${relative}`)
  }
  const files = await collectRuntimeClosure(root, starts)
  for (const [relative, file] of frontend) files.set(relative, file)
  files.set(manifest.relative, manifest)
  return { files, publicFiles, manifest: manifest.relative, bytes }
}

async function collectPackageFiles(root, manifest) {
  const files = new Map()
  const add = async (relative, context) => {
    const safe = relativePath(relative, context)
    if (safe.split('/').some((part) => EXCLUDED_ROOTS.has(part))) fail(`白名单禁止 ${safe}（${context}）`)
    if (files.has(safe)) return
    files.set(safe, await regularFile(root, safe, context))
  }
  await add('plugin.json', 'package root')
  if (/^icons\/[\w-]+\.(?:png|webp)$/i.test(manifest.icon)) await add(manifest.icon, 'plugin.json icon')
  await add('LICENSE', 'root license')
  await add('THIRD_PARTY_NOTICES.md', 'root third-party notices')
  const references = collectManifestReferences(manifest)
  const runtimeStarts = []
  for (const reference of references) {
    const safe = relativePath(reference.value, `plugin.json ${reference.context}`)
    if (safe.startsWith('dist/')) {
      runtimeStarts.push(safe)
    } else if (safe.startsWith('schemas/')) {
      await add(safe, `plugin.json ${reference.context}`)
    } else if (safe.startsWith('dist\\')) {
      fail(`plugin.json ${reference.context} 不能使用反斜杠：${safe}`)
    } else {
      fail(`plugin.json ${reference.context} 指向白名单之外的路径：${safe}`)
    }
  }
  if (!runtimeStarts.length) fail('plugin.json 没有可打包的 runtime dist 入口')
  const browser = await browserRuntimeFiles(root)
  const closure = await collectRuntimeClosure(root, new Set(runtimeStarts.filter(relative => !browser.files.has(relative))))
  for (const [relative, file] of browser.files) closure.set(relative, file)
  for (const [relative, file] of closure) files.set(relative, file)
  const data = await inferDataFiles(root, closure)
  for (const file of data.files) files.set(file.relative, file)
  const schemas = await collectDirectoryFiles(root, 'schemas')
  for (const [relative, file] of schemas) files.set(relative, file)
  const skillFiles = await collectDirectoryFiles(root, 'dist/skills/ui-design')
  for (const [relative, file] of skillFiles) files.set(relative, file)
  for (const relative of files.keys()) {
    if (relative === 'skills' || relative.startsWith('skills/')) fail(`根目录 skills 不得进入插件包：${relative}`)
    if (relative.startsWith('src/') || relative.startsWith('vendor/') || relative.startsWith('node_modules/') || relative.startsWith('test/') || relative.startsWith('docs/')) fail(`开发目录不得进入插件包：${relative}`)
    if (relative === 'package-lock.json' || relative.startsWith('.git/') || relative.startsWith('.aicode/')) fail(`开发文件不得进入插件包：${relative}`)
  }
  return { files: new Map([...files.entries()].sort(([left], [right]) => left.localeCompare(right, 'en'))), dataNames: data.names }
}

async function stageFiles(files, stageRoot) {
  for (const [relative, file] of files) {
    const target = path.join(stageRoot, ...relative.split('/'))
    await mkdir(path.dirname(target), { recursive: true })
    await copyFile(file.target, target)
    await chmod(target, 0o644)
    await utimes(target, FIXED_DATE, FIXED_DATE)
  }
}

function command(command, args, options = {}) {
  const result = spawnSync(command, args, { ...options, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(String(result.stderr || result.stdout || `${command} exited with status ${result.status}`).trim())
  return result.stdout
}

async function ensureOutputIsFree(output) {
  try {
    await lstat(output)
    fail(`输出目标已存在，不覆盖：${output}`)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
}

export function parseArgs(args, cwd = process.cwd()) {
  let rootOption = cwd
  let outputOption = null
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--root') {
      if (!args[index + 1]) fail('--root 需要目录参数')
      rootOption = args[++index]
    } else if (arg === '--output' || arg === '-o') {
      if (!args[index + 1]) fail(`${arg} 需要 ZIP 输出路径`)
      if (outputOption !== null) fail('ZIP 输出路径只能指定一次')
      outputOption = args[++index]
    } else if (arg.startsWith('-')) {
      fail(`未知参数：${arg}`)
    } else if (outputOption === null) {
      outputOption = arg
    } else {
      fail(`多余参数：${arg}`)
    }
  }
  if (outputOption === null) fail('必须显式指定 ZIP 输出路径：node scripts/package-plugin.mjs [--root 插件目录] <output.zip>')
  if (!/\.zip$/i.test(outputOption)) fail(`输出路径必须以 .zip 结尾：${outputOption}`)
  const root = path.resolve(rootOption)
  const output = path.isAbsolute(outputOption) ? path.resolve(outputOption) : path.resolve(root, outputOption)
  return { root, output }
}

export async function packagePlugin({ root = SCRIPT_ROOT, output } = {}) {
  const projectRoot = await canonicalRoot(root)
  if (typeof output !== 'string' || !output.trim()) fail('必须显式指定 ZIP 输出路径')
  const archive = path.resolve(output)
  if (!/\.zip$/i.test(archive)) fail(`输出路径必须以 .zip 结尾：${archive}`)
  await ensureOutputIsFree(archive)
  const manifestPath = path.join(projectRoot, 'plugin.json')
  let manifest
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  } catch (error) {
    fail(`plugin.json 无法读取或解析：${error.message}`)
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) fail('plugin.json 根必须是 JSON 对象')
  const filesResult = await collectPackageFiles(projectRoot, manifest)
  const outputParent = path.dirname(archive)
  await mkdir(outputParent, { recursive: true })
  await ensureOutputIsFree(archive)
  const temporaryDirectory = await mkdtemp(path.join(outputParent, '.aicode-package-'))
  const temporaryArchive = path.join(temporaryDirectory, 'package.zip')
  const names = [...filesResult.files.keys()]
  try {
    await stageFiles(filesResult.files, temporaryDirectory)
    const zipCommand = process.platform === 'win32' ? 'zip.exe' : 'zip'
    command(zipCommand, ['-X', '-D', '-q', temporaryArchive, '-@'], {
      cwd: temporaryDirectory,
      input: `${names.join('\n')}\n`,
    })
    command(process.platform === 'win32' ? 'unzip.exe' : 'unzip', ['-tqq', temporaryArchive])
    try {
      await link(temporaryArchive, archive)
    } catch (error) {
      if (error?.code === 'EEXIST') fail(`输出目标已存在，不覆盖：${archive}`)
      throw error
    }
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true })
  }
  const result = { archive, files: names, fileCount: names.length, dataFiles: [...filesResult.dataNames].sort() }
  console.log(`打包完成：${archive}`)
  console.log(`文件数：${result.fileCount}`)
  console.log(`数据文件：${result.dataFiles.length ? result.dataFiles.join(', ') : '无'}`)
  return Object.freeze(result)
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    const { root, output } = parseArgs(process.argv.slice(2))
    await packagePlugin({ root, output })
  } catch (error) {
    console.error(`打包失败：${error.message}`)
    process.exitCode = 1
  }
}
