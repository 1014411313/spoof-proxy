'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../pages/config.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../pages/assets/ui.css'), 'utf8');
const script = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]).find(value => value.trim());
const telemetry = html.match(/<section id="screen-telemetry"[\s\S]*?(?=<section id="settingsPage")/)?.[0];
assert.ok(telemetry, '统计面板应位于设置面板之前');

function loadFunction(context, name) {
  const start = script.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `缺少 ${name}`);
  const open = script.slice(start).search(/\)\s*\{/);
  assert.ok(open >= 0);
  const brace = start + script.slice(start).indexOf('{', open);
  let depth = 0, quote = null, escaped = false;
  for (let index = brace; index < script.length; index++) {
    const char = script[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = null;
    } else if ('\'\"`'.includes(char)) quote = char;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) {
      vm.runInContext(script.slice(start, index + 1), context);
      return;
    }
  }
  assert.fail(`${name} 函数边界无效`);
}

test('遥测页严格按附件任务顺序组织并保留进入、返回与运行日志', () => {
  new vm.Script(script);
  const ordered = ['telemetryRpm', 'hourChart', 'rangeSegment', 'telemetryTotals', 'telemetryMeanLatency', 'telemetryTrend', 'telemetryBreakdown', 'telemetrySearch', 'logList', 'telemetryMinuteChart'];
  const positions = ordered.map(id => telemetry.indexOf(`id="${id}"`));
  assert.ok(positions.every(position => position >= 0));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
  const overview = html.match(/<section id="overviewPage"[\s\S]*?(?=<section id="providersPage")/)?.[0];
  assert.match(overview, /<button\b[^>]*data-go="telemetry"/);
  assert.match(script, /\$\('backView'\)\.onclick=\(\)=>openPage\('overview'\)/);
  assert.match(script, /pageName==='telemetry'\)loadTelemetry\(\)/);
  assert.match(script, /aicode\.invoke\('ui\.telemetry\.query',\{days\}\)/);
  for (const stale of ['id="telemetryHourlyBars"', 'id="telemetryTrendDetail"', 'id="recentList"', 'class="legacy-request-visualization', 'function renderRequestTimeline(', 'function renderRecent(', 'function telemetryRenderTrendDetail(']) assert.ok(!html.includes(stale), `应删除旧结构：${stale}`);
  assert.match(css, /\.telemetry-minute-bars/);
  assert.match(css, /\.telemetry-daily-chart/);
  assert.match(css, /\.telemetry-log-card\{max-height:none;overflow:visible\}/);
});

test('遥测 DOM id 唯一，动态值不预填附件示例数值', () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ['telemetryRpm', 'telemetryTpm', 'telemetryEndpointConnect', 'telemetryRequestTotal', 'telemetrySuccessRate', 'telemetryInputTotal', 'telemetryOutputTotal', 'telemetryCacheReadTotal', 'telemetryReasoningToolTotal', 'telemetryMeanLatency', 'telemetryMeanFirstContent']) {
    assert.match(telemetry, new RegExp(`id="${id}"[^>]*>未知<`), `${id} 初始状态必须为未知`);
  }
  for (const value of ['2,481', '99.2%', '1.86M', '12.4%', '384 <']) assert.doesNotMatch(telemetry, new RegExp(value.replace(/[.*%]/g, '\\$&')));
});

test('期间成功率排除 incomplete，零已完成与未知计数不伪造百分比', () => {
  const context = vm.createContext({});
  loadFunction(context, 'telemetrySuccessStats');
  const evaluate = requests => JSON.parse(JSON.stringify(context.telemetrySuccessStats(requests)));
  assert.deepEqual(evaluate({ total: 10, succeeded: 8, incomplete: 2 }), { succeeded: 8, denominator: 8, percent: 100 });
  assert.deepEqual(evaluate({ total: 10, succeeded: 7, incomplete: 1 }), { succeeded: 7, denominator: 9, percent: 7 / 9 * 100 });
  assert.equal(evaluate({ total: 3, succeeded: 0, incomplete: 3 }).percent, null);
  assert.equal(evaluate({ total: 3, succeeded: 1 }).percent, null);
  assert.equal(evaluate({ total: 2, succeeded: 2, incomplete: 1 }).percent, null);
  assert.match(script, /const success = telemetrySuccessStats\(requests\)/);
  assert.doesNotMatch(script, /succeeded\/total\*100/);
});

test('请求搜索和错误筛选使用真实状态；折叠与截断只接受布尔真值', () => {
  const context = vm.createContext({
    telemetryRecordSearchText: record => [record.method, record.endpoint, record.modelId, record.targetIp].join(' ').toLowerCase(),
  });
  loadFunction(context, 'telemetryErrorLabel');
  loadFunction(context, 'telemetryStatusParts');
  loadFunction(context, 'telemetryRecentMatches');
  const ok = { method: 'POST', endpoint: 'responses', modelId: 'model-a', outcome: 'succeeded' };
  const incomplete = { ...ok, outcome: 'incomplete' };
  const failed = { ...ok, outcome: 'failed' };
  assert.equal(context.telemetryRecentMatches(failed, 'errors', ''), true);
  assert.equal(context.telemetryRecentMatches(incomplete, 'errors', ''), false, '未完成不得冒充错误');
  assert.equal(context.telemetryRecentMatches(ok, 'compact', ''), false);
  assert.equal(context.telemetryRecentMatches({ ...ok, compacted: 'true' }, 'compact', ''), false);
  assert.equal(context.telemetryRecentMatches({ ...ok, compacted: true }, 'compact', ''), true);
  assert.equal(context.telemetryRecentMatches({ ...ok, trimmed: true }, 'trim', 'model-a'), true);
  assert.match(telemetry, /data-telemetry-filter="compact"[^>]*hidden/);
  assert.match(telemetry, /data-telemetry-filter="trim"[^>]*hidden/);
});

test('无布尔字段时隐藏附件不支持的筛选并回到全部，不假报筛选结果', () => {
  const buttons = ['all', 'errors', 'compact', 'trim'].map(filter => ({
    dataset: { telemetryFilter: filter }, hidden: false,
    classList: { toggle() {} }, setAttribute() {},
  }));
  const context = vm.createContext({ document: { querySelectorAll: () => buttons }, telemetryRecentFilter: 'compact', Object });
  loadFunction(context, 'telemetrySyncFilterCapabilities');
  context.telemetrySyncFilterCapabilities([{ outcome: 'succeeded' }]);
  assert.equal(buttons.find(button => button.dataset.telemetryFilter === 'compact').hidden, true);
  assert.equal(buttons.find(button => button.dataset.telemetryFilter === 'trim').hidden, true);
  assert.equal(context.telemetryRecentFilter, 'all');
  context.telemetrySyncFilterCapabilities([{ compacted: false, trimmed: true }]);
  assert.equal(buttons.find(button => button.dataset.telemetryFilter === 'compact').hidden, false);
  assert.equal(buttons.find(button => button.dataset.telemetryFilter === 'trim').hidden, false);
});

test('小时和日趋势遇到未观测值断线，不生成替代示例点', () => {
  function node(tag) {
    return { tag, attributes: {}, children: [], setAttribute(key, value) { this.attributes[key] = String(value); }, append(child) { this.children.push(child); } };
  }
  const svg = node('svg');
  svg.replaceChildren = () => { svg.children = []; };
  const context = vm.createContext({ document: { createElementNS: (_ns, tag) => node(tag) }, telemetryCount: String });
  loadFunction(context, 'telemetryDrawSeriesChart');
  context.telemetryDrawSeriesChart(svg, [{ label: '请求', values: [2, null, 4] }], { label: '测试', height: 168 });
  const paths = svg.children.filter(child => child.tag === 'path');
  assert.equal(paths.length, 0, '孤立的两个真实点只能画点，不能跨越 null 连线');
  assert.equal(svg.children.filter(child => child.tag === 'circle').length, 2);
  assert.match(svg.attributes['aria-label'], /部分未观测或覆盖不完整/);
  context.telemetryDrawSeriesChart(svg, [{ label: '请求', values: [2, 3, null, 5, 6] }], { label: '测试' });
  assert.equal(svg.children.filter(child => child.tag === 'path').length, 2, 'null 必须拆成两个真实线段');
});

test('期间延迟聚合保留真实总耗时、首段、TCP 与 TLS 样本', () => {
  const start = script.indexOf('function telemetryAggregateRows(');
  const end = script.indexOf('function telemetryPeriodStats(', start);
  const source = script.slice(start, end);
  for (const key of ['totalMs', 'totalSamples', 'firstContentMs', 'firstContentSamples', 'connectMs', 'connectSamples', 'tlsMs', 'tlsSamples']) assert.ok(source.includes(`'${key}'`), `缺少 ${key} 聚合`);
  assert.match(script, /lat\.connectMs/);
  assert.match(script, /lat\.tlsMs/);
});

test('分钟保留真实 total/succeeded，同时明确缺少 incomplete 与无记录状态', () => {
  const start = script.indexOf('function telemetryRenderMinuteChart(');
  const end = script.indexOf('function telemetryRenderMinuteTable(', start);
  const source = script.slice(start, end);
  assert.match(source, /total: null, succeeded: null/);
  assert.match(source, /bucket\.succeeded \/ bucket\.total/);
  assert.match(telemetry, /每分钟的总请求数计算成功占比，未完成的请求也计入总数/);
  const colors = [...source.matchAll(/var\((--[\w-]+)\)/g)].map(match => match[1]);
  assert.equal(new Set(colors).size, 4);
  for (const color of colors) assert.ok(css.includes(color + ':'), `分钟柱缺少颜色 ${color}`);
  assert.match(script, /无记录，不按零请求处理/);
  assert.match(script, /含未完成于分母/);
  assert.match(telemetry, /name="telemetry-minute-range" value="30"/);
  assert.match(telemetry, /name="telemetry-minute-range" value="60"/);
});
