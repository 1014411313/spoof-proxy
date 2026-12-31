'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../pages/config.html'), 'utf8');
const source = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].map(match => match[1]).join('\n');
const modelScreen = html.slice(html.indexOf('<section id="screen-models"'), html.indexOf('<section id="screen-telemetry"'));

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
  constructor(tag = 'div', id = '') {
    this.tagName = tag.toUpperCase(); this.id = id; this.children = []; this.dataset = {};
    this.attributes = {}; this.style = {}; this.classList = new Classes(); this.className = '';
    this._text = ''; this.disabled = false; this.hidden = false; this.value = ''; this.checked = false;
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; this._text = ''; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  dispatchEvent(event) { if (event.type === 'change') this.onchange?.(event); }
  focus() { this.focused = true; }
  get textContent() { return this._text + this.children.map(node => typeof node === 'object' ? node.textContent : String(node)).join(''); }
  set textContent(value) { this._text = String(value ?? ''); this.children = []; }
}

function probeControllerSource() {
  const start = source.indexOf('function clearProbePlan()');
  const lockEnd = source.indexOf('function selectedProbeItems()', start);
  const itemsEnd = source.indexOf('function renderProbeModelPicker()', lockEnd);
  const flowStart = source.indexOf('function addSummary(', itemsEnd);
  const end = source.indexOf('\n\nconst bottomBar', flowStart);
  assert.ok(start >= 0 && lockEnd > start && itemsEnd > lockEnd && flowStart > itemsEnd && end > flowStart);
  return source.slice(start, lockEnd) + source.slice(lockEnd, itemsEnd) + source.slice(flowStart, end);
}

function makeProbe(options = {}) {
  const ids = [
    'testProvider', 'testModel', 'test', 'modelStatus', 'probePlan', 'probeSummary',
    'probeConfirm', 'probeConfirmRow', 'probeProgress', 'probeRun', 'probeCancel',
    'probeResults', 'probeResultList', 'modelLatestResults', 'modelLatestResultList',
  ];
  const nodes = Object.fromEntries(ids.map(id => [id, new Element(id === 'probeConfirm' ? 'input' : 'div', id)]));
  nodes.testProvider.value = 'dynamic-provider';
  nodes.testModel.value = 'upstream-model';
  const items = ['connectivity', 'nonStream', 'stream'].map(id => {
    const input = new Element('input'); input.dataset.probeItem = id; input.checked = true; return input;
  });
  const controls = [...Object.values(nodes), ...items];
  const calls = [];
  let releaseRun;
  const gate = options.deferRun ? new Promise(resolve => { releaseRun = resolve; }) : null;
  const context = vm.createContext({
    URL,
    document: {
      createElement: tag => new Element(tag),
      querySelectorAll(selector) {
        if (selector === 'button,input,select,textarea') return controls;
        if (selector === '[data-probe-item]:checked') return items.filter(input => input.checked);
        throw new Error(`未知选择器 ${selector}`);
      },
    },
    $: id => nodes[id], latestProbeSnapshot: null,
    draft: { providers: [{ id: 'dynamic-provider', name: '动态供应商' }] },
    state: { loading: false }, saving: false, serviceBusy: false, loadFailed: false, dirty: false,
    probeRunning: false, probeCancelled: false, runningPlanId: '', planId: '', probePlanRevision: 0,
    segmentedValue: () => 'responses', renderProbeModelPicker() {}, renderModels() {}, renderStatus() {},
    aicode: {
      async invoke(handler, payload) {
        calls.push({ handler, payload });
        if (handler === 'ui.probePlan') return {
          planId: 'real-plan', summary: {
            targetHost: options.targetHost || 'upstream.invalid:9443',
            endpointPath: options.endpointPath || '/v1/responses', requestCount: payload.items.length,
          },
        };
        if (handler === 'ui.probeRun') {
          if (gate) await gate;
          if (options.runError) throw new Error('run failed');
          return options.result || { status: 'completed', results: [{ id: 'connectivity', status: 'passed', kind: 'ok' }] };
        }
        if (handler === 'ui.probeCancel') {
          if (options.cancelError) throw new Error('cancel failed');
          return options.cancelResult || { status: 'cancelled', cancelled: true };
        }
        throw new Error(`非预期调用 ${handler}`);
      },
    },
  });
  vm.runInContext(probeControllerSource(), context);
  return { context, nodes, calls, releaseRun: () => releaseRun?.() };
}

async function prepare(nodes) {
  await nodes.test.onclick();
  nodes.probeConfirm.checked = true;
  nodes.probeConfirm.onchange();
}

test('严格附件目录顺序，动态数据与主屏/overlay结果ID独立且无演示内容', () => {
  for (const id of ['refreshModels', 'modelProviderRail', 'modelSearch', 'modelStatus', 'modelList', 'modelOpenProbe', 'modelLatestResults', 'modelLatestResultList']) {
    assert.equal((html.match(new RegExp(`\\bid="${id}"`, 'g')) || []).length, 1, `${id} 必须唯一`);
  }
  for (const id of ['probeResults', 'probeResultList']) assert.equal((html.match(new RegExp(`\\bid="${id}"`, 'g')) || []).length, 1);
  const order = ['modelProviderRail', 'modelSearch', 'modelList', 'modelOpenProbe', 'modelLatestResults'];
  assert.deepEqual(order.map(id => modelScreen.indexOf(`id="${id}"`)), order.map(id => modelScreen.indexOf(`id="${id}"`)).sort((a, b) => a - b));
  assert.match(modelScreen, /本次会话尚无检测结果。/);
  assert.doesNotMatch(modelScreen, /gpt-|qwen|api\.xingchi|演示目录|\d+ ms/);
  assert.match(functionBody('renderModelProviders', 'function renderProviderFeatureButtons'), /draft\.providers/);
  assert.match(functionBody('loadModels', 'function collectProvider'), /aicode\.invoke\('ui\.probeModels'/);
  assert.match(functionBody('renderModelList', 'function showModelProbe'), /modelSearch/);
});

test('模型行点击只select与toast，配置按钮才打开overlay', () => {
  const nodes = { modelList: new Element(), modelSearch: new Element('input'), modelCount: new Element(), testModel: new Element('select'), testProvider: new Element('select') };
  nodes.testProvider.value = 'p-dynamic';
  const selected = [], toasts = [];
  let opens = 0;
  const context = vm.createContext({
    document: { createElement: tag => new Element(tag) }, Event: class { constructor(type) { this.type = type; } },
    $: id => nodes[id], catalog: { models: ['real-alpha', 'real-beta'] }, draft: { providers: [{ id: 'p-dynamic', name: '动态来源' }] },
    renderSelectedModel() {}, toast: text => toasts.push(text), showModelProbe: () => { opens++; },
  });
  vm.runInContext(functionBody('renderModelList', 'function showModelProbe'), context);
  nodes.testModel.onchange = () => selected.push(nodes.testModel.value);
  context.renderModelList();
  assert.equal(nodes.modelList.children.length, 2);
  nodes.modelList.children[1].onclick();
  assert.deepEqual(selected, ['real-beta']);
  assert.deepEqual(toasts, ['已选待测模型：real-beta']);
  assert.equal(opens, 0, '行点击不得开弹层');
  assert.match(source, /\$\('modelOpenProbe'\)\.onclick=\(\)=>showModelProbe\(true\)/);
});

test('主屏独立最近结果有空态，真实完成后与overlay各自渲染同一结果', async () => {
  const { context, nodes, calls } = makeProbe();
  context.renderLatestProbeResult();
  assert.equal(nodes.modelLatestResults.dataset.state, 'empty');
  assert.match(nodes.modelLatestResultList.textContent, /尚无检测结果/);
  await nodes.test.onclick();
  assert.deepEqual(calls.map(call => call.handler), ['ui.probePlan']);
  await nodes.probeRun.onclick();
  assert.equal(calls.some(call => call.handler === 'ui.probeRun'), false, '未确认不得运行');
  nodes.probeConfirm.checked = true;
  nodes.probeConfirm.onchange();
  await nodes.probeRun.onclick();
  assert.deepEqual(calls.map(call => call.handler), ['ui.probePlan', 'ui.probeRun']);
  assert.equal(nodes.probeResults.dataset.state, 'ready');
  assert.equal(nodes.modelLatestResults.dataset.state, 'ready');
  assert.match(nodes.probeResultList.textContent, /1 项通过/);
  assert.match(nodes.modelLatestResultList.textContent, /1 项通过/);
  assert.notEqual(nodes.probeResultList.children[0], nodes.modelLatestResultList.children[0]);
  context.clearProbePlan();
  assert.equal(nodes.modelLatestResults.dataset.state, 'ready', '清overlay计划不得清主屏最近结果');
});

test('取消使用同plan，主屏与overlay均不将未完成项判失败且无loading', async () => {
  const result = { status: 'cancelled', cancelled: true, results: [
    { id: 'connectivity', status: 'passed', kind: 'ok' },
    { id: 'stream', status: 'failed', kind: 'incomplete_stream' },
    { id: 'nonStream', status: 'undetermined', kind: 'abort_error' },
  ] };
  const { context, nodes, calls, releaseRun } = makeProbe({ result, deferRun: true });
  await prepare(nodes);
  const running = nodes.probeRun.onclick();
  await new Promise(resolve => setImmediate(resolve));
  await nodes.probeCancel.onclick();
  assert.equal(calls[2].handler, 'ui.probeCancel');
  assert.deepEqual({ ...calls[2].payload }, { planId: 'real-plan' });
  releaseRun(); await running;
  for (const panel of [nodes.probeResults, nodes.modelLatestResults]) assert.equal(panel.dataset.state, 'cancelled');
  for (const box of [nodes.probeResultList, nodes.modelLatestResultList]) {
    assert.match(box.textContent, /结果未完整确认/);
    assert.doesNotMatch(box.children[0].textContent, /项未通过/);
  }
  assert.equal(vm.runInContext('probeRunning', context), false);
  assert.notEqual(nodes.probePlan.dataset.state, 'loading');
  assert.equal(nodes.probeProgress.hidden, true);
  assert.equal(nodes.probeCancel.hidden, true);
});

test('run异常和取消请求异常都显示真实终态，不残留loading或运行锁', async () => {
  for (const options of [{ runError: true }, { runError: true, deferRun: true, cancelError: true }]) {
    const { context, nodes, releaseRun } = makeProbe(options);
    await prepare(nodes);
    const running = nodes.probeRun.onclick();
    if (options.deferRun) {
      await new Promise(resolve => setImmediate(resolve));
      await nodes.probeCancel.onclick();
      assert.match(nodes.modelStatus.textContent, /取消未确认；检测可能仍在运行/);
      releaseRun();
    }
    await running;
    assert.equal(vm.runInContext('probeRunning', context), false);
    assert.notEqual(nodes.probePlan.dataset.state, 'loading');
    assert.notEqual(nodes.probeResults.dataset.state, 'loading');
    assert.notEqual(nodes.modelLatestResults.dataset.state, 'loading');
    assert.equal(nodes.probeResults.hidden, false);
    assert.equal(nodes.probeProgress.hidden, true);
    assert.equal(nodes.probeCancel.hidden, true);
    assert.equal(nodes.probeRun.disabled, true);
  }
});

test('目标与端点安全字段仍拒绝凭据查询控制字符和路径穿越', async () => {
  const secret = 'never-render-this';
  const { nodes } = makeProbe({ targetHost: `user:${secret}@host.invalid/`, endpointPath: `/v1/../secret?token=${secret}` });
  await nodes.test.onclick();
  assert.match(nodes.probeSummary.textContent, /目标主机未知/);
  assert.match(nodes.probeSummary.textContent, /调用端点未知/);
  assert.doesNotMatch(nodes.probeSummary.textContent, new RegExp(secret));
  const { nodes: controls } = makeProbe({ endpointPath: '/v1/\u0000responses' });
  await controls.test.onclick();
  assert.match(controls.probeSummary.textContent, /调用端点未知/);
});
