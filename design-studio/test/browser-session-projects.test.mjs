import assert from 'node:assert/strict'
import { basename, dirname, resolve } from 'node:path'
import test from 'node:test'
import { createService } from '../dist/browser/service.mjs'
import { packageWorkspacePreview } from '../dist/preview-runtime/index.mjs'

const context = { workspace: '/studio/projects', contextKey: 'scope-one', sessionId: 'launcher', theme: 'light' }
const sessionId = 'selected'
const sessions = [{ id: context.sessionId, title: '入口会话' }, { id: sessionId, title: '设计会话' }]
const now = 1_700_000_000_000
const page = '<!doctype html><html><head><title>商店</title></head><body><main><h1>今日上新</h1><p>查看全部商品</p></main></body></html>'
const shell = '<!doctype html><html><head><title>旧页面</title></head><body><div id="app"></div></body></html>'
const absolute = path => resolve(context.workspace, path)

function fixture(t, entrySessionId = context.sessionId) {
  t.mock.method(Date, 'now', () => now)
  const calls = [], previews = [], unexpected = []
  const rows = [
    ...sessions.map(item => ({ ...item, internal: '私密宿主字段' })),
    { id: 'child', title: '子会话', isSubagent: true },
    { id: 'nested', title: '下级会话', parentSessionId: sessionId },
  ]
  const files = new Map([
    [absolute('catalog/index.html'), page], [absolute('legacy/index.htm'), shell],
    [absolute('locked/index.html'), page], [absolute('mobile/package.json'), '{}'],
    [absolute('other/index.html'), page], [absolute('index.html'), page],
  ])
  const dirs = new Set([context.workspace, ...Array.from(files.keys(), path => dirname(path))])
  const host = {
    calls, previews, files,
    messages: [
      { role: 'user', content: '项目目录：`mobile`。\n私密聊天正文' },
      { role: 'assistant', content: '项目入口：`catalog/index.html`、`legacy/index.htm`、`locked/index.html`。' },
      { role: 'tool', content: '项目入口：`other/index.html`' },
    ],
    historySessionId: sessionId,
    run: { running: false, status: 'success', startedAt: now - 200, finishedAt: now - 100 },
    approvals: { tool: null, question: null, plan: null },
    get sent() { return calls.filter(call => call.method === 'host.chat.sendMessage').map(call => call.args) },
  }
  function stat(path) {
    return { exists: dirs.has(path) || files.has(path), isDir: dirs.has(path), isSymlink: false, size: Buffer.byteLength(files.get(path) ?? '') }
  }
  const service = createService({
    bind(scope) {
      const resolvePath = path => resolve(scope.workspace, path)
      return {
        context: { ...scope }, resolvePath,
        async invoke(handler, { path, requestId }) {
          if (handler !== 'ui.studio.preview') unexpected.push(handler)
          const url = resolvePath(path)
          previews.push(url)
          if (!files.has(url) || url === absolute('locked/index.html')) throw new Error('私密读取错误')
          const { kind, entry, srcdoc, fingerprint, sanitized, degraded, skippedResources } = await packageWorkspacePreview({
            root: scope.workspace, entry: url, html: files.get(url), requestId,
          })
          return { ok: true, status: 'ready', kind, source: { kind: 'file', label: url, url }, entry, srcdoc, fingerprint, sanitized, degraded, skippedResources }
        },
      }
    },
    async hostCall(method, args = {}) {
      calls.push({ method, args })
      const { path, sessionId: id } = args
      switch (method) {
        case 'host.chat.listSessions': return { sessions: rows }
        case 'host.chat.getSession': return { session: rows.find(item => item.id === id) }
        case 'host.chat.listMessages': return id === sessionId
          ? { sessionId: host.historySessionId, messages: host.messages, hasMore: false }
          : { sessionId: id, messages: [{ role: 'user', content: '项目入口：`other/index.html`' }], hasMore: false }
        case 'host.chat.getRunState': return { sessionId: id, run: id === sessionId ? host.run : null }
        case 'host.chat.listApprovals': return host.approvals
        case 'host.chat.sendMessage': return { sessionId: id, accepted: true }
        case 'host.fs.stat': return stat(path)
        case 'host.fs.list': return { entries: [...dirs, ...files.keys()].filter(item => dirname(item) === path)
          .map(item => ({ name: basename(item), ...stat(item) })) }
        default: unexpected.push(method); throw new Error('私密宿主错误')
      }
    },
  })
  t.after(async () => {
    await service.close()
    assert.deepEqual(unexpected, [], '不应启动浏览器、写文件、代批、停止会话或调用其他宿主能力')
  })
  host.ui = async (action, fields = {}) => {
    const result = await service.ui({ action, context: { ...context, sessionId: entrySessionId }, ...fields })
    assert.doesNotMatch(JSON.stringify(result), /私密|\/studio\/projects|#pair=|<html>/u)
    return result
  }
  host.discover = async () => {
    assert.equal((await host.ui('sessions')).ok, true)
    const result = await host.ui('discover', { sessionId })
    assert.equal(result.ok, true, result.message)
    assert.equal(result.candidates.length, 4)
    return Object.fromEntries(result.candidates.map(candidate => [candidate.kind, candidate]))
  }
  return host
}

function progress(result, state) {
  assert.equal(result.ok, true, result.message)
  assert.equal(result.progress?.state, state)
  assert.ok(result.progress.message.trim())
  assert.equal(Object.hasOwn(result.progress, 'entry'), false)
  if (state === 'ready') assert.ok(result.progress.candidateId.trim())
  else assert.equal(result.progress.candidateId, undefined)
  return result.progress
}

for (const entry of ['', context.sessionId]) {
  test(`从${entry ? '聊天页' : '无会话入口'}列出主会话，只返回 id 和标题，不读聊天正文`, async t => {
    const f = fixture(t, entry)
    const result = await f.ui('sessions')
    assert.equal(result.ok, true)
    assert.deepEqual(result.sessions.toSorted((a, b) => a.id.localeCompare(b.id)), sessions)
    assert.deepEqual(f.calls.map(call => call.method), ['host.chat.listSessions'])
    assert.equal(f.calls[0].args.includeSubagents, false)
  })
}

test('只查所选主会话：完整正文、读取受阻、空壳入口和无入口代码项目分开返回，不自动生成', async t => {
  const f = fixture(t)
  const found = await f.discover()
  assert.deepEqual(Object.keys(found).sort(), ['blocked', 'missing', 'ready', 'upgrade'])
  const ids = new Set()
  for (const [kind, project, entry] of [
    ['ready', 'catalog', 'catalog/index.html'], ['blocked', 'locked', 'locked/index.html'],
    ['upgrade', 'legacy', 'legacy/index.htm'], ['missing', 'mobile', ''],
  ]) {
    const candidate = found[kind]
    assert.equal(candidate.project, project)
    assert.equal(candidate.entry, entry)
    assert.ok(candidate.id.trim() && candidate.reason.trim())
    ids.add(candidate.id)
    if (kind === 'upgrade' || kind === 'missing') {
      assert.ok(candidate.output.startsWith(`${project}/`))
      assert.match(candidate.output, /\.html?$/iu)
      assert.notEqual(candidate.output.toLowerCase(), entry.toLowerCase())
      assert.ok(!f.files.has(absolute(candidate.output)))
    }
  }
  assert.equal(ids.size, 4)
  assert.deepEqual(f.calls.filter(call => call.method === 'host.chat.listMessages').map(call => call.args.sessionId), [sessionId])
  assert.deepEqual(f.previews.sort(), ['catalog/index.html', 'legacy/index.htm', 'locked/index.html'].map(absolute))
  assert.deepEqual(f.sent, [])
})

for (const mode of ['find', 'prepare']) test(`无入口时由所选原会话 ${mode}，一次确认只发一次，回查实际 HTML`, async t => {
  const f = fixture(t)
  f.messages = []
  await f.ui('sessions')
  const { candidates, assistance } = await f.ui('discover', { sessionId })
  assert.deepEqual(candidates, [])
  assert.equal(f.sent.length, 0)
  const candidateId = assistance[mode]
  assert.equal((await f.ui('generate', { sessionId: context.sessionId, candidateId })).ok, false)
  progress(await f.ui('generate', { sessionId, candidateId, text: '不允许透传' }), 'queued')
  assert.equal((await f.ui('generate', { sessionId, candidateId })).ok, false)
  assert.equal(f.sent.length, 1)
  assert.equal(f.sent[0].sessionId, sessionId)
  assert.match(f.sent[0].text, /设计工作台入口：/)
  assert.doesNotMatch(f.sent[0].text, /不允许透传/)
  if (mode === 'find') assert.match(f.sent[0].text, /不创建或修改任何文件/)
  else assert.match(f.sent[0].text, /仅在找不到可用入口时.*禁止覆盖/)
  f.run = { running: true, startedAt: now, status: 'running' }
  progress(await f.ui('progress', { sessionId }), 'working')
  f.run = { running: false, startedAt: now, finishedAt: now + 1, status: 'success' }
  f.messages = [{ role: 'assistant', content: '设计工作台入口：`catalog/index.html`' }]
  progress(await f.ui('progress', { sessionId }), 'reported')
  const reply = await f.ui('discover', { sessionId })
  assert.equal(reply.candidates[0].recommended, true)
  assert.equal(reply.candidates[0].kind, 'ready')
  assert.equal(reply.candidates[0].entry, 'catalog/index.html')
  assert.equal(f.sent.length, 1)
})

test('找入口的旧确认、待审批和会话忙碌均不发送', async t => {
  const f = fixture(t)
  await f.ui('sessions')
  const discover = async () => (await f.ui('discover', { sessionId })).assistance.find
  const first = await discover(), second = await discover()
  assert.equal((await f.ui('generate', { sessionId, candidateId: first })).ok, false)
  f.approvals.plan = { sessionId }
  progress(await f.ui('generate', { sessionId, candidateId: second }), 'failed')
  f.approvals.plan = null
  f.run = { running: true, status: 'running', startedAt: now }
  progress(await f.ui('generate', { sessionId, candidateId: await discover() }), 'failed')
  assert.equal(f.sent.length, 0)
})

test('聊天历史回执错会话，不能据此读取任何项目或生成候选', async t => {
  const f = fixture(t)
  assert.equal((await f.ui('sessions')).ok, true)
  f.historySessionId = context.sessionId
  const result = await f.ui('discover', { sessionId })
  assert.equal(result.ok, false)
  assert.ok(!result.candidates?.length)
  assert.deepEqual(f.previews, [])
  assert.ok(!f.calls.some(({ method }) => method.startsWith('host.fs.')))
})

for (const kind of ['missing', 'upgrade']) {
  test(`${kind} 并发确认只发送一次，旧轮不算完成，等待审批后只核验新轮指定输出并返回候选`, async t => {
    const f = fixture(t, kind === 'missing' ? '' : context.sessionId)
    const { id, project, entry, output } = (await f.discover())[kind]
    f.previews.length = 0
    const poll = () => f.ui('progress', { sessionId })
    progress(await poll(), 'idle')
    const generate = () => f.ui('generate', { sessionId, candidateId: id })
    for (const result of await Promise.all([generate(), generate()])) progress(result, 'queued')
    assert.equal(f.sent.length, 1)
    assert.equal(f.sent[0].sessionId, sessionId)
    assert.deepEqual(JSON.parse(f.sent[0].text.split('\n').at(-1)), { project, entry, output })
    assert.doesNotMatch(f.sent[0].text, /私密|\/studio\/projects/u)
    progress(await poll(), 'queued')
    f.run = { running: true, status: 'running', startedAt: now }
    progress(await poll(), 'working')
    f.approvals.tool = { sessionId, requestId: 'ask', text: '私密审批正文' }
    progress(await poll(), 'approval')
    f.approvals.tool = null
    assert.ok(!f.previews.includes(absolute(output)))
    f.files.set(absolute(output), page)
    f.run = { running: false, status: 'success', startedAt: now, finishedAt: now }
    const { candidateId } = progress(await poll(), 'ready')
    assert.equal(f.previews.at(-1), absolute(output))
    assert.equal((await f.ui('open', { sessionId: context.sessionId, candidateId })).ok, false)
    assert.equal(f.sent.length, 1)
  })
}

test('同一会话连续确认补建和升级，进行中不切换目标，结束后跟踪下一份输出', async t => {
  const f = fixture(t)
  const { missing, upgrade } = await f.discover()
  const generate = candidate => f.ui('generate', { sessionId, candidateId: candidate.id })
  const poll = () => f.ui('progress', { sessionId })
  progress(await generate(missing), 'queued')
  progress(await generate(upgrade), 'queued')
  assert.equal(f.sent.length, 1)
  f.files.set(absolute(missing.output), page)
  f.run = { running: false, status: 'success', startedAt: now, finishedAt: now }
  const first = progress(await poll(), 'ready')
  assert.equal(f.previews.at(-1), absolute(missing.output))
  assert.equal(progress(await generate(missing), 'ready').candidateId, first.candidateId)
  assert.equal(f.sent.length, 1)
  progress(await generate(upgrade), 'queued')
  assert.deepEqual(f.sent.map(request => JSON.parse(request.text.split('\n').at(-1)).output), [missing.output, upgrade.output])
  progress(await poll(), 'queued')
  f.files.set(absolute(upgrade.output), page)
  f.run = { running: false, status: 'success', startedAt: now + 1, finishedAt: now + 2 }
  const second = progress(await poll(), 'ready')
  assert.notEqual(second.candidateId, first.candidateId)
  assert.equal(progress(await poll(), 'ready').candidateId, second.candidateId)
  assert.equal(f.previews.at(-1), absolute(upgrade.output))
})

test('重新查找保留已核验的新入口，但撤销旧的打开和生成编号', async t => {
  const f = fixture(t)
  const { ready, missing, upgrade } = await f.discover()
  progress(await f.ui('generate', { sessionId, candidateId: missing.id }), 'queued')
  f.files.set(absolute(missing.output), page)
  f.run = { running: false, status: 'success', startedAt: now, finishedAt: now }
  const generated = progress(await f.ui('progress', { sessionId }), 'ready')
  const refreshed = await f.ui('discover', { sessionId })
  assert.ok(refreshed.ok && refreshed.candidates.some(item => item.kind === 'ready' && item.entry === missing.output))
  for (const candidateId of [ready.id, generated.candidateId]) assert.equal((await f.ui('open', { sessionId, candidateId })).ok, false)
  assert.equal((await f.ui('generate', { sessionId, candidateId: upgrade.id })).ok, false)
  assert.equal(f.sent.length, 1)
})

test('新轮成功但输出仍是空壳，进度为 failed，不签发可打开的候选或自动重发', async t => {
  const f = fixture(t)
  const { missing } = await f.discover()
  progress(await f.ui('generate', { sessionId, candidateId: missing.id }), 'queued')
  f.files.set(absolute(missing.output), shell)
  f.run = { running: false, status: 'success', startedAt: now, finishedAt: now }
  progress(await f.ui('progress', { sessionId }), 'failed')
  assert.equal(f.previews.at(-1), absolute(missing.output))
  assert.equal(f.sent.length, 1)
})

test('项目 open 和 generate 须同时指定所选会话和有效候选，不能跨会话、伪造标识或混用候选类型', async t => {
  const f = fixture(t)
  const { ready, blocked, upgrade, missing } = await f.discover()
  for (const [action, valid, invalid] of [['open', ready, [blocked, missing, upgrade]], ['generate', missing, [blocked, ready]]]) {
    for (const fields of [
      { sessionId }, { candidateId: valid.id }, { sessionId: context.sessionId, candidateId: valid.id },
      { sessionId, candidateId: 'unknown-candidate' }, ...invalid.map(item => ({ sessionId, candidateId: item.id })),
    ]) assert.equal((await f.ui(action, fields)).ok, false, `${action}: ${JSON.stringify(fields)}`)
  }
  assert.deepEqual(f.sent, [])
  assert.equal((await f.ui('status')).running, false)
})

test('停止后旧候选不可复用，生成进度与其他主会话隔离，清除跟踪不停止原聊天轮次', async t => {
  const f = fixture(t)
  const { ready, missing } = await f.discover()
  const generation = { sessionId, candidateId: missing.id }
  progress(await f.ui('generate', generation), 'queued')
  progress(await f.ui('progress', { sessionId: context.sessionId }), 'idle')
  progress(await f.ui('progress', { sessionId }), 'queued')
  const stopped = await f.ui('stop')
  assert.ok(stopped.ok && !stopped.running)
  assert.equal((await f.ui('sessions')).ok, true)
  progress(await f.ui('progress', { sessionId }), 'idle')
  assert.equal((await f.ui('open', { sessionId, candidateId: ready.id })).ok, false)
  assert.equal((await f.ui('generate', generation)).ok, false)
  assert.equal(f.sent.length, 1)
})
