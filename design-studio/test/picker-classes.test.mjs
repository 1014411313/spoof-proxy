import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import * as validators from '../src/features/element-edit/index.mjs'
import { DEFAULT_PICKER_BRIDGE, packageWorkspacePreview, validateIframeMessage } from '../src/preview-runtime/index.mjs'
import { createElementEditDraft } from '../src/ui/element-edit-draft.mjs'

const requestId = 'picker-classes'

function mountPicker({ classes = [], id = '', before = [], bodyClasses = [], disabled = false }) {
  const listeners = new Map()
  const messages = []
  const window = {
    __AICODE_PREVIEW_CONFIG__: { requestId },
    parent: { postMessage(data) { messages.push(structuredClone(data)) } },
    addEventListener(type, listener) { listeners.set(type, listener) },
  }
  const body = { nodeType: 1, tagName: 'BODY', classList: bodyClasses }
  const target = {
    nodeType: 1, tagName: 'BUTTON', parentElement: body, id, classList: classes, textContent: '确定',
    disabled, closest: selector => selector === '*' || (target.disabled && selector.includes(':disabled')) ? target : null,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 80, height: 44 }),
  }
  body.children = [...before.map(tagName => ({ tagName })), target]
  runInNewContext(DEFAULT_PICKER_BRIDGE, { window, document: { readyState: 'loading' } })
  const toggle = on => listeners.get('message')({ source: window.parent, data: { channel: 'aicode-design-studio', version: 1, type: on ? 'picker:start' : 'picker:stop' } })
  const click = () => listeners.get('click')({ target, preventDefault() {}, stopPropagation() {} })
  function touch(type, { x = 48, y = 40, id = 1, count = 1, timeStamp = 100, cancelable = true } = {}) {
    let prevented = false
    const finger = { identifier: id, clientX: x, clientY: y, target }
    listeners.get(type)({
      target, timeStamp, cancelable, changedTouches: [finger],
      touches: type === 'touchend' || type === 'touchcancel' ? [] : Array.from({ length: count }, (_, i) => ({ ...finger, identifier: id + i })),
      preventDefault() { prevented = true }, stopPropagation() {},
    })
    return prevented
  }
  return { messages, target, toggle, click, touch }
}

function pick(options) {
  const { messages, target, toggle, click, touch } = mountPicker(options)
  toggle(true)
  if (options.disabled) {
    assert.equal(touch('touchstart'), false)
    assert.equal(touch('touchend', { x: 50, y: 42, timeStamp: 200 }), true)
    assert.equal(target.disabled, true)
    assert.deepEqual(messages[0].payload.point, { x: 50, y: 42 })
  } else click()
  assert.deepEqual(messages.map(message => message.type), ['element:select'])
  const [message] = messages
  assert.equal(validateIframeMessage(message).ok, true)
  assert.deepEqual(message.payload.element.classes, options.classes)
  assert.equal(message.payload.element.id, options.id || undefined)
  return message
}

test('tapping a disabled button with no selectable classes edits the draft copy without enabling it', async () => {
  const message = pick({ classes: ['w-1/2'], disabled: true })
  assert.equal(message.payload.element.selector, 'body > button')
  const preview = await packageWorkspacePreview({
    root: '/workspace', entry: 'index.html', requestId,
    html: '<html><head></head><body><button class="w-1/2" onclick="untrustedScript()">确定</button><script>untrustedScript()</script></body></html>',
  })
  assert.equal(preview.scriptPolicy, 'strip')
  assert.equal(preview.sandbox, 'allow-scripts')
  assert.doesNotMatch(preview.srcdoc, /untrustedScript/)
  assert.match(preview.srcdoc.split('<script')[0], /<button class="w-1\/2" disabled>确定<\/button>/)
  const reopened = await saveAndReopenButton(preview, message)
  assert.match(reopened.srcdoc.split('<script')[0], /<button\b[^>]* disabled>已修改<\/button>/)
  assert.match(preview.srcdoc.split('<script')[0], /<button\b[^>]*>确定<\/button>/)
})

async function saveAndReopenButton(preview, message) {
  const inert = { createElement: name => name === 'html' ? html : { style: {} } }
  const body = { contains: node => node === button, querySelectorAll: () => [button] }
  const classList = ['w-1/2']
  classList.contains = name => classList.includes(name)
  const button = {
    localName: 'button', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: inert, parentElement: body,
    classList, attributes: [], textContent: '确定', childNodes: [{}], firstChild: { nodeType: 3 },
    getAttribute: () => null, closest: () => null,
  }
  const attributes = new Map()
  const html = {
    querySelector: selector => selector === 'body' ? body : null,
    querySelectorAll: selector => selector === '*' || selector === 'body > button' ? [button] : [],
    setAttribute: (name, value) => attributes.set(name, String(value)),
    getAttribute: name => attributes.get(name) ?? null,
    set lang(value) { this.setAttribute('lang', value) },
    get lang() { return this.getAttribute('lang') ?? '' },
    get outerHTML() {
      const attrs = Array.from(attributes, ([name, value]) => ` ${name}="${value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`).join('')
      return `<html${attrs}><head></head><body><button class="${classList.join(' ')}">${button.textContent}</button></body></html>`
    },
  }
  let copy
  const draft = createElementEditDraft({
    document: { createElement: () => ({ content: { ownerDocument: inert } }) },
    context: {
      workspace: '/workspace', previewRequestId: requestId,
      getCurrentPreviewHtml: () => preview.srcdoc, getCurrentPreviewSource: () => ({ url: '/workspace/index.html' }),
    },
    validators, verifyMessage: value => value === message, isActive: () => true, verifyScope: () => {},
    writer: { save(request) { copy = request; return { status: 'saved', path: `/workspace/${request.outputPath}` } } },
  })
  const target = draft.selectTrusted(message)
  target.apply({ selection: target.selection(), expectedRevision: draft.revision, styleChanges: {}, attributes: {}, text: '已修改' })
  assert.equal(button.textContent, '已修改')
  await draft.save()
  return packageWorkspacePreview({ root: '/workspace', entry: copy.outputPath, html: copy.result.content })
}

for (const [scenario, opening, expected] of [
  ['missing despite lookalike attributes', '<html data-lang="it" title="example lang=es">', null],
  ['missing with only body language and example markup', '', null],
  ['explicitly empty', '<html lang="">', ''],
  ['non-Chinese after a misleading comment', '<!-- <html lang="de"> --><html LANG=pt-BR>', 'pt-BR'],
  ['new Chinese page', '<html lang="zh-CN">', 'zh-CN'],
]) {
  test(`reopening an edited copy preserves root language: ${scenario}`, async () => {
    const preview = await packageWorkspacePreview({
      root: '/workspace', entry: 'index.html', requestId,
      html: `<!doctype html>${opening}<head></head><body lang="fr"><button class="w-1/2">确定</button><textarea><html lang="ja"></textarea></body>${opening ? '</html>' : ''}`,
    })
    const reopened = await saveAndReopenButton(preview, pick({ classes: ['w-1/2'], disabled: true }))
    assert.match(reopened.srcdoc.split('<script')[0], /<button\b[^>]* disabled>已修改<\/button>/)
    const root = reopened.srcdoc.match(/<html\b[^>]*>/u)?.[0]
    assert.ok(root)
    const lang = /\slang(?:="([^"]*)")?(?=[\s>])/u.exec(root)
    assert.equal(lang ? lang[1] ?? '' : null, expected)
  })
}

test('disabled controls ignore gestures outside picking, cancelled, dragged, long, interrupted or multi-touch taps', () => {
  const { messages, toggle, touch } = mountPicker({ disabled: true })
  touch('touchstart')
  assert.equal(touch('touchend'), false)
  toggle(true)
  assert.equal(touch('touchend'), false)
  for (const interrupt of [
    () => touch('touchcancel'),
    () => touch('touchmove', { y: 68 }),
    () => touch('touchstart', { count: 2 }),
    () => { toggle(false); toggle(true) },
  ]) {
    touch('touchstart')
    interrupt()
    assert.equal(touch('touchend'), false)
  }
  for (const end of [{ x: 80 }, { id: 2 }, { timeStamp: 1200 }, { cancelable: false }]) {
    touch('touchstart')
    assert.equal(touch('touchend', end), false)
  }
  assert.deepEqual(messages, [])
  touch('touchstart')
  touch('touchend')
  assert.equal(messages.length, 1)
})

test('ordinary controls still select only on the browser click following a tap', () => {
  const { messages, toggle, touch, click } = mountPicker({})
  toggle(true)
  touch('touchstart')
  assert.equal(touch('touchend'), false)
  assert.deepEqual(messages, [])
  click()
  assert.deepEqual(messages.map(message => message.type), ['element:select'])
})

test('mixed classes retain only the first two supported names and skip unsupported ancestor classes', () => {
  const message = pick({ classes: ['w-1/2', 'primary', 'md:p-4', '_ready', 'extra'], bodyClasses: ['bg-[#fff]'] })
  assert.equal(message.payload.element.selector, 'body > button.primary._ready')
})

test('nth-of-type counts only same-tag siblings without an empty class prefix', () => {
  const message = pick({ classes: ['w-1/2'], before: ['BUTTON', 'SPAN'] })
  assert.equal(message.payload.element.selector, 'body > button:nth-of-type(2)')
})

test('unsupported IDs fall back to a class path while supported IDs still take precedence', () => {
  const classes = ['w-1/2', 'save-btn']
  assert.equal(pick({ classes, id: '1:save' }).payload.element.selector, 'body > button.save-btn')
  assert.equal(pick({ classes, id: 'save-1' }).payload.element.selector, '#save-1')
})
