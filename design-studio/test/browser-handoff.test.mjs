import assert from 'node:assert/strict'
import test from 'node:test'
import { packageWorkspacePreview } from '../src/preview-runtime/index.mjs'
import { offerHandoff } from '../src/ui/browser-handoff.mjs'
import { withPreviewState } from '../src/ui/mock-preview.mjs'

const workspace = '/workspace/design'
const png = {
  mime: 'image/png',
  bytes: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAAAjklEQVR42u3QMQ0AAAgDsMlBAB6xjQNOriZV0FQPhygQJEiQIEGCBAlCkCBBggQJEiQIQYIECRIkSJAgBAkSJEiQIEGCBCFIkCBBggQJEoQgQYIECRIkSBCCBAkSJEiQIEGCECRIkCBBggQJQpAgQYIECRIkCEGCBAkSJEiQIEEIEiRIkCBBggQhSJCgPwuwBO3SBITTUwAAAABJRU5ErkJggg==', 'base64'),
}
const { srcdoc } = await packageWorkspacePreview({
  root: workspace, entry: 'home.html', requestId: 'handoff-test',
  html: '<html><head><meta name="dsh-states" content="done:完成,empty:空白"></head><body>本地内容<script>window.forbidden = 1</script></body></html>',
})
const settled = () => new Promise(resolve => setImmediate(resolve))

class Element {
  constructor(tag) { this.tag = tag }
  children = []
  listeners = new Map()
  addEventListener(name, listener) { this.listeners.set(name, listener) }
  dispatchEvent(event) { this.listeners.get(event.type)?.(event) }
  get isConnected() { return this.tag === 'body' || !!this.parent?.children.includes(this) && this.parent.isConnected }
  append(...nodes) {
    this.children.push(...nodes)
    for (const child of nodes) child.parent = this
  }
  setAttribute(name, value) { this[name] = value }
  hasAttribute(name) { return Object.hasOwn(this, name) }
  removeAttribute(name) { delete this[name] }
  focus() { this.focused = true }
  showModal() { this.open = true }
  close() { this.open = false; this.dispatchEvent(new Event('close')) }
  click(isTrusted = true) { if (!this.disabled) this.dispatchEvent({ type: 'click', isTrusted }) }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this) }
  all() { return [this, ...this.children.flatMap(child => child.all())] }
}

function setup(t, count = 2) {
  const body = new Element('body')
  const document = { body, createElement: tag => new Element(tag), defaultView: new EventTarget(), querySelector: () => body.children[0] }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  const controller = new AbortController()
  t.after(() => {
    controller.abort()
    if (previous) Object.defineProperty(globalThis, 'document', previous)
    else delete globalThis.document
  })
  const calls = [], files = new Map(), saved = []
  const screens = Array.from({ length: count }, (_, i) => ({
    id: `screen-${i}`, title: `屏幕 ${i}`, html: srcdoc, path: `${workspace}/page-${i}.html`, width: 96, height: 96, loaded: true,
  }))
  const fs = {
    async stat(path) { calls.push(['stat', path]); return { exists: files.has(path), isDir: false } },
    async mkdir(path) { calls.push(['mkdir', path]) },
    async write() { throw new Error('unexpected text write') },
    async writeBinary(path, data, scope) { calls.push(['writeBinary', path, scope]); files.set(path, Buffer.from(data, 'base64')) },
    async rename(from, to) { calls.push(['rename', from, to]); files.set(to, files.get(from)); files.delete(from) },
    async delete(path) { calls.push(['delete', path]); files.delete(path) },
  }
  const scope = { workspace, contextKey: 'scope', visible: true }
  const context = {
    ...scope, aicode: { fs, context: () => scope },
    registerSystemBackHandler(handler) { this.back = handler; return () => { this.back = null } },
    getExportScreens: () => screens,
    onExportSaved: result => saved.push(result),
  }
  const api = { context, signal: controller.signal }
  const render = async (screen, size, { signal }) => { calls.push(['render', screen.id, size, signal.aborted]); return png }
  const run = (overrides = {}) => offerHandoff({
    api, args: { framework: 'vue', batch: 2 }, dest: '未指定', selected: screens,
    lines: ['说明', ...screens.map(item => `- ${item.title} · ${item.path}`)], render, ...overrides,
  })
  async function prompt(overrides) {
    const result = run(overrides)
    await settled()
    const [dialog] = body.children
    assert.equal(dialog?.open, true)
    const all = dialog.all()
    const [cancel, confirm] = all.filter(node => node.tag === 'button')
    const input = all.find(node => node.tag === 'input')
    return { result, dialog, all, cancel, confirm, input }
  }
  return { document, body, calls, files, saved, screens, controller, context, fs, scope, prompt, run }
}

function unpack(bytes) {
  const files = new Map()
  let start = 0
  while (bytes.readUInt32LE(start) === 0x04034b50) {
    assert.equal(bytes.readUInt16LE(start + 8), 0)
    const length = bytes.readUInt32LE(start + 18)
    const nameLength = bytes.readUInt16LE(start + 26)
    const data = start + 30 + nameLength + bytes.readUInt16LE(start + 28)
    const path = bytes.toString('utf8', start + 30, start + 30 + nameLength)
    assert.equal(files.has(path), false)
    files.set(path, bytes.subarray(data, data + length))
    start = data + length
  }
  assert.equal(bytes.readUInt32LE(start), 0x02014b50)
  assert.equal(bytes.readUInt32LE(bytes.length - 22), 0x06054b50)
  assert.equal(bytes.readUInt16LE(bytes.length - 12), files.size)
  assert.ok(bytes.length <= 1024 * 1024)
  return { files, manifest: JSON.parse(files.get('handoff/manifest.json')) }
}

test('12 screens are saved in one ZIP only after explicit confirmation, with numbered safe HTML and real PNG bytes', async t => {
  const fx = setup(t, 12)
  fx.screens[0].title = '<img src=x onerror=oops()>'
  const dest = `${workspace}/交接/批次二`
  const { result, all, confirm, input } = await fx.prompt({ dest })
  assert.equal(all.filter(node => node.tag === 'li').length, 12)
  assert.ok(all.some(node => node.textContent.includes(dest)))
  assert.ok(all.some(node => node.textContent.includes(fx.screens[0].title)))
  assert.ok(all.some(node => node.textContent.includes('vue')))
  assert.equal(all.some(node => node.tag === 'img'), false)
  assert.deepEqual(fx.calls, [])
  input.value = '交接文件-2.zip'
  confirm.click()
  confirm.click()
  assert.equal(input.disabled, true)
  assert.equal(confirm.disabled, true)
  const { text } = await result
  const path = `${dest}/交接文件-2.zip`
  assert.match(text, /已保存.*12\/12.*未生成实现代码/)
  assert.ok(text.includes(path))
  assert.equal(fx.files.size, 1)
  const zip = fx.files.get(path)
  assert.deepEqual(fx.saved, [{ path, status: 'saved', bytes: zip.length, mediaType: 'application/zip' }])
  assert.equal(fx.calls.filter(([name]) => name === 'writeBinary').length, 1)
  const [, temporary, scope] = fx.calls.find(([name]) => name === 'writeBinary')
  assert.ok(temporary.startsWith(`${path}.aicode-tmp-`))
  assert.deepEqual(scope, { contextKey: 'scope' })
  assert.deepEqual(fx.calls.find(([name]) => name === 'rename'), ['rename', temporary, path])
  const { files, manifest } = unpack(zip)
  assert.equal(files.size, 25)
  assert.equal(manifest.destination, dest)
  assert.equal(manifest.frameworkTarget, 'vue')
  assert.equal(manifest.batch, 2)
  assert.deepEqual(manifest.screenshots, { included: 12, omitted: [] })
  for (const [i, screen] of manifest.screens.entries()) {
    const number = String(i + 1).padStart(4, '0')
    assert.equal(screen.snapshot, `screens/screen-${number}.html`)
    assert.equal(screen.screenshot, `screenshots/screen-${number}.png`)
    assert.deepEqual(files.get(screen.screenshot), png.bytes)
    assert.equal(screen.path, fx.screens[i].path)
    assert.deepEqual(fx.calls[i], ['render', fx.screens[i].id, { width: 96, height: 96 }, false])
    const html = files.get(screen.snapshot).toString()
    assert.match(html, /本地内容/)
    assert.match(html, /sandbox=""/)
    assert.match(html, /script-src &#39;none&#39;/)
    assert.doesNotMatch(html, /<script|<img src=x|window.forbidden|__AICODE_PREVIEW_CONFIG__|data-aicode-preview-bridge/)
  }
  assert.equal(fx.context.back, null)
  assert.deepEqual(fx.body.children, [])
})

test('default directory, repeated states and partial screenshot omissions remain explicit and ordered', async t => {
  const fx = setup(t, 1)
  const base = fx.screens[0]
  const refs = ['done', 'empty']
  const selected = refs.map(state => ({ ...base, title: `${base.title}?state=${state}`, html: withPreviewState(base.html, state), loaded: false }))
  const { result, confirm, input } = await fx.prompt({
    selected, args: { screens: refs.map(state => `${base.id}?state=${state}`) }, lines: selected.map(screen => screen.title),
    render: async screen => { if (screen.title.endsWith('done')) throw new Error('not public'); return png },
  })
  confirm.click()
  const { text } = await result
  assert.match(text, /1\/2 张 PNG.*第 1 屏（无法生成有效 PNG）/)
  assert.doesNotMatch(text, /not public/)
  const { files, manifest } = unpack(fx.files.get(`${workspace}/handoff/${input.value}`))
  assert.deepEqual(manifest.screens.map(s => s.state), refs)
  assert.equal(manifest.screens[0].screenshot, null)
  assert.deepEqual(files.get('screenshots/screen-0002.png'), png.bytes)
  for (const screen of manifest.screens) assert.ok(files.get(screen.snapshot).toString().includes(screen.state))
  assert.equal(files.size, 4)
})

test('synthetic, hidden and detached confirmations do not start rendering or writing', async t => {
  const fx = setup(t)
  const { dialog, confirm, cancel, result } = await fx.prompt()
  confirm.click(false)
  fx.document.hidden = true
  confirm.click()
  fx.document.hidden = false
  dialog.remove()
  confirm.click()
  await settled()
  assert.notEqual(confirm.disabled, true)
  assert.deepEqual(fx.calls, [])
  fx.body.append(dialog)
  cancel.click()
  assert.match((await result).text, /已取消.*未写入/)
  assert.deepEqual(fx.files.size, 0)
})

test('correcting a missing extension restores the hint on input without confirming or extending the deadline', async t => {
  const fx = setup(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { result, all, confirm, input } = await fx.prompt()
  const status = all.find(node => node.id === input['aria-describedby'])
  const hint = status.textContent
  assert.match(hint, /秒内确认，取消或超时不保存/)
  input.value = '交接文件'
  confirm.click()
  assert.equal(input['aria-invalid'], 'true')
  assert.equal(status.className, 'handoff-error')
  assert.match(status.textContent, /\.zip/)
  now += 30_000
  input.value += '.zi'
  input.dispatchEvent(new Event('input'))
  assert.equal(input['aria-invalid'], 'true')
  assert.equal(status.className, 'handoff-error')
  input.value += 'p'
  input.dispatchEvent(new Event('input'))
  assert.equal(input['aria-invalid'], undefined)
  assert.equal(status.className, 'handoff-status')
  assert.equal(status.textContent, hint)
  assert.notEqual(confirm.disabled, true)
  await settled()
  assert.deepEqual(fx.calls, [])
  now += 5_001
  confirm.click()
  assert.match((await result).text, /超时.*未写入/)
  assert.deepEqual(fx.calls, [])
})

test('unsafe filenames stay editable without filesystem or render operations, corrected name works at workspace root', async t => {
  const fx = setup(t)
  const { result, confirm, input } = await fx.prompt({ dest: workspace })
  for (const bad of ['../bad.zip', 'bad/child.zip', 'bad\\child.zip', 'bad%2fchild.zip', 'bad.html', 'a..zip', 'x\n.zip', '.hidden.zip', '过'.repeat(70) + '.zip']) {
    input.value = bad
    confirm.click()
    assert.equal(input['aria-invalid'], 'true')
    assert.equal(input.focused, true)
    assert.notEqual(confirm.disabled, true)
    assert.deepEqual(fx.calls, [])
  }
  input.value = '正确的文件名.zip'
  confirm.click()
  assert.equal(input['aria-invalid'], undefined)
  assert.match((await result).text, /已保存/)
  assert.ok(fx.files.has(`${workspace}/正确的文件名.zip`))
})

test('missing write capability or modal support falls back; unsafe destinations, empty, extra or stale screens fail closed', async t => {
  const fx = setup(t)
  for (const dest of ['/other', `${workspace}2/out`, `${workspace}/../out`, `${workspace}/.hidden`, `${workspace}/a%2fb`, `${workspace}/a\\b`, `${workspace}/a?b`]) {
    assert.match((await fx.run({ dest })).text, /未写入/)
  }
  for (const selected of [[], Array(13).fill(fx.screens[0]), [{ ...fx.screens[0], html: 'changed' }]]) {
    assert.match((await fx.run({ selected })).text, /未写入/)
  }
  const create = fx.document.createElement
  fx.document.createElement = tag => ({ ...create(tag) })
  assert.equal(await fx.run(), null)
  fx.document.createElement = create
  delete fx.fs.writeBinary
  assert.equal(await fx.run(), null)
  assert.deepEqual(fx.calls, [])
  assert.deepEqual(fx.body.children, [])
})

test('cancel, system back, Escape, pagehide and upstream abort dismiss once and prevent any write or late confirmation', async t => {
  const fx = setup(t)
  for (const cancel of [ui => ui.cancel.click(), () => assert.equal(fx.context.back(), true), ui => ui.dialog.dispatchEvent(new Event('cancel')),
    ui => ui.dialog.close(), () => fx.document.defaultView.dispatchEvent(new Event('pagehide')), () => fx.controller.abort()]) {
    const ui = await fx.prompt()
    assert.match((await fx.run()).text, /已有交接请求/)
    cancel(ui)
    assert.match((await ui.result).text, /取消.*未写入/)
    ui.confirm.click()
    assert.deepEqual(fx.calls, [])
    assert.deepEqual(fx.body.children, [])
    assert.equal(fx.context.back, null)
  }
  assert.match((await fx.run()).text, /取消/)
})

test('stale selection after confirmation or rendering, changed scope and name collision cannot overwrite files', async t => {
  const fx = setup(t)
  const first = await fx.prompt()
  fx.screens[0].html += ' '
  first.confirm.click()
  assert.match((await first.result).text, /已变化/)
  assert.deepEqual(fx.calls, [])
  const second = await fx.prompt({ render: async () => { fx.screens[0].width++; return png } })
  second.confirm.click()
  assert.match((await second.result).text, /已变化/)
  assert.deepEqual(fx.calls, [])
  const third = await fx.prompt()
  fx.scope.contextKey = 'new-scope'
  third.confirm.click()
  assert.match((await third.result).text, /上下文已变化/)
  fx.scope.contextKey = 'scope'
  const last = await fx.prompt()
  const path = `${workspace}/handoff/${last.input.value}`
  fx.files.set(path, 'original')
  last.confirm.click()
  assert.match((await last.result).text, /拒绝覆盖/)
  assert.equal(fx.files.get(path), 'original')
  assert.equal(fx.calls.some(([name]) => name === 'writeBinary' || name === 'rename'), false)
  assert.deepEqual(fx.saved, [])
})

test('writer errors withhold host diagnostics, distinguish cleanup failures and never claim an unverified save', async t => {
  const fx = setup(t)
  const rename = fx.fs.rename
  const stat = fx.fs.stat
  fx.fs.rename = async () => { throw new Error('internal detail from host') }
  const failed = await fx.prompt()
  failed.confirm.click()
  const { text } = await failed.result
  assert.match(text, /保存未成功确认.*检查目标目录/)
  assert.doesNotMatch(text, /internal detail|已保存/)
  assert.equal(fx.files.size, 0)
  fx.fs.delete = async () => { throw new Error('internal cleanup detail') }
  const leftover = await fx.prompt()
  leftover.confirm.click()
  const warning = await leftover.result
  assert.match(warning.text, /临时文件可能残留/)
  assert.doesNotMatch(warning.text, /internal|aicode-tmp|已保存/)
  assert.equal(fx.files.size, 1)
  fx.fs.rename = async (...args) => {
    await rename(...args)
    fx.fs.stat = async path => path === args[1] ? { exists: false } : stat(path)
  }
  const uncertain = await fx.prompt()
  uncertain.input.value = 'final.zip'
  uncertain.confirm.click()
  const report = await uncertain.result
  assert.match(report.text, /已重命名.*未确认最终状态/)
  assert.doesNotMatch(report.text, /未写入|已保存/)
  assert.ok(fx.files.has(`${workspace}/handoff/final.zip`))
  assert.deepEqual(fx.saved, [])
  assert.deepEqual(fx.body.children, [])
})

test('oversized or invalid images are skipped, including ZIP overhead; oversized HTML aborts the entire export', async t => {
  const fx = setup(t, 3)
  const padded = size => ({ ...png, bytes: Buffer.concat([png.bytes, Buffer.alloc(size - png.bytes.length)]) })
  const outputs = [padded(1024 * 1024), { ...png, bytes: new Uint8Array(50) }, png]
  const ui = await fx.prompt({ render: () => outputs.shift() })
  ui.confirm.click()
  assert.match((await ui.result).text, /1\/3 张 PNG.*超过 1 MiB.*无法生成有效 PNG/)
  const { manifest, files } = unpack(fx.files.get(`${workspace}/handoff/${ui.input.value}`))
  assert.equal(files.size, 5)
  const htmlSize = manifest.screens.reduce((sum, screen) => sum + files.get(screen.snapshot).length, 0)
  const budget = await fx.prompt({ render: () => padded(1024 * 1024 - htmlSize) })
  budget.input.value = 'budget.zip'
  budget.confirm.click()
  assert.match((await budget.result).text, /0\/3 张 PNG.*超过 1 MiB/)
  assert.equal(unpack(fx.files.get(`${workspace}/handoff/budget.zip`)).files.size, 4)
  fx.calls.length = 0
  for (const screen of fx.screens) screen.html = screen.html.replace('本地内容', 'x'.repeat(360000))
  const oversized = await fx.prompt()
  oversized.confirm.click()
  assert.match((await oversized.result).text, /超过 1 MiB.*未写入/)
  assert.deepEqual(fx.calls, [])
})

test('timeout before confirmation rejects late clicks, while exhausted screenshot time saves HTML and reports each omission', async t => {
  const fx = setup(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const late = await fx.prompt()
  now += 35_001
  late.confirm.click()
  assert.match((await late.result).text, /超时.*未写入/)
  assert.deepEqual(fx.calls, [])
  const ui = await fx.prompt({ render: () => { now += 40_001; return png } })
  ui.confirm.click()
  assert.match((await ui.result).text, /0\/2 张 PNG.*第 1 屏（截图时间不足）.*第 2 屏（截图时间不足）/)
  assert.equal(fx.files.size, 1)
})

test('abort interrupts a hung renderer and leaves no writer operations or modal behind', async t => {
  const fx = setup(t)
  let rendering
  const ui = await fx.prompt({ render: (screen, size, api) => { rendering = api.signal; return new Promise(() => {}) } })
  ui.confirm.click()
  await settled()
  assert.equal(rendering.aborted, false)
  fx.controller.abort()
  assert.match((await ui.result).text, /已取消.*未写入/)
  assert.equal(rendering.aborted, true)
  assert.deepEqual(fx.calls, [])
  assert.deepEqual(fx.body.children, [])
})

test('abort during binary write does not claim success or a guaranteed no-op, and the temporary file is cleaned up', async t => {
  const fx = setup(t)
  const write = fx.fs.writeBinary
  fx.fs.writeBinary = async (...args) => { await write(...args); fx.controller.abort() }
  const ui = await fx.prompt()
  ui.confirm.click()
  assert.match((await ui.result).text, /未确认保存结果/)
  await settled()
  assert.equal(fx.calls.some(([name]) => name === 'rename'), false)
  assert.equal(fx.calls.some(([name]) => name === 'delete'), true)
  assert.equal(fx.files.size, 0)
  assert.deepEqual(fx.saved, [])
})
