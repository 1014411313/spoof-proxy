'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSiteAccounts } = require('../dist/site-accounts');

function harness() {
  let directory = null;
  const secrets = new Map();
  const calls = [];
  let userId = 'user-1';
  let canCheckin = true;
  let httpResponder = null;
  const store = {
    async read() { return directory; },
    async write(value) { directory = value; },
  };
  async function hostCall(method, params) {
    if (method === 'host.secrets.get') return { value: secrets.get(params.key) };
    if (method === 'host.secrets.set') { secrets.set(params.key, params.value); return { ok: true }; }
    if (method === 'host.secrets.delete') { secrets.delete(params.key); return { ok: true }; }
    if (method === 'host.http.request') {
      const url = new URL(params.url);
      calls.push({ method: params.method, path: url.pathname, headers: params.headers, body: params.body });
      if (httpResponder) return httpResponder(params, url);
      let data;
      if (url.pathname === '/api/v1/auth/login') data = { code: 0, data: { access_token: 'session-token' } };
      else if (url.pathname === '/api/checkin/status') data = { code: 0, data: { enabled: true, can_checkin: canCheckin, checked_in_at: new Date().toISOString(), period_key: '2026-12-08', next_reset_at: '2026-12-09T12:00:00+08:00' } };
      else if (url.pathname === '/api/v1/user/profile') data = { code: 0, data: { id: userId, balance: 42 } };
      else if (url.pathname === '/api/v1/usage/dashboard/stats') data = { code: 0, data: { today_actual_cost: 1.25, today_requests: 3, today_tokens: 12 } };
      else if (url.pathname === '/api/checkin') { canCheckin = false; data = { code: 0, data: { amount: 50 } }; }
      else throw new Error('unexpected path');
      return { status: 200, body: JSON.stringify(data), truncated: false };
    }
    throw new Error('unexpected host method');
  }
  const service = createSiteAccounts({ hostCall, store, getProviders: () => [{ id: 'p1' }] });
  return { service, calls, secrets, setUserId(value) { userId = value; }, setCanCheckin(value) { canCheckin = value; }, setHttpResponder(value) { httpResponder = value; } };
}

test('账号秘密脱敏、站点查询显式触发且签到只提交一次', async () => {
  const h = harness();
  const account = await h.service.save({ account: { providerId: 'p1', siteType: 'king', label: '主账号' }, credential: { login: 'person@example.com', password: 'private-password' } });
  assert.equal(account.hasCredential, true);
  assert.equal(JSON.stringify(account).includes('private-password'), false);
  assert.equal((await h.service.accounts({ providerId: 'p1' }))[0].loginName, 'p***@example.com');
  assert.equal(h.calls.length, 0);

  await h.service.login({ accountId: account.id });
  const refreshed = await h.service.refresh({ accountId: account.id });
  assert.equal(refreshed.state, 'claimable');
  assert.equal(refreshed.dashboard.today_requests, 3);
  const result = await h.service.claim({ accountId: account.id });
  assert.equal(result.state, 'claimed');
  assert.equal(h.calls.filter(call => call.method === 'POST' && call.path === '/api/checkin').length, 1);
  assert.equal(h.calls.every(call => new URL('https://ai.chatflowsai.com' + call.path).origin === 'https://ai.chatflowsai.com'), true);
});

test('浏览器自动登录只返回当前账号保存的完整账密', async () => {
  const h = harness();
  const account = await h.service.save({ account: { providerId: 'p1', siteType: 'king', label: '自动登录' }, credential: { login: 'auto@example.com', password: 'auto-private-password' } });
  assert.deepEqual(await h.service.browserCredential({ accountId: account.id }), {
    available: true, login: 'auto@example.com', password: 'auto-private-password',
  });
  const tokenOnly = await h.service.save({ account: { providerId: 'p1', siteType: 'king', label: '仅令牌' }, credential: { sessionToken: 'existing-session' } });
  assert.deepEqual(await h.service.browserCredential({ accountId: tokenOnly.id }), { available: false });
  const renamed = await h.service.save({ account: { id: account.id, providerId: 'p1', siteType: 'king', label: '修改后的账号' }, credential: { password: 'changed-private-password' } });
  assert.equal(renamed.label, '修改后的账号');
  assert.deepEqual(await h.service.browserCredential({ accountId: account.id }), {
    available: true, login: 'auto@example.com', password: 'changed-private-password',
  });
});

test('站点当天 date 或 period_key 可确认已签到，不依赖缺失的 checked_in_at', async () => {
  for (const marker of [{ date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date()) }, { period_key: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date()) }]) {
    const h = harness();
    const account = await h.service.save({ account: { providerId: 'p1', siteType: 'king', label: '主账号' }, credential: { login: 'person@example.com', password: 'private-password' } });
    await h.service.login({ accountId: account.id });
    h.setHttpResponder((params, url) => {
      if (url.pathname === '/api/v1/user/profile') return { status: 200, body: JSON.stringify({ code: 0, data: { id: 'user-1', balance: 1 } }), truncated: false };
      if (url.pathname === '/api/checkin/status') return { status: 200, body: JSON.stringify({ code: 0, data: { enabled: true, checked_in: true, can_checkin: false, ...marker } }), truncated: false };
      if (url.pathname === '/api/v1/usage/dashboard/stats') return { status: 200, body: JSON.stringify({ code: 0, data: {} }), truncated: false };
      throw new Error('unexpected path');
    });
    assert.equal((await h.service.refresh({ accountId: account.id })).state, 'claimed');
  }
});

test('过期 checked_in 不判已签到，提交失败即便复查仍旧为真也只显示待确认', async () => {
  const h = harness();
  const account = await h.service.save({ account: { providerId: 'p1', siteType: 'king', label: '主账号' }, credential: { login: 'person@example.com', password: 'private-password' } });
  await h.service.login({ accountId: account.id });
  h.setHttpResponder((params, url) => {
    if (url.pathname === '/api/v1/user/profile') return { status: 200, body: JSON.stringify({ code: 0, data: { id: 'user-1', balance: 1 } }), truncated: false };
    if (url.pathname === '/api/checkin/status') return { status: 200, body: JSON.stringify({ code: 0, data: { enabled: true, checked_in: true, checked_in_at: '2020-01-01T00:00:00+08:00', can_checkin: true } }), truncated: false };
    if (url.pathname === '/api/v1/usage/dashboard/stats') return { status: 200, body: JSON.stringify({ code: 0, data: {} }), truncated: false };
    if (url.pathname === '/api/checkin') return { status: 500, body: 'upstream failed', truncated: false };
    throw new Error('unexpected path');
  });
  const refreshed = await h.service.refresh({ accountId: account.id });
  assert.notEqual(refreshed.state, 'claimed', '过期 checked_in 不能当作今日已签到');
  const claimed = await h.service.claim({ accountId: account.id });
  assert.equal(claimed.state, 'result_pending');
  assert.equal(claimed.submitError, 'http_error');
});

test('可签到账号无需先点登录，刷新与签到会按需自动建立 API 会话', async () => {
  const h = harness();
  const account = await h.service.save({ account: { providerId: 'p1', siteType: 'king', label: '自动会话' }, credential: { login: 'person@example.com', password: 'private-password' } });
  const refreshed = await h.service.refresh({ accountId: account.id });
  assert.equal(refreshed.state, 'claimable');
  assert.equal(h.calls.filter(call => call.path === '/api/v1/auth/login').length, 1, '刷新时应自动登录一次');
  const claimed = await h.service.claim({ accountId: account.id });
  assert.equal(claimed.state, 'claimed');
  assert.equal(h.calls.filter(call => call.method === 'POST' && call.path === '/api/checkin').length, 1);
  assert.equal(h.calls.filter(call => call.path === '/api/v1/auth/login').length, 1, '会话保存后不应重复登录');
});

test('账号身份变化时停止读取，不会把另一身份数据写入原账号', async () => {
  const h = harness();
  const account = await h.service.save({ account: { providerId: 'p1', siteType: 'king', label: '主账号' }, credential: { login: 'person@example.com', password: 'private-password' } });
  await h.service.login({ accountId: account.id });
  const first = await h.service.refresh({ accountId: account.id });
  assert.equal(first.state, 'claimable');
  h.setUserId('other-user');
  const second = await h.service.refresh({ accountId: account.id });
  assert.equal(second.state, 'query_failed');
  assert.equal(second.dashboard.balance, undefined);
  assert.equal(second.errors.status, 'identity_mismatch');
});

test('OpenMinds 仅更新 refreshToken 时合并保留原账号凭据', async () => {
  const h = harness();
  const site = await h.service.siteSave({ site: { siteType: 'openminds', label: 'OpenMinds' } });
  const account = await h.service.save({
    account: { siteId: site.siteId, label: '既有账号' },
    credential: { login: 'person@example.com', password: 'private-password', sessionToken: 'existing-session' },
  });
  const updated = await h.service.save({
    account: { id: account.id, siteId: site.siteId, label: '既有账号' },
    credential: { refreshToken: 'browser-refresh-token' },
  });
  const stored = JSON.parse(h.secrets.get('site-account-v1-' + account.id));
  assert.equal(stored.login === 'person@example.com', true);
  assert.equal(stored.password === 'private-password', true);
  assert.equal(stored.sessionToken === 'existing-session', true);
  assert.equal(stored.refreshToken === 'browser-refresh-token', true);
  assert.equal(updated.hasSession, true);

  const fallbackOnly = await h.service.save({
    account: { siteId: site.siteId, label: '仅 refreshToken' },
    credential: { refreshToken: 'fallback-refresh-token' },
  });
  assert.equal(fallbackOnly.hasCredential, true);
  assert.equal(fallbackOnly.hasSession, false);
  assert.equal((await h.service.login({ accountId: fallbackOnly.id })).state, 'needs_login');
  assert.equal((await h.service.claim({ accountId: fallbackOnly.id })).state, 'needs_login');
  assert.equal(h.calls.length, 0);
});

test('OpenMinds 登录仅在实际 API 会话验证成功后返回 logged_in', async () => {
  for (const profileStatus of [200, 401]) {
    const h = harness();
    h.setHttpResponder((params, url) => {
      if (url.pathname === '/api/v1/auth/login') return { status: 200, body: JSON.stringify({ code: 0, data: { access_token: 'login-session' } }), truncated: false };
      if (url.pathname === '/claim/api/status') return { status: 200, body: JSON.stringify({ code: 0, data: { can_checkin: true } }), truncated: false };
      if (url.pathname === '/api/v1/user/profile') return { status: profileStatus, body: JSON.stringify(profileStatus === 200 ? { code: 0, data: { id: 'verified-user' } } : { message: 'unauthorized' }), truncated: false };
      throw new Error('unexpected path');
    });
    const site = await h.service.siteSave({ site: { siteType: 'openminds', label: 'OpenMinds' } });
    const account = await h.service.save({
      account: { siteId: site.siteId, label: '账号' },
      credential: { login: 'person@example.com', password: 'private-password' },
    });
    const result = await h.service.login({ accountId: account.id });
    assert.equal(result.state, profileStatus === 200 ? 'logged_in' : 'needs_login');
    assert.equal(h.calls.some((call) => call.path === '/claim/api/status'), true);
    assert.equal(h.calls.some((call) => call.path === '/api/v1/user/profile'), true);
    const stored = JSON.parse(h.secrets.get('site-account-v1-' + account.id));
    assert.equal(Object.hasOwn(stored, 'sessionToken'), profileStatus === 200);
    assert.equal(stored.login === 'person@example.com' && stored.password === 'private-password', true);
  }
});

test('自定义 claim=null 使用前端账密字段通过登录接口签到', async () => {
  const h = harness();
  h.setHttpResponder((params, url) => {
    if (url.pathname !== '/custom/login') throw new Error('unexpected path');
    const body = JSON.parse(params.body);
    assert.equal(body.email === 'custom@example.com' && body.username === 'custom@example.com' && body.password === 'custom-password', true);
    return { status: 200, body: JSON.stringify({ success: true }), truncated: false };
  });
  const site = await h.service.siteSave({ site: {
    siteType: 'custom', label: '登录即签到', origin: 'https://custom.example',
    config: {
      status: { method: 'GET', path: '/api/status' }, claim: null, loginPath: '/custom/login',
      tokenMode: 'bearer', fields: { canClaim: 'can_claim' },
    },
  } });
  const account = await h.service.save({
    account: { siteId: site.siteId, label: '自定义账号' },
    credential: { login: 'custom@example.com', password: 'custom-password' },
  });
  const result = await h.service.claim({ accountId: account.id });
  assert.equal(result.state, 'claimed');
  assert.equal(result.result, 'signed');
  assert.deepEqual(h.calls.map((call) => [call.method, call.path]), [['POST', '/custom/login']]);
});

test('自定义签到接口接受无 body GET 并执行一次', async () => {
  let claimed = false;
  const h = harness();
  h.setHttpResponder((params, url) => {
    if (url.pathname === '/api/status') {
      return { status: 200, body: JSON.stringify({ can_claim: !claimed, claimed }), truncated: false };
    }
    if (url.pathname === '/api/checkin' && params.method === 'GET') {
      claimed = true;
      return { status: 200, body: JSON.stringify({ ok: true }), truncated: false };
    }
    throw new Error('unexpected path');
  });
  const site = await h.service.siteSave({ site: {
    siteType: 'custom', label: 'GET 签到', origin: 'https://custom.example',
    config: {
      status: { method: 'GET', path: '/api/status' }, claim: { method: 'GET', path: '/api/checkin' },
      tokenMode: 'bearer', fields: { canClaim: 'can_claim', claimed: 'claimed' },
    },
  } });
  await assert.rejects(h.service.siteSave({ site: {
    siteType: 'custom', label: '带 GET body', origin: 'https://custom.example',
    config: {
      status: { method: 'GET', path: '/api/status' }, claim: { method: 'GET', path: '/api/checkin', body: {} },
      tokenMode: 'bearer', fields: { canClaim: 'can_claim', claimed: 'claimed' },
    },
  } }), { code: 'site_invalid' });
  const account = await h.service.save({ account: { siteId: site.siteId, label: '账号' }, credential: { token: 'custom-token' } });
  const result = await h.service.claim({ accountId: account.id });
  const claimCall = h.calls.find((call) => call.path === '/api/checkin');
  assert.equal(result.state, 'claimed');
  assert.equal(claimCall?.method, 'GET');
  assert.equal(claimCall?.body, undefined);
  assert.equal(claimCall?.headers?.['Content-Type'], undefined);
});
