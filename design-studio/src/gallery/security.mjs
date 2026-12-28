import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { DEFAULT_LIMITS, isJunkPath, isSensitivePath, validateRelativePath } from './path-policy.mjs'
import { parseManifest, validateManifest, MANIFEST_FILE } from './manifest.mjs'
import { isSha256, sha256, verifySha256 } from './hash.mjs'

function issue(code, message, file = '') {
  return { code, message, file }
}

function bytesOf(value) {
  if (Buffer.isBuffer(value)) return value
  if (value instanceof Uint8Array) return Buffer.from(value)
  if (typeof value === 'string') return Buffer.from(value, 'utf8')
  return null
}

function limitsOf(options = {}) {
  const limits = { ...DEFAULT_LIMITS, ...options }
  for (const key of ['maxFiles', 'maxFileBytes', 'maxTotalBytes', 'maxPathLength', 'maxPathDepth']) {
    if (!Number.isSafeInteger(limits[key]) || limits[key] < 0) throw new TypeError(`${key} 必须是非负安全整数`)
  }
  return limits
}

function isSymlinkEntry(file) {
  if (!file || typeof file !== 'object') return false
  if (file.symlink === true || file.isSymbolicLink === true || file.type === 'symlink' || file.type === 'link') return true
  if (typeof file.mode === 'number' && ((file.mode & 0o170000) === 0o120000)) return true
  return false
}

function filePathOf(file) {
  return file && typeof file === 'object' ? (file.path ?? file.name ?? '') : ''
}

export function validateDesignFiles(files, options = {}) {
  const limits = limitsOf(options)
  const issues = []
  if (!Array.isArray(files)) return { ok: false, files: [], totalBytes: 0, issues: [issue('files-type', '设计包文件必须是数组')] }
  if (files.length > limits.maxFiles * 2) issues.push(issue('file-count', `条目数超过 ${limits.maxFiles * 2}`))
  const output = []
  const seen = new Set()
  let totalBytes = 0
  for (const file of files) {
    const rawPath = filePathOf(file)
    if (options.skipJunk !== false && isJunkPath(rawPath)) continue
    const checked = validateRelativePath(rawPath, { allowHidden: false, allowSensitive: false, maxPathLength: limits.maxPathLength, maxPathDepth: limits.maxPathDepth })
    if (!checked.ok) {
      if (!(options.skipJunk !== false && isJunkPath(rawPath))) issues.push(...checked.issues.map((item) => issue(item.code, item.message, rawPath)))
      continue
    }
    if (isSymlinkEntry(file)) {
      issues.push(issue('symlink', '不允许软链接、硬链接或链接类型条目', rawPath))
      continue
    }
    const key = checked.path.toLocaleLowerCase('en-US')
    if (seen.has(key)) {
      issues.push(issue('duplicate-path', '路径重复（不区分大小写）', checked.path))
      continue
    }
    seen.add(key)
    const data = bytesOf(file.data)
    const declaredSize = file.size
    if (data && declaredSize !== undefined && (!Number.isSafeInteger(declaredSize) || declaredSize !== data.length)) {
      issues.push(issue('size-mismatch', '声明大小与实际字节数不一致', checked.path))
      continue
    }
    const size = data ? data.length : declaredSize
    if (!Number.isSafeInteger(size) || size < 0) {
      issues.push(issue('size-unknown', '文件必须提供有效 data 或非负 size', checked.path))
      continue
    }
    if (size > limits.maxFileBytes) {
      issues.push(issue('file-too-large', `单文件超过 ${limits.maxFileBytes} 字节`, checked.path))
      continue
    }
    totalBytes += size
    if (!Number.isSafeInteger(totalBytes) || totalBytes > limits.maxTotalBytes) {
      issues.push(issue('total-too-large', `总大小超过 ${limits.maxTotalBytes} 字节`, checked.path))
      break
    }
    if (file.sha256 !== undefined && (!isSha256(file.sha256) || (data && !verifySha256(data, file.sha256)))) {
      issues.push(issue('hash-mismatch', '文件 SHA-256 不匹配', checked.path))
      continue
    }
    output.push({ ...file, path: checked.path, size, data: data || undefined, sha256: data ? sha256(data) : file.sha256 })
    if (output.length > limits.maxFiles) {
      issues.push(issue('file-count', `文件数超过 ${limits.maxFiles}`))
      break
    }
  }
  return { ok: issues.length === 0, files: output, totalBytes, issues }
}

export function checkArchiveEntry(entry, options = {}) {
  const result = validateDesignFiles([entry], options)
  return { ok: result.ok, issues: result.issues, file: result.files[0] || null }
}

export function checkDesignPackage(input, options = {}) {
  const limits = limitsOf(options)
  const files = Array.isArray(input) ? input : input?.files
  const suppliedManifest = Array.isArray(input) ? options.manifest : input?.manifest
  const fileResult = validateDesignFiles(files, limits)
  const manifestFile = fileResult.files.find((file) => file.path.toLowerCase() === MANIFEST_FILE.toLowerCase())
  const manifestInput = suppliedManifest === undefined && manifestFile?.data ? manifestFile.data : suppliedManifest
  const manifestResult = manifestInput === undefined
    ? { ok: false, issues: [issue('manifest-missing', `缺少 ${MANIFEST_FILE}`)] }
    : parseManifest(manifestInput, limits)
  const issues = [...fileResult.issues, ...manifestResult.issues.map((item) => issue(item.code, item.message, item.path))]
  const byPath = new Map(fileResult.files.map((file) => [file.path.toLowerCase(), file]))
  const manifest = manifestResult.ok ? (manifestResult.value || manifestInput) : null
  if (manifest) {
    const manifestFile = byPath.get(MANIFEST_FILE.toLowerCase())
    if (!manifestFile) issues.push(issue('manifest-missing', `缺少 ${MANIFEST_FILE}`, MANIFEST_FILE))
    for (const screen of manifest.screens || []) if (!byPath.has(screen.file.toLowerCase())) issues.push(issue('manifest-reference', 'manifest 引用的屏文件不存在', screen.file))
    for (const file of manifest.files || []) {
      const found = byPath.get(file.path.toLowerCase())
      if (!found) issues.push(issue('manifest-reference', 'manifest 引用的文件不存在', file.path))
      else {
        if (file.size !== undefined && file.size !== found.size) issues.push(issue('manifest-size-mismatch', 'manifest 文件大小与实际不一致', file.path))
        if (file.sha256 && found.sha256 && file.sha256 !== found.sha256) issues.push(issue('manifest-hash-mismatch', 'manifest 文件哈希与实际不一致', file.path))
      }
    }
    if (manifest.entry && !byPath.has(manifest.entry.toLowerCase())) issues.push(issue('manifest-reference', 'manifest entry 文件不存在', manifest.entry))
  }
  return { ok: issues.length === 0, manifest: manifestResult.ok ? manifestInput : null, files: fileResult.files, totalBytes: fileResult.totalBytes, issues }
}

function pathWithinRoot(root, relative) {
  const resolvedRoot = path.resolve(root)
  const resolved = path.resolve(resolvedRoot, relative)
  return resolved === resolvedRoot || resolved.startsWith(`${resolvedRoot}${path.sep}`)
}

export async function scanDesignDirectory(root, options = {}) {
  const limits = limitsOf(options)
  if (typeof root !== 'string' || !root) return { ok: false, files: [], totalBytes: 0, issues: [issue('root', '设计目录不能为空')] }
  const issues = []
  const files = []
  const seen = new Set()
  let totalBytes = 0
  const rootPath = path.resolve(root)
  let rootStat
  try { rootStat = await fsp.lstat(rootPath) } catch (error) {
    return { ok: false, files: [], totalBytes: 0, issues: [issue('root', error.message, rootPath)] }
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return { ok: false, files: [], totalBytes: 0, issues: [issue('root', '根路径必须是普通目录且不能是软链接', rootPath)] }
  const resolvedRoot = await fsp.realpath(rootPath)
  async function walk(directory, relativeDirectory, depth) {
    let entries
    try {
      const directoryStat = await fsp.lstat(directory)
      if (directoryStat.isSymbolicLink() || !directoryStat.isDirectory()) {
        issues.push(issue(directoryStat.isSymbolicLink() ? 'symlink' : 'special-file', '只允许普通目录', relativeDirectory))
        return
      }
      const actual = await fsp.realpath(directory)
      if (!pathWithinRoot(resolvedRoot, actual)) {
        issues.push(issue('path-traversal', '目录解析后越出设计目录', relativeDirectory))
        return
      }
      entries = await fsp.readdir(directory, { withFileTypes: true })
    } catch (error) {
      issues.push(issue('read', error.message, relativeDirectory))
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const relative = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name
      if (options.skipJunk !== false && isJunkPath(relative)) continue
      const checked = validateRelativePath(relative, { allowHidden: false, allowSensitive: false, maxPathLength: limits.maxPathLength, maxPathDepth: limits.maxPathDepth })
      if (!checked.ok) {
        if (options.skipJunk !== false && isJunkPath(relative)) continue
        issues.push(...checked.issues.map((item) => issue(item.code, item.message, relative)))
        continue
      }
      const absolute = path.join(directory, entry.name)
      if (!pathWithinRoot(rootPath, absolute)) {
        issues.push(issue('path-traversal', '目录项越出设计目录', relative))
        continue
      }
      let stat
      try { stat = await fsp.lstat(absolute) } catch (error) {
        issues.push(issue('stat', error.message, relative))
        continue
      }
      if (stat.isSymbolicLink()) {
        issues.push(issue('symlink', '不允许软链接', relative))
        continue
      }
      if (stat.isDirectory()) {
        if (depth >= limits.maxPathDepth) {
          issues.push(issue('path-depth', `目录深度超过 ${limits.maxPathDepth}`, relative))
          continue
        }
        await walk(absolute, relative, depth + 1)
        continue
      }
      if (!stat.isFile()) {
        issues.push(issue('special-file', '只允许普通文件', relative))
        continue
      }
      if (stat.size > limits.maxFileBytes) {
        issues.push(issue('file-too-large', `单文件超过 ${limits.maxFileBytes} 字节`, relative))
        continue
      }
      totalBytes += stat.size
      if (!Number.isSafeInteger(totalBytes) || totalBytes > limits.maxTotalBytes) {
        issues.push(issue('total-too-large', `总大小超过 ${limits.maxTotalBytes} 字节`, relative))
        return
      }
      if (files.length >= limits.maxFiles) {
        issues.push(issue('file-count', `文件数超过 ${limits.maxFiles}`))
        return
      }
      let data
      let handle
      try {
        handle = await fsp.open(absolute, fs.constants.O_RDONLY | (typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0))
        const opened = await handle.stat()
        if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size || opened.mtimeMs !== stat.mtimeMs) throw Object.assign(new Error('文件在扫描期间发生变化或替换'), { code: 'FILE_CHANGED' })
        data = await handle.readFile()
        const after = await handle.stat()
        if (after.dev !== opened.dev || after.ino !== opened.ino || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || data.length !== opened.size) throw Object.assign(new Error('文件在读取期间发生变化'), { code: 'FILE_CHANGED' })
      } catch (error) {
        issues.push(issue(error.code === 'ELOOP' ? 'symlink' : 'read', error.message, relative))
        continue
      } finally {
        if (handle) await handle.close().catch(() => {})
      }
      files.push({ path: relative, size: stat.size, absolute, data })
    }
  }
  await walk(rootPath, '', 0)
  return { ok: issues.length === 0, files, totalBytes, issues }
}

export function isSafeDesignPath(value, options = {}) {
  const result = validateRelativePath(value, { allowHidden: false, allowSensitive: false, ...options })
  return result.ok
}

export { isSensitivePath }
