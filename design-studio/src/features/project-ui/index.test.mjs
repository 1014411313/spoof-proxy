import assert from 'node:assert/strict'
import test from 'node:test'
import { mount } from './index.mjs'

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase()
    this.ownerDocument = ownerDocument
    this.children = []
    this.attributes = new Map()
    this.listeners = new Map()
    this.dataset = {}
    this.style = {}
    this.className = ''
    this.value = ''
    this.disabled = false
    this.parentNode = null
    this._textContent = ''
  }

  get childNodes() {
    return this.children
  }

  get textContent() {
    return this._textContent + this.children.map((child) => child.textContent).join('')
  }

  set textContent(value) {
    this._textContent = String(value)
    for (const child of this.children) child.parentNode = null
    this.children = []
  }

  append(...children) {
    for (const child of children) {
      if (!child || typeof child !== 'object') continue
      child.parentNode?.removeChild(child)
      child.parentNode = this
      this.children.push(child)
    }
  }

  replaceChildren(...children) {
    for (const child of this.children) child.parentNode = null
    this.children = []
    this.append(...children)
  }

  removeChild(child) {
    const index = this.children.indexOf(child)
    if (index >= 0) this.children.splice(index, 1)
    child.parentNode = null
  }

  remove() {
    this.parentNode?.removeChild(this)
  }

  contains(target) {
    return target === this || this.children.some((child) => child.contains(target))
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value))
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null
  }

  removeAttribute(name) {
    this.attributes.delete(name)
  }

  addEventListener(type, callback) {
    const listeners = this.listeners.get(type) || []
    listeners.push(callback)
    this.listeners.set(type, listeners)
  }

  dispatchEvent(event) {
    for (const callback of this.listeners.get(event.type) || []) callback(event)
    return true
  }

  focus() {
    this.ownerDocument.activeElement = this
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null
  }

  querySelectorAll(selector) {
    const matches = (node) => {
      if (selector.startsWith('#')) return node.id === selector.slice(1)
      if (selector.startsWith('.')) return node.className.split(/\s+/).includes(selector.slice(1))
      if (selector === '[data-focus-key]') return Boolean(node.dataset.focusKey)
      if (selector === '[data-modal-focus]') return node.attributes.has('data-modal-focus')
      return false
    }
    const found = []
    const visit = (node) => {
      for (const child of node.children) {
        if (matches(child)) found.push(child)
        visit(child)
      }
    }
    visit(this)
    return found
  }
}

class FakeDocument {
  activeElement = null

  createElement(tagName) {
    return new FakeElement(tagName, this)
  }
}

function createUi(context = {}) {
  const document = new FakeDocument()
  const host = document.createElement('div')
  const dispose = mount(host, { workspace: '/workspace/demo', contextKey: 'demo', ...context })
  const app = host.children.find((child) => child.className === 'project-ui')
  return { app, dispose }
}

function input(app, id, value) {
  const node = app.querySelector(`#${id}`)
  node.value = value
  node.dispatchEvent({ type: 'input' })
}

function openCreate(app) {
  const toggle = app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey === 'toggle-create-project')
  if (toggle?.getAttribute('aria-expanded') !== 'true') toggle?.dispatchEvent({ type: 'click' })
}

async function submit(app) {
  openCreate(app)
  app.querySelector('.project-ui__create-form').dispatchEvent({ type: 'submit', preventDefault() {} })
  await new Promise((resolve) => setImmediate(resolve))
}

test('project creation requires a name and a safe workspace-relative directory', async () => {
  let calls = 0
  const { app, dispose } = createUi({ onCreateProject: async () => { calls += 1 } })
  input(app, 'project-ui-create-name-1', '   ')
  input(app, 'project-ui-create-directory-1', '../outside')
  await submit(app)

  assert.equal(calls, 0)
  assert.equal(app.querySelector('#project-ui-create-name-1').getAttribute('aria-invalid'), 'true')
  assert.equal(app.querySelector('#project-ui-create-directory-1').getAttribute('aria-invalid'), 'true')
  assert.equal(app.querySelector('.project-ui__notice').dataset.kind, 'warning')

  for (const directory of ['/absolute', 'safe//child', 'safe/./child', 'safe/%2e%2e/child', 'safe%2fchild', 'safe/%5cchild', 'safe/%00child', 'safe/%3a/child', 'C:/outside', 'safe\\child', 'safe\0child']) {
    input(app, 'project-ui-create-name-1', 'Demo')
    input(app, 'project-ui-create-directory-1', directory)
    await submit(app)
    assert.equal(calls, 0, `rejected unsafe directory: ${directory}`)
  }
  dispose()
})

test('project creation submits the user values and treats the strict queued receipt as pending', async () => {
  const requests = []
  const { app, dispose } = createUi({
    onCreateProject: async (request) => {
      requests.push(request)
      return { status: 'queued', service: 'ai-session', accepted: true }
    },
  })
  input(app, 'project-ui-create-name-2', 'Sample project')
  input(app, 'project-ui-create-directory-2', 'projects/sample')
  await submit(app)

  assert.equal(requests.length, 1)
  assert.equal(requests[0].name, 'Sample project')
  assert.equal(requests[0].directory, 'projects/sample')
  assert.equal(requests[0].workspace, '/workspace/demo')
  assert.equal(requests[0].contextKey, 'demo')
  const notice = app.querySelector('.project-ui__notice')
  assert.equal(notice.dataset.kind, 'info')
  assert.match(notice.textContent, /已排队/)
  assert.match(notice.textContent, /不代表目录已经创建/)
  assert.match(notice.textContent, /不会切换当前 AiCode 工作区/)
  assert.equal(app.querySelector('#project-ui-create-name-2').value, 'Sample project')
  assert.equal(app.querySelector('.project-ui__item'), null)
  dispose()
})

test('project creation reports created directory and queued AI task separately', async () => {
  const created = createUi({ onCreateProject: async () => ({
    status: 'created-and-queued',
    directory: '/workspace/demo/projects/created',
    task: { status: 'queued', service: 'ai-session', accepted: true },
  }) })
  input(created.app, 'project-ui-create-name-3', 'Created and queued')
  input(created.app, 'project-ui-create-directory-3', 'projects/created')
  await submit(created.app)
  assert.equal(created.app.querySelector('.project-ui__notice').dataset.kind, 'success')
  assert.match(created.app.querySelector('.project-ui__notice').textContent, /目录已创建/)
  assert.match(created.app.querySelector('.project-ui__notice').textContent, /AI实现任务已排队/)
  assert.equal(created.app.querySelector('#project-ui-create-name-3').value, '')
  created.dispose()
})

test('project entry defaults to browsing and keeps project creation collapsed', () => {
  const { app, dispose } = createUi()
  assert.ok(app.querySelectorAll('[data-focus-key]').some((node) => node.dataset.focusKey === 'project-view-browse'))
  assert.ok(app.querySelectorAll('[data-focus-key]').some((node) => node.dataset.focusKey === 'project-view-recent'))
  assert.equal(app.querySelector('.project-ui__create-body').hidden, true)
  assert.match(app.textContent, /打开我的项目/)
  dispose()
})

test('project browser loads the workspace root and exposes only HTML entries as open targets', async () => {
  const browseRequests = []
  const openRequests = []
  const { app, dispose } = createUi({
    onBrowseFiles: async (request) => {
      browseRequests.push(request)
      return [
        { name: 'index.html', path: '/workspace/demo/index.html', isDirectory: false },
        { name: 'src', path: '/workspace/demo/src', isDirectory: true },
        { name: 'notes.md', path: '/workspace/demo/notes.md', isDirectory: false },
      ]
    },
    onOpenPath: async (request) => { openRequests.push(request); return true },
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(browseRequests.length, 1)
  assert.equal(browseRequests[0].path, '')
  const treeNames = app.querySelectorAll('.project-ui__tree-name').map((node) => node.textContent)
  assert.deepEqual(treeNames, ['index.html', 'src', 'notes.md'])
  const openHtml = app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey?.startsWith('tree-open-'))
  assert.ok(openHtml)
  assert.equal(openHtml.textContent, '打开 HTML')
  openHtml.dispatchEvent({ type: 'click' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(openRequests[0].path, '/workspace/demo/index.html')
  assert.equal(app.querySelector('.project-ui__notice').dataset.kind, 'success')
  dispose()
})

test('recent view has a clear in-session empty state and can switch back to browsing', () => {
  const { app, dispose } = createUi({ projectView: 'recent' })
  assert.match(app.textContent, /还没有记录/)
  const browse = app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey === 'project-view-browse')
  browse.dispatchEvent({ type: 'click' })
  assert.match(app.textContent, /文件树/)
  const recent = app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey === 'project-view-recent')
  recent.dispatchEvent({ type: 'click' })
  assert.match(app.textContent, /还没有记录/)
  dispose()
})

test('project panel follows the host theme and keeps controls touch-sized', () => {
  const { app, dispose } = createUi()
  const style = app.parentNode.children.find((node) => node.tagName === 'STYLE')
  assert.match(style.textContent, /html\[data-theme="dark"\] \.project-ui/)
  assert.match(style.textContent, /\.project-ui button\.project-ui__button--primary[^}]*color: #fff/)
  assert.match(style.textContent, /\.project-ui button \{ min-width: 44px; min-height: 44px;/)
  assert.match(style.textContent, /\.project-ui__layout--single \{ grid-template-columns: minmax\(0, 1fr\); \}/)
  dispose()
})

test('empty screen list is omitted when no screen operation is available', () => {
  const { app, dispose } = createUi()
  assert.equal(app.querySelector('.project-ui__card-title')?.textContent, '打开我的项目')
  assert.doesNotMatch(app.textContent, /屏幕列表|暂无屏幕/)
  assert.match(app.querySelector('.project-ui__layout').className, /project-ui__layout--single/)
  dispose()
})

test('screen list remains available while the host can load screens', async () => {
  const { app, dispose } = createUi({ onListScreens: async () => [] })
  await new Promise((resolve) => setImmediate(resolve))
  assert.match(app.textContent, /屏幕列表/)
  assert.match(app.textContent, /暂无屏幕/)
  dispose()
})

test('recent view opens a scoped HTML path and reports failed confirmation', async () => {
  const requests = []
  const { app, dispose } = createUi({
    projectView: 'recent',
    recentOpened: [{ path: 'src/index.html', openedAt: 100 }],
    onOpenPath: async (request) => { requests.push(request); return requests.length === 1 },
  })
  const open = app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey === 'recent-open-src/index.html')
  assert.ok(open)
  open.dispatchEvent({ type: 'click' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(requests[0].path, 'src/index.html')
  assert.equal(app.querySelector('.project-ui__notice').dataset.kind, 'success')
  const openAgain = app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey === 'recent-open-src/index.html')
  openAgain.dispatchEvent({ type: 'click' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(app.querySelector('.project-ui__notice').dataset.kind, 'error')
  assert.match(app.querySelector('.project-ui__notice').textContent, /未能确认/)
  dispose()
})

test('confirmed project creation highlights entering design and uses the real navigation callback', async () => {
  const navigations = []
  const { app, dispose } = createUi({
    navigate: (route) => { navigations.push(route) },
    onCreateProject: async () => ({ status: 'created' }),
  })
  const nameInput = app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey === 'create-project-name')
  const directoryInput = app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey === 'create-project-directory')
  nameInput.value = 'Ready project'
  nameInput.dispatchEvent({ type: 'input' })
  directoryInput.value = 'projects/ready'
  directoryInput.dispatchEvent({ type: 'input' })
  await submit(app)
  const enterDesign = app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey === 'enter-design')
  assert.ok(enterDesign)
  assert.match(enterDesign.textContent, /进入设计/)
  enterDesign.dispatchEvent({ type: 'click' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(navigations, ['edit'])
  dispose()
})

test('project creation reports confirmed creation and callback failures without guessing', async () => {
  const success = createUi({ onCreateProject: async () => ({ status: 'created' }) })
  const successName = success.app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey === 'create-project-name')
  const successDirectory = success.app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey === 'create-project-directory')
  successName.value = 'Created project'
  successName.dispatchEvent({ type: 'input' })
  successDirectory.value = 'projects/created'
  successDirectory.dispatchEvent({ type: 'input' })
  await submit(success.app)
  assert.equal(success.app.querySelector('.project-ui__notice').dataset.kind, 'success')
  assert.match(success.app.querySelector('.project-ui__notice').textContent, /已确认创建/)
  assert.equal(success.app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey === 'create-project-name').value, '')
  success.dispose()

  const failure = createUi({ onCreateProject: async () => { throw new Error('runtime denied') } })
  const failureName = failure.app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey === 'create-project-name')
  const failureDirectory = failure.app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey === 'create-project-directory')
  failureName.value = 'Rejected project'
  failureName.dispatchEvent({ type: 'input' })
  failureDirectory.value = 'projects/rejected'
  failureDirectory.dispatchEvent({ type: 'input' })
  await submit(failure.app)
  assert.equal(failure.app.querySelector('.project-ui__notice').dataset.kind, 'error')
  assert.match(failure.app.querySelector('.project-ui__notice').textContent, /runtime denied/)
  assert.equal(failure.app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey === 'create-project-name').value, 'Rejected project')
  failure.dispose()
})

test('新建与最近打开可返回原位，保留草稿且只有接入真实能力才提供入口', async () => {
  const routes = []
  let back
  const { app, dispose } = createUi({
    projectView: 'recent', sessionId: 's',
    navigate: (route) => routes.push(route),
    registerSystemBackHandler: (fn) => { back = fn; return () => { back = null } },
    aicode: { context() {}, chat: { sendMessage() {}, getRunState() {} } },
    onCreateProject: async () => ({ status: 'queued', service: 'ai-session', accepted: true }),
  })
  const control = (key) => app.querySelectorAll('[data-focus-key]').find((node) => node.dataset.focusKey === key)
  openCreate(app)
  assert.equal(control('toggle-create-project').getAttribute('aria-pressed'), 'true')
  control('go-new-design').dispatchEvent({ type: 'click' })
  input(app, control('create-project-name').id, '我的页面')
  input(app, control('create-project-directory').id, 'projects/demo')
  assert.equal(back(), true)
  assert.equal(control('project-view-recent').getAttribute('aria-pressed'), 'true')
  assert.equal(app.ownerDocument.activeElement, control('toggle-create-project'))
  assert.equal(back(), false)
  assert.equal(control('create-project-name').value, '我的页面')
  await submit(app)
  assert.equal(control('enter-design'), undefined)
  control('go-run-progress').dispatchEvent({ type: 'click' })
  assert.deepEqual(routes, ['new-design', 'run-progress'])
  dispose()
  assert.equal(back, null)
  const unavailable = createUi({ navigate: () => {} })
  openCreate(unavailable.app)
  assert.doesNotMatch(unavailable.app.textContent, /新建设计|查看进度/)
  assert.equal(unavailable.app.querySelector('.project-ui__button--primary').disabled, true)
  unavailable.dispose()
})

test('文件树失败仅显示固定诊断与对应建议，不把无效结果当空目录，也不回显原始错误', async () => {
  const raw = 'host.bash /private/work stdout stack #pair=secret'
  for (const [code, hint] of [
    ['FS_STAT_FAILED', /读取文件状态/], ['FS_STAT_INVALID', /文件状态不完整/], ['FS_PATH_UNVERIFIED', /路径安全/],
    ['FS_NOT_FOUND', /不存在/], ['FS_NOT_DIRECTORY', /不是目录/], ['FS_LIST_FAILED', /目录列表/],
    ['FS_LIST_INVALID', /目录列表格式/], ['FS_LIST_TOO_LARGE', /500 项/], ['FS_CONTEXT_CHANGED', /上下文已变化/],
    ['CONNECTION_EXPIRED', /连接已过期/], ['CONNECTION_LOST', /连接已中断/], ['constructor', /目录列表/],
  ]) {
    const { app, dispose } = createUi({ onBrowseFiles: async () => { throw Object.assign(new Error(raw), { code }) } })
    await new Promise(resolve => setImmediate(resolve))
    const alert = app.querySelector('.project-ui__state--error')
    assert.equal(alert.getAttribute('role'), 'alert')
    assert.match(alert.textContent, /文件树读取失败/)
    assert.match(alert.textContent, hint)
    assert.match(alert.textContent, /重试/)
    assert.doesNotMatch(app.textContent, /host\.bash|private|stdout|stack|secret|constructor/)
    dispose()
  }
  for (const [result, hint] of [[{ entries: {} }, /格式有误/], [{ entries: [], truncated: true }, /目录过大/],
    [{ ok: false, message: raw, code: 'FS_PATH_UNVERIFIED' }, /路径安全/]]) {
    const { app, dispose } = createUi({ onBrowseFiles: async () => result })
    await new Promise(resolve => setImmediate(resolve))
    assert.match(app.textContent, hint)
    assert.doesNotMatch(app.textContent, /目录为空|private|secret/)
    dispose()
  }
})

test('根目录与子目录分别重试，成功后清除失败提示并显示真实空目录', async () => {
  const paths = []
  const { app, dispose } = createUi({ onBrowseFiles: async ({ path }) => {
    paths.push(path)
    if (paths.length % 2 === 1) throw Object.assign(new Error('private-command'), { code: 'FS_PATH_UNVERIFIED' })
    return path ? [] : [{ name: 'assets', path: '/workspace/demo/assets', isDirectory: true }]
  } })
  const flush = () => new Promise(resolve => setImmediate(resolve))
  const click = async button => { button.dispatchEvent({ type: 'click' }); await flush() }
  const retry = () => app.querySelectorAll('.project-ui__button').find(node => node.textContent === '重试')
  await flush()
  assert.match(app.textContent, /文件树读取失败/)
  await click(retry())
  assert.doesNotMatch(app.textContent, /文件树读取失败|private-command/)
  await click(app.querySelector('.project-ui__tree-toggle'))
  const alert = app.querySelector('.project-ui__tree-error')
  assert.equal(alert.getAttribute('role'), 'alert')
  assert.match(alert.textContent, /路径安全/)
  assert.doesNotMatch(app.textContent, /private-command/)
  await click(retry())
  assert.deepEqual(paths, ['', '', '/workspace/demo/assets', '/workspace/demo/assets'])
  assert.match(app.textContent, /目录为空/)
  assert.doesNotMatch(app.textContent, /路径安全|重试/)
  dispose()
})
