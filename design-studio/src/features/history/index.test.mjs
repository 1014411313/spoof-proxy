import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const source = await readFile(new URL('./index.js', import.meta.url), 'utf8')
const historyModule = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`)

class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName).toUpperCase()
    this.children = []
    this.parentNode = null
    this.dataset = {}
    this.attributes = new Map()
    this.listeners = new Map()
    this.className = ''
    this.disabled = false
    this.value = ''
    this._text = ''
  }

  get textContent() {
    return this._text + this.children.map((child) => child.textContent || '').join('')
  }

  set textContent(value) {
    this._text = String(value ?? '')
    for (const child of this.children) child.parentNode = null
    this.children = []
  }

  get firstElementChild() { return this.children[0] || null }
  get lastElementChild() { return this.children.at(-1) || null }

  append(...nodes) {
    for (const node of nodes) if (node) this.appendChild(node)
  }

  appendChild(node) {
    if (node.parentNode) node.parentNode.removeChild(node)
    node.parentNode = this
    this.children.push(node)
    return node
  }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null
    this.children = []
    this._text = ''
    this.append(...nodes)
  }

  removeChild(node) {
    const index = this.children.indexOf(node)
    if (index >= 0) this.children.splice(index, 1)
    node.parentNode = null
  }

  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  addEventListener(type, listener) { this.listeners.set(type, listener) }
  removeEventListener(type) { this.listeners.delete(type) }

  contains(node) {
    if (node === this) return true
    return this.children.some((child) => child.contains(node))
  }

  closest(selector) {
    if (selector === '[data-action]') {
      for (let current = this; current; current = current.parentNode) {
        if (current.dataset && current.dataset.action) return current
      }
    }
    return null
  }
}

function makeRoot() {
  globalThis.document = { createElement: (tagName) => new FakeElement(tagName) }
  return new FakeElement('main')
}

function findAll(root, predicate) {
  const matches = []
  const visit = (node) => {
    if (predicate(node)) matches.push(node)
    node.children.forEach(visit)
  }
  visit(root)
  return matches
}

function byAction(root, action, id) {
  return findAll(root, (node) => node.dataset?.action === action && (id === undefined || node.dataset.versionId === id))
}

function click(root, action, id) {
  const node = byAction(root, action, id)[0]
  assert.ok(node, `missing action ${action}${id ? `:${id}` : ''}`)
  assert.equal(node.disabled, false, `action ${action} is disabled`)
  root.children[0].listeners.get('click')({ target: node })
  return node
}

function input(root, action, value) {
  const node = byAction(root, action)[0]
  assert.ok(node, `missing input ${action}`)
  node.value = value
  root.children[0].listeners.get('input')({ target: node })
  return node
}

function settle() { return new Promise((resolve) => setImmediate(resolve)) }

const versions = [
  { id: 'v1', number: 1, createdAt: 1_700_000_000_000, summary: '第一版', html: '<main>one</main>' },
  { id: 'v2', number: 2, createdAt: 1_700_000_100_000, summary: '第二版', html: '<main>two</main>' },
]

test('renders saved snapshots, compares their content, and confirms restoration only as a new HTML copy', async () => {
  const root = makeRoot()
  const restoreAsCopy = []
  let legacyRestoreCalled = false
  const dispose = historyModule.mount(root, {
    state: { status: 'ready', versions },
    historyCapabilities: { canSave: true, canRestoreAsCopy: true },
    callbacks: {
      onSaveVersion: async () => ({ status: 'ready', versions }),
      onRestoreAsCopy: async (request) => { restoreAsCopy.push(request); return { status: 'saved' } },
      onRestoreVersion() { legacyRestoreCalled = true },
    },
  })

  click(root, 'save')
  await settle()
  assert.match(root.textContent, /已保存为私有安全快照/u)
  assert.equal(findAll(root, (node) => node.tagName === 'PRE')[0].textContent, '<main>one</main>')

  click(root, 'compare-select', 'v1')
  click(root, 'compare-select', 'v2')
  click(root, 'compare')
  assert.match(root.textContent, /两个快照的 HTML 内容不同/u)
  assert.match(root.textContent, /已移除脚本和表单临时值/u)
  assert.equal(findAll(root, (node) => node.className === 'history-ui__compare-diff').length, 1)

  click(root, 'restore', 'v1')
  const pathField = byAction(root, 'restore-path')[0]
  assert.equal(pathField.value, 'restored-snapshot-v1.html')
  input(root, 'restore-path', 'recovered/one.html')
  click(root, 'confirm-restore', 'v1')
  await settle()
  assert.equal(restoreAsCopy.length, 1)
  assert.equal(restoreAsCopy[0].versionId, 'v1')
  assert.equal(restoreAsCopy[0].outputPath, 'recovered/one.html')
  assert.equal(legacyRestoreCalled, false)
  assert.match(root.textContent, /恢复为新 HTML 文件/u)

  const css = findAll(root, (node) => node.tagName === 'STYLE')[0].textContent
  assert.match(css, /@media \(max-width: 420px\)[\s\S]*?min-height: 44px/u)
  dispose()
  assert.equal(root.children.length, 0)
})

test('历史返回先取消恢复；未确认写入不报成功，确认返回的真实位置后保留快照列表', async () => {
  const root = makeRoot()
  let back
  let writes = 0
  const dispose = historyModule.mount(root, {
    versions,
    historyCapabilities: { canSave: true, canRestoreAsCopy: true },
    registerSystemBackHandler(handler) { back = handler; return () => { back = null } },
    onSaveVersion: () => ({ status: 'queued', accepted: true }),
    onRestoreAsCopy() { return ++writes === 1 ? { accepted: true } : { status: 'saved', path: '/work/recovered.html' } },
  })
  click(root, 'save')
  await settle()
  assert.match(root.textContent, /未收到新的快照记录/)
  assert.doesNotMatch(root.textContent, /已保存为私有安全快照/)
  click(root, 'restore', 'v1')
  assert.equal(back(), true)
  assert.equal(back(), false)
  assert.equal(writes, 0)
  click(root, 'restore', 'v1')
  input(root, 'restore-path', '../bad.html')
  click(root, 'confirm-restore', 'v1')
  assert.equal(writes, 0)
  input(root, 'restore-path', 'recovered.html')
  click(root, 'confirm-restore', 'v1')
  await settle()
  assert.match(root.textContent, /未收到写入确认/)
  assert.equal(byAction(root, 'restore-path')[0].value, 'recovered.html')
  click(root, 'confirm-restore', 'v1')
  await settle()
  assert.equal(byAction(root, 'compare-select').length, 2)
  assert.match(root.textContent, /副本已保存到：\/work\/recovered.html/)
  dispose()
  assert.equal(back, null)
})

test('shows empty, loading and error states with actionable retry feedback', async () => {
  const emptyRoot = makeRoot()
  const emptyDispose = historyModule.mount(emptyRoot, {
    state: { status: 'empty', versions: [] },
    historyCapabilities: { canSave: false, canRestoreAsCopy: false, saveReason: '没有预览。' },
  })
  assert.match(emptyRoot.textContent, /还没有版本/u)
  emptyDispose()

  const errorRoot = makeRoot()
  const errorDispose = historyModule.mount(errorRoot, {
    loadHistory: async () => { throw new Error('模拟读取失败') },
    historyCapabilities: { canSave: false, canRestoreAsCopy: false, saveReason: '没有预览。' },
  })
  assert.equal(findAll(errorRoot, (node) => node.getAttribute('aria-busy') === 'true').length, 1)
  await settle()
  assert.match(errorRoot.textContent, /模拟读取失败/u)
  assert.equal(byAction(errorRoot, 'retry').length, 1)
  errorDispose()
})

test('explains unavailable save and restore capabilities and keeps actions disabled', () => {
  const root = makeRoot()
  const dispose = historyModule.mount(root, {
    state: { status: 'ready', versions },
    historyCapabilities: {
      canSave: false,
      canRestoreAsCopy: false,
      saveReason: '没有当前安全预览。',
      restoreReason: '没有安全 writer。',
    },
  })
  assert.match(root.textContent, /没有当前安全预览/u)
  assert.match(root.textContent, /没有安全 writer/u)
  assert.equal(byAction(root, 'save')[0].disabled, true)
  assert.equal(byAction(root, 'restore', 'v1')[0].disabled, true)
  dispose()

  const metadataRoot = makeRoot()
  const metadataDispose = historyModule.mount(metadataRoot, {
    state: { status: 'ready', versions: [{ id: 'legacy', number: 3, summary: '仅有外部版本元数据' }] },
    historyCapabilities: { canSave: true, canRestoreAsCopy: true, restoreReason: '缺少安全 HTML。' },
  })
  assert.equal(byAction(metadataRoot, 'restore', 'legacy')[0].disabled, true)
  assert.match(metadataRoot.textContent, /缺少安全 HTML/u)
  metadataDispose()
})
