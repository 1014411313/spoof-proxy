import test from 'node:test'
import assert from 'node:assert/strict'
import { limits, mount } from './index.mjs'

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase()
    this.ownerDocument = ownerDocument
    this.children = []
    this.attributes = {}
    this.dataset = {}
    this.listeners = new Map()
    this.value = ''
    this.disabled = false
    this.removed = false
  }

  get childNodes() { return this.children }
  get textContent() { return this._textContent || '' }
  set textContent(value) { this._textContent = String(value); this.children = [] }

  appendChild(node) {
    node.parentNode = this
    this.children.push(node)
    return node
  }

  replaceChildren(...nodes) {
    this.children = []
    for (const node of nodes) this.appendChild(node)
  }

  setAttribute(name, value) { this.attributes[name] = String(value) }
  removeAttribute(name) { delete this.attributes[name] }
  addEventListener(name, listener) { this.listeners.set(name, listener) }
  dispatch(name, extra = {}) {
    const listener = this.listeners.get(name)
    if (listener) listener({ key: '', currentTarget: this, ...extra })
  }
  blur() { this.dispatch('blur') }
  focus() { this.ownerDocument.activeElement = this }
  remove() { this.removed = true }
}

class FakeDocument {
  createElement(tagName) { return new FakeElement(tagName, this) }
}

function rootFor(document) {
  return {
    ownerDocument: document,
    children: [],
    appendChild(node) { node.parentNode = this; this.children.push(node); return node },
  }
}

function findAll(node, predicate, result = []) {
  for (const child of node.children || []) {
    if (predicate(child)) result.push(child)
    findAll(child, predicate, result)
  }
  return result
}

function byText(root, text) {
  return findAll(root, (node) => node.textContent === text)[0]
}

function inputByLabel(root, label) {
  return findAll(root, (node) => node.attributes['aria-label'] === label && ['INPUT', 'TEXTAREA'].includes(node.tagName))[0]
}

const flush = async () => { await new Promise((resolve) => setImmediate(resolve)) }

test('mount renders primitive fields, nested data and accessible boolean switch from injected state', () => {
  const root = rootFor(new FakeDocument())
  const dispose = mount(root, {
    state: {
      status: 'ready',
      data: { profile: { name: '林', age: 28, enabled: true }, tags: ['首项'] },
      initial: { profile: { name: '林', age: 28, enabled: true }, tags: ['首项'] },
      schema: { type: 'object', properties: { profile: { title: '个人资料', type: 'object' } } },
    },
    callbacks: { onChange() {} },
  })
  assert.equal(root.children.length, 1)
  assert.ok(byText(root, '个人资料'))
  assert.equal(inputByLabel(root, 'name').value, '林')
  assert.equal(inputByLabel(root, 'age').value, '28')
  const toggle = findAll(root, (node) => node.attributes.role === 'switch')[0]
  assert.equal(toggle.attributes['aria-checked'], 'true')
  dispose()
  assert.equal(root.children[0].removed, true)
})

test('edits, list add and list delete are submitted only through injected onChange', async () => {
  const calls = []
  const root = rootFor(new FakeDocument())
  mount(root, {
    state: { data: { name: 'A', active: false, items: ['one'] }, initial: { name: 'A', active: false, items: ['one'] }, schema: {} },
    callbacks: { onChange(data, meta) { calls.push({ data, meta }) } },
  })
  const name = inputByLabel(root, 'name')
  name.value = 'B'
  name.dispatch('change')
  await flush()
  assert.equal(calls.at(-1).data.name, 'B')
  assert.equal(calls.at(-1).meta.action, 'edit')

  const add = byText(root, '添加列表项')
  add.dispatch('click')
  await flush()
  assert.deepEqual(calls.at(-1).data.items, ['one', 'one'])
  assert.equal(calls.at(-1).meta.action, 'list-add')

  const remove = findAll(root, (node) => node.attributes['aria-label'] === '删除第 1 项')[0]
  remove.dispatch('click')
  await flush()
  assert.deepEqual(calls.at(-1).data.items, ['one'])
  assert.equal(calls.at(-1).meta.action, 'list-delete')
})

test('single restore, restore all and save require the injected callbacks; save asks for confirmation first', async () => {
  const changes = []
  const saves = []
  const root = rootFor(new FakeDocument())
  mount(root, {
    state: { data: { title: 'Changed', count: 4 }, initial: { title: 'Base', count: 2 }, schema: {} },
    callbacks: {
      onChange(data, meta) { changes.push({ data, meta }) },
      onSaveInitial(data) { saves.push(data) },
    },
  })
  const restore = byText(root, '恢复此项')
  restore.dispatch('click')
  await flush()
  assert.equal(changes.at(-1).data.title, 'Base')
  assert.equal(changes.at(-1).meta.action, 'restore-item')

  byText(root, '全部恢复初始数据').dispatch('click')
  assert.ok(byText(root, '确认全部恢复'))
  byText(root, '确认全部恢复').dispatch('click')
  await flush()
  assert.deepEqual(changes.at(-1).data, { title: 'Base', count: 2 })

  const countInput = inputByLabel(root, 'count')
  countInput.value = '8'
  countInput.dispatch('change')
  await flush()
  byText(root, '保存为初始数据').dispatch('click')
  assert.equal(saves.length, 0)
  assert.ok(byText(root, '确认保存'))
  assert.equal(root.ownerDocument.activeElement.textContent, '取消')
  byText(root, '确认保存').dispatch('click')
  await flush()
  assert.deepEqual(saves.at(-1), { title: 'Base', count: 8 })
})

test('loading, error and disabled states are rendered without enabling host operations', () => {
  const loadingRoot = rootFor(new FakeDocument())
  mount(loadingRoot, { state: { status: 'loading' }, callbacks: { onChange() {}, onSaveInitial() {} } })
  assert.ok(byText(loadingRoot, '正在加载模拟数据…'))

  const errorRoot = rootFor(new FakeDocument())
  mount(errorRoot, { state: { status: 'error', error: '读取失败', data: { title: 'A' }, initial: {} }, callbacks: { onChange() {} } })
  assert.ok(byText(errorRoot, '读取失败'))
  assert.equal(inputByLabel(errorRoot, 'title'), undefined)

  const disabledRoot = rootFor(new FakeDocument())
  mount(disabledRoot, { state: { status: 'ready', disabled: true, data: { title: 'A' }, initial: {} }, callbacks: { onChange() {} } })
  assert.ok(byText(disabledRoot, '当前数据为只读状态。'))
  assert.equal(inputByLabel(disabledRoot, 'title').disabled, true)
})

test('input data safety bounds are enforced before rendering', () => {
  const root = rootFor(new FakeDocument())
  const tooLong = 'x'.repeat(limits.maxTextLength + 1)
  mount(root, { state: { data: { value: tooLong }, initial: {}, schema: {} }, callbacks: { onChange() {} } })
  assert.ok(byText(root, `文本长度不能超过 ${limits.maxTextLength} 个字符。`))
  assert.equal(limits.maxDepth, 8)
  assert.equal(limits.maxFields, 200)
  assert.equal(limits.maxArrayItems, 100)
})

function mockPanel(callbacks) {
  const root = rootFor(new FakeDocument())
  const dispose = mount(root, {
    state: { status: 'empty' },
    mockPanel: { source: 'pages/mock.json' },
    callbacks,
  })
  const click = (text) => byText(root, text).dispatch('click')
  const preview = () => JSON.parse(findAll(root, (node) => node.tagName === 'PRE')[0].textContent)
  return { root, click, preview, dispose }
}

test('panel loads on demand, renders text only, and never carries a draft confirmation across a reload', async () => {
  const calls = []
  const { root, click, preview } = mockPanel({
    onLoadSource() { calls.push('source'); return { title: '<img src=x>' } },
    onLoadDraft() { calls.push('draft'); return { title: '草稿' } },
    onChange(data) { return { data } },
    onSaveDraft(data, meta) { calls.push({ data, meta }) },
  })
  assert.ok(byText(root, '暂无模拟数据。'))
  assert.ok(byText(root, '当前来源：pages/mock.json'))
  assert.deepEqual(calls, [])
  click('加载同目录数据')
  assert.ok(byText(root, '正在读取同目录的 mock.json…'))
  assert.ok(byText(root, '打开私有草稿').disabled)
  await flush()
  assert.deepEqual(preview(), { title: '<img src=x>' })
  assert.equal(findAll(root, (node) => node.tagName === 'IMG').length, 0)
  click('保存私有草稿')
  assert.ok(byText(root, '确认保存'))
  click('打开私有草稿')
  await flush()
  assert.equal(byText(root, '确认保存'), undefined)
  assert.deepEqual(preview(), { title: '草稿' })
  const input = inputByLabel(root, 'title')
  input.value = '新标题'
  input.dispatch('change')
  await flush()
  assert.deepEqual(preview(), { title: '新标题' })
  click('保存私有草稿')
  click('取消')
  assert.deepEqual(calls, ['source', 'draft'])
  click('保存私有草稿')
  click('确认保存')
  await flush()
  assert.deepEqual(calls.at(-1), { data: { title: '新标题' }, meta: { confirmed: true } })
  assert.ok(byText(root, '已保存并核对私有草稿，未修改 mock.json。'))
  assert.equal(byText(root, '全部恢复初始数据'), undefined)
})

test('paste works without filesystem capabilities, prompts before replacement and preserves data on invalid input', async () => {
  const { root, click, preview } = mockPanel({ onPaste: JSON.parse })
  assert.ok(byText(root, '加载同目录数据').disabled)
  assert.ok(byText(root, '打开私有草稿').disabled)
  const paste = (text) => {
    const input = inputByLabel(root, '粘贴 JSON 对象')
    input.value = text
    input.dispatch('input')
    click('载入粘贴内容')
  }
  paste('{"n":1}')
  await flush()
  assert.deepEqual(preview(), { n: 1 })
  assert.ok(byText(root, '保存私有草稿').disabled)
  paste('[]')
  click('确认载入')
  await flush()
  assert.deepEqual(preview(), { n: 1 })
  assert.equal(findAll(root, (node) => node.attributes.role === 'alert').length, 1)
  paste('{"n":2}')
  click('取消')
  assert.deepEqual(preview(), { n: 1 })
  click('载入粘贴内容')
  click('确认载入')
  await flush()
  assert.deepEqual(preview(), { n: 2 })
})

test('sample is loaded through paste validation and requires confirmation before replacement or saving', async () => {
  const calls = []
  const { root, click, preview } = mockPanel({
    onPaste(text) { calls.push('paste'); return JSON.parse(text) },
    onLoadSource() { calls.push('read'); return { name: '文件数据' } },
    onChange(data) { return { data } },
    onSaveDraft(data, meta) { calls.push({ data, meta }) },
  })
  assert.deepEqual(calls, [])
  click('试用示例')
  await flush()
  const sample = preview()
  assert.equal(sample['名额'], 12)
  assert.equal(inputByLabel(root, '标题').value, sample['标题'])
  click('加载同目录数据')
  assert.ok(byText(root, '确认载入'))
  click('取消')
  assert.equal(root.ownerDocument.activeElement.textContent, '加载同目录数据')
  assert.deepEqual(preview(), sample)
  click('保存私有草稿')
  assert.deepEqual(calls, ['paste'])
  click('确认保存')
  await flush()
  assert.deepEqual(calls.at(-1), { data: sample, meta: { confirmed: true } })
  click('加载同目录数据')
  await flush()
  assert.equal(preview().name, '文件数据')
})

test('draft write failure keeps edits and disposal cancels queued confirmations', async () => {
  let attempts = 0
  const { root, click, preview, dispose } = mockPanel({
    onLoadSource: () => ({ count: 1 }),
    onChange: (data) => ({ data }),
    onSaveDraft() { attempts++; throw new Error('无法核实草稿。') },
  })
  click('加载同目录数据')
  await flush()
  const count = inputByLabel(root, 'count')
  count.value = '5'
  count.dispatch('change')
  await flush()
  click('保存私有草稿')
  click('确认保存')
  await flush()
  assert.equal(byText(root, '保存失败：无法核实草稿。').attributes.role, 'alert')
  assert.deepEqual(preview(), { count: 5 })
  assert.ok(byText(root, '全部恢复初始数据'))
  click('保存私有草稿')
  click('确认保存')
  dispose()
  await flush()
  assert.equal(attempts, 1)
})

test('applying or restoring the group is explicit, synchronous, independent of draft writes, and reflects later edits', async () => {
  const calls = []
  const { root, click, preview } = mockPanel({
    onPaste: JSON.parse,
    onChange: (data) => ({ data }),
    onSaveDraft() { assert.fail('applying a preview is not a draft save') },
    onApplyMockPreview(data) {
      calls.push(data)
      return { screens: 2, bindings: data ? 3 : 0, warnings: [] }
    },
  })
  assert.equal(byText(root, '应用到整组预览'), undefined)
  const paste = inputByLabel(root, '粘贴 JSON 对象')
  paste.value = '{"name":"林"}'
  paste.dispatch('input')
  click('载入粘贴内容')
  await flush()
  assert.deepEqual(calls, [])
  click('保存私有草稿')
  click('应用到整组预览')
  assert.deepEqual(calls, [{ name: '林' }])
  assert.equal(byText(root, '确认保存'), undefined)
  assert.equal(byText(root, '已应用到 2 个预览页面，3 条数据绑定生效。').attributes.role, 'status')
  assert.equal(byText(root, '应用到整组预览'), undefined)
  const name = inputByLabel(root, 'name')
  name.value = '周'
  name.dispatch('change')
  await flush()
  assert.deepEqual(calls, [{ name: '林' }])
  click('应用到整组预览')
  click('还原预览数据')
  assert.deepEqual(calls, [{ name: '林' }, { name: '周' }, null])
  assert.deepEqual(preview(), { name: '周' })
  assert.equal(byText(root, '已还原 2 个预览页面。').attributes.role, 'status')
  assert.equal(byText(root, '还原预览数据'), undefined)
  assert.ok(byText(root, '应用到整组预览'))
})

test('remount restores applied data and reset controls; rejected or malformed apply results preserve edits and retry', async () => {
  const root = rootFor(new FakeDocument())
  const applied = { name: '林' }
  let mode = 'reject'
  const dispose = mount(root, {
    mockPanel: { source: 'pages/mock.json' },
    state: { status: 'ready', data: applied, initial: applied },
    callbacks: {
      getAppliedMockData: () => applied,
      onChange: (data) => ({ data }),
      onApplyMockPreview(data) {
        if (mode === 'reject') throw new Error('请重新打开面板。')
        if (mode === 'malformed') return undefined
        data.name = '不允许回写面板'
        return { screens: 2, bindings: 2, warnings: ['<script>不可执行</script>'] }
      },
    },
  })
  assert.ok(byText(root, '当前来源：整组预览'))
  assert.ok(byText(root, '还原预览数据'))
  assert.equal(byText(root, '应用到整组预览'), undefined)
  const name = inputByLabel(root, 'name')
  name.value = '周'
  name.dispatch('change')
  await flush()
  const apply = () => byText(root, '应用到整组预览').dispatch('click')
  apply()
  assert.equal(byText(root, '预览未更新：请重新打开面板。').attributes.role, 'alert')
  mode = 'malformed'
  apply()
  assert.equal(byText(root, '预览未更新：预览应用未返回有效的安全结果。').attributes.role, 'alert')
  mode = 'ok'
  apply()
  assert.equal(inputByLabel(root, 'name').value, '周')
  assert.equal(findAll(root, (node) => node.tagName === 'SCRIPT').length, 0)
  assert.match(findAll(root, (node) => node.attributes.role === 'alert')[0].textContent, /不可执行/u)
  assert.equal(byText(root, '应用到整组预览'), undefined)
  dispose()
})
