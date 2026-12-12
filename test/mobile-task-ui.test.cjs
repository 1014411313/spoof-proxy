'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../pages/config.html'), 'utf8');
const markup = html.slice(0, html.search(/<script\b/i));
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]).filter(script => script.trim());
assert.equal(scripts.length, 1, '配置页应保留一个可提取的内联脚本');
const source = scripts[0];

function extractFunction(name) {
  const marker = `function ${name}(`;
  let start = source.indexOf(marker);
  assert.notEqual(start, -1, `页面缺少 ${name} 函数`);
  if (source.slice(Math.max(0, start - 6), start) === 'async ') start -= 6;
  const params = source.indexOf('(', start);
  let parenDepth = 0;
  let quote = '';
  let open = -1;
  for (let index = params; index < source.length; index++) {
    const character = source[index];
    if (quote) {
      if (character === '\\\\') index++;
      else if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'" || character === '`') { quote = character; continue; }
    if (character === '(') parenDepth++;
    else if (character === ')' && --parenDepth === 0) { open = source.indexOf('{', index + 1); break; }
  }
  assert.notEqual(open, -1, `无法定位 ${name} 函数体`);
  let depth = 0;
  quote = '';
  for (let index = open; index < source.length; index++) {
    const character = source[index];
    if (quote) {
      if (character === '\\') index++;
      else if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'" || character === '`') {
      quote = character;
      continue;
    }
    if (character === '{') depth++;
    if (character === '}' && --depth === 0) return source.slice(start, index + 1);
  }
  assert.fail(`无法结束 ${name} 函数`);
}

function extractStatement(marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `页面缺少语句入口：${marker}`);
  let quote = '';
  let parens = 0;
  let braces = 0;
  let brackets = 0;
  for (let index = start; index < source.length; index++) {
    const character = source[index];
    if (quote) {
      if (character === '\\') index++;
      else if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'" || character === '`') {
      quote = character;
      continue;
    }
    if (character === '(') parens++;
    else if (character === ')') parens--;
    else if (character === '{') braces++;
    else if (character === '}') braces--;
    else if (character === '[') brackets++;
    else if (character === ']') brackets--;
    else if (character === ';' && parens === 0 && braces === 0 && brackets === 0) return source.slice(start, index + 1);
  }
  assert.fail(`无法结束语句：${marker}`);
}

function pageNamesFromNav() {
  const nav = markup.match(/<nav\b(?=[^>]*aria-label="配置页导航")[\s\S]*?<\/nav>/)?.[0] || '';
  return [...nav.matchAll(/\bdata-page="([^"]+)"/g)].map(match => match[1]);
}

function makeHarness() {
  class Element {
    constructor(tag = 'div', ownerDocument = null) {
      this.tagName = String(tag).toUpperCase();
      this.ownerDocument = ownerDocument;
      this.children = [];
      this.dataset = {};
      this.attributes = Object.create(null);
      this.value = '';
      this.checked = false;
      this.disabled = false;
      this.hidden = false;
      this.type = '';
      this.id = '';
      this._text = '';
      this._className = '';
      this.listeners = Object.create(null);
      this.style = { setProperty() {} };
      this.classList = {
        add: (...names) => { this._className = [...new Set([...this._className.split(/\s+/).filter(Boolean), ...names])].join(' '); },
        remove: (...names) => { this._className = this._className.split(/\s+/).filter(name => name && !names.includes(name)).join(' '); },
        contains: name => this._className.split(/\s+/).includes(name),
        toggle: (name, force) => {
          const enabled = force === undefined ? !this.classList.contains(name) : !!force;
          if (enabled) this.classList.add(name); else this.classList.remove(name);
          return enabled;
        },
      };
    }
    get className() { return this._className; }
    set className(value) { this._className = String(value || ''); }
    get textContent() { return this._text + this.children.map(child => typeof child === 'string' ? child : child.textContent).join(''); }
    set textContent(value) { this._text = String(value ?? ''); this.children = []; }
    append(...items) { this.children.push(...items); for(const item of items)if(item&&typeof item==='object')item.parentElement=this; }
    replaceChildren(...items) { this.children = items; this._text=''; for(const item of items)if(item&&typeof item==='object')item.parentElement=this; }
    remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(child=>child!==this);this.parentElement=null;}
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
    removeAttribute(name) { delete this.attributes[name]; }
    toggleAttribute(name, force) {
      const enabled = force === undefined ? !Object.hasOwn(this.attributes, name) : !!force;
      if (enabled) this.attributes[name] = '';
      else delete this.attributes[name];
      return enabled;
    }
    addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
    dispatchEvent(event) {
      event.target = this;
      for (const listener of this.listeners[event.type] || []) listener(event);
      if (event.bubbles) this.ownerDocument?.dispatchEvent(event);
      return true;
    }
    querySelectorAll(selector) {
      const descendants = this.children.flatMap(child => typeof child === 'string' ? [] : [child, ...child.querySelectorAll('*')]);
      return descendants.filter(element => matchesSelector(element, selector));
    }
    querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
    matches(selector) { return matchesSelector(this, selector); }
    closest() { return null; }
    checkValidity() { return true; }
    reportValidity() {}
    setCustomValidity(value) { this.customValidity = value; }
    focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
    getBoundingClientRect() { return { height: 0 }; }
  }

  function matchesSelector(element, selector) {
    if (selector === '*') return true;
    if (selector === 'button') return element.tagName === 'BUTTON';
    if (selector === 'input[data-id]') return element.tagName === 'INPUT' && !!element.dataset.id;
    if (selector === '[data-probe-item]:checked') return !!element.dataset.probeItem && element.checked;
    if (selector === '[data-probe-item]') return !!element.dataset.probeItem;
    if (selector === '.request-detail') return element.classList.contains('request-detail');
    if (selector === 'button:not(:disabled)') return element.tagName === 'BUTTON' && !element.disabled;
    return false;
  }

  const ids = new Map();
  const pagePanels = [...markup.matchAll(/<([a-z][\w:-]*)\b([^>]*\bdata-page-panel="([^"]+)"[^>]*)>/gi)].map(match => {
    const element = new Element(match[1]);
    element.dataset.pagePanel = match[3];
    element.hidden = /\bhidden(?:\s|=|>)/i.test(match[2]);
    return element;
  });
  const navSource = markup.match(/<nav\b(?=[^>]*aria-label="配置页导航")[\s\S]*?<\/nav>/)?.[0] || '';
  const navStart = markup.indexOf(navSource);
  const allPageButtons = [...markup.matchAll(/<button\b([^>]*\bdata-page="([^"]+)"[^>]*)>/gi)].map(match => {
    const button = new Element('button');
    button.dataset.page = match[2];
    button.sourceIndex = match.index;
    return button;
  });
  const navButtons = allPageButtons.filter(button => button.sourceIndex >= navStart && button.sourceIndex < navStart + navSource.length);
  const filterButtons = [];
  const listeners = Object.create(null);
  const document = {
    activeElement: null,
    documentElement: new Element('html'),
    body: new Element('body'),
    getElementById(id) {
      if (!ids.has(id)) {
        const element = new Element('div', document);
        element.id = id;
        ids.set(id, element);
      }
      return ids.get(id);
    },
    createElement(tag) { return new Element(tag, document); },
    createTextNode(text) { return String(text); },
    createElementNS(_namespace, tag) { return new Element(tag, document); },
    querySelector() { return null; },
    querySelectorAll(selector) {
      if (selector === '[data-page-panel]') return pagePanels;
      if (selector === '.nav [data-page]') return navButtons;
      if (selector === '[data-page]') return allPageButtons;
      if (selector === '[data-filter]') return filterButtons;
      if (selector === '[data-probe-item]:checked') return [];
      if (selector === '.provider-feature-actions button') return [];
      if (selector === 'button,input,select,textarea') return [...ids.values()].filter(element => ['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(element.tagName));
      return [];
    },
    addEventListener(type, listener) { (listeners[type] ||= []).push(listener); },
    dispatchEvent(event) { for (const listener of listeners[event.type] || []) listener(event); return true; },
  };
  for (const button of navButtons) button.ownerDocument = document;
  for (const button of allPageButtons) button.ownerDocument = document;
  const context = {
    document,
    window: { scrollTo() {}, addEventListener() {}, visualViewport: null },
    URL,
    console,
    Date,
    Number,
    JSON,
    Object,
    Array,
    Math,
    Event: class Event {
      constructor(type, options = {}) { this.type = type; this.bubbles = !!options.bubbles; this.target = null; }
    },
  };
  vm.createContext(context);
  vm.runInContext('function $(id){return document.getElementById(id)}; function clone(value){return JSON.parse(JSON.stringify(value))}', context);
  return { context, document, ids, pagePanels, navButtons, allPageButtons, Element };
}

function addFunction(context, name) {
  vm.runInContext(extractFunction(name), context);
}

function accessibleText(element) {
  const pieces = [];
  const visit = node => {
    if (typeof node === 'string') { pieces.push(node); return; }
    if (node._text) pieces.push(node._text);
    for (const [name, value] of Object.entries(node.attributes)) pieces.push(`${name}=${value}`);
    for (const [name, value] of Object.entries(node.dataset)) pieces.push(`${name}=${value}`);
    for (const child of node.children) visit(child);
  };
  visit(element);
  return pieces.join(' ');
}

test('手机工作台导航页可达、主面板按所选页隐藏且 DOM id 唯一', () => {
  const ids = [...markup.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, '页面 DOM id 必须唯一');
  const pages = ['overview', 'providers', 'diagnostics', 'checkin', 'settings'];
  assert.deepEqual([...new Set(pageNamesFromNav())], pages);
  for (const page of pages) {
    assert.match(markup, new RegExp(`\\bdata-page-panel="${page}"`), `${page} 应有面板入口`);
    const panelId = { overview: 'overviewPage', providers: 'providersPage', diagnostics: 'screen-models', checkin: 'sitePage', settings: 'settingsPage' }[page];
    assert.ok(ids.includes(panelId), `${page} 面板应保留附件对应的 DOM id`);
  }

  const legacyPanes = [...markup.matchAll(/<([a-z][\w:-]*)\b([^>]*\bdata-page-pane(?=\s|=|>)(?:="[^"]*")?[^>]*)>/gi)];
  for (const pane of legacyPanes) assert.match(pane[2], /\bhidden(?:\s|=|$)/i, '旧 data-page-pane 内容必须显式隐藏');

  const { context, document, navButtons, pagePanels } = makeHarness();
  context.renderSaveBar = () => {};
  context.measureBottomBar = () => {};
  context.loadSiteAccounts = () => {};
  context.loadSiteSettings = () => {};
  context.syncNavIndicator = () => {};
  context.motionRestartClass = () => {};
  vm.runInContext("let activePage='overview',providerDetailOpen=false,selected='',dirty=false,saving=false,probeRunning=false,siteBrowser=null,siteBrowserApproval=null,siteBatch=null,siteCountdownTimer=null,workspaceSheetKind='',siteAutoLoaded=true; const viewLabels={overview:['运行',''],providers:['供应商',''],diagnostics:['模型',''],checkin:['签到',''],settings:['设置','']};", context);
  addFunction(context, 'renderPage');
  addFunction(context, 'openPage');
  vm.runInContext(extractStatement("for(const button of document.querySelectorAll('[data-page]'))"), context);

  for (const button of navButtons) {
    assert.equal(typeof button.onclick, 'function', `${button.dataset.page} 导航应可操作`);
    button.onclick();
    const active = vm.runInContext('activePage', context);
    assert.equal(active, button.dataset.page);
    for (const panel of pagePanels) assert.equal(panel.hidden, panel.dataset.pagePanel !== active);
  }
  assert.equal(document.getElementById('viewTitle').textContent, '设置');
});

test('首页不包含附件外首次大卡片，真实运行状态使用独立文本节点', () => {
  assert.doesNotMatch(markup,/id="firstUseGuide"/);
  assert.match(markup,/id="liveStatus"[^>]*>[\s\S]*?id="liveStatusText"/);
  assert.match(markup,/id="homeRpm"[\s\S]*?id="homeRpmValue"[\s\S]*?class="unit"/);
});

test('签到账号草稿以 accountId 隔离，A 的秘密不进入 B 表单', () => {
  const { context, document } = makeHarness();
  vm.runInContext("let siteInlineAccount='account-a',siteInlineAdd=false,selectedSiteId='site-1',siteRowDraft={},siteRowDomOwner='account-a';const siteRowDrafts=new Map();", context);
  addFunction(context, 'siteRowDraftOwner');
  addFunction(context, 'captureSiteRowDraft');
  addFunction(context, 'restoreSiteRowDraft');
  const set = (id, value) => { document.getElementById(id).value = value; };
  set('siteRowLogin', 'a@example.test');
  set('siteRowPassword', 'secret-a');
  set('siteRowSessionToken', 'session-a');
  context.captureSiteRowDraft();
  assert.equal(context.siteRowDraftOwner(), 'account-a');

  vm.runInContext("siteInlineAccount='account-b';siteRowDomOwner='account-b'", context);
  context.restoreSiteRowDraft(context.siteRowDraftOwner());
  assert.equal(vm.runInContext("siteRowDraft.login||''", context), '', 'B 打开时不读取 A 草稿');
  assert.equal(vm.runInContext("siteRowDraft.password||''", context), '');
  set('siteRowLogin', 'b@example.test');
  set('siteRowPassword', 'secret-b');
  context.captureSiteRowDraft();
  assert.equal(context.siteRowDraftOwner(), 'account-b');

  vm.runInContext("siteInlineAccount='account-a';siteRowDomOwner='account-a'", context);
  context.restoreSiteRowDraft(context.siteRowDraftOwner());
  assert.equal(vm.runInContext('siteRowDraft.login', context), 'a@example.test');
  assert.equal(vm.runInContext('siteRowDraft.password', context), 'secret-a');
  assert.equal(vm.runInContext('siteRowDraft.session', context), 'session-a');
  assert.equal(vm.runInContext("siteRowDrafts.get('account-b').password", context), 'secret-b');
});

test('compact 保留条数上限随触发阈值联动', () => {
  const { context, document } = makeHarness();
  context.syncStepper = () => {};
  addFunction(context, 'syncCompactConstraint');
  const trigger = document.getElementById('compactMaxTurns'), keep = document.getElementById('compactKeepTail');
  trigger.value = '11'; keep.value = '70';
  context.syncCompactConstraint();
  assert.equal(keep.max, '10');
  assert.equal(keep.getAttribute('aria-invalid'), 'true');
  assert.match(keep.customValidity, /小于触发条数/);
  trigger.value = '20'; keep.value = '19';
  context.syncCompactConstraint();
  assert.equal(keep.max, '19');
  assert.equal(keep.getAttribute('aria-invalid'), 'false');
  assert.equal(keep.customValidity, '');
});

test('telemetry定时器随运行态停止/启动/停止正确恢复和清理', () => {
  const { context } = makeHarness();
  const timeouts = new Map(), intervals = new Map();
  let id = 0;
  context.setTimeout = (callback, ms) => { const key = ++id; timeouts.set(key, { callback, ms }); return key; };
  context.clearTimeout = key => timeouts.delete(key);
  context.setInterval = (callback, ms) => { const key = ++id; intervals.set(key, { callback, ms }); return key; };
  context.clearInterval = key => intervals.delete(key);
  vm.runInContext("let state={running:false,loading:false,config:{host:'127.0.0.1',port:8788,providers:[]},stats:{}},draft={},selected='',saving=false,probeRunning=false,serviceBusy=false,loadFailed=false,dirty=false,telemetryRefreshTimer=null,telemetryCountdownTimer=null,telemetryRefreshCountdown=30; const TELEMETRY_REFRESH_INTERVAL=30;", context);
  context.renderProtectionSummary = () => {};
  context.motionCount = (element,target,format,fallback) => { element.textContent=target===null?fallback:format(target); };
  context.telemetryCount = String;
  context.renderHomeRecent = () => {};
  context.renderLocalApi = () => {};
  context.address = () => 'http://127.0.0.1:8788/v1';
  context.document.querySelector = selector => selector==='#overviewPage .runtime-panel'?context.document.getElementById('runtimeHero'):null;
  context.renderRecent = () => {};
  context.renderLogs = () => {};
  context.telemetryUpdateCountdown = () => {};
  addFunction(context, 'telemetryStartCountdown');
  addFunction(context, 'telemetryScheduleRefresh');
  addFunction(context, 'renderStatus');
  context.renderStatus();
  assert.equal(timeouts.size, 0);
  assert.equal(intervals.size, 0);
  vm.runInContext('state.running=true', context);
  context.renderStatus();
  assert.equal(timeouts.size, 1);
  assert.equal(intervals.size, 1);
  assert.equal([...timeouts.values()][0].ms, 30000);
  context.renderStatus();
  assert.equal(intervals.size, 1, '重绘不能重复创建倒计时');
  vm.runInContext('state.running=false', context);
  context.renderStatus();
  assert.equal(timeouts.size, 0);
  assert.equal(intervals.size, 0);
});

test('运行成功率与错误指标只使用实际转发统计字段', () => {
  const { context, document } = makeHarness();
  vm.runInContext("let state={running:true,loading:false,config:{host:'127.0.0.1',port:8788,defaultProviderId:'p',providers:[{id:'p',name:'示例',upstream:'https://gw.example/v1',apiKeys:[{id:'k'}]}]},stats:{requests:100,forwardingAttempts:50,forwardingOutcomes:40,forwardingSuccessRate:.75,clientErrors:3,upstreamErrors:2,trimmed:1}},draft={},selected='p',saving=false,probeRunning=false,serviceBusy=false,loadFailed=false,dirty=false;", context);
  context.renderProtectionSummary = () => {};
  context.motionCount = (element,target,format,fallback) => { element.textContent=target===null?fallback:format(target); };
  context.telemetryCount = String;
  context.renderHomeRecent = () => {};
  context.renderLocalApi = () => {};
  context.address = () => 'http://127.0.0.1:8788/v1';
  context.document.querySelector = selector => selector==='#overviewPage .runtime-panel'?context.document.getElementById('runtimeHero'):null;
  context.renderRecent = () => {};
  context.renderLogs = () => {};
  context.telemetryScheduleRefresh = () => {};
  addFunction(context, 'renderStatus');
  context.renderStatus();
  assert.equal(document.getElementById('requests').textContent, '100', '入口总请求独立显示');
  assert.equal(document.getElementById('forwardingAttempts').textContent, '50');
  assert.equal(document.getElementById('forwardingOutcomes').textContent, '40');
  assert.equal(document.getElementById('runtimeSuccessRate').textContent, '75%');
  assert.equal(document.getElementById('gaugeStroke').style.strokeDashoffset, '50.25');
  assert.equal(document.getElementById('clientErrors').textContent, '3');
  assert.equal(document.getElementById('upstreamErrors').textContent, '2');
});

test('未完成遥测保持“未完成”而非 HTTP 2xx 成功', () => {
  const { context } = makeHarness();
  addFunction(context, 'telemetryErrorLabel');
  addFunction(context, 'telemetryStatusParts');
  const incomplete = context.telemetryStatusParts({ outcome: 'incomplete', upstreamStatus: 200 });
  assert.deepEqual(JSON.parse(JSON.stringify(incomplete)), { status: '请求未完成 · HTTP 200', label: '未完成' });
  assert.deepEqual(JSON.parse(JSON.stringify(context.telemetryStatusParts({ outcome: 'aborted', upstreamStatus: 200 }))), { status: '已取消', label: '已取消' });
});

test('48小时图使用hourly真实桶，缺失小时留白且当前小时不混入比较', () => {
  const { context, document } = makeHarness();
  const currentEpochHour = 100;
  context.seedHourly = {
    windowHours: 48, currentEpochHour,
    buckets: [
      { epochHour: 99, total: 5, succeeded: 4, failed: 1, aborted: 0, incomplete: 0, unknownUsage: 1 },
      { epochHour: 53, total: 3, succeeded: 2, failed: 0, aborted: 0, incomplete: 1, unknownUsage: 0 },
    ],
    currentHour: { epochHour: 100, total: 7, currentHour: true, incompleteHour: true },
    windows: {
      recent24h: { total: 5, succeeded: 4, failed: 1, aborted: 0, incomplete: 0, coverageHours: 1, observedHours: 1 },
      previous24h: { total: 3, succeeded: 2, failed: 0, aborted: 0, incomplete: 1, coverageHours: 1, observedHours: 1 },
    },
  };
  vm.runInContext("let telemetryData={hourly:seedHourly},telemetryLoading=false,telemetryError='';", context);
  context.telemetryCount = value => String(value);
  context.telemetryMakeNode = (tag, className, text) => { const node = document.createElement(tag); node.className = className || ''; if (text !== undefined) node.textContent = text; return node; };
  context.telemetrySetText = (id, value) => { document.getElementById(id).textContent = value; };
  addFunction(context, 'telemetryTableCell');
  addFunction(context, 'telemetryDrawSeriesChart');
  addFunction(context, 'telemetryRenderHourlyWindow');
  addFunction(context, 'telemetryRenderHourly');
  context.telemetryRenderHourly();
  const chart = document.getElementById('hourChart');
  const tableRows = document.getElementById('telemetryHourlyRows').children;
  assert.equal(tableRows.length, 48, '48 个完整小时必须全部保留在可访问表格中');
  assert.equal(tableRows.filter(row => row.textContent.includes('未观测')).length, 46);
  assert.equal(chart.children.filter(node => node.tagName === 'CIRCLE').length, 2, '两个孤立观测小时应绘为真实孤点');
  assert.equal(chart.children.filter(node => node.tagName === 'PATH').length, 0, '缺失小时必须断线，不得连接成零值曲线');
  assert.match(chart.getAttribute('aria-label'), /部分未观测或覆盖不完整/);
  assert.match(chart.getAttribute('aria-label'), /空白不按零计/);
  assert.equal(document.getElementById('telemetryHourlyRecentTotal').textContent, '5');
  assert.equal(document.getElementById('telemetryHourlyPreviousTotal').textContent, '3');
  assert.equal(document.getElementById('telemetryHourlyCurrent').hidden, false);
  assert.match(document.getElementById('telemetryHourlyCurrent').textContent, /不纳入/);
  assert.match(document.getElementById('telemetryHourlyComparison').textContent, /\+2 次 · 覆盖不完整，不计算百分比/);
  assert.match(tableRows.find(row => row.textContent.includes('未观测')).textContent, /未观测/);
});

test('缺失小时统计保持未知态且不补零', () => {
  const { context, document } = makeHarness();
  vm.runInContext("let telemetryData={hourly:null},telemetryLoading=false,telemetryError='';", context);
  context.telemetryCount = String;
  context.telemetrySetText = (id, value) => { document.getElementById(id).textContent = value; };
  addFunction(context, 'telemetryDrawSeriesChart');
  addFunction(context, 'telemetryRenderHourly');
  context.telemetryRenderHourly();
  assert.equal(document.getElementById('telemetryHourly').dataset.state, 'empty');
  assert.equal(document.getElementById('telemetryHourlyRecentTotal').textContent, '未知');
  assert.equal(document.getElementById('telemetryHourlyRows').children[0].children[0].textContent, '尚无小时观测数据。');
  assert.equal(document.getElementById('hourChart').children.filter(node => ['PATH','CIRCLE'].includes(node.tagName)).length, 0, '无观测不得生成零值折线或点');
  assert.match(document.getElementById('hourChart').getAttribute('aria-label'), /48 小时请求量未知/);
});

test('自定义签到接口 GET 无请求体保留，GET 请求体禁止，探针取消文案存在', () => {
  const start = html.indexOf('<select id="siteClaimMethod"');
  const htmlOptions = html.slice(start, html.indexOf('</select>', start));
  assert.match(htmlOptions, /GET/);
  assert.match(htmlOptions, /POST/);
  assert.match(source, /method!=='POST'\)throw Error\(label\+'只有 POST 可以填写 JSON Body/);
  assert.match(source, /function probeSafeTargetHost\(value\)/);
  assert.match(source, /function probeSafeEndpointPath\(value\)/);
});

test('模型来源按钮走 testProvider 的 change 流程，目录筛选只改变显示', async () => {
  const { context, document, ids } = makeHarness();
  const calls = [];
  context.aicode = {
    async invoke(name, payload) {
      calls.push({ name, payload });
      if (name !== 'ui.probeModels') throw new Error(`unexpected invoke ${name}`);
      return payload.providerId === 'alpha'
        ? { models: ['alpha-chat', 'alpha-vision', 17, null] }
        : { models: ['beta-chat', 'beta-reasoning'] };
    },
  };
  vm.runInContext("let state={loading:false},draft={providers:[{id:'alpha',name:'Alpha'},{id:'beta',name:'Beta'}]},selected='alpha',catalog=null,planId='',probePlanRevision=0,probeRunning=false,dirty=false,saving=false,modelsLoading=false,loadFailed=false,generation=0;", context);
  addFunction(context, 'fillOptions');
  addFunction(context, 'clearProbePlan');
  addFunction(context, 'renderProbeModelPicker');
  addFunction(context, 'renderSelectedModel');
  addFunction(context, 'renderModelProviders');
  addFunction(context, 'renderModelList');
  addFunction(context, 'renderModels');
  addFunction(context, 'loadModels');
  vm.runInContext(extractStatement("document.addEventListener('change',e=>"), context);
  vm.runInContext(extractStatement("$('modelSearch').oninput=renderModelList"), context);
  document.getElementById('testProvider').value = 'alpha';

  await vm.runInContext('loadModels()', context);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), { name: 'ui.probeModels', payload: { providerId: 'alpha', refresh: true } });
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('catalog.models', context))), ['alpha-chat', 'alpha-vision']);

  const catalogBeforeFilter = JSON.stringify(vm.runInContext('catalog', context));
  document.getElementById('modelSearch').value = 'VISION';
  document.getElementById('modelSearch').oninput();
  assert.equal(document.getElementById('modelList').children.length, 1);
  assert.match(document.getElementById('modelList').textContent, /alpha-vision/);
  assert.equal(JSON.stringify(vm.runInContext('catalog', context)), catalogBeforeFilter, '搜索不得改写上游目录数据');
  assert.doesNotMatch(document.getElementById('modelList').textContent, /alpha-chat/);

  const betaButton = document.getElementById('modelProviderRail').children.find(button => button.textContent === 'Beta');
  assert.ok(betaButton, '每个供应商应有模型来源入口');
  betaButton.onclick();
  assert.equal(document.getElementById('testProvider').value, 'beta');
  assert.equal(vm.runInContext('catalog', context), null, '切换来源应先清除前一供应商目录');
  assert.match(document.getElementById('modelStatus').textContent, /供应商已更换/);
  await vm.runInContext('loadModels()', context);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])), { name: 'ui.probeModels', payload: { providerId: 'beta', refresh: true } });
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('catalog.models', context))), ['beta-chat', 'beta-reasoning']);
  assert.doesNotMatch(document.getElementById('modelList').textContent, /alpha-/);
  assert.equal(vm.runInContext('catalog.models.length', context), 2, '列表只保留当前供应商上游返回的字符串模型 id');
});

test('Home 最近请求严格取前三条，安全显示真实耗时并可展开六格详情', () => {
  const { context, document } = makeHarness();
  const recent = [
    { id: 'request-ok', ts: 1735689600000, ms: 81, upstreamStatus: 200, providerId: 'provider-ok', model: 'model-a', method: 'POST', url: '/v1/responses?token=never-render-this', upstreamProtocol: 'responses' },
    { id: 'request-http-error', ts: 1735689601000, ms: 320, upstreamStatus: 503, providerId: 'provider-http-error', model: 'model-b', method: 'POST', url: '/v1/chat/completions' },
    { id: 'request-no-duration', ts: 1735689602000, upstreamStatus: 200, providerId: 'provider-no-duration', model: 'model-c', compacted: true, trimmed: true },
    { id: 'outside-sample-3', ts: 1735689603000, ms: 880001, upstreamStatus: 200, providerId: 'outside-provider' },
  ];
  context.seedRecent = recent;
  vm.runInContext("let state={loading:false,stats:{recent:seedRecent},config:{providers:[{id:'provider-ok',name:'真实供应商'}]}},homeExpandedRequest='';", context);
  context.telemetryElapsed = value => Number.isFinite(value) && value >= 0 ? value + ' ms' : '未知';
  context.telemetryCount = String;
  addFunction(context, 'homeRequestKey');
  addFunction(context, 'homeRequestDetail');
  addFunction(context, 'renderHomeRecent');
  context.renderHomeRecent();

  const feed = document.getElementById('requestFeed');
  const content = accessibleText(feed);
  assert.equal(feed.children.length, 3, '附件 Home 只显示最近三条真实请求');
  assert.match(content, /81 ms/);
  assert.match(content, /320 ms/);
  assert.match(content, /200/);
  assert.match(content, /503/);
  assert.match(content, /未知/, '缺少 ms 时应显示未知，而不是当作 0ms');
  assert.doesNotMatch(content, /880001|outside-sample-3|outside-provider/);
  assert.doesNotMatch(content, /never-render-this/, 'endpoint 不得泄漏查询参数');
  assert.equal(recent.length, 4, '渲染不能改写请求历史');

  feed.children[0].onclick();
  assert.equal(feed.children[0].getAttribute('aria-expanded'), 'true');
  const detail = feed.children[0].querySelector('.request-detail');
  assert.ok(detail, '点击请求行应展开附件 request-detail');
  assert.equal(detail.children.length, 6, '主详情严格为六格');
  assert.match(detail.textContent, /真实供应商/);
  assert.match(detail.textContent, /Responses|responses/);

  feed.children[2].onclick();
  const contextDetail = feed.children[2].querySelector('.request-detail');
  assert.equal(contextDetail.children.length, 6);
  assert.match(contextDetail.textContent, /历史折叠 true/);
  assert.match(contextDetail.textContent, /工具截断/);
  assert.match(contextDetail.textContent, /Token 用量/);
  assert.match(contextDetail.textContent, /未知/);
});

test('反代已停止时启动入口仍可调用服务操作', async () => {
  const { context, document } = makeHarness();
  const calls = [];
  context.aicode = {
    async invoke(name, payload) {
      calls.push({ name, payload });
      if (name === 'ui.start') return { running: true };
      if (name === 'ui.getState') return { running: true, config: { host: '127.0.0.1', port: 8788, providers: [] }, stats: {} };
      throw new Error(`unexpected invoke ${name}`);
    },
  };
  context.toast = () => {};
  vm.runInContext("let state={running:false,loading:false,config:{host:'127.0.0.1',port:8788,providers:[]},stats:{}},draft={},selected='',saving=false,probeRunning=false,serviceBusy=false,loadFailed=false,dirty=false;", context);
  context.validateConfigFields = () => {};
  context.collectProvider = () => {};
  context.renderProtectionSummary = () => {};
  context.renderRecent = () => {};
  context.renderLogs = () => {};
  context.telemetryScheduleRefresh = () => {};
  context.motionCount = (element,target,format,fallback) => { element.textContent=target===null?fallback:format(target); };
  context.telemetryCount = String;
  context.renderHomeRecent = () => {};
  context.renderLocalApi = () => {};
  context.address = () => 'http://127.0.0.1:8788/v1';
  context.document.querySelector = selector => selector==='#overviewPage .runtime-panel'?context.document.getElementById('runtimeHero'):null;
  addFunction(context, 'renderStatus');
  addFunction(context, 'setServiceRunning');
  vm.runInContext(extractStatement("$('runToggle').onclick=()=>"), context);
  vm.runInContext('renderStatus()', context);
  assert.equal(document.getElementById('runToggle').disabled, false, '停止状态下仍可发起启动操作');
  await document.getElementById('runToggle').onclick();
  assert.deepEqual(calls.map(call => call.name), ['ui.start', 'ui.getState']);
  assert.equal(vm.runInContext('state.running', context), true);
});

test('准备探针只生成计划，运行必须在用户勾选确认后调用上游', async () => {
  const { context, document } = makeHarness();
  const calls = [];
  context.aicode = {
    async invoke(name, payload) {
      calls.push({ name, payload });
      if (name === 'ui.probePlan') return { planId: 'plan-1', summary: { targetHost: 'gateway.example:443', endpointPath: '/v1/responses', requestCount: 3 } };
      if (name === 'ui.probeRun') return { status: 'cancelled', cancelled: true, results: [] };
      throw new Error(`unexpected invoke ${name}`);
    },
  };
  context.selectedProbeItems = () => ['connectivity', 'nonStream', 'stream'];
  context.segmentedValue = () => 'chat';
  context.renderProbeModelPicker = () => {};
  context.setProbeUiLocked = () => {};
  context.renderProbeResults = () => {};
  context.renderModels = () => {};
  const summary = [];
  context.addSummary = (label, value) => summary.push([label, value]);
  vm.runInContext("let state={loading:false},draft={providers:[{id:'alpha',name:'Alpha'}]},planId='',probePlanRevision=0,probeRunning=false,probeCancelled=false,saving=false,serviceBusy=false,dirty=false,loadFailed=false,runningPlanId='';", context);
  document.getElementById('testProvider').value = 'alpha';
  document.getElementById('testModel').value = 'model-alpha';
  addFunction(context, 'clearProbePlan');
  addFunction(context, 'probeItemName');
  addFunction(context, 'probeSafeTargetHost');
  addFunction(context, 'probeSafeEndpointPath');
  vm.runInContext(extractStatement("$('test').onclick=async()=>"), context);
  vm.runInContext(extractStatement("$('probeConfirm').onchange="), context);
  vm.runInContext(extractStatement("$('probeRun').onclick=async()=>"), context);

  await document.getElementById('test').onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ name: 'ui.probePlan', payload: { providerId: 'alpha', model: 'model-alpha', apiType: 'chat', items: ['connectivity', 'nonStream', 'stream'] } }]);
  assert.equal(document.getElementById('probePlan').hidden, false);
  assert.deepEqual(summary.slice(1, 4), [['目标主机', 'gateway.example'], ['实际调用端点', '/v1/responses'], ['请求总数', '3 次']]);
  assert.equal(document.getElementById('probeConfirm').checked, false);
  assert.equal(document.getElementById('probeRun').disabled, true);
  await document.getElementById('probeRun').onclick();
  assert.equal(calls.some(call => call.name === 'ui.probeRun'), false, '未确认时不得调用探针运行接口');

  document.getElementById('probeConfirm').checked = true;
  document.getElementById('probeConfirm').onchange();
  assert.equal(document.getElementById('probeRun').disabled, false);
  await document.getElementById('probeRun').onclick();
  const run = calls.find(call => call.name === 'ui.probeRun');
  assert.deepEqual(JSON.parse(JSON.stringify(run)), { name: 'ui.probeRun', payload: { planId: 'plan-1', confirmed: true } });
  assert.equal(document.getElementById('probeConfirm').checked, false);
  assert.equal(document.getElementById('modelStatus').textContent, '检测已取消；仅保留取消前已确认的结果，未完整结果不计为失败。');
  assert.equal(document.getElementById('probeRun').disabled, true);
});

test('设置草稿不会提前改写已保存状态摘要，成功保存后才更新', async () => {
  const { context, ids, document } = makeHarness();
  const saved = {
    defaultProviderId: 'alpha', providers: [{ id: 'alpha', proxyCompact: true }],
    compactEnabled: true, compactMaxTurns: 85, compactKeepTail: 70,
    toolOutputTrim: true, toolOutputTrimChars: 6000, toolOutputKeepRecent: 15,
    contextHint: true, contextHintInterval: 10,
  };
  context.seedConfig = saved;
  context.aicode = { async invoke(name, payload) { assert.equal(name, 'ui.saveConfig'); return { config: payload }; } };
  context.toast = () => {};
  vm.runInContext("let state={config:seedConfig},draft=clone(seedConfig),selected='alpha',dirty=false,saving=false,probeRunning=false,serviceBusy=false,loadFailed=false,generation=0,modelsLoading=false,catalog=null,probePlanRevision=0; const providerHeaderDrafts=new Map();", context);
  context.renderSaveBar = () => {};
  context.telemetryCount = String;
  context.renderModels = () => {};
  context.setSavingLocked = () => {};
  context.resetDeleteArm = () => {};
  context.fillProvider = () => {};
  context.fillService = () => {};
  context.renderProbeModelPicker = () => {};
  context.collect = () => {
    const next = context.clone(vm.runInContext('draft', context));
    next.compactEnabled = document.getElementById('compactEnabled').checked;
    return next;
  };
  context.renderStatus = () => context.renderProtectionSummary();
  addFunction(context, 'renderProtectionSummary');
  addFunction(context, 'clearProbePlan');
  addFunction(context, 'markDirty');
  addFunction(context, 'markClean');
  addFunction(context, 'save');
  vm.runInContext(extractStatement("document.addEventListener('input',e=>"), context);
  vm.runInContext('renderProtectionSummary()', context);
  assert.equal(document.getElementById('overviewProtection').textContent, '3/3 项启用');

  document.getElementById('compactEnabled').checked = false;
  document.getElementById('compactEnabled').dispatchEvent(new context.Event('input', { bubbles: true }));
  vm.runInContext('renderProtectionSummary()', context);
  assert.equal(vm.runInContext('dirty', context), true);
  assert.equal(document.getElementById('overviewProtection').textContent, '3/3 项启用', '未保存的设置不能冒充已生效状态');

  assert.equal(await vm.runInContext('save()', context), true);
  assert.equal(document.getElementById('overviewProtection').textContent, '0/3 项启用');
  assert.equal(vm.runInContext('state.config.compactEnabled', context), false);
  assert.equal(vm.runInContext('dirty', context), false);
});

test('签到和自动启动入口保留既有 DOM id', () => {
  const ids = [...markup.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  for (const id of ['siteAdd', 'siteReload', 'siteAccounts', 'siteClaimAll', 'siteAutoEnabled', 'siteAutoMode', 'siteAutoTime', 'autoStart']) {
    assert.ok(ids.includes(id), `缺少既有入口 id=${id}`);
  }
});
