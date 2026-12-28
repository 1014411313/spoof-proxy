import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createPrototypeState,
  exitPrototypeState,
  isPreviewNavigateMessage,
  isPreviewUiMessage,
  mount,
  recordPrototypeNavigation,
  resetPrototypeState,
  returnPrototypeState,
  unmount,
} from './index.mjs'

const message = (url) => ({
  channel: 'aicode-design-studio',
  version: 1,
  type: 'preview:navigate',
  payload: { url },
})

test('严格接受 preview:navigate，并拒绝未知字段和不安全地址', () => {
  assert.equal(isPreviewNavigateMessage(message('https://example.test/home.html')), true)
  assert.equal(isPreviewNavigateMessage({ ...message('/detail.html'), extra: true }), false)
  assert.equal(isPreviewNavigateMessage({ ...message('/detail.html'), payload: { url: '/detail.html', back: true } }), false)
  assert.equal(isPreviewNavigateMessage(message('javascript:alert(1)')), false)
  assert.equal(isPreviewNavigateMessage({ ...message('/detail.html'), version: 2 }), false)
  assert.equal(isPreviewNavigateMessage({ ...message('/detail.html'), type: 'preview:state-change' }), false)
})

test('strict schema 允许 ready/error 事件但忽略未知事件', () => {
  assert.equal(isPreviewUiMessage({
    channel: 'aicode-design-studio',
    version: 1,
    type: 'preview:ready',
    payload: { title: 'Home', viewport: { width: 390, height: 844 }, capabilities: ['navigate'] },
  }), true)
  assert.equal(isPreviewUiMessage({
    channel: 'aicode-design-studio',
    version: 1,
    type: 'preview:ready',
    payload: { extra: true },
  }), false)
  assert.equal(isPreviewUiMessage({
    channel: 'aicode-design-studio',
    version: 1,
    type: 'preview:resource-error',
    payload: { tag: 'img', src: 'x.png', message: 'failed', extra: true },
  }), false)
  assert.equal(isPreviewUiMessage({
    channel: 'aicode-design-studio',
    version: 1,
    type: 'element:hover',
    payload: {},
  }), false)
})

test('屏间前进与返回目标识别维护有序历史', () => {
  const initial = createPrototypeState('/home.html')
  const detail = recordPrototypeNavigation(initial, '/detail.html')
  assert.equal(detail.direction, 'forward')
  assert.deepEqual(detail.state.history, ['/home.html', '/detail.html'])

  const back = recordPrototypeNavigation(detail.state, '/home.html')
  assert.equal(back.direction, 'back')
  assert.deepEqual(back.state.history, ['/home.html'])
  assert.equal(back.state.currentUrl, '/home.html')
})

test('历史有上限并保留可重置的演示起始屏', () => {
  let state = createPrototypeState('/home.html')
  for (let index = 0; index < 300; index += 1) {
    state = recordPrototypeNavigation(state, `/screen-${index}.html`).state
  }
  assert.equal(state.history.length, 256)
  assert.equal(state.history[0], '/home.html')
  assert.equal(state.startUrl, '/home.html')
  assert.equal(state.currentUrl, '/screen-299.html')
})

test('返回控件先回退历史，历史为空时才使用 fallback href', () => {
  const state = recordPrototypeNavigation(createPrototypeState('/home.html'), '/detail.html').state
  const previous = returnPrototypeState(state, '/fallback.html')
  assert.equal(previous.url, '/home.html')
  assert.equal(previous.direction, 'back')
  assert.deepEqual(previous.state.history, ['/home.html'])

  const fallback = returnPrototypeState(createPrototypeState('/home.html'), '/fallback.html')
  assert.equal(fallback.url, '/fallback.html')
  assert.equal(fallback.direction, 'fallback')
  assert.deepEqual(fallback.state.history, ['/home.html', '/fallback.html'])

  const noFallback = returnPrototypeState(createPrototypeState('/home.html'))
  assert.equal(noFallback.changed, false)
  assert.match(noFallback.state.notice, /起始屏/)
})

test('Android Back 按钮回调按历史优先返回并可在起始屏结束演示', () => {
  const state = recordPrototypeNavigation(createPrototypeState('/home.html'), '/detail.html').state
  const previous = returnPrototypeState(state)
  assert.equal(previous.url, '/home.html')
  assert.equal(previous.direction, 'back')
  assert.equal(returnPrototypeState(previous.state).changed, false)
  assert.equal(exitPrototypeState(previous.state).phase, 'exited')
})

test('重置回到起始屏并清空历史，退出后拒绝继续消费导航', () => {
  const state = recordPrototypeNavigation(createPrototypeState('/home.html'), '/detail.html').state
  const reset = resetPrototypeState(state)
  assert.equal(reset.currentUrl, '/home.html')
  assert.deepEqual(reset.history, ['/home.html'])
  assert.equal(reset.phase, 'active')

  const exited = exitPrototypeState(state)
  const ignored = recordPrototypeNavigation(exited, '/other.html')
  assert.equal(ignored.changed, false)
  assert.equal(ignored.state.phase, 'exited')
})

class FakeElement {
  constructor(tag, ownerDocument) {
    this.tagName = tag.toUpperCase()
    this.ownerDocument = ownerDocument
    this.dataset = {}
    this.attributes = new Map()
    this.children = []
    this.listeners = new Map()
    this.className = ''
    this.textContent = ''
    this.disabled = false
    this.parentNode = null
    this._active = false
  }

  append(...children) {
    for (const child of children) {
      child.parentNode = this
      this.children.push(child)
    }
  }

  replaceChildren(...children) {
    this.children.forEach((child) => { child.parentNode = null })
    this.children = []
    this.append(...children)
  }

  appendChild(child) { this.append(child); return child }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((item) => item !== this) }
  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  addEventListener(name, callback) { this.listeners.set(name, callback) }
  contains(target) { return target === this || this.children.some((child) => child.contains(target)) }
  focus() { this.ownerDocument.activeElement = this }
  querySelectorAll(selector) {
    if (selector !== '[data-action]') return []
    return this.children.flatMap((child) => [
      ...(child.dataset.action ? [child] : []),
      ...child.querySelectorAll(selector),
    ])
  }
  click() { if (!this.disabled) this.listeners.get('click')?.({ currentTarget: this }) }
}

function fakeHost() {
  const doc = {
    activeElement: null,
    createElement(tag) { return new FakeElement(tag, doc) },
  }
  const root = new FakeElement('div', doc)
  return { doc, root }
}

function findAction(root, action) {
  return root.children.flatMap((child) => child.querySelectorAll('[data-action]')).find((node) => node.dataset.action === action)
}

test('mount 显示加载、等待、成功与 iframe 错误状态', () => {
  const { root } = fakeHost()
  let listener
  const cleanup = mount(root, {
    loading: true,
    subscribe(callback) { listener = callback; return () => {} },
  })
  const status = () => root.children[1].children[0].children[0].children[0]
  const actions = () => root.children[1].querySelectorAll('[data-action]')
  assert.equal(status().textContent, '连接中')
  assert.deepEqual(actions().map((button) => button.disabled), [true, true, false])

  listener({ channel: 'aicode-design-studio', version: 1, type: 'preview:ready', payload: { title: 'Home' } })
  assert.equal(status().textContent, '等待屏幕')
  listener(message('/home.html'))
  assert.equal(status().textContent, '演示中')
  assert.deepEqual(actions().map((button) => button.disabled), [true, false, false])
  listener({ channel: 'aicode-design-studio', version: 1, type: 'preview:runtime-error', payload: { message: '脚本失败' } })
  assert.equal(status().textContent, '连接失败')
  assert.equal(root.children[1].children[0].children.at(-1).textContent, '脚本失败')
  unmount(cleanup)
})

test('mount 订阅严格消息、支持返回/重置/退出及双重 unmount', () => {
  const { root } = fakeHost()
  let listener
  let backHandler
  let unsubscribed = 0
  let unregisteredBack = 0
  const navigations = []
  const changes = []
  const exits = []
  const cleanup = mount(root, {
    initialUrl: '/home.html',
    subscribe(callback) {
      listener = callback
      return () => { unsubscribed += 1 }
    },
    registerBackHandler(callback) {
      backHandler = callback
      return () => { unregisteredBack += 1 }
    },
    onNavigate(url, details) { navigations.push({ url, ...details }) },
    onChange(snapshot) { changes.push(snapshot) },
    onExit(snapshot) { exits.push(snapshot) },
  })

  assert.equal(root.children.length, 3)
  listener({ ...message('/forged.html'), payload: { url: '/forged.html', unexpected: true } })
  assert.equal(changes.length, 0)
  listener(message('/detail.html'))
  assert.equal(changes.at(-1).currentUrl, '/detail.html')
  assert.deepEqual(changes.at(-1).history, ['/home.html', '/detail.html'])

  findAction(root, 'reset').click()
  assert.equal(navigations.at(-1).url, '/home.html')
  assert.equal(navigations.at(-1).reason, 'reset')
  assert.deepEqual(changes.at(-1).history, ['/home.html'])
  listener(message('/detail.html'))

  findAction(root, 'back').click()
  assert.equal(navigations.at(-1).url, '/home.html')
  assert.equal(navigations.at(-1).reason, 'back')
  assert.equal(changes.at(-1).currentUrl, '/home.html')

  listener(message('/detail.html'))
  assert.equal(backHandler(), true)
  assert.equal(navigations.at(-1).reason, 'back')
  assert.equal(changes.at(-1).currentUrl, '/home.html')
  assert.equal(backHandler(), true)
  assert.equal(exits.length, 1)
  assert.equal(exits[0].phase, 'exited')
  listener(message('/ignored.html'))
  assert.equal(changes.at(-1).phase, 'exited')

  unmount(cleanup)
  unmount(cleanup)
  assert.equal(root.children.length, 0)
  assert.equal(unsubscribed, 1)
  assert.equal(unregisteredBack, 1)
})

test('mount renders real safe PNG snapshots, manual same-directory pages, and device navigation', async () => {
  const { root } = fakeHost()
  const calls = []
  const png = 'data:image/png;base64,iVBORw0KGgo='
  const cleanup = mount(root, {
    safePrototypePreview: true,
    prototypeScreens: [
      { id: 'home', title: '首页', width: 390, height: 844 },
      { id: 'detail', title: '详情', width: 375, height: 812 },
    ],
    async renderPreviewPng(id, signal) {
      calls.push(['png', id, signal?.aborted === false])
      return png
    },
    safePageLinks: [{ filename: 'details.html', label: 'details.html' }],
    currentSourcePath: '/workspace/app/index.html',
    canOpenCurrentPage: true,
    async onOpenCurrentPage() { calls.push(['open-current']); return true },
    async onOpenSafePage(filename) { calls.push(['open-safe', filename]); return true },
    navigate(panel) { calls.push(['navigate', panel]) },
  })

  await new Promise((resolve) => setImmediate(resolve))
  const findClass = (name) => {
    const pending = [...root.children]
    while (pending.length) {
      const item = pending.shift()
      if (item.className === name) return item
      pending.push(...item.children)
    }
    return null
  }
  assert.equal(findClass('prototype-ui__preview-image')?.src, png)
  assert.match(findClass('prototype-ui__preview-image').alt, /不可交互/)
  const nextScreen = [...findClass('prototype-ui__preview-actions').children].find((node) => node.dataset.previewScreen === 'detail')
  nextScreen.click()
  await new Promise((resolve) => setImmediate(resolve))
  assert.ok(calls.some(([type, id]) => type === 'png' && id === 'detail'))

  const buttons = []
  const queue = [...root.children]
  while (queue.length) {
    const item = queue.shift()
    if (item.tagName === 'BUTTON') buttons.push(item)
    queue.push(...item.children)
  }
  buttons.find((button) => button.textContent === '打开设备预览').click()
  buttons.find((button) => button.textContent === '打开当前 HTML').click()
  buttons.find((button) => button.textContent === '打开 HTML').click()
  await new Promise((resolve) => setImmediate(resolve))
  assert.ok(calls.some(([type, panel]) => type === 'navigate' && panel === 'device'))
  assert.ok(calls.some(([type]) => type === 'open-current'))
  assert.ok(calls.some(([type, filename]) => type === 'open-safe' && filename === 'details.html'))
  cleanup()
  assert.equal(root.children.length, 0)
})

test('mount shows empty and image-error states and ignores late PNG completion after unmount', async () => {
  const { root } = fakeHost()
  const emptyCleanup = mount(root, { safePrototypePreview: true, prototypeScreens: [] })
  assert.equal(root.children[2].children[1].children[0].textContent, '当前没有可用的安全预览屏幕。请先在项目页打开 HTML。')
  emptyCleanup()

  const next = fakeHost()
  let finish
  const cleanup = mount(next.root, {
    safePrototypePreview: true,
    prototypeScreens: [{ id: 'home', title: '首页', width: 390, height: 844 }],
    renderPreviewPng() { return new Promise((resolve) => { finish = resolve }) },
  })
  await Promise.resolve()
  cleanup()
  finish('data:image/png;base64,iVBORw0KGgo=')
  await Promise.resolve()
  assert.equal(next.root.children.length, 0)

  const failed = fakeHost()
  const failedCleanup = mount(failed.root, {
    safePrototypePreview: true,
    prototypeScreens: [{ id: 'home', title: '首页', width: 390, height: 844 }],
    renderPreviewPng: async () => 'https://outside.test/preview.png',
  })
  await new Promise((resolve) => setImmediate(resolve))
  const errors = []
  const pending = [...failed.root.children]
  while (pending.length) {
    const item = pending.shift()
    if (item.className === 'prototype-ui__preview-error') errors.push(item.textContent)
    pending.push(...item.children)
  }
  assert.match(errors[0], /有效的 PNG data URL/)
  failedCleanup()
})

test('静态 PNG 模式不把设计订阅当成演示连接，也不劫持返回；切屏取消旧图并跟随来源页', async () => {
  const { root } = fakeHost()
  let subscriptions = 0
  let backHandlers = 0
  const pending = []
  const cleanup = mount(root, {
    safePrototypePreview: true,
    prototypeScreens: ['首页', '详情'].map((id) => ({ id, width: 390, height: 844 })),
    currentSourcePath: '/project/index.html',
    subscribe() { subscriptions++ },
    registerBackHandler() { backHandlers++ },
    registerSystemBackHandler() { backHandlers++ },
    safePageLinks: [{ filename: 'detail.html', sourceId: '首页' }],
    onOpenSafePage: () => true,
    renderPreviewPng: (id, signal) => new Promise((resolve) => pending.push({ id, signal, resolve })),
  })
  const all = (node) => [node, ...node.children.flatMap(all)]
  const find = (name) => all(root).find((node) => node.className === name)
  await Promise.resolve()
  assert.equal(subscriptions, 0)
  assert.equal(backHandlers, 0)
  assert.equal(findAction(root, 'exit'), undefined)
  assert.match(find('prototype-ui__status').textContent, /静态 PNG · 不可交互/)
  assert.equal(find('prototype-ui__page').hidden, false)
  all(root).find((node) => node.dataset.previewScreen === '详情').click()
  await Promise.resolve()
  assert.equal(pending[0].signal.aborted, true)
  assert.equal(find('prototype-ui__page').hidden, true)
  pending[1].resolve('data:image/png;base64,AAAA')
  pending[0].resolve('data:image/png;base64,BBBB')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(find('prototype-ui__preview-image').src, 'data:image/png;base64,AAAA')
  assert.match(find('prototype-ui__preview-caption').textContent, /2 \/ 2 屏/)
  cleanup()
})

test('静态预览从宿主当前画面开始，确认切屏后再切换图片与文件名', async () => {
  const { root } = fakeHost()
  let current = 'detail'
  let accept = false
  const selections = []
  const images = []
  const cleanup = mount(root, {
    safePrototypePreview: true,
    prototypeScreens: ['home', 'detail'].map((id) => ({ id, width: 390, height: 844 })),
    currentSourcePath: '/project/detail.html',
    canOpenCurrentPage: true,
    onOpenCurrentPage: () => true,
    getCurrentPreviewSource: () => ({ id: current, url: `/project/${current}.html` }),
    onSelectPreviewScreen: async (id) => {
      selections.push(id)
      if (accept) current = id
      return accept
    },
    renderPreviewPng(id) { images.push(id); return 'data:image/png;base64,AAAA' },
  })
  const all = (node) => [node, ...node.children.flatMap(all)]
  const home = all(root).find((node) => node.dataset.previewScreen === 'home')
  const find = (name) => all(root).find((node) => node.className === name)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(images, ['detail'])
  home.click()
  home.click()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(selections, ['home'])
  assert.deepEqual(images, ['detail'])
  assert.match(find('prototype-ui__notice').textContent, /未切换/)
  accept = true
  home.click()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(images, ['detail', 'home'])
  assert.equal(find('prototype-ui__page-name').textContent, 'home.html')
  assert.match(find('prototype-ui__preview-caption').textContent, /1 \/ 2 屏/)
  cleanup()
})
