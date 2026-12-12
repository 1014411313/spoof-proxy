'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSiteAccounts } = require('../dist/site-accounts');

function service() {
  return createSiteAccounts({
    store: { async read() { return null; }, async write() {} },
    getProviders: () => [],
    async hostCall() { throw new Error('自动识别不应发起网络请求'); },
  });
}

function customConfig() {
  return {
    status: { method: 'GET', path: '/api/status' },
    claim: { method: 'POST', path: '/api/claim' },
    tokenMode: 'bearer',
    fields: { canClaim: 'can_claim' },
  };
}

test('siteType auto/缺省按注册表识别所有已知 hostname', async () => {
  const api = service();
  const cases = [
    ['https://openminds.one', 'openminds'],
    ['https://api.xingchiapi.com', 'xingchi'],
    ['https://agentrouter.org', 'agentrouter'],
    ['https://ps.air-outer.com', 'agentrouter'],
    ['https://apikey.casa', 'casa'],
    ['https://apifuli.com', 'apifuli'],
    ['https://sub.omniai.cc', 'omniai'],
    ['https://ai.chatflowsai.com', 'king'],
  ];
  for (let i = 0; i < cases.length; i++) {
    const [origin, expected] = cases[i];
    const input = { providerId: null, label: '站点' + i, origin };
    if (i % 2 === 0) input.siteType = 'auto';
    const saved = await api.siteSave({ site: input });
    assert.equal(saved.siteType, expected);
  }
});

test('已知域名的子域按后缀识别，未知域名回退 custom', async () => {
  const api = service();
  const subdomain = await api.siteSave({ site: { providerId: null, siteType: 'auto', label: '子域', origin: 'https://eu.openminds.one' } });
  assert.equal(subdomain.siteType, 'openminds');
  const agentSubdomain = await api.siteSave({ site: { providerId: null, label: '星驰子域', origin: 'https://eu.api.xingchiapi.com' } });
  assert.equal(agentSubdomain.siteType, 'xingchi');
  const kingSubdomain = await api.siteSave({ site: { providerId: null, label: 'king子域', origin: 'https://eu.ai.chatflowsai.com' } });
  assert.equal(kingSubdomain.siteType, 'king');
  const unknown = await api.siteSave({ site: {
    providerId: null, siteType: 'auto', label: '未知', origin: 'https://example.com', config: customConfig(),
  } });
  assert.equal(unknown.siteType, 'custom');
  const maliciousSuffix = await api.siteSave({ site: {
    providerId: null, siteType: 'auto', label: '伪后缀', origin: 'https://notopenminds.one', config: customConfig(),
  } });
  assert.equal(maliciousSuffix.siteType, 'custom');
});

test('显式 siteType 优先于 hostname 自动识别', async () => {
  const api = service();
  const explicit = await api.siteSave({ site: {
    providerId: null, siteType: 'custom', label: '显式自定义', origin: 'https://openminds.one', config: customConfig(),
  } });
  assert.equal(explicit.siteType, 'custom');
  const explicitKnown = await api.siteSave({ site: {
    providerId: null, siteType: 'agentrouter', label: '显式类型', origin: 'https://example.com',
  } });
  assert.equal(explicitKnown.siteType, 'agentrouter');
});
