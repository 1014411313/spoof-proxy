import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { json, text } from 'node:stream/consumers'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { startHttp } from '../src/browser/http.mjs'

const files = {
  'pages/studio.html': '<!doctype html><link rel="stylesheet" href="/ui/studio.css"><script src="/__aicode/aicode.js"></script>',
  'ui/browser-bridge.js': 'window.aicode = {}',
  'ui/studio.css': 'body { margin: 0; }',
}

async function fixture(t, onCall) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-http-'))
  const root = pathToFileURL(join(dir, 'dist') + '/')
  let service
  t.after(async () => {
    service?.close()
    await rm(dir, { recursive: true, force: true })
  })
  for (const [name, content] of Object.entries({ ...files, 'browser/public.json': JSON.stringify(Object.keys(files)) })) {
    const file = new URL(name, root)
    await mkdir(new URL('.', file), { recursive: true })
    await writeFile(file, content)
  }

  const pairs = [], calls = []
  service = await startHttp({
    root,
    pair(revision) {
      pairs.push(revision)
      return { workspaceName: '临时项目' }
    },
    call(method, args, revision) {
      calls.push({ method, args, revision })
      if (onCall) return onCall(method, args, revision)
      return { exists: true }
    },
  })
  assert.match(service.origin, /^http:\/\/127\.0\.0\.1:\d+$/)

  function issue() {
    const link = new URL(service.issueLink())
    assert.ok(link.origin === service.origin && link.pathname === '/pages/studio.html' && !link.search)
    const ticket = new URLSearchParams(link.hash.slice(1)).get('pair')
    assert.ok(ticket)
    return { path: link.pathname, ticket }
  }

  function send(path, body, origin = service.origin, token) {
    const headers = body ? { Origin: origin, 'Content-Type': 'application/json' } : {}
    if (token) headers['X-Studio-Session'] = token
    return new Promise((resolve, reject) => {
      const req = request(service.origin + path, { agent: false, method: body ? 'POST' : 'GET', headers }, resolve)
      req.on('error', reject)
      req.end(body && JSON.stringify(body))
    })
  }
  const pair = (ticket, origin) => send('/api/pair', { pair: ticket }, origin)
  const call = (token, origin) => send('/api/call', { method: 'fs.stat', args: { path: 'index.html' } }, origin, token)
  async function connect(ticket = issue().ticket) {
    const result = await response(pair(ticket))
    assert.equal(result.workspaceName, '临时项目')
    assert.ok(typeof result.token === 'string' && result.token.length > 0)
    return result.token
  }
  return { service, issue, get: send, pair, call, connect, pairs, calls }
}

async function response(pending, status = 200) {
  const res = await pending
  assert.equal(res.statusCode, status)
  const data = await json(res)
  assert.equal(data.ok, status === 200)
  return data.result
}

async function resource(pending, type, content) {
  const res = await pending
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'].split(';')[0], type)
  assert.equal(await text(res), content)
}

test('本机链接打开工作台，片段配对后正常转发方法、参数与连接代次', async t => {
  const { issue, get, connect, call, calls } = await fixture(t)
  const { path, ticket } = issue()
  await resource(get(path), 'text/html', files['pages/studio.html'])
  const token = await connect(ticket)
  assert.deepEqual(await response(call(token)), { exists: true })
  assert.deepEqual(calls, [{ method: 'fs.stat', args: { path: 'index.html' }, revision: 1 }])
})

test('只有文件树请求返回白名单诊断，不暴露错误、路径、未识别码或内部字段', async t => {
  let code
  const { get, connect } = await fixture(t, () => {
    throw Object.assign(new Error('宿主 command /private/path stdout'), { code, stack: 'private stack', output: 'stdout' })
  })
  const token = await connect()
  for (const [method, raw, safe, hint] of [
    ['fs.stat', 'FS_PATH_UNVERIFIED', 'FS_PATH_UNVERIFIED', /路径安全/],
    ['fs.list', 'FS_LIST_TOO_LARGE', 'FS_LIST_TOO_LARGE', /500/],
    ['fs.list', 'FS_CONTEXT_CHANGED', 'FS_CONTEXT_CHANGED', /上下文已变化/],
    ['fs.stat', 'constructor', 'FS_STAT_FAILED', /文件状态/],
    ['fs.list', '__proto__', 'FS_LIST_FAILED', /目录列表/],
    ['fs.list', { code: 'FS_LIST_INVALID' }, 'FS_LIST_FAILED', /目录列表/],
    ['fs.read', 'FS_STAT_INVALID', undefined, /本机工作台无法完成请求/],
  ]) {
    code = raw
    const res = await get('/api/call', { method, args: { path: '/private/path' } }, undefined, token)
    assert.equal(res.statusCode, 400)
    const data = await json(res)
    assert.equal(data.ok, false)
    assert.equal(data.code, safe)
    assert.match(data.message, hint)
    assert.doesNotMatch(JSON.stringify(data), /private|command|stdout|stack|constructor|__proto__/)
  }
})

test('过期连接不返回在途文件树诊断', async t => {
  let signal, release
  const started = new Promise(resolve => { signal = resolve })
  const paused = new Promise(resolve => { release = resolve })
  const { call, connect } = await fixture(t, async () => {
    signal()
    await paused
    throw Object.assign(new Error('internal'), { code: 'FS_PATH_UNVERIFIED' })
  })
  const pending = call(await connect())
  await started
  await connect()
  release()
  const res = await pending
  assert.equal(res.statusCode, 403)
  const data = await json(res)
  assert.equal(data.code, 'CONNECTION_EXPIRED')
  assert.doesNotMatch(JSON.stringify(data), /internal|FS_PATH_UNVERIFIED/)
})

test('同一配对码只能使用一次，重复配对不影响已建立的连接', async t => {
  const { issue, connect, pair, pairs, call } = await fixture(t)
  const { ticket } = issue()
  const token = await connect(ticket)
  await response(pair(ticket), 403)
  assert.deepEqual(pairs, [1])
  await response(call(token))
})

test('重新配对换发凭据，旧凭据失效且不会触发新一代调用', async t => {
  const { connect, call, pairs, calls } = await fixture(t)
  const first = await connect()
  await response(call(first))
  const second = await connect()
  assert.ok(first !== second)
  await response(call(first), 403)
  await response(call(second))
  assert.deepEqual(pairs, [1, 2])
  assert.deepEqual(calls.map(item => item.revision), [1, 2])
})

test('不同来源的配对与调用均被拒绝，不消耗同源配对码或触发回调', async t => {
  const { service, issue, connect, pair, pairs, call, calls } = await fixture(t)
  const other = service.origin.replace('http:', 'https:')
  const { ticket } = issue()
  await response(pair(ticket, other), 403)
  assert.deepEqual(pairs, [])
  const token = await connect(ticket)
  await response(call(token, other), 403)
  assert.deepEqual(calls, [])
  await response(call(token))
})

test('白名单样式、桥接脚本及内置主题路径返回对应内容与类型', async t => {
  const { get } = await fixture(t)
  await resource(get('/ui/studio.css'), 'text/css', files['ui/studio.css'])
  await resource(get('/__aicode/aicode.js'), 'text/javascript', files['ui/browser-bridge.js'])
  await resource(get('/__aicode/theme.css'), 'text/css', '')
})

test('停止后不再发放链接，原地址拒绝新连接', async t => {
  const { service, issue, get, connect } = await fixture(t)
  const { path, ticket } = issue()
  await resource(get(path), 'text/html', files['pages/studio.html'])
  await connect(ticket)
  service.close()
  assert.throws(() => service.issueLink(), /已关闭/)
  await assert.rejects(get(path), { code: 'ECONNREFUSED' })
})
