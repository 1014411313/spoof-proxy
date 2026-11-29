'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ModelCatalog } = require('../dist/models');
const cfg = { id: 'p', upstream: 'https://example.com', apiKeys: [{ id: 'a', value: 'key-a' }, { id: 'b', value: 'key-b' }] };

test('模型列表合并去重并仅路由到支持该模型的密钥', async () => {
  const catalog = new ModelCatalog(async (_cfg, key) => ({ data: (key === 'key-a' ? ['alpha', 'shared', 'shared'] : ['beta', 'shared']).map(id => ({ id })) }));
  const result = await catalog.load(cfg);
  assert.deepEqual(result.models.map(m => m.id), ['alpha', 'beta', 'shared']);
  assert.equal(await catalog.choose(cfg, 'alpha'), 'key-a');
  assert.equal(await catalog.choose(cfg, 'beta'), 'key-b');
  assert.equal(await catalog.choose(cfg, 'shared'), 'key-a');
  assert.equal(await catalog.choose(cfg, 'shared'), 'key-b');
  const stable = await catalog.choose(cfg, 'shared', 'session-one');
  assert.equal(await catalog.choose(cfg, 'shared', 'session-one'), stable);
  await assert.rejects(catalog.choose(cfg, 'missing'), /未提供/);
});

test('部分密钥失败保留可用模型，未知模型不盲目派发', async () => {
  const catalog = new ModelCatalog(async (_cfg, key) => {
    if (key === 'key-b') throw Error('HTTP 401');
    return { data: [{ id: 'alpha' }] };
  });
  const result = await catalog.load(cfg);
  assert.equal(result.partial, true);
  assert.equal(result.keys[1].error, 'HTTP 401');
  assert.equal(await catalog.choose(cfg, 'alpha'), 'key-a');
  await assert.rejects(catalog.choose(cfg, 'beta'), error => error.statusCode === 503);
});

test('并发获取去重、修改密钥自动失效、手动刷新', async () => {
  let calls = 0;
  const catalog = new ModelCatalog(async (_cfg, token) => { calls++; return { data: [{ id: token }] }; });
  await Promise.all([catalog.load(cfg), catalog.load(cfg)]);
  assert.equal(calls, 2);
  await catalog.load(cfg); assert.equal(calls, 2);
  await catalog.load(cfg, true); assert.equal(calls, 4);
  const changed = { ...cfg, apiKeys: [{ id: 'a', value: 'new-key' }] };
  const result = await catalog.load(changed);
  assert.equal(calls, 5); assert.equal(result.models[0].id, 'new-key');
});

test('控制拉取并发上限且不暴露密钥', async () => {
  let active = 0, maximum = 0;
  const catalog = new ModelCatalog(async () => {
    active++; maximum = Math.max(maximum, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--; return { data: [{ id: 'test' }] };
  });
  const many = { ...cfg, apiKeys: Array.from({ length: 12 }, (_, i) => ({ id: 'key-' + i, value: 'secret-' + i })) };
  const result = await catalog.load(many);
  assert.equal(maximum, 4);
  assert.ok(!JSON.stringify(result).includes('secret-'));
});
