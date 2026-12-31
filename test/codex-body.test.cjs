'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const codexIdentity = require('../dist/codex-identity');
const { normalizeCodexResponsesBody } = require('../dist/codex-body');

function sample() {
  return {
    model: 'gpt-6.1-sol',
    instructions: 'system instructions',
    input: [
      { role: 'developer', content: [{ type: 'text', text: 'dev note' }] },
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: [{ type: 'text', text: 'hi' }] },
      { type: 'function_call', call_id: 'call_1', name: 'shell', arguments: '{"cmd":"ls"}', extra: 'drop' },
      { type: 'function_call_output', call_id: 'call_1', output: 'ok', extra: 'drop' },
      { role: 'assistant', content: [{ type: 'output_text', text: 'done' }] },
    ],
    stream: false,
    store: true,
    max_output_tokens: 4096,
    metadata: { trace: 'drop' },
    user: 'drop',
    include: [],
    parallel_tool_calls: false,
    reasoning: { effort: 'high' },
  };
}

test('归一 AiCode Responses 请求体为 Codex 形状', () => {
  const identity = codexIdentity.codexIdentity({ 'x-aicode-session-id': 'body-test' });
  const body = sample();
  const result = normalizeCodexResponsesBody(body, identity, {});
  assert.equal(result.changed, true);
  assert.equal(body.stream, true);
  assert.equal(body.store, false);
  assert.equal(body.tool_choice, 'auto');
  assert.equal(body.parallel_tool_calls, true);
  assert.deepEqual(body.include, ['reasoning.encrypted_content']);
  assert.deepEqual(body.reasoning, { effort: 'high' });
  assert.equal(Object.hasOwn(body, 'max_output_tokens'), false);
  assert.equal(Object.hasOwn(body, 'metadata'), false);
  assert.equal(Object.hasOwn(body, 'user'), false);
  assert.equal(body.instructions, 'system instructions');
  assert.equal(body.prompt_cache_key, identity.sessionId);
  assert.deepEqual(Object.keys(body.client_metadata).sort(), [
    'originator', 'session_id', 'thread_id', 'turn_id',
    'x-codex-installation-id', 'x-codex-turn-metadata', 'x-codex-window-id',
  ].sort());
  assert.equal(body.input[0].type, 'message');
  assert.deepEqual(body.input[0].content, [{ type: 'input_text', text: 'dev note' }]);
  assert.deepEqual(body.input[1], { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] });
  assert.deepEqual(body.input[2].content, [{ type: 'output_text', text: 'hi' }]);
  assert.deepEqual(body.input[3], { type: 'function_call', call_id: 'call_1', name: 'shell', arguments: '{"cmd":"ls"}' });
  assert.deepEqual(body.input[4], { type: 'function_call_output', call_id: 'call_1', output: 'ok' });
});

test('归一可重复执行且第二次不再改动', () => {
  const identity = codexIdentity.codexIdentity({ 'x-aicode-session-id': 'idempotent' });
  const body = sample();
  normalizeCodexResponsesBody(body, identity, {});
  const snapshot = JSON.parse(JSON.stringify(body));
  const again = normalizeCodexResponsesBody(body, identity, {});
  assert.equal(again.changed, false);
  assert.deepEqual(body, snapshot);
});

test('字符串 input 与文本片段被包装为消息块', () => {
  const identity = codexIdentity.codexIdentity({ 'x-aicode-session-id': 'string-input' });
  const body = { model: 'm', input: 'plain input', stream: true };
  normalizeCodexResponsesBody(body, identity, {});
  assert.deepEqual(body.input, [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'plain input' }] }]);
  assert.deepEqual(body.include, ['reasoning.encrypted_content']);
  assert.deepEqual(body.reasoning, { effort: 'medium', summary: 'auto' });
  assert.equal(body.tool_choice, 'auto');
  assert.equal(body.parallel_tool_calls, true);
  assert.equal(body.store, false);
});

test('缺失 include 时补齐且保留已有项去重', () => {
  const identity = codexIdentity.codexIdentity({ 'x-aicode-session-id': 'include-merge' });
  const body = { model: 'm', input: [], include: ['file_search_call.results'] };
  normalizeCodexResponsesBody(body, identity, {});
  assert.deepEqual(body.include, ['reasoning.encrypted_content', 'file_search_call.results']);
  const dup = { model: 'm', input: [], include: ['reasoning.encrypted_content'] };
  normalizeCodexResponsesBody(dup, identity, {});
  assert.deepEqual(dup.include, ['reasoning.encrypted_content']);
});

test('input 不合法或请求体非对象时不改动', () => {
  const identity = codexIdentity.codexIdentity({ 'x-aicode-session-id': 'invalid' });
  assert.deepEqual(normalizeCodexResponsesBody(null, identity, {}), { changed: false });
  const noInput = { model: 'm', stream: true };
  normalizeCodexResponsesBody(noInput, identity, {});
  assert.equal(Object.hasOwn(noInput, 'input'), false);
});

test('tools 形状归一：chat 嵌套 function 扁平化、平铺形白名单、其它类型原样', () => {
  const identity = codexIdentity.codexIdentity({ 'x-aicode-session-id': 'tools-shape' });
  const body = {
    model: 'm', input: [],
    tools: [
      { type: 'function', function: { name: 'shell', description: 'run', parameters: { type: 'object' }, strict: true } },
      { type: 'function', name: 'lookup', description: 'find', parameters: { type: 'object' }, extra: 'drop' },
      { type: 'function', name: 'bare', parameters: { type: 'object' }, strict: false },
      { type: 'custom', name: 'apply_patch', description: 'patch', format: { type: 'grammar' } },
      { type: 'web_search' },
    ],
  };
  const result = normalizeCodexResponsesBody(body, identity, {});
  assert.equal(result.changed, true);
  assert.deepEqual(body.tools[0], { type: 'function', name: 'shell', description: 'run', parameters: { type: 'object' }, strict: true });
  assert.deepEqual(body.tools[1], { type: 'function', name: 'lookup', description: 'find', parameters: { type: 'object' }, strict: false });
  assert.deepEqual(body.tools[2], { type: 'function', name: 'bare', parameters: { type: 'object' }, strict: false });
  assert.deepEqual(body.tools[3], { type: 'custom', name: 'apply_patch', description: 'patch', format: { type: 'grammar' } });
  assert.deepEqual(body.tools[4], { type: 'web_search' });
  const again = JSON.parse(JSON.stringify(body));
  assert.equal(normalizeCodexResponsesBody(again, identity, {}).changed, false, '重复归一不再改动');
});
