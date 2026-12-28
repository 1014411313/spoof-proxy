import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_STATES,
  parseStates,
  statesOfHtml,
  statesOfText,
  followsMock,
  withState,
  expandStates,
  splitStateNames,
  stateName,
} from '../../src/prototype/states.mjs'

test('prototype state parser normalizes separators, labels, duplicates and the maximum count', () => {
  assert.deepEqual(parseStates('default:有数据, empty:空列表，paid：已付款; draft=草稿'), [
    { name: 'default', label: '有数据' },
    { name: 'empty', label: '空列表' },
    { name: 'paid', label: '已付款' },
    { name: 'draft', label: '草稿' },
  ])
  assert.deepEqual(parseStates('a, a, bad name, 中文, b').map(({ name }) => name), ['a', 'b'])
  assert.equal(parseStates('one').length, 0)
  assert.equal(parseStates(Array.from({ length: MAX_STATES + 2 }, (_, index) => `s${index}`).join(',')).length, MAX_STATES)
})

test('HTML state lookup ignores comments and only follows a marked state meta', () => {
  const html = '<!-- <meta name="dsh-states" content="fake, hidden"> --><head><meta name="dsh-states" content="default:默认, paid:已付" data-mock="order.stage"></head>'
  assert.deepEqual(statesOfHtml(html), [
    { name: 'default', label: '默认' },
    { name: 'paid', label: '已付' },
  ])
  assert.equal(followsMock(html), true)
  assert.deepEqual(statesOfHtml('<meta name="dsh-states" content="only">'), [])
  assert.equal(followsMock('<!-- <meta name="dsh-states" data-mock="x"> -->'), false)
  assert.deepEqual(statesOfText('<head><meta name="dsh-states" content="a,b"></head><body><meta name="dsh-states" content="c,d">').value, [
    { name: 'a', label: 'a' },
    { name: 'b', label: 'b' },
  ])
  assert.equal(statesOfText('<p>x</p>', { maxBytes: -1 }).ok, false)
  assert.equal(statesOfText(null).ok, false)
})

test('state URL replacement preserves other query parameters and removes invalid state values', () => {
  assert.equal(withState('https://example.test/order?mode=preview&state=old#summary', 'paid').value,
    'https://example.test/order?mode=preview&state=paid#summary')
  assert.equal(withState('https://example.test/order?mode=preview&state=old', '').value,
    'https://example.test/order?mode=preview')
  assert.equal(withState('https://example.test/order', 'not valid').value, 'https://example.test/order')
  assert.equal(withState('/not-an-absolute-url', 'paid').ok, false)
  assert.equal(stateName('order.html', 'paid', '已付款'), 'order.html（状态 paid「已付款」）')
  assert.equal(stateName('order.html', 'paid', 'paid'), 'order.html（状态 paid）')
})

test('state expansion preserves base screens, applies bounds, and honors named picks', () => {
  const screens = [
    { key: 'order.html', url: 'https://example.test/order.html' },
    { key: 'home.html', url: 'https://example.test/home.html' },
  ]
  const stateMap = {
    'order.html': parseStates('default:待付, paid:已付, empty:空'),
    'home.html': [{ name: 'home', label: '首页' }],
  }
  const expanded = expandStates(screens, (screen) => stateMap[screen.key])
  assert.equal(expanded.ok, true)
  assert.deepEqual(expanded.value.list.map(({ key, state }) => [key, state || null]), [
    ['order.html', 'default'],
    ['order.html?state=paid', 'paid'],
    ['order.html?state=empty', 'empty'],
    ['home.html', null],
  ])
  assert.equal(expanded.value.list[1].base, 'order.html')

  const limited = expandStates(screens, (screen) => stateMap[screen.key], { perScreen: 2, extra: 1 })
  assert.equal(limited.value.list.length, 3)
  assert.equal(limited.value.skipped, 1)

  const pick = (name) => screens.find((screen) => screen.key === name) || null
  const split = splitStateNames(['order.html?state=paid'], pick)
  const selected = expandStates(screens, (screen) => stateMap[screen.key], { only: split.value.only })
  assert.deepEqual(selected.value.list.map(({ state }) => state || null), ['paid', null])
  assert.equal(expandStates(null, () => []).ok, false)
  assert.equal(expandStates(screens, () => [], { perScreen: 0 }).ok, false)
})
