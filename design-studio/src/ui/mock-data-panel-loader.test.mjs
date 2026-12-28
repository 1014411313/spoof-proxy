import test from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { createMockDataPanelLoader } from './mock-data-panel-loader.mjs'
import { packageWorkspacePreview } from '../preview-runtime/index.mjs'
import { applyMockPreview, previewOptions, previewRootState, withPreviewState } from './mock-preview.mjs'

const htmlPath = '/work/project/screens/首页.html'
const mockPath = '/work/project/screens/mock.json'
const directory = 'data://design-studio/mock-data'
const bytes = (text) => new TextEncoder().encode(text).length

function host() {
  const scope = { workspace: '/work/project', contextKey: 'local-page', sessionId: 'session-a' }
  const current = { ...scope, visible: true }
  const source = { url: htmlPath, label: 'ignored' }
  const files = new Map([[htmlPath, '<p>test</p>'], [mockPath, '{"title":"首页"}']])
  const calls = []
  const fs = {
    async stat(path, options) {
      calls.push(['stat', path, options])
      if (path.startsWith('data://') && !files.has(path)) return { exists: false }
      return { exists: true, isDir: !files.has(path), isSymlink: false, size: bytes(files.get(path) || '') }
    },
    async read(path, options) {
      calls.push(['read', path, options])
      return { content: files.get(path), size: bytes(files.get(path)) }
    },
    async mkdir(path, options) { calls.push(['mkdir', path, options]) },
    async write(path, content, options) {
      calls.push(['write', path, options])
      files.set(path, content)
    },
  }
  const aicode = {
    fs,
    async context() { calls.push(['context']); return current },
    async invoke(name, args) {
      calls.push(['invoke', name, args])
      return { ok: true, content: files.get(mockPath) }
    },
  }
  const context = {
    ...scope, aicode, previewRequestId: 'req-1',
    getCurrentPreviewSource: () => source,
    getCurrentPreviewHtml: () => files.get(htmlPath),
  }
  return { current, context, calls, fs, source, files, aicode }
}

async function panel({ context }, cryptoImpl = webcrypto) {
  let editor
  const loadModule = () => ({ mount(root, options) { editor = options } })
  const module = await createMockDataPanelLoader({ loadModule, cryptoImpl })()
  const dispose = module.mount({}, context)
  return { ...editor.callbacks, editor, dispose }
}

const save = (editor, data) => editor.onSaveDraft(data, { confirmed: true })

test('mount is inert; the only invocation uses the current trusted HTML path, never a caller-provided path', async () => {
  const fixture = host()
  const editor = await panel(fixture)
  assert.deepEqual(fixture.calls, [])
  assert.equal(editor.editor.mockPanel.source, 'screens/mock.json')
  assert.equal(editor.editor.aicode, undefined)
  assert.equal(editor.editor.state.status, 'empty')
  assert.deepEqual(await editor.onLoadSource('/any/file.json'), { title: '首页' })
  assert.deepEqual(fixture.calls, [['context'], ['invoke', 'ui.studio.readMock', { path: htmlPath }], ['context']])
  editor.dispose()
  await assert.rejects(() => editor.onLoadSource(), /关闭/u)
})

test('rejects non-file, unsanitized, hidden, cross-workspace, ambiguous or missing sources; paste stays local', async () => {
  for (const url of ['', 'screens/index.html', 'https://example.com/a.html', '/work/project2/a.html',
    '/work/project/../a.html', '/work/project/.git/a.html', '/work/project/a.html#hash', '/work/project//a.html',
    '/work/project/a\\b.html', '/work/project/%2e/a.html', '/work/project/test.json', '/work/project/x\u0000.html']) {
    const fixture = host()
    fixture.source.url = url
    const editor = await panel(fixture)
    assert.equal(editor.onLoadSource, undefined, url)
    assert.equal(editor.onSaveDraft, undefined, url)
    assert.deepEqual(editor.onPaste('{"count":1}'), { count: 1 })
    assert.deepEqual(fixture.calls, [])
  }
  for (const change of [
    ({ source }) => { source.kind = 'server' },
    ({ source }) => { source.sanitized = false },
    ({ context }) => { context.getCurrentPreviewHtml = () => '' },
    ({ context }) => { context.workspace = '/' },
    ({ context }) => { context.contextKey = '' },
    ({ context }) => { context.visible = false },
    ({ aicode }) => { delete aicode.context },
  ]) {
    const fixture = host()
    change(fixture)
    const editor = await panel(fixture)
    assert.equal(editor.onLoadSource, undefined)
    assert.equal(editor.onLoadDraft, undefined)
    assert.equal(editor.onSaveDraft, undefined)
  }
})

test('invoke errors, missing files, denial and truncation never fall through to workspace fs or expose host details', async () => {
  for (const [result, match] of [
    [{ ok: false, error: { code: 'mock-not-found', message: 'PRIVATE' } }, /没有 mock.json/u],
    [{ ok: false, error: { code: 'mock-unavailable', message: 'PRIVATE' } }, /未能安全读取/u],
    [{ ok: true, denied: true, content: '{}' }, /未能安全读取/u],
    [{ ok: true, truncated: true, content: '{}' }, /未能安全读取/u],
    [{ ok: true, content: '{}', size: 1 }, /不完整/u],
    [null, /未能安全读取/u],
  ]) {
    const fixture = host()
    fixture.aicode.invoke = async () => { if (!result) throw new Error('PRIVATE'); return result }
    const editor = await panel(fixture)
    await assert.rejects(() => editor.onLoadSource(), (error) => match.test(error.message) && !error.message.includes('PRIVATE'))
    assert.ok(fixture.calls.every(([op]) => op === 'context'))
  }
})

test('JSON validation is shared by source, paste, edits and draft writes; no prototype or getter execution', async () => {
  const fixture = host()
  const editor = await panel(fixture)
  for (const text of ['[]', 'null', '123', 'bad', '{"a":1e999}', '{"nested":[{"__proto__":{"x":1}}]}',
    '{"constructor":0}', '{"prototype":1}', `{"k":"${'x'.repeat(2001)}"}`,
    `{"k":"${'中'.repeat(180000)}"}`, `{"k":${'['.repeat(9)}0${']'.repeat(9)}}`,
    JSON.stringify({ list: Array(101).fill(0) }), JSON.stringify({ list: Array(100).fill({ x: 1 }) })]) {
    fixture.files.set(mockPath, text)
    await assert.rejects(editor.onLoadSource)
    assert.throws(() => editor.onPaste(text))
  }
  const data = editor.onPaste('\uFEFF{"markup":"<svg onload=alert(1)>","active":true,"list":[0,null]}')
  assert.deepEqual(editor.onChange(data), { data })
  let called = false
  const unsafe = { get value() { called = true; return 1 } }
  assert.throws(() => editor.onChange(unsafe))
  await assert.rejects(() => save(editor, unsafe))
  assert.equal(called, false)
  assert.equal({}.x, undefined)
  assert.ok(!fixture.calls.some(([op]) => op === 'write'))
})

test('without invoke only a verified path and exact-length UTF-8 sibling file are read', async () => {
  const fixture = host()
  delete fixture.aicode.invoke
  const editor = await panel(fixture)
  assert.deepEqual(await editor.onLoadSource(), { title: '首页' })
  const fileOps = fixture.calls.filter(([op]) => op !== 'context')
  assert.deepEqual(fileOps.filter(([op]) => op === 'stat').map(([, path]) => path), [fixture.context.workspace, '/work/project/screens', htmlPath, mockPath])
  assert.deepEqual(fileOps.at(-1), ['read', mockPath, { contextKey: 'local-page', encoding: 'utf8', maxBytes: 524288 }])
  assert.ok(fileOps.every(([, , options]) => options.contextKey === 'local-page'))
  fixture.fs.read = async () => ({ content: '{}' })
  await assert.rejects(editor.onLoadSource, /不完整/u)
})

test('fs-only path rejects unknown symlinks, known links, bad metadata, missing or oversized files before read', async () => {
  for (const [target, patch] of [['/work/project', { isSymlink: undefined }], ['/work/project/screens', { isSymlink: true }],
    [htmlPath, { isDir: true }], [mockPath, { isSymlink: undefined }], [mockPath, { isSymlink: true }],
    [mockPath, { isFile: false }], [mockPath, { exists: false }], [mockPath, { size: 524289 }], [mockPath, { size: -1 }]]) {
    const fixture = host()
    delete fixture.aicode.invoke
    const stat = fixture.fs.stat
    fixture.fs.stat = async (path, options) => ({ ...await stat(path, options), ...(path === target ? patch : {}) })
    const editor = await panel(fixture)
    await assert.rejects(editor.onLoadSource)
    assert.ok(!fixture.calls.some(([op]) => op === 'read'))
  }
})

test('rechecks workspace, context key, session, preview and active mount before and after every asynchronous operation', async () => {
  for (const change of [
    ({ current }) => { current.workspace = '/work/other' },
    ({ current }) => { current.contextKey = 'other' },
    ({ current }) => { current.sessionId = 'other' },
    ({ current }) => { current.visible = false },
    ({ source }) => { source.url = '/work/project/changed.html' },
    ({ files }) => { files.set(htmlPath, '<p>new</p>') },
    ({ context }) => { context.previewRequestId = 'req-2' },
    (_, editor) => editor.dispose(),
  ]) {
    const fixture = host()
    const editor = await panel(fixture)
    fixture.aicode.invoke = async () => { change(fixture, editor); return { ok: true, content: '{}' } }
    await assert.rejects(editor.onLoadSource, /变化|关闭/u)
    await assert.rejects(() => save(editor, {}), /变化|关闭/u)
    assert.ok(!fixture.calls.some(([op]) => op === 'write'))
  }
  const fixture = host()
  const editor = await panel(fixture)
  fixture.fs.mkdir = async () => editor.dispose()
  await assert.rejects(() => save(editor, {}), /关闭/u)
  assert.ok(!fixture.calls.some(([op]) => op === 'write'))
})

test('only confirmed writes, including readback, use a per-page private draft; original and other scopes remain untouched', async () => {
  const fixture = host()
  const editor = await panel(fixture)
  const data = { labels: ['甲', '乙'], enabled: true, title: '<p>text</p>' }
  await assert.rejects(() => editor.onSaveDraft(data), /确认/u)
  assert.deepEqual(fixture.calls, [])
  await assert.rejects(editor.onLoadDraft, /没有私有草稿/u)
  await save(editor, data)
  const writes = fixture.calls.filter(([op]) => op === 'write')
  assert.equal(writes.length, 1)
  const target = writes[0][1]
  assert.match(target, /^data:\/\/design-studio\/mock-data\/[a-f\d]{64}\.json$/u)
  assert.ok(fixture.calls.every(([op, path, options]) => op === 'context' || ((path === directory || path === target) && options.contextKey === 'local-page')))
  assert.deepEqual(await editor.onLoadDraft(), data)
  assert.deepEqual(await (await panel(fixture)).onLoadDraft(), data)
  assert.equal(fixture.files.get(mockPath), '{"title":"首页"}')
  assert.equal(fixture.files.get(htmlPath), '<p>test</p>')
  fixture.source.url = '/work/project/screens/other.html'
  await assert.rejects((await panel(fixture)).onLoadDraft, /没有私有草稿/u)
  fixture.source.url = htmlPath
  fixture.context.contextKey = fixture.current.contextKey = 'remote'
  await assert.rejects((await panel(fixture)).onLoadDraft, /没有私有草稿/u)
})

test('rejects corrupted, mismatched and concurrently modified drafts, and does not claim unverified writes', async () => {
  const fixture = host()
  const editor = await panel(fixture)
  await save(editor, { a: 1 })
  const target = fixture.calls.find(([op]) => op === 'write')[1]
  const stored = fixture.files.get(target)
  fixture.files.set(target, '{')
  await assert.rejects(editor.onLoadDraft, /损坏/u)
  await assert.rejects(() => save(editor, {}), /损坏/u)
  fixture.files.set(target, JSON.stringify({ ...JSON.parse(stored), path: '/work/project/other.html' }))
  await assert.rejects(editor.onLoadDraft, /不匹配/u)
  fixture.files.set(target, JSON.stringify({ ...JSON.parse(stored), data: { a: 2 } }))
  await assert.rejects(() => save(editor, {}), /已变化/u)
  fixture.files.set(target, stored)
  fixture.fs.write = async () => true
  await assert.rejects(() => save(editor, { a: 3 }), /未能核实/u)
  assert.equal(fixture.files.get(target), stored)
  assert.equal((await panel(fixture, null)).onSaveDraft, undefined)
})

async function packagedHtml(html, entry = '项目/主页.html') {
  return (await packageWorkspacePreview({ entry, html, requestId: '页;测试', scriptPolicy: 'strip' })).srcdoc
}

function packaged(body, entry) {
  return packagedHtml(`<!doctype html><html lang="zh"><head><title>演示</title></head><body>${body}</body></html>`, entry)
}

const stateMeta = '<meta name="dsh-states" content="draft:草稿,paid:已付" data-mock="order.stage">'

test('packaged state options prefer a declared root state and otherwise default to the first declaration', async () => {
  for (const [attribute, root, selected] of [
    ['', '', 'draft'], [' data-state=""', '', 'draft'], [' data-state="bad value"', '', 'draft'],
    [' data-state="unknown"', 'unknown', 'draft'], [' data-state="paid"', 'paid', 'paid'],
  ]) {
    const srcdoc = await packagedHtml(`<!doctype html><!-- <html data-state="paid"> --><html${attribute}><head>${stateMeta}</head><body data-state="paid">订单</body></html>`)
    assert.equal(previewRootState(srcdoc), root, attribute)
    assert.deepEqual(previewOptions(srcdoc), {
      states: [{ name: 'draft', label: '草稿' }, { name: 'paid', label: '已付' }], state: selected, links: [],
    }, attribute)
  }
})

test('state changes only rewrite the root, preserving text, styles, query links, CSP and the runtime bridge', async () => {
  const srcdoc = await packagedHtml(`<!doctype html><html lang="zh" data-state="paid"><head>${stateMeta}
    <style>html[data-state="paid"] main { color: green }</style></head><body>
    <main data-state="paid">data-state="paid"</main><a href="./详情.html?state=paid">已付</a>
    <a href="详情.html?state=draft">草稿</a><a href="详情.html?state=paid">重复</a></body></html>`)
  const links = ['详情.html?state=paid', '详情.html?state=draft']
  assert.deepEqual(previewOptions(srcdoc).links, links)
  assert.match(srcdoc, /<script data-aicode-preview-bridge>/u)
  const draft = withPreviewState(srcdoc, 'draft')
  assert.equal(draft, srcdoc.replace('<html lang="zh" data-state="paid">', '<html lang="zh" data-state="draft">'))
  assert.equal(previewRootState(draft), 'draft')
  assert.deepEqual(previewOptions(draft).links, links)
  assert.equal(withPreviewState(draft, 'paid'), srcdoc)
})

test('a packaged fragment gains a single root; only bounded state names can be assigned', async () => {
  const fragment = await packagedHtml('<main data-state="nested">订单</main>')
  const name = `A_0-${'x'.repeat(28)}`
  assert.equal(previewRootState(fragment), '')
  const wrapped = withPreviewState(fragment, name)
  assert.equal(wrapped, `<html data-state="${name}">${fragment}</html>`)
  assert.equal(previewRootState(wrapped), name)
  assert.equal(withPreviewState(wrapped, name), wrapped)
  for (const invalid of ['', `${name}x`, 'bad state', 'paid" hidden="', '已付', null, 1]) {
    assert.throws(() => withPreviewState(wrapped, invalid), /状态名称无效/u)
  }
})

test('comments and templates cannot declare states, offer links or drive mock state bindings', async () => {
  const srcdoc = await packaged(`<!-- ${stateMeta}<a data-aicode-page="comment.html">注释</a> -->
    <template>${stateMeta}<a href="template.html?state=paid">模板</a><p data-mock-text="title">模板内文</p></template>`)
  assert.match(srcdoc, /<!-- .*data-aicode-page="comment\.html".* -->/u)
  assert.match(srcdoc, /data-aicode-page="template\.html\?state=paid"/u)
  assert.deepEqual(previewOptions(srcdoc), { states: [], state: '', links: [] })
  assert.deepEqual(applyMockPreview(srcdoc, { order: { stage: 'paid' }, title: '新' }), { srcdoc, bindings: 0, warnings: [] })
})

test('a page with declared states but no data-mock does not automatically follow a matching value', async () => {
  const srcdoc = await packagedHtml('<html data-state="draft"><head><meta name="dsh-states" content="draft,paid"></head><body>订单</body></html>')
  assert.equal(previewOptions(srcdoc).state, 'draft')
  assert.deepEqual(applyMockPreview(srcdoc, { state: 'paid' }), { srcdoc, bindings: 0, warnings: [] })
})

test('data-mock follows only declared values at the requested path and keeps independent text updates on fallback', async () => {
  const srcdoc = await packagedHtml(`<html lang="zh"><head>${stateMeta}</head><body><p data-mock-text="title">原文</p></body></html>`)
  const paid = applyMockPreview(srcdoc, { order: { stage: 'paid' }, title: '新订单' })
  assert.deepEqual(paid, { srcdoc: srcdoc.replace('>原文</p>', '>新订单</p>'), state: 'paid', bindings: 2, warnings: [] })
  const current = withPreviewState(paid.srcdoc, paid.state)
  assert.equal(previewOptions(current).state, 'paid')
  for (const order of [{}, { stage: 'unknown' }, { stage: '已付' }, { stage: false }, { stage: null }]) {
    const result = applyMockPreview(current, { order, stage: 'draft', title: '已更新' })
    assert.equal(result.state, undefined)
    assert.equal(result.bindings, 1)
    assert.match(result.warnings.join(' '), /保留当前状态/u)
    assert.equal(result.srcdoc, current.replace('>新订单</p>', '>已更新</p>'))
    assert.equal(previewRootState(result.srcdoc), 'paid')
  }
})

test('a single editor snapshot updates two packaged pages, can be edited, reopened and reset without file access', async () => {
  const originals = [
    await packaged('<h1 data-mock-text="user.name">默认</h1><p data-mock-show="user.active && total > 0" style="display:flex">订单</p>'),
    await packaged(`<p data-mock-text="user.name + '：' + total">未登录</p><b class="card on" data-mock-class="on: user.active; empty: !total">标记</b>`, '项目/详情.html'),
  ]
  const fixture = host()
  let active = 0
  let pages = originals
  let applied = null
  fixture.context.getCurrentPreviewHtml = () => pages[active]
  fixture.context.getAppliedMockData = () => applied
  fixture.context.onApplyMockPreview = (data) => {
    const result = originals.map((srcdoc) => data === null ? { srcdoc, bindings: 0, warnings: [] } : applyMockPreview(srcdoc, data))
    pages = result.map((page) => page.srcdoc)
    applied = data
    return { bindings: result.reduce((sum, page) => sum + page.bindings, 0), warnings: result.flatMap((page) => page.warnings), screens: pages.length }
  }
  const editor = await panel(fixture)
  const value = editor.onPaste('{"user":{"name":"林","active":false},"total":0}')
  assert.deepEqual(editor.onApplyMockPreview(value), { bindings: 4, warnings: [], screens: 2 })
  assert.match(pages[0], />林<\/h1>/u)
  assert.match(pages[0], /display:flex;display:none!important/u)
  assert.match(pages[1], />林：0<\/p>/u)
  assert.match(pages[1], /class="card empty"/u)
  value.user.name = '周'
  assert.equal(applied.user.name, '林')
  editor.onApplyMockPreview(editor.onChange({ ...value, user: { ...value.user, active: true }, total: 12 }).data)
  assert.match(pages[0], />周<\/h1>/u)
  assert.doesNotMatch(pages[0], /display:none!important/u)
  assert.match(pages[1], />周：12<\/p>/u)
  assert.match(pages[1], /class="card on"/u)
  editor.dispose()
  active = 1
  fixture.source.url = '/work/project/screens/详情.html'
  const reopened = await panel(fixture)
  assert.deepEqual(reopened.editor.state.data, applied)
  reopened.editor.state.data.user.name = '独立副本'
  assert.equal(reopened.getAppliedMockData().user.name, '周')
  assert.deepEqual(reopened.onApplyMockPreview(null), { bindings: 0, warnings: [], screens: 2 })
  assert.deepEqual(pages, originals)
  assert.equal(reopened.getAppliedMockData(), null)
  assert.deepEqual(fixture.calls, [])
})

test('mock preview is unavailable without a current scope; stale, disposed, malformed and async callbacks are rejected', async () => {
  const noPage = host()
  noPage.context.onApplyMockPreview = () => assert.fail('no page')
  noPage.context.getCurrentPreviewHtml = () => ''
  assert.equal((await panel(noPage)).onApplyMockPreview, undefined)
  assert.equal((await panel(host())).onApplyMockPreview, undefined)
  const fixture = host()
  let calls = 0
  fixture.context.onApplyMockPreview = () => { calls++; return { screens: 1, bindings: 1, warnings: [] } }
  const editor = await panel(fixture)
  assert.throws(() => editor.onApplyMockPreview(JSON.parse('{"__proto__":1}')), /字段名/u)
  assert.throws(() => editor.onApplyMockPreview([]), /JSON/u)
  fixture.files.set(htmlPath, '新页面')
  assert.throws(() => editor.onApplyMockPreview({}), /变化/u)
  fixture.files.set(htmlPath, '<p>test</p>')
  fixture.context.previewRequestId = 'new'
  assert.throws(() => editor.onApplyMockPreview(null), /变化/u)
  editor.dispose()
  assert.throws(() => editor.onApplyMockPreview({}), /关闭/u)
  assert.equal(calls, 0)
  const valid = await panel(fixture)
  for (const summary of [undefined, { screens: 1, bindings: 0, warnings: [false] }, { screens: 0, bindings: 0, warnings: [] }, Promise.resolve({})]) {
    fixture.context.onApplyMockPreview = () => summary
    assert.throws(() => valid.onApplyMockPreview({}), /安全结果|同步/u)
  }
  fixture.context.onApplyMockPreview = () => {
    fixture.source.url = '/work/project/other.html'
    return { screens: 2, bindings: 1, warnings: [] }
  }
  assert.throws(() => valid.onApplyMockPreview({}), /变化/u)
})

test('static text remains inert; the original CSP, bridge, page links and unaffected content survive each update', async () => {
  const srcdoc = await packaged(`<a data-href="detail.html" data-mock-show="visible" data-mock-class="active: visible" data-mock-text="text" style="color:red;" class="row"><i data-mock-text="wrong">旧</i></a>`)
  const data = { text: '</a><img src=x onerror=bad()><script>bad()</script>&', visible: false }
  const first = applyMockPreview(srcdoc, data)
  assert.equal(first.bindings, 3)
  assert.deepEqual(first.warnings, [])
  assert.match(first.srcdoc, /&lt;\/a&gt;&lt;img src=x onerror=bad\(\)&gt;&lt;script&gt;bad\(\)&lt;\/script&gt;&amp;/u)
  assert.doesNotMatch(first.srcdoc, /<img|<script>bad|data-mock-text="wrong"/u)
  assert.equal(first.srcdoc.slice(first.srcdoc.indexOf('<script')), srcdoc.slice(srcdoc.indexOf('<script')))
  assert.equal(first.srcdoc.slice(0, first.srcdoc.indexOf('<body>')), srcdoc.slice(0, srcdoc.indexOf('<body>')))
  assert.equal(applyMockPreview(first.srcdoc, data).srcdoc, first.srcdoc)
  const second = applyMockPreview(first.srcdoc, { text: '首页', visible: true })
  assert.match(second.srcdoc, /style="color:red;" class="row active">首页<\/a>/u)
  assert.match(second.srcdoc, /detail\.html/u)
  assert.doesNotMatch(second.srcdoc, /data-aicode-mock-hidden|display:none!important/u)
})

test('missing, invalid and unsupported directives warn without executing scripts, changing attributes or expanding templates', async () => {
  const srcdoc = await packaged(`<p data-mock-text="missing">旧</p><p data-mock-text="user?.name">错误</p><i data-mock-class="oops(): true">类名</i><div data-mock-show="run()">仍显示</div><ul data-mock-each="x in items"><template><b data-mock-text="x.name">模板</b></template></ul><button data-mock-attr="title: name" data-mock-set="name = 'B'">按钮</button><input data-mock-model="name"><button data-mock-reset>重置</button>`)
  const result = applyMockPreview(srcdoc, { name: 'A', items: [{ name: '项' }] })
  assert.equal(result.bindings, 1)
  assert.equal(result.srcdoc, srcdoc.replace('>旧</p>', '></p>'))
  for (const text of ['缺少', '无法解析', 'class', '显示条件', 'data-mock-each', 'data-mock-attr', 'data-mock-set', 'data-mock-model', 'data-mock-reset']) {
    assert.ok(result.warnings.some((warning) => warning.includes(text)), text)
  }
  assert.equal(result.warnings.length, new Set(result.warnings).size)
  const unbound = await packaged('<p>静态</p>')
  assert.deepEqual(applyMockPreview(unbound, {}), { srcdoc: unbound, bindings: 0, warnings: [] })
})

test('untrusted source, modified CSP or bridge, unsafe data, excessive bindings and output growth are bounded', async () => {
  const srcdoc = await packaged('<p data-mock-text="title">标题</p>')
  for (const invalid of [null, '<p>未打包</p>', '中'.repeat(700000), srcdoc.replace('default-src', 'other-src'),
    srcdoc.replace('<p ', '<p onclick="alert()" '), srcdoc.replace('<p ', '<script>bad()</script><p '),
    srcdoc.replace('window.__AICODE_PREVIEW_CONFIG__=', 'window.__AICODE_PREVIEW_CONFIG__=null;'),
    srcdoc.replace('const onMove', 'let onMove')]) {
    assert.throws(() => applyMockPreview(invalid, {}), /安全|预览/u)
  }
  assert.throws(() => applyMockPreview(srcdoc, { get title() { assert.fail('getter must not run') } }), /属性/u)
  assert.throws(() => applyMockPreview(srcdoc, JSON.parse('{"constructor":{}}')), /字段名/u)
  assert.throws(() => applyMockPreview(srcdoc, { title: 'x'.repeat(2001) }), /2000/u)
  const many = await packaged('<i data-mock-text="x">旧</i>'.repeat(1001))
  const capped = applyMockPreview(many, { x: '新' })
  assert.equal(capped.bindings, 1000)
  assert.equal(capped.srcdoc.match(/>新<\/i>/gu).length, 1000)
  assert.match(capped.warnings.join(' '), /1000/u)
  assert.throws(() => applyMockPreview(many, { x: '&'.repeat(2000) }), /2 MiB/u)
})
