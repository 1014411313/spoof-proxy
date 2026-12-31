'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');

function listen(handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function freePort() {
  const server = await listen((_req, res) => res.end());
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

function runtime(stored) {
  const env = { ...process.env };
  delete env.AICODE_DATA_DIR;
  const child = spawn(process.execPath, [path.join(__dirname, '../dist/main.js')], {
    cwd: '/', env, stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.on('error', () => {}); // 忽略异步 EPIPE：子进程退出后写入失败经 error 事件异步送达
  const files = new Map([['data://config.json', JSON.stringify(stored)]]);
  const pending = new Map();
  const lines = readline.createInterface({ input: child.stdout });
  let seq = 0;
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const send = (message) => {
    if (!child.stdin.writable) return; // 子进程已退出：忽略迟到的宿主回包，避免 EPIPE 抖动
    try { child.stdin.write(JSON.stringify(message) + '\n'); } catch (_) {}
  };
  child.once('exit', (code, signal) => {
    const error = new Error(`runtime exited (${signal || code})${stderr ? '\n' + stderr : ''}`);
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(error);
    }
    pending.clear();
  });

  lines.on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch (_) { return; }
    if (message.method === 'host.fs.stat') {
      return send({ id: message.id, result: { exists: files.has(message.params.path), isDir: false } });
    }
    if (message.method === 'host.fs.read') {
      const content = files.get(message.params.path);
      return content === undefined
        ? send({ id: message.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } })
        : send({ id: message.id, result: { content } });
    }
    if (message.method === 'host.fs.write') {
      files.set(message.params.path, message.params.content);
      return send({ id: message.id, result: {} });
    }
    if (message.method === 'plugin.event') return;
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    clearTimeout(item.timer);
    if (message.error) item.reject(new Error(message.error.message));
    else item.resolve(message.result);
  });

  return {
    get stderr() { return stderr; },
    call(handler, args = {}) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error('RPC timeout: ' + handler + (stderr ? '\n' + stderr : '')));
        }, 8000);
        pending.set(id, { resolve, reject, timer });
        send({ jsonrpc: '2.0', id, method: 'ui.invoke', params: { handler, args } });
      });
    },
    async close() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exit = new Promise((resolve) => child.once('exit', resolve));
      if (child.stdin.writable) { try { child.stdin.end(); } catch (_) {} }
      const timer = setTimeout(() => child.kill('SIGTERM'), 1500);
      await exit;
      clearTimeout(timer);
      for (const item of pending.values()) clearTimeout(item.timer);
      pending.clear();
    },
  };
}

function request(port, url, body, options = {}) {
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const headers = { ...options.headers };
    if (payload) {
      headers['content-type'] = headers['content-type'] || 'application/json';
      headers['content-length'] = String(payload.length);
    }
    const req = http.request({
      hostname: '127.0.0.1', port, path: url,
      method: options.method || (payload ? 'POST' : 'GET'), headers,
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => {
        const bytes = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, bytes, text: bytes.toString('utf8') });
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('test request timeout')));
    req.end(payload);
  });
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}


function turnHistory(count) {
  const items = [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'dev instructions' }] }];
  for (let i = 1; i <= count; i += 1) {
    items.push({ type: 'message', role: 'user', content: [{ type: 'input_text', text: '用户第' + i + '轮' }] });
    items.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '助手第' + i + '轮' }] });
  }
  return items;
}

function provider(id, upstream) {
  return {
    id, name: id, upstream, profile: 'codex', apiType: 'responses', rewriteBody: false,
    tokenMode: 'bearer', apiKeys: [{ id: 'fixture-key', value: 'fixture-only-secret' }],
    assistantTurnGuard: true,
  };
}

test('旧守卫连接统一交给后台：96 条不额外折叠，长任务保持完整上下文和会话隔离', { timeout: 30000 }, async (t) => {
  const received = [];
  const upstream = await listen(async (req, res) => {
    const raw = await readBody(req);
    let body = null;
    if (raw.length) {
      try { body = JSON.parse(raw.toString('utf8')); } catch (_) {}
    }
    received.push({ headers: req.headers, body });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('data: {"type":"response.completed","response":{"id":"resp_guard","status":"completed"}}\n\n');
  });
  const port = await freePort();
  const rt = runtime({
    port, autoStart: false, compactEnabled: false, contextHint: false,
    defaultProviderId: 'codex',
    providers: [provider('codex', `http://127.0.0.1:${upstream.address().port}/v1`)],
  });
  t.after(async () => {
    await rt.close();
    await new Promise((resolve) => upstream.close(resolve));
  });
  await rt.call('tools.start');

  const incoming = { 'x-aicode-session-id': 'guard-session-A', 'x-stainless-lang': 'js' };
  const first = await request(port, '/v1/responses', { model: 'gpt-6.1-sol', input: turnHistory(96), stream: false }, { headers: incoming });
  assert.equal(first.status, 200);
  const sent = received.at(-1);
  assert.equal(sent.headers['x-aicode-session-id'], undefined);
  assert.equal(sent.headers['x-stainless-lang'], undefined);
  assert.equal(sent.headers.accept, 'text/event-stream');
  assert.match(sent.headers['session-id'], /^[0-9a-f-]{36}$/);
  assert.equal(sent.headers['thread-id'], sent.headers['session-id']);
  assert.equal(sent.headers['x-codex-window-id'], sent.headers['thread-id'] + ':0');
  const firstBody = sent.body;
  assert.equal(firstBody.stream, true);
  assert.equal(firstBody.input[0].role, 'developer');
  assert.equal(firstBody.input[1].role, 'user');
  assert.equal(firstBody.input[1].content[0].text, '用户第1轮');
  const firstAssistants = firstBody.input.filter((item) => item.role === 'assistant');
  assert.equal(firstAssistants.length, 96);
  assert.equal(firstAssistants[0].content[0].text, '助手第1轮');
  const current = (await rt.call('ui.getState', { sessionId: 'guard-session-A' })).compaction;
  assert.equal(current.assistantCount, 96);
  assert.equal(current.recovery.state, 'queued');
  assert.equal(firstAssistants.at(-1).content[0].text, '助手第96轮');
  assert.equal(firstBody.client_metadata['x-codex-window-id'], sent.headers['x-codex-window-id']);
  assert.equal(firstBody.client_metadata['x-codex-turn-metadata'], sent.headers['x-codex-turn-metadata']);
  const firstUser = firstBody.input[1].content[0].text;

  const second = await request(port, '/v1/responses', { model: 'gpt-6.1-sol', input: turnHistory(97), stream: false }, { headers: incoming });
  assert.equal(second.status, 200);
  const secondSent = received.at(-1);
  assert.equal(secondSent.headers['x-codex-window-id'], secondSent.headers['thread-id'] + ':0');
  assert.equal(secondSent.body.input[1].content[0].text, firstUser);
  const secondAssistants = secondSent.body.input.filter((item) => item.role === 'assistant');
  assert.equal(secondAssistants.length, 97);
  assert.equal(secondAssistants[0].content[0].text, '助手第1轮');
  assert.equal(secondAssistants.at(-1).content[0].text, '助手第97轮');
  assert.deepEqual(secondSent.body.input.slice(0, 32), firstBody.input.slice(0, 32));

  const third = await request(port, '/v1/responses', { model: 'gpt-6.1-sol', input: turnHistory(162), stream: false }, { headers: incoming });
  assert.equal(third.status, 200);
  const thirdSent = received.at(-1);
  assert.equal(thirdSent.headers['x-codex-window-id'], thirdSent.headers['thread-id'] + ':0');
  const thirdAssistants = thirdSent.body.input.filter((item) => item.role === 'assistant');
  assert.equal(thirdAssistants.length, 162);
  assert.equal(thirdAssistants[0].content[0].text, '助手第1轮');
  assert.equal(thirdAssistants.at(-1).content[0].text, '助手第162轮');

  const otherSession = await request(port, '/v1/responses', { model: 'gpt-6.1-sol', input: turnHistory(3), stream: false }, { headers: { 'x-aicode-session-id': 'guard-session-B' } });
  assert.equal(otherSession.status, 200);
  assert.equal(received.at(-1).headers['x-codex-window-id'], received.at(-1).headers['thread-id'] + ':0');
  assert.notEqual(received.at(-1).headers['thread-id'], sent.headers['thread-id']);
});
