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
  child.stdin.on('error', () => {}); // 忽略异步 EPIPE：子进程退出后写入失败经 error 事件异步送达
  const send = (msg) => {
    if (!child.stdin.writable) return; // 子进程已退出：忽略迟到的调用写入，避免 EPIPE 抖动
    try { child.stdin.write(JSON.stringify(msg) + '\n'); } catch (_) {}
  };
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
    if (msg.error) item.reject(Object.assign(new Error(msg.error.message), { code: msg.error.code }));
    else item.resolve(msg.result);
  });
  return {
    child,
    call(handler, args = {}, method = 'ui.invoke') {
      return new Promise((resolve, reject) => {
        const id = ++seq;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error('RPC timeout: ' + handler)); }, 15000);
        pending.set(id, { resolve, reject, timer });
        send({ jsonrpc: '2.0', id, method, params: { handler, args } });
      });
    },
    close() {
      if (child.exitCode !== null) return;
      if (child.stdin.writable) { try { child.stdin.end(); } catch (_) {} }
      setTimeout(() => child.kill(), 1500).unref();
    },
  };
}

function post(port, url, payload, headers = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: url, method: 'POST', headers: { 'content-type': 'application/json', ...headers } }, (res) => {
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

test('探针HTTPS请求显式关闭幂等GET自动重试', async () => {
  const { httpsRequestFresh, requests } = loadRetryWrapper();
  let error = null;
  const wrapper = httpsRequestFresh({ method: 'GET' }, () => {}, (value) => { error = value; }, null, true);
  requests[0].emit('error', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.equal(error?.code, 'ECONNRESET');
});


function request(port, method, route, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: route, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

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

test('旧签到接口在页面、工具和钩子调用中均为未注册处理器', { timeout: 30000 }, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spoof-audit-removed-routes-'));
  const config = configFor(await freePort(), 'http://127.0.0.1:1', { autoStart: false });
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify(config));
  const rt = startRuntime(dataDir);
  t.after(() => rt.close());
  const actions = [
    'settings', 'settingsSave', 'sites', 'siteSave', 'siteDelete', 'accounts', 'accountSave',
    'accountDelete', 'login', 'refresh', 'claim', 'browserStatus', 'browserIdentity', 'browserCredential',
  ];
  for (const action of actions) {
    const handler = `ui.site.${action}`;
    for (const method of ['ui.invoke', 'tool.invoke', 'hook.invoke']) {
      await assert.rejects(rt.call(handler, {}, method), { code: 'HANDLER_NOT_FOUND' }, `${method} ${handler}`);
    }
  }
  assert.equal((await rt.call('ui.getState')).config.defaultProviderId, 'a');
  assert.equal(fs.existsSync(path.join(dataDir, 'site-accounts.json')), false);
});

test('删除供应商不受旧数据引用阻塞，且不改写历史文件', { timeout: 30000 }, async (t) => {
  for (const referencedBy of ['account', 'site']) await t.test(referencedBy, async (t) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spoof-audit-provider-guard-'));
    const port = await freePort();
    const config = configFor(port, 'http://127.0.0.1:1', { autoStart: false });
    fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify(config));
    const legacyPath = path.join(dataDir, 'site-accounts.json');
    const legacy = JSON.stringify({
      schemaVersion: 2,
      sites: [{ siteId: 'site_12345678', providerId: 'a', siteType: 'openminds', label: 'Fixture', origin: 'https://openminds.one', manualPath: '/' }],
      accounts: referencedBy === 'account' ? [{ id: 'account_123456', siteId: 'site_12345678', providerId: 'a', siteType: 'openminds', label: 'Fixture account', enabled: true }] : [],
      states: {},
    });
    fs.writeFileSync(legacyPath, legacy);
    const rt = startRuntime(dataDir);
    t.after(() => rt.close());
    assert.equal((await rt.call('ui.getState')).config.defaultProviderId, 'a');
    await rt.call('ui.saveConfig', { ...config, providers: [], defaultProviderId: '' });
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
    assert.deepEqual(saved.providers, []);
    assert.equal(saved.defaultProviderId, '');
    assert.deepEqual((await rt.call('ui.getState')).config.providers, []);
    assert.equal(fs.readFileSync(legacyPath, 'utf8'), legacy);
  });
});

test('压缩运行登记以 session 与 operation 精确匹配并保留未知投递状态', { timeout: 30000 }, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spoof-audit-compaction-run-'));
  const port = await freePort();
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify(configFor(port, 'http://127.0.0.1:1', { autoStart: false })));
  const rt = startRuntime(dataDir);
  t.after(() => rt.close());
  const call = (action, extra = {}) => rt.call('ui.compactionRun', { action, sessionId: 'session-one', operationId: 'operation-one', ...extra });
  assert.equal((await call('start')).status, 'registered');
  assert.equal((await call('start')).status, 'already_registered', '同一操作登记幂等且不能重置delivery');
  assert.deepEqual(await rt.call('ui.compactionRun', { action: 'start', sessionId: 'session-one', operationId: 'operation-other' }), { ok: true, acquired: false, status: 'pending' }, '已有登记时新 operation 不可获得发送权');
  assert.equal((await rt.call('ui.compactionRun', { action: 'cancel', sessionId: 'session-one', operationId: 'operation-other', delivery: 'not_sent' })).status, 'not_running', '错误 operation 的 not_sent 不可清除当前 pending');
  assert.equal((await rt.call('ui.compactionRun', { action: 'cancel', sessionId: 'session-other', operationId: 'operation-one', delivery: 'not_sent' })).status, 'not_running');
  assert.equal((await call('cancel', { operationId: 'operation-other', delivery: 'not_sent' })).status, 'not_running');
  assert.equal((await call('sent', { operationId: 'operation-other' })).acquired, false);
  assert.deepEqual(await call('cancel', { delivery: 'unknown' }), { ok: true, status: 'refused', released: false, retained: true });
  assert.equal((await call('cancel', { delivery: 'not_sent' })).status, 'released');
  assert.equal((await call('start')).status, 'registered');
  assert.equal((await call('sent')).delivery, 'sent');
  assert.equal((await call('start')).delivery, 'sent', '重复start不得回退已发送标记');
  assert.equal((await call('cancel', { delivery: 'not_sent' })).status, 'refused');
  const bound = await call('bind', { runId: 'host-run-one' });
  assert.deepEqual({ status: bound.status, delivery: bound.delivery, bound: bound.bound }, { status: 'bound', delivery: 'sent', bound: true });
  assert.equal((await call('cancel', { delivery: 'not_sent' })).status, 'refused');
  assert.equal((await call('cancel', { delivery: 'unknown' })).retained, true);
  await assert.rejects(rt.call('ui.compactionRun', { action: 'cancel', sessionId: 'session-one', operationId: 'operation-one' }), /登记参数无效/);
});

test('探针计划只返回脱敏目标主机、路径与请求数且取消语义明确', { timeout: 30000 }, async (t) => {
  let upstreamClosed = false;
  let probeRequestStarted;
  const started = new Promise((resolve) => { probeRequestStarted = resolve; });
  const upstream = await listen((req, res) => {
    req.resume();
    req.on('end', () => {
      probeRequestStarted();
      res.on('close', () => { if (!res.writableEnded) upstreamClosed = true; });
    });
  });
  t.after(() => { upstream.closeAllConnections(); upstream.close(); });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spoof-audit-probe-'));
  const port = await freePort();
  const config = configFor(port, 'http://127.0.0.1:' + upstream.address().port + '/v1', { autoStart: false });
  config.providers[0].apiKeys = [{ id: 'probe-key', value: 'probe-key-secret-9b17' }];
  config.providers[0].extraHeaders = { 'x-private-header': 'private-header-secret-4da1' };
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify(config));
  const rt = startRuntime(dataDir);
  t.after(() => rt.close());
  const plan = await rt.call('ui.probePlan', { providerId: 'a', model: 'fixture-model', apiType: 'responses', items: ['connectivity', 'nonStream', 'stream'] });
  assert.equal(plan.summary.targetHost, '127.0.0.1:' + upstream.address().port);
  assert.equal(plan.summary.endpointPath, '/v1/responses');
  assert.equal(plan.summary.requestCount, 3);
  const serialized = JSON.stringify(plan.summary);
  for (const secret of ['probe-key-secret-9b17', 'private-header-secret-4da1', 'authorization', 'query']) assert.equal(serialized.includes(secret), false);
  const run = rt.call('ui.probeRun', { planId: plan.planId, confirmed: true });
  await started;
  const cancelled = await rt.call('ui.probeCancel', { planId: plan.planId });
  assert.deepEqual(cancelled, { status: 'cancelled', cancelled: true });
  const result = await run;
  assert.equal(result.status, 'cancelled');
  assert.equal(result.cancelled, true);
  assert.deepEqual(result.results.filter((item) => ['connectivity', 'nonStream', 'stream'].includes(item.id)).map(({ id, status, kind }) => ({ id, status, kind })), [
    { id: 'connectivity', status: 'undetermined', kind: 'abort_error' },
    { id: 'nonStream', status: 'undetermined', kind: 'abort_error' },
    { id: 'stream', status: 'undetermined', kind: 'abort_error' },
  ]);
  assert.deepEqual(await rt.call('ui.probeCancel', { planId: plan.planId }), { status: 'not_running', cancelled: false });
  assert.equal(await waitFor(() => upstreamClosed), true, '取消后必须关闭上游连接');
});

test('统计明确区分所有入口请求与上游结果，预检/健康/客户端错误不影响转发成功率', { timeout: 30000 }, async (t) => {
  const upstream = await listen((req, res) => {
    req.resume();
    req.on('end', () => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ status: 'completed', output_text: 'ok' })); });
  });
  t.after(() => { upstream.closeAllConnections(); upstream.close(); });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spoof-audit-stats-scope-'));
  const port = await freePort();
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify(configFor(port, 'http://127.0.0.1:' + upstream.address().port, {
    autoStart: false, authEnabled: true, authMode: 'bearer', authToken: 'fixture-auth-token',
  })));
  const rt = startRuntime(dataDir);
  t.after(() => rt.close());
  await rt.call('ui.start');
  const health = await request(port, 'GET', '/__spoof/health');
  assert.equal(health.status, 200);
  assert.equal(JSON.parse(health.text).requestScope, 'all_ingress');
  assert.equal((await request(port, 'OPTIONS', '/v1/responses')).status, 204);
  assert.equal((await post(port, '/v1/responses', { model: 'fixture-model', input: 'x' })).status, 401);
  const success = await post(port, '/v1/responses', { model: 'fixture-model', input: 'x' }, { authorization: 'Bearer fixture-auth-token' });
  assert.equal(success.status, 200);
  const stats = (await rt.call('ui.getState')).stats;
  assert.equal(stats.requestScope, 'all_ingress');
  assert.equal(stats.errorScope, 'all_ingress_failures');
  assert.equal(stats.errors, 1);
  assert.equal(stats.forwardingScope, 'upstream_outcomes');
  assert.equal(stats.requests, 4);
  assert.equal(stats.notForwardedRequests, 3);
  assert.equal(stats.clientErrors, 1);
  assert.deepEqual(stats.forwarding, { attempts: 1, outcomes: 1, succeeded: 1, failed: 0, aborted: 0, incomplete: 0, successRate: 1 });
  assert.equal(stats.forwardingSuccessRate, 1);
  assert.deepEqual(stats.incompleteReasons, {});
  assert.equal(stats.lastIncomplete, null);
  await rt.call('ui.clearStats');
  const cleared = (await rt.call('ui.getState')).stats;
  assert.equal(cleared.forwarding.outcomes, 0);
  assert.equal(cleared.forwarding.successRate, null);
  assert.equal(cleared.errors, 0);
  assert.equal(cleared.forwarding.attempts, 0);
});
