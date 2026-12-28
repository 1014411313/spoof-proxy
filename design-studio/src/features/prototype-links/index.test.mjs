import test from 'node:test'
import assert from 'node:assert/strict'
import { mount, normalizePrototypeLinksContext } from './index.mjs'

test('resolves href and data-href routes using report screen and element coordinates', () => {
  const model = normalizePrototypeLinksContext({
    report: {
      status: 'success',
      screens: [
        { id: 'home', title: '首页', route: '/home', bounds: { x: 40, y: 60, width: 320, height: 640 }, viewport: { width: 640, height: 1280 } },
        { id: 'checkout', title: '结算', route: '/checkout', bounds: { x: 440, y: 80, width: 320, height: 640 }, viewport: { width: 640, height: 1280 } },
      ],
      linkMetadata: [
        { sourceScreenId: 'home', href: '/fallback', dataHref: '/checkout', rect: { x: 400, y: 900, width: 120, height: 60 }, label: '去结算' },
        { sourceScreenId: 'home', href: '/checkout', rect: { x: 20, y: 18, width: 120, height: 42 }, coordinateSpace: 'canvas', globalNavigation: true },
      ],
    },
  })

  assert.equal(model.status, 'success')
  assert.equal(model.screens.length, 2)
  assert.equal(model.links.length, 2)
  assert.equal(model.links[0].target.id, 'checkout')
  assert.equal(model.links[0].dataHref, '/checkout')
  assert.deepEqual(model.links[0].rect, { x: 400, y: 900, width: 120, height: 60 })
  assert.equal(model.navRects.length, 1)
  assert.equal(model.navRects[0].canvasSpace, true)
  assert.deepEqual(model.skipped, [])
})

test('maps a full global navigation rect and skips links with missing source geometry', () => {
  const model = normalizePrototypeLinksContext({
    screens: [
      { id: 'home', title: '首页', route: '/home', bounds: { x: 100, y: 200, width: 400, height: 800 }, viewport: { width: 800, height: 1600 } },
      { id: 'profile', title: '个人页', route: '/profile', bounds: { x: 600, y: 200, width: 400, height: 800 }, viewport: { width: 800, height: 1600 } },
    ],
    links: [
      { screenId: 'home', href: '/profile', rect: { x: 700, y: 1000, width: 80, height: 50 } },
      { screenId: 'home', href: '/profile' },
    ],
    globalNavigationBounds: [
      { screenId: 'home', rect: { x: 0, y: 0, width: 800, height: 140 }, label: '主导航' },
    ],
  })

  assert.equal(model.links.length, 1)
  assert.equal(model.navRects.length, 1)
  assert.equal(model.navRects[0].owner.id, 'home')
  assert.equal(model.skipped.length, 1)
  assert.match(model.skipped[0], /完整元素坐标/)
})

test('does not guess missing screen positions or unsafe route targets', () => {
  const model = normalizePrototypeLinksContext({
    report: {
      screens: [
        { id: 'home', title: '首页', route: '/home' },
        { id: 'safe', title: '安全页', route: '/safe', bounds: { x: 0, y: 0, width: 300, height: 600 }, viewport: { width: 300, height: 600 } },
      ],
      links: [
        { screenId: 'home', href: '/safe', rect: { x: 10, y: 20, width: 40, height: 30 } },
        { screenId: 'safe', href: 'javascript:alert(1)', rect: { x: 10, y: 20, width: 40, height: 30 } },
      ],
    },
  })

  assert.equal(model.screens.length, 1)
  assert.equal(model.links.length, 0)
  assert.equal(model.skipped.length, 3)
  assert.match(model.skipped[0], /坐标不完整/)
  assert.match(model.skipped[1], /源屏坐标/)
  assert.match(model.skipped[2], /目标屏/)
})

test('accepts a sandbox message payload wrapper without touching iframe content', () => {
  const model = normalizePrototypeLinksContext({
    sandbox: {
      payload: {
        screens: [{ id: 'a', title: 'A', route: '/a', bounds: { x: 0, y: 0, width: 240, height: 480 }, viewport: { width: 240, height: 480 } }],
        links: [],
      },
    },
  })
  assert.equal(model.screens.length, 1)
  assert.equal(model.screens[0].id, 'a')
})

test('preserves loading and error states from the injected report', () => {
  assert.equal(normalizePrototypeLinksContext({ report: { status: 'loading' } }).status, 'loading')
  const error = normalizePrototypeLinksContext({ report: { status: 'error', error: 'sandbox disconnected' } })
  assert.equal(error.status, 'error')
  assert.equal(error.error, 'sandbox disconnected')
})

class FakeElement {
  constructor(tag, ownerDocument) {
    this.tagName = tag.toUpperCase()
    this.ownerDocument = ownerDocument
    this.children = []
    this.listeners = new Map()
    this.attributes = new Map()
    this.dataset = {}
    this.className = ''
    this.textContent = ''
    this.disabled = false
    this.classList = { toggle() {}, remove() {}, add() {} }
  }

  append(...children) {
    for (const child of children) {
      child.parentNode = this
      this.children.push(child)
    }
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  addEventListener(name, callback) { this.listeners.set(name, callback) }
  removeEventListener(name) { this.listeners.delete(name) }
  querySelectorAll() { return [] }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((item) => item !== this) }
  click() { if (!this.disabled) return this.listeners.get('click')?.({ currentTarget: this }) }
}

function findByText(root, text) {
  const pending = [...root.children]
  while (pending.length) {
    const item = pending.shift()
    if (item.textContent === text) return item
    pending.push(...item.children)
  }
  return null
}

test('mount exposes only verified safe-page manual open buttons and reports callback result', async () => {
  const doc = {
    createElement(tag) { return new FakeElement(tag, doc) },
    createElementNS(_namespace, tag) { return new FakeElement(tag, doc) },
  }
  const root = new FakeElement('div', doc)
  const calls = []
  const cleanup = mount(root, {
    safePageLinks: [{ filename: 'details.html', label: 'details.html' }],
    prototypeLinksNotice: '不绘制推测连线。',
    onOpenSafePage: async (filename) => { calls.push(filename); return true },
  })
  const button = findByText(root, '打开安全 HTML')
  assert.ok(button)
  assert.equal(button.getAttribute('aria-label'), '手动打开同目录安全 HTML：details.html')
  await button.click()
  assert.deepEqual(calls, ['details.html'])
  assert.equal(findByText(root, '已请求打开「details.html」。')?.textContent, '已请求打开「details.html」。')
  cleanup()
  assert.equal(root.children.length, 0)
})
