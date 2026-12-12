'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '../pages/config.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../pages/assets/ui.css'), 'utf8');
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]);
const script = scripts.find(value => value.includes('function telemetryRenderRecent('));
const telemetry = html.slice(html.indexOf('<section id="screen-telemetry"'), html.indexOf('<section id="screen-checkin"'));

assert.ok(script, '必须保留 telemetry 真实脚本');

function between(start, end, source = telemetry) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `缺少起点 ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `缺少终点 ${end}`);
  return source.slice(from, to);
}

function functionSource(name) {
  const start = script.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `缺少真实函数 ${name}`);
  const next = script.indexOf('\nfunction ', start + 1);
  return script.slice(start, next === -1 ? script.length : next);
}

function cssRules(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...css.matchAll(new RegExp(`(?:^|})${escaped}[^{]*\\{[^}]*\\}`, 'g'))].map(match => match[0]).join('\n');
}

test('附件主顺序：实时三格直接接小时，分钟模块只在日志后归档', () => {
  const ordered = [
    'id="telemetryRpm"',
    'id="telemetryTpm"',
    'id="telemetryEndpointConnect"',
    'id="hourChart"',
    'id="rangeSegment"',
    'id="telemetryInputTotal"',
    'id="telemetryMeanLatency"',
    'id="telemetryTrend"',
    'id="breakdownSegment"',
    'id="telemetrySearch"',
    'id="logList"',
    'id="telemetryMinuteChart"',
  ];
  const positions = ordered.map(token => telemetry.indexOf(token));
  assert.ok(positions.every(position => position >= 0), `缺少附件主结构：${ordered.filter((_, index) => positions[index] < 0).join(', ')}`);
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
  assert.doesNotMatch(between('id="telemetryRealtime"', 'id="hourChart"'), /telemetry-minute|30 分钟|60 分钟/);
});

test('小时主视觉只有 recent 大数，右侧仅前 24h delta', () => {
  const summary = between('class="split-row telemetry-hourly-summary"', 'class="telemetry-hourly-chart"');
  assert.match(summary, /最近 24 个完整小时/);
  assert.match(summary, /id="telemetryHourlyRecentTotal"/);
  assert.match(summary, /对比前 24 小时/);
  assert.match(summary, /id="telemetryHourly(?:Comparison|Delta)"/);
  assert.doesNotMatch(summary, /id="telemetryHourlyPreviousTotal"/, 'previous 总数只能进可访问隐藏文本或折叠表');
  assert.match(functionSource('telemetryRenderHourly'), /hourly\.windows\?\.recent24h/);
  assert.match(functionSource('telemetryRenderHourly'), /previous24h/);
  assert.match(functionSource('telemetryRenderHourly'), /delta \/ previous\.total \* 100/);
  assert.match(functionSource('telemetryRenderHourly'), /覆盖不完整，不计算百分比/);
});

test('期间四格只有输入和输出 meter，7/15/30 是真实附件按钮交互', () => {
  const totals = between('id="telemetryTotals"', 'id="telemetryMeanLatency"');
  const grid = between('class="token-grid"', 'class="fine-print"', totals);
  const meters = [...grid.matchAll(/data-token-meter="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(meters, ['inputTokens', 'outputTokens']);
  assert.match(grid, /id="telemetryCacheReadTotal"/);
  assert.match(grid, /id="telemetryReasoningToolTotal"/);

  const range = between('id="rangeSegment"', 'id="telemetryTotals"');
  assert.match(range, /class="[^"]*\bsegmented\b[^"]*"/);
  for (const days of [7, 15, 30]) assert.match(range, new RegExp(`<button[^>]*data-range="${days}"`));
  assert.doesNotMatch(range, /<input[^>]*type="radio"/);
  const bind = functionSource('telemetryBind');
  assert.match(bind, /\$\('rangeSegment'\).*addEventListener\('click'/);
  assert.match(bind, /data-range/);
  assert.match(bind, /loadTelemetry\(\)/);
  assert.match(script, /aicode\.invoke\('ui\.telemetry\.query',\{days\}\)/);
});

test('模型协议延迟沿用 token grid，health 和 ledger 是小行', () => {
  const meta = between('class="card telemetry-meta"', 'id="telemetryTrend"');
  assert.match(meta, /class="token-grid"/);
  for (const id of ['telemetryRecentRequestModel', 'telemetryRecentActualModel', 'telemetryMeanLatency', 'telemetryMeanFirstContent']) {
    assert.match(meta, new RegExp(`id="${id}"`));
  }
  assert.match(meta, /首段内容 \/ 新连接/);
  assert.match(meta, /class="split-row[^"]*"[^>]*>\s*<span class="fine-print">协议分布/);
  assert.match(meta, /id="telemetryLedgerMeta"/);
  assert.doesNotMatch(meta, /class="telemetry-protocols"/, '协议不得再渲染成主视觉 chip 云');
});

test('分布使用附件 provider-row 序号、输入输出和请求，breakdown 按钮只重绘真实数据', () => {
  const render = functionSource('telemetryRenderBreakdown');
  for (const token of ["'provider-row'", "'provider-logo'", "'provider-copy'", "'provider-right'", "'inputTokens'", "'outputTokens'"]) {
    assert.ok(render.includes(token), `分布缺少 ${token}`);
  }
  assert.match(render, /index\s*\+\s*1|entries\(\)/, 'provider-logo 必须来自排序后的序号');
  assert.doesNotMatch(render, /telemetry-breakdown-track|motionShare\(/, '附件分布主列表没有占比横条');
  assert.match(render, /byProvider|groups\.providers/);
  assert.match(render, /byModel|groups\.models/);

  assert.match(telemetry, /id="breakdownSegment"[^>]*class="[^"]*\bsegmented\b[^"]*"|class="[^"]*\bsegmented\b[^"]*"[^>]*id="breakdownSegment"/);
  for (const mode of ['model', 'provider']) assert.match(telemetry, new RegExp(`<button[^>]*data-breakdown="${mode}"`));
  const bind = functionSource('telemetryBind');
  assert.match(bind, /\$\('breakdownSegment'\).*addEventListener\('click'/);
  assert.match(bind, /telemetryRenderBreakdown\(\)/);
});

test('请求主行三列，展开恰好六个真实信息格，不把全部字段塞入主详情', () => {
  const recent = functionSource('telemetryRenderRecent');
  for (const token of ["'request-light'", "'request-text'", "'request-meta'"]) assert.ok(recent.includes(token), `请求主行缺少 ${token}`);
  assert.doesNotMatch(recent, /telemetry-record-latency/, '总耗时应归入 request-meta，不另起第四行');

  const details = functionSource('telemetryRecordDetails');
  assert.ok(details.includes("'request-detail'"), '展开区必须使用附件 request-detail');
  const fields = [
    '供应商 / 模型', '结果 / 总耗时', 'Token 用量', '连接方式', '上下文处理', 'API 协议',
  ];
  for (const field of fields) assert.ok(details.includes(field), `六格详情缺少 ${field}`);
  for (const stale of ['收到响应头', '首个响应字节', '缓存读取 Token', '缓存写入 Token', '响应 Content-Type 类别']) {
    assert.ok(!details.includes(stale), `${stale} 应移入次级技术详情`);
  }
  assert.match(details, /record\?\.compacted === true/);
  assert.match(details, /record\?\.trimmed === true/);
  assert.match(details, /record\?\.upstreamProtocol/);
  assert.doesNotMatch(details, /includes\(['"]responses['"]\)\?'Responses'/, '协议不能从路径硬猜');
});

test('日志随页面滚动，不允许 max-height 或内部 overflow', () => {
  const rules = cssRules('.telemetry-log-card') + '\n' + cssRules('#logList');
  assert.ok(rules, '缺少日志卡 CSS');
  assert.doesNotMatch(rules, /max-height\s*:\s*(?!none\b)[^;}]+/);
  assert.doesNotMatch(rules, /overflow(?:-y)?\s*:\s*(?:auto|scroll)\b/);
  assert.match(rules, /overflow\s*:\s*visible|overflow-y\s*:\s*visible/);
});
