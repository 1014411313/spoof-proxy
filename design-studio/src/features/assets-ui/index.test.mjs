import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { ASSET_CATEGORIES, mount } from './index.mjs'

const source = await readFile(new URL('./index.mjs', import.meta.url), 'utf8')

test('keeps the asset preview dialog within the visual viewport and internally scrollable', () => {
  assert.match(source, /max-height: calc\(var\(--dsa-dialog-viewport-height, 100vh\) - 32px\)/)
  assert.match(source, /overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch/)
  assert.match(source, /function bindDialogViewport\(backdrop, doc\)/)
  assert.match(source, /viewport\?\.addEventListener\?\.\('resize', update\)/)
  assert.match(source, /viewport\?\.removeEventListener\?\.\('resize', update\)/)
})

class FakeElement {
  constructor(ownerDocument, tag) {
    this.ownerDocument = ownerDocument
    this.tag = tag
    this.children = []
    this.dataset = {}
    this.attributes = {}
    this.style = { setProperty() {} }
    this.listeners = {}
    this.value = ''
    this.className = ''
  }

  get textContent() { return (this.text || '') + this.children.map((child) => child.textContent).join('') }
  set textContent(value) { this.text = String(value); this.children = [] }
  append(...nodes) { nodes.forEach((node) => { node.parent = this; this.children.push(node) }) }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes) }
  remove() { this.parent.children = this.parent.children.filter((node) => node !== this) }
  setAttribute(name, value) { this.attributes[name] = String(value) }
  addEventListener(name, callback) { this.listeners[name] = callback }
  dispatch(name, extra) { return this.listeners[name]?.({ target: this, preventDefault() {}, stopPropagation() {}, ...extra }) }
  focus() { this.ownerDocument.activeElement = this }
}

function render(options) {
  const doc = { createElement: (tag) => new FakeElement(doc, tag), getElementById: () => null }
  doc.head = doc.createElement('head')
  const root = doc.createElement('main')
  const dispose = mount(root, options)
  const descend = (node) => node.children.flatMap((child) => [child, ...descend(child)])
  const all = (className) => descend(root).filter((node) => node.className.split(' ').includes(className))
  const get = (className) => all(className)[0]
  const field = (key) => descend(root).find((node) => node.dataset.focusKey === key)
  const click = (key) => field(key).dispatch('click')
  const filter = (value) => { field('search').value = value; field('search').dispatch('input') }
  return { doc, root, all, get, dispose, field, click, filter }
}

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+cJYQAAAAASUVORK5CYII='
const webp = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'
const svg = (xml) => `data:image/svg+xml;base64,${Buffer.from(xml).toString('base64')}`
const icon = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 4h11"/></svg>')

test('mixes real previews from the seven collections and does not confuse materials with components', () => {
  const items = [
    { type: 'icon', id: 'none', zh: '无图片' },
    { type: 'icon', id: 'power', zh: '电源', preview: icon, offline: true },
    { type: 'icon', id: 'alarm', zh: '闹钟', preview: icon },
    { type: 'material', category: 'components', id: 'vase', alt: '玻璃花瓶', preview: webp },
    { type: 'photo', id: 'hotel-01', alt: '民宿', preview: webp },
    { type: 'embedded-style', id: 'industrial', zh: '工控暗钢', preview: png },
    { type: 'font', id: 'han', zh: '思源黑体', preview: png },
    { type: 'motion', id: 'like', zh: '果冻点赞', preview: webp },
    { type: 'frame', id: 'sidebar', name: '左侧栏入口', preview: png },
  ]
  const { all, get, click, field } = render({ items, pageSize: 7 })
  assert.equal(ASSET_CATEGORIES.length, 7)
  assert.equal(get('dsa-results-label').textContent, '共 9 项')
  assert.equal(new Set(all('dsa-pill').map((node) => node.textContent)).size, 7)
  assert.equal(all('dsa-thumb-image').length, 7)
  assert.equal(field('preview-power').children[0].children[0].src, icon)
  assert.equal(field('preview-alarm'), undefined)
  assert.equal(field('preview-none'), undefined)
  click('category-materials')
  assert.equal(get('dsa-card-title').textContent, '玻璃花瓶')
  assert.equal(field('category-materials').attributes['aria-pressed'], 'true')
  assert.equal(get('dsa-thumb-image').src, webp)
  click('category-components')
  assert.deepEqual(all('dsa-card-title').map((node) => node.textContent), ['果冻点赞'])
  click('category-photos')
  assert.equal(get('dsa-offline-mark').textContent, 'AI 示意图')
  assert.match(field('preview-hotel-01').attributes['aria-label'], /AI 示意图/)
  click('preview-hotel-01')
  assert.equal(get('dsa-dialog-preview').children[0].src, webp)
  assert.match(get('dsa-dialog-preview').children[0].alt, /AI 示意图/)
  assert.match(get('dsa-dialog').textContent, /AI 生成/)
})

test('search respects Chinese composition, localized terms, palettes, licensing, and reset without replacing the input', () => {
  const items = [
    { type: 'material', id: 'object', look: '孔雀羽纹', alt: '花瓶', fits: [['花店', '礼物']], hex: ['#8b7f55'], license: 'CC0-1.0' },
    { type: 'style', id: 'white', raw: { zh: '极简白', dzh: '细线', nzh: '大标题字距', c: { bg: '#fff', text: '#101820', line: 'url(external)' } } },
    { type: 'photo', id: 'scene', theme: 'hotel', alt: '山村客房', keywords: ['雾气'], license: 'NOT_DECLARED_IN_UPSTREAM_INDEX' },
    { type: 'font', id: 'mono', nzh: '正文、标题都合适', zh: '等宽体', offline: true, license: { name: 'OFL-1.1' } },
  ]
  const { all, field, click, filter, get, doc } = render({ items })
  const input = field('search')
  input.focus()
  input.dispatch('compositionstart')
  filter('花店 羽纹')
  assert.equal(all('dsa-card').length, 4)
  input.dispatch('compositionend')
  assert.equal(get('dsa-card-title').textContent, '花瓶')
  filter('孔雀 #8B7F55')
  assert.equal(get('dsa-card-title').textContent, '花瓶')
  filter('酒店 雾气')
  assert.equal(get('dsa-card-title').textContent, '山村客房')
  field('license-filter').value = 'known'
  field('license-filter').dispatch('change')
  assert.equal(all('dsa-card').length, 0)
  assert.equal(field('search'), input)
  click('clear-filters')
  assert.equal(input.value, '')
  assert.equal(doc.activeElement, input)
  assert.equal(all('dsa-card').length, 4)
  filter('细线 字距 #FFF')
  assert.equal(get('dsa-card-title').textContent, '极简白')
  click('preview-white')
  assert.equal(all('dsa-color').length, 2)
  assert.match(get('dsa-dialog').textContent, /大标题字距/)
  click('modal-close')
  filter('')
  field('offline-filter').checked = true
  field('offline-filter').dispatch('change')
  assert.deepEqual(all('dsa-card-title').map((node) => node.textContent), ['等宽体'])
})

test('rejects nonlocal, invalid and active previews; preserves plain text when an image fails to decode', () => {
  const invalid = [
    'https://images.invalid/file.png', 'file:///images/photo.jpg', 'javascript:alert(1)',
    'data:image/webp;base64,AAAA', 'data:image/png;base64,' + 'A'.repeat(2_000_000),
    '<svg/>', svg('<svg><path onload="alert()"/></svg>'), svg('<svg><script>alert()</script></svg>'),
    svg('<svg><image href="https://images.invalid/photo.jpg"/></svg>'), svg('<svg><path fill="url(#bg)"/></svg>'),
  ]
  const items = invalid.map((preview, i) => ({ id: `bad-${i}`, title: '<b>原文</b>', preview }))
  items.push({ id: 'decoding', type: 'icon', zh: '电源', preview: icon })
  const { all, field, click, get } = render({ items })
  assert.equal(all('dsa-thumb-image').length, 1)
  get('dsa-thumb-image').dispatch('error')
  assert.equal(all('dsa-thumb-image').length, 0)
  assert.match(field('preview-decoding').textContent, /仅供参考/)
  click('preview-bad-1')
  assert.equal(get('dsa-dialog-preview'), undefined)
  assert.equal(get('dsa-dialog-title').textContent, '<b>原文</b>')
  assert.match(get('dsa-dialog').textContent, /仅供参考/)
  assert.doesNotMatch(source, /\.innerHTML|\.outerHTML|insertAdjacentHTML|\bfetch\(/)
})

test('keeps paging and focus in sync with previous/next preview, keyboard and system back; cleanup is idempotent', () => {
  const items = ['甲', '乙', '丙'].map((title) => ({ title, id: title }))
  let back, unregisters = 0
  const { click, field, dispose, root, get, doc } = render({ items, pageSize: 1, registerSystemBackHandler(fn) { back = fn; return () => { unregisters++ } } })
  assert.equal(back(), false)
  assert.equal(field('page-prev').disabled, true)
  click('page-next')
  click('preview-乙')
  assert.equal(get('dsa-shell').inert, true)
  assert.equal(doc.activeElement, field('modal-close'))
  get('dsa-dialog').dispatch('keydown', { key: 'ArrowLeft' })
  assert.equal(get('dsa-dialog-title').textContent, '甲')
  assert.equal(field('modal-prev').disabled, true)
  click('modal-next')
  click('modal-next')
  assert.equal(field('modal-next').disabled, true)
  assert.equal(back(), true)
  assert.equal(back(), false)
  assert.equal(get('dsa-shell').inert, false)
  assert.equal(field('page-next').disabled, true)
  assert.equal(doc.activeElement, field('preview-丙'))
  click('preview-丙')
  get('dsa-dialog').dispatch('keydown', { key: 'Escape' })
  assert.equal(get('dsa-dialog'), undefined)
  dispose()
  dispose()
  assert.equal(unregisters, 1)
  assert.equal(root.children.length, 0)
})

test('actions send only on click using the original record, report failures and ignore late responses after navigation', async () => {
  const items = [{ id: 'A', title: '图一', preview: webp }, { id: 'B', title: '图二' }]
  const sent = []
  let resolve
  const { click, get, field } = render({ items, callbacks: { onAddToChat(item) { sent.push(item); return new Promise((done) => { resolve = done }) } } })
  click('preview-A')
  assert.equal(sent.length, 0)
  assert.match(get('dsa-dialog').textContent, /不附带图片/)
  assert.equal(field('action-reference'), undefined)
  const request = click('action-conversation')
  click('action-conversation')
  assert.equal(field('action-conversation').disabled, true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0], items[0])
  click('modal-next')
  resolve({ accepted: true })
  await request
  assert.equal(get('dsa-action-status').textContent, '')
  const failed = click('action-conversation')
  resolve({ accepted: false })
  await failed
  assert.equal(get('dsa-action-status').dataset.kind, 'error')
  assert.equal(field('action-conversation').disabled, false)
  const accepted = click('action-conversation')
  resolve({ accepted: true })
  await accepted
  assert.match(get('dsa-action-status').textContent, /已发送素材说明/)
})

test('renders loading, retryable failure, empty and disabled states, unsubscribes and ignores late snapshots', async () => {
  let update, unsubscribed = false
  const items = [{ id: 'foo', title: '示例' }]
  const { click, field, get, root, dispose } = render({
    getState: () => ({ status: 'loading' }),
    subscribe(fn) { update = fn; return { unsubscribe() { unsubscribed = true } } },
    onRetry: async () => ({ items }),
    onAddToConversation() { assert.fail('disabled callbacks must not run') },
    actionsDisabled: true,
  })
  assert.equal(get('dsa').attributes['aria-busy'], 'true')
  update({ items: [] })
  assert.match(get('dsa-empty').textContent, /还没有素材/)
  update({ error: new Error('读取失败') })
  assert.match(get('dsa-error').textContent, /读取失败/)
  await click('retry')
  assert.equal(get('dsa').attributes['aria-busy'], 'false')
  click('preview-foo')
  assert.equal(field('action-conversation').disabled, true)
  await click('action-conversation')
  assert.match(get('dsa-dialog').textContent, /只能查看/)
  dispose()
  update({ items })
  assert.equal(root.children.length, 0)
  assert.equal(unsubscribed, true)
  const disabled = render({ items, disabled: true })
  for (const name of ['search', 'category-all', 'sort', 'offline-filter', 'license-filter', 'preview-foo']) assert.equal(disabled.field(name).disabled, true)
})
