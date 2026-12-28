import test from 'node:test'
import assert from 'node:assert/strict'
import { filterCommands, matchesShortcut, normalizeCommands } from './index.mjs'

function fakeDocument() {
  return {
    createElement(tag) {
      return {
        tagName: tag,
        children: [],
        attributes: {},
        style: {},
        dataset: {},
        classList: { add() {} },
        append(...nodes) { this.children.push(...nodes) },
        replaceChildren(...nodes) { this.children = [...nodes] },
        setAttribute(name, value) { this.attributes[name] = String(value) },
        removeAttribute(name) { delete this.attributes[name] },
        addEventListener(name, handler) { this.listeners ||= {}; this.listeners[name] = handler },
        removeEventListener() {},
        remove() { this.removed = true },
        focus() { fakeDoc.activeElement = this },
        setSelectionRange() {},
        querySelectorAll() { return [] },
        querySelector() { return null },
        scrollIntoView() {},
        contains(target) { return target === this },
        get isConnected() { return !this.removed },
      }
    },
    createTextNode(text) { return { textContent: String(text) } },
    listeners: new Map(),
    addEventListener(name, handler) { this.listeners.set(name, handler) },
    removeEventListener(name) { this.listeners.delete(name) },
    activeElement: null,
    body: {},
  }
}
const fakeDoc = fakeDocument()

const commands = normalizeCommands([
  { id: 'open-file', label: '打开文件', description: '从工作区打开设计文件', category: '工作区', keywords: ['文档', '文件'], shortcut: 'Mod+O', run() {} },
  { id: 'share', label: '分享项目', description: '生成可分享链接', category: '项目', disabled: true },
  { id: 'missing-action', label: '无回调命令', category: '其他' },
  null,
  { id: 'open-file', label: '再次打开', category: '工作区', execute() {} },
])

test('normalizeCommands accepts injected callbacks, marks non-runnable commands and makes duplicate IDs unique', () => {
  assert.equal(commands.length, 4)
  assert.equal(commands[0].disabled, false)
  assert.equal(commands[0].action, commands[0].raw.run)
  assert.equal(commands[1].disabled, true)
  assert.equal(commands[1].disabledReason, '当前不可用')
  assert.equal(commands[2].disabled, true)
  assert.notEqual(commands[0].id, commands[3].id)
  const duplicateSuffixCollision = normalizeCommands([
    { id: 'same', label: 'First', execute() {} },
    { id: 'same', label: 'Second', execute() {} },
    { id: 'same-2', label: 'Third', execute() {} },
  ])
  assert.deepEqual(duplicateSuffixCollision.map((command) => command.id), ['same', 'same-2', 'same-2-3'])
})

test('filterCommands searches label, description and keywords within the selected category', () => {
  assert.deepEqual(filterCommands(commands, '文档').map((command) => command.id), ['open-file'])
  assert.deepEqual(filterCommands(commands, '链接', '项目').map((command) => command.id), ['share'])
  assert.deepEqual(filterCommands(commands, '文件', '项目'), [])
  assert.equal(filterCommands(commands, '无匹配词').length, 0)
  assert.equal(normalizeCommands([{ id: 'all', category: 'all', execute() {} }])[0].category, '其他')
})

test('matchesShortcut supports configurable Mod, explicit modifiers and exact modifier matching', () => {
  assert.equal(matchesShortcut({ key: 'k', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }, 'Mod+K'), true)
  assert.equal(matchesShortcut({ key: 'k', ctrlKey: false, metaKey: true, altKey: false, shiftKey: false }, 'Mod+K'), true)
  assert.equal(matchesShortcut({ key: 'k', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true }, 'Mod+K'), false)
  assert.equal(matchesShortcut({ key: 'o', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }, 'Ctrl+O'), true)
  assert.equal(matchesShortcut({ key: 'escape', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }, 'Esc'), true)
  assert.equal(matchesShortcut({ key: 'o', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }, 'Ctrl+O'), false)
})

test('mount keeps touch trigger primary and only listens for configured shortcuts', async () => {
  const { mount } = await import('./index.mjs')
  const createRoot = () => ({
    ownerDocument: fakeDoc,
    children: [],
    appendChild(node) { this.children.push(node); node.parentNode = this },
  })
  const root = createRoot()
  const dispose = mount(root, { commands: [{ id: 'refresh', label: '刷新', execute() {} }] })
  assert.equal(root.children.length, 1)
  const section = root.children[0]
  const trigger = section.children[1]
  const shortcut = trigger.children[1]
  assert.equal(trigger.children[0].textContent, '打开命令面板')
  assert.equal(shortcut.hidden, true)
  assert.equal(trigger.attributes['aria-expanded'], 'false')
  assert.equal(fakeDoc.listeners.has('keydown'), false)
  trigger.listeners.click()
  assert.equal(trigger.attributes['aria-expanded'], 'true')
  dispose()
  assert.equal(section.removed, true)

  const configuredRoot = createRoot()
  const disposeConfigured = mount(configuredRoot, {
    commands: [{ id: 'refresh', label: '刷新', execute() {} }],
    shortcuts: { open: 'Ctrl+Shift+P' },
  })
  assert.equal(configuredRoot.children[0].children[1].children[1].hidden, false)
  assert.equal(fakeDoc.listeners.has('keydown'), true)
  disposeConfigured()
  assert.equal(fakeDoc.listeners.has('keydown'), false)
})
