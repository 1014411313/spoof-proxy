import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_TOKENS,
  STYLE_TEXT,
  TOKEN_GROUPS,
  injectTokens,
  isValidTokens,
  mount,
  normalizeTokens,
  tokenCssName,
  tokensToCss,
  validateColor,
  validateCssValue,
  validateNumber,
  validateTokens,
} from './index.mjs'

function styleTarget() {
  const values = new Map()
  return {
    values,
    setProperty(name, value) { values.set(name, String(value)) },
  }
}

class FakeElement {
  constructor(document, tagName) {
    this.ownerDocument = document
    this.tagName = tagName.toUpperCase()
    this.children = []
    this.parentNode = null
    this.attributes = new Map()
    this.listeners = new Map()
    this.dataset = {}
    this.style = styleTarget()
    this.value = ''
    this.disabled = false
    this.hidden = false
    this.text = ''
  }

  set textContent(value) {
    this.text = String(value ?? '')
    this.children = []
  }

  get textContent() {
    return this.text + this.children.map((child) => child.textContent ?? '').join('')
  }

  append(...nodes) {
    for (const node of nodes) {
      if (!node) continue
      node.parentNode = this
      this.children.push(node)
    }
  }

  appendChild(node) {
    this.append(node)
    return node
  }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null
    this.children = []
    this.text = ''
    this.append(...nodes)
  }

  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  removeAttribute(name) { this.attributes.delete(name) }

  addEventListener(name, callback) {
    const list = this.listeners.get(name) || []
    list.push(callback)
    this.listeners.set(name, list)
  }

  removeEventListener(name, callback) {
    this.listeners.set(name, (this.listeners.get(name) || []).filter((item) => item !== callback))
  }

  dispatch(name, event = {}) {
    const payload = { target: this, preventDefault() { this.defaultPrevented = true }, ...event }
    for (const listener of this.listeners.get(name) || []) listener(payload)
    return payload
  }

  focus() { this.ownerDocument.activeElement = this }
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end }

  remove() {
    if (!this.parentNode) return
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this)
    this.parentNode = null
  }

  removeChild(node) {
    const index = this.children.indexOf(node)
    if (index >= 0) this.children.splice(index, 1)
    node.parentNode = null
    return node
  }

  matches(selector) {
    if (selector.includes(',')) return selector.split(',').some((part) => this.matches(part.trim()))
    if (/:not\(:disabled\)/.test(selector) && this.disabled) return false
    const tag = /^([a-z][\w-]*)/i.exec(selector)
    if (tag && this.tagName !== tag[1].toUpperCase()) return false
    const selectorWithoutAttributes = selector.replace(/\[[^\]]+\]/g, '').replace(/:not\([^)]*\)/g, '')
    const classes = [...selectorWithoutAttributes.matchAll(/\.([\w-]+)/g)].map((match) => match[1])
    if (classes.some((className) => !String(this.className || '').split(/\s+/).includes(className))) return false
    const attrs = [...selector.matchAll(/\[data-([\w-]+)(?:="([^"]*)")?\]/g)]
    if (!tag && attrs.length === 0 && classes.length === 0) return false
    return attrs.every(([, rawKey, expected]) => {
      const key = rawKey.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
      return this.dataset[key] !== undefined && (expected === undefined || String(this.dataset[key]) === expected)
    })
  }

  querySelectorAll(selector) {
    const result = []
    const visit = (node) => {
      for (const child of node.children || []) {
        if (typeof child.matches === 'function' && child.matches(selector)) result.push(child)
        visit(child)
      }
    }
    visit(this)
    return result
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] || null }
}

function fakeEventTarget() {
  const listeners = new Map()
  return {
    listeners,
    addEventListener(name, callback) {
      const entries = listeners.get(name) || []
      entries.push(callback)
      listeners.set(name, entries)
    },
    removeEventListener(name, callback) {
      listeners.set(name, (listeners.get(name) || []).filter((entry) => entry !== callback))
    },
    dispatch(name) {
      for (const callback of listeners.get(name) || []) callback()
    },
  }
}

class FakeDocument {
  constructor() {
    this.head = new FakeElement(this, 'head')
    this.documentElement = new FakeElement(this, 'html')
    this.activeElement = null
    const viewEvents = fakeEventTarget()
    const viewportEvents = fakeEventTarget()
    this.defaultView = Object.assign(viewEvents, {
      innerHeight: 800,
      visualViewport: Object.assign(viewportEvents, { height: 800, offsetTop: 0 }),
    })
  }

  createElement(tagName) { return new FakeElement(this, tagName) }
  createTextNode(text) { return { textContent: String(text), parentNode: null } }
  getElementById(id) { return find(this.head, (node) => node.id === id) || find(this.documentElement, (node) => node.id === id) || null }
}

function find(root, predicate) {
  if (!root || typeof root !== 'object') return null
  if (predicate(root)) return root
  for (const child of root.children || []) {
    const result = find(child, predicate)
    if (result) return result
  }
  return null
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

function mountFixture(context = {}) {
  const doc = new FakeDocument()
  const root = new FakeElement(doc, 'main')
  const dispose = mount(root, context)
  return { doc, root, dispose }
}

test('defines immutable token groups for colors, fonts, sizes, spacing, radii and shadows', () => {
  assert.deepEqual(TOKEN_GROUPS.map(({ id }) => id), ['colors', 'fonts', 'sizes', 'spacing', 'radii', 'shadows'])
  assert.equal(Object.isFrozen(TOKEN_GROUPS), true)
  assert.equal(Object.isFrozen(DEFAULT_TOKENS.colors), true)
  assert.equal(tokenCssName('colors', 'primary'), '--color-primary')
  assert.equal(tokenCssName('colors', 'surface2'), '--color-surface-2')
  assert.equal(tokenCssName('fonts', 'sans'), '--font-sans')
  assert.equal(tokenCssName('sizes', '2xl'), '--text-2xl')
  assert.equal(tokenCssName('spacing', 'md'), '--space-3')
  assert.equal(tokenCssName('radii', 'lg'), '--radius-lg')
  assert.equal(tokenCssName('shadows', 'sm'), '--shadow-sm')
  assert.equal(tokenCssName('colors', 'unknown'), '')
})

test('validates colors and rejects declaration or resource injection', () => {
  assert.equal(validateColor('#abc'), '#aabbcc')
  assert.equal(validateColor('#1234'), '#11223344')
  assert.equal(validateColor('OKLCH(62% 0.2 250)'), 'OKLCH(62% 0.2 250)')
  assert.equal(validateColor('rebeccapurple'), 'rebeccapurple')
  for (const value of ['url(javascript:alert(1))', 'red; color: blue', 'var(--primary)', 'expression(alert(1))', 'unknowncolor']) {
    assert.equal(validateColor(value), null, value)
  }
})

test('validates bounded numeric values, safe CSS values, font stacks and shadows', () => {
  assert.equal(validateNumber('12.25px'), '12.25px')
  assert.equal(validateNumber('1.5rem'), '1.5rem')
  assert.equal(validateNumber('calc(1px + 2px)'), null)
  assert.equal(validateNumber('-1px'), null)
  assert.equal(validateNumber('99999px'), null)
  assert.equal(validateCssValue('0 6px 20px rgba(0,0,0,.08)'), '0 6px 20px rgba(0,0,0,.08)')
  assert.equal(validateCssValue('red; background: url(https://bad)'), '')
  assert.equal(validateCssValue('@import url(https://bad)'), '')
  assert.equal(validateCssValue('"quoted font", system-ui, sans-serif'), '"quoted font", system-ui, sans-serif')
  assert.equal(validateCssValue('url(https://bad)'), '')
  assert.equal(validateCssValue('0 1px'), '0 1px')
})

test('normalizes valid tokens and reports unsafe or malformed values without serializing them', () => {
  const result = validateTokens({
    colors: { primary: '#0af', bg: 'url(javascript:alert(1))' },
    sizes: { md: '18px', xl: '99999px' },
    fonts: { sans: 'system-ui, sans-serif', mono: 'url(https://bad)' },
    spacing: { md: 'calc(10px + 2px)' },
  })
  assert.equal(result.ok, false)
  assert.equal(result.value.colors.primary, '#00aaff')
  assert.equal(result.value.colors.bg, DEFAULT_TOKENS.colors.bg)
  assert.equal(result.value.sizes.md, '18px')
  assert.equal(result.value.sizes.xl, DEFAULT_TOKENS.sizes.xl)
  assert.equal(result.value.fonts.mono, DEFAULT_TOKENS.fonts.mono)
  assert.equal(result.value.spacing.md, DEFAULT_TOKENS.spacing.md)
  assert.deepEqual(result.errors.map(({ path }) => path).sort(), ['colors.bg', 'fonts.mono', 'sizes.xl', 'spacing.md'])
  assert.equal(isValidTokens({ colors: { primary: '#123456' } }), true)
  assert.equal(normalizeTokens({ colors: { primary: '#123456' } }).colors.primary, '#123456')
  assert.equal(isValidTokens(null), false)
})

test('serializes and injects only known normalized custom properties', () => {
  const tokens = normalizeTokens({ colors: { primary: '#abcdef' }, sizes: { md: '18px' } })
  const css = tokensToCss(tokens)
  assert.match(css, /--color-primary: #abcdef;/)
  assert.match(css, /--text-md: 18px;/)
  assert.doesNotMatch(css, /javascript|url\(/i)

  const target = styleTarget()
  injectTokens(target, tokens)
  assert.equal(target.values.get('--color-primary'), '#abcdef')
  assert.equal(target.values.get('--dsm-color-primary'), '#abcdef')
  assert.equal(target.values.get('--text-md'), '18px')
  assert.equal(target.values.get('--dsm-text-md'), '18px')
  assert.throws(() => injectTokens({}, tokens), TypeError)
})

test('mounts previews and grouped editors, saves individual tokens, and unsubscribes', async () => {
  const saved = []
  let onChange
  let unsubscribeCount = 0
  const original = normalizeTokens({ colors: { primary: '#112233' } })
  const fixture = mountFixture({
    state: { tokens: original, savedTokens: original, rules: '- Use the primary color', components: [{ id: 'button', name: 'Primary button', description: 'Main action' }] },
    callbacks: {
      onTokenChange(payload) { onChange = payload },
      onSaveToken(payload) { saved.push(payload) },
      onRestoreAll(payload) { saved.push(payload) },
      subscribe(listener) { this.listener = listener; return () => { unsubscribeCount += 1 } },
      onSelectComponent(payload) { saved.push(payload) },
    },
  })
  const groups = fixture.root.querySelectorAll('.dsm-token-group')
  assert.equal(groups.length, TOKEN_GROUPS.length)
  assert.ok(fixture.root.textContent.includes('CSS tokens'))
  assert.ok(fixture.root.textContent.includes('项目规矩'))
  assert.ok(fixture.root.textContent.includes('组件列表'))

  const primary = fixture.root.querySelector('[data-token-input="colors.primary"]')
  assert.ok(primary)
  primary.value = '#445566'
  primary.dispatch('input')
  await flush()
  assert.equal(onChange.action, 'change-token')
  assert.equal(onChange.cssVariable, '--color-primary')
  assert.equal(fixture.root.querySelector('[data-preview]').style.values.get('--dsm-color-primary'), '#445566')
  const saveButton = find(primary.parentNode.parentNode, (node) => node.dataset?.action === 'save-token')
  assert.ok(saveButton)
  assert.equal(saveButton.disabled, false)
  saveButton.dispatch('click')
  await flush()
  assert.equal(saved.length, 1)
  assert.equal(saved[0].action, 'save-token')
  assert.equal(saved[0].value, '#445566')
  assert.equal(fixture.root.querySelector('[data-action="restore-all"]').disabled, true)

  primary.value = 'url(javascript:alert(1))'
  primary.dispatch('input')
  assert.equal(primary.getAttribute('aria-invalid'), 'true')
  assert.equal(fixture.root.querySelector('[data-preview]').style.values.get('--dsm-color-primary'), '#445566')
  const restoreAll = fixture.root.querySelector('[data-action="restore-all"]')
  assert.equal(restoreAll.disabled, false)
  restoreAll.dispatch('click')
  await flush()
  assert.equal(saved[1].action, 'restore-all')
  assert.equal(saved[1].count, 1)
  assert.equal(primary.getAttribute('aria-invalid'), 'false')
  assert.equal(fixture.root.querySelector('[data-preview]').style.values.get('--dsm-color-primary'), '#445566')

  fixture.dispose()
  assert.equal(unsubscribeCount, 1)
  assert.equal(fixture.root.children.length, 0)
})

test('applies, creates and copies design systems with validated callback payloads', async () => {
  const sourceSystem = { id: 'brand', name: '品牌规范', tokens: { colors: { primary: '#aa2233' } } }
  const events = []
  const fixture = mountFixture({
    state: { tokens: DEFAULT_TOKENS, savedTokens: DEFAULT_TOKENS, systems: [sourceSystem] },
    callbacks: {
      onApplySystem(payload) { events.push(payload); return { tokens: payload.tokens } },
      onCopySystem(payload) { events.push(payload); return { system: { ...payload.system, id: 'brand-copy', name: '品牌规范副本' } } },
      onCreateSystem(payload) { events.push(payload); return { system: { id: 'created', name: payload.name, tokens: payload.tokens } } },
    },
  })
  const systemCard = fixture.root.querySelector('[data-system-id="brand"]')
  assert.ok(systemCard)
  find(systemCard, (node) => node.dataset.action === 'apply-system').dispatch('click')
  await flush()
  assert.equal(events[0].action, 'apply-system')
  assert.equal(fixture.root.querySelector('[data-preview]').style.values.get('--dsm-color-primary'), '#aa2233')

  find(systemCard, (node) => node.dataset.action === 'copy-system').dispatch('click')
  await flush()
  assert.equal(events[1].action, 'copy-system')
  assert.ok(fixture.root.querySelector('[data-system-id="brand-copy"]'))

  const create = fixture.root.querySelector('[data-action="create-system"]')
  create.dispatch('click')
  const dialog = fixture.root.querySelector('[data-dialog="create-system"]')
  const inputs = dialog.querySelectorAll('input')
  inputs[0].value = '  新规范  '
  dialog.querySelector('form').dispatch('submit')
  await flush()
  assert.equal(events[2].action, 'create-system')
  assert.equal(events[2].name, '新规范')
  assert.ok(fixture.root.querySelector('[data-system-id="created"]'))
  fixture.dispose()
})

test('creates a keyboard-safe dialog that tracks the visual viewport and restores or delegates system back', () => {
  let backHandler
  let unregisterCount = 0
  const fixture = mountFixture({
    state: { tokens: DEFAULT_TOKENS, savedTokens: DEFAULT_TOKENS },
    callbacks: {
      onCreateSystem() {},
      registerSystemBackHandler(handler) {
        backHandler = handler
        return () => { unregisterCount += 1 }
      },
    },
  })
  const opener = fixture.root.querySelector('[data-action="create-system"]')
  opener.focus()
  opener.dispatch('click')
  const backdrop = fixture.root.querySelector('[data-dialog="create-system"]')
  const dialog = backdrop.querySelector('form')
  assert.equal(dialog.getAttribute('role'), 'dialog')
  assert.equal(dialog.getAttribute('aria-modal'), 'true')
  assert.match(STYLE_TEXT, /max-height: calc\(var\(--dsm-dialog-viewport-height, 100vh\) - 28px\)/)
  assert.match(STYLE_TEXT, /overflow-y: auto/)
  assert.equal(backdrop.style.values.get('--dsm-dialog-viewport-height'), '800px')

  fixture.doc.defaultView.visualViewport.height = 356
  fixture.doc.defaultView.visualViewport.offsetTop = 18
  fixture.doc.defaultView.visualViewport.dispatch('resize')
  assert.equal(backdrop.style.values.get('--dsm-dialog-viewport-height'), '356px')
  assert.equal(backdrop.style.values.get('--dsm-dialog-viewport-top'), '18px')

  const inputs = dialog.querySelectorAll('input')
  const focusableSelector = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'
  assert.equal(dialog.querySelectorAll(focusableSelector).length, 4)
  inputs[0].focus()
  const tab = dialog.dispatch('keydown', { key: 'Tab', shiftKey: true })
  assert.equal(tab.defaultPrevented, true)
  const dialogButtons = dialog.querySelectorAll('button')
  assert.equal(fixture.doc.activeElement, dialogButtons[dialogButtons.length - 1])
  const cancel = dialog.querySelector('[data-action="cancel-create-system"]')
  cancel.dispatch('click')
  assert.equal(fixture.root.querySelector('[data-dialog="create-system"]'), null)
  assert.equal(fixture.doc.activeElement, opener)
  assert.equal(unregisterCount, 1)
  assert.deepEqual(fixture.doc.defaultView.visualViewport.listeners.get('resize'), [])

  opener.dispatch('click')
  const nextDialog = fixture.root.querySelector('[data-dialog="create-system"]').querySelector('form')
  nextDialog.dispatch('keydown', { key: 'Escape' })
  assert.equal(fixture.root.querySelector('[data-dialog="create-system"]'), null)
  assert.equal(fixture.doc.activeElement, opener)
  assert.equal(unregisterCount, 2)

  opener.dispatch('click')
  assert.equal(backHandler(), true)
  assert.equal(fixture.root.querySelector('[data-dialog="create-system"]'), null)
  assert.equal(fixture.doc.activeElement, opener)
  assert.equal(unregisterCount, 3)
  fixture.dispose()
})

test('loads component rows through a callback and saves project rules without evaluating text', async () => {
  const actions = []
  let subscribed
  const fixture = mountFixture({
    state: { tokens: DEFAULT_TOKENS, savedTokens: DEFAULT_TOKENS, rules: 'Current rules' },
    callbacks: {
      getComponents() { return [{ id: 'card', name: 'Card', description: 'Reusable card', usage: '<c-card />' }] },
      onRules(payload) { actions.push(payload) },
      onComponents(payload) { actions.push(payload) },
      subscribe(listener) { subscribed = listener; return () => {} },
    },
  })
  await flush()
  const component = fixture.root.querySelector('[data-component-id="card"]')
  assert.ok(component)
  component.dispatch('click')
  await flush()
  assert.equal(actions[0].action, 'select-component')
  assert.equal(actions[0].component.usage, '<c-card />')

  const rules = fixture.root.querySelector('[data-rules-input]')
  rules.value = '<script>not evaluated</script>\nUse safe colors'
  const save = fixture.root.querySelector('[data-action="save-rules"]')
  save.dispatch('click')
  await flush()
  assert.equal(actions[1].action, 'save-rules')
  assert.equal(actions[1].text, '<script>not evaluated</script>\nUse safe colors')

  subscribed({ status: 'error', error: 'host unavailable', tokens: DEFAULT_TOKENS, systems: [], components: [] })
  assert.ok(fixture.root.textContent.includes('读取失败：host unavailable'))
  fixture.dispose()
})

test('renders current page colors and variables from the safe preview data instead of a sample template', () => {
  const fixture = mountFixture({
    pageDesign: {
      available: true,
      fileName: 'home.html',
      variables: [
        { name: '--brand', value: '#123456', isColor: true },
        { name: '--space-unit', value: '8px' },
      ],
      colors: [{ value: '#123456', property: '--brand', selector: '页面变量' }],
    },
    onSendPageDesignRequest() {},
  })
  const page = fixture.root.querySelector('.dsm-page-design')
  assert.ok(page)
  assert.ok(page.textContent.includes('home.html'))
  assert.ok(page.textContent.includes('--brand'))
  assert.ok(page.textContent.includes('#123456'))
  assert.ok(page.textContent.includes('--space-unit'))
  assert.ok(page.textContent.includes('勾选并确认新值'))
  assert.equal(page.querySelector('[data-action="send-page-design-request"]').disabled, true)
  fixture.dispose()
})

test('switches between page, sample, and library without losing draft values or sending', () => {
  const sent = []
  const { root, dispose } = mountFixture({
    pageDesign: { available: true, fileName: 'home.html', variables: [{ name: '--brand', value: '#112233' }] },
    onSendPageDesignRequest(payload) { sent.push(payload) },
  })
  const tab = (key) => root.querySelector(`[data-section="${key}"]`)
  const brand = root.querySelector('[data-page-variable-value="--brand"]')
  brand.value = '#aa3344'
  brand.dispatch('input')
  for (const key of ['sample', 'library', 'page']) {
    tab(key).dispatch('click')
    assert.equal(tab(key).getAttribute('aria-pressed'), 'true')
    const visible = root.querySelectorAll('.dsm-section').filter((item) => !item.hidden)
    assert.equal(visible.length, 1)
    assert.equal(visible[0].id, tab(key).getAttribute('aria-controls'))
  }
  assert.equal(root.querySelector('[data-page-variable-value="--brand"]').value, '#aa3344')
  assert.deepEqual(sent, [])
  dispose()
})

test('requires explicit selection and a changed confirmed value before sending only requested variables', async () => {
  const sent = []
  const fixture = mountFixture({
    pageDesign: {
      available: true,
      fileName: 'colors.css',
      variables: [
        { name: '--brand', value: '#123456' },
        { name: '--surface', value: '#ffffff' },
      ],
      colors: [],
    },
    onSendPageDesignRequest(payload) { sent.push(payload); return { status: 'queued', accepted: true } },
  })
  const send = fixture.root.querySelector('[data-action="send-page-design-request"]')
  assert.equal(send.disabled, true)
  const selected = fixture.root.querySelector('[data-page-variable-select="--brand"]')
  selected.checked = true
  selected.dispatch('change')
  assert.equal(send.disabled, true)
  const brand = fixture.root.querySelector('[data-page-variable-value="--brand"]')
  brand.value = '#445566'
  brand.dispatch('input')
  assert.equal(send.disabled, false)
  send.dispatch('click')
  await flush()
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0], { action: 'send-page-design-request', changes: [{ name: '--brand', value: '#445566' }] })
  assert.ok(fixture.root.textContent.includes('修改请求已排队，尚未更改文件。'))
  fixture.dispose()
})

test('shows accessible empty and no-session states instead of empty example controls', () => {
  const noPreview = mountFixture({ pageDesign: { available: false, variables: [], colors: [] } })
  assert.ok(noPreview.root.textContent.includes('没有当前安全页面预览'))
  assert.equal(noPreview.root.querySelector('[data-action="send-page-design-request"]'), null)
  noPreview.dispose()

  const noVariables = mountFixture({
    pageDesign: { available: true, variables: [], colors: [{ value: '#112233', property: 'color', selector: 'body' }] },
  })
  assert.ok(noVariables.root.textContent.includes('没有可用会话'))
  assert.ok(noVariables.root.textContent.includes('没有可调整的自定义变量'))
  assert.equal(noVariables.root.querySelector('[data-page-variable-value]'), null)
  noVariables.dispose()
})

test('rejects unsafe variable changes locally and shows a readable send error', async () => {
  let callCount = 0
  const fixture = mountFixture({
    pageDesign: { available: true, variables: [{ name: '--brand', value: '#123456' }], colors: [] },
    onSendPageDesignRequest() { callCount += 1 },
  })
  const selected = fixture.root.querySelector('[data-page-variable-select="--brand"]')
  selected.checked = true
  selected.dispatch('change')
  const input = fixture.root.querySelector('[data-page-variable-value="--brand"]')
  input.value = 'red; background: url(https://bad)'
  input.dispatch('input')
  assert.equal(input.getAttribute('aria-invalid'), 'true')
  assert.equal(fixture.root.querySelector('[data-action="send-page-design-request"]').disabled, true)
  fixture.dispose()

  const failing = mountFixture({
    pageDesign: { available: true, variables: [{ name: '--brand', value: '#123456' }], colors: [] },
    async onSendPageDesignRequest() { throw new Error('session unavailable') },
  })
  const failSelect = failing.root.querySelector('[data-page-variable-select="--brand"]')
  failSelect.checked = true
  failSelect.dispatch('change')
  const failInput = failing.root.querySelector('[data-page-variable-value="--brand"]')
  failInput.value = '#445566'
  failInput.dispatch('input')
  failing.root.querySelector('[data-action="send-page-design-request"]').dispatch('click')
  await flush()
  assert.equal(callCount, 0)
  assert.ok(failing.root.textContent.includes('发送失败：session unavailable'))
  failing.dispose()
})

test('keeps responsive touch targets and reduced motion fallbacks for page design controls', async () => {
  const { STYLE_TEXT } = await import('./index.mjs')
  assert.match(STYLE_TEXT, /@media \(max-width: 680px\)/)
  assert.match(STYLE_TEXT, /\.dsm-button, \.dsm-token-action, \.dsm-system-action \{ min-height: 44px; \}/)
  assert.match(STYLE_TEXT, /\.dsm-page-variable-name input \{ width: 44px; height: 44px;/)
  assert.match(STYLE_TEXT, /\.dsm-page-design-actions \.dsm-button \{ min-height: 44px; \}/)
  assert.match(STYLE_TEXT, /@media \(max-width: 430px\)/)
  assert.match(STYLE_TEXT, /prefers-reduced-motion: reduce\), \(update: slow\)/)
})
