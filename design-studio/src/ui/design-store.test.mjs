import assert from 'node:assert/strict'
import test from 'node:test'
import { createDesignStore } from './design-store.mjs'

const createScreen = (id = 'home', overrides = {}) => ({
  id,
  title: id,
  width: 390,
  height: 844,
  ...overrides,
})

const createStore = (overrides = {}) => createDesignStore({ workspace: '/workspace/project', contextKey: 'studio', ...overrides })

test('keeps each store isolated and exposes snapshots compatible with CanvasContext fields', () => {
  const first = createStore()
  const second = createStore({ contextKey: 'other' })
  const screens = [createScreen('home')]

  first.dispatch({ type: 'screens.replace', screens })
  first.dispatch({ type: 'screen.select', screenId: 'home' })
  first.dispatch({ type: 'canvas.view', zoom: 1.4, pan: { x: 12, y: -8 }, view: 'focus' })

  const state = first.getState()
  assert.equal(state.workspace, '/workspace/project')
  assert.equal(state.contextKey, 'studio')
  assert.equal(state.revision, 3)
  assert.deepEqual(state.screens, screens)
  assert.equal(state.selectedScreenId, 'home')
  assert.equal(state.focusedId, 'home')
  assert.equal(state.pageSettings, null)
  assert.equal(state.zoom, 1.4)
  assert.deepEqual(state.canvasView, { zoom: 1.4, pan: { x: 12, y: -8 }, view: 'focus' })
  assert.deepEqual(second.getState().screens, [])
  assert.equal(second.getState().revision, 0)
})

test('creates a frozen deep snapshot and does not retain caller-owned data', () => {
  const store = createStore()
  const screen = createScreen('home')
  const selection = { screenId: 'home', element: { selector: '#save' } }

  store.dispatch({ type: 'screens.replace', screens: [screen] })
  store.dispatch({ type: 'element.select', selection })
  screen.title = 'mutated outside'
  selection.element.selector = '#changed'

  const state = store.getState()
  assert.equal(state.screens[0].title, 'home')
  assert.equal(state.selection.element.selector, '#save')
  assert.equal(Object.isFrozen(state), true)
  assert.equal(Object.isFrozen(state.screens), true)
  assert.equal(Object.isFrozen(state.screens[0]), true)
  assert.equal(Object.isFrozen(state.selection), true)
  assert.equal(Object.isFrozen(state.selection.element), true)
  assert.equal(Object.isFrozen(state.canvasView.pan), true)
  assert.throws(() => { state.screens[0].title = 'changed' }, TypeError)
})

test('notifies immediately, broadcasts new snapshots and removes unsubscribed listeners', () => {
  const store = createStore()
  const received = []
  const unsubscribe = store.subscribe((state) => received.push(state))

  assert.equal(received.length, 1)
  assert.equal(received[0], store.getState())
  store.dispatch({ type: 'screens.replace', screens: [createScreen()] })
  unsubscribe()
  store.dispatch({ type: 'screen.select', screenId: 'home' })

  assert.equal(received.length, 2)
  assert.equal(received[1].revision, 1)
})

test('increments revisions for successful actions and keeps state unchanged after invalid actions', () => {
  const store = createStore()
  store.dispatch({ type: 'screens.replace', screens: [createScreen()] })
  store.dispatch({ type: 'screen.select', screenId: 'home' })
  store.dispatch({ type: 'element.select', selection: null })
  store.dispatch({ type: 'canvas.view', pan: { x: 3, y: 4 } })
  const beforeInvalid = store.getState()

  assert.equal(beforeInvalid.revision, 4)
  for (const action of [
    null,
    [],
    { type: 'unknown.action' },
    { type: 'screens.replace', screens: [{ id: 'home', title: 'home', width: 390 }] },
    { type: 'screens.replace', screens: [createScreen(), createScreen()] },
    { type: 'screen.select', screenId: 'missing' },
    { type: 'element.select' },
    { type: 'canvas.view', zoom: 3 },
    { type: 'canvas.view', pan: { x: 0, y: Number.POSITIVE_INFINITY } },
    { type: 'canvas.view', view: 'unsupported' },
    { type: 'screens.replace', screens: [new Date()] },
  ]) assert.throws(() => store.dispatch(action))

  assert.equal(store.getState(), beforeInvalid)
  assert.equal(store.getState().revision, 4)
})

test('rejects non-JSON values, cycles, sparse arrays, accessors and oversized values', () => {
  const store = createStore()
  const cyclic = {}
  cyclic.self = cyclic
  const accessor = {}
  Object.defineProperty(accessor, 'value', { enumerable: true, get: () => 'unsafe' })
  const sparse = Array(1)

  for (const selection of [
    undefined,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    1n,
    () => undefined,
    new Date(),
    cyclic,
    accessor,
    sparse,
    { value: 'x'.repeat(3 * 1024 * 1024 + 1) },
  ]) assert.throws(() => store.dispatch({ type: 'element.select', selection }))

  assert.equal(store.getState().revision, 0)
})

test('stores page settings as bounded frozen JSON data and clears them on scope reset', () => {
  const store = createStore()
  const settings = { width: 390, height: 844, theme: 'dark', safeArea: { enabled: true, top: 24, bottom: 12 } }
  store.dispatch({ type: 'page-settings.set', settings })
  settings.safeArea.top = 0

  assert.deepEqual(store.getState().pageSettings, { width: 390, height: 844, theme: 'dark', safeArea: { enabled: true, top: 24, bottom: 12 } })
  assert.equal(Object.isFrozen(store.getState().pageSettings), true)
  assert.equal(Object.isFrozen(store.getState().pageSettings.safeArea), true)
  assert.throws(() => store.dispatch({ type: 'page-settings.set', settings: [] }))
  assert.throws(() => store.dispatch({ type: 'page-settings.set' }))

  store.dispatch({ type: 'context.reset', workspace: '/workspace/other', contextKey: 'studio' })
  assert.equal(store.getState().pageSettings, null)
})

test('resets state only when the scope changes and clears scoped screen and selection data', () => {
  const store = createStore()
  store.dispatch({ type: 'screens.replace', screens: [createScreen()] })
  store.dispatch({ type: 'screen.select', screenId: 'home' })
  store.dispatch({ type: 'element.select', selection: { selector: '#save' } })
  store.dispatch({ type: 'canvas.view', zoom: 1.5, pan: { x: 10, y: 20 }, view: 'focus' })
  const beforeSameScopeReset = store.getState()

  assert.equal(store.dispatch({ type: 'context.reset', workspace: '/workspace/project', contextKey: 'studio' }), beforeSameScopeReset)
  assert.equal(store.getState().revision, 4)

  const resetState = store.dispatch({ type: 'context.reset', workspace: '/workspace/other', contextKey: 'studio' })
  assert.equal(resetState.revision, 5)
  assert.equal(resetState.workspace, '/workspace/other')
  assert.equal(resetState.contextKey, 'studio')
  assert.deepEqual(resetState.screens, [])
  assert.equal(resetState.selectedScreenId, null)
  assert.equal(resetState.selection, null)
  assert.deepEqual(resetState.canvasView, { zoom: 1, pan: { x: 0, y: 0 }, view: 'overview' })
})

test('isolates listener failures so every remaining subscriber receives each committed snapshot', () => {
  const store = createStore()
  const received = []
  store.subscribe(() => { throw new Error('listener failed') })
  store.subscribe((state) => received.push(state.revision))

  assert.doesNotThrow(() => store.dispatch({ type: 'screens.replace', screens: [createScreen()] }))
  assert.deepEqual(received, [0, 1])
})

test('validates required scope values and subscription listeners', () => {
  for (const value of ['', '  ', 1, null, undefined, 'x'.repeat(4097)]) {
    assert.throws(() => createStore({ workspace: value }))
    assert.throws(() => createStore({ contextKey: value }))
  }

  const store = createStore()
  assert.throws(() => store.subscribe(null))
})
