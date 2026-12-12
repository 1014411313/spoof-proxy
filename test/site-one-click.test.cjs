'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const readline = require('node:readline');
const { execFileSync } = require('node:child_process');
const { spawn } = require('node:child_process');
const { createSiteAccounts } = require('../dist/site-accounts');
const { SecretCipher } = require('../dist/secret-cipher');
const { ConfigStore } = require('../dist/config-store');

function harness(respond, secretCipher = null) {
  const secrets = new Map();
  const calls = [];
  let directory = null;
  const service = createSiteAccounts({
    secretCipher,
    store: { async read() { return directory; }, async write(value) { directory = value; } },
    getProviders: () => [{ id: 'p1' }],
    async hostCall(method, params) {
      if (method === 'host.secrets.get') return { value: secrets.get(params.key) };
      if (method === 'host.secrets.set') { secrets.set(params.key, params.value); return { ok: true }; }
      if (method === 'host.secrets.delete') { secrets.delete(params.key); return { ok: true }; }
      if (method === 'host.http.request') {
        calls.push(params);
        return respond(params, calls.filter((call) => call === params).length);
      }
      throw new Error('unexpected host method');
    },
  });
  return { service, secrets, calls };
}

function response(status, body) {
  return { status, body: typeof body === 'string' ? body : JSON.stringify(body), truncated: false };
}

function pathOf(call) { return new URL(call.url).pathname; }

async function addAccount(service, siteType, credential) {
  return service.save({ account: { providerId: 'p1', siteType, label: '测试账号' }, credential });
}

test('OpenMinds 无 session 时自动账密登录，再刷新并签到', async () => {
  let claimed = false;
  const h = harness(async (params) => {
    const pathname = pathOf(params);
    if (pathname === '/api/v1/auth/login') return response(200, { code: 0, data: { access_token: 'openminds-session' } });
    if (pathname === '/claim/api/status') return response(200, { code: 0, data: { enabled: true, can_checkin: !claimed, checked_in: claimed, checked_in_at: claimed ? '2026-12-10T00:00:00+08:00' : null } });
    if (pathname === '/claim/api/daily') { claimed = true; return response(200, { code: 0, data: {} }); }
    if (pathname === '/api/v1/user/profile') return response(200, { code: 0, data: { id: 'user-openminds' } });
    if (pathname === '/api/v1/usage/dashboard/stats') return response(200, { code: 0, data: {} });
    throw new Error(pathname);
  });
  const account = await addAccount(h.service, 'openminds', { login: 'person@example.com', password: 'password' });
  assert.equal(JSON.parse(h.secrets.get('site-account-v1-' + account.id)).sessionToken, undefined);
  const result = await h.service.claim({ accountId: account.id });
  assert.equal(result.state, 'claimed');
  const paths = h.calls.map(pathOf);
  assert.ok(paths.indexOf('/api/v1/auth/login') < paths.indexOf('/claim/api/daily'));
  assert.equal(paths.filter((path) => path === '/api/v1/auth/login').length, 1);
  assert.equal(paths.filter((path) => path === '/claim/api/daily').length, 1);
  assert.equal(JSON.parse(h.secrets.get('site-account-v1-' + account.id)).sessionToken, 'openminds-session');
});

test('星驰 JWT 过期后 refreshToken 加密续期、写回并只重试一次', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spoof-site-refresh-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const cipher = new SecretCipher(dir, null, ConfigStore);
  let oldTokenCalls = 0;
  let newTokenCalls = 0;
  const h = harness(async (params) => {
    const pathname = pathOf(params);
    const auth = params.headers?.Authorization;
    if (pathname === '/api/v1/auth/refresh') {
      assert.deepEqual(JSON.parse(params.body), { refresh_token: 'old-refresh-token' });
      return response(200, { code: 0, data: { access_token: 'new-web-jwt', refresh_token: 'new-refresh-token' } });
    }
    if (pathname === '/api/v1/user/checkin') {
      if (auth === 'Bearer expired-web-jwt') { oldTokenCalls++; return response(401, { message: 'expired' }); }
      if (auth === 'Bearer new-web-jwt') { newTokenCalls++; return response(200, { code: 0, data: { enabled: true, can_checkin: true, checked_in: false } }); }
    }
    if (pathname === '/api/v1/user/profile') return response(200, { code: 0, data: { id: 'user-xingchi' } });
    if (pathname === '/api/v1/usage/dashboard/stats') return response(200, { code: 0, data: {} });
    throw new Error(pathname + ':' + auth);
  }, cipher);
  const account = await addAccount(h.service, 'xingchi', { sessionToken: 'expired-web-jwt', refreshToken: 'old-refresh-token' });
  const storedBefore = h.secrets.get('site-account-v1-' + account.id);
  assert.equal(JSON.parse(storedBefore).enc, 'aes-256-gcm');
  assert.doesNotMatch(storedBefore, /expired-web-jwt|old-refresh-token/);
  const result = await h.service.refresh({ accountId: account.id });
  assert.equal(result.state, 'claimable');
  assert.equal(oldTokenCalls, 1);
  assert.equal(newTokenCalls, 1);
  assert.equal(h.calls.filter((call) => pathOf(call) === '/api/v1/auth/refresh').length, 1);
  const storedAfter = h.secrets.get('site-account-v1-' + account.id);
  assert.equal(JSON.parse(storedAfter).enc, 'aes-256-gcm');
  assert.doesNotMatch(storedAfter, /new-web-jwt|new-refresh-token/);
});

test('星驰 Turnstile 明确分类且不自动重试撞墙', async () => {
  const h = harness(async () => response(400, { reason: 'TURNSTILE verification failed' }));
  const account = await addAccount(h.service, 'xingchi', { login: 'person@example.com', password: 'password' });
  const result = await h.service.login({ accountId: account.id });
  assert.equal(result.state, 'needs_login');
  assert.equal(result.error, 'verification_required');
  assert.equal(result.message, '该站登录有人机验证，请用浏览器辅助登录或粘贴网页令牌');
  assert.equal(h.calls.filter((call) => pathOf(call) === '/api/v1/auth/login').length, 1);
});

test('OpenMinds 接受统一网页令牌字段，保存后可直接签到', async () => {
  let claimed = false;
  const h = harness(async (params) => {
    const pathname = pathOf(params);
    if (pathname === '/claim/api/status') return response(200, { code: 0, data: { enabled: true, can_checkin: !claimed, checked_in: claimed } });
    if (pathname === '/claim/api/daily') { claimed = true; return response(200, { code: 0, data: {} }); }
    if (pathname === '/api/v1/user/profile') return response(200, { code: 0, data: { id: 'openminds-token-user' } });
    if (pathname === '/api/v1/usage/dashboard/stats') return response(200, { code: 0, data: {} });
    throw new Error(pathname);
  });
  const account = await addAccount(h.service, 'openminds', { sessionToken: 'openminds-web-token', refreshToken: 'openminds-refresh' });
  assert.equal(account.hasSession, true);
  const saved = JSON.parse(h.secrets.get('site-account-v1-' + account.id));
  assert.equal(saved.sessionToken, 'openminds-web-token');
  assert.equal(saved.refreshToken, 'openminds-refresh');
  const result = await h.service.claim({ accountId: account.id });
  assert.equal(result.state, 'claimed');
  assert.equal(h.calls.some((call) => pathOf(call) === '/api/v1/auth/login'), false);
});

test('Custom 接受统一 sessionToken，保存后可签到；旧 token 同步映射', async () => {
  let claimed = false;
  const h = harness(async (params) => {
    const pathname = pathOf(params);
    if (pathname === '/api/status') return response(200, { can_claim: !claimed, claimed });
    if (pathname === '/api/claim') { claimed = true; return response(200, { ok: true }); }
    throw new Error(pathname);
  });
  const site = await h.service.siteSave({ site: {
    providerId: 'p1', siteType: 'custom', label: '自定义站点', origin: 'https://custom.example.com',
    config: {
      status: { method: 'GET', path: '/api/status' }, claim: { method: 'POST', path: '/api/claim' },
      tokenMode: 'bearer', fields: { canClaim: 'can_claim', claimed: 'claimed' },
    },
  } });
  const account = await h.service.save({ account: { siteId: site.id, label: '网页令牌' }, credential: { sessionToken: 'custom-web-token', refreshToken: 'custom-refresh' } });
  assert.equal(account.hasSession, true);
  const result = await h.service.claim({ accountId: account.id });
  assert.equal(result.state, 'claimed');
  assert.ok(h.calls.every((call) => call.headers?.Authorization === 'Bearer custom-web-token'));

  const legacy = await h.service.save({ account: { siteId: site.id, label: '旧令牌' }, credential: { token: 'legacy-custom-token' } });
  assert.equal(legacy.hasSession, true);
  const secret = JSON.parse(h.secrets.get('site-account-v1-' + legacy.id));
  assert.equal(secret.token, 'legacy-custom-token');
  assert.equal(secret.sessionToken, undefined, '旧存储保持原样，读取和请求时兼容映射');
});

test('AgentRouter 账密登录即签到，无独立 claim 请求', async () => {
  const h = harness(async (params) => {
    if (pathOf(params) === '/api/user/logout') {
      assert.equal(params.headers.Authorization, 'Bearer stale-agent-session');
      return response(404, { success: false });
    }
    assert.equal(pathOf(params), '/api/user/login');
    assert.deepEqual(JSON.parse(params.body), { email: 'agent@example.com', username: 'agent@example.com', password: 'password' });
    return response(200, { success: true, data: { checked_in: true, id: 'agent-user' } });
  });
  const account = await addAccount(h.service, 'agentrouter', { login: 'agent@example.com', password: 'password' });
  h.secrets.set('site-account-v1-' + account.id, JSON.stringify({ login: 'agent@example.com', password: 'password', sessionToken: 'stale-agent-session' }));
  assert.equal(account.capability, 'supported');
  const result = await h.service.claim({ accountId: account.id });
  assert.equal(result.state, 'claimed');
  assert.equal(result.result, 'signed');
  assert.match(result.message, /登录即签到/);
  assert.deepEqual(h.calls.map(pathOf), ['/api/user/logout', '/api/user/login']);
  assert.equal(h.calls.some((call) => /sign_in|checkin|check_in/.test(pathOf(call))), false);
});

test('AgentRouter checked_in=false 表示今日已完成，200 success:false 不误判且不重试', async () => {
  const done = harness(async () => response(200, { success: true, data: { checked_in: false } }));
  const doneAccount = await addAccount(done.service, 'agentrouter', { login: 'agent@example.com', password: 'password' });
  const doneResult = await done.service.login({ accountId: doneAccount.id });
  assert.equal(doneResult.state, 'claimed');
  assert.equal(doneResult.result, 'already_claimed');
  assert.match(doneResult.message, /今日已签到/);

  const failed = harness(async (params) => response(200, pathOf(params) === '/api/user/logout'
    ? { success: true } : { success: false, message: 'wrong password or banned' }));
  const failedAccount = await addAccount(failed.service, 'agentrouter', { login: 'agent@example.com', password: 'bad' });
  const failedResult = await failed.service.login({ accountId: failedAccount.id });
  assert.equal(failedResult.error, 'invalid_credentials');
  assert.equal(failedResult.message, '账号或密码错误，或账号已被封禁');
  assert.equal(failed.calls.filter((call) => pathOf(call) === '/api/user/login').length, 1);
  assert.equal((await failed.service.accounts()).find((account) => account.id === failedAccount.id).state, 'needs_login');
});

test('AgentRouter 登录超时会覆盖旧的已签到状态，不会继续显示成功', async () => {
  const h = harness(async () => { throw new Error('host call timeout: host.http.request'); });
  const account = await addAccount(h.service, 'agentrouter', { login: 'agent@example.com', password: 'password' });
  const result = await h.service.claim({ accountId: account.id });
  assert.equal(result.state, 'needs_login');
  assert.equal(result.error, 'timeout');
  assert.equal((await h.service.accounts()).find((item) => item.id === account.id).state, 'needs_login');
});

test('AgentRouter 挑战页分类不撞墙，瞬时 5xx 仅重试一次', async () => {
  const challenge = harness(async (params) => response(200, pathOf(params) === '/api/user/logout'
    ? { success: true } : '<!doctype html><html>Cloudflare challenge</html>'));
  const challengeAccount = await addAccount(challenge.service, 'agentrouter', { login: 'agent@example.com', password: 'password' });
  const challenged = await challenge.service.login({ accountId: challengeAccount.id });
  assert.equal(challenged.error, 'verification_required');
  assert.equal(challenged.message, '站点人机验证拦截，请用浏览器辅助登录');
  assert.equal(challenge.calls.filter((call) => pathOf(call) === '/api/user/login').length, 1);

  let attempts = 0;
  const transient = harness(async (params) => {
    if (pathOf(params) === '/api/user/logout') return response(200, { success: true });
    attempts++;
    return attempts === 1 ? response(503, { success: false }) : response(200, { success: true, data: { checked_in: true } });
  });
  const account = await addAccount(transient.service, 'agentrouter', { login: 'agent@example.com', password: 'password' });
  const result = await transient.service.login({ accountId: account.id });
  assert.equal(result.state, 'claimed');
  assert.equal(attempts, 2);
});

function loginOnlyConfig(claim = null, loginPath) {
  return {
    status: { method: 'GET', path: '/api/status' }, claim,
    ...(loginPath === undefined ? {} : { loginPath }),
    tokenMode: 'bearer', fields: { canClaim: 'can_claim' },
  };
}

test('Custom claim=null 可保存，账密按 loginPath 登录即 signed', async () => {
  const h = harness(async (params) => {
    assert.equal(pathOf(params), '/custom/login');
    return response(200, { success: true, data: { access_token: 'custom-login-session' } });
  });
  const site = await h.service.siteSave({ site: {
    providerId: 'p1', siteType: 'custom', label: '登录签到', origin: 'https://login-only.example.com',
    config: loginOnlyConfig(null, '/custom/login'),
  } });
  assert.equal(site.config.claim, null);
  assert.equal(site.config.loginPath, '/custom/login');
  const account = await h.service.save({ account: { siteId: site.id, label: '账密' }, credential: { login: 'custom@example.com', password: 'password' } });
  const result = await h.service.claim({ accountId: account.id });
  assert.equal(result.state, 'claimed');
  assert.equal(result.result, 'signed');
  assert.deepEqual(h.calls.map(pathOf), ['/custom/login']);
  assert.equal(JSON.parse(h.secrets.get('site-account-v1-' + account.id)).sessionToken, 'custom-login-session');
});

test('Custom 登录即签到但只有 token 时给出中文账密/浏览器指引', async () => {
  const h = harness(async () => { throw new Error('不应发起请求'); });
  const site = await h.service.siteSave({ site: {
    providerId: 'p1', siteType: 'custom', label: '仅登录', origin: 'https://login-only.example.com', config: loginOnlyConfig(),
  } });
  const account = await h.service.save({ account: { siteId: site.id, label: '令牌' }, credential: { token: 'custom-token' } });
  const result = await h.service.claim({ accountId: account.id });
  assert.equal(result.state, 'needs_login');
  assert.equal(result.error, 'auth_required');
  assert.equal(result.message, '该站登录即签到，请提供账号密码或用浏览器辅助登录');
  assert.equal(h.calls.length, 0);
});

test('Custom 显式或学习到的 claimPath 优先于登录即签到', async () => {
  let claimed = false;
  const h = harness(async (params) => {
    if (pathOf(params) === '/api/status') return response(200, { can_claim: !claimed });
    if (pathOf(params) === '/api/checkin') { claimed = true; return response(200, { ok: true }); }
    throw new Error('不应登录代替显式签到');
  });
  const site = await h.service.siteSave({ site: {
    providerId: 'p1', siteType: 'custom', label: '显式签到', origin: 'https://explicit.example.com',
    config: loginOnlyConfig({ method: 'POST', path: null }),
    learnedClaim: { origin: 'https://explicit.example.com', method: 'POST', path: '/api/checkin' },
  } });
  assert.equal(site.config.claim, null);
  assert.equal(site.learnedClaim.path, '/api/checkin');
  const account = await h.service.save({ account: { siteId: site.id, label: '令牌' }, credential: { sessionToken: 'explicit-token' } });
  const result = await h.service.claim({ accountId: account.id });
  assert.equal(h.calls.some((call) => pathOf(call) === '/api/checkin'), true);
  assert.equal(h.calls.some((call) => pathOf(call) === '/api/user/login'), false);
  assert.equal(result.state, 'result_pending');
});

test('无可用 session 的结果行给出网页令牌和浏览器辅助指引', async () => {
  const h = harness(async () => response(404, { message: 'not found' }));
  const account = await addAccount(h.service, 'xingchi', { login: 'person@example.com', password: 'password' });
  const result = await h.service.refresh({ accountId: account.id });
  assert.equal(result.state, 'needs_login');
  assert.equal(result.error, 'auth_required');
  assert.match(result.message, /粘贴网页令牌（localStorage\.auth_token）或使用浏览器辅助登录/);
  const rows = await h.service.accounts({ providerId: 'p1' });
  assert.equal(rows[0].state, 'needs_login');
  assert.match(rows[0].fallbackHint, /localStorage\.auth_token/);
  assert.match(rows[0].fallbackHint, /浏览器辅助登录/);
});

async function startMainRuntime(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'spoof-site-main-ipc-'));
  const child = spawn(process.execPath, [path.join(__dirname, '../dist/main.js')], {
    cwd: '/', env: { ...process.env, AICODE_DATA_DIR: dataDir }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.on('error', () => {});
  const pending = new Map();
  const httpCalls = [];
  const secrets = new Map();
  let sequence = 0;
  let claimed = false;
  const send = (message) => child.stdin.write(JSON.stringify(message) + '\n');
  const lines = readline.createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    const message = JSON.parse(line);
    if (message.method?.startsWith('host.secrets.')) {
      const key = message.params.key;
      if (message.method === 'host.secrets.get') send({ jsonrpc: '2.0', id: message.id, result: { value: secrets.get(key) } });
      else if (message.method === 'host.secrets.set') { secrets.set(key, message.params.value); send({ jsonrpc: '2.0', id: message.id, result: { ok: true } }); }
      else if (message.method === 'host.secrets.delete') { secrets.delete(key); send({ jsonrpc: '2.0', id: message.id, result: { ok: true } }); }
      return;
    }
    if (message.method === 'host.http.request') {
      httpCalls.push(message.params);
      const pathname = new URL(message.params.url).pathname;
      let result;
      if (pathname === '/api/status') result = response(200, { can_claim: !claimed, claimed });
      else if (pathname === '/api/claim' && message.params.method === 'POST') {
        claimed = true;
        result = response(200, { ok: true });
      } else result = response(404, { message: 'fixture route missing' });
      send({ jsonrpc: '2.0', id: message.id, result });
      return;
    }
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) entry.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
    else entry.resolve(message.result);
  });
  const call = (handler, args = {}, method = 'ui.invoke') => new Promise((resolve, reject) => {
    const id = 'ui-' + ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('RPC timeout: ' + handler)); }, 15000);
    pending.set(id, { resolve, reject, timer });
    send({ jsonrpc: '2.0', id, method, params: { handler, args } });
  });
  const close = async () => {
    lines.close();
    if (child.exitCode === null) {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.stdin.end();
      const killer = setTimeout(() => child.kill(), 1500);
      await exited;
      clearTimeout(killer);
    }
    for (const entry of pending.values()) clearTimeout(entry.timer);
    await fs.rm(dataDir, { recursive: true, force: true });
  };
  t.after(close);
  return { call, httpCalls, secrets };
}

test('真实 main.js IPC 注册完成设置、站点、账号、登录、刷新、签到与删除全流程', { timeout: 30000 }, async (t) => {
  const rt = await startMainRuntime(t);
  assert.deepEqual(await rt.call('ui.site.settings'), { enabled: false, mode: 'daily', time: '09:00', lastAttemptDate: null });
  assert.deepEqual(await rt.call('ui.site.settingsSave', { settings: { enabled: true, mode: 'time', time: '08:30' } }), { enabled: true, mode: 'time', time: '08:30', lastAttemptDate: null });
  assert.deepEqual(await rt.call('ui.site.sites'), []);
  const site = await rt.call('ui.site.siteSave', { site: {
    siteType: 'custom', label: 'IPC 本地站点', origin: 'https://site-ipc.example',
    config: { status: { method: 'GET', path: '/api/status' }, claim: { method: 'POST', path: '/api/claim' }, tokenMode: 'bearer', fields: { canClaim: 'can_claim', claimed: 'claimed' } },
  } });
  const account = await rt.call('ui.site.accountSave', { account: { siteId: site.siteId, label: 'IPC 账号' }, credential: { token: 'ipc-fixture-token' } });
  assert.equal(account.hasCredential, true);
  assert.equal(account.hasSession, true);
  assert.equal(JSON.stringify(account).includes('ipc-fixture-token'), false);
  assert.equal((await rt.call('ui.site.login', { accountId: account.id })).state, 'logged_in');
  assert.equal((await rt.call('ui.site.refresh', { accountId: account.id })).state, 'claimable');
  assert.equal(rt.httpCalls.filter((call) => pathOf(call) === '/api/claim').length, 0, '登录和刷新不能提交签到');
  assert.equal((await rt.call('ui.site.claim', { accountId: account.id })).state, 'claimed');
  assert.equal(rt.httpCalls.filter((call) => pathOf(call) === '/api/claim').length, 1);
  assert.ok(rt.httpCalls.every((call) => call.headers.Authorization === 'Bearer ipc-fixture-token'));
  await assert.rejects(rt.call('ui.site.siteDelete', { siteId: site.siteId }), /请求失败/);
  assert.deepEqual(await rt.call('ui.site.accountDelete', { accountId: account.id }), { removed: true });
  assert.deepEqual(await rt.call('ui.site.siteDelete', { siteId: site.siteId }), { removed: true });
  assert.deepEqual(await rt.call('ui.site.accounts'), []);
  await assert.rejects(rt.call('ui.site.refresh', { accountId: account.id }), /请求失败/);
  const forbidden = await new Promise((resolve) => {
    rt.call('ui.site.sites', {}, 'tool.invoke').then(() => resolve(null), (error) => resolve(error));
  });
  assert.equal(forbidden?.code, 'FORBIDDEN');
});

test('受控本地 HTTPS 站点真实 TLS 请求完成刷新与单次签到', { timeout: 30000 }, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spoof-site-https-'));
  const keyFile = path.join(dir, 'key.pem');
  const certFile = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', keyFile, '-out', certFile], { stdio: 'ignore' });
  const [key, cert] = await Promise.all([fs.readFile(keyFile), fs.readFile(certFile)]);
  let claimed = false;
  const received = [];
  const server = https.createServer({ key, cert }, (req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      received.push({ method: req.method, url: req.url, authorization: req.headers.authorization, body: Buffer.concat(chunks).toString() });
      res.setHeader('content-type', 'application/json');
      if (req.url === '/api/status') res.end(JSON.stringify({ can_claim: !claimed, claimed }));
      else if (req.url === '/api/claim' && req.method === 'POST') { claimed = true; res.end(JSON.stringify({ ok: true })); }
      else { res.statusCode = 404; res.end(JSON.stringify({ error: 'fixture route missing' })); }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  });
  const origin = 'https://localhost:' + server.address().port;
  const secrets = new Map();
  const service = createSiteAccounts({
    store: { async read() { return null; }, async write() {} }, getProviders: () => [],
    async hostCall(method, params) {
      if (method === 'host.secrets.get') return { value: secrets.get(params.key) };
      if (method === 'host.secrets.set') { secrets.set(params.key, params.value); return { ok: true }; }
      if (method === 'host.secrets.delete') { secrets.delete(params.key); return { ok: true }; }
      if (method !== 'host.http.request') throw new Error('unexpected host method');
      return new Promise((resolve, reject) => {
        const req = https.request(params.url, { method: params.method, headers: params.headers, ca: cert }, (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString(), truncated: false }));
        });
        req.on('error', reject);
        if (params.body !== undefined) req.write(params.body);
        req.end();
      });
    },
  });
  const site = await service.siteSave({ site: { siteType: 'custom', label: '本地 HTTPS', origin, config: {
    status: { method: 'GET', path: '/api/status' }, claim: { method: 'POST', path: '/api/claim' }, tokenMode: 'bearer', fields: { canClaim: 'can_claim', claimed: 'claimed' },
  } } });
  const account = await service.save({ account: { siteId: site.siteId, label: 'HTTPS 账号' }, credential: { token: 'https-fixture-token' } });
  assert.equal((await service.refresh({ accountId: account.id })).state, 'claimable');
  assert.equal(received.filter((entry) => entry.url === '/api/claim').length, 0, 'refresh 不提交 claim');
  assert.equal((await service.claim({ accountId: account.id })).state, 'claimed');
  assert.deepEqual(received.map((entry) => [entry.method, entry.url]), [['GET', '/api/status'], ['GET', '/api/status'], ['POST', '/api/claim'], ['GET', '/api/status']]);
  assert.ok(received.every((entry) => entry.authorization === 'Bearer https-fixture-token'));
});
