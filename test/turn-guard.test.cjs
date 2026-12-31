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

function cfg(overrides = {}) {
  return { assistantTurnGuard: true, assistantTurnLimit: 96, assistantKeepTail: 30, compactHandoff: '', ...overrides };
}

test('默认阈值：96 条 assistant 触发，折叠后保留 30 条', () => {
  assert.deepEqual(guard.settingsOf({ assistantTurnGuard: true }), { enabled: true, limit: 96, keepTail: 30 });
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

test('纯工具历史按轮保留 30 组，冻结后新增一组只多计一次', () => {
  guard.resetFoldStates();
  const input = Array.from({ length: 96 }, (_, i) => toolRound(i)).flat();
  const body = { input: input.slice() };
  const key = 'tools-only';
  const result = guard.foldWithSummary(body, cfg(), { key, summary: '早期摘要' });
  assert.equal(result.after, 30);
  assert.deepEqual(body.input.slice(1), input.slice(-120));
  const next = { input: [...input, ...toolRound(96)] };
  assert.equal(guard.applyToBody(next, cfg(), { key, reuseOnly: true }).after, 31);
  assert.deepEqual(next.input, [...body.input, ...toolRound(96)]);
});

test('守卫关闭时：兜底摘要冻结后仍复用同一前缀，未冻结时不预折', () => {
  guard.resetFoldStates();
  const off = cfg({ assistantTurnGuard: false });
  const body = { input: history(96) };
  const folded = guard.foldWithSummary(body, off, { key: 'k-off', summary: '归档摘要：测试用摘要正文，长度足够触发冻结切点。' });
  assert.equal(folded.changed, true);
  assert.equal(folded.archived, true);
  assert.equal(guard.countAssistantTurns(body.input), 30);
  const next = { input: history(97) };
  const reused = guard.applyToBody(next, off, { key: 'k-off' });
  assert.equal(reused.reused, true);
  assert.equal(reused.changed, true);
  assert.equal(guard.countAssistantTurns(next.input), 31);
  const fresh = { input: history(96) };
  const plain = guard.applyToBody(fresh, off, { key: 'k-off-fresh' });
  assert.equal(plain.folded, false);
  assert.equal(plain.changed, false);
  assert.equal(fresh.input.length, 192);
});

test('开关关闭或未达阈值时不折叠', () => {
  const off = { input: history(96) };
  assert.equal(guard.applyToBody(off, cfg({ assistantTurnGuard: false })).folded, false);
  const below = { input: history(95) };
  assert.equal(guard.applyToBody(below, cfg()).folded, false);
  assert.equal(below.input.length, 190);
});

test('达到 96 条 assistant 时折叠旧历史，保留尾部 30 条并插入摘要', () => {
  const body = { input: history(96) };
  const result = guard.applyToBody(body, cfg());
  assert.equal(result.folded, true);
  assert.equal(result.before, 96);
  assert.equal(result.after, 30);
  assert.equal(guard.countAssistantTurns(body.input), 30);
  const summary = body.input[0];
  assert.equal(summary.role, 'user');
  assert.equal(summary.type, 'message');
  assert.match(summary.content[0].text, /较早历史摘录/);
  const assistants = body.input.filter((item) => item.role === 'assistant').map((item) => item.content[0].text);
  assert.equal(assistants[0], 'A67');
  assert.equal(assistants.at(-1), 'A96');
  assert.equal(body.input[1].role, 'user');
  assert.equal(body.input[1].content[0].text, 'u67');
});

test('折叠保留 system/developer 指令且不计入尾部预算', () => {
  const body = { input: [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'dev' }] }, ...history(96)] };
  const result = guard.applyToBody(body, cfg());
  assert.equal(result.folded, true);
  assert.equal(body.input[0].role, 'developer');
  assert.equal(body.input[1].role, 'user');
  assert.match(body.input[1].content[0].text, /较早历史摘录/);
  assert.equal(guard.countAssistantTurns(body.input), 30);
});

test('工具调用与结果不会被切在边界两侧', () => {
  const items = history(95);
  items.push({ type: 'function_call', call_id: 'tail-call', name: 'shell', arguments: '{}' });
  items.push({ type: 'function_call_output', call_id: 'tail-call', output: 'ok' });
  items.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'A96' }] });
  const body = { input: items };
  const result = guard.applyToBody(body, cfg());
  assert.equal(result.folded, true);
  const callIndex = body.input.findIndex((item) => item.call_id === 'tail-call' && item.type === 'function_call');
  const outputIndex = body.input.findIndex((item) => item.call_id === 'tail-call' && item.type === 'function_call_output');
  assert.ok(callIndex > 0 && outputIndex === callIndex + 1, '工具调用与输出保持相邻');
  assert.equal(guard.countAssistantTurns(body.input), 30);
});

test('折叠后同会话前缀冻结复用，直到尾部再次达到阈值才重折', () => {
  guard.resetFoldStates();
  const key = 'conv-freeze';
  const first = { input: history(96) };
  const r1 = guard.applyToBody(first, cfg(), { key });
  assert.equal(r1.folded, true);
  assert.equal(r1.after, 30);
  const summary1 = first.input[0].content[0].text;

  const second = { input: history(97) };
  const r2 = guard.applyToBody(second, cfg(), { key });
  assert.equal(r2.folded, false);
  assert.equal(r2.reused, true);
  assert.equal(r2.changed, true);
  assert.equal(r2.after, 31);
  assert.equal(second.input[0].content[0].text, summary1);
  assert.deepEqual(second.input.slice(0, 31), first.input.slice(0, 31));
  assert.equal(second.input.filter((item) => item.role === 'assistant').at(-1).content[0].text, 'A97');

  const third = { input: history(98) };
  assert.equal(guard.applyToBody(third, cfg(), { key }).reused, true);
  assert.equal(third.input[0].content[0].text, summary1);

  const nearLimit = { input: history(161) };
  const r4 = guard.applyToBody(nearLimit, cfg(), { key });
  assert.equal(r4.reused, true);
  assert.equal(r4.after, 95);

  const again = { input: history(162) };
  const r5 = guard.applyToBody(again, cfg(), { key });
  assert.equal(r5.folded, true);
  assert.equal(r5.after, 30);
  assert.equal(again.input.filter((item) => item.role === 'assistant')[0].content[0].text, 'A133');
  assert.equal(again.input.filter((item) => item.role === 'assistant').at(-1).content[0].text, 'A162');
});

test('客户端压缩导致锚点丢失时清掉旧状态并按新历史判断', () => {
  guard.resetFoldStates();
  const key = 'conv-reset';
  guard.applyToBody({ input: history(96) }, cfg(), { key });
  const compacted = { input: history(10) };
  const r = guard.applyToBody(compacted, cfg(), { key });
  assert.equal(r.changed, false);
  assert.equal(r.folded, false);
  const fresh = { input: history(96) };
  const r2 = guard.applyToBody(fresh, cfg(), { key });
  assert.equal(r2.folded, true);
});

test('没有会话键时退化为无状态逐次折叠', () => {
  guard.resetFoldStates();
  const a = { input: history(96) };
  assert.equal(guard.applyToBody(a, cfg(), { key: null }).folded, true);
  const b = { input: history(97) };
  assert.equal(guard.applyToBody(b, cfg(), { key: null }).folded, true);
});

test('自定义阈值与保留条数按配置生效并做边界夹取', () => {
  guard.resetFoldStates();
  const body = { input: history(30) };
  const result = guard.applyToBody(body, cfg({ assistantTurnLimit: 30, assistantKeepTail: 10 }));
  assert.equal(result.folded, true);
  assert.equal(result.after, 10);
  assert.equal(guard.applyToBody({ input: history(20) }, cfg({ assistantTurnLimit: 5, assistantKeepTail: 99 })).folded, false);
  const clamped = guard.settingsOf(cfg({ assistantTurnLimit: 200, assistantKeepTail: 200 }));
  assert.equal(clamped.limit, 99);
  assert.equal(clamped.keepTail, 98);
});

test('缺失 input 或非数组时安全返回', () => {
  assert.equal(guard.applyToBody({}, cfg()).folded, false);
  assert.equal(guard.applyToBody({ input: 'x' }, cfg()).folded, false);
  assert.equal(guard.applyToBody(null, cfg()).folded, false);
});
