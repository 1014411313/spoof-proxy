import assert from 'node:assert/strict'
import test from 'node:test'
import { buildLivePage } from '../src/browser/live.mjs'

const root = '/workspace/project'
const entry = `${root}/index.html`

function fixture(html, files = {}, resolvePath = (path) => path) {
  const calls = []
  const operation = async (method, args) => {
    const path = args.path
    calls.push([method, args])
    if (path === entry) return typeof html === 'string' ? { content: html } : html
    const value = files[path.slice(root.length + 1)]
    if (value === undefined) throw new Error('missing')
    if (typeof value !== 'string') return value
    return method === 'fs.read' ? { content: value } : { base64: value }
  }
  return { run: (path = entry) => buildLivePage({ path, operation, resolvePath }), calls }
}

test('live keeps inline handlers, local scripts, data blocks and styles, without adding a messaging channel', async () => {
  const { run, calls } = fixture(`<!DOCTYPE html><html lang="zh-CN"><head>
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>试用</title>
    <style>.counter { color: red }</style><script defer src="./button.js?v=1"></script>
    </head><body class="demo"><button onclick="count++" data-label="a &amp; b">+1</button>
    <script type="application/json" id="data">{"count":1}</script><script>let count = 1; if (count < 2) count++</script>
    <script type="module" src="module.mjs"></script></body></html>`, {
    'button.js': `document.querySelector('button').addEventListener('click', () => count++)`,
    'module.mjs': `document.body.classList.add('loaded')`,
  })
  const { srcdoc, skipped } = await run()
  assert.equal(skipped, 0)
  assert.deepEqual(calls, [
    ['fs.read', { path: entry }], ['fs.read', { path: `${root}/button.js` }], ['fs.read', { path: `${root}/module.mjs` }],
  ])
  assert.match(srcdoc, /^<!doctype html><html lang="zh-CN"><head><meta http-equiv="Content-Security-Policy"/u)
  for (const policy of ['default-src', 'connect-src', 'form-action', 'base-uri', 'frame-src', 'object-src', 'worker-src']) {
    assert.ok(srcdoc.includes(`${policy} 'none'`))
  }
  assert.match(srcdoc, /script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:/u)
  assert.match(srcdoc, /<meta name="viewport" content="width=device-width, initial-scale=1">/u)
  assert.match(srcdoc, /<style>\.counter \{ color: red \}<\/style>/u)
  assert.match(srcdoc, /<body class="demo"><button onclick="count\+\+" data-label="a &amp; b">/u)
  assert.match(srcdoc, /<script type="application\/json" id="data">\{"count":1\}<\/script>/u)
  assert.match(srcdoc, /if \(count < 2\) count\+\+/u)
  assert.match(srcdoc, /<script type="module">document\.body\.classList\.add\('loaded'\)/u)
  assert.ok(srcdoc.indexOf(`document.querySelector('button')`) > srcdoc.indexOf('</button>'))
  assert.doesNotMatch(srcdoc, /unsafe-eval|allow-same-origin|aicode|postMessage|<script[^>]*\bsrc=/iu)
})

test('CSS dependencies are relative to the source stylesheet, reusable and bounded on cycles', async () => {
  const { run, calls } = fixture(`<link rel="stylesheet" href="css/main.css" media="screen">
    <img src="logo%20image.png?v=2"><picture><source srcset="img/a.webp 1x, img/b.webp 2x"></picture>
    <div style="background-image:url('logo%20image.png')"></div>`, {
    'css/main.css': `@import url('./theme.css') screen; .logo{background:url(../logo%20image.png)} .x{filter:url(#effect)}`,
    'css/theme.css': `@import "main.css"; @font-face{font-family: demo; src:url(../fonts/test.woff2) format('woff2')}`,
    'fonts/test.woff2': 'QUJD', 'logo image.png': 'YWJj', 'img/a.webp': 'MTIz', 'img/b.webp': 'NDU2',
  })
  const { srcdoc, skipped } = await run()
  assert.equal(skipped, 1)
  assert.match(srcdoc, /<style media="screen">@media screen\{/u)
  assert.match(srcdoc, /data:font\/woff2;base64,QUJD/u)
  assert.match(srcdoc, /filter:url\(#effect\)/u)
  assert.equal(srcdoc.match(/data:image\/png;base64,YWJj/gu).length, 3)
  assert.match(srcdoc, /srcset="data:image\/webp;base64,MTIz 1x, data:image\/webp;base64,NDU2 2x"/u)
  assert.doesNotMatch(srcdoc, /@import|<link|logo%20image/u)
  assert.deepEqual(calls.filter(([, args]) => args.path.endsWith('logo image.png')), [['fs.readBinary', { path: `${root}/logo image.png` }]])
  assert.equal(calls.length, 7)
})

test('external or forbidden references are removed without invoking operations outside the entry directory', async () => {
  const { run, calls } = fixture(`<meta http-equiv="refresh" content="0;url=https://external.invalid/">
    <base href="https://external.invalid/"><link rel="preconnect" href="//external.invalid">
    <iframe srcdoc="other"></iframe><object data="outer.html"></object><embed src="a.pdf">
    <link rel="stylesheet" href="https://external.invalid/styles.css"><script src="//external.invalid/script.js"></script>
    <script src="file:///other.js"></script><script src="data:text/javascript,ignored"></script>
    <img src="/%2fother.png"><img src="/root.png"><img src="../other.png"><img src="%2e%2e/other.png">
    <img src="..&sol;other.png"><img src=".private/logo.png"><img src="not-allowed.zip">
    <script src="hidden.js"></script><img src="blocked.png"><img src="a.css"><script src="script.png"></script>
    <style>@import "https://external.invalid/other.css"; div{background:url(//external.invalid/image.png)}</style>
    <a href="https://external.invalid/" target="_blank" ping="//external.invalid">外站</a><a href="#local">页内</a>
    <form action="https://external.invalid/"><button formaction="other.html">确认</button></form>`, {}, path => {
    if (path.endsWith('/blocked.png')) throw new Error('path denied')
    if (path.endsWith('/hidden.js')) return '/workspace/other/path.js'
    return path
  })
  const { srcdoc, skipped } = await run()
  assert.ok(skipped >= 20)
  assert.deepEqual(calls, [['fs.read', { path: entry }]])
  assert.doesNotMatch(srcdoc, /external\.invalid|<base|<script|<iframe|<object|<embed|<link|@import|http-equiv="refresh"|action=|target=|ping=/iu)
  assert.match(srcdoc, /<a href="#local">页内<\/a>/u)
  assert.match(srcdoc, /<form><button>确认<\/button><\/form>/u)
})

test('direct bridge and cross-window handlers are omitted while unrelated controls remain interactive', async () => {
  const { run } = fixture(`<script>window.parent.postMessage('x','*')</script><script>window.aicode.call()</script>
    <script src="bridge.js"></script><script>window.open('other.html')</script>
    <button onclick="Android.invoke()">a</button><button onclick="parent&#46;postMessage('x')">b</button>
    <button onclick="this.textContent='ok'">c</button>`, { 'bridge.js': 'window.webkit.messageHandlers.open()' })
  const { srcdoc, skipped } = await run()
  assert.equal(skipped, 6)
  assert.doesNotMatch(srcdoc, /aicode|postMessage|Android|messageHandlers|window\.open|<script/iu)
  assert.match(srcdoc, /onclick="this.textContent='ok'"/u)
})

test('script and stylesheet text cannot prematurely close their inlined element', async () => {
  const { run } = fixture(`<link rel=stylesheet href=theme.css><script src=app.js></script>`, {
    'theme.css': `p::before { content: '</STYLE><p>' }`,
    'app.js': `const example = '</ScRiPt><img src="sample.png">'`,
  })
  const { srcdoc, skipped } = await run()
  assert.equal(skipped, 0)
  assert.equal(srcdoc.match(/<\/script>/giu).length, 1)
  assert.equal(srcdoc.match(/<\/style>/giu).length, 1)
  assert.ok(srcdoc.includes('<\\/ScRiPt>'))
  assert.ok(srcdoc.includes('<\\/STYLE>'))
})

test('empty style targets and inert JSON remain available to local controls', async () => {
  const { run } = fixture(`<style id="theme"></style><script type="application/json" id="options">["Android"]</script>
    <script>document.querySelector('#theme').textContent = 'p { color: blue }'</script><p>示例</p>`)
  const { srcdoc, skipped } = await run()
  assert.equal(skipped, 0)
  assert.match(srcdoc, /<style id="theme"><\/style>/u)
  assert.match(srcdoc, /<script type="application\/json" id="options">\["Android"\]<\/script>/u)
  assert.match(srcdoc, /document\.querySelector\('#theme'\)\.textContent/u)
})

test('invalid, truncated and over-budget entry documents fail before any resource read', async () => {
  for (const input of [{}, null, { content: 3 }, { content: '<script src="file.js"></script>', truncated: true }, '中'.repeat(180000)]) {
    const { run, calls } = fixture(input)
    await assert.rejects(run(), /截断|内容|512 KiB/u)
    assert.deepEqual(calls, [['fs.read', { path: entry }]])
  }
  const { run, calls } = fixture('')
  for (const path of ['index.html', '/r/index.css', 'https://external.invalid/index.html', '/r/index.html?x']) {
    await assert.rejects(run(path), /入口/u)
  }
  assert.deepEqual(calls, [])
  await assert.rejects(fixture(`<div title="${'&'.repeat(460000)}"></div>`).run(), /2 MiB/u)
})

test('failed and truncated resources are skipped, cached and never returned as partial executable content', async () => {
  const { run, calls } = fixture(`<script src="a.js"></script><script src="large.js"></script>
    <link rel=stylesheet href=absent.css><link rel=stylesheet href=absent.css>
    <img src="a.png"><img src="bad.png"><img src="large.png"><img src="data:image/png;base64,YWJj">`, {
    'a.js': { content: 'alert(1)', truncated: true }, 'large.js': '中'.repeat(180000),
    'a.png': { base64: 'QUJD', truncated: true }, 'bad.png': { base64: '???=' },
    'large.png': Buffer.alloc(512 * 1024 + 1).toString('base64'),
  })
  const { srcdoc, skipped } = await run()
  assert.equal(skipped, 7)
  assert.equal(calls.filter(([, args]) => args.path.endsWith('absent.css')).length, 1)
  assert.doesNotMatch(srcdoc, /alert|<script|<link|QUJD|中/u)
  assert.match(srcdoc, /<img src="data:image\/png;base64,YWJj">/u)
})

test('different resource reads, cumulative bytes and repeated expansions are bounded per page', async () => {
  const { run, calls } = fixture(Array.from({ length: 40 }, (_, index) => `<img src="${index}.png">`).join(''))
  assert.equal((await run()).skipped, 40)
  assert.equal(calls.length, 33)
  const b64 = Buffer.alloc(512 * 1024).toString('base64')
  const large = fixture('<img src="a.png"><img src="b.png"><img src="c.png"><img src="b.png">', {
    'a.png': b64, 'b.png': b64, 'c.png': 'YWJj',
  })
  const { srcdoc, skipped } = await large.run()
  assert.equal(skipped, 2)
  assert.equal(large.calls.length, 3)
  assert.equal(srcdoc.match(/data:image\/png;base64,/gu).length, 2)
  assert.ok(Buffer.byteLength(srcdoc) <= 2 * 1024 * 1024)
})
