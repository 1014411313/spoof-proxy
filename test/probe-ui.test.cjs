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

function element(id) {
  const match = html.match(new RegExp(`<([a-z][\\w-]*)\\b(?=[^>]*\\bid="${id}")[^>]*>`, 'i'));
  assert.ok(match, `页面缺少 #${id}`);
  return match[0];
}

function functionBody(name, nextDeclaration) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `页面缺少 ${name} 函数`);
  const end = source.indexOf(nextDeclaration, start);
  assert.ok(end > start, `无法定位 ${name} 函数边界`);
  return source.slice(start, end);
}

test('配置页所有 inline script 均可解析，探针卡片具备必要输入和操作', () => {
  assert.ok(scripts.length > 0, '配置页应包含 inline script');
  for (const script of scripts) new vm.Script(script);

  for (const id of ['testProvider', 'testModel']) assert.match(element(id), /<select\b/);
  assert.doesNotMatch(html, /id="testKey"|测试密钥|所选密钥模型/);
  assert.match(html, /data-field="testApi"[\s\S]*?data-value="chat"[\s\S]*?data-value="responses"/);
  assert.ok(element('refreshModels').startsWith('<button '));
  assert.ok(html.includes('id="refreshModels" type="button" disabled>读取模型列表 ↻'));
  assert.match(element('test'), /class="primary-button"/);
  assert.match(element('test'), /type="button" disabled/);
  assert.match(element('probeConfirm'), /type="checkbox"/);
  assert.match(html, /probeConfirm[\s\S]*?我已核对本次连接、模型和请求项目，确认发送测试请求/);
  assert.match(element('probeRun'), /class="primary-button"/);
  assert.match(element('probeRun'), /type="button" disabled hidden/);
  assert.match(element('probeCancel'), /class="primary-button danger"/);
  assert.match(element('probeCancel'), /type="button" hidden/);

  const required = ['connectivity', 'nonStream', 'stream'];
  for (const item of required) {
    const checkbox = html.match(new RegExp(`<input\\b(?=[^>]*\\bdata-probe-item="${item}")[^>]*>`));
    assert.ok(checkbox, `缺少必须项 ${item}`);
    assert.match(checkbox[0], /\bchecked\b/);
    assert.match(checkbox[0], /\bdisabled\b/);
  }
  for (const item of ['fingerprint', 'tool', 'image', 'concurrency']) {
    const checkbox = html.match(new RegExp(`<input\\b(?=[^>]*\\bdata-probe-item="${item}")[^>]*>`));
    assert.ok(checkbox, `缺少可选项 ${item}`);
    assert.doesNotMatch(checkbox[0], /\bchecked\b/);
  }
});

test('读取全部可用模型只传供应商，不暴露或选择密钥', () => {
  const loadModels = functionBody('loadModels', '\n\nfunction collectProvider');
  assert.match(source, /\$\('refreshModels'\)\.onclick=loadModels/);
  assert.match(loadModels, /const providerId=\$\('testProvider'\)\.value,ticket=\+\+generation/);
  assert.match(loadModels, /aicode\.invoke\('ui\.probeModels',\{providerId,refresh:true\}\)/);
  assert.doesNotMatch(loadModels, /keyId|testKey/);
  assert.doesNotMatch(source, /aicode\.invoke\(['"]ui\.models['"]/);

  const setup = source.slice(source.indexOf('function fillProvider('), source.indexOf('\nfunction refreshAuthRows'));
  const initialization = source.slice(source.indexOf('async function showState()'), source.indexOf('\nfunction resetDeleteArm'));
  assert.doesNotMatch(setup, /aicode\.invoke\(['"]ui\.probeModels['"]/);
  assert.doesNotMatch(initialization, /aicode\.invoke\(['"]ui\.probeModels['"]/);
  assert.doesNotMatch(initialization, /aicode\.invoke\(['"]ui\.models['"]/);
  assert.match(setup, /fillOptions\(\$\('testProvider'\)/);
});

test('选择输入变化会废弃旧测试计划', () => {
  const clearPlan = functionBody('clearProbePlan', '\nfunction selectedProbeItems');
  assert.match(clearPlan, /planId=''/);
  assert.match(clearPlan, /probePlanRevision\+\+/);
  assert.match(clearPlan, /\$\('probeConfirm'\)\.checked=false/);

  const changeHandler = [source.split('\n').find(line=>line.startsWith("document.addEventListener('change',"))];
  assert.ok(changeHandler, '缺少探针输入 change 监听');
  for (const selector of [
    /e\.target\.matches\('\[data-probe-item\]'\)[\s\S]*?clearProbePlan\(\)/,
    /e\.target\.id==='testProvider'[\s\S]*?clearProbePlan\(\)/,
    /e\.target\.id==='testModel'[\s\S]*?clearProbePlan\(\)/,
  ]) assert.match(changeHandler[0], selector);

  const clickHandler = source.match(/document\.addEventListener\('click',e=>\{([\s\S]*?)\ndocument\.addEventListener/);
  assert.ok(clickHandler, '缺少协议选项 click 监听');
  assert.match(clickHandler[1], /group\.dataset\.field==='testApi'[\s\S]*?clearProbePlan\(\)/);
});

test('探针确认与可选项不污染配置dirty状态，运行及刷新维持计划生命周期', async () => {
  const lines = source.split('\n');
  const inputHandler = lines.find((line) => line.startsWith("document.addEventListener('input',"));
  assert.ok(inputHandler, '缺少 input 监听');
  assert.ok(inputHandler.includes("if(e.target.id==='probeConfirm'||e.target.matches('[data-probe-item]')||"));
  assert.ok(inputHandler.includes('return;markDirty();'));
  const changeHandler = lines.find((line) => line.startsWith("document.addEventListener('change',"));
  assert.ok(changeHandler, '缺少 change 监听');
  assert.ok(changeHandler.includes("if(e.target.id==='probeConfirm')return;"));
  assert.ok(changeHandler.includes("if(e.target.matches('[data-probe-item]')){clearProbePlan();return;}"));
  const load = 'async ' + functionBody('loadModels', '\n\nfunction collectProvider');
  for (const blockedBy of [null, 'probeRunning', 'saving', 'modelsLoading', 'loading', 'loadFailed']) {
    const calls = [];
    let cleared = 0;
    const nodes = {
      testProvider: { value: 'default' }, testModel: { replaceChildren() {} },
      modelList: { dataset: {} }, modelStatus: { textContent: '' }, refreshModels: { disabled: false },
    };
    const context = vm.createContext({
      probeRunning: blockedBy === 'probeRunning', saving: blockedBy === 'saving',
      modelsLoading: blockedBy === 'modelsLoading', state: { loading: blockedBy === 'loading' },
      loadFailed: blockedBy === 'loadFailed', dirty: false, generation: 0, catalog: null,
      $: id => nodes[id], clearProbePlan() { cleared++; }, renderModels() {}, renderProbeModelPicker() {},
      aicode: { async invoke(handler, args) { calls.push({ handler, args: JSON.parse(JSON.stringify(args)) }); return { models: ['example-model'], partial: false }; } },
    });
    vm.runInContext(load, context);
    await context.loadModels();
    if (blockedBy) {
      assert.equal(calls.length, 0, blockedBy + ' 时不得读取目录');
      assert.equal(cleared, 0, blockedBy + ' 时不得清除当前计划');
      assert.equal(context.generation, 0, blockedBy + ' 时不得推进读取代次');
    } else {
      assert.deepEqual(calls, [{ handler: 'ui.probeModels', args: { providerId: 'default', refresh: true } }]);
      assert.equal(cleared, 1);
      assert.equal(context.generation, 1);
      assert.equal(context.catalog.models[0], 'example-model');
      assert.equal(context.modelsLoading, false);
    }
  }
  const runHandler = lines.find((line) => line.startsWith("$('probeRun').onclick=async()=>{"));
  assert.ok(runHandler, '缺少执行处理器');
  assert.match(runHandler, /const runPlanId=planId;runningPlanId=runPlanId;probeRunning=true;probeCancelled=false;setProbeUiLocked\(true\)/);
  assert.match(runHandler, /result\?\.status==='cancelled'\|\|result\?\.status==='canceled'\|\|result\?\.cancelled===true/);
  assert.match(runHandler, /检测已取消；仅保留取消前已确认的结果，未完整结果不计为失败/);
  const cancelHandler = lines.find((line) => line.startsWith("$('probeCancel').onclick=async()=>{"));
  assert.ok(cancelHandler, '缺少取消处理器');
  assert.ok(cancelHandler.includes("aicode.invoke('ui.probeCancel',{planId:runningPlanId})"));
  assert.ok(!cancelHandler.includes("aicode.invoke('ui.probeCancel',{planId})"));
});

test('顶层取消时未完整项不显示成供应商失败', () => {
  class Element {
    constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.attributes = {}; this._text = ''; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    get textContent() { return this._text + this.children.map(node => node.textContent).join(''); }
    set textContent(value) { this._text = String(value ?? ''); this.children = []; }
  }
  const nodes = new Map([['probeResultList', new Element()], ['probeResults', new Element()]]);
  const document = { createElement: tag => new Element(tag) };
  const context = vm.createContext({ document, $: id => nodes.get(id) });
  const results = [
    { id: 'connectivity', status: 'passed', kind: 'ok' },
    { id: 'stream', status: 'failed', kind: 'incomplete_stream' },
  ];
  vm.runInContext(functionBody('probeItemName', "function probeStatusName"), context);
  vm.runInContext(functionBody('probeStatusName', "function probeResultMessage"), context);
  vm.runInContext(functionBody('probeResultMessage', "function probeDuration"), context);
  vm.runInContext(functionBody('probeDuration', "function renderProbeResults"), context);
  vm.runInContext(functionBody('renderProbeResults', "$('test').onclick="), context);
  context.renderProbeResults(results, { cancelled: true });
  const box = nodes.get('probeResultList');
  assert.equal(nodes.get('probeResults').dataset.state, 'cancelled');
  assert.match(box.textContent, /1 项确认通过/);
  assert.match(box.textContent, /1 项结果未完整确认/);
  assert.doesNotMatch(box.textContent, /1 项未通过/);
  const partial = box.children.find(node => node.dataset.state === 'cancelled');
  assert.ok(partial);
  assert.match(partial.textContent, /不将部分结果判为失败/);
});

test('取消接口三态各自显示真实状态，目标摘要剔除凭据与查询内容', async () => {
  const targetContext = vm.createContext({ URL });
  vm.runInContext(functionBody('probeSafeTargetHost', 'function probeSafeEndpointPath'), targetContext);
  vm.runInContext(functionBody('probeSafeEndpointPath', "$('test').onclick="), targetContext);
  assert.equal(targetContext.probeSafeTargetHost('gateway.example:8443'), 'gateway.example:8443');
  assert.equal(targetContext.probeSafeTargetHost('user:secret@gateway.example'), '目标主机未知');
  assert.equal(targetContext.probeSafeTargetHost('gateway.example/path?token=secret'), '目标主机未知');
  assert.equal(targetContext.probeSafeEndpointPath('/v1/responses'), '/v1/responses');
  assert.equal(targetContext.probeSafeEndpointPath('/v1/responses?token=secret'), '调用端点未知');
  assert.equal(targetContext.probeSafeEndpointPath('/../private'), '调用端点未知');

  const start = source.indexOf("$('probeCancel').onclick=async()=>{"), end = source.indexOf('const bottomBar', start);
  assert.ok(start >= 0 && end > start);
  const cancelCode = source.slice(start, end);
  for (const [result, expected, cancelled] of [
    [{ status: 'cancelled', cancelled: true }, '已请求取消，正在等待当前检测结束。未完成项不计失败。', true],
    [{ status: 'not_running', cancelled: false }, '检测已结束；没有执行取消。', false],
    [{ status: 'refused', cancelled: false }, '取消未被接受；当前检测可能仍在运行。', false],
  ]) {
    const nodes = { probeCancel: { disabled: false }, modelStatus: { textContent: '' } };
    const context = vm.createContext({
      $: id => nodes[id], probeRunning: true, runningPlanId: 'plan-1', probeCancelled: false,
      aicode: { async invoke(name, payload) { assert.equal(name, 'ui.probeCancel'); assert.deepEqual(JSON.parse(JSON.stringify(payload)), { planId: 'plan-1' }); return result; } },
    });
    vm.runInContext(cancelCode, context);
    await nodes.probeCancel.onclick();
    assert.equal(nodes.modelStatus.textContent, expected);
    assert.equal(vm.runInContext('probeCancelled', context), cancelled);
    assert.equal(nodes.probeCancel.disabled, false);
  }
});

test('计划确认展示脱敏目标与请求数；取消执行保持状态区分并按文本节点渲染', () => {
  const runHandler = source.match(/\$\('probeRun'\)\.onclick=async\(\)=>\{([\s\S]*?)\n\$\('probeCancel'\)\.onclick=/);
  assert.ok(runHandler, '缺少执行与取消处理器');
  assert.match(runHandler[1], /if\(!planId\|\|!\$\('probeConfirm'\)\.checked\|\|probeRunning\)return/);
  assert.match(runHandler[1], /aicode\.invoke\('ui\.probeRun',\{planId:runPlanId,confirmed:true\}\)/);

  const confirmHandler = source.match(/\$\('probeConfirm'\)\.onchange=\(\)=>\$\('probeRun'\)\.disabled=([^;]+);/);
  assert.ok(confirmHandler, '缺少确认勾选状态处理');
  assert.match(confirmHandler[1], /!planId/);
  assert.match(confirmHandler[1], /!\$\('probeConfirm'\)\.checked/);

  const cancelHandler = source.match(/\$\('probeCancel'\)\.onclick=async\(\)=>\{([\s\S]*?)\n\nconst bottomBar/);
  assert.ok(cancelHandler, '缺少取消处理器');
  assert.match(cancelHandler[1], /aicode\.invoke\('ui\.probeCancel',\{planId:runningPlanId\}\)/);
  assert.match(source, /function probeSafeTargetHost\(value\)/);
  assert.match(source, /function probeSafeEndpointPath\(value\)/);
  assert.match(source, /addSummary\('目标主机',probeSafeTargetHost\(summary\.targetHost\)\)/);
  assert.match(source, /addSummary\('实际调用端点',probeSafeEndpointPath\(summary\.endpointPath\)\)/);
  assert.match(source, /Number\.isSafeInteger\(summary\.requestCount\)/);
  assert.doesNotMatch(source.match(/function probeSafeTargetHost\(value\)[\s\S]*?\nfunction probeSafeEndpointPath/)[0], /innerHTML/);
  assert.doesNotMatch(source.match(/function probeSafeEndpointPath\(value\)[\s\S]*?\n\$\('test'\)\.onclick/)[0], /innerHTML/);

  const renderResults = functionBody('renderProbeResultContent', "\nfunction renderProbeResults");
  const resultWiring = functionBody('renderProbeResults', "\n$('test').onclick=");
  assert.match(resultWiring, /renderProbeResultContent\(\$\('probeResultList'\),results/);
  assert.match(renderResults, /\.textContent=/);
  assert.match(renderResults, /\.createElement\(/);
  assert.doesNotMatch(renderResults, /\.innerHTML\s*=/);
  assert.match(renderResults, /结果：.*项通过/);
  assert.match(source, /function probeStatusName\(status\).*通过/);
  assert.match(source, /模型已正常返回文字/);
  assert.doesNotMatch(renderResults, /安全元数据|首内容耗时|finishStatus/);
});
