import { createHmac, randomBytes, randomUUID } from 'node:crypto'

const MAX_PAGES = 32
const MAX_ENTRIES = 64
const UNSAFE = /[\\?#:%\u0000-\u001f\u007f-\u009f\u2028\u2029\ud800-\udfff]/u
const PRIVATE = /^data:\/\/design-studio\/(mock-data|frames|version-history|page-settings|page-notes)\/[a-f0-9]{64}\.json$/u
const LABELS = {
  export: '已保存导出文件',
  reference: '已保存参考图',
  'mock-data': '已保存模拟数据',
  frames: '已保存画框',
  'version-history': '已保存版本历史',
  'page-settings': '已保存页面设置',
  'page-notes': '已保存页面批注',
}

function relativePath(workspace, path) {
  if (typeof path !== 'string' || path.length > 4096 || UNSAFE.test(path)) return
  const relative = path.startsWith(`${workspace}/`) ? path.slice(workspace.length + 1) : path
  if (relative.split('/').some(part => !part || /^[.~]/u.test(part) || /^(?:id_rsa|id_ed25519|authorized_keys)(?:\.|$)/iu.test(part)
    || /^aicode-temp-|\.aicode-tmp-|\.tmp(?:\.|$)/iu.test(part))) return
  return relative
}

function saved(workspace, method, args) {
  if (!args || typeof args !== 'object') return
  if (method === 'fs.write') {
    const path = Object.getOwnPropertyDescriptor(args, 'path')?.value
    const kind = typeof path === 'string' && PRIVATE.exec(path)?.[1]
    if (kind) return { kind }
  }
  if (method === 'fs.rename') {
    const file = relativePath(workspace, Object.getOwnPropertyDescriptor(args, 'to')?.value)
    if (!file) return
    if (/^refs\/[^/]+\.(?:png|jpg|webp)$/u.test(file)) return { kind: 'reference', file }
    if (/\.(?:html?|zip|png|pdf|pptx)$/iu.test(file)) return { kind: 'export', file }
  }
}

function readArgs(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) {
    throw new Error('变更读取参数必须是普通对象。')
  }
  const args = Object.create(null)
  for (const name of Reflect.ownKeys(input)) {
    const field = Object.getOwnPropertyDescriptor(input, name)
    if (!['targetKey', 'from', 'limit'].includes(name) || !field?.enumerable || !Object.hasOwn(field, 'value')) throw new Error('变更读取字段无效。')
    args[name] = field.value
  }
  if (typeof args.targetKey !== 'string' || !args.targetKey.length || args.targetKey.length > 4096) throw new Error('设计标识无效。')
  if ('from' in args && (!Number.isInteger(args.from) || args.from < 1 || args.from > 2147483647)) throw new Error('起始序号无效。')
  if ('limit' in args && (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 10)) throw new Error('读取条数须为 1 至 10 的整数。')
  return args
}

export function createChanges({ workspace } = {}) {
  const root = typeof workspace === 'string' && workspace.replace(/\/+$/u, '')
  if (!root || !root.startsWith('/') || root.length > 4096 || UNSAFE.test(root) || root.slice(1).split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('工作区路径无效。')
  }
  const secret = randomBytes(32)
  const pages = new Map()
  let evictedThrough = 0

  function activate(targetKey, page) {
    let log = pages.get(targetKey)
    if (!log) {
      if (!page) throw new Error('设计标识无效或已过期。')
      log = { page, seq: evictedThrough, entries: [] }
    }
    pages.delete(targetKey)
    pages.set(targetKey, log)
    if (pages.size > MAX_PAGES) {
      const [oldest, previous] = pages.entries().next().value
      evictedThrough = Math.max(evictedThrough, previous.seq)
      pages.delete(oldest)
    }
    return log
  }

  function key(path) {
    const page = relativePath(root, path)
    if (!page || !path.startsWith(`${root}/`) || !/\.html?$/iu.test(page)) throw new Error('需要工作区内的页面绝对路径。')
    const targetKey = createHmac('sha256', secret).update(path).digest('hex')
    activate(targetKey, page)
    return targetKey
  }

  function record(path, method, args) {
    const summary = saved(root, method, args)
    if (!summary) return
    const log = pages.get(key(path))
    log.entries.push({ ...summary, seq: ++log.seq, at: Date.now(), seen: false })
    if (log.entries.length > MAX_ENTRIES) log.entries.shift()
  }

  function read(args) {
    const { targetKey, from, limit = 10 } = readArgs(args)
    const log = activate(targetKey)
    const matches = log.entries.filter(entry => from === undefined ? !entry.seen : entry.seq >= from)
    if (!matches.length) return { entries: [], more: false }
    const receipt = randomUUID()
    const entries = matches.slice(0, limit).map(entry => {
      const { seq, kind, file, at } = entry
      entry.seen = true
      return {
        seq, kind, label: LABELS[kind], pageKeys: [log.page], files: file ? [file] : [], expectedHashes: {},
        settings: kind === 'page-settings', settingsFiles: [], scope: file ? 'workspace' : 'private', root: '.', at,
      }
    })
    return { receipt, targetKey, entries, more: matches.length > entries.length }
  }

  return { key, record, read }
}
