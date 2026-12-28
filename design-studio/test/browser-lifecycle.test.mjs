import assert from 'node:assert/strict'
import { request } from 'node:http'
import { json } from 'node:stream/consumers'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createService } from '../dist/browser/service.mjs'

const first = { workspace: '/studio/one', contextKey: 'scope-1', sessionId: 'session-1' }
const second = { workspace: '/studio/two', contextKey: 'scope-2', sessionId: 'session-2' }
const ready = { tools: true, visible: true }

function fixture(t, hostCall = () => assert.fail('不应请求宿主')) {
  const service = createService({
    bind: context => ({ context: { ...context }, resolvePath: path => path }),
    hostCall,
  })
  t.after(() => service.close())
  return service
}

function assertPublic(state) {
  assert.ok(!/#pair=|[A-Za-z0-9_-]{43}|data:image\/|private-host-detail/.test(JSON.stringify(state)), '公开状态不应包含凭据、快照或宿主错误原文')
}

function assertRejected(state) {
  assert.equal(state.ok, false)
  assert.ok(!state.approval && !Object.hasOwn(state, 'url'))
  assertPublic(state)
}

function assertContextConflict(state) {
  assertRejected(state)
  assert.equal(state.contextConflict, true)
  assert.equal(state.running, true)
}

function approvalFixture(t) {
  const decisions = [], overlays = []
  const id = 'approval-pending'
  let approval = null, finish
  const service = fixture(t, async (method, params) => {
    if (method === 'host.overlay.create') {
      overlays.push('create')
      return { overlayId: 'current' }
    }
    if (method === 'host.overlay.close') {
      overlays.push(`close:${params.overlayId}`)
      return { closed: true }
    }
    if (method === 'host.tools.pending') return { approval }
    if (method === 'host.tools.execute') {
      approval = { id, toolName: params.name, sessionId: params.sessionId, argsPreview: JSON.stringify(params.arguments) }
      return new Promise(resolve => { finish = resolve })
    }
    assert.equal(method, 'host.tools.resolve')
    decisions.push(params)
    approval = null
    finish({ status: 'error' })
    return { ok: true }
  })
  return { service, id, decisions, overlays }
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
  assert.equal(response.statusCode, status)
  assert.equal(envelope.ok, status === 200)
  return envelope.result
}

async function connect(service, context) {
  const link = await service.ui({ action: 'link', context })
  assert.ok(link.ok && /^http:\/\/127\.0\.0\.1:\d+\/pages\/studio\.html#pair=[\w-]{43}$/.test(link.url))
  const { origin, hash } = new URL(link.url)
  const paired = await post(origin, '/api/pair', { pair: hash.slice(6) })
  assert.ok(typeof paired.token === 'string' && /^[\w-]{43}$/.test(paired.token))
  assert.equal(paired.context.contextKey, context.contextKey)
  assert.equal(paired.binding, 0)
  return (method, args, status) => post(origin, '/api/call', { method, args }, paired.token, status)
}

async function expectRevoked(call) {
  try {
    await call('context', {}, 403)
  } catch (error) {
    if (error.code !== 'ECONNREFUSED') throw error
  }
}

for (const action of ['close()', '切换工作区']) {
  test(`dock 创建中执行 ${action} 不等待宿主，撤销旧连接、任务和排队请求，只收回迟到的旧窗`, { timeout: 10_000 }, async t => {
    const closed = []
    let notify, release, creates = 0
    const started = new Promise(resolve => { notify = resolve })
    const delayed = new Promise(resolve => { release = resolve })
    const service = fixture(t, async (method, { overlayId }) => {
      if (method === 'host.overlay.create') {
        if (++creates === 1) {
          notify()
          return delayed
        }
        return { overlayId: 'current' }
      }
      assert.equal(method, 'host.overlay.close')
      closed.push(overlayId)
      return { closed: true }
    })
    const old = await connect(service, first)
    await old('poll', ready)
    const pending = service.tool('preview_page', 'previewController.previewPage', { target: `${first.workspace}/index.html` })
    assert.equal((await old('poll', ready)).job?.tool, 'preview_page')
    const opening = service.ui({ action: 'dock' })
    await started
    const queued = service.ui({ action: 'link', context: first })
    let current
    try {
      const stop = action === 'close()' ? service.close() : service.ui({ action: 'status', context: second })
      const [state, cancelled] = await Promise.all([stop, pending, expectRevoked(old)])
      assertPublic([state, cancelled])
      assert.ok(state.ok && !state.running && !state.connected && !state.dock)
      assert.equal(cancelled.ok, false)
      assert.equal(cancelled.status, 'failed')
      assert.equal(cancelled.error.code, 'studio-failed')
      current = await connect(service, second)
      assert.equal((await service.ui({ action: 'dock' })).dock, true)
      assert.deepEqual(closed, [])
    } finally {
      release({ overlayId: 'slow' })
    }
    const [late, stale] = await Promise.all([opening, queued])
    assertPublic([late, stale])
    assert.equal(late.ok, false)
    assert.equal(stale.ok, false)
    assert.ok(!Object.hasOwn(stale, 'url'))
    assert.deepEqual(closed, ['slow'])
    assert.equal((await current('context')).workspace, second.workspace)
    const poll = await current('poll', ready)
    assert.equal(poll.dock, true)
    assert.ok(!poll.job)
  })
}

for (const [failure, fromUi] of [['返回 false', false], ['抛出异常', false], ['返回 false', true]]) {
  test(`stop 时宿主连续两次${failure}，保留未关闭浮窗状态，${fromUi ? '启动页带当前版本的 ' : ''}undock 可重试`, async t => {
    const closed = []
    const service = fixture(t, async (method, { overlayId }) => {
      if (method === 'host.overlay.create') return { overlayId: 'retry' }
      assert.equal(method, 'host.overlay.close')
      closed.push(overlayId)
      if (closed.length > 2) return { closed: true }
      if (failure === '返回 false') return false
      throw new Error('private-host-detail')
    })
    assert.ok((await service.ui({ action: 'link', context: first })).running)
    assert.equal((await service.ui({ action: 'dock' })).dock, true)
    const stopped = await service.ui({ action: 'stop' })
    assert.deepEqual(closed, ['retry', 'retry'])
    const status = await service.ui({ action: 'status', context: first })
    for (const state of [stopped, status]) {
      assertPublic(state)
      assert.ok(!state.ok && !state.running && !state.connected && state.dock)
      assert.ok(/悬浮窗/.test(state.message))
    }
    if (fromUi) assert.ok(Number.isFinite(status.serviceRevision))
    const retried = await service.ui(fromUi
      ? { action: 'undock', context: first, serviceRevision: status.serviceRevision }
      : { action: 'undock' })
    assert.ok(retried.ok && !retried.running && !retried.dock)
    assert.deepEqual(closed, ['retry', 'retry', 'retry'])
    assert.equal((await service.ui({ action: 'status', context: first })).dock, false)
  })
}

for (const [absence, fields] of [['缺失', {}], ['为空', { sessionId: '' }]]) {
  const scoped = { ...first, theme: 'light' }
  const unscoped = { workspace: first.workspace, contextKey: first.contextKey, ...fields, theme: 'dark' }
  for (const [direction, owner, other] of [
    [`非空 → ${absence}`, scoped, unscoped],
    [`${absence} → 非空`, unscoped, scoped],
  ]) {
    for (const action of ['status', 'open', 'link']) {
      test(`同范围 sessionId ${direction} 的 ${action} 不接管配对，显式 stop 后才可切换`, async t => {
        const hostCall = t.mock.fn()
        const service = fixture(t, hostCall)
        const current = await connect(service, { ...owner })
        assertContextConflict(await service.ui({ action, context: { ...other } }))
        assert.equal(hostCall.mock.callCount(), 0)
        assert.deepEqual(await current('context'), owner)
        const kept = await service.ui({ action: 'invalidate', context: other })
        assert.ok(kept.ok && kept.running && kept.connected)
        assert.deepEqual(await current('context'), owner)
        const stopped = await service.ui({ action: 'stop' })
        assert.ok(stopped.ok && !stopped.running && !stopped.connected)
        await expectRevoked(current)
        const next = await connect(service, other)
        assert.deepEqual(await next('context'), other)
      })
    }

    test(`同范围 sessionId ${direction} 不能读取或取消配对前的待审批请求，原入口仍可 invalidate`, async t => {
      const { service, id, decisions } = approvalFixture(t)
      const opening = await service.ui({ action: 'open', context: owner })
      assert.ok(opening.ok && opening.running && opening.opening && !opening.connected)
      await setImmediate()
      assert.equal((await service.ui({ action: 'status', context: owner })).approval?.id, id)
      for (const action of ['status', 'open', 'link']) {
        assertContextConflict(await service.ui({ action, context: other }))
      }
      assert.deepEqual(decisions, [])
      const stopped = await service.ui({ action: 'invalidate', context: owner })
      assert.ok(stopped.ok && !stopped.running)
      assert.deepEqual(decisions, [{ requestId: id, choice: 'reject' }])
    })

    test(`无活动服务时 sessionId ${direction} 的只读 status 不阻止另一入口首次配对`, async t => {
      const service = fixture(t)
      for (const context of [owner, other, owner]) {
        const state = await service.ui({ action: 'status', context })
        assert.ok(state.ok && !state.running && !state.connected && !state.contextConflict)
      }
      const current = await connect(service, other)
      assert.deepEqual(await current('context'), other)
    })
  }
}

const otherEntry = { workspace: first.workspace, contextKey: first.contextKey }

test('冲突结果允许确认停止当前服务，同一入口重开后不能重放旧确认', async t => {
  const service = fixture(t)
  const original = await connect(service, first)
  const status = await service.ui({ action: 'status', context: first })
  const conflict = await service.ui({ action: 'status', context: otherEntry })
  assertContextConflict(conflict)
  assert.ok(Number.isFinite(status.serviceRevision))
  assert.equal(conflict.serviceRevision, status.serviceRevision)
  const confirm = { action: 'stop', context: otherEntry, serviceRevision: conflict.serviceRevision }
  const stopped = await service.ui(confirm)
  assert.ok(stopped.ok && !stopped.running && !stopped.connected)
  await expectRevoked(original)
  const current = await connect(service, first)
  const refreshed = await service.ui({ action: 'status', context: otherEntry })
  assertContextConflict(refreshed)
  assert.ok(Number.isFinite(refreshed.serviceRevision))
  assert.notEqual(refreshed.serviceRevision, confirm.serviceRevision)
  assertRejected(await service.ui(confirm))
  assert.deepEqual(await current('context'), { ...first, theme: 'dark' })
})

for (const stale of [true, false]) {
  for (const action of stale ? ['stop', 'dock', 'undock', 'decide'] : ['dock', 'undock', 'decide']) {
    test(`${stale ? '重开前的旧版本' : '当前版本但另一入口'} ${action} 不干扰配对、浮窗或待审批请求`, async t => {
      let now = 1_000_000
      t.mock.method(Date, 'now', () => now)
      const { service, id, decisions, overlays } = approvalFixture(t)
      let previous
      if (stale) {
        const link = await service.ui({ action: 'link', context: first })
        assert.ok(link.ok && link.running && Number.isFinite(link.serviceRevision))
        previous = link.serviceRevision
        const stopped = await service.ui({ action: 'stop', context: first, serviceRevision: previous })
        assert.ok(stopped.ok && !stopped.running)
      }
      const current = await connect(service, first)
      now += 20_000
      const opening = await service.ui({ action: 'open', context: first })
      assert.ok(opening.ok && opening.opening && Number.isFinite(opening.serviceRevision))
      await setImmediate()
      assert.equal((await current('context')).sessionId, first.sessionId)
      const state = await service.ui({ action: 'status', context: first })
      assert.ok(state.ok && state.running && state.connected)
      assert.equal(state.approval?.id, id)
      assert.equal(state.serviceRevision, opening.serviceRevision)
      if (stale) assert.notEqual(state.serviceRevision, previous)
      const owner = { context: first, serviceRevision: state.serviceRevision }
      if (action === 'undock') assert.equal((await service.ui({ action: 'dock', ...owner })).dock, true)
      const command = action === 'decide' ? { action, requestId: id, choice: 'once' } : { action }
      const invalid = stale ? { context: first, serviceRevision: previous } : { ...owner, context: otherEntry }
      assertRejected(await service.ui({ ...command, ...invalid }))
      assert.deepEqual(decisions, [])
      assert.deepEqual(overlays, ['create'])
      assert.deepEqual(await current('context'), { ...first, theme: 'dark' })
      const kept = await service.ui({ action: 'status', context: first })
      assert.equal(kept.serviceRevision, owner.serviceRevision)
      assert.equal(kept.approval?.id, id)
      assert.equal(kept.dock, true)
      const accepted = await service.ui({ ...command, ...owner })
      assert.equal(accepted.ok, true)
      if (action === 'decide') assert.deepEqual(decisions, [{ requestId: id, choice: 'once' }])
      if (action === 'dock') assert.deepEqual(overlays, ['create'])
      if (action === 'undock') assert.deepEqual(overlays, ['create', 'close:current'])
      if (action === 'stop') await expectRevoked(current)
    })
  }
}

for (const [change, context, keeps] of [
  ['workspace', { workspace: second.workspace, contextKey: first.contextKey }, false],
  ['contextKey', { workspace: first.workspace, contextKey: second.contextKey, sessionId: '' }, false],
  ['非空 sessionId', { ...first, sessionId: second.sessionId }, true],
]) {
  test(`${change} 改变${keeps ? '（同工作区换会话）保留服务与旧配对' : '隔离旧配对'}`, async t => {
    const service = fixture(t)
    const old = await connect(service, first)
    const state = await service.ui({ action: 'status', context })
    if (keeps) {
      assert.ok(state.ok && state.running && state.connected && !state.contextConflict)
      assert.deepEqual(await old('context'), { ...first, theme: 'dark' })
      const link = await service.ui({ action: 'link', context })
      assert.ok(link.ok && link.running && link.url)
    } else {
      assert.ok(state.ok && !state.running && !state.connected && !state.contextConflict)
      await expectRevoked(old)
    }
    const current = await connect(service, context)
    // 服务会话上下文保持最初建立服务时的会话；同一工作区换会话只允许继续访问，不重写上下文。
    assert.deepEqual(await current('context'), { ...(keeps ? first : context), theme: 'dark' })
  })
}

test('启动刷新交错：link 和 status 完成前立即 invalidate 不启动服务或发出链接', async t => {
  const service = fixture(t)
  const start = service.ui({ action: 'link', context: first })
  const poll = service.ui({ action: 'status', context: first })
  const stop = service.ui({ action: 'invalidate', context: first })
  const [link, refreshed, stopped] = await Promise.all([start, poll, stop])
  assertRejected(link)
  assert.ok(stopped.ok && !stopped.running && !link.running && !refreshed.running)
  const state = await service.ui({ action: 'status', context: first })
  assert.ok(state.ok && !state.running && !state.connected)
})

test('启动刷新交错：link 和 status 完成后 invalidate 撤销原连接', async t => {
  const service = fixture(t)
  const start = connect(service, first)
  const poll = service.ui({ action: 'status', context: first })
  const [current, refreshed] = await Promise.all([start, poll])
  assert.ok(refreshed.ok && refreshed.running)
  const stopped = await service.ui({ action: 'invalidate', context: first })
  assert.ok(stopped.ok && !stopped.running && !stopped.connected)
  await expectRevoked(current)
})

test('迟到的 invalidate 不能停用新工作区，只有三项身份均匹配时才断开', async t => {
  const service = fixture(t)
  const old = await connect(service, first)
  const current = await connect(service, second)
  await expectRevoked(old)
  for (const stale of [first, ...Object.keys(first).map(key => ({ ...second, [key]: first[key] }))]) {
    const state = await service.ui({ action: 'invalidate', context: stale })
    assert.ok(state.ok && state.running && state.connected)
    assert.equal((await current('context')).contextKey, second.contextKey)
  }
  const stopped = await service.ui({ action: 'invalidate', context: second })
  assert.ok(stopped.ok && !stopped.running)
  await expectRevoked(current)
})

test('手动配对仍在线时 open 不另开标签，心跳过期后才允许新建', async t => {
  let now = 1_000_000
  t.mock.method(Date, 'now', () => now)
  const actions = []
  const service = fixture(t, async (method, params) => {
    if (method === 'host.tools.pending') return { approval: null }
    assert.equal(method, 'host.tools.execute')
    actions.push(params.arguments.action)
    return { status: 'error' }
  })
  await connect(service, first)
  now += 19_999
  const existing = await service.ui({ action: 'open', context: first })
  await setImmediate()
  assertPublic(existing)
  assert.ok(existing.ok && existing.connected && !existing.opening && !existing.approval)
  assert.ok(/手动|临时链接/.test(existing.message))
  assert.deepEqual(actions, [])
  now++
  const expired = await service.ui({ action: 'open', context: first })
  await setImmediate()
  assert.ok(expired.ok && !expired.connected)
  assert.deepEqual(actions, ['newTab'])
})

test('切回聊天时后台轮询保留截图请求，回到原工作台同步一次并保留已收到的画面', async t => {
  let now = 1_000_000, reply
  t.mock.method(Date, 'now', () => now)
  const service = fixture(t, async (method, params) => {
    if (method === 'host.overlay.create') return { overlayId: 'dock' }
    if (method === 'host.overlay.close') return { closed: true }
    assert.equal(method, 'host.overlay.postMessage')
    reply = params.payload.result
    return { delivered: true }
  })
  const call = await connect(service, first)
  await service.ui({ action: 'dock', context: first })
  const path = `${first.workspace}/index.html`
  const current = { path, title: '手机记账' }
  assert.equal((await call('current', { current, seq: 1, binding: 0 })).ok, true)
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  await call('snapshot', { path, image }, 400)
  assert.equal((await call('poll', { ...ready, visible: false })).commands, undefined)
  assert.deepEqual((await call('poll', ready)).commands, [{ command: 'snapshot' }])
  assert.deepEqual((await call('poll', ready)).commands, [{ command: 'snapshot' }])
  assert.deepEqual((await call('poll', ready)).commands, [{ command: 'snapshot' }])
  assert.equal((await call('poll', ready)).commands, undefined)
  const { ok, revision } = await call('snapshot', { path, image, binding: 0 })
  assert.equal(ok, true)
  assert.equal(revision, 1)
  assert.equal((await call('poll', ready)).commands, undefined)
  now += 20_001
  const snapshot = args => service.overlay({ overlayId: 'dock', payload: { type: 'studio.browser', requestId: 'frame', args: { action: 'snapshot', ...args } } })
  await snapshot({})
  assert.equal(reply.image, image)
  assert.equal(reply.title, current.title)
  assert.equal(reply.revision, revision)
  assert.equal(reply.connected, false)
  assert.match(reply.browserMessage, /上次画面/)
  await snapshot({ revision })
  assert.equal(reply.unchanged, true)
  assert.equal(reply.image, undefined)
  assert.equal((await call('poll', { ...ready, visible: false })).commands, undefined)
  assert.deepEqual((await call('poll', ready)).commands, [{ command: 'snapshot' }])
  assert.equal((await service.ui({ action: 'status', context: first })).connected, true)
})

for (const manual of [false, true]) {
  for (const dock of [false, true]) {
    const action = `${dock ? '悬浮窗' : '启动页'} open ${manual ? '提示手动切回' : '仅核验并选中原标签'}`
    test(`预览切回：心跳冻结 20 秒，${action}，原连接恢复后派发`, { timeout: 5000 }, t => resume(t, true))
    test(`无待发预览：心跳冻结超过 20 秒，${action}，原连接恢复后可接新任务`, { timeout: 5000 }, t => resume(t, false))

    async function resume(t, withPreview) {
      let now = 1_000_000, url, reply
      t.mock.method(Date, 'now', () => now)
      const actions = []
      const service = fixture(t, async (method, params) => {
        if (method === 'host.overlay.create') return { overlayId: 'dock' }
        if (method === 'host.overlay.close') return { closed: true }
        if (method === 'host.overlay.postMessage') {
          reply = params.payload.result
          return { delivered: true }
        }
        if (method === 'host.tools.pending') return { approval: null }
        assert.equal(method, 'host.tools.execute')
        const { action, tabId } = params.arguments
        actions.push(action === 'selectTab' ? [action, tabId] : action)
        if (action === 'newTab') url = params.arguments.url
        const data = { ok: true, action, tabId: 'owned' }
        if (action === 'listTabs') data.detail = { tabs: [{ id: 'owned', url: url.split('#')[0] }] }
        return { status: 'success', data }
      })
      const initial = await service.ui({ action: manual ? 'link' : 'open', context: first })
      await setImmediate()
      assert.deepEqual(actions.splice(0), manual ? [] : ['newTab', 'listTabs'])
      const { origin, hash } = new URL(manual ? initial.url : url)
      const { token } = await post(origin, '/api/pair', { pair: hash.slice(6) })
      const call = (method, args) => post(origin, '/api/call', { method, args }, token)
      if (dock) assert.equal((await service.ui({ action: 'dock', context: first })).dock, true)
      await call('poll', ready)
      now += withPreview ? 20_000 : 20_001
      const target = `${first.workspace}/index.html`
      const preview = () => service.tool('preview_page', 'previewController.previewPage', { target })
      let pending = withPreview ? preview() : null
      if (dock && !withPreview) {
        await service.overlay({ overlayId: 'dock', payload: { type: 'studio.browser', requestId: 'empty', args: { action: 'snapshot' } } })
        assert.equal(reply.connected, false)
        assert.equal(reply.running, true)
        assert.match(reply.message, /生成.*打开网页/)
        assert.match(reply.browserMessage, manual ? /手动/ : /回工作台/)
        assert.doesNotMatch(reply.browserMessage, /连接已暂停|复制临时链接/)
        assertPublic(reply)
      }
      if (dock) {
        await service.overlay({ overlayId: 'dock', payload: { type: 'studio.browser', requestId: 'resume', args: { action: 'open' } } })
      } else reply = await service.ui({ action: 'open', context: first })
      await setImmediate()
      const status = await service.ui({ action: 'status', context: first })
      for (const state of [reply, status]) {
        assertPublic(state)
        assert.equal(state.ok, true)
        assert.equal(state.connected, false)
        if (!withPreview) assert.doesNotMatch(state.browserMessage ?? state.message ?? '', /预览.*等待|等待.*预览/)
      }
      assert.equal(status.opening, false)
      assert.deepEqual(actions, manual ? [] : ['listTabs', ['selectTab', 'owned']])
      if (manual) assert.match(dock ? reply.browserMessage : reply.message, /切回.*手动|手动.*切回/)
      if (!withPreview) {
        assert.ok(!(await call('poll', ready)).job)
        assert.equal((await service.ui({ action: 'status', context: first })).connected, true)
        pending = preview()
      }
      const { job } = await call('poll', ready)
      assert.equal(job?.tool, 'preview_page')
      assert.deepEqual(job.args, { target })
      assert.ok(!(await call('poll', ready)).job)
      await call('toolResult', { id: job.id, result: { path: target, text: '已恢复' } })
      assert.equal((await pending).result?.text, '已恢复')
    }
  }
}
