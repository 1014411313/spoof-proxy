import assert from 'node:assert/strict'
import test from 'node:test'
import { openSessions } from '../src/ui/studio-sessions.mjs'

const flush = () => new Promise(resolve => setImmediate(resolve))
const sessions = [{ id: 'a', title: '原会话' }, { id: 'b', title: '新会话' }]
const ready = { id: 'home', project: 'demo', entry: 'demo/index.html', kind: 'ready' }
const path = '/synthetic/demo/index.html'
const opened = { path, siblings: [], sessionId: 'b' }
const select = '新会话，查找设计'
const confirm = '打开并绑定 demo/index.html'

function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

function node(tag, ownerDocument) {
  return Object.assign(new EventTarget(), {
    tag, ownerDocument, children: [], textContent: '',
    setAttribute(name, value) { this[name] = value },
    append(...nodes) { this.children.push(...nodes) },
    replaceChildren(...nodes) { this.children = nodes },
    all() { return [this, ...this.children.flatMap(child => child.all())] },
    click() { if (!this.disabled) this.dispatchEvent(new Event('click')) },
  })
}

function setup(overrides = {}) {
  const state = { contextKey: 'one', workspace: '/synthetic', sessionId: 'a', source: { id: 'old', url: '/synthetic/a.htm' } }
  const requests = [], loads = [], binds = [], notices = [], closed = []
  let release
  const doc = { createElement: tag => node(tag, doc) }
  const host = node('div', doc)
  const handlers = {
    'design.sessions': () => ({ ok: true, sessions }),
    'design.candidates': () => ({ ok: true, candidates: [ready] }),
    'design.open': () => opened,
    openPath(url) { state.source = { id: 'new', url }; return true },
    bind(id) { state.sessionId = id },
    ...overrides,
  }
  const api = {
    state: () => state,
    sheet(title, dispose) {
      assert.equal(title, '按会话打开')
      release?.()
      host.replaceChildren()
      release = dispose
      return host
    },
    close() { release(); host.replaceChildren(); closed.push(true) },
    notice(text) { notices.push(text) },
    aicode: { browser: { async request(method, args) {
      requests.push([method, args])
      return handlers[method](args)
    } } },
    async openPath(...args) { loads.push(args); return handlers.openPath(...args) },
    async bind(...args) { binds.push(args); return handlers.bind(...args) },
  }
  const get = label => host.all().find(el => el['aria-label'] === label)
  const click = async label => { assert.ok(get(label), label); get(label).click(); await flush() }
  const text = () => host.all().filter(el => el.tag !== 'style').map(el => el.textContent).join(' ')
  const open = async () => { openSessions(api); await flush() }
  const start = async () => { await open(); await click(select); await click(confirm) }
  return { api, handlers, host, state, requests, loads, binds, notices, closed, get, text, click, open, start }
}

test('先列会话，显式选择才查找；只打开 ready，加载新 source 后按所选会话绑定并关闭', async () => {
  const gate = deferred()
  const ui = setup({
    'design.candidates': () => ({ ok: true, candidates: [ready,
      { kind: 'missing', project: 'code' }, { kind: 'blocked', project: 'private', reason: '<img src=x>' },
      { ...ready, kind: 'upgrade', id: 'other' }, { ...ready, entry: '../bad.htm' },
    ] }),
    bind: async id => { await gate.promise; ui.state.sessionId = id },
  })
  const opening = ui.open()
  assert.match(ui.text(), /正在获取/)
  await opening
  assert.deepEqual(ui.requests, [['design.sessions', {}]])
  assert.ok(ui.get('原会话，当前绑定'))
  const row = ui.get(select)
  await ui.click(select)
  row.click()
  assert.match(ui.text(), /缺少入口.*无法核验.*<img src=x>.*需要升级/)
  assert.equal(ui.host.all().filter(el => el.tag === 'img').length, 0)
  assert.equal(ui.host.all().filter(el => el.textContent === '打开并绑定').length, 1)
  assert.equal(ui.loads.length, 0)
  const button = ui.get(confirm)
  await ui.click(confirm)
  button.click()
  assert.deepEqual(ui.requests, [['design.sessions', {}], ['design.candidates', { sessionId: 'b' }],
    ['design.open', { sessionId: 'b', candidateId: 'home' }]])
  assert.deepEqual(ui.loads.map(args => args.slice(0, 2)), [[path, []]])
  assert.deepEqual(ui.binds, [['b', path, '新会话']])
  assert.equal(ui.closed.length, 0)
  gate.resolve()
  await flush()
  assert.equal(ui.closed.length, 1)
  assert.equal(ui.notices.length, 1)
})

test('会话加载失败可重试，空列表可刷新，本地搜索和返回不自动读取消息', async () => {
  const ui = setup({ 'design.sessions': () => { throw new Error('不能回显的异常') } })
  await ui.open()
  assert.match(ui.text(), /无法读取/)
  assert.doesNotMatch(ui.text(), /不能回显/)
  ui.handlers['design.sessions'] = () => ({ ok: true, sessions: [] })
  await ui.click('重试')
  assert.match(ui.text(), /暂无可选会话/)
  ui.handlers['design.sessions'] = () => ({ ok: true, sessions: [...sessions,
    ...Array.from({ length: 7 }, (_, i) => ({ id: `test-${i}`, title: i ? `标题${i}` : '' })),
  ] })
  await ui.click('刷新')
  const search = ui.get('搜索会话标题')
  search.value = '未命名'
  search.dispatchEvent(new Event('input'))
  assert.ok(!ui.get(select))
  assert.match(ui.text(), /未命名会话/)
  assert.deepEqual(ui.requests.map(([method]) => method), Array(3).fill('design.sessions'))
  search.value = '新会话'
  search.dispatchEvent(new Event('input'))
  await ui.click(select)
  await ui.click('切换会话')
  assert.equal(ui.get('搜索会话标题').value, '新会话')
  assert.equal(ui.requests.length, 4)
})

test('候选为空、任务进行中、响应会话不符时只能手动重查，不能自动轮询或生成', async () => {
  const ui = setup({ 'design.candidates': () => ({ ok: true, candidates: [] }) })
  await ui.open()
  await ui.click(select)
  assert.match(ui.text(), /没有找到/)
  ui.handlers['design.candidates'] = () => ({ ok: true, progress: { state: 'working' } })
  await ui.click('重新查找')
  assert.match(ui.text(), /尚未完成/)
  ui.handlers['design.candidates'] = () => ({ ok: true, sessionId: 'a', candidates: [ready] })
  await ui.click('重新查找')
  assert.match(ui.text(), /查找失败/)
  assert.ok(!ui.get(confirm))
  assert.deepEqual(ui.requests.slice(1), Array(3).fill(['design.candidates', { sessionId: 'b' }]))
})

for (const [label, candidateId] of [['发送查找请求', 'find-only'], ['发送并允许补建', 'prepare']]) {
  test(`${label}先核对会话，防连点，找回入口后由用户打开并绑定`, async () => {
    let sent = false
    const ui = setup({
      'design.candidates': () => ({ ok: true, candidates: sent ? [{ ...ready, recommended: true }] : [], assistance: { find: 'find-only', prepare: 'prepare' } }),
      'design.assist': () => { sent = true; return { ok: true, sessionId: 'b', progress: { state: 'queued' } } },
    })
    await ui.open(); await ui.click(select); await ui.click('请原会话 AI 找入口')
    assert.match(ui.text(), /新会话.*token/)
    assert.equal(sent, false)
    const action = ui.get(label)
    await ui.click(label); action.click()
    assert.deepEqual(ui.requests.filter(([method]) => method === 'design.assist'), [['design.assist', { sessionId: 'b', candidateId }]])
    await ui.click('重新查找')
    assert.match(ui.text(), /原会话 AI 指定入口/)
    assert.equal(ui.loads.length, 0)
    assert.equal(ui.state.sessionId, 'a')
    await ui.click(confirm)
    assert.deepEqual(ui.binds, [['b', path, '新会话']])
  })
}

test('取消或切换会话使原会话查找确认失效', async () => {
  const ui = setup({ 'design.candidates': () => ({ ok: true, candidates: [], assistance: { find: 'find', prepare: 'prepare' } }) })
  await ui.open(); await ui.click(select); await ui.click('请原会话 AI 找入口')
  const old = ui.get('发送并允许补建')
  await ui.click('返回'); old.click()
  await ui.click('请原会话 AI 找入口')
  ui.state.sessionId = 'c'
  await ui.click('发送查找请求')
  assert.match(ui.text(), /已切换/)
  assert.equal(ui.requests.some(([method]) => method === 'design.assist'), false)
})

test('切换会话后旧候选迟到不覆盖当前内容，取消打开时不处理迟到路径', async () => {
  const first = deferred(), second = deferred()
  const ui = setup({
    'design.candidates': ({ sessionId }) => sessionId === 'a' ? first.promise : { ok: true, candidates: [ready] },
    'design.open': () => second.promise,
  })
  await ui.open()
  await ui.click('原会话，当前绑定')
  await ui.click('切换会话')
  await ui.click(select)
  first.resolve({ ok: true, candidates: [] })
  await flush()
  await ui.click(confirm)
  await ui.click('取消打开')
  second.resolve(opened)
  await flush()
  assert.ok(ui.get(select))
  assert.deepEqual([ui.loads.length, ui.binds.length, ui.closed.length], [0, 0, 0])
})

test('仅接受所选会话下当前候选的工作区入口，拒绝错会话、错路径与失效结果', async () => {
  for (const changes of [{ sessionId: 'a' }, { path: '/synthetic/other.html' }, { path: '/other/demo/index.html' },
    { ok: false }, { siblings: ['/synthetic/../other.htm'] }]) {
    const ui = setup({ 'design.open': () => ({ ...opened, ...changes }) })
    await ui.start()
    assert.match(ui.text(), /未能打开/)
    assert.deepEqual([ui.loads.length, ui.binds.length, ui.closed.length], [0, 0, 0])
  }
})

test('加载返回失败、未切换到目标路径时不绑定，工作区、上下文、会话或页面变化时回调立即失效', async () => {
  for (const change of [null, {}, { contextKey: 'two' }, { workspace: '/other' }, { sessionId: 'c' },
    { source: { id: 'switched', url: '/synthetic/a.htm' } }, { source: null }]) {
    const gate = deferred()
    const ui = setup({ openPath: () => gate.promise })
    await ui.start()
    const [, , isCurrent, signal] = ui.loads[0]
    assert.ok(isCurrent() && !signal.aborted)
    Object.assign(ui.state, change)
    if (change && Object.keys(change).length) assert.equal(isCurrent(), false)
    gate.resolve(!!change)
    await flush()
    assert.deepEqual([ui.binds.length, ui.closed.length, ui.notices.length], [0, 0, 0])
  }
})

test('关闭再打开会使列表、候选、核验、加载及绑定中的旧响应失效，不操作新面板', async () => {
  for (const method of ['design.sessions', 'design.candidates', 'design.open', 'openPath', 'bind']) {
    const gate = deferred()
    const ui = setup({ [method]: () => gate.promise })
    await ui.open()
    if (method !== 'design.sessions') await ui.click(select)
    if (!['design.sessions', 'design.candidates'].includes(method)) await ui.click(confirm)
    ui.api.close()
    if (method === 'openPath') {
      assert.equal(ui.loads[0][2](), false)
      assert.equal(ui.loads[0][3].aborted, true)
    }
    ui.handlers['design.sessions'] = () => ({ ok: true, sessions })
    await ui.open()
    gate.resolve(({ 'design.sessions': { ok: true, sessions: [] }, 'design.candidates': { ok: true, candidates: [ready] },
      'design.open': opened, openPath: true })[method])
    await flush()
    assert.ok(ui.get(select), method)
    assert.equal(ui.binds.length, method === 'bind' ? 1 : 0)
    assert.deepEqual([ui.closed.length, ui.notices.length], [1, 0])
  }
})

test('绑定被拒绝或会话切换时不关闭面板或宣告成功', async () => {
  for (const result of [false, { ok: false }, true]) {
    const ui = setup({ bind: () => {
      if (result === true) ui.state.sessionId = 'other'
      return result
    } })
    await ui.start()
    assert.match(ui.text(), result === true ? /已切换/ : /未绑定/)
    assert.deepEqual([ui.closed.length, ui.notices.length], [0, 0])
  }
})

test('从空画布加载成功但绑定失败，保持面板并仅重试绑定，不重新打开设计', async () => {
  const ui = setup({ bind: () => { throw new Error('拒绝') } })
  ui.state.source = null
  ui.state.sessionId = ''
  await ui.start()
  assert.match(ui.text(), /已打开.*未绑定/)
  assert.equal(ui.closed.length, 0)
  ui.handlers.bind = id => { ui.state.sessionId = id }
  await ui.click('重试绑定')
  assert.deepEqual(ui.binds, Array(2).fill(['b', path, '新会话']))
  assert.deepEqual([ui.loads.length, ui.closed.length], [1, 1])
})
