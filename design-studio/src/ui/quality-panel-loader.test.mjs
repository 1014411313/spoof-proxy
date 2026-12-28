import assert from 'node:assert/strict'
import test from 'node:test'

import { packageWorkspacePreview } from '../preview-runtime/index.mjs'
import { checkStaticQuality } from '../quality/index.mjs'
import { createQualityPanelLoader } from './quality-panel-loader.mjs'
import { createDesignStore } from './design-store.mjs'

const bridge = '<script data-aicode-preview-bridge>window.__AICODE_PREVIEW_CONFIG__={};</script>'

function safePreview(srcdoc) {
  return { kind: 'aicode-preview', sanitized: true, srcdoc }
}

async function mountWithContext(context, ownerDocument) {
  let received
  const loader = await createQualityPanelLoader({
    loadModule: async () => ({
      mount(_root, nextContext) {
        received = nextContext
        return () => {}
      },
    }),
  })()
  const cleanup = loader.mount({ ownerDocument }, context)
  return { context: received, cleanup }
}

test('loader defaults to the quality UI module and rejects a missing mount export', async () => {
  assert.match(createQualityPanelLoader.toString(), /loadModule\s*=\s*loadQualityPanel/)
  await assert.rejects(
    createQualityPanelLoader({ loadModule: async () => ({}) })(),
    /quality-ui mount export/,
  )
})

test('runs the real static checker against the current preview snapshot and excludes the runtime bridge', async () => {
  const srcdoc = `<meta name="dsh-design" content="app"><style>.page{width:100%}</style>${bridge}<main>Dashboard</main>`
  const baseline = checkStaticQuality({ files: { 'home.html': '<meta name="dsh-design" content="app"><style>.page{width:100%}</style><main>Dashboard</main>' } })
  const { context } = await mountWithContext({
    workspace: '/work/demo',
    getCurrentPreviewSource() { return { kind: 'file', url: '/work/demo/home.html' } },
    getCurrentPreviewHtml() { return srcdoc },
    screens: [{ id: 'home', title: '首页', width: 390, height: 844, status: 'ready', preview: safePreview(srcdoc) }],
  })

  assert.deepEqual(context.report.staticFindings, baseline.findings)
  assert.equal(context.report.staticSummary.total, baseline.summary.total)
  assert.equal(context.report.snapshotStatic.available, true)
  assert.equal(context.report.snapshotStatic.checkedSnapshots, 1)
  assert.match(context.report.snapshotStatic.message, /静态文本检查/)
  assert.match(context.report.snapshotStatic.message, /不代表浏览器渲染/)
  assert.match(context.report.snapshotStatic.message, /运行时桥脚本已排除/)
  assert.ok(context.report.staticFindings.some((finding) => finding.code === 'mobile-viewport-missing'))
  assert.ok(context.report.issues.every((issue) => issue.type === '快照静态检查'))
  assert.ok(context.report.issues.every((issue) => issue.staticSnapshot === true))
})

test('checks real screen preview data when no current preview source is available', async () => {
  const srcdoc = `<meta name="dsh-design" content="app"><p>Dashboard</p>${bridge}`
  const { context } = await mountWithContext({
    screens: [{ id: 'overview', title: '总览', width: 390, height: 844, status: 'ready', preview: safePreview(srcdoc) }],
  })

  assert.equal(context.report.snapshotStatic.available, true)
  assert.equal(context.report.snapshotStatic.sourceAvailable, false)
  assert.equal(context.report.snapshotStatic.checkedSnapshots, 1)
  assert.ok(context.report.staticFindings.some((finding) => finding.code === 'mobile-viewport-missing'))
  assert.ok(context.report.issues.every((issue) => issue.screen === '总览'))
})

test('does not report bridge scripts or rewritten internal data resources as design issues', async () => {
  const srcdoc = `<meta name="dsh-design" content="web"><link rel="stylesheet" href="data:text/css;base64,Ym9keXtiYWNrZ3JvdW5kOnJlZH0="><style>.hero{background-image:url("data:image/png;base64,aGVsbG8=")}</style><img src="data:image/png;base64,aGVsbG8=" alt="Hero">${bridge}<main>Dashboard</main>`
  const { context } = await mountWithContext({
    getCurrentPreviewSource() { return { kind: 'file', url: '/work/demo/index.html' } },
    getCurrentPreviewHtml() { return srcdoc },
  })

  assert.equal(context.report.snapshotStatic.available, true)
  assert.equal(context.report.staticFindings.some((finding) => finding.code === 'design-script-forbidden'), false)
  assert.equal(context.report.staticFindings.some((finding) => finding.code === 'external-resource'), false)
  assert.equal(context.report.staticFindings.some((finding) => finding.code === 'resource-missing'), false)
  assert.equal(context.report.staticFindings.some((finding) => finding.code === 'image-missing-marker'), false)
})

test('shows an unavailable snapshot result instead of claiming that no issues were found', async () => {
  const { context } = await mountWithContext({ screens: [] })

  assert.equal(context.report.snapshotStatic.available, false)
  assert.equal(context.report.snapshotStatic.checkedFiles, 0)
  assert.equal(context.report.issues.length, 0)
  assert.match(context.report.snapshotStatic.message, /项目/)
  assert.match(context.report.snapshotStatic.message, /打开 HTML 文件或生成安全预览/)
  assert.equal(context.report.measurement.complete, false)
  assert.equal(context.report.browserCheck.status, 'not-run')
})

test('keeps explicit external reports, callbacks, and refreshes a snapshot on recheck', async () => {
  const calls = []
  let srcdoc = '<meta name="dsh-design" content="app"><p>Dashboard</p>'
  const external = { issues: [{ id: 'upstream-1', severity: 'high', title: '外部报告问题' }], status: 'complete' }
  const locate = () => 'located'
  const { context } = await mountWithContext({
    report: external,
    onLocateIssue: locate,
    async onRecheck(payload) {
      calls.push(payload)
      return { issues: [{ id: 'upstream-2', severity: 'low', title: '复查问题' }] }
    },
    getCurrentPreviewSource() { return { kind: 'file', url: '/work/demo/home.html' } },
    getCurrentPreviewHtml() { return srcdoc },
  })

  assert.ok(context.report.issues.some((issue) => issue.id === 'upstream-1'))
  assert.equal(context.onLocateIssue, locate)
  assert.equal(typeof context.onRecheck, 'function')
  assert.ok(context.report.issues.some((issue) => issue.staticSnapshot))
  srcdoc = '<meta name="dsh-design" content="app"><meta name="viewport" content="width=device-width,initial-scale=1"><p>Dashboard</p>'
  const next = await context.onRecheck({ action: 'recheck' })
  assert.equal(calls.length, 1)
  assert.ok(next.issues.some((issue) => issue.id === 'upstream-2'))
  assert.equal(next.issues.some((issue) => issue.staticSnapshot && issue.code === 'mobile-viewport-missing'), false)
  assert.equal(next.snapshotStatic.checkedSnapshots, 1)
})

test('preserves reports supplied through the existing state context shape', async () => {
  const external = { issues: [{ id: 'state-1', severity: 'high', title: '已有状态报告' }], status: 'partial' }
  const { context } = await mountWithContext({
    data: { qualityReport: external },
    screens: [],
  })

  assert.ok(context.report.issues.some((issue) => issue.id === 'state-1'))
  assert.equal(context.report.snapshotStatic.available, false)
})

test('preserves explicit result subscriptions while rerunning static snapshot checks', async () => {
  let listener
  const seen = []
  let srcdoc = '<meta name="dsh-design" content="app"><p>Dashboard</p>'
  const { context } = await mountWithContext({
    getCurrentPreviewSource() { return { kind: 'file', url: '/work/demo/home.html' } },
    getCurrentPreviewHtml() { return srcdoc },
    subscribe(callback) { listener = callback; return () => {} },
  })

  context.subscribe((next) => seen.push(next))
  srcdoc = '<meta name="dsh-design" content="app"><meta name="viewport" content="width=device-width,initial-scale=1"><p>Dashboard</p>'
  listener({ issues: [{ id: 'stream-1', title: '订阅报告', severity: 'info' }] })

  assert.equal(seen.length, 1)
  assert.ok(seen[0].issues.some((issue) => issue.id === 'stream-1'))
  assert.equal(seen[0].issues.some((issue) => issue.code === 'mobile-viewport-missing'), false)
  assert.equal(seen[0].snapshotStatic.checkedSnapshots, 1)
})

function fakeHost() {
  const frames = []
  const listeners = new Set()
  const document = {
    body: { appendChild(frame) { frames.push(frame) } },
    defaultView: {
      crypto: globalThis.crypto,
      addEventListener(name, fn) { if (name === 'message') listeners.add(fn) },
      removeEventListener(name, fn) { if (name === 'message') listeners.delete(fn) },
    },
    createElement() {
      return {
        sandbox: '', srcdoc: '', contentWindow: {}, style: {},
        getBoundingClientRect() {},
        setAttribute(name, value) { this[name] = value },
        remove() { this.removed = true },
      }
    },
  }
  function deliver(frame, changes = {}, origin = 'null', source = frame.contentWindow) {
    const requestId = frame.srcdoc.match(/\)\('([a-f0-9]{32})'\)<\/script>/)[1]
    const data = { type: 'aicode:quality-layout', requestId, width: 360, height: 740, scrollWidth: 388,
      limited: false, findings: [{ code: 'horizontal-overflow', selector: 'html', evidence: '文档宽 388px' }], ...changes }
    for (const listener of listeners) listener({ data, origin, source })
  }
  return { document, frames, listeners, deliver }
}

async function layoutFixture(label = '首页') {
  const { srcdoc } = await packageWorkspacePreview({
    html: `<html><head><meta name="dsh-design" content="app"></head><body><button>${label}</button></body></html>`,
    root: '/workspace/fixture', entry: 'index.html', requestId: 'layout-test',
  })
  return { id: 'a', title: '首页', width: 360, height: 740, preview: safePreview(srcdoc) }
}

test('逐屏隔离测量相同 HTML 的不同高度；核对来源、请求、尺寸和来源报告', async (t) => {
  const screen = await layoutFixture()
  const host = fakeHost()
  const { context, cleanup } = await mountWithContext({
    screens: [screen, { ...screen, id: 'b', height: 820 }],
    report: { issues: [{ id: 'keep', title: '外部报告' }] },
  }, host.document)
  t.after(cleanup)
  assert.equal(context.report.snapshotStatic.checkedSnapshots, 1)
  assert.equal(context.report.layoutCheck.status, 'loading')
  assert.equal(host.frames.length, 1)
  const [frame] = host.frames
  assert.equal(frame.sandbox, 'allow-scripts')
  assert.match(frame.style.cssText, /width:360px;height:740px/)
  assert.match(frame.srcdoc, /script-src 'nonce-[a-f0-9]{32}'/)
  assert.doesNotMatch(frame.srcdoc, /data-aicode-preview-bridge|__AICODE_PREVIEW_CONFIG__|allow-same-origin/)
  assert.ok(context.report.issues.some(issue => issue.staticSnapshot))
  host.deliver(frame, {}, 'https://untrusted.invalid')
  host.deliver(frame, {}, 'null', {})
  host.deliver(frame, { requestId: 'stale' })
  host.deliver(frame, { height: 720 })
  host.deliver(frame, { findings: [{ code: 'unexpected' }] })
  assert.equal(frame.removed, undefined)
  const final = new Promise((resolve) => context.subscribe(resolve))
  host.deliver(frame)
  await Promise.resolve()
  assert.equal(frame.removed, true)
  const second = host.frames[1]
  assert.match(second.style.cssText, /width:360px;height:820px/)
  assert.notEqual(frame.srcdoc, second.srcdoc)
  host.deliver(second, { height: 820, scrollWidth: 360, findings: [] })
  const report = await final
  assert.equal(report.layoutCheck.status, 'complete')
  assert.equal(report.layoutCheck.measured, 2)
  assert.deepEqual(report.layoutCheck.screens.map(item => item.scrollWidth), [388, 360])
  assert.equal(report.issues.find(issue => issue.measuredLayout).screen, '首页 360×740')
  assert.ok(report.issues.some(issue => issue.id === 'keep'))
  assert.ok(report.issues.some(issue => issue.staticSnapshot))
  assert.equal(report.measurement.complete, false)
  assert.equal(host.listeners.size, 0)
  assert.equal(second.removed, true)
})

test('正文中的协议和属性示例保留在测量画面，标签和样式仍按原策略检查', async (t) => {
  const label = 'JavaScript: 入门，示例 online=1 或 http-equiv=refresh'
  const screen = await layoutFixture(label)
  const host = fakeHost()
  const { context, cleanup } = await mountWithContext({ screens: [screen] }, host.document)
  t.after(cleanup)
  assert.equal(host.frames.length, 1)
  assert.ok(host.frames[0].srcdoc.includes(label))
  const final = new Promise(resolve => context.subscribe(resolve))
  host.deliver(host.frames[0])
  assert.equal((await final).layoutCheck.measured, 1)

  for (const markup of ['<meta http-equiv="refresh">', '<button onclick="x">', '<style>p{background:url(javascript:x)}</style>']) {
    const preview = safePreview(screen.preview.srcdoc.replace('<body>', `<body>${markup}`))
    const blocked = await mountWithContext({ screens: [{ ...screen, preview }] }, host.document)
    t.after(blocked.cleanup)
    assert.equal(host.frames.length, 1)
    assert.equal(blocked.context.report.layoutCheck.measured, 0)
  }
})

test('受限容器、非安全预览、额外脚本和错误尺寸不尝试渲染，保留静态检查', async () => {
  const screen = await layoutFixture()
  const restricted = await mountWithContext({ screens: [screen] })
  assert.equal(restricted.context.report.layoutCheck.status, 'not-run')
  assert.match(restricted.context.report.layoutCheck.message, /未测.*容器/)
  assert.ok(restricted.context.report.staticFindings.length)
  restricted.cleanup()
  const host = fakeHost()
  const { srcdoc } = screen.preview
  const { context, cleanup } = await mountWithContext({ screens: [
    { ...screen, width: 0 }, { ...screen, status: 'loading' },
    { ...screen, preview: { ...screen.preview, sanitized: false } },
    { ...screen, preview: safePreview(srcdoc.replace('default-src', 'other-src')) },
    { ...screen, preview: safePreview(srcdoc.replace('<body>', '<body onload="alert(1)">')) },
    { ...screen, preview: safePreview(`${srcdoc}<script>alert(1)</script>`) },
  ] }, host.document)
  assert.equal(host.frames.length, 0)
  assert.equal(context.report.layoutCheck.measured, 0)
  assert.equal(context.report.layoutCheck.screens.filter(item => item.reason).length, 6)
  assert.ok(context.report.staticFindings.length)
  cleanup()
})

test('复查替换在途测量，部分受限时保留其他屏，卸载释放沙盒与订阅', async () => {
  const screen = await layoutFixture()
  const host = fakeHost()
  const { context, cleanup } = await mountWithContext({ screens: [screen, { ...screen, height: 0 }] }, host.document)
  const updates = []
  context.subscribe(next => updates.push(next.layoutCheck.status))
  const checked = context.onRecheck()
  assert.equal(host.frames[0].removed, true)
  assert.equal(host.listeners.size, 1)
  host.deliver(host.frames[0])
  host.deliver(host.frames[1])
  const report = await checked
  assert.equal(report.layoutCheck.status, 'partial')
  assert.equal(report.layoutCheck.measured, 1)
  assert.match(report.layoutCheck.message, /未测.*尺寸无效/)
  assert.deepEqual(updates, ['loading', 'partial'])
  const pending = context.onRecheck()
  cleanup()
  assert.equal(host.frames.at(-1).removed, true)
  assert.equal(host.listeners.size, 0)
  assert.equal(await pending, undefined)
  assert.deepEqual(updates, ['loading', 'partial', 'loading'])
})

function actionFixture(sessionId = 'session-1') {
  const scope = { workspace: '/workspace/fixture', contextKey: 'active-project', sessionId, visible: true }
  const screens = ['a', 'b'].map((id) => ({ id, title: '首页', status: 'ready', preview: safePreview(`<main>快照私有内容 ${id}</main>`) }))
  const state = { host: { ...scope }, calls: [], selected: 'a', route: { panelId: 'device', status: 'ready' } }
  const context = {
    ...scope, screens,
    getCurrentPreviewSource() { return { id: state.selected, url: `${scope.workspace}/${state.selected}.html` } },
    getCurrentPreviewHtml() { return context.screens.find(screen => screen.id === state.selected)?.preview.srcdoc },
    aicode: {
      async context() { return state.host },
      chat: {
        async setDraft(value, options) { state.calls.push(['draft', value, options]); return state.response },
        sendMessage() { state.calls.push(['send']) },
      },
    },
    onSelectPreviewScreen(id) { state.calls.push(['select', id]); state.selected = id; return true },
    navigate(name) { state.calls.push(['navigate', name]); return true },
    ui: { getState() { return state.route } },
  }
  return { state, context }
}

function actionPayload(issue, action = 'locate') {
  return { ...issue, issue, finding: issue, action, issueId: issue.id }
}

test('无会话时可按测量屏 ID 定位：同名、相同 HTML 也不混淆，切换后导航并卸载检查页', async (t) => {
  const { context, state } = actionFixture('')
  const screen = await layoutFixture()
  const store = createDesignStore(context)
  store.dispatch({ type: 'screens.replace', screens: [screen, { ...screen, id: 'b', height: 820 }] })
  context.screens = store.getState().screens
  context.designStore = store
  context.subscribe = store.subscribe
  context.onSelectPreviewScreen = (id) => {
    state.calls.push(['select', id])
    state.selected = id
    store.dispatch({ type: 'screen.select', screenId: id })
    return true
  }
  context.navigate = (name) => { state.calls.push(['navigate', name]); cleanup(); return Promise.resolve(true) }
  const doc = fakeHost()
  const { context: panel, cleanup } = await mountWithContext(context, doc.document)
  t.after(cleanup)
  assert.equal(panel.onAddToChatDraft, undefined)
  const final = new Promise(resolve => panel.subscribe(resolve))
  doc.deliver(doc.frames[0])
  await Promise.resolve()
  doc.deliver(doc.frames[1], { height: 820 })
  const report = await final
  const issues = report.issues.filter(issue => issue.measuredLayout)
  assert.deepEqual(issues.map(issue => issue.screenId), ['a', 'b'])
  const result = await panel.onLocateIssue(actionPayload(issues[1]))
  assert.equal(result.ok, true)
  assert.match(result.message, /已切换.*预览页/)
  assert.doesNotMatch(result.message, /节点|元素/)
  assert.deepEqual(state.calls, [['select', 'b'], ['navigate', 'preview']])
  assert.equal(store.getState().selectedScreenId, 'b')
})

test('定位仅接受本轮真实报告，切换失败、导航失败、预览未就绪时不宣称成功', async (t) => {
  for (const mode of ['正常', '已过期', '伪造', '拒绝切屏', '未切屏', '拒绝导航', '加载失败']) {
    const { context, state } = actionFixture()
    if (mode === '拒绝切屏') context.onSelectPreviewScreen = () => false
    if (mode === '未切屏') context.onSelectPreviewScreen = () => true
    if (mode === '拒绝导航') context.navigate = () => false
    if (mode === '加载失败') state.route.status = 'error'
    const { context: panel, cleanup } = await mountWithContext(context)
    t.after(cleanup)
    const issue = panel.report.issues.find(item => item.staticSnapshot && item.screenId === 'b')
    if (mode === '已过期') await panel.onRecheck()
    const result = await panel.onLocateIssue(actionPayload(mode === '伪造' ? { ...issue } : issue))
    assert.equal(result.ok, mode === '正常', mode)
    if (mode === '正常') assert.deepEqual(state.calls, [['select', 'b'], ['navigate', 'preview']])
    if (['已过期', '伪造', '拒绝切屏', '未切屏'].includes(mode)) assert.deepEqual(state.calls, [])
  }
})

test('仅追加所选问题到当前会话草稿，不传 HTML、整份报告或截图，不调用发送', async (t) => {
  const { context, state } = actionFixture()
  context.report = { issues: [{ id: 'external', title: '按钮过窄', screenId: 'a', screen: '首页', severity: 'high',
    selector: 'button', evidence: '宽度仅 8px', screenshot: 'data:image/png;base64,ZZZZ', html: '不透传' }] }
  const { context: panel, cleanup } = await mountWithContext(context)
  t.after(cleanup)
  const result = await panel.onAddToChatDraft(actionPayload(panel.report.issues[0], 'draft'))
  assert.equal(result.ok, true)
  assert.match(result.message, /草稿.*未发送/)
  assert.equal(state.calls.length, 1)
  const [method, draft, options] = state.calls[0]
  assert.equal(method, 'draft')
  assert.deepEqual(options, { sessionId: 'session-1', append: true })
  assert.match(draft, /首页[\s\S]*按钮过窄[\s\S]*button[\s\S]*宽度仅 8px/)
  assert.doesNotMatch(draft, /不透传|data:image|快照私有内容|snapshot-static/)
})

test('缺少能力、上下文无效或存在显式回调时，不添加相应默认操作', async (t) => {
  for (const mode of ['无桥', '缺工作区', '缺作用域', '不可见', '无导航', '无切屏', '无安全预览', '只读聊天', '已提供']) {
    const { context } = actionFixture()
    const explicit = () => true
    if (mode === '无桥') delete context.aicode.context
    if (mode === '缺工作区') context.workspace = ''
    if (mode === '缺作用域') context.contextKey = ''
    if (mode === '不可见') context.visible = false
    if (mode === '无导航') delete context.navigate
    if (mode === '无切屏') delete context.onSelectPreviewScreen
    if (mode === '无安全预览') context.screens = []
    if (mode === '只读聊天') delete context.aicode.chat.setDraft
    if (mode === '已提供') { context.callbacks = { locateIssue: explicit }; context.handlers = { addDraft: explicit } }
    const { context: panel, cleanup } = await mountWithContext(context)
    t.after(cleanup)
    assert.equal(typeof panel.onLocateIssue === 'function', mode === '只读聊天', mode)
    assert.equal(typeof panel.onAddToChatDraft === 'function', ['无导航', '无切屏', '无安全预览'].includes(mode), mode)
    if (mode === '已提供') {
      assert.equal(panel.callbacks.locateIssue, explicit)
      assert.equal(panel.handlers.addDraft, explicit)
    }
  }
})

test('会话、作用域或预览变更、重复点击和卸载时停止操作；宿主拒绝不报成功', async (t) => {
  for (const mode of ['会话变化', '工作区变化', '上下文变化', '预览变化', '已卸载', '拒绝', '写入后变化']) {
    const { context, state } = actionFixture()
    if (mode === '拒绝') state.response = { status: 'rejected' }
    if (mode === '写入后变化') context.aicode.chat.setDraft = () => { state.calls.push(['draft']); state.host.sessionId = 'changed' }
    const { context: panel, cleanup } = await mountWithContext(context)
    t.after(cleanup)
    const payload = actionPayload(panel.report.issues[0], 'draft')
    const action = panel.onAddToChatDraft(payload)
    const duplicate = panel.onAddToChatDraft(payload)
    if (mode === '会话变化') state.host.sessionId = 'changed'
    if (mode === '工作区变化') state.host.workspace = '/other'
    if (mode === '上下文变化') state.host.contextKey = 'other'
    if (mode === '预览变化') state.selected = 'b'
    if (mode === '已卸载') cleanup()
    assert.equal((await duplicate).status, 'cancelled')
    assert.notEqual((await action).ok, true, mode)
    assert.equal(state.calls.length, ['拒绝', '写入后变化'].includes(mode) ? 1 : 0, mode)
  }
})
