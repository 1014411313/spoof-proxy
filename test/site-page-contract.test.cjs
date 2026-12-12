'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createSiteAccounts } = require('../dist/site-accounts');

const html = fs.readFileSync(path.join(__dirname, '../pages/config.html'), 'utf8');
const functions = [
  'fillOptions', 'siteProviderRows', 'siteId', 'siteAccountId', 'siteAccountMatches',
  'siteGroups', 'siteStatus', 'siteErrorLabel', 'loadSiteAccounts', 'siteFormError', 'siteRelativePath', 'siteHttpsOrigin',
  'showSiteDefinition', 'siteRequestConfig', 'siteSavePayload', 'siteTypeFromOrigin', 'saveSiteDefinition', 'showSiteForm',
  'saveSiteAccount', 'forgetSiteRowDraft', 'siteForeground', 'siteAccountAction', 'siteBrowserData', 'siteBrowserResult',
];
const siteKeys = ['siteId', 'providerId', 'siteType', 'label', 'origin', 'manualPath', 'config', 'learnedClaim'];
const copy = (value) => JSON.parse(JSON.stringify(value));

function pageFunction(name) {
  const line = html.split('\n').find((row) => row.startsWith(`function ${name}(`) || row.startsWith(`async function ${name}(`));
  assert.ok(line, `页面缺少单行函数 ${name}`);
  new vm.Script(line);
  return line;
}

function node() {
  const label = { hidden: false };
  return {
    value: '', textContent: '', hidden: true, disabled: false, placeholder: '', children: [],
    append(child) { this.children.push(child); },
    replaceChildren() { this.children = []; },
    closest() { return label; },
    focus() {}, scrollIntoView() {},
  };
}

function harness({ respond, providers = [] } = {}) {
  let stored = null;
  const secrets = new Map();
  const invocations = [];
  const failures = [];
  const httpCalls = [];
  const nodes = new Map();
  const $ = (id) => {
    if (!nodes.has(id)) nodes.set(id, node());
    return nodes.get(id);
  };
  const dependencies = {
    store: {
      async read() { return stored; },
      async write(value) { stored = value; },
    },
    getProviders: () => providers,
    async hostCall(method, params) {
      if (method === 'host.secrets.get') return { value: secrets.get(params.key) };
      if (method === 'host.secrets.set') { secrets.set(params.key, params.value); return { ok: true }; }
      if (method === 'host.secrets.delete') { secrets.delete(params.key); return { ok: true }; }
      if (method === 'host.http.request' && respond) {
        httpCalls.push(copy(params));
        return respond(params);
      }
      assert.fail(`保存表单不应调用 ${method}`);
    },
  };
  const service = createSiteAccounts(dependencies);
  const routes = {
    'ui.site.siteSave': 'siteSave', 'ui.site.accountSave': 'save', 'ui.site.login': 'login', 'ui.site.refresh': 'refresh', 'ui.site.browserStatus': 'recordBrowserStatus', 'ui.site.browserIdentity': 'verifyBrowserIdentity',
    'ui.site.sites': 'siteList', 'ui.site.accounts': 'accounts',
  };
  const context = vm.createContext({
    $, URL, Set, TextEncoder, state: { config: { providers } }, activePage: 'checkin',
    siteRecords: [], siteAccounts: [], siteNames: {}, siteBusy: new Set(),
    siteLoading: false, siteSaving: false, siteBrowserRunning: false, siteBatch: null, siteManualNeeded: new Set(), siteTokenGuide: new Set(),
    siteEditing: null, siteDefinitionEditing: null, siteBrowser: null, siteInlineAccount: null, siteInlineAdd: false, siteRowDraft: {}, siteRowError: '', selectedSiteId: '', siteDetailOpen: false, workspaceSheetKind: '', siteRowDrafts: new Map(),
    siteLoaded: false, siteReadFailed: false, siteAutoLoaded: true, siteCountdownTimer: null,
    document: { visibilityState: 'visible', createElement: () => node() },
    window: { confirm: () => true },
    setInterval: () => 1,
    renderSiteAccounts() {}, checkSiteAuto() {}, toast() {}, openWorkspaceSheet() {}, closeWorkspaceSheet() {},
    aicode: {
      async invoke(method, payload) {
        assert.ok(routes[method], `未声明的页面调用 ${method}`);
        const input = copy(payload);
        invocations.push({ method, payload: input });
        try { return copy(await service[routes[method]](input)); }
        catch (error) { failures.push({ method, code: error.code || error.message }); throw error; }
      },
    },
  });
  vm.runInContext(functions.map(pageFunction).join('\n'), context);
  return {
    $, context, service, invocations, failures, secrets, httpCalls,
    restart() { return createSiteAccounts(dependencies); },
    calls(method) { return invocations.filter((entry) => entry.method === method); },
    snapshot() { return stored === null ? null : JSON.parse(stored); },
  };
}

function customConfig() {
  return {
    status: { method: 'GET', path: '/api/daily/status' },
    claim: { method: 'POST', path: '/api/daily/claim' },
    tokenMode: 'x-api-key',
    fields: { canClaim: 'data.daily.available', claimed: 'data.daily.done', reward: 'data.daily.reward' },
  };
}

async function createThroughPage(h, siteType = 'openminds') {
  const origins = {
    openminds: 'https://openminds.one',
    casa: 'https://apikey.casa',
    apifuli: 'https://apifuli.com',
    omniai: 'https://omniai.cc',
    xingchi: 'https://api.xingchiapi.com',
    king: 'https://ai.chatflowsai.com',
    agentrouter: 'https://agentrouter.org',
    custom: 'https://contract.example',
  };
  assert.ok(Object.hasOwn(origins, siteType), `未知站点类型 ${siteType}`);
  h.context.showSiteDefinition(null);
  h.$('siteName').value = '契约测试站点';
  h.$('siteOrigin').value = origins[siteType];
  h.$('siteManualPath').value = '/console/checkin';
  if (siteType === 'custom') {
    const config = customConfig();
    h.$('siteStatusMethod').value = config.status.method;
    h.$('siteStatusPath').value = config.status.path;
    h.$('siteClaimMethod').value = config.claim.method;
    h.$('siteClaimPath').value = config.claim.path;
    h.$('siteTokenMode').value = config.tokenMode;
    h.$('siteFields').value = JSON.stringify(config.fields);
  }
  await h.context.saveSiteDefinition();
  assert.deepEqual(h.failures, [], '页面保存必须被真实后端接受');
  assert.equal(h.calls('ui.site.siteSave').length, 1, h.$('siteDefinitionError').textContent);
  assert.equal(h.$('siteDefinitionForm').hidden, true, h.$('siteDefinitionError').textContent);
  assert.equal(h.context.siteRecords.length, 1, '保存后须通过真实 siteList 重新读取：' + JSON.stringify(h.invocations));
  return copy(h.context.siteRecords[0]);
}

function assertWhitelist(site) {
  assert.deepEqual(Object.keys(site).filter((key) => !siteKeys.includes(key)), [], '展示字段不得回传 siteSave');
}

for (const siteType of ['openminds', 'casa', 'apifuli', 'omniai', 'xingchi', 'king', 'agentrouter']) {
  test(`${siteType} 自动识别新建由真实后端保存，payload 不携带 config`, async () => {
    const h = harness();
    const saved = await createThroughPage(h, siteType);
    const payload = h.calls('ui.site.siteSave')[0].payload.site;
    assertWhitelist(payload);
    assert.equal(Object.hasOwn(payload, 'config'), false);
    assert.equal(saved.siteType, siteType);
    assert.equal(saved.manualPath, '/console/checkin');
    assert.equal(Object.hasOwn(h.snapshot().sites[0], 'config'), false);
  });
}

test('custom 新建把 manualPath 放在顶层，字段映射及 API 配置通过真实保存', async () => {
  const h = harness();
  const saved = await createThroughPage(h, 'custom');
  const payload = h.calls('ui.site.siteSave')[0].payload.site;
  assertWhitelist(payload);
  assert.equal(payload.manualPath, '/console/checkin');
  assert.equal(Object.hasOwn(payload.config, 'manualPath'), false);
  assert.deepEqual(payload.config, customConfig());
  assert.deepEqual(saved.config, customConfig());
  assert.deepEqual(h.snapshot().sites[0].config, customConfig());
});

for (const siteType of ['openminds', 'custom']) {
  test(`${siteType} 编辑真实 siteList 的展示对象只回传白名单并保留站点 ID`, async () => {
    const h = harness();
    const original = await createThroughPage(h, siteType);
    const listed = (await h.service.siteList())[0];
    assert.equal(listed.id, listed.siteId);
    assert.equal(listed.browserUrl, original.origin + '/console/checkin');
    assert.deepEqual(listed.accounts, []);
    await assert.rejects(h.service.siteSave({ site: listed }), { code: 'site_invalid' });
    h.context.showSiteDefinition(listed);
    h.$('siteInlineName').value = '编辑后的站点';
    await h.context.saveSiteDefinition();
    assert.deepEqual(h.failures, []);
    assert.equal(h.calls('ui.site.siteSave').length, 2);
    const payload = h.calls('ui.site.siteSave')[1].payload.site;
    assertWhitelist(payload);
    assert.equal(payload.siteId, original.siteId);
    const sites = await h.service.siteList();
    assert.equal(sites.length, 1);
    assert.equal(sites[0].siteId, original.siteId);
    assert.equal(sites[0].label, '编辑后的站点');
    if (siteType === 'custom') assert.deepEqual(sites[0].config, customConfig());
    else assert.equal(Object.hasOwn(payload, 'config'), false);
  });

  test(`${siteType} 未关联供应商的站点可新增账号并真实保存秘密`, async () => {
    const h = harness();
    const site = await createThroughPage(h, siteType);
    assert.equal(site.providerId, null);
    h.context.showSiteForm(null, site);
    assert.equal(h.context.siteInlineAdd, true, '点「＋」应直接展开行内新增，不打开二级面板');
    assert.equal(h.$('siteRowProvider').value, '');
    h.$('siteRowLabel').value = '独立网站账号';
    if (siteType === 'custom') h.$('siteRowToken').value = 'test-custom-token';
    else {
      h.$('siteRowLogin').value = 'person@example.com';
      h.$('siteRowPassword').value = 'original-password';
    }
    await h.context.saveSiteAccount();
    assert.deepEqual(h.failures, []);
    assert.equal(h.calls('ui.site.accountSave').length, 1, h.$('siteAccountError').textContent);
    const payload = h.calls('ui.site.accountSave')[0].payload;
    assert.equal(Object.hasOwn(payload.account, 'providerId'), false);
    assert.equal(payload.account.siteId, site.siteId);
    assert.equal(h.context.siteInlineAdd, false, '保存成功后行内新增应收起');
    const accounts = await h.service.accounts();
    assert.equal(accounts.length, 1);
    assert.equal(accounts[0].siteId, site.siteId);
    assert.equal(accounts[0].providerId, null);
    assert.equal(accounts[0].hasCredential, true);
    const secret = JSON.parse(h.secrets.get('site-account-v1-' + accounts[0].id));
    assert.deepEqual(secret, siteType === 'custom' ? { token: 'test-custom-token' } : { login: 'person@example.com', password: 'original-password' });
  });
}

test('旧账号更换密码不能自动发回掩码登录名，完整重输后才更新真实秘密', async () => {
  const h = harness();
  const site = await createThroughPage(h);
  const created = await h.service.save({ account: { siteId: site.siteId, label: '既有账号' }, credential: { login: 'person@example.com', password: 'original-password' } });
  await h.context.loadSiteAccounts();
  const account = h.context.siteAccounts.find((row) => row.id === created.id);
  assert.equal(account.loginName, 'p***@example.com');
  h.context.showSiteForm(account, site);
  h.$('siteRowPassword').value = 'replacement-password';
  await h.context.saveSiteAccount();
  assert.equal(h.calls('ui.site.accountSave').length, 0, '只改密码时不得回传后端提供的掩码');
  assert.equal(h.context.siteInlineAccount, created.id, '失败时内联编辑区应保持展开');
  assert.ok(h.$('siteAccountError').textContent);
  const key = 'site-account-v1-' + created.id;
  assert.equal(JSON.parse(h.secrets.get(key)).password, 'original-password');
  h.$('siteRowLogin').value = account.loginName;
  await h.context.saveSiteAccount();
  assert.equal(h.calls('ui.site.accountSave').length, 0, '手动复制掩码也必须被拦截');
  h.$('siteRowLogin').value = 'person@example.com';
  await h.context.saveSiteAccount();
  assert.deepEqual(h.failures, []);
  assert.equal(h.calls('ui.site.accountSave').length, 1);
  assert.deepEqual(h.calls('ui.site.accountSave')[0].payload.credential, { login: 'person@example.com', password: 'replacement-password' });
  assert.deepEqual(JSON.parse(h.secrets.get(key)), { login: 'person@example.com', password: 'replacement-password' });
});

test('新账号直接复查时先提示插件 API 登录，不发未经授权的状态请求', async () => {
  const h = harness();
  const site = await createThroughPage(h);
  const account = await h.service.save({ account: { siteId: site.siteId, label: '未登录账号' }, credential: { login: 'person@example.com', password: 'test-password' } });
  await h.context.loadSiteAccounts();
  const result = await h.context.siteAccountAction('refresh', account.id);
  assert.equal(result, '需要先登录并验证');
  assert.match(h.$('siteMessage').textContent, /先点击“登录并验证”/);
  assert.equal(h.httpCalls.length, 0);
  assert.equal(h.calls('ui.site.refresh').length, 0);
});

test('内置浏览器一键签到无需手填身份，身份由宿主与已保存账号比对', async () => {
  const h = harness();
  const site = await createThroughPage(h);
  const account = await h.service.save({ account: { siteId: site.siteId, label: '内置浏览器账号' }, credential: { login: 'person@example.com', password: 'test-password' } });
  assert.deepEqual(await h.service.verifyBrowserIdentity({ accountId: account.id, identity: 'person@example.com' }), { matches: true });
  assert.deepEqual(await h.service.verifyBrowserIdentity({ accountId: account.id, identity: 'other@example.com' }), { matches: false });
  assert.equal(h.httpCalls.length, 0);
});


test('登录超时替换旧auth_required缓存，只显示本次登录失败', async () => {
  const h = harness({ respond: () => { throw new Error('host call timeout: host.http.request'); } });
  const site = await createThroughPage(h);
  const account = await h.service.save({ account: { siteId: site.siteId, label: '登录账号' }, credential: { login: 'person@example.test', password: 'private-password' } });
  await h.service.refresh({ accountId: account.id });
  h.context.siteRecords = [site];
  h.context.siteAccounts = await h.service.accounts();
  const result = await h.context.siteAccountAction('login', account.id);
  assert.deepEqual(h.failures, []);
  assert.match(result, /超时/);
  assert.equal(Object.keys(h.context.siteAccounts[0].errors).length, 0);
  assert.equal(h.context.siteAccounts[0].error, 'timeout');
});





test('内置浏览器宿主 detail.value 返回结构被解析，tabId 与页面数据均可读取', () => {
  const h = harness();
  const page = { __siteBridge: 'v1', origin: 'https://contract.example', challenge: false, identities: [], candidates: [] };
  const evaluated = h.context.siteBrowserResult({ status: 'success', data: { ok: true, action: 'evaluate', tabId: 'tab-7', detail: { value: page }, error: null } });
  assert.deepEqual(JSON.parse(JSON.stringify(evaluated)), page);
  const opened = h.context.siteBrowserData({ status: 'success', data: { ok: true, action: 'newTab', tabId: 'tab-7', url: 'https://contract.example', detail: { tabId: 'tab-7' }, error: null } });
  assert.equal(opened.tabId, 'tab-7');
});


test('无供应商旧账号由页面关联供应商后保留 ID、状态和秘密，拒绝关联冲突', async () => {
  const h = harness({ providers: [{ id: 'p1' }, { id: 'p2' }] });
  const site = await createThroughPage(h);
  const account = await h.service.save({ account: { siteId: site.siteId, label: '已有账号' }, credential: { login: 'person@example.com', password: 'original-password' } });
  await h.service.refresh({ accountId: account.id });
  await h.context.loadSiteAccounts();
  const before = h.snapshot();
  const secretsBefore = [...h.secrets.entries()];
  h.context.showSiteForm(h.context.siteAccounts[0], site);
  h.$('siteRowProvider').value = 'p1';
  await h.context.saveSiteAccount();
  assert.deepEqual(h.failures, []);
  assert.equal(h.context.siteInlineAccount, null, h.$('siteAccountError').textContent);
  const updatedSite = (await h.service.siteList())[0];
  const updatedAccount = (await h.service.accounts())[0];
  assert.equal(updatedSite.siteId, site.siteId);
  assert.equal(updatedSite.providerId, 'p1');
  assert.equal(updatedAccount.id, account.id);
  assert.equal(updatedAccount.siteId, site.siteId);
  assert.equal(updatedAccount.providerId, 'p1');
  assert.deepEqual(h.snapshot().states, before.states);
  assert.deepEqual([...h.secrets.entries()], secretsBefore);
  const after = h.snapshot();
  await assert.rejects(h.service.save({ account: { id: account.id, siteId: site.siteId, providerId: 'p2', label: '冲突账号' } }), { code: 'account_invalid' });
  await assert.rejects(h.service.siteSave({ site: { ...after.sites[0], providerId: 'p2' } }), { code: 'site_has_accounts' });
  assert.deepEqual(h.snapshot(), after);
  assert.deepEqual([...h.secrets.entries()], secretsBefore);
});

for (const submission of ['success', 'timeout']) {
  test(`king 学习接口 ${submission} 真实提交保持单次 POST，重启保留 learnedClaim`, async () => {
    let claimed = false;
    const json = (data) => ({ status: 200, body: JSON.stringify({ code: 0, data }), truncated: false });
    const h = harness({
      respond(params) {
        const pathname = new URL(params.url).pathname;
        if (params.method === 'POST') {
          if (submission === 'timeout') throw new Error('request timeout');
          claimed = true;
          return json({ ok: true });
        }
        if (pathname === '/api/checkin/status') return json({ enabled: true, can_checkin: !claimed, claimed_today: claimed });
        if (pathname === '/api/v1/user/profile') return json({ id: 'contract-user', balance: 5 });
        if (pathname === '/api/v1/usage/dashboard/stats') return json({ today_requests: 1 });
        throw new Error('unexpected HTTP path');
      },
    });
    const site = await createThroughPage(h, 'king');
    const learnedClaim = { origin: site.origin, method: 'POST', path: '/api/user/checkin', body: { action: 'checkin' } };
    await h.service.siteSave({ site: { ...h.snapshot().sites[0], learnedClaim } });
    assert.deepEqual((await h.service.siteList())[0].learnedClaim, learnedClaim);
    const account = await h.service.save({ account: { siteId: site.siteId, label: '学习接口账号' }, credential: { login: 'person@example.com', password: 'test-password' } });
    h.secrets.set('site-account-v1-' + account.id, JSON.stringify({ login: 'person@example.com', password: 'test-password', sessionToken: 'test-session-token' }));
    const restarted = h.restart();
    const retained = (await restarted.siteList())[0];
    assert.equal(retained.siteType, 'king');
    assert.equal(Object.hasOwn(retained, 'config'), false);
    assert.deepEqual(retained.learnedClaim, learnedClaim);
    assert.equal(h.httpCalls.length, 0, '保存及重新加载不得提交签到');
    const result = await restarted.claim({ accountId: account.id });
    assert.deepEqual(h.httpCalls.map((call) => [call.method, new URL(call.url).pathname]), [
      ['GET', '/api/checkin/status'], ['GET', '/api/v1/user/profile'], ['GET', '/api/v1/usage/dashboard/stats'],
      ['POST', '/api/user/checkin'],
      ['GET', '/api/checkin/status'], ['GET', '/api/v1/user/profile'], ['GET', '/api/v1/usage/dashboard/stats'],
    ], '学习接口只能提交一次，提交异常后仅可 GET 复查，不能回退内置 POST');
    const post = h.httpCalls.filter((call) => call.method === 'POST');
    assert.equal(post.length, 1);
    assert.equal(new URL(post[0].url).origin, site.origin);
    assert.deepEqual(JSON.parse(post[0].body), learnedClaim.body);
    assert.equal(post[0].headers['Content-Type'], 'application/json');
    assert.equal(result.state, submission === 'success' ? 'claimed' : 'result_pending');
    assert.equal(result.submitError, submission === 'success' ? null : 'timeout');
    if (submission === 'timeout') assert.equal(result.manualRequired, true);
    const reloaded = h.restart();
    assert.deepEqual((await reloaded.siteList())[0].learnedClaim, learnedClaim);
    assert.equal((await reloaded.accounts())[0].state, result.state);
  });
}
