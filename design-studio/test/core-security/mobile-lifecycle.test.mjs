import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const html = await readFile(new URL('../../src/pages/studio.html', import.meta.url), 'utf8')
const script = /<script>\s*([\s\S]*?void loadContext\(\)\.then[\s\S]*?)<\/script>/.exec(html)[1]
const flush = () => new Promise(resolve => setImmediate(resolve))

function setup(visible = true, browserWorkbench = null) {
  const elements = new Map()
  function element() {
    const handlers = new Map()
    return {
      dataset: {}, style: {}, value: '', hidden: true,
      addEventListener: (type, fn) => handlers.set(type, fn),
      emit: type => handlers.get(type)({ preventDefault() {} }),
      hasAttribute(name) { return Object.hasOwn(this, name) },
      querySelectorAll: () => [], querySelector: () => null,
      append() {}, replaceChildren() {}, setAttribute() {}, removeAttribute() {}, focus() { document.activeElement = this },
    }
  }
  const get = id => {
    if (!elements.has(id)) elements.set(id, element())
    return elements.get(id)
  }
  const document = { ...element(), hidden: false, getElementById: get, documentElement: element(), body: element(), createElement: element }
  const calls = []
  const host = { workspace: '/one', contextKey: 'one', visible, sessionId: 's1' }
  let lifecycle, back
  const window = {
    ...element(), location: {}, aicode: {
      context: async () => ({ ...host }),
      invoke: (name, args) => new Promise(resolve => calls.push({ name, args, resolve })),
      events: { on(fn) { lifecycle = fn; return () => { lifecycle = null } } },
      ui: { async onBack(fn) { back = fn; return () => { back = null } } },
    },
  }
  window.parent = window
  if (browserWorkbench) window.aicode.browser = { request() {} }
  const studio = {
    createBrowserWorkbench: () => browserWorkbench,
    mount(_, { context }) {
      studio.context = context
      return { dispose() {}, async update(next) { Object.assign(studio.context, next) }, updateDesignScreens() {}, ...studio.panel }
    },
  }
  const code = script
    .replace("import('../ui/browser-workbench.mjs')", 'studio')
    .replace("import('../ui/studio.mjs')", 'studio')
    .replace("import('../ui/index.mjs')", 'studio')
  runInNewContext(code, { window, document, studio, TextEncoder })
  return {
    get, host, calls, window, document, studio, subscriptions: () => [lifecycle, back],
    emit(reason, override = {}) { lifecycle({ name: 'ui.lifecycle', payload: { reason, visible: host.visible, contextKey: host.contextKey, ...override } }) },
    refresh() { get('workspace-form').emit('submit') },
  }
}

test('工作台隐藏时取消旧请求，恢复需先核对宿主可见状态，旧响应不能覆盖新项目', async () => {
  const page = setup()
  await flush()
  assert.equal(page.calls.length, 1)
  assert.equal(page.calls[0].name, 'ui.studio.preview')
  assert.equal(page.calls[0].args.path, '/one')
  page.host.visible = false
  page.emit('hidden')
  page.refresh()
  assert.equal(page.get('empty-title').textContent, '已暂停预览')
  Object.assign(page.host, { workspace: '/two', contextKey: 'two' })
  page.emit('contextChanged')
  page.emit('resumed')
  await flush()
  page.refresh()
  assert.equal(page.calls.length, 1)
  page.host.visible = true
  page.emit('resumed')
  await flush()
  assert.deepEqual(page.calls.map(c => c.args.path), ['/one', '/two'])
  assert.equal(page.studio.context.workspace, '/two')
  page.calls[0].resolve({ ok: false, error: { message: '旧项目' } })
  await flush()
  assert.equal(page.get('refresh-preview').disabled, true)
  assert.equal(page.get('source-url').textContent, '/two')
  page.calls[1].resolve({ ok: false, error: { message: '新项目' } })
  await flush()
  assert.equal(page.get('error-detail').textContent, '新项目')
  assert.equal(page.get('refresh-preview').disabled, false)
  page.window.emit('pagehide')
  assert.deepEqual(page.subscriptions(), [null, null])
})

test('首次不可见时等待 shown，恢复当前项目不重置已选文件，迟到的可见上下文不会解除暂停', async () => {
  const page = setup(false)
  await flush()
  assert.equal(page.calls.length, 0)
  page.host.visible = true
  page.emit('shown')
  await flush()
  assert.equal(page.calls.length, 1)
  assert.equal(page.get('workbench-view').dataset.ready, 'true')
  const pending = page.studio.context.onOpenPath({ path: '/one/detail.html' })
  page.emit('hidden')
  const context = page.window.aicode.context
  let resume
  page.window.aicode.context = () => new Promise(resolve => { resume = resolve })
  page.emit('resumed')
  page.emit('hidden')
  resume({ ...page.host })
  await flush()
  page.refresh()
  assert.equal(page.calls.length, 2)
  page.window.aicode.context = context
  page.emit('resumed')
  await flush()
  assert.equal(page.get('workspace-path').value, '/one/detail.html')
  page.refresh()
  assert.equal(page.calls[2].args.path, '/one/detail.html')
  page.calls[1].resolve({ ok: false })
  await assert.rejects(pending, /失效/)
  assert.equal(page.get('refresh-preview').disabled, true)
})

test('浏览器同范围重连不刷新面板；连续返回依次关闭试用、恢复原面板、回首页、交还浏览器', async () => {
  let live = false, panel = true
  const page = setup(true, {
    close() {
      if (!live) return false
      live = false
      return true
    },
  })
  const events = []
  const close = page.get('panel-close')
  page.host.theme = 'dark'
  page.studio.panel = {
    getCloseButton: () => close,
    handleBack() {
      if (!panel) return false
      panel = false
      events.push('home')
      return true
    },
    update: () => events.push('update'),
    dispose: () => events.push('dispose'),
  }
  await flush()
  const [, back] = page.subscriptions()
  const first = page.studio.context
  assert.ok(first)
  assert.equal(page.document.activeElement, close)
  page.get('draft').focus()
  page.emit('hidden')
  page.emit('resumed')
  await flush()
  assert.equal(page.document.activeElement, page.get('draft'))
  assert.deepEqual(events, [])
  page.get('workbench-close').emit('click')
  assert.equal(page.document.activeElement, page.get('workbench-open'))
  live = true
  assert.equal(back(), true)
  assert.equal(live, false)
  assert.equal(page.get('workbench-view').hidden, true)
  assert.equal(back(), true)
  assert.equal(page.get('workbench-view').hidden, false)
  assert.equal(page.document.activeElement, close)
  assert.equal(page.studio.context, first)
  assert.deepEqual(events, [])
  assert.equal(back(), true)
  assert.equal(back(), false)
  assert.deepEqual(events, ['home'])
  assert.deepEqual(page.calls, [])
})

test('恢复时拒绝使用缺失工作区标识的上下文', async () => {
  const page = setup(false)
  await flush()
  page.host.visible = true
  page.host.contextKey = ''
  page.emit('resumed')
  await flush()
  page.refresh()
  assert.equal(page.calls.length, 0)
  page.host.contextKey = 'one'
  page.emit('resumed')
  await flush()
  assert.equal(page.calls.length, 1)
})
