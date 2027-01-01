'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');

const get = (sessionId) => ['host.chat.getSession', { sessionId }];
const list = ['host.chat.listSessions', { includeSubagents: true, limit: 200 }];
const reply = (sessionId, requestId, title) => ({
  surface: 'runtime-panel', payload: { type: 'sessionTitle', sessionId, requestId, title },
});

function runtime(t, chat, onPost = () => {}) {
  const child = spawn(process.execPath, [path.join(__dirname, '../dist/main.js')], {
    cwd: '/', env: {}, stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.on('error', () => {});
  const closed = new Promise((resolve) => child.once('close', resolve));
  t.after(async () => {
    child.stdin.end();
    await closed;
  });
  const files = new Map([
    ['data://config.json', JSON.stringify({ providers: [], autoStart: false })],
    ['data://overlay.json', JSON.stringify({ enabled: true })],
  ]);
  const pending = new Map();
  const calls = [];
  const posts = [];
  let seq = 0;
  function send(message) {
    if (!child.stdin.writable) return;
    try { child.stdin.write(JSON.stringify(message) + '\n'); } catch (_) {}
  }
  readline.createInterface({ input: child.stdout }).on('line', async (line) => {
    const { id, method, params, result, error } = JSON.parse(line);
    if (!method) {
      const item = pending.get(id);
      pending.delete(id);
      if (error) item.reject(new Error(error.message));
      else item.resolve(result);
      return;
    }
    if (method === 'plugin.event') return;
    if (method === 'host.fs.stat') return send({ id, result: { exists: files.has(params.path), isDir: false } });
    if (method === 'host.fs.read') return send(files.has(params.path)
      ? { id, result: { content: files.get(params.path) } }
      : { id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } });
    if (method === 'host.fs.write') files.set(params.path, params.content);
    if (method === 'host.overlay.postMessage') {
      posts.push(params);
      onPost(params.payload);
    }
    if (method.startsWith('host.chat.')) {
      calls.push([method, params]);
      return send({ id, ...await chat(method, params) });
    }
    send({ id, result: { ok: true } });
  });
  function call(handler, args, method = 'ui.invoke') {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      send({ jsonrpc: '2.0', id, method, params: { handler, args } });
    });
  }
  return {
    calls, posts, call,
    boot: (sessionId, scope = 'main') => call('hooks.boot', { sessionId, runId: 'r', scope }, 'hook.invoke'),
    toggle: (sessionId) => call('ui.overlay.toggle', { sessionId }),
    request: (sessionId, requestId) => call('overlay.message', { payload: { type: 'sessionTitle', sessionId, requestId } }),
    replies: () => posts.filter((post) => post.payload.type === 'sessionTitle'),
    list: requestId => call('overlay.message', { payload: { type: 'sessionList', requestId } }),
    select: (sessionId, requestId) => call('overlay.message', { payload: { type: 'sessionSelect', requestId, sessionId } }),
    pickerReplies: () => posts.filter(post => ['sessionList', 'sessionSelect'].includes(post.payload.type)),
  };
}

test('会话菜单打开浮窗并跟随子任务，其他后台任务不抢占，聊天顶栏可切回主会话', { timeout: 10000 }, async (t) => {
  const rt = runtime(t, (_, { sessionId }) => ({ result: { session: { id: sessionId, title: '检查样式' } } }));
  const bind = 'ui.overlay.bindSession';
  await assert.rejects(rt.call(bind, { sessionId: 'child' }, 'tool.invoke'), /插件页面/);
  await assert.rejects(rt.call(bind, { sessionId: '   ' }), /会话/);
  await rt.call(bind, { sessionId: 'child', slot: 'chat.session.menu' });
  await rt.boot('sibling', 'subagent');
  const current = await rt.call('ui.getState');
  assert.equal(current.overlayActive, true);
  assert.equal(current.sessionId, 'child');
  assert.equal(current.compaction.sessionId, 'child');
  await rt.request('child', 1);
  assert.deepEqual(rt.replies(), [reply('child', 1, '检查样式')]);
  await rt.call(bind, { sessionId: 'parent' });
  await rt.request('child', 2);
  const parent = await rt.call('ui.getState');
  assert.equal(parent.compaction.sessionId, 'parent');
  assert.equal(parent.overlayActive, true);
  assert.deepEqual(rt.calls, [get('child')]);
});

test('悬浮窗取主会话标题只查当前会话，原样关联请求编号', { timeout: 10000 }, async (t) => {
  const rt = runtime(t, () => ({ result: { session: { id: 's', title: '匹配标题' } } }));
  await rt.boot('s');
  await rt.request('s', 1);
  assert.deepEqual(rt.calls, [get('s')]);
  assert.deepEqual(rt.replies(), [reply('s', 1, '匹配标题')]);
});

test('宿主缺少单查方法时，悬浮窗从含子任务的列表精确匹配 sessionId', { timeout: 10000 }, async (t) => {
  const rt = runtime(t, (method) => method === 'host.chat.getSession'
    ? { error: { code: 'METHOD_UNKNOWN', message: '方法不存在' } }
    : { result: { sessions: [
      { id: 'sub-10', title: '相似编号' },
      { id: 'main', title: '父任务' },
      { sessionId: 'sub-1', title: '核对清单', scope: 'subagent' },
    ] } });
  await rt.toggle('sub-1');
  await rt.request('sub-1', 2);
  assert.deepEqual(rt.calls, [get('sub-1'), list]);
  assert.deepEqual(rt.replies(), [reply('sub-1', 2, '核对清单')]);
  assert.doesNotMatch(JSON.stringify(rt.posts), /相似编号|父任务/);
});

test('悬浮窗从 A 切换到 B 后丢弃迟到的 A 标题', { timeout: 10000 }, async (t) => {
  let started, release;
  const requested = new Promise((resolve) => { started = resolve; });
  const delayed = new Promise((resolve) => { release = resolve; });
  const rt = runtime(t, (method, { sessionId }) => {
    if (method === 'host.chat.getSession' && sessionId === 'A') {
      started(true);
      return delayed;
    }
    return { result: { session: { id: 'B', title: '当前标题' } } };
  });
  await rt.boot('A');
  const first = rt.request('A', 3);
  assert.equal(await Promise.race([requested, first.then(() => false)]), true, '未发起 A 的查询');
  await rt.boot('B');
  await rt.request('B', 4);
  release({ result: { session: { id: 'A', title: '过期标题' } } });
  await first;
  assert.deepEqual(rt.calls, [get('A'), get('B')]);
  assert.deepEqual(rt.replies(), [reply('B', 4, '当前标题')]);
  assert.doesNotMatch(JSON.stringify(rt.posts), /过期标题/);
});

test('同一会话单查无标题或错配时按 id 回退，查询失败不读取消息或暴露其他会话', { timeout: 10000 }, async (t) => {
  const responses = [
    { result: { session: { id: 's', title: '' } } },
    { result: { sessions: [{ id: 's2', title: '其他标题' }, { id: 's', title: '列表标题' }] } },
    { result: { session: { id: 's2', title: '其他标题', messages: [{ content: '消息正文' }] } } },
    { result: { sessions: [{ sessionId: 's2', title: '其他标题' }] } },
  ];
  const rt = runtime(t, () => responses.shift());
  await rt.boot('s');
  await rt.request('s', 5);
  assert.deepEqual(rt.replies(), [reply('s', 5, '列表标题')]);
  await rt.request('s', 6);
  assert.deepEqual(rt.calls, [get('s'), list, get('s'), list]);
  assert.deepEqual(rt.replies(), [reply('s', 5, '列表标题'), reply('s', 6, '')]);
  assert.doesNotMatch(JSON.stringify(rt.posts), /其他标题|消息正文/);
});

const pickerReply = (type, requestId, result) => ({
  surface: 'runtime-panel', payload: { type, requestId, ok: !!result, ...result },
});
const mainList = ['host.chat.listSessions', { includeSubagents: false, limit: 200 }];
const runState = sessionId => ['host.chat.getRunState', { sessionId }];
const unavailable = { error: { code: 'SESSION_FORBIDDEN', message: '内部错误详情' } };

test('浮窗列表只回传白名单字段，过滤无效和删除项，保留主子关系而不拿宿主消息数冒充助手计数', { timeout: 10000 }, async (t) => {
  const rt = runtime(t, () => ({ result: { sessions: [
    { id: 'parent', scope: 'main', title: '  项目\n验收  ', running: false, assistantCount: 3, messages: ['正文'] },
    { sessionId: 'child', parentSessionId: 'parent', title: 'child', name: 'parent', agentName: '后端工程师', run: { running: true, error: '不可见' } },
    { id: 'orphan', isSubagent: true, title: '00000000-0000-0000-0000-000000000000', isRunning: false, description: '不可见' },
    { id: 'child', title: '重复项' }, { id: 'bad', sessionId: 'wrong' }, { id: 'gone', deletedAt: 3 },
    { id: '  ' }, null, { id: 'x'.repeat(257) },
  ] } }));
  const threshold = (await rt.call('ui.getState')).compaction.threshold;
  assert.deepEqual(await rt.list(11), { ok: true });
  assert.deepEqual(rt.calls, [list]);
  assert.deepEqual(rt.pickerReplies(), [pickerReply('sessionList', 11, { threshold, sessions: [
    { sessionId: 'parent', title: '项目 验收', scope: 'main', parentSessionId: null, assistantCount: null, running: false },
    { sessionId: 'child', title: '后端工程师', scope: 'subagent', parentSessionId: 'parent', assistantCount: null, running: true },
    { sessionId: 'orphan', title: '', scope: 'subagent', parentSessionId: null, assistantCount: null, running: false },
  ] })]);
});

test('缺少范围时用主会话差集，不猜父会话；200 项仅小批查运行状态，优先查询当前项', { timeout: 10000 }, async (t) => {
  const sessions = Array.from({ length: 200 }, (_, i) => ({ id: `s${i}` }));
  const rt = runtime(t, (method, { includeSubagents, sessionId }) => {
    if (method === list[0]) return { result: { sessions: includeSubagents ? sessions : [sessions[0]] } };
    if (sessionId === 's1') return unavailable;
    if (sessionId === 's2') return { result: { sessionId: 'other', run: { running: true } } };
    return { result: { sessionId, run: { running: sessionId === 's199' } } };
  });
  await rt.call('ui.overlay.bindSession', { sessionId: 's199' });
  await rt.list(12);
  const { sessions: items } = rt.pickerReplies()[0].payload;
  assert.deepEqual(rt.calls, [list, mainList, ...['s199', 's0', 's1', 's2'].map(runState)]);
  assert.equal(items.length, 200);
  assert.equal(items[0].scope, 'main');
  assert.equal(items[0].running, false);
  assert.equal(items[199].running, true);
  assert.ok(items.slice(1).every(item => item.scope === 'subagent' && item.parentSessionId === null));
  assert.ok(items.slice(1, -1).every(item => item.running === null));
  assert.doesNotMatch(JSON.stringify(rt.posts), /内部错误详情/);
});

test('辅助查询失败仍保留未知，按生命周期补足子任务范围、标题与运行状态，不将结束任务误判为活跃', { timeout: 10000 }, async (t) => {
  const rt = runtime(t, (_, params) => params.includeSubagents
    ? { result: { sessions: [{ id: 'child' }, { id: 'other' }] } } : unavailable);
  const event = { sessionId: 'child', scope: 'subagent', agentName: '检查员', runId: 'latest' };
  await rt.call('hooks.boot', event, 'hook.invoke');
  await rt.call('hooks.compactionRunFinished', { ...event, runId: 'old', status: 'success' }, 'hook.invoke');
  await rt.list(13);
  await rt.call('hooks.compactionRunFinished', { ...event, status: 'success' }, 'hook.invoke');
  await rt.list(14);
  const [first, second] = rt.pickerReplies().map(post => post.payload.sessions);
  assert.deepEqual(first[0], { sessionId: 'child', title: '检查员', scope: 'subagent', parentSessionId: null, running: true, assistantCount: null });
  assert.deepEqual(first[1], { sessionId: 'other', title: '', scope: 'unknown', parentSessionId: null, running: null, assistantCount: null });
  assert.deepEqual(second[0], { ...first[0], running: false });
  assert.doesNotMatch(JSON.stringify(rt.posts), /内部错误详情/);
});

test('查询运行态时收到结束事件，丢弃迟到的运行中结果', { timeout: 10000 }, async (t) => {
  let start, release;
  const started = new Promise(resolve => { start = resolve; });
  const rt = runtime(t, method => method === list[0]
    ? { result: { sessions: [{ id: 'child', scope: 'subagent' }] } }
    : new Promise(resolve => { release = resolve; start(); }));
  await rt.boot('child', 'subagent');
  const pending = rt.list(19);
  await started;
  await rt.call('hooks.compactionRunFinished', { sessionId: 'child', scope: 'subagent', runId: 'r', status: 'success' }, 'hook.invoke');
  release({ result: { sessionId: 'child', run: { running: true } } });
  await pending;
  assert.deepEqual(rt.calls, [list, runState('child')]);
  assert.equal(rt.pickerReplies()[0].payload.sessions[0].running, false);
});

test('选择仅绑定浮窗并回传对应压缩状态，发布状态后仍可用原顶栏切回主会话', { timeout: 10000 }, async (t) => {
  let receive;
  const published = new Promise(resolve => { receive = resolve; });
  const rt = runtime(t, () => ({ result: { sessions: [{ id: 'parent' }, { sessionId: 'child', parentId: 'parent' }] } }), message => {
    if (message.type === 'state' && message.payload.sessionId === 'child') receive(message.payload);
  });
  await rt.boot('parent');
  assert.deepEqual(await rt.select('child', 15), { ok: true });
  const { compaction } = await rt.call('ui.getState');
  assert.equal(compaction.sessionId, 'child');
  const selected = rt.pickerReplies()[0].payload.compaction;
  assert.deepEqual(rt.pickerReplies(), [pickerReply('sessionSelect', 15, {
    sessionId: 'child', compaction: { ...compaction, snapshot: selected.snapshot },
  })]);
  const pushed = (await published).compaction;
  assert.deepEqual(pushed, { ...compaction, snapshot: pushed.snapshot });
  assert.match(selected.snapshot.instanceId, /^[0-9a-f-]{36}$/i);
  for (const current of [selected, compaction, pushed]) {
    assert.equal(current.snapshot.instanceId, selected.snapshot.instanceId);
    assert.ok(Number.isSafeInteger(current.snapshot.sequence) && current.snapshot.sequence > 0);
    if (current !== selected) assert.ok(current.snapshot.sequence > selected.snapshot.sequence);
  }
  await rt.boot('sibling', 'subagent');
  assert.equal((await rt.call('ui.getState')).sessionId, 'child');
  await rt.call('ui.overlay.bindSession', { sessionId: 'parent' });
  assert.equal((await rt.call('ui.getState')).sessionId, 'parent');
  assert.deepEqual(rt.calls, [list]);
});

test('每次选择重新校验当前工作区，拒绝已删除、跨工作区、伪造和无效输入；列表失败不泄露错误', { timeout: 10000 }, async (t) => {
  const responses = [
    { result: { sessions: [{ id: 'old', scope: 'main', running: false }] } },
    { result: { sessions: [] } },
    { result: { sessions: [{ id: 'gone', isDeleted: true }] } },
    { result: { sessions: [{ id: 'other', sessionId: 'foreign' }] } },
    unavailable, unavailable, { result: {} }, { result: { sessions: [] } },
  ];
  const rt = runtime(t, () => responses.shift());
  await rt.boot('parent');
  for (const method of ['tool.invoke', 'hook.invoke']) {
    await assert.rejects(rt.call('overlay.message', { payload: { type: 'sessionSelect', sessionId: 'old', requestId: 16 } }, method), /插件页面/);
    await assert.rejects(rt.call('overlay.message', { type: 'sessionList', requestId: 16 }, method), /插件页面/);
  }
  assert.deepEqual(await rt.list({ content: '伪造' }), { ok: false });
  assert.deepEqual(rt.calls, []);
  await rt.list(17);
  const ids = ['old', 'gone', 'foreign', 'host-error', '  ', 'x'.repeat(257), null];
  for (const [index, id] of ids.entries()) assert.deepEqual(await rt.select(id, 18 + index), { ok: false });
  await rt.list(25);
  await rt.list(26);
  await rt.list(27);
  const threshold = (await rt.call('ui.getState')).compaction.threshold;
  assert.deepEqual(rt.pickerReplies().slice(1), [
    ...ids.map((_, index) => pickerReply('sessionSelect', 18 + index)),
    pickerReply('sessionList', 25), pickerReply('sessionList', 26), pickerReply('sessionList', 27, { sessions: [], threshold }),
  ]);
  assert.deepEqual(rt.calls, Array(8).fill(list));
  assert.doesNotMatch(JSON.stringify(rt.posts), /内部错误详情|伪造/);
  assert.equal((await rt.call('ui.getState')).sessionId, 'parent');
});

test('迟到的选择不能抢占新选择、会话菜单、主会话启动或已关闭浮窗', { timeout: 10000 }, async (t) => {
  let delay;
  const rt = runtime(t, () => delay ? delay() : { result: { sessions: [{ id: 'B' }] } });
  await rt.boot('parent');
  async function late(requestId, next, expected) {
    let start, release;
    const started = new Promise(resolve => { start = resolve; });
    delay = () => new Promise(resolve => { release = resolve; start(); });
    const pending = rt.select('A', requestId);
    await started;
    delay = null;
    await next();
    release({ result: { sessions: [{ id: 'A' }] } });
    assert.deepEqual(await pending, { ok: false });
    assert.deepEqual(rt.pickerReplies().at(-1), pickerReply('sessionSelect', requestId));
    assert.equal((await rt.call('ui.getState')).sessionId, expected);
  }
  await late(30, () => rt.select('B', 31), 'B');
  await late(32, () => rt.call('ui.overlay.bindSession', { sessionId: 'C', slot: 'chat.session.menu' }), 'C');
  await late(33, () => rt.boot('D'), 'D');
  await late(34, () => rt.call('overlay.message', { type: 'closed' }), 'D');
});

function manualRuntime(t, ...responses) {
  const rt = runtime(t, (method, { sessionId }) => {
    if (method === 'host.chat.listMessages') return { result: { sessionId, hasMore: false, messages: [] } };
    if (method === 'host.chat.sendMessage') return responses.shift() ?? { result: { sessionId, accepted: true } };
    return unavailable;
  });
  const request = (sessionId, requestId, method) => rt.call('overlay.message', {
    payload: { type: 'manualCompress', sessionId, requestId },
  }, method);
  async function compress(requestId, status, sessionId = 's') {
    const start = rt.posts.length;
    const result = await request(sessionId, requestId);
    const replies = rt.posts.slice(start).filter(post => post.payload.type === 'manualCompress');
    assert.equal(replies.length, 1);
    const payload = replies[0].payload;
    assert.equal(payload.sessionId, sessionId);
    assert.equal(payload.requestId, requestId);
    assert.equal(payload.status, status);
    assert.doesNotMatch(JSON.stringify([result, rt.posts]), /内部错误详情/);
  }
  function assertCommands(count) {
    assert.deepEqual(rt.calls.filter(([method]) => method !== 'host.chat.listMessages'),
      Array(count).fill(['host.chat.sendMessage', { sessionId: 's', text: '/compress' }]));
  }
  return { ...rt, requestManual: request, compress, assertCommands };
}

test('浮窗手动压缩仅允许页面发起，切换会话后拒绝旧目标', { timeout: 10000 }, async t => {
  const rt = manualRuntime(t);
  await rt.boot('s');
  for (const method of ['tool.invoke', 'hook.invoke']) {
    await assert.rejects(rt.requestManual('s', 'manual-1234', method), /插件页面/);
  }
  await rt.boot('other');
  await rt.compress('manual-1234', 'stale', 's');
  rt.assertCommands(0);
});

test('浮窗手动压缩只投递一次 /compress，重复请求和同会话新请求均忙，确认后不代发继续', { timeout: 10000 }, async t => {
  const rt = manualRuntime(t);
  await rt.boot('s');
  await rt.compress('manual-1234', 'sent');
  rt.assertCommands(1);
  await rt.compress('manual-1234', 'busy');
  await rt.compress('manual-1235', 'busy');
  await rt.call('hooks.compactionConfirmed', { sessionId: 's', runId: 'compress-1', compacted: true }, 'hook.invoke');
  assert.ok((await rt.call('ui.getState')).compaction.lastConfirmedAt);
  rt.assertCommands(1);
});

test('浮窗手动压缩遇已有登记不投递，撤销登记和取消压缩轮后均可用新请求重试', { timeout: 10000 }, async t => {
  const rt = manualRuntime(t);
  await rt.boot('s');
  const registration = { sessionId: 's', operationId: 'existing-1234' };
  assert.equal((await rt.call('ui.compactionRun', { ...registration, action: 'start' })).acquired, true);
  await rt.compress('manual-1234', 'busy');
  rt.assertCommands(0);
  assert.equal((await rt.call('ui.compactionRun', { ...registration, action: 'cancel', delivery: 'not_sent' })).released, true);
  await rt.compress('manual-1235', 'sent');
  rt.assertCommands(1);
  const run = { sessionId: 's', runId: 'compress-1', scope: 'main' };
  await rt.call('hooks.boot', run, 'hook.invoke');
  await rt.call('hooks.compactionRunFinished', { ...run, status: 'cancelled', isCompaction: true }, 'hook.invoke');
  await rt.compress('manual-1236', 'sent');
  rt.assertCommands(2);
});

test('浮窗手动压缩遇明确拒收或聊天页不可用均释放登记，允许新请求重试', { timeout: 10000 }, async t => {
  const rt = manualRuntime(t,
    { result: { sessionId: 's', accepted: false, message: '内部错误详情' } },
    { error: { code: 'CHAT_UI_UNAVAILABLE', message: '内部错误详情' } });
  await rt.boot('s');
  await rt.compress('manual-1234', 'rejected');
  rt.assertCommands(1);
  await rt.compress('manual-1235', 'rejected');
  rt.assertCommands(2);
  await rt.compress('manual-1236', 'sent');
  rt.assertCommands(3);
});

test('浮窗手动压缩遇未知投递错误不泄露原文，保留登记防止重复发送', { timeout: 10000 }, async t => {
  const rt = manualRuntime(t, { error: { code: 'ECONNRESET', message: '内部错误详情' } });
  await rt.boot('s');
  await rt.compress('manual-1234', 'unknown');
  await rt.compress('manual-1235', 'busy');
  rt.assertCommands(1);
});
