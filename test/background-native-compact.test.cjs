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
      return send({ id: message.id, result: { sessionId: message.params.sessionId, run: { running: false } } });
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

test('后台自动压缩：确认后不继续，先标为未知，再按新请求 77+1 重新计数且冷却防重', { timeout: 30000 }, async (t) => {
  const { rt, port } = await setup(t, { provider: { autoCompact: true } });
  const sessionId = 'bg-session-confirm';
  const other = 'bg-session-other';
  await observe(port, other, turnHistory(3));
  await observe(port, sessionId, turnHistory(90));
  await finish(rt, sessionId, 'run-1');
  assert.deepEqual(rt.chatMessages, [{ sessionId, text: '/compress' }]);
  await rt.call('hooks.compactionConfirmed', { sessionId, runId: 'run-3', compacted: true });
  assert.equal(rt.savedCompaction().sessions[sessionId].pendingCompaction, null);
  const confirmed = await state(rt, sessionId);
  assert.equal(confirmed.assistantCount, null, '确认后尚未看到新历史，不能假定为零');
  assert.equal(confirmed.thresholdReached, false);
  assert.equal(confirmed.rounds, 0);
  assert.equal((await state(rt, other)).assistantCount, 3, '确认不清除其他会话的观测值');
  assert.deepEqual(rt.chatMessages, [{ sessionId, text: '/compress' }], '已完成的任务不自动继续');

  const after = turnHistory(77);
  await observe(port, sessionId, after);
  assert.equal((await state(rt, sessionId)).assistantCount, 77);
  after.push({ type: 'message', role: 'assistant', content: '压缩摘要：已完成前序任务' });
  await observe(port, sessionId, after);
  const next = await state(rt, sessionId);
  assert.equal(next.assistantCount, 78, '下一请求按 77 条历史和 1 条摘要重新计数');
  assert.equal(next.thresholdReached, false);
  await finish(rt, sessionId, 'run-4');
  assert.equal(rt.chatMessages.length, 1, '新历史未达阈值');
  await observe(port, sessionId, turnHistory(90));
  assert.equal((await state(rt, sessionId)).thresholdReached, true);
  await finish(rt, sessionId, 'run-5');
  assert.equal(rt.chatMessages.length, 1, '冷却期内即使再次达到阈值也不能重发');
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

test('主动 /compress 的宿主压缩请求成功后：代理确认但不发送「继续」', { timeout: 30000 }, async (t) => {
  const { rt, port } = await setup(t);
  const headers = { 'x-aicode-session-id': 'bg-session-E' };
  await observe(port, 'bg-session-E', turnHistory(90));
  await rt.call('hooks.compactionRunFinished', { sessionId: 'bg-session-E', runId: 'run-1', status: 'success' });
  assert.equal(rt.chatMessages.length, 1);
  assert.deepEqual(rt.chatMessages[0], { sessionId: 'bg-session-E', text: '/compress' });
  const compaction = await request(port, '/v1/responses', {
    model: 'gpt-6.1-sol',
    instructions: '你是一个上下文压缩引擎。请输出接手摘要。',
    input: turnHistory(5),
  }, { headers });
  assert.equal(compaction.status, 200);
  assert.equal((await state(rt, 'bg-session-E')).assistantCount, 90, '压缩材料不覆盖之前的真实计数');
  await rt.tick(3000);
  let confirmed;
  for (let i = 0; i < 24; i++) {
    confirmed = await state(rt, 'bg-session-E');
    if (confirmed.lastConfirmedAt && confirmed.assistantCount === null) break;
  }
  assert.equal(rt.savedCompaction().sessions['bg-session-E'].pendingCompaction, null, '成功后清掉待确认登记');
  assert.ok(confirmed.lastConfirmedAt, '压缩成功后应写入确认时间');
  assert.equal(confirmed.assistantCount, null);
  assert.deepEqual(rt.chatMessages, [{ sessionId: 'bg-session-E', text: '/compress' }]);
});

test('后台自动压缩：压缩请求本身不折叠也不记数', { timeout: 30000 }, async (t) => {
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
});

async function setupHandoff(t, { scope = 'main', autoCompact = true, message = {}, continueInNewSession = false } = {}) {
  const sessionId = 'handoff-' + scope;
  const runId = 'work-1';
  const messages = [{ sessionId, runId, role: 'assistant', timestamp: CLOCK_START + 1, content: '【聚流待续】\n进度与下一步', ...message }];
  const { rt, port, received } = await setup(t, {
    provider: { autoCompact, continueInNewSession }, messages,
  });
  const boot = await rt.call('hooks.boot', { sessionId, runId, scope });
  assert.equal(boot.ok, true);
  return {
    rt, port, sessionId, runId, messages,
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

test('交接：任务已完成时，即使开启新会话续接也不补发摘要', async t => {
  const {rt,sessionId,runId,send,confirm}=await setupHandoff(t,{continueInNewSession:true,message:{content:'任务已完成'}});
  await send(90);await finish(rt,sessionId,runId);await confirm();
  assert.deepEqual(rt.sessionCreates,[]);
  assert.equal(rt.summaryReads.length,1);
  assert.deepEqual(rt.chatMessages,[{sessionId,text:'/compress'}]);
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

for (const [name, message] of [
  ['本轮已完成且无标记', { content: '全部完成。' }],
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
