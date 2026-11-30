'use strict';
// 1.2.29 审计修复的行为测试：长历史缓存注入、幂等重试、客户端断连取消、摘要协议路由。
// 所有上游均为本地 127.0.0.1 模拟服务，密钥只用固定假值。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const readline = require('node:readline');
const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');

const MAIN = path.join(__dirname, '../dist/main.js');

async function listen(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

async function freePort() {
  const server = await listen();
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function loadRetryWrapper() {
  const source = fs.readFileSync(MAIN, 'utf8');
  const start = source.indexOf('function isDeadSocket');
  const end = source.indexOf('const send = (msg)');
  assert.ok(start >= 0 && end > start, '应能定位重试封装源码');
  const requests = [];
  const https = {
    request(opts, onResponse) {
      const req = new EventEmitter();
      req.opts = opts;
      req.onResponse = onResponse;
      req.timeouts = [];
      req.writes = 0;
      req.destroyed = false;
      req.setTimeout = (ms) => { req.timeouts.push(ms); };
      req.write = () => { req.writes++; };
      req.end = () => { req.ended = true; };
      req.destroy = () => { req.destroyed = true; };
      requests.push(req);
      return req;
    },
  };
  const sandbox = { https, keepAliveAgent: { freeSockets: {}, sockets: {} }, console };
  vm.createContext(sandbox);
  const exported = vm.runInContext(source.slice(start, end) + '\n;({ httpsRequestFresh })', sandbox);
  return { httpsRequestFresh: exported.httpsRequestFresh, requests };
}

function startRuntime(dataDir) {
  const env = { ...process.env, AICODE_DATA_DIR: dataDir };
  const child = spawn(process.execPath, [MAIN], { cwd: '/', env, stdio: ['pipe', 'pipe', 'pipe'] });
  let seq = 0;
  const pending = new Map();
  const lines = readline.createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch (_) { return; }
    const item = pending.get(msg.id);
    if (!item) return;
    pending.delete(msg.id);
    clearTimeout(item.timer);
    if (msg.error) item.reject(new Error(msg.error.message));
    else item.resolve(msg.result);
  });
  return {
    child,
    call(handler, args = {}) {
      return new Promise((resolve, reject) => {
        const id = ++seq;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error('RPC timeout: ' + handler)); }, 15000);
        pending.set(id, { resolve, reject, timer });
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'ui.invoke', params: { handler, args } }) + '\n');
      });
    },
    close() {
      if (child.exitCode !== null) return;
      child.stdin.end();
      setTimeout(() => child.kill(), 1500).unref();
    },
  };
}

function post(port, url, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: url, method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

function configFor(port, upstream, extra = {}) {
  return {
    port, host: '127.0.0.1', autoStart: true, authEnabled: false, defaultProviderId: 'a',
    compactEnabled: true, compactAutoSummary: true, compactMaxTurns: 20, compactKeepTail: 15, compactHandoff: '',
    providers: [{ id: 'a', name: 'a', upstream, apiType: 'responses', apiKeys: [{ id: 'k', value: 'fixture-key' }], profile: 'codex', tokenMode: 'bearer', extraHeaders: {}, stripStainless: true, rewriteBody: false, proxy: '', compactEnabled: true }],
    ...extra,
  };
}

async function waitFor(fn, timeoutMs = 20000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return null;
}

test('POST 遇到连接重置不重发，GET 重发且新请求重新绑定超时', async () => {
  const { httpsRequestFresh, requests } = loadRetryWrapper();
  const reset = () => Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });

  let postError = null;
  const postWrapper = httpsRequestFresh({ method: 'POST' }, () => {}, (error) => { postError = error; }, Buffer.from('{}'));
  postWrapper.setTimeout(1000, () => {});
  requests[0].emit('error', reset());
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 1, 'POST 不应自动重发');
  assert.equal(postError?.code, 'ECONNRESET');
  assert.deepEqual(requests[0].timeouts, [1000]);

  let getError = null;
  const getWrapper = httpsRequestFresh({ method: 'GET' }, () => {}, (error) => { getError = error; }, null);
  getWrapper.setTimeout(2500, () => {});
  requests[1].emit('error', reset());
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 3, 'GET 应重发一次');
  assert.equal(getError, null);
  assert.deepEqual(requests[2].timeouts, [2500], '重试后的请求必须重新绑定超时');
});


test('客户端在上游响应头到达前断开时取消上游请求', { timeout: 30000 }, async (t) => {
  let upstreamClosed = false;
  let gotRequest = false;
  const upstream = await listen((req, res) => {
    // req 的 close 在请求体读完时也会触发，不能用来证明连接被取消；用 socket 关闭判断。
    req.socket.on('close', () => { upstreamClosed = true; });
    res.on('close', () => { if (!res.writableEnded) upstreamClosed = true; });
    req.on('data', () => {});
    req.on('end', () => { gotRequest = true; });
  });
  t.after(() => { upstream.closeAllConnections(); upstream.close(); });

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spoof-audit-abort-'));
  const port = await freePort();
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify(configFor(port, 'http://127.0.0.1:' + upstream.address().port)));
  const rt = startRuntime(dataDir);
  t.after(() => rt.close());
  await rt.call('ui.start');

  const body = Buffer.from(JSON.stringify({ model: 'fixture-model', input: [{ role: 'user', content: '你好' }], stream: false }));
  const client = http.request({ hostname: '127.0.0.1', port, path: '/v1/responses', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(body.length) } });
  client.on('error', () => {});
  client.end(body);

  assert.ok(await waitFor(() => gotRequest, 10000, 50), '上游应收到请求');
  client.destroy();
  const closed = await waitFor(() => upstreamClosed, 5000, 50);
  assert.equal(closed, true, '客户端断开后上游请求应被取消');

  const state = await rt.call('ui.getState');
  assert.equal(state.stats.lastError, null, '客户端断开不应记为上游错误');
});
