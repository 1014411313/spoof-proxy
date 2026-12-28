import assert from 'node:assert/strict'
import test from 'node:test'
import * as feature from '../features/element-edit/index.mjs'
import { DEFAULT_PICKER_BRIDGE, packageWorkspacePreview, PREVIEW_CSP } from '../preview-runtime/index.mjs'
import { createElementEditPanelLoader } from './element-edit-panel-loader.mjs'

const requestId = 'copy-request'
const scope = { workspace: '/workspace', contextKey: 'copy-context', sessionId: 'copy-session' }
const preview = await packageWorkspacePreview({
  root: scope.workspace, entry: 'index.html', requestId,
  html: '<html><head></head><body><h1 id="title">原文</h1><button>确定</button></body></html>',
})

function fixtureDocument() {
  const inert = { createElement: name => name === 'html' ? html : { style: styleFor(new Map()) } }
  function styleFor(attrs) {
    const values = new Map()
    return {
      setProperty(key, value) { values.set(key, value); attrs.set('style', `${key}: ${value};`) },
      getPropertyValue(key) { return values.get(key) },
    }
  }
  function element(localName, textContent, parentElement, id) {
    const attrs = new Map(id ? [['id', id]] : [])
    return {
      ownerDocument: inert, namespaceURI: 'http://www.w3.org/1999/xhtml', localName, textContent, parentElement,
      firstChild: { nodeType: 3 }, childNodes: [{}], classList: [], attributes: [], closest: () => null,
      getAttribute: key => attrs.get(key) ?? null,
      setAttribute: (key, value) => attrs.set(key, value), removeAttribute: key => attrs.delete(key), style: styleFor(attrs),
      get outerHTML() {
        const fields = Array.from(attrs, ([name, value]) => ` ${name}="${value}"`).join('')
        return `<${localName}${fields}>${this.textContent}</${localName}>`
      },
    }
  }
  const body = { querySelectorAll: () => nodes, contains: node => nodes.includes(node) }
  const nodes = [element('h1', '原文', body, 'title'), element('button', '确定', body)]
  const html = {
    querySelector: name => name === 'body' ? body : null,
    querySelectorAll: selector => selector === '#title' ? [nodes[0]] : nodes,
    get outerHTML() { return `<html><head></head><body>${nodes.map(node => node.outerHTML).join('')}</body></html>` },
  }
  return { createElement: () => ({ content: { ownerDocument: inert } }), html, nodes }
}

async function mount(options = {}) {
  const doc = fixtureDocument()
  const writes = []
  const state = { scope: { ...scope }, srcdoc: preview.srcdoc, url: '/workspace/index.html', ...options }
  let panel, active
  const loader = await createElementEditPanelLoader({
    loadModule: () => ({ ...feature, mount(_root, context) { panel = context } }),
    createExportWriter(_context, isActive) {
      active = isActive
      return { async save(request) {
        writes.push(request)
        if (state.write) return state.write(request)
        return { status: 'saved', path: `/workspace/${request.outputPath}` }
      } }
    },
  })()
  const dispose = loader.mount({ ownerDocument: doc }, {
    ...scope, previewRequestId: requestId, getCurrentPreviewHtml: () => state.srcdoc,
    getCurrentPreviewSource: () => ({ url: state.url }), isTrustedPreviewMessage: value => value === state.trusted,
    aicode: { context: () => state.scope },
  })
  return { state, doc, writes, active, dispose, draft: panel.elementEditDraft, unavailable: panel.elementEditUnavailable }
}

function changes(draft, target, patch) {
  return { expectedRevision: draft.revision, selection: target.selection(), attributes: {}, styleChanges: {}, ...patch }
}

test('local edits and cross-element undo produce a separate snapshot that reopens through the preview runtime', async () => {
  const { draft, doc, state, writes } = await mount()
  assert.doesNotMatch(doc.html.innerHTML, /<script|__AICODE_PREVIEW_CONFIG__/i)
  assert.deepEqual(draft.options(), ['1. h1 · 原文', '2. button · 确定'])
  await assert.rejects(draft.save(), /没有需要另存/)
  const heading = draft.selectLocal(0)
  heading.apply(changes(draft, heading, { text: '新标题', styleChanges: { color: 'red' }, attributes: { title: '说明' } }))
  const button = draft.selectLocal(1)
  button.apply(changes(draft, button, { text: '临时', attributes: { 'aria-label': '临时说明' } }))
  assert.equal(draft.undo().selection().element.text, '确定')
  assert.equal(doc.nodes[1].getAttribute('aria-label'), null)
  assert.equal(writes.length, 0)
  assert.equal(draft.count, 1)
  await draft.save()
  assert.equal(draft.saved, true)
  await assert.rejects(draft.save(), /没有需要另存/)
  assert.equal(writes.length, 1)
  const [{ outputPath, format, result }] = writes
  assert.match(outputPath, /^exports\/element-edit-\d+-\d+\.html$/)
  assert.equal(format, 'HTML')
  assert.doesNotMatch(result.content, /__AICODE_PREVIEW_CONFIG__|临时/)
  const reopened = await packageWorkspacePreview({ root: scope.workspace, entry: outputPath, html: result.content, scriptPolicy: 'strip' })
  assert.match(reopened.srcdoc.split('<script')[0], /<h1[^>]*style="color: red;"[^>]*title="说明">新标题<\/h1><button disabled>确定<\/button>/)
  assert.equal(draft.undo().selection().element.text, '原文')
  assert.equal(doc.nodes[0].getAttribute('style'), null)
  assert.equal(doc.nodes[0].getAttribute('title'), null)
  assert.throws(() => draft.undo(), /没有可撤销/)
  assert.equal(writes.length, 1)
  assert.equal(state.srcdoc, preview.srcdoc)
})

test('only a verified current preview selection may address a matching element; stale or unsafe patches are rejected', async () => {
  const { draft, state, doc } = await mount()
  const message = {
    channel: 'aicode-design-studio', type: 'element:select', version: 1, requestId,
    payload: { element: { tag: 'h1', selector: '#title', id: 'title', text: '原文' }, rect: { x: 1, y: 1, width: 40, height: 30 } },
  }
  assert.throws(() => draft.selectTrusted(message), /来源校验/)
  state.trusted = message
  const target = draft.selectTrusted(message)
  for (const patch of [{ text: '<b>HTML</b>' }, { styleChanges: { color: 'url(a)' } }, { attributes: { onclick: 'x' } }]) {
    assert.throws(() => target.apply(changes(draft, target, patch)), /纯文本|样式或属性/)
  }
  assert.equal(draft.count, 0)
  const patch = changes(draft, target, { text: '修改' })
  target.apply(patch)
  assert.throws(() => target.apply(patch), /版本/)
  assert.equal(draft.selectTrusted(message).selection().element.text, '修改')
  message.payload.element.text = '不匹配'
  assert.throws(() => draft.selectTrusted(message), /原始文本/)
  message.payload.element.selector = '*'
  assert.throws(() => draft.selectTrusted(message), /路径/)
  message.requestId = 'stale'
  assert.throws(() => draft.selectTrusted(message), /来源校验/)
  doc.nodes[0].childNodes.push({ nodeType: 1 })
  assert.throws(() => target.apply(changes(draft, target, { text: '覆盖' })), /不能覆盖子元素/)
  assert.equal(doc.nodes[0].textContent, '修改')
})

test('invalid packages, mismatched source or request and oversized previews never create a draft', async () => {
  for (const options of [
    { srcdoc: '' }, { srcdoc: preview.srcdoc.replace(PREVIEW_CSP, '') },
    { srcdoc: preview.srcdoc.replace(DEFAULT_PICKER_BRIDGE, '') }, { srcdoc: preview.srcdoc.replace(requestId, 'other') },
    { url: '/workspace/other.html' }, { srcdoc: preview.srcdoc + '页'.repeat(700000) },
  ]) {
    const { draft, unavailable, doc } = await mount(options)
    assert.equal(draft, undefined)
    assert.match(unavailable, /安全预览/)
    assert.equal(doc.html.innerHTML, undefined)
  }
})

test('workspace scope, current preview and disposal are rechecked before saving, with writes disabled while pending', async () => {
  for (const key of ['workspace', 'sessionId', 'contextKey', 'visible']) {
    const { draft, state, writes } = await mount()
    const target = draft.selectLocal(0)
    target.apply(changes(draft, target, { text: '更新' }))
    state.scope[key] = key === 'visible' ? false : 'other'
    await assert.rejects(draft.save(), /工作区或会话/)
    assert.equal(writes.length, 0)
  }
  for (const key of ['srcdoc', 'url', 'dispose']) {
    const { draft, state, writes, dispose, active } = await mount()
    const target = draft.selectLocal(0)
    target.apply(changes(draft, target, { text: '更新' }))
    const pending = draft.save()
    assert.throws(() => draft.undo(), /正在保存/)
    if (key === 'dispose') dispose()
    else state[key] = 'other'
    assert.equal(active(), false)
    await assert.rejects(pending, /卸载或预览已变化/)
    assert.equal(writes.length, 0)
  }
})

test('unconfirmed paths do not count as saved, and files over the reopening limit are never written', async () => {
  const { draft, state, writes, doc } = await mount({ write: () => ({ status: 'saved', path: '/workspace/index.html' }) })
  const target = draft.selectLocal(0)
  target.apply(changes(draft, target, { text: '更新' }))
  await assert.rejects(draft.save(), /未确认副本保存路径/)
  assert.equal(draft.saved, false)
  state.write = undefined
  doc.nodes[1].textContent = '&'.repeat(110000)
  await assert.rejects(draft.save(), /512 KiB/)
  assert.equal(writes.length, 1)
  assert.equal(draft.saved, false)
})
