'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function runtime(stored) {
  const child = spawn(process.execPath, [path.join(__dirname, '../dist/main.js')], { cwd: '/', env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.on('error', () => {}); // 忽略异步 EPIPE：子进程退出后写入失败经 error 事件异步送达
  const send = (msg) => {
    if (!child.stdin.writable) return; // 子进程已退出：忽略迟到的宿主回包，避免 EPIPE 抖动
    try { child.stdin.write(JSON.stringify(msg) + '\n'); } catch (_) {}
  };
  const pending = new Map();
  const files = new Map([['data://config.json', JSON.stringify(stored)]]);
  const lines = readline.createInterface({ input: child.stdout });
  let seq = 0;
  lines.on('line', (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.method === 'host.fs.stat') return send({ id: msg.id, result: { exists: files.has(msg.params.path), isDir: false } });
    if (msg.method === 'host.fs.read') return send(files.has(msg.params.path) ? { id: msg.id, result: { content: files.get(msg.params.path) } } : { id: msg.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } });
    if (msg.method === 'host.fs.write') { files.set(msg.params.path, msg.params.content); return send({ id: msg.id, result: {} }); }
    if (msg.method === 'plugin.event') return;
    const item = pending.get(msg.id);
    if (!item) return;
    pending.delete(msg.id);
    if (msg.error) item.reject(new Error(msg.error.message)); else item.resolve(msg.result);
  });
  return {
    files,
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

function post(port, providerId, sessionId, model) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify({ model, messages: [] }));
    const req = http.request({ hostname: '127.0.0.1', port, path: `/p/${providerId}/v1/chat/completions`, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': body.length, 'x-aicode-session-id': sessionId } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('模型状态按 session 隔离、同会话更新，未识别会话返回 null', { timeout: 20000 }, async (t) => {
  const upstream = await listen((req, res) => {
    req.resume();
    req.on('end', () => { res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); });
  });
  const portServer = await listen((_req, res) => res.end());
  const port = portServer.address().port;
  await new Promise((resolve) => portServer.close(resolve));
  const rt = runtime({
    port, autoStart: false, compactEnabled: true, nativeCompactInterval: 42,
    defaultProviderId: 'a',
    providers: [
      { id: 'a', upstream: `http://127.0.0.1:${upstream.address().port}`, apiType: 'chat', compactEnabled: false, proxyCompact: true,
        nativeCompact: true, continueInNewSession: false, apiKeys: [{ id: 'ka', value: 'secret-a' }] },
      { id: 'b', upstream: `http://127.0.0.1:${upstream.address().port}`, apiType: 'chat', compactEnabled: true, proxyCompact: false,
        nativeCompact: false, continueInNewSession: true, apiKeys: [{ id: 'kb', value: 'secret-b' }] },
    ],
  });
  t.after(async () => { rt.stop(); await new Promise((resolve) => upstream.close(resolve)); });
  await rt.call('ui.start');

  assert.equal(await post(port, 'a', 'session-a', 'model-one'), 200);
  assert.equal(await post(port, 'b', 'session-b', 'model-two'), 200);
  const firstState = await rt.call('ui.getState', { sessionId: 'session-a' });
  const secondState = await rt.call('ui.getState', { sessionId: 'session-b' });
  assert.deepEqual(firstState.sessionModel, {
    providerId: 'a', modelId: 'model-one', nativeCompact: true,
    continueInNewSession: false, proxyCompact: true,
  });
  assert.deepEqual(secondState.sessionModel, {
    providerId: 'b', modelId: 'model-two', nativeCompact: false,
    continueInNewSession: true, proxyCompact: false,
  });
  assert.equal(firstState.config.providers.find((provider) => provider.id === 'a').apiKeys[0].value, 'secret-a');
  assert.equal(secondState.config.providers.find((provider) => provider.id === 'b').apiKeys[0].value, 'secret-b');
  assert.doesNotMatch(JSON.stringify([firstState.runtimeLogs, firstState.stats, firstState.telemetry, secondState.runtimeLogs, secondState.stats, secondState.telemetry]), /secret-[ab]/);
  assert.equal((await rt.call('ui.getState', { sessionId: 'unknown' })).sessionModel, null);

  assert.equal(await post(port, 'a', 'session-a', 'model-three'), 200);
  const updatedState = await rt.call('ui.getState', { sessionId: 'session-a' });
  assert.deepEqual(updatedState.sessionModel, {
    providerId: 'a', modelId: 'model-three', nativeCompact: true,
    continueInNewSession: false, proxyCompact: true,
  });
  const saved = JSON.parse(rt.files.get('data://runtime-compaction.json'));
  assert.equal(saved.sessions['session-a'].modelId, 'model-three');
  assert.equal(saved.sessions['session-b'].modelId, 'model-two');
});
