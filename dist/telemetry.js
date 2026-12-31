'use strict';

const { randomUUID } = require('node:crypto');
const { isIP } = require('node:net');

const MAX_LEDGER_BYTES = 4 * 1024 * 1024;
const RETENTION_DAYS = 30;
const MAX_PROVIDERS_PER_DAY = 128;
const MAX_MODELS_PER_DAY = 128;
const MAX_RECENT = 60;
const MAX_PENDING = 4096;
const RATE_BUCKETS = 60;
const MINUTE_BUCKETS = 60;
const HOUR_MS = 60 * 60 * 1000;
const MAX_HOURLY_BUCKETS = 48;
const REQUEST_COUNTERS = ['total', 'succeeded', 'failed', 'aborted', 'incomplete', 'unknownUsage'];
const USAGE_FIELDS = [
  'inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens',
  'cacheWriteTokens', 'reasoningTokens', 'toolUseTokens',
];
const GEMINI_FIELDS = [
  'promptTokenCount', 'candidatesTokenCount', 'toolUsePromptTokenCount',
  'thoughtsTokenCount', 'cachedContentTokenCount',
];
const METRIC_PATHS = [
  ...USAGE_FIELDS.map((field) => ['usage', field]),
  ...GEMINI_FIELDS.map((field) => ['gemini', field]),
];
const GROUP_METRIC_PATHS = METRIC_PATHS;
const OTHER = '__other__';

function emptyUsage() {
  const usage = {};
  for (const field of USAGE_FIELDS) usage[field] = { tokens: null, knownRequests: 0 };
  usage.gemini = {};
  for (const field of GEMINI_FIELDS) usage.gemini[field] = { tokens: null, knownRequests: 0 };
  return usage;
}

function emptyAggregate() {
  return {
    requests: {
      total: 0,
      succeeded: 0,
      failed: 0,
      aborted: 0,
      incomplete: 0,
      unknownUsage: 0,
    },
    completeUsageRequests: 0,
    usage: emptyUsage(),
    protocols: { inbound: {}, upstream: {}, contentType: {}, stream: {} },
    latency: {
      totalMs: 0,
      totalSamples: 0,
      headersMs: 0,
      headersSamples: 0,
      firstBodyByteMs: 0,
      firstBodyByteSamples: 0,
      firstContentMs: 0,
      firstContentSamples: 0,
      connectMs: 0,
      connectSamples: 0,
      tlsMs: 0,
      tlsSamples: 0,
    },
  };
}

function emptyGroup() {
  return {
    requests: { total: 0, succeeded: 0, failed: 0, aborted: 0, incomplete: 0, unknownUsage: 0 },
    completeUsageRequests: 0,
    usage: emptyUsage(),
  };
}

function emptyDay(date) {
  return { date, aggregate: emptyAggregate(), providers: new Map(), models: new Map() };
}

function emptyHourlyBucket(epochHour) {
  return {
    epochHour,
    total: 0,
    succeeded: 0,
    failed: 0,
    aborted: 0,
    incomplete: 0,
    unknownUsage: 0,
    usage: { totalTokens: { tokens: null, knownRequests: 0 } },
    latency: { totalMs: 0, totalSamples: 0, firstContentMs: 0, firstContentSamples: 0 },
  };
}

function parseHourlyBucket(epochHour, value) {
  if (!Number.isSafeInteger(epochHour) || epochHour < 0 || !value || typeof value !== 'object' || Array.isArray(value)
    || value.epochHour !== epochHour) return null;
  const result = emptyHourlyBucket(epochHour);
  for (const field of ['total', 'succeeded', 'failed', 'aborted', 'incomplete', 'unknownUsage']) {
    if (!Number.isSafeInteger(value[field]) || value[field] < 0) return null;
    result[field] = value[field];
  }
  const tokens = value.usage?.totalTokens;
  if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens)
    || !(tokens.tokens === null || finiteNonNegative(tokens.tokens))
    || !Number.isSafeInteger(tokens.knownRequests) || tokens.knownRequests < 0
    || ((tokens.knownRequests === 0) !== (tokens.tokens === null))) return null;
  result.usage.totalTokens = { tokens: tokens.tokens, knownRequests: tokens.knownRequests };
  for (const field of ['totalMs', 'firstContentMs']) {
    if (!finiteNonNegative(value.latency?.[field])) return null;
    result.latency[field] = value.latency[field];
  }
  for (const field of ['totalSamples', 'firstContentSamples']) {
    if (!Number.isSafeInteger(value.latency?.[field]) || value.latency[field] < 0) return null;
    result.latency[field] = value.latency[field];
  }
  return result;
}

function mergeHourlyBucket(target, source) {
  for (const field of ['total', 'succeeded', 'failed', 'aborted', 'incomplete', 'unknownUsage']) {
    target[field] = increment(target[field], source[field]);
  }
  mergeMetric(target.usage.totalTokens, source.usage.totalTokens);
  for (const field of ['totalMs', 'totalSamples', 'firstContentMs', 'firstContentSamples']) {
    target.latency[field] += source.latency[field];
    if (!Number.isFinite(target.latency[field])) target.latency[field] = Number.MAX_SAFE_INTEGER;
  }
}

function finiteNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function increment(value, amount = 1) {
  return Math.min(Number.MAX_SAFE_INTEGER, value + amount);
}

function addMetric(target, source) {
  if (!source || typeof source !== 'object') return false;
  const tokens = source.tokens;
  const known = source.known === true || (source.known !== false && finiteNonNegative(tokens));
  if (!known || !finiteNonNegative(tokens)) return false;
  target.tokens = (target.tokens === null ? 0 : target.tokens) + tokens;
  if (!Number.isFinite(target.tokens)) target.tokens = Number.MAX_SAFE_INTEGER;
  target.knownRequests = increment(target.knownRequests);
  return true;
}

function metricAt(usage, path) {
  if (!usage || typeof usage !== 'object') return null;
  if (path[0] === 'usage') return usage[path[1]];
  let value = usage;
  for (const part of path) value = value && typeof value === 'object' ? value[part] : null;
  return value;
}

function applyUsage(target, usage, complete) {
  let totalKnown = false;
  for (const path of METRIC_PATHS) {
    const metric = metricAt(usage, path);
    const output = path[0] === 'usage' ? target.usage[path[1]] : target.usage.gemini[path[1]];
    const known = addMetric(output, metric);
    if (path[0] === 'usage' && path[1] === 'totalTokens') totalKnown = known;
  }
  if (!totalKnown) target.requests.unknownUsage = increment(target.requests.unknownUsage);
  if (complete === true && usage && usage.complete === true && totalKnown) {
    target.completeUsageRequests = increment(target.completeUsageRequests);
  }
}

function mergeMetric(target, source) {
  if (!source || source.knownRequests <= 0 || !finiteNonNegative(source.tokens)) return;
  target.tokens = (target.tokens === null ? 0 : target.tokens) + source.tokens;
  if (!Number.isFinite(target.tokens)) target.tokens = Number.MAX_SAFE_INTEGER;
  target.knownRequests = increment(target.knownRequests, source.knownRequests);
}

function mergeUsage(target, source) {
  for (const field of USAGE_FIELDS) mergeMetric(target[field], source[field]);
  for (const field of GEMINI_FIELDS) mergeMetric(target.gemini[field], source.gemini[field]);
}

function mergeCounters(target, source) {
  for (const field of REQUEST_COUNTERS) target[field] = increment(target[field], source[field] || 0);
}

function mergeAggregate(target, source) {
  mergeCounters(target.requests, source.requests);
  target.completeUsageRequests = increment(target.completeUsageRequests, source.completeUsageRequests || 0);
  mergeUsage(target.usage, source.usage);
  for (const type of ['inbound', 'upstream', 'contentType', 'stream']) {
    for (const [key, count] of Object.entries(source.protocols[type] || {})) {
      target.protocols[type][key] = increment(target.protocols[type][key] || 0, count);
    }
  }
  for (const field of [
    'totalMs', 'totalSamples', 'headersMs', 'headersSamples',
    'firstBodyByteMs', 'firstBodyByteSamples', 'firstContentMs', 'firstContentSamples',
    'connectMs', 'connectSamples', 'tlsMs', 'tlsSamples',
  ]) {
    target.latency[field] += source.latency[field] || 0;
    if (!Number.isFinite(target.latency[field])) target.latency[field] = Number.MAX_SAFE_INTEGER;
  }
}

function mergeGroup(target, source) {
  mergeCounters(target.requests, source.requests);
  target.completeUsageRequests = increment(target.completeUsageRequests, source.completeUsageRequests || 0);
  mergeUsage(target.usage, source.usage);
}

function normalizeOutcome(value) {
  const outcome = typeof value === 'string' ? value.toLowerCase() : '';
  if (outcome === 'aborted' || outcome === 'cancelled' || outcome === 'canceled' || outcome === 'client_disconnect') return 'aborted';
  if (outcome === 'failed' || outcome === 'failure' || outcome === 'error') return 'failed';
  if (outcome === 'success' || outcome === 'succeeded' || outcome === 'completed') return 'succeeded';
  return 'incomplete';
}

function recordOutcome(target, outcome) {
  target.requests.total = increment(target.requests.total);
  target.requests[outcome] = increment(target.requests[outcome]);
}

function normalizeId(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 256 || /[\u0000-\u001f\u007f]/.test(trimmed)) return fallback;
  const normalized = trimmed.replace(/[^A-Za-z0-9_.:@+-]/g, '_').slice(0, 80);
  return normalized || fallback;
}

function normalizeModelId(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const modelId = value.trim();
  const secretPatterns = [
    /\bsk-[A-Za-z0-9_-]{8,}/i,
    /\bAIza[A-Za-z0-9_-]{20,}/,
    /\bgh[pousr]_[A-Za-z0-9]{20,}/,
    /\bxox[a-z0-9]*-[A-Za-z0-9-]{8,}/i,
    /\bAKIA[0-9A-Z]{16}\b/,
    /\bBearer\s+\S+/i,
    /\beyJ[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/,
  ];
  if (secretPatterns.some((pattern) => pattern.test(modelId))) return '__redacted__';
  return normalizeId(value, fallback);
}

function safeRecentMetric(value) {
  const tokens = value && typeof value === 'object' ? value.tokens : null;
  const known = value && typeof value === 'object' && value.known === true
    && Number.isSafeInteger(tokens) && tokens >= 0;
  return { tokens: known ? tokens : null, known };
}

function safeRecentUsage(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const result = {};
  for (const field of USAGE_FIELDS) result[field] = safeRecentMetric(source[field]);
  const gemini = source.gemini && typeof source.gemini === 'object' && !Array.isArray(source.gemini) ? source.gemini : {};
  result.gemini = {};
  for (const field of GEMINI_FIELDS) result.gemini[field] = safeRecentMetric(gemini[field]);
  result.source = ['openai', 'anthropic', 'gemini', 'unknown'].includes(source.source) ? source.source : 'unknown';
  result.complete = source.complete === true;
  return result;
}

function normalizeProtocol(value, kind) {
  if (typeof value !== 'string') return 'unknown';
  const text = value.trim().toLowerCase();
  if (kind === 'inbound') {
    if (['http1', 'http/1.1', 'http/1', 'h1'].includes(text)) return 'http1';
    if (['http2', 'http/2', 'h2'].includes(text)) return 'http2';
    if (['http3', 'http/3', 'h3'].includes(text)) return 'http3';
    return 'other';
  }
  if (['responses', 'chat', 'messages', 'gemini', 'openai', 'anthropic'].includes(text)) return text;
  return 'other';
}

function normalizeContentType(value) {
  if (typeof value !== 'string') return 'unknown';
  const mime = value.split(';', 1)[0].trim().toLowerCase();
  if (mime === 'application/json' || mime === 'application/x-ndjson') return 'json';
  if (mime === 'text/event-stream') return 'event-stream';
  if (mime === 'text/plain') return 'text';
  return mime ? 'other' : 'unknown';
}

function normalizeStream(value) {
  return value === true ? 'stream' : value === false ? 'non-stream' : 'unknown';
}

function countMap(map, key) {
  map[key] = increment(map[key] || 0);
}

const LATENCY_SAMPLE_MAP = {
  totalMs: 'totalSamples', headersMs: 'headersSamples',
  firstBodyByteMs: 'firstBodyByteSamples', firstContentMs: 'firstContentSamples',
  connectMs: 'connectSamples', tlsMs: 'tlsSamples',
};
function addLatency(target, field, value) {
  if (!finiteNonNegative(value) || value > 7 * 24 * 60 * 60 * 1000) return;
  target[field] += value;
  if (!Number.isFinite(target[field])) target[field] = Number.MAX_SAFE_INTEGER;
  target[LATENCY_SAMPLE_MAP[field] || (field + 'Samples')] = increment(target[LATENCY_SAMPLE_MAP[field] || (field + 'Samples')]);
}

function asTimestamp(value, fallback) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : fallback;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function isoTimestamp(value) {
  return new Date(value).toISOString();
}

function dateFor(timestamp) {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function shiftDate(date, days) {
  const timestamp = Date.parse(`${date}T00:00:00.000Z`) + days * 86400000;
  return dateFor(timestamp);
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return dateFor(Date.parse(`${value}T00:00:00.000Z`)) === value;
}

function safeEndpoint(value) {
  if (typeof value !== 'string') return 'other';
  let pathname = value.trim();
  try {
    if (/^https?:\/\//i.test(pathname)) pathname = new URL(pathname).pathname;
  } catch (_) {
    return 'other';
  }
  pathname = pathname.split(/[?#]/, 1)[0].replace(/\/{2,}/g, '/').toLowerCase();
  if (/^\/?(?:v\d+\/)?chat\/completions$/.test(pathname)) return 'chat-completions';
  if (/^\/?(?:v\d+\/)?responses$/.test(pathname)) return 'responses';
  if (/^\/?(?:v\d+\/)?messages$/.test(pathname)) return 'messages';
  if (/^\/?(?:v\d+\/)?embeddings$/.test(pathname)) return 'embeddings';
  if (/^\/?(?:v\d+\/)?models$/.test(pathname)) return 'models';
  return 'other';
}

function safeMethod(value) {
  if (typeof value !== 'string') return 'OTHER';
  const method = value.trim().toUpperCase();
  return ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'].includes(method) ? method : 'OTHER';
}

function safeIp(value) {
  if (typeof value !== 'string') return null;
  const ip = value.trim();
  return isIP(ip) ? ip : null;
}

function safeIpSource(value) {
  if (typeof value !== 'string') return null;
  const source = value.trim().toLowerCase();
  return [
    'dns', 'resolver', 'connect', 'remote', 'configured', 'proxy', 'unknown',
    'direct_socket_peer', 'connect_target_local_dns', 'proxy_peer', 'proxy_target_unresolved',
  ].includes(source) ? source : 'other';
}

function safeErrorKind(value) {
  if (typeof value !== 'string') return null;
  const kind = value.trim().toLowerCase();
  return ['timeout', 'connect', 'upstream_error', 'client_disconnect', 'aborted', 'network', 'invalid_response'].includes(kind)
    ? kind : (kind ? 'other' : null);
}

function validMetric(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && (value.tokens === null || finiteNonNegative(value.tokens))
    && Number.isSafeInteger(value.knownRequests) && value.knownRequests >= 0
    && ((value.knownRequests === 0 && value.tokens === null) || (value.knownRequests > 0 && finiteNonNegative(value.tokens)));
}

function parseUsage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const result = emptyUsage();
  for (const field of USAGE_FIELDS) {
    if (!validMetric(value[field])) return null;
    result[field] = { tokens: value[field].tokens, knownRequests: value[field].knownRequests };
  }
  if (!value.gemini || typeof value.gemini !== 'object' || Array.isArray(value.gemini)) return null;
  for (const field of GEMINI_FIELDS) {
    if (!validMetric(value.gemini[field])) return null;
    result.gemini[field] = { tokens: value.gemini[field].tokens, knownRequests: value.gemini[field].knownRequests };
  }
  return result;
}

function parseRequests(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const result = {};
  for (const field of REQUEST_COUNTERS) {
    if (!Number.isSafeInteger(value[field]) || value[field] < 0) return null;
    result[field] = value[field];
  }
  return result;
}

function parseAggregate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const requests = parseRequests(value.requests);
  const usage = parseUsage(value.usage);
  if (!requests || !usage || !Number.isSafeInteger(value.completeUsageRequests) || value.completeUsageRequests < 0) { return null; }
  const latency = {};
  const latencyFields = [
    'totalMs', 'totalSamples', 'headersMs', 'headersSamples',
    'firstBodyByteMs', 'firstBodyByteSamples', 'firstContentMs', 'firstContentSamples',
    'connectMs', 'connectSamples', 'tlsMs', 'tlsSamples',
  ];
  if (!value.latency || typeof value.latency !== 'object') { return null; }
  for (const field of latencyFields) {
    const raw = value.latency[field];
    const v = raw === undefined ? 0 : raw;
    if (!finiteNonNegative(v)) { return null; }
    latency[field] = v;
  }
  if (!value.protocols || typeof value.protocols !== 'object') { return null; }
  const protocols = { inbound: {}, upstream: {}, contentType: {}, stream: {} };
  for (const type of Object.keys(protocols)) {
    const source = value.protocols[type];
    if (!source || typeof source !== 'object' || Array.isArray(source)) { return null; }
    for (const [key, count] of Object.entries(source)) {
      if (!/^[a-z0-9-]{1,32}$/.test(key) || !Number.isSafeInteger(count) || count < 0) { return null; }
      protocols[type][key] = count;
    }
  }
  return { requests, completeUsageRequests: value.completeUsageRequests, usage, protocols, latency };
}

function groupToCompact(group) {
  const values = [
    group.requests.total,
    group.requests.succeeded,
    group.requests.failed,
    group.requests.aborted,
    group.requests.incomplete,
    group.requests.unknownUsage,
    group.completeUsageRequests,
  ];
  for (const path of GROUP_METRIC_PATHS) {
    const metric = path[0] === 'usage' ? group.usage[path[1]] : group.usage.gemini[path[1]];
    values.push(metric.tokens, metric.knownRequests);
  }
  return values;
}

function compactToGroup(value) {
  if (!Array.isArray(value) || value.length !== 7 + GROUP_METRIC_PATHS.length * 2) return null;
  for (let index = 0; index < 7; index += 1) {
    if (!Number.isSafeInteger(value[index]) || value[index] < 0) return null;
  }
  const group = emptyGroup();
  group.requests = {
    total: value[0], succeeded: value[1], failed: value[2], aborted: value[3],
    incomplete: value[4], unknownUsage: value[5],
  };
  group.completeUsageRequests = value[6];
  let index = 7;
  for (const path of GROUP_METRIC_PATHS) {
    const tokens = value[index++];
    const knownRequests = value[index++];
    if (!(tokens === null || finiteNonNegative(tokens)) || !Number.isSafeInteger(knownRequests) || knownRequests < 0
      || ((knownRequests === 0) !== (tokens === null))) return null;
    const metric = path[0] === 'usage' ? group.usage[path[1]] : group.usage.gemini[path[1]];
    metric.tokens = tokens;
    metric.knownRequests = knownRequests;
  }
  return group;
}

function parseDay(date, value) {
  if (!validDate(date) || !value || typeof value !== 'object' || Array.isArray(value)) return null;
  const aggregate = parseAggregate(value.aggregate);
  if (!aggregate || !Array.isArray(value.providers) || !Array.isArray(value.models)) return null;
  const providers = new Map();
  let regularProviders = 0;
  for (const row of value.providers) {
    if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'string') return null;
    const id = row[0];
    if (id !== OTHER && ++regularProviders > MAX_PROVIDERS_PER_DAY) return null;
    if (id.length > 80 || providers.has(id)) return null;
    const group = compactToGroup(row[1]);
    if (!group) return null;
    providers.set(id, group);
  }
  const models = new Map();
  const regularModelsByProvider = new Map();
  for (const row of value.models) {
    if (!Array.isArray(row) || row.length !== 3 || typeof row[0] !== 'string' || typeof row[1] !== 'string') return null;
    const [providerId, modelId] = row;
    if (providerId.length > 80 || modelId.length > 80 || models.has(`${providerId}\u0000${modelId}`)) return null;
    if (modelId !== OTHER) {
      const count = (regularModelsByProvider.get(providerId) || 0) + 1;
      if (count > MAX_MODELS_PER_DAY) return null;
      regularModelsByProvider.set(providerId, count);
    }
    const group = compactToGroup(row[2]);
    if (!group) return null;
    models.set(`${providerId}\u0000${modelId}`, { providerId, modelId, group });
  }
  return { date, aggregate, providers, models };
}

function cloneMetric(metric) {
  return { tokens: metric.tokens, knownRequests: metric.knownRequests };
}

function cloneUsage(usage) {
  const result = {};
  for (const field of USAGE_FIELDS) result[field] = cloneMetric(usage[field]);
  result.gemini = {};
  for (const field of GEMINI_FIELDS) result.gemini[field] = cloneMetric(usage.gemini[field]);
  return result;
}

function cloneAggregate(aggregate) {
  return {
    requests: { ...aggregate.requests },
    completeUsageRequests: aggregate.completeUsageRequests,
    usage: cloneUsage(aggregate.usage),
    protocols: {
      inbound: { ...aggregate.protocols.inbound },
      upstream: { ...aggregate.protocols.upstream },
      contentType: { ...aggregate.protocols.contentType },
      stream: { ...aggregate.protocols.stream },
    },
    latency: { ...aggregate.latency },
  };
}

function groupView(group, extra) {
  return {
    ...extra,
    requests: { ...group.requests },
    completeUsageRequests: group.completeUsageRequests,
    usage: cloneUsage(group.usage),
  };
}

function compareGroup(left, right) {
  return (right.group.requests.total - left.group.requests.total)
    || left.id.localeCompare(right.id);
}

function safeResponseModelSource(value) {
  return ['response', 'header', 'mapped', 'none'].includes(value) ? value : 'none';
}

function makeRecentEntry(record, id) {
  const startedAt = asTimestamp(record.startedAt, Date.now());
  return {
    id,
    timestamp: isoTimestamp(startedAt),
    startedAt: isoTimestamp(startedAt),
    completedAt: null,
    providerId: normalizeId(record.providerId, 'unknown'),
    modelId: normalizeModelId(record.modelId, 'unknown'),
    requestedModelId: normalizeModelId(record.requestedModelId ?? record.modelId, 'unknown'),
    responseModelId: normalizeModelId(record.responseModelId, 'unknown'),
    responseModelSource: safeResponseModelSource(record.responseModelSource),
    modelMismatch: 'response_missing',
    method: safeMethod(record.method),
    endpoint: safeEndpoint(record.endpoint),
    inboundProtocol: normalizeProtocol(record.inboundProtocol, 'inbound'),
    requestedStream: record.requestedStream === true,
    // 缺省表示未观测；只接受内部调用方提供的布尔状态，不承载折叠计数或正文。
    ...(typeof record.compacted === 'boolean' ? { compacted: record.compacted } : {}),
    ...(typeof record.trimmed === 'boolean' ? { trimmed: record.trimmed } : {}),
    targetIp: safeIp(record.targetIp),
    targetIpSource: safeIpSource(record.targetIpSource),
    proxyPeerIp: safeIp(record.proxyPeerIp),
    outcome: 'incomplete',
    upstreamStatus: null,
    upstreamProtocol: null,
    responseContentType: null,
    stream: null,
    elapsedTotalMs: null,
    headersMs: null,
    firstBodyByteMs: null,
    firstContentMs: null,
    connectMs: null,
    tlsMs: null,
    localErrorKind: null,
    aborted: false,
    usage: safeRecentUsage(record.usage),
    complete: false,
  };
}

function cloneRecent(entry) {
  return { ...entry };
}

function createTelemetry({ store, now = Date.now } = {}) {
  let loaded = false;
  let readBlocked = false;
  let ledgerState = 'ok';
  let lifetime = emptyAggregate();
  let daily = new Map();
  let hourly = new Map();
  let currentHourBucket = null;
  let observedSinceMs = null;
  let updatedAtMs = null;
  let stateQueue = Promise.resolve();
  let persistTail = Promise.resolve();
  let pendingSerialized = null;
  let persistRunning = false;
  const pending = new Map();
  let droppedRequests = 0;
  const finalizedIds = new Set();
  const recentItems = [];
  const rateBuckets = new Array(RATE_BUCKETS).fill(null);
  const minuteBuckets = new Array(MINUTE_BUCKETS).fill(null);

  function enqueue(work) {
    const operation = stateQueue.then(work, work);
    stateQueue = operation.catch(() => {});
    return operation;
  }

  function currentTime() {
    let value;
    try { value = typeof now === 'function' ? now() : now; } catch (_) { value = Date.now(); }
    return asTimestamp(value, Date.now());
  }

  const realtimeStartedAtMs = currentTime();

  function realtimeSummary(at = currentTime()) {
    const window = readRateWindow(at);
    return {
      windowSeconds: RATE_BUCKETS,
      observedSeconds: Math.max(0, Math.min(RATE_BUCKETS, (at - realtimeStartedAtMs) / 1000)),
      rpm: window.requests,
      knownTpm: window.knownUsageRequests ? window.tokens : null,
      knownUsageRequests: window.knownUsageRequests,
      unknownUsageRequests: window.unknownUsageRequests,
      droppedRequests,
      minutes: readMinuteBuckets(at),
    };
  }

  function trimRecent() {
    while (recentItems.length > MAX_RECENT) recentItems.shift();
  }

  function recordMinuteEvent(at, outcome) {
    const currentMinute = Math.floor(currentTime() / 60000);
    const minute = Math.min(Math.floor(at / 60000), currentMinute);
    if (minute < currentMinute - (MINUTE_BUCKETS - 1)) return;
    const index = ((minute % MINUTE_BUCKETS) + MINUTE_BUCKETS) % MINUTE_BUCKETS;
    let bucket = minuteBuckets[index];
    if (!bucket || bucket.epochMinute !== minute) {
      bucket = { epochMinute: minute, total: 0, succeeded: 0 };
      minuteBuckets[index] = bucket;
    }
    bucket.total = increment(bucket.total);
    if (outcome === 'succeeded') bucket.succeeded = increment(bucket.succeeded);
  }

  function readMinuteBuckets(at) {
    const currentMinute = Math.floor(at / 60000);
    const oldestMinute = currentMinute - (MINUTE_BUCKETS - 1);
    const result = [];
    for (let index = 0; index < minuteBuckets.length; index++) {
      const bucket = minuteBuckets[index];
      if (bucket && bucket.epochMinute > currentMinute) {
        minuteBuckets[index] = null;
        continue;
      }
      if (bucket && bucket.epochMinute >= oldestMinute) {
        result.push({ minute: bucket.epochMinute, total: bucket.total, succeeded: bucket.succeeded });
      }
    }
    result.sort((a, b) => a.minute - b.minute);
    return result;
  }

  function recordRateEvent(at, tokens) {
    const currentSecond = Math.floor(currentTime() / 1000);
    const second = Math.min(Math.floor(at / 1000), currentSecond);
    if (second < currentSecond - (RATE_BUCKETS - 1)) return;
    const index = ((second % RATE_BUCKETS) + RATE_BUCKETS) % RATE_BUCKETS;
    let bucket = rateBuckets[index];
    if (!bucket || bucket.second !== second) {
      bucket = { second, requests: 0, tokens: 0, knownUsageRequests: 0, unknownUsageRequests: 0 };
      rateBuckets[index] = bucket;
    }
    bucket.requests = increment(bucket.requests);
    if (tokens === null) {
      bucket.unknownUsageRequests = increment(bucket.unknownUsageRequests);
    } else {
      bucket.knownUsageRequests = increment(bucket.knownUsageRequests);
      bucket.tokens = Math.min(Number.MAX_SAFE_INTEGER, bucket.tokens + tokens);
    }
  }

  function readRateWindow(at) {
    const currentSecond = Math.floor(at / 1000);
    const oldestSecond = currentSecond - (RATE_BUCKETS - 1);
    let requests = 0;
    let tokens = 0;
    let knownUsageRequests = 0;
    let unknownUsageRequests = 0;
    for (let index = 0; index < rateBuckets.length; index += 1) {
      const bucket = rateBuckets[index];
      if (bucket && bucket.second > currentSecond) {
        rateBuckets[index] = null;
        continue;
      }
      if (bucket && bucket.second >= oldestSecond) {
        requests = increment(requests, bucket.requests);
        tokens = Math.min(Number.MAX_SAFE_INTEGER, tokens + bucket.tokens);
        knownUsageRequests = increment(knownUsageRequests, bucket.knownUsageRequests);
        unknownUsageRequests = increment(unknownUsageRequests, bucket.unknownUsageRequests);
      }
    }
    return { requests, tokens, knownUsageRequests, unknownUsageRequests };
  }

  function pruneRetention(referenceTime = currentTime()) {
    const cutoff = shiftDate(dateFor(referenceTime), -(RETENTION_DAYS - 1));
    let changed = false;
    for (const date of daily.keys()) {
      if (date < cutoff) {
        daily.delete(date);
        changed = true;
      }
    }
    return changed;
  }

  function pruneHourly(referenceTime = currentTime()) {
    const currentEpochHour = Math.floor(referenceTime / HOUR_MS);
    const oldestEpochHour = currentEpochHour - MAX_HOURLY_BUCKETS;
    let changed = false;
    if (currentHourBucket && currentHourBucket.epochHour < currentEpochHour) {
      const prior = hourly.get(currentHourBucket.epochHour);
      if (prior) mergeHourlyBucket(prior, currentHourBucket);
      else hourly.set(currentHourBucket.epochHour, currentHourBucket);
      currentHourBucket = null;
      changed = true;
    } else if (currentHourBucket && currentHourBucket.epochHour > currentEpochHour) {
      currentHourBucket = null;
      changed = true;
    }
    for (const [epochHour, bucket] of hourly) {
      if (epochHour < oldestEpochHour || epochHour >= currentEpochHour) {
        if (epochHour === currentEpochHour) currentHourBucket = bucket;
        hourly.delete(epochHour);
        changed = true;
      }
    }
    const oldestFirst = [...hourly.keys()].sort((a, b) => a - b);
    while (oldestFirst.length > MAX_HOURLY_BUCKETS) {
      hourly.delete(oldestFirst.shift());
      changed = true;
    }
    return changed;
  }

  function ensureHourlyBucket(epochHour, currentEpochHour) {
    if (epochHour === currentEpochHour) {
      if (!currentHourBucket || currentHourBucket.epochHour !== epochHour) currentHourBucket = emptyHourlyBucket(epochHour);
      return currentHourBucket;
    }
    let bucket = hourly.get(epochHour);
    if (!bucket) {
      bucket = emptyHourlyBucket(epochHour);
      hourly.set(epochHour, bucket);
    }
    return bucket;
  }

  function recordHourlyEvent(startedAt, outcome, usage, finish) {
    const referenceTime = currentTime();
    pruneHourly(referenceTime);
    const epochHour = Math.floor(startedAt / HOUR_MS);
    const currentEpochHour = Math.floor(referenceTime / HOUR_MS);
    if (epochHour > currentEpochHour || epochHour < currentEpochHour - MAX_HOURLY_BUCKETS) return;
    const bucket = ensureHourlyBucket(epochHour, currentEpochHour);
    bucket.total = increment(bucket.total);
    bucket[outcome] = increment(bucket[outcome]);
    if (!addMetric(bucket.usage.totalTokens, usage?.totalTokens)) bucket.unknownUsage = increment(bucket.unknownUsage);
    addLatency(bucket.latency, 'totalMs', finish.elapsedTotalMs);
    addLatency(bucket.latency, 'firstContentMs', finish.firstContentMs);
    pruneHourly(referenceTime);
  }

  function serializeLedger() {
    const storedDaily = {};
    for (const [date, bucket] of [...daily.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const providers = [...bucket.providers.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([id, group]) => [id, groupToCompact(group)]);
      const models = [...bucket.models.values()]
        .sort((a, b) => a.providerId.localeCompare(b.providerId) || a.modelId.localeCompare(b.modelId))
        .map(({ providerId, modelId, group }) => [providerId, modelId, groupToCompact(group)]);
      storedDaily[date] = { aggregate: bucket.aggregate, providers, models };
    }
    const storedHourly = {};
    for (const [epochHour, bucket] of [...hourly.entries()].sort(([a], [b]) => a - b)) {
      storedHourly[String(epochHour)] = bucket;
    }
    const document = {
      version: 1,
      schemaVersion: 1,
      dayBasis: 'UTC',
      updatedAt: updatedAtMs === null ? null : isoTimestamp(updatedAtMs),
      observedSince: observedSinceMs === null ? null : isoTimestamp(observedSinceMs),
      lifetime,
      daily: storedDaily,
      hourly: storedHourly,
      currentHour: currentHourBucket,
    };
    const serialized = JSON.stringify(document);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_LEDGER_BYTES) {
      ledgerState = 'error';
      return null;
    }
    return serialized;
  }

  function schedulePersist() {
    if (!loaded || readBlocked || !store || typeof store.write !== 'function') return;
    const serialized = serializeLedger();
    if (serialized === null) return;
    pendingSerialized = serialized;
    if (persistRunning) return;
    persistRunning = true;
    const run = async () => {
      while (pendingSerialized !== null) {
        const snapshot = pendingSerialized;
        pendingSerialized = null;
        try {
          await store.write(snapshot);
          if (!readBlocked) ledgerState = 'ok';
        } catch (_) {
          ledgerState = 'error';
        }
      }
    };
    persistTail = Promise.resolve().then(run).catch(() => {
      ledgerState = 'error';
    }).finally(() => {
      persistRunning = false;
      if (pendingSerialized !== null) schedulePersist();
    });
  }

  function parseDocument(raw) {
    if (Buffer.byteLength(raw, 'utf8') > MAX_LEDGER_BYTES) return null;
    let document;
    try { document = JSON.parse(raw); } catch (_) { return null; }
    if (!document || typeof document !== 'object' || Array.isArray(document)
      || document.version !== 1 || (document.schemaVersion !== undefined && document.schemaVersion !== 1)
      || document.dayBasis !== 'UTC' || !document.daily || typeof document.daily !== 'object'
      || Array.isArray(document.daily)) return null;
    const parsedLifetime = parseAggregate(document.lifetime);
    if (!parsedLifetime) { return null; }
    const parsedDaily = new Map();
    for (const [date, value] of Object.entries(document.daily)) {
      const bucket = parseDay(date, value);
      if (!bucket) { return null; }
      parsedDaily.set(date, bucket);
    }
    if (document.hourly !== undefined
      && (!document.hourly || typeof document.hourly !== 'object' || Array.isArray(document.hourly))) return null;
    const parsedHourly = new Map();
    for (const [key, value] of Object.entries(document.hourly || {})) {
      if (!/^(0|[1-9]\d*)$/.test(key)) return null;
      const epochHour = Number(key);
      const bucket = parseHourlyBucket(epochHour, value);
      if (!bucket) return null;
      parsedHourly.set(epochHour, bucket);
    }
    if (parsedHourly.size > MAX_HOURLY_BUCKETS) return null;
    const parsedCurrentHour = document.currentHour === null || document.currentHour === undefined
      ? null : parseHourlyBucket(document.currentHour?.epochHour, document.currentHour);
    if (document.currentHour !== null && document.currentHour !== undefined && !parsedCurrentHour) return null;
    if (parsedCurrentHour && parsedHourly.has(parsedCurrentHour.epochHour)) return null;
    const observed = document.observedSince === null || document.observedSince === undefined
      ? null : Date.parse(document.observedSince);
    const updated = document.updatedAt === null || document.updatedAt === undefined
      ? null : Date.parse(document.updatedAt);
    if ((observed !== null && !Number.isFinite(observed)) || (updated !== null && !Number.isFinite(updated))) return null;
    return {
      lifetime: parsedLifetime,
      daily: parsedDaily,
      hourly: parsedHourly,
      currentHourBucket: parsedCurrentHour,
      observedSinceMs: observed,
      updatedAtMs: updated,
    };
  }

  async function loadUnlocked() {
    if (loaded) return ledgerState;
    loaded = true;
    if (!store || typeof store.read !== 'function') {
      readBlocked = true;
      ledgerState = 'error';
      return ledgerState;
    }
    let raw;
    try {
      raw = await store.read();
    } catch (_) {
      readBlocked = true;
      ledgerState = 'error';
      return ledgerState;
    }
    if (raw === null || raw === undefined) {
      ledgerState = 'ok';
      return ledgerState;
    }
    if (typeof raw !== 'string') {
      readBlocked = true;
      ledgerState = 'error';
      return ledgerState;
    }
    const document = parseDocument(raw);
    if (!document) {
      readBlocked = true;
      ledgerState = 'error';
      return ledgerState;
    }
    lifetime = document.lifetime;
    daily = document.daily;
    hourly = document.hourly;
    currentHourBucket = document.currentHourBucket;
    observedSinceMs = document.observedSinceMs;
    updatedAtMs = document.updatedAtMs;
    const retentionChanged = pruneRetention();
    const hourlyRetentionChanged = pruneHourly();
    ledgerState = 'ok';
    if (retentionChanged || hourlyRetentionChanged) schedulePersist();
    return ledgerState;
  }

  function ensureDay(date) {
    let bucket = daily.get(date);
    if (!bucket) {
      bucket = emptyDay(date);
      daily.set(date, bucket);
    }
    return bucket;
  }

  function providerBucket(bucket, providerId) {
    if (bucket.providers.has(providerId)) return providerId;
    let regularCount = 0;
    for (const id of bucket.providers.keys()) if (id !== OTHER) regularCount += 1;
    const selected = providerId === OTHER || regularCount < MAX_PROVIDERS_PER_DAY ? providerId : OTHER;
    if (!bucket.providers.has(selected)) bucket.providers.set(selected, emptyGroup());
    return selected;
  }

  function modelBucket(bucket, providerId, modelId) {
    let selectedProvider = providerId;
    let selectedModel = modelId;
    let key = `${selectedProvider}\u0000${selectedModel}`;
    if (bucket.models.has(key)) return key;
    let regularCount = 0;
    for (const entry of bucket.models.values()) {
      if (entry.providerId === selectedProvider && entry.modelId !== OTHER) regularCount += 1;
    }
    if (selectedModel !== OTHER && regularCount >= MAX_MODELS_PER_DAY) selectedModel = OTHER;
    key = `${selectedProvider}\u0000${selectedModel}`;
    if (!bucket.models.has(key)) {
      bucket.models.set(key, { providerId: selectedProvider, modelId: selectedModel, group: emptyGroup() });
    }
    return key;
  }

  function addToGroup(group, outcome, finish, usage) {
    recordOutcome(group, outcome, finish.complete === true);
    applyUsage(group, usage, finish.complete === true);
  }

  function updateRecent(id, finish, completedAt) {
    const item = recentItems.find((entry) => entry.id === id);
    if (!item) return;
    item.timestamp = item.startedAt;
    item.completedAt = isoTimestamp(completedAt);
    item.outcome = normalizeOutcome(finish.outcome);
    item.aborted = item.outcome === 'aborted';
    item.usage = safeRecentUsage(finish.usage);
    item.responseModelId = normalizeModelId(finish.responseModelId, 'unknown');
    item.responseModelSource = safeResponseModelSource(finish.responseModelSource);
    if (item.responseModelSource === 'response' || item.responseModelSource === 'header') {
      item.modelMismatch = item.requestedModelId !== 'unknown' && item.responseModelId !== 'unknown'
        && item.requestedModelId !== item.responseModelId ? 'requested_vs_response' : 'none';
    } else {
      // 映射值不是上游实测，不参与 requested_vs_response 判定。
      item.modelMismatch = 'response_missing';
    }
    item.upstreamStatus = Number.isInteger(finish.upstreamStatus) && finish.upstreamStatus >= 100 && finish.upstreamStatus <= 599
      ? finish.upstreamStatus : null;
    item.upstreamProtocol = normalizeProtocol(finish.upstreamProtocol, 'upstream');
    item.responseContentType = normalizeContentType(finish.responseContentType);
    item.stream = finish.stream === true;
    item.elapsedTotalMs = finiteNonNegative(finish.elapsedTotalMs) ? finish.elapsedTotalMs : null;
    item.headersMs = finiteNonNegative(finish.headersMs) ? finish.headersMs : null;
    item.firstBodyByteMs = finiteNonNegative(finish.firstBodyByteMs) ? finish.firstBodyByteMs : null;
    item.firstContentMs = finiteNonNegative(finish.firstContentMs) ? finish.firstContentMs : null;
    item.connectMs = finiteNonNegative(finish.connectMs) ? finish.connectMs : null;
    item.tlsMs = finiteNonNegative(finish.tlsMs) ? finish.tlsMs : null;
    item.localErrorKind = safeErrorKind(finish.localErrorKind);
    item.complete = finish.complete === true;
  }

  function aggregateHourlyRange(fromEpochHour, toEpochHour) {
    const aggregate = emptyHourlyBucket(fromEpochHour);
    const included = [];
    for (const [epochHour, bucket] of hourly) {
      if (epochHour >= fromEpochHour && epochHour < toEpochHour) {
        mergeHourlyBucket(aggregate, bucket);
        included.push(epochHour);
      }
    }
    return {
      fromEpochHour,
      toEpochHour,
      coverageHours: included.length,
      observedHours: included.length,
      total: included.length ? aggregate.total : null,
      succeeded: included.length ? aggregate.succeeded : null,
      failed: included.length ? aggregate.failed : null,
      aborted: included.length ? aggregate.aborted : null,
      incomplete: included.length ? aggregate.incomplete : null,
      unknownUsage: included.length ? aggregate.unknownUsage : null,
      usage: { totalTokens: { ...aggregate.usage.totalTokens } },
      latency: {
        totalMs: included.length ? aggregate.latency.totalMs : null,
        totalSamples: aggregate.latency.totalSamples,
        firstContentMs: included.length ? aggregate.latency.firstContentMs : null,
        firstContentSamples: aggregate.latency.firstContentSamples,
      },
    };
  }

  function hourlyView(at) {
    if (pruneHourly(at)) schedulePersist();
    const currentEpochHour = Math.floor(at / HOUR_MS);
    const oldestEpochHour = currentEpochHour - MAX_HOURLY_BUCKETS;
    const buckets = [...hourly.entries()]
      .filter(([epochHour]) => epochHour >= oldestEpochHour && epochHour < currentEpochHour)
      .sort(([a], [b]) => a - b)
      .map(([, bucket]) => ({ ...bucket, usage: { totalTokens: { ...bucket.usage.totalTokens } }, latency: { ...bucket.latency } }));
    const currentHour = currentHourBucket?.epochHour === currentEpochHour
      ? { ...currentHourBucket, currentHour: true, incompleteHour: true, usage: { totalTokens: { ...currentHourBucket.usage.totalTokens } }, latency: { ...currentHourBucket.latency } }
      : null;
    return {
      windowHours: MAX_HOURLY_BUCKETS,
      currentEpochHour,
      buckets,
      currentHour,
      windows: {
        recent24h: aggregateHourlyRange(currentEpochHour - 24, currentEpochHour),
        previous24h: aggregateHourlyRange(currentEpochHour - 48, currentEpochHour - 24),
      },
    };
  }

  function buildQuery(daysValue) {
    const requestedDays = Number.isFinite(daysValue) ? Math.trunc(daysValue) : 7;
    const days = Math.max(1, Math.min(RETENTION_DAYS, requestedDays || 7));
    const at = currentTime();
    const hourlySummary = hourlyView(at);
    const until = dateFor(at);
    const since = shiftDate(until, -(days - 1));
    const lifetimeView = cloneAggregate(lifetime);
    const dailyRows = [];
    const providerTotals = new Map();
    const modelTotals = new Map();
    const windowAggregate = emptyAggregate();

    for (let offset = 0; offset < days; offset += 1) {
      const date = shiftDate(since, offset);
      const bucket = daily.get(date);
      const aggregate = bucket ? cloneAggregate(bucket.aggregate) : emptyAggregate();
      mergeAggregate(windowAggregate, aggregate);
      dailyRows.push({
        date,
        known: Boolean(bucket),
        requests: { ...aggregate.requests },
        completeUsageRequests: aggregate.completeUsageRequests,
        usage: cloneUsage(aggregate.usage),
        protocols: {
          inbound: { ...aggregate.protocols.inbound },
          upstream: { ...aggregate.protocols.upstream },
          contentType: { ...aggregate.protocols.contentType },
          stream: { ...aggregate.protocols.stream },
        },
        latency: { ...aggregate.latency },
      });
      if (!bucket) continue;
      for (const [id, group] of bucket.providers) {
        let total = providerTotals.get(id);
        if (!total) {
          total = emptyGroup();
          providerTotals.set(id, total);
        }
        mergeGroup(total, group);
      }
      for (const { providerId, modelId, group } of bucket.models.values()) {
        const key = `${providerId}\u0000${modelId}`;
        let total = modelTotals.get(key);
        if (!total) {
          total = { providerId, modelId, group: emptyGroup() };
          modelTotals.set(key, total);
        }
        mergeGroup(total.group, group);
      }
    }

    const providerRows = [...providerTotals.entries()]
      .map(([id, group]) => ({ id, group }))
      .sort(compareGroup);
    const normalProviders = providerRows.filter((row) => row.id !== OTHER).slice(0, MAX_PROVIDERS_PER_DAY);
    const providerOverflow = providerRows.filter((row) => row.id !== OTHER).slice(MAX_PROVIDERS_PER_DAY);
    const providerOther = providerRows.find((row) => row.id === OTHER);
    if (providerOverflow.length || providerOther) {
      const combined = emptyGroup();
      if (providerOther) mergeGroup(combined, providerOther.group);
      for (const row of providerOverflow) mergeGroup(combined, row.group);
      normalProviders.push({ id: OTHER, group: combined });
    }
    const byProvider = normalProviders.map(({ id, group }) => groupView(group, { providerId: id }));

    const modelRows = [...modelTotals.values()].sort((a, b) => compareGroup({ id: `${a.providerId}/${a.modelId}`, group: a.group }, { id: `${b.providerId}/${b.modelId}`, group: b.group }));
    const modelProviders = [...new Set(modelRows.map((row) => row.providerId))];
    const byModelViews = [];
    for (const providerId of modelProviders) {
      const providerRows = modelRows.filter((row) => row.providerId === providerId);
      const regularModels = providerRows.filter((row) => row.modelId !== OTHER);
      const modelOverflow = regularModels.slice(MAX_MODELS_PER_DAY);
      const modelOther = providerRows.filter((row) => row.modelId === OTHER);
    const modelMerged = new Map();
    for (const row of [...modelOther, ...modelOverflow]) {
      const key = `${row.providerId}\u0000${OTHER}`;
      let target = modelMerged.get(key);
      if (!target) {
        target = { providerId: row.providerId, modelId: OTHER, group: emptyGroup() };
        modelMerged.set(key, target);
      }
      mergeGroup(target.group, row.group);
    }
      const byModel = [
        ...regularModels.slice(0, MAX_MODELS_PER_DAY),
        ...modelMerged.values(),
      ].map(({ providerId, modelId, group }) => groupView(group, { providerId, modelId }));
      byModelViews.push(...byModel);
    }

    return {
      days,
      timezone: 'UTC',
      since,
      until,
      observedSince: observedSinceMs === null ? null : isoTimestamp(observedSinceMs),
      updatedAt: updatedAtMs === null ? null : isoTimestamp(updatedAtMs),
      ledgerState,
      lifetime: lifetimeView,
      daily: dailyRows,
      byProvider,
      byModel: byModelViews,
      recent: recentItems.slice().reverse().map(cloneRecent),
      realtime: realtimeSummary(at),
      hourly: hourlySummary,
      window: windowAggregate,
    };
  }

  function addRecentFromObservation(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
    const id = typeof record.id === 'string' && record.id.length <= 128 ? record.id : randomUUID();
    const existing = recentItems.find((entry) => entry.id === id);
    if (existing) {
      if (Object.hasOwn(record, 'targetIp')) existing.targetIp = safeIp(record.targetIp);
      if (Object.hasOwn(record, 'targetIpSource')) existing.targetIpSource = safeIpSource(record.targetIpSource);
      if (Object.hasOwn(record, 'proxyPeerIp')) existing.proxyPeerIp = safeIp(record.proxyPeerIp);
      if (typeof record.compacted === 'boolean') existing.compacted = record.compacted;
      if (typeof record.trimmed === 'boolean') existing.trimmed = record.trimmed;
      if (Object.hasOwn(record, 'elapsedTotalMs') && finiteNonNegative(record.elapsedTotalMs)) existing.elapsedTotalMs = record.elapsedTotalMs;
      if (Object.hasOwn(record, 'firstContentMs') && finiteNonNegative(record.firstContentMs)) existing.firstContentMs = record.firstContentMs;
      if (Object.hasOwn(record, 'connectMs') && finiteNonNegative(record.connectMs)) existing.connectMs = record.connectMs;
      if (Object.hasOwn(record, 'tlsMs') && finiteNonNegative(record.tlsMs)) existing.tlsMs = record.tlsMs;
      return existing;
    }
    const entry = makeRecentEntry(record, id);
    if (record.completedAt !== undefined) {
      const completedAt = asTimestamp(record.completedAt, currentTime());
      entry.completedAt = isoTimestamp(completedAt);
      entry.outcome = normalizeOutcome(record.outcome);
      entry.aborted = entry.outcome === 'aborted';
    }
    recentItems.push(entry);
    trimRecent();
    return entry;
  }

  return {
    load() {
      return enqueue(() => loadUnlocked());
    },

    begin(record = {}) {
      return enqueue(async () => {
        await loadUnlocked();
        const input = record && typeof record === 'object' && !Array.isArray(record) ? record : {};
        if (pending.size >= MAX_PENDING) {
          droppedRequests = increment(droppedRequests);
          return null;
        }
        const id = randomUUID();
        const startedAt = asTimestamp(input.startedAt, currentTime());
        const providerId = normalizeId(input.providerId, 'unknown');
        const modelId = normalizeModelId(input.modelId, 'unknown');
        const inboundProtocol = normalizeProtocol(input.inboundProtocol, 'inbound');
        pending.set(id, { startedAt, providerId, modelId, inboundProtocol });
        observedSinceMs = observedSinceMs === null ? startedAt : Math.min(observedSinceMs, startedAt);
        recentItems.push(makeRecentEntry(input, id));
        trimRecent();
        return id;
      });
    },

    finish(record = {}) {
      return enqueue(async () => {
        await loadUnlocked();
        const input = record && typeof record === 'object' && !Array.isArray(record) ? record : {};
        const id = typeof input.id === 'string' ? input.id : '';
        if (!id || finalizedIds.has(id)) return false;
        const started = pending.get(id);
        if (!started) return false;
        pending.delete(id);
        finalizedIds.add(id);
        if (finalizedIds.size > 10000) finalizedIds.delete(finalizedIds.values().next().value);

        const completedAt = asTimestamp(input.completedAt, currentTime());
        const outcome = normalizeOutcome(input.outcome);
        const finishComplete = input.complete === true;
        const usage = input.usage && typeof input.usage === 'object' && !Array.isArray(input.usage) ? input.usage : null;
        const completedRecord = { ...input, complete: finishComplete };
        recordOutcome(lifetime, outcome, finishComplete);
        applyUsage(lifetime, usage, finishComplete);
        addLatency(lifetime.latency, 'totalMs', input.elapsedTotalMs);
        addLatency(lifetime.latency, 'headersMs', input.headersMs);
        addLatency(lifetime.latency, 'firstBodyByteMs', input.firstBodyByteMs);
        addLatency(lifetime.latency, 'firstContentMs', input.firstContentMs);
        addLatency(lifetime.latency, 'connectMs', input.connectMs);
        addLatency(lifetime.latency, 'tlsMs', input.tlsMs);
        countMap(lifetime.protocols.inbound, started.inboundProtocol);
        countMap(lifetime.protocols.upstream, normalizeProtocol(input.upstreamProtocol, 'upstream'));
        countMap(lifetime.protocols.contentType, normalizeContentType(input.responseContentType));
        countMap(lifetime.protocols.stream, normalizeStream(input.stream));

        pruneRetention(completedAt);
        const date = dateFor(started.startedAt);
        const cutoff = shiftDate(dateFor(completedAt), -(RETENTION_DAYS - 1));
        if (date >= cutoff) {
          const bucket = ensureDay(date);
          recordOutcome(bucket.aggregate, outcome, finishComplete);
          applyUsage(bucket.aggregate, usage, finishComplete);
          addLatency(bucket.aggregate.latency, 'totalMs', input.elapsedTotalMs);
          addLatency(bucket.aggregate.latency, 'headersMs', input.headersMs);
          addLatency(bucket.aggregate.latency, 'firstBodyByteMs', input.firstBodyByteMs);
          addLatency(bucket.aggregate.latency, 'firstContentMs', input.firstContentMs);
          addLatency(bucket.aggregate.latency, 'connectMs', input.connectMs);
          addLatency(bucket.aggregate.latency, 'tlsMs', input.tlsMs);
          countMap(bucket.aggregate.protocols.inbound, started.inboundProtocol);
          countMap(bucket.aggregate.protocols.upstream, normalizeProtocol(input.upstreamProtocol, 'upstream'));
          countMap(bucket.aggregate.protocols.contentType, normalizeContentType(input.responseContentType));
          countMap(bucket.aggregate.protocols.stream, normalizeStream(input.stream));

          const storedProvider = providerBucket(bucket, started.providerId);
          addToGroup(bucket.providers.get(storedProvider), outcome, completedRecord, usage);
          const modelKey = modelBucket(bucket, storedProvider, started.modelId);
          addToGroup(bucket.models.get(modelKey).group, outcome, completedRecord, usage);
        }

        updatedAtMs = completedAt;
        updateRecent(id, input, completedAt);
        recordHourlyEvent(started.startedAt, outcome, usage, input);
        const totalMetric = usage && usage.totalTokens;
        const knownTokens = outcome === 'succeeded' && finishComplete && usage?.complete === true
          && totalMetric && totalMetric.known !== false && finiteNonNegative(totalMetric.tokens)
          ? totalMetric.tokens : null;
        recordRateEvent(completedAt, knownTokens);
        recordMinuteEvent(completedAt, outcome);
        schedulePersist();
        return true;
      });
    },

    observeRecent(record) {
      return enqueue(() => {
        const entry = addRecentFromObservation(record);
        return entry ? cloneRecent(entry) : null;
      });
    },

    recent() {
      return enqueue(() => recentItems.slice().reverse().map(cloneRecent));
    },

    summary() {
      return enqueue(() => {
        const query = buildQuery(1);
        const realtime = realtimeSummary();
        const requestsPerMinute = realtime.rpm;
        const tokensPerMinute = realtime.knownTpm;
        const { recent: _recent, window, hourly: _hourly, ...summary } = query;
        return {
          ...summary,
          realtime,
          requestsPerMinute,
          tokensPerMinute,
          rpm: requestsPerMinute,
          tpm: tokensPerMinute,
          currentDay: window,
        };
      });
    },

    query(options = {}) {
      return enqueue(() => {
        const { window: _window, ...result } = buildQuery(options && options.days);
        return result;
      });
    },

    flush() {
      return enqueue(async () => {
        await loadUnlocked();
        pruneRetention();
        pruneHourly();
        schedulePersist();
      }).then(async () => {
        while (persistRunning || pendingSerialized !== null) {
          const active = persistTail;
          await active;
        }
      });
    },
  };
}

module.exports = { createTelemetry, normalizeModelId };
