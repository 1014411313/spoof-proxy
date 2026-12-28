import assert from 'node:assert/strict'
import test from 'node:test'
import { createDesignStore } from '../src/ui/design-store.mjs'
import { createDefaultPanelRegistry, createExportPanelLoader } from '../src/ui/panels.mjs'
import { createPanels } from '../src/ui/studio-panels.mjs'

const flush = () => new Promise(resolve => setImmediate(resolve))
const screen = { id: 'first', title: '首页', width: 393, height: 873 }
const entries = [
  'project', 'local', 'recent', 'device', 'design-system', 'page-settings', 'export',
  'handoff', 'frames', 'references', 'share', 'run-progress', 'mock-data',
]

function defer() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function setup() {
  const doc = {
    createElement(tag) {
      return Object.assign(new EventTarget(), {
        ownerDocument: doc, tag, children: [], dataset: {}, style: {}, textContent: '', className: '',
        append(...nodes) {
          for (const node of nodes) { node.parentNode = this; this.children.push(node) }
        },
        replaceChildren(...nodes) { this.children = []; this.append(...nodes) },
        remove() {
          if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(item => item !== this)
          this.parentNode = null
        },
        setAttribute(key, value) { this[key] = value },
        removeAttribute(key) { delete this[key] },
        all() { return [this, ...this.children.flatMap(node => node.all())] },
        contains(node) { return this.all().includes(node) },
        querySelector(selector) { return this.all().find(node => '.' + node.className === selector) },
        querySelectorAll() { return this.all().filter(node => node.dataset.focusKey) },
        focus() { doc.activeElement = this },
        click() { if (!this.disabled) this.dispatchEvent(new Event('click')) },
      })
    },
  }
  const host = doc.createElement('div')
  const registry = createDefaultPanelRegistry()
  const calls = { sheets: [], tools: [], notices: [], contexts: [], closed: 0 }
  const source = { workspace: '/fixture', contextKey: 'panels', sessionId: 'session', initialScreens: [] }
  const store = createDesignStore(source)
  store.dispatch({ type: 'screens.replace', screens: [screen] })
  let release
  const api = {
    context: () => source,
    get store() { return store },
    sheet(title, onClose) {
      release?.()
      host.replaceChildren()
      release = onClose
      calls.sheets.push({ title, onClose })
      return host
    },
    close() { calls.closed++; release?.(); host.replaceChildren() },
    tool(id) { calls.tools.push(id); return true },
    notice(text) { calls.notices.push(text) },
  }
  const panels = createPanels(api, registry)
  const capture = (id, mount) => registry.replace({ ...registry.get(id), load: async () => ({
    mount(root, context) { calls.contexts.push(context); return mount?.(root, context) },
  }) })
  const field = key => host.all().find(node => node.dataset.focusKey === key)
  return { api, panels, capture, registry, source, store, host, field, calls }
}

test('only sheet-owned entries use the default panel descriptors and the latest store snapshot', async () => {
  const { api, panels, capture, store, calls, host } = setup()
  for (const id of entries.filter(id => !['local', 'recent'].includes(id))) capture(id)
  for (const id of entries) {
    const pending = panels.open(id)
    assert.equal(host.all().some(node => node.role === 'status'), true)
    assert.equal(await pending, true, id)
    const context = calls.contexts.at(-1)
    assert.equal(context.designStore, api.store)
    assert.equal(context.screens, store.getState().screens)
    assert.equal(context.panelId, ['local', 'recent'].includes(id) ? 'project' : id)
    if (context.panelId === 'project') assert.equal(context.projectView, id === 'recent' ? 'recent' : 'browse')
    assert.equal(host.children.length, 1)
    assert.equal(host.all().some(node => node['aria-busy'] === 'false'), true)
    store.dispatch({ type: 'screen.select', screenId: screen.id })
  }
  for (const id of ['canvas', 'agent', 'new-design', 'history', 'quality', 'assets', '__proto__', '']) {
    assert.equal(await panels.open(id), false)
  }
  assert.equal(calls.sheets.length, entries.length)
  assert.equal(calls.contexts.at(-1).signal.aborted, false)
  panels.destroy()
  assert.equal(host.children.length, 0)
  assert.equal(await panels.open('project'), false)
})

test('the real project loader opens grouped HTML, remembers recent items and returns to the canvas', async () => {
  const { panels, source, field, host, calls } = setup()
  const opens = []
  source.supportsScreenGroup = true
  source.onOpenPath = request => { opens.push(request); return true }
  source.onBrowseFiles = () => ['a.html', 'b.html', 'image.png'].map(name => ({ path: `/fixture/${name}`, name, isDirectory: false }))
  assert.equal(await panels.open('local'), true)
  await flush()
  field('toggle-create-project').click()
  assert.equal(panels.back(), true)
  assert.equal(panels.back(), false)
  field('screen-group').click()
  const input = field('open-path')
  input.value = 'a.html'
  input.dispatchEvent(new Event('input'))
  host.querySelector('.project-ui__open-form').dispatchEvent(new Event('submit'))
  await flush()
  assert.equal(opens[0].path, '/fixture/a.html')
  assert.deepEqual(opens[0].siblings, ['/fixture/b.html'])
  assert.equal(calls.closed, 1)
  assert.equal(await panels.open('recent'), true)
  assert.ok(field('recent-open-a.html'))
  panels.destroy()
})

test('a close or switch before lazy import suppresses late mounts, errors and stale sheet releases', async () => {
  const { api, panels, registry, capture, calls, host } = setup()
  const loading = defer(), failing = defer()
  let mounts = 0
  registry.replace({ ...registry.get('project'), load: () => loading.promise })
  registry.replace({ ...registry.get('export'), load: () => failing.promise })
  capture('device')
  const first = panels.open('local')
  api.close()
  const second = panels.open('export')
  assert.equal(await panels.open('device'), true)
  const root = host.children[0]
  calls.sheets[1].onClose()
  loading.resolve({ mount() { mounts++ } })
  failing.reject(new Error('旧加载失败'))
  assert.deepEqual(await Promise.all([first, second]), [false, false])
  assert.equal(mounts, 0)
  assert.equal(host.children[0], root)
  assert.deepEqual(calls.notices, [])
  panels.destroy()
})

test('delayed mount completion is disposed once, and closing invalidates its navigation and subscriptions', async () => {
  const { api, panels, source, calls, store, capture } = setup()
  const pending = defer()
  let disposed = 0, updates = 0, effects = 0
  source.callbacks = { onSave() { effects++ } }
  source.onProjectOpened = source.onExportSaved = source.onApplyMockPreview = () => { effects++ }
  capture('project', (_root, context) => {
    context.subscribe(() => updates++)
    context.registerSystemBackHandler(() => true)
    return pending.promise
  })
  const opening = panels.open('project')
  await flush()
  const old = calls.contexts[0]
  assert.equal(updates, 1)
  assert.equal(panels.back(), true)
  api.close()
  assert.equal(old.signal.aborted, true)
  old.onProjectOpened()
  old.onExportSaved()
  old.onApplyMockPreview()
  old.callbacks.onSave()
  old.ui.onError('旧错误')
  old.ui.navigate('agent')
  old.returnToPreview()
  old.callbacks.ui.onBack(() => true)
  store.dispatch({ type: 'screen.select', screenId: screen.id })
  pending.resolve({ dispose() { disposed++ } })
  assert.equal(await opening, false)
  panels.destroy()
  assert.equal(panels.back(), false)
  assert.equal(disposed, 1)
  assert.equal(effects, 0)
  assert.equal(updates, 1)
  assert.equal(calls.closed, 1)
  assert.deepEqual(calls.notices, [])
  assert.deepEqual(calls.tools, [])
})

test('pending path requests lose authority on switch and never close the next sheet', async () => {
  const { panels, source, calls, capture } = setup()
  const pending = defer()
  let request, count = 0
  source.onOpenPath = input => { count++; request = input; return pending.promise }
  capture('project')
  capture('device')
  await panels.open('local')
  const old = calls.contexts[0]
  const opening = old.onOpenPath({ path: '/fixture/pending.html' })
  assert.equal(request.isCurrent(), true)
  await panels.open('device')
  assert.equal(request.isCurrent(), false)
  assert.equal(request.signal.aborted, true)
  pending.resolve(true)
  assert.equal(await opening, false)
  assert.equal(await old.onOpenPath({}), false)
  old.onProjectOpened()
  assert.equal(count, 1)
  assert.equal(calls.closed, 0)
  panels.destroy()
})

test('internal back handlers run in reverse order and routes go through the new workbench', async () => {
  const { panels, capture, calls } = setup()
  let cleaned = 0
  capture('device', () => () => { cleaned++ })
  await panels.open('device')
  const context = calls.contexts[0]
  const order = []
  const stop = context.onBack(() => { order.push('first'); return true })
  context.ui.registerBackHandler(() => { order.push('second'); return false })
  assert.equal(panels.back(), true)
  stop()
  assert.equal(panels.back(), false)
  assert.deepEqual(order, ['second', 'first', 'second'])
  for (const id of ['new-design', 'agent', 'quality', 'share', 'project', 'run-progress']) context.navigate(id)
  assert.deepEqual(calls.tools, ['new', 'agent', 'quality', 'share', 'project', 'run-progress'])
  context.navigate('edit')
  panels.destroy()
  assert.equal(cleaned, 1)
  assert.equal(calls.closed, 1)
})

test('failed mounts revoke their callbacks, display a safe retry and ignore stale retry clicks', async () => {
  const { panels, capture, calls, host } = setup()
  let tries = 0
  capture('frames', (_root, context) => {
    if (++tries > 1) return
    context.registerSystemBackHandler(() => true)
    throw new Error('<private data>')
  })
  assert.equal(await panels.open('frames'), false)
  assert.equal(calls.contexts[0].signal.aborted, true)
  assert.equal(panels.back(), false)
  const alert = host.all().find(node => node.role === 'alert')
  assert.doesNotMatch(alert.textContent, /private/)
  const retry = host.all().find(node => node.textContent === '重试')
  retry.click()
  await flush()
  retry.click()
  await flush()
  assert.equal(tries, 2)
  assert.equal(host.all().some(node => node.role === 'alert'), false)
  panels.destroy()
})

test('real export loader retains capability checks and notifies only the open sheet after confirmed save', async () => {
  const { api, panels, registry, source } = setup()
  const files = new Map(), saved = []
  let feature
  source.getExportScreens = () => [{ ...screen, html: '<main>首页</main>' }]
  source.onExportSaved = result => saved.push(result.path)
  source.aicode = {
    context: async () => source,
    fs: {
      stat: async path => ({ exists: files.has(path) }),
      mkdir: async () => {},
      write: async (path, data) => files.set(path, data),
      rename: async (from, to) => { files.set(to, files.get(from)); files.delete(from) },
    },
  }
  const load = createExportPanelLoader({ loadModule: async () => ({ mount(_root, context) { feature = context } }) })
  registry.replace({ ...registry.get('export'), load })
  assert.equal(await panels.open('export'), true)
  assert.deepEqual(feature.availableFormats, ['HTML'])
  const request = { format: 'HTML', screenIds: [screen.id], outputPath: 'exports/first.html' }
  request.result = await feature.callbacks.html(request)
  await feature.onSave(request)
  assert.deepEqual(saved, ['/fixture/exports/first.html'])
  await assert.rejects(feature.onSave(request), /拒绝覆盖/)
  const saving = feature.onSave({ ...request, outputPath: 'exports/second.html' })
  api.close()
  await assert.rejects(saving, /已关闭/)
  assert.equal(files.size, 1)
  assert.equal(saved.length, 1)
  panels.destroy()
})
