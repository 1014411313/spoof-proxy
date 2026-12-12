'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createPlan } = require('../dist/probe');

function installPreview(providerApi, createPlan) {
  if (typeof globalThis.setInterval !== 'function') globalThis.setInterval = () => 0;
  if (typeof globalThis.clearInterval !== 'function') globalThis.clearInterval = () => {};
  if (typeof globalThis.document === 'undefined') {
    let previewDocument;
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      get: () => previewDocument,
      set(value) {
        if (value && typeof value === 'object' && !value.body) value.body = { dataset: {} };
        previewDocument = value;
      },
    });
  }
  const clone = value => JSON.parse(JSON.stringify(value));
  const ITEMS = ['connectivity', 'nonStream', 'stream', 'fingerprint', 'tool', 'image', 'concurrency'];
  const profiles = [
    ['codex', 'Codex CLI'], ['claude-code', 'Claude Code CLI'], ['opencode', 'OpenCode'],
    ['cursor', 'Cursor'], ['cline', 'Cline (VSCode)'], ['roo', 'Roo Code (VSCode)'],
    ['kilo', 'Kilo Code (VSCode)'], ['copilot', 'GitHub Copilot'], ['grok-cli', 'Grok CLI'],
    ['trae', 'Trae'], ['qoder', 'Qoder'], ['custom', '自定义'],
  ].map(([id, label]) => ({ id, label, userAgent: id + '/preview-example' }));
  const profileIds = profiles.map(profile => profile.id);
  const provider = (id, name, upstream, extra = {}) => ({
    id, name, upstream, apiType: 'auto', apiKeys: [{ id: 'key-1', value: 'example-only-not-a-credential' }],
    profile: 'codex', tokenMode: 'bearer', extraHeaders: {}, stripStainless: true, rewriteBody: false,
    nativeCompact: false, continueInNewSession: false, proxyCompact: false, compactEnabled: false,
    modelFeatures: {}, proxy: '', ...extra,
  });
  let config = {
    port: 8788, host: '127.0.0.1', autoStart: false, authEnabled: false, authMode: 'bearer',
    authToken: '', authUser: 'muse', authPass: '', authHeader: 'x-api-key', providerApiKey: '',
    defaultProviderId: 'default', compactEnabled: false, nativeCompactInterval: 100,
    compactMaxTurns: 85, compactKeepTail: 70, compactHandoff: '', toolOutputTrim: true,
    toolOutputTrimChars: 6000, toolOutputKeepRecent: 15, contextHint: true, contextHintInterval: 10,
    removeHeaders: ['host', 'content-length', 'connection', 'accept-encoding', 'transfer-encoding'],
    providers: [
      provider('default', '示例供应商', 'https://gateway.example/v1', {
        apiKeys: [{ id: 'key-1', value: 'example-only-key-one' }, { id: 'key-2', value: 'example-only-key-two' }],
        nativeCompact: true, proxyCompact: true,
      }),
      provider('backup', '备用示例', 'https://backup.example/v1', { apiType: 'responses', continueInNewSession: true }),
    ],
  };
  let running = true, manuallyStopped = false, overlayOpen = false;
  let overlaySize = { width: 48, height: 48 }, overlayVisibility = 'foreground';
  let stats = {
    startedAt: '2026-12-01T08:00:00Z', requests: 183, forwarded: 179, clientErrors: 0,
    upstreamErrors: 4, compacted: 61, trimmed: 14, lastStatus: 200, lastUpstreamStatus: 200,
    lastError: { message: '示例：上游响应 HTTP 429' },
    recent: [
      { ts: '2026-12-01T08:12:08Z', method: 'POST', url: '/p/default/v1/responses', providerId: 'default', compacted: '128->71', trimmed: true, upstreamStatus: 200, ms: 9212 },
      { ts: '2026-12-01T08:11:42Z', method: 'POST', url: '/p/backup/v1/chat/completions', providerId: 'backup', upstreamStatus: 429, error: '示例：供应商限流', ms: 481 },
      { ts: '2026-12-01T08:11:02Z', method: 'POST', url: '/p/default/v1/chat/completions', providerId: 'default', upstreamStatus: 200, ms: 1430 },
    ],
    runtimeLogs: [
      { at: '2026-12-01T08:12:09Z', event: 'process-started', message: '示例：插件运行进程启动' },
      { at: '2026-12-01T08:11:42Z', event: 'upstream-error', message: '示例：供应商上游响应 HTTP 429' },
    ],
  };
  const events = new Set(), overlayEvents = new Set(), nextErrors = new Map(), nextDelays = new Map();
  const plans = new Map(), runs = new Map(), catalogs = new Map();
  const catalogFingerprint = p => JSON.stringify({
    id: p.id, upstream: p.upstream, apiKeys: p.apiKeys, profile: p.profile,
    tokenMode: p.tokenMode, extraHeaders: p.extraHeaders, proxy: p.proxy, stripStainless: p.stripStainless,
  });
  const cachedCatalog = p => {
    const catalog = catalogs.get(catalogFingerprint(p));
    return catalog && Date.now() - catalog.updatedAt < 300000 ? catalog : null;
  };
  const models = ['example-text-model', 'example-reasoning-model', 'example-vision-model'];
  let sequence = 0, statePatch = {};
  window.calls = [];
  window.overlayResizes = [];
  window.dragRegions = [];
  const configured = () => config.providers.some(item => item.upstream);
  function state(args = {}) {
    const sessionId = Object.hasOwn(args, 'sessionId') ? args.sessionId : 'preview-example-session';
    const p = config.providers.find(item => item.id === config.defaultProviderId);
    const model = sessionId === 'preview-example-session' && p ? {
      providerId: p.id, modelId: models[0], nativeCompact: p.nativeCompact,
      continueInNewSession: p.continueInNewSession, proxyCompact: p.proxyCompact,
    } : null;
    const rounds = model ? 24 : 0, thresholdReached = rounds >= config.nativeCompactInterval;
    const compaction = {
      state: thresholdReached ? 'threshold_blocked_unverified' : 'unverified_disabled', sessionId: sessionId || null, rounds,
      threshold: config.nativeCompactInterval, thresholdReached, lastConfirmedAt: null,
      lastRunId: model ? 'preview-example-run' : null, lastConfirmedRunId: null, model,
    };
    let host = config.host;
    if (host === '0.0.0.0' || host === '::') host = '127.0.0.1';
    if (host.includes(':') && !host.startsWith('[')) host = '[' + host + ']';
    return clone({
      running, port: running ? config.port : null, localBaseUrl: running ? 'http://' + host + ':' + config.port + '/v1' : null,
      note: null, credential: { key: config.providerApiKey || null, hint: config.providerApiKey ? '示例本地访问密钥' : null },
      overlayActive: overlayOpen, compaction, sessionModel: model, stats, config: providerApi.redactConfig(config), profiles,
      ...statePatch,
    });
  }
  function publish() {
    const snapshot = state();
    const { running, port, localBaseUrl, overlayActive, compaction, sessionModel, stats } = snapshot;
    const payload = { running, port, localBaseUrl, defaultProviderId: config.defaultProviderId, overlayActive, compaction, sessionModel, stats };
    for (const callback of events) callback({ name: 'proxy.status.changed', payload: clone(payload) });
    const { requests, forwarded, upstreamErrors, compacted, trimmed, lastError } = stats;
    const overlayPayload = { ...payload, stats: { requests, forwarded, upstreamErrors, compacted, trimmed, lastError } };
    delete overlayPayload.overlayActive;
    for (const callback of overlayEvents) callback({ type: 'state', payload: clone(overlayPayload) });
    return snapshot;
  }
  function record(handler, args) {
    const safe = clone(args || {});
    for (const field of ['token', 'authToken', 'authPass', 'providerApiKey']) if (safe[field]) safe[field] = '****';
    if (safe.credential) for (const key of Object.keys(safe.credential)) safe.credential[key] = '****';
    for (const key of Object.keys(safe.extraHeaders || {})) safe.extraHeaders[key] = '****';
    for (const p of safe.providers || []) {
      for (const key of p.apiKeys || []) if (key.value) key.value = '****';
      for (const key of Object.keys(p.extraHeaders || {})) p.extraHeaders[key] = '****';
    }
    window.calls.push({ handler, args: safe });
  }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function checkInput(args, allowed, required = allowed) {
    if (!args || typeof args !== 'object' || Array.isArray(args)
      || Object.keys(args).some(key => !allowed.includes(key))
      || required.some(key => !Object.hasOwn(args, key))) throw Error('探测参数无效');
  }
  function getProvider(id) {
    const p = config.providers.find(item => item.id === id);
    if (!p) throw Error('供应商不存在');
    return p;
  }
  function save(args) {
    const next = clone(config);
    for (const key of Object.keys(next).filter(key => key !== 'providers' && key !== 'removeHeaders')) {
      if (args[key] === undefined || args[key] === null) continue;
      if (['authToken', 'authPass', 'providerApiKey'].includes(key) && args[key] === '****') continue;
      next[key] = args[key];
    }
    if (args.providers !== undefined) next.providers = providerApi.normalizeProviders(args.providers, config.providers, profileIds);
    for (const [key, min, max] of [
      ['port', 1, 65535], ['nativeCompactInterval', 1, 1000], ['compactMaxTurns', 11, 99],
      ['compactKeepTail', 6, 98], ['toolOutputTrimChars', 2000, 60000],
      ['toolOutputKeepRecent', 0, 40], ['contextHintInterval', 3, 100],
    ]) {
      const value = key === 'nativeCompactInterval' ? next[key] : Number(next[key]);
      if (!Number.isInteger(value) || value < min || value > max) throw Error(key + ' 超出允许范围');
      next[key] = value;
    }
    if (next.compactKeepTail >= next.compactMaxTurns) throw Error('保留条数必须小于触发条数');
    for (const key of ['autoStart', 'authEnabled', 'compactEnabled', 'toolOutputTrim', 'contextHint']) {
      if (typeof next[key] !== 'boolean') throw Error(key + ' 必须为布尔值');
    }
    for (const key of ['host', 'authToken', 'authUser', 'authPass', 'authHeader', 'providerApiKey']) {
      if (typeof next[key] !== 'string' || /[\r\n]/.test(next[key])) throw Error(key + ' 无效');
    }
    if (!next.host || !['bearer', 'basic', 'header'].includes(next.authMode)) throw Error('监听地址或鉴权方式无效');
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(next.authHeader)) throw Error('鉴权头名称无效');
    if (next.authEnabled && !(next.authMode === 'basic' ? next.authUser && next.authPass : next.authToken)) throw Error('启用鉴权需要填写凭据');
    if (typeof next.compactHandoff !== 'string' || next.compactHandoff.length > 8192) throw Error('重要事实最多 8192 字符');
    if (!next.providers.length) next.defaultProviderId = '';
    else if (!next.providers.some(p => p.id === next.defaultProviderId)) throw Error('默认供应商不存在');
    if (next.autoStart && !config.autoStart) manuallyStopped = false;
    config = next;
    if (!configured()) running = false;
    else if (config.autoStart && !manuallyStopped) running = true;
    statePatch = {};
    const result = publish();
    return { ok: true, running: result.running, port: result.port, localBaseUrl: result.localBaseUrl, config: result.config };
  }
  const SITE_TYPES = ['openminds', 'casa', 'apifuli', 'omniai', 'xingchi', 'king', 'agentrouter', 'custom'];
  const SITE_STATES = ['not_checked', 'needs_login', 'claimable', 'claimed', 'paused', 'balance_full', 'unknown', 'query_failed', 'result_pending'];
  const SITE_ID = /^site_[a-z0-9]{1,64}$/, ACCOUNT_ID = /^acct_[a-z0-9]{1,64}$/, PROVIDER_ID = /^[a-z][a-z0-9-]{0,63}$/;
  let siteSequence = 0, siteSettings = { enabled: false, mode: 'daily', time: '09:00' };
  let siteRecords = [], siteAccounts = [];
  const siteCredentials = new Map();
  function fail(code) { const error = Error(code); error.code = code; throw error; }
  function siteDefaults() {
    const definitions = [
      ['claimable', '可签到示例', 'https://claimable.example', 'custom', 'default'],
      ['claimed', '已签到示例', 'https://claimed.example', 'custom', 'default'],
      ['needs_login', '待登录示例', 'https://login.example', 'openminds', 'backup'],
      ['query_failed', '查询失败示例', 'https://failed.example', 'custom', null],
      ['result_pending', '待确认示例', 'https://pending.example', 'custom', null],
      ['unknown', '未知状态示例', 'https://unknown.example', 'custom', null],
      ['needs_login', 'AgentRouter 示例', 'https://agent.example', 'agentrouter', null],
    ];
    siteRecords = definitions.map(([, label, origin, siteType, providerId], index) => ({
      siteId: 'site_example' + (index + 1), providerId, siteType, label, origin, manualPath: '/checkin.example',
      ...(siteType === 'custom' ? { config: {
        status: { method: 'GET', path: '/api/status' }, claim: { method: 'POST', path: '/api/claim' },
        tokenMode: 'bearer', fields: { canClaim: 'data.can_claim', claimed: 'data.claimed' },
      } } : {}),
    }));
    siteRecords.push({ siteId: 'site_exampleempty', providerId: null, siteType: 'custom', label: '空站点示例', origin: 'https://empty.example', manualPath: '/', config: clone(siteRecords[0].config) });
    siteAccounts = definitions.map(([state, label, , siteType, providerId], index) => ({
      id: 'acct_example' + (index + 1), siteId: 'site_example' + (index + 1), providerId, siteType,
      label, loginMethod: siteType === 'custom' ? 'token' : 'password', loginName: 'p***@example.com',
      hasCredential: true, hasSession: siteType === 'custom' && !['needs_login', 'not_checked'].includes(state),
      capability: 'supported', state, statusSource: 'api',
      cache: {
        state, checkedAt: '2026-12-01T08:00:00.000Z', status: null, dashboard: {},
        errors: state === 'query_failed' ? { status: 'network_error' } : state === 'needs_login' ? { login: 'auth_required' } : {},
        nextResetAt: null, resetBasis: 'unknown', source: 'api',
      },
    }));
    siteCredentials.clear();
    for (const account of siteAccounts) siteCredentials.set(account.id, account.siteType === 'custom'
      ? { token: 'example-only-not-a-credential' }
      : { login: 'person@example.com', password: 'example-only-not-a-password' });
    siteSettings = { enabled: false, mode: 'daily', time: '09:00' };
    siteSequence = 0;
  }
  siteDefaults();
  function siteById(id) {
    if (typeof id !== 'string' || !SITE_ID.test(id)) fail('input_invalid');
    const site = siteRecords.find(item => item.siteId === id);
    if (!site) fail('site_not_found');
    return site;
  }
  function accountById(id) {
    if (typeof id !== 'string' || !ACCOUNT_ID.test(id)) fail('input_invalid');
    const account = siteAccounts.find(item => item.id === id);
    if (!account) fail('account_not_found');
    return account;
  }
  function maskLogin(value) {
    if (typeof value !== 'string' || !value) return '';
    const at = value.indexOf('@');
    return at > 0 ? value[0] + '***' + value.slice(at) : value[0] + '***';
  }
  function accountView(account) {
    const site = siteById(account.siteId), credential = siteCredentials.get(account.id) || {};
    return clone({
      id: account.id, accountId: account.id, siteId: account.siteId, providerId: site.providerId,
      siteType: site.siteType, label: account.label, loginMethod: site.siteType === 'custom' ? 'token' : 'password',
      loginName: maskLogin(credential.login), hasCredential: !!(credential.login || credential.token || credential.sessionToken || credential.refreshToken),
      hasSession: !!(credential.sessionToken || credential.token), capability: 'supported', state: account.state,
      statusSource: account.cache?.source || null, cache: account.cache || null,
      browserUrl: site.origin + site.manualPath, manualUrl: site.origin + site.manualPath,
      ...(['needs_login', 'query_failed', 'result_pending', 'unknown'].includes(account.state) ? {
        error: account.state === 'needs_login' ? 'auth_required' : account.state === 'query_failed' ? 'network_error' : undefined,
        submitError: account.state === 'result_pending' ? 'timeout' : null,
        manualRequired: ['query_failed', 'result_pending', 'unknown'].includes(account.state),
      } : {}),
    });
  }
  function siteView(site) {
    return clone({ ...site, id: site.siteId, browserUrl: site.origin + site.manualPath, manualUrl: site.origin + site.manualPath,
      accounts: siteAccounts.filter(account => account.siteId === site.siteId).map(accountView) });
  }
  function cleanText(value, maximum, code = 'input_invalid') {
    if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[\u0000-\u001f\u007f]/.test(value)) fail(code);
    return value.trim();
  }
  function cleanPath(value) {
    if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\\s\u0000-\u001f]/.test(value) || value.includes('#')) fail('site_invalid');
    return value;
  }
  function cleanOrigin(value) {
    let url;
    try { url = new URL(String(value || '').trim()); } catch (_) { fail('site_invalid'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) fail('site_invalid');
    return url.origin;
  }
  function cleanRequest(value, code = 'site_invalid') {
    checkInput(value, ['method', 'path', 'body'], ['method', 'path']);
    if (!['GET', 'POST'].includes(value.method) || value.body !== undefined && value.method !== 'POST') fail(code);
    return { method: value.method, path: cleanPath(value.path), ...(value.body === undefined ? {} : { body: clone(value.body) }) };
  }
  function cleanSiteConfig(value) {
    checkInput(value, ['status', 'claim', 'loginPath', 'tokenMode', 'fields'], ['status', 'claim', 'tokenMode', 'fields']);
    if (!['bearer', 'x-api-key'].includes(value.tokenMode)) fail('site_invalid');
    checkInput(value.fields, ['canClaim', 'claimed', 'enabled', 'reward', 'nextReset'], []);
    if (!value.fields.canClaim && !value.fields.claimed) fail('site_invalid');
    for (const field of Object.values(value.fields)) if (typeof field !== 'string' || field.length > 256 || !/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(field) || field.split('.').some(key => ['__proto__', 'prototype', 'constructor'].includes(key))) fail('site_invalid');
    return {
      status: cleanRequest(value.status), claim: value.claim === null ? null : cleanRequest(value.claim),
      ...(value.loginPath === undefined ? {} : { loginPath: cleanPath(value.loginPath) }),
      tokenMode: value.tokenMode, fields: clone(value.fields),
    };
  }
  function normalizeSite(value) {
    checkInput(value, ['siteId', 'providerId', 'siteType', 'label', 'origin', 'manualPath', 'config', 'learnedClaim'], ['siteType', 'label', 'origin']);
    if (value.siteId !== undefined && (typeof value.siteId !== 'string' || !SITE_ID.test(value.siteId))) fail('site_invalid');
    if (!SITE_TYPES.includes(value.siteType)) fail('site_invalid');
    const providerId = value.providerId ?? null;
    if (providerId !== null && (typeof providerId !== 'string' || !PROVIDER_ID.test(providerId) || !config.providers.some(item => item.id === providerId))) fail('site_invalid');
    const origin = cleanOrigin(value.origin);
    const site = {
      siteId: value.siteId || 'site_preview' + (++siteSequence), providerId, siteType: value.siteType,
      label: cleanText(value.label, 80, 'site_invalid'), origin, manualPath: cleanPath(value.manualPath || '/'),
    };
    if (site.siteType === 'custom') site.config = cleanSiteConfig(value.config);
    else if (value.config !== undefined) fail('site_invalid');
    if (value.learnedClaim !== undefined && value.learnedClaim !== null) {
      checkInput(value.learnedClaim, ['origin', 'method', 'path', 'body'], ['origin', 'method', 'path']);
      if (value.learnedClaim.origin !== origin || value.learnedClaim.method !== 'POST') fail('site_invalid');
      site.learnedClaim = { origin, method: 'POST', path: cleanPath(value.learnedClaim.path), ...(value.learnedClaim.body === undefined ? {} : { body: clone(value.learnedClaim.body) }) };
    }
    return site;
  }
  function saveSite(args) {
    checkInput(args, ['site'], ['site']);
    const next = normalizeSite(args.site), current = args.site.siteId === undefined ? null : siteById(next.siteId);
    if (current) {
      const attached = siteAccounts.filter(account => account.siteId === current.siteId);
      if (attached.length && (current.origin !== next.origin || current.siteType !== next.siteType || current.providerId !== next.providerId && current.providerId !== null)) fail('site_has_accounts');
    }
    if (current) siteRecords = siteRecords.map(site => site.siteId === current.siteId ? next : site);
    else siteRecords.push(next);
    if (current?.providerId === null && next.providerId) for (const account of siteAccounts) if (account.siteId === next.siteId) account.providerId = next.providerId;
    return siteView(next);
  }
  function cleanCredential(siteType, value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('credential_invalid');
    const allowed = ['custom', 'openminds', 'xingchi'].includes(siteType)
      ? ['login', 'password', 'sessionToken', 'refreshToken', ...(siteType === 'custom' ? ['token'] : [])]
      : ['login', 'password'];
    checkInput(value, allowed, []);
    const credential = {};
    if (value.login !== undefined || value.password !== undefined) {
      credential.login = cleanText(value.login, 320, 'credential_invalid');
      credential.password = cleanText(value.password, 4096, 'credential_invalid');
      if (/[*＊•●]/.test(credential.login) || /^[*＊•●]+$/.test(credential.password)) fail('credential_invalid');
    }
    for (const field of ['sessionToken', 'refreshToken', 'token']) if (value[field] !== undefined) {
      credential[field] = cleanText(value[field], 8192, 'credential_invalid');
      if (/^[*＊•●]+$/.test(credential[field]) || field !== 'token' && /\s/.test(credential[field])) fail('credential_invalid');
    }
    if (!credential.login && !credential.sessionToken && !credential.refreshToken && !credential.token) fail('credential_invalid');
    return credential;
  }
  function saveAccount(args) {
    checkInput(args, ['account', 'credential'], ['account']);
    checkInput(args.account, ['id', 'siteId', 'providerId', 'siteType', 'label'], ['siteId', 'label']);
    const site = siteById(args.account.siteId), current = args.account.id === undefined ? null : accountById(args.account.id);
    if (current && current.siteId !== site.siteId || args.account.siteType !== undefined && args.account.siteType !== site.siteType
      || args.account.providerId !== undefined && args.account.providerId !== site.providerId) fail('account_invalid');
    const id = current?.id || 'acct_preview' + (++siteSequence);
    const previous = siteCredentials.get(id) || {};
    const credential = args.credential === undefined ? previous : { ...previous, ...cleanCredential(site.siteType, args.credential) };
    if (!current && !Object.keys(credential).length) fail('credential_invalid');
    if (!current) {
      siteAccounts.push({ id, siteId: site.siteId, providerId: site.providerId, siteType: site.siteType,
        label: cleanText(args.account.label, 80, 'account_invalid'), state: 'not_checked', cache: null });
    } else current.label = cleanText(args.account.label, 80, 'account_invalid');
    siteCredentials.set(id, credential);
    if (args.credential !== undefined) {
      const account = accountById(id);
      account.state = credential.sessionToken || credential.token ? account.state : 'not_checked';
      account.cache = null;
    }
    return accountView(accountById(id));
  }
  function setAccountState(account, state, extra = {}) {
    account.state = state;
    account.cache = {
      state, checkedAt: '2026-12-01T08:00:00.000Z', status: state === 'claimed' ? { can_checkin: false, claimed_today: true } : state === 'claimable' ? { can_checkin: true, claimed_today: false } : null,
      dashboard: {}, errors: state === 'needs_login' ? { login: 'auth_required' } : state === 'query_failed' ? { status: 'network_error' } : {},
      nextResetAt: null, resetBasis: 'unknown', source: 'api',
    };
    return { ...accountView(account), ...extra };
  }
  function loginSiteAccount(args) {
    checkInput(args, ['accountId'], ['accountId']);
    const account = accountById(args.accountId), site = siteById(account.siteId), credential = siteCredentials.get(account.id) || {};
    if (!credential.login && !credential.sessionToken && !credential.token && !credential.refreshToken) return setAccountState(account, 'needs_login', { error: 'auth_required' });
    if (!credential.sessionToken && !credential.token) siteCredentials.set(account.id, { ...credential, sessionToken: 'example-only-preview-session' });
    if (site.siteType === 'agentrouter') return setAccountState(account, 'claimed', { result: 'signed' });
    if (['needs_login', 'not_checked'].includes(account.state)) setAccountState(account, 'claimable');
    return { state: 'logged_in' };
  }
  function refreshSiteAccount(args) {
    checkInput(args, ['accountId'], ['accountId']);
    return accountView(accountById(args.accountId));
  }
  function claimSiteAccount(args) {
    checkInput(args, ['accountId'], ['accountId']);
    const account = accountById(args.accountId), site = siteById(account.siteId);
    if (site.siteType === 'agentrouter') return loginSiteAccount(args);
    const credential = siteCredentials.get(account.id) || {};
    if (!credential.login && !credential.sessionToken && !credential.token && !credential.refreshToken) return setAccountState(account, 'needs_login', { error: 'auth_required', result: 'unsupported' });
    if (account.state === 'claimable') return setAccountState(account, 'claimed', { result: 'signed' });
    if (account.state === 'claimed') return { ...accountView(account), result: 'already_claimed' };
    return accountView(account);
  }
  function setSiteFixtures(fixtures = {}) {
    checkInput(fixtures, ['sites', 'accounts', 'settings'], []);
    if (fixtures.sites !== undefined && !Array.isArray(fixtures.sites) || fixtures.accounts !== undefined && !Array.isArray(fixtures.accounts)) fail('input_invalid');
    if (fixtures.sites !== undefined) siteRecords = clone(fixtures.sites).map(site => {
      const normalized = normalizeSite(site);
      if (siteRecords.some(item => item.siteId === normalized.siteId) && normalized.siteId.startsWith('site_preview')) siteSequence--;
      return normalized;
    });
    if (fixtures.accounts !== undefined) {
      siteCredentials.clear();
      siteAccounts = clone(fixtures.accounts).map(account => {
        checkInput(account, ['id', 'accountId', 'siteId', 'providerId', 'siteType', 'label', 'state', 'cache', 'credential'], ['siteId', 'label']);
        const id = account.id || account.accountId, site = siteById(account.siteId);
        if (typeof id !== 'string' || !ACCOUNT_ID.test(id) || account.state !== undefined && !SITE_STATES.includes(account.state)) fail('input_invalid');
        if (account.credential !== undefined) siteCredentials.set(id, cleanCredential(site.siteType, account.credential));
        return { id, siteId: site.siteId, providerId: site.providerId, siteType: site.siteType, label: cleanText(account.label, 80), state: account.state || 'not_checked', cache: clone(account.cache || null) };
      });
    }
    if (fixtures.settings !== undefined) {
      checkInput(fixtures.settings, ['enabled', 'mode', 'time', 'lastAttemptDate'], ['enabled', 'mode', 'time']);
      if (typeof fixtures.settings.enabled !== 'boolean' || !['daily', 'time'].includes(fixtures.settings.mode) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(fixtures.settings.time) || fixtures.settings.lastAttemptDate !== undefined && (typeof fixtures.settings.lastAttemptDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fixtures.settings.lastAttemptDate))) fail('input_invalid');
      siteSettings = clone(fixtures.settings);
    }
    return { sites: siteRecords.map(siteView), accounts: siteAccounts.map(accountView), settings: clone(siteSettings) };
  }
  function telemetrySample(days) {
    const dayMs = 24 * 60 * 60 * 1000;
    const today = Math.floor(Date.now() / dayMs) * dayMs;
    const makeUsage = (inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens, toolUseTokens, knownRequests) => ({
      inputTokens: { tokens: inputTokens, knownRequests },
      outputTokens: { tokens: outputTokens, knownRequests },
      totalTokens: { tokens: inputTokens + outputTokens, knownRequests },
      cacheReadTokens: { tokens: cacheReadTokens, knownRequests },
      cacheWriteTokens: { tokens: cacheWriteTokens, knownRequests },
      reasoningTokens: { tokens: reasoningTokens, knownRequests },
      toolUseTokens: { tokens: toolUseTokens, knownRequests },
    });
    const rows = Array.from({ length: days }, (_, offset) => {
      const index = days - offset - 1;
      const requests = 4 + (index * 5) % 8;
      const unknownUsage = index % 5 === 0 ? 1 : 0;
      const knownRequests = requests - unknownUsage;
      const input = knownRequests * (810 + index * 13);
      const output = knownRequests * (270 + index * 9);
      const successful = Math.max(0, requests - (index % 4 === 0 ? 1 : 0));
      const failed = requests - successful;
      const cacheRead = Math.floor(input * .24);
      const cacheWrite = Math.floor(input * .06);
      const aggregate = {
        requests: { total: requests, succeeded: successful, failed, aborted: 0, incomplete: 0, unknownUsage },
        completeUsageRequests: knownRequests,
        usage: makeUsage(input, output, cacheRead, cacheWrite, Math.floor(output * .42), Math.floor(output * .08), knownRequests),
        protocols: { inbound: { http1: requests - (index % 6 === 0 ? 1 : 0), http2: index % 6 === 0 ? 1 : 0 }, upstream: { chat: Math.ceil(requests * .55), responses: Math.floor(requests * .45) }, contentType: { 'application/json': requests - (index % 3 === 0 ? 1 : 0), 'text/event-stream': index % 3 === 0 ? 1 : 0 }, stream: { true: Math.floor(requests / 3), false: requests - Math.floor(requests / 3) } },
        latency: { totalMs: requests * (620 + index * 17), totalSamples: requests, firstContentMs: successful * (180 + index * 5), firstContentSamples: successful },
      };
      return { date: new Date(today - index * dayMs).toISOString().slice(0, 10), known: true, ...aggregate };
    });
    const combine = selected => {
      const sum = key => selected.reduce((total, row) => total + key.split('.').reduce((value, part) => value?.[part], row), 0);
      const usageKeys = ['inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'toolUseTokens'];
      const usage = Object.fromEntries(usageKeys.map(key => [key, {
        tokens: selected.reduce((total, row) => total + row.usage[key].tokens, 0),
        knownRequests: selected.reduce((total, row) => total + row.usage[key].knownRequests, 0),
      }]));
      return {
        requests: Object.fromEntries(['total', 'succeeded', 'failed', 'aborted', 'incomplete', 'unknownUsage'].map(key => [key, selected.reduce((total, row) => total + row.requests[key], 0)])),
        completeUsageRequests: sum('completeUsageRequests'), usage,
        protocols: {
          inbound: { http1: selected.reduce((total, row) => total + row.protocols.inbound.http1, 0), http2: selected.reduce((total, row) => total + row.protocols.inbound.http2, 0) },
          upstream: { chat: selected.reduce((total, row) => total + row.protocols.upstream.chat, 0), responses: selected.reduce((total, row) => total + row.protocols.upstream.responses, 0) },
          contentType: { 'application/json': selected.reduce((total, row) => total + row.protocols.contentType['application/json'], 0), 'text/event-stream': selected.reduce((total, row) => total + row.protocols.contentType['text/event-stream'], 0) },
          stream: { true: selected.reduce((total, row) => total + row.protocols.stream.true, 0), false: selected.reduce((total, row) => total + row.protocols.stream.false, 0) },
        },
        latency: Object.fromEntries(['totalMs', 'totalSamples', 'firstContentMs', 'firstContentSamples', 'connectMs', 'connectSamples', 'tlsMs', 'tlsSamples'].map(key => [key, sum('latency.' + key) || 0])),
      };
    };
    const providerStats = [
      { providerId: 'default', ...combine(rows.filter((_, index) => index % 2 === 0)) },
      { providerId: 'backup', ...combine(rows.filter((_, index) => index % 2 === 1)) },
    ];
    const modelStats = [
      { providerId: 'default', modelId: 'example-text-model', ...combine(rows.filter((_, index) => index % 2 === 0)) },
      { providerId: 'backup', modelId: 'example-reasoning-model', ...combine(rows.filter((_, index) => index % 2 === 1)) },
    ];
    const now = Date.now();
    const minuteMs = 60000;
    const currentMinute = Math.floor(now / minuteMs);
    const minutes = [];
    for (let i = 59; i >= 0; i--) {
      const epochMinute = currentMinute - i;
      const seed = i % 7;
      let total, succeeded;
      if (seed === 0) { total = 0; succeeded = 0; }
      else if (seed === 1) { total = 10; succeeded = 10; }
      else if (seed === 2) { total = 8; succeeded = 7; }
      else if (seed === 3) { total = 5; succeeded = 2; }
      else if (seed === 4) { total = 3; succeeded = 0; }
      else { total = 12; succeeded = 12; }
      minutes.push({ minute: epochMinute, total, succeeded });
    }
    const requestUsage = (values, known = true) => Object.fromEntries(Object.entries(values).map(([key, tokens]) => [key, { tokens: known ? tokens : null, known }]));
    const recent = [
      { timestamp: new Date(now - 55000).toISOString(), providerId: 'default', modelId: 'example-text-model', responseModelId: 'example-text-model-2026-12', method: 'POST', endpoint: '/v1/chat/completions', inboundProtocol: 'http1', upstreamProtocol: 'chat', responseContentType: 'application/json', stream: false, upstreamStatus: 200, localErrorKind: null, aborted: false, elapsedTotalMs: 842, headersMs: 231, firstBodyByteMs: 284, firstContentMs: 312, connectMs: 45, tlsMs: 128, usage: requestUsage({ inputTokens: 1380, outputTokens: 426, totalTokens: 1806, cacheReadTokens: 240, cacheWriteTokens: 82, reasoningTokens: 0, toolUseTokens: 0 }), targetIp: '203.0.113.17', targetIpSource: 'direct_socket_peer', proxyPeerIp: null },
      { timestamp: new Date(now - 118000).toISOString(), providerId: 'backup', modelId: 'example-reasoning-model', responseModelId: 'example-reasoning-model-preview', method: 'POST', endpoint: '/v1/responses', inboundProtocol: 'http1', upstreamProtocol: 'responses', responseContentType: 'text/event-stream', stream: true, upstreamStatus: 200, localErrorKind: null, aborted: false, elapsedTotalMs: 2617, headersMs: 508, firstBodyByteMs: 562, firstContentMs: 794, connectMs: null, tlsMs: null, usage: requestUsage({ inputTokens: 2940, outputTokens: 1164, totalTokens: 4104, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 508, toolUseTokens: 0 }), targetIp: '192.0.2.42', targetIpSource: 'connect_target_local_dns', proxyPeerIp: '198.51.100.22' },
      { timestamp: new Date(now - 204000).toISOString(), providerId: 'default', modelId: 'example-text-model', responseModelId: 'unknown', method: 'POST', endpoint: '/v1/chat/completions', inboundProtocol: 'http1', upstreamProtocol: 'chat', responseContentType: 'application/json', stream: false, upstreamStatus: 502, localErrorKind: 'upstream_error', aborted: false, elapsedTotalMs: 481, headersMs: 479, firstBodyByteMs: null, firstContentMs: null, connectMs: null, tlsMs: null, usage: requestUsage({}, false), targetIp: null, targetIpSource: 'proxy_target_unresolved', proxyPeerIp: '198.51.100.9' },
      { timestamp: new Date(now - 286000).toISOString(), providerId: 'backup', modelId: 'example-reasoning-model', responseModelId: 'example-reasoning-model-upstream', method: 'POST', endpoint: '/v1/responses', inboundProtocol: 'http1', upstreamProtocol: 'responses', responseContentType: 'text/event-stream', stream: true, upstreamStatus: 200, localErrorKind: null, aborted: false, elapsedTotalMs: 1792, headersMs: 386, firstBodyByteMs: 424, firstContentMs: 613, connectMs: 62, tlsMs: 195, usage: requestUsage({ inputTokens: 2112, outputTokens: 792, totalTokens: 2904, cacheReadTokens: 372, cacheWriteTokens: 126, reasoningTokens: 330, toolUseTokens: 0 }), targetIp: '192.0.2.64', targetIpSource: 'connect_target_local_dns', proxyPeerIp: '198.51.100.22' },
      { timestamp: new Date(now - 340000).toISOString(), providerId: 'default', modelId: 'example-text-model', responseModelId: 'example-text-model-2026-12', method: 'POST', endpoint: '/v1/chat/completions', inboundProtocol: 'http1', upstreamProtocol: 'chat', responseContentType: null, stream: false, upstreamStatus: null, localErrorKind: 'aborted', aborted: true, elapsedTotalMs: 1200, headersMs: null, firstBodyByteMs: null, firstContentMs: null, connectMs: null, tlsMs: null, usage: requestUsage({}, false), targetIp: null, targetIpSource: 'unknown', proxyPeerIp: null },
    ];
    const start = new Date(today - (days - 1) * dayMs).toISOString();
    const until = new Date(today + dayMs - 1).toISOString();
    const realtimeRequests = 3;
    return {
      days, timezone: 'UTC', since: start, until, observedSince: new Date(now - 60000).toISOString(), updatedAt: new Date(now).toISOString(), ledgerState: 'ready · 预览示例数据',
      realtime: { windowSeconds: 60, observedSeconds: 60, rpm: realtimeRequests, knownTpm: 428, knownUsageRequests: 2, unknownUsageRequests: 1, minutes, droppedRequests: 0 },
      lifetime: combine(rows), daily: rows, byProvider: providerStats, byModel: modelStats, recent,
    };
  }
  function probeRun(args, delay) {
    checkInput(args, ['planId', 'confirmed']);
    if (typeof args.planId !== 'string' || !/^[a-f0-9]{64}$/.test(args.planId) || args.confirmed !== true) throw Error('探测确认无效');
    const entry = plans.get(args.planId);
    if (!entry) throw Error('探测计划已失效，请重新规划');
    plans.delete(args.planId);
    if (entry.expiresAt <= Date.now()) throw Error('探测计划已失效，请重新规划');
    if (entry.fingerprint !== JSON.stringify(getProvider(entry.plan.providerId))) throw Error('配置已变化，请重新规划');
    return new Promise((resolve, reject) => {
      let timer, expiryTimer;
      const cancel = () => {
        clearTimeout(timer);
        clearTimeout(expiryTimer);
        runs.delete(args.planId);
        reject(Error('探测已取消或过期'));
      };
      expiryTimer = setTimeout(cancel, Math.max(1, entry.expiresAt - Date.now()));
      timer = setTimeout(() => {
        if (entry.expiresAt <= Date.now()) return cancel();
        clearTimeout(expiryTimer);
        runs.delete(args.planId);
        const results = ITEMS.map((id, index) => {
          const selected = entry.plan.items.includes(id), concurrency = id === 'concurrency';
          return {
            id, status: selected ? 'passed' : 'not_tested', requestCount: selected ? (concurrency ? 3 : 1) : 0,
            httpStatus: selected && !concurrency ? 200 : null, kind: selected ? 'ok' : 'not_tested',
            totalMs: selected ? 120 + index * 71 : null, firstContentMs: selected && id === 'stream' ? 87 : null,
            receivedChars: selected && id !== 'connectivity' && !concurrency ? 32 : 0,
            finishStatus: selected && id !== 'connectivity' && !concurrency ? (entry.plan.apiType === 'responses' ? 'completed' : id === 'tool' ? 'tool_calls' : 'stop') : null,
            metadata: selected && id === 'connectivity' ? { modelListed: true } : {},
            ...(selected && concurrency ? { passedCount: 3, failedCount: 0, kinds: ['ok', 'ok', 'ok'] } : {}),
          };
        });
        resolve({ planId: args.planId, results });
      }, delay ?? 600);
      runs.set(args.planId, { cancel });
    });
  }
  async function invoke(handler, args = {}) {
    record(handler, args);
    const delay = nextDelays.get(handler), error = nextErrors.get(handler);
    nextDelays.delete(handler);
    nextErrors.delete(handler);
    if (handler === 'ui.probeRun' && !error) return probeRun(args, delay);
    if (delay !== undefined) await wait(delay);
    if (error) throw Error(error);
    if (handler === 'ui.getState') return state(args);
    if (handler === 'ui.telemetry.query') {
      checkInput(args, ['days']);
      if (![7, 15, 30].includes(args.days)) throw Error('统计范围必须为 7、15 或 30 天');
      return telemetrySample(args.days);
    }
    if (handler === 'ui.saveConfig') return save(args);
    if (['ui.start', 'ui.stop', 'ui.toggle'].includes(handler)) {
      const start = handler === 'ui.start' || (handler === 'ui.toggle' && !running);
      if (start && !configured()) throw Error('请先填写供应商上游地址并保存配置');
      running = start;
      manuallyStopped = !start;
      statePatch = {};
      const result = publish();
      return { ok: true, running, port: result.port, localBaseUrl: result.localBaseUrl, message: running ? '反代已启动' : '反代已停止' };
    }
    if (handler === 'ui.overlay.toggle') {
      overlayOpen = !overlayOpen;
      publish();
      return { ok: true, overlayActive: overlayOpen };
    }
    if (handler === 'ui.clearStats') {
      stats = { ...stats, requests: 0, forwarded: 0, clientErrors: 0, upstreamErrors: 0, recent: [], lastError: null };
      publish();
      return { ok: true };
    }
    if (handler === 'ui.probeModels') {
      checkInput(args, ['providerId', 'refresh'], ['providerId']);
      const p = getProvider(args.providerId);
      if (args.refresh !== undefined && typeof args.refresh !== 'boolean') throw Error('探测参数无效');
      if (args.refresh === true || !cachedCatalog(p)) {
        if (catalogs.size >= 128) catalogs.delete(catalogs.keys().next().value);
        catalogs.set(catalogFingerprint(p), { updatedAt: Date.now() });
      }
      return { providerId: args.providerId, models: models.slice(), partial: false };
    }
    if (handler === 'ui.probePlan') {
      checkInput(args, ['providerId', 'model', 'apiType', 'items']);
      const p = getProvider(args.providerId);
      const catalog = cachedCatalog(p);
      if (p.apiKeys.length > 1 && !catalog) throw Error('请先读取模型列表，再准备检测。');
      if (catalog && !models.includes(args.model)) throw Error('当前供应商没有提供所选模型，请重新读取模型列表。');
      const plan = createPlan(args), planId = (++sequence).toString(16).padStart(64, '0'), expiresAt = Date.now() + 300000;
      if (plans.size >= 128) plans.delete(plans.keys().next().value);
      plans.set(planId, { plan, expiresAt, fingerprint: JSON.stringify(p) });
      return { planId, expiresAt, summary: { ...plan, providerName: p.name } };
    }
    if (handler === 'ui.probeCancel') {
      checkInput(args, ['planId']);
      if (typeof args.planId !== 'string' || !/^[a-f0-9]{64}$/.test(args.planId)) throw Error('探测取消参数无效');
      const run = runs.get(args.planId);
      if (!run) return { cancelled: false };
      run.cancel();
      return { cancelled: true };
    }
    if (handler === 'ui.site.sites') {
      checkInput(args, ['providerId'], []);
      if (args.providerId !== undefined && (typeof args.providerId !== 'string' || !PROVIDER_ID.test(args.providerId))) fail('input_invalid');
      return { sites: siteRecords.filter(site => !args.providerId || site.providerId === args.providerId).map(siteView) };
    }
    if (handler === 'ui.site.accounts') {
      checkInput(args, ['providerId', 'siteId'], []);
      if (args.providerId !== undefined && (typeof args.providerId !== 'string' || !PROVIDER_ID.test(args.providerId))) fail('input_invalid');
      if (args.siteId !== undefined) siteById(args.siteId);
      return { accounts: siteAccounts.filter(account => (!args.providerId || account.providerId === args.providerId) && (!args.siteId || account.siteId === args.siteId)).map(accountView) };
    }
    if (handler === 'ui.site.settings') { checkInput(args, [], []); return { settings: clone(siteSettings) }; }
    if (handler === 'ui.site.settingsSave') {
      checkInput(args, ['settings'], ['settings']);
      setSiteFixtures({ settings: args.settings });
      return { settings: clone(siteSettings) };
    }
    if (handler === 'ui.site.siteSave') return saveSite(args);
    if (handler === 'ui.site.siteDelete') {
      checkInput(args, ['siteId'], ['siteId']);
      const site = siteById(args.siteId);
      if (siteAccounts.some(account => account.siteId === site.siteId)) fail('site_has_accounts');
      siteRecords = siteRecords.filter(item => item.siteId !== site.siteId);
      return { removed: true };
    }
    if (handler === 'ui.site.accountSave') return saveAccount(args);
    if (handler === 'ui.site.accountDelete') {
      checkInput(args, ['accountId'], ['accountId']);
      const account = accountById(args.accountId);
      siteAccounts = siteAccounts.filter(item => item.id !== account.id);
      siteCredentials.delete(account.id);
      return { removed: true };
    }
    if (handler === 'ui.site.login') return loginSiteAccount(args);
    if (handler === 'ui.site.refresh') return refreshSiteAccount(args);
    if (handler === 'ui.site.claim') return claimSiteAccount(args);
    throw Error('预览未实现 handler：' + handler);
  }
  const subscribe = (set, callback) => { set.add(callback); return () => set.delete(callback); };
  window.previewControls = {
    failNext(handler, message = '示例：本次操作失败') { nextErrors.set(handler, String(message)); },
    delayNext(handler, ms) {
      if (!Number.isFinite(ms) || ms < 0 || ms > 300000) throw Error('延迟必须为 0 到 300000 毫秒');
      nextDelays.set(handler, ms);
    },
    pushStatus(patch = {}) {
      const copy = clone(patch);
      if (copy.stats) { stats = { ...stats, ...copy.stats }; delete copy.stats; }
      statePatch = { ...statePatch, ...copy };
      if (Object.hasOwn(copy, 'running')) running = !!copy.running;
      if (Object.hasOwn(copy, 'overlayActive')) overlayOpen = !!copy.overlayActive;
      return publish();
    },
    getState: () => state(),
    emitOverlay: message => { for (const callback of overlayEvents) callback(clone(message)); },
    site: {
      setFixtures: setSiteFixtures,
      getFixtures: () => ({ sites: siteRecords.map(siteView), accounts: siteAccounts.map(accountView), settings: clone(siteSettings) }),
      setState(accountId, state) {
        if (!SITE_STATES.includes(state)) fail('input_invalid');
        return setAccountState(accountById(accountId), state);
      },
      reset: siteDefaults,
    },
    get calls() { return window.calls; },
    get copied() { return window.copied; },
  };
  window.pushProxyStatus = window.previewControls.pushStatus;
  window.emitOverlay = window.previewControls.emitOverlay;
  window.aicode = {
    invoke, context: async () => ({ sessionId: 'preview-example-session' }),
    events: { on: callback => subscribe(events, callback) },
    clipboard: { async write(text) { window.copied = String(text); } },
    async call(method, args) {
      if (method !== 'host.clipboard.write') throw Error('预览未实现 host 方法：' + method);
      window.copied = String(args.text);
      return { ok: true };
    },
    overlay: {
      async create(options = {}) { overlayOpen = true; overlayVisibility = options.visibilityPolicy || 'foreground'; publish(); return { overlayId: 'preview-overlay' }; },
      async close() { overlayOpen = false; publish(); return { ok: true }; },
      async resize(width, height, options) { overlaySize = { width, height }; window.overlayResizes.push({ width, height, options }); return clone(overlaySize); },
      async setDragRegion(rect) { window.dragRegions.push(clone(rect)); return { ok: true }; },
      async self() { return { overlayId: 'preview-overlay', ...overlaySize, visibilityPolicy: overlayVisibility }; },
      async postMessage(message) {
        if (message.type === 'ready' || message.type === 'closed') { overlayOpen = message.type === 'ready'; publish(); }
        return { ok: true };
      },
      onMessage: callback => subscribe(overlayEvents, callback),
    },
  };
}

function bridgeScript() {
  const providers = fs.readFileSync(path.join(__dirname, '../dist/providers.js'), 'utf8');
  return `'use strict';\n(${installPreview})( (() => { const module = { exports: {} };\n${providers}\nreturn module.exports; })(), (() => { const ITEMS = ['connectivity','nonStream','stream','fingerprint','tool','image','concurrency']; const REQUESTS = {connectivity:1,nonStream:1,stream:1,fingerprint:1,tool:1,image:1,concurrency:3}; return ${createPlan}; })() );`;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2' };
const BADGE = '<div id="previewBadge" role="note" style="position:fixed;top:4px;right:6px;z-index:2147483647;pointer-events:none;padding:2px 6px;border-radius:6px;background:#eef3f8e8;color:#556574;font:10px/1.4 system-ui,sans-serif;box-shadow:0 0 0 1px #64748b26">交互预览 · 示例数据</div>';

function createPreviewServer({ pagesDir = path.join(__dirname, '../pages') } = {}) {
  const root = fs.realpathSync(pagesDir);
  const bridge = bridgeScript();
  return http.createServer((req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    const end = (status, text) => { res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }); res.end(text); };
    if (!['GET', 'HEAD'].includes(req.method)) { res.setHeader('allow', 'GET, HEAD'); return end(405, '方法不允许'); }
    let pathname;
    try { pathname = decodeURIComponent(req.url.split('?')[0]); } catch (_) { return end(400, '路径编码无效'); }
    if (!pathname.startsWith('/') || /[\\\0]/.test(pathname) || pathname.split('/').some(part => part === '.' || part === '..')) return end(403, '路径不允许');
    if (pathname === '/__aicode/aicode.js') {
      res.writeHead(200, { 'content-type': TYPES['.js'] });
      return res.end(req.method === 'HEAD' ? undefined : bridge);
    }
    if (pathname === '/' || pathname === '/config' || pathname === '/config/') pathname = '/config.html';
    if (pathname === '/overlay' || pathname === '/overlay/') pathname = '/overlay.html';
    if (pathname.startsWith('/pages/')) pathname = pathname.slice(6);
    const ext = path.extname(pathname).toLowerCase();
    if (!TYPES[ext] || (ext === '.html' && !['/config.html', '/overlay.html'].includes(pathname))) return end(404, '资源不存在');
    try {
      const file = fs.realpathSync(path.join(root, pathname));
      if (!file.startsWith(root + path.sep)) return end(403, '路径不允许');
      if (!fs.statSync(file).isFile()) return end(404, '资源不存在');
      let body = fs.readFileSync(file);
      if (ext === '.html') body = body.toString('utf8').replace('</body>', BADGE + '\n</body>');
      res.writeHead(200, { 'content-type': TYPES[ext] });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (error) {
      return end(error.code === 'EACCES' ? 403 : 404, '资源不存在');
    }
  });
}

if (require.main === module) {
  const port = process.env.PORT === undefined ? 18789 : Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('PORT 必须为 0 到 65535 的整数');
  const server = createPreviewServer();
  server.listen(port, '127.0.0.1', () => console.log('交互预览 · 示例数据：http://127.0.0.1:' + server.address().port));
}

module.exports = { createPreviewServer, bridgeScript };
