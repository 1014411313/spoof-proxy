'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../pages/config.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../pages/assets/ui.css'), 'utf8');
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1]).filter((script) => script.trim());

test('页面脚本语法有效，手机工作台有固定导航和保存入口', () => {
  assert.equal(scripts.length, 1);
  for (const script of scripts) new vm.Script(script);
  assert.match(html, /<div id="bottomBar" class="bottom-bar">[\s\S]*?<footer id="saveBar"[\s\S]*?<nav class="nav bottom-nav"[^>]*aria-label="配置页导航"[\s\S]*?<\/nav>\s*<\/div>/);
  assert.match(html, /<link\b(?=[^>]*\brel="stylesheet")(?=[^>]*\bhref="assets\/ui\.css(\?[^"]*)?")[^>]*>/);
  assert.match(css, /\.nav\s*\{[^}]*position:\s*fixed/);
});

test('运行屏、供应商屏、模型探针屏和设置屏符合手机任务流契约', () => {
  const markup = html.slice(0, html.indexOf('<script src='));
  const ids = [...markup.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'HTML DOM id 不得重复');
  for (const page of ['overview', 'providers', 'diagnostics', 'settings']) {
    assert.match(markup, new RegExp(`<section[^>]*data-page-panel="${page}"`));
    assert.match(markup, new RegExp(`<button[^>]*data-page="${page}"`));
  }
  for (const selector of ['app-shell', 'topbar', 'page-heading', 'bottom-nav', 'run-screen', 'runtime-panel', 'metric-grid', 'gauge', 'hero-foot', 'telemetry-panel', 'telemetry-hourly-panel', 'providers-screen', 'provider-list-screen', 'provider-editor-screen', 'model-lab-screen', 'probe-dialog', 'settings-screen', 'settings-section']) assert.ok(markup.includes(selector), `缺少语义类 ${selector}`);
  assert.ok(markup.indexOf('class="hero runtime-panel status-hero"') < markup.indexOf('class="metric-grid"'));
  assert.ok(markup.indexOf('id="telemetryHourly"') < markup.indexOf('id="logList"'));
  assert.doesNotMatch(markup, /id="(?:firstUseGuide|glassBackground|glassCanvas)"/);
  assert.match(markup, /id="telemetryHourlyRows"/);
  assert.match(markup, /id="modelProviderRail"[\s\S]*?id="testProvider"[\s\S]*?id="testModel"[\s\S]*?id="probeConfirm"/);
  assert.doesNotMatch(html, /签到|站点|checkin|ui\.site\.|siteBrowser|siteAccounts|siteAuto/i);
  assert.match(markup, /data-settings-section="service"[\s\S]*data-settings-section="advanced"/);
  assert.doesNotMatch(markup, /id="settings-context"|id="settings-tools"|data-settings-target="context"|data-settings-target="tools"/, '设置页已移除历史折叠与工具输出两组入口');
});

test('附件薄荷森林配色、版本缓存标记和 reduced-motion 规则来自样式表', () => {
  const version = JSON.parse(fs.readFileSync(path.join(__dirname, '../plugin.json'), 'utf8')).version;
  assert.equal(html.split('?v=' + version).length - 1, 1);
  assert.ok(css.toLowerCase().includes('--paper:#fff'));
  assert.ok(css.toLowerCase().includes('--forest:#17382d'));
  assert.ok(css.toLowerCase().includes('--mint:#b4f378'));
  assert.match(css, /\.gauge\s+\.gauge-value\s*\{/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test('首页保留真实运行、路由、最近请求与双轨上下文数据钩子', () => {
  for (const id of ['liveStatusText', 'homeRpmValue', 'consoleMeta', 'copyRuntimeAddress', 'runToggle', 'requests', 'forwarded', 'forwardingAttempts', 'forwardingOutcomes', 'clientErrors', 'upstreamErrors', 'runtimeLatencyValue', 'requestFeed', 'telemetryRpm', 'telemetryTpm', 'telemetrySuccessRate', 'telemetryOutcomeCoverage', 'telemetryRecentList']) assert.match(html, new RegExp(`id="${id}"`), `缺少数据项 ${id}`);
  assert.doesNotMatch(html, /id="(?:firstUseGuide|start|stop|overviewHint)"/);
  assert.match(html, /id="overviewProvider"[\s\S]*?id="overviewProviderDetail"[\s\S]*?id="overviewProviderKeys"/);
  assert.doesNotMatch(html, /id="overviewProtection"|id="overviewCompact"|id="overviewTrim"|class="card compact-summary"/, '首页已移除聊天历史保护概览卡');
});

test('密钥按原有方式显示，空值保留且仅显式删除', () => {
  assert.match(html, /id="addProviderBtn"/);
  assert.match(html, /id="deleteProvider"/);
  assert.doesNotMatch(html, /key-reveal/);
  assert.match(html, /input\.type='text';input\.setAttribute\('aria-label','API 密钥 '/);
  assert.match(html, /original\.value/);
  assert.match(html, /留空保留现有密钥/);
});

test('供应商详情使用连续 select、switch 与真实 footer', () => {
  const detail = html.slice(html.indexOf('id="providerDetail"'), html.indexOf('id="sheetFooter"'));
  for (const id of ['providerNativeCompact', 'codexIdentityStrip', 'stripStainless', 'rewriteBody']) {
    assert.equal([...detail.matchAll(new RegExp(`id="${id}"`, 'g'))].length, 1);
    assert.match(detail, new RegExp(`<button(?=[^>]*id="${id}")(?=[^>]*role="switch")(?=[^>]*aria-checked=)[^>]*>`));
  }
  for (const id of ['tokenMode','profile','codexVersion']) {
    assert.match(detail,new RegExp(`<select id="${id}" hidden`));
    assert.match(detail,new RegExp(`data-provider-picker="${id}"`));
    assert.match(detail,new RegExp(`id="${id}Picker" class="api-type-trigger"`));
    assert.match(detail,new RegExp(`id="${id}Menu" class="api-type-menu"`));
  }
  assert.match(detail, /<select id="apiType" hidden/);
  assert.match(detail, /id="apiTypePicker"[^>]*aria-haspopup="listbox"/);
  assert.match(detail, /data-api-type-value="auto"[\s\S]*?data-api-type-value="chat"[\s\S]*?data-api-type-value="responses"/);
  assert.match(css, /\.api-type-menu\s*\{[^}]*position:absolute/);
  assert.match(scripts[0], /function syncProviderSelectPicker\(id\)[\s\S]*?select\.dispatchEvent\(new Event\('change'/);
  assert.match(scripts[0], /function handlePageBack\(\)[\s\S]*?closeProviderSelectPickers\(true\)/);
  assert.match(scripts[0], /event\.key==='Escape'.*handlePageBack\(\)/);
  assert.equal(scripts[0].match(/['"]Escape['"]/g).length,1,'Escape 只允许一个分层返回入口');
  assert.match(html, /id="isDefaultButton"[\s\S]*?id="saveProvider"[\s\S]*?id="deleteProvider"/);
  assert.match(html, /id="syncHostModels"[\s\S]*?id="hostModelSyncState"[\s\S]*?id="hostModelsPreview"[\s\S]*?id="hostModelsList"/);
  assert.match(css, /\.model-chips\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(html, /连接名称\/模型名称/);
  assert.match(scripts[0], /aicode\.invoke\('ui\.syncHostModels'/);
});

test('连接和检测弹窗提供返回入口，选择菜单可单独取消', () => {
  assert.match(html, /id="sheetClose"[^>]*>返回<\/button>/);
  assert.match(html, /id="providerCancel"[^>]*>取消修改<\/button>/);
  assert.match(html, /id="probeBack"[^>]*>返回模型列表<\/button>/);
  assert.match(html, /id="apiTypeCancel">取消<\/button>/);
  assert.match(scripts[0], /\$\('apiTypeCancel'\)\.onclick=\(\)=>closeApiTypePicker\(true\)/);
  assert.match(scripts[0], /addPickerCancel\(menu,closeProviderSelectPickers\)/);
  const {context}=createProviderContext();
  addFunction(context,'addPickerCancel','\nfunction setupApiTypePicker');
  const menu=new context.Element();let restored=false;
  context.addPickerCancel(menu,restore=>{restored=restore;});
  assert.equal(menu.children[0].textContent,'取消');
  menu.children[0].onclick();assert.equal(restored,true);
});

test('供应商默认项位于 footer，功能项保持附件顺序', () => {
  const detail = html.slice(html.indexOf('id="providerDetail"'), html.indexOf('id="sheetFooter"'));
  assert.ok(detail.indexOf('id="extraHeaders"') < detail.indexOf('id="providerNativeCompact"'));
  assert.doesNotMatch(detail, /id="providerCompactEnabled"/, '供应商详情已移除反代历史折叠开关');
  assert.match(detail, /id="providerCompactHint"[^>]*>[^<]*设置 → 自动压缩/);
  assert.match(detail, /id="providerNativeCompact"[^>]*data-provider-toggle="autoCompact"[^>]*aria-label="自动压缩"[^>]*aria-describedby="providerCompactHint"/);
  assert.doesNotMatch(html, /providerAssistantTurnGuard|nativeCompactBackgroundSwitch|turnGuardLimits|id="nativeCompactBackground"|data-provider-toggle="(?:nativeCompact|assistantTurnGuard)"|轮数上限保护|后台自动压缩/);
  assert.ok(html.indexOf('id="providerDetail"') < html.indexOf('id="sheetFooter"'));
});

test('自动压缩是唯一续接入口，修改触发值不改变设置与连接详情中的新会话条件', () => {
  assert.doesNotMatch(html, /continueInNewSession|压缩后新会话续接|模型不匹配时自动跳过续接/i);
  assert.equal(html.match(/data-provider-toggle="autoCompact"/g)?.length, 1);
  const settings = html.match(/<section id="settings-advanced"[\s\S]*?<\/section>/)[0];
  const hint = settings.match(/id="compactHandoffHint">([^<]+)/)[1];
  assert.match(hint, /自动压缩成功后.*保留的助手消息超过\s*45\s*条且有本轮有效交接.*才.*完整交接.*同供应商同模型的新会话.*否则在原会话发送一次「继续」/);
  const {context} = createProviderContext();
  addFunction(context,'syncSettingsControls','\nfunction renderHostStatus');
  context.$('compactHandoffHint').textContent = hint;
  for (const threshold of [40, 94]) {
    context.$('nativeCompactInterval').value = String(threshold);
    context.syncSettingsControls();
    const detail = context.$('providerCompactHint').textContent;
    assert.ok(detail.includes(`到 ${threshold} 条`));
    assert.ok(detail.includes(hint));
  }
});

test('预览连接和会话模型在保存前后均不携带旧续接开关', async () => {
  const window = {};
  vm.runInNewContext(require('./preview.cjs').bridgeScript(), { window, URL });
  for (const enabled of [true, false]) {
    const { config, compaction, sessionModel } = await window.aicode.invoke('ui.getState');
    assert.equal(compaction.autoCompact, enabled);
    for (const item of [...config.providers, compaction.model, sessionModel]) {
      assert.equal(Object.hasOwn(item, 'continueInNewSession'), false);
    }
    if (enabled) {
      config.providers.find(p => p.id === config.defaultProviderId).autoCompact = false;
      await window.aicode.invoke('ui.saveConfig', config);
    }
  }
});

function makeDom() {
  class Element {
    constructor(tag='div') { this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.style={};this.attributes={};this.value='';this.checked=false;this.disabled=false;this.textContent='';this.className='';this.classList={toggle(){},add(){},remove(){}};this.type=''; }
    append(...items){this.children.push(...items);} replaceChildren(...items){this.children=items;}
    setAttribute(name,value){this.attributes[name]=String(value);} getAttribute(name){return this.attributes[name]??null;}
    querySelectorAll(selector){if(selector==='input[data-id]')return this.children.flatMap(child=>child.children||[]).filter(item=>item.tagName==='INPUT'&&item.dataset.id);return [];}
    focus(){} reportValidity(){} setCustomValidity(value){this.customValidity=value;} closest(){return null;}
  }
  const ids=new Map(),document={getElementById(id){if(!ids.has(id))ids.set(id,new Element());return ids.get(id);},createElement(tag){return new Element(tag);},querySelector(){return null;},querySelectorAll(selector){if(selector==='#providerConnection [data-provider-toggle]')return [...ids.values()].filter(button=>button.dataset.providerToggle);return [];}};
  return {document,ids,Element};
}
function createProviderContext(){
  const {document,ids,Element}=makeDom();
  const context={document,URL,providerHeaderDrafts:new Map(),$:id=>document.getElementById(id),address:()=> 'http://127.0.0.1:8788/v1',draft:{defaultProviderId:'alpha',providers:[{id:'alpha',name:'Alpha',upstream:'https://alpha.example/v1',apiKeys:[],compactEnabled:true,proxyCompact:false,nativeCompact:true},{id:'beta',name:'Beta',upstream:'https://beta.example/v1',apiKeys:[],compactEnabled:false,proxyCompact:true,nativeCompact:false}]},selected:'alpha',state:{profiles:[]},dirty:false,generation:0,catalog:null,saving:false,probeRunning:false,loadFailed:false,modelsLoading:false,providerSheetId:'',providerSheetRef:null,fillOptions(element,options,value){element.value=options.some(option=>option[0]===value)?value:options[0]?.[0]||'';},setSegmented(){},renderProviderList(){},renderKeys(){},renderModels(){},markDirty(){context.dirty=true;},resetDeleteArm(){},clearProbePlan(){},toast(){},showProviderDetail(){},clone(value){return JSON.parse(JSON.stringify(value));},Event:class Event{},Element};
  for (const [, id, field] of html.matchAll(/<button id="([^"]+)"[^>]*data-provider-toggle="([^"]+)"/g)) context.$(id).dataset.providerToggle=field;
  context.window=context;vm.createContext(context);vm.runInContext('function current(){return draft.providers.find(provider=>provider.id===selected);}',context);return {context,ids};
}
function addFunction(context,name,until){const code=scripts[0],start=code.indexOf(`function ${name}(`),end=code.indexOf(until,start);assert.notEqual(start,-1,`页面缺少 ${name}`);assert.notEqual(end,-1,`无法定位 ${name} 函数边界`);vm.runInContext(code.slice(start,end),context);}

test('真实供应商切换、switch 和默认操作保留独立 draft 且有 ref guard', async () => {
  const { context, ids } = createProviderContext();
  addFunction(context,'renderModelProviders','\nfunction renderProviderFeatureButtons');
  addFunction(context,'renderProviderFeatureButtons','\nfunction renderProviderFooter');
  addFunction(context,'renderProviderFooter','\nfunction providerApiUrl');
  addFunction(context,'providerApiUrl','\nfunction fillProvider');
  addFunction(context,'codexVersionRows','\nfunction segmentedValue');
  addFunction(context,'fillProvider','\nfunction refreshAuthRows');
  addFunction(context,'collectProvider','\nfunction validateConfigFields');
  const code=scripts[0],refStart=code.indexOf('function providerRefGuard('),refEnd=code.indexOf('\nfunction renderProviderFeatureButtons',refStart);
  vm.runInContext(code.slice(refStart,refEnd),context);
  const bindStart=code.indexOf("document.querySelectorAll('#providerConnection [data-provider-toggle]').forEach"),bindEnd=code.indexOf("\n$('saveProvider').onclick=",bindStart);
  vm.runInContext(code.slice(bindStart,bindEnd),context);
  const defaultStart=code.indexOf("$('isDefaultButton').onclick="),defaultEnd=code.indexOf('};',defaultStart);vm.runInContext(code.slice(defaultStart,defaultEnd+2),context);
  context.showProviderDetail=()=>{context.providerSheetId=context.selected;context.providerSheetRef=context.current();};
  context.syncApiTypePicker=()=>{};context.syncProviderSelectPicker=()=>{};
  const alpha=context.draft.providers[0],beta=context.draft.providers[1],checked=id=>ids.get(id).getAttribute('aria-checked')==='true';
  context.fillProvider();context.providerSheetId='alpha';context.providerSheetRef=alpha;
  assert.equal(ids.get('providerApiUrl').textContent,'http://127.0.0.1:8788/p/alpha/v1');
  ids.get('providerNativeCompact').onclick();
  context.$('archiveProvider').value='beta';
  context.collectProvider();assert.deepEqual([alpha.autoCompact,alpha.nativeCompact,alpha.archiveProvider],[false,true,'beta']);assert.equal(alpha.codexVersion,'latest');
  assert.equal(Object.hasOwn(alpha,'continueInNewSession'),false);
  context.$('codexVersion').value='0.160.0';context.collectProvider();assert.equal(alpha.codexVersion,'0.160.0');
  await context.selectProvider('beta');assert.equal(context.selected,'beta');assert.equal(checked('providerNativeCompact'),false);
  ids.get('providerNativeCompact').onclick();
  context.collectProvider();ids.get('isDefaultButton').onclick();assert.equal(context.draft.defaultProviderId,'beta');assert.deepEqual([beta.autoCompact,beta.nativeCompact],[true,false]);
  assert.equal(Object.hasOwn(beta,'continueInNewSession'),false);
  await context.selectProvider('alpha');assert.equal(checked('providerNativeCompact'),false);assert.equal(context.$('archiveProvider').value,'beta');
  await context.selectProvider('beta');assert.equal(checked('providerNativeCompact'),true);
  assert.equal(context.providerRefGuard('beta',beta),true);context.selected='alpha';assert.equal(context.providerRefGuard('beta',beta),false);
});

test('连接自动压缩优先读取布尔值，旧开关受后台总开关约束，保存不改旧字段', () => {
  const {context}=createProviderContext();
  addFunction(context,'renderProviderFeatureButtons','\nfunction renderProviderFooter');
  addFunction(context,'collectProvider','\nfunction validateConfigFields');
  for (const [background,legacy,expected] of [
    [undefined,{},false], [undefined,{nativeCompact:true},true], [true,{assistantTurnGuard:true},true],
    [false,{nativeCompact:true,assistantTurnGuard:true},false], [false,{autoCompact:true},true],
    [true,{nativeCompact:true,assistantTurnGuard:true,autoCompact:false},false],
    [true,{nativeCompact:'true',assistantTurnGuard:1},false], [true,{autoCompact:'false',assistantTurnGuard:true},true],
  ]) {
    context.draft.nativeCompactBackground=background;
    const p={id:'alpha',...legacy};context.draft.providers=[p];
    context.renderProviderFeatureButtons();
    assert.equal(context.$('providerNativeCompact').getAttribute('aria-checked'),String(expected));
    context.collectProvider();
    assert.equal(p.autoCompact,expected);
    assert.deepEqual([p.nativeCompact,p.assistantTurnGuard],[legacy.nativeCompact,legacy.assistantTurnGuard]);
  }
  context.selected='';context.renderProviderFeatureButtons();
  assert.equal(context.$('providerNativeCompact').disabled,true);
});

test('codexIdentityStrip 开关默认开、可关闭保存并回读', async () => {
  const { context, ids } = createProviderContext();
  addFunction(context,'renderModelProviders','\nfunction renderProviderFeatureButtons');
  addFunction(context,'renderProviderFeatureButtons','\nfunction renderProviderFooter');
  addFunction(context,'renderProviderFooter','\nfunction providerApiUrl');
  addFunction(context,'providerApiUrl','\nfunction fillProvider');
  addFunction(context,'codexVersionRows','\nfunction segmentedValue');
  addFunction(context,'fillProvider','\nfunction refreshAuthRows');
  addFunction(context,'collectProvider','\nfunction validateConfigFields');
  const code=scripts[0],refStart=code.indexOf('function providerRefGuard('),refEnd=code.indexOf('\nfunction renderProviderFeatureButtons',refStart);
  vm.runInContext(code.slice(refStart,refEnd),context);
  const bindStart=code.indexOf("document.querySelectorAll('#providerConnection [data-provider-toggle]').forEach"),bindEnd=code.indexOf("\n$('saveProvider').onclick=",bindStart);
  vm.runInContext(code.slice(bindStart,bindEnd),context);
  context.showProviderDetail=()=>{context.providerSheetId=context.selected;context.providerSheetRef=context.current();};
  context.syncApiTypePicker=()=>{};context.syncProviderSelectPicker=()=>{};
  const alpha=context.draft.providers[0];
  context.fillProvider();context.providerSheetId='alpha';context.providerSheetRef=alpha;
  assert.equal(ids.get('codexIdentityStrip').getAttribute('aria-checked'),'true','缺省按开启渲染');
  ids.get('codexIdentityStrip').onclick();
  assert.equal(ids.get('codexIdentityStrip').getAttribute('aria-checked'),'false');
  context.collectProvider();assert.equal(alpha.codexIdentityStrip,false);
  context.fillProvider();assert.equal(ids.get('codexIdentityStrip').getAttribute('aria-checked'),'false','保存后回读保持关闭');
  ids.get('codexIdentityStrip').onclick();context.collectProvider();assert.equal(alpha.codexIdentityStrip,true);
});

test('空密钥保留原值，无效请求头阻断真实供应商切换', async () => {
  const { context }=createProviderContext(),provider=context.draft.providers[0];provider.apiKeys=[{id:'keep',value:'existing-secret'}];
  const input=new context.Element('input');input.dataset.id='keep';input.value='';const row=new context.Element();row.children=[input];context.$('keys').children=[row];
  Object.assign(context.$('extraHeaders'),{value:'{}'});context.$('name').value=provider.name;context.$('upstream').value=provider.upstream;context.$('profile').value='codex';
  for(const [id,on] of [['providerNativeCompact',true],['stripStainless',true],['rewriteBody',false]])context.$(id).setAttribute('aria-checked',String(on));
  addFunction(context,'collectProvider','\nfunction validateConfigFields');context.collectProvider({validate:true,preserveInputs:true});assert.equal(provider.apiKeys[0].value,'existing-secret');
  const code=scripts[0],start=code.indexOf('function providerRefGuard('),end=code.indexOf('\nfunction renderProviderFeatureButtons',start);vm.runInContext(code.slice(start,end),context);
  context.showProviderDetail=()=>{context.providerSheetId=context.selected;context.providerSheetRef=context.current();};context.$('extraHeaders').value='{invalid json';await context.selectProvider('beta');assert.equal(context.selected,'alpha');assert.equal(context.$('extraHeaders').value,'{invalid json');assert.match(context.$('extraHeaders').customValidity,/有效 JSON/);
});

test('模型列表只显示上游返回的模型 id，不包含功能 checkbox 或 feature dataset', () => {
  const { context, ids } = createProviderContext();
  context.catalog = { models: ['model-one'] };
  context.$('modelSearch').value = '';
  context.$('testProvider').value = 'alpha';
  context.$('testModel').value = 'model-one';
  addFunction(context, 'renderSelectedModel', "\nfunction renderModelList");
  addFunction(context, 'renderModelList', "\nfunction renderModels");
  context.renderModelList();
  const box = ids.get('modelList');
  assert.equal(box.children.length, 1);
  const flattened = [];
  const visit = (node) => { flattened.push(node); for (const child of node.children || []) if (typeof child !== 'string') visit(child); };
  for (const node of box.children) visit(node);
  assert.equal(flattened.some((node) => node.tagName === 'INPUT' && node.type === 'checkbox'), false);
  assert.equal(flattened.some((node) => node.dataset && Object.hasOwn(node.dataset, 'feature')), false);
  assert.match(JSON.stringify(box.children), /model-one/);
  assert.match(JSON.stringify(box.children), /Alpha/);
  assert.doesNotMatch(JSON.stringify(box.children), /密钥/);
});
