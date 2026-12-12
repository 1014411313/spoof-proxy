'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../pages/overlay.html'), 'utf8');

test('悬浮统计的 DOM 朗读顺序与视觉顺序一致', () => {
  const stats = [...html.matchAll(/<div class="stat(?: err)?">([\s\S]*?)<\/div>/g)];
  assert.equal(stats.length, 4);
  for (const [, content] of stats) {
    assert.deepEqual([...content.matchAll(/<(span|b)\b/g)].map(([, tag]) => tag), ['span', 'b']);
  }
  assert.doesNotMatch(html, /\.stat\s*\{[^}]*\border\s*:/);
  assert.match(html, /--canvas:#f4f6fb[^}]*--blue:#365cf5[^}]*--mint:#159b75[^}]*--amber:#bd790e/);
  assert.match(html, /linear-gradient\(115deg,#192b4b 0%,#203b68 64%,#235278 100%\)/);
  assert.match(html, /\.collapsed:focus-visible\{[^}]*box-shadow:/);
  assert.match(html, /@media\(prefers-reduced-motion:reduce\)/);
  assert.match(html, /-webkit-tap-highlight-color:transparent/);
  assert.doesNotMatch(html, /@media\s*\((?:min|max)-width\s*:/);
  assert.match(html, /const EXPANDED_WIDTH=320, EXPANDED_HEIGHT=410/);
});

test('浮层渲染注入 DOM 时保留稀疏点并将缺失值显示为未知', () => {
  const source = ['function knownCount', 'function displayCount', 'function draw'].map((signature) => {
    const start = html.indexOf(signature);
    assert.notEqual(start, -1, `应找到 ${signature}`);
    if (signature !== 'function draw') return html.slice(start, html.indexOf('\n', start));
    const end = html.indexOf('\n}', start);
    assert.notEqual(end, -1, 'draw 应有独立结束行');
    return html.slice(start, end + 2);
  }).join('\n');
  class Element {
    constructor(id) {
      this.id = id; this.textContent = ''; this.hidden = false; this.dataset = {}; this.style = {}; this.attributes = {}; this.children = [];
      const names = new Set();
      this.classList = { add: name => names.add(name), remove: name => names.delete(name), toggle: (name, enabled) => enabled ? names.add(name) : names.delete(name), contains: name => names.has(name) };
    }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    replaceChildren() { this.children = []; }
    append(child) { this.children.push(child); }
  }
  const ids = new Map(['pluginVersion','successRate','rateCount','rateSparkline','requestModel','responseModel','collapsed','collapsedRequests','dot','tinyDot','title','requests','forwarded','upstreamErrors','compacted','trimmed','ratio','endpoint','error','compactionState','compactionDetail','manualCompress'].map(id => [id, new Element(id)]));
  const nowMinute = Math.floor(Date.now() / 60000);
  const sandbox = { Date, Number, Math, Map, Array, Object, Intl, setTimeout() { return 1; }, document: { getElementById: id => ids.get(id), createElement: tag => new Element(tag) } };
  vm.createContext(sandbox);
  vm.runInContext(`const $=id=>document.getElementById(id);let state={running:true,stats:{forwarded:0,upstreamErrors:1,compacted:0,trimmed:0},port:0,telemetry:{realtime:{minutes:[{minute:${nowMinute - 3},total:2,succeeded:2},{minute:${nowMinute - 1},total:3}] }},recentModels:{request:'nova-pro'}};let lastDrawRequests=null,autoRunning=false,compressing=false,autoStatus={kind:'disabled',text:'禁用',detail:''};\n${source}\nthis.drawOverlay=draw;`, sandbox);
  sandbox.drawOverlay();
  assert.equal(ids.get('requests').textContent, '—');
  assert.equal(ids.get('forwarded').textContent, '0', '真实的零值仍可显示');
  assert.equal(ids.get('upstreamErrors').textContent, '1');
  assert.equal(ids.get('endpoint').textContent, '监听地址未知', '无端口时不编造默认端口');
  assert.equal(ids.get('ratio').hidden, false);
  assert.equal(ids.get('successRate').textContent, '未知', '成功计数缺失不能伪装成 0%');
  assert.match(ids.get('successRate').attributes['aria-label'], /数据不完整/);
  assert.equal(ids.get('rateSparkline').children.length, 60);
  assert.equal(ids.get('rateSparkline').children[0].dataset.state, 'empty', '稀疏分钟由前端按时间轴补齐为空档');
  assert.equal(ids.get('rateSparkline').children[58].dataset.state, 'unknown', '有总量但成功字段缺失时显示未知');
  assert.equal(ids.get('requestModel').textContent, 'nova-pro');
  assert.equal(ids.get('responseModel').textContent, '未知');
});

test('压缩命令先完成发送，再写入 sent 并绑定 runId；只有明确拒绝码可判定 not_sent', async () => {
  const sources = ['sendCompressionCommand', 'bindCompressionRun', 'runIdOf', 'isDefinitelyNotSent'].map((name) => {
    const match = html.match(new RegExp(`(?:async )?function ${name}\\([^\n]+`));
    assert.ok(match, `应找到 ${name}`);
    return match[0];
  });
  const events = [];
  const sandbox = {
    aicode: {
      chat: {
        async sendMessage() { events.push('send-resolved'); },
        async getRunState() { return { run: { runId: 'run-1' } }; },
      },
      async invoke(_handler, args) { events.push(args.action); return { acquired: true }; },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(`let manualOperationState=null;\n${sources.join('\n')}\nthis.api={sendCompressionCommand,isDefinitelyNotSent};`, sandbox);
  assert.equal(await sandbox.api.sendCompressionCommand('s', 'op-1'), 'sent');
  assert.deepEqual(events, ['send-resolved', 'sent', 'bind']);
  assert.equal(sandbox.api.isDefinitelyNotSent({ code: 'CHAT_BUSY' }), true);
  assert.equal(sandbox.api.isDefinitelyNotSent({ code: 'CHAT_UI_UNAVAILABLE' }), true);
  assert.equal(sandbox.api.isDefinitelyNotSent(new Error('network disconnected')), false);

  for (const [error, delivery] of [[{ code: 'CHAT_BUSY' }, 'not_sent'], [{ code: 'CHAT_UI_UNAVAILABLE' }, 'not_sent'], [{ code: 'ECONNRESET' }, 'unknown']]) {
    events.length = 0;
    sandbox.aicode.chat.sendMessage = async () => { throw error; };
    await assert.rejects(sandbox.api.sendCompressionCommand('s', 'op-2'), (caught) => caught.delivery === delivery);
    assert.deepEqual(events, [], 'sendMessage reject 时不能调用 sent/bind');
  }
  events.length = 0;
  sandbox.aicode.chat.sendMessage = async () => events.push('send-resolved');
  sandbox.aicode.invoke = async (_handler, args) => { events.push(args.action); if (args.action === 'sent') throw new Error('sent registry response lost'); return { acquired: true }; };
  await assert.rejects(sandbox.api.sendCompressionCommand('s', 'op-3'), (caught) => caught.delivery === 'unknown');
  assert.deepEqual(events, ['send-resolved', 'sent'], '已入队后登记失败仍是 unknown，不进行 bind');
});

test('明确未入队可清理匹配 operation；unknown、sent/bound 与 ID 不匹配均保留', async () => {
  const names = ['compressionRunReleased', 'cancelCompressionRun', 'cleanupUnsentAutoOperation', 'handleAutoCompressionFailure'];
  const sources = names.map((name) => {
    const match = html.match(new RegExp(`(?:async )?function ${name}\\([^\\n]+`));
    assert.ok(match, `应找到 ${name}`);
    return match[0];
  });
  const contextFor = (cancelResult, initialRecord = { status: 'pending', operationId: 'op-1' }) => {
    const records = { key: initialRecord };
    const calls = [];
    const sandbox = {
      Date,
      String,
      aicode: { invoke: async (_handler, args) => { calls.push(args); return cancelResult; } },
      setAutoStatus(...args) { sandbox.status = args; },
      eventConfirms() { return false; },
      setAutoRecord(key, value) { records[key] = value; },
      getAutoRecord(key) { return records[key]; },
      clearAutoRecord(key, operationId) { if (records[key]?.operationId !== operationId) return false; delete records[key]; return true; },
      records,
      calls,
    };
    vm.createContext(sandbox);
    vm.runInContext(`${sources.join('\n')}\nthis.api={cleanupUnsentAutoOperation,handleAutoCompressionFailure};`, sandbox);
    return { api: sandbox.api, calls, records, sandbox };
  };

  const released = contextFor({ status: 'released', released: true, retained: false });
  const didRelease = await released.api.cleanupUnsentAutoOperation('key', 's', 'op-1');
  assert.equal(didRelease, true);
  assert.equal(released.records.key, undefined);
  assert.equal(JSON.stringify(released.calls), JSON.stringify([{ action: 'cancel', sessionId: 's', operationId: 'op-1', delivery: 'not_sent' }]));

  const unknown = contextFor({ status: 'refused', released: false, retained: true });
  await unknown.api.handleAutoCompressionFailure({ key: 'key', sessionId: 's', operationId: 'op-1', error: Object.assign(new Error('ambiguous transport error'), { delivery: 'unknown' }) });
  assert.equal(unknown.calls.length, 0, 'unknown 不调用清理接口');
  assert.equal(unknown.records.key.status, 'unconfirmed');
  assert.equal(unknown.records.key.operationId, 'op-1');

  const sentOrBound = contextFor({ status: 'refused', released: false, retained: true });
  assert.equal(await sentOrBound.api.cleanupUnsentAutoOperation('key', 's', 'op-1'), false);
  assert.equal(sentOrBound.records.key.operationId, 'op-1');

  const mismatch = contextFor({ status: 'released', released: true, retained: false }, { status: 'pending', operationId: 'op-other' });
  assert.equal(await mismatch.api.cleanupUnsentAutoOperation('key', 's', 'op-1'), false);
  assert.equal(mismatch.calls.length, 0, '本地登记 operationId 不同，不调用运行时取消');
  assert.equal(mismatch.records.key.operationId, 'op-other');
});

test('手动压缩异常后仅在匹配 run 的运行态确认结束时释放操作锁', async () => {
  const names = ['runIdOf', 'runIsRunning', 'runStateConfirmsStopped', 'releaseManualOperation', 'finishManualFailure'];
  const sources = names.map((name) => {
    const match = html.match(new RegExp(`(?:async )?function ${name}\\([^\\n]+`));
    assert.ok(match, `应找到 ${name}`);
    return match[0];
  });
  let releaseCount = 0;
  const sandbox = {
    aicode: { chat: { async getRunState() { return { running: false, run: { runId: 'run-1' } }; } } },
    releaseAutoLease() { releaseCount += 1; },
  };
  vm.createContext(sandbox);
  vm.runInContext(["let manualOperationState={sessionId:'s',operationId:'op-1',runId:'run-1'},manualOperationLease={owner:'lease-1'},compressing=true;", ...sources, 'this.api={finishManualFailure,runStateConfirmsStopped,get locked(){return compressing},get lease(){return manualOperationLease}};'].join(String.fromCharCode(10)), sandbox);
  assert.equal(await sandbox.api.finishManualFailure(new Error('run wait rejected'), null), true);
  assert.equal(sandbox.api.locked, false);
  assert.equal(sandbox.api.lease, null);
  assert.equal(releaseCount, 1);
  assert.equal(sandbox.api.runStateConfirmsStopped({ running: false }, { runId: 'run-1' }), false, '缺少可匹配 runId 时不得释放');
});

test('手动压缩 UI 超时不会提前释放未决操作的锁或 lease', async () => {
  const functionSource = (name) => {
    const match = html.match(new RegExp(`async function ${name}\\(\\)\\{[^\\n]+`));
    assert.ok(match, `应找到 ${name}`);
    return match[0];
  };
  let resolveRun;
  let runStarted;
  const started = new Promise((resolve) => { runStarted = resolve; });
  const runWait = new Promise((resolve) => { resolveRun = resolve; });
  const timers = new Map();
  let nextTimer = 0;
  let releaseCount = 0;
  let listCount = 0;
  const actionStatus = { textContent: '' };
  const button = { textContent: '', disabled: false };
  const sandbox = {
    Date,
    Math,
    Promise,
    Error,
    String,
    Number,
    Set,
    sendCount: 0,
    $: (id) => id === 'actionStatus' ? actionStatus : button,
    draw() {},
    async selectSession() { return 'session-1'; },
    async listRecentMessages() { listCount += 1; return { messages: [], complete: true }; },
    async getSessionState() { return { compaction: { sessionId: 'session-1' } }; },
    confirmedRunId(session) { return session?.compaction?.lastConfirmedRunId || null; },
    newConfirmedRun() { return null; },
    runIdOf() { return null; },
    eventConfirms() { return false; },
    markerOf() { return null; },
    async beginCompression() { return { owner: 'lease-1' }; },
    releaseAutoLease() { releaseCount += 1; },
    scheduleManualStateCheck() {},
    async bindCompressionRun() {},
    aicode: { chat: {
      async sendMessage() { sendCount += 1; },
      async getRunState() { return {}; },
      waitForRun() { runStarted(); return runWait; },
    } },
    setTimeout(callback) { const id = ++nextTimer; timers.set(id, callback); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  vm.createContext(sandbox);
  vm.runInContext(`let compressing=false,manualOperationLease=null,manualOperationState=null,manualConfirmUntil=Date.now()+3000;\nasync function sendCompressionCommand(){sendCount+=1;manualOperationState.delivery='sent';}\nfunction releaseManualOperation(){releaseAutoLease(manualOperationLease);manualOperationLease=null;manualOperationState=null;compressing=false;}\nasync function finishManualFailure(){return false;}\n${functionSource('performManualCompress')}\n${functionSource('manualCompress')}\nthis.api={manualCompress,get locked(){return compressing},get lease(){return manualOperationLease}};`, sandbox);

  const manual = sandbox.api.manualCompress();
  await started;
  assert.equal(sandbox.sendCount, 1);
  assert.ok(sandbox.api.lease);
  const [timerId, fireTimeout] = [...timers.entries()][0];
  assert.ok(fireTimeout, '应启动 60 秒手动操作 UI 等待计时器');
  fireTimeout();
  await manual;

  assert.match(actionStatus.textContent, /底层操作仍未决/);
  assert.equal(sandbox.api.locked, true);
  assert.ok(sandbox.api.lease);
  assert.equal(releaseCount, 0);
  await sandbox.api.manualCompress();
  assert.equal(sandbox.sendCount, 1, '未决操作期间再次点击不得发送第二次压缩');

  resolveRun();
  for (let i = 0; i < 20 && sandbox.api.locked; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(listCount, 2);
  assert.equal(sandbox.api.locked, false);
  assert.equal(sandbox.api.lease, null);
  assert.equal(releaseCount, 1);
  assert.ok(timerId > 0);
});
