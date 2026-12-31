'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');
const zlib = require('node:zlib');
const providers = require('../dist/providers');
const { isEncryptedSecret } = require('../dist/secret-cipher');

async function listen(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}
async function freePort() {
  const s = await listen();
  const port = s.address().port;
  await new Promise((resolve) => s.close(resolve));
  return port;
}
function runtime(stored, options = {}) {
  const env = { ...process.env };
  delete env.AICODE_DATA_DIR;
  if (options.dataDir) env.AICODE_DATA_DIR = options.dataDir;
  const child = spawn(process.execPath, [path.join(__dirname, '../dist/main.js')], { cwd: options.cwd || '/', env, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.on('error', () => {}); // 忽略异步 EPIPE：子进程退出后写入失败经 error 事件异步送达
  let seq = 0;
  const pending = new Map();
  let reads = 0;
  let writes = 0;
  let saved = structuredClone(stored);
  let savedText;
  let secretKeyText = options.secretKey || null;
  let hasRawContent = Object.hasOwn(options, 'rawContent');
  let rawContent = options.rawContent;
  let overlayText = null;
  let runtimeLogText = null;
  let hostModelsText = null;
  const unsolicited = [];
  const lines = readline.createInterface({ input: child.stdout });
  const send = (msg) => {
    if (!child.stdin.writable) return; // 子进程已退出：忽略迟到的宿主回包（含 failReads/readError 注入），避免 EPIPE 抖动
    try { child.stdin.write(JSON.stringify(msg) + '\n'); } catch (_) {}
  };
  lines.on('line', (line) => {
    const msg = JSON.parse(line);
    if (msg.method === 'host.fs.stat') {
      if (msg.params && msg.params.path === 'data://secret.key') return send({ id: msg.id, result: { exists: secretKeyText !== null, isDir: false } });
      if (msg.params && msg.params.path === 'data://overlay.json') return send({ id: msg.id, result: { exists: !!overlayText, isDir: false } });
      if (msg.params && msg.params.path === 'data://runtime-logs.json') return send({ id: msg.id, result: { exists: runtimeLogText !== null, isDir: false } });
      if (msg.params && msg.params.path === 'data://host-models.json') return send({ id: msg.id, result: { exists: hostModelsText !== null, isDir: false } });
      if (msg.params && msg.params.path === 'data://usage-ledger.json') return send({ id: msg.id, result: { exists: false, isDir: false } });
      if (options.failStat) return send({ id: msg.id, error: { message: 'permission denied' } });
      return send({ id: msg.id, result: { exists: !!saved || !!options.directory, isDir: !!options.directory } });
    }
    if (msg.method === 'host.fs.read') {
      if (msg.params && msg.params.path === 'data://secret.key') {
        if (secretKeyText === null) return send({ id: msg.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } });
        return send({ id: msg.id, result: { content: secretKeyText } });
      }
      if (msg.params && msg.params.path === 'data://runtime-logs.json') {
        if (runtimeLogText === null) return send({ id: msg.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } });
        return send({ id: msg.id, result: { content: runtimeLogText } });
      }
      if (msg.params && msg.params.path === 'data://host-models.json') {
        if (hostModelsText === null) return send({ id: msg.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } });
        return send({ id: msg.id, result: { content: hostModelsText } });
      }
      if (msg.params && msg.params.path === 'data://overlay.json') {
        if (overlayText === null) return send({ id: msg.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } });
        return send({ id: msg.id, result: { content: overlayText } });
      }
      if (msg.params && msg.params.path === 'data://usage-ledger.json') return send({ id: msg.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } });
      const configRead = !msg.params || msg.params.path === 'data://config.json';
      if (configRead) reads++;
      if (options.readError) return send({ id: msg.id, error: options.readError });
      if (configRead && reads <= (options.failReads || 0)) return send({ id: msg.id, error: { code: 'UNAVAILABLE', message: 'workspace switching' } });
      if (hasRawContent) return send({ id: msg.id, result: { content: rawContent } });
      if (options.directory || (!saved && options.notFile)) return send({ id: msg.id, error: { message: 'not a file: data://config.json' } });
      if (!saved) return send({ id: msg.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } });
      return send({ id: msg.id, result: { content: savedText ?? JSON.stringify(saved) } });
    }
    if (msg.method === 'host.fs.write') {
      if (msg.params && msg.params.path === 'data://secret.key') { secretKeyText = msg.params.content; return send({ id: msg.id, result: {} }); }
      if (msg.params && msg.params.path === 'data://overlay.json') { overlayText = msg.params.content; return send({ id: msg.id, result: {} }); }
      if (msg.params && msg.params.path === 'data://runtime-logs.json') { runtimeLogText = msg.params.content; return send({ id: msg.id, result: {} }); }
      if (msg.params && msg.params.path === 'data://host-models.json') { hostModelsText = msg.params.content; return send({ id: msg.id, result: {} }); }
      if (msg.params && msg.params.path === 'data://usage-ledger.json') return send({ id: msg.id, result: {} });
      writes++;
      if (options.failWrites) return send({ id: msg.id, error: { message: 'write failed' } });
      hasRawContent = false;
      rawContent = undefined;
      savedText = msg.params.content;
      saved = JSON.parse(savedText);
      return send({ id: msg.id, result: {} });
    }
    if (msg.method === 'host.providers.addModel') {
      return send({ id: msg.id, result: { providerId: msg.params?.providerId, model: msg.params?.model } });
    }
    if (msg.method === 'host.providers.deleteModel') {
      return send({ id: msg.id, result: { providerId: msg.params?.providerId, model: msg.params?.model, removed: true } });
    }
    const item = pending.get(msg.id);
    if (item) {
      pending.delete(msg.id);
      clearTimeout(item.timer);
      if (msg.error) item.reject(new Error(msg.error.message));
      else item.resolve(msg.result);
    } else if (msg.error) unsolicited.push(msg.error);
  });
  return {
    child, unsolicited,
    get saved() { return saved; }, get reads() { return reads; }, get writes() { return writes; },
    get secretKey() { return secretKeyText; },
    call(handler, args = {}) {
      return new Promise((resolve, reject) => {
        const id = ++seq;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error('RPC timeout: ' + handler)); }, 8000);
        pending.set(id, { resolve, reject, timer });
        send({ jsonrpc: '2.0', id, method: handler.startsWith('hooks.') ? 'hook.invoke' : 'ui.invoke', params: { handler, args } });
      });
    },
    async close() {
      if (child.exitCode !== null) return;
      const exit = new Promise((resolve) => child.once('exit', resolve));
      if (child.stdin.writable) { try { child.stdin.end(); } catch (_) {} }
      const timer = setTimeout(() => child.kill(), 1500);
      await exit;
      clearTimeout(timer);
      for (const item of pending.values()) clearTimeout(item.timer);
    },
  };
}
async function request(port, url, payload, extra = {}) {
  const body = Buffer.isBuffer(payload) ? payload : payload === undefined ? null : Buffer.from(JSON.stringify(payload));
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: url, method: extra.method || (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...extra.headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('test timeout')));
    req.end(body);
  });
}
function provider(id, upstream, keys = []) {
  return { id, name: id, upstream, apiType: 'responses', apiKeys: keys.map((value, i) => ({ id: 'key-' + i, value })), profile: 'custom' };
}

test('旧配置迁移、脱敏回写与无效供应商校验', () => {
  const migrated = providers.migrateConfig({ upstream: 'https://example.com/v1', token: 'old-key', profile: 'codex' }, ['codex']);
  assert.equal(migrated.providers[0].apiKeys[0].value, 'old-key');
  assert.equal(migrated.token, undefined);
  const masked = providers.redactConfig(migrated);
  assert.equal(masked.providers[0].apiKeys[0].value, '****');
  assert.equal(providers.normalizeProviders(masked.providers, migrated.providers)[0].apiKeys[0].value, 'old-key');
  assert.throws(() => providers.normalizeProviders([provider('../bad', '')]), /ID/);
  assert.throws(() => providers.normalizeProviders([provider('x', 'file:///etc/passwd')]), /HTTP/);
  assert.throws(() => providers.normalizeProviders([provider('x', ''), provider('x', '')]), /重复/);
  assert.equal(providers.normalizeProviders([provider('x', '')])[0].codexVersion, 'latest');
  assert.equal(providers.normalizeProviders([{ ...provider('x', ''), codexVersion: '0.160.0' }])[0].codexVersion, '0.160.0');
  const legacyHeader = providers.normalizeProviders([{ ...provider('x', ''), profile: 'codex', extraHeaders: { 'user-agent': 'codex_cli_rs/0.160.0 (Mac OS 15.0.0; arm64) xterm-256color' } }])[0];
  assert.equal(legacyHeader.extraHeaders['user-agent'], undefined);
  assert.throws(() => providers.normalizeProviders([{ ...provider('x', ''), codexVersion: 'bad' }]), /Codex 版本/);
  assert.equal(providers.codexUserAgent('latest'), 'codex_cli_rs/0.180.0 (Mac OS 15.0.0; arm64) xterm-256color');
  assert.equal(providers.normalizeProviders([provider('x', '')])[0].assistantTurnGuard, false);
  assert.equal(providers.normalizeProviders([{ ...provider('x', ''), assistantTurnGuard: true }])[0].assistantTurnGuard, true);
  assert.equal(providers.targetUrl('https://example.com/v1/responses', '/v1/responses/resp_1?x=1').href, 'https://example.com/v1/responses/resp_1?x=1');
});

test('并发供应商路由、多密钥轮询和 Responses 原生 JSON/SSE/工具调用', async (t) => {
  const seen = [];
  const modelRequests = [];
  const sse = 'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"你好"}\n\nevent: response.function_call_arguments.delta\ndata: {"type":"response.function_call_arguments.delta","delta":"{}"}\n\nevent: response.completed\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n';
  const chatSse = 'data: {"choices":[{"delta":{"content":"pong"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
  const upstream = await listen(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const body = raw.length ? JSON.parse(raw) : null;
    if (req.method === 'GET' && req.url.includes('/models')) {
      modelRequests.push({ url: req.url, headers: req.headers });
      res.setHeader('content-type', 'application/json');
      const model = req.headers.authorization === 'Bearer a-two' ? 'other-model' : 'test';
      return res.end(JSON.stringify({ data: [{ id: model }] }));
    }
    seen.push({ url: req.url, headers: req.headers, body });
    if (body?.stream) {
      const streamBody = req.url === '/v1/chat/completions' ? chatSse : sse;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(streamBody.slice(0, 45));
      setTimeout(() => res.end(streamBody.slice(45)), 10);
    } else if (req.url.includes('error')) {
      res.writeHead(401, { 'content-type': 'text/plain' }); res.end('x'.repeat(9000));
    } else {
      res.writeHead(200, { 'content-type': 'application/json' });
      const result = req.url === '/v1/chat/completions'
        ? { id: 'chat_test', object: 'chat.completion', model: body?.model, choices: [{ message: { role: 'assistant', content: 'pong' }, finish_reason: 'stop' }] }
        : { id: 'resp_test', object: 'response', status: 'completed', model: body?.model, output_text: 'pong', auth: req.headers.authorization, key: req.headers['x-api-key'] };
      res.end(JSON.stringify(result));
    }
  });
  t.after(() => upstream.close());
  const port = await freePort();
  const root = 'http://127.0.0.1:' + upstream.address().port;
  const a = provider('a', root + '/v1/responses', ['a-one', 'a-two']);
  const b = { ...provider('b', root + '/v1', ['b-one']), tokenMode: 'x-api-key' };
  const rt = runtime({ port, providers: [a, b], defaultProviderId: 'a', autoStart: false });
  t.after(() => rt.close());
  await rt.call('tools.start');
  const input = { model: 'test', input: [{ type: 'function_call_output', call_id: 'call_1', output: '{}' }], tools: [{ type: 'function', name: 'lookup', parameters: { type: 'object' } }], stream: false };
  const results = await Promise.all(Array.from({ length: 6 }, (_, i) => request(port, i % 2 ? '/p/b/v1/responses' : '/v1/responses', input, { headers: { authorization: 'Bearer local-secret', 'session-id': 'session-a' } })));
  assert.ok(results.every((r) => r.status === 200));
  const aCalls = seen.filter((r) => r.headers.authorization);
  assert.equal(new Set(aCalls.map((r) => r.headers.authorization)).size, 1);
  assert.ok(seen.filter((r) => r.headers['x-api-key']).every((r) => r.headers['x-api-key'] === 'b-one' && !r.headers.authorization));
  assert.ok(seen.every((r) => r.url === '/v1/responses' && r.headers['session-id'] === 'session-a'));
  assert.deepEqual(seen[0].body, input);
  assert.equal((await request(port, '/p/b/v1/responses', { ...input, stream: true })).text, sse);
  assert.equal((await request(port, '/p/b/v1/responses/resp_test?include=output')).status, 200);
  assert.equal((await request(port, '/p/a/v1/responses/resp_test', undefined, { method: 'DELETE' })).status, 200);
  const continuation = await request(port, '/p/a/v1/responses', { ...input, previous_response_id: 'resp_test' });
  assert.equal(continuation.status, 200);
  assert.equal(JSON.parse(continuation.text).auth, aCalls[0].headers.authorization);
  assert.equal((await request(port, '/p/a/v1/responses', { ...input, previous_response_id: 'unknown' })).status, 409);
  const err = await request(port, '/p/a/v1/error');
  assert.equal(err.status, 401); assert.equal(err.text.length, 9000);
  assert.equal((await request(port, '/p/unknown/v1/responses', input)).status, 404);
  const state = await rt.call('tools.status');
  assert.equal(state.config.providers.find((provider) => provider.id === 'a').apiKeys[0].value, 'a-one');
  assert.ok(!JSON.stringify(state.stats.runtimeLogs || []).includes('a-one'));
  assert.ok(!JSON.stringify(state.stats.recent).includes('a-one'));
  await rt.call('tools.config', { providers: state.config.providers, defaultProviderId: 'b' });
  assert.equal(JSON.parse((await request(port, '/v1/responses', input)).text).key, 'b-one');
  await assert.rejects(rt.call('ui.test', { providerId: 'a', apiType: 'responses', model: 'test' }), /ui\.test/);
  const models = await rt.call('ui.probeModels', { providerId: 'a', refresh: true });
  assert.deepEqual(models.models, ['other-model', 'test']);
  assert.equal('keys' in models, false);
  assert.equal('keyIds' in models, false);
  assert.equal(new Set(modelRequests.slice(-2).map((entry) => entry.headers.authorization)).size, 2);
  const beforePlan = seen.length;
  const responsePlan = await rt.call('ui.probePlan', { providerId: 'a', apiType: 'responses', model: 'test', items: ['connectivity', 'nonStream', 'stream'] });
  assert.equal(seen.length, beforePlan);
  assert.equal(responsePlan.summary.providerId, 'a');
  assert.equal(JSON.stringify(responsePlan).includes('a-one'), false);
  assert.equal(JSON.stringify(responsePlan).includes('a-two'), false);
  assert.equal('keyLabel' in responsePlan.summary, false);
  assert.equal(responsePlan.summary.model, 'test');
  assert.equal(responsePlan.summary.apiType, 'responses');
  const responseProbeStart = seen.length;
  const responseRun = await rt.call('ui.probeRun', { planId: responsePlan.planId, confirmed: true });
  assert.ok(seen.slice(responseProbeStart).every((entry) => entry.headers.authorization === 'Bearer a-one'));
  const responseNonStream = seen.find((entry) => entry.url === '/v1/responses' && entry.body?.input === 'Reply with the single word: pong');
  assert.ok(responseNonStream);
  assert.equal(responseNonStream.body.model, 'test');
  assert.ok(['Bearer a-one', 'Bearer a-two'].includes(responseNonStream.headers.authorization));
  assert.equal(responseNonStream.body.stream, false);
  assert.ok(responseRun.results.find((result) => result.id === 'nonStream' && result.status === 'passed' && result.kind === 'ok'));
  assert.ok(responseRun.results.find((result) => result.id === 'stream' && result.status === 'passed'));
  const chatPlan = await rt.call('ui.probePlan', { providerId: 'b', apiType: 'chat', model: 'test', items: ['connectivity', 'nonStream', 'stream'] });
  assert.equal(chatPlan.summary.providerId, 'b');
  assert.equal(chatPlan.summary.model, 'test');
  assert.equal(chatPlan.summary.apiType, 'chat');
  const chatRun = await rt.call('ui.probeRun', { planId: chatPlan.planId, confirmed: true });
  const chatNonStream = seen.find((entry) => entry.url === '/v1/chat/completions' && entry.body?.messages?.[0]?.content === 'Reply with the single word: pong');
  assert.ok(chatNonStream);
  assert.equal(chatNonStream.body.model, 'test');
  assert.equal(chatNonStream.body.stream, false);
  assert.ok(chatRun.results.find((result) => result.id === 'nonStream' && result.status === 'passed' && result.kind === 'ok'));
  assert.ok(chatRun.results.find((result) => result.id === 'stream' && result.status === 'passed'));
  assert.equal(rt.unsolicited.length, 0);
});

test('HTTP 聚合模型接口、按模型选密钥与失败密钥隔离', async (t) => {
  const received = [];
  const upstream = await listen(async (req, res) => {
    const key = req.headers.authorization;
    if (req.url === '/v1/models') {
      if (key === 'Bearer broken') { res.writeHead(401); return res.end('{}'); }
      return res.end(JSON.stringify({ data: (key === 'Bearer alpha-key' ? ['alpha', 'shared'] : ['beta', 'shared']).map(id => ({ id })) }));
    }
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks));
    received.push({ key, model: body.model });
    res.end(JSON.stringify({ id: 'resp_' + received.length, object: 'response' }));
  });
  t.after(() => upstream.close());
  const port = await freePort();
  const rt = runtime({ port, autoStart: false, providers: [provider('union', 'http://127.0.0.1:' + upstream.address().port, ['alpha-key', 'beta-key', 'broken'])], defaultProviderId: 'union' });
  t.after(() => rt.close());
  await rt.call('tools.start');
  const catalog = await rt.call('ui.models', { providerId: 'union' });
  assert.equal(catalog.partial, true);
  assert.deepEqual(catalog.models.map(m => m.id), ['alpha', 'beta', 'shared']);
  const list = await request(port, '/p/union/v1/models');
  assert.equal(list.status, 200);
  assert.equal(list.headers['x-spoof-models-partial'], 'true');
  assert.deepEqual(JSON.parse(list.text).data.map(m => m.id), ['alpha', 'beta', 'shared']);
  for (const model of ['beta', 'alpha', 'shared', 'shared']) assert.equal((await request(port, '/v1/responses', { model, input: 'ping' })).status, 200);
  assert.deepEqual(received.map(r => r.key), ['Bearer beta-key', 'Bearer alpha-key', 'Bearer alpha-key', 'Bearer beta-key']);
  assert.equal((await request(port, '/v1/responses', { model: 'missing', input: 'ping' })).status, 503);
  assert.equal(received.length, 4);
});

test('未压缩与压缩炸弹请求均限制为 16 MiB，超限返回 413 且不转发', async (t) => {
  let forwarded = 0;
  const upstream = await listen(async (req, res) => {
    if (req.method === 'GET' && req.url.endsWith('/models')) { res.setHeader('content-type', 'application/json'); return res.end('{"data":[]}'); }
    forwarded++;
    for await (const _ of req) {}
    res.end('{}');
  });
  t.after(() => upstream.close());
  const port = await freePort();
  const rt = runtime({ port, autoStart: false, providers: [{
    ...provider('limit', 'http://127.0.0.1:' + upstream.address().port, ['fixture-key']),
    rewriteBody: true,
  }], defaultProviderId: 'limit' });
  t.after(() => rt.close());
  await rt.call('tools.start');
  const huge = Buffer.alloc(16 * 1024 * 1024 + 1, 0x20);
  const plain = await request(port, '/v1/responses', huge);
  assert.equal(plain.status, 413);
  const compressed = zlib.gzipSync(huge);
  const bomb = await request(port, '/v1/responses', compressed, { headers: { 'content-encoding': 'gzip' } });
  assert.equal(bomb.status, 413);
  assert.equal(forwarded, 0);
});

test('压缩 Responses 改写后移除编码头，本地鉴权不传上游', async (t) => {
  let got;
  const upstream = await listen(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    got = { headers: req.headers, body: JSON.parse(Buffer.concat(chunks)) };
    res.end('{}');
  });
  t.after(() => upstream.close());
  const port = await freePort();
  const rt = runtime({ port, autoStart: false, authEnabled: true, authMode: 'header', authHeader: 'x-local-auth', authToken: 'local-only', providers: [{ ...provider('a', 'http://127.0.0.1:' + upstream.address().port, ['upstream-only']), profile: 'codex', rewriteBody: true }], defaultProviderId: 'a' });
  t.after(() => rt.close());
  await rt.call('tools.start');
  assert.equal((await request(port, '/v1/responses', {})).status, 401);
  const result = await request(port, '/v1/responses', zlib.gzipSync(JSON.stringify({ model: 'test', input: 'hi', stream: false })), { headers: { 'content-encoding': 'gzip', 'x-local-auth': 'local-only' } });
  assert.equal(result.status, 200);
  assert.equal(got.headers['content-encoding'], undefined);
  assert.equal(got.headers['x-local-auth'], undefined);
  assert.equal(got.body.stream, true);
  assert.equal(got.body.store, false);
});

test('自启关闭遵守开关，运行时重建从保存配置恢复', async (t) => {
  const port = await freePort();
  const stored = { upstream: 'http://127.0.0.1:1', token: 'old-key', port, autoStart: false };
  const first = runtime(stored);
  t.after(() => first.close());
  await first.call('hooks.boot');
  assert.equal((await first.call('tools.status')).running, false);
  await first.call('tools.config', { autoStart: true });
  assert.equal((await first.call('tools.status')).port, port);
  const persisted = first.saved;
  await first.close();
  const second = runtime(persisted, { secretKey: first.secretKey });
  t.after(() => second.close());
  await second.call('hooks.boot');
  assert.equal((await second.call('tools.status')).port, port);
  await second.call('tools.stop');
  await second.call('hooks.boot');
  assert.equal((await second.call('tools.status')).running, false);
});

test('工作区切换期间配置暂不可读时恢复重读，不写默认值', async (t) => {
  const port = await freePort();
  const rt = runtime({ upstream: 'http://127.0.0.1:1', token: 'retained', port, autoStart: true }, { failReads: 1 });
  t.after(() => rt.close());
  const boot = await rt.call('hooks.boot');
  if (!boot.ok) await rt.call('hooks.boot');
  assert.equal((await rt.call('tools.status')).running, true);
  assert.equal(rt.reads, 3, '两次配置恢复读取 + 一次迁移写后校验');
  assert.equal(rt.writes, 1, '旧明文首次读取后自动迁移为密文');
});

test('端口占用不漂移，释放后生命周期钩子可恢复', async (t) => {
  const blocker = await listen((_q, s) => s.end('occupied'));
  const port = blocker.address().port;
  t.after(() => blocker.close());
  const rt = runtime({ upstream: 'http://127.0.0.1:1', port, autoStart: true });
  t.after(() => rt.close());
  const boot = await rt.call('hooks.boot');
  assert.equal(boot.ok, false);
  assert.equal((await rt.call('tools.status')).port, null);
  assert.equal(rt.writes, 0);
  await new Promise((resolve) => blocker.close(resolve));
  await rt.call('hooks.boot');
  assert.equal((await rt.call('tools.status')).port, port);
});

test('无需打开页面或触发钩子，定时恢复会重新读取配置并启动', async (t) => {
  const port = await freePort();
  const rt = runtime({ upstream: 'http://127.0.0.1:1', port, autoStart: true }, { failReads: 1 });
  t.after(() => rt.close());
  await new Promise((resolve) => setTimeout(resolve, 6000));
  assert.equal((await request(port, '/__spoof/health')).status, 200);
  assert.equal(rt.reads, 2);
  assert.equal(rt.writes, 0);
});

test('页面运行开关可启停，并发点击合并且手动停止后不自动重启', async (t) => {
  const port = await freePort();
  const rt = runtime({ upstream: 'http://127.0.0.1:1', port, autoStart: false });
  t.after(() => rt.close());
  const results = await Promise.all([rt.call('ui.toggle'), rt.call('ui.toggle')]);
  assert.ok(results.every(r => r.running && r.message.includes('启动')));
  assert.equal((await request(port, '/__spoof/health')).status, 200);
  await rt.call('tools.config', { autoStart: true });
  assert.equal((await rt.call('ui.toggle')).running, false);
  await rt.call('hooks.boot');
  assert.equal((await rt.call('tools.status')).running, false);
  assert.equal((await rt.call('ui.toggle')).running, true);
});

test('首次安装配置缺失且宿主返回 not a file 时可加载并首次保存', async (t) => {
  const rt = runtime(null, { notFile: true });
  t.after(() => rt.close());
  const initial = await rt.call('ui.getState');
  assert.equal(initial.running, false);
  assert.equal(initial.config.providers.length, 1);
  assert.equal(rt.writes, 0);
  await rt.call('ui.saveConfig', { upstream: 'http://127.0.0.1:1', token: 'fixture-key' });
  assert.equal(isEncryptedSecret(rt.saved.providers[0].apiKeys[0].value), true);
  assert.equal((await rt.call('ui.getState')).config.providers[0].apiKeys[0].value, 'fixture-key');
});

test('配置路径为目录或无法检查状态时保持报错且不写入', async (t) => {
  for (const options of [{ directory: true }, { notFile: true, failStat: true }]) {
    const rt = runtime(null, options);
    t.after(() => rt.close());
    await assert.rejects(rt.call('ui.getState'), /not a file|permission denied/);
    assert.equal(rt.writes, 0);
  }
});

for (const [label, rawContent] of [
  ['含 NOT_FOUND 的损坏 JSON', '{"x": NOT_FOUND}'],
  ['普通损坏 JSON', '{"x":'],
  ['空文件', ''],
  ['纯空白文件', '   \n'],
  ['JSON null', 'null'],
  ['JSON 数组', '[]'],
  ['JSON 字符串', '"value"'],
  ['providers 为对象', '{"providers":{"saved":"data"}}'],
  ['providers 为 null', '{"providers":null}'],
  ['providers 为字符串', '{"providers":"invalid"}'],
]) {
  test('拒绝异常配置且禁止保存或启动覆盖：' + label, async (t) => {
    const rt = runtime(null, { rawContent });
    t.after(() => rt.close());
    await assert.rejects(rt.call('ui.getState'), /配置/);
    await assert.rejects(rt.call('ui.saveConfig', { upstream: 'http://127.0.0.1:1' }), /配置/);
    await assert.rejects(rt.call('tools.start'), /配置/);
    assert.equal(rt.writes, 0);
  });
}

test('文件读取错误声称不存在但 stat 确认存在时禁止覆盖', async (t) => {
  const rt = runtime({ upstream: 'http://127.0.0.1:1', token: 'fixture-preserved' }, {
    readError: { code: 'FILE_NOT_FOUND', message: 'not found' },
  });
  t.after(() => rt.close());
  await assert.rejects(rt.call('ui.getState'), /not found/);
  await assert.rejects(rt.call('ui.saveConfig', { autoStart: false }), /not found/);
  assert.equal(rt.writes, 0);
  assert.equal(rt.saved.token, 'fixture-preserved');
});

test('首次运行普通缺失错误可初始化且未保存前不写盘', async (t) => {
  const rt = runtime(null);
  t.after(() => rt.close());
  assert.equal((await rt.call('ui.getState')).config.providers.length, 1);
  assert.equal(rt.writes, 0);
});

test('旧版配置可迁移，显式空供应商列表保持为空', async (t) => {
  for (const [rawContent, count] of [
    ['{"upstream":"http://127.0.0.1:1","token":"fixture-legacy"}', 1],
    ['{"providers":[],"defaultProviderId":""}', 0],
    ['{}', 1],
  ]) {
    const rt = runtime(null, { rawContent });
    t.after(() => rt.close());
    assert.equal((await rt.call('ui.getState')).config.providers.length, count);
    assert.equal(rt.writes, rawContent.includes('fixture-legacy') ? 1 : 0);
  }
});

test('固定数据目录真实落盘，进程退出和工作区切换后恢复同一配置', async (t) => {
  const fs = require('node:fs/promises');
  const os = require('node:os');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'spoof-persistence-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const first = runtime(null, { dataDir: directory });
  t.after(() => first.close());
  const port = await freePort();
  await first.call('ui.saveConfig', {
    providers: [provider('saved', 'http://127.0.0.1:1', ['fixture-persisted-key'])],
    defaultProviderId: 'saved', port, autoStart: true,
  });
  assert.equal(first.writes, 0);
  const disk = JSON.parse(await fs.readFile(path.join(directory, 'config.json'), 'utf8'));
  assert.equal(isEncryptedSecret(disk.providers[0].apiKeys[0].value), true);
  assert.equal(JSON.stringify(disk).includes('fixture-persisted-key'), false);
  await first.close();
  const second = runtime(null, { dataDir: directory, cwd: directory });
  t.after(() => second.close());
  await second.call('hooks.boot');
  const state = await second.call('ui.getState');
  assert.equal(state.config.providers[0].id, 'saved');
  assert.equal(state.config.providers[0].upstream, 'http://127.0.0.1:1');
  assert.equal(state.running, true);
  assert.equal(state.port, port);
  assert.equal(second.reads, 0);
  await second.call('ui.saveConfig', { autoStart: false });
  const backup = JSON.parse(await fs.readFile(path.join(directory, 'config.json.bak'), 'utf8'));
  assert.equal(backup.autoStart, true);
  assert.equal(isEncryptedSecret(backup.providers[0].apiKeys[0].value), true);
  assert.equal(JSON.stringify(backup).includes('fixture-persisted-key'), false);
  assert.equal((await fs.stat(path.join(directory, 'config.json'))).mode & 0o777, 0o600);
  await second.close();
});

test('未配置上游时点击启动不会把空配置写入磁盘', async (t) => {
  const rt = runtime(null);
  t.after(() => rt.close());
  await assert.rejects(rt.call('ui.start'), /上游地址/);
  assert.equal(rt.writes, 0);
});

test('取消 HTTP 代理 CONNECT 阶段的探测后关闭 socket 且不再发起请求', async (t) => {
  let connectCount = 0;
  const sockets = new Set();
  let resolveClosed;
  let resolveConnect;
  const closed = new Promise((resolve) => { resolveClosed = resolve; });
  const firstConnect = new Promise((resolve) => { resolveConnect = resolve; });
  const proxy = await listen(() => {});
  proxy.on('connect', (_req, socket) => {
    connectCount++;
    resolveConnect();
    sockets.add(socket);
    socket.once('end', () => { resolveClosed(); socket.destroy(); });
    socket.once('close', () => { sockets.delete(socket); });
  });
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => proxy.close(resolve));
  });
  const rt = runtime({
    host: '127.0.0.1',
    autoStart: false,
    providers: [{ ...provider('cancel', 'https://localhost/v1', ['local-fixture-secret']), proxy: 'http://127.0.0.1:' + proxy.address().port }],
    defaultProviderId: 'cancel',
  });
  t.after(() => rt.close());
  const plan = await rt.call('ui.probePlan', { providerId: 'cancel', apiType: 'responses', model: 'local-model', items: ['connectivity', 'nonStream', 'stream'] });
  const runPromise = rt.call('ui.probeRun', { planId: plan.planId, confirmed: true });
  let connectTimer;
  try {
    await Promise.race([
      firstConnect,
      new Promise((_, reject) => { connectTimer = setTimeout(() => reject(new Error('CONNECT was not received')), 1000); }),
    ]);
  } finally {
    clearTimeout(connectTimer);
  }
  const cancellation = await rt.call('ui.probeCancel', { planId: plan.planId });
  assert.equal(cancellation.cancelled, true);
  let runTimer;
  let run;
  try {
    run = await Promise.race([
      runPromise,
      new Promise((_, reject) => { runTimer = setTimeout(() => reject(new Error('cancelled probe did not resolve within 1 second')), 1000); }),
    ]);
  } finally { clearTimeout(runTimer); }
  assert.deepEqual(run.results.filter((item) => ['connectivity', 'nonStream', 'stream'].includes(item.id)).map(({ id, status, kind }) => ({ id, status, kind })), [
    { id: 'connectivity', status: 'undetermined', kind: 'abort_error' },
    { id: 'nonStream', status: 'undetermined', kind: 'abort_error' },
    { id: 'stream', status: 'undetermined', kind: 'abort_error' },
  ]);
  const serialized = JSON.stringify(run);
  assert.ok(!serialized.includes('localhost'));
  assert.ok(!serialized.includes('local-fixture-secret'));
  let socketTimer;
  try {
    await Promise.race([closed, new Promise((_, reject) => { socketTimer = setTimeout(() => reject(new Error('proxy CONNECT socket did not receive cancellation')), 1000); })]);
  } finally { clearTimeout(socketTimer); }
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(connectCount, 1);
});

test('保存失败不会替换内存配置', async (t) => {
  const rt = runtime({ upstream: 'http://127.0.0.1:1', autoStart: false }, { failWrites: true });
  t.after(() => rt.close());
  await assert.rejects(rt.call('tools.config', { autoStart: true }), /write failed/);
  const state = await rt.call('tools.status');
  assert.equal(state.config.autoStart, false);
  assert.equal(state.running, false);
});

test('Responses 非流式请求遇 stream_required 自动升级流式并聚合 JSON', { timeout: 30000 }, async (t) => {
  const attempts = [];
  const completed = {
    id: 'resp_stream_only', object: 'response', status: 'completed', model: 'stream-only-model', output_text: 'pong',
    output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'pong' }] }],
    usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 },
  };
  const sse = `event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"pong"}\n\nevent: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response: completed })}\n\n`;
  const upstream = await listen(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    attempts.push(body);
    if (body.stream !== true) {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { code: 'stream_required', message: 'This site only accepts streaming requests; please set "stream": true.' } }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(sse.slice(0, 31));
    res.end(sse.slice(31));
  });
  t.after(() => upstream.close());
  const port = await freePort();
  const rt = runtime({ port, providers: [provider('stream', 'http://127.0.0.1:' + upstream.address().port + '/v1', ['stream-key'])], defaultProviderId: 'stream', autoStart: false });
  t.after(() => rt.close());
  await rt.call('tools.start');
  const response = await request(port, '/v1/responses', { model: 'gpt-6.1-sol', input: 'hi', stream: false });
  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /application\/json/);
  const parsed = JSON.parse(response.text);
  assert.equal(parsed.status, 'completed');
  assert.equal(parsed.output[0].content[0].text, 'pong');
  assert.equal(parsed.model, 'stream-only-model');
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].stream, false);
  assert.equal(attempts[1].stream, true);
});

test('单入口模型列表按供应商名命名并按模型自动路由', { timeout: 30000 }, async (t) => {
  const seen = [];
  const upstream = await listen(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    const group = req.url.startsWith('/a/') ? 'a' : 'b';
    if (req.method === 'GET' && req.url.endsWith('/v1/models')) {
      const models = group === 'a' ? ['alpha-only', 'shared'] : ['beta-only', 'shared'];
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: models.map((id) => ({ id })) }));
    }
    seen.push({ group, url: req.url, body });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'resp_' + group, object: 'response', status: 'completed', model: body.model,
      output: [{ type: 'message', content: [{ type: 'output_text', text: group }] }],
    }));
  });
  t.after(() => upstream.close());
  const port = await freePort();
  const root = 'http://127.0.0.1:' + upstream.address().port;
  const a = { ...provider('a', root + '/a/v1', ['a-key']), name: 'Alpha' };
  const b = { ...provider('b', root + '/b/v1', ['b-key']), name: 'Beta' };
  const rt = runtime({ port, providers: [a, b], defaultProviderId: 'a', autoStart: false });
  t.after(() => rt.close());
  await rt.call('tools.start');

  const listed = await request(port, '/v1/models');
  assert.equal(listed.status, 200);
  assert.deepEqual(JSON.parse(listed.text).data.map((item) => item.id), [
    'Alpha/alpha-only', 'Alpha/shared', 'Beta/beta-only', 'Beta/shared',
  ]);
  const synced = await rt.call('ui.syncHostModels', {});
  assert.equal(synced.total, 4);
  assert.equal(synced.added, 4);
  assert.equal(synced.ok, true);
  const syncedAgain = await rt.call('ui.syncHostModels', {});
  assert.equal(syncedAgain.added, 0);
  assert.equal((await request(port, '/p/a/v1/models')).status, 200);

  const beta = await request(port, '/v1/responses', { model: 'Beta/beta-only', input: 'hi', stream: false });
  assert.equal(beta.status, 200);
  assert.equal(JSON.parse(beta.text).output[0].content[0].text, 'b');
  assert.equal(seen.at(-1).group, 'b');
  assert.equal(seen.at(-1).body.model, 'beta-only');

  const unique = await request(port, '/v1/responses', { model: 'beta-only', input: 'hi', stream: false });
  assert.equal(unique.status, 200);
  assert.equal(seen.at(-1).group, 'b');

  const alpha = await request(port, '/v1/responses', { model: 'Alpha/alpha-only', input: 'hi', stream: false });
  assert.equal(alpha.status, 200);
  assert.equal(seen.at(-1).group, 'a');
  assert.equal(seen.at(-1).body.model, 'alpha-only');
});

test('单个供应商模型目录失败时同步结果显示具体供应商', { timeout: 30000 }, async (t) => {
  const upstream = await listen(async (req, res) => {
    for await (const _ of req) {}
    if (req.url.startsWith('/bad/')) {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ code: 'USER_INACTIVE', message: 'User account is not active' }));
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'good-model' }] }));
  });
  t.after(() => upstream.close());
  const port = await freePort();
  const root = 'http://127.0.0.1:' + upstream.address().port;
  const good = { ...provider('good', root + '/good/v1', ['good-key']), name: '可用站' };
  const bad = { ...provider('bad', root + '/bad/v1', ['bad-key']), name: '未激活站' };
  const rt = runtime({ port, providers: [good, bad], defaultProviderId: 'good', autoStart: false });
  t.after(() => rt.close());
  await rt.call('tools.start');
  const listed = await request(port, '/v1/models');
  assert.equal(listed.status, 200);
  assert.equal(listed.headers['x-spoof-models-partial'], 'true');
  assert.deepEqual(JSON.parse(listed.text).data.map((item) => item.id), ['可用站/good-model']);
  const synced = await rt.call('ui.syncHostModels', {});
  assert.equal(synced.ok, false);
  assert.equal(synced.failures.length, 1);
  assert.equal(synced.failures[0].providerName, '未激活站');
  assert.match(synced.failures[0].error, /401|失败/);
});

test('多密钥上游 403 时自动切换到可用密钥', { timeout: 30000 }, async (t) => {
  const crypto = require('node:crypto');
  const attempts = [];
  const upstream = await listen(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (req.method === 'GET' && req.url.endsWith('/v1/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'billing-model' }] }));
    }
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const key = req.headers.authorization;
    attempts.push({ key, model: body.model });
    if (key === 'Bearer bad-key') {
      res.writeHead(403, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'insufficient dedicated balance for this group', type: 'billing_error' } }));
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'resp_good_key', object: 'response', status: 'completed', model: body.model,
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'good-key-ok' }] }],
    }));
  });
  t.after(() => upstream.close());
  let sessionId = '';
  for (let index = 0; index < 100; index++) {
    const candidate = 'billing-session-' + index;
    if (crypto.createHash('sha256').update(candidate).digest().readUInt32BE(0) % 2 === 0) { sessionId = candidate; break; }
  }
  assert.ok(sessionId);
  const port = await freePort();
  const rt = runtime({
    port,
    providers: [provider('billing', 'http://127.0.0.1:' + upstream.address().port + '/v1', ['bad-key', 'good-key'])],
    defaultProviderId: 'billing',
    autoStart: false,
  });
  t.after(() => rt.close());
  await rt.call('tools.start');
  const response = await request(port, '/v1/responses', { model: 'billing-model', input: 'hi', stream: false }, { headers: { 'session-id': sessionId } });
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(response.text).output[0].content[0].text, 'good-key-ok');
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].key, 'Bearer bad-key');
  assert.equal(attempts[1].key, 'Bearer good-key');
});
