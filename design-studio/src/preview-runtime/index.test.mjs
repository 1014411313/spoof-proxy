import assert from 'node:assert/strict'
import test from 'node:test'
import { createHtmlExport } from '../export/html-document.mjs'
import {
  PreviewRuntimeError,
  createIframeMessageListener,
  createPreviewMessage,
  createRefreshPlan,
  createRefreshScheduler,
  packageWorkspacePreview,
  resolveWorkspaceResource,
  validateIframeMessage,
} from './index.mjs'

function fixtureAdapter(files, { realpaths = {} } = {}) {
  return {
    readFile(value) {
      const key = String(value)
      if (!files.has(key)) {
        const error = new Error(`missing ${key}`)
        error.code = 'ENOENT'
        throw error
      }
      return files.get(key)
    },
    ...(Object.keys(realpaths).length ? { realpath(value) { return realpaths[value] || value } } : {}),
  }
}

function expectCode(operation, code) {
  assert.throws(operation, error => error instanceof PreviewRuntimeError && error.code === code)
}

test('packages HTML and relative resources into an opaque sandbox model', async () => {
  const files = new Map([
    ['content://workspace/index.html', '<!doctype html><html><head><link rel="stylesheet" href="css/app.css"></head><body><img src="img/logo.svg"><script src="app.js"></script></body></html>'],
    ['content://workspace/css/app.css', 'body { background: url(../img/logo.svg) }'],
    ['content://workspace/img/logo.svg', '<svg><script>bad()</script><circle /></svg>'],
    ['content://workspace/app.js', 'window.ready = true']
  ])
  const model = await packageWorkspacePreview({ root: 'content://workspace', entry: 'index.html', adapter: fixtureAdapter(files) })
  assert.equal(model.sandbox, 'allow-scripts')
  assert.equal(model.frame.sandbox, 'allow-scripts')
  assert.equal(model.frame.referrerPolicy, 'no-referrer')
  assert.equal(model.resourceCount, 2)
  assert.ok(model.resourceMap['css/app.css'].startsWith('data:text/css;base64,'))
  assert.ok(model.resourceMap['img/logo.svg'].startsWith('data:image/svg+xml;base64,'))
  assert.match(model.srcdoc, /data-aicode-preview-bridge/)
  assert.equal((model.srcdoc.match(/data-aicode-preview-bridge/g) || []).length, 1)
  assert.doesNotMatch(model.srcdoc, /<script>bad\(\)<\/script>/)
  assert.doesNotMatch(model.srcdoc, /window\.ready = true/)
  assert.equal(model.sanitized, true)
  assert.equal(model.scriptPolicy, 'strip')
  assert.equal(model.findings.some(finding => finding.code === 'script-removed'), true)
  assert.equal(model.fingerprint, model.version)
})

test('strict sanitizer strips scripts, events, navigation, active URLs, and refuses executable modes', async () => {
  const files = new Map([['/workspace/index.html', '<!-- <head><title>comment</title></head> --><html><body><script>window.userCode=true</script><div onclick="alert(1)">safe</div><a href="javascript:alert(1)">link</a><style>body{background:url(https://outside.test/x.png)}</style></body></html>']])
  const model = await packageWorkspacePreview({ root: '/workspace', entry: 'index.html', adapter: fixtureAdapter(files) })
  assert.equal(model.sanitized, true)
  assert.equal(model.degraded, true)
  assert.doesNotMatch(model.srcdoc, /window\.userCode/)
  assert.doesNotMatch(model.srcdoc, /onclick=/i)
  assert.doesNotMatch(model.srcdoc, /href="javascript:/i)
  assert.doesNotMatch(model.srcdoc, /outside\.test/)
  assert.match(model.srcdoc, /<html><head><meta http-equiv="Content-Security-Policy"/)
  assert.equal((model.srcdoc.match(/Content-Security-Policy/g) || []).length, 1)
  await assert.rejects(packageWorkspacePreview({ root: '/workspace', entry: 'index.html', html: '<p>preview</p>', adapter: fixtureAdapter(files), scriptPolicy: 'allow' }), error => error.code === 'unsupported-script-policy')
})

test('saved snapshot reopens with text, styles and embedded image but not the old bridge or filesystem access', async () => {
  const adapter = fixtureAdapter(new Map([['/work/logo.png', new Uint8Array([1, 2, 3])]]))
  const first = await packageWorkspacePreview({ root: '/work', adapter, requestId: 'old-request', html: '<html><head><style>p{color:red}</style></head><body><p>示例 &amp; 文字</p><img src="logo.png"></body></html>' })
  let html = first.srcdoc
  const reads = []
  for (let i = 0; i < 2; i++) {
    const file = createHtmlExport({ screens: [{ id: 'demo', html }] }).content
    assert.doesNotMatch(file, /old-request|data-aicode-preview-bridge/)
    const reopened = await packageWorkspacePreview({ root: '/work', entry: 'exports/page.html', html: file, adapter: { readFile(path) { reads.push(path) } } })
    html = reopened.srcdoc
    assert.match(html, /<p>示例 &amp; 文字<\/p>/)
    assert.match(html, /<style>p\{color:red\}<\/style>/)
    assert.match(html, /src="data:image\/png;base64,AQID"/)
    assert.doesNotMatch(html, /snapshot-policy|<iframe/)
    assert.equal((html.match(/data-aicode-preview-bridge/g) || []).length, 1)
    assert.equal((html.match(/Content-Security-Policy/g) || []).length, 1)
  }
  const forged = createHtmlExport({ screens: [{ id: 'a', html: '<img src="other.png" onerror="bad()"><script>bad()</script><img src="https://example.invalid/b.png">' }] })
  const checked = await packageWorkspacePreview({ root: '/work', html: forged.content, adapter: { readFile(path) { reads.push(path) } } })
  assert.doesNotMatch(checked.srcdoc, /other\.png|bad\(\)|example\.invalid/)
  assert.deepEqual(reads, [])
})

test('only genuine sibling HTML links survive as inert prototype metadata', async () => {
  const rejected = ['.secret.html', '../page.html', 'sub/page.html', '/page.html', 'https://example.test/page.html', '%2fpage.html', 'page.html?x=1', 'page.html#next', 'bad.js']
  const html = '<a data-aicode-page="fake.html" href="./详情.html">详情</a><a href="Review-2.HTM">Next</a>'
    + rejected.map((path) => `<a href="${path}" data-aicode-page="forged.html">No</a>`).join('')
  const model = await packageWorkspacePreview({ root: '/workspace', entry: 'pages/index.html', html, adapter: fixtureAdapter(new Map()) })
  assert.deepEqual([...model.srcdoc.matchAll(/data-aicode-page="([^"]*)"/g)].map((match) => match[1]), ['详情.html', 'Review-2.HTM'])
  assert.doesNotMatch(model.srcdoc, /<a\b[^>]*\shref\s*=/i)
  assert.equal(model.resourceCount, 0)
})

test('local page links alone are usable without a warning, but removed actions still count', async () => {
  const link = '<a href="./详情.html">查看详情</a>'
  const normal = await packageWorkspacePreview({ root: '/work', html: link })
  assert.equal(normal.degraded, false)
  assert.deepEqual(normal.skippedResources, [])
  assert.deepEqual(normal.findings, [{ code: 'navigation-rewritten', element: 'a', attribute: 'href', action: 'rewritten' }])
  assert.match(normal.srcdoc, /<a data-aicode-page="详情.html">查看详情<\/a>/)
  const restricted = await packageWorkspacePreview({ root: '/work', html: link + '<script>hidden()</script>' })
  assert.equal(restricted.degraded, true)
  assert.deepEqual(restricted.skippedResources, [])
  assert.doesNotMatch(restricted.srcdoc, /hidden\(\)/)
})

test('missing relative files never trigger a fallback read or hide an entry or verification failure', async () => {
  const adapter = {
    realpath(path) {
      if (path === '/work') return path
      throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    },
    readFile() { assert.fail('must not read an unverified path') },
  }
  const root = '/work'
  const html = '<p>正文</p><img src="absent.png">'
  const preview = await packageWorkspacePreview({ root, html, adapter })
  assert.match(preview.srcdoc, /<p>正文<\/p>/)
  assert.doesNotMatch(preview.srcdoc, /absent\.png/)
  assert.equal(preview.degraded, true)
  assert.deepEqual(preview.skippedResources, [{ path: 'absent.png', reason: 'not-found' }])
  await assert.rejects(packageWorkspacePreview({ root, adapter }), { code: 'entry-not-found' })
  await assert.rejects(packageWorkspacePreview({ root: '/other', html, adapter }), { code: 'adapter-error' })
  adapter.realpath = path => {
    if (path === root) return path
    throw Object.assign(new Error('denied'), { code: 'EACCES' })
  }
  await assert.rejects(packageWorkspacePreview({ root, html, adapter }), { code: 'adapter-error' })
})

test('inline SVG paint references stay local while external SVG urls are still stripped', async () => {
  const html = '<!doctype html><html><body><svg viewBox="0 0 10 10"><defs><linearGradient id="sky"><stop stop-color="#cceadf"/></linearGradient></defs><path fill="url(#sky)" d="M0 0h10v10H0z"/><rect style="fill:url(#sky)" width="4" height="4"/><image xlink:href="#sky" width="1" height="1"/></svg><div style="background:url(https://outside.test/x.png)">x</div></body></html>'
  const model = await packageWorkspacePreview({ root: '/work', entry: 'index.html', adapter: fixtureAdapter(new Map([['/work/index.html', html]])), requestId: 'svg-local', html })
  const out = model.srcdoc
  assert.match(out, /fill="url\(#sky\)"/)
  assert.match(out, /style="fill:url\(#sky\)"/)
  assert.match(out, /xlink:href="#sky"/)
  assert.doesNotMatch(out, /outside\.test/)
})

test('local CSS is bundled but external CSS fetches are stripped and reported', async () => {
  const files = new Map([
    ['/workspace/index.html', '<link rel="stylesheet" href="css/site.css">'],
    ['/workspace/css/site.css', 'body { background: url(https://outside.test/pixel.png) }'],
  ])
  const model = await packageWorkspacePreview({ root: '/workspace', entry: 'index.html', adapter: fixtureAdapter(files) })
  assert.equal(model.degraded, true)
  assert.doesNotMatch(model.srcdoc, /outside\.test/)
  assert.equal(model.findings.some(finding => finding.code === 'external-resource'), true)
})

test('rejects external, dangerous, nested, and boundary-crossing resources', async () => {
  const adapter = fixtureAdapter(new Map([
    ['/workspace/index.html', '<img src="../secret.png">'],
  ]))
  const traversal = await packageWorkspacePreview({ root: '/workspace', entry: 'index.html', adapter })
  assert.doesNotMatch(traversal.srcdoc, /secret\.png|src="\.\./)
  assert.equal(traversal.degraded, true)
  expectCode(() => resolveWorkspaceResource('javascript:alert(1)', { root: '/workspace', page: 'index.html' }), 'dangerous-scheme')
  expectCode(() => resolveWorkspaceResource('https://example.test/x.css', { root: '/workspace', page: 'index.html' }), 'external-resource')
  const nestedFrame = await packageWorkspacePreview({ root: '/workspace', entry: 'index.html', html: '<iframe src="page.html"><b>nested</b></iframe>', adapter })
  assert.doesNotMatch(nestedFrame.srcdoc, /<iframe/i)
  assert.equal(nestedFrame.findings.some(finding => finding.code === 'embedded-content-removed'), true)
})

test('enforces HTML limits and explicitly reports resource degradation', async () => {
  const files = new Map([
    ['/workspace/index.html', '<img src="a.bin"><img src="b.bin"><script src="missing.js">unsafe inline fallback</script>'],
    ['/workspace/a.bin', '12345'],
    ['/workspace/b.bin', '67890'],
  ])
  const oversized = await packageWorkspacePreview({ root: '/workspace', entry: 'index.html', adapter: fixtureAdapter(files), maxResourceBytes: 4 })
  assert.equal(oversized.degraded, true)
  assert.equal(oversized.skippedResources[0].reason, 'resource-too-large')
  assert.doesNotMatch(oversized.srcdoc, /src="a\.bin"/)
  assert.doesNotMatch(oversized.srcdoc, /missing\.js|unsafe inline fallback/)
  const total = await packageWorkspacePreview({ root: '/workspace', entry: 'index.html', adapter: fixtureAdapter(files), maxResourceBytes: 8, maxTotalResourceBytes: 8 })
  assert.equal(total.degraded, true)
  const capped = await packageWorkspacePreview({ root: '/workspace', entry: 'index.html', adapter: fixtureAdapter(files), maxResources: 1 })
  assert.equal(capped.degraded, true)
  const tooLargeHtml = '<html>'.repeat(20)
  await assert.rejects(packageWorkspacePreview({ root: '/workspace', entry: 'index.html', html: tooLargeHtml, adapter: fixtureAdapter(files), maxHtmlBytes: 8 }), error => error.code === 'html-too-large')
  await assert.rejects(packageWorkspacePreview({ root: '/workspace', entry: 'index.html', html: '<p>small</p>', adapter: fixtureAdapter(files), maxSrcdocBytes: 32 }), error => error.code === 'srcdoc-too-large')
})

test('rejects adapter paths or symlinks outside the workspace', async () => {
  const files = new Map([
    ['/workspace/index.html', '<img src="logo.png">'],
    ['/workspace/logo.png', 'x'],
  ])
  const adapter = fixtureAdapter(files, { realpaths: { '/workspace': '/workspace', '/workspace/index.html': '/outside/index.html' } })
  await assert.rejects(packageWorkspacePreview({ root: '/workspace', entry: 'index.html', adapter }), error => error.code === 'resource-out-of-scope')
  const escaping = {
    ...fixtureAdapter(files),
    resolve() { return '/outside/logo.png' },
  }
  await assert.rejects(packageWorkspacePreview({ root: '/workspace', entry: 'index.html', adapter: escaping }), error => error.code === 'resource-out-of-scope')
})

test('validates sandbox message source, origin, schema, and size', () => {
  const source = {}
  const valid = createPreviewMessage('preview:ready', { title: 'Preview', viewport: { width: 390, height: 844 }, capabilities: ['sandbox'] })
  assert.equal(validateIframeMessage(valid).ok, true)
  assert.equal(validateIframeMessage({ ...valid, channel: 'other' }).ok, false)
  assert.equal(validateIframeMessage({ ...valid, payload: { viewport: {} } }).ok, false)
  assert.equal(validateIframeMessage({ ...valid, payload: { title: 'x'.repeat(9000) } }).ok, false)
  const listenerEvents = []
  const invalid = []
  const target = {
    handlers: new Set(),
    addEventListener(type, handler) { if (type === 'message') this.handlers.add(handler) },
    removeEventListener(type, handler) { if (type === 'message') this.handlers.delete(handler) },
    emit(event) { return [...this.handlers].map(handler => handler(event)) },
  }
  const listener = createIframeMessageListener({ eventTarget: target, iframeWindow: source, onMessage: message => listenerEvents.push(message), onInvalid: result => invalid.push(result.code) })
  target.emit({ source, origin: 'https://attacker.test', data: valid })
  target.emit({ source: {}, origin: 'null', data: valid })
  target.emit({ source, origin: 'null', data: valid })
  assert.deepEqual(invalid, ['origin-mismatch', 'source-mismatch'])
  assert.equal(listenerEvents.length, 1)
  listener.dispose()
  assert.equal(target.handlers.size, 0)
})

test('coalesces refresh plans by version and changed paths', () => {
  assert.equal(createRefreshPlan({ previousVersion: 'same', nextVersion: 'same' }).refresh, false)
  const plan = createRefreshPlan({ root: '/workspace', previousVersion: 'a', nextVersion: 'b', changedPaths: ['/workspace/index.html', 'css/app.css', 'css/app.css'] })
  assert.equal(plan.reason, 'version-changed')
  assert.deepEqual(plan.changedPaths, ['css/app.css', 'index.html'])
  const events = []
  const clock = {
    next: 1,
    callbacks: new Map(),
    setTimeout(callback) { const id = this.next++; this.callbacks.set(id, callback); return id },
    clearTimeout(id) { this.callbacks.delete(id) },
    tick() { for (const [id, callback] of [...this.callbacks]) { this.callbacks.delete(id); callback() } },
  }
  const scheduler = createRefreshScheduler({ root: '/workspace', debounceMs: 0, clock, onRefresh: value => events.push(value) })
  scheduler.schedule({ version: 'one', changedPaths: ['index.html'] })
  scheduler.schedule({ version: 'two', changedPaths: ['css/app.css'] })
  scheduler.flush()
  assert.equal(events.length, 1)
  assert.deepEqual(events[0].changedPaths, ['css/app.css', 'index.html'])
  assert.equal(events[0].version, 'two')
})
