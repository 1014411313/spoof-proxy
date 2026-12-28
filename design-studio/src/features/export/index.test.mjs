import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const source = await readFile(new URL('./index.js', import.meta.url), 'utf8')
const exportModule = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`)
const { MAX_OUTPUT_PATH_LENGTH, buildPayload, mount, validateOutputPath } = exportModule

class FakeElement {
  constructor(document, tagName) {
    this.ownerDocument = document
    this.tagName = tagName.toUpperCase()
    this.children = []
    this.parentNode = null
    this.attributes = new Map()
    this.listeners = new Map()
    this.dataset = {}
    this.style = {}
    this.className = ''
    this.value = ''
    this.disabled = false
    this.hidden = false
    this._text = ''
  }

  get textContent() {
    return this._text + this.children.map((child) => child.textContent || '').join('')
  }

  set textContent(value) {
    this._text = String(value ?? '')
    this.children.forEach((child) => { child.parentNode = null })
    this.children = []
  }

  get lastChild() {
    return this.children.at(-1) || null
  }

  append(...nodes) {
    nodes.filter(Boolean).forEach((node) => this.appendChild(node))
  }

  appendChild(node) {
    if (node.parentNode) node.parentNode.removeChild(node)
    node.parentNode = this
    this.children.push(node)
    return node
  }

  replaceChildren(...nodes) {
    this.children.forEach((child) => { child.parentNode = null })
    this.children = []
    this._text = ''
    this.append(...nodes)
  }

  removeChild(node) {
    const index = this.children.indexOf(node)
    if (index >= 0) this.children.splice(index, 1)
    node.parentNode = null
  }

  remove() {
    this.parentNode?.removeChild(this)
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value))
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null
  }

  removeAttribute(name) {
    this.attributes.delete(name)
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || []
    listeners.push(listener)
    this.listeners.set(type, listeners)
  }

  dispatchEvent(event) {
    event.target ||= this
    event.currentTarget = this
    for (const listener of [...(this.listeners.get(event.type) || [])]) listener(event)
    return true
  }

  click() {
    if (this.disabled || this.hidden) return
    this.dispatchEvent({ type: 'click', preventDefault() {} })
  }

  focus() {
    this.ownerDocument.activeElement = this
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null
  }

  querySelectorAll(selector) {
    return descendants(this).filter((node) => matches(node, selector))
  }
}

function descendants(node) {
  return node.children.flatMap((child) => [child, ...descendants(child)])
}

function matches(node, selector) {
  if (selector.startsWith('.')) return node.className.split(/\s+/).includes(selector.slice(1))
  if (selector.startsWith('#')) return node.id === selector.slice(1)
  if (selector === 'input') return node.tagName === 'INPUT'
  if (selector === 'label') return node.tagName === 'LABEL'
  if (selector === 'button') return node.tagName === 'BUTTON'
  if (selector === '[data-output-path="true"]') return node.dataset.outputPath === 'true'
  return false
}

class FakeDocument {
  constructor() {
    this.activeElement = null
    this.baseURI = 'https://workspace.invalid/'
  }

  createElement(tagName) {
    return new FakeElement(this, tagName)
  }
}

function setup(context = {}) {
  const document = new FakeDocument()
  const host = document.createElement('main')
  const dispose = mount(host, context)
  const app = host.children.find((child) => child.dataset.exportUi === 'true')
  return { app, dispose }
}

function baseContext(overrides = {}) {
  const { state: stateOverrides, onExport, ...rest } = overrides
  return {
    state: {
      screens: [{ id: 'home', title: '首页', meta: '390 × 844' }],
      selectedScreens: ['home'],
      format: 'PNG',
      availableFormats: ['PNG', 'HTML', 'ZIP'],
      ...stateOverrides,
    },
    onExport: onExport || (() => ({ accepted: true })),
    ...rest,
  }
}

function allText(node) {
  return [node.textContent, ...descendants(node).map((child) => child.textContent)].join(' ')
}

function flush() {
  return new Promise((resolve) => setImmediate(resolve))
}

async function flushMany(count = 3) {
  for (let index = 0; index < count; index += 1) await flush()
}

test('buildPayload exposes outputPath at the top level and in options', () => {
  const payload = buildPayload({
    format: 'HTML',
    outputPath: 'exports/home.html',
    selectedScreens: ['home'],
    outputMode: 'device',
    deviceFrame: 'phone',
    captureMode: 'viewport',
    layout: 'single',
    collage: 'none',
  }, {
    screens: [{ id: 'home', title: '首页', meta: '390 × 844', raw: { id: 'home' } }],
  })
  assert.equal(payload.outputPath, 'exports/home.html')
  assert.equal(payload.options.outputPath, 'exports/home.html')
})

test('outputPath is initialized from state, remains keyboard-associated, and reaches the export callback', async () => {
  const calls = []
  const fixture = setup(baseContext({
    state: { format: 'HTML', outputPath: 'state/home.html' },
    onExport(payload) {
      calls.push(payload)
      return { accepted: true }
    },
  }))
  const input = fixture.app.querySelector('.export-ui__output-path-input')
  const field = fixture.app.querySelector('.export-ui__output-path-field')
  const label = field.querySelector('label')
  assert.equal(input.value, 'state/home.html')
  assert.equal(input.name, 'outputPath')
  assert.equal(label.htmlFor, input.id)
  assert.equal(input.getAttribute('aria-describedby').startsWith('export-ui-'), true)

  input.value = 'exports/home.html'
  input.dispatchEvent({ type: 'input' })
  fixture.app.querySelector('.export-ui__button--primary').click()
  await flushMany()

  assert.equal(calls.length, 1)
  assert.equal(calls[0].outputPath, 'exports/home.html')
  assert.equal(calls[0].options.outputPath, 'exports/home.html')
  fixture.dispose()
})

test('requireOutputPath blocks an empty path but optional empty paths preserve existing callback behavior', async () => {
  const requiredCalls = []
  const required = setup(baseContext({
    requireOutputPath: true,
    onExport(payload) {
      requiredCalls.push(payload)
      return { accepted: true }
    },
  }))
  assert.equal(required.app.querySelector('.export-ui__output-path-input').value, '')
  assert.equal(required.app.querySelector('.export-ui__button--primary').disabled, true)
  assert.match(allText(required.app), /请填写保存位置和文件名/)
  required.app.querySelector('.export-ui__button--primary').click()
  await flush()
  assert.equal(requiredCalls.length, 0)

  const optionalCalls = []
  const optional = setup(baseContext({
    onExport(payload) {
      optionalCalls.push(payload)
      return { accepted: true }
    },
  }))
  assert.equal(optional.app.querySelector('.export-ui__output-path-input').value, '')
  assert.equal(optional.app.querySelector('.export-ui__button--primary').disabled, false)
  optional.app.querySelector('.export-ui__button--primary').click()
  await flushMany()
  assert.equal(optionalCalls.length, 1)
  assert.equal(optionalCalls[0].outputPath, '')
  required.dispose()
  optional.dispose()
})

test('output path validation rejects dangerous paths, applies length limits, and enforces HTML/ZIP suffixes', () => {
  const dangerous = [
    '../outside.html',
    '/absolute/home.html',
    'C:/outside/home.html',
    'safe\\outside.html',
    'safe/%2e%2e/home.html',
    'safe/\u0000home.html',
    '.hidden/home.html',
  ]
  for (const path of dangerous) assert.equal(validateOutputPath(path, 'HTML').valid, false, path)
  assert.equal(validateOutputPath('a'.repeat(MAX_OUTPUT_PATH_LENGTH + 1), 'PNG').valid, false)
  assert.equal(validateOutputPath('exports/home', 'HTML').valid, false)
  assert.equal(validateOutputPath('exports/home.html', 'HTML').valid, true)
  assert.equal(validateOutputPath('exports/home.html', 'ZIP').valid, false)
  assert.equal(validateOutputPath('exports/home.zip', 'ZIP').valid, true)
  assert.equal(validateOutputPath('exports/home', 'PNG').valid, false)
  assert.equal(validateOutputPath('exports/home.png', 'PNG').valid, true)
  assert.equal(validateOutputPath('', 'HTML').valid, true)
  assert.equal(validateOutputPath('', 'HTML', { required: true }).valid, false)
})

test('snapshot export shows only usable formats, keeps PNG to one static page, and syncs filename suffix', async () => {
  const requests = []
  const fixture = setup({
    snapshotExport: true,
    format: 'HTML',
    outputPath: 'exports/design-time.html',
    state: { format: 'PNG', outputPath: '' },
    screens: [
      { id: 'home', title: '首页', thumbnailUrl: 'data:image/png;base64,YQ==' },
      { id: 'settings', title: '设置', thumbnailUrl: 'data:image/png;base64,Yg==' },
    ],
    callbacks: {
      png(payload) { requests.push(payload); return { content: new Uint8Array([1]), mediaType: 'image/png' } },
      html(payload) { requests.push(payload); return { content: '<!doctype html><title>safe</title>', mediaType: 'text/html' } },
      zip(payload) { requests.push(payload); return { content: new Uint8Array([2]), mediaType: 'application/zip' } },
    },
  })

  const formats = fixture.app.querySelectorAll('.export-ui__choice')
  assert.deepEqual(formats.map((button) => button.querySelector('.export-ui__choice-label').textContent), ['PNG 图片', 'HTML 网页', 'ZIP 压缩包'])
  const input = fixture.app.querySelector('.export-ui__output-path-input')
  assert.equal(input.value, 'exports/design-time.html')
  formats[0].click()
  assert.equal(fixture.app.querySelector('.export-ui__output-path-input').value, 'exports/design-time.png')
  const screenInputs = fixture.app.querySelectorAll('.export-ui__screen-check')
  assert.equal(screenInputs.length, 2)
  assert.equal(screenInputs.every((screen) => screen.type === 'radio'), true)
  screenInputs[1].checked = true
  screenInputs[1].dispatchEvent({ type: 'change' })
  fixture.app.querySelector('.export-ui__button--primary').click()
  await flushMany()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].format, 'PNG')
  assert.deepEqual(requests[0].screenIds, ['settings'])
  assert.equal(requests[0].screens[0].thumbnailUrl, 'data:image/png;base64,Yg==')
  assert.equal(requests[0].screens.length, 1)
  assert.equal(requests[0].snapshotExport, true)
  fixture.dispose()
})

test('save success displays the actual location returned by the save callback', async () => {
  let savedRequest
  const fixture = setup({
    snapshotExport: true,
    format: 'HTML',
    outputPath: 'exports/design-time.html',
    state: { format: 'PNG', outputPath: '' },
    screens: [{ id: 'home', title: '首页', thumbnailUrl: 'data:image/png;base64,YQ==' }],
    callbacks: {
      html: () => ({ content: '<!doctype html><title>safe</title>', mediaType: 'text/html' }),
      zip: () => ({ content: new Uint8Array([1]), mediaType: 'application/zip' }),
    },
    onSave(request) {
      savedRequest = request
      return { status: 'saved', path: '/project/exports/design-time.html', bytes: 42, mediaType: 'text/html' }
    },
  })
  fixture.app.querySelector('.export-ui__button--primary').click()
  await flushMany()
  fixture.app.querySelectorAll('.export-ui__button').find((button) => button.textContent === '保存文件').click()
  await flushMany()
  assert.equal(savedRequest.outputPath, 'exports/design-time.html')
  assert.equal(allText(fixture.app).includes('已保存到：/project/exports/design-time.html'), true)
  fixture.dispose()
})

test('receipts do not imply generated files or confirmed writes, and a changed path invalidates the result', async () => {
  let generated = { accepted: true }
  let receipt = { status: 'saved' }
  let savedCount = 0
  const routes = []
  const { app, dispose } = setup(baseContext({
    state: { format: 'HTML', outputPath: 'exports/a.html' },
    onExport: () => generated,
    onSave() { savedCount++; return receipt },
    navigate: (route) => routes.push(route),
    getLastSavedExport: () => receipt,
  }))
  const action = (name) => app.querySelectorAll('button').find((node) => node.dataset.action === name)
  const note = () => app.querySelector('.export-ui__action-note').textContent
  for (const value of [{ accepted: true }, { status: 'queued' }, {}, false, { ok: false, message: '生成失败' }]) {
    generated = value
    action('generate').click()
    await flush()
    assert.equal(action('save'), undefined)
    assert.doesNotMatch(note(), /已生成|已保存到/)
  }
  generated = { content: '<main>ok</main>' }
  action('generate').click()
  await flush()
  assert.equal(savedCount, 0)
  assert.match(note(), /已生成，尚未写入/)
  action('save').click()
  await flush()
  assert.equal(action('record'), undefined)
  assert.match(note(), /未收到保存位置/)
  receipt = { status: 'error', message: '同名文件' }
  action('save').click()
  await flush()
  assert.match(note(), /保存失败：同名文件/)
  receipt = { status: 'saved', path: '/project/exports/actual.html' }
  action('save').click()
  await flush()
  assert.equal(note(), '已保存到：/project/exports/actual.html')
  assert.equal(action('save'), undefined)
  action('record').click()
  assert.deepEqual(routes, ['share'])
  const path = app.querySelector('.export-ui__output-path-input')
  path.value = 'exports/b.html'
  path.dispatchEvent({ type: 'input' })
  assert.equal(action('record'), undefined)
  assert.equal(action('save'), undefined)
  assert.doesNotMatch(note(), /已保存到/)
  dispose()
})

test('empty screen state is plain Chinese and mobile controls keep touch sizing', () => {
  const fixture = setup(baseContext({ state: { screens: [], selectedScreens: [] } }))
  const pageText = allText(fixture.app)
  assert.match(pageText, /请先到项目里打开一个网页/)
  assert.equal(/callback|workspace|宿主注入/i.test(pageText), false)
  const styleText = fixture.app.children[0].textContent
  assert.match(styleText, /@media \(max-width: 590px\)/)
  assert.match(styleText, /\.export-ui__button\s*\{[^}]*min-height:\s*44px/s)
  assert.match(styleText, /\.export-ui__text-button\s*\{[^}]*min-height:\s*44px/s)
  assert.match(styleText, /\.export-ui__output-path-input\s*\{[^}]*min-height:\s*44px/s)
  assert.doesNotMatch(styleText, /\.export-ui__format-grid\s*\{[^}]*overflow-x:/s)
  assert.doesNotMatch(pageText, /输出模式|预检|拼版|设备框|分享|callback/i)
  fixture.dispose()
})

test('input draft survives state rerender and is disabled while export is busy', async () => {
  let resolveExport
  let stateListener
  const pending = new Promise((resolve) => { resolveExport = resolve })
  const fixture = setup(baseContext({
    subscribe(listener) {
      stateListener = listener
      return () => {}
    },
    onExport() {
      return pending
    },
  }))
  let input = fixture.app.querySelector('.export-ui__output-path-input')
  input.value = 'exports/draft.png'
  input.dispatchEvent({ type: 'input' })
  stateListener({
    progress: 0.5,
    screens: [{ id: 'home', title: '首页', meta: '390 × 844' }],
    selectedScreens: ['home'],
    availableFormats: ['PNG', 'HTML', 'ZIP'],
  })
  input = fixture.app.querySelector('.export-ui__output-path-input')
  assert.equal(input.value, 'exports/draft.png')
  assert.equal(input.disabled, false)

  fixture.app.querySelector('.export-ui__button--primary').click()
  await flush()
  input = fixture.app.querySelector('.export-ui__output-path-input')
  assert.equal(input.disabled, true)
  assert.equal(fixture.app.querySelector('.export-ui__button--primary').disabled, true)

  resolveExport({ accepted: true })
  await flushMany()
  assert.equal(fixture.app.querySelector('.export-ui__output-path-input').disabled, false)
  fixture.dispose()
})
