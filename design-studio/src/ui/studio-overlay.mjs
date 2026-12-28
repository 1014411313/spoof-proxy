const MAX_PNG_LENGTH = 524288

async function fitFrame(document, png, width, height, signal) {
  if (!png.startsWith('data:image/png;base64,iVBORw0KGgo')) throw new Error('预览格式无效')
  if (png.length <= MAX_PNG_LENGTH) return { png, width, height }
  const image = document.createElement('img')
  const canvas = document.createElement('canvas')
  const cancel = () => image.removeAttribute('src')
  signal.addEventListener('abort', cancel, { once: true })
  try {
    image.src = png
    await image.decode()
    if (signal.aborted || image.naturalWidth !== width || image.naturalHeight !== height) throw new Error('预览尺寸已变化')
    let scale = Math.min(0.8, Math.sqrt(MAX_PNG_LENGTH / png.length) * 0.95)
    while (scale > 0.01) {
      canvas.width = Math.max(1, Math.round(width * scale))
      canvas.height = Math.max(1, Math.round(height * scale))
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
      const url = canvas.toDataURL('image/png')
      if (url.startsWith('data:image/png;base64,iVBORw0KGgo') && url.length <= MAX_PNG_LENGTH) {
        return { png: url, width: canvas.width, height: canvas.height }
      }
      scale *= 0.75
    }
    throw new Error('预览图过大')
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
    canvas.width = canvas.height = 0
  }
}

function failureMessage(error, fallback) {
  const detail = `${error?.code} ${error?.message ?? error}`
  if (detail.includes('OVERLAY_SYSTEM_PERMISSION_MISSING')) return '请在系统设置中允许 AiCode 显示在其他应用上层。'
  if (detail.includes('OVERLAY_NOT_AUTHORIZED')) return '请在悬浮测试插件详情中开启浮层授权。'
  return fallback
}

export function createStudioOverlay({ bridge, document, makeRequestId, renderPng, timeoutMs = 12000, retryMs = 300 }) {
  const listeners = new Set()
  let state = { status: 'idle' }
  let overlayId = ''
  let opening = null
  let active = null

  function publish(status, deviceId, message) {
    state = { status, deviceId, message }
    for (const listener of listeners) listener(state)
  }

  function stop() {
    if (!active) return
    const job = active
    active = null
    clearTimeout(job.timeout)
    clearTimeout(job.retry)
    job.controller.abort()
  }

  function post(id, payload) {
    return bridge.invoke('ui.studio.overlay', { overlayId: id, payload })
  }

  async function closeWindow(id) {
    try { await bridge.overlay.close(id) } catch {}
  }

  function close() {
    stop()
    if (overlayId) {
      const id = overlayId
      overlayId = ''
      try { Promise.resolve(post(id, { type: 'studio.clear', requestId: makeRequestId() })).catch(() => {}) } catch {}
      void closeWindow(id)
    }
    if (state.status !== 'idle') publish('idle')
  }

  function fail(job, message) {
    if (active !== job) return
    close()
    publish('error', job.deviceId, message)
  }

  async function open() {
    try {
      const info = await bridge.overlay.create({ surface: 'preview', visibilityPolicy: 'foreground' })
      if (typeof info?.overlayId !== 'string' || !info.overlayId.trim()) throw new Error('悬浮窗编号无效')
      if (!active) return void closeWindow(info.overlayId)
      overlayId = info.overlayId
    } finally {
      opening = null
    }
  }

  async function ping(job) {
    if (active !== job || job.phase !== 'ready') return
    try {
      await post(overlayId, { type: 'studio.ping', requestId: job.requestId })
      if (active === job && job.phase === 'ready') job.retry = setTimeout(() => ping(job), retryMs)
    } catch (error) {
      if (job.phase === 'ready') fail(job, failureMessage(error, '悬浮窗通信失败，请重新打开。'))
    }
  }

  async function show({ deviceId, screenId, width, height }) {
    stop()
    const job = { deviceId, screenId, width, height, controller: new AbortController(), requestId: makeRequestId(), phase: 'opening' }
    active = job
    publish('pending', deviceId, '正在连接悬浮窗…')
    job.timeout = setTimeout(() => fail(job, job.phase === 'shown' ? '等待图片显示回执超时，请重试。' : '悬浮预览超时，请重试。'), timeoutMs)
    try {
      if (overlayId) await post(overlayId, { type: 'studio.clear', requestId: job.requestId })
      else {
        if (!opening) opening = open()
        await opening
      }
      if (active !== job) return
      job.phase = 'ready'
      void ping(job)
    } catch (error) {
      fail(job, failureMessage(error, '无法打开悬浮预览，请检查浮层授权后重试。'))
    }
  }

  async function sendFrame(job) {
    const { width, height, requestId, screenId, controller: { signal } } = job
    job.phase = 'rendering'
    clearTimeout(job.retry)
    publish('pending', job.deviceId, '正在生成静态预览…')
    try {
      const png = await renderPng(screenId, signal, { width, height })
      if (active !== job) return
      const frame = await fitFrame(document, png, width, height, signal)
      if (active !== job) return
      job.phase = 'shown'
      publish('pending', job.deviceId, '等待悬浮窗显示图片…')
      await post(overlayId, { type: 'studio.frame', requestId, ...frame })
    } catch (error) {
      if (job.phase !== 'done') fail(job, failureMessage(error, job.phase === 'rendering' ? '无法生成安全静态图，请检查页面内容和尺寸。' : '悬浮预览发送失败，请重试。'))
    }
  }

  function receive(payload) {
    const job = active
    if (!job || !overlayId || payload?.overlayId !== overlayId) return
    if (payload.type === 'studio.closed') {
      overlayId = ''
      close()
      return
    }
    if (payload.requestId !== job.requestId) return
    if (job.phase === 'ready' && payload.type === 'studio.ready') void sendFrame(job)
    else if (job.phase === 'shown' && payload.type === 'studio.failed') fail(job, '悬浮窗无法解码预览图，请重试。')
    else if (job.phase === 'shown' && payload.type === 'studio.shown') {
      job.phase = 'done'
      clearTimeout(job.timeout)
      publish('shown', job.deviceId, '静态预览已显示在悬浮窗中。')
    }
  }

  return {
    show, close, receive,
    subscribe(listener) {
      listeners.add(listener)
      listener(state)
      return () => listeners.delete(listener)
    },
  }
}
