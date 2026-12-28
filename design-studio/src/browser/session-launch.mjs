import { randomUUID } from 'node:crypto'
import { createOperations } from './operations.mjs'
import { createSessionGeneration } from './session-generation.mjs'
import { findSessionProjects } from './session-projects.mjs'

const MAX_HISTORY = 240
const ACTIVE = new Set(['queued', 'working', 'approval'])
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/u

function check(valid) {
  if (!valid) throw new Error('无法核对当前会话或项目，请重新查找。')
}

function mainSession(row) {
  return typeof row?.id === 'string' && row.id.trim() === row.id && row.id.length > 0 && row.id.length <= 256
    && !UNSAFE.test(row.id) && !row.isSubagent && !row.parentSessionId
}

function hasContent(srcdoc) {
  const html = srcdoc.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|title|template|head)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/giu, '')
  const body = /<body\b[^>]*>([\s\S]*?)(?:<\/body\s*>|$)/iu.exec(html)?.[1] ?? html
  return /<(?:img|svg|input|select|textarea|button|meter|progress|hr)\b/iu.test(body)
    || !!body.replace(/<[^>]*>|&(?:nbsp|#0*160|#x0*a0);|[\s\u200b-\u200f\u2060]/giu, '')
}

export function createSessionProjects({ context, resolvePath, invoke, hostCall, assertCurrent }) {
  const { workspace, contextKey } = context
  const sessions = new Map()
  let refreshRevision = 0
  let closed = false

  function current() {
    check(!closed && assertCurrent() !== false)
  }

  async function call(method, args) {
    current()
    const result = await hostCall(method, args)
    current()
    check(result && result.ok !== false && result.success !== false && !result.denied && !result.error
      && !result.truncated && (result.contextKey === undefined || result.contextKey === contextKey))
    return result
  }

  const operation = createOperations({ context, resolvePath, hostCall: call, assertCurrent: current })
  const generation = createSessionGeneration({ hostCall: call })
  const absolute = path => path === '.' ? workspace : `${workspace}/${path}`
  const stat = path => operation('fs.stat', { path: absolute(path) })
  const list = path => operation('fs.list', { path: absolute(path) })

  async function inspect(entry) {
    const path = absolute(entry)
    check(resolvePath(path) === path && /\.html?$/iu.test(entry))
    const page = await invoke('ui.studio.preview', { path, verifyPath: true }, call)
    current()
    check(page?.ok === true && page.status === 'ready' && page.sanitized === true && page.kind === 'aicode-preview'
      && page.source?.url === path && page.entry === entry && typeof page.srcdoc === 'string')
    return hasContent(page.srcdoc) ? { ok: true } : { ok: false, reason: '入口缺少可直接预览的静态正文。' }
  }

  async function refresh() {
    const revision = ++refreshRevision
    const { sessions: rows } = await call('host.chat.listSessions', { includeSubagents: false, limit: 200 })
    current()
    check(revision === refreshRevision && Array.isArray(rows) && rows.length <= 200)
    const listed = new Map()
    for (const row of rows) {
      if (!mainSession(row) || listed.has(row.id)) continue
      const title = typeof row.title === 'string' && !UNSAFE.test(row.title) ? row.title.slice(0, 1024) : ''
      listed.set(row.id, { id: row.id, title })
    }
    for (const id of sessions.keys()) if (!listed.has(id)) sessions.delete(id)
    for (const sessionId of listed.keys()) {
      if (!sessions.has(sessionId)) sessions.set(sessionId, {
        context: { workspace, contextKey, sessionId }, candidates: new Map(), known: new Set(),
      })
    }
    return { ok: true, sessions: [...listed.values()] }
  }

  async function history(sessionId) {
    const messages = []
    let before
    for (let page = 0; page < 2; page++) {
      const limit = Math.min(200, MAX_HISTORY - messages.length)
      const result = await call('host.chat.listMessages', { sessionId, limit, ...(before === undefined ? {} : { before }) })
      check(result.sessionId === sessionId && Array.isArray(result.messages) && result.messages.length <= limit
        && typeof result.hasMore === 'boolean' && result.messages.every(row => row && (row.sessionId === undefined || row.sessionId === sessionId)))
      messages.unshift(...result.messages)
      if (!result.hasMore) return { messages, truncated: false }
      if (!result.messages.length || messages.length >= MAX_HISTORY) break
      const oldest = Math.min(...result.messages.map(row => row.timestamp))
      if (!Number.isSafeInteger(oldest) || oldest <= 0 || oldest >= before) break
      before = oldest
    }
    return { messages, truncated: true }
  }

  async function candidateFor({ project, entry, kind, reason, recommended }) {
    const item = { id: randomUUID(), project, entry, kind, reason }
    if (recommended) item.recommended = true
    if (kind !== 'missing' && kind !== 'upgrade') return item
    const dir = project === '.' ? '' : `${project}/`
    const base = kind === 'missing' ? 'design-preview' : 'design-upgrade'
    try {
      for (let i = 1; i <= 10; i++) {
        const output = `${dir}${base}${i === 1 ? '' : `-${i}`}.html`
        if (output.toLowerCase() !== entry.toLowerCase() && !(await stat(output)).exists) return { ...item, output }
      }
    } catch { current() }
    return { ...item, kind: 'blocked', reason: '无法确认新的保存位置，请在原会话中核对。' }
  }

  function selected({ sessionId, candidateId }, kinds) {
    const session = sessions.get(sessionId)
    const candidate = session?.candidates.get(candidateId)
    check(candidate && kinds.includes(candidate.kind))
    return candidate
  }

  function progress(session, { state, message, entry }, target) {
    current()
    const active = ACTIVE.has(state)
    if (active && !session.active && target) {
      session.generated = target
      session.readyId = undefined
    }
    session.active = active
    if (state !== 'ready') return { state, message }
    const previous = session.generated
    check(previous?.output === entry)
    if (!session.readyId || !session.candidates.has(session.readyId)) {
      const candidate = { id: randomUUID(), kind: 'ready', project: previous.project, entry, reason: message }
      session.candidates.set(candidate.id, candidate)
      session.readyId = candidate.id
      session.known.add(entry)
    }
    return { state, message, candidateId: session.readyId }
  }

  async function ui(action, options, stillBound = () => true) {
    current()
    if (action === 'sessions') return refresh()
    const { sessionId } = options
    const session = sessions.get(sessionId)
    check(session)
    if (action === 'generate' || action === 'assist') {
      const assist = ['find', 'prepare'].find(key => session.assistance?.[key] && session.assistance[key] === options.candidateId)
      if (assist) {
        check(action !== 'assist' || options.binding === session.assistBinding)
        const batch = session.candidates
        session.assistance = null
        const status = await generation.start({ context: session.context, assist, stat, assertCurrent() {
          current()
          check(stillBound() && sessions.get(sessionId) === session && session.candidates === batch)
        } })
        return { ok: true, sessionId, progress: progress(session, status) }
      }
      check(action === 'generate')
      const candidate = selected(options, ['missing', 'upgrade'])
      const status = await generation.start({ context: session.context, candidate, stat, assertCurrent: current })
      return { ok: true, progress: progress(session, status, candidate) }
    }
    check(action === 'discover' || action === 'progress')
    const batch = action === 'discover' ? new Map() : null
    if (batch) {
      session.candidates = batch
      session.assistance = null
    }
    const checkBatch = () => check(sessions.get(sessionId)?.candidates === batch)
    const polled = await generation.poll({ context: session.context, assertCurrent: current, inspect })
    if (batch) checkBatch()
    const status = progress(session, polled)
    if (action === 'progress' || session.active) return { ok: true, progress: status }
    const log = await history(sessionId)
    checkBatch()
    const found = await findSessionProjects({ workspace, ...log, known: [...session.known], stat, list, inspect })
    const candidates = []
    for (const result of found) {
      checkBatch()
      candidates.push(await candidateFor(result))
    }
    current()
    checkBatch()
    session.candidates = new Map(candidates.map(item => [item.id, item]))
    session.assistBinding = options.binding
    session.assistance = { find: randomUUID(), prepare: randomUUID() }
    return { ok: true, candidates, assistance: { ...session.assistance }, ...(status.state === 'failed' ? { progress: status } : {}) }
  }

  async function open(options) {
    current()
    const selection = () => selected(options, ['ready'])
    const candidate = selection()
    const { entry } = candidate
    const info = await stat(entry)
    check(info.exists && !info.isDir && selection() === candidate)
    check((await inspect(entry)).ok && selection() === candidate)
    current()
    return absolute(entry)
  }

  function clear() {
    closed = true
    sessions.clear()
    generation.clear()
    return operation.close({ contextChanged: true })
  }

  function readyPath(options) {
    current()
    return absolute(selected(options, ['ready']).entry)
  }

  return { context, ui, open, readyPath, clear }
}
