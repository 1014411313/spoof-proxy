import test from 'node:test'
import assert from 'node:assert/strict'
import { packageWorkspacePreview } from '../src/preview-runtime/index.mjs'
import { runBrowserTool } from '../src/ui/browser-tools.mjs'

const workspace = '/workspace/design'
const png = 'iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAAAjklEQVR42u3QMQ0AAAgDsMlBAB6xjQNOriZV0FQPhygQJEiQIEGCBAlCkCBBggQJEiQIQYIECRIkSJAgBAkSJEiQIEGCBCFIkCBBggQJEoQgQYIECRIkSBCCBAkSJEiQIEGCECRIkCBBggQJQpAgQYIECRIkCEGCBAkSJEiQIEEIEiRIkCBBggQhSJCgPwuwBO3SBITTUwAAAABJRU5ErkJggg=='
const dataUrl = `data:image/png;base64,${png}`
const { srcdoc } = await packageWorkspacePreview({
  root: workspace,
  entry: 'home.html',
  html: `<!doctype html><html><head><title>首页</title><meta name="dsh-design" content="app">
    <meta name="dsh-states" content="empty:空白,done:完成"><style>:root { --brand: #12abcd; --gap: 10px; --secret: hidden-value; --api-key: #123abc; }
    main { background: #ab1256 }</style></head><body><main>内部页面内容</main><script>window.shouldNotRun = true</script></body></html>`,
  requestId: 'browser-design-tools',
})

function screen(id = 'home', path = `${workspace}/${id}.html`) {
  return { id, title: `画面-${id}`, path, html: srcdoc, width: 96, height: 96 }
}

function useDocument(t, document) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous)
    else delete globalThis.document
  })
}

function setup(screens = [screen()]) {
  const calls = []
  const api = {
    context: {
      workspace,
      getCurrentPreviewSource: () => ({ id: screens.at(-1)?.id, url: screens.at(-1)?.path }),
      aicode: {
        async invoke(method, args) {
          calls.push([method, args])
          return { ok: true, kind: 'aicode-preview', status: 'ready', source: { kind: 'file', url: args.path, label: '页面' }, sanitized: true, srcdoc }
        },
      },
      async renderPreviewPng(id, signal) {
        calls.push(['render', id, signal.aborted])
        return dataUrl
      },
    },
    getScreens: () => screens,
    async open(path, siblings) { calls.push(['open', path, siblings]); screens.push(screen('new', path)); return true },
    async navigate(panel) { calls.push(['navigate', panel]); return true },
    select(id) { calls.push(['select', id]); return true },
  }
  return { api, calls, run: (tool, args) => runBrowserTool(tool, args, api) }
}

test('only accepts known unprefixed tools, plain inputs and declared fields before any workbench action', async () => {
  const { run, calls } = setup()
  let accessed = false
  const getter = { get sources() { accessed = true; return [] } }
  for (const [name, args] of [
    ['read_design_changes', {}], ['tools.preview_page', { target: workspace }], ['constructor', {}],
    ['preview_page', []], ['preview_page', null], ['save_frame', {}], ['extract_design_system', getter],
    ['preview_page', { target: workspace, kind: 'other' }], ['check_design', { sizes: ['10x10'] }],
    ['look_design', { screens: Array(2) }], ['handoff_design', { batch: 0 }], ['look_design', { images: true }],
    ['check_design', { images: 'false' }], ['extract_design_system', { sources: [] }], ['compare_design', { state: 'a&b' }],
  ]) await assert.rejects(run(name, args), /[\u4e00-\u9fff]/)
  assert.equal(accessed, false)
  assert.deepEqual(calls, [])
})

test('workspace boundary, remote and encoded paths are rejected before navigation or file requests', async () => {
  const { run, calls } = setup()
  for (const path of ['http://localhost:5000', 'https://example.org', 'file:///etc/hosts', '/workspace/design2/x.html',
    'index.html', `${workspace}/../x`, `${workspace}/.internal`, `${workspace}/%2e%2e/x`, `${workspace}//x`, `${workspace}/a?state=bad`]) {
    await assert.rejects(run('preview_page', { target: path }), /工作区/)
    await assert.rejects(run('extract_design_system', { sources: [screen().path, path] }), /工作区/)
    await assert.rejects(run('compare_design', { url: path }), /工作区/)
    await assert.rejects(run('save_frame', { dir: path }), /工作区/)
    await assert.rejects(run('handoff_design', { dest: path }), /工作区/)
  }
  assert.deepEqual(calls, [])
})

test('preview_page selects a loaded index screen or opens and verifies a newly loaded page', async () => {
  const { run, calls } = setup([screen('index')])
  const existing = await run('preview_page', { target: `${workspace}/`, size: '390x844', devices: ['360x800'] })
  assert.equal(existing.path, `${workspace}/index.html`)
  assert.match(existing.text, /index.html/)
  assert.match(existing.text, /未覆盖/)
  const path = `${workspace}/new.html`
  const opened = await run('preview_page', { target: path })
  assert.match(opened.text, /new.html/)
  assert.equal(opened.path, path)
  assert.deepEqual(calls, [['select', 'index'], ['navigate', 'preview'], ['open', path, []]])
})

test('preview_page resolves a directory through the host and opens only the confirmed HTML entry', async () => {
  const { run, api, calls } = setup([])
  const target = `${workspace}/sample`
  const entry = `${target}/index.htm`
  const invoke = api.context.aicode.invoke
  api.context.aicode.invoke = async (...args) => ({ ...await invoke(...args), source: { kind: 'file', url: entry } })
  const { path } = await run('preview_page', { target })
  assert.equal(path, entry)
  assert.equal(calls[0][0], 'ui.studio.preview')
  assert.equal(calls[0][1].path, target)
  assert.deepEqual(calls[1], ['open', entry, []])
})

test('preview_page fails closed on declined or stale preview responses', async () => {
  const { run, api } = setup()
  api.select = () => false
  await assert.rejects(run('preview_page', { target: screen().path }), /切换/)
  api.open = async () => false
  await assert.rejects(run('preview_page', { target: `${workspace}/new.html` }), /打开失败/)
  api.open = async () => true
  await assert.rejects(run('preview_page', { target: `${workspace}/new.html` }), /相符/)
})

test('check_design runs static rules per screen and explicitly reports unmeasured layout without a DOM', async () => {
  const { run, calls } = setup([screen('a'), screen('b')])
  const { text, pngs } = await run('check_design', { screens: ['a.html', '画面-b'], sizes: ['320x640', '393x873'], images: false })
  assert.match(text, /2\/2 个安全快照/)
  assert.match(text, /已测 0\/4/)
  assert.match(text, /未测/)
  assert.match(text, /mobile-viewport-missing/)
  assert.match(text, /画面-b 393×873/)
  assert.doesNotMatch(text, /__AICODE|shouldNotRun|内部页面内容/)
  assert.equal(pngs, undefined)
  assert.deepEqual(calls, [])
})

test('sanitized snapshots keep ordinary text that resembles a script protocol or an attribute', async () => {
  for (const copy of ['示例 JavaScript: 入门', 'VBScript : 旧版', 'price online=1']) {
    const { srcdoc: html } = await packageWorkspacePreview({ root: workspace, entry: 'home.html', html: `<p>${copy}</p>` })
    assert.ok(html.includes(`<p>${copy}</p>`))
    const { run, api, calls } = setup([{ ...screen(), html }, screen('other')])
    assert.match((await run('check_design', { images: false })).text, /2\/2 个安全快照/)
    const invoke = api.context.aicode.invoke
    api.context.aicode.invoke = async (...args) => ({ ...await invoke(...args), srcdoc: html })
    assert.match((await run('extract_design_system', { sources: [`${workspace}/copy.html`] })).text, /copy\.html/)
    assert.deepEqual(calls.map(call => call[0]), ['ui.studio.preview'])
  }
})

test('ordinary copy does not exempt markup, CSS, policy or bridge checks in the same snapshot', async () => {
  const copy = '<p>示例 JavaScript: 入门，price online=1</p>'
  const sample = srcdoc.replace('内部页面内容', copy)
  const valid = setup([{ ...screen(), html: sample }])
  assert.match((await valid.run('check_design', { images: false })).text, /1\/1 个安全快照/)
  for (const html of [
    sample.replace('Content-Security-Policy', 'missing-policy'), sample.replace('"version":1', '"version":0'),
    ...['<script></script>', '<iframe></iframe>', '<frame>', '<object></object>', '<embed>', '<base>',
      '<p oNcLiCk="x">', '<img/onerror="x">', '<p srcdoc="x">', '<p srcdoc = "x">',
      '<a href="JavaScript:example">', '<a href="vbscript:example">', '<a href=vbscript:example>',
      '<a title="a > b" href="javascript:example">', '<p style="background:url(javascript:example)">',
      '<style>p { background:url(vbscript:example) }</style>',
    ].map(markup => sample.replace(copy, copy + markup)),
  ]) {
    const { run, calls } = setup([{ ...screen(), html }])
    await assert.rejects(run('look_design', {}), /没有可用/)
    assert.deepEqual(calls, [])
  }
})

test('check_design uses isolated layout results for severe attachments, not duplicate titles', async t => {
  const { run, calls } = setup([screen('a'), { ...screen('b'), title: '画面-a' }])
  let count = 0
  const listeners = new Set()
  useDocument(t, {
    defaultView: {
      crypto: globalThis.crypto,
      addEventListener(name, fn) { listeners.add(fn) },
      removeEventListener(name, fn) { listeners.delete(fn) },
    },
    createElement() {
      return { sandbox: '', srcdoc: '', style: {}, contentWindow: {}, setAttribute() {}, getBoundingClientRect() {}, remove() {} }
    },
    body: {
      appendChild(frame) {
        const requestId = frame.srcdoc.match(/\)\('([a-f0-9]{32})'\)<\/script>/)[1]
        const findings = ++count % 2 ? [] : [{ code: 'horizontal-overflow', selector: 'html', evidence: '宽度超限' }]
        const data = { type: 'aicode:quality-layout', requestId, width: 96, height: 96, scrollWidth: findings.length ? 110 : 96, limited: false, findings }
        for (const fn of listeners) fn({ data, source: frame.contentWindow, origin: 'null' })
      },
    },
  })
  const { text, pngs } = await run('check_design', {})
  assert.match(text, /已测 2\/2/)
  assert.match(text, /宽度超限/)
  assert.deepEqual(pngs, [{ id: 'issue-2', base64: png }])
  assert.equal((await run('check_design', { images: false })).pngs, undefined)
  assert.deepEqual(calls, [['render', 'b', false]])
  assert.equal(listeners.size, 0)
})

test('declared state requests operate on copies without changing the active preview', async () => {
  const home = screen()
  const { run, calls } = setup([home])
  const { text } = await run('check_design', { screens: ['home?state=done'] })
  assert.match(text, /画面-home\?state=done/)
  assert.equal(home.html, srcdoc)
  await assert.rejects(run('check_design', { screens: ['home?state=missing'] }), /状态/)
  await assert.rejects(run('check_design', { screens: ['home?debug=1'] }), /已加载/)
  assert.deepEqual(calls, [])
})

test('unknown, ambiguous and missing screens are not replaced with the first available one', async () => {
  const { run } = setup([screen('first', `${workspace}/a/home.html`), screen('last', `${workspace}/b/home.html`)])
  await assert.rejects(run('look_design', { screens: ['home.html'] }), /重名/)
  await assert.rejects(run('check_design', { screens: ['missing'] }), /不存在/)
  await assert.rejects(run('handoff_design', { screens: ['first', 'missing'] }), /不存在/)
  await assert.rejects(setup([]).run('check_design', {}), /没有可用/)
  const { text } = await run('look_design', { screens: ['/b/home.html'] })
  assert.match(text, /画面-last/)
})

test('look_design defaults to the current screen, supports width-only sizes, and emits plain PNG attachment references', async () => {
  const { run, calls } = setup([screen('a'), screen('b')])
  const { text, pngs } = await run('look_design', { size: '96', at: 'top' })
  assert.match(text, /画面-b · 96×96/)
  assert.deepEqual(pngs, [{ id: 'look-1', base64: png }])
  assert.deepEqual(calls, [['render', 'b', false]])
})

test('look_design caps the number and total size of attachments and identifies omitted views', async () => {
  const refs = ['a', 'b', 'c', 'd']
  const { run, api, calls } = setup(refs.map(id => screen(id)))
  const all = await run('look_design', { screens: refs })
  assert.equal(all.pngs.length, 3)
  assert.equal(calls.length, 3)
  assert.match(all.text, /3\/4/)
  const bytes = Buffer.from(png, 'base64')
  const chunk = Buffer.alloc(600008, 65)
  chunk.writeUInt32BE(599996)
  chunk.write('tEXtComment\0', 4)
  chunk.writeUInt32BE(0xf84ae345, chunk.length - 4)
  const largePng = Buffer.concat([bytes.subarray(0, 33), chunk, bytes.subarray(33)])
  api.context.renderPreviewPng = async () => `data:image/png;base64,${largePng.toString('base64')}`
  const large = await run('look_design', { screens: ['a', 'b'] })
  assert.equal(large.pngs.length, 1)
  assert.ok(large.pngs[0].base64.length <= 1500000)
  assert.match(large.text, /1\/2/)
})

test('missing, malformed and wrong-size render results are not returned as successful PNGs', async () => {
  const { run, api } = setup()
  for (const value of ['', 'data:image/png;base64,AAAA', 'data:image/png;base64,***=', 'data:image/jpeg;base64,' + png, null]) {
    api.context.renderPreviewPng = async () => value
    await assert.rejects(run('look_design', {}), /工具执行失败/)
  }
  const bytes = Buffer.from(png, 'base64')
  for (const invalid of [bytes.subarray(0, 24), bytes.subarray(0, -12), Buffer.concat([bytes, Buffer.alloc(1)]),
    Buffer.concat([bytes.subarray(0, 33), bytes.subarray(-12)])]) {
    api.context.renderPreviewPng = async () => `data:image/png;base64,${invalid.toString('base64')}`
    await assert.rejects(run('look_design', {}), /截断/)
  }
  api.getScreens = () => [{ ...screen(), width: 101 }]
  api.context.renderPreviewPng = async () => dataUrl
  await assert.rejects(run('look_design', {}), /尺寸不一致/)
  await assert.rejects(run('look_design', { size: '4096x4096' }), /安全上限/)
})

test('unsupported actions are refused instead of returning unmodified screenshots or unrelated comparisons', async () => {
  const { run, calls } = setup()
  for (const option of [{ selector: 'main' }, { at: 'bottom' }, { at: 'full' }, { dark: true }, { click: 'button' }]) {
    await assert.rejects(run('look_design', option), /安全静态|仅支持顶部/)
  }
  await assert.rejects(run('check_design', { click: 'login' }), /不执行点击/)
  await assert.rejects(run('compare_design', { url: screen().path, dark: true }), /深色/)
  await assert.rejects(run('compare_design', { url: `${workspace}/x.png` }), /截图文件/)
  assert.deepEqual(calls, [])
})

test('extract_design_system reads local CSS values, deduplicates sources and never writes defaults or sends raw HTML', async () => {
  const { run, calls } = setup()
  const path = `${workspace}/system.html`
  const { text } = await run('extract_design_system', { name: '主题', sources: [screen().path, path, path], default: true })
  assert.match(text, /主题/)
  assert.match(text, /--brand: #12abcd/)
  assert.match(text, /--gap: 10px/)
  assert.match(text, /#ab1256/)
  assert.match(text, /未修改默认/)
  assert.doesNotMatch(text, /hidden-value|shouldNotRun|内部页面内容|__AICODE|--api-key|#123abc/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], 'ui.studio.preview')
  assert.equal(calls[0][1].path, path)
  assert.equal(calls[0][1].verifyPath, true)
  assert.equal(typeof calls[0][1].requestId, 'string')
})

test('host preview response must be successful, sanitized, local, bounded and tied to the requested HTML', async () => {
  const { run, api } = setup([])
  const path = `${workspace}/sample`
  const valid = { ok: true, status: 'ready', kind: 'aicode-preview', srcdoc, sanitized: true, source: { kind: 'file', url: `${path}/index.htm` } }
  for (const override of [{ ok: false }, { status: 'failed' }, { sanitized: false }, { kind: 'live' }, { srcdoc: '' },
    { source: { kind: 'file', url: `${workspace}/other.html` } }, { srcdoc: '<script>run()</script>' }, { srcdoc: srcdoc + '页'.repeat(700000) },
    { srcdoc: srcdoc.replace('"version":1', '"version":0') }, { srcdoc: srcdoc + '<script>run()</script>' },
    { srcdoc: srcdoc.replace('window.__AICODE_PREVIEW_CONFIG__=', 'window.other=') }]) {
    api.context.aicode.invoke = async () => ({ ...valid, ...override })
    await assert.rejects(run('extract_design_system', { sources: [path] }), /未取得/)
  }
  api.context.aicode.invoke = async () => valid
  assert.match((await run('extract_design_system', { sources: [path] })).text, /index.htm/)
})

test('compare_design reads but does not open a second local preview; no DOM means no pixel claim', async () => {
  const { run, calls } = setup()
  await assert.rejects(run('compare_design', { url: `${workspace}/other.html` }), /渲染能力/)
  assert.deepEqual(calls.map(entry => entry[0]), ['ui.studio.preview', 'render'])
})

test('compare_design counts controlled decoded pixels and preserves statistics if the difference image is unavailable', async t => {
  const { run, calls } = setup([screen('a'), screen('b')])
  let decodes = 0
  let output = dataUrl
  const changed = []
  useDocument(t, {
    defaultView: { async createImageBitmap() { return { width: 96, height: 96 } } },
    createElement() {
      return {
        getContext() {
          return {
            drawImage() {},
            getImageData() {
              const data = new Uint8ClampedArray(96 * 96 * 4).fill(255)
              if (++decodes % 2 === 0) data[0] = 0
              return { data }
            },
            createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
            putImageData({ data }) { changed.push([...data.subarray(0, 4)]) },
          }
        },
        toDataURL() { return output },
      }
    },
  })
  const args = { url: screen('a').path, screen: 'b', whole: true }
  const result = await run('compare_design', args)
  assert.match(result.text, /像素差异：1\/9216/)
  assert.deepEqual(result.pngs, [{ id: 'difference', base64: png }])
  assert.deepEqual(changed, [[222, 61, 82, 255]])
  assert.deepEqual(calls, [['render', 'b', false], ['render', 'a', false]])
  output = 'data:image/png;base64,AAAA'
  const partial = await run('compare_design', args)
  assert.match(partial.text, /像素差异：1\/9216/)
  assert.match(partial.text, /差异图不可用/)
  assert.equal(partial.pngs, undefined)
})

test('handoff_design and save_frame navigate only, require explicit user confirmation and never claim saved output', async () => {
  const { run, api, calls } = setup(Array.from({ length: 13 }, (_, i) => screen(`p${i}`)))
  const handoff = await run('handoff_design', { batch: 2, dest: `${workspace}/output`, framework: 'react' })
  assert.match(handoff.text, /第 2 批 · 1 屏 · react/)
  assert.match(handoff.text, /画面-p12/)
  assert.match(handoff.text, /手动确认.*未写入/)
  const saved = await run('save_frame', { dir: `${workspace}/shell` })
  assert.match(saved.text, /手动确认.*未保存画框/)
  assert.deepEqual(calls, [['navigate', 'handoff'], ['navigate', 'frames']])
  api.navigate = async () => false
  await assert.rejects(run('save_frame', { dir: workspace }), /未确认/)
  await assert.rejects(run('handoff_design', { batch: 3 }), /没有可交接/)
})

test('unexpected bridge and renderer errors are not exposed to callers', async () => {
  const { run, api } = setup()
  api.context.aicode.invoke = async () => { throw new Error('sensitive-bridge-diagnostic') }
  await assert.rejects(run('extract_design_system', { sources: [`${workspace}/other.html`] }), error => {
    assert.doesNotMatch(error.message, /sensitive-bridge-diagnostic/)
    return /本地设计工具执行失败/.test(error.message)
  })
})
