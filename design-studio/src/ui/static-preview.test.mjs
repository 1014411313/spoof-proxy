import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_PICKER_BRIDGE, packageWorkspacePreview, PREVIEW_CSP } from '../preview-runtime/index.mjs'
import { createStaticPreview } from './static-preview.mjs'

const size = { width: 390, height: 844 }
const { srcdoc, fingerprint } = await packageWorkspacePreview({
  html: '<!doctype html><html><head><title>示例</title></head><body><main>真实项目</main></body></html>',
  root: '/workspace/project', entry: 'index.html', requestId: 'static-preview-test',
})

test('only accepts a bounded runtime package with the expected policy and default bridge', async () => {
  const policy = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`
  for (const invalid of [
    '<main>真实项目</main>', null, undefined,
    srcdoc.replace(policy, ''), srcdoc.replace(policy, policy + policy),
    srcdoc.replace('<head>', '<head><title>先于安全策略</title>'),
    srcdoc.replace(DEFAULT_PICKER_BRIDGE, 'window.run()'),
    srcdoc.replace(fingerprint, 'invalid'), srcdoc.replace('"version":1', '"version":0'),
    srcdoc.replace('};' + DEFAULT_PICKER_BRIDGE, '};window.run();' + DEFAULT_PICKER_BRIDGE),
    srcdoc.replace('<main>', '<main oNcLiCk="window.run()">'),
    srcdoc.replace('<main>', '<script src="other.js"></script><main>'),
    srcdoc + '页'.repeat(700000),
  ]) {
    await assert.rejects(createStaticPreview(null, invalid, size), /安全预览|安全 HTML|其他脚本/)
  }
  await assert.rejects(createStaticPreview(null, srcdoc, size), /隔离解析/)
})

test('static rendering accepts attribute examples in text but not actual event attributes', async () => {
  const { srcdoc: page } = await packageWorkspacePreview({
    html: '<main>price online=1，示例 onclick=action</main>', entry: 'example.html',
  })
  await assert.rejects(createStaticPreview(null, page, size), /隔离解析/)
  await assert.rejects(createStaticPreview(null, page.replace('<main>', '<main onclick="action">'), size), /事件处理器/)
})

test('rejects invalid viewport sizes and pre-cancelled work without accessing the document', async () => {
  for (const [width, height] of [[63, 844], [390.5, 844], [390, 4097], [2049, 2048], ['390', 844]]) {
    await assert.rejects(createStaticPreview(null, srcdoc, { width, height }), /尺寸超限/)
  }
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(createStaticPreview(null, srcdoc, { ...size, signal: controller.signal }), /取消/)
})

test('never parses the page into the host document or a document that has a window', async () => {
  for (const owner of ['same', 'active']) {
    const doc = {
      defaultView: {},
      createElement(tag) {
        assert.equal(tag, 'template')
        return { content: { ownerDocument: owner === 'same' ? doc : { defaultView: {} } } }
      },
    }
    await assert.rejects(createStaticPreview(doc, srcdoc, size), /隔离解析/)
  }
})

function inertTemplate() {
  const html = {
    attributes: new Map(),
    setAttribute(name, value) { this.attributes.set(name, value) },
    querySelector: () => ({ getAttribute: name => name === 'content' ? PREVIEW_CSP : 'Content-Security-Policy', prepend() {} }),
    querySelectorAll: () => [],
  }
  const template = { content: { ownerDocument: { createElement: name => name === 'html' ? html : {} } } }
  return { html, template }
}

test('快照保留本页渐变和裁剪，拒绝外部引用', async () => {
  const { html, template } = inertTemplate()
  const attributes = Object.entries({ fill: 'url(#sky)', 'clip-path': 'url("#edge")', stroke: 'url(https://example.invalid/a#x)' }).map(([name, value]) => ({ name, value }))
  const node = { namespaceURI: 'http://www.w3.org/2000/svg', localName: 'rect', attributes,
    removeAttributeNode(attr) { attributes.splice(attributes.indexOf(attr), 1) } }
  html.querySelectorAll = () => [node]
  const stop = new Error('serialization')
  class XMLSerializer { serializeToString() { throw stop } }
  const doc = { defaultView: { XMLSerializer, CSSStyleSheet: class {} }, createElement: () => template }
  await assert.rejects(createStaticPreview(doc, srcdoc, size), error => error === stop)
  assert.deepEqual(attributes.map(a => a.name), ['fill', 'clip-path'])
})

test('static serialization receives only a valid root state, never a comment or child state', async () => {
  for (const [attribute, expected] of [[' data-state="paid"', { 'data-state': 'paid' }], ['', {}], [' data-state="bad value"', {}]]) {
    const page = await packageWorkspacePreview({
      html: `<!doctype html><!-- <html data-state="comment"> --><html${attribute}><head></head><body><main data-state="nested">订单</main></body></html>`,
      entry: 'index.html', requestId: 'static-state-test',
    })
    const { html, template } = inertTemplate()
    const serialized = new Error('stop at the XML serialization boundary')
    class XMLSerializer {
      serializeToString(node) {
        assert.equal(node, html)
        assert.deepEqual(Object.fromEntries(node.attributes), expected)
        assert.doesNotMatch(node.innerHTML, /<script|__AICODE_PREVIEW_CONFIG__/i)
        throw serialized
      }
    }
    const doc = { defaultView: { XMLSerializer, CSSStyleSheet: class {} }, createElement: () => template }
    await assert.rejects(createStaticPreview(doc, page.srcdoc, size), error => error === serialized)
  }
})

test('rejects blank, blocked, wrong-size or unreadable renders and releases temporary image and canvas', async () => {
  for (const [mode, reason] of [['blank', /可见/], ['blocked', /解码/], ['size', /尺寸异常/], ['readback', /禁止读取/]]) {
    const image = {
      naturalWidth: mode === 'size' ? 1 : size.width, naturalHeight: size.height,
      set src(value) { this.url = value; queueMicrotask(() => mode === 'blocked' ? this.onerror() : this.onload()) },
      removeAttribute() { this.url = '' },
    }
    const canvas = { getContext: () => ({
      fillRect() {}, drawImage() {},
      getImageData() {
        if (mode === 'readback') throw new Error('禁止读取')
        return { data: new Uint8ClampedArray(8) }
      },
    }) }
    const { html, template } = inertTemplate()
    const doc = {
      defaultView: { setTimeout, clearTimeout, CSSStyleSheet: class {}, XMLSerializer: class { serializeToString() { return '<html/>' } } },
      createElement: name => ({ template, img: image, canvas })[name],
    }
    await assert.rejects(createStaticPreview(doc, srcdoc, size), reason)
    assert.doesNotMatch(html.innerHTML, /<script|__AICODE_PREVIEW_CONFIG__/i)
    assert.equal(image.url, '')
    assert.equal(image.onload, null)
    assert.equal(image.onerror, null)
    assert.equal(canvas.width || 0, 0)
    assert.equal(canvas.height || 0, 0)
  }
})
