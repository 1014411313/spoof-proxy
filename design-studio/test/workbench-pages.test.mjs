import assert from 'node:assert/strict'
import test from 'node:test'
import { packageWorkspacePreview } from '../src/preview-runtime/index.mjs'
import { createPages } from '../src/ui/studio-pages.mjs'
import { PAGE_LIMIT, pagesOf, proposedFile, relations, samePages, samples, scopedDraft, specTask } from '../src/ui/studio-pages-data.mjs'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const flush = () => new Promise(resolve => setImmediate(resolve))
const workspace = '/fixture'
const dir = `${workspace}/project/`
const { srcdoc } = await packageWorkspacePreview({
  html: `<html><head><meta name="dsh-design" content="app"><style>:root{--main:#102030;--space:10px;--font-size:22px;--radius:6px;--secret:#deaf00}</style></head>
    <body><a href="next.html">跳转</a><a href="third.html">未载入</a><a href="next.html">再次跳转</a><button id="tiny">短</button></body></html>`,
  root: '/fixture/project', entry: 'index.html', requestId: 'pages-test',
})

function page(id, file, title) {
  return { id, path: dir + file, title, width: 360, height: 740, html: srcdoc, status: 'ready' }
}
function fixture() {
  const screens = [page('a', 'index.html', '首页'), page('b', 'next.html', '详情'), page('c', 'last.html', '末页')]
  return { workspace, contextKey: 'context', sessionId: 'chat', source: { id: 'a', url: screens[0].path }, screens }
}

function setup(t) {
  const state = fixture()
  const events = { notices: [], thumbnails: [], scopes: [], drafts: [], selected: [], opens: [], highlights: [] }
  const frames = [], listeners = new Set()
  const doc = {
    body: { appendChild: frame => frames.push(frame) },
    defaultView: {
      crypto: globalThis.crypto,
      addEventListener(name, fn) { if (name === 'message') listeners.add(fn) },
      removeEventListener(name, fn) { if (name === 'message') listeners.delete(fn) },
    },
    createElement(tag) {
      const node = Object.assign(new EventTarget(), {
        tag, ownerDocument: doc, children: [], textContent: '', style: { setProperty(name, value) { this[name] = value } },
        setAttribute(name, value) { this[name] = value },
        append(...items) { this.children.push(...items) },
        replaceChildren(...items) { this.children = items },
        all() { return [this, ...this.children.flatMap(child => child.all())] },
      })
      if (tag === 'iframe') Object.assign(node, { srcdoc: '', sandbox: '', contentWindow: {}, getBoundingClientRect() {}, remove() { this.removed = true } })
      return node
    },
  }
  const host = doc.createElement('div')
  let release
  function close() { release?.(); host.replaceChildren() }
  const api = {
    state: () => state,
    sheet(title, onClose) { close(); release = onClose; return host }, close,
    notice(message) { events.notices.push(message) },
    targets(paths) { state.targets = paths; events.scopes.push(paths); return true },
    compose(text, beforeCommit) {
      if (beforeCommit && beforeCommit() !== true) return false
      events.drafts.push(text)
      close()
      return true
    },
    arrange(paths, labels) {
      state.screens = paths.map(path => {
        const item = state.screens.find(entry => entry.path === path)
        return { ...item, title: labels[path] || item.title }
      })
    },
    async select(id) {
      events.selected.push(id)
      state.source = { id, url: state.screens.find(item => item.id === id).path }
      return true
    },
    async openPath(...args) { events.opens.push(args); return true },
    highlight(...args) { events.highlights.push(args) },
    async thumbnail(id, signal) { events.thumbnails.push([id, signal]); return png },
  }
  const pages = createPages(api)
  t.after(() => pages.destroy())
  const open = async panel => { pages.open(panel); await flush() }
  const get = label => host.all().find(node => node['aria-label'] === label || (node.tag === 'button' && node.textContent === label))
  const text = () => host.all().filter(node => node.tag !== 'style').map(node => node.textContent).join(' ')
  async function act(label, value) {
    const node = get(label)
    assert.ok(node && !node.disabled, `缺少可操作的 ${label}`)
    if (typeof value === 'boolean') node.checked = value
    else if (typeof value === 'string') node.value = value
    node.dispatchEvent(new Event(value === undefined ? 'click' : 'change'))
    await flush()
  }
  async function deliver(findings = []) {
    const frame = frames.at(-1)
    const requestId = frame.srcdoc.match(/\)\('([a-f0-9]{32})'\)<\/script>/)[1]
    const data = { type: 'aicode:quality-layout', requestId, width: 360, height: 740, scrollWidth: 360, limited: false, findings }
    for (const fn of listeners) fn({ data, origin: 'null', source: frame.contentWindow })
    await flush()
  }
  return { api, pages, act, open, close, state, events, frames, listeners, host, get, text, deliver }
}

test('页面列表限额、绝对路径、去重及同目录新页面文件名', () => {
  const state = fixture()
  const pages = pagesOf(state)
  assert.equal(pages.length, 3)
  assert.equal(samePages(pages, { ...state, screens: [...state.screens].reverse() }), true)
  assert.equal(samePages(pages, { ...state, screens: state.screens.slice(1) }), false)
  const extra = ['/fixture2/other.html', 'relative.html', '/fixture/../x.html', '/fixture/.private/x.html', '/fixture/html?a.html', '/fixture/%2e/index.html', '/fixture/story.js']
  state.screens.push(...extra.map((path, i) => ({ ...page('x' + i), path })), page('d', 'next.html'), page('a', 'extra.html'))
  assert.deepEqual(pagesOf(state), pages)
  assert.equal(pagesOf({ ...state, screens: Array.from({ length: 20 }, (_, i) => page(String(i), `${i}.html`)) }).length, PAGE_LIMIT)
  assert.deepEqual(proposedFile('新页面', pages[0], pages), { path: dir + '新页面.html', relative: 'project/新页面.html' })
  for (const name of ['../new', '', '.env', 'other/x', 'a..b', 'INDEX.HTML', 'next', 'x'.repeat(81)]) {
    assert.throws(() => proposedFile(name, pages[0], pages))
  }
})

test('页面关系只使用已封装快照内的同目录链接；规范按范围提取，草稿不携带源码或敏感变量', () => {
  const pages = pagesOf(fixture())
  assert.deepEqual(relations(pages[0], pages).map(link => [link.file, link.target?.id]), [['next.html', 'b'], ['third.html', undefined]])
  assert.deepEqual(relations({ ...pages[0], html: '<a data-aicode-page="next.html">伪预览</a>' }, pages), [])
  const groups = samples(pages[0])
  assert.deepEqual(groups.map(item => item.values), [['#102030'], ['22px'], ['10px'], ['6px']])
  const draft = scopedDraft(pages.slice(1), specTask(pages[0], groups, new Set(['配色', '间距'])))
  assert.match(draft, /\["project\/next.html","project\/last.html"\]/)
  assert.match(draft, /参考|参照/)
  assert.match(draft, /#102030/)
  assert.doesNotMatch(draft, /#deaf00|22px|6px|<|\/fixture/)
  assert.throws(() => scopedDraft([], '无目标'))
  assert.throws(() => scopedDraft(pages, 'a'.repeat(4000)))
  assert.throws(() => specTask(pages[0], groups, new Set()))
})

test('缩略图包裹、当前选择、空态、全选清空、重命名及排序保留范围，不修改文件名', async t => {
  const { act, open, state, events, host, get, text } = setup(t)
  await open()
  assert.equal(host.all().filter(node => node.tag === 'img' && node.src === png).length, 3)
  assert.equal(host.all().filter(node => node.className === 'dsp-frame').length, 3)
  assert.match(text(), /已选 1\/3 页/)
  await act('全选')
  await act('清空')
  assert.ok(get('应用规范').disabled && get('质量检测').disabled)
  await act('选择 详情 · project/next.html', true)
  await act('管理 详情 · project/next.html')
  await act('显示名称', '详情新版')
  await act('重命名')
  await act('管理 详情新版 · project/next.html')
  await act('前移')
  assert.equal(state.screens[0].path, dir + 'next.html')
  assert.equal(get('选择 详情新版 · project/next.html').checked, true)
  await act('管理 详情新版 · project/next.html')
  assert.equal(get('前移').disabled, true)
  await act('后移')
  assert.equal(events.thumbnails.length, 3)
  assert.equal(events.drafts.length, 0)
  state.screens = []
  await open()
  assert.match(text(), /尚无可管理/)
})

test('新增、复制和跳转仅预填单页草稿；已载入优先选择、未载入使用原有页面队列', async t => {
  const { act, open, events, text } = setup(t)
  await open()
  await act('新增页面')
  await act('新文件名', 'index')
  await act('生成草稿')
  assert.match(text(), /已载入同名/)
  assert.equal(events.drafts.length, 0)
  await act('新文件名', '购买页')
  await act('生成草稿')
  assert.deepEqual(events.scopes[0], [dir + '购买页.html'])
  assert.match(events.drafts[0], /若存在立即停止/)
  const manage = async () => { await open(); await act('管理 首页 · project/index.html') }
  await manage()
  await act('复制页面')
  await act('生成草稿')
  assert.deepEqual(events.scopes[1], [dir + 'index-copy.html'])
  assert.match(events.drafts[1], /独立副本/)
  await manage()
  await act('生成跳转草稿')
  assert.deepEqual(events.scopes[2], [dir + 'index.html'])
  assert.match(events.drafts[2], /last.html/)
  await manage()
  await act('载入查看')
  assert.deepEqual(events.opens[0], [dir + 'third.html', ['index.html', 'next.html', 'last.html'].map(file => dir + file)])
  await manage()
  await act('打开 详情')
  assert.deepEqual(events.selected, ['b'])
})

test('草稿预检拒绝不提交范围，新增表单保留原值，可原位重试一次生成', async t => {
  const { api, act, open, state, events, get, text, host } = setup(t)
  state.targets = [dir + 'next.html']
  await open()
  await act('新增页面')
  await act('新文件名', '购买页')
  await act('页面用途（可选）', '确认订单')
  const name = get('新文件名')
  const compose = api.compose
  api.compose = () => false
  await act('生成草稿')
  assert.match(text(), /未生成草稿/)
  assert.deepEqual(events.scopes, [])
  assert.deepEqual(events.drafts, [])
  assert.deepEqual(state.targets, [dir + 'next.html'])
  assert.equal(get('新文件名'), name)
  assert.equal(name.value, '购买页')
  assert.equal(get('页面用途（可选）').value, '确认订单')
  api.compose = compose
  await act('生成草稿')
  assert.deepEqual(events.scopes, [[dir + '购买页.html']])
  assert.equal(events.drafts.length, 1)
  assert.match(events.drafts[0], /确认订单/)
  assert.equal(host.children.length, 0)
})

test('应用规范支持单独参考页、多个目标与类别，多选为空及目标拒绝时均不创建草稿', async t => {
  const { api, act, open, events, get, text } = setup(t)
  await open()
  await act('选择 末页 · project/last.html', true)
  await act('应用规范')
  for (const name of ['配色', '文字层级', '间距', '圆角']) await act(name, false)
  assert.equal(get('生成规范草稿').disabled, true)
  await act('文字层级', true)
  await act('规范参考页', 'b')
  const targets = api.targets
  api.targets = () => false
  await act('生成规范草稿')
  assert.equal(events.drafts.length, 0)
  assert.match(text(), /未生成草稿/)
  assert.equal(get('规范参考页').value, 'b')
  assert.equal(get('文字层级').checked, true)
  assert.equal(get('配色').checked, false)
  api.targets = targets
  await act('生成规范草稿')
  assert.deepEqual(events.scopes, [[dir + 'index.html', dir + 'last.html']])
  assert.match(events.drafts[0], /参照 "project\/next.html"/)
  assert.match(events.drafts[0], /文字层级：22px/)
  assert.doesNotMatch(events.drafts[0], /#102030/)
})

test('禁止远程缩略图，关闭取消加载；相同页面切换会话后禁止生成草稿', async t => {
  const { api, act, open, state, events, close, host, text } = setup(t)
  let resolve, signal
  api.thumbnail = (id, abort) => {
    if (id === 'a') return 'https://invalid.example/image.png'
    if (id === 'b') throw new Error('不可用')
    signal = abort
    return new Promise(done => { resolve = done })
  }
  await open()
  assert.match(text(), /无缩略图/)
  assert.equal(host.all().some(node => node.tag === 'img'), false)
  close()
  assert.ok(signal.aborted)
  resolve(png)
  await flush()
  assert.equal(host.children.length, 0)
  api.thumbnail = async () => png
  await open()
  await act('应用规范')
  state.sessionId = 'other'
  await act('生成规范草稿')
  assert.match(text(), /会话已更新/)
  assert.equal(events.scopes.length, 0)
})

const rect = { x: 12, y: 22, width: 20, height: 16 }
const issue = { code: 'small-target', selector: '#tiny', tag: 'button', rect, evidence: '点击区 20×16px' }

test('隔离测量按相同快照的不同页面分组，使用问题所属页面及位置高亮；坏坐标只允许查看', async t => {
  const { open, act, events, frames, deliver, listeners, host, text } = setup(t)
  await open('quality')
  assert.match(text(), /正在检查 3 页/)
  assert.ok(frames[0].srcdoc.includes('getBoundingClientRect'))
  await deliver()
  await deliver([issue])
  await deliver([{ ...issue, rect: { ...rect, width: Infinity } }, { ...issue, tag: 'invalid<>' }])
  assert.match(text(), /布局已测 3\/3 · 静态已查 3\/3/)
  assert.equal(host.all().filter(node => node.textContent === '定位高亮').length, 1)
  assert.equal(listeners.size, 0)
  await act('定位高亮')
  assert.deepEqual(events.selected, ['b'])
  assert.deepEqual(events.highlights, [[[{ tag: 'button', selector: '#tiny', rect }], 'error']])
})

test('选择子集检测、生成单个问题修复草稿，不夹带其他页面或脚本', async t => {
  const { open, act, deliver, events } = setup(t)
  await open()
  await act('选择 末页 · project/last.html', true)
  await act('质量检测')
  await deliver()
  await deliver([issue])
  await act('交给 AI')
  assert.deepEqual(events.scopes, [[dir + 'last.html']])
  assert.match(events.drafts[0], /360×740 · 点击区 20×16px。选择器："#tiny"/)
  assert.doesNotMatch(events.drafts[0], /index.html|next.html|script|fixture/)
})

test('未测不算通过，重测、销毁清理监听及 iframe；迟到的选页响应不高亮', async t => {
  const { api, open, act, frames, state, deliver, text, listeners, close, pages, events } = setup(t)
  state.screens[1].status = 'error'
  await open('quality')
  await deliver([issue])
  await deliver()
  assert.match(text(), /布局已测 2\/3 · 静态已查 2\/3/)
  assert.match(text(), /未测不算通过/)
  api.select = async () => { state.source = { url: dir + 'next.html' }; return true }
  await act('定位高亮')
  assert.match(text(), /画布已切换/)
  let finish
  api.select = () => new Promise(resolve => { finish = resolve })
  await act('定位高亮')
  close()
  finish(true)
  await flush()
  assert.equal(events.highlights.length, 0)
  await open('quality')
  await act('返回页面')
  assert.equal(frames.at(-1).removed, true)
  assert.equal(listeners.size, 0)
  await open('quality')
  pages.destroy()
  assert.equal(frames.at(-1).removed, true)
  assert.equal(listeners.size, 0)
})
