import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_DEVICES,
  MAX_DEVICES,
  MAX_MOBILE_VIEWPORT_WIDTH,
  MAX_VIEWPORT_SIDE,
  MIN_VIEWPORT_SIDE,
  mount,
  normalizeDevice,
  normalizeDevices,
  parseViewportSize,
  validateMobileViewportDimensions,
  validateViewportDimensions,
} from './index.mjs'

test('尺寸校验接受边界与标准整数视口', () => {
  assert.deepEqual(validateViewportDimensions('390', '844'), {
    valid: true,
    width: 390,
    height: 844,
    size: '390x844',
  })
  assert.equal(validateViewportDimensions(String(MIN_VIEWPORT_SIDE), String(MAX_VIEWPORT_SIDE)).valid, true)
  assert.equal(validateViewportDimensions(String(MIN_VIEWPORT_SIDE - 1), '844').valid, false)
  assert.equal(validateViewportDimensions('390', String(MAX_VIEWPORT_SIDE + 1)).valid, false)
  assert.equal(validateViewportDimensions('390.5', '844').valid, false)
  assert.equal(validateViewportDimensions('', '844').valid, false)
})

test('尺寸字符串解析兼容乘号并拒绝越界或非法格式', () => {
  assert.deepEqual(parseViewportSize(' 768 × 1024 '), {
    valid: true,
    width: 768,
    height: 1024,
    size: '768x1024',
  })
  assert.equal(parseViewportSize('1366x900').size, '1366x900')
  assert.equal(parseViewportSize('1440x900').valid, false)
  assert.equal(parseViewportSize('390 by 844').valid, false)
  assert.equal(parseViewportSize('63x844').valid, false)
})

test('手机和平板视口支持竖屏与横屏并排除桌面宽度', () => {
  assert.equal(validateMobileViewportDimensions('390', '844').orientation, '竖屏')
  assert.equal(validateMobileViewportDimensions('844', '390').orientation, '横屏')
  assert.equal(validateMobileViewportDimensions('768', '1024').kind, '平板')
  assert.equal(validateMobileViewportDimensions(String(MAX_MOBILE_VIEWPORT_WIDTH), String(MAX_VIEWPORT_SIDE)).valid, true)
  const tooWide = validateMobileViewportDimensions(String(MAX_MOBILE_VIEWPORT_WIDTH + 1), '768')
  assert.equal(tooWide.valid, false)
  assert.match(tooWide.message, /宽度不能超过/)
  const tooTall = validateMobileViewportDimensions('1024', String(MAX_VIEWPORT_SIDE + 1))
  assert.equal(tooTall.valid, false)
  assert.match(tooTall.message, /高度不能超过/)
})

test('逐屏快照设备保留原始画幅和屏名并按移动端范围校验', () => {
  const screen = normalizeDevice({ id: 'screen-home', title: '首页', width: 390, height: 844, device: 'phone' })
  assert.deepEqual(screen, {
    id: 'screen-home',
    name: '首页',
    width: 390,
    height: 844,
    kind: '手机',
    orientation: '竖屏',
    source: 'external',
  })
  assert.equal(normalizeDevice({ id: 'screen-desktop', title: '桌面屏', width: 1440, height: 900, device: 'desktop' }), null)
})

test('显式外部屏幕按 ID 区分，同尺寸预设仍然去重', () => {
  const screen = { id: 'first', width: 390, height: 844, source: 'external' }
  const devices = normalizeDevices([screen, { ...screen, id: 'second' }, screen, { ...screen, id: 'third', source: 'preset' }])
  assert.deepEqual(devices.map((device) => device.id), ['first', 'second'])
  assert.deepEqual(normalizeDevices(devices), devices)
})

test('设备规范化去重、拒绝桌面或无效数据并限制数量', () => {
  const defaults = normalizeDevices(DEFAULT_DEVICES)
  assert.deepEqual(defaults.map(({ width, height }) => `${width}x${height}`), [
    '393x873', '873x393', '360x800', '414x896', '390x844', '844x390', '768x1024', '1024x768',
  ])
  assert.equal(defaults.filter((device) => device.orientation === '横屏').length, 3)
  assert.equal(normalizeDevice({ name: '<img src=x>', size: '390×844' }).name, '<img src=x>')
  assert.equal(normalizeDevice({ width: 1440, height: 900, kind: 'desktop' }), null)
  assert.equal(normalizeDevice({ width: 390, height: 844, kind: 'laptop' }), null)
  assert.equal(normalizeDevice({ width: 0, height: 844 }), null)

  const duplicateAndInvalid = normalizeDevices([
    { id: 'first', name: '手机', size: '390x844' },
    { id: 'same-size', name: '重复尺寸', size: '390x844' },
    { id: 'bad', width: 30, height: 400 },
    { id: 'desktop', width: 1440, height: 900 },
    { id: 'tablet', width: 768, height: 1024 },
  ])
  assert.deepEqual(duplicateAndInvalid.map((device) => device.id), ['first', 'tablet'])

  const capped = normalizeDevices(Array.from({ length: MAX_DEVICES + 6 }, (_, index) => ({
    id: `device-${index}`,
    width: 64 + index * 2,
    height: 1366,
  })))
  assert.equal(capped.length, MAX_DEVICES)
})

function devicePanel(context, width = 393) {
  const document = {
    createElement(tagName) {
      return {
        tagName, nodeType: 1, ownerDocument: document, children: [], attributes: {}, dataset: {}, style: {}, listeners: {},
        get childNodes() { return this.children },
        get lastChild() { return this.children.at(-1) },
        get isConnected() { return this === root || !!this.parentNode?.isConnected },
        appendChild(node) { this.children.push(node); node.parentNode = this },
        append(...nodes) { nodes.forEach((node) => this.appendChild(node)) },
        replaceChildren() { this.children.forEach((node) => { node.parentNode = null }); this.children = [] },
        remove() { this.parentNode.children = this.parentNode.children.filter((node) => node !== this); this.parentNode = null },
        setAttribute(key, value) { this.attributes[key] = value },
        addEventListener(type, callback) { this.listeners[type] = callback },
        querySelectorAll() { return [] },
        querySelector() { return null },
        find(predicate) { return predicate(this) ? this : this.children.map((child) => child.find(predicate)).find(Boolean) },
        change(value) { this.value = value; this.listeners.change() },
      }
    },
  }
  const root = document.createElement('main')
  root.clientWidth = width
  const devices = ['home', 'order'].map((id) => ({ id, width: 393, height: 873, source: 'external' }))
  const dispose = mount(root, { devices: [...devices, DEFAULT_DEVICES[1]], ...context })
  const picker = (label) => root.find((node) => node.attributes['aria-label'] === label)
  return { root, dispose, picker }
}

const homeOptions = {
  states: [{ name: 'default', label: '正常' }, { name: 'empty', label: '空列表' }], state: 'empty',
  links: [{ url: './order.html?state=paid', label: '<b>订单</b>' }], mockApplied: true,
}

test('手机仅展开页读取选项，静态图外可切状态、按页面链接跳转和返回', () => {
  const calls = []
  let notify, back, options = homeOptions
  const { root, picker, dispose } = devicePanel({
    subscribe(listener) { notify = listener },
    registerSystemBackHandler(handler) { back = handler },
    getPreviewOptions(id) { calls.push(['read', id]); return id === 'home' ? options : null },
    onSelectPreviewState(id, name) {
      calls.push(['state', id, name])
      options = { ...options, state: name }
      notify({ selectedScreenId: id })
      return true
    },
    onFollowPreviewLink(id, url) { calls.push(['link', id, url]); notify({ selectedScreenId: 'order' }); return true },
    onPreviewBack() { notify({ selectedScreenId: 'home' }); return true },
    renderPreview(device, { container }) { return container.ownerDocument.createElement('img') },
  })
  assert.deepEqual(calls, [['read', 'home']])
  assert.ok(root.find((node) => node.tagName === 'img'))
  assert.ok(root.find((node) => node.textContent?.includes('模拟数据，仅在预览中生效')))
  const state = picker('切换页面状态')
  assert.equal(state.value, 'empty')
  state.change('default')
  assert.equal(picker('切换页面状态').value, 'default')
  state.change('empty')
  const link = picker('跳转到页面')
  assert.equal(link.children[1].textContent, '<b>订单</b>')
  link.change('./order.html?state=paid')
  assert.equal(picker('切换页面状态'), undefined)
  assert.equal(picker('跳转到页面'), undefined)
  assert.equal(back(), true)
  assert.equal(picker('切换页面状态').value, 'default')
  dispose()
  link.change('./order.html?state=paid')
  assert.deepEqual(calls, [
    ['read', 'home'], ['state', 'home', 'default'], ['read', 'home'],
    ['link', 'home', './order.html?state=paid'], ['read', 'order'], ['read', 'home'],
  ])
})

test('单看与顶部选择器都先同步真实页，订单普通链接返回首页时更新手机预览', () => {
  const calls = []
  let active = 'home', notify
  function switchPage(id) {
    if (active === id) return true
    active = id
    notify({ selectedScreenId: id, focusedDeviceId: id })
    return true
  }
  const { root, picker, dispose } = devicePanel({
    selectedScreenId: active,
    subscribe(listener) { notify = listener },
    onSelectPreviewScreen(id) { calls.push(['select', id]); return switchPage(id) },
    getPreviewOptions(id) { return id === 'order' ? { links: [{ url: 'home.html', label: '首页' }] } : null },
    onFollowPreviewLink(id, url) { calls.push(['link', id, url]); return switchPage('home') },
  })
  const devices = () => picker('切换设备预览')
  const single = root.find((node) => node.dataset.focusKey === 'focus-order')
  single.listeners.click()
  assert.equal(active, 'order')
  assert.equal(devices().value, 'order')
  picker('跳转到页面').change('home.html')
  assert.equal(active, 'home')
  assert.equal(devices().value, 'home')
  assert.equal(root.find((node) => node.className === 'device-ui__card').dataset.deviceId, 'home')
  devices().change('order')
  devices().change('')
  devices().change(DEFAULT_DEVICES[1].id)
  single.listeners.click()
  assert.equal(devices().value, DEFAULT_DEVICES[1].id)
  assert.deepEqual(calls, [['select', 'order'], ['link', 'order', 'home.html'], ['select', 'order']])
  dispose()
})

test('手机单看和顶部切屏被拒绝或禁用时不会切换本地卡片', () => {
  let notify, calls = 0
  const { root, picker, dispose } = devicePanel({
    subscribe(listener) { notify = listener },
    onSelectPreviewScreen() { if (++calls === 2) throw new Error('不可用'); return false },
  }, 360)
  const single = () => root.find((node) => node.dataset.focusKey === 'focus-order')
  single().listeners.click()
  assert.equal(picker('切换设备预览').value, '')
  picker('切换设备预览').change('order')
  assert.equal(picker('切换设备预览').value, '')
  notify({ disabled: true })
  assert.equal(single().disabled, true)
  assert.equal(picker('切换设备预览').disabled, true)
  single().listeners.click()
  picker('切换设备预览').change('order')
  assert.equal(calls, 2)
  dispose()
})

test('预设和自定视口的静态图可操作当前页状态与链接，设备 ID 不作为页面 ID', () => {
  const calls = []
  const preset = DEFAULT_DEVICES[1]
  const custom = { id: 'custom-411x891', width: 411, height: 891, source: 'custom' }
  const { root, picker, dispose } = devicePanel({
    devices: [preset, custom],
    getDeviceScreenId: () => 'home',
    getPreviewOptions(id) { calls.push(['read', id]); return homeOptions },
    onSelectPreviewScreen(id) { calls.push(['select', id]) },
    onSelectPreviewState(id, state) { calls.push(['state', id, state]); return true },
    onFollowPreviewLink(id, url) { calls.push(['link', id, url]); return true },
    renderPreview(device, { container }) { return container.ownerDocument.createElement('img') },
  })
  assert.ok(root.find((node) => node.tagName === 'img'))
  picker('切换页面状态').change('default')
  picker('切换设备预览').change(custom.id)
  assert.equal(picker('切换页面状态').dataset.focusKey, `preview-name-${custom.id}`)
  picker('跳转到页面').change('./order.html?state=paid')
  assert.deepEqual(calls, [
    ['read', 'home'], ['state', 'home', 'default'], ['read', 'home'], ['link', 'home', './order.html?state=paid'],
  ])
  dispose()
})

test('多页各用自身 ID，无当前页的预设和空选项不展示；拒绝、异常与禁用不会留下错误选择', () => {
  const calls = []
  let notify
  const { root, picker, dispose } = devicePanel({
    subscribe(listener) { notify = listener },
    getPreviewOptions(id) {
      calls.push(['read', id])
      return id === 'home' ? { states: homeOptions.states, state: 'default' } : { links: homeOptions.links }
    },
    onSelectPreviewState(id, name) { calls.push(['state', id, name]); return false },
    onFollowPreviewLink(id, url) { calls.push(['link', id, url]); throw new Error('unavailable') },
  }, 768)
  const state = picker('切换页面状态')
  state.change('empty')
  assert.equal(state.value, 'default')
  assert.ok(root.find((node) => node.textContent?.includes('无法切换页面状态')))
  const link = picker('跳转到页面')
  link.change('./order.html?state=paid')
  assert.equal(link.value, '')
  assert.ok(root.find((node) => node.textContent?.includes('无法跳转')))
  assert.deepEqual(calls, [['read', 'home'], ['read', 'order'], ['state', 'home', 'empty'], ['link', 'order', './order.html?state=paid']])
  notify({ disabled: true })
  assert.equal(picker('切换页面状态').disabled, true)
  assert.equal(picker('跳转到页面').disabled, true)
  dispose()
  const empty = devicePanel({ getPreviewOptions: () => ({ states: [null, { name: ' ' }], links: [] }) })
  assert.equal(empty.root.find((node) => node.className === 'device-ui__preview-options'), undefined)
  empty.dispose()
})
