import assert from 'node:assert/strict'
import test from 'node:test'
import { createBrowserTabs } from '../src/browser/tabs.mjs'

const origin = 'http://127.0.0.1:43127'
const sessionId = 'plugin:mi.design-studio:browser'

function deferred() {
  let resolve
  let reject
  const promise = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

async function until(predicate, message = 'condition was not reached') {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await predicate()) return
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.fail(message)
}

function success(args, data = {}, images) {
  return {
    status: 'success',
    data: { ok: true, action: args.action, ...data },
    ...(images === undefined ? {} : { images })
  }
}

function makeHost({ tabs = [], onExecute, pending = null, images = [] } = {}) {
  const calls = []
  let currentPending = pending
  const hostCall = async (method, params) => {
    calls.push({ method, params })
    if (method === 'host.tools.pending') {
      assert.deepEqual(params, { sessionId })
      return { approval: currentPending }
    }
    if (method === 'host.tools.resolve') {
      if (currentPending?.id !== params.requestId) return { ok: false }
      if (onExecute?.onResolve) await onExecute.onResolve(params)
      currentPending = null
      return { ok: true }
    }
    if (method === 'host.tools.execute') {
      assert.equal(params.name, 'browser')
      assert.equal(params.sessionId, sessionId)
      assert.equal(params.timeoutMs, 28_000)
      return onExecute
        ? onExecute.execute(params, { tabs, calls, setPending: (value) => { currentPending = value } })
        : executeDefault(params, tabs, images)
    }
    throw new Error(`Unexpected host call ${method}`)
  }
  return { hostCall, calls, setPending(value) { currentPending = value }, get pending() { return currentPending } }
}

function executeDefault(params, tabs, images) {
  const args = params.arguments
  if (args.action === 'listTabs') {
    return success(args, { detail: { tabs: tabs.map((tab) => ({ ...tab })), activeTabId: tabs.find((tab) => tab.active)?.id ?? null } })
  }
  if (args.action === 'newTab') {
    const id = tabs.some((tab) => tab.id === 'tab-new') ? 'tab-replacement' : 'tab-new'
    const tab = { id, url: args.url, title: 'Studio', loading: false, active: true }
    tabs.push(tab)
    return success(args, { tabId: tab.id })
  }
  if (args.action === 'selectTab') {
    const tab = tabs.find((item) => item.id === args.tabId)
    if (!tab) return { status: 'error', message: 'raw host error' }
    for (const item of tabs) item.active = item.id === tab.id
    return success(args, { tabId: tab.id })
  }
  if (args.action === 'navigate') {
    const tab = tabs.find((item) => item.id === args.tabId)
    if (!tab) return { status: 'error' }
    tab.url = args.url
    return success(args, { tabId: tab.id })
  }
  if (args.action === 'screenshot') return success(args, {}, images)
  throw new Error(`Unexpected action ${args.action}`)
}

function create(host, options = {}) {
  let linkNumber = 0
  let connected = options.connected ?? true
  return {
    tabs: createBrowserTabs({
      hostCall: host.hostCall,
      origin,
      issueLink() {
        linkNumber += 1
        return `${origin}/pages/studio.html#pair=paired-${linkNumber}`
      },
      connected: () => connected
    }),
    get linkNumber() { return linkNumber },
    set connected(value) { connected = value }
  }
}

test('validates only the runtime loopback origin and required callbacks', () => {
  const host = makeHost()
  const valid = { hostCall: host.hostCall, origin, issueLink: () => `${origin}/pages/studio.html#pair=paired`, connected: () => true }
  assert.doesNotThrow(() => createBrowserTabs(valid))
  for (const bad of [
    'http://localhost:43127',
    'https://127.0.0.1:43127',
    'http://127.0.0.1:43127/',
    'http://127.0.0.1:43127/path',
    'http://127.0.0.1:0',
    'http://127.0.0.1'
  ]) assert.throws(() => createBrowserTabs({ ...valid, origin: bad }), TypeError)
  assert.throws(() => createBrowserTabs({ ...valid, hostCall: null }), TypeError)
})

test('open synchronously starts once, creates a paired workbench tab, and never returns link data', async () => {
  const host = makeHost()
  const app = create(host)
  assert.equal(app.tabs.open(), undefined)
  assert.equal(app.tabs.status() instanceof Promise, true)
  assert.equal(app.tabs.open(), undefined)
  await until(async () => !(await app.tabs.status()).opening)
  assert.equal(host.calls.filter((call) => call.params.arguments?.action === 'newTab').length, 1)
  assert.equal(app.linkNumber, 1)
  const newTab = host.calls.find((call) => call.method === 'host.tools.execute' && call.params.arguments.action === 'newTab')
  assert.equal(newTab.params.arguments.url, `${origin}/pages/studio.html#pair=paired-1`)
  const snapshot = await app.tabs.status()
  assert.equal(JSON.stringify(snapshot).includes('paired-1'), false)
  assert.deepEqual(snapshot, { opening: false })
  app.tabs.dispose()
})

test('项目打开同步返回受理状态，仅已受理的请求回报一次核验结果', async () => {
  const host = makeHost()
  const { tabs } = create(host)
  const results = []
  const settled = success => results.push(success)
  assert.equal(tabs.open(settled), true)
  assert.equal(tabs.open(settled), false)
  assert.deepEqual(results, [])
  await until(async () => !(await tabs.status()).opening)
  assert.deepEqual(results, [true])

  host.setPending({ id: 'other' })
  assert.equal(tabs.open(settled), true)
  await until(async () => !(await tabs.status()).opening)
  assert.deepEqual(results, [true, false])
  await tabs.dispose()
  assert.equal(tabs.open(), undefined)
  assert.equal(tabs.open(settled), false)
  assert.deepEqual(results, [true, false])
})

test('reuses only a verified workbench tab and signs a fresh link after connection loss', async () => {
  const tabs = []
  const host = makeHost({ tabs })
  const app = create(host)
  app.tabs.open()
  await until(async () => !(await app.tabs.status()).opening)
  tabs[0].url = `${origin}/pages/studio.html`
  host.calls.length = 0
  app.tabs.open()
  await until(async () => !(await app.tabs.status()).opening)
  assert.equal(app.linkNumber, 1)
  assert.deepEqual(host.calls.flatMap(({ params }) => params.arguments ?? []), [
    { action: 'listTabs' }, { action: 'selectTab', tabId: 'tab-new' }
  ])
  host.calls.length = 0
  app.connected = false
  app.tabs.open()
  await until(async () => !(await app.tabs.status()).opening)
  assert.equal(app.linkNumber, 2)
  const actions = host.calls.flatMap(({ params }) => params.arguments ?? [])
  assert.deepEqual(actions.map((item) => item.action), ['listTabs', 'selectTab', 'navigate', 'listTabs'])
  assert.deepEqual(actions[2], { action: 'navigate', url: `${origin}/pages/studio.html#pair=paired-2`, tabId: 'tab-new' })
  assert.deepEqual(await app.tabs.status(), { opening: false })
  app.tabs.dispose()
})

test('rechecks a rejected new-tab verification only on explicit open and reuses the paired tab after approval', async () => {
  const tabs = []
  const image = { mimeType: 'image/png', base64: 'aGVsbG8=' }
  let waiting, checks = 0
  const host = makeHost({ tabs, onExecute: {
    execute(params, { setPending }) {
      const args = params.arguments
      if (args.action !== 'listTabs' || checks === 2) return executeDefault(params, tabs, [image])
      waiting = deferred()
      setPending({ id: `verify-${++checks}`, sessionId, toolName: 'browser', argsPreview: JSON.stringify(args) })
      return waiting.promise
    },
    onResolve({ choice }) {
      waiting.resolve(choice === 'reject'
        ? { status: 'error', code: 'TOOL_USER_REJECTED' }
        : success({ action: 'listTabs' }, { detail: { tabs } }))
    }
  } })
  const app = create(host)
  const actions = () => host.calls.flatMap(({ params }) => params.arguments?.action ?? [])
  app.tabs.open()
  await until(() => host.pending)
  tabs[0].url = `${origin}/pages/studio.html`
  assert.deepEqual((await app.tabs.status()).approval, { id: 'verify-1', label: '核验工作台标签' })
  await app.tabs.decide('verify-1', false)
  await until(async () => !(await app.tabs.status()).opening)
  assert.match((await app.tabs.status()).message, /无法核验/u)
  await assert.rejects(app.tabs.capture(), /尚无已核验/u)
  assert.deepEqual(actions(), ['newTab', 'listTabs'])

  app.tabs.open()
  await until(() => host.pending)
  assert.deepEqual(actions(), ['newTab', 'listTabs', 'listTabs'])
  assert.deepEqual((await app.tabs.status()).approval, { id: 'verify-2', label: '核验工作台标签' })
  await assert.rejects(app.tabs.decide('verify-1', true), /已失效/u)
  await app.tabs.decide('verify-2', true)
  await until(async () => !(await app.tabs.status()).opening)
  assert.deepEqual(await app.tabs.status(), { opening: false })
  assert.deepEqual(actions(), ['newTab', 'listTabs', 'listTabs', 'selectTab'])
  assert.equal(host.calls.at(-1).params.arguments.tabId, 'tab-new')
  assert.equal(app.linkNumber, 1)
  assert.deepEqual(await app.tabs.capture(), image)
  app.tabs.dispose()
})

test('a failed initial tab check cannot lead to acting on a missing, departed or unrelated tab on retry', async () => {
  for (const url of [null, 'https://example.test/', `${origin}/pages/studio.html#pair=other`]) {
    const tabs = []
    let failed = false
    const host = makeHost({ tabs, onExecute: {
      execute(params) {
        if (params.arguments.action === 'listTabs' && !failed) {
          failed = true
          throw new Error('private host error')
        }
        return executeDefault(params, tabs)
      }
    } })
    const app = create(host, { connected: false })
    app.tabs.open()
    await until(async () => !(await app.tabs.status()).opening)
    assert.match((await app.tabs.status()).message, /无法核验/u)
    tabs.push({ ...tabs[0], id: 'unrelated' })
    if (url === null) tabs.shift()
    else tabs[0].url = url
    host.calls.length = 0
    app.tabs.open()
    await until(async () => !(await app.tabs.status()).opening)
    assert.match((await app.tabs.status()).message, /未能核验/u)
    await assert.rejects(app.tabs.capture(), /尚无已核验/u)
    assert.deepEqual(host.calls.flatMap(({ params }) => params.arguments ?? []), [{ action: 'listTabs' }])
    assert.equal(app.linkNumber, 1)
    app.tabs.dispose()
  }
})

test('opens a new paired tab instead of reusing an unpaired workbench and refuses capture after URL changes', async () => {
  const tabs = [
    { id: 'tab-other', url: 'https://example.test/', title: 'Other', loading: false, active: true },
    { id: 'tab-unpaired-studio', url: `${origin}/pages/studio.html#another-session`, title: 'Studio', loading: false, active: false }
  ]
  const host = makeHost({ tabs, images: [{ mimeType: 'image/png', base64: 'aGVsbG8=' }] })
  const app = create(host)
  app.tabs.open()
  await until(async () => !(await app.tabs.status()).opening)
  assert.equal(tabs.length, 3)
  assert.equal(tabs[0].url, 'https://example.test/')
  assert.equal(tabs[1].url, `${origin}/pages/studio.html#another-session`)
  assert.deepEqual(await app.tabs.capture(), { mimeType: 'image/png', base64: 'aGVsbG8=' })
  tabs.find((tab) => tab.id === 'tab-new').url = `${origin}/pages/studio.html#attacker-replacement`
  await assert.rejects(app.tabs.capture(), /已拒绝截图/u)
  assert.equal(host.calls.filter((call) => call.method === 'host.tools.execute' && call.params.arguments.action === 'screenshot').length, 1)
  app.tabs.dispose()
})

test('approval exposes only a local label and resolves the exact pending browser action once', async () => {
  const waiting = deferred()
  const approvalId = 'approval-browser-1'
  const tabs = []
  const host = makeHost({
    tabs,
    onExecute: {
      async execute(params, context) {
        const args = params.arguments
        if (args.action === 'listTabs') return executeDefault(params, context.tabs)
        if (args.action === 'newTab') {
          context.setPending({
            id: approvalId,
            toolName: 'browser',
            sessionId,
            argsPreview: JSON.stringify(args),
            title: 'Sensitive runtime URL',
            summary: 'Sensitive runtime URL',
            details: args.url
          })
          return waiting.promise
        }
        throw new Error('unexpected action')
      },
      onResolve(params) {
        assert.deepEqual(params, { requestId: approvalId, choice: 'once' })
        tabs.push({ id: 'tab-owned', url: `${origin}/pages/studio.html`, title: 'Studio', loading: false, active: true })
        waiting.resolve(success({ action: 'newTab' }, { tabId: 'tab-owned' }))
      }
    }
  })
  const app = create(host)
  app.tabs.open()
  await until(() => host.pending?.id === approvalId)
  const state = await app.tabs.status()
  assert.deepEqual(state.approval, { id: approvalId, label: '打开新的工作台标签' })
  assert.equal(JSON.stringify(state).includes('Sensitive'), false)
  assert.deepEqual(await app.tabs.decide(approvalId, true), { ok: true })
  await until(async () => !(await app.tabs.status()).opening)
  assert.deepEqual(await app.tabs.status(), { opening: false })
  assert.equal(host.calls.filter((call) => call.method === 'host.tools.resolve').length, 1)
  await assert.rejects(app.tabs.decide(approvalId, true), /已失效/u)
  app.tabs.dispose()
})

test('does not expose approval after it becomes another session, tool, or structurally different arguments', async () => {
  const waiting = deferred()
  let approval
  const host = makeHost({
    onExecute: {
      async execute(params, context) {
        const args = params.arguments
        if (args.action === 'listTabs') return executeDefault(params, context.tabs)
        if (args.action === 'newTab') {
          approval = { id: 'foreign', toolName: 'browser', sessionId, argsPreview: JSON.stringify(args) }
          context.setPending(approval)
          return waiting.promise
        }
        throw new Error('unexpected action')
      }
    }
  })
  const app = create(host)
  app.tabs.open()
  await until(() => approval)
  const candidates = [
    { ...approval, sessionId: 'plugin:other:browser' },
    { ...approval, toolName: 'shell' },
    { ...approval, argsPreview: JSON.stringify({ action: 'navigate', url: 'https://evil.test/' }) },
    { ...approval, argsPreview: JSON.stringify({ ...JSON.parse(approval.argsPreview), extra: true }) },
    { ...approval, argsPreview: `${approval.argsPreview}...` },
    { ...approval, argsPreview: ' '.repeat(4001) + approval.argsPreview }
  ]
  for (const candidate of candidates) {
    host.setPending(candidate)
    const state = await app.tabs.status()
    assert.equal(state.approval, undefined)
    await assert.rejects(app.tabs.decide(approval.id, true), /失效/u)
  }
  assert.equal(host.calls.some((call) => call.method === 'host.tools.resolve'), false)
  waiting.reject(new Error('cancelled by test'))
  await until(async () => !(await app.tabs.status()).opening)
  app.tabs.dispose()
})

function approvalHost() {
  const waiting = deferred()
  const host = makeHost({ onExecute: {
    execute(params, { setPending }) {
      const { url, action } = params.arguments
      setPending({ id: 'request-1', sessionId, toolName: 'browser', argsPreview: JSON.stringify({ url, action }) })
      return waiting.promise
    },
    onResolve() {
      waiting.resolve({ status: 'error', code: 'TOOL_USER_REJECTED', message: 'sensitive host details' })
    }
  } })
  return { waiting, host }
}

test('only a displayed approval can be rejected and duplicate decisions never call resolve twice', async () => {
  const { host } = approvalHost()
  const app = create(host)
  app.tabs.open()
  await until(() => host.pending)
  await assert.rejects(app.tabs.decide('request-1', true), /已失效/u)
  const { approval } = await app.tabs.status()
  assert.equal(approval.id, 'request-1')
  await assert.rejects(app.tabs.decide(approval.id, 'always'), /没有可处理/u)
  const decision = app.tabs.decide(approval.id, false)
  await assert.rejects(app.tabs.decide(approval.id, true), /已失效/u)
  assert.deepEqual(await decision, { ok: true })
  await until(async () => !(await app.tabs.status()).opening)
  assert.deepEqual(host.calls.filter(({ method }) => method === 'host.tools.resolve').map(({ params }) => params), [
    { requestId: approval.id, choice: 'reject' }
  ])
  const state = await app.tabs.status()
  assert.ok(state.message)
  assert.doesNotMatch(state.message, /sensitive|127\.0\.0\.1|pair=/u)
  app.tabs.dispose()
})

test('a failed host decision is rechecked before the user retries the same request', async () => {
  const { host } = approvalHost()
  const forward = host.hostCall
  let refused = true
  host.hostCall = (method, params) => {
    if (method === 'host.tools.resolve' && refused) {
      refused = false
      return Promise.resolve({ ok: false })
    }
    return forward(method, params)
  }
  const { tabs } = create(host)
  tabs.open()
  await until(() => host.pending)
  const { approval } = await tabs.status()
  await assert.rejects(tabs.decide(approval.id, true), /未被宿主接受/u)
  assert.deepEqual((await tabs.status()).approval, approval)
  await tabs.decide(approval.id, false)
  await tabs.dispose()
  assert.deepEqual(host.calls.filter(call => call.method === 'host.tools.resolve').map(call => call.params.choice), ['reject'])
})

test('dispose waits for a delayed approval and retries only that matching rejection', async () => {
  const { host } = approvalHost()
  const forward = host.hostCall
  let pendingReads = 0, rejects = 0
  host.hostCall = (method, params) => {
    if (method === 'host.tools.pending' && host.pending && ++pendingReads === 1) {
      return Promise.resolve({ approval: null })
    }
    if (method === 'host.tools.resolve' && ++rejects === 1) {
      assert.equal(params.choice, 'reject')
      return Promise.resolve({ ok: false })
    }
    return forward(method, params)
  }
  const { tabs } = create(host)
  tabs.open()
  await until(() => host.pending)
  const closed = tabs.dispose()
  assert.equal(tabs.dispose(), closed)
  await closed
  assert.equal(rejects, 2)
  assert.equal(host.pending, null)
  assert.equal(host.calls.find(call => call.method === 'host.tools.resolve').params.choice, 'reject')
})

test('revalidates the displayed request ID before a decision or cleanup', async () => {
  const { waiting, host } = approvalHost()
  const app = create(host)
  app.tabs.open()
  await until(() => host.pending)
  const { approval } = await app.tabs.status()
  host.setPending({ ...host.pending, id: 'different-request' })
  await assert.rejects(app.tabs.decide(approval.id, true), /已失效/u)
  assert.equal((await app.tabs.status()).approval, undefined)
  app.tabs.dispose()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(host.calls.some(({ method }) => method === 'host.tools.resolve'), false)
  waiting.resolve({ status: 'error' })
})

test('an outstanding status poll cannot expose a stale approval after disposal', async () => {
  const { host } = approvalHost()
  const pendingPoll = deferred()
  const forward = host.hostCall
  let pause = false
  host.hostCall = (method, params) => {
    if (method === 'host.tools.pending' && pause) {
      pause = false
      return pendingPoll.promise
    }
    return forward(method, params)
  }
  const app = create(host)
  app.tabs.open()
  await until(() => host.pending)
  const old = host.pending
  pause = true
  const poll = app.tabs.status()
  app.tabs.dispose()
  app.tabs.dispose()
  pendingPoll.resolve({ approval: old })
  assert.deepEqual(await poll, { opening: false, message: '浏览器调度已停止。' })
  await until(() => !host.pending)
  assert.equal(host.calls.filter(({ method }) => method === 'host.tools.resolve').length, 1)
  assert.equal(host.calls.find(({ method }) => method === 'host.tools.resolve').params.choice, 'reject')
  await assert.rejects(app.tabs.decide(old.id, true), /没有可处理/u)
})

test('dispose rejects a pending matching approval without exposing tool arguments', async () => {
  const waiting = deferred()
  let approval
  const host = makeHost({
    onExecute: {
      async execute(params, context) {
        const args = params.arguments
        if (args.action === 'listTabs') return executeDefault(params, context.tabs)
        if (args.action === 'newTab') {
          approval = { id: 'approval-dispose', toolName: 'browser', sessionId, argsPreview: JSON.stringify(args) }
          context.setPending(approval)
          return waiting.promise
        }
        throw new Error('unexpected action')
      },
      onResolve(params) {
        assert.deepEqual(params, { requestId: approval.id, choice: 'reject' })
        waiting.resolve({ status: 'error', message: 'rejected' })
      }
    }
  })
  const app = create(host)
  app.tabs.open()
  await until(() => approval)
  assert.deepEqual((await app.tabs.status()).approval, { id: approval.id, label: '打开新的工作台标签' })
  app.tabs.dispose()
  await until(() => host.calls.some((call) => call.method === 'host.tools.resolve'))
  assert.equal((await app.tabs.status()).approval, undefined)
  assert.equal((await app.tabs.status()).message, '浏览器调度已停止。')
})

test('sanitizes host exceptions and refuses to act when a stale approval is present', async () => {
  const sensitive = 'token=secret-private-value'
  let throwPending = true
  let executes = 0
  const hostCall = async (method, params) => {
    if (method === 'host.tools.pending' && throwPending) {
      throwPending = false
      throw new Error(sensitive)
    }
    if (method === 'host.tools.pending') return { approval: { id: 'stale', toolName: 'browser', sessionId, argsPreview: '{}' } }
    if (method === 'host.tools.execute') {
      executes += 1
      return success(params.arguments, { detail: { tabs: [], activeTabId: null } })
    }
    throw new Error(sensitive)
  }
  const app = createBrowserTabs({ hostCall, origin, issueLink: () => `${origin}/pages/studio.html#pair=token`, connected: () => true })
  app.open()
  await until(async () => !(await app.status()).opening)
  assert.equal(JSON.stringify(await app.status()).includes(sensitive), false)
  assert.equal(executes, 0)
  assert.match((await app.status()).message, /无法读取浏览器授权状态/u)
  app.open()
  await until(async () => !(await app.status()).opening)
  assert.match((await app.status()).message, /未处理授权/u)
  app.dispose()
})

test('rejects invalid pairing links before sending any browser action', async () => {
  const base = `${origin}/pages/studio.html`
  for (const link of [
    `${base}#pair=`, `${base}#pair=pin&next=other`, `${base}?pair=pin`, `${base}?panel=test#pair=pin`,
    `${origin}/pages/other.html#pair=pin`, 'http://127.0.0.1:43128/pages/studio.html#pair=pin',
    'https://example.test/pages/studio.html#pair=pin', null
  ]) {
    const host = makeHost()
    const app = createBrowserTabs({ hostCall: host.hostCall, origin, issueLink: () => link, connected: () => true })
    app.open()
    await until(async () => !(await app.status()).opening)
    assert.match((await app.status()).message, /无法签发/u)
    assert.doesNotMatch(JSON.stringify(await app.status()), /pin|127\.0\.0\.1|http/u)
    assert.equal(host.calls.some(({ method }) => method === 'host.tools.execute'), false)
    app.dispose()
  }
})

test('does not overwrite a departed tab even when disconnected or switch to another matching tab', async () => {
  const tabs = []
  const host = makeHost({ tabs })
  const app = create(host, { connected: false })
  app.tabs.open()
  await until(async () => !(await app.tabs.status()).opening)
  tabs.push({ ...tabs[0], id: 'unrelated' })
  tabs[0].url = 'https://example.test/'
  host.calls.length = 0
  app.tabs.open()
  await until(async () => !(await app.tabs.status()).opening)
  assert.deepEqual(await app.tabs.status(), { opening: false })
  assert.deepEqual(host.calls.flatMap(({ params }) => params.arguments?.action ?? []), ['listTabs', 'newTab', 'listTabs'])
  assert.equal(tabs[0].url, 'https://example.test/')
  assert.equal(tabs[1].url, `${origin}/pages/studio.html#pair=paired-1`)
  assert.equal(tabs[2].url, `${origin}/pages/studio.html#pair=paired-2`)
  app.tabs.dispose()
})

test('rejects partial, malformed, conflicting, and truncated browser responses without exposing raw errors', async () => {
  const secret = 'private-address'
  for (const bad of [
    { status: 'partial' }, { status: 'error' }, { status: 'success', dataTruncated: true }, { data: null },
    { data: { action: 'newTab', ok: true } }, { data: { action: 'listTabs', ok: true, tabId: 'tab-new' } },
    { data: { action: 'newTab', ok: false, tabId: 'tab-new' } }, Object.assign(new Error(secret), { name: 'BrowserTabsError' })
  ]) {
    const host = makeHost({ onExecute: {
      execute(params) {
        if (bad instanceof Error) throw bad
        return { ...success(params.arguments, { tabId: 'tab-new' }), ...bad, message: secret }
      }
    } })
    const app = create(host)
    app.tabs.open()
    await until(async () => !(await app.tabs.status()).opening)
    const state = await app.tabs.status()
    assert.ok(state.message)
    assert.equal(state.message.includes(secret), false)
    assert.equal(host.calls.filter(({ method }) => method === 'host.tools.execute').length, 1)
    await assert.rejects(app.tabs.capture(), /尚无/u)
    app.tabs.dispose()
  }
})

test('screenshots target the verified ID and return only an intact PNG, JPEG or WebP payload', async () => {
  const tabs = []
  const image = { mimeType: 'image/png', base64: 'aGVsbG8=' }
  let response
  const host = makeHost({ tabs, onExecute: {
    execute(params) {
      const args = params.arguments
      if (args.action !== 'screenshot') return executeDefault(params, tabs)
      assert.deepEqual(args, { action: 'screenshot', tabId: 'tab-new' })
      return { ...success(args, { url: tabs[0].url, tabId: 'tab-new' }, [image]), ...response }
    }
  } })
  const app = create(host)
  await assert.rejects(app.tabs.capture(), /尚无/u)
  app.tabs.open()
  await assert.rejects(app.tabs.capture(), /等待/u)
  await until(async () => !(await app.tabs.status()).opening)
  tabs[0].url = `${origin}/pages/studio.html`
  for (const mimeType of ['image/png', 'image/jpeg', 'image/webp']) {
    response = { images: [{ ...image, mimeType, path: '/private/file' }] }
    assert.deepEqual(await app.tabs.capture(), { ...image, mimeType })
  }
  for (response of [
    { images: [] }, { images: undefined }, { imagesTruncated: true }, { images: [image, image] },
    { images: [{ ...image, mimeType: 'text/html' }] }, { images: [{ ...image, base64: '(@)!' }] },
    { images: [{ ...image, base64: 'x'.repeat(2 * 1024 * 1024 + 4) }] },
    { data: { action: 'screenshot', ok: true, url: tabs[0].url, tabId: 'unrelated' } },
    { data: { action: 'screenshot', ok: true, url: 'https://example.test/', tabId: 'tab-new' } }
  ]) await assert.rejects(app.tabs.capture(), /截图/u)
  app.tabs.dispose()
  await assert.rejects(app.tabs.capture(), /已停止/u)
})

test('discards an image when the target URL changed while screenshot was in flight', async () => {
  const tabs = []
  const waiting = deferred()
  const host = makeHost({ tabs, onExecute: {
    execute(params) {
      if (params.arguments.action === 'screenshot') return waiting.promise
      return executeDefault(params, tabs)
    }
  } })
  const app = create(host)
  app.tabs.open()
  await until(async () => !(await app.tabs.status()).opening)
  const first = app.tabs.capture()
  await until(() => host.calls.some(({ params }) => params.arguments?.action === 'screenshot'))
  await assert.rejects(app.tabs.capture(), /截图操作正在进行/u)
  assert.equal(app.tabs.open(), undefined)
  assert.equal(app.tabs.open(() => assert.fail('截图期间不得受理打开请求')), false)
  tabs[0].url = 'https://example.test/'
  waiting.resolve(success({ action: 'screenshot' }, {}, [{ mimeType: 'image/png', base64: 'aGVsbG8=' }]))
  await assert.rejects(first, /丢弃截图/u)
  assert.equal(host.calls.filter(({ params }) => params.arguments?.action === 'screenshot').length, 1)
  assert.equal(app.linkNumber, 1)
  app.tabs.dispose()
})
