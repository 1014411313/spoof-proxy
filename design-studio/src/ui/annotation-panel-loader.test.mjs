import assert from 'node:assert/strict'
import test from 'node:test'
import { createAnnotationPanelLoader } from './annotation-panel-loader.mjs'

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const SCREENS = [
  { id: 'screen-1', title: '首页', width: 320, height: 640, html: '<main>不透传 HTML</main>' },
  { id: 'screen-2', title: '设置', width: 400, height: 800, html: '<main>不透传 HTML</main>' },
]

function fixture(options = {}) {
  const initial = { workspace: '/work/design', contextKey: 'workspace-1', sessionId: 'chat-1', visible: true }
  const state = {
    current: { ...initial },
    screens: options.screens || SCREENS,
    calls: [],
    captured: null,
    status: [],
    previews: [],
    disposals: 0,
  }
  const bridge = {
    async context() {
      state.calls.push(['context'])
      await options.beforeContext?.(state)
      return { ...state.current }
    },
    chat: {
      async setDraft(text, request) {
        state.calls.push(['setDraft', text, request])
        await options.beforeDraft?.(state)
      },
      sendMessage() { throw new Error('标注只能修改草稿，不能发送消息') },
    },
  }
  const source = {
    ...initial,
    aicode: bridge,
    initialScreens: [{ id: 'screen-1', preview: { srcdoc: 'must stay inside the loader' } }],
    getCurrentPreviewHtml() { return '<main>must stay inside the loader</main>' },
    getExportScreens() {
      state.calls.push(['getExportScreens'])
      return state.screens
    },
    async renderPreviewPng(id, signal) {
      state.calls.push(['renderPreviewPng', id, signal])
      if (options.renderPreviewPng) return options.renderPreviewPng(id, signal, state)
      return PNG
    },
  }
  const loadModule = async () => ({
    mount(_root, context) {
      state.captured = context
      function dispose() { state.disposals++ }
      dispose.setScreens = (screens, id) => {
        state.calls.push(['setScreens', screens, id])
        return screens.some((screen) => screen.id === id) ? id : screens[0]?.id || ''
      }
      dispose.setScreenPreview = (id, image, viewport, title) => {
        state.previews.push({ id, image, viewport, title })
        return true
      }
      dispose.setScreenError = (id, message) => {
        state.calls.push(['setScreenError', id, message])
        return true
      }
      dispose.setStatus = (status, message) => {
        state.status.push({ status, message })
        return true
      }
      return dispose
    },
  })
  return { initial, state, source, loadModule }
}

async function waitFor(predicate) {
  for (let index = 0; index < 30; index++) {
    if (predicate()) return
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.fail('timed out waiting for the panel loader')
}

async function open(options = {}) {
  const value = fixture(options)
  const panel = await createAnnotationPanelLoader({ loadModule: value.loadModule })()
  const dispose = panel.mount({}, value.source)
  await waitFor(() => value.state.previews.length || value.state.status.length)
  return { ...value, panel, dispose }
}

test('renders the current safe PNG on a screen-scaled canvas without passing safe HTML to the UI', async () => {
  const value = await open()
  assert.equal(value.state.previews.length, 1)
  assert.deepEqual(value.state.previews[0], { id: 'screen-1', image: PNG, viewport: { width: 320, height: 640 }, title: '首页' })
  assert.deepEqual(value.state.captured.screens, [])
  assert.equal(value.state.captured.initialScreens, undefined)
  assert.equal(value.state.captured.getCurrentPreviewHtml, undefined)
  assert.equal(value.state.captured.getExportScreens, undefined)
  assert.equal(value.state.captured.renderPreviewPng, undefined)
  assert.equal(value.state.captured.onAddToConversation instanceof Function, true)
  assert.equal(value.state.calls.some(([name]) => name === 'sendMessage'), false)
  value.dispose()
  assert.equal(value.state.disposals, 1)
})

test('validates the selected screen, renders its PNG, and appends structured text to the captured session draft only', async () => {
  const value = await open()
  await value.state.captured.onSelectScreen('screen-2')
  assert.equal(value.state.previews.length, 2)
  assert.deepEqual(value.state.previews[1], { id: 'screen-2', image: PNG, viewport: { width: 400, height: 800 }, title: '设置' })

  const document = {
    version: 1,
    coordinateSpace: 'iframe-viewport-css-pixels',
    viewport: { width: 400, height: 800 },
    annotations: [{ id: 'a1', type: 'rectangle', color: '#1769aa', width: 3, points: [{ x: 20, y: 30 }, { x: 100, y: 160 }] }],
  }
  const result = await value.state.captured.onAddToConversation(document)
  assert.equal(result.status, 'drafted')
  assert.match(result.message, /尚未发送/u)
  const [, text, request] = value.state.calls.find(([name]) => name === 'setDraft')
  assert.match(text, /〔界面标注草稿｜尚未发送〕/u)
  assert.match(text, /screen-2/u)
  assert.match(text, /"coordinateSpace":"iframe-viewport-css-pixels"/u)
  assert.doesNotMatch(text, /data:image|base64|attachment/u)
  assert.deepEqual(request, { sessionId: 'chat-1', append: true })
  assert.equal(value.state.calls.some(([name]) => name === 'sendMessage'), false)
  value.dispose()
})

test('rejects changed workspace or session before updating the current draft', async () => {
  const value = await open()
  value.state.current.sessionId = 'chat-2'
  await assert.rejects(value.state.captured.onAddToConversation({
    viewport: { width: 320, height: 640 },
    annotations: [{ id: 'a1', type: 'pen', color: '#1769aa', width: 3, points: [{ x: 1, y: 1 }] }],
  }), /工作区或会话已变化/u)
  assert.equal(value.state.calls.some(([name]) => name === 'setDraft'), false)
  value.dispose()
})

test('shows a clear empty state when no secure screens are available', async () => {
  const value = await open({ screens: [] })
  assert.equal(value.state.previews.length, 0)
  assert.deepEqual(value.state.calls.find(([name]) => name === 'setScreens').slice(1), [[], ''])
  assert.ok(value.state.status.some(({ status, message }) => status === 'error' && /没有可标注的安全预览画面/u.test(message)))
  value.dispose()
})

test('keeps annotation available but disables draft insertion when host chat.setDraft is absent', async () => {
  const value = fixture()
  value.source.aicode.chat.setDraft = undefined
  const panel = await createAnnotationPanelLoader({ loadModule: value.loadModule })()
  const dispose = panel.mount({}, value.source)
  await waitFor(() => value.state.previews.length === 1)
  assert.equal(value.state.captured.onAddToConversation, undefined)
  assert.match(value.state.captured.draftUnavailableReason, /不支持 setDraft/u)
  dispose()
})

test('rejects an untrusted screen ID before asking the host to render it', async () => {
  const invalid = fixture({
    screens: [{ id: '../outside', title: '外部', width: 320, height: 640 }],
    renderPreviewPng: async () => 'data:image/svg+xml,<svg/>',
  })
  const panel = await createAnnotationPanelLoader({ loadModule: invalid.loadModule })()
  const dispose = panel.mount({}, invalid.source)
  await waitFor(() => invalid.state.status.length)
  assert.equal(invalid.state.previews.length, 0)
  assert.equal(invalid.state.calls.some(([name]) => name === 'renderPreviewPng'), false)
  dispose()

  const badPng = fixture({ renderPreviewPng: async () => 'data:image/svg+xml,<svg/>' })
  const badPngPanel = await createAnnotationPanelLoader({ loadModule: badPng.loadModule })()
  const disposeBadPng = badPngPanel.mount({}, badPng.source)
  await waitFor(() => badPng.state.status.length)
  assert.equal(badPng.state.calls.some(([name]) => name === 'renderPreviewPng'), true)
  assert.equal(badPng.state.previews.length, 0)
  assert.match(badPng.state.status.at(-1).message, /真实 PNG/u)
  disposeBadPng()
})

test('drops a pending PNG result when the session changes while rendering', async () => {
  let resolveImage
  const value = fixture({
    renderPreviewPng: () => new Promise((resolve) => { resolveImage = resolve }),
  })
  const panel = await createAnnotationPanelLoader({ loadModule: value.loadModule })()
  const dispose = panel.mount({}, value.source)
  await waitFor(() => typeof resolveImage === 'function')
  value.state.current.sessionId = 'chat-2'
  resolveImage(PNG)
  await waitFor(() => value.state.status.length)
  assert.equal(value.state.previews.length, 0)
  assert.match(value.state.status.at(-1).message, /会话已变化/u)
  dispose()
})

test('rejects a PNG result when its screen ID disappears during rendering', async () => {
  let resolveImage
  const value = fixture({
    renderPreviewPng: () => new Promise((resolve) => { resolveImage = resolve }),
  })
  const panel = await createAnnotationPanelLoader({ loadModule: value.loadModule })()
  const dispose = panel.mount({}, value.source)
  await waitFor(() => typeof resolveImage === 'function')
  value.state.screens = [SCREENS[1]]
  resolveImage(PNG)
  await waitFor(() => value.state.status.length)
  assert.equal(value.state.previews.length, 0)
  assert.match(value.state.status.at(-1).message, /所选安全画面已变化/u)
  dispose()
})

test('aborts and ignores render results after unmount', async () => {
  let resolveImage
  let renderSignal
  const value = fixture({
    renderPreviewPng(_id, signal) {
      renderSignal = signal
      return new Promise((resolve) => { resolveImage = resolve })
    },
  })
  const panel = await createAnnotationPanelLoader({ loadModule: value.loadModule })()
  const dispose = panel.mount({}, value.source)
  await waitFor(() => typeof resolveImage === 'function')
  dispose()
  assert.equal(renderSignal.aborted, true)
  resolveImage(PNG)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(value.state.previews.length, 0)
  assert.equal(value.state.disposals, 1)
})
