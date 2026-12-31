'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const tls = require('node:tls');
const { once } = require('node:events');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');
const { createTelemetry } = require('../dist/telemetry');

const FIXTURE_TOKEN = 'fixture-only-secret';
const BODY_SENTINEL = 'BODY_SENTINEL_private_prompt';
const QUERY_SENTINEL = 'QUERY_SENTINEL_private_query';
const HEADER_SENTINEL = 'HEADER_SENTINEL_private_header';
const USER_AGENT_SENTINEL = 'USER_AGENT_SENTINEL_private_agent';
const SESSION_SENTINEL = 'SESSION_SENTINEL_private_session';
const KEY_MODEL_MARKER = 'sk-proj-test-telemetry-fixture-only';
const JWT_MODEL_MARKER = 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJmaXh0dXJlIn0.signature-fixture-only';
const FIXED_NOW = Date.parse('2026-12-09T12:00:00.000Z');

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

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function responseBytes(contentType, body, extraHeaders = {}, status = 200) {
  return { status, headers: { 'content-type': contentType, 'x-fixture-response': 'unchanged', ...extraHeaders }, body: Buffer.from(body) };
}

function createFixtureServer() {
  const received = [];
  const waiters = new Map();
  const fixture = async (req, res) => {
    const raw = await readBody(req);
    let body = null;
    if (raw.length) {
      try { body = JSON.parse(raw.toString('utf8')); } catch (_) {}
    }
    const item = { method: req.method, url: req.url, headers: req.headers, raw, body };
    received.push(item);
    const name = body?.fixtureCase || new URL(req.url, 'http://127.0.0.1').searchParams.get('fixtureCase');
    const entry = waiters.get(name);
    if (entry) entry.resolve(item);
    const output = fixture.responses.get(name) || responseBytes('application/json', '{}');
    res.writeHead(output.status, output.headers);
    if (output.holdOpen) {
      res.write(output.body);
      res.once('close', () => output.onClose?.());
      return;
    }
    if (output.chunkBytes) {
      for (let offset = 0; offset < output.body.length; offset += output.chunkBytes) {
        if (!res.write(output.body.subarray(offset, offset + output.chunkBytes))) {
          output.backpressureCount = (output.backpressureCount || 0) + 1;
          output.onBackpressure?.();
          await once(res, 'drain');
        }
        await new Promise(setImmediate);
      }
      res.end();
      return;
    }
    res.end(output.body);
  };
  fixture.responses = new Map();
  fixture.received = received;
  fixture.server = null;
  fixture.start = async () => {
    fixture.server = await listen(fixture);
    return fixture.server;
  };
  fixture.waitForRequest = (name) => {
    const found = received.find((item) => item.body?.fixtureCase === name
      || new URL(item.url, 'http://127.0.0.1').searchParams.get('fixtureCase') === name);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters.delete(name);
        reject(new Error('本地 mock 未收到预期请求'));
      }, 5000);
      waiters.set(name, { resolve: (item) => { clearTimeout(timer); waiters.delete(name); resolve(item); } });
    });
  };
  fixture.close = async () => {
    if (!fixture.server) return;
    await new Promise((resolve) => fixture.server.close(resolve));
    fixture.server = null;
  };
  return fixture;
}

function runtime(stored, options = {}) {
  const env = { ...process.env, ...(options.env || {}) };
  delete env.AICODE_DATA_DIR;
  const entry = path.join(__dirname, '../dist/main.js');
  const childArgs = options.bootstrap ? ['-e', options.bootstrap + '\nrequire(' + JSON.stringify(entry) + ');'] : [entry];
  const child = spawn(process.execPath, childArgs, {
    cwd: '/', env, stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.on('error', () => {}); // 忽略异步 EPIPE：子进程退出后写入失败经 error 事件异步送达
  const files = new Map([['data://config.json', JSON.stringify(stored)]]);
  const writes = [];
  const events = [];
  const pending = new Map();
  const writeWaiters = [];
  const eventWaiters = [];
  const heldLedgerCalls = [];
  let ledgerMode = options.ledgerMode || 'normal';
  let ledgerFailures = 0;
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
    if (message.params?.path === 'data://usage-ledger.json' && message.method.startsWith('host.fs.')) {
      if (ledgerMode === 'hold') { heldLedgerCalls.push(message); return; }
      if (ledgerMode === 'fail' && message.method === 'host.fs.write') {
        ledgerFailures += 1;
        return send({ id: message.id, error: { code: 'EIO', message: 'fixture ledger write unavailable' } });
      }
    }
    if (message.method === 'host.fs.read') {
      const content = files.get(message.params.path);
      return content === undefined
        ? send({ id: message.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } })
        : send({ id: message.id, result: { content } });
    }
    if (message.method === 'host.fs.write') {
      files.set(message.params.path, message.params.content);
      writes.push({ path: message.params.path, content: message.params.content });
      for (let index = writeWaiters.length - 1; index >= 0; index -= 1) {
        const waiter = writeWaiters[index];
        if (waiter.predicate(message.params.path, message.params.content)) {
          writeWaiters.splice(index, 1);
          clearTimeout(waiter.timer);
          waiter.resolve({ path: message.params.path, content: message.params.content });
        }
      }
      return send({ id: message.id, result: {} });
    }
    if (message.method === 'plugin.event') {
      events.push(message.params);
      for (let index = eventWaiters.length - 1; index >= 0; index -= 1) {
        const waiter = eventWaiters[index];
        if (waiter.predicate(message.params)) {
          eventWaiters.splice(index, 1);
          clearTimeout(waiter.timer);
          waiter.resolve(message.params);
        }
      }
      return;
    }
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    clearTimeout(item.timer);
    item.resolve(message);
  });

  return {
    files,
    writes,
    events,
    get heldLedgerCallCount() { return heldLedgerCalls.length; },
    get ledgerFailures() { return ledgerFailures; },
    setLedgerMode(mode) { ledgerMode = mode; },
    releaseLedgerCalls() {
      ledgerMode = 'normal';
      for (const message of heldLedgerCalls.splice(0)) {
        // 重发一律经 send()：其 writable 守卫会丢弃子进程退出后的迟到重发
        if (message.method === 'host.fs.read') {
          const content = files.get(message.params.path);
          send(content === undefined
            ? { id: message.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } }
            : { id: message.id, result: { content } });
        } else if (message.method === 'host.fs.write') {
          files.set(message.params.path, message.params.content);
          writes.push({ path: message.params.path, content: message.params.content });
          send({ id: message.id, result: {} });
        } else send({ id: message.id, result: { exists: files.has(message.params.path), isDir: false } });
      }
    },
    get stderr() { return stderr; },
    call(handler, args = {}, method = 'ui.invoke') {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error('RPC timeout: ' + handler + (stderr ? '\n' + stderr : '')));
        }, 10000);
        pending.set(id, {
          timer,
          resolve: (message) => message.error ? reject(new Error(message.error.message || 'RPC failed')) : resolve(message.result),
          reject,
        });
        send({ jsonrpc: '2.0', id, method, params: { handler, args } });
      });
    },
    callRaw(handler, args = {}, method = 'ui.invoke') {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error('RPC timeout: ' + handler + (stderr ? '\n' + stderr : '')));
        }, 10000);
        pending.set(id, { timer, resolve, reject });
        send({ jsonrpc: '2.0', id, method, params: { handler, args } });
      });
    },
    waitForEvent(name, predicate = () => true, timeoutMs = 5000) {
      const matches = (event) => event?.name === name && predicate(event);
      const existing = events.findLast(matches);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const waiter = { predicate: matches, resolve, timer: null };
        waiter.timer = setTimeout(() => {
          const index = eventWaiters.indexOf(waiter);
          if (index >= 0) eventWaiters.splice(index, 1);
          reject(new Error('未收到预期 runtime event'));
        }, timeoutMs);
        eventWaiters.push(waiter);
      });
    },
    waitForWrite(predicate, timeoutMs = 5000) {
      const existing = writes.find((entry) => predicate(entry.path, entry.content));
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const waiter = { predicate, resolve, reject, timer: null };
        waiter.timer = setTimeout(() => {
          const index = writeWaiters.indexOf(waiter);
          if (index >= 0) writeWaiters.splice(index, 1);
          reject(new Error('未收到本地遥测账本写入'));
        }, timeoutMs);
        writeWaiters.push(waiter);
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
      for (const waiter of [...writeWaiters, ...eventWaiters]) clearTimeout(waiter.timer);
      writeWaiters.length = 0;
      eventWaiters.length = 0;
    },
  };
}

function sendRequest(port, url, body, options = {}) {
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
      if (options.pauseUntil) {
        res.pause();
        options.onPaused?.();
        Promise.resolve(options.pauseUntil).then(() => res.resume(), reject);
      }
      res.on('error', reject);
      res.on('end', () => {
        const bytes = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, bytes, text: bytes.toString('utf8') });
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('local test request timeout')));
    req.end(payload);
  });
}

function sendAbortedStream(port, url, body, waitForUpstreamClose) {
  const payload = Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    let destroyed = false;
    const req = http.request({
      hostname: '127.0.0.1', port, path: url, method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(payload.length) },
    }, (res) => {
      res.once('data', () => {
        if (destroyed) return;
        destroyed = true;
        req.destroy();
        waitForUpstreamClose().then(resolve, reject);
      });
      res.on('error', () => {});
    });
    req.on('error', (error) => {
      if (destroyed) return;
      reject(error);
    });
    req.end(payload);
  });
}

function providerConfig(upstream, proxy = '') {
  return {
    id: 'fixture', name: 'localhost fixture', upstream, apiType: 'auto', profile: 'custom',
    rewriteBody: false, tokenMode: 'bearer', proxy, extraHeaders: {}, stripStainless: true,
    compactEnabled: false, proxyCompact: false, nativeCompact: false, continueInNewSession: false,
    modelFeatures: {}, apiKeys: [{ id: 'fixture-key', value: FIXTURE_TOKEN }],
  };
}

function makeUsage({ input = null, output = null, total = null, cacheRead = null, cacheWrite = null, reasoning = null, toolUse = null, gemini = {} } = {}) {
  const metric = (tokens) => ({ tokens, known: tokens !== null });
  const geminiFields = {};
  for (const field of ['promptTokenCount', 'candidatesTokenCount', 'toolUsePromptTokenCount', 'thoughtsTokenCount', 'cachedContentTokenCount']) {
    geminiFields[field] = metric(Object.hasOwn(gemini, field) ? gemini[field] : null);
  }
  return {
    inputTokens: metric(input), outputTokens: metric(output), totalTokens: metric(total),
    cacheReadTokens: metric(cacheRead), cacheWriteTokens: metric(cacheWrite),
    reasoningTokens: metric(reasoning), toolUseTokens: metric(toolUse), gemini: geminiFields,
    source: 'fixture', complete: total !== null,
  };
}

function assertKnown(group, field, tokens, count = 1) {
  assert.deepEqual(group.usage[field], { tokens, knownRequests: count });
}

function assertUnknown(group, field) {
  assert.deepEqual(group.usage[field], { tokens: null, knownRequests: 0 });
}

function modelGroup(query, modelId) {
  const group = query.byModel.find((entry) => entry.modelId === modelId);
  assert.ok(group, '预期的模型汇总行存在');
  return group;
}

function assertNoLeak(serialized, marker) {
  const pattern = new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  assert.doesNotMatch(serialized, pattern, new Error('本地遥测不得包含请求内容或凭据'));
}

async function queryTelemetry(rt, days = 7) {
  return rt.call('ui.telemetry.query', { days });
}

function fixtureBody(model, fixtureCase, extras = {}) {
  return {
    model,
    fixtureCase,
    input: [{ role: 'user', content: BODY_SENTINEL }],
    stream: false,
    ...extras,
  };
}

async function fixtureRequest(fixture, rt, port, route, body, options = {}) {
  const response = await sendRequest(port, route, body, {
    headers: {
      'x-fixture-private': HEADER_SENTINEL,
      'user-agent': USER_AGENT_SENTINEL,
      'x-aicode-session-id': SESSION_SENTINEL,
      ...options.headers,
    },
  });
  const upstreamRequest = fixture.received.findLast((item) => item.body && (item.body.fixtureCase === body.fixtureCase || (body.model && item.body.model === body.model)));
  assert.ok(upstreamRequest, 'localhost mock 收到完整请求');
  assert.equal(upstreamRequest.headers.authorization, `Bearer ${FIXTURE_TOKEN}`);
  if (body.stream === true) assert.equal(upstreamRequest.body.stream, true);
  return { response, upstreamRequest, query: await queryTelemetry(rt) };
}

test('runtime telemetry parses local fixture usage while preserving responses and protecting private data', { timeout: 120000 }, async (t) => {
  const fixture = createFixtureServer();
  const upstream = await fixture.start();
  const proxy = await listen((req, res) => {
    const target = new URL(req.url);
    assert.equal(target.hostname, '127.0.0.1');
    const forwarded = http.request({
      hostname: target.hostname, port: target.port, path: target.pathname + target.search,
      method: req.method, headers: req.headers, agent: false,
    }, (upstreamResponse) => {
      res.writeHead(upstreamResponse.statusCode, upstreamResponse.headers);
      upstreamResponse.pipe(res);
    });
    forwarded.on('error', () => { res.destroy(); });
    req.pipe(forwarded);
  });
  const port = await freePort();
  const fixtureOrigin = `http://127.0.0.1:${upstream.address().port}`;
  assert.equal(new URL(fixtureOrigin).hostname, '127.0.0.1');

  const responsesJson = Buffer.from(JSON.stringify({
    id: 'resp-json-fixture', object: 'response', status: 'completed', model: 'upstream-responses-json', output_text: 'ok',
    usage: {
      input_tokens: 10, output_tokens: 5, total_tokens: 15,
      input_tokens_details: { cached_tokens: 3 }, output_tokens_details: { reasoning_tokens: 2 },
    },
  }));
  const responsesSse = Buffer.from(
    'event: response.output_text.delta\r\ndata: {"type":"response.output_text.delta","delta":"fixture ✓"}\r\n\r\n'
    + 'event: response.completed\r\ndata: {"type":"response.completed","response":{"status":"completed","model":"upstream-responses-sse","usage":{"input_tokens":11,"output_tokens":4,"total_tokens":15,"input_tokens_details":{"cached_tokens":2},"output_tokens_details":{"reasoning_tokens":1}}}}\r\n\r\n',
  );
  const missingCompletionSse = Buffer.from(
    'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"partial"}\n\n'
    + 'event: response.usage\ndata: {"type":"response.usage","usage":{"input_tokens":100,"output_tokens":50,"total_tokens":150}}\n\n',
  );
  const abortSseHead = Buffer.from('event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"open"}\n\n');
  const anthropicJson = Buffer.from(JSON.stringify({
    id: 'msg-json-fixture', type: 'message', role: 'assistant', model: 'claude-fixture',
    content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn',
    usage: { input_tokens: 20, output_tokens: 9, cache_read_input_tokens: 4, cache_creation_input_tokens: 2 },
  }));
  const anthropicMissing = Buffer.from(JSON.stringify({
    id: 'msg-partial-fixture', type: 'message', role: 'assistant', model: 'claude-fixture', content: [],
    usage: { input_tokens: 6, output_tokens: 9 },
  }));
  const anthropicMissingStopSse = Buffer.from(
    'event: message_start\ndata: {"type":"message_start","message":{"id":"msg-no-stop","type":"message","role":"assistant","content":[],"model":"claude-fixture","usage":{"input_tokens":20,"output_tokens":0,"cache_read_input_tokens":4,"cache_creation_input_tokens":2}}}\n\n'
    + 'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":9}}\n\n',
  );
  const anthropicSse = Buffer.from(
    'event: message_start\ndata: {"type":"message_start","message":{"id":"msg-stream-fixture","type":"message","role":"assistant","content":[],"model":"claude-fixture","usage":{"input_tokens":20,"output_tokens":0,"cache_read_input_tokens":4,"cache_creation_input_tokens":2}}}\n\n'
    + 'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n'
    + 'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":null},"usage":{"output_tokens":3}}\n\n'
    + 'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":9}}\n\n'
    + 'event: message_stop\ndata: {"type":"message_stop"}\n\n',
  );
  const chatJson = Buffer.from(JSON.stringify({
    id: 'chat-json-fixture', object: 'chat.completion', model: 'upstream-chat-json', choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18, prompt_tokens_details: { cached_tokens: 4 }, completion_tokens_details: { reasoning_tokens: 2 } },
  }));
  const chatSseWithUsage = Buffer.from(
    'data: {"id":"chat-stream-fixture","model":"upstream-chat-sse","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":null}]}\n\n'
    + 'data: {"id":"chat-stream-fixture","model":"upstream-chat-sse","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":8,"completion_tokens":3,"total_tokens":11,"prompt_tokens_details":{"cached_tokens":2},"completion_tokens_details":{"reasoning_tokens":1}}}\n\n'
    + 'data: [DONE]\n\n',
  );
  const chatSseNoUsage = Buffer.from(
    'data: {"id":"chat-stream-no-usage","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":null}]}\n\n'
    + 'data: {"id":"chat-stream-no-usage","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n'
    + 'data: [DONE]\n\n',
  );
  const chatSseMissingDone = Buffer.from(
    'data: {"id":"chat-stream-no-done","choices":[{"index":0,"delta":{"content":"partial"},"finish_reason":null}]}\n\n'
    + 'data: {"id":"chat-stream-no-done","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":8,"completion_tokens":3,"total_tokens":11}}\n\n',
  );
  const geminiJson = Buffer.from(JSON.stringify({
    modelVersion: 'upstream-gemini-version',
    candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }],
    usageMetadata: {
      promptTokenCount: 15, candidatesTokenCount: 4, toolUsePromptTokenCount: 2,
      thoughtsTokenCount: 3, cachedContentTokenCount: 5, totalTokenCount: 24,
    },
  }));
  const geminiMissingTotal = Buffer.from(JSON.stringify({
    candidates: [{ content: { parts: [{ text: 'partial usage' }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 4, cachedContentTokenCount: 5 },
  }));
  const compressedJson = zlib.gzipSync(responsesJson);
  const incompleteJson = Buffer.from(JSON.stringify({ status: 'incomplete', usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } }));
  const nullCacheJson = Buffer.from(JSON.stringify({ type: 'message', content: [], stop_reason: 'end_turn', usage: { input_tokens: 6, output_tokens: 9, cache_read_input_tokens: null, cache_creation_input_tokens: 0 } }));
  const zeroCacheJson = Buffer.from(JSON.stringify({ type: 'message', content: [], stop_reason: 'end_turn', usage: { input_tokens: 6, output_tokens: 9, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }));

  fixture.responses.set('responses-json', responseBytes('application/json; charset=utf-8', responsesJson, { 'x-fixture-header': 'responses-json' }, 201));
  fixture.responses.set('responses-sse', responseBytes('text/event-stream; charset=utf-8', responsesSse, { 'x-fixture-header': 'responses-sse' }, 202));
  fixture.responses.set('responses-missing-completion', responseBytes('text/event-stream', missingCompletionSse, {}, 200));
  fixture.responses.set('responses-abort', {
    status: 200, headers: { 'content-type': 'text/event-stream' }, body: abortSseHead, holdOpen: true,
  });
  fixture.responses.set('anthropic-json', responseBytes('application/json; charset=utf-8', anthropicJson, {}, 203));
  fixture.responses.set('anthropic-missing', responseBytes('application/json', anthropicMissing));
  fixture.responses.set('anthropic-sse', responseBytes('text/event-stream; charset=utf-8', anthropicSse, {}, 206));
  fixture.responses.set('anthropic-missing-stop', responseBytes('text/event-stream', anthropicMissingStopSse));
  fixture.responses.set('chat-json', responseBytes('application/json; charset=utf-8', chatJson, {}, 201));
  fixture.responses.set('chat-sse-usage', responseBytes('text/event-stream', chatSseWithUsage, {}, 200));
  fixture.responses.set('chat-sse-no-usage', responseBytes('text/event-stream', chatSseNoUsage, {}, 200));
  fixture.responses.set('chat-sse-missing-done', responseBytes('text/event-stream', chatSseMissingDone, {}, 200));
  fixture.responses.set('gemini-json', responseBytes('application/json', geminiJson, {}, 200));
  fixture.responses.set('gemini-missing-total', responseBytes('application/json', geminiMissingTotal, {}, 200));
  fixture.responses.set('responses-gzip', responseBytes('application/json', compressedJson, { 'content-encoding': 'gzip', 'x-fixture-header': 'compressed' }, 200));
  fixture.responses.set('responses-http-error', responseBytes('application/json', JSON.stringify({ error: { type: 'fixture_error' }, usage: { input_tokens: 2, output_tokens: 3, total_tokens: 5 } }), {}, 503));
  fixture.responses.set('responses-invalid-json', responseBytes('application/json', '{invalid-json', {}, 200));
  fixture.responses.set('responses-incomplete-json', responseBytes('application/json', incompleteJson));
  fixture.responses.set('anthropic-null-cache', responseBytes('application/json', nullCacheJson));
  fixture.responses.set('anthropic-zero-cache', responseBytes('application/json', zeroCacheJson));
  fixture.responses.set('model-key-marker', responseBytes('application/json', JSON.stringify({ id: 'ok', usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } }), {}, 200));
  fixture.responses.set('model-jwt-marker', responseBytes('application/json', JSON.stringify({ id: 'ok', usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } }), {}, 200));
  fixture.responses.set('response-model-key-marker', responseBytes('application/json', JSON.stringify({ id: 'ok', status: 'completed', model: KEY_MODEL_MARKER, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } }), {}, 200));
  fixture.responses.set('coverage-known', responseBytes('application/json', JSON.stringify({ status: 'completed', usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 } })));
  fixture.responses.set('coverage-unknown', responseBytes('application/json', JSON.stringify({ status: 'completed' })));
  fixture.responses.set('recent', responseBytes('application/json', JSON.stringify({ id: 'recent', usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } }), {}, 200));

  const rt = runtime({
    port, host: '127.0.0.1', autoStart: false, authEnabled: false,
    compactEnabled: false, contextHint: false, defaultProviderId: 'fixture',
    providers: [
      providerConfig(fixtureOrigin),
      { ...providerConfig(fixtureOrigin, `http://127.0.0.1:${proxy.address().port}`), id: 'proxy-fixture' },
    ],
  });
  t.after(async () => {
    await rt.close();
    await fixture.close();
    await new Promise((resolve) => proxy.close(resolve));
  });
  await rt.call('tools.start');

  await t.test('Responses JSON maps token subsets once and preserves status, headers, and exact bytes', async () => {
    const body = fixtureBody('fixture-responses-json', 'responses-json');
    const { response, upstreamRequest, query } = await fixtureRequest(fixture, rt, port, `/v1/responses?tracking=${QUERY_SENTINEL}`, body);
    assert.equal(response.status, 201);
    assert.equal(response.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(response.headers['x-fixture-header'], 'responses-json');
    assert.deepEqual(response.bytes, responsesJson);
    assert.deepEqual(upstreamRequest.body, body);
    const group = modelGroup(query, body.model);
    assertKnown(group, 'inputTokens', 10);
    assertKnown(group, 'outputTokens', 5);
    assertKnown(group, 'totalTokens', 15);
    assertKnown(group, 'cacheReadTokens', 3);
    assertKnown(group, 'reasoningTokens', 2);
    assert.equal(query.lifetime.protocols.upstream.responses, 1);
    assert.equal(query.lifetime.completeUsageRequests, 1);
    assert.equal(query.daily.at(-1).requests.total, 1);
    assert.equal(query.daily.at(-1).known, true);
    assert.equal(query.daily.at(-2).known, false);
    assert.equal(query.daily.at(-2).requests.total, 0);
    const recent = query.recent.find((entry) => entry.modelId === body.model);
    assert.equal(recent?.modelId, 'fixture-responses-json');
    assert.equal(recent?.responseModelId, 'upstream-responses-json');
    const home = (await rt.call('ui.getState')).stats.recent[0];
    assert.equal(home.modelId, recent.modelId);
    assert.equal(home.actualModel, recent.responseModelId);
    assert.equal(home.tokens, 15);
    assert.equal(home.upstreamProtocol, 'responses');
    assert.equal(home.connection, 'direct');
    assert.ok(Number.isFinite(home.ms));
    assertNoLeak(JSON.stringify(home), QUERY_SENTINEL);
  });

  await t.test('Responses SSE parses only response.completed and preserves all stream bytes and flags', async () => {
    const body = fixtureBody('fixture-responses-sse', 'responses-sse', { stream: true });
    const { response, upstreamRequest, query } = await fixtureRequest(fixture, rt, port, '/v1/responses', body);
    assert.equal(response.status, 202);
    assert.equal(response.headers['content-type'], 'text/event-stream; charset=utf-8');
    assert.deepEqual(response.bytes, responsesSse);
    assert.equal(upstreamRequest.body.stream, true);
    assert.equal(Object.hasOwn(upstreamRequest.body, 'stream_options'), false);
    const row = query.recent.find((entry) => entry.modelId === body.model);
    assert.ok(row);
    assert.equal(row.requestedStream, true);
    assert.equal(row.stream, true);
    assert.equal(row.complete, true);
    assert.equal(row.modelId, 'fixture-responses-sse');
    assert.equal(row.responseModelId, 'upstream-responses-sse');
    const home = (await rt.call('ui.getState')).stats.recent[0];
    assert.equal(home.modelId, body.model);
    assert.equal(home.tokens, 15);
    assert.equal(home.outcome, 'success');
    const group = modelGroup(query, body.model);
    assertKnown(group, 'inputTokens', 11);
    assertKnown(group, 'outputTokens', 4);
    assertKnown(group, 'totalTokens', 15);
    assertKnown(group, 'cacheReadTokens', 2);
    assertKnown(group, 'reasoningTokens', 1);
  });

  await t.test('Responses SSE without a completion event is incomplete and has no trusted usage', async () => {
    const body = fixtureBody('fixture-responses-missing-completion', 'responses-missing-completion', { stream: true });
    const { response, query } = await fixtureRequest(fixture, rt, port, '/v1/responses', body);
    assert.equal(response.status, 200);
    assert.deepEqual(response.bytes, missingCompletionSse);
    const row = query.recent.find((entry) => entry.modelId === body.model);
    assert.ok(row);
    assert.equal(row.outcome, 'incomplete');
    assert.equal(row.complete, false);
    const home = (await rt.call('ui.getState')).stats.recent[0];
    assert.equal(home.outcome, 'incomplete');
    assert.equal(home.tokens, undefined);
    assert.equal(home.modelId, body.model);
    const group = modelGroup(query, body.model);
    assertUnknown(group, 'inputTokens');
    assertUnknown(group, 'outputTokens');
    assertUnknown(group, 'totalTokens');
    assert.equal(group.completeUsageRequests, 0);
  });

  await t.test('client-aborted stream remains incomplete with unknown tokens', async () => {
    let closeResolve;
    const upstreamClosed = new Promise((resolve) => { closeResolve = resolve; });
    fixture.responses.get('responses-abort').onClose = closeResolve;
    const body = fixtureBody('fixture-responses-abort', 'responses-abort', { stream: true });
    await sendAbortedStream(port, '/v1/responses', body, () => upstreamClosed);
    const query = await queryTelemetry(rt);
    const row = query.recent.find((entry) => entry.modelId === body.model);
    assert.ok(row);
    assert.ok(['aborted', 'incomplete'].includes(row.outcome));
    assert.equal(row.complete, false);
    assert.equal(row.timestamp, row.startedAt);
    assert.equal(new Date(row.timestamp).toISOString(), row.timestamp);
    assert.equal(typeof row.aborted, 'boolean');
    assert.equal(row.aborted, row.outcome === 'aborted');
    assert.deepEqual(Object.keys(row.usage).sort(), [
      'inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens',
      'reasoningTokens', 'toolUseTokens', 'gemini', 'source', 'complete',
    ].sort());
    assert.deepEqual(Object.keys(row.usage.totalTokens).sort(), ['known', 'tokens']);
    const group = modelGroup(query, body.model);
    assertUnknown(group, 'totalTokens');
    assert.equal(group.completeUsageRequests, 0);
  });

  await t.test('custom-profile /messages uses Anthropic snapshots once and keeps cache as a subset', async () => {
    const jsonBody = fixtureBody('fixture-anthropic-json', 'anthropic-json');
    const json = await fixtureRequest(fixture, rt, port, '/v1/messages', jsonBody);
    assert.equal(json.response.status, 203);
    assert.equal(json.response.headers['content-type'], 'application/json; charset=utf-8');
    assert.deepEqual(json.response.bytes, anthropicJson);
    assert.deepEqual(json.upstreamRequest.body, jsonBody);
    const jsonGroup = modelGroup(json.query, jsonBody.model);
    assert.equal(json.query.lifetime.protocols.upstream.messages, 1);
    assertKnown(jsonGroup, 'inputTokens', 26);
    assertKnown(jsonGroup, 'outputTokens', 9);
    assertKnown(jsonGroup, 'totalTokens', 35);
    assertKnown(jsonGroup, 'cacheReadTokens', 4);
    assertKnown(jsonGroup, 'cacheWriteTokens', 2);

    const streamBody = fixtureBody('fixture-anthropic-sse', 'anthropic-sse', { stream: true });
    const stream = await fixtureRequest(fixture, rt, port, '/v1/messages', streamBody);
    assert.equal(stream.response.status, 206);
    assert.equal(stream.response.headers['content-type'], 'text/event-stream; charset=utf-8');
    assert.deepEqual(stream.response.bytes, anthropicSse);
    const streamRow = stream.query.recent.find((entry) => entry.modelId === streamBody.model);
    assert.equal(streamRow?.requestedStream, true);
    assert.equal(streamRow?.stream, true);
    const streamGroup = modelGroup(stream.query, streamBody.model);
    assertKnown(streamGroup, 'inputTokens', 26);
    assertKnown(streamGroup, 'outputTokens', 9);
    assertKnown(streamGroup, 'totalTokens', 35);
    assertKnown(streamGroup, 'cacheReadTokens', 4);
    assertKnown(streamGroup, 'cacheWriteTokens', 2);

    const missingBody = fixtureBody('fixture-anthropic-missing', 'anthropic-missing');
    const missing = await fixtureRequest(fixture, rt, port, '/v1/messages', missingBody);
    assert.deepEqual(missing.response.bytes, anthropicMissing);
    const missingGroup = modelGroup(missing.query, missingBody.model);
    assertUnknown(missingGroup, 'inputTokens');
    assertUnknown(missingGroup, 'cacheReadTokens');
    assertUnknown(missingGroup, 'cacheWriteTokens');
    assertKnown(missingGroup, 'outputTokens', 9);
    assertUnknown(missingGroup, 'totalTokens');
    const nullBody = fixtureBody('fixture-anthropic-null-cache', 'anthropic-null-cache');
    const nullCache = await fixtureRequest(fixture, rt, port, '/v1/messages', nullBody);
    assert.deepEqual(nullCache.response.bytes, nullCacheJson);
    const nullGroup = modelGroup(nullCache.query, nullBody.model);
    assertUnknown(nullGroup, 'inputTokens');
    assertKnown(nullGroup, 'outputTokens', 9);
    assertUnknown(nullGroup, 'cacheReadTokens');
    assertKnown(nullGroup, 'cacheWriteTokens', 0);
    assertUnknown(nullGroup, 'totalTokens');

    const zeroBody = fixtureBody('fixture-anthropic-zero-cache', 'anthropic-zero-cache');
    const zeroCache = await fixtureRequest(fixture, rt, port, '/v1/messages', zeroBody);
    assert.deepEqual(zeroCache.response.bytes, zeroCacheJson);
    const zeroGroup = modelGroup(zeroCache.query, zeroBody.model);
    assertKnown(zeroGroup, 'inputTokens', 6);
    assertKnown(zeroGroup, 'outputTokens', 9);
    assertKnown(zeroGroup, 'totalTokens', 15);
    assertKnown(zeroGroup, 'cacheReadTokens', 0);
    assertKnown(zeroGroup, 'cacheWriteTokens', 0);

    const missingStopBody = fixtureBody('fixture-anthropic-missing-stop', 'anthropic-missing-stop', { stream: true });
    const missingStop = await fixtureRequest(fixture, rt, port, '/v1/messages', missingStopBody);
    assert.deepEqual(missingStop.response.bytes, anthropicMissingStopSse);
    const missingStopRow = missingStop.query.recent.find((entry) => entry.modelId === missingStopBody.model);
    assert.equal(missingStopRow?.outcome, 'incomplete');
    assert.equal(missingStopRow?.complete, false);
    const missingStopGroup = modelGroup(missingStop.query, missingStopBody.model);
    assertUnknown(missingStopGroup, 'inputTokens');
    assertUnknown(missingStopGroup, 'outputTokens');
    assertUnknown(missingStopGroup, 'totalTokens');
    assertUnknown(missingStopGroup, 'cacheReadTokens');
    assertUnknown(missingStopGroup, 'cacheWriteTokens');
    assert.equal(missingStopGroup.completeUsageRequests, 0);
  });

  await t.test('Chat Completions maps non-stream and returned stream usage without injecting options', async () => {
    const body = fixtureBody('fixture-chat-json', 'chat-json');
    const json = await fixtureRequest(fixture, rt, port, '/v1/chat/completions', body);
    assert.equal(json.response.status, 201);
    assert.equal(json.query.recent.find((entry) => entry.modelId === body.model)?.responseModelId, 'upstream-chat-json');
    assert.equal(json.response.headers['content-type'], 'application/json; charset=utf-8');
    assert.deepEqual(json.response.bytes, chatJson);
    const group = modelGroup(json.query, body.model);
    assertKnown(group, 'inputTokens', 12);
    assertKnown(group, 'outputTokens', 6);
    assertKnown(group, 'totalTokens', 18);
    assertKnown(group, 'cacheReadTokens', 4);
    assertKnown(group, 'reasoningTokens', 2);

    const streamBody = fixtureBody('fixture-chat-stream-usage', 'chat-sse-usage', { stream: true });
    const stream = await fixtureRequest(fixture, rt, port, '/v1/chat/completions', streamBody);
    assert.deepEqual(stream.response.bytes, chatSseWithUsage);
    assert.equal(stream.query.recent.find((entry) => entry.modelId === streamBody.model)?.responseModelId, 'upstream-chat-sse');
    assert.equal(stream.upstreamRequest.body.stream, true);
    assert.equal(Object.hasOwn(stream.upstreamRequest.body, 'stream_options'), false);
    const streamGroup = modelGroup(stream.query, streamBody.model);
    assertKnown(streamGroup, 'inputTokens', 8);
    assertKnown(streamGroup, 'outputTokens', 3);
    assertKnown(streamGroup, 'totalTokens', 11);
    assertKnown(streamGroup, 'cacheReadTokens', 2);
    assertKnown(streamGroup, 'reasoningTokens', 1);

    const unknownBody = fixtureBody('fixture-chat-stream-no-usage', 'chat-sse-no-usage', { stream: true });
    const noUsage = await fixtureRequest(fixture, rt, port, '/v1/chat/completions', unknownBody);
    assert.deepEqual(noUsage.response.bytes, chatSseNoUsage);
    const unknownGroup = modelGroup(noUsage.query, unknownBody.model);
    assertUnknown(unknownGroup, 'inputTokens');
    assertUnknown(unknownGroup, 'outputTokens');
    assertUnknown(unknownGroup, 'totalTokens');

    const noDoneBody = fixtureBody('fixture-chat-no-done', 'chat-sse-missing-done', { stream: true });
    const noDone = await fixtureRequest(fixture, rt, port, '/v1/chat/completions', noDoneBody);
    assert.deepEqual(noDone.response.bytes, chatSseMissingDone);
    const noDoneRow = noDone.query.recent.find((entry) => entry.modelId === noDoneBody.model);
    assert.equal(noDoneRow?.outcome, 'incomplete');
    assert.equal(noDoneRow?.complete, false);
    const noDoneGroup = modelGroup(noDone.query, noDoneBody.model);
    assertUnknown(noDoneGroup, 'inputTokens');
    assertUnknown(noDoneGroup, 'outputTokens');
    assertUnknown(noDoneGroup, 'totalTokens');
  });

  await t.test('Gemini usageMetadata maps named metrics and does not infer absent totals', async () => {
    const body = fixtureBody('fixture-gemini-json', 'gemini-json');
    const response = await fixtureRequest(fixture, rt, port, '/v1beta/models/gemini-test:generateContent', body);
    assert.deepEqual(response.response.bytes, geminiJson);
    const group = modelGroup(response.query, body.model);
    assertKnown(group, 'inputTokens', 15);
    assertKnown(group, 'outputTokens', 4);
    assertKnown(group, 'totalTokens', 24);
    assertKnown(group, 'cacheReadTokens', 5);
    assertKnown(group, 'reasoningTokens', 3);
    assertKnown(group, 'toolUseTokens', 2);
    const row = response.query.recent.find((entry) => entry.modelId === body.model);
    assert.equal(row?.upstreamProtocol, 'gemini');
    assert.equal(row?.responseModelId, 'upstream-gemini-version');
    assert.equal(row?.usage?.source, 'gemini');
    assert.equal(row?.usage?.complete, true);
    assertKnown({ usage: group.usage.gemini }, 'promptTokenCount', 15);
    assertKnown({ usage: group.usage.gemini }, 'candidatesTokenCount', 4);
    assertKnown({ usage: group.usage.gemini }, 'toolUsePromptTokenCount', 2);
    assertKnown({ usage: group.usage.gemini }, 'thoughtsTokenCount', 3);
    assertKnown({ usage: group.usage.gemini }, 'cachedContentTokenCount', 5);

    const missingBody = fixtureBody('fixture-gemini-missing-total', 'gemini-missing-total');
    const missing = await fixtureRequest(fixture, rt, port, '/v1beta/models/gemini-test:generateContent', missingBody);
    assert.deepEqual(missing.response.bytes, geminiMissingTotal);
    const missingGroup = modelGroup(missing.query, missingBody.model);
    assertKnown(missingGroup, 'inputTokens', 15);
    assertKnown(missingGroup, 'outputTokens', 4);
    assertUnknown(missingGroup, 'totalTokens');
    assertKnown({ usage: missingGroup.usage.gemini }, 'promptTokenCount', 15);
    assertKnown({ usage: missingGroup.usage.gemini }, 'candidatesTokenCount', 4);
    assertUnknown({ usage: missingGroup.usage.gemini }, 'toolUsePromptTokenCount');
    assertUnknown({ usage: missingGroup.usage.gemini }, 'thoughtsTokenCount');
    assertKnown({ usage: missingGroup.usage.gemini }, 'cachedContentTokenCount', 5);
    assertUnknown(missingGroup, 'reasoningTokens');
    assertUnknown(missingGroup, 'toolUseTokens');
    const missingRow = missing.query.recent.find((entry) => entry.modelId === missingBody.model);
    assert.deepEqual(missingRow?.usage?.totalTokens, { tokens: null, known: false });
  });

  await t.test('HTTP failures, malformed JSON, and content-encoding stay safe and byte-preserving', async () => {
    const errorBody = fixtureBody('fixture-http-error', 'responses-http-error');
    const errorResponse = await fixtureRequest(fixture, rt, port, '/v1/responses', errorBody);
    assert.equal(errorResponse.response.status, 503);
    assert.deepEqual(errorResponse.response.bytes, Buffer.from(JSON.stringify({ error: { type: 'fixture_error' }, usage: { input_tokens: 2, output_tokens: 3, total_tokens: 5 } })));
    const errorRow = errorResponse.query.recent.find((entry) => entry.modelId === errorBody.model);
    assert.ok(errorRow);
    assert.equal(errorRow.outcome, 'failed');
    assert.equal(errorRow.upstreamStatus, 503);
    assert.equal(errorRow.localErrorKind, 'upstream_error');
    const failedGroup = modelGroup(errorResponse.query, errorBody.model);
    assertUnknown(failedGroup, 'totalTokens');

    const invalidBody = fixtureBody('fixture-invalid-json', 'responses-invalid-json');
    const invalid = await fixtureRequest(fixture, rt, port, '/v1/responses', invalidBody);
    assert.deepEqual(invalid.response.bytes, Buffer.from('{invalid-json'));
    assertUnknown(modelGroup(invalid.query, invalidBody.model), 'totalTokens');

    const compressedBody = fixtureBody('fixture-encoded-response', 'responses-gzip');
    const compressed = await fixtureRequest(fixture, rt, port, '/v1/responses', compressedBody);
    assert.equal(compressed.response.status, 200);
    assert.equal(compressed.response.headers['content-encoding'], 'gzip');
    assert.equal(compressed.response.headers['x-fixture-header'], 'compressed');
    assert.deepEqual(compressed.response.bytes, compressedJson);
    const encodedGroup = modelGroup(compressed.query, compressedBody.model);
    for (const field of ['inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'toolUseTokens']) assertUnknown(encodedGroup, field);

    const incompleteBody = fixtureBody('fixture-incomplete-json', 'responses-incomplete-json');
    const incomplete = await fixtureRequest(fixture, rt, port, '/v1/responses', incompleteBody);
    assert.equal(incomplete.response.status, 200);
    assert.deepEqual(incomplete.response.bytes, incompleteJson);
    const incompleteRow = incomplete.query.recent.find((entry) => entry.modelId === incompleteBody.model);
    assert.equal(incompleteRow?.outcome, 'incomplete');
    assert.equal(incompleteRow?.complete, false);
    assertUnknown(modelGroup(incomplete.query, incompleteBody.model), 'totalTokens');
  });

  await t.test('malicious model identifiers are redacted and no request secrets persist or leak to state/events', async () => {
    const keyBody = fixtureBody(KEY_MODEL_MARKER, 'model-key-marker');
    const keyResult = await fixtureRequest(fixture, rt, port, '/v1/responses', keyBody);
    assert.deepEqual(keyResult.response.bytes, Buffer.from(JSON.stringify({ id: 'ok', usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } })));
    const jwtBody = fixtureBody(JWT_MODEL_MARKER, 'model-jwt-marker');
    const jwtResult = await fixtureRequest(fixture, rt, port, '/v1/responses', jwtBody);
    assert.deepEqual(jwtResult.response.bytes, Buffer.from(JSON.stringify({ id: 'ok', usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } })));
    const responseKeyBody = fixtureBody('fixture-response-model-key', 'response-model-key-marker');
    const responseKeyResult = await fixtureRequest(fixture, rt, port, '/v1/responses', responseKeyBody);
    assert.equal(responseKeyResult.query.recent.find((entry) => entry.modelId === responseKeyBody.model)?.responseModelId, '__redacted__');

    const query = await queryTelemetry(rt);
    const serializedQuery = JSON.stringify(query);
    assertNoLeak(serializedQuery, KEY_MODEL_MARKER);
    assertNoLeak(serializedQuery, JWT_MODEL_MARKER);
    assert.ok(query.byModel.some((entry) => entry.modelId === '__redacted__'));
    assert.ok(query.recent.some((entry) => entry.modelId === '__redacted__'));

    const state = await rt.call('ui.getState');
    const statusEvent = await rt.waitForEvent('proxy.status.changed', (event) => event.payload?.telemetry?.lifetime?.requests?.total >= query.lifetime.requests.total);
    const publicState = JSON.stringify(state);
    const publicEvents = JSON.stringify(rt.events);
    assertNoLeak(publicState, KEY_MODEL_MARKER);
    assertNoLeak(publicState, JWT_MODEL_MARKER);
    assertNoLeak(publicEvents, KEY_MODEL_MARKER);
    assertNoLeak(publicEvents, JWT_MODEL_MARKER);
    assert.ok(statusEvent?.payload);
    assert.equal(Object.hasOwn(state.telemetry || {}, 'recent'), false);
    assert.equal(Object.hasOwn(state.telemetry || {}, 'hourly'), false);
    assert.equal(Object.hasOwn(statusEvent.payload.telemetry || {}, 'recent'), false);
    assert.equal(Object.hasOwn(statusEvent.payload.telemetry || {}, 'hourly'), false);
    assertNoLeak(JSON.stringify(state.telemetry), '"targetIp"');
    assertNoLeak(JSON.stringify(statusEvent.payload.telemetry), '"targetIp"');
    assert.equal((state.stats?.recent || []).some((entry) => Object.hasOwn(entry, 'targetIp') || Object.hasOwn(entry, 'proxyPeerIp')), false);
    assert.equal(rt.events.some((event) => (event.payload?.stats?.recent || []).some((entry) => Object.hasOwn(entry, 'targetIp') || Object.hasOwn(entry, 'proxyPeerIp'))), false);

    const rawLedger = rt.writes.filter((entry) => entry.path === 'data://usage-ledger.json').map((entry) => entry.content).join('\n');
    assert.ok(rawLedger.length > 0, '遥测账本已写入宿主 data:// 文件系统');
    for (const marker of [
      FIXTURE_TOKEN, BODY_SENTINEL, QUERY_SENTINEL, HEADER_SENTINEL,
      USER_AGENT_SENTINEL, SESSION_SENTINEL, KEY_MODEL_MARKER, JWT_MODEL_MARKER,
    ]) {
      assertNoLeak(rawLedger, marker);
      assertNoLeak(serializedQuery, marker);
    }
    assert.ok(query.recent.length <= 60);
    assert.ok(query.lifetime.requests.total >= 12);

    for (const method of ['tool.invoke', 'hook.invoke']) {
      const forbidden = await rt.callRaw('ui.telemetry.query', { days: 7 }, method);
      assert.equal(forbidden.error?.code, 'FORBIDDEN');
    }
    for (const days of [7, 15, 30]) {
      const valid = await queryTelemetry(rt, days);
      assert.equal(valid.days, days);
      assert.equal(valid.daily.length, days);
      assert.ok(valid.recent.length <= 60);
    }
    for (const days of [0, 6, 14, 31, '7', null]) {
      const invalid = await rt.callRaw('ui.telemetry.query', { days });
      assert.ok(invalid.error, '不支持的统计范围应拒绝');
    }
  });

  await t.test('localhost direct socket peer is the telemetry target, distinct from UI summaries', async () => {
    const body = fixtureBody('fixture-target-ip', 'recent');
    const result = await fixtureRequest(fixture, rt, port, '/v1/responses', body);
    const row = result.query.recent.find((entry) => entry.modelId === body.model);
    assert.ok(row);
    assert.equal(row.targetIp, '127.0.0.1');
    assert.equal(row.targetIpSource, 'direct_socket_peer');
    assert.equal(row.proxyPeerIp, null);
    const state = await rt.call('ui.getState');
    assert.equal((state.stats?.recent || []).some((entry) => Object.hasOwn(entry, 'targetIp') || Object.hasOwn(entry, 'proxyPeerIp')), false);
    assert.equal(rt.events.some((event) => (event.payload?.stats?.recent || []).some((entry) => Object.hasOwn(entry, 'targetIp') || Object.hasOwn(entry, 'proxyPeerIp'))), false);
  });

  await t.test('HTTP proxy keeps the proxy peer separate from its unresolved target', async () => {
    const body = fixtureBody('fixture-proxy-target', 'recent');
    const result = await fixtureRequest(fixture, rt, port, '/p/proxy-fixture/v1/responses', body);
    const row = result.query.recent.find((entry) => entry.modelId === body.model);
    assert.ok(row);
    assert.equal(row.targetIp, null);
    assert.equal(row.targetIpSource, 'proxy_target_unresolved');
    assert.equal(row.proxyPeerIp, '127.0.0.1');
    assert.equal(result.response.status, 200);
    assert.deepEqual(result.response.bytes, fixture.responses.get('recent').body);
  });

  await t.test('mixed known and unknown usage preserves coverage in daily and model rollups', async () => {
    const first = fixtureBody('fixture-coverage', 'coverage-known');
    const second = fixtureBody('fixture-coverage', 'coverage-unknown');
    await fixtureRequest(fixture, rt, port, '/v1/responses', first);
    const { query } = await fixtureRequest(fixture, rt, port, '/v1/responses', second);
    assert.ok(query.recent.filter((entry) => entry.modelId === first.model).every((entry) => entry.responseModelId === 'unknown' && entry.responseModelId !== first.model));
    const group = modelGroup(query, first.model);
    assert.equal(group.requests.total, 2);
    assert.equal(group.requests.unknownUsage, 1);
    assert.equal(group.completeUsageRequests, 1);
    assertKnown(group, 'totalTokens', 5, 1);
    const today = query.daily.find((row) => row.date === query.until);
    assert.ok(today.usage.totalTokens.knownRequests < today.requests.total);
    assert.ok(query.lifetime.usage.totalTokens.knownRequests < query.lifetime.requests.total);
  });

  await t.test('slow consumers preserve SSE bytes through pause and drain', async () => {
    let releaseConsumer;
    const consumerGate = new Promise((resolve) => { releaseConsumer = resolve; });
    const largeStream = Buffer.concat([
      Buffer.from(': fixture padding\n\n'.repeat(60000)),
      responsesSse,
    ]);
    const output = responseBytes('text/event-stream; charset=utf-8', largeStream, { 'x-fixture-header': 'slow-consumer' }, 202);
    output.chunkBytes = 64 * 1024;
    fixture.responses.set('slow-consumer', output);
    const body = fixtureBody('fixture-slow-consumer', 'slow-consumer', { stream: true });
    const pendingResponse = sendRequest(port, '/v1/responses', body, {
      pauseUntil: consumerGate,
      onPaused: () => setImmediate(releaseConsumer),
    });
    const response = await pendingResponse;
    assert.equal(response.status, 202);
    assert.equal(response.headers['content-type'], 'text/event-stream; charset=utf-8');
    assert.equal(response.headers['x-fixture-header'], 'slow-consumer');
    assert.deepEqual(response.bytes, largeStream);
    assert.ok(output.backpressureCount > 0);
    assertKnown(modelGroup(await queryTelemetry(rt), body.model), 'totalTokens', 15);
  });

  await t.test('Codex 完整伪装：强制流式、补齐字段并保留上下文规则', async () => {
    await rt.call('tools.config', {
      compactEnabled: true, contextHint: true,
      providers: [
        providerConfig(fixtureOrigin),
        { ...providerConfig(fixtureOrigin), id: 'codex-fixture', profile: 'codex', rewriteBody: false },
      ],
    });
    try {
      for (const stream of [false, true]) {
        const fixtureCase = stream ? 'responses-sse' : 'responses-json';
        const body = fixtureBody('fixture-codex-hint-' + stream, fixtureCase, { stream });
        const { response, upstreamRequest } = await fixtureRequest(fixture, rt, port, '/p/codex-fixture/v1/responses?fixtureCase=' + fixtureCase, body);
        assert.equal(upstreamRequest.body.stream, true);
        assert.equal(upstreamRequest.body.store, false);
        assert.ok(upstreamRequest.body.include.includes('reasoning.encrypted_content'));
        assert.equal(upstreamRequest.body.parallel_tool_calls, true);
        assert.equal(Object.hasOwn(upstreamRequest.body, 'fixtureCase'), false);
        assert.equal(upstreamRequest.body.input[0].type, 'message');
        assert.deepEqual(upstreamRequest.body.input[0].content, [{ type: 'input_text', text: BODY_SENTINEL }]);
        assert.match(upstreamRequest.body.client_metadata.session_id, /^[0-9a-f-]{36}$/);
        assert.equal(upstreamRequest.body.prompt_cache_key, upstreamRequest.body.client_metadata.session_id);
        assert.match(upstreamRequest.body.instructions, /You are Codex, based on GPT-5/);
        assert.match(upstreamRequest.body.instructions, /Codex CLI/);
        assert.match(upstreamRequest.body.instructions, /反代上下文接续规则/);
        assert.deepEqual(response.bytes, stream ? responsesSse : responsesJson);
      }
      const supplied = fixtureBody('fixture-codex-existing', 'responses-json', { instructions: 'caller instructions', stream: false });
      const result = await fixtureRequest(fixture, rt, port, '/p/codex-fixture/v1/responses?fixtureCase=responses-json', supplied);
      assert.ok(result.upstreamRequest.body.instructions.startsWith(supplied.instructions));
      assert.equal(result.upstreamRequest.body.stream, true);
    } finally {
      await rt.call('tools.config', { compactEnabled: false, contextHint: false });
    }
  });

  await t.test('UI recent request list stays capped at 60', async () => {
    for (let index = 0; index < 65; index += 1) {
      const body = fixtureBody(`fixture-recent-${index}`, 'recent');
      const response = await sendRequest(port, '/v1/responses', body);
      assert.equal(response.status, 200);
    }
    const query = await queryTelemetry(rt);
    assert.ok(query.recent.length <= 60);
    assert.ok(query.recent.length > 0);
  });
});

test('telemetry pending cap preserves the earliest active request and rejects excess begins', { timeout: 60000 }, async () => {
  const writes = [];
  const store = {
    async read() { return null; },
    async write(value) { writes.push(value); },
  };
  const telemetry = createTelemetry({ store, now: () => FIXED_NOW });
  await telemetry.load();
  const firstId = await telemetry.begin({
    startedAt: FIXED_NOW, providerId: 'cap-provider', modelId: 'first-active',
    method: 'POST', endpoint: '/v1/responses', inboundProtocol: 'http1', requestedStream: true,
  });
  assert.equal(typeof firstId, 'string');
  const remaining = await Promise.all(Array.from({ length: 4095 }, (_, index) => telemetry.begin({
    startedAt: FIXED_NOW + index + 1, providerId: 'cap-provider', modelId: `pending-${index}`,
    method: 'POST', endpoint: '/v1/responses', inboundProtocol: 'http1',
  })));
  assert.equal(remaining.filter((id) => typeof id === 'string').length, 4095);
  const overflowId = await telemetry.begin({ startedAt: FIXED_NOW + 5000, modelId: 'overflow' });
  assert.equal(overflowId, null);
  assert.equal(await telemetry.finish({ id: overflowId, outcome: 'success', complete: true, usage: makeUsage({ input: 1, output: 1, total: 2 }) }), false);
  const overflowSummary = await telemetry.summary();
  assert.equal(overflowSummary.realtime.droppedRequests, 1);
  assert.equal(overflowSummary.realtime.rpm, 0);
  assert.equal(overflowSummary.realtime.knownUsageRequests, 0);
  assert.equal(overflowSummary.realtime.unknownUsageRequests, 0);
  const recent = await telemetry.recent();
  assert.ok(recent.length <= 60);
  assert.equal(recent.some((entry) => entry.modelId === 'overflow'), false);
  const query = await telemetry.query({ days: 7 });
  assert.equal(query.lifetime.requests.total, 0);
  assert.equal(query.lifetime.completeUsageRequests, 0);
  assert.equal(await telemetry.finish({
    id: firstId, completedAt: FIXED_NOW + 6000, outcome: 'success', complete: true,
    usage: makeUsage({ input: 1, output: 1, total: 2 }),
  }), true);
  assert.equal((await telemetry.query({ days: 7 })).lifetime.requests.total, 1);
  const afterAcceptedFinish = await telemetry.summary();
  assert.equal(afterAcceptedFinish.realtime.rpm, 1);
  assert.equal(afterAcceptedFinish.realtime.droppedRequests, 1);
  assert.equal(typeof await telemetry.begin({ modelId: 'released-slot' }), 'string');
  await telemetry.flush();
  assert.ok(writes.every((value) => !value.includes('overflow')));
});

test('telemetry one-minute rate window remains exact across more than 60 seconds', async () => {
  let now = FIXED_NOW;
  const telemetry = createTelemetry({ store: { async read() { return null; }, async write() {} }, now: () => now });
  await telemetry.load();
  for (let index = 0; index < 65; index += 1) {
    now = FIXED_NOW + index * 1000;
    const id = await telemetry.begin({ startedAt: now, providerId: 'rate-provider', modelId: 'rate-model' });
    await telemetry.finish({
      id, completedAt: now, outcome: 'success', complete: true,
      usage: makeUsage({ input: 1, output: 1, total: 2 }),
    });
  }
  now = FIXED_NOW + 64000;
  const summary = await telemetry.summary();
  assert.equal(summary.rpm, 60);
  assert.equal(summary.tpm, 120);
  assert.equal(summary.realtime.windowSeconds, 60);
  assert.equal(summary.realtime.knownUsageRequests, 60);
  assert.equal(summary.realtime.unknownUsageRequests, 0);
});

test('telemetry realtime distinguishes unknown usage from known zero', async (t) => {
  for (const [label, value, complete, expected] of [
    ['unknown', makeUsage(), false, { rpm: 1, knownTpm: null, knownUsageRequests: 0, unknownUsageRequests: 1 }],
    ['known zero', makeUsage({ input: 0, output: 0, total: 0 }), true, { rpm: 1, knownTpm: 0, knownUsageRequests: 1, unknownUsageRequests: 0 }],
  ]) await t.test(label, async () => {
    const telemetry = createTelemetry({ store: { async read() { return null; }, async write() {} }, now: () => FIXED_NOW });
    await telemetry.load();
    const id = await telemetry.begin({ startedAt: FIXED_NOW, providerId: 'rate-provider', modelId: 'rate-model' });
    await telemetry.finish({ id, completedAt: FIXED_NOW, outcome: 'success', complete, usage: value });
    const realtime = (await telemetry.query({ days: 7 })).realtime;
    for (const [key, expectedValue] of Object.entries(expected)) assert.equal(realtime[key], expectedValue);
  });
});

test('telemetry minute buckets align to UTC epoch minutes and track total/succeeded', async () => {
  const base = Date.parse('2026-12-09T12:00:00.000Z');
  let now = base;
  const telemetry = createTelemetry({ store: { async read() { return null; }, async write() {} }, now: () => now });
  await telemetry.load();
  for (const [offset, outcome] of [[0, 'success'], [1000, 'failed']]) {
    const id = await telemetry.begin({ startedAt: base + offset, providerId: 'p', modelId: 'm' });
    await telemetry.finish({ id, completedAt: base + offset, outcome, complete: true, usage: makeUsage({ input: 1, output: 1, total: 2 }) });
  }
  now = base + 60000;
  const id2 = await telemetry.begin({ startedAt: now, providerId: 'p', modelId: 'm' });
  await telemetry.finish({ id: id2, completedAt: now, outcome: 'success', complete: true, usage: makeUsage({ input: 1, output: 1, total: 2 }) });
  const q = await telemetry.query({ days: 7 });
  assert.ok(Array.isArray(q.realtime.minutes));
  assert.equal(q.realtime.minutes.length, 2);
  const m0 = q.realtime.minutes.find(m => m.minute === Math.floor(base / 60000));
  assert.ok(m0);
  assert.equal(m0.total, 2);
  assert.equal(m0.succeeded, 1);
  const m1 = q.realtime.minutes.find(m => m.minute === Math.floor(now / 60000));
  assert.ok(m1);
  assert.equal(m1.total, 1);
  assert.equal(m1.succeeded, 1);
});

test('telemetry minute buckets: no-request minutes are omitted (frontend fills total=0)', async () => {
  const base = Date.parse('2026-12-09T12:00:00.000Z');
  let now = base;
  const telemetry = createTelemetry({ store: { async read() { return null; }, async write() {} }, now: () => now });
  await telemetry.load();
  const id = await telemetry.begin({ startedAt: base, providerId: 'p', modelId: 'm' });
  await telemetry.finish({ id, completedAt: base, outcome: 'success', complete: true, usage: makeUsage({ input: 1, output: 1, total: 2 }) });
  now = base + 180000;
  const q = await telemetry.query({ days: 7 });
  const minutes = q.realtime.minutes;
  // Gap minutes are omitted from the response (frontend fills them as total=0)
  const gapMinute = Math.floor((base + 60000) / 60000);
  assert.equal(minutes.some(m => m.minute === gapMinute), false, 'gap minute should be omitted');
  // But the minute with data is present
  assert.ok(minutes.some(m => m.minute === Math.floor(base / 60000)));
});

test('telemetry minute buckets cap at 60 and expire old entries', async () => {
  const base = Date.parse('2026-12-09T12:00:00.000Z');
  let now = base;
  const telemetry = createTelemetry({ store: { async read() { return null; }, async write() {} }, now: () => now });
  await telemetry.load();
  for (let i = 0; i < 65; i++) {
    now = base + i * 60000;
    const id = await telemetry.begin({ startedAt: now, providerId: 'p', modelId: 'm' });
    await telemetry.finish({ id, completedAt: now, outcome: 'success', complete: true, usage: makeUsage({ input: 1, output: 1, total: 2 }) });
  }
  const q = await telemetry.query({ days: 7 });
  assert.ok(q.realtime.minutes.length <= 60, 'should cap at 60 minutes');
  const oldest = Math.floor(base / 60000);
  assert.equal(q.realtime.minutes.some(m => m.minute === oldest), false, 'oldest minute should be expired');
});

test('hourly windows compare the same 24 completed UTC hours with honest coverage and metrics', async () => {
  const hourMs = 3600000;
  const now = Date.parse('2026-12-10T12:30:00.000Z');
  const currentEpochHour = Math.floor(now / hourMs);
  const store = { value: null, async read() { return this.value; }, async write(value) { this.value = value; } };
  const telemetry = createTelemetry({ store, now: () => now });
  await telemetry.load();
  async function add(at, { outcome = 'success', tokens = null, elapsedTotalMs = null, firstContentMs = null } = {}) {
    const id = await telemetry.begin({ startedAt: at, providerId: 'p', modelId: 'm' });
    await telemetry.finish({
      id,
      completedAt: at + 1,
      outcome,
      complete: tokens !== null,
      elapsedTotalMs,
      firstContentMs,
      usage: makeUsage({ input: tokens, output: tokens, total: tokens }),
    });
  }
  await add((currentEpochHour - 24) * hourMs + 1000, { tokens: 0, elapsedTotalMs: 10, firstContentMs: 4 });
  await add((currentEpochHour - 1) * hourMs + 2000, { outcome: 'failed', tokens: 7, elapsedTotalMs: 15 });
  await add((currentEpochHour - 1) * hourMs + 3000, { outcome: 'incomplete', elapsedTotalMs: 20 });
  await add((currentEpochHour - 48) * hourMs + 1000, { tokens: 5, elapsedTotalMs: 40, firstContentMs: 12 });
  await add((currentEpochHour - 25) * hourMs + 2000, { outcome: 'aborted' });
  await add(now, { tokens: 3, elapsedTotalMs: 99, firstContentMs: 33 });

  const query = await telemetry.query({ days: 7 });
  const { hourly } = query;
  assert.equal(hourly.windowHours, 48);
  assert.equal(hourly.currentEpochHour, currentEpochHour);
  assert.equal(hourly.currentHour.currentHour, true);
  assert.equal(hourly.currentHour.incompleteHour, true);
  assert.equal(hourly.currentHour.total, 1);
  assert.equal(hourly.currentHour.usage.totalTokens.tokens, 3);
  assert.deepEqual(hourly.windows.recent24h, {
    fromEpochHour: currentEpochHour - 24,
    toEpochHour: currentEpochHour,
    coverageHours: 2,
    observedHours: 2,
    total: 3,
    succeeded: 1,
    failed: 1,
    aborted: 0,
    incomplete: 1,
    unknownUsage: 1,
    usage: { totalTokens: { tokens: 7, knownRequests: 2 } },
    latency: { totalMs: 45, totalSamples: 3, firstContentMs: 4, firstContentSamples: 1 },
  });
  assert.deepEqual(hourly.windows.previous24h, {
    fromEpochHour: currentEpochHour - 48,
    toEpochHour: currentEpochHour - 24,
    coverageHours: 2,
    observedHours: 2,
    total: 2,
    succeeded: 1,
    failed: 0,
    aborted: 1,
    incomplete: 0,
    unknownUsage: 1,
    usage: { totalTokens: { tokens: 5, knownRequests: 1 } },
    latency: { totalMs: 40, totalSamples: 1, firstContentMs: 12, firstContentSamples: 1 },
  });
  await telemetry.flush();
  const reopened = createTelemetry({ store, now: () => now });
  await reopened.load();
  const persisted = (await reopened.query({ days: 7 })).hourly;
  assert.equal(persisted.currentHour.total, 1);
  assert.equal(persisted.windows.recent24h.total, 3);
});

test('hour buckets use UTC epoch boundaries across midnight, DST transition, and epoch zero', async () => {
  const hourMs = 3600000;
  const now = Date.parse('2026-03-09T00:30:00.000Z');
  const telemetry = createTelemetry({ store: { async read() { return null; }, async write() {} }, now: () => now });
  await telemetry.load();
  for (const at of [
    Date.parse('2026-03-08T06:30:00.000Z'),
    Date.parse('2026-03-08T07:30:00.000Z'),
    Date.parse('2026-03-08T23:59:59.999Z'),
    Date.parse('2026-03-09T00:00:00.000Z'),
  ]) {
    const id = await telemetry.begin({ startedAt: at, providerId: 'p', modelId: 'm' });
    await telemetry.finish({ id, completedAt: at + 1, outcome: 'success', complete: true, usage: makeUsage({ input: 0, output: 0, total: 0 }) });
  }
  const query = await telemetry.query({ days: 7 });
  const hours = query.hourly.buckets.map((bucket) => bucket.epochHour);
  assert.ok(hours.includes(Math.floor(Date.parse('2026-03-08T06:30:00.000Z') / hourMs)));
  assert.ok(hours.includes(Math.floor(Date.parse('2026-03-08T07:30:00.000Z') / hourMs)));
  assert.equal(hours.includes(Math.floor(Date.parse('2026-03-08T23:59:59.999Z') / hourMs)), true);
  assert.equal(query.hourly.currentHour.epochHour, Math.floor(Date.parse('2026-03-09T00:00:00.000Z') / hourMs));
  assert.equal(query.daily.find((row) => row.date === '2026-03-08').requests.total, 3);
  assert.equal(query.daily.find((row) => row.date === '2026-03-09').requests.total, 1);

  const epochTelemetry = createTelemetry({ store: { async read() { return null; }, async write() {} }, now: () => 1800000 });
  await epochTelemetry.load();
  const id = await epochTelemetry.begin({ startedAt: 0, providerId: 'p', modelId: 'm' });
  await epochTelemetry.finish({ id, completedAt: 1, outcome: 'success', complete: true, usage: makeUsage({ input: 0, output: 0, total: 0 }) });
  assert.equal((await epochTelemetry.query({ days: 1 })).hourly.currentHour.epochHour, 0);
});

test('hour buckets are capped at 48 complete hours and use recording start time', async () => {
  const hourMs = 3600000;
  const base = Date.parse('2026-12-08T12:00:00.000Z');
  let now = base;
  const telemetry = createTelemetry({ store: { async read() { return null; }, async write() {} }, now: () => now });
  await telemetry.load();
  for (let index = 0; index < 52; index += 1) {
    now = base + index * hourMs + 1000;
    const id = await telemetry.begin({ startedAt: now, providerId: 'p', modelId: 'm' });
    await telemetry.finish({ id, completedAt: now, outcome: 'success', complete: true, usage: makeUsage({ input: 1, output: 1, total: 2 }) });
  }
  const query = await telemetry.query({ days: 7 });
  assert.equal(query.hourly.buckets.length, 48);
  assert.equal(query.hourly.buckets[0].epochHour, Math.floor(base / hourMs) + 3);
  assert.equal(query.hourly.buckets.at(-1).epochHour, Math.floor(base / hourMs) + 50);
  assert.equal(query.hourly.currentHour.epochHour, Math.floor(base / hourMs) + 51);

  const boundary = base + 60 * hourMs;
  const delayed = createTelemetry({ store: { async read() { return null; }, async write() {} }, now: () => boundary + 1000 });
  await delayed.load();
  const id = await delayed.begin({ startedAt: boundary - 1000, providerId: 'p', modelId: 'm' });
  await delayed.finish({ id, completedAt: boundary + 1000, outcome: 'success', complete: true, usage: makeUsage({ input: 1, output: 1, total: 2 }) });
  const delayedHour = (await delayed.query({ days: 1 })).hourly;
  assert.equal(delayedHour.buckets.length, 1);
  assert.equal(delayedHour.buckets[0].epochHour, Math.floor((boundary - 1000) / hourMs));
  assert.equal(delayedHour.currentHour, null);
});

test('hour windows with no persisted activity report zero coverage without fabricated buckets', async () => {
  const now = Date.parse('2026-12-10T12:30:00.000Z');
  const telemetry = createTelemetry({ store: { async read() { return null; }, async write() {} }, now: () => now });
  await telemetry.load();
  const hourly = (await telemetry.query({ days: 1 })).hourly;
  assert.equal(hourly.buckets.length, 0);
  assert.equal(hourly.currentHour, null);
  assert.equal(hourly.windows.recent24h.coverageHours, 0);
  assert.equal(hourly.windows.previous24h.coverageHours, 0);
  assert.equal(hourly.windows.recent24h.total, null);
  assert.equal(hourly.windows.previous24h.total, null);
  assert.equal(hourly.windows.recent24h.latency.totalMs, null);
  assert.equal(hourly.windows.previous24h.latency.firstContentMs, null);
  assert.equal(hourly.windows.recent24h.usage.totalTokens.tokens, null);
  assert.equal(hourly.windows.previous24h.usage.totalTokens.tokens, null);
});

test('runtime recent exposes only observed compaction booleans and never request content', { timeout: 30000 }, async (t) => {
  const fixture = createFixtureServer();
  const upstream = await fixture.start();
  const port = await freePort();
  const provider = {
    ...providerConfig(`http://127.0.0.1:${upstream.address().port}`),
    apiType: 'chat', compactEnabled: true, proxyCompact: true,
  };
  const rt = runtime({
    port, host: '127.0.0.1', autoStart: false, authEnabled: false,
    compactEnabled: true, compactMaxTurns: 30, compactKeepTail: 20,
    toolOutputTrim: true, toolOutputTrimChars: 2000, toolOutputKeepRecent: 15,
    defaultProviderId: 'fixture', providers: [provider],
  });
  t.after(async () => { await rt.close(); await fixture.close(); });
  await rt.call('tools.start');

  const foldedBody = {
    model: 'fixture-folded', fixtureCase: 'folded', stream: false,
    messages: Array.from({ length: 40 }, (_, index) => ({ role: 'user', content: `history-${index}` })),
  };
  await sendRequest(port, '/v1/chat/completions', foldedBody);
  const privateToolOutput = `RUNTIME_COMPACTION_PRIVATE_SENTINEL${'x'.repeat(3000)}`;
  const trimmedBody = {
    model: 'fixture-trimmed', fixtureCase: 'trimmed', stream: false,
    messages: [
      { role: 'assistant', tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call-1', content: privateToolOutput },
      ...Array.from({ length: 15 }, (_, index) => ({ role: 'user', content: `recent-${index}` })),
    ],
  };
  await sendRequest(port, '/v1/chat/completions', trimmedBody);
  await sendRequest(port, '/v1/chat/completions', {
    model: 'fixture-unobserved', fixtureCase: 'unobserved', stream: false,
    messages: [{ role: 'user', content: BODY_SENTINEL }],
  });

  const query = await queryTelemetry(rt);
  const folded = query.recent.find((entry) => entry.modelId === foldedBody.model);
  assert.equal(folded.compacted, true);
  assert.equal(Object.hasOwn(folded, 'trimmed'), false);
  const trimmed = query.recent.find((entry) => entry.modelId === trimmedBody.model);
  assert.equal(trimmed.trimmed, true);
  assert.equal(Object.hasOwn(trimmed, 'compacted'), false);
  const unobserved = query.recent.find((entry) => entry.modelId === 'fixture-unobserved');
  assert.equal(Object.hasOwn(unobserved, 'compacted'), false);
  assert.equal(Object.hasOwn(unobserved, 'trimmed'), false);
  assertNoLeak(JSON.stringify(query.recent), 'RUNTIME_COMPACTION_PRIVATE_SENTINEL');
  assertNoLeak(JSON.stringify(query.recent), BODY_SENTINEL);
});

test('telemetry existing realtime fields are not regressed by minute buckets', async () => {
  const base = Date.parse('2026-12-09T12:00:00.000Z');
  const telemetry = createTelemetry({ store: { async read() { return null; }, async write() {} }, now: () => base });
  await telemetry.load();
  const id = await telemetry.begin({ startedAt: base, providerId: 'p', modelId: 'm' });
  await telemetry.finish({ id, completedAt: base, outcome: 'success', complete: true, usage: makeUsage({ input: 1, output: 1, total: 2 }) });
  const rt = (await telemetry.query({ days: 7 })).realtime;
  assert.equal(rt.windowSeconds, 60);
  assert.equal(rt.rpm, 1);
  assert.equal(rt.knownTpm, 2);
  assert.equal(rt.knownUsageRequests, 1);
  assert.equal(rt.unknownUsageRequests, 0);
  assert.equal(rt.droppedRequests, 0);
  assert.ok(Array.isArray(rt.minutes));
});

test('telemetry connect latency fields are recorded and aggregated', async () => {
  const base = Date.parse('2026-12-09T12:00:00.000Z');
  const telemetry = createTelemetry({ store: { async read() { return null; }, async write() {} }, now: () => base });
  await telemetry.load();
  const id = await telemetry.begin({ startedAt: base, providerId: 'p', modelId: 'm' });
  await telemetry.finish({ id, completedAt: base, outcome: 'success', complete: true, connectMs: 42, tlsMs: 128, usage: makeUsage({ input: 1, output: 1, total: 2 }) });
  const q = await telemetry.query({ days: 7 });
  assert.equal(q.lifetime.latency.connectMs, 42);
  assert.equal(q.lifetime.latency.connectSamples, 1);
  assert.equal(q.lifetime.latency.tlsMs, 128);
  assert.equal(q.lifetime.latency.tlsSamples, 1);
  const entry = q.recent.find(e => e.id === id);
  assert.ok(entry);
  assert.equal(entry.connectMs, 42);
  assert.equal(entry.tlsMs, 128);
});

test('telemetry connect latency: reused connection has no samples', async () => {
  const base = Date.parse('2026-12-09T12:00:00.000Z');
  const telemetry = createTelemetry({ store: { async read() { return null; }, async write() {} }, now: () => base });
  await telemetry.load();
  const id = await telemetry.begin({ startedAt: base, providerId: 'p', modelId: 'm' });
  await telemetry.finish({ id, completedAt: base, outcome: 'success', complete: true, connectMs: null, tlsMs: null, usage: makeUsage({ input: 1, output: 1, total: 2 }) });
  const q = await telemetry.query({ days: 7 });
  assert.equal(q.lifetime.latency.connectMs, 0);
  assert.equal(q.lifetime.latency.connectSamples, 0);
  assert.equal(q.lifetime.latency.tlsMs, 0);
  assert.equal(q.lifetime.latency.tlsSamples, 0);
});
