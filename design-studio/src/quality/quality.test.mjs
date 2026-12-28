import test from 'node:test'
import assert from 'node:assert/strict'
import { checkStaticQuality, formatQualityReport } from './index.mjs'

const findings = (files, options = {}) => checkStaticQuality({ files, ...options }).findings
const codes = (items) => items.map((item) => item.code)

test('finds external and dangerous resources, placeholder copy, and missing-image markers', () => {
  const result = findings({
    'page.html': `<meta name="dsh-design" content="web"><img src="https://example.test/photo.webp"><img src="missing-cover.png" alt="待补图"><a href="javascript:alert(1)">打开</a><p>标题一</p>`,
  })
  assert.ok(codes(result).includes('external-resource'))
  assert.ok(codes(result).includes('dangerous-resource'))
  assert.ok(codes(result).includes('image-missing-marker'))
  assert.ok(codes(result).includes('placeholder-copy'))
  const encoded = findings({ 'page.html': '<meta name="dsh-design" content="web"><a href="javascript&colon;alert(1)">safe</a><script>const example = "<img src=\\"https://fake.test/a.png\\">"</script>' })
  assert.ok(codes(encoded).includes('dangerous-resource'))
  assert.ok(!codes(encoded).includes('external-resource'))
  const dataImage = findings({ 'page.html': '<meta name="dsh-design" content="web"><img src="data:image/png;base64,aGVsbG8=">' })
  assert.ok(!codes(dataImage).includes('external-resource'))
  assert.ok(!codes(dataImage).includes('image-missing-marker'))
})

test('checks only in-scope local files and reports missing assets', () => {
  const result = findings({
    'pages/home.html': '<meta name="dsh-design" content="app"><img src="../../outside.png"><img src="assets/not-here.png">',
  })
  assert.ok(codes(result).includes('resource-out-of-scope'))
  assert.ok(result.some((item) => item.code === 'image-missing-marker' && /不存在/.test(item.message)))
})

test('follows local CSS imports when checking tokens use', () => {
  const result = findings({
    'tokens.css': ':root{--color-primary:#345678}',
    'home.html': '<meta name="dsh-design" content="web"><link rel="stylesheet" href="styles/app.css">',
    'styles/app.css': '@import "base.css"; .x{color:var(--color-primary)}',
    'styles/base.css': '@import "../tokens.css";'
  })
  assert.ok(!codes(result).includes('tokens-not-linked'))
})

test('checks tokens use and offers a hint without converting absence into an error', () => {
  const result = findings({
    'tokens.css': ':root{--color-primary:#345678}',
    'home.html': '<meta name="dsh-design" content="app"><link rel="stylesheet" href="app.css">',
    'app.css': '.button{color:#123456}',
  })
  assert.ok(codes(result).includes('tokens-not-linked'))
  const absent = findings({ 'home.html': '<meta name="dsh-design" content="web">' })
  assert.ok(absent.some((item) => item.code === 'tokens-file-missing' && item.severity === 'info'))
})

test('adds static mobile viewport, portrait, safe-area, and narrow-screen hints', () => {
  const result = findings({
    'home.html': '<meta name="dsh-design" content="app 844x390"><style>.page{width:390px}</style>',
  })
  assert.ok(codes(result).includes('mobile-viewport-missing'))
  assert.ok(codes(result).includes('mobile-landscape-size'))
  assert.ok(codes(result).includes('mobile-safe-area-missing'))
  assert.ok(codes(result).includes('mobile-narrow-adaptation-unknown'))
  const narrow = findings({
    'home.html': '<meta name="dsh-design" content="app"><meta name="viewport" content="width=device-width,initial-scale=1"><style>.page{width:100%}</style>',
  })
  assert.ok(!codes(narrow).includes('mobile-viewport-missing'))
  assert.ok(!codes(narrow).includes('mobile-narrow-adaptation-unknown'))
  const compliant = findings({
    'tokens.css': '.shell{padding:16px 16px 34px}',
    'app.css': '@import "tokens.css"; .page{width:100%;padding-bottom:env(safe-area-inset-bottom)} @media(max-width:390px){.page{width:100%}}',
    'home.html': '<meta name="dsh-design" content="miniprogram 390x844"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="app.css">',
  })
  assert.ok(!codes(compliant).some((code) => code.startsWith('mobile-')))
})

test('applies design-kind constraints and ignores inert script data blocks', () => {
  const result = findings({
    'poster.html': '<meta name="dsh-design" content="poster"><script type="application/json">{"x":1}</script><script>alert(1)</script><button onclick="x()">x</button>',
  }, { kind: 'poster' })
  assert.equal(result.filter((item) => item.code === 'design-script-forbidden').length, 1)
  assert.ok(result.some((item) => item.code === 'design-inline-script'))
  assert.ok(!result.some((item) => item.code === 'design-kind-mismatch'))
})

test('enforces resource count, file size, total size, and path range', () => {
  const result = findings({
    'a.html': '<meta name="dsh-design" content="web"><img src="a.png"><img src="b.png">',
    '../escape.html': '<p>bad</p>',
    'large.txt': '123456',
  }, { limits: { maxResources: 1 } })
  assert.ok(codes(result).includes('resource-count-limit'))
  assert.ok(codes(result).includes('path-out-of-scope'))
  const large = findings({ 'large.txt': '123456', 'other.txt': '123456' }, { limits: { maxFileBytes: 5, maxTotalBytes: 6 } })
  assert.ok(codes(large).includes('file-size-limit'))
  assert.ok(codes(large).includes('total-size-limit'))
})

test('checks mock references and components by exact structure and file path', () => {
  const result = findings({
    'mock.json': '{"user":{"name":"Ada"},"rows":[{"title":"One"}]}',
    'components/card.html': '<article>card</article>',
    'home.html': `<meta name="dsh-design" content="app"><p data-mock-text="user.name">x</p><p data-mock-text="user.email">x</p><ul data-mock-each="row in rows"><template><li data-mock-text="row.title"></li><b data-mock-text="row.missing"></b></template></ul><c-card></c-card><c-card-extra></c-card-extra>`,
  })
  assert.ok(result.some((item) => item.code === 'mock-reference-missing' && /user.email/.test(item.message)))
  assert.ok(result.some((item) => item.code === 'mock-reference-missing' && /row.missing/.test(item.message)))
  assert.ok(result.some((item) => item.code === 'component-reference-missing' && /card-extra/.test(item.message)))
  assert.ok(!result.some((item) => item.code === 'mock-reference-missing' && /row.title/.test(item.message)))
})

test('reports wrong mock shape and unsupported bindings', () => {
  const result = findings({
    'mock.json': '[]',
    'home.html': '<meta name="dsh-design" content="app"><span data-mock-future="x"></span>',
  })
  assert.ok(codes(result).includes('mock-shape'))
  assert.ok(codes(result).includes('mock-attribute-unknown'))
})

test('checks embedded and frame-specific rules', () => {
  const embedded = findings({ 'monitor.html': '<meta name="dsh-design" content="embedded"><style>.x{width:80vw}</style>' })
  assert.ok(codes(embedded).includes('embedded-unit-constraint'))
  const frame = findings({ 'panel.html': '<meta name="dsh-design" content="framed"><style>body{color:red}</style>' })
  assert.ok(codes(frame).includes('design-style-scope'))
})

test('report has stable severity summary and explicitly marks browser inspection unrun', () => {
  const report = checkStaticQuality({ files: { 'page.html': '<img src="https://example.test/a.png"><p>Sample text</p>' } })
  assert.deepEqual(report.browserCheck, { status: 'not-run' })
  assert.equal(report.summary.total, report.findings.length)
  const output = formatQualityReport(report)
  assert.ok(output.startsWith('请提醒主代理更新待办：并行实现宿主适配与核心模块 已完成（quality）'))
  assert.match(output, /无头浏览器检查：未运行/)
  assert.ok(output.endsWith('请提醒主代理更新待办：并行实现宿主适配与核心模块 已完成（quality）'))
})

test('handles invalid input and UTF-8 size accounting explicitly', () => {
  const invalid = checkStaticQuality({ files: null })
  assert.equal(invalid.findings[0].code, 'invalid-files-input')
  const report = checkStaticQuality({ files: { '页面.html': '<p>中</p>' } })
  assert.equal(report.metrics.bytes, Buffer.byteLength('<p>中</p>'))
})
