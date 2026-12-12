'use strict';

const VERSION = 2;
const MAX_ACCOUNTS = 100;
const MAX_SITES = 100;
const SITE_ID = /^[a-zA-Z0-9_-]{8,80}$/;
const MAX_SECRET_BYTES = 64 * 1024;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const ACCOUNT_ID = /^[a-zA-Z0-9_-]{8,80}$/;
const PROVIDER_ID = /^[a-z][a-z0-9-]{0,63}$/;
const SECRET_PREFIX = 'site-account-v1-';
const SITES = Object.freeze({
  openminds: { origin: 'https://openminds.one', resetHour: 0, status: ['GET', '/claim/api/status'], claim: ['POST', '/claim/api/daily'], dashboard: true },
  casa: { origin: 'https://apikey.casa', resetHour: 0, status: ['GET', '/api/v1/redeem/checkin'], claim: ['POST', '/api/v1/redeem/checkin'], dashboard: true },
  apifuli: { origin: 'https://apifuli.com', resetHour: 0, status: ['GET', '/api/v1/redeem/checkin?month={month}&page=1&page_size=20'], claim: ['POST', '/api/v1/redeem/checkin'], dashboard: true },
  omniai: { origin: 'https://sub.omniai.cc', resetHour: 0, status: ['GET', '/api/checkin/status'], claim: ['POST', '/api/checkin'], dashboard: true },
  xingchi: { origin: 'https://api.xingchiapi.com', resetHour: 0, status: ['GET', '/api/v1/user/checkin'], claim: ['POST', '/api/v1/user/checkin'], dashboard: true },
  king: { origin: 'https://ai.chatflowsai.com', resetHour: 12, status: ['GET', '/api/checkin/status'], claim: ['POST', '/api/checkin'], dashboard: true },
  agentrouter: { origin: 'https://agentrouter.org', resetHour: null, status: null, claim: null, dashboard: false },
});
const DASHBOARD_PATHS = [
  '/api/v1/user/profile',
  '/api/v1/usage/dashboard/stats',
];
const DASHBOARD_FIELDS = new Set([
  'balance', 'today_actual_cost', 'total_actual_cost', 'today_cost', 'total_cost',
  'today_requests', 'total_requests', 'today_tokens', 'total_tokens',
  'today_input_tokens', 'today_output_tokens', 'total_input_tokens', 'total_output_tokens',
  'today_cache_creation_tokens', 'today_cache_read_tokens', 'total_cache_creation_tokens', 'total_cache_read_tokens',
  'total_api_keys', 'active_api_keys', 'rpm', 'tpm', 'average_duration_ms',
  'daily_limit_usd', 'daily_usage_usd', 'daily_window_resets_at',
  'weekly_limit_usd', 'weekly_usage_usd', 'weekly_window_resets_at',
  'monthly_limit_usd', 'monthly_usage_usd', 'monthly_window_resets_at',
  'status', 'expires_at', 'by_platform', 'period_key', 'next_reset_at',
]);
const STATUS_FIELDS = new Set([
  'enabled', 'claimed_today', 'claimed_amount', 'available', 'balance', 'target_usd',
  'checked_in', 'reward', 'date', 'consecutive_days', 'streak_day', 'rewards', 'calendar', 'history',
  'can_checkin', 'amount', 'period_key', 'next_reset_at', 'streak', 'base_amount',
  'tomorrow_amount', 'month_count', 'month_total', 'total_count', 'total_amount', 'status',
  'checked_in_at',
]);
const SAFE_ERROR_CODES = new Set(['http_error', 'auth_required', 'invalid_response', 'network_error', 'timeout', 'site_error', 'unsupported', 'verification_required', 'identity_unverified', 'identity_mismatch', 'invalid_credentials', 'endpoint_unsupported', 'refresh_failed']);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function plainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function exactKeys(value, allowed, code) {
  if (!plainObject(value) || Object.keys(value).some((key) => !allowed.has(key))) throw fail(code);
}

function cleanText(value, max, code, optional = false) {
  if (optional && value === undefined) return undefined;
  if (typeof value !== 'string') throw fail(code);
  const normalized = value.trim();
  if (!normalized || normalized.length > max || /[\u0000-\u001f\u007f]/.test(normalized)) throw fail(code);
  return normalized;
}

function cleanPassword(value) {
  if (typeof value !== 'string' || !value || value.length > 4096 || /[\u0000-\u001f\u007f]/.test(value)) throw fail('credential_invalid');
  return value;
}

function safeFields(value, fields, depth = 0) {
  if (!plainObject(value) || depth > 4) return {};
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (!fields.has(key)) continue;
    if (item === null || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item)) || (typeof item === 'string' && item.length <= 256)) {
      result[key] = item;
    } else if (Array.isArray(item) && item.length <= 32) {
      result[key] = item.map((entry) => plainObject(entry) ? safeFields(entry, new Set(['platform', 'name', 'today_actual_cost', 'total_actual_cost', 'today_requests', 'total_requests', 'today_tokens', 'total_tokens']), depth + 1) : (typeof entry === 'string' && entry.length <= 128 ? entry : null));
    } else if (plainObject(item)) {
      result[key] = safeFields(item, fields, depth + 1);
    }
  }
  return result;
}

function unwrap(value) {
  if (!plainObject(value)) return value;
  if (Object.hasOwn(value, 'code')) {
    if (value.code !== 0) throw fail('site_error');
    if (!Object.hasOwn(value, 'data')) throw fail('invalid_response');
    return value.data;
  }
  return value;
}

function dateKey(value = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(value);
}

function nextReset(hour) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const current = new Date(`${values.year}-${values.month}-${values.day}T${String(hour).padStart(2, '0')}:00:00+08:00`);
  if (current.getTime() <= Date.now()) current.setDate(current.getDate() + 1);
  return current.toISOString();
}

function getRecord(snapshot, id) {
  return snapshot.accounts.find((item) => item.id === id);
}

function loginName(value) {
  if (!value) return null;
  const text = String(value);
  const at = text.lastIndexOf('@');
  if (at > 0) return text.slice(0, 1) + '***' + text.slice(at);
  return text.length < 3 ? '*'.repeat(text.length) : text.slice(0, 1) + '***' + text.slice(-1);
}

function cleanOrigin(value) {
  const text = cleanText(value, 512, 'site_invalid');
  let url;
  try { url = new URL(text); } catch (_) { throw fail('site_invalid'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash || text !== url.origin && text !== url.origin + '/') throw fail('site_invalid');
  return url.origin;
}

function relativePath(value, origin) {
  const path = cleanText(value, 1024, 'site_invalid');
  if (path !== value || !path.startsWith('/') || path.startsWith('//') || /[\\\\#\s]/.test(path) || /%(?:0[0-9a-f]|1[0-9a-f]|7f|2f|5c)/i.test(path)) throw fail('site_invalid');
  let url;
  try { url = new URL(path, origin); } catch (_) { throw fail('site_invalid'); }
  if (url.origin !== origin || url.username || url.password) throw fail('site_invalid');
  return path;
}

function jsonBody(value) {
  if (!plainObject(value)) throw fail('site_invalid');
  let size = 0;
  function visit(item, depth) {
    if (depth > 6 || ++size > 1024) throw fail('site_invalid');
    if (item === null || typeof item === 'boolean' || typeof item === 'number' && Number.isFinite(item)) return;
    if (typeof item === 'string' && item.length <= 8192) return;
    if (!Array.isArray(item) && !plainObject(item)) throw fail('site_invalid');
    for (const [key, child] of Object.entries(item)) {
      if (key.length > 128 || /^(?:__proto__|prototype|constructor|token|password|authorization|cookie|api[_-]?key|access[_-]?token|refresh[_-]?token|session[_-]?token)$/i.test(key)) throw fail('site_invalid');
      visit(child, depth + 1);
    }
  }
  visit(value, 0);
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text, 'utf8') > 8192) throw fail('site_invalid');
  return JSON.parse(text);
}

const SITE_HOST_TYPES = [
  ['openminds.one', 'openminds'],
  ['api.xingchiapi.com', 'xingchi'],
  ['agentrouter.org', 'agentrouter'],
  ['ps.air-outer.com', 'agentrouter'],
  ['apikey.casa', 'casa'],
  ['apifuli.com', 'apifuli'],
  ['omniai.cc', 'omniai'],
  ['chatflowsai.com', 'king'],
];

function detectSiteType(origin, explicitType) {
  if (explicitType !== undefined && explicitType !== 'auto') return explicitType;
  let hostname;
  try { hostname = new URL(origin).hostname.toLowerCase(); } catch (_) { return 'custom'; }
  return SITE_HOST_TYPES.find(([domain]) => hostname === domain || hostname.endsWith('.' + domain))?.[1] || 'custom';
}

function normalizeSite(value) {
  exactKeys(value, new Set(['siteId', 'providerId', 'siteType', 'label', 'origin', 'manualPath', 'config', 'learnedClaim']), 'site_invalid');
  if (typeof value.siteId !== 'string' || !SITE_ID.test(value.siteId)) throw fail('site_invalid');
  const providerId = value.providerId ?? null;
  if (providerId !== null && (typeof providerId !== 'string' || !PROVIDER_ID.test(providerId))) throw fail('site_invalid');
  const siteType = detectSiteType(value.origin, value.siteType);
  if (typeof siteType !== 'string' || siteType !== 'custom' && !Object.hasOwn(SITES, siteType)) throw fail('site_invalid');
  const origin = cleanOrigin(value.origin === undefined ? SITES[siteType]?.origin : value.origin);
  const site = { siteId: value.siteId, providerId, siteType, label: cleanText(value.label, 80, 'site_invalid'), origin, manualPath: relativePath(value.manualPath === undefined ? '/' : value.manualPath, origin) };
  if (value.learnedClaim !== undefined && value.learnedClaim !== null) {
    exactKeys(value.learnedClaim, new Set(['origin', 'method', 'path', 'body']), 'site_invalid');
    const learned = value.learnedClaim;
    if (learned.origin !== origin || learned.method !== 'POST') throw fail('site_invalid');
    const path = relativePath(learned.path, origin);
    if (!/^\/(?:api\/)?(?:(?:v[1-9]|user|users|account|me|self)\/)*(?:check[-_]?in|daily[-_]?check[-_]?in)\/?$/i.test(path)) throw fail('site_invalid');
    site.learnedClaim = { origin, method: 'POST', path, ...(learned.body === undefined ? {} : { body: jsonBody(learned.body) }) };
  }
  if (siteType !== 'custom') {
    if (value.config !== undefined) throw fail('site_invalid');
    return site;
  }
  exactKeys(value.config, new Set(['status', 'claim', 'loginPath', 'tokenMode', 'fields']), 'site_invalid');
  const config = value.config;
  exactKeys(config.status, new Set(['method', 'path', 'body']), 'site_invalid');
  if (!['GET', 'POST'].includes(config.status.method) || config.status.body !== undefined && config.status.method !== 'POST') throw fail('site_invalid');
  const loginOnly = config.claim === null || config.claim?.path === null;
  if (!loginOnly) {
    exactKeys(config.claim, new Set(['method', 'path', 'body']), 'site_invalid');
    if (!['GET', 'POST'].includes(config.claim.method) || config.claim.body !== undefined && config.claim.method !== 'POST') throw fail('site_invalid');
  }
  if (config.loginPath !== undefined) relativePath(config.loginPath, origin);
  if (!['bearer', 'x-api-key'].includes(config.tokenMode)) throw fail('site_invalid');
  exactKeys(config.fields, new Set(['canClaim', 'claimed', 'enabled', 'reward', 'nextReset']), 'site_invalid');
  if (!config.fields.canClaim && !config.fields.claimed) throw fail('site_invalid');
  for (const path of Object.values(config.fields)) {
    if (typeof path !== 'string' || path.length > 256 || !/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(path) || path.split('.').some((key) => ['__proto__', 'prototype', 'constructor'].includes(key))) throw fail('site_invalid');
  }
  site.config = {
    status: { method: config.status.method, path: relativePath(config.status.path, origin), ...(config.status.body === undefined ? {} : { body: jsonBody(config.status.body) }) },
    claim: loginOnly ? null : { method: config.claim.method, path: relativePath(config.claim.path, origin), ...(config.claim.body === undefined ? {} : { body: jsonBody(config.claim.body) }) },
    ...(config.loginPath === undefined ? {} : { loginPath: relativePath(config.loginPath, origin) }),
    tokenMode: config.tokenMode,
    fields: { ...config.fields },
  };
  return site;
}

function legacySite(providerId, siteType) {
  const siteId = 'site_' + require('node:crypto').createHash('sha256').update(providerId + '\0' + siteType).digest('hex').slice(0, 32);
  return normalizeSite({ siteId, providerId, siteType, label: siteType });
}

function customStatus(raw, fields) {
  if (!plainObject(raw)) throw fail('invalid_response');
  const status = {};
  const names = { canClaim: 'can_checkin', claimed: 'claimed_today', enabled: 'enabled', reward: 'reward', nextReset: 'next_reset_at' };
  for (const [name, path] of Object.entries(fields)) {
    let value = raw;
    for (const key of path.split('.')) value = value && typeof value === 'object' && Object.hasOwn(value, key) ? value[key] : undefined;
    if (value === undefined || value === null) continue;
    if (name === 'nextReset') {
      if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT/.test(value) || !Number.isFinite(Date.parse(value))) throw fail('invalid_response');
      value = new Date(value).toISOString();
    } else if (name === 'reward' ? typeof value !== 'number' || !Number.isFinite(value) : typeof value !== 'boolean') throw fail('invalid_response');
    status[names[name]] = value;
  }
  if (typeof status.can_checkin !== 'boolean' && typeof status.claimed_today !== 'boolean') throw fail('invalid_response');
  return status;
}

function publicAccount(record, secret, cache, state) {
  return {
    id: record.id,
    siteId: record.siteId,
    providerId: record.providerId,
    siteType: record.siteType,
    label: record.label,
    loginMethod: record.siteType === 'custom' ? 'token' : 'password',
    loginName: loginName(secret && secret.login),
    hasCredential: !!(secret && (secret.login || secret.sessionToken || secret.token || secret.refreshToken)),
    hasSession: !!(secret && (secret.sessionToken || secret.token)),
    capability: 'supported',
    state: state || 'not_checked',
    statusSource: cache?.source || null,
    cache: cache || null,
  };
}

function validateSnapshot(raw) {
  if (!plainObject(raw) || ![1, VERSION].includes(raw.schemaVersion) || !Array.isArray(raw.accounts) || raw.accounts.length > MAX_ACCOUNTS || !plainObject(raw.states)) throw fail('directory_invalid');
  if (raw.schemaVersion === 1) {
    const sites = new Map();
    const accounts = raw.accounts.map((record) => {
      if (!plainObject(record) || typeof record.providerId !== 'string' || !PROVIDER_ID.test(record.providerId) || !Object.hasOwn(SITES, record.siteType)) throw fail('directory_invalid');
      const site = legacySite(record.providerId, record.siteType);
      sites.set(site.siteId, site);
      return { ...record, siteId: site.siteId };
    });
    return validateSnapshot({ schemaVersion: VERSION, sites: [...sites.values()], accounts, states: raw.states, legacyV1: raw });
  }
  if (!Array.isArray(raw.sites) || raw.sites.length > MAX_SITES) throw fail('directory_invalid');
  let sites;
  try { sites = raw.sites.map(normalizeSite); } catch (_) { throw fail('directory_invalid'); }
  const siteMap = new Map(sites.map((site) => [site.siteId, site]));
  if (siteMap.size !== sites.length) throw fail('directory_invalid');
  const ids = new Set();
  for (const record of raw.accounts) {
    const site = plainObject(record) && siteMap.get(record.siteId);
    if (!site || typeof record.id !== 'string' || !ACCOUNT_ID.test(record.id) || ids.has(record.id) || record.providerId !== site.providerId || record.siteType !== site.siteType || typeof record.label !== 'string' || record.label.length > 80 || typeof record.enabled !== 'boolean' || (record.identityId !== undefined && record.identityId !== null && (typeof record.identityId !== 'string' || record.identityId.length > 256))) throw fail('directory_invalid');
    ids.add(record.id);
  }
  const states = {};
  for (const [id, value] of Object.entries(raw.states)) {
    if (!ids.has(id) || !plainObject(value)) continue;
    const state = ['not_checked', 'needs_login', 'claimable', 'claimed', 'paused', 'balance_full', 'unknown', 'query_failed', 'result_pending'].includes(value.state) ? value.state : 'unknown';
    const status = value.status === null ? null : safeFields(value.status, STATUS_FIELDS);
    const dashboard = safeFields(value.dashboard, DASHBOARD_FIELDS);
    const errors = {};
    if (plainObject(value.errors)) {
      for (const [path, code] of Object.entries(value.errors)) {
        if ((path === 'status' || DASHBOARD_PATHS.includes(path) || path === 'login') && SAFE_ERROR_CODES.has(code)) errors[path] = code;
      }
    }
    states[id] = {
      state,
      checkedAt: typeof value.checkedAt === 'string' && value.checkedAt.length <= 40 ? value.checkedAt : null,
      status,
      dashboard,
      errors,
      nextResetAt: typeof value.nextResetAt === 'string' && value.nextResetAt.length <= 40 ? value.nextResetAt : null,
      resetBasis: ['server', 'estimated_asia_shanghai', 'unknown'].includes(value.resetBasis) ? value.resetBasis : 'unknown',
      ...(value.source === 'browser' || value.source === 'api' ? { source: value.source } : {}),
    };
    for (const key of Object.keys(states[id])) if (!Object.hasOwn(value, key)) delete states[id][key];
  }
  return { schemaVersion: VERSION, sites, accounts: raw.accounts, states, ...(raw.legacyV1 ? { legacyV1: raw.legacyV1 } : {}) };
}

function createSiteAccounts({ hostCall, store, getProviders, secretCipher = null }) {
  if (typeof hostCall !== 'function' || !store || typeof store.read !== 'function' || typeof store.write !== 'function' || typeof getProviders !== 'function') throw new TypeError('invalid_dependencies');
  let loaded;
  let loading;
  let queue = Promise.resolve();
  const locks = new Map();

  function serialize(fn) {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  }

  function withProviderUpdate(providerIds, action) {
    if (!Array.isArray(providerIds) || providerIds.some((id) => typeof id !== 'string') || typeof action !== 'function') throw fail('input_invalid');
    const retained = new Set(providerIds);
    return serialize(async () => {
      const snapshot = await load();
      if (snapshot.accounts.some((account) => account.providerId && !retained.has(account.providerId))) throw fail('provider_has_accounts');
      if (snapshot.sites.some((site) => site.providerId && !retained.has(site.providerId))) throw fail('provider_has_sites');
      return action();
    });
  }

  async function load() {
    if (loaded) return loaded;
    if (loading) return loading;
    loading = (async () => {
      const raw = await store.read();
      if (raw === null || raw === undefined || raw === '') return { schemaVersion: VERSION, sites: [], accounts: [], states: {} };
      let parsed;
      let checked;
      try { parsed = JSON.parse(raw); checked = validateSnapshot(parsed); } catch (error) { if (error.code) throw error; throw fail('directory_invalid'); }
      if (parsed.schemaVersion === 1) await store.write(JSON.stringify(checked));
      return checked;
    })();
    try { loaded = await loading; return loaded; } finally { loading = null; }
  }

  async function persist(snapshot) {
    const checked = validateSnapshot(snapshot);
    await store.write(JSON.stringify(checked));
    loaded = checked;
    return checked;
  }

  async function getSecret(id) {
    try {
      const value = await hostCall('host.secrets.get', { key: SECRET_PREFIX + id }, 15000);
      const raw = typeof value === 'string' ? value : value && typeof value.value === 'string' ? value.value : null;
      if (!raw) return null;
      if (Buffer.byteLength(raw, 'utf8') > MAX_SECRET_BYTES) throw fail('credential_invalid');
      let parsed = JSON.parse(raw);
      if (parsed?.enc === 'aes-256-gcm') {
        if (!secretCipher) throw fail('credential_invalid');
        const decrypted = await secretCipher.decrypt(parsed, 'site-account:' + id);
        parsed = JSON.parse(decrypted);
      }
      exactKeys(parsed, new Set(['login', 'password', 'sessionToken', 'refreshToken', 'token']), 'credential_invalid');
      for (const key of ['token', 'sessionToken', 'refreshToken']) {
        if (parsed[key] !== undefined && parsed[key] !== null && (typeof parsed[key] !== 'string' || !parsed[key] || parsed[key].length > 8192 || /[\u0000-\u001f\u007f]/.test(parsed[key]))) throw fail('credential_invalid');
      }
      return parsed;
    } catch (error) {
      if (error && error.code === 'credential_invalid') throw error;
      if (/not found|NOT_FOUND|不存在|no such/i.test(String(error && (error.code || error.message)))) return null;
      throw fail('secret_store_error');
    }
  }

  async function putSecret(id, value) {
    const plain = JSON.stringify(value);
    const raw = secretCipher
      ? JSON.stringify(await secretCipher.encrypt(plain, 'site-account:' + id))
      : plain;
    if (Buffer.byteLength(raw, 'utf8') > MAX_SECRET_BYTES) throw fail('credential_invalid');
    try { await hostCall('host.secrets.set', { key: SECRET_PREFIX + id, value: raw }, 15000); }
    catch (_) { throw fail('secret_store_error'); }
  }

  async function deleteSecret(id) {
    try { await hostCall('host.secrets.delete', { key: SECRET_PREFIX + id }, 15000); }
    catch (_) { throw fail('secret_store_error'); }
  }

  function providerExists(providerId) {
    const providers = getProviders();
    return Array.isArray(providers) && providers.some((provider) => provider && provider.id === providerId);
  }

  function lock(id, operation) {
    const prior = locks.get(id) || Promise.resolve();
    const next = prior.catch(() => {}).then(operation);
    locks.set(id, next);
    return next.finally(() => { if (locks.get(id) === next) locks.delete(id); });
  }

  function adapter(record) {
    const site = loaded.sites.find((item) => item.siteId === record.siteId);
    if (!site) throw fail('site_not_found');
    const learned = site.learnedClaim;
    const claim = learned ? [learned.method, learned.path, learned.body] : null;
    if (site.siteType !== 'custom') return { ...SITES[site.siteType], origin: site.origin, manualPath: site.manualPath, ...(claim ? { claim } : {}) };
    return { origin: site.origin, manualPath: site.manualPath, resetHour: null, dashboard: false, status: [site.config.status.method, site.config.status.path, site.config.status.body], claim: claim || (site.config.claim ? [site.config.claim.method, site.config.claim.path, site.config.claim.body] : null), loginPath: site.config.loginPath || '/api/user/login', tokenMode: site.config.tokenMode, fields: site.config.fields };
  }

  function siteErrorMessage(record, code) {
    if (code === 'verification_required' && ['xingchi', 'agentrouter'].includes(record.siteType)) return record.siteType === 'agentrouter'
      ? '站点人机验证拦截，请用浏览器辅助登录'
      : '该站登录有人机验证，请用浏览器辅助登录或粘贴网页令牌';
    if (code === 'invalid_credentials' && record.siteType === 'agentrouter') return '账号或密码错误，或账号已被封禁';
    if (code === 'invalid_credentials') return '账号或密码错误，请检查登录凭据';
    if (code === 'verification_required') return '登录需要二次验证或验证码，请用浏览器辅助登录';
    if (code === 'endpoint_unsupported') return '该站登录端点不支持账密登录，请用浏览器辅助登录或粘贴网页令牌';
    if (code === 'refresh_failed') return '网页登录会话续期失败，请重新登录或重新粘贴网页令牌';
    if (code === 'auth_required' && record.siteType === 'custom' && !adapter(record).claim) return '该站登录即签到，请提供账号密码或用浏览器辅助登录';
    if (code === 'auth_required' && record.siteType === 'agentrouter') return '请先在站点绑定邮箱并设置密码，再保存账密；登录成功即签到，无需单独签到';
    if (code === 'auth_required' && record.siteType === 'xingchi') return '没有可用网页会话，请粘贴网页令牌（localStorage.auth_token）或使用浏览器辅助登录';
    if (code === 'auth_required') return '没有可用 API 会话；已保存账密时将尝试自动登录，否则请先补充登录凭据';
    return null;
  }

  function fallback(record, code) {
    const site = adapter(record);
    const tokenGuidance = record.siteType === 'xingchi'
      ? '请粘贴网页令牌（localStorage.auth_token）或使用浏览器辅助登录；不会自动重试提交。'
      : '请在浏览器中登录站点并手动确认签到结果；不会自动重试提交。';
    return {
      browserUrl: site.origin + site.manualPath,
      manualUrl: site.origin + site.manualPath,
      manualRequired: true,
      fallbackHint: siteErrorMessage(record, code) || tokenGuidance,
      message: siteErrorMessage(record, code) || tokenGuidance,
    };
  }

  function accountInput(input) {
    exactKeys(input, new Set(['accountId', 'siteId']), 'input_invalid');
    const id = cleanText(input.accountId, 80, 'input_invalid');
    if (!ACCOUNT_ID.test(id) || input.siteId !== undefined && (typeof input.siteId !== 'string' || !SITE_ID.test(input.siteId))) throw fail('input_invalid');
    return id;
  }

  function inputRecord(snapshot, input, id) {
    const record = getRecord(snapshot, id);
    if (!record || input.siteId && record.siteId !== input.siteId) throw fail('account_not_found');
    return record;
  }

  async function request(record, secret, method, path, body) {
    const site = adapter(record);
    const url = new URL(relativePath(path, site.origin), site.origin);
    const headers = { Accept: 'application/json' };
    const token = record.siteType === 'custom' ? (secret.sessionToken || secret.token) : secret.sessionToken;
    if (token) headers[site.tokenMode === 'x-api-key' ? 'x-api-key' : 'Authorization'] = site.tokenMode === 'x-api-key' ? token : 'Bearer ' + token;
    if (record.siteType === 'custom' && method === 'POST' && body === undefined) body = {};
    let result;
    try {
      result = await hostCall('host.http.request', {
        url: url.toString(), method, headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { ...headers, 'Content-Type': 'application/json' } }),
        timeout: 30,
      }, 35000);
    } catch (error) {
      const message = String(error && error.message || '').toLowerCase();
      throw fail(/timeout|timed out/i.test(message) ? 'timeout' : 'network_error');
    }
    if (!result || typeof result.status !== 'number' || typeof result.body !== 'string' || result.truncated || Buffer.byteLength(result.body, 'utf8') > MAX_RESPONSE_BYTES) throw fail('invalid_response');
    if (/TURNSTILE|CAPTCHA|HUMAN[ _-]?VERIFICATION|verification failed|require_2fa|two[ -]?factor/i.test(result.body)) throw fail('verification_required');
    if (/invalid (?:email|password|credentials)|incorrect password|wrong password|密码错误/i.test(result.body)) throw fail('invalid_credentials');
    if (result.status === 401 || result.status === 403) throw fail('auth_required');
    if (result.status < 200 || result.status >= 300) {
      const error = fail('http_error');
      error.httpStatus = result.status;
      throw error;
    }
    let parsed;
    try { parsed = JSON.parse(result.body); } catch (_) {
      if (/<!doctype|<html|cloudflare|turnstile|challenge|esa/i.test(result.body)) throw fail('verification_required');
      throw fail('invalid_response');
    }
    return record.siteType === 'custom' ? parsed : unwrap(parsed);
  }

  function makeStatusPath(record) {
    const site = adapter(record);
    const path = site.status[1];
    return record.siteType === 'custom' ? path : path.replace('{month}', dateKey().slice(0, 7));
  }

  function accessToken(value) {
    if (!plainObject(value)) return null;
    return value.access_token || value.accessToken || value.token
      || (plainObject(value.data) && (value.data.access_token || value.data.accessToken || value.data.token)) || null;
  }

  function validToken(value) {
    return typeof value === 'string' && value && value.length <= 8192 && !/[\r\n]/.test(value);
  }

  async function loginWithPassword(record, secret, persistSession = true) {
    let loginData;
    try {
      loginData = await request(record, { sessionToken: null }, 'POST', '/api/v1/auth/login', { email: secret.login, password: secret.password });
    } catch (error) {
      if (error.code === 'auth_required') throw fail('invalid_credentials');
      if (error.code === 'http_error' && [404, 405, 501].includes(error.httpStatus)) throw fail('endpoint_unsupported');
      throw error;
    }
    if (!plainObject(loginData)) throw fail('invalid_response');
    if (loginData.require_2fa === true || loginData.temp_token) throw fail('verification_required');
    const token = accessToken(loginData);
    if (!validToken(token)) throw fail('auth_required');
    const next = { ...secret, sessionToken: token };
    if (persistSession) await putSecret(record.id, next);
    Object.assign(secret, next);
    return secret;
  }

  async function refreshWebSession(record, secret) {
    if (record.siteType !== 'xingchi' || !validToken(secret?.refreshToken)) throw fail('refresh_failed');
    try {
      const data = await request(record, { sessionToken: null }, 'POST', '/api/v1/auth/refresh', { refresh_token: secret.refreshToken });
      const token = accessToken(data);
      if (!validToken(token)) throw fail('refresh_failed');
      const refreshToken = data.refresh_token || data.refreshToken || (plainObject(data.data) && (data.data.refresh_token || data.data.refreshToken)) || secret.refreshToken;
      if (!validToken(refreshToken)) throw fail('refresh_failed');
      const next = { ...secret, sessionToken: token, refreshToken };
      await putSecret(record.id, next);
      Object.assign(secret, next);
      return secret;
    } catch (error) {
      if (error.code === 'verification_required') throw error;
      throw fail('refresh_failed');
    }
  }

  async function loadSession(record, secret) {
    if (record.siteType === 'custom' ? (secret.sessionToken || secret.token) : secret.sessionToken) return secret;
    if (record.siteType !== 'xingchi' && record.siteType !== 'agentrouter' && secret.login && secret.password) return loginWithPassword(record, secret);
    if (record.siteType === 'xingchi' && secret.refreshToken) return refreshWebSession(record, secret);
    throw fail('auth_required');
  }

  async function requestWithSessionRetry(record, secret, method, path, body) {
    try { return await request(record, secret, method, path, body); }
    catch (error) {
      if (error.code !== 'auth_required' || record.siteType !== 'xingchi' || !secret.refreshToken) throw error;
      // 每次原请求最多续期一次、重试一次；续期后仍 401 就直接报重新登录。
      const refreshed = await refreshWebSession(record, secret);
      return request(record, refreshed, method, path, body);
    }
  }

  async function loginAgentRouter(record, secret) {
    if (!secret?.login || !secret?.password) throw fail('auth_required');
    let logoutWarning = null;
    try {
      // 该站需要重新登录才触发签到；即使本地会话看似有效，也先退出再登录。
      await request(record, secret, 'POST', '/api/user/logout');
    } catch (error) {
      if (!(error.code === 'http_error' && error.httpStatus === 404)) {
        logoutWarning = '退出旧登录会话未确认，但已继续尝试账密登录';
      }
    }
    let data;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        data = await request(record, { sessionToken: null }, 'POST', '/api/user/login', {
          email: secret.login, username: secret.login, password: secret.password,
        });
      } catch (error) {
        if (error.code === 'auth_required') throw fail('invalid_credentials');
        const transient = error.code === 'invalid_response' || error.code === 'http_error'
          && (error.httpStatus === 429 || error.httpStatus >= 500);
        if (transient && attempt === 0) continue;
        // 第二次仍非 JSON 时按站点挑战处理，不继续硬撞。
        if (error.code === 'invalid_response') throw fail('verification_required');
        throw error;
      }
      if (!plainObject(data) || data.success === false) throw fail('invalid_credentials');
      if (data.success !== true) throw fail('invalid_response');
      break;
    }
    if (!plainObject(data) || data.success !== true) throw fail('invalid_response');
    // 登录响应可能只提供 checked_in；无独立签到接口，成功登录即完成该站签到动作。
    const checkedIn = plainObject(data.data) && typeof data.data.checked_in === 'boolean' ? data.data.checked_in : null;
    const token = accessToken(data);
    const { sessionToken: _staleSession, ...withoutStaleSession } = secret;
    const next = { ...withoutStaleSession, ...(validToken(token) ? { sessionToken: token } : {}) };
    await putSecret(record.id, next);
    Object.assign(secret, next);
    const state = { state: 'claimed', checkedAt: new Date().toISOString(), status: null, dashboard: {}, errors: {}, nextResetAt: nextReset(0), resetBasis: 'estimated_asia_shanghai', source: 'api' };
    await saveState(record.id, state, plainObject(data.data) && data.data.id !== undefined ? String(data.data.id) : null);
    return {
      ...state,
      result: checkedIn === false ? 'already_claimed' : 'signed',
      message: (checkedIn === false ? '登录成功，今日已签到，无需重复签到' : '登录成功，已完成签到；该站登录即签到，无需单独签到')
        + (logoutWarning ? '；' + logoutWarning : ''),
      ...(logoutWarning ? { logoutWarning } : {}),
    };
  }

  async function loginCustomSigning(record, secret) {
    if (!secret?.login || !secret?.password) throw fail('auth_required');
    const site = adapter(record);
    if (site.claim) throw fail('auth_required');
    const data = await request(record, { sessionToken: null }, 'POST', site.loginPath || '/api/user/login', {
      email: secret.login, username: secret.login, password: secret.password,
    });
    if (!plainObject(data) || data.success === false) throw fail('invalid_credentials');
    if (data.success !== true) throw fail('invalid_response');
    const token = accessToken(data);
    const next = { ...secret, ...(validToken(token) ? { sessionToken: token } : {}) };
    await putSecret(record.id, next);
    Object.assign(secret, next);
    const state = { state: 'claimed', checkedAt: new Date().toISOString(), status: null, dashboard: {}, errors: {}, nextResetAt: null, resetBasis: 'unknown', source: 'api' };
    await saveState(record.id, state);
    return { ...state, result: 'signed', message: '登录成功，已完成签到；该站登录即签到，无需单独签到' };
  }

  async function login(input) {
    const id = accountInput(input);
    return lock(id, async () => {
      const snapshot = await load();
      const record = inputRecord(snapshot, input, id);
      try {
        if (record.siteType === 'agentrouter') {
          const secret = await getSecret(id);
          return await loginAgentRouter(record, secret);
        }
        const secret = await getSecret(id);
        if (record.siteType === 'custom') {
          if (!adapter(record).claim) return loginCustomSigning(record, secret);
          if (!(secret?.sessionToken || secret?.token)) throw fail('auth_required');
          await fetchAccount(record);
          return { state: 'logged_in' };
        }
        if (record.siteType === 'xingchi' && secret?.sessionToken) {
          await fetchAccount(record);
          return { state: 'logged_in' };
        }
        if (record.siteType === 'openminds' && secret?.sessionToken && (!secret.login || !secret.password)) {
          await fetchAccount(record);
          return { state: 'logged_in' };
        }
        if (!secret || !secret.login || !secret.password) throw fail('auth_required');
        if (record.siteType === 'openminds') {
          const authenticated = await loginWithPassword(record, secret, false);
          await fetchAccount(record, true, authenticated);
          await putSecret(record.id, authenticated);
        } else await loginWithPassword(record, secret);
        return { state: 'logged_in' };
      } catch (error) {
        const code = SAFE_ERROR_CODES.has(error.code) ? error.code : 'site_error';
        const state = { state: ['auth_required', 'invalid_credentials', 'verification_required', 'timeout'].includes(code) ? 'needs_login' : 'query_failed', checkedAt: new Date().toISOString(), status: null, dashboard: {}, errors: { login: code }, nextResetAt: null, resetBasis: 'unknown' };
        await saveState(id, state);
        return { ...state, error: code, ...fallback(record, code) };
      }
    });
  }

  async function fetchAccount(record, includeClaimStatus = true, sessionOverride = null) {
    const original = sessionOverride || await getSecret(record.id);
    if (!original) throw fail('auth_required');
    const secret = await loadSession(record, original);
    const site = adapter(record);
    let status = null;
    if (includeClaimStatus && site.status) {
      const rawStatus = await requestWithSessionRetry(record, secret, site.status[0], makeStatusPath(record), site.status[2]);
      status = record.siteType === 'custom' ? customStatus(rawStatus, site.fields) : safeFields(rawStatus, STATUS_FIELDS);
    }
    const dashboard = {};
    const errors = {};
    let identityId = null;
    if (site.dashboard) {
      const profile = await requestWithSessionRetry(record, secret, 'GET', DASHBOARD_PATHS[0]);
      if (!plainObject(profile)) throw fail('invalid_response');
      const identity = plainObject(profile.user) ? profile.user : profile;
      const identityValue = identity.id ?? identity.user_id ?? identity.userId;
      if ((typeof identityValue !== 'string' && typeof identityValue !== 'number') || !String(identityValue) || String(identityValue).length > 256) throw fail('identity_unverified');
      identityId = String(identityValue);
      if (record.identityId && record.identityId !== identityId) throw fail('identity_mismatch');
      Object.assign(dashboard, safeFields(profile, DASHBOARD_FIELDS));
      try {
        const usage = await requestWithSessionRetry(record, secret, 'GET', DASHBOARD_PATHS[1]);
        Object.assign(dashboard, safeFields(usage, DASHBOARD_FIELDS));
      } catch (error) { errors[DASHBOARD_PATHS[1]] = SAFE_ERROR_CODES.has(error.code) ? error.code : 'site_error'; }
    }
    return { status, dashboard, errors, identityId };
  }

  function deriveState(record, result) {
    const status = result.status || {};
    let state = 'unknown';
    const today = dateKey();
    const checkedToday = (() => { try { return (typeof status.checked_in_at === 'string' && dateKey(new Date(status.checked_in_at)) === today) || (typeof status.date === 'string' && status.date === today) || (typeof status.period_key === 'string' && status.period_key === today); } catch (_) { return false; } })();
    if (record.siteType === 'agentrouter') state = 'needs_login';
    else if (status.enabled === false) state = 'paused';
    else if (status.claimed_today === true || status.can_checkin === false && (checkedToday || status.checked_in === true) || status.checked_in === true && checkedToday) state = 'claimed';
    else if (status.can_checkin === true) state = 'claimable';
    else if (status.available === 0 && typeof status.target_usd === 'number') state = 'balance_full';
    else if (record.siteType === 'casa' && typeof status.reward === 'number' && status.reward <= 0) state = 'paused';
    else if (status.can_checkin !== false && ((status.enabled !== false && status.claimed_today === false) || status.checked_in === false)) state = 'claimable';
    else if (!Object.keys(status).length) state = 'query_failed';
    const hour = adapter(record).resetHour;
    const reset = typeof status.next_reset_at === 'string' ? status.next_reset_at : (hour === null ? null : nextReset(hour));
    return { state, checkedAt: new Date().toISOString(), status, dashboard: result.dashboard, errors: result.errors, nextResetAt: reset, resetBasis: status.next_reset_at ? 'server' : reset ? 'estimated_asia_shanghai' : 'unknown' };
  }

  async function siteList(input = {}) {
    exactKeys(input, new Set(['providerId']), 'input_invalid');
    if (input.providerId !== undefined && (typeof input.providerId !== 'string' || !PROVIDER_ID.test(input.providerId))) throw fail('input_invalid');
    const snapshot = await load();
    const summaries = await accounts(input);
    return snapshot.sites.filter((site) => !input.providerId || site.providerId === input.providerId).map((site) => ({
      ...JSON.parse(JSON.stringify(site)), id: site.siteId, browserUrl: site.origin + site.manualPath, manualUrl: site.origin + site.manualPath,
      accounts: summaries.filter((account) => account.siteId === site.siteId),
    }));
  }

  async function siteSave(input) {
    exactKeys(input, new Set(['site']), 'input_invalid');
    if (!plainObject(input.site)) throw fail('site_invalid');
    const value = { ...input.site };
    const isNew = value.siteId === undefined;
    if (isNew) value.siteId = 'site_' + require('node:crypto').randomBytes(16).toString('hex');
    const site = normalizeSite(value);
    return serialize(async () => {
      const snapshot = await load();
      const current = snapshot.sites.find((item) => item.siteId === site.siteId);
      if (!isNew && !current) throw fail('site_not_found');
      if (site.providerId && !providerExists(site.providerId) && current?.providerId !== site.providerId) throw fail('site_invalid');
      if (isNew && snapshot.sites.length >= MAX_SITES) throw fail('site_limit');
      const attachedAccounts = snapshot.accounts.filter((account) => account.siteId === site.siteId);
      if (current && attachedAccounts.length && (current.origin !== site.origin || current.siteType !== site.siteType)) throw fail('site_has_accounts');
      if (current && attachedAccounts.length && current.providerId !== site.providerId) {
        if (current.providerId !== null || site.providerId === null || attachedAccounts.some((account) => account.providerId && account.providerId !== site.providerId)) throw fail('site_has_accounts');
      }
      const accounts = current && attachedAccounts.length && current.providerId === null && site.providerId
        ? snapshot.accounts.map((account) => account.siteId === site.siteId && !account.providerId ? { ...account, providerId: site.providerId } : account)
        : snapshot.accounts;
      await persist({ ...snapshot, accounts, sites: current ? snapshot.sites.map((item) => item.siteId === site.siteId ? site : item) : [...snapshot.sites, site] });
      return { ...site, id: site.siteId, browserUrl: site.origin + site.manualPath, manualUrl: site.origin + site.manualPath };
    });
  }

  async function siteRemove(input) {
    exactKeys(input, new Set(['siteId']), 'input_invalid');
    if (typeof input.siteId !== 'string' || !SITE_ID.test(input.siteId)) throw fail('input_invalid');
    return serialize(async () => {
      const snapshot = await load();
      if (!snapshot.sites.some((site) => site.siteId === input.siteId)) throw fail('site_not_found');
      if (snapshot.accounts.some((account) => account.siteId === input.siteId)) throw fail('site_has_accounts');
      await persist({ ...snapshot, sites: snapshot.sites.filter((site) => site.siteId !== input.siteId) });
      return { removed: true };
    });
  }

  async function accounts(input = {}) {
    exactKeys(input, new Set(['providerId', 'siteId']), 'input_invalid');
    if (input.providerId !== undefined && (typeof input.providerId !== 'string' || !PROVIDER_ID.test(input.providerId))) throw fail('input_invalid');
    if (input.siteId !== undefined && (typeof input.siteId !== 'string' || !SITE_ID.test(input.siteId))) throw fail('input_invalid');
    const snapshot = await load();
    const output = [];
    for (const record of snapshot.accounts) {
      if (input.providerId && record.providerId !== input.providerId || input.siteId && record.siteId !== input.siteId) continue;
      const secret = await getSecret(record.id).catch(() => null);
      const state = snapshot.states[record.id];
      const summary = publicAccount(record, secret, state || null, state?.state);
      const site = adapter(record);
      output.push({ ...summary, browserUrl: site.origin + site.manualPath, manualUrl: site.origin + site.manualPath, ...(['needs_login', 'query_failed', 'result_pending', 'unknown'].includes(summary.state) || state && Object.keys(state.errors || {}).length ? fallback(record) : {}) });
    }
    return output;
  }

  async function save(input) {
    exactKeys(input, new Set(['account', 'credential']), 'input_invalid');
    exactKeys(input.account, new Set(['id', 'siteId', 'providerId', 'siteType', 'label']), 'account_invalid');
    const oldId = input.account.id === undefined ? undefined : cleanText(input.account.id, 80, 'account_invalid');
    if (oldId && !ACCOUNT_ID.test(oldId)) throw fail('account_invalid');
    const label = cleanText(input.account.label, 80, 'account_invalid');
    const operation = () => serialize(async () => {
      const snapshot = await load();
      const current = oldId ? getRecord(snapshot, oldId) : null;
      if (oldId && !current) throw fail('account_not_found');
      let site;
      let sites = snapshot.sites;
      if (input.account.siteId !== undefined) {
        if (typeof input.account.siteId !== 'string' || !SITE_ID.test(input.account.siteId)) throw fail('account_invalid');
        site = sites.find((item) => item.siteId === input.account.siteId);
        if (!site) throw fail('site_not_found');
        if (input.account.providerId !== undefined && input.account.providerId !== site.providerId || input.account.siteType !== undefined && input.account.siteType !== site.siteType) throw fail('account_invalid');
      } else {
        const providerId = cleanText(input.account.providerId, 64, 'account_invalid');
        const siteType = cleanText(input.account.siteType, 32, 'account_invalid');
        if (!PROVIDER_ID.test(providerId) || !Object.hasOwn(SITES, siteType) || !providerExists(providerId)) throw fail('account_invalid');
        site = current && current.providerId === providerId && current.siteType === siteType ? sites.find((item) => item.siteId === current.siteId) : sites.find((item) => item.providerId === providerId && item.siteType === siteType && item.origin === SITES[siteType].origin);
        if (!site) {
          if (sites.length >= MAX_SITES) throw fail('site_limit');
          site = legacySite(providerId, siteType);
          if (sites.some((item) => item.siteId === site.siteId)) site.siteId = 'site_' + require('node:crypto').randomBytes(16).toString('hex');
          sites = [...sites, site];
        }
      }
      if (current && current.siteType !== site.siteType) throw fail('account_invalid');
      if (current && current.siteId !== site.siteId && sites.find((item) => item.siteId === current.siteId)?.origin !== site.origin) throw fail('account_invalid');
      let credential = null;
      if (input.credential !== undefined && input.credential !== null) {
          exactKeys(input.credential, new Set(['login', 'password', 'sessionToken', 'refreshToken', ...(site.siteType === 'custom' ? ['token'] : [])]), 'credential_invalid');
          credential = {};
          if (input.credential.login !== undefined) credential.login = cleanText(input.credential.login, 320, 'credential_invalid');
          if (input.credential.password !== undefined) credential.password = cleanPassword(input.credential.password);
          for (const field of ['sessionToken', 'refreshToken']) {
            if (input.credential[field] !== undefined) credential[field] = cleanText(input.credential[field], 8192, 'credential_invalid');
          }
          if (site.siteType === 'custom' && input.credential.token !== undefined) {
            credential.token = cleanText(input.credential.token, 8192, 'credential_invalid');
          }
          if (!credential.login && !credential.password && !credential.sessionToken && !credential.refreshToken && !credential.token) throw fail('credential_invalid');
      }
      const id = oldId || ('acct_' + require('node:crypto').randomBytes(16).toString('hex'));
      if (!current && snapshot.accounts.length >= MAX_ACCOUNTS) throw fail('account_limit');
      const record = { id, siteId: site.siteId, providerId: site.providerId, siteType: site.siteType, label, enabled: current?.enabled ?? true, identityId: current?.identityId || null };
      const previousSecret = current ? await getSecret(id) : null;
      const refreshOnly = site.siteType === 'openminds' && credential && Object.keys(credential).length === 1 && Object.hasOwn(credential, 'refreshToken');
      const nextSecret = refreshOnly && previousSecret ? { ...previousSecret, ...credential } : credential && previousSecret ? { ...previousSecret, ...credential } : credential || previousSecret;
      const next = { ...snapshot, sites, states: { ...snapshot.states }, accounts: current ? snapshot.accounts.map((item) => item.id === id ? record : item) : [...snapshot.accounts, record] };
      if (!current || current.siteId !== site.siteId || credential) delete next.states[id];
      if (credential) await putSecret(id, nextSecret);
      try { await persist(next); }
      catch (error) {
        if (credential) {
          if (previousSecret) await putSecret(id, previousSecret).catch(() => {});
          else await deleteSecret(id).catch(() => {});
        }
        throw error;
      }
      return publicAccount(record, nextSecret, next.states[id] || null, next.states[id]?.state);
    });
    return oldId ? lock(oldId, operation) : operation();
  }

  async function remove(input) {
    const id = accountInput(input);
    return lock(id, () => serialize(async () => {
      const snapshot = await load();
      inputRecord(snapshot, input, id);
      const secret = await getSecret(id);
      if (secret) await deleteSecret(id);
      const next = { ...snapshot, accounts: snapshot.accounts.filter((item) => item.id !== id), states: { ...snapshot.states } };
      delete next.states[id];
      try { await persist(next); }
      catch (error) {
        if (secret) await putSecret(id, secret).catch(() => {});
        throw error;
      }
      return { removed: true };
    }));
  }

  async function saveState(id, state, identityId) {
    return serialize(async () => {
      const snapshot = await load();
      await persist({
        ...snapshot,
        accounts: identityId ? snapshot.accounts.map((record) => record.id === id ? { ...record, identityId } : record) : snapshot.accounts,
        states: { ...snapshot.states, [id]: { ...state, source: state.source || 'api' } },
      });
    });
  }

  async function refresh(input) {
    const id = accountInput(input);
    return lock(id, async () => {
      const snapshot = await load();
      const record = inputRecord(snapshot, input, id);
      if (record.siteType === 'agentrouter') {
        try { return await loginAgentRouter(record, await getSecret(id)); }
        catch (error) {
          const code = SAFE_ERROR_CODES.has(error.code) ? error.code : 'site_error';
          const state = { state: ['auth_required', 'invalid_credentials', 'verification_required', 'timeout'].includes(code) ? 'needs_login' : 'query_failed', checkedAt: new Date().toISOString(), status: null, dashboard: {}, errors: { login: code }, nextResetAt: null, resetBasis: 'unknown' };
          await saveState(id, state);
          return { ...state, error: code, ...fallback(record, code) };
        }
      }
      let result;
      try { result = await fetchAccount(record); }
      catch (error) {
        const code = SAFE_ERROR_CODES.has(error.code) ? error.code : 'site_error';
        const state = { state: ['auth_required', 'refresh_failed', 'invalid_credentials', 'verification_required', 'endpoint_unsupported'].includes(code) ? 'needs_login' : 'query_failed', checkedAt: new Date().toISOString(), status: null, dashboard: {}, errors: { status: code }, nextResetAt: null, resetBasis: 'unknown' };
        await saveState(id, state);
        return { ...state, error: code, ...fallback(record, code) };
      }
      const state = deriveState(record, result);
      await saveState(id, state, result.identityId);
      return { ...state, ...(['query_failed', 'unknown'].includes(state.state) || Object.keys(state.errors).length ? fallback(record) : {}) };
    });
  }

  async function claim(input) {
    const id = accountInput(input);
    return lock(id, async () => {
      const snapshot = await load();
      const record = inputRecord(snapshot, input, id);
      if (record.siteType === 'agentrouter') {
        try { return await loginAgentRouter(record, await getSecret(id)); }
        catch (error) {
          const code = SAFE_ERROR_CODES.has(error.code) ? error.code : 'site_error';
          const state = { state: ['auth_required', 'invalid_credentials', 'verification_required', 'timeout'].includes(code) ? 'needs_login' : 'query_failed', checkedAt: new Date().toISOString(), status: null, dashboard: {}, errors: { login: code }, nextResetAt: null, resetBasis: 'unknown' };
          await saveState(id, state);
          return { ...state, error: code, ...fallback(record, code) };
        }
      }
      if (record.siteType === 'custom' && !adapter(record).claim) {
        try { return await loginCustomSigning(record, await getSecret(id)); }
        catch (error) {
          const code = SAFE_ERROR_CODES.has(error.code) ? error.code : 'site_error';
          return { state: ['auth_required', 'invalid_credentials', 'verification_required', 'timeout'].includes(code) ? 'needs_login' : 'query_failed', error: code, ...fallback(record, code) };
        }
      }
      return lock('claim:' + adapter(record).origin, async () => {
        const site = adapter(record);
        if (!site.claim) return { state: 'needs_login', result: 'unsupported', ...fallback(record) };
        let initial;
        try { initial = await fetchAccount(record); }
        catch (error) {
          const code = SAFE_ERROR_CODES.has(error.code) ? error.code : 'site_error';
          const state = { state: ['auth_required', 'refresh_failed', 'invalid_credentials', 'verification_required', 'endpoint_unsupported'].includes(code) ? 'needs_login' : 'query_failed', checkedAt: new Date().toISOString(), status: null, dashboard: {}, errors: { status: code }, nextResetAt: null, resetBasis: 'unknown' };
          await saveState(id, state);
          return { ...state, error: code, ...fallback(record, code) };
        }
        const current = deriveState(record, initial);
        await saveState(id, current, initial.identityId);
        if (current.state !== 'claimable') {
          return { state: current.state, status: current.status, nextResetAt: current.nextResetAt, ...(['query_failed', 'unknown'].includes(current.state) || Object.keys(current.errors).length ? fallback(record) : {}) };
        }
        const boundRecord = { ...record, identityId: initial.identityId || record.identityId };
        let submitError = null;
        try {
          const secret = await getSecret(id);
          if (!secret) throw fail('auth_required');
          await requestWithSessionRetry(boundRecord, secret, site.claim[0], site.claim[1], site.claim[2]);
        } catch (error) { submitError = SAFE_ERROR_CODES.has(error.code) ? error.code : 'site_error'; }
        let confirmed;
        try { confirmed = await fetchAccount(boundRecord); }
        catch (error) {
          confirmed = { status: null, dashboard: {}, errors: { status: SAFE_ERROR_CODES.has(error.code) ? error.code : 'site_error' } };
        }
        const state = deriveState(boundRecord, confirmed);
        if (submitError) state.state = 'result_pending';
        else if (state.state !== 'claimed') state.state = 'result_pending';
        await saveState(id, state, confirmed.identityId || initial.identityId);
        return { state: state.state, status: state.status, dashboard: state.dashboard, errors: state.errors, submitError, nextResetAt: state.nextResetAt, ...(submitError || state.state === 'result_pending' || Object.keys(state.errors).length ? fallback(record, submitError) : {}) };
      });
    });
  }

  async function verifyBrowserIdentity(input) {
    exactKeys(input, new Set(['accountId', 'identity']), 'input_invalid');
    const id = accountInput({ accountId: input.accountId });
    const identity = cleanText(input.identity, 320, 'input_invalid').toLowerCase();
    return lock(id, async () => {
      const snapshot = await load();
      const record = getRecord(snapshot, id);
      if (!record) throw fail('account_not_found');
      if (record.siteType === 'custom' || record.siteType === 'agentrouter') return { matches: false };
      const secret = await getSecret(id);
      return { matches: !!secret?.login && secret.login.trim().toLowerCase() === identity };
    });
  }

  async function recordBrowserStatus(input) {
    exactKeys(input, new Set(['accountId', 'siteId', 'state']), 'input_invalid');
    const id = accountInput({ accountId: input.accountId, ...(input.siteId === undefined ? {} : { siteId: input.siteId }) });
    if (!['claimed', 'claimable'].includes(input.state)) throw fail('input_invalid');
    return lock(id, async () => {
      const snapshot = await load();
      const record = inputRecord(snapshot, input, id);
      const previous = snapshot.states[id];
      const status = { ...(previous?.status || {}), ...(input.state === 'claimed' ? { claimed_today: true, checked_in: true, can_checkin: false } : { claimed_today: false, checked_in: false, can_checkin: true }) };
      const state = { state: input.state, checkedAt: new Date().toISOString(), status, dashboard: previous?.dashboard || {}, errors: {}, nextResetAt: previous?.nextResetAt || null, resetBasis: previous?.resetBasis || 'unknown', source: 'browser' };
      await saveState(id, state, record.identityId);
      return publicAccount(record, await getSecret(id), state, state.state);
    });
  }

  async function browserCredential(input) {
    const id = accountInput(input);
    return lock(id, async () => {
      const snapshot = await load();
      const record = getRecord(snapshot, id);
      if (!record) throw fail('account_not_found');
      const secret = await getSecret(id);
      if (!secret?.login || !secret?.password) return { available: false };
      return { available: true, login: secret.login, password: secret.password };
    });
  }

  return Object.freeze({ siteList, siteSave, siteRemove, accounts, save, remove, login, refresh, claim, verifyBrowserIdentity, recordBrowserStatus, browserCredential, withProviderUpdate });
}

module.exports = { createSiteAccounts };
