import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BAD_PATH_SEGMENTS,
  MockModel,
  createMockModel,
  evaluateExpression,
  expandStates,
  followsMock,
  parseEach,
  parseExpression,
  parsePairs,
  parsePatch,
  parseQueryState,
  parseStates,
  safeAttributeName,
  splitStateNames,
  stateName,
  statesOfHtml,
  statesOfText,
  withState,
} from './index.mjs'

const unwrap = (result) => {
  assert.equal(result.ok, true, result.ok ? '' : `${result.error.code}: ${result.error.message}`)
  return result.value
}

const rejected = (result, code) => {
  assert.equal(result.ok, false)
  assert.equal(result.error.code, code)
}

test('parses bounded state metadata and ignores comments and unrelated meta', () => {
  assert.deepEqual(parseStates('default:有数据, empty:空列表，paid：已付款'), [
    { name: 'default', label: '有数据' },
    { name: 'empty', label: '空列表' },
    { name: 'paid', label: '已付款' },
  ])
  assert.equal(parseStates('only').length, 0)
  assert.equal(parseStates('a, a, 中文, b c, "quoted", b').map(({ name }) => name).join(','), 'a,b')
  assert.equal(parseStates(Array.from({ length: 12 }, (_, i) => `s${i}`).join(',')).length, 8)
  assert.deepEqual(statesOfHtml('<!-- <meta name="dsh-states" content="fake, fake2"> --><meta name="dsh-design" content="app"><meta content="a:甲;b:乙" name="dsh-states">'), [
    { name: 'a', label: '甲' }, { name: 'b', label: '乙' },
  ])
  assert.equal(followsMock('<meta name="dsh-states" content="a,b" data-mock="user.state">'), true)
  assert.equal(followsMock('<meta name="dsh-states" content="a,b">'), false)
  assert.equal(unwrap(statesOfText(`<head>${'x'.repeat(800)}<meta name="dsh-states" content="a,b"></head><meta name="dsh-states" content="c,d">`, { maxBytes: 1200 })).length, 2)
  assert.equal(unwrap(statesOfText('<head><meta name="dsh-states" content="x,y"></head>')).length, 2)
  rejected(statesOfText(null), 'invalid-input')
})

test('parses query state while distinguishing absent, malformed and undeclared values', () => {
  assert.deepEqual(unwrap(parseQueryState('/order.html?state=paid', ['default', 'paid'])), { status: 'present', state: 'paid' })
  assert.deepEqual(unwrap(parseQueryState('?x=1', ['paid'])), { status: 'absent', state: null })
  assert.deepEqual(unwrap(parseQueryState('?state=%3Cbad%3E')), { status: 'invalid', state: null, received: '<bad>' })
  assert.deepEqual(unwrap(parseQueryState('?state=lost', ['paid'])), { status: 'unknown', state: 'lost', received: 'lost' })
  rejected(parseQueryState(null), 'invalid-input')
  assert.equal(unwrap(withState('https://example.test/a?x=1', 'paid')), 'https://example.test/a?x=1&state=paid')
  assert.equal(unwrap(withState('https://example.test/a?state=paid', '')), 'https://example.test/a')
  rejected(withState('/relative/path', 'paid'), 'invalid-url')
  assert.equal(stateName('order.html', 'paid', '已付款'), 'order.html（状态 paid「已付款」）')
})

test('expands and selects state routes without losing route identity', () => {
  const screens = [{ key: 'home.html', url: 'https://example.test/home.html' }, { key: 'order.html', url: 'https://example.test/order.html' }]
  const metadata = { 'order.html': parseStates('default:待付款, paid:已付款, empty:空') }
  const expanded = unwrap(expandStates(screens, (screen) => metadata[screen.key]))
  assert.deepEqual(expanded.list.map(({ key }) => key), ['home.html', 'order.html', 'order.html?state=paid', 'order.html?state=empty'])
  assert.equal(expanded.list[2].stateLabel, '已付款')
  const pick = (name) => screens.find((screen) => screen.key.replace('.html', '') === String(name).replace('.html', ''))
  const split = unwrap(splitStateNames(['order.html?state=empty'], pick))
  assert.deepEqual(split.names, ['order.html'])
  const selected = unwrap(expandStates(screens, (screen) => metadata[screen.key], { only: split.only }))
  assert.deepEqual(selected.list.map(({ key }) => key), ['home.html', 'order.html?state=empty'])
  assert.equal(selected.list[1].url, 'https://example.test/order.html?state=empty')
  rejected(expandStates([], null), 'invalid-input')
})

test('expression parser evaluates only the documented allow-list', () => {
  const data = { user: { name: 'Ada', score: 4, active: true }, items: [{ cost: 3 }, { cost: 5 }] }
  assert.equal(unwrap(evaluateExpression("user.active && user.score >= 4 ? 'ready' : 'wait'", data)), 'ready')
  assert.equal(unwrap(evaluateExpression("'hi ' + user.name", data)), 'hi Ada')
  assert.equal(unwrap(evaluateExpression('`hello`', data)), 'hello')
  assert.equal(unwrap(evaluateExpression('items[1].cost * 2 + -1', data)), 9)
  assert.equal(unwrap(evaluateExpression('missing == null', data)), true)
  for (const source of ['alert(1)', 'x = 3', 'x?.y', 'x ?? 0', '(()=>1)()']) rejected(parseExpression(source), 'invalid-expression')
  assert.equal(unwrap(evaluateExpression('globalThis.process', data)), undefined)
  for (const segment of BAD_PATH_SEGMENTS) rejected(evaluateExpression(`safe.${segment}`, data), 'invalid-expression')
  rejected(parsePatch('x = 1; __proto__.polluted = true'), 'invalid-expression')
  assert.equal(unwrap(parsePairs("on: ok; label: user.active ? 'yes' : 'no'")).length, 2)
  assert.equal(unwrap(parseEach('item, i in items')).item, 'item')
  rejected(parseEach('item in rows + 1'), 'invalid-expression')
  rejected(new MockModel({ user: {} }).each('item in user'), 'invalid-shape')
  rejected(parseExpression('1'.repeat(5000)), 'invalid-expression')
  const cachedAst = unwrap(parseExpression('user.active'))
  assert.equal(unwrap(evaluateExpression(cachedAst, data)), true)
  rejected(evaluateExpression({ ...cachedAst, type: 'call' }, data), 'invalid-expression')
  rejected(evaluateExpression(Object.defineProperty({ type: 'literal', value: 1 }, 'extra', { value: true }), data), 'invalid-expression')
  rejected(evaluateExpression({ type: 'literal', get value() { throw new Error('must not run') } }, data), 'invalid-expression')
  rejected(evaluateExpression('x', Object.defineProperty({}, 'x', { get() { throw new Error('must not run') } })), 'invalid-data')
  rejected(evaluateExpression('x', Object.create({ x: 'inherited' })), 'invalid-data')
})

test('mock set and patch operations are isolated, sequential and atomic', () => {
  const model = new MockModel({ user: { stage: 'new' }, count: 0, rows: [{ value: 1 }] })
  unwrap(model.patch("user.stage = 'ready'; count = count + 1; rows[0].value = rows[0].value + 1"))
  assert.equal(unwrap(model.get('user.stage')), 'ready')
  assert.equal(unwrap(model.get('count')), 1)
  assert.equal(unwrap(model.get('rows[0].value')), 2)
  const before = unwrap(model.snapshot())
  rejected(model.patch("count = 9; user.constructor.bad = 1"), 'invalid-expression')
  assert.deepEqual(unwrap(model.snapshot()), before)
  rejected(model.set('__proto__.bad', 1), 'invalid-path')
  rejected(model.set(['rows', 1.5], 1), 'invalid-path')
  rejected(model.get('user.stage', Object.defineProperty({}, 'item', { get() { throw new Error('must not run') } })), 'invalid-input')
  rejected(model.set('rows', 1, { item: Object.create({ value: 'inherited' }) }), 'invalid-input')
  rejected(model.set('rows', 1, Array.from({ length: 2 }, () => 'x')), 'invalid-input')
  const missing = unwrap(model.read('user.missing'))
  assert.deepEqual(missing, { found: false, value: undefined })
  unwrap(model.set('user.profile.name', 'Ada'))
  assert.equal(unwrap(model.get('user.profile.name')), 'Ada')
  unwrap(model.reset())
  assert.equal(unwrap(model.get('user.profile')), undefined)
  const invalid = createMockModel([])
  rejected(invalid, 'invalid-data')
  rejected(createMockModel({ large: 'x'.repeat(1024 * 1024 + 1) }), 'invalid-data')
})

test('show, each aliases, model, class and attr return typed data and reject unsafe effects', () => {
  const model = new MockModel({ user: { active: true, phone: '123' }, rows: [{ title: 'One' }, { title: 'Two' }], selected: null })
  assert.equal(unwrap(model.show('user.active && selected == null')), true)
  const each = unwrap(model.each('row, index in rows'))
  assert.equal(each.found, true)
  assert.equal(each.items.length, 2)
  assert.equal(unwrap(evaluateExpression('row.title + index', model.snapshot().value, each.items[1].scope)), 'Two1')
  assert.deepEqual(unwrap(model.each('item in absent')), { found: false, items: [] })
  unwrap(model.set('rows[0].title', 'Changed', each.items[0].scope))
  assert.equal(unwrap(model.get('rows[0].title')), 'Changed')
  assert.equal(unwrap(model.model('user.phone')), '123')
  unwrap(model.model('user.phone', '456'))
  assert.equal(unwrap(model.get('user.phone')), '456')
  assert.deepEqual(unwrap(model.class("active: user.active; hidden: !user.active")), ['active'])
  assert.deepEqual(unwrap(model.classBindings("active: user.active; hidden: !user.active")), ['active'])
  assert.deepEqual(unwrap(model.attr("disabled: user.active; title: 'ready'; href: '/home'", { tagName: 'A' })), [
    { name: 'disabled', present: true, value: '' },
    { name: 'title', present: true, value: 'ready' },
    { name: 'href', present: true, value: '/home' },
  ])
  rejected(model.attr("href: 'javascript:alert(1)'", { tagName: 'A' }), 'unsafe-url')
  rejected(model.attr("onclick: 'noop'", { tagName: 'BUTTON' }), 'unsafe-attribute')
  rejected(model.attr("bad[]name: 'x'"), 'unsafe-attribute')
  rejected(model.attr("value: 'x'", { tagName: 'SCRIPT' }), 'unsafe-attribute')
  assert.equal(safeAttributeName('title', 'DIV'), true)
  assert.equal(safeAttributeName('onload', 'DIV'), false)
  rejected(parsePairs('invalid'), 'invalid-expression')
  rejected(model.attr("href: 'java\\nscript:alert(1)'", { tagName: 'A' }), 'unsafe-url')
  rejected(model.attr("title: 'x'", Object.defineProperty({}, 'tagName', { get() { throw new Error('must not run') } })), 'invalid-input')
  rejected(model.get('rows[1.5].title'), 'invalid-path')
  rejected(model.get('user.phone', 3), 'invalid-input')
})
