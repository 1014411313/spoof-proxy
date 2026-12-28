import assert from 'node:assert/strict'
import test from 'node:test'
import { mount, normalizeViewport, serializeAnnotations } from './index.mjs'

class FakeElement {
  constructor(document, tagName) {
    this.ownerDocument = document
    this.tagName = tagName.toUpperCase()
    this.children = []
    this.attributes = new Map()
    this.listeners = new Map()
    this.dataset = {}
    this.style = { setProperty() {} }
    this.textContent = ''
    this.value = ''
    this.hidden = false
    this.width = 0
    this.height = 0
  }

  append(...nodes) {
    for (const node of nodes) {
      if (!node) continue
      node.parentNode = this
      this.children.push(node)
    }
  }

  appendChild(node) {
    this.append(node)
    return node
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value))
  }

  removeAttribute(name) {
    this.attributes.delete(name)
  }

  addEventListener(name, callback) {
    const listeners = this.listeners.get(name) || []
    listeners.push(callback)
    this.listeners.set(name, listeners)
  }

  removeEventListener(name, callback) {
    this.listeners.set(name, (this.listeners.get(name) || []).filter((entry) => entry !== callback))
  }

  dispatch(name, event = {}) {
    for (const callback of this.listeners.get(name) || []) callback({ target: this, key: '', preventDefault() {}, ...event })
  }

  remove() {
    if (!this.parentNode) return
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this)
    this.parentNode = null
  }

  getContext() {
    return this.ownerDocument.canvasContext
  }

  getBoundingClientRect() {
    return this.rect || { left: 0, top: 0, width: 0, height: 0 }
  }

  focus() {
    this.ownerDocument.activeElement = this
  }

  setPointerCapture(pointerId) {
    this.capturedPointerId = pointerId
  }

  releasePointerCapture(pointerId) {
    this.releasedPointerId = pointerId
  }

  find(predicate) {
    if (predicate(this)) return this
    for (const child of this.children) {
      const found = child.find(predicate)
      if (found) return found
    }
    return null
  }
}

class FakeDocument {
  constructor() {
    this.canvasContext = {
      save() {}, restore() {}, clearRect() {}, setTransform() {}, beginPath() {}, moveTo() {}, lineTo() {}, arc() {},
      fill() {}, stroke() {}, rect() {}, ellipse() {}, fillText() {}, measureText(text) { return { width: text.length * 8 } },
    }
    this.head = new FakeElement(this, 'head')
    this.documentElement = new FakeElement(this, 'html')
    this.defaultView = { devicePixelRatio: 1 }
  }

  createElement(tagName) {
    return new FakeElement(this, tagName)
  }

  getElementById(id) {
    return this.head.find((node) => node.id === id) || this.documentElement.find((node) => node.id === id)
  }
}

function eventFor(source, type, payload) {
  return {
    source,
    origin: 'null',
    data: { channel: 'aicode-design-studio', version: 1, type, payload },
  }
}

function controllerFixture(extra = {}) {
  const document = new FakeDocument()
  const root = new FakeElement(document, 'main')
  const iframeWindow = {}
  let listener
  const calls = []
  const controller = mount(root, {
    subscribePreviewMessages(callback) {
      listener = callback
      return () => calls.push('unsubscribed')
    },
    validateAnnotationMessage(message, event) {
      return message.channel === 'aicode-design-studio' && event?.source === iframeWindow && event.origin === 'null'
    },
    ...extra,
  })
  return { root, iframeWindow, calls, controller, send: (type, payload) => listener(eventFor(iframeWindow, type, payload)) }
}

test('normalizes bounded iframe viewport dimensions and rejects invalid areas', () => {
  assert.deepEqual(normalizeViewport({ width: 1280.8, height: 720.9 }), { width: 1280, height: 720 })
  assert.equal(normalizeViewport({ width: 0, height: 720 }), null)
  assert.equal(normalizeViewport({ width: 8192, height: 8192 }), null)
})

test('serializes annotations as bounded structured data in iframe CSS pixel coordinates', () => {
  const result = serializeAnnotations([
    { id: 'pen-1', type: 'pen', color: '#1769AA', width: 5, points: [{ x: -4, y: 12 }, { x: 101, y: 28 }] },
    { id: 'text-1', type: 'text', color: 'url(javascript:alert(1))', point: { x: 20, y: 30 }, text: '<script>unsafe text</script>' },
    { id: 'erase', type: 'eraser', points: [{ x: 1, y: 1 }] },
    { id: 'bad-shape', type: 'rectangle', points: [{ x: 5, y: 5 }, { x: 5, y: 5 }] },
  ], { width: 100, height: 80 })

  assert.deepEqual(result.viewport, { width: 100, height: 80 })
  assert.equal(result.coordinateSpace, 'iframe-viewport-css-pixels')
  assert.deepEqual(result.annotations.map(({ type }) => type), ['pen', 'text'])
  assert.deepEqual(result.annotations[0].points, [{ x: 0, y: 12 }, { x: 100, y: 28 }])
  assert.equal(result.annotations[0].color, '#1769aa')
  assert.equal(result.annotations[1].color, '#dc3545')
  assert.equal(result.annotations[1].text, '<script>unsafe text</script>')
})

test('refuses iframe coordinates without a host-supplied trust validator', () => {
  const document = new FakeDocument()
  const root = new FakeElement(document, 'main')
  let listener
  const controller = mount(root, { subscribePreviewMessages(callback) { listener = callback } })
  assert.equal(listener(eventFor({}, 'preview:ready', { viewport: { width: 640, height: 480 } })), false)
  assert.equal(controller.serialize(), null)
  controller()
})

test('draws only from validated iframe message payloads and sends structured data to conversation callback', async () => {
  let submitted = null
  const fixture = controllerFixture({
    onAddToConversation(document) { submitted = document },
    onAnnotationsChange(document) { fixture.calls.push(document) },
  })
  assert.equal(fixture.send('preview:ready', { viewport: { width: 600, height: 300 } }), true)
  assert.equal(fixture.controller.handleMessage(eventFor({}, 'annotation:pointer', { phase: 'down', pointerId: 1, viewport: { width: 600, height: 300 }, point: { x: 20, y: 25 } })), false)
  assert.equal(fixture.send('annotation:pointer', { phase: 'down', pointerId: 1, viewport: { width: 600, height: 300 }, point: { x: 20, y: 25 } }), true)
  assert.equal(fixture.send('annotation:pointer', { phase: 'move', pointerId: 1, viewport: { width: 600, height: 300 }, point: { x: 180, y: 90 } }), true)
  assert.equal(fixture.send('annotation:pointer', { phase: 'up', pointerId: 1, viewport: { width: 600, height: 300 }, point: { x: 240, y: 120 } }), true)

  const saved = fixture.controller.getAnnotations()
  assert.equal(saved.annotations.length, 1)
  assert.equal(saved.annotations[0].type, 'pen')
  assert.deepEqual(saved.annotations[0].points.at(-1), { x: 240, y: 120 })
  assert.equal(fixture.calls.length, 1)

  const addButton = fixture.root.find((node) => node.tagName === 'BUTTON' && node.textContent === '加入草稿')
  assert.ok(addButton)
  addButton.dispatch('click')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(submitted.coordinateSpace, 'iframe-viewport-css-pixels')
  assert.equal(submitted.annotations.length, 1)
  assert.equal(fixture.controller.setStatus('error', 'iframe 已断开'), true)
  fixture.controller()
  assert.deepEqual(fixture.calls.at(-1), 'unsubscribed')
})

test('scales existing annotations and undo snapshots when iframe viewport coordinates change', () => {
  const fixture = controllerFixture()
  fixture.send('preview:ready', { viewport: { width: 400, height: 300 } })
  fixture.send('annotation:pointer', { phase: 'down', pointerId: 5, viewport: { width: 400, height: 300 }, point: { x: 20, y: 30 } })
  fixture.send('annotation:pointer', { phase: 'move', pointerId: 5, viewport: { width: 400, height: 300 }, point: { x: 100, y: 120 } })
  fixture.send('annotation:pointer', { phase: 'up', pointerId: 5, viewport: { width: 400, height: 300 }, point: { x: 120, y: 150 } })

  fixture.send('preview:ready', { viewport: { width: 800, height: 600 } })
  assert.deepEqual(fixture.controller.serialize().annotations[0].points, [{ x: 40, y: 60 }, { x: 200, y: 240 }, { x: 240, y: 300 }])
  fixture.controller()
})

test('draws touch-origin annotations with available tools and supports undo and redo keyboard commands', () => {
  const fixture = controllerFixture()
  fixture.send('preview:ready', { viewport: { width: 320, height: 480 } })
  const highlighter = fixture.root.find((node) => node.tagName === 'BUTTON' && node.dataset.tool === 'highlighter')
  highlighter.dispatch('click')
  fixture.send('annotation:pointer', { phase: 'down', pointerId: 'touch:4', viewport: { width: 320, height: 480 }, point: { x: 16, y: 24 } })
  fixture.send('annotation:pointer', { phase: 'move', pointerId: 'touch:4', viewport: { width: 320, height: 480 }, point: { x: 36, y: 54 } })
  fixture.send('annotation:pointer', { phase: 'up', pointerId: 'touch:4', viewport: { width: 320, height: 480 }, point: { x: 60, y: 100 } })
  assert.equal(fixture.controller.serialize().annotations[0].type, 'highlighter')
  assert.equal(fixture.controller.serialize().annotations[0].opacity, 0.34)

  const component = fixture.root.children[0]
  component.dispatch('keydown', { key: 'z', ctrlKey: true })
  assert.equal(fixture.controller.serialize().annotations.length, 0)
  component.dispatch('keydown', { key: 'z', metaKey: true, shiftKey: true })
  assert.equal(fixture.controller.serialize().annotations.length, 1)
  fixture.controller()
})

test('maps touch pointer events over the local overlay to the iframe viewport without iframe DOM access', () => {
  const fixture = controllerFixture()
  fixture.send('preview:ready', { viewport: { width: 320, height: 480 } })
  const stage = fixture.root.find((node) => node.className === 'annotation-ui__stage')
  stage.rect = { left: 100, top: 50, width: 160, height: 240 }
  stage.dispatch('pointerdown', { pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX: 110, clientY: 60 })
  stage.dispatch('pointermove', { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: 180, clientY: 145 })
  stage.dispatch('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: 220, clientY: 210 })
  const annotation = fixture.controller.serialize().annotations[0]
  assert.equal(annotation.type, 'pen')
  assert.deepEqual(annotation.points[0], { x: 20, y: 20 })
  assert.deepEqual(annotation.points.at(-1), { x: 240, y: 320 })
  assert.equal(stage.capturedPointerId, 7)
  assert.equal(stage.releasedPointerId, 7)
  fixture.controller()
})

test('draws over a safe PNG using intrinsic screen proportions and delegates screen changes to the host', async () => {
  const document = new FakeDocument()
  const root = new FakeElement(document, 'main')
  let selected = ''
  const controller = mount(root, {
    status: 'loading',
    screens: [
      { id: 'screen-one', title: '首页', width: 320, height: 640 },
      { id: 'screen-two', title: '设置', width: 400, height: 800 },
    ],
    screenId: 'screen-one',
    onSelectScreen(id) { selected = id },
  })
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  assert.equal(controller.setScreenPreview('screen-one', png, { width: 320, height: 640 }, '首页'), true)
  const stage = root.find((node) => node.className === 'annotation-ui__stage')
  stage.rect = { left: 100, top: 50, width: 160, height: 320 }
  stage.dispatch('pointerdown', { pointerId: 11, pointerType: 'touch', isPrimary: true, button: 0, clientX: 110, clientY: 70 })
  stage.dispatch('pointerup', { pointerId: 11, pointerType: 'touch', isPrimary: true, clientX: 140, clientY: 110 })
  assert.deepEqual(controller.serialize().annotations[0].points, [{ x: 20, y: 40 }, { x: 80, y: 120 }])

  const selector = root.find((node) => node.className === 'annotation-ui__screen-select')
  assert.equal(selector.disabled, false)
  selector.value = 'screen-two'
  selector.dispatch('change')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(selected, 'screen-two')
  assert.equal(controller.setScreenPreview('screen-two', png, { width: 400, height: 800 }, '设置'), true)
  assert.deepEqual(controller.serialize().viewport, { width: 400, height: 800 })
  assert.equal(controller.serialize().annotations.length, 0)
  controller()
})

test('uses a host return callback from the mobile action and Escape control', async () => {
  let returns = 0
  const fixture = controllerFixture({ onBack() { returns++ } })
  const back = fixture.root.find((node) => node.tagName === 'BUTTON' && node.textContent === '返回')
  assert.equal(back.disabled, false)
  back.dispatch('click')
  await new Promise((resolve) => setImmediate(resolve))
  fixture.root.children[0].dispatch('keydown', { key: 'Escape' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(returns, 2)
  fixture.controller()
})

test('reports host-subscription errors and keeps disabled instances read-only', () => {
  const document = new FakeDocument()
  const errorRoot = new FakeElement(document, 'main')
  const failed = mount(errorRoot, { subscribePreviewMessages() { throw new Error('bridge stopped') } })
  const status = errorRoot.find((node) => node.className === 'annotation-ui__status-chip')
  assert.equal(status.dataset.state, 'error')
  assert.match(status.textContent, /bridge stopped/)
  failed()

  const fixture = controllerFixture({ disabled: true })
  fixture.send('preview:ready', { viewport: { width: 320, height: 480 } })
  const pen = fixture.root.find((node) => node.tagName === 'BUTTON' && node.dataset.tool === 'pen')
  assert.equal(pen.disabled, true)
  assert.equal(fixture.controller.setAnnotations([{ type: 'pen', points: [{ x: 1, y: 1 }] }]), false)
  assert.equal(fixture.controller.serialize().annotations.length, 0)
  fixture.controller()
})

test('surfaces conversation callback failures without losing structured annotations', async () => {
  const fixture = controllerFixture({ onAddToConversation() { throw new Error('chat unavailable') } })
  fixture.send('preview:ready', { viewport: { width: 120, height: 200 } })
  fixture.send('annotation:pointer', { phase: 'down', pointerId: 1, point: { x: 2, y: 3 } })
  fixture.send('annotation:pointer', { phase: 'up', pointerId: 1, point: { x: 8, y: 9 } })
  const button = fixture.root.find((node) => node.tagName === 'BUTTON' && node.textContent === '加入草稿')
  button.dispatch('click')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(fixture.controller.serialize().annotations.length, 1)
  const feedback = fixture.root.find((node) => node.className === 'annotation-ui__feedback')
  assert.equal(feedback.dataset.state, 'error')
  assert.match(feedback.textContent, /chat unavailable/)
  fixture.controller()
})

test('supports trusted iframe element and region selection payloads as editable rectangles', () => {
  const fixture = controllerFixture()
  fixture.send('preview:ready', { viewport: { width: 400, height: 300 } })
  assert.equal(fixture.send('element:select', { element: { tag: 'button', selector: '#save' }, rect: { x: 40, y: 30, width: 90, height: 34 } }), true)
  const selectButton = fixture.root.find((node) => node.tagName === 'BUTTON' && node.textContent === '标注 iframe 选区')
  assert.equal(selectButton.disabled, false)
  selectButton.dispatch('click')
  assert.deepEqual(fixture.controller.serialize().annotations[0].points, [{ x: 40, y: 30 }, { x: 130, y: 64 }])
  fixture.controller()
})
