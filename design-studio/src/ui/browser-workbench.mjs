const MAX_SRCDOC_BYTES = 2 * 1024 * 1024
const MAX_SNAPSHOT_LENGTH = 524288
const LIVE_REMINDER = '请切回浏览器工作台，等待页面恢复后再试用。'
const PNG = 'data:image/png;base64,iVBORw0KGgo'

function validPath(value) {
  return typeof value === 'string' && value.length <= 2048 && value.startsWith('/') && /\.html?$/iu.test(value)
    && !/[\\:%\u0000-\u001f\u007f?#]|\/\/|\/\./u.test(value)
}

function dockLabel(value, limit) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069\ud800-\udfff]|(?:https?|file|blob|data|javascript):|(?:pair|secret|token)=/iu.test(value)) return ''
  return value.trim().slice(0, limit).replace(/[\ud800-\udbff]$/u, '')
}

function dockRect(box, width, incoming = false) {
  if (!box || typeof box !== 'object' || Array.isArray(box)) return null
  const { x, y, width: w, height: h } = box
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null
  if (incoming) {
    if (![x, y, w, h].every(Number.isSafeInteger) || x < 0 || y < 0 || x + w > width || y + h > 32768) return null
    return { x, y, width: w, height: h }
  }
  const left = Math.max(0, Math.floor(x)), top = Math.max(0, Math.floor(y))
  const right = Math.min(width, Math.ceil(x + w)), bottom = Math.min(32768, Math.ceil(y + h))
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null
}

function dockPayload({ path, width = 393 }, { fingerprint, items = [], region, ai, refs = [] }) {
  const boxes = (region ? [region] : items.map(item => item.rect)).map(box => dockRect(box, width)).filter(Boolean)
  if (region && boxes.length && region.x >= 0 && region.y >= 0 && region.x + region.width <= width && region.y + region.height <= 32768) {
    const w = Math.max(1, Math.round(region.width)), h = Math.max(1, Math.round(region.height))
    boxes[0] = { x: Math.min(width - w, Math.round(region.x)), y: Math.min(32768 - h, Math.round(region.y)), width: w, height: h }
  }
  let rect = null, name = '已选区域'
  if (boxes.length) {
    const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y))
    rect = { x, y, width: Math.max(...boxes.map(box => box.x + box.width)) - x,
      height: Math.max(...boxes.map(box => box.y + box.height)) - y }
    if (!region) name = items.length > 1 ? `已选 ${items.length} 个元素` : dockLabel(items[0].text, 64) || '已选元素'
  }
  const reference = refs.map(ref => dockLabel(ref.label, 120)).filter(Boolean).join('、')
  return { path, fingerprint, rect, name, ai: dockLabel(ai, 32), reference: dockLabel(reference, 120) }
}

function validSrcdoc(value) {
  if (typeof value !== 'string' || !value || new TextEncoder().encode(value).byteLength > MAX_SRCDOC_BYTES) return false
  const policy = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"\s*\/?\s*>/iu.exec(value)
  if (!policy || /<(?:body|script|iframe|img|link|style|object|embed)\b|<!--/iu.test(value.slice(0, policy.index))) return false
  const directives = policy[1].toLowerCase().split(';').map(item => item.trim().replace(/\s+/gu, ' '))
  return ['default-src', 'connect-src'].every(key => directives.find(rule => rule.startsWith(`${key} `)) === `${key} 'none'`)
}

async function shrinkSnapshot(document, value, signal) {
  if (typeof value !== 'string' || !value.startsWith(PNG)) throw new Error('预览图不是有效的 PNG。')
  if (value.length <= MAX_SNAPSHOT_LENGTH) return value
  const image = document.createElement('img')
  const canvas = document.createElement('canvas')
  const clear = () => image.removeAttribute('src')
  signal.addEventListener('abort', clear, { once: true })
  try {
    image.src = value
    await image.decode()
    let scale = Math.min(0.8, Math.sqrt(MAX_SNAPSHOT_LENGTH / value.length) * 0.95)
    while (!signal.aborted && scale > 0.01) {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
      const png = canvas.toDataURL('image/png')
      if (png.startsWith(PNG) && png.length <= MAX_SNAPSHOT_LENGTH) return png
      scale *= 0.75
    }
    throw new Error('预览图过大，未更新悬浮窗。')
  } finally {
    signal.removeEventListener('abort', clear)
    clear()
    canvas.width = canvas.height = 0
  }
}

export function createBrowserWorkbench({
  window, document, browser, getCurrentPreviewSource, makeWorkbenchContext, getPreviewContext = () => true,
  open, navigate, getScreens, select, setPicking, onRefresh, renderSnapshot, getDockMap, notify, getStudio,
  isBindingPending = () => false,
}) {
  if (typeof browser?.request !== 'function') return null
  const byId = id => document.getElementById(id)
  const liveView = byId('live-view')
  let liveFrame = byId('live-frame')
  const liveMessage = byId('live-message')
  const liveTitle = byId('live-title')
  const liveBack = byId('live-back')
  const liveRefresh = byId('live-refresh')
  const liveButton = byId('preview-live')
  const stageStatus = byId('stage-status')
  const backgrounds = [byId('app'), byId('workbench-view')]
  const listeners = []
  let current = null
  let liveReminder = null
  let active = false
  let requestId = 0
  let pendingSnapshot = null
  let previewJob = null
  let dockSwitch, dockPush, lastDockKey
  let previousFocus
  let previousInert
  let destroyed = false

  function listen(target, name, handler) {
    target.addEventListener(name, handler)
    listeners.push(() => target.removeEventListener(name, handler))
  }

  function source() {
    const page = getCurrentPreviewSource()
    return !destroyed && page && validPath(page.url) ? page : null
  }

  function setMessage(message, state) {
    liveMessage.textContent = message
    liveMessage.dataset.state = state
    liveRefresh.disabled = state === 'loading'
    liveView.setAttribute('aria-busy', String(liveRefresh.disabled))
  }

  function onLiveError(event) {
    if (active && event.currentTarget === liveFrame && !liveFrame.hidden) setMessage('页面加载失败，请刷新或退出试用。', 'error')
  }

  function replaceLiveFrame(srcdoc = null) {
    if (srcdoc === null && !liveFrame.hasAttribute('srcdoc')) return
    const next = liveFrame.cloneNode(false)
    next.hidden = srcdoc === null
    next.setAttribute('sandbox', 'allow-scripts')
    if (srcdoc === null) next.removeAttribute('srcdoc')
    else {
      next.srcdoc = srcdoc
      next.addEventListener('error', onLiveError)
    }
    liveFrame.removeEventListener('error', onLiveError)
    liveFrame.replaceWith(next)
    liveFrame = next
  }

  function closeLive() {
    if (!active) return false
    requestId += 1
    active = false
    replaceLiveFrame()
    liveView.hidden = true
    backgrounds.forEach((node, index) => { node.inert = previousInert[index] })
    if (!destroyed && previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
    previousFocus = null
    return true
  }

  function ownsLiveReminder() {
    return liveReminder && stageStatus.firstChild === liveReminder.node && stageStatus.textContent === LIVE_REMINDER
  }

  async function runLive() {
    if (isBindingPending()) return false
    if (current && (document.hidden || !getPreviewContext())) {
      const previous = ownsLiveReminder() ? liveReminder.previous : stageStatus.textContent
      notify(LIVE_REMINDER, 'error')
      if (stageStatus.textContent === LIVE_REMINDER && previous !== LIVE_REMINDER) {
        liveReminder = { node: stageStatus.firstChild, previous }
      }
      return false
    }
    const page = source()
    if (!page || !current || current.screenId !== page.id) {
      notify('请先打开一个网页，再试用本地脚本。', 'error')
      return false
    }
    const id = ++requestId
    if (!active) {
      previousFocus = document.activeElement
      previousInert = backgrounds.map(node => node.inert)
      backgrounds.forEach(node => { node.inert = true })
      active = true
      liveView.hidden = false
    }
    liveBack.focus({ preventScroll: true })
    replaceLiveFrame()
    liveTitle.textContent = current.title
    liveTitle.title = current.title
    setMessage('正在准备试用…', 'loading')
    try {
      const result = await browser.request('live', { path: page.url })
      if (id !== requestId || destroyed || source() !== page) return false
      if (result?.path !== page.url || !validSrcdoc(result.srcdoc)) throw new Error('页面路径或安全策略不符，未运行脚本。')
      replaceLiveFrame(result.srcdoc)
      const count = Array.isArray(result.skipped) ? result.skipped.length : result.skipped
      const skipped = Number.isSafeInteger(count) && count > 0 ? ` · 已跳过 ${count} 个受限资源` : ''
      setMessage(`试用中 · 本地脚本在独立沙箱运行，退出即停止${skipped}`, 'ready')
      return true
    } catch (error) {
      if (id !== requestId) return false
      liveFrame.hidden = true
      setMessage(error?.message || '试用加载失败，请刷新重试。', 'error')
      return false
    }
  }

  function dockState() {
    if (destroyed || isBindingPending() || !current || !getStudio || document.hidden || !getPreviewContext()
      || !browser.state?.connected || !browser.state.dock) return null
    const page = source()
    if (page?.url !== current.path || page.id !== current.screenId) return null
    const studio = getStudio()
    const state = studio?.studioState?.()
    if (state?.source?.url !== page.url || state.source.id !== page.id || state.dirty
      || typeof state.fingerprint !== 'string' || !/^[a-f0-9]{32}$/u.test(state.fingerprint)) return null
    const scope = makeWorkbenchContext()
    const root = scope.workspace?.replace(/\/+$/u, '')
    if (!root || !current.path.startsWith(`${root}/`) || ['workspace', 'contextKey', 'sessionId'].some(key =>
      scope[key] != null && state[key] != null && scope[key] !== state[key])) return null
    return { studio, state, root }
  }

  function resetDock() {
    dockSwitch?.abort()
    dockSwitch = dockPush = lastDockKey = undefined
  }

  async function syncDock() {
    if (!getStudio || destroyed) return false
    if (dockPush) {
      dockPush.again = true
      return dockPush.done
    }
    const job = dockPush = {}
    job.done = Promise.resolve().then(async () => {
      try {
        do {
          if (dockPush !== job) return false
          job.again = false
          const data = dockState()
          if (!data) return false
          const { state } = data
          const payload = dockPayload(current, state)
          const key = JSON.stringify([current.screenId, current.width, current.height, state.contextKey, state.sessionId, payload])
          if (key === lastDockKey) return true
          lastDockKey = undefined
          try {
            const result = await browser.request('design.selection', payload)
            if (dockPush !== job) return false
            if (result?.ok === true || result === true) lastDockKey = key
          } catch {}
        } while (job.again)
        return !!lastDockKey
      } catch { return false } finally {
        if (dockPush === job) dockPush = undefined
      }
    })
    return job.done
  }

  function highlightDock(detail) {
    const data = dockState()
    if (!data || detail.path !== current.path || detail.fingerprint !== data.state.fingerprint) return false
    const rect = dockRect(detail.rect, current.width ?? 393, true)
    if (detail.rect !== null && !rect) return false
    return data.studio.highlight(rect ? [{ rect }] : [], 'reference')
  }

  async function selectDock({ previousPath, path }) {
    const data = dockState()
    if (!data || previousPath !== current.path || !current.paths.includes(path) || !validPath(path)) return false
    if (!path.startsWith(`${data.root}/`)) return false
    const target = getScreens().find(item => item.path === path)
    if (!target?.id || !select) return false
    dockSwitch?.abort()
    const controller = dockSwitch = new AbortController()
    const context = getPreviewContext()
    const { fingerprint, sessionId, contextKey } = data.state
    const isCurrent = () => {
      if (controller.signal.aborted || context !== getPreviewContext()) return false
      const next = dockState()
      return next?.studio === data.studio && previousPath === current.path && next.state.fingerprint === fingerprint
        && next.state.sessionId === sessionId && next.state.contextKey === contextKey
    }
    try {
      return await select(target.id, isCurrent, controller.signal)
    } finally {
      if (dockSwitch === controller) dockSwitch = undefined
    }
  }

  function clearSource() {
    resetDock()
    liveReminder = null
    closeLive()
    pendingSnapshot?.abort()
    pendingSnapshot = null
    liveButton.hidden = true
    if (current) {
      current = null
      window.dispatchEvent(new window.CustomEvent('studio:current', { detail: null }))
    }
  }

  function pageFields(page) {
    const screens = getScreens()
    const paths = screens.map(item => item.path).filter(validPath)
    const screen = screens.find(item => item.id === page.id && item.path === page.url)
    const fields = { path: page.url, title: page.title || page.label || page.url, paths: [...new Set([...paths, page.url])], screenId: page.id }
    if (screen && [screen.width, screen.height].every(side => Number.isSafeInteger(side) && side >= 64 && side <= 4096)) {
      fields.width = screen.width
      fields.height = screen.height
    }
    return fields
  }

  async function bindSource({ sessionId, candidateId }, page) {
    if (!page || source() !== page) return false
    const next = pageFields(page)
    const result = await browser.request('design.bind', { sessionId, candidateId, path: page.url, current: next })
    if (!result?.ok || destroyed || getCurrentPreviewSource() !== page) return false
    resetDock()
    current = next
    liveButton.hidden = false
    return true
  }

  function updateSource() {
    if (isBindingPending()) {
      resetDock()
      pendingSnapshot?.abort()
      previewJob?.cancel()
      liveButton.hidden = true
      return
    }
    const page = source()
    if (!page) return clearSource()
    if (current?.screenId !== page.id || current?.path !== page.url) resetDock()
    current = pageFields(page)
    liveButton.hidden = false
    window.dispatchEvent(new window.CustomEvent('studio:current', { detail: current }))
    void syncDock()
  }

  async function snapshot({ path, fingerprint }) {
    const page = source()
    if (fingerprint !== undefined) {
      if (!/^[a-f0-9]{32}$/u.test(fingerprint) || !page || path !== page.url || active || previewJob || dockSwitch) return false
      const data = dockState()
      if (!data || data.state.trackingAI || pendingSnapshot) {
        browser.diagnose?.('snapshot.busy')
        return false
      }
      if (data.state.fingerprint !== fingerprint) {
        // 刷新提交后 updateSource 会重新登记当前页并请求截图，不再截取旧画布。
        browser.diagnose?.('snapshot.refresh')
        const ready = await onRefresh({ command: 'snapshot', path, fingerprint })
        if (!ready && source() === page) browser.diagnose?.('snapshot.blocked')
        return ready
      }
    }
    if (!page || current?.screenId !== page.id) {
      if (!getPreviewContext()) return false
      throw new Error('请先打开要对照的网页。')
    }
    pendingSnapshot?.abort()
    const controller = new AbortController()
    pendingSnapshot = controller
    const { signal } = controller
    try {
      const [raw, map] = await Promise.all([renderSnapshot(page.id, signal), getDockMap?.(page.id, signal)])
      if (signal.aborted || (fingerprint && map?.fingerprint !== fingerprint)) return false
      const image = await shrinkSnapshot(document, raw, signal)
      if (signal.aborted || isBindingPending() || source() !== page) return false
      return await browser.request('snapshot', { path: page.url, image, ...(map ? { map } : {}) })
    } catch (error) {
      if (!signal.aborted) throw error
      return false
    } finally {
      if (controller === pendingSnapshot) pendingSnapshot = null
    }
  }

  async function openPreview(path, siblings = [], signal, isCurrent) {
    const active = () => !destroyed && !signal?.aborted && (!isCurrent || isCurrent())
    if (!active() || await open(path, siblings, isCurrent, signal) !== true || !active()) return false
    return navigate('preview')
  }

  async function handleAction({ detail }) {
    if (destroyed || isBindingPending() || !detail || typeof detail.command !== 'string') return
    try {
      switch (detail.command) {
        case 'preview': return await navigate('preview')
        case 'pick':
          if (await navigate('preview') !== true || !setPicking(true)) throw new Error('当前画面还不能点选，请等待预览就绪或重新打开网页。')
          return true
        case 'ai': return await navigate('agent')
        case 'live': return await runLive()
        case 'open': {
          const { path, siblings = [] } = detail
          const root = makeWorkbenchContext().workspace?.replace(/\/+$/u, '')
          if (!root || !validPath(path) || !path.startsWith(`${root}/`) || !Array.isArray(siblings)
            || siblings.length > 11 || !siblings.every(file => validPath(file) && file.startsWith(`${root}/`))) {
            throw new Error('请选择当前工作区中的网页。')
          }
          return await openPreview(path, siblings)
        }
        case 'refresh': return await onRefresh(detail)
        case 'snapshot': return await snapshot(detail)
        case 'dock-selection': return highlightDock(detail)
        case 'dock-select': return await selectDock(detail)
      }
    } catch (error) {
      if (!destroyed && detail.command === 'snapshot') browser.diagnose?.('snapshot.failed')
      if (!destroyed) notify(error?.message || '工作台操作失败，请重试。', 'error')
      return false
    }
  }

  async function runTool(tool, args, signal, job) {
    const { runBrowserTool } = await import('./browser-tools.mjs')
    if (destroyed) throw new Error('工作台已关闭。')
    if (isBindingPending()) throw new Error('请先完成会话绑定。')
    if (signal?.aborted || (job && previewJob !== job)) throw new Error('设计任务已取消。')
    if (job) {
      job.context = getPreviewContext() ?? await new Promise(resolve => { job.resume = resolve })
      if (!job.isCurrent()) throw new Error('预览上下文已失效。')
    }
    return runBrowserTool(tool, args, {
      context: makeWorkbenchContext(), signal,
      open: (path, siblings) => openPreview(path, siblings, job?.signal ?? signal, job?.isCurrent),
      navigate: job ? panel => job.isCurrent() && navigate(panel) : navigate,
      select: job && select ? id => job.isCurrent() && select(id, job.isCurrent, job.signal) : select,
      getScreens: job && getScreens ? () => job.isCurrent() ? getScreens() : [] : getScreens,
    })
  }

  async function executeTool(tool, args, signal, deadline = Date.now() + 45_000) {
    if (tool !== 'preview_page') return runTool(tool, args, signal)
    const cancelled = new Error('设计任务已取消或超时。')
    if (destroyed || signal?.aborted || !Number.isFinite(deadline) || Date.now() >= deadline) throw cancelled
    previewJob?.cancel()
    const controller = new AbortController()
    const job = {
      signal: controller.signal,
      isCurrent: () => previewJob === job && !destroyed && !signal?.aborted && Date.now() < deadline
        && Boolean(job.context) && job.context === getPreviewContext(),
    }
    previewJob = job
    const stopped = new Promise((_, reject) => {
      job.cancel = () => {
        if (previewJob === job) previewJob = null
        controller.abort()
        job.resume?.(false)
        reject(cancelled)
      }
    })
    const timeout = setTimeout(job.cancel, deadline - Date.now())
    signal?.addEventListener('abort', job.cancel, { once: true })
    try {
      const result = await Promise.race([runTool(tool, args, signal, job), stopped])
      if (!job.isCurrent()) throw cancelled
      return result
    } finally {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', job.cancel)
      if (previewJob === job) previewJob = null
    }
  }

  listen(window, 'studio:action', handleAction)
  if (getStudio) listen(window, 'studio:state', () => {
    if (!browser.state?.connected || !browser.state.dock) resetDock()
    else void syncDock()
  })
  listen(liveButton, 'click', runLive)
  listen(liveBack, 'click', closeLive)
  listen(byId('live-exit'), 'click', closeLive)
  listen(liveRefresh, 'click', () => { if (active) void runLive() })
  if (typeof browser.onTool === 'function') {
    const stop = browser.onTool(executeTool)
    if (typeof stop === 'function') listeners.push(stop)
  }
  updateSource()
  return {
    updateSource,
    bindSource,
    clearSource,
    syncDock,
    close: closeLive,
    isLive: () => active,
    previewContextChanged(context) {
      if (!context) resetDock()
      else void syncDock()
      if (liveReminder && context && !document.hidden && context === getPreviewContext()) {
        if (ownsLiveReminder()) stageStatus.textContent = liveReminder.previous
        liveReminder = null
      }
      if (!context || (previewJob?.context && previewJob.context !== context)) previewJob?.cancel()
      else previewJob?.resume?.(context)
    },
    destroy() {
      destroyed = true
      previewJob?.cancel()
      clearSource()
      for (const stop of listeners.splice(0)) stop()
    },
  }
}
