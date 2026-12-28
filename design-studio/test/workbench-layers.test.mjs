import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { DEFAULT_PICKER_BRIDGE } from '../src/preview-runtime/index.mjs'
import { openLayers } from '../src/ui/studio-layers.mjs'
import { createPicker } from '../src/ui/studio-picker.mjs'

function events() {
  const callbacks = new Map()
  return {
    addEventListener: (name, fn) => callbacks.set(name, fn),
    removeEventListener: name => callbacks.delete(name),
    emit: (name, value) => callbacks.get(name)?.(value),
  }
}

function element(localName, id = '', textContent = '') {
  const attrs = new Map()
  return {
    ...events(), localName, tagName: localName.toUpperCase(), nodeType: 1, id, textContent, children: [],
    namespaceURI: 'http://www.w3.org/1999/xhtml', get childNodes() { return this.children }, get firstChild() { return this.children[0] },
    getAttribute: key => key === 'id' ? id : attrs.get(key) ?? null,
    hasAttribute: key => attrs.has(key), setAttribute: (key, value) => attrs.set(key, value),
    append(...nodes) { for (const node of nodes) { node.parentElement = this; this.children.push(node) } },
    replaceChildren(...nodes) { this.children = []; this.append(...nodes) },
    contains(node) { return this === node || this.children.some(child => child.contains(node)) },
    closest() { return this.hasAttribute('hidden') ? this : null },
    style: { setProperty() {} }, attachShadow() { return this.shadow = element('shadow') },
    scrollIntoView(opts) { this.scroll = opts },
    getBoundingClientRect: () => ({ left: 20, top: 34, width: 120, height: 44 }),
  }
}

function panel({ state = {}, body = element('body'), inert = true, ready = true, count } = {}) {
  const root = element('html'), host = element('div'), messages = [], choices = []
  root.append(body)
  const index = new Map()
  function visit(node, path) {
    index.set(path, [node])
    if (node.id) index.set('#' + node.id, [...(index.get('#' + node.id) || []), node])
    const counts = new Map()
    for (const child of node.children) {
      const tag = child.localName, n = (counts.get(tag) || 0) + 1
      counts.set(tag, n)
      visit(child, `${path} > ${tag}:nth-of-type(${n})`)
    }
  }
  visit(body, 'body')
  root.querySelector = key => index.get(key)?.[0]
  root.querySelectorAll = key => key === '*' ? { length: count ?? index.size } : index.get(key) || []
  host.ownerDocument = { createElement: tag => inert && tag === 'template'
    ? { content: { ownerDocument: { createElement: () => root } } } : element(tag) }
  const current = { source: { id: 'screen', url: '/w/index.html' }, html: '<body></body>', workspace: '/w', contextKey: 'c',
    sessionId: 's', interactive: true, ...state }
  let close
  openLayers({
    sheet(title, cleanup) { assert.equal(title, '图层'); close = cleanup; return host },
    state: () => current, close: () => { messages.push('关闭'); close() }, notice: text => messages.push(text),
    chooseLayer(selector) { choices.push(selector); return ready },
  })
  const nodes = host.children.find(node => node.localName === 'section').children
  return { buttons: nodes.filter(node => node.localName === 'button'), input: nodes.find(node => node.localName === 'input'),
    status: () => nodes.map(node => node.textContent).join(' '), current, choices, messages, close }
}

test('图层只取隔离正文，略去脚本和隐藏子树；重名元素依据原始同类序号定位，选中和筛选都有文字反馈', () => {
  const body = element('body'), hidden = element('button', 'dup', '隐藏按钮'), section = element('section', 'group')
  hidden.setAttribute('hidden', '')
  hidden.append(element('span', '', '隐藏内容'))
  section.append(hidden, element('script', '', '脚本'), element('button', 'dup', '<img src=x>'), element('h1', 'title', '账单'))
  body.append(section)
  const { input, buttons, status, choices, messages } = panel({ body, state: { items: [{ selector: '#title' }] } })
  assert.equal(buttons.length, 3)
  assert.equal(buttons[2].getAttribute('aria-pressed'), 'true')
  assert.equal(buttons[2].children.at(-1).textContent, '已选')
  assert.equal(buttons[1].children[1].textContent, '2. 按钮 · <img src=x>')
  input.value = '隐藏'; input.emit('input'); assert.match(status(), /没有匹配/)
  input.value = '按钮'; input.emit('input'); assert.deepEqual(buttons.map(b => b.hidden), [true, false, true])
  buttons[1].emit('click'); buttons[1].emit('click')
  assert.deepEqual(choices, ['body > section:nth-of-type(1) > button:nth-of-type(2)'])
  assert.deepEqual(messages, ['关闭'])
})

test('未打开、未就绪、空页、隔离失败和超限均安全降级；静态模式不可选', () => {
  assert.match(panel({ state: { source: null } }).status(), /请先打开/)
  assert.match(panel({ state: { html: '' } }).status(), /等待安全预览/)
  assert.match(panel().status(), /没有可列出/)
  for (const options of [{ inert: false }, { count: 12001 }, { state: { html: '字'.repeat(700000) } }]) {
    assert.match(panel(options).status(), /无法隔离解析/)
  }
  const body = element('body')
  for (let i = 0; i < 161; i++) body.append(element('p'))
  const { buttons, choices, status } = panel({ body, state: { interactive: false } })
  assert.match(status(), /不能点选.*前 160 个/)
  assert.equal(buttons.length, 160)
  assert.ok(buttons.every(node => node.disabled))
  buttons[0].emit('click'); assert.deepEqual(choices, [])
})

test('图层面板拒绝过期页面、会话和关闭后的点击；预览未就绪保留当前面板', () => {
  const body = element('body'); body.append(element('div', 'item'))
  for (const key of ['html', 'workspace', 'sessionId', 'contextKey', 'source', 'interactive']) {
    const { buttons, current, choices, messages } = panel({ body })
    current[key] = 'changed'; buttons[0].emit('click')
    assert.deepEqual(choices, []); assert.match(messages[0], /重新打开/)
  }
  const { buttons, close, choices, messages } = panel({ body, ready: false })
  buttons[0].emit('click'); close(); buttons[0].emit('click')
  assert.deepEqual(choices, ['#item']); assert.match(messages[0], /未就绪/)
})

function bridge() {
  const origin = 'https://preview.invalid', host = events(), frame = events(), outbound = [], replies = [], changes = [], notices = []
  const html = element('html'), body = element('body', 'page'), card = element('div', 'card'), button = element('button', 'go', '提交')
  html.append(body); body.append(card); card.append(button)
  const document = {
    documentElement: html, body, readyState: 'loading', createElement: name => element(name), createElementNS: (_, tag) => element(tag),
    querySelectorAll: key => key === '.dup' ? [button, card] : [body, card, button].filter(el => '#' + el.id === key),
  }
  const parent = { postMessage(value, target) {
    assert.equal(target, origin)
    const data = structuredClone(value); replies.push(data)
    host.emit('message', { data, origin: 'null', source: frame.contentWindow })
  } }
  const window = { ...events(), __AICODE_PREVIEW_CONFIG__: { requestId: 'r' }, location: { ancestorOrigins: [origin] },
    innerWidth: 360, innerHeight: 800, scrollY: 180, parent,
    getComputedStyle: node => ({ visibility: 'visible', opacity: '1', ...node.style, getPropertyValue: () => '' }) }
  function send(data, extra = {}) { window.emit('message', { source: parent, origin, data, ...extra }) }
  frame.contentWindow = { postMessage(data) { outbound.push(data); send(structuredClone(data)) } }
  runInNewContext(DEFAULT_PICKER_BRIDGE, { window, document })
  const root = element('div'), state = { requestId: 'r' }
  root.ownerDocument = { defaultView: host, createElement: document.createElement }
  const picker = createPicker({ root, getFrame: () => frame, getRequestId: () => state.requestId,
    onSelection: result => changes.push(result), onNotice: message => notices.push(message) })
  return { picker, send, state, card, button, outbound, replies, changes, notices, html }
}

test('图层选择沿用真实受限桥，在画布滚动定位并回传单选、祖先链和文档坐标，不伪造点击事件', () => {
  const { picker, button, outbound, replies, changes, html } = bridge()
  assert.equal(picker.chooseLayer('#go'), false)
  picker.mode('pick')
  assert.equal(picker.chooseLayer('#go'), true)
  assert.deepEqual(outbound.at(-1).payload, { selector: '#go' })
  assert.equal(button.scroll.block, 'center')
  assert.deepEqual(replies.map(msg => msg.type), ['selection'])
  assert.deepEqual(replies[0].payload.layers.map(layer => layer.selector), ['#go', '#card', '#page'])
  assert.deepEqual(changes[0].items, [{ tag: 'button', selector: '#go', text: '提交', editableText: true,
    rect: { x: 20, y: 214, width: 120, height: 44 }, styles: {} }])
  assert.ok(html.children.at(-1).shadow.children[0].children.some(shape => shape.getAttribute('stroke') === '#1760df'))
})

test('错误来源、版本、请求、轮次、模式、选择器和多余载荷都不触发定位', () => {
  const { picker, send, state, button, outbound, replies } = bridge()
  picker.mode('pick')
  const valid = { ...outbound.at(-1), type: 'choose-layer', payload: { selector: '#go' } }
  for (const selector of ['', '*', 'a, #go', 'div[attr]', ':is(#go)', '#go'.repeat(400), 1]) {
    assert.equal(picker.chooseLayer(selector), false); send({ ...valid, payload: { selector } })
  }
  for (const patch of [{ version: 0 }, { channel: 'other' }, { epoch: valid.epoch - 1 }, { requestId: 'old' },
    { extra: true }, { payload: { selector: '#go', text: '改写' } }, { payload: {} }]) send({ ...valid, ...patch })
  send(valid, { source: {} }); send(valid, { origin: 'null' })
  state.requestId = 'new'; assert.equal(picker.chooseLayer('#go'), false); state.requestId = 'r'
  picker.mode('multi'); send({ ...valid, epoch: outbound.at(-1).epoch })
  assert.equal(button.scroll, undefined); assert.deepEqual(replies, [])
})

test('缺失、歧义、不可见和零面积图层仅提示，不能覆盖已选内容', () => {
  const { picker, button, card, changes, notices } = bridge()
  picker.mode('pick'); assert.equal(picker.chooseLayer('#card'), true); assert.deepEqual(notices, [])
  picker.chooseLayer('#absent'); picker.chooseLayer('.dup')
  card.style.opacity = '0'; picker.chooseLayer('#go'); card.style.opacity = '1'
  button.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 40 }); picker.chooseLayer('#go')
  assert.equal(notices.length, 4); assert.ok(notices.every(text => text.includes('未找到')))
  assert.equal(changes.length, 1); assert.equal(changes[0].items[0].selector, '#card')
  assert.equal(button.scroll, undefined)
})
