import { coreError } from './errors'

export type FileKind = 'file' | 'directory' | 'symlink' | 'other'

export interface FileStat {
  readonly kind: FileKind
  readonly size: number
  readonly mtimeMs: number
  readonly identity?: string
}

export interface FileStatLike {
  readonly kind?: FileKind
  readonly type?: FileKind
  readonly size?: number
  readonly mtimeMs?: number
  readonly birthTimeMs?: number
  readonly birthtimeMs?: number
  readonly isSymlink?: boolean
  readonly isSymbolicLink?: boolean
  isFile?(): boolean
  isDirectory?(): boolean
}

export interface DirectoryEntry {
  readonly name: string
  readonly kind: FileKind
  readonly birthTimeMs?: number
  readonly mtimeMs?: number
}

export interface DirectoryEntryLike {
  readonly name: string
  readonly kind?: FileKind
  readonly type?: FileKind
  readonly birthTimeMs?: number
  readonly birthtimeMs?: number
  readonly mtimeMs?: number
  readonly isSymlink?: boolean
  readonly isSymbolicLink?: boolean
}

export type FileData = string | Uint8Array

export interface CoreFsReadAdapter {
  stat(path: string): Promise<FileStatLike | null> | FileStatLike | null
  readFile?(path: string): Promise<Uint8Array | string | null> | Uint8Array | string | null
  readDirectory?(path: string): Promise<readonly (DirectoryEntryLike | string)[]> | readonly (DirectoryEntryLike | string)[]
  readdir?(path: string): Promise<readonly (DirectoryEntryLike | string)[]> | readonly (DirectoryEntryLike | string)[]
  realpath?(path: string): Promise<string | null> | string | null
}

export interface CoreFsAdapter extends CoreFsReadAdapter {
  readFile(path: string): Promise<Uint8Array | null> | Uint8Array | null
  createExclusive(path: string, data: FileData): Promise<void> | void
  writeFile(path: string, data: FileData): Promise<void> | void
  rename(from: string, to: string): Promise<void> | void
  remove(path: string): Promise<void> | void
  mkdir(path: string): Promise<void> | void
  now?(): number
  sleep?(milliseconds: number): Promise<void> | void
  randomToken?(): string
  renewLock(path: string, token: string, expectedAt: number, nextAt: number): Promise<boolean> | boolean
  removeIfLock(path: string, token: string, expectedAt: number): Promise<boolean> | boolean
  removeIfContents(path: string, expected: Uint8Array): Promise<boolean> | boolean
}

export type MaybePromise<T> = T | Promise<T>

export async function callAdapter<T>(value: MaybePromise<T>): Promise<T> {
  return await value
}

export async function readDirectorySafe(fs: CoreFsReadAdapter, path: string): Promise<readonly DirectoryEntry[]> {
  const read = fs.readDirectory ?? fs.readdir
  if (!read) throw coreError('invalid-path', '文件适配器缺少 readdir/readDirectory 能力')
  const entries = await callAdapter(read.call(fs, path))
  const output: DirectoryEntry[] = []
  for (const entry of entries) {
    if (typeof entry === 'string') {
      const stat = await callAdapter(fs.stat(`${path.replace(/[\\\\/]$/, '')}/${entry}`))
      output.push({ name: entry, kind: stat ? fileKind(stat) : 'other', birthTimeMs: stat?.birthTimeMs ?? stat?.birthtimeMs, mtimeMs: stat?.mtimeMs })
    } else {
      const kind = entry.isSymlink === true || entry.isSymbolicLink === true ? 'symlink' : entry.kind ?? entry.type ?? 'other'
      output.push({ name: entry.name, kind, birthTimeMs: entry.birthTimeMs ?? entry.birthtimeMs, mtimeMs: entry.mtimeMs })
    }
  }
  return output
}

export async function realpathSafe(fs: CoreFsReadAdapter, path: string): Promise<string> {
  if (!fs.realpath) throw coreError('invalid-path', '文件适配器缺少 realpath 能力，不能安全解析软链接', { path })
  const resolved = await callAdapter(fs.realpath(path))
  if (!resolved) throw coreError('invalid-path', `无法解析真实路径：${path}`, { path })
  return resolved
}

export function fileKind(stat: FileStatLike): FileKind {
  if (stat.isSymlink === true || stat.isSymbolicLink === true) return 'symlink'
  if (stat.kind) return stat.kind
  if (stat.type) return stat.type
  if (stat.isFile?.()) return 'file'
  if (stat.isDirectory?.()) return 'directory'
  return 'other'
}

export function utf8ByteLength(text: string): number {
  let bytes = 0
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code < 0x80) bytes++
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length && text.charCodeAt(index + 1) >= 0xdc00 && text.charCodeAt(index + 1) <= 0xdfff) {
      bytes += 4
      index++
    } else bytes += 3
  }
  return bytes
}

export function textBytes(text: string): Uint8Array {
  const output: number[] = []
  for (let index = 0; index < text.length; index++) {
    let code = text.charCodeAt(index)
    if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const low = text.charCodeAt(index + 1)
      if (low >= 0xdc00 && low <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00)
        index++
      }
    }
    if (code < 0x80) output.push(code)
    else if (code < 0x800) output.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    else if (code < 0x10000) output.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    else output.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
  }
  return new Uint8Array(output)
}

export function decodeText(bytes: Uint8Array): string {
  let output = ''
  for (let index = 0; index < bytes.length;) {
    const first = bytes[index++]
    let code = 0xfffd
    if (first < 0x80) code = first
    else if ((first & 0xe0) === 0xc0 && index < bytes.length && (bytes[index] & 0xc0) === 0x80) {
      code = ((first & 0x1f) << 6) | (bytes[index++] & 0x3f)
      if (code < 0x80) code = 0xfffd
    } else if ((first & 0xf0) === 0xe0 && index + 1 < bytes.length && (bytes[index] & 0xc0) === 0x80 && (bytes[index + 1] & 0xc0) === 0x80) {
      code = ((first & 0x0f) << 12) | ((bytes[index++] & 0x3f) << 6) | (bytes[index++] & 0x3f)
      if (code < 0x800 || (code >= 0xd800 && code <= 0xdfff)) code = 0xfffd
    } else if ((first & 0xf8) === 0xf0 && index + 2 < bytes.length && (bytes[index] & 0xc0) === 0x80 && (bytes[index + 1] & 0xc0) === 0x80 && (bytes[index + 2] & 0xc0) === 0x80) {
      code = ((first & 0x07) << 18) | ((bytes[index++] & 0x3f) << 12) | ((bytes[index++] & 0x3f) << 6) | (bytes[index++] & 0x3f)
      if (code < 0x10000 || code > 0x10ffff) code = 0xfffd
    }
    output += code <= 0xffff ? String.fromCharCode(code) : String.fromCharCode(0xd800 + ((code - 0x10000) >> 10), 0xdc00 + ((code - 0x10000) & 0x3ff))
  }
  return output
}
