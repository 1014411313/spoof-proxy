import assert from 'node:assert/strict'
import test from 'node:test'
import {
  mount,
  validateElementSelectPayload,
  validateHtmlAttributeValue,
  validateStyleChanges,
  validateStyleValue,
  validateTextDraft,
} from './index.mjs'

const validSelection = {
  element: {
    tag: 'button',
    selector: '#save',
    text: '保存',
    role: 'button',
    ariaLabel: '保存表单',
    id: 'save',
    classes: ['primary-button'],
  },
  rect: { x: 12, y: 18, width: 88, height: 36 },
}

class FakeElement {
  constructor(ownerDocument, tagName) {
    this.ownerDocument = ownerDocument
    this.tagName = tagName.toUpperCase()
    this.children = []
    this.parentNode = null
    this.dataset = Object.create(null)
    this.attributes = Object.create(null)
    this.listeners = new Map()
    this.className = ''
    this.textContent = ''
    this.value = ''
    this.disabled = false
    this.hidden = false
    this.classList = { add: (value) => { this.className = `${this.className} ${value}`.trim() } }
  }

  append(...nodes) {
    nodes.forEach((node) => {
      if (node === null || node === undefined) return
      if (typeof node !== 'object') {
        this.textContent += String(node)
        return
      }
      node.parentNode = this
      this.children.push(node)
    })
  }

  appendChild(node) { this.append(node); return node }
  replaceChildren(...nodes) { this.children.forEach((node) => { node.parentNode = null }); this.children = []; this.textContent = ''; this.append(...nodes) }
  setAttribute(name, value) { this.attributes[name] = String(value) }
  addEventListener(name, callback) { if (!this.listeners.has(name)) this.listeners.set(name, new Set()); this.listeners.get(name).add(callback) }
  removeEventListener(name, callback) { this.listeners.get(name)?.delete(callback) }
  dispatch(name, target = this) {
    const eventTarget = target
    for (let current = this; current; current = current.parentNode) {
      for (const callback of current.listeners.get(name) || []) callback({ target: eventTarget, currentTarget: current })
    }
  }
  remove() { if (!this.parentNode) return; this.parentNode.children = this.parentNode.children.filter((node) => node !== this); this.parentNode = null }
  contains(node) { return this === node || this.children.some((child) => child.contains(node)) }
  closest(selector) {
    if (selector !== '[data-action]') return null
    for (let current = this; current; current = current.parentNode) if (current.dataset.action) return current
    return null
  }
}

class FakeDocument {
  createElement(tagName) { return new FakeElement(this, tagName) }
}

function findNode(root, predicate) {
  if (predicate(root)) return root
  for (const child of root.children) {
    const found = findNode(child, predicate)
    if (found) return found
  }
  return null
}

function message(payload) {
  return { channel: 'aicode-design-studio', version: 1, type: 'element:select', payload }
}

test('element:select payload validation accepts the current preview protocol shape', () => {
  assert.equal(validateElementSelectPayload(validSelection), true)
  assert.equal(validateElementSelectPayload({ ...validSelection, point: { x: 10, y: 11 } }), true)
  assert.equal(validateElementSelectPayload({ ...validSelection, viewport: { width: 390, height: 844 } }), false)
})

test('element:select payload validation rejects malformed, oversized and unexpected fields', () => {
  assert.equal(validateElementSelectPayload(null), false)
  assert.equal(validateElementSelectPayload({ ...validSelection, source: 'iframe-dom' }), false)
  assert.equal(validateElementSelectPayload({ ...validSelection, rect: { ...validSelection.rect, width: -1 } }), false)
  assert.equal(validateElementSelectPayload({ ...validSelection, element: { ...validSelection.element, selector: 'x'.repeat(1025) } }), false)
  assert.equal(validateElementSelectPayload({ ...validSelection, element: { ...validSelection.element, classes: Array(33).fill('class') } }), false)
})

test('style values accept bounded safe CSS and reject declaration injection or active values', () => {
  assert.equal(validateStyleValue('display', 'inline-flex'), true)
  assert.equal(validateStyleValue('width', '320px'), true)
  assert.equal(validateStyleValue('margin', '0 auto'), true)
  assert.equal(validateStyleValue('color', '#78a9ff'), true)
  assert.equal(validateStyleValue('background-color', 'url(javascript:alert(1))'), false)
  assert.equal(validateStyleValue('width', '100%; color:red'), false)
  assert.equal(validateStyleValue('position', 'fixed'), false)
  assert.equal(validateStyleValue('unknown-property', '1px'), false)
})

test('style change objects and text drafts validate as complete safe submissions', () => {
  assert.equal(validateStyleChanges({ width: '100%', color: 'white', opacity: '0.75' }), true)
  assert.equal(validateStyleChanges({ width: '100%;background:url(x)' }), false)
  assert.equal(validateStyleChanges({ constructor: 'x' }), false)
  assert.equal(validateTextDraft('按钮文案：开始'), true)
  assert.equal(validateTextDraft('<img src=x onerror=alert(1)>'), false)
  assert.equal(validateTextDraft('x'.repeat(2049)), false)
  assert.equal(validateHtmlAttributeValue('aria-label', '提交表单'), true)
  assert.equal(validateHtmlAttributeValue('title', '<b>提示</b>'), false)
  assert.equal(validateHtmlAttributeValue('onerror', 'alert(1)'), false)
  assert.equal(validateHtmlAttributeValue('aria-label', 'x'.repeat(257)), false)
  assert.equal(validateHtmlAttributeValue('alt', 'x'.repeat(513)), false)
})

test('mount rejects selection messages when the host has not injected a source validator', () => {
  const document = new FakeDocument()
  const root = new FakeElement(document, 'main')
  let listener
  const dispose = mount(root, { subscribePreviewMessages(callback) { listener = callback } })
  assert.equal(listener(message(validSelection)), false)
  assert.equal(findNode(root, (node) => node.className === 'element-edit__content').hidden, true)
  dispose()
})

test('sending to the assistant preserves a local draft until applied and saved as a separate copy', async () => {
  const doc = new FakeDocument()
  const root = new FakeElement(doc, 'main')
  const events = []
  let back
  let content = '保存'
  const draft = {
    revision: 1, canSave: true, count: 0, saved: false,
    options: () => [content],
    selectLocal(localIndex) {
      return {
        localIndex, canEditText: true,
        selection: () => ({ ...validSelection, element: { ...validSelection.element, text: content } }),
        apply({ text }) { content = text; draft.count++; events.push(`apply:${text}`) },
      }
    },
    save() { events.push('copy'); draft.saved = true; return { path: 'exports/new.html' } },
  }
  const dispose = mount(root, {
    elementEditDraft: draft,
    navigate(id) { events.push(id) },
    onAddToConversation({ text }) { events.push(`chat:${text}`) },
    registerSystemBackHandler(handler) { back = handler; return () => { back = null } },
  })
  const action = (name) => findNode(root, (node) => node.dataset.action === name)
  const picker = findNode(root, (node) => node.dataset.localSelection)
  picker.value = '0'
  picker.dispatch('change')
  const group = findNode(root, (node) => node.tagName === 'DETAILS')
  group.open = true
  assert.equal(back(), true)
  assert.equal(group.open, false)
  const input = findNode(root, (node) => node.dataset.textDraft)
  input.value = '提交'
  input.dispatch('input')
  action('chat').dispatch('click')
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(events, ['chat:提交'])
  assert.equal(action('switch').disabled, true)
  assert.equal(action('save-copy').disabled, true)
  assert.equal(input.value, '提交')
  action('save').dispatch('click')
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(events, ['chat:提交', 'apply:提交'])
  assert.equal(action('switch').disabled, true)
  assert.equal(action('save-copy').disabled, false)
  action('save-copy').dispatch('click')
  await new Promise((resolve) => setImmediate(resolve))
  assert.match(findNode(root, (node) => node.tagName === 'OUTPUT').textContent, /exports\/new.html/)
  assert.equal(action('switch').disabled, false)
  action('switch').dispatch('click')
  assert.deepEqual(events, ['chat:提交', 'apply:提交', 'copy', 'canvas'])
  dispose()
  assert.equal(back, null)
})

test('mount consumes validated selection messages and delegates safe drafts and conflicts', async () => {
  const document = new FakeDocument()
  const root = new FakeElement(document, 'main')
  let listener
  let unsubscribeCount = 0
  let saved
  let cancelled
  const dispose = mount(root, {
    revision: 1,
    callbacks: {
      validatePreviewMessage(value) { return value?.channel === 'aicode-design-studio' && value.version === 1 },
      subscribePreviewMessages(callback) {
        listener = callback
        return () => { unsubscribeCount += 1 }
      },
      onSave(payload) { saved = payload; return { revision: 2 } },
      onCancel(payload) { cancelled = payload },
    },
  })
  listener(message(validSelection))
  const app = findNode(root, (node) => node.className === 'element-edit')
  assert.ok(app)
  assert.equal(findNode(app, (node) => node.dataset.styleProperty === 'width').disabled, false)

  const width = findNode(app, (node) => node.dataset.styleProperty === 'width')
  width.value = '320px'
  app.dispatch('input', width)
  const attribute = findNode(app, (node) => node.dataset.htmlAttribute === 'aria-label')
  attribute.value = '提交按钮'
  app.dispatch('input', attribute)
  const save = findNode(app, (node) => node.dataset.action === 'save')
  assert.equal(save.disabled, false)
  save.dispatch('click')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(saved.expectedRevision, 1)
  assert.deepEqual({ ...saved.styleChanges }, { width: '320px' })
  assert.deepEqual({ ...saved.attributes }, { 'aria-label': '提交按钮' })
  assert.equal(saved.text, undefined)

  const nextSelection = {
    element: { tag: 'h2', selector: '#title', text: '标题', id: 'title', classes: [] },
    rect: { x: 4, y: 8, width: 160, height: 28 },
  }
  const nextText = findNode(app, (node) => node.dataset.textDraft)
  nextText.value = '编辑中'
  app.dispatch('input', nextText)
  assert.equal(dispose.handleMessage(message(nextSelection)), false)
  const notice = findNode(app, (node) => node.className === 'element-edit__notice')
  assert.match(notice.textContent, /选择冲突/)
  const cancel = findNode(app, (node) => node.dataset.action === 'cancel')
  assert.equal(cancel.disabled, false)
  cancel.dispatch('click')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(cancelled.element.selector, '#save')
  assert.equal(findNode(app, (node) => node.className === 'element-edit__element-title').textContent, '<h2>#title')
  dispose()
  assert.equal(unsubscribeCount, 1)
  assert.equal(root.children.length, 0)
})
