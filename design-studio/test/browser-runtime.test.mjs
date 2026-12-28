import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { lstat, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { json } from 'node:stream/consumers'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createService } from '../dist/browser/service.mjs'

const runtime = fileURLToPath(new URL('../dist/main.js', import.meta.url))
const browser = 'ui.studio.browser'
const pollOptions = { visible: true, tools: true }
const overlayId = 'plugin:studio.dock.1'
const workbenchLink = /^http:\/\/127\.0\.0\.1:\d+\/pages\/studio\.html#pair=[A-Za-z0-9_-]{43}$/

function assertPublicState(value) {
  assert.ok(!/#pair=|[A-Za-z0-9_-]{43}|private-host-detail/.test(JSON.stringify(value)), '状态中不应出现配对凭据或原始宿主详情')
}

async function fixture(t, { tools, files, expectDockFailure = false } = {}) {
  const workspace = await mkdtemp(join(tmpdir(), 'studio-browser-runtime-'))
  const context = { workspace, contextKey: 'scope-1', sessionId: 'session-1', theme: 'light' }
  const target = join(workspace, 'index.html')
  const content = '<!doctype html><title>设计预览</title>'
  await writeFile(target, content)
  const child = spawn(process.execPath, [runtime], {
    cwd: workspace, env: { AICODE_WORKSPACE: workspace, AICODE_DESIGN_ROOT: workspace, TMPDIR: workspace }, timeout: 20_000,
  })
  const pending = new Map()
  const hostCalls = []
  let nextId = 0, stderr = '', failure, closing = false

  function fail(error) {
    if (!closing) failure ??= error
    for (const { reject } of pending.values()) reject(error)
    pending.clear()
  }

  function send(message) {
    if (closing || !child.stdin.writable) return fail(new Error('运行时输入已关闭'))
    try {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
    } catch (error) {
      fail(error)
    }
  }

  function host(method, params) {
    if (tools && method.startsWith('host.tools.')) return tools(method, params)
    hostCalls.push({ method, params })
    if (files && method.startsWith('host.fs.')) return files(method, params)
    switch (method) {
      case 'host.log':
        assert.ok(expectDockFailure)
        assert.deepEqual(Object.keys(params).sort(), ['level', 'message', 'tag'])
        assert.equal(params.level, 'error')
        assert.equal(params.tag, 'mi.design-studio')
        assert.match(params.message, /^\d+\.\d+\.\d+ dock\.failed 悬浮窗操作或消息传递失败$/u)
        return { ok: true }
      case 'host.overlay.create': return { overlayId }
      case 'host.overlay.close': return { ok: true, closed: true }
      case 'host.overlay.postMessage': return { delivered: true }
      case 'host.fs.stat': return {
        exists: params.path === workspace || params.path === target, isDir: params.path === workspace,
        size: params.path === target ? Buffer.byteLength(content) : 0, isSymlink: false,
      }
      case 'host.fs.read':
        assert.equal(params.path, target)
        return { content, size: Buffer.byteLength(content) }
      default: assert.fail(`未预期的宿主调用：${method}`)
    }
  }

  child.stdin.on('error', fail)
  child.on('error', fail)
  child.stderr.setEncoding('utf8').on('data', data => { stderr += data })
  const closed = new Promise(resolve => child.once('close', (code, signal) => {
    fail(new Error(`运行时退出：${code ?? signal}`))
    resolve()
  }))
  t.after(async () => {
    closing = true
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await closed
    await rm(workspace, { recursive: true, force: true })
    assert.ifError(failure)
    assert.ok(stderr === '', '运行时标准错误流应为空')
  })
  createInterface({ input: child.stdout }).on('line', async line => {
    try {
      const message = JSON.parse(line)
      const { id, method, params } = message
      assert.equal(message.jsonrpc, '2.0')
      if (method === 'plugin.event' && id === undefined) return
      if (method) return send({ id, result: await host(method, params) })
      const handler = pending.get(id)
      assert.ok(handler, `未知或重复的响应：${id}`)
      pending.delete(id)
      handler.resolve(message)
    } catch (error) {
      fail(error)
    }
  })

  function rpc(method, handler, args) {
    return new Promise((resolve, reject) => {
      if (failure) return reject(failure)
      const id = ++nextId
      pending.set(id, { resolve, reject })
      send({ id, method, params: { handler, args } })
    })
  }

  async function invoke(method, handler, args) {
    const response = await rpc(method, handler, args)
    if (tools && handler === browser && args.action !== 'link') assertPublicState(response)
    const { result, error } = response
    assert.equal(error, undefined)
    assert.equal(result?.ok, true, result?.message ?? result?.error?.message)
    return result
  }

  let overlaySequence = 0
  async function overlay(args, expectedOk = true) {
    const payload = { type: 'studio.browser', requestId: `dock-req-${++overlaySequence}`, args }
    const start = hostCalls.length
    const response = await rpc('ui.invoke', 'overlay.message', { overlayId, payload })
    const replies = hostCalls.slice(start).filter(({ method }) => method === 'host.overlay.postMessage')
    assertPublicState([response, replies])
    assert.equal(response.error, undefined)
    assert.equal(response.result.ok, true)
    if (args.action === 'close') {
      assert.equal(replies.length, 0)
      return
    }
    assert.equal(replies.length, 1)
    const { params } = replies[0]
    assert.equal(params.overlayId, overlayId)
    assert.equal(params.payload.type, payload.type)
    assert.equal(params.payload.requestId, payload.requestId)
    assert.equal(params.payload.result.ok, expectedOk)
    return params.payload.result
  }

  const ui = args => invoke('ui.invoke', browser, args)
  const tool = (handler, args) => invoke('tool.invoke', handler, args)
  return { workspace, context, target, hostCalls, rpc, ui, tool, overlay }
}

async function post(origin, path, body, token, status = 200) {
  const headers = { Origin: origin, 'Content-Type': 'application/json' }
  if (token) headers['X-Studio-Session'] = token
  const response = await new Promise((resolve, reject) => {
    const req = request(origin + path, { method: 'POST', agent: false, headers, signal: AbortSignal.timeout(5000) }, resolve)
    req.on('error', reject)
    req.end(JSON.stringify(body))
  })
  const envelope = await json(response)
  assert.equal(response.statusCode, status, envelope.message)
  assert.equal(envelope.ok, status === 200)
  return envelope.result
}

async function connect(ui, context) {
  const link = await ui({ action: 'link', context })
  assert.equal(link.running, true)
  assert.ok(workbenchLink.test(link.url))
  const { origin, hash } = new URL(link.url)
  const { token, context: paired, binding } = await post(origin, '/api/pair', { pair: hash.slice(6) })
  assert.ok(typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token))
  assert.equal(paired.contextKey, context.contextKey)
  assert.equal(binding, 0)
  const call = (method, args = {}, status) => post(origin, '/api/call', { method, args }, token, status)
  const current = await call('context')
  for (const [key, value] of Object.entries(context)) assert.equal(current[key], value, key)
  return call
}

async function expectExpired(call) {
  try {
    await call('context', {}, 403)
  } catch (error) {
    if (error.code !== 'ECONNREFUSED') throw error
  }
}

test('仅 ui.invoke 能启动工作台，浏览器配对后仍不能转发无关插件调用', async t => {
  const { context, rpc, ui, hostCalls } = await fixture(t)
  for (const method of ['tool.invoke', 'hook.invoke']) {
    const message = await rpc(method, browser, { action: 'link', context })
    assert.equal(message.error?.code, 'PLUGIN_ERROR')
    assert.equal(message.result, undefined)
  }
  assert.equal((await ui({ action: 'status', context })).running, false)
  const call = await connect(ui, context)
  await call('invoke', { handler: 'tools.health', args: {} }, 400)
  await call('invoke', { handler: browser, args: { action: 'stop' } }, 400)
  assert.equal((await call('context')).contextKey, context.contextKey)
  assert.deepEqual(hostCalls, [])
})

async function dockBeforePairing(ui, context) {
  const link = await ui({ action: 'link', context })
  assert.equal(link.running, true)
  assert.equal(link.connected, false)
  assert.ok(workbenchLink.test(link.url))
  assert.equal((await ui({ action: 'dock' })).dock, true)
}

async function approvalFixture(t, expectDockFailure = false) {
  const sessionId = 'plugin:mi.design-studio:browser'
  const requestId = 'approval-browser-1'
  const tabId = 'studio-tab'
  const actions = [], decisions = []
  let approval = null, finishOpening, tab, pendingChecks = 0, delayApproval = false

  function tools(method, params) {
    if (method === 'host.tools.pending') {
      assert.deepEqual(Object.keys(params), ['sessionId'])
      assert.equal(params.sessionId, sessionId)
      pendingChecks++
      return { approval: delayApproval ? null : approval }
    }
    if (method === 'host.tools.resolve') {
      assertPublicState(params)
      assert.ok(pendingChecks > 0, '提交决定前必须重新核验审批')
      assert.equal(approval?.id, requestId)
      assert.deepEqual(Object.keys(params).sort(), ['choice', 'requestId'])
      assert.equal(params.requestId, requestId)
      assert.ok(['once', 'reject'].includes(params.choice))
      decisions.push(params.choice)
      approval = null
      pendingChecks = 0
      finishOpening(params.choice === 'once'
        ? { status: 'success', data: { ok: true, action: 'newTab', tabId } }
        : { status: 'error', code: 'TOOL_USER_REJECTED', message: 'private-host-detail' })
      return { ok: true }
    }
    assert.equal(method, 'host.tools.execute')
    assert.ok(pendingChecks > 0, '发起操作前必须先检查未决审批')
    pendingChecks = 0
    assert.equal(params.name, 'browser')
    assert.equal(params.sessionId, sessionId)
    assert.equal(params.timeoutMs, 28_000)
    const args = params.arguments
    actions.push(args.action)
    if (args.action === 'newTab') {
      assert.equal(actions.length, 1)
      assert.deepEqual(Object.keys(args).sort(), ['action', 'url'])
      assert.ok(workbenchLink.test(args.url), '新标签必须使用本机工作台的一次性链接')
      tab = { id: tabId, url: args.url.split('#')[0] }
      approval = { id: requestId, toolName: 'browser', sessionId, argsPreview: JSON.stringify(args), title: 'private-host-detail' }
      return new Promise(resolve => { finishOpening = resolve })
    }
    assert.equal(args.action, 'listTabs')
    assert.deepEqual(decisions, ['once'])
    return { status: 'success', data: { ok: true, action: 'listTabs', detail: { tabs: [tab] } } }
  }

  const app = await fixture(t, { tools, expectDockFailure })
  async function statusUntil(ready, read = () => app.ui({ action: 'status', context: app.context })) {
    for (let i = 0; i < 32; i++) {
      const state = await read()
      if (ready(state)) return state
    }
    assert.fail('未达到预期的浏览器审批状态')
  }

  async function waitForApproval(read) {
    const state = await statusUntil(state => state.approval, read)
    assert.equal(state.opening, true)
    assert.deepEqual(state.approval, { id: requestId, label: '打开新的工作台标签' })
    assert.deepEqual(actions, ['newTab'])
    assert.deepEqual(decisions, [])
    pendingChecks = 0
    return state.approval.id
  }

  async function open() {
    const result = await app.ui({ action: 'open', context: app.context })
    assert.equal(result.running, true)
    assert.equal(result.opening, true)
    return waitForApproval()
  }

  async function openFromDock() {
    await dockBeforePairing(app.ui, app.context)
    delayApproval = true
    const opening = await app.overlay({ action: 'open' })
    assert.equal(opening.opening, true)
    assert.ok(!opening.approval)
    const snapshot = () => app.overlay({ action: 'snapshot' })
    const waiting = await statusUntil(() => approval && pendingChecks > 0, snapshot)
    assert.equal(waiting.opening, true)
    assert.ok(!waiting.approval)
    delayApproval = false
    return waitForApproval(snapshot)
  }
  return { ...app, open, openFromDock, statusUntil, actions, decisions }
}

for (const choice of ['once', 'reject']) {
  test(`open 先返回，status 展示待审批的 newTab，decide(${choice}) 只提交一次`, async t => {
    const { ui, open, statusUntil, actions, decisions } = await approvalFixture(t)
    const requestId = await open()
    await ui({ action: 'decide', requestId, choice })
    const state = await statusUntil(state => state.opening === false)
    assert.equal(state.running, true)
    assert.ok(!state.approval)
    assert.deepEqual(decisions, [choice])
    if (choice === 'once') {
      assert.deepEqual(actions, ['newTab', 'listTabs'])
    } else {
      assert.deepEqual(actions, ['newTab'])
      assert.equal(state.message, '无法在内置浏览器打开工作台。')
    }
  })

  test(`浮窗 snapshot 显示延迟审批，decide(${choice}) 按内层编号只提交一次，close 关闭原浮窗`, async t => {
    const { ui, context, overlay, openFromDock, statusUntil, actions, decisions, hostCalls } = await approvalFixture(t, true)
    const requestId = await openFromDock()
    assert.equal(hostCalls.some(call => call.method === 'host.log'), false)
    const decide = { action: 'decide', requestId, choice }
    const mismatched = await overlay({ ...decide, requestId: 'approval-browser-2' }, false)
    assert.ok(mismatched.message)
    assert.deepEqual(decisions, [])
    const submitted = await overlay(decide)
    assert.equal(typeof submitted.opening, 'boolean')
    assert.ok(!submitted.approval)
    assert.deepEqual(decisions, [choice])
    const state = await statusUntil(state => state.opening === false, () => overlay({ action: 'snapshot' }))
    assert.ok(state.running && state.dock && !state.approval)
    if (choice === 'once') {
      assert.deepEqual(actions, ['newTab', 'listTabs'])
    } else {
      assert.deepEqual(actions, ['newTab'])
      assert.equal(state.browserMessage, '无法在内置浏览器打开工作台。')
      assert.notEqual(state.message, state.browserMessage)
    }
    const replay = await overlay(decide, false)
    assert.ok(replay.message)
    assert.deepEqual(decisions, [choice])
    assert.equal(hostCalls.filter(call => call.method === 'host.log').length, 1)
    await overlay({ action: 'close' })
    assertDockClosed(hostCalls)
    const afterClose = await ui({ action: 'status', context })
    assert.equal(afterClose.running, true)
    assert.equal(afterClose.dock, false)
  })
}

function assertDockClosed(hostCalls) {
  assert.deepEqual(hostCalls.filter(({ method }) => method === 'host.overlay.close').map(({ params }) => params.overlayId), [overlayId])
}

async function disablePlugin(rpc, hostCalls) {
  const { error, result } = await rpc('hook.invoke', 'hooks.studio.close', { event: 'plugin.disabled' })
  assert.equal(error, undefined)
  assert.equal(result.ok, true)
  assert.equal(result.running, false)
  assert.equal(result.connected, false)
  assert.equal(result.dock, false)
  assertDockClosed(hostCalls)
}

test('未配对时禁用插件，hooks.studio.close 返回前已拒绝未决审批并关闭浮窗', async t => {
  const { ui, context, open, rpc, hostCalls, actions, decisions } = await approvalFixture(t)
  await dockBeforePairing(ui, context)
  await open()
  await disablePlugin(rpc, hostCalls)
  assert.deepEqual(decisions, ['reject'])
  assert.deepEqual(actions, ['newTab'])
  const state = await ui({ action: 'status', context })
  assert.equal(state.running, false)
  assert.ok(!state.opening && !state.dock && !state.approval)
})

test('手动配对后 open 保留当前连接，不再请求打开第二个浏览器标签', async t => {
  const { ui, context, actions, decisions } = await approvalFixture(t)
  const call = await connect(ui, context)
  const state = await ui({ action: 'open', context })
  assert.ok(state.running && state.connected && !state.opening && !state.approval)
  assert.equal((await call('context')).sessionId, context.sessionId)
  assert.deepEqual(actions, [])
  assert.deepEqual(decisions, [])
})

test('已配对时禁用插件，hooks.studio.close 关闭浮窗并停用已配对服务', async t => {
  const { ui, context, rpc, hostCalls } = await fixture(t)
  const call = await connect(ui, context)
  assert.equal((await call('dock')).dock, true)
  await disablePlugin(rpc, hostCalls)
  await expectExpired(call)
  const state = await ui({ action: 'status', context })
  assert.equal(state.running, false)
  assert.ok(!state.opening && !state.dock && !state.approval)
})

async function toolJob(call, name, args) {
  let job
  for (let i = 0; i < 32 && !job; i++) job = (await call('poll', pollOptions)).job
  assert.ok(job, `未收到 ${name} 任务`)
  assert.equal(job.tool, name)
  assert.deepEqual(job.args, args)
  assert.ok(typeof job.id === 'string' && job.id.length > 0 && job.id.length <= 128)
  return job.id
}

async function answeredTool(call, tool, name, args, result) {
  async function answer() {
    const id = await toolJob(call, name, args)
    assert.equal((await call('toolResult', { id, result })).ok, true)
  }
  const [response] = await Promise.all([tool(`tools.${name}`, args), answer()])
  return response
}

test('预览工具经轮询派发并收回浏览器结果，targetKey 可用于读取设计变更', async t => {
  const { context, target, ui, tool } = await fixture(t)
  const call = await connect(ui, context)
  const ready = await call('poll', pollOptions)
  assert.equal(ready.dock, false)
  assert.ok(!ready.job)
  const text = '预览已打开'

  const preview = await answeredTool(call, tool, 'preview_page', { target }, { path: target, text })
  assert.equal(preview.tool, 'preview_page')
  assert.equal(preview.status, 'ok')
  assert.ok(preview.result.text.includes(text))
  const { targetKey } = preview.result
  assert.ok(typeof targetKey === 'string' && targetKey.length > 0)
  const changes = await tool('tools.read_design_changes', { targetKey })
  assert.equal(changes.tool, 'read_design_changes')
  assert.equal(changes.status, 'ok')
  assert.deepEqual(changes.result.entries, [])
  assert.equal(changes.result.more, false)
  assert.ok(!(await call('poll', pollOptions)).job)
})

test('仅已派发预览的固定超时回报提示切回工作台，失败后可继续预览', async t => {
  const { context, target, ui, rpc, tool } = await fixture(t)
  const call = await connect(ui, context)
  await call('poll', pollOptions)
  const cancelled = '设计任务已超时或取消。'
  const generic = '工作台未确认完成，请检查页面、工具参数和手机上的确认提示。'
  for (const [name, args, error, message] of [
    ['preview_page', { target }, cancelled, '预览已超时或取消，请切回浏览器工作台后重试。'],
    ['preview_page', { target }, `${cancelled}private-host-detail`, generic],
    ['preview_page', { target }, [cancelled], generic],
    ['look_design', { screens: ['index.html'] }, cancelled, generic],
  ]) {
    const pending = rpc('tool.invoke', `tools.${name}`, args)
    const id = await toolJob(call, name, args)
    await call('toolResult', { id, error })
    const { result } = await pending
    assert.equal(result.ok, false)
    assert.equal(result.status, 'failed')
    assert.deepEqual(result.error, { code: 'studio-failed', message })
  }
  const next = await answeredTool(call, tool, 'preview_page', { target }, { path: target, text: '已重试' })
  assert.equal(next.status, 'ok')
})

test('隐藏轮询暂缓 preview_page，回到前台的首次轮询只派发一次原任务', async t => {
  const { context, target, ui, tool, hostCalls } = await fixture(t)
  const call = await connect(ui, context)
  const hidden = { ...pollOptions, visible: false }
  await call('poll', hidden)

  async function resume() {
    assert.equal((await ui({ action: 'status', context })).connected, true)
    assert.ok(!(await call('poll', hidden)).job)
    assert.ok(!(await call('poll', hidden)).job)
    const { job } = await call('poll', pollOptions)
    assert.equal(job?.tool, 'preview_page')
    assert.deepEqual(job.args, { target })
    assert.ok(job.deadline >= started + 55_000 && job.deadline <= Date.now() + 55_000)
    assert.ok(!(await call('poll', pollOptions)).job)
    await call('toolResult', { id: job.id, result: { path: target, text: '已恢复预览' } })
  }

  const started = Date.now()
  const [preview] = await Promise.all([tool('tools.preview_page', { target }), resume()])
  assert.equal(preview.result.text, '已恢复预览')
  assert.deepEqual(hostCalls, [])
})

test('隐藏预览沿用原 55 秒期限，超时即清理，未延迟的旧式轮询不附期限', async t => {
  const service = createService({
    bind: context => ({ context, resolvePath: path => path }),
    hostCall: () => assert.fail('不应请求宿主'),
  })
  t.after(() => service.close())
  const call = await connect(service.ui, { workspace: '/demo', contextKey: 'preview' })
  const hidden = { ...pollOptions, visible: false }
  const start = () => service.tool('preview_page', 'previewController.previewPage', { target: '/demo/index.html' })
  await call('poll', hidden)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const original = globalThis.setTimeout, timers = []
  t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) => {
    if (ms === 55_000) timers.push(callback)
    return original(callback, ms, ...args)
  })

  const delayed = start()
  now += 12_000
  assert.ok(!(await call('poll', hidden)).job)
  now += 42_000
  const { job } = await call('poll', pollOptions)
  assert.equal(job?.deadline, now + 1_000)
  assert.equal(timers.length, 1)
  now += 1_000
  timers[0]()
  assert.equal((await delayed).error.message, '工作台响应超时，请切回浏览器核对操作结果。')

  const waiting = start()
  assert.ok(!(await call('poll', hidden)).job)
  now += 55_000
  timers[1]()
  assert.match((await waiting).error.message, /切回浏览器后重试/)
  assert.ok(!(await call('poll', pollOptions)).job)

  const frozen = start()
  now += 54_000
  const { job: resumed } = await call('poll', pollOptions)
  assert.equal(resumed?.deadline, now + 1_000)
  await call('toolResult', { id: resumed.id, result: { path: '/demo/index.html', text: '已恢复' } })
  assert.equal((await frozen).status, 'ok')

  const expired = start()
  now += 55_000
  assert.ok(!(await call('poll', pollOptions)).job)
  assert.match((await expired).error.message, /切回浏览器后重试/)

  const legacy = start()
  const { job: immediate } = await call('poll', { tools: true })
  assert.equal(immediate?.tool, 'preview_page')
  assert.equal(immediate.deadline, undefined)
  await call('toolResult', { id: immediate.id, result: { path: '/demo/index.html', text: '已打开' } })
  assert.equal((await legacy).status, 'ok')
})

function pausedPreviewFixture(t) {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const context = { workspace: '/demo', contextKey: 'preview', sessionId: 'chat' }
  const target = `${context.workspace}/index.html`
  const service = createService({
    bind: context => ({ context, resolvePath: path => path }),
    hostCall: () => assert.fail('不应请求宿主'),
  })
  t.after(() => service.close())
  const start = () => service.tool('preview_page', 'previewController.previewPage', { target })
  return { service, context, target, start, advance: ms => { now += ms } }
}

test('前台即时派发也携带原始截止时间，轮询响应冻结后不能获得新预算', { timeout: 5000 }, async t => {
  const { service, context, start, advance } = pausedPreviewFixture(t)
  const call = await connect(service.ui, context)
  await call('poll', pollOptions)
  const deadline = Date.now() + 55_000
  const pending = start()
  advance(1_500)
  const { job } = await call('poll', pollOptions)
  assert.equal(job?.tool, 'preview_page')
  assert.equal(job.deadline, deadline)
  advance(54_000)
  assert.ok(job.deadline < Date.now())
  await call('toolResult', { id: job.id, error: '设计任务已超时或取消。' })
  assert.match((await pending).error.message, /预览已超时或取消/)
  assert.ok(!(await call('poll', pollOptions)).job)
})

test('暂停连接只为已配对且就绪的预览等待，恢复后须显式可见才派发一次', { timeout: 5000 }, async t => {
  const { service, context, target, start, advance } = pausedPreviewFixture(t)
  assert.equal((await service.ui({ action: 'link', context })).running, true)
  advance(20_000)
  assert.equal((await start()).status, 'unavailable')
  const call = await connect(service.ui, context)
  await call('poll', { tools: false, visible: true })
  advance(20_000)
  assert.equal((await start()).status, 'unavailable')
  await call('poll', pollOptions)
  advance(19_999)
  assert.equal((await service.ui({ action: 'status', context })).connected, true)
  advance(1)
  assert.equal((await service.ui({ action: 'status', context })).connected, false)
  for (const [name, method, args] of [
    ['read_design_changes', 'changeLog.readDesignChanges', {}],
    ['look_design', 'capture.lookDesign', { screens: ['index.html'] }],
    ['save_frame', 'frames.saveFrame', { dir: context.workspace }],
    ['handoff_design', 'handoff.handoffDesign', {}],
  ]) assert.equal((await service.tool(name, method, args)).status, 'unavailable', name)

  const deadline = Date.now() + 55_000
  const pending = start()
  advance(5_000)
  for (const args of [{ tools: true }, { tools: true, visible: false }, { tools: true, visible: 'true' }, { tools: false, visible: true }]) {
    assert.ok(!(await call('poll', args)).job)
  }
  advance(48_000)
  const { job } = await call('poll', pollOptions)
  assert.equal(job?.tool, 'preview_page')
  assert.deepEqual(job.args, { target })
  assert.equal(job.deadline, deadline)
  assert.ok(!(await call('poll', pollOptions)).job)
  await call('toolResult', { id: job.id, result: { path: target, text: '已恢复预览' } })
  assert.equal((await pending).result.text, '已恢复预览')
})

for (const reason of ['超时', '重新配对', '停止服务']) {
  test(`暂停连接等待预览时${reason}即取消，不得补发`, { timeout: 5000 }, async t => {
    const { service, context, start, advance } = pausedPreviewFixture(t)
    const call = await connect(service.ui, context)
    await call('poll', pollOptions)
    advance(20_001)
    const pending = start()
    if (reason === '超时') {
      advance(30_000)
      assert.ok(!(await call('poll', { tools: true, visible: false })).job)
      advance(25_000)
      assert.ok(!(await call('poll', pollOptions)).job)
    } else if (reason === '重新配对') {
      const next = await connect(service.ui, context)
      await expectExpired(call)
      assert.ok(!(await next('poll', pollOptions)).job)
    } else {
      assert.equal((await service.ui({ action: 'stop' })).running, false)
      await expectExpired(call)
    }
    const result = await pending
    assert.equal(result.status, 'failed')
    assert.match(result.error.message, reason === '超时' ? /等待预览超时/ : /断开或重新配对/)
  })
}

test('导出仅在宿主重命名成功后记账，分页回读设计变更并在切换上下文后作废旧标识', async t => {
  let rejectRename = true
  async function files(method, { path, content, from, to }) {
    if (method === 'host.fs.stat') {
      assert.ok(path === workspace || dirname(path) === workspace)
      try {
        const info = await lstat(path)
        return { exists: true, isDir: info.isDirectory(), size: info.size, isSymlink: info.isSymbolicLink() }
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        return { exists: false, isSymlink: false }
      }
    }
    if (method === 'host.fs.write') {
      assert.equal(dirname(path), workspace)
      assert.match(path, /\/aicode-temp-[a-f0-9-]+\.tmp$/u)
      await writeFile(path, content, { flag: 'wx' })
    } else {
      assert.equal(method, 'host.fs.rename')
      assert.equal(dirname(from), workspace)
      assert.equal(dirname(to), workspace)
      assert.match(from, /\/aicode-temp-[a-f0-9-]+\.tmp$/u)
      assert.match(to, /\/export-[12]\.html$/u)
      if (rejectRename) return { ok: false }
      await rename(from, to)
    }
    return { ok: true }
  }
  const { workspace, context, target, hostCalls, rpc, ui, tool } = await fixture(t, { files })
  const call = await connect(ui, context)
  await call('poll', pollOptions)
  const preview = await answeredTool(call, tool, 'preview_page', { target }, { path: target, text: '预览已打开' })
  const { targetKey } = preview.result
  assert.equal((await call('current', { current: { path: target }, seq: 1, binding: 0 })).ok, true)
  const changes = async args => (await tool('tools.read_design_changes', { targetKey, ...args })).result
  const empty = { entries: [], more: false }
  for (const n of [1, 2]) {
    const to = join(workspace, `export-${n}.html`)
    const from = `${to}.aicode-tmp-test`
    const content = `<h1>导出 ${n}</h1>`
    assert.equal((await call('fs.write', { path: from, content })).ok, true)
    if (n === 1) {
      assert.deepEqual(await changes(), empty)
      await call('fs.rename', { from, to }, 400)
      assert.equal(hostCalls.at(-1).method, 'host.fs.rename')
      assert.equal(hostCalls.at(-1).params.to, to)
      await assert.rejects(lstat(to), { code: 'ENOENT' })
      assert.deepEqual(await changes(), empty)
      rejectRename = false
    }
    assert.equal((await call('fs.rename', { from, to })).ok, true)
    assert.equal(await readFile(to, 'utf8'), content)
  }
  const first = await changes({ limit: 1 })
  const second = await changes({ from: first.entries[0].seq + 1, limit: 1 })
  for (const [index, page] of [first, second].entries()) {
    assert.equal(page.targetKey, targetKey)
    assert.ok(page.receipt)
    assert.equal(page.more, index === 0)
    assert.equal(page.entries.length, 1)
    const [entry] = page.entries
    assert.equal(entry.seq, index + 1)
    assert.equal(entry.kind, 'export')
    assert.equal(entry.scope, 'workspace')
    assert.deepEqual(entry.pageKeys, ['index.html'])
    assert.deepEqual(entry.files, [`export-${index + 1}.html`])
  }
  assert.deepEqual(await changes(), empty)
  assert.deepEqual((await changes({ from: 1 })).entries, [...first.entries, ...second.entries])
  const next = await connect(ui, { ...context, contextKey: 'scope-2', sessionId: 'session-2' })
  await next('poll', pollOptions)
  const stale = await rpc('tool.invoke', 'tools.read_design_changes', { targetKey, from: 1 })
  assert.equal(stale.error, undefined)
  assert.equal(stale.result.ok, false)
  assert.equal(stale.result.status, 'invalid-input')
  assert.equal(stale.result.result, undefined)
})

test('同一工作区重新配对会取消已派发任务，新旧会话都不能补交过期结果', async t => {
  const { context, target, rpc, ui } = await fixture(t)
  const first = await connect(ui, context)
  await first('poll', pollOptions)

  async function replacePairing() {
    const id = await toolJob(first, 'preview_page', { target })
    const second = await connect(ui, context)
    const expired = { id, result: { path: target, text: '已过期' } }
    await first('toolResult', expired, 403)
    await second('toolResult', expired, 400)
    assert.ok(!(await second('poll', pollOptions)).job)
  }

  const [{ error, result }] = await Promise.all([rpc('tool.invoke', 'tools.preview_page', { target }), replacePairing()])
  assert.equal(error, undefined)
  assert.equal(result.tool, 'preview_page')
  assert.equal(result.ok, false)
  assert.ok(result.error.message)
})

test('配对前和 stop 后工具不可用，切换上下文时旧会话立即失效', async t => {
  const { context, target, rpc, ui } = await fixture(t)
  async function expectUnavailable() {
    const { error, result } = await rpc('tool.invoke', 'tools.preview_page', { target })
    assert.equal(error, undefined)
    assert.equal(result.tool, 'preview_page')
    assert.equal(result.ok, false)
    assert.equal(result.status, 'unavailable')
    assert.ok(result.error.message)
  }

  assert.equal((await ui({ action: 'link', context })).running, true)
  await expectUnavailable()
  const first = await connect(ui, context)
  const next = { ...context, contextKey: 'scope-2', sessionId: 'session-2' }
  await ui({ action: 'status', context: next })
  await expectExpired(first)
  const second = await connect(ui, next)
  assert.equal((await ui({ action: 'stop' })).running, false)
  await expectExpired(second)
  assert.equal((await ui({ action: 'status', context: next })).running, false)
  await expectUnavailable()
})

test('invalidate 仅停用工作区、上下文和会话三项都匹配的服务，迟到的旧请求不影响新配对', async t => {
  const { workspace, context, ui } = await fixture(t)
  const first = await connect(ui, context)
  const old = { workspace, contextKey: context.contextKey, sessionId: context.sessionId }
  assert.equal((await ui({ action: 'invalidate', context: old })).running, false)
  await expectExpired(first)
  assert.equal((await ui({ action: 'status', context })).running, false)
  const current = { ...old, sessionId: 'session-2' }
  const second = await connect(ui, { ...current, theme: context.theme })
  for (const stale of [old, { ...current, contextKey: 'scope-2' }, { ...current, workspace: join(workspace, 'other') }]) {
    const kept = await ui({ action: 'invalidate', context: stale })
    assert.ok(kept.running && kept.connected)
    const paired = await second('context')
    for (const [key, value] of Object.entries(current)) assert.equal(paired[key], value, key)
  }
  assert.equal((await ui({ action: 'invalidate', context: current })).running, false)
  await expectExpired(second)
  assert.equal((await ui({ action: 'status', context: current })).running, false)
})

test('工作台和启动页的 dock、undock 由同一宿主浮窗处理并同步状态', async t => {
  const { context, ui, hostCalls } = await fixture(t)
  const call = await connect(ui, context)
  for (const send of [action => call(action), action => ui({ action })]) {
    for (const [action, dock] of [['dock', true], ['undock', false]]) {
      assert.equal((await send(action)).dock, dock)
      assert.equal((await call('poll', pollOptions)).dock, dock)
      assert.equal((await ui({ action: 'status', context })).dock, dock)
    }
  }
  const lifecycle = hostCalls.filter(({ method }) => method !== 'host.overlay.postMessage')
  assert.deepEqual(lifecycle.map(({ method, params }) => [method, params.surface ?? params.overlayId]), [
    ['host.overlay.create', 'dock'], ['host.overlay.close', overlayId],
    ['host.overlay.create', 'dock'], ['host.overlay.close', overlayId],
  ])
})

test('toolResult 回传 PNG 附件内容并在 stop 时清理临时文件', async t => {
  const { workspace, context, ui, tool } = await fixture(t)
  const call = await connect(ui, context)
  await call('poll', pollOptions)
  const base64 = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAZklEQVR42u3QQREAAAQAMDHEEEP/QuRw9liBRVbPZyFAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgTct8pq8Wl98X3xAAAAAElFTkSuQmCC'
  const args = { screens: ['index.html'], size: '64x64' }
  const text = 'look-1：设计预览 · 64×64'
  const look = await answeredTool(call, tool, 'look_design', args, { text, pngs: [{ id: 'look-1', base64 }] })
  assert.equal(look.tool, 'look_design')
  assert.equal(look.status, 'ok')
  assert.equal(look.result.text, text)
  assert.equal(look.result.images.length, 1)
  const [{ id }] = look.result.images
  assert.equal(dirname(dirname(id)), workspace)
  assert.match(id, /\/aicode-design-studio-images-[^/]+\/[^/]+\.png$/u)
  assert.deepEqual(await readFile(id), Buffer.from(base64, 'base64'))
  assert.equal((await ui({ action: 'stop' })).running, false)
  await assert.rejects(lstat(id), { code: 'ENOENT' })
  await assert.rejects(lstat(dirname(id)), { code: 'ENOENT' })
})

test('current 仅接受当前绑定的递增序号，切换配对后清除旧页并重置序号', async t => {
  const { context, target, ui } = await fixture(t)
  const first = await connect(ui, context)
  const current = { path: target, title: '设计预览', paths: [target], screenId: 'screen-a' }
  await first('current', { current, seq: 1 }, 400)
  await first('current', { current, binding: 0 }, 400)
  assert.equal((await first('poll', pollOptions)).current, null)
  const accepted = await first('current', { current, seq: 1, binding: 0 })
  assert.equal(accepted.ok, true)
  assert.deepEqual((await first('poll', pollOptions)).current, current)
  const latest = { ...current, screenId: 'screen-b' }
  assert.equal((await first('current', { current: latest, seq: 2, binding: 0 })).ok, true)
  for (const seq of [1, 2]) await first('current', { current, seq, binding: 0 }, 400)
  const kept = await first('poll', pollOptions)
  assert.equal(kept.binding, 0)
  assert.deepEqual(kept.current, latest)
  const nextContext = { ...context, contextKey: 'scope-2', sessionId: 'session-2' }
  const second = await connect(ui, nextContext)
  const reset = await second('poll', pollOptions)
  assert.equal(reset.current, null)
  assert.equal(reset.binding, 0)
  await expectExpired(first)
  assert.equal((await second('current', { current, seq: 1, binding: 0 })).ok, true)
  assert.deepEqual((await second('poll', pollOptions)).current, current)
})

test('浮窗的 snapshot 请求经 overlay.message 按原窗口和请求编号回包', async t => {
  const { context, ui, overlay, hostCalls } = await fixture(t)
  const call = await connect(ui, context)
  assert.equal((await call('dock')).dock, true)
  assert.equal((await overlay({ action: 'snapshot' })).running, true)
  assert.equal(hostCalls.filter(({ method }) => method === 'host.overlay.postMessage').length, 1)
})
