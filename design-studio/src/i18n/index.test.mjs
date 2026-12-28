import assert from 'node:assert/strict'
import test from 'node:test'
import { messages, t } from './index.mjs'

test('Chinese and English dictionaries contain the same keys', () => {
  const zhKeys = Object.keys(messages.zh).sort()
  const enKeys = Object.keys(messages.en).sort()

  assert.equal(zhKeys.length, enKeys.length)
  assert.deepEqual(zhKeys, enKeys)
  assert.ok(zhKeys.length > 0)
})

test('t selects Chinese by default and English by locale prefix', () => {
  assert.equal(t('workbench.title'), '设计工作台')
  assert.equal(t('workbench.title', 'en'), 'Design Studio')
  assert.equal(t('workbench.title', 'en-US'), 'Design Studio')
  assert.equal(t('workbench.title', 'zh-TW'), '设计工作台')
})

test('t falls back to the key when a message is missing', () => {
  assert.equal(t('missing.message'), 'missing.message')
  assert.equal(t('missing.message', 'en'), 'missing.message')
})

test('t interpolates own variables and leaves missing placeholders unchanged', () => {
  assert.equal(t('canvas.status.ready', 'en', { count: 3 }), '3 screens ready')
  assert.equal(t('canvas.status.loading', 'zh-CN', { count: 2 }), '正在加载 2 个画面')
  assert.equal(t('canvas.status.ready', 'en'), '{count} screens ready')
})

test('t returns variable text as-is and leaves HTML escaping to callers', () => {
  const value = '<img src=x onerror=alert(1)>'
  assert.equal(t('canvas.status.ready', 'en', { count: value }), `${value} screens ready`)
})

test('dictionary values are plain text, not HTML fragments', () => {
  for (const dictionary of Object.values(messages)) {
    for (const value of Object.values(dictionary)) {
      assert.doesNotMatch(value, /<\/?[a-z][^>]*>/i)
    }
  }
})
