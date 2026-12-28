import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const load = name => readFile(new URL(`../src/pages/studio-${name}`, import.meta.url), 'utf8')
const [launcher, dock, script, styles, sessionScript] = await Promise.all(['launch.html', 'dock.html', 'launch.js', 'launch.css', 'sessions.js'].map(load))
const flush = () => new Promise(resolve => setImmediate(resolve))
const stopped = { ok: true, running: false, connected: false, dock: false, opening: false }
const running = { ...stopped, running: true }
const conflict = { ...running, ok: false, contextConflict: true, serviceRevision: 7, message: '工作台已从其他入口启动。请先保存内容，再在下方确认停止服务，或返回原入口继续。' }
const url = `http://127.0.0.1:12345/pages/studio.html#pair=${'x'.repeat(43)}`
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

function element(attributes = '', owner) {
  const listeners = new Map()
  let disabled = /\bdisabled\b/.test(attributes)
  return {
    hidden: /\bhidden\b/.test(attributes), dataset: {}, textContent: '', title: /\btitle="([^"]*)"/.exec(attributes)?.[1] || '',
    children: [], value: '',
    append(...nodes) { this.children.push(...nodes) },
    replaceChildren(...nodes) { this.children = nodes; this.value = nodes[0]?.value || '' },
    get disabled() { return disabled },
    set disabled(value) {
      disabled = value
      if (value && owner?.activeElement === this) owner.activeElement = owner.body
    },
    addEventListener(type, handler) { listeners.set(type, handler) },
    emit(type, data) { listeners.get(type)?.(data) },
    setAttribute(prop, value) { this[prop] = value },
    removeAttribute(prop) { delete this[prop] },
    focus() {
      if (!owner || disabled || this.hidden || owner.activeElement === this) return
      owner.activeElement = this
      owner.emit('focusin', { target: this })
    },
    getBoundingClientRect: () => ({ left: 9, top: 1, width: 158, height: 54 }),
  }
}

async function setup(html = launcher, initial = stopped, initialContext = {}, routes) {
  const get = id => nodes.get(id)
  const document = { ...element(), getElementById: get, documentElement: element(), body: { classList: { contains: name => name === 'dock' && html === dock } } }
  document.activeElement = document.body
  document.createElement = () => element('', document)
  const nodes = new Map(Array.from(html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g), ([tag, id]) => [id, element(tag, document)]))
  const context = { workspace: '/one', workspaceName: '第一个项目', contextKey: 'scope', sessionId: 's1', selection: 'not for browser', theme: 'light', visible: true, ...initialContext }
  const actions = [], messages = [], geometry = [], clipboard = []
  const timers = new Set()
  let listener, lifecycle, closed = 0
  const api = {
    events: { on(fn) { lifecycle = fn } },
    context: () => context,
    async invoke(name, args) {
      actions.push({ name, ...structuredClone(args) })
      return routes?.[args.action] ?? api.next
    },
    next: initial,
    clipboard: { write(value) { clipboard.push(value) } },
    ui: { close() { closed++ } },
    overlay: {
      onMessage(fn) { listener = fn },
      postMessage(data) { messages.push(structuredClone(data)) },
      setDragRegion(rect) { geometry.push(structuredClone(rect)) },
      resize(...size) { geometry.push(size) },
      close() { closed++ },
    },
  }
  const window = { ...element(), aicode: api }
  class Image {
    naturalWidth = 1
    naturalHeight = 1
    async decode() { if (this.src !== png) throw new Error('bad image') }
  }
  const sandbox = {
    window, document, URL, Image, atob,
    setTimeout(handler, ms) { handler.ms = ms; timers.add(handler); return handler },
    clearTimeout(handler) { timers.delete(handler) },
  }
  if (routes && html === launcher) runInNewContext(sessionScript, sandbox)
  runInNewContext(script, sandbox)
  await flush()
  return {
    get, api, window, context, document, actions, messages, geometry, clipboard, timers, closed: () => closed,
    async click(id, next) {
      if (next) api.next = next
      if (!get(id).disabled) get(id).emit('click')
      await flush()
    },
    async tick(ms) {
      const fn = [...timers].find(item => ms === undefined || item.ms === ms)
      if (fn) { timers.delete(fn); fn() }
      await flush()
    },
    async lifecycle(reason, extra = {}) { lifecycle({ name: 'ui.lifecycle', payload: { reason, visible: context.visible, ...extra } }); await flush() },
    async answer(result, requestId = messages.at(-1).requestId) { listener({ type: 'studio.browser', requestId, result }); await flush() },
  }
}

test('两个页面只引用包内资源，通过安全文本展示状态，并保留触摸热区与动效降级', () => {
  for (const html of [launcher, dock]) {
    assert.match(html, /src="\/__aicode\/aicode.js"/)
    assert.match(html, /src="\.\/studio-launch.js"/)
    assert.match(html, /href="\.\/studio-launch.css"/)
    assert.doesNotMatch(html, /<iframe|<object|(?:href|src)="https?:/)
  }
  assert.doesNotMatch(script, /innerHTML|localStorage|sessionStorage|console\.|window\.open\(|fetch\(/)
  assert.match(styles, /min-height: 44px/)
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\), \(update: slow\)/)
})

test('启动只读取状态；显式打开、一次批准和拒绝以当前审批 ID 为准，不传宿主选区', async () => {
  const page = await setup()
  const context = { workspace: '/one', sessionId: 's1', contextKey: 'scope', theme: 'light' }
  assert.deepEqual(page.actions, [{ name: 'ui.studio.browser', action: 'status', context }])
  assert.equal(page.get('dock').disabled, true)
  assert.equal(page.get('stop').disabled, true)
  assert.equal(page.document.documentElement.dataset.theme, 'light')
  await page.click('open', { ...running, opening: true })
  assert.deepEqual(page.actions.at(-1), { name: 'ui.studio.browser', action: 'open', context })
  assert.equal(page.get('open').disabled, true)
  for (const [id, button, choice] of [['a', 'allow', 'once'], ['b', 'reject', 'reject']]) {
    page.api.next = { ...running, opening: true, approval: { id, label: '<b>查看标签</b>' } }
    await page.tick()
    assert.equal(page.get('approval').hidden, false)
    assert.equal(page.get('copy').disabled, true)
    assert.equal(page.get('approval-title').textContent, '<b>查看标签</b>')
    await page.click(button, running)
    assert.deepEqual(page.actions.at(-1), { name: 'ui.studio.browser', action: 'decide', requestId: id, choice })
    assert.equal(page.get('approval').hidden, true)
    assert.equal(page.get('allow').disabled, true)
  }
})

test('打开中优先显示过滤后的授权异常，不提供审批；轮询恢复时仍以当前授权为准', async () => {
  const page = await setup()
  const opening = { ...running, opening: true }
  await page.click('open', opening)
  assert.match(page.get('status').textContent, /正在准备/)
  for (const message of ['无法读取浏览器授权状态。', '浏览器授权与当前操作无法匹配，未提供批准入口。', url, 'token=private']) {
    page.api.next = { ...opening, message }
    await page.tick()
    assert.equal(page.get('status').textContent, /授权/.test(message) ? message : '请刷新工作台状态。')
    assert.equal(page.get('status').dataset.tone, 'error')
    assert.equal(page.get('approval').hidden, true)
    assert.equal(page.get('approval-title').textContent, '')
    for (const id of ['allow', 'reject', 'open', 'copy']) assert.equal(page.get(id).disabled, true, id)
    assert.equal(page.get('refresh').disabled, false)
    assert.equal(page.timers.size, 1)
  }
  page.api.next = { ...opening, approval: { id: 'new', label: '核验标签' }, message: '不应覆盖授权提示' }
  await page.tick()
  assert.match(page.get('status').textContent, /核对/)
  assert.equal(page.document.activeElement, page.get('reject'))
  assert.equal(page.actions.some(item => item.action === 'decide'), false)
  await page.click('reject', running)
  assert.equal(page.actions.at(-1).requestId, 'new')
  assert.equal(page.get('open').disabled, false)
})

test('打开直接或轮询收到新审批时只聚焦拒绝，不提交决定，同一审批不抢焦点', async () => {
  for (const immediate of [true, false]) {
    const page = await setup()
    const opening = { ...running, opening: true }
    const pending = { ...opening, approval: { id: 'a' } }
    await page.click('open', immediate ? pending : opening)
    if (!immediate) {
      page.api.next = pending
      await page.tick()
    }
    assert.equal(page.document.activeElement, page.get('reject'))
    page.get('allow').focus()
    await page.tick()
    assert.equal(page.document.activeElement, page.get('allow'))
    page.api.next = { ...opening, approval: { id: 'b' } }
    await page.tick()
    assert.equal(page.document.activeElement, page.get('reject'))
    assert.equal(page.actions.some(item => item.action === 'decide'), false)
  }
})

test('未主动打开时，新审批不抢返回键或停止确认焦点，也不替用户作决定', async () => {
  for (const id of ['back', 'confirm']) {
    const page = await setup(launcher, running)
    if (id === 'confirm') await page.click('stop')
    page.get(id).focus()
    for (const requestId of ['a', 'b']) {
      page.api.next = { ...running, opening: true, approval: { id: requestId } }
      await page.tick()
      assert.equal(page.get('approval').hidden, false)
      assert.equal(page.document.activeElement, page.get(id))
    }
    if (id === 'back') {
      page.document.activeElement.emit('click')
      await flush()
      assert.equal(page.closed(), 1)
    }
    assert.equal(page.actions.some(item => item.action === 'decide'), false)
  }
  const initial = await setup(launcher, { ...running, opening: true, approval: { id: 'a' } })
  assert.equal(initial.document.activeElement, initial.document.body)
})

test('新审批只将显示前可见、显示后完全出屏且仍有键盘焦点的控件就近滚回', async () => {
  for (const [id, keyboard, before, after, correct] of [
    ['back', true, 536.75, 730.75, true],
    ['confirm', true, 620, 814, true],
    ['back', false, 536.75, 730.75, false],
    ['back', true, 640, 834, false],
    ['back', true, 445.75, 639.75, false],
    ['back', true, 300, 494, false],
    ['open', true, 536.75, 730.75, false],
  ]) {
    const page = await setup(launcher, running)
    Object.assign(page.window, { innerWidth: 320, innerHeight: 640 })
    if (id === 'confirm') await page.click('stop')
    const target = page.get(id)
    const scrolls = []
    let top = 536.75, finish
    target.matches = selector => selector === ':focus-visible' && keyboard && page.document.activeElement === target
    target.getBoundingClientRect = () => {
      const y = page.get('approval').hidden ? top : after
      return { left: 204, right: 306, top: y, bottom: y + 44, width: 102, height: 44 }
    }
    target.scrollIntoView = options => scrolls.push({ ...options })
    target.focus()
    page.api.next = new Promise(resolve => { finish = resolve })
    await page.tick()
    top = before
    finish({ ...running, approval: { id: 'a' } })
    await flush()
    const label = `${id} keyboard=${keyboard} ${before}→${after}`
    assert.equal(page.document.activeElement, id === 'open' ? page.document.body : target, label)
    assert.deepEqual(scrolls, correct ? [{ block: 'nearest', inline: 'nearest' }] : [], label)
    await page.tick()
    assert.equal(scrolls.length, Number(correct), label)
    if (id === 'back' && correct) {
      page.document.activeElement.emit('click')
      assert.equal(page.closed(), 1)
    }
    assert.equal(page.actions.some(item => item.action === 'decide'), false, label)
  }
})

test('主动打开等待期间已切焦，或打开流程已结束，后到的审批不再抢焦点', async () => {
  for (const stage of ['open', 'poll', 'finished']) {
    const page = await setup()
    const pending = { ...running, opening: true, approval: { id: 'a' } }
    let finish
    const wait = new Promise(resolve => { finish = resolve })
    page.get('open').focus()
    await page.click('open', stage === 'open' ? wait : { ...running, opening: stage === 'poll' })
    if (stage !== 'open') {
      page.api.next = wait
      await page.tick()
    }
    if (stage !== 'finished') page.get('back').focus()
    finish(pending)
    await flush()
    assert.equal(page.get('approval').hidden, false, stage)
    assert.equal(page.document.activeElement, stage === 'finished' ? page.document.body : page.get('back'), stage)
    assert.equal(page.actions.some(item => item.action === 'decide'), false)
  }
})

test('按下审批按钮后若轮询切换请求，松手不能替新请求做决定', async () => {
  const page = await setup(launcher, { ...running, opening: true, approval: { id: 'a' } })
  const allow = page.get('allow')
  allow.focus()
  allow.emit('pointerdown')
  page.api.next = { ...running, opening: true, approval: { id: 'b' } }
  await page.tick()
  await page.click('allow')
  assert.equal(page.actions.some(item => item.action === 'decide'), false)
  assert.equal(page.document.activeElement, page.get('reject'))
  allow.emit('pointerdown')
  await page.tick()
  await page.click('allow', running)
  assert.deepEqual(page.actions.at(-1), { name: 'ui.studio.browser', action: 'decide', requestId: 'b', choice: 'once' })
})

test('启动页轮询等待期间保留打开、审批和停止确认的焦点及点击，忽略迟到状态', async () => {
  for (const [button, action, choice] of [['open', 'open'], ['allow', 'decide', 'once'], ['reject', 'decide', 'reject'], ['confirm', 'stop']]) {
    const page = await setup(launcher, choice ? { ...running, opening: true, approval: { id: 'a' } } : running)
    if (button === 'confirm') await page.click('stop')
    const target = page.get(button)
    target.focus()
    let finish
    page.api.next = new Promise(resolve => { finish = resolve })
    await page.tick()
    assert.equal(target.disabled, false, button)
    assert.equal(page.document.activeElement, target, button)
    await page.click(button, action === 'stop' ? stopped : running)
    assert.equal(page.actions.at(-1).action, action)
    if (choice) assert.deepEqual(page.actions.at(-1), { name: 'ui.studio.browser', action, requestId: 'a', choice })
    finish({ ...running, approval: { id: 'late' } })
    await flush()
    assert.equal(page.get('approval').hidden, true)
    assert.equal(page.timers.size, 1)
  }
})

test('悬浮启停、二次确认停止、返回基础模式引导不走 WebView 导航', async () => {
  const page = await setup(launcher, running)
  await page.click('dock', { ...running, dock: true })
  assert.equal(page.get('dock')['aria-pressed'], 'true')
  await page.click('dock', running)
  await page.click('stop')
  await page.click('cancel')
  await page.click('confirm')
  assert.deepEqual(page.actions.map(item => item.action), ['status', 'dock', 'undock'])
  await page.click('stop')
  await page.click('confirm', stopped)
  assert.equal(page.actions.at(-1).action, 'stop')
  assert.equal(page.get('confirm-stop').hidden, true)
  assert.equal(page.get('stop').disabled, true)
  await page.click('back')
  assert.equal(page.closed(), 1)
})

test('查询、打开或申请链接遇跨入口冲突时，只允许刷新、返回及两步确认停止', async () => {
  for (const trigger of ['status', 'open', 'copy']) {
    const page = await setup(launcher, trigger === 'status' ? conflict : stopped)
    if (trigger !== 'status') await page.click(trigger, { ...conflict, url })
    assert.equal(page.get('status').textContent, conflict.message)
    assert.equal(page.get('status').dataset.tone, 'error')
    assert.equal(page.get('running').textContent, '运行中')
    assert.equal(page.get('approval').hidden, true)
    for (const id of ['refresh', 'back', 'stop']) assert.equal(page.get(id).disabled, false, id)
    const before = page.actions.length
    for (const id of ['open', 'copy', 'dock', 'allow', 'reject']) {
      assert.equal(page.get(id).disabled, true, id)
      page.get(id).emit('click')
    }
    await page.click('confirm')
    assert.equal(page.actions.length, before)
    assert.deepEqual(page.clipboard, [])
    await page.click('refresh', conflict)
    assert.equal(page.actions.at(-1).action, 'status')
    await page.click('stop')
    assert.match(page.get('stop-title').textContent, /其他入口/)
    assert.equal(page.document.activeElement, page.get('cancel'))
    await page.tick()
    assert.equal(page.get('confirm-stop').hidden, false)
    await page.click('cancel')
    await page.click('confirm')
    assert.equal(page.actions.some(item => item.action === 'stop'), false)
    await page.click('stop')
    await page.click('confirm', stopped)
    assert.deepEqual(page.actions.at(-1), { name: 'ui.studio.browser', action: 'stop', serviceRevision: 7 })
    assert.equal(page.get('stop').disabled, true)
    assert.equal(page.get('confirm-stop').hidden, true)
    assert.equal(page.get('more-status').textContent, '服务已停止。')
    assert.equal(page.get('open').disabled, false)
    await page.click('open', { ...running, connected: true, serviceRevision: 8 })
    assert.equal(page.get('more-status').hidden, true)
    assert.equal(page.get('more-status').textContent, '')
    for (const id of ['open', 'dock', 'copy']) assert.equal(page.get(id).disabled, false, id)
    await page.click('back')
    assert.equal(page.closed(), 1)
  }
})

test('跨入口冲突覆盖已有审批与异常回包，不泄露链接；恢复到原入口后清除旧通知和停止确认', async () => {
  const pending = { ...running, opening: true, approval: { id: 'a', label: '查看标签' } }
  const page = await setup(launcher, pending)
  page.get('allow').emit('pointerdown')
  page.api.next = { ...conflict, message: url, dock: true, connected: true, opening: true, approval: pending.approval }
  await page.tick()
  assert.equal(page.get('approval').hidden, true)
  assert.equal(page.get('approval-title').textContent, '')
  assert.equal(page.get('connected').textContent, '未连接')
  assert.equal(page.get('dock')['aria-pressed'], 'false')
  assert.doesNotMatch(page.get('status').textContent, /pair=|127\.0\.0\.1/)
  page.get('allow').emit('click')
  await page.click('stop')
  page.api.next = { ...running, serviceRevision: conflict.serviceRevision, connected: true }
  await page.tick()
  await page.click('confirm')
  assert.equal(page.get('confirm-stop').hidden, true)
  assert.equal(page.get('more-status').hidden, true)
  for (const id of ['open', 'dock', 'copy']) assert.equal(page.get(id).disabled, false, id)
  assert.deepEqual(page.actions.map(item => item.action), ['status', 'status', 'status'])
})

test('普通及冲突状态更换服务版本均撤销旧确认，同版轮询保留确认，停止只带本次版本', async () => {
  for (const state of [running, conflict]) {
    const page = await setup(launcher, { ...state, serviceRevision: 0 })
    await page.click('stop')
    await page.tick()
    assert.equal(page.get('confirm-stop').hidden, false)
    page.api.next = { ...state, serviceRevision: 1 }
    await page.tick()
    assert.equal(page.get('confirm-stop').hidden, true)
    assert.equal(page.get('stop')['aria-expanded'], 'false')
    await page.click('confirm')
    assert.equal(page.actions.some(item => item.action === 'stop'), false)
    await page.click('stop')
    await page.click('confirm', { ...running, ok: false, message: '服务已变化，请刷新后重新确认。', serviceRevision: 2 })
    assert.deepEqual(page.actions.at(-1), { name: 'ui.studio.browser', action: 'stop', serviceRevision: 1 })
    assert.equal(page.get('confirm-stop').hidden, true)
    assert.equal(page.get('more-status').dataset.tone, 'error')
    if (state === conflict) assert.equal(page.get('open').disabled, true)
    await page.click('stop')
    await page.click('confirm', stopped)
    assert.equal(page.actions.at(-1).serviceRevision, 2)
    page.api.next = running
    await page.tick()
    assert.equal(page.get('more-status').hidden, true)
  }
})

test('确认时服务已替换且尚未轮询，按旧版本提交；宿主拒绝后必须重查并重新确认', async () => {
  const page = await setup(launcher, conflict)
  await page.click('stop')
  let finish
  page.api.next = new Promise(resolve => { finish = resolve })
  await page.tick()
  const stale = { ok: false, message: '服务状态已变化，请刷新状态后重试。' }
  await page.click('confirm', stale)
  assert.equal(page.actions.at(-1).serviceRevision, 7)
  assert.equal(page.get('status').textContent, stale.message)
  assert.equal(page.get('more-status').dataset.tone, 'error')
  assert.equal(page.get('confirm-stop').hidden, true)
  finish(conflict)
  await flush()
  for (const id of ['open', 'copy', 'dock', 'allow', 'reject', 'stop', 'confirm']) assert.equal(page.get(id).disabled, true, id)
  await page.click('refresh', { ...conflict, serviceRevision: 9 })
  await page.click('confirm')
  assert.equal(page.actions.at(-1).action, 'status')
  assert.equal(page.get('more-status').hidden, true)
  await page.click('stop')
  await page.click('confirm', { ...stopped, serviceRevision: 10 })
  assert.equal(page.actions.at(-1).serviceRevision, 9)
})

test('只有宿主提供数字服务版本时，浮窗与审批才附当前版本和精简上下文', async () => {
  for (const serviceRevision of [0, 13, undefined, '13']) {
    const state = { ...running, serviceRevision }
    const page = await setup(launcher, state)
    const extra = typeof serviceRevision === 'number' ? { serviceRevision, context: page.actions[0].context } : {}
    for (const [action, dock] of [['dock', true], ['undock', false]]) {
      await page.click('dock', { ...state, dock })
      assert.deepEqual(page.actions.at(-1), { name: 'ui.studio.browser', action, ...extra })
    }
    page.api.next = { ...state, opening: true, approval: { id: 'a', label: '核对' } }
    await page.tick()
    await page.click('allow', state)
    assert.deepEqual(page.actions.at(-1), { name: 'ui.studio.browser', action: 'decide', requestId: 'a', choice: 'once', ...extra })
  }
})

test('服务已停止但浮窗清理失败，允许按最新停止版本重试关闭浮窗', async () => {
  const page = await setup(launcher, { ...running, dock: true, serviceRevision: 10 })
  await page.click('stop')
  await page.click('confirm', { ...stopped, ok: false, serviceRevision: 11, dock: true, message: '服务已停止，悬浮窗尚未关闭，请重试关闭。' })
  assert.equal(page.get('dock').disabled, false)
  assert.equal(page.get('dock').textContent, '关闭悬浮窗')
  await page.click('dock', { ...stopped, serviceRevision: 11 })
  assert.deepEqual(page.actions.at(-1), { name: 'ui.studio.browser', action: 'undock', serviceRevision: 11, context: page.actions[0].context })
  assert.equal(page.get('dock').disabled, true)
  assert.equal(page.get('more-status').hidden, true)
})

test('临时链接必须显式复制，仅接受精确回环地址与片段，拒绝异常响应且不显示链接', async () => {
  const page = await setup()
  for (const bad of [url.replace('127.0.0.1', 'example.org'), url.replace('pages/', 'pages/../pages/'), url.replace('#', '?'), url.replace('http:', 'https:'), url.split('#')[0], url.slice(0, -1), url.replace('12345', '0'), url + '&extra=1']) {
    await page.click('copy', { ...running, url: bad, message: bad })
    assert.equal(page.clipboard.length, 0)
    assert.equal(page.get('more-status').dataset.tone, 'error')
  }
  await page.click('copy', { ...running, url, message: url })
  assert.deepEqual(page.clipboard, [url])
  assert.equal(page.actions.at(-1).action, 'link')
  assert.doesNotMatch(page.get('more-status').textContent + page.get('status').textContent, /pair=|127\.0\.0\.1/)
})

const invalidateOne = { name: 'ui.studio.browser', action: 'invalidate', context: { workspace: '/one', contextKey: 'scope', sessionId: 's1' } }

test('隐藏、切回聊天和原项目恢复不关闭后台工作台', async () => {
  const page = await setup(launcher, running)
  page.context.visible = false
  await page.lifecycle('hidden')
  page.document.hidden = true
  page.document.emit('visibilitychange')
  page.window.emit('pagehide')
  await page.lifecycle('resumed')
  assert.equal(page.timers.size, 0)
  assert.deepEqual(page.actions.map(item => item.action), ['status'])
  page.context.visible = true
  page.context.theme = 'dark'
  page.document.hidden = false
  page.window.emit('pageshow')
  await page.lifecycle('shown')
  assert.deepEqual(page.actions.map(item => item.action), ['status', 'status'])
  assert.equal(page.get('running').textContent, '运行中')
  assert.equal(page.timers.size, 1)
})

test('隐藏和切换项目作废旧审批、过期链接与轮询，恢复后仅使用当前工作区', async () => {
  const page = await setup(launcher, { ...running, opening: true, approval: { id: 'a' } })
  page.context.visible = false
  await page.lifecycle('hidden')
  assert.equal(page.get('approval').hidden, true)
  page.context.visible = true
  page.api.next = running
  await page.lifecycle('shown')
  let finish
  await page.click('copy', new Promise(resolve => { finish = resolve }))
  page.context.visible = false
  await page.lifecycle('hidden')
  assert.equal(page.get('approval').hidden, true)
  assert.equal(page.timers.size, 0)
  Object.assign(page.context, { workspace: '/two', contextKey: 'two', workspaceName: '另一个项目' })
  await page.lifecycle('contextChanged')
  await page.lifecycle('contextChanged')
  assert.deepEqual(page.actions.map(item => item.action), ['status', 'status', 'link', 'invalidate'])
  assert.deepEqual(page.actions.at(-1), invalidateOne)
  assert.equal(page.timers.size, 0)
  page.context.visible = true
  page.api.next = stopped
  await page.lifecycle('shown')
  finish({ ...running, url })
  await flush()
  assert.equal(page.actions.at(-1).context.workspace, '/two')
  assert.equal(page.get('workspace').textContent, '另一个项目')
  assert.equal(page.get('running').textContent, '未启动')
  assert.deepEqual(page.clipboard, [])
})

test('换区先作废在途请求的旧绑定，过期上下文与失效回包都不能影响新工作台', async () => {
  const page = await setup(launcher, running)
  const context = page.api.context
  let finishContext, finishInvalidation
  page.api.context = () => new Promise(resolve => { finishContext = resolve })
  await page.tick()
  page.api.context = context
  const invoke = page.api.invoke
  page.api.invoke = (name, args) => {
    page.api.next = args.action === 'invalidate' ? new Promise(resolve => { finishInvalidation = resolve }) : stopped
    return invoke(name, args)
  }
  Object.assign(page.context, { workspace: '/two', contextKey: 'new', sessionId: 's2', workspaceName: '新项目' })
  await page.lifecycle('contextChanged')
  assert.deepEqual(page.actions.map(item => item.action), ['status', 'invalidate', 'status'])
  assert.deepEqual(page.actions[1], invalidateOne)
  assert.equal(page.actions[2].context.workspace, '/two')
  finishContext(invalidateOne.context)
  finishInvalidation({ ...running, approval: { id: 'stale' } })
  await flush()
  assert.equal(page.get('workspace').textContent, '新项目')
  assert.equal(page.get('running').textContent, '未启动')
  assert.equal(page.get('approval').hidden, true)
  assert.equal(page.actions.length, 3)
  assert.equal(page.timers.size, 0)
})

test('同项目切换有无会话的入口只查询，不作废服务；查询在途禁旧操作，回原入口自动恢复', async () => {
  for (const [from, to] of [['s1', undefined], [null, 's1']]) {
    const page = await setup(launcher, { ...running, approval: { id: 'old' } }, { sessionId: from })
    page.context.sessionId = to
    let finish
    page.api.next = new Promise(resolve => { finish = resolve })
    await page.tick()
    assert.equal(page.get('approval').hidden, true)
    for (const id of ['allow', 'reject', 'open', 'copy', 'dock', 'stop']) assert.equal(page.get(id).disabled, true, id)
    assert.deepEqual(page.actions.map(item => item.action), ['status', 'status'])
    assert.equal(page.actions.at(-1).context.sessionId, to ?? '')
    finish(conflict)
    await flush()
    await page.tick()
    assert.equal(page.get('stop').disabled, false)
    assert.equal(page.get('open').disabled, true)
    page.context.sessionId = from
    await page.click('refresh', running)
    assert.deepEqual(page.actions.map(item => item.action), ['status', 'status', 'status', 'status'])
    assert.equal(page.actions.at(-1).context.sessionId, from ?? '')
    for (const id of ['open', 'copy', 'dock']) assert.equal(page.get(id).disabled, false, id)
  }
})

test('有无会话切换收到冲突后，明确换区或 contextChanged 仍作废原绑定', async () => {
  for (const changes of [{ workspace: '/two' }, { contextKey: 'other' }, null]) {
    const page = await setup(launcher, running)
    page.context.sessionId = ''
    await page.click('refresh', conflict)
    assert.deepEqual(page.actions.map(item => item.action), ['status', 'status'])
    page.api.next = stopped
    if (changes) {
      Object.assign(page.context, changes)
      await page.tick()
    } else await page.lifecycle('contextChanged')
    assert.deepEqual(page.actions.map(item => item.action), ['status', 'status', 'invalidate', 'status'])
    assert.deepEqual(page.actions[2], invalidateOne)
    assert.equal(page.get('open').disabled, false)
  }
})

test('同范围切换非空会话后只刷新状态，不停止本地服务', async () => {
  const page = await setup(launcher, running)
  page.context.sessionId = 's2'
  await page.click('refresh', running)
  assert.deepEqual(page.actions.map(item => item.action), ['status', 'status'])
  assert.deepEqual(page.actions.at(-1).context, { ...invalidateOne.context, theme: 'light', sessionId: 's2' })
  assert.equal(page.get('open').disabled, false)
  assert.ok(page.actions.every(item => item.action !== 'invalidate'))
})

test('contextChanged 在同一工作区只刷新状态，换区才作废旧绑定', async () => {
  const page = await setup(launcher, running)
  await page.lifecycle('contextChanged', { contextKey: 'scope' })
  assert.ok(page.actions.every(item => item.action !== 'invalidate'))
  assert.equal(page.actions.at(-1).action, 'status')
  await page.lifecycle('contextChanged', { contextKey: 'other' })
  assert.ok(page.actions.some(item => item.action === 'invalidate'))
  assert.deepEqual(page.actions.find(item => item.action === 'invalidate'), invalidateOne)
})

test('刷新发现空项目或绑定字段变化时只作废旧绑定，空项目不重复通知', async () => {
  for (const changes of [{ workspace: '' }, { workspace: '/two' }, { contextKey: 'new' }]) {
    const page = await setup(launcher, running)
    Object.assign(page.context, changes)
    await page.tick()
    assert.deepEqual(page.actions[1], invalidateOne)
    if (changes.workspace === '') {
      await page.click('refresh')
      assert.equal(page.actions.length, 2)
      assert.equal(page.get('open').disabled, true)
    } else {
      assert.equal(page.actions[2].action, 'status')
      assert.deepEqual(page.actions[2].context, { ...invalidateOne.context, theme: 'light', ...changes })
    }
  }
  const page = await setup(launcher, running)
  Object.assign(page.context, { sessionId: 's2' })
  await page.tick()
  assert.equal(page.actions[1].action, 'status')
  assert.deepEqual(page.actions[1].context, { ...invalidateOne.context, theme: 'light', sessionId: 's2' })
  assert.equal(page.actions.length, 2)
})

test('未选工作区或读取状态异常时禁用操作，刷新恢复后不会携带旧请求', async () => {
  const page = await setup(launcher, running)
  page.context.workspace = ''
  await page.lifecycle('contextChanged')
  assert.equal(page.actions.length, 2)
  assert.deepEqual(page.actions.at(-1), invalidateOne)
  assert.equal(page.get('workspace').textContent, '尚未选择工作区')
  for (const id of ['open', 'dock', 'copy', 'stop']) assert.equal(page.get(id).disabled, true)
  page.context.workspace = '/two'
  await page.click('refresh', {})
  assert.equal(page.get('status').dataset.tone, 'error')
  assert.equal(page.get('open').disabled, true)
  await page.click('refresh', stopped)
  assert.equal(page.actions.at(-1).context.workspace, '/two')
  assert.equal(page.get('open').disabled, false)
  assert.equal(page.timers.size, 0)
})

const sessionList = { ok: true, sessions: [{ id: 's1', title: '入口会话' }, { id: 's2', title: '设计会话' }] }
const usable = { id: 'usable', kind: 'ready', project: 'web', entry: 'web/index.html' }
const missing = { id: 'missing', kind: 'missing', project: 'web', output: 'web/design.html' }
const queued = { ok: true, progress: { state: 'queued', message: '请求已排队，等待原会话开始生成。' } }
const ready = { ok: true, progress: { state: 'ready', candidateId: 'fresh' } }

async function sessionPage(overrides = {}, context = {}) {
  const routes = {
    status: running, sessions: sessionList, discover: { ok: true, candidates: [missing] },
    generate: queued, progress: ready, open: running, stop: stopped, ...overrides,
  }
  const page = await setup(launcher, stopped, context, routes)
  return {
    ...page, routes,
    actionsOf: type => page.actions.filter(item => item.action === type),
    actionsTaken: () => page.actions.map(item => item.action),
    choose(id) { page.get('session-select').value = id; page.get('session-select').emit('change') },
    candidate: () => page.get('session-results').children[0]?.children[1],
    async confirmCandidate() { this.candidate().emit('click'); await flush() },
  }
}

test('启动页和真实会话脚本联动：状态确认后才读列表，同入口轮询不重载，入口与所选会话分开传递并沿用审批', async () => {
  const pending = { ...running, opening: true, approval: { id: 'review' }, serviceRevision: 3 }
  let finish
  const page = await sessionPage({ status: new Promise(resolve => { finish = resolve }), discover: { ok: true, candidates: [usable] }, open: pending })
  assert.deepEqual(page.actionsTaken(), ['status'])
  assert.equal(page.get('session-picker').hidden, true)
  page.routes.status = running
  finish(running)
  await flush()
  assert.deepEqual(page.actionsTaken(), ['status', 'sessions'])
  assert.equal(page.get('session-select').value, 's1')
  page.context.theme = 'dark'
  page.choose('s2')
  await page.tick(3000)
  await page.click('refresh')
  assert.equal(page.actionsOf('sessions').length, 1)
  assert.equal(page.get('session-select').value, 's2')
  const name = 'ui.studio.browser'
  const context = { ...invalidateOne.context, theme: 'dark' }
  assert.deepEqual(page.actions[1], { name, action: 'sessions', context: { ...context, theme: 'light' } })
  await page.click('session-find')
  assert.deepEqual(page.actions.slice(-2), [
    { name, action: 'discover', context, sessionId: 's2' },
    { name, action: 'open', context, sessionId: 's2', candidateId: 'usable' },
  ])
  assert.equal(page.get('session-status').dataset.tone, '')
  assert.equal(page.document.activeElement, page.get('reject'))
  assert.equal(page.actionsOf('decide').length, 0)
  for (const id of ['open', 'session-find', 'session-select', 'session-retry']) assert.equal(page.get(id).disabled, true, id)
  await page.click('session-find')
  assert.equal(page.actionsOf('discover').length, 1)
  assert.equal(page.actionsOf('open').length, 1)
  assert.equal(page.get('session-status').dataset.tone, '')
  assert.equal(page.get('session-retry').hidden, true)
  await page.click('allow', running)
  assert.deepEqual(page.actions.at(-1), { name, action: 'decide', context, serviceRevision: 3, requestId: 'review', choice: 'once' })
  for (const id of ['open', 'session-find', 'session-select']) assert.equal(page.get(id).disabled, false, id)
  await page.click('open')
  assert.deepEqual(page.actions.at(-1), { name, action: 'open', context })
})

test('会话打开请求被拒绝后保留拒绝提示，轮询不报成功也不自动重发', async () => {
  for (const immediate of [true, false]) {
    const opening = { ...running, opening: true, serviceRevision: 3 }
    const approval = { ...opening, approval: { id: 'review' } }
    const page = await sessionPage({ discover: { ok: true, candidates: [usable] }, open: immediate ? approval : opening })
    page.choose('s2')
    await page.click('session-find')
    if (!immediate) {
      page.routes.status = approval
      await page.tick(850)
    }
    const feedback = page.get('session-status')
    const before = feedback.dataset.tone
    await page.click('reject', immediate ? { ...running, serviceRevision: 3 } : opening)
    assert.match(feedback.textContent, /已拒绝/)
    assert.notEqual(before, 'good')
    assert.notEqual(feedback.dataset.tone, 'good')
    page.routes.status = running
    await page.tick(850)
    await page.tick(3000)
    assert.match(feedback.textContent, /已拒绝/)
    assert.equal(page.get('session-select').value, 's2')
    assert.equal(page.get('session-find').disabled, false)
    assert.equal(page.actionsOf('open').length, 1)
    assert.equal(page.actionsOf('decide').length, 1)
    page.choose('s1')
    assert.doesNotMatch(feedback.textContent, /已拒绝/)
  }
})

test('拒绝提交失败不报已拒绝，同一请求重新确认后才更新会话提示', async () => {
  const approval = { ...running, opening: true, serviceRevision: 3, approval: { id: 'review' } }
  const page = await sessionPage({ discover: { ok: true, candidates: [usable] }, open: approval })
  await page.click('session-find')
  const feedback = page.get('session-status')
  await page.click('reject', { ...approval, ok: false })
  assert.match(feedback.textContent, /已请求打开/)
  assert.equal(feedback.dataset.tone, '')
  page.routes.status = approval
  await page.tick(850)
  assert.equal(page.actionsOf('decide').length, 1)
  await page.click('reject', { ...running, serviceRevision: 3 })
  assert.match(feedback.textContent, /已拒绝/)
  assert.equal(page.actionsOf('open').length, 1)
})

test('服务重启后拒绝新审批不覆盖原会话打开提示', async () => {
  const approval = { ...running, opening: true, serviceRevision: 3, approval: { id: 'review' } }
  const page = await sessionPage({ discover: { ok: true, candidates: [usable] }, open: approval })
  await page.click('session-find')
  const feedback = page.get('session-status')
  assert.match(feedback.textContent, /已请求打开/)
  page.routes.status = { ...approval, serviceRevision: 4 }
  await page.tick(850)
  await page.click('reject', { ...running, serviceRevision: 4 })
  assert.equal(page.actionsOf('decide')[0].serviceRevision, 4)
  assert.doesNotMatch(feedback.textContent, /已拒绝/)
  assert.equal(page.actionsOf('open').length, 1)
})

test('独立打开工作台的审批被拒绝时不覆盖会话候选提示', async () => {
  const page = await sessionPage({ open: { ...running, opening: true, approval: { id: 'other' } } })
  await page.click('session-find')
  const feedback = page.get('session-status')
  const original = feedback.textContent
  const candidate = page.candidate()
  await page.click('open')
  await page.click('reject', running)
  assert.equal(feedback.textContent, original)
  assert.equal(page.candidate(), candidate)
  assert.equal(candidate.disabled, false)
  assert.equal(page.actionsOf('generate').length, 0)
})

test('打开中、独立审批与提交决定期间锁定会话操作，轮询和拒绝后恢复原选项和候选', async () => {
  const page = await sessionPage()
  page.choose('s2')
  await page.click('session-find')
  const candidate = page.candidate()
  const opening = { ...running, opening: true }
  const approval = { ...running, approval: { id: 'review', label: '核对本次请求' } }
  page.routes.open = opening
  await page.click('open')
  let finish
  for (const stage of ['opening', 'approval', 'deciding']) {
    if (stage === 'approval') {
      page.routes.status = approval
      await page.tick(850)
      assert.equal(page.get('reject').disabled, false)
    } else if (stage === 'deciding') {
      page.routes.decide = new Promise(resolve => { finish = resolve })
      await page.click('reject')
    }
    for (const id of ['open', 'session-select', 'session-find']) assert.equal(page.get(id).disabled, true, `${stage}: ${id}`)
    assert.equal(candidate.disabled, true)
    await page.confirmCandidate()
    await page.click('session-find')
    assert.equal(page.actionsOf('discover').length, 1)
    assert.equal(page.actionsOf('generate').length, 0)
  }
  finish(opening)
  await flush()
  assert.equal(page.get('session-find').disabled, true)
  page.routes.status = running
  await page.tick(850)
  assert.equal(page.get('session-select').value, 's2')
  assert.equal(page.get('session-find').disabled, false)
  assert.equal(page.candidate(), candidate)
  assert.equal(candidate.disabled, false)
  await page.confirmCandidate()
  assert.equal(page.actionsOf('generate').length, 1)
  assert.equal(page.actionsOf('sessions').length, 1)
})

test('浏览器待批不妨碍已提交任务轮询，完成时等待解锁复核再打开一次', async () => {
  const approval = { ...running, opening: true, approval: { id: 'other' } }
  const page = await sessionPage({ open: approval, progress: queued })
  page.choose('s2')
  await page.click('session-find')
  await page.confirmCandidate()
  await page.click('open')
  await page.tick(2000)
  assert.equal(page.get('session-status').textContent, queued.progress.message)
  assert.equal(page.get('session-find').disabled, true)
  assert.equal(page.actionsOf('progress').length, 1)
  page.routes.progress = ready
  await page.tick(2000)
  assert.match(page.get('session-status').textContent, /已就绪/)
  assert.equal(page.get('session-status').dataset.tone, 'pending')
  assert.equal(page.get('session-retry').hidden, true)
  assert.equal(page.actionsOf('open').length, 1)
  assert.equal(page.actionsOf('progress').length, 2)
  page.routes.progress = { ok: true, progress: { state: 'ready', candidateId: 'verified' } }
  page.routes.open = running
  await page.click('reject', running)
  assert.deepEqual(page.actionsTaken().slice(-3), ['decide', 'progress', 'open'])
  assert.equal(page.actions.at(-1).sessionId, 's2')
  assert.equal(page.actions.at(-1).candidateId, 'verified')
  assert.equal(page.actionsOf('generate').length, 1)
  assert.equal(page.get('session-find').disabled, false)
  assert.equal(page.get('session-status').dataset.tone, '')
})

test('在途状态检查新增审批时不发旧生成，不把未提交的项目当作生成任务', async () => {
  let finish
  const page = await sessionPage()
  await page.click('session-find')
  page.routes.status = new Promise(resolve => { finish = resolve })
  await page.tick(3000)
  await page.confirmCandidate()
  finish({ ...running, approval: { id: 'review' } })
  await flush()
  assert.match(page.get('session-status').textContent, /未提交/)
  assert.equal(page.get('session-retry').disabled, true)
  assert.equal(page.actionsOf('generate').length, 0)
  await page.click('reject', running)
  assert.equal(page.get('session-retry').disabled, false)
  await page.click('session-retry')
  assert.equal(page.actionsOf('discover').length, 2)
  assert.equal(page.actionsOf('progress').length, 0)
  assert.equal(page.actionsOf('generate').length, 0)
})

test('显式确认才生成，隐藏后仅查询已提交任务，恢复沿用所选会话和最新入口，不以迟到响应打开项目', async () => {
  let finish
  const page = await sessionPage({ status: stopped, generate: new Promise(resolve => { finish = resolve }) })
  page.choose('s2')
  await page.click('session-find')
  assert.deepEqual(page.actionsTaken(), ['status', 'sessions', 'discover'])
  const button = page.candidate()
  assert.equal(button.textContent, '让 AI 补建')
  await page.confirmCandidate()
  button.emit('click')
  const context = { ...invalidateOne.context, theme: 'light' }
  const name = 'ui.studio.browser'
  assert.deepEqual(page.actions.at(-1), { name, action: 'generate', context, sessionId: 's2', candidateId: 'missing' })
  page.context.visible = false
  await page.lifecycle('hidden')
  assert.equal(page.timers.size, 0)
  assert.equal(page.get('session-picker').hidden, true)
  assert.equal(page.get('session-select').children.length, 0)
  assert.equal(page.get('session-results').children.length, 0)
  page.context.visible = true
  page.context.theme = 'dark'
  page.routes.progress = queued
  await page.lifecycle('shown')
  assert.deepEqual(page.actionsTaken(), ['status', 'sessions', 'discover', 'generate', 'status', 'sessions', 'progress'])
  assert.equal(page.get('session-status').textContent, queued.progress.message)
  assert.equal(page.get('session-select').value, 's2')
  finish({ ok: true, progress: { state: 'ready', candidateId: 'stale' } })
  await flush()
  assert.equal(page.actionsOf('open').length, 0)
  page.routes.progress = ready
  await page.tick(2000)
  context.theme = 'dark'
  assert.deepEqual(page.actions.slice(-2), [
    { name, action: 'progress', context, sessionId: 's2' },
    { name, action: 'open', context, sessionId: 's2', candidateId: 'fresh' },
  ])
  assert.equal(page.actionsOf('generate').length, 1)
})

test('上下文复核期间切选、切走再切回、隐藏或停止，都不能发送旧确认或自动打开旧项目', async () => {
  for (const action of ['generate', 'open']) {
    for (const change of ['choose', 'hidden', action === 'open' ? 'contextChanged' : 'stop']) {
      const page = await sessionPage({ discover: { ok: true, candidates: [action === 'generate' ? missing : usable, usable] } })
      await page.click('session-find')
      let finish
      page.api.context = () => new Promise(resolve => { finish = resolve })
      await page.confirmCandidate()
      page.api.context = () => page.context
      if (change === 'choose') {
        page.choose('s2')
        page.choose('s1')
      } else if (change === 'hidden') {
        await page.lifecycle('hidden')
        await page.lifecycle('shown')
      } else if (change === 'contextChanged') await page.lifecycle('contextChanged')
      else {
        await page.click('stop')
        await page.click('confirm')
        page.routes.status = stopped
        await page.tick(3000)
      }
      finish(page.context)
      await flush()
      assert.equal(page.actionsOf(action).length, 0, `${action} / ${change}`)
      assert.equal(page.actionsOf('progress').length, 0)
      assert.equal(page.get('session-results').children.length, 0)
    }
  }
})

test('停止、失效、冲突或切换后重载列表，不复活未完成任务及迟到项目', async () => {
  for (const change of ['stop', 'conflict', 'contextChanged', 'invalid', 'statusFailure', 'exit']) {
    let finish
    const page = await sessionPage({ progress: new Promise(resolve => { finish = resolve }) })
    page.choose('s2')
    await page.click('session-find')
    await page.confirmCandidate()
    await page.tick(2000)
    assert.equal(page.actionsOf('progress').length, 1)
    if (change === 'stop') {
      await page.click('stop')
      await page.click('confirm')
    } else if (change === 'contextChanged') {
      page.context.visible = false
      await page.lifecycle('contextChanged')
    } else if (change === 'exit') {
      await page.click('back')
      assert.equal(page.closed(), 1)
    } else {
      if (change === 'invalid') page.context.contextKey = ''
      else page.routes.status = change === 'conflict' ? conflict : { ok: false }
      await page.click('refresh')
    }
    assert.equal(page.get('session-picker').hidden, true, change)
    assert.equal(page.get('session-status').textContent, '')
    assert.equal(page.get('session-results').children.length, 0)
    page.routes.status = stopped
    page.context.contextKey = 'scope'
    page.context.visible = true
    if (change === 'contextChanged' || change === 'exit') await page.lifecycle('shown')
    else await page.click('refresh')
    finish(ready)
    await flush()
    assert.equal(page.get('session-select').value, 's1')
    assert.equal(page.actionsOf('progress').length, 1, change)
    assert.equal(page.actionsOf('open').length, 0)
    assert.equal(page.actionsOf('sessions').length, 2)
  }
})

test('入口静默变化或宿主不可用时不发生成，同项目不同入口的旧确认不得挪用', async () => {
  for (const change of [{ workspace: '/two' }, { contextKey: 'new' }, { sessionId: 's2' }, { sessionId: '' }, { visible: false }, null]) {
    const page = await sessionPage()
    await page.click('session-find')
    if (change) Object.assign(page.context, change)
    else page.window.aicode = null
    await page.confirmCandidate()
    assert.equal(page.actionsOf('generate').length, 0)
    assert.equal(page.get('session-results').children.length, 0)
    if (change && change.visible !== false) {
      assert.equal(page.actionsOf('sessions').length, 2)
      assert.deepEqual(page.actions.at(-1).context, { ...invalidateOne.context, theme: 'light', ...change })
    } else assert.equal(page.get('session-picker').hidden, true)
  }
})

test('临时 pagehide 在同一入口恢复时只续查任务，不重新生成；切换入口则不续查', async () => {
  for (const changed of [true, false]) {
    const page = await sessionPage({ status: stopped, progress: queued })
    page.choose('s2')
    await page.click('session-find')
    await page.confirmCandidate()
    assert.equal(page.timers.size, 1)
    page.window.emit('pagehide')
    assert.equal(page.timers.size, 0)
    assert.equal(page.get('session-picker').hidden, true)
    if (changed) page.context.contextKey = 'other'
    page.window.emit('pageshow')
    await flush()
    assert.equal(page.get('session-select').value, changed ? 's1' : 's2')
    assert.equal(page.actionsOf('generate').length, 1)
    assert.equal(page.actionsOf('progress').length, changed ? 0 : 1)
    assert.equal(page.timers.size, changed ? 0 : 1)
  }
})

test('会话列表或候选返回前宿主被替换、入口静默变化，原响应不能重新显示或触发打开', async () => {
  for (const action of ['sessions', 'discover']) {
    for (const replaced of [true, false]) {
      let finish
      const page = await sessionPage({ [action]: new Promise(resolve => { finish = resolve }) })
      if (action === 'discover') await page.click('session-find')
      if (replaced) page.window.aicode = {}
      else page.context.sessionId = 's2'
      page.routes.sessions = sessionList
      finish(action === 'discover' ? { ok: true, candidates: [usable] } : { ok: true, sessions: [{ id: 's1', title: '过期列表' }] })
      await flush()
      assert.equal(page.get('session-picker').hidden, replaced)
      assert.equal(page.get('session-select').value, replaced ? '' : 's2')
      assert.equal(page.actionsOf('open').length, 0)
      assert.equal(page.get('session-results').children.length, 0)
      assert.equal(page.actionsOf('sessions').length, replaced ? 1 : 2)
    }
  }
})

test('在途状态检查先于会话操作完成，检测到冲突后丢弃原有确认；正常轮询不会清空选择', async () => {
  for (const next of [running, conflict]) {
    let finish
    const page = await sessionPage()
    await page.click('session-find')
    page.routes.status = new Promise(resolve => { finish = resolve })
    await page.tick(3000)
    await page.confirmCandidate()
    assert.equal(page.actionsOf('generate').length, 0)
    finish(next)
    await flush()
    assert.equal(page.actionsOf('generate').length, next === running ? 1 : 0)
    assert.equal(page.get('session-picker').hidden, next === conflict)
    assert.equal(page.actionsOf('sessions').length, 1)
  }
})

test('浮窗回工作台直接或延迟收到审批，按最新 ID 决定且保留原图和增量轮询', async () => {
  const opening = { ...running, opening: true }
  const approval = { id: 'a:1', label: '核验工作台标签' }
  for (const [delayed, id, choice] of [[false, 'reject', 'reject'], [true, 'allow', 'once']]) {
    const page = await setup(dock)
    await page.answer({ ...running, image: png, revision: 3, title: '工作稿' })
    await page.click('open')
    if (delayed) {
      await page.answer(opening)
      assert.equal(page.get('open').disabled, true)
      assert.equal(page.get('refresh').disabled, false)
      assert.equal(page.get('approval').hidden, true)
      await page.tick()
      assert.deepEqual(page.messages.at(-1).args, { action: 'snapshot', revision: 3 })
    }
    await page.answer({ ...opening, approval, unchanged: delayed })
    assert.equal(page.get('approval').hidden, false)
    assert.equal(page.get('approval-title').textContent, approval.label)
    assert.equal(page.get('open').disabled, true)
    assert.equal(page.document.activeElement, page.get('reject'))
    page.get('allow').focus()
    await page.tick()
    await page.answer({ ...opening, approval, unchanged: true })
    assert.equal(page.document.activeElement, page.get('allow'))
    assert.equal(page.messages.some(m => m.args.action === 'decide'), false)
    await page.tick()
    const late = page.messages.at(-1).requestId
    await page.click(id)
    const decision = page.messages.at(-1)
    assert.notEqual(decision.requestId, late)
    assert.deepEqual(decision.args, { action: 'decide', requestId: approval.id, choice })
    assert.equal(page.get('approval').hidden, true)
    for (const button of ['open', 'refresh', 'reject', 'allow']) assert.equal(page.get(button).disabled, true)
    await page.click(id)
    await page.answer({ ...opening, approval }, late)
    assert.equal(page.get('approval').hidden, true)
    assert.equal(page.messages.at(-1), decision)
    await page.answer(running)
    assert.equal(page.get('frame').src, png)
    assert.equal(page.get('title').textContent, '工作稿')
    assert.equal(page.get('open').disabled, false)
    await page.tick()
    assert.deepEqual(page.messages.at(-1).args, { action: 'snapshot', revision: 3 })
  }
})

test('浮窗按下后请求被替换、手势取消或二次连点不能误批另一请求', async () => {
  const page = await setup(dock)
  const pending = id => ({ ...running, opening: true, approval: { id, label: '切换工作台' } })
  const allow = page.get('allow')
  page.get('fold').focus()
  await page.answer(pending('a'))
  assert.equal(page.document.activeElement, page.get('fold'))
  allow.focus()
  allow.emit('pointerdown')
  await page.tick()
  await page.answer(pending('b'))
  assert.equal(page.document.activeElement, page.get('reject'))
  allow.emit('click', { detail: 1 })
  allow.emit('pointerdown')
  allow.emit('pointercancel')
  allow.emit('click', { detail: 1 })
  assert.equal(page.messages.some(m => m.args.action === 'decide'), false)
  allow.emit('pointerdown')
  allow.emit('click', { detail: 1 })
  await flush()
  assert.deepEqual(page.messages.at(-1).args, { action: 'decide', requestId: 'b', choice: 'once' })
  await page.answer(pending('c'))
  allow.emit('pointerdown')
  allow.emit('click', { detail: 2 })
  await flush()
  assert.equal(page.messages.filter(m => m.args.action === 'decide').length, 1)
  await page.click('reject')
  assert.deepEqual(page.messages.at(-1).args, { action: 'decide', requestId: 'c', choice: 'reject' })
  await page.answer({ ok: false, message: '本次决定已失效' })
  assert.equal(page.get('browser-status').textContent, '本次决定已失效')
  assert.equal(page.get('allow').disabled, true)
  assert.equal(page.get('open').disabled, false)
})

test('浮窗审批与快照结果独立，手动切回说明可见，不回显链接或批准异常请求', async () => {
  const page = await setup(dock)
  const browserMessage = '请切回手动打开的工作台标签。'
  await page.answer({ ...running, image: png, revision: 3, browserMessage })
  assert.equal(page.get('browser-status').textContent, browserMessage)
  assert.equal(page.get('browser-status').hidden, false)
  assert.equal(page.get('status').dataset.tone, 'good')
  await page.click('open')
  await page.answer({ ...running, browserMessage, message: '等待同步画面' })
  assert.equal(page.get('browser-status').textContent, browserMessage)
  await page.tick()
  await page.answer({ ...running, browserMessage: url, approval: { id: 'b', label: url }, image: url })
  assert.equal(page.get('frame').src, png)
  assert.equal(page.get('status').dataset.tone, 'error')
  assert.equal(page.get('allow').disabled, true)
  assert.equal(page.get('reject').disabled, false)
  for (const id of ['status', 'browser-status', 'approval-title']) assert.doesNotMatch(page.get(id).textContent, /pair=/)
  await page.tick()
  await page.answer({ ...running, approval: { id: 'x'.repeat(201), label: '测试' }, unchanged: true })
  assert.equal(page.get('approval').hidden, true)
  assert.equal(page.get('reject').disabled, true)
  await page.tick()
  await page.answer({ ...running, approval: { id: 'c', label: '<b>核验标签</b>' }, image: url })
  assert.equal(page.get('approval-title').textContent, '<b>核验标签</b>')
  assert.equal(page.get('allow').disabled, false)
  await page.tick()
  await page.tick()
  assert.equal(page.get('approval').hidden, true)
  assert.equal(page.get('open').disabled, false)
})

test('浮窗折叠、隐藏和离开清空审批，恢复时仅新快照可重新提供决定入口', async () => {
  for (const mode of ['fold', 'hidden', 'leave']) {
    const page = await setup(dock)
    const pending = { ...running, opening: true, approval: { id: 'a', label: '核验标签' } }
    await page.answer(pending)
    await page.tick()
    const late = page.messages.at(-1).requestId
    if (mode === 'fold') await page.click('fold')
    if (mode === 'hidden') { page.document.hidden = true; page.document.emit('visibilitychange') }
    if (mode === 'leave') page.window.emit('pagehide')
    await page.answer(pending, late)
    assert.equal(page.timers.size, 0)
    assert.equal(page.get('approval').hidden, true)
    assert.equal(page.get('approval-title').textContent, '')
    assert.equal(page.get('allow').disabled, true)
    if (mode === 'fold') await page.click('fold')
    if (mode === 'hidden') { page.document.hidden = false; page.document.emit('visibilitychange') }
    if (mode === 'leave') page.window.emit('pageshow')
    await page.answer(pending, late)
    assert.equal(page.get('approval').hidden, true)
    await page.answer(pending)
    assert.equal(page.get('approval').hidden, false)
    assert.equal(page.messages.some(m => m.args.action === 'decide'), false)
  }
})

test('浮窗自动轮询不打断回工作台与刷新，主动操作优先且旧回包失效', async () => {
  for (const [button, action] of [['open', 'open'], ['refresh', 'snapshot']]) {
    const page = await setup(dock)
    await page.answer({ ...running, image: png, revision: 3 })
    const target = page.get(button)
    target.focus()
    await page.tick()
    const poll = page.messages.at(-1).requestId
    assert.equal(target.disabled, false)
    assert.equal(page.document.activeElement, target)
    await page.click(button)
    assert.deepEqual(page.messages.at(-1).args, { action })
    assert.notEqual(page.messages.at(-1).requestId, poll)
    assert.equal(target.disabled, true)
    assert.equal(page.timers.size, 1)
    await page.answer(stopped, poll)
    assert.equal(page.get('frame').src, png)
    await page.answer({ ...running, unchanged: true, revision: 3 })
    assert.equal(target.disabled, false)
    assert.equal(page.timers.size, 1)
  }
})

test('浮窗回包超时可重试，不显示上次请求迟到的画面', async () => {
  const page = await setup(dock)
  const previous = page.messages[0].requestId
  await page.tick()
  assert.equal(page.get('status').dataset.tone, 'error')
  assert.equal(page.get('refresh').disabled, false)
  await page.click('refresh')
  await page.answer({ ...running, image: png }, previous)
  assert.equal(page.get('frame').hidden, true)
  await page.answer({ ...running, image: png, revision: 1 })
  assert.equal(page.get('frame').hidden, false)
  assert.equal(page.get('status').dataset.tone, 'good')
})

test('悬浮窗按请求配对，拒绝外部网址，验 PNG 后显示，未变更时只带 revision 刷新', async () => {
  const page = await setup(dock)
  assert.deepEqual(page.geometry[0], { left: 9, top: 1, width: 158, height: 54 })
  assert.equal(page.messages[0].type, 'studio.browser')
  assert.deepEqual(page.messages[0].args, { action: 'snapshot' })
  await page.answer({ ...running, image: png }, 'wrong')
  assert.equal(page.get('frame').hidden, true)
  await page.answer({ ...running, image: 'https://example.org/image.png' })
  assert.equal(page.get('frame').hidden, true)
  assert.equal(page.get('status').dataset.tone, 'error')
  await page.click('refresh')
  await page.answer({ ...running, image: png, revision: 7, title: '测试项目' })
  assert.equal(page.get('frame').src, png)
  assert.equal(page.get('frame').hidden, false)
  assert.equal(page.get('empty').hidden, true)
  await page.tick()
  assert.deepEqual(page.messages.at(-1).args, { action: 'snapshot', revision: 7 })
  await page.answer({ ...running, unchanged: true, revision: 7 })
  assert.equal(page.get('frame').src, png)
  await page.click('open')
  assert.deepEqual(page.messages.at(-1).args, { action: 'open' })
  await page.answer(running)
  await page.tick()
  await page.answer(stopped)
  assert.equal(page.get('frame').hidden, true)
  assert.equal(page.get('frame').src, undefined)
})

test('未变帧自动轮询清除收起失败及被折叠中断的刷新提示，保留原图', async () => {
  const page = await setup(dock)
  await page.answer({ ...running, image: png, revision: 8, title: '当前项目' })
  const resize = page.api.overlay.resize
  page.api.overlay.resize = async () => { throw new Error() }
  await page.click('fold')
  assert.equal(page.get('viewer').hidden, false)
  assert.match(page.get('status').textContent, /收起失败/)
  await page.tick()
  await page.answer({ ...running, unchanged: true, revision: 8 })
  assert.equal(page.get('status').dataset.tone, 'good')
  assert.doesNotMatch(page.get('status').textContent, /失败/)
  page.api.overlay.resize = resize
  await page.click('refresh')
  const interrupted = page.messages.at(-1).requestId
  assert.match(page.get('status').textContent, /正在刷新/)
  await page.click('fold')
  await page.click('fold')
  assert.deepEqual(page.messages.at(-1).args, { action: 'snapshot', revision: 8 })
  await page.answer({ ...running, revision: 8 })
  await page.answer(stopped, interrupted)
  assert.equal(page.get('status').dataset.tone, 'good')
  assert.doesNotMatch(page.get('status').textContent, /正在刷新/)
  assert.equal(page.get('frame').src, png)
})

test('关闭先通知后台，页面卸载或隐藏立即取消可见性兜底，迟到失败不再自关', async () => {
  for (const hide of [true, false]) {
    const page = await setup(dock)
    const post = page.api.overlay.postMessage
    let fail
    page.api.overlay.postMessage = data => { post(data); return new Promise((_, reject) => { fail = reject }) }
    await page.click('close')
    const request = page.messages.at(-1)
    assert.equal(request.type, 'studio.browser')
    assert.match(request.requestId, /^[a-zA-Z0-9-]{1,64}$/)
    assert.deepEqual(request.args, { action: 'close' })
    assert.equal(page.closed(), 0)
    assert.equal(page.timers.size, 1)
    assert.equal(page.get('fold').disabled, true)
    if (hide) { page.document.hidden = true; page.document.emit('visibilitychange') }
    else page.window.emit('pagehide')
    assert.equal(page.timers.size, 0)
    fail(new Error())
    await flush()
    assert.equal(page.closed(), 0)
  }
})

test('关闭消息未送达时立即自关，迟到失败不能触发二次兜底', async () => {
  for (const result of [false, { ok: false }, { delivered: false }, new Error()]) {
    const page = await setup(dock)
    page.api.overlay.postMessage = () => {
      if (result instanceof Error) throw result
      return result
    }
    await page.click('close')
    assert.equal(page.closed(), 1)
    assert.equal(page.timers.size, 0)
  }
  const page = await setup(dock)
  let fail
  page.api.overlay.postMessage = () => new Promise((_, reject) => { fail = reject })
  await page.click('close')
  await page.tick()
  fail(new Error())
  await flush()
  assert.equal(page.closed(), 1)
  assert.equal(page.timers.size, 0)
})

test('展开时关闭失败持续到下一次主动操作，自动同步仍可更新帧和空状态', async () => {
  for (const button of ['refresh', 'open', 'fold', 'close']) {
    const page = await setup(dock)
    const status = page.get('status')
    await page.answer({ ...running, image: png, revision: 8, title: '项目一' })
    const close = page.api.overlay.close
    page.api.overlay.close = async () => { throw new Error() }
    await page.click('close')
    await page.tick()
    page.api.overlay.close = close
    const message = status.textContent
    assert.match(message, /关闭失败/)
    assert.equal(page.get('close').disabled, false)
    assert.deepEqual(page.messages.at(-1).args, { action: 'snapshot', revision: 8 })
    for (const result of [
      { ...running, unchanged: true, revision: 8 },
      { ...running, image: png, revision: 9, title: '项目二' },
      running,
      { ok: false, message: '同步失败' },
      { ...running, image: png, revision: 10, title: '项目三' },
    ]) {
      await page.answer(result)
      assert.equal(status.textContent, message)
      assert.equal(status.dataset.tone, 'error')
      assert.equal(page.get('frame').hidden, !result.image && !result.unchanged)
      if (result.image) assert.equal(page.get('title').textContent, result.title)
      await page.tick()
    }
    assert.equal(page.get('refresh').disabled, false)
    assert.equal(page.get('open').disabled, false)
    await page.click(button)
    if (button === 'close') {
      await page.tick()
      assert.equal(page.closed(), 1)
      assert.equal(page.timers.size, 0)
      continue
    }
    if (button === 'fold') await page.click('fold')
    assert.doesNotMatch(status.textContent, /关闭失败/)
    await page.answer({ ...running, unchanged: true, revision: 10 })
    assert.doesNotMatch(status.textContent, /关闭失败/)
    await page.tick()
    await page.answer({ ...running, image: png, revision: 11 })
    assert.equal(status.dataset.tone, 'good')
  }
})

test('收起后关闭或展开失败通过可见标题朗读，重试展开恢复原项目名', async () => {
  const page = await setup(dock)
  await page.answer({ ...running, image: png, revision: 8, title: '原项目' })
  await page.click('fold')
  page.api.overlay.close = async () => { throw new Error() }
  await page.click('close')
  assert.deepEqual(page.messages.at(-1).args, { action: 'close' })
  await page.tick()
  const title = page.get('title')
  assert.equal(page.get('viewer').hidden, true)
  assert.equal(page.get('close').disabled, false)
  assert.equal(page.timers.size, 0)
  assert.match(title.textContent, /关闭失败/)
  assert.equal(title['aria-live'], 'polite')
  assert.equal(title.dataset.tone, 'error')
  const resize = page.api.overlay.resize
  page.api.overlay.resize = async () => { throw new Error() }
  await page.click('fold')
  assert.match(title.textContent, /展开失败/)
  page.api.overlay.resize = resize
  await page.click('fold')
  await page.answer({ ...running, unchanged: true, revision: 8 })
  assert.equal(title.textContent, '原项目')
  assert.notEqual(title.dataset.tone, 'error')
  assert.equal(page.get('viewer').hidden, false)
})

test('重设拖动区域成功后恢复标题提示，旧请求的迟到失败不能覆盖成功', async () => {
  const page = await setup(dock)
  const drag = page.get('drag-region')
  const setRegion = page.api.overlay.setDragRegion
  page.api.overlay.setDragRegion = async () => { throw new Error() }
  page.window.emit('resize')
  await flush()
  assert.equal(drag.title, '当前无法拖动')
  let fail
  page.api.overlay.setDragRegion = () => new Promise((_, reject) => { fail = reject })
  page.window.emit('resize')
  page.api.overlay.setDragRegion = setRegion
  page.window.emit('resize')
  await flush()
  assert.equal(drag.title, '拖动标题移动悬浮窗')
  fail(new Error())
  await flush()
  assert.equal(drag.title, '拖动标题移动悬浮窗')
})

test('收起、隐藏、关闭暂停悬浮轮询，展开恢复，丢弃迟到图片', async () => {
  const page = await setup(dock)
  await page.click('fold')
  assert.equal(page.get('viewer').hidden, true)
  assert.equal(page.get('fold')['aria-expanded'], 'false')
  assert.equal(page.timers.size, 0)
  await page.answer({ ...running, image: png })
  assert.equal(page.get('frame').hidden, true)
  await page.click('fold')
  assert.deepEqual(page.geometry.filter(Array.isArray), [[264, 56], [264, 448]])
  assert.equal(page.messages.length, 2)
  page.document.hidden = true
  page.document.emit('visibilitychange')
  assert.equal(page.timers.size, 0)
  page.document.hidden = false
  page.document.emit('visibilitychange')
  await flush()
  assert.equal(page.messages.length, 3)
  await page.click('close')
  assert.deepEqual(page.messages.at(-1).args, { action: 'close' })
  assert.equal(page.closed(), 0)
  await page.tick()
  assert.equal(page.timers.size, 0)
  assert.equal(page.closed(), 1)
})
