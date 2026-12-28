import assert from 'node:assert/strict'
import test from 'node:test'

import { createDesignStore } from './design-store.mjs'
import { createElementEditPanelLoader } from './element-edit-panel-loader.mjs'

const selection = {
  element: {
    tag: 'button',
    selector: '#save',
    text: '保存',
    role: 'button',
    ariaLabel: '保存表单',
    id: 'save',
    classes: ['primary-button'],
  },
  rect: { x: 12, y: 18, width: 88, height: 36 },
}

function message(payload = selection, requestId = 'request-1') {
  return { channel: 'aicode-design-studio', version: 1, type: 'element:select', requestId, payload }
}

async function loadWithFeature(featureMount, context = {}) {
  let receivedContext
  const loader = await createElementEditPanelLoader({
    loadModule: async () => ({ mount(root, nextContext) {
      receivedContext = nextContext
      return featureMount(root, nextContext)
    } }),
  })()
  const instance = loader.mount({}, context)
  return { receivedContext, instance }
}

function storeWithSelection(value = null) {
  const actions = []
  return {
    actions,
    store: {
      getState() { return { selection: value } },
      dispatch(action) { actions.push(action) },
    },
  }
}

test('default loader points at the element-edit feature module', () => {
  assert.match(createElementEditPanelLoader.toString(), /import\('\.\.\/features\/element-edit\/index\.mjs'\)/)
})

test('without a validator the loader exposes a rejecting verifier and does not trust store selection', async () => {
  const { store, actions } = storeWithSelection(selection)
  let forwarded
  let messageAttempt
  const { receivedContext } = await loadWithFeature((_root, context) => {
    context.subscribePreviewMessages((value) => { forwarded = value })
    return { handleMessage(value) { messageAttempt = value } }
  }, { designStore: store, subscribePreviewMessages() {} })

  assert.equal(receivedContext.verifyElementSelectPayload(selection), false)
  assert.equal(receivedContext.isTrustedPreviewMessage, undefined)
  assert.equal(receivedContext.initialSelectionPayload, undefined)
  assert.equal(messageAttempt, undefined)
  assert.equal(forwarded, undefined)
  assert.deepEqual(actions, [])
})

test('trusted preview messages are forwarded unchanged and update the design store', async () => {
  let sourceListener
  const calls = []
  const { store, actions } = storeWithSelection()
  const raw = message()
  const { receivedContext } = await loadWithFeature((_root, context) => {
    context.subscribePreviewMessages((value) => calls.push(value))
    return () => {}
  }, {
    designStore: store,
    isTrustedPreviewMessage(value) {
      return value === raw
    },
    subscribePreviewMessages(listener) {
      sourceListener = listener
      return () => {}
    },
  })

  assert.equal(receivedContext.isTrustedPreviewMessage(raw), true)
  assert.equal(receivedContext.isTrustedPreviewMessage(message()), false)
  sourceListener(raw)

  assert.equal(calls.length, 1)
  assert.equal(calls[0], raw)
  assert.equal(actions.length, 1)
  assert.equal(actions[0].type, 'element.select')
  assert.deepEqual(actions[0].selection, raw)
})

test('subscription cleanup is idempotent and stops forwarding and store updates', async () => {
  let sourceListener
  let unsubscribeCount = 0
  let forwardedCount = 0
  const { store, actions } = storeWithSelection()
  const { instance } = await loadWithFeature((_root, context) => {
    context.subscribePreviewMessages(() => { forwardedCount += 1 })
    return { dispose() {} }
  }, {
    designStore: store,
    validateElementSelectMessage() { return true },
    subscribePreviewMessages(listener) {
      sourceListener = listener
      return () => { unsubscribeCount += 1 }
    },
  })

  const raw = message()
  sourceListener(raw)
  assert.equal(forwardedCount, 1)
  assert.equal(actions.length, 1)

  instance()
  instance()
  sourceListener(raw)
  assert.equal(unsubscribeCount, 1)
  assert.equal(forwardedCount, 1)
  assert.equal(actions.length, 1)
})

test('store snapshot clone restores a page-authenticated selection after switching panels', async () => {
  const store = createDesignStore({ workspace: '/workspace/project', contextKey: 'context-1' })
  const trustedMessage = message()
  const pageValidator = (value) => value?.requestId === trustedMessage.requestId
    && JSON.stringify(value.payload) === JSON.stringify(trustedMessage.payload)
  const first = await loadWithFeature((_root, context) => {
    context.subscribePreviewMessages(() => {})
    return () => {}
  }, {
    designStore: store,
    previewRequestId: trustedMessage.requestId,
    isTrustedPreviewMessage: pageValidator,
    subscribePreviewMessages(listener) { listener(trustedMessage); return () => {} },
  })
  assert.notEqual(store.getState().selection, trustedMessage)
  assert.notEqual(store.getState().selection.payload, trustedMessage.payload)
  first.instance()

  let restored
  await loadWithFeature((_root, context) => {
    restored = context.initialSelectionPayload
    return () => {}
  }, {
    designStore: store,
    previewRequestId: trustedMessage.requestId,
    isTrustedPreviewMessage: pageValidator,
    subscribePreviewMessages() { return () => {} },
  })
  assert.deepEqual(restored, trustedMessage)
})

test('initial store selection is injected only when the page validator trusts that object', async () => {
  const initial = message()
  const trusted = storeWithSelection(initial)
  let trustedContext
  await loadWithFeature((_root, context) => {
    trustedContext = context
    return () => {}
  }, {
    designStore: trusted.store,
    previewRequestId: initial.requestId,
    isTrustedPreviewMessage(value) {
      return value?.requestId === initial.requestId && JSON.stringify(value.payload) === JSON.stringify(initial.payload)
    },
    subscribePreviewMessages() {},
  })
  assert.equal(trustedContext.initialSelectionPayload, initial)
  assert.equal(trustedContext.verifyElementSelectPayload(initial.payload), true)

  const untrusted = storeWithSelection(initial)
  let untrustedContext
  await loadWithFeature((_root, context) => {
    untrustedContext = context
    return () => {}
  }, {
    designStore: untrusted.store,
    isTrustedPreviewMessage() { return false },
    subscribePreviewMessages() {},
  })
  assert.equal(untrustedContext.initialSelectionPayload, undefined)
})

test('joins the selected element draft to the trusted current session without claiming workspace save', async () => {
  let receivedContext
  let currentPreviewSource = { kind: 'file', url: '/workspace/initial.html' }
  const calls = []
  const raw = message()
  await loadWithFeature((_root, context) => {
    receivedContext = context
    return () => {}
  }, {
    sessionId: 'element-session-1',
    getCurrentPreviewSource() { return currentPreviewSource },
    aicode: {
      chat: {
        async sendMessage(sessionId, text) {
          calls.push({ sessionId, text })
          return { accepted: true }
        },
      },
    },
    isTrustedPreviewMessage(value) { return value === raw || value?.requestId === raw.requestId },
    subscribePreviewMessages(listener) { listener(raw); return () => {} },
  })

  assert.equal(typeof receivedContext.onAddToConversation, 'function')
  currentPreviewSource = { kind: 'file', url: '/workspace/index.html' }
  const draft = {
    selection: raw.payload,
    element: raw.payload.element,
    styleChanges: { color: '#334455' },
    attributes: { title: '保存' },
    text: '提交',
    expectedRevision: 4,
  }
  const result = await receivedContext.onAddToConversation(draft)
  assert.deepEqual(result, { status: 'queued', service: 'ai-session', accepted: true })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].sessionId, 'element-session-1')
  assert.ok(calls[0].text.includes('当前预览文件："/workspace/index.html"'))
  assert.ok(calls[0].text.includes(JSON.stringify(draft)))
  assert.match(calls[0].text, /安全元素修改草稿/)
  assert.match(calls[0].text, /"selector":"#save"/)
  assert.match(calls[0].text, /正常工具权限与审批/)
  assert.match(calls[0].text, /不表示项目文件已更改/)
  assert.equal(receivedContext.onSave, undefined)
  assert.equal(receivedContext.callbacks, undefined)
})

test('rejects an element draft when the current session declines it', async () => {
  const { receivedContext } = await loadWithFeature((_root, context) => context, {
    sessionId: 'element-session-declined',
    aicode: { chat: { async sendMessage() { return { accepted: false } } } },
  })

  await assert.rejects(
    receivedContext.onAddToConversation({ element: selection.element, text: '提交' }),
    /当前会话未接受元素修改草稿/,
  )
})

test('rejects element drafts acknowledged with a different or empty explicit session id', async () => {
  for (const response of [
    { accepted: true, sessionId: 'element-session-other' },
    { accepted: true, sessionId: '' },
  ]) {
    const { receivedContext } = await loadWithFeature((_root, context) => context, {
      sessionId: 'element-session-current',
      aicode: { chat: { async sendMessage() { return response } } },
    })

    await assert.rejects(
      receivedContext.onAddToConversation({ element: selection.element, text: '提交' }),
      /当前会话未接受元素修改草稿/,
    )
  }
})

test('rechecks workspace, context key, and session before submitting a draft', async () => {
  const mountedScope = {
    workspace: '/workspace/current',
    contextKey: 'context-current',
    sessionId: 'element-session-current',
  }
  for (const changedKey of ['workspace', 'contextKey', 'sessionId']) {
    let currentScope = { ...mountedScope }
    let sendCount = 0
    const { receivedContext } = await loadWithFeature((_root, context) => context, {
      ...mountedScope,
      aicode: {
        async context() { return currentScope },
        chat: { async sendMessage() { sendCount += 1; return { accepted: true } } },
      },
    })

    currentScope = { ...currentScope, [changedKey]: `${currentScope[changedKey]}-other` }
    await assert.rejects(
      receivedContext.onAddToConversation({ element: selection.element, text: '提交' }),
      /workspace 上下文已变化/,
    )
    assert.equal(sendCount, 0)
  }
})

test('does not expose an AI draft callback when a production context provider has no complete mount scope', async () => {
  let sendCount = 0
  const { receivedContext } = await loadWithFeature((_root, context) => context, {
    sessionId: 'element-session-current',
    aicode: {
      async context() { return { sessionId: 'element-session-current' } },
      chat: { async sendMessage() { sendCount += 1; return { accepted: true } } },
    },
  })

  assert.equal(receivedContext.onAddToConversation, undefined)
  assert.equal(sendCount, 0)
})

test('rejects a draft when the panel is disposed while context verification is pending', async () => {
  let resolveContext
  let sendCount = 0
  const pendingContext = new Promise((resolve) => { resolveContext = resolve })
  const scope = {
    workspace: '/workspace/current',
    contextKey: 'context-current',
    sessionId: 'element-session-current',
  }
  const { receivedContext, instance } = await loadWithFeature((_root, context) => context, {
    ...scope,
    aicode: {
      context() { return pendingContext },
      chat: { async sendMessage() { sendCount += 1; return { accepted: true } } },
    },
  })

  const submission = receivedContext.onAddToConversation({ element: selection.element, text: '提交' })
  instance()
  resolveContext(scope)
  await assert.rejects(submission, /面板已卸载/)
  assert.equal(sendCount, 0)
})

test('rejects callbacks invoked after the panel is disposed', async () => {
  let sendCount = 0
  const { receivedContext, instance } = await loadWithFeature((_root, context) => context, {
    sessionId: 'element-session-current',
    aicode: {
      chat: { async sendMessage() { sendCount += 1; return { accepted: true } } },
    },
  })

  instance()
  await assert.rejects(
    receivedContext.onAddToConversation({ element: selection.element, text: '提交' }),
    /面板已卸载/,
  )
  assert.equal(sendCount, 0)
})

test('user-provided onAddToConversation callbacks take priority over the chat bridge', async () => {
  const explicit = async () => ({ status: 'handled-by-user' })
  for (const supplied of [
    { onAddToConversation: explicit },
    { callbacks: { onAddToConversation: explicit } },
  ]) {
    const calls = []
    const { receivedContext } = await loadWithFeature((_root, context) => context, {
      ...supplied,
      sessionId: 'element-session-explicit',
      aicode: {
        chat: {
          async sendMessage(...args) {
            calls.push(args)
            return { accepted: true }
          },
        },
      },
    })

    const exposed = receivedContext.onAddToConversation || receivedContext.callbacks?.onAddToConversation
    assert.equal(exposed, explicit)
    assert.deepEqual(await exposed({ text: '用户处理' }), { status: 'handled-by-user' })
    assert.deepEqual(calls, [])
  }
})
