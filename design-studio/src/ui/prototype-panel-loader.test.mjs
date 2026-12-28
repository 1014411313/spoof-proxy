import assert from 'node:assert/strict'
import test from 'node:test'

import { DEFAULT_PICKER_BRIDGE, PREVIEW_CSP } from '../preview-runtime/index.mjs'
import {
  createPrototypeLinksPanelLoader,
  createPrototypePanelLoader,
  extractSafePageLinks,
} from './prototype-panel-loader.mjs'

const bridge = `window.__AICODE_PREVIEW_CONFIG__={"version":1};${DEFAULT_PICKER_BRIDGE}`
const safeHtml = `<html><head><meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"></head><body><a href="#" data-aicode-page="details.html">详情</a><script data-aicode-preview-bridge>${bridge}</script></body></html>`

async function mounted(createLoader, context, feature = { mount(_root, value) { return value } }) {
  let received
  const wrapped = {
    mount(root, value) {
      received = value
      return feature.mount?.(root, value)
    },
  }
  const loader = await createLoader({ loadModule: async () => wrapped })()
  loader.mount({ append() {} }, context)
  return received
}

test('factory defaults to prototype UI module and requires a mount export', async () => {
  assert.match(createPrototypePanelLoader.toString(), /prototype-ui\/index\.mjs/)
  await assert.rejects(
    createPrototypePanelLoader({ loadModule: async () => ({}) })(),
    /prototype-ui panel requires a mount export/,
  )
  await assert.rejects(
    createPrototypeLinksPanelLoader({ loadModule: async () => ({}) })(),
    /prototype-links panel requires a mount export/,
  )
})

test('accepts safe PNG screen data and only forwards bounded screen metadata', async () => {
  const dataUrl = 'data:image/png;base64,iVBORw0KGgo='
  const result = await mounted(createPrototypePanelLoader, {
    getExportScreens() {
      return [
        { id: 'home', title: '首页', width: 390, height: 844, html: safeHtml, unexpected: '<script>bad()</script>' },
        { id: 'huge', title: '超限', width: 8192, height: 8192, html: safeHtml },
      ]
    },
    renderPreviewPng: async () => dataUrl,
    getCurrentPreviewSource: () => ({ kind: 'file', url: '/workspace/app/index.html', title: '首页' }),
    navigate: () => {},
    onOpenPath: async () => true,
  })

  assert.equal(result.safePrototypePreview, true)
  assert.deepEqual(result.prototypeScreens, [{ id: 'home', title: '首页', width: 390, height: 844, html: safeHtml }])
  assert.equal(result.renderPreviewPng instanceof Function, true)
  assert.equal(result.currentSourcePath, '/workspace/app/index.html')
  assert.equal(result.canOpenCurrentPage, true)
})

test('extracts only explicit same-directory HTML file attributes from a verified safe preview', () => {
  const html = `<html><head><meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"></head><body><!-- <a data-aicode-page="comment.html"> --><a data-aicode-page="details.html">详情</a><a data-aicode-page="../secret.html">bad</a><a data-aicode-page="//evil.test/a.html">bad</a><a data-aicode-page="?next.html">bad</a><a data-aicode-page=".hidden.html">bad</a><script data-aicode-preview-bridge>${bridge}</script><a data-aicode-page="details.html">重复</a></body></html>`
  assert.deepEqual(extractSafePageLinks(html), [{ filename: 'details.html', label: 'details.html' }])
  assert.deepEqual(extractSafePageLinks(html.replace(PREVIEW_CSP_META, '')), [])
  assert.deepEqual(extractSafePageLinks('<a data-aicode-page="details.html">x</a>'), [])
})

const PREVIEW_CSP_META = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`

test('routes manual page opens to same source directory and refuses unsafe filenames', async () => {
  const calls = []
  const context = {
    getExportScreens: () => [{ id: 'home', title: '首页', width: 390, height: 844, html: safeHtml }],
    getCurrentPreviewSource: () => ({ kind: 'file', url: '/workspace/app/index.html' }),
    onOpenPath: async (request) => { calls.push(request); return request.path.endsWith('/details.html') },
    navigate: (panel) => calls.push({ navigate: panel }),
  }
  const result = await mounted(createPrototypeLinksPanelLoader, context)
  assert.equal(result.safePageLinks.length, 1)
  assert.deepEqual(await result.onOpenSafePage('details.html'), true)
  assert.equal(await result.onOpenSafePage('../outside.html'), false)
  assert.deepEqual(calls, [{ path: '/workspace/app/details.html', fromPreview: true }])
  assert.equal(await result.onOpenCurrentPage(), false)
  assert.deepEqual(calls[1], { path: '/workspace/app/index.html', refreshPreview: true })
  assert.equal(result.navigate, context.navigate)
  assert.match(result.prototypeLinksNotice, /不绘制推测连线/)
})

test('refreshes the active screen rather than the one that was active at mount', async () => {
  let url = '/workspace/app/index.html'
  const calls = []
  const result = await mounted(createPrototypePanelLoader, {
    getCurrentPreviewSource: () => ({ url }),
    onOpenPath: async request => { calls.push(request); return true },
  })
  url = '/workspace/app/details.html'
  assert.equal(await result.onOpenCurrentPage(), true)
  url = '/workspace/other/index.html'
  assert.equal(await result.onOpenCurrentPage(), false)
  assert.deepEqual(calls, [{ path: '/workspace/app/details.html', refreshPreview: true }])
})

test('handles missing or throwing host screen APIs as visible errors without inventing screens', async () => {
  const missing = await mounted(createPrototypePanelLoader, {})
  assert.deepEqual(missing.prototypeScreens, [])
  assert.equal(missing.prototypePreviewError, '')

  const failed = await mounted(createPrototypeLinksPanelLoader, {
    getExportScreens() { throw new Error('preview unavailable') },
  })
  assert.deepEqual(failed.prototypeScreens, [])
  assert.equal(failed.prototypePreviewError, 'preview unavailable')
  assert.match(failed.prototypeLinksNotice, /preview unavailable/)
})
