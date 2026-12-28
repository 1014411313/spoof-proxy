import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import { createOperations } from '../src/browser/operations.mjs'
import { importFrame } from '../src/ui/browser-import-frame.mjs'
import { createFramesPanelLoader } from '../src/ui/frames-panel-loader.mjs'

const scope = { workspace: '/workspace/shop', contextKey: 'shop-1' }
const dir = `${scope.workspace}/外壳`
const source = `${dir}/frame.json`
const library = 'data://design-studio/frames'
const digest = createHash('sha256').update(JSON.stringify(Object.values(scope))).digest('hex')
const target = `${library}/${digest}.json`
const position = { id: 'home', name: '首页', file: 'home.html', slots: { main: '正文' } }
const manifest = { id: 'phone-1', name: '个人外框', desc: '用于试用页', css: ['style.css'], size: [393, 873], frames: [position] }
const previous = { id: 'personal-0', title: '原有画框', size: { width: 320, height: 560 }, positions: ['内容'], preview: '' }
const envelope = (frames = [previous]) => ({ kind: 'aicode-design-studio.frames', version: 1, scope, frames })

class Element {
  constructor(tag, host) {
    this.tag = tag
    this.host = host
    this.children = []
    this.listeners = new Map()
  }
  append(...items) { this.children.push(...items) }
  setAttribute(name, value) { this[name] = value }
  addEventListener(name, fn) { this.listeners.set(name, fn) }
  emit(name, isTrusted = true) { this.listeners.get(name)?.({ isTrusted }) }
  showModal() {
    this.open = true
    this.isConnected = true
    this.host.dialogs.push(this)
    const [, cancel, confirm] = this.children.at(-1).children
    this.host.decide({ dialog: this, cancel, confirm })
  }
  close() { this.open = false; this.emit('close') }
  remove() { this.isConnected = false }
}

function fixture(t) {
  const original = globalThis.document
  t.after(() => {
    if (original === undefined) delete globalThis.document
    else globalThis.document = original
  })
  const controller = new AbortController()
  const dirs = new Set([scope.workspace, dir])
  const files = new Map([[source, JSON.stringify(manifest)], [`${dir}/style.css`, 'body{}'], [`${dir}/home.html`, '<script>throw new Error()</script>']])
  const calls = []
  const state = {
    files, dirs, calls, dialogs: [], links: new Set(), controller, current: scope,
    decide: ({ cancel }) => cancel.emit('click'),
    writes: () => calls.filter(([name]) => name === 'mkdir' || name === 'write'),
    run: (path = dir) => importFrame(path, state.api),
  }
  const dispatch = createOperations({
    context: scope, resolvePath: path => path, assertCurrent: () => true,
    async hostCall(method, { path, content }) {
      const data = files.get(path)
      if (method === 'host.fs.stat') return { exists: dirs.has(path) || files.has(path), isDir: dirs.has(path), size: Buffer.byteLength(data ?? ''), isSymlink: state.links.has(path) }
      if (method === 'host.fs.read') return { content: data }
      if (method === 'host.fs.mkdir') { dirs.add('data://design-studio'); dirs.add(path); return { ok: true } }
      if (method === 'host.fs.write') { files.set(path, content); return { ok: true } }
      throw new Error('意外的宿主请求')
    },
  })
  const fs = {}
  for (const name of ['stat', 'read', 'mkdir', 'write']) {
    fs[name] = async (path, ...args) => {
      const options = args.at(-1)
      calls.push([name, path, options])
      const override = state.override?.(name, path)
      if (override !== undefined) return override
      return dispatch(`fs.${name}`, { ...options, path, ...(name === 'write' ? { content: args[0] } : {}) })
    }
  }
  state.api = { context: { ...scope, aicode: { fs, context: async () => state.current } }, signal: controller.signal }
  state.seed = data => {
    dirs.add('data://design-studio')
    dirs.add(library)
    files.set(target, typeof data === 'string' ? data : JSON.stringify(data))
  }
  globalThis.document = { defaultView: new EventTarget(), createElement: tag => new Element(tag, state), body: new Element('body', state) }
  return state
}

test('无宿主、WebCrypto 或原生确认能力时保留手动路径，不读取目录', async t => {
  const state = fixture(t)
  assert.equal(await importFrame(dir, {}), null)
  const crypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  try {
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: {} })
    assert.equal(await state.run(), null)
  } finally {
    if (crypto) Object.defineProperty(globalThis, 'crypto', crypto)
    else delete globalThis.crypto
  }
  const document = globalThis.document
  globalThis.document = undefined
  assert.equal(await state.run(), null)
  globalThis.document = { ...document, createElement: () => ({}) }
  assert.equal(await state.run(), null)
  assert.deepEqual(state.calls, [])
})

test('拒绝工作区外、隐藏目录、编码路径和路径穿越，不发起宿主读写', async t => {
  const state = fixture(t)
  for (const path of ['../shop', '/workspace/shop2', 'https://other/test', `${dir}/.git`, `${dir}/a/../b`, `${dir}/a\\b`,
    `${dir}/~user`, `${dir}/id_ed25519`, `${dir}/%2f`, `${dir}//a`, `${dir}/a?b`, `${dir}/\u202eabc`]) {
    assert.match((await state.run(path)).text, /工作区/)
  }
  assert.deepEqual(state.calls, [])
})

test('清单格式、保留 ID、尺寸、名称、位置和引用均在弹窗前验证', async t => {
  const state = fixture(t)
  const invalid = ['{', '[]', 'x'.repeat(65_537), ...[
    { id: 'dsh' }, { id: 'BAD' }, { name: '<img onerror=alert(1)>' }, { name: 'abc\u202edef' }, { desc: '长'.repeat(301) },
    { size: [200, 4001] }, { size: ['393', 873] }, { size: [300] }, { frames: [] }, { frames: [position, position] },
    { frames: [{ ...position, slots: {} }] }, { frames: [{ ...position, slots: { main: '正文', 'x y': '' } }] },
    { frames: [{ ...position, file: 'other.js' }] }, { frames: [{ ...position, file: '../h.html' }] },
    { css: 'https://host/x.css' }, { css: ['.hidden.css'] }, { css: ['../page.css'] },
  ].map(item => JSON.stringify({ ...manifest, ...item }))]
  for (const raw of invalid) {
    state.files.set(source, raw)
    assert.match((await state.run()).text, /未写入/)
  }
  assert.equal(state.dialogs.length, 0)
  assert.ok(state.calls.every(([, path]) => path === dir || path === source))
  assert.deepEqual(state.writes(), [])
})

test('拒绝缺失、链接、过大引用、截断读取和伪造字节数', async t => {
  const state = fixture(t)
  const home = `${dir}/home.html`
  state.files.delete(home)
  assert.match((await state.run()).text, /未写入/)
  state.files.set(home, 'x'.repeat(512 * 1024 + 1))
  assert.match((await state.run()).text, /未写入/)
  state.files.set(home, '<main>正文</main>')
  for (const path of [dir, source, home, `${dir}/style.css`]) {
    state.links.add(path)
    assert.match((await state.run()).text, /未写入/)
    state.links.clear()
  }
  for (const result of [{ content: state.files.get(source), truncated: true }, { content: '{}' }]) {
    state.override = name => name === 'read' ? result : undefined
    assert.match((await state.run()).text, /未写入/)
  }
  assert.equal(state.dialogs.length, 0)
  assert.deepEqual(state.writes(), [])
})

test('损坏、异作用域、超量、同名或重号的个人画框库不能被覆盖', async t => {
  const state = fixture(t)
  for (const data of ['not JSON', { ...envelope(), scope: { ...scope, workspace: '/other' } }, { ...envelope(), version: 2 },
    envelope([{}]), envelope([previous, previous]), envelope([{ ...previous, builtIn: true }]), envelope([{ ...previous, title: manifest.name }]),
    envelope([{ ...previous, id: `personal-${manifest.id}` }]), envelope(Array.from({ length: 500 }, (_, i) => ({ ...previous, id: `id-${i}` })))]) {
    state.seed(data)
    assert.match((await state.run()).text, /未写入/)
  }
  assert.equal(state.dialogs.length, 0)
  assert.deepEqual(state.writes(), [])
})

test('默认取消、非用户点击、原生取消和关闭、页面关闭及任务撤销均不写', async t => {
  const state = fixture(t)
  for (const cancel of [({ cancel }) => cancel.emit('click'), ({ dialog }) => dialog.emit('cancel'), ({ dialog }) => dialog.close(),
    () => globalThis.document.defaultView.dispatchEvent(new Event('pagehide')), () => state.controller.abort()]) {
    state.decide = ui => { ui.confirm.emit('click', false); cancel(ui) }
    assert.match((await state.run()).text, /已取消/)
    assert.equal(state.dialogs.at(-1).isConnected, false)
  }
  assert.equal(state.dialogs.length, 5)
  assert.deepEqual(state.writes(), [])
})

test('已核验清单但原生确认框打开失败时不谎报未读取，也不写文件', async t => {
  const state = fixture(t)
  state.decide = () => { throw new Error('dialog unavailable') }
  const result = await state.run()
  assert.match(result.text, /已核验画框目录.*无法打开.*未写入/)
  assert.ok(state.calls.some(([name, path]) => name === 'read' && path === source))
  assert.equal(state.dialogs.at(-1).isConnected, false)
  assert.deepEqual(state.writes(), [])
})

test('同页已有导入时拒绝并行请求，用户取消后旧确认按钮失效', async t => {
  const state = fixture(t)
  let duplicate
  state.decide = ({ confirm, cancel }) => {
    duplicate = state.run()
    cancel.emit('click')
    confirm.emit('click')
  }
  assert.match((await state.run()).text, /已取消/)
  assert.match((await duplicate).text, /正在进行/)
  assert.equal(state.dialogs.length, 1)
  assert.deepEqual(state.writes(), [])
})

test('确认窗 35 秒后失效；45 秒外层时限可终止无响应的宿主读取', async t => {
  const state = fixture(t)
  const timers = new Map()
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => { timers.set(ms, callback); return ms })
  t.mock.method(globalThis, 'clearTimeout', ms => timers.delete(ms))
  state.decide = ({ confirm }) => { timers.get(35_000)(); confirm.emit('click') }
  assert.match((await state.run()).text, /35 秒/)
  assert.equal(timers.size, 0)
  state.override = name => {
    if (name === 'read') { timers.get(45_000)(); return new Promise(() => {}) }
  }
  assert.match((await state.run()).text, /超时/)
  assert.equal(timers.size, 0)
  assert.deepEqual(state.writes(), [])
})

test('确认后复核工作区、原清单、引用和个人画框库；已有数据变化时拒绝保存', async t => {
  const state = fixture(t)
  for (const change of [() => { state.current = { ...scope, contextKey: 'other' } },
    () => state.files.set(source, JSON.stringify({ ...manifest, name: '未确认的其他画框' })),
    () => state.files.delete(`${dir}/style.css`), () => state.seed(envelope([])), () => state.controller.abort()]) {
    state.current = scope
    state.files.set(source, JSON.stringify(manifest))
    state.files.set(`${dir}/style.css`, 'body{}')
    state.seed(envelope())
    state.decide = ({ confirm }) => { confirm.emit('click'); change() }
    assert.match((await state.run()).text, /未写入/)
  }
  assert.equal(state.dialogs.length, 5)
  assert.deepEqual(state.writes(), [])
})

test('已确认但保存前取消，不继续请求写入', async t => {
  const state = fixture(t)
  state.decide = ({ confirm }) => confirm.emit('click')
  state.override = name => { if (name === 'mkdir') state.controller.abort() }
  assert.match((await state.run()).text, /未写入/)
  assert.deepEqual(state.writes().map(([name]) => name), ['mkdir'])
})

test('保存被拒绝、回读不一致或写入中断时均不宣称成功，也不复述宿主错误', async t => {
  const state = fixture(t)
  state.decide = ({ confirm }) => confirm.emit('click')
  for (const effect of [() => ({ ok: false }), () => ({ ok: true }), () => { throw new Error('private bridge detail') }, () => state.controller.abort()]) {
    state.override = name => name === 'write' ? effect() : undefined
    const result = await state.run()
    assert.equal(result.saved, undefined)
    assert.match(result.text, /无法核实/)
    assert.doesNotMatch(result.text, /private bridge detail|未写入/)
  }
})

test('真实桥操作协议：首次确认只新建私有库，重复点击只写一次，不读取或保存外壳代码', async t => {
  const state = fixture(t)
  state.files.set(source, `\ufeff${JSON.stringify({ ...manifest, css: 'style.css', html: '<script>unsafe()</script>', preview: 'untrusted' })}`)
  let before
  state.decide = ({ confirm, cancel, dialog }) => {
    before = { writes: state.writes(), focus: cancel.autofocus, title: dialog['aria-label'] }
    confirm.emit('click')
    confirm.emit('click')
  }
  const result = await state.run()
  assert.equal(result.saved, true)
  assert.match(result.text, /仅导入画框信息/)
  assert.deepEqual(before, { writes: [], focus: true, title: '导入个人画框' })
  assert.deepEqual(state.writes().map(([name, path]) => [name, path]), [['mkdir', library], ['write', target]])
  assert.ok(state.calls.every(([, , opts]) => opts.contextKey === scope.contextKey))
  assert.deepEqual(state.calls.filter(([name]) => name === 'read').map(([, path]) => path), [source, source, target])
  assert.deepEqual(JSON.parse(state.files.get(target)), envelope([{
    id: 'personal-phone-1', title: manifest.name, name: manifest.name, description: manifest.desc, positions: ['首页'],
    width: 393, height: 873, size: { width: 393, height: 873 }, version: '本机导入',
  }]))
})

test('追加保留原记录，现有画框面板可读回导入数据；再导入不覆盖', async t => {
  const state = fixture(t)
  state.seed(envelope())
  state.decide = ({ confirm }) => confirm.emit('click')
  assert.equal((await state.run()).saved, true)
  assert.deepEqual(JSON.parse(state.files.get(target)).frames[0], previous)
  let panel
  const loader = await createFramesPanelLoader({
    loadModule: async () => ({ mount(_, api) { panel = api } }), loadBundledFrames: () => ({ frames: [] }),
  })()
  const dispose = loader.mount({}, state.api.context)
  t.after(dispose)
  const { frames, storageError } = await panel.loadFrames()
  assert.equal(storageError, '')
  assert.deepEqual(frames.map(item => item.title), ['原有画框', manifest.name])
  assert.equal(frames[1].type, 'phone')
  assert.deepEqual(frames[1].positions, ['首页'])
  assert.match((await state.run()).text, /不.*覆盖/)
  assert.deepEqual(state.writes().map(([name, path]) => [name, path]), [['write', target]])
})
