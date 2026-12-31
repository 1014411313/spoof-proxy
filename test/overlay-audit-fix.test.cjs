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
  assert.match(html, /html,body\{[^}]*overflow:hidden/, '小球切换时外层不能被详情撑宽');
  assert.match(html, /\.body\{[^}]*overflow:auto/, '超出屏幕限制时内层仍可查看');
});

test('浮层保留稀疏点，缺失计数不伪造，未取得真实返回模型显示暂无记录', () => {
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
  const ids = new Map(['pluginVersion','successRate','rateCount','rateSparkline','requestModel','responseModel','collapsed','collapsedRequests','dot','tinyDot','title','requests','forwarded','upstreamErrors','inFlight','clientErrors','ratio','endpoint','error','compactionState','compactionDetail','manualCompress'].map(id => [id, new Element(id)]));
  const nowMinute = Math.floor(Date.now() / 60000);
  const sandbox = { Date: class extends Date { static now(){ return nowMinute * 60000; } }, Number, Math, Map, Array, Object, Intl, setTimeout() { return 1; }, document: { getElementById: id => ids.get(id), createElement: tag => new Element(tag) } };
  vm.createContext(sandbox);
  vm.runInContext(`const $=id=>document.getElementById(id);let state={running:true,stats:{forwarded:0,upstreamErrors:1,compacted:0,trimmed:0},port:0,telemetry:{realtime:{minutes:[{minute:${nowMinute - 3},total:2,succeeded:2},{minute:${nowMinute - 1},total:3}] }},recentModels:{request:'nova-pro'}};let lastDrawRequests=null,lastReturnedModel='';\n${source}\nthis.drawOverlay=draw;`, sandbox);
  sandbox.drawOverlay();
  assert.equal(ids.get('requests').textContent, '—');
  assert.equal(ids.get('forwarded').textContent, '0', '真实的零值仍可显示');
  assert.equal(ids.get('upstreamErrors').textContent, '1');
  assert.doesNotMatch(html,/历史折叠|工具截断/);
  assert.equal(ids.get('inFlight').textContent, '—');
  assert.equal(ids.get('clientErrors').textContent, '—');
  vm.runInContext('state.stats.inFlight=3; state.stats.clientErrors=2; draw()',sandbox);
  assert.equal(ids.get('inFlight').textContent,'3');
  assert.equal(ids.get('clientErrors').textContent,'2');
  assert.equal(ids.get('clientErrors').dataset.error,'true');
  vm.runInContext('state.stats.inFlight=0; state.stats.clientErrors=0; draw()',sandbox);
  assert.equal(ids.get('inFlight').textContent,'0');
  assert.equal(ids.get('clientErrors').dataset.error,'false');
  assert.equal(ids.get('endpoint').textContent, '监听地址未知', '无端口时不编造默认端口');
  assert.equal(ids.get('ratio').hidden, false);
  assert.equal(ids.get('successRate').textContent, '未知', '成功计数缺失不能伪装成 0%');
  assert.match(ids.get('successRate').attributes['aria-label'], /数据不完整/);
  const chart = ids.get('rateSparkline');
  assert.equal(chart.hidden, false);
  assert.equal(chart.children.length, 1, '只绘制有成功率的分钟');
  assert.equal(chart.children[0].style.gridColumn, undefined, '有效分钟不再按时间留空位');
  assert.match(html,/\.rate-sparkline\{display:flex;/);
  const update = minutes => {
    sandbox.minutes = minutes;
    vm.runInContext('state.telemetry.realtime.minutes=minutes; draw()', sandbox);
  };
  for (const minutes of [[], [{minute:nowMinute,total:0}], [{minute:nowMinute-60,total:1,succeeded:1}], [{minute:nowMinute,total:3}]]) {
    update(minutes);
    assert.equal(chart.hidden,true);
    assert.equal(ids.get('successRate').hidden,true);
    assert.equal(chart.children.length,0);
  }
  assert.equal(ids.get('rateCount').textContent,'数据不完整');
  update([{epochMinute:nowMinute,total:3,succeeded:0}]);
  assert.equal(chart.hidden,false);
  assert.equal(ids.get('successRate').hidden,false);
  assert.equal(ids.get('successRate').textContent,'0%');
  assert.equal(chart.children[0].dataset.state,'error');
  update([{minute:nowMinute,total:2,succeeded:0},{minute:nowMinute-12,total:0},{minute:nowMinute-59,total:4,succeeded:4}]);
  assert.deepEqual(chart.children.map(bar=>bar.dataset.state),['good','error']);
  assert.ok(chart.children.every(bar=>bar.style.gridColumn===undefined));
  assert.equal(ids.get('successRate').textContent,'66.7%');
  update([{minute:nowMinute-59,total:4,succeeded:4},{minute:nowMinute,total:0}]);
  assert.equal(chart.children.length,1);
  update([]);
  assert.equal(chart.hidden,true);
  assert.equal(ids.get('rateCount').textContent,'暂无请求');
  assert.equal(ids.get('requestModel').textContent, 'nova-pro');
  assert.equal(ids.get('responseModel').textContent, '暂无记录');
  assert.equal(ids.get('responseModel').attributes['aria-label'], '最近返回模型暂无记录');
  assert.match(html, /id="responseModel"[^>]*aria-label="最近返回模型暂无记录">暂无记录<\/span>/);
});

async function restrictedOverlay() {
  const node = () => ({
    textContent: '', dataset: {}, style: {}, classList: { toggle() {}, remove() {}, add() {} },
    setAttribute() {}, append() {}, replaceChildren() {},
  });
  const ids = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, node()]));
  const requests = [], timers = new Map();
  let receive, time = Date.now(), seq = 0;
  const overlay = {
    self: async () => ({ overlayId: 'test', width: 48, height: 48 }),
    resize: async () => {}, setDragRegion: async () => {},
    onMessage(fn) { receive = fn; },
    async postMessage(message) {
      if (message.type === 'manualCompress') requests.push({ ...message });
      return null;
    },
  };
  vm.runInNewContext(html.match(/<script>([\s\S]+?)<\/script>/)[1], {
    aicode: { overlay }, document: { getElementById: id => ids[id], createElement: node },
    Date: class extends Date { static now() { return time; } },
    setTimeout(fn, delay) { timers.set(++seq, { fn, at: time + delay }); return seq; },
    clearTimeout(id) { timers.delete(id); },
  });
  await new Promise(resolve => setImmediate(resolve));
  const select = sessionId => receive({ type: 'state', payload: { sessionId, compaction: { sessionId }, stats: {} } });
  select('one');
  await ids.collapsed.onclick();
  return {
    ids, requests, select, receive, click: () => ids.manualCompress.onclick(),
    tick(ms) {
      time += ms;
      for (const [id, timer] of [...timers]) if (timer.at <= time && timers.delete(id)) timer.fn();
    },
  };
}

test('受限浮层只有 overlay 接口：二次确认只请求后台一次，投递和压缩成功分开显示', async () => {
  const { click, ids, requests, receive } = await restrictedOverlay();
  await click();
  assert.match(ids.manualCompress.textContent, /确认/);
  assert.equal(requests.length, 0);
  await click(); await click();
  assert.equal(requests.length, 1);
  const [request] = requests;
  assert.deepEqual(Object.keys(request).sort(), ['requestId', 'sessionId', 'type']);
  assert.equal(request.sessionId, 'one');
  assert.match(request.requestId, /^manual-[a-z0-9-]+$/);
  assert.match(ids.actionStatus.textContent, /正在请求/);
  receive({ ...request, status: 'sent' });
  assert.match(ids.actionStatus.textContent, /宿主已接收 \/compress/);
  assert.equal(ids.manualCompress.disabled, true);
  receive({ ...request, status: 'confirmed' });
  assert.match(ids.actionStatus.textContent, /已完成/);
  assert.equal(ids.manualCompress.disabled, false);
  receive({ ...request, status: 'sent' });
  assert.match(ids.actionStatus.textContent, /已完成/);
});

test('浮窗恢复失败后，手动压缩已接收不算成功，确认后恢复正常', async () => {
  const { click, ids, requests, receive } = await restrictedOverlay();
  const compaction = { sessionId: 'one', autoCompact: true, recovery: { state: 'failed', message: '上次恢复失败', at: Date.now() } };
  receive({ type: 'state', payload: { sessionId: 'one', compaction } });
  assert.equal(ids.compactionState.textContent, '恢复失败');
  await click(); await click();
  receive({ ...requests[0], status: 'sent' });
  assert.equal(ids.compactionState.textContent, '手动压缩中');
  receive({ ...requests[0], status: 'confirmed' });
  assert.equal(ids.compactionState.textContent, '自动压缩已开启');
  assert.equal(ids.recovery.hidden, true);
  assert.equal(ids.manualCompress.disabled, false);
});

test('手动压缩确认超时或换会话失效，旧回执不能释放新会话的操作锁', async () => {
  const { click, tick, ids, requests, receive, select } = await restrictedOverlay();
  await click(); tick(3100); await click();
  assert.equal(requests.length, 0);
  select('two'); await click();
  assert.equal(requests.length, 0);
  await click(); select('three'); await click(); await click();
  assert.deepEqual(requests.map(r => r.sessionId), ['two', 'three']);
  receive({ ...requests[0], status: 'confirmed' });
  receive({ ...requests[1], requestId: 'manual-other', status: 'confirmed' });
  assert.equal(ids.manualCompress.disabled, true);
  receive({ ...requests[1], status: 'interrupted' });
  assert.match(ids.actionStatus.textContent, /取消/);
  assert.equal(ids.manualCompress.disabled, false);
});

test('手动压缩明确拒收允许重新确认，未知投递和回执超时均不自动重发', async () => {
  const { click, tick, ids, requests, receive } = await restrictedOverlay();
  await click(); await click();
  receive({ ...requests[0], status: 'rejected' });
  assert.match(ids.actionStatus.textContent, /未接收/);
  assert.equal(ids.manualCompress.disabled, false);
  await click(); await click(); tick(30000);
  assert.match(ids.actionStatus.textContent, /尚未确认/);
  assert.equal(ids.manualCompress.disabled, true);
  await click(); await click();
  assert.equal(requests.length, 2);
  tick(600000);
  assert.equal(ids.manualCompress.disabled, false);
  assert.equal(requests.length, 2);
});

test('手动压缩登记冲突时反馈未重复投递，不泄露宿主错误', async () => {
  const { click, ids, requests, receive } = await restrictedOverlay();
  await click(); await click();
  receive({ ...requests[0], status: 'busy', message: '内部错误详情' });
  assert.match(ids.actionStatus.textContent, /未重复发送/);
  assert.doesNotMatch(ids.actionStatus.textContent, /内部错误详情/);
  assert.equal(ids.manualCompress.disabled, false);
});
