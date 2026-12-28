import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getEventListeners } from 'node:events'
import { PREVIEW_CSP } from '../src/preview-runtime/index.mjs'
import * as previewTools from '../src/ui/mock-preview.mjs'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pagePath = resolve(projectRoot, 'src/pages/studio.html')
const uiPath = resolve(projectRoot, 'src/ui/index.mjs')
const pageSource = await readFile(pagePath, 'utf8')
const uiSource = await readFile(uiPath, 'utf8')
const browserBridgeSource = await readFile(resolve(projectRoot, 'src/ui/browser-bridge.js'), 'utf8')

function sectionBetween(source, start, end) {
  const startIndex = source.indexOf(start)
  const endIndex = source.indexOf(end, startIndex + start.length)
  assert.notEqual(startIndex, -1, `未找到页面片段：${start}`)
  assert.notEqual(endIndex, -1, `未找到页面片段：${end}`)
  return source.slice(startIndex, endIndex)
}

function keyboardFixture() {
  const viewport = Object.assign(new EventTarget(), { height: 720, offsetTop: 0, scale: 1 })
  const keyboard = Object.assign(new EventTarget(), { boundingRect: { height: 0, top: 0 } })
  const window = Object.assign(new EventTarget(), {
    innerHeight: 720, visualViewport: viewport, navigator: { virtualKeyboard: keyboard },
    matchMedia: () => ({ matches: true }), requestAnimationFrame: fn => fn(),
  })
  const document = Object.assign(new EventTarget(), { activeElement: { matches: () => true } })
  const style = new Map()
  const view = { dataset: {}, style: { setProperty: (name, value) => style.set(name, value) } }
  const source = sectionBetween(pageSource, 'function trackKeyboard()', 'function attachEvents()')
  new Function('window', 'document', 'workbenchView', `${source}\ntrackKeyboard()`)(window, document, view)
  document.dispatchEvent(new Event('focusin'))
  return { window, document, viewport, keyboard, style, state: view.dataset }
}

test('对话输入跟随可见区及自动上移，键盘收起仍聚焦也恢复布局', () => {
  const { viewport, style, state } = keyboardFixture()
  assert.equal(state.chatKeyboard, 'closed')
  viewport.height = 648
  viewport.dispatchEvent(new Event('resize'))
  assert.equal(state.chatKeyboard, 'open')
  assert.equal(style.get('--visible-height'), '648px')
  viewport.height = 380
  viewport.offsetTop = 36
  viewport.dispatchEvent(new Event('scroll'))
  assert.equal(style.get('--visible-top'), '36px')
  assert.equal(style.get('--visible-height'), '380px')
  viewport.height = 720
  viewport.offsetTop = 0
  viewport.dispatchEvent(new Event('resize'))
  assert.equal(state.chatKeyboard, 'closed')
})

test('窗口随键盘缩小只避让一次，无精确边界时保留触屏候选栏空间', () => {
  const { window, viewport, keyboard, style, state } = keyboardFixture()
  viewport.height = window.innerHeight = 472
  window.dispatchEvent(new Event('resize'))
  assert.equal(state.chatKeyboard, 'open')
  assert.equal(style.get('--visible-height'), '472px')
  assert.ok(parseInt(style.get('--chat-reserve')) >= 72)
  keyboard.boundingRect = { top: 400, height: 320 }
  keyboard.dispatchEvent(new Event('geometrychange'))
  assert.equal(style.get('--visible-height'), '400px')
  assert.equal(style.get('--chat-reserve'), '0px')
  viewport.height = window.innerHeight = 720
  keyboard.boundingRect = { top: 0, height: 0 }
  window.dispatchEvent(new Event('resize'))
  assert.equal(state.chatKeyboard, 'closed')
})

test('键盘覆盖布局而窗口不变时按键盘上边界避让，失焦和手势缩放不误触发', () => {
  const { document, viewport, keyboard, style, state } = keyboardFixture()
  keyboard.boundingRect = { top: 343, height: 377 }
  keyboard.dispatchEvent(new Event('geometrychange'))
  assert.equal(state.chatKeyboard, 'open')
  assert.equal(style.get('--visible-height'), '343px')
  viewport.scale = 1.5
  viewport.dispatchEvent(new Event('resize'))
  assert.equal(state.chatKeyboard, 'closed')
  viewport.scale = 1
  document.activeElement = null
  document.dispatchEvent(new Event('focusout'))
  assert.equal(state.keyboard, 'closed')
})

test('页面在启动业务脚本前同步加载 AiCode 官方桥', () => {
  const scripts = [...pageSource.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
  const bridges = scripts.filter((match) => /\bsrc\s*=\s*["']\/__aicode\/aicode\.js["']/i.test(match[1]))
  assert.equal(bridges.length, 1, '页面必须引入一次宿主提供的 aicode.js')
  assert.doesNotMatch(bridges[0][1], /\b(?:async|defer|type)\b/i, '桥必须在业务代码之前执行')
  const bootstrap = scripts.find((match) => /void loadContext\(\)\.then\(/.test(match[2]))
  assert.ok(bootstrap, '页面必须启动宿主上下文加载')
  assert.ok(bridges[0].index < bootstrap.index, '不能先启动业务代码再加载桥')
})

test('页面使用真实的 context() 与 ui.lifecycle/contextChanged 接线', () => {
  assert.match(pageSource, /typeof window\.aicode\.context !== 'function'/)
  assert.match(pageSource, /typeof bridge\.events\.on !== 'function'/)
  assert.match(pageSource, /event\.name !== 'ui\.lifecycle'/)
  assert.match(pageSource, /event\.payload\.reason !== 'contextChanged'/)
  assert.match(pageSource, /event\.payload\.contextKey/)
  assert.match(pageSource, /const nextContext = await window\.aicode\.context\(\)/)
  assert.match(pageSource, /<h1>预览<\/h1>/)
  assert.match(pageSource, /打开设计工作台/)
  assert.doesNotMatch(pageSource, /工作区预览工作台/)
})

test('预览和工作台在异步结果落地前复核上下文令牌', () => {
  const preview = sectionBetween(pageSource, 'async function requestPreview(', 'async function loadContext')
  const workbench = sectionBetween(pageSource, 'async function openWorkbench()', 'function setError')

  assert.match(preview, /const requestContext = currentContextToken\(\)/)
  assert.match(preview, /await window\.aicode\.invoke\('ui\.studio\.preview'/)
  assert.match(preview, /if \(requestId !== currentRequestId \|\| !\(await currentContextMatches\(requestContext\)\)\) \{/) 
  assert.ok(preview.indexOf('currentContextMatches(requestContext)') < preview.indexOf('await installSafePreview(result, requestId, requestContext, siblings, path)'))

  assert.match(workbench, /const requestContext = currentContextToken\(\)/)
  assert.match(workbench, /await import\('\.\.\/ui\/index\.mjs'\)/)
  assert.match(workbench, /request !== workbenchRequest \|\| workbenchView\.hidden \|\| !\(await currentContextMatches\(requestContext\)\)/)
})

test('预览元素事件只向元素编辑面板广播来源、协议与请求校验后的对象', () => {
  const workbench = sectionBetween(pageSource, 'function makeWorkbenchContext', 'function closeWorkbench')
  const messageBridge = sectionBetween(pageSource, 'function acceptFrameMessage(event)', 'async function requestPreview(')

  assert.match(workbench, /subscribePreviewMessages,/)
  assert.match(workbench, /isTrustedPreviewMessage,/)
  assert.match(workbench, /initialScreens/)
  assert.match(pageSource, /const previousSessionId = context\?\.sessionId/)
  assert.match(pageSource, /await workbenchUi\.update\(makeWorkbenchContext\(nextContext\)\)/)
  assert.match(pageSource, /workbenchUi\?\.updateDesignScreens\?\.\(designScreens\(\), requestId\)/)
  assert.match(pageSource, /id: source\.id, title: source\.title, \.\.\.getPreviewDimensions\(preview\.srcdoc\)/)
  assert.match(pageSource, /workbenchUi\.updateDesignScreens\(\[\]\)/)
  assert.match(uiSource, /state\.context\.screens = snapshot\.screens/)
  assert.match(uiSource, /state\.context\.initialScreens = snapshot\.screens/)
  assert.match(uiSource, /state\.context\.initialScreens = \[\]/)
  assert.match(pageSource, /workspace: scope\?\.workspace \|\| ''/)
  assert.match(pageSource, /contextKey: scope\?\.contextKey \|\| ''/)
  assert.match(pageSource, /let trustedPreviewMessages = new WeakSet\(\)/)
  assert.match(pageSource, /trustedPreviewMessages\.has\(message\)/)
  assert.match(pageSource, /trustedPreviewPayloads\.has\(envelope\.payload\)/)
  assert.match(pageSource, /trustedPreviewPayloads\.add\(message\.payload\)/)
  assert.ok(messageBridge.indexOf('event.source !== frame.contentWindow') < messageBridge.indexOf('readEnvelope(event.data)'))
  assert.ok(messageBridge.indexOf("event.origin !== 'null'") < messageBridge.indexOf('readEnvelope(event.data)'))
  assert.ok(messageBridge.indexOf('readEnvelope(event.data)') < messageBridge.indexOf('envelope.requestId !== currentRequestId'))
  assert.match(messageBridge, /if \(!currentRequestId \|\| envelope\.requestId !== currentRequestId\) return;/)
  assert.ok(messageBridge.indexOf('envelope.requestId !== currentRequestId') < messageBridge.indexOf("envelope.type === 'element:select'"))
  assert.match(pageSource, /const verifyPath = force \|\| reason === 'manual-refresh' \|\| reason === 'retry';/)
  assert.match(pageSource, /window\.aicode\.invoke\('ui\.studio\.preview', \{ path, requestId, verifyPath \}\)/)
  assert.match(messageBridge, /if \(frameReady\) publishTrustedPreviewMessage\(envelope\)/)
})

test('多页提示只反映当前页，区分缺图、操作受限和静态图', () => {
  const format = sectionBetween(pageSource, 'function previewNotice(', 'function previewPage(')
  const { previewNotice, previewStatus } = new Function(`${format}\nreturn { previewNotice, previewStatus }`)()
  const ready = { notice: previewNotice({ degraded: false, skippedResources: [] }) }
  const missing = { notice: previewNotice({ degraded: true, skippedResources: [{ path: 'images/封面.png', reason: 'not-found' }] }) }
  const restricted = { notice: previewNotice({ degraded: true, skippedResources: [] }) }
  assert.equal(previewStatus(ready, true, 2), '已打开页面 · 共 2 屏')
  assert.equal(previewStatus(missing, true, 2), '已打开页面 · 共 2 屏 · 找不到 封面.png')
  assert.match(previewStatus(missing, false, 2), /静态图.*找不到 封面\.png/)
  assert.match(previewStatus(restricted, true, 1), /预览时受限/)
  assert.doesNotMatch(previewStatus(restricted, true, 1), /文件|找不到/)
  assert.equal(previewStatus(ready, true, 1), '已打开页面')
})

test('预览等待显示确认后才发布画面，后台和切换工作区取消旧请求', () => {
  const publish = sectionBetween(pageSource, 'async function installSafePreview', 'async function displayPreview')
  const install = sectionBetween(pageSource, 'async function displayPreview', 'function acceptFrameMessage')
  const messages = sectionBetween(pageSource, 'function acceptFrameMessage', 'function acceptMessage')
  const lifecycle = sectionBetween(pageSource, 'function subscribeToLifecycle', 'function subscribePreviewMessages')
  assert.match(install, /const interactive = await new Promise/)
  assert.match(install, /await createStaticPreview\(document, preview.srcdoc, dimensions\)/)
  assert.ok(install.indexOf('await createStaticPreview') < install.indexOf('await currentContextMatches(requestContext)'))
  assert.ok(install.indexOf('await currentContextMatches(requestContext)') < install.indexOf('frame.after(image)'))
  assert.match(install, /revision === surfaceRevision && \(candidate \? candidate.current\(\) : requestId === currentRequestId\)/)
  assert.match(publish, /return displayPreview\(first, requestContext, surfaceRevision, pages\)/)
  assert.match(install, /if \(!\(await currentContextMatches\(requestContext\)\) \|\| !current\(\)\) return false;[\s\S]+?previewPages = pages;[\s\S]+?currentSafePreview = preview;[\s\S]+?workbenchUi\?\.updateDesignScreens\?\.\(designScreens\(\), requestId\)/)
  assert.match(messages, /if \(!frame.hidden\) finishFrameWait\?\.\(true\)/)
  const pause = sectionBetween(lifecycle, 'function pausePage', 'function resumePage')
  const clear = sectionBetween(pageSource, 'function clearPreviewSurface', 'function invalidateContextOperations')
  assert.match(lifecycle, /reason === 'hidden'\) return pausePage\(\)/)
  assert.match(pause, /currentRequestId = makeRequestId\(\);\s*clearPreviewSurface\(false\)/)
  assert.doesNotMatch(pause, /clearPreviewSurface\((?!false\))|studioOverlay\?\.close\(/, '切到聊天时保留悬浮对照窗')
  assert.match(clear, /closeOverlay = true\)\s*\{\s*if \(closeOverlay\) studioOverlay\?\.close\(\)/, '常规清理仍默认关闭对照窗')
  assert.match(lifecycle, /'resumed'[\s\S]*?void loadContext\(\)/)
})

test('安全预览首次打开、切页与静态降级都替换 iframe，而不导航已挂载的文档', () => {
  const code = sectionBetween(pageSource, 'function onPreviewLoad', 'function clearPreviewSurface')
  function createFrame(attrs = {}) {
    const node = Object.assign(new EventTarget(), {
      attrs, hidden: true, isConnected: false,
      hasAttribute(name) { return Object.hasOwn(attrs, name) },
      removeAttribute(name) { assert.equal(node.isConnected, false); delete attrs[name] },
      cloneNode() { return createFrame({ ...attrs }) },
      replaceWith(next) {
        assert.equal(node.isConnected, true)
        assert.equal(next.isConnected, false)
        node.isConnected = false
        next.isConnected = true
      },
    })
    Object.defineProperty(node, 'srcdoc', { set(value) { assert.equal(node.isConnected, false); attrs.srcdoc = value } })
    return node
  }
  const initial = createFrame({ sandbox: 'allow-scripts', referrerpolicy: 'no-referrer' })
  initial.isConnected = true
  const frameState = {}
  const replace = new Function('frame', 'frameState', 'stageStatus', 'frameReady', `${code}\nreturn srcdoc => { replacePreviewFrame(srcdoc); return frame }`)(initial, frameState, {}, false)
  const first = replace('first')
  const next = replace('next')
  assert.equal(initial.isConnected, false)
  assert.equal(first.isConnected, false)
  assert.equal(next.isConnected, true)
  assert.equal(next.hidden, false)
  assert.deepEqual(next.attrs, { sandbox: 'allow-scripts', referrerpolicy: 'no-referrer', srcdoc: 'next' })
  first.dispatchEvent(new Event('load'))
  assert.equal(frameState.textContent, undefined)
  next.dispatchEvent(new Event('load'))
  assert.match(frameState.textContent, /等待 ready/)
  const empty = replace()
  assert.equal(next.isConnected, false)
  assert.equal(empty.hidden, true)
  assert.equal(empty.hasAttribute('srcdoc'), false)
  assert.equal(replace(), empty)
})

const flush = () => new Promise(resolve => setImmediate(resolve))
const a = '/workspace/a.html', b = '/workspace/b.html', c = '/workspace/c.html'

function safePage(path) {
  return {
    ok: true, sanitized: true, status: 'ready', kind: 'aicode-preview',
    source: { kind: 'file', label: path, url: path },
    srcdoc: `<html><head><meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"></head><body>${path}</body></html>`,
  }
}

function pageDocument() {
  const elements = new Map()
  const element = (id = '') => Object.assign(new EventTarget(), {
    id, value: '', hidden: true, style: {}, dataset: {}, isConnected: false,
    contentWindow: { postMessage() {} },
    setAttribute() {}, replaceChildren() {}, append(...nodes) { this.children = nodes }, querySelectorAll: () => [],
    focus() {}, prepend(node) { node.parentNode = this }, querySelector: () => null,
    cloneNode() { return element(this.id) },
    hasAttribute(key) { return Boolean(this[key]) },
    removeAttribute(key) { delete this[key] },
    remove() { this.isConnected = false },
    after(next) { next.isConnected = true },
    replaceWith(next) { this.remove(); this.after(next) },
  })
  const get = id => {
    if (!elements.has(id)) elements.set(id, Object.assign(element(id), { isConnected: true }))
    return elements.get(id)
  }
  const document = Object.assign(element(), { hidden: false, body: element(), documentElement: element(), getElementById: get, createElement: element })
  return { element, document, get }
}

const validPairHash = `#pair=${'a'.repeat(43)}`

function browserPageFixture({ hash = '#pair=bad', hidden = false } = {}) {
  const { document, get } = pageDocument()
  document.hidden = hidden
  get('workspace-hint').textContent = '原始提示'
  const mounts = [], calls = []
  const context = { workspace: '/workspace', contextKey: 'one', visible: true }
  const host = { context: () => context }
  const location = { origin: 'http://127.0.0.1:12345', pathname: '/pages/studio.html', hash }
  const window = Object.assign(new EventTarget(), {
    location, document, CustomEvent,
    history: { replaceState() { location.hash = '' }, pushState() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    async fetch(url, { body }) {
      const { method } = JSON.parse(body)
      calls.push(method || url)
      const result = url === '/api/pair' ? { token: 'b'.repeat(43), context } : await host.context()
      return { status: 200, ok: true, json: async () => ({ ok: true, result }) }
    },
  })
  window.parent = window.top = window
  new Function('window', 'setTimeout', 'clearTimeout', browserBridgeSource)(window, () => 0, () => {})
  const modules = {
    createBrowserWorkbench: () => ({ close() {}, clearSource() {} }),
    mount(_, options) { mounts.push(options); return {} },
  }
  const code = sectionBetween(pageSource, "'use strict';", '    })();\n  </script>')
    .replace("import('../ui/browser-workbench.mjs')", 'modules')
    .replace("import('../ui/studio.mjs')", 'modules')
    .replace("import('../ui/index.mjs')", 'modules')
  new Function('window', 'document', 'modules', code)(window, document, modules)
  const pair = async () => {
    location.hash = validPairHash
    window.dispatchEvent(new Event('hashchange'))
    await flush()
    assert.equal(location.hash, '')
    assert.equal(window.aicode.browser.state.connected, true)
  }
  const changeVisibility = async hidden => {
    document.hidden = hidden
    document.dispatchEvent(new Event('visibilitychange'))
    await flush()
  }
  return { document, get, mounts, calls, context, host, pair, changeVisibility, browser: window.aicode.browser }
}

function waitingText(p) {
  const view = p.get('workbench-view'), state = p.get('workbench-load-state')
  assert.equal(view.hidden, false)
  assert.equal(view.dataset.ready, 'false')
  assert.equal(state.hidden, false)
  assert.equal(state.dataset.state, 'waiting')
  assert.equal(p.mounts.length, 0)
  return state.children.map(node => node.textContent).join(' ')
}

test('首次在后台配对成功只等待回到前台，不要求复制链接，也不自动挂载或预览', async () => {
  const p = browserPageFixture({ hash: validPairHash, hidden: true })
  await flush()
  assert.equal(p.browser.state.connected, true)
  assert.equal(p.document.hidden, true)
  assert.deepEqual(p.calls, ['/api/pair', 'context'])
  const text = waitingText(p)
  assert.doesNotMatch(text, /复制.*链接/)
  assert.match(text, /前台|切回.*标签/)
  await p.changeVisibility(false)
  assert.deepEqual(p.calls, ['/api/pair', 'context', 'context', 'context'])
  assert.equal(p.get('workbench-view').dataset.ready, 'true')
  assert.equal(p.get('workbench-load-state').hidden, true)
  assert.equal(p.mounts.length, 1)
  await p.changeVisibility(true)
  await p.changeVisibility(false)
  assert.deepEqual(p.calls.slice(4), ['context'])
  assert.equal(p.mounts.length, 1)
})

test('后台未配对或链接无效仍提示复制链接，同标签配对后改为等待前台', async () => {
  for (const hash of ['', '#pair=bad']) {
    const p = browserPageFixture({ hash, hidden: true })
    await flush()
    assert.equal(p.browser.state.connected, false)
    assert.deepEqual(p.calls, [])
    assert.match(waitingText(p), /复制.*链接/)
    await p.pair()
    assert.deepEqual(p.calls, ['/api/pair'])
    const text = waitingText(p)
    assert.doesNotMatch(text, /复制.*链接/)
    assert.match(text, /前台|切回.*标签/)
  }
})

test('后台首开恢复时先读上下文再复核，复核中隐藏不接受迟到结果，重新恢复只挂载一次', async () => {
  const p = browserPageFixture({ hash: validPairHash, hidden: true })
  await flush()
  const reads = []
  p.host.context = () => new Promise(resolve => reads.push(resolve))
  await p.changeVisibility(false)
  assert.deepEqual(p.calls, ['/api/pair', 'context', 'context'])
  assert.doesNotMatch(waitingText(p), /复制.*链接|切回|回到前台/)
  reads.shift()(p.context)
  await flush()
  assert.deepEqual(p.calls, ['/api/pair', 'context', 'context', 'context'])
  assert.equal(p.mounts.length, 0)
  await p.changeVisibility(true)
  reads.shift()(p.context)
  await flush()
  assert.equal(p.mounts.length, 0)
  assert.deepEqual(p.calls.slice(4), [])
  p.host.context = () => p.context
  await p.changeVisibility(false)
  assert.deepEqual(p.calls.slice(4), ['context', 'context'])
  assert.equal(p.mounts.length, 1)
  assert.equal(p.mounts[0].context.contextKey, p.context.contextKey)
  assert.equal(p.get('workbench-view').dataset.ready, 'true')
  assert.equal(p.get('workbench-load-state').hidden, true)
  await p.changeVisibility(true)
  await p.changeVisibility(false)
  assert.deepEqual(p.calls.slice(6), ['context'])
  assert.equal(p.mounts.length, 1)
})

test('首次临时链接无效，同标签前台换票后挂载一次工作台，不重建编辑器或自动预览', async () => {
  const p = browserPageFixture()
  await flush()
  assert.equal(p.get('workbench-view').hidden, false)
  assert.equal(p.get('workbench-load-state').hidden, false)
  assert.match(p.get('workbench-load-state').children[1].textContent, /复制临时链接.*此标签/)
  assert.equal(p.mounts.length, 0)
  assert.deepEqual(p.calls, [])
  await p.pair()
  assert.equal(p.mounts.length, 1)
  assert.equal(p.mounts[0].context.contextKey, p.context.contextKey)
  assert.equal(p.get('workbench-view').dataset.ready, 'true')
  assert.equal(p.get('workbench-load-state').hidden, true)
  assert.equal(p.get('workspace-hint').textContent, '原始提示')
  await p.pair()
  assert.equal(p.mounts.length, 1)
  assert.deepEqual(p.calls, ['/api/pair', 'context', 'context', '/api/pair', 'context'])
  p.mounts[0].onClose()
  await p.pair()
  assert.equal(p.get('workbench-view').hidden, true)
  assert.equal(p.mounts.length, 1)
})

test('后台、缺少上下文或挂载复核时工作区变化，必须等前台重新校验成功', async () => {
  for (const reason of ['hidden', 'incomplete', 'changed', 'invisible']) {
    const p = browserPageFixture()
    await flush()
    if (reason === 'hidden') {
      p.document.hidden = true
      p.document.dispatchEvent(new Event('visibilitychange'))
    }
    let reads = 0
    p.host.context = () => {
      if (reason === 'incomplete') return { workspace: p.context.workspace }
      if (++reads === 1) return p.context
      return reason === 'changed' ? { ...p.context, contextKey: 'other' } : { ...p.context, visible: false }
    }
    await p.pair()
    assert.equal(p.mounts.length, 0, reason)
    p.host.context = () => p.context
    p.document.hidden = false
    p.document.dispatchEvent(new Event('visibilitychange'))
    await flush()
    assert.equal(p.mounts.length, 1, reason)
  }
})

test('用户在重配前或上下文校验中返回预览，换票不能抢回工作台', async () => {
  for (const delayRead of [0, 1, 2]) {
    const p = browserPageFixture()
    await flush()
    let release, reads = 0
    if (delayRead) {
      p.host.context = () => ++reads === delayRead ? new Promise(resolve => { release = resolve }) : p.context
      await p.pair()
    }
    p.get('workbench-close').dispatchEvent(new Event('click'))
    if (delayRead) { release(p.context); await flush() }
    else await p.pair()
    assert.equal(p.get('workbench-view').hidden, true)
    assert.equal(p.mounts.length, 0)
  }
})

function previewFixture() {
  const { element, document, get } = pageDocument()
  const changes = [], requests = []
  const host = {
    context: async () => ({ workspace: '/workspace', contextKey: 'one', visible: true }),
    async invoke(method, { path, verifyPath }) {
      assert.equal(method, 'ui.studio.preview')
      assert.equal(verifyPath, true)
      requests.push(path)
      return safePage(path)
    },
  }
  const snapshots = { createStaticPreview: () => Object.assign(element(), { naturalWidth: 393, naturalHeight: 873 }) }
  const window = Object.assign(new EventTarget(), { location: {}, aicode: host })
  window.parent = window
  const code = sectionBetween(pageSource, "'use strict';", "      applyTheme('dark');")
    .replaceAll("import('../ui/static-preview.mjs')", 'snapshots')
  const api = new Function('window', 'document', 'tools', 'snapshots', 'changes', `${code}
    context = { workspace: '/workspace', contextKey: 'one' };
    previewTools = tools;
    const binder = { calls: [], result: true };
    browserWorkbench = {
      close() {}, clearSource() { changes.push(null) }, updateSource() { changes.push(currentSource.url) },
      bindSource({ sessionId, candidateId }, page) {
        binder.calls.push({ sessionId, candidateId, page });
        return binder.result;
      },
    };
    attachEvents();
    return {
      open: makeWorkbenchContext().onOpenPath, refresh: () => requestPreview('manual-refresh'),
      binder, bindPreview, isBindingPending, adoptContext, sessionId: () => makeWorkbenchContext().sessionId,
      state: () => ({ frame, frameReady, snapshotImage, currentRequestId, currentSource, currentSafePreview,
        previewPages, path: pathInput.value, status: stageStatus.textContent, picker: pagePickerValue() }),
      candidate: () => previewSwitch, acceptMessage, pausePage, invalidateContextOperations,
    };
    function pagePickerValue() { return document.getElementById('page-picker').value }
  `)(window, document, previewTools, snapshots, changes)
  const send = (candidate = api.candidate(), data = {}, origin = 'null') => api.acceptMessage({
    origin, source: candidate.frame.contentWindow,
    data: { channel: 'aicode-design-studio', version: 1, type: 'preview:ready', payload: {}, requestId: candidate.requestId, ...data },
  })
  const open = (path, options = {}) => api.open({ path, isCurrent: () => true, ...options })
  async function show(path, options) {
    const result = open(path, options)
    await flush()
    send()
    assert.equal(await result, true)
  }
  return { ...api, open, show, send, host, document, get, snapshots, requests, changes }
}

test('空目录预览失败后结束打包提示，重试时清除错误，收到 ready 后显示已打开', async () => {
  const p = previewFixture()
  const message = '目录中没有经过宿主确认的 index.html 或 index.htm。'
  p.get('workspace-path').value = '/workspace'
  p.host.invoke = async () => ({ ok: false, status: 'unavailable', error: { code: 'preview-entry-not-found', message } })
  assert.equal(await p.refresh(), false)
  assert.equal(p.get('error-state').hidden, false)
  assert.equal(p.get('error-detail').textContent, message)
  assert.match(p.state().status, /重试/)
  assert.doesNotMatch(p.state().status, /正在|打包|index\.html/)
  assert.equal(p.get('source-line').textContent, '未打开页面')
  assert.equal(p.get('source-kind').textContent, '不可用')
  assert.equal(p.get('refresh-preview').disabled, false)

  p.host.invoke = async () => safePage('/workspace/index.html')
  p.get('retry-preview').dispatchEvent(new Event('click'))
  assert.equal(p.get('error-state').hidden, true)
  assert.equal(p.get('error-banner').dataset.visible, 'false')
  assert.equal(p.get('refresh-preview').disabled, true)
  assert.match(p.state().status, /正在检查/)
  await flush()
  const { frame, currentRequestId } = p.state()
  p.send({ frame, requestId: currentRequestId })
  await flush()
  assert.equal(p.state().status, '已打开页面')
  assert.equal(p.get('source-kind').textContent, '安全 HTML')
  assert.equal(p.get('refresh-preview').disabled, false)
})

test('新页完整校验后一次性替换当前页，失败、错误来源、旧请求与错误的同组页面均不公布', async () => {
  const p = previewFixture()
  await p.show(a, { siblings: [b] })
  const before = p.state()
  const invoke = p.host.invoke
  p.host.invoke = async (_, { path }) => path === b ? safePage(a) : safePage(path)
  await assert.rejects(p.open(b), /安全预览/)
  await assert.rejects(p.open(c, { siblings: [b] }), /安全预览/)
  p.host.invoke = invoke
  const pending = p.open(c)
  await flush()
  const next = p.candidate()
  assert.equal(next.frame.inert, true)
  assert.match(next.frame.style.cssText, /visibility:hidden/)
  assert.match(pageSource, /\.iframe-shell > iframe\s*\{\s*transition-property: none !important/)
  p.send(next, {}, 'https://wrong.invalid')
  p.send(next, { requestId: before.currentRequestId })
  p.send({ ...next, frame: before.frame })
  await flush()
  assert.deepEqual(p.state(), before)
  assert.equal(before.frame.isConnected, true)
  assert.deepEqual(p.changes, [a])
  const loaded = next.frame
  p.send(next)
  assert.equal(await pending, true)
  assert.equal(p.state().frame, loaded)
  assert.equal(loaded.inert, false)
  assert.equal(loaded.id, 'preview-frame')
  assert.equal(before.frame.isConnected, false)
  assert.equal(p.state().currentSource.url, c)
  assert.equal(p.state().path, c)
  assert.equal(p.state().picker, p.state().currentSource.id)
  assert.deepEqual(p.changes, [a, c])
})

test('失效、隐藏、取消、点选与路径编辑都撤下候选，迟到的 ready 不再影响旧画面', async () => {
  for (const reason of ['expired', 'hidden', 'abort', 'pick', 'edit', 'pause']) {
    const p = previewFixture()
    await p.show(a)
    const before = p.state(), controller = new AbortController()
    let current = true
    const result = p.open(b, { signal: controller.signal, isCurrent: () => current })
    await flush()
    const { frame, requestId } = p.candidate()
    if (reason === 'expired') current = false
    if (reason === 'abort') controller.abort()
    if (reason === 'pause') p.pausePage()
    if (reason === 'hidden') {
      p.document.hidden = true
      p.document.dispatchEvent(new Event('visibilitychange'))
    }
    if (reason === 'pick') p.get('preview-pick').dispatchEvent(new Event('click'))
    if (reason === 'edit') {
      p.get('workspace-path').value = c
      p.get('workspace-path').dispatchEvent(new Event('input'))
    }
    p.send({ frame, requestId })
    assert.equal(await result, false, reason)
    assert.equal(frame.isConnected, false)
    assert.equal(p.state().frame, before.frame)
    assert.equal(p.state().path, reason === 'edit' ? c : a)
    assert.deepEqual(p.changes, [a])
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
    assert.equal(getEventListeners(p.document, 'visibilitychange').length, 0)
    assert.equal(getEventListeners(p.document, 'securitypolicyviolation').length, 0)
  }
})

const binding = Object.freeze({ sessionId: 'session-b', candidateId: 'entry-b' })

test('带绑定的候选在显示前取消，迟到的 ready 不替换旧页也不留下待绑定项', async () => {
  const p = previewFixture()
  await p.show(a)
  const before = p.state(), controller = new AbortController()
  const opening = p.open(b, { binding, signal: controller.signal })
  await flush()
  const { frame, requestId } = p.candidate()
  assert.equal(p.isBindingPending(), false)
  assert.equal(await p.bindPreview(binding.sessionId, b), false)
  controller.abort()
  p.send({ frame, requestId })
  assert.equal(await opening, false)
  assert.equal(frame.isConnected, false)
  assert.equal(before.frame.isConnected, true)
  assert.deepEqual(p.state(), before)
  assert.deepEqual(p.changes, [a])
  assert.equal(p.isBindingPending(), false)
  assert.equal(await p.bindPreview(binding.sessionId, a), false)
  assert.equal(p.sessionId(), '')
  assert.deepEqual(p.binder.calls, [])
})

test('显示后仅允许匹配的会话和路径提交绑定，失败后在原页重试不重载', async () => {
  const p = previewFixture()
  p.adoptContext({ ...await p.host.context(), sessionId: 'session-a' })
  await p.show(b, { binding })
  const shown = p.state()
  assert.equal(shown.currentSource.url, b)
  assert.equal(p.isBindingPending(), true)
  assert.equal(await p.bindPreview('session-a', b), false)
  assert.equal(await p.bindPreview(binding.sessionId, a), false)
  assert.deepEqual(p.binder.calls, [])
  assert.equal(p.sessionId(), 'session-a')
  p.binder.result = false
  assert.equal(await p.bindPreview(binding.sessionId, b), false)
  assert.equal(p.binder.calls.length, 1)
  assert.equal(p.isBindingPending(), true)
  assert.equal(p.sessionId(), 'session-a')
  assert.equal(await p.refresh(), false)
  p.binder.result = true
  assert.equal(await p.bindPreview(binding.sessionId, b), true)
  assert.equal(p.isBindingPending(), false)
  assert.equal(p.sessionId(), binding.sessionId)
  assert.equal(await p.bindPreview(binding.sessionId, b), false)
  assert.equal(p.binder.calls.length, 2)
  for (const { page, ...ids } of p.binder.calls) {
    assert.deepEqual(ids, binding)
    assert.equal(page, shown.currentSource)
  }
  assert.equal(p.state().frame, shown.frame)
  assert.equal(p.state().currentSource, shown.currentSource)
  assert.deepEqual(p.requests, [b])
  assert.deepEqual(p.changes, [b])
})

async function startDelayedBinding() {
  const p = previewFixture()
  await p.show(b, { binding })
  let release
  p.binder.result = new Promise(resolve => { release = resolve })
  const pending = p.bindPreview(binding.sessionId, b)
  await flush()
  assert.equal(p.binder.calls.length, 1)
  assert.equal(p.binder.calls[0].page, p.state().currentSource)
  assert.equal(p.isBindingPending(), true)
  assert.equal(p.sessionId(), '')
  return { p, pending, release }
}

test('上下文切换后拒绝旧绑定的成功回执，不改写新会话或恢复旧页', async () => {
  const { p, pending, release } = await startDelayedBinding()
  p.adoptContext({ workspace: '/workspace', contextKey: 'two', sessionId: 'session-c' })
  assert.equal(p.isBindingPending(), false)
  release(true)
  assert.equal(await pending, false)
  assert.equal(p.sessionId(), 'session-c')
  assert.equal(p.state().currentSource, null)
  assert.deepEqual(p.changes, [b, null])
})

test('同会话同路径换页后拒绝旧回执，新候选仍可按新页绑定', async () => {
  const { p, pending, release } = await startDelayedBinding()
  const next = { ...binding, candidateId: 'entry-next' }
  await p.show(b, { binding: next })
  const page = p.state().currentSource
  assert.notEqual(page, p.binder.calls[0].page)
  release(true)
  assert.equal(await pending, false)
  assert.equal(p.sessionId(), '')
  assert.equal(p.isBindingPending(), true)
  p.binder.result = true
  assert.equal(await p.bindPreview(next.sessionId, b), true)
  assert.equal(p.binder.calls.length, 2)
  assert.deepEqual(p.binder.calls[1], { ...next, page })
  assert.equal(p.binder.calls[1].page, page)
  assert.equal(p.sessionId(), next.sessionId)
  assert.equal(p.isBindingPending(), false)
})

test('旧宿主响应和 ready 后的上下文变化都不能抢回当前预览，工作区失效仍清除画面', async () => {
  const p = previewFixture()
  await p.show(a)
  const invoke = p.host.invoke
  let release
  p.host.invoke = () => new Promise(resolve => { release = resolve })
  const late = p.open(b)
  p.host.invoke = invoke
  await p.show(c)
  release(safePage(b))
  assert.equal(await late, false)
  const changed = p.open(b)
  await flush()
  p.host.context = async () => ({ workspace: '/workspace', contextKey: 'two' })
  p.send()
  assert.equal(await changed, false)
  assert.deepEqual(p.changes, [a, c])
  p.invalidateContextOperations()
  assert.deepEqual(p.changes, [a, c, null])
  assert.equal(p.state().currentSafePreview, null)
})

test('静态图解码前保留旧页，失败不公布；成功才禁用点选并换图，恢复交互后移除静态图', async () => {
  const p = previewFixture()
  await p.show(a)
  const image = p.snapshots.createStaticPreview()
  for (const output of [null, image]) {
    let resolveImage
    p.snapshots.createStaticPreview = () => new Promise(resolve => { resolveImage = resolve })
    const result = p.open(b)
    await flush()
    p.send(undefined, { type: 'preview:runtime-error', payload: { message: '无法嵌入' } })
    await flush()
    assert.equal(p.state().frameReady, true)
    assert.deepEqual(p.changes, [a])
    resolveImage(output)
    if (!output) await assert.rejects(result, /静态预览/)
    else assert.equal(await result, true)
  }
  assert.equal(p.state().snapshotImage, image)
  assert.equal(p.get('preview-pick').hidden, true)
  assert.match(p.state().status, /静态图/)
  await p.show(c)
  assert.equal(image.isConnected, false)
  assert.equal(p.get('preview-pick').hidden, false)
  assert.deepEqual(p.changes, [a, b, c])
})

test('工具选择同组页不重读，手动刷新仍按原顺序加载整组', async () => {
  const p = previewFixture()
  await p.show(a, { siblings: [b] })
  const group = p.state().previewPages
  await p.show(b, { fromPreview: true })
  assert.equal(p.state().previewPages, group)
  assert.deepEqual(p.requests, [a, b])
  assert.equal(await p.open(b, { fromPreview: true }), true)
  assert.deepEqual(p.changes, [a, b])
  const refresh = p.refresh()
  await flush()
  const { frame, currentRequestId } = p.state()
  p.send({ frame, requestId: currentRequestId })
  assert.equal(await refresh, true)
  assert.deepEqual(p.requests, [a, b, b, a])
  assert.deepEqual(p.state().previewPages.map(page => page.source.url), [a, b])
  assert.equal(p.state().currentSource.url, b)
})

test('切回浏览器时同主题不重复更新，变更时仍更新页面与工作台', () => {
  const code = sectionBetween(pageSource, 'function applyTheme', 'function nowLabel')
  const root = { dataset: {} }, themes = []
  const applyTheme = new Function('root', 'themeToggle', 'themeIcon', 'workbenchUi', `let selectedTheme; ${code}\nreturn applyTheme`)(
    root, { setAttribute() {} }, {}, { async update({ theme }) { themes.push(theme) } },
  )
  applyTheme('dark')
  applyTheme('dark')
  applyTheme('light')
  assert.equal(root.dataset.theme, 'light')
  assert.deepEqual(themes, ['dark', 'light'])
})

test('上下文切换只使旧异步工作失效，不覆盖用户编辑的路径输入', () => {
  const invalidation = sectionBetween(pageSource, 'function invalidateContextOperations', 'function adoptContext')
  const loadContext = sectionBetween(pageSource, 'async function loadContext', 'function attachEvents')
  const events = sectionBetween(pageSource, 'function attachEvents', 'applyTheme(\'dark\')')

  assert.match(invalidation, /contextRevision \+= 1/)
  assert.match(invalidation, /currentRequestId = makeRequestId\(\)/)
  assert.match(invalidation, /workbenchRequest \+= 1/)
  assert.match(loadContext, /if \(workspace && !pathInputDirty\) pathInput\.value = workspace/)
  assert.match(loadContext, /if \(workspace && !pathInputDirty && \(changed \|\| forceRefresh\)\)/)
  assert.match(events, /pathInput\.addEventListener\('input', \(\) => \{\s*pathInputDirty = true;/)
  const pathEdit = sectionBetween(events, "pathInput.addEventListener('input'", "clearPathButton.addEventListener('click'")
  assert.match(pathEdit, /if \(!loading\) return;/)
  assert.match(pathEdit, /currentRequestId = makeRequestId\(\)/)
  assert.match(pathEdit, /workbenchUi\.updateDesignScreens\(\[\]\)/)
  assert.match(events, /pathInputDirty = true;\s*pathInput\.value = '';/)
})
