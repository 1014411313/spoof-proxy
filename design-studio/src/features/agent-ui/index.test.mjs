import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'

import { mount, DESIGN_TOOL_LABELS, MAX_INPUT_LENGTH } from './index.mjs'

class FakeElement {
  constructor(doc, tagName) {
    this.ownerDocument = doc
    this.tagName = tagName.toUpperCase()
    this.children = []
    this.dataset = {}
    this.attributes = new Map()
    this.listeners = new Map()
    this.parentNode = null
    this.className = ''
    this.style = {}
    this.hidden = false
    this.disabled = false
    this.value = ''
    this._text = ''
    this.scrollTop = 0
    this.scrollHeight = 20
    this.clientHeight = 20
  }

  get textContent() { return this._text + this.children.map((child) => child.textContent || '').join('') }
  set textContent(value) {
    this._text = String(value ?? '')
    this.children.forEach((child) => { child.parentNode = null })
    this.children = []
  }
  get isConnected() { return this === this.ownerDocument.root || this.parentNode?.isConnected === true }
  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  removeAttribute(name) { this.attributes.delete(name) }
  addEventListener(name, callback) {
    const callbacks = this.listeners.get(name) || []
    callbacks.push(callback)
    this.listeners.set(name, callbacks)
  }
  removeEventListener(name, callback) {
    if (!callback) this.listeners.delete(name)
    else this.listeners.set(name, (this.listeners.get(name) || []).filter((entry) => entry !== callback))
  }
  append(...nodes) { nodes.forEach((node) => this.insert(node, this.children.length)) }
  prepend(...nodes) { [...nodes].reverse().forEach((node) => this.insert(node, 0)) }
  insert(node, index) {
    if (node.parentNode) node.remove()
    this.children.splice(index, 0, node)
    node.parentNode = this
  }
  replaceChildren(...nodes) {
    this.children.forEach((child) => { child.parentNode = null })
    this.children = []
    nodes.forEach((node) => this.insert(node, this.children.length))
    this._text = ''
  }
  remove() {
    if (!this.parentNode) return
    const index = this.parentNode.children.indexOf(this)
    if (index >= 0) this.parentNode.children.splice(index, 1)
    this.parentNode = null
  }
  contains(node) { return node === this || descendants(this).includes(node) }
  blur() { this.ownerDocument.activeElement = null }
  focus() { this.ownerDocument.activeElement = this }
  dispatchEvent(event) {
    event.target ||= this
    event.currentTarget = this
    for (const callback of [...(this.listeners.get(event.type) || [])]) callback(event)
    return !event.defaultPrevented
  }
  click() {
    if (this.disabled || this.hidden) return
    this.dispatchEvent({ type: 'click', preventDefault() { this.defaultPrevented = true } })
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null }
  querySelectorAll(selector) { return descendants(this).filter((node) => matches(node, selector)) }
}

function descendants(node) {
  return node.children.flatMap((child) => [child, ...descendants(child)])
}

function matches(node, selector) {
  if (selector === 'input') return node.tagName === 'INPUT'
  if (selector === 'textarea') return node.tagName === 'TEXTAREA'
  if (selector === 'button') return node.tagName === 'BUTTON'
  if (selector.startsWith('[data-agent-ui=')) return node.dataset.agentUi === 'true'
  if (selector.startsWith('[data-choice=')) return node.dataset.choice === selector.match(/\[data-choice="([^"]+)"\]/)?.[1]
  if (selector.startsWith('[data-role=')) return node.dataset.role === selector.match(/\[data-role="([^"]+)"\]/)?.[1]
  if (selector.startsWith('.')) return node.className.split(/\s+/).includes(selector.slice(1))
  return false
}

function createDocument() {
  const documentListeners = new Map()
  let objectUrl = 0
  const doc = {
    visibilityState: 'visible',
    activeElement: null,
    root: null,
    listeners: documentListeners,
    createElement(tagName) { return new FakeElement(doc, tagName) },
    createTextNode(value) { return { textContent: String(value), parentNode: null, remove() { this.parentNode = null } } },
    addEventListener(name, callback) { documentListeners.set(name, callback) },
    removeEventListener(name) { documentListeners.delete(name) },
    defaultView: {
      URL: {
        createObjectURL() { objectUrl += 1; return `blob:fake-${objectUrl}` },
        revokeObjectURL() {},
      },
    },
  }
  doc.root = new FakeElement(doc, 'main')
  return doc
}

function setup(context = {}) {
  const doc = createDocument()
  const root = doc.root
  const unmount = mount(root, context)
  const app = root.children.find((child) => child.dataset.agentUi === 'true')
  const find = (selector) => app.querySelector(selector)
  return { doc, root, app, unmount, find }
}

function settle() {
  return new Promise((resolve) => setImmediate(resolve))
}

async function settleMany(count = 3) {
  for (let index = 0; index < count; index += 1) await settle()
}

function click(element) {
  assert.ok(element, 'expected interactive element')
  element.click()
  if (element.type === 'submit') {
    let parent = element.parentNode
    while (parent && parent.tagName !== 'FORM') parent = parent.parentNode
    parent?.dispatchEvent({ type: 'submit', preventDefault() { this.defaultPrevented = true } })
  }
}

function allText(node) {
  return [node.textContent, ...descendants(node).map((child) => child.textContent)].join(' ')
}

test('初始化展示宿主配置、空态和能力缺失，不伪造 AI 回复', async () => {
  const { app, find, unmount } = setup({ sessionId: 's-mobile' })
  await settleMany()
  assert.match(allText(app), /会话消息不可用/)
  assert.match(allText(app), /宿主未提供当前供应商/)
  assert.match(allText(app), /model\.listProviders/)
  assert.match(allText(app), /tools\.list/)
  assert.match(allText(app), /sendMessage/)
  assert.equal(find('textarea').disabled, true)
  assert.equal(find('.agent-ui__button--send').disabled, true)
  assert.equal(unmount.getState().messages.length, 0)
  assert.equal(descendants(app).filter((node) => node.tagName === 'SCRIPT').length, 0)
  unmount()
  assert.equal(app.isConnected, false)
})

test('通过宿主 chat callbacks 发送消息、读取运行状态并请求取消', async () => {
  const calls = []
  let running = false
  const hostMessages = [{ id: 'm1', role: 'assistant', content: '之前的设计说明' }]
  const { app, find, unmount } = setup({
    sessionId: 'session-17',
    callbacks: {
      chat: {
        async listMessages(sessionId, options) {
          calls.push(['listMessages', sessionId, options.limit])
          return { sessionId, messages: hostMessages }
        },
        async sendMessage(sessionId, text) {
          calls.push(['sendMessage', sessionId, text])
          hostMessages.push({ id: 'u2', role: 'user', content: text })
          running = true
        },
        async getRunState(sessionId) {
          calls.push(['getRunState', sessionId])
          return { sessionId, run: { running, status: running ? 'running' : 'idle' } }
        },
        async stop(sessionId) { calls.push(['stop', sessionId]); running = false },
        async listApprovals() { return { tool: null, question: null, plan: null } },
      },
      model: {
        async listProviders() { return { providers: [{ id: 'host-p', name: '宿主供应商' }] } },
        async listModels({ providerId }) { assert.equal(providerId, 'host-p'); return { models: [{ id: 'host-m', name: '宿主模型' }] } },
      },
      tools: { async list({ includeSchema }) { assert.equal(includeSchema, true); return { tools: [{ name: 'preview_page' }] } } },
    },
    state: { providerId: 'host-p', provider: { id: 'host-p', name: '宿主供应商' }, model: { id: 'host-m', name: '宿主模型' } },
  })
  await settleMany()
  const input = find('textarea')
  input.value = '请设计移动端首页'
  input.dispatchEvent({ type: 'input' })
  assert.equal(find('.agent-ui__button--send').disabled, false)
  click(find('.agent-ui__button--send'))
  await settleMany()
  assert.ok(calls.some(([name, sessionId, text]) => name === 'sendMessage' && sessionId === 'session-17' && text === '请设计移动端首页'))
  assert.equal(unmount.getState().run.running, true)
  assert.equal(unmount.getState().messages.at(-1).content, '请设计移动端首页')
  assert.match(allText(app), /宿主供应商/)
  assert.match(allText(app), /宿主模型/)
  assert.match(allText(app), /工具目录：1 项/)
  click(find('.agent-ui__button--stop'))
  await settleMany()
  assert.ok(calls.some(([name, sessionId]) => name === 'stop' && sessionId === 'session-17'))
  unmount()
})

test('支持全部 14 个设计工具调用与对应结果卡片', async () => {
  const tools = Object.keys(DESIGN_TOOL_LABELS)
  assert.equal(tools.length, 14)
  const toolCalls = tools.map((name, index) => ({ id: `call-${index}`, name, arguments: { request: name } }))
  const toolResults = toolCalls.map((call) => ({
    id: `result-${call.id}`,
    role: 'tool',
    toolCallId: call.id,
    toolName: call.name,
    content: JSON.stringify({ ok: false, tool: call.name, status: 'unavailable', error: { code: 'SERVICE_UNAVAILABLE', message: '服务未接入' } }),
  }))
  const { app, unmount } = setup({
    sessionId: 'tool-session',
    state: {
      messages: [
        { id: 'assistant-tool-calls', role: 'assistant', content: '设计工具调用记录', toolCalls },
        ...toolResults,
      ],
    },
  })
  await settleMany()
  assert.equal(app.querySelectorAll('.agent-ui__tool-card').length, 14)
  for (const label of Object.values(DESIGN_TOOL_LABELS)) assert.match(allText(app), new RegExp(label))
  assert.match(allText(app), /服务不可用/)
  assert.match(allText(app), /服务未接入/)
  unmount()
})

test('审批按宿主数据提供一次、始终允许（仅可记忆时）与拒绝', async () => {
  for (const choice of ['once', 'always', 'reject']) {
    const resolved = []
    const approval = { id: `approval-${choice}`, toolName: 'writeFile', summary: '写入当前设计文件', rememberablePatterns: choice === 'always' ? ['workspace-file'] : [] }
    const { app, unmount } = setup({
      sessionId: 'approval-session',
      state: { approvals: { tool: approval } },
      callbacks: {
        chat: {
          async listMessages() { return [] },
          async getRunState() { return { running: true, status: 'waiting-user' } },
          async listApprovals() { return { tool: approval } },
          async resolveToolApproval(sessionId, requestId, selected) { resolved.push({ sessionId, requestId, selected }) },
        },
      },
    })
    await settleMany()
    const onceButton = app.querySelector('[data-choice="once"]')
    const alwaysButton = app.querySelector('[data-choice="always"]')
    const rejectButton = app.querySelector('[data-choice="reject"]')
    assert.ok(onceButton)
    assert.ok(rejectButton)
    assert.equal(Boolean(alwaysButton), choice === 'always')
    const buttons = { once: onceButton, always: alwaysButton, reject: rejectButton }
    click(buttons[choice])
    await settleMany()
    assert.deepEqual(resolved, [{ sessionId: 'approval-session', requestId: approval.id, selected: choice }])
    unmount()
  }
})

const question = {
  id: 'request-1', sessionId: 'mobile', questions: [
    { question: '选择风格？', header: '视觉', multiSelect: false, options: [{ label: '简洁', description: '少装饰' }, { label: '多彩', description: '高饱和' }] },
    { question: '需要哪些页面？', header: '页面', multiSelect: true, options: [{ label: '首页' }, { label: '订单' }, { label: '购物车' }] },
  ],
}
const plan = { id: 'request-1', sessionId: 'mobile', reason: '调整移动端布局' }

function choose(input, checked = true) {
  input.checked = checked
  input.dispatchEvent({ type: 'change' })
}

function typeAnswer(input, value) {
  input.value = value
  input.dispatchEvent({ type: 'input' })
}

test('提问与同 ID 工具及计划共存；按题提交选项原文和自填，阻止空答、重复提交和自动审批', async () => {
  const calls = []
  let resolve
  let approvals = { sessionId: 'mobile', tool: { id: plan.id, toolName: 'writeFile' }, question, plan }
  const { app, find, unmount } = setup({
    sessionId: 'mobile',
    callbacks: { chat: {
      async listApprovals() { return approvals },
      async resolveQuestion(...args) { calls.push(args); return new Promise((done) => { resolve = done }) },
      async resolveToolApproval() { assert.fail('不应处理工具审批') },
      async resolvePlanApproval() { assert.fail('不应处理计划审批') },
    } },
  })
  await settleMany()
  assert.equal(app.querySelectorAll('.agent-ui__approval').length, 3)
  assert.match(app.textContent, /少装饰/)
  assert.match(app.textContent, /已回答 0 \/ 2/)
  const submit = find('[data-choice="answer"]')
  const [simple, colorful, home, orders, cart] = app.querySelectorAll('input')
  const [first, second] = app.querySelectorAll('.agent-ui__custom-answer')
  assert.equal(simple.type, 'radio')
  assert.equal(home.type, 'checkbox')
  assert.ok(app.querySelectorAll('input').every((input) => !input.checked))
  choose(simple)
  choose(colorful)
  assert.equal(simple.checked, false)
  typeAnswer(first, '  自拟风格  ')
  assert.equal(colorful.checked, false)
  typeAnswer(second, '   ')
  assert.equal(submit.disabled, true)
  click(submit)
  choose(cart)
  choose(orders)
  choose(home)
  choose(orders, false)
  typeAnswer(second, '  我的  ')
  unmount.update({ name: 'chat.run.progress', payload: { sessionId: 'mobile', progressText: '等待回答' } })
  unmount.update({ name: 'chat.approvals.changed', payload: { sessionId: 'mobile', approvals } })
  assert.equal(find('.agent-ui__custom-answer'), first)
  assert.equal(submit.disabled, false)
  assert.equal(calls.length, 0)
  click(submit)
  click(submit)
  assert.match(app.textContent, /提交中/)
  assert.equal(find('[data-choice="approve"]').disabled, true)
  assert.equal(find('[data-choice="once"]').disabled, true)
  assert.equal(find('.agent-ui__custom-answer').disabled, true)
  assert.deepEqual(calls, [['mobile', 'request-1', [
    { question: '选择风格？', selected: [], customText: '自拟风格' },
    { question: '需要哪些页面？', selected: ['首页', '购物车'], customText: '我的' },
  ]]])
  approvals = { ...approvals, question: null }
  resolve({ ok: true })
  await settleMany()
  assert.match(app.textContent, /回答已提交/)
  assert.equal(find('[data-choice="answer"]'), null)
  assert.equal(find('[data-choice="approve"]').disabled, false)
  assert.equal(find('[data-choice="once"]').disabled, false)
  unmount()
})

test('单选替代自填；提交失败保留草稿，返回键收起输入，重复同步不重复提交', async () => {
  const calls = []
  let back
  const { app, find, unmount } = setup({
    sessionId: 'mobile', onBack(handler) { back = handler },
    callbacks: { chat: {
      async listApprovals() { return { question } },
      async resolveQuestion(...args) {
        calls.push(args)
        return calls.length === 1 ? { ok: false, message: '请重试 /root/private.txt' } : { ok: true }
      },
    } },
  })
  await settleMany()
  const [first, second] = app.querySelectorAll('.agent-ui__custom-answer')
  first.focus()
  assert.equal(back(), true)
  typeAnswer(first, '其它')
  choose(find('input'))
  assert.equal(first.value, '')
  typeAnswer(second, '会员中心')
  click(find('[data-choice="answer"]'))
  await settleMany()
  assert.match(app.textContent, /请重试.*本地路径已隐藏/)
  assert.doesNotMatch(app.textContent, /回答已提交/)
  assert.equal(find('input').checked, true)
  assert.equal(app.querySelectorAll('.agent-ui__custom-answer')[1].value, '会员中心')
  assert.doesNotMatch(JSON.stringify(unmount.getState()), /会员中心/)
  click(find('[data-choice="answer"]'))
  await settleMany()
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1][2][0], { question: '选择风格？', selected: ['简洁'] })
  assert.equal(find('[data-choice="answer"]'), null)
  assert.match(app.textContent, /已提交，等待宿主同步/)
  unmount()
})

test('计划展示 SDK 理由与可选的完整正文，只有明确点击才提交 approve 或 refine', async () => {
  for (const choice of ['approve', 'refine']) {
    const calls = []
    const body = '<script>bad()</script>\n' + '任务'.repeat(3000) + '正文结束 /root/private.txt'
    const { app, find, unmount } = setup({
      sessionId: 'mobile',
      callbacks: { chat: {
        async listApprovals() { return { plan: calls.length ? null : choice === 'approve' ? { ...plan, plan: body } : plan } },
        async resolvePlanApproval(...args) { calls.push(args); return { ok: true } },
      } },
    })
    await settleMany()
    assert.match(app.textContent, /调整移动端布局/)
    if (choice === 'approve') {
      assert.match(app.textContent, /正文结束 \[本地路径已隐藏\]/)
      assert.match(app.textContent, /<script>bad/)
      assert.ok(!descendants(app).some((node) => node.tagName === 'SCRIPT'))
    } else assert.match(app.textContent, /核对会话中的完整计划/)
    assert.equal(find('[data-choice="approve"]').textContent, '同意计划')
    assert.equal(find('[data-choice="refine"]').textContent, '要求修改')
    assert.equal(calls.length, 0)
    click(find(`[data-choice="${choice}"]`))
    await settleMany()
    assert.deepEqual(calls, [['mobile', plan.id, choice]])
    assert.equal(find('[data-choice="approve"]'), null)
    assert.match(app.textContent, /已提交/)
    unmount()
  }
})

test('无回调、未知格式、非待处理状态和错会话均不可操作；不显示未确认的成功', async () => {
  const missing = setup({ sessionId: 'mobile', state: { approvals: { question, plan } } })
  await settleMany()
  assert.match(missing.app.textContent, /chat\.resolveQuestion/)
  assert.match(missing.app.textContent, /chat\.resolvePlanApproval/)
  assert.equal(missing.find('input').disabled, true)
  assert.equal(missing.find('[data-choice="answer"]'), null)
  assert.equal(missing.find('[data-choice="approve"]'), null)
  missing.unmount()
  let calls = 0
  const { app, find, unmount } = setup({
    sessionId: 'mobile', callbacks: { chat: {
      async listApprovals() { return { sessionId: 'other', question, plan } },
      async resolveQuestion() { calls++; return { ok: true } },
      async resolvePlanApproval() {
        calls++
        return [undefined, { status: 'maybe' }, { ok: true, sessionId: 'other' }, { ok: true, requestId: 'other' }][calls - 1]
      },
    } },
  })
  await settleMany()
  const emit = (approvals) => unmount.update({ name: 'chat.approvals.changed', payload: { sessionId: 'mobile', approvals } })
  assert.equal(find('.agent-ui__approval'), null)
  emit({ question: { ...question, sessionId: 'other' }, plan: { ...plan, sessionId: 'other' } })
  assert.equal(find('.agent-ui__approval'), null)
  emit({ question: { ...question, questions: [question.questions[0], { options: [] }] }, plan: { id: 'bad', reason: {} } })
  assert.match(app.textContent, /格式无法识别/)
  assert.equal(find('.agent-ui__approval-button'), null)
  emit({ question: { ...question, id: '' }, plan: { ...plan, state: 'expired' } })
  assert.equal(find('[data-choice="answer"]'), null)
  assert.equal(find('[data-choice="approve"]').disabled, true)
  assert.equal(calls, 0)
  emit({ plan })
  for (let i = 0; i < 4; i++) {
    click(find('[data-choice="approve"]'))
    await settleMany()
    assert.match(app.textContent, /审批失败/)
    assert.doesNotMatch(app.textContent, /已提交/)
  }
  assert.equal(calls, 4)
  unmount()
})

test('晚到列表和过期按钮不能覆盖新请求，卸载后忽略在途确认', async () => {
  let late, resolve, reads = 0, calls = 0
  const { app, find, unmount } = setup({
    sessionId: 'mobile', state: { approvals: { plan } },
    callbacks: { chat: {
      async listApprovals() { reads++; return new Promise((done) => { late = done }) },
      async resolvePlanApproval() { calls++; return new Promise((done) => { resolve = done }) },
    } },
  })
  const original = find('[data-choice="approve"]')
  unmount.update({ name: 'chat.approvals.changed', payload: { sessionId: 'mobile', approvals: { plan: { ...plan, reason: '新计划' } } } })
  late({ plan })
  await settleMany()
  assert.match(app.textContent, /新计划/)
  click(original)
  assert.equal(calls, 0)
  click(find('[data-choice="refine"]'))
  assert.equal(calls, 1)
  unmount()
  resolve({ ok: true })
  await settleMany()
  assert.equal(reads, 1)
  assert.equal(app.isConnected, false)
  assert.doesNotMatch(app.textContent, /已提交/)
})

function approvalClock(doc) {
  const timers = new Map()
  let id = 0
  doc.defaultView.setTimeout = (callback, ms) => {
    assert.equal(ms, 3000)
    timers.set(++id, callback)
    assert.equal(timers.size, 1)
    return id
  }
  doc.defaultView.clearTimeout = (key) => timers.delete(key)
  return {
    get size() { return timers.size },
    tick() {
      assert.equal(timers.size, 1)
      const [key, callback] = timers.entries().next().value
      timers.delete(key)
      return callback()
    },
  }
}

test('前台运行时才轮询聊天审批；隐藏、已出现审批、结束、卸载均停止，无权限后不循环重试', async () => {
  let reads = 0, tools = 0, denied = false, pending = null
  const { app, doc, find, unmount } = setup({
    sessionId: 'mobile',
    callbacks: {
      app: { async isForeground() { return true } },
      tools: { async pending() { tools++; return { approval: null } } },
      chat: {
        async listMessages() { return [] },
        async listApprovals() {
          reads++
          if (denied) return { ok: false, message: '无读取权限' }
          return { sessionId: 'mobile', question: pending }
        },
      },
    },
  })
  const clock = approvalClock(doc)
  const emit = (name, payload = {}) => unmount.update({ name, payload: { sessionId: 'mobile', ...payload } })
  await settleMany()
  assert.equal(clock.size, 0)
  emit('chat.run.started')
  emit('chat.run.progress')
  assert.equal(clock.size, 1)
  emit('ui.lifecycle', { visible: false, reason: 'hidden' })
  assert.equal(clock.size, 0)
  emit('ui.lifecycle', { visible: true, reason: 'resumed' })
  assert.equal(clock.size, 1)
  doc.visibilityState = 'hidden'
  doc.listeners.get('visibilitychange')()
  assert.equal(clock.size, 0)
  doc.visibilityState = 'visible'
  doc.listeners.get('visibilitychange')()
  await clock.tick()
  assert.equal(clock.size, 1)
  pending = question
  await clock.tick()
  assert.equal(reads, 3)
  assert.equal(tools, 1)
  assert.match(app.textContent, /选择风格/)
  assert.equal(clock.size, 0)
  pending = null
  emit('chat.approvals.changed', { approvals: { question: null } })
  denied = true
  await clock.tick()
  assert.match(app.textContent, /无读取权限/)
  emit('chat.run.progress')
  assert.equal(clock.size, 0)
  denied = false
  click(find('.agent-ui__button--icon'))
  await settleMany()
  assert.equal(clock.size, 1)
  emit('chat.run.finished')
  await settleMany()
  assert.equal(clock.size, 0)
  emit('chat.run.started')
  assert.equal(clock.size, 1)
  unmount()
  assert.equal(clock.size, 0)
  assert.equal(doc.listeners.has('visibilitychange'), false)
})

test('慢读取中重复审批事件只串行补读一次；卸载不再接受迟到的结果', async () => {
  let reads = 0, release
  const { doc, unmount } = setup({
    sessionId: 'mobile', state: { run: { running: true } },
    callbacks: { chat: {
      async listApprovals() {
        reads++
        if (reads === 1) return { question: null }
        return new Promise((done) => { release = done })
      },
    } },
  })
  const clock = approvalClock(doc)
  await settleMany()
  const poll = clock.tick()
  for (let n = 0; n < 4; n++) unmount.update({ name: 'chat.approvals.changed', payload: { sessionId: 'mobile' } })
  assert.equal(reads, 2)
  assert.equal(clock.size, 0)
  release({ question })
  await settleMany()
  assert.equal(reads, 3)
  assert.equal(clock.size, 0)
  assert.deepEqual(unmount.getState().approvals, [])
  unmount()
  release({ plan })
  await poll
  assert.equal(reads, 3)
  assert.equal(clock.size, 0)
  assert.deepEqual(unmount.getState().approvals, [])
})

test('无订阅时用运行状态确认结束，停止轮询；未提供 listApprovals 时不轮询', async () => {
  let runChecks = 0
  const { doc, unmount } = setup({ sessionId: 'mobile', callbacks: { chat: {
    async getRunState() { return { running: ++runChecks === 1 } },
    async listApprovals() { return { tool: null, question: null, plan: null } },
  } } })
  const clock = approvalClock(doc)
  await settleMany()
  await clock.tick()
  assert.equal(runChecks, 2)
  assert.equal(unmount.getState().run.running, false)
  assert.equal(clock.size, 0)
  unmount()
  const none = setup({ sessionId: 'mobile', state: { run: { running: true } } })
  const noneClock = approvalClock(none.doc)
  await settleMany()
  assert.equal(noneClock.size, 0)
  none.unmount()
})

test('工作台只订阅会话，不把设计状态当作运行事件；完成事件优先于旧状态', async () => {
  let receive, resolveRead, stopped = 0, storeReads = 0, sent = false
  const designStore = { subscribe() { storeReads++ } }
  const { unmount, find } = setup({
    sessionId: 'mobile', designStore, subscribe: designStore.subscribe,
    callbacks: {
      subscribe(listener) { receive = listener; return () => { stopped++ } },
      chat: {
        async sendMessage() { sent = true; return { accepted: true } },
        async getRunState() { return sent ? new Promise(resolve => { resolveRead = resolve }) : { running: false } },
        async listMessages() { return [] },
      },
    },
  })
  await settleMany()
  assert.equal(storeReads, 0)
  const sending = unmount.send('设计一张首页')
  await settleMany()
  receive({ name: 'chat.run.finished', payload: { sessionId: 'other', status: 'completed' } })
  assert.equal(unmount.getState().run.running, true)
  receive({ name: 'chat.run.finished', payload: { sessionId: 'mobile', status: 'completed' } })
  resolveRead({ running: true })
  await sending
  assert.equal(unmount.getState().run.status, 'completed')
  find('textarea').value = '再调整'
  find('textarea').dispatchEvent({ type: 'input' })
  assert.equal(find('.agent-ui__button--send').disabled, false)
  unmount()
  assert.equal(stopped, 1)
})

test('仅有设计状态订阅时仍按可用能力等待或回读，不显示虚假的同步和排队', async () => {
  const designStore = { subscribe() { assert.fail('不应订阅设计状态') } }
  const base = { sessionId: 'mobile', designStore, subscribe: designStore.subscribe }
  const chat = { async sendMessage() { return { accepted: true } }, async listMessages() { return [] } }
  const none = setup({ ...base, callbacks: { chat } })
  await settleMany()
  await none.unmount.send('发送')
  assert.equal(none.unmount.getState().run.running, false)
  assert.doesNotMatch(none.app.textContent, /实时同步已连接/)
  none.unmount()
  const wait = setup({ ...base, callbacks: { chat: { ...chat, async waitForRun() { return { status: 'completed' } } } } })
  await settleMany()
  await wait.unmount.send('再次发送')
  await settleMany()
  assert.equal(wait.unmount.getState().run.status, 'completed')
  wait.unmount()
  let checks = 0
  const poll = setup({ ...base, callbacks: { chat: {
    ...chat,
    async listApprovals() { return { plan: null } },
    async getRunState() { return { running: ++checks === 2 } },
  } } })
  const clock = approvalClock(poll.doc)
  await settleMany()
  await poll.unmount.send('回读状态')
  await clock.tick()
  assert.equal(poll.unmount.getState().run.running, false)
  assert.equal(clock.size, 0)
  poll.unmount()
})

test('停止失败保留运行态并提供专用重试', async () => {
  let stopCalls = 0
  const { app, unmount } = setup({
    sessionId: 'cancel-session',
    callbacks: {
      chat: {
        async listMessages() { return [] },
        async getRunState() { return { run: { running: true, status: 'running' } } },
        async stop() {
          stopCalls += 1
          if (stopCalls === 1) throw new Error('stop transport unavailable')
        },
      },
    },
  })
  await settleMany()
  click(app.querySelector('.agent-ui__button--stop'))
  await settleMany()
  assert.match(allText(app), /停止失败/)
  assert.equal(unmount.getState().run.running, true)
  assert.equal(app.querySelector('.agent-ui__small-button').textContent, '重试停止')
  click(app.querySelector('.agent-ui__small-button'))
  await settleMany()
  assert.equal(stopCalls, 2)
  assert.equal(unmount.getState().run.running, true)
  unmount()
})

test('tools.pending 审批只调用 tools.resolve；始终允许受 rememberablePatterns 约束', async () => {
  const resolved = []
  const approval = { id: 'tool-approval', name: 'find_icons', summary: '需要调用图标工具', rememberablePatterns: ['icons.read'] }
  const { app, unmount } = setup({
    sessionId: 'tool-approval-session',
    callbacks: {
      chat: {
        async listMessages() { return [] },
        async listApprovals() { return { tool: null } },
      },
      tools: {
        async pending(sessionId) { assert.equal(sessionId, 'tool-approval-session'); return { approval } },
        async resolve(requestId, choice) { resolved.push({ requestId, choice }); return { ok: true } },
      },
    },
  })
  await settleMany()
  assert.ok(app.querySelector('[data-choice="always"]'))
  click(app.querySelector('[data-choice="always"]'))
  await settleMany()
  assert.deepEqual(resolved, [{ requestId: 'tool-approval', choice: 'always' }])
  unmount()
})

test('进度事件、前后台状态与系统返回 callback 可清理', async () => {
  let eventListener
  let backHandler
  let unsubscribeCount = 0
  let backRemoved = 0
  const { doc, app, unmount } = setup({
    sessionId: 'lifecycle-session',
    subscribe(handler) { eventListener = handler; return () => { unsubscribeCount += 1 } },
    callbacks: {
      ui: { onBack(handler) { backHandler = handler; return () => { backRemoved += 1 } } },
      chat: { async listMessages() { return [] }, async getRunState() { return { run: { running: true, status: 'writing', toolName: 'preview_page', progressText: '正在渲染' } } } },
    },
  })
  await settleMany()
  assert.match(allText(app), /工具：preview_page/)
  eventListener({ type: 'ui.lifecycle', payload: { state: 'background', sessionId: 'lifecycle-session' } })
  assert.match(allText(app), /App 后台/)
  doc.activeElement = app.querySelector('textarea')
  assert.equal(backHandler(), true)
  assert.equal(doc.activeElement, null)
  unmount()
  assert.equal(unsubscribeCount, 1)
  assert.equal(backRemoved, 1)
})

test('官方 name 事件与旧 type 事件仅接受当前会话', async () => {
  let eventListener
  const { app, unmount } = setup({
    sessionId: 'event-session',
    callbacks: {
      subscribe(handler) {
        eventListener = handler
        return () => {}
      },
      chat: {
        async listMessages() { return { sessionId: 'event-session', messages: [] } },
        async getRunState() { return { sessionId: 'event-session', run: { running: false, status: 'idle' } } },
      },
    },
  })
  await settleMany()
  assert.equal(typeof eventListener, 'function')

  eventListener({ name: 'chat.run.started', payload: { sessionId: 'other-session' } })
  assert.equal(unmount.getState().run.running, false)
  eventListener({ name: 'chat.run.started', payload: { sessionId: 'event-session' } })
  assert.equal(unmount.getState().run.running, true)
  eventListener({ type: 'chat.run.progress', payload: { sessionId: 'event-session', status: 'writing', progressText: '正在渲染' } })
  assert.equal(unmount.getState().run.status, 'writing')
  assert.equal(unmount.getState().run.progress, '正在渲染')
  eventListener({ name: 'chat.run.progress', payload: { sessionId: 'other-session', status: 'error', progressText: '串会话事件' } })
  assert.equal(unmount.getState().run.status, 'writing')
  eventListener({ name: 'chat.run.progress', payload: { status: 'error', progressText: '缺少会话事件' } })
  assert.equal(unmount.getState().run.status, 'writing')
  eventListener({ name: 'ui.lifecycle', payload: { sessionId: 'other-session', state: 'background' } })
  assert.match(allText(app), /App 后台/)
  unmount()
})

test('listMessages、getRunState、waitForRun 的错会话响应不会更新状态', async () => {
  const { unmount } = setup({
    sessionId: 'response-session',
    state: {
      messages: [{ id: 'seed', role: 'assistant', content: '保留这条消息' }],
      run: { running: false, status: 'idle' },
    },
    callbacks: {
      chat: {
        async listMessages() {
          return { sessionId: 'other-response-session', messages: [{ id: 'wrong', role: 'assistant', content: '不应显示' }] }
        },
        async getRunState() {
          return { sessionId: 'other-response-session', run: { running: true, status: 'running' } }
        },
      },
    },
  })
  await settleMany()
  assert.equal(unmount.getState().messages.length, 1)
  assert.equal(unmount.getState().messages[0].id, 'seed')
  assert.equal(unmount.getState().run.running, false)
  unmount()

  let waitCalls = 0
  const waitOnly = setup({
    sessionId: 'wait-session',
    callbacks: {
      chat: {
        async sendMessage() { return { accepted: true } },
        async waitForRun() {
          waitCalls += 1
          return { sessionId: 'other-wait-session', run: { running: false, status: 'completed' } }
        },
      },
    },
  })
  await settleMany()
  await waitOnly.unmount.send('提交等待')
  await settleMany()
  assert.equal(waitCalls, 1)
  assert.equal(waitOnly.unmount.getState().run.status, 'queued')
  waitOnly.unmount()
})

test('发送错误可重试；卸载会取消订阅且晚到事件不会更新', async () => {
  let attempts = 0
  let listener
  let unsubscribed = 0
  const { app, unmount } = setup({
    sessionId: 'retry-session',
    subscribe(callback) { listener = callback; return () => { unsubscribed += 1 } },
    callbacks: {
      chat: {
        async listMessages() { return [] },
        async sendMessage() {
          attempts += 1
          if (attempts === 1) throw new Error('拒绝读取 /root/private/token.txt')
        },
      },
    },
  })
  await settleMany()
  const input = app.querySelector('textarea')
  input.value = '保留此请求'
  input.dispatchEvent({ type: 'input' })
  click(app.querySelector('.agent-ui__button--send'))
  await settleMany()
  assert.match(allText(app), /发送失败/)
  assert.match(allText(app), /本地路径已隐藏/)
  assert.doesNotMatch(allText(app), /\/root\/private\/token\.txt/)
  assert.equal(input.value, '保留此请求')
  click(app.querySelector('.agent-ui__small-button'))
  await settleMany()
  assert.equal(attempts, 2)
  assert.equal(unmount.getState().run.status, 'queued')
  const before = unmount.getState().messages.length
  unmount()
  listener({ type: 'chat.messages.changed', payload: { sessionId: 'retry-session', messages: [{ id: 'late', role: 'assistant', content: '晚到事件' }] } })
  assert.equal(unsubscribed, 1)
  assert.equal(unmount.getState().messages.length, before)
  assert.equal(app.isConnected, false)
})

test('没有 AI callback 时清晰禁用；图片限制、敏感路径隐藏与未接入状态可见', async () => {
  const { app, find, unmount } = setup({
    sessionId: 'no-ai',
    state: {
      messages: [{
        id: 'attachment-message',
        role: 'user',
        content: '<img src=x onerror=alert(1)> 查看 /root/Downloads/secret.png',
        attachments: [{ name: 'secret.png', localPath: '/root/Downloads/secret.png', status: 'attached' }],
      }],
    },
  })
  await settleMany()
  assert.equal(find('textarea').disabled, true)
  assert.equal(find('.agent-ui__button--send').disabled, true)
  assert.match(allText(app), /AI聊天不可用/)
  assert.match(allText(app), /本地路径已隐藏/)
  assert.doesNotMatch(allText(app), /\/root\/Downloads\/secret\.png/)
  assert.equal(app.querySelectorAll('img').length, 0)
  assert.match(allText(app), /<img src=x onerror=alert\(1\)>/)
  assert.doesNotMatch(JSON.stringify(unmount.getState()), /\/root\/Downloads\/secret\.png/)

  const file = { type: 'image/png', size: 1024 }
  let prevented = false
  find('textarea').dispatchEvent({
    type: 'paste',
    clipboardData: { items: [{ type: 'image/png', getAsFile: () => file }] },
    preventDefault() { prevented = true },
  })
  assert.equal(prevented, true)
  assert.equal(unmount.getState().pendingImageCount, 1)
  assert.match(allText(app), /图片不会随文字发送/)
  assert.equal(unmount.getState().pendingImageCount <= 4, true)
  assert.equal(MAX_INPUT_LENGTH, 32000)
  unmount()
})

test('空会话示例只填写未编辑的草稿，详情可返回，未接进度源时不显示跳转', async () => {
  const sends = []
  let back
  const { app, find, unmount } = setup({
    sessionId: 's', navigate() {},
    registerSystemBackHandler(fn) { back = fn; return () => { back = null } },
    callbacks: { chat: {
      async listMessages(sessionId) { return { sessionId, messages: [] } },
      async sendMessage(...args) { sends.push(args) },
    } },
  })
  try {
    await settleMany()
    assert.doesNotMatch(app.textContent, /看进度/)
    const info = find('.agent-ui__info')
    info.open = true
    assert.equal(back(), true)
    assert.equal(info.open, false)
    const example = app.querySelectorAll('button').find((item) => item.textContent === '填入示例')
    const draft = find('.agent-ui__textarea')
    click(example)
    assert.match(draft.value, /记账首页/)
    assert.equal(find('.agent-ui__button--send').disabled, false)
    draft.value = '我的需求'
    draft.dispatchEvent({ type: 'input' })
    click(example)
    assert.equal(draft.value, '我的需求')
    assert.deepEqual(sends, [])
  } finally { unmount() }
  assert.equal(back, null)
})

test('移动端触控尺寸、安全区、键盘与慢更新降级样式为静态约束', async () => {
  const source = await readFile(new URL('./index.mjs', import.meta.url), 'utf8')
  assert.match(source, /min-height: 44px/)
  assert.match(source, /env\(safe-area-inset-top/)
  assert.match(source, /env\(safe-area-inset-bottom/)
  assert.match(source, /font-size: 16px/)
  assert.match(source, /@media \(max-width: 520px\)/)
  assert.match(source, /@media \(max-width: 370px\)/)
  assert.match(source, /prefers-reduced-motion: reduce\), \(update: slow\)/)
  assert.doesNotMatch(source, /overflow-x:\s*hidden/)
})
