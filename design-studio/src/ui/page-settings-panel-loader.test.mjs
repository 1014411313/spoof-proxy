import assert from 'node:assert/strict'
import test from 'node:test'

import { createPageSettingsPanelLoader } from './page-settings-panel-loader.mjs'

function createMockStore(initialSettings = { kind: 'app', width: 390, height: 844 }) {
  let state = { revision: 0, pageSettings: initialSettings }
  const listeners = new Set()
  const actions = []
  return {
    actions,
    get activeSubscriptions() { return listeners.size },
    getState() { return state },
    subscribe(listener) {
      listeners.add(listener)
      listener(state)
      return () => listeners.delete(listener)
    },
    dispatch(action) {
      actions.push(action)
      if (action.type === 'page-settings.set') {
        state = { ...state, revision: state.revision + 1, pageSettings: action.settings }
        for (const listener of [...listeners]) listener(state)
      }
      return state
    },
  }
}

async function loadPanel(mount, loadModule = async () => ({ mount })) {
  return createPageSettingsPanelLoader({ loadModule })()
}

test('passes the original context through unchanged when no design store is supplied', async () => {
  const suppliedContext = { settings: { kind: 'web' }, callbacks: { onSave() {} } }
  let receivedContext
  const cleanup = () => {}
  const loader = await loadPanel((_root, context) => {
    receivedContext = context
    return cleanup
  })

  assert.equal(loader.mount({}, suppliedContext), cleanup)
  assert.equal(receivedContext, suppliedContext)
})

test('initializes settings, pageSettings, and getState from the store snapshot without adding save callbacks', async () => {
  const initialSettings = { kind: 'tablet', width: 1024, height: 768 }
  const designStore = createMockStore(initialSettings)
  let receivedContext
  const loader = await loadPanel((_root, context) => {
    receivedContext = context
    return () => {}
  })
  loader.mount({}, { designStore })

  assert.equal(receivedContext.settings, initialSettings)
  assert.equal(receivedContext.pageSettings, initialSettings)
  assert.equal(receivedContext.getState().settings, initialSettings)
  assert.equal(receivedContext.getState().pageSettings, initialSettings)
  assert.equal(receivedContext.getState().revision, 0)
  assert.equal(receivedContext.onSave, undefined)
  assert.equal(receivedContext.save, undefined)
  assert.equal(receivedContext.callbacks.onSave, undefined)
  assert.equal(receivedContext.callbacks.save, undefined)
})

test('writes PageSettingsValue changes to the store using the page-settings.set action', async () => {
  const designStore = createMockStore()
  let receivedContext
  const loader = await loadPanel((_root, context) => {
    receivedContext = context
    return () => {}
  })
  loader.mount({}, { designStore })
  const settings = {
    kind: 'app',
    designType: 'app',
    width: 412,
    height: 915,
    size: '412x915',
    orientation: 'portrait',
    safeArea: { enabled: true, top: 48, bottom: 34, left: 0, right: 0 },
    safeAreaEnabled: true,
    safeAreaInsets: { top: 48, bottom: 34, left: 0, right: 0 },
    theme: 'dark',
    pageState: 'default',
    states: [{ id: 'default', label: '默认' }],
    devices: ['412x915'],
    selectedDeviceIds: ['phone-412x915'],
    selectedDevices: [],
    source: 'page-settings-ui',
  }
  const callbackContext = { dirty: true, source: 'page-settings-ui' }

  receivedContext.onChange(settings, callbackContext)

  assert.deepEqual(designStore.actions, [{ type: 'page-settings.set', settings }])
  assert.equal(designStore.getState().pageSettings, settings)
  assert.equal(receivedContext.getState().settings, settings)
})

test('forwards store snapshots through subscriptions and keeps cleanup scoped to each mount', async () => {
  const designStore = createMockStore()
  const mountedContexts = []
  const loader = await loadPanel((_root, context) => {
    mountedContexts.push(context)
    return () => {}
  })
  const firstCleanup = loader.mount({}, { designStore })
  const secondCleanup = loader.mount({}, { designStore })
  const firstSnapshots = []
  const secondSnapshots = []
  mountedContexts[0].subscribe((snapshot) => firstSnapshots.push(snapshot))
  mountedContexts[1].subscribe((snapshot) => secondSnapshots.push(snapshot))

  assert.equal(designStore.activeSubscriptions, 2)
  assert.equal(firstSnapshots.length, 1)
  assert.equal(secondSnapshots.length, 1)
  firstCleanup()
  assert.equal(designStore.activeSubscriptions, 1)

  const settings = { kind: 'web', width: 1440, height: 900 }
  designStore.dispatch({ type: 'page-settings.set', settings })
  assert.equal(firstSnapshots.length, 1)
  assert.equal(secondSnapshots.length, 2)
  assert.equal(secondSnapshots[1].settings, settings)
  assert.equal(secondSnapshots[1].pageSettings, settings)

  secondCleanup()
  assert.equal(designStore.activeSubscriptions, 0)
})

test('preserves explicit callbacks and the system back handler over store adapters', async () => {
  const designStore = createMockStore()
  const onChange = () => {}
  const onSave = () => {}
  const registerSystemBackHandler = () => () => {}
  let receivedContext
  const loader = await loadPanel((_root, context) => {
    receivedContext = context
    return () => {}
  })
  loader.mount({}, {
    designStore,
    onChange,
    registerSystemBackHandler,
    callbacks: { onSave, custom: true },
  })

  assert.equal(receivedContext.onChange, onChange)
  assert.equal(receivedContext.registerSystemBackHandler, registerSystemBackHandler)
  assert.equal(receivedContext.callbacks.onSave, onSave)
  assert.equal(receivedContext.callbacks.custom, true)
  assert.equal(receivedContext.onSave, undefined)
})

test('cleanup is idempotent, removes store subscriptions, and stops subsequent writes', async () => {
  const designStore = createMockStore()
  let receivedContext
  let featureCleanupCount = 0
  const loader = await loadPanel((_root, context) => {
    receivedContext = context
    context.subscribe(() => {})
    return () => { featureCleanupCount += 1 }
  })
  const cleanup = loader.mount({}, { designStore })
  const initialSubscriptionCount = designStore.activeSubscriptions
  assert.equal(initialSubscriptionCount, 1)

  cleanup()
  cleanup()
  receivedContext.onChange({ kind: 'app', width: 500, height: 900 })
  assert.equal(featureCleanupCount, 1)
  assert.equal(designStore.activeSubscriptions, 0)
  assert.equal(designStore.actions.length, 0)
})

test('saves page settings through the plugin-private data URI', async () => {
  const designStore = createMockStore()
  const workspace = '/ws'
  const contextKey = 'ctx-1'
  const settings = {
    kind: 'app',
    width: 412,
    height: 915,
    safeArea: { top: 48, bottom: 34 },
  }
  const contextCalls = []
  const mkdirCalls = []
  const writeCalls = []
  const files = new Map()
  const aicode = {
    async context() {
      contextCalls.push(true)
      return { workspace, contextKey }
    },
    fs: {
      async stat(path, options) { return { exists: files.has(path), ...(files.has(path) ? { size: files.get(path).length } : {}) } },
      async read(path, options) { return { content: files.get(path) } },
      async mkdir(...args) { mkdirCalls.push(args) },
      async write(...args) { writeCalls.push(args); files.set(args[0], args[1]) },
    },
  }
  let receivedContext
  const loader = await loadPanel((_root, context) => {
    receivedContext = context
    return () => {}
  })
  loader.mount({}, { designStore, workspace, contextKey, aicode })

  await receivedContext.onSave(settings)

  assert.ok(contextCalls.length >= 2)
  assert.equal(mkdirCalls.length, 1)
  assert.match(mkdirCalls[0][0], /^data:\/\/design-studio\/page-settings$/u)
  assert.deepEqual(mkdirCalls[0][1], { contextKey })
  assert.equal(writeCalls.length, 1)
  assert.match(writeCalls[0][0], /^data:\/\/design-studio\/page-settings\/[a-f0-9]{64}\.json$/u)
  assert.equal(writeCalls[0][0].startsWith(`${workspace}/`), false)
  assert.deepEqual(JSON.parse(writeCalls[0][1]).settings, settings)
  assert.deepEqual(writeCalls[0][2], { contextKey })
})

test('does not write page settings when the workspace context changes before saving', async () => {
  const designStore = createMockStore()
  const workspace = '/ws'
  const contextKey = 'ctx-1'
  const contextCalls = []
  const writeCalls = []
  const aicode = {
    async context() {
      contextCalls.push(true)
      return {
        workspace,
        contextKey: contextCalls.length === 1 ? contextKey : 'ctx-2',
      }
    },
    fs: {
      async stat() { return { exists: false } },
      async read() { return { content: '' } },
      async mkdir() {},
      async write(...args) { writeCalls.push(args) },
    },
  }
  let receivedContext
  const loader = await loadPanel((_root, context) => {
    receivedContext = context
    return () => {}
  })
  loader.mount({}, { designStore, workspace, contextKey, aicode })

  await assert.rejects(
    receivedContext.onSave({ kind: 'web', width: 1440, height: 900 }),
    /workspace 上下文已变化/,
  )

  assert.ok(contextCalls.length >= 2)
  assert.equal(writeCalls.length, 0)
})

test('does not expose onSave for invalid workspace scope control characters', async () => {
  const designStore = createMockStore()
  let receivedContext
  const loader = await loadPanel((_root, context) => {
    receivedContext = context
    return () => {}
  })
  loader.mount({}, { designStore, workspace: '/ws\\ninvalid', contextKey: 'ctx' })
  assert.equal(receivedContext.onSave, undefined)
})

test('does not expose onSave when the host has no filesystem bridge', async () => {
  const designStore = createMockStore()
  let receivedContext
  const loader = await loadPanel((_root, context) => {
    receivedContext = context
    return () => {}
  })

  loader.mount({}, {
    designStore,
    workspace: '/ws',
    contextKey: 'ctx-1',
    aicode: { async context() { return { workspace: '/ws', contextKey: 'ctx-1' } } },
  })

  assert.equal(receivedContext.onSave, undefined)
})
