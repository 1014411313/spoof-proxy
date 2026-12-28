import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { createBrowserWorkbench } from '../src/ui/browser-workbench.mjs'
import { buildLivePage } from '../src/browser/live.mjs'
import { packageWorkspacePreview } from '../src/preview-runtime/index.mjs'

const path = '/workspace/site/index.html'
const other = '/workspace/site/购买流程.html'
const { srcdoc } = await packageWorkspacePreview({ root: '/workspace/site', entry: 'index.html', html: '<p>测试页面</p>' })
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const live = await buildLivePage({
  path, resolvePath: file => file,
  operation: async () => ({ content: '<html lang="zh"><body><button>试用</button><script>document.title="试用"</script></body></html>' }),
})
const flush = () => new Promise(resolve => setImmediate(resolve))

function pendingStep() {
  let start, finish
  const started = new Promise(resolve => { start = resolve })
  const result = new Promise(resolve => { finish = resolve })
  return { started, finish, run(...args) { start(args); return result } }
}

function setup(t, overrides = {}) {
  const calls = [], notices = [], current = [], nodes = new Map()
  const win = Object.assign(new EventTarget(), { CustomEvent })
  win.addEventListener('studio:current', event => current.push(event.detail))
  const element = id => Object.assign(new EventTarget(), {
    dataset: {}, hidden: id.startsWith('live-'), inert: id === 'app', isConnected: true,
    hasAttribute(key) { return Object.hasOwn(this, key) },
    setAttribute(key, value) { this[key] = value },
    removeAttribute(key) { delete this[key] },
    cloneNode() {
      const next = element(id)
      next.isConnected = false
      if (this.hasAttribute('srcdoc')) next.srcdoc = this.srcdoc
      return next
    },
    replaceWith(next) {
      assert.equal(this, nodes.get(id))
      assert.equal(next.isConnected, false)
      assert.equal(next.hidden, !next.srcdoc)
      this.isConnected = false
      next.isConnected = true
      nodes.set(id, next)
    },
    focus() { doc.activeElement = this },
    click() { this.dispatchEvent(new Event('click')) },
  })
  const byId = id => {
    if (!nodes.has(id)) nodes.set(id, element(id))
    return nodes.get(id)
  }
  Object.defineProperty(byId('stage-status'), 'textContent', {
    get() { return this.firstChild?.data ?? '' },
    set(data) { this.firstChild = data ? { data } : null },
  })
  const doc = { getElementById: byId, activeElement: byId('open') }
  let source = { url: path, id: 'first', title: '首页' }
  const screens = [{ id: 'first', path, html: srcdoc }, { id: 'other', path: other, html: srcdoc }]
  const bridge = {
    onTool(callback) { bridge.tool = callback; return () => { bridge.tool = null } },
    async request(command, args) {
      calls.push([command, args])
      return command === 'live' ? { path, ...live, skipped: 2 } : true
    },
  }
  const workbench = createBrowserWorkbench({
    window: win, document: doc, browser: bridge,
    getCurrentPreviewSource: () => source,
    makeWorkbenchContext: () => ({ workspace: '/workspace', getCurrentPreviewSource: () => source }),
    getScreens: () => screens,
    open: async (file, siblings) => { calls.push(['open', file, siblings]); return true },
    navigate: async panel => { calls.push(['navigate', panel]); return true },
    select: id => { calls.push(['select', id]); return true },
    setPicking: active => { calls.push(['pick', active]); return true },
    onRefresh: detail => { calls.push(['refresh', detail.path]); return true },
    renderSnapshot: async () => png,
    notify(...args) {
      notices.push(args)
      byId('stage-status').textContent = args[0]
    },
    ...overrides,
  })
  t.after(() => workbench.destroy())
  async function action(command, args = {}) {
    win.dispatchEvent(new CustomEvent('studio:action', { detail: { command, ...args } }))
    await flush()
  }
  return { workbench, win, doc, bridge, byId, calls, notices, current, action, screens, setSource: page => { source = page } }
}

test('浏览器只挂载单画布并把点选交给同一实例，插件宿主仍使用原工作台', async () => {
  for (const browser of [false, true]) {
    const picks = []
    let bridge, ready = false
    const ui = { setPicking(active) { picks.push(active); return ready } }
    const { document, host, imports, mounts } = await bootPage({
      browser, ui,
      createBrowserWorkbench(options) { bridge = options; return { close() {} } },
    })
    assert.deepEqual(imports.sort(), browser ? ['browser-workbench', 'studio'] : ['index'])
    assert.equal(mounts.length, 1)
    const { root, context, onClose } = mounts[0]
    assert.equal(root, document.getElementById('workbench-mount'))
    assert.equal(document.getElementById('workbench-view').dataset.ready, 'true')
    assert.equal(context.workspace, host.workspace)
    assert.equal(context.contextKey, host.contextKey)
    assert.equal(typeof context.onOpenPath, 'function')
    assert.equal(typeof onClose, 'function')
    if (!browser) {
      assert.equal(bridge, undefined)
      continue
    }
    assert.equal(bridge.getStudio(), ui)
    assert.equal(bridge.setPicking(true), false)
    ready = true
    assert.equal(bridge.setPicking(true), true)
    assert.equal(bridge.setPicking(false), true)
    assert.deepEqual(picks, [true, true, false])
    assert.equal(mounts.length, 1)
  }
})

test('不在插件模式启用浏览器工作台，两个 iframe 只允许脚本，试用不接入编辑消息', async () => {
  assert.equal(createBrowserWorkbench({}), null)
  const html = await readFile(new URL('../src/pages/studio.html', import.meta.url), 'utf8')
  const frames = [...html.matchAll(/<iframe\b[^>]*>/gu)].map(match => match[0])
  assert.equal(frames.length, 2)
  for (const frame of frames) assert.match(frame, /sandbox="allow-scripts" referrerpolicy="no-referrer"/u)
  assert.match(html, /event\.source === frame\.contentWindow\) acceptFrameMessage\(event\);\s*else if \(event\.source === window\.parent\) acceptHostMessage\(event\)/u)
})

test('仅发布当前安全页元数据，切换页面清除试用入口，释放监听和工具回调', async t => {
  const { workbench, byId, current, setSource, win, bridge, calls, action } = setup(t)
  assert.deepEqual(current, [{ path, title: '首页', paths: [path, other], screenId: 'first' }])
  assert.equal(byId('preview-live').hidden, false)
  assert.deepEqual(calls, [])
  setSource(null)
  workbench.clearSource()
  assert.equal(current.at(-1), null)
  assert.equal(byId('preview-live').hidden, true)
  assert.equal(getEventListeners(win, 'studio:action').length, 1)
  workbench.destroy()
  assert.equal(getEventListeners(win, 'studio:action').length, 0)
  assert.equal(bridge.tool, null)
  byId('preview-live').click()
  await action('open', { path })
  assert.deepEqual(calls, [])
})

test('页面操作从安全预览进入点选，AI 转到现有面板，刷新保留请求目标', async t => {
  const { calls, action, notices } = setup(t)
  await action('open', { path, siblings: [other] })
  await action('pick')
  await action('ai')
  await action('refresh', { path })
  await action('unknown')
  assert.deepEqual(calls, [
    ['open', path, [other]], ['navigate', 'preview'], ['navigate', 'preview'],
    ['pick', true], ['navigate', 'agent'], ['refresh', path],
  ])
  assert.deepEqual(notices, [])
})

test('拒绝工作区外、非网页和越界的分组，静态降级不能点选时显示原因', async t => {
  const { calls, action, notices } = setup(t, { setPicking: () => false })
  for (const file of ['/workspace2/other.html', '/workspace/../index.html', '/workspace/x.css', 'https://invalid.test/x.html']) {
    await action('open', { path: file })
  }
  await action('open', { path, siblings: ['/another/a.html'] })
  assert.equal(notices.length, 5)
  assert.deepEqual(calls, [])
  await action('pick')
  assert.match(notices.at(-1)[0], /不能点选/u)
})

test('已打开的网页在隐藏和等待恢复时只提示，恢复后需重新点击试用', async t => {
  let context = {}
  const { workbench, byId, doc, notices, calls, setSource } = setup(t, { getPreviewContext: () => context })
  const button = byId('preview-live')
  const status = byId('stage-status')
  const original = '已打开页面 · 这页的部分内容或操作在预览时受限'
  status.textContent = original
  const reminder = ['请切回浏览器工作台，等待页面恢复后再试用。', 'error']
  doc.hidden = true
  setSource(null)
  button.click()
  assert.deepEqual(notices, [reminder])
  workbench.previewContextChanged(context)
  assert.equal(status.textContent, reminder[0])
  doc.hidden = false
  context = null
  workbench.previewContextChanged(false)
  assert.equal(status.textContent, reminder[0])
  button.click()
  assert.deepEqual(notices, [reminder, reminder])
  assert.equal(workbench.isLive(), false)
  setSource({ id: 'first', url: path })
  context = {}
  workbench.previewContextChanged({})
  assert.equal(status.textContent, reminder[0])
  workbench.previewContextChanged(context)
  await flush()
  assert.equal(status.textContent, original)
  assert.deepEqual(calls, [])
  assert.equal(byId('live-frame').srcdoc, undefined)
  button.click()
  await flush()
  assert.deepEqual(calls, [['live', { path }]])
  assert.equal(byId('live-message').dataset.state, 'ready')
  byId('live-back').click()
  assert.equal(status.textContent, original)
})

test('恢复时保留后写入的错误、状态和另一次同文提示', async t => {
  const { workbench, byId, doc, action, calls } = setup(t)
  const status = byId('stage-status')
  for (const next of ['无法切换页面状态，请重试。', '预览已刷新。', '请切回浏览器工作台，等待页面恢复后再试用。']) {
    status.textContent = '安全预览就绪'
    doc.hidden = true
    await action('live')
    status.textContent = '正在刷新'
    status.textContent = next
    const updated = status.firstChild
    doc.hidden = false
    workbench.previewContextChanged(true)
    assert.equal(status.textContent, next)
    assert.equal(status.firstChild, updated)
  }
  assert.deepEqual(calls, [])
})

test('隐藏时即使来源仍可读也不启动试用，未打开网页仍提示先打开', async t => {
  const { workbench, doc, action, calls, notices, setSource } = setup(t)
  doc.hidden = true
  await action('live')
  assert.deepEqual(notices, [['请切回浏览器工作台，等待页面恢复后再试用。', 'error']])
  setSource(null)
  workbench.clearSource()
  await action('live')
  assert.deepEqual(notices.at(-1), ['请先打开一个网页，再试用本地脚本。', 'error'])
  assert.deepEqual(calls, [])
})

test('只在主动试用时执行真实生成器的独立文档，刷新、返回、退出不销毁安全预览', async t => {
  const { calls, action, byId, doc, workbench } = setup(t)
  const initial = byId('live-frame')
  await action('live')
  const frame = byId('live-frame')
  assert.notEqual(frame, initial)
  assert.equal(initial.isConnected, false)
  assert.equal(frame.srcdoc, live.srcdoc)
  assert.equal(frame.sandbox, 'allow-scripts')
  assert.equal(frame.hidden, false)
  assert.equal(byId('workbench-view').inert, true)
  assert.equal(doc.activeElement, byId('live-back'))
  assert.match(byId('live-message').textContent, /跳过 2/u)
  byId('live-refresh').focus()
  byId('live-refresh').click()
  assert.equal(doc.activeElement, byId('live-back'))
  assert.equal(frame.isConnected, false)
  assert.equal(byId('live-frame').srcdoc, undefined)
  await flush()
  const refreshed = byId('live-frame')
  assert.notEqual(refreshed, frame)
  assert.equal(refreshed.srcdoc, live.srcdoc)
  assert.equal(getEventListeners(frame, 'error').length, 0)
  refreshed.dispatchEvent(new Event('error'))
  assert.equal(byId('live-message').dataset.state, 'error')
  assert.deepEqual(calls, [['live', { path }], ['live', { path }]])
  byId('live-back').click()
  assert.equal(doc.activeElement, byId('open'))
  assert.equal(byId('workbench-view').inert, false)
  assert.equal(byId('app').inert, true)
  assert.equal(refreshed.isConnected, false)
  assert.equal(getEventListeners(refreshed, 'error').length, 0)
  assert.equal(byId('live-frame').srcdoc, undefined)
  byId('preview-live').click()
  await flush()
  assert.equal(workbench.isLive(), true)
  byId('live-exit').click()
  assert.equal(workbench.close(), false)
  assert.equal(byId('live-frame').hidden, true)
})

test('拒绝路径和 CSP 不符的试用，退出后迟到结果不可复活', async t => {
  const { workbench, action, byId, bridge } = setup(t)
  for (const result of [
    { ...live, path: other }, { path, srcdoc: '<p>缺少策略</p>' },
    { path, srcdoc: live.srcdoc.replace("connect-src 'none'", "connect-src 'self'") },
    { path, srcdoc: '<body>' + live.srcdoc },
  ]) {
    bridge.request = async () => result
    await action('live')
    assert.equal(byId('live-message').dataset.state, 'error')
    assert.equal(byId('live-frame').srcdoc, undefined)
  }
  let finish
  bridge.request = () => new Promise(resolve => { finish = resolve })
  await action('live')
  assert.equal(byId('live-refresh').disabled, true)
  assert.equal(workbench.close(), true)
  finish({ path, ...live })
  await flush()
  assert.equal(byId('live-frame').srcdoc, undefined)
  assert.equal(workbench.isLive(), false)
})

test('对照窗只接收当前安全页的 PNG，切换时取消未完成快照', async t => {
  let finish, pending
  const { workbench, calls, action } = setup(t, {
    renderSnapshot(id, signal) {
      assert.equal(id, 'first')
      if (!calls.length) return png
      pending = signal
      return new Promise(resolve => { finish = resolve })
    },
  })
  await action('snapshot')
  await action('snapshot')
  workbench.clearSource()
  assert.equal(pending.aborted, true)
  finish(png)
  await flush()
  assert.deepEqual(calls, [['snapshot', { path, image: png }]])
})

test('浮窗请求新版时先刷新过期画布；编辑、AI 跟踪和路径不匹配时不打断', async t => {
  const state = { source: { id: 'first', url: path }, fingerprint: 'a'.repeat(32) }
  const fingerprint = 'b'.repeat(32)
  const studio = { studioState: () => state }
  const { action, bridge, calls, doc } = setup(t, {
    getStudio: () => studio, getDockMap: () => ({ fingerprint: state.fingerprint }),
  })
  bridge.state = { connected: true, dock: true }
  const sync = () => action('snapshot', { path, fingerprint })
  await action('snapshot', { path: other, fingerprint })
  state.dirty = true
  await sync()
  state.dirty = false
  state.trackingAI = true
  await sync()
  state.trackingAI = false
  doc.hidden = true
  await sync()
  doc.hidden = false
  assert.equal(calls.some(([type]) => type === 'snapshot' || type === 'refresh'), false)
  await sync()
  assert.deepEqual(calls.at(-1), ['refresh', path])
  state.fingerprint = fingerprint
  await sync()
  assert.deepEqual(calls.at(-1), ['snapshot', { path, image: png, map: { fingerprint } }])
})

test('预览暂停或恢复中收到截图命令静默返回，恢复后正常回传', async t => {
  let ready = true
  const { action, calls, notices, setSource } = setup(t, { getPreviewContext: () => ready })
  ready = false
  setSource(null)
  await action('snapshot')
  assert.deepEqual(notices, [])
  assert.deepEqual(calls, [])
  ready = true
  setSource({ url: path, id: 'first', title: '首页' })
  await action('snapshot')
  assert.deepEqual(calls, [['snapshot', { path, image: png }]])
  assert.deepEqual(notices, [])
})

test('大图等比例缩小后再送对照窗，临时画布释放', async t => {
  const { action, doc, calls } = setup(t, { renderSnapshot: () => png + 'A'.repeat(524288) })
  const dimensions = []
  const canvas = {
    getContext: () => ({ drawImage: (...args) => dimensions.push(args.slice(-2)) }),
    toDataURL: () => png,
  }
  doc.createElement = tag => tag === 'canvas' ? canvas : { naturalWidth: 500, naturalHeight: 1000, decode() {}, removeAttribute() {} }
  await action('snapshot')
  assert.deepEqual(dimensions, [[400, 800]])
  assert.deepEqual(calls, [['snapshot', { path, image: png }]])
  assert.equal(canvas.width + canvas.height, 0)
})

test('工具模块加载期间取消，不读取上下文或触发页面导航', async t => {
  let reads = 0
  const { bridge, calls } = setup(t, { makeWorkbenchContext: () => { reads += 1; return { workspace: '/workspace' } } })
  const controller = new AbortController()
  const opening = bridge.tool('preview_page', { target: other }, controller.signal)
  controller.abort()
  await assert.rejects(opening, /已取消/u)
  assert.equal(reads, 0)
  assert.deepEqual(calls, [])
})

test('浏览器工具复用已打开的屏，目录目标交给安全预览打开，不允许工具调用试用', async t => {
  const { bridge, calls, screens } = setup(t)
  const preview = await bridge.tool('preview_page', { target: other })
  assert.match(preview.text, /购买流程/u)
  screens.splice(0)
  const newTarget = '/workspace/new-project'
  const opened = setup(t, {
    makeWorkbenchContext: () => ({
      workspace: '/workspace',
      aicode: { invoke: async () => ({
        ok: true, kind: 'aicode-preview', status: 'ready', sanitized: true,
        source: { kind: 'file', url: `${newTarget}/index.html` }, srcdoc,
      }) },
    }),
    open: async file => {
      calls.push(['open', file])
      screens.push({ id: 'next', path: file, html: srcdoc })
      return true
    },
    getScreens: () => screens,
  })
  const result = await opened.bridge.tool('preview_page', { target: newTarget })
  assert.match(result.text, /new-project\/index.html/u)
  assert.deepEqual(calls, [['select', 'other'], ['navigate', 'preview'], ['open', `${newTarget}/index.html`]])
  assert.deepEqual(opened.calls, [['navigate', 'preview']])
  await assert.rejects(bridge.tool('live', { path }), /不支持/u)
})

async function bootPage({ browser = true, createBrowserWorkbench, ui = { dispose() {} } }) {
  const html = await readFile(new URL('../src/pages/studio.html', import.meta.url), 'utf8')
  const script = /<script>\s*([\s\S]*?void loadContext\(\)\.then[\s\S]*?)<\/script>/u.exec(html)[1]
  const elements = new Map()
  const element = () => Object.assign(new EventTarget(), {
    dataset: {}, style: {}, value: '', hidden: true,
    hasAttribute: () => false, querySelectorAll: () => [], querySelector: () => null,
    append() {}, replaceChildren() {}, setAttribute() {}, removeAttribute() {}, focus() {},
  })
  const document = Object.assign(element(), {
    hidden: false, documentElement: element(), body: element(), createElement: element,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element())
      return elements.get(id)
    },
  })
  let lifecycle
  const host = { workspace: '/workspace', contextKey: 'one', visible: true }
  const window = Object.assign(new EventTarget(), {
    location: {}, aicode: {
      context: async () => host,
      events: { on(fn) { lifecycle = fn } },
    },
  })
  if (browser) window.aicode.browser = { request() {} }
  window.parent = window
  const imports = [], mounts = []
  function loadUi(name) {
    imports.push(name)
    if (name === 'browser-workbench') return { createBrowserWorkbench }
    return { mount(root, options) { mounts.push({ root, ...options }); return ui } }
  }
  const code = script.replace(/import\('\.\.\/ui\/(index|studio|browser-workbench)\.mjs'\)/gu, "loadUi('$1')")
  runInNewContext(code, { window, document, loadUi, TextEncoder })
  await flush()
  return { window, document, host, lifecycle, imports, mounts }
}

test('预览任务跨隐藏或抢在恢复校验之前到达，只有最新的可见上下文能唤醒一次', async t => {
  let page, resume
  const { window, document, host, lifecycle } = await bootPage({
    createBrowserWorkbench({ getPreviewContext, makeWorkbenchContext }) {
      page = setup(t, { getPreviewContext, makeWorkbenchContext })
      return page.workbench
    },
  })
  const emit = reason => {
    document.hidden = reason === 'hidden'
    lifecycle({ name: 'ui.lifecycle', payload: { reason } })
  }
  window.aicode.context = () => new Promise(resolve => { resume = resolve })
  emit('hidden')
  const pending = page.bridge.tool('preview_page', { target: other })
  await flush()
  emit('resumed')
  emit('hidden')
  resume(host)
  await flush()
  assert.deepEqual(page.calls, [])
  emit('resumed')
  resume(host)
  await pending
  assert.deepEqual(page.calls, [['select', 'other'], ['navigate', 'preview']])
  emit('hidden')
  emit('resumed')
  const early = page.bridge.tool('preview_page', { target: path })
  await flush()
  assert.equal(page.calls.length, 2)
  resume(host)
  await early
  assert.deepEqual(page.calls.slice(2), [['select', 'first'], ['navigate', 'preview']])
  emit('hidden')
  const stale = page.bridge.tool('preview_page', { target: path })
  lifecycle({ name: 'ui.lifecycle', payload: { reason: 'contextChanged', visible: false } })
  await assert.rejects(stale, /取消/u)
  assert.equal(page.calls.length, 4)
})

test('等待就绪期间取消、销毁、超时或恢复失败都释放监听，晚到的就绪通知不会打开旧目标', async t => {
  for (const stop of ['abort', 'destroy', 'timeout', 'failed']) {
    let context = null
    const { bridge, workbench, calls } = setup(t, { getPreviewContext: () => context })
    const controller = new AbortController()
    const deadline = Date.now() + (stop === 'timeout' ? 15 : 5000)
    const rejected = assert.rejects(bridge.tool('preview_page', { target: path }, controller.signal, deadline), /取消|超时|失效/u)
    await flush()
    if (stop === 'abort') controller.abort()
    if (stop === 'destroy') workbench.destroy()
    if (stop === 'failed') workbench.previewContextChanged(false)
    await rejected
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
    context = {}
    workbench.previewContextChanged(context)
    await flush()
    assert.deepEqual(calls, [])
  }
})

test('选屏中止、销毁、换区或超时时，立即通知清理暂存画面，迟到确认不能导航', async t => {
  for (const stop of ['abort', 'destroy', 'context', 'timeout']) {
    const selection = pendingStep()
    const { bridge, workbench, calls } = setup(t, { select: selection.run })
    const controller = new AbortController()
    let expire
    if (stop === 'timeout') t.mock.method(globalThis, 'setTimeout', callback => { expire = callback }, { times: 1 })
    const rejected = assert.rejects(bridge.tool('preview_page', { target: other }, controller.signal), /取消|超时/u)
    const [id, isCurrent, signal] = await selection.started
    assert.equal(id, 'other')
    assert.notEqual(signal, controller.signal)
    assert.equal(signal.aborted, false)
    if (stop === 'abort') controller.abort()
    if (stop === 'destroy') workbench.destroy()
    if (stop === 'context') workbench.previewContextChanged({})
    if (stop === 'timeout') expire()
    assert.equal(signal.aborted, true)
    assert.equal(isCurrent(), false)
    await rejected
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
    selection.finish(true)
    await flush()
    assert.deepEqual(calls, [])
  }
})

test('后台时钟越过绝对截止，即使取消定时器尚未执行，也不再选屏或导航', async t => {
  let now = Date.now(), context = null
  const selection = pendingStep()
  t.mock.method(Date, 'now', () => now)
  const { bridge, workbench, calls } = setup(t, {
    getPreviewContext: () => context,
    select: selection.run,
  })
  const pending = bridge.tool('preview_page', { target: other }, undefined, now + 1000)
  await flush()
  now += 1000
  context = {}
  workbench.previewContextChanged(context)
  await assert.rejects(pending)
  const selecting = bridge.tool('preview_page', { target: path }, undefined, now + 1000)
  const [id, isCurrent] = await selection.started
  assert.equal(id, 'first')
  assert.equal(isCurrent(), true)
  now += 1000
  assert.equal(isCurrent(), false)
  selection.finish(true)
  await assert.rejects(selecting)
  assert.deepEqual(calls, [])
})

test('目录解析或打开中止后，迟到的安全快照不再打开或导航', async t => {
  const lookup = pendingStep(), display = pendingStep()
  const target = '/workspace/new'
  const { bridge, calls } = setup(t, {
    makeWorkbenchContext: () => ({ workspace: '/workspace', aicode: { invoke: lookup.run } }),
    open: (...args) => { calls.push(['open', args[0]]); return display.run(...args) },
  })
  const resolving = new AbortController()
  const directory = bridge.tool('preview_page', { target }, resolving.signal)
  await lookup.started
  resolving.abort()
  await assert.rejects(directory, /取消/u)
  lookup.finish({ ok: true, kind: 'aicode-preview', status: 'ready', sanitized: true, source: { kind: 'file', url: `${target}/index.html` }, srcdoc })
  await flush()
  assert.deepEqual(calls, [])
  const controller = new AbortController()
  const opening = bridge.tool('preview_page', { target: `${target}/index.html` }, controller.signal)
  const [, , isCurrent, signal] = await display.started
  assert.equal(isCurrent(), true)
  assert.notEqual(signal, controller.signal)
  assert.equal(signal.aborted, false)
  controller.abort()
  assert.equal(isCurrent(), false)
  assert.equal(signal.aborted, true)
  await assert.rejects(opening, /取消/u)
  display.finish(true)
  await flush()
  assert.deepEqual(calls, [['open', `${target}/index.html`]])
})
