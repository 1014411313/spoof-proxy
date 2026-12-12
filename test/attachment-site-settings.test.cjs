'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { bridgeScript } = require('./preview.cjs');

const html = fs.readFileSync(path.join(__dirname, '../pages/config.html'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function pageFunction(name) {
  const line = html.split('\n').find(row => row.startsWith(`function ${name}(`) || row.startsWith(`async function ${name}(`));
  assert.ok(line, `缺少页面函数 ${name}`);
  return line;
}

function makeNode() {
  return {
    value: '', textContent: '', hidden: false, disabled: false, checked: false,
    style: {}, children: [], dataset: {}, attributes: {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] ?? null; },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    focus() {}, scrollIntoView() {},
  };
}

async function harness(t) {
  const timers = new Set();
  const context = vm.createContext({
    window: { addEventListener() {}, scrollTo() {}, confirm: () => true },
    URL, Event,
    setTimeout(callback, ms) {
      const timer = setTimeout(() => { timers.delete(timer); callback(); }, ms);
      timers.add(timer);
      return timer;
    },
    clearTimeout(timer) { timers.delete(timer); clearTimeout(timer); },
    setInterval() { return 0; }, clearInterval() {},
  });
  t.after(() => { for (const timer of timers) clearTimeout(timer); });
  vm.runInContext(bridgeScript(), context);
  const invoke = context.window.aicode.invoke;
  const controls = context.window.previewControls;
  const [{ sites }, { accounts }, state] = await Promise.all([
    invoke('ui.site.sites', {}), invoke('ui.site.accounts', {}), invoke('ui.getState', {}),
  ]);
  const nodes = new Map();
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, makeNode());
    return nodes.get(id);
  };
  $('siteDefinitionForm').hidden = true;
  const toasts = [];
  Object.assign(context, {
    $, aicode: context.window.aicode, state: plain(state), activePage: 'checkin',
    document: {
      visibilityState: 'visible', activeElement: null,
      querySelector() { return null; }, dispatchEvent() {}, createElement: () => makeNode(),
    },
    siteRecords: plain(sites), siteAccounts: plain(accounts),
    siteBusy: new Set(), siteManualNeeded: new Set(), siteTokenGuide: new Set(),
    siteLoading: false, siteSaving: false, siteBrowserRunning: false, siteBatch: null,
    siteLoaded: true, siteReadFailed: false, siteCountdownTimer: null,
    siteAutoLoaded: true, siteSettings: { enabled: false, mode: 'daily', time: '09:00' },
    siteDetailOpen: false, selectedSiteId: 'site_example1', siteDefinitionEditing: null,
    sitePendingAccounts: [], sitePendingTargetId: '', siteInlineAdd: false, siteInlineAccount: null,
    siteRowDomOwner: '', siteRowDraftOwner: () => '', captureSiteRowDraft: () => ({}), restoreSiteRowDraft: () => ({}),
    siteStatusNames: {}, siteNames: { openminds: 'OpenMinds', agentrouter: 'AgentRouter' }, workspaceSheetKind: 'site-add',
    renderSiteGroup() {}, renderSiteAccount() {}, renderSiteInlineAdd() {}, renderSitePendingAccounts() {},
    checkSiteAuto() {}, async autoSiteLoginFallback() { throw Error('成功路径不应打开浏览器兜底'); },
    showSiteDefinition() { context.workspaceSheetKind = 'site-add'; $('siteDefinitionForm').hidden = false; },
    closeWorkspaceSheet() { context.workspaceSheetKind = ''; $('siteDefinitionForm').hidden = true; },
    toast(message, tone) { toasts.push({ message, tone }); },
  });
  vm.runInContext([
    'siteId', 'siteAccountId', 'siteAccountMatches', 'siteGroups', 'siteStatus', 'siteErrorLabel',
    'renderSiteAccounts', 'loadSiteAccounts', 'siteFormError', 'siteRelativePath', 'siteHttpsOrigin',
    'siteRequestConfig', 'siteSavePayload', 'siteTypeFromOrigin', 'saveSiteDefinition', 'showPendingSiteAccounts', 'saveSiteWithAccounts',
    'siteForeground', 'siteAccountAction', 'renderSiteSettings', 'saveSiteSettings', 'checkSiteAuto',
  ].map(pageFunction).join('\n'), context);
  return { context, invoke, controls, $, toasts };
}

function fillSecondSite(context, login = 'second@attachment.example') {
  context.sitePendingAccounts = [{ login, password: 'example-only-password' }];
  context.$('siteDefinitionForm').hidden = false;
  context.$('siteName').value = '附件第二站点';
  context.$('siteOrigin').value = 'https://openminds.one';
  context.$('siteManualPath').value = '/';
}

test('第二站点随站新增账号必须归属新站点，不得被加载渲染重选到首个旧站点', async t => {
  const h = await harness(t);
  fillSecondSite(h.context);
  await h.context.saveSiteWithAccounts();
  const fixtures = h.controls.site.getFixtures();
  const created = fixtures.sites.find(site => site.label === '附件第二站点');
  assert.ok(created, '站点本身应保存成功');
  assert.equal(h.context.selectedSiteId, created.siteId, '保存并重读后仍应选中新站点');
  const save = h.controls.calls.filter(call => call.handler === 'ui.site.accountSave').at(-1);
  assert.equal(save.args.account.siteId, created.siteId);
  assert.equal(save.args.account.siteType, 'openminds');
  assert.deepEqual(plain(created.accounts.map(account => account.label)), ['second@attachment.example']);
  assert.equal(fixtures.accounts.filter(account => account.siteId === 'site_example1').length, 1, '首个旧站点不得多出新账号');
});

test('随站账号失败可从恢复 Sheet 仅重试 accountSave，不重复创建站点', async t => {
  const h = await harness(t);
  fillSecondSite(h.context, 'retry@attachment.example');
  h.controls.failNext('ui.site.accountSave', '示例：账号保存失败');
  await h.context.saveSiteWithAccounts();
  const created = h.controls.site.getFixtures().sites.find(site => site.label === '附件第二站点');
  assert.equal(h.context.sitePendingTargetId, created.siteId);
  assert.equal(h.context.sitePendingAccounts.length, 1);
  assert.equal(h.$('siteDefinitionForm').hidden, false, '失败后必须提供可见的补存入口');
  assert.equal(h.$('siteDefinitionSave').textContent, '重试保存账号');
  assert.equal(h.controls.calls.filter(call => call.handler === 'ui.site.siteSave').length, 1);
  await h.context.saveSiteWithAccounts();
  assert.equal(h.controls.calls.filter(call => call.handler === 'ui.site.siteSave').length, 1, '补存不得再次创建站点');
  assert.equal(h.controls.calls.filter(call => call.handler === 'ui.site.accountSave').length, 2);
  assert.equal(h.context.sitePendingAccounts.length, 0);
  assert.equal(h.context.sitePendingTargetId, '');
  const updated = h.controls.site.getFixtures().sites.find(site => site.siteId === created.siteId);
  assert.deepEqual(plain(updated.accounts.map(account => account.label)), ['retry@attachment.example']);
});

test('登录并复查成功清除旧 auth_required 展示字段，且按 login → refresh → accounts 执行', async t => {
  const h = await harness(t);
  const before = h.controls.calls.length;
  const message = await h.context.siteAccountAction('login', 'acct_example3');
  assert.match(message, /登录成功 · 可签到/);
  const account = h.context.siteAccounts.find(row => row.id === 'acct_example3');
  assert.equal(account.state, 'claimable');
  assert.equal(account.hasSession, true);
  assert.equal(account.error, undefined, '成功响应不能继续携带上一次登录错误');
  assert.deepEqual(plain(h.controls.calls.slice(before).map(call => call.handler)), [
    'ui.site.login', 'ui.site.refresh', 'ui.site.accounts',
  ]);
});

test('自动签到每日标记通过真实设置接口保存，localStorage 不可用也不会暂停或重复启动', async t => {
  const h = await harness(t);
  h.context.activePage = 'checkin';
  Object.defineProperty(h.context.document, 'visibilityState', { configurable: true, value: 'visible' });
  h.context.siteAutoLoaded = true;
  h.context.siteLoaded = true;
  h.context.siteAccounts = h.controls.site.getFixtures().accounts;
  h.context.siteReadFailed = false;
  h.context.siteBatch = null;
  h.context.siteBusy.clear();
  h.context.siteLoading = false;
  h.context.siteSaving = false;
  h.context.siteBrowserRunning = false;
  h.context.siteAutoStarting = false;
  h.context.siteInlineAdd = false;
  h.context.siteInlineAccount = null;
  h.$('siteDefinitionForm').hidden = true;
  h.context.siteSettings = { enabled: true, mode: 'daily', time: '09:00', lastAttemptDate: null };
  Object.defineProperty(h.context, 'localStorage', { configurable: true, get() { throw new Error('storage disabled'); } });
  let starts = 0;
  h.context.runSiteBatch = async () => { starts++;
  };
  await h.context.checkSiteAuto();
  const today = new Date();
  const date = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
  assert.equal(starts, 1);
  assert.equal(h.context.siteSettings.lastAttemptDate, date);
  assert.equal(h.controls.site.getFixtures().settings.lastAttemptDate, date);
  await h.context.checkSiteAuto();
  assert.equal(starts, 1, '同一天不得重复启动');
});

test('自动签到设置保存失败保留草稿且不改生效值，随后可原样重试成功', async t => {
  const h = await harness(t);
  h.context.activePage = 'settings';
  h.context.renderSiteSettings();
  h.$('siteAutoEnabled').checked = true;
  h.$('siteAutoMode').value = 'time';
  h.$('siteAutoTime').value = '08:37';
  const proxyBefore = plain((await h.invoke('ui.getState', {})).config);
  h.controls.failNext('ui.site.settingsSave', '示例：设置保存失败');
  await h.context.saveSiteSettings();
  assert.equal(h.$('siteAutoMessage').textContent, '保存失败，当前生效设置未改变；请重试。');
  assert.deepEqual(plain(h.controls.site.getFixtures().settings), { enabled: false, mode: 'daily', time: '09:00' });
  assert.deepEqual({
    enabled: h.$('siteAutoEnabled').checked, mode: h.$('siteAutoMode').value, time: h.$('siteAutoTime').value,
  }, { enabled: true, mode: 'time', time: '08:37' });
  assert.equal(h.$('siteAutoState').textContent, '已关闭');
  await h.context.saveSiteSettings();
  assert.deepEqual(plain(h.controls.site.getFixtures().settings), { enabled: true, mode: 'time', time: '08:37' });
  assert.equal(h.$('siteAutoState').textContent, '已开启 · 全局');
  assert.equal(h.$('siteAutoTimeField').hidden, false);
  assert.deepEqual(plain((await h.invoke('ui.getState', {})).config), proxyBefore);
});
