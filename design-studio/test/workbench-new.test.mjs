import assert from 'node:assert/strict'
import test from 'node:test'
import { createNewDesign } from '../src/ui/studio-new.mjs'
import { importTypeScript } from './unit/support/load-typescript.mjs'

const { module: design } = await importTypeScript('src/features/new-design/index.ts')
const flush = () => new Promise(resolve => setImmediate(resolve))
const output = '/work/demo/index.html'
const present = { exists: true, isDir: false, size: 40 }

function element(tag) {
  return Object.assign(new EventTarget(), {
    tag, dataset: {}, ownerDocument: { createElement: element }, children: [],
    append(...children) { this.children.push(...children) },
    setAttribute(key, value) { this[key] = value },
    fire(event) { this.dispatchEvent(new Event(event)) },
    all() { return [this, ...this.children.flatMap(child => child.all())] },
  })
}

async function setup(t, options = {}) {
  const state = { workspace: '/work', sessionId: 'original', contextKey: 'work-key', source: null, refs: [], ...options.state }
  const sent = [], created = [], opened = [], bound = [], checked = [], statuses = [], notices = [], tools = []
  const runs = options.runs || [null, { status: 'completed', runId: 'new' }]
  let panel, closed, index = 0
  const chat = {
    async createSession(args) { created.push(args); return { session: { id: 'created' } } },
    async getRunState(sessionId) { return { sessionId, run: runs[Math.min(index++, runs.length - 1)] } },
    async sendMessage(sessionId, text) { sent.push({ sessionId, text }); return { sessionId, accepted: true, ...options.response } },
  }
  const host = {
    chat,
    async context() { return { ...state, visible: true } },
    fs: { async stat(path, args) { checked.push([path, args]); return sent.length ? present : { exists: false } } },
    async invoke(method, { path, verifyPath }) {
      assert.equal(method, 'ui.studio.preview')
      assert.equal(verifyPath, true)
      return { kind: 'aicode-preview', sanitized: true, ok: true, status: 'ready', source: { url: path },
        entry: path.slice(6), srcdoc: '<html><body>可预览正文</body></html>', ...options.preview }
    },
  }
  const api = {
    aicode: host, state: () => state,
    sheet(title, close) { assert.equal(title, '新建设计'); closed?.(); closed = close; return panel = element('div') },
    close() { closed?.(); closed = null }, tool(id) { tools.push(id) },
    status(text, tone, time) { statuses.push({ text, tone, time }) }, notice(text) { notices.push(text) },
    async openPath(path, siblings, isCurrent, signal) {
      if (!isCurrent() || signal.aborted) return false
      opened.push([path, siblings]); state.source = { id: 'result', url: path }; return true
    },
    async bind(id, path) { bound.push([id, path]); state.sessionId = id; return true },
  }
  const module = createNewDesign(api, options.load || (async () => design))
  t.after(() => module.destroy())
  await module.open()
  const find = predicate => panel.all().find(predicate)
  const field = key => find(el => el.name === key)
  const change = (key, value) => {
    const node = field(key)
    node.value = value
    node.fire(node.tag === 'select' ? 'change' : 'input')
  }
  const button = text => find(el => el.tag === 'button' && el.textContent === text)
  const send = () => find(el => el.className === 'dn-action')
  const submit = () => send().fire('click')
  const report = () => find(el => el.role === 'status').textContent
  const fill = () => { change('brief', '做一个茶馆首页'); change('saveLocation', 'demo') }
  return { api, host, chat, module, state, sent, created, opened, bound, checked, statuses, notices, tools, find, field, change, button, send, submit, report, fill }
}

function clock(t) {
  let now = 10_000
  const timers = new Set()
  t.mock.method(Date, 'now', () => now)
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { const id = { ms, fn }; timers.add(id); return id })
  t.mock.method(globalThis, 'clearTimeout', id => timers.delete(id))
  return async (elapsed, ms = 1200) => {
    const timer = [...timers].find(item => item.ms === ms)
    assert.ok(timer, '应有下一次轮询')
    timers.delete(timer)
    now += elapsed ?? ms
    await timer.fn()
    await flush()
  }
}

test('新建默认只需一句话，折叠高级设置，空输入不发送，关联参考后恢复草稿', async t => {
  const f = await setup(t)
  assert.equal(f.find(el => el.tag === 'details').open, false)
  assert.equal(f.field('width').value, '393')
  assert.equal(f.field('height').value, '873')
  assert.equal(f.field('target').value, 'current')
  assert.equal(f.send().disabled, true)
  f.change('brief', '  ')
  f.submit()
  assert.equal(f.sent.length, 0)
  f.fill()
  f.button('关联参考').fire('click')
  assert.deepEqual(f.tools, ['references'])
  f.state.refs = [{ label: '<span>一</span>', description: '暖色', data: '不应发送' }, { label: '二', description: '灰紫' }]
  await f.module.open()
  assert.equal(f.field('brief').value, '做一个茶馆首页')
  const toggle = f.find(el => el.type === 'checkbox')
  toggle.checked = false
  toggle.fire('change')
  f.submit(); f.submit()
  await flush()
  assert.equal(f.sent.length, 1)
  assert.equal(f.sent[0].sessionId, 'original')
  assert.match(f.sent[0].text, /新建设计任务：.*审批流程/u)
  assert.match(f.sent[0].text, /灰紫/u)
  assert.doesNotMatch(f.sent[0].text, /暖色|不应发送/u)
  assert.deepEqual(f.created, [])
  assert.deepEqual(f.checked[0], [output, { contextKey: 'work-key' }])
  assert.deepEqual(f.opened, [[output, []]])
  assert.deepEqual(f.bound, [['original', output]])
  assert.equal(f.statuses.at(-1).tone, 'done')
  assert.equal(f.module.busy(), false)
})

test('自选新会话、尺寸、模板和规范，完整核验三屏后打开并绑定', async t => {
  const f = await setup(t)
  f.fill()
  f.change('carrier', 'tablet-app')
  assert.equal(f.field('width').value, '820')
  f.change('preset', '360×800')
  assert.equal(f.field('height').value, '800')
  for (const [name, value] of Object.entries({ target: 'new', name: '茶室', count: '3', color: '清茶绿', style: 'organic',
    template: 'marketing', specification: 'custom', customSpecification: '主按钮可触达' })) f.change(name, value)
  f.submit()
  assert.equal(f.module.busy(), true)
  await flush()
  assert.deepEqual(f.created, [{ title: '茶室', mode: 'build' }])
  assert.equal(f.sent[0].sessionId, 'created')
  for (const text of ['清茶绿', '360 × 800', 'organic', 'marketing', '主按钮可触达', 'demo/page-3.html']) assert.ok(f.sent[0].text.includes(text))
  const paths = [output, '/work/demo/page-2.html', '/work/demo/page-3.html']
  assert.deepEqual(f.checked.map(([path]) => path), [...paths, ...paths])
  assert.deepEqual(f.opened, [[output, paths.slice(1)]])
  assert.deepEqual(f.bound, [['created', output]])
  assert.equal(f.statuses.at(-1).tone, 'done')
})

test('载入失败、无会话能力及占用状态均不发送', async t => {
  const error = await setup(t, { load: async () => { throw new Error('内部详情') } })
  assert.match(error.report(), /无法加载设计选项/u)
  const f = await setup(t, { state: { sessionId: null } })
  assert.equal(f.field('target').value, 'new')
  delete f.chat.createSession
  await f.module.open()
  f.fill(); f.submit()
  assert.equal(f.send().disabled, true)
  assert.equal(f.sent.length, 0)
  const busy = await setup(t, { runs: [{ status: 'waiting_approval' }] })
  busy.fill(); busy.submit()
  await flush()
  assert.match(busy.report(), /尚有任务/u)
  assert.equal(busy.sent.length, 0)
  assert.equal(busy.module.busy(), false)
})

test('复用校验：无效目录、名称、页面数、自定义尺寸或缺少参考不触发宿主操作', async t => {
  const f = await setup(t)
  f.fill()
  for (const [key, value] of [['saveLocation', '../outside'], ['saveLocation', 'assets/%2f'], ['saveLocation', 'docs/.private'],
    ['name', 'a/b'], ['count', '13'], ['count', '1.5'], ['width', '0'], ['height', '20001'], ['template', 'reference'],
    ['template', 'existing-page'], ['specification', 'custom'], ['brief', 'a'.repeat(4001)]]) {
    const old = f.field(key).value
    f.change(key, value); f.submit()
    assert.ok(f.report(), key)
    assert.equal(f.module.busy(), false)
    f.change(key, old)
  }
  assert.deepEqual(f.checked, [])
  assert.deepEqual(f.sent, [])
})

test('多屏中任一文件已存在或路径未核对时，不创建会话和发送', async t => {
  for (const stat of [present, { exists: false, isSymlink: true }, { exists: false, contextKey: 'other' }, {}]) {
    const f = await setup(t)
    f.host.fs.stat = async path => path === output ? { exists: false } : stat
    f.fill(); f.change('count', '2'); f.change('target', 'new'); f.submit()
    await flush()
    assert.match(f.report(), /目录/u)
    assert.deepEqual(f.created, [])
    assert.deepEqual(f.sent, [])
  }
})

test('已排队、旧轮次、确认中、生成中不提前打开；关闭面板继续跟踪，重开不会重发', async t => {
  const tick = clock(t)
  const old = { status: 'completed', finishedAt: 100 }
  const f = await setup(t, { runs: [old, old, { status: 'queued' }, { status: 'waiting_approval' }, { status: 'running' }, { status: 'completed' }] })
  f.fill(); f.submit()
  await flush()
  f.api.close()
  await tick(); await tick()
  await f.module.open()
  assert.match(f.report(), /等待确认/u)
  assert.equal(f.send().disabled, true)
  await tick()
  assert.match(f.report(), /正在生成/u)
  assert.deepEqual(f.opened, [])
  assert.equal(f.checked.length, 1)
  await tick()
  assert.deepEqual(f.opened, [[output, []]])
  assert.equal(f.sent.length, 1)
})

test('新建只跟踪新会话待确认：关闭面板继续计时；恢复后仅打开一次', async t => {
  const tick = clock(t)
  const f = await setup(t, { runs: [null, { status: 'running', runId: 'a' }, { status: 'running', runId: 'a' }, { status: 'completed', runId: 'a' }] })
  const ids = []
  f.chat.listApprovals = async id => {
    ids.push(id)
    if (ids.length === 2) return { question: { sessionId: id, content: '不可展示' } }
    if (ids.length === 4) throw Error('unsupported')
    return { question: null }
  }
  f.fill(); f.change('target', 'new'); f.submit(); await flush()
  assert.match(f.report(), /等待确认.*原会话/)
  assert.doesNotMatch(f.report(), /不可展示/)
  assert.equal(f.statuses.at(-1).tone, 'approval')
  f.api.close()
  await tick(1000, 1000)
  assert.equal(f.statuses.at(-1).time, '已用 0:01')
  await f.module.open()
  assert.equal(f.find(el => el.role === 'timer').textContent, '已用 0:01')
  await tick()
  assert.match(f.report(), /正在生成/)
  assert.deepEqual(f.opened, [])
  await tick()
  assert.deepEqual(ids, Array(4).fill('created'))
  assert.deepEqual(f.opened, [[output, []]])
  assert.equal(f.sent.length, 1)
})

test('新建审批预检拦截，待确认不提前打开已生成文件，停止跟踪后不再更新', async t => {
  const tick = clock(t)
  const f = await setup(t, { runs: [null, null, null] })
  const flags = [true, false, true]
  f.chat.getRunState = async sessionId => ({ sessionId, run: null, pendingApproval: flags.shift() })
  f.fill(); f.submit(); await flush()
  assert.match(f.report(), /原会话.*未发送/)
  assert.equal(f.sent.length, 0)
  f.submit(); await flush()
  assert.match(f.report(), /等待确认/)
  assert.deepEqual(f.opened, [])
  assert.equal(f.sent.length, 1)
  f.button('停止跟踪').fire('click')
  assert.equal(f.find(el => el.role === 'timer').hidden, true)
  await assert.rejects(tick(1000, 1000), /应有下一次轮询/)
})

test('会话无轮次元数据时，需有本次新出现的文件及已验证静态正文；缺页继续等', async t => {
  const tick = clock(t)
  const f = await setup(t, { runs: [null, null] })
  let second = false
  f.host.fs.stat = async path => f.sent.length && (path === output || second) ? present : { exists: false }
  f.fill(); f.change('count', '2'); f.submit()
  await flush()
  assert.deepEqual(f.opened, [])
  second = true
  await tick()
  assert.deepEqual(f.opened, [[output, ['/work/demo/page-2.html']]])
})

test('画布不接受空壳、非受限预览、错误路径、未确认提交或失败轮次', async t => {
  for (const options of [
    { preview: { srcdoc: '<title>标题</title><body><style>.x{}</style><script>有脚本</script><div>&nbsp; </div></body>' } },
    { preview: { entry: 'other.html' } }, { preview: { sanitized: false } }, { preview: { source: { url: '/work/other.html' } } },
    { response: { accepted: false } }, { response: { sessionId: 'other' } }, { runs: [null, { status: 'failed' }] },
  ]) {
    const f = await setup(t, options)
    f.fill(); f.submit(); await flush()
    assert.equal(f.module.busy(), false)
    assert.equal(f.statuses.at(-1).tone, 'error')
    assert.deepEqual(f.opened, [])
    assert.deepEqual(f.bound, [])
  }
})

test('停止跟踪、销毁、切页或切换上下文时，迟到的预览不会打开或绑定', async t => {
  for (const action of [f => f.button('停止跟踪').fire('click'), f => f.module.destroy(),
    f => { f.state.source = { url: '/work/other.html', id: 'other' } }, f => { f.state.contextKey = 'changed' }]) {
    const f = await setup(t)
    const preview = f.host.invoke
    let resume
    f.host.invoke = (...args) => new Promise(resolve => { resume = () => resolve(preview(...args)) })
    f.fill(); f.change('target', 'new'); f.submit(); await flush()
    action(f); resume(); await flush()
    assert.equal(f.module.busy(), false)
    assert.deepEqual(f.opened, [])
    assert.deepEqual(f.bound, [])
  }
})

test('新会话创建后上下文发生变化时停止，不向错误的会话提交', async t => {
  const f = await setup(t, { state: { sessionId: null } })
  f.chat.createSession = async () => { f.state.sessionId = 'other'; return { session: { id: 'new' } } }
  f.fill(); f.submit(); await flush()
  assert.deepEqual(f.sent, [])
  assert.equal(f.module.busy(), false)
  assert.match(f.notices.at(-1), /已切换/u)
})

test('高级设置失败提示回到面板顶部，延展现有页面时拒绝越界路径', async t => {
  const f = await setup(t, { state: { source: { url: '/work/../elsewhere/index.html' } } })
  f.fill(); f.change('template', 'existing-page')
  const panel = f.find(() => true)
  panel.scrollTop = 1000
  f.submit()
  assert.equal(panel.scrollTop, 0)
  assert.match(f.report(), /工作区内要延展的页面/u)
  assert.deepEqual(f.sent, [])
})

test('画布已打开但绑定失败、绑定期间切页，均不报完成，不重复打开或发送', async t => {
  for (const changed of [false, true]) {
    const f = await setup(t)
    f.api.bind = async () => {
      if (!changed) throw new Error('内部错误不应直接展示')
      f.state.source = { id: 'other', url: '/work/another.html' }
      return true
    }
    f.fill(); f.change('target', 'new'); f.submit(); await flush()
    assert.equal(f.module.busy(), false)
    assert.deepEqual(f.opened, [[output, []]])
    assert.equal(f.sent.length, 1)
    assert.match(f.notices.at(-1), changed ? /已切换/u : /画布已打开，但未能连接/u)
    assert.notEqual(f.statuses.at(-1).tone, 'done')
  }
})

test('结果超时与画布打开失败不绑定且明确提示', async t => {
  const tick = clock(t)
  const f = await setup(t)
  f.host.fs.stat = async () => ({ exists: false })
  f.fill(); f.submit(); await flush(); await tick(31_000)
  assert.match(f.report(), /未找到全部生成文件/u)
  assert.equal(f.module.busy(), false)
  const fail = await setup(t)
  fail.api.openPath = async () => false
  fail.fill(); fail.change('target', 'new'); fail.submit(); await flush()
  assert.deepEqual(fail.bound, [])
  assert.match(fail.report(), /未能打开/u)
})
