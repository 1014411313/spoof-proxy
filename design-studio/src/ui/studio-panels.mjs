import { createDefaultPanelRegistry } from './panels.mjs'

const PANELS = new Set([
  'project', 'local', 'recent', 'device', 'design-system', 'page-settings', 'export',
  'handoff', 'frames', 'references', 'share', 'run-progress', 'mock-data',
])
const CSS = `
.ds-panel { min-width:0; width:100%; container-type:inline-size; --ds-control:44px; --ds-pad:8px; }
.ds-panel .ds-panel-message { margin:0; padding:12px; overflow-wrap:anywhere; font:14px/1.55 var(--font,system-ui,sans-serif); }
.ds-panel .ds-panel-message[role=alert] { color:var(--danger,#b73542); }
.ds-panel .ds-panel-retry { min-height:44px; margin:0 12px; padding:8px 14px; border:1px solid var(--line,#ccd5e1); border-radius:9px; color:inherit; background:var(--surface,#fff); font:inherit; }
.ds-panel .device-ui__preview-stage .device-ui__safe-preview { border:1px solid var(--line,#ccd5e1); }
.ds-panel .handoff-ui__unverified-mark { flex:none; }
@container (max-width:820px) {
  .ds-panel :is(.project-ui__layout,.frames-ui__layout,.export-ui__layout,.handoff-ui__layout,.page-settings-ui__layout,.dsm-layout,.share-ui__grid),
  .ds-panel .device-ui .device-ui__layout[data-expanded=true] { grid-template-columns:minmax(0,1fr); }
  .ds-panel .page-settings-ui__preview-panel { position:static; }
  .ds-panel .frames-ui__preview-top, .ds-panel .frames-ui__preview-actions { flex-wrap:wrap; }
}
@container (max-width:560px) {
  .ds-panel :is(.project-ui__create-form,.page-settings-ui__device-list,.handoff-ui__compare-summary,.dsm-rules-layout) { grid-template-columns:minmax(0,1fr); }
  .ds-panel :is(.page-settings-ui__safe-values,.page-settings-ui__custom-state,.frames-ui__preview-details) { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .ds-panel .page-settings-ui__custom-state > .page-settings-ui__button { grid-column:1/-1; }
  .ds-panel .export-ui__format-grid { grid-template-columns:repeat(auto-fit,minmax(min(80px,100%),1fr)); }
}`

function unmount(instance) {
  try {
    if (typeof instance === 'function') instance()
    else if (typeof instance?.dispose === 'function') instance.dispose()
    else instance?.unmount?.()
  } catch {}
}

function panelContext(api, view, descriptor) {
  const source = api.context()
  const store = api.store
  const snapshot = store?.getState()
  const { controller, handlers } = view
  const { signal } = controller
  const current = () => view.current() && !signal.aborted
  const close = () => {
    if (!current()) return false
    api.close()
    return true
  }
  const navigate = id => {
    if (!current()) return false
    if (['edit', 'canvas', 'preview', 'home'].includes(id)) return close()
    return api.tool(id === 'new-design' ? 'new' : id)
  }
  const registerBackHandler = handler => {
    if (!current() || typeof handler !== 'function') return () => {}
    handlers.add(handler)
    return () => handlers.delete(handler)
  }
  const onBack = handler => typeof handler === 'function' ? registerBackHandler(handler) : close()
  const notice = message => {
    if (current()) api.notice(message)
  }
  const guard = target => Object.fromEntries(Object.entries(target || {}).map(([key, value]) => [key,
    typeof value === 'function' ? (...args) => current() ? value.apply(target, args) : false : value,
  ]))
  const ui = { ...guard(source.callbacks?.ui), navigate, registerBackHandler, onBack, toast: notice, onError: notice }
  const context = {
    ...guard(source),
    callbacks: { ...guard(source.callbacks), ui },
    panel: descriptor, panelId: descriptor.id,
    designStore: store, getDesignState: store?.getState,
    screens: snapshot?.screens ?? source.screens ?? source.initialScreens ?? [],
    selectedScreenId: snapshot?.selectedScreenId ?? source.selectedScreenId,
    signal, ui, navigate, onBack, registerBackHandler, registerSystemBackHandler: registerBackHandler,
    returnToPreview: close, notify: notice, toast: notice, onError: notice,
  }
  if (store && descriptor.id !== 'run-progress' && descriptor.id !== 'page-settings') {
    context.subscribe = listener => {
      if (!current()) return () => {}
      let stopped = false
      const unsubscribe = store.subscribe(state => { if (!stopped && current()) listener(state) })
      const stop = () => {
        if (stopped) return
        stopped = true
        signal.removeEventListener('abort', stop)
        unsubscribe()
      }
      if (current()) signal.addEventListener('abort', stop, { once: true })
      else stop()
      return stop
    }
  }
  if (descriptor.id === 'project') {
    context.projectView = view.id === 'recent' ? 'recent' : 'browse'
    context.onProjectOpened ??= close
  }
  if (typeof source.onOpenPath === 'function') {
    context.onOpenPath = async (request = {}) => {
      const isCurrent = () => current() && !request.signal?.aborted && (!request.isCurrent || request.isCurrent())
      if (!isCurrent()) return false
      const result = await source.onOpenPath({ ...request, isCurrent, signal })
      return isCurrent() && result
    }
  }
  return context
}

export function createPanels(api, registry = createDefaultPanelRegistry()) {
  let active, destroyed = false

  function cancel(view) {
    if (view.controller.signal.aborted) return
    view.handlers.clear()
    view.controller.abort()
    unmount(view.instance)
    view.instance = null
  }

  function release(view) {
    if (!view) return
    if (active === view) active = null
    cancel(view)
    view.root?.remove()
  }

  async function open(id) {
    if (destroyed || !PANELS.has(id)) return false
    const descriptor = registry.get(id === 'recent' || id === 'local' ? 'project' : id)
    if (!descriptor) return false
    release(active)
    const title = id === 'recent' ? '最近打开' : id === 'local' ? '打开本地项目' : descriptor.title
    const view = { id, handlers: new Set(), controller: new AbortController(), current: () => !destroyed && active === view }
    active = view
    let message, body
    try {
      const host = api.sheet(title, () => release(view))
      if (!view.current()) return false
      const doc = host.ownerDocument
      const root = view.root = doc.createElement('div')
      root.className = 'ds-panel'
      const style = doc.createElement('style')
      style.textContent = CSS
      message = doc.createElement('p')
      message.className = 'ds-panel-message'
      message.setAttribute('role', 'status')
      message.textContent = `正在加载${title}…`
      body = doc.createElement('div')
      body.setAttribute('aria-busy', 'true')
      root.append(style, message, body)
      host.append(root)
      const module = await descriptor.load()
      if (!view.current()) return false
      const mount = typeof module?.mount === 'function' ? module.mount : module?.default
      const result = mount(body, panelContext(api, view, descriptor))
      const instance = typeof result?.then === 'function' ? await result : result
      if (!view.current()) {
        unmount(instance)
        return false
      }
      view.instance = instance
      message.remove()
      body.setAttribute('aria-busy', 'false')
      return true
    } catch {
      if (!view.current()) return false
      cancel(view)
      const text = `${title}暂时无法打开，请重新尝试。`
      if (!body || !message) {
        release(view)
        api.notice(text)
        return false
      }
      body.remove()
      message.setAttribute('role', 'alert')
      message.textContent = text
      const retry = view.root.ownerDocument.createElement('button')
      retry.type = 'button'
      retry.className = 'ds-panel-retry'
      retry.textContent = '重试'
      retry.addEventListener('click', () => { if (view.current()) void open(id) })
      view.root.append(retry)
      return false
    }
  }

  function back() {
    const view = active
    if (!view) return false
    try {
      if (view.instance?.handleBack?.() === true) return true
      for (const handler of [...view.handlers].reverse()) {
        if (!view.current() || (view.handlers.has(handler) && handler() !== false)) return true
      }
      return false
    } catch {
      if (view.current()) api.notice('返回操作失败，请重试。')
      return true
    }
  }

  function destroy() {
    destroyed = true
    release(active)
  }

  return { open, back, destroy }
}
