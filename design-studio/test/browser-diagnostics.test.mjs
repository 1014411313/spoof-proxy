import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createDiagnostics } from '../src/browser/diagnostics.mjs'

test('日志只保留最近 200 行，不保存未定义事件或外部字段，读取不泄漏可变引用', () => {
  const log = createDiagnostics()
  log.record('__proto__')
  log.record('constructor')
  log.record('任意外部文本')
  assert.deepEqual(log.list().entries, [])
  for (let i = 0; i < 202; i++) log.record(i % 2 ? 'snapshot.region' : 'snapshot.accepted', '/private/sample.html')
  const { entries, version } = log.list()
  assert.equal(version, JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url))).version)
  assert.equal(entries.length, 200)
  assert.equal(entries[0].sequence, 3)
  assert.ok(!JSON.stringify(entries).includes('private'))
  entries[0].message = '篡改'
  assert.notEqual(log.list().entries[0].message, '篡改')
  log.clear()
  assert.deepEqual(log.list().entries, [])
})

test('状态去重，短时间内的重复事件合并，不同快照区分版本', () => {
  const log = createDiagnostics(undefined, () => 1234)
  log.transition('chat', 'chat.waiting')
  log.transition('chat', 'chat.waiting')
  log.record('snapshot.accepted', 'a'.repeat(32))
  log.record('snapshot.accepted', 'a'.repeat(32))
  log.record('snapshot.accepted', 'b'.repeat(32))
  const { entries } = log.list()
  assert.equal(entries.length, 3)
  assert.equal(entries[1].count, 2)
  assert.equal(entries[1].fingerprint, 'aaaaaaaa')
  log.reset()
  log.transition('chat', 'chat.waiting')
  assert.equal(log.list().entries.length, 1)
})

test('宿主只收到限频后的固定错误信息，宿主同步或异步失败不影响工作台记录', async () => {
  let time = 0
  const calls = []
  const log = createDiagnostics(entry => {
    calls.push(entry)
    if (calls.length === 1) throw Error('合成异常')
    return Promise.reject(Error('宿主不可用'))
  }, () => time)
  log.record('browser.paired')
  log.record('save.failed', 'b'.repeat(32))
  log.record('preview.failed')
  time += 6000
  log.record('dock.failed')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls.length, 2)
  assert.ok(calls.every(c => c.tag === 'mi.design-studio' && c.level === 'error'))
  assert.doesNotMatch(JSON.stringify(calls), /bbbbbbbb|合成异常|宿主不可用/)
  assert.equal(log.list().entries.length, 4)
})
