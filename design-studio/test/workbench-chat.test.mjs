import assert from 'node:assert/strict'
import test from 'node:test'
import { createChat } from '../src/ui/studio-chat.mjs'
import { ChatProblem, readRun, replyFor, requestFor, track } from '../src/ui/studio-chat-run.mjs'

const flush = () => new Promise(resolve => setImmediate(resolve))
const since = 1800000000000
const original = '与原会话关联的合成设计'
const path = '/synthetic/index.html'
const marker = '<img src=x onerror=alert(1)>'
const done = { running: false, status: 'success', startedAt: since, finishedAt: since + 1 }
const idle = { running: false, status: 'idle' }
const old = { ...done, startedAt: since - 5, finishedAt: since - 2 }
const working = { running: true, status: 'running', startedAt: since }
const fixture = () => ({
  sessionId: 'session-a', contextKey: 'synthetic-context', workspace: '/synthetic', fingerprint: 'v1',
  source: { id: 'a', url: path, title: original }, scope: '仅选中元素', targets: [path, '/synthetic/other.html'],
  items: [{ tag: 'button', selector: '#action', text: marker, styles: { color: '#101010' }, rect: { x: 0, y: 0, width: 80, height: 44 } }],
  notes: '右下角按钮', refs: [{ label: '水墨', description: '黑白色' }], locked: '保留 footer',
  html: '不要把整页发给 AI',
})

function element(tag, ownerDocument) {
  return Object.assign(new EventTarget(), {
    tag, ownerDocument, value: '', children: [], attributes: {}, hidden: false, disabled: false,
    setAttribute(k, v) { this.attributes[k] = v },
    getAttribute(k) { return this.attributes[k] },
    append(...children) { for (const child of children) { child.parent = this; this.children.push(child) } },
    replaceChildren(...children) { this.children = []; this.append(...children) },
    remove() { this.parent.children = this.parent.children.filter(n => n !== this) },
    all() { return [this, ...this.children.flatMap(n => n.all())] },
    click() { if (!this.disabled) this.dispatchEvent(new Event('click')) },
    typeText(value) { this.value = value; this.dispatchEvent(new Event('input')) },
    focus() { this.focused = true },
    setSelectionRange(start, end) { this.selection = [start, end] },
  })
}

function setup(t, options = {}) {
  let now = since
  const state = Object.assign(fixture(), options.state)
  const timers = new Set(), statuses = [], tools = [], lights = [], calls = [], texts = [], notices = []
  const sequence = [...(options.runs || [idle, done])]
  const ticket = {}
  t.mock.method(Date, 'now', () => now)
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { const id = { ms, fn }; timers.add(id); return id })
  t.mock.method(globalThis, 'clearTimeout', ms => timers.delete(ms))
  const doc = Object.assign(new EventTarget(), { createElement: tag => element(tag, doc), hidden: false })
  const host = element('div', doc)
  const api = {
    root: host, state: () => state, onStatus: text => statuses.push(text), tool: id => tools.push(id),
    highlight: (items, tone) => lights.push({ items, tone }), notice: text => notices.push(text),
    close() { return false },
    clear() { state.items = []; state.region = null; state.notes = '' }, removeRef(i) { state.refs.splice(i, 1) },
    async beforeAI() { calls.push('before'); return ticket },
    async afterAI(saved) { calls.push(saved === ticket ? 'after' : 'wrong-ticket'); return true },
    async refresh() { calls.push('refresh'); state.fingerprint = 'v2'; state.source.id = 'new-id'; drawer.sync(); return true },
    aicode: {
      async context() { calls.push('context'); return { workspace: state.workspace, contextKey: state.contextKey, sessionId: state.sessionId } },
      chat: {
        async getRunState(sessionId) {
          calls.push('run')
          const run = sequence.shift()
          if (run instanceof Error) throw run
          return { sessionId, run }
        },
        async sendMessage(sessionId, text) { calls.push('send'); texts.push({ sessionId, text }); return { sessionId, accepted: true } },
        async listMessages(sessionId, options) {
          calls.push(['list', options])
          return { sessionId, messages: [{ role: 'user', content: texts.at(-1)?.text }, { role: 'assistant', content: marker }] }
        },
      },
    },
  }
  const drawer = createChat(api)
  t.after(() => drawer.destroy())
  const find = cls => host.all().find(n => n.className?.split(' ').includes(cls))
  const input = host.all().find(n => n.tag === 'textarea')
  const click = label => {
    const item = host.all().find(n => n.tag === 'button' && n.textContent === label)
    assert.ok(item, label)
    item.click()
  }
  const tick = async (ms = 1200, step = ms) => {
    const timer = [...timers].find(item => item.ms === ms)
    assert.ok(timer, `计时器 ${ms}`)
    timers.delete(timer)
    now += step
    await timer.fn()
    await flush()
  }
  const send = async (value = '改为橙色') => { input.typeText(value); click('发送'); await flush() }
  const status = () => find('dsc-status').textContent
  return { drawer, state, api, calls, statuses, lights, texts, tools, notices, timers, host, input, click, find, send, status, tick }
}

test('收起、半屏、全屏和逐级返回；草稿只填入、不自动发，选区、参考和范围可操作', t => {
  const { drawer, state, calls, tools, input, click, find, notices } = setup(t)
  const level = () => find('ds-chat').getAttribute('data-level')
  assert.equal(level(), '0')
  assert.equal(drawer.back(), false)
  assert.equal(find('dsc-send').disabled, true)
  assert.equal(drawer.compose('调大标题'), true)
  assert.equal(drawer.compose('保留导航'), true)
  assert.equal(input.value, '调大标题\n保留导航')
  assert.equal(input.focused, true)
  assert.equal(drawer.compose('a'.repeat(4001)), false)
  assert.match(notices.at(-1), /4000/)
  assert.equal(level(), '1')
  click('全屏'); assert.equal(level(), '2')
  assert.equal(drawer.back(), true); assert.equal(level(), '1')
  assert.equal(drawer.back(), true); assert.equal(level(), '0')
  find('dsc-chip').click()
  click('移除参考 1：水墨'); click('清除选区')
  assert.deepEqual([state.items, state.refs], [[], []])
  click('范围：仅选中元素'); assert.equal(level(), '0')
  click('对话 ↑'); click('添加参考')
  assert.deepEqual(tools, ['scope', 'references'])
  assert.deepEqual(calls, [])
})

test('合并草稿含换行预检通过才提交范围，拒绝保留原稿，成功写入后先关闭再展开聚焦', t => {
  const { api, drawer, input, find, notices, calls } = setup(t)
  const level = () => find('ds-chat').getAttribute('data-level')
  const steps = []
  api.close = () => { steps.push(['关闭', level(), input.value]); return true }
  input.focus = () => steps.push(['聚焦', level()])
  const commit = accepted => () => { steps.push(['范围', input.value]); return accepted }
  input.typeText('原稿')
  assert.equal(drawer.compose('字'.repeat(3998), commit(true)), false)
  assert.match(notices.at(-1), /4000/)
  assert.deepEqual(steps, [])
  assert.equal(drawer.compose('追加', commit(false)), false)
  assert.match(notices.at(-1), /范围/)
  assert.deepEqual(steps, [['范围', '原稿']])
  assert.equal(input.value, '原稿')
  assert.equal(level(), '0')
  assert.equal(drawer.compose('追加', commit(true)), true)
  assert.equal(notices.at(-1), '', '重试成功后立即清除上次拒绝提示')
  assert.deepEqual(steps, [['范围', '原稿'], ['范围', '原稿'], ['关闭', '0', '原稿\n追加'], ['聚焦', '1']])
  assert.deepEqual(input.selection, [5, 5])
  assert.deepEqual(calls, [])
})

test('长稿超限不改变滚动位置，缩短重试后光标和视口都到末尾', t => {
  const { drawer, input } = setup(t)
  input.typeText('稿'.repeat(3800))
  input.scrollHeight = 8802
  input.clientHeight = 62
  input.scrollTop = 120
  input.setSelectionRange = (start, end) => { input.selection = [start, end]; input.scrollTop = 0 }
  assert.equal(drawer.compose('字'.repeat(200)), false)
  assert.equal(input.scrollTop, 120)
  assert.equal(drawer.compose('字'.repeat(168)), true)
  assert.equal(input.focused, true)
  assert.deepEqual(input.selection, [3969, 3969])
  assert.ok(input.scrollTop + input.clientHeight >= input.scrollHeight)
})

test('发送核对期间暂时不能编辑，预填不提交范围、不关面板也不抢焦点', async t => {
  const { api, drawer, input, click, find, notices } = setup(t)
  const steps = []
  api.close = () => { steps.push('关闭'); return true }
  input.typeText('待发送')
  click('发送')
  assert.equal(input.disabled, true)
  assert.equal(drawer.compose('新草稿', () => { steps.push('范围'); return true }), false)
  assert.match(notices.at(-1), /编辑/)
  assert.deepEqual(steps, [])
  assert.equal(input.value, '待发送')
  assert.equal(!!input.focused, false)
  assert.equal(find('ds-chat').getAttribute('data-level'), '0')
  await flush()
})

test('无页面和无会话有明确入口；不可绕开阻塞、空草稿或超长校验', async t => {
  const { state, drawer, input, status, calls, tools, send, click, api, notices } = setup(t, { state: { source: null, sessionId: '' } })
  await send('   '); assert.equal(input.value, '   ')
  await send(); assert.match(status(), /新建/)
  click('新建设计'); click('对话 ↑'); click('按会话打开')
  state.source = fixture().source; drawer.sync(); await send()
  assert.deepEqual(tools, ['new', 'session', 'session'])
  state.sessionId = 'synthetic'; drawer.sync()
  api.blocked = () => true; await send(); assert.match(notices[0], /取消/)
  api.blocked = () => false; await send('a'.repeat(4001)); assert.match(status(), /4000/)
  assert.deepEqual(calls, [])
})

test('生成结构化本地上下文；只发目标文件、选区、锁定、标注、参考和用户要求，不含整页与额外字段', () => {
  const state = fixture()
  state.items[0].ignored = '未选字段'
  state.refs[0].ignored = '未选字段'
  const message = requestFor(state, '  统一按钮  ', since)
  assert.match(message.text, /我的修改要求：统一按钮/)
  assert.doesNotMatch(message.text, /整页|未选字段/)
  const data = JSON.parse(message.text.split('\n').at(-1))
  assert.equal(data.页面, path)
  assert.deepEqual(data.目标文件, state.targets)
  assert.equal(data.选中元素[0].selector, '#action')
  assert.equal(data.锁定约束, state.locked)
  assert.equal(data.标注, state.notes)
  assert.equal(data.参考[0].description, '黑白色')
  assert.equal(data.版本, 'v1')
  state.items[0].rect.x = 10
  assert.equal(message.focus[0].rect.x, 0)
  state.items = []; state.region = { x: 80, y: 50, width: 55, height: 55 }
  assert.deepEqual(requestFor(state, '改', since).focus, [{ rect: state.region }])
})

test('拒绝越界、编码路径、空选区、无会话、不完整字符和上下文超限；不截断保护条件', () => {
  for (const value of ['/synthetic-x/b.html', '/synthetic/x/../b.html', '/synthetic/a\\b', '/synthetic/%2e%2e/a.html', '/synthetic//a.html', '/synthetic/a?b', 'x']) {
    assert.throws(() => requestFor({ ...fixture(), targets: [value] }, '修改', since), ChatProblem)
  }
  for (const fields of [{ items: [] }, { sessionId: '' }, { contextKey: '' }, { locked: 'a'.repeat(32000) }]) {
    assert.throws(() => requestFor({ ...fixture(), ...fields }, '修改', since), ChatProblem)
  }
  for (const value of ['   ', 'x\0', '\ud800', 'x'.repeat(4001)]) assert.throws(() => requestFor(fixture(), value, since), ChatProblem)
})

test('仅使用宿主显式状态显示细节；未知处理状态降级、轮次回退和错误不冒充成功', () => {
  const parse = run => readRun({ sessionId: 'a', run }, 'a')
  for (const [status, label] of [['thinking', '思考'], ['reading_design', '读取'], ['writing', '修改'], ['unreported', '正在处理']]) {
    assert.match(parse({ ...working, status }).label, new RegExp(label))
  }
  assert.equal(parse({ ...done, error: 'failed' }).phase, 'failed')
  assert.equal(parse({ ...working, status: 'waiting_for_approval' }).phase, 'waiting')
  assert.equal(parse({ ...working, status: 'queued' }).phase, 'queued')
  assert.equal(parse(null).phase, 'idle')
  assert.throws(() => parse({ ...done, startedAt: since + 50 }), ChatProblem)
  assert.throws(() => parse({ ...done, sessionId: 'b' }), ChatProblem)
  assert.throws(() => parse({ status: '???' }), ChatProblem)
  const job = { baseline: parse(old), sentAt: since }
  assert.equal(track(job, parse(old)), 'pending')
  assert.equal(track(job, parse({ status: 'success' })), 'unconfirmed')
  assert.equal(track(job, parse(working)), 'working')
  assert.throws(() => track(job, parse(old)), ChatProblem)
  assert.throws(() => track(job, parse({ ...done, startedAt: since + 1 })), ChatProblem)
})

test('只有匹配当前请求且未出现后续用户轮次的 AI 正文可展示；不混入工具、旧消息和别的会话', () => {
  const text = '自'.repeat(9000)
  const user = { role: 'user', content: text.slice(0, 8000) }
  const ai = { role: 'assistant', content: '新回复' }
  const other = { role: 'user', content: '其他问题' }
  const read = messages => replyFor({ sessionId: 'a', messages }, 'a', text)
  assert.equal(read([other, ai, user, { role: 'tool', content: '工具' }, ai]), '新回复')
  assert.equal(read([user, ai, other, ai]), '')
  assert.equal(read([ai]), '')
  assert.equal(read([user, { ...ai, sessionId: 'b' }]), '')
  assert.equal(replyFor({ sessionId: 'b', messages: [user, ai] }, 'a', text), '')
})

test('确认入队、旧轮、排队、工作、等待、完成，严格先刷新后版本，支持定位、对比、撤销、详情和高亮回收', async t => {
  const ctx = setup(t, { runs: [old, old, { status: 'queued' }, working, { ...working, status: 'waiting_approval' }, done] })
  const { drawer, calls, tools, lights, statuses, status, texts, input, click, find, tick } = ctx
  input.typeText('修改'); click('发送'); click('发送')
  assert.equal(drawer.busy(), true)
  await flush()
  assert.equal(texts.length, 1); assert.equal(texts[0].sessionId, 'session-a')
  assert.equal(statuses.some(text => text.includes('排队')), false); assert.match(status(), /等待本轮/)
  input.typeText('下一轮草稿'); click('发送'); assert.equal(texts.length, 1)
  await tick(); assert.match(status(), /排队/)
  await tick(); assert.equal(status(), 'AI 正在处理')
  assert.equal(lights[0].tone, 'active')
  await tick(); assert.match(status(), /等待确认/)
  assert.equal(calls.includes('refresh'), false)
  await tick()
  assert.equal(status(), '页面已更新'); assert.equal(drawer.busy(), false)
  assert.deepEqual(calls.filter(name => ['before', 'send', 'refresh', 'after'].includes(name)), ['before', 'send', 'refresh', 'after'])
  assert.deepEqual(calls.find(Array.isArray), ['list', { limit: 12, after: since - 1 }])
  assert.equal(input.value, '下一轮草稿'); assert.equal(find('dsc-reply').textContent, `AI 回复：${marker}`)
  assert.equal(lights.at(-1).tone, 'good'); assert.equal(lights.at(-1).items[0].selector, '#action')
  click('定位修改'); await tick(2200); assert.deepEqual(lights.at(-1).items, [])
  click('前后对比'); click('撤销'); click('详情')
  assert.equal(find('ds-chat').getAttribute('data-level'), '2')
  assert.deepEqual(tools, ['compare', 'undo'])
  ctx.state.fingerprint = 'v3'; drawer.sync(); assert.equal(find('dsc-actions').hidden, true)
})

test('A/B 会话轮次隔离：仅跟踪绑定的 A，A 自身换 runId 仍 stale', async t => {
  const ctx = setup(t)
  const { api, state, send, tick, status, texts, find } = ctx
  const a = [idle, { ...working, runId: 'a-run-1', startedAt: since + 1 },
    { ...done, runId: 'a-run-1', startedAt: since + 1, finishedAt: since + 2 }]
  const b = { sessionId: 'session-b', runs: [{ ...working, runId: 'b-run-1' }, { ...done, runId: 'b-run-2', startedAt: since + 2, finishedAt: since + 3 }] }
  const runs = [], contexts = [], messages = [], refreshes = []
  let bRun
  api.aicode.chat.getRunState = async sessionId => {
    runs.push(sessionId)
    bRun = b.runs.shift() || bRun
    return { sessionId, run: a.shift() }
  }
  api.aicode.context = async (...args) => {
    contexts.push([args, state.sessionId])
    return { workspace: state.workspace, contextKey: state.contextKey, sessionId: state.sessionId }
  }
  api.aicode.chat.listMessages = async sessionId => {
    messages.push(sessionId)
    return { sessionId, messages: [{ role: 'user', content: texts.at(-1)?.text }, { role: 'assistant', content: marker }] }
  }
  api.refresh = async (...args) => { refreshes.push([args, state.sessionId]); return true }

  await send('只修改 A')
  assert.match(status(), /正在处理/)
  assert.equal(b.sessionId, 'session-b')
  assert.equal(bRun.runId, 'b-run-2')
  assert.equal(bRun.status, 'success')
  await tick()
  assert.equal(status(), '页面已更新')
  assert.deepEqual(runs, ['session-a', 'session-a', 'session-a'])
  assert.ok(contexts.every(([args, sessionId]) => !args.length && sessionId === 'session-a'))
  assert.deepEqual(messages, ['session-a'])
  assert.deepEqual(refreshes, [[[], 'session-a']])
  assert.equal(find('dsc-reply').textContent, `AI 回复：${marker}`)

  const job = { baseline: readRun({ sessionId: 'session-a', run: idle }, 'session-a'), sentAt: since }
  assert.equal(track(job, readRun({ sessionId: 'session-a', run: { ...working, runId: 'a-run-1', startedAt: since + 1 } }, 'session-a')), 'working')
  assert.throws(() => track(job, readRun({ sessionId: 'session-a', run: { ...working, runId: 'a-run-2', startedAt: since + 1 } }, 'session-a')), /会话轮次已变化/)
})

for (const [name, configure, expected] of [
  ['运行中', (api, state) => { api.aicode.chat.getRunState = async () => ({ sessionId: state.sessionId, run: working }) }, /正在处理/],
  ['错会话', api => { api.aicode.context = async () => ({ ...fixture(), sessionId: 'b' }) }, /会话/],
  ['错工作区', api => { api.aicode.context = async () => ({ ...fixture(), workspace: '/other' }) }, /工作区/],
  ['错上下文', api => { api.aicode.context = async () => ({ ...fixture(), contextKey: 'b' }) }, /会话/],
  ['发送前退到后台', api => { api.aicode.context = async () => ({ ...fixture(), visible: false }) }, /前台/],
  ['快照失败', api => { api.beforeAI = async () => null }, /快照/],
  ['快照期间改选区', (api, state) => { api.beforeAI = async () => { state.items[0].selector = '#other'; return {} } }, /修改范围/],
  ['快照期间变版本', (api, state) => { api.beforeAI = async () => { state.fingerprint = 'external'; return {} } }, /修改范围/],
  ['快照期间切换宿主会话', api => { api.beforeAI = async () => { api.aicode.context = async () => ({ ...fixture(), sessionId: 'b' }); return {} } }, /会话/],
]) test(`${name}：不发送，保留草稿`, async t => {
  const { api, state, send, texts, input, drawer, status } = setup(t)
  configure(api, state)
  await send('待核实')
  assert.match(status(), expected)
  assert.equal(input.value, '待核实'); assert.equal(drawer.busy(), false); assert.deepEqual(texts, [])
})

for (const [name, response] of [['拒绝', { sessionId: 'session-a', accepted: false }], ['不匹配', { sessionId: 'session-b', accepted: true }], ['断线', null]]) {
  test(`发送${name}：保留草稿，不展示完成`, async t => {
    const { api, send, calls, status, drawer, input } = setup(t)
    api.aicode.chat.sendMessage = async () => { if (!response) throw Error('synthetic'); return response }
    await send(); assert.match(status(), /核对/); assert.equal(input.value, '改为橙色')
    assert.equal(drawer.busy(), false); assert.equal(calls.includes('refresh'), false)
  })
}

for (const [name, failed, expected] of [['失败', { status: 'failed' }, /失败/], ['刷新失败', done, /保留原画面/], ['未改动', done, /未确认本页变化/]]) {
  test(`${name}：不展示已更新与操作条`, async t => {
    const { api, send, calls, find, status, drawer } = setup(t, { runs: [idle, failed] })
    if (name === '刷新失败') api.refresh = async () => false
    if (name === '未改动') api.afterAI = async () => false
    await send(); assert.match(status(), expected)
    assert.equal(drawer.busy(), false); assert.ok(find('dsc-actions').hidden)
    assert.equal(calls.includes('after'), false)
  })
}

test('后台完成后等前台画布就绪再核验原轮次，保留原快照且只发送一次', async t => {
  const { api, host, send, tick, calls, status, drawer, find } = setup(t, { runs: [idle, working, done, done] })
  const doc = host.ownerDocument
  const events = []
  api.aicode.browser = { diagnose: event => events.push(event) }
  await send()
  doc.hidden = true
  await tick()
  assert.match(status(), /等待工作台恢复/)
  assert.equal(drawer.busy(), true)
  assert.equal(calls.includes('refresh'), false)
  let ready = false
  api.refreshReady = () => ready
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.equal(calls.includes('refresh'), false)
  ready = true
  await tick(250)
  assert.equal(status(), '页面已更新')
  assert.equal(find('dsc-actions').hidden, false)
  assert.deepEqual(events, ['chat.deferred', 'chat.updated'])
  assert.deepEqual(calls.filter(c => ['send', 'before', 'refresh', 'after'].includes(c)), ['before', 'send', 'refresh', 'after'])
})

test('刷新途中切后台，恢复后重新取图但不再请求 AI', async t => {
  const { api, host, send, calls, status, texts } = setup(t, { runs: [idle, done, done] })
  const refresh = api.refresh
  api.refresh = async () => { host.ownerDocument.hidden = true; return false }
  await send()
  assert.match(status(), /等待工作台恢复/)
  api.refresh = refresh
  host.ownerDocument.hidden = false
  host.ownerDocument.dispatchEvent(new Event('visibilitychange'))
  await flush()
  assert.equal(status(), '页面已更新')
  assert.equal(texts.length, 1)
  assert.equal(calls.filter(c => c === 'after').length, 1)
})

test('前台刷新异常后可重试，连点不重复生成版本或发消息', async t => {
  const { api, send, click, find, status, texts, calls } = setup(t, { runs: [idle, done, done] })
  const refresh = api.refresh
  api.refresh = async () => { throw Error('模拟加载失败') }
  await send()
  assert.equal(find('dsc-retry').hidden, false)
  api.refresh = refresh
  click('重试刷新'); click('重试刷新')
  await flush()
  assert.equal(status(), '页面已更新')
  assert.equal(find('dsc-retry').hidden, true)
  assert.equal(texts.length, 1)
  assert.equal(calls.filter(c => c === 'after').length, 1)
})

for (const change of ['会话', '轮次', '销毁']) test(`等待前台期间${change}变化，不刷新或串入修改`, async t => {
  const { host, state, send, tick, calls, drawer, texts, timers } = setup(t, { runs: [idle, working, done, { ...done, finishedAt: since + 20 }] })
  await send()
  const doc = host.ownerDocument
  doc.hidden = true
  await tick()
  if (change === '会话') { state.sessionId = 'session-b'; drawer.sync() }
  if (change === '销毁') drawer.destroy()
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  await flush()
  assert.equal(calls.includes('refresh') || calls.includes('after'), false)
  assert.equal(texts.length, 1)
  assert.equal(timers.size, 0)
  assert.equal(drawer.busy(), false)
})

test('跨会话即清空抽屉、跟踪和草稿，迟到状态不会刷新、改写版本或回填回复', async t => {
  const { api, state, drawer, send, input, calls, status, find, timers } = setup(t)
  let resolve
  const gate = new Promise(r => { resolve = r })
  let first = true
  api.aicode.chat.getRunState = async sessionId => {
    const run = first ? idle : await gate
    first = false
    return { sessionId, run }
  }
  await send(); input.typeText('临时文字'); state.sessionId = 'session-b'; drawer.sync()
  assert.equal(input.value, ''); assert.match(status(), /停止跟踪/)
  resolve(done); await flush()
  assert.equal(find('dsc-request').textContent, ''); assert.equal(find('dsc-reply').textContent, '')
  assert.equal(timers.size, 0); assert.equal(calls.includes('refresh'), false)
})

test('收起状态仍显示真实用时，绑定会话待确认优先于 running，确认后恢复，不重复发送', async t => {
  const { api, send, tick, find, status, texts, calls, timers } = setup(t, { runs: [idle, working, working, done] })
  const originalRead = api.aicode.chat.getRunState
  const flags = [false, true, false, false]
  api.aicode.chat.getRunState = async id => ({ ...await originalRead(id), pendingApproval: flags.shift() })
  await send()
  assert.equal(find('ds-chat').getAttribute('data-level'), '0')
  assert.equal(find('dsc-status').getAttribute('data-tone'), 'approval')
  assert.match(status(), /等待确认.*原会话.*授权.*提问/)
  assert.equal(calls.includes('refresh'), false)
  await tick(1000)
  assert.equal(find('ds-ai-time').textContent, '已用 0:01')
  await tick()
  assert.equal(find('dsc-status').getAttribute('data-tone'), 'working')
  assert.equal(status(), 'AI 正在处理')
  await tick()
  assert.equal(status(), '页面已更新')
  assert.equal(texts.length, 1)
  assert.equal(find('ds-ai-time').hidden, true)
  assert.equal([...timers].some(timer => timer.ms === 1000), false)
})

test('宿主直连审批只读本会话，预检拦截未发草稿，跨会话和不可用时不干扰轮次', async t => {
  const { api, send, tick, status, input, texts, calls } = setup(t, { runs: [null, idle, working, done] })
  const ids = []
  api.aicode.chat.listApprovals = async id => {
    ids.push(id)
    if (ids.length === 1) return { plan: { sessionId: id, content: marker } }
    if (ids.length === 2) return { question: { sessionId: 'other' } }
    throw Error('unavailable')
  }
  await send()
  assert.match(status(), /原会话.*未发送/)
  assert.equal(status().includes(marker), false)
  assert.equal(input.value, '改为橙色')
  assert.equal(calls.includes('before'), false)
  await send(); assert.equal(status(), 'AI 正在处理')
  await tick(); assert.equal(status(), '页面已更新')
  assert.deepEqual(ids, Array(4).fill('session-a'))
  assert.equal(texts.length, 1)
})

test('审批不能绕过轮次检查，也不把旧轮次认成本轮', async t => {
  const { api, send, tick, status, calls } = setup(t, { runs: [old, old, { ...working, runId: 'a' }, { ...done, runId: 'b' }] })
  api.aicode.chat.listApprovals = async id => calls.includes('send') ? { tool: { sessionId: id } } : { tool: null }
  await send(); assert.match(status(), /等待确认/)
  await tick(); assert.match(status(), /等待确认/)
  await tick(); assert.match(status(), /轮次已变化/)
  assert.equal(calls.includes('refresh'), false)
})

test('回原会话确认期间页面休眠，恢复时先重查，不把计时器暂停当成轮询中断', async t => {
  const { send, tick, status, texts, drawer } = setup(t, { runs: [idle, { ...working, status: 'waiting_for_user' }, working, done] })
  await send(); assert.match(status(), /等待确认/)
  await tick(1000, 65_000)
  assert.equal(drawer.busy(), true)
  await tick(); assert.equal(status(), 'AI 正在处理')
  await tick(); assert.equal(status(), '页面已更新')
  assert.equal(texts.length, 1)
})

test('轮询挂起提示延迟，超时停止跟踪，迟到的成功不会刷新', async t => {
  const { api, send, tick, status, timers, calls, drawer } = setup(t)
  let resume
  api.aicode.chat.getRunState = async sessionId => ({ sessionId, run: calls.includes('send') ? await new Promise(resolve => { resume = resolve }) : null })
  await send()
  await tick(1000, 8500); assert.match(status(), /延迟/)
  await tick(1000, 37000); assert.match(status(), /轮询中断/)
  assert.equal(drawer.busy(), false)
  resume(done); await flush()
  assert.equal(calls.includes('refresh'), false)
  assert.equal(timers.size, 0)
})

test('断线只重查，不重发；三次不可用即停止跟踪', async t => {
  const { send, tick, status, texts, drawer, timers } = setup(t, { runs: [idle, Error(), Error(), Error()] })
  await send(); assert.match(status(), /重新查询/)
  await tick(); await tick(); assert.match(status(), /连接中断，请回原对话核对/)
  assert.equal(drawer.busy(), false); assert.equal(texts.length, 1); assert.equal(timers.size, 0)
})

test('无轮次凭据的成功状态超时不刷新，重复成功不算本轮', async t => {
  const { send, tick, status, calls, drawer } = setup(t, { runs: [old, old, { status: 'success' }] })
  await send(); await tick(1200, 30001); assert.match(status(), /未确认本轮/)
  assert.equal(drawer.busy(), false); assert.equal(calls.includes('refresh'), false)
})

test('运行中长期未结束会超时；销毁后不写入 DOM 或恢复计时器', async t => {
  const { send, tick, status, host, drawer, calls, timers } = setup(t, { runs: [idle, working] })
  await send(); await tick(1200, 21 * 60000); assert.match(status(), /超时/)
  assert.equal(calls.includes('refresh'), false)
  drawer.destroy(); drawer.sync(); assert.equal(drawer.compose('测试'), false)
  assert.equal(host.children.length, 0); assert.equal(timers.size, 0)
})
