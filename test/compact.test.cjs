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
  assert.equal(pushed.params.payload.payload.stats.summaryPending, 0);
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
  assert.deepEqual(forwarded.body.messages[0], system);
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

test('端到端：按供应商选择历史压缩，保存后生效且支持两种协议', { timeout: 30000 }, async (t) => {
  const { FIELDS, PROMPT } = require('../dist/summary');
  const seen = [];
  const upstream = await listen(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const summary = body.messages?.[0]?.content === PROMPT || body.instructions === PROMPT;
    seen.push({ body, summary });
    res.setHeader('content-type', 'application/json');
    let text = 'ok';
    if (summary) {
      const payload = JSON.parse(body.messages?.at(-1)?.content || body.input.at(-1).content[0].text);
      text = JSON.stringify(Object.fromEntries(FIELDS.map((key) => [key, key === 'decisions' ? ['使用 PostgreSQL [' + payload.messages.at(-1).source + ']'] : []])));
    }
    res.end(JSON.stringify(req.url === '/v1/responses'
      ? { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }] }
      : { choices: [{ message: { content: text }, finish_reason: 'stop' }] }));
  });
  const port = await freePort();
  const root = 'http://127.0.0.1:' + upstream.address().port;
  const rt = runtime({ port, providers: [{ id: 'a', upstream: root, compactEnabled: true }, { id: 'b', upstream: root, compactEnabled: false }], defaultProviderId: 'b', compactEnabled: true, compactMaxTurns: 20, compactKeepTail: 15 });
  t.after(async () => { rt.stop(); await new Promise((resolve) => upstream.close(resolve)); });
  await rt.call('ui.start');
  for (const autoSummary of [false, true]) {
    await rt.call('ui.saveConfig', { compactAutoSummary: autoSummary });
    for (const [endpoint, field] of [['chat/completions', 'messages'], ['responses', 'input']]) {
      const original = { model: 'b', [field]: history(40) };
      let count = seen.filter((entry) => entry.summary).length;
      assert.equal((await post(port, '/p/b/v1/' + endpoint, original)).status, 200);
      assert.deepEqual(seen.at(-1).body, original);
      assert.equal((await post(port, '/v1/' + endpoint, original)).status, 200);
      assert.deepEqual(seen.at(-1).body, original);
      assert.equal(seen.filter((entry) => entry.summary).length, count);
      const results = await Promise.all([
        post(port, '/p/a/v1/' + endpoint, { ...original, model: 'a' }),
        post(port, '/p/b/v1/' + endpoint, original),
      ]);
      assert.ok(results.every((result) => result.status === 200));
      const main = seen.filter((entry) => !entry.summary && entry.body.model === 'a').at(-1).body;
      assert.ok(main[field].length <= 20);
      assert.deepEqual(main[field].slice(-15), original[field].slice(-15));
      assert.deepEqual(seen.filter((entry) => !entry.summary && entry.body.model === 'b').at(-1).body, original);
      count = seen.filter((entry) => entry.summary).length - count;
      assert.equal(count > 0, autoSummary);
    }
  }
  const state = await rt.call('ui.getState');
  const changed = state.config.providers.map((p) => ({ ...p, compactEnabled: p.id === 'b' }));
  const saved = await rt.call('ui.saveConfig', { providers: changed });
  assert.deepEqual(saved.config.providers.map((p) => p.compactEnabled), [false, true]);
  let original = { model: 'after-save', messages: history(40) };
  let count = seen.filter((entry) => entry.summary).length;
  assert.equal((await post(port, '/p/a/v1/chat/completions', original)).status, 200);
  assert.deepEqual(seen.at(-1).body, original);
  assert.equal(seen.filter((entry) => entry.summary).length, count);
  assert.equal((await post(port, '/v1/chat/completions', original)).status, 200);
  assert.ok(seen.at(-1).body.messages.length <= 20);
  await rt.call('ui.saveConfig', { compactEnabled: false });
  count = seen.filter((entry) => entry.summary).length;
  assert.equal((await post(port, '/v1/chat/completions', original)).status, 200);
  assert.deepEqual(seen.at(-1).body, original);
  assert.equal(seen.filter((entry) => entry.summary).length, count);
  const reloaded = runtime({ ...saved.config, port: await freePort() });
  t.after(() => reloaded.stop());
  const restored = await reloaded.call('ui.getState');
  assert.deepEqual(restored.config.providers.map((p) => p.compactEnabled), [false, true]);
});

test('端到端：Chat 与 Responses 原生摘要、增量缓存、上游失败保护', { timeout: 30000 }, async (t) => {
  const { FIELDS, PROMPT } = require('../dist/summary');
  const seen = [];
  let failure = false;
  const upstream = await listen(async (req, res) => {
    if (req.method === 'GET') { res.end(JSON.stringify({ data: [] })); return; }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const summary = body.messages?.[0]?.content === PROMPT || body.instructions === PROMPT;
    seen.push({ url: req.url, headers: req.headers, body, summary });
    res.setHeader('content-type', 'application/json');
    if (summary) {
      if (failure) { res.statusCode = 503; res.end('{"error":"temporarily unavailable"}'); return; }
      const payload = JSON.parse(body.messages?.at(-1)?.content || body.input.at(-1).content[0].text);
      const reference = '[' + payload.messages.at(-1).source + ']';
      const ledger = Object.fromEntries(FIELDS.map((key) => [key, key === 'decisions' ? ['保留 PostgreSQL ' + reference] : []]));
      if (req.url === '/v1/responses') res.end(JSON.stringify({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(ledger) }] }] }));
      else res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(ledger) }, finish_reason: 'stop' }] }));
      return;
    }
    res.end(JSON.stringify({ id: 'main-completion', choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }));
  });
  const port = await freePort();
  const rt = runtime({ port, upstream: 'http://127.0.0.1:' + upstream.address().port, token: 'fixture-secret', profile: 'codex', compactEnabled: true, compactAutoSummary: true, compactMaxTurns: 20, compactKeepTail: 15 });
  t.after(async () => { rt.stop(); await new Promise((resolve) => upstream.close(resolve)); });
  await rt.call('ui.start');
  const messages = [{ role: 'system', content: '原始规则' }, ...history(40)];
  const request = { model: 'fixture-model', messages };
  assert.equal((await post(port, '/v1/chat/completions', request)).status, 200);
  const first = seen.filter((entry) => entry.summary);
  assert.equal(first.length, 2);
  assert.ok(first.every((entry) => entry.body.model === request.model && entry.url === '/v1/chat/completions'));
  assert.ok(first.every((entry) => entry.headers.authorization === 'Bearer fixture-secret' && /codex_cli_rs/.test(entry.headers['user-agent'])));
  assert.match(seen.at(-1).body.messages[1].content, /PostgreSQL/);
  assert.deepEqual(seen.at(-1).body.messages.slice(2), messages.slice(-15));
  assert.equal((await post(port, '/v1/chat/completions', request)).status, 200);
  assert.equal(seen.filter((entry) => entry.summary).length, first.length);
  request.messages.push({ role: 'user', content: '新增消息' });
  assert.equal((await post(port, '/v1/chat/completions', request)).status, 200);
  const incremental = seen.filter((entry) => entry.summary).at(-1);
  const incrementalPayload = JSON.parse(incremental.body.messages.at(-1).content);
  assert.equal(incrementalPayload.messages.length, 1);
  assert.equal(incrementalPayload.messages[0].source, 'm26');
  assert.ok(incrementalPayload.previous.decisions.length > 0);
  assert.equal((await post(port, '/v1/responses', { model: 'fixture-model', input: history(40) })).status, 200);
  assert.equal(seen.at(-1).url, '/v1/responses');
  assert.match(seen.at(-1).body.input[0].content[0].text, /PostgreSQL/);
  assert.deepEqual(seen.at(-1).body.input.slice(1), history(40).slice(-15));
  assert.ok(seen.filter((entry) => entry.summary && entry.url === '/v1/responses').every((entry) => entry.body.store === false));
  failure = true;
  const mains = seen.filter((entry) => !entry.summary).length;
  const failed = await post(port, '/v1/chat/completions', { model: 'new-model', messages });
  assert.equal(failed.status, 200);
  assert.equal(seen.filter((entry) => !entry.summary).length, mains + 1);
  assert.match(seen.at(-1).body.messages[1].content, /较早历史摘录/);
  failure = false;
  assert.equal((await post(port, '/v1/chat/completions', { model: 'new-model', messages })).status, 200);
});
