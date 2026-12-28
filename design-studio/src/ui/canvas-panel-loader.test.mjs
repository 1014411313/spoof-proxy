import assert from 'node:assert/strict'
import test from 'node:test'

import { createDesignStore } from './design-store.mjs'
import { createCanvasPanelLoader } from './canvas-panel-loader.mjs'

const createScreen = (id, overrides = {}) => ({
  id,
  title: id,
  width: 390,
  height: 844,
  ...overrides,
})

const createStore = () => createDesignStore({ workspace: '/workspace/project', contextKey: 'studio' })

async function mountCanvas(designStore, context = {}) {
  let panelContext
  let cleanupCount = 0
  let unsubscribe = null
  const loader = await createCanvasPanelLoader({
    loadModule: async () => ({
      mount(_root, nextContext) {
        panelContext = nextContext
        if (typeof nextContext.callbacks?.subscribe === 'function') {
          unsubscribe = nextContext.callbacks.subscribe(() => {})
        }
        return () => {
          cleanupCount += 1
          unsubscribe?.()
        }
      },
    }),
  })()
  const cleanup = loader.mount({}, { ...context, designStore })
  return { panelContext, cleanup, get cleanupCount() { return cleanupCount } }
}

test('seeds an empty design store from initial canvas screens before mounting', async () => {
  const designStore = createStore()
  const screens = [createScreen('home')]
  const mounted = await mountCanvas(designStore, { initialScreens: screens })

  assert.deepEqual(designStore.getState().screens, screens)
  assert.deepEqual(mounted.panelContext.screens, screens)
  assert.equal(designStore.getState().revision, 1)
  mounted.cleanup()
})

test('initializes CanvasContext fields from the design store snapshot', async () => {
  const designStore = createStore()
  const screens = [createScreen('home'), createScreen('settings')]
  designStore.dispatch({ type: 'screens.replace', screens })
  designStore.dispatch({ type: 'screen.select', screenId: 'settings' })
  designStore.dispatch({ type: 'canvas.view', zoom: 1.4, pan: { x: 12, y: -8 }, view: 'focus' })

  const mounted = await mountCanvas(designStore)
  assert.deepEqual(mounted.panelContext.screens, screens)
  assert.equal(mounted.panelContext.focusedId, 'settings')
  assert.equal(mounted.panelContext.zoom, 1.4)
  mounted.cleanup()
})

test('writes only changed screens, focus, and canvas view back to the store', async () => {
  const designStore = createStore()
  const initialScreens = [createScreen('home'), createScreen('settings')]
  designStore.dispatch({ type: 'screens.replace', screens: initialScreens })
  designStore.dispatch({ type: 'screen.select', screenId: 'home' })
  const mounted = await mountCanvas(designStore)
  const change = {
    screens: [createScreen('home', { title: 'Home updated' }), createScreen('settings')],
    focusedId: 'settings',
    zoom: 1.5,
    pan: { x: 18, y: -6 },
    view: 'focus',
  }

  mounted.panelContext.callbacks.onChange(change)
  const state = designStore.getState()
  assert.deepEqual(state.screens, change.screens)
  assert.equal(state.focusedId, 'settings')
  assert.deepEqual(state.canvasView, { zoom: 1.5, pan: { x: 18, y: -6 }, view: 'focus' })
  assert.equal(state.revision, 5)

  mounted.panelContext.callbacks.onChange(change)
  assert.equal(designStore.getState().revision, 5)
  mounted.cleanup()
  mounted.cleanup()
  assert.equal(mounted.cleanupCount, 1)
})

test('store updates are delivered through the CanvasContext subscribe callback', async () => {
  const designStore = createStore()
  const received = []
  const loader = await createCanvasPanelLoader({
    loadModule: async () => ({
      mount(_root, context) {
        const unsubscribe = context.callbacks.subscribe((snapshot) => received.push(snapshot))
        return unsubscribe
      },
    }),
  })()
  const cleanup = loader.mount({}, { designStore })

  assert.deepEqual(received, [{ screens: [], focusedId: null }])
  designStore.dispatch({ type: 'screens.replace', screens: [createScreen('home')] })
  designStore.dispatch({ type: 'screen.select', screenId: 'home' })
  assert.deepEqual(received, [
    { screens: [], focusedId: null },
    { screens: [createScreen('home')], focusedId: null },
    { screens: [createScreen('home')], focusedId: 'home' },
  ])

  cleanup()
  designStore.dispatch({ type: 'screens.replace', screens: [] })
  assert.equal(received.length, 3)
})

test('preserves explicit callbacks and gives explicit onChange precedence over store syncing', async () => {
  const designStore = createStore()
  const screens = [createScreen('home')]
  designStore.dispatch({ type: 'screens.replace', screens })
  const calls = []
  const onChange = (change) => calls.push(['change', change])
  const onScreenSelect = (screen) => calls.push(['select', screen])
  const onRetry = () => calls.push(['retry'])
  const subscribe = () => () => {}
  const mounted = await mountCanvas(designStore, {
    callbacks: { onChange, onScreenSelect, onRetry, custom: 'retained', subscribe },
  })

  assert.equal(mounted.panelContext.callbacks.onChange, onChange)
  assert.equal(mounted.panelContext.callbacks.onScreenSelect, onScreenSelect)
  assert.equal(mounted.panelContext.callbacks.onRetry, onRetry)
  assert.equal(mounted.panelContext.callbacks.custom, 'retained')
  assert.equal(mounted.panelContext.callbacks.subscribe, subscribe)
  mounted.panelContext.callbacks.onChange({ screens: [], focusedId: null, zoom: 2, pan: { x: 0, y: 0 }, view: 'overview' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], 'change')
  assert.equal(designStore.getState().revision, 1)
  mounted.cleanup()
})

test('forwards canvas preview messages to the page validator callback', async () => {
  const calls = []
  const pageValidator = (message) => calls.push(message)
  const mounted = await mountCanvas(createStore(), { onCanvasPreviewMessage: pageValidator })
  const message = { type: 'element:select', screenId: 'active-preview:request-1', payload: { element: { selector: '#save' } } }

  mounted.panelContext.callbacks.onPreviewMessage(message)
  assert.deepEqual(calls, [message])
  mounted.cleanup()
})

test('passes the original context through when no design store is supplied', async () => {
  const suppliedContext = { screens: [createScreen('home')], callbacks: { custom: true } }
  const cleanup = () => {}
  let receivedContext
  const loader = await createCanvasPanelLoader({
    loadModule: async () => ({ mount(_root, context) { receivedContext = context; return cleanup } }),
  })()

  assert.equal(loader.mount({}, suppliedContext), cleanup)
  assert.equal(receivedContext, suppliedContext)
})
