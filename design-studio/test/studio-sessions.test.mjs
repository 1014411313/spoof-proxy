import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const load = name => readFile(new URL(`../src/pages/studio-${name}`, import.meta.url), 'utf8')
const [html, script, css, dock] = await Promise.all(['launch.html', 'sessions.js', 'launch.css', 'dock.html'].map(load))
const context = { workspace: '/one', contextKey: 'scope', sessionId: 's2', theme: 'dark' }
const sessions = { ok: true, sessions: [{ id: 's1', title: '一号会话' }, { id: 's2', title: '二号会话' }] }
const ready = { id: 'one', project: '应用一', entry: '应用一/index.html', kind: 'ready', confirmed: true }
const missing = { id: 'two', project: '应用二', kind: 'missing', entry: '', output: '应用二/design.html' }
const upgrade = { id: 'three', project: '应用三', kind: 'upgrade', entry: '应用三/a.htm', output: '应用三/b.htm' }
const blocked = { id: 'four', project: '应用四', kind: 'blocked', reason: '无法确认项目入口。' }
const raw = '不应显示的会话原文 token=test'
const failure = { ok: false, message: raw }
const found = (...candidates) => ({ ok: true, candidates })
const progress = (state, candidateId) => ({ ok: true, progress: { state, message: raw, candidateId } })
const flush = () => new Promise(resolve => setImmediate(resolve))

function deferred() {
  let finish
  const value = new Promise(resolve => { finish = resolve })
  return { value, finish }
}

function element(tag, attributes = '') {
  const listeners = new Map()
  let text = ''
  return {
    tag, dataset: {}, children: [], value: '', hidden: /\bhidden\b/.test(attributes), disabled: /\bdisabled\b/.test(attributes),
    get textContent() { return text + this.children.map(child => child.textContent).join('') },
    set textContent(value) { text = value; this.children = [] },
    setAttribute(name, value) { this[name] = value },
    addEventListener(type, handler) { listeners.set(type, handler) },
    emit(type) { listeners.get(type)?.() },
    append(child) { this.children.push(child) },
    replaceChildren(...children) { this.children = children; this.value = children[0]?.value || '' },
    getBoundingClientRect: () => ({ top: 248, bottom: 267.5 }),
  }
}

function setup(...replies) {
  const elements = new Map([...html.matchAll(/<(\w+)\b[^>]*\bid="(session-[^"]+)"[^>]*>/g)].map(([attrs, tag, id]) => [id, element(tag, attrs)]))
  const get = id => elements.get(`session-${id}`)
  const document = { getElementById: id => elements.get(id), createElement: tag => element(tag), hidden: false }
  const window = { innerHeight: 640, scrollY: 0 }
  const timers = new Set()
  const calls = []
  runInNewContext(script, {
    document, window,
    setTimeout(handler) { timers.add(handler); return handler },
    clearTimeout(handler) { timers.delete(handler) },
  })
  function call(action, options) {
    calls.push([action, structuredClone(options)])
    const reply = replies.shift()
    if (reply instanceof Error) throw reply
    return reply
  }
  const view = window.createStudioSessions({ call, open: (sessionId, candidateId) => call('open', { sessionId, candidateId }) })
  return {
    ...view, get, document, window, calls, timers,
    status: () => get('status').textContent,
    cards: () => get('results').children,
    button: (index = 0) => get('results').children[index].children.find(child => child.tag === 'button'),
    choose(id) { get('select').value = id; get('select').emit('change') },
    async click(target = 'find') { (typeof target === 'string' ? get(target) : target).emit('click'); await flush() },
    async tick() {
      assert.equal(timers.size, 1)
      const [handler] = timers
      timers.delete(handler)
      handler()
      await flush()
    },
  }
}

test('会话选择区位于打开工作台前，使用本地经典脚本、原生有名称的下拉框和状态播报，不影响浮窗', () => {
  assert.match(html, /id="session-heading">按会话打开[\s\S]*id="session-find"[\s\S]*id="approval"[\s\S]*id="open"/)
  assert.match(html, /<select id="session-select"[^>]*aria-label="选择主会话"[^>]*disabled/)
  assert.match(html, /id="session-status" role="status" aria-live="polite"/)
  assert.match(html, /<script src="\.\/studio-sessions\.js"><\/script>\s*<script src="\.\/studio-launch\.js">/)
  assert.doesNotMatch(dock, /studio-sessions|session-picker/)
  assert.doesNotMatch(script, /innerHTML|localStorage|sessionStorage|console\.|window\.open\(|fetch\(|aicode\./)
  assert.match(css, /\.session-controls select\s*\{[^}]*width: 100%;[^}]*min-height: 44px/)
  assert.match(css, /@media \(max-width: 319px\)[^{]*\{[^}]*\.session-controls[^}]*minmax\(0, 1fr\)/)
})

test('同步同一上下文或切换配色不重载，匹配当前会话但不自动发现，点击后单个可用项目只打开一次', async () => {
  const list = deferred()
  const match = deferred()
  const page = setup(list.value, match.value, { ok: true })
  const first = page.sync(context)
  assert.equal(page.get('find').disabled, true)
  await page.sync({ ...context, theme: 'light' })
  list.finish(sessions)
  await first
  await page.sync(context)
  assert.deepEqual(page.calls, [['sessions', {}]])
  assert.equal(page.get('select').value, 's2')
  assert.equal(page.get('find').disabled, false)
  await page.click()
  await page.click()
  await page.sync(context)
  assert.equal(page.get('find').disabled, true)
  match.finish(found(ready))
  await flush()
  assert.deepEqual(page.calls.slice(1), [['discover', { sessionId: 's2' }], ['open', { sessionId: 's2', candidateId: 'one' }]])
  assert.match(page.status(), /已请求打开项目/)
  assert.equal(page.get('status').dataset.tone, '')
  assert.equal(page.timers.size, 0)
})

test('未知当前会话时即使只有一项也不代选；改变下拉选项清除旧结果且不自动发送请求', async () => {
  for (const sessionId of ['', 's3', undefined]) {
    const page = setup({ ok: true, sessions: [sessions.sessions[0]] }, found(ready), { ok: true })
    const scope = { ...context, sessionId }
    await page.sync(scope)
    assert.equal(page.get('select').value, '')
    assert.equal(page.get('find').disabled, true)
    await page.click()
    page.choose('s1')
    await page.sync(scope)
    assert.equal(page.get('select').value, 's1')
    assert.deepEqual(page.calls, [['sessions', {}]])
    await page.click()
    assert.deepEqual(page.calls.at(-1), ['open', { sessionId: 's1', candidateId: 'one' }])
  }
})

for (const [index, id] of [[2, 'lookup'], [3, 'create']]) test(`无项目入口时确认 ${id}，跟踪回复只回查不自动打开`, async () => {
  const page = setup(sessions, { ...found(), assistance: { find: 'lookup', prepare: 'create' } },
    progress('queued'), progress('reported'), found({ ...ready, recommended: true }))
  await page.sync(context)
  await page.click()
  await page.click(page.button())
  assert.match(page.get('results').textContent, /二号会话.*token/)
  assert.equal(page.calls.length, 2)
  const button = page.cards()[0].children[index]
  await page.click(button); await page.click(button)
  await page.tick()
  assert.deepEqual(page.calls.slice(2), [['generate', { sessionId: 's2', candidateId: id }], ['progress', { sessionId: 's2' }], ['discover', { sessionId: 's2' }]])
  assert.match(page.get('results').textContent, /原会话 AI 指定入口/)
  assert.equal(page.button().textContent, '打开项目')
})

test('多个项目不自动打开，逐项展示项目、相对路径和可访问的操作，受阻项目不可点选', async () => {
  const page = setup(sessions, found(ready, blocked, missing, upgrade), { ok: true })
  await page.sync(context)
  await page.click()
  assert.equal(page.cards().length, 4)
  for (const [index, candidate] of [ready, blocked, missing, upgrade].entries()) {
    const card = page.cards()[index]
    assert.ok(card.textContent.includes(candidate.project))
    if (candidate.entry) assert.ok(card.textContent.includes(candidate.entry))
    if (candidate.kind === 'blocked') assert.equal(page.button(index), undefined)
    else assert.equal(page.button(index)['aria-describedby'], card.children[0].id)
  }
  assert.equal(page.calls.length, 2)
  const stale = page.button(2)
  await page.click(page.button(0))
  await page.click(stale)
  assert.deepEqual(page.calls.slice(2), [['open', { sessionId: 's2', candidateId: 'one' }]])
})

test('补建与升级必须核对会话、项目、保存位置、token 与原件保护，明确点选一次才生成', async () => {
  for (const [candidate, label] of [[missing, '让 AI 补建'], [upgrade, '另存升级']]) {
    const job = deferred()
    const page = setup(sessions, found(candidate), job.value, progress('working'), progress('approval'), progress('ready', 'new'), { ok: true })
    await page.sync(context)
    page.choose('s1')
    await page.click()
    const card = page.cards()[0]
    for (const text of ['一号会话', candidate.project, candidate.output, '消耗 token', '不覆盖原件']) assert.ok(card.textContent.includes(text), text)
    const button = page.button()
    assert.equal(button.textContent, label)
    assert.equal(page.calls.length, 2)
    await page.click(button)
    await page.click(button)
    await page.click()
    assert.deepEqual(page.calls.slice(2), [['generate', { sessionId: 's1', candidateId: candidate.id }]])
    job.finish(progress('queued'))
    await flush()
    for (const message of [/排队/, /生成/, /原聊天授权/]) {
      assert.match(page.status(), message)
      assert.doesNotMatch(page.status(), /原文|token=test/)
      assert.equal(page.get('find').disabled, true)
      assert.equal(page.get('results').hidden, true)
      assert.equal(page.get('retry').hidden, true)
      await page.sync(context)
      await page.click()
      await page.tick()
    }
    assert.deepEqual(page.calls.slice(3), [
      ['progress', { sessionId: 's1' }], ['progress', { sessionId: 's1' }], ['progress', { sessionId: 's1' }],
      ['open', { sessionId: 's1', candidateId: 'new' }],
    ])
    assert.equal(page.timers.size, 0)
  }
})

test('审批锁覆盖载入完成、查找回包及重试，解锁不得跳过选择或在途请求', async () => {
  const list = deferred()
  const search = deferred()
  const page = setup(list.value, search.value, failure, { ok: true })
  page.setLocked(true)
  const loading = page.sync(context)
  list.finish(sessions)
  await loading
  assert.equal(page.get('select').disabled, true)
  await page.click()
  assert.equal(page.calls.length, 1)
  page.setLocked(false)
  await page.click()
  page.setLocked(true)
  page.setLocked(false)
  assert.equal(page.get('find').disabled, true)
  page.setLocked(true)
  search.finish(found(ready))
  await flush()
  assert.equal(page.button().disabled, true)
  await page.click(page.button())
  assert.equal(page.calls.length, 2)
  page.setLocked(false)
  await page.click(page.button())
  assert.match(page.status(), /打开项目失败/)
  page.setLocked(true)
  assert.equal(page.get('retry').disabled, true)
  await page.click('retry')
  page.setLocked(false)
  assert.equal(page.get('retry').disabled, false)
  await page.click('retry')
  assert.deepEqual(page.calls.map(([action]) => action), ['sessions', 'discover', 'open', 'open'])
  assert.match(page.status(), /已请求打开项目/)
  assert.equal(page.get('status').dataset.tone, '')
})

test('从长候选列表提交后仅在反馈出屏时滚回，不抢焦点、不随进度轮询重复滚动', async () => {
  for (const [top, expected] of [[-59.75, 1], [-0.5, 1], [620.75, 1], [66.25, 0], [620.5, 0]]) {
    const job = deferred()
    const page = setup(sessions, found(ready, upgrade, missing), job.value, progress('working'), progress('approval'), failure)
    await page.sync(context)
    await page.click()
    const status = page.get('status')
    const scrolls = []
    let y = top
    status.getBoundingClientRect = () => ({ top: y, bottom: y + 19.5 })
    status.scrollIntoView = options => { scrolls.push({ ...options }); y = 300 }
    page.document.activeElement = page.get('select')
    await page.click(page.button(2))
    assert.equal(page.cards().length, 0)
    assert.match(page.status(), /正在提交/)
    assert.deepEqual(scrolls, expected ? [{ block: 'center', inline: 'nearest' }] : [], `top=${top}`)
    job.finish(progress('approval'))
    await flush()
    assert.match(page.status(), /原聊天授权/)
    y = -60
    for (const message of [/正在生成/, /原聊天授权/, /重试查询/]) {
      await page.tick()
      assert.match(page.status(), message)
    }
    assert.equal(page.document.activeElement, page.get('select'))
    assert.equal(scrolls.length, expected)
  }
})

test('操作回包新增错误使反馈出屏时滚回；用户已滚动、切焦或切换会话则不回拉', async () => {
  for (const change of ['none', 'scroll', 'focus', 'session']) {
    const job = deferred()
    const page = setup(sessions, found(ready, missing), job.value)
    await page.sync(context)
    await page.click()
    const status = page.get('status')
    let scrolls = 0
    status.getBoundingClientRect = () => ({ top: 610, bottom: status.dataset.tone === 'error' ? 654 : 630 })
    status.scrollIntoView = () => { scrolls++ }
    await page.click(page.button(1))
    if (change === 'scroll') page.window.scrollY = 100
    if (change === 'focus') page.document.activeElement = page.get('select')
    if (change === 'session') page.choose('s1')
    job.finish(failure)
    await flush()
    assert.equal(scrolls, change === 'none' ? 1 : 0, change)
    if (change !== 'session') assert.match(page.status(), /重试查询/)
  }
})

test('仅展示简短中文任务进度，不回显路径、凭证、网页标签、控制字符及超长文本', async () => {
  const message = '原会话 AI 正在生成独立 HTML。'
  const failed = '等待生成超时，请回聊天页核对进度，未停止原会话。'
  const state = (state, message) => ({ ok: true, progress: { state, message } })
  const rejected = ['路径：/one/a.html', raw, '凭证：<b>测试</b>', '进度\u202e隐藏', '原'.repeat(121), '链接 https://example.org/']
  const page = setup(sessions, state('working', message), ...rejected.map(value => state('working', value)), state('failed', failed), { ...found(missing), ...state('failed', failed) })
  await page.sync(context)
  await page.click()
  assert.equal(page.status(), message)
  for (const value of rejected) {
    await page.tick()
    assert.equal(page.status(), 'AI 正在生成设计页面…', value)
  }
  await page.tick()
  assert.equal(page.status(), failed)
  await page.click('retry')
  assert.equal(page.status(), failed)
  assert.equal(page.button().textContent, '让 AI 补建')
  assert.equal(page.calls.some(([action]) => action === 'generate'), false)
})

test('明确清理会话后同入口也不会续查，异步选择校验不能被切回原项重新激活', async () => {
  const page = setup(sessions, found(missing), progress('queued'), sessions)
  await page.sync(context)
  const current = page.guard('s2')
  assert.equal(current(), true)
  page.choose('s1')
  page.choose('s2')
  assert.equal(current(), false)
  await page.click()
  await page.click(page.button())
  const pending = page.guard('s2')
  assert.equal(pending(), true)
  page.suspend({ forget: true })
  await page.sync(context)
  assert.equal(pending(), false)
  assert.equal(page.timers.size, 0)
  assert.deepEqual(page.calls.map(([action]) => action), ['sessions', 'discover', 'generate', 'sessions'])
})

test('发现已有任务优先恢复进度，不展示重复生成按钮；任务失败后重试仅重新查找', async () => {
  const page = setup(sessions, { ...found(missing), ...progress('working') }, progress('failed'), { ...found(missing), ...progress('failed') })
  await page.sync(context)
  await page.click()
  assert.equal(page.cards().length, 0)
  await page.tick()
  assert.equal(page.get('retry').hidden, false)
  assert.match(page.status(), /未完成/)
  await page.click('retry')
  assert.equal(page.button().textContent, '让 AI 补建')
  assert.deepEqual(page.calls.map(([action]) => action), ['sessions', 'discover', 'progress', 'discover'])
})

test('切换下拉选项时失效旧发现结果、确认按钮与轮询，不会错开项目或跨会话提交', async () => {
  const search = deferred()
  const check = deferred()
  const page = setup(sessions, search.value, found(missing), { ...found(missing), ...progress('approval') }, check.value)
  await page.sync(context)
  await page.click()
  page.choose('s1')
  search.finish(found(ready))
  await flush()
  assert.equal(page.calls.length, 2)
  await page.click()
  const old = page.button()
  page.choose('s2')
  await page.click(old)
  assert.equal(page.cards().length, 0)
  await page.click()
  await page.tick()
  page.choose('s1')
  check.finish(progress('ready', 'late'))
  await flush()
  assert.equal(page.get('find').disabled, false)
  assert.equal(page.timers.size, 0)
  assert.deepEqual(page.calls.map(([action]) => action), ['sessions', 'discover', 'discover', 'discover', 'progress'])
})

test('隐藏时清空可见内容并停止轮询，原上下文恢复只查原任务进度，迟到结果无效', async () => {
  const check = deferred()
  const page = setup(sessions, found(missing), progress('queued'), check.value, sessions, progress('approval'), progress('ready', 'fresh'), { ok: true })
  await page.sync(context)
  page.choose('s1')
  await page.click()
  await page.click(page.button())
  await page.tick()
  page.document.hidden = true
  page.suspend()
  await page.sync(context)
  assert.equal(page.get('picker').hidden, true)
  assert.equal(page.get('select').textContent, '')
  assert.equal(page.timers.size, 0)
  page.document.hidden = false
  await page.sync(context)
  assert.equal(page.get('select').value, 's1')
  assert.deepEqual(page.calls.at(-1), ['progress', { sessionId: 's1' }])
  check.finish(progress('ready', 'late'))
  await flush()
  assert.match(page.status(), /原聊天授权/)
  await page.tick()
  assert.deepEqual(page.calls.filter(([action]) => action === 'open'), [['open', { sessionId: 's1', candidateId: 'fresh' }]])
})

test('任一上下文字段改变均停旧轮询，清理跨区确认与未完成的会话列表', async () => {
  for (const change of [{ workspace: '/two' }, { contextKey: 'other' }, { sessionId: 's1' }]) {
    const list = deferred()
    const page = setup(list.value, sessions, found(upgrade), progress('queued'), sessions)
    const initial = page.sync(context)
    await page.sync({ ...context, ...change })
    list.finish(failure)
    await initial
    assert.equal(page.get('select').value, change.sessionId || 's2')
    await page.click()
    await page.click(page.button())
    assert.equal(page.timers.size, 1)
    await page.sync(context)
    assert.equal(page.timers.size, 0)
    assert.equal(page.get('select').value, 's2')
    assert.equal(page.get('retry').hidden, true)
    assert.deepEqual(page.calls.map(([action]) => action), ['sessions', 'sessions', 'discover', 'generate', 'sessions'])
  }
})

test('空列表、未找到、发现异常、打开失败均允许明确重试且不回显错误或会话原文', async () => {
  const page = setup(failure, { ok: true, sessions: [] }, sessions, new Error(raw), found(), { ...found(ready), ...progress('idle') }, failure, { ok: true })
  await page.sync(context)
  for (const expected of [/无法读取/, /没有可选/]) {
    assert.match(page.status(), expected)
    assert.doesNotMatch(page.status(), /原文|token=test/)
    assert.equal(page.get('select').disabled, true)
    assert.equal(page.get('retry').hidden, false)
    await page.click('retry')
  }
  await page.click()
  for (const expected of [/查找项目失败/, /没有找到/, /打开项目失败/]) {
    assert.match(page.status(), expected)
    assert.doesNotMatch(page.status(), /原文|token=test/)
    assert.equal(page.get('retry').hidden, false)
    await page.click('retry')
  }
  assert.match(page.status(), /已请求打开项目/)
  assert.equal(page.get('status').dataset.tone, '')
  assert.deepEqual(page.calls.at(-1), ['open', { sessionId: 's2', candidateId: 'one' }])
})

test('提交结果不明或轮询抛错时重试只查询；缺少生成项目 ID 不猜测原项目', async () => {
  const page = setup(sessions, found(missing), failure, new Error(raw), progress('ready'), found(ready), { ok: true })
  await page.sync(context)
  await page.click()
  await page.click(page.button())
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.match(page.status(), /重试查询/)
    assert.doesNotMatch(page.status(), /原文|token=test/)
    assert.equal(page.get('find').disabled, true)
    await page.click('retry')
  }
  assert.equal(page.calls.some(([action]) => action === 'open'), false)
  await page.click('retry')
  assert.deepEqual(page.calls.map(([action]) => action), ['sessions', 'discover', 'generate', 'progress', 'progress', 'discover', 'open'])
})

test('工作区根目录既能打开 HTML 也能补建，提交前再次核对下拉框仍选中原会话', async () => {
  const page = setup(sessions, found({ ...ready, project: '.', entry: 'index.html' }), { ok: true }, found({ ...missing, project: '.', output: 'new.htm' }))
  await page.sync(context)
  await page.click()
  assert.deepEqual(page.calls.at(-1), ['open', { sessionId: 's2', candidateId: 'one' }])
  await page.click()
  assert.match(page.cards()[0].textContent, /工作区根目录/)
  page.get('select').value = 's1'
  await page.click(page.button())
  assert.equal(page.calls.length, 4)
})

test('无效项目、越界路径、同址升级与不可核对的目标不提供动作；不显示链接或凭证', async () => {
  const page = setup({ ok: true, sessions: [{ id: 's2', title: raw }] }, found(
    null, { ...ready, entry: '/root/secret.html' }, { ...blocked, reason: raw },
    { ...upgrade, output: upgrade.entry }, { ...upgrade, output: undefined }, { ...missing, output: '../bad.html' },
    { ...upgrade, output: '应用三/A.HTM' }, { ...upgrade, entry: '' }, { ...upgrade, output: '应用三/.hidden/a.htm' },
    { ...missing, output: '应用三/b.htm' }, { ...missing, output: '应用二/app.js' }, { ...missing, output: '' },
    { ...ready, entry: 'https://example.org/' }, { ...missing, output: 'token=test' },
  ))
  await page.sync(context)
  await page.click()
  assert.ok(page.cards().every((_, index) => !page.button(index)))
  assert.doesNotMatch(page.get('select').textContent + page.get('results').textContent, /原文|token=test|secret|bad\.html|example\.org/)
  assert.equal(page.calls.length, 2)
})
