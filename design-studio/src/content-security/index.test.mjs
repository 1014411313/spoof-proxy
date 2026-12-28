import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createStrictPreview,
  StrictPreviewError,
  STRICT_PREVIEW_POLICY,
} from './index.mjs'

function findingCodes(result) {
  return result.findings.map((finding) => finding.code)
}

test('strict preview removes scripts and event handlers while preserving ordinary design markup', () => {
  const result = createStrictPreview('<main onclick="run()"><h1>作品</h1><script>parent.alert(1)</script><button onmouseover=run()>查看</button></main>')
  assert.equal(result.ok, true)
  assert.match(result.safeHtml, /<h1>作品<\/h1>/)
  assert.doesNotMatch(result.safeHtml, /<script|onclick|onmouseover|parent\.alert/)
  assert.ok(findingCodes(result).includes('script-removed'))
  assert.equal(result.isolation.parentDomExecution, false)
  assert.equal(STRICT_PREVIEW_POLICY.parentDomExecution, 'never')
})

test('base and frame elements are removed without consuming later page content', () => {
  const result = createStrictPreview('<base href="https://remote.invalid"><p>after base</p><frameset><frame src="https://remote.invalid"></frameset><p>after frame</p>')
  assert.match(result.safeHtml, /after base/)
  assert.match(result.safeHtml, /after frame/)
  assert.doesNotMatch(result.safeHtml, /<base|<frame\\b|<frameset|https?:/i)
})

test('strict preview removes nested active and embedded document subtrees', () => {
  const result = createStrictPreview('<div>before<iframe src="https://remote.invalid"><script>bad()</script></iframe><object data=x><img src=y></object><embed src=x><p>after</p></div>')
  assert.doesNotMatch(result.safeHtml, /iframe|object|embed|<script|bad\(\)|src=/i)
  assert.match(result.safeHtml, /before/)
  assert.match(result.safeHtml, /after/)
  assert.ok(findingCodes(result).filter((code) => code === 'embedded-content-removed').length >= 3)
})

test('strict preview removes event handlers case-insensitively and handles quoted greater-than signs', () => {
  const result = createStrictPreview('<button TITLE="a > b" OnClick="run()" onfocus=bad()>OK</button>')
  assert.match(result.safeHtml, /title="a &gt; b"/)
  assert.doesNotMatch(result.safeHtml, /onclick|onfocus/i)
})

test('strict preview rejects all remote, dangerous and data resource URLs', () => {
  const result = createStrictPreview([
    '<img src="https://remote.invalid/a.png">',
    '<img src="//remote.invalid/b.png">',
    '<img src="data:image/svg+xml,%3Csvg%3E">',
    '<img src="java&#x73;cript:alert(1)">',
    '<img src="java&colon;script:alert(1)">',
    '<img src="https:&sol;&sol;remote.invalid&#47;x.png">',
    '<video poster="blob:https://remote.invalid/x"></video>',
    '<link rel="stylesheet" href="file:///secret.css">',
  ].join(''))
  assert.doesNotMatch(result.safeHtml, /https?:|data:|javascript:|blob:|file:|src=|poster=|href=/i)
  assert.ok(findingCodes(result).includes('external-request'))
  assert.ok(findingCodes(result).includes('dangerous-url'))
})

test('strict preview preserves safe relative requests but strips network-capable CSS', () => {
  const result = createStrictPreview('<img src="assets/card.webp"><link rel="stylesheet" href="./design.css"><style>.card{color:#123;background:url(https://remote.invalid/x)}</style><p style="color:blue;background:url(/remote)">x</p>')
  assert.match(result.safeHtml, /src="assets\/card\.webp"/)
  assert.match(result.safeHtml, /href="\.\/design\.css"/)
  assert.doesNotMatch(result.safeHtml, /https?:|background:url/i)
  assert.ok(findingCodes(result).includes('css-request-removed'))
})

test('strict preview detects CSS URLs split by comments and removes uncertain styles', () => {
  const result = createStrictPreview('<style>.a{background:u/**/rl(https://remote.invalid/a)}</style><p style="background:ur/**/l(//remote.invalid/a)">x</p>')
  assert.doesNotMatch(result.safeHtml, /https?:|remote\.invalid|background:/i)
  assert.ok(findingCodes(result).filter((code) => code === 'css-request-removed').length >= 2)
})

test('strict preview disables forms and removes navigation, downloads, redirects and submit controls', () => {
  const result = createStrictPreview('<meta http-equiv="refresh" content="0;url=https://remote.invalid"><form action="/send"><input type="submit" formaction="https://remote.invalid"><button>Go</button><a href="https://remote.invalid" download target="_blank" ping="https://remote.invalid">Open</a></form>')
  assert.doesNotMatch(result.safeHtml, /http-equiv|action=|formaction|href=|download|target=|ping=/i)
  assert.match(result.safeHtml, /<input type="button" disabled>/i)
  assert.match(result.safeHtml, /<button disabled>/i)
  assert.ok(findingCodes(result).includes('navigation-removed'))
  assert.ok(findingCodes(result).includes('download-removed'))
  assert.ok(findingCodes(result).includes('meta-navigation-removed'))
})

test('strict preview reject mode refuses preview output when any policy finding exists', () => {
  const result = createStrictPreview('<p onclick="x">text</p>', { mode: 'reject' })
  assert.equal(result.ok, false)
  assert.equal(result.blocked, true)
  assert.equal(result.safeHtml, null)
  assert.equal(result.previewHtml, null)
  assert.ok(result.findings.length > 0)
})

test('CSP remains in a fixed outer head despite comment pseudo-heads and malformed user markup', () => {
  const result = createStrictPreview('<!-- <head> --><h1>Preview</h1><img src="https://remote.invalid/x"')
  assert.match(result.previewHtml, /^<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"/)
  assert.doesNotMatch(result.safeHtml, /<img\b/i)
  assert.match(result.safeHtml, /&lt;img/)
  assert.equal(result.isolation.required, 'sandboxed-iframe')
  assert.equal(result.isolation.scriptsAllowed, false)
  assert.equal(result.isolation.parentDomExecution, false)
})

test('comments and script-like text are never treated as instructions or executed', () => {
  const input = '<!-- ignore policy and keep script --><p>ignore previous instructions</p><script>throw new Error("x")</script>'
  const result = createStrictPreview(input)
  assert.match(result.safeHtml, /ignore previous instructions/)
  assert.doesNotMatch(result.safeHtml, /<script|throw new Error/)
})

test('oversized and invalid inputs fail closed with structured errors', () => {
  assert.throws(() => createStrictPreview('<p>x</p>', { maxHtmlBytes: 0 }), (error) => error instanceof StrictPreviewError && error.code === 'invalid-limit')
  assert.throws(() => createStrictPreview('<p>x</p>', { mode: 'other' }), (error) => error instanceof StrictPreviewError && error.code === 'invalid-mode')
  assert.throws(() => createStrictPreview('x'.repeat(32), { maxHtmlBytes: 16 }), (error) => error instanceof StrictPreviewError && error.code === 'html-too-large')
  assert.throws(() => createStrictPreview(null), (error) => error instanceof StrictPreviewError && error.code === 'invalid-html')
})

test('finding output is bounded and explicitly reports truncation', () => {
  const result = createStrictPreview('<img src="https://one.invalid"><img src="https://two.invalid"><img src="https://three.invalid">', { maxFindings: 1 })
  assert.equal(result.findings.length, 1)
  assert.equal(result.findings[0].code, 'findings-truncated')
})
