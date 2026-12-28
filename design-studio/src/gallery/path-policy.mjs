import path from 'node:path'

const HIDDEN_NAME = /^\./
const CONTROL = /[\u0000-\u001f\u007f]/
const DRIVE_PATH = /^[A-Za-z]:([\\/]|$)/
const SENSITIVE_NAMES = new Set([
  '.env', '.env.local', '.env.production', '.env.development', '.npmrc', '.yarnrc',
  '.git', '.gitconfig', '.gitignore', '.gitattributes', '.hg', '.svn', '.bzr',
  '.ssh', '.aws', '.azure', '.docker', '.kube', 'id_rsa', 'id_dsa', 'id_ecdsa',
  'id_ed25519', 'authorized_keys', 'known_hosts', 'credentials', 'credentials.json', 'auth.json', '.netrc', '.htpasswd', '.pypirc',
  'secrets', 'secrets.json', 'secret', 'token.json', 'tokens.json', 'private.key', 'private.pem', 'server.key',
  'config.local.json', 'npm-debug.log', 'yarn-error.log',
])
const JUNK_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini'])

export const DEFAULT_LIMITS = Object.freeze({
  maxFiles: 200,
  maxFileBytes: 4 * 1024 * 1024,
  maxTotalBytes: 12 * 1024 * 1024,
  maxArchiveBytes: 8 * 1024 * 1024,
  maxPathLength: 240,
  maxPathDepth: 8,
  maxManifestBytes: 64 * 1024,
})

function text(value) {
  return typeof value === 'string' ? value : ''
}

export function isJunkPath(value) {
  const input = text(value)
  if (!input || input.includes('\\') || CONTROL.test(input) || input.startsWith('/') || DRIVE_PATH.test(input)) return false
  const parts = input.split('/')
  if (parts.some((part) => part === '.' || part === '..' || part === '')) return false
  return parts.some((part) => part.toLowerCase() === '__macosx' || JUNK_NAMES.has(part.toLowerCase()) || part.startsWith('._'))
}

export function isSensitivePath(value) {
  const input = text(value).replaceAll('\\', '/')
  return input.split('/').filter(Boolean).some((part) => {
    const lower = part.toLowerCase()
    return HIDDEN_NAME.test(part) || SENSITIVE_NAMES.has(lower) || lower.endsWith('.pem') || lower.endsWith('.key') || lower.endsWith('.p12') || lower.endsWith('.pfx')
  })
}

function issue(code, message, path = '') {
  return { code, path, message }
}

export function validateRelativePath(value, options = {}) {
  const {
    allowHidden = false,
    allowSensitive = false,
    maxPathLength = DEFAULT_LIMITS.maxPathLength,
    maxPathDepth = DEFAULT_LIMITS.maxPathDepth,
    allowDirectory = false,
  } = options
  if (typeof value !== 'string' || value.length === 0) return { ok: false, issues: [issue('path-empty', '路径不能为空')] }
  if (value.length > maxPathLength) return { ok: false, issues: [issue('path-too-long', `路径长度超过 ${maxPathLength}`, value)] }
  if (CONTROL.test(value)) return { ok: false, issues: [issue('path-control', '路径含有 NUL 或控制字符', value)] }
  if (value.includes('\\')) return { ok: false, issues: [issue('path-backslash', '路径不能包含反斜杠', value)] }
  if (value.startsWith('/') || value.startsWith('//') || DRIVE_PATH.test(value)) return { ok: false, issues: [issue('path-absolute', '路径必须是包内相对路径', value)] }
  if (!allowDirectory && value.endsWith('/')) return { ok: false, issues: [issue('path-directory', '文件路径不能以斜杠结尾', value)] }

  const parts = value.split('/')
  if (parts.length > maxPathDepth) return { ok: false, issues: [issue('path-depth', `路径深度超过 ${maxPathDepth}`, value)] }
  if (parts.some((part) => part.length === 0)) return { ok: false, issues: [issue('path-empty-segment', '路径不能包含空目录名', value)] }
  if (parts.some((part) => part === '.' || part === '..')) return { ok: false, issues: [issue('path-traversal', '路径不能包含 . 或 .. 段', value)] }
  if (!allowHidden && parts.some((part) => HIDDEN_NAME.test(part))) return { ok: false, issues: [issue('hidden-file', '不允许隐藏文件或隐藏目录', value)] }
  if (!allowSensitive && isSensitivePath(value)) return { ok: false, issues: [issue('sensitive-file', '不允许敏感文件或凭据路径', value)] }
  return { ok: true, path: parts.join('/') }
}

export function safePath(value, options = {}) {
  const result = validateRelativePath(value, options)
  return result.ok ? result.path : null
}

export function validateArchivePath(value, options = {}) {
  const candidate = options.allowDirectory && typeof value === 'string' && value.endsWith('/') ? value.slice(0, -1) : value
  const structural = validateRelativePath(candidate, { ...options, allowHidden: true, allowSensitive: true, allowDirectory: true })
  if (!structural.ok) return structural
  if (isJunkPath(candidate)) return { ok: true, skipped: true, path: String(value) }
  return validateRelativePath(candidate, { ...options, allowDirectory: true })
}

export function pathIsInside(root, candidate) {
  if (typeof root !== 'string' || typeof candidate !== 'string') return false
  const base = path.resolve(root)
  const target = path.resolve(candidate)
  const relative = path.relative(base, target)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

export const PATH_POLICY = Object.freeze({
  hidden: 'reject',
  sensitive: 'reject',
  symlink: 'reject',
  traversal: 'reject',
  absolute: 'reject',
  junk: 'skip',
})

export class GalleryValidationError extends Error {
  constructor(message, issues = [], code = 'invalid-gallery') {
    super(message)
    this.name = 'GalleryValidationError'
    this.code = code
    this.issues = Object.freeze([...issues])
  }
}
