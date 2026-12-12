'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createTelemetry } = require('../dist/telemetry');

const NOW = Date.parse('2026-03-20T12:00:00.000Z');
const EXPIRED_DATE = '2026-01-15';
const CURRENT_DATE = '2026-03-20';
const USAGE_FIELDS = [
  'inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens',
  'cacheWriteTokens', 'reasoningTokens', 'toolUseTokens',
];
const GEMINI_FIELDS = [
  'promptTokenCount', 'candidatesTokenCount', 'toolUsePromptTokenCount',
  'thoughtsTokenCount', 'cachedContentTokenCount',
];

function emptyUsage() {
  const usage = {};
  for (const field of USAGE_FIELDS) usage[field] = { tokens: null, knownRequests: 0 };
  usage.gemini = {};
  for (const field of GEMINI_FIELDS) usage.gemini[field] = { tokens: null, knownRequests: 0 };
  return usage;
}

function aggregate(total = 0) {
  return {
    requests: {
      total,
      succeeded: total,
      failed: 0,
      aborted: 0,
      incomplete: 0,
      unknownUsage: total,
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
    },
  };
}

function hourlyBucket(epochHour, total = 1) {
  return {
    epochHour,
    total,
    succeeded: total,
    failed: 0,
    aborted: 0,
    incomplete: 0,
    unknownUsage: total,
    usage: { totalTokens: { tokens: null, knownRequests: 0 } },
    latency: { totalMs: 0, totalSamples: 0, firstContentMs: 0, firstContentSamples: 0 },
  };
}

function ledgerDocument({ expired = true } = {}) {
  const daily = {
    [CURRENT_DATE]: { aggregate: aggregate(4), providers: [], models: [] },
  };
  if (expired) {
    daily[EXPIRED_DATE] = { aggregate: aggregate(1), providers: [], models: [] };
  }
  return {
    version: 1,
    schemaVersion: 1,
    dayBasis: 'UTC',
    updatedAt: null,
    observedSince: null,
    lifetime: aggregate(5),
    daily,
  };
}

function fakeStore(initial) {
  let value = JSON.stringify(initial);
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

test('load persists expired daily bucket pruning without changing lifetime totals', async () => {
  const store = fakeStore(ledgerDocument());
  const telemetry = createTelemetry({ store, now: () => NOW });

  await telemetry.load();
  const query = await telemetry.query({ days: 7 });
  assert.equal(query.ledgerState, 'ok');
  assert.equal(query.lifetime.requests.total, 5);
  const currentDay = query.daily.find((row) => row.date === CURRENT_DATE);
  assert.equal(currentDay.known, true);
  assert.equal(currentDay.requests.total, 4);
  assert.ok(store.writes.length > 0, 'load should schedule retention persistence before flush');

  await telemetry.flush();
  const persisted = JSON.parse(store.value);
  assert.equal(Object.hasOwn(persisted.daily, EXPIRED_DATE), false);
  assert.equal(Object.hasOwn(persisted.daily, CURRENT_DATE), true);
  assert.equal(persisted.lifetime.requests.total, 5);
});

test('hourly retention drops future and expired buckets while keeping current partial separate', async () => {
  const currentEpochHour = Math.floor(NOW / 3600000);
  const document = ledgerDocument({ expired: false });
  document.hourly = {
    [String(currentEpochHour - 49)]: hourlyBucket(currentEpochHour - 49),
    [String(currentEpochHour - 1)]: hourlyBucket(currentEpochHour - 1),
    [String(currentEpochHour + 1)]: hourlyBucket(currentEpochHour + 1),
  };
  document.currentHour = hourlyBucket(currentEpochHour);
  const store = fakeStore(document);
  const telemetry = createTelemetry({ store, now: () => NOW });

  await telemetry.load();
  const query = await telemetry.query({ days: 7 });
  assert.equal(query.ledgerState, 'ok');
  assert.equal(query.hourly.buckets.length, 1);
  assert.equal(query.hourly.buckets[0].epochHour, currentEpochHour - 1);
  assert.equal(query.hourly.currentHour.epochHour, currentEpochHour);
  assert.equal(query.hourly.currentHour.currentHour, true);
  assert.equal(query.hourly.currentHour.incompleteHour, true);
  await telemetry.flush();
  const persisted = JSON.parse(store.value);
  assert.deepEqual(Object.keys(persisted.hourly), [String(currentEpochHour - 1)]);
  assert.equal(persisted.currentHour.epochHour, currentEpochHour);
});

test('load and query do not rewrite a ledger with no expired daily buckets', async () => {
  const original = JSON.stringify(ledgerDocument({ expired: false }));
  const store = fakeStore(JSON.parse(original));
  const telemetry = createTelemetry({ store, now: () => NOW });

  await telemetry.load();
  const query = await telemetry.query({ days: 7 });

  assert.equal(query.ledgerState, 'ok');
  assert.equal(query.lifetime.requests.total, 5);
  assert.deepEqual(store.writes, []);
  assert.equal(store.value, original);
});
