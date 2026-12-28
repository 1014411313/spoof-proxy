import { coreError, err, ok, type ParseResult } from './errors'
import { parseDesignGoal, type DesignGoal } from './design-goal'

export type SnapshotFile = string

export interface SnapshotMetadata {
  readonly version: number
  readonly at: number
  readonly label: string
  readonly by?: string
  readonly files: Readonly<Record<string, SnapshotFile>>
  readonly screens: readonly string[]
  readonly devices?: readonly string[]
  readonly goal?: DesignGoal
}

export interface SnapshotInput {
  readonly previous?: SnapshotMetadata | null
  readonly at: number
  readonly label?: unknown
  readonly by?: unknown
  readonly files: Readonly<Record<string, SnapshotFile | { readonly hash: string; readonly bytes?: number }>>
  readonly screens?: readonly string[]
  readonly devices?: readonly string[]
  readonly goal?: unknown
}

const HASH_RE = /^[0-9a-f]{40}$/
const MAX_FILES = 300
const MAX_SCREENS = 300
const MAX_LABEL = 80

function safeRelativePath(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.startsWith('/') || value.includes('\u0000')) return false
  const parts = value.split('/')
  return parts.every((part) => part && part !== '.' && part !== '..')
}

function finiteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function parseFiles(value: unknown): ParseResult<Readonly<Record<string, SnapshotFile>>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return err(coreError('invalid-schema', '快照 files 必须是对象'))
  const files: Record<string, SnapshotFile> = {}
  const entries = Object.entries(value)
  if (entries.length > MAX_FILES) return err(coreError('too-large', `快照文件数不能超过 ${MAX_FILES}`))
  for (const [path, item] of entries) {
    if (!safeRelativePath(path)) return err(coreError('invalid-schema', `快照文件路径不安全：${path}`))
    const hash = typeof item === 'string' ? item : item && typeof item === 'object' && !Array.isArray(item) ? (item as { hash?: unknown }).hash : undefined
    const bytes = typeof item === 'object' && item !== null && !Array.isArray(item) ? (item as { bytes?: unknown }).bytes : undefined
    if (typeof hash !== 'string' || !HASH_RE.test(hash) || (bytes !== undefined && (!finiteNonNegative(bytes) || !Number.isSafeInteger(bytes)))) return err(coreError('invalid-schema', `快照文件元数据无效：${path}`))
    files[path] = hash
  }
  return ok(files)
}

function parseStringList(value: unknown, field: string, max: number): ParseResult<readonly string[]> {
  if (value === undefined) return ok([])
  if (!Array.isArray(value) || value.length > max || value.some((item) => !safeRelativePath(item))) return err(coreError('invalid-schema', `${field} 必须是安全的字符串数组`))
  return ok([...new Set(value as string[])])
}

export function parseSnapshotMetadata(input: unknown): ParseResult<SnapshotMetadata> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return err(coreError('invalid-schema', '快照必须是对象'))
  const source = input as Record<string, unknown>
  const version = source.version ?? source.n
  if (!Number.isSafeInteger(version) || (version as number) < 1) return err(coreError('invalid-schema', '快照 version 无效'))
  if (!finiteNonNegative(source.at) || !Number.isSafeInteger(source.at)) return err(coreError('invalid-schema', '快照 at 无效'))
  if (typeof source.label !== 'string' || source.label.length > MAX_LABEL) return err(coreError('invalid-schema', '快照 label 无效'))
  const files = parseFiles(source.files)
  if (!files.ok) return files
  const screens = parseStringList(source.screens, 'screens', MAX_SCREENS)
  if (!screens.ok) return screens
  const devices = source.devices === undefined ? ok<readonly string[]>([]) : parseStringList(source.devices, 'devices', 20)
  if (!devices.ok) return devices
  let goal: DesignGoal | undefined
  if (source.goal !== undefined) {
    const parsedGoal = parseDesignGoal(source.goal)
    if (!parsedGoal.ok) return parsedGoal
    goal = parsedGoal.value
  }
  if (source.by !== undefined && typeof source.by !== 'string') return err(coreError('invalid-schema', '快照 by 无效'))
  return ok({
    version: version as number,
    at: source.at as number,
    label: source.label,
    ...(source.by === undefined ? {} : { by: source.by as string }),
    files: files.value,
    screens: screens.value,
    ...(source.devices === undefined ? {} : { devices: devices.value }),
    ...(goal ? { goal } : {}),
  })
}

export function parseSnapshotIndex(input: unknown): ParseResult<readonly SnapshotMetadata[]> {
  if (!Array.isArray(input)) return err(coreError('invalid-schema', '快照索引必须是数组'))
  const snapshots: SnapshotMetadata[] = []
  let previous = 0
  for (const item of input) {
    const parsed = parseSnapshotMetadata(item)
    if (!parsed.ok) return parsed
    if (parsed.value.version <= previous) return err(coreError('invalid-schema', '快照 version 必须递增'))
    snapshots.push(parsed.value)
    previous = parsed.value.version
  }
  return ok(snapshots)
}

export function createSnapshotMetadata(input: SnapshotInput): ParseResult<SnapshotMetadata> {
  if (!finiteNonNegative(input.at) || !Number.isSafeInteger(input.at)) return err(coreError('invalid-input', '快照时间必须是非负整数'))
  const previous = input.previous ?? null
  const version = previous ? previous.version + 1 : 1
  const candidate = {
    version,
    at: input.at,
    label: typeof input.label === 'string' ? input.label.trim().slice(0, MAX_LABEL) : '',
    ...(input.by === undefined ? {} : { by: String(input.by).slice(0, 80) }),
    files: input.files,
    screens: input.screens ?? [],
    ...(input.devices === undefined ? {} : { devices: input.devices }),
    ...(input.goal === undefined ? {} : { goal: input.goal }),
  }
  return parseSnapshotMetadata(candidate)
}

export function diffSnapshotFiles(before: SnapshotMetadata | null | undefined, after: SnapshotMetadata): readonly string[] {
  const left = before?.files ?? {}
  const right = after.files
  const changed = new Set<string>()
  for (const key of Object.keys(right)) if (!left[key] || left[key] !== right[key]) changed.add(key)
  for (const key of Object.keys(left)) if (!right[key]) changed.add(key)
  return [...changed].sort()
}

export function snapshotMetadataChanged(before: SnapshotMetadata | null | undefined, after: SnapshotMetadata): boolean {
  if (!before) return true
  if (diffSnapshotFiles(before, after).length) return true
  return JSON.stringify({ screens: before.screens, devices: before.devices ?? [], goal: before.goal ?? null }) !== JSON.stringify({ screens: after.screens, devices: after.devices ?? [], goal: after.goal ?? null })
}
