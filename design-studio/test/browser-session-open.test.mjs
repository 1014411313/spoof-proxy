import assert from 'node:assert/strict'
import { request } from 'node:http'
import { basename, dirname, resolve } from 'node:path'
import { json } from 'node:stream/consumers'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createService } from '../dist/browser/service.mjs'
import { createSessionProjects } from '../dist/browser/session-launch.mjs'
import { packageWorkspacePreview } from '../dist/preview-runtime/index.mjs'

const context = { workspace: '/studio/projects', contextKey: 'scope-open', sessionId: 'launcher', theme: 'light' }
const sessionId = 'selected'
const sessions = [{ id: context.sessionId, title: '入口会话' }, { id: sessionId, title: '设计会话' }]
const entry = 'catalog/product.html'
const target = resolve(context.workspace, entry)
const page = '<!doctype html><html><head><title>商店</title></head><body><main><h1>今日上新</h1><p>查看全部商品</p></main></body></html>'
const shell = '<!doctype html><html><head><title>Store</title></head><body><div id="app"></div></body></html>'
const ready = { tools: true, visible: true }
const bounded = { timeout: 10_000 }

async function post(origin, path, body, token, status = 200) {
  const headers = { Origin: origin, 'Content-Type': 'application/json' }
  if (token) headers['X-Studio-Session'] = token
  const response = await new Promise((resolve, reject) => {
    const req = request(origin + path, { method: 'POST', headers, agent: false, signal: AbortSignal.timeout(5000) }, resolve)
    req.on('error', reject)
    req.end(JSON.stringify(body))
  })
  const envelope = await json(response)
  assert.equal(response.statusCode, status, body.method)
  assert.equal(envelope.ok, status === 200)
  if (status === 400) assert.match(envelope.message, /本机工作台无法完成请求/u)
  return envelope.result
}

async function pair(url) {
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/pages\/studio\.html#pair=[\w-]{43}$/u.test(url), '只能配对本机工作台')
  const { origin, hash } = new URL(url)
  const paired = await post(origin, '/api/pair', { pair: hash.slice(6) })
  assert.equal(paired.context.contextKey, context.contextKey)
  assert.equal(paired.binding, 0)
  assert.ok(/^[\w-]{43}$/u.test(paired.token))
  return (method, args, status) => post(origin, '/api/call', { method, args }, paired.token, status)
}

async function noJob(call, args = ready) {
  assert.ok(!(await call('poll', args)).job, `不应向此次轮询投递任务：${JSON.stringify(args)}`)
}

async function previewOnce(call) {
  const jobs = []
  for (let i = 0; i < 3; i++) {
    const { job } = await call('poll', ready)
    if (job) jobs.push(job)
  }
  assert.equal(jobs.length, 1, '前台就绪后应只收到一次项目预览')
  const [job] = jobs
  assert.equal(job.tool, 'preview_page')
  assert.deepEqual(job.args, { target })
  assert.ok(job.id)
  const answer = await call('toolResult', { id: job.id, result: { path: target, text: '已打开所选页面' } })
  assert.equal(answer.ok, true)
  await noJob(call)
}

function fixture(t, automatic = false) {
  t.mock.method(Date, 'now', () => 1_700_000_000_000)
  const files = new Map([[resolve(context.workspace, 'home/index.html'), page], [target, page]])
  const dirs = new Set([context.workspace, ...Array.from(files.keys(), path => dirname(path))])
  const unexpected = [], decisions = []
  const { gates, pause } = createGates()
  const tabId = 'studio-tab'
  let url, approval = null, finishVerification

  function stat(path) {
    return { exists: dirs.has(path) || files.has(path), isDir: dirs.has(path), isSymlink: false, size: Buffer.byteLength(files.get(path) ?? '') }
  }

  const service = createService({
    bind(scope) {
      const resolvePath = path => resolve(scope.workspace, path)
      return {
        context: { ...scope }, resolvePath,
        async invoke(handler, { path, requestId }) {
          if (handler !== 'ui.studio.preview') unexpected.push(handler)
          if (gates.has(handler)) await gates.get(handler)()
          const url = resolvePath(path)
          if (!files.has(url)) throw new Error('文件不存在')
          const { kind, entry, srcdoc, fingerprint, sanitized, degraded, skippedResources } = await packageWorkspacePreview({
            root: scope.workspace, entry: url, html: files.get(url), requestId,
          })
          return { ok: true, status: 'ready', kind, source: { kind: 'file', label: url, url }, entry, srcdoc, fingerprint, sanitized, degraded, skippedResources }
        },
      }
    },
    async hostCall(method, args = {}) {
      const { path, sessionId: id } = args
      switch (method) {
        case 'host.chat.listSessions': return { sessions }
        case 'host.chat.getSession': return { session: sessions.find(item => item.id === id) }
        case 'host.chat.listMessages': return { sessionId: id, hasMore: false, messages: id === sessionId
          ? [{ role: 'assistant', content: `项目入口：\`home/index.html\`、\`${entry}\`。` }] : [] }
        case 'host.chat.getRunState': return { sessionId: id, run: null }
        case 'host.chat.listApprovals': return { tool: null, question: null, plan: null }
        case 'host.fs.stat': return stat(path)
        case 'host.fs.list': return { entries: [...dirs, ...files.keys()].filter(item => dirname(item) === path)
          .map(item => ({ name: basename(item), ...stat(item) })) }
        case 'host.overlay.create': return { overlayId: 'dock-overlay' }
        case 'host.overlay.close': return { ok: true, closed: true }
        case 'host.tools.pending': return { approval }
        case 'host.tools.execute': {
          if (!automatic || args.name !== 'browser') break
          const { action } = args.arguments
          if (action === 'newTab') {
            url = args.arguments.url
            return { status: 'success', data: { ok: true, action, tabId } }
          }
          if (action !== 'listTabs') break
          approval = { id: 'verify-tab', sessionId: id, toolName: args.name, argsPreview: JSON.stringify(args.arguments) }
          return new Promise(resolve => { finishVerification = resolve })
        }
        case 'host.tools.resolve':
          if (!approval || args.requestId !== approval.id) break
          decisions.push(args.choice)
          approval = null
          if (args.choice === 'reject') finishVerification({ status: 'error', code: 'TOOL_USER_REJECTED' })
          return { ok: true }
      }
      unexpected.push(method)
      throw new Error('未预期的宿主调用')
    },
  })
  t.after(async () => {
    await service.close()
    assert.deepEqual(unexpected, [], '不能写文件、发聊天消息或额外调度浏览器')
  })

  async function ui(action, fields = {}) {
    const result = await service.ui({ action, context, ...fields })
    if (action !== 'link') assert.doesNotMatch(JSON.stringify(result), /#pair=|\/studio\/projects|<html>/u)
    return result
  }
  async function discover() {
    const listed = await ui('sessions')
    assert.equal(listed.ok, true, listed.message)
    assert.ok(listed.sessions.some(item => item.id === sessionId))
    const found = await ui('discover', { sessionId })
    assert.equal(found.ok, true, found.message)
    const candidate = found.candidates.find(item => item.entry === entry)
    assert.equal(candidate?.kind, 'ready')
    assert.ok(candidate.id.trim())
    return () => ui('open', { sessionId, candidateId: candidate.id })
  }
  async function decide(choice) {
    await setImmediate()
    const state = await ui('status')
    assert.equal(state.approval?.id, 'verify-tab')
    assert.deepEqual(decisions, [])
    const reply = await ui('decide', { serviceRevision: state.serviceRevision, requestId: state.approval.id, choice })
    assert.equal(reply.ok, true, reply.message)
    assert.deepEqual(decisions, [choice])
  }
  function verify(matches) {
    const tabs = matches ? [{ id: tabId, url: url.split('#')[0] }] : []
    finishVerification({ status: 'success', data: { ok: true, action: 'listTabs', detail: { tabs } } })
  }
  return { ui, files, discover, decide, verify, pause, pairTab: () => pair(url), link: async () => pair((await ui('link')).url) }
}

function createGates() {
  const gates = new Map()
  function pause(method) {
    let arrive, release
    const reached = new Promise(resolve => { arrive = resolve })
    const blocked = new Promise(resolve => { release = resolve })
    gates.set(method, () => {
      gates.delete(method)
      arrive()
      return blocked
    })
    return { reached, release }
  }
  return { gates, pause }
}

async function concurrentProjects(t) {
  const { gates, pause } = createGates()
  const previews = []
  let rows = sessions
  const projects = createSessionProjects({
    context, resolvePath: path => resolve(context.workspace, path), assertCurrent: () => true,
    async hostCall(method, { sessionId, path }) {
      const listed = rows
      await gates.get(method)?.()
      switch (method) {
        case 'host.chat.listSessions': return { sessions: listed }
        case 'host.chat.listMessages': return { sessionId, hasMore: false, messages: [{ role: 'assistant', content: `项目入口：\`${entry}\`。` }] }
        case 'host.fs.stat': return { exists: true, isDir: path !== target, isSymlink: false, size: Buffer.byteLength(page) }
        default: assert.fail(`未预期的宿主调用：${method}`)
      }
    },
    async invoke(handler, { path }) {
      assert.equal(handler, 'ui.studio.preview')
      previews.push(path)
      await gates.get(handler)?.()
      return { ok: true, status: 'ready', kind: 'aicode-preview', source: { url: path }, entry, sanitized: true, srcdoc: page }
    },
  })
  t.after(projects.clear)
  await projects.ui('sessions')
  function refresh(list = sessions) {
    rows = list
    return projects.ui('sessions')
  }
  async function discover(id = sessionId) {
    const { candidates: [candidate] } = await projects.ui('discover', { sessionId: id })
    assert.equal(candidate.kind, 'ready')
    return { sessionId: id, candidateId: candidate.id }
  }
  return { open: projects.open, refresh, pause, previews, discover }
}

test('同会话旧查找迟到时不能返回候选或撤销新查找的编号', bounded, async t => {
  const f = await concurrentProjects(t)
  const gate = f.pause('ui.studio.preview')
  const stale = f.discover()
  await gate.reached
  const latest = await f.discover()
  gate.release()
  await assert.rejects(stale, /重新查找/u)
  assert.equal(await f.open(latest), target)
})

test('另一会话查找和保留原会话的列表刷新不撤销在途查找', bounded, async t => {
  const f = await concurrentProjects(t)
  const gate = f.pause('host.chat.listMessages')
  const first = f.discover()
  await gate.reached
  const other = await f.discover(context.sessionId)
  await f.refresh()
  gate.release()
  assert.equal(await f.open(await first), target)
  assert.equal(await f.open(other), target)
})

test('查找期间移除后重列相同会话，旧历史回执不再用于读取项目', bounded, async t => {
  const f = await concurrentProjects(t)
  const gate = f.pause('host.chat.listMessages')
  const stale = f.discover()
  await gate.reached
  await f.refresh([])
  await f.refresh()
  gate.release()
  await assert.rejects(stale, /重新查找/u)
  assert.deepEqual(f.previews, [])
})

for (const [method, change] of [
  ['host.fs.stat', '重新查找'], ['ui.studio.preview', '重新查找'], ['ui.studio.preview', '移除后重列相同会话'],
]) {
  test(`项目 open 在 ${method} 期间${change}，旧编号失效`, bounded, async t => {
    const f = await concurrentProjects(t)
    const original = await f.discover()
    const gate = f.pause(method)
    const opening = f.open(original)
    await gate.reached
    if (change !== '重新查找') {
      await f.refresh([])
      await f.refresh()
    }
    const latest = await f.discover()
    const count = f.previews.length
    gate.release()
    await assert.rejects(opening, /重新查找/u)
    assert.equal(f.previews.length, count, '旧编号失效后不能继续预览核验')
    assert.equal(await f.open(latest), target)
  })
}

test('并发刷新会话列表时，旧列表迟到不能恢复已移除的会话', bounded, async t => {
  const f = await concurrentProjects(t)
  const gate = f.pause('host.chat.listSessions')
  const stale = f.refresh()
  await gate.reached
  const latest = [sessions[0]]
  assert.deepEqual((await f.refresh(latest)).sessions, latest)
  gate.release()
  await assert.rejects(stale, /重新查找/u)
  await assert.rejects(f.discover(), /重新查找/u)
})

for (const tools of [true, false]) {
  test(`项目 open 复用手动配对（工具${tools ? '已就绪' : '尚未就绪'}），仅在明确可见且就绪时投递一次`, bounded, async t => {
    const f = fixture(t)
    const call = await f.link()
    await noJob(call, { visible: true, tools })
    const open = await f.discover()
    const state = await open()
    assert.ok(state.ok && state.running && state.connected && !state.opening && !state.approval, state.message)
    assert.equal((await call('context')).sessionId, sessionId, '按会话打开后对话目标应为所选会话')
    assert.equal((await f.ui('status')).dock, true, '打开工作台后应自动显示悬浮窗')
    for (const args of [{ visible: true, tools: false }, { visible: false, tools: true }, { tools: true }, { visible: true }]) {
      await noJob(call, args)
    }
    await previewOnce(call)
  })
}

for (const mode of ['先配对', '核验后配对', '拒绝审批', '标签核验失败']) {
  test(`项目自动打开：${mode}，审批和标签核验都通过才向已配对工作台投递`, bounded, async t => {
    const f = fixture(t, true)
    const open = await f.discover()
    const state = await open()
    assert.ok(state.ok && state.running && state.opening && !state.connected, state.message)
    await setImmediate()
    let call
    if (mode !== '核验后配对') {
      call = await f.pairTab()
      await noJob(call)
    }
    const rejected = mode === '拒绝审批'
    await f.decide(rejected ? 'reject' : 'once')
    if (!rejected) {
      if (call) await noJob(call)
      f.verify(mode !== '标签核验失败')
    }
    await setImmediate()
    const settled = await f.ui('status')
    assert.ok(!settled.opening && !settled.approval)
    if (rejected || mode === '标签核验失败') {
      await noJob(call)
      await noJob(await f.link())
      return
    }
    call ??= await f.pairTab()
    await noJob(call, { visible: false, tools: true })
    await noJob(call, { visible: true, tools: false })
    await previewOnce(call)
  })
}

for (const change of ['停止后重用旧候选', '入口被删除', '入口变为等字节空壳']) {
  test(`项目 open 拒绝${change}，不向在线工作台投递`, bounded, async t => {
    const f = fixture(t)
    let call = await f.link()
    await noJob(call)
    const open = await f.discover()
    if (change === '停止后重用旧候选') {
      assert.equal((await f.ui('stop')).ok, true)
      call = await f.link()
      await noJob(call)
      assert.equal((await f.ui('sessions')).ok, true)
    } else if (change === '入口被删除') f.files.delete(target)
    else f.files.set(target, shell.padEnd(Buffer.byteLength(page), ' '))
    assert.equal((await open()).ok, false)
    await noJob(call)
  })
}

const home = resolve(context.workspace, 'home/index.html')
const pageA = { path: home, paths: [home], screenId: 'screen-a' }
const pageB = { path: target, paths: [target], screenId: 'screen-b' }
const fingerprint = 'a'.repeat(32)
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

function assertBinding(result, binding, page) {
  assert.equal(result.binding, binding)
  assert.equal(result.current.path, page.path)
  assert.deepEqual(result.current.paths, page.paths)
  assert.equal(result.current.screenId, page.screenId)
}

async function bindingFixture(t) {
  const f = fixture(t)
  const call = await f.link()
  assert.equal((await call('current', { current: pageA, seq: 1, binding: 0 })).ok, true)
  assert.ok((await call('design.sessions')).sessions.some(item => item.id === sessionId))
  async function discover() {
    const { candidates } = await call('design.candidates', { sessionId })
    const candidate = candidates.find(item => item.entry === entry)
    assert.equal(candidate?.kind, 'ready')
    assert.ok(candidate.id.trim())
    return { sessionId, candidateId: candidate.id }
  }
  const selected = await discover()
  const open = { ...selected, seq: 2 }
  const bind = { ...selected, path: target, current: pageB, seq: 3 }
  async function verify() {
    assert.deepEqual(await call('design.open', open), { path: target, siblings: [], sessionId })
  }
  async function retained() {
    assert.equal((await call('context')).sessionId, context.sessionId)
    assertBinding(await call('poll', ready), 0, pageA)
    assert.equal((await call('chat.getSession', { sessionId: context.sessionId })).session.id, context.sessionId)
    await call('chat.getSession', { sessionId }, 400)
    assert.equal((await call('design.selection', { path: home, fingerprint, binding: 0 })).ok, true)
  }
  return { call, pause: f.pause, discover, verify, retained, open, bind }
}

test('浏览器找入口拒绝普通候选、跨会话和旧绑定，不提前授予目标会话聊天权限', bounded, async t => {
  const { call, open, retained } = await bindingFixture(t)
  const { assistance } = await call('design.candidates', { sessionId })
  await call('design.assist', { ...open, binding: 0 }, 400)
  await call('design.assist', { sessionId, candidateId: assistance.find, binding: 11 }, 400)
  await call('design.assist', { sessionId: context.sessionId, candidateId: assistance.find, binding: 0 }, 400)
  await retained()
})

test('会话候选核验保留 A 的页面、选区和聊天权限，联合提交 B 后可只读确认回执', bounded, async t => {
  const { call, verify, retained, bind } = await bindingFixture(t)
  await verify()
  await retained()
  const committed = await call('design.bind', bind)
  assert.equal(committed.ok, true)
  assert.equal(committed.binding, 3)
  assertBinding(await call('poll', ready), 3, pageB)
  assert.equal((await call('context')).sessionId, sessionId)
  assert.equal((await call('chat.getSession', { sessionId })).session.id, sessionId)
  const receipt = await call('design.binding', { seq: 4 })
  assert.equal(receipt.sessionId, sessionId)
  assertBinding(receipt, 3, pageB)
  assertBinding(await call('poll', ready), 3, pageB)
})

test('切换绑定后不能拿之前的确认标识向其他会话发起查找', bounded, async t => {
  const { call, verify, bind } = await bindingFixture(t)
  const original = context.sessionId
  const { assistance } = await call('design.candidates', { sessionId: original })
  await verify()
  await call('design.bind', bind)
  await call('design.assist', { sessionId: original, candidateId: assistance.prepare, binding: 3 }, 400)
})

test('联合提交后，即使路径与新页相同仍拒绝旧绑定的选区、快照和更高序号的 current', bounded, async t => {
  const { call, verify, bind } = await bindingFixture(t)
  await verify()
  assert.equal((await call('design.bind', bind)).binding, 3)
  for (const [method, fields] of [['design.selection', { fingerprint }], ['snapshot', { image }]]) {
    await call(method, { path: target, ...fields, binding: 0 }, 400)
    assert.equal((await call(method, { path: target, ...fields, binding: 3 })).ok, true)
  }
  const current = { ...pageB, screenId: 'changed' }
  await call('current', { current, seq: 4, binding: 0 }, 400)
  assertBinding(await call('poll', ready), 3, pageB)
  assert.equal((await call('current', { current, seq: 5, binding: 3 })).ok, true)
  assertBinding(await call('poll', ready), 3, current)
})

test('只读回查确认仍在 A 后，迟到的联合提交、旧序号与同序号 current 均不得生效', bounded, async t => {
  const { call, verify, retained, bind } = await bindingFixture(t)
  await verify()
  const receipt = await call('design.binding', { seq: 4 })
  assert.equal(receipt.sessionId, context.sessionId)
  assertBinding(receipt, 0, pageA)
  await call('design.bind', bind, 400)
  for (const seq of [3, 4]) await call('current', { current: pageB, seq, binding: 0 }, 400)
  await retained()
})

test('候选核验在途时先回查 A，迟到核验不能留下可提交的凭据', bounded, async t => {
  const { call, pause, open, bind, retained } = await bindingFixture(t)
  const gate = pause('ui.studio.preview')
  const opening = call('design.open', open, 400)
  try {
    await Promise.race([gate.reached, opening.then(() => assert.fail('核验未到达预览步骤'))])
    const receipt = await call('design.binding', { seq: 3 })
    assert.equal(receipt.sessionId, context.sessionId)
    assertBinding(receipt, 0, pageA)
  } finally {
    gate.release()
    await opening
  }
  await call('design.bind', { ...bind, seq: 4 }, 400)
  await retained()
})

for (const change of ['未核验', '重新查找后沿用旧编号', '新编号沿用旧核验', '替换入口路径', '当前页与入口不符', '复用核验序号']) {
  test(`联合提交拒绝${change}，保留 A 且不授权 B`, bounded, async t => {
    const { call, discover, verify, retained, bind } = await bindingFixture(t)
    if (change !== '未核验') await verify()
    if (change === '重新查找后沿用旧编号' || change === '新编号沿用旧核验') {
      const latest = await discover()
      assert.notEqual(latest.candidateId, bind.candidateId)
      if (change === '新编号沿用旧核验') bind.candidateId = latest.candidateId
    } else if (change === '替换入口路径') {
      bind.path = home
      bind.current = pageA
    } else if (change === '当前页与入口不符') bind.current = pageA
    else if (change === '复用核验序号') bind.seq = 2
    await call('design.bind', bind, 400)
    await retained()
  })
}
