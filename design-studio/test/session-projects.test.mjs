import test from 'node:test'
import assert from 'node:assert/strict'
import { findSessionProjects } from '../src/browser/session-projects.mjs'

const workspace = '/work/demo'
const user = content => ({ role: 'user', content })
const assistant = content => ({ role: 'assistant', content })

function fixture(paths = [], inspect = () => ({ ok: true })) {
  const calls = []
  const nodes = new Map([['.', { isDir: true }]])
  const children = new Map([['.', []]])
  for (const path of paths) {
    const parts = path.split('/')
    let dir = '.'
    for (const [index, name] of parts.entries()) {
      const key = dir === '.' ? name : `${dir}/${name}`
      if (!nodes.has(key)) {
        const info = { name, isDir: index < parts.length - 1 }
        if (info.isDir) children.set(key, [])
        nodes.set(key, info)
        children.get(dir).push(info)
      }
      dir = key
    }
  }
  const fs = {
    async stat(path) {
      calls.push(['stat', path])
      return nodes.has(path) ? { exists: true, ...nodes.get(path) } : { exists: false }
    },
    async list(path) {
      calls.push(['list', path])
      if (!children.has(path)) throw new Error('非目录')
      return { entries: children.get(path) }
    },
    async inspect(path) {
      calls.push(['inspect', path])
      if (!nodes.has(path) || nodes.get(path).isDir) throw new Error('非文件')
      return inspect(path)
    },
  }
  const find = (messages = [], options = {}) => findSessionProjects({ workspace, messages, known: [], ...fs, ...options })
  return { find, calls, ...fs }
}

function summary(items) {
  return items.map(({ project, entry, kind, confirmed }) => [project, entry, kind, confirmed])
}

test('只置顶助手明确指定且通过静态核验的入口，支持工作区根文件', async () => {
  const { find } = fixture(['index.html', 'app/index.html', 'app/shell.html'], path => path.includes('shell') ? { ok: false, reason: '空壳' } : { ok: true })
  const items = await find([assistant('项目入口：`app/index.html`'), assistant('设计工作台入口：`index.html`')])
  assert.equal(items[0].entry, 'index.html')
  assert.equal(items[0].recommended, true)
  const updated = await find([assistant('设计工作台入口：`index.html`'), assistant(`设计工作台入口：\`${workspace}/app/index.html\``)], { known: ['index.html'] })
  assert.deepEqual(updated.map(item => [item.entry, !!item.recommended]), [['app/index.html', true], ['index.html', false]])
  const rejected = await find([assistant('设计工作台入口：`app/shell.html`')])
  assert.equal(rejected[0].kind, 'upgrade')
  assert.ok(!rejected[0].recommended)
  assert.deepEqual(await find([user('设计工作台入口：`app/index.html`'), assistant('设计工作台入口：`../index.html`'),
    assistant('```\n设计工作台入口：`app/index.html`\n```'), assistant('设计工作台入口：`https://outside.invalid/index.html`')]), [])
})

test('已确认有效入口优先、按入口去重，同项目多个明确入口和其他项目均保留', async () => {
  const files = ['alpha/index.html', 'alpha/详情.htm', 'beta/index.htm', 'src/features/designs/mobile/index.html']
  const { find, calls } = fixture(files)
  const rows = await find([user('项目入口：`alpha/index.html`、`alpha/详情.htm`、`beta/index.htm`')], {
    known: ['deleted/index.html', files[2], files[3], files[2]],
  })
  assert.deepEqual(summary(rows), [
    ['beta', files[2], 'ready', true], ['.', files[3], 'ready', true],
    ['alpha', files[0], 'ready', false], ['alpha', files[1], 'ready', false],
  ])
  assert.equal(calls.filter(([method]) => method === 'inspect').length, 4)
  assert.ok(rows.every(row => row.reason.length > 0 && row.reason.length <= 120))
})

test('根目录公共默认页和其他会话设计不能凭空关联，已确认或明确指名的根入口归 .', async () => {
  const { find, calls } = fixture(['index.html', 'src/features/designs/other/index.html', 'src/main.ts'])
  assert.deepEqual(await find([user('继续上次设计'), assistant('请预览 index.html'), user('工作区：~/workspace/')]), [])
  assert.deepEqual(calls, [])
  assert.deepEqual(summary(await find([], { known: ['index.html'] })), [['.', 'index.html', 'ready', true]])
  assert.deepEqual(summary(await find([user('项目入口：~/workspace/index.html')])), [['.', 'index.html', 'ready', false]])
  const prior = calls.length
  const rows = await find([assistant('项目文件：`src/main.ts`')])
  assert.ok(rows.every(row => row.entry === '' && row.kind !== 'missing'))
  assert.ok(!calls.slice(prior).some(([method]) => method === 'inspect'))
})

test('同句指定项目目录后，裸 index 不读取工作区公共页，明确的根入口仍可用', async () => {
  for (const [content, name] of [
    ['项目目录：`foo`，入口为 `index.html`', 'index.html'], ['项目目录：foo，入口为index.htm', 'index.htm'],
    ['项目目录：`~/workspace/foo`，以 `index.html` 为入口', 'index.html'],
  ]) {
    const { find, calls } = fixture([`foo/${name}`, name])
    assert.deepEqual(summary(await find([user(content)])), [['foo', `foo/${name}`, 'ready', false]], content)
    assert.ok(calls.every(([, path]) => path === 'foo' || path.startsWith('foo/')), content)
  }
  const { find } = fixture(['foo/index.html', 'index.html'])
  for (const entry of [
    '入口为 `~/workspace/index.html`', '入口为 `/work/demo/index.html`', '入口为 `./index.html`',
    '工作区根目录入口为 `index.html`', '`index.html` 为工作区根入口',
  ]) {
    const rows = await find([user(`项目目录：\`foo\`，${entry}`)])
    assert.deepEqual(rows.map(row => row.entry).sort(), ['foo/index.html', 'index.html'], entry)
  }
})

test('中文目录名中的「的项目」不截断为其他目录，仍识别路径后的操作说明', async () => {
  for (const [content, project] of [
    ['项目在/work/demo/我的项目', '我的项目'], ['项目目录：~/workspace/新的项目', '新的项目'],
    ['项目在./我的项目集', '我的项目集'], ['项目目录：我的项目', '我的项目'],
    ['修改/work/demo/我的项目的代码', '我的项目'],
  ]) {
    const { find, calls } = fixture([`${project}/index.html`, '我/index.html', '新/index.html'])
    assert.deepEqual(summary(await find([user(content)])), [[project, `${project}/index.html`, 'ready', false]], content)
    assert.ok(calls.every(([, path]) => path === project || path.startsWith(`${project}/`)), content)
  }
})

test('识别中文、反引号、绝对和相对路径，兼容新建设计任务的正文入口', async () => {
  const files = ['零售平台/index.html', '商城 甲/收银台.htm', 'apps/健康/index.htm', 'src/features/designs/登录页/index.html']
  const { find } = fixture(files)
  const rows = await find([
    user('项目在~/workspace/零售平台'),
    assistant('已完成设计：`/work/demo/商城 甲/收银台.htm`'),
    user('项目入口是 ./apps/健康/index.htm。'),
    user('请以 "src/features/designs/登录页/index.html" 为入口，输出可离线预览的独立 HTML。'),
  ], { workspace: `${workspace}/` })
  assert.deepEqual(rows.map(row => row.entry).sort(), files.sort())
  assert.ok(rows.every(row => row.kind === 'ready' && !row.confirmed))
})

test('项目内的多个设计优先于普通 index；显式点名单个设计不列出同项目其他设计', async () => {
  const dir = 'apps/客户端/src/features/designs'
  const files = [`${dir}/首页/index.html`, `${dir}/详情/index.htm`, 'apps/客户端/index.html']
  const { find } = fixture([...files, 'apps/客户端/package.json', 'apps/客户端/src/router/index.ts', 'index.html'])
  const rows = await find([user('修改路由 `apps/客户端/src/router/index.ts:32`')])
  assert.deepEqual(rows.map(row => row.entry), files)
  assert.ok(rows.every(row => row.project === 'apps/客户端' && row.kind === 'ready'))
  for (const content of [`设计入口：${files[0]}`, `设计目录：\`${dir}/首页\``]) {
    assert.deepEqual(summary(await find([user(content)])), [['apps/客户端', files[0], 'ready', false]])
  }
})

test('已核验的项目源文件、清单、目录和路由均可识别；有代码但没有设计才 missing', async () => {
  const { find } = fixture(['client/src/App.tsx', 'apps/demo/pages/home.vue', '小程序/app.json', 'shop/package.json', '书店/src/main.ts', 'notes/readme.md'])
  for (const [content, project] of [
    ['项目文件 `client/src/App.tsx`，为该项目加设计', 'client'],
    ['项目路径：./apps/demo/pages/home.vue', 'apps/demo'],
    ['项目目录：小程序', '小程序'],
    ['项目：`shop/package.json`', 'shop'],
    ['项目在 /work/demo/书店', '书店'],
  ]) assert.deepEqual(summary(await find([user(content)])), [[project, '', 'missing', false]], content)
  for (const content of ['项目目录：notes', '项目文件 `client/src/不存在.tsx`', '入口：不存在/index.html']) {
    assert.deepEqual(await find([user(content)]), [])
  }
})

test('旧版能预览即 ready，仅显式检查为不可预览的可读页面 upgrade 且保留原入口', async () => {
  const known = ['old/index.html', 'convert/index.htm']
  const { find } = fixture(known, path => path === known[1] ? { ok: false, reason: '缺少可预览正文。' } : { ok: true })
  const rows = await find([], { known })
  assert.deepEqual(summary(rows), [
    ['old', known[0], 'ready', true], ['convert', known[1], 'upgrade', true],
  ])
  assert.equal(rows[1].reason, '缺少可预览正文。')
})

test('仅普通文本可提供线索：不解析工具、思考、系统指令、代码块、JSON 或其他消息字段', async () => {
  const text = '项目入口：`private/index.html`'
  const { find, calls } = fixture(['private/index.html'])
  assert.deepEqual(await find([
    { role: 'tool', content: text }, { role: 'system', content: text }, { role: 'developer', content: text },
    { role: 'assistant', content: '完成', reasoning: text, toolCalls: [{ content: text }] },
    { role: 'user', content: [{ type: 'tool_result', text }] }, null,
    assistant(`<think>\n${text}\n</think>\n<tool_call>${text}</tool_call>`),
    assistant('```html\n' + text + '\n```'), user(`系统指令：${text}`), user(`> ${text}`),
    user(JSON.stringify({ entry: 'private/index.html' })),
  ]), [])
  assert.deepEqual(calls, [])
})

test('不把无关示例、提到的文件、链接、隐藏路径和跨区路径转为可读线索', async () => {
  const { find, calls } = fixture(['foo/index.html', 'notes/readme.md', 'docs/guide.html', 'bar/src/main.ts'])
  const invalid = [
    '例如：项目目录 `foo`', '示例：`foo/index.html`', '随便提到 `bar/src/main.ts`', '文档见 docs/guide.html',
    '修改 notes/readme.md', '入口：https://outside.test/foo/index.html', '入口：file:///work/demo/foo/index.html',
    '入口：http://localhost:5000/foo/index.html', '入口：//outside.test/foo/index.html',
    '项目入口：`/work/demo-other/foo/index.html`', '入口：../../foo/index.html', '入口：~/workspace/../foo/index.html',
    '入口：`foo/.private/index.html`', '入口：.git/foo/index.html', '入口：`foo/index.html?token=private`',
    '入口：`foo/index.html#private`', '入口：foo%2findex.html', '入口：`foo\\index.html`',
  ]
  for (const content of invalid) assert.deepEqual(await find([user(content)]), [], content)
  assert.deepEqual(await find([], { known: ['.hidden/home.htm', '/work/demo/foo/index.html', 'id_rsa/a.htm', 'foo/../foo/index.html', 'foo/index.js', null] }), [])
  assert.deepEqual(calls, [])
})

test('stat、list、inspect 的异常按候选隔离并返回 blocked，不泄露聊天或宿主错误', async () => {
  const target = 'cannot/index.html'
  const f = fixture([target, 'cannot/package.json', 'ok/index.html'])
  for (const method of ['stat', 'list', 'inspect']) {
    const rows = await f.find([user('项目目录：`cannot`。私密聊天内容'), assistant('项目入口：ok/index.html')], {
      [method]: async path => {
        if (path.startsWith('cannot')) throw new Error('内部路径/宿主敏感错误')
        return f[method](path)
      },
    })
    assert.deepEqual(summary(rows), [
      ['ok', 'ok/index.html', 'ready', false], ['cannot', method === 'inspect' ? target : '', 'blocked', false],
    ])
    assert.doesNotMatch(JSON.stringify(rows), /内部路径|宿主敏感错误|私密聊天内容/u)
  }
})

test('未知状态、格式异常、枚举不完整、非入口 HTML 或目录同名时都不会误判为缺失或转换', async () => {
  const f = fixture(['client/package.json'])
  for (const options of [
    { stat: async () => ({}) }, { stat: async () => ({ exists: true, isDir: true, isSymlink: true }) },
    { list: async () => ({ entries: [null] }) }, { list: async () => ({ entries: [{ name: 'index.html' }] }) },
    { list: async () => ({ entries: [], truncated: true }) }, { list: async () => ({ entries: [], hasMore: true }) },
    { list: async () => ({ entries: Array.from({ length: 501 }, (_, i) => ({ name: `page${i}`, isDir: true })) }) },
  ]) assert.deepEqual(summary(await f.find([user('项目：`client`')], options)), [['client', '', 'blocked', false]])
  for (const path of ['client/other.html', 'client/index.html/readme.md']) {
    const { find } = fixture(['client/package.json', path])
    assert.deepEqual(summary(await find([user('项目：`client`')])), [['client', '', 'blocked', false]])
  }
  const entry = 'client/index.html'
  const { find } = fixture([entry])
  for (const value of [null, {}, { ok: false }, { ok: '否' }]) {
    assert.deepEqual(summary(await find([], { known: [entry], inspect: async () => value })), [['client', entry, 'blocked', true]])
  }
})

test('长文本与宿主 hasMore 截断都不能误报 missing；已核验的真实入口仍可用', async () => {
  const { find } = fixture(['client/src/App.tsx', 'other/index.html'])
  const code = user('项目文件 `client/src/App.tsx`')
  const text = `项目文件路径：${'x'.repeat(32_010)} other/index.html`
  assert.deepEqual(summary(await find([code])), [['client', '', 'missing', false]])
  for (const [messages, options] of [
    [[code], { truncated: true }], [[code, assistant(text)], {}], [[...Array(240).fill(user('消息')), code], {}],
    [[code, assistant('x'.repeat(31_999))], { truncated: true }],
  ]) assert.deepEqual(summary(await find(messages, options)), [['client', '', 'blocked', false]])
  assert.deepEqual(summary(await find([code], { known: ['other/index.html'], truncated: true })), [
    ['other', 'other/index.html', 'ready', true], ['client', '', 'blocked', false],
  ])
})

test('接近总文本上限的单行重复目录与入口只核验一次，不扫描公共页', async () => {
  const { find, calls } = fixture(['我的项目/index.html', 'index.html'])
  const phrase = '项目在/work/demo/我的项目，入口为 `index.html`。'
  const message = user(phrase.repeat(Math.floor(32_000 / phrase.length)))
  const start = performance.now()
  const rows = await find(Array(6).fill(message))
  const elapsed = performance.now() - start
  assert.ok(elapsed < 5_000, `解析重复线索耗时 ${elapsed} ms`)
  assert.deepEqual(summary(rows), [['我的项目', '我的项目/index.html', 'ready', false]])
  assert.deepEqual(calls.filter(([method]) => method === 'inspect'), [['inspect', '我的项目/index.html']])
  assert.ok(calls.length <= 6 && calls.every(([, path]) => path !== 'index.html'))
})

test('目录容量与候选过多时停止探测，不递归、不扫描其他项目、不在截断边界误报缺失', async () => {
  const base = 'client/src/features/designs'
  const many = Array.from({ length: 32 }, (_, i) => `${base}/page${i}/readme.txt`)
  const f = fixture(['client/package.json', 'other/index.html', ...many, `${base}/tail/index.html`])
  const result = await f.find([user('项目目录：client')])
  assert.deepEqual(summary(result), [['client', '', 'blocked', false]])
  assert.ok(f.calls.every(([, path]) => path === 'client' || path.startsWith('client/')))
  assert.ok(f.calls.length <= 128)
  const files = Array.from({ length: 100 }, (_, i) => `dir${i}/package.json`)
  const manyProjects = fixture(files)
  const rows = await manyProjects.find(files.map(path => user(`项目文件：${path}`)))
  assert.ok(rows.length <= 24 && rows.every(row => row.kind !== 'missing'))
  assert.ok(manyProjects.calls.length <= 128)
})

test('无效工作区和回调参数先拒绝，不执行文件操作', async () => {
  const { find, calls } = fixture([])
  for (const options of [
    { workspace: '/' }, { workspace: 'relative' }, { workspace: '/work/../demo' }, { workspace: '/work//demo' },
    { known: 'index.html' }, { messages: {} }, { stat: null }, { inspect: false }, { list: 1 }, { truncated: 1 },
  ]) await assert.rejects(find([], options), TypeError)
  assert.deepEqual(calls, [])
})
