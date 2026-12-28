import assert from 'node:assert/strict'
import test from 'node:test'
import { createStage } from '../src/ui/studio-stage.mjs'

function element(tag, ownerDocument) {
  const props = new Map(), attrs = new Map(), listeners = new Map()
  return {
    tag, ownerDocument, children: [], hidden: false,
    style: {
      setProperty: (k, v) => props.set(k, v), removeProperty: k => props.delete(k),
      getPropertyValue: k => props.get(k) || '',
    },
    setAttribute(k, v) { attrs.set(k, String(v)) },
    getAttribute(k) { return attrs.get(k) ?? null },
    removeAttribute(k) { attrs.delete(k) },
    toggleAttribute(k, value) { if (value) attrs.set(k, ''); else attrs.delete(k) },
    append(...nodes) { for (const n of nodes) { assert.ok(!n.parent); n.parent = this; this.children.push(n) } },
    contains(node) { return node === this || this.children.some(n => n.contains(node)) },
    get lastElementChild() { return this.children.at(-1) },
    get offsetHeight() {
      if (this.hidden) return 0
      if (attrs.has('data-folded')) return 52
      return Math.min(329, this.parent.clientHeight - 12)
    },
    remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null },
    focus() { ownerDocument.activeElement = this },
    addEventListener(type, fn) { listeners.set(type, fn) },
    removeEventListener(type, fn) { assert.equal(listeners.get(type), fn); listeners.delete(type) },
    emit(type, data = {}) {
      const e = { target: this, pointerId: 7, isPrimary: true, button: 0, detail: 1, ...data,
        preventDefault() { this.prevented = true }, stopPropagation() { this.stopped = true } }
      for (let el = this; el && !e.stopped; el = el.parent) el.listen(type, e)
      return e
    },
    listen(type, e) { listeners.get(type)?.(e) },
    setPointerCapture(id) { this.capture = id },
    hasPointerCapture(id) { return this.capture === id },
    releasePointerCapture(id) { assert.equal(this.capture, id); this.capture = null },
  }
}

function setup(t, w = 393, h = 610, observe = true) {
  const doc = { createElement: tag => element(tag, doc), createElementNS: (_, tag) => element(tag, doc) }
  const host = doc.defaultView = element('window', doc)
  if (observe) host.ResizeObserver = class {
    constructor(fn) { host.resize = fn }
    observe(el) { el.observed = true }
    disconnect() { host.disconnected = true }
  }
  const root = Object.assign(element('div', doc), { clientWidth: w, clientHeight: h })
  const wrap = element('div', doc), shell = element('div', doc), frame = element('iframe', doc)
  frame.hidden = true
  shell.append(frame)
  wrap.append(element('div', doc), shell)
  root.append(wrap)
  const zooms = [], tools = []
  const api = createStage({ root, wrap, tool: id => tools.push(id), onZoom: z => { assert.ok(api); zooms.push(z) } })
  t.after(() => api.destroy())
  const [, style, mat, bar] = root.children, [grip, list] = bar.children
  const prop = name => wrap.style.getPropertyValue(`--stage-${name}`)
  const view = () => {
    const [, x, y, zoom] = /^translate\((.+)px, (.+)px\) scale\((.+)\)$/.exec(prop('view')).map(Number)
    return { x, y, zoom }
  }
  const resize = (w, h) => {
    root.clientWidth = w
    root.clientHeight = h
    if (observe) host.resize()
    else host.emit('resize')
  }
  return { api, root, host, doc, style, wrap, shell, frame, mat, bar, grip, list, zooms, tools, view, prop, resize }
}
const point = (clientX, clientY) => ({ clientX, clientY })
const near = (a, b) => assert.ok(Math.abs(a - b) < .00001, `${a} ≠ ${b}`)

test('初始化只通知最终缩放，不移除或改写 iframe；样式限域且保留四角与滚动', async t => {
  const { api, root, bar, wrap, shell, frame, style, prop, zooms, view } = setup(t)
  api.size(360, 800)
  assert.deepEqual(zooms, [])
  await Promise.resolve()
  assert.deepEqual(zooms, [view().zoom])
  assert.ok(root.observed && bar.observed)
  assert.equal(shell.parent, wrap)
  assert.equal(frame.parent, shell)
  assert.equal(frame.hidden, true)
  assert.equal(prop('w'), '360px')
  assert.equal(prop('h'), '800px')
  assert.equal(prop('ear'), 'block')
  const css = style.textContent
  for (const line of css.trim().split('\n')) assert.match(line.trim(), /^(?:\.ds-studio \.ds-stage|@media|})/)
  assert.match(css, /#frame-wrap > \.iframe-shell \{[^}]*height:100%;[^}]*min-height:0;[^}]*border-radius:0;/)
  assert.match(css, /\.ds-stage-list \{[^}]*overflow-y:auto/)
  assert.match(css, /min-width:44px;[^}]*min-height:44px/)
  assert.match(css, /prefers-reduced-motion: reduce\), \(update: slow\)[^}]*transition:none/)
})

test('七种画布含极短屏，横竖设计按比例适应，不占工具栏边线', async t => {
  const { api, prop, resize, view, bar } = setup(t)
  await Promise.resolve()
  for (const [w, h] of [[320, 410], [360, 125], [393, 610], [414, 720], [768, 1024], [844, 98], [1280, 800]]) {
    resize(w, h)
    for (const [width, height] of [[393, 873], [1280, 720], [8000, 8000]]) {
      api.size(width, height)
      const { x, y, zoom } = view()
      const rail = h < 111 ? 99 : 52
      assert.equal(prop('ear'), width < height ? 'block' : 'none')
      assert.equal(prop('clip'), 'none')
      assert.ok(x >= 11.99 && x + (width + 12) * zoom <= w - rail - 11.99)
      assert.ok(y >= 11.99 && y + (height + 12) * zoom <= h - 11.99)
      near(y + (height + 12) * zoom / 2, h / 2)
      assert.ok(bar.style.transform.startsWith(`translate(${w - rail - 6}px, `))
    }
  }
})

test('隐藏初始化、显示、手动缩放与重复 size；只有尺寸变化或 fit 恢复适配', async t => {
  const { api, resize, zooms, view, bar } = setup(t, 0, 0, false)
  await Promise.resolve()
  assert.deepEqual(zooms, [])
  resize(360, 700)
  const fit = view().zoom
  api.zoom(.1)
  api.size(393, 873)
  resize(768, 800)
  near(view().zoom, fit + .1)
  assert.equal(zooms.length, 2)
  api.zoom(-.1)
  near(view().zoom, fit)
  api.fit()
  near(view().zoom, 776 / 885)
  api.size(1280, 800)
  near(view().zoom, 692 / 1292)
  bar.hidden = true
  resize(768, 800)
  near(view().zoom, 744 / 1292)
  assert.equal(bar.hidden, true)
  const before = view()
  api.size(NaN, -1)
  api.zoom(Infinity)
  api.focus({ x: 0, y: NaN, width: 8, height: 9 })
  assert.deepEqual(view(), before)
})

test('按设计像素定位并避开工具栏，隐藏时请求延后到布局可用', async t => {
  const { api, view, resize, zooms } = setup(t)
  await Promise.resolve()
  resize(0, 0)
  api.focus({ x: 292, y: 718, width: 60, height: 50 })
  assert.equal(zooms.length, 1)
  resize(393, 610)
  const { x, y, zoom } = view()
  near(zoom, 317 / 100)
  near(x + (322 + 6) * zoom, (393 - 64 + 12) / 2)
  near(y + (743 + 6) * zoom, 305)
  api.size(393, 873)
  assert.deepEqual(view(), { x, y, zoom })
  api.fit()
  assert.ok(view().zoom < zoom)
})

test('壳内与工具按钮不拦截，空白处按指针平移、取消、恢复，缩放不误报', async t => {
  const { root, api, mat, frame, list, view, zooms, prop } = setup(t)
  await Promise.resolve()
  api.zoom(.5)
  const before = view()
  for (const el of [frame, list.children[0]]) {
    assert.ok(!el.emit('pointerdown', point(18, 24)).prevented)
    assert.equal(root.capture, undefined)
  }
  mat.emit('pointerdown', point(6, 250))
  assert.equal(root.capture, 7)
  root.emit('pointermove', { ...point(10, 280), pointerId: 8 })
  assert.deepEqual(view(), before)
  root.emit('pointermove', point(35, 280))
  near(view().x, before.x + 29)
  near(view().y, before.y + 30)
  assert.match(prop('clip'), /^inset/)
  root.emit('pointercancel')
  assert.equal(root.capture, null)
  root.emit('pointermove', point(50, 300))
  near(view().y, before.y + 30)
  assert.equal(zooms.length, 2)
  mat.emit('keydown', { key: 'ArrowUp' })
  near(view().y, before.y - 2)
  mat.emit('keydown', { key: '0' })
  near(view().zoom, zooms[0])
})

test('工具操作仅在点击派发；激活、折叠、键盘导航互不串扰', t => {
  const { api, grip, list, doc, tools } = setup(t)
  const active = () => list.children.filter(el => el.getAttribute('aria-pressed') === 'true').map(el => el.getAttribute('data-tool'))
  assert.deepEqual(active(), ['operate'])
  api.mode('pick')
  assert.deepEqual(active(), ['pick'])
  assert.deepEqual(tools, [])
  for (const item of list.children) {
    assert.equal(item.children[0].tag, 'svg')
    assert.match(item.lastElementChild.textContent, /^[\u4e00-\u9fff]{2}$/)
    item.emit('click')
  }
  assert.deepEqual(tools, ['operate', 'pick', 'box', 'assets', 'mark', 'more'])
  list.children[0].emit('keydown', { key: 'ArrowUp' })
  assert.equal(doc.activeElement, list.lastElementChild)
  assert.ok(doc.activeElement.emit('keydown', { key: 'Escape' }).prevented)
  assert.equal(doc.activeElement, grip)
  assert.equal(grip.getAttribute('aria-expanded'), 'false')
  assert.ok(list.hidden)
  grip.emit('click', { detail: 0 })
  assert.equal(list.hidden, false)
  assert.equal(grip.getAttribute('aria-expanded'), 'true')
  assert.deepEqual(active(), ['pick'])
})

test('手柄拖动吸边且不误折叠，球可再拖，换边后画面与工具仍分离', t => {
  const { api, grip, list, bar, view, resize } = setup(t)
  api.size(1024, 768)
  grip.emit('pointerdown', point(360, 170))
  assert.equal(grip.capture, 7)
  grip.emit('pointermove', point(78, 500))
  assert.ok(bar.style.transform.startsWith('translate(53px'))
  grip.emit('pointerup')
  assert.equal(grip.capture, null)
  grip.emit('click')
  assert.equal(list.hidden, false)
  assert.equal(bar.style.transform, 'translate(6px, 275px)')
  near(view().x, 64)
  grip.emit('pointerdown', point(12, 166))
  grip.emit('pointerup')
  grip.emit('click')
  assert.ok(list.hidden)
  grip.emit('pointerdown', point(12, 166))
  grip.emit('pointermove', point(370, -800))
  grip.emit('pointerup')
  assert.equal(bar.style.transform, 'translate(335px, 6px)')
  resize(320, 132)
  grip.emit('keydown', { key: 'ArrowLeft' })
  assert.equal(bar.style.transform, 'translate(6px, 6px)')
  grip.emit('click', { detail: 0 })
  assert.equal(list.hidden, false)
})

test('destroy 幂等，断开捕获、事件和观察，保留主线节点与既有样式', async t => {
  const { api, host, root, wrap, mat, list, tools, zooms, prop } = setup(t)
  wrap.style.setProperty('--easy-zoom', '1.23')
  mat.emit('pointerdown', point(5, 10))
  api.destroy()
  api.destroy()
  await Promise.resolve()
  host.resize()
  api.size(640, 900)
  api.zoom(.3)
  list.children[0].emit('click')
  assert.ok(host.disconnected)
  assert.equal(root.capture, null)
  assert.equal(prop('view'), '')
  assert.equal(wrap.style.getPropertyValue('--easy-zoom'), '1.23')
  assert.deepEqual(root.children, [wrap])
  assert.deepEqual(zooms, [])
  assert.deepEqual(tools, [])
})
