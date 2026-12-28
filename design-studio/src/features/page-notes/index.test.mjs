import assert from 'node:assert/strict'
import test from 'node:test'
import { createPageNotesStorage, mount, parsePageAnnotations, parsePageFixNotes } from './index.mjs'

const scope = { workspace: '/workspace/project', contextKey: 'context-a', page: 'pages/home.html' }
const annotation = {
  id: 'home-01', page: 'pages/home.html', type: 'rule', title: '价格说明', detail: '含早餐',
  selector: '.price', anchorLabel: '价格', fallbackText: '含早', source: 'PRD 2.6', tags: ['价格'], related: ['home-02'], status: 'open', state: 'paid', by: 'user', extra: { origin: 'fixture' },
}
const fixNote = {
  id: 'home-fix-01', page: 'pages/home.html', detail: '按钮要和输入框左对齐', selector: '.submit',
  anchorLabel: '提交按钮', fallbackText: '提交', state: 'paid', status: 'open',
}

function makeContext({ page = '/workspace/project/pages/home.html', sessionId = 'session-a', sendMessage, hostScope, contextKey = scope.contextKey, workspace = scope.workspace } = {}) {
  const files = new Map()
  const writes = []
  const mkdirs = []
  const reads = []
  const stats = []
  const scopeValue = hostScope || { workspace, contextKey, sessionId }
  const context = {
    workspace,
    contextKey,
    sessionId,
    getCurrentPreviewSource() { return page ? { kind: 'file', url: page } : null },
    navigate(target) { context.navigatedTo = target },
    aicode: {
      async context() { return scopeValue },
      fs: {
        async mkdir(path, options) { mkdirs.push({ path, options }) },
        async stat(path, options) {
          stats.push({ path, options })
          return { exists: files.has(path), isDir: false, size: files.get(path)?.length || 0 }
        },
        async read(path, options) {
          reads.push({ path, options })
          if (!files.has(path)) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
          return { content: files.get(path) }
        },
        async write(path, content, options) {
          writes.push({ path, content, options })
          files.set(path, content)
        },
      },
      chat: { async sendMessage(...args) { return sendMessage ? sendMessage(...args) : { accepted: true, sessionId } } },
    },
  }
  return { context, files, writes, mkdirs, reads, stats }
}

function createDocument() {
  class Element {
    constructor(tagName, ownerDocument) {
      this.tagName = tagName.toLowerCase()
      this.ownerDocument = ownerDocument
      this.children = []
      this.parentNode = null
      this.dataset = {}
      this.attributes = {}
      this.listeners = new Map()
      this.className = ''
      this.textContent = ''
      this.value = ''
      this.disabled = false
    }

    appendChild(child) {
      child.parentNode = this
      this.children.push(child)
      return child
    }

    replaceChildren(...children) {
      for (const child of this.children) child.parentNode = null
      this.children = []
      for (const child of children) this.appendChild(child)
    }

    setAttribute(name, value) { this.attributes[name] = String(value) }
    addEventListener(name, callback) {
      const listeners = this.listeners.get(name) || []
      listeners.push(callback)
      this.listeners.set(name, listeners)
    }

    async click() {
      if (this.disabled) return
      for (const callback of this.listeners.get('click') || []) await callback()
    }

    remove() {
      if (!this.parentNode) return
      this.parentNode.children = this.parentNode.children.filter((child) => child !== this)
      this.parentNode = null
    }
  }
  const doc = {
    createElement(tagName) { return new Element(tagName, doc) },
    createTextNode(text) { return { tagName: '#text', textContent: String(text), parentNode: null } },
  }
  return { doc, Element }
}

function findAll(root, predicate) {
  const matches = []
  const visit = (node) => {
    if (predicate(node)) matches.push(node)
    for (const child of node.children || []) visit(child)
  }
  visit(root)
  return matches
}

function findAction(root, action) {
  return findAll(root, (node) => node.dataset?.action === action)[0] || null
}

function findField(root, field) {
  return findAll(root, (node) => node.dataset?.field === field)[0] || null
}

async function settle() {
  for (let index = 0; index < 8; index += 1) await new Promise((resolve) => setImmediate(resolve))
}

async function waitUntil(predicate, label) {
  for (let index = 0; index < 1000; index += 1) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  assert.fail(`Timed out waiting for ${label}`)
}

function storageFor(testContext) {
  const pageScope = { workspace: scope.workspace, contextKey: scope.contextKey, page: 'pages/home.html' }
  return createPageNotesStorage(testContext, pageScope)
}

test('annotation and fix-note validation preserves upstream fields and rejects duplicates or wrong-page entries', () => {
  const parsedAnnotations = parsePageAnnotations([annotation], scope)
  assert.deepEqual(parsedAnnotations.errors, [])
  assert.equal(parsedAnnotations.list[0].n, 1)
  assert.deepEqual(parsedAnnotations.list[0].tags, ['价格'])
  assert.deepEqual(parsedAnnotations.list[0].related, ['home-02'])
  assert.deepEqual(parsedAnnotations.list[0].extra, { origin: 'fixture' })

  const parsedFixes = parsePageFixNotes([fixNote], scope)
  assert.deepEqual(parsedFixes.errors, [])
  assert.equal(parsedFixes.list[0].status, 'open')
  assert.equal(parsedFixes.list[0].n, 1)

  const duplicate = parsePageFixNotes([fixNote, { ...fixNote, id: fixNote.id }], scope)
  assert.match(duplicate.errors[0], /重复/u)
  const wrongPage = parsePageAnnotations([{ ...annotation, page: '../outside.html' }], scope)
  assert.match(wrongPage.errors[0], /必须对应当前页面/u)
})

test('scope accepts only workspace-local HTML paths and rejects traversal, URL and non-HTML sources', async () => {
  const cases = [
    '/workspace/project-evil/home.html',
    '/workspace/project/../secret.html',
    'file:///workspace/project/index.html',
    '/workspace/project/image.png',
    '/workspace/project/index.html?state=paid',
  ]
  for (const page of cases) {
    const { context } = makeContext({ page })
    assert.throws(() => createPageNotesStorage(context, scope), /当前工作区内的 HTML 预览/u)
  }
  const { context } = makeContext({ page: '/workspace/project/pages/home.html' })
  const validScope = { ...scope }
  const storage = createPageNotesStorage(context, validScope)
  assert.equal((await storage.load()).revision, null)
  const mismatched = makeContext()
  assert.throws(() => createPageNotesStorage(mismatched.context, { ...scope, page: 'pages/other.html' }), /当前工作区内的 HTML 预览/u)
})

test('storage writes only hashed plugin-private data, partitions workspace/context/page, and rejects stale revisions', async () => {
  const { context, writes, mkdirs, reads, stats } = makeContext()
  const storage = storageFor(context)
  let loaded = await storage.load()
  assert.equal(loaded.revision, null)
  loaded = await storage.save({ annotations: [annotation], fixNotes: [fixNote] }, null)
  assert.ok(loaded.revision)
  assert.equal(writes.length, 1)
  assert.equal(mkdirs.length, 1)
  assert.match(writes[0].path, /^data:\/\/design-studio\/page-notes\/[a-f\d]{64}\.json$/u)
  assert.equal(writes[0].options.contextKey, scope.contextKey)
  assert.equal(mkdirs[0].path, 'data://design-studio/page-notes')
  assert.ok(reads.every((entry) => entry.path.startsWith('data://')))
  assert.ok(stats.every((entry) => entry.path.startsWith('data://')))
  assert.ok(writes.every((entry) => entry.path.startsWith('data://')))
  assert.equal(JSON.parse(writes[0].content).annotations[0].n, undefined)
  await assert.rejects(storage.save(loaded, null), /其他位置更改/u)

  const otherContext = makeContext({ contextKey: 'context-b' })
  const otherStorage = createPageNotesStorage(otherContext.context, { ...scope, contextKey: 'context-b' })
  await otherStorage.save({ annotations: [annotation], fixNotes: [] }, null)
  assert.notEqual(otherContext.writes[0].path, writes[0].path)

  const otherPageContext = makeContext({ page: '/workspace/project/pages/other.html' })
  const otherPageStorage = createPageNotesStorage(otherPageContext.context, { ...scope, page: 'pages/other.html' })
  await otherPageStorage.save({ annotations: [], fixNotes: [{ ...fixNote, page: 'pages/other.html' }] }, null)
  assert.notEqual(otherPageContext.writes[0].path, writes[0].path)
})

test('private storage checkpoint stops after unmount and on workspace changes', async () => {
  const { context } = makeContext()
  let active = true
  const storage = createPageNotesStorage(context, scope, { isActive: () => active })
  active = false
  await assert.rejects(storage.load(), /已卸载或页面已切换/u)

  const changed = makeContext({ hostScope: { workspace: '/workspace/other', contextKey: scope.contextKey } })
  await assert.rejects(storageFor(changed.context).load(), /workspace 上下文已变化/u)
})

test('mount routes users to the project page when there is no preview and cleans up', async () => {
  const { doc } = createDocument()
  const root = doc.createElement('main')
  const { context } = makeContext({ page: null })
  const cleanup = mount(root, context)
  const button = findAction(root, 'project')
  assert.ok(button)
  assert.match(button.textContent, /前往项目页/u)
  await button.click()
  assert.equal(context.navigatedTo, 'project')
  cleanup()
  cleanup()
  assert.equal(root.children.length, 0)
})

test('fix requests are not sent on save; only explicit accepted sends move the item to sent', async () => {
  const { doc } = createDocument()
  const root = doc.createElement('main')
  const calls = []
  const { context, files, writes } = makeContext({
    sendMessage: async (sessionId, message) => {
      calls.push({ sessionId, message })
      return { accepted: true, sessionId }
    },
  })
  const cleanup = mount(root, context)
  await waitUntil(() => !!findAction(root, 'add-note'), 'initial note load')

  await findAction(root, 'tab-fixes').click()
  await findAction(root, 'add-note').click()
  findField(root, 'title').value = '按钮对齐'
  findField(root, 'detail').value = '请把提交按钮和输入框左侧对齐。'
  findField(root, 'selector').value = '.submit'
  await findAction(root, 'save-note').click()
  await waitUntil(() => !!findAction(root, 'send-fix'), 'fix request after save')
  assert.equal(calls.length, 0)
  assert.equal(writes.length, 1)
  let saved = JSON.parse([...files.values()][0])
  assert.equal(saved.fixNotes[0].status, 'open')
  assert.equal(saved.fixNotes[0].selector, '.submit')

  await findAction(root, 'send-fix').click()
  await waitUntil(() => calls.length === 1 && JSON.parse([...files.values()][0]).fixNotes[0].status === 'sent', 'accepted send and sent state')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].sessionId, 'session-a')
  assert.match(calls[0].message, /〔修复便签 note-/u)
  assert.match(calls[0].message, /selector: \.submit/u)
  saved = JSON.parse([...files.values()][0])
  assert.equal(saved.fixNotes[0].status, 'sent', findAll(root, (node) => node.tagName === 'p').map((node) => node.textContent).join(' | '))
  cleanup()
})

test('rejected send, wrong session acknowledgement, changed context and unmount never mark sent', async (t) => {
  const cases = [
    { name: 'not accepted', response: { accepted: false, sessionId: 'session-a' } },
    { name: 'different session', response: { accepted: true, sessionId: 'session-other' } },
  ]
  for (const scenario of cases) {
    await t.test(scenario.name, async () => {
      const { doc } = createDocument()
      const root = doc.createElement('main')
      const { context, files } = makeContext({ sendMessage: async () => scenario.response })
      const cleanup = mount(root, context)
      await waitUntil(() => !!findAction(root, 'add-note'), 'initial note load')
      await findAction(root, 'tab-fixes').click()
      await findAction(root, 'add-note').click()
      findField(root, 'detail').value = '修一下边距'
      await findAction(root, 'save-note').click()
      await waitUntil(() => !!findAction(root, 'send-fix'), 'saved fix request')
      const sendButton = findAction(root, 'send-fix')
      assert.ok(sendButton, `Missing send button; ${findAll(root, (node) => node.tagName === 'button').map((node) => `${node.dataset.action}:${node.textContent}`).join(', ')}`)
      await sendButton.click()
      await waitUntil(() => findAll(root, (node) => node.dataset?.tone === 'error').length > 0, 'declined send status')
      assert.equal(JSON.parse([...files.values()][0]).fixNotes[0].status, 'open')
      cleanup()
    })
  }

  await t.test('changed current workspace before send', async () => {
    const { doc } = createDocument()
    const root = doc.createElement('main')
    const state = { workspace: scope.workspace, contextKey: scope.contextKey, sessionId: 'session-a' }
    const { context, files } = makeContext({ hostScope: state, sendMessage: async () => ({ accepted: true, sessionId: 'session-a' }) })
    const cleanup = mount(root, context)
    await waitUntil(() => !!findAction(root, 'add-note'), 'initial note load')
    await findAction(root, 'tab-fixes').click()
    await findAction(root, 'add-note').click()
    findField(root, 'detail').value = '修一下边距'
    await findAction(root, 'save-note').click()
    await waitUntil(() => !!findAction(root, 'send-fix'), 'saved fix request')
    state.workspace = '/workspace/elsewhere'
    await findAction(root, 'send-fix').click()
    await settle()
    assert.equal(JSON.parse([...files.values()][0]).fixNotes[0].status, 'open')
    cleanup()
  })

  await t.test('page changed while send is pending', async () => {
    const { doc } = createDocument()
    const root = doc.createElement('main')
    let currentPage = '/workspace/project/pages/home.html'
    let sendStarted = false
    let release
    const response = new Promise((resolve) => { release = resolve })
    const { context, files, writes } = makeContext({
      sendMessage: async () => { sendStarted = true; return response },
    })
    context.getCurrentPreviewSource = () => currentPage ? { kind: 'file', url: currentPage } : null
    const cleanup = mount(root, context)
    await waitUntil(() => !!findAction(root, 'add-note'), 'initial note load')
    await findAction(root, 'tab-fixes').click()
    await findAction(root, 'add-note').click()
    findField(root, 'detail').value = '修一下边距'
    await findAction(root, 'save-note').click()
    await waitUntil(() => !!findAction(root, 'send-fix'), 'saved fix request')
    const sending = findAction(root, 'send-fix').click()
    await waitUntil(() => sendStarted, 'send request started')
    currentPage = '/workspace/project/pages/other.html'
    release({ accepted: true, sessionId: 'session-a' })
    await sending
    await settle()
    assert.equal(JSON.parse([...files.values()][0]).fixNotes[0].status, 'open')
    assert.equal(writes.length, 1)
    cleanup()
  })

  await t.test('unmounted while send is pending', async () => {
    const { doc } = createDocument()
    const root = doc.createElement('main')
    let release
    let sendStarted = false
    const response = new Promise((resolve) => { release = resolve })
    const { context, files, writes } = makeContext({ sendMessage: async () => { sendStarted = true; return response } })
    const cleanup = mount(root, context)
    await waitUntil(() => !!findAction(root, 'add-note'), 'initial note load')
    await findAction(root, 'tab-fixes').click()
    await findAction(root, 'add-note').click()
    findField(root, 'detail').value = '修一下边距'
    await findAction(root, 'save-note').click()
    await waitUntil(() => !!findAction(root, 'send-fix'), 'saved fix request')
    const sendButton = findAction(root, 'send-fix')
    const sending = sendButton.click()
    await waitUntil(() => sendStarted, 'send request started')
    cleanup()
    release({ accepted: true, sessionId: 'session-a' })
    await sending
    await settle()
    assert.equal(JSON.parse([...files.values()][0]).fixNotes[0].status, 'open')
    assert.equal(writes.length, 1)
  })
})

test('marking a fix resolved preserves it and shows it in history', async () => {
  const { doc } = createDocument()
  const root = doc.createElement('main')
  const { context, files } = makeContext()
  const cleanup = mount(root, context)
  await waitUntil(() => !!findAction(root, 'add-note'), 'initial note load')
  await findAction(root, 'tab-fixes').click()
  await findAction(root, 'add-note').click()
  findField(root, 'title').value = '历史记录用例'
  findField(root, 'detail').value = '状态应可回看。'
  await findAction(root, 'save-note').click()
  await waitUntil(() => !!findAction(root, 'resolve-fix'), 'saved fix request')
  await findAction(root, 'resolve-fix').click()
  await waitUntil(() => JSON.parse([...files.values()][0]).fixNotes[0].status === 'resolved', 'resolved fix status')
  assert.equal(JSON.parse([...files.values()][0]).fixNotes[0].status, 'resolved')
  await findAction(root, 'tab-history').click()
  assert.ok(findAll(root, (node) => node.tagName === 'strong').some((node) => node.textContent === '历史记录用例'))
  cleanup()
})

test('annotation editor uses Chinese type choices and keeps optional metadata in a closed advanced section', async () => {
  const { doc } = createDocument()
  const root = doc.createElement('main')
  const { context, files } = makeContext()
  const cleanup = mount(root, context)
  await waitUntil(() => !!findAction(root, 'add-note'), 'initial note load')
  await findAction(root, 'add-note').click()

  const type = findField(root, 'type')
  assert.equal(type.tagName, 'select')
  assert.deepEqual(type.children.map((option) => [option.value, option.textContent]), [
    ['rule', '规则'], ['state', '页面状态'], ['logic', '交互逻辑'], ['flow', '操作流程'],
    ['metric', '指标与数值'], ['action', '操作'], ['validation', '校验'], ['error', '错误'],
    ['data', '数据'], ['copy', '文案'], ['permission', '权限'],
  ])
  const advanced = findAll(root, (node) => node.className === 'pnotes-advanced')[0]
  assert.ok(advanced)
  assert.notEqual(advanced.open, true)
  assert.match(advanced.children[0].textContent, /高级可选信息/u)

  findField(root, 'title').value = '按钮交互规则'
  type.value = 'logic'
  findField(root, 'detail').value = '提交后显示成功状态。'
  findField(root, 'selector').value = '.submit'
  await findAction(root, 'save-note').click()
  await waitUntil(() => files.size === 1, 'saved annotation with optional metadata')
  const saved = JSON.parse([...files.values()][0]).annotations[0]
  assert.equal(saved.type, 'logic')
  assert.equal(saved.title, '按钮交互规则')
  assert.equal(saved.detail, '提交后显示成功状态。')
  assert.equal(saved.selector, '.submit')
  cleanup()
})

test('retains entered content after validation errors and prompts before leaving an unsaved note', async () => {
  const { doc } = createDocument()
  const root = doc.createElement('main')
  const { context, files } = makeContext()
  let back
  context.registerSystemBackHandler = (handler) => { back = handler; return () => { back = null } }
  const cleanup = mount(root, context)
  await waitUntil(() => !!findAction(root, 'add-note'), 'initial note load')
  assert.equal(back(), false)
  await findAction(root, 'add-note').click()
  findField(root, 'detail').value = '标题遗漏时也不应丢失'
  findField(root, 'selector').value = '.submit'
  findAll(root, (node) => node.className === 'pnotes-advanced')[0].open = true
  await findAction(root, 'save-note').click()
  assert.equal(findField(root, 'detail').value, '标题遗漏时也不应丢失')
  assert.equal(findField(root, 'selector').value, '.submit')
  assert.equal(findAll(root, (node) => node.className === 'pnotes-advanced')[0].open, true)
  assert.equal(back(), true)
  await findAction(root, 'continue-edit').click()
  assert.equal(findField(root, 'detail').value, '标题遗漏时也不应丢失')
  await findAction(root, 'cancel-edit').click()
  await findAction(root, 'discard-edit').click()
  assert.ok(findAction(root, 'add-note'))
  assert.equal(files.size, 0)
  cleanup()
  assert.equal(back, null)
})

test('page notes styles honor the host html theme and keep all controls at least 44px tall', async () => {
  const { doc } = createDocument()
  const root = doc.createElement('main')
  const { context } = makeContext()
  const cleanup = mount(root, context)
  const style = root.children.find((node) => node.tagName === 'style')
  assert.ok(style)
  assert.match(style.textContent, /html\[data-theme="dark"\] \.page-notes/u)
  assert.match(style.textContent, /\.page-notes button \{ min-width:0; min-height:44px;/u)
  assert.match(style.textContent, /\.pnotes-card-actions button \{ min-height:44px;/u)
  assert.match(style.textContent, /\.pnotes-advanced summary \{ min-height:44px;/u)
  cleanup()
})

test('missing current session is presented and fix requests remain saveable', async () => {
  const { doc } = createDocument()
  const root = doc.createElement('main')
  const { context } = makeContext({ sessionId: '' })
  const cleanup = mount(root, context)
  await waitUntil(() => !!findAction(root, 'add-note'), 'initial note load')
  await findAction(root, 'tab-fixes').click()
  assert.match(findAll(root, (node) => node.tagName === 'p').map((node) => node.textContent).join(' '), /当前没有可用的 AiCode 会话/u)
  assert.match(findAll(root, (node) => node.tagName === 'p').map((node) => node.textContent).join(' '), /返回聊天页选择一个会话/u)
  assert.equal(findAction(root, 'add-note').disabled, false)
  cleanup()
})
