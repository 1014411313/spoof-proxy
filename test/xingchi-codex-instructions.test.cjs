'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');

const CODEX_INSTRUCTIONS = "You are Codex, based on GPT-5. You are running as a coding agent in the Codex CLI on a user's computer.";
const CODEX_JSON = Buffer.from('{"id":"resp_fixture","object":"response","status":"completed","output_text":"fixture ✓"}');
const CODEX_SSE = Buffer.from('event: response.output_text.delta\r\ndata: {"type":"response.output_text.delta","delta":"fixture ✓"}\r\n\r\nevent: response.completed\r\ndata: {"type":"response.completed","response":{"id":"resp_stream_fixture","status":"completed"}}\r\n\r\n');
const CLAUDE_JSON = Buffer.from('{"id":"msg_fixture","type":"message","role":"assistant","content":[{"type":"text","text":"fixture ✓"}],"model":"claude-test","stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":2}}');
const CLAUDE_SSE = Buffer.from('event: message_start\ndata: {"type":"message_start","message":{"id":"msg_stream_fixture","type":"message","role":"assistant","content":[],"model":"claude-test","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":0}}}\n\nevent: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"fixture ✓"}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n');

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

function configProvider(id, upstream, profile, options = {}) {
  return {
    id, name: id, upstream, profile, apiType: 'responses',
    rewriteBody: options.rewriteBody === true,
    tokenMode: options.tokenMode || 'bearer',
    apiKeys: [{ id: 'fixture-key', value: 'fixture-only-secret' }],
  };
}

test('Codex Responses 完整伪装：强制流式、归一字段、补 instructions 并保留响应语义', { timeout: 30000 }, async (t) => {
  const received = [];
  const upstream = await listen(async (req, res) => {
    const raw = await readBody(req);
    let body = null;
    if (raw.length) {
      try { body = JSON.parse(raw.toString('utf8')); } catch (_) {}
    }
    received.push({ method: req.method, url: req.url, headers: req.headers, raw, body });

    if (req.url === '/v1/responses' && body?.stream === true) {
      res.writeHead(202, { 'content-type': 'text/event-stream' });
      res.write(CODEX_SSE.subarray(0, 37));
      return setImmediate(() => res.end(CODEX_SSE.subarray(37)));
    }
    res.writeHead(201, { 'content-type': 'application/json; charset=utf-8' });
    res.end(CODEX_JSON);
  });
  const port = await freePort();
  const rt = runtime({
    port, autoStart: false, compactEnabled: false, contextHint: false,
    defaultProviderId: 'codex',
    providers: [
      configProvider('codex', `http://127.0.0.1:${upstream.address().port}/v1`, 'codex'),
      configProvider('other', `http://127.0.0.1:${upstream.address().port}/v1`, 'opencode'),
      configProvider('rewrite', `http://127.0.0.1:${upstream.address().port}/v1`, 'codex', { rewriteBody: true }),
    ],
  });
  t.after(async () => {
    await rt.close();
    await new Promise((resolve) => upstream.close(resolve));
  });
  await rt.call('tools.start');

  const codexRequests = [];
  for (const stream of [false, true]) {
    const body = {
      model: 'codex-test',
      input: [{ role: 'user', content: `stream=${stream}` }],
      stream,
      custom: { keep: true },
    };
    const response = await request(port, '/v1/responses', body);
    assert.equal(response.status, 202);
    const forwarded = received.at(-1);
    assert.equal(forwarded.method, 'POST');
    assert.equal(forwarded.url, '/v1/responses');
    assert.equal(response.headers['content-type'], 'text/event-stream');
    assert.deepEqual(response.bytes, CODEX_SSE);
    codexRequests.push({ body, forwarded });
  }

  for (const { body, forwarded } of codexRequests) {
    const sent = forwarded.body;
    assert.equal(sent.stream, true);
    assert.equal(sent.store, false);
    assert.equal(sent.tool_choice, 'auto');
    assert.equal(sent.parallel_tool_calls, true);
    assert.deepEqual(sent.include, ['reasoning.encrypted_content']);
    assert.deepEqual(sent.reasoning, { effort: 'medium', summary: 'auto' });
    assert.equal(sent.instructions, CODEX_INSTRUCTIONS);
    assert.equal(Object.hasOwn(sent, 'custom'), false);
    assert.equal(sent.input[0].type, 'message');
    assert.equal(sent.input[0].role, 'user');
    assert.deepEqual(sent.input[0].content, [{ type: 'input_text', text: body.input[0].content }]);
    assert.match(sent.prompt_cache_key, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(sent.client_metadata.session_id, sent.prompt_cache_key);
    assert.equal(sent.client_metadata.originator, 'codex_cli_rs');
    assert.equal(sent.client_metadata.thread_id, sent.client_metadata.session_id);
    assert.match(sent.client_metadata['x-codex-window-id'], /^[0-9a-f-]{36}:0$/);
    assert.equal(JSON.parse(sent.client_metadata['x-codex-turn-metadata']).thread_id, sent.client_metadata.thread_id);
    // 头指纹
    assert.equal(forwarded.headers.originator, 'codex_cli_rs');
    assert.equal(forwarded.headers['session-id'], sent.client_metadata.session_id);
    assert.equal(forwarded.headers['thread-id'], sent.client_metadata.thread_id);
    assert.equal(forwarded.headers['x-client-request-id'], sent.client_metadata.thread_id);
    assert.equal(forwarded.headers['x-codex-window-id'], sent.client_metadata['x-codex-window-id']);
    assert.equal(forwarded.headers.accept, 'text/event-stream');
    assert.equal(forwarded.headers['x-codex-exclude'], 'tools,usage.attribution');
    assert.match(forwarded.headers['user-agent'], /^codex_cli_rs\/0\.180\.0 \(Mac OS \d+\.\d+\.\d+; arm64\) \S+$/);
    assert.equal(Object.keys(forwarded.headers).some((key) => key.startsWith('x-stainless')), false);
  }

  const suppliedInstructions = {
    model: 'codex-test', input: 'keep provided instructions',
    instructions: 'Keep my existing instructions exactly.', stream: false, metadata: { source: 'fixture' },
  };
  const suppliedResponse = await request(port, '/v1/responses', suppliedInstructions);
  assert.equal(suppliedResponse.status, 202);
  assert.deepEqual(suppliedResponse.bytes, CODEX_SSE);
  const suppliedSent = received.at(-1).body;
  assert.equal(suppliedSent.instructions, suppliedInstructions.instructions);
  assert.equal(suppliedSent.stream, true);
  assert.equal(Object.hasOwn(suppliedSent, 'metadata'), false);
  assert.deepEqual(suppliedSent.input, [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'keep provided instructions' }] }]);

  const getResponse = await request(port, '/v1/responses?mode=fixture', undefined, { method: 'GET' });
  assert.equal(getResponse.status, 201);
  assert.equal(received.at(-1).method, 'GET');
  assert.equal(received.at(-1).url, '/v1/responses?mode=fixture');
  assert.equal(received.at(-1).raw.length, 0);
  assert.equal(received.at(-1).body, null);

  const nonResponses = { model: 'codex-test', messages: [{ role: 'user', content: 'unchanged' }], stream: false };
  assert.equal((await request(port, '/v1/chat/completions', nonResponses)).status, 201);
  assert.deepEqual(received.at(-1).body, nonResponses);

  const nonCodex = { model: 'other-test', input: 'unchanged profile', stream: false };
  assert.equal((await request(port, '/p/other/v1/responses', nonCodex)).status, 201);
  assert.deepEqual(received.at(-1).body, nonCodex);

  const rewriteBody = {
    model: 'codex-test', input: 'legacy rewrite', instructions: 'caller text', stream: false,
    custom: { retain: true },
  };
  assert.equal((await request(port, '/p/rewrite/v1/responses', rewriteBody)).status, 202);
  const rewriteSent = received.at(-1).body;
  assert.equal(rewriteSent.instructions, rewriteBody.instructions);
  assert.equal(rewriteSent.stream, true);
  assert.equal(rewriteSent.store, false);
  assert.deepEqual(rewriteSent.include, ['reasoning.encrypted_content']);
  assert.equal(rewriteSent.parallel_tool_calls, true);
  assert.equal(Object.hasOwn(rewriteSent, 'custom'), false);

  const rewriteDefaults = { model: 'codex-test', input: 'legacy defaults' };
  const rewriteDefaultsResponse = await request(port, '/p/rewrite/v1/responses', rewriteDefaults);
  assert.equal(rewriteDefaultsResponse.status, 202);
  const defaultsSent = received.at(-1).body;
  assert.equal(defaultsSent.instructions, CODEX_INSTRUCTIONS);
  assert.equal(defaultsSent.store, false);
  assert.equal(defaultsSent.stream, true);
  assert.deepEqual(defaultsSent.include, ['reasoning.encrypted_content']);
  assert.equal(defaultsSent.parallel_tool_calls, true);
  assert.deepEqual(rewriteDefaultsResponse.bytes, CODEX_SSE);

  assert.ok(received.every((entry) => entry.headers.authorization === 'Bearer fixture-only-secret'));
  assert.ok(received.every((entry) => !JSON.stringify(entry.body).includes('fixture-only-secret')));
});

test('Claude Code Messages 精确保留 Anthropic JSON/SSE body、headers、token 与响应字节', { timeout: 30000 }, async (t) => {
  const received = [];
  const upstream = await listen(async (req, res) => {
    const raw = await readBody(req);
    let body = null;
    if (raw.length) {
      try { body = JSON.parse(raw.toString('utf8')); } catch (_) {}
    }
    received.push({ method: req.method, url: req.url, headers: req.headers, raw, body });
    if (body?.stream === true) {
      res.writeHead(206, { 'content-type': 'text/event-stream; charset=utf-8' });
      res.write(CLAUDE_SSE.subarray(0, 53));
      return setImmediate(() => res.end(CLAUDE_SSE.subarray(53)));
    }
    res.writeHead(203, { 'content-type': 'application/json; charset=utf-8' });
    res.end(CLAUDE_JSON);
  });
  const port = await freePort();
  const rt = runtime({
    port, autoStart: false, compactEnabled: false, contextHint: false,
    defaultProviderId: 'claude',
    providers: [configProvider('claude', `http://127.0.0.1:${upstream.address().port}/v1`, 'claude-code', { tokenMode: 'x-api-key' })],
  });
  t.after(async () => {
    await rt.close();
    await new Promise((resolve) => upstream.close(resolve));
  });
  await rt.call('tools.start');

  for (const stream of [false, true]) {
    const body = {
      model: 'claude-test',
      system: 'You are a helpful assistant.',
      max_tokens: 256,
      messages: [{ role: 'user', content: 'Say hello.' }],
      stream,
    };
    const response = await request(port, '/p/claude/v1/messages', body, {
      headers: { authorization: 'Bearer client-placeholder' },
    });
    assert.equal(response.status, stream ? 206 : 203);
    const forwarded = received.at(-1);
    assert.equal(forwarded.method, 'POST');
    assert.equal(forwarded.url, '/v1/messages');
    assert.deepEqual(forwarded.body, body);
    assert.deepEqual(JSON.parse(forwarded.raw.toString('utf8')), body);
    assert.equal(forwarded.headers['anthropic-version'], '2023-06-01');
    assert.equal(forwarded.headers['user-agent'], 'claude-cli/2.0.30 (external, cli)');
    assert.equal(forwarded.headers['x-api-key'], 'fixture-only-secret');
    assert.equal(forwarded.headers.authorization, undefined);
    assert.equal(Object.hasOwn(forwarded.body, 'instructions'), false);
    assert.equal(Object.hasOwn(forwarded.body, 'store'), false);
    if (stream) {
      assert.equal(response.headers['content-type'], 'text/event-stream; charset=utf-8');
      assert.deepEqual(response.bytes, CLAUDE_SSE);
    } else {
      assert.equal(response.headers['content-type'], 'application/json; charset=utf-8');
      assert.deepEqual(response.bytes, CLAUDE_JSON);
    }
  }
});
