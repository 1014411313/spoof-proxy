import assert from 'node:assert/strict'
import test from 'node:test'
import { createProperties } from '../src/ui/studio-properties.mjs'
import { FIELD_GROUPS, choices, colorHex, fieldLabel, fieldValue } from '../src/ui/studio-property-fields.mjs'
import {
  currentPath, fileSize, inspect, locksUnchanged, previewSize, validSelector, validText,
} from '../src/ui/studio-property-source.mjs'

const original = '<p>初始</p>'
const changed = '<p>修改后</p>'
const url = '/workspace/layout.html'

function setup(t) {
  const state = { workspace: '/workspace', contextKey: 'active', sessionId: 'chat', source: { url }, html: original }
  const events = { reads: [], writes: [], notices: [], refresh: 0 }
  const file = { raw: original }
  const api = {
    state: () => state,
    notice: value => events.notices.push(value),
    async save(path, before, content) {
      events.writes.push({ path, before, content })
      if (file.raw !== before) return { ok: false, conflict: true }
      file.raw = content
      return { ok: true }
    },
    async refresh() { events.refresh++; state.html = file.raw; return true },
  }
  const fs = { async read(path, options) {
    events.reads.push({ path, options })
    const content = file.raw
    return { content, size: Buffer.byteLength(content) }
  } }
  const props = createProperties(api)
  const globals = { window: globalThis.window, document: globalThis.document }
  globalThis.window = { aicode: { fs } }
  globalThis.document = {}
  t.after(() => {
    props.destroy()
    for (const [name, value] of Object.entries(globals)) {
      if (value === undefined) delete globalThis[name]
      else globalThis[name] = value
    }
  })
  async function change(raw = changed) {
    const ticket = await props.beforeAI()
    file.raw = state.html = raw
    return props.afterAI(ticket)
  }
  return { props, state, fs, file, events, api, change }
}

test('字段不重名，缩写、数值、枚举、颜色及间距按属性规范化', () => {
  const fields = FIELD_GROUPS.flatMap(([, values]) => values)
  assert.equal(new Set(fields.map(([name]) => name)).size, fields.length)
  for (const [key, label, type] of fields) {
    assert.equal(fieldLabel(key), label)
    for (const [value] of choices(type) || []) assert.equal(fieldValue(key, value), value)
  }
  for (const [key, value, result] of [
    ['width', ' 316 ', '316px'], ['padding', '8 15% 0 10', '8px 15% 0px 10px'], ['margin', '-2 auto', '-2px auto'],
    ['line-height', '1.5', '1.5'], ['opacity', '.4', '.4'], ['letter-spacing', '-1', '-1px'], ['color', '#eee8', '#eee8'],
    ['box-shadow', '0 3px 5px #0122', '0 3px 5px #0122'], ['font-family', '微软雅黑, sans-serif', '微软雅黑, sans-serif'],
  ]) assert.equal(fieldValue(key, value), result)
  assert.equal(colorHex('rgb(0, 50, 255)'), '#0032ff')
  assert.equal(colorHex('#f00'), '#ff0000')
  assert.equal(colorHex('rgb(0, 999, 255)'), '')
})

test('拒绝越界样式、任意 CSS、模板代码与过长文本，允许普通文字及表情', () => {
  for (const [name, value] of [
    ['bogus', '20'], ['color', 'red; position:fixed'], ['opacity', '1.1'], ['height', '40000'], ['padding', '-12 1'],
    ['font-size', 'calc(1% + 2px)'], ['border-radius', '1 2 3 4 5'], ['display', 'table'], ['background-color', 'url(x)'],
    ['font-family', 'a'.repeat(129)], ['fill', 'var(--test)'], ['box-shadow', 'url(x)'], ['position', 'fixed'],
  ]) assert.equal(fieldValue(name, value), '')
  for (const text of ['{{ x }}', '<%=fail%>', '${expr}', 'a'.repeat(2049), 'a\0b', '\ud800', null]) assert.equal(validText(text), false)
  assert.equal(validText('文字<标记> & "\n\u{1f600}'), true)
})

test('只接受当前项目的绝对 HTML 路径、受限选择器和有限 UTF-8 内容', () => {
  const current = path => currentPath({ source: { url: path }, workspace: '/workspace' })
  assert.equal(current(url), url)
  assert.equal(current('/workspace/项目/a.HTM'), '/workspace/项目/a.HTM')
  for (const path of ['/else/a.html', '/workspace2/a.html', '/workspace/../x.html', '/workspace/./f.html', '/workspace/x\\y.html', '/workspace/a.php', '/workspace/a?b.html', '/workspace/%2e/x.html', 'a.html']) assert.equal(current(path), '')
  assert.equal(validSelector('body > div:nth-of-type(2) > p.card.title'), true)
  for (const selector of ['*', '#a, #b', '#a\n', 'p:first-child', '>p', 'p > '.repeat(25) + 'p', '[name=x]', 'p + div']) assert.equal(validSelector(selector), false)
  assert.equal(fileSize('a'.repeat(524288)), 524288)
  assert.throws(() => fileSize('页'.repeat(174763)), /512 KiB/)
  assert.throws(() => fileSize('  '), /有效/)
  assert.equal(previewSize('页'.repeat(700000)), 0)
  assert.equal(locksUnchanged({}, [{ selector: '#a' }], original, changed), false)
  assert.throws(() => inspect({}, original, original, [{ selector: 'p' }], []), /隔离解析/)
})

test('AI 前后快照不向外暴露源码、仅消费一次，撤销和重做均带预期原文', async t => {
  const { props, state, file, events } = setup(t)
  const ticket = await props.beforeAI()
  assert.equal(JSON.stringify(ticket), '{}')
  assert.deepEqual(events.reads, [{ path: url, options: { contextKey: 'active', encoding: 'utf8', maxBytes: 524288 } }])
  state.html = file.raw = changed
  assert.equal(await props.afterAI(ticket), true)
  assert.equal(await props.afterAI(ticket), false)
  assert.equal(await props.afterAI({}), false)
  assert.equal(events.writes.length, 0)
  assert.equal(await props.undo(), true)
  assert.equal(file.raw, original)
  assert.equal(await props.undo(), false)
  assert.equal(await props.redo(), true)
  assert.equal(file.raw, changed)
  assert.equal(await props.redo(), false)
  assert.deepEqual(events.writes, [{ path: url, before: changed, content: original }, { path: url, before: original, content: changed }])
  assert.equal(events.refresh, 2)
  assert.equal(props.dirty(), false)
})

test('相同原文不生成空版本；外部更改时拒绝覆盖，冲突不移动历史游标', async t => {
  const { props, change, file, events } = setup(t)
  assert.equal(await change(original), false)
  assert.equal(await props.undo(), false)
  await change()
  file.raw = '<p>外部修改</p>'
  assert.equal(await props.undo(), false)
  assert.match(events.notices.at(-1), /未覆盖/)
  assert.equal(file.raw, '<p>外部修改</p>')
  assert.equal(events.refresh, 0)
  file.raw = changed
  assert.equal(await props.undo(), true)
  await change('<p>新分支</p>')
  assert.equal(await props.redo(), false)
  assert.equal(await props.undo(), true)
  assert.equal(file.raw, original)
})

test('会话、页面、工作区与上下文相互隔离，迟到消息不跨页加入历史', async t => {
  const { props, state, change, events } = setup(t)
  await change()
  for (const [key, value] of [['source', { url: '/workspace/b.html' }], ['workspace', '/other'], ['sessionId', 'new'], ['contextKey', 'new']]) {
    const previous = state[key]
    const ticket = await props.beforeAI()
    state[key] = value
    assert.equal(await props.afterAI(ticket), false)
    assert.equal(await props.undo(), false)
    state[key] = previous
    assert.equal(await props.afterAI(ticket), false)
  }
  assert.equal(events.writes.length, 0)
  assert.equal(await props.undo(), true)
  props.destroy()
  assert.equal(await props.redo(), false)
})

test('保存互斥；确认成功后刷新失败不会丢掉当前版本或重复写入', async t => {
  const { props, events, api, change } = setup(t)
  await change()
  const save = api.save
  let finish
  api.save = (...args) => new Promise(resolve => { finish = () => resolve(save(...args)) })
  api.refresh = () => { throw Error('host secret') }
  const undo = props.undo()
  assert.equal(props.dirty(), true)
  assert.equal(await props.undo(), false)
  assert.equal(await props.beforeAI(), null)
  finish()
  assert.equal(await undo, true)
  assert.equal(props.dirty(), false)
  assert.equal(events.writes.length, 1)
  assert.match(events.notices.at(-1), /已保存，画布刷新失败/)
  api.save = save
  assert.equal(await props.redo(), true)
  assert.ok(events.notices.every(value => !value.includes('host secret')))
})

test('丢弃不完整读取、越限文件、过期会话与无效位图，不触发写入', async t => {
  const { props, events, fs, state } = setup(t)
  fs.read = async () => ({ content: original, size: 0 })
  assert.equal(await props.beforeAI(), null)
  fs.read = async () => '页'.repeat(174763)
  assert.equal(await props.beforeAI(), null)
  fs.read = async () => { state.sessionId = 'changed'; return original }
  assert.equal(await props.beforeAI(), null)
  props.replace('data:image/svg+xml;base64,SGVsbG8=')
  assert.match(events.notices.at(-1), /安全位图/)
  assert.equal(events.writes.length, 0)
})

test('历史按总字节与数量淘汰最早快照，撤销不会越过保留边界', async t => {
  const { props, change, file } = setup(t)
  for (let i = 1; i <= 15; i++) assert.equal(await change(`<p>${i}</p>`), true)
  for (let i = 0; i < 12; i++) assert.equal(await props.undo(), true)
  assert.equal(await props.undo(), false)
  assert.equal(file.raw, '<p>3</p>')
  for (let i = 1; i <= 8; i++) assert.equal(await change(`${i}${'x'.repeat(500000)}`), true)
  for (let i = 0; i < 4; i++) assert.equal(await props.undo(), true)
  assert.equal(await props.undo(), false)
  assert.equal(file.raw[0], '4')
})
