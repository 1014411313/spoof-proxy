import { isAbsolute, relative, resolve, sep } from 'node:path'
import { RuntimeError } from './errors'

export interface PathStatLike {
  readonly exists: boolean
  readonly isDir: boolean
  readonly isSymlink?: boolean
}

export type PathStatReader = (path: string) => Promise<PathStatLike>

const WINDOWS_ABSOLUTE_PATH = /^[a-z]:[\\/]/i
const SENSITIVE_NAMES = new Set([
  '.aicode',
  '.env',
  '.env.local',
  '.env.production',
  '.git',
  '.gitconfig',
  '.git-credentials',
  '.npmrc',
  '.ssh',
  '.gnupg',
  'id_rsa',
  'id_ed25519',
  'authorized_keys',
])

function isHiddenOrSensitive(segment: string): boolean {
  return segment.startsWith('.') || SENSITIVE_NAMES.has(segment.toLowerCase())
}

function invalidPath(message: string, path: unknown, details: Record<string, unknown> = {}): RuntimeError {
  return new RuntimeError('INVALID_PATH', message, {
    ...(typeof path === 'string' ? { path } : {}),
    ...details,
  })
}

function normalizedParts(input: string): string[] {
  return input.replace(/\\/g, '/').split('/').filter((part: string) => part.length > 0 && part !== '.')
}

export class WorkspacePathGuard {
  readonly root: string

  constructor(root: string) {
    if (typeof root !== 'string' || !root.trim() || root.includes('\0') || !isAbsolute(root)) {
      throw new RuntimeError('INVALID_WORKSPACE_CONTEXT', '设计根必须是绝对路径', {
        field: 'designRoot',
      })
    }
    this.root = resolve(root)
    if (this.root === sep) {
      throw new RuntimeError('INVALID_WORKSPACE_CONTEXT', '设计根不能是文件系统根目录', {
        field: 'designRoot',
      })
    }
  }

  resolve(input: string): string {
    if (typeof input !== 'string' || !input.trim() || input.includes('\0')) {
      throw invalidPath('路径为空或包含无效字符', input)
    }
    const raw = input.replace(/\\/g, '/')
    const parts = raw.split('/')
    if (parts.some((part: string) => part === '..')) {
      throw invalidPath('路径不得包含 ..', input)
    }
    if (WINDOWS_ABSOLUTE_PATH.test(raw)) {
      throw invalidPath('Windows 盘符路径无法在当前执行环境确认', input)
    }
    if (raw.startsWith('/')) return this.assertInside(resolve(raw), input)
    for (const part of parts) {
      if (part && part !== '.' && isHiddenOrSensitive(part)) {
        throw invalidPath('路径包含隐藏或敏感段', input, { segment: part })
      }
    }
    return this.assertInside(resolve(this.root, raw), input)
  }

  resolveRoot(): string {
    return this.root
  }

  assertInside(candidate: string, original: unknown = candidate): string {
    const outside = relative(this.root, candidate)
    if (outside === '..' || outside.startsWith(`..${sep}`) || isAbsolute(outside)) {
      throw invalidPath('路径必须位于当前设计根内', original, { root: this.root })
    }
    const parts = normalizedParts(relative(this.root, candidate))
    for (const part of parts) {
      if (isHiddenOrSensitive(part)) {
        throw invalidPath('路径包含隐藏或敏感段', original, { segment: part })
      }
    }
    return candidate
  }

  parent(path: string): string {
    const candidate = this.resolve(path)
    const parent = resolve(candidate, '..')
    return this.assertInside(parent, path)
  }

  async verifyNoSymlinks(
    path: string,
    readStat: PathStatReader,
    options: { readonly allowMissingLeaf?: boolean } = {},
  ): Promise<string> {
    const candidate = this.resolve(path)
    const parts = normalizedParts(relative(sep, candidate))
    let current = sep
    let previous: PathStatLike | null = null
    const allowMissingLeaf = options.allowMissingLeaf === true
    for (let index = -1; index < parts.length; index += 1) {
      if (index >= 0) {
        if (!previous?.isDir) {
          throw new RuntimeError('NOT_DIRECTORY', '路径中的父项不是目录', { path: current })
        }
        current = resolve(current, parts[index])
      }
      const info = await readStat(current)
      if (!info || typeof info.exists !== 'boolean' || typeof info.isDir !== 'boolean') {
        throw new RuntimeError('HOST_INVALID_RESPONSE', '宿主返回了无效的文件状态', { path: current })
      }
      if (!info.exists) {
        if (index === parts.length - 1 && allowMissingLeaf) return candidate
        throw new RuntimeError('NOT_FOUND', '路径父级不存在，无法确认安全性', { path: current })
      }
      if (info.isSymlink !== false) {
        throw new RuntimeError('SYMLINK_UNCONFIRMED', '无法确认路径不包含符号链接，已拒绝访问', {
          path: current,
        })
      }
      previous = info
    }
    return candidate
  }
}

export function isSensitivePathSegment(segment: string): boolean {
  return isHiddenOrSensitive(segment)
}
