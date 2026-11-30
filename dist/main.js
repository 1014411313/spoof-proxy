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
const providers = require('./providers');
const compact = require('./compact');
const { redact } = require('./redact');
const keyCursors = new Map();
const { ModelCatalog } = require('./models');
const modelCatalog = new ModelCatalog(fetchModels);
const responseKeys = new Map();
const backgroundSummaries = new Map();
const backgroundSummaryWarnings = new Map();
const backgroundSummaryPending = new Map();
const BACKGROUND_LIMIT = 48;
const MAX_BACKGROUND_SUMMARIES = 8;
const MAX_RUNTIME_LOGS = 100;

async function fetchModels(cfg, token) {
  const profile = PROFILES[cfg.profile] || PROFILES.codex;
  const headers = buildUpstreamHeaders({ headers: {} }, profile, { ...cfg, token });
  headers.accept = 'application/json';
  const target = buildTargetUrl('/v1/models', cfg);
  const response = await sendRequest(target, 'GET', headers, null, cfg, 15000);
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
  return modelCatalog.choose(cfg, body?.model, req.headers['x-aicode-session-id'] || req.headers['session-id'] || req.headers.session_id);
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

function reportStartupError(error) {
  stats.lastError = { at: new Date().toISOString(), message: '启动失败：' + error.message };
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
    stats.lastError = { at: new Date().toISOString(), message: '读取运行日志失败：' + error.message };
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
    stats.lastError = { at: new Date().toISOString(), message: '写入运行日志失败：' + String(failure.message || failure) };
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
function httpsRequestFresh(opts, onResponse, onError, bodyBuf) {
  let retried = false;
  let current = null;
  let timeout = null;
  const retryable = ['GET', 'HEAD', 'OPTIONS'].includes(String(opts.method || 'GET').toUpperCase());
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
    if (timeout) req.setTimeout(timeout.ms, timeout.cb);
    if (bodyBuf && bodyBuf.length) req.write(bodyBuf);
    req.end();
  };
  attempt();
  return {
    setTimeout: (ms, cb) => {
      timeout = { ms, cb };
      if (current) current.setTimeout(ms, cb);
    },
    destroy: (e) => { if (current) current.destroy(e); },
  };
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
      reject(new Error('host call timeout: ' + method));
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
  if (message.error) entry.reject(Object.assign(new Error(message.error.message || 'host error'), { code: message.error.code }));
  else entry.resolve(message.result);
}

const { ConfigStore } = require('./config-store');
const configStore = new ConfigStore(process.env.AICODE_DATA_DIR, hostCall, 'config.json', {
  validate: (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || (Object.hasOwn(value, 'providers') && !Array.isArray(value.providers))) throw new Error('磁盘配置格式无效，拒绝覆盖');
  },
});
const runtimeLogStore = new ConfigStore(process.env.AICODE_DATA_DIR, hostCall, 'runtime-logs.json');
let runtimeLogs = [];
let runtimeLogsLoaded = false;
let runtimeLogQueue = Promise.resolve();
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
    config = providers.migrateConfig(Object.assign({}, DEFAULT_CONFIG, stored), Object.keys(PROFILES));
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
    userAgent: 'codex_cli_rs/0.46.0 (Mac OS 15.0; arm64) terminal',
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
    userAgent: 'codex_cli_rs/0.46.0 (Mac OS 15.0; arm64) terminal',
    headers: {},
    rewrite: (body) => body,
  },
};

const stats = {
  startedAt: null,
  requests: 0,
  forwarded: 0,
  clientErrors: 0,
  upstreamErrors: 0,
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
      stats: { ...stats, lastError: stats.lastError ? { ...stats.lastError } : null, runtimeLogs: runtimeLogs.slice(-10).reverse(), recent: stats.recent.slice(0, 20).map((entry) => ({ ...entry })) },
    };
    sendEvent('proxy.status.changed', payload);
    if (overlayActive) {
      const overlayState = { running: payload.running, port: payload.port, localBaseUrl: payload.localBaseUrl, defaultProviderId: payload.defaultProviderId, stats: { requests: payload.stats.requests, forwarded: payload.stats.forwarded, upstreamErrors: payload.stats.upstreamErrors, compacted: payload.stats.compacted, trimmed: payload.stats.trimmed || 0, lastError: payload.stats.lastError } };
      void hostCall('host.overlay.postMessage', { surface: 'runtime-panel', payload: { type: 'state', payload: overlayState } }).catch(() => {});
    }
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
    return { created: false, reason: message };
  }
}

async function cfgSave(value = config) {
  await configStore.write(JSON.stringify(value, null, 2));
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
    if (e.code === 'ERR_BUFFER_TOO_LARGE') throw Object.assign(new Error('decoded request body exceeds 16 MiB'), { statusCode: 413 });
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
        const error = Object.assign(new Error('request body exceeds 16 MiB'), { statusCode: 413 });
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
      const out = profile.rewrite(parsed, req.url || '');
      const text = JSON.stringify(out);
      return { raw: Buffer.from(text, 'utf8'), json: out };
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
function connectTunnel(target, proxy) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: proxy.host,
      port: proxy.port,
      method: 'CONNECT',
      path: target.hostname + ':' + (target.port || 443),
      headers: proxy.auth ? { 'proxy-authorization': 'Basic ' + proxy.auth } : {},
    });
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        return fail(new Error('proxy CONNECT failed: ' + res.statusCode));
      }
      settled = true;
      resolve(socket);
    });
    req.on('error', fail);
    req.setTimeout(30000, () => {
      req.destroy(new Error('proxy connect timeout'));
    });
    req.end();
  });
}

// DNS 缓存：此环境下 dns.lookup 极慢，解析一次后按 TTL 复用，避免每请求重复解析
const dnsCache = new Map();
const dnsInflight = new Map();
const DNS_TTL = 10 * 60 * 1000;
const DNS_NEG_TTL = 30 * 1000;

function resolveHost(hostname) {
  const literal = hostname.replace(/^\[|\]$/g, '');
  if (require('net').isIP(literal)) return Promise.resolve(literal);
  if (hostname === 'localhost') return Promise.resolve('127.0.0.1');
  const cached = dnsCache.get(hostname);
  const now = Date.now();
  if (cached && cached.expires > now) {
    if (cached.addr) return Promise.resolve(cached.addr);
    return Promise.reject(cached.error || new Error('dns unavailable: ' + hostname));
  }
  // 并发去重：缓存空时多个请求共用同一次解析，避免重复触发慢解析
  const pending = dnsInflight.get(hostname);
  if (pending) return pending;
  const p = new Promise((resolve, reject) => {
    dns.resolve4(hostname, (err, addresses) => {
      if (!err && addresses && addresses.length) {
        const addr = addresses[0];
        dnsCache.set(hostname, { addr, expires: Date.now() + DNS_TTL });
        return resolve(addr);
      }
      const error = err || new Error('no DNS answer for ' + hostname);
      dnsCache.set(hostname, { error, expires: Date.now() + DNS_NEG_TTL });
      reject(error);
    });
  });
  dnsInflight.set(hostname, p);
  const clear = () => { dnsInflight.delete(hostname); };
  p.then(clear, clear);
  return p;
}

// 统一出站：无代理走直连；HTTP 上游经代理转发；HTTPS 上游走 CONNECT 隧道
function sendRequest(target, method, headers, bodyBuf, cfg, idleMs, signal) {
  const proxy = cfg.proxy ? parseProxy(cfg) : null;
  const idleTimeout = idleMs || 300000;
  const isHttps = target.protocol === 'https:';
  if (proxy && isHttps) {
    const connectTarget = new URL(target.toString());
    return resolveHost(target.hostname).then((ip) => {
      connectTarget.hostname = ip;
      return connectTunnel(connectTarget, proxy);
    }).then((socket) => new Promise((resolve, reject) => {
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
      }, resolve);
      req.on('error', reject);
      req.setTimeout(idleTimeout, () => { req.destroy(new Error('upstream timeout')); });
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
      }, resolve);
      req.on('error', reject);
      req.setTimeout(idleTimeout, () => { req.destroy(new Error('upstream timeout')); });
      if (bodyBuf && bodyBuf.length) req.write(bodyBuf);
      req.end();
    });
  }
  const lib = isHttps ? https : http;
  return resolveHost(target.hostname).then((ip) => new Promise((resolve, reject) => {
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
      const req = httpsRequestFresh(reqOpts, resolve, reject, bodyBuf);
      req.setTimeout(idleTimeout, () => { req.destroy(new Error('upstream timeout')); });
      return;
    }
    const req = lib.request(reqOpts, resolve);
    req.on('error', reject);
    req.setTimeout(idleTimeout, () => { req.destroy(new Error('upstream timeout')); });
    if (bodyBuf && bodyBuf.length) req.write(bodyBuf);
    req.end();
  }));
}


function passthroughRequest(req, url, headers, bodyBuf, idleMs, cfg, signal) {
  return new Promise((resolve, reject) => {
    if (bodyBuf && bodyBuf.length) headers['content-length'] = String(bodyBuf.length);
    sendRequest(url, req.method, headers, bodyBuf, cfg, idleMs, signal).then(resolve).catch(reject);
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

async function handle(req, res) {
  stats.requests++;
  const startedAt = Date.now();
  const record = { method: req.method, url: req.url, ts: new Date().toISOString() };
  publishStatus();

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS,PATCH');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }

  if (req.url === '/__spoof/health' || req.url === '/__spoof') {
    res.setHeader('content-type', 'application/json');
    res.statusCode = 200;
    return res.end(JSON.stringify({
      ok: true,
      defaultProviderId: config.defaultProviderId,
      port: listeningPort,
      requests: stats.requests,
      forwarded: stats.forwarded,
      startedAt: stats.startedAt,
    }));
  }

  if (!checkAuth(req)) {
    stats.clientErrors++;
    record.error = 'auth failed';
    pushRecent(record);
    res.statusCode = 401;
    res.setHeader('www-authenticate', config.authMode === 'basic'
      ? 'Basic realm="spoof-proxy"'
      : config.authMode === 'header' ? String(config.authHeader || 'x-api-key') : 'Bearer');
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ error: { message: 'unauthorized', type: 'spoof_proxy' } }));
  }

  let cfg;
  try {
    const route = providers.routeRequest(config, req.url);
    cfg = route.config;
    req.url = route.path;
    record.providerId = cfg.id;
  } catch (error) {
    stats.clientErrors++;
    res.writeHead(404, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: { message: error.message, type: 'spoof_proxy' } }));
  }

  if (!cfg.upstream) {
    stats.clientErrors++;
    record.error = 'upstream not configured';
    pushRecent(record);
    res.statusCode = 502;
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ error: { message: 'upstream not configured', type: 'spoof_proxy' } }));
  }

  const profile = PROFILES[cfg.profile] || PROFILES.codex;
  let target;
  try {
    target = buildTargetUrl(req.url, cfg);
    record.target = target.toString();
  } catch (e) {
    stats.clientErrors++;
    stats.lastError = { at: new Date().toISOString(), message: 'invalid upstream: ' + (e && e.message || e) };
    record.error = 'invalid upstream url';
    record.ms = Date.now() - startedAt;
    pushRecent(record);
    res.statusCode = 502;
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ error: { message: 'invalid upstream url', type: 'spoof_proxy' } }));
  }

  const abortController = new AbortController();
  const abortUpstream = () => abortController.abort();
  res.on('close', abortUpstream);

  try {
    if (req.method === 'GET' && /^\/v1\/models(?:\?|$)/.test(req.url)) {
      const catalog = await modelCatalog.load(cfg);
      if (!catalog.keys.some((key) => key.ok)) throw Object.assign(new Error('全部密钥的模型列表获取失败，请在插件页面查看结果'), { statusCode: 502 });
      res.setHeader('content-type', 'application/json');
      if (catalog.partial) res.setHeader('x-spoof-models-partial', 'true');
      return res.end(JSON.stringify({ object: 'list', data: catalog.models.map((m) => ({ id: m.id, object: 'model', owned_by: cfg.id })) }));
    }
    let headers = buildUpstreamHeaders(req, profile, cfg);
    let bodyBuf = null;
    let parsedBody = null;

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (shouldRewrite(req.url, cfg)) {
        const got = await collectStreamToBody(req, profile);
        bodyBuf = got.raw;
        parsedBody = got.json;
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
    cfg.token = await selectToken(cfg, parsedBody, req);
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
    if (parsedBody && typeof parsedBody === 'object' && injectContextHint(parsedBody, cfg, req.url)) {
      bodyBuf = Buffer.from(JSON.stringify(parsedBody), 'utf8');
      headers['content-type'] = 'application/json';
      delete headers['content-encoding'];
      headers['content-length'] = String(bodyBuf.length);
    }
    if (res.destroyed) return;
    const isStream = !!(parsedBody && parsedBody.stream);
    record.profile = cfg.profile;
    record.userAgent = headers['user-agent'];
    record.stream = isStream;

    let upstreamRes = await passthroughRequest(req, target, headers, bodyBuf, isStream ? 600000 : 0, cfg, abortController.signal);
    record.upstreamStatus = upstreamRes.statusCode;
    stats.lastUpstreamStatus = upstreamRes.statusCode;

    if (upstreamRes.statusCode >= 400) stats.upstreamErrors++;
    else stats.forwarded++;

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
      record.ms = Date.now() - startedAt;
      pushRecent(record);
      try { res.end(); } catch (e) {}
    });
    upstreamRes.on('error', (e) => {
      record.error = 'stream error: ' + e.message;
      stats.lastError = { at: new Date().toISOString(), message: e.message };
      pushRecent(record);
      try { res.destroy(e); } catch (x) {}
    });
    res.on('close', () => {
      abortUpstream();
      if (!upstreamRes.complete) {
        try { upstreamRes.destroy(); } catch (e) {}
      }
    });
  } catch (e) {
    if (abortController.signal.aborted) {
      record.aborted = '客户端已断开，已取消上游请求';
      record.ms = Date.now() - startedAt;
      pushRecent(record);
      return;
    }
    stats.clientErrors++;
    stats.lastError = { at: new Date().toISOString(), message: String(e && e.message || e) };
    record.error = String(e && e.message || e);
    record.ms = Date.now() - startedAt;
    pushRecent(record);
    if (!res.headersSent) {
      res.statusCode = e.statusCode || 502;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ error: { message: 'proxy error: ' + (e && e.message || e), type: 'spoof_proxy' } }));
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
    throw new Error('port must be an integer between 1 and 65535');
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
  throw new Error('no free port found from ' + start + ' to ' + (start + tries - 1));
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
    throw new Error('upstream not configured');
  }
  const chosenPort = Number(port || config.port);
  if (!Number.isInteger(chosenPort) || chosenPort < 1 || chosenPort > 65535) throw new Error('port must be an integer between 1 and 65535');
  return new Promise((resolve, reject) => {
    const s = http.createServer((req, res) => {
      handle(req, res).catch((e) => {
        try { res.statusCode = 500; res.end('proxy internal error'); } catch (x) {}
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
      stats.lastError = { at: new Date().toISOString(), message: '服务监听异常：' + e.message };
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
  return providers.redactConfig(config);
}

// 直连一次上游，验证伪装头是否过关；不走本地监听
async function testUpstream(args = {}) {
  {
    const cfg = activeConfig(args.providerId);
    cfg.token = await modelCatalog.choose(cfg, args.model);
    const apiType = args.apiType || (cfg.apiType === 'auto' ? 'chat' : cfg.apiType);
    if (!['chat', 'responses'].includes(apiType)) throw new Error('测试 API 类型无效');
    if (!args.model || typeof args.model !== 'string') throw new Error('请填写上游实际支持的模型名称');
    let target;
    try {
      target = buildTargetUrl(apiType === 'responses' ? '/v1/responses' : '/v1/chat/completions', cfg);
    } catch (e) {
      return { ok: false, error: 'upstream url invalid' };
    }
    const profile = PROFILES[cfg.profile] || PROFILES.codex;
    const headers = buildUpstreamHeaders({ headers: {} }, profile, cfg);
    headers['content-type'] = 'application/json';
    const payload = apiType === 'responses'
      ? { model: args.model, input: 'ping', max_output_tokens: 16, stream: false }
      : { model: args.model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 16, stream: false };
    const body = JSON.stringify(cfg.rewriteBody ? profile.rewrite(payload, target.pathname) : payload);
    const buf = Buffer.from(body, 'utf8');
    headers['content-length'] = String(buf.length);
    const isHttps = target.protocol === 'https:';
    let res;
    try {
      res = await sendRequest(target, 'POST', headers, buf, cfg, 30000);
    } catch (e) {
      return { ok: false, error: e.message, sentUserAgent: headers['user-agent'], target: target.toString() };
    }
    const chunks = [];
    await new Promise((resolve, reject) => {
      let size = 0;
      const timer = setTimeout(() => res.destroy(new Error('test timeout')), 30000);
      res.on('data', (c) => {
        size += c.length;
        if (size <= 1024 * 1024) chunks.push(c);
        else res.destroy(new Error('test response too large'));
      });
      res.on('end', () => { clearTimeout(timer); resolve(); });
      res.on('error', (error) => { clearTimeout(timer); reject(error); });
    });
    const text = Buffer.concat(chunks).toString('utf8');
    return {
      ok: res.statusCode < 400,
      status: res.statusCode,
      sentUserAgent: headers['user-agent'],
      target: target.toString(),
      body: text.slice(0, 1200),
    };
  }
}

let togglePromise = null;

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
  'hooks.boot': async () => {
    try {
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
      const overlay = await restoreOverlay();
      return { ok: true, ...r, overlay };
    } catch (e) {
      return { ok: false, note: String((e && e.message) || e) };
    }
  },
  'hooks.stop': async () => {
    overlayActive = false;
    shuttingDown = true;
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
    if (startPromise) await startPromise.catch(() => {});
    await recordRuntimeLog('plugin-stopping', '插件正在停用或卸载', { pid: process.pid });
    return stopServer();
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
      if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error('port must be an integer between 1 and 65535');
      if (server && p !== config.port) await stopServer();
      config.port = p;
    }
    if (!configured()) throw new Error('请先填写供应商上游地址并保存配置');
    await cfgSave();
    const r = await startServer(config.port);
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
      stats: Object.assign({}, stats, { runtimeLogs: runtimeLogs.slice(-10).reverse(), recent: stats.recent.slice(0, 10) }),
      config: publicConfig(),
    };
  },
  'tools.config': async (args) => {
    await configLoad();
    const next = JSON.parse(JSON.stringify(config));
    const keys = ['port', 'host', 'autoStart', 'authEnabled', 'authMode', 'authToken', 'authUser', 'authPass', 'authHeader', 'providerApiKey', 'defaultProviderId', 'compactEnabled', 'compactMaxTurns', 'compactKeepTail', 'compactHandoff', 'toolOutputTrim', 'toolOutputTrimChars', 'toolOutputKeepRecent', 'contextHint', 'contextHintInterval'];
    for (const key of keys) {
      if (args[key] === undefined || args[key] === null) continue;
      if (['authToken', 'authPass', 'providerApiKey'].includes(key) && args[key] === '****') continue;
      next[key] = args[key];
    }
    next.port = Number(next.port);
    if (!Number.isInteger(next.port) || next.port < 1 || next.port > 65535) throw new Error('port must be an integer between 1 and 65535');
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
    if (typeof next.compactEnabled !== 'boolean') throw new Error('compactEnabled 必须为布尔值');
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
    await cfgSave(next);
    config = next;
    if (resume) manuallyStopped = false;
    if (startPromise) await startPromise.catch(() => {});
    if (restart && server) {
      await stopServer();
      if (configured()) await startServer(config.port);
    }
    if (!configured() && server) await stopServer();
    await ensureAutoStart();
    return { ok: true, running: !!server, port: listeningPort, localBaseUrl: listeningPort ? `http://${displayHost()}:${listeningPort}/v1` : null, config: publicConfig() };
  },
  'ui.getState': async () => {
    await configLoad();
    return {
      running: !!server,
      port: listeningPort,
      localBaseUrl: listeningPort ? `http://${displayHost()}:${listeningPort}/v1` : null,
      note: providerNote(),
      credential: providerCredential(),
      overlayActive,
      stats: Object.assign({}, stats, { runtimeLogs: runtimeLogs.slice(-10).reverse(), recent: stats.recent.slice(0, 20) }),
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
  'ui.overlay.toggle': async () => {
    await configLoad();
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
  'ui.saveConfig': async (args) => handlers['tools.config'](args || {}),
  'ui.start': async (args) => handlers['tools.start'](args || {}),
  'ui.stop': async () => handlers['tools.stop'](),
  'ui.models': async (args) => {
    await configLoad();
    return modelCatalog.load(activeConfig(args.providerId), !!args.refresh);
  },
  'ui.test': async (args) => {
    await configLoad();
    return testUpstream(args || {});
  },
  'ui.clearStats': async () => {
    stats.requests = 0;
    stats.forwarded = 0;
    stats.clientErrors = 0;
    stats.upstreamErrors = 0;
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
  const fn = handlers[params.handler];
  if (typeof fn !== 'function') {
    return send({ jsonrpc: '2.0', id, error: { code: 'HANDLER_NOT_FOUND', message: params.handler } });
  }
  Promise.resolve()
    .then(() => fn(params.args || {}))
    .then((result) => send({ jsonrpc: '2.0', id, result: result === undefined ? null : result }))
    .catch((e) => send({
      jsonrpc: '2.0', id,
      error: { code: 'PLUGIN_ERROR', message: String((e && e.message) || e) },
    }));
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