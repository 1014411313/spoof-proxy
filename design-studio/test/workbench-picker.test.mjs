import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { createPicker } from '../src/ui/studio-picker.mjs'
import { DEFAULT_PICKER_BRIDGE, packageWorkspacePreview, validateIframeMessage } from '../src/preview-runtime/index.mjs'

const origin = 'https://preview.invalid'
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

function emitter() {
  const listeners = new Map()
  return {
    addEventListener(name, fn) { listeners.set(name, fn) },
    removeEventListener(name, fn) { if (listeners.get(name) === fn) listeners.delete(name) },
    emit(name, data) { listeners.get(name)?.(data) },
    listens(name) { return listeners.has(name) },
  }
}

function element(localName, id, left, top, width, height, text = '') {
  const attributes = new Map()
  const el = {
    ...emitter(), localName, nodeType: 1, id, tagName: localName.toUpperCase(), textContent: text, children: [], classList: [],
    namespaceURI: 'http://www.w3.org/1999/xhtml', get childNodes() { return this.children },
    setAttribute(key, value) { attributes.set(key, value) },
    getAttribute(key) { return attributes.get(key) ?? null },
    removeAttribute(key) { attributes.delete(key) },
    style: { setProperty(name, value) { attributes.set('style', `${attributes.get('style') || ''}${name}:${value};`) } },
    closest(query) { return query === '*' ? this : null },
    append(...children) { for (const child of children) { child.parentElement = this; this.children.push(child) } },
    replaceChildren(...children) { this.children = []; this.append(...children) },
    remove() { this.parentElement.children = this.parentElement.children.filter(node => node !== this) },
    contains(node) { return node === this || this.children.some(child => child.contains(node)) },
    attachShadow() { this.shadow = element('shadow'); return this.shadow },
    scrollIntoView() { this.revealed = true },
    getBoundingClientRect: () => ({ left, top, width, height }),
  }
  return el
}

function all(node) {
  return node.children.flatMap(child => [child, ...all(child)])
}

function setup() {
  const events = [], legacy = [], notices = [], actions = [], outbound = [], inbound = []
  const html = element('html'), body = element('body', 'page', 0, -50, 360, 900)
  const row = element('div', 'row', 6, 12, 320, 100)
  const first = element('span', 'first', 10, 24, 80, 34, '账单')
  const image = element('img', 'picture', 125, 24, 32, 32)
  const last = element('button', 'last', 215, 24, 96, 44, '完成')
  first.setAttribute('style', 'color:red;')
  image.setAttribute('src', 'old.png')
  row.append(first, image, last)
  body.append(row); html.append(body)
  body.querySelectorAll = () => all(body)
  const document = {
    body, documentElement: html, readyState: 'loading', createElement: name => element(name), createElementNS: (_, name) => element(name),
    querySelectorAll: selector => all(html).filter(el => el.id && '#' + el.id === selector),
  }
  const root = element('div'), host = emitter(), frame = emitter(), state = { requestId: 'r1', frame }
  root.ownerDocument = { defaultView: host, createElement: document.createElement }
  const window = {
    ...emitter(), __AICODE_PREVIEW_CONFIG__: { requestId: 'r1' }, location: { ancestorOrigins: [origin] },
    innerWidth: 360, innerHeight: 640, scrollX: 0, scrollY: 50, setTimeout() {}, clearTimeout() {}, requestAnimationFrame: fn => fn(),
    getComputedStyle: () => ({ getPropertyValue: name => name === 'color' ? 'rgb(20, 30, 40)' : '',
      visibility: 'visible', opacity: '1', color: 'rgb(20, 30, 40)', backgroundColor: 'rgb(255, 255, 255)' }),
  }
  const parent = window.parent = { postMessage(value, to) {
    assert.equal(to, origin)
    const data = structuredClone(value)
    if (data.channel === 'aicode-design-studio') legacy.push(data)
    else inbound.push(data)
    host.emit('message', { source: frame.contentWindow, origin: 'null', data })
  } }
  frame.contentWindow = { postMessage(data, to) {
    assert.equal(to, '*')
    outbound.push(data)
    window.emit('message', { source: parent, origin, data: structuredClone(data) })
  } }
  runInNewContext(DEFAULT_PICKER_BRIDGE, { window, document })
  const picker = createPicker({ root, getFrame: () => state.frame, getRequestId: () => state.requestId, getZoom: () => 0.6,
    onAction: key => actions.push(key), onSelection: value => events.push(value), onNotice: text => notices.push(text),
    onReplace: src => actions.push({ src, target: events.at(-1).items[0].selector }) })
  function click(target) {
    window.emit('click', { target, clientX: 15, clientY: 28, preventDefault() {}, stopPropagation() {} })
  }
  function drag(x, y, ex, ey, end = 'pointerup') {
    const emit = (name, clientX, clientY) => window.emit(name, { pointerId: 10, button: 0, clientX, clientY, preventDefault() {} })
    emit('pointerdown', x, y); emit('pointermove', ex, ey); emit(end, ex, ey)
  }
  function find(label) {
    const node = all(root).find(el => el.textContent === label || el.className === label)
    assert.ok(node, 'missing ' + label)
    return node
  }
  const tap = label => find(label).emit('click')
  const shapes = () => html.children.find(child => child.shadow)?.shadow.children[0]?.children || []
  return { picker, root, first, image, row, body, last, state, events, notices, actions, legacy, outbound, inbound,
    window, frame, host, parent, shapes, click, drag, find, tap, current: () => events.at(-1) }
}

test('默认可操作，点选回传文档坐标及样式，原事件保留视口坐标，层级可来回切换', () => {
  const { picker, click, first, root, current, shapes, legacy, tap, find, actions } = setup()
  click(first)
  assert.equal(current(), undefined)
  assert.equal(root.hidden, true)
  assert.equal(picker.mode('unknown'), false)
  assert.equal(picker.mode('pick'), true)
  click(first)
  assert.deepEqual(current().items[0], { tag: 'span', selector: '#first', text: '账单', editableText: true,
    rect: { x: 10, y: 74, width: 80, height: 34 }, styles: { color: 'rgb(20, 30, 40)' } })
  assert.equal(legacy[0].type, 'element:select')
  assert.equal(legacy[0].payload.rect.y, 24)
  assert.equal(validateIframeMessage(legacy[0]).ok, true)
  assert.equal(shapes().filter(el => el.getAttribute('stroke') === '#1760df').length, 5)
  tap('dsp-head dsp-fill')
  find('2. 容器').parentElement.emit('click')
  assert.equal(current().items[0].selector, '#row')
  find('3. 当前页面').parentElement.emit('click')
  assert.equal(current().items[0].selector, '#page')
  find('1. 文字 · 账单').parentElement.emit('click')
  assert.equal(current().items[0].selector, '#first')
  for (const label of ['属性', '交给 AI', '更多', '素材', '修改范围', '锁定', '局部方案', '图层']) tap(label)
  assert.deepEqual(actions, ['properties', 'compose', 'assets', 'scope', 'lock', 'variants', 'layers'])
  tap('取消')
  assert.deepEqual(current(), { items: [], region: null, notes: '' })
  assert.equal(root.hidden, true)
  assert.equal(shapes().length, 0)
})

test('从测距切回点选后，普通元素短触无需合成 click，滑动、长按和取消均不提交', () => {
  const { picker, first, drag, window, current, events, legacy } = setup()
  const touch = (name, timeStamp, clientX = 15) => {
    const point = { identifier: 1, clientX, clientY: 26 }
    let prevented = false
    window.emit('touch' + name, {
      target: first, timeStamp, cancelable: true, touches: name === 'end' ? [] : [point], changedTouches: [point],
      preventDefault() { prevented = true }, stopPropagation() {},
    })
    return prevented
  }
  picker.mode('measure'); drag(10, 15, 35, 45)
  picker.clear(); picker.mode('pick')
  const before = events.length
  touch('start', 0); touch('move', 50, 45); touch('end', 100)
  touch('start', 110); touch('end', 1000)
  touch('start', 1100); touch('cancel', 1200); touch('end', 1300)
  assert.equal(events.length, before)
  assert.equal(touch('start', 1400), false)
  assert.equal(touch('end', 1460), true)
  assert.equal(events.length, before + 1)
  assert.equal(current().items[0].selector, '#first')
  assert.deepEqual(legacy.map(message => message.type), ['element:select'])
})

test('多选可定位、再次点按取消，最多保留 24 项，修改回调副本不影响层级', () => {
  const { picker, click, first, body, last, find, tap, current, notices } = setup()
  picker.mode('multi'); click(first); click(last)
  assert.equal(current().items.length, 2)
  current().items[0].selector = '#changed'
  tap('dsp-head dsp-fill')
  find('1. 文字 · 账单').parentElement.emit('click')
  assert.equal(first.revealed, true)
  assert.equal(current().items[0].selector, '#first')
  click(first)
  assert.deepEqual(current().items.map(el => el.selector), ['#last'])
  click(last)
  assert.deepEqual(current().items, [])
  for (let i = 0; i < 25; i++) {
    const node = element('span', `item${i}`, 0, 15 * i, 20, 10)
    body.append(node); click(node)
  }
  assert.equal(current().items.length, 24)
  assert.match(notices.at(-1), /24/)
})

test('仅触摸事件也能实时框选，同模式同步不打断，松手只提交一次', () => {
  const { picker, window, shapes, current, legacy } = setup()
  picker.mode('box')
  const touch = (name, x, y) => {
    const point = { identifier: 0, clientX: x, clientY: y }
    window.emit('touch' + name, { touches: name === 'end' ? [] : [point], changedTouches: [point], cancelable: true, preventDefault() {} })
  }
  touch('start', 190, 80); touch('move', 5, 20)
  assert.ok(shapes().some(el => el.getAttribute('stroke-dasharray') === '6 4'))
  picker.sync()
  touch('end', 5, 20)
  assert.deepEqual(current().region, { x: 5, y: 70, width: 185, height: 60 })
  touch('start', 30, 40); touch('cancel', 10, 10); touch('end', 10, 10)
  assert.equal(legacy.length, 1)
})

test('框选重复同步不取消指针拖动，切换操作模式会取消', () => {
  const { picker, window, legacy } = setup()
  picker.mode('box')
  const fire = (name, x) => window.emit(name, { pointerId: 1, button: 0, clientX: x, clientY: x, preventDefault() {} })
  fire('pointerdown', 10); picker.sync(); fire('pointerup', 90)
  assert.equal(legacy.length, 1)
  fire('pointerdown', 10); picker.mode('operate'); fire('pointerup', 90)
  assert.equal(legacy.length, 1)
})

test('逆向框选按完整包围判断，不重复包含后代；空白框仍保留真实区域；取消手势不提交', () => {
  const { picker, drag, current, shapes, legacy, notices } = setup()
  picker.mode('box')
  drag(190, 80, 5, 20, 'pointercancel')
  assert.equal(current(), undefined)
  drag(190, 80, 5, 20)
  assert.deepEqual(current().items.map(item => item.selector), ['#first', '#picture'])
  assert.deepEqual(current().region, { x: 5, y: 70, width: 185, height: 60 })
  assert.ok(shapes().some(el => el.getAttribute('stroke-dasharray') === '6 4'))
  assert.equal(legacy[0].type, 'region:select')
  assert.equal(validateIframeMessage(legacy[0]).ok, true)
  drag(0, 0, 355, 120)
  assert.deepEqual(current().items.map(item => item.selector), ['#row'])
  drag(10, 140, 50, 160)
  assert.deepEqual(current(), { items: [], region: { x: 10, y: 190, width: 40, height: 20 }, notes: '' })
  drag(1, 2, 1, 2)
  assert.match(notices.at(-1), /拖动/)
})

test('圈、箭头、纯文字、撤回、取色、双点与拖动测距；操作模式不再提交手势', () => {
  const { picker, click, first, drag, current, tap, find, notices, shapes } = setup()
  picker.mode('mark'); drag(2, 3, 20, 30)
  assert.match(current().notes, /圈注 \(2,53\)/)
  assert.ok(shapes().some(el => el.localName === 'ellipse'))
  tap('箭头'); drag(30, 40, 0, 0)
  assert.match(current().notes, /箭头/)
  tap('文字'); drag(50, 60, 50, 60)
  assert.match(notices.at(-1), /请先输入/)
  const input = find('dsp-entry')
  input.value = '<b>检查这里</b>'; input.emit('input'); drag(50, 60, 50, 60)
  assert.match(current().notes, /文字\(50,110\)：<b>检查这里<\/b>/)
  assert.ok(shapes().some(el => el.textContent === input.value && !el.children.length))
  tap('撤回'); assert.doesNotMatch(current().notes, /检查这里/)
  picker.clear(); picker.mode('color'); click(first)
  assert.match(current().notes, /背景 #FFFFFF · 文字 #141E28/)
  picker.mode('measure'); drag(0, 0, 0, 0)
  assert.match(notices.at(-1), /终点/)
  drag(3, 4, 3, 4); assert.match(current().notes, /测距 5px/)
  drag(0, 0, 30, 40); assert.match(current().notes, /测距 50px/)
  const saved = current()
  picker.mode('operate'); click(first); drag(5, 8, 10, 20)
  assert.equal(current(), saved)
})

test('设备选中按主画布重新读取坐标和样式，仅打开对应选择器一次，缺失和迟到回包不抢焦点', () => {
  const { picker, current, first, click, actions, notices, frame, host, inbound } = setup()
  assert.equal(picker.chooseLayer('#first', true), false)
  picker.mode('pick')
  assert.equal(picker.chooseLayer('#first', true), true)
  assert.equal(first.revealed, true)
  assert.equal(current().items[0].rect.y, 74)
  assert.equal(current().items[0].styles.color, 'rgb(20, 30, 40)')
  assert.deepEqual(actions, ['properties'])
  const previous = inbound.at(-1)
  click(first)
  picker.chooseLayer('#missing', true)
  assert.match(notices.at(-1), /唯一/)
  frame.contentWindow.postMessage = () => {}
  picker.chooseLayer('#first', true)
  host.emit('message', { source: frame.contentWindow, origin: 'null', data: previous })
  assert.equal(picker.cancelPending(), true)
  assert.deepEqual(actions, ['properties'])
})

test('素材先选时只接受有效位图和普通图片，取消、切换工具或重载均丢弃待替换项', () => {
  const { picker, actions, tap, click, first, image, notices, frame } = setup()
  assert.equal(picker.pickImage(png), false)
  picker.mode('pick')
  assert.equal(picker.pickImage('data:image/png;base64,AAAA'), false)
  assert.equal(picker.pickImage(png), true)
  click(first)
  assert.match(notices.at(-1), /普通图片/)
  tap('取消替换'); click(image)
  picker.pickImage(png); picker.mode('multi'); click(image)
  picker.mode('pick'); picker.pickImage(png); frame.emit('load'); click(image)
  assert.deepEqual(actions, [])
  picker.pickImage(png); click(image); click(image)
  assert.deepEqual(actions, [{ src: png, target: '#picture' }])
  assert.equal(image.getAttribute('src'), 'old.png')
})

test('临时预览只接受安全样式、叶子文字与校验后的位图，整份覆盖且逐元素还原', () => {
  const { picker, first, image, row, notices, outbound } = setup()
  const before = outbound.length
  for (const input of [{ styles: { background: 'red' } }, { styles: { position: 'fixed' } }, { styles: { color: 'url(z)' } },
    { styles: { color: 'red;display:none' } }, { text: '\u0000内容' }, { text: 'a'.repeat(2049) }, { src: 'data:image/png;base64,AAAA' },
    { src: 'https://preview.invalid/icon' }, { onclick: 'go' }]) assert.equal(picker.preview('#first', input), false)
  assert.equal(picker.preview('body > *', { text: '替换' }), false)
  assert.equal(outbound.length, before)
  picker.preview('#row', { text: '覆盖' })
  assert.match(notices.at(-1), /无法安全预览/)
  assert.equal(row.children.length, 3)
  assert.equal(picker.preview('#first', { text: '改成<b>文本</b>', styles: { 'font-size': '21', color: '#000' } }), true)
  assert.equal(first.textContent, '改成<b>文本</b>')
  assert.match(first.getAttribute('style'), /font-size:21px/)
  picker.preview('#picture', { src: png })
  assert.equal(image.getAttribute('src'), png)
  picker.preview('#first', { styles: { opacity: '0.5' } })
  assert.equal(first.textContent, '账单')
  assert.equal(first.getAttribute('style'), 'color:red;opacity:0.5;')
  assert.equal(image.getAttribute('src'), png)
  picker.reset()
  assert.equal(first.getAttribute('style'), 'color:red;')
  assert.equal(image.getAttribute('src'), 'old.png')
  assert.equal(image.getAttribute('style'), null)
  picker.preview('#first', { text: '改动' }); picker.clear()
  assert.equal(first.textContent, '账单')
})

test('四种定位色与文字标签、缺失目标回退到矩形，拒绝越界值', () => {
  const { picker, shapes, first } = setup()
  for (const [tone, color, label] of [['good', '#087947', '已修改'], ['active', '#b64a06', '修改中'], ['error', '#c12640', '问题'], ['reference', '#7e35bb', '参考']]) {
    assert.equal(picker.highlight([{ selector: '#first' }], tone), true)
    assert.equal(first.revealed, true)
    assert.ok(shapes().some(el => el.getAttribute('stroke') === color))
    assert.ok(shapes().some(el => el.textContent === `${label} 1`))
  }
  assert.equal(picker.highlight([{ selector: '#first' }, { selector: '#missing', rect: { x: 9, y: 57, width: 20, height: 30 } }]), true)
  assert.ok(shapes().some(el => el.getAttribute('y') === 7))
  assert.equal(picker.highlight(Array(25).fill({ selector: '#first' })), false)
  assert.equal(picker.highlight([{ selector: '#first' }], '__proto__'), false)
  assert.equal(picker.highlight([{ rect: { x: 0, y: 1, width: Infinity, height: 10 } }]), false)
  assert.equal(picker.highlight([]), true)
  assert.equal(shapes().length, 0)
})

test('双向校验窗口、来源、频道、版本、请求、过时回包和载荷，换页重绑，销毁后不再接收', () => {
  const { picker, click, first, host, window, frame, parent, inbound, outbound, events, state, root } = setup()
  picker.mode('pick'); click(first)
  const data = inbound[0]
  const send = (changes, extra) => host.emit('message', { source: frame.contentWindow, origin: 'null', data: { ...data, ...changes }, ...extra })
  send({}, { origin }); send({}, { source: {} }); send({ channel: 'wrong' }); send({ version: 2 }); send({ epoch: 55 }); send({ requestId: 'old' }); send({ extra: true })
  for (const patch of [{ notes: 'x'.repeat(1025) }, { items: Array(25).fill(data.payload.items[0]) },
    { items: [{ ...data.payload.items[0], selector: '*' }] }, { items: [{ ...data.payload.items[0], styles: { color: 'url(remote)' } }] },
    { focus: 3 }, { layers: [] }, { region: { x: -2, y: 5, width: -1, height: 6 } }]) send({ payload: { ...data.payload, ...patch } })
  assert.equal(events.length, 1)
  const command = { ...outbound.at(-1), type: 'preview', payload: { selector: '#first', changes: { text: '不应出现' } } }
  const post = (changes, extra) => window.emit('message', { source: parent, origin, data: { ...command, ...changes }, ...extra })
  post({}, { origin: 'null' }); post({}, { source: {} }); post({ channel: 'wrong' }); post({ version: 2 }); post({ epoch: 0 }); post({ requestId: 'wrong' })
  post({ payload: { selector: '#first', changes: { text: '错误', styles: { color: 'url(x)' } } } })
  assert.equal(first.textContent, '账单')
  picker.clear(); send({}); post({})
  assert.equal(first.textContent, '账单')
  assert.equal(events.length, 2)
  state.requestId = 'r2'
  assert.equal(picker.preview('#first', { text: '已过时' }), false)
  state.frame = { ...emitter(), contentWindow: { postMessage(value) { outbound.push(value) } } }
  picker.sync(); send({})
  assert.equal(frame.listens('load'), false)
  assert.equal(outbound.at(-1).requestId, 'r2')
  assert.equal(events.length, 2)
  picker.destroy()
  assert.equal(state.frame.listens('load'), false)
  assert.equal(host.listens('message'), false)
  assert.equal(root.children.length, 0)
  assert.equal(picker.mode('multi'), false)
  assert.equal(picker.reset(), false)
})

test('真实预览保留可精确剥离的唯一桥，项目脚本不进入沙盒', async () => {
  const { srcdoc, sandbox } = await packageWorkspacePreview({ root: '/workspace', entry: 'index.html', requestId: 'picker', html: '<main>内容</main><script>untrustedApp()</script>' })
  assert.equal(sandbox, 'allow-scripts')
  assert.equal(srcdoc.split(DEFAULT_PICKER_BRIDGE).length, 2)
  assert.doesNotMatch(srcdoc, /untrustedApp/)
  assert.doesNotMatch(DEFAULT_PICKER_BRIDGE, /<\/script|<!--|\.innerHTML\s*=/i)
})
