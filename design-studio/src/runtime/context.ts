import { basename, isAbsolute, relative, resolve, sep } from 'node:path'
import { RuntimeError } from './errors'

export interface RuntimeEnvironment {
  readonly [key: string]: string | undefined
}

export interface WorkspaceContextOptions {
  readonly env?: RuntimeEnvironment
  readonly workspaceRoot?: string
  readonly designRoot?: string
  readonly workspaceName?: string
  readonly contextKey?: string
  readonly home?: string
  readonly dataDir?: string
}

export interface WorkspaceContext {
  readonly workspaceRoot: string
  readonly designRoot: string
  readonly workspaceName: string | null
  readonly contextKey: string | null
  readonly home: string | null
  readonly dataDir: string | null
}

function runtimeEnvironment(): RuntimeEnvironment {
  const processValue = (globalThis as { process?: { env?: RuntimeEnvironment } }).process
  return processValue?.env ?? {}
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function normalizeAbsoluteRoot(value: string, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0') || !isAbsolute(value)) {
    throw new RuntimeError('INVALID_WORKSPACE_CONTEXT', `${field} 必须是绝对路径`, { field })
  }
  const normalized = resolve(value)
  if (normalized === sep || normalized.length < 2) {
    throw new RuntimeError('INVALID_WORKSPACE_CONTEXT', `${field} 不能指向文件系统根目录`, { field })
  }
  return normalized
}

function normalizeDesignRoot(value: string, workspaceRoot: string): string {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    throw new RuntimeError('INVALID_WORKSPACE_CONTEXT', 'designRoot 不能为空', { field: 'designRoot' })
  }
  const parts = value.replace(/\\/g, '/').split('/')
  if (parts.some((part) => part === '..' || (part && part !== '.' && part.startsWith('.')))) {
    throw new RuntimeError('INVALID_WORKSPACE_CONTEXT', 'designRoot 包含不安全的路径段', {
      field: 'designRoot',
    })
  }
  const candidate = isAbsolute(value) ? resolve(value) : resolve(workspaceRoot, value)
  const outside = relative(workspaceRoot, candidate)
  if (outside === '..' || outside.startsWith(`..${sep}`) || isAbsolute(outside)) {
    throw new RuntimeError('INVALID_WORKSPACE_CONTEXT', 'designRoot 必须位于当前工作区内', {
      field: 'designRoot',
    })
  }
  if (outside.split(sep).filter(Boolean).some((part) => part.startsWith('.'))) {
    throw new RuntimeError('INVALID_WORKSPACE_CONTEXT', 'designRoot 不得指向隐藏目录', {
      field: 'designRoot',
    })
  }
  return candidate
}

export function readWorkspaceContext(options: WorkspaceContextOptions = {}): WorkspaceContext {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new RuntimeError('INVALID_WORKSPACE_CONTEXT', 'workspace context options 必须是对象')
  }
  const envValue = options.env ?? runtimeEnvironment()
  if (!envValue || typeof envValue !== 'object' || Array.isArray(envValue)) {
    throw new RuntimeError('INVALID_WORKSPACE_CONTEXT', 'workspace environment 必须是对象')
  }
  const env = envValue
  const workspaceValue = readString(options.workspaceRoot)
    ?? readString(env.AICODE_WORKSPACE)
    ?? readString(env.AICODE_PROJECT_ROOT)
  if (!workspaceValue) {
    throw new RuntimeError('WORKSPACE_UNAVAILABLE', '未找到当前 AiCode 工作区')
  }
  const workspaceRoot = normalizeAbsoluteRoot(workspaceValue, 'workspaceRoot')
  const designValue = readString(options.designRoot)
    ?? readString(env.AICODE_DESIGN_ROOT)
    ?? workspaceRoot
  const designRoot = normalizeDesignRoot(designValue, workspaceRoot)
  const workspaceName = readString(options.workspaceName)
    ?? readString(env.AICODE_WORKSPACE_NAME)
    ?? basename(workspaceRoot)
  const contextKey = readString(options.contextKey) ?? readString(env.AICODE_CONTEXT_KEY)
  const home = readString(options.home) ?? readString(env.HOME)
  const dataDir = readString(options.dataDir) ?? readString(env.AICODE_DATA_DIR)
  return Object.freeze({
    workspaceRoot,
    designRoot,
    workspaceName,
    contextKey,
    home,
    dataDir,
  })
}
