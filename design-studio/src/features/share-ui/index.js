const STYLE_TEXT = `
.share-ui, .share-ui * { box-sizing: border-box; min-width: 0; }
.share-ui {
  color: var(--text, #eff2f5); overflow-wrap: anywhere;
  font: var(--ds-body, 13px)/1.5 var(--font, system-ui, sans-serif);
}
.share-ui__shell { margin-inline: auto; max-width: 980px; padding: var(--ds-pad, 12px); }
.share-ui__grid { align-items: start; display: grid; gap: var(--ds-gap, 8px); grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); }
.share-ui__card { background: var(--surface, #202326); border: 1px solid var(--line, #39424a); border-radius: var(--ds-corner, 10px); padding: 11px; }
.share-ui__card-head, .share-ui__actions { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.share-ui__card-head h2 { font-size: 14px; margin: 0; }
.share-ui__status { color: var(--text-muted, #bbc4d0); background: var(--surface-muted, #181a1d); border-radius: 6px; font-size: var(--ds-caption, 12px); font-weight: 650; padding: 3px 7px; }
.share-ui__status[data-state="active"] { background: var(--accent-soft, #233953); color: var(--accent, #8cb8ff); }
.share-ui__status[data-state="saved"] { background: var(--success-soft, #18382d); color: var(--success, #72d6a0); }
.share-ui__status[data-state="error"], .share-ui__feedback[data-tone="error"] { color: var(--danger, #ff939d); }
.share-ui__summary { display: grid; gap: 6px; margin-block: 10px; }
.share-ui__field { display: grid; grid-template-columns: minmax(52px,auto) minmax(0,1fr); gap: 8px; align-items: baseline; }
.share-ui__field > span, .share-ui__hint, .share-ui__feedback { color: var(--text-muted, #bbc4d0); font-size: var(--ds-caption, 12px); }
.share-ui__value { white-space: pre-wrap; }
.share-ui__field--path { grid-template-columns: minmax(0,1fr); gap: 4px; }
.share-ui__field--path .share-ui__value { background: var(--surface-muted, #181a1d); font: 12px/1.6 ui-monospace, monospace; padding: 8px; border-radius: 6px; user-select: text; }
.share-ui__empty { margin: 0; color: var(--text-muted, #bbc4d0); }
.share-ui__empty strong { display: block; margin-bottom: 3px; color: var(--text, #eff2f5); }
.share-ui__button { flex: 1 1 115px; border: 1px solid var(--line-strong, #7c899a); background: transparent; color: inherit; border-radius: 8px; cursor: pointer; font: inherit; font-weight: 600; min-height: var(--ds-control, 44px); padding: 7px 9px; }
.share-ui__button--primary { background: var(--accent, #8cb8ff); border-color: transparent; color: var(--on-accent, #101820); }
.share-ui__button--danger { color: var(--danger, #ff939d); }
.share-ui__button:disabled { cursor: not-allowed; opacity: .52; }
.share-ui__button:not(:disabled):active { opacity: .76; }
.share-ui :is(button, summary, [tabindex]):focus-visible { outline: 2px solid var(--accent, #8cb8ff); outline-offset: 2px; }
.share-ui__hint { margin: 8px 0 0; }
.share-ui__feedback { margin: 0 0 8px; }
.share-ui__feedback:empty { display: none; }
.share-ui__record-info summary { cursor: pointer; min-height: 44px; padding-block: 12px; color: var(--text-muted, #bbc4d0); font-size: 12px; }
.share-ui__record-info p { margin-top: 0; }
@media (max-width: 700px) {
  .share-ui__grid { grid-template-columns: minmax(0, 1fr); }
}
@media (prefers-reduced-motion: reduce), (update: slow) {
  .share-ui * { scroll-behavior: auto; }
}
`

const PREVIEW_PHASES = Object.freeze({
  idle: '未打开',
  starting: '正在请求准备预览',
  active: '本机预览可用',
  stopping: '正在请求停止预览',
  error: '预览状态异常',
  unavailable: '预览能力不可用',
})

const EXPORT_PHASES = Object.freeze({
  idle: '暂无记录',
  working: '生成中',
  ready: '已生成',
  saved: '已保存',
  error: '导出状态异常',
  unavailable: '导出能力不可用',
})

function makeElement(document, tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined && text !== null) node.textContent = String(text)
  return node
}

function capabilityInfo(capabilities, name) {
  const value = capabilities && capabilities[name]
  if (value === true) return { available: true, reason: '' }
  if (value && typeof value === 'object') {
    return { available: value.available === true, reason: typeof value.reason === 'string' ? value.reason : '' }
  }
  return { available: false, reason: '宿主尚未声明此能力。' }
}

function localHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return ''
  try {
    const url = new URL(value.trim(), globalThis.document && globalThis.document.baseURI ? globalThis.document.baseURI : undefined)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    const host = url.hostname.toLowerCase()
    const local = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost')
    return local ? url.href : ''
  } catch {
    return ''
  }
}

function appendField(document, parent, label, value, path = false) {
  if (value === undefined || value === null || value === '') return false
  const field = makeElement(document, 'div', path ? 'share-ui__field share-ui__field--path' : 'share-ui__field')
  field.appendChild(makeElement(document, 'span', '', label))
  field.appendChild(makeElement(document, 'div', 'share-ui__value', value))
  parent.appendChild(field)
  return true
}

function phaseText(phase, labels) {
  return labels[phase] || labels.idle
}

/**
 * 本机分享状态面板。远程/公网分享、访问口令、二维码和系统文件分享均不由此 UI 提供。
 * State: { capabilities: { localPreview, localExport }, workspace: { name, path },
 * preview: { phase, url, title, updatedAt, error }, export: { phase, fileName, path, sizeBytes, updatedAt, error } }.
 * Capabilities are booleans or { available, reason }. All buttons require the matching callback:
 * openPreview, copyPreviewLink(url), stopPreview, openExport(path).
 * @param {Element|ShadowRoot} root
 * @param {{state?: object, getState?: () => object, subscribe?: (listener: (state: object) => void) => (() => void), callbacks?: object}} context
 * @returns {() => void}
 */
export function mount(root, context = {}) {
  if (!root || typeof root.appendChild !== 'function') throw new TypeError('mount(root, context) requires a DOM root.')
  const document = root.ownerDocument || globalThis.document
  if (!document) throw new TypeError('A DOM document is required to mount share UI.')

  const callbacks = { ...context.callbacks }
  const local = typeof context.getLastSavedExport === 'function'
  const record = local && context.getLastSavedExport()
  const saved = record && typeof record.path === 'string' && record.path.trim() ? record : null
  const screens = local && context.getExportScreens?.()
  const currentId = local && context.getCurrentPreviewSource?.()?.id
  const screen = Array.isArray(screens) ? screens.find((item) => item.id === currentId) || screens[0] : null
  const navigation = typeof context.navigate === 'function'
  if (local) {
    if (navigation && (screen || (context.workspace && context.contextKey))) callbacks.openPreview = () => context.navigate(screen ? 'preview' : 'project')
    if (navigation && screen) callbacks.startExport = () => context.navigate('export')
    if (saved && /\.html$/iu.test(saved.path) && navigation && typeof context.onOpenPath === 'function') {
      callbacks.openExport = async () => {
        if (disposed || saved !== context.getLastSavedExport()) throw new Error('记录已变化，请返回重新查看。')
        if (await context.onOpenPath({ path: saved.path }) !== true) throw new Error('无法打开保存的网页。')
        if (!disposed) await context.navigate('preview')
      }
    }
  }
  let snapshot = local ? {
    capabilities: { localPreview: true, localExport: true },
    preview: screen ? { phase: 'active', title: screen.title } : { phase: 'idle' },
    export: saved ? { ...saved, phase: 'ready' } : { phase: 'idle' },
  } : typeof context.getState === 'function' ? context.getState() : context.state
  if (!snapshot || typeof snapshot !== 'object') snapshot = {}
  let pendingAction = ''
  let feedback = ''
  let feedbackTone = ''
  let disposed = false
  let unsubscribe = null

  const wrapper = makeElement(document, 'section', 'share-ui')
  wrapper.setAttribute('aria-label', '本机预览与导出状态')
  const style = makeElement(document, 'style', '', STYLE_TEXT)
  wrapper.appendChild(style)
  const shell = makeElement(document, 'div', 'share-ui__shell')
  wrapper.appendChild(shell)
  root.appendChild(wrapper)

  const setFeedback = (message, tone = '') => {
    feedback = message
    feedbackTone = tone
    const node = wrapper.querySelector('.share-ui__feedback')
    if (node) {
      node.textContent = message
      node.dataset.tone = tone
    }
  }

  const runAction = (name, args = []) => {
    const callback = callbacks[name]
    if (typeof callback !== 'function' || pendingAction || disposed) return
    pendingAction = name
    setFeedback(name === 'stopPreview' ? '正在停止预览…' : name === 'copyPreviewLink' ? '正在复制地址…' : '正在打开…')
    render()
    Promise.resolve()
      .then(() => disposed ? undefined : callback.apply(callbacks, args))
      .then((response) => {
        if (disposed) return
        if (response === false) throw new Error('操作未被接受，请稍后重试。')
        pendingAction = ''
        setFeedback(name === 'copyPreviewLink' ? '已请求复制预览地址。' : '已提交请求。')
        render()
      })
      .catch((error) => {
        if (disposed) return
        pendingAction = ''
        const detail = error && typeof error.message === 'string' ? error.message : String(error || '未知错误')
        setFeedback(`操作未完成：${detail}`, 'error')
        render()
      })
  }

  const button = (label, className, callbackName, args = [], disabled = false) => {
    const node = makeElement(document, 'button', `share-ui__button${className ? ` ${className}` : ''}`, label)
    node.type = 'button'
    node.dataset.action = callbackName
    node.disabled = !!disabled || typeof callbacks[callbackName] !== 'function' || !!pendingAction
    if (!node.disabled) node.addEventListener('click', () => runAction(callbackName, args))
    return node
  }

  const status = (parent, phase, labels) => {
    const node = makeElement(document, 'span', 'share-ui__status', phaseText(phase, labels))
    node.dataset.state = phase
    node.setAttribute('aria-live', 'polite')
    parent.appendChild(node)
  }

  const previewCard = (state, capability) => {
    const card = makeElement(document, 'article', 'share-ui__card')
    const head = makeElement(document, 'div', 'share-ui__card-head')
    const title = makeElement(document, 'div')
    title.appendChild(makeElement(document, 'h2', '', '当前预览'))
    head.appendChild(title)
    status(head, capability.available ? (state.phase || 'idle') : 'unavailable', PREVIEW_PHASES)
    card.appendChild(head)

    const body = makeElement(document, 'div', 'share-ui__body')
    if (!capability.available) {
      const unavailable = makeElement(document, 'p', 'share-ui__empty')
      unavailable.appendChild(makeElement(document, 'strong', '', '本机预览能力不可用'))
      unavailable.appendChild(document.createTextNode(capability.reason || '当前手机端宿主没有提供本机预览桥接。'))
      body.appendChild(unavailable)
    } else {
      const summary = makeElement(document, 'div', 'share-ui__summary')
      appendField(document, summary, '工作区', state.workspaceName || (snapshot.workspace && snapshot.workspace.name))
      appendField(document, summary, '预览名称', state.title)
      const url = state.phase === 'active' ? localHttpUrl(state.url) : ''
      if (local) {
        if (screen) {
          if (screen.width && screen.height) appendField(document, summary, '页面尺寸', `${screen.width} × ${screen.height}`)
          summary.appendChild(makeElement(document, 'p', 'share-ui__hint', '仅预览，不会保存文件。'))
        }
        else summary.appendChild(makeElement(document, 'p', 'share-ui__empty', '先从项目中选择要查看的网页。'))
      } else if (url) appendField(document, summary, '本机预览地址', url)
      else if (state.phase === 'active') {
        const unavailable = makeElement(document, 'p', 'share-ui__empty')
        unavailable.appendChild(makeElement(document, 'strong', '', '本机预览地址未提供'))
        unavailable.appendChild(document.createTextNode('不会把未确认的地址显示成可用预览。'))
        summary.appendChild(unavailable)
      } else if (state.phase === 'error' && state.error) {
        appendField(document, summary, '状态信息', state.error)
      } else {
        const idle = makeElement(document, 'p', 'share-ui__empty')
        idle.appendChild(makeElement(document, 'strong', '', '等待本机预览状态'))
        idle.appendChild(document.createTextNode('此面板不会自行开启监听或推断预览已运行。'))
        summary.appendChild(idle)
      }
      body.appendChild(summary)

      const actions = makeElement(document, 'div', 'share-ui__actions')
      if (local) {
        if (typeof callbacks.openPreview === 'function') actions.appendChild(button(screen ? '查看预览' : '去项目打开网页', !screen || !callbacks.startExport ? 'share-ui__button--primary' : '', 'openPreview'))
        if (screen && typeof callbacks.startExport === 'function') actions.appendChild(button('去导出', saved ? '' : 'share-ui__button--primary', 'startExport'))
      } else if (state.phase === 'active') {
        actions.appendChild(button('复制本机预览地址', '', 'copyPreviewLink', [url], !url))
        actions.appendChild(button('停止本机预览', 'share-ui__button--danger', 'stopPreview'))
      } else {
        actions.appendChild(button(state.phase === 'starting' ? '等待预览状态…' : '打开本机预览', 'share-ui__button--primary', 'openPreview', [], state.phase === 'starting' || state.phase === 'stopping'))
      }
      if (actions.childElementCount) body.appendChild(actions)
      if (!local && (!callbacks.openPreview || (state.phase === 'active' && !callbacks.stopPreview))) {
        body.appendChild(makeElement(document, 'p', 'share-ui__hint', '部分操作暂不可用，请回到项目中查看。'))
      }
    }
    card.appendChild(body)
    return card
  }

  const exportCard = (state, capability) => {
    const card = makeElement(document, 'article', 'share-ui__card')
    const head = makeElement(document, 'div', 'share-ui__card-head')
    const title = makeElement(document, 'div')
    title.appendChild(makeElement(document, 'h2', '', local ? '最近保存的文件' : '最近导出'))
    head.appendChild(title)
    const phase = local && saved ? 'saved' : state.phase || 'idle'
    status(head, capability.available ? phase : 'unavailable', EXPORT_PHASES)
    card.appendChild(head)

    const body = makeElement(document, 'div', 'share-ui__body')
    if (!capability.available) {
      const unavailable = makeElement(document, 'p', 'share-ui__empty')
      unavailable.appendChild(makeElement(document, 'strong', '', '本机导出信息不可用'))
      unavailable.appendChild(document.createTextNode(capability.reason || '当前手机端宿主没有提供导出信息桥接。'))
      body.appendChild(unavailable)
    } else {
      const summary = makeElement(document, 'div', 'share-ui__summary')
      appendField(document, summary, '工作区', snapshot.workspace && snapshot.workspace.name)
      appendField(document, summary, '导出文件', state.fileName)
      appendField(document, summary, '保存位置', state.path, true)
      if (typeof state.sizeBytes === 'number' && Number.isFinite(state.sizeBytes) && state.sizeBytes >= 0) {
        appendField(document, summary, '文件大小', `${(state.sizeBytes / 1024).toFixed(state.sizeBytes < 10240 ? 1 : 0)} KB`)
      }
      if (state.phase === 'error' && state.error) appendField(document, summary, '状态信息', state.error)
      if (!state.path && !state.fileName && !state.error) {
        const empty = makeElement(document, 'p', 'share-ui__empty')
        empty.appendChild(document.createTextNode(state.phase === 'working' ? '正在生成文件，尚未确认保存。' : state.phase === 'ready' ? '已生成，尚未收到保存位置。' : '在导出页生成文件，再点“保存文件”。保存成功后，位置会显示在这里。'))
        summary.appendChild(empty)
      }
      body.appendChild(summary)
      const actions = makeElement(document, 'div', 'share-ui__actions')
      if (state.path && callbacks.openExport) actions.appendChild(button(local ? '打开保存的网页' : '在本机打开导出项', 'share-ui__button--primary', 'openExport', [state.path], state.phase !== 'ready' && state.phase !== 'saved'))
      if (!callbacks.openExport && state.path) {
        body.appendChild(makeElement(document, 'p', 'share-ui__hint', '请在工作区文件列表中找到该文件。'))
      }
      if (actions.childElementCount) body.appendChild(actions)
    }
    card.appendChild(body)
    return card
  }

  function render() {
    if (disposed) return
    shell.replaceChildren()

    const feedbackNode = makeElement(document, 'p', 'share-ui__feedback', feedback)
    feedbackNode.setAttribute('role', 'status')
    feedbackNode.setAttribute('aria-live', 'polite')
    feedbackNode.dataset.tone = feedbackTone
    shell.appendChild(feedbackNode)

    const capabilities = snapshot.capabilities || {}
    const grid = makeElement(document, 'div', 'share-ui__grid')
    const preview = previewCard(snapshot.preview || {}, capabilityInfo(capabilities, 'localPreview'))
    const exported = exportCard(snapshot.export || {}, capabilityInfo(capabilities, 'localExport'))
    if (local && saved) grid.append(exported, preview)
    else grid.append(preview, exported)
    shell.appendChild(grid)
    if (local) {
      const info = makeElement(document, 'details', 'share-ui__record-info')
      info.appendChild(makeElement(document, 'summary', '', '为什么只显示一条保存记录？'))
      info.appendChild(makeElement(document, 'p', 'share-ui__hint', '这里只记本次打开工作区后最后一次保存的导出文件。切换工作区会清空记录，不会删除项目中的文件。'))
      shell.appendChild(info)
    }
  }

  render()
  if (!local && typeof context.subscribe === 'function') {
    const result = context.subscribe((next) => {
      if (!next || typeof next !== 'object' || disposed) return
      snapshot = next
      render()
    })
    if (typeof result === 'function') unsubscribe = result
  }

  return () => {
    if (disposed) return
    disposed = true
    if (unsubscribe) unsubscribe()
    wrapper.remove()
  }
}
