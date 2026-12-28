import { randomUUID } from 'node:crypto'
import { startHttp } from './http.mjs'
import { createBrowserTabs } from './tabs.mjs'
import { createOperations } from './operations.mjs'
import { buildLivePage } from './live.mjs'
import { createImages, validateSnapshot } from './images.mjs'
import { createChanges } from './changes.mjs'
import { createDiagnostics } from './diagnostics.mjs'
import { createDockPreview } from './dock-preview.mjs'
import { createSessionProjects } from './session-launch.mjs'

const PROJECT_ACTIONS = new Set(['sessions', 'discover', 'generate', 'progress'])
const NEEDS_CONFIRMATION = new Set(['save_frame', 'handoff_design'])
const IMAGE_TOOLS = new Set(['look_design', 'check_design', 'compare_design'])
const TOOL_TIMEOUT_MS = 55_000
const BRIDGE_TIMEOUT_MS = 45_000
const PREVIEW_TIMEOUT = '等待预览超时，请切回浏览器后重试。'
const INACTIVE = '请在 AiCode 的「设计工作台」点击「打开工作台」，等浏览器显示已连接后重试。'
const CANCELLED = '工作台已断开或重新配对，本次操作未确认完成。'

function check(valid) {
  if (!valid) throw new Error('工作台请求无效。')
}

function plain(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
}

function label(value, max) {
  return typeof value === 'string' && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f-\u009f]/u.test(value)
}

function failure(tool, service, message, status = 'unavailable') {
  return { ok: false, tool, service, status, error: { code: `studio-${status}`, message } }
}

function createSession({ context, resolvePath, invoke, hostCall, retireDock, writeLog }) {
  const log = createDiagnostics(writeLog)
  const images = createImages()
  const dockPreview = createDockPreview({ context, invoke, hostCall })
  const changes = createChanges(context)
  let closed = false, generation = 0, lastSeen = 0, toolsReady = false
  let tabs, server, operation, sideProjects, pending, current = null, last = null
  let manualTicket = false, manualSession = false
  let sequence = 0, binding = 0, verifiedCandidate
  const retiring = new Set()
  let dockId, dockBusy = false, dockSuppressed = false, snapshot, revision = 0, snapshotRequest

  function connected() {
    return !closed && generation > 0 && (Date.now() - lastSeen < 20_000 || !!pending?.delivered)
  }

  function waitingForPreview() {
    return pending?.tool === 'preview_page' && !pending.delivered && !pending.verifying && !pending.awaitPair
  }

  function shouldPreserveConnection() {
    return connected() || waitingForPreview() || (!closed && generation > 0 && toolsReady)
  }

  function state() {
    return { running: !closed, connected: connected(), dock: !!dockId }
  }

  function pagePath(path) {
    check(label(path, 4096) && !/[\\?#:%]/u.test(path) && /\.html?$/iu.test(path) && resolvePath(path) === path)
    return path
  }

  function advance(seq) {
    check(Number.isSafeInteger(seq) && seq > sequence)
    sequence = seq
  }

  function readPage(page) {
    check(plain(page))
    const path = pagePath(page.path)
    const paths = Array.isArray(page.paths) ? page.paths.slice(0, 12).map(pagePath) : [path]
    const next = { path, paths, title: label(page.title, 240) ? page.title : path.split('/').pop() }
    if (label(page.screenId, 256)) next.screenId = page.screenId
    if ([page.width, page.height].every(side => Number.isSafeInteger(side) && side >= 64 && side <= 4096)) {
      next.width = page.width
      next.height = page.height
    }
    return next
  }

  function requestSnapshot(fingerprint) {
    snapshotRequest = current && dockId ? { fingerprint, attempts: 0, retryAt: 0 } : undefined
  }

  function setPage(page) {
    verifiedCandidate = undefined
    current = page
    if (page) last = page
    dockPreview.mount(current)
    snapshot = undefined
    requestSnapshot()
  }

  function finish(job, response) {
    if (!job || pending !== job) return
    clearTimeout(job.timer)
    pending = undefined
    job.resolve(response)
  }

  function cancel(message) {
    if (pending) finish(pending, failure(pending.tool, pending.service, message, 'failed'))
  }

  function retireOperation(contextChanged = false) {
    sideProjects?.clear()
    sideProjects = undefined
    if (operation) {
      const old = operation
      operation = undefined
      retiring.add(old)
      void old.close({ contextChanged }).finally(() => retiring.delete(old))
    }
    if (contextChanged) for (const old of retiring) old.close({ contextChanged: true })
  }

  function pair(id) {
    check(!closed)
    if (pending?.awaitPair && !manualTicket) pending.awaitPair = false
    else cancel(CANCELLED)
    retireOperation()
    manualSession = manualTicket
    generation = id
    log.reset()
    log.record('browser.paired')
    sequence = binding = 0
    verifiedCandidate = undefined
    lastSeen = Date.now()
    toolsReady = false
    current = null
    dockPreview.reset()
    snapshot = undefined
    snapshotRequest = undefined
    operation = createOperations({ hostCall, context, resolvePath, assertCurrent: () => !closed && generation === id })
    return { context, dock: !!dockId, current: last, binding }
  }

  async function setDock(show, id) {
    check(!closed && !dockBusy)
    dockSuppressed = !show
    if (show === !!dockId) return state()
    dockBusy = true
    try {
      if (show) {
        const result = await hostCall('host.overlay.create', { surface: 'dock', visibilityPolicy: 'foreground' })
        check(label(result?.overlayId, 256) && result.ok !== false)
        if (closed || id !== generation) {
          await retireDock(result.overlayId)
          throw new Error(CANCELLED)
        }
        dockId = result.overlayId
        log.record('dock.opened')
        dockPreview.mount(current)
        requestSnapshot()
      } else {
        const overlayId = dockId
        const result = await hostCall('host.overlay.close', { overlayId })
        check(result !== false && result?.ok !== false && result?.closed !== false)
        onClosed(overlayId)
      }
      return state()
    } finally {
      dockBusy = false
    }
  }

  function onClosed(overlayId) {
    if (!dockId || overlayId !== dockId) return false
    dockId = undefined
    log.record('dock.closed')
    dockSuppressed = true
    dockPreview.reset()
    snapshotRequest = undefined
    snapshot = undefined
    return true
  }

  async function overlay({ overlayId, payload }) {
    check(!closed && !!dockId && overlayId === dockId && payload?.type === 'studio.browser'
      && typeof payload.requestId === 'string' && /^[a-zA-Z0-9-]{1,64}$/u.test(payload.requestId))
    const { requestId, args } = payload
    check(plain(args) && ['open', 'snapshot', 'decide', 'close', 'select', 'draft', 'selection'].includes(args.action))
    if (args.action === 'selection') {
      const answer = dockPreview.announce(args)
      if (args.selection) log.record('dock.selection')
      return answer
    }
    if (args.action === 'close') {
      await setDock(false, generation)
      return { ok: true }
    }
    const result = { ok: true }
    const refresh = args.action === 'snapshot' || args.action === 'select'
    const preview = refresh && (args.interactive === true || args.action === 'select')
    if (preview && snapshot && args.imageReport?.revision === revision && typeof args.imageReport.shown === 'boolean') {
      log.record(args.imageReport.shown ? 'dock.shown' : 'dock.decode', snapshot.fingerprint)
    }
    try {
      if (args.action === 'draft') {
        Object.assign(result, state(), await dockPreview.draft(args, operation))
      } else {
        if (args.action === 'select') dockPreview.select(args, current)
        const { message, ...info } = await ui(refresh ? { action: 'status' } : args, undefined, true)
        Object.assign(result, info)
        if (message) result.browserMessage = message
      }
    } catch {
      Object.assign(result, state(), { ok: false, message: refresh ? '页面已变更，请刷新后重新选择。' : '操作未完成，请刷新后核对本次授权。' })
    }
    if (refresh && result.ok) {
      check(!closed && overlayId === dockId)
      if (preview) {
        result.preview = await dockPreview.render(args)
        const { fallback, waiting, fingerprint } = result.preview
        if (!waiting) log.transition('dock', !fingerprint ? 'dock.unavailable' : fallback ? 'dock.fallback' : 'dock.live', fingerprint)
        if (!result.preview.fallback && !result.preview.waiting && !result.connected && !result.opening && !result.approval) {
          result.browserMessage = waitingForPreview() ? '工作台任务请切回浏览器继续，浮窗独立更新。' : undefined
        }
      }
      if (!preview || result.preview.fallback) {
        const same = current && (!preview || dockPreview.matches(current.path))
        const fingerprint = result.preview?.fingerprint
        const usable = same && snapshot && (!preview || !snapshot.fingerprint || snapshot.fingerprint === fingerprint)
        // revision 只描述浮窗已收到的图片，不能作为磁盘版本仍相同的依据。
        if (same && fingerprint && !usable) {
          if (snapshotRequest?.fingerprint !== fingerprint || args.retry === true) {
            requestSnapshot(fingerprint)
            log.record('snapshot.requested', fingerprint)
          }
          result.preview.syncing = true
        } else if (same && (args.retry === true || (!preview && args.revision === undefined))) {
          requestSnapshot()
        }
        if (usable) {
          result.revision = revision
          if (args.revision === revision && (!preview || args.token === result.preview.token)) result.unchanged = true
          else {
            Object.assign(result, { image: snapshot.image, title: current.title })
            if (preview && snapshot.map) result.preview.targets = snapshot.map.targets
          }
        } else result.message = current ? '正在等待浏览器同步画面。' : '尚未打开网页。新设计生成后，请在工作台点「打开网页」。'
      }
    }
    check(!closed && overlayId === dockId)
    try {
      await hostCall('host.overlay.postMessage', { overlayId, payload: { type: 'studio.browser', requestId, result } })
    } catch (error) {
      log.record('dock.failed')
      throw error
    }
    if (!result.ok) log.record('dock.failed')
    else if (result.image) log.record('dock.image', result.preview?.fingerprint)
    else if (args.action === 'draft' && result.accepted) log.record('dock.draft')
    return { ok: true }
  }

  function poll(args) {
    toolsReady = args.tools === true
    if (typeof args.visible === 'boolean') log.transition('visibility', args.visible ? 'browser.visible' : 'browser.hidden')
    const result = { dock: !!dockId, current: last, binding }
    const select = args.visible === true && dockPreview.nextCommand()
    if (select) result.commands = [select]
    else if (snapshotRequest && dockId && current && args.visible === true) {
      const { fingerprint, attempts, retryAt } = snapshotRequest
      if (attempts < 3 || (fingerprint && Date.now() >= retryAt)) {
        result.commands = [fingerprint ? { command: 'snapshot', path: current.path, fingerprint } : { command: 'snapshot' }]
        if (attempts >= 3) log.record('snapshot.retry', fingerprint)
        snapshotRequest.attempts++
        snapshotRequest.retryAt = Date.now() + 10000
      }
    }
    if (toolsReady && pending && !pending.delivered && !pending.verifying && !pending.awaitPair) {
      const { id, tool, args: input, deadline } = pending
      const preview = tool === 'preview_page'
      const remaining = deadline - Date.now()
      if (preview && remaining <= 0) {
        cancel(PREVIEW_TIMEOUT)
      } else if (preview && (pending.waitForVisible ? args.visible !== true : args.visible === false)) {
        pending.deferred = true
      } else if (NEEDS_CONFIRMATION.has(tool) && args.visible !== true) {
        cancel('请切回 AiCode 浏览器工作台，再发起需要手动确认的操作。')
      } else {
        pending.delivered = true
        result.job = { id, tool, args: input }
        if (preview && (args.visible === true || pending.deferred || remaining < BRIDGE_TIMEOUT_MS)) result.job.deadline = deadline
      }
    }
    return result
  }

  function tool(tool, service, args) {
    const waitForVisible = !connected()
    if (waitForVisible && (tool !== 'preview_page' || closed || !generation || !toolsReady || pending)) return failure(tool, service, INACTIVE)
    if (tool === 'read_design_changes') {
      try {
        return { ok: true, tool, service, status: 'ok', result: changes.read(args) }
      } catch {
        return failure(tool, service, '请使用本次预览返回的设计标识并核对读取范围。', 'invalid-input')
      }
    }
    if (!toolsReady) return failure(tool, service, '浏览器尚未就绪，请打开工作台并等待加载完成。')
    if (pending) return failure(tool, service, '工作台正在处理其他设计任务，请稍后重试。')
    if (!plain(args) || JSON.stringify(args).length > 65536) return failure(tool, service, '请检查工具参数和长度。', 'invalid-input')
    return new Promise(resolve => enqueue(tool, service, args, resolve, waitForVisible))
  }

  function enqueue(tool, service, args, resolve, waitForVisible) {
    const job = { id: randomUUID(), tool, service, args, resolve, waitForVisible, delivered: false, deadline: Date.now() + TOOL_TIMEOUT_MS }
    job.timer = setTimeout(() => {
      if (pending === job) cancel(tool === 'preview_page' && !job.delivered
        ? PREVIEW_TIMEOUT
        : '工作台响应超时，请切回浏览器核对操作结果。')
    }, TOOL_TIMEOUT_MS)
    pending = job
    return job
  }

  function openProject(target) {
    if (pending) return false
    const manual = manualSession && shouldPreserveConnection()
    const job = enqueue('preview_page', 'studio.preview', { target: pagePath(target) }, () => {}, true)
    if (manual) return true
    job.verifying = true
    const started = tabs.open(success => {
      if (pending !== job) return
      if (!success) cancel(CANCELLED)
      else job.verifying = false
    })
    if (!started) cancel(CANCELLED)
    return started
  }

  async function answer({ id, result, error }) {
    const job = pending
    check(job && job.id === id && job.delivered && !job.answering)
    job.answering = true
    const { tool, service } = job
    try {
      check(!error && plain(result) && typeof result.text === 'string' && result.text.trim() && result.text.length <= 24_000)
      const output = { text: result.text }
      if (tool === 'preview_page') {
        const path = pagePath(result.path)
        const target = resolvePath(job.args.target)
        check(path === target || path === `${target}/index.html` || path === `${target}/index.htm`)
        output.targetKey = changes.key(path)
      }
      if (result.pngs !== undefined) {
        check(IMAGE_TOOLS.has(tool))
        output.images = await images.save(result.pngs)
      }
      check(pending === job)
      finish(job, { ok: true, tool, service, status: 'ok', result: output })
    } catch {
      const message = tool === 'preview_page' && error === '设计任务已超时或取消。'
        ? '预览已超时或取消，请切回浏览器工作台后重试。'
        : error ? '工作台未确认完成，请检查页面、工具参数和手机上的确认提示。' : '工作台结果无效或图片超出本次容量，请核对后重试。'
      finish(job, failure(tool, service, message, 'failed'))
    }
    return { ok: true }
  }

  async function call(method, args, id) {
    const originalBinding = binding
    try {
      const value = await execute(method, args, id)
      if (!closed && id === generation && originalBinding === binding) {
        if (method === 'invoke' && args.handler === 'ui.studio.preview') log.record(value?.ok ? 'preview.ready' : 'preview.failed', value?.fingerprint)
        if (method === 'design.save') log.record(value?.ok ? 'save.success' : value?.conflict ? 'save.conflict' : 'save.failed')
        if (method === 'chat.sendMessage') log.transition('chat', value?.accepted ? 'chat.sent' : 'chat.failed')
        if (method === 'chat.getRunState') {
          const run = value?.run
          if (value?.pendingApproval || /^(waiting|approval|question|awaiting)/i.test(run?.status)) log.transition('chat', 'chat.waiting')
          else if (run?.error || /^(failed|cancelled|error)$/i.test(run?.status)) log.transition('chat', 'chat.failed')
          else if (run?.running || run?.queued) log.transition('chat', 'chat.working')
          else if (run?.finishedAt || /^(success|completed|done)$/i.test(run?.status)) log.transition('chat', 'chat.finished')
        }
      }
      return value
    } catch (error) {
      if (!closed && id === generation && originalBinding === binding) {
        if (method === 'invoke' && args.handler === 'ui.studio.preview') log.record('preview.failed')
        if (method === 'design.save') log.record(error?.code === 'FS_PATH_UNVERIFIED' ? 'save.path' : 'save.failed')
        if (method === 'design.bind') log.record('session.failed')
        if (method === 'snapshot') log.record('snapshot.failed')
        if (method === 'chat.getRunState') log.transition('chat', 'chat.interrupted')
        if (method === 'chat.sendMessage') log.transition('chat', 'chat.failed')
      }
      throw error
    }
  }

  async function execute(method, args, id) {
    const active = () => !closed && id === generation
    check(active())
    lastSeen = Date.now()
    switch (method) {
      case 'diagnostics.list': case 'diagnostics.clear': case 'diagnostics.event':
        check(args.binding === binding)
        if (method === 'diagnostics.list') return log.list()
        if (method === 'diagnostics.clear') log.clear()
        else {
          check(['snapshot.refresh', 'snapshot.busy', 'snapshot.blocked', 'snapshot.failed',
            'chat.deferred', 'chat.refreshFailed', 'chat.updated'].includes(args.event))
          log.record(args.event, args.event.startsWith('snapshot.') ? snapshotRequest?.fingerprint : undefined)
        }
        return { ok: true }
      case 'context': return context
      case 'poll': return poll(args)
      case 'toolResult': return answer(args)
      case 'current':
        check(args.binding === binding)
        advance(args.seq)
        setPage(args.current === null ? null : readPage(args.current))
        return { ok: true }
      case 'design.selection':
        check(args.binding === binding)
        return dockPreview.sync(args)
      case 'design.save': return operation.saveDesign(args, () => active() && args.binding === binding && !!current && args.path === current.path)
      case 'design.sessions': {
        sideProjects ??= createSessionProjects({ context, resolvePath, invoke, hostCall, assertCurrent: active })
        return sideProjects.ui('sessions', {})
      }
      case 'design.candidates': {
        check(sideProjects && label(args.sessionId, 256))
        return sideProjects.ui('discover', { sessionId: args.sessionId, binding })
      }
      case 'design.assist': {
        check(sideProjects && args.binding === binding && label(args.sessionId, 256) && label(args.candidateId, 256))
        return sideProjects.ui('assist', args, () => active() && args.binding === binding)
      }
      case 'design.open': {
        check(sideProjects && label(args.sessionId, 256) && label(args.candidateId, 256))
        advance(args.seq)
        verifiedCandidate = undefined
        const path = pagePath(await sideProjects.open(args))
        check(active() && sequence === args.seq && sideProjects.readyPath(args) === path)
        verifiedCandidate = args.candidateId
        return { path, siblings: [], sessionId: args.sessionId }
      }
      case 'design.bind': {
        advance(args.seq)
        const page = readPage(args.current)
        check(page.path === args.path && page.screenId && page.paths.includes(page.path))
        if (args.candidateId !== undefined) {
          check(verifiedCandidate === args.candidateId && sideProjects.readyPath(args) === page.path
            && page.paths.length === 1)
          operation.allowChatSession(args.sessionId)
        } else check(operation.hasSession(args.sessionId))
        binding = args.seq
        dockPreview.bind(page.path, current ?? last)
        context.sessionId = args.sessionId
        log.reset()
        log.record('session.bound')
        setPage(page)
        return { ok: true, binding }
      }
      case 'design.binding':
        advance(args.seq)
        return { binding, sessionId: context.sessionId, current }
      case 'snapshot': {
        check(args.binding === binding && current && args.path === current.path)
        const map = dockPreview.snapshotMap(args.map)
        const expected = snapshotRequest?.fingerprint
        if (expected && (map || snapshot) && map?.fingerprint !== expected) {
          log.record('snapshot.stale', map?.fingerprint)
          return { ok: false }
        }
        snapshot = { image: validateSnapshot(args.image), map, fingerprint: map?.fingerprint ?? expected }
        log.record(map?.targets.length ? 'snapshot.accepted' : 'snapshot.region', snapshot.fingerprint)
        snapshotRequest = undefined
        revision++
        return { ok: true, revision }
      }
      case 'dock': case 'undock': return setDock(method === 'dock', id)
      case 'live': {
        const path = pagePath(args.path)
        check(current?.path === path)
        return { path, ...await buildLivePage({ path, operation, resolvePath }) }
      }
      case 'invoke': {
        check(['ui.studio.preview', 'ui.studio.readMock', 'tools.find_components'].includes(args.handler))
        return invoke(args.handler, args.args, async (name, params) => {
          check(active())
          const result = await hostCall(name, params)
          check(active())
          return result
        })
      }
      default: {
        const page = current?.path
        const result = await operation(method, args)
        if (page && active()) changes.record(page, method, args)
        return result
      }
    }
  }

  async function start() {
    server = await startHttp({ pair, call })
    if (closed) return server.close()
    tabs = createBrowserTabs({ hostCall, origin: server.origin, connected: shouldPreserveConnection, issueLink() {
      manualTicket = false
      if (pending?.verifying) pending.awaitPair = true
      return server.issueLink()
    } })
  }

  async function ui({ action, requestId, choice }, projectTarget, fromDock = false) {
    check(!closed)
    if (action === 'open') {
      if (projectTarget) {
        if (!openProject(projectTarget)) return { ok: false, ...state(), browserBusy: true, message: '正在处理其他工作台请求，请稍后重试。' }
      } else if (!manualSession || !shouldPreserveConnection()) tabs.open()
    }
    else if (action === 'dock' || action === 'undock') {
      await setDock(action === 'dock', generation)
    }
    else if (action === 'decide') {
      check(choice === 'once' || choice === 'reject')
      await tabs.decide(requestId, choice === 'once')
    } else check(action === 'status' || action === 'link')
    const info = await tabs.status()
    check(!closed)
    if (action === 'link') {
      check(!info.opening && !info.approval)
      if (pending?.awaitPair) cancel(CANCELLED)
      manualTicket = true
      info.url = server.issueLink()
    } else if (!info.opening && !info.approval && !info.message && shouldPreserveConnection()) {
      if (fromDock && !connected()) {
        const reason = waitingForPreview() ? '预览正在等待' : snapshot ? '正在显示上次画面' : '画面同步暂停，任务进度请看聊天'
        const resume = manualSession ? '请切回手动打开的工作台标签' : '点「回工作台」切回原标签'
        info.message = `${reason}。${resume}可恢复同步。`
      } else if (!connected()) {
        const reason = waitingForPreview() ? '预览正在等待' : '工作台连接已暂停'
        const tab = manualSession ? '原先手动打开的工作台标签' : '原工作台标签'
        info.message = `${reason}，请在 AiCode 浏览器中切回${tab}。若标签已关闭或刷新后失效，请点「复制临时链接」重新配对。`
      } else if (manualSession) {
        info.message = '已用临时链接连接，请在 AiCode 浏览器中切回手动打开的工作台标签。'
      }
    }
    return { ok: true, ...state(), ...info }
  }

  async function close(contextChanged) {
    closed = true
    server?.close()
    cancel(CANCELLED)
    retireOperation(contextChanged)
    const id = dockId
    onClosed(id)
    await Promise.all([images.close(), tabs?.dispose(), id && retireDock(id), ...Array.from(retiring, old => old.close())])
  }

  function allowChatSession(id, target) {
    if (!label(id, 256)) return
    dockPreview.bind(target, current ?? last)
    context.sessionId = id
    operation?.allowChatSession?.(id)
  }

  async function autoDock() {
    if (closed || dockId || dockSuppressed || !generation) return
    try { await setDock(true, generation) } catch (_) {}
  }

  return { start, context, ui, tool, overlay, onClosed, state, close, retireOperation, allowChatSession, autoDock }
}

function sameContext(a, b) {
  return !!a && !!b && a.workspace === b.workspace && a.contextKey === b.contextKey && (a.sessionId ?? '') === (b.sessionId ?? '')
}

// 同一工作区内切换聊天会话（双方 sessionId 均非空）不停止、不冲突；空与缺失 sessionId 仍按原规则处理。
function sameOwner(a, b) {
  return sameContext(a, b) || (!!a && !!b && a.workspace === b.workspace && a.contextKey === b.contextKey && !!a.sessionId && !!b.sessionId)
}

function validContext(context) {
  return label(context?.workspace, 4096) && label(context.contextKey, 1024)
    && ((context.sessionId ?? '') === '' || label(context.sessionId, 256))
}

function staleServiceRequest() {
  return { ok: false, message: '服务状态已变化，请刷新状态后重试。' }
}

export function createService({ bind, hostCall, writeLog }) {
  let session, binding, projects
  let epoch = 0, revision = 0, queue = Promise.resolve()
  const retiring = new Map()
  const docks = new Map()

  function retireDock(overlayId) {
    if (docks.get(overlayId)) return docks.get(overlayId)
    const closing = Promise.resolve().then(async () => {
      for (let attempt = 0; attempt < 2 && docks.has(overlayId); attempt++) {
        try {
          const result = await hostCall('host.overlay.close', { overlayId })
          if (result !== false && result?.ok !== false && result?.closed !== false) {
            docks.delete(overlayId)
            return
          }
        } catch {}
      }
      if (docks.has(overlayId)) docks.set(overlayId, null)
    })
    docks.set(overlayId, closing)
    return closing
  }

  function stopped(ok = true, serviceRevision = revision) {
    const dock = docks.size > 0
    return { ok: ok && !dock, running: false, connected: false, dock, serviceRevision,
      ...(dock ? { message: '服务已停止，悬浮窗尚未关闭，请重试关闭。' } : {}) }
  }

  async function stop(contextChanged) {
    epoch++
    const stoppedRevision = ++revision
    binding = undefined
    projects?.clear()
    projects = undefined
    const old = session
    session = undefined
    queue = Promise.resolve()
    const retries = Array.from(docks.keys(), retireDock)
    if (contextChanged) for (const item of retiring.keys()) item.retireOperation(true)
    if (old) retiring.set(old, old.close(contextChanged).finally(() => retiring.delete(old)))
    if (!retiring.size && !retries.length) return stopped()
    // 宿主的停用钩子最多等 10 秒，未响应的宿主调用不能挡住连接作废。
    let timer
    try {
      const cleaned = await Promise.race([
        Promise.all([...retries, ...retiring.values()]).then(() => true),
        new Promise(resolve => { timer = setTimeout(() => resolve(false), 4000) }),
      ])
      return cleaned ? stopped(true, stoppedRevision) : { ...stopped(false, stoppedRevision), message: '服务已停止，部分清理仍在等待宿主响应。' }
    } finally {
      clearTimeout(timer)
    }
  }

  async function dispatch({ action, context, ...options }, ticket) {
    check(ticket === epoch)
    if (PROJECT_ACTIONS.has(action)) {
      if (!projects && action === 'sessions') {
        projects = createSessionProjects({ ...bind(context), hostCall, assertCurrent: () => ticket === epoch })
      }
      check(sameOwner(context, projects?.context))
      return projects.ui(action, options)
    }
    let projectTarget
    if (action === 'open' && (Object.hasOwn(options, 'sessionId') || Object.hasOwn(options, 'candidateId'))) {
      check(sameOwner(context, projects?.context))
      projectTarget = await projects.open(options)
      check(ticket === epoch && projectTarget)
    }
    if (action === 'undock' && docks.size) {
      await Promise.all(Array.from(docks.keys(), retireDock))
      check(ticket === epoch)
      if (docks.size || !session) return stopped()
    }
    if (action === 'open' || action === 'status' || action === 'link') {
      check(validContext(context))
      if (!session && action !== 'status') {
        check(!docks.size)
        const next = createSession({ ...bind(context), hostCall, retireDock, writeLog })
        session = next
        try {
          await next.start()
          check(ticket === epoch)
        } catch (error) {
          if (session === next) await stop(false)
          throw error
        }
      }
      if (session) session.context.theme = context.theme === 'light' ? 'light' : 'dark'
    }
    if (session) {
      const result = await session.ui({ action, ...options }, projectTarget)
      if (ticket === epoch && projectTarget && result?.ok !== false) session.allowChatSession(options.sessionId, projectTarget)
      if (action === 'open' && result?.ok !== false) await session.autoDock()
      return result
    }
    return stopped(action === 'status')
  }

  function ui(args) {
    const { action, context } = args || {}
    const owner = binding ?? session?.context
    if (['stop', 'dock', 'undock', 'decide'].includes(action)) {
      if (Object.hasOwn(args, 'serviceRevision') && args.serviceRevision !== revision) return Promise.resolve(staleServiceRequest())
      if (action === 'stop') return stop(false)
      const cleanup = action === 'undock' && !owner && docks.size
      if (context !== undefined && !cleanup && !sameOwner(context, owner)) return Promise.resolve(staleServiceRequest())
    }
    if (action === 'invalidate') {
      for (const item of retiring.keys()) if (sameContext(context, item.context)) item.retireOperation(true)
      if (sameContext(context, owner ?? projects?.context)) return stop(true)
      return Promise.resolve({ ok: true, ...session?.state(), serviceRevision: revision })
    }
    if (PROJECT_ACTIONS.has(action) || action === 'open' || action === 'status' || action === 'link') {
      if (!validContext(context)) return Promise.resolve({ ok: false, message: '工作台请求无效。' })
      const projectOpen = action === 'open' && (Object.hasOwn(args, 'sessionId') || Object.hasOwn(args, 'candidateId'))
      if ((projectOpen || PROJECT_ACTIONS.has(action)) && ((owner && !sameOwner(context, owner))
        || (action !== 'sessions' && !sameOwner(context, projects?.context)))) return Promise.resolve(staleServiceRequest())
      if (!owner && projects && !sameOwner(context, projects.context)) queue = stop(true)
      if (owner && !sameOwner(context, owner)) {
        if (context.workspace === owner.workspace && context.contextKey === owner.contextKey && !!context.sessionId !== !!owner.sessionId) {
          return Promise.resolve({ ok: false, contextConflict: true, running: true, connected: false, dock: false, serviceRevision: revision,
            message: '工作台已从其他入口启动。请先保存内容，再在下方确认停止服务，或返回原入口继续。' })
        }
        queue = stop(true)
      }
      if (action === 'open' || action === 'link') {
        if (!binding && !session) revision++
        binding = { ...context }
        args = { ...args, context: binding }
      }
    }
    const ticket = epoch, serviceRevision = revision
    const result = queue.then(() => dispatch(args, ticket)).then(state => ticket === epoch
      ? { ...state, serviceRevision } : staleServiceRequest()).catch(() => {
      if (ticket !== epoch) return staleServiceRequest()
      if (!session && binding === args?.context) binding = undefined
      return { ...stopped(false), ...session?.state(), serviceRevision,
        message: '操作未完成，请检查当前工作区、浏览器或悬浮窗权限，然后重试。' }
    })
    queue = result
    return result
  }

  return {
    ui,
    close: () => stop(false),
    overlay(args) { check(session); return session.overlay(args) },
    onClosed(id) { return docks.delete(id) || session?.onClosed(id) },
    tool(name, service, args) { return session ? session.tool(name, service, args) : failure(name, service, INACTIVE) },
  }
}
