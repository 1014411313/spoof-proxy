'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');

function classify() {
  const source = fs.readFileSync(require.resolve('../dist/main.js'), 'utf8');
  const from = source.indexOf('function classifyResponseOutcome(');
  const to = source.indexOf('function resolveResponseModel(', from);
  const context = {};
  vm.createContext(context);
  vm.runInContext(source.slice(from, to), context);
  return context.classifyResponseOutcome;
}

test('outcome 将协议未完成回复保留为 incomplete，并区分HTTP失败和取消', () => {
  const outcome = classify();
  assert.equal(outcome({ statusCode: 200, transportComplete: true, aborted: false, hasVisibleContent: true, protocolComplete: false, requiresProtocolCompletion: true }), 'incomplete');
  assert.equal(outcome({ statusCode: 200, transportComplete: true, aborted: false, hasVisibleContent: true, protocolComplete: false, requiresProtocolCompletion: false }), 'incomplete');
  assert.equal(outcome({ statusCode: 200, transportComplete: false, aborted: false, hasVisibleContent: true, protocolComplete: false, requiresProtocolCompletion: true }), 'incomplete');
  assert.equal(outcome({ statusCode: 400, transportComplete: true, aborted: false, hasVisibleContent: false, protocolComplete: true, requiresProtocolCompletion: false }), 'failed');
  assert.equal(outcome({ statusCode: 502, transportComplete: false, aborted: false, hasVisibleContent: false, protocolComplete: false, requiresProtocolCompletion: true }), 'failed');
  assert.equal(outcome({ statusCode: 200, transportComplete: false, aborted: true, hasVisibleContent: true, protocolComplete: false, requiresProtocolCompletion: true }), 'aborted');
  assert.equal(outcome({ statusCode: 200, transportComplete: true, aborted: false, hasVisibleContent: false, protocolComplete: true, requiresProtocolCompletion: false }), 'success');
});

async function listen(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

function runtime(upstreamPort) {
  const child = spawn(process.execPath, [path.join(__dirname, '../dist/main.js')], { cwd: '/', env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.on('error', () => {});
  const files = new Map([['data://config.json', JSON.stringify({
    autoStart: false, compactEnabled: false, contextHint: false, defaultProviderId: 'a',
    providers: [{ id: 'a', upstream: `http://127.0.0.1:${upstreamPort}`, profile: 'custom', apiKeys: [{ id: 'key', value: 'secret' }] }],
  })]]);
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
    if (message.method === 'host.fs.read') return send(files.has(message.params.path)
      ? { id: message.id, result: { content: files.get(message.params.path) } }
      : { id: message.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } });
    if (message.method === 'host.fs.write') { files.set(message.params.path, message.params.content); return send({ id: message.id, result: {} }); }
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    if (message.error) item.reject(new Error(message.error.message));
    else item.resolve(message.result);
  });
  return {
    call(handler, args = {}) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        send({ jsonrpc: '2.0', id, method: 'ui.invoke', params: { handler, args } });
      });
    },
    async close() {
      if (child.exitCode !== null) return;
      child.stdin.end();
      await new Promise((resolve) => child.once('exit', resolve));
    },
  };
}

function post(port, model) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify({ model, input: 'hello', stream: true }));
    const req = http.request({ hostname: '127.0.0.1', port, path: '/v1/responses', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': body.length } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('超大 response.completed 事件（>64KiB）仍判成功，缺终事件记入 incompleteReasons', { timeout: 20000 }, async (t) => {
  const big = 'x'.repeat(100000);
  const completed = 'event: response.completed\ndata: ' + JSON.stringify({
    type: 'response.completed',
    response: { id: 'resp_big', status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'text', text: big }] }], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } },
  }) + '\n\n';
  const upstream = await listen((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'text/event-stream');
      res.end(req.headers['x-case'] === 'no-terminal' ? 'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"partial"}\n\n' : completed);
    });
  });
  const rt = runtime(upstream.address().port);
  const free = await listen((_req, res) => res.end());
  const port = free.address().port;
  await new Promise((resolve) => free.close(resolve));
  t.after(async () => { await rt.close(); await new Promise((resolve) => upstream.close(resolve)); });
  await rt.call('ui.start', { port });
  const send = (model, extra) => new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify({ model, input: 'hi', stream: true }));
    const req = http.request({ hostname: '127.0.0.1', port, path: '/v1/responses', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': payload.length, ...extra } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject);
    req.end(payload);
  });
  assert.equal(await send('big-completed-1'), 200);
  const health = await rt.call('ui.getState');
  assert.equal(health.stats.forwarded, 1, '超大终态事件算成功转发');
  assert.equal(health.stats.forwardingOutcomes, 1);
  assert.equal(health.stats.forwarding.successRate, 1);
  assert.equal(health.stats.lastIncomplete, null);
  assert.equal(await send('no-terminal-1', { 'x-case': 'no-terminal' }), 200);
  const after = await rt.call('ui.getState');
  assert.equal(after.stats.forwarded, 1);
  assert.equal(after.stats.upstreamIncomplete, 1);
  assert.equal(after.stats.lastIncomplete.reason, 'missing_terminal_event');
  assert.equal(after.stats.lastIncomplete.lastEventType, 'response.output_text.delta');
  assert.equal(after.stats.incompleteReasons.missing_terminal_event, 1);
});

test('200 SSE 有回复但缺终事件仍保留为未完成，分钟桶分类一致', { timeout: 15000 }, async (t) => {
  const upstream = await listen((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'text/event-stream');
      res.end('event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"有效回复"}\n\n');
    });
  });
  const rt = runtime(upstream.address().port);
  const free = await listen((_req, res) => res.end());
  const port = free.address().port;
  await new Promise((resolve) => free.close(resolve));
  t.after(async () => { await rt.close(); await new Promise((resolve) => upstream.close(resolve)); });
  await rt.call('ui.start', { port });
  assert.equal(await post(port, 'without-terminal-1'), 200);
  assert.equal(await post(port, 'without-terminal-2'), 200);
  const query = await rt.call('ui.telemetry.query', { days: 7 });
  const rows = query.recent.filter((entry) => /^without-terminal-/.test(entry.modelId));
  assert.equal(rows.length, 2);
  assert.ok(rows.every((entry) => entry.outcome === 'incomplete'));
  assert.ok(rows.every((entry) => entry.complete === false), '缺终事件仍不采信 usage');
  const minute = query.realtime.minutes.at(-1);
  assert.equal(minute.total, 2);
  assert.equal(minute.succeeded, 0);
});
