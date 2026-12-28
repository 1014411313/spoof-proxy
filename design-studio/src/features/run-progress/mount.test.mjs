import assert from 'node:assert/strict'
import test from 'node:test'

import { mount } from './index.mjs'

class TestElement {
  constructor(ownerDocument, tagName) {
    this.ownerDocument = ownerDocument
    this.tagName = tagName
    this.className = ''
    this.dataset = {}
    this.attributes = new Map()
    this.children = []
    this.listeners = new Map()
    this.parentNode = null
    this.hidden = false
    this.textContent = ''
  }

  get isConnected() {
    if (this === this.ownerDocument.root) return true
    return this.parentNode?.isConnected === true
  }

  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  removeAttribute(name) { this.attributes.delete(name) }
  addEventListener(name, callback) { this.listeners.set(name, callback) }
  removeEventListener(name) { this.listeners.delete(name) }
  append(...nodes) { for (const node of nodes) this.insert(node, this.children.length) }
  prepend(...nodes) { for (const node of [...nodes].reverse()) this.insert(node, 0) }
  insert(node, index) {
    if (node.parentNode) node.remove()
    this.children.splice(index, 0, node)
    node.parentNode = this
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null
    this.children = []
    this.append(...nodes)
  }
  remove() {
    if (!this.parentNode) return
    const siblings = this.parentNode.children
    const index = siblings.indexOf(this)
    if (index >= 0) siblings.splice(index, 1)
    this.parentNode = null
  }
  click() { this.listeners.get('click')?.() }
}

function findByClass(root, className) {
  if (root?.className === className) return root
  for (const child of root?.children || []) {
    const match = findByClass(child, className)
    if (match) return match
  }
  return null
}

async function settle() {
  for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setImmediate(resolve))
}

function createDocument() {
  let observerDisconnects = 0
  const windowListeners = new Map()
  const docListeners = new Map()
  class TestObserver {
    constructor(callback) { this.callback = callback }
    observe() {}
    disconnect() { observerDisconnects += 1 }
  }
  const doc = {
    visibilityState: 'visible',
    root: null,
    createElement(tagName) { return new TestElement(doc, tagName) },
    createTextNode(text) { return { textContent: text, parentNode: null, remove() {} } },
    addEventListener(name, callback) { docListeners.set(name, callback) },
    removeEventListener(name) { docListeners.delete(name) },
    docListeners,
    defaultView: {
      MutationObserver: TestObserver,
      Notification: { permission: 'default' },
      addEventListener(name, callback) { windowListeners.set(name, callback) },
      removeEventListener(name) { windowListeners.delete(name) },
    },
    windowListeners,
    get observerDisconnects() { return observerDisconnects },
  }
  doc.root = new TestElement(doc, 'main')
  return doc
}

test('组件卸载取消订阅并移除页面生命周期监听', () => {
  const doc = createDocument()
  const host = doc.root
  let listener
  let unsubscribeCount = 0
  const cleanup = mount(host, {
    subscribe(callback) {
      listener = callback
      return () => { unsubscribeCount += 1 }
    },
    now: () => 1000,
  })

  assert.equal(typeof listener, 'function')
  assert.equal(doc.docListeners.has('visibilitychange'), true)
  assert.equal(doc.windowListeners.has('pagehide'), true)
  listener({ type: 'run-start', runId: 'mobile-run', startedAt: 1000 })
  listener({ type: 'tool-start', name: 'write_page', toolCallId: 'tool-1' })
  assert.equal(cleanup.getState().phase, 'writing')

  cleanup()
  cleanup()
  listener({ type: 'run-error', message: 'late event' })
  assert.equal(unsubscribeCount, 1)
  assert.equal(doc.docListeners.size, 0)
  assert.equal(doc.windowListeners.size, 0)
  assert.equal(doc.observerDisconnects, 1)
  assert.equal(host.children.length, 0)
  assert.equal(cleanup.getState().phase, 'writing')
})

test('context state 与原生 Agent 事件共同更新进度', () => {
  const doc = createDocument()
  const host = doc.root
  const cleanup = mount(host, {
    state: { phase: 'writing', runId: 'snapshot-1', progressText: '正在建立首页结构', startedAt: 1000, activeScreen: { id: 'home', name: '首页' } },
    now: () => 2000,
  })
  assert.equal(cleanup.getState().phase, 'writing')
  assert.equal(cleanup.getState().activeScreen.name, '首页')
  cleanup.update({ type: 'approval-pending' })
  assert.equal(cleanup.getState().phase, 'waiting-user')
  cleanup()
})

test('直接 mount 使用当前会话宿主状态和运行事件，不订阅 designStore', async () => {
  const doc = createDocument()
  let handler
  let hostContextCalls = 0
  let storeSubscriptions = 0
  const designStore = { subscribe() { storeSubscriptions += 1; return () => {} } }
  const current = { workspace: '/workspace/current', contextKey: 'context-current', sessionId: 'session-current' }
  const context = {
    ...current,
    designStore,
    subscribe: designStore.subscribe,
    aicode: {
      async context() { hostContextCalls += 1; return { ...current, visible: true } },
      events: { on(listener) { handler = listener; return () => { handler = null } } },
      chat: { async getRunState(sessionId) {
        return { sessionId, run: { running: true, status: 'writing', runId: 'run-1', startedAt: 1000, progressText: '正在编辑页面' } }
      } },
    },
    now: () => 2000,
  }
  const cleanup = mount(doc.root, context)
  await settle()
  assert.equal(cleanup.getState().phase, 'writing')
  assert.equal(cleanup.getState().runId, 'run-1')
  assert.equal(storeSubscriptions, 0)
  assert.ok(hostContextCalls >= 2)

  handler({ name: 'chat.run.finished', payload: { sessionId: 'other-session', status: 'success' } })
  await settle()
  assert.equal(cleanup.getState().phase, 'writing')
  handler({ name: 'chat.run.finished', payload: { sessionId: 'session-current', status: 'success' } })
  await settle()
  assert.equal(cleanup.getState().phase, 'completed')
  cleanup()
})

test('getRunState 隔离错会话且排队不算完成', async () => {
  const doc = createDocument()
  let response = { sessionId: 'other-session', run: { running: false, status: 'success' } }
  const cleanup = mount(doc.root, {
    workspace: '/workspace/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      async context() { return { workspace: '/workspace/current', contextKey: 'context-current', sessionId: 'session-current' } },
      chat: { async getRunState() { return response } },
    },
  })
  await settle()
  assert.equal(cleanup.getState().phase, 'idle')
  assert.match(findByClass(doc.root, 'run-progress__notice').textContent, /不属于当前工作区或会话/)
  cleanup()

  response = { sessionId: 'session-current', run: { running: false, status: 'queued', runId: 'queued-1' } }
  const queuedCleanup = mount(doc.root, {
    workspace: '/workspace/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      async context() { return { workspace: '/workspace/current', contextKey: 'context-current', sessionId: 'session-current' } },
      chat: { async getRunState() { return response } },
    },
  })
  await settle()
  assert.equal(queuedCleanup.getState().phase, 'idle')
  assert.notEqual(queuedCleanup.getState().phase, 'completed')
  assert.match(findByClass(doc.root, 'run-progress__notice').textContent, /排队/)
  queuedCleanup()
})

test('会话切换后清除旧进度并忽略后续异步事件', async () => {
  const doc = createDocument()
  let handler
  const current = { workspace: '/workspace/current', contextKey: 'context-current', sessionId: 'session-current' }
  const cleanup = mount(doc.root, {
    ...current,
    aicode: {
      async context() { return { ...current } },
      events: { on(listener) { handler = listener; return () => {} } },
      chat: { async getRunState(sessionId) { return { sessionId, run: { running: true, status: 'writing', runId: 'run-1' } } } },
    },
  })
  await settle()
  assert.equal(cleanup.getState().phase, 'writing')
  current.sessionId = 'session-next'
  handler({ name: 'chat.run.finished', payload: { sessionId: 'session-current', status: 'success' } })
  await settle()
  assert.equal(cleanup.getState().phase, 'idle')
  assert.match(findByClass(doc.root, 'run-progress__notice').textContent, /已变化/)
  handler({ name: 'chat.run.started', payload: { sessionId: 'session-current' } })
  await settle()
  assert.equal(cleanup.getState().phase, 'idle')
  cleanup()
})

test('卸载后到达的状态与异步订阅清理不会更新或泄漏', async () => {
  const doc = createDocument()
  let resolveState
  let resolveSubscription
  let listener
  let unsubscriptions = 0
  const cleanup = mount(doc.root, {
    workspace: '/workspace/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      async context() { return { workspace: '/workspace/current', contextKey: 'context-current', sessionId: 'session-current' } },
      events: { on(callback) { listener = callback; return new Promise((resolve) => { resolveSubscription = resolve }) } },
      chat: { getRunState() { return new Promise((resolve) => { resolveState = resolve }) } },
    },
  })
  await settle()
  cleanup()
  resolveState({ sessionId: 'session-current', run: { running: true, status: 'writing', runId: 'late-run' } })
  resolveSubscription(() => { unsubscriptions += 1 })
  listener?.({ name: 'chat.run.started', payload: { sessionId: 'session-current' } })
  await settle()
  assert.equal(unsubscriptions, 1)
  assert.equal(doc.root.children.length, 0)
  assert.equal(cleanup.getState().phase, 'idle')
})

test('加载、错误、无任务与不支持状态均有中文反馈', async () => {
  const loadingDoc = createDocument()
  let resolveContext
  const loading = mount(loadingDoc.root, {
    workspace: '/workspace/current', contextKey: 'context-current', sessionId: 'session-current',
    aicode: {
      context() { return new Promise((resolve) => { resolveContext = resolve }) },
      chat: { async getRunState(sessionId) { return { sessionId, run: { running: false, status: 'idle' } } } },
    },
  })
  assert.match(findByClass(loadingDoc.root, 'run-progress__notice').textContent, /正在读取当前会话运行状态/)
  resolveContext({ workspace: '/workspace/current', contextKey: 'context-current', sessionId: 'session-current' })
  await settle()
  loading()

  const errorDoc = createDocument()
  const errored = mount(errorDoc.root, {
    workspace: '/workspace/current', contextKey: 'context-current', sessionId: 'session-current',
    aicode: {
      async context() { return { workspace: '/workspace/current', contextKey: 'context-current', sessionId: 'session-current' } },
      chat: { async getRunState() { throw new Error('宿主读取失败') } },
    },
  })
  await settle()
  assert.match(findByClass(errorDoc.root, 'run-progress__notice').textContent, /读取运行状态失败：宿主读取失败/)
  errored()

  const noTaskDoc = createDocument()
  const noTask = mount(noTaskDoc.root, {
    workspace: '/workspace/current', contextKey: 'context-current', sessionId: 'session-current',
    aicode: {
      async context() { return { workspace: '/workspace/current', contextKey: 'context-current', sessionId: 'session-current' } },
      chat: { async getRunState(sessionId) { return { sessionId, run: { running: false, status: 'idle' } } } },
    },
  })
  await settle()
  assert.match(findByClass(noTaskDoc.root, 'run-progress__notice').textContent, /暂无运行任务/)
  assert.equal(findByClass(noTaskDoc.root, 'run-progress__button').hidden, true)
  noTask()

  const unsupportedDoc = createDocument()
  const unsupported = mount(unsupportedDoc.root, {})
  assert.match(findByClass(unsupportedDoc.root, 'run-progress__notice').textContent, /没有可用的宿主会话运行状态或事件/)
  assert.equal(findByClass(unsupportedDoc.root, 'run-progress__button').hidden, true)
  unsupported()
})

test('显式取消回调仅在二次确认并复核会话运行后提交', async () => {
  const doc = createDocument()
  const calls = []
  const cleanup = mount(doc.root, {
    workspace: '/workspace/current', contextKey: 'context-current', sessionId: 'session-current',
    async confirmCancel(message) { calls.push(['confirm', message]); return true },
    onCancel(details) { calls.push(['cancel', details]) },
    aicode: {
      async context() { return { workspace: '/workspace/current', contextKey: 'context-current', sessionId: 'session-current' } },
      chat: { async getRunState(sessionId) { return { sessionId, run: { running: true, status: 'writing', runId: 'run-1' } } } },
    },
  })
  await settle()
  assert.equal(cleanup.getState().phase, 'writing')
  assert.equal(findByClass(doc.root, 'run-progress__button').hidden, false)
  await cleanup.cancel()
  assert.equal(calls.length, 2)
  assert.equal(calls[0][0], 'confirm')
  assert.deepEqual(calls[1], ['cancel', { runId: 'run-1', phase: 'writing' }])
  assert.equal(cleanup.getState().phase, 'writing')
  cleanup()
})

test('确认期间任务被替换或无法识别同一运行时，不发送取消请求', async () => {
  const current = { workspace: '/workspace/demo', contextKey: 'demo', sessionId: 's' }
  const doc = createDocument()
  let runId = 'original'
  let calls = 0
  const cleanup = mount(doc.root, {
    ...current,
    confirmCancel: () => { runId = 'other'; return true },
    onCancel() { calls += 1 },
    aicode: {
      context: async () => current,
      chat: { async getRunState(sessionId) { return { sessionId, run: { running: true, status: 'writing', runId } } } },
    },
  })
  try {
    await settle()
    await cleanup.cancel()
    assert.equal(calls, 0)
    assert.match(findByClass(doc.root, 'run-progress__notice').textContent, /任务已变化/)
  } finally { cleanup() }
})

test('进度入口跟随任务与能力切换，工作区变化后阻止旧任务跳转', async () => {
  const current = { workspace: '/workspace/demo', contextKey: 'demo', sessionId: 's' }
  const doc = createDocument()
  const routes = []
  let status = 'idle'
  let back
  const cleanup = mount(doc.root, {
    ...current,
    navigate: (id) => routes.push(id),
    registerSystemBackHandler: (fn) => { back = fn; return () => { back = null } },
    onOpenPath() {},
    aicode: {
      context: async () => ({ ...current }),
      chat: {
        sendMessage() {}, listMessages() {}, listApprovals() {},
        async getRunState(sessionId) { return { sessionId, run: { running: status === 'waiting-user', status } } },
      },
    },
  })
  try {
    await settle()
    const next = findByClass(doc.root, 'run-progress__button run-progress__button--next')
    const refresh = findByClass(doc.root, 'run-progress__button run-progress__button--refresh')
    const details = findByClass(doc.root, 'run-progress__more')
    details.open = true
    assert.equal(back(), true)
    assert.equal(details.open, false)
    assert.equal(back(), false)
    assert.equal(next.textContent, '新建设计')
    next.click()
    await settle()
    status = 'waiting-user'
    refresh.click()
    await settle()
    assert.equal(next.textContent, '查看待确认事项')
    next.click()
    await settle()
    status = 'completed'
    refresh.click()
    await settle()
    assert.equal(next.textContent, '打开项目')
    current.contextKey = 'other'
    next.click()
    await settle()
    assert.deepEqual(routes, ['new-design', 'agent'])
    assert.equal(next.hidden, true)
    assert.equal(refresh.hidden, true)
  } finally { cleanup() }
  assert.equal(back, null)
})
