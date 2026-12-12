'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');

async function listen(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

function runtime(upstreamPort, sessions = {}) {
  const child = spawn(process.execPath, [path.join(__dirname, '../dist/main.js')], {
    cwd: '/', env: process.env, stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.on('error', () => {});
  const files = new Map([
    ['data://config.json', JSON.stringify({
      port: 0, autoStart: false, compactEnabled: true, nativeCompactInterval: 10,
      defaultProviderId: 'a',
      providers: [{
        id: 'a', upstream: `http://127.0.0.1:${upstreamPort}`, apiType: 'chat',
        nativeCompact: true, continueInNewSession: false, proxyCompact: false,
        apiKeys: [{ id: 'key', value: 'secret' }],
      }],
    })],
    ['data://runtime-compaction.json', JSON.stringify({ version: 1, sessions, processedRuns: [], roundFloors: {} })],
  ]);
  const pending = new Map();
  let seq = 0;
  const send = (message) => {
    if (!child.stdin.writable) return;
    try { child.stdin.write(JSON.stringify(message) + '\n'); } catch (_) {}
  };
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method === 'plugin.event') return;
    if (message.method === 'host.fs.stat') return send({ id: message.id, result: { exists: files.has(message.params.path), isDir: false } });
    if (message.method === 'host.fs.read') {
      return send(files.has(message.params.path)
        ? { id: message.id, result: { content: files.get(message.params.path) } }
        : { id: message.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } });
    }
    if (message.method === 'host.fs.write') {
      files.set(message.params.path, message.params.content);
      return send({ id: message.id, result: {} });
    }
    if (message.method?.startsWith('host.overlay.')) return send({ id: message.id, result: { ok: true } });
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    if (message.error) item.reject(new Error(message.error.message));
    else item.resolve(message.result);
  });
  return {
    files,
    call(handler, args = {}, method = 'ui.invoke') {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        send({ jsonrpc: '2.0', id, method, params: { handler, args } });
      });
    },
    saved() { return JSON.parse(files.get('data://runtime-compaction.json')); },
    stop() { if (child.exitCode === null) child.kill('SIGTERM'); },
  };
}

async function freePort() {
  const server = await listen((_req, res) => res.end());
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function post(port, headers = {}) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify({ model: 'model-final', messages: [] }));
    const req = http.request({
      hostname: '127.0.0.1', port, path: '/v1/chat/completions', method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': body.length, ...headers },
    }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function setup(t, sessions, upstreamHandler, overlaySessionId) {
  const upstream = await listen(upstreamHandler || ((req, res) => {
    req.resume();
    req.on('end', () => { res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); });
  }));
  const rt = runtime(upstream.address().port, sessions);
  const port = await freePort();
  const config = JSON.parse(rt.files.get('data://config.json'));
  config.port = port;
  rt.files.set('data://config.json', JSON.stringify(config));
  t.after(async () => {
    rt.stop();
    await new Promise((resolve) => upstream.close(resolve));
  });
  await rt.call('hooks.boot', overlaySessionId ? { sessionId: overlaySessionId } : {}, 'hook.invoke');
  await rt.call('ui.start');
  return { rt, port };
}

test('无会话头且唯一活跃会话时登记模型', { timeout: 15000 }, async (t) => {
  const now = Date.now();
  const { rt, port } = await setup(t, { active: { rounds: 1, lastActiveAt: now } }, null, 'active');
  assert.equal(await post(port), 200);
  assert.equal(rt.saved().sessions.active.providerId, 'a');
  assert.equal(rt.saved().sessions.active.modelId, 'model-final');
});

test('无会话头且无活跃会话时不登记，并给出具体禁用原因', { timeout: 15000 }, async (t) => {
  const stale = Date.now() - 121000;
  const { rt, port } = await setup(t, { stale: { rounds: 1, lastActiveAt: stale } }, null, 'stale');
  assert.equal(await post(port), 200);
  assert.equal(rt.saved().sessions.stale.providerId, undefined);
  const state = await rt.call('ui.getState', { sessionId: 'stale' });
  assert.equal(state.sessionModel, null);
  assert.equal(state.compaction.detail, '未取得会话模型登记（请求未带会话头且无唯一活跃会话）');
});

test('无会话头且多会话活跃时不登记', { timeout: 15000 }, async (t) => {
  const now = Date.now();
  const sessions = {
    first: { rounds: 1, lastActiveAt: now },
    second: { rounds: 1, lastActiveAt: now + 1 },
  };
  // 避免未来时间守卫干扰，让两个会话都在当前时刻之前活跃。
  sessions.second.lastActiveAt = now;
  const { rt, port } = await setup(t, sessions, null, 'first');
  assert.equal(await post(port), 200);
  assert.equal(rt.saved().sessions.first.providerId, undefined);
  assert.equal(rt.saved().sessions.second.providerId, undefined);
});

test('扩展会话头仍按请求明确指定的会话登记', { timeout: 15000 }, async (t) => {
  const { rt, port } = await setup(t, {});
  assert.equal(await post(port, { 'x-conversation-id': 'header-session' }), 200);
  assert.equal(rt.saved().sessions['header-session'].providerId, 'a');
  assert.equal(rt.saved().sessions['header-session'].modelId, 'model-final');
});

test('上游 502 后客户端重试最终成功时登记模型', { timeout: 15000 }, async (t) => {
  let attempts = 0;
  const { rt, port } = await setup(t, {}, (req, res) => {
    req.resume();
    req.on('end', () => {
      attempts++;
      res.setHeader('content-type', 'application/json');
      res.statusCode = attempts === 1 ? 502 : 200;
      res.end('{"ok":true}');
    });
  });
  const headers = { 'x-client-session-id': 'retry-session' };
  assert.equal(await post(port, headers), 502);
  assert.equal(rt.saved().sessions['retry-session'], undefined);
  assert.equal(await post(port, headers), 200);
  assert.equal(rt.saved().sessions['retry-session'].providerId, 'a');
  assert.equal(rt.saved().sessions['retry-session'].modelId, 'model-final');
});
