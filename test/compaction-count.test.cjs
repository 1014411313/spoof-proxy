'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const { ConfigStore } = require('../dist/config-store');

const root = path.join(__dirname, '..');

function runtime(initialCompaction = null) {
  const env = { ...process.env };
  delete env.AICODE_DATA_DIR;
  const child = spawn(process.execPath, [path.join(root, 'dist/main.js')], { cwd: '/', env, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  const files = new Map([
    ['data://config.json', JSON.stringify({ providers: [], defaultProviderId: '', autoStart: false })],
    ['data://runtime-compaction.json', JSON.stringify(initialCompaction || { version: 1, sessions: {}, processedRuns: [] })],
  ]);
  let seq = 0;
  const lines = readline.createInterface({ input: child.stdout });
  const send = (message) => child.stdin.write(JSON.stringify(message) + '\n');
  lines.on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method === 'plugin.event') return;
    if (message.method === 'host.fs.stat') return send({ id: message.id, result: { exists: files.has(message.params.path), isDir: false } });
    if (message.method === 'host.fs.read') {
      if (!files.has(message.params.path)) return send({ id: message.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } });
      return send({ id: message.id, result: { content: files.get(message.params.path) } });
    }
    if (message.method === 'host.fs.write') {
      files.set(message.params.path, message.params.content);
      return send({ id: message.id, result: {} });
    }
    if (message.method?.startsWith('host.overlay.')) return send({ id: message.id, result: { ok: true } });
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    if (message.error) item.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
    else item.resolve(message.result);
  });
  return {
    child,
    files,
    call(handler, args = {}, method = 'ui.invoke') {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        send({ jsonrpc: '2.0', id, method, params: { handler, args } });
      });
    },
    saved() { return JSON.parse(files.get('data://runtime-compaction.json')); },
    stop() { if (!child.killed) child.kill('SIGTERM'); },
  };
}

test('状态快照按生成先后递增，不依赖恢复提示或会话切换', { timeout: 15000 }, async t => {
  const rt = runtime();
  t.after(() => rt.stop());
  const states = [];
  for (const sessionId of ['one', 'one', 'two', 'one']) {
    states.push((await rt.call('ui.getState', { sessionId })).compaction);
  }
  const instanceId = states[0].snapshot?.instanceId;
  assert.match(instanceId || '', /^[0-9a-f-]{36}$/i);
  for (let i = 0; i < states.length; i++) {
    assert.equal(states[i].snapshot.instanceId, instanceId);
    assert.ok(Number.isSafeInteger(states[i].snapshot.sequence) && states[i].snapshot.sequence > 0);
    if (i) assert.ok(states[i].snapshot.sequence > states[i - 1].snapshot.sequence);
    assert.equal(states[i].recovery, null);
    assert.equal(states[i].assistantCount, null);
  }
  assert.doesNotMatch(JSON.stringify(rt.saved()), new RegExp(instanceId));
});

test('状态快照的运行实例不随压缩账本恢复，不能混淆重启前后的序号', { timeout: 15000 }, async t => {
  const first = runtime();
  t.after(() => first.stop());
  const previous = (await first.call('ui.getState', { sessionId: 'same' })).compaction.snapshot;
  const next = runtime(first.saved());
  t.after(() => next.stop());
  const current = (await next.call('ui.getState', { sessionId: 'same' })).compaction.snapshot;
  assert.ok(previous && current);
  assert.notEqual(current.instanceId, previous.instanceId);
  assert.ok(Number.isSafeInteger(current.sequence) && current.sequence > 0);
});

test('压缩 run 在发送前登记：finished 先到不多算，确认缺失也不多算', { timeout: 15000 }, async (t) => {
  const rt = runtime({ version: 1, sessions: { s: { rounds: 8 } }, processedRuns: [] });
  t.after(() => rt.stop());
  const started = await rt.call('ui.compactionRun', { action: 'start', sessionId: 's', operationId: 'op-auto-1' });
  assert.equal(started.acquired, true);
  assert.equal(rt.saved().sessions.s.pendingCompaction.operationId, 'op-auto-1');

  await rt.call('hooks.compactionRunFinished', { sessionId: 's', runId: 'compress-1', status: 'success' });
  assert.equal(rt.saved().sessions.s.rounds, 8, '压缩 finished 先到也必须排除');
  assert.equal(rt.saved().sessions.s.pendingCompaction, null);
  assert.ok(rt.saved().sessions.s.compactedRunIds.includes('compress-1'));

  await rt.call('hooks.compactionRunFinished', { sessionId: 's', runId: 'ordinary-1', status: 'success' });
  assert.equal(rt.saved().sessions.s.rounds, 9, '确认缺失不能把后续普通 run 永久排除');

  await rt.call('ui.compactionRun', { action: 'start', sessionId: 's', operationId: 'op-auto-2' });
  await rt.call('ui.compactionRun', { action: 'bind', sessionId: 's', operationId: 'op-auto-2', runId: 'compress-2' });
  await rt.call('hooks.compactionRunFinished', { sessionId: 's', runId: 'compress-2', status: 'success' });
  assert.equal(rt.saved().sessions.s.rounds, 9, '已绑定 runId 的压缩轮不多算');
  await rt.call('hooks.compactionConfirmed', { sessionId: 's', runId: 'compress-2', compacted: true });
  assert.equal(rt.saved().sessions.s.rounds, 0);
});

test('Codex turn、模型请求和工具调用按供应商/会话/子代理隔离并去重', { timeout: 15000 }, async (t) => {
  const rt = runtime();
  t.after(() => rt.stop());
  const request = (providerId, requestId, actor = {}) => rt.call('hooks.compactionRequestFinished', {
    sessionId: 'stats-session', providerId, requestId, status: 'success', ...actor,
  });
  const tool = (providerId, callId, actor = {}) => rt.call('hooks.compactionToolFinished', {
    sessionId: 'stats-session', providerId, callId, status: 'success', ...actor,
  });
  await request('provider-a', 'request-1', { scope: 'main', agentName: null });
  await request('provider-a', 'request-1', { scope: 'main', agentName: null });
  await tool('provider-a', 'tool-1', { scope: 'main', agentName: null });
  await tool('provider-a', 'tool-2', { scope: 'main', agentName: null });
  await rt.call('hooks.compactionToolStarted', { sessionId: 'stats-session', providerId: 'provider-a', callId: 'tool-3', scope: 'main', agentName: null });
  await tool('provider-a', 'tool-3', { scope: 'main', agentName: null });
  await rt.call('hooks.compactionRunFinished', {
    sessionId: 'stats-session', providerId: 'provider-a', runId: 'turn-main', status: 'success', scope: 'main', agentName: null,
  });
  await rt.call('hooks.compactionRunFinished', {
    sessionId: 'stats-session', providerId: 'provider-a', runId: 'turn-main', status: 'success', scope: 'main', agentName: null,
  });
  await request('provider-a', 'request-sub', { scope: 'subagent', agentName: 'Explore' });
  await request('provider-a', 'request-1', { scope: 'subagent', agentName: 'Explore' });
  await tool('provider-b', 'tool-other-provider', { scope: 'main', agentName: null });

  let state = await rt.call('ui.getState', { sessionId: 'stats-session' });
  const buckets = state.compaction.turnStatsByProvider;
  const main = buckets.find((item) => item.providerId === 'provider-a' && item.scope === 'main');
  const subagent = buckets.find((item) => item.providerId === 'provider-a' && item.scope === 'subagent');
  const other = buckets.find((item) => item.providerId === 'provider-b');
  assert.deepEqual({ turns: main.turns, modelRequests: main.modelRequests, toolCalls: main.toolCalls, workItems: main.workItems }, { turns: 1, modelRequests: 1, toolCalls: 3, workItems: 4 });
  assert.equal(main.totalTurns, 1);
  assert.equal(subagent.modelRequests, 2);
  assert.equal(other.toolCalls, 1);
  await rt.call('hooks.compactionToolFinished', { sessionId: 'stats-session', providerId: 'provider-b', callId: 'tool-failed', status: 'error', scope: 'main', agentName: null });
  const afterFailedTool = await rt.call('ui.getState', { sessionId: 'stats-session' });
  assert.equal(afterFailedTool.compaction.turnStatsByProvider.find((item) => item.providerId === 'provider-b').failedToolCalls, 1);

  await rt.call('ui.compactionRun', { action: 'start', sessionId: 'stats-session', operationId: 'stats-compact' });
  await rt.call('ui.compactionRun', { action: 'bind', sessionId: 'stats-session', operationId: 'stats-compact', runId: 'compact-run' });
  await rt.call('hooks.compactionRunFinished', {
    sessionId: 'stats-session', providerId: 'provider-a', runId: 'compact-run', status: 'success', scope: 'main', agentName: null,
  });
  await rt.call('hooks.compactionConfirmed', { sessionId: 'stats-session', runId: 'compact-run', compacted: true });
  state = await rt.call('ui.getState', { sessionId: 'stats-session' });
  const resetMain = state.compaction.turnStatsByProvider.find((item) => item.providerId === 'provider-a' && item.scope === 'main');
  assert.equal(resetMain.turns, 0);
  assert.equal(resetMain.modelRequests, 0);
  assert.equal(resetMain.toolCalls, 0);
  assert.equal(resetMain.totalTurns, 1);
  assert.equal(resetMain.totalModelRequests, 1);
  assert.equal(resetMain.totalToolCalls, 3);
  assert.equal(resetMain.window, 1);
});

test('压缩 run 登记 handler 仅 UI 可调用，且运行时阻止并发触发', { timeout: 15000 }, async (t) => {
  const rt = runtime();
  t.after(() => rt.stop());
  await rt.call('ui.compactionRun', { action: 'start', sessionId: 's', operationId: 'op-first' });
  const second = await rt.call('ui.compactionRun', { action: 'start', sessionId: 's', operationId: 'op-second' });
  assert.equal(second.acquired, false);
  for (const method of ['tool.invoke', 'hook.invoke']) {
    await assert.rejects(rt.call('ui.compactionRun', { action: 'start', sessionId: 'x', operationId: 'op-other' }, method), /仅允许从插件页面/);
  }
});

test('跨进程文件锁覆盖完整 read-modify-write，并发更新不丢失', { timeout: 30000 }, async (t) => {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'spoof-proxy-lock-'));
  t.after(() => fsp.rm(directory, { recursive: true, force: true }));
  const storePath = path.join(root, 'dist/config-store.js');
  const workers = 6;
  const increments = 8;
  const source = `
    const { ConfigStore } = require(${JSON.stringify(storePath)});
    const store = new ConfigStore(process.argv[1], null, 'counter.json', { lockTimeoutMs: 10000 });
    (async () => {
      for (let i = 0; i < ${increments}; i += 1) {
        await store.update(raw => {
          const value = raw === null ? { n: 0 } : JSON.parse(raw);
          return new Promise(resolve => setTimeout(() => resolve({ n: value.n + 1 }), Math.floor(Math.random() * 8)));
        });
      }
      if (store.getLockStatus().acquired !== true) throw new Error('未取得文件锁');
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `;
  const children = Array.from({ length: workers }, () => spawn(process.execPath, ['-e', source, directory], { stdio: ['ignore', 'ignore', 'pipe'] }));
  await Promise.all(children.map((child) => new Promise((resolve, reject) => {
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`子进程退出 ${code}: ${stderr}`)));
  })));
  assert.deepEqual(JSON.parse(await fsp.readFile(path.join(directory, 'counter.json'), 'utf8')), { n: workers * increments });
  assert.equal(fs.existsSync(path.join(directory, 'counter.json.lock')), false, '正常结束后不得遗留锁');
});

test('锁超时 fail-open 并报告状态，陈旧锁可清理', async (t) => {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'spoof-proxy-lock-state-'));
  t.after(() => fsp.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'value.json');
  await fsp.writeFile(file + '.lock', JSON.stringify({ token: 'other', pid: 999999 }));
  const blocked = new ConfigStore(directory, null, 'value.json', { lockTimeoutMs: 30, lockStaleMs: 10000 });
  await blocked.write(JSON.stringify({ ok: true }));
  assert.equal(blocked.getLockStatus().state, 'failed-open');
  assert.equal(blocked.getLockStatus().acquired, false);
  assert.deepEqual(JSON.parse(await fsp.readFile(file, 'utf8')), { ok: true });

  await fsp.writeFile(file + '.lock', JSON.stringify({ token: 'stale', pid: 999999 }));
  const staleTime = new Date(Date.now() - 20000);
  await fsp.utimes(file + '.lock', staleTime, staleTime);
  const stale = new ConfigStore(directory, null, 'value.json', { lockTimeoutMs: 100, lockStaleMs: 1000 });
  await stale.write(JSON.stringify({ ok: 'stale-cleared' }));
  assert.equal(stale.getLockStatus().state, 'released');
});

test('计数采用持久值与本次可观测值的较大者，不回退', { timeout: 15000 }, async (t) => {
  const rt = runtime({
    version: 1,
    sessions: { s: { rounds: 2, observedRounds: 3, lastActiveAt: 1 } },
    roundFloors: { s: { rounds: 5, lastActiveAt: 2 } },
    processedRuns: [],
  });
  t.after(() => rt.stop());
  assert.equal((await rt.call('ui.getState', { sessionId: 's' })).compaction.rounds, 5);
  await rt.call('hooks.compactionRunFinished', { sessionId: 's', runId: 'next', status: 'success' });
  assert.equal(rt.saved().sessions.s.rounds, 6);
  assert.equal(rt.saved().sessions.s.observedRounds, 6);
});

test('512 会话按最近活跃时间淘汰，不再按对象键顺序', { timeout: 15000 }, async (t) => {
  const sessions = {};
  for (let i = 0; i < 512; i += 1) sessions[`s${String(i).padStart(3, '0')}`] = { rounds: i === 0 ? 7 : 0, lastActiveAt: i === 0 ? 1000 : i + 1 };
  const rt = runtime({ version: 1, sessions, processedRuns: [] });
  t.after(() => rt.stop());
  await rt.call('hooks.compactionRunFinished', { sessionId: 'new-session', runId: 'new-run', status: 'success' });
  const saved = rt.saved();
  assert.equal(Object.keys(saved.sessions).length, 512);
  assert.equal(saved.sessions.s000.rounds, 7, '最近活跃的首个键不能被误删');
  assert.equal(saved.sessions.s001, undefined, '最久未活跃会话应被淘汰');
  assert.equal(saved.sessions['new-session'].rounds, 1);
});

test('手动压缩由后台仲裁并发登记，释放后须使用新编号', async t => {
  const rt = runtime();
  t.after(() => rt.stop());
  const start = operationId => rt.call('ui.compactionRun', { sessionId: 's', action: 'start', operationId });
  const ids = ['manual-first', 'manual-other', 'manual-first'];
  const leases = await Promise.all(ids.map(start));
  assert.equal(leases.filter(lease => lease.acquired).length, 1);
  const operationId = rt.saved().sessions.s.pendingCompaction.operationId;
  assert.equal(operationId, ids[leases.findIndex(lease => lease.acquired)]);
  const cancelled = await rt.call('ui.compactionRun', { sessionId: 's', operationId, action: 'cancel', delivery: 'not_sent' });
  assert.equal(cancelled.released, true);
  assert.equal((await start(operationId)).acquired, false);
  assert.equal((await start('manual-retry')).acquired, true);
});
