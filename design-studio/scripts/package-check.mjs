import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { browserRuntimeFiles } from './package-plugin.mjs'

const limits = Object.freeze({
  archiveBytes: 64 * 1024 * 1024,
  files: 2000,
  fileBytes: 32 * 1024 * 1024,
  totalBytes: 128 * 1024 * 1024,
  pathLength: 200,
  pathDepth: 8,
})

const failures = []
const successes = []
const references = new Map()
const rootNoticeBytes = new Map()
let browser

function fail(scope, message) {
  failures.push(`${scope}: ${message}`)
}

function pass(scope, message) {
  successes.push(`${scope}: ${message}`)
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: options.encoding ?? null,
    maxBuffer: options.maxBuffer ?? 32 * 1024 * 1024,
    env: { ...process.env, LC_ALL: 'C' },
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    const output = Buffer.isBuffer(result.stderr) ? result.stderr.toString('utf8').trim() : String(result.stderr ?? '').trim()
    throw new Error(output || `${command} exited with status ${result.status}`)
  }
  return result.stdout
}

function safePath(value) {
  if (typeof value !== 'string' || value.length === 0) return { error: '路径必须是非空字符串' }
  if (value.includes('\0')) return { error: '路径包含 NUL 字符' }
  if (value.includes('\\')) return { error: '路径不能包含反斜杠' }
  if (value.startsWith('/') || /^[a-z]:/i.test(value)) return { error: '路径不能是绝对路径' }
  if (value.length > limits.pathLength) return { error: `路径长度 ${value.length} 超过 ${limits.pathLength}` }
  const parts = value.split('/')
  if (parts.length > limits.pathDepth) return { error: `路径层级 ${parts.length} 超过 ${limits.pathDepth}` }
  if (parts.some((part) => part.length === 0 || part === '.' || part === '..')) return { error: '路径不能包含空段、. 或 ..' }
  return { parts }
}

function caseAwareFile(root, parts) {
  let current = root
  for (const part of parts) {
    let names
    try {
      names = fs.readdirSync(current)
    } catch {
      return { error: `父目录不存在或不可读：${path.relative(root, current) || '.'}` }
    }
    if (!names.includes(part)) {
      const caseMatch = names.find((name) => name.toLowerCase() === part.toLowerCase())
      if (caseMatch) return { error: `大小写不一致：清单写 ${part}，磁盘为 ${caseMatch}` }
      return { error: `文件不存在：${parts.join('/')}` }
    }
    current = path.join(current, part)
    try {
      if (fs.lstatSync(current).isSymbolicLink()) return { error: `不支持符号链接：${parts.join('/')}` }
    } catch {
      return { error: `文件不存在：${parts.join('/')}` }
    }
  }
  let stat
  try {
    stat = fs.statSync(current)
  } catch {
    return { error: `文件不存在：${parts.join('/')}` }
  }
  if (!stat.isFile()) return { error: `引用目标不是普通文件：${parts.join('/')}` }
  return { file: current, stat }
}

function addReference(root, value, context, maxBytes, extension) {
  const checked = safePath(value)
  if (checked.error) {
    fail(`plugin.json ${context}`, `${checked.error} (${String(value)})`)
    return
  }
  const relative = checked.parts.join('/')
  if (extension && !extension.test(relative)) {
    fail(`plugin.json ${context}`, `扩展名不符合规则：${relative}`)
  }
  const found = caseAwareFile(root, checked.parts)
  if (found.error) {
    fail(`plugin.json ${context}`, found.error)
    return
  }
  if (maxBytes !== null && found.stat.size > maxBytes) {
    fail(`plugin.json ${context}`, `${relative} 为 ${found.stat.size} 字节，限制 ${maxBytes}`)
  }
  const existing = references.get(relative)
  if (existing) {
    existing.contexts.push(context)
    if (maxBytes !== null && (existing.maxBytes === null || maxBytes < existing.maxBytes)) existing.maxBytes = maxBytes
  } else {
    references.set(relative, { contexts: [context], maxBytes })
  }
}

function addEntries(root, list, field, maxBytes, extension) {
  if (!Array.isArray(list)) return
  list.forEach((item, index) => {
    if (item && typeof item === 'object') addReference(root, item[field], `${field}[${index}]`, maxBytes, extension)
  })
}

async function collectReferences(root, manifest) {
  const manifestStat = fs.statSync(path.join(root, 'plugin.json'))
  const noticeFiles = [
    ['LICENSE', 'root LICENSE', /MIT License/i, /Copyright/i],
    ['THIRD_PARTY_NOTICES.md', 'root third-party notices', /third-party notices/i, /Copyright/i],
  ]
  const releaseManifest = manifest.contributes && typeof manifest.contributes === 'object'
  if (releaseManifest || fs.existsSync(path.join(root, 'LICENSE')) || fs.existsSync(path.join(root, 'THIRD_PARTY_NOTICES.md'))) {
    for (const [relative, context, headingPattern, copyrightPattern] of noticeFiles) {
      addReference(root, relative, context, 4 * 1024 * 1024, null)
      try {
        const bytes = fs.readFileSync(path.join(root, relative))
        const text = bytes.toString('utf8')
        if (!headingPattern.test(text) || !copyrightPattern.test(text)) {
          fail('根目录许可证与版权声明', `${relative} 必须包含许可证标题与 Copyright 声明`)
        } else {
          rootNoticeBytes.set(relative, bytes)
        }
      } catch (error) {
        fail('根目录许可证与版权声明', `${relative} 无法读取：${error.message}`)
      }
    }
  }
  if (manifestStat.size > 256 * 1024) fail('plugin.json', `清单为 ${manifestStat.size} 字节，限制 262144`)
  references.set('plugin.json', { contexts: ['package root'], maxBytes: 256 * 1024 })

  if (typeof manifest.icon === 'string' && /(?:\/|\.(?:png|webp)$)/i.test(manifest.icon)) {
    addReference(root, manifest.icon, 'icon', 256 * 1024, /\.(?:png|webp)$/i)
  }
  if (typeof manifest.configPage === 'string') addReference(root, manifest.configPage, 'configPage', 2 * 1024 * 1024, /\.html?$/i)

  const runtime = manifest.runtime
  if (runtime && typeof runtime === 'object') {
    addReference(root, runtime.entry, 'runtime.entry', 512 * 1024, /\.(?:js|mjs|cjs|py)$/i)
    if (runtime.dependencies && typeof runtime.dependencies === 'object') {
      addReference(root, runtime.dependencies.file, 'runtime.dependencies.file', null, /\.(?:json|txt)$/i)
    }
  }

  if (manifest.id === 'mi.design-studio' || fs.existsSync(path.join(root, 'dist/browser'))) {
    try {
      browser = await browserRuntimeFiles(root)
      for (const relative of browser.files.keys()) {
        const maxBytes = relative === browser.manifest || relative.endsWith('.html') ? 2 * 1024 * 1024 : null
        addReference(root, relative, '浏览器运行时', maxBytes, null)
      }
    } catch (error) {
      fail('浏览器运行时', error.message)
    }
  }

  const contributes = manifest.contributes
  if (!contributes || typeof contributes !== 'object') return
  addEntries(root, contributes.skills, 'file', 512 * 1024, /\.md$/i)
  addEntries(root, contributes.agents, 'file', 512 * 1024, /\.md$/i)
  addEntries(root, contributes.tools, 'inputSchema', 256 * 1024, /\.json$/i)
  addEntries(root, contributes.mcp, 'file', 256 * 1024, /\.json$/i)
  addEntries(root, contributes.workspaceTools, 'pageFile', 512 * 1024, /\.html?$/i)
  addEntries(root, contributes.uiEntries, 'page', 512 * 1024, /\.html?$/i)
  if (typeof contributes.configPage === 'string') addReference(root, contributes.configPage, 'contributes.configPage', 2 * 1024 * 1024, /\.html?$/i)
  if (typeof contributes.overlay?.page === 'string') addReference(root, contributes.overlay.page, 'overlay.page', 2 * 1024 * 1024, /\.html?$/i)
  const surfaces = contributes.overlay?.surfaces
  if (Array.isArray(surfaces)) {
    surfaces.forEach((surface, index) => {
      if (surface && typeof surface === 'object') addReference(root, surface.page, `overlay.surfaces[${index}].page`, 2 * 1024 * 1024, /\.html?$/i)
    })
  }
}

function moduleSpecifiers(source, staticImports = true, requires = true) {
  const found = []
  const addMatches = (pattern, kind) => {
    for (const match of source.matchAll(pattern)) found.push({ specifier: match[2], kind })
  }
  addMatches(/\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g, 'dynamic import')
  if (requires) addMatches(/\brequire\s*\(\s*(['"])([^'"]+)\1\s*\)/g, 'require')
  if (staticImports) {
    addMatches(/\b(?:import|export)\s+(?:(?:[\w$*{},\s]+?)\s+from\s*)?(['"])([^'"]+)\1/g, 'import')
  }
  const seen = new Set()
  return found.filter(({ specifier, kind }) => {
    const key = `${kind}:${specifier}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function scriptAttribute(tag, attribute) {
  const match = [...tag.matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
    .find((item) => item[1].toLowerCase() === attribute.toLowerCase())
  return match ? (match[2] ?? match[3] ?? match[4] ?? '') : ''
}

function archiveCandidates(base) {
  if (path.posix.extname(base)) return [base]
  return [base, ...['.js', '.mjs', '.cjs', '.json', '.node'].map((extension) => `${base}${extension}`), ...['index.js', 'index.mjs', 'index.cjs', 'index.json', 'index.node'].map((name) => `${base}/${name}`)]
}

function resolveArchiveSpecifier(importer, specifier, exact, folded) {
  if (typeof specifier !== 'string' || !specifier || specifier.startsWith('#')) return { skipped: true }
  if (specifier.startsWith('/__aicode/')) return { skipped: true }
  if (!specifier.startsWith('.') && !specifier.startsWith('/')) return { skipped: true }
  if (specifier.includes('\\')) return { error: '依赖路径含反斜杠' }
  const cleanSpecifier = specifier.split(/[?#]/, 1)[0]
  if (!cleanSpecifier) return { skipped: true }
  const rawTarget = cleanSpecifier.startsWith('/')
    ? cleanSpecifier.slice(1)
    : path.posix.join(path.posix.dirname(importer), cleanSpecifier)
  const base = path.posix.normalize(rawTarget)
  if (base === '.' || base.startsWith('../') || base.startsWith('/')) return { error: '相对依赖越出 ZIP 根目录' }
  const checked = safePath(base)
  if (checked.error) return { error: checked.error }
  const candidates = archiveCandidates(base)
  for (const candidate of candidates) {
    if (exact.has(candidate)) return { path: candidate }
    const caseMatch = folded.get(candidate.toLowerCase())
    if (caseMatch) return { error: `大小写不一致，ZIP 中为 ${caseMatch}` }
  }
  return { error: `ZIP 中不存在目标（尝试 ${candidates.join(', ')}）` }
}

function validateDependencyClosure(archive, manifest, exact, folded) {
  const queue = []
  const queued = new Set()
  const visited = new Set()
  const failuresBefore = failures.length
  const addModule = (relative, chain) => {
    if (!queued.has(relative)) {
      queued.add(relative)
      queue.push({ path: relative, chain })
    }
  }
  const runtime = manifest.runtime
  if (runtime?.type === 'javascript' && typeof runtime.entry === 'string' && exact.has(runtime.entry)) {
    addModule(runtime.entry, [runtime.entry])
  }

  for (const name of exact.keys()) {
    if (/^dist\/browser\/[^/]+\.mjs$/i.test(name) || name === 'dist/ui/browser-bridge.js') addModule(name, [name])
  }
  const htmlEntries = [...exact.keys()].filter((name) => /\.html?$/i.test(name))
  let htmlScripts = 0
  for (const htmlPath of htmlEntries) {
    let html
    try {
      html = run('unzip', ['-p', archive, htmlPath], { encoding: 'utf8' })
    } catch (error) {
      fail('依赖闭包 HTML', `${htmlPath} 无法读取：${error.message}`)
      continue
    }
    const scriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi
    for (const match of html.matchAll(scriptPattern)) {
      htmlScripts++
      const tag = match[1]
      const type = scriptAttribute(tag, 'type').trim().toLowerCase()
      const source = scriptAttribute(tag, 'src').trim()
      const isModule = type === 'module'
      if (source) {
        const target = resolveArchiveSpecifier(htmlPath, source, exact, folded)
        if (target.skipped) continue
        if (target.error) {
          fail('依赖闭包', `${htmlPath} -> script src ${source}: ${target.error}`)
          continue
        }
        addModule(target.path, [htmlPath, target.path])
      }
      if (!source) {
        for (const dependency of moduleSpecifiers(match[2], isModule, false)) {
          const target = resolveArchiveSpecifier(htmlPath, dependency.specifier, exact, folded)
          if (target.skipped) continue
          if (target.error) {
            fail('依赖闭包', `${htmlPath} -> ${dependency.kind} ${dependency.specifier}: ${target.error}`)
            continue
          }
          addModule(target.path, [htmlPath, target.path])
        }
      }
    }
  }

  while (queue.length > 0) {
    const current = queue.shift()
    if (visited.has(current.path)) continue
    visited.add(current.path)
    if (!/\.(?:js|mjs|cjs)$/i.test(current.path)) continue
    let source
    try {
      source = run('unzip', ['-p', archive, current.path], { encoding: 'utf8' })
    } catch (error) {
      fail('依赖闭包', `${current.path} 无法读取：${error.message}`)
      continue
    }
    for (const dependency of moduleSpecifiers(source, true, true)) {
      const target = resolveArchiveSpecifier(current.path, dependency.specifier, exact, folded)
      if (target.skipped) continue
      if (target.error) {
        fail('依赖闭包', `${current.chain.join(' -> ')} -> ${dependency.kind} ${dependency.specifier}: ${target.error}`)
        continue
      }
      addModule(target.path, [...current.chain, target.path])
    }
  }

  if (failures.length === failuresBefore) {
    const modules = [...visited].filter((name) => /\.(?:js|mjs|cjs)$/i.test(name)).length
    pass('依赖闭包', `检查 ${modules} 个 JS 模块与 ${htmlEntries.length} 个 HTML 页面（${htmlScripts} 个 script 标签）；相对 require/import 目标均存在且大小写一致`)
  }
}

function dataFileName(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/i.test(value)) return null
  return value
}

function collectDeclaredDataFiles(value, names = new Map(), context = 'dist/assets/data/manifest.json') {
  if (typeof value === 'string') {
    const base = value.includes('/') ? value.slice(value.lastIndexOf('/') + 1) : value
    const name = dataFileName(base)
    if (name && (value === name || /^(?:index|inlineIndex|asset|assetFile|data|file|source)$/i.test(context.split('.').at(-1)))) {
      if (!names.has(name)) names.set(name, `${context}`)
    }
    if (value === 'components-source.json') names.set(value, context)
    return names
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectDeclaredDataFiles(item, names, `${context}[${index}]`))
    return names
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) collectDeclaredDataFiles(child, names, `${context}.${key}`)
  }
  return names
}

function collectDataFilesFromSource(source, available, names) {
  for (const match of source.matchAll(/[\"'`]([^\"'`]+\.json)[\"'`]/gi)) {
    const raw = match[1]
    const base = raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw
    const name = dataFileName(base)
    if (!name) continue
    if (name !== 'components-source.json' && available.has(name)) names.set(name, 'runtime JS reference')
  }
  for (const match of source.matchAll(/(?:assets[\\/]data|dist[\\/]assets[\\/]data)[\\/]([A-Za-z0-9][A-Za-z0-9._-]*\.json)/gi)) {
    if (match[1] !== 'components-source.json') names.set(match[1], 'runtime JS data path')
  }
}

function dataClosure(root, exact, archive) {
  const dataRoot = path.join(root, 'dist', 'assets', 'data')
  const names = new Map()
  const available = new Set()
  let entries
  try {
    entries = fs.readdirSync(dataRoot, { withFileTypes: true })
  } catch {
    const archiveData = [...exact.keys()].some((name) => name.startsWith('dist/assets/data/'))
    if (archiveData) fail('数据闭包', '包内含 dist/assets/data，但工作区缺少该数据目录')
    return names
  }
  for (const entry of entries) {
    if (entry.isFile() && dataFileName(entry.name)) available.add(entry.name)
  }
  const manifestPath = path.join(dataRoot, 'manifest.json')
  if (available.has('manifest.json')) {
    try {
      const dataManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      collectDeclaredDataFiles(dataManifest, names)
    } catch (error) {
      fail('数据闭包', `dist/assets/data/manifest.json 无法读取或解析：${error.message}`)
    }
  } else {
    fail('数据闭包', '工作区缺少 dist/assets/data/manifest.json')
  }
  let mainSource = ''
  for (const [name] of exact) {
    if (!/^dist\/(?:[^/]+\/)*[^/]+\.(?:js|mjs|cjs|html)$/i.test(name)) continue
    try {
      const source = run('unzip', ['-p', archive, name], { encoding: 'utf8' })
      collectDataFilesFromSource(source, available, names)
      if (name === 'dist/main.js') mainSource = source
    } catch (error) {
      fail('数据闭包', `${name} 无法读取以推断数据引用：${error.message}`)
    }
  }
  if (/(?:createOfflineDesignComponentService|offline[-_]design[-_]components(?:\.js)?)/i.test(mainSource) && /components-source\.json/i.test(mainSource)) {
    names.set('components-source.json', 'bundled component source service in dist/main.js')
  }
  if (available.has('manifest.json')) names.set('manifest.json', names.get('manifest.json') || 'runtime data manifest')
  return names
}

function validateDataClosure(root, archive, exact, folded) {
  const expected = dataClosure(root, exact, archive)
  let valid = true
  for (const [name, context] of expected) {
    const relative = `dist/assets/data/${name}`
    let rootBytes
    try {
      const found = caseAwareFile(root, relative.split('/'))
      if (found.error) {
        fail('数据闭包', `${relative} 工作区缺失（${context}）`)
        valid = false
        continue
      }
      rootBytes = fs.readFileSync(found.file)
    } catch (error) {
      fail('数据闭包', `${relative} 工作区读取失败：${error.message}`)
      valid = false
      continue
    }
    const entry = exact.get(relative)
    if (!entry) {
      const caseMatch = folded.get(relative.toLowerCase())
      fail('数据闭包', caseMatch ? `${relative} 大小写不一致，包内为 ${caseMatch}（${context}）` : `${relative} 未打入 ZIP（${context}）`)
      valid = false
      continue
    }
    try {
      const packaged = run('unzip', ['-p', archive, relative])
      if (!Buffer.isBuffer(packaged) || !packaged.equals(rootBytes)) {
        fail('数据闭包', `${relative} 包内内容与工作区不一致`)
        valid = false
      }
    } catch (error) {
      fail('数据闭包', `${relative} 无法读取：${error.message}`)
      valid = false
    }
  }
  if (valid) pass('数据闭包', `${expected.size} 个运行时数据文件均由 JS 引用/manifest 声明，且包内字节一致`)
}

function sensitiveReason(name) {
  const parts = name.split('/').map((part) => part.toLowerCase())
  const base = parts.at(-1) ?? ''
  const forbiddenParts = new Set(['.git', '.aicode', '.ssh', 'node_modules', '.venv', 'venv', '__pycache__', '.cache'])
  if (parts.some((part) => forbiddenParts.has(part))) return '包含不应进入插件包的开发目录或凭据目录'
  if (parts.some((part) => part === 'vendor')) return 'vendor 目录不得进入插件包'
  if (/^\.env(?:\.|$)/i.test(base)) return '环境变量文件可能含密钥'
  if (/^(?:\.npmrc|\.netrc|\.pypirc)$/i.test(base)) return '包管理器凭据配置文件'
  if (/\.(?:pem|key|p12|pfx|jks|keystore)$/i.test(base)) return '私钥或密钥库文件'
  if (/^(?:id_rsa|id_dsa|id_ed25519|authorized_keys|known_hosts)(?:\..*)?$/i.test(base)) return 'SSH 凭据文件'
  if (/^(?:credentials?|secrets?|auth|tokens?|passwords?|api[-_]?keys?)(?:\.(?:json|txt|ya?ml|env|ini|conf))?$/i.test(base) || /^service[-_]?account(?:\.[^.]+)?$/i.test(base)) return '疑似凭据或密钥文件'
  return null
}

function parseZipListing(text) {
  const entries = []
  const lines = text.split(/\r?\n/)
  const row = /^\s*(\d+)\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\s+(.+)$/
  for (const line of lines) {
    const match = line.match(row)
    if (match) entries.push({ name: match[2], size: Number(match[1]) })
  }
  const footerCounts = lines.flatMap((line) => {
    const match = line.match(/^\s*[\d,]+\s+(\d+)\s+files?\s*$/i)
    return match ? [Number(match[1])] : []
  })
  return { entries, footerCount: footerCounts.at(-1) }
}

function validateArchive(root, archive, manifestBytes, manifest) {
  let archiveStat
  try {
    archiveStat = fs.statSync(archive)
  } catch {
    fail('ZIP', `压缩包不存在：${archive}`)
    return
  }
  if (!archiveStat.isFile()) {
    fail('ZIP', `压缩包不是普通文件：${archive}`)
    return
  }
  if (archiveStat.size > limits.archiveBytes) fail('ZIP', `压缩后 ${archiveStat.size} 字节，限制 ${limits.archiveBytes}`)

  try {
    run('unzip', ['-tqq', archive])
    pass('ZIP 结构', 'unzip -tqq 通过')
  } catch (error) {
    fail('ZIP 结构', `unzip -tqq 失败：${error.message}`)
    return
  }

  let listing
  try {
    listing = run('unzip', ['-l', archive], { encoding: 'utf8' })
  } catch (error) {
    fail('ZIP 清单', `unzip -l 失败：${error.message}`)
    return
  }
  const { entries, footerCount } = parseZipListing(listing)
  if (!entries.length) {
    fail('ZIP 清单', '无法读取 ZIP 条目清单')
    return
  }
  if (footerCount !== undefined && footerCount !== entries.length) fail('ZIP 清单', `解读条目 ${entries.length} 个，但 ZIP 声明 ${footerCount} 个；可能含换行文件名或不可解析条目`)
  if (entries.length > limits.files) fail('ZIP 文件数', `${entries.length} 超过 ${limits.files}`)
  else pass('ZIP 文件数', `${entries.length}/${limits.files}`)

  let totalBytes = 0
  const exact = new Map()
  const folded = new Map()
  for (const entry of entries) {
    const name = entry.name
    totalBytes += entry.size
    if (name.endsWith('/')) fail('ZIP 目录条目', `${name}；包内不允许目录条目`)
    const checked = safePath(name)
    if (checked.error) fail('ZIP 路径', `${name}: ${checked.error}`)
    const lower = name.toLowerCase()
    if (exact.has(name)) fail('ZIP 重复路径', `${name} 重复出现`)
    else exact.set(name, entry)
    if (folded.has(lower) && folded.get(lower) !== name) fail('ZIP 大小写重复', `${folded.get(lower)} 与 ${name}`)
    else if (!folded.has(lower)) folded.set(lower, name)

    const sensitive = sensitiveReason(name)
    if (sensitive) fail('ZIP 禁止内容', `${name}: ${sensitive}`)
    if (entry.size > limits.fileBytes) fail('ZIP 单文件大小', `${name} 为 ${entry.size} 字节，限制 ${limits.fileBytes}`)
  }
  if (totalBytes > limits.totalBytes) fail('ZIP 解压大小', `${totalBytes} 字节，限制 ${limits.totalBytes}`)
  else pass('ZIP 解压大小', `${totalBytes}/${limits.totalBytes} 字节`)

  if (!exact.has('plugin.json')) fail('ZIP 根目录', 'plugin.json 必须直接位于 ZIP 根部')
  else pass('ZIP 根目录', 'plugin.json 位于根部')

  for (const [relative, reference] of references) {
    const entry = exact.get(relative)
    if (!entry) {
      const caseMatch = folded.get(relative.toLowerCase())
      fail('清单引用包内文件', caseMatch ? `${relative} 大小写不一致，包内为 ${caseMatch}` : `${relative} 未打入 ZIP (${reference.contexts.join(', ')})`)
      continue
    }
    if (reference.maxBytes !== null && entry.size > reference.maxBytes) fail('清单文件大小', `${relative} 在 ZIP 中为 ${entry.size} 字节，限制 ${reference.maxBytes}`)
  }
  if ([...references.keys()].every((relative) => exact.has(relative))) pass('清单引用包内文件', `${references.size} 个被引用文件均存在且大小写一致`)

  for (const [relative, expected] of rootNoticeBytes) {
    if (!exact.has(relative)) continue
    try {
      const packaged = run('unzip', ['-p', archive, relative])
      if (packaged.equals(expected)) pass('根目录许可证与版权声明', `${relative} 包内字节与工作区一致`)
      else fail('根目录许可证与版权声明', `${relative} 包内字节与工作区不一致`)
    } catch (error) {
      fail('根目录许可证与版权声明', `${relative} 无法读取包内内容：${error.message}`)
    }
  }

  if (browser && exact.has(browser.manifest)) {
    try {
      const bytes = run('unzip', ['-p', archive, browser.manifest])
      if (!bytes.equals(browser.bytes)) fail('公开前端资源清单', `${browser.manifest} 包内内容与工作区不一致`)
      else pass('公开前端资源清单', `${browser.publicFiles.size} 项，包内清单与工作区一致`)
    } catch (error) {
      fail('公开前端资源清单', error.message)
    }
  }
  validateDataClosure(root, archive, exact, folded)
  validateDependencyClosure(archive, manifest, exact, folded)

  if (exact.has('plugin.json')) {
    try {
      const packagedManifest = run('unzip', ['-p', archive, 'plugin.json'])
      if (packagedManifest.equals(manifestBytes)) pass('plugin.json 一致性', '包内清单与工作区清单字节一致')
      else fail('plugin.json 一致性', '包内清单与工作区 plugin.json 不一致')
    } catch (error) {
      fail('plugin.json 一致性', `无法读取包内清单：${error.message}`)
    }
  }
  if (archiveStat.size <= limits.archiveBytes) pass('ZIP 大小', `${archiveStat.size}/${limits.archiveBytes} 字节`)
}

function parseArgs(args) {
  let root = process.cwd()
  let archive = null
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--root') {
      if (!args[index + 1]) throw new Error('--root 需要目录参数')
      root = path.resolve(args[++index])
    } else if (args[index].startsWith('-')) {
      throw new Error(`未知参数：${args[index]}`)
    } else if (archive === null) {
      archive = args[index]
    } else {
      throw new Error(`多余参数：${args[index]}`)
    }
  }
  if (archive === null) throw new Error('用法：node scripts/package-check.mjs [--root 插件目录] <package.zip>')
  return { root, archive: path.resolve(root, archive) }
}

try {
  const { root, archive } = parseArgs(process.argv.slice(2))
  const manifestPath = path.join(root, 'plugin.json')
  let manifestBytes
  let manifest
  try {
    manifestBytes = fs.readFileSync(manifestPath)
    manifest = JSON.parse(manifestBytes.toString('utf8'))
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('根必须是 JSON 对象')
    await collectReferences(root, manifest)
    pass('plugin.json 引用', `${references.size - 1} 个文件引用已检查磁盘存在性、大小写与声明尺寸`)
  } catch (error) {
    fail('plugin.json', error.message)
  }

  if (manifestBytes) validateArchive(root, archive, manifestBytes, manifest)
  else fail('ZIP 检查', '因 plugin.json 无法读取或解析而跳过')
} catch (error) {
  fail('参数', error.message)
}

for (const item of successes) console.log(`PASS ${item}`)
for (const item of failures) console.error(`FAIL ${item}`)
if (failures.length > 0) {
  console.error(`检查失败：${failures.length} 项`)
  process.exitCode = 1
} else {
  console.log('全部打包检查通过。')
}
