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
const codexIdentity = require('./codex-identity');
const codexBody = require('./codex-body');
const turnGuard = require('./turn-guard');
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
    profile: provider.profile, codexVersion: provider.codexVersion, tokenMode: provider.tokenMode, apiKeys: provider.apiKeys,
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

function lastIncompleteReasonFor(parsedTelemetry, observer, transportComplete) {
  if (!transportComplete) return 'transport_incomplete';
  if (parsedTelemetry && parsedTelemetry.protocolComplete === false) {
    const trace = observer.trace || {};
    if (trace.oversizedEvents > 0) return 'event_oversized';
    if (trace.events === 0) return 'no_sse_events';
    return 'missing_terminal_event';
  }
  return 'incomplete';
}

let lastIncompleteLogAt = 0;
let lastIncompleteLogReason = '';
function recordIncompleteOutcome(info) {
  const reason = String(info.reason || 'incomplete');
  stats.incompleteReasons = stats.incompleteReasons || {};
  stats.incompleteReasons[reason] = (stats.incompleteReasons[reason] || 0) + 1;
  stats.lastIncomplete = {
    at: new Date().toISOString(),
    reason,
    url: String(info.url || '').split('?')[0],
    providerId: info.providerId || null,
    status: info.statusCode ?? null,
    contentType: info.contentType || null,
    stream: !!info.isSse,
    protocolComplete: info.protocolComplete === undefined ? null : info.protocolComplete,
    events: info.trace?.events ?? null,
    lastEventType: info.trace?.lastEventType ?? null,
    oversizedEvents: info.trace?.oversizedEvents ?? null,
  };
  // 限流写运行日志：同一原因 30 秒最多一条，避免刷爆 100 条环形日志
  const now = Date.now();
  if (reason !== lastIncompleteLogReason || now - lastIncompleteLogAt > 30000) {
    lastIncompleteLogReason = reason;
    lastIncompleteLogAt = now;
    void recordRuntimeLog('incomplete-outcome', 'outcome=incomplete reason=' + reason + ' ' +
      JSON.stringify({ url: stats.lastIncomplete.url, providerId: stats.lastIncomplete.providerId,
        status: stats.lastIncomplete.status, contentType: stats.lastIncomplete.contentType,
        events: stats.lastIncomplete.events, lastEventType: stats.lastIncomplete.lastEventType,
        oversizedEvents: stats.lastIncomplete.oversizedEvents, protocolComplete: stats.lastIncomplete.protocolComplete }));
  }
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
const { createTelemetry, normalizeModelId } = require('./telemetry');
const telemetry = createTelemetry({ store: telemetryStore });
void telemetry.load().catch(() => {});
const compactionStore = new ConfigStore(process.env.AICODE_DATA_DIR, hostCall, 'runtime-compaction.json');
let compactionData = { version: 1, sessions: {}, processedRuns: [], roundFloors: {} };
let compactionLoaded = false;
let compactionQueue = Promise.resolve();
const compactionStatus = { state: 'unverified_disabled', sessionId: null, rounds: 0, assistantCount: null, autoCompact: null, threshold: 90, lastConfirmedAt: null };
const compactionSnapshotInstanceId = crypto.randomUUID();
let compactionSnapshotSequence = 0;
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
      nativeCompact: provider.autoCompact,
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
  if (!model.nativeCompact) return '当前连接未开启自动压缩';
  if (!Number.isInteger(rounds) || rounds < 0) return '等待下一次完整请求统计助手消息';
  if (!Number.isInteger(threshold) || threshold < 1) return '压缩轮数阈值无效（需要正整数）';
  return null;
}

function sessionTurnStats(session) {
  const byKey = session?.turnStats?.byKey;
  if (!byKey || typeof byKey !== 'object' || Array.isArray(byKey)) return { current: null, items: [] };
  const items = Object.values(byKey).filter((item) => item && typeof item === 'object' && !Array.isArray(item));
  items.sort((a, b) => (Number(b.lastActiveAt) || 0) - (Number(a.lastActiveAt) || 0));
  const currentKey = typeof session.turnStats.currentKey === 'string' ? session.turnStats.currentKey : null;
  const current = currentKey && byKey[currentKey] ? byKey[currentKey] : items[0] || null;
  return { current, items: items.slice(0, 128) };
}

function eventActor(payload) {
  const scope = payload?.scope === 'subagent' ? 'subagent' : 'main';
  const name = typeof payload?.agentName === 'string' && payload.agentName.trim()
    ? payload.agentName.trim().slice(0, 120)
    : scope === 'main' ? 'main' : 'subagent';
  return { scope, agentName: name };
}

function statsKey(providerId, payload) {
  const actor = eventActor(payload);
  return JSON.stringify([providerId, actor.scope, actor.agentName]);
}

function turnStatsBucket(session, providerId, payload) {
  if (!session.turnStats || typeof session.turnStats !== 'object' || Array.isArray(session.turnStats)) session.turnStats = { byKey: {}, currentKey: null };
  if (!session.turnStats.byKey || typeof session.turnStats.byKey !== 'object' || Array.isArray(session.turnStats.byKey)) session.turnStats.byKey = {};
  const key = statsKey(providerId, payload);
  const actor = eventActor(payload);
  const existing = session.turnStats.byKey[key];
  const bucket = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {
    providerId, scope: actor.scope, agentName: actor.agentName, window: 0,
    turns: 0, successfulTurns: 0, failedTurns: 0, cancelledTurns: 0,
    modelRequests: 0, successfulRequests: 0, failedRequests: 0, cancelledRequests: 0,
    toolCalls: 0, successfulToolCalls: 0, failedToolCalls: 0, steps: 0, workItems: 0, totalTurns: 0, totalModelRequests: 0, totalToolCalls: 0, totalWorkItems: 0,
  };
  bucket.providerId = providerId;
  bucket.scope = actor.scope;
  bucket.agentName = actor.agentName;
  for (const field of ['window', 'turns', 'successfulTurns', 'failedTurns', 'cancelledTurns', 'modelRequests', 'successfulRequests', 'failedRequests', 'cancelledRequests', 'toolCalls', 'successfulToolCalls', 'failedToolCalls', 'steps', 'workItems', 'totalTurns', 'totalModelRequests', 'totalToolCalls', 'totalWorkItems']) {
    if (!Number.isFinite(bucket[field])) bucket[field] = 0;
  }
  bucket.lastActiveAt = Date.now();
  session.turnStats.byKey[key] = bucket;
  session.turnStats.currentKey = key;
  const keys = Object.keys(session.turnStats.byKey);
  if (keys.length > 128) {
    const stale = keys.filter((itemKey) => itemKey !== key).sort((a, b) => (Number(session.turnStats.byKey[a]?.lastActiveAt) || 0) - (Number(session.turnStats.byKey[b]?.lastActiveAt) || 0));
    for (const oldKey of stale.slice(0, keys.length - 128)) delete session.turnStats.byKey[oldKey];
  }
  return bucket;
}

function markTurnStatsEvent(session, field, eventId) {
  if (!session.turnStats || typeof session.turnStats !== 'object' || Array.isArray(session.turnStats)) session.turnStats = { byKey: {}, currentKey: null };
  if (typeof eventId !== 'string' || !eventId) return true;
  if (!session.turnStats[field] || !Array.isArray(session.turnStats[field])) session.turnStats[field] = [];
  if (session.turnStats[field].includes(eventId)) return false;
  session.turnStats[field].push(eventId);
  if (session.turnStats[field].length > 512) session.turnStats[field].splice(0, session.turnStats[field].length - 512);
  return true;
}

function isCompactionWork(session, payload) {
  if (payload?.compaction === true || payload?.isCompaction === true || payload?.type === 'compaction') return true;
  const runId = typeof payload?.runId === 'string' ? payload.runId : null;
  if (!runId) return !!session?.pendingCompaction;
  return !!session?.pendingCompaction?.runId && session.pendingCompaction.runId === runId
    || Array.isArray(session?.compactedRunIds) && session.compactedRunIds.includes(runId);
}

function countTurnEvent(payload) {
  return mutateCompaction(() => {
    const sessionId = typeof payload?.sessionId === 'string' && payload.sessionId.length <= 256 ? payload.sessionId : null;
    if (!sessionId) return null;
    const session = compactionSession(sessionId);
    if (isCompactionWork(session, payload)) return sessionId;
    const providerId = typeof payload?.providerId === 'string' && payload.providerId ? payload.providerId : (typeof session.providerId === 'string' && session.providerId ? session.providerId : 'unknown');
    const runId = typeof payload?.runId === 'string' && payload.runId.length <= 256 ? payload.runId : null;
    if (!markTurnStatsEvent(session, 'processedTurnIds', runId ? statsKey(providerId, payload) + '|' + runId : null)) return sessionId;
    const bucket = turnStatsBucket(session, providerId, payload);
    const status = String(payload?.status || '').toLowerCase();
    bucket.turns += 1;
    bucket.totalTurns += 1;
    if (status === 'success') bucket.successfulTurns += 1;
    else if (status === 'cancelled' || status === 'canceled') bucket.cancelledTurns += 1;
    else bucket.failedTurns += 1;
    if (runId) session.lastObservedTurnId = runId;
    return sessionId;
  });
}

function countRequestEvent(payload) {
  return mutateCompaction(() => {
    const sessionId = typeof payload?.sessionId === 'string' && payload.sessionId.length <= 256 ? payload.sessionId : null;
    if (!sessionId) return null;
    const session = compactionSession(sessionId);
    if (isCompactionWork(session, payload)) return sessionId;
    const providerId = typeof payload?.providerId === 'string' && payload.providerId ? payload.providerId : (typeof session.providerId === 'string' && session.providerId ? session.providerId : 'unknown');
    const requestId = typeof payload?.requestId === 'string' && payload.requestId.length <= 256 ? payload.requestId : null;
    if (!markTurnStatsEvent(session, 'processedRequestIds', requestId ? statsKey(providerId, payload) + '|' + requestId : null)) return sessionId;
    const bucket = turnStatsBucket(session, providerId, payload);
    const status = String(payload?.status || '').toLowerCase();
    bucket.modelRequests += 1;
    bucket.totalModelRequests += 1;
    if (status === 'success' || status === 'completed' || status === 'complete') bucket.successfulRequests += 1;
    else if (status === 'cancelled' || status === 'canceled') bucket.cancelledRequests += 1;
    else bucket.failedRequests += 1;
    bucket.steps = bucket.modelRequests;
    bucket.workItems = bucket.modelRequests + bucket.toolCalls;
    bucket.totalWorkItems = bucket.totalModelRequests + bucket.totalToolCalls;
    return sessionId;
  });
}

function countToolEvent(payload, started = false) {
  return mutateCompaction(() => {
    const sessionId = typeof payload?.sessionId === 'string' && payload.sessionId.length <= 256 ? payload.sessionId : null;
    if (!sessionId) return null;
    const session = compactionSession(sessionId);
    if (isCompactionWork(session, payload)) return sessionId;
    const providerId = typeof payload?.providerId === 'string' && payload.providerId ? payload.providerId : (typeof session.providerId === 'string' && session.providerId ? session.providerId : 'unknown');
    const callId = typeof payload?.callId === 'string' && payload.callId.length <= 256 ? payload.callId : null;
    const eventId = callId ? statsKey(providerId, payload) + '|' + callId : null;
    const bucket = turnStatsBucket(session, providerId, payload);
    if (started) {
      if (!markTurnStatsEvent(session, 'processedToolCallIds', eventId)) return sessionId;
      bucket.toolCalls += 1;
      bucket.totalToolCalls += 1;
    } else {
      if (!markTurnStatsEvent(session, 'processedToolResultIds', eventId)) return sessionId;
      if (typeof eventId === 'string' && !session.turnStats.processedToolCallIds?.includes(eventId)) {
        markTurnStatsEvent(session, 'processedToolCallIds', eventId);
        bucket.toolCalls += 1;
        bucket.totalToolCalls += 1;
      }
      const status = String(payload?.status || '').toLowerCase();
      if (status === 'success') bucket.successfulToolCalls += 1;
      else bucket.failedToolCalls += 1;
    }
    bucket.workItems = bucket.modelRequests + bucket.toolCalls;
    bucket.totalWorkItems = bucket.totalModelRequests + bucket.totalToolCalls;
    return sessionId;
  });
}

function compactionStatusFor(sessionId) {
  const session = sessionId && compactionData.sessions[sessionId];
  const floor = sessionId && compactionData.roundFloors[sessionId];
  const rounds = Math.max(Number.isInteger(session?.rounds) ? session.rounds : 0, Number.isInteger(floor?.rounds) ? floor.rounds : 0);
  const threshold = config.nativeCompactInterval;
  const seen = sessionAssistantCounts.get(sessionId);
  const assistantCount = seen?.count ?? null;
  const thresholdReached = assistantCount !== null && assistantCount >= threshold;
  const autoCompact = autoProvider(seen?.providerId || session?.providerId)?.autoCompact ?? null;
  const queued = autoCompact && thresholdReached && seen.waiting && !session?.pendingCompaction && Date.now() >= (session?.compactionGraceUntil || 0);
  const lastConfirmedAt = session?.lastConfirmedAt || null;
  const lastRunId = typeof session?.lastRunId === 'string' ? session.lastRunId : null;
  const lastConfirmedRunId = typeof session?.lastConfirmedRunId === 'string' ? session.lastConfirmedRunId : null;
  const model = sessionModelStatus(sessionId);
  const turnStats = sessionTurnStats(session);
  const disabledDetail = compactionDisableDetail(sessionId, session, model, assistantCount, threshold);
  return {
    state: lastConfirmedAt ? 'confirmed_observed' : (thresholdReached ? 'threshold_blocked_unverified' : 'unverified_disabled'),
    sessionId: sessionId || null,
    snapshot: { instanceId: compactionSnapshotInstanceId, sequence: ++compactionSnapshotSequence },
    rounds,
    threshold,
    assistantCount,
    autoCompact,
    thresholdReached,
    recovery: session?.needsNewSession ? { state: 'failed', message: newSessionHint, at: session.historyRejectedAt } : recoveryStates.get(sessionId) || (autoCompact && seen?.waiting && seen.stage) || (queued ? { state: 'queued', message: '已达到触发值，等待本次任务结束后压缩。', at: seen.at } : null),
    lastConfirmedAt,
    lastRunId,
    lastConfirmedRunId,
    model,
    turnStats: turnStats.current,
    turnStatsByProvider: turnStats.items,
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
    return publishedSessionId;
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

// 子代理等宿主内部调用不带会话头，但请求体里带着宿主会话 UUID（prompt_cache_key / client_metadata.session_id）。
function bodySessionId(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const candidates = [body.prompt_cache_key, body.client_metadata?.session_id];
  for (const value of candidates) {
    if (typeof value === 'string' && UUID_SESSION.test(value.trim())) return value.trim();
  }
  return null;
}

function resolveSessionId(headers, body) {
  return SESSION_HEADER_NAMES.some(name => headers?.[name] !== undefined) ? requestSessionId(headers) : bodySessionId(body);
}

const UUID_SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function codexIdentityFor(headers, body) {
  const sid = bodySessionId(body);
  if (sid && !requestSessionId(headers)) return codexIdentity.codexIdentity({ ...headers, 'session-id': sid });
  return codexIdentity.codexIdentity(headers);
}

const sessionAssistantCounts = new Map();
const activeRunIds = new Map();
const maintenanceRuns = new Map();
const maintenanceCheckInterval = 2000;
const maintenanceWaitTimeout = 30000;

function clearMaintenanceTimers(run) {
  if (!run) return;
  clearTimeout(run.handoff?.timer);
  if (run.handoff) run.handoff.closed = true;
  if (run.pause) {
    clearTimeout(run.pause.timer);
    clearTimeout(run.pause.timeout);
    run.pause.closed = true;
  }
}

function currentMaintenanceSeen(sessionId, run) {
  const seen = sessionAssistantCounts.get(sessionId);
  const session = compactionData.sessions[sessionId];
  return !shuttingDown && !manuallyStopped && !run.maintenanceCancelled && maintenanceRuns.get(sessionId) === run && activeRunIds.get(sessionId) === run.id &&
    !run.uncertain && seen?.run === run && seen.waiting && seen.providerId === run.handoff?.providerId &&
    seen.modelId === run.handoff?.modelId && autoProvider(seen.providerId)?.autoCompact &&
    !session?.pendingCompaction && !preparingCompactions.has(sessionId) && !backgroundCompactionSessions.has(sessionId) &&
    !waitingRetries.has(sessionId) && Date.now() >= (session?.compactionGraceUntil || 0) &&
    Date.now() - (session?.lastBackgroundCompactAt || 0) >= 120000 ? seen : null;
}

function handoffRecord(message, at) {
  if (String(message.role).toLowerCase() !== 'assistant' || message.isError || message.isCompactionMarker ||
      message.isContextSummary || message.type === 'agent.compaction' || message.toolName ||
      (message.toolCalls != null && (!Array.isArray(message.toolCalls) || message.toolCalls.length)) ||
      typeof message.id !== 'string' || !message.id.trim() || typeof message.content !== 'string') return null;
  const text = message.content;
  const newline = text.indexOf('\n');
  if (newline < 0 || text.slice(0, newline).trim() !== turnGuard.HANDOFF_MARK || !text.slice(newline + 1).trim()) return null;
  return { id: message.id, at, text };
}

async function readMaintenanceHandoff(sessionId, run) {
  const page = await hostCall('host.chat.listMessages', { sessionId, after: run.handoff.at, limit: 20 }, 2500).catch(() => null);
  if (page?.sessionId && page.sessionId !== sessionId) return { cancelled: true };
  if (page?.sessionId !== sessionId || page.hasMore !== false || !Array.isArray(page.messages)) return null;
  const records = [];
  for (const message of page.messages) {
    if (!message) return null;
    const stamp = message.timestamp ?? message.createdAt;
    const at = typeof stamp === 'number' ? stamp : Date.parse(stamp);
    if (!Number.isFinite(at) || at > Date.now()) return null;
    if (at <= run.handoff.at) continue;
    if ((message.sessionId && message.sessionId !== sessionId) || (message.runId && message.runId !== run.id)) return { cancelled: true };
    const role = String(message.role || '').toLowerCase();
    if (role === 'user' && message.isCompactionMarker !== true) return { cancelled: true };
    const record = !message.isCompacted && handoffRecord(message, at);
    if (record) records.push(record);
  }
  return records.length === 1 ? records[0] : records.length === 0 ? { empty: true } : null;
}

function maintenanceRunStateMatches(state, sessionId, run) {
  return state?.sessionId === sessionId && typeof state.run?.running === 'boolean' &&
    (!state.run.runId || state.run.runId === run.id) && (!state.run.id || state.run.id === run.id);
}

function cancelMaintenancePause(sessionId, run) {
  run.maintenanceCancelled = true;
  clearMaintenanceTimers(run);
  const seen = sessionAssistantCounts.get(sessionId);
  if (seen?.run === run) {
    seen.waiting = false;
    seen.stage = null;
    publishCompactionStatus(sessionId);
  }
}

function failMaintenancePause(sessionId, run, message) {
  if (run.pause?.closed) return;
  cancelMaintenancePause(sessionId, run);
  void reportRecovery(sessionId, 'failed', message);
}

async function compressStoppedMaintenance(sessionId, run) {
  const pause = run.pause;
  if (!pause || pause.closed || !pause.finishedStatus || (pause.finishedStatus !== 'success' && !pause.accepted)) return false;
  const state = await hostCall('host.chat.getRunState', { sessionId }, 2000).catch(() => null);
  if (state?.sessionId === sessionId && ((state.run?.runId && state.run.runId !== run.id) || (state.run?.id && state.run.id !== run.id))) {
    cancelMaintenancePause(sessionId, run);
    return false;
  }
  if (!maintenanceRunStateMatches(state, sessionId, run) || state.run.running !== false) return false;
  const record = await readMaintenanceHandoff(sessionId, run);
  if (pause.closed || !currentMaintenanceSeen(sessionId, run)) return false;
  if (record?.cancelled) {
    cancelMaintenancePause(sessionId, run);
    return false;
  }
  if (!record || (!pause.natural && (record.id !== pause.record.id || record.at !== pause.record.at))) return false;
  if (Date.now() >= pause.deadline) return false;
  const seen = currentMaintenanceSeen(sessionId, run);
  if (!seen) return false;
  // 先关闭停止重试，再登记压缩；迟到的回执和重复结束事件不能启动第二次。
  clearMaintenanceTimers(run);
  seen.handoff = true;
  await maybeBackgroundNativeCompact({ sessionId, runId: run.id }, false, record.empty ? null : record);
  return true;
}

async function checkMaintenancePause(sessionId, run) {
  const pause = run.pause;
  if (!pause || pause.closed || pause.checking) return;
  clearTimeout(pause.timer);
  if (!currentMaintenanceSeen(sessionId, run)) { cancelMaintenancePause(sessionId, run); return; }
  if (Date.now() >= pause.deadline) {
    failMaintenancePause(sessionId, run, '未在 30 秒内确认原任务已停止，未发送压缩命令，请检查后手动压缩。');
    return;
  }
  pause.checking = true;
  try {
    if (run.stopInFlight) {
      const accepted = await run.stop;
      if (pause.closed || !currentMaintenanceSeen(sessionId, run)) return;
      if (accepted) pause.accepted = true;
    }
    const record = await readMaintenanceHandoff(sessionId, run);
    if (pause.closed || !currentMaintenanceSeen(sessionId, run)) { cancelMaintenancePause(sessionId, run); return; }
    if (record?.cancelled) { cancelMaintenancePause(sessionId, run); return; }
    if (!record || (!pause.natural && (record.id !== pause.record.id || record.at !== pause.record.at))) return;
    const state = await hostCall('host.chat.getRunState', { sessionId }, 2000).catch(() => null);
    const seen = currentMaintenanceSeen(sessionId, run);
    if (!seen || pause.closed || Date.now() >= pause.deadline) return;
    if (state?.sessionId === sessionId && ((state.run?.runId && state.run.runId !== run.id) || (state.run?.id && state.run.id !== run.id))) {
      cancelMaintenancePause(sessionId, run);
      return;
    }
    if (!maintenanceRunStateMatches(state, sessionId, run) || state.run.running !== true) {
      await compressStoppedMaintenance(sessionId, run);
      return;
    }
    if (pause.legacy || record.empty || pause.nextStopAt > Date.now()) return;
    pause.nextStopAt = Date.now() + maintenanceCheckInterval;
    pause.attempts++;
    maintenanceStage(sessionId, seen, 'protecting', pause.attempts === 1
      ? '已获取本轮交接，正在停止原任务，确认停止后压缩。'
      : '原任务仍在运行，正在重试停止（第 ' + pause.attempts + ' 次），尚未发送压缩命令。');
    pause.stopRequested = true;
    pause.stop = hostCall('host.chat.stop', { sessionId }, Math.min(4000, pause.deadline - Date.now())).catch(() => null);
    const result = await pause.stop;
    if (pause.closed || !currentMaintenanceSeen(sessionId, run)) return;
    if (result?.accepted === true && result.sessionId === sessionId) pause.accepted = true;
    if (pause.finishedStatus) await compressStoppedMaintenance(sessionId, run);
  } finally {
    pause.checking = false;
    if (!pause.closed) {
      const delay = pause.nextStopAt > Date.now() ? pause.nextStopAt - Date.now() : maintenanceCheckInterval;
      pause.timer = setTimeout(() => { void checkMaintenancePause(sessionId, run); }, delay);
      pause.timer.unref();
    }
  }
}

function scheduleMaintenanceHandoff(sessionId, run) {
  const handoff = run?.handoff;
  if (!handoff || handoff.closed || handoff.timer || handoff.checking || (run.finished && handoff.finishedStatus !== 'success') || run.pause || !currentMaintenanceSeen(sessionId, run)) return;
  if (!handoff.deadline) handoff.deadline = Date.now() + maintenanceWaitTimeout;
  handoff.timer = setTimeout(async () => {
    handoff.timer = null;
    if (handoff.closed || (run.finished && handoff.finishedStatus !== 'success') || run.pause || !currentMaintenanceSeen(sessionId, run)) return;
    if (Date.now() >= handoff.deadline) { handoff.closed = true; return; }
    handoff.checking = true;
    try {
      const record = await readMaintenanceHandoff(sessionId, run);
      if (handoff.closed || (run.finished && handoff.finishedStatus !== 'success') || run.pause || !currentMaintenanceSeen(sessionId, run)) return;
      if (record?.cancelled) { cancelMaintenancePause(sessionId, run); return; }
      if (record && (!record.empty || handoff.finishedStatus === 'success')) {
        handoff.closed = true;
        const pause = {
          record: { id: record.id, at: record.at }, natural: handoff.finishedStatus === 'success', finishedStatus: handoff.finishedStatus,
          attempts: run.stopAttempted ? 1 : 0, stopRequested: run.stopAttempted === true, accepted: run.stopAccepted === true,
          nextStopAt: (run.stopRequestedAt || 0) + maintenanceCheckInterval, deadline: Date.now() + maintenanceWaitTimeout,
        };
        run.pause = pause;
        pause.timeout = setTimeout(() => {
          if (maintenanceRuns.get(sessionId) === run && !pause.closed) {
            failMaintenancePause(sessionId, run, '未在 30 秒内确认原任务已停止，未发送压缩命令，请检查后手动压缩。');
          }
        }, maintenanceWaitTimeout);
        pause.timeout.unref();
        await checkMaintenancePause(sessionId, run);
      }
    } finally {
      handoff.checking = false;
      if (!handoff.closed) scheduleMaintenanceHandoff(sessionId, run);
    }
  }, maintenanceCheckInterval);
  handoff.timer.unref();
}

function maintenanceStage(sessionId, seen, state, message) {
  const previous = recoveryStates.get(sessionId)?.state;
  if (['continued', 'failed', 'unconfirmed'].includes(previous)) recoveryStates.delete(sessionId);
  seen.stage = { state, message, at: Date.now() };
  publishCompactionStatus(sessionId);
}

function trackMaintenanceTool(payload, started) {
  const { sessionId, runId, callId } = payload;
  const run = maintenanceRuns.get(sessionId);
  if (!run || run.id !== runId || (run.finished && started)) return;
  if (typeof callId !== 'string' || !callId || callId.length > 256) { run.uncertain = true; return; }
  if (started) {
    if (run.tools.size >= 512) { run.uncertain = true; return; }
    run.tools.add(callId);
  } else if (run.tools.delete(callId)) run.completedTools++;
  const seen = sessionAssistantCounts.get(sessionId);
  if (!seen?.waiting || seen.run !== run || !seen.stage || run.pause) return;
  if (started && seen.count >= config.nativeCompactInterval) {
    maintenanceStage(sessionId, seen, 'waitingTools', '正在等待本次工具执行完成，不中断工具。');
  } else if (!run.tools.size && seen.stage.state === 'waitingTools') {
    maintenanceStage(sessionId, seen, 'queued', '工具已返回，等待下一次模型请求或任务结束。');
  }
}

function maintenanceAllowed(sessionId, seen) {
  const run = seen.run, session = compactionData.sessions[sessionId];
  return !shuttingDown && run && maintenanceRuns.get(sessionId) === run && !run.finished && !run.uncertain && !run.pause && !run.maintenanceCancelled &&
    sessionAssistantCounts.get(sessionId) === seen && seen.waiting && autoProvider(seen.providerId)?.autoCompact &&
    !session?.pendingCompaction && !preparingCompactions.has(sessionId) && !backgroundCompactionSessions.has(sessionId) &&
    !waitingRetries.has(sessionId) && Date.now() >= (session?.compactionGraceUntil || 0) &&
    Date.now() - (session?.lastBackgroundCompactAt || 0) >= 120000;
}

async function stopAtMaintenanceBoundary(sessionId, seen, res) {
  const run = seen.run;
  const current = await hostCall('host.chat.getRunState', { sessionId }, 2000).catch(() => null);
  if (current?.sessionId !== sessionId || current.run?.running !== true || (current.run.runId || current.run.id) !== run.id ||
      (current.run.runId && current.run.id && current.run.runId !== current.run.id) ||
      res.destroyed || !maintenanceAllowed(sessionId, seen) || run.tools.size || run.stopAttempted || seen.count < config.nativeCompactInterval + 5) return false;
  run.stopAttempted = true;
  run.stopRequestedAt = Date.now();
  run.stopInFlight = true;
  seen.handoff = true;
  maintenanceStage(sessionId, seen, 'protecting', '交接后仍在调用工具，正在请求安全暂停。');
  // stop 的接收回执和原任务 cancelled 钩子可能以任一顺序到达；两者齐全才允许压缩。
  seen.stop = hostCall('host.chat.stop', { sessionId }, 4000).then(result =>
    result?.accepted === true && result.sessionId === sessionId, () => false);
  run.stop = seen.stop;
  const accepted = await seen.stop;
  run.stopInFlight = false;
  if (!accepted) return false;
  run.stopAccepted = true;
  if (!run.finished && !run.pause) {
    const timeout = setTimeout(() => {
      if (run.finished || run.pause || sessionAssistantCounts.get(sessionId) !== seen || maintenanceRuns.get(sessionId) !== run) return;
      seen.waiting = false;
      void reportRecovery(sessionId, 'failed', '未确认原任务已暂停，请检查后手动压缩。');
    }, 15000);
    timeout.unref();
  }
  return true;
}

async function prepareMaintenance(sessionId, seen, body, path, res) {
  const threshold = config.nativeCompactInterval;
  if (seen.count === null || seen.count < Math.max(1, threshold - 5) || !maintenanceAllowed(sessionId, seen)) return;
  const run = seen.run;
  const pause = seen.count >= threshold;
  if (run.tools.size) {
    if (pause) maintenanceStage(sessionId, seen, 'waitingTools', '正在等待并行工具全部完成。');
    return;
  }
  const input = /\/responses\/?$/.test(path) ? body.input : body.messages;
  if (!turnGuard.toolBoundary(input)) return;
  if (!pause && run.warned) {
    maintenanceStage(sessionId, seen, 'warning', '已提醒模型准备收尾。');
    return;
  }
  if (seen.count >= threshold + 5 && run.handoff && run.handoff.providerId === seen.providerId &&
      run.completedTools > run.handoff.completedTools && !run.stopAttempted) {
    if (await stopAtMaintenanceBoundary(sessionId, seen, res)) return 'stopped';
    if (res.destroyed || !maintenanceAllowed(sessionId, seen) || run.tools.size) return;
  }
  if (!turnGuard.addMaintenanceHint(body, path, pause)) return;
  if (pause) {
    if (run.handoff?.providerId !== seen.providerId) run.handoff = { providerId: seen.providerId, modelId: seen.modelId, at: seen.at, completedTools: run.completedTools };
    seen.handoff = true;
    maintenanceStage(sessionId, seen, 'handoff', '已请求模型暂停新工具并交接进度，等待本轮结束。');
  } else {
    run.warned = true;
    maintenanceStage(sessionId, seen, 'warning', '即将达到压缩触发值，已提醒模型准备收尾。');
  }
  return 'hint';
}

async function readResumeWindow(sessionId, seen, operation) {
  const page = await hostCall('host.chat.listMessages', { sessionId, after: seen.at, limit: 20 }, 2500).catch(() => null);
  if (page?.sessionId !== sessionId || page.hasMore !== false || !Array.isArray(page.messages)) return null;
  let handoff = operation?.handoff;
  let ambiguous = false;
  for (const message of page.messages) {
    if (!message || (message.sessionId && message.sessionId !== sessionId)) return null;
    const role = String(message.role || '').toLowerCase();
    // AiCode 将压缩标记以 user 角色与摘要一起保存；只信宿主字段，不按标记文案放行。
    if (role === 'user' && message.isCompactionMarker !== true) return null;
    if (role !== 'assistant' || message.isContextSummary || message.type === 'agent.compaction') continue;
    const stamp = message.timestamp ?? message.createdAt;
    const at = typeof stamp === 'number' ? stamp : Date.parse(stamp);
    if (!Number.isFinite(at) || at < seen.at || (message.runId && message.runId !== seen.run?.id)) return null;
    if (!operation || at <= seen.at || at > operation.startedAt) continue;
    const record = handoffRecord(message, at);
    if (handoff && message.id === handoff.id) {
      if (!record || at !== handoff.at || record.text !== handoff.text) return null;
    } else if (record) {
      if (handoff) ambiguous = true;
      else handoff = record;
    }
  }
  return { handoff: ambiguous ? null : handoff };
}

function autoProvider(providerId) {
  if (!providerId) return null;
  try { return activeConfig(providerId); } catch (_) { return null; }
}

function rememberAssistantCount(sessionId, body, providerId, partial) {
  if (!sessionId) return;
  const input = body.input ?? body.messages;
  const count = partial || !Array.isArray(input) ? null : turnGuard.countAssistantTurns(input);
  const seen = { count, providerId, modelId: body.model, waiting: !needsNewSession(sessionId), at: Date.now(), run: maintenanceRuns.get(sessionId) };
  const stopping = handoffStops.get(sessionId);
  if (stopping) stopping.changed = true;
  sessionAssistantCounts.set(sessionId, seen);
  publishCompactionStatus(sessionId);
  if (sessionAssistantCounts.size > 512) {
    const oldest = [...sessionAssistantCounts.entries()].sort((a, b) => a[1].at - b[1].at);
    for (const [key] of oldest.slice(0, sessionAssistantCounts.size - 512)) sessionAssistantCounts.delete(key);
  }
  return seen;
}

function compactionRequestKind(body) {
  const items = body?.input ?? body?.messages;
  if (!Array.isArray(items)) return null;
  const text = value => Array.isArray(value) ? value[0]?.text : value;
  const engine = value => typeof value === 'string' && /^\s*(?:你是(?:一个)?)?上下文压缩引擎(?:[。！：，、:,.!\s]|$)/u.test(value);
  const system = ['system', 'developer'].includes(items[0]?.role);
  const prompts = [text(body.instructions), text(body.system), system && text(items[0].content)];
  // 宿主分块请求只有一条材料消息；不能扫描普通会话里的摘要、代码和工具输出。
  const material = items.at(-1);
  if (items.length === (system ? 2 : 1) && material?.role === 'user' && !body.tools?.length) {
    const content = text(material.content);
    if (typeof content === 'string' && (engine(content) || prompts.some(p => typeof p === 'string' && p.startsWith('Summarize the supplied historical material only.'))) &&
        /<history-material block="\d+">/.test(content) && content.trimEnd().endsWith('</history-material>')) return 'block';
  }
  return prompts.some(engine) ? 'engine' : null;
}

const TURN_LIMIT_ERROR = /session_turn_limit_exceeded|已满\s*\d+\s*轮|已回复\s*\d+\s*轮[^。]{0,12}上限|has reached \d+ (?:model )?turns/i;

function isTurnLimitErrorText(text) {
  return typeof text === 'string' && text.length > 0 && TURN_LIMIT_ERROR.test(text);
}

function historyRejected(text) {
  let message = text;
  try {
    const data = JSON.parse(text);
    const error = data?.error ?? data;
    message = typeof error === 'string' ? error : error?.message;
  } catch (_) {}
  return typeof message === 'string' && /会话历史回退|前缀滑窗篡改|不支持历史改写代理|session history turn regression|sliding-window prefix rewrite detected|history-rewriting proxies are not supported/i.test(message);
}

const newSessionHint = '上游拒绝了当前会话的历史，已停止自动压缩和续发。请在新会话中继续。';
const rejectingHistory = new Set();

function needsNewSession(sessionId) {
  return rejectingHistory.has(sessionId) || compactionData.sessions[sessionId]?.needsNewSession === true;
}

async function stopHistoryRecovery(sessionId) {
  if (needsNewSession(sessionId)) return;
  // 持久化期间，迟到的确认与重试也不能再向原会话投递。
  rejectingHistory.add(sessionId);
  const seen = sessionAssistantCounts.get(sessionId);
  if (seen) seen.waiting = false;
  const run = maintenanceRuns.get(sessionId);
  if (run) cancelMaintenancePause(sessionId, run);
  const resume = resumingCompactions.get(sessionId);
  if (resume) resume.cancelled = true;
  const operation = takeBackgroundCompaction(sessionId);
  if (operation) operation.resumeCancelled = true;
  clearTimeout(compactionConfirmTimers.get(sessionId));
  compactionConfirmTimers.delete(sessionId);
  waitingRetries.get(sessionId)?.();
  const cancel = preparingCompactions.get(sessionId);
  if (typeof cancel === 'function') await cancel();
  const at = Date.now();
  try {
    await mutateCompaction(() => {
      const session = compactionSession(sessionId);
      session.needsNewSession = true;
      session.historyRejectedAt = at;
      if (isBackgroundOperation(session.pendingCompaction?.operationId)) session.pendingCompaction = null;
      return sessionId;
    });
  } catch (_) {
    void recordRuntimeLog('background-compact-error', '保存历史拒绝状态失败，本次运行中停止自动恢复。');
  } finally {
    if (compactionData.sessions[sessionId]?.needsNewSession) rejectingHistory.delete(sessionId);
    if (rejectingHistory.size > 512) rejectingHistory.delete(rejectingHistory.values().next().value);
  }
  await reportRecovery(sessionId, 'failed', newSessionHint);
}

const backgroundCompactionSessions = new Map();
const resumingCompactions = new Map();
const handoffStops = new Map();

async function* archiveRoutes(source, model, path, signal) {
  const setting = source.archiveProvider ?? 'auto';
  const automatic = setting === 'auto';
  const originalConfig = config;
  // 先实际请求会话模型。模型目录可能过期，也不能证明模型能成功生成摘要。
  if (automatic) yield { cfg: source, model };
  if (config !== originalConfig) return;
  const protocol = /\/responses\/?$/.test(path) ? 'responses' : 'chat';
  const others = config.providers.filter(p => p.id !== source.id && p.upstream && p.profile === source.profile &&
    (automatic || p.id === setting) && (!p.apiType || p.apiType === 'auto' || p.apiType === protocol)).map(p => activeConfig(p.id));
  const deferred = [];
  for (const cfg of automatic ? [source, ...others] : others) {
    signal.throwIfAborted();
    if (config !== originalConfig) return;
    const catalog = await modelCatalog.load(cfg).catch(() => null);
    if (config !== originalConfig) return;
    const names = new Set(catalog?.models.map(item => item.id) || []);
    if (names.delete(model) && cfg.id !== source.id) yield { cfg, model };
    for (const name of names) {
      if (cfg.id === source.id || !automatic) yield { cfg, model: name };
      else deferred.push({ cfg, model: name });
    }
  }
  yield* deferred;
}

function retryArchiveError(status, text) {
  if (historyRejected(text)) return false;
  let error;
  try { const data = JSON.parse(text); error = data?.error ?? data; } catch (_) { error = text; }
  const code = String(error?.code || error?.type || '');
  const message = typeof error === 'string' ? error : String(error?.message || '');
  if (/content_filter|safety|policy_violation/i.test(code)) return false;
  return [401, 402, 403, 408, 413, 429].includes(status) || status >= 500 ||
    isTurnLimitErrorText(code + ' ' + message) || /^(?:model_(?:not_found|not_supported|unavailable|overloaded)|unsupported_model(?:_for_endpoint)?|context_length_exceeded|(?:compaction|compression|summarization|summary)_(?:failed|error|not_supported|unavailable|empty|too_short|truncated))$/i.test(code) ||
    /(?:model|模型).{0,80}(?:not found|not available|unsupported|does not support|不存在|不可用|不支持)|(?:compress|compaction|summari[sz]ation|summary|摘要|压缩).{0,80}(?:not supported|unsupported|failed|unavailable|empty|truncated|失败|不可用|不支持|为空|截断)|failed to (?:summari[sz]e|compress)|不支持.{0,12}(?:摘要|压缩)/i.test(message);
}

function archiveFailure() {
  const body = Buffer.from(JSON.stringify({ error: { code: 'archive_failed', message: '归档失败：可用模型均未生成完整摘要。' } }));
  return syntheticBodyResponse({ statusCode: 502 }, body, { 'content-type': 'application/json; charset=utf-8' });
}

function hasSummary(data) {
  if (!data || data.error || data.incomplete_details || (data.status && data.status !== 'completed')) return false;
  const text = value => typeof value === 'string' && value.trim().length > 0;
  const content = value => text(value) || (Array.isArray(value) && value.some(part =>
    ['text', 'output_text'].includes(part?.type) && text(part.text)));
  const choice = data.choices?.[0];
  if (choice) return (!choice.finish_reason || choice.finish_reason === 'stop') && content(choice.message?.content);
  if (data.stop_reason && !['stop_sequence', 'end_turn'].includes(data.stop_reason)) return false;
  return text(data.output_text) || content(data.content) || (Array.isArray(data.output) && data.output.some(item =>
    item?.type === 'message' && (!item.status || item.status === 'completed') && content(item.content)));
}

function archiveStreamResult(text) {
  let result = null, visible = false;
  for (const block of text.split(/\r?\n\r?\n/)) {
    const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!data || data === '[DONE]') continue;
    const event = JSON.parse(data);
    if (event.error || ['response.failed', 'response.incomplete', 'error'].includes(event.type)) {
      return { error: event.error || event.response?.error || event };
    }
    if (event.type === 'response.completed') result = event.response;
    const choice = event.choices?.[0];
    if (choice?.delta?.content?.trim() || event.delta?.text?.trim()) visible = true;
    if (choice?.finish_reason) {
      if (choice.finish_reason !== 'stop') return null;
      if (visible) result = true;
    }
    if (event.delta?.stop_reason === 'max_tokens') return null;
    if (event.type === 'message_stop' && visible) result = true;
  }
  return result;
}

async function requestArchive(req, source, body, identity, aggregate, signal) {
  const originalConfig = config;
  let last = null;
  for await (const route of archiveRoutes(source, body.model, req.url.split('?')[0], signal)) {
    signal.throwIfAborted();
    if (config !== originalConfig) break;
    const cfg = { ...route.cfg };
    const target = buildTargetUrl(req.url, cfg);
    const next = { ...body, model: route.model };
    const bytes = Buffer.from(JSON.stringify(next));
    const profile = PROFILES[cfg.profile] || PROFILES.codex;
    const inbound = cfg.id === source.id ? req : { headers: {} };
    const attempted = new Set();
    try {
      const primary = cfg.id === source.id && route.model === body.model;
      cfg.token = await selectToken(cfg, next, req).catch(error => {
        if (!primary || cfg.apiKeys.length < 2 || ![400, 503].includes(error.statusCode)) throw error;
        return cfg.apiKeys[0].value;
      });
      for (;;) {
        signal.throwIfAborted();
        if (config !== originalConfig) break;
        for (const key of cfg.apiKeys) if (key.value === cfg.token) attempted.add(key.id);
        const headers = buildUpstreamHeaders(inbound, profile, cfg, identity);
        delete headers['content-encoding'];
        headers['content-type'] = 'application/json';
        if (next.stream) headers.accept = 'text/event-stream';
        const response = await passthroughRequest(req, target, headers, bytes, REQUEST_TIMEOUT, cfg, signal);
        const status = response.statusCode;
        // 校验整个摘要后才交给宿主，避免把失败候选的部分流混进下一份摘要。
        const raw = await bufferErrorResponse(response, status >= 400 ? 65536 : 8 * 1024 * 1024);
        const text = decodeBody(raw, response.headers).toString('utf8');
        const replay = syntheticBodyResponse(response, raw, response.headers);
        const attempt = { cfg, target, model: route.model, response: replay };
        if (status >= 400) {
          if (!retryArchiveError(status, text)) return attempt;
          last = attempt;
          if ([401, 402, 403, 429].includes(status) && cfg.apiKeys.length > 1) {
            const key = await alternateKeyForRequest(cfg, route.model, attempted);
            if (key) { cfg.token = key.value; continue; }
          }
          break;
        }
        const sse = String(response.headers['content-type']).includes('text/event-stream');
        const result = sse ? archiveStreamResult(text) : JSON.parse(text);
        if (result?.error) {
          const error = JSON.stringify({ error: result.error });
          const code = result.error.code || result.error.type || '';
          const terminal = /^(?:invalid_request_error|invalid_parameter|safety|content_filter|policy_violation)$/i.test(code);
          if (historyRejected(error) || (terminal && !retryArchiveError(400, error))) {
            attempt.response = syntheticBodyResponse({ statusCode: 400, transport: response.transport }, Buffer.from(error), { 'content-type': 'application/json' });
            return attempt;
          }
        }
        if (status >= 200 && status < 300 && ((sse && !aggregate && result === true) || hasSummary(result))) {
          if (sse && aggregate) {
            const jsonHeaders = { ...response.headers, 'content-type': 'application/json; charset=utf-8' };
            for (const key of ['transfer-encoding', 'content-encoding', 'content-length']) delete jsonHeaders[key];
            attempt.response = syntheticBodyResponse(response, Buffer.from(JSON.stringify(result)), jsonHeaders);
          }
          if (profile === PROFILES.codex) rememberCodexTurnState(response, identity, cfg);
          return attempt;
        }
        last = null;
        break;
      }
    } catch (_) {
      signal.throwIfAborted();
      last = null;
    }
  }
  return last || { cfg: source, target: buildTargetUrl(req.url, source), model: body.model, response: archiveFailure() };
}

const recoveryStates = new Map();
const preparingCompactions = new Map();
const confirmationTimeout = 10 * 60 * 1000;

function reportRecovery(sessionId, state, message) {
  if (needsNewSession(sessionId) && message !== newSessionHint) return Promise.resolve();
  recoveryStates.delete(sessionId);
  recoveryStates.set(sessionId, { state, message, at: Date.now() });
  if (recoveryStates.size > 512) recoveryStates.delete(recoveryStates.keys().next().value);
  publishCompactionStatus(sessionId);
  if (state === 'failed') {
    void hostCall('host.notify', { title: '聚流 · 会话恢复失败', body: message }).catch(() => {
      void recordRuntimeLog('background-notify', '宿主未确认恢复失败通知，请查看悬浮窗。');
    });
  }
  return recordRuntimeLog(state === 'continued' ? 'background-continue' : 'background-compact', message, { state }).catch(() => {});
}

function takeBackgroundCompaction(sessionId) {
  const operation = backgroundCompactionSessions.get(sessionId);
  if (operation) {
    clearTimeout(operation.timer);
    clearTimeout(operation.summaryTimer);
    backgroundCompactionSessions.delete(sessionId);
  }
  return operation;
}

async function failBackgroundCompaction(sessionId, message) {
  const operation = takeBackgroundCompaction(sessionId);
  if (!operation) return;
  clearTimeout(compactionConfirmTimers.get(sessionId));
  compactionConfirmTimers.delete(sessionId);
  await mutateCompaction(() => {
    const session = compactionData.sessions[sessionId];
    if (session?.pendingCompaction?.operationId === operation.id) session.pendingCompaction = null;
    return sessionId;
  }).catch(() => {});
  reportRecovery(sessionId, 'failed', message);
}

const retryDelays = [2000, 5000];
const waitingRetries = new Map();

function isBackgroundOperation(id) {
  return typeof id === 'string' && (id.startsWith('bg-') || id.startsWith('limit-') || id.startsWith('handoff-'));
}

async function sendRecoveryCommand(sessionId, text, operationId, providerId) {
  const compact = text === '/compress';
  const action = compact ? '压缩' : '继续';
  for (let attempt = 0; ; attempt++) {
    if (shuttingDown || needsNewSession(sessionId) || handoffStops.has(sessionId) || !autoProvider(providerId)?.autoCompact) return false;
    const seen = sessionAssistantCounts.get(sessionId);
    if (seen && seen.providerId !== providerId) return false;
    if (compact && compactionData.sessions[sessionId]?.pendingCompaction?.operationId !== operationId) return false;
    const result = await hostCall('host.chat.sendMessage', { sessionId, text }).catch(error => {
      // 只有明确未入队才可重发，超时不代表宿主没收到。
      return error.code === 'CHAT_UI_UNAVAILABLE' ? { accepted: false } : null;
    });
    if (needsNewSession(sessionId)) return false;
    if (result?.accepted !== false || !operationId.startsWith('limit-') || attempt === retryDelays.length) return result?.accepted === true;
    const delay = retryDelays[attempt];
    const retry = await new Promise(resolve => {
      const timer = setTimeout(() => resolve(true), delay);
      timer.unref();
      waitingRetries.set(sessionId, () => { clearTimeout(timer); resolve(false); });
      void reportRecovery(sessionId, 'retrying', `${action}未被接收，${delay / 1000} 秒后自动重试（${attempt + 1}/${retryDelays.length}）。`);
    });
    waitingRetries.delete(sessionId);
    if (!retry) return false;
  }
}

async function sendBackgroundCompression(sessionId, operationId, providerId, observed, handoff) {
  let message = '当前连接已关闭自动压缩，请按需手动发送 /compress。';
  try {
    if (!autoProvider(providerId)?.autoCompact) return null;
    message = '自动压缩失败：压缩登记已变化，请检查当前会话。';
    if (compactionData.sessions[sessionId]?.pendingCompaction?.operationId !== operationId) return null;
    message = '自动压缩失败：宿主未确认接收 /compress，请检查会话后重试。';
    if (!await sendRecoveryCommand(sessionId, '/compress', operationId, providerId)) return null;
    message = '压缩已提交，但登记失败。请检查会话是否完成压缩。';
    const registered = await registerCompactionRun({ action: 'sent', sessionId, operationId });
    if (!registered.acquired || needsNewSession(sessionId)) return null;
    const timer = setTimeout(() => {
      if (backgroundCompactionSessions.get(sessionId)?.id === operationId) {
        void failBackgroundCompaction(sessionId, '等待压缩确认超时，请检查会话后手动重试。');
      }
    }, confirmationTimeout);
    timer.unref();
    const startedAt = compactionData.sessions[sessionId]?.pendingCompaction?.startedAt;
    // 撞限重试期间可能再次收到同轮撞限；以宿主实际接收压缩时的请求为准。
    // 宿主压缩后可能不再返回原交接。正文只随本次内存操作保留，不写入压缩账本。
    const operation = { id: operationId, providerId, timer, startedAt, handoff, observed: observed ?? sessionAssistantCounts.get(sessionId) };
    backgroundCompactionSessions.set(sessionId, operation);
    scheduleSummaryCheck(sessionId, operation, 5000);
    message = null;
    const detail = operationId.startsWith('limit-') ? '上游报告轮数上限，已发送 /compress，完成后自动继续。'
      : operationId.startsWith('handoff-') ? '交接后已发送 /compress，确认压缩成功后自动继续。'
      : '已达到本地触发值，已发送 /compress，确认压缩成功后自动继续。';
    reportRecovery(sessionId, 'pending', detail);
    return { sessionId };
  } catch (_) {
    return null;
  } finally {
    if (message) await cancelBackgroundPreparation(sessionId, operationId, message);
    preparingCompactions.delete(sessionId);
  }
}

async function cancelBackgroundPreparation(sessionId, operationId, message) {
  await registerCompactionRun({ action: 'cancel', sessionId, operationId, delivery: 'not_sent' }).catch(() => {});
  await reportRecovery(sessionId, 'failed', message);
}

// 普通压缩入队后，上游仍可能拒绝下一次请求。复用同一登记，不能再停一次或重复压缩。
async function noteLimitDuringCompression(sessionId, providerId, seen) {
  if (!seen || seen.providerId !== providerId || !autoProvider(providerId)?.autoCompact) return false;
  const saved = await mutateCompaction(() => {
    const pending = compactionData.sessions[sessionId]?.pendingCompaction;
    if (!pending?.operationId?.startsWith('bg-') || pending.delivery !== 'sent' || pending.providerId !== providerId ||
        pending.limitCancelled || Date.now() - pending.startedAt >= confirmationTimeout ||
        sessionAssistantCounts.get(sessionId) !== seen || !seen.waiting) return null;
    pending.limitAt = seen.at;
    delete pending.limitSuperseded;
    seen.limitedOperation = pending.operationId;
    return sessionId;
  }).catch(() => null);
  if (saved) void reportRecovery(sessionId, 'pending', '排队期间已达轮数上限，沿用本次压缩，确认后继续。');
  return !!saved;
}

async function cancelQueuedResume(sessionId, operationId, cancelled) {
  await mutateCompaction(() => {
    const pending = compactionData.sessions[sessionId]?.pendingCompaction;
    if (pending?.operationId !== operationId || !pending.limitAt) return null;
    if (cancelled) pending.limitCancelled = true;
    else pending.limitSuperseded = true;
    return sessionId;
  });
}

async function maybeBackgroundNativeCompact(payload, forced = false, handoff = null) {
  const sessionId = typeof payload?.sessionId === 'string' && payload.sessionId.length <= 256 ? payload.sessionId : null;
  if (!sessionId || needsNewSession(sessionId) || handoffStops.has(sessionId) || preparingCompactions.has(sessionId) || backgroundCompactionSessions.has(sessionId) || waitingRetries.has(sessionId)) return null;
  const seen = sessionAssistantCounts.get(sessionId);
  const providerId = forced ? payload.providerId : seen?.providerId;
  if (seen?.run?.maintenanceCancelled || (seen?.run?.pause && !seen.run.pause.closed)) return null;
  if (forced && seen && seen.providerId !== providerId) return null;
  if (!forced && (!seen?.waiting || seen.count == null || seen.count < config.nativeCompactInterval)) return null;
  if (seen) seen.waiting = false;
  const skip = (reason) => {
    if (forced) reportRecovery(sessionId, 'failed', '已达轮数上限。' + reason);
    return null;
  };
  if (!autoProvider(providerId)?.autoCompact) return skip('当前连接未开启自动压缩，请手动发送 /compress。');
  preparingCompactions.set(sessionId, null);
  const prefix = forced ? 'limit-' : seen?.handoff ? 'handoff-' : 'bg-';
  const operationId = prefix + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  let scheduled = false;
  try {
    const registered = await registerCompactionRun({ action: 'start', sessionId, operationId });
    if (!registered.acquired) return skip(registered.status === 'cooldown' ? '自动压缩冷却中，请检查上次结果或手动压缩。' : '已有压缩任务，请等待完成。');
    if (needsNewSession(sessionId) || sessionAssistantCounts.get(sessionId) !== seen || !autoProvider(providerId)?.autoCompact ||
        (!forced && activeRunIds.has(sessionId) && activeRunIds.get(sessionId) !== payload.runId)) {
      await cancelBackgroundPreparation(sessionId, operationId, '会话或开关已变化，本次未停止会话。');
      return null;
    }
    if (!forced) return await sendBackgroundCompression(sessionId, operationId, providerId, seen, handoff);
    const stopped = await hostCall('host.chat.stop', { sessionId }, 4000).catch(() => null);
    if (needsNewSession(sessionId) || stopped?.accepted !== true) {
      await cancelBackgroundPreparation(sessionId, operationId, '已达轮数上限，宿主未确认停止。请手动发送 /compress。');
      return null;
    }
    const timer = setTimeout(() => {
      preparingCompactions.set(sessionId, null);
      void sendBackgroundCompression(sessionId, operationId, providerId);
    }, 4000);
    timer.unref();
    preparingCompactions.set(sessionId, async () => {
      clearTimeout(timer);
      preparingCompactions.delete(sessionId);
      await cancelBackgroundPreparation(sessionId, operationId, '会话已开始新一轮，未插入上次的压缩命令。');
    });
    scheduled = true;
    reportRecovery(sessionId, 'preparing', '已达轮数上限，正在准备压缩。');
    return { sessionId };
  } catch (_) {
    return skip('压缩状态读写失败，请手动发送 /compress。');
  } finally {
    if (!scheduled) preparingCompactions.delete(sessionId);
  }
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

function sessionIdForModelRegistration(headers, originalSessionId) {
  if (originalSessionId) return originalSessionId;
  return SESSION_HEADER_NAMES.some(name => headers?.[name] !== undefined) ? null : uniqueActiveSessionId();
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

function resetTurnStatsWindow(session) {
  const stats = session?.turnStats;
  if (!stats || typeof stats !== 'object' || Array.isArray(stats)) return;
  for (const bucket of Object.values(stats.byKey || {})) {
    if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) continue;
    bucket.window = (Number.isInteger(bucket.window) ? bucket.window : 0) + 1;
    for (const field of ['turns', 'successfulTurns', 'failedTurns', 'cancelledTurns', 'modelRequests', 'successfulRequests', 'failedRequests', 'cancelledRequests', 'toolCalls', 'successfulToolCalls', 'failedToolCalls', 'steps', 'workItems']) bucket[field] = 0;
    bucket.windowStartedAt = Date.now();
  }
  stats.processedTurnIds = [];
  stats.processedRequestIds = [];
  stats.processedToolCallIds = [];
  stats.processedToolResultIds = [];
}

function updateCompactionState(payload, confirmation, receipt = null) {
  return mutateCompaction(() => {
    const sessionId = typeof payload?.sessionId === 'string' && payload.sessionId.length <= 256 ? payload.sessionId : null;
    if (!sessionId) return null;
    const session = compactionSession(sessionId);
    const eventRunId = typeof payload?.runId === 'string' && payload.runId.length <= 256 ? payload.runId : null;
    if (confirmation) {
      const expected = receipt?.operation;
      if (expected && (backgroundCompactionSessions.get(sessionId) !== expected || expected.resumeCancelled ||
          session.pendingCompaction?.operationId !== expected.id || session.pendingCompaction.delivery !== 'sent' ||
          session.pendingCompaction.providerId !== expected.providerId || Date.now() - expected.startedAt >= confirmationTimeout)) return null;
      if (receipt?.manualId && session.pendingCompaction?.operationId !== receipt.manualId) return null;
      if (receipt?.failure && (recoveryStates.get(sessionId) !== receipt.failure || session.pendingCompaction ||
          sessionAssistantCounts.get(sessionId) !== receipt.observed)) return null;
      if (receipt?.checkedAfter && (session.pendingCompaction || session.lastConfirmedAt !== receipt.checkedAfter)) return null;
      if (eventRunId && (session.lastConfirmedRunId === eventRunId ||
          (session.pendingCompaction?.runId && session.pendingCompaction.runId !== eventRunId))) return null;
      if (receipt) receipt.pending = session.pendingCompaction;
      excludeCompactedRun(session, eventRunId);
      session.rounds = 0;
      session.observedRounds = 0;
      resetTurnStatsWindow(session);
      compactionData.roundFloors[sessionId] = { rounds: 0, lastActiveAt: session.lastActiveAt };
      session.lastConfirmedAt = new Date().toISOString();
      session.compactionGraceUntil = Date.now() + 10 * 60 * 1000;
      session.lastConfirmedRunId = eventRunId;
      session.lastConfirmedBackground = isBackgroundOperation(session.pendingCompaction?.operationId);
      session.pendingCompaction = null;
    } else {
      const runId = eventRunId ? sessionId + ':' + eventRunId : null;
      if (!runId || compactionData.processedRuns.includes(runId)) return null;
      compactionData.processedRuns.push(runId);
      if (compactionData.processedRuns.length > 512) compactionData.processedRuns.splice(0, compactionData.processedRuns.length - 512);
      session.lastRunId = eventRunId;
      const pending = session.pendingCompaction;
      // 撞限时先登记再停止，旧轮次的取消回调不能消费尚未发出的压缩任务。
      const manual = pending?.operationId?.startsWith('manual-');
      const pendingMatch = pending && !isBackgroundOperation(pending.operationId) && (!pending.runId || pending.runId === eventRunId) &&
        (!manual || (isCompactionWork(session, payload) && ['cancelled', 'canceled', 'error'].includes(payload.status)));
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

const compactionConfirmTimers = new Map();

function scheduleCompactionConfirm(sessionId, observation) {
  if (typeof sessionId !== 'string' || !sessionId) return;
  const existing = compactionConfirmTimers.get(sessionId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    compactionConfirmTimers.delete(sessionId);
    confirmCompactionByProxy(sessionId, observation).catch((error) => {
      void recordRuntimeLog('compaction-confirm-error', '压缩完成确认失败：' + toChineseError(error));
    });
  }, 3000);
  if (typeof timer.unref === 'function') timer.unref();
  compactionConfirmTimers.set(sessionId, timer);
}

function scheduleSummaryCheck(sessionId, operation, delay) {
  operation.summaryTimer = setTimeout(async () => {
    try {
      await verifyCompactionSummary(sessionId, operation);
    } catch (_) {
      void recordRuntimeLog('compaction-confirm-error', '交接摘要核验失败。');
    }
    if (!shuttingDown && backgroundCompactionSessions.get(sessionId) === operation &&
        Date.now() - operation.startedAt < confirmationTimeout) scheduleSummaryCheck(sessionId, operation, 15000);
  }, delay);
  operation.summaryTimer.unref();
}

async function freshCompactionSummary(sessionId, after) {
  const page = await hostCall('host.chat.listMessages', { sessionId, after, limit: 20 }, 2500).catch(() => null);
  if (page?.sessionId !== sessionId || page.hasMore !== false || !Array.isArray(page.messages)) return null;
  let summary = null;
  for (const message of page.messages) {
    if (!message || (message.sessionId && message.sessionId !== sessionId)) return null;
    if (message.isCompacted === true || (message.isContextSummary !== true && message.type !== 'agent.compaction')) continue;
    const stamp = message.timestamp ?? message.createdAt;
    const at = typeof stamp === 'number' ? stamp : Date.parse(stamp);
    if (at <= after) continue;
    const source = message.payload || message.data || message;
    const text = source.summary ?? source.content ?? source.text;
    if (summary || !Number.isFinite(at) || at > Date.now() || message.isError ||
        (message.role && !['assistant', 'system'].includes(String(message.role).toLowerCase())) ||
        typeof text !== 'string' || !text.trim()) return null;
    const id = message.runId || source.runId;
    summary = { runId: typeof id === 'string' && id.length <= 256 ? id : null };
  }
  return summary;
}

async function verifyCompactionSummary(sessionId, operation) {
  const current = () => !shuttingDown && backgroundCompactionSessions.get(sessionId) === operation &&
    !operation.resumeCancelled && Date.now() - operation.startedAt < confirmationTimeout;
  if (!current() || operation.checkingSummary) return false;
  operation.checkingSummary = true;
  try {
    const summary = await freshCompactionSummary(sessionId, operation.startedAt);
    if (!current() || !summary) return false;
    const state = await hostCall('host.chat.getRunState', { sessionId }, 2000).catch(() => null);
    if (!current() || state?.sessionId !== sessionId || state.run?.running !== false) return false;
    const runId = summary.runId || operation.compactRunId;
    return await confirmCompaction({ sessionId, runId: runId === operation.observed?.run?.id ? null : runId }, operation);
  } finally {
    operation.checkingSummary = false;
  }
}

async function confirmCompactionByProxy(sessionId, observation) {
  await loadCompactionData();
  const session = compactionData.sessions && compactionData.sessions[sessionId];
  const pending = session && session.pendingCompaction;
  // 交接续跑必须由宿主确认，不能把代理收到完整响应当成宿主已写入摘要。
  if (pending?.operationId?.startsWith('handoff-') || pending?.operationId !== observation.operationId ||
      sessionAssistantCounts.get(sessionId) !== observation.seen) return;
  if (isBackgroundOperation(pending?.operationId) && pending.delivery === 'sent' && !backgroundCompactionSessions.has(sessionId) && Date.now() - pending.startedAt < confirmationTimeout) {
    backgroundCompactionSessions.set(sessionId, { id: pending.operationId, providerId: pending.providerId || session.providerId });
  }
  return confirmCompaction({ sessionId, runId: null });
}

const retainedAssistantLimit = 45;

async function exceedsRetainedLimit(sessionId, current) {
  const ids = new Set();
  let before;
  while (current()) {
    const params = { sessionId, limit: 200 };
    if (before != null) params.before = before;
    const page = await hostCall('host.chat.listMessages', params, 2500).catch(() => null);
    if (page?.sessionId !== sessionId || !Array.isArray(page.messages) || typeof page.hasMore !== 'boolean') return null;
    let oldest = Infinity;
    for (const message of page.messages) {
      if (!message || (message.sessionId && message.sessionId !== sessionId)) return null;
      if (Number.isFinite(message.timestamp)) oldest = Math.min(oldest, message.timestamp);
      if (message.role !== 'assistant' || message.isCompacted || message.isContextSummary || message.isCompactionMarker ||
          message.isError || message.toolName || message.type === 'agent.compaction') continue;
      if (typeof message.id !== 'string' || !message.id) return null;
      ids.add(message.id);
    }
    if (ids.size > retainedAssistantLimit) return true;
    if (!page.hasMore) return false;
    // before 为排他毫秒游标；重读边界这一毫秒，避免同一时刻的记录被分到两页后漏算。
    if (!Number.isSafeInteger(oldest) || (before != null && oldest + 1 >= before)) return null;
    before = oldest + 1;
  }
  return null;
}

async function readHandoffTree(sessionId, call) {
  const result = await call('host.chat.listSessions', { includeSubagents: true, limit: 200 });
  const rows = result?.sessions;
  // 宿主没有会话列表翻页接口，满页不能证明子代理树完整。
  if (!Array.isArray(rows) || !rows.length || rows.length >= 200 || result.hasMore === true) return null;
  const sessions = new Map();
  for (const row of rows) {
    if (!validOverlaySessionId(row?.id) || sessions.has(row.id) ||
        (row.parentId != null && row.parentId !== '' && !validOverlaySessionId(row.parentId))) return null;
    sessions.set(row.id, row);
  }
  const root = sessions.get(sessionId);
  if (!root || root.parentId || root.subagentType) return null;
  for (const row of sessions.values()) {
    if (row.parentId && !sessions.has(row.parentId)) return null;
  }
  const tree = new Map([[sessionId, null]]);
  for (let size = 0; size !== tree.size;) {
    size = tree.size;
    for (const row of sessions.values()) {
      if (row.parentId && tree.has(row.parentId)) tree.set(row.id, row.parentId);
    }
  }
  return tree;
}

async function handoffRunStates(tree, call) {
  const states = await Promise.all([...tree.keys()].map(async sessionId => {
    const state = await call('host.chat.getRunState', { sessionId });
    return state?.sessionId === sessionId && typeof state.run?.running === 'boolean' ? [sessionId, state.run] : null;
  }));
  return states.every(Boolean) ? new Map(states) : null;
}

async function forwardHandoff(sessionId, operation, handoff, current) {
  const failed = message => reportRecovery(sessionId, 'failed', '压缩已完成，' + message + '，请手动续接。');
  if (handoff.text.length > 32000) return failed('交接超过 32000 字符，未创建新会话');
  const source = await hostCall('host.chat.getSession', { sessionId }, 2500).catch(() => null);
  const original = source?.session;
  if (!current()) return;
  if (original?.id !== sessionId || typeof original.providerId !== 'string' || !original.providerId.trim() ||
      typeof original.model !== 'string' || !original.model.trim()) return failed('无法核实原会话的供应商和模型');
  const unchanged = async () => {
    const window = await readResumeWindow(sessionId, operation.observed, operation);
    const record = window?.handoff;
    return current() && record?.id === handoff.id && record.at === handoff.at && record.text === handoff.text;
  };
  if (!await unchanged()) return reportRecovery(sessionId, 'unconfirmed', '原会话有新消息或交接已变化，未自动续接。');
  const resuming = resumingCompactions.get(sessionId);
  const active = activeRunIds.get(sessionId);
  if (original.parentId || original.subagentType ||
      (active && active !== operation.observed?.run?.id && active !== operation.compactRunId && active !== resuming?.runId)) {
    return failed('无法确认原主会话及任务归属，未创建新会话');
  }
  const deadline = Date.now() + 18000;
  const call = (method, params, timeout = 1800) => {
    const remaining = deadline - Date.now();
    return remaining > 0 ? hostCall(method, params, Math.min(timeout, remaining)).catch(() => null) : Promise.resolve(null);
  };
  const tree = await readHandoffTree(sessionId, call);
  if (!tree || !current()) return failed('无法完整核实原会话的子任务，未创建新会话');
  if ([...tree.keys()].some(id => handoffStops.has(id))) return failed('原任务已有停止操作，未创建新会话');
  const lease = { stopRequested: new Set() };
  const runs = new Map([...tree.keys()].map(id => [id, { id: activeRunIds.get(id), run: maintenanceRuns.get(id) }]));
  const stable = () => current() && !lease.changed && Date.now() < deadline && [...runs].every(([id, run]) =>
    handoffStops.get(id) === lease && activeRunIds.get(id) === run.id && maintenanceRuns.get(id) === run.run);
  const quiet = () => stable() && [...tree.keys()].every(id => !maintenanceRuns.get(id)?.tools.size && !maintenanceRuns.get(id)?.uncertain);
  const idle = async () => {
    const latest = await readHandoffTree(sessionId, call);
    if (!latest || latest.size !== tree.size || [...tree].some(([id, parent]) => !latest.has(id) || latest.get(id) !== parent)) return false;
    const states = await handoffRunStates(tree, call);
    return quiet() && states && [...states.values()].every(run => !run.running);
  };
  for (const id of tree.keys()) handoffStops.set(id, lease);
  try {
    const states = await handoffRunStates(tree, call);
    if (!states || !stable() || !await unchanged() || !stable()) return failed('无法核实原任务运行状态，未创建新会话');
    const sourceRun = states.get(sessionId);
    const sourceRunId = sourceRun.id || sourceRun.runId;
    if (sourceRunId && sourceRunId !== operation.observed?.run?.id && sourceRunId !== operation.compactRunId && sourceRunId !== resuming?.runId) {
      return failed('原主会话已切换任务，未停止新任务或创建新会话');
    }
    for (const id of tree.keys()) {
      const run = maintenanceRuns.get(id);
      if (run) cancelMaintenancePause(id, run);
      const seen = sessionAssistantCounts.get(id);
      if (seen) seen.waiting = false;
      waitingRetries.get(id)?.();
      const pending = compactionData.sessions[id]?.pendingCompaction;
      if (pending) pending.limitCancelled = true;
      const background = takeBackgroundCompaction(id);
      if (background) background.resumeCancelled = true;
      if (id !== sessionId) {
        const resume = resumingCompactions.get(id);
        if (resume) resume.cancelled = true;
      }
      clearTimeout(compactionConfirmTimers.get(id));
      compactionConfirmTimers.delete(id);
      const preparing = preparingCompactions.get(id);
      if (typeof preparing === 'function') await preparing();
    }
    await mutateCompaction(() => {
      for (const id of tree.keys()) {
        const pending = compactionData.sessions[id]?.pendingCompaction;
        if (pending) compactionData.sessions[id].pendingCompaction = null;
      }
      return sessionId;
    });
    const stopped = await Promise.all([...states].filter(([, run]) => run.running).map(async ([id]) => {
      if (!stable() || !await unchanged() || !stable()) return false;
      // 结束事件可能晚于等待回执，停止标记须保留至本轮交接结束。
      lease.stopRequested.add(id);
      const accepted = await call('host.chat.stop', { sessionId: id }, 2500);
      if (!stable() || accepted?.sessionId !== id || accepted.accepted !== true) return false;
      const result = await call('host.chat.waitForRun', { sessionId: id, timeoutMs: 2000 }, 2500);
      return stable() && result?.timedOut === false && result.run?.running === false &&
        (result.sessionId === undefined || result.sessionId === id);
    }));
    if (stopped.some(ok => !ok) || !await idle() || !await unchanged() || !quiet()) {
      return failed('未确认原主会话和全部子任务已停止，未创建新会话');
    }
    const created = await call('host.chat.createSession', {
      title: '聚流任务续接', mode: original.mode === 'plan' ? 'plan' : 'build',
    });
    if (!stable()) return;
    const target = created?.session;
    if (typeof target?.id !== 'string' || !target.id.trim() || target.id === sessionId) return failed('未能创建独立的新会话');
    if (target.providerId !== original.providerId || target.model !== original.model) return failed('新会话的供应商或模型不匹配');
    const [from, to, page] = await Promise.all([
      call('host.chat.getSession', { sessionId }),
      call('host.chat.getSession', { sessionId: target.id }),
      call('host.chat.listMessages', { sessionId: target.id, limit: 1 }),
    ]);
    if (!stable()) return;
    if (from?.session?.id !== sessionId || to?.session?.id !== target.id ||
        ![from.session, to.session].every(s => s.providerId === original.providerId && s.model === original.model)) {
      return failed('无法确认两边的供应商和模型仍相同');
    }
    if (page?.sessionId !== target.id || page.hasMore !== false || !Array.isArray(page.messages) || page.messages.length ||
        !await idle() || !await unchanged() || !quiet() || activeRunIds.has(target.id) || sessionAssistantCounts.has(target.id)) {
      return reportRecovery(sessionId, 'unconfirmed', '会话已有新消息、原任务未停稳或交接已变化，未自动续接。');
    }
    const sent = await call('host.chat.sendMessage', { sessionId: target.id, text: handoff.text });
    if (sent?.accepted !== true || sent.sessionId !== target.id) return failed('宿主未确认接收新会话交接');
    await reportRecovery(sessionId, 'continued', '原主会话和子任务已停止，完整交接已提交到同供应商、同模型的新会话。');
  } finally {
    for (const id of tree.keys()) if (handoffStops.get(id) === lease) handoffStops.delete(id);
  }
}

async function confirmCompaction(payload, verified = null, manual = null) {
  const { sessionId } = payload;
  const seen = sessionAssistantCounts.get(sessionId);
  const prior = backgroundCompactionSessions.get(sessionId);
  if (verified && prior !== verified) return false;
  if (prior?.compactRunId && prior.compactRunId !== prior.observed?.run?.id && payload.runId && payload.runId !== prior.compactRunId) return false;
  if (!verified && prior?.id.startsWith('handoff-') && (!payload.runId || payload.runId === prior.observed?.run?.id)) {
    return verifyCompactionSummary(sessionId, prior);
  }
  const session = compactionData.sessions[sessionId];
  const receipt = { operation: prior?.observed ? prior : verified, ...manual };
  // 宿主、摘要和代理可能先后确认同一次后台压缩。缺少任一轮次标识时，仅新摘要能证明又压缩了一次。
  if (!prior && !session?.pendingCompaction && session?.lastConfirmedBackground && Date.now() < session.compactionGraceUntil &&
      (!payload.runId || !session.lastConfirmedRunId)) {
    if (!seen && !payload.runId && !session.lastConfirmedRunId) return false;
    receipt.checkedAfter = session.lastConfirmedAt;
    const later = await freshCompactionSummary(sessionId, Date.parse(receipt.checkedAfter));
    if (!later || backgroundCompactionSessions.has(sessionId) || sessionAssistantCounts.get(sessionId) !== seen ||
        (later.runId && payload.runId && later.runId !== payload.runId)) return false;
  }
  if (!await updateCompactionState(payload, true, receipt)) return false;
  clearTimeout(compactionConfirmTimers.get(sessionId));
  compactionConfirmTimers.delete(sessionId);
  const pending = receipt.pending;
  if (pending?.operationId?.startsWith('manual-')) {
    void replyManualCompression(sessionId, pending.operationId, 'confirmed');
  }
  const queuedLimit = pending?.operationId?.startsWith('bg-') && pending.delivery === 'sent' && Number.isFinite(pending.limitAt);
  const operation = takeBackgroundCompaction(sessionId);
  const superseded = queuedLimit ? pending.limitSuperseded || (seen && seen.limitedOperation !== pending.operationId) :
    operation?.observed && operation.observed !== seen;
  if (!superseded && sessionAssistantCounts.get(sessionId) === seen) sessionAssistantCounts.delete(sessionId);
  if (queuedLimit) {
    recoveryStates.delete(sessionId);
    publishCompactionStatus(sessionId);
    await configLoad();
    const eligible = () => !needsNewSession(sessionId) && !pending.limitCancelled && !superseded && !shuttingDown &&
      !sessionAssistantCounts.has(sessionId) && autoProvider(pending.providerId)?.autoCompact &&
      Date.now() - pending.startedAt < confirmationTimeout;
    if (!eligible()) return false;
    const active = activeRunIds.get(sessionId);
    const safe = await readResumeWindow(sessionId, { at: pending.limitAt, run: seen?.run });
    if (!eligible() || active !== activeRunIds.get(sessionId)) return false;
    if (!safe) {
      void reportRecovery(sessionId, 'unconfirmed', '压缩已完成，有新消息或无法确认状态，未自动继续。');
      return false;
    }
    const sent = await sendRecoveryCommand(sessionId, '继续', pending.operationId, pending.providerId);
    void reportRecovery(sessionId, sent ? 'continued' : 'failed', sent ? '压缩已完成，已发送「继续」。' : '压缩已完成，宿主未确认续接，请手动发送「继续」。');
    return sent;
  }
  if (!operation || superseded) {
    if (superseded || ['failed', 'unconfirmed'].includes(recoveryStates.get(sessionId)?.state)) recoveryStates.delete(sessionId);
    publishCompactionStatus(sessionId);
    return false;
  }
  const active = activeRunIds.get(sessionId);
  const forced = operation.id.startsWith('limit-');
  const resuming = { runId: payload.runId || operation.compactRunId || active, cancelled: false };
  const current = () => !needsNewSession(sessionId) && !shuttingDown && !manuallyStopped && !resuming.cancelled && !operation.resumeCancelled && !sessionAssistantCounts.has(sessionId) &&
    activeRunIds.get(sessionId) === active && autoProvider(operation.providerId)?.autoCompact &&
    pending?.operationId === operation.id && pending.delivery === 'sent' && Date.now() - pending.startedAt < confirmationTimeout;
  if (!current()) {
    recoveryStates.delete(sessionId);
    publishCompactionStatus(sessionId);
    return false;
  }
  resumingCompactions.set(sessionId, resuming);
  void reportRecovery(sessionId, 'resuming', '压缩已确认，正在检查是否已有新的任务。');
  try {
    const source = forced ? { at: pending.startedAt, run: seen?.run } : operation.observed;
    const window = source && await readResumeWindow(sessionId, source, forced ? null : operation);
    if (!window || !current()) return false;
    if (window.handoff) {
      const overLimit = await exceedsRetainedLimit(sessionId, current);
      if (overLimit === null || !current()) return false;
      if (overLimit) {
        await forwardHandoff(sessionId, operation, window.handoff, current);
        return false;
      }
      if (!await readResumeWindow(sessionId, source, operation) || !current()) return false;
    }
    if (!await sendRecoveryCommand(sessionId, '继续', operation.id, operation.providerId)) {
      reportRecovery(sessionId, 'failed', '压缩已完成，宿主未确认续接，请手动发送「继续」。');
      return false;
    }
    reportRecovery(sessionId, 'continued', '压缩已完成，已发送「继续」。');
    return true;
  } finally {
    if (resumingCompactions.get(sessionId) === resuming) {
      resumingCompactions.delete(sessionId);
      if (recoveryStates.get(sessionId)?.state === 'resuming') {
        void reportRecovery(sessionId, 'unconfirmed', '压缩已完成，会话已变化或无法确认状态，未自动继续。');
      }
    }
  }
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
      if (isBackgroundOperation(args.operationId) && needsNewSession(args.sessionId)) {
        result = { ok: true, acquired: false, status: 'needs_new_session' };
        return args.sessionId;
      }
      if (isBackgroundOperation(args.operationId) && (Date.now() < session.compactionGraceUntil || Date.now() - session.lastBackgroundCompactAt < 120000)) {
        result = { ok: true, acquired: false, status: 'cooldown' };
        return args.sessionId;
      }
      if (args.operationId.startsWith('manual-') && session.lastManualRequest === args.operationId) {
        result = { ok: true, acquired: false, status: 'duplicate' };
        return args.sessionId;
      }
      if (pending && pending.operationId === args.operationId) {
        result = { ok: true, acquired: true, status: 'already_registered', delivery: pending.delivery || 'unknown', bound: !!pending.runId };
        return args.sessionId;
      }
      if (pending && Date.now() - pending.startedAt < confirmationTimeout) {
        result = { ok: true, acquired: false, status: 'pending' };
        return args.sessionId;
      }
      if (args.operationId.startsWith('manual-')) session.lastManualRequest = args.operationId;
      session.pendingCompaction = { operationId: args.operationId, startedAt: Date.now(), runId: null, delivery: 'unknown' };
      if (isBackgroundOperation(args.operationId)) session.pendingCompaction.providerId = sessionAssistantCounts.get(args.sessionId)?.providerId;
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
        if (isBackgroundOperation(args.operationId)) session.lastBackgroundCompactAt = Date.now();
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
  nativeCompactInterval: 90,
  nativeCompactBackground: true,
  removeHeaders: ['host', 'content-length', 'connection', 'accept-encoding', 'transfer-encoding'],
};

let config = Object.assign({}, DEFAULT_CONFIG);


const PROFILES = {
  codex: {
    label: 'Codex CLI',
    userAgent: providers.codexUserAgent(),
    headers: {
      originator: 'codex_cli_rs',
      'accept': 'text/event-stream',
    },
    rewrite: (body, url) => {
      // Codex 走 /v1/responses。若请求体是 chat 格式，原样放过；若已是 responses 格式则补齐字段
      if (url.indexOf('/responses') >= 0 && body && typeof body === 'object') {
        if (!body.instructions) {
          body.instructions = 'You are Codex, based on GPT-5. You are running as a coding agent in the Codex CLI on a user\'s computer.';
        }
        if (body.store === undefined) body.store = false;
        if (body.stream === undefined && !compactionRequestKind(body)) body.stream = true;
        if (body.include === undefined) body.include = ['reasoning.encrypted_content'];
        if (body.parallel_tool_calls === undefined) body.parallel_tool_calls = true;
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
    userAgent: providers.codexUserAgent(),
    headers: {},
    rewrite: (body) => body,
  },
};

const stats = {
  startedAt: null,
  requests: 0,
  inFlight: 0,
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
  incompleteReasons: {},
  lastIncomplete: null,
  recent: [],
};

let lastReturnedModel = null;
let statusTimer = null;
function publishStatus() {
  if (statusTimer) return;
  statusTimer = setTimeout(() => {
    statusTimer = null;
    const current = overlaySessionId ? compactionStatusFor(overlaySessionId) : compactionStatus;
    const payload = {
      running: !!server,
      port: listeningPort,
      localBaseUrl: listeningPort ? `http://${displayHost()}:${listeningPort}/v1` : null,
      defaultProviderId: config.defaultProviderId,
      sessionId: overlaySessionId,
      compaction: { ...current, model: sessionModelStatus(current.sessionId) },
      sessionModel: sessionModelStatus(current.sessionId),
      stats: { ...statsForDisplay(), runtimeLogs: runtimeLogs.slice(-10).reverse(), recent: stats.recent.slice(0, 20).map((entry) => ({ ...entry })) }
    };
    const recentModelsPromise = Promise.resolve()
      .then(() => telemetry.recent())
      .then((items) => {
        const latest = Array.isArray(items) && items.length ? items[0] : null;
        const pick = (value) => (typeof value === 'string' && value && value !== 'unknown' ? value : null);
        return {
          request: latest ? pick(latest.modelId) : null,
          response: lastReturnedModel?.name ?? null,
          responseSource: lastReturnedModel?.source ?? 'none',
        };
      })
      .catch(() => ({ request: null, response: lastReturnedModel?.name ?? null, responseSource: lastReturnedModel?.source ?? 'none' }));
    void Promise.all([telemetry.summary(), recentModelsPromise, overlayPrefLoad()]).then(([summary, recentModels]) => {
      if (payload.sessionId !== overlaySessionId) return;
      payload.overlayActive = overlayActive;
      payload.overlayAlways = overlayAlways;
      payload.telemetry = summary;
      sendEvent('proxy.status.changed', payload);
      if (overlayActive) {
        const overlayState = { pluginVersion: PLUGIN_VERSION, running: payload.running, port: payload.port, localBaseUrl: payload.localBaseUrl, defaultProviderId: payload.defaultProviderId, sessionId: overlaySessionId, compaction: payload.compaction, sessionModel: payload.sessionModel, stats: { requests: payload.stats.requests, forwarded: payload.stats.forwarded, upstreamErrors: payload.stats.upstreamErrors, inFlight: payload.stats.inFlight, clientErrors: payload.stats.clientErrors, lastError: payload.stats.lastError }, recentModels, telemetry: summary };
        void hostCall('host.overlay.postMessage', { surface: 'runtime-panel', payload: { type: 'state', payload: overlayState } }).catch(() => {});
      }
    }).catch(() => {});
  }, 100);
  statusTimer.unref();
}



function pushRecent(entry) {
  if (!Number.isFinite(entry.ms)) entry.ms = Math.max(0, Date.now() - Date.parse(entry.ts));
  stats.recent.unshift(entry);
  if (stats.recent.length > 30) stats.recent.length = 30;
  publishStatus();
}

let server = null;
let listeningPort = null;
let startPromise = null;
let overlayActive = false;
let overlaySessionId = null;
let overlayTitleRequest = 0;
let overlaySelectionRequest = 0;
const overlayRuns = new Map();

function followOverlaySession(sessionId) {
  overlaySelectionRequest++;
  if (sessionId !== overlaySessionId) overlayTitleRequest++;
  overlaySessionId = sessionId;
}

function overlayTitleOf(session, sessionId, knownSessions) {
  if (!session || (session.id && session.id !== sessionId) || (session.sessionId && session.sessionId !== sessionId)) return '';
  for (const value of [session.title, session.name]) {
    if (typeof value !== 'string') continue;
    const title = value.replace(/\s+/g, ' ').trim();
    if (title && title !== sessionId && !knownSessions?.has(title) && !UUID_SESSION.test(title) && !/^(main|subagent|unknown|[a-f\d]{24,})$/i.test(title)) return title.slice(0, 120);
  }
  return '';
}

async function replyManualCompression(sessionId, requestId, status) {
  const payload = { type: 'manualCompress', sessionId, requestId, status };
  await hostCall('host.overlay.postMessage', { surface: 'runtime-panel', payload }, 2500).catch(() => {});
  return { ok: status === 'sent' || status === 'confirmed', status };
}

const checkingFailedSessions = new WeakSet();

function checkManualSummary(sessionId, manual, startedAt, delay = 5000) {
  const current = () => !shuttingDown && compactionData.sessions[sessionId]?.pendingCompaction?.operationId === manual.manualId &&
    (!manual.failure || (recoveryStates.get(sessionId) === manual.failure && sessionAssistantCounts.get(sessionId) === manual.observed)) &&
    Date.now() - startedAt < confirmationTimeout;
  const timer = setTimeout(async () => {
    if (!current()) {
      if (manual.failure) checkingFailedSessions.delete(manual.failure);
      return;
    }
    try {
      const summary = await freshCompactionSummary(sessionId, startedAt);
      if (summary && current()) {
        const state = await hostCall('host.chat.getRunState', { sessionId }, 2000);
        if (current() && state?.sessionId === sessionId && state.run?.running === false) {
          await confirmCompaction({ sessionId, runId: summary.runId }, null, manual);
        }
      }
    } catch (_) { /* 下一次仅核实摘要，不重发命令。 */ }
    if (current()) checkManualSummary(sessionId, manual, startedAt, 15000);
    else if (manual.failure) checkingFailedSessions.delete(manual.failure);
  }, delay);
  timer.unref();
}

async function sendOverlayCompression({ sessionId, requestId }) {
  if (!validOverlaySessionId(sessionId) || typeof requestId !== 'string' || !/^manual-[a-z0-9-]{4,64}$/.test(requestId)) return { ok: false };
  const reply = status => replyManualCompression(sessionId, requestId, status);
  const current = () => sessionId === (overlaySessionId || compactionStatus.sessionId);
  const busy = () => ['queued', 'waitingTools', 'handoff', 'protecting', 'preparing', 'pending', 'retrying', 'resuming']
    .includes(compactionStatusFor(sessionId).recovery?.state) || preparingCompactions.has(sessionId) || backgroundCompactionSessions.has(sessionId);
  if (!current()) return reply('stale');
  if (busy()) return reply('busy');
  const register = (action, extra) => registerCompactionRun({ sessionId, operationId: requestId, action, ...extra });
  const lease = await register('start').catch(() => null);
  if (!lease) return reply('unavailable');
  if (!lease.acquired || lease.status !== 'registered') return reply('busy');
  const cancel = async status => {
    await register('cancel', { delivery: 'not_sent' }).catch(() => {});
    return reply(status);
  };
  if (!current()) return cancel('stale');
  if (busy()) return cancel('busy');
  const pending = compactionData.sessions[sessionId]?.pendingCompaction;
  if (pending?.operationId !== requestId || !Number.isFinite(pending.startedAt)) return cancel('unavailable');
  const { startedAt } = pending;
  const result = await hostCall('host.chat.sendMessage', { sessionId, text: '/compress' }, 10000)
    .catch(error => ['CHAT_UI_UNAVAILABLE', 'CHAT_BUSY'].includes(error.code) ? { accepted: false } : null);
  if (result?.accepted === false) return cancel('rejected');
  const sent = result?.accepted === true && result.sessionId === sessionId;
  if (sent) await register('sent').catch(() => {});
  checkManualSummary(sessionId, { manualId: requestId }, startedAt);
  return reply(sent ? 'sent' : 'unknown');
}

async function sendOverlayTitle({ sessionId, requestId }) {
  const current = () => overlaySessionId || compactionStatus.sessionId;
  if (typeof sessionId !== 'string' || !sessionId || sessionId !== current() || !Number.isSafeInteger(requestId)) return { ok: false };
  const ticket = ++overlayTitleRequest;
  const stale = () => ticket !== overlayTitleRequest || sessionId !== current();
  const result = await hostCall('host.chat.getSession', { sessionId }, 2500).catch(() => null);
  if (stale()) return { ok: false };
  let title = overlayTitleOf(result?.session ?? result, sessionId);
  if (!title) {
    const list = await hostCall('host.chat.listSessions', { includeSubagents: true, limit: 200 }, 2500).catch(() => null);
    if (stale()) return { ok: false };
    const sessions = Array.isArray(list) ? list : list?.sessions;
    if (Array.isArray(sessions)) title = overlayTitleOf(sessions.find(item => (item?.id ?? item?.sessionId) === sessionId), sessionId);
  }
  await hostCall('host.overlay.postMessage', { surface: 'runtime-panel', payload: { type: 'sessionTitle', sessionId, requestId, title } });
  return { ok: true };
}

function validOverlaySessionId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 256 && id === id.trim() && !/[\x00-\x1f\x7f]/.test(id);
}

function overlayParentId(item, id) {
  const parent = item.parentSessionId ?? item.parentId ?? item.parent_session_id ?? item.parentSession?.id;
  return validOverlaySessionId(parent) && parent !== id ? parent : null;
}

function observeOverlayRun(payload, running) {
  const { sessionId, runId, scope, agentName } = payload;
  if (!validOverlaySessionId(sessionId) || typeof runId !== 'string' || !runId || runId.length > 256) return;
  const previous = overlayRuns.get(sessionId);
  if (previous && !running && previous.runId !== runId && previous.running) return;
  if (previous?.runId === runId && running && !previous.running) return;
  overlayRuns.delete(sessionId);
  overlayRuns.set(sessionId, {
    runId, running,
    scope: scope === 'main' || scope === 'subagent' ? scope : previous?.scope,
    parentSessionId: overlayParentId(payload, sessionId) ?? previous?.parentSessionId,
    agentName: overlayTitleOf({ title: agentName }, sessionId) || previous?.agentName,
  });
  if (overlayRuns.size > 512) overlayRuns.delete(overlayRuns.keys().next().value);
}

async function workspaceSessions(includeSubagents) {
  const result = await hostCall('host.chat.listSessions', { includeSubagents, limit: 200 }, 2500);
  const items = Array.isArray(result) ? result : result?.sessions;
  if (!Array.isArray(items)) throw new Error('未取得会话列表');
  const sessions = new Map();
  for (const item of items.slice(0, 200)) {
    const id = item?.id ?? item?.sessionId;
    if (!validOverlaySessionId(id) || (item.sessionId != null && item.sessionId !== id)) continue;
    if (item.deleted === true || item.isDeleted === true || item.deletedAt || item.status === 'deleted') continue;
    if (!sessions.has(id)) sessions.set(id, item);
  }
  return sessions;
}

async function overlaySessionList() {
  const items = await workspaceSessions(true);
  const sessions = Array.from(items, ([sessionId, item]) => {
    const observed = overlayRuns.get(sessionId);
    const parent = overlayParentId(item, sessionId) ?? observed?.parentSessionId ?? null;
    let scope = item.scope;
    if (scope !== 'main' && scope !== 'subagent') {
      scope = parent || item.isSubagent === true ? 'subagent' : item.isSubagent === false ? 'main' : observed?.scope || 'unknown';
    }
    const parentSessionId = scope === 'main' ? null : parent;
    const title = overlayTitleOf(item, sessionId, items) || overlayTitleOf({ title: item.agentName, name: observed?.agentName }, sessionId, items);
    const count = sessionAssistantCounts.get(sessionId)?.count;
    const running = [item.running, item.run?.running, item.isRunning].find(value => typeof value === 'boolean');
    return {
      sessionId, title, scope, parentSessionId,
      assistantCount: Number.isSafeInteger(count) && count >= 0 ? count : null,
      running: running ?? null,
    };
  });
  const unknownScope = sessions.filter(item => item.scope === 'unknown');
  const mainList = unknownScope.length ? workspaceSessions(false).catch(() => null) : null;
  const unchecked = sessions.filter(item => item.running === null);
  const current = unchecked.find(item => item.sessionId === overlaySessionId);
  const batch = current ? [current, ...unchecked.filter(item => item !== current)] : unchecked;
  await Promise.all(batch.slice(0, 4).map(async item => {
    const { sessionId } = item;
    const observed = overlayRuns.get(sessionId);
    const state = await hostCall('host.chat.getRunState', { sessionId }, 1200).catch(() => null);
    if (observed === overlayRuns.get(sessionId) && state?.sessionId === sessionId && typeof state.run?.running === 'boolean') item.running = state.run.running;
  }));
  const mains = await mainList;
  if (mains) {
    for (const item of unknownScope) item.scope = mains.has(item.sessionId) ? 'main' : 'subagent';
  }
  for (const item of unchecked) item.running ??= overlayRuns.get(item.sessionId)?.running ?? null;
  return { sessions, threshold: config.nativeCompactInterval };
}

async function sendOverlaySessions({ type, requestId, sessionId }) {
  if (!Number.isSafeInteger(requestId)) return { ok: false };
  const ticket = type === 'sessionSelect' ? ++overlaySelectionRequest : null;
  const payload = { type, requestId, ok: false };
  try {
    await configLoad();
    if (type === 'sessionList') {
      Object.assign(payload, await overlaySessionList(), { ok: true });
    } else if (validOverlaySessionId(sessionId)) {
      await loadCompactionData();
      const items = await workspaceSessions(true);
      if (ticket === overlaySelectionRequest && items.has(sessionId)) {
        const compaction = compactionStatusFor(sessionId);
        followOverlaySession(sessionId);
        Object.assign(payload, { ok: true, sessionId, compaction });
        publishStatus();
      }
    }
  } catch (_) {}
  try {
    await hostCall('host.overlay.postMessage', { surface: 'runtime-panel', payload });
    return { ok: payload.ok };
  } catch (_) { return { ok: false }; }
}

let overlayEnabled = false;
let overlayAlways = false;
let overlayId = null;
let overlayPrefPromise = null;
let overlayQueue = Promise.resolve();
let overlayRetryScheduled = false;

function parseOverlayPrefs(text) {
  const prefs = text ? JSON.parse(text) : null;
  return { enabled: prefs?.enabled === true, overlayAlways: prefs?.overlayAlways === true };
}

function overlayPrefLoad() {
  if (!overlayPrefPromise) {
    overlayPrefPromise = overlayStore.read().then(parseOverlayPrefs).then((prefs) => {
      overlayEnabled = prefs.enabled;
      overlayAlways = prefs.overlayAlways;
    }).catch(() => {});
  }
  return overlayPrefPromise;
}

async function overlayPrefSave(changes) {
  const saved = await overlayStore.update((text) => ({ ...parseOverlayPrefs(text), ...changes }));
  const prefs = parseOverlayPrefs(saved);
  overlayEnabled = prefs.enabled;
  overlayAlways = prefs.overlayAlways;
}

function queueOverlay(action) {
  const result = overlayQueue.then(overlayPrefLoad).then(action);
  overlayQueue = result.catch(() => {});
  return result;
}

function markOverlayOpen(id) {
  if (typeof id === 'string' && id.trim()) overlayId = id;
  overlayActive = true;
}

function markOverlayClosed() {
  overlaySelectionRequest++;
  overlayTitleRequest++;
  overlayId = null;
  overlayActive = false;
}

async function createOverlay() {
  const info = await hostCall('host.overlay.create', { surface: 'runtime-panel', visibilityPolicy: overlayAlways ? 'always' : 'foreground' });
  if (info?.ok === false) throw new Error('宿主未创建悬浮窗，请检查悬浮窗权限');
  markOverlayOpen(info?.overlayId);
}

async function closeOverlay() {
  const result = await hostCall('host.overlay.close', { surface: 'runtime-panel' });
  if (result?.ok === false) throw new Error('宿主未关闭悬浮窗，请重试');
  markOverlayClosed();
}

async function updateOverlayPolicy(always) {
  if (!overlayId) throw new Error('未取得悬浮窗标识');
  const visibilityPolicy = always ? 'always' : 'foreground';
  const result = await hostCall('host.overlay.update', { overlayId, visibilityPolicy }, 3000);
  if (result?.ok === false || (result?.visibilityPolicy && result.visibilityPolicy !== visibilityPolicy)) throw new Error('宿主未应用悬浮窗显示范围');
}

async function setOverlayAlways(enabled) {
  if (overlayActive) {
    try {
      await updateOverlayPolicy(enabled);
    } catch (_) {
      if (enabled && !overlayAlways && overlayId) {
        const reverted = await updateOverlayPolicy(false).then(() => true, () => false);
        if (reverted) throw new Error('悬浮窗切换失败，已恢复仅在 AiCode 内显示');
      }
      throw new Error('悬浮窗可能仍在其他应用上显示，请先关闭悬浮窗再重试');
    }
  }
  try {
    await overlayPrefSave({ overlayAlways: enabled });
  } catch (_) {
    if (overlayActive && enabled && !overlayAlways) {
      try {
        await updateOverlayPolicy(false);
      } catch (_) {
        try { await closeOverlay(); }
        catch (_) { throw new Error('保存失败，悬浮窗可能仍在其他应用上显示，请立即关闭悬浮窗'); }
        throw new Error('保存失败，已关闭悬浮窗，请重新设置显示范围');
      }
    }
    throw new Error('悬浮窗显示范围保存失败，重启可能恢复原设置，请重试');
  }
  return { ok: true, overlayAlways };
}

async function toggleOverlay(args, openOnly = false) {
  await configLoad();
  if (typeof args.sessionId === 'string' && args.sessionId.length > 0 && args.sessionId.length <= 256) followOverlaySession(args.sessionId);
  if (overlayActive && openOnly) return;
  if (overlayActive) await closeOverlay();
  else await createOverlay();
  try { await overlayPrefSave({ enabled: overlayActive }); }
  catch (_) { throw new Error('悬浮窗启停状态保存失败，重启可能恢复原设置，请重试'); }
  return { ok: true, overlayActive };
}

async function restoreOverlay() {
  if (!overlayEnabled) return { created: false, reason: 'disabled' };
  if (overlayActive) return { created: false, reason: 'active' };
  try {
    await createOverlay();
    overlayRetryScheduled = false;
    publishStatus();
    return { created: true };
  } catch (error) {
    overlayActive = false;
    const message = String((error && error.message) || error);
    if (!overlayRetryScheduled && !/OVERLAY_NOT_AUTHORIZED|OVERLAY_SYSTEM_PERMISSION_MISSING/.test(message)) {
      overlayRetryScheduled = true;
      const timer = setTimeout(() => { overlayRetryScheduled = false; void queueOverlay(restoreOverlay); }, 3000);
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

function buildUpstreamHeaders(req, profile, cfg = config, codexRequestIdentity = null) {
  const config = cfg;
  const inbound = req?.headers && typeof req.headers === 'object' ? req.headers : {};
  const out = {};
  const isCodex = profile === PROFILES.codex;
  const identity = isCodex ? (codexRequestIdentity || codexIdentity.codexIdentity(inbound)) : null;
  const codexIdentityStrip = config.codexIdentityStrip !== false;
  for (const [k, v] of Object.entries(inbound)) {
    const lower = k.toLowerCase();
    if (config.removeHeaders.indexOf(lower) >= 0) continue;
    if (config.stripStainless && lower.indexOf('x-stainless') === 0) continue;
    if (lower === 'authorization' || lower === 'x-api-key') continue;
    // 逐跳代理凭据永远不发往源站，不受入站头剥离开关影响
    if (lower === 'proxy-authorization') continue;
    // 本地鉴权头不能泄露给上游；authorization / x-api-key 已在上一行无条件剥离
    if (config.authEnabled && config.authMode === 'header'
      && lower === String(config.authHeader || 'x-api-key').toLowerCase()) continue;
    if (isCodex && codexIdentityStrip && !codexIdentity.INBOUND_HEADER_ALLOWLIST.has(lower)) continue;
    // Codex 身份/控制头一律由代理由生成，入站同名头不转发（即便关闭了白名单剥离）
    if (isCodex && /^(x-codex-|session-id$|thread-id$|x-client-request-id$|originator$|x-openai-subagent$)/.test(lower)) continue;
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
  if (profile === PROFILES.codex || profile === PROFILES.custom) {
    out['user-agent'] = providers.codexUserAgent(config.codexVersion);
  }
  if (isCodex) {
    out['accept'] = 'text/event-stream';
    out['originator'] = 'codex_cli_rs';
    out['session-id'] = identity.sessionId;
    out['thread-id'] = identity.threadId;
    out['x-client-request-id'] = identity.threadId;
    out['x-codex-window-id'] = identity.windowId;
    out['x-codex-turn-metadata'] = identity.turnMetadata;
    out['x-codex-exclude'] = 'tools,usage.attribution';
    out['x-codex-exclude-stream-fields'] = 'delta.sequence_number,reasoning.added.encrypted_content';
    out['x-codex-beta-features'] = 'remote_compaction_v2';
    out['x-codex-installation-id'] = identity.installationId;
    const replayTurnState = codexIdentity.turnState(config.id, config.upstream, identity.key);
    if (replayTurnState) out['x-codex-turn-state'] = replayTurnState;
    if (codexRequestIdentity && codexRequestIdentity.subagent) out['x-openai-subagent'] = codexRequestIdentity.subagent;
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

function rememberCodexTurnState(response, codexId, cfg) {
  if (!codexId || !cfg || !response || !response.headers) return;
  const value = response.headers['x-codex-turn-state'];
  if (typeof value === 'string' && value) codexIdentity.rememberTurnState(cfg.id, cfg.upstream, codexId.key, value);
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

function shouldRewrite(reqUrl, cfg) {
  if (cfg.rewriteBody && /\/(chat\/completions|responses|messages|completions)(?:\?|$)/.test(reqUrl)) return true;
  return cfg.profile === 'codex' && /\/responses(?:\?|$)/.test(reqUrl);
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
// 真实 response.completed 事件带整段 output（含 reasoning/工具调用），远超 64 KiB；
// 这里放宽到 2 MiB 以便仍能解析 usage，再超就只留事件头做终态判定。
const MAX_TELEMETRY_EVENT_BYTES = 2 * 1024 * 1024;
const TELEMETRY_EVENT_HEAD_CHARS = 4096;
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
  let eventHead = '';
  let eventCount = 0;
  let oversizedEvents = 0;
  let lastType = '';
  let droppedLines = 0;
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
    if (type) lastType = String(type).slice(0, 64);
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

  // 事件体被截断（超过上限）时不能 JSON.parse，只按事件头/事件名做终态判定，
  // 避免正常结束的长回复被误判成 incomplete。
  function inspectOversizedEvent() {
    const head = eventHead;
    const typeMatch = /"type"\s*:\s*"([^"]{1,64})"/.exec(head);
    const type = typeMatch ? typeMatch[1] : eventName;
    if (type) lastType = String(type).slice(0, 64);
    if (protocol === 'responses') {
      if (type === 'response.completed') responseCompletedEvent = true;
    } else if (protocol === 'messages') {
      if (type === 'message_stop') messageStoppedEvent = true;
    } else if (protocol === 'chat') {
      if (/"finish_reason"\s*:\s*"/.test(head)) terminalEvent = true;
    } else if (protocol === 'gemini') {
      if (/"finishReason"\s*:\s*"/.test(head)) terminalEvent = true;
    }
  }

  function dispatchEvent() {
    if (dataLines.length || eventOversized) eventCount += 1;
    if (!eventOversized && dataLines.length) {
      const data = dataLines.join('\n');
      if (protocol === 'chat' && data.trim() === '[DONE]') terminalEvent = true;
      inspectEvent(data);
    } else if (eventOversized && (eventHead || eventName)) {
      inspectOversizedEvent();
    }
    eventBytes = 0;
    eventOversized = false;
    dataLines = [];
    eventHead = '';
    eventName = '';
  }

  function rememberEventHead(fieldValue) {
    if (eventHead.length >= TELEMETRY_EVENT_HEAD_CHARS) return;
    eventHead += String(fieldValue).slice(0, TELEMETRY_EVENT_HEAD_CHARS - eventHead.length);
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
        if (!eventOversized) {
          rememberEventHead(fieldValue);
          oversizedEvents += 1;
        }
        eventOversized = true;
        dataLines = [];
      } else if (!eventOversized) {
        rememberEventHead(fieldValue);
        dataLines.push(fieldValue);
      }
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
          droppedLines += 1;
          if (!eventOversized) {
            rememberEventHead(line);
            oversizedEvents += 1;
          }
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
    get trace() {
      return { events: eventCount, lastEventType: lastType || null, oversizedEvents, droppedLines };
    },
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
  const record = { method: req.method, url: req.url.split(/[?#]/)[0], ts: new Date(startedAt).toISOString() };
  publishStatus();
  let notForwardedRecorded = false;
  const notForwarded = () => {
    if (notForwardedRecorded) return;
    notForwardedRecorded = true;
    stats.notForwardedRequests++;
  };
  let upstreamAttemptStarted = false;
  let forwardingFinished = false;
  function finishForwarding() {
    if (!upstreamAttemptStarted || forwardingFinished) return;
    forwardingFinished = true;
    stats.inFlight--;
    publishStatus();
  }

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
      compacted: stats.compacted,
      incompleteReasons: { ...stats.incompleteReasons },
      lastIncomplete: stats.lastIncomplete,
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
    record.target = target.origin + target.pathname;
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
  let compactionRequestSessionId = null;
  let compactionObservation = null;
  let requestObservation = null;
  res.on('close', abortUpstream);

  function finishTelemetry({ outcome, upstreamStatus = null, localErrorKind = null, upstreamProtocol = 'unknown', responseContentType = null, responseModelId = null, stream = false, headersMs = null, firstBodyByteMs = null, firstContentMs = null, usage = UNKNOWN_TELEMETRY_USAGE, complete = false, transport = null }) {
    finishForwarding();
    if (!telemetryIdPromise || telemetryFinalized) return;
    telemetryFinalized = true;
    if (compactionRequestSessionId && outcome !== 'success' &&
        compactionObservation?.operationId === backgroundCompactionSessions.get(compactionRequestSessionId)?.id) {
      const reason = upstreamStatus >= 400 ? `上游返回 ${upstreamStatus}` : '响应中断或未完成';
      void failBackgroundCompaction(compactionRequestSessionId, `自动压缩失败：${reason}，请检查会话后重试。`);
    }
    const completedAt = Date.now();
    const elapsedTotalMs = monotonicElapsedMs(monotonicStartedAt);
    record.ms = elapsedTotalMs;
    if (upstreamProtocol !== 'unknown') record.upstreamProtocol = upstreamProtocol;
    if (transport?.targetIpSource === 'direct_socket_peer') record.connection = 'direct';
    else if (transport?.proxyPeerIp || ['connect_target_local_dns', 'proxy_target_unresolved'].includes(transport?.targetIpSource)) record.connection = 'proxy';
    if (complete && usage.totalTokens?.known === true) record.tokens = usage.totalTokens.tokens;
    const resolvedModel = resolveResponseModel(responseModelId, headerResponseModelId, mappedModelId);
    const responseModelSource = resolvedModel.responseModelSource;
    const effectiveResponseModelId = telemetrySafeModel(resolvedModel.responseModelId);
    if (responseModelSource === 'response' || responseModelSource === 'header') {
      const name = normalizeModelId(effectiveResponseModelId, 'unknown');
      if (!/^(unknown|__redacted__)$/i.test(name) && effectiveResponseModelId.trim() !== '未知') {
        record.actualModel = name;
        lastReturnedModel = { name, source: responseModelSource };
      }
    }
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
        responseModelId: effectiveResponseModelId,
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
    let codexId = null;
    let headers = buildUpstreamHeaders(req, profile, cfg, codexId);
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
    if (profile === PROFILES.codex && !codexId) {
      const priorContentType = headers['content-type'];
      codexId = codexIdentityFor(req.headers, parsedBody);
      headers = buildUpstreamHeaders(req, profile, cfg, codexId);
      if (priorContentType) headers['content-type'] = priorContentType;
      if (bodyBuf?.length) headers['content-length'] = String(bodyBuf.length);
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
          record.target = target.origin + target.pathname;
          rerouted = true;
        }
        if (parsedBody.model !== matched.model) {
          parsedBody.model = matched.model;
          bodyBuf = Buffer.from(JSON.stringify(parsedBody), 'utf8');
          rerouted = true;
        }
        if (rerouted) {
          if (profile === PROFILES.codex) codexId = codexIdentityFor(req.headers, parsedBody);
          headers = buildUpstreamHeaders(req, profile, cfg, codexId);
          headers['content-type'] = 'application/json';
          delete headers['content-encoding'];
          headers['content-length'] = String(bodyBuf.length);
        }
      }
    }
    // 归一化会移除 system 等字段，路由、统计和撞限恢复必须复用同一次判定。
    const compactionRequest = compactionRequestKind(parsedBody);
    // 服务端续接标记可能在格式归一化时移除，不能把部分历史转交给其他模型。
    const partialHistory = !!(parsedBody?.previous_response_id || parsedBody?.conversation ||
      (Array.isArray(parsedBody?.input) && parsedBody.input.some(item => item?.type === 'item_reference')));
    const archive = compactionRequest && req.method === 'POST' && !explicitProvider && cfg.archiveProvider !== '' &&
      typeof parsedBody.model === 'string' && parsedBody.model && !partialHistory &&
      /\/(responses|chat\/completions|messages)\/?$/.test(req.url.split('?')[0]);
    if (requestedModelId === null) requestedModelId = parsedBody && typeof parsedBody.model === 'string' && parsedBody.model ? parsedBody.model : null;
    if (!archive) {
      cfg.token = await selectToken(cfg, parsedBody, req);
      cfg.tokenId = cfg.token ? cfg.apiKeys.find((key) => key.value === cfg.token)?.id || null : null;
    }
    const rewritten = shouldRewrite(req.url, cfg) && parsedBody;
    headers = buildUpstreamHeaders(req, profile, cfg, codexId);
    if (rewritten) { delete headers['content-encoding']; headers['content-type'] = 'application/json'; }
    const originalSessionId = resolveSessionId(req.headers, parsedBody);
    if (originalSessionId && !compactionLoaded) await loadCompactionData().catch(() => {});
    let codexBodyDirty = false;
    let hostCompactionAggregate = false;
    if (parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)
      && profile === PROFILES.codex && /\/responses\/?$/.test(String(req.url || '').split('?')[0])) {
      if (!codexId) codexId = codexIdentityFor(req.headers, parsedBody);
      if (compactionRequest && codexId) {
        codexId.subagent = 'compact';
        headers['x-openai-subagent'] = 'compact';
      }
      const guardSessionId = originalSessionId;
      if (compactionRequest && guardSessionId) {
        compactionRequestSessionId = guardSessionId;
        const operation = backgroundCompactionSessions.get(guardSessionId);
        const seen = sessionAssistantCounts.get(guardSessionId);
        compactionObservation = { seen, operationId: compactionData.sessions[guardSessionId]?.pendingCompaction?.operationId };
        if (operation?.id.startsWith('handoff-') && operation.observed === seen && operation.id === compactionObservation.operationId) {
          operation.compactRunId = activeRunIds.get(guardSessionId);
        }
      }
      const inboundWantsStream = parsedBody.stream === true;
      const normalized = codexBody.normalizeCodexResponsesBody(parsedBody, codexId, cfg);
      if (normalized.changed) codexBodyDirty = true;
      // 宿主压缩请求不带 stream（按 JSON 读响应）；上游只吃流式时照常流式请求，回给宿主前聚合成 JSON
      if (compactionRequest && !inboundWantsStream) hostCompactionAggregate = true;
    }
    const shouldInjectCodexInstructions = cfg.profile === 'codex' && req.method === 'POST'
      && String(req.url || '').split('?')[0] === '/v1/responses' && !cfg.rewriteBody
      && parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)
      && (!Object.hasOwn(parsedBody, 'instructions') || parsedBody.instructions === '');
    if (shouldInjectCodexInstructions) parsedBody.instructions = "You are Codex, based on GPT-5. You are running as a coding agent in the Codex CLI on a user's computer.";
    if (res.destroyed) { notForwarded(); return; }
    const path = req.url.split('?')[0];
    if (req.method === 'POST' && originalSessionId && parsedBody && /\/(responses|chat\/completions|messages)\/?$/.test(path) && !compactionRequest) {
      const active = maintenanceRuns.get(originalSessionId);
      if ((active?.pause && !active.pause.closed) || (active?.stopAccepted && !active.finished && sessionAssistantCounts.get(originalSessionId)?.waiting)) {
        notForwarded();
        res.writeHead(409, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: { type: 'maintenance_pause', message: '正在等待本轮暂停确认。' } }));
      }
      const queued = compactionData.sessions[originalSessionId]?.pendingCompaction;
      const previousLimit = sessionAssistantCounts.get(originalSessionId)?.limitedOperation || (queued?.limitAt && queued.operationId);
      requestObservation = rememberAssistantCount(originalSessionId, parsedBody, cfg.id, partialHistory);
      if (previousLimit) await cancelQueuedResume(originalSessionId, previousLimit, false);
      const action = await prepareMaintenance(originalSessionId, requestObservation, parsedBody, path, res);
      if (action === 'stopped') {
        notForwarded();
        if (res.destroyed) return;
        res.writeHead(409, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: { type: 'maintenance_pause', message: '已请求暂停当前任务以压缩上下文。' } }));
      }
      if (action === 'hint') codexBodyDirty = true;
    }
    if (codexBodyDirty || shouldInjectCodexInstructions) {
      bodyBuf = Buffer.from(JSON.stringify(parsedBody), 'utf8');
      headers['content-type'] = 'application/json';
      delete headers['content-encoding'];
      headers['content-length'] = String(bodyBuf.length);
    }
    if (res.destroyed) { notForwarded(); return; }
    const isStream = !!(parsedBody && parsedBody.stream);
    let streamCompatibilityUpgrade = false;
    upstreamAttemptStarted = true;
    stats.forwardingAttempts++;
    stats.inFlight++;
    res.once('close', finishForwarding);
    publishStatus();
    let upstreamRes;
    if (archive) {
      const attempt = await requestArchive(req, cfg, parsedBody, codexId, hostCompactionAggregate, abortController.signal);
      if (attempt.cfg.id !== cfg.id || attempt.model !== parsedBody.model) {
        record.compactionArchiveRoute = attempt.cfg.id + '/' + attempt.model;
      }
      cfg = attempt.cfg;
      target = attempt.target;
      upstreamRes = attempt.response;
      record.providerId = cfg.id;
      record.target = target.origin + target.pathname;
      parsedBody.model = attempt.model;
    }
    // 最终选定的模型仅作响应缺失时的后备。
    const upstreamModelId = parsedBody && typeof parsedBody.model === 'string' && parsedBody.model ? parsedBody.model : null;
    mappedModelId = upstreamModelId && upstreamModelId !== requestedModelId ? upstreamModelId : null;
    record.profile = cfg.profile;
    record.userAgent = headers['user-agent'];
    record.stream = isStream || streamCompatibilityUpgrade;

    const modelId = normalizeModelId(telemetrySafeModel(requestedModelId), 'unknown');
    if (modelId !== 'unknown' && modelId !== '__redacted__') record.modelId = modelId;
    record.upstreamProtocol = telemetryProtocolFor(target, cfg);
    telemetryIdPromise = telemetry.begin({
      startedAt,
      providerId: cfg.id,
      modelId,
      requestedModelId,
      method: req.method,
      endpoint: String(req.url || '').split('?')[0],
      inboundProtocol: 'http/' + req.httpVersion,
      requestedStream: !!parsedBody?.stream,
    }).catch(() => null);
    if (!archive) {
      upstreamRes = await passthroughRequest(req, target, headers, bodyBuf, isStream ? 600000 : 0, cfg, abortController.signal);
      if (profile === PROFILES.codex) rememberCodexTurnState(upstreamRes, codexId, cfg);
    }
    const upstreamProtocol = telemetryProtocolFor(target, cfg);
    let responseContentType = String(upstreamRes.headers['content-type'] || '');
    const failoverStatuses = new Set([401, 402, 403, 429]);
    if (!archive && failoverStatuses.has(upstreamRes.statusCode) && !isContinuationRequest(parsedBody, req.url)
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
        headers = buildUpstreamHeaders(req, profile, cfg, codexId);
        headers['content-type'] = 'application/json';
        delete headers['content-encoding'];
        if (bodyBuf) headers['content-length'] = String(bodyBuf.length);
        failovers.push({ from: failed.statusCode, keyId: nextKey.id });
        try {
          upstreamRes = await passthroughRequest(req, target, headers, bodyBuf, isStream ? 600000 : 0, cfg, abortController.signal);
          if (profile === PROFILES.codex) rememberCodexTurnState(upstreamRes, codexId, cfg);
        } catch (_) {
          upstreamRes = syntheticBodyResponse(failed, failed.body || Buffer.from('{}'), { ...(failed.headers || {}), 'content-length': String((failed.body || Buffer.from('{}')).length) });
          upstreamRes.statusCode = failed.statusCode;
          break;
        }
        responseContentType = String(upstreamRes.headers['content-type'] || '');
      }
      if (failovers.length) record.keyFailovers = failovers;
    }
    if (!archive && hostCompactionAggregate && upstreamRes.statusCode >= 200 && upstreamRes.statusCode < 300
      && responseContentType.includes('text/event-stream')) {
      try {
        const aggregated = await aggregateResponsesSse(upstreamRes);
        const jsonHeaders = { ...(upstreamRes.headers || {}), 'content-type': 'application/json; charset=utf-8', 'content-length': String(aggregated.length) };
        delete jsonHeaders['transfer-encoding'];
        delete jsonHeaders['content-encoding'];
        upstreamRes = syntheticBodyResponse(upstreamRes, aggregated, jsonHeaders);
        responseContentType = String(upstreamRes.headers['content-type'] || '');
        streamCompatibilityUpgrade = true;
      } catch (e) {
        const fallback = Buffer.from(JSON.stringify({ error: { code: 'compaction_aggregate_failed', message: '压缩响应聚合失败：' + e.message } }), 'utf8');
        upstreamRes = syntheticBodyResponse({ statusCode: 502, transport: null }, fallback, { 'content-type': 'application/json; charset=utf-8', 'content-length': String(fallback.length) });
        upstreamRes.statusCode = 502;
        responseContentType = 'application/json; charset=utf-8';
      }
    }
    if (!archive && upstreamRes.statusCode === 400 && !isStream && parsedBody && typeof parsedBody === 'object'
      && /(^|\/)responses\/?$/.test(String(req.url || '').split('?')[0])) {
      const originalHeaders = { ...(upstreamRes.headers || {}) };
      try {
        const originalBody = await bufferErrorResponse(upstreamRes);
        if (streamRequired(originalBody) && !historyRejected(originalBody.toString('utf8'))) {
          const retryBody = Buffer.from(JSON.stringify({ ...parsedBody, stream: true }), 'utf8');
          const retryHeaders = buildUpstreamHeaders(req, profile, cfg, codexId);
          retryHeaders['content-type'] = 'application/json';
          retryHeaders.accept = 'text/event-stream';
          delete retryHeaders['content-encoding'];
          retryHeaders['content-length'] = String(retryBody.length);
          const retry = await passthroughRequest(req, target, retryHeaders, retryBody, 600000, cfg, abortController.signal);
          if (profile === PROFILES.codex) rememberCodexTurnState(retry, codexId, cfg);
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
    if (upstreamRes.statusCode >= 400 && upstreamRes.statusCode < 500 && parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)) {
      let turnLimitBody = null;
      try { turnLimitBody = await bufferErrorResponse(upstreamRes); } catch (_) {}
      if (turnLimitBody) {
        let turnLimitText = '';
        try { turnLimitText = decodeBody(turnLimitBody, upstreamRes.headers).toString('utf8'); } catch (_) { turnLimitText = turnLimitBody.toString('utf8'); }
        if (upstreamRes.statusCode === 400 && historyRejected(turnLimitText)) {
          const latest = originalSessionId && sessionAssistantCounts.get(originalSessionId);
          const currentRequest = requestObservation && latest === requestObservation && requestObservation.run === maintenanceRuns.get(originalSessionId);
          const currentCompression = compactionObservation && latest === compactionObservation.seen &&
            compactionObservation.operationId === compactionData.sessions[originalSessionId]?.pendingCompaction?.operationId;
          if (currentRequest || currentCompression) await stopHistoryRecovery(originalSessionId);
        } else if (isTurnLimitErrorText(turnLimitText)) {
          record.turnLimitError = true;
          const turnLimitSession = originalSessionId;
          const blocked = compactionRequest ? '压缩请求不能递归恢复' : !turnLimitSession ? '会话标识缺失或冲突' :
            profile !== PROFILES.codex ? '当前连接类型不支持' : !requestObservation ? '未登记普通请求' :
            sessionAssistantCounts.get(turnLimitSession) !== requestObservation || !requestObservation.waiting ? '请求已结束或已被替代' : null;
          void recordRuntimeLog('turn-limit-error', blocked ? `上游报告轮数上限，${blocked}，本次请求不启动自动恢复。` : '上游报告轮数上限，检查自动恢复条件。', { assistantCount: requestObservation?.count ?? null });
          if (!blocked &&
              !await noteLimitDuringCompression(turnLimitSession, cfg.id, requestObservation)) {
            if (sessionAssistantCounts.get(turnLimitSession) === requestObservation && requestObservation.waiting) {
              await maybeBackgroundNativeCompact({ sessionId: turnLimitSession, providerId: cfg.id }, true);
            }
          }
        }
        upstreamRes = syntheticBodyResponse(upstreamRes, turnLimitBody, { ...(upstreamRes.headers || {}), 'content-length': String(turnLimitBody.length) });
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
      if (parsedBody && typeof parsedBody.model === 'string' && !compactionRequest) {
        await loadCompactionData();
        await rememberSessionModel(sessionIdForModelRegistration(req.headers, originalSessionId), cfg.id, parsedBody.model);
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
      if (outcome === 'incomplete') record.incompleteReason = lastIncompleteReasonFor(parsedTelemetry, telemetryObserver, transportComplete);
      stats.forwardingOutcomes++;
      if (outcome === 'success') stats.forwarded++;
      else if (outcome === 'aborted') stats.upstreamAborted++;
      else if (outcome === 'incomplete') {
        stats.upstreamIncomplete++;
        recordIncompleteOutcome({
          reason: !transportComplete ? 'transport_incomplete'
            : parsedTelemetry.protocolComplete === false
              ? (telemetryObserver.trace.oversizedEvents > 0 ? 'event_oversized' : (telemetryObserver.trace.events === 0 ? 'no_sse_events' : 'missing_terminal_event'))
              : 'incomplete',
          record, url: req.url, providerId: cfg.id, contentType: responseContentType, isSse,
          protocolComplete: parsedTelemetry.protocolComplete, trace: telemetryObserver.trace,
          statusCode: upstreamRes.statusCode,
        });
      }
      // 分块返回成功不表示所有块已完成，须等宿主持久化摘要。
      if (compactionRequest && upstreamRes.statusCode < 400 && outcome === 'success') {
        if (compactionRequestSessionId && compactionRequest !== 'block') {
          scheduleCompactionConfirm(compactionRequestSessionId, compactionObservation);
        } else {
          // 无会话头的分块只能触发复查；必须由失败会话自身的新摘要证明成功。
          const id = originalSessionId || overlaySessionId;
          const failure = recoveryStates.get(id);
          if (!needsNewSession(id) && failure?.state === 'failed' && failure.at <= startedAt && !checkingFailedSessions.has(failure) &&
              !compactionData.sessions[id]?.pendingCompaction) {
            checkingFailedSessions.add(failure);
            checkManualSummary(id, { failure, observed: sessionAssistantCounts.get(id) }, startedAt);
          }
        }
      }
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
      pushRecent(record);
      try { res.end(); } catch (e) {}
    });
    upstreamRes.on('error', (e) => {
      if (telemetryFinalized) return;
      record.error = 'stream error: ' + e.message;
      stats.lastError = { at: new Date().toISOString(), message: toChineseError(e) };
      const outcome = upstreamRes.statusCode >= 400 ? 'failed' : abortController.signal.aborted ? 'aborted' : 'incomplete';
      record.outcome = outcome;
      stats.forwardingOutcomes++;
      if (outcome === 'aborted') stats.upstreamAborted++;
      else if (outcome === 'incomplete') {
        stats.upstreamIncomplete++;
        recordIncompleteOutcome({ reason: 'stream_error', record, url: req.url, providerId: cfg.id, contentType: responseContentType, isSse, statusCode: upstreamRes.statusCode, error: e.message });
      }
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
        else if (outcome === 'incomplete') {
          stats.upstreamIncomplete++;
          recordIncompleteOutcome({ reason: 'transport_incomplete', record, url: req.url, providerId: cfg.id, contentType: responseContentType, isSse, statusCode: upstreamRes.statusCode });
        }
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
        pushRecent(record);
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
    codexVersion: cfg.codexVersion,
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
    const { sessionId, runId, status } = payload;
    const cancelled = status === 'cancelled' || status === 'canceled';
    const resuming = resumingCompactions.get(sessionId);
    if (cancelled && resuming && runId && runId === resuming.runId && !handoffStops.get(sessionId)?.stopRequested.has(sessionId)) resuming.cancelled = true;
    const run = maintenanceRuns.get(sessionId);
    if (run && run.id === runId) {
      run.finished = true;
      run.finishedStatus = status;
    }
    observeOverlayRun(payload, false);
    const seen = sessionAssistantCounts.get(sessionId);
    await countTurnEvent(payload);
    const manualId = compactionData.sessions[sessionId]?.pendingCompaction?.operationId;
    const accepted = await updateCompactionState(payload, false);
    if (accepted && manualId?.startsWith('manual-') && isCompactionWork(compactionData.sessions[sessionId], payload) &&
        ['cancelled', 'canceled', 'error'].includes(status) && !compactionData.sessions[sessionId]?.pendingCompaction) {
      void replyManualCompression(sessionId, manualId, 'interrupted');
    }
    const operation = backgroundCompactionSessions.get(sessionId);
    const cancelledCompression = cancelled && operation && !operation.id.startsWith('limit-');
    // 压缩轮通常不计入普通任务，但用户取消时必须撤销它的续接登记。
    if (!accepted || (activeRunIds.has(sessionId) && activeRunIds.get(sessionId) !== runId) ||
        sessionAssistantCounts.get(sessionId) !== seen || (!cancelledCompression && isCompactionWork(compactionData.sessions[sessionId], payload))) {
      return { logs: ['压缩观测：忽略重复或非当前任务的结束事件'] };
    }
    if (run && run.id === runId && !run.pause && !run.stopAttempted && run.handoff?.deadline && !run.maintenanceCancelled) {
      if (status === 'success') {
        if (run.handoff.closed) {
          run.handoff.closed = false;
          run.handoff.deadline = Date.now() + maintenanceWaitTimeout;
        }
        run.handoff.finishedStatus = status;
        scheduleMaintenanceHandoff(sessionId, run);
      } else cancelMaintenancePause(sessionId, run);
      return { logs: ['压缩观测：原任务已结束，等待交接与空闲核验后压缩'] };
    }
    if (run?.pause && run.id === runId) {
      const pause = run.pause;
      if (!pause.closed) {
        if ((status !== 'success' && !pause.stopRequested) || !['success', 'cancelled', 'canceled', 'error'].includes(status)) {
          failMaintenancePause(sessionId, run, '原任务已取消或失败，未自动发送压缩命令。');
        } else {
          pause.finishedStatus = status;
          await checkMaintenancePause(sessionId, run);
        }
      }
      return { logs: ['压缩观测：已记录原任务结束，确认会话空闲后压缩'] };
    }
    const handoff = run && run.id === runId && seen?.run === run && seen.waiting && seen.handoff && !run.tools.size && !run.uncertain;
    const stopped = cancelled && handoff && seen.stop && await seen.stop;
    if (stopped && !run.pause) {
      clearTimeout(run.handoff?.timer);
      if (run.handoff) run.handoff.closed = true;
      const pause = {
        record: { empty: true }, natural: true, legacy: true, attempts: 1,
        accepted: true, stopRequested: true, finishedStatus: status, deadline: run.stopRequestedAt + 15000,
      };
      run.pause = pause;
      pause.timeout = setTimeout(() => {
        if (maintenanceRuns.get(sessionId) === run && !pause.closed) {
          failMaintenancePause(sessionId, run, '未确认原任务已停止，未发送压缩命令，请检查后手动压缩。');
        }
      }, Math.max(0, pause.deadline - Date.now()));
      pause.timeout.unref();
      await checkMaintenancePause(sessionId, run);
      return { logs: ['压缩观测：已收到停止结束事件，核验会话空闲后压缩'] };
    }
    if (cancelled && !stopped) {
      waitingRetries.get(sessionId)?.();
      if (seen) seen.waiting = false;
      const pending = compactionData.sessions[sessionId]?.pendingCompaction;
      if (pending?.limitAt) await cancelQueuedResume(sessionId, pending.operationId, true);
      if (cancelledCompression && !pending?.limitAt && backgroundCompactionSessions.get(sessionId) === operation) {
        operation.resumeCancelled = true;
        await failBackgroundCompaction(sessionId, '任务已取消，不再自动续接。');
      }
    }
    if (seen?.stage && !stopped) seen.stage = null;
    const lastRecovery = recoveryStates.get(sessionId);
    if (status === 'success' && ['continued', 'failed', 'unconfirmed'].includes(lastRecovery?.state)) recoveryStates.delete(sessionId);
    publishCompactionStatus(sessionId);
    let background = null;
    try {
      if ((!cancelled || stopped) && sessionAssistantCounts.get(sessionId) === seen && (!run || maintenanceRuns.get(sessionId) === run)) {
        background = await maybeBackgroundNativeCompact(payload);
      }
    } catch (error) { await recordRuntimeLog('background-compact-error', error); }
    return { logs: [background ? '压缩观测：已记录会话轮数；后台监控已向会话发送 /compress' : '压缩观测：已记录会话轮数'] };
  },
  'hooks.compactionToolStarted': async (payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { logs: ['统计观测：忽略无效 tool.started 事件'] };
    trackMaintenanceTool(payload, true);
    await countToolEvent(payload, true);
    return { logs: ['统计观测：已记录一次工具调用'] };
  },
  'hooks.compactionToolFinished': async (payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { logs: ['统计观测：忽略无效 tool.finished 事件'] };
    trackMaintenanceTool(payload, false);
    await countToolEvent(payload);
    return { logs: ['统计观测：已记录一次工具调用结果'] };
  },
  'hooks.compactionRequestFinished': async (payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { logs: ['统计观测：忽略无效 request.finished 事件'] };
    const run = maintenanceRuns.get(payload.sessionId);
    // 先登记回查，再异步写统计；结束事件可能在统计写入期间到达。
    if (run && run.id === payload.runId && ['success', 'completed'].includes(payload.status)) {
      if (run.finishedStatus === 'success' && run.handoff) run.handoff.finishedStatus = 'success';
      scheduleMaintenanceHandoff(payload.sessionId, run);
    }
    await countRequestEvent(payload);
    return { logs: ['统计观测：已记录一次模型请求'] };
  },
  'hooks.compactionConfirmed': async (payload) => {
    if (!payload || payload.compacted !== true) return { logs: ['压缩观测：事件未提供 compacted=true，未标记成功'] };
    const confirmedSessionId = typeof payload?.sessionId === 'string' && payload.sessionId.length > 0 && payload.sessionId.length <= 256 ? payload.sessionId : null;
    const continued = confirmedSessionId && await confirmCompaction(payload);
    return { logs: [continued ? '压缩观测：已收到 agent.compaction 的 compacted=true 确认，并已发送「继续」' : '压缩观测：已收到 agent.compaction 的 compacted=true 确认'] };
  },
  'hooks.boot': async (payload = {}) => {
    try {
      const sessionId = typeof payload?.sessionId === 'string' && payload.sessionId.length > 0 && payload.sessionId.length <= 256 ? payload.sessionId : null;
      if (sessionId && payload.scope === 'subagent' && typeof payload.runId === 'string' && payload.runId &&
          payload.runId.length <= 256 && !handoffStops.has(sessionId)) {
        // 启动事件未公开可靠父关系，新增子代理出现时撤销在途交接。
        for (const lease of new Set(handoffStops.values())) lease.changed = true;
      }
      if (sessionId) observeOverlayRun(payload, true);
      if (sessionId && payload.scope !== 'subagent') followOverlaySession(sessionId);
      if (sessionId && typeof payload.runId === 'string' && payload.runId && activeRunIds.get(sessionId) !== payload.runId) {
        clearMaintenanceTimers(maintenanceRuns.get(sessionId));
        activeRunIds.delete(sessionId);
        activeRunIds.set(sessionId, payload.runId);
        maintenanceRuns.set(sessionId, { id: payload.runId, tools: new Set(), completedTools: 0 });
        if (activeRunIds.size > 512) {
          const oldest = activeRunIds.keys().next().value;
          activeRunIds.delete(oldest);
          clearMaintenanceTimers(maintenanceRuns.get(oldest));
          maintenanceRuns.delete(oldest);
        }
        const seen = sessionAssistantCounts.get(sessionId);
        if (seen) seen.waiting = false;
        waitingRetries.get(sessionId)?.();
        await preparingCompactions.get(sessionId)?.();
      }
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
      const overlay = await queueOverlay(restoreOverlay);
      if (sessionId) publishStatus();
      return { ok: true, ...r, overlay };
    } catch (e) {
      void recordRuntimeLog('boot-error', e);
      return { ok: false, note: toChineseError(e) };
    }
  },
  'hooks.stop': async () => {
    markOverlayClosed();
    shuttingDown = true;
    for (const run of maintenanceRuns.values()) clearMaintenanceTimers(run);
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
    for (const run of maintenanceRuns.values()) clearMaintenanceTimers(run);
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
    const keys = ['port', 'host', 'autoStart', 'authEnabled', 'authMode', 'authToken', 'authUser', 'authPass', 'authHeader', 'providerApiKey', 'defaultProviderId', 'nativeCompactInterval', 'nativeCompactBackground'];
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
    if (!Number.isInteger(next.nativeCompactInterval) || next.nativeCompactInterval < 1 || next.nativeCompactInterval > 1000) throw new Error('原生压缩轮数阈值必须是 1 到 1000 的整数');
    if (typeof next.nativeCompactBackground !== 'boolean') throw new Error('nativeCompactBackground 必须为布尔值');
    const restart = next.port !== config.port || next.host !== config.host;
    const resume = next.autoStart && !config.autoStart;
    await cfgSave(next);
    config = next;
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
    await overlayPrefLoad();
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
      overlayAlways,
      sessionId: requestedSessionId,
      compaction: requestedCompaction,
      sessionModel: requestedCompaction.model,
      stats: Object.assign(statsForDisplay(), { runtimeLogs: runtimeLogs.slice(-10).reverse(), recent: stats.recent.slice(0, 20) }),
      telemetry: await telemetry.summary(),
      config: publicConfig(),
      profiles: Object.keys(PROFILES).map((k) => ({ id: k, label: PROFILES[k].label, userAgent: PROFILES[k].userAgent })),
      codexLatestVersion: providers.CODEX_LATEST_VERSION,
      codexVersions: providers.CODEX_VERSION_OPTIONS,
    };
  },
  'overlay.message': async (args) => {
    const message = args.payload || args.message || args;
    if (message.type === 'manualCompress') return sendOverlayCompression(message);
    if (message.type === 'sessionTitle') return sendOverlayTitle(message);
    if (message.type === 'sessionList' || message.type === 'sessionSelect') return sendOverlaySessions(message);
    if (message.type === 'ready') {
      markOverlayOpen(message.overlayId ?? args.overlayId);
      publishStatus();
      return { ok: true };
    }
    if (message.type === 'closed') {
      markOverlayClosed();
      publishStatus();
      return { ok: true };
    }
    return { ok: false };
  },
  'ui.overlay.bindSession': async ({ sessionId, slot }) => {
    if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 256) throw new Error('未取得当前会话。');
    await loadCompactionData();
    if (slot === 'chat.session.menu') {
      await queueOverlay(() => toggleOverlay({ sessionId }, true)).finally(publishStatus);
    } else {
      followOverlaySession(sessionId);
      publishStatus();
    }
    return { ok: true, message: '聚流已跟随此会话' };
  },
  'ui.overlay.toggle': (args = {}) => queueOverlay(() => toggleOverlay(args)).finally(publishStatus),
  'ui.overlay.setAlways': async ({ enabled }) => {
    if (typeof enabled !== 'boolean') throw new Error('悬浮窗显示范围开关必须为布尔值');
    return queueOverlay(() => setOverlayAlways(enabled)).finally(publishStatus);
  },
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
    stats.incompleteReasons = {};
    stats.lastIncomplete = null;
    publishStatus();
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
  const overlayMessage = params.handler === 'overlay.message' && (params.args?.payload || params.args?.message || params.args);
  const overlayAction = ['sessionList', 'sessionSelect', 'manualCompress'].includes(overlayMessage?.type);
  if ((overlayAction || params.handler === 'ui.telemetry.query' || params.handler === 'ui.compactionRun' || params.handler === 'ui.overlay.bindSession' || params.handler === 'ui.overlay.setAlways') && method !== 'ui.invoke') {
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