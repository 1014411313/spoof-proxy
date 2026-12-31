'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../pages/config.html'), 'utf8');
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)]
  .map((match) => match[1])
  .filter((script) => script.trim());
const source = scripts.join('\n');

function productionProbeController() {
  const lockStart = source.indexOf('function clearProbePlan()');
  const lockEnd = source.indexOf('function selectedProbeItems()', lockStart);
  const itemsEnd = source.indexOf('function renderProbeModelPicker()', lockEnd);
  const flowStart = source.indexOf('function addSummary(', itemsEnd);
  const flowEnd = source.indexOf('\n\nconst bottomBar', flowStart);
  assert.ok(lockStart >= 0 && lockEnd > lockStart && itemsEnd > lockEnd && flowStart > itemsEnd && flowEnd > flowStart, '缺少完整的生产探针控制器');
  return source.slice(lockStart, lockEnd) + source.slice(lockEnd, itemsEnd) + source.slice(flowStart, flowEnd);
}

class FakeElement {
  constructor(tag = 'div', id = '') {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.className = '';
    this._text = '';
  }

  append(...nodes) {
    for (const node of nodes) this.children.push(typeof node === 'object' ? node : String(node));
  }

  replaceChildren(...nodes) {
    this.children = [];
    this._text = '';
    this.append(...nodes);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  get textContent() {
    return this._text + this.children.map((node) => typeof node === 'object' ? node.textContent : node).join('');
  }

  set textContent(value) {
    this._text = String(value ?? '');
    this.children = [];
  }
}

function makeController(options = {}) {
  const scenario = {
    providerId: options.providerId || 'provider-from-sheet',
    providerName: options.providerName || '当前 Sheet 供应商',
    model: options.model || 'model-returned-by-upstream',
    targetHost: options.targetHost || 'dynamic-gateway.invalid:9443',
    endpointPath: options.endpointPath || '/dynamic/v1/responses',
    apiType: options.apiType || 'responses',
    planId: options.planId || 'plan-issued-by-preview-stub',
    result: options.result || { status: 'completed', results: [] },
  };
  const ids = [
    'testProvider', 'testModel', 'test', 'modelStatus', 'probePlan', 'probeSummary',
    'probeConfirm', 'probeConfirmRow', 'probeProgress', 'probeRun', 'probeCancel', 'probeResults', 'probeResultList',
  ];
  const nodes = Object.fromEntries(ids.map((id) => [id, new FakeElement(id === 'probeConfirm' ? 'input' : 'div', id)]));
  nodes.testProvider.value = scenario.providerId;
  nodes.testModel.value = scenario.model;
  nodes.probePlan.hidden = true;
  nodes.probeResults.hidden = true;
  nodes.probeCancel.hidden = true;
  nodes.probeRun.disabled = true;
  const baseItems = ['connectivity', 'nonStream', 'stream'].map((id) => {
    const input = new FakeElement('input');
    input.dataset.probeItem = id;
    input.checked = true;
    input.disabled = true;
    return input;
  });
  const controls = [...Object.values(nodes), ...baseItems];
  const document = {
    createElement: (tag) => new FakeElement(tag),
    querySelectorAll(selector) {
      if (selector === 'button,input,select,textarea') return controls;
      if (selector === '[data-probe-item]:checked') return baseItems.filter((input) => input.checked);
      throw new Error(`测试桩不支持选择器：${selector}`);
    },
  };
  const calls = [];
  let releaseRun;
  const runGate = options.deferRun ? new Promise((resolve) => { releaseRun = resolve; }) : null;
  const context = vm.createContext({
    URL,
    document,
    $: (id) => nodes[id],
    draft: { providers: [{ id: scenario.providerId, name: scenario.providerName }] },
    state: { loading: false },
    saving: false,
    serviceBusy: false,
    loadFailed: false,
    dirty: false,
    probeRunning: false,
    probeCancelled: false,
    runningPlanId: '',
    planId: '',
    probePlanRevision: 0,
    segmentedValue: () => scenario.apiType,
    renderProbeModelPicker() {},
    renderModels() {},
    renderStatus() {},
    aicode: {
      async invoke(handler, payload) {
        calls.push({ handler, payload: JSON.parse(JSON.stringify(payload)) });
        if (handler === 'ui.probePlan') {
          return {
            planId: scenario.planId,
            summary: {
              targetHost: scenario.targetHost,
              endpointPath: scenario.endpointPath,
              requestCount: payload.items.length,
            },
          };
        }
        if (handler === 'ui.probeRun') {
          if (runGate) await runGate;
          return typeof scenario.result === 'function' ? scenario.result() : scenario.result;
        }
        if (handler === 'ui.probeCancel') return { status: 'cancelled', cancelled: true };
        throw new Error(`非预期调用：${handler}`);
      },
    },
  });
  vm.runInContext(productionProbeController(), context);
  return { context, nodes, calls, scenario, baseItems, releaseRun: () => releaseRun?.() };
}

function visibleEmptyState(nodes) {
  return !nodes.probeResults.hidden && /没有可显示的检测结果|暂无检测/.test(nodes.probeResultList.textContent);
}

test('模型检测 Sheet 在无历史时显示结果空态，而不是隐藏并留下空白', () => {
  const { context, nodes } = makeController();
  context.clearProbePlan();
  assert.equal(nodes.probePlan.hidden, false);
  assert.equal(nodes.probeResults.dataset.state, 'empty');
  assert.ok(visibleEmptyState(nodes), '#probeResults 应可见，且 #probeResultList 应包含无历史说明');
});

test('真实生产处理器完成 plan→confirm→run，基础三项与动态目标摘要来自预览桩', async () => {
  const result = {
    status: 'completed',
    results: [
      { id: 'connectivity', status: 'passed', kind: 'ok' },
      { id: 'nonStream', status: 'undetermined', kind: 'empty_content' },
      { id: 'stream', status: 'not_tested' },
    ],
  };
  const { nodes, calls, scenario } = makeController({ result });

  assert.equal(calls.length, 0);
  assert.equal(nodes.probeRun.disabled, true);
  await nodes.test.onclick();
  assert.deepEqual(calls.map((call) => call.handler), ['ui.probePlan']);
  assert.deepEqual(calls[0].payload, {
    providerId: scenario.providerId,
    model: scenario.model,
    apiType: scenario.apiType,
    items: ['connectivity', 'nonStream', 'stream'],
  });
  assert.equal(nodes.probePlan.hidden, false);
  assert.equal(nodes.probePlan.dataset.state, 'ready');
  assert.match(nodes.probeSummary.textContent, new RegExp(scenario.targetHost.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(nodes.probeSummary.textContent, new RegExp(scenario.endpointPath));
  assert.match(nodes.probeSummary.textContent, /请求总数: 3 次/);
  assert.match(nodes.probeSummary.textContent, new RegExp(scenario.model));
  assert.equal(nodes.probeConfirm.checked, false);
  assert.equal(nodes.probeRun.disabled, true);

  await nodes.probeRun.onclick();
  assert.deepEqual(calls.map((call) => call.handler), ['ui.probePlan'], '未确认不得运行');
  nodes.probeConfirm.checked = true;
  nodes.probeConfirm.onchange();
  assert.equal(nodes.probeRun.disabled, false);
  await nodes.probeRun.onclick();
  assert.deepEqual(calls.map((call) => call.handler), ['ui.probePlan', 'ui.probeRun']);
  assert.deepEqual(calls[1].payload, { planId: scenario.planId, confirmed: true });
  assert.equal(nodes.probeResults.hidden, false);
  assert.equal(nodes.probeResults.dataset.state, 'ready');
  assert.equal(nodes.probeResultList.children[0].textContent, '结果：1 项通过，0 项未通过，1 项结果不确定，1 项未检测。');
  assert.equal(nodes.modelStatus.textContent, '检测已完成。');
  assert.equal(nodes.probeCancel.hidden, true);
  assert.equal(nodes.probeConfirm.checked, false);
});

test('运行中取消使用同一计划，取消后未完成项不计失败且最终清理运行状态', async () => {
  const result = {
    status: 'cancelled',
    cancelled: true,
    results: [
      { id: 'connectivity', status: 'passed', kind: 'ok' },
      { id: 'stream', status: 'failed', kind: 'incomplete_stream' },
      { id: 'nonStream', status: 'undetermined', kind: 'abort_error' },
    ],
  };
  const { context, nodes, calls, scenario, releaseRun } = makeController({ result, deferRun: true });
  await nodes.test.onclick();
  nodes.probeConfirm.checked = true;
  nodes.probeConfirm.onchange();
  const running = nodes.probeRun.onclick();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(vm.runInContext('probeRunning', context), true);
  assert.equal(nodes.probeCancel.hidden, false);
  assert.equal(nodes.probeRun.hidden, true, '运行中只保留取消按钮，不保留开始按钮');
  assert.equal(nodes.probePlan.dataset.state, 'loading');
  assert.equal(nodes.probeResults.hidden, true);
  await nodes.probeCancel.onclick();
  assert.deepEqual(calls.map((call) => call.handler), ['ui.probePlan', 'ui.probeRun', 'ui.probeCancel']);
  assert.deepEqual(calls[2].payload, { planId: scenario.planId });
  assert.equal(nodes.modelStatus.textContent, '已请求取消，正在等待当前检测结束。未完成项不计失败。');
  assert.equal(vm.runInContext('probeCancelled', context), true);

  releaseRun();
  await running;
  assert.equal(nodes.probeResults.hidden, false);
  assert.equal(nodes.probeResults.dataset.state, 'cancelled');
  assert.match(nodes.probeResultList.children[0].textContent, /1 项确认通过/);
  assert.match(nodes.probeResultList.children[0].textContent, /2 项结果未完整确认/);
  assert.doesNotMatch(nodes.probeResultList.children[0].textContent, /项未通过/);
  assert.ok(nodes.probeResultList.children.some((node) => node.dataset?.state === 'cancelled'));
  assert.match(nodes.modelStatus.textContent, /未完整结果不计为失败/);
  assert.equal(vm.runInContext('probeRunning', context), false);
  assert.equal(vm.runInContext('runningPlanId', context), '');
  assert.equal(nodes.probeCancel.hidden, true);
  assert.equal(nodes.probeRun.disabled, true);
});

test('取消被接受但运行请求异常结束时仍显示取消空态，不残留加载状态', async () => {
  const result = () => { throw new Error('preview abort after accepted cancellation'); };
  const { nodes, releaseRun } = makeController({ result, deferRun: true });
  await nodes.test.onclick();
  nodes.probeConfirm.checked = true;
  nodes.probeConfirm.onchange();
  const running = nodes.probeRun.onclick();
  await new Promise((resolve) => setImmediate(resolve));
  await nodes.probeCancel.onclick();
  releaseRun();
  await running;
  assert.equal(nodes.probePlan.dataset.state, 'cancelled');
  assert.equal(nodes.probeResults.dataset.state, 'cancelled');
  assert.equal(nodes.probeResults.hidden, false);
  assert.match(nodes.probeResultList.textContent, /取消前没有完整结果/);
  assert.match(nodes.modelStatus.textContent, /未完成项不计为失败/);
  assert.doesNotMatch(nodes.modelStatus.textContent, /检测失败/);
});

test('目标脱敏拒绝凭据与查询，取消前零结果仍渲染可见空态', async () => {
  const secret = 'do-not-render-this-secret';
  const { nodes, scenario } = makeController({
    targetHost: `user:${secret}@dynamic-gateway.invalid/path?token=${secret}`,
    endpointPath: `/v1/responses?token=${secret}`,
    result: { status: 'cancelled', cancelled: true, results: [] },
  });
  await nodes.test.onclick();
  assert.match(nodes.probeSummary.textContent, /目标主机未知/);
  assert.match(nodes.probeSummary.textContent, /调用端点未知/);
  assert.doesNotMatch(nodes.probeSummary.textContent, new RegExp(secret));
  assert.ok(!nodes.probeSummary.textContent.includes(scenario.targetHost));
  nodes.probeConfirm.checked = true;
  nodes.probeConfirm.onchange();
  await nodes.probeRun.onclick();
  assert.equal(nodes.probeResults.hidden, false);
  assert.equal(nodes.probeResults.dataset.state, 'cancelled');
  assert.equal(nodes.probeResultList.children.length, 1);
  assert.match(nodes.probeResultList.textContent, /取消前没有完整结果/);
});
