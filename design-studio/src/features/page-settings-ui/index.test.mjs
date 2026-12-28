import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEVICE_PRESETS,
  PAGE_SETTINGS_LIMITS,
  normalizePageSettings,
  parseSize,
  validateDimensions,
  validateSafeAreaInsets,
  validateStateId,
  mount,
} from './index.mjs'

class FakeElement {
  constructor(document, tagName) {
    this.ownerDocument = document
    this.tagName = tagName.toUpperCase()
    this.children = []
    this.attributes = new Map()
    this.listeners = new Map()
    this.dataset = {}
    this.style = { setProperty(name, value) { this[name] = String(value) } }
    this.parentNode = null
    this.className = ''
    this.type = ''
    this.value = ''
    this.checked = false
    this.disabled = false
    this.hidden = false
    this._text = ''
  }

  get textContent() { return this._text + this.children.map((child) => child.textContent).join('') }
  set textContent(value) {
    this._text = String(value ?? '')
    this.children.forEach((child) => { child.parentNode = null })
    this.children = []
  }
  set innerHTML(value) { parseHTML(this, String(value)) }
  setAttribute(name, value) {
    const stringValue = String(value)
    this.attributes.set(name, stringValue)
    if (name === 'class') this.className = stringValue
    else if (name === 'id') this.id = stringValue
    else if (name === 'type') this.type = stringValue
    else if (name === 'value') this.value = stringValue
    else if (name.startsWith('data-')) this.dataset[dataKey(name.slice(5))] = stringValue
  }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  removeAttribute(name) { this.attributes.delete(name) }
  addEventListener(type, callback) {
    const callbacks = this.listeners.get(type) || []
    callbacks.push(callback)
    this.listeners.set(type, callbacks)
  }
  removeEventListener(type, callback) {
    this.listeners.set(type, (this.listeners.get(type) || []).filter((item) => item !== callback))
  }
  append(...nodes) { nodes.forEach((node) => this.appendChild(node)) }
  appendChild(node) {
    if (node.parentNode) node.remove()
    this.children.push(node)
    node.parentNode = this
    return node
  }
  replaceChildren(...nodes) {
    this.children.forEach((child) => { child.parentNode = null })
    this.children = []
    this._text = ''
    this.append(...nodes)
  }
  remove() {
    if (!this.parentNode) return
    const index = this.parentNode.children.indexOf(this)
    if (index >= 0) this.parentNode.children.splice(index, 1)
    this.parentNode = null
  }
  matches(selector) { return selector.split(',').some((part) => matchesSelector(this, part.trim())) }
  closest(selector) {
    let current = this
    while (current) {
      if (current.matches(selector)) return current
      current = current.parentNode
    }
    return null
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null }
  querySelectorAll(selector) { return descendants(this).filter((node) => node.matches(selector)) }
  dispatchEvent(event) {
    event.target ||= this
    let current = this
    while (current) {
      event.currentTarget = current
      for (const callback of [...(current.listeners.get(event.type) || [])]) callback(event)
      if (event.bubbles === false) break
      current = current.parentNode
    }
    return !event.defaultPrevented
  }
  click() {
    if (this.disabled || this.hidden) return
    this.dispatchEvent({ type: 'click', bubbles: true, preventDefault() { this.defaultPrevented = true } })
  }
  focus() { this.ownerDocument.activeElement = this }
}

class FakeDocument {
  constructor() {
    this.activeElement = null
    this.defaultView = {}
  }
  createElement(tagName) { return new FakeElement(this, tagName) }
  createTextNode(value) { return { textContent: String(value), parentNode: null } }
}

function dataKey(value) { return value.replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase()) }

function matchesSelector(node, selector) {
  if (selector.startsWith('#')) return node.id === selector.slice(1)
  if (selector.startsWith('.')) return node.className.split(/\s+/).includes(selector.slice(1))
  const dataMatch = /^\[data-([\w-]+)(?:="([^"]*)")?\]$/.exec(selector)
  if (dataMatch) {
    const value = node.dataset[dataKey(dataMatch[1])]
    return dataMatch[2] === undefined ? value !== undefined : value === dataMatch[2]
  }
  return node.tagName.toLowerCase() === selector.toLowerCase()
}

function descendants(node) { return node.children.flatMap((child) => [child, ...descendants(child)]) }

function parseHTML(root, html) {
  root.replaceChildren()
  root._text = ''
  const stack = [root]
  const voidTags = new Set(['input', 'img', 'br', 'hr', 'meta', 'link'])
  for (const token of html.match(/<!--[\s\S]*?-->|<[^>]+>|[^<]+/g) || []) {
    if (token.startsWith('<!--')) continue
    if (token.startsWith('</')) {
      if (stack.length > 1) stack.pop()
      continue
    }
    if (token.startsWith('<')) {
      const tag = /^<([\w-]+)/.exec(token)?.[1]
      if (!tag) continue
      const node = root.ownerDocument.createElement(tag)
      const attributes = token.slice(tag.length + 1, -1)
      const attributePattern = /([\w-]+)(?:="([^"]*)"|'([^']*)'|=([^\s>]+))?/g
      for (const match of attributes.matchAll(attributePattern)) node.setAttribute(match[1], match[2] ?? match[3] ?? match[4] ?? '')
      stack.at(-1).appendChild(node)
      if (!voidTags.has(tag.toLowerCase())) stack.push(node)
      continue
    }
    stack.at(-1)._text += token.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>')
  }
}

function createSettingsStore(initialSettings) {
  let state = { pageSettings: initialSettings }
  const listeners = new Set()
  return {
    getState() { return state },
    subscribe(listener) {
      listeners.add(listener)
      listener(state)
      return () => listeners.delete(listener)
    },
    dispatch(settings) {
      state = { ...state, pageSettings: settings }
      for (const listener of [...listeners]) listener(state)
    },
  }
}

function setupMountedSettings(initialSettings, callbacks = {}) {
  const document = new FakeDocument()
  const root = document.createElement('main')
  const store = createSettingsStore(initialSettings)
  const dispose = mount(root, {
    originalSettings: initialSettings,
    getState: () => store.getState(),
    subscribe: (listener) => store.subscribe(listener),
    onChange: (settings) => store.dispatch(settings),
    ...callbacks,
  })
  const panel = root.children.find((child) => child.tagName === 'SECTION')
  return { document, root, panel, store, dispose }
}

function click(panel, selector) {
  const target = panel.querySelector(selector)
  assert.ok(target, `UI control exists: ${selector}`)
  target.click()
}

function settle() { return new Promise((resolve) => setImmediate(resolve)) }

test('尺寸校验接受竖横屏边界并拒绝小数、空值和越界', () => {
  assert.deepEqual(validateDimensions('390', '844'), {
    valid: true,
    width: 390,
    height: 844,
    size: '390x844',
    orientation: 'portrait',
  })
  assert.equal(validateDimensions('844', '390').orientation, 'landscape')
  assert.equal(validateDimensions(String(PAGE_SETTINGS_LIMITS.min), String(PAGE_SETTINGS_LIMITS.maxHeight)).valid, true)
  assert.equal(validateDimensions('63', '844').valid, false)
  assert.equal(validateDimensions('390.5', '844').valid, false)
  assert.equal(validateDimensions('1367', '768').valid, false)
  assert.equal(validateDimensions('390', '1367').valid, false)
  assert.equal(parseSize(' 768 × 1024 ').size, '768x1024')
  assert.equal(parseSize('390 by 844').valid, false)
})

test('空设置使用 393 × 873，常规、窄屏、宽屏和旧手机都能选择并旋转', () => {
  const initial = normalizePageSettings({})
  assert.equal(initial.size, '393x873')
  assert.deepEqual(initial.selectedDeviceIds, ['phone-393x873', 'tablet-768x1024'])
  const { panel, store, dispose } = setupMountedSettings({})
  const presets = () => panel.querySelectorAll('[data-action="size-preset"]')
  assert.equal(presets()[0].getAttribute('aria-pressed'), 'true')
  assert.match(panel.querySelector('[data-role="preview-subtitle"]').textContent, /^393 × 873 · 竖屏/)
  for (const [width, height] of [[393, 873], [360, 800], [414, 896], [390, 844]]) {
    const size = `${width}x${height}`
    const rotated = `${height}x${width}`
    for (const pair of [size, rotated]) {
      const device = initial.devices.find((item) => item.id === `phone-${pair}`)
      assert.equal(`${device.width}x${device.height}`, pair)
    }
    presets().find((button) => `${button.dataset.width}x${button.dataset.height}` === size).click()
    assert.equal(store.getState().pageSettings.size, size)
    click(panel, '[data-action="rotate-screen"]')
    assert.equal(store.getState().pageSettings.size, rotated)
    assert.equal(store.getState().pageSettings.orientation, 'landscape')
  }
  dispose()
})

test('已有尺寸、显式网页类型及旧设备选择不随手机默认值变化', () => {
  const previous = normalizePageSettings({ size: '390x844', devices: ['390x844', '844x390'] })
  assert.equal(previous.size, '390x844')
  assert.deepEqual(previous.selectedDeviceIds, ['phone-390x844', 'phone-844x390'])
  const custom = normalizePageSettings({ width: 412, height: 915, selectedDeviceIds: ['phone-390x844'] })
  assert.equal(custom.size, '412x915')
  assert.deepEqual(custom.selectedDeviceIds, ['phone-390x844'])
  const web = normalizePageSettings({ kind: 'web', width: 1280, height: 800, selectedDeviceIds: [] })
  assert.equal(web.kind, 'web')
  assert.equal(web.size, '1280x800')
  assert.deepEqual(web.selectedDeviceIds, [])
})

test('安全区仅接受非负整数且设置和小于屏幕高度', () => {
  assert.deepEqual(validateSafeAreaInsets({ top: 47, bottom: 34, left: 0, right: 0 }), {
    valid: true,
    top: 47,
    bottom: 34,
    left: 0,
    right: 0,
  })
  assert.equal(validateSafeAreaInsets({ top: -1, bottom: 34, left: 0, right: 0 }).valid, false)
  assert.equal(validateSafeAreaInsets({ top: 20.5, bottom: 34, left: 0, right: 0 }).valid, false)
  assert.equal(validateSafeAreaInsets({ top: 201, bottom: 34, left: 0, right: 0 }).valid, false)
  assert.equal(validateDimensions(64, 80).valid, true)
})

test('规范化移动端页面设置保留显式空设备并约束状态、主题和选择', () => {
  const settings = normalizePageSettings({
    kind: 'phone',
    width: 844,
    height: 390,
    safeArea: { enabled: true, top: '24', bottom: 20, left: 0, right: 0 },
    deviceOptions: [],
    selectedDeviceIds: ['unknown'],
    theme: 'dark',
    states: [{ id: 'paid', label: '已付款' }, { id: '../unsafe', label: '不安全' }],
    pageState: 'paid',
  })
  assert.equal(settings.kind, 'app')
  assert.equal(settings.size, '844x390')
  assert.equal(settings.safeArea.top, 24)
  assert.equal(settings.theme, 'dark')
  assert.equal(settings.pageState, 'paid')
  assert.deepEqual(settings.devices, [])
  assert.deepEqual(settings.selectedDeviceIds, [])
  assert.deepEqual(settings.states.map((item) => item.id), ['paid', 'default', 'empty', 'loading', 'error'].slice(0, PAGE_SETTINGS_LIMITS.maxStates))
  assert.equal(DEVICE_PRESETS.some((device) => device.orientation === 'landscape'), true)
})

test('页面状态 ID 只允许有限的安全字符', () => {
  assert.deepEqual(validateStateId('paid'), { valid: true, id: 'paid' })
  assert.equal(validateStateId('_empty-2').valid, true)
  assert.equal(validateStateId('bad/name').valid, false)
  assert.equal(validateStateId('x'.repeat(33)).valid, false)
})

function editWidth(panel, width) {
  const input = panel.querySelector('[data-setting="width"]')
  assert.ok(input, 'width input exists')
  input.value = String(width)
  input.dispatchEvent({ type: 'input', bubbles: true })
}

function widthValue(panel) { return Number(panel.querySelector('[data-setting="width"]').value) }

test('工作台由外壳返回，先收起高级设置；没连接保存时只能预览、恢复', async () => {
  let back
  let exits = 0
  const { panel, document, dispose } = setupMountedSettings(normalizePageSettings({}), {
    ui: {}, panelId: 'page-settings',
    registerSystemBackHandler(handler) { back = handler; return () => { back = null } },
    onBack() { exits++ },
  })
  assert.equal(panel.querySelector('[data-action="back"]').hidden, true)
  click(panel, '[data-theme-value="dark"]')
  assert.equal(panel.querySelector('[data-action="save"]').disabled, true)
  assert.match(panel.querySelector('[data-role="footer-note"]').textContent, /仅供预览/)
  click(panel, '[data-action="restore"]')
  await settle()
  assert.equal(panel.querySelector('[data-role="phone-preview"]').dataset.theme, 'light')
  const group = panel.querySelector('[data-role="safe-error"]').closest('details')
  group.open = true
  assert.equal(back(), true)
  assert.equal(group.open, false)
  assert.equal(document.activeElement, group.querySelector('summary'))
  assert.equal(exits, 0)
  assert.equal(back(), true)
  assert.equal(exits, 1)
  dispose()
  assert.equal(back, null)
})

test('尺寸示意按当前画幅缩放安全区，成功保存显示宿主实际返回位置', async () => {
  const { panel, dispose } = setupMountedSettings(normalizePageSettings({ width: 390, height: 940 }), {
    onSave(settings) { return { settings, path: 'local/settings.json' } },
  })
  const phone = panel.querySelector('[data-role="phone-preview"]')
  assert.equal(phone.style['--psui-safe-top'], '5%')
  click(panel, '[data-action="rotate-screen"]')
  assert.equal(phone.style['--psui-safe-top'], `${4700 / 390}%`)
  click(panel, '[data-action="save"]')
  await settle()
  assert.match(panel.querySelector('[data-role="footer-note"]').textContent, /已保存到 local\/settings.json/)
  dispose()
})

test('编辑同步回 store 后恢复仍回到最初已保存值', async () => {
  const initial = normalizePageSettings({ kind: 'app', width: 390, height: 844, theme: 'light' })
  const { panel, store, dispose } = setupMountedSettings(initial)

  click(panel, '[data-theme-value="dark"]')
  assert.equal(store.getState().pageSettings.theme, 'dark')
  assert.equal(panel.querySelector('[data-role="dirty-status"]').textContent, '未保存')

  click(panel, '[data-action="restore"]')
  await settle()

  assert.equal(widthValue(panel), 390)
  assert.equal(panel.querySelector('[data-theme-value="light"]').getAttribute('aria-pressed'), 'true')
  assert.equal(store.getState().pageSettings.theme, 'light')
  dispose()
})

test('只有保存成功才推进基线，后续恢复回到最近一次成功保存值', async () => {
  const initial = normalizePageSettings({ kind: 'app', width: 390, height: 844 })
  const saveCalls = []
  const { panel, store, dispose } = setupMountedSettings(initial, {
    async onSave(settings, context) { saveCalls.push({ settings, context }) },
  })

  editWidth(panel, 412)
  assert.equal(store.getState().pageSettings.width, 412)
  click(panel, '[data-action="save"]')
  await settle()
  assert.equal(saveCalls.length, 1)
  assert.equal(saveCalls[0].context.previous.width, 390)
  assert.equal(panel.querySelector('[data-role="dirty-status"]').textContent, '已保存')

  editWidth(panel, 768)
  assert.equal(store.getState().pageSettings.width, 768)
  click(panel, '[data-action="restore"]')
  await settle()

  assert.equal(widthValue(panel), 412)
  assert.equal(store.getState().pageSettings.width, 412)
  dispose()
})

test('保存失败不推进基线，恢复仍返回失败保存前的值', async () => {
  const initial = normalizePageSettings({ kind: 'app', width: 390, height: 844 })
  const { panel, store, dispose } = setupMountedSettings(initial, {
    async onSave() { throw new Error('store write failed') },
    async onRestore() {},
  })

  editWidth(panel, 412)
  click(panel, '[data-action="save"]')
  await settle()
  assert.match(panel.querySelector('[data-role="footer-note"]').textContent, /保存失败：store write failed/)
  assert.equal(store.getState().pageSettings.width, 412)

  click(panel, '[data-action="restore"]')
  await settle()

  assert.equal(widthValue(panel), 390)
  assert.equal(store.getState().pageSettings.width, 390)
  dispose()
})

test('clean 状态下外部 store 更新正常成为新的 draft 与恢复基线', async () => {
  const initial = normalizePageSettings({ kind: 'app', width: 390, height: 844 })
  const { panel, store, dispose } = setupMountedSettings(initial)
  const external = normalizePageSettings({ kind: 'app', width: 432, height: 900, theme: 'dark' })

  store.dispatch(external)
  assert.equal(widthValue(panel), 432)
  assert.equal(panel.querySelector('[data-theme-value="dark"]').getAttribute('aria-pressed'), 'true')

  editWidth(panel, 500)
  click(panel, '[data-action="restore"]')
  await settle()

  assert.equal(widthValue(panel), 432)
  assert.equal(store.getState().pageSettings.width, 432)
  dispose()
})
