'use strict';
const crypto = require('crypto');

class ModelCatalog {
  constructor(fetchModels, ttl = 300000) {
    this.fetchModels = fetchModels;
    this.ttl = ttl;
    this.cache = new Map();
    this.pending = new Map();
    this.cursors = new Map();
  }

  fingerprint(cfg) {
    return crypto.createHash('sha256').update(JSON.stringify({
      id: cfg.id, upstream: cfg.upstream, apiKeys: cfg.apiKeys, profile: cfg.profile,
      tokenMode: cfg.tokenMode, extraHeaders: cfg.extraHeaders, proxy: cfg.proxy,
      stripStainless: cfg.stripStainless,
    })).digest('hex');
  }

  async load(cfg, force = false) {
    const fingerprint = this.fingerprint(cfg);
    const cached = this.cache.get(fingerprint);
    if (!force && cached && Date.now() - cached.updatedAt < (cached.partial ? 15000 : this.ttl)) return cached;
    if (this.pending.has(fingerprint)) return this.pending.get(fingerprint);
    const task = (async () => {
      const keys = cfg.apiKeys.length ? cfg.apiKeys : [{ id: 'anonymous', value: '' }];
      const results = new Array(keys.length);
      let index = 0;
      const worker = async () => {
        while (index < keys.length) {
          const n = index++;
          const key = keys[n];
          try {
            const data = await this.fetchModels(cfg, key.value);
            if (!data || !Array.isArray(data.data)) throw new Error('模型列表格式无效，需返回 data 数组');
            const models = [...new Set(data.data.map((m) => m && m.id).filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 200))];
            results[n] = { keyId: key.id, models, ok: true, error: null };
          } catch (error) {
            results[n] = { keyId: key.id, models: [], ok: false, error: error.message };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, keys.length) }, worker));
      const models = new Map();
      for (const item of results) for (const id of item.models) {
        if (!models.has(id)) models.set(id, { id, keyIds: [] });
        models.get(id).keyIds.push(item.keyId);
      }
      const result = { providerId: cfg.id, updatedAt: Date.now(), models: [...models.values()].sort((a, b) => a.id.localeCompare(b.id)), keys: results, partial: results.some((r) => !r.ok) };
      // 保存失败结果供页面展示，但不将失败结果长期缓存。
      if (this.cache.size >= 128) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(fingerprint, result);
      return result;
    })().finally(() => this.pending.delete(fingerprint));
    this.pending.set(fingerprint, task);
    return task;
  }

  async choose(cfg, model, sessionId) {
    const keys = cfg.apiKeys || [];
    if (keys.length <= 1) return keys[0]?.value || '';
    if (typeof model !== 'string' || !model) throw Object.assign(new Error('多密钥请求需要 model 字段'), { statusCode: 400 });
    let catalog = await this.load(cfg);
    let entry = catalog.models.find((m) => m.id === model);
    if (!entry) {
      catalog = await this.load(cfg, true);
      entry = catalog.models.find((m) => m.id === model);
    }
    if (!entry) throw Object.assign(new Error(catalog.partial ? '部分密钥模型获取失败，无法确认该模型的可用密钥，请刷新模型' : '当前供应商的密钥未提供此模型'), { statusCode: catalog.partial ? 503 : 400 });
    const eligible = keys.filter((key) => entry.keyIds.includes(key.id));
    if (sessionId) {
      const hash = crypto.createHash('sha256').update(String(sessionId)).digest().readUInt32BE(0);
      return eligible[hash % eligible.length].value;
    }
    const cursorId = cfg.id + ':' + model;
    const index = (this.cursors.get(cursorId) || 0) % eligible.length;
    if (this.cursors.size >= 4096) this.cursors.clear();
    this.cursors.set(cursorId, (index + 1) % eligible.length);
    return eligible[index].value;
  }
}

module.exports = { ModelCatalog };
