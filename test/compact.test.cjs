'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');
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
  assert.equal(compact.applyToBody(resumed, { compactEnabled: true }, '/v1/responses').folded, false);
  assert.equal(resumed.input.length, 200);
  const referenced = { input: [{ type: 'item_reference', id: 'x' }] };
  assert.equal(compact.applyToBody(referenced, { compactEnabled: true }, '/v1/responses').folded, false);
});

test('设置越界时收敛到合法区间', () => {
  assert.equal(compact.settingsOf({ compactMaxTurns: 5 }).maxTurns, 11);
  assert.equal(compact.settingsOf({ compactMaxTurns: 500 }).maxTurns, 99);
  assert.equal(compact.settingsOf({ compactKeepTail: 1 }).keepTail, 6);
  assert.equal(compact.settingsOf({ compactHandoff: 'x'.repeat(9000) }).handoff.length, 8192);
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
  const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');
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

test('供应商历史压缩开关校验与总开关联动', () => {
  const normalized = providers.normalizeProviders([
    { id: 'a', upstream: '', compactEnabled: true },
    { id: 'b', upstream: '', compactEnabled: false },
    { id: 'c', upstream: '' },
  ]);
  assert.deepEqual(normalized.map((p) => p.compactEnabled), [true, false, false]);
  for (const global of [true, false]) {
    const config = { providers: normalized, defaultProviderId: 'b', compactEnabled: global };
    for (const p of normalized) {
      assert.equal(providers.routeRequest(config, '/p/' + p.id + '/v1/responses').config.compactEnabled, global && p.compactEnabled);
    }
    assert.equal(providers.routeRequest(config, '/v1/responses').config.compactEnabled, false);
  }
  for (const compactEnabled of ['false', 1, null]) {
    assert.throws(() => providers.normalizeProviders([{ id: 'a', upstream: '', compactEnabled }]), /布尔/);
  }
});
