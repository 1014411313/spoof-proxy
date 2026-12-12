'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { bridgeScript } = require('./preview.cjs');

const html = fs.readFileSync(path.join(__dirname, '../pages/config.html'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function fixture(t) {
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
  t.after(() => { for (const timer of timers) clearTimeout(timer); });
  vm.runInContext(bridgeScript(), context);
  return {
    context,
    window: context.window,
    invoke: context.window.aicode.invoke,
    controls: context.window.previewControls,
  };
}

function pageFunction(name) {
  const start = html.search(new RegExp(`(?:^|\\n)(?:async )?function ${name}\\(`));
  assert.notEqual(start, -1, `缺少页面函数 ${name}`);
  let depth = 0, quote = '', escaped = false, begun = false;
  for (let index = start; index < html.length; index += 1) {
    const char = html[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === "'" || char === '"' || char === '`') { quote = char; continue; }
    if (char === '{') { depth += 1; begun = true; }
    else if (char === '}') {
      depth -= 1;
      if (begun && depth === 0) return html.slice(start, index + 1);
    }
  }
  assert.fail(`无法定位 ${name} 函数边界`);
}

async function pageHarness(t) {
  const h = fixture(t);
  const nodes = new Map();
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, {
      textContent: '', hidden: false, disabled: false, value: 0, max: 0, children: [],
      replaceChildren(...items) { this.children = items; },
      append(...items) { this.children.push(...items); },
    });
    return nodes.get(id);
  };
  const sites = await h.invoke('ui.site.sites', {});
  const accounts = await h.invoke('ui.site.accounts', {});
  Object.assign(h.context, {
    $, aicode: h.window.aicode, activePage: 'checkin',
    document: { visibilityState: 'visible', createElement: () => ({ textContent: '', className: '', append() {} }) },
    siteRecords: plain(sites.sites), siteAccounts: plain(accounts.accounts),
    siteBusy: new Set(), siteManualNeeded: new Set(), siteTokenGuide: new Set(),
    siteLoading: false, siteSaving: false, siteBrowserRunning: false, siteBatch: null,
    renderSiteAccounts() {}, toast() {},
    async autoSiteLoginFallback() { throw Error('成功路径不应打开浏览器兜底'); },
  });
  h.window.confirm = () => true;
  vm.runInContext('const siteBatchConcurrency=5;\n' + [
    'siteId', 'siteAccountId', 'siteAccountMatches', 'siteGroups', 'siteStatus', 'siteErrorLabel',
    'siteForeground', 'siteAccountAction', 'siteBatchAccountLabel', 'siteBatchResultOk', 'runSiteBatch',
  ].map(pageFunction).join('\n'), h.context);
  return { ...h, $, nodes };
}

function customConfig() {
  return {
    status: { method: 'GET', path: '/api/status' },
    claim: { method: 'POST', path: '/api/claim', body: { source: 'preview' } },
    tokenMode: 'bearer', fields: { canClaim: 'data.can_claim', claimed: 'data.claimed' },
  };
}

test('站点与账号使用页面要求的包装结构，默认 fixture 覆盖验收状态且不含真实目标或秘密', async t => {
  const { invoke, controls } = fixture(t);
  const { sites } = await invoke('ui.site.sites', {});
  const { accounts } = await invoke('ui.site.accounts', {});
  assert.ok(Array.isArray(sites) && Array.isArray(accounts));
  assert.equal(sites.length, 8);
  assert.deepEqual(plain(accounts.map(account => account.state)), [
    'claimable', 'claimed', 'needs_login', 'query_failed', 'result_pending', 'unknown', 'needs_login',
  ]);
  assert.ok(sites.every(site => new URL(site.origin).protocol === 'https:' && new URL(site.origin).hostname.endsWith('.example')));
  assert.ok(sites.every(site => Array.isArray(site.accounts) && site.id === site.siteId && site.browserUrl === site.origin + site.manualPath));
  assert.ok(accounts.every(account => account.hasCredential && account.capability === 'supported'));
  const exposed = JSON.stringify({ sites, accounts, fixtures: controls.site.getFixtures() });
  assert.doesNotMatch(exposed, /example-only-not-a-(?:credential|password)|person@example\.com/);
  assert.equal(accounts[0].loginName, '');
  assert.equal(accounts[2].loginName, 'p***@example.com');
  assert.deepEqual(plain(await invoke('ui.site.settings', {})), { settings: { enabled: false, mode: 'daily', time: '09:00' } });
});

test('按站点新增、编辑、账号保存、删除保护及空站删除均在本地生效并严格脱敏', async t => {
  const { invoke, controls } = fixture(t);
  const siteInput = {
    providerId: 'default', siteType: 'custom', label: '新增示例站', origin: 'https://new-site.example',
    manualPath: '/console/checkin', config: customConfig(),
  };
  const created = await invoke('ui.site.siteSave', { site: siteInput });
  assert.match(created.siteId, /^site_[a-z0-9]+$/);
  assert.equal(created.accounts.length, 0);
  const password = 'example-only-private-password';
  const account = await invoke('ui.site.accountSave', {
    account: { siteId: created.siteId, siteType: 'custom', label: '新增示例账号' },
    credential: { login: 'new-person@example.com', password },
  });
  assert.equal(account.hasCredential, true);
  assert.equal(account.state, 'not_checked');
  assert.ok((await invoke('ui.site.accounts', { siteId: created.siteId })).accounts.some(row => row.id === account.id));
  assert.ok((await invoke('ui.site.sites', {})).sites.find(row => row.siteId === created.siteId).accounts.some(row => row.id === account.id));
  assert.doesNotMatch(JSON.stringify(controls.calls), /example-only-private-password|new-person@example\.com/);
  const saveCall = controls.calls.find(call => call.handler === 'ui.site.accountSave');
  assert.deepEqual(plain(saveCall.args.credential), { login: '****', password: '****' });
  await assert.rejects(invoke('ui.site.siteDelete', { siteId: created.siteId }), { code: 'site_has_accounts' });
  const edited = await invoke('ui.site.siteSave', { site: { ...siteInput, siteId: created.siteId, label: '编辑后的示例站' } });
  assert.equal(edited.label, '编辑后的示例站');
  assert.equal((await invoke('ui.site.accountDelete', { accountId: account.id })).removed, true);
  assert.equal((await invoke('ui.site.siteDelete', { siteId: created.siteId })).removed, true);
  assert.equal((await invoke('ui.site.siteDelete', { siteId: 'site_exampleempty' })).removed, true);
  assert.ok(!(await invoke('ui.site.sites', {})).sites.some(site => ['site_exampleempty', created.siteId].includes(site.siteId)));
});

test('站点关联供应商后账号映射同步，供应商名称始终来自当前配置', async t => {
  const { invoke, context } = fixture(t);
  const created = await invoke('ui.site.siteSave', { site: {
    providerId: null, siteType: 'custom', label: '待关联示例站', origin: 'https://mapping.example', manualPath: '/', config: customConfig(),
  } });
  const account = await invoke('ui.site.accountSave', {
    account: { siteId: created.siteId, label: '待关联账号' }, credential: { token: 'example-only-token' },
  });
  assert.equal(account.providerId, null);
  await invoke('ui.site.siteSave', { site: {
    siteId: created.siteId, providerId: 'default', siteType: 'custom', label: created.label,
    origin: created.origin, manualPath: created.manualPath, config: customConfig(),
  } });
  assert.equal((await invoke('ui.site.accounts', {})).accounts.find(row => row.id === account.id).providerId, 'default');
  const state = await invoke('ui.getState', {});
  const config = plain(state.config);
  config.providers[0].name = '动态供应商示例名称';
  await invoke('ui.saveConfig', config);
  vm.runInContext(pageFunction('siteProviderRows'), context);
  context.state = { config: (await invoke('ui.getState', {})).config };
  const rows = plain(vm.runInContext('siteProviderRows()', context));
  assert.deepEqual(rows[0], ['default', '动态供应商示例名称']);
});

test('严格白名单、HTTPS、ID、供应商与凭据校验拒绝无效输入且不改列表', async t => {
  const { invoke } = fixture(t);
  const before = (await invoke('ui.site.sites', {}).then(result => result.sites)).length;
  const valid = { providerId: null, siteType: 'custom', label: '校验示例', origin: 'https://validate.example', manualPath: '/', config: customConfig() };
  await assert.rejects(invoke('ui.site.sites', { unknown: true }), /参数无效/);
  await assert.rejects(invoke('ui.site.siteSave', { site: { ...valid, unexpected: true } }), /参数无效/);
  await assert.rejects(invoke('ui.site.siteSave', { site: { ...valid, origin: 'http://validate.example' } }), { code: 'site_invalid' });
  await assert.rejects(invoke('ui.site.siteSave', { site: { ...valid, providerId: 'missing' } }), { code: 'site_invalid' });
  await assert.rejects(invoke('ui.site.siteDelete', { siteId: '../site_example1' }), { code: 'input_invalid' });
  await assert.rejects(invoke('ui.site.accountSave', {
    account: { siteId: 'site_example1', label: '非法凭据', unexpected: true }, credential: { token: 'example-only-token' },
  }), /参数无效/);
  await assert.rejects(invoke('ui.site.accountSave', {
    account: { siteId: 'site_example1', label: '掩码凭据' }, credential: { token: '****' },
  }), { code: 'credential_invalid' });
  await assert.rejects(invoke('ui.site.refresh', { accountId: 'not-an-account' }), { code: 'input_invalid' });
  assert.equal((await invoke('ui.site.sites', {})).sites.length, before);
});

test('refresh 幂等保持 fixture，不混淆未知、失败、需要登录与结果待确认', async t => {
  const { invoke, controls } = fixture(t);
  for (const [id, state] of [
    ['acct_example3', 'needs_login'], ['acct_example4', 'query_failed'],
    ['acct_example5', 'result_pending'], ['acct_example6', 'unknown'],
  ]) {
    const first = plain(await invoke('ui.site.refresh', { accountId: id }));
    const second = plain(await invoke('ui.site.refresh', { accountId: id }));
    assert.deepEqual(second, first, id);
    assert.equal(first.state, state, id);
  }
  const pending = await invoke('ui.site.claim', { accountId: 'acct_example5' });
  assert.equal(pending.state, 'result_pending');
  assert.equal(pending.submitError, 'timeout');
  const unknown = await invoke('ui.site.claim', { accountId: 'acct_example6' });
  assert.equal(unknown.state, 'unknown');
  controls.site.setState('acct_example6', 'claimable');
  assert.equal((await invoke('ui.site.refresh', { accountId: 'acct_example6' })).state, 'claimable');
});

test('登录先建立本地会话，复查得到固定可签到状态；AgentRouter 登录成功即签到', async t => {
  const { invoke } = fixture(t);
  assert.equal((await invoke('ui.site.accounts', {})).accounts.find(row => row.id === 'acct_example3').hasSession, false);
  assert.deepEqual(plain(await invoke('ui.site.login', { accountId: 'acct_example3' })), { state: 'logged_in' });
  const listed = (await invoke('ui.site.accounts', {})).accounts.find(row => row.id === 'acct_example3');
  assert.equal(listed.hasSession, true);
  assert.equal(listed.state, 'claimable');
  assert.equal((await invoke('ui.site.refresh', { accountId: 'acct_example3' })).state, 'claimable');
  const agent = await invoke('ui.site.login', { accountId: 'acct_example7' });
  assert.equal(agent.state, 'claimed');
  assert.equal(agent.result, 'signed');
  assert.equal((await invoke('ui.site.refresh', { accountId: 'acct_example7' })).state, 'claimed');
});

test('claim 只在可签到时转已签到，重复签到不改成其他状态', async t => {
  const { invoke } = fixture(t);
  const first = await invoke('ui.site.claim', { accountId: 'acct_example1' });
  assert.equal(first.state, 'claimed');
  assert.equal(first.result, 'signed');
  const second = await invoke('ui.site.claim', { accountId: 'acct_example1' });
  assert.equal(second.state, 'claimed');
  assert.equal(second.result, 'already_claimed');
  assert.equal((await invoke('ui.site.refresh', { accountId: 'acct_example1' })).state, 'claimed');
  assert.equal((await invoke('ui.site.claim', { accountId: 'acct_example4' })).state, 'query_failed');
});

test('settingsSave 独立保存，不调用或修改 proxy 配置，failNext 保持原子性', async t => {
  const { invoke, controls } = fixture(t);
  const before = plain((await invoke('ui.getState', {})).config);
  controls.failNext('ui.site.settingsSave', '示例：设置保存失败');
  await assert.rejects(invoke('ui.site.settingsSave', { settings: { enabled: true, mode: 'time', time: '08:30' } }), /设置保存失败/);
  assert.equal((await invoke('ui.site.settings', {})).settings.enabled, false);
  const saved = await invoke('ui.site.settingsSave', { settings: { enabled: true, mode: 'time', time: '08:30' } });
  assert.deepEqual(plain(saved), { settings: { enabled: true, mode: 'time', time: '08:30' } });
  assert.deepEqual(plain((await invoke('ui.getState', {})).config), before);
  assert.equal(controls.calls.some(call => call.handler === 'ui.saveConfig'), false);
  await invoke('ui.saveConfig', before);
  assert.equal((await invoke('ui.site.settings', {})).settings.time, '08:30');
  await assert.rejects(invoke('ui.site.settingsSave', { settings: { enabled: true, mode: 'time', time: '25:00' } }), { code: 'input_invalid' });
});

test('真实页面登录动作按 login → refresh → accounts 顺序更新列表', async t => {
  const h = await pageHarness(t);
  const account = h.context.siteAccounts.find(row => row.id === 'acct_example3');
  h.context.siteAccounts = [account];
  h.context.siteRecords = h.context.siteRecords.filter(site => site.siteId === account.siteId);
  const message = await h.context.siteAccountAction('login', account.id);
  assert.match(message, /登录成功 · 可签到/);
  assert.equal(h.context.siteAccounts[0].state, 'claimable');
  assert.deepEqual(plain(h.controls.calls.map(call => call.handler).filter(handler => handler.startsWith('ui.site.')).slice(-3)), [
    'ui.site.login', 'ui.site.refresh', 'ui.site.accounts',
  ]);
});

test('停止按钮立即结束等待，已并发的当前请求不伪称已撤销', async t => {
  const h = await pageHarness(t);
  h.context.siteAccounts = (await h.invoke('ui.site.accounts', {})).accounts.slice(0, 2).map(plain);
  h.context.siteRecords = h.context.siteRecords.filter(site => ['site_example1', 'site_example2'].includes(site.siteId));
  h.controls.delayNext('ui.site.claim', 250);
  const batch = h.context.runSiteBatch('claim', h.context.siteAccounts);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(h.context.siteBatch, '首个请求仍在运行');
  const started = Date.now();
  h.context.siteBatch.stopWaiting();
  await batch;
  assert.ok(Date.now() - started < 150, '停止不应继续等待当前请求');
  assert.equal(h.context.siteBatch, null);
  assert.match(h.$('siteBatchProgress').textContent, /已停止/);
  const claims = h.controls.calls.filter(call => call.handler === 'ui.site.claim');
  assert.deepEqual(plain(claims.map(call => call.args.accountId)).sort(), ['acct_example1', 'acct_example2'], '并行窗口内已启动的请求可以存在，但不能重复或无限追加');
});

test('批量任务最多五路并行，完成一个后立即补位', async t => {
  const h = await pageHarness(t);
  h.context.siteAccounts = (await h.invoke('ui.site.accounts', {})).accounts.map(plain);
  let active = 0, maxActive = 0, started = 0;
  h.context.siteAccountAction = async () => {
    started += 1; active += 1; maxActive = Math.max(maxActive, active);
    await new Promise(resolve => setTimeout(resolve, 30));
    active -= 1;
    return '签到完成 · 已签到';
  };
  await h.context.runSiteBatch('claim', h.context.siteAccounts);
  assert.equal(started, 7);
  assert.equal(maxActive, 5, '并行窗口固定为 5');
  assert.match(h.$('siteBatchProgress').textContent, /处理 7 \/ 7 项；成功 7 项，需处理 0 项/);
});

test('真实页面批量逻辑使用并行窗口，停止后不再追加账号', async t => {
  const h = await pageHarness(t);
  h.controls.site.setState('acct_example2', 'claimable');
  h.context.siteAccounts = (await h.invoke('ui.site.accounts', {})).accounts.slice(0, 2).map(plain);
  h.context.siteRecords = h.context.siteRecords.filter(site => ['site_example1', 'site_example2'].includes(site.siteId));
  h.controls.delayNext('ui.site.claim', 60);
  const batch = h.context.runSiteBatch('claim', h.context.siteAccounts);
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.ok(h.context.siteBatch, '首个延迟请求期间批量仍在运行');
  h.context.siteBatch.stopped = true;
  await batch;
  const claims = h.controls.calls.filter(call => call.handler === 'ui.site.claim');
  assert.deepEqual(plain(claims.map(call => call.args.accountId)).sort(), ['acct_example1', 'acct_example2']);
  assert.equal((await h.invoke('ui.site.refresh', { accountId: 'acct_example1' })).state, 'claimed');
  assert.equal((await h.invoke('ui.site.refresh', { accountId: 'acct_example2' })).state, 'claimed');
  assert.match(h.$('siteBatchProgress').textContent, /已停止 · 处理 2 \/ 2 项；成功 2 项，需处理 0 项。未开始的操作不会发送/);
});
