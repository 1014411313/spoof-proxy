import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AGENT_LOOP_DEFAULTS,
  AgentLoopError,
  createAgentLoop,
  createToolRegistry,
  discoverToolRegistry,
  validateMessages,
} from './index.mjs'

function createModel(responses) {
  const calls = { creates: [], starts: [], reads: [], cancels: [], closes: [] }
  let stream = 0
  const model = {
    async create(input) {
      calls.creates.push(input)
      return { handle: { id: 'handle-1' } }
    },
    async start(input) {
      calls.starts.push(structuredClone(input))
      return { streamId: `stream-${++stream}` }
    },
    async read(input) {
      calls.reads.push(input)
      const result = responses.shift()
      if (result instanceof Error) throw result
      return { events: result.events ?? [], cursor: result.cursor ?? 'end', done: true, status: result.status ?? 'success', final: result.final, error: result.error }
    },
    async cancel(input) {
      calls.cancels.push(input)
      return { ok: true }
    },
    async close(input) {
      calls.closes.push(input)
      return { ok: true }
    },
  }
  return { model, calls }
}

const usage = { input: 12, output: 3 }
const tokenizer = {
  countInput: (messages) => Math.max(1, messages.length * 10),
  countOutput: () => 2,
}
const message = [{ role: 'user', content: '继续' }]

test('defaults and tool registry cap a static registry at fourteen tools', () => {
  assert.equal(AGENT_LOOP_DEFAULTS.maxTools, 14)
  const pluginTools = Array.from({ length: 14 }, (_, index) => ({
    name: `tool_${index}`,
    description: `工具 ${index}`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: () => 'ok',
  }))
  assert.equal(createToolRegistry({ pluginTools }).definitions.length, 14)
  assert.throws(() => createToolRegistry({ pluginTools: [...pluginTools, { ...pluginTools[0], name: 'too_many' }] }), { code: 'TOOL_LIMIT' })
})

test('discovery maps builtin/mcp into app tools and rejects plugin tool calls', async () => {
  let listed
  const registry = await discoverToolRegistry({
    async list(args) {
      listed = args
      return { tools: [
        { name: 'readFile', type: 'builtin', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
        { name: 'search', type: 'mcp' },
        { name: 'plugin__sample__tool', type: 'plugin' },
      ] }
    },
  })
  assert.deepEqual(listed, { includeSchema: true })
  assert.deepEqual(registry.definitions.map((item) => item.name), ['readFile', 'search'])
  assert.throws(() => createToolRegistry({ appTools: [{ name: 'plugin__sample__tool', type: 'builtin' }] }), { code: 'TOOL_NOT_ALLOWED' })
})

test('message validation pairs each toolCall in assistant-before-tool order and retains providerState', () => {
  const providerState = { signature: 'sig', thinkingBlocksJson: '{"block":1}' }
  const messages = [
    { role: 'user', content: '检查截图', images: [{ mimeType: 'image/png', path: '~/workspace/a.png' }] },
    { role: 'assistant', content: '', providerState, toolCalls: [{ id: 'call-1', name: 'readFile', arguments: { path: 'x' } }] },
    { role: 'tool', toolCallId: 'call-1', name: 'readFile', content: 'ok' },
  ]
  assert.deepEqual(validateMessages(messages)[1].providerState, providerState)
  assert.throws(() => validateMessages([messages[0], messages[2], messages[1]]), { code: 'PARAM_INVALID' })
  assert.throws(() => validateMessages([messages[0], messages[1], { ...messages[2], toolCallId: 'wrong' }]), { code: 'PARAM_INVALID' })
  assert.throws(() => validateMessages([messages[0], { ...messages[1], toolCalls: [{ id: 'x', name: 'bad', arguments: '{"path":"x"}', argumentsTruncated: true }] }]), { code: 'PARAM_INVALID' })
})

test('loops through app and plugin tool dispatch, preserving providerState and call pairing', async () => {
  const calls = []
  const { model, calls: modelCalls } = createModel([
    { events: [{ type: 'text', text: 'thinking' }], final: {
      content: '', reasoning: 'plan', providerState: { signature: 'sig-1' },
      toolCalls: [
        { id: 'read-1', name: 'readFile', arguments: { path: 'a' } },
        { id: 'plugin-1', name: 'summarize', arguments: { text: 'raw' } },
      ], usage,
    } },
    { final: { content: '完成', usage } },
  ])
  const hostTools = {
    async execute(input) {
      calls.push(['app', input])
      return { status: 'success', data: { content: 'file' } }
    },
    async pending() { return { approval: null } },
    async resolve() { return { ok: true } },
  }
  const loop = createAgentLoop({
    model,
    hostTools,
    tokenizer,
    pluginTools: [{
      name: 'summarize', description: '本地处理',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
      async handler(args) { calls.push(['plugin', args]); return { result: args.text } },
    }],
  }, {
    providerId: 'provider', model: 'model-x', pluginId: 'sample', appTools: [{ name: 'readFile', type: 'builtin', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } }],
  })
  const progress = []
  loop.onProgress = (event) => progress.push(event)
  const result = await loop.run(message)
  assert.equal(result.status, 'success')
  assert.equal(result.final.content, '完成')
  assert.deepEqual(calls.map((item) => item[0]), ['app', 'plugin'])
  assert.deepEqual(modelCalls.starts[1].messages.slice(-3).map((item) => item.role), ['assistant', 'tool', 'tool'])
  assert.deepEqual(modelCalls.starts[1].messages.at(-3).providerState, { signature: 'sig-1' })
  assert.equal(modelCalls.starts[1].messages.at(-2).toolCallId, 'read-1')
  assert.equal(modelCalls.starts[1].messages.at(-1).toolCallId, 'plugin-1')
  assert.ok(progress.some((event) => event.type === 'model-event'))
  await loop.close()
  assert.deepEqual(modelCalls.closes, [{ handleId: 'handle-1' }])
})

test('structured tool schema is enforced and unknown/plugin tools become tool errors without host execution', async () => {
  const { model } = createModel([
    { final: { content: '', toolCalls: [
      { id: 'bad-1', name: 'readFile', arguments: { path: 9 } },
      { id: 'bad-2', name: 'plugin__not_allowed', arguments: {} },
      { id: 'bad-3', name: 'missing', arguments: {} },
    ], usage } },
    { final: { content: 'handled', usage } },
  ])
  let executions = 0
  const loop = createAgentLoop({
    model,
    hostTools: {
      async execute() { executions++; return { status: 'success', data: 'unexpected' } },
      async pending() { return { approval: null } },
      async resolve() { return { ok: true } },
    },
    tokenizer,
  }, {
    providerId: 'provider', modelName: 'model-x', pluginId: 'sample',
    appTools: [{ name: 'readFile', type: 'builtin', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } }],
  })
  const result = await loop.run(message)
  assert.equal(result.status, 'success')
  assert.equal(executions, 0)
  const toolOutputs = result.messages.filter((item) => item.role === 'tool').map((item) => JSON.parse(item.content))
  assert.deepEqual(toolOutputs.map((item) => item.code), ['PARAM_INVALID', 'TOOL_NOT_ALLOWED', 'TOOL_NOT_FOUND'])
})

test('approval state is pending, resolving then resolved; always requires rememberable patterns', async () => {
  const modelPending = createModel([
    { final: { content: '', toolCalls: [{ id: 'write-1', name: 'writeFile', arguments: { path: 'x', content: 'y' } }], usage } },
    { final: { content: 'approved', usage } },
  ])
  let resolveTool
  let pendingReads = 0
  const hostTools = {
    execute() { return new Promise((resolve) => { resolveTool = resolve }) },
    async pending() {
      pendingReads++
      return { approval: { id: 'approval-1', toolName: 'writeFile', sessionId: 'plugin:sample', rememberablePatterns: [] } }
    },
    async resolve(input) { assert.deepEqual(input, { requestId: 'approval-1', choice: 'once' }); return { ok: true } },
  }
  const events = []
  const loop = createAgentLoop({ model: modelPending.model, hostTools, tokenizer }, {
    providerId: 'provider', modelName: 'model-x', pluginId: 'sample', approvalPollMs: 5,
    appTools: [{ name: 'writeFile', type: 'builtin', inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } }],
  })
  loop.onProgress = (event) => events.push(event)
  const run = loop.run(message)
  for (let attempt = 0; attempt < 50 && loop.getApprovalState().state !== 'pending'; attempt++) await new Promise((resolve) => setTimeout(resolve, 2))
  assert.equal(loop.getApprovalState().state, 'pending')
  assert.ok(pendingReads > 0)
  await assert.rejects(() => loop.resolveApproval('approval-1', 'always'), { code: 'APPROVAL_ALWAYS_UNAVAILABLE' })
  await loop.resolveApproval('approval-1', 'once')
  resolveTool({ status: 'success', data: 'written' })
  const result = await run
  assert.equal(result.status, 'success')
  assert.equal(result.approval.state, 'resolved')
  assert.ok(events.some((event) => event.type === 'approval-pending'))
})

test('rejected approval stays rejected and returns a matched tool result', async () => {
  const { model } = createModel([
    { final: { content: '', toolCalls: [{ id: 'write-reject', name: 'writeFile', arguments: { path: 'x', content: 'y' } }], usage } },
    { final: { content: '已按拒绝处理', usage } },
  ])
  let finishExecution
  const hostTools = {
    execute() { return new Promise((resolve) => { finishExecution = resolve }) },
    async pending() { return { approval: { id: 'approval-reject', sessionId: 'plugin:sample', rememberablePatterns: [] } } },
    async resolve({ requestId, choice }) {
      assert.equal(requestId, 'approval-reject')
      assert.equal(choice, 'reject')
      finishExecution({ status: 'error', code: 'TOOL_USER_REJECTED', message: '使用者拒绝' })
      return { ok: true }
    },
  }
  const loop = createAgentLoop({ model, hostTools, tokenizer }, {
    providerId: 'provider', modelName: 'model-x', pluginId: 'sample', approvalPollMs: 5,
    appTools: [{ name: 'writeFile', type: 'builtin', inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } }],
  })
  const run = loop.run(message)
  for (let attempt = 0; attempt < 50 && loop.getApprovalState().state !== 'pending'; attempt++) await new Promise((resolve) => setTimeout(resolve, 2))
  await loop.resolveApproval('approval-reject', 'reject')
  const result = await run
  assert.equal(result.status, 'success')
  assert.equal(result.approval.state, 'rejected')
  assert.equal(JSON.parse(result.messages.at(-2).content).code, 'TOOL_USER_REJECTED')
  assert.doesNotThrow(() => validateMessages(result.messages))
})

test('unknown token usage is never coerced to zero and is explicit when a budget is active', async () => {
  const { model } = createModel([{ final: { content: 'no usage' } }])
  const guarded = createAgentLoop({ model, tokenizer: { countInput: () => 5 } }, {
    providerId: 'provider', modelName: 'model-x', maxTokens: 100,
  })
  const limited = await guarded.run(message)
  assert.equal(limited.status, 'limit')
  assert.equal(limited.error.code, 'TOKEN_USAGE_UNKNOWN')
  assert.equal(limited.metrics.tokens, null)

  const openModel = createModel([{ final: { content: 'no usage' } }])
  const open = createAgentLoop({ model: openModel.model }, {
    providerId: 'provider', modelName: 'model-x', maxTokens: null,
  })
  const unbudgeted = await open.run(message)
  assert.equal(unbudgeted.status, 'success')
  assert.equal(unbudgeted.metrics.tokens, null)
})

test('cancel rejects the active host approval without dispatching another model turn', async () => {
  const { model, calls } = createModel([
    { final: { content: '', toolCalls: [{ id: 'pending-write', name: 'writeFile', arguments: { path: 'x', content: 'y' } }], usage } },
  ])
  const resolutions = []
  const hostTools = {
    execute() { return new Promise(() => {}) },
    async pending() { return { approval: { id: 'approval-cancel', sessionId: 'plugin:sample', rememberablePatterns: [] } } },
    async resolve(input) { resolutions.push(input); return { ok: true } },
  }
  const loop = createAgentLoop({ model, hostTools, tokenizer }, {
    providerId: 'provider', modelName: 'model-x', pluginId: 'sample', approvalPollMs: 5,
    appTools: [{ name: 'writeFile', type: 'builtin', inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } }],
  })
  const run = loop.run(message)
  for (let attempt = 0; attempt < 50 && loop.getApprovalState().state !== 'pending'; attempt++) await new Promise((resolve) => setTimeout(resolve, 2))
  assert.equal(loop.getApprovalState().state, 'pending')
  await loop.cancel('test')
  const result = await run
  assert.equal(result.status, 'cancelled')
  assert.equal(result.approval.state, 'cancelled')
  assert.deepEqual(resolutions, [{ requestId: 'approval-cancel', choice: 'reject' }])
  assert.equal(calls.starts.length, 1)
})

test('token and call limits stop model dispatch with explicit status', async () => {
  const tokenModel = createModel([{ final: { content: 'too much', usage: { input: 31, output: 2 } } }])
  const tokenLoop = createAgentLoop({ model: tokenModel.model, tokenizer }, {
    providerId: 'provider', modelName: 'model-x', pluginId: 'sample', maxTokens: 32,
  })
  const tokenResult = await tokenLoop.run(message)
  assert.equal(tokenResult.status, 'limit')
  assert.equal(tokenResult.error.code, 'TOKEN_LIMIT')

  const callModel = createModel([{ final: { content: '', toolCalls: [
    { id: 'c1', name: 'local', arguments: {} },
    { id: 'c2', name: 'local', arguments: {} },
  ], usage } }])
  const callLoop = createAgentLoop({ model: callModel.model, tokenizer }, {
    providerId: 'provider', modelName: 'model-x', pluginId: 'sample', maxToolCalls: 1,
    pluginTools: [{ name: 'local', description: '本地工具', handler: () => 'ok' }],
  })
  const callResult = await callLoop.run(message)
  assert.equal(callResult.status, 'limit')
  assert.equal(callResult.error.code, 'CALL_LIMIT')
  assert.equal(callModel.calls.starts.length, 1)
})

test('cancel cancels a live model stream and preserves partial event progress', async () => {
  let releaseRead
  const calls = []
  const model = {
    async create() { return { handle: 'h' } },
    async start() { return { streamId: 'stream-running' } },
    read(input) {
      calls.push(input)
      return new Promise((resolve) => { releaseRead = resolve })
    },
    async cancel(id) { calls.push(id); return { ok: true } },
    async close() { return { ok: true } },
  }
  const loop = createAgentLoop({ model, tokenizer }, { providerId: 'provider', modelName: 'model-x', maxTokens: null })
  const run = loop.run(message)
  for (let attempt = 0; attempt < 50 && !releaseRead; attempt++) await new Promise((resolve) => setTimeout(resolve, 2))
  assert.ok(releaseRead)
  const cancelled = await loop.cancel()
  assert.deepEqual(cancelled, { ok: true, streamCancelled: true })
  releaseRead({ events: [{ type: 'text', text: 'partial' }], cursor: 1, done: false })
  const result = await run
  assert.equal(result.status, 'cancelled')
  assert.ok(calls.some((input) => input.streamId === 'stream-running'))
})

test('path images are passed through and malformed base64 is rejected', async () => {
  const image = { role: 'user', content: '检查', images: [{ mimeType: 'image/webp', path: 'data://images/shot.webp' }] }
  const { model, calls } = createModel([{ final: { content: '识别完成', usage } }])
  const loop = createAgentLoop({ model, tokenizer }, { providerId: 'provider', modelName: 'vision-model' })
  const result = await loop.run([image])
  assert.equal(result.status, 'success')
  assert.deepEqual(calls.starts[0].messages[0].images[0], image.images[0])
  assert.throws(() => validateMessages([{ ...image, images: [{ mimeType: 'image/png', base64: 'not-base64' }] }]), { code: 'PARAM_INVALID' })
})

test('truncated tool arguments are skipped and surfaced without parsing or executing them', async () => {
  const { model, calls } = createModel([{ final: {
    content: '参数过长，跳过不安全调用',
    toolCalls: [{ id: 'too-long', name: 'local', arguments: '{"payload":', argumentsTruncated: true }],
    usage,
  } }])
  let executions = 0
  const loop = createAgentLoop({
    model,
    tokenizer,
    pluginTools: [{ name: 'local', description: '', handler: () => { executions++; return 'unsafe' } }],
  }, { providerId: 'provider', modelName: 'model-x' })
  const result = await loop.run(message)
  assert.equal(result.status, 'success')
  assert.equal(result.final.toolCalls.length, 0)
  assert.equal(result.final.toolCallsTruncated, true)
  assert.equal(executions, 0)
  assert.equal(calls.starts.length, 1)
})

test('round limit and model transport errors are returned without malformed tool histories', async () => {
  const { model } = createModel([
    { final: { content: '', toolCalls: [{ id: 'call-1', name: 'local', arguments: {} }], usage } },
  ])
  const loop = createAgentLoop({ model, tokenizer }, {
    providerId: 'provider', modelName: 'model-x', maxRounds: 1,
    pluginTools: [{ name: 'local', description: '', handler: () => 'ok' }],
  })
  const result = await loop.run(message)
  assert.equal(result.status, 'limit')
  assert.equal(result.error.code, 'ROUND_LIMIT')
  assert.doesNotThrow(() => validateMessages(result.messages))

  const failedModel = createModel([new AgentLoopError('MODEL_ERROR', '断网')])
  const failedLoop = createAgentLoop({ model: failedModel.model, tokenizer }, { providerId: 'provider', modelName: 'model-x' })
  const failed = await failedLoop.run(message)
  assert.equal(failed.status, 'error')
  assert.equal(failed.error.code, 'MODEL_ERROR')
})
