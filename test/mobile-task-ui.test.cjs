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
    if (selector === 'b') return element.tagName === 'B';
    if (selector === '.request-meta') return element.classList.contains('request-meta');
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
  const pages = ['overview', 'providers', 'diagnostics', 'settings'];
  assert.deepEqual(pageNamesFromNav(), pages);
  for (const page of pages) {
    assert.match(markup, new RegExp(`\\bdata-page-panel="${page}"`), `${page} 应有面板入口`);
    const panelId = { overview: 'overviewPage', providers: 'providersPage', diagnostics: 'screen-models', settings: 'settingsPage' }[page];
    assert.ok(ids.includes(panelId), `${page} 面板应保留附件对应的 DOM id`);
  }

  const legacyPanes = [...markup.matchAll(/<([a-z][\w:-]*)\b([^>]*\bdata-page-pane(?=\s|=|>)(?:="[^"]*")?[^>]*)>/gi)];
  for (const pane of legacyPanes) assert.match(pane[2], /\bhidden(?:\s|=|$)/i, '旧 data-page-pane 内容必须显式隐藏');

  const { context, document, navButtons, pagePanels } = makeHarness();
  context.renderSaveBar = () => {};
  context.measureBottomBar = () => {};
  context.syncNavIndicator = () => {};
  context.motionRestartClass = () => {};
  vm.runInContext("let activePage='overview',providerDetailOpen=false,selected='',dirty=false,saving=false,probeRunning=false,workspaceSheetKind=''; const viewLabels={overview:['运行',''],providers:['供应商',''],diagnostics:['模型',''],settings:['设置','']};", context);
  addFunction(context, 'renderPage');
  addFunction(context, 'openPage');
  context.renderPage();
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

async function mountedConfig(hostContext={},bindFails=false){
  const {document,context:base,navButtons,Element}=makeHarness();
  const calls=[],backs=[],pagehide=[],pickers=['profile','tokenMode','codexVersion'].map(providerPicker=>({dataset:{providerPicker}}));
  const $=id=>document.getElementById(id),queryAll=document.querySelectorAll;
  for(const id of ['apiType','profile','tokenMode','codexVersion'])$(id+'Menu').hidden=true;
  document.querySelectorAll=selector=>selector==='[data-provider-picker]'?pickers:queryAll(selector);
  document.querySelector=selector=>{
    if(selector==='.probe-dialog'||selector==='#overviewPage .runtime-panel')return new Element();
    if(selector==='.api-type-menu:not([hidden])')return pickers.find(item=>!$(item.dataset.providerPicker+'Menu').hidden);
    return null;
  };
  Object.assign($('exitConfirm'),{showModal(){this.open=true;},close(){this.open=false;}});
  base.window.addEventListener=(name,fn)=>{if(name==='pagehide')pagehide.push(fn);};
  const noop=()=>{};
  const context=vm.createContext({document,window:base.window,URL,Event:base.Event,setTimeout:noop,clearTimeout:noop,setInterval:noop,clearInterval:noop,
    matchMedia:()=>({matches:true}),requestAnimationFrame:fn=>fn(),
    aicode:{
      ui:{async onBack(fn){backs.push(fn);return ()=>calls.push(['off']);},async close(){calls.push(['close']);}},
      async context(){return hostContext;},
      async invoke(name,args){
        calls.push([name,{...args}]);
        if(name==='ui.overlay.bindSession'&&bindFails)throw Error('绑定失败');
        if(name==='ui.getState')return {config:{providers:[{id:'one',name:'测试连接',apiKeys:[]}],defaultProviderId:'one'}};
        if(name==='ui.telemetry.query')return {days:7,daily:[],recent:[],byProvider:[],byModel:[]};
        if(name==='ui.probePlan')return {planId:'local-test'};
        return {};
      }
    }
  });
  const run=script=>vm.runInContext(script,context);
  run(source);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(run('loadFailed'),false);
  assert.equal(backs.length,1);
  return {$,run,document,calls,back:backs[0],go:name=>navButtons.find(button=>button.dataset.page===name).onclick(),hide:()=>pagehide.forEach(fn=>fn())};
}

test('仅聊天顶部菜单传入非空会话时绑定一次，失败不影响配置页和返回键', async()=>{
  for(const [context,expected,fail] of [
    [{},false], [{slot:'settings',sessionId:'test'},false], [{slot:'chat.header.menu',sessionId:' '},false],
    [{slot:'chat.header.menu',sessionId:'test'},true], [{slot:'chat.header.menu',sessionId:'test'},true,true]
  ]){
    const {calls,go,back}=await mountedConfig(context,fail);
    go('settings');assert.equal(back(),true);
    assert.deepEqual(calls.filter(([name])=>name==='ui.overlay.bindSession'),expected?[['ui.overlay.bindSession',{sessionId:'test'}]]:[]);
  }
});

test('宿主 onBack 同步逐页回退，重复点同页不入栈，首页才交还宿主',async()=>{
  const {run,back,go,calls,hide}=await mountedConfig();
  assert.equal(back(),false);
  go('settings');go('providers');go('providers');go('diagnostics');
  for(const page of ['providers','settings','overview']){
    assert.equal(back(),true);
    assert.equal(run('activePage'),page);
  }
  run("openPage('telemetry')");assert.equal(back(),true);assert.equal(run('activePage'),'overview');
  go('providers');go('settings');go('overview');assert.equal(back(),false);
  hide();assert.equal(calls.filter(([name])=>name==='off').length,1);
});

test('宿主返回与 Escape 一次只关一层，连接无效保留输入，有效保存草稿，退出前可取消',async()=>{
  const {$,go,run,back,document,calls}=await mountedConfig();
  go('providers');run('showProviderDetail(true)');
  $('apiTypePicker').onclick();assert.equal(back(),true);assert.equal($('apiTypeMenu').hidden,true);
  assert.equal(document.activeElement,$('apiTypePicker'));
  $('profilePicker').onclick();
  const escape={type:'keydown',key:'Escape',target:$('profilePicker'),preventDefault(){this.defaultPrevented=true;}};
  document.dispatchEvent(escape);
  assert.equal(escape.defaultPrevented,true);assert.equal($('profileMenu').hidden,true);assert.equal(run('workspaceSheetKind'),'provider');
  $('tokenModePicker').onclick();assert.equal(back(),true);assert.equal($('tokenModeMenu').hidden,true);
  run('deleteArmed=true');assert.equal(back(),true);assert.equal(run('deleteArmed'),false);assert.equal(run('workspaceSheetKind'),'provider');
  $('extraHeaders').value='{invalid';run('markDirty()');assert.equal(back(),true);
  assert.equal(run('workspaceSheetKind'),'provider');assert.equal($('extraHeaders').value,'{invalid');
  $('extraHeaders').value='{}';$('name').value='保留草稿';assert.equal(back(),true);
  assert.equal(run('workspaceSheetKind'),'');assert.equal(run('current().name'),'保留草稿');
  assert.equal(back(),true);assert.equal(run('activePage'),'overview');
  assert.equal(back(),true);assert.equal($('exitConfirm').open,true);
  assert.equal(back(),true);assert.equal($('exitConfirm').open,false);assert.equal(run('dirty'),true);
  assert.equal(calls.some(([name])=>name==='close'||name==='ui.saveConfig'),false);
  assert.equal(back(),true);await $('discardAndExit').onclick();assert.equal(calls.at(-1)[0],'close');
});

test('检测确认先撤销再退回列表，检测、保存和服务切换期间不会误退出',async()=>{
  const {$,go,run,back,calls}=await mountedConfig();
  go('diagnostics');$('testModel').value='model';$('modelOpenProbe').onclick();await $('test').onclick();
  assert.equal(run('planId'),'local-test');$('probeConfirm').checked=true;
  run('probeRunning=true');assert.equal(back(),true);assert.equal(run('planId'),'local-test');
  run('probeRunning=false');assert.equal(back(),true);assert.equal(run('planId'),'');assert.equal($('probeConfirm').checked,false);
  assert.equal($('probeOverlay').classList.contains('open'),true);
  assert.equal(back(),true);assert.equal($('probeOverlay').classList.contains('open'),false);
  assert.equal(back(),true);assert.equal(run('activePage'),'overview');
  for(const flag of ['saving','serviceBusy','probeRunning']){run(flag+'=true');assert.equal(back(),true);run(flag+'=false');}
  assert.equal(back(),false);assert.equal(calls.some(([name])=>name==='ui.probeRun'||name==='ui.probeCancel'||name==='close'),false);
});

test('自动压缩共享触发值按助手消息显示、保存并保留旧配置', () => {
  const advanced = markup.match(/<section id="settings-advanced"[\s\S]*?<\/section>/)[0];
  assert.match(advanced, /id="nativeCompactInterval" min="1" max="1000" value="90"/);
  assert.match(advanced, /aria-describedby="compactIntervalHint"/);
  assert.match(advanced, /85 条时提醒.*90 条.*等工具完成后请助手交接进度并暂停.*95 条.*确认安全后才尝试停止任务/);
  assert.match(advanced, /自动压缩成功后.*原会话发送一次「继续」.*任务已完成.*等待你选择.*手动压缩不发送/);
  assert.match(advanced, /data-go="providers"/);
  assert.match(advanced, /关闭自动压缩后.*手动压缩/);
  const {context} = makeHarness();
  context.draft = {providers:[{id:'a',assistantTurnGuard:true},{id:'b',autoCompact:true}],nativeCompactBackground:false,assistantTurnLimit:94,assistantKeepTail:28};
  context.collectProvider = () => null;
  for (const name of ['fillService','refreshAuthRows','renderHostStatus','syncSettingsControls','validateConfigFields','defaultProvider','autoCompactEnabled','collect']) addFunction(context, name);
  const slider = context.$('nativeCompactInterval');
  context.fillService();
  assert.equal(Number(slider.value),90);
  assert.ok(advanced.includes(context.$('compactIntervalHint').textContent));
  for (const [value,warn,protect] of [[1,1,6],[5,1,10],[7,2,12],[90,85,95],[100,95,105],[1000,995,1005]]) {
    slider.value = String(value);
    context.syncSettingsControls();
    const hint=context.$('compactIntervalHint').textContent;
    assert.deepEqual(hint.match(/\d+/g).map(Number),[warn,value,protect]);
    assert.ok(context.$('providerCompactHint').textContent.startsWith(hint));
    assert.equal(context.$('nativeCompactIntervalValue').textContent,`${value} 条助手消息`);
    assert.equal(slider.getAttribute('aria-valuetext'),`${value} 条助手消息`);
    const saved = context.collect();
    assert.equal(saved.nativeCompactInterval,value);
    assert.deepEqual(saved.providers.map(p => p.autoCompact),[false,true]);
    assert.equal(saved.nativeCompactBackground,false);
    assert.equal(Object.hasOwn(saved,'assistantTurnLimit'),false);
    assert.equal(Object.hasOwn(saved,'assistantKeepTail'),false);
    slider.value='50';context.syncSettingsControls();
    context.fillService();
    assert.equal(Number(slider.value),value);
    assert.equal(context.$('compactIntervalHint').textContent,hint);
  }
});

test('新建连接的自动压缩默认关闭', () => {
  const {context} = makeHarness();
  const noop = () => {};
  Object.assign(context,{draft:{providers:[]},selected:'',dirty:false,generation:0,newId:()=>'new',collectProvider:noop,resetDeleteArm:noop,fillProvider:noop,renderModels:noop,markDirty:noop,showProviderDetail:noop,toast:message=>assert.fail(message)});
  vm.runInContext(extractStatement("$('addProviderBtn').onclick="),context);
  context.$('addProviderBtn').onclick();
  assert.equal(context.draft.providers[0].autoCompact,false);
});

test('取消添加或修改只撤销本次连接编辑，保留原有草稿和默认连接', () => {
  const {context} = makeHarness();
  const noop = () => {};
  Object.assign(context,{draft:{providers:[{id:'a',name:'原名'}],defaultProviderId:'a'},selected:'a',dirty:true,saving:false,providerHeaderDrafts:new Map(),providerDetailOpener:null,fillProvider:noop,renderModels:noop,renderSaveBar:noop,closeWorkspaceSheet:noop,openWorkspaceSheet:noop,toast:noop});
  for (const name of ['current','providerRefGuard','showProviderDetail','cancelProviderEdit']) addFunction(context,name);
  context.providerHeaderDrafts.set('a','{}');
  context.showProviderDetail(true);
  context.current().name = '临时名称';
  context.providerHeaderDrafts.set('a','{invalid');
  context.cancelProviderEdit();
  assert.equal(context.current().name,'原名');
  assert.equal(context.providerHeaderDrafts.get('a'),'{}');
  context.draft.providers.push({id:'b',name:'新建'});
  context.selected='b';context.draft.defaultProviderId='b';
  context.showProviderDetail(true,{selected:'a',dirty:true,defaultProviderId:'a'});
  context.cancelProviderEdit();
  assert.equal(context.current().id,'a');
  assert.equal(context.draft.providers.length,1);
  assert.equal(context.draft.defaultProviderId,'a');
  assert.equal(context.dirty,true);
});

test('删除保存失败仍保留原连接和表单输入，可在抽屉内继续编辑', async () => {
  const {context} = makeHarness(), noop=()=>{};
  const providers=[{id:'a'},{id:'b'}];
  let sent;
  Object.assign(context,{saving:false,probeRunning:false,serviceBusy:false,loadFailed:false,state:{},draft:{providers},collect:()=>({providers}),renderSaveBar:noop,setSavingLocked:noop,renderStatus:noop,renderProbeModelPicker:noop,toast:noop,aicode:{async invoke(method,data){sent=data;throw Error('模拟保存失败');}}});
  context.$('name').value='保留输入';
  addFunction(context,'save');
  assert.equal(await context.save({removeProvider:'b'}),false);
  assert.deepEqual(sent.providers.map(p=>p.id),['a']);
  assert.equal(context.draft.providers.length,2);
  assert.equal(context.$('name').value,'保留输入');
  assert.equal(context.saving,false);
});

test('首页不包含附件外首次大卡片，真实运行状态使用独立文本节点', () => {
  assert.doesNotMatch(markup,/id="firstUseGuide"/);
  assert.match(markup,/id="liveStatus"[^>]*>[\s\S]*?id="liveStatusText"/);
  assert.match(markup,/id="homeRpm"[\s\S]*?id="homeRpmValue"[\s\S]*?class="unit"/);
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
  vm.runInContext("let state={running:true,loading:false,config:{host:'127.0.0.1',port:8788,defaultProviderId:'p',providers:[{id:'p',name:'示例',upstream:'https://gw.example/v1',apiKeys:[{id:'k'}]}]},stats:{requests:100,forwardingAttempts:50,forwardingOutcomes:40,forwardingSuccessRate:.75,clientErrors:3,upstreamErrors:2,inFlight:4,trimmed:1}},draft={},selected='p',saving=false,probeRunning=false,serviceBusy=false,loadFailed=false,dirty=false;", context);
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
  assert.equal(document.getElementById('inFlight').textContent, '4');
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
  addFunction(context, 'telemetryDrawHourly');
  addFunction(context, 'telemetryRenderHourlyWindow');
  addFunction(context, 'telemetryRenderHourly');
  context.telemetryRenderHourly();
  const chart = document.getElementById('hourChart');
  const tableRows = document.getElementById('telemetryHourlyRows').children;
  assert.equal(tableRows.length, 48, '48 个完整小时必须全部保留在可访问表格中');
  assert.equal(tableRows.filter(row => row.textContent.includes('未观测')).length, 46);
  const marks=chart.children.filter(node=>node.getAttribute('data-total')!==null);
  assert.deepEqual(marks.map(node=>[node.tagName,node.getAttribute('data-epoch'),node.getAttribute('data-total')]),[['RECT','99','5'],['CIRCLE','53','3']], '两个孤立观测小时只绘制一个真实柱和一个对比孤点');
  assert.equal(chart.children.filter(node => node.tagName === 'PATH').length, 0, '缺失小时必须断线，不得连接成零值曲线');
  assert.match(chart.getAttribute('aria-label'), /部分未观测或覆盖不完整/);
  assert.match(chart.getAttribute('aria-label'), /空白不按零计/);
  assert.equal(document.getElementById('telemetryHourlyRecentTotal').textContent, '5');
  assert.equal(document.getElementById('telemetryHourlyPreviousTotal').textContent, '3');
  assert.equal(document.getElementById('telemetryHourlyCurrent').hidden, false);
  assert.match(document.getElementById('telemetryHourlyCurrent').textContent, /不纳入/);
  const comparison=document.getElementById('telemetryHourlyComparison');
  assert.match(comparison.textContent, /\+2 次.*覆盖不完整/);
  assert.equal(comparison.children[0].title,'覆盖不完整，不计算百分比');
  assert.doesNotMatch(comparison.textContent,/%/);
  assert.match(tableRows.find(row => row.textContent.includes('未观测')).textContent, /未观测/);
});

test('同轴 24 小时对比可点按、逐小时查看；零值落在基线，缺口不连线，缩放和刷新保持选择',async()=>{
  const {$,run}=await mountedConfig(),svg=$('hourChart');
  const render=()=>run('telemetryRenderHourly()');
  run(`telemetryData.hourly={currentEpochHour:100,windowHours:48,
    buckets:[{epochHour:52,total:2},{epochHour:53,total:4},{epochHour:55,total:3},{epochHour:76,total:0},{epochHour:77,total:4},{epochHour:99,total:2},{epochHour:100,total:9999}],
    windows:{recent24h:{total:6,coverageHours:3},previous24h:{total:9,coverageHours:3}}}`);
  svg.clientWidth=260;svg.clientHeight=124;svg.getBoundingClientRect=()=>({left:20,width:260});
  render();
  const marks=svg.children.filter(node=>node.getAttribute('data-total')!==null);
  assert.equal(marks.length,6,'不能计入当前小时');
  assert.equal(svg.children.filter(node=>node.tagName==='PATH').length,1,'只有相邻有记录的对照时段才可相连');
  assert.equal(svg.getAttribute('viewBox'),'0 0 260 124');
  assert.equal(svg.children.filter(node=>node.tagName==='TEXT'&&node.textContent.endsWith(':00')).length,5);
  assert.ok(svg.children.some(node=>node.tagName==='TEXT'&&node.textContent==='0'));
  const mark=(epoch,key)=>Number(marks.find(node=>node.getAttribute('data-epoch')===String(epoch)).getAttribute(key));
  assert.equal(mark(76,'y')+mark(76,'height')/2,101);
  assert.equal(mark(77,'y'),mark(53,'cy'),'两组等值请求在同一高度');
  assert.equal(mark(77,'x')+mark(77,'width')/2,mark(53,'cx'),'相隔 24 小时对齐到同一刻度');
  assert.match($('telemetryHourlyComparison').textContent,/-3 次.*覆盖不完整/);
  assert.equal($('hourNext').disabled,true);
  svg.onclick({clientX:20+mark(76,'x')+1});
  assert.equal($('hourPrev').disabled,true);
  assert.match($('hourReading').textContent,/01-04 04:00 UTC.*本期 0 次 · 上期 2 次/);
  $('hourNext').onclick();$('hourNext').onclick();
  assert.match($('hourReading').textContent,/06:00 UTC.*本期 未观测 · 上期 未观测/);
  $('hourPrev').onclick();assert.match($('hourReading').textContent,/05:00 UTC.*本期 4 次 · 上期 4 次/);
  svg.clientWidth=380;svg.redraw();render();
  assert.equal(svg.getAttribute('viewBox'),'0 0 380 124');assert.equal(svg.dataset.epoch,'77');
  assert.match($('hourReading').textContent,/05:00 UTC.*本期 4 次 · 上期 4 次/);
  run(`telemetryData.hourly.windows={recent24h:{total:6,coverageHours:24},previous24h:{total:0,coverageHours:24}}`);render();
  assert.match($('telemetryHourlyComparison').textContent,/前期为零/);assert.doesNotMatch($('telemetryHourlyComparison').textContent,/%/);
  run(`telemetryData.hourly.windows.previous24h.total=12`);render();
  assert.match($('telemetryHourlyComparison').textContent,/-50\.0%/);
  run(`telemetryData.hourly.buckets=[{epochHour:55,total:0}];telemetryData.hourly.windows={previous24h:{total:0,coverageHours:1}};`);
  delete svg.dataset.epoch;render();
  assert.match($('hourReading').textContent,/本期 未观测 · 上期 0 次/);
  assert.equal($('telemetryHourlyRecentTotal').textContent,'未知');
  assert.equal($('telemetryHourlyPreviousTotal').textContent,'0');
  assert.equal(svg.children.filter(node=>node.tagName==='CIRCLE').length,1);
  run('telemetryData=null;telemetryError="读取失败"');render();
  assert.equal($('telemetryHourly').dataset.state,'error');assert.equal($('hourFigure').hidden,true);
  assert.equal(svg.children.length,0);assert.equal($('hourReading').textContent,'');assert.equal($('hourPrev').disabled,true);
});

test('缺失小时统计保持未知态且不补零', () => {
  const { context, document } = makeHarness();
  vm.runInContext("let telemetryData={hourly:null},telemetryLoading=false,telemetryError='';", context);
  context.telemetryCount = String;
  context.telemetrySetText = (id, value) => { document.getElementById(id).textContent = value; };
  addFunction(context, 'telemetryDrawHourly');
  addFunction(context, 'telemetryRenderHourly');
  context.telemetryRenderHourly();
  assert.equal(document.getElementById('telemetryHourly').dataset.state, 'empty');
  assert.equal(document.getElementById('telemetryHourlyRecentTotal').textContent, '未知');
  assert.equal(document.getElementById('telemetryHourlyRows').children[0].children[0].textContent, '尚无小时观测数据。');
  assert.equal(document.getElementById('hourChart').children.filter(node => ['PATH','CIRCLE'].includes(node.tagName)).length, 0, '无观测不得生成零值折线或点');
  assert.match(document.getElementById('hourChart').getAttribute('aria-label'), /48 小时请求量未知/);
});

test('检测计划保留目标地址和端点安全显示', () => {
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
  assert.match(document.getElementById('modelStatus').textContent, /已更换连接/);
  await vm.runInContext('loadModels()', context);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])), { name: 'ui.probeModels', payload: { providerId: 'beta', refresh: true } });
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('catalog.models', context))), ['beta-chat', 'beta-reasoning']);
  assert.doesNotMatch(document.getElementById('modelList').textContent, /alpha-/);
  assert.equal(vm.runInContext('catalog.models.length', context), 2, '列表只保留当前供应商上游返回的字符串模型 id');
});

test('首页最近请求取前三条，展示真实模型、结果、耗时和用量', () => {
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
  addFunction(context, 'telemetryStatusParts');
  addFunction(context, 'telemetryReadMetric');
  addFunction(context, 'homeRequestUsage');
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
  assert.equal(detail.children.length, 5);
  assert.match(detail.textContent, /真实供应商/);
  assert.match(detail.textContent, /Responses|responses/);

  feed.children[2].onclick();
  const contextDetail = feed.children[2].querySelector('.request-detail');
  assert.equal(contextDetail.children.length, 5);
  assert.doesNotMatch(contextDetail.textContent, /折叠|截断|上下文处理/);
  assert.match(contextDetail.textContent, /Token 用量/);
  assert.match(contextDetail.textContent, /未知/);

  for (const [outcome, label] of [['aborted', '已取消'], ['incomplete', '未完成']]) {
    recent[0] = { id: 'example-' + outcome, modelId: 'model-a', outcome, upstreamStatus: 200, connection: 'direct', ms: 50 };
    context.renderHomeRecent();
    const row = feed.children[0];
    assert.ok(row.querySelector('.request-meta').textContent.includes(label));
    row.onclick();
    assert.match(row.querySelector('.request-detail').textContent, /直连/);
  }
  for (const [usage, expected] of [
    [{ tokens: 0 }, '0 Token'],
    [{ usage: { totalTokens: { known: true, tokens: 0 } } }, '0 Token'],
    [{ usage: { totalTokens: { known: false, tokens: 0 } } }, null],
    [{ usage: { totalTokens: { known: false, tokens: null } } }, null],
  ]) {
    recent[0] = { id: 'usage', ...usage };
    vm.runInContext("homeExpandedRequest=''", context);
    context.renderHomeRecent();
    const row = feed.children[0];
    assert.ok(row.querySelector('.request-meta').textContent.includes(expected ?? '用量未知'));
    row.onclick();
    const cell = row.querySelector('.request-detail').children[2];
    assert.equal(cell.querySelector('b').textContent, expected ?? '未知');
  }
});

test('首次运行直接引导添加连接，不尝试启动空配置', async () => {
  const {$,calls,run}=await mountedConfig();
  run("state.running=false;state.config.providers=[];draft.providers=[];selected='';renderStatus()");
  assert.equal($('runToggle').textContent,'添加第一个连接');
  let added=0;
  $('addProviderBtn').click=()=>added++;
  await $('runToggle').onclick();
  assert.equal(run('activePage'),'providers');
  assert.equal(added,1);
  assert.ok(!calls.some(([name])=>name==='ui.start'));
});

test('桌面显示独立切换，立即保存、不污染连接草稿，失败后恢复实际状态', async () => {
  const {$,run}=await mountedConfig();
  run("aicode.invoke=async(name,args)=>{if(name==='ui.overlay.setAlways' && args.enabled)return {overlayAlways:true}; if(name==='ui.getState')return {overlayAlways:true,overlayActive:true};throw Error('模拟宿主拒绝')}");
  const button=$('overlayAlwaysSwitch');
  assert.equal(button.getAttribute('aria-checked'),'false');
  await button.onclick();
  assert.equal(button.getAttribute('aria-checked'),'true');
  await button.onclick();
  assert.equal(button.getAttribute('aria-checked'),'true');
  assert.equal(button.disabled,false);
  assert.equal(run('dirty'),false);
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
  vm.runInContext("let state={running:false,loading:false,config:{host:'127.0.0.1',port:8788,providers:[{id:'a',upstream:'https://provider.example'}]},stats:{}},draft={},selected='',saving=false,probeRunning=false,serviceBusy=false,loadFailed=false,dirty=false;", context);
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

test('设置保留随插件自动启动入口，不再包含独立签到设置', () => {
  assert.match(markup, /id="autoStart"/);
  assert.doesNotMatch(markup, /data-settings-target="checkin"|id="settingsSiteAutoSwitch"/);
});
