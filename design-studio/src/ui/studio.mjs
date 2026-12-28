import { createDesignStore } from './design-store.mjs'
import { previewDimensions } from './device-panel-loader.mjs'
import { createShell } from './studio-shell.mjs'
import { openDiagnostics } from './studio-diagnostics.mjs'
import { createStage } from './studio-stage.mjs'
import { createPicker } from './studio-picker.mjs'
import { openLayers } from './studio-layers.mjs'
import { createProperties } from './studio-properties.mjs'
import { createChat } from './studio-chat.mjs'
import { createNewDesign } from './studio-new.mjs'
import { openSessions } from './studio-sessions.mjs'
import { createPanels } from './studio-panels.mjs'
import { createPages } from './studio-pages.mjs'
import { createLibrary } from './studio-library.mjs'

export { previewDimensions }

const modes = ['operate', 'pick', 'box', 'mark', 'multi', 'color', 'measure']
const emptySelection = () => ({ items: [], region: null, notes: '' })

export function mount(root, options) {
  const { wrap, getFrame, getRequestId, getFingerprint, syncDock, isBindingPending } = options
  const doc = root.ownerDocument
  const win = doc.defaultView
  let context = options.context
  const { aicode } = context
  const browser = aicode.browser
  const store = createDesignStore(context)
  const getDesignScreens = () => store.getState().screens
  const current = () => context.getCurrentPreviewSource()
  const shell = createShell({ root, wrap, tool, select })
  const { sheet, close, notice } = shell
  let selection = emptySelection(), scope = '当前页面', targets = [], refs = []
  let ai = '', zoom = 1, mode = 'operate', title = '', disposed = false, binding = false
  let lastPage, chat, picker, creating
  const stage = createStage({ root: shell.stage, wrap, tool, onZoom(value) {
    zoom = value
    shell.zoom(value)
    picker?.sync()
  } })
  picker = createPicker({
    root: shell.picker, getFrame, getRequestId, getZoom: () => zoom,
    onNotice: notice, onAction: tool, onReplace: url => properties.replace(url),
    onSelection(next) {
      selection = next
      targets = []
      scope = next.items.length ? '仅选中元素' : next.region ? '仅选区' : '当前页面'
      syncChat()
    },
  })

  function pageState() {
    const { workspace, contextKey, sessionId } = context
    return { workspace, contextKey, sessionId, source: current(), fingerprint: getFingerprint(), html: context.getCurrentPreviewHtml(), ...selection }
  }
  function state() {
    return {
      ...pageState(), scope, refs, targets, ai, interactive: !!getFrame(),
      screens: context.getExportScreens(), locked: properties.locks(), dirty: properties.dirty(),
      trackingAI: !!(chat?.busy() || creating?.busy()),
    }
  }
  function highlight(items, tone) {
    const shown = picker.highlight(items, tone)
    if (shown && items[0]?.rect && (tone === 'error' || tone === 'good')) stage.focus(items[0].rect)
    return shown
  }
  function compose(text = '', beforeCommit) {
    return chat.compose(text, beforeCommit)
  }
  function syncChat() {
    if (disposed) return
    chat?.sync()
    void syncDock()
  }
  function clearTargets() {
    refs = []
    picker.clear()
  }
  const common = { state, aicode, sheet, close, notice, tool, compose, highlight }
  const properties = createProperties({
    ...common, state: pageState, preview: picker.preview, reset: picker.reset, refresh: options.refresh,
    save: (path, before, content) => {
      if (isBindingPending()) throw new Error('请先完成会话绑定。')
      return browser.request('design.save', { contextKey: context.contextKey, path, before, content })
    },
  })
  const panels = createPanels({ ...common, store, context: () => context })
  const library = createLibrary({
    ...common, navigate: panels.open,
    replace(url) {
      if (selection.items.length === 1 && selection.items[0].tag === 'img') return properties.replace(url)
      if (!setMode('pick') || !picker.pickImage(url)) return notice('请先打开可点选的设计，选择有效的图片素材。')
      close()
    },
    addRef(ref) {
      refs = [...refs, ref]
      syncChat()
      notice('已加入参考，可在对话中查看。')
    },
  })
  const pages = createPages({
    ...common, select, openPath, arrange,
    thumbnail: (id, signal) => context.renderPreviewPng(id, signal),
    targets(paths) {
      picker.clear()
      targets = paths
      scope = paths.length > 1 ? '多个页面' : paths[0] === current()?.url ? '当前页面' : '指定页面'
      syncChat()
      return true
    },
  })
  chat = createChat({
    ...common, root: shell.chat, clear: picker.clear, refresh: options.refresh, refreshReady: options.refreshReady,
    state: () => isBindingPending() ? { ...state(), sessionId: '' } : state(),
    beforeAI: properties.beforeAI, afterAI: properties.afterAI,
    blocked: () => binding || creating?.busy() || properties.dirty(),
    removeRef(index) { refs = refs.filter((_, i) => i !== index); syncChat() },
    onStatus(text) { ai = text; void syncDock() },
  })
  creating = createNewDesign({
    ...common, openPath, bind, status: chat.status,
    blocked: () => binding || isBindingPending() || chat.busy() || properties.dirty(),
  })

  function arrange(paths, labels) {
    const screens = getDesignScreens()
    const exported = context.getExportScreens()
    if (screens.length !== paths.length || new Set(paths).size !== paths.length) return false
    const next = []
    for (const path of paths) {
      const id = exported.find(item => item.path === path)?.id
      const screen = screens.find(item => item.id === id)
      if (!screen) return false
      next.push(labels[path] ? { ...screen, title: labels[path] } : screen)
    }
    store.dispatch({ type: 'screens.replace', screens: next })
    return true
  }
  function select(id) {
    if (disposed || binding || properties.dirty()) return false
    return options.select(id, () => !disposed && !binding && !properties.dirty())
  }
  async function editDeviceElement(id, selector, signal) {
    const ready = () => !disposed && !signal.aborted && !binding && !properties.dirty()
    try {
      if (!ready()) return
      if (await options.select(id, ready, signal) && ready() && current()?.id === id && setMode('pick') && picker.chooseLayer(selector, true)) {
        close()
        return
      }
    } catch {}
    if (ready()) notice('无法在主画布定位，请返回画布重新点选。')
  }
  function openPath(path, siblings, isCurrent, signal, target) {
    if (disposed || binding || properties.dirty()) return false
    return context.onOpenPath({ path, siblings: siblings.filter(other => other !== path), isCurrent, signal, binding: target })
  }
  async function bind(sessionId, path, name) {
    const page = current()
    if (disposed || binding || path !== page?.url) return false
    binding = true
    try {
      if (!await options.bind(sessionId, path) || disposed || current() !== page) return false
      title = name
      context = { ...context, sessionId }
      clearTargets()
      render()
      return true
    } finally { binding = false }
  }
  function render() {
    if (disposed) return
    const source = current()
    const screens = getDesignScreens()
    const screen = screens.find(item => item.id === source?.id)
    const { connected, dock } = browser.state
    const pending = isBindingPending()
    shell.update({ source, screens, interactive: !pending && !!getFrame(), mode: getFrame() ? mode : '',
      title: pending ? '会话待绑定' : title, connected, dock })
    if (screen) stage.size(screen.width, screen.height)
  }
  function syncPreview() {
    if (disposed) return
    const source = current()
    const key = JSON.stringify([source?.url, source?.id, getRequestId()])
    if (key !== lastPage) {
      lastPage = key
      clearTargets()
      mode = 'operate'
      stage.mode(mode)
      picker.mode(mode)
      stage.fit()
    } else picker.sync()
    render()
    syncChat()
  }
  function updateDesignScreens(screens, previewRequestId) {
    context = { ...context, initialScreens: screens, previewRequestId }
    store.dispatch({ type: 'screens.replace', screens })
    syncPreview()
  }
  function selectDesignScreen(screenId, previewRequestId) {
    if (!getDesignScreens().some(screen => screen.id === screenId)) return false
    context = { ...context, previewRequestId }
    store.dispatch({ type: 'screen.select', screenId })
    syncPreview()
    return true
  }
  async function update(patch) {
    if (disposed) return
    const next = { ...context, ...patch }
    const reset = next.workspace !== context.workspace || next.contextKey !== context.contextKey
    if (reset || next.sessionId !== context.sessionId) {
      title = ''
      lastPage = null
      close()
    }
    context = next
    if (reset) store.dispatch({ type: 'context.reset', workspace: next.workspace, contextKey: next.contextKey })
    if (patch.initialScreens) updateDesignScreens(next.initialScreens, next.previewRequestId)
    else syncPreview()
  }

  function setMode(id) {
    if (disposed || isBindingPending() || !getFrame() || !picker.mode(id)) return false
    mode = id
    stage.mode(id)
    render()
    return true
  }
  function choices(label, entries) {
    const host = sheet(label)
    const group = doc.createElement('div')
    group.className = 'dsh-group'
    for (const [id, text, disabled] of entries) {
      const button = doc.createElement('button')
      button.type = 'button'
      button.className = 'dsh-btn'
      button.textContent = text
      button.disabled = !!disabled
      button.setAttribute('data-tool', id)
      button.addEventListener('click', () => { close(); void tool(id) })
      group.append(button)
    }
    host.append(group)
  }
  function chooseScope() {
    const { items, region } = selection
    choices('修改范围', [
      ['selected', items.length ? '仅选中元素' : '仅选区', !items.length && !region],
      ['similar', '所有同类元素', !items.length], ['page', '当前页面'],
      ['screens', '选择多个页面', getDesignScreens().length < 2], ['project-scope', '整个项目'],
    ])
  }
  async function tool(id) {
    if (disposed) return false
    if (id === 'diagnostics') {
      openDiagnostics({ sheet, aicode, notice })
      return true
    }
    if (isBindingPending() && (binding || id !== 'session')) {
      notice(binding ? '正在绑定会话，请稍候。' : '请重试绑定，或从「按会话打开」重新选择设计。')
      return false
    }
    picker.cancelPending()
    try {
      if (modes.includes(id)) {
        const ok = setMode(id)
        if (!ok) notice('当前预览暂时不能点选，请刷新后重试。')
        return ok
      }
      switch (id) {
        case 'preview': case 'home': case 'canvas': close(); return true
        case 'agent': case 'compose': return compose()
        case 'fit': stage.fit(); break
        case 'zoom-in': case 'zoom-out': stage.zoom(id === 'zoom-in' ? .1 : -.1); break
        case 'fullscreen': shell.fullscreen(); break
        case 'more':
          choices('更多工具', [
            ['multi', '多选'], ['color', '取色'], ['measure', '测距'], ['layers', '图层'],
            ['scope', '修改范围'], ['locks', '锁定管理'], ['fullscreen', '切换全屏'],
            ['live', '试用网页'], ['refresh', '刷新画布'], ['page-settings', '页面设置'],
          ])
          break
        case 'settings':
          choices('工作台设置', [
            ['page-settings', '页面设置'], ['frames', '设备画框'], ['mock-data', '模拟数据'],
            ['run-progress', '运行进度'], ['dock', browser.state.dock ? '关闭悬浮窗' : '开启悬浮窗'],
          ])
          break
        case 'scope': chooseScope(); break
        case 'selected': case 'similar': case 'page': case 'project-scope':
          scope = id === 'selected' ? (selection.items.length ? '仅选中元素' : '仅选区')
            : id === 'similar' ? '所有同类元素' : id === 'page' ? '当前页面' : '整个项目'
          targets = id === 'project-scope' ? context.getExportScreens().map(page => page.path) : []
          syncChat()
          notice(id === 'project-scope' ? `范围限于已打开的 ${targets.length} 个页面。` : `修改范围：${scope}`)
          break
        case 'layers': openLayers({ ...common, chooseLayer: selector => setMode('pick') && picker.chooseLayer(selector) }); break
        case 'new-design': case 'new': creating.open(); break
        case 'session': openSessions({ ...common, openPath, bind }); break
        case 'quality': case 'screens': pages.open(id); break
        case 'gallery': case 'assets': case 'references': case 'motion': library.open(id); break
        case 'properties': case 'locks': case 'variants': case 'history': case 'compare': await properties.open(id); break
        case 'lock': return await properties.toggleLock()
        case 'undo': case 'redo': return await properties[id]()
        case 'live': doc.getElementById('preview-live').click(); break
        case 'refresh':
          if (properties.dirty() || !await options.refresh()) { notice('未能刷新，已保留当前画面。'); return false }
          break
        case 'dock': {
          const result = await browser.request(browser.state.dock ? 'undock' : 'dock')
          notice(result.dock ? '悬浮窗已开启。' : '悬浮窗已关闭。')
          void syncDock()
          break
        }
        default: return await panels.open(id)
      }
      return true
    } catch {
      if (!disposed) notice('操作未完成，请检查工作台连接后重试。')
      return false
    }
  }
  function handleBack() {
    if (disposed) return false
    if (panels.back() || close() || picker.cancelPending() || chat.back()) return true
    if (selection.items.length || selection.region || selection.notes) { picker.clear(); return true }
    if (mode !== 'operate' && setMode('operate')) return true
    return shell.back() || context.onPreviewBack()
  }
  const unsubscribe = store.subscribe(render)
  win.addEventListener('studio:state', render)
  updateDesignScreens(context.initialScreens, context.previewRequestId)
  function dispose() {
    if (disposed) return
    disposed = true
    win.removeEventListener('studio:state', render)
    unsubscribe()
    close()
    for (const part of [panels, pages, library, creating, chat, properties, picker, stage, shell]) part.destroy()
  }
  return {
    update, updateDesignScreens, getDesignScreens, selectDesignScreen, syncPreview, handleBack, dispose,
    navigate: tool, studioState: state, highlight, editDeviceElement, setPicking: active => setMode(active ? 'pick' : 'operate'),
    getState: store.getState, getCloseButton: () => shell.menuButton,
  }
}
