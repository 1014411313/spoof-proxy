'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../pages/config.html'), 'utf8');
const source = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].map(match => match[1]).join('\n');

function functionBody(name, next) {
  const start = source.indexOf(`function ${name}(`);
  const end = source.indexOf(next, start);
  assert.ok(start >= 0 && end > start, `缺少 ${name}`);
  return source.slice(start, end);
}

class Classes {
  constructor() { this.values = new Set(); }
  add(value) { this.values.add(value); }
  remove(value) { this.values.delete(value); }
  contains(value) { return this.values.has(value); }
}
class Element {
  constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.attributes = {}; this.style = {}; this.classList = new Classes(); this._text = ''; this.disabled = false; this.value = ''; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; this._text = ''; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  focus() { this.focused = true; }
  get textContent() { return this._text + this.children.map(node => typeof node === 'object' ? node.textContent : String(node)).join(''); }
  set textContent(value) { this._text = String(value ?? ''); this.children = []; }
}

test('生产模型页与附件片段 ID 顺序一致，旧目录/历史/演示数据全部移除', () => {
  const ids = text => [...text.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  const fragmentIds = ['screen-models', 'refreshModels', 'modelProviderRail', 'modelSearch', 'modelStatus', 'testProvider', 'modelCount', 'modelList', 'modelOpenProbe', 'probeOverlay', 'probeTitle', 'probeClose', 'testModel', 'probeApi', 'probePlan', 'probeSummary', 'probeProgress', 'probeBar', 'probeConfirmRow', 'probeConfirm', 'probeResults', 'probeResultList', 'test', 'probeRun', 'probeCancel'];
  const productionIds = ids(html).filter(id => fragmentIds.includes(id));
  assert.deepEqual(productionIds, fragmentIds);
  assert.match(html, /<section id="screen-models" class="page screen model-lab-screen" data-page-panel="diagnostics"/);
  assert.match(html, /<div class="probe-overlay" id="probeOverlay" aria-hidden="true"><div class="probe-dialog"/);
  assert.match(html, /class="probe-progress" id="probeProgress" hidden/);
  for (const stale of ['diagnosticsPage', 'modelDirectoryTitle', 'modelDirectoryActions', 'modelCatalogDetails', 'modelSelectedAction', 'modelSelectedName', 'modelProbeDisclosure', 'modelProbePanel', 'testModelPicker', 'modelBack']) {
    assert.doesNotMatch(html, new RegExp(`id="${stale}"`), stale);
  }
  const modelScreen = html.slice(html.indexOf('<section id="screen-models"'), html.indexOf('<section id="screen-telemetry"'));
  assert.doesNotMatch(modelScreen, /最近探测结果|演示|gpt-|api\.xingchi|\d+ ms/);
  assert.ok(modelScreen.indexOf('id="modelList"') < modelScreen.indexOf('id="modelOpenProbe"'));
});

test('模型列表严格使用动态上游模型，保留附件行结构且不伪造延迟', () => {
  const nodes = { modelList: new Element(), modelSearch: new Element('input'), modelCount: new Element(), testModel: new Element('select'), testProvider: new Element('select') };
  const provider = { id: 'dynamic-provider', name: '动态供应商' };
  nodes.testProvider.value = provider.id;
  const models = ['upstream-alpha', 'upstream-beta', 'upstream-gamma'];
  const context = vm.createContext({
    document: { createElement: tag => new Element(tag) },
    $: id => nodes[id], catalog: { models }, draft: { providers: [provider] }, renderSelectedModel() {},
  });
  vm.runInContext(functionBody('renderModelList', 'function showModelProbe'), context);
  context.renderModelList();
  assert.equal(nodes.modelList.children.length, models.length);
  assert.equal(nodes.modelCount.textContent, `${models.length} 个模型`);
  nodes.modelList.children.forEach((row, index) => {
    assert.equal(row.className, 'model-choice model-item reveal');
    assert.equal(row.children[0].className, 'model-status');
    assert.equal(row.children[1].className, 'model-name');
    assert.equal(row.children[1].children[0].textContent, models[index]);
    assert.match(row.children[1].children[1].textContent, new RegExp(provider.name));
    assert.equal(row.children[2].className, 'model-latency');
    assert.equal(row.children[2].textContent, '待检测');
    assert.equal(row.children[3].className, 'chev');
    assert.doesNotMatch(row.textContent, /\d+\s*(ms|s)/);
  });
  nodes.modelSearch.value = models[1];
  context.renderModelList();
  assert.equal(nodes.modelList.children.length, 1);
  assert.match(nodes.modelList.textContent, new RegExp(models[1]));
  nodes.modelSearch.value = 'no-such-upstream-model';
  context.renderModelList();
  assert.equal(nodes.modelList.children[0].className, 'empty-state');
  assert.equal(nodes.modelList.textContent, '没有匹配的模型');
});

test('独立 probe overlay 可打开关闭，运行中不可关闭并恢复触发点焦点', () => {
  const nodes = { probeOverlay: new Element(), probeTitle: new Element('h2'), modelOpenProbe: new Element('button'), testModel: new Element('select') };
  nodes.testModel.value = 'selected-from-dynamic-catalog';
  const body = { classList: new Classes() };
  const opener = new Element('button');
  let cleared = 0;
  const context = vm.createContext({
    document: { activeElement: opener, body }, $: id => nodes[id], probeRunning: false,
    clearProbePlan() { cleared++; }, renderSelectedModel() {}, modelProbeOpener: null,
  });
  vm.runInContext(functionBody('showModelProbe', 'function renderModels'), context);
  context.showModelProbe(true);
  assert.equal(cleared, 1);
  assert.ok(nodes.probeOverlay.classList.contains('open'));
  assert.equal(nodes.probeOverlay.attributes['aria-hidden'], 'false');
  assert.ok(body.classList.contains('sheet-open'));
  assert.equal(nodes.probeTitle.focused, true);
  context.probeRunning = true;
  context.showModelProbe(false);
  assert.ok(nodes.probeOverlay.classList.contains('open'));
  context.probeRunning = false;
  context.showModelProbe(false);
  assert.ok(!nodes.probeOverlay.classList.contains('open'));
  assert.equal(nodes.probeOverlay.attributes['aria-hidden'], 'true');
  assert.ok(!body.classList.contains('sheet-open'));
  assert.equal(opener.focused, true);
});

test('首页真实导航绑定加载统计，连接与设置可达，旧签到路由不可达', () => {
  const labels = source.match(/^const viewLabels\s*=\s*\{[\s\S]*?\};/m)?.[0];
  const openPage = source.match(/^function openPage\([\s\S]*?^}/m)?.[0];
  const bind = source.split('\n').find(line => line.includes("document.querySelectorAll('[data-go]')"));
  assert.ok(labels && openPage && bind, '缺少页面标题、路由或首页跳转绑定');
  const buttons = ['telemetry', 'providers', 'settings', 'checkin'].map(go => ({ dataset: { go } }));
  const calls = [];
  const context = vm.createContext({
    saving: false, probeRunning: false, workspaceSheetKind: '', activePage: 'overview',
    document: { querySelectorAll(selector) { assert.equal(selector, '[data-go]'); return buttons; } },
    renderPage() { calls.push('render'); }, loadTelemetry() { calls.push('telemetry'); },
    closeWorkspaceSheet() {}, window: { scrollTo() {} }, $: () => ({ focus() {} }),
  });
  vm.runInContext([labels, openPage, bind].join('\n'), context);
  const [telemetry, providers, settings, obsolete] = buttons;
  telemetry.onclick();
  assert.equal(context.activePage, 'telemetry');
  assert.deepEqual(calls, ['render', 'telemetry']);
  providers.onclick();
  assert.equal(context.activePage, 'providers');
  settings.onclick();
  assert.equal(context.activePage, 'settings');
  obsolete.onclick();
  context.openPage('checkin');
  assert.equal(context.activePage, 'settings');
  assert.deepEqual(calls, ['render', 'telemetry', 'render', 'render']);
});
