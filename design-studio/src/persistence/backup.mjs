import { createHash } from 'node:crypto'
import { assertPersistenceAdapter, isMissingFileError, normalizeBytes, withFileLock } from './adapter.mjs'
import { persistenceError } from './errors.mjs'
import { PERSISTENCE_BACKUP_LIMITS, isValidIdentity } from './schema.mjs'

export const BACKUP_MANIFEST_KIND = 'aicode-plugin-data'
export const BACKUP_MANIFEST_VERSION = 1
export const RESTORE_CONFLICT_STRATEGIES = Object.freeze(['skip', 'overwrite', 'keep-both'])

const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const shaPattern = /^[a-f0-9]{64}$/

export function normalizeBackupPath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024 || value.includes('\0')) {
    throw persistenceError('invalid-path', '备份相对路径无效')
  }
  const normalized = value.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[a-z]:/i.test(normalized) || normalized.endsWith('/')) {
    throw persistenceError('invalid-path', '备份路径必须是相对文件路径')
  }
  const parts = normalized.split('/')
  if (parts.length > PERSISTENCE_BACKUP_LIMITS.maxDepth
    || parts.some((part) => part === '' || part === '.' || part === '..' || part.length > 255 || /[\u0000-\u001f\u007f]/.test(part))) {
    throw persistenceError('invalid-path', '备份路径包含空段、父目录或超出深度')
  }
  return parts.join('/')
}

export function createBackupSection(pluginId, fileInput) {
  if (!isValidIdentity(pluginId)) throw persistenceError('invalid-schema', '备份插件 ID 无效')
  const entries = collectFiles(fileInput)
  if (entries.length > PERSISTENCE_BACKUP_LIMITS.maxFilesPerSection) {
    throw persistenceError('too-large', '备份区段文件数超限', { pluginId, maxFiles: PERSISTENCE_BACKUP_LIMITS.maxFilesPerSection, fileCount: entries.length })
  }
  let totalBytes = 0
  const files = entries.map(([inputPath, inputBytes]) => {
    const path = normalizeBackupPath(inputPath)
    const bytes = normalizeBytes(inputBytes, path)
    if (bytes.byteLength > PERSISTENCE_BACKUP_LIMITS.maxFileBytes) {
      throw persistenceError('too-large', '备份文件超出单文件上限', { pluginId, path, maxBytes: PERSISTENCE_BACKUP_LIMITS.maxFileBytes, sizeBytes: bytes.byteLength })
    }
    totalBytes += bytes.byteLength
    if (totalBytes > PERSISTENCE_BACKUP_LIMITS.maxSectionBytes) {
      throw persistenceError('too-large', '备份区段总量超限', { pluginId, maxBytes: PERSISTENCE_BACKUP_LIMITS.maxSectionBytes, sizeBytes: totalBytes })
    }
    return Object.freeze({ path, bytes, sizeBytes: bytes.byteLength, sha256: sha256(bytes) })
  })
  files.sort((left, right) => left.path.localeCompare(right.path))
  return Object.freeze({ pluginId, schemaVersion: BACKUP_MANIFEST_VERSION, fileCount: files.length, totalBytes, files: Object.freeze(files) })
}

export function createExportManifest(sections, createdAt = new Date().toISOString()) {
  if (!Array.isArray(sections)) throw persistenceError('invalid-schema', '备份 sections 必须为数组')
  if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) {
    throw persistenceError('invalid-schema', '备份时间必须为有效日期')
  }
  const seen = new Set()
  const normalized = sections.map((section) => {
    validateBackupSection(section)
    if (seen.has(section.pluginId)) throw persistenceError('invalid-schema', `插件备份区段重复：${section.pluginId}`)
    seen.add(section.pluginId)
    return Object.freeze({
      pluginId: section.pluginId,
      schemaVersion: section.schemaVersion,
      fileCount: section.fileCount,
      totalBytes: section.totalBytes,
      files: Object.freeze(section.files.map(({ path, sizeBytes, sha256 }) => Object.freeze({ path, sizeBytes, sha256 }))),
    })
  })
  return Object.freeze({ kind: BACKUP_MANIFEST_KIND, manifestVersion: BACKUP_MANIFEST_VERSION, createdAt, sections: Object.freeze(normalized) })
}

export function validateExportManifest(manifest) {
  if (!plain(manifest) || manifest.kind !== BACKUP_MANIFEST_KIND || manifest.manifestVersion !== BACKUP_MANIFEST_VERSION
    || typeof manifest.createdAt !== 'string' || !Number.isFinite(Date.parse(manifest.createdAt)) || !Array.isArray(manifest.sections)) {
    throw persistenceError('invalid-schema', '导入清单格式无效或版本不受支持')
  }
  const seen = new Set()
  for (const section of manifest.sections) {
    validateManifestSection(section)
    if (seen.has(section.pluginId)) throw persistenceError('invalid-schema', `导入清单区段重复：${section.pluginId}`)
    seen.add(section.pluginId)
  }
  return manifest
}

export function validateBackupBundle(bundle) {
  if (!plain(bundle)) throw persistenceError('invalid-schema', '备份包必须为对象')
  validateExportManifest(bundle.manifest)
  if (!Array.isArray(bundle.sections)) throw persistenceError('invalid-schema', '备份包 sections 必须为数组')
  const manifestSections = new Map(bundle.manifest.sections.map((section) => [section.pluginId, section]))
  const payloadSections = new Map()
  for (const section of bundle.sections) {
    validateBackupSection(section)
    if (payloadSections.has(section.pluginId)) throw persistenceError('invalid-schema', `备份载荷区段重复：${section.pluginId}`)
    payloadSections.set(section.pluginId, section)
  }
  if (manifestSections.size !== payloadSections.size) throw persistenceError('corrupt', '备份清单与载荷区段数量不一致')
  for (const [pluginId, manifestSection] of manifestSections) {
    const payloadSection = payloadSections.get(pluginId)
    if (!payloadSection || !sameManifestSection(manifestSection, payloadSection)) {
      throw persistenceError('corrupt', `插件 ${pluginId} 的清单与载荷不一致`)
    }
  }
  return bundle
}

export async function exportBackupBundle({ adapter: adapterInput, sections, createdAt = new Date().toISOString() }) {
  const adapter = assertPersistenceAdapter(adapterInput)
  if (!Array.isArray(sections)) throw persistenceError('invalid-input', '导出区段必须为数组')
  const exported = []
  for (const source of sections) {
    if (!plain(source) || !isValidIdentity(source.pluginId) || typeof source.directory !== 'string' || !source.directory) {
      throw persistenceError('invalid-input', '导出区段缺少 pluginId 或 directory')
    }
    if (!Array.isArray(source.files)) throw persistenceError('invalid-input', '导出文件清单必须为数组', { pluginId: source.pluginId })
    if (source.files.length > PERSISTENCE_BACKUP_LIMITS.maxFilesPerSection) {
      throw persistenceError('too-large', '备份区段文件数超限', { pluginId: source.pluginId, maxFiles: PERSISTENCE_BACKUP_LIMITS.maxFilesPerSection, fileCount: source.files.length })
    }
    const files = Object.create(null)
    const seen = new Set()
    for (const pathInput of source.files) {
      const path = normalizeBackupPath(pathInput)
      if (seen.has(path)) throw persistenceError('invalid-schema', `导出文件重复：${path}`, { pluginId: source.pluginId })
      seen.add(path)
      const fullPath = `${source.directory.replace(/\/+$/, '')}/${path}`
      let contents
      try {
        contents = await adapter.readFile(fullPath, PERSISTENCE_BACKUP_LIMITS.maxFileBytes)
      } catch (error) {
        if (error?.code === 'TOO_LARGE' || error?.code === 'too-large') {
          throw persistenceError('too-large', '备份文件超出单文件上限', { pluginId: source.pluginId, path, maxBytes: PERSISTENCE_BACKUP_LIMITS.maxFileBytes })
        }
        throw persistenceError('io', `无法读取备份文件：${path}`, { pluginId: source.pluginId, path })
      }
      const bytes = normalizeBytes(contents, path)
      if (bytes.byteLength > PERSISTENCE_BACKUP_LIMITS.maxFileBytes) {
        throw persistenceError('too-large', '备份文件超出单文件上限', { pluginId: source.pluginId, path, maxBytes: PERSISTENCE_BACKUP_LIMITS.maxFileBytes, sizeBytes: bytes.byteLength })
      }
      Object.defineProperty(files, path, { value: bytes, enumerable: true, writable: true, configurable: true })
    }
    exported.push(createBackupSection(source.pluginId, files))
  }
  const bundle = { manifest: createExportManifest(exported, createdAt), sections: exported }
  return Object.freeze(bundle)
}

export async function restoreBackupBundle({ adapter: adapterInput, bundle, root, conflictStrategy = 'skip', now = () => Date.now(), lockOptions = {} }) {
  const adapter = assertPersistenceAdapter(adapterInput)
  validateBackupBundle(bundle)
  if (typeof root !== 'string' || !root.trim()) throw persistenceError('invalid-input', '恢复 root 不能为空')
  if (!RESTORE_CONFLICT_STRATEGIES.includes(conflictStrategy)) {
    throw persistenceError('invalid-input', '恢复冲突策略无效', { conflictStrategy })
  }
  if (typeof now !== 'function') throw persistenceError('invalid-input', 'now 必须是函数')

  const result = { written: [], skipped: [], conflicts: [], lockFailures: [], lockStates: [] }
  for (const section of bundle.sections) {
    for (const file of section.files) {
      const path = `${root.replace(/\/+$/, '')}/plugins/${section.pluginId}/${file.path}`
      const lockResult = await withFileLock(adapter, path, async () => {
        let existing
        let exists = false
        try {
          existing = await adapter.readFile(path, PERSISTENCE_BACKUP_LIMITS.maxFileBytes)
          exists = true
        } catch (error) {
          if (isMissingFileError(error)) exists = false
          else if (error?.code === 'TOO_LARGE' || error?.code === 'too-large') exists = true
          else throw persistenceError('io', `恢复前无法检查目标文件：${file.path}`, { pluginId: section.pluginId, path: file.path })
        }

        if (!exists) {
          try {
            const created = await adapter.createExclusiveFile(path, file.bytes)
            if (created) {
              result.written.push({ pluginId: section.pluginId, path: file.path, mode: 'created' })
              return
            }
            exists = true
          } catch (error) {
            if (error?.code === 'EEXIST' || error?.code === 'ALREADY_EXISTS') exists = true
            else throw persistenceError('io', `恢复文件写入失败：${file.path}`, { pluginId: section.pluginId, path: file.path })
          }
        }

        if (exists && existing !== undefined && bytesEqual(normalizeBytes(existing, file.path), file.bytes)) {
          result.skipped.push({ pluginId: section.pluginId, path: file.path, reason: 'identical' })
          return
        }
        result.conflicts.push({ pluginId: section.pluginId, path: file.path })
        if (conflictStrategy === 'skip') {
          result.skipped.push({ pluginId: section.pluginId, path: file.path, reason: 'conflict' })
          return
        }
        if (conflictStrategy === 'overwrite') {
          await adapter.writeFile(path, file.bytes, { overwrite: true })
          result.written.push({ pluginId: section.pluginId, path: file.path, mode: 'overwritten' })
          return
        }
        const preserved = await writeKeepBoth(adapter, path, file, now())
        result.written.push({ pluginId: section.pluginId, path: preserved, mode: 'kept-both' })
      }, lockOptions)
      if (lockResult) {
        const lockState = { pluginId: section.pluginId, path: file.path, lockAcquired: lockResult.lockAcquired, lockState: lockResult.lockState }
        result.lockStates.push(lockState)
        if (lockResult.lockAcquired === false) result.lockFailures.push(lockState)
      }
    }
  }
  return Object.freeze({
    written: Object.freeze(result.written),
    skipped: Object.freeze(result.skipped),
    conflicts: Object.freeze(result.conflicts),
    lockFailures: Object.freeze(result.lockFailures),
    lockStates: Object.freeze(result.lockStates),
  })
}

export function validateBackupSection(section) {
  if (!plain(section) || !isValidIdentity(section.pluginId) || section.schemaVersion !== BACKUP_MANIFEST_VERSION
    || !Array.isArray(section.files) || section.files.length > PERSISTENCE_BACKUP_LIMITS.maxFilesPerSection) {
    throw persistenceError('invalid-schema', '备份区段结构无效')
  }
  const paths = new Set()
  let totalBytes = 0
  for (const file of section.files) {
    if (!plain(file)) throw persistenceError('invalid-schema', '备份文件元数据无效')
    const path = normalizeBackupPath(file.path)
    if (paths.has(path)) throw persistenceError('invalid-schema', `备份区段路径重复：${path}`)
    paths.add(path)
    const bytes = normalizeBytes(file.bytes, path)
    if (!Number.isSafeInteger(file.sizeBytes) || file.sizeBytes !== bytes.byteLength
      || file.sizeBytes > PERSISTENCE_BACKUP_LIMITS.maxFileBytes || !shaPattern.test(file.sha256) || sha256(bytes) !== file.sha256) {
      throw persistenceError('corrupt', `备份文件大小或摘要不匹配：${path}`)
    }
    totalBytes += file.sizeBytes
  }
  if (!Number.isSafeInteger(section.fileCount) || section.fileCount !== section.files.length
    || !Number.isSafeInteger(section.totalBytes) || section.totalBytes !== totalBytes
    || totalBytes > PERSISTENCE_BACKUP_LIMITS.maxSectionBytes) {
    throw persistenceError('invalid-schema', '备份区段统计或总大小无效')
  }
  return section
}

function validateManifestSection(section) {
  if (!plain(section) || !isValidIdentity(section.pluginId) || section.schemaVersion !== BACKUP_MANIFEST_VERSION
    || !Array.isArray(section.files) || section.files.length > PERSISTENCE_BACKUP_LIMITS.maxFilesPerSection) {
    throw persistenceError('invalid-schema', '备份清单区段无效')
  }
  let total = 0
  const paths = new Set()
  for (const file of section.files) {
    if (!plain(file)) throw persistenceError('invalid-schema', '备份清单文件项无效')
    const path = normalizeBackupPath(file.path)
    if (paths.has(path)) throw persistenceError('invalid-schema', `备份清单路径重复：${path}`)
    paths.add(path)
    if (!Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 0 || file.sizeBytes > PERSISTENCE_BACKUP_LIMITS.maxFileBytes
      || typeof file.sha256 !== 'string' || !shaPattern.test(file.sha256)) {
      throw persistenceError('invalid-schema', `备份清单文件大小或摘要无效：${path}`)
    }
    total += file.sizeBytes
  }
  if (!Number.isSafeInteger(section.fileCount) || section.fileCount !== section.files.length
    || !Number.isSafeInteger(section.totalBytes) || section.totalBytes !== total || total > PERSISTENCE_BACKUP_LIMITS.maxSectionBytes) {
    throw persistenceError('too-large', '备份清单区段统计或总大小无效')
  }
}

function collectFiles(input) {
  if (input instanceof Map) return [...input.entries()]
  if (plain(input)) return Object.keys(input).map((key) => [key, input[key]])
  if (Array.isArray(input)) return input.map((entry) => {
    if (!plain(entry) || typeof entry.path !== 'string') throw persistenceError('invalid-schema', '备份文件条目无效')
    return [entry.path, entry.bytes]
  })
  throw persistenceError('invalid-schema', '备份文件必须为 Map、对象或条目数组')
}

function sameManifestSection(left, right) {
  if (left.schemaVersion !== right.schemaVersion || left.fileCount !== right.fileCount || left.totalBytes !== right.totalBytes || left.files.length !== right.files.length) return false
  const actual = new Map(right.files.map((file) => [file.path, file]))
  return left.files.every((file) => {
    const candidate = actual.get(file.path)
    return candidate && candidate.sizeBytes === file.sizeBytes && candidate.sha256 === file.sha256
  })
}

async function writeKeepBoth(adapter, originalPath, file, timestamp) {
  const slash = originalPath.lastIndexOf('/')
  const directory = originalPath.slice(0, slash)
  const basename = originalPath.slice(slash + 1)
  const stamp = Number.isSafeInteger(timestamp) && timestamp >= 0 ? timestamp : Date.now()
  const extAt = basename.lastIndexOf('.')
  const stem = extAt > 0 ? basename.slice(0, extAt) : basename
  const ext = extAt > 0 ? basename.slice(extAt) : ''
  for (let attempt = 0; attempt < 32; attempt++) {
    const suffix = `.imported-${stamp}${attempt ? `-${attempt}` : ''}`
    const maxStemLength = Math.max(1, 255 - suffix.length - ext.length)
    const target = `${directory}/${stem.slice(0, maxStemLength)}${suffix}${ext}`
    try {
      const created = await adapter.createExclusiveFile(target, file.bytes)
      if (created) return target
    } catch (error) {
      if (error?.code !== 'EEXIST' && error?.code !== 'ALREADY_EXISTS') {
        throw persistenceError('io', `无法保留冲突文件：${file.path}`, { path: file.path })
      }
    }
  }
  throw persistenceError('conflict', `无法为冲突文件分配副本名称：${file.path}`, { path: file.path })
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function bytesEqual(left, right) {
  if (left.byteLength !== right.byteLength) return false
  for (let index = 0; index < left.byteLength; index++) if (left[index] !== right[index]) return false
  return true
}
