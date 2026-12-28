import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const script = await readFile(new URL('../src/ui/browser-bridge.js', import.meta.url), 'utf8')
const flush = () => new Promise(resolve => setImmediate(resolve))
const plain = value => JSON.parse(JSON.stringify(value))
const token = 'b'.repeat(43)
const ticket = 'a'.repeat(43)

function fixture({ origin = 'http://127.0.0.1:12345', pathname = '/pages/studio.html', hash = `#pair=${ticket}`, respond, now = Date.now } = {}) {
  const events = new Map()
  const calls = []
  const timers = new Map()
  const nodes = []
  let sequence = 0
  let pushes = 0
  let backs = 0
  const replaces = []
  let currentState = null
  let pollResult = { dock: false, current: null, binding: 0, commands: [], job: null }
  const location = { origin, pathname, hash }
  const watched = new Map()
  const views = Object.fromEntries(['app', 'workbench-view', 'live-view'].map(id => [id, {
    id, hidden: id === 'live-view', children: [],
    prepend(node) {
      node.remove()
      this.children.unshift(node)
      node.parentNode = this
    },
  }]))
  const document = {
    hidden: false,
    getElementById: id => views[id],
    createElement() {
      const node = {
        style: {},
        attributes: {},
        setAttribute(name, value) { this.attributes[name] = value },
        remove() {
          if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1)
          this.parentNode = null
        },
        textContent: '',
      }
      nodes.push(node)
      return node
    },
    addEventListener(name, handler) { events.set(`document:${name}`, handler) },
    dispatchEvent(event) { events.get(`document:${event.type}`)?.(event) },
  }
  const history = {
    get state() { return currentState },
    back() { backs++ },
    pushState(value, _title, path) { pushes++; currentState = value; if (path) location.pathname = path },
    replaceState(value, _title, path) { replaces.push(path); currentState = value; location.hash = ''; if (path) location.pathname = path },
  }
  const window = {
    top: null,
    location,
    history,
    document,
    MutationObserver: class {
      constructor(callback) { this.callback = callback }
      observe(node, options) {
        assert.deepEqual(plain(options), { attributeFilter: ['hidden'] })
        watched.set(node, this.callback)
      }
      disconnect() { watched.clear() }
    },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init.detail } },
    addEventListener(name, handler) {
      const list = events.get(`window:${name}`) || []
      list.push(handler)
      events.set(`window:${name}`, list)
    },
    dispatchEvent(event) {
      for (const handler of events.get(`window:${event.type}`) || []) handler(event)
    },
    fetch: async (url, options) => {
      const body = JSON.parse(options.body)
      calls.push({ url, body, headers: options.headers })
      const response = respond ? await respond({ url, body, options, calls, setPollResult }) : defaultResponse(url, body)
      return {
        status: response.status ?? 200,
        ok: (response.status ?? 200) >= 200 && (response.status ?? 200) < 300,
        async json() { return response.envelope ?? { ok: true, result: response.result } },
      }
    },
  }
  window.top = window
  const setPollResult = next => { pollResult = next }
  function defaultResponse(url, body) {
    if (url === '/api/pair') return { result: { token, context: { workspace: '/work', contextKey: 'scope' }, dock: false, current: null } }
    if (body.method === 'poll') return { result: pollResult }
    if (body.method === 'context') return { result: { workspace: '/work', contextKey: 'scope', visible: true } }
    if (body.method === 'invoke') return { result: { ok: true, handler: body.args.handler } }
    if (body.method === 'toolResult') return { result: { accepted: true } }
    if (body.method === 'current') return { result: { accepted: true } }
    return { result: { ok: true, method: body.method } }
  }
  const context = {
    window,
    document,
    AbortController,
    Date: { now },
    setTimeout(handler, delay) { const id = ++sequence; timers.set(id, { handler, delay }); return id },
    clearTimeout(id) { timers.delete(id) },
  }
  runInNewContext(script, context)
  const runTimer = async delay => {
    const found = [...timers.entries()].find(([, timer]) => delay === undefined || timer.delay === delay)
    if (!found) return false
    const [id, timer] = found
    timers.delete(id)
    timer.handler()
    await flush()
    return true
  }
  function pop(state) {
    currentState = state
    window.dispatchEvent({ type: 'popstate', state })
  }
  return { window, document, history, calls, timers, nodes, views, watched, runTimer, setPollResult, pop, get backs() { return backs }, get pushes() { return pushes }, get replaces() { return replaces } }
}

test('安全配对、context 和受限 wrapper 映射到官方调用协议', async () => {
  const page = fixture()
  await flush()
  const { aicode } = page.window
  assert.deepEqual(page.replaces, ['/pages/studio.html'])
  assert.deepEqual(plain(page.calls[0]), {
    url: '/api/pair', body: { pair: ticket }, headers: { 'Content-Type': 'application/json' },
  })
  assert.deepEqual(await aicode.context(), { workspace: '/work', contextKey: 'scope', visible: true })
  await aicode.invoke('ui.studio.preview', { path: '/work/page.html' })
  await aicode.fs.read('/work/page.html', { contextKey: 'scope' })
  await aicode.chat.createSession({ title: '设计' })
  await aicode.clipboard.write('文本')
  await aicode.share.text('文本', { title: '页面' })
  assert.deepEqual(page.calls.slice(1).map(item => [item.body.method, item.body.args]), [
    ['context', {}],
    ['invoke', { handler: 'ui.studio.preview', args: { path: '/work/page.html' } }],
    ['fs.read', { contextKey: 'scope', path: '/work/page.html' }],
    ['chat.createSession', { title: '设计' }],
    ['clipboard.write', { text: '文本' }],
    ['share.text', { title: '页面', text: '文本' }],
  ])
  await assert.rejects(aicode.invoke('chat.deleteSession', { sessionId: 's1' }), /不支持/)
  await assert.rejects(aicode.browser.request('close', {}), /不支持/)
})

test('文件树桥只传递固定错误码，区分失联与配对过期并拒绝原始异常正文', async () => {
  let status = 400, code
  const page = fixture({ respond({ url }) {
    if (url === '/api/pair') return { result: { token, context: { workspace: '/work', contextKey: 'scope' } } }
    if (status === 0) throw new Error('internal /private/path')
    return { status, envelope: { ok: false, code, message: 'internal /private/path' } }
  } })
  await flush()
  const { aicode } = page.window
  for (const [method, raw, expected] of [
    ['stat', 'FS_STAT_INVALID', 'FS_STAT_INVALID'], ['stat', 'FS_PATH_UNVERIFIED', 'FS_PATH_UNVERIFIED'],
    ['stat', 'FS_NOT_FOUND', 'FS_NOT_FOUND'], ['stat', 'FS_NOT_DIRECTORY', 'FS_NOT_DIRECTORY'],
    ['list', 'FS_LIST_TOO_LARGE', 'FS_LIST_TOO_LARGE'], ['list', 'FS_LIST_INVALID', 'FS_LIST_INVALID'],
    ['list', 'FS_CONTEXT_CHANGED', 'FS_CONTEXT_CHANGED'], ['stat', 'constructor', 'FS_STAT_FAILED'],
    ['list', '__proto__', 'FS_LIST_FAILED'], ['list', ['FS_NOT_FOUND'], 'FS_LIST_FAILED'],
  ]) {
    code = raw
    await assert.rejects(aicode.fs[method]('/work'), error => {
      assert.equal(error.code, expected)
      assert.doesNotMatch(error.message, /internal|private|constructor|__proto__/)
      return true
    })
  }
  await assert.rejects(aicode.context(), { code: 'FS_CONTEXT_CHANGED' })
  status = 0
  await assert.rejects(aicode.fs.list('/work'), { code: 'CONNECTION_LOST', message: /连接已中断/ })
  status = 403
  await assert.rejects(aicode.fs.stat('/work'), { code: 'CONNECTION_EXPIRED' })
  await assert.rejects(aicode.context(), { code: 'CONNECTION_EXPIRED' })
})

test('串行轮询只转发白名单命令并返回工具结果后才排下一轮', async () => {
  const page = fixture()
  await flush()
  const actions = []
  const states = []
  page.window.addEventListener('studio:action', event => actions.push(event.detail))
  page.window.addEventListener('studio:state', event => states.push(event.detail))
  let finish
  page.window.aicode.browser.onTool((tool, args) => new Promise(resolve => { finish = () => resolve({ tool, args }) }))
  page.setPollResult({
    dock: true,
    binding: 0,
    current: { path: '/work/page.html', title: '页面' },
    commands: [{ command: 'snapshot', path: '/work/page.html' }, { command: 'execute-script' }],
    job: { id: 'job-1', tool: 'preview_page', args: { target: '/work/page.html' } },
  })
  assert.equal(await page.runTimer(0), true)
  await flush()
  assert.deepEqual(actions, [{ command: 'snapshot', path: '/work/page.html' }])
  assert.equal(states.at(-1).connected, true)
  assert.equal(states.at(-1).dock, true)
  assert.equal(page.calls.filter(call => call.body.method === 'poll').length, 1)
  assert.equal(page.calls.some(call => call.body.method === 'toolResult'), false)
  assert.deepEqual([...page.timers.values()].map(item => item.delay), [45000])
  finish()
  await flush()
  assert.deepEqual(page.calls.find(call => call.body.method === 'toolResult').body.args, {
    id: 'job-1', result: { tool: 'preview_page', args: { target: '/work/page.html' } },
  })
  assert.equal([...page.timers.values()][0]?.delay, 1500)
})

test('浏览器返回只在应用接管后消费，断连提示可安全恢复', async () => {
  let failed = false
  const page = fixture({ respond({ url, body }) {
    if (url === '/api/pair') return { result: { token, context: {}, dock: false, current: null } }
    if (body.method === 'poll' && failed) return { status: 500, envelope: { ok: false } }
    return { result: { dock: false, current: null, commands: [], job: null } }
  } })
  await flush()
  let handled = 0
  const stop = page.window.aicode.browser.onBack(() => { handled++; return true })
  assert.equal(page.pushes, 1)
  page.window.dispatchEvent({ type: 'popstate', state: null })
  assert.equal(handled, 1)
  assert.equal(page.pushes, 2)
  page.window.dispatchEvent({ type: 'popstate', state: { studioBack: true } })
  assert.equal(handled, 1)
  stop()
  failed = true
  assert.equal(await page.runTimer(0), true)
  await flush()
  assert.equal(page.window.aicode.browser.state.connected, false)
  assert.match(page.nodes.at(-1).textContent, /连接已中断/)
  const notice = page.nodes.at(-1)
  assert.equal(notice.id, 'browser-notice')
  assert.equal(notice.style.cssText, undefined)
  assert.equal(page.views['workbench-view'].children[0], notice)
  assert.equal([...page.timers.values()][0]?.delay, 1500)
  failed = false
  assert.equal(await page.runTimer(1500), true)
  await flush()
  assert.equal(page.window.aicode.browser.state.connected, true)
  assert.equal(notice.parentNode, null)
  assert.equal(page.watched.size, 0)
})

test('断线提示独占当前视图首行，切到预览和试用只搬移提示，恢复或退出时解除监听', async () => {
  const page = fixture({ hash: '' })
  await flush()
  const { nodes, views, watched, document, window } = page
  const workbench = views['workbench-view']
  const live = views['live-view']
  const editor = { value: '未保存', selectionStart: 1, selectionEnd: 3 }
  document.activeElement = editor
  workbench.children.push(editor)
  const [notice] = nodes
  assert.equal(watched.size, 2)
  assert.deepEqual(workbench.children, [notice, editor])
  for (const [view, hidden, active] of [[workbench, true, views.app], [live, false, live], [live, true, views.app], [workbench, false, workbench]]) {
    view.hidden = hidden
    watched.get(view)()
    assert.equal(active.children[0], notice)
    assert.equal(nodes.length, 1)
    assert.equal(workbench.children.at(-1), editor)
    assert.equal(document.activeElement, editor)
  }
  window.dispatchEvent({ type: 'pagehide', persisted: true })
  assert.equal(watched.size, 2)
  window.dispatchEvent({ type: 'pagehide', persisted: false })
  assert.deepEqual(workbench.children, [editor])
  assert.equal(watched.size, 0)
})

test('试用到预览再到首页，下一次返回直接离开；首个标签留在首页可重新进入工具', async () => {
  const page = fixture()
  await flush()
  const base = page.history.state
  const chain = ['工作台首页', '安全预览', '脚本试用']
  const stop = await page.window.aicode.ui.onBack(() => chain.length > 1 && !!chain.pop())
  page.pop(base)
  assert.equal(chain.at(-1), '安全预览')
  page.pop(base)
  assert.equal(chain.at(-1), '工作台首页')
  assert.equal(page.backs, 0)
  assert.equal(page.pushes, 3)
  page.pop(base)
  assert.equal(page.pushes, 3)
  assert.equal(page.backs, 1)
  page.window.dispatchEvent({ type: 'click' })
  page.window.dispatchEvent({ type: 'click' })
  assert.equal(page.pushes, 4)
  chain.push('工具')
  page.pop(base)
  assert.equal(chain.at(-1), '工作台首页')
  assert.equal(page.backs, 1)
  stop()
  page.pop(base)
  page.window.dispatchEvent({ type: 'click' })
  assert.equal(page.pushes, 5)
  assert.equal(page.backs, 1)
})

test('同页重配两次不误退，释放首页时只跨过自身旧守卫，前进、外部状态和异常不触发连退', async () => {
  const page = fixture()
  await flush()
  const { window, history, pop } = page
  const base = history.state
  let handled = 0
  const stop = window.aicode.browser.onBack(() => ++handled === 1)
  const guards = [history.state]
  for (const token of ['j', 'k']) {
    window.location.hash = `#pair=${token.repeat(43)}`
    pop(null)
    window.dispatchEvent({ type: 'hashchange' })
    await flush()
    assert.equal(window.location.hash, '')
    assert.equal(window.aicode.browser.state.connected, true)
    guards.push(history.state)
  }
  assert.equal(page.backs, 0)
  assert.equal(handled, 0)
  pop(guards[1])
  assert.equal(handled, 1)
  assert.equal(page.backs, 0)
  assert.deepEqual(history.state, guards[2])
  pop(guards[1])
  pop(guards[0])
  pop(base)
  assert.equal(handled, 2)
  assert.equal(page.backs, 3)
  pop(guards[2])
  assert.equal(handled, 2)
  pop({ unrelated: true })
  assert.equal(page.backs, 3)
  stop()
  window.aicode.browser.onBack(() => { throw new Error('返回异常') })
  pop(base)
  assert.equal(page.backs, 3)
})

test('配对 URL 必须限定到本机工作台并擦除 URL 片段', async () => {
  const page = fixture({ origin: 'https://example.test' })
  await flush()
  assert.equal(page.calls.length, 0)
  assert.match(page.nodes[0].textContent, /未配对或已过期/)
  assert.equal(page.window.aicode.browser.state.connected, false)
  await assert.rejects(page.window.aicode.context(), /重新打开/)
})

test('仅在同源请求头传会话，当前设计只同步所需字段；不公开其他宿主能力', async () => {
  const options = []
  const page = fixture({ respond(request) {
    options.push(request.options)
    return { result: request.url === '/api/pair' ? { token, context: { contextKey: 'scope' } } : {} }
  } })
  const { aicode } = page.window
  assert.equal(page.window.location.hash, '')
  page.window.dispatchEvent({ type: 'studio:current', detail: {
    path: '/work/x.html', paths: ['/work/x.html'], title: '设计', screenId: 'x', html: '不应同步',
  } })
  await flush()
  page.window.dispatchEvent({ type: 'studio:current', detail: null })
  await flush()
  assert.deepEqual(page.calls.slice(1).map(item => item.body), [
    { method: 'current', args: { current: { path: '/work/x.html', paths: ['/work/x.html'], title: '设计', screenId: 'x' }, seq: 1, binding: 0 } },
    { method: 'current', args: { current: null, seq: 2, binding: 0 } },
  ])
  for (const [index, request] of options.entries()) {
    assert.equal(request.headers['X-Studio-Session'], index ? token : undefined)
    assert.equal(request.method, 'POST')
    assert.equal(request.mode, 'same-origin')
    assert.equal(request.credentials, 'omit')
    assert.equal(request.redirect, 'error')
    assert.equal(request.referrerPolicy, 'same-origin')
    assert.equal(request.referrer, '')
    assert.equal(request.body.includes(token), false)
  }
  assert.equal(JSON.stringify(aicode).includes(token), false)
  assert.deepEqual(Object.keys(aicode.fs).sort(), ['delete', 'list', 'mkdir', 'read', 'readBinary', 'rename', 'stat', 'write', 'writeBinary'])
  assert.deepEqual(Object.keys(aicode.chat).sort(), ['createSession', 'getRunState', 'getSession', 'listMessages', 'openSession', 'sendMessage', 'setDraft'])
  for (const method of ['call', 'poll', 'current', 'design.binding', 'toolResult', 'fs.delete', '__proto__']) {
    await assert.rejects(aicode.browser.request(method, {}), /不支持/)
  }
  assert.equal(page.calls.length, 3)
})

function bindingFixture(overrides = {}) {
  const candidate = { sessionId: 'next', candidateId: 'home' }
  const path = '/work/next.html'
  const target = { ...candidate, path, current: { path, paths: [path], screenId: 'home' } }
  let sessionId = 'original'
  const handlers = {
    'design.open': () => ({ path, siblings: [], sessionId: candidate.sessionId }),
    'design.bind': ({ seq }) => ({ ok: true, binding: seq }),
    ...overrides,
  }
  const page = fixture({ async respond({ url, body }) {
    if (url === '/api/pair') return { result: {
      token: body.pair === ticket ? token : 'r'.repeat(43), binding: 0, current: null,
      context: { workspace: '/work', contextKey: 'scope', sessionId },
    } }
    return { result: await handlers[body.method]?.(body.args) ?? { ok: true } }
  } })
  const { window, calls } = page
  const requests = () => calls.filter(call => call.url === '/api/call').map(call => call.body)
  async function report(current) {
    window.dispatchEvent({ type: 'studio:current', detail: current })
    await flush()
  }
  async function checkRestore(current, nextSession = 'original') {
    sessionId = nextSession
    const start = calls.length
    const pair = 'p'.repeat(43)
    window.location.hash = `#pair=${pair}`
    window.dispatchEvent({ type: 'hashchange' })
    await flush()
    assert.deepEqual(calls.slice(start).map(call => call.body), [
      { pair }, { method: 'current', args: { current, seq: 1, binding: 0 } },
    ])
  }
  return { page, browser: window.aicode.browser, candidate, target, requests, report, checkRestore }
}

test('原会话入口请求只提交已确认的绑定、所选会话和一次性标识', async () => {
  const { browser, candidate, requests } = bindingFixture()
  await flush()
  await browser.request('design.assist', { ...candidate, text: '不传递', binding: 77, mode: 'prepare' })
  assert.deepEqual(requests().at(-1), { method: 'design.assist', args: { ...candidate, binding: 0 } })
})

test('运行日志始终取桥确认的绑定，忽略外部传入的绑定和多余内容', async () => {
  const { browser, target, requests } = bindingFixture()
  await flush()
  await browser.request('diagnostics.list', { binding: 77, path: '不传递' })
  await browser.request('design.bind', target)
  browser.diagnose('snapshot.refresh')
  await flush()
  await browser.request('diagnostics.clear', { binding: 0, text: '不传递' })
  assert.deepEqual(requests().filter(r => r.method.startsWith('diagnostics.')), [
    { method: 'diagnostics.list', args: { binding: 0 } },
    { method: 'diagnostics.event', args: { event: 'snapshot.refresh', binding: 1 } },
    { method: 'diagnostics.clear', args: { binding: 1 } },
  ])
})

test('只核验候选页或绑定明确失败时，换票只补报原页面，不回查或提交目标', async () => {
  const current = { path: '/work/original.html' }
  for (const submit of [false, true]) {
    const { browser, candidate, target, requests, report, checkRestore } = bindingFixture({ 'design.bind': () => ({ ok: false }) })
    await flush()
    await report(current)
    assert.equal((await browser.request('design.open', candidate)).path, target.path)
    const expected = [
      { method: 'current', args: { current, seq: 1, binding: 0 } },
      { method: 'design.open', args: { ...candidate, seq: 2 } },
    ]
    if (submit) {
      assert.equal((await browser.request('design.bind', target)).ok, false)
      expected.push({ method: 'design.bind', args: { ...target, seq: 3 } })
    }
    assert.deepEqual(requests(), expected)
    await checkRestore(current)
  }
})

test('绑定和 current 联合提交一次，选区与快照沿用确认的绑定序号，换票从零绑定重新补报', async () => {
  const { browser, candidate, target, requests, checkRestore } = bindingFixture()
  await flush()
  const selection = { path: target.path, name: '标题' }
  const snapshot = { path: target.path, image: 'data:image/png;base64,AAAA' }
  await browser.request('design.selection', selection)
  await browser.request('snapshot', snapshot)
  await browser.request('design.open', candidate)
  assert.equal((await browser.request('design.bind', target)).ok, true)
  await browser.request('design.selection', selection)
  await browser.request('snapshot', snapshot)
  assert.deepEqual(requests(), [
    { method: 'design.selection', args: { ...selection, binding: 0 } },
    { method: 'snapshot', args: { ...snapshot, binding: 0 } },
    { method: 'design.open', args: { ...candidate, seq: 1 } },
    { method: 'design.bind', args: { ...target, seq: 2 } },
    { method: 'design.selection', args: { ...selection, binding: 2 } },
    { method: 'snapshot', args: { ...snapshot, binding: 2 } },
  ])
  await checkRestore(target.current, target.sessionId)
})

test('绑定回执丢失只回查一次，提交序号、会话、页面一致才恢复成功', async () => {
  const previous = { path: '/work/original.html' }
  const cases = [null, { binding: 2 }, { sessionId: 'other' }, { current: { path: previous.path } }, { current: { screenId: 'other' } }]
  for (const mismatch of cases) {
    const { browser, candidate, target, requests, report, checkRestore } = bindingFixture({
      'design.bind'() { throw new Error('回执丢失') },
      'design.binding': () => ({
        binding: 3, sessionId: target.sessionId, ...mismatch,
        current: { ...target.current, ...mismatch?.current },
      }),
    })
    await flush()
    await report(previous)
    await browser.request('design.open', candidate)
    const pending = browser.request('design.bind', target)
    if (mismatch) await assert.rejects(pending)
    else assert.equal((await pending).ok, true)
    const current = mismatch ? previous : target.current
    await browser.request('design.selection', { path: current.path })
    assert.deepEqual(requests(), [
      { method: 'current', args: { current: previous, seq: 1, binding: 0 } },
      { method: 'design.open', args: { ...candidate, seq: 2 } },
      { method: 'design.bind', args: { ...target, seq: 3 } },
      { method: 'design.binding', args: { seq: 4 } },
      { method: 'design.selection', args: { path: current.path, binding: mismatch ? 0 : 3 } },
    ])
    await checkRestore(current, mismatch ? 'original' : target.sessionId)
  }
})

test('同路径下序号已推进或绑定已更换时，旧轮询不派发命令，最新命令仍可投递', async () => {
  let release
  const { page, browser, candidate, target, report, requests } = bindingFixture({
    poll: () => new Promise(resolve => { release = resolve }),
  })
  await flush()
  const actions = []
  const { current } = target
  const command = { command: 'snapshot', path: current.path }
  async function finishPoll(binding) {
    release({ binding, current, commands: [command] })
    await flush()
  }
  page.window.addEventListener('studio:action', event => actions.push(event.detail))
  await report(current)
  assert.equal(await page.runTimer(0), true)
  await browser.request('design.open', candidate)
  await browser.request('design.bind', target)
  await finishPoll(0)
  assert.deepEqual(actions, [])
  assert.equal(await page.runTimer(), true)
  await finishPoll(0)
  assert.deepEqual(actions, [])
  assert.equal(await page.runTimer(), true)
  await report(current)
  assert.deepEqual(requests().at(-1), { method: 'current', args: { current, seq: 4, binding: 3 } })
  await finishPoll(3)
  assert.deepEqual(actions, [])
  assert.equal(await page.runTimer(), true)
  await finishPoll(3)
  assert.deepEqual(actions, [command])
})

test('后台 5 秒轮询，恢复时立即同步，生命周期可注销，退出后不再请求', async () => {
  const page = fixture()
  await flush()
  const received = []
  const stop = page.window.aicode.events.on(event => received.push(plain(event)))
  page.document.hidden = true
  page.document.dispatchEvent({ type: 'visibilitychange' })
  assert.deepEqual([...page.timers.values()].map(item => item.delay), [5000])
  assert.equal(await page.runTimer(5000), true)
  assert.deepEqual(page.calls.at(-1).body, { method: 'poll', args: { tools: false, visible: false } })
  page.document.hidden = false
  page.document.dispatchEvent({ type: 'visibilitychange' })
  assert.equal(await page.runTimer(0), true)
  assert.deepEqual(page.calls.at(-1).body, { method: 'poll', args: { tools: false, visible: true } })
  assert.deepEqual(received, [
    { name: 'ui.lifecycle', payload: { reason: 'hidden', visible: false, contextKey: 'scope' } },
    { name: 'ui.lifecycle', payload: { reason: 'resumed', visible: true, contextKey: 'scope' } },
  ])
  stop()
  page.document.dispatchEvent({ type: 'visibilitychange' })
  assert.equal(received.length, 2)
  page.window.dispatchEvent({ type: 'pagehide', persisted: false })
  assert.equal(page.timers.size, 0)
  await assert.rejects(page.window.aicode.context(), /重新打开/)
})

test('同页重新配对不会误消费返回：同范围补报当前页面，替换请求头并恢复生命周期', async () => {
  const replacement = 'M'.repeat(43)
  const next = 'd'.repeat(43)
  const context = { workspace: '/work', contextKey: 'scope' }
  const page = fixture({ respond({ url, body }) {
    if (url === '/api/pair') return { result: { token: body.pair === ticket ? token : replacement, context, current: null } }
    return { result: {} }
  } })
  await flush()
  const { window, history, calls } = page
  const events = []
  window.aicode.events.on(event => events.push(event.payload.reason))
  let backs = 0
  await window.aicode.ui.onBack(() => { backs++; return true })
  const oldBack = history.state
  const current = { path: '/work/a.html', title: 'a' }
  window.dispatchEvent({ type: 'studio:current', detail: current })
  await flush()
  window.location.hash = `#pair=${next}`
  window.dispatchEvent({ type: 'popstate', state: null })
  assert.equal(window.location.hash, '')
  window.dispatchEvent({ type: 'hashchange' })
  await flush()
  assert.equal(backs, 0)
  assert.equal(history.state.studioBack, true)
  assert.notEqual(history.state.backRevision, oldBack.backRevision)
  assert.deepEqual(events, ['resumed'])
  assert.equal(window.aicode.browser.state.connected, true)
  assert.deepEqual(calls.map(({ url, body, headers }) => [url, body, headers['X-Studio-Session']]), [
    ['/api/pair', { pair: ticket }, undefined],
    ['/api/call', { method: 'current', args: { current, seq: 1, binding: 0 } }, token],
    ['/api/pair', { pair: next }, undefined],
    ['/api/call', { method: 'current', args: { current, seq: 1, binding: 0 } }, replacement],
  ])
  window.dispatchEvent({ type: 'popstate', state: oldBack })
  assert.equal(backs, 1)
  assert.equal(await page.runTimer(0), true)
})

test('同标签配对收到的 last 不是活动页面；同路径时补报本地 current，供试用与悬浮对照', async () => {
  const context = { workspace: '/work', contextKey: 'scope' }
  const current = { path: '/work/a.html', title: '正在编辑', paths: ['/work/a.html'], screenId: 'first' }
  let active
  const page = fixture({ respond({ url, body }) {
    if (url === '/api/pair') {
      active = null
      return { result: { token, context, current: { path: current.path, title: '上次打开' } } }
    }
    if (body.method === 'current') active = body.args.current
    if (body.method === 'live' && body.args.path !== active?.path) return { status: 400 }
    return { result: { ok: true } }
  } })
  await flush()
  const { window } = page
  assert.equal(active, null)
  window.dispatchEvent({ type: 'studio:current', detail: current })
  await flush()
  window.location.hash = `#pair=${'R'.repeat(43)}`
  window.dispatchEvent({ type: 'hashchange' })
  await flush()
  assert.deepEqual(active, current)
  assert.deepEqual(await window.aicode.browser.request('live', { path: current.path }), { ok: true })
  assert.equal(page.calls.filter(call => call.body.method === 'current').length, 2)
})

test('跨工作区、跨 contextKey 或缺少范围的票据都不能接管旧页面', async () => {
  const initial = { workspace: '/work', contextKey: 'scope' }
  const mismatches = [{ ...initial, workspace: '/else' }, { ...initial, contextKey: 'other' }, {}]
  for (const changed of mismatches) {
    const page = fixture({ respond({ body }) {
      return { result: { token, context: body.pair === ticket ? initial : changed } }
    } })
    await flush()
    const { window } = page
    window.dispatchEvent({ type: 'studio:current', detail: { path: '/work/a.html' } })
    await flush()
    window.location.hash = `#pair=${'n'.repeat(43)}`
    window.dispatchEvent({ type: 'hashchange' })
    await flush()
    assert.equal(window.location.hash, '')
    assert.equal(window.aicode.browser.state.connected, false)
    assert.match(page.nodes.at(-1).textContent, /工作区已变更.*保留草稿/)
    assert.equal(page.timers.size, 0)
    await assert.rejects(window.aicode.context(), /重新打开/)
    assert.equal(page.calls.length, 3)
  }
})

test('同页换票中止旧请求，过期响应不会断开新连接或覆盖服务端当前设计', async () => {
  let release, oldSignal
  const current = { path: '/work/second.html' }
  const page = fixture({ respond({ url, body, options }) {
    if (url === '/api/pair') return { result: { token, context: { workspace: '/work', contextKey: 'scope' }, current } }
    if (body.method !== 'poll') return { result: {} }
    oldSignal = options.signal
    return new Promise(resolve => { release = () => resolve({ status: 403 }) })
  } })
  await flush()
  const { window } = page
  window.dispatchEvent({ type: 'studio:current', detail: { path: '/work/first.html' } })
  await page.runTimer(0)
  window.location.hash = `#pair=${'X'.repeat(43)}`
  window.dispatchEvent({ type: 'hashchange' })
  await flush()
  assert.equal(oldSignal.aborted, true)
  release()
  await flush()
  assert.equal(window.aicode.browser.state.connected, true)
  assert.deepEqual(window.aicode.browser.state.current, current)
  assert.equal(page.calls.filter(item => item.body.method === 'current').length, 1)
  assert.deepEqual([...page.timers.values()].map(item => item.delay), [0])
})

test('注册工具不等待原间隔；有在途轮询时只在返回后补发一次', async () => {
  let finish
  const page = fixture({ respond({ url, body }) {
    if (url === '/api/pair') return { result: { token } }
    if (body.method === 'poll' && !body.args.tools) return new Promise(resolve => { finish = () => resolve({ result: {} }) })
    return { result: {} }
  } })
  await flush()
  await page.runTimer(0)
  const stop = page.window.aicode.browser.onTool(() => {})
  assert.equal(await page.runTimer(0), false)
  finish()
  await flush()
  assert.equal(await page.runTimer(0), true)
  assert.equal(page.calls.at(-1).body.args.tools, true)
  assert.deepEqual([...page.timers.values()].map(item => item.delay), [1500])
  stop()
  page.window.aicode.browser.onTool(() => {})
  assert.deepEqual([...page.timers.values()].map(item => item.delay), [0])
})

test('后台仅接收无需确认的工作，交接及导入引导用户到前台确认', async () => {
  const page = fixture()
  const handled = []
  await flush()
  page.document.hidden = true
  page.document.dispatchEvent({ type: 'visibilitychange' })
  page.window.aicode.browser.onTool(tool => { handled.push(tool); return { text: '已检查' } })
  const jobs = ['check_design', 'handoff_design', 'save_frame']
  for (const [index, tool] of jobs.entries()) {
    page.setPollResult({ job: { id: String(index), tool, args: {} } })
    assert.equal(await page.runTimer(index === 0 ? 0 : 5000), true)
    assert.deepEqual(page.calls.at(-2).body, { method: 'poll', args: { tools: true, visible: false } })
    assert.equal(page.calls.at(-1).body.method, 'toolResult')
    const reply = page.calls.at(-1).body.args
    assert.equal(reply.id, String(index))
    if (index === 0) assert.equal(reply.result.text, '已检查')
    else assert.match(reply.error, /前台.*确认/)
  }
  assert.deepEqual(handled, ['check_design'])
})

test('工具超时中止信号并只回传一次错误，不转发迟到的确认结果', async () => {
  const page = fixture()
  await flush()
  let signal, finish
  page.window.aicode.browser.onTool((_tool, _args, current) => new Promise(resolve => {
    signal = current
    finish = resolve
  }))
  page.setPollResult({ job: { id: 'wait', tool: 'handoff_design', args: {} } })
  await page.runTimer(0)
  assert.equal(signal.aborted, false)
  page.document.dispatchEvent({ type: 'visibilitychange' })
  assert.equal(await page.runTimer(0), false)
  assert.equal(await page.runTimer(45000), true)
  assert.equal(signal.aborted, true)
  finish({ ok: true })
  await flush()
  const replies = page.calls.filter(item => item.body.method === 'toolResult')
  assert.equal(replies.length, 1)
  assert.match(replies[0].body.args.error, /超时/)
  assert.equal(replies[0].body.args.id, 'wait')
  assert.equal('result' in replies[0].body.args, false)
  assert.deepEqual([...page.timers.values()].map(item => item.delay), [1500])
})

test('延时预览按绝对期限预留一秒回传；不足时不启动，到期只回一次错误', async () => {
  const now = 1_800_000_000_000
  for (const remaining of [-1, 500, 1000, 1001, 9500]) {
    const page = fixture({ now: () => now })
    await flush()
    let signal, finish
    page.window.aicode.browser.onTool((_tool, _args, current) => new Promise(resolve => {
      signal = current
      finish = resolve
    }))
    page.setPollResult({ job: { id: 'late', tool: 'preview_page', args: {}, deadline: now + remaining } })
    assert.equal(await page.runTimer(0), true)
    if (remaining <= 1000) assert.equal(signal, undefined)
    else {
      assert.equal(signal.aborted, false)
      assert.deepEqual([...page.timers.values()].map(item => item.delay), [remaining - 1000])
      assert.equal(await page.runTimer(remaining - 1000), true)
      assert.equal(signal.aborted, true)
      finish({ text: '迟到的预览' })
      await flush()
    }
    const replies = page.calls.filter(item => item.body.method === 'toolResult')
    assert.equal(replies.length, 1)
    assert.equal(replies[0].body.args.id, 'late')
    assert.match(replies[0].body.args.error, /超时/)
    assert.equal('result' in replies[0].body.args, false)
    assert.deepEqual([...page.timers.values()].map(item => item.delay), [1500])
  }
})

test('长期限、无期限、非数值期限及其他工具仍保留 45 秒；预览完成时再次核对截止时间', async () => {
  let clock = 1_800_000_000_000
  const cases = [
    ['preview_page', undefined], ['preview_page', null], ['preview_page', String(clock)], ['preview_page', Infinity],
    ['preview_page', clock + 60000], ['check_design', clock], ['preview_page', clock + 2000],
  ]
  for (const [tool, deadline] of cases) {
    const page = fixture({ now: () => clock })
    await flush()
    let finish, signal, windowEnd
    page.window.aicode.browser.onTool((_tool, _args, current, ...rest) => new Promise(resolve => {
      signal = current
      finish = resolve
      windowEnd = rest
    }))
    page.setPollResult({ job: { id: 'check', tool, args: {}, deadline } })
    assert.equal(await page.runTimer(0), true)
    const late = deadline === clock + 2000
    const budget = late ? 1000 : 45000
    assert.deepEqual([...page.timers.values()].map(item => item.delay), [budget])
    assert.deepEqual(windowEnd, tool === 'preview_page' ? [clock + budget] : [])
    if (late) clock += budget
    finish({ text: '已预览' })
    await flush()
    assert.equal(signal.aborted, late)
    const reply = page.calls.at(-1).body.args
    if (late) assert.match(reply.error, /超时/)
    else assert.deepEqual(reply, { id: 'check', result: { text: '已预览' } })
    assert.deepEqual([...page.timers.values()].map(item => item.delay), [1500])
  }
})

test('工具白名单拒绝未知任务且不泄露错误内容', async () => {
  const page = fixture()
  await flush()
  let calls = 0
  page.window.aicode.browser.onTool(() => { calls++; throw new Error('内部信息') })
  page.setPollResult({ job: { id: 'bad', tool: '__proto__' } })
  await page.runTimer(0)
  assert.equal(calls, 0)
  page.setPollResult({ job: { id: 'error', tool: 'save_frame', args: {} } })
  await page.runTimer(1500)
  assert.equal(calls, 1)
  const replies = page.calls.filter(item => item.body.method === 'toolResult')
  assert.equal(replies.length, 2)
  for (const reply of replies) assert.doesNotMatch(reply.body.args.error, /内部信息/)
})

test('认证过期立即失效并停止重试；无效票据不发请求', async () => {
  const page = fixture({ respond({ url }) {
    if (url === '/api/pair') return { result: { token } }
    return { status: 403, envelope: { ok: false, message: '已拒绝' } }
  } })
  await flush()
  await page.runTimer(0)
  assert.equal(page.timers.size, 0)
  assert.equal(page.window.aicode.browser.state.connected, false)
  assert.equal(page.nodes.at(-1).attributes.role, 'alert')
  assert.match(page.nodes.at(-1).textContent, /重新打开/)
  await assert.rejects(page.window.aicode.context(), /重新打开/)
  assert.equal(page.calls.length, 2)
  for (const hash of ['', '#pair=bad', `#pair=${ticket}&extra`]) {
    const invalid = fixture({ hash })
    await flush()
    assert.equal(invalid.calls.length, 0)
    assert.equal(invalid.window.location.hash, '')
  }
})

test('预览处理器先于超时定时器拒绝时，按绝对期限区分普通错误与超时', async () => {
  for (const offset of [-1, 0, 1, 1001]) {
    let clock = 1_800_000_000_000
    const page = fixture({ now: () => clock })
    await flush()
    let signal, deadline, fail
    page.window.aicode.browser.onTool((_tool, _args, current, end) => new Promise((_, reject) => {
      signal = current
      deadline = end
      fail = reject
    }))
    page.setPollResult({ job: { id: 'reject', tool: 'preview_page', args: {}, deadline: clock + 2000 } })
    assert.equal(await page.runTimer(0), true)
    assert.equal(deadline, clock + 1000)
    clock = deadline + offset
    assert.equal(signal.aborted, false)
    assert.deepEqual([...page.timers.values()].map(item => item.delay), [1000])
    fail(new Error('内部信息'))
    await flush()
    assert.equal(signal.aborted, offset >= 0)
    const error = offset >= 0 ? '设计任务已超时或取消。' : '工作台无法完成此设计任务，请检查当前页面和工具参数。'
    const replies = page.calls.filter(item => item.body.method === 'toolResult')
    assert.deepEqual(replies.map(item => item.body.args), [{ id: 'reject', error }])
    assert.deepEqual([...page.timers.values()].map(item => item.delay), [1500])
  }
})
