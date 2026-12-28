import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createChanges } from '../src/browser/changes.mjs'

const workspace = '/workspace/design'
const page = `${workspace}/pages/home.html`
const digest = 'b'.repeat(64)
const privatePath = kind => `data://design-studio/${kind}/${digest}.json`
const output = JSON.parse(readFileSync(new URL('../schemas/agent/read_design_changes.output.json', import.meta.url))).properties.result

function save(changes, index, path = page) {
  changes.record(path, 'fs.rename', { to: `${workspace}/out/${index}.html` })
}

function checkResult(result) {
  for (const field of output.required) assert.ok(Object.hasOwn(result, field))
  for (const field of Object.keys(result)) assert.ok(Object.hasOwn(output.properties, field))
  assert.equal(typeof result.more, 'boolean')
  assert.ok(Array.isArray(result.entries) && result.entries.length <= output.properties.entries.maxItems)
  for (const entry of result.entries) {
    assert.deepEqual(Object.keys(entry).sort(), [...output.properties.entries.items.required].sort())
    assert.ok(Number.isInteger(entry.seq) && entry.seq >= 1)
    for (const key of ['kind', 'label', 'scope', 'root']) assert.equal(typeof entry[key], 'string')
    for (const key of ['pageKeys', 'files', 'settingsFiles']) assert.ok(Array.isArray(entry[key]) && entry[key].every(value => typeof value === 'string'))
    assert.deepEqual(entry.expectedHashes, {})
    assert.equal(typeof entry.settings, 'boolean')
    assert.ok(Number.isFinite(entry.at) && entry.at > 0)
  }
}

test('同页标识保持稳定，不同页面及服务隔离；只接收工作区内绝对 HTML 路径', () => {
  const changes = createChanges({ workspace: `${workspace}/` })
  const other = `${workspace}/other/home.htm`
  const targetKey = changes.key(page)
  assert.equal(changes.key(page), targetKey)
  assert.notEqual(changes.key(other), targetKey)
  assert.doesNotMatch(targetKey, /workspace|pages|home|\//u)
  save(changes, 1, other)
  assert.deepEqual(changes.read({ targetKey }), { entries: [], more: false })
  assert.deepEqual(changes.read({ targetKey: changes.key(other) }).entries[0].pageKeys, ['other/home.htm'])
  const next = createChanges({ workspace })
  assert.notEqual(next.key(page), targetKey)
  assert.throws(() => next.read({ targetKey }), /标识/u)
  for (const path of [null, 'index.html', `${workspace}2/home.html`, `${workspace}/../home.html`, `${workspace}/%2e/index.html`,
    `${workspace}/.env/key.html`, `${workspace}/home.html?token=test`, `${workspace}/home.css`]) assert.throws(() => changes.key(path), /页面/u)
  for (const root of [undefined, 'relative', '/workspace/../design', '/workspace//design']) assert.throws(() => createChanges({ workspace: root }), /工作区/u)
})

test('仅记录最终文件相对路径及五类私有 JSON 摘要，输出符合 result 内层契约', () => {
  const changes = createChanges({ workspace })
  const args = {
    get content() { assert.fail('不得读取正文') },
    get from() { assert.fail('不得读取临时文件路径') },
    contextKey: 'internal-scope', base64: 'private-image',
  }
  for (const to of [`${workspace}/out/导出.html`, 'refs/图片.webp', '报告.pdf', '原型.zip', '演示.pptx', '截图.png']) {
    args.to = to
    changes.record(page, 'fs.rename', args)
  }
  const kinds = ['mock-data', 'frames', 'page-settings', 'version-history', 'page-notes']
  for (const kind of kinds) {
    args.path = privatePath(kind)
    changes.record(page, 'fs.write', args)
  }
  const targetKey = changes.key(page)
  const first = changes.read({ targetKey })
  const second = changes.read({ targetKey })
  for (const result of [first, second]) {
    checkResult(result)
    assert.equal(result.targetKey, targetKey)
    assert.ok(typeof result.receipt === 'string' && result.receipt.length > 0)
    assert.doesNotMatch(JSON.stringify(result), /\/workspace|data:\/\/|bbbbbbbb|internal-scope|private-image|content|base64/u)
  }
  assert.notEqual(first.receipt, second.receipt)
  assert.equal(first.more, true)
  assert.equal(first.entries.length, 10)
  assert.equal(second.more, false)
  const all = [...first.entries, ...second.entries]
  assert.deepEqual(all.flatMap(entry => entry.files), ['out/导出.html', 'refs/图片.webp', '报告.pdf', '原型.zip', '演示.pptx', '截图.png'])
  assert.deepEqual(all.slice(6).map(entry => entry.kind), kinds)
  assert.deepEqual(all.filter(entry => entry.settings).map(entry => entry.kind), ['page-settings'])
  assert.ok(all.every(entry => entry.pageKeys[0] === 'pages/home.html'))
})

test('临时写入、无关操作、异常私有路径与越界目标不会生成摘要', () => {
  const changes = createChanges({ workspace })
  const targetKey = changes.key(page)
  for (const method of ['fs.read', 'fs.stat', 'fs.delete', 'fs.mkdir', 'fs.writeBinary', 'chat.sendMessage', 'host.fs.rename']) {
    changes.record(page, method, { path: privatePath('frames'), to: 'output.html' })
  }
  for (const path of ['out/a.html', 'out/a.html.aicode-tmp-123', 'refs/.aicode-reference-123.tmp', `${workspace}/secret.json`,
    privatePath('other'), privatePath('page-notes') + '.tmp', 'data://design-studio/mock-data/invalid.json', null]) changes.record(page, 'fs.write', { path })
  for (const to of ['/other/a.html', `${workspace}2/a.pdf`, 'out/a.html.aicode-tmp-test', 'out/aicode-temp-123.tmp', 'a.tmp.png',
    'a/../b.html', '.private/test.html', 'id_rsa.html', 'x\\y.png', 'out/x.html?key=test', 'file:///test.html', privatePath('frames'), null]) {
    changes.record(page, 'fs.rename', { to })
  }
  changes.record(page, 'fs.rename', { get to() { assert.fail('不得执行访问器') } })
  assert.deepEqual(changes.read({ targetKey }), { entries: [], more: false })
})

test('严格校验 targetKey、from 和 limit，拒绝多余字段、访问器及非 JSON 参数且不消费未读项', () => {
  const changes = createChanges({ workspace })
  const targetKey = changes.key(page)
  save(changes, 1)
  const invalid = [undefined, null, [], true, {}, Object.create({ targetKey }), { targetKey: 123 }, { targetKey: '' },
    { targetKey: 'x'.repeat(4097) }, { targetKey: 'unknown-secret' }, { targetKey, extra: false }, { targetKey, [Symbol()]: 1 },
    { get targetKey() { assert.fail('不得执行访问器') } }, Object.defineProperty({ targetKey }, 'limit', { value: 2 })]
  for (const field of ['from', 'limit']) {
    for (const value of [null, false, '1', undefined, 0, -1, 1.5, NaN, Infinity, field === 'from' ? 2147483648 : 11]) invalid.push({ targetKey, [field]: value })
  }
  for (const args of invalid) assert.throws(() => changes.read(args), error => error instanceof Error && /[\u4e00-\u9fff]/u.test(error.message) && !error.message.includes('unknown-secret'))
  assert.deepEqual(changes.read({ targetKey, from: 2147483647, limit: 10 }), { entries: [], more: false })
  assert.equal(changes.read(Object.assign(Object.create(null), { targetKey })).entries[0].seq, 1)
})

test('按序分页、默认读取最早未读、显式 from 可回读，不跳过未返回项也不泄露内部可变引用', () => {
  const changes = createChanges({ workspace })
  const targetKey = changes.key(page)
  for (let i = 1; i <= 5; i++) save(changes, i)
  const batch = changes.read({ targetKey, from: 3, limit: 2 })
  assert.deepEqual(batch.entries.map(entry => entry.seq), [3, 4])
  assert.equal(batch.more, true)
  batch.entries[0].files.length = 0
  batch.entries[0].pageKeys[0] = 'changed.html'
  batch.entries[0].seq = 1000
  const first = changes.read({ targetKey, limit: 1 })
  assert.deepEqual(first.entries.map(entry => entry.seq), [1])
  assert.equal(first.more, true)
  const last = changes.read({ targetKey })
  assert.deepEqual(last.entries.map(entry => entry.seq), [2, 5])
  assert.equal(last.more, false)
  assert.deepEqual(changes.read({ targetKey }), { entries: [], more: false })
  const replay = changes.read({ targetKey, from: 3, limit: 1 }).entries[0]
  assert.deepEqual([replay.seq, ...replay.files, ...replay.pageKeys], [3, 'out/3.html', 'pages/home.html'])
})

test('记录和页面均有上限，保留最近活跃页面，旧页重开标识不变且序号不回退', () => {
  const changes = createChanges({ workspace })
  const targetKey = changes.key(page)
  for (let i = 1; i <= 100; i++) save(changes, i)
  assert.equal(changes.read({ targetKey, from: 1, limit: 1 }).entries[0].seq, 37)
  const other = `${workspace}/other.html`
  save(changes, 1, other)
  const oldKey = changes.key(other)
  for (let i = 0; i < 40; i++) {
    changes.key(`${workspace}/other-${i}.html`)
    changes.key(page)
  }
  assert.equal(changes.read({ targetKey, from: 100 }).entries[0].seq, 100)
  assert.throws(() => changes.read({ targetKey: oldKey }), /过期/u)
  assert.equal(changes.key(other), oldKey)
  save(changes, 2, other)
  assert.ok(changes.read({ targetKey: oldKey }).entries[0].seq > 1)
})
