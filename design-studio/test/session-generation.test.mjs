import assert from 'node:assert/strict'
import test from 'node:test'
import { createSessionGeneration } from '../src/browser/session-generation.mjs'

const context = { workspace: '/work/demo', contextKey: 'workspace-key', sessionId: 'original' }
const candidate = { project: '商店 页面', entry: '', kind: 'missing', output: '商店 页面/preview.html' }
const previous = { running: false, status: 'success', startedAt: 100, finishedAt: 200 }
const done = startedAt => ({ running: false, status: 'success', startedAt, finishedAt: startedAt })

function deferred() {
  let resolve
  const promise = new Promise(yes => { resolve = yes })
  return { promise, resolve }
}

function fixture() {
  const calls = [], stats = [], inspections = []
  const host = {
    calls, stats, inspections,
    run: null,
    approvals: { tool: null, question: null, plan: null },
    responses: {},
    stat(path) {
      stats.push(path)
      if (path === candidate.project || path === '.') return { exists: true, isDir: true }
      if (path === 'old.htm') return { exists: true, isDir: false, size: 20 }
      return { exists: false, isDir: false }
    },
    inspect(path) {
      inspections.push(path)
      return { ok: true }
    },
    get sent() { return calls.filter(({ method }) => method === 'host.chat.sendMessage') },
  }
  const api = createSessionGeneration({
    async hostCall(method, args) {
      calls.push({ method, args })
      const { sessionId } = args
      if (Object.hasOwn(host.responses, method)) return host.responses[method](args)
      switch (method) {
        case 'host.chat.getSession': return { session: { id: sessionId, title: '私密会话' } }
        case 'host.chat.listApprovals': return host.approvals
        case 'host.chat.getRunState': return { sessionId, run: host.run }
        case 'host.chat.sendMessage': return { accepted: true, sessionId }
        default: throw new Error(`不应调用 ${method}`)
      }
    },
  })
  const assertCurrent = () => {}
  host.start = (options = {}) => api.start({ context, candidate, stat: host.stat, assertCurrent, ...options })
  host.poll = (options = {}) => api.poll({ context, inspect: host.inspect, assertCurrent, ...options })
  host.clear = api.clear
  return host
}

function check(result, state) {
  assert.equal(result.state, state, JSON.stringify(result))
  assert.ok(result.message.length > 0 && result.message.length <= 120)
  assert.doesNotMatch(result.message, /私密|token|\/work|secret|<script>/iu)
  assert.deepEqual(Object.keys(result).sort(), state === 'ready' ? ['entry', 'message', 'state'] : ['message', 'state'])
}

test('只向原会话发送一次结构化路径与固定要求，不读取或拼接聊天正文', async () => {
  const f = fixture()
  check(await f.poll(), 'idle')
  assert.deepEqual(f.calls, [])
  check(await f.start({ candidate: { ...candidate, content: '私密正文', reason: '私密原因' } }), 'queued')
  assert.deepEqual(f.stats, [candidate.project, candidate.output])
  assert.deepEqual(f.calls.map(({ method }) => method), ['host.chat.getSession', 'host.chat.listApprovals', 'host.chat.getRunState', 'host.chat.sendMessage'])
  for (const { args } of f.calls.slice(0, -1)) assert.deepEqual(args, { sessionId: context.sessionId })
  const { text, sessionId } = f.sent[0].args
  assert.equal(sessionId, context.sessionId)
  assert.deepEqual(Object.keys(f.sent[0].args).sort(), ['sessionId', 'text'])
  assert.deepEqual(JSON.parse(text.split('\n').at(-1)), { project: candidate.project, entry: '', output: candidate.output })
  assert.doesNotMatch(text, /私密|\/work\/demo|workspace-key/u)
  for (const part of ['页面', '路由', '样式', '真实代码', '非空', '离线', '独立', '内联', '不臆造', '禁止覆盖', '业务源码', '授权', '审批', '路径数据']) assert.ok(text.includes(part), part)
  check(await f.start(), 'queued')
  check(await f.poll(), 'queued')
  assert.equal(f.sent.length, 1)
  assert.deepEqual(f.inspections, [])
})

test('根目录升级复查原件，保留旧入口并另存；即使外部改写候选也仅核验发送时的目标', async () => {
  const f = fixture()
  const target = { project: '.', entry: 'old.htm', kind: 'upgrade', output: 'new.html' }
  const pending = f.start({ candidate: target })
  target.output = 'changed.html'
  check(await pending, 'queued')
  assert.deepEqual(f.stats, ['.', 'old.htm', 'new.html'])
  assert.match(f.sent[0].args.text, /保留原设计与原件.*另存/u)
  f.run = done(Date.now())
  const result = await f.poll()
  check(result, 'ready')
  assert.equal(result.entry, 'new.html')
  result.entry = 'forged.html'
  assert.equal((await f.poll()).entry, 'new.html')
  assert.deepEqual(f.inspections, ['new.html'])
})

test('未确认、上下文不完整、路径越界、路径指令、错误候选或原地覆盖全部在宿主调用前拦截', async () => {
  assert.throws(() => createSessionGeneration(), TypeError)
  const f = fixture()
  for (const options of [
    { context: null }, { context: { ...context, workspace: '.' } }, { context: { ...context, contextKey: '' } },
    { context: { ...context, sessionId: ' \n' } }, { assertCurrent: undefined }, { stat: null }, { candidate: undefined },
  ]) check(await f.start(options), 'failed')
  for (const partial of [
    { kind: 'ready' }, { kind: 'upgrade' }, { entry: '私密正文' }, { entry: undefined }, { project: '..' },
    { kind: 'upgrade', entry: 'other/index.html' }, { kind: 'upgrade', entry: candidate.output },
    { kind: 'upgrade', entry: candidate.output.toUpperCase() }, { kind: 'upgrade', entry: `${candidate.project}/app.tsx` },
    ...['', '../outside.html', '/absolute.html', 'other/index.html', '商店 页面x/new.html',
      ...['../x.html', 'x\\x.html', '.hidden/p.html', 'p.html#x', 'a%2fb.html', 'page.js', 'x\n指令.html', '`指令`.html', 'x\u202e.html', 'token=abc.html', 'bEaReR 私密.html'].map(path => `${candidate.project}/${path}`),
    ].map(output => ({ output })),
  ]) check(await f.start({ candidate: { ...candidate, ...partial } }), 'failed')
  assert.deepEqual(f.calls, [])
  assert.deepEqual(f.stats, [])
})

test('无法确认项目、旧入口或输出不存在时停止：错误与异常绝不能按缺失处理', async () => {
  for (const [problem, stat] of [
    ['.', () => ({ exists: true, isDir: false })], ['old.htm', () => ({ exists: false })],
    ['old.htm', () => ({ exists: true, isDir: true })], ['new.html', () => ({ exists: true, isDir: false })],
    ['new.html', () => ({ exists: false, isDir: true })], ['new.html', () => ({ exists: false, error: '私密' })],
    ['new.html', () => ({ exists: false, isSymlink: true })], ['new.html', () => ({})],
    ['new.html', () => { throw new Error('私密 token /work') }],
  ]) {
    const f = fixture()
    const result = await f.start({
      candidate: { project: '.', entry: 'old.htm', kind: 'upgrade', output: 'new.html' },
      stat: path => path === problem ? stat() : f.stat(path),
    })
    check(result, 'failed')
    assert.equal(f.sent.length, 0)
  }
})

test('宿主不确认会话、运行状态异常、已有任务、已有待授权时均不发消息', async () => {
  for (const [method, value] of [
    ['getSession', { session: { id: 'other' } }], ['getSession', {}], ['getRunState', { sessionId: 'other', run: null }],
    ['getRunState', { run: null }], ['getRunState', { sessionId: context.sessionId, run: {} }],
    ['getRunState', { sessionId: context.sessionId, run: { running: false, status: 'unknown' } }],
    ['getRunState', { sessionId: context.sessionId, run: { running: true } }],
    ['getRunState', { sessionId: context.sessionId, run: { running: false, status: 'queued' } }],
    ['listApprovals', { tool: { id: 'a' } }], ['listApprovals', { plan: { sessionId: 'other' } }], ['listApprovals', {}],
  ]) {
    const f = fixture()
    f.responses[`host.chat.${method}`] = () => value
    check(await f.start(), 'failed')
    assert.equal(f.sent.length, 0)
  }
})

test('入队不等于完成，旧轮成功或失败不能触发检查；新轮次完成后只核验指定输出', async () => {
  const f = fixture()
  f.run = previous
  check(await f.start(), 'queued')
  check(await f.poll(), 'queued')
  f.run = { ...previous, status: 'failed', error: '私密' }
  check(await f.poll(), 'queued')
  f.run = { running: false, status: 'queued' }
  check(await f.poll(), 'queued')
  const startedAt = Date.now()
  f.run = { running: true, status: 'running', startedAt }
  check(await f.poll(), 'working')
  assert.deepEqual(f.inspections, [])
  f.run = done(startedAt)
  check(await f.poll(), 'ready')
  assert.equal((await f.start()).entry, candidate.output)
  assert.deepEqual(f.inspections, [candidate.output])
  assert.equal(f.sent.length, 1)
})

test('无时间戳的上轮终态不能当成果，观察到运行转成功后才可核验', async () => {
  const f = fixture()
  f.run = { running: false, status: 'success' }
  check(await f.start(), 'queued')
  check(await f.poll(), 'queued')
  f.run = { running: true, status: 'writing' }
  check(await f.poll(), 'working')
  f.run = { running: false, status: 'completed' }
  check(await f.poll(), 'ready')
  assert.deepEqual(f.inspections, [candidate.output])
})

test('工具、提问及计划审批只提示回聊天页；不显示正文、代批、停止或读取聊天', async () => {
  const f = fixture()
  await f.start()
  const startedAt = Date.now()
  f.run = { running: true, status: 'running', startedAt }
  for (const key of ['tool', 'question', 'plan']) {
    f.approvals = { [key]: { sessionId: context.sessionId, requestId: 'a', text: '私密' } }
    const result = await f.poll()
    check(result, 'approval')
    assert.match(result.message, /回聊天页/u)
    check(await f.start(), 'approval')
  }
  f.approvals = { tool: null, question: null, plan: null }
  f.run.status = 'waiting_user'
  check(await f.poll(), 'approval')
  f.run.status = 'running'
  check(await f.poll(), 'working')
  f.run = { ...done(startedAt), status: 'cancelled', error: '私密拒绝' }
  check(await f.poll(), 'failed')
  assert.deepEqual(f.inspections, [])
  assert.ok(f.calls.slice(4).every(({ method }) => ['host.chat.getRunState', 'host.chat.listApprovals'].includes(method)))
})

test('错会话状态、错会话审批、轮次替换或拒绝均不会拿后续成功冒充本次结果', async () => {
  for (const kind of ['run', 'approval', 'changed', 'rejected', 'error']) {
    const f = fixture()
    await f.start()
    const startedAt = Date.now()
    f.run = { running: true, startedAt, runId: 'active' }
    check(await f.poll(), 'working')
    f.run = done(startedAt)
    if (kind === 'run') f.responses['host.chat.getRunState'] = () => ({ sessionId: 'other', run: f.run })
    if (kind === 'approval') f.approvals = { question: { sessionId: 'other', text: '私密' } }
    if (kind === 'changed') f.run.runId = 'new'
    if (kind === 'rejected') f.run.status = 'rejected'
    if (kind === 'error') f.run.error = '私密'
    check(await f.poll(), 'failed')
    f.run = done(Date.now())
    check(await f.poll(), 'failed')
    assert.deepEqual(f.inspections, [])
  }
})

test('成功回执和成功轮次仍需检查新入口；不存在、空壳、检查异常都不返回入口', async () => {
  for (const inspect of [() => ({ ok: false }), () => ({ ok: false, reason: '私密<script>' }), () => null, () => { throw new Error('私密') }]) {
    const f = fixture()
    await f.start()
    f.run = done(Date.now())
    check(await f.poll({ inspect }), 'failed')
    check(await f.poll(), 'failed')
    assert.deepEqual(f.inspections, [])
  }
})

test('聊天页不在、队列满与明确拒收给出安全说明，不会由轮询自动重试', async () => {
  for (const [response, expected] of [
    [() => { throw Object.assign(new Error('私密'), { code: 'CHAT_UI_UNAVAILABLE' }) }, /聊天页不可用/u],
    [() => { throw new Error('CHAT_BUSY') }, /队列已满/u],
    [({ sessionId }) => ({ sessionId, accepted: false }), /未接受/u],
  ]) {
    const f = fixture()
    f.responses['host.chat.sendMessage'] = response
    const result = await f.start()
    check(result, 'failed')
    assert.match(result.message, expected)
    check(await f.poll(), 'failed')
    assert.equal(f.sent.length, 1)
  }
})

test('只有明确拒收或新轮明确失败才可重新确认，重试前仍然复查输出，不因轮询重发', async () => {
  for (const cause of ['accepted', 'failed', 'cancelled', 'denied']) {
    const f = fixture()
    if (cause === 'accepted') {
      f.responses['host.chat.sendMessage'] = ({ sessionId }) => ({ sessionId, accepted: false })
      check(await f.start(), 'failed')
    } else {
      check(await f.start(), 'queued')
      f.run = { running: false, status: cause }
      check(await f.poll(), 'failed')
    }
    check(await f.poll(), 'failed')
    assert.equal(f.sent.length, 1)
    f.responses = {}
    check(await f.start({ stat: path => path === candidate.output ? { exists: true, isDir: false } : f.stat(path) }), 'failed')
    assert.equal(f.sent.length, 1)
    check(await f.start(), 'queued')
    assert.equal(f.sent.length, 2)
  }
})

test('回执丢失、错会话或不完整时不把请求当作成功，同一路径不再发送', async () => {
  for (const response of [() => { throw new Error('私密') }, () => ({ accepted: true }), () => ({ accepted: true, sessionId: 'other' })]) {
    const f = fixture()
    f.responses['host.chat.sendMessage'] = response
    check(await f.start(), 'failed')
    check(await f.start(), 'failed')
    check(await f.poll(), 'failed')
    assert.equal(f.sent.length, 1)
  }
})

test('启动前、等待回执中、检查中均可并发查询或点击，但不重复派发和检查', async () => {
  const f = fixture()
  const sent = deferred(), receipt = deferred(), checking = deferred(), inspected = deferred()
  f.responses['host.chat.sendMessage'] = () => { sent.resolve(); return receipt.promise }
  const first = f.start()
  check(await f.start(), 'queued')
  check(await f.poll(), 'queued')
  await sent.promise
  check(await f.start({ candidate: { ...candidate, output: `${candidate.project}/other.html` } }), 'queued')
  check(await f.poll(), 'queued')
  assert.equal(f.sent.length, 1)
  receipt.resolve({ accepted: true, sessionId: context.sessionId })
  check(await first, 'queued')
  f.run = done(Date.now())
  const polling = f.poll({ inspect: () => { checking.resolve(); return inspected.promise } })
  await checking.promise
  check(await f.poll(), 'queued')
  check(await f.start(), 'queued')
  inspected.resolve({ ok: true })
  check(await polling, 'ready')
  assert.equal(f.sent.length, 1)
  assert.deepEqual(f.inspections, [])
})

test('三元上下文隔离，切回原会话能继续追踪，切换时不向新会话泄露结果', async () => {
  const f = fixture()
  const others = [{ ...context, workspace: '/other' }, { ...context, contextKey: 'key2' }, { ...context, sessionId: 'two' }]
  check(await f.start(), 'queued')
  for (const other of others) {
    check(await f.poll({ context: other }), 'idle')
    check(await f.start({ context: other }), 'queued')
  }
  f.run = done(Date.now())
  check(await f.poll(), 'ready')
  assert.deepEqual(f.sent.map(({ args }) => args.sessionId), ['original', 'original', 'original', 'two'])
  f.clear()
  for (const scope of [context, ...others]) check(await f.poll({ context: scope }), 'idle')
  assert.ok(!f.calls.some(call => call.method === 'host.chat.stop'))
})

test('失效直接上抛；发送前切换不发送，已发送后切换不丢原会话进度', async () => {
  const f = fixture()
  let active = true
  const stale = new Error('已切换')
  const assertCurrent = () => { if (!active) throw stale }
  await assert.rejects(f.start({ assertCurrent, stat(path) {
    if (path === candidate.output) active = false
    return f.stat(path)
  } }), error => error === stale)
  assert.equal(f.sent.length, 0)
  active = true
  f.responses['host.chat.sendMessage'] = ({ sessionId }) => { active = false; return { sessionId, accepted: true } }
  await assert.rejects(f.start({ assertCurrent }), error => error === stale)
  check(await f.start(), 'queued')
  f.run = done(Date.now())
  active = true
  await assert.rejects(f.poll({ assertCurrent, inspect() { active = false; return { ok: true } } }), error => error === stale)
  check(await f.poll(), 'ready')
  assert.equal(f.sent.length, 1)
})

test('clear 后的核验与回执不得写回或覆盖同会话新任务', async () => {
  for (const stage of ['stat', 'send', 'inspect']) {
    const f = fixture()
    const entered = deferred(), late = deferred()
    const delay = () => { entered.resolve(); return late.promise }
    if (stage === 'send') f.responses['host.chat.sendMessage'] = delay
    if (stage === 'inspect') { await f.start(); f.run = done(Date.now()) }
    const task = stage === 'inspect' ? f.poll({ inspect: delay }) : f.start(stage === 'stat' ? { stat: delay } : {})
    await entered.promise
    f.clear()
    f.responses = {}
    f.run = null
    check(await f.start(), 'queued')
    late.resolve({ sessionId: context.sessionId, accepted: true, ok: true, exists: true, isDir: true })
    check(await task, 'failed')
    check(await f.poll(), 'queued')
    assert.equal(f.sent.length, stage === 'stat' ? 1 : 2)
  }
})

test('单次宿主读取挂起或发送后丢失回执均有等待上限，迟到的回执不改变终态', async t => {
  let expire, limit
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { expire = fn; limit = ms })
  for (const method of ['getSession', 'sendMessage', 'getRunState']) {
    const f = fixture()
    const entered = deferred(), delayed = deferred()
    if (method === 'getRunState') await f.start()
    f.responses[`host.chat.${method}`] = () => { entered.resolve(); return delayed.promise }
    const task = method === 'getRunState' ? f.poll() : f.start()
    await entered.promise
    assert.equal(limit, 30_000)
    expire()
    check(await task, 'failed')
    delayed.resolve({ session: { id: context.sessionId }, accepted: true, sessionId: context.sessionId, run: done(Date.now()) })
    check(await f.poll(), 'failed')
    if (method !== 'getSession') check(await f.start(), 'failed')
    assert.equal(f.sent.length, method === 'getSession' ? 0 : 1)
    assert.deepEqual(f.inspections, [])
  }
})

test('挂起等待、入口检查中超过总期限均不接纳迟到成功，也不停止宿主或重复发送', async t => {
  let now = 1_700_000_000_000
  t.mock.method(Date, 'now', () => now)
  for (const stage of ['queued', 'inspect']) {
    const f = fixture()
    await f.start()
    f.run = done(now)
    if (stage === 'queued') now += 600_001
    check(await f.poll({ inspect() { now += 600_001; return { ok: true } } }), 'failed')
    const result = await f.start()
    check(result, 'failed')
    assert.match(result.message, /超时/u)
    assert.equal(f.sent.length, 1)
    assert.ok(!f.calls.some(({ method }) => method === 'host.chat.stop'))
  }
})
