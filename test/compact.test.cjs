'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const compact = require('../dist/compact');
const providers = require('../dist/providers');

const settings = { maxTurns: 85, keepTail: 70, handoff: '' };
const user = (text) => ({ role: 'user', content: text });
const history = (n, prefix = 'h') => Array.from({ length: n }, (_, i) => user(`${prefix}-${i}`));

test('超过触发条数时压到预算内并保留最新消息', () => {
  for (const n of [86, 100, 300, 2000]) {
    const items = history(n);
    const result = compact.compactItems(items, settings, 'chat');
    assert.equal(result.folded, true);
    assert.ok(result.after <= 85);
    assert.ok(result.items.includes(items.at(-1)));
    assert.equal(items.length, n);
  }
});

test('系统指令固定保留，且占用预算', () => {
  const pinned = [{ role: 'system', content: 'keep me' }, { role: 'developer', content: 'rules' }];
  const result = compact.compactItems([...pinned, ...history(100)], { maxTurns: 20, keepTail: 19, handoff: '' }, 'chat');
  assert.deepEqual(result.items.slice(0, 2), pinned);
  assert.equal(result.after, 20);
});

test('工具调用与结果成组保留，不被拆开', () => {
  const call = { role: 'assistant', tool_calls: [{ id: 'a', function: { name: 'a' } }, { id: 'b', function: { name: 'b' } }] };
  const outputs = [{ role: 'tool', tool_call_id: 'a', content: 'A' }, { role: 'tool', tool_call_id: 'b', content: 'B' }];
  for (const tail of [60, 61, 62, 63, 64]) {
    const result = compact.compactItems([...history(30), call, ...outputs, ...history(tail)], { maxTurns: 85, keepTail: 70, handoff: '' }, 'chat');
    const kept = [call, ...outputs].filter((item) => result.items.includes(item)).length;
    assert.ok(kept === 0 || kept === 3, `tail=${tail} 保留 ${kept} 条`);
  }
});

test('孤儿工具输出不会成为保留段首条', () => {
  const orphan = { role: 'tool', tool_call_id: 'missing', content: 'orphan' };
  const result = compact.compactItems([...history(21), orphan, ...history(69)], settings, 'chat');
  assert.equal(result.folded, true);
  assert.equal(result.items.includes(orphan), false);
  assert.notEqual(result.items[1].role, 'tool');
});

test('缺 id 的工具调用与连续输出同进同出', () => {
  const call = { role: 'assistant', tool_calls: [{ function: { name: 'anonymous' } }] };
  const outputs = [{ role: 'tool', content: 'A' }, { role: 'tool', tool_call_id: 'unknown', content: 'B' }];
  for (const tail of [60, 61, 62, 63, 64]) {
    const result = compact.compactItems([...history(30), call, ...outputs, ...history(tail)], settings, 'chat');
    const kept = [call, ...outputs].filter((item) => result.items.includes(item)).length;
    assert.ok(kept === 0 || kept === 3, `tail=${tail} 保留 ${kept} 条`);
  }

  const responseCall = { type: 'custom_tool_call', name: 'anonymous', arguments: '{}' };
  const responseOutput = { type: 'custom_tool_call_output', output: 'ok' };
  const responses = compact.compactItems([...history(30), responseCall, responseOutput, ...history(62)], settings, 'responses');
  const responseKept = [responseCall, responseOutput].filter((item) => responses.items.includes(item)).length;
  assert.ok(responseKept === 0 || responseKept === 2);
});

test('重复 call_id 按每次出现配对且不锁死两组之间', () => {
  const first = [
    { role: 'assistant', tool_calls: [{ id: 'same', function: { name: 'first' } }] },
    { role: 'tool', tool_call_id: 'same', content: 'first output' },
  ];
  const second = [
    { role: 'assistant', tool_calls: [{ id: 'same', function: { name: 'second' } }] },
    { role: 'tool', tool_call_id: 'same', content: 'second output' },
  ];
  const result = compact.compactItems(
    [...history(30), ...first, ...history(10), ...second, ...history(27)],
    { maxTurns: 60, keepTail: 40, handoff: '' }, 'chat');
  assert.equal(result.folded, true);
  assert.ok(result.after <= 60);
  assert.equal(result.items.includes(first[0]), false);
  assert.equal(result.items.includes(first[1]), false, '第一组不能只留下孤儿输出');
  assert.ok(second.every((item) => result.items.includes(item)), '第二组应完整保留');
});

test('Responses 的推理、函数调用与结果一起裁剪', () => {
  const group = [
    { type: 'reasoning', encrypted_content: 'sig' },
    { type: 'function_call', call_id: 'c', name: 'inspect', arguments: '{}' },
    { type: 'function_call_output', call_id: 'c', output: 'ok' },
  ];
  for (const tail of [66, 67, 68, 69]) {
    const result = compact.compactItems([...history(30), ...group, ...history(tail)], settings, 'responses');
    const kept = group.filter((item) => result.items.includes(item)).length;
    assert.ok(kept === 0 || kept === 3, `tail=${tail} 保留 ${kept} 条`);
  }
});

test('最新工具组超预算时原样放过，不阻断转发', () => {
  const calls = Array.from({ length: 90 }, (_, i) => ({ id: `c${i}`, function: { name: 'f' } }));
  const items = [...history(10), { role: 'assistant', tool_calls: calls }, ...calls.map((c) => ({ role: 'tool', tool_call_id: c.id, content: 'ok' }))];
  const result = compact.compactItems(items, { maxTurns: 85, keepTail: 70, handoff: '' }, 'chat');
  assert.equal(result.folded, false);
  assert.ok(result.skipped);
});

test('摘录包含首尾样本与重要事实', () => {
  const result = compact.compactItems(history(120), { maxTurns: 85, keepTail: 70, handoff: '关键决策：保留 v1' }, 'chat');
  const brief = result.items[0].content;
  assert.match(brief, /h-0/);
  assert.match(brief, /关键决策：保留 v1/);
  assert.match(brief, /有损压缩/);
});

test('只处理 chat / responses 路径，服务端续接与条目引用原样放过', () => {
  assert.equal(compact.protocolOf('/v1/chat/completions'), 'chat');
  assert.equal(compact.protocolOf('/v1/responses?x=1'), 'responses');
  assert.equal(compact.protocolOf('/v1/responses/resp_123'), null);
  assert.equal(compact.protocolOf('/v1/messages'), null);
  const body = { messages: history(200) };
  assert.equal(compact.applyToBody(body, { compactEnabled: false }, '/v1/chat/completions').folded, false);
  assert.equal(body.messages.length, 200);
  const resumed = { input: history(200), previous_response_id: 'r1' };
  assert.equal(compact.applyToBody(resumed, { compactEnabled: true, proxyCompact: true }, '/v1/responses').folded, false);
  assert.equal(resumed.input.length, 200);
  const referenced = { input: [{ type: 'item_reference', id: 'x' }] };
  assert.equal(compact.applyToBody(referenced, { compactEnabled: true, proxyCompact: true }, '/v1/responses').folded, false);
});

test('设置越界时收敛到合法区间', () => {
  assert.equal(compact.settingsOf({ compactMaxTurns: 5 }).maxTurns, 11);
  assert.equal(compact.settingsOf({ compactMaxTurns: 500 }).maxTurns, 99);
  assert.equal(compact.settingsOf({ compactKeepTail: 1 }).keepTail, 6);
  assert.equal(compact.settingsOf({ compactHandoff: 'x'.repeat(9000) }).handoff.length, 8192);
});

test('原生压缩确认重置会话轮数并避免同轮乱序和重复计数', { timeout: 15000 }, async (t) => {
  const port = await freePort();
  const rt = runtime({ port, providers: [], defaultProviderId: '', autoStart: false });
  t.after(() => rt.stop());
  rt.files.set('data://runtime-compaction.json', JSON.stringify({
    version: 1,
    sessions: { s: { rounds: 8, preservedField: 'keep' } },
    processedRuns: [],
  }));
  const finished = (runId, status) => rt.call('hooks.compactionRunFinished', { sessionId: 's', runId, status });
  const confirmed = (runId) => rt.call('hooks.compactionConfirmed', { sessionId: 's', runId, compacted: true });
  const rounds = () => JSON.parse(rt.files.get('data://runtime-compaction.json')).sessions.s.rounds;

  await finished('compact-run', 'success');
  assert.equal(rounds(), 9);
  await confirmed('compact-run');
  assert.equal(rounds(), 0);
  await finished('compact-run', 'success');
  assert.equal(rounds(), 0);
  assert.equal(JSON.parse(rt.files.get('data://runtime-compaction.json')).sessions.s.preservedField, 'keep');

  await finished('next-run', 'success');
  assert.equal(rounds(), 1);
  await finished('next-run', 'success');
  assert.equal(rounds(), 1);
  await finished('failed-run', 'error');
  assert.equal(rounds(), 1);

  await confirmed('out-of-order-run');
  await finished('out-of-order-run', 'success');
  assert.equal(rounds(), 0);
  await finished('after-compaction', 'success');
  assert.equal(rounds(), 1);
});

test('原生压缩runId按session记录、对外返回且缺失确认runId清空标记', { timeout: 15000 }, async (t) => {
  const port = await freePort();
  const rt = runtime({ port, providers: [], defaultProviderId: '', autoStart: false });
  t.after(() => rt.stop());

  await rt.call('hooks.compactionRunFinished', { sessionId: 'alpha', runId: 'alpha-run', status: 'success' });
  await rt.call('hooks.compactionRunFinished', { sessionId: 'beta', runId: 'beta-run', status: 'success' });
  assert.equal((await rt.call('ui.getState', { sessionId: 'alpha' })).compaction.lastRunId, 'alpha-run');
  assert.equal((await rt.call('ui.getState', { sessionId: 'beta' })).compaction.lastRunId, 'beta-run');

  await rt.call('overlay.message', { type: 'ready' });
  await rt.call('hooks.compactionConfirmed', { sessionId: 'alpha', runId: 'alpha-run', compacted: true });
  assert.equal((await rt.call('ui.getState', { sessionId: 'alpha' })).compaction.lastConfirmedRunId, 'alpha-run');
  await new Promise((resolve) => setTimeout(resolve, 150));
  const statusEvent = rt.events.findLast((event) => event.name === 'proxy.status.changed');
  assert.equal(statusEvent.payload.compaction.lastRunId, 'alpha-run');
  assert.equal(statusEvent.payload.compaction.lastConfirmedRunId, 'alpha-run');
  const overlayState = rt.overlayCalls.findLast((call) => call.method === 'host.overlay.postMessage' && call.params.payload?.type === 'state');
  assert.equal(overlayState.params.payload.payload.compaction.lastConfirmedRunId, 'alpha-run');
  assert.equal((await rt.call('ui.getState', { sessionId: 'beta' })).compaction.lastConfirmedRunId, null);
  const saved = JSON.parse(rt.files.get('data://runtime-compaction.json'));
  assert.equal(saved.sessions.alpha.lastRunId, 'alpha-run');
  assert.equal(saved.sessions.alpha.lastConfirmedRunId, 'alpha-run');

  await rt.call('hooks.compactionConfirmed', { sessionId: 'alpha', compacted: true });
  assert.equal((await rt.call('ui.getState', { sessionId: 'alpha' })).compaction.lastConfirmedRunId, null);
});

test('原生压缩阈值兼容旧配置、校验边界并动态更新状态', { timeout: 15000 }, async (t) => {
  const port = await freePort();
  const rt = runtime({ port, providers: [], defaultProviderId: '', autoStart: false });
  t.after(() => rt.stop());

  assert.equal((await rt.call('ui.getState')).compaction.threshold, 100);
  for (const nativeCompactInterval of [1, 1000]) {
    await rt.call('tools.config', { nativeCompactInterval });
    assert.equal((await rt.call('ui.getState')).compaction.threshold, nativeCompactInterval);
    assert.equal(rt.files.get('data://config.json') && JSON.parse(rt.files.get('data://config.json')).nativeCompactInterval, nativeCompactInterval);
  }
  for (const nativeCompactInterval of [0, 1001, 1.5, '100']) {
    await assert.rejects(rt.call('tools.config', { nativeCompactInterval }), /原生压缩轮数阈值/);
  }
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '../schemas/proxy_config.input.json'), 'utf8'));
  assert.deepEqual(schema.properties.nativeCompactInterval, {
    type: 'integer', minimum: 1, maximum: 1000,
    description: '原生压缩轮数阈值；达阈值后由活跃浮层发送 /compress 并在确认后重置计数',
  });
});

async function listen(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}
async function freePort() {
  const server = await listen((_req, res) => res.end());
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function runtime(stored, options = {}) {
  const env = { ...process.env };
  delete env.AICODE_DATA_DIR;
  const child = spawn(process.execPath, [path.join(__dirname, '../dist/main.js')], { cwd: '/', env, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  const events = [];
  const overlayCalls = [];
  let seq = 0;
  const files = new Map([['data://config.json', JSON.stringify(stored)]]);
  const lines = readline.createInterface({ input: child.stdout });
  const send = (msg) => {
    if (!child.stdin.writable) return;
    try { child.stdin.write(JSON.stringify(msg) + '\n'); } catch (_) {}
  };
  child.stdin.on('error', (error) => { if (error.code !== 'EPIPE') throw error; });
  lines.on('line', (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.method === 'plugin.event') { events.push(msg.params); return; }
    if (msg.method === 'host.overlay.create') { overlayCalls.push({ method: msg.method, params: msg.params }); return options.overlayDenied ? send({ id: msg.id, error: { code: 'OVERLAY_NOT_AUTHORIZED', message: 'OVERLAY_NOT_AUTHORIZED: permission denied' } }) : send({ id: msg.id, result: { overlayId: 'fixture-overlay', surface: msg.params.surface } }); }
    if (msg.method === 'host.overlay.close') { overlayCalls.push({ method: msg.method, params: msg.params }); return send({ id: msg.id, result: { ok: true } }); }
    if (msg.method === 'host.overlay.postMessage') { overlayCalls.push({ method: msg.method, params: msg.params }); return send({ id: msg.id, result: { ok: true } }); }
    if (msg.method === 'host.overlay.self') { overlayCalls.push({ method: msg.method, params: msg.params }); return send({ id: msg.id, result: { overlayId: 'fixture-overlay', width: 52, height: 52 } }); }
    if (msg.method === 'host.overlay.resize' || msg.method === 'host.overlay.setDragRegion') { overlayCalls.push({ method: msg.method, params: msg.params }); return send({ id: msg.id, result: { ok: true } }); }
    if (msg.method === 'host.fs.stat') return send({ id: msg.id, result: { exists: files.has(msg.params.path), isDir: false } });
    if (msg.method === 'host.fs.read') {
      if (!files.has(msg.params.path)) return send({ id: msg.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } });
      return send({ id: msg.id, result: { content: files.get(msg.params.path) } });
    }
    if (msg.method === 'host.fs.write') { files.set(msg.params.path, msg.params.content); return send({ id: msg.id, result: {} }); }
    const item = pending.get(msg.id);
    if (!item) return;
    pending.delete(msg.id);
    if (msg.error) item.reject(new Error(msg.error.message));
    else item.resolve(msg.result);
  });
  return {
    child, events, overlayCalls, files,
    call(handler, args = {}) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        send({ jsonrpc: '2.0', id, method: 'ui.invoke', params: { handler, args } });
      });
    },
    stop() { child.kill('SIGTERM'); },
  };
}

function post(port, route, payload) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify(payload));
    const req = http.request({ hostname: '127.0.0.1', port, path: route, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': body.length } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('悬浮窗从运行时 compaction.sessionId 回退读取当前会话', async () => {
  const html = fs.readFileSync(path.join(__dirname, '../pages/overlay.html'), 'utf8');
  const source = html.match(/async function currentSessionId\(\)\{[^}]+\}/)?.[0];
  assert.ok(source);
  const resolveSession = (activeSessionId, state) => vm.runInNewContext('('+source+')()', { activeSessionId, state });
  assert.equal(await resolveSession(null, { compaction: { sessionId: 'runtime-session' } }), 'runtime-session');
  assert.equal(await resolveSession(null, { sessionId: 'bound-session', compaction: { sessionId: 'runtime-session' } }), 'bound-session');
  assert.equal(await resolveSession('active-session', { sessionId: 'bound-session' }), 'active-session');
  assert.equal(await resolveSession(null, { compaction: { sessionId: null } }), null);
});

test('从聊天页传入的 sessionId 绑定到浮层状态和默认会话查询', { timeout: 15000 }, async (t) => {
  const port = await freePort();
  const rt = runtime({ port, providers: [{ id: 'a', upstream: 'http://127.0.0.1:1', apiKeys: [{ id: 'k', value: 'fixture' }], nativeCompact: true }], defaultProviderId: 'a', autoStart: false });
  t.after(() => rt.stop());
  await rt.call('ui.overlay.toggle', { sessionId: 'chat-current-session' });
  const state = await rt.call('ui.getState');
  assert.equal(state.sessionId, 'chat-current-session');
  assert.equal(state.compaction.sessionId, 'chat-current-session');
  await new Promise(resolve => setTimeout(resolve, 150));
  const pushed = rt.overlayCalls.filter(call => call.method === 'host.overlay.postMessage').at(-1);
  assert.equal(pushed.params.payload.payload.sessionId, 'chat-current-session');
  await rt.call('hooks.boot', { sessionId: 'chat-next-session' });
  const nextState = await rt.call('ui.getState');
  assert.equal(nextState.sessionId, 'chat-next-session');
});

test('系统浮层可创建、贴边面板接收实时状态事件并可关闭', { timeout: 15000 }, async (t) => {
  const port = await freePort();
  const rt = runtime({ port, providers: [{ id: 'a', upstream: 'http://127.0.0.1:1', apiKeys: [{ id: 'k', value: 'fixture' }], compactEnabled: false }], defaultProviderId: 'a', autoStart: false });
  t.after(() => rt.stop());
  const opened = await rt.call('ui.overlay.toggle');
  assert.deepEqual(opened, { ok: true, overlayActive: true });
  assert.equal(rt.overlayCalls[0].method, 'host.overlay.create');
  assert.equal(rt.overlayCalls[0].params.surface, 'runtime-panel');
  assert.equal(rt.overlayCalls[0].params.visibilityPolicy, 'foreground');
  await new Promise((resolve) => setTimeout(resolve, 150));
  const pushed = rt.overlayCalls.filter((call) => call.method === 'host.overlay.postMessage').at(-1);
  assert.equal(pushed.params.payload.type, 'state');
  assert.equal(pushed.params.payload.payload.running, false);
  assert.equal(pushed.params.payload.payload.stats.recent, undefined);
  assert.equal(pushed.params.payload.payload.stats.trimmed, 0);
  const state = await rt.call('ui.getState');
  assert.equal(state.overlayActive, true);
  const closed = await rt.call('ui.overlay.toggle');
  assert.deepEqual(closed, { ok: true, overlayActive: false });
  assert.equal(rt.overlayCalls.at(-1).method, 'host.overlay.close');
});

test('浮层权限拒绝时反代仍可启动', { timeout: 15000 }, async (t) => {
  const port = await freePort();
  const rt = runtime({ port, providers: [{ id: 'a', upstream: 'http://127.0.0.1:1', apiKeys: [{ id: 'k', value: 'fixture' }] }], defaultProviderId: 'a', autoStart: false }, { overlayDenied: true });
  t.after(() => rt.stop());
  await assert.rejects(rt.call('ui.overlay.toggle'), /OVERLAY_NOT_AUTHORIZED/);
  assert.ok((await rt.call('ui.start')).ok);
  assert.equal((await rt.call('ui.getState')).running, true);
});

test('重启后按持久化开关自动创建浮层', { timeout: 20000 }, async (t) => {
  const port = await freePort();
  const rt = runtime({ port, providers: [{ id: 'a', upstream: 'http://127.0.0.1:1', apiKeys: [{ id: 'k', value: 'fixture' }] }], defaultProviderId: 'a', autoStart: false });
  t.after(() => rt.stop());
  await rt.call('ui.overlay.toggle');
  const saved = JSON.parse(rt.files.get('data://overlay.json'));
  assert.equal(saved.enabled, true);
  await rt.call('ui.overlay.toggle');
  assert.equal(JSON.parse(rt.files.get('data://overlay.json')).enabled, false);
  rt.stop();
  const rt2 = runtime({ port, providers: [{ id: 'a', upstream: 'http://127.0.0.1:1', apiKeys: [{ id: 'k', value: 'fixture' }] }], defaultProviderId: 'a', autoStart: false });
  t.after(() => rt2.stop());
  rt2.files.set('data://overlay.json', JSON.stringify({ enabled: true }));
  const boot = await rt2.call('hooks.boot');
  assert.equal(boot.ok, true);
  assert.equal(boot.overlay.created, true);
  assert.equal(rt2.overlayCalls[0].method, 'host.overlay.create');
  assert.equal(rt2.overlayCalls[0].params.visibilityPolicy, 'foreground');
});

test('持久化关闭后启动不创建浮层', { timeout: 20000 }, async (t) => {
  const port = await freePort();
  const rt = runtime({ port, providers: [{ id: 'a', upstream: 'http://127.0.0.1:1', apiKeys: [{ id: 'k', value: 'fixture' }] }], defaultProviderId: 'a', autoStart: false });
  t.after(() => rt.stop());
  rt.files.set('data://overlay.json', JSON.stringify({ enabled: false }));
  const boot = await rt.call('hooks.boot');
  assert.equal(boot.overlay.created, false);
  assert.equal(rt.overlayCalls.filter((call) => call.method === 'host.overlay.create').length, 0);
});

test('端到端：压缩后仍带伪装头转发，关闭时原样透传', { timeout: 30000 }, async (t) => {
  const seen = [];
  const upstream = await listen(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    seen.push({ url: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString()) });
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ id: 'chatcmpl-1', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] }));
  });
  const port = await freePort();
  const provider = {
    id: 'a', name: 'a', upstream: 'http://127.0.0.1:' + upstream.address().port, apiType: 'chat',
    apiKeys: [{ id: 'k1', value: 'upstream-key' }], profile: 'codex', tokenMode: 'bearer',
    extraHeaders: {}, stripStainless: true, rewriteBody: false, proxy: '', compactEnabled: true,
  };
  const rt = runtime({ port, providers: [provider], defaultProviderId: 'a', autoStart: false, compactEnabled: true, compactAutoSummary: false, compactMaxTurns: 20, compactKeepTail: 15, compactHandoff: '保留决定：走 v1' });
  t.after(async () => { rt.stop(); await new Promise((resolve) => upstream.close(resolve)); });
  const started = await rt.call('ui.start');
  assert.ok(started, '启动应返回结果');

  const system = { role: 'system', content: 'system prompt' };
  const call = { role: 'assistant', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'readFile', arguments: '{"path":"a"}' } }] };
  const output = { role: 'tool', tool_call_id: 'c1', content: 'file body' };
  const messages = [system, ...history(30), call, output, ...history(40)];
  const res = await post(port, '/v1/chat/completions', { model: 'm', messages });
  assert.equal(res.status, 200);
  const forwarded = seen.at(-1);
  assert.ok(forwarded.body.messages.length <= 20, '压缩后不应超过阈值');
  assert.equal(forwarded.body.messages[0].role, 'system');
  assert.ok(forwarded.body.messages[0].content.startsWith('system prompt'), '原 system 内容应保留在最前');
  assert.match(forwarded.body.messages[0].content, /反代上下文接续规则/, '应追加接续规则');
  assert.match(forwarded.headers['user-agent'], /codex_cli_rs/);
  assert.equal(forwarded.headers.authorization, 'Bearer upstream-key');
  assert.match(JSON.stringify(forwarded.body.messages), /保留决定：走 v1/);

  await rt.call('ui.saveConfig', { compactEnabled: false });
  const res2 = await post(port, '/v1/chat/completions', { model: 'm', messages });
  assert.equal(res2.status, 200);
  assert.equal(seen.at(-1).body.messages.length, messages.length);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const lastPush = rt.events.filter((event) => event.name === 'proxy.status.changed').at(-1);
  assert.ok(lastPush);
  assert.equal(lastPush.payload.stats.requests >= 2, true);
  assert.doesNotMatch(JSON.stringify(lastPush.payload), /upstream-key/);
});

test('工具输出与参数仅截断较早历史，关闭开关或处理用户消息时保持原样', () => {
  const big = 'X'.repeat(20000);
  const config = {
    compactEnabled: true,
    proxyCompact: true,
    compactMaxTurns: 85,
    compactKeepTail: 70,
    toolOutputTrim: true,
    toolOutputTrimChars: 6000,
    toolOutputKeepRecent: 15,
  };
  const responses = { input: [
    { type: 'function_call_output', call_id: 'old-output', output: big },
    { type: 'function_call', call_id: 'old-call', name: 'readFile', arguments: big },
    { type: 'message', role: 'user', content: '用户原始指令 ' + big },
    ...Array.from({ length: 17 }, (_, i) => ({ type: 'function_call_output', call_id: 'recent-' + i, output: big })),
  ] };
  const responsesResult = compact.applyToBody(responses, config, '/v1/responses');

  assert.equal(responsesResult.trimmed, true);
  assert.equal(responses.input[0].output.length, 2518);
  assert.match(responses.input[0].output, /已省略 17500 字符/);
  assert.equal(responses.input[1].arguments.length, 2518);
  assert.match(responses.input[1].arguments, /已省略 17500 字符/);
  assert.equal(responses.input[2].content, '用户原始指令 ' + big);
  assert.ok(responses.input.slice(-15).every((item) => item.output === big));

  const chat = { messages: [
    { role: 'tool', tool_call_id: 'old-tool', content: big },
    { role: 'assistant', tool_calls: [{ id: 'old-chat-call', type: 'function', function: { name: 'readFile', arguments: big } }] },
    user('chat user ' + big),
    ...Array.from({ length: 15 }, (_, i) => ({ role: 'tool', tool_call_id: 'recent-tool-' + i, content: big })),
  ] };
  const chatResult = compact.applyToBody(chat, config, '/v1/chat/completions');
  assert.equal(chatResult.trimmed, true);
  assert.equal(chat.messages[0].content.length, 2518);
  assert.match(chat.messages[0].content, /已省略 17500 字符/);
  assert.equal(chat.messages[1].tool_calls[0].function.arguments.length, 2518);
  assert.equal(chat.messages[2].content, 'chat user ' + big);
  assert.ok(chat.messages.slice(-15).every((item) => item.content === big));

  const disabled = { messages: [{ role: 'tool', tool_call_id: 'disabled', content: big }] };
  const disabledResult = compact.applyToBody(disabled, { ...config, toolOutputTrim: false }, '/v1/chat/completions');
  assert.equal(disabledResult.trimmed, false);
  assert.equal(disabled.messages[0].content, big);
});

test('2000 字符预算下动态分配 head/tail，边界不重叠且省略量为正', () => {
  const settings = { chars: 2000, head: 1500, tail: 1000 };
  for (const length of [2001, 2500, 5000]) {
    const source = '0123456789'.repeat(Math.ceil(length / 10)).slice(0, length);
    const trimmed = compact.trimText(source, settings);
    const marker = /\n…\[已省略 (\d+) 字符\]…\n/.exec(trimmed);
    assert.ok(marker, `length=${length} 应有省略标记`);
    const head = trimmed.slice(0, marker.index);
    const tail = trimmed.slice(marker.index + marker[0].length);
    const omitted = Number(marker[1]);
    assert.ok(omitted > 0, `length=${length} 省略量应大于 0`);
    assert.ok(trimmed.length <= settings.chars, `length=${length} 超出预算`);
    assert.equal(head, source.slice(0, head.length));
    assert.equal(tail, source.slice(source.length - tail.length));
    assert.equal(head.length + tail.length + omitted, source.length, `length=${length} head/tail 不得重叠`);
  }

  const source = 'x'.repeat(5000);
  const custom = compact.trimText(source, { chars: 2000, head: 1800, tail: 800 });
  const marker = /\n…\[已省略 (\d+) 字符\]…\n/.exec(custom);
  assert.ok(marker);
  assert.ok(custom.length <= 2000);
  const customHead = custom.slice(0, marker.index);
  const customTail = custom.slice(marker.index + marker[0].length);
  assert.ok(customHead.length <= 1800);
  assert.ok(customTail.length <= 800);
  assert.equal(customHead, source.slice(0, customHead.length));
  assert.equal(customTail, source.slice(-customTail.length));
  assert.equal(customHead.length + customTail.length + Number(marker[1]), source.length);
});

test('低阈值下截断幂等，不重复计数或改写省略量', () => {
  const config = { compactEnabled: true, toolOutputTrim: true, toolOutputTrimChars: 2000, toolOutputKeepRecent: 0 };
  const body = { messages: [{ role: 'tool', tool_call_id: 'c', content: 'X'.repeat(5000) }] };
  const first = compact.applyToBody(body, config, '/v1/chat/completions');
  const trimmed = body.messages[0].content;
  assert.equal(first.trimmed, true);
  assert.equal(trimmed.length, 2000);
  assert.match(trimmed, /已省略 [1-9]\d* 字符/);

  const second = compact.applyToBody(body, config, '/v1/chat/completions');
  assert.equal(second.trimmed, false);
  assert.equal(body.messages[0].content, trimmed);
  assert.match(body.messages[0].content, /已省略 [1-9]\d* 字符/);
});

test('正文中间伪造省略标记不能绕过截断', () => {
  const config = { compactEnabled: true, toolOutputTrim: true, toolOutputTrimChars: 2000, toolOutputKeepRecent: 0 };
  const forged = 'A'.repeat(800) + '\n…[已省略 999 字符]…\n' + 'B'.repeat(4200);
  const body = { messages: [{ role: 'tool', tool_call_id: 'c', content: forged }] };
  const result = compact.applyToBody(body, config, '/v1/chat/completions');
  assert.equal(result.trimmed, true);
  const trimmed = body.messages[0].content;
  const marker = /已省略 (\d+) 字符/.exec(trimmed);
  assert.ok(marker);
  assert.ok(trimmed.length <= 2000);
  assert.ok(Number(marker[1]) > 0);
  assert.equal(trimmed.slice(0, marker.index), forged.slice(0, marker.index));
});

test('供应商切换后空白密钥输入保留未保存的草稿值', () => {
  const editedProvider = { id: 'a', apiKeys: [{ id: 'key-a', value: 'new-secret' }] };
  const inputValue = '';
  const existing = editedProvider.apiKeys.find((key) => key.id === 'key-a');
  const keys = [];
  if (inputValue) keys.push({ id: existing.id, value: inputValue });
  else if (existing) keys.push({ id: existing.id, value: existing.value });
  editedProvider.apiKeys = keys;
  const normalized = providers.normalizeProviders([editedProvider]);
  assert.deepEqual(normalized[0].apiKeys, [{ id: 'key-a', value: 'new-secret' }]);
});

test('供应商能力按供应商粒度统一，同供应商不同模型一致且供应商间隔离', () => {
  const normalized = providers.normalizeProviders([
    { id: 'a', upstream: '', nativeCompact: true, continueInNewSession: false, compactEnabled: true, proxyCompact: true },
    { id: 'b', upstream: '', nativeCompact: false, continueInNewSession: true, compactEnabled: false, proxyCompact: false },
  ]);
  assert.deepEqual(normalized.map(({ nativeCompact, continueInNewSession, proxyCompact }) => ({ nativeCompact, continueInNewSession, proxyCompact })), [
    { nativeCompact: true, continueInNewSession: false, proxyCompact: true },
    { nativeCompact: false, continueInNewSession: true, proxyCompact: false },
  ]);
  const config = { providers: normalized, defaultProviderId: 'a', compactEnabled: true };
  const routeA = providers.routeRequest(config, '/p/a/v1/chat/completions').config;
  const routeB = providers.routeRequest(config, '/p/b/v1/chat/completions').config;
  for (const modelId of ['model-one', 'model-two']) {
    assert.equal(routeA.nativeCompact, true, modelId);
    assert.equal(routeA.continueInNewSession, false, modelId);
    assert.equal(routeA.proxyCompact, true, modelId);
    assert.equal(routeA.compactEnabled, true, modelId);
    assert.equal(routeB.nativeCompact, false, modelId);
    assert.equal(routeB.continueInNewSession, true, modelId);
    assert.equal(routeB.proxyCompact, false, modelId);
    assert.equal(routeB.compactEnabled, true, modelId);
  }
});

test('供应商能力默认关闭、严格校验并在省略字段时沿用旧值', () => {
  const defaults = providers.normalizeProviders([{ id: 'new', upstream: '' }]);
  assert.equal(defaults[0].nativeCompact, false);
  assert.equal(defaults[0].continueInNewSession, false);
  assert.equal(defaults[0].compactEnabled, false);

  const old = [{ id: 'legacy', upstream: '', apiKeys: [], nativeCompact: true, continueInNewSession: true, compactEnabled: true }];
  const updated = providers.normalizeProviders([{ id: 'legacy', upstream: '' }], old);
  assert.equal(updated[0].nativeCompact, true);
  assert.equal(updated[0].continueInNewSession, true);
  assert.equal(updated[0].compactEnabled, true);
  for (const field of ['nativeCompact', 'continueInNewSession', 'compactEnabled']) {
    for (const invalid of ['false', 1, null]) {
      assert.throws(() => providers.normalizeProviders([{ id: 'a', upstream: '', [field]: invalid }]), /布尔/);
    }
  }
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '../schemas/proxy_config.input.json'), 'utf8'));
  const fields = schema.properties.providers.items.properties;
  for (const field of ['nativeCompact', 'continueInNewSession']) assert.equal(fields[field].type, 'boolean');
});

test('旧 modelFeatures 真值和假值只保留数据，不覆盖供应商开关', { timeout: 15000 }, async (t) => {
  const prior = [{ id: 'legacy', upstream: '', apiKeys: [], nativeCompact: false, continueInNewSession: true, compactEnabled: true,
    modelFeatures: { trueModel: { nativeCompact: true, continueInNewSession: false, proxyCompact: false }, falseModel: { nativeCompact: false, continueInNewSession: true, proxyCompact: true } } }];
  const updated = providers.normalizeProviders([{ id: 'legacy', upstream: '' }], prior)[0];
  assert.equal(updated.nativeCompact, false);
  assert.equal(updated.continueInNewSession, true);
  assert.equal(updated.compactEnabled, true);
  assert.deepEqual(updated.modelFeatures, prior[0].modelFeatures);
  assert.deepEqual(JSON.parse(JSON.stringify(updated)).modelFeatures, prior[0].modelFeatures);
  assert.equal(typeof providers.modelFeatureOf, 'undefined');

  const port = await freePort();
  const rt = runtime({ port, autoStart: false, compactEnabled: true, defaultProviderId: 'legacy', providers: prior });
  t.after(() => rt.stop());
  await rt.call('ui.saveConfig', { providers: [{ id: 'legacy', upstream: '' }] });
  const saved = JSON.parse(rt.files.get('data://config.json')).providers[0];
  assert.equal(saved.nativeCompact, false);
  assert.equal(saved.continueInNewSession, true);
  assert.deepEqual(saved.modelFeatures, prior[0].modelFeatures);
});

test('proxyCompact迁移优先级与全局开关联动：fold独立于工具输出截断', () => {
  const normalized = providers.normalizeProviders([
    { id: 'legacy-on', upstream: '', compactEnabled: true },
    { id: 'legacy-off', upstream: '', compactEnabled: false },
    { id: 'explicit-off', upstream: '', compactEnabled: true, proxyCompact: false },
    { id: 'explicit-on', upstream: '', compactEnabled: false, proxyCompact: true },
    { id: 'new', upstream: '' },
  ]);
  assert.deepEqual(normalized.map((p) => p.proxyCompact), [true, false, false, true, false]);
  assert.deepEqual(normalized.map((p) => p.compactEnabled), [true, false, true, false, false]);
  const old = [{ id: 'legacy', upstream: '', apiKeys: [], compactEnabled: true, proxyCompact: false }];
  assert.equal(providers.normalizeProviders([{ id: 'legacy', upstream: '' }], old)[0].proxyCompact, false);
  for (const proxyCompact of ['false', 1, null]) {
    assert.throws(() => providers.normalizeProviders([{ id: 'a', upstream: '', proxyCompact }]), /布尔/);
  }

  const source = history(100);
  source[0] = { role: 'tool', tool_call_id: 'old', content: 'X'.repeat(20000) };
  const toolConfig = { compactMaxTurns: 20, compactKeepTail: 15, toolOutputTrim: true,
    toolOutputTrimChars: 6000, toolOutputKeepRecent: 15 };
  const providersToCheck = providers.normalizeProviders([
    { id: 'off', upstream: '', compactEnabled: true, proxyCompact: false },
    { id: 'on', upstream: '', compactEnabled: true, proxyCompact: true },
  ]);
  const route = (id, global) => providers.routeRequest({ providers: providersToCheck,
    defaultProviderId: id, compactEnabled: global, ...toolConfig }, '/p/' + id + '/v1/chat/completions').config;

  const off = { messages: source.slice() };
  const offResult = compact.applyToBody(off, route('off', true), '/v1/chat/completions');
  assert.equal(offResult.folded, false);
  assert.equal(offResult.trimmed, true);
  assert.equal(off.messages.length, 100);
  assert.equal(off.messages[0].content.length, 2518);

  const trimDisabled = { messages: source.slice() };
  const trimDisabledResult = compact.applyToBody(trimDisabled,
    { ...route('off', true), toolOutputTrim: false }, '/v1/chat/completions');
  assert.equal(trimDisabledResult.folded, false);
  assert.equal(trimDisabledResult.trimmed, false);
  assert.equal(trimDisabled.messages.length, 100);
  assert.equal(trimDisabled.messages[0].content.length, 20000);

  const disabled = { messages: source.slice() };
  const disabledResult = compact.applyToBody(disabled, route('on', false), '/v1/chat/completions');
  assert.equal(disabledResult.folded, false);
  assert.equal(disabledResult.trimmed, false);
  assert.equal(disabled.messages.length, 100);
  assert.equal(disabled.messages[0].content.length, 20000);

  const on = { messages: source.slice() };
  const onResult = compact.applyToBody(on, route('on', true), '/v1/chat/completions');
  assert.equal(onResult.folded, true);
  assert.equal(onResult.trimmed, false);
});

test('proxyCompact=false仍注入全局contextHint；全局关闭时不注入', { timeout: 30000 }, async (t) => {
  const seen = [];
  const upstream = await listen(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    seen.push(JSON.parse(Buffer.concat(chunks).toString()));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ id: 'ok', choices: [{ message: { role: 'assistant', content: 'ok' } }] }));
  });
  const port = await freePort();
  const rt = runtime({ port, autoStart: false, compactEnabled: true, contextHint: true, contextHintInterval: 7,
    compactMaxTurns: 20, compactKeepTail: 15, toolOutputTrim: true, toolOutputTrimChars: 6000,
    toolOutputKeepRecent: 15, defaultProviderId: 'p', providers: [{ id: 'p', upstream: `http://127.0.0.1:${upstream.address().port}`,
      apiType: 'chat', proxyCompact: false, compactEnabled: true, apiKeys: [{ id: 'k', value: 'secret' }] }] });
  t.after(async () => { rt.stop(); await new Promise((resolve) => upstream.close(resolve)); });
  await rt.call('ui.start');

  const messages = [{ role: 'system', content: 'base instructions' },
    { role: 'tool', tool_call_id: 'old', content: 'X'.repeat(20000) }, ...history(98)];
  assert.equal((await post(port, '/p/p/v1/chat/completions', { model: 'm', messages })).status, 200);
  const globallyEnabled = seen.at(-1).messages;
  assert.equal(globallyEnabled.length, 100);
  assert.equal(globallyEnabled[1].content.length, 2518);
  assert.match(globallyEnabled[0].content, /反代上下文接续规则/);
  assert.match(globallyEnabled[0].content, /每 7 轮左右/);

  await rt.call('ui.saveConfig', { compactEnabled: false });
  assert.equal((await post(port, '/p/p/v1/chat/completions', { model: 'm', messages })).status, 200);
  const globallyDisabled = seen.at(-1).messages;
  assert.equal(globallyDisabled.length, 100);
  assert.equal(globallyDisabled[1].content.length, 20000);
  assert.doesNotMatch(globallyDisabled[0].content, /反代上下文接续规则/);
});
