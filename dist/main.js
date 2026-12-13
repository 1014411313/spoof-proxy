'use strict';

const http = require('http');
const https = require('https');
const zlib = require('zlib');
const fs = require('fs');
const crypto = require('crypto');
const dns = require('dns');
const { URL } = require('url');
const keepAliveAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 60000,
  maxSockets: 128,
  maxFreeSockets: 32,
  timeout: 600000,
  scheduling: 'lifo',
});
const readline = require('readline');
const { Readable } = require('stream');
const providers = require('./providers');
const compact = require('./compact');
const { createSiteAccounts } = require('./site-accounts');
const { redact } = require('./redact');
const keyCursors = new Map();
const { ModelCatalog } = require('./models');
const modelCatalog = new ModelCatalog(fetchModels);
let aggregateModelsState = null;
let aggregateModelsPending = null;
let hostModelSyncTimer = null;
let hostModelSyncState = { at: null, total: 0, ok: false, error: null };
let hostSyncedModels = null;

async function loadHostSyncedModels() {
  if (hostSyncedModels) return hostSyncedModels;
  hostSyncedModels = new Set();
  try {
    const text = await hostModelsStore.read();
    const parsed = text ? JSON.parse(text) : null;
    if (parsed && Array.isArray(parsed.models)) hostSyncedModels = new Set(parsed.models.filter((model) => typeof model === 'string'));
  } catch (_) {}
  return hostSyncedModels;
}

function aggregateModelsSignature() {
  return JSON.stringify((config.providers || []).map((provider) => ({
    id: provider.id, name: provider.name, upstream: provider.upstream, apiType: provider.apiType,
    profile: provider.profile, tokenMode: provider.tokenMode, apiKeys: provider.apiKeys,
    proxy: provider.proxy, extraHeaders: provider.extraHeaders, stripStainless: provider.stripStainless,
  })));
}

function modelAliasPrefixes(providers) {
  const counts = new Map();
  for (const provider of providers) {
    const name = String(provider.name || provider.id).replace(/[\\/\r\n]/g, '-').trim().slice(0, 80) || provider.id;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return new Map(providers.map((provider) => {
    const name = String(provider.name || provider.id).replace(/[\\/\r\n]/g, '-').trim().slice(0, 80) || provider.id;
    return [provider.id, counts.get(name) > 1 ? name + '#' + provider.id : name];
  }));
}

async function loadAggregateModels(force = false) {
  const signature = aggregateModelsSignature();
  if (!force && aggregateModelsState && aggregateModelsState.signature === signature
    && Date.now() - aggregateModelsState.updatedAt < 60000) return aggregateModelsState;
  if (aggregateModelsPending && aggregateModelsPending.signature === signature) return aggregateModelsPending.promise;
  const promise = (async () => {
    const configuredProviders = (config.providers || []).filter((provider) => provider.upstream);
    const prefixes = modelAliasPrefixes(configuredProviders);
    const entries = [];
    const failures = [];
    for (const provider of configuredProviders) {
      let catalog;
      try { catalog = await modelCatalog.load(activeConfig(provider.id), force); }
      catch (error) { failures.push({ providerId: provider.id, providerName: provider.name || provider.id, error: toChineseError(error) }); continue; }
      if (!catalog.keys.some((key) => key.ok)) failures.push({ providerId: provider.id, providerName: provider.name || provider.id, error: '模型目录获取失败：' + (catalog.keys.find((key) => key.error)?.error || '未知错误') });
      for (const item of catalog.models) entries.push({ providerId: provider.id, model: item.id, prefix: prefixes.get(provider.id) || provider.id });
    }
    const routes = new Map();
    const bareRoutes = new Map();
    const modelCounts = new Map();
    for (const entry of entries) modelCounts.set(entry.model, (modelCounts.get(entry.model) || 0) + 1);
    const aliases = [];
    for (const entry of entries) {
      let alias = entry.prefix + '/' + entry.model;
      if (routes.has(alias)) alias = entry.prefix + '#' + entry.providerId + '/' + entry.model;
      const route = { providerId: entry.providerId, model: entry.model };
      routes.set(alias, route);
      aliases.push(alias);
      if (modelCounts.get(entry.model) === 1) bareRoutes.set(entry.model, route);
    }
    const models = [...new Set(aliases)].sort((a, b) => a.localeCompare(b)).slice(0, 500);
    const allowed = new Set(models);
    for (const alias of routes.keys()) if (!allowed.has(alias)) routes.delete(alias);
    const state = { signature, updatedAt: Date.now(), models, routes, bareRoutes, failures, partial: failures.length > 0 };
    aggregateModelsState = state;
    return state;
  })().finally(() => { aggregateModelsPending = null; });
  aggregateModelsPending = { signature, promise };
  return promise;
}

function isContinuationRequest(body, url) {
  return !!body?.previous_response_id || /^\/v1\/responses\/[^/?]+/.test(String(url || ''));
}

async function alternateKeyForRequest(cfg, model, attempted) {
  if (!model || !Array.isArray(cfg.apiKeys) || cfg.apiKeys.length < 2) return null;
  let catalog;
  try { catalog = await modelCatalog.load(cfg); } catch (_) { return null; }
  const entry = catalog.models.find((item) => item.id === model);
  if (!entry) return null;
  return cfg.apiKeys.find((key) => entry.keyIds.includes(key.id) && !attempted.has(key.id)) || null;
}

async function routeModelToProvider(model) {
  if (typeof model !== 'string' || !model) return null;
  const signature = aggregateModelsSignature();
  const aggregate = aggregateModelsState && aggregateModelsState.signature === signature ? aggregateModelsState : null;
  const cached = aggregate ? (aggregate.routes.get(model) || aggregate.bareRoutes.get(model)) : null;
  if (cached) return cached;
  const configuredProviders = (config.providers || []).filter((provider) => provider.upstream);
  const prefixes = modelAliasPrefixes(configuredProviders);
  for (const provider of configuredProviders) {
    const prefix = prefixes.get(provider.id) || provider.id;
    const marker = prefix + '/';
    if (model.startsWith(marker) && model.length > marker.length) {
      return { providerId: provider.id, model: model.slice(marker.length) };
    }
  }
  return null;
}

async function syncHostProviderModels() {
  const aggregate = await loadAggregateModels(true);
  const wanted = new Set(aggregate.models);
  const previous = await loadHostSyncedModels();
  let added = 0;
  let removed = 0;
  let failed = 0;
  for (const model of wanted) {
    if (previous.has(model)) continue;
    try {
      await hostCall('host.providers.addModel', { providerId: 'spoof', model });
      previous.add(model);
      added++;
    } catch (_) { failed++; }
  }
  for (const model of [...previous]) {
    if (aggregate.partial || wanted.has(model)) continue;
    try {
      await hostCall('host.providers.deleteModel', { providerId: 'spoof', model });
      previous.delete(model);
      removed++;
    } catch (_) { failed++; }
  }
  await hostModelsStore.write(JSON.stringify({ version: 1, models: [...previous] })).catch(() => {});
  const failureSummary = aggregate.failures.map((failure) => failure.providerName + '：' + failure.error).join('；');
  hostModelSyncState = { at: new Date().toISOString(), total: wanted.size, added, removed, ok: failed === 0 && aggregate.failures.length === 0, error: failed || aggregate.failures.length ? [failed ? failed + ' 个模型同步失败' : '', failureSummary].filter(Boolean).join('；') : null };
  if (failed || aggregate.failures.length) await recordRuntimeLog('host-model-sync', '宿主模型同步未完整完成', { added, removed, failed, total: wanted.size, failures: aggregate.failures }).catch(() => {});
  return { ...hostModelSyncState, models: [...previous].sort(), failures: aggregate.failures };
}

function scheduleHostModelSync(delay = 250) {
  if (hostModelSyncTimer) clearTimeout(hostModelSyncTimer);
  hostModelSyncTimer = setTimeout(() => {
    hostModelSyncTimer = null;
    void syncHostProviderModels().catch((error) => {
      hostModelSyncState = { at: new Date().toISOString(), total: 0, ok: false, error: toChineseError(error) };
    });
  }, delay);
  if (hostModelSyncTimer.unref) hostModelSyncTimer.unref();
}
const responseKeys = new Map();
const backgroundSummaries = new Map();
const backgroundSummaryWarnings = new Map();
const backgroundSummaryPending = new Map();
const BACKGROUND_LIMIT = 48;
const MAX_BACKGROUND_SUMMARIES = 8;
const MAX_RUNTIME_LOGS = 100;
const PLUGIN_VERSION = String(require('../plugin.json').version || '');

async function fetchModels(cfg, token, noRetry = false) {
  const profile = PROFILES[cfg.profile] || PROFILES.codex;
  const headers = buildUpstreamHeaders({ headers: {} }, profile, { ...cfg, token });
  headers.accept = 'application/json';
  const target = buildTargetUrl('/v1/models', cfg);
  const response = await sendRequest(target, 'GET', headers, null, cfg, 15000, undefined, noRetry);
  const chunks = [];
  let bytes = 0;
  const timer = setTimeout(() => response.destroy(new Error('模型列表读取超时')), 15000);
  try {
    for await (const chunk of response) {
      bytes += chunk.length;
      if (bytes > 4 * 1024 * 1024) throw new Error('模型列表超过 4 MiB');
      chunks.push(chunk);
    }
    if (response.statusCode >= 400) throw new Error('模型接口返回 HTTP ' + response.statusCode);
    return JSON.parse(decodeBody(Buffer.concat(chunks), response.headers).toString('utf8'));
  } catch (error) {
    response.destroy();
    if (error instanceof SyntaxError) throw new Error('模型接口返回的不是 JSON');
    throw new Error(/^模型/.test(error.message) ? error.message : '模型接口连接或读取失败');
  } finally { clearTimeout(timer); }
}

async function selectToken(cfg, body, req) {
  const previous = body?.previous_response_id || /^\/v1\/responses\/([^/?]+)/.exec(req.url)?.[1];
  if (previous && cfg.apiKeys.length > 1) {
    const saved = responseKeys.get(cfg.id + ':' + previous);
    const key = saved && saved.expires > Date.now() && cfg.apiKeys.find((k) => k.id === saved.keyId);
    if (key) return key.value;
    throw Object.assign(new Error('找不到该响应对应的密钥，请携带完整上下文重新请求'), { statusCode: 409 });
  }
  if (!body?.model && !/\/(?:responses|chat\/completions|completions|messages)(?:\?|$)/.test(req.url)) return nextToken(cfg);
  return modelCatalog.choose(cfg, body?.model, requestSessionId(req.headers));
}

function rememberResponse(cfg, id) {
  if (typeof id !== 'string' || !id) return;
  const key = cfg.apiKeys.find((k) => k.value === cfg.token);
  if (!key) return;
  if (responseKeys.size >= 4096) responseKeys.delete(responseKeys.keys().next().value);
  responseKeys.set(cfg.id + ':' + id, { keyId: key.id, expires: Date.now() + 24 * 60 * 60 * 1000 });
}
let manuallyStopped = false;
let shuttingDown = false;
let recoveryTimer = null;

function nextToken(cfg) {
  const keys = cfg.apiKeys || [];
  if (!keys.length) return '';
  const index = (keyCursors.get(cfg.id) || 0) % keys.length;
  keyCursors.set(cfg.id, (index + 1) % keys.length);
  return keys[index].value;
}

function activeConfig(id) {
  return providers.providerConfig(config, id);
}

function configured() {
  return (config.providers || []).some((p) => p.upstream);
}

function toChineseError(err) {
  const original = String(err?.message || err || '');
  const message = original.trim();
  const lower = message.toLowerCase();
  const statusCode = Number(err?.statusCode || err?.status || 0);
  if (statusCode >= 500) return `上游服务端错误（${statusCode}），请稍后重试`;
  if (/unknown method/.test(lower)) return '宿主不支持该接口，自动压缩已禁用';
  if (/not a function|\btypeerror\b/.test(lower)) return '内部错误：接口调用失败';
  if (/^(aborted|abortError)$/i.test(message) || err?.name === 'AbortError') return '请求已取消';
  if (lower === 'upstream timeout') return '上游响应超时';
  if (lower === 'invalid_result' || lower === 'invalid result') return '返回格式无效';
  if (lower.includes('host call timeout')) return '调用宿主接口超时，请重试';
  if (lower === 'host error') return '宿主接口调用失败，请重试';
  if (lower.includes('proxy connect timeout')) return '代理连接超时，请重试';
  if (lower.includes('proxy connect failed')) {
    const code = /(?:failed\s*:?\s*)(\d{3})/i.exec(message)?.[1];
    return '代理隧道连接失败' + (code ? `（${code}）` : '') + '，请检查代理配置';
  }
  if (lower.includes('dns unavailable') || lower.includes('no dns answer') || lower.includes('enotfound') || lower.includes('eai_again')) return '域名解析失败，请检查网络后重试';
  if (lower.includes('upstream not configured')) return '尚未配置上游地址';
  if (lower.includes('invalid upstream')) return '上游地址无效';
  if (lower === 'unauthorized') return '鉴权失败，请检查访问凭据';
  if (/\b(?:502|503|504|500)\b/.test(lower) && /upstream|http|server/.test(lower)) {
    const code = /\b(5\d{2})\b/.exec(lower)?.[1];
    return `上游服务端错误（${code}），请稍后重试`;
  }
  if (lower.startsWith('proxy error:')) return toChineseError(message.slice('proxy error:'.length).trim());
  if (/[\u3400-\u9fff]/.test(message)) return message;
  return '请求失败，请重试';
}

function statsForDisplay() {
  const forwardingSuccessRate = stats.forwardingOutcomes > 0 ? stats.forwarded / stats.forwardingOutcomes : null;
  return {
    ...stats,
    requestScope: 'all_ingress',
    errorScope: 'all_ingress_failures',
    errors: stats.clientErrors + stats.upstreamErrors,
    forwardingScope: 'upstream_outcomes',
    forwardingSuccessRate,
    forwarding: {
      attempts: stats.forwardingAttempts,
      outcomes: stats.forwardingOutcomes,
      succeeded: stats.forwarded,
      failed: stats.upstreamErrors,
      aborted: stats.upstreamAborted,
      incomplete: stats.upstreamIncomplete,
      successRate: forwardingSuccessRate,
    },
    lastError: stats.lastError ? { ...stats.lastError, message: toChineseError(stats.lastError.message) } : null,
  };
}

function reportStartupError(error) {
  stats.lastError = { at: new Date().toISOString(), message: '启动失败：' + toChineseError(error) };
  void recordRuntimeLog('startup-error', error);
  publishStatus();
}

async function loadRuntimeLogs() {
  if (runtimeLogsLoaded) return;
  try {
    const raw = await runtimeLogStore.read();
    if (raw) {
      const parsed = JSON.parse(raw);
      const entries = Array.isArray(parsed) ? parsed : parsed?.entries;
      if (Array.isArray(entries)) runtimeLogs = entries.filter((entry) => entry && typeof entry.at === 'string' && typeof entry.event === 'string').slice(-MAX_RUNTIME_LOGS);
    }
  } catch (error) {
    stats.lastError = { at: new Date().toISOString(), message: '读取运行日志失败：' + toChineseError(error) };
  }
  runtimeLogsLoaded = true;
}

function recordRuntimeLog(event, error, details = {}) {
  const operation = runtimeLogQueue.then(async () => {
    await loadRuntimeLogs();
    const secrets = [config.authToken, config.authPass, ...((config.providers || []).flatMap((provider) => (provider.apiKeys || []).map((key) => key.value)))];
    const entry = { at: new Date().toISOString(), event, message: redact(String(error?.stack || error?.message || error || ''), secrets).slice(0, 2000), ...details };
    runtimeLogs.push(entry);
    if (runtimeLogs.length > MAX_RUNTIME_LOGS) runtimeLogs.splice(0, runtimeLogs.length - MAX_RUNTIME_LOGS);
    await runtimeLogStore.write(JSON.stringify({ version: 1, entries: runtimeLogs }));
    publishStatus();
  });
  runtimeLogQueue = operation.catch((failure) => {
    stats.lastError = { at: new Date().toISOString(), message: '写入运行日志失败：' + toChineseError(failure) };
    publishStatus();
  });
  return operation;
}

async function ensureAutoStart() {
  await configLoad();
  if (!shuttingDown && !manuallyStopped && config.autoStart && configured()) return startServer(config.port);
  return { skipped: true };
}

function scheduleRecovery() {
  if (shuttingDown || recoveryTimer) return;
  recoveryTimer = setTimeout(async () => {
    recoveryTimer = null;
    try { await ensureAutoStart(); } catch (error) { reportStartupError(error); }
    scheduleRecovery();
  }, 5000);
  recoveryTimer.unref();
}

// Node 18/22 的 http.Agent 可能把已关闭的空闲 socket 重新派发给下一个请求。
// 只对幂等方法清理失效 socket 并重试，避免非幂等请求被重复执行。
function isDeadSocket(sock) {
  return !sock || sock.destroyed || sock.writable === false || sock.readableEnded;
}

function purgeDeadSockets(agent) {
  const groups = [agent.freeSockets, agent.sockets];
  for (const group of groups) {
    if (!group) continue;
    for (const key of Object.keys(group)) {
      const kept = group[key].filter((s) => !isDeadSocket(s));
      for (const s of group[key]) if (kept.indexOf(s) < 0) { try { s.destroy(); } catch (e) {} }
      if (kept.length) group[key] = kept; else delete group[key];
    }
  }
}

function isStaleSocketError(e) {
  if (!e) return false;
  if (e.code === 'ECONNRESET') return true;
  return String(e.message || e).indexOf('Client network socket disconnected') >= 0;
}

// 返回包装对象：调用方设置的空闲超时会绑定到当前请求，重试时也绑定到新请求。
// 只有幂等方法在命中失效 socket 时重发一次；非幂等请求直接把错误交给 onError，
// 因为 ECONNRESET 也可能发生在请求已送达、响应头未返回时。
function httpsRequestFresh(opts, onResponse, onError, bodyBuf, noRetry = false) {
  let retried = false;
  let current = null;
  let timeout = null;
  const listeners = [];
  const retryable = !noRetry && ['GET', 'HEAD', 'OPTIONS'].includes(String(opts.method || 'GET').toUpperCase());
  const attachListeners = (req) => {
    for (const entry of listeners) req[entry.once ? 'once' : 'on'](entry.event, entry.bound);
  };
  const attempt = () => {
    const req = https.request(opts, onResponse);
    current = req;
    req.on('error', (e) => {
      if (!retried && retryable && isStaleSocketError(e)) {
        retried = true;
        purgeDeadSockets(keepAliveAgent);
        attempt();
        return;
      }
      onError(e);
    });
    attachListeners(req);
    if (timeout) req.setTimeout(timeout.ms, timeout.cb);
    if (bodyBuf && bodyBuf.length) req.write(bodyBuf);
    req.end();
  };
  const wrapper = {
    on(event, listener) {
      const entry = { event, listener, bound: listener, once: false };
      listeners.push(entry);
      if (current) current.on(event, listener);
      return wrapper;
    },
    once(event, listener) {
      const entry = { event, listener, bound: null, once: true };
      entry.bound = function (...args) {
        const index = listeners.indexOf(entry);
        if (index >= 0) listeners.splice(index, 1);
        return listener.apply(this, args);
      };
      listeners.push(entry);
      if (current) current.once(event, entry.bound);
      return wrapper;
    },
    removeListener(event, listener) {
      for (let i = listeners.length - 1; i >= 0; i--) {
        const entry = listeners[i];
        if (entry.event === event && (entry.listener === listener || entry.bound === listener)) listeners.splice(i, 1);
      }
      if (current) current.removeListener(event, listener);
      return wrapper;
    },
    setTimeout: (ms, cb) => {
      timeout = { ms, cb };
      if (current) current.setTimeout(ms, cb);
      return wrapper;
    },
    destroy: (e) => { if (current) current.destroy(e); return wrapper; },
  };
  wrapper.addListener = wrapper.on;
  attempt();
  return wrapper;
}

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');

function sendEvent(name, payload) {
  send({ jsonrpc: '2.0', method: 'plugin.event', params: { name, payload } });
}

let hostSeq = 0;
const hostPending = new Map();

function hostCall(method, params, timeoutMs) {
  const id = 'host-' + ++hostSeq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      hostPending.delete(id);
      reject(new Error('调用宿主接口超时：' + method));
    }, timeoutMs || 15000);
    hostPending.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
    send({ jsonrpc: '2.0', id, method, params: params || {} });
  });
}

function handleHostResponse(id, message) {
  const entry = hostPending.get(id);
  if (!entry) return;
  hostPending.delete(id);
  if (message.error) entry.reject(Object.assign(new Error(message.error.message || '宿主接口调用失败'), { code: message.error.code }));
  else entry.resolve(message.result);
}

const { ConfigStore } = require('./config-store');
const { SecretCipher, encryptConfig, decryptConfig, hasPlaintextSecrets } = require('./secret-cipher');
const secretCipher = new SecretCipher(process.env.AICODE_DATA_DIR, hostCall, ConfigStore);
const configStore = new ConfigStore(process.env.AICODE_DATA_DIR, hostCall, 'config.json', {
  validate: (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || (Object.hasOwn(value, 'providers') && !Array.isArray(value.providers))) throw new Error('磁盘配置格式无效，拒绝覆盖');
  },
});
const runtimeLogStore = new ConfigStore(process.env.AICODE_DATA_DIR, hostCall, 'runtime-logs.json');
const telemetryStore = new ConfigStore(process.env.AICODE_DATA_DIR, hostCall, 'usage-ledger.json');
const hostModelsStore = new ConfigStore(process.env.AICODE_DATA_DIR, hostCall, 'host-models.json');
const { createTelemetry } = require('./telemetry');
const telemetry = createTelemetry({ store: telemetryStore });
void telemetry.load().catch(() => {});
const compactionStore = new ConfigStore(process.env.AICODE_DATA_DIR, hostCall, 'runtime-compaction.json');
let compactionData = { version: 1, sessions: {}, processedRuns: [], roundFloors: {} };
let compactionLoaded = false;
let compactionQueue = Promise.resolve();
const compactionStatus = { state: 'unverified_disabled', sessionId: null, rounds: 0, threshold: 100, lastConfirmedAt: null };
let runtimeLogs = [];
let runtimeLogsLoaded = false;
let runtimeLogQueue = Promise.resolve();

function parseCompactionData(raw) {
  if (raw === null) return { version: 1, sessions: {}, processedRuns: [], roundFloors: {} };
  let parsed;
  try { parsed = JSON.parse(raw); } catch (_) { throw new Error('压缩运行状态文件损坏，拒绝覆盖'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('压缩运行状态格式无效，拒绝覆盖');
  if ((parsed.sessions !== undefined && (!parsed.sessions || typeof parsed.sessions !== 'object' || Array.isArray(parsed.sessions)))
    || (parsed.roundFloors !== undefined && (!parsed.roundFloors || typeof parsed.roundFloors !== 'object' || Array.isArray(parsed.roundFloors)))
    || (parsed.processedRuns !== undefined && (!Array.isArray(parsed.processedRuns) || parsed.processedRuns.some((id) => typeof id !== 'string')))) {
    throw new Error('压缩运行状态字段无效，拒绝覆盖');
  }
  return {
    ...parsed,
    version: 1,
    sessions: parsed.sessions || {},
    processedRuns: (parsed.processedRuns || []).slice(-512),
    roundFloors: parsed.roundFloors || {},
  };
}

async function loadCompactionData() {
  if (compactionLoaded) return;
  compactionData = parseCompactionData(await compactionStore.read());
  const latestSessionId = Object.entries(compactionData.sessions)
    .sort((a, b) => (Number(a[1]?.lastActiveAt) || 0) - (Number(b[1]?.lastActiveAt) || 0)).at(-1)?.[0];
  if (latestSessionId) publishCompactionStatus(latestSessionId);
  compactionLoaded = true;
}

function sessionModelStatus(sessionId) {
  const session = sessionId && compactionData.sessions[sessionId];
  if (!session || typeof session.providerId !== 'string' || typeof session.modelId !== 'string') return null;
  try {
    const provider = activeConfig(session.providerId);
    return {
      providerId: session.providerId,
      modelId: telemetrySafeModel(session.modelId),
      nativeCompact: provider.nativeCompact === true,
      continueInNewSession: provider.continueInNewSession === true,
      proxyCompact: provider.proxyCompact === true,
    };
  } catch (_) { return null; }
}

function compactionDisableDetail(sessionId, session, model, rounds, threshold) {
  if (!sessionId) return '未取得当前活跃会话，无法关联会话模型';
  if (!session || typeof session.providerId !== 'string' || typeof session.modelId !== 'string' || !session.modelId) {
    return '未取得会话模型登记（请求未带会话头且无唯一活跃会话）';
  }
  if (!model) return '会话模型所属供应商配置无效或已删除';
  if (model.nativeCompact !== true) return '当前会话模型所属供应商未启用原生压缩';
  if (!Number.isInteger(rounds) || rounds < 0) return '轮数无效（需要非负整数）';
  if (!Number.isInteger(threshold) || threshold < 1) return '压缩轮数阈值无效（需要正整数）';
  return null;
}

function compactionStatusFor(sessionId) {
  const session = sessionId && compactionData.sessions[sessionId];
  const floor = sessionId && compactionData.roundFloors[sessionId];
  const rounds = Math.max(Number.isInteger(session?.rounds) ? session.rounds : 0, Number.isInteger(floor?.rounds) ? floor.rounds : 0);
  const threshold = Number.isInteger(config.nativeCompactInterval) ? config.nativeCompactInterval : 100;
  const lastConfirmedAt = session?.lastConfirmedAt || null;
  const lastRunId = typeof session?.lastRunId === 'string' ? session.lastRunId : null;
  const lastConfirmedRunId = typeof session?.lastConfirmedRunId === 'string' ? session.lastConfirmedRunId : null;
  const model = sessionModelStatus(sessionId);
  const disabledDetail = compactionDisableDetail(sessionId, session, model, rounds, threshold);
  return {
    state: lastConfirmedAt ? 'confirmed_observed' : (rounds >= threshold ? 'threshold_blocked_unverified' : 'unverified_disabled'),
    sessionId: sessionId || null,
    rounds,
    threshold,
    thresholdReached: rounds >= threshold,
    lastConfirmedAt,
    lastRunId,
    lastConfirmedRunId,
    model,
    detail: disabledDetail,
    persistence: { crossProcessLock: compactionStore.getLockStatus() },
  };
}

function publishCompactionStatus(sessionId) {
  Object.assign(compactionStatus, compactionStatusFor(sessionId));
  publishStatus();
}

function compactionSession(sessionId) {
  const storedSession = compactionData.sessions[sessionId];
  if (storedSession !== undefined && (!storedSession || typeof storedSession !== 'object' || Array.isArray(storedSession))) {
    throw new Error('压缩会话状态格式无效，拒绝覆盖');
  }
  if (storedSession?.compactedRunIds !== undefined
    && (!Array.isArray(storedSession.compactedRunIds) || storedSession.compactedRunIds.some((id) => typeof id !== 'string'))) {
    throw new Error('压缩会话状态格式无效，拒绝覆盖');
  }
  const floor = compactionData.roundFloors[sessionId];
  const rounds = Math.max(Number.isInteger(storedSession?.rounds) ? storedSession.rounds : 0, Number.isInteger(floor?.rounds) ? floor.rounds : 0);
  const session = { ...(storedSession || {}), rounds, observedRounds: Math.max(rounds, Number.isInteger(storedSession?.observedRounds) ? storedSession.observedRounds : 0), lastActiveAt: Date.now() };
  compactionData.sessions[sessionId] = session;
  compactionData.roundFloors[sessionId] = { rounds, lastActiveAt: session.lastActiveAt };
  return session;
}

function pruneCompactionSessions() {
  const ids = Object.keys(compactionData.sessions);
  if (ids.length > 512) {
    const oldest = ids.sort((a, b) => (Number(compactionData.sessions[a]?.lastActiveAt) || 0) - (Number(compactionData.sessions[b]?.lastActiveAt) || 0) || a.localeCompare(b));
    for (const oldId of oldest.slice(0, ids.length - 512)) delete compactionData.sessions[oldId];
  }
  const floorIds = Object.keys(compactionData.roundFloors);
  if (floorIds.length > 512) {
    floorIds.sort((a, b) => (Number(compactionData.roundFloors[a]?.lastActiveAt) || 0) - (Number(compactionData.roundFloors[b]?.lastActiveAt) || 0) || a.localeCompare(b));
    for (const oldId of floorIds.slice(0, floorIds.length - 512)) delete compactionData.roundFloors[oldId];
  }
}

function mutateCompaction(mutator) {
  const operation = compactionQueue.then(async () => {
    await loadCompactionData();
    let publishedSessionId = null;
    await compactionStore.update((raw) => {
      compactionData = parseCompactionData(raw);
      publishedSessionId = mutator() || null;
      pruneCompactionSessions();
      return JSON.stringify(compactionData);
    });
    if (publishedSessionId) publishCompactionStatus(publishedSessionId);
  });
  compactionQueue = operation.catch((error) => {
    compactionStatus.state = 'state_error_disabled';
    compactionStatus.error = toChineseError(error).slice(0, 200);
    publishStatus();
  });
  return operation;
}

const SESSION_HEADER_NAMES = [
  'x-aicode-session-id', 'session-id', 'session_id',
  'x-session-id', 'x-aicode-session', 'aicode-session-id',
  'x-client-session-id', 'x-conversation-id',
];

function requestSessionId(headers) {
  const values = [];
  for (const name of SESSION_HEADER_NAMES) {
    const value = headers?.[name];
    if (typeof value !== 'string' || !value.trim() || value.length > 256) continue;
    const sessionId = value.trim();
    if (!values.includes(sessionId)) values.push(sessionId);
  }
  // 多个头指向不同会话时不可猜测，也不能回退到别的活跃会话。
  return values.length === 1 ? values[0] : null;
}

function uniqueActiveSessionId(now = Date.now()) {
  const activeIds = new Set(Object.entries(compactionData.sessions)
    .filter(([, session]) => {
      const at = Number(session?.lastActiveAt);
      return Number.isFinite(at) && at <= now && now - at <= 120000;
    }).map(([id]) => id));
  const hostIds = new Set([overlaySessionId, compactionStatus.sessionId]
    .filter((id) => typeof id === 'string' && id && id.length <= 256 && activeIds.has(id)));
  // 必须同时满足：宿主给出一个当前会话，且最近活跃会话全局唯一。
  return hostIds.size === 1 && activeIds.size === 1 ? [...hostIds][0] : null;
}

function sessionIdForModelRegistration(headers) {
  const hasHeader = SESSION_HEADER_NAMES.some((name) => headers?.[name] !== undefined);
  const fromHeader = requestSessionId(headers);
  if (fromHeader) return fromHeader;
  if (hasHeader) return null;
  return uniqueActiveSessionId();
}

function rememberSessionModel(sessionId, providerId, modelId) {
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 256
    || typeof providerId !== 'string' || typeof modelId !== 'string' || !modelId || modelId.length > 512) return Promise.resolve();
  return mutateCompaction(() => {
    Object.assign(compactionSession(sessionId), { providerId, modelId });
    return sessionId;
  });
}

function excludeCompactedRun(session, runId) {
  session.compactedRunIds = session.compactedRunIds || [];
  if (runId && !session.compactedRunIds.includes(runId)) session.compactedRunIds.push(runId);
  if (session.compactedRunIds.length > 512) session.compactedRunIds.splice(0, session.compactedRunIds.length - 512);
}

function updateCompactionState(payload, confirmation) {
  return mutateCompaction(() => {
    const sessionId = typeof payload?.sessionId === 'string' && payload.sessionId.length <= 256 ? payload.sessionId : null;
    if (!sessionId) return null;
    const session = compactionSession(sessionId);
    const eventRunId = typeof payload?.runId === 'string' && payload.runId.length <= 256 ? payload.runId : null;
    if (confirmation) {
      excludeCompactedRun(session, eventRunId);
      session.rounds = 0;
      session.observedRounds = 0;
      compactionData.roundFloors[sessionId] = { rounds: 0, lastActiveAt: session.lastActiveAt };
      session.lastConfirmedAt = new Date().toISOString();
      session.lastConfirmedRunId = eventRunId;
      if (!session.pendingCompaction || !eventRunId || !session.pendingCompaction.runId || session.pendingCompaction.runId === eventRunId) session.pendingCompaction = null;
    } else {
      const runId = eventRunId ? sessionId + ':' + eventRunId : null;
      if (!runId || compactionData.processedRuns.includes(runId)) return null;
      compactionData.processedRuns.push(runId);
      if (compactionData.processedRuns.length > 512) compactionData.processedRuns.splice(0, compactionData.processedRuns.length - 512);
      session.lastRunId = eventRunId;
      const pending = session.pendingCompaction;
      const pendingMatch = pending && (!pending.runId || pending.runId === eventRunId);
      if (pendingMatch) {
        excludeCompactedRun(session, eventRunId);
        session.pendingCompaction = null;
      }
      if (payload.status === 'success' && !pendingMatch && !session.compactedRunIds?.includes(eventRunId)) {
        session.observedRounds += 1;
        session.rounds = Math.max(session.rounds, session.observedRounds);
        compactionData.roundFloors[sessionId] = { rounds: session.rounds, lastActiveAt: session.lastActiveAt };
      }
    }
    return sessionId;
  });
}

function registerCompactionRun(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)
    || Object.keys(args).some((key) => !['action', 'sessionId', 'operationId', 'runId', 'delivery'].includes(key))
    || !['start', 'sent', 'bind', 'cancel'].includes(args.action)
    || (args.action === 'cancel' && !['not_sent', 'unknown'].includes(args.delivery))
    || (args.action !== 'cancel' && args.delivery !== undefined)
    || (args.action === 'bind' ? typeof args.runId !== 'string' || !args.runId || args.runId.length > 256 : args.runId !== undefined)
    || typeof args.sessionId !== 'string' || !args.sessionId || args.sessionId.length > 256
    || typeof args.operationId !== 'string' || !/^[a-z0-9-]{4,80}$/.test(args.operationId)) throw new Error('压缩 run 登记参数无效');
  let result = { ok: true, acquired: true };
  return mutateCompaction(() => {
    const session = compactionSession(args.sessionId);
    const pending = session.pendingCompaction;
    if (args.action === 'start') {
      if (pending && pending.operationId === args.operationId) {
        result = { ok: true, acquired: true, status: 'already_registered', delivery: pending.delivery || 'unknown', bound: !!pending.runId };
        return args.sessionId;
      }
      if (pending && Date.now() - pending.startedAt < 10 * 60 * 1000) {
        result = { ok: true, acquired: false, status: 'pending' };
        return args.sessionId;
      }
      session.pendingCompaction = { operationId: args.operationId, startedAt: Date.now(), runId: null, delivery: 'unknown' };
      result = { ok: true, acquired: true, status: 'registered', delivery: 'unknown', bound: false };
    } else if (args.action === 'cancel') {
      if (!pending || pending.operationId !== args.operationId) {
        result = { ok: true, status: 'not_running', released: false, retained: false };
        return args.sessionId;
      }
      if (args.delivery === 'not_sent' && pending.delivery === 'unknown' && !pending.runId) {
        session.pendingCompaction = null;
        result = { ok: true, status: 'released', released: true, retained: false };
      } else {
        result = { ok: true, status: 'refused', released: false, retained: true };
      }
    } else {
      if (!pending || pending.operationId !== args.operationId) {
        result = { ok: true, acquired: false, status: 'not_running', bound: false };
        return args.sessionId;
      }
      if (args.action === 'sent') {
        pending.delivery = 'sent';
        result = { ok: true, acquired: true, status: 'sent', delivery: 'sent', bound: !!pending.runId };
      } else {
        pending.runId = args.runId;
        pending.delivery = 'sent';
        excludeCompactedRun(session, args.runId);
        result = { ok: true, acquired: true, status: 'bound', delivery: 'sent', bound: true };
      }
    }
    return args.sessionId;
  }).then(() => result);
}
const overlayStore = new ConfigStore(process.env.AICODE_DATA_DIR, hostCall, 'overlay.json');
const siteAccountsStore = new ConfigStore(process.env.AICODE_DATA_DIR, hostCall, 'site-accounts.json');
const siteCheckinSettingsStore = new ConfigStore(process.env.AICODE_DATA_DIR, hostCall, 'site-checkin-settings.json');
const siteAccounts = createSiteAccounts({ hostCall, store: siteAccountsStore, getProviders: () => config.providers || [], secretCipher });

// 使用运行时提供的固定私有目录，避免宿主路径映射随工作区变化。
let configLoaded = false;
let configLoadPromise = null;

async function configLoad() {
  if (configLoaded) return config;
  if (configLoadPromise) return configLoadPromise;
  configLoadPromise = (async () => {
    const text = await configStore.read();
    let stored = {};
    if (text !== null) {
      if (typeof text !== 'string' || !text.trim()) throw new Error('配置文件内容为空或无效，已保留原文件');
      try {
        stored = JSON.parse(text);
      } catch (_) {
        throw new Error('配置文件不是有效 JSON，已保留原文件');
      }
      if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) throw new Error('配置文件必须是 JSON 对象，已保留原文件');
    }
    const decrypted = await decryptConfig(stored, secretCipher);
    config = providers.migrateConfig(Object.assign({}, DEFAULT_CONFIG, decrypted.config), Object.keys(PROFILES));
    // 首次读取旧明文立即迁移；禁用本次备份，避免 config.json.bak 留下明文副本。
    if (decrypted.changed || hasPlaintextSecrets(config)) await writeConfig(config, false);
    configLoaded = true;
    return config;
  })().finally(() => { configLoadPromise = null; });
  return configLoadPromise;
}

const DEFAULT_CONFIG = {
  upstream: '',
  token: '',
  tokenMode: 'bearer',
  profile: 'codex',
  port: 8788,
  host: '127.0.0.1',
  stripStainless: true,
  rewriteBody: false,
  extraHeaders: {},
  proxy: '',
  autoStart: false,
  authEnabled: false,
  authMode: 'bearer',
  authToken: '',
  authUser: 'muse',
  authPass: '',
  authHeader: 'x-api-key',
  providerApiKey: '',
  compactEnabled: false,
  nativeCompactInterval: 100,
  compactMaxTurns: 85,
  compactKeepTail: 70,
  compactHandoff: '',
  toolOutputTrim: true,
  toolOutputTrimChars: 6000,
  toolOutputKeepRecent: 15,
  contextHint: true,
  contextHintInterval: 10,
  removeHeaders: ['host', 'content-length', 'connection', 'accept-encoding', 'transfer-encoding'],
};

let config = Object.assign({}, DEFAULT_CONFIG);


const PROFILES = {
  codex: {
    label: 'Codex CLI',
    userAgent: 'codex_cli_rs/0.177.4 (Mac OS 15.0; arm64) terminal',
    headers: {
      originator: 'codex_cli_rs',
      'accept': 'text/event-stream',
      'x-stainless-lang': 'js',
      'x-stainless-arch': 'arm64',
      'x-stainless-os': 'MacOS',
      'x-stainless-runtime': 'node',
      'x-stainless-runtime-version': 'v22.5.0',
      'x-stainless-package-version': '4.71.0',
    },
    rewrite: (body, url) => {
      // Codex 走 /v1/responses。若请求体是 chat 格式，原样放过；若已是 responses 格式则补齐字段
      if (url.indexOf('/responses') >= 0 && body && typeof body === 'object') {
        if (!body.instructions) {
          body.instructions = 'You are Codex, based on GPT-5. You are running as a coding agent in the Codex CLI on a user\'s computer.';
        }
        if (body.store === undefined) body.store = false;
        if (body.stream === undefined) body.stream = true;
        if (body.include === undefined) body.include = [];
        if (body.parallel_tool_calls === undefined) body.parallel_tool_calls = false;
      }
      if (url.indexOf('/chat/completions') >= 0 && body && typeof body === 'object') {
        if (body.stream === undefined) body.stream = true;
      }
      return body;
    },
  },
  'claude-code': {
    label: 'Claude Code CLI',
    userAgent: 'claude-cli/2.0.30 (external, cli)',
    headers: {
      'accept': 'application/json',
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'interleaved-thinking-2025-05-14,context-management-2025-06-27',
      'x-app': 'cli',
      'x-stainless-lang': 'js',
      'x-stainless-arch': 'arm64',
      'x-stainless-os': 'MacOS',
      'x-stainless-runtime': 'node',
      'x-stainless-runtime-version': 'v22.5.0',
      'x-stainless-package-version': '0.65.0',
    },
    rewrite: (body, url) => {
      if (body && typeof body === 'object' && url.indexOf('/messages') >= 0) {
        if (body.system && typeof body.system === 'string') {
          body.system = [{ type: 'text', text: body.system, cache_control: { type: 'ephemeral' } }];
        }
        if (body.stream === undefined) body.stream = true;
      }
      return body;
    },
  },
  opencode: {
    label: 'OpenCode',
    userAgent: 'opencode/0.6.3 (linux; x64)',
    headers: {
      'accept': 'text/event-stream',
      'x-opencode-client': 'cli',
      'x-stainless-lang': 'js',
      'x-stainless-runtime': 'node',
      'x-stainless-runtime-version': 'v22.5.0',
    },
    rewrite: (body) => body,
  },
  cursor: {
    label: 'Cursor',
    userAgent: 'Cursor/0.46.11 (darwin arm64)',
    headers: {
      'accept': 'application/json',
      'x-cursor-client-version': '0.46.11',
      'x-cursor-checksum': '00000000000000000000000000000000',
      'x-ghost-mode': 'true',
    },
    rewrite: (body) => body,
  },
  cline: {
    label: 'Cline (VSCode)',
    userAgent: 'vscode/1.96.2 Cline/3.2.3 (darwin arm64)',
    headers: {
      'accept': 'application/json',
      'x-vscode-client': 'cline',
      'x-cline-version': '3.2.3',
    },
    rewrite: (body) => body,
  },
  roo: {
    label: 'Roo Code (VSCode)',
    userAgent: 'vscode/1.96.2 Roo-Code/3.18.0 (darwin arm64)',
    headers: { 'accept': 'application/json', 'x-roo-version': '3.18.0' },
    rewrite: (body) => body,
  },
  kilo: {
    label: 'Kilo Code (VSCode)',
    userAgent: 'vscode/1.96.2 Kilo-Code/4.60.0 (darwin arm64)',
    headers: { 'accept': 'application/json', 'x-kilo-version': '4.60.0' },
    rewrite: (body) => body,
  },
  copilot: {
    label: 'GitHub Copilot',
    userAgent: 'GitHubCopilotChat/0.23.2',
    headers: {
      'accept': 'application/json',
      'editor-version': 'vscode/1.96.2',
      'editor-plugin-version': 'copilot-chat/0.23.2',
      'user-agent': 'GitHubCopilotChat/0.23.2',
      'copilot-integration-id': 'vscode-chat',
    },
    rewrite: (body) => body,
  },
  'grok-cli': {
    label: 'Grok CLI',
    userAgent: 'grok-cli/0.1.8 (darwin arm64)',
    headers: { 'accept': 'text/event-stream', 'x-grok-client': 'cli' },
    rewrite: (body) => body,
  },
  trae: {
    label: 'Trae',
    userAgent: 'Trae/1.2.7 (darwin arm64)',
    headers: { 'accept': 'application/json', 'x-trae-client': 'ide' },
    rewrite: (body) => body,
  },
  qoder: {
    label: 'Qoder',
    userAgent: 'Qoder/0.9.4 (darwin arm64)',
    headers: { 'accept': 'application/json', 'x-qoder-client': 'ide' },
    rewrite: (body) => body,
  },
  custom: {
    label: '自定义',
    userAgent: 'codex_cli_rs/0.177.4 (Mac OS 15.0; arm64) terminal',
    headers: {},
    rewrite: (body) => body,
  },
};

const stats = {
  startedAt: null,
  requests: 0,
  forwardingAttempts: 0,
  forwardingOutcomes: 0,
  forwardingSuccessRate: null,
  notForwardedRequests: 0,
  forwarded: 0,
  clientErrors: 0,
  upstreamErrors: 0,
  upstreamAborted: 0,
  upstreamIncomplete: 0,
  lastError: null,
  lastStatus: null,
  lastUpstreamStatus: null,
  compacted: 0,
  trimmed: 0,
  recent: [],
};

let statusTimer = null;
function publishStatus() {
  if (statusTimer) return;
  statusTimer = setTimeout(() => {
    statusTimer = null;
    const payload = {
      running: !!server,
      port: listeningPort,
      localBaseUrl: listeningPort ? `http://${displayHost()}:${listeningPort}/v1` : null,
      defaultProviderId: config.defaultProviderId,
      overlayActive,
      sessionId: overlaySessionId,
      compaction: { ...compactionStatus, model: sessionModelStatus(compactionStatus.sessionId) },
      sessionModel: sessionModelStatus(compactionStatus.sessionId),
      stats: { ...statsForDisplay(), runtimeLogs: runtimeLogs.slice(-10).reverse(), recent: stats.recent.slice(0, 20).map((entry) => ({ ...entry })) }
    };
    const recentModelsPromise = Promise.resolve()
      .then(() => telemetry.recent())
      .then((items) => {
        const latest = Array.isArray(items) && items.length ? items[0] : null;
        const pick = (value) => (typeof value === 'string' && value && value !== 'unknown' ? value : null);
        return {
          request: latest ? pick(latest.modelId) : null,
          response: latest ? pick(latest.responseModelId) : null,
          responseSource: latest?.responseModelSource || 'none',
        };
      })
      .catch(() => ({ request: null, response: null, responseSource: 'none' }));
    void Promise.all([telemetry.summary(), recentModelsPromise]).then(([summary, recentModels]) => {
      payload.telemetry = summary;
      sendEvent('proxy.status.changed', payload);
      if (overlayActive) {
        const overlayState = { pluginVersion: PLUGIN_VERSION, running: payload.running, port: payload.port, localBaseUrl: payload.localBaseUrl, defaultProviderId: payload.defaultProviderId, sessionId: overlaySessionId, compaction: payload.compaction, sessionModel: payload.sessionModel, stats: { requests: payload.stats.requests, forwarded: payload.stats.forwarded, upstreamErrors: payload.stats.upstreamErrors, compacted: payload.stats.compacted, trimmed: payload.stats.trimmed || 0, lastError: payload.stats.lastError }, recentModels, telemetry: summary };
        void hostCall('host.overlay.postMessage', { surface: 'runtime-panel', payload: { type: 'state', payload: overlayState } }).catch(() => {});
      }
    }).catch(() => {});
  }, 100);
  statusTimer.unref();
}



function pushRecent(entry) {
  stats.recent.unshift(entry);
  if (stats.recent.length > 30) stats.recent.length = 30;
  publishStatus();
}

let server = null;
let listeningPort = null;
let startPromise = null;
let overlayActive = false;
let overlaySessionId = null;
let overlayEnabled = null;
let overlayRetryScheduled = false;

async function overlayPrefLoad() {
  if (overlayEnabled !== null) return overlayEnabled;
  try {
    const text = await overlayStore.read();
    overlayEnabled = !!text && JSON.parse(text).enabled === true;
  } catch (_) {
    overlayEnabled = false;
  }
  return overlayEnabled;
}

async function overlayPrefSave(enabled) {
  overlayEnabled = enabled;
  await overlayStore.write(JSON.stringify({ enabled }, null, 2));
}

async function restoreOverlay() {
  if (!(await overlayPrefLoad())) return { created: false, reason: 'disabled' };
  if (overlayActive) return { created: false, reason: 'active' };
  try {
    await hostCall('host.overlay.create', { surface: 'runtime-panel', visibilityPolicy: 'foreground' });
    overlayActive = true;
    overlayRetryScheduled = false;
    publishStatus();
    return { created: true };
  } catch (error) {
    overlayActive = false;
    const message = String((error && error.message) || error);
    if (!overlayRetryScheduled && !/OVERLAY_NOT_AUTHORIZED|OVERLAY_SYSTEM_PERMISSION_MISSING/.test(message)) {
      overlayRetryScheduled = true;
      const timer = setTimeout(() => { overlayRetryScheduled = false; void restoreOverlay(); }, 3000);
      if (timer.unref) timer.unref();
    }
    void recordRuntimeLog('overlay-error', error);
    // hook 结果保留机器可读原因；UI 显示路径统一经过 toChineseError。
    return { created: false, reason: message };
  }
}

async function writeConfig(value, backup = true) {
  const encrypted = await encryptConfig(value, secretCipher);
  await configStore.write(JSON.stringify(encrypted, null, 2), { backup });
}

async function cfgSave(value = config) {
  await writeConfig(value, true);
}

function buildUpstreamHeaders(req, profile, cfg = config) {
  const config = cfg;
  const out = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const lower = k.toLowerCase();
    if (config.removeHeaders.indexOf(lower) >= 0) continue;
    if (config.stripStainless && lower.indexOf('x-stainless') === 0) continue;
    if (lower === 'authorization' || lower === 'x-api-key') continue;
    // 本地鉴权头不能泄露给上游；authorization / x-api-key 已在上一行无条件剥离
    if (config.authEnabled && config.authMode === 'header'
      && lower === String(config.authHeader || 'x-api-key').toLowerCase()) continue;
    out[lower] = v;
  }
  // 档位头：user-agent 强制覆盖；其余仅在客户端未提供时补充，避免破坏 accept 等客户端语义
  for (const [k, v] of Object.entries(profile.headers || {})) {
    if (v === null || v === undefined) continue;
    const lower = k.toLowerCase();
    if (out[lower] !== undefined && lower !== 'originator' && lower !== 'x-app') continue;
    out[lower] = v;
  }
  out['user-agent'] = profile.userAgent;
  if (!out['accept']) out['accept'] = 'application/json';
  for (const [k, v] of Object.entries(config.extraHeaders || {})) {
    out[String(k).toLowerCase()] = String(v);
  }
  if (config.token) {
    delete out.authorization;
    delete out['x-api-key'];
    const mode = config.tokenMode || 'bearer';
    if (mode === 'bearer' || mode === 'both') out['authorization'] = 'Bearer ' + config.token;
    if (mode === 'x-api-key' || mode === 'both') out['x-api-key'] = config.token;
  }
  return out;
}

function buildTargetUrl(reqUrl, cfg = activeConfig()) {
  return providers.targetUrl(cfg.upstream, reqUrl);
}

const MAX_REQUEST_BODY = 16 * 1024 * 1024;
const REQUEST_TIMEOUT = 120000;

function decodeBody(buf, headers) {
  const enc = String(headers['content-encoding'] || '').toLowerCase();
  const options = { maxOutputLength: MAX_REQUEST_BODY };
  try {
    if (enc.indexOf('gzip') >= 0) return zlib.gunzipSync(buf, options);
    if (enc.indexOf('br') >= 0) return zlib.brotliDecompressSync(buf, options);
    if (enc.indexOf('deflate') >= 0) return zlib.inflateSync(buf, options);
    if (enc.indexOf('zstd') >= 0) return zlib.zstdDecompressSync ? zlib.zstdDecompressSync(buf, options) : buf;
  } catch (e) {
    if (e.code === 'ERR_BUFFER_TOO_LARGE') throw Object.assign(new Error('解压后的请求体超过 16 MiB'), { statusCode: 413 });
    return buf;
  }
  return buf;
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_REQUEST_BODY) {
        settled = true;
        const error = Object.assign(new Error('请求体超过 16 MiB'), { statusCode: 413 });
        reject(error);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, size));
    });
    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

const CONTEXT_HINT_START = '[反代上下文接续规则]';

function contextHint(cfg) {
  const raw = Number(cfg.contextHintInterval);
  const interval = Number.isInteger(raw) && raw >= 3 && raw <= 100 ? raw : 10;
  return CONTEXT_HINT_START + '\n'
    + '本会话的历史会被压缩：只保留最近 ' + cfg.compactKeepTail + ' 条，更早的部分只保留内置摘录。\n'
    + '为保证压缩后仍能接续：\n'
    + '1. 每 ' + interval + ' 轮左右、或每完成一个阶段性任务，用 3-5 行写下：当前目标、已定决策及理由、改动过的文件路径、未完成事项。\n'
    + '2. 总结写在回复正文里，不要只放在工具调用或内部思考中。\n'
    + '3. 必须长期保留的约束、版本号、关键命令，在总结中重复一次。\n'
    + '4. 不要把关键结论只留在早期历史里。';
}

// 转发前把接续规则追加到系统提示；已经带过标记的请求不重复追加。
function injectContextHint(body, cfg, url) {
  if (cfg.contextHint === false || cfg.compactEnabled !== true) return false;
  if (!body || typeof body !== 'object') return false;
  const path = String(url || '').split('?')[0];
  const hint = contextHint(cfg);
  if (/\/responses\/?$/.test(path)) {
    if (typeof body.instructions === 'string' && body.instructions.includes(CONTEXT_HINT_START)) return false;
    body.instructions = body.instructions ? body.instructions + '\n\n' + hint : hint;
    return true;
  }
  if (/\/chat\/completions\/?$/.test(path) && Array.isArray(body.messages)) {
    const system = body.messages.find((message) => message && message.role === 'system');
    if (!system || typeof system.content !== 'string') return false;
    if (system.content.includes(CONTEXT_HINT_START)) return false;
    system.content = system.content + '\n\n' + hint;
    return true;
  }
  return false;
}

function shouldRewrite(reqUrl, cfg) {
  return cfg.rewriteBody && /\/(chat\/completions|responses|messages|completions)(?:\?|$)/.test(reqUrl);
}

function syntheticBodyResponse(original, body, headers) {
  const stream = Readable.from([body]);
  stream.statusCode = original.statusCode;
  stream.headers = headers;
  stream.complete = true;
  stream.transport = original.transport;
  return stream;
}

async function bufferErrorResponse(response, limit = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > limit) throw Object.assign(new Error('error response too large'), { code: 'too_large' });
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

function streamRequired(bodyText) {
  try {
    const data = JSON.parse(bodyText.toString('utf8'));
    const code = String(data?.error?.code || data?.code || '').toLowerCase();
    const message = String(data?.error?.message || data?.message || '').toLowerCase();
    return code === 'stream_required' || /only accepts streaming|stream_required|只支持流式|请.*stream.?\s*[:：]?\s*true/i.test(message);
  } catch (_) { return false; }
}

async function aggregateResponsesSse(response, limit = 8 * 1024 * 1024) {
  const decoder = new (require('string_decoder').StringDecoder)('utf8');
  let text = '', completed = null, failed = false, size = 0;
  for await (const chunk of response) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > limit) throw new Error('streamed response too large');
    text += decoder.write(bytes);
  }
  text += decoder.end();
  for (const block of text.split(/\r?\n\r?\n/)) {
    const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
    if (!data || data === '[DONE]') continue;
    let event;
    try { event = JSON.parse(data); } catch (_) { continue; }
    if (event?.type === 'response.failed' || event?.type === 'error' || event?.error) failed = true;
    if (event?.type === 'response.completed' && event.response && typeof event.response === 'object') completed = event.response;
  }
  if (failed) throw new Error('streamed response reported failure');
  if (!completed || !Array.isArray(completed.output)) throw new Error('streamed response has no completed payload');
  return Buffer.from(JSON.stringify(completed), 'utf8');
}

function collectStreamToBody(req, profile) {
  return readRequestBody(req).then((buf) => {
    const plain = decodeBody(buf, req.headers);
    let parsed = null;
    let isJson = false;
    try {
      parsed = JSON.parse(plain.toString('utf8'));
      isJson = true;
    } catch (e) {
      return { raw: buf, json: null };
    }
    if (isJson && parsed && typeof parsed === 'object') {
      const originalModelId = typeof parsed.model === 'string' && parsed.model ? parsed.model : null;
      const out = profile.rewrite(parsed, req.url || '');
      const text = JSON.stringify(out);
      return { raw: Buffer.from(text, 'utf8'), json: out, requestedModelId: originalModelId };
    }
    return { raw: buf, json: null };
  });
}

function parseProxy(cfg) {
  const raw = (cfg.proxy || '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const isHttps = u.protocol === 'https:' || u.protocol === 'wss:';
    const auth = u.username
      ? Buffer.from(decodeURIComponent(u.username) + ':' + decodeURIComponent(u.password || '')).toString('base64')
      : null;
    return {
      host: u.hostname,
      port: Number(u.port) || (isHttps ? 443 : 80),
      auth,
      secure: isHttps,
    };
  } catch (e) {
    return null;
  }
}

// 与代理建立隧道：发 CONNECT，成功后拿到到目标的明文 socket（外层自行按需 TLS 升级）
function connectTunnel(target, proxy, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(Object.assign(new Error('请求已取消'), { name: 'AbortError' }));
    const req = http.request({
      host: proxy.host,
      port: proxy.port,
      method: 'CONNECT',
      path: target.hostname + ':' + (target.port || 443),
      headers: proxy.auth ? { 'proxy-authorization': 'Basic ' + proxy.auth } : {},
    });
    let settled = false;
    const abort = () => {
      const socket = req.socket;
      req.destroy(Object.assign(new Error('请求已取消'), { name: 'AbortError' }));
      socket?.destroy();
    };
    const cleanup = () => { if (signal) signal.removeEventListener('abort', abort); };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        return fail(new Error('代理隧道连接失败：' + res.statusCode));
      }
      settled = true;
      cleanup();
      resolve(socket);
    });
    req.on('error', fail);
    if (signal) {
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    }
    req.setTimeout(30000, () => {
      req.destroy(new Error('代理连接超时'));
    });
    req.end();
  });
}

// DNS 缓存：此环境下 dns.lookup 极慢，解析一次后按 TTL 复用，避免每请求重复解析
const dnsCache = new Map();
const dnsInflight = new Map();
const DNS_TTL = 10 * 60 * 1000;
const DNS_NEG_TTL = 30 * 1000;

function waitWithSignal(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(Object.assign(new Error('请求已取消'), { name: 'AbortError' }));
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', abort);
    const abort = () => { cleanup(); reject(Object.assign(new Error('请求已取消'), { name: 'AbortError' })); };
    signal.addEventListener('abort', abort, { once: true });
    promise.then((value) => { cleanup(); resolve(value); }, (error) => { cleanup(); reject(error); });
  });
}

function resolveHost(hostname, signal) {
  const literal = hostname.replace(/^\[|\]$/g, '');
  if (signal && signal.aborted) return Promise.reject(Object.assign(new Error('请求已取消'), { name: 'AbortError' }));
  if (require('net').isIP(literal)) return Promise.resolve(literal);
  if (hostname === 'localhost') return Promise.resolve('127.0.0.1');
  const cached = dnsCache.get(hostname);
  const now = Date.now();
  if (cached && cached.expires > now) {
    if (cached.addr) return Promise.resolve(cached.addr);
    return Promise.reject(cached.error || new Error('域名解析失败：' + hostname));
  }
  // 并发去重：缓存空时多个请求共用同一次解析，避免重复触发慢解析
  const pending = dnsInflight.get(hostname);
  if (pending) return waitWithSignal(pending, signal);
  const p = new Promise((resolve, reject) => {
    dns.resolve4(hostname, (err, addresses) => {
      if (!err && addresses && addresses.length) {
        const addr = addresses[0];
        dnsCache.set(hostname, { addr, expires: Date.now() + DNS_TTL });
        return resolve(addr);
      }
      const error = err || new Error('域名解析失败：' + hostname);
      dnsCache.set(hostname, { error, expires: Date.now() + DNS_NEG_TTL });
      reject(error);
    });
  });
  dnsInflight.set(hostname, p);
  const clear = () => { dnsInflight.delete(hostname); };
  p.then(clear, clear);
  return waitWithSignal(p, signal);
}

function withTransport(response, transport) {
  response.transport = transport;
  return response;
}

// 统一出站：无代理走直连；HTTP 上游经代理转发；HTTPS 上游走 CONNECT 隧道
function sendRequest(target, method, headers, bodyBuf, cfg, idleMs, signal, noRetry = false, onRequest) {
  const proxy = cfg.proxy ? parseProxy(cfg) : null;
  const idleTimeout = idleMs || 300000;
  const isHttps = target.protocol === 'https:';
  if (proxy && isHttps) {
    const connectTarget = new URL(target.toString());
    return resolveHost(target.hostname, signal).then((ip) => {
      if (signal && signal.aborted) throw Object.assign(new Error('请求已取消'), { name: 'AbortError' });
      connectTarget.hostname = ip;
      return connectTunnel(connectTarget, proxy, signal).then((socket) => ({ ip, socket, proxyPeerIp: socket.remoteAddress || null }));
    }).then(({ ip, socket, proxyPeerIp }) => new Promise((resolve, reject) => {
      const req = https.request({
        hostname: target.hostname,
        port: target.port || 443,
        path: target.pathname + target.search,
        method,
        headers,
        servername: target.hostname,
        socket,
        signal,
        agent: false,
      }, (response) => resolve(withTransport(response, { targetIp: ip, targetIpSource: 'connect_target_local_dns', proxyPeerIp })));
      req.on('error', reject);
      req.setTimeout(idleTimeout, () => { req.destroy(new Error('上游响应超时')); });
      if (bodyBuf && bodyBuf.length) req.write(bodyBuf);
      req.end();
    }));
  }
  if (proxy) {
    // HTTP 上游：直接把请求发给代理，请求行用绝对 URL
    const headers2 = Object.assign({}, headers);
    if (proxy.auth) headers2['proxy-authorization'] = 'Basic ' + proxy.auth;
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: proxy.host,
        port: proxy.port,
        path: target.toString(),
        method,
        headers: headers2,
        signal,
        agent: false,
      }, (response) => {
        const proxyPeerIp = response.socket?.remoteAddress || null;
        resolve(withTransport(response, { targetIp: null, targetIpSource: 'proxy_target_unresolved', proxyPeerIp }));
      });
      req.on('error', reject);
      req.setTimeout(idleTimeout, () => { req.destroy(new Error('上游响应超时')); });
      if (bodyBuf && bodyBuf.length) req.write(bodyBuf);
      req.end();
    });
  }
  const lib = isHttps ? https : http;
  return resolveHost(target.hostname, signal).then((ip) => new Promise((resolve, reject) => {
    const headers2 = Object.assign({}, headers);
    if (!headers2.host) headers2.host = target.host;
    const reqOpts = {
      protocol: target.protocol,
      hostname: ip,
      port: target.port || (isHttps ? 443 : 80),
      path: target.pathname + target.search,
      method,
      headers: headers2,
      servername: isHttps ? target.hostname : undefined,
      rejectUnauthorized: true,
      signal,
      agent: isHttps ? keepAliveAgent : false,
    };
    // HTTPS 走带重试的封装；HTTP 上游无 TLS 握手问题，直接用原生 request
    if (isHttps) {
      const req = httpsRequestFresh(reqOpts, (response) => resolve(withTransport(response, {
        targetIp: response.socket?.remoteAddress || null,
        targetIpSource: 'direct_socket_peer',
        proxyPeerIp: null,
      })), reject, bodyBuf, noRetry);
      if (onRequest) onRequest(req);
      req.setTimeout(idleTimeout, () => { req.destroy(new Error('上游响应超时')); });
      return;
    }
    const req = lib.request(reqOpts, (response) => resolve(withTransport(response, {
      targetIp: response.socket?.remoteAddress || null,
      targetIpSource: 'direct_socket_peer',
      proxyPeerIp: null,
    })));
    if (onRequest) onRequest(req);
    req.on('error', reject);
    req.setTimeout(idleTimeout, () => { req.destroy(new Error('上游响应超时')); });
    if (bodyBuf && bodyBuf.length) req.write(bodyBuf);
    req.end();
  }));
}


function passthroughRequest(req, url, headers, bodyBuf, idleMs, cfg, signal) {
  return new Promise((resolve, reject) => {
    if (bodyBuf && bodyBuf.length) headers['content-length'] = String(bodyBuf.length);
    let connectMs = null;
    let tlsMs = null;
    const startedAt = Date.now();
    const isProxy = !!(cfg && cfg.proxy);
    sendRequest(url, req.method, headers, bodyBuf, cfg, idleMs, signal, false, (upstreamReq) => {
      if (isProxy) return; // proxy paths don't measure endpoint latency
      if (!upstreamReq || typeof upstreamReq.on !== 'function') return;
      upstreamReq.on('socket', (socket) => {
        if (!socket) return;
        if (socket.connecting) {
          socket.once('connect', () => { if (connectMs === null) connectMs = Date.now() - startedAt; });
          socket.once('secureConnect', () => { if (tlsMs === null) tlsMs = Date.now() - startedAt; });
        }
      });
    }).then((response) => {
      if (!response.transport) response.transport = {};
      response.transport.connectMs = connectMs;
      response.transport.tlsMs = tlsMs;
      resolve(response);
    }).catch(reject);
  });
}

// 预热连接池：提前建立 TCP+TLS 连接放入 keep-alive 池，避开首个请求的握手冷启动
function warmupConnections(count) {
  if (!config.upstream || config.proxy) return Promise.resolve();
  let target;
  try { target = new URL(config.upstream); } catch (e) { return Promise.resolve(); }
  if (target.protocol !== 'https:') return Promise.resolve();
  const n = Math.max(1, Math.min(count || 8, 16));
  const jobs = [];
  for (let i = 0; i < n; i++) {
    jobs.push(new Promise((resolve) => {
      const done = (v) => resolve(v);
      resolveHost(target.hostname).then((ip) => {
        const req = https.request({
          protocol: target.protocol,
          hostname: ip,
          port: target.port || 443,
          path: '/',
          method: 'OPTIONS',
          headers: { host: target.host, connection: 'keep-alive' },
          servername: target.hostname,
          rejectUnauthorized: true,
          agent: keepAliveAgent,
        }, (res) => { res.resume(); res.on('end', () => done('ok')); });
        req.on('error', () => done('err'));
        req.end();
      }).catch(() => done('err'));
    }));
  }
  return Promise.all(jobs).then(() => undefined);
}

async function readStreamHead(res, maxBytes) {
  return new Promise((resolve) => {
    const chunks = [];
    let n = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    };
    res.on('data', (c) => {
      if (done) return;
      chunks.push(c);
      n += c.length;
      if (n >= (maxBytes || 4096)) finish();
    });
    res.on('end', finish);
    res.on('error', finish);
  });
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function authExempt(url) {
  for (const p of (config.authExempt || ['/__spoof', '/__spoof/health'])) {
    if (!p) continue;
    if (url === p || (p !== '/' && url.indexOf(p + '/') === 0)) return true;
  }
  return false;
}

// 本地反代访问鉴权：bearer / basic / 自定义头三种方式，逐字节恒定时间比较
function checkAuth(req) {
  if (!config.authEnabled) return true;
  if (authExempt(req.url || '/')) return true;
  const headers = req.headers;
  const mode = config.authMode || 'bearer';
  if (mode === 'basic') {
    const m = /^Basic\s+(.+)$/i.exec(headers['authorization'] || '');
    if (!m) return false;
    let decoded = '';
    try { decoded = Buffer.from(m[1], 'base64').toString('utf8'); } catch (e) { return false; }
    const idx = decoded.indexOf(':');
    if (idx < 0) return false;
    return safeEqual(decoded.slice(0, idx), config.authUser)
      && safeEqual(decoded.slice(idx + 1), config.authPass);
  }
  if (mode === 'header') {
    const v = headers[String(config.authHeader || 'x-api-key').toLowerCase()];
    return v !== undefined && safeEqual(v, config.authToken);
  }
  const m = /^Bearer\s+(.+)$/i.exec(headers['authorization'] || '');
  return !!m && safeEqual(m[1], config.authToken);
}

const CLIENT_CHECK_HINT = /仅支持编程客户端|only supports coding clients|unsupported client|client validation|not allowed client/i;
const MAX_TELEMETRY_JSON_BYTES = 256 * 1024;
const MAX_TELEMETRY_EVENT_BYTES = 64 * 1024;
const UNKNOWN_TELEMETRY_USAGE = Object.freeze({
  inputTokens: { tokens: null, known: false },
  outputTokens: { tokens: null, known: false },
  totalTokens: { tokens: null, known: false },
  cacheReadTokens: { tokens: null, known: false },
  cacheWriteTokens: { tokens: null, known: false },
  reasoningTokens: { tokens: null, known: false },
  toolUseTokens: { tokens: null, known: false },
  gemini: {
    promptTokenCount: { tokens: null, known: false },
    candidatesTokenCount: { tokens: null, known: false },
    toolUsePromptTokenCount: { tokens: null, known: false },
    thoughtsTokenCount: { tokens: null, known: false },
    cachedContentTokenCount: { tokens: null, known: false },
  },
  source: 'unknown',
  complete: false,
});

function telemetryMetric(value) {
  return Number.isSafeInteger(value) && value >= 0
    ? { tokens: value, known: true }
    : { tokens: null, known: false };
}

function telemetrySumMetrics(values) {
  if (values.some((value) => !value.known)) return { tokens: null, known: false };
  const sum = values.reduce((total, value) => total + value.tokens, 0);
  return Number.isSafeInteger(sum) ? { tokens: sum, known: true } : { tokens: null, known: false };
}

function telemetryUsage(source, fields, complete) {
  return {
    inputTokens: fields.inputTokens || { tokens: null, known: false },
    outputTokens: fields.outputTokens || { tokens: null, known: false },
    totalTokens: fields.totalTokens || { tokens: null, known: false },
    cacheReadTokens: fields.cacheReadTokens || { tokens: null, known: false },
    cacheWriteTokens: fields.cacheWriteTokens || { tokens: null, known: false },
    reasoningTokens: fields.reasoningTokens || { tokens: null, known: false },
    toolUseTokens: fields.toolUseTokens || { tokens: null, known: false },
    gemini: fields.gemini || UNKNOWN_TELEMETRY_USAGE.gemini,
    source,
    complete: complete === true,
  };
}

function telemetryOpenAIUsage(raw, source, complete) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return UNKNOWN_TELEMETRY_USAGE;
  const inputValue = source === 'chat' ? raw.prompt_tokens : raw.input_tokens;
  const outputValue = source === 'chat' ? raw.completion_tokens : raw.output_tokens;
  const cacheRead = source === 'chat'
    ? telemetryMetric(raw.prompt_tokens_details?.cached_tokens)
    : telemetryMetric(raw.input_tokens_details?.cached_tokens);
  const reasoning = telemetryMetric(source === 'chat'
    ? raw.completion_tokens_details?.reasoning_tokens
    : raw.output_tokens_details?.reasoning_tokens);
  return telemetryUsage('openai', {
    inputTokens: telemetryMetric(inputValue),
    outputTokens: telemetryMetric(outputValue),
    totalTokens: telemetryMetric(source === 'chat' ? raw.total_tokens : raw.total_tokens),
    cacheReadTokens: cacheRead,
    reasoningTokens: reasoning,
  }, complete);
}

function telemetryAnthropicUsage(raw, complete) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return UNKNOWN_TELEMETRY_USAGE;
  const rawInput = telemetryMetric(raw.input_tokens);
  const anthropicCacheMetric = (key) => !Object.hasOwn(raw, key) || raw[key] === null
    ? { tokens: null, known: false }
    : telemetryMetric(raw[key]);
  const cacheRead = anthropicCacheMetric('cache_read_input_tokens');
  const cacheWrite = anthropicCacheMetric('cache_creation_input_tokens');
  const inputComponentsKnown = rawInput.known && cacheRead.known && cacheWrite.known;
  const inputTokens = inputComponentsKnown
    ? telemetrySumMetrics([rawInput, cacheRead, cacheWrite])
    : { tokens: null, known: false };
  const outputTokens = telemetryMetric(raw.output_tokens);
  const upstreamTotal = telemetryMetric(raw.total_tokens);
  return telemetryUsage('anthropic', {
    inputTokens,
    outputTokens,
    totalTokens: upstreamTotal.known ? upstreamTotal : inputComponentsKnown ? telemetrySumMetrics([inputTokens, outputTokens]) : { tokens: null, known: false },
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
  }, complete);
}

function telemetryGeminiUsage(raw, complete) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return UNKNOWN_TELEMETRY_USAGE;
  const gemini = {
    promptTokenCount: telemetryMetric(raw.promptTokenCount),
    candidatesTokenCount: telemetryMetric(raw.candidatesTokenCount),
    toolUsePromptTokenCount: telemetryMetric(raw.toolUsePromptTokenCount),
    thoughtsTokenCount: telemetryMetric(raw.thoughtsTokenCount),
    cachedContentTokenCount: telemetryMetric(raw.cachedContentTokenCount),
  };
  return telemetryUsage('gemini', {
    inputTokens: gemini.promptTokenCount,
    outputTokens: gemini.candidatesTokenCount,
    totalTokens: telemetryMetric(raw.totalTokenCount),
    cacheReadTokens: gemini.cachedContentTokenCount,
    toolUseTokens: gemini.toolUsePromptTokenCount,
    reasoningTokens: gemini.thoughtsTokenCount,
    gemini,
  }, complete);
}

function classifyResponseOutcome({ statusCode, transportComplete, aborted, protocolComplete, requiresProtocolCompletion }) {
  if (aborted) return 'aborted';
  if (statusCode >= 400) return 'failed';
  if (!transportComplete || protocolComplete === false || (requiresProtocolCompletion && protocolComplete !== true)) return 'incomplete';
  return 'success';
}

function resolveResponseModel(responseModelId, headerModelId, mappedModelId) {
  if (typeof responseModelId === 'string' && responseModelId) return { responseModelId, responseModelSource: 'response' };
  if (typeof headerModelId === 'string' && headerModelId) return { responseModelId: headerModelId, responseModelSource: 'header' };
  if (typeof mappedModelId === 'string' && mappedModelId) return { responseModelId: mappedModelId, responseModelSource: 'mapped' };
  return { responseModelId: null, responseModelSource: 'none' };
}

function telemetryProtocolFor(target, cfg) {
  const path = String(target?.pathname || '').toLowerCase();
  if (/(^|\/)chat\/completions\/?$/.test(path)) return 'chat';
  if (/(^|\/)responses\/?$/.test(path)) return 'responses';
  if (/(^|\/)messages\/?$/.test(path)) return 'messages';
  if (/(^|\/)models\/[^/]+:(?:stream)?generatecontent$/.test(path)) return 'gemini';
  return 'other';
}

function createTelemetryObserver(protocol, responseHeaders, options, onVisibleContent) {
  const encoding = String(responseHeaders['content-encoding'] || '').trim().toLowerCase();
  const contentType = String(responseHeaders['content-type'] || '').toLowerCase();
  const isSse = contentType.split(';', 1)[0].trim() === 'text/event-stream';
  const protocolKnown = ['responses', 'chat', 'messages', 'gemini'].includes(protocol);
  const supported = protocolKnown
    && (!encoding || encoding === 'identity')
    && (isSse || contentType.includes('json') || contentType.includes('ndjson'));
  let disabled = !supported;
  let jsonBytes = 0;
  const jsonChunks = [];
  const stringDecoder = new (require('string_decoder').StringDecoder)('utf8');
  let line = '';
  let lineBytes = 0;
  let droppingLine = false;
  let eventBytes = 0;
  let eventOversized = false;
  let dataLines = [];
  let eventName = '';
  let usageRaw = null;
  let responseModelId = null;
  let anthropicStartUsage = null;
  let terminalEvent = false;
  let responseCompletedEvent = false;
  let messageStoppedEvent = false;
  let streamUsageEvent = false;
  let visibleFound = false;

  function visible(value) {
    if (isSse && typeof value === 'string' && value.length > 0 && !visibleFound) {
      visibleFound = true;
      try { onVisibleContent(); } catch (_) {}
    }
  }

  function captureResponseModel(value) {
    if (responseModelId !== null || typeof value !== 'string' || !value || value.length > 200) return;
    responseModelId = telemetrySafeModel(value);
  }

  function inspectEventModel(object, type) {
    if (protocol === 'responses') {
      // created/in_progress 等早期事件也可能携带模型；终事件判定仍在 inspectEvent 中独立处理。
      if (object.response && typeof object.response === 'object') captureResponseModel(object.response.model);
    } else if (protocol === 'chat') {
      captureResponseModel(object.model);
    } else if (protocol === 'messages') {
      if (type === 'message_start' && object.message && typeof object.message === 'object') captureResponseModel(object.message.model);
    } else if (protocol === 'gemini') {
      captureResponseModel(object.model);
      captureResponseModel(object.modelVersion);
    }
  }

  function inspectContent(object) {
    if (!object || typeof object !== 'object') return;
    if (protocol === 'chat') {
      for (const choice of object.choices || []) {
        visible(choice?.delta?.content);
        visible(choice?.message?.content);
      }
    } else if (protocol === 'responses') {
      if (typeof object.delta === 'string' && /output_text|text/.test(String(object.type || ''))) visible(object.delta);
      const response = object.response && typeof object.response === 'object' ? object.response : object;
      visible(response.output_text);
      for (const item of response.output || []) for (const part of item?.content || []) visible(part?.text);
    } else if (protocol === 'messages') {
      visible(object.delta?.text);
      for (const part of object.content || []) visible(part?.text);
    } else if (protocol === 'gemini') {
      for (const candidate of object.candidates || []) {
        for (const part of candidate?.content?.parts || []) visible(part?.text);
      }
    }
  }

  function inspectEvent(rawText) {
    const text = rawText.trim();
    if (!text || text === '[DONE]') {
      if (text === '[DONE]' && protocol === 'chat') terminalEvent = true;
      return;
    }
    let object;
    try { object = JSON.parse(text); } catch (_) { return; }
    if (!object || typeof object !== 'object' || Array.isArray(object)) return;
    const type = typeof object.type === 'string' ? object.type : eventName;
    inspectEventModel(object, type);
    inspectContent(object);
    if (protocol === 'responses') {
      if (type === 'response.completed' && object.response && typeof object.response === 'object') {
        responseCompletedEvent = true;
        usageRaw = object.response.usage || null;
      }
    } else if (protocol === 'chat') {
      if (object.usage && typeof object.usage === 'object') {
        usageRaw = object.usage;
        streamUsageEvent = true;
      }
    } else if (protocol === 'messages') {
      if (type === 'message_start' && object.message?.usage && typeof object.message.usage === 'object') anthropicStartUsage = object.message.usage;
      if (type === 'message_delta' && object.usage && typeof object.usage === 'object') {
        usageRaw = { ...(anthropicStartUsage || {}), ...object.usage };
        streamUsageEvent = true;
      }
      if (type === 'message_stop') messageStoppedEvent = true;
    } else if (protocol === 'gemini') {
      if (object.usageMetadata && typeof object.usageMetadata === 'object') usageRaw = object.usageMetadata;
      if ((object.candidates || []).some((candidate) => candidate?.finishReason)) terminalEvent = true;
    }
  }

  function dispatchEvent() {
    if (!eventOversized && dataLines.length) {
      const data = dataLines.join('\n');
      if (protocol === 'chat' && data.trim() === '[DONE]') terminalEvent = true;
      inspectEvent(data);
    }
    eventBytes = 0;
    eventOversized = false;
    dataLines = [];
    eventName = '';
  }

  function lineComplete(value) {
    const current = value.endsWith('\r') ? value.slice(0, -1) : value;
    if (current === '') { dispatchEvent(); return; }
    if (current.startsWith(':')) return;
    const separator = current.indexOf(':');
    const field = separator < 0 ? current : current.slice(0, separator);
    let fieldValue = separator < 0 ? '' : current.slice(separator + 1);
    if (fieldValue.startsWith(' ')) fieldValue = fieldValue.slice(1);
    if (field === 'data') {
      eventBytes += Buffer.byteLength(fieldValue, 'utf8') + 1;
      if (eventBytes > MAX_TELEMETRY_EVENT_BYTES) {
        eventOversized = true;
        dataLines = [];
      } else if (!eventOversized) dataLines.push(fieldValue);
    } else if (field === 'event') eventName = fieldValue.slice(0, 128);
  }

  function consumeSse(text) {
    for (const character of text) {
      if (character === '\n') {
        if (!droppingLine) lineComplete(line);
        line = '';
        lineBytes = 0;
        droppingLine = false;
      } else if (!droppingLine) {
        lineBytes += Buffer.byteLength(character, 'utf8');
        if (lineBytes > MAX_TELEMETRY_EVENT_BYTES) {
          droppingLine = true;
          eventOversized = true;
          dataLines = [];
          line = '';
        } else line += character;
      }
    }
  }

  return {
    push(chunk) {
      if (disabled) return;
      try {
        if (isSse) {
          consumeSse(stringDecoder.write(chunk));
        } else {
          jsonBytes += chunk.length;
          if (jsonBytes > MAX_TELEMETRY_JSON_BYTES) {
            disabled = true;
            jsonChunks.length = 0;
            return;
          }
          jsonChunks.push(chunk);
        }
      } catch (_) {
        disabled = true;
        jsonChunks.length = 0;
      }
    },
    finish(transportComplete) {
      if (disabled || !transportComplete) return { usage: UNKNOWN_TELEMETRY_USAGE, protocolComplete: null, responseModelId: null };
      try {
        if (isSse) {
          stringDecoder.end();
          const protocolComplete = protocol === 'responses' ? responseCompletedEvent
            : protocol === 'messages' ? messageStoppedEvent
              : protocol === 'chat' || protocol === 'gemini' ? terminalEvent : false;
          const complete = protocolComplete === true;
          let usage = UNKNOWN_TELEMETRY_USAGE;
          if (complete) {
            if (protocol === 'responses' && responseCompletedEvent) usage = telemetryOpenAIUsage(usageRaw, 'responses', true);
            else if (protocol === 'chat' && streamUsageEvent) usage = telemetryOpenAIUsage(usageRaw, 'chat', true);
            else if (protocol === 'messages' && messageStoppedEvent && streamUsageEvent) usage = telemetryAnthropicUsage(usageRaw, true);
            else if (protocol === 'gemini' && usageRaw) usage = telemetryGeminiUsage(usageRaw, true);
          }
          return { usage, protocolComplete, responseModelId };
        }
        const object = JSON.parse(Buffer.concat(jsonChunks, jsonBytes).toString('utf8'));
        if (!object || typeof object !== 'object' || Array.isArray(object)) return { usage: UNKNOWN_TELEMETRY_USAGE, protocolComplete: null, responseModelId: null };
        inspectContent(object);
        let usage = UNKNOWN_TELEMETRY_USAGE;
        let protocolComplete = protocolKnown ? true : null;
        if (protocol === 'responses') {
          const response = object.response && typeof object.response === 'object' ? object.response : object;
          captureResponseModel(response.model);
          protocolComplete = response.status === undefined || response.status === 'completed';
          if (response.usage && protocolComplete) usage = telemetryOpenAIUsage(response.usage, 'responses', true);
        } else if (protocol === 'chat') {
          captureResponseModel(object.model);
          if (object.usage) usage = telemetryOpenAIUsage(object.usage, 'chat', true);
        } else if (protocol === 'messages') {
          captureResponseModel(object.model);
          if (object.usage) usage = telemetryAnthropicUsage(object.usage, true);
        } else if (protocol === 'gemini' && object.usageMetadata) {
          usage = telemetryGeminiUsage(object.usageMetadata, true);
        }
        if (protocol === 'gemini') {
          captureResponseModel(object.model);
          captureResponseModel(object.modelVersion);
        }
        return { usage, protocolComplete, responseModelId };
      } catch (_) {
        disabled = true;
        return { usage: UNKNOWN_TELEMETRY_USAGE, protocolComplete: null, responseModelId: null };
      }
    },
    get hasVisibleContent() { return visibleFound; },
    get requiresProtocolCompletion() { return protocolKnown && isSse; },
  };
}

function telemetrySafeModel(modelId) {
  if (typeof modelId !== 'string' || !modelId) return 'unknown';
  const secrets = [config.authToken, config.authPass, ...(config.providers || []).flatMap((provider) => [
    ...(provider.apiKeys || []).map((key) => key.value), ...Object.values(provider.extraHeaders || {}),
  ])].filter((value) => typeof value === 'string' && value.length >= 4);
  const safe = redact(modelId, secrets);
  const credentialPattern = /\\b(?:sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[a-z0-9]*-[A-Za-z0-9-]{8,}|AKIA[0-9A-Z]{16}|Bearer\\s+\\S+|eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+)\\b/i;
  if (credentialPattern.test(modelId)) return '__redacted__';
  if (safe !== modelId) return '__redacted__';
  if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(safe)) return '__redacted__';
  return safe.slice(0, 200) || 'unknown';
}

function telemetryLocalErrorKind(error) {
  const code = String(error?.code || '').toUpperCase();
  const message = String(error?.message || error || '').toLowerCase();
  if (code.includes('TIMEOUT') || message.includes('timeout')) return 'timeout';
  if (code.startsWith('E') || /socket|network|dns|connect|tls/.test(message)) return 'connect';
  return 'invalid_response';
}

function monotonicElapsedMs(startedAt, endedAt = process.hrtime.bigint()) {
  const elapsed = endedAt - startedAt;
  return elapsed >= 0n ? Number(elapsed / 1000000n) : 0;
}

async function handle(req, res) {
  stats.requests++;
  const startedAt = Date.now();
  const monotonicStartedAt = process.hrtime.bigint();
  const record = { method: req.method, url: req.url, ts: new Date().toISOString() };
  publishStatus();
  let notForwardedRecorded = false;
  const notForwarded = () => {
    if (notForwardedRecorded) return;
    notForwardedRecorded = true;
    stats.notForwardedRequests++;
  };
  let upstreamAttemptStarted = false;

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS,PATCH');
  if (req.method === 'OPTIONS') {
    notForwarded();
    res.statusCode = 204;
    return res.end();
  }

  if (req.url === '/__spoof/health' || req.url === '/__spoof') {
    notForwarded();
    res.setHeader('content-type', 'application/json');
    res.statusCode = 200;
    return res.end(JSON.stringify({
      ok: true,
      defaultProviderId: config.defaultProviderId,
      port: listeningPort,
      requests: stats.requests,
      requestScope: 'all_ingress',
      forwardingScope: 'upstream_outcomes',
      notForwardedRequests: stats.notForwardedRequests,
      clientErrors: stats.clientErrors,
      forwarded: stats.forwarded,
      upstreamErrors: stats.upstreamErrors,
      upstreamAborted: stats.upstreamAborted,
      upstreamIncomplete: stats.upstreamIncomplete,
      forwardingOutcomes: stats.forwardingOutcomes,
      forwardingSuccessRate: stats.forwardingOutcomes > 0 ? stats.forwarded / stats.forwardingOutcomes : null,
      startedAt: stats.startedAt,
    }));
  }

  if (!checkAuth(req)) {
    notForwarded();
    stats.clientErrors++;
    record.error = 'auth failed';
    pushRecent(record);
    res.statusCode = 401;
    res.setHeader('www-authenticate', config.authMode === 'basic'
      ? 'Basic realm="spoof-proxy"'
      : config.authMode === 'header' ? String(config.authHeader || 'x-api-key') : 'Bearer');
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ error: { message: '鉴权失败，请检查访问凭据', type: 'spoof_proxy' } }));
  }

  let cfg;
  let explicitProvider = false;
  try {
    explicitProvider = String(req.url || '').startsWith('/p/');
    const route = providers.routeRequest(config, req.url);
    cfg = route.config;
    req.url = route.path;
    record.providerId = cfg.id;
  } catch (error) {
    notForwarded();
    stats.clientErrors++;
    record.outcome = 'failed';
    res.writeHead(404, { 'content-type': 'application/json' });
    void recordRuntimeLog('route-error', error);
    return res.end(JSON.stringify({ error: { message: toChineseError(error), type: 'spoof_proxy' } }));
  }

  if (!cfg.upstream) {
    notForwarded();
    stats.clientErrors++;
    record.error = 'upstream not configured';
    record.outcome = 'failed';
    pushRecent(record);
    res.statusCode = 502;
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ error: { message: '尚未配置上游地址', type: 'spoof_proxy' } }));
  }

  let profile = PROFILES[cfg.profile] || PROFILES.codex;
  let target;
  try {
    target = buildTargetUrl(req.url, cfg);
    record.target = target.toString();
  } catch (e) {
    notForwarded();
    stats.clientErrors++;
    stats.lastError = { at: new Date().toISOString(), message: '上游地址无效' };
    record.error = 'invalid upstream url';
    record.outcome = 'failed';
    record.ms = Date.now() - startedAt;
    pushRecent(record);
    res.statusCode = 502;
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ error: { message: '上游地址无效', type: 'spoof_proxy' } }));
  }

  const abortController = new AbortController();
  const abortUpstream = () => abortController.abort();
  let telemetryIdPromise = null;
  let telemetryFinalized = false;
  let requestedModelId = null;
  let mappedModelId = null;
  let headerResponseModelId = null;
  res.on('close', abortUpstream);

  function finishTelemetry({ outcome, upstreamStatus = null, localErrorKind = null, upstreamProtocol = 'unknown', responseContentType = null, responseModelId = null, stream = false, headersMs = null, firstBodyByteMs = null, firstContentMs = null, usage = UNKNOWN_TELEMETRY_USAGE, complete = false, transport = null }) {
    if (!telemetryIdPromise || telemetryFinalized) return;
    telemetryFinalized = true;
    const completedAt = Date.now();
    const elapsedTotalMs = monotonicElapsedMs(monotonicStartedAt);
    const resolvedModel = resolveResponseModel(responseModelId, headerResponseModelId, mappedModelId);
    const responseModelSource = resolvedModel.responseModelSource;
    const effectiveResponseModelId = resolvedModel.responseModelId;
    void Promise.resolve(telemetryIdPromise).then((id) => {
      if (typeof id !== 'string' || !id) return false;
      return telemetry.finish({
        id,
        completedAt,
        outcome,
        upstreamStatus,
        localErrorKind,
        upstreamProtocol,
        responseContentType,
        responseModelId: telemetrySafeModel(effectiveResponseModelId),
        responseModelSource,
        stream,
        elapsedTotalMs,
        headersMs,
        firstBodyByteMs,
        firstContentMs,
        connectMs: transport?.connectMs ?? null,
        tlsMs: transport?.tlsMs ?? null,
        usage: complete ? usage : UNKNOWN_TELEMETRY_USAGE,
        complete: complete === true,
      }).then((finished) => {
        if (!finished) return false;
        return telemetry.observeRecent({
          id,
          targetIp: transport?.targetIp || null,
          targetIpSource: transport?.targetIpSource || 'unknown',
          proxyPeerIp: transport?.proxyPeerIp || null,
          elapsedTotalMs,
          firstContentMs,
          connectMs: transport?.connectMs ?? null,
          tlsMs: transport?.tlsMs ?? null,
        }).then(() => true);
      });
    }).then((recorded) => { if (recorded) publishStatus(); }).catch(() => {});
  }

  try {
    if (req.method === 'GET' && /^\/v1\/models(?:\?|$)/.test(req.url)) {
      notForwarded();
      if (explicitProvider) {
        const catalog = await modelCatalog.load(cfg);
        if (!catalog.keys.some((key) => key.ok)) throw Object.assign(new Error('全部密钥的模型列表获取失败，请在插件页面查看结果'), { statusCode: 502 });
        res.setHeader('content-type', 'application/json');
        if (catalog.partial) res.setHeader('x-spoof-models-partial', 'true');
        return res.end(JSON.stringify({ object: 'list', data: catalog.models.map((m) => ({ id: m.id, object: 'model', owned_by: cfg.id })) }));
      }
      const aggregate = await loadAggregateModels(true);
      if (!aggregate.models.length) throw Object.assign(new Error('全部供应商的模型列表获取失败，请在插件页面查看结果'), { statusCode: 502 });
      res.setHeader('content-type', 'application/json');
      if (aggregate.partial) res.setHeader('x-spoof-models-partial', 'true');
      return res.end(JSON.stringify({ object: 'list', data: aggregate.models.map((id) => ({ id, object: 'model', owned_by: aggregate.routes.get(id)?.providerId || cfg.id })) }));
    }
    let headers = buildUpstreamHeaders(req, profile, cfg);
    let bodyBuf = null;
    let parsedBody = null;

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (shouldRewrite(req.url, cfg)) {
        const got = await collectStreamToBody(req, profile);
        bodyBuf = got.raw;
        parsedBody = got.json;
        requestedModelId = got.requestedModelId || null;
        if (got.json) {
          headers['content-type'] = 'application/json';
          delete headers['content-encoding'];
        }
      } else {
        bodyBuf = await readRequestBody(req);
        if (bodyBuf.length) headers['content-length'] = String(bodyBuf.length);
      }
    }

    if (!parsedBody && bodyBuf?.length) {
      try { parsedBody = JSON.parse(decodeBody(bodyBuf, req.headers).toString('utf8')); } catch (_) {}
    }
    if (!explicitProvider && parsedBody && typeof parsedBody === 'object' && typeof parsedBody.model === 'string') {
      const matched = await routeModelToProvider(parsedBody.model);
      if (matched) {
        let rerouted = false;
        if (cfg.id !== matched.providerId) {
          cfg = activeConfig(matched.providerId);
          profile = PROFILES[cfg.profile] || PROFILES.codex;
          record.providerId = cfg.id;
          target = buildTargetUrl(req.url, cfg);
          record.target = target.toString();
          rerouted = true;
        }
        if (parsedBody.model !== matched.model) {
          parsedBody.model = matched.model;
          bodyBuf = Buffer.from(JSON.stringify(parsedBody), 'utf8');
          rerouted = true;
        }
        if (rerouted) {
          headers = buildUpstreamHeaders(req, profile, cfg);
          headers['content-type'] = 'application/json';
          delete headers['content-encoding'];
          headers['content-length'] = String(bodyBuf.length);
        }
      }
    }
    if (requestedModelId === null) requestedModelId = parsedBody && typeof parsedBody.model === 'string' && parsedBody.model ? parsedBody.model : null;
    try {
    } catch (_) {}
    cfg.token = await selectToken(cfg, parsedBody, req);
    cfg.tokenId = cfg.token ? cfg.apiKeys.find((key) => key.value === cfg.token)?.id || null : null;
    const rewritten = shouldRewrite(req.url, cfg) && parsedBody;
    headers = buildUpstreamHeaders(req, profile, cfg);
    if (rewritten) { delete headers['content-encoding']; headers['content-type'] = 'application/json'; }
    if (parsedBody && typeof parsedBody === 'object') {
      const applied = compact.applyToBody(parsedBody, cfg, req.url);
      if (applied.folded || applied.trimmed) {
        bodyBuf = Buffer.from(JSON.stringify(parsedBody), 'utf8');
        headers['content-type'] = 'application/json';
        delete headers['content-encoding'];
        headers['content-length'] = String(bodyBuf.length);
        if (applied.folded) {
          stats.compacted = (stats.compacted || 0) + 1;
          stats.lastCompact = { before: applied.before, after: applied.after };
          record.compacted = applied.before + '->' + applied.after;
        }
        if (applied.trimmed) { record.trimmed = true; stats.trimmed = (stats.trimmed || 0) + 1; }
      } else if (applied.skipped) {
        record.compactSkipped = applied.skipped;
      }
    }
    const shouldInjectCodexInstructions = cfg.profile === 'codex' && req.method === 'POST'
      && String(req.url || '').split('?')[0] === '/v1/responses' && !cfg.rewriteBody
      && parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)
      && (!Object.hasOwn(parsedBody, 'instructions') || parsedBody.instructions === '');
    if (shouldInjectCodexInstructions) parsedBody.instructions = "You are Codex, based on GPT-5. You are running as a coding agent in the Codex CLI on a user's computer.";
    const contextHintInjected = parsedBody && typeof parsedBody === 'object' && injectContextHint(parsedBody, cfg, req.url);
    if (shouldInjectCodexInstructions || contextHintInjected) {
      bodyBuf = Buffer.from(JSON.stringify(parsedBody), 'utf8');
      headers['content-type'] = 'application/json';
      delete headers['content-encoding'];
      headers['content-length'] = String(bodyBuf.length);
    }
    if (res.destroyed) { notForwarded(); return; }
    const isStream = !!(parsedBody && parsedBody.stream);
    let streamCompatibilityUpgrade = false;
    // 所有 profile/请求体改写完成后，这才是实际发往上游的模型；仅作响应缺失时的后备。
    const upstreamModelId = parsedBody && typeof parsedBody.model === 'string' && parsedBody.model ? parsedBody.model : null;
    mappedModelId = upstreamModelId && upstreamModelId !== requestedModelId ? upstreamModelId : null;
    record.profile = cfg.profile;
    record.userAgent = headers['user-agent'];
    record.stream = isStream || streamCompatibilityUpgrade;

    telemetryIdPromise = telemetry.begin({
      startedAt,
      providerId: cfg.id,
      modelId: telemetrySafeModel(requestedModelId),
      requestedModelId,
      method: req.method,
      endpoint: String(req.url || '').split('?')[0],
      inboundProtocol: 'http/' + req.httpVersion,
      requestedStream: !!parsedBody?.stream,
      ...(record.compacted !== undefined ? { compacted: true } : {}),
      ...(record.trimmed !== undefined ? { trimmed: record.trimmed === true } : {}),
    }).catch(() => null);
    upstreamAttemptStarted = true;
    stats.forwardingAttempts++;
    let upstreamRes = await passthroughRequest(req, target, headers, bodyBuf, isStream ? 600000 : 0, cfg, abortController.signal);
    const upstreamProtocol = telemetryProtocolFor(target, cfg);
    let responseContentType = String(upstreamRes.headers['content-type'] || '');
    const failoverStatuses = new Set([401, 402, 403, 429]);
    if (failoverStatuses.has(upstreamRes.statusCode) && !isContinuationRequest(parsedBody, req.url)
      && cfg.apiKeys.length > 1 && typeof parsedBody?.model === 'string') {
      const attempted = new Set(cfg.tokenId ? [cfg.tokenId] : []);
      const failovers = [];
      while (failoverStatuses.has(upstreamRes.statusCode)) {
        const nextKey = await alternateKeyForRequest(cfg, parsedBody.model, attempted);
        if (!nextKey) break;
        const failed = {
          statusCode: upstreamRes.statusCode,
          headers: { ...(upstreamRes.headers || {}) },
          transport: upstreamRes.transport,
          body: null,
        };
        try { failed.body = await bufferErrorResponse(upstreamRes); } catch (_) { break; }
        attempted.add(nextKey.id);
        cfg.token = nextKey.value;
        cfg.tokenId = nextKey.id;
        headers = buildUpstreamHeaders(req, profile, cfg);
        headers['content-type'] = 'application/json';
        delete headers['content-encoding'];
        if (bodyBuf) headers['content-length'] = String(bodyBuf.length);
        failovers.push({ from: failed.statusCode, keyId: nextKey.id });
        try {
          upstreamRes = await passthroughRequest(req, target, headers, bodyBuf, isStream ? 600000 : 0, cfg, abortController.signal);
        } catch (_) {
          upstreamRes = syntheticBodyResponse(failed, failed.body || Buffer.from('{}'), { ...(failed.headers || {}), 'content-length': String((failed.body || Buffer.from('{}')).length) });
          upstreamRes.statusCode = failed.statusCode;
          break;
        }
        responseContentType = String(upstreamRes.headers['content-type'] || '');
      }
      if (failovers.length) record.keyFailovers = failovers;
    }
    if (upstreamRes.statusCode === 400 && !isStream && parsedBody && typeof parsedBody === 'object'
      && /(^|\/)responses\/?$/.test(String(req.url || '').split('?')[0])) {
      const originalHeaders = { ...(upstreamRes.headers || {}) };
      try {
        const originalBody = await bufferErrorResponse(upstreamRes);
        if (streamRequired(originalBody)) {
          const retryBody = Buffer.from(JSON.stringify({ ...parsedBody, stream: true }), 'utf8');
          const retryHeaders = buildUpstreamHeaders(req, profile, cfg);
          retryHeaders['content-type'] = 'application/json';
          retryHeaders.accept = 'text/event-stream';
          delete retryHeaders['content-encoding'];
          retryHeaders['content-length'] = String(retryBody.length);
          const retry = await passthroughRequest(req, target, retryHeaders, retryBody, 600000, cfg, abortController.signal);
          responseContentType = String(retry.headers['content-type'] || '');
          if (retry.statusCode >= 200 && retry.statusCode < 300 && responseContentType.includes('text/event-stream')) {
            const aggregated = await aggregateResponsesSse(retry);
            const jsonHeaders = { ...(retry.headers || {}), 'content-type': 'application/json; charset=utf-8', 'content-length': String(aggregated.length) };
            delete jsonHeaders['transfer-encoding'];
            delete jsonHeaders['content-encoding'];
            upstreamRes = syntheticBodyResponse(retry, aggregated, jsonHeaders);
            streamCompatibilityUpgrade = true;
          } else if (retry.statusCode >= 400) {
            const retryErrorBody = await bufferErrorResponse(retry);
            upstreamRes = syntheticBodyResponse(retry, retryErrorBody, { ...(retry.headers || {}), 'content-length': String(retryErrorBody.length) });
          } else {
            const retryJson = await bufferErrorResponse(retry, 8 * 1024 * 1024);
            upstreamRes = syntheticBodyResponse(retry, retryJson, { ...(retry.headers || {}), 'content-length': String(retryJson.length) });
          }
          responseContentType = String(upstreamRes.headers['content-type'] || '');
        } else {
          upstreamRes = syntheticBodyResponse(upstreamRes, originalBody, { ...originalHeaders, 'content-length': String(originalBody.length) });
        }
      } catch (_) {
        const fallback = Buffer.from(JSON.stringify({ error: { code: 'stream_required', message: '上游只接受流式请求，自动流式兼容失败' } }), 'utf8');
        upstreamRes = syntheticBodyResponse({ statusCode: 502, transport: null }, fallback, { 'content-type': 'application/json; charset=utf-8', 'content-length': String(fallback.length) });
        upstreamRes.statusCode = 502;
        responseContentType = 'application/json; charset=utf-8';
      }
    }
    for (const name of ['x-litellm-upstream-model', 'x-litellm-response-model', 'x-upstream-model', 'x-model']) {
      const value = upstreamRes.headers[name];
      if (typeof value === 'string' && value.trim()) { headerResponseModelId = value.trim(); break; }
    }
    const upstreamHeadersMs = monotonicElapsedMs(monotonicStartedAt);
    let firstBodyByteMs = null;
    let firstContentMs = null;
    const telemetryObserver = createTelemetryObserver(upstreamProtocol, upstreamRes.headers, {}, () => {
      if (firstContentMs === null) firstContentMs = monotonicElapsedMs(monotonicStartedAt);
    });
    record.upstreamStatus = upstreamRes.statusCode;
    stats.lastUpstreamStatus = upstreamRes.statusCode;

    if (upstreamRes.statusCode >= 400) {
      stats.upstreamErrors++;
      if (upstreamRes.statusCode >= 500) {
        stats.lastError = {
          at: new Date().toISOString(),
          message: `上游服务端错误（${upstreamRes.statusCode}），请稍后重试`,
        };
      }
    } else {
      if (parsedBody && typeof parsedBody.model === 'string') {
        await loadCompactionData();
        await rememberSessionModel(sessionIdForModelRegistration(req.headers), cfg.id, parsedBody.model);
      }
    }

    stats.lastStatus = upstreamRes.statusCode;

    res.statusCode = upstreamRes.statusCode;
    for (const [k, v] of Object.entries(upstreamRes.headers)) {
      const lower = k.toLowerCase();
      if (['transfer-encoding', 'connection', 'keep-alive', 'content-length'].indexOf(lower) >= 0) continue;
      try { res.setHeader(k, v); } catch (e) {}
    }
    if (!res.getHeader('content-type')) res.setHeader('content-type', 'application/json');

    // 流式必须立即 flush，禁用 Nagle 与缓冲，否则前端第一字节很晚
    if (res.socket) res.socket.setNoDelay(true);
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    res.on('drain', () => {
      try { upstreamRes.resume(); } catch (e) {}
    });
    let responseText = '';
    const capture = req.url.split('?')[0] === '/v1/responses' && upstreamRes.statusCode < 400;
    const isSse = String(upstreamRes.headers['content-type'] || '').includes('text/event-stream');
    const decoder = new (require('string_decoder').StringDecoder)('utf8');
    upstreamRes.on('data', (chunk) => {
      if (firstBodyByteMs === null) firstBodyByteMs = monotonicElapsedMs(monotonicStartedAt);
      telemetryObserver.push(chunk);
      if (capture && responseText.length < 1024 * 1024) {
        responseText += decoder.write(chunk);
        if (isSse) {
          const lines = responseText.split('\n');
          responseText = lines.pop();
          for (const line of lines) if (line.startsWith('data:')) {
            try { rememberResponse(cfg, JSON.parse(line.slice(5)).response?.id); } catch (_) {}
          }
        }
      }
      try {
        if (!res.write(chunk)) upstreamRes.pause();
      } catch (e) { /* client gone */ }
    });
    upstreamRes.on('end', () => {
      if (capture && !isSse) {
        try { rememberResponse(cfg, JSON.parse(responseText + decoder.end()).id); } catch (_) {}
      }
      const transportComplete = upstreamRes.complete === true;
      const parsedTelemetry = telemetryObserver.finish(transportComplete);
      const protocolComplete = parsedTelemetry.protocolComplete !== false;
      const streamComplete = !telemetryObserver.requiresProtocolCompletion || parsedTelemetry.protocolComplete === true;
      const complete = upstreamRes.statusCode < 400 && transportComplete && protocolComplete && streamComplete;
      const aborted = abortController.signal.aborted || res.destroyed;
      // 成功率只描述请求是否得到有效传输回复；协议终事件和可见内容不再错误拉低正常 200 回复的成功率。
      const outcome = classifyResponseOutcome({
        statusCode: upstreamRes.statusCode,
        transportComplete,
        aborted,
        hasVisibleContent: telemetryObserver.hasVisibleContent,
        protocolComplete,
        requiresProtocolCompletion: telemetryObserver.requiresProtocolCompletion,
      });
      record.outcome = outcome;
      stats.forwardingOutcomes++;
      if (outcome === 'success') stats.forwarded++;
      else if (outcome === 'aborted') stats.upstreamAborted++;
      else if (outcome === 'incomplete') stats.upstreamIncomplete++;
      finishTelemetry({
        outcome,
        upstreamStatus: upstreamRes.statusCode,
        localErrorKind: upstreamRes.statusCode >= 400 ? 'upstream_error' : null,
        upstreamProtocol,
        responseContentType,
        responseModelId: parsedTelemetry.responseModelId,
        stream: isSse,
        headersMs: upstreamHeadersMs,
        firstBodyByteMs,
        firstContentMs,
        usage: complete ? parsedTelemetry.usage : UNKNOWN_TELEMETRY_USAGE,
        complete,
        transport: upstreamRes.transport,
      });
      record.ms = Date.now() - startedAt;
      pushRecent(record);
      try { res.end(); } catch (e) {}
    });
    upstreamRes.on('error', (e) => {
      record.error = 'stream error: ' + e.message;
      stats.lastError = { at: new Date().toISOString(), message: toChineseError(e) };
      const outcome = upstreamRes.statusCode >= 400 ? 'failed' : abortController.signal.aborted ? 'aborted' : 'incomplete';
      record.outcome = outcome;
      stats.forwardingOutcomes++;
      if (outcome === 'aborted') stats.upstreamAborted++;
      else if (outcome === 'incomplete') stats.upstreamIncomplete++;
      finishTelemetry({
        outcome,
        upstreamStatus: upstreamRes.statusCode,
        localErrorKind: abortController.signal.aborted ? 'client_disconnect' : 'network',
        upstreamProtocol,
        responseContentType,
        stream: isSse,
        headersMs: upstreamHeadersMs,
        firstBodyByteMs,
        firstContentMs,
        complete: false,
        transport: upstreamRes.transport,
      });
      pushRecent(record);
      try { res.destroy(e); } catch (x) {}
    });
    upstreamRes.on('close', () => {
      if (!upstreamRes.complete && !telemetryFinalized) {
        const aborted = abortController.signal.aborted || res.destroyed;
        const outcome = upstreamRes.statusCode >= 400 ? 'failed' : aborted ? 'aborted' : 'incomplete';
        record.outcome = outcome;
        stats.forwardingOutcomes++;
        if (outcome === 'aborted') stats.upstreamAborted++;
        else if (outcome === 'incomplete') stats.upstreamIncomplete++;
        finishTelemetry({
          outcome,
          upstreamStatus: upstreamRes.statusCode,
          localErrorKind: aborted ? 'client_disconnect' : 'network',
          upstreamProtocol,
          responseContentType,
          stream: isSse,
          headersMs: upstreamHeadersMs,
          firstBodyByteMs,
          firstContentMs,
          complete: false,
          transport: upstreamRes.transport,
        });
        try { upstreamRes.destroy(); } catch (e) {}
      }
    });
    res.on('close', () => {
      abortUpstream();
      if (!upstreamRes.complete) {
        try { upstreamRes.destroy(); } catch (e) {}
      }
    });
  } catch (e) {
    if (abortController.signal.aborted) {
      if (!upstreamAttemptStarted) notForwarded();
      else { stats.forwardingOutcomes++; stats.upstreamAborted++; }
      record.outcome = 'aborted';
      finishTelemetry({
        outcome: 'aborted',
        localErrorKind: 'client_disconnect',
        upstreamProtocol: telemetryProtocolFor(target, cfg),
        stream: !!record.stream,
        complete: false,
      });
      record.aborted = '客户端已断开，已取消上游请求';
      record.ms = Date.now() - startedAt;
      pushRecent(record);
      return;
    }
    if (!upstreamAttemptStarted) notForwarded();
    else { stats.forwardingOutcomes++; stats.upstreamErrors++; }
    record.outcome = 'failed';
    finishTelemetry({
      outcome: 'failed',
      localErrorKind: telemetryLocalErrorKind(e),
      upstreamProtocol: telemetryProtocolFor(target, cfg),
      stream: !!record.stream,
      complete: false,
    });
    if (!upstreamAttemptStarted) stats.clientErrors++;
    stats.lastError = { at: new Date().toISOString(), message: toChineseError(e) };
    record.error = String(e && e.message || e);
    record.ms = Date.now() - startedAt;
    pushRecent(record);
    if (!res.headersSent) {
      res.statusCode = e.statusCode || 502;
      res.setHeader('content-type', 'application/json');
      void recordRuntimeLog('proxy-error', e);
      res.end(JSON.stringify({ error: { message: toChineseError(e), type: 'spoof_proxy' } }));
    } else {
      try { res.destroy(); } catch (x) {}
    }
  }
}

function listenOnce(port, host) {
  return new Promise((resolve, reject) => {
    const s = http.createServer();
    const onError = (e) => { s.removeListener('listening', onListening); reject(e); };
    const onListening = () => {
      s.removeListener('error', onError);
      s.close(() => resolve(port));
    };
    s.once('error', onError);
    s.once('listening', onListening);
    s.listen(port, host);
  });
}

async function findFreePort(preferred, maxTries) {
  const host = config.host || '127.0.0.1';
  const start = Number(preferred) > 0 ? Number(preferred) : 8788;
  if (!Number.isInteger(start) || start < 1 || start > 65535) {
    throw new Error('端口必须是 1 到 65535 之间的整数');
  }
  const tries = maxTries > 0 ? maxTries : 20;
  for (let i = 0; i < tries; i++) {
    const candidate = start + i;
    if (candidate > 65535) break;
    try {
      await listenOnce(candidate, host);
      return candidate;
    } catch (e) {
      if (e && (e.code === 'EADDRINUSE' || e.code === 'EACCES')) continue;
      throw e;
    }
  }
  throw new Error('在 ' + start + ' 到 ' + (start + tries - 1) + ' 范围内没有可用端口');
}

async function startServer(port) {
  if (server && listeningPort) {
    return { port: listeningPort, already: true };
  }
  if (startPromise) {
    return startPromise;
  }
  startPromise = (async () => {
  if (!configured()) {
    throw new Error('尚未配置上游地址');
  }
  const chosenPort = Number(port || config.port);
  if (!Number.isInteger(chosenPort) || chosenPort < 1 || chosenPort > 65535) throw new Error('端口必须是 1 到 65535 之间的整数');
  return new Promise((resolve, reject) => {
    const s = http.createServer((req, res) => {
      handle(req, res).catch((e) => {
        try { res.statusCode = 500; res.end('代理内部错误，请重试'); } catch (x) {}
      });
    });
    s.keepAliveTimeout = 65000;
    s.headersTimeout = 66000;
    s.requestTimeout = REQUEST_TIMEOUT;
    s.on('clientError', (err, socket) => {
      try { socket.destroy(); } catch (e) {}
    });
    s.on('error', (e) => {
      server = null;
      listeningPort = null;
      stats.startedAt = null;
      stats.lastError = { at: new Date().toISOString(), message: '服务监听异常：' + toChineseError(e) };
      void recordRuntimeLog('server-error', e);
      reject(e);
    });
    s.listen(chosenPort, config.host || '127.0.0.1', () => {
      server = s;
      listeningPort = chosenPort;
      config.port = chosenPort;
      stats.startedAt = new Date().toISOString();
      publishStatus();
      resolve({ port: chosenPort, already: false });
    });
  });
  })().finally(() => { startPromise = null; });
  return startPromise;
}

function stopServer() {
  return new Promise((resolve) => {
    if (!server) {
      listeningPort = null;
      stats.startedAt = null;
      publishStatus();
      return resolve({ stopped: true, wasRunning: false });
    }
    const s = server;
    server = null;
    listeningPort = null;
    stats.startedAt = null;
    publishStatus();
    try {
      const fallback = setTimeout(() => resolve({ stopped: true, wasRunning: true }), 2000);
      s.close(() => { clearTimeout(fallback); resolve({ stopped: true, wasRunning: true }); });
      if (typeof s.closeAllConnections === 'function') s.closeAllConnections();
      if (typeof s.closeIdleConnections === 'function') s.closeIdleConnections();
    } catch (e) {
      resolve({ stopped: true, wasRunning: true });
    }
  });
}

const PROVIDER_PORT = 8788;

function displayHost() {
  const h = config.host || '127.0.0.1';
  if (h === '0.0.0.0' || h === '::') return '127.0.0.1';
  return h.includes(':') && !h.startsWith('[') ? '[' + h + ']' : h;
}

function providerNote() {
  if (!listeningPort || listeningPort === PROVIDER_PORT) return null;
  return `反代实际监听 ${listeningPort}，请到「设置 → AI 供应商」把「伪装反代」的地址改为 http://${displayHost()}:${listeningPort}/v1`;
}

function providerCredential() {
  const key = config.providerApiKey || null;
  return {
    key,
    hint: key
      ? '点「复制 Key」，粘贴到「设置 → AI 供应商 → 伪装反代」的 API Key 栏并保存'
      : null,
  };
}

function publicConfig() {
  const output = providers.redactConfig(config);
  // 仅本地管理 UI 返回解密后的供应商密钥；其他配置秘密仍保留掩码。
  for (let i = 0; i < output.providers.length; i++) {
    output.providers[i].apiKeys = (config.providers[i]?.apiKeys || []).map((key) => ({ id: key.id, value: key.value }));
  }
  return output;
}

let togglePromise = null;
const probePlans = new Map();
const probeRuns = new Map();
const PROBE_TTL = 5 * 60 * 1000;

function safeProbeTarget(target) {
  if (!(target instanceof URL)) throw new TypeError('invalid_probe_target');
  return { targetHost: target.host, endpointPath: target.pathname };
}
const PROBE_ID = /^[a-z][a-z0-9-]{0,63}$/;

function probeModule() {
  try { return require('./probe'); } catch (_) { throw new Error('探测模块不可用'); }
}

function probeConfigFingerprint(cfg, key) {
  const relevant = {
    id: cfg.id,
    upstream: cfg.upstream,
    proxy: cfg.proxy,
    profile: cfg.profile,
    extraHeaders: cfg.extraHeaders,
    tokenMode: cfg.tokenMode,
    stripStainless: cfg.stripStainless,
    rewriteBody: cfg.rewriteBody,
    apiType: cfg.apiType,
    apiKeys: (cfg.apiKeys || []).map((item) => ({ id: item.id, value: item.value })),
    keyId: key.id,
    keyValue: key.value,
  };
  return crypto.createHash('sha256').update(JSON.stringify(relevant)).digest('hex');
}

function pruneProbeState() {
  const now = Date.now();
  for (const [id, entry] of probePlans) if (entry.expiresAt <= now) probePlans.delete(id);
  for (const [id, entry] of probeRuns) if (entry.expiresAt <= now) probeRuns.delete(id);
}

function safeProbeInput(args, allowed, required) {
  if (!args || typeof args !== 'object' || Array.isArray(args)
    || Object.keys(args).some((key) => !allowed.includes(key))
    || required.some((key) => !Object.prototype.hasOwnProperty.call(args, key))) return false;
  return true;
}

async function makeProbeRequest(plan, cfg, key, profile, signal, expiresAt, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('探测请求无效');
  const path = input.path;
  const method = input && input.method;
  const chatPath = '/v1/chat/completions';
  const responsePath = '/v1/responses';
  const allowedPath = plan.apiType === 'responses' ? responsePath : chatPath;
  const isConnectivity = method === 'GET' && path === '/v1/models';
  if (!((isConnectivity && plan.items.includes('connectivity'))
    || (method === 'POST' && path === allowedPath))) throw new Error('探测请求无效');
  const requestCfg = { ...cfg, token: key.value, apiKeys: [key] };
  const safeHeaders = {};
  if (input.headers && typeof input.headers === 'object' && !Array.isArray(input.headers)) {
    for (const name of ['accept', 'content-type']) {
      const value = input.headers[name];
      if (typeof value === 'string' && !/[\r\n]/.test(value)) safeHeaders[name] = value;
    }
  }
  const headers = buildUpstreamHeaders({ headers: safeHeaders }, profile, requestCfg);
  delete headers['proxy-authorization'];
  let bodyBuf = null;
  if (!isConnectivity) {
    let body = input.body;
    if (Buffer.isBuffer(body)) body = body.toString('utf8');
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (_) { throw new Error('探测请求无效'); }
    }
    if (!body || typeof body !== 'object' || Array.isArray(body) || body.model !== plan.model) throw new Error('探测请求无效');
    if (requestCfg.rewriteBody) body = profile.rewrite(body, allowedPath);
    bodyBuf = Buffer.from(JSON.stringify(body), 'utf8');
    headers['content-type'] = 'application/json';
    headers['content-length'] = String(bodyBuf.length);
  }
  let target;
  try { target = buildTargetUrl(isConnectivity ? '/v1/models' : allowedPath, requestCfg); }
  catch (_) { throw new Error('探测请求无效'); }
  const timeoutMs = Number.isFinite(input.timeoutMs) ? Math.max(1, Math.min(input.timeoutMs, expiresAt - Date.now())) : expiresAt - Date.now();
  if (timeoutMs <= 0 || signal.aborted || !input.signal || typeof input.signal.addEventListener !== 'function') throw new Error('探测已取消或过期');
  const requestController = new AbortController();
  const abortRequest = () => requestController.abort();
  signal.addEventListener('abort', abortRequest, { once: true });
  input.signal.addEventListener('abort', abortRequest, { once: true });
  if (signal.aborted || input.signal.aborted) requestController.abort();
  return sendRequest(target, method, headers, bodyBuf, requestCfg, timeoutMs, requestController.signal, true).then((response) => {
    if (requestController.signal.aborted) response.destroy(new Error('探测请求已取消'));
    else requestController.signal.addEventListener('abort', () => response.destroy(new Error('探测请求已取消')), { once: true });
    response.once('close', () => {
      signal.removeEventListener('abort', abortRequest);
      input.signal.removeEventListener('abort', abortRequest);
    });
    return response;
  }).catch((error) => {
    signal.removeEventListener('abort', abortRequest);
    input.signal.removeEventListener('abort', abortRequest);
    throw error;
  });
}

const handlers = {
  'ui.toggle': async () => {
    if (togglePromise) return togglePromise;
    togglePromise = (async () => {
      await configLoad();
      if (startPromise) await startPromise;
      if (server) {
        await handlers['tools.stop']();
        return { running: false, message: '反代已停止' };
      }
      const result = await handlers['tools.start']({});
      return { running: true, port: result.port, message: '反代已启动，端口 ' + result.port };
    })().finally(() => { togglePromise = null; });
    return togglePromise;
  },
  'hooks.compactionRunFinished': async (payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { logs: ['压缩观测：忽略无效 run.finished 事件'] };
    await updateCompactionState(payload, false);
    return { logs: ['压缩观测：已记录会话轮数；自动执行由活跃浮层在确认后触发'] };
  },
  'hooks.compactionConfirmed': async (payload) => {
    if (!payload || payload.compacted !== true) return { logs: ['压缩观测：事件未提供 compacted=true，未标记成功'] };
    await updateCompactionState(payload, true);
    return { logs: ['压缩观测：已收到 agent.compaction 的 compacted=true 确认'] };
  },
  'hooks.boot': async (payload = {}) => {
    try {
      const sessionId = typeof payload?.sessionId === 'string' && payload.sessionId.length > 0 && payload.sessionId.length <= 256 ? payload.sessionId : null;
      if (sessionId) overlaySessionId = sessionId;
      shuttingDown = false;
      recoveryTimer = null;
      await loadRuntimeLogs();
      const last = runtimeLogs.at(-1);
      if (last?.event === 'process-started' && last.pid && last.pid !== process.pid) {
        await recordRuntimeLog('unexpected-exit', '上次插件进程未记录正常退出，可能被系统或宿主强制终止', { pid: last.pid });
      } else if (last?.event === 'plugin-stopping' && last.pid === process.pid) {
        await recordRuntimeLog('plugin-resumed', '插件重新启用', { pid: process.pid });
      }
      if (!last || last.pid !== process.pid) await recordRuntimeLog('process-started', '插件运行进程启动', { pid: process.pid });
      const r = await ensureAutoStart();
      scheduleHostModelSync(1200);
      const overlay = await restoreOverlay();
      if (sessionId) publishStatus();
      return { ok: true, ...r, overlay };
    } catch (e) {
      void recordRuntimeLog('boot-error', e);
      return { ok: false, note: toChineseError(e) };
    }
  },
  'hooks.stop': async () => {
    overlayActive = false;
    shuttingDown = true;
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
    if (startPromise) await startPromise.catch(() => {});
    await recordRuntimeLog('plugin-stopping', '插件正在停用或卸载', { pid: process.pid });
    const result = await stopServer();
    await telemetry.flush().catch(() => {});
    return result;
  },
  'tools.start': async (args) => {
    await configLoad();
    shuttingDown = false;
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
    manuallyStopped = false;
    if (args.profile) {
      if (!PROFILES[args.profile]) throw new Error('客户端档位无效');
      const p = config.providers.find((p) => p.id === config.defaultProviderId);
      if (p) p.profile = args.profile;
    }
    if (args.port !== undefined && args.port !== null && args.port !== '') {
      const p = Number(args.port);
      if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error('端口必须是 1 到 65535 之间的整数');
      if (server && p !== config.port) await stopServer();
      config.port = p;
    }
    if (!configured()) throw new Error('请先填写供应商上游地址并保存配置');
    await cfgSave();
    const r = await startServer(config.port);
    scheduleHostModelSync(300);
    return { ok: true, port: r.port, localBaseUrl: `http://${displayHost()}:${r.port}/v1`, already: r.already, note: providerNote() };
  },
  'tools.stop': async () => {
    manuallyStopped = true;
    if (startPromise) await startPromise.catch(() => {});
    const r = await stopServer();
    return { ok: true, ...r };
  },
  'tools.status': async () => {
    await configLoad();
    return {
      running: !!server,
      port: listeningPort,
      localBaseUrl: listeningPort ? `http://${displayHost()}:${listeningPort}/v1` : null,
      note: providerNote(),
      credential: { key: config.providerApiKey ? '****' : null },
      defaultProviderId: config.defaultProviderId,
      hostModelSync: { ...hostModelSyncState },
      stats: Object.assign(statsForDisplay(), { runtimeLogs: runtimeLogs.slice(-10).reverse(), recent: stats.recent.slice(0, 10) }),
      telemetry: await telemetry.summary(),
      config: publicConfig(),
    };
  },
  'tools.config': async (args) => {
    await configLoad();
    const next = JSON.parse(JSON.stringify(config));
    let removedProviderIds = [];
    const keys = ['port', 'host', 'autoStart', 'authEnabled', 'authMode', 'authToken', 'authUser', 'authPass', 'authHeader', 'providerApiKey', 'defaultProviderId', 'compactEnabled', 'nativeCompactInterval', 'compactMaxTurns', 'compactKeepTail', 'compactHandoff', 'toolOutputTrim', 'toolOutputTrimChars', 'toolOutputKeepRecent', 'contextHint', 'contextHintInterval'];
    for (const key of keys) {
      if (args[key] === undefined || args[key] === null) continue;
      if (['authToken', 'authPass', 'providerApiKey'].includes(key) && args[key] === '****') continue;
      next[key] = args[key];
    }
    next.port = Number(next.port);
    if (!Number.isInteger(next.port) || next.port < 1 || next.port > 65535) throw new Error('端口必须是 1 到 65535 之间的整数');
    for (const key of ['autoStart', 'authEnabled']) if (typeof next[key] !== 'boolean') throw new Error(key + '必须为布尔值');
    for (const key of ['host', 'authToken', 'authUser', 'authPass', 'authHeader', 'providerApiKey']) {
      if (typeof next[key] !== 'string' || /[\r\n]/.test(next[key])) throw new Error(key + '无效');
    }
    if (!next.host || !['bearer', 'basic', 'header'].includes(next.authMode)) throw new Error('监听地址或鉴权方式无效');
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(next.authHeader)) throw new Error('鉴权头名称无效');
    if (args.providers !== undefined) {
      next.providers = providers.normalizeProviders(args.providers, config.providers, Object.keys(PROFILES));
      const remaining = new Set(next.providers.map((provider) => provider.id));
      removedProviderIds = config.providers.filter((provider) => !remaining.has(provider.id)).map((provider) => provider.id);
    } else if ([...providers.FIELDS, 'token'].some((key) => key in args)) {
      const p = next.providers.find((p) => p.id === next.defaultProviderId);
      if (!p) throw new Error('请先添加供应商');
      for (const key of providers.FIELDS) if (args[key] !== undefined) p[key] = args[key];
      if (args.token !== undefined && args.token !== '****') p.apiKeys = args.token ? [{ id: 'key-1', value: args.token }] : [];
      next.providers = providers.normalizeProviders(next.providers, config.providers, Object.keys(PROFILES));
    }
    if (next.providers.length && !next.providers.some((p) => p.id === next.defaultProviderId)) throw new Error('默认供应商不存在');
    if (!next.providers.length) next.defaultProviderId = '';
    if (next.authEnabled && !(next.authMode === 'basic' ? next.authUser && next.authPass : next.authToken)) throw new Error('启用鉴权需要填写凭据');
    if (typeof next.compactEnabled !== 'boolean') throw new Error('compactEnabled 必须为布尔值');
    if (!Number.isInteger(next.nativeCompactInterval) || next.nativeCompactInterval < 1 || next.nativeCompactInterval > 1000) throw new Error('原生压缩轮数阈值必须是 1 到 1000 的整数');
    next.compactMaxTurns = Number(next.compactMaxTurns);
    next.compactKeepTail = Number(next.compactKeepTail);
    if (!Number.isInteger(next.compactMaxTurns) || next.compactMaxTurns < 11 || next.compactMaxTurns > 99) throw new Error('压缩触发条数必须是 11 到 99 的整数');
    if (!Number.isInteger(next.compactKeepTail) || next.compactKeepTail < 6 || next.compactKeepTail >= next.compactMaxTurns) throw new Error('压缩保留条数必须是 6 到触发条数减 1 之间的整数');
    if (typeof next.compactHandoff !== 'string' || next.compactHandoff.length > 8192) throw new Error('重要事实最多 8192 字符');
    if (typeof next.contextHint !== 'boolean') throw new Error('contextHint 必须为布尔值');
    next.contextHintInterval = Number(next.contextHintInterval);
    if (!Number.isInteger(next.contextHintInterval) || next.contextHintInterval < 3 || next.contextHintInterval > 100) throw new Error('总结间隔必须是 3 到 100 的整数');
    if (typeof next.toolOutputTrim !== 'boolean') throw new Error('toolOutputTrim 必须为布尔值');
    next.toolOutputTrimChars = Number(next.toolOutputTrimChars);
    next.toolOutputKeepRecent = Number(next.toolOutputKeepRecent);
    if (!Number.isInteger(next.toolOutputTrimChars) || next.toolOutputTrimChars < 2000 || next.toolOutputTrimChars > 60000) throw new Error('工具输出截断阈值必须是 2000 到 60000 的整数');
    if (!Number.isInteger(next.toolOutputKeepRecent) || next.toolOutputKeepRecent < 0 || next.toolOutputKeepRecent > 40) throw new Error('最近豁免条数必须是 0 到 40 的整数');
    const restart = next.port !== config.port || next.host !== config.host;
    const resume = next.autoStart && !config.autoStart;
    const saveConfig = async () => { await cfgSave(next); config = next; };
    if (removedProviderIds.length) await siteAccounts.withProviderUpdate(next.providers.map((provider) => provider.id), saveConfig);
    else await saveConfig();
    publishCompactionStatus(compactionStatus.sessionId);
    if (resume) manuallyStopped = false;
    if (startPromise) await startPromise.catch(() => {});
    if (restart && server) {
      await stopServer();
      if (configured()) await startServer(config.port);
    }
    if (!configured() && server) await stopServer();
    scheduleHostModelSync(300);
    await ensureAutoStart();
    return { ok: true, running: !!server, port: listeningPort, localBaseUrl: listeningPort ? `http://${displayHost()}:${listeningPort}/v1` : null, config: publicConfig() };
  },
  'ui.getState': async (args = {}) => {
    await configLoad();
    try { await loadCompactionData(); }
    catch (error) {
      compactionStatus.state = 'state_error_disabled';
      compactionStatus.error = toChineseError(error).slice(0, 200);
    }
    const requestedSessionId = Object.hasOwn(args, 'sessionId')
      ? (typeof args.sessionId === 'string' && args.sessionId.length > 0 && args.sessionId.length <= 256 ? args.sessionId : null)
      : overlaySessionId || compactionStatus.sessionId;
    const requestedCompaction = compactionStatusFor(requestedSessionId);
    return {
      pluginVersion: PLUGIN_VERSION,
      running: !!server,
      port: listeningPort,
      localBaseUrl: listeningPort ? `http://${displayHost()}:${listeningPort}/v1` : null,
      note: providerNote(),
      credential: providerCredential(),
      hostModelSync: { ...hostModelSyncState },
      hostModels: [...(await loadHostSyncedModels())].sort(),
      overlayActive,
      sessionId: requestedSessionId,
      compaction: requestedCompaction,
      sessionModel: requestedCompaction.model,
      stats: Object.assign(statsForDisplay(), { runtimeLogs: runtimeLogs.slice(-10).reverse(), recent: stats.recent.slice(0, 20) }),
      telemetry: await telemetry.summary(),
      config: publicConfig(),
      profiles: Object.keys(PROFILES).map((k) => ({ id: k, label: PROFILES[k].label, userAgent: PROFILES[k].userAgent })),
    };
  },
  'overlay.message': async (args) => {
    const message = args.payload || args.message || args;
    if (message.type === 'ready') {
      overlayActive = true;
      publishStatus();
      return { ok: true };
    }
    if (message.type === 'closed') {
      overlayActive = false;
      publishStatus();
      return { ok: true };
    }
    return { ok: false };
  },
  'ui.overlay.toggle': async (args = {}) => {
    await configLoad();
    if (typeof args.sessionId === 'string' && args.sessionId.length > 0 && args.sessionId.length <= 256) overlaySessionId = args.sessionId;
    if (overlayActive) {
      try {
        await hostCall('host.overlay.close', { surface: 'runtime-panel' });
      } finally {
        overlayActive = false;
      }
      await overlayPrefSave(false).catch(() => {});
    } else {
      overlayActive = true;
      try {
        await hostCall('host.overlay.create', { surface: 'runtime-panel', visibilityPolicy: 'foreground' });
      } catch (error) {
        overlayActive = false;
        publishStatus();
        throw error;
      }
      await overlayPrefSave(true).catch(() => {});
    }
    publishStatus();
    return { ok: true, overlayActive };
  },
  'ui.site.settings': async () => {
    const raw = await siteCheckinSettingsStore.read();
    if (!raw) return { enabled: false, mode: 'daily', time: '09:00', lastAttemptDate: null };
    let settings;
    try { settings = JSON.parse(raw); } catch (_) { throw new Error('签到设置损坏，已保留原文件'); }
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)
      || typeof settings.enabled !== 'boolean' || !['daily', 'time'].includes(settings.mode)
      || !/^([01]\d|2[0-3]):[0-5]\d$/.test(settings.time)
      || (settings.lastAttemptDate !== null && typeof settings.lastAttemptDate !== 'string')) throw new Error('签到设置格式无效，已保留原文件');
    return { enabled: settings.enabled, mode: settings.mode, time: settings.time, lastAttemptDate: settings.lastAttemptDate };
  },
  'ui.site.settingsSave': async (args) => {
    if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length !== 1 || !args.settings || typeof args.settings !== 'object' || Array.isArray(args.settings)
      || Object.keys(args.settings).some((key) => !['enabled', 'mode', 'time', 'lastAttemptDate'].includes(key))) throw new Error('签到设置参数无效');
    const { enabled, mode, time, lastAttemptDate = null } = args.settings;
    if (typeof enabled !== 'boolean' || !['daily', 'time'].includes(mode)
      || typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
      || (lastAttemptDate !== null && (typeof lastAttemptDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(lastAttemptDate)))) throw new Error('签到设置值无效');
    const settings = { enabled, mode, time, lastAttemptDate };
    await siteCheckinSettingsStore.write(JSON.stringify(settings));
    return settings;
  },
  'ui.site.sites': async (args) => { await configLoad(); return siteAccounts.siteList(args || {}); },
  'ui.site.siteSave': async (args) => { await configLoad(); return siteAccounts.siteSave(args || {}); },
  'ui.site.siteDelete': async (args) => siteAccounts.siteRemove(args || {}),
  'ui.site.accounts': async (args) => { await configLoad(); return siteAccounts.accounts(args || {}); },
  'ui.site.accountSave': async (args) => { await configLoad(); return siteAccounts.save(args || {}); },
  'ui.site.accountDelete': async (args) => siteAccounts.remove(args || {}),
  'ui.site.login': async (args) => siteAccounts.login(args || {}),
  'ui.site.refresh': async (args) => siteAccounts.refresh(args || {}),
  'ui.site.claim': async (args) => siteAccounts.claim(args || {}),
  'ui.site.browserStatus': async (args) => siteAccounts.recordBrowserStatus(args || {}),
  'ui.site.browserIdentity': async (args) => siteAccounts.verifyBrowserIdentity(args || {}),
  'ui.site.browserCredential': async (args) => siteAccounts.browserCredential(args || {}),
  'ui.saveConfig': async (args) => handlers['tools.config'](args || {}),
  'ui.syncHostModels': async () => {
    await configLoad();
    if (!configured()) throw new Error('请先填写供应商上游地址并保存配置');
    const result = await syncHostProviderModels();
    return { ok: true, ...result };
  },
  'ui.start': async (args) => handlers['tools.start'](args || {}),
  'ui.stop': async () => handlers['tools.stop'](),
  'ui.compactionRun': async (args) => registerCompactionRun(args),
  'ui.telemetry.query': async (args) => {
    if (!args || typeof args !== 'object' || Array.isArray(args)
      || Object.keys(args).length !== 1 || !Object.hasOwn(args, 'days')
      || ![7, 15, 30].includes(args.days)) throw new Error('遥测查询参数无效');
    return telemetry.query({ days: args.days });
  },
  'ui.models': async (args) => {
    await configLoad();
    return modelCatalog.load(activeConfig(args.providerId), !!args.refresh);
  },
  'ui.probeModels': async (args) => {
    if (!safeProbeInput(args, ['providerId', 'refresh'], ['providerId'])
      || typeof args.providerId !== 'string' || !PROBE_ID.test(args.providerId)
      || (args.refresh !== undefined && typeof args.refresh !== 'boolean')) throw new Error('探测参数无效');
    await configLoad();
    let catalog;
    try { catalog = await modelCatalog.load(activeConfig(args.providerId), args.refresh === true); } catch (_) { throw new Error('模型列表读取失败，请检查供应商地址和密钥。'); }
    return {
      providerId: args.providerId,
      models: catalog.models.map((item) => item.id),
      partial: catalog.partial,
    };
  },
  'ui.probePlan': async (args) => {
    if (!safeProbeInput(args, ['providerId', 'model', 'apiType', 'items'], ['providerId', 'model', 'apiType', 'items'])
      || typeof args.providerId !== 'string' || !PROBE_ID.test(args.providerId)) throw new Error('探测计划参数无效');
    await configLoad();
    pruneProbeState();
    let cfg;
    try { cfg = activeConfig(args.providerId); } catch (_) { throw new Error('探测计划参数无效'); }
    const catalog = modelCatalog.cached(cfg);
    if (cfg.apiKeys.length > 1 && !catalog) throw new Error('请先读取模型列表，再准备检测。');
    if (catalog && !catalog.models.some((item) => item.id === args.model)) throw new Error('当前供应商没有提供所选模型，请重新读取模型列表。');
    let key;
    try {
      if (!(cfg.apiKeys || []).length) key = { id: 'anonymous', value: '' };
      else if (cfg.apiKeys.length === 1) key = cfg.apiKeys[0];
      else key = modelCatalog.chooseKeyFromCatalog(cfg, args.model, null, catalog);
    } catch (_) { throw new Error('所选模型没有可用密钥，请检查供应商密钥。'); }
    if (!key || typeof key.id !== 'string' || typeof key.value !== 'string') throw new Error('所选模型没有可用密钥，请检查供应商密钥。');
    let probe;
    let plan;
    try {
      probe = probeModule();
      plan = probe.createPlan(args);
    } catch (_) { throw new Error('探测计划参数无效'); }
    if (!plan || plan.providerId !== args.providerId || plan.model !== args.model
      || plan.apiType !== args.apiType || !Array.isArray(plan.items)
      || !Number.isInteger(plan.requestCount) || !Number.isInteger(plan.generationCount)) throw new Error('探测计划参数无效');
    let targetDetails;
    try {
      targetDetails = safeProbeTarget(buildTargetUrl(plan.apiType === 'chat' ? '/v1/chat/completions' : '/v1/responses', cfg));
    } catch (_) { throw new Error('探测计划参数无效'); }
    const planId = crypto.randomBytes(32).toString('hex');
    const expiresAt = Date.now() + PROBE_TTL;
    if (probePlans.size >= 128) probePlans.delete(probePlans.keys().next().value);
    probePlans.set(planId, { plan, providerId: cfg.id, keyId: key.id, fingerprint: probeConfigFingerprint(cfg, key), expiresAt });
    return {
      planId,
      expiresAt,
      summary: {
        providerId: cfg.id,
        providerName: cfg.name,
        model: plan.model,
        apiType: plan.apiType,
        items: plan.items,
        ...targetDetails,
        requestCount: plan.requestCount,
        generationCount: plan.generationCount,
      },
    };
  },
  'ui.probeRun': async (args) => {
    if (!safeProbeInput(args, ['planId', 'confirmed'], ['planId', 'confirmed'])
      || typeof args.planId !== 'string' || !/^[a-f0-9]{64}$/.test(args.planId) || args.confirmed !== true) throw new Error('探测确认无效');
    await configLoad();
    pruneProbeState();
    const entry = probePlans.get(args.planId);
    if (!entry) throw new Error('探测计划已失效，请重新规划');
    probePlans.delete(args.planId);
    if (entry.expiresAt <= Date.now()) throw new Error('探测计划已失效，请重新规划');
    let cfg;
    try { cfg = activeConfig(entry.providerId); } catch (_) { throw new Error('配置已变化，请重新规划'); }
    const key = cfg.apiKeys.length ? cfg.apiKeys.find((item) => item.id === entry.keyId) : entry.keyId === 'anonymous' ? { id: 'anonymous', value: '' } : null;
    if (!key || probeConfigFingerprint(cfg, key) !== entry.fingerprint) throw new Error('配置已变化，请重新规划');
    const profile = PROFILES[cfg.profile] || PROFILES.codex;
    const controller = new AbortController();
    const run = { controller, expiresAt: entry.expiresAt, cancelRequested: false };
    probeRuns.set(args.planId, run);
    const timeout = setTimeout(() => controller.abort(), Math.max(1, entry.expiresAt - Date.now()));
    try {
      const probe = probeModule();
      const outcome = await probe.runPlan(entry.plan, {
        signal: controller.signal,
        request: (input) => makeProbeRequest(entry.plan, cfg, key, profile, controller.signal, entry.expiresAt, input),
      });
      if (!outcome || !Array.isArray(outcome.results)) throw new Error('探测返回格式无效');
      if (run.cancelRequested) return { planId: args.planId, status: 'cancelled', cancelled: true, results: outcome.results };
      return { planId: args.planId, status: 'completed', cancelled: false, results: outcome.results };
    } catch (_) {
      if (run.cancelRequested) return { planId: args.planId, status: 'cancelled', cancelled: true, results: [] };
      throw new Error(controller.signal.aborted ? '探测已过期' : '探测执行失败');
    } finally { clearTimeout(timeout); probeRuns.delete(args.planId); }
  },
  'ui.probeCancel': async (args) => {
    if (!safeProbeInput(args, ['planId'], ['planId']) || typeof args.planId !== 'string' || !/^[a-f0-9]{64}$/.test(args.planId)) throw new Error('探测取消参数无效');
    const run = probeRuns.get(args.planId);
    if (!run) return { status: 'not_running', cancelled: false };
    if (run.controller.signal.aborted || run.cancelRequested) return { status: 'refused', cancelled: false };
    run.cancelRequested = true;
    run.controller.abort();
    return { status: 'cancelled', cancelled: true };
  },
  'ui.clearStats': async () => {
    for (const key of ['requests', 'forwardingAttempts', 'forwardingOutcomes', 'notForwardedRequests', 'forwarded', 'clientErrors', 'upstreamErrors', 'upstreamAborted', 'upstreamIncomplete', 'compacted', 'trimmed']) stats[key] = 0;
    stats.forwardingSuccessRate = null;
    stats.lastStatus = null;
    stats.lastUpstreamStatus = null;
    stats.recent.length = 0;
    stats.lastError = null;
    return { ok: true };
  },
};

const CALL_METHODS = ['tool.invoke', 'hook.invoke', 'ui.invoke'];

function handleHostRequest(id, method, params) {
  params = params || {};
  if (CALL_METHODS.indexOf(method) < 0) {
    return send({ jsonrpc: '2.0', id, error: { code: 'METHOD_UNKNOWN', message: method } });
  }
  if (typeof params.handler !== 'string') {
    return send({ jsonrpc: '2.0', id, error: { code: 'HANDLER_NOT_FOUND', message: 'handler 无效' } });
  }
  if ((params.handler.startsWith('ui.site.') || params.handler === 'ui.telemetry.query' || params.handler === 'ui.compactionRun') && method !== 'ui.invoke') {
    return send({ jsonrpc: '2.0', id, error: { code: 'FORBIDDEN', message: '该操作仅允许从插件页面发起' } });
  }
  const fn = handlers[params.handler];
  if (typeof fn !== 'function') {
    return send({ jsonrpc: '2.0', id, error: { code: 'HANDLER_NOT_FOUND', message: params.handler } });
  }
  Promise.resolve()
    .then(() => fn(params.args || {}))
    .then((result) => send({ jsonrpc: '2.0', id, result: result === undefined ? null : result }))
    .catch((e) => {
      void recordRuntimeLog('handler-error', e, { handler: params.handler });
      const original = String((e && e.message) || e);
      // 兼容既有 IPC 调用方对底层存储错误码文本的判断；运行状态和浮层不直接使用这些值。
      const legacyIpcError = /^(?:not found|write failed)$/.test(original)
        || original.startsWith('not a file:') || original === 'permission denied'
        || /OVERLAY_NOT_AUTHORIZED|OVERLAY_SYSTEM_PERMISSION_MISSING/.test(original);
      const protectedProviderError = e?.code === 'provider_has_accounts'
        ? { code: 'PROVIDER_HAS_ACCOUNTS', message: '该供应商仍被账号引用，无法删除' }
        : e?.code === 'provider_has_sites'
          ? { code: 'PROVIDER_HAS_SITES', message: '该供应商仍被站点引用，无法删除' }
          : null;
      send({
        jsonrpc: '2.0', id,
        error: protectedProviderError || { code: 'PLUGIN_ERROR', message: legacyIpcError ? original : toChineseError(e) },
      });
    });
}

process.on('uncaughtException', (e) => {
  try {
    send({ jsonrpc: '2.0', id: 'crash-' + Date.now(), error: { code: 'PLUGIN_UNCAUGHT', message: String((e && e.stack) || e) } });
  } catch (x) {}
});
process.on('unhandledRejection', (reason) => {
  try {
    send({ jsonrpc: '2.0', id: 'reject-' + Date.now(), error: { code: 'PLUGIN_UNHANDLED', message: String((reason && reason.message) || reason) } });
  } catch (x) {}
});

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch (e) { return; }
  try {
    if (msg.method && msg.id !== undefined) handleHostRequest(msg.id, msg.method, msg.params || {});
    else if (msg.id !== undefined && !msg.method) handleHostResponse(msg.id, msg);
  } catch (e) { /* 单条消息异常不影响后续 */ }
});
rl.on('close', () => {
  shuttingDown = true;
  clearTimeout(recoveryTimer);
  Promise.resolve()
    .then(() => stopServer())
    .catch(() => {})
    .then(() => process.exit(0));
});

ensureAutoStart().catch(reportStartupError).finally(scheduleRecovery);