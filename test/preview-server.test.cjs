'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createPreviewServer, bridgeScript } = require('./preview.cjs');

const pages = path.join(__dirname, '../pages');
const html = fs.readFileSync(path.join(pages, 'config.html'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function fakeClock() {
  let now = 0, sequence = 0;
  const timers = new Map();
  return {
    Date: class extends Date { static now() { return now; } },
    setTimeout(callback, ms) { const id = ++sequence; timers.set(id, { callback, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    tick(ms) {
      const target = now + ms;
      for (;;) {
        const next = [...timers].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        timers.delete(next[0]);
        now = Math.max(now, next[1].at);
        next[1].callback();
      }
      now = target;
    },
    jump(ms) { now += ms; },
    get pending() { return timers.size; },
  };
}

function fixture(t, source = bridgeScript(), clock) {
  const timers = new Set();
  const context = vm.createContext({
    window: { addEventListener() {}, scrollTo() {} }, URL, Event,
    setTimeout(callback, ms) {
      const timer = setTimeout(() => { timers.delete(timer); callback(); }, ms);
      timers.add(timer);
      return timer;
    },
    clearTimeout(timer) { timers.delete(timer); clearTimeout(timer); },
  });
  if (clock) Object.assign(context, { Date: clock.Date, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  t.after(() => { for (const timer of timers) clearTimeout(timer); });
  vm.runInContext(source, context);
  return { context, window: context.window, invoke: context.window.aicode.invoke, controls: context.window.previewControls };
}

function request(port, url, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, method }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function listen(t, options) {
  const server = createPreviewServer(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  assert.equal(server.address().address, '127.0.0.1');
  return server.address().port;
}

test('临时启动真实预览入口：主页、浮层、桥可读取且生产 HTML 未注入示例', async t => {
  const before = fs.readFileSync(path.join(pages, 'config.html'));
  const port = await listen(t);
  for (const route of ['/', '/config', '/config.html', '/pages/config.html', '/overlay', '/overlay.html', '/pages/overlay.html']) {
    const result = await request(port, route);
    assert.equal(result.status, 200, route);
    assert.match(result.headers['content-type'], /text\/html/);
    assert.match(result.body, /id="previewBadge"/);
    assert.match(result.body, /交互预览 · 示例数据/);
    assert.match(result.body, /src="\/__aicode\/aicode.js"/);
  }
  const bridge = await request(port, '/__aicode/aicode.js?smoke=1');
  assert.equal(bridge.status, 200);
  assert.match(bridge.headers['content-type'], /text\/javascript/);
  const { invoke } = fixture(t, bridge.body);
  assert.equal((await invoke('ui.getState', {})).config.compactKeepTail, 70);
  assert.deepEqual(fs.readFileSync(path.join(pages, 'config.html')), before);
  assert.doesNotMatch(before.toString(), /previewBadge|previewControls|交互预览 · 示例数据/);
  assert.doesNotMatch(fs.readFileSync(path.join(pages, 'overlay.html'), 'utf8'), /previewBadge|previewControls|交互预览 · 示例数据/);
  assert.equal((await request(port, '/', 'HEAD')).body, '');
  assert.equal((await request(port, '/missing.css')).status, 404);
  assert.equal((await request(port, '/', 'POST')).status, 405);
});

test('静态资源返回真实字节和正确类型，并拒绝遍历、越界符号链接及源码读取', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spoof-preview-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'pages');
  fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(root, 'config.html'), '<body>示例</body>');
  fs.writeFileSync(path.join(root, 'overlay.html'), '<body>浮层</body>');
  fs.writeFileSync(path.join(dir, 'outside.svg'), '<svg>不可访问</svg>');
  fs.symlinkSync(path.join(dir, 'outside.svg'), path.join(root, 'assets', 'escape.svg'));
  for (const [name, body] of [['app.js', 'window.assetLoaded=true;'], ['theme.css', 'body{color:red}'], ['icon.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>']]) fs.writeFileSync(path.join(root, 'assets', name), body);
  const port = await listen(t, { pagesDir: root });
  for (const [file, type] of [['app.js', 'text/javascript'], ['theme.css', 'text/css'], ['icon.svg', 'image/svg+xml']]) {
    for (const prefix of ['/assets/', '/pages/assets/']) {
      const result = await request(port, prefix + file + '?v=1');
      assert.equal(result.status, 200);
      assert.ok(result.headers['content-type'].startsWith(type));
      assert.equal(result.body, fs.readFileSync(path.join(root, 'assets', file), 'utf8'));
      assert.equal(result.headers['x-content-type-options'], 'nosniff');
    }
  }
  for (const url of ['/../outside.svg', '/assets/%2e%2e/%2e%2e/outside.svg', '/%2e%2e%2foutside.svg', '/assets/escape.svg', '/assets%5cescape.svg', '/%00.svg', '/./config.html']) assert.equal((await request(port, url)).status, 403, url);
  assert.equal((await request(port, '/%E0%A4%A')).status, 400);
  for (const url of ['/dist/main.js', '/plugin.json', '/assets/missing.svg', '/other.html']) assert.equal((await request(port, url)).status, 404, url);
});

test('CLI 仅监听本机：启动、请求、退出，无残留常驻进程', async t => {
  const child = spawn(process.execPath, [path.join(__dirname, 'preview.cjs')], { env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM'); await exited; });
  let output = '';
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('预览启动超时')), 5000);
    child.on('error', reject);
    child.once('exit', code => { clearTimeout(timer); reject(Error('预览提前退出：' + code)); });
    child.stdout.on('data', chunk => {
      output += chunk;
      const match = /http:\/\/127\.0\.0\.1:(\d+)/.exec(output);
      if (match) { clearTimeout(timer); resolve(Number(match[1])); }
    });
  });
  assert.equal((await request(port, '/')).status, 200);
  assert.equal((await request(port, '/overlay')).status, 200);
  child.kill('SIGTERM');
  await exited;
});

test('示例状态完整且保护阈值与生产默认一致，事件订阅和 clearStats 生效', async t => {
  const { invoke, window, controls } = fixture(t);
  const state = await invoke('ui.getState', {});
  const main = fs.readFileSync(path.join(__dirname, '../dist/main.js'), 'utf8');
  const defaults = main.match(/const DEFAULT_CONFIG = (\{[\s\S]*?\n\});/)[1];
  const productionDefaults = vm.runInNewContext('(' + defaults + ')');
  for (const field of ['compactEnabled', 'nativeCompactInterval', 'compactMaxTurns', 'compactKeepTail', 'compactHandoff', 'toolOutputTrim', 'toolOutputTrimChars', 'toolOutputKeepRecent', 'contextHint', 'contextHintInterval']) assert.equal(state.config[field], productionDefaults[field], field);
  assert.equal(state.config.providers[0].apiKeys[0].value, '****');
  assert.equal(state.compaction.model.modelId, 'example-text-model');
  assert.equal(state.compaction.autoCompact, true);
  assert.equal(state.compaction.assistantCount, 24);
  assert.equal(state.compaction.rounds, 7);
  const unknown = (await invoke('ui.getState', { sessionId: 'unknown-example-session' })).compaction;
  assert.equal(unknown.model, null);
  assert.equal(unknown.autoCompact, null);
  assert.equal(unknown.assistantCount, null);
  const received = [], overlay = [];
  const off = window.aicode.events.on(event => received.push(event));
  window.aicode.overlay.onMessage(message => overlay.push(message));
  controls.pushStatus({ stats: { requests: 250, lastError: null } });
  assert.equal(received.at(-1).payload.stats.requests, 250);
  assert.equal(received.at(-1).payload.config, undefined);
  assert.equal(received.at(-1).payload.defaultProviderId, 'default');
  assert.equal(overlay.at(-1).payload.stats.requests, 250);
  assert.equal((await invoke('ui.getState')).stats.requests, 250);
  const config = plain(state.config);
  config.nativeCompactInterval = 24;
  await invoke('ui.saveConfig', config);
  assert.equal((await invoke('ui.getState')).compaction.thresholdReached, true);
  assert.equal((await invoke('ui.getState')).compaction.state, 'threshold_blocked_unverified');
  assert.equal(overlay.at(-1).payload.compaction.assistantCount, 24);
  assert.equal(overlay.at(-1).payload.compaction.threshold, 24);
  off();
  const count = received.length;
  await invoke('ui.clearStats');
  assert.equal(received.length, count);
  const cleared = await invoke('ui.getState');
  assert.equal(cleared.stats.requests, 0);
  assert.equal(cleared.stats.compacted, 61);
  assert.equal(cleared.stats.trimmed, 14);
  assert.equal(cleared.stats.lastError, null);
});

test('保存只返回脱敏配置，保留旧密钥及头，失败原子化，删除不复活', async t => {
  const { invoke, controls } = fixture(t);
  const config = plain((await invoke('ui.getState')).config);
  config.providers[0].apiKeys[0].value = 'example-new-input';
  config.providers[0].extraHeaders = { 'x-example-secret': 'example-header-input' };
  config.authEnabled = true;
  config.authToken = 'example-local-input';
  config.extraHeaders = { 'x-legacy-example': 'example-legacy-input' };
  let saved = await invoke('ui.saveConfig', config);
  assert.equal(saved.config.authToken, '****');
  assert.equal(saved.config.providers[0].apiKeys[0].value, '****');
  assert.equal(saved.config.providers[0].extraHeaders['x-example-secret'], '****');
  assert.doesNotMatch(JSON.stringify(controls.calls), /example-new-input|example-header-input|example-local-input|example-legacy-input/);
  saved = await invoke('ui.saveConfig', saved.config);
  assert.equal(saved.config.providers[0].apiKeys.length, 2);
  const invalid = plain(saved.config);
  invalid.compactKeepTail = invalid.compactMaxTurns;
  await assert.rejects(invoke('ui.saveConfig', invalid), /保留条数/);
  assert.equal((await invoke('ui.getState')).config.compactKeepTail, 70);
  const unknown = plain(saved.config);
  unknown.providers[0].apiKeys.push({ id: 'unknown-key', value: '****' });
  await assert.rejects(invoke('ui.saveConfig', unknown), /脱敏密钥/);
  const removed = plain(saved.config);
  removed.providers[0].apiKeys = [];
  assert.equal((await invoke('ui.saveConfig', removed)).config.providers[0].apiKeys.length, 0);
});

test('启停和 autoStart 与生产手动停机保护一致，监听改动反映到模拟地址', async t => {
  const { invoke } = fixture(t);
  await invoke('ui.stop');
  assert.equal((await invoke('ui.getState')).port, null);
  let config = plain((await invoke('ui.getState')).config);
  config.autoStart = true;
  assert.equal((await invoke('ui.saveConfig', config)).running, true);
  await invoke('ui.toggle');
  assert.equal((await invoke('ui.saveConfig', config)).running, false);
  config.autoStart = false;
  await invoke('ui.saveConfig', config);
  config.autoStart = true;
  config.port = 9876;
  config.host = '::1';
  assert.equal((await invoke('ui.saveConfig', config)).localBaseUrl, 'http://[::1]:9876/v1');
  config.autoStart = false;
  assert.equal((await invoke('ui.saveConfig', config)).running, true);
  config.providers = [];
  assert.equal((await invoke('ui.saveConfig', config)).running, false);
  await assert.rejects(invoke('ui.start'), /上游地址/);
});

async function plan(invoke, items = ['connectivity', 'nonStream', 'stream']) {
  const catalog = await invoke('ui.probeModels', { providerId: 'default', refresh: true });
  assert.ok(catalog.models.every(model => typeof model === 'string'));
  return invoke('ui.probePlan', { providerId: 'default', model: catalog.models[0], apiType: 'chat', items });
}

test('探针严格确认、一次性计划、完整结果形状、配置变化失效与真正取消', async t => {
  const { invoke, controls } = fixture(t);
  const first = await plan(invoke, ['connectivity', 'nonStream', 'stream', 'concurrency']);
  assert.match(first.planId, /^[a-f0-9]{64}$/);
  assert.equal(first.summary.requestCount, 6);
  assert.equal(first.summary.generationCount, 5);
  await assert.rejects(invoke('ui.probeRun', { planId: first.planId, confirmed: false }), /确认无效/);
  controls.delayNext('ui.probeRun', 0);
  const result = await invoke('ui.probeRun', { planId: first.planId, confirmed: true });
  assert.equal(result.results.length, 7);
  assert.equal(result.results.find(item => item.id === 'fingerprint').status, 'not_tested');
  assert.equal(result.results.find(item => item.id === 'concurrency').passedCount, 3);
  assert.equal(result.results.find(item => item.id === 'stream').firstContentMs, 87);
  await assert.rejects(invoke('ui.probeRun', { planId: first.planId, confirmed: true }), /计划已失效/);
  const stale = await plan(invoke);
  const config = plain((await invoke('ui.getState')).config);
  config.providers[0].upstream = 'https://changed.example/v1';
  await invoke('ui.saveConfig', config);
  await assert.rejects(invoke('ui.probeRun', { planId: stale.planId, confirmed: true }), /配置已变化/);
  const cancel = await plan(invoke);
  controls.delayNext('ui.probeRun', 300000);
  const pending = invoke('ui.probeRun', { planId: cancel.planId, confirmed: true });
  const rejected = assert.rejects(pending, /探测已取消/);
  assert.equal((await invoke('ui.probeCancel', { planId: cancel.planId })).cancelled, true);
  await rejected;
  assert.equal((await invoke('ui.probeCancel', { planId: cancel.planId })).cancelled, false);
  await assert.rejects(invoke('ui.probePlan', { providerId: 'default', model: 'not-listed', apiType: 'chat', items: [] }), /没有提供/);
  await assert.rejects(invoke('unknown.handler'), /未实现 handler/);
});

test('模型目录按连接配置指纹失效，非连接配置与其他供应商不使其失效', async t => {
  const changes = [
    ['上游', p => { p.upstream = 'https://changed.example/v1'; }],
    ['密钥', p => { p.apiKeys[0].value = 'example-replacement-key'; }],
    ['档位', p => { p.profile = 'custom'; }],
    ['密钥注入', p => { p.tokenMode = 'both'; }],
    ['额外头', p => { p.extraHeaders = { 'x-example': 'example-value' }; }],
    ['代理', p => { p.proxy = 'http://proxy.example:8080'; }],
    ['SDK头策略', p => { p.stripStainless = false; }],
  ];
  const args = { providerId: 'default', model: 'example-text-model', apiType: 'chat', items: ['connectivity', 'nonStream', 'stream'] };
  for (const [name, change] of changes) await t.test(name, async t => {
    const { invoke } = fixture(t);
    await plan(invoke);
    const config = plain((await invoke('ui.getState')).config);
    change(config.providers[0]);
    await invoke('ui.saveConfig', config);
    await assert.rejects(invoke('ui.probePlan', args), /请先读取模型列表/);
    await invoke('ui.probeModels', { providerId: 'default', refresh: true });
    assert.match((await invoke('ui.probePlan', args)).planId, /^[a-f0-9]{64}$/);
  });
  const { invoke } = fixture(t);
  await plan(invoke);
  const config = plain((await invoke('ui.getState')).config);
  config.providers[0].name = '示例名称变更';
  config.providers[0].autoCompact = false;
  config.providers[0].rewriteBody = true;
  config.providers[0].apiType = 'responses';
  config.providers[1].upstream = 'https://other-changed.example/v1';
  await invoke('ui.saveConfig', config);
  assert.match((await invoke('ui.probePlan', args)).planId, /^[a-f0-9]{64}$/);
});

test('模型目录TTL精确失效，缓存命中不延寿，单密钥允许无目录规划', async t => {
  const clock = fakeClock();
  const { invoke } = fixture(t, bridgeScript(), clock);
  const args = { providerId: 'default', model: 'example-text-model', apiType: 'chat', items: ['connectivity', 'nonStream', 'stream'] };
  await plan(invoke);
  clock.tick(299999);
  await invoke('ui.probeModels', { providerId: 'default', refresh: false });
  assert.ok((await invoke('ui.probePlan', args)).planId);
  clock.tick(1);
  await assert.rejects(invoke('ui.probePlan', args), /请先读取模型列表/);
  await invoke('ui.probeModels', { providerId: 'default', refresh: false });
  assert.ok((await invoke('ui.probePlan', args)).planId);
  clock.tick(300000);
  await assert.rejects(invoke('ui.probePlan', args), /请先读取模型列表/);
  const config = plain((await invoke('ui.getState')).config);
  config.providers[0].apiKeys.length = 1;
  await invoke('ui.saveConfig', config);
  assert.ok((await invoke('ui.probePlan', { ...args, model: 'example-not-in-catalog' })).planId);
});

test('计划到期前可完成，到期前未启动及执行跨期均失败并清理运行状态', async t => {
  const clock = fakeClock();
  const { invoke, controls } = fixture(t, bridgeScript(), clock);
  const first = await plan(invoke);
  clock.tick(299900);
  controls.delayNext('ui.probeRun', 99);
  const completed = invoke('ui.probeRun', { planId: first.planId, confirmed: true });
  clock.tick(99);
  assert.equal((await completed).results[0].status, 'passed');
  clock.tick(1);
  assert.equal(clock.pending, 0);
  const stale = await plan(invoke);
  clock.tick(300000);
  await assert.rejects(invoke('ui.probeRun', { planId: stale.planId, confirmed: true }), /计划已失效/);
  const expiring = await plan(invoke);
  clock.tick(299900);
  controls.delayNext('ui.probeRun', 200);
  const pending = invoke('ui.probeRun', { planId: expiring.planId, confirmed: true });
  const rejected = assert.rejects(pending, /探测已取消或过期/);
  clock.tick(99);
  assert.equal((await invoke('ui.probeCancel', { planId: 'f'.repeat(64) })).cancelled, false);
  clock.tick(1);
  await rejected;
  assert.equal(clock.pending, 0);
  assert.equal((await invoke('ui.probeCancel', { planId: expiring.planId })).cancelled, false);
  const exact = await plan(invoke);
  clock.tick(299900);
  controls.delayNext('ui.probeRun', 100);
  const atDeadline = assert.rejects(invoke('ui.probeRun', { planId: exact.planId, confirmed: true }), /探测已取消或过期/);
  clock.tick(100);
  await atDeadline;
  assert.equal(clock.pending, 0);
  const delayedLoop = await plan(invoke);
  controls.delayNext('ui.probeRun', 10);
  const late = invoke('ui.probeRun', { planId: delayedLoop.planId, confirmed: true });
  const lateRejected = assert.rejects(late, /探测已取消或过期/);
  clock.jump(300000);
  clock.tick(0);
  await lateRejected;
  assert.equal(clock.pending, 0);
});

test('控制契约的一次性错误与延迟、剪贴板及浮层交互', async t => {
  const { invoke, window, controls } = fixture(t);
  controls.failNext('ui.saveConfig', '示例保存错误');
  controls.delayNext('ui.saveConfig', 0);
  await assert.rejects(invoke('ui.saveConfig', {}), /示例保存错误/);
  assert.equal((await invoke('ui.saveConfig', {})).ok, true);
  assert.throws(() => controls.delayNext('ui.getState', -1), /延迟/);
  controls.delayNext('ui.getState', 0);
  let settled = false;
  const delayed = invoke('ui.getState').then(() => { settled = true; });
  await flush();
  assert.equal(settled, false);
  await delayed;
  assert.equal(settled, true);
  await window.aicode.clipboard.write('example-copy');
  assert.equal(controls.copied, 'example-copy');
  await window.aicode.call('host.clipboard.write', { text: 'example-host-copy' });
  assert.equal(controls.copied, 'example-host-copy');
  assert.equal((await invoke('ui.overlay.toggle')).overlayActive, true);
  assert.equal((await invoke('ui.overlay.toggle')).overlayActive, false);
  await window.aicode.overlay.create({ visibilityPolicy: 'foreground' });
  await window.aicode.overlay.resize(320, 260, { animate: false });
  await window.aicode.overlay.setDragRegion({ left: 0, top: 0, width: 276, height: 36 });
  assert.equal((await window.aicode.overlay.self()).width, 320);
  assert.equal(window.overlayResizes.length, 1);
  assert.equal(window.dragRegions.length, 1);
  await window.aicode.overlay.close();
  await window.aicode.overlay.postMessage({ type: 'ready' });
  assert.equal(controls.getState().overlayActive, true);
  const messages = [];
  const off = window.aicode.overlay.onMessage(message => messages.push(message));
  controls.emitOverlay({ type: 'click' });
  off();
  controls.emitOverlay({ type: 'click' });
  assert.equal(messages.length, 1);
});

function pageDom(markup = html) {
  class Element {
    constructor(tag = 'div', attrs = '') {
      this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.attributes = {};
      this.value = ''; this.textContent = ''; this.className = ''; this.hidden = /\bhidden\b/.test(attrs);
      this.style = { setProperty(name, value) { this[name] = String(value); }, removeProperty(name) { delete this[name]; } };
      this.checked = /\bchecked\b/.test(attrs); this.disabled = /\bdisabled\b/.test(attrs);
      for (const [, key, value] of attrs.matchAll(/([\w-]+)="([^"]*)"/g)) {
        this.attributes[key] = value;
        if (key.startsWith('data-')) this.dataset[key.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
        else if (key === 'class') this.className = value;
        else this[key] = value;
      }
      this.classList = { add() {}, remove() {}, toggle() {}, contains: name => this.className.split(/\s+/).includes(name) };
    }
    get value() { return this._value || ''; }
    set value(value) { this._value = String(value ?? ''); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    setAttribute(key, value) { this.attributes[key] = String(value); }
    getAttribute(key) { return this.attributes[key] ?? null; }
    removeAttribute(key) { delete this.attributes[key]; }
    toggleAttribute(key, force) {
      const enabled = force === undefined ? !Object.hasOwn(this.attributes, key) : Boolean(force);
      if (enabled) this.setAttribute(key, '');
      else this.removeAttribute(key);
      return enabled;
    }
    checkValidity() { return true; }
    reportValidity() {}
    setCustomValidity() {}
    focus() {}
    closest(selector) { return selector === 'details' ? { open: true } : null; }
    addEventListener() {}
    querySelectorAll(selector) {
      const descendants = this.children.flatMap(child => child instanceof Element ? [child, ...child.querySelectorAll('*')] : []);
      return selector === 'input[data-id]' ? descendants.filter(item => item.tagName === 'INPUT' && item.dataset.id) : descendants;
    }
    getBoundingClientRect() { return { height: 72 }; }
  }
  const all = [...markup.matchAll(/<([a-z][\w-]*)\b([^>]*)>/g)].map(([, tag, attrs]) => new Element(tag, attrs));
  const ids = new Map(all.filter(el => el.id).map(el => [el.id, el]));
  const groups = new Map([...markup.matchAll(/<div class="segmented"[^>]*data-field="([^"]+)"[^>]*>([\s\S]*?)<\/div>/g)].map(([, field, body]) => {
    const group = new Element();
    group.children = [...body.matchAll(/<button\b([^>]*)>/g)].map(([, attrs]) => new Element('button', attrs));
    return [field, group];
  }));
  const listeners = {};
  const document = {
    documentElement: { style: { setProperty() {} } },
    getElementById: id => ids.get(id) || null,
    createElement: tag => new Element(tag),
    createElementNS: (_namespace, tag) => new Element(tag),
    createTextNode: text => String(text),
    body: new Element('body'),
    addEventListener(name, callback) { (listeners[name] ||= []).push(callback); },
    dispatchEvent(event) { for (const callback of listeners[event.type] || []) callback(event); return true; },
    querySelector(selector) {
      if (selector === '#overviewPage .runtime-panel') return all.find(el => el.className.split(/\s+/).includes('runtime-panel')) || null;
      const attribute = /^\[([\w-]+)="([^"]+)"\]$/.exec(selector);
      if (attribute) return all.find(el => el.getAttribute(attribute[1]) === attribute[2]) || null;
      const group = groups.get(/data-field="([^"]+)"/.exec(selector)?.[1]);
      if (!selector.includes('button')) return group;
      return group?.children.find(button => button.getAttribute('aria-checked') === 'true');
    },
    querySelectorAll(selector) {
      if (selector === '[data-probe-item]:checked') return all.filter(el => el.dataset.probeItem && el.checked);
      if (selector.startsWith('#providersPage button')) return [...ids.values()].filter(el => ['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName));
      const field = selector.match(/\[data-([\w-]+)\]/)?.[1];
      if (!field) return [];
      const key = field.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
      return all.filter(el => Object.hasOwn(el.dataset, key));
    },
  };
  return { document, ids };
}

test('真实配置页脚本完成读取→规划→确认→结果/取消，并覆盖保存错误和状态推送', async t => {
  const { context, window, controls } = fixture(t);
  const { document, ids } = pageDom();
  context.document = document;
  context.aicode = window.aicode;
  context.ResizeObserver = class { observe() {} };
  for (const [, script] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) if (script.trim()) vm.runInContext(script, context);
  await flush();
  assert.equal(ids.get('runState').textContent, '运行中', ids.get('loadErrorMessage').textContent);
  assert.equal(ids.get('compactKeepTail'), undefined, '设置页已移除历史折叠入口');
  assert.equal(ids.get('nativeCompactInterval').value, '90');
  assert.equal(ids.get('providerNativeCompact').dataset.providerToggle, 'autoCompact');
  assert.deepEqual([...html.matchAll(/<button\b[^>]*\bdata-page="([^"]+)"/g)].map(match => match[1]), ['overview', 'providers', 'diagnostics', 'settings']);
  await ids.get('refreshModels').onclick();
  assert.match(ids.get('modelStatus').textContent, /已读取 3 个模型；点选本次待测模型/);
  ids.get('testModel').value = 'example-text-model';
  await ids.get('test').onclick();
  assert.equal(ids.get('probePlan').hidden, false);
  assert.equal(ids.get('probeRun').disabled, true);
  ids.get('probeConfirm').checked = true;
  ids.get('probeConfirm').onchange();
  assert.equal(ids.get('probeRun').disabled, false);
  controls.delayNext('ui.probeRun', 0);
  await ids.get('probeRun').onclick();
  assert.equal(ids.get('probeResults').hidden, false);
  assert.match(ids.get('probeResultList').children[0].textContent, /3 项通过.*4 项未检测/);
  await ids.get('test').onclick();
  ids.get('probeConfirm').checked = true;
  controls.delayNext('ui.probeRun', 300000);
  const run = ids.get('probeRun').onclick();
  assert.equal(ids.get('probeCancel').hidden, false);
  await ids.get('probeCancel').onclick();
  await run;
  assert.equal(ids.get('probeCancel').hidden, true);
  assert.equal(ids.get('probeRun').disabled, true);
  assert.equal(ids.get('save').disabled, false);
  controls.failNext('ui.saveConfig', '示例保存失败');
  assert.equal(await vm.runInContext('save()', context), false);
  assert.match(ids.get('toast').textContent, /保存失败，修改仍保留。请检查连接与设置后重试/);
  assert.equal(await vm.runInContext('save()', context), true);
  controls.pushStatus({ stats: { requests: 999 } });
  assert.equal(ids.get('requests').textContent, '999');
  await ids.get('copyRuntimeAddress').onclick();
  assert.equal(controls.copied, 'http://127.0.0.1:8788/v1');
});

test('真实浮层脚本可收起展开、读取同会话状态并接收统计推送', async t => {
  const { context, window, controls } = fixture(t);
  const markup = fs.readFileSync(path.join(pages, 'overlay.html'), 'utf8');
  const { document, ids } = pageDom(markup);
  const storage = new Map();
  context.document = document;
  context.aicode = window.aicode;
  context.localStorage = { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) };
  for (const [, script] of markup.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) if (script.trim()) vm.runInContext(script, context);
  await flush();
  assert.equal(controls.getState().overlayActive, true);
  assert.equal(ids.get('collapsed').hidden, false);
  await ids.get('collapsed').onclick();
  await flush();
  assert.equal(ids.get('shell').hidden, false);
  assert.equal((await window.aicode.overlay.self()).width, 320);
  assert.equal(ids.get('sessionTitle').textContent, '示例会话');
  assert.doesNotMatch(ids.get('compactionDetail').textContent, /preview-example-session/);
  assert.equal(ids.get('roundCount').textContent, '24');
  assert.match(ids.get('roundLimit').textContent, /90 条/);
  assert.equal(ids.get('compactionState').textContent, '自动压缩已开启');
  assert.match(ids.get('compactionDetail').textContent, /成功任务 7 \/ 8/);
  controls.pushStatus({ stats: { requests: 321, forwarded: 320, upstreamErrors: 1 } });
  assert.equal(ids.get('requests').textContent, 321);
  assert.match(ids.get('ratio').textContent, /320 转发 · 1 错误/);
  await ids.get('collapse').onclick();
  assert.equal(ids.get('shell').hidden, true);
  assert.equal((await window.aicode.overlay.self()).width, 48);
});
