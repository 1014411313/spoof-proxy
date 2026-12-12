'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'pages/config.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'pages/assets/ui.css'), 'utf8');
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)]
  .map(match => match[1]).filter(script => script.trim());
const source = scripts.join('\n');
const markup = html.slice(0, html.indexOf('<script'));

function between(start, end, text = html) {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `无法定位片段 ${start} → ${end}`);
  return text.slice(from, to);
}

function functionSource(name) {
  const match = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`).exec(source);
  assert.ok(match, `缺少真实函数 ${name}()`);
  const next = /\n(?:async\s+)?function\s+[A-Za-z_$][\w$]*\s*\(/g;
  next.lastIndex = match.index + match[0].length;
  const end = next.exec(source);
  return source.slice(match.index, end ? end.index : source.length);
}

function ordered(fragment, tokens) {
  let previous = -1;
  for (const token of tokens) {
    const index = fragment.indexOf(token, previous + 1);
    assert.ok(index > previous, `DOM 顺序缺少或颠倒：${token}`);
    previous = index;
  }
}

function handlerSource(anchor) {
  const start = source.indexOf(anchor);
  assert.ok(start >= 0, `缺少事件处理 ${anchor}`);
  const end = source.indexOf('};', start);
  assert.ok(end > start, `事件处理未完整结束：${anchor}`);
  return source.slice(start, end + 2);
}

class Classes {
  constructor() { this.values = new Set(); }
  add(...names) { for (const name of names) this.values.add(name); }
  remove(...names) { for (const name of names) this.values.delete(name); }
  contains(name) { return this.values.has(name); }
  toggle(name, force) {
    const enabled = force === undefined ? !this.values.has(name) : !!force;
    if (enabled) this.values.add(name); else this.values.delete(name);
    return enabled;
  }
}

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.style = { setProperty(name, value) { this[name] = String(value); } };
    this.classList = new Classes();
    this.className = '';
    this.value = '';
    this.type = '';
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this._text = '';
  }
  append(...nodes) { this.children.push(...nodes); for (const node of nodes) if (node && typeof node === 'object') node.parentElement = this; }
  replaceChildren(...nodes) { this.children = []; this._text = ''; this.append(...nodes); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  focus() { this.focused = true; }
  click() { if (this.onclick) return this.onclick({ target: this }); }
  querySelectorAll(selector) {
    const all = [];
    const visit = node => { all.push(node); for (const child of node.children || []) if (child && typeof child === 'object') visit(child); };
    visit(this);
    if (selector === 'input[data-id]') return all.filter(node => node.tagName === 'INPUT' && node.dataset.id);
    if (selector === 'button') return all.filter(node => node.tagName === 'BUTTON');
    return [];
  }
  get textContent() { return this._text + this.children.map(node => typeof node === 'object' ? node.textContent : String(node)).join(''); }
  set textContent(value) { this._text = String(value ?? ''); this.children = []; }
}

function providerHarness() {
  const nodes = {
    providerList: new Element(), providerSearch: new Element('input'), providerCountLabel: new Element(),
    providerSelect: new Element('select'), localApiUrl: new Element('code'), copyUrlBtn: new Element('button'),
  };
  const draft = {
    defaultProviderId: 'alpha', host: '127.0.0.1', port: 8788,
    providers: [
      { id: 'alpha', name: 'Alpha', upstream: 'https://alpha.example/v1', apiType: 'responses', apiKeys: [{ id: 'a', value: 'one' }, { id: 'b', value: 'two' }] },
      { id: 'beta', name: 'Beta Searchable', upstream: 'https://beta.example/v1', apiType: 'chat', apiKeys: [] },
      { id: 'gamma', name: 'Gamma', upstream: 'https://gamma.example/v1', apiType: 'auto', apiKeys: [{ id: 'c', value: 'three' }] },
    ],
  };
  const context = vm.createContext({
    document: { createElement: tag => new Element(tag) },
    $: id => nodes[id] || (nodes[id] = new Element()),
    draft, selected: 'alpha', state: { config: draft, localBaseUrl: 'http://127.0.0.1:8788/v1' },
    providerDetailOpener: null, renderLocalApi() {},
  });
  vm.runInContext(functionSource('renderProviderList'), context);
  return { context, nodes, draft };
}

test('Home hero 恢复附件 SVG gauge、渐变 spark、状态与单位叶子节点且仅两个操作', () => {
  const hero = between('<section class="hero', '</section>', markup);
  ordered(hero, [
    'class="hero-top', 'id="liveStatus"', 'class="live-dot"', 'id="liveStatusText"',
    'class="hero-center', 'id="homeRpm"', 'id="homeRpmValue"', 'class="unit"',
    'class="gauge"', '<svg viewBox="0 0 72 72"', 'class="gauge-value" id="gaugeStroke"',
    'class="hero-chart', 'id="sparkArea"', 'id="sparkLine"', 'id="sparkDot"',
    'class="hero-foot', 'id="consoleMeta"', 'id="copyRuntimeAddress"', 'id="requests"',
    'class="hero-actions', 'id="runToggle"', 'id="overlayToggle"',
  ]);
  assert.match(hero, /<linearGradient\b[^>]*id="fillMint"/);
  assert.equal((hero.match(/class="hero-btn(?:\s|\")/g) || []).length, 2, 'Hero 只能有 runToggle 与 overlayToggle 两个操作');
  assert.doesNotMatch(hero, /id="(?:start|stop)"/);
  assert.match(css, /\.gauge\s+\.gauge-value\s*\{[^}]*stroke-dasharray\s*:\s*201/);
  assert.match(css, /\.chart-fill\s*\{/);
  assert.match(css, /\.chart-dot\s*\{/);
});

test('附件没有的首次大卡片、背景 canvas、额外 provider switch 与 autoRoute 全部移除', () => {
  for (const stale of ['firstUseGuide', 'glassBackground', 'glassCanvas', 'providerSelect']) {
    assert.doesNotMatch(markup, new RegExp(`id="${stale}"`), `附件外元素仍存在：${stale}`);
  }
  assert.doesNotMatch(markup, /data-switch="autoRoute"/);
  assert.doesNotMatch(source, /\bautoRoute\b/);
  assert.doesNotMatch(source, /function\s+renderFirstUse\s*\(/);
  assert.doesNotMatch(html, /<script\s+src="assets\/glass\.js/);
});

test('实时状态/RPM/耗时只更新叶子节点，不用 textContent 删除状态与单位子节点', () => {
  const status = functionSource('renderStatus');
  const realtime = functionSource('telemetryRenderRealtime');
  assert.match(status, /\$\('liveStatusText'\)\.textContent\s*=/);
  assert.doesNotMatch(status, /\$\('liveStatus'\)\.textContent\s*=/);
  assert.match(status, /\$\('runtimeLatencyValue'\)\.textContent\s*=/);
  assert.doesNotMatch(status, /\$\('runtimeLatency'\)\.textContent\s*=/);
  assert.match(realtime, /motionCount\(\$\('homeRpmValue'\)/);
  assert.doesNotMatch(realtime, /motionCount\(\$\('homeRpm'\)/);
  assert.match(status, /\$\('runToggle'\)\.textContent\s*=.*停止服务.*启动服务/s);
  assert.match(source, /\$\('runToggle'\)\.onclick\s*=\s*\(\)\s*=>\s*setServiceRunning\(!state\.running\)/);
});

test('Home spark 使用真实分钟桶生成 area/line/dot，空数据不制造曲线', () => {
  const nodes = { sparkArea: new Element('path'), sparkLine: new Element('path'), sparkDot: new Element('circle') };
  const context = vm.createContext({
    $: id => nodes[id], telemetryData: null,
  });
  vm.runInContext(functionSource('renderHomeSpark'), context);
  context.renderHomeSpark();
  assert.equal(nodes.sparkLine.getAttribute('d') || '', '');
  context.telemetryData = { realtime: { minutes: [
    { minute: 1, total: 0 }, { minute: 2, total: 4 }, { minute: 3, total: 2 }, { minute: 4, total: 9 },
  ] } };
  context.renderHomeSpark();
  const line = nodes.sparkLine.getAttribute('d');
  const area = nodes.sparkArea.getAttribute('d');
  assert.match(line, /^M[\d.]+ [\d.]+ L/);
  assert.ok(area.startsWith(line), 'area 必须复用同一条真实曲线');
  assert.match(area, /Z$/);
  assert.ok(Number.isFinite(Number(nodes.sparkDot.getAttribute('cx'))));
  assert.ok(Number.isFinite(Number(nodes.sparkDot.getAttribute('cy'))));
  assert.notEqual(nodes.sparkDot.getAttribute('cy'), '0');
  assert.doesNotMatch(functionSource('renderHomeSpark'), /Math\.random|sin\(|cos\(/);
});

test('运行与转发指标都有真实口径 hint，最近请求来自 state.stats.recent 且最多三条可展开', () => {
  const home = between('data-page-panel="overview"', 'data-page-panel="providers"', markup);
  for (const id of ['upstreamErrors', 'runtimeLatency', 'trimmed', 'forwardingAttempts', 'forwarded', 'clientErrors']) {
    const card = home.slice(Math.max(0, home.indexOf(`id="${id}"`) - 180), home.indexOf(`id="${id}"`) + 420);
    assert.match(card, /metric-hint/, `${id} 缺少 metric-hint`);
  }
  assert.match(home, /id="requestFeed" class="request-list"|class="request-list" id="requestFeed"/);
  assert.doesNotMatch(home, /id="recentRequestSummary"/);
  const render = functionSource('renderHomeRecent');
  assert.match(render, /state\.stats\?*\.recent/);
  assert.match(render, /slice\(0\s*,\s*3\)/);
  for (const className of ['request-row', 'request-light', 'request-text', 'request-meta', 'request-detail']) {
    assert.match(render + functionSource('homeRequestDetail'), new RegExp(className), `缺少 ${className}`);
  }
  assert.match(render + functionSource('homeRequestDetail'), /aria-expanded/);
  assert.match(functionSource('renderStatus'), /renderHomeRecent\(\)/);
});

test('Home 上下文严格为附件两条轨，不用静态百分比或第三条 hint 行', () => {
  const home = between('data-page-panel="overview"', 'data-page-panel="providers"', markup);
  const context = home.slice(home.indexOf('id="overviewProtection"'));
  ordered(context, ['id="overviewCompact"', 'class="progress-track"', 'id="overviewTrim"', 'class="progress-track"']);
  assert.equal((context.match(/class="progress-track"/g) || []).length, 2);
  assert.doesNotMatch(context, /id="overviewHint"/);
  assert.doesNotMatch(context, /width:\s*(?:78|62)%/);
  const summary = functionSource('renderProtectionSummary');
  assert.match(summary, /compactKeepTail/);
  assert.match(summary, /toolOutputTrimChars/);
  assert.match(summary, /60000/);
});

test('Providers 恢复标题总数、默认徽标、右侧密钥数和协议，搜索不改变总数', () => {
  const providers = between('data-page-panel="providers"', 'data-page-panel="diagnostics"', markup);
  ordered(providers, ['id="providerSearch"', 'id="addProviderBtn"', '供应商连接', 'id="providerCountLabel"', 'id="providerList"', 'id="localApiUrl"', 'id="copyUrlBtn"']);
  const { context, nodes } = providerHarness();
  context.renderProviderList();
  assert.equal(nodes.providerCountLabel.textContent, '3 个连接');
  assert.equal(nodes.providerList.children.length, 3);
  const alpha = nodes.providerList.children[0];
  assert.match(alpha.children[1].children[0].textContent, /Alpha/);
  assert.match(alpha.children[1].children[0].textContent, /默认/);
  assert.equal(alpha.children[2].children[0].textContent, '2 密钥');
  assert.equal(alpha.children[2].children[1].textContent, 'Responses');
  nodes.providerSearch.value = 'beta searchable';
  context.renderProviderList();
  assert.equal(nodes.providerList.children.length, 1);
  assert.equal(nodes.providerCountLabel.textContent, '3 个连接');
  nodes.providerSearch.value = 'not-present';
  context.renderProviderList();
  assert.equal(nodes.providerCountLabel.textContent, '3 个连接');
  assert.match(nodes.providerList.textContent, /没有匹配/);
});

test('本地 API 与两个复制入口复制真实 URL，不复制展示前缀', () => {
  const address = functionSource('address');
  assert.match(address, /state\.localBaseUrl|state\.config/);
  const copyRuntime = handlerSource("$('copyRuntimeAddress').onclick");
  const copyProvider = handlerSource("$('copyUrlBtn').onclick");
  assert.match(copyRuntime, /aicode\.clipboard\.write/);
  assert.doesNotMatch(copyRuntime, /clipboard\.write\(value\)/, '不得复制含“监听 ”的 textContent');
  assert.match(copyProvider, /aicode\.clipboard\.write/);
  assert.match(copyProvider, /address\(\)|localApi|localBaseUrl/);
});

test('Provider Sheet 按附件连续字段/select/switch/footer 排列', () => {
  const detail = between('id="providerDetail"', 'id="siteSelectedPanel"', markup);
  ordered(detail, [
    'id="name"', 'id="upstream"', 'id="keys"', 'id="addKey"',
    'id="apiType"', 'id="tokenMode"', 'id="profile"', 'id="proxy"', 'id="extraHeaders"',
    'id="providerNativeCompact"', 'id="providerContinueInNewSession"', 'id="providerCompactEnabled"',
    'id="stripStainless"', 'id="rewriteBody"',
  ]);
  for (const id of ['tokenMode', 'profile']) {
    assert.match(detail, new RegExp(`<select\\b(?=[^>]*id="${id}")(?=[^>]*hidden)[^>]*>`), `${id} 保留隐藏 select 作为配置值来源`);
    assert.ok(detail.includes(`data-provider-picker="${id}"`), `${id} 使用页面内选择菜单`);
    assert.ok(detail.includes(`id="${id}Menu" class="api-type-menu"`), `${id} 菜单沿用 API 类型样式`);
  }
  assert.ok(detail.includes('<select id="apiType" hidden'));
  assert.ok(detail.includes('id="apiTypePicker" class="api-type-trigger"'));
  assert.ok(detail.indexOf('data-api-type-value="auto"') < detail.indexOf('data-api-type-value="chat"'));
  assert.ok(detail.indexOf('data-api-type-value="chat"') < detail.indexOf('data-api-type-value="responses"'));
  assert.ok(css.includes('.api-type-menu{position:absolute'));
  for (const id of ['providerNativeCompact', 'providerContinueInNewSession', 'providerCompactEnabled', 'stripStainless', 'rewriteBody']) {
    assert.match(detail, new RegExp(`<button\\b(?=[^>]*id="${id}")(?=[^>]*class="[^"]*switch)(?=[^>]*role="switch")[^>]*>`), `${id} 必须是 button.switch`);
  }
  assert.doesNotMatch(detail, /data-field="(?:apiType|tokenMode)"|provider-address-card|providerBack/);
  assert.match(detail, /id="profilePicker" class="api-type-trigger"/);
  assert.match(markup, /id="sheetBody"[\s\S]*?<div class="sheet-footer" id="sheetFooter"[\s\S]*?<\/section>/);
  assert.ok(markup.indexOf('id="sheetBody"') < markup.indexOf('id="sheetFooter"'), 'footer 必须位于 sheetBody 之后');
  const footer = between('id="sheetFooter"', '</section>', markup);
  ordered(footer, ['id="isDefaultButton"', 'id="saveProvider"', 'id="deleteProvider"']);
});

test('密钥始终明文显示，空值保留与显式删除语义不回归', () => {
  const render = functionSource('renderKeys');
  const collect = functionSource('collectProvider');
  assert.match(render, /input\.type='text'/);
  assert.doesNotMatch(render, /data-key-reveal|keyReveal|显示|password/);
  assert.match(collect, /else\s+if\(original\)keys\.push/);
  assert.match(collect, /\$\('apiType'\)\.value/);
  assert.match(functionSource('setupApiTypePicker'), /select\.dispatchEvent\(new Event\('change'/);
  assert.match(collect, /\$\('tokenMode'\)\.value/);
  assert.match(collect, /getAttribute\('aria-checked'\)/);
});

test('Provider 保存/删除走真实 save 且有 id + object ref guard，失败不关闭 Sheet', () => {
  const ref = { id: 'alpha' };
  const context = vm.createContext({ selected: 'alpha', draft: { providers: [ref] } });
  context.current = () => context.draft.providers.find(provider => provider.id === context.selected);
  vm.runInContext(functionSource('providerRefGuard'), context);
  assert.equal(context.providerRefGuard('alpha', ref), true);
  assert.equal(context.providerRefGuard('beta', ref), false);
  context.selected = 'beta';
  assert.equal(context.providerRefGuard('alpha', ref), false);
  context.selected = 'alpha';
  context.draft.providers = [{ id: 'alpha' }];
  assert.equal(context.providerRefGuard('alpha', ref), false, '对象引用变化后旧 Sheet 不得继续写入');
  const saveHandler = handlerSource("$('saveProvider').onclick");
  const deleteHandler = handlerSource("$('deleteProvider').onclick");
  for (const [name, handler] of [['保存', saveHandler], ['删除', deleteHandler]]) {
    assert.match(handler, /providerRefGuard\(/, `${name}缺少 ref guard`);
    assert.match(handler, /await\s+save\(/, `${name}必须持久化到真实 state/draft`);
    assert.match(handler, /if\s*\([^\)]*(?:ok|saved|success)[^\)]*\)\s*(?:closeWorkspaceSheet|showProviderDetail)/, `${name}只有成功才可关闭 Sheet`);
  }
  assert.doesNotMatch(saveHandler, /演示/);
  assert.doesNotMatch(deleteHandler, /演示/);
});
