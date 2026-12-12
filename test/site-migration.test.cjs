'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSiteAccounts } = require('../dist/site-accounts');

function harness({ directory = null, secrets = [], respond } = {}) {
  let stored = directory === null ? null : JSON.stringify(directory);
  const secretValues = new Map(secrets);
  const calls = [];
  const secretCalls = [];
  const writes = [];
  const store = {
    async read() { return stored; },
    async write(value) { stored = value; writes.push(JSON.parse(value)); },
  };
  async function hostCall(method, params) {
    if (method.startsWith('host.secrets.')) {
      secretCalls.push({ method, ...params });
      if (method === 'host.secrets.get') return { value: secretValues.get(params.key) };
      if (method === 'host.secrets.set') { secretValues.set(params.key, params.value); return { ok: true }; }
      if (method === 'host.secrets.delete') { secretValues.delete(params.key); return { ok: true }; }
    }
    if (method === 'host.http.request') {
      calls.push(params);
      if (!respond) throw new Error('unexpected HTTP request');
      return respond(params);
    }
    throw new Error('unexpected host method');
  }
  function create() {
    return createSiteAccounts({ hostCall, store, getProviders: () => [{ id: 'p1' }, { id: 'p2' }] });
  }
  return {
    service: create(), create, calls, secretCalls, secrets: secretValues, writes,
    snapshot() { return stored === null ? null : JSON.parse(stored); },
  };
}

function json(body) {
  return { status: 200, body: JSON.stringify(body), truncated: false };
}

function customSite(overrides = {}) {
  return {
    providerId: 'p1', siteType: 'custom', label: '自定义站点', origin: 'https://custom.example',
    config: {
      status: { method: 'GET', path: '/v2/daily/status?scope=self' },
      claim: { method: 'POST', path: '/v2/daily/claim' },
      tokenMode: 'bearer',
      fields: {
        canClaim: 'payload.daily.available', claimed: 'payload.daily.done',
        enabled: 'payload.daily.enabled', reward: 'payload.daily.amount',
        nextReset: 'payload.daily.resetsAt',
      },
    },
    ...overrides,
  };
}

function customStatus(claimed = false) {
  return {
    payload: {
      daily: {
        available: !claimed, done: claimed, enabled: true, amount: 7.5,
        resetsAt: '2030-01-02T12:00:00+08:00',
      },
    },
  };
}

async function addCustom(h, site = customSite()) {
  const savedSite = await h.service.siteSave({ site });
  const token = 'custom-test-secret-token';
  const account = await h.service.save({
    account: { siteId: savedSite.siteId, label: 'Token 账号' }, credential: { token },
  });
  return { site: savedSite, account, token };
}

function rejectsCode(code) {
  return (error) => error && error.code === code;
}

test('空存储不产生预置站点、账号、秘密或网络请求', async () => {
  const h = harness();
  assert.deepEqual(await h.service.siteList(), []);
  assert.deepEqual(await h.service.siteList({ providerId: 'p1' }), []);
  assert.deepEqual(await h.service.accounts(), []);
  assert.equal(h.writes.length, 0);
  assert.equal(h.secretCalls.length, 0);
  assert.equal(h.calls.length, 0);
});

test('v1 按站点迁移一次，保留账号 ID、状态、identityId 和原秘密键，不创建用户', async () => {
  const accountId = 'acct_legacy_primary';
  const otherId = 'acct_legacy_secondary';
  const originalSecret = JSON.stringify({ login: 'legacy@example.com', password: 'legacy-password', sessionToken: 'legacy-session' });
  const state = {
    state: 'claimable', checkedAt: '2026-12-08T04:00:00.000Z',
    status: { enabled: true, can_checkin: true, reward: 5 }, dashboard: { balance: 42 },
    errors: {}, nextResetAt: '2026-12-09T04:00:00.000Z', resetBasis: 'server',
  };
  const h = harness({
    directory: {
      schemaVersion: 1,
      accounts: [
        { id: accountId, providerId: 'p1', siteType: 'king', label: '旧主账号', enabled: true, identityId: 'legacy-user' },
        { id: otherId, providerId: 'p1', siteType: 'king', label: '旧副账号', enabled: false, identityId: 'legacy-other-user' },
      ],
      states: { [accountId]: state },
    },
    secrets: [['site-account-v1-' + accountId, originalSecret]],
    respond(params) {
      const path = new URL(params.url).pathname;
      assert.equal(params.method, 'GET');
      assert.equal(params.headers.Authorization, 'Bearer legacy-session');
      if (path === '/api/checkin/status') return json({ code: 0, data: { enabled: true, can_checkin: true } });
      if (path === '/api/v1/user/profile') return json({ code: 0, data: { id: 'legacy-user', balance: 42 } });
      if (path === '/api/v1/usage/dashboard/stats') return json({ code: 0, data: { today_requests: 3 } });
      assert.fail('迁移账号不应触发登录、注册或其他未声明请求');
    },
  });

  const sites = await h.service.siteList({ providerId: 'p1' });
  assert.equal(sites.length, 1);
  assert.equal(sites[0].siteType, 'king');
  assert.equal(sites[0].providerId, 'p1');
  assert.deepEqual(sites[0].accounts.map((account) => account.id), [accountId, otherId]);
  const accounts = await h.service.accounts({ siteId: sites[0].siteId, providerId: 'p1' });
  assert.equal(accounts[0].state, state.state);
  assert.deepEqual(accounts[0].cache, state);
  assert.equal(accounts[0].hasCredential, true);
  assert.equal(accounts[0].hasSession, true);
  assert.equal(accounts[0].loginName, 'l***@example.com');
  assert.deepEqual(await h.service.accounts({ providerId: 'p2' }), []);
  assert.equal(h.calls.length, 0);

  const migrated = h.snapshot();
  assert.equal(migrated.schemaVersion, 2);
  assert.equal(migrated.sites.length, 1);
  assert.deepEqual(migrated.accounts.map((account) => account.id), [accountId, otherId]);
  assert.deepEqual(migrated.accounts.map((account) => account.identityId), ['legacy-user', 'legacy-other-user']);
  assert.deepEqual(migrated.accounts.map((account) => account.enabled), [true, false]);
  assert.equal(migrated.accounts.every((account) => account.siteId === sites[0].siteId), true);
  assert.deepEqual(migrated.states[accountId], state);
  assert.equal(h.writes.length, 1);
  assert.equal(h.secrets.get('site-account-v1-' + accountId), originalSecret);
  assert.equal(h.secretCalls.every((call) => call.method === 'host.secrets.get'), true);

  const restarted = h.create();
  assert.equal((await restarted.siteList())[0].siteId, sites[0].siteId);
  assert.equal(h.writes.length, 1);
  assert.equal((await restarted.refresh({ accountId })).state, 'claimable');
  assert.equal(h.snapshot().accounts[0].identityId, 'legacy-user');
  assert.equal(h.secrets.get('site-account-v1-' + accountId), originalSecret);
  assert.equal(h.calls.length, 3);
  for (const secret of ['legacy@example.com', 'legacy-password', 'legacy-session']) {
    assert.equal(JSON.stringify(sites).includes(secret), false);
    assert.equal(JSON.stringify(accounts).includes(secret), false);
  }
});

test('旧 save 签名与 siteId 新签名复用站点，provider 关联和账号 ID 保持可查询', async () => {
  const h = harness();
  const old = await h.service.save({
    account: { providerId: 'p1', siteType: 'king', label: '旧签名' },
    credential: { login: 'person@example.com', password: 'test-password' },
  });
  const [site] = await h.service.siteList({ providerId: 'p1' });
  const updated = await h.service.save({ account: { id: old.id, siteId: site.siteId, label: '新签名更新' } });
  assert.equal(updated.id, old.id);
  assert.equal(updated.hasCredential, true);
  assert.equal(updated.providerId, 'p1');
  assert.equal(updated.siteId, site.siteId);
  assert.equal((await h.service.siteList()).length, 1);
  assert.deepEqual((await h.service.accounts({ siteId: site.siteId, providerId: 'p1' })).map((account) => account.id), [old.id]);
  assert.deepEqual(await h.service.siteList({ providerId: 'p2' }), []);
  assert.equal(h.calls.length, 0);
});

for (const tokenMode of ['bearer', 'x-api-key']) {
  test(`custom 配置和字段映射可用，${tokenMode} token 仅持久化到 host.secrets`, async () => {
    const definition = customSite();
    definition.config.tokenMode = tokenMode;
    const h = harness({ respond: () => json(customStatus()) });
    const { site, account, token } = await addCustom(h, definition);
    assert.equal(h.calls.length, 0);
    assert.deepEqual(site.config, definition.config);
    assert.equal(h.secrets.size, 1);
    assert.equal(JSON.parse(h.secrets.get('site-account-v1-' + account.id)).token, token);
    assert.equal(h.secretCalls.filter((call) => call.method === 'host.secrets.set').length, 1);

    const sites = await h.service.siteList({ providerId: 'p1' });
    const accounts = await h.service.accounts({ siteId: site.siteId });
    for (const output of [site, account, sites, accounts, h.snapshot()]) {
      assert.equal(JSON.stringify(output).includes(token), false);
    }
    assert.equal(accounts[0].hasCredential, true);
    assert.equal(accounts[0].hasSession, true);
    assert.equal((await h.service.login({ accountId: account.id, siteId: site.siteId })).state, 'logged_in');
    const refreshed = await h.service.refresh({ accountId: account.id });
    assert.equal(refreshed.state, 'claimable');
    assert.deepEqual(refreshed.status, {
      can_checkin: true, claimed_today: false, enabled: true, reward: 7.5,
      next_reset_at: '2030-01-02T04:00:00.000Z',
    });
    assert.equal(refreshed.nextResetAt, '2030-01-02T04:00:00.000Z');
    assert.equal(refreshed.resetBasis, 'server');
    assert.equal(h.calls.length, 2);
    for (const call of h.calls) {
      assert.equal(call.url, 'https://custom.example/v2/daily/status?scope=self');
      assert.equal(call.method, 'GET');
      assert.equal(call.headers[tokenMode === 'bearer' ? 'Authorization' : 'x-api-key'], tokenMode === 'bearer' ? 'Bearer ' + token : token);
      assert.equal(call.headers[tokenMode === 'bearer' ? 'x-api-key' : 'Authorization'], undefined);
    }
  });
}

test('浏览器复查只记录受限签到状态，不发送站点请求并标注状态来源', async () => {
  const h = harness();
  const site = await h.service.siteSave({ site: { siteType: 'openminds', label: '浏览器复查站点' } });
  const account = await h.service.save({ account: { siteId: site.siteId, label: '已网页登录账号' } });
  const result = await h.service.recordBrowserStatus({ accountId: account.id, siteId: site.siteId, state: 'claimed' });
  assert.equal(result.state, 'claimed');
  assert.equal(result.statusSource, 'browser');
  assert.deepEqual(result.cache.status, { claimed_today: true, checked_in: true, can_checkin: false });
  assert.equal(h.snapshot().states[account.id].source, 'browser');
  assert.equal(h.calls.length, 0);
  await assert.rejects(h.service.recordBrowserStatus({ accountId: account.id, siteId: site.siteId, state: 'needs_login' }), rejectsCode('input_invalid'));
  assert.equal(h.calls.length, 0);
});

test('OpenMinds 使用 /api/v1/auth/login 保存 access token 会话', async () => {
  const h = harness({ respond: params => {
    assert.equal(params.timeout, 30);
    const path = new URL(params.url).pathname;
    const body = params.body === undefined ? null : JSON.parse(params.body);
    if (path === '/api/v1/auth/login') {
      assert.equal(params.method, 'POST');
      assert.deepEqual(Object.keys(body).sort(), ['email', 'password']);
      assert.equal(typeof body.email, 'string');
      assert.equal(typeof body.password, 'string');
      assert.ok(body.email.length > 0);
      assert.ok(body.password.length > 0);
      assert.equal(params.headers.Authorization, undefined);
      return json({ access_token: 'api-token' });
    }
    if (path === '/claim/api/status') {
      assert.equal(params.method, 'GET');
      assert.ok(/^Bearer \S+$/.test(params.headers.Authorization));
      assert.equal(body, null);
      return json({ can_checkin: true, claimed_today: false, enabled: true });
    }
    if (path === '/api/v1/user/profile') {
      assert.equal(params.method, 'GET');
      assert.ok(/^Bearer \S+$/.test(params.headers.Authorization));
      assert.equal(body, null);
      return json({ id: 'openminds-user-17' });
    }
    if (path === '/api/v1/usage/dashboard/stats') {
      assert.equal(params.method, 'GET');
      assert.ok(/^Bearer \S+$/.test(params.headers.Authorization));
      assert.equal(body, null);
      return json({});
    }
    assert.fail('OpenMinds 登录集成不应请求未声明端点');
  } });
  const site = await h.service.siteSave({ site: { siteType: 'openminds', label: 'OpenMinds' } });
  const account = await h.service.save({ account: { siteId: site.siteId, label: '账号' }, credential: { login: 'person@example.test', password: 'private-password' } });
  const result = await h.service.login({ accountId: account.id });
  assert.equal(result.state, 'logged_in');
  assert.deepEqual(h.calls.map((call) => ({
    path: new URL(call.url).pathname,
    method: call.method,
    hasAuthorization: typeof call.headers.Authorization === 'string' && call.headers.Authorization.length > 0,
  })), [
    { path: '/api/v1/auth/login', method: 'POST', hasAuthorization: false },
    { path: '/claim/api/status', method: 'GET', hasAuthorization: true },
    { path: '/api/v1/user/profile', method: 'GET', hasAuthorization: true },
    { path: '/api/v1/usage/dashboard/stats', method: 'GET', hasAuthorization: true },
  ]);
  const saved = JSON.parse(h.secrets.get('site-account-v1-' + account.id));
  assert.equal(saved.sessionToken, 'api-token');
  assert.equal(saved.userId, undefined);
});

test('OpenMinds 登录超时不保存会话，且 2FA 响应不误报登录成功', async () => {
  for (const [respond, expectedError] of [[() => { throw new Error('host call timeout: host.http.request'); }, 'timeout'], [() => json({ require_2fa: true }), 'verification_required']]) {
    const h = harness({ respond });
    const site = await h.service.siteSave({ site: { siteType: 'openminds', label: 'OpenMinds' } });
    const account = await h.service.save({ account: { siteId: site.siteId, label: '账号' }, credential: { login: 'person@example.test', password: 'private-password' } });
    const result = await h.service.login({ accountId: account.id });
    assert.equal(result.state, 'needs_login');
    assert.equal(result.error, expectedError);
    assert.equal(JSON.parse(h.secrets.get('site-account-v1-' + account.id)).sessionToken, undefined);
  }
});

test('内置模板登录被 Turnstile 拦截时返回 verification_required，不误报为凭据错误', async () => {
  const h = harness({ respond: () => ({ status: 400, body: JSON.stringify({ code: 400, reason: 'TURNSTILE_VERIFICATION_FAILED', message: 'verification required' }), truncated: false }) });
  const site = await h.service.siteSave({ site: { siteType: 'openminds', label: '验证站点' } });
  const account = await h.service.save({ account: { siteId: site.siteId, label: '临时账号' }, credential: { login: 'example@example.test', password: 'placeholder-password' } });
  const result = await h.service.login({ accountId: account.id });
  assert.equal(result.state, 'needs_login');
  assert.equal(result.error, 'verification_required');
  assert.deepEqual(h.calls.map((call) => new URL(call.url).pathname), ['/api/v1/auth/login']);
  assert.deepEqual(JSON.parse(h.calls[0].body), { email: 'example@example.test', password: 'placeholder-password' });
});

test('custom 拒绝 HTTP origin、跨源及可绕过同源约束的路径，失败无持久化或请求', async () => {
  const invalidSites = [
    customSite({ origin: 'http://custom.example' }),
    customSite({ origin: 'https://person:password@custom.example' }),
  ];
  for (const endpoint of ['status', 'claim']) {
    for (const path of ['https://outside.example/api', '//outside.example/api', '/\\outside.example/api', '/%2f%2foutside.example/api', '/api#fragment']) {
      const site = customSite();
      site.config[endpoint].path = path;
      invalidSites.push(site);
    }
  }
  for (const site of invalidSites) {
    const h = harness();
    await assert.rejects(h.service.siteSave({ site }), rejectsCode('site_invalid'));
    assert.deepEqual(await h.service.siteList(), []);
    assert.equal(h.writes.length, 0);
    assert.equal(h.secretCalls.length, 0);
    assert.equal(h.calls.length, 0);
  }
});

test('custom 先查状态，只有显式 claim 发起一次 JSON POST，并发重复领取不重复提交', async () => {
  let claimed = false;
  const h = harness({
    respond(params) {
      const url = new URL(params.url);
      assert.equal(url.origin, 'https://custom.example');
      if (url.pathname === '/v2/daily/status') {
        assert.equal(params.method, 'GET');
        return json(customStatus(claimed));
      }
      assert.equal(url.pathname, '/v2/daily/claim');
      assert.equal(params.method, 'POST');
      assert.equal(params.headers['Content-Type'], 'application/json');
      assert.deepEqual(JSON.parse(params.body), {});
      claimed = true;
      return json({ ok: true });
    },
  });
  const { account } = await addCustom(h);
  assert.equal((await h.service.refresh({ accountId: account.id })).state, 'claimable');
  assert.equal(h.calls.some((call) => call.method === 'POST'), false);
  const start = h.calls.length;
  const results = await Promise.all([
    h.service.claim({ accountId: account.id }), h.service.claim({ accountId: account.id }),
  ]);
  assert.equal(results.every((result) => result.state === 'claimed'), true);
  assert.deepEqual(h.calls.slice(start).map((call) => call.method), ['GET', 'POST', 'GET', 'GET']);
  assert.equal(h.calls.filter((call) => call.method === 'POST').length, 1);
});

test('custom 状态查询失败阻止提交；提交超时只复查状态，不自动重试 POST', async () => {
  for (const failure of ['status', 'submit']) {
    const h = harness({
      respond(params) {
        if (params.method === 'GET') {
          if (failure === 'status') throw new Error('network unavailable');
          return json(customStatus());
        }
        throw new Error('request timeout');
      },
    });
    const { account } = await addCustom(h);
    const result = await h.service.claim({ accountId: account.id });
    assert.equal(result.state, failure === 'status' ? 'query_failed' : 'result_pending');
    assert.equal(result.manualRequired, true);
    assert.deepEqual(h.calls.map((call) => call.method), failure === 'status' ? ['GET'] : ['GET', 'POST', 'GET']);
    assert.equal(h.calls.filter((call) => call.method === 'POST').length, failure === 'status' ? 0 : 1);
    if (failure === 'submit') assert.equal(result.submitError, 'timeout');
  }
});

test('有账号的站点不能删除，拒绝后 provider 查询和秘密保持完整，先删账号后可删站点', async () => {
  const h = harness();
  const { site, account, token } = await addCustom(h);
  const before = h.snapshot();
  await assert.rejects(h.service.siteRemove({ siteId: site.siteId }), rejectsCode('site_has_accounts'));
  assert.deepEqual(h.snapshot(), before);
  assert.equal((await h.service.siteList({ providerId: 'p1' }))[0].siteId, site.siteId);
  assert.equal((await h.service.accounts({ providerId: 'p1', siteId: site.siteId }))[0].id, account.id);
  assert.equal(JSON.parse(h.secrets.get('site-account-v1-' + account.id)).token, token);
  await h.service.remove({ accountId: account.id, siteId: site.siteId });
  assert.equal(h.secrets.has('site-account-v1-' + account.id), false);
  await h.service.siteRemove({ siteId: site.siteId });
  assert.deepEqual(await h.service.siteList(), []);
  assert.deepEqual(await h.service.accounts(), []);
  assert.equal(h.calls.length, 0);
});
