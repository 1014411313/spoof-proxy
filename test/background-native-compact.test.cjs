'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const readline = require('node:readline');
const path = require('node:path');

const CLOCK_START = Date.UTC(2026, 0, 1);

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

function runtime(stored, options = {}) {
  const env = { ...process.env };
  delete env.AICODE_DATA_DIR;
  const child = spawn(process.execPath, ['-e', `
    const clock = require('node:test').mock.timers;
    clock.enable({ apis: ['Date', 'setTimeout'], now: ${CLOCK_START} });
    process.on('message', (ms) => {
      clock.tick(ms);
      setImmediate(() => process.send(ms));
    });
    require(process.argv[1]);
  `, path.join(__dirname, '../dist/main.js')], {
    cwd: '/', env, stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
  });
  child.stdin.on('error', () => {});
  const files = new Map([['data://config.json', JSON.stringify(stored)]]);
  const pending = new Map();
  const chatMessages = [];
  const stopCalls = [];
  const summaryReads = [];
  const sessionCreates = [];
  const lines = readline.createInterface({ input: child.stdout });
  let seq = 0;
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const send = (message) => {
    if (!child.stdin.writable) return;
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
    if (message.method === 'host.chat.getRunState') {
      return send({ id: message.id, result: { sessionId: message.params.sessionId, run: options.runState || { running: false } } });
    }
    if (message.method === 'host.chat.listMessages') {
      summaryReads.push(message.params);
      return send({ id: message.id, result: { sessionId: message.params.sessionId, hasMore: false, messages: options.messages || [] } });
    }
    if (message.method === 'host.chat.createSession') {
      sessionCreates.push(message.params);
      return send({ id: message.id, result: { session: options.nextSession } });
    }
    if (message.method === 'host.chat.sendMessage') {
      chatMessages.push(message.params);
      if (options.sendMessageError) {
        return send({ id: message.id, error: { code: 'CHAT_UI_UNAVAILABLE', message: '聊天页不可用' } });
      }
      return send({ id: message.id, result: { sessionId: message.params.sessionId, accepted: true } });
    }
    if (message.method === 'host.chat.stop') {
      stopCalls.push(message.params);
      return send({ id: message.id, result: { sessionId: message.params.sessionId, accepted: true } });
    }
    if (message.method === 'host.notify') return send({ id: message.id, result: {} });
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
    chatMessages,
    stopCalls,
    summaryReads,
    sessionCreates,
    files,
    async tick(ms) {
      const ack = once(child, 'message');
      child.send(ms);
      assert.equal((await ack)[0], ms);
    },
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
    savedCompaction() { return JSON.parse(files.get('data://runtime-compaction.json')); },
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
  const items = [];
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

async function setup(t, options = {}) {
  const received = [];
  const upstream = await listen(async (req, res) => {
    const raw = await readBody(req);
    let body = null;
    if (raw.length) {
      try { body = JSON.parse(raw.toString('utf8')); } catch (_) {}
    }
    received.push({ headers: req.headers, body });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('data: {"type":"response.completed","response":{"id":"resp_bg","status":"completed","output":[]}}\n\n');
  });
  const port = await freePort();
  const rt = runtime({
    port, autoStart: false, compactEnabled: false, contextHint: false,
    defaultProviderId: 'codex',
    ...options.config,
    providers: [{ ...provider('codex', `http://127.0.0.1:${upstream.address().port}/v1`), ...options.provider }],
  }, options);
  t.after(async () => {
    await rt.close();
    await new Promise((resolve) => upstream.close(resolve));
  });
  await rt.call('tools.start');
  return { rt, received, port };
}

async function observe(port, sessionId, input, extra = {}) {
  const res = await request(port, '/v1/responses', { model: 'gpt-6.1-sol', input, stream: false, ...extra }, {
    headers: { 'x-aicode-session-id': sessionId },
  });
  assert.equal(res.status, 200);
}

async function state(rt, sessionId) {
  const { compaction } = await rt.call('ui.getState', { sessionId });
  assert.equal(compaction.sessionId, sessionId);
  return compaction;
}

function finish(rt, sessionId, runId, status = 'success') {
  return rt.call('hooks.compactionRunFinished', { sessionId, runId, status });
}

test('后台按 44 条文字及独立工具轮次累计，89 不触发，90 仅在任务完成后压缩', async (t) => {
  const { rt, port } = await setup(t);
  const sessionId = 'tool-only-turns';
  const input = [...turnHistory(44), { role: 'user', content: '继续' }];
  for (let i = 1; i <= 46; i++) {
    for (const suffix of ['a', 'b']) input.push({ type: 'function_call', call_id: suffix + i, name: 'lookup', arguments: '{}' });
    for (const suffix of ['b', 'a']) input.push({ type: 'function_call_output', call_id: suffix + i, output: 'ok' });
    if (i === 45) {
      await observe(port, sessionId, input);
      assert.equal((await state(rt, sessionId)).assistantCount, 89);
      await finish(rt, sessionId, 'below');
      assert.deepEqual(rt.chatMessages, []);
    }
  }
  await observe(port, sessionId, input);
  const current = await state(rt, sessionId);
  assert.equal(current.assistantCount, 90);
  assert.equal(current.threshold, 90);
  assert.equal(current.recovery.state, 'queued');
  assert.deepEqual(rt.chatMessages, []);
  await finish(rt, sessionId, 'reached');
  assert.deepEqual(rt.chatMessages, [{ sessionId, text: '/compress' }]);
  assert.deepEqual(rt.stopCalls, []);
});

test('后台自动压缩：旧守卫按默认 90 条触发，89 条不发，按会话隔离且只在非取消的 run.finished 发送', { timeout: 30000 }, async (t) => {
  const { rt, port } = await setup(t);
  const sessionId = 'bg-session-A';
  const other = 'bg-session-B';
  const input = turnHistory(87);
  input.push(
    { type: 'message', role: 'assistant', content: '' },
    { type: 'message', role: 'assistant', content: [], tool_calls: [{ id: 'call_a', type: 'function', function: { name: 'lookup', arguments: '{}' } }] },
    { type: 'function_call_output', call_id: 'call_a', output: '工具结果' },
    { role: 'tool', tool_call_id: 'call_a', content: '工具消息' },
    { type: 'message', role: 'user', content: '继续任务' },
  );
  await observe(port, sessionId, input);
  await finish(rt, sessionId, 'below');
  assert.deepEqual(rt.chatMessages, [], '89 条已超过旧阈值 88，但仍未达到默认值 90');
  const below = await state(rt, sessionId);
  assert.equal(below.assistantCount, 89);
  assert.equal(below.autoCompact, true);
  assert.equal(below.threshold, 90);
  assert.equal(below.thresholdReached, false);
  assert.equal(below.rounds, 1);

  input.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '归档摘要：保留进度' }] });
  await observe(port, sessionId, input);
  const unknown = await state(rt, other);
  assert.equal(unknown.assistantCount, null);
  assert.equal(unknown.autoCompact, null);
  assert.equal(unknown.thresholdReached, false);
  await observe(port, other, [{ type: 'message', role: 'user', content: '只有用户消息' }]);
  await finish(rt, other, 'other');
  assert.equal((await state(rt, other)).assistantCount, 0);
  await finish(rt, sessionId, 'cancel-a', 'cancelled');
  await observe(port, sessionId, input);
  await finish(rt, sessionId, 'cancel-b', 'canceled');
  assert.deepEqual(rt.chatMessages, [], '请求本身、其他会话、取消的任务均不得触发');
  const reached = await state(rt, sessionId);
  assert.equal(reached.assistantCount, 90);
  assert.equal(reached.thresholdReached, true);
  assert.equal(reached.rounds, 1, '请求数与取消次数均不计入成功任务数');
  await finish(rt, sessionId, 'no-new-request', 'error');
  assert.deepEqual(rt.chatMessages, [], '取消后不能凭上次请求的排队状态补发压缩');

  await observe(port, sessionId, input);
  assert.deepEqual(rt.chatMessages, [], '90 条也要等待对应任务完成');
  const hooked = await finish(rt, sessionId, 'run-1');
  assert.match(hooked.logs[0], /后台监控/);
  assert.deepEqual(rt.chatMessages, [{ sessionId, text: '/compress' }]);
  assert.deepEqual(rt.stopCalls, [], '主动压缩不能停止会话');
  const pending = rt.savedCompaction().sessions[sessionId].pendingCompaction;
  assert.ok(pending && /^bg-/.test(pending.operationId));
  assert.equal(pending.delivery, 'sent');
  assert.equal((await state(rt, sessionId)).rounds, 2);
  await finish(rt, sessionId, 'run-2');
  assert.equal(rt.chatMessages.length, 1, '待确认压缩期间不重复发送');
});

test('后台自动压缩：旧任务重复结束不能触发新请求的压缩', async t => {
  const { rt, port } = await setup(t);
  const sessionId = 'bg-duplicate';
  await observe(port, sessionId, turnHistory(89));
  await finish(rt, sessionId, 'first');
  await observe(port, sessionId, turnHistory(90));
  await finish(rt, sessionId, 'first');
  assert.deepEqual(rt.chatMessages, []);
  assert.equal((await state(rt, sessionId)).recovery.state, 'queued');
  await finish(rt, sessionId, 'second');
  assert.deepEqual(rt.chatMessages, [{ sessionId, text: '/compress' }]);
});

test('后台自动压缩：子任务迟到的取消和完成不消费新一轮的排队状态', async t => {
  const { rt, port } = await setup(t);
  const sessionId = 'bg-late';
  await rt.call('hooks.boot', { sessionId, runId: 'current', scope: 'subagent' });
  await observe(port, sessionId, turnHistory(90));
  await finish(rt, sessionId, 'older', 'cancelled');
  await finish(rt, sessionId, 'previous');
  assert.deepEqual(rt.chatMessages, []);
  assert.equal((await state(rt, sessionId)).recovery?.state, 'queued');
  await finish(rt, sessionId, 'current');
  assert.deepEqual(rt.chatMessages, [{ sessionId, text: '/compress' }]);
});

test('后台自动压缩：重复确认不清空压缩后重新统计的助手消息和成功任务', async t => {
  const { rt, port } = await setup(t);
  const sessionId = 'bg-late-confirm';
  const confirmed = { sessionId, runId: 'compact-old', compacted: true };
  await rt.call('hooks.compactionConfirmed', confirmed);
  await observe(port, sessionId, turnHistory(18));
  await finish(rt, sessionId, 'after');
  await rt.call('hooks.compactionConfirmed', confirmed);
  const next = await state(rt, sessionId);
  assert.equal(next.assistantCount, 18);
  assert.equal(next.rounds, 1);
});

for (const [runId, extra] of [
  ['previous_response_id', { previous_response_id: 'resp_prev' }],
  ['conversation', { conversation: 'conv_prev' }],
  ['item_reference', { input: [...turnHistory(90), { type: 'item_reference', id: 'msg_prev' }] }],
]) {
  test(`后台自动压缩：${runId} 仅包含部分历史，不按旧计数或当前片段触发`, { timeout: 30000 }, async (t) => {
    const { rt, port } = await setup(t, { provider: { autoCompact: true } });
    const sessionId = 'bg-session-partial';
    await observe(port, sessionId, turnHistory(90));
    assert.equal((await state(rt, sessionId)).thresholdReached, true);
    await observe(port, sessionId, turnHistory(1), extra);
    const partial = await state(rt, sessionId);
    assert.equal(partial.assistantCount, null, runId);
    assert.equal(partial.autoCompact, true);
    assert.equal(partial.thresholdReached, false);
    await finish(rt, sessionId, runId);
    assert.deepEqual(rt.chatMessages, [], runId);
  });
}

test('后台自动压缩：无助手消息也在确认后继续一次，先标为未知，再按新请求 77+1 重新计数且冷却防重', { timeout: 30000 }, async (t) => {
  const { rt, port } = await setup(t, { provider: { autoCompact: true } });
  const sessionId = 'bg-session-confirm';
  const other = 'bg-session-other';
  await observe(port, other, turnHistory(3));
  await observe(port, sessionId, turnHistory(90));
  await finish(rt, sessionId, 'run-1');
  assert.deepEqual(rt.chatMessages, [{ sessionId, text: '/compress' }]);
  const confirm = () => rt.call('hooks.compactionConfirmed', { sessionId, runId: 'run-3', compacted: true });
  await confirm();
  await confirm();
  assert.equal(rt.savedCompaction().sessions[sessionId].pendingCompaction, null);
  const confirmed = await state(rt, sessionId);
  assert.equal(confirmed.assistantCount, null, '确认后尚未看到新历史，不能假定为零');
  assert.equal(confirmed.thresholdReached, false);
  assert.equal(confirmed.rounds, 0);
  assert.equal((await state(rt, other)).assistantCount, 3, '确认不清除其他会话的观测值');
  const sent = [{ sessionId, text: '/compress' }, { sessionId, text: '继续' }];
  assert.deepEqual(rt.chatMessages, sent, '重复确认只发送一次「继续」');

  const after = turnHistory(77);
  await observe(port, sessionId, after);
  assert.equal((await state(rt, sessionId)).assistantCount, 77);
  after.push({ type: 'message', role: 'assistant', content: '压缩摘要：已完成前序任务' });
  await observe(port, sessionId, after);
  const next = await state(rt, sessionId);
  assert.equal(next.assistantCount, 78, '下一请求按 77 条历史和 1 条摘要重新计数');
  assert.equal(next.thresholdReached, false);
  await finish(rt, sessionId, 'run-4');
  assert.deepEqual(rt.chatMessages, sent, '新历史未达阈值');
  await observe(port, sessionId, turnHistory(90));
  assert.equal((await state(rt, sessionId)).thresholdReached, true);
  await finish(rt, sessionId, 'run-5');
  assert.deepEqual(rt.chatMessages, sent, '冷却期内即使再次达到阈值也不能重发');
});

const summary = {
  sessionId: 'bg-session-handoff', runId: 'compress-run', isContextSummary: true,
  timestamp: CLOCK_START + 1, content: '模拟摘要',
};
const nextSession = { id: 'next', providerId: 'codex', modelId: 'gpt-6.1-sol' };

for (const [name, fixture, expected] of [
  ['同一轮唯一新摘要且连接、模型一致，只发送一次摘要', {
    messages: [{ ...summary, runId: 'other', content: '其他轮次' }, summary],
  }, 'sent'],
  ['确认缺少 runId 不读取摘要', { runId: null }, 'no-read'],
  ['摘要属于别的会话', { messages: [{ ...summary, sessionId: 'other' }] }, 'no-create'],
  ['摘要属于别的轮次', { messages: [{ ...summary, runId: 'other' }] }, 'no-create'],
  ['普通消息不能冒充摘要', { messages: [{ ...summary, isContextSummary: false }] }, 'no-create'],
  ['压缩前的旧摘要', { messages: [{ ...summary, timestamp: CLOCK_START - 1 }] }, 'no-create'],
  ['存在两条匹配摘要时不猜测', { messages: [summary, { ...summary, content: '另一份摘要' }] }, 'no-create'],
  ['新会话连接不匹配', { nextSession: { ...nextSession, providerId: 'other' } }, 'no-send'],
  ['新会话模型不匹配', { nextSession: { ...nextSession, modelId: 'other' } }, 'no-send'],
]) {
  test(`主动压缩新会话续接：${name}`, { timeout: 30000 }, async (t) => {
    const { rt, port } = await setup(t, {
      provider: { autoCompact: true, continueInNewSession: true },
      messages: [summary], nextSession, ...fixture,
    });
    const { sessionId } = summary;
    await observe(port, sessionId, turnHistory(90));
    await finish(rt, sessionId, 'ordinary');
    assert.deepEqual(rt.chatMessages, [{ sessionId, text: '/compress' }]);
    assert.deepEqual(rt.summaryReads, []);
    const confirmed = { sessionId, compacted: true };
    if (fixture.runId !== null) confirmed.runId = summary.runId;
    await rt.call('hooks.compactionConfirmed', confirmed);
    await rt.call('hooks.compactionConfirmed', confirmed);
    assert.deepEqual(rt.summaryReads.map(call => call.sessionId), expected === 'no-read' ? [] : [sessionId]);
    assert.equal(rt.sessionCreates.length, expected === 'sent' || expected === 'no-send' ? 1 : 0);
    const sent = [{ sessionId, text: '/compress' }];
    if (expected === 'sent') sent.push({ sessionId: nextSession.id, text: summary.content });
    assert.deepEqual(rt.chatMessages, sent, '不发「继续」，仅允许将核实的摘要发到目标会话');
  });
}

test('后台自动压缩：明确开启优先于旧全局关闭及原生、守卫均关，使用全局自定义阈值', { timeout: 30000 }, async (t) => {
  const { rt, port } = await setup(t, {
    config: { nativeCompactBackground: false, nativeCompactInterval: 78 },
    provider: { autoCompact: true, nativeCompact: false, assistantTurnGuard: false },
  });
  const sessionId = 'bg-session-custom';
  await observe(port, sessionId, turnHistory(77));
  await finish(rt, sessionId, 'below');
  assert.deepEqual(rt.chatMessages, []);
  await observe(port, sessionId, turnHistory(78));
  const observed = await state(rt, sessionId);
  assert.equal(observed.autoCompact, true);
  assert.equal(observed.threshold, 78);
  assert.equal(observed.thresholdReached, true);
  assert.deepEqual(rt.chatMessages, []);
  await finish(rt, sessionId, 'failed-run', 'error');
  assert.deepEqual(rt.chatMessages, [{ sessionId, text: '/compress' }]);
  assert.equal((await state(rt, sessionId)).rounds, 1, '非取消的失败任务可触发压缩，但不算成功任务');
});

test('后台自动压缩：成功任务数达到阈值但实际 assistant 条数不足，不触发', { timeout: 30000 }, async (t) => {
  const { rt, port } = await setup(t, { config: { nativeCompactInterval: 2 }, provider: { autoCompact: true } });
  const sessionId = 'bg-session-rounds';
  await observe(port, sessionId, turnHistory(1));
  await finish(rt, sessionId, 'first');
  await finish(rt, sessionId, 'second');
  const observed = await state(rt, sessionId);
  assert.equal(observed.rounds, 2);
  assert.equal(observed.assistantCount, 1);
  assert.equal(observed.thresholdReached, false);
  assert.deepEqual(rt.chatMessages, []);
});

for (const [name, provider, config, enabled] of [
  ['旧配置原生开、守卫关', { nativeCompact: true, assistantTurnGuard: false }, {}, true],
  ['旧配置原生和守卫都关', { nativeCompact: false, assistantTurnGuard: false }, {}, false],
  ['旧配置全局关闭', { nativeCompact: true, assistantTurnGuard: true }, { nativeCompactBackground: false }, false],
  ['明确关闭覆盖原生和守卫均开', { autoCompact: false, nativeCompact: true, assistantTurnGuard: true }, {}, false],
]) {
  test(`后台自动压缩：${name}`, { timeout: 30000 }, async (t) => {
    const { rt, port } = await setup(t, { provider, config });
    const sessionId = 'bg-session-switch';
    await observe(port, sessionId, turnHistory(90));
    await finish(rt, sessionId, 'run-1');
    assert.deepEqual(rt.chatMessages, enabled ? [{ sessionId, text: '/compress' }] : []);
    assert.deepEqual(rt.stopCalls, []);
    const observed = await state(rt, sessionId);
    assert.equal(observed.assistantCount, 90);
    assert.equal(observed.autoCompact, enabled);
    assert.equal(observed.thresholdReached, true, '达到阈值和是否允许自动压缩是两个独立状态');
  });
}

test('后台自动压缩：发送失败时释放登记并留运行日志', { timeout: 30000 }, async (t) => {
  const { rt, port } = await setup(t, { sendMessageError: true });
  await observe(port, 'bg-session-C', turnHistory(90));
  await rt.call('hooks.compactionRunFinished', { sessionId: 'bg-session-C', runId: 'run-1', status: 'success' });
  assert.equal(rt.chatMessages.length, 1);
  assert.equal(rt.savedCompaction().sessions['bg-session-C'].pendingCompaction, null, '未发送成功不保留待确认登记');
  const logs = JSON.parse(rt.files.get('data://runtime-logs.json')).entries;
  assert.ok(logs.some((entry) => entry.event === 'background-compact' && /失败/.test(entry.message)));
});

test('普通 bg- 自动压缩：旧引擎代理确认成功即发送一次「继续」，迟到回调不重发', { timeout: 30000 }, async (t) => {
  const { rt, port } = await setup(t);
  const sessionId = 'bg-session-E';
  const headers = { 'x-aicode-session-id': sessionId };
  await observe(port, sessionId, turnHistory(90));
  await finish(rt, sessionId, 'run-1');
  const command = { sessionId, text: '/compress' };
  assert.deepEqual(rt.chatMessages, [command]);
  assert.match(rt.savedCompaction().sessions[sessionId].pendingCompaction.operationId, /^bg-/);
  const compaction = await request(port, '/v1/responses', {
    model: 'gpt-6.1-sol',
    instructions: '你是一个上下文压缩引擎。请输出接手摘要。',
    input: turnHistory(5),
  }, { headers });
  assert.equal(compaction.status, 200);
  assert.equal((await state(rt, sessionId)).assistantCount, 90, '压缩材料不覆盖之前的真实计数');
  const confirm = () => rt.call('hooks.compactionConfirmed', { sessionId, runId: 'late-hook', compacted: true });
  await assertContinuedOnce({ rt, sessionId, command, confirm }, 3000);
});

test('续接统计：历史摘要、工具结果和用户问题里的压缩关键词不改变普通请求', async t => {
  const { rt, port, received, sessionId, send, runId, confirm } = await setupHandoff(t);
  await send(90);
  await finish(rt, sessionId, runId);
  await confirm();
  const before = (await state(rt, sessionId)).lastConfirmedAt;
  for (const extra of [
    { role: 'assistant', content: '交接：排查 history-material 误判及上下文检查点压缩。' },
    { role: 'user', content: '请检查 history-material 为什么出现' },
    { type: 'function_call_output', call_id: 'read', content: [{ text: '上下文检查点压缩' }] },
  ]) {
    const input = [extra, ...turnHistory(2), { role: 'user', content: '继续' }];
    await observe(port, sessionId, input, extra.role === 'user' ? { instructions: '请解释上下文压缩引擎的触发时机。' } : {});
    assert.notEqual(received.at(-1).headers['x-openai-subagent'], 'compact');
    await rt.tick(3100);
    const next = await state(rt, sessionId);
    assert.equal(next.assistantCount, extra.role === 'assistant' ? 3 : 2);
    assert.equal(next.lastConfirmedAt, before);
  }
  assert.deepEqual(rt.chatMessages.map(m => m.text), ['/compress', '继续']);
});

test('续接统计：压缩回包后先到达的新普通请求不能被延迟确认清空', async t => {
  const { rt, port } = await setup(t);
  const sessionId = 'newer-than-compression';
  await observe(port, sessionId, turnHistory(3), { instructions: '你是上下文压缩引擎。' });
  await observe(port, sessionId, turnHistory(4));
  await rt.tick(3100);
  assert.equal((await handoffState({rt, sessionId}, 0)).assistantCount, 4);
});

test('续接统计：归一化剔除 system 后仍按原请求识别压缩，保留压缩前计数', async t => {
  const { rt, port, received } = await setup(t);
  const sessionId = 'compression-system';
  await observe(port, sessionId, turnHistory(90));
  await finish(rt, sessionId, 'ordinary');
  await observe(port, sessionId, turnHistory(4), { system: '你是上下文压缩引擎。请输出接手摘要。' });
  assert.equal(received.at(-1).headers['x-openai-subagent'], 'compact');
  assert.equal((await state(rt, sessionId)).assistantCount, 90);
  await handoffState({ rt, sessionId }, 3000);
  assert.equal(rt.savedCompaction().sessions[sessionId].pendingCompaction, null);
  await observe(port, sessionId, turnHistory(6));
  await rt.call('hooks.compactionConfirmed', { sessionId, runId: 'late-hook', compacted: true });
  assert.equal((await state(rt, sessionId)).assistantCount, 6);
  assert.deepEqual(rt.chatMessages, [{ sessionId, text: '/compress' }, { sessionId, text: '继续' }]);
});

test('手动压缩：压缩请求本身不折叠也不记数，代理和宿主确认均不续发', { timeout: 30000 }, async (t) => {
  const { rt, received, port } = await setup(t);
  const headers = { 'x-aicode-session-id': 'bg-session-D' };
  const compactionInput = turnHistory(96);
  const compactionBody = {
    model: 'gpt-6.1-sol',
    instructions: '你是一个上下文压缩引擎。请输出接手摘要。',
    input: compactionInput,
    stream: false,
  };
  const res = await request(port, '/v1/responses', compactionBody, { headers });
  assert.equal(res.status, 200);
  const sent = received.at(-1).body;
  const assistants = sent.input.filter((item) => item.role === 'assistant');
  assert.equal(assistants.length, 96, '压缩请求不得被 100 轮守卫折叠');
  await rt.call('hooks.compactionRunFinished', { sessionId: 'bg-session-D', runId: 'run-1', status: 'success' });
  assert.equal(rt.chatMessages.length, 0, '压缩请求不记录 assistant 条数');
  assert.equal((await state(rt, 'bg-session-D')).assistantCount, null);
  const current = await handoffState({ rt, sessionId: 'bg-session-D' }, 3000);
  assert.ok(current.lastConfirmedAt);
  await rt.call('hooks.compactionConfirmed', { sessionId: 'bg-session-D', runId: 'run-1', compacted: true });
  assert.deepEqual(rt.chatMessages, []);
  assert.deepEqual(rt.sessionCreates, []);
});

async function setupHandoff(t, { scope = 'main', autoCompact = true, message = {}, continueInNewSession = false, runState } = {}) {
  const sessionId = 'handoff-' + scope;
  const runId = 'work-1';
  const messages = [{ sessionId, runId, role: 'assistant', timestamp: CLOCK_START + 1, content: '【聚流待续】\n进度与下一步', ...message }];
  const { rt, port, received } = await setup(t, {
    provider: { autoCompact, continueInNewSession }, messages, runState, nextSession,
  });
  const boot = await rt.call('hooks.boot', { sessionId, runId, scope });
  assert.equal(boot.ok, true);
  return {
    rt, port, sessionId, runId, messages, received,
    async send(count, { partial = false, missingOutput = false } = {}) {
      const input = turnHistory(count);
      const call = { type: 'function_call', call_id: 'lookup-' + count, name: 'lookup', arguments: '{}' };
      if (missingOutput) input.push({ ...call, call_id: 'unanswered' });
      input.push(call, { type: 'function_call_output', call_id: call.call_id, output: 'ok' });
      await observe(port, sessionId, input, {
        instructions: '保留原始指令。', tool_choice: 'auto',
        tools: [{ type: 'function', name: 'lookup', description: '查询', parameters: { type: 'object', properties: {} } }],
        ...(partial ? { previous_response_id: 'resp_previous' } : {}),
      });
      const current = await state(rt, sessionId);
      assert.equal(current.assistantCount, partial ? null : count, '末尾文字与连续工具调用同属一轮');
      assert.equal(current.autoCompact, autoCompact);
      assert.deepEqual(rt.chatMessages, []);
      assert.deepEqual(rt.stopCalls, []);
      return { body: received.at(-1).body, current };
    },
    confirm: () => rt.call('hooks.compactionConfirmed', { sessionId, runId: 'compress-1', compacted: true }),
  };
}

const FIRST_SUMMARY_CHECK = 5000;
const NEXT_SUMMARY_CHECK = 15000;

async function pendingHandoff(t, { background = false, ...options } = {}) {
  const handoff = await setupHandoff(t, options);
  const { rt, sessionId, runId, send, port } = handoff;
  if (background) {
    await observe(port, sessionId, turnHistory(90));
    assert.equal((await state(rt, sessionId)).recovery.state, 'queued');
    assert.deepEqual(rt.chatMessages, []);
  } else {
    await send(90);
  }
  await rt.tick(2);
  await finish(rt, sessionId, runId);
  const pending = rt.savedCompaction().sessions[sessionId].pendingCompaction;
  assert.match(pending.operationId, background ? /^bg-/ : /^handoff-/);
  assert.equal(pending.delivery, 'sent');
  assert.equal(pending.runId, null);
  const command = { sessionId, text: '/compress' };
  assert.deepEqual(rt.chatMessages, [command]);
  assert.equal((await state(rt, sessionId)).recovery.state, 'pending');
  const fresh = { sessionId, role: 'assistant', isContextSummary: true, timestamp: pending.startedAt + 1, content: summary.content };
  return { ...handoff, command, fresh, startedAt: pending.startedAt, initialReads: rt.summaryReads.length };
}

async function handoffState({ rt, sessionId }, ms, expected) {
  if (ms) await rt.tick(ms);
  let current;
  for (let i = 0; i < 24; i++) {
    current = await state(rt, sessionId);
    if (expected && current.recovery?.state === expected) break;
  }
  return current;
}

async function assertContinuedOnce(handoff, ms) {
  const { rt, sessionId, command, confirm } = handoff;
  const current = await handoffState(handoff, ms, 'continued');
  assert.equal(current.recovery?.state, 'continued');
  assert.ok(current.lastConfirmedAt);
  assert.equal(current.assistantCount, null);
  assert.equal(rt.savedCompaction().sessions[sessionId].pendingCompaction, null);
  const sent = [command, { sessionId, text: '继续' }];
  assert.deepEqual(rt.chatMessages, sent);
  await confirm();
  await handoffState(handoff, NEXT_SUMMARY_CHECK);
  assert.deepEqual(rt.chatMessages, sent, '迟到的确认和后续检查均不得重复续接');
  assert.deepEqual(rt.sessionCreates, []);
  assert.deepEqual(rt.stopCalls, []);
}

async function pendingBackground(t, message = {}) {
  const pending = await pendingHandoff(t, { background: true, message: { content: '任务已完成。', ...message } });
  const { rt, sessionId, startedAt, messages, fresh } = pending;
  assert.deepEqual(rt.summaryReads, []);
  messages.push(
    { sessionId, role: 'user', timestamp: startedAt + 1, content: '压缩标记', isCompactionMarker: true },
    { ...fresh, timestamp: startedAt + 2 },
  );
  return pending;
}

for (const content of ['任务已完成。', '请回复选项。']) {
  test(`普通 bg- 自动压缩：12:01 无工具边界、无回调，回复「${content}」也凭标记和新摘要继续一次`, async t => {
    const pending = await pendingBackground(t, { content });
    const { rt, command } = pending;
    await rt.tick(FIRST_SUMMARY_CHECK - 1);
    assert.deepEqual(rt.summaryReads, []);
    assert.deepEqual(rt.chatMessages, [command]);
    await assertContinuedOnce(pending, 1);
  });
}

test('普通 bg- 自动压缩：用户主动取消压缩后，新摘要与迟到确认均不续发', async t => {
  const pending = await pendingBackground(t);
  const { rt, sessionId, command, confirm } = pending;
  await rt.call('hooks.boot', { sessionId, runId: 'compress-1', scope: 'main' });
  await rt.call('hooks.compactionRunFinished', { sessionId, runId: 'compress-1', status: 'cancelled', isCompaction: true });
  assert.equal(rt.savedCompaction().sessions[sessionId].pendingCompaction, null);
  await handoffState(pending, FIRST_SUMMARY_CHECK);
  await confirm();
  await handoffState(pending, NEXT_SUMMARY_CHECK);
  assert.deepEqual(rt.chatMessages, [command]);
  assert.deepEqual(rt.stopCalls, []);
});

for (const [name, message, user] of [
  ['用户另发消息', {}, true],
  ['助手消息属于另一任务', { runId: 'other' }, false],
  ['助手消息早于请求', { timestamp: CLOCK_START - 1 }, false],
]) {
  test(`普通 bg- 自动压缩：${name}，即使确认新摘要也不续发`, async t => {
    const pending = await pendingBackground(t, message);
    const { rt, sessionId, messages, startedAt, command, confirm } = pending;
    if (user) messages.push({ role: 'user', sessionId, content: '新的请求', timestamp: startedAt + 3 });
    const current = await handoffState(pending, FIRST_SUMMARY_CHECK, 'unconfirmed');
    assert.ok(current.lastConfirmedAt);
    assert.equal(current.recovery?.state, 'unconfirmed');
    assert.equal(rt.savedCompaction().sessions[sessionId].pendingCompaction, null);
    await confirm();
    assert.deepEqual(rt.chatMessages, [command]);
  });
}

test('普通 bg- 自动压缩：已有新普通请求，旧摘要与迟到确认不得续发或清空新计数', async t => {
  const pending = await pendingBackground(t);
  const { rt, sessionId, port, command, confirm } = pending;
  await rt.tick(3);
  await observe(port, sessionId, turnHistory(4));
  await handoffState(pending, FIRST_SUMMARY_CHECK - 3);
  await confirm();
  assert.equal((await state(rt, sessionId)).assistantCount, 4);
  assert.deepEqual(rt.chatMessages, [command]);
  assert.deepEqual(rt.stopCalls, []);
});

for (const [name, later, resume] of [
  ['压缩前的待续标记可见', {}, true],
  ['助手消息属于另一任务', { runId: 'other' }, false],
  ['助手消息迟于压缩开始', { timestamp: CLOCK_START + 4, content: '任务已完成。' }, true],
  ['助手正在等待用户选择', { content: '请回复选项。' }, true],
  ['没有普通助手消息', null, true],
  ['用户已经插话', { role: 'user', content: '继续' }, false],
]) {
  test(`交接摘要：确认前不读标记，${name}时${resume ? '继续一次' : '不代发'}`, async t => {
    const handoff = await setupHandoff(t);
    const { rt, sessionId, runId, messages, send } = handoff;
    const [marker] = messages.splice(0);
    await send(90);
    await rt.tick(2);
    await finish(rt, sessionId, runId);
    const command = { sessionId, text: '/compress' };
    assert.deepEqual(rt.chatMessages, [command]);
    assert.deepEqual(rt.summaryReads, [], '任务结束时不预读助手消息');
    if (later) messages.push({ ...marker, runId: undefined, ...later });
    messages.push(
      { role: 'user', timestamp: CLOCK_START + 3, content: '压缩标记', isCompactionMarker: true },
      { role: 'assistant', timestamp: CLOCK_START + 5, content: '【聚流待续】\n摘要里的文字', isContextSummary: true },
    );
    if (resume) return assertContinuedOnce({ ...handoff, command }, FIRST_SUMMARY_CHECK);
    const current = await handoffState(handoff, FIRST_SUMMARY_CHECK, 'unconfirmed');
    assert.ok(current.lastConfirmedAt);
    assert.equal(current.recovery?.state, 'unconfirmed');
    assert.deepEqual(rt.chatMessages, [command]);
  });
}

test('交接摘要：没有回调或代理回执，发送 5 秒后凭唯一无 runId 新摘要继续一次', async t => {
  const handoff = await pendingHandoff(t);
  const { rt, messages, fresh, initialReads, command } = handoff;
  messages.push(fresh);
  await rt.tick(FIRST_SUMMARY_CHECK - 1);
  assert.equal(rt.summaryReads.length, initialReads);
  assert.deepEqual(rt.chatMessages, [command]);
  await assertContinuedOnce(handoff, 1);
});

for (const userMessage of [false, true]) {
  test(`交接摘要：宿主以 user 保存压缩标记，${userMessage ? '另有真人消息时不代发' : '只有标记与新摘要时继续'}`, async t => {
    const handoff = await pendingHandoff(t);
    const { rt, messages, startedAt, command, sessionId } = handoff;
    messages.push(
      { id: 'marker', role: 'user', timestamp: startedAt + 1, content: '压缩标记', isCompactionMarker: true },
      { id: 'summary', role: 'assistant', timestamp: startedAt + 2, content: '未完任务摘要', isContextSummary: true },
    );
    if (userMessage) messages.push({ role: 'user', timestamp: startedAt + 3, content: '压缩标记', isCompactionMarker: false });
    if (!userMessage) return assertContinuedOnce(handoff, FIRST_SUMMARY_CHECK);
    const current = await handoffState(handoff, FIRST_SUMMARY_CHECK, 'unconfirmed');
    assert.equal(current.recovery.state, 'unconfirmed');
    assert.equal(rt.savedCompaction().sessions[sessionId].pendingCompaction, null);
    assert.deepEqual(rt.chatMessages, [command]);
  });
}

test('交接摘要：已完成的任务也在新摘要确认后继续一次，不残留压缩中', async t => {
  const handoff = await pendingHandoff(t, { message: { content: '任务已完成。' } });
  handoff.messages.push(handoff.fresh);
  await assertContinuedOnce(handoff, FIRST_SUMMARY_CHECK);
});

test('交接摘要：首次检查只有旧摘要，15 秒后重新检查并凭迟到的新摘要继续一次', async t => {
  const handoff = await pendingHandoff(t);
  const { rt, messages, fresh, startedAt, sessionId, initialReads, command } = handoff;
  messages.push({ ...fresh, timestamp: startedAt - 1 });
  const first = await handoffState(handoff, FIRST_SUMMARY_CHECK);
  assert.equal(first.lastConfirmedAt, null);
  assert.ok(rt.summaryReads.slice(initialReads).some(read => read.sessionId === sessionId));
  const reads = rt.summaryReads.length;
  messages.push({ ...fresh, timestamp: startedAt + FIRST_SUMMARY_CHECK + 1 });
  await rt.tick(NEXT_SUMMARY_CHECK - 1);
  assert.equal(rt.summaryReads.length, reads);
  assert.deepEqual(rt.chatMessages, [command]);
  await assertContinuedOnce(handoff, 1);
});

test('交接摘要：无 runId 的 compacted=true 回调配合新摘要即可继续一次', async t => {
  const handoff = await pendingHandoff(t);
  const { rt, sessionId, messages, fresh } = handoff;
  await rt.tick(2);
  messages.push(fresh);
  await rt.call('hooks.compactionConfirmed', { sessionId, compacted: true });
  await assertContinuedOnce(handoff, 0);
});

for (const [name, fixtures] of [
  ['无摘要', () => []],
  ['仅有新普通消息', ({ fresh }) => [{ ...fresh, isContextSummary: false }]],
  ['只有旧摘要', ({ fresh, startedAt }) => [{ ...fresh, timestamp: startedAt - 1 }]],
  ['摘要时间等于压缩开始时间', ({ fresh, startedAt }) => [{ ...fresh, timestamp: startedAt }]],
  ['摘要为空白', ({ fresh }) => [{ ...fresh, content: '  \n' }]],
  ['摘要已被后续压缩取代', ({ fresh }) => [{ ...fresh, isCompacted: true }]],
  ['只有压缩标记', ({ fresh }) => [{ ...fresh, role: 'user', isCompactionMarker: true, isContextSummary: false }]],
  ['摘要属于别的会话', ({ fresh }) => [{ ...fresh, sessionId: 'other' }]],
  ['有两条新摘要', ({ fresh }) => [fresh, { ...fresh, timestamp: fresh.timestamp + 1, content: '另一份摘要' }]],
]) {
  test(`交接摘要：${name}，无 runId 回调和定时检查均不能确认或代发`, async t => {
    const handoff = await pendingHandoff(t);
    const { rt, sessionId, messages, command } = handoff;
    await rt.tick(2);
    messages.push(...fixtures(handoff));
    await rt.call('hooks.compactionConfirmed', { sessionId, compacted: true });
    for (const ms of [FIRST_SUMMARY_CHECK - 2, NEXT_SUMMARY_CHECK]) {
      const current = await handoffState(handoff, ms);
      assert.equal(current.lastConfirmedAt, null);
      assert.deepEqual(rt.chatMessages, [command]);
    }
  });
}

test('交接摘要：迟到的确认不清空后续请求，下一次独立压缩仍可确认', async t => {
  const handoff = await pendingHandoff(t);
  const { rt, port, sessionId, messages, fresh, confirm } = handoff;
  messages.push(fresh);
  const first = await handoffState(handoff, FIRST_SUMMARY_CHECK, 'continued');
  await rt.tick(1000);
  await observe(port, sessionId, turnHistory(2));
  await confirm();
  await rt.call('hooks.compactionConfirmed', { sessionId, compacted: true });
  const current = await state(rt, sessionId);
  assert.equal(current.assistantCount, 2);
  assert.equal(current.lastConfirmedAt, first.lastConfirmedAt);
  messages.push({ ...fresh, timestamp: fresh.timestamp + FIRST_SUMMARY_CHECK + 10 });
  await rt.call('hooks.compactionConfirmed', { sessionId, compacted: true, runId: 'later' });
  assert.equal((await state(rt, sessionId)).assistantCount, null);
  assert.equal(rt.chatMessages.length, 2);
});

test('交接摘要：回查与两种宿主回调并发，续跑后重复无标识回调不抹掉计数', async t => {
  const handoff = await pendingHandoff(t);
  const { rt, port, sessionId, messages, fresh, confirm } = handoff;
  messages.push(fresh);
  const unbound = () => rt.call('hooks.compactionConfirmed', { sessionId, compacted: true });
  await Promise.all([rt.tick(FIRST_SUMMARY_CHECK), confirm(), unbound()]);
  await assertContinuedOnce(handoff, 0);
  await observe(port, sessionId, turnHistory(5));
  await unbound();
  assert.equal((await state(rt, sessionId)).assistantCount, 5);
  assert.deepEqual(rt.chatMessages.map(m => m.text), ['/compress', '继续']);
});

test('交接摘要：正常回调先确认，迟到的无标识回调不能重置新窗口或延长冷却', async t => {
  const { rt, port, sessionId, confirm } = await pendingHandoff(t);
  await confirm();
  const before = rt.savedCompaction().sessions[sessionId];
  await rt.tick(12000);
  await rt.call('hooks.boot', { sessionId, runId: 'resumed', scope: 'main' });
  await observe(port, sessionId, turnHistory(5));
  await finish(rt, sessionId, 'resumed');
  await rt.call('hooks.compactionConfirmed', { sessionId, compacted: true });
  const current = await state(rt, sessionId);
  assert.equal(current.assistantCount, 5);
  assert.equal(current.rounds, 1);
  assert.equal(current.lastConfirmedRunId, 'compress-1');
  assert.equal(rt.savedCompaction().sessions[sessionId].compactionGraceUntil, before.compactionGraceUntil);
});

test('交接摘要：到期停止回查，之后新摘要和迟到回调不再续跑', async t => {
  const handoff = await pendingHandoff(t);
  const { rt, messages, fresh, command, confirm } = handoff;
  const current = await handoffState(handoff, 600001, 'failed');
  assert.equal(current.recovery.state, 'failed');
  const reads = rt.summaryReads.length;
  messages.push(fresh);
  await handoffState(handoff, NEXT_SUMMARY_CHECK);
  assert.equal(rt.summaryReads.length, reads);
  await confirm();
  assert.deepEqual(rt.chatMessages, [command]);
});

test('交接摘要：宿主仍忙时不续跑，空闲后再次核实', async t => {
  const runState = { running: true };
  const handoff = await pendingHandoff(t, { runState });
  handoff.messages.push(handoff.fresh);
  assert.equal((await handoffState(handoff, FIRST_SUMMARY_CHECK)).recovery.state, 'pending');
  assert.deepEqual(handoff.rt.chatMessages, [handoff.command]);
  runState.running = false;
  await assertContinuedOnce(handoff, NEXT_SUMMARY_CHECK);
});

test('交接摘要：代理成功不等于已压缩，独立压缩轮结束后凭宿主新摘要续接', async t => {
  const handoff = await pendingHandoff(t);
  const { rt, port, sessionId, messages, fresh, command } = handoff;
  await rt.call('hooks.boot', { sessionId, runId: 'compress-1', scope: 'main' });
  await observe(port, sessionId, turnHistory(1), { instructions: '上下文压缩引擎' });
  await handoffState(handoff, 3100);
  assert.deepEqual(rt.chatMessages, [command]);
  assert.ok(rt.savedCompaction().sessions[sessionId].pendingCompaction);
  messages.push(fresh);
  await assertContinuedOnce(handoff, FIRST_SUMMARY_CHECK - 3100);
});

test('交接摘要：标为压缩工作的取消事件仍须撤销交接', async t => {
  const handoff = await pendingHandoff(t);
  const { rt, sessionId, messages, fresh, command } = handoff;
  await rt.call('hooks.boot', { sessionId, runId: 'compress-1', scope: 'main' });
  await rt.call('hooks.compactionRunFinished', { sessionId, runId: 'compress-1', status: 'cancelled', isCompaction: true });
  messages.push({ ...fresh, runId: 'compress-1' });
  await handoffState(handoff, FIRST_SUMMARY_CHECK);
  assert.equal(rt.savedCompaction().sessions[sessionId].pendingCompaction, null);
  assert.deepEqual(rt.chatMessages, [command]);
});

test('交接摘要：取消压缩后即使出现新摘要也不代发', async t => {
  const handoff = await pendingHandoff(t);
  const { rt, sessionId, messages, fresh, command } = handoff;
  await rt.call('hooks.boot', { sessionId, runId: 'compress-1', scope: 'main' });
  await finish(rt, sessionId, 'compress-1', 'cancelled');
  assert.equal(rt.savedCompaction().sessions[sessionId].pendingCompaction, null);
  messages.push(fresh);
  await handoffState(handoff, FIRST_SUMMARY_CHECK);
  await handoffState(handoff, NEXT_SUMMARY_CHECK);
  assert.deepEqual(rt.chatMessages, [command]);
});

test('交接摘要：新摘要后出现用户消息，定时检查不得代发', async t => {
  const handoff = await pendingHandoff(t);
  const { rt, sessionId, messages, fresh, command } = handoff;
  messages.push(fresh, { role: 'user', sessionId, content: '新的请求', timestamp: fresh.timestamp + 1 });
  await handoffState(handoff, FIRST_SUMMARY_CHECK);
  await handoffState(handoff, NEXT_SUMMARY_CHECK);
  assert.deepEqual(rt.chatMessages, [command]);
});

test('交接：压缩期间出现用户消息，暂停续接而不代发消息', async t => {
  const { rt, sessionId, runId, send, confirm, messages } = await setupHandoff(t);
  await send(90);
  await finish(rt,sessionId,runId);
  messages.push({role:'user',sessionId,content:'新的请求',timestamp:CLOCK_START+2});
  await confirm();
  assert.deepEqual(rt.chatMessages,[{sessionId,text:'/compress'}]);
  assert.equal((await state(rt,sessionId)).recovery.state,'unconfirmed');
});

test('交接：取消压缩后撤销待确认状态，迟到确认不自动继续', async t => {
  const { rt, sessionId, runId, send, confirm } = await setupHandoff(t);
  await send(90);
  await finish(rt,sessionId,runId);
  await rt.call('hooks.boot',{sessionId,runId:'compress-1',scope:'main'});
  await finish(rt,sessionId,'compress-1','cancelled');
  assert.equal(rt.savedCompaction().sessions[sessionId].pendingCompaction,null);
  await confirm();
  assert.deepEqual(rt.chatMessages,[{sessionId,text:'/compress'}]);
});

test('交接：开启新会话续接后，已完成且无待续标记也只向新会话发送一次摘要', async t => {
  const handoff = await pendingHandoff(t, { continueInNewSession: true, message: { content: '任务已完成。' } });
  const { rt, sessionId, messages, fresh, command, confirm, startedAt } = handoff;
  assert.deepEqual(rt.summaryReads, []);
  messages.push({ ...fresh, runId: 'compress-1' });
  await rt.tick(2);
  await confirm();
  await confirm();
  assert.deepEqual(rt.summaryReads, [
    { sessionId, after: CLOCK_START, limit: 20 },
    { sessionId, after: startedAt, limit: 200 },
  ]);
  assert.equal(rt.sessionCreates.length, 1);
  assert.deepEqual(rt.chatMessages, [command, { sessionId: nextSession.id, text: fresh.content }]);
});

test('交接隔离：84 条无预警，85 条追加即将压缩提示，仍可调用工具', async t => {
  const { rt, sessionId, runId, send } = await setupHandoff(t);
  const below = await send(84);
  assert.equal(below.body.instructions, '保留原始指令。');
  const { body, current } = await send(85);
  assert.match(body.instructions, /^保留原始指令。.*即将/s);
  assert.equal(body.tool_choice, 'auto');
  assert.notEqual(current.recovery?.state, 'handoff');
  await finish(rt, sessionId, runId);
  assert.deepEqual(rt.chatMessages, []);
});

test('交接隔离：89 条仍可调用工具，90 条要求输出待续标记并等待任务结束', async t => {
  const { send } = await setupHandoff(t);
  const below = await send(89);
  assert.equal(below.body.tool_choice, 'auto');
  assert.notEqual(below.current.recovery?.state, 'handoff');
  const { body, current } = await send(90);
  assert.match(body.instructions, /^保留原始指令。.*【聚流待续】/s);
  assert.equal(body.tool_choice, 'none');
  assert.equal(current.recovery?.state, 'handoff');
});

for (const scope of ['main', 'subagent']) {
  test(`交接隔离：${scope} 本轮未完，结束后压缩，收到确认才继续且仅一次`, async t => {
    const { rt, sessionId, runId, send, confirm } = await setupHandoff(t, { scope });
    const { current } = await send(90);
    await finish(rt, sessionId, runId);
    const command = { sessionId, text: '/compress' };
    assert.deepEqual(rt.chatMessages, [command]);
    await confirm();
    const sent = [command, { sessionId, text: '继续' }];
    assert.deepEqual(rt.chatMessages, sent);
    await confirm();
    assert.deepEqual(rt.chatMessages, sent);
    assert.equal(current.recovery?.state, 'handoff');
    assert.ok(rt.summaryReads.some(read => read.sessionId === sessionId));
    assert.deepEqual(rt.stopCalls, []);
  });
}

test('交接隔离：本轮已完成且无标记，宿主确认后继续一次', async t => {
  const handoff = await pendingHandoff(t, { message: { content: '全部完成。' } });
  assert.deepEqual(handoff.rt.summaryReads, []);
  await handoff.confirm();
  assert.deepEqual(handoff.rt.summaryReads, [{ sessionId: handoff.sessionId, after: CLOCK_START, limit: 20 }]);
  await assertContinuedOnce(handoff, 0);
});

for (const [name, message] of [
  ['待续标记属于另一任务', { runId: 'work-old' }],
  ['待续标记早于本轮请求', { timestamp: CLOCK_START - 1 }],
]) {
  test(`交接隔离：${name}，仅压缩不继续`, async t => {
    const { rt, sessionId, runId, send, confirm } = await setupHandoff(t, { message });
    const { current } = await send(90);
    assert.equal(current.recovery?.state, 'handoff');
    await finish(rt, sessionId, runId);
    assert.deepEqual(rt.chatMessages, [{ sessionId, text: '/compress' }]);
    await confirm();
    assert.deepEqual(rt.chatMessages, [{ sessionId, text: '/compress' }]);
    assert.deepEqual(rt.stopCalls, []);
  });
}

test('交接隔离：交接中取消任务，迟到的成功和压缩确认也不发命令', async t => {
  const { rt, sessionId, runId, send, confirm } = await setupHandoff(t);
  const { current } = await send(90);
  assert.equal(current.recovery?.state, 'handoff');
  await finish(rt, sessionId, runId, 'cancelled');
  await finish(rt, sessionId, runId);
  await confirm();
  assert.deepEqual(rt.chatMessages, []);
  assert.deepEqual(rt.stopCalls, []);
});

test('交接隔离：未完任务压缩待确认时收到新普通请求，旧确认不得续发', async t => {
  const { rt, port, sessionId, runId, send, confirm } = await setupHandoff(t);
  const { current } = await send(90);
  assert.equal(current.recovery?.state, 'handoff');
  await finish(rt, sessionId, runId);
  assert.deepEqual(rt.chatMessages, [{ sessionId, text: '/compress' }]);
  await observe(port, sessionId, [...turnHistory(1), { role: 'user', content: '新任务' }]);
  await confirm();
  assert.deepEqual(rt.chatMessages, [{ sessionId, text: '/compress' }]);
  assert.deepEqual(rt.stopCalls, []);
});

for (const [name, options] of [
  ['工具已启动但未结束', { runningTool: true }],
  ['并行调用中有一个缺少结果', { missingOutput: true }],
  ['仅有部分历史', { partial: true }],
  ['连接已关闭自动压缩', { autoCompact: false }],
]) {
  test(`交接隔离：${name}，90 条不强制交接`, async t => {
    const { rt, sessionId, runId, send } = await setupHandoff(t, options);
    if (options.runningTool) {
      await rt.call('hooks.compactionToolStarted', { sessionId, runId, scope: 'main', providerId: 'codex', callId: 'running' });
    }
    const { body, current } = await send(90, options);
    assert.doesNotMatch(body.instructions, /【聚流待续】/);
    assert.equal(body.tool_choice, 'auto');
    assert.notEqual(current.recovery?.state, 'handoff');
    if (options.partial || options.autoCompact === false) {
      await finish(rt, sessionId, runId);
      assert.deepEqual(rt.chatMessages, []);
    }
  });
}
