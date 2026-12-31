'use strict';

const FIELDS = ['upstream', 'tokenMode', 'profile', 'codexVersion', 'proxy', 'extraHeaders', 'stripStainless', 'rewriteBody'];
const CODEX_LATEST_VERSION = '0.180.0';
const CODEX_VERSION_OPTIONS = ['0.180.0', '0.179.0', '0.178.0', '0.177.4', '0.176.1', '0.175.0', '0.174.0', '0.170.0', '0.160.0', '0.46.0'];
const CODEX_VERSION = /^\d+\.\d+\.\d+$/;
const ID = /^[a-z][a-z0-9-]{0,63}$/;
const MASK = '****';
const MODEL_FEATURE_FIELDS = ['nativeCompact', 'continueInNewSession', 'proxyCompact'];

function normalizeCodexVersion(value) {
  if (value === undefined || value === null || value === '' || value === 'latest') return 'latest';
  if (typeof value !== 'string' || value.length > 32 || !CODEX_VERSION.test(value)) throw new Error('Codex 版本号格式无效');
  return value;
}

function codexVersionNumber(value) {
  const version = normalizeCodexVersion(value);
  return version === 'latest' ? CODEX_LATEST_VERSION : version;
}

function codexUserAgent(value) {
  return `codex_cli_rs/${codexVersionNumber(value)} (Mac OS 15.0.0; arm64) xterm-256color`;
}

function normalizeModelFeatures(input, previous = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('模型覆盖必须为对象');
  const overrides = {};
  for (const source of [previous, input]) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
    for (const [model, value] of Object.entries(source)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('模型覆盖项必须为对象');
      const prior = Object.prototype.hasOwnProperty.call(overrides, model) ? overrides[model] : {};
      const next = { ...prior };
      for (const [field, enabled] of Object.entries(value)) {
        if (!MODEL_FEATURE_FIELDS.includes(field)) throw new Error('模型覆盖字段无效');
        if (typeof enabled !== 'boolean') throw new Error('模型覆盖字段必须为布尔值');
        next[field] = enabled;
      }
      Object.defineProperty(overrides, model, { value: next, enumerable: true, configurable: true, writable: true });
    }
  }
  return overrides;
}

function validateUrl(value, label) {
  if (!value) return;
  let url;
  try { url = new URL(value); } catch (_) { throw new Error(label + '必须是 HTTP/HTTPS 地址'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash || url.search) {
    throw new Error(label + '只支持不含账号、查询参数和片段的 HTTP/HTTPS 地址');
  }
}

function normalizeProviders(input, previous = [], profiles = []) {
  if (!Array.isArray(input) || input.length > 64) throw new Error('供应商必须为数组，最多 64 个');
  const ids = new Set();
  return input.map((item) => {
    if (!item || typeof item !== 'object' || !ID.test(item.id) || ids.has(item.id)) {
      throw new Error('供应商 ID 无效或重复');
    }
    ids.add(item.id);
    const old = previous.find((p) => p.id === item.id);
    const p = {
      id: item.id, name: item.name || item.id, upstream: item.upstream || '',
      tokenMode: item.tokenMode || 'bearer', profile: item.profile || 'codex',
      codexVersion: normalizeCodexVersion(item.codexVersion === undefined ? old?.codexVersion ?? 'latest' : item.codexVersion),
      proxy: item.proxy || '', extraHeaders: item.extraHeaders || {},
      stripStainless: item.stripStainless !== false, rewriteBody: item.rewriteBody === true,
      apiType: item.apiType || 'auto', apiKeys: [],
      compactEnabled: item.compactEnabled === undefined ? old?.compactEnabled ?? false : item.compactEnabled,
      proxyCompact: item.proxyCompact === undefined ? old?.proxyCompact ?? old?.compactEnabled ?? item.compactEnabled ?? false : item.proxyCompact,
      nativeCompact: item.nativeCompact === undefined ? old?.nativeCompact ?? false : item.nativeCompact,
      continueInNewSession: item.continueInNewSession === undefined ? old?.continueInNewSession ?? false : item.continueInNewSession,
      assistantTurnGuard: item.assistantTurnGuard === undefined ? old?.assistantTurnGuard ?? false : item.assistantTurnGuard,
      codexIdentityStrip: item.codexIdentityStrip === undefined ? old?.codexIdentityStrip ?? true : item.codexIdentityStrip,
      archiveProvider: item.archiveProvider === undefined ? old?.archiveProvider ?? 'auto' : item.archiveProvider,
      modelFeatures: normalizeModelFeatures(item.modelFeatures === undefined ? old?.modelFeatures || {} : item.modelFeatures, old?.modelFeatures || {}),
    };
    const autoCompact = item.autoCompact === undefined ? old?.autoCompact : item.autoCompact;
    if (autoCompact !== undefined) {
      if (typeof autoCompact !== 'boolean') throw new Error('自动压缩开关必须为布尔值');
      p.autoCompact = autoCompact;
    }
    if (typeof p.assistantTurnGuard !== 'boolean') throw new Error('供应商 100 轮守卫开关必须为布尔值');
    if (typeof p.codexIdentityStrip !== 'boolean') throw new Error('供应商 Codex 身份头剥离开关必须为布尔值');
    if (typeof p.archiveProvider !== 'string' || (p.archiveProvider !== '' && p.archiveProvider !== 'auto' && !ID.test(p.archiveProvider))) throw new Error('供应商归档模型选择无效');
    if (typeof p.compactEnabled !== 'boolean') throw new Error('供应商历史压缩开关必须为布尔值');
    if (typeof p.proxyCompact !== 'boolean') throw new Error('供应商反代历史折叠开关必须为布尔值');
    if (typeof p.nativeCompact !== 'boolean') throw new Error('供应商原生压缩开关必须为布尔值');
    if (typeof p.continueInNewSession !== 'boolean') throw new Error('供应商新会话接续开关必须为布尔值');
    if (typeof p.name !== 'string' || p.name.length > 120) throw new Error('供应商名称无效');
    if (typeof p.upstream !== 'string' || typeof p.proxy !== 'string') throw new Error('地址必须是字符串');
    p.upstream = p.upstream.trim().replace(/\/+$/, '');
    p.proxy = p.proxy.trim();
    validateUrl(p.upstream, '上游');
    validateUrl(p.proxy, '代理');
    if (!['bearer', 'x-api-key', 'both'].includes(p.tokenMode)) throw new Error('密钥注入方式无效');
    if (!['auto', 'chat', 'responses'].includes(p.apiType)) throw new Error('API 类型无效');
    if (profiles.length && !profiles.includes(p.profile)) throw new Error('客户端档位无效');
    if (!p.extraHeaders || typeof p.extraHeaders !== 'object' || Array.isArray(p.extraHeaders)) throw new Error('额外头必须为对象');
    const oldHeaders = old ? old.extraHeaders : {};
    p.extraHeaders = Object.fromEntries(Object.entries(p.extraHeaders).map(([k, v]) => {
      if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(k) || typeof v !== 'string' || /[\r\n]/.test(v)) throw new Error('额外请求头无效');
      if (['host', 'content-length', 'transfer-encoding', 'connection'].includes(k.toLowerCase())) throw new Error('不能覆盖传输控制头');
      if (v === MASK) {
        if (!(k in oldHeaders)) throw new Error('额外请求头的脱敏值没有对应原值');
        v = oldHeaders[k];
      }
      return [k, v];
    }));
    if (p.profile === 'codex' || p.profile === 'custom') {
      for (const key of Object.keys(p.extraHeaders)) {
        if (key.toLowerCase() === 'user-agent' && /^codex_cli_rs\//.test(p.extraHeaders[key])) delete p.extraHeaders[key];
      }
    }
    const keys = item.apiKeys === undefined && old ? old.apiKeys : (item.apiKeys || []);
    if (!Array.isArray(keys) || keys.length > 128) throw new Error('每个供应商最多 128 个密钥');
    const keyIds = new Set();
    p.apiKeys = keys.map((key) => {
      if (!key || !ID.test(key.id) || keyIds.has(key.id)) throw new Error('密钥 ID 无效或重复');
      keyIds.add(key.id);
      let value = key.value;
      if (value === MASK) {
        const existing = old && old.apiKeys.find((k) => k.id === key.id);
        if (!existing) throw new Error('脱敏密钥没有对应的已保存值');
        value = existing.value;
      }
      if (typeof value !== 'string' || !value.trim() || /[\r\n]/.test(value)) throw new Error('API 密钥不能为空或包含换行');
      return { id: key.id, value: value.trim() };
    });
    return p;
  });
}

function migrateConfig(config, profiles) {
  if (Object.prototype.hasOwnProperty.call(config, 'providers') && !Array.isArray(config.providers)) {
    throw new Error('配置文件中的 providers 必须是数组，已保留原文件');
  }
  if (!Object.prototype.hasOwnProperty.call(config, 'providers')) {
    const provider = { id: 'default', name: '默认供应商', apiType: 'auto', apiKeys: [], compactEnabled: config.compactEnabled !== false };
    for (const key of FIELDS) provider[key] = config[key];
    if (config.token) provider.apiKeys.push({ id: 'key-1', value: config.token });
    config.providers = [provider];
    config.defaultProviderId = 'default';
  }
  config.providers = normalizeProviders(config.providers, [], profiles);
  if (!config.providers.some((p) => p.id === config.defaultProviderId)) {
    config.defaultProviderId = config.providers[0]?.id || '';
  }
  for (const key of [...FIELDS, 'token']) delete config[key];
  return config;
}

function providerConfig(config, id) {
  const provider = config.providers.find((p) => p.id === (id || config.defaultProviderId));
  if (!provider) throw new Error('供应商不存在');
  return {
    ...config,
    ...provider,
    autoCompact: provider.autoCompact ?? (config.nativeCompactBackground !== false && (provider.nativeCompact === true || provider.assistantTurnGuard === true)),
    compactEnabled: config.compactEnabled === true,
    proxyCompact: config.compactEnabled === true && provider.proxyCompact === true,
  };
}

function routeRequest(config, url) {
  let path = url || '/';
  let id = config.defaultProviderId;
  if (path.startsWith('/p/')) {
    const match = /^\/p\/([a-z][a-z0-9-]{0,63})(\/.*|$)/.exec(path);
    if (!match) throw new Error('供应商路径无效');
    id = match[1];
    path = match[2] || '/';
  }
  return { config: providerConfig(config, id), path };
}

function targetUrl(upstream, path) {
  let base = upstream.replace(/\/+$/, '');
  // 接受控制台复制的完整端点，也接受根地址或 /v1 基址。
  base = base.replace(/\/(?:responses|chat\/completions)$/, '');
  if (/\/v1$/.test(base) && /^\/v1(?:\/|\?|$)/.test(path)) path = path.slice(3) || '/';
  return new URL(base + (path.startsWith('/') ? path : '/' + path));
}

function redactConfig(config) {
  const copy = JSON.parse(JSON.stringify(config));
  for (const key of ['token', 'authToken', 'authPass', 'providerApiKey']) if (copy[key]) copy[key] = MASK;
  for (const p of copy.providers || []) {
    for (const key of p.apiKeys) key.value = MASK;
    for (const key of Object.keys(p.extraHeaders)) p.extraHeaders[key] = MASK;
  }
  return copy;
}

module.exports = { FIELDS, MASK, MODEL_FEATURE_FIELDS, CODEX_LATEST_VERSION, CODEX_VERSION_OPTIONS, normalizeCodexVersion, codexVersionNumber, codexUserAgent, normalizeModelFeatures, normalizeProviders, migrateConfig, providerConfig, routeRequest, targetUrl, redactConfig };
