import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { mount, PanelRegistry } from '../src/ui/index.mjs'

const source = { path: '/studio/app/index.html', title: '首页', paths: ['/studio/app/index.html', '/studio/app/list.html'] }
const flush = () => new Promise(resolve => setImmediate(resolve))

function createNode(ownerDocument) {
  return Object.assign(new EventTarget(), {
    ownerDocument, children: [], dataset: {}, style: {}, className: '', value: '', hidden: false,
    append(...items) {
      for (const node of items) {
        node.remove()
        node.parentNode = this
        this.children.push(node)
      }
      this.firstElementChild = this.children[0]
      this.lastElementChild = this.children.at(-1)
    },
    remove() {
      if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1)
      this.parentNode = null
    },
    replaceChildren(...items) { this.children = []; this.append(...items) },
    querySelectorAll(selector) {
      return this.children.flatMap(node => {
        const matches = selector === '[data-navigation-id]' ? node.dataset.navigationId : node.className.split(' ').includes(selector)
        return [...(matches ? [node] : []), ...node.querySelectorAll(selector)]
      })
    },
    setAttribute(key, value) { this[key] = value },
    removeAttribute(key) { delete this[key] },
    focus() { ownerDocument.activeElement = this },
    click() { this.dispatchEvent(new Event('click')) },
  })
}

function setup(t, { state = {}, request = async () => ({ ok: true }), current, basic = false } = {}) {
  const actions = [], requests = [], history = [], lifecycles = []
  const win = Object.assign(new EventTarget(), {
    location: { href: 'https://design.test/pages/studio.html#test' },
    history: { replaceState(...args) { history.push(args) } },
    setTimeout, clearTimeout, CustomEvent,
    aicode: basic ? {} : { browser: { state, request(...args) { requests.push(args); return request(...args) } } },
  })
  win.addEventListener('studio:action', event => actions.push(event.detail))
  const doc = Object.assign(new EventTarget(), {
    defaultView: win,
    createElement() { return createNode(doc) },
    createElementNS() { return createNode(doc) },
    createTextNode(textContent) { return Object.assign(createNode(doc), { textContent }) },
  })
  const root = createNode(doc)
  const registry = new PanelRegistry()
  registry.register({
    id: 'project', title: '项目',
    load: async () => ({ mount(host) {
      lifecycles.push('mount')
      const input = doc.createElement('input')
      input.className = 'draft'
      host.append(input)
      return { update() { lifecycles.push('update') }, dispose() { lifecycles.push('dispose') } }
    } }),
  })
  const ui = mount(root, {
    registry, onClose() {},
    context: { workspace: '/studio', contextKey: 'session', aicode: win.aicode, getCurrentPreviewSource: () => current },
  })
  t.after(() => ui.dispose())
  const get = name => root.querySelectorAll(name)[0]
  const button = command => root.querySelectorAll('ui-browser-button').find(node => node.dataset.browserAction === command)
  const send = (type, detail) => win.dispatchEvent(new CustomEvent(`studio:${type}`, { detail }))
  return { win, ui, get, button, send, actions, requests, history, lifecycles }
}

test('基础模式沿用首页与原地址栏导航，不接收浏览器事件', async t => {
  const { win, ui, get, history } = setup(t, { basic: true })
  assert.equal(get('ui-browser-home'), undefined)
  assert.equal(get('ui-browser-dock'), undefined)
  assert.equal(get('ui-home-action').dataset.homeAction, 'new-design')
  assert.equal(ui.getCloseButton()['aria-label'], '返回预览')
  assert.equal(getEventListeners(win, 'studio:state').length, 0)
  await ui.navigate('project')
  assert.equal(history.at(-1)[0].panel, 'project')
})

test('浏览器连接、空态、上次设计与已打开页面明确区分，不自动打开或试用', t => {
  const { get, send, button, actions, requests } = setup(t)
  assert.equal(get('ui-browser-connection').textContent, '连接中')
  assert.equal(button('dock').disabled, true)
  assert.equal(button('open').hidden, true)
  assert.equal(get('ui-browser-quick').hidden, true)
  send('state', { connected: true })
  assert.equal(get('ui-browser-title').textContent, '开始设计')
  assert.match(get('ui-browser-hint').textContent, /「会话」.*「浏览器」.*只有悬浮窗.*同屏/)
  send('state', { current: source })
  assert.equal(button('open').hidden, false)
  assert.equal(get('ui-browser-mode').textContent, '上次设计 · 2 屏')
  assert.equal(get('ui-browser-path').textContent, 'app/index.html')
  assert.deepEqual(actions, [])
  assert.deepEqual(requests, [])
  button('open').click()
  assert.deepEqual(actions, [{ command: 'open', path: source.path, siblings: ['/studio/app/list.html'] }])
  send('current', source)
  assert.equal(button('open').hidden, true)
  assert.equal(get('ui-browser-quick').hidden, false)
  assert.equal(get('ui-browser-mode').textContent, '已打开 · 2 屏')
  for (const id of ['preview', 'live', 'pick', 'ai', 'refresh']) button(id).click()
  assert.deepEqual(actions.slice(1).map(item => item.command), ['preview', 'live', 'pick', 'ai', 'refresh'])
  send('current', null)
  assert.equal(button('open').hidden, false)
  send('state', { current: null })
  assert.equal(button('open').hidden, true)
})

test('跨工作区路径和非法续接记录不可打开，仅把安全同目录的相邻网页传给打开操作', async t => {
  const { ui, send, get, button, actions } = setup(t, { state: { connected: true } })
  for (const path of [
    'javascript:bad.html', 'https://other.test/index.html', '/studio/../bad.html', '/studio2/bad.html', 'a.png',
    'app/index.html', '/studio/.private/index.html', '/studio/foo%20bar.html', '/studio//index.html',
  ]) {
    send('state', { current: { path } })
    button('open').click()
    assert.equal(button('open').hidden, true)
  }
  assert.deepEqual(actions, [])
  const paths = [...source.paths, ...source.paths, '/studio/app/m.txt', '/studio/out.html', '/studio/app/sub/page.html', '/studio/app/%25.html']
  send('state', { current: { ...source, title: '<b>未解析</b>', paths } })
  assert.equal(get('ui-browser-title').textContent, '<b>未解析</b>')
  button('open').click()
  assert.deepEqual(actions[0].siblings, ['/studio/app/list.html'])
  await ui.update({ contextKey: 'next' })
  assert.equal(button('open').hidden, true)
  send('state', { current: source })
  await ui.update({ workspace: '/other', contextKey: 'next' })
  assert.equal(button('open').hidden, true)
})

test('没有工作区时不显示续接入口，工作区就绪后仅显示该范围内的设计', async t => {
  const { ui, get, button, actions } = setup(t, { state: { connected: true, current: source } })
  await ui.update({ workspace: '', contextKey: '' })
  assert.equal(button('open').hidden, true)
  assert.match(get('ui-browser-path').textContent, /选择工作区/)
  await ui.update({ workspace: '/studio/', contextKey: 'session' })
  assert.equal(button('open').hidden, false)
  assert.equal(get('ui-browser-path').textContent, 'app/index.html')
  assert.deepEqual(actions, [])
})

test('本地预览优先，断开重连只更新状态，草稿、当前面板及标签地址均不变，销毁移除监听', async t => {
  const current = { url: source.path, title: '本地页面' }
  const { win, ui, send, get, button, actions, history, lifecycles } = setup(t, { state: { connected: true, current: source }, current })
  assert.equal(get('ui-browser-title').textContent, '本地页面')
  await ui.navigate('project')
  const draft = get('draft')
  draft.value = '待保存的输入'
  const dock = button('dock')
  send('state', { connected: false, current: null })
  assert.equal(get('ui-browser-connection').textContent, '已断开')
  assert.equal(dock.disabled, true)
  button('pick').click()
  assert.deepEqual(actions, [])
  send('state', { connected: true, dock: true })
  send('current', source)
  assert.equal(dock['aria-pressed'], 'true')
  assert.equal(get('ui-browser-connection').textContent, '已连接')
  assert.equal(get('draft'), draft)
  assert.equal(draft.value, '待保存的输入')
  assert.deepEqual(lifecycles, ['mount'])
  assert.equal(ui.getState().panelId, 'project')
  await ui.goBack()
  assert.equal(get('ui-browser-quick').hidden, false)
  for (const type of ['studio:state', 'studio:current']) assert.equal(getEventListeners(win, type).length, 1)
  ui.dispose()
  for (const type of ['studio:state', 'studio:current']) assert.equal(getEventListeners(win, type).length, 0)
  assert.deepEqual(history, [])
})

test('浏览器只同步主题时不刷新编辑面板，工作区和会话变更仍更新，返回后焦点在首页', async t => {
  const { ui, get, lifecycles } = setup(t, { state: { connected: true } })
  await ui.navigate('project')
  const draft = get('draft')
  draft.value = '尚未提交'
  draft.focus()
  for (const theme of ['dark', 'dark', 'light']) await ui.update({ theme })
  assert.deepEqual(lifecycles, ['mount'])
  assert.equal(get('draft'), draft)
  assert.equal(draft.value, '尚未提交')
  assert.equal(draft.ownerDocument.activeElement, draft)
  await ui.update({ sessionId: 'other', theme: 'light' })
  await ui.update({ workspace: '/other', contextKey: 'other', theme: 'dark' })
  assert.deepEqual(lifecycles, ['mount', 'update', 'update'])
  assert.equal(ui.handleBack(), true)
  await flush()
  assert.equal(ui.getState().panelId, 'home')
  assert.equal(draft.ownerDocument.activeElement, ui.getCloseButton())
  assert.equal(ui.handleBack(), false)
})

test('悬浮开关等待期间防重复，拒绝不误报成功，关闭由宿主确认', async t => {
  const replies = []
  const { get, requests, button } = setup(t, { state: { connected: true }, request: () => new Promise(resolve => replies.push(resolve)) })
  const dock = button('dock')
  dock.click()
  dock.click()
  assert.equal(dock.disabled, true)
  assert.deepEqual(requests, [['dock', {}]])
  replies.shift()({ ok: false })
  await flush()
  assert.equal(dock['aria-pressed'], 'false')
  assert.equal(get('ui-toast').dataset.kind, 'error')
  dock.click()
  replies.shift()({ ok: true, dock: true })
  await flush()
  assert.equal(dock['aria-pressed'], 'true')
  dock.click()
  assert.deepEqual(requests.at(-1), ['undock', {}])
  replies.shift()({ ok: true, dock: false })
  await flush()
  assert.equal(dock['aria-pressed'], 'false')
})

test('断开前迟到的悬浮请求不覆盖重连后的请求或新状态', async t => {
  const replies = []
  const { button, send } = setup(t, { state: { connected: true }, request: () => new Promise(resolve => replies.push(resolve)) })
  const dock = button('dock')
  dock.click()
  send('state', { connected: false })
  send('state', { connected: true, dock: true })
  dock.click()
  replies.shift()({ ok: true, dock: true })
  await flush()
  assert.equal(dock.disabled, true)
  replies.shift()({ ok: true, dock: false })
  await flush()
  assert.equal(dock.disabled, false)
  assert.equal(dock['aria-pressed'], 'false')
})
