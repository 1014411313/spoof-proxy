'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createTelemetry } = require('../dist/telemetry');

const DAY = 24 * 60 * 60 * 1000;
const MAX_LEDGER_BYTES = 4 * 1024 * 1024;
const NOW = Date.parse('2026-06-01T12:00:00.000Z');

function fakeStore(initial = null) {
  let value = initial;
  const writes = [];
  return {
    writes,
    async read() { return value; },
    async write(serializedJSON) {
      writes.push(serializedJSON);
      value = serializedJSON;
    },
    get value() { return value; },
  };
}

function harness({ now = () => NOW, store = fakeStore() } = {}) {
  const telemetry = createTelemetry({ store, now });
  return { telemetry, store };
}

function ledgerEmptyUsage() {
  const value = {};
  for (const field of ['inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'toolUseTokens']) {
    value[field] = { tokens: null, knownRequests: 0 };
  }
  value.gemini = {};
  for (const field of ['promptTokenCount', 'candidatesTokenCount', 'toolUsePromptTokenCount', 'thoughtsTokenCount', 'cachedContentTokenCount']) {
    value.gemini[field] = { tokens: null, knownRequests: 0 };
  }
  return value;
}

function usage({ known = true, tokens = 0, source = 'openai', complete = true } = {}) {
  const metric = { tokens: known ? tokens : null, known };
  const geminiMetric = { tokens: known ? tokens : null, known };
  return {
    inputTokens: { ...metric },
    outputTokens: { ...metric },
    totalTokens: { ...metric },
    cacheReadTokens: { ...metric },
    cacheWriteTokens: { ...metric },
    reasoningTokens: { ...metric },
    toolUseTokens: { ...metric },
    gemini: {
      promptTokenCount: { ...geminiMetric },
      candidatesTokenCount: { ...geminiMetric },
      toolUsePromptTokenCount: { ...geminiMetric },
      thoughtsTokenCount: { ...geminiMetric },
      cachedContentTokenCount: { ...geminiMetric },
    },
    source,
    complete,
  };
}

function beginRecord({
  startedAt = NOW,
  providerId = 'provider-a',
  modelId = 'model-a',
  method = 'POST',
  endpoint = '/v1/chat/completions',
  inboundProtocol = 'http1',
  requestedStream = false,
  targetIp = null,
  targetIpSource = null,
  proxyPeerIp = null,
  ...extra
} = {}) {
  return {
    startedAt,
    providerId,
    modelId,
    method,
    endpoint,
    inboundProtocol,
    requestedStream,
    targetIp,
    targetIpSource,
    proxyPeerIp,
    ...extra,
  };
}

function finishRecord(id, {
  completedAt = NOW + 25,
  outcome = 'success',
  upstreamStatus = 200,
  localErrorKind = null,
  upstreamProtocol = 'responses',
  responseContentType = 'application/json',
  stream = false,
  elapsedTotalMs = 25,
  headersMs = 5,
  firstBodyByteMs = 8,
  firstContentMs = 12,
  usage: requestUsage = usage(),
  complete = true,
} = {}) {
  return {
    id,
    completedAt,
    outcome,
    upstreamStatus,
    localErrorKind,
    upstreamProtocol,
    responseContentType,
    stream,
    elapsedTotalMs,
    headersMs,
    firstBodyByteMs,
    firstContentMs,
    usage: requestUsage,
    complete,
  };
}

async function addRequest(telemetry, options = {}) {
  const { start = {}, finish = {} } = options;
  const id = await telemetry.begin(beginRecord(start));
  await telemetry.finish(finishRecord(id, finish));
  return id;
}

function rowsForDate(daily, date) {
  return daily.find((row) => row.date === date);
}

test('known zero-token usage stays zero while unknown usage remains unknown', async () => {
  const { telemetry } = harness();
  await telemetry.load();
  await addRequest(telemetry, {
    start: { targetIp: '203.0.113.17', proxyPeerIp: '198.51.100.17' },
    finish: { elapsedTotalMs: 20, firstContentMs: 9, usage: usage({ tokens: 0 }) },
  });
  await addRequest(telemetry, {
    start: { startedAt: NOW + 1, providerId: 'provider-b', modelId: 'model-b' },
    finish: {
      completedAt: NOW + 41,
      upstreamStatus: 502,
      outcome: 'failed',
      localErrorKind: 'upstream_error',
      elapsedTotalMs: 40,
      firstContentMs: null,
      usage: usage({ known: false, source: 'unknown', complete: false }),
    },
  });

  const result = await telemetry.query({ days: 7 });
  assert.equal(result.timezone, 'UTC');
  assert.equal(result.lifetime.requests.total, 2);
  assert.equal(result.lifetime.requests.succeeded, 1);
  assert.equal(result.lifetime.requests.failed, 1);
  assert.equal(result.lifetime.requests.unknownUsage, 1);
  assert.equal(result.lifetime.completeUsageRequests, 1);
  assert.deepEqual(result.lifetime.usage.inputTokens, { tokens: 0, knownRequests: 1 });
  assert.deepEqual(result.lifetime.usage.outputTokens, { tokens: 0, knownRequests: 1 });
  assert.deepEqual(result.lifetime.usage.totalTokens, { tokens: 0, knownRequests: 1 });
  assert.equal(result.lifetime.latency.totalMs, 60);
  assert.equal(result.lifetime.latency.totalSamples, 2);
  assert.equal(result.lifetime.latency.firstContentMs, 9);
  assert.equal(result.lifetime.latency.firstContentSamples, 1);
  assert.match(JSON.stringify(result.lifetime.protocols), /responses/);
  assert.match(JSON.stringify(result.lifetime.protocols), /http1/);

  const summary = await telemetry.summary();
  assert.equal(Object.hasOwn(summary, 'recent'), false);
  assert.equal(JSON.stringify(summary).includes('203.0.113.17'), false);
});

test('UTC rollover creates separate day buckets and retention preserves lifetime totals', async () => {
  const store = fakeStore();
  const firstDay = Date.parse('2026-06-01T23:59:59.000Z');
  const secondDay = Date.parse('2026-06-02T00:00:01.000Z');
  const { telemetry } = harness({ store, now: () => secondDay });
  await telemetry.load();
  await addRequest(telemetry, { start: { startedAt: firstDay }, finish: { completedAt: firstDay + 1000 } });
  await addRequest(telemetry, { start: { startedAt: secondDay }, finish: { completedAt: secondDay + 1000 } });

  const beforeRetention = await telemetry.query({ days: 7 });
  assert.equal(rowsForDate(beforeRetention.daily, '2026-06-01').requests.total, 1);
  assert.equal(rowsForDate(beforeRetention.daily, '2026-06-02').requests.total, 1);
  assert.equal(beforeRetention.lifetime.requests.total, 2);

  const laterNow = Date.parse('2026-08-15T12:00:00.000Z');
  const reopened = createTelemetry({ store, now: () => laterNow });
  await reopened.load();
  const afterRetention = await reopened.query({ days: 30 });
  assert.equal(afterRetention.lifetime.requests.total, 2);
  assert.equal(afterRetention.daily.some((row) => row.date === '2026-06-01' || row.date === '2026-06-02'), false);
});

test('recent request details retain IPs only in memory and stay capped at 60', async () => {
  const { telemetry, store } = harness();
  await telemetry.load();
  for (let index = 0; index < 65; index += 1) {
    const isLast = index === 64;
    await addRequest(telemetry, {
      start: {
        startedAt: NOW + index,
        modelId: `model-${index}`,
        endpoint: isLast ? '/v1/chat/completions?query=QUERY_SENTINEL' : '/v1/chat/completions',
        targetIp: isLast ? '203.0.113.99' : null,
        targetIpSource: isLast ? 'dns' : null,
        proxyPeerIp: isLast ? '198.51.100.99' : null,
        rawPath: isLast ? '/admin/RAW_PATH_SENTINEL' : undefined,
        rawBody: isLast ? 'RAW_BODY_SENTINEL' : undefined,
        prompt: isLast ? 'RAW_PROMPT_SENTINEL' : undefined,
        sessionId: isLast ? 'RAW_SESSION_SENTINEL' : undefined,
        userAgent: isLast ? 'RAW_USER_AGENT_SENTINEL' : undefined,
      },
      finish: { completedAt: NOW + index + 25 },
    });
  }
  await telemetry.flush();

  const recent = await telemetry.recent();
  assert.ok(recent.length <= 60);
  assert.match(JSON.stringify(recent), /203\.0\.113\.99/);
  assert.match(JSON.stringify(recent), /198\.51\.100\.99/);
  assert.ok(Buffer.byteLength(store.value, 'utf8') <= MAX_LEDGER_BYTES);
  for (const marker of [
    '203.0.113.99', '198.51.100.99', 'QUERY_SENTINEL', 'RAW_PATH_SENTINEL',
    'RAW_BODY_SENTINEL', 'RAW_PROMPT_SENTINEL', 'RAW_SESSION_SENTINEL', 'RAW_USER_AGENT_SENTINEL',
  ]) {
    assert.equal(store.value.includes(marker), false, `persistent ledger contains ${marker}`);
  }

  const query = await telemetry.query({ days: 30 });
  assert.ok(query.recent.length <= 60);
});

test('recent compaction flags preserve true, false, and unobserved states without content or persistence', async () => {
  const { telemetry, store } = harness();
  await telemetry.load();
  await addRequest(telemetry, {
    start: { modelId: 'known', compacted: true, trimmed: false },
  });
  await addRequest(telemetry, {
    start: { modelId: 'explicit-false', compacted: false, trimmed: false },
  });
  await addRequest(telemetry, {
    start: {
      modelId: 'legacy-unknown',
      compacted: '128->71',
      trimmed: 'true',
      rawBody: 'COMPACTION_PRIVATE_BODY_SENTINEL',
    },
  });
  await telemetry.flush();

  const recent = await telemetry.recent();
  const known = recent.find((entry) => entry.modelId === 'known');
  assert.equal(known.compacted, true);
  assert.equal(known.trimmed, false);
  const explicitFalse = recent.find((entry) => entry.modelId === 'explicit-false');
  assert.equal(explicitFalse.compacted, false);
  assert.equal(explicitFalse.trimmed, false);
  const unknown = recent.find((entry) => entry.modelId === 'legacy-unknown');
  assert.equal(Object.hasOwn(unknown, 'compacted'), false);
  assert.equal(Object.hasOwn(unknown, 'trimmed'), false);
  const serializedRecent = JSON.stringify(recent);
  assert.equal(serializedRecent.includes('128->71'), false);
  assert.equal(serializedRecent.includes('COMPACTION_PRIVATE_BODY_SENTINEL'), false);
  assert.equal(store.value.includes('compacted'), false, 'recent-only flags must not enter the persistent ledger');
  assert.equal(store.value.includes('COMPACTION_PRIVATE_BODY_SENTINEL'), false);
  assert.ok(Buffer.byteLength(store.value, 'utf8') <= MAX_LEDGER_BYTES);
});

test('concurrent finalization of one request is idempotent', async () => {
  const { telemetry } = harness();
  await telemetry.load();
  const id = await telemetry.begin(beginRecord());
  const finalRecord = finishRecord(id, { usage: usage({ tokens: 3 }) });
  await Promise.all([telemetry.finish(finalRecord), telemetry.finish(finalRecord)]);
  await telemetry.flush();

  const result = await telemetry.query({ days: 7 });
  assert.equal(result.lifetime.requests.total, 1);
  assert.equal(result.lifetime.requests.succeeded, 1);
  assert.deepEqual(result.lifetime.usage.inputTokens, { tokens: 3, knownRequests: 1 });
});

test('provider and model group limits roll overflow into __other__', async () => {
  const providers = harness();
  await providers.telemetry.load();
  for (let index = 0; index < 129; index += 1) {
    await addRequest(providers.telemetry, {
      start: { providerId: `provider-${index}`, modelId: 'shared-model' },
    });
  }
  await providers.telemetry.flush();
  const providerResult = await providers.telemetry.query({ days: 30 });
  const providerOverflow = providerResult.byProvider.find((group) => group.providerId === '__other__');
  assert.ok(providerOverflow);
  assert.ok(providerResult.byProvider.filter((group) => group.providerId !== '__other__').length <= 128);

  const models = harness();
  await models.telemetry.load();
  for (let index = 0; index < 129; index += 1) {
    await addRequest(models.telemetry, {
      start: { providerId: 'one-provider', modelId: `model-${index}` },
    });
  }
  await models.telemetry.flush();
  const modelResult = await models.telemetry.query({ days: 30 });
  const modelOverflow = modelResult.byModel.find((group) => group.providerId === 'one-provider' && group.modelId === '__other__');
  assert.ok(modelOverflow);
  assert.ok(modelResult.byModel.filter((group) => group.providerId === 'one-provider' && group.modelId !== '__other__').length <= 128);
});

test('old daily-only ledger remains readable and persists optional hourly data', async () => {
  const oldLedger = JSON.stringify({
    version: 1, schemaVersion: 1, dayBasis: 'UTC',
    updatedAt: null, observedSince: null,
    lifetime: {
      requests: { total: 0, succeeded: 0, failed: 0, aborted: 0, incomplete: 0, unknownUsage: 0 },
      completeUsageRequests: 0,
      usage: ledgerEmptyUsage(),
      protocols: { inbound: {}, upstream: {}, contentType: {}, stream: {} },
      latency: { totalMs: 0, totalSamples: 0, headersMs: 0, headersSamples: 0, firstBodyByteMs: 0, firstBodyByteSamples: 0, firstContentMs: 0, firstContentSamples: 0 },
    },
    daily: {},
  });
  const store = fakeStore(oldLedger);
  const { telemetry } = harness({ store });
  await assert.doesNotReject(() => telemetry.load());
  assert.equal((await telemetry.query({ days: 7 })).ledgerState, 'ok');
  await addRequest(telemetry, { start: { startedAt: NOW - 3600000 }, finish: { completedAt: NOW - 3599990 } });
  await telemetry.flush();
  const persisted = JSON.parse(store.value);
  assert.equal(persisted.version, 1);
  assert.equal(persisted.schemaVersion, 1);
  assert.equal(persisted.hourly[String(Math.floor((NOW - 3600000) / 3600000))].total, 1);
});

test('ledger over 4 MiB is never overwritten after adding hourly telemetry', async () => {
  const empty = {
    requests: { total: 0, succeeded: 0, failed: 0, aborted: 0, incomplete: 0, unknownUsage: 0 },
    completeUsageRequests: 0,
    usage: ledgerEmptyUsage(),
    protocols: { inbound: {}, upstream: {}, contentType: {}, stream: {} },
    latency: { totalMs: 0, totalSamples: 0, headersMs: 0, headersSamples: 0, firstBodyByteMs: 0, firstBodyByteSamples: 0, firstContentMs: 0, firstContentSamples: 0 },
  };
  const protocols = {};
  const document = { version: 1, schemaVersion: 1, dayBasis: 'UTC', updatedAt: null, observedSince: null, lifetime: { ...empty, protocols: { inbound: protocols, upstream: {}, contentType: {}, stream: {} } }, daily: {} };
  // 一次性算够条目数再序列化：逐条累积并对整份文档重新 stringify 是 O(n²)，
  // 在 4 MiB 目标下需要十几万轮，单次运行会占满一个 CPU 核心数十分钟。
  const skeletonBytes = Buffer.byteLength(JSON.stringify(document), 'utf8');
  const entryBytes = Buffer.byteLength(`,"x${'0'.repeat(31)}":1`, 'utf8');
  const entryCount = Math.max(0, Math.floor((MAX_LEDGER_BYTES - skeletonBytes) / entryBytes));
  for (let i = 0; i < entryCount; i += 1) {
    protocols[`x${i.toString(36).padStart(31, '0')}`] = 1;
  }
  const raw = JSON.stringify(document);
  assert.ok(Buffer.byteLength(raw, 'utf8') > MAX_LEDGER_BYTES - 64);
  assert.ok(Buffer.byteLength(raw, 'utf8') <= MAX_LEDGER_BYTES);
  const store = fakeStore(raw);
  const { telemetry } = harness({ store });
  await telemetry.load();
  await addRequest(telemetry);
  await telemetry.flush();
  assert.equal((await telemetry.query({ days: 7 })).ledgerState, 'error');
  assert.deepEqual(store.writes, []);
  assert.equal(store.value, raw);
});

test('corrupt, unsupported-version, and oversized ledgers are never overwritten', async (t) => {
  const oversized = JSON.stringify({ version: 1, padding: 'x'.repeat(MAX_LEDGER_BYTES) });
  assert.ok(Buffer.byteLength(oversized, 'utf8') > MAX_LEDGER_BYTES);
  const fixtures = [
    ['corrupt JSON', '{"version":1,'],
    ['unsupported version', JSON.stringify({ version: 999, schemaVersion: 999, dayBasis: 'UTC', lifetime: {}, daily: {} })],
    ['over 4 MiB', oversized],
  ];

  for (const [label, raw] of fixtures) {
    await t.test(label, async () => {
      const store = fakeStore(raw);
      const { telemetry } = harness({ store });
      await assert.doesNotReject(() => telemetry.load());
      await assert.doesNotReject(() => telemetry.flush());
      assert.equal((await telemetry.query({ days: 7 })).ledgerState, 'error');
      assert.deepEqual(store.writes, []);
      assert.equal(store.value, raw);
    });
  }
});

test('old ledger without connect latency fields loads correctly (backward compat)', async () => {
  const oldLatency = { totalMs: 100, totalSamples: 1, headersMs: 50, headersSamples: 1, firstBodyByteMs: 30, firstBodyByteSamples: 1, firstContentMs: 20, firstContentSamples: 1 };
  const oldUsage = {};
  for (const f of ['inputTokens','outputTokens','totalTokens','cacheReadTokens','cacheWriteTokens','reasoningTokens','toolUseTokens']) oldUsage[f] = { tokens: 10, knownRequests: 1 };
  oldUsage.gemini = {};
  for (const f of ['promptTokenCount','candidatesTokenCount','toolUsePromptTokenCount','thoughtsTokenCount','cachedContentTokenCount']) oldUsage.gemini[f] = { tokens: null, knownRequests: 0 };
  const oldAggregate = {
    requests: { total: 1, succeeded: 1, failed: 0, aborted: 0, incomplete: 0, unknownUsage: 0 },
    completeUsageRequests: 1,
    usage: oldUsage,
    protocols: { inbound: { http1: 1 }, upstream: { chat: 1 }, contentType: { json: 1 }, stream: { false: 1 } },
    latency: oldLatency,
  };
  const oldLedger = JSON.stringify({
    version: 1, schemaVersion: 1, dayBasis: 'UTC',
    updatedAt: '2026-06-01T12:00:00.000Z', observedSince: '2026-06-01T12:00:00.000Z',
    lifetime: oldAggregate,
    daily: { '2026-06-01': { aggregate: oldAggregate, providers: [], models: [] } },
  });
  const store = fakeStore(oldLedger);
  const { telemetry } = harness({ store });
  await assert.doesNotReject(() => telemetry.load());
  const q = await telemetry.query({ days: 7 });
  assert.equal(q.ledgerState, 'ok');
  assert.equal(q.lifetime.latency.totalMs, 100);
  assert.equal(q.lifetime.latency.connectMs, 0, 'missing connectMs defaults to 0');
  assert.equal(q.lifetime.latency.connectSamples, 0, 'missing connectSamples defaults to 0');
  assert.equal(q.lifetime.latency.tlsMs, 0, 'missing tlsMs defaults to 0');
  assert.equal(q.lifetime.latency.tlsSamples, 0, 'missing tlsSamples defaults to 0');
});

test('store read and write failures are swallowed and exposed as ledgerState error', async (t) => {
  await t.test('read failure', async () => {
    const store = {
      writes: [],
      async read() { throw new Error('read failure'); },
      async write(serializedJSON) { this.writes.push(serializedJSON); },
    };
    const { telemetry } = harness({ store });
    await assert.doesNotReject(() => telemetry.load());
    assert.equal((await telemetry.query({ days: 7 })).ledgerState, 'error');
    assert.deepEqual(store.writes, []);
  });

  await t.test('write failure', async () => {
    const store = {
      async read() { return null; },
      async write() { throw new Error('write failure'); },
    };
    const { telemetry } = harness({ store });
    await assert.doesNotReject(async () => {
      await telemetry.load();
      await addRequest(telemetry);
      await telemetry.flush();
    });
    assert.equal((await telemetry.query({ days: 7 })).ledgerState, 'error');
  });
});
