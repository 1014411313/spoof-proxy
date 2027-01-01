'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const guard = require('../dist/turn-guard');

function history(assistantCount, startUser = 1) {
  const items = [];
  for (let i = startUser; i < startUser + assistantCount; i += 1) {
    items.push({ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'u' + i }] });
    items.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'A' + i }] });
  }
  return items;
}

test('交接边界只接受完整配对的工具批次，拒绝新用户消息、孤立或重复结果', () => {
  const calls = [{role:'assistant',tool_calls:[{id:'a'},{id:'b'}]},{role:'tool',tool_call_id:'b'},{role:'tool',tool_call_id:'a'}];
  assert.equal(guard.toolBoundary(calls),true);
  assert.equal(guard.toolBoundary(calls.slice(1)),false);
  assert.equal(guard.toolBoundary(calls.slice(0,2)),false);
  assert.equal(guard.toolBoundary([...calls,calls[2]]),false);
  assert.equal(guard.toolBoundary([...calls,{role:'user',content:'后续'}]),false);
  const use={role:'assistant',content:[{type:'tool_use',id:'a'}]};
  const result={role:'user',content:[{type:'tool_result',tool_use_id:'a'}]};
  assert.equal(guard.toolBoundary([use,result]),true);
  result.content.push({type:'text',text:'用户新消息'});
  assert.equal(guard.toolBoundary([use,result]),false);
});

test('交接提示按协议保留原系统指令、工具输入输出，不改写用户原文', () => {
  const messages=[{role:'user',content:'原始问题'},{role:'assistant',tool_calls:[{id:'call'}]},{role:'tool',tool_call_id:'call',content:'结果'}];
  const chat={messages:[{role:'system',content:'原始约束'},...messages],tools:[{type:'function'}]};
  assert.equal(guard.addMaintenanceHint(chat,'/v1/chat/completions',true),true);
  assert.match(chat.messages[0].content,/^原始约束.*【聚流待续】/s);
  assert.equal(chat.tool_choice,'none');
  assert.deepEqual(chat.messages.slice(1),messages);
  const anthropic={system:[{type:'text',text:'原始约束'}],messages};
  assert.equal(guard.addMaintenanceHint(anthropic,'/v1/messages',true),true);
  assert.equal(anthropic.system[0].text,'原始约束');
  assert.match(anthropic.system[1].text,/【聚流待续】/);
  assert.equal(anthropic.tool_choice,undefined);
  assert.equal(guard.addMaintenanceHint({instructions:[]},'/v1/responses',true),false);
});

test('文字和紧随的工具调用只计一次，空助手消息另计，工具结果不计', () => {
  const items = [
    { role: 'user', content: 'x' },
    { role: 'assistant', content: 'y' },
    { type: 'function_call', call_id: 'c', name: 'n', arguments: '{}' },
    { type: 'function_call_output', call_id: 'c', output: 'o' },
    { type: 'message', role: 'assistant', content: [] },
    { role: 'developer', content: 'd' },
  ];
  assert.equal(guard.countAssistantTurns(items), 2);
});

function toolRound(i) {
  return [
    { type: 'function_call', call_id: 'a' + i, name: 'read', arguments: '{}' },
    { type: 'custom_tool_call', call_id: 'b' + i, name: 'inspect', input: '' },
    { type: 'custom_tool_call_output', call_id: 'b' + i, output: 'ok' },
    { type: 'function_call_output', call_id: 'a' + i, output: 'ok' },
  ];
}

test('独立调用按轮合并并行工具，输出分隔不同轮，不重复计算文字或摘要', () => {
  const items = history(42);
  items.push({ role: 'user', content: '下一步' });
  for (let i = 0; i < 60; i++) items.push(...toolRound(i));
  assert.equal(guard.countAssistantTurns(items), 102);
  assert.equal(guard.countAssistantTurns([{role:'assistant',content:'文字'}, {type:'reasoning'}, ...toolRound(1)]), 1);
  assert.equal(guard.countAssistantTurns([{type:'reasoning'}, ...toolRound(2), {role:'assistant',content:'摘要'}]), 2);
  assert.equal(guard.countAssistantTurns([{role:'tool'}, {type:'function_call_output'}, {type:'reasoning'}]), 0);
  assert.equal(guard.countAssistantTurns([{type:'local_shell_call',call_id:'s'}, {type:'local_shell_call_output',call_id:'s'}, ...toolRound(3)]), 2);
});
