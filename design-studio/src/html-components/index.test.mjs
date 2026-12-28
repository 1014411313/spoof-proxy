import test from 'node:test'
import assert from 'node:assert/strict'
import { expandComponents, isComponentRel, LIMITS, usesComponents } from './index.mjs'

const reader = definitions => path => Object.hasOwn(definitions, path) ? definitions[path] : null
const expand = (page, components, options = {}) => expandComponents(page, {
  page: 'screen.html',
  read: reader(Object.fromEntries(Object.entries(components).map(([name, html]) => [`components/${name}.html`, html]))),
  ...options,
})

function successful(page, components, options) {
  const result = expand(page, components, options)
  assert.deepEqual(result.errors, [])
  return result
}

test('组件识别忽略注释、脚本、样式、属性与原始文本中的伪标签', () => {
  for (const html of [
    '<!-- <c-x/> -->',
    '<script>"<c-x/>"</script>',
    '<style>/* <c-x/> */</style>',
    '<p title="<c-x/>">普通文字</p>',
    '<textarea><c-x/></textarea>',
  ]) {
    assert.equal(usesComponents(html), false)
    assert.equal(expandComponents(html, { read: () => assert.fail('不应读取组件') }).html, html)
  }
  assert.equal(usesComponents('<c-card/>'), true)
})

test('组件路径只接受 components 下的一层合法 HTML 名称', () => {
  for (const path of ['components/card.html', 'components/a2-b9.html', 'components\\card.html']) assert.equal(isComponentRel(path), true)
  for (const path of ['../components/card.html', '/components/card.html', 'components/../card.html', 'components/a/b.html', 'components/Card.html', 'components/card.js']) {
    assert.equal(isComponentRel(path), false, path)
  }
})

test('默认值、必填参数、HTML 转义及 slot 内容展开', () => {
  const card = '<article class="card"><h2>{{title}}</h2><p>{{description | 默认}}</p><slot></slot></article>'
  const result = successful('<c-card title="&lt;安全&gt;"><a href="detail.html">查看</a></c-card>', { card })
  assert.match(result.html, /<h2>&lt;安全&gt;<\/h2>/)
  assert.match(result.html, /<p>默认<\/p>/)
  assert.match(result.html, /<a href="detail.html">查看<\/a>/)
  assert.match(result.html, /data-dsh-c="card"/)
  assert.deepEqual(result.used, ['card'])
  assert.deepEqual(result.deps, ['components/card.html'])
  assert.deepEqual(expand('<c-required/>', { required: '<b>{{name}}</b>' }).errors.map(item => item.code), ['required'])
})

test('嵌套组件、slot 内组件与 data-mock-each template 保持可运行结构', () => {
  const result = successful(`
<div data-mock-each="item in items"><template><c-shell :title="item.title">
  <c-badge :label="item.label" />
</c-shell></template></div>`, {
    shell: '<section><h2>{{title}}</h2><slot></slot></section>',
    badge: '<b class="badge">{{label}}</b>',
  })
  assert.match(result.html, /<template><section[^>]*><h2><span data-mock-text="item\.title"><\/span><\/h2>/)
  assert.match(result.html, /<b class="badge" data-dsh-c="badge">/)
  assert.match(result.html, /data-mock-text="item\.label"/)
  assert.doesNotMatch(result.html, /<c-shell|<c-badge|<slot/)
  assert.deepEqual(result.used, ['badge', 'shell'])
})

test('data-if 条件接受静态真假、取反及受限动态绑定', () => {
  const conditional = '<div data-if="active"><span>{{label | visible}}</span></div>'
  assert.equal(expand('<c-x/>', { x: conditional }).html, '')
  assert.match(successful('<c-x active="false"/>', { x: conditional }).html, /visible/)
  assert.equal(expand('<c-x active=""/>', { x: conditional }).html, '')
  const dynamic = successful('<c-x :active="user.active"/>', { x: conditional })
  assert.match(dynamic.html, /data-mock-show="user\.active"/)
  assert.match(dynamic.html, /<span>visible<\/span>/)
  const inverted = successful('<c-x :active="user.active"/>', { x: '<div data-if="!active"></div>' })
  assert.match(inverted.html, /data-mock-show="!\(user\.active\)"/)
})

test('页面参数必须经 :bind 传入路径；title/textarea 动态文本与 mock 条件留在运行时', () => {
  const dynamic = successful('<c-x :value="user.name"/>', {
    x: '<div><title>前 {{value}} 后</title><textarea>{{value}}</textarea><button data-mock-show="{{value}}">go</button></div>',
  })
  assert.ok(dynamic.html.includes(`data-mock-text="'前 ' + user.name + ' 后'"`))
  assert.match(dynamic.html, /<textarea data-mock-text="user\.name"><\/textarea>/)
  assert.match(dynamic.html, /data-mock-show="user\.name"/)
})

test('受限 :bind 接受数据路径，拒绝运算符、调用、原型键和过长表达式', () => {
  const ok = successful('<c-x :value="items[0][\'display name\']"/>', { x: '<span>{{value}}</span>' })
  assert.match(ok.html, /data-mock-text="items\[0\]\['display name'\]"/)
  for (const expression of ['user.name || 1', 'fn()', 'items[index + 1]', 'user.__proto__.x', 'user["constructor"]', 'x'.repeat(LIMITS.bindBytes + 1)]) {
    const result = expand(`<c-x :value="${expression}"/>`, { x: '<span>{{value}}</span>' })
    assert.deepEqual(result.errors.map(item => item.code), ['bind'], expression)
  }
})

test('缺失组件、循环组件、嵌套深度和未闭合标签给出结构化错误', () => {
  const missing = expand('<c-absent/>', {})
  assert.deepEqual(missing.errors.map(item => item.code), ['missing'])
  assert.match(missing.html, /data-dsh-comp-error="missing"/)
  const cycle = expand('<c-a/>', { a: '<div><c-b/></div>', b: '<section><c-a/></section>' })
  assert.deepEqual(cycle.errors.map(item => item.code), ['cycle'])
  const unclosed = expand('<c-a/>', { a: '<div><span></div>' })
  assert.deepEqual(unclosed.errors.map(item => item.code), ['syntax'])
  const definitions = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [
    `c${index}`,
    index < 8 ? `<div><c-c${index + 1}/></div>` : '<b>too deep</b>',
  ]))
  const depth = expand('<c-c0/>', definitions)
  assert.deepEqual(depth.errors.map(item => item.code), ['depth'])
})

test('组件和 slot 不包含脚本/事件属性，静态资源与 CSS 地址不能越界', () => {
  const invalid = [
    ['<div><script>alert(1)</script></div>', 'script'],
    ['<button onclick="alert(1)">x</button>', 'script'],
    ['<a href="javascript:alert(1)">x</a>', 'resource-path'],
    ['<img src="../secret.png">', 'resource-path'],
    ['<img src="%252e%252e%252fsecret.png">', 'resource-path'],
    ['<div data-mock-attr="src: cover"></div>', 'resource-path'],
    ['<div style="background:url(../../private.png)"></div>', 'resource-path'],
    ['<div></div><style>@import url(https://example.invalid/a.css)</style>', 'resource-path'],
  ]
  for (const [source, code] of invalid) {
    const result = expand('<c-x/>', { x: source })
    assert.deepEqual(result.errors.map(item => item.code), [code], source)
  }
  const dynamic = expand('<c-x :cover="user.cover"/>', { x: '<img src="{{cover}}">' })
  assert.deepEqual(dynamic.errors.map(item => item.code), ['resource-path'])
  const slot = expand('<c-box><img src="../secret.png"></c-box>', { box: '<section><slot/></section>' })
  assert.deepEqual(slot.errors.map(item => item.code), ['resource-path'])
  const safe = successful('<c-x/>', { x: '<div><img src="assets/card.png"><a href="detail.html">x</a></div>' })
  assert.match(safe.html, /src="assets\/card.png"/)
})

test('拒绝多根、命名 slot、重复属性及危险 data-mock-attr', () => {
  for (const [source, code] of [
    ['<i></i><b></b>', 'root'],
    ['<section><slot name="main"/></section>', 'slot'],
    ['<button id="a" id="b"></button>', 'syntax'],
    ['<button data-mock-attr="onload: evil"></button>', 'script'],
    ['<button data-mock-attr="style: evil"></button>', 'script'],
  ]) assert.deepEqual(expand('<c-x/>', { x: source }).errors.map(item => item.code), [code], source)
})

test('组件文件和输入输出均有 UTF-8 字节上限，空结果不伪造部分 HTML', () => {
  const oversizedDefinition = '<div>' + '中'.repeat(Math.ceil(LIMITS.fileBytes / 3)) + '</div>'
  assert.deepEqual(expand('<c-x/>', { x: oversizedDefinition }).errors.map(item => item.code), ['too-large'])
  const oversizedInput = '<c-x/>' + 'a'.repeat(LIMITS.inputBytes)
  assert.deepEqual(expandComponents(oversizedInput, { read: () => null }).errors.map(item => item.code), ['too-large'])
  const tooManyOutput = '<c-x/>'.repeat(100)
  const result = expand(tooManyOutput, { x: '<p>' + '好'.repeat(16000) + '</p>' }, { placeholders: false })
  assert.ok(result.errors.some(item => item.code === 'too-large'))
  assert.ok(new TextEncoder().encode(result.html).byteLength <= LIMITS.outputBytes)
})

test('组件实例上限及无组件普通页面逐字节不变', () => {
  const page = '<c-x/>'.repeat(LIMITS.instances + 1)
  const result = expand(page, { x: '<i>x</i>' }, { placeholders: false })
  assert.ok(result.errors.some(item => item.code === 'too-large'))
  const ordinary = '<!doctype html>\r\n<p>Keep &amp; exact</p>'
  assert.deepEqual(expandComponents(ordinary, { read: () => assert.fail('不应读取') }), {
    html: ordinary,
    used: [],
    deps: [],
    errors: [],
    warnings: [],
  })
})
