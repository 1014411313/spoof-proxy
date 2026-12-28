/// <reference path="./plugin-sdk.d.ts" />
import { hostCall as sdkHostCall } from '@jieapi/plugin-sdk'
import { collectBytes, decodeBase64, encodeBase64, splitBytes } from './binary'
import { readWorkspaceContext, type WorkspaceContext, type WorkspaceContextOptions } from './context'
import { asRuntimeError, RuntimeError } from './errors'
import { WorkspacePathGuard } from './path'

export const RUNTIME_LIMITS = Object.freeze({
  maxTextReadBytes: 512 * 1024,
  maxTextWriteBytes: 1024 * 1024,
  maxBinaryReadBytes: 512 * 1024,
  maxBinaryWriteBytes: 1024 * 1024,
  maxBinaryChunkBytes: 64 * 1024,
  maxBinaryTransferBytes: 1024 * 1024,
  maxListEntries: 500,
})

export interface HostCall {
  <T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>
}

export interface HostStat {
  readonly exists: boolean
  readonly isDir: boolean
  readonly size: number
  readonly isSymlink?: boolean
}

export interface HostListEntry {
  readonly name: string
  readonly isDir: boolean
  readonly size: number
  readonly isSymlink?: boolean
}

export interface HostReadTextResult {
  readonly content: string
  readonly size: number
}

export interface HostReadBinaryResult {
  readonly bytes: Uint8Array
  readonly size: number
}

export interface RuntimeHostOptions extends WorkspaceContextOptions {
  readonly context?: WorkspaceContext
  readonly hostCall?: HostCall
}

export interface BinaryReadOptions {
  readonly chunkSize?: number
  readonly maxBytes?: number
}

export interface BinaryWriteOptions {
  readonly chunkSize?: number
  readonly maxBytes?: number
}

interface RawHostStat {
  exists?: unknown
  isDir?: unknown
  size?: unknown
  isSymlink?: unknown
}

interface RawHostList {
  entries?: unknown
}

interface RawHostText {
  content?: unknown
  size?: unknown
}

interface RawHostBinary {
  base64?: unknown
  size?: unknown
}

function utf8ByteLength(value: string): number {
  let bytes = 0
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        index += 1
      } else bytes += 3
    } else bytes += 3
  }
  return bytes
}

function finiteNonNegative(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RuntimeError('HOST_INVALID_RESPONSE', `宿主返回的 ${field} 无效`, { field })
  }
  return value
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new RuntimeError('HOST_INVALID_RESPONSE', `宿主返回的 ${field} 无效`, { field })
  return value
}

function validChunkSize(value: number | undefined): number {
  const chunkSize = value ?? RUNTIME_LIMITS.maxBinaryChunkBytes
  if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > RUNTIME_LIMITS.maxBinaryReadBytes) {
    throw new RuntimeError('INVALID_INPUT', 'chunkSize 必须是 1 至 512 KiB 的整数', { chunkSize })
  }
  return chunkSize
}

function validMaxBytes(value: number | undefined, fallback: number): number {
  const maxBytes = value ?? fallback
  if (!Number.isInteger(maxBytes) || maxBytes < 0 || maxBytes > RUNTIME_LIMITS.maxBinaryTransferBytes) {
    throw new RuntimeError('INVALID_INPUT', 'maxBytes 超出允许范围', { maxBytes })
  }
  return maxBytes
}

export class AiCodeHost {
  readonly context: WorkspaceContext
  readonly paths: WorkspacePathGuard
  private readonly callHost: HostCall

  constructor(options: RuntimeHostOptions = {}) {
    this.context = options.context
      ? readWorkspaceContext({
        workspaceRoot: options.context.workspaceRoot,
        designRoot: options.context.designRoot,
        workspaceName: options.context.workspaceName ?? undefined,
        contextKey: options.context.contextKey ?? undefined,
        home: options.context.home ?? undefined,
        dataDir: options.context.dataDir ?? undefined,
      })
      : readWorkspaceContext(options)
    this.paths = new WorkspacePathGuard(this.context.designRoot)
    this.callHost = options.hostCall ?? (sdkHostCall as unknown as HostCall)
    if (typeof this.callHost !== 'function') {
      throw new RuntimeError('SDK_UNAVAILABLE', '@jieapi/plugin-sdk hostCall 不可用')
    }
  }

  async stat(path: string): Promise<HostStat> {
    const safePath = await this.paths.verifyNoSymlinks(path, async (candidate) => this.statResolved(candidate), {
      allowMissingLeaf: true,
    })
    const info = await this.statResolved(safePath)
    if (info.exists) this.assertSymlinkConfirmed(info, safePath)
    return info
  }

  async readText(path: string): Promise<HostReadTextResult> {
    const safePath = await this.existingPath(path, false)
    const result = await this.call<RawHostText>('host.fs.read', { path: safePath })
    const content = requireString(result?.content, 'content')
    const size = result?.size === undefined ? utf8ByteLength(content) : finiteNonNegative(result.size, 'size')
    const actualSize = utf8ByteLength(content)
    if (size !== actualSize) {
      throw new RuntimeError('HOST_INVALID_RESPONSE', '宿主返回的文本大小与内容不一致', {
        reportedSize: size,
        actualSize,
      })
    }
    if (actualSize > RUNTIME_LIMITS.maxTextReadBytes || size > RUNTIME_LIMITS.maxTextReadBytes) {
      throw new RuntimeError('TOO_LARGE', '文本读取结果超过 512 KiB 限制', { maxBytes: RUNTIME_LIMITS.maxTextReadBytes })
    }
    return { content, size: actualSize }
  }

  async list(path = '.'): Promise<readonly HostListEntry[]> {
    const safePath = await this.existingPath(path, true)
    const result = await this.call<RawHostList>('host.fs.list', { path: safePath })
    if (!Array.isArray(result?.entries)) {
      throw new RuntimeError('HOST_INVALID_RESPONSE', '宿主返回的目录列表无效', { path: safePath })
    }
    if (result.entries.length > RUNTIME_LIMITS.maxListEntries) {
      throw new RuntimeError('TOO_LARGE', '目录条目超过 500 条限制', {
        maxEntries: RUNTIME_LIMITS.maxListEntries,
      })
    }
    return result.entries.map((entry, index) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new RuntimeError('HOST_INVALID_RESPONSE', '宿主返回了无效目录条目', { index })
      }
      const value = entry as Record<string, unknown>
      const name = requireString(value.name, `entries[${index}].name`)
      if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
        throw new RuntimeError('HOST_INVALID_RESPONSE', '宿主返回了不安全的目录条目名称', { index, name })
      }
      try {
        this.paths.resolve(`${safePath}/${name}`)
      } catch (error) {
        throw new RuntimeError('INVALID_PATH', '目录包含隐藏或敏感条目', {
          index,
          name,
          cause: asRuntimeError(error).message,
        })
      }
      if (value.isDir !== true && value.isDir !== false) {
        throw new RuntimeError('HOST_INVALID_RESPONSE', '宿主返回的目录条目类型无效', { index, name })
      }
      const size = finiteNonNegative(value.size, `entries[${index}].size`)
      if (value.isSymlink !== false) {
        throw new RuntimeError('SYMLINK_UNCONFIRMED', '目录条目无法确认不存在符号链接，已拒绝访问', { name })
      }
      return Object.freeze({
        name,
        isDir: value.isDir,
        size,
        ...(value.isSymlink === false ? { isSymlink: false } : {}),
      })
    })
  }

  async writeText(path: string, content: string): Promise<void> {
    if (typeof content !== 'string') throw new RuntimeError('INVALID_INPUT', 'content 必须是字符串')
    const size = utf8ByteLength(content)
    if (size > RUNTIME_LIMITS.maxTextWriteBytes) {
      throw new RuntimeError('TOO_LARGE', '文本写入内容超过 1 MiB 限制', {
        maxBytes: RUNTIME_LIMITS.maxTextWriteBytes,
      })
    }
    const safePath = await this.prepareWritePath(path)
    await this.call('host.fs.write', { path: safePath, content })
  }

  async atomicWriteText(path: string, content: string): Promise<void> {
    await this.writeText(path, content)
  }

  async readBinary(path: string): Promise<HostReadBinaryResult> {
    const safePath = await this.existingPath(path, false)
    const result = await this.call<RawHostBinary>('host.fs.readBinary', { path: safePath })
    const base64 = requireString(result?.base64, 'base64')
    const bytes = decodeBase64(base64)
    const size = result?.size === undefined ? bytes.byteLength : finiteNonNegative(result.size, 'size')
    if (size !== bytes.byteLength) {
      throw new RuntimeError('HOST_INVALID_RESPONSE', '宿主返回的二进制大小与内容不一致', {
        reportedSize: size,
        actualSize: bytes.byteLength,
      })
    }
    if (bytes.byteLength > RUNTIME_LIMITS.maxBinaryReadBytes || size > RUNTIME_LIMITS.maxBinaryReadBytes) {
      throw new RuntimeError('TOO_LARGE', '二进制读取结果超过 512 KiB 限制', {
        maxBytes: RUNTIME_LIMITS.maxBinaryReadBytes,
      })
    }
    return { bytes, size: bytes.byteLength }
  }

  async readBinaryChunks(path: string, options: BinaryReadOptions = {}): Promise<readonly Uint8Array[]> {
    const chunkSize = validChunkSize(options.chunkSize)
    const maxBytes = validMaxBytes(options.maxBytes, RUNTIME_LIMITS.maxBinaryReadBytes)
    if (maxBytes > RUNTIME_LIMITS.maxBinaryReadBytes) {
      throw new RuntimeError('INVALID_INPUT', '单次 host.fs.readBinary 最多读取 512 KiB', {
        maxBytes: RUNTIME_LIMITS.maxBinaryReadBytes,
      })
    }
    const bytes = await collectBytes(this.readBinaryChunkStream(path, chunkSize), maxBytes)
    return Object.freeze(splitBytes(bytes, chunkSize))
  }

  async *readBinaryChunkStream(path: string, chunkSize = RUNTIME_LIMITS.maxBinaryChunkBytes): AsyncGenerator<Uint8Array> {
    validChunkSize(chunkSize)
    const { bytes } = await this.readBinary(path)
    for (const chunk of splitBytes(bytes, chunkSize)) yield chunk
  }

  async writeBinaryChunkStream(
    path: string,
    chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    options: BinaryWriteOptions = {},
  ): Promise<void> {
    const maxBytes = validMaxBytes(options.maxBytes, RUNTIME_LIMITS.maxBinaryWriteBytes)
    if (maxBytes > RUNTIME_LIMITS.maxBinaryWriteBytes) {
      throw new RuntimeError('INVALID_INPUT', '单次 host.fs.writeBinary 最多写入 1 MiB', {
        maxBytes: RUNTIME_LIMITS.maxBinaryWriteBytes,
      })
    }
    const bytes = await collectBytes(chunks, maxBytes)
    await this.writeBinaryChunks(path, bytes, options)
  }

  async writeBinary(path: string, input: Uint8Array | ArrayBuffer | ReadonlyArray<number>): Promise<void> {
    const bytes = await collectBytes(input, RUNTIME_LIMITS.maxBinaryWriteBytes)
    const safePath = await this.prepareWritePath(path)
    await this.call('host.fs.writeBinary', { path: safePath, base64: encodeBase64(bytes) })
  }

  async writeBinaryChunks(path: string, input: Uint8Array | ArrayBuffer | ReadonlyArray<number> | Iterable<Uint8Array> | AsyncIterable<Uint8Array>, options: BinaryWriteOptions = {}): Promise<void> {
    const chunkSize = validChunkSize(options.chunkSize)
    const chunks = await collectBytes(input, validMaxBytes(options.maxBytes, RUNTIME_LIMITS.maxBinaryWriteBytes))
    let byteCount = 0
    for (const frame of splitBytes(chunks, chunkSize)) byteCount += frame.byteLength
    if (byteCount !== chunks.byteLength) throw new RuntimeError('BINARY_CHUNK_INVALID', '二进制分块长度校验失败')
    await this.writeBinary(path, chunks)
  }

  async notify(title: string, body: string, key?: string): Promise<void> {
    if (typeof title !== 'string' || typeof body !== 'string') {
      throw new RuntimeError('INVALID_INPUT', '通知标题和正文必须是字符串')
    }
    if (title.length > 100 || body.length > 1000 || (key !== undefined && (typeof key !== 'string' || key.length > 64))) {
      throw new RuntimeError('INVALID_INPUT', '通知内容超过宿主限制')
    }
    await this.call('host.notify', { title, body, ...(key === undefined ? {} : { key }) })
  }

  async log(level: 'debug' | 'info' | 'warn' | 'error', message: string, tag?: string): Promise<void> {
    if (!['debug', 'info', 'warn', 'error'].includes(level) || typeof message !== 'string') {
      throw new RuntimeError('INVALID_INPUT', '日志级别或消息无效')
    }
    if (message.length > 2000 || (tag !== undefined && (typeof tag !== 'string' || tag.length > 100))) {
      throw new RuntimeError('INVALID_INPUT', '日志内容超过宿主限制')
    }
    await this.call('host.log', { level, message, ...(tag === undefined ? {} : { tag }) })
  }

  private async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
    try {
      return await this.callHost<T>(method, params)
    } catch (error) {
      throw asRuntimeError(error, 'HOST_ERROR', `宿主调用失败：${method}`)
    }
  }

  private async statResolved(path: string): Promise<HostStat> {
    const result = await this.call<RawHostStat>('host.fs.stat', { path })
    if (typeof result?.exists !== 'boolean' || typeof result.isDir !== 'boolean') {
      throw new RuntimeError('HOST_INVALID_RESPONSE', '宿主返回的文件状态无效', { path })
    }
    const size = result.size === undefined && !result.exists ? 0 : finiteNonNegative(result.size, 'size')
    if (result.isSymlink !== undefined && typeof result.isSymlink !== 'boolean') {
      throw new RuntimeError('HOST_INVALID_RESPONSE', '宿主返回的符号链接状态无效', { path })
    }
    return Object.freeze({
      exists: result.exists,
      isDir: result.isDir,
      size,
      ...(result.isSymlink === undefined ? {} : { isSymlink: result.isSymlink }),
    })
  }

  private async existingPath(path: string, directory: boolean): Promise<string> {
    const safePath = await this.paths.verifyNoSymlinks(path, async (candidate) => this.statResolved(candidate), {
      allowMissingLeaf: false,
    })
    const info = await this.statResolved(safePath)
    if (!info.exists) throw new RuntimeError('NOT_FOUND', '路径不存在', { path: safePath })
    if (info.isDir !== directory) {
      throw new RuntimeError(directory ? 'NOT_DIRECTORY' : 'IS_DIRECTORY', directory ? '路径不是目录' : '路径是目录', {
        path: safePath,
      })
    }
    this.assertSymlinkConfirmed(info, safePath)
    return safePath
  }

  private async prepareWritePath(path: string): Promise<string> {
    const target = this.paths.resolve(path)
    await this.paths.verifyNoSymlinks(this.paths.root, async (candidate) => this.statResolved(candidate))
    const rootInfo = await this.statResolved(this.paths.root)
    if (!rootInfo.exists || !rootInfo.isDir) {
      throw new RuntimeError('NOT_DIRECTORY', '设计根不存在或不是目录', { path: this.paths.root })
    }
    this.assertSymlinkConfirmed(rootInfo, this.paths.root)
    const targetParts = target.slice(this.paths.root.length).split('/').filter(Boolean)
    let current = this.paths.root
    for (let index = 0; index < targetParts.length - 1; index += 1) {
      current = `${current}/${targetParts[index]}`
      let info = await this.statResolved(current)
      if (!info.exists) {
        await this.call('host.fs.mkdir', { path: current })
        info = await this.statResolved(current)
      }
      if (!info.exists || !info.isDir) {
        throw new RuntimeError('NOT_DIRECTORY', '目标父目录不存在或不是目录', { path: current })
      }
      this.assertSymlinkConfirmed(info, current)
    }
    const targetInfo = await this.statResolved(target)
    if (targetInfo.exists) {
      this.assertSymlinkConfirmed(targetInfo, target)
      if (targetInfo.isDir) throw new RuntimeError('IS_DIRECTORY', '目标路径是目录', { path: target })
    }
    return target
  }

  private assertSymlinkConfirmed(info: HostStat, path: string): void {
    if (info.isSymlink === true) {
      throw new RuntimeError('SYMLINK_UNCONFIRMED', '路径是符号链接，已拒绝访问', { path })
    }
    if (info.isSymlink !== false) {
      throw new RuntimeError('SYMLINK_UNCONFIRMED', '宿主未确认路径不是符号链接，已拒绝访问', { path })
    }
  }
}

export function createAiCodeHost(options: RuntimeHostOptions = {}): AiCodeHost {
  return new AiCodeHost(options)
}
