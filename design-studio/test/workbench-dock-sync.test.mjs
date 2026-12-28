import assert from 'node:assert/strict'
import test from 'node:test'
import { createBrowserWorkbench } from '../src/ui/browser-workbench.mjs'
import { createDockPreview } from '../src/browser/dock-preview.mjs'
import { packageWorkspacePreview } from '../src/preview-runtime/index.mjs'

const path = '/synthetic/index.html'
const other = '/synthetic/second.html'
const rect = { x: 12, y: 8, width: 120, height: 44 }
const fingerprint = 'a'.repeat(32)
const binding = { sessionId: 'synthetic-next-chat', candidateId: 'synthetic-candidate' }
const flush = () => new Promise(resolve => setImmediate(resolve))

function setup(t, options = {}) {
  const context = { workspace: '/synthetic', contextKey: 'synthetic-project', sessionId: 'synthetic-chat' }
  const screens = [
    { path, id: 'first', width: 360, height: 800 },
    { path: other, id: 'second', width: 414, height: 896 },
  ]
  const preview = { source: { id: 'first', url: path, title: '合成首页' }, token: {} }
  const state = { ...context, source: preview.source, fingerprint, dirty: false, items: [{ rect, text: '结算', selector: '#private' }],
    refs: [{ label: '示例按钮', description: '未公开描述' }], ai: '制作中', ...options.state }
  const calls = [], highlights = [], selected = [], pages = [], notices = []
  const window = Object.assign(new EventTarget(), { CustomEvent })
  const document = { hidden: false, getElementById: () => new EventTarget() }
  window.addEventListener('studio:current', ({ detail }) => {
    pages.push(detail)
    options.dock?.mount(detail)
  })
  const browser = {
    state: { connected: true, dock: true },
    request(method, payload) {
      if (method === 'design.bind' && options.bind) return options.bind(payload)
      calls.push([method, payload])
      return options.dock?.sync(payload) ?? options.send?.(payload) ?? { ok: true }
    },
  }
  const studio = { studioState: () => state, highlight: (...args) => highlights.push(args) }
  const bridge = createBrowserWorkbench({
    window, document, browser, getCurrentPreviewSource: () => preview.source,
    getPreviewContext: () => preview.token, makeWorkbenchContext: () => context,
    isBindingPending: options.isBindingPending, renderSnapshot: options.renderSnapshot,
    getScreens: () => screens, getStudio: () => studio, notify: (...args) => notices.push(args),
    select(id, valid, signal) {
      selected.push({ id, valid, signal })
      return options.select?.() ?? true
    },
  })
  t.after(() => {
    bridge.destroy()
    assert.deepEqual(notices, [])
    assert.ok(calls.every(([method]) => method === 'design.selection'))
  })
  const action = detail => window.dispatchEvent(new CustomEvent('studio:action', { detail }))
  function connect(patch) {
    Object.assign(browser.state, patch)
    window.dispatchEvent(new CustomEvent('studio:state', { detail: browser.state }))
  }
  return { state, context, preview, document, screens, calls, pages, selected, highlights, bridge, action, connect }
}

async function pendingPage(t, reply) {
  let pending = false
  const attempts = []
  const fixture = setup(t, {
    isBindingPending: () => pending,
    bind(payload) {
      attempts.push(payload)
      return reply(attempts.length)
    },
  })
  await flush()
  pending = true
  const page = { id: 'second', url: other, title: '合成次页' }
  fixture.preview.source = fixture.state.source = page
  return { ...fixture, page, attempts, resume() { pending = false } }
}

test('待绑定时同路径同屏的替换画布不发布页面、选区或快照，也不接收浮窗选区与切屏', async t => {
  let pending = false
  const { bridge, preview, state, pages, calls, action, highlights, selected } = setup(t, {
    isBindingPending: () => pending,
    renderSnapshot: () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  })
  assert.equal(await bridge.syncDock(), true)
  pending = true
  preview.source = state.source = { ...preview.source, title: '待绑定首页' }
  state.items[0].text = '待绑定选区'
  action({ command: 'dock-selection', path, fingerprint, rect })
  action({ command: 'dock-select', previousPath: path, path: other })
  action({ command: 'snapshot' })
  assert.equal(await bridge.syncDock(), false)
  bridge.updateSource()
  await flush()
  assert.deepEqual(pages, [{ path, paths: [path, other], title: '合成首页', screenId: 'first', width: 360, height: 800 }])
  assert.deepEqual(calls, [['design.selection', { path, fingerprint, rect, name: '结算', ai: '制作中', reference: '示例按钮' }]])
  assert.deepEqual(highlights, [])
  assert.deepEqual(selected, [])
})

test('待绑定时失败可重试原页面，携带候选和完整画幅；成功后等外部切换会话再同步', async t => {
  const { bridge, context, state, page, attempts, pages, calls, resume } = await pendingPage(t, count => ({ ok: count > 1 }))
  const expected = { ...binding, path: other, current: {
    path: other, paths: [path, other], title: '合成次页', screenId: 'second', width: 414, height: 896,
  } }
  assert.equal(await bridge.bindSource(binding, page), false)
  assert.deepEqual(attempts, [expected])
  assert.equal(await bridge.syncDock(), false)
  assert.equal(await bridge.bindSource(binding, page), true)
  assert.deepEqual(attempts, [expected, expected])
  assert.equal(await bridge.syncDock(), false)
  assert.equal(calls.length, 1)
  assert.equal(pages.length, 1)
  context.sessionId = state.sessionId = binding.sessionId
  resume()
  assert.equal(await bridge.syncDock(), true)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1], ['design.selection', { path: other, fingerprint, rect, name: '结算', ai: '制作中', reference: '示例按钮' }])
  assert.equal(pages.length, 1)
})

test('绑定回执迟到时，页面即使字段相同但引用已更换也不提交', async t => {
  let finish
  const receipt = new Promise(resolve => { finish = resolve })
  const { bridge, preview, state, page, attempts, pages, calls, resume } = await pendingPage(t, () => receipt)
  const late = bridge.bindSource(binding, page)
  await flush()
  assert.equal(attempts.length, 1)
  preview.source = state.source = { ...page }
  finish({ ok: true })
  assert.equal(await late, false)
  resume()
  assert.equal(await bridge.syncDock(), false)
  assert.equal(calls.length, 1)
  assert.equal(pages.length, 1)
})

test('浮窗框选尺寸与工作台一致，分数起点不扩大选区', async t => {
  const { state, calls, bridge } = setup(t)
  state.region = { x: 104.2, y: 490.3, width: 206.1, height: 120.2 }
  await bridge.syncDock()
  assert.deepEqual(calls.at(-1)[1].rect, { x: 104, y: 490, width: 206, height: 120 })
})

test('画布同步仅传当前画幅和限定字段；多选合并，框选优先并裁剪，清空不重复推送', async t => {
  const { state, screens, calls, pages, bridge } = setup(t)
  assert.equal(await bridge.syncDock(), true)
  assert.deepEqual(pages, [{ path, paths: [path, other], title: '合成首页', screenId: 'first', width: 360, height: 800 }])
  assert.deepEqual(calls, [['design.selection', { path, fingerprint, rect, name: '结算', ai: '制作中', reference: '示例按钮' }]])
  state.items.push({ rect: { x: -3.5, y: 72.4, width: 64, height: 55 } })
  state.ai = '已完成'
  state.refs.push({ label: '圆角' })
  await bridge.syncDock()
  assert.deepEqual(calls.at(-1)[1], { path, fingerprint, rect: { x: 0, y: 8, width: 132, height: 120 },
    name: '已选 2 个元素', ai: '已完成', reference: '示例按钮、圆角' })
  state.region = { x: 315.5, y: 32000.4, width: 120, height: 1000 }
  await bridge.syncDock()
  assert.deepEqual(calls.at(-1)[1].rect, { x: 315, y: 32000, width: 45, height: 768 })
  screens[0].width = 400
  bridge.updateSource()
  await flush()
  assert.equal(calls.at(-1)[1].rect.width, 85)
  state.region = null
  state.items = []
  await Promise.all([bridge.syncDock(), bridge.syncDock()])
  await bridge.syncDock()
  assert.equal(calls.length, 5)
  assert.equal(calls.at(-1)[1].rect, null)
})

test('短标签限制长度，拒绝地址、控制符和非矩形数据', async t => {
  const { state, calls, bridge } = setup(t)
  state.items[0].text = 'data:text/plain,example'
  state.ai = '第一行\n第二行'
  state.refs = [{ label: 'https://example.invalid' }, { label: 'token=synthetic' }]
  await bridge.syncDock()
  assert.deepEqual(calls[0][1], { path, fingerprint, rect, name: '已选元素', ai: '', reference: '' })
  state.ai = '长'.repeat(40)
  state.items[0].text = '文'.repeat(90)
  state.refs = [{ label: '长'.repeat(130) }]
  await bridge.syncDock()
  assert.equal(calls[1][1].name.length, 64)
  assert.equal(calls[1][1].ai.length, 32)
  assert.equal(calls[1][1].reference.length, 120)
  state.items[0].rect = { ...rect, x: Infinity }
  await bridge.syncDock()
  assert.equal(calls[2][1].rect, null)
})

test('真实浮窗协议只显示同一文件版本的共享选区，旧版本反向高亮失效', async t => {
  let html = '<button>版本一</button>'
  const context = { workspace: '/synthetic', sessionId: 'synthetic-chat' }
  const dock = createDockPreview({ context, async invoke(method, args) {
    assert.equal(method, 'ui.studio.preview')
    assert.equal(args.path, path)
    const data = await packageWorkspacePreview({ root: context.workspace, entry: path, html })
    return { ...data, ok: true, status: 'ready', source: { kind: 'file', url: path } }
  } })
  const { bridge, state, action, highlights, calls } = setup(t, { dock, state: { fingerprint: '' } })
  const first = await dock.render({})
  state.fingerprint = first.fingerprint
  assert.equal(await bridge.syncDock(), true)
  assert.deepEqual((await dock.render({ token: first.token })).shared.rect, rect)
  dock.announce({ token: first.token, selection: { kind: 'region', rect } })
  const late = dock.nextCommand()
  html = '<button>版本二</button>'
  const second = await dock.render({ token: first.token })
  assert.notEqual(second.fingerprint, first.fingerprint)
  assert.equal(second.shared, undefined)
  state.fingerprint = second.fingerprint
  action(late)
  assert.deepEqual(highlights, [])
  await bridge.syncDock()
  const changed = { ...rect, x: 20 }
  dock.announce({ token: second.token, selection: { kind: 'region', rect: changed } })
  action(dock.nextCommand())
  dock.announce({ token: second.token, selection: null })
  action(dock.nextCommand())
  assert.deepEqual(highlights, [[[{ rect: changed }], 'reference'], [[], 'reference']])
  assert.equal(calls.length, 2)
  assert.deepEqual(state.items[0].rect, rect)
})

test('后台、临时编辑、错屏与越界均不回写；重连仅恢复最新状态，卸载后失效', async t => {
  const { document, state, connect, calls, bridge, action, highlights } = setup(t)
  const selection = { command: 'dock-selection', path, fingerprint, rect }
  await flush()
  for (const patch of [{ path: other }, { rect: { ...rect, width: 400 } }, { rect: { ...rect, x: 1.2 } }, { rect: undefined }]) action({ ...selection, ...patch })
  for (const patch of [{ dirty: true }, { source: { id: 'first', url: other } }, { fingerprint: '错误' },
    { workspace: '/other' }, { sessionId: 'old-session' }, { contextKey: 'old-project' }]) {
    const previous = { ...state }
    Object.assign(state, patch)
    action(selection)
    assert.equal(await bridge.syncDock(), false)
    Object.assign(state, previous)
  }
  document.hidden = true
  action(selection)
  assert.equal(await bridge.syncDock(), false)
  document.hidden = false
  connect({ connected: false })
  action(selection)
  connect({ connected: true, dock: false })
  action(selection)
  state.ai = '已结束'
  assert.equal(await bridge.syncDock(), false)
  connect({ dock: true })
  await flush()
  assert.equal(calls.length, 2)
  assert.equal(calls.at(-1)[1].ai, '已结束')
  bridge.destroy()
  action(selection)
  connect({ dock: true })
  assert.equal(await bridge.syncDock(), false)
  assert.deepEqual(highlights, [])
})

test('仅切换已加载的同项目页面；抢占、变更版本和失效上下文会作废在途切换', async t => {
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  const { bridge, state, action, selected, screens, preview, pages } = setup(t, { select: () => pending })
  const select = { command: 'dock-select', previousPath: path, path: other }
  screens.push({ id: 'third', path: '/synthetic-other/third.html' })
  bridge.updateSource()
  for (const patch of [{ previousPath: other }, { path: '/synthetic/unknown.html' }, { path: screens[2].path }]) action({ ...select, ...patch })
  assert.equal(selected.length, 0)
  action(select)
  assert.equal(selected[0].id, 'second')
  assert.equal(selected[0].valid(), true)
  action(select)
  assert.equal(selected[0].signal.aborted, true)
  assert.equal(selected[1].valid(), true)
  state.fingerprint = 'b'.repeat(32)
  assert.equal(selected[1].valid(), false)
  action(select)
  preview.token = null
  bridge.previewContextChanged(null)
  assert.equal(selected[2].signal.aborted, true)
  finish(true)
  preview.token = {}
  preview.source = state.source = { id: 'second', url: other }
  bridge.updateSource()
  assert.equal(pages.at(-1).width, 414)
  assert.equal(pages.at(-1).height, 896)
  action(select)
  assert.equal(selected.length, 3)
})

test('连续变更只串行推送最新状态，失败可重试，清屏不恢复迟到请求', async t => {
  let finish, failed = false
  const { state, bridge, calls } = setup(t, { send({ ai }) {
    if (ai === '制作中') return new Promise(resolve => { finish = resolve })
    if (!failed) { failed = true; throw new Error('模拟暂时不可用') }
  } })
  await flush()
  state.ai = '正在等待'
  const updated = bridge.syncDock()
  state.ai = '已结束'
  void bridge.syncDock()
  assert.equal(calls.length, 1)
  finish({ ok: true })
  assert.equal(await updated, false)
  assert.deepEqual(calls.map(([, value]) => value.ai), ['制作中', '已结束'])
  assert.equal(await bridge.syncDock(), true)
  state.ai = '制作中'
  const late = bridge.syncDock()
  await flush()
  bridge.clearSource()
  finish({ ok: true })
  assert.equal(await late, false)
  bridge.updateSource()
  state.ai = '已结束'
  await flush()
  assert.equal(calls.length, 5)
})
