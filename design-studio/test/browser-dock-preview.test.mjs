import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { createService } from '../dist/browser/service.mjs'
import { packageWorkspacePreview } from '../dist/preview-runtime/index.mjs'

const context = { workspace: '/demo', contextKey: 'preview', sessionId: 'chosen' }
const page = { path: '/demo/index.html', paths: ['/demo/index.html', '/demo/about.html'], title: '首页', width: 360, height: 800 }
const rect = { x: 8, y: 12, width: 112, height: 48 }
const element = { kind: 'element', name: '订单', locator: 'body > h1:nth-of-type(1)', rect, styles: { fontSize: '16px' } }
const region = { kind: 'region', rect }
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

async function connect(t, sessionId = context.sessionId) {
  const files = new Map([[page.path, '<h1 onclick="alert(1)">订单</h1><script>ignored()</script>'], [page.paths[1], '<p>关于</p>']])
  const drafts = [], calls = [], unexpected = [], replies = new Map()
  let next = 0
  const host = { draft: ({ sessionId }) => ({ sessionId, accepted: true }), read: path => files.get(path) }
  const service = createService({
    bind(scope) {
      return {
        context: { ...scope }, resolvePath: path => resolve(scope.workspace, path),
        async invoke(handler, { path, verifyPath }) {
          calls.push({ handler, path, verifyPath })
          const html = await host.read(path)
          if (!html) throw new Error('页面暂不可用')
          const data = await packageWorkspacePreview({ root: scope.workspace, entry: path, html, scriptPolicy: 'strip' })
          return { ...data, ok: true, status: 'ready', source: { kind: 'file', url: path } }
        },
      }
    },
    async hostCall(method, args) {
      if (method === 'host.overlay.create') return { overlayId: 'dock1' }
      if (method === 'host.overlay.close') return { closed: true }
      if (method === 'host.overlay.postMessage') {
        replies.set(args.payload.requestId, args.payload.result)
        return { ok: true }
      }
      if (method === 'host.chat.createSession') return { session: { id: 'new-session' } }
      if (method === 'host.chat.setDraft') {
        drafts.push(args)
        return host.draft(args)
      }
      unexpected.push(method)
      throw new Error('非预期宿主操作')
    },
  })
  t.after(async () => {
    await service.close()
    assert.deepEqual(unexpected, [])
    for (const { handler, path, verifyPath } of calls) {
      assert.equal(handler, 'ui.studio.preview')
      assert.equal(verifyPath, true)
      assert.ok(page.paths.includes(path))
    }
  })
  async function pair() {
    const link = await service.ui({ action: 'link', context: { ...context, sessionId } })
    const { origin, hash } = new URL(link.url)
    const headers = { Origin: origin, 'Content-Type': 'application/json' }
    async function post(action, body, status = 200) {
      const response = await fetch(`${origin}/api/${action}`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) })
      const { ok, result, message } = await response.json()
      assert.equal(response.status, status, body.method)
      assert.equal(ok, status === 200)
      if (status === 400) assert.match(message, /本机工作台无法完成请求/u)
      return result
    }
    const paired = await post('pair', { pair: hash.slice(6) })
    assert.equal(paired.binding, 0)
    headers['X-Studio-Session'] = paired.token
    return (method, args = {}, status) => post('call', { method, args }, status)
  }
  const call = await pair()
  assert.equal((await call('current', { current: page, seq: 1, binding: 0 })).ok, true)
  assert.equal((await call('dock')).dock, true)
  async function overlay(action, options, overlayId = 'dock1') {
    const requestId = `check-${++next}`
    const args = { action, ...options }
    const payload = { type: 'studio.browser', requestId, args }
    await service.overlay({ overlayId, payload })
    return replies.get(requestId)
  }
  const snapshot = options => overlay('snapshot', { interactive: true, ...options })
  return { files, host, drafts, calls, call, overlay, snapshot, pair, service }
}

test('运行日志只读当前绑定；无路径、正文、会话标识，拒绝自由文本及旧绑定清空', async t => {
  const { call, snapshot, overlay } = await connect(t)
  const { preview } = await snapshot()
  await overlay('selection', { token: preview.token, selection: element })
  await call('diagnostics.event', { binding: 0, event: 'snapshot.busy' })
  await call('diagnostics.event', { binding: 0, event: '外部文本' }, 400)
  const log = await call('diagnostics.list', { binding: 0 })
  assert.ok(log.entries.some(row => row.event === 'dock.selection'))
  assert.ok(log.entries.some(row => row.event === 'snapshot.busy'))
  for (const privateValue of [context.sessionId, page.path, element.name, element.locator, preview.token, preview.fingerprint, '外部文本']) {
    assert.ok(!JSON.stringify(log).includes(privateValue))
  }
  const { session } = await call('chat.createSession', { title: '新的设计' })
  const current = { ...page, path: page.paths[1], screenId: 'screen-about' }
  const { binding } = await call('design.bind', { sessionId: session.id, path: current.path, current, seq: 2 })
  await call('diagnostics.list', { binding: 0 }, 400)
  await call('diagnostics.clear', { binding: 0 }, 400)
  assert.deepEqual((await call('diagnostics.list', { binding })).entries.map(r => r.event), ['session.bound'])
  assert.equal((await call('diagnostics.clear', { binding })).ok, true)
  assert.deepEqual((await call('diagnostics.list', { binding })).entries, [])
})

test('悬浮窗独立读取清洗后的预览，无改动不下发正文，内容变动刷新版本并使旧选区失效', async t => {
  const { snapshot, files, overlay, drafts } = await connect(t)
  const { preview } = await snapshot()
  assert.match(preview.html, /订单/)
  assert.doesNotMatch(preview.html, /script|onclick|http-equiv|__AICODE_/i)
  assert.equal(preview.width, 360)
  assert.equal(preview.height, 800)
  assert.equal(preview.bound, true)
  const { token } = preview
  assert.equal((await snapshot({ token })).preview.html, undefined)
  files.set(page.path, '<p>已更新</p>')
  const draft = await overlay('draft', { token, selection: region })
  assert.equal(draft.ok, false)
  assert.match(draft.message, /重新选择/)
  const { preview: newer } = await snapshot({ token })
  assert.notEqual(newer.token, token)
  assert.notEqual(newer.fingerprint, preview.fingerprint)
  assert.match(newer.html, /已更新/)
  assert.deepEqual(drafts, [])
})

test('只向已绑定会话追加选区和同版本参考，不跟随同工作区当前聊天变化，不自动发送', async t => {
  const { call, service, snapshot, overlay, drafts } = await connect(t)
  const { token, fingerprint } = (await snapshot()).preview
  await service.ui({ action: 'status', context: { ...context, sessionId: 'another' } })
  const sync = { path: page.path, fingerprint, rect, ai: '准备中', reference: '参考卡片圆角' }
  await call('design.selection', sync, 400)
  assert.equal((await call('design.selection', { ...sync, binding: 0 })).ok, true)
  const { shared } = (await snapshot({ token })).preview
  assert.equal(shared.ai, '准备中')
  assert.deepEqual(shared.rect, rect)
  for (const selection of [element, region]) {
    const ack = await overlay('draft', { token, selection })
    assert.equal(ack.ok, true)
    assert.equal(ack.accepted, true)
  }
  assert.equal(drafts.length, 2)
  for (const item of drafts) {
    assert.equal(item.sessionId, context.sessionId)
    assert.equal(item.append, true)
    assert.ok(item.text.includes(fingerprint))
    assert.ok(item.text.includes(page.path))
    assert.match(item.text, /参考卡片圆角/)
  }
  assert.match(drafts[0].text, /仅所选元素.*订单.*body > h1.*16px/)
  assert.match(drafts[1].text, /仅所选区域/)
})

test('拒绝错误悬浮实例、会话替换、越界及失效请求；宿主未确认不宣称已写入', async t => {
  const { host, snapshot, overlay, drafts } = await connect(t)
  const { token } = (await snapshot()).preview
  const args = { token, selection: region }
  await assert.rejects(overlay('draft', args, 'stale-dock'))
  for (const bad of [{ sessionId: 'wrong' }, { append: false }, { token: 'expired' }, { selection: { ...region, rect: { ...rect, width: -1 } } },
    { selection: { ...region, rect: { ...rect, x: page.width - 1 } } },
    { selection: { ...element, name: '不应\n写入' } }, { selection: { ...element, styles: { src: 'no' } } }]) {
    assert.equal((await overlay('draft', { ...args, ...bad })).ok, false)
  }
  assert.deepEqual(drafts, [])
  for (const response of [{}, { accepted: false }, { sessionId: 'other', accepted: true }]) {
    host.draft = () => response
    const result = await overlay('draft', args)
    assert.equal(result.ok, false)
    assert.match(result.message, /未确认/)
  }
})

test('没有指定会话时草稿不可写，换票后不接受旧版本', async t => {
  const { snapshot, overlay, drafts, pair } = await connect(t, '')
  const { bound, token } = (await snapshot()).preview
  assert.equal(bound, false)
  assert.match((await overlay('draft', { token, selection: element })).message, /绑定/)
  const call = await pair()
  assert.equal((await call('current', { current: page, seq: 1, binding: 0 })).ok, true)
  assert.notEqual((await snapshot()).preview.token, token)
  assert.equal((await overlay('draft', { token, selection: region })).ok, false)
  assert.deepEqual(drafts, [])
})

test('浮窗切页和选区仅在工作台可见时投递，失效选区不能跨页复用', async t => {
  const { snapshot, call, overlay } = await connect(t)
  const { token } = (await snapshot()).preview
  const { preview } = await overlay('select', { token, index: 1 })
  assert.match(preview.html, /关于/)
  await assert.rejects(overlay('selection', { token, selection: region }))
  await overlay('selection', { token: preview.token, selection: element })
  assert.equal((await call('poll', { visible: false })).commands, undefined)
  const visible = () => call('poll', { visible: true })
  assert.deepEqual((await visible()).commands, [{ command: 'dock-select', previousPath: page.path, path: page.paths[1] }])
  assert.equal((await call('current', { current: { ...page, path: page.paths[1] }, seq: 2, binding: 0 })).ok, true)
  assert.equal((await snapshot({ token: preview.token })).preview.token, preview.token)
  assert.deepEqual((await visible()).commands, [{ command: 'dock-selection', name: element.name, path: page.paths[1], rect, fingerprint: preview.fingerprint }])
  assert.equal((await overlay('select', { token: preview.token, index: 2 })).ok, false)
})

test('兼容预览只回传当前页面静态图，不回传失效或不兼容正文', async t => {
  const { snapshot, call, files, overlay } = await connect(t)
  const { token } = (await snapshot()).preview
  assert.equal((await call('snapshot', { path: page.path, image: png, binding: 0 })).ok, true)
  const fallback = await snapshot({ incompatible: token })
  assert.equal(fallback.preview.fallback, true)
  assert.equal(fallback.preview.html, undefined)
  assert.equal(fallback.image, png)
  files.set(page.paths[1], '')
  const other = await overlay('select', { token, index: 1 })
  assert.equal(other.preview.fallback, true)
  assert.equal(other.image, undefined)
})

test('超出浮窗正文上限仍可核验版本，兼容图仅附同版位置并能追加元素草稿', async t => {
  const { snapshot, call, files, overlay, drafts } = await connect(t)
  files.set(page.path, '<h1>订单</h1><p>' + '界'.repeat(132000) + '</p>')
  const { preview } = await snapshot()
  assert.ok(preview.token && preview.fallback && !preview.html)
  const { width, height, fingerprint, token } = preview
  const map = { width, height, fingerprint, targets: [{ rect, name: element.name, locator: element.locator }] }
  await call('snapshot', { path: page.path, image: png, binding: 0, map })
  const shown = await snapshot()
  assert.equal(shown.image, png)
  assert.deepEqual(shown.preview.targets, [{ ...element, styles: {} }])
  const selection = shown.preview.targets[0]
  await overlay('selection', { token, selection })
  assert.deepEqual((await call('poll', { visible: true })).commands[0].rect, rect)
  assert.equal((await overlay('draft', { token, selection })).accepted, true)
  files.set(page.path, files.get(page.path).replace('订单', '首页'))
  assert.equal((await snapshot()).image, undefined)
  assert.equal((await overlay('draft', { token, selection })).ok, false)
  assert.equal(drafts.length, 1)
})

test('带旧图片编号连续改两次：后台保留请求，前台按新版取图，迟到旧图不取消同步', async t => {
  const { snapshot, call, files } = await connect(t)
  const save = fingerprint => call('snapshot', { binding: 0, path: page.path, image: png,
    map: { width: page.width, height: page.height, fingerprint, targets: [] } })
  const title = text => files.set(page.path, `<h1>${text}</h1><p>${'界'.repeat(132000)}</p>`)
  title('首页')
  let { preview } = await snapshot()
  let { revision } = await save(preview.fingerprint)
  for (const name of ['结算', '完成']) {
    title(name)
    const poll = { revision, token: preview.token, incompatible: preview.token }
    const waiting = await snapshot(poll)
    const { fingerprint } = waiting.preview
    assert.notEqual(fingerprint, preview.fingerprint)
    assert.equal(waiting.preview.syncing, true)
    assert.equal(waiting.image, undefined)
    assert.equal((await save(preview.fingerprint)).ok, false)
    for (let i = 0; i < 4; i++) assert.equal((await call('poll', { visible: false })).commands, undefined)
    const command = [{ command: 'snapshot', path: page.path, fingerprint }]
    for (let i = 0; i < 3; i++) assert.deepEqual((await call('poll', { visible: true })).commands, command)
    assert.equal((await call('poll', { visible: true })).commands, undefined)
    await snapshot({ ...poll, retry: true })
    assert.deepEqual((await call('poll', { visible: true })).commands, command)
    assert.equal((await save(fingerprint)).ok, true)
    const next = await snapshot(poll)
    assert.equal(next.image, png)
    assert.equal(next.revision, revision + 1)
    assert.equal(next.preview.fingerprint, fingerprint)
    assert.equal((await call('poll', { visible: true })).commands, undefined)
    preview = next.preview
    revision = next.revision
    assert.equal((await snapshot({ token: preview.token, revision })).unchanged, true)
  }
})

test('新会话与页面联合提交后立即切换浮窗，拒绝旧绑定消息和令牌，不跨项目写入选区', async t => {
  const { call, snapshot, overlay, drafts } = await connect(t)
  const { token, fingerprint } = (await snapshot()).preview
  const previous = { path: page.path, fingerprint, rect, reference: '旧项目参考', binding: 0 }
  assert.equal((await call('design.selection', previous)).ok, true)
  assert.equal((await call('snapshot', { path: page.path, image: png, binding: 0 })).ok, true)
  const { session } = await call('chat.createSession', { title: '新的设计' })
  const path = page.paths[1]
  const current = { ...page, path, title: '关于', screenId: 'screen-about' }
  await call('design.bind', { sessionId: session.id, path }, 400)
  await call('design.bind', { sessionId: 'unknown', path, current, seq: 2 }, 400)
  assert.equal((await call('context')).sessionId, context.sessionId)
  const kept = (await snapshot({ token })).preview
  assert.equal(kept.token, token)
  assert.equal(kept.shared.reference, previous.reference)

  const committed = await call('design.bind', { sessionId: session.id, path, current, seq: 3 })
  assert.deepEqual(committed, { ok: true, binding: 3 })
  const { binding } = committed
  assert.equal((await call('context')).sessionId, session.id)
  const { preview } = await snapshot()
  assert.match(preview.html, /关于/)
  assert.notEqual(preview.token, token)
  assert.equal(preview.count, 1)
  assert.equal(preview.shared, undefined)
  assert.equal((await overlay('draft', { token, selection: region })).ok, false)
  await call('current', { current: page, seq: 4, binding: 0 }, 400)
  await call('design.selection', { ...previous, path, fingerprint: preview.fingerprint }, 400)
  await call('snapshot', { path, image: png, binding: 0 }, 400)
  const state = await call('poll', { visible: false })
  assert.equal(state.binding, binding)
  assert.deepEqual(state.current, current)
  const unchanged = await snapshot({ incompatible: preview.token })
  assert.equal(unchanged.preview.token, preview.token)
  assert.equal(unchanged.preview.shared, undefined)
  assert.equal(unchanged.image, undefined)
  const selection = { path, fingerprint: preview.fingerprint, rect, reference: '新项目参考', binding }
  assert.equal((await call('design.selection', selection)).ok, true)
  assert.equal((await call('snapshot', { path, image: png, binding })).ok, true)
  const updated = await snapshot({ incompatible: preview.token })
  assert.equal(updated.preview.shared.reference, selection.reference)
  assert.equal(updated.image, png)
  assert.equal((await overlay('draft', { token: preview.token, selection: region })).ok, true)
  assert.equal(drafts.length, 1)
  assert.equal(drafts[0].sessionId, session.id)
  assert.equal(drafts[0].append, true)
  assert.ok(drafts[0].text.includes(path))
  assert.ok(!drafts[0].text.includes(page.path))
  assert.ok(!drafts[0].text.includes(previous.reference))
  assert.ok(drafts[0].text.includes(selection.reference))

  assert.equal((await call('current', { current: page, seq: 5, binding })).ok, true)
  assert.equal((await snapshot()).preview.waiting, true)
  assert.equal((await overlay('draft', { token: preview.token, selection: region })).ok, false)
  assert.equal(drafts.length, 1)
  assert.equal((await call('current', { current, seq: 6, binding })).ok, true)
  assert.match((await snapshot()).preview.html, /关于/)
})

test('手动关闭后不会被工作台重新自动拉起；显式开启后恢复实时预览', async t => {
  const { call, service, snapshot, overlay } = await connect(t)
  for (const close of [() => call('undock'), () => overlay('close')]) {
    const { token } = (await snapshot()).preview
    await close()
    assert.equal((await service.ui({ action: 'open', context })).dock, false)
    assert.equal((await service.ui({ action: 'status', context })).dock, false)
    assert.equal((await call('dock')).dock, true)
    assert.notEqual((await snapshot()).preview.token, token)
  }
})

test('相同草稿在途时不重复追加，核验期间切屏使旧草稿作废', async t => {
  const { call, host, overlay, snapshot, drafts } = await connect(t)
  const { token } = (await snapshot()).preview
  let finish
  host.read = () => new Promise(resolve => { finish = resolve })
  const append = () => overlay('draft', { token, selection: region })
  const checking = append()
  assert.equal((await append()).ok, false)
  assert.equal((await call('current', { current: { ...page, path: page.paths[1] }, seq: 2, binding: 0 })).ok, true)
  finish('<h1>订单</h1>')
  assert.equal((await checking).ok, false)
  assert.deepEqual(drafts, [])
})
