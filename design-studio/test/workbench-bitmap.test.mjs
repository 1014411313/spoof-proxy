import assert from 'node:assert/strict'
import test from 'node:test'
import { createStrictPreview, isSafeInlineBitmap } from '../src/content-security/index.mjs'
import { packageWorkspacePreview, PREVIEW_CSP, resolveWorkspaceResource } from '../src/preview-runtime/index.mjs'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const jpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYxLjE5LjEwMQD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABMAAEBAAAAAAAAAAAAAAAAAAAABwEBAQAAAAAAAAAAAAAAAAAABQcQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAACAAQDASIAAhEAAxEA/9oADAMBAAIRAxEAPwCOAL+Lf//Z'
const vp8 = 'data:image/webp;base64,UklGRjgAAABXRUJQVlA4ICwAAACQAQCdASoEAAIAAgA0JaACdLoAA5gA/vmTb/+QH/+QH/+QH/8gP+IXeyAwAA=='
const vp8l = 'data:image/webp;base64,UklGRhwAAABXRUJQVlA4TA8AAAAvA0AAAAcQ0f/+ByKi/wEA'
const vp8x = 'data:image/webp;base64,UklGRlwAAABXRUJQVlA4WAoAAAAQAAAAAwAAAQAAQUxQSAkAAAAAf39/f39/f38AVlA4ICwAAACQAQCdASoEAAIAAgA0JaACdLoAA5gA/vmTb/+QH/+QH/+QH/8gP+IXeyAwAA=='

function changed(url, edit) {
  const [prefix, base64] = url.split(',')
  const bytes = Buffer.from(base64, 'base64')
  edit(bytes)
  return `${prefix},${bytes.toString('base64')}`
}

function sizedJpeg(size) {
  const [prefix, base64] = jpeg.split(',')
  const bytes = Buffer.from(base64, 'base64')
  const comments = []
  for (let left = size - bytes.length; left > 0;) {
    const chunk = Buffer.alloc(Math.min(left, 60_000), 0x20)
    chunk.writeUInt16BE(0xfffe)
    chunk.writeUInt16BE(chunk.length - 2, 2)
    comments.push(chunk)
    left -= chunk.length
  }
  return `${prefix},${Buffer.concat([bytes.subarray(0, 2), ...comments, bytes.subarray(2)]).toString('base64')}`
}

async function preview(html) {
  const reads = []
  const model = await packageWorkspacePreview({
    html, root: '/synthetic', entry: 'copy.html',
    adapter: { readFile(path) { reads.push(path); return null } },
  })
  assert.deepEqual(reads, [])
  assert.equal(model.resourceCount, 0)
  assert.equal(model.frame.sandbox, 'allow-scripts')
  assert.equal(model.frame.referrerPolicy, 'no-referrer')
  assert.equal(model.frame.allow, '')
  assert.equal(model.scriptPolicy, 'strip')
  assert.ok(model.frame.srcdoc.includes(`content="${PREVIEW_CSP}"`))
  assert.match(PREVIEW_CSP, /img-src data:;/)
  assert.match(PREVIEW_CSP, /connect-src 'none'; frame-src 'none'/)
  return model
}

test('保存后的 PNG、JPEG、静态 WebP 经严格清洗及真实预览后保持原始 img src', async () => {
  const urls = [png, jpeg, vp8, vp8l, vp8x]
  const html = urls.map((url) => `<img alt="替换图片" src="${url}">`).join('')
  const strict = createStrictPreview(html, { mode: 'reject' })
  assert.equal(strict.safeHtml, html)
  assert.equal(strict.isolation.scriptsAllowed, false)
  assert.deepEqual(strict.findings, [])
  const model = await preview(html)
  assert.equal(model.degraded, false)
  assert.ok(model.srcdoc.includes(html))
  for (const url of urls) {
    assert.equal(isSafeInlineBitmap(url), true)
    assert.throws(() => resolveWorkspaceResource(url), { code: 'external-resource' })
  }
})

test('以解码后的实际字节限制 200 KiB，非规范 Base64 即使能解码也不能通过', async () => {
  const limit = 200 * 1024
  const exact = sizedJpeg(limit)
  const oversized = sizedJpeg(limit + 1)
  assert.equal(exact.length, oversized.length)
  await assert.rejects(preview(`<img src="${exact}"><img src="${oversized}">`), { code: 'html-too-large' })
  const accepted = await preview(`<img src="${exact}">`)
  assert.ok(accepted.srcdoc.includes(`<img src="${exact}">`))
  assert.equal(accepted.degraded, false)
  const model = await preview(`<img src="${oversized}">`)
  assert.ok(model.srcdoc.includes('<img>'))
  assert.equal(model.degraded, true)
  assert.deepEqual(model.findings, [{ code: 'dangerous-url', element: 'img', attribute: 'src', action: 'removed' }])
  const unusedBits = png.replace(/I=$/, 'J=')
  assert.deepEqual(Buffer.from(unusedBits.split(',')[1], 'base64'), Buffer.from(png.split(',')[1], 'base64'))
  for (const bad of [null, false, 123, {}, '', 'data:image/png;base64,', unusedBits, vp8.replace(/A==$/, 'B=='),
    png.slice(0, -1), png + '=', png + '\n', ' ' + png, png.replace('AAA', '=AA'), png.replace('AAA', ' A\t'),
    png.replace('+', '-'), png.replace('png;', 'PNG;'), png.replace('base64', 'base64;charset=utf-8'),
    png.replace(':', '&colon;'), png.replace('iVB', 'i&#86;B'), png + '#x', png + '?x', oversized]) {
    assert.equal(isSafeInlineBitmap(bad), false)
    if (typeof bad === 'string') assert.equal(createStrictPreview(`<img src="${bad}">`).safeHtml, '<img>')
  }
})

test('拒绝 MIME 错配、伪造或截断的文件头、错误块长、动画帧及尾随内容', async () => {
  const svgData = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64')
  const urls = [
    `data:image/svg+xml;base64,${svgData}`, `data:image/png;base64,${svgData}`,
    png.replace('png', 'gif'), png.replace('png', 'webp'), jpeg.replace('jpeg', 'png'), vp8.replace('webp', 'jpeg'),
    'data:image/png;base64,iVBORw0KGgo=', 'data:image/jpeg;base64,/9j/2Q==', 'data:image/webp;base64,UklGRgAAAABXRUJQ',
    changed(png, (b) => b.writeUInt32BE(0, 12)), changed(png, (b) => { b[29] ^= 1 }),
    changed(png, (b) => b.writeUInt32BE(0xffffffff, 33)), changed(jpeg, (b) => b.writeUInt16BE(1, 4)),
    changed(jpeg, (b) => b.writeUInt16BE(0, b.length - 2)), changed(vp8, (b) => b.writeUInt32LE(1, 4)),
    changed(vp8l, (b) => { b[20] = 0 }), changed(vp8x, (b) => { b[20] |= 2 }), changed(vp8x, (b) => { b[24] = 0 }),
    ...[png, jpeg, vp8, vp8l, vp8x].flatMap((url) => {
      const [prefix, payload] = url.split(',')
      const withTail = Buffer.concat([Buffer.from(payload, 'base64'), Buffer.from('tail')])
      return [url.slice(0, -4), `${prefix},${withTail.toString('base64')}`]
    }),
  ]
  const html = urls.map((url) => `<img src="${url}">`).join('')
  const strict = createStrictPreview(html, { mode: 'reject' })
  assert.equal(strict.blocked, true)
  assert.equal(strict.safeHtml, null)
  assert.equal(strict.findings.length, urls.length)
  assert.ok((await preview(html)).srcdoc.includes('<img>'.repeat(urls.length)))
})

test('三种格式都检查非零尺寸、单边 4096 和总像素 1600 万上限', () => {
  const jpegSize = (width, height) => changed(jpeg, (bytes) => {
    const sof = bytes.indexOf(Buffer.from([0xff, 0xc0]))
    bytes.writeUInt16BE(height, sof + 5)
    bytes.writeUInt16BE(width, sof + 7)
  })
  for (const bad of [
    changed(png, (b) => b.writeUInt32BE(0, 16)), changed(png, (b) => b.writeUInt32BE(4097, 20)),
    jpegSize(0, 1), jpegSize(4097, 1), jpegSize(4096, 4096),
    changed(vp8, (b) => b.writeUInt16LE(0, 26)), changed(vp8, (b) => b.writeUInt16LE(4097, 28)),
    changed(vp8l, (b) => b.writeUInt32LE(4096, 21)), changed(vp8x, (b) => b.writeUIntLE(4096, 24, 3)),
  ]) assert.equal(isSafeInlineBitmap(bad), false)
})

test('内联位图只限 SVG 外的 img src，不适用于其它资源、CSS、事件或外链', async () => {
  const html = [
    `<svg><image href="${png}" xlink:href="${png}"/><foreignObject><img src="${png}"></foreignObject></svg>`,
    `<img srcset="${png} 1x"><video poster="${jpeg}"></video><source src="${vp8l}">`,
    `<a href="${jpeg}">链接</a><input type="image" src="${png}"><link rel="stylesheet" href="${vp8}">`,
    `<p style="background:url(${png})">文字</p><style>.cover{background:url(${jpeg})}</style>`,
    '<img src="https://outside.invalid/a.png"><img src="//outside.invalid/b.jpg">',
    '<img src="blob:local"><img src="data:text/html;base64,QQ=="><img src="data:image/svg+xml,%3Csvg%3E">',
    `<img src="https://outside.invalid/" src="${png}"><script>untrusted()</script>`,
  ].join('')
  const strict = createStrictPreview(html)
  assert.doesNotMatch(strict.safeHtml, /data:|outside\.invalid|blob:|untrusted|\bsrc(?:set)?=/)
  const model = await preview(html + `<IMG SRC='${vp8x}' onerror="untrusted()">`)
  assert.doesNotMatch(model.srcdoc, /data:image\/(png|jpeg|svg)|outside\.invalid|untrusted/)
  assert.ok(model.srcdoc.includes(`<img src="${vp8x}">`))
  assert.equal((model.srcdoc.match(/src="data:image\//g) || []).length, 1)
})
