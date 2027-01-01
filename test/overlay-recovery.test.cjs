'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../pages/overlay.html'), 'utf8');
const script = html.match(/<script>([\s\S]+?)<\/script>/)[1];
const flush = () => new Promise(resolve => setImmediate(resolve));

async function overlay(getSession, postTitle) {
  function node() {
    return {
      textContent: '', dataset: {}, style: {}, classList: { toggle() {}, remove() {}, add() {} },
      children: [], setAttribute(name, value) { this[name] = String(value); },
      append(...items) { this.children.push(...items); }, replaceChildren(...items) { this.children=items; },
      set innerHTML(_) { throw new Error('不能将消息写入 HTML'); },
    };
  }
  const ids = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, node()]));
  const sent = [], actions = [], titles = [], sizes = [], picker = [], store = new Map();
  let onMeasure;
  let timeOffset = 0;
  let event, receive, snapshot, readState;
  const aicode = {
    overlay: {
      self: async () => ({ overlayId: 'test', width: 48, height: 48 }),
      onMessage(fn) { receive = fn; }, resize: async (w,h) => { sizes.push([w,h]); }, setDragRegion: async () => {},
      async postMessage(message) {
        if (message.type==='manualCompress') {
          sent.push([message.sessionId, message.type]);
          actions.push(message.type);
          receive({ ...message, status: 'sent' });
          receive({ ...message, status: 'confirmed' });
          return;
        }
        if (message.type==='sessionList'||message.type==='sessionSelect') picker.push({ ...message });
        if (message.type !== 'sessionTitle') return;
        titles.push({ ...message });
        return postTitle?.(message);
      },
    },
    events: { on(fn) { event = fn; } },
    chat: { getSession },
    async invoke(name, args) {
      assert.equal(name, 'ui.getState');
      return readState ? readState(args.sessionId) : snapshot;
    },
  };
  vm.runInNewContext(script, {
    aicode, document: { getElementById: id => ids[id], createElement: node },
    ResizeObserver: class { constructor(fn){ onMeasure=fn; } observe(el){ assert.equal(el,ids.panelContent); } },
    Date: class extends Date { static now() { return super.now() + timeOffset; } },
    localStorage: { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
    setTimeout: () => 1, clearTimeout() {},
  });
  await flush();
  const push = (state, options = {}) => {
    const { sessionId = 'one', sourceId = sessionId, message = '安全提示', rounds = 3, assistantCount = 5, autoCompact = true, threshold = 10, turnStats, snapshot: compactionSnapshot, channel = 'overlay', at = Date.now() } = options;
    snapshot = {
      sessionId, running: true, stats: { requests: 120, ...options.stats },
      compaction: { sessionId: sourceId, rounds, threshold, assistantCount, autoCompact, turnStats, snapshot: compactionSnapshot,
        thresholdReached: assistantCount !== null && assistantCount >= threshold,
        model: { providerId: 'a', modelId: 'b', nativeCompact: true },
        recovery: state ? { state, message, at } : null },
    };
    if (channel === 'event') event({ name: 'proxy.status.changed', payload: snapshot });
    else receive({ type: 'state', payload: snapshot });
  };
  return { ids, sent, actions, push, event, receive, titles, sizes, picker, measure(height){
      ids.titlebar.offsetHeight=44;
      ids.panelContent.offsetWidth=296;
      ids.panelContent.getBoundingClientRect=()=>({height});
      onMeasure();
    }, advance(ms) { timeOffset += ms; },
    switchTo: sessionId => event({ name: 'chat.run.started', payload: { sessionId } }),
    onRead(fn) { readState = fn; }, async expand() { await ids.collapsed.onclick(); await flush(); } };
}

const choices = [
  { sessionId:'one', title:'主窗口', scope:'main', assistantCount:0, running:false },
  { sessionId:'two', title:'样式检查', scope:'subagent', parentSessionId:'one', assistantCount:13, running:true },
  { sessionId:'three', title:'<b>任务</b>', scope:'subagent', parentSessionId:'one', assistantCount:null, running:null },
];

test('浮窗选择子任务、查看计数并切回主会话，切换后必须重新确认手动目标',async()=>{
  const { ids, sent, picker, push, receive, expand }=await overlay(async id=>({id,title:choices.find(s=>s.sessionId===id)?.title}));
  push(null);await expand();
  await ids.manualCompress.onclick();
  ids.sessionTrigger.onclick();await flush();
  assert.equal(ids.manualCompress.disabled,true);
  assert.equal(picker[0].type,'sessionList');
  receive({...picker[0],ok:true,threshold:90,sessions:choices});
  const rows=ids.sessionList.children.filter(row=>row.className==='session-row');
  assert.equal(rows.length,3);
  assert.equal(rows[0].children[2].textContent,'0 / 90');
  assert.equal(rows[1].children[1].textContent,'运行中');
  assert.equal(rows[2].children[0].textContent,'<b>任务</b>');
  assert.equal(rows[2].children[2].textContent,'待统计');
  rows[1].onclick();await flush();
  assert.equal(picker[1].sessionId,'two');
  receive({...picker[1],ok:true,compaction:{sessionId:'two',assistantCount:13,threshold:90}});
  await flush();
  assert.equal(ids.sessionTitle.textContent,'样式检查');
  assert.equal(ids.roundCount.textContent,'13');
  assert.equal(ids.returnMain.hidden,false);
  await ids.manualCompress.onclick();assert.deepEqual(sent,[]);
  ids.returnMain.onclick();await flush();
  assert.equal(picker[2].sessionId,'one');
  receive({...picker[2],ok:true,compaction:{sessionId:'one',assistantCount:0,threshold:90}});
  assert.equal(ids.returnMain.hidden,true);
  assert.equal(ids.roundCount.textContent,'0');
  assert.deepEqual(sent,[]);
});

test('浮窗切换仅向选定子会话压缩，旧列表、错会话及关闭后的回包不生效',async()=>{
  const {ids,sent,picker,push,receive,expand,onRead}=await overlay();
  push(null);await expand();ids.sessionTrigger.onclick();await flush();
  ids.pickerBack.onclick();ids.sessionTrigger.onclick();await flush();
  receive({...picker[0],ok:true,threshold:90,sessions:choices});
  assert.equal(ids.sessionList.children.length,0);
  receive({...picker[1],ok:false});assert.match(ids.pickerNotice.textContent,/刷新/);
  ids.pickerRefresh.onclick();await flush();
  receive({...picker[2],ok:true,threshold:90,sessions:choices});
  const select=()=>ids.sessionList.children.filter(row=>row.className==='session-row')[1].onclick();
  select();await flush();receive({...picker[3],ok:true,compaction:{sessionId:'wrong'}});
  assert.equal(ids.roundCount.textContent,'5');assert.match(ids.pickerNotice.textContent,/未能切换/);
  ids.pickerRefresh.onclick();await flush();receive({...picker[4],ok:true,threshold:90,sessions:choices});
  select();await flush();
  const compaction={sessionId:'two',assistantCount:13,threshold:90};
  onRead(()=>({sessionId:'two',compaction}));
  receive({...picker[5],ok:true,compaction});
  await ids.manualCompress.onclick();await ids.manualCompress.onclick();
  assert.deepEqual(sent,[['two','manualCompress']]);
});

test('展开后按正文和标题总高自适应，详情增减及收起时不重复调整窗口', async () => {
  const { ids, push, expand, sizes, measure } = await overlay();
  push(null);
  await expand();
  measure(345.2);
  await flush();
  assert.deepEqual(sizes.at(-1),[320,390]);
  const first=sizes.length;
  measure(345.2);
  assert.equal(sizes.length,first);
  ids.sessionDetails.open=true;
  measure(463.1);
  measure(485);
  await flush();
  assert.deepEqual(sizes.at(-1),[320,529]);
  measure(330);
  await ids.collapse.onclick();
  measure(460);
  await flush();
  assert.deepEqual(sizes.at(-1),[48,48]);
});

test('悬浮窗只显示服务商错误计数和当前压缩状态，不弹通用运行错误提示', async () => {
  const { ids, push, expand } = await overlay();
  const stats = { upstreamErrors: 4, lastError: { message: '示例运行错误' } };
  push(null, { stats });
  await expand();
  assert.equal(ids.error, undefined);
  assert.equal(String(ids.upstreamErrors.textContent), '4');
  assert.equal(ids.recovery.hidden, true);
  assert.doesNotMatch(html, /最近有运行错误|stats\.lastError/);
  push('retrying', { stats, message: '压缩未被接收，正在重试。' });
  assert.equal(ids.recoveryMessage.textContent, '压缩未被接收，正在重试。');
});

test('状态球和面板只显示当前会话，恢复消息保持纯文本，切换时立即清空', async () => {
  const { ids, push, switchTo } = await overlay();
  push('pending', { sourceId: 'other', message: '非当前会话' });
  assert.equal(ids.recovery.hidden, true);
  assert.equal(ids.roundCount.textContent, '等待统计');
  assert.doesNotMatch(ids.collapsed['aria-label'], /压缩中/);
  const message = '<b>请等待</b>';
  const marks = new Set();
  for (const state of ['queued', 'preparing', 'pending', 'retrying', 'continued', 'failed']) {
    push(state, { message });
    assert.equal(ids.compactionState.dataset.state, state);
    assert.equal(ids.collapsed.dataset.state, state);
    assert.equal(ids.recoveryMessage.textContent, message);
    assert.equal(ids.manualCompress.disabled, ['queued', 'preparing', 'pending', 'retrying'].includes(state));
    if (state === 'queued') assert.match(ids.compactionState.textContent, /等待安全压缩/);
    assert.equal(ids.roundFill.style.transform, 'scaleX(0.5)');
    marks.add(ids.orbLabel.textContent);
  }
  assert.equal(marks.size, 6);
  assert.ok(marks.has('重试'));
  switchTo('two');
  assert.equal(ids.recoveryMessage.textContent, '');
  assert.equal(ids.recovery.hidden, true);
  assert.doesNotMatch(ids.compactionDetail.textContent, /one/);
  push('pending', { sessionId: 'two' });
  push(null, { sessionId: 'two' });
  assert.equal(ids.recovery.hidden, true);
  assert.equal(ids.manualCompress.disabled, false);
});

test('提前压缩各阶段同步浮球、面板、提示和按钮，忙态撤销手动确认且不发命令', async () => {
  const { ids, sent, actions, push, expand } = await overlay();
  const stages = [
    ['warning', 85, '即将压缩', '提醒', '压缩当前会话', /手动压缩/],
    ['waitingTools', 90, '等待工具完成', '工具', '等待工具完成…', /工具完成/],
    ['handoff', 91, '正在交接进度', '交接', '正在交接进度…', /交接进度/],
    ['protecting', 95, '安全暂停', '暂停', '正在尝试安全暂停…', /确认安全/],
    ['resuming', 3, '正在恢复任务', '恢复', '正在恢复任务…', /新消息/],
  ];
  for (const [state, assistantCount, label, mark, button, hint] of stages) {
    const busy = state !== 'warning';
    push(state, { assistantCount, threshold: 90, message: '' });
    assert.equal(ids.collapsed.dataset.state, state);
    assert.equal(ids.collapsed.dataset.busy, String(busy));
    assert.ok(ids.collapsed['aria-label'].includes(label));
    assert.equal(ids.orbLabel.textContent, mark);
    await expand();
    assert.equal(ids.compactionState.dataset.state, state);
    assert.equal(ids.compactionState.dataset.busy, String(busy));
    assert.equal(ids.compactionState.textContent, label);
    assert.equal(ids.manualCompress.disabled, busy);
    assert.equal(ids.manualCompress.textContent, button);
    assert.equal(ids.recovery.hidden, false);
    assert.match(ids.recoveryMessage.textContent, hint);
    const message = `<b>${label}</b>`;
    push(state, { assistantCount, threshold: 90, message });
    assert.equal(ids.recoveryMessage.textContent, message);
    assert.match(ids.recoveryTime.textContent, /^\d\d:\d\d$/);
    await ids.manualCompress.onclick();
    assert.equal(ids.manualCompress.dataset.confirm, String(!busy));
    if (busy) assert.equal(ids.actionStatus.textContent, '');
    await ids.collapse.onclick();
  }
  assert.deepEqual(actions, []);
  assert.deepEqual(sent, []);
  push(null);
  assert.equal(ids.recovery.hidden, true);
  assert.equal(ids.manualCompress.disabled, false);
  assert.equal(ids.collapsed.dataset.busy, 'false');
});

test('预警仍可手动二次确认，发送前若读到新忙态则不登记或发送', async () => {
  for (const state of ['warning', 'waitingTools', 'handoff', 'protecting', 'resuming']) {
    const { ids, sent, actions, push, expand } = await overlay();
    push('warning', { assistantCount: 85, threshold: 90 });
    await expand();
    await ids.manualCompress.onclick();
    assert.match(ids.manualCompress.textContent, /确认/);
    assert.deepEqual(sent, []);
    push(state);
    await ids.manualCompress.onclick();
    assert.deepEqual(sent, state === 'warning' ? [['one', 'manualCompress']] : []);
    assert.deepEqual(actions, state === 'warning' ? ['manualCompress'] : []);
    assert.equal(ids.manualCompress.disabled, state !== 'warning');
    assert.equal(ids.compactionState.dataset.state, state);
  }
});

test('达到自动阈值时，准备和压缩阶段均不登记或发送；失败后仍需手动二次确认', async () => {
  const { ids, sent, actions, push, expand } = await overlay();
  push('queued', { assistantCount: 11 });
  await expand();
  await ids.manualCompress.onclick();
  push('preparing', { assistantCount: 11 });
  push('pending', { assistantCount: 11 });
  await flush();
  await ids.manualCompress.onclick();
  await ids.manualCompress.onclick();
  assert.deepEqual(actions, []);
  assert.deepEqual(sent, []);
  push('failed');
  await flush();
  await ids.manualCompress.onclick();
  assert.deepEqual(sent, []);
  assert.match(ids.manualCompress.textContent, /确认/);
  await ids.manualCompress.onclick();
  assert.deepEqual(sent, [['one', 'manualCompress']]);
  assert.deepEqual(actions, ['manualCompress']);
});

test('恢复推送打断手动确认，旧的同会话读取不能覆盖新推送', async () => {
  const { ids, sent, push, onRead, expand } = await overlay();
  let resolve;
  onRead(() => new Promise(done => { resolve = done; }));
  push(null);
  await expand();
  await ids.manualCompress.onclick();
  push('pending');
  resolve({ compaction: { sessionId: 'one', recovery: null } });
  await flush();
  assert.equal(ids.manualCompress.disabled, true);
  push('failed');
  await ids.manualCompress.onclick();
  assert.match(ids.manualCompress.textContent, /确认/);
  assert.deepEqual(sent, []);
});

test('确认期间换会话，不能沿用前一会话的授权；发送前读到恢复中也不发', async () => {
  const { ids, push, sent, actions, expand } = await overlay();
  push(null);
  await expand();
  await ids.manualCompress.onclick();
  push(null, { sessionId: 'two' });
  await flush();
  await ids.manualCompress.onclick();
  assert.match(ids.manualCompress.textContent, /确认/);
  push('pending', {sessionId: 'two'});
  await ids.manualCompress.onclick();
  assert.deepEqual(sent, []);
  assert.deepEqual(actions, []);
  assert.equal(ids.manualCompress.disabled, true);
});

test('展开、跨阈值、重复推送、再次展开均不自动登记或发送，手动仍需二次确认', async () => {
  const { ids, sent, actions, push, expand } = await overlay();
  push(null, { rounds: 99, assistantCount: 9 });
  await expand();
  for (const assistantCount of [10, 11, 12, 12]) push(null, { rounds: 99, assistantCount });
  await ids.collapse.onclick();
  await expand();
  assert.equal(ids.roundCount.textContent, '12');
  assert.equal(ids.roundFill.style.transform, 'scaleX(1)');
  assert.match(ids.compactionDetail.textContent, /达到压缩阈值/);
  assert.deepEqual(actions, []);
  assert.deepEqual(sent, []);
  assert.doesNotMatch(script, /evaluateAuto|continueWithSummary|createSession\(|recoverPendingAuto|continueInNewSession/);
  await ids.manualCompress.onclick();
  assert.deepEqual(sent, []);
  await ids.manualCompress.onclick();
  assert.deepEqual(sent, [['one', 'manualCompress']]);
  assert.deepEqual(actions, ['manualCompress']);
});

test('助手消息独立于成功任务、请求和调用，压缩后未知不显示零或沿用过期读取', async () => {
  const { ids, push, expand, onRead } = await overlay();
  const turnStats = { scope: 'main', turns: 14, successfulTurns: 11, modelRequests: 77, toolCalls: 38, failedToolCalls: 1 };
  let resolve;
  onRead(() => new Promise(done => { resolve = done; }));
  push(null, { rounds: 11, assistantCount: 45, threshold: 90, turnStats });
  await expand();
  assert.equal(ids.roundCount.textContent, '45');
  assert.match(ids.roundLimit.textContent, /90 条/);
  assert.equal(ids.roundFill.style.transform, 'scaleX(0.5)');
  assert.match(ids.compactionDetail.textContent, /主会话 · 成功任务 11 \/ 14\n模型请求 77 次 · 工具调用 38 次（失败 1 次）/);
  assert.doesNotMatch(ids.compactionDetail.textContent, /轮/);
  push(null, { rounds: 0, assistantCount: null, threshold: 90 });
  resolve({ compaction: { sessionId: 'one', assistantCount: 45, threshold: 90 } });
  await flush();
  assert.equal(ids.roundCount.textContent, '等待统计');
  assert.equal(ids.roundTrack.hidden, true);
  assert.equal(ids.compactionState.textContent, '自动压缩已开启');
  push(null, { assistantCount: 0, autoCompact: false });
  assert.equal(ids.roundCount.textContent, '0');
  assert.equal(ids.roundTrack.hidden, false);
  assert.equal(ids.compactionState.textContent, '自动压缩已关闭');
  push(null, { assistantCount: null, autoCompact: null });
  assert.equal(ids.compactionState.textContent, '自动压缩待确认');
});

test('同会话双通道迟到快照不能让助手消息46闪成0或较小值，恢复缺失或相等也保护', async t => {
  for (const channel of ['overlay', 'event']) for (const recovery of [null, 'pending']) {
    await t.test(`${channel} · ${recovery || '无恢复状态'}`, async () => {
      const { ids, push, expand } = await overlay(async id => ({ id, title: '同一会话' }));
      const latest = { instanceId: 'run-one', sequence: 46 };
      push(recovery, { assistantCount: 46, snapshot: latest, channel, at: 1000, message: '当前状态' });
      await expand();
      const lateChannel = channel === 'overlay' ? 'event' : 'overlay';
      for (const [sequence, assistantCount] of [[45, 0], [44, 12]]) {
        push(recovery, { assistantCount, snapshot: { ...latest, sequence }, channel: lateChannel, at: 1000, message: '迟到状态' });
        assert.equal(ids.roundCount.textContent, '46');
        assert.equal(ids.sessionTitle.textContent, '同一会话');
        assert.equal(ids.shell.hidden, false);
        assert.equal(ids.recoveryMessage.textContent, recovery ? '当前状态' : '');
      }
      push(recovery, { assistantCount: 47, snapshot: { ...latest, sequence: 47 }, channel: lateChannel, at: 1000 });
      assert.equal(ids.roundCount.textContent, '47');
    });
  }
});

test('同实例旧快照不能借恢复状态较新或缺失覆盖计数与当前恢复提示', async () => {
  for (const [currentRecovery, lateRecovery, lateAt] of [
    ['pending', null, 1000], [null, 'pending', 2000], ['pending', 'failed', 2000],
  ]) {
    const { ids, push, expand } = await overlay();
    push(currentRecovery, { assistantCount: 46, snapshot: { instanceId: 'run-one', sequence: 46 }, at: 1000, message: '当前状态' });
    await expand();
    push(lateRecovery, { assistantCount: 0, snapshot: { instanceId: 'run-one', sequence: 45 }, at: lateAt, message: '迟到状态' });
    assert.equal(ids.roundCount.textContent, '46');
    assert.equal(ids.compactionState.dataset.state, currentRecovery || 'idle');
    assert.equal(ids.recoveryMessage.textContent, currentRecovery ? '当前状态' : '');
  }
});

test('单次读取的较旧同实例快照不能覆盖当前计数，恢复缺失或相等也保护', async t => {
  for (const recovery of [null, 'pending']) {
    await t.test(recovery || '无恢复状态', async () => {
      const { ids, push, expand, onRead } = await overlay();
      let resolve;
      onRead(() => new Promise(done => { resolve = done; }));
      push(recovery, { assistantCount: 46, snapshot: { instanceId: 'run-one', sequence: 46 }, at: 1000 });
      await expand();
      resolve({ sessionId: 'one', compaction: {
        sessionId: 'one', assistantCount: 0, snapshot: { instanceId: 'run-one', sequence: 45 },
        recovery: recovery ? { state: recovery, at: 1000 } : null,
      } });
      await flush();
      assert.equal(ids.roundCount.textContent, '46');
      assert.equal(ids.compactionState.dataset.state, recovery || 'idle');
    });
  }
});

test('快照顺序保护不放宽单次读取的对象、请求及会话身份保护', async () => {
  const { ids, push, expand, onRead } = await overlay();
  const requests = [];
  onRead(sessionId => new Promise(resolve => { requests.push({ sessionId, resolve }); }));
  push(null, { assistantCount: 45, snapshot: { instanceId: 'run-one', sequence: 45 } });
  await expand();
  push(null, { assistantCount: 46, snapshot: { instanceId: 'run-one', sequence: 46 }, channel: 'event' });
  requests[0].resolve({ compaction: { sessionId: 'one', assistantCount: 0, snapshot: { instanceId: 'run-one', sequence: 100 } } });
  await flush();
  assert.equal(ids.roundCount.textContent, '46');
  await ids.collapse.onclick();
  await expand();
  push(null, { sessionId: 'two', assistantCount: 7, snapshot: { instanceId: 'run-one', sequence: 101 } });
  await ids.collapse.onclick();
  await expand();
  push(null, { sessionId: 'one', assistantCount: 47, snapshot: { instanceId: 'run-one', sequence: 102 } });
  await ids.collapse.onclick();
  await expand();
  requests[1].resolve({ compaction: { sessionId: 'one', assistantCount: 0, snapshot: { instanceId: 'run-one', sequence: 104 } } });
  requests[2].resolve({ compaction: { sessionId: 'two', assistantCount: 0, snapshot: { instanceId: 'run-one', sequence: 105 } } });
  await flush();
  assert.deepEqual(requests.map(request => request.sessionId), ['one', 'one', 'two', 'one']);
  assert.equal(ids.roundCount.textContent, '47');
  requests[3].resolve({ compaction: { sessionId: 'one', assistantCount: 48, snapshot: { instanceId: 'run-one', sequence: 106 } } });
  await flush();
  assert.equal(ids.roundCount.textContent, '48');
});

test('更高序号的合法压缩后0或较小值仍显示，双通道和单次读取均不按数字拒绝', async () => {
  for (const channel of ['overlay', 'event', 'read']) {
    for (const recovery of [null, 'pending']) for (const assistantCount of [0, 3]) {
      const { ids, push, expand, onRead } = await overlay();
      push(recovery, { assistantCount: 45, snapshot: { instanceId: 'run-one', sequence: 45 }, at: 1000 });
      const compaction = {
        sessionId: 'one', assistantCount, snapshot: { instanceId: 'run-one', sequence: 46 },
        recovery: recovery ? { state: recovery, at: 1000 } : null,
      };
      if (channel === 'read') {
        onRead(() => ({ sessionId: 'one', compaction }));
        await expand();
      } else {
        await expand();
        push(recovery, { assistantCount, snapshot: compaction.snapshot, channel, at: 1000 });
      }
      assert.equal(ids.roundCount.textContent, String(assistantCount));
      assert.equal(ids.shell.hidden, false);
    }
  }
});

test('切换会话时不沿用前一会话的序号或恢复时间，切回后仍可接受新计数', async () => {
  const { ids, push, expand } = await overlay();
  push('pending', { assistantCount: 46, snapshot: { instanceId: 'run-one', sequence: 100 }, at: 2000 });
  await expand();
  push('failed', { sessionId: 'two', assistantCount: 0, snapshot: { instanceId: 'run-one', sequence: 1 }, at: 1000 });
  assert.equal(ids.roundCount.textContent, '0');
  assert.equal(ids.compactionState.dataset.state, 'failed');
  push(null, { assistantCount: 7, snapshot: { instanceId: 'run-one', sequence: 2 } });
  assert.equal(ids.roundCount.textContent, '7');
  assert.equal(ids.recovery.hidden, true);
});

test('会话选择回包保留快照，切入后同会话迟到推送不能覆盖所选计数', async () => {
  const { ids, push, expand, receive, picker } = await overlay();
  push('pending', { assistantCount: 46, snapshot: { instanceId: 'run-one', sequence: 100 }, at: 2000 });
  await expand();
  ids.sessionTrigger.onclick();await flush();
  receive({ ...picker[0], ok: true, threshold: 90, sessions: choices });
  ids.sessionList.children.filter(row => row.className === 'session-row')[1].onclick();await flush();
  receive({ ...picker[1], ok: true, compaction: {
    sessionId: 'two', assistantCount: 13, threshold: 90, snapshot: { instanceId: 'run-one', sequence: 3 },
  } });
  assert.equal(ids.roundCount.textContent, '13');
  assert.equal(ids.sessionTitle.textContent, '样式检查');
  push(null, { sessionId: 'two', assistantCount: 0, snapshot: { instanceId: 'run-one', sequence: 2 } });
  assert.equal(ids.roundCount.textContent, '13');
  push(null, { sessionId: 'two', assistantCount: 14, snapshot: { instanceId: 'run-one', sequence: 4 } });
  push(null, { sessionId: 'two', assistantCount: 0, snapshot: { instanceId: 'run-one', sequence: 3 } });
  assert.equal(ids.roundCount.textContent, '14');
  assert.equal(ids.sessionTitle.textContent, '样式检查');
});

test('不同运行实例的有效推送与单次读取允许重启后的低序号和较早恢复时间', async () => {
  for (const channel of ['overlay', 'event', 'read']) {
    const { ids, push, expand, onRead } = await overlay();
    push('pending', { assistantCount: 46, snapshot: { instanceId: 'run-old', sequence: 900 }, at: 9000 });
    if (channel === 'read') {
      onRead(() => ({ sessionId: 'one', compaction: {
        sessionId: 'one', assistantCount: 0, snapshot: { instanceId: 'run-new', sequence: 1 },
        recovery: { state: 'failed', at: 1000 },
      } }));
      await expand();
    } else {
      await expand();
      push('failed', { assistantCount: 0, snapshot: { instanceId: 'run-new', sequence: 1 }, channel, at: 1000 });
    }
    assert.equal(ids.roundCount.textContent, '0');
    assert.equal(ids.compactionState.dataset.state, 'failed');
    push(null, { assistantCount: 3, snapshot: { instanceId: 'run-new', sequence: 2 } });
    push('pending', { assistantCount: 0, snapshot: { instanceId: 'run-new', sequence: 1 }, at: 10000 });
    assert.equal(ids.roundCount.textContent, '3');
    assert.equal(ids.recovery.hidden, true);
  }
});

test('快照不会放宽同实例或无快照状态的恢复时间拒旧保护', async () => {
  for (const channel of ['overlay', 'event', 'read']) for (const stamped of [false, true]) {
    const { ids, push, expand, onRead } = await overlay();
    const snapshot = stamped ? { instanceId: 'run-one', sequence: 1 } : undefined;
    const nextSnapshot = stamped ? { ...snapshot, sequence: 2 } : undefined;
    push('pending', { assistantCount: 46, snapshot, at: 2000, message: '当前恢复' });
    if (channel === 'read') {
      onRead(() => ({ compaction: {
        sessionId: 'one', assistantCount: 0, snapshot: nextSnapshot,
        recovery: { state: 'failed', at: 1000, message: '旧恢复' },
      } }));
      await expand();
    } else {
      await expand();
      push('failed', { assistantCount: 0, snapshot: nextSnapshot, channel, at: 1000, message: '旧恢复' });
    }
    assert.equal(ids.roundCount.textContent, '46');
    assert.equal(ids.recoveryMessage.textContent, '当前恢复');
  }
});

test('缺失或无效快照沿用旧逻辑，不把合法较小计数冻结', async () => {
  const invalid = [undefined, null, {}, { instanceId: '', sequence: 1 }, { instanceId: 1, sequence: 1 },
    { instanceId: 'run-one', sequence: 0 }, { instanceId: 'run-one', sequence: -1 },
    { instanceId: 'run-one', sequence: 1.5 }, { instanceId: 'run-one', sequence: '1' },
    { instanceId: 'run-one', sequence: Number.MAX_SAFE_INTEGER + 1 }];
  for (const snapshot of invalid) {
    const { ids, push } = await overlay();
    push(null, { assistantCount: 46, snapshot: { instanceId: 'run-one', sequence: 46 } });
    push(null, { assistantCount: 0, snapshot });
    assert.equal(ids.roundCount.textContent, '0');
    push(null, { assistantCount: 1, snapshot: { instanceId: 'run-one', sequence: 1 } });
    assert.equal(ids.roundCount.textContent, '1');
  }
});

test('会话名读取支持主会话与子任务，切换清空旧标题，迟到响应和标识符不能冒充名称', async () => {
  let finish;
  const { ids, push, expand } = await overlay(async id => {
    if (id === 'one') return { session: { id, title: '  主会话   名称  ' } };
    if (id === 'two') return new Promise(done => { finish = done; });
    if (id === 'three') return { sessionId: id, title: '子任务名称' };
    if (id === 'four') return { id, title: id };
    if (id === 'five') return { id: 'wrong', title: '串会话' };
    throw Error('不可用');
  });
  push(null);
  await expand();
  assert.equal(ids.sessionTitle.textContent, '主会话 名称');
  ids.sessionDetails.open = true;
  const turnStats = { scope: 'subagent', agentName: '前端检查' };
  push(null, { sessionId: 'two', turnStats });
  assert.equal(ids.sessionTitle.textContent, '前端检查');
  assert.equal(ids.sessionDetails.open, false);
  push(null, { sessionId: 'three', turnStats });
  await flush();
  finish({ title: '旧任务' });
  await flush();
  assert.equal(ids.sessionTitle.textContent, '子任务名称');
  push(null, { sessionId: 'four', turnStats });
  await flush();
  assert.equal(ids.sessionTitle.textContent, '前端检查');
  push(null, { sessionId: 'five', turnStats: { ...turnStats, agentName: '12345678-abcd-1234-5678-123456789abc' } });
  await flush();
  assert.equal(ids.sessionTitle.textContent, '未命名子任务');
  push(null, { sessionId: 'six' });
  await flush();
  assert.equal(ids.sessionTitle.textContent, '未命名会话');
  assert.doesNotMatch(ids.compactionDetail.textContent, /six|three|two/);
});

test('页面直读有效时不查询后台，重新展开不受刷新间隔限制', async () => {
  let title = '旧标题';
  const { ids, push, expand, titles, receive } = await overlay(async id => ({ session: { id, name: title } }));
  push(null);
  await expand();
  assert.equal(ids.sessionTitle.textContent, '旧标题');
  await ids.collapse.onclick();
  title = '新标题';
  await expand();
  assert.equal(ids.sessionTitle.textContent, '新标题');
  receive({ type: 'resize', width: 48 });
  title = '再次改名';
  receive({ type: 'resize', width: 320 });
  await flush();
  assert.equal(ids.sessionTitle.textContent, '再次改名');
  assert.deepEqual(titles, []);
});

test('页面单查缺失、异常、空、无有效标题或错会话时只发一次后台请求，标题以纯文本显示', async () => {
  for (const getSession of [
    undefined, async () => { throw Error('不可用'); }, async () => null,
    async () => ({ ok: false, name: '错误' }), async () => ({ session: null, name: '空结果' }),
    async id => ({ id, title: '   ', name: id }), async () => ({ id: 'other', title: '错会话' }),
    async () => ({ session: { sessionId: 'other', name: '错会话' } }),
  ]) {
    const { ids, push, expand, titles, receive } = await overlay(getSession);
    push(null);
    assert.deepEqual(titles, []);
    await expand();
    push(null);
    await flush();
    assert.equal(titles.length, 1);
    assert.ok(Number.isSafeInteger(titles[0].requestId));
    assert.deepEqual(titles[0], { type: 'sessionTitle', sessionId: 'one', requestId: titles[0].requestId });
    assert.equal(ids.sessionTitle.textContent, '未命名会话');
    receive({ ...titles[0], title: '  <b>示例</b>   标题  ' });
    assert.equal(ids.sessionTitle.textContent, '<b>示例</b> 标题');
  }
});

test('后台子任务不抢主会话，显式绑定子任务后按会话和请求编号接收标题', async () => {
  const { ids, push, expand, titles, receive, event } = await overlay();
  push(null);
  await expand();
  event({ name: 'chat.run.started', payload: { sessionId: 'child', scope: 'subagent' } });
  event({ name: 'chat.run.started', sessionId: 'child', scope: 'subagent' });
  await flush();
  assert.equal(titles.length, 1);
  receive({ ...titles[0], title: '主标题' });
  assert.equal(ids.sessionTitle.textContent, '主标题');
  push(null, { sessionId: 'child', turnStats: { scope: 'subagent', agentName: '示例助手' } });
  await flush();
  assert.equal(ids.sessionTitle.textContent, '示例助手');
  assert.equal(titles[1].sessionId, 'child');
  receive({ ...titles[1], sessionId: 'one', title: '错误主标题' });
  receive({ ...titles[1], requestId: String(titles[1].requestId), title: '错误序号' });
  assert.equal(ids.sessionTitle.textContent, '示例助手');
  receive({ ...titles[1], title: '子任务标题' });
  assert.equal(ids.sessionTitle.textContent, '子任务标题');
  push(null);
  await flush();
  assert.notEqual(titles[2].requestId, titles[0].requestId);
  receive({ ...titles[0], title: '迟到主标题' });
  receive({ ...titles[1], title: '迟到子标题' });
  assert.equal(ids.sessionTitle.textContent, '未命名会话');
  receive({ ...titles[2], title: '新主标题' });
  receive({ ...titles[2], title: '重复回包' });
  assert.equal(ids.sessionTitle.textContent, '新主标题');
});

test('后台发送失败或空标题允许随后刷新，重新展开后丢弃同会话的旧请求', async () => {
  let fail = true;
  const { ids, push, expand, titles, receive, advance } = await overlay(undefined, async () => {
    if (fail) throw Error('暂不可用');
  });
  push(null);
  await expand();
  fail = false;
  advance(5001);
  push(null);
  await flush();
  assert.equal(titles.length, 2);
  receive({ ...titles[1], title: '' });
  advance(5001);
  push(null);
  await flush();
  assert.equal(titles.length, 3);
  await ids.collapse.onclick();
  await expand();
  assert.equal(titles.length, 4);
  receive({ ...titles[2], title: '旧请求' });
  assert.equal(ids.sessionTitle.textContent, '未命名会话');
  receive({ ...titles[3], title: '查询成功' });
  assert.equal(ids.sessionTitle.textContent, '查询成功');
  advance(15001);
  push(null);
  await flush();
  assert.equal(titles.length, 5);
  receive({ ...titles[4], title: '' });
  assert.equal(ids.sessionTitle.textContent, '查询成功');
});

test('最近返回模型仅记住最近一条有效响应或响应头，不随请求模型及映射值变化', async () => {
  const { ids, receive, expand } = await overlay();
  const update = (response, responseSource, request = '示例请求') => {
    receive({ type: 'state', payload: { recentModels: { request, response, responseSource } } });
  };
  update('示例映射', 'mapped');
  await expand();
  assert.equal(ids.responseModel.textContent, '暂无记录');
  update('  示例返回  ', 'response');
  assert.equal(ids.responseModel.textContent, '示例返回');
  for (const [response, source] of [
    ['示例映射', 'mapped'], ['无来源', undefined], ['空来源', 'none'], [null, 'response'],
    [' ', 'header'], ['未知', 'response'], [' UNKNOWN ', 'header'], ['__redacted__', 'response'],
  ]) {
    update(response, source, '新请求');
    assert.equal(ids.requestModel.textContent, '新请求');
    assert.equal(ids.responseModel.textContent, '示例返回');
    assert.equal(ids.responseModel['aria-label'], '最近返回模型示例返回');
  }
  update('示例响应头', 'header');
  receive({ type: 'state', payload: { recentModels: null } });
  assert.equal(ids.responseModel.textContent, '示例响应头');
  assert.equal(ids.responseModel['aria-label'], '最近返回模型示例响应头');
});
