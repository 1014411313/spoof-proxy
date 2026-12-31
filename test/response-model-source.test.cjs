'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const { createTelemetry } = require('../dist/telemetry');

async function listen(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

function runtime(upstreamPort) {
  const child = spawn(process.execPath, [path.join(__dirname, '../dist/main.js')], {
    cwd: '/', env: {}, stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.on('error', () => {});
  const files = new Map([['data://config.json', JSON.stringify({
    port: 0, autoStart: false, compactEnabled: false, contextHint: false, defaultProviderId: 'a',
    providers: [{
      id: 'a', upstream: `http://127.0.0.1:${upstreamPort}`, apiType: 'responses', profile: 'custom',
      rewriteBody: false, apiKeys: [{ id: 'key', value: 'secret' }],
    }],
  })]]);
  const pending = new Map();
  let onModels;
  let seq = 0;
  const send = (message) => {
    if (!child.stdin.writable) return;
    try { child.stdin.write(JSON.stringify(message) + '\n'); } catch (_) {}
  };
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method === 'plugin.event') return;
    if (message.method === 'host.overlay.postMessage') {
      const models = message.params.payload.payload?.recentModels;
      if (models) onModels?.(models);
      return send({ id: message.id, result: { ok: true } });
    }
    if (message.method === 'host.fs.stat') return send({ id: message.id, result: { exists: files.has(message.params.path), isDir: false } });
    if (message.method === 'host.fs.read') {
      return send(files.has(message.params.path)
        ? { id: message.id, result: { content: files.get(message.params.path) } }
        : { id: message.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } });
    }
    if (message.method === 'host.fs.write') {
      files.set(message.params.path, message.params.content);
      return send({ id: message.id, result: {} });
    }
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    if (message.error) item.reject(new Error(message.error.message));
    else item.resolve(message.result);
  });
  return {
    modelsFor(request) {
      return new Promise(resolve => {
        onModels = models => {
          if (models.request !== request) return;
          onModels = null;
          resolve(models);
        };
      });
    },
    call(handler, args = {}) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        send({ jsonrpc: '2.0', id, method: 'ui.invoke', params: { handler, args } });
      });
    },
    stop() { if (child.exitCode === null) child.kill('SIGTERM'); },
  };
}

async function freePort() {
  const server = await listen((_req, res) => res.end());
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function post(port, body) {
  return new Promise((resolve, reject) => {
    const bytes = Buffer.from(JSON.stringify(body));
    const req = http.request({
      hostname: '127.0.0.1', port, path: '/v1/responses', method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': bytes.length },
    }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end(bytes);
  });
}

function sse(model) {
  const created = { type: 'response.created', response: { id: 'resp-created', status: 'in_progress' } };
  if (model) created.response.model = model;
  return 'event: response.created\n'
    + `data: ${JSON.stringify(created)}\n\n`
    + 'event: response.output_text.delta\n'
    + 'data: {"type":"response.output_text.delta","delta":"ok"}\n\n'
    + 'event: response.completed\n'
    + 'data: {"type":"response.completed","response":{"id":"resp-created","status":"completed","usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}\n\n';
}

test('响应模型识别及 responseModelSource 来源语义', { timeout: 20000 }, async (t) => {
  const upstream = await listen((req, res) => {
    if (req.method === 'GET' && req.url.endsWith('/models')) { res.setHeader('content-type', 'application/json'); return res.end('{"data":[]}'); }
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      res.setHeader('content-type', body.case === 'json' ? 'application/json' : 'text/event-stream');
      if (body.case === 'header' || body.case === 'priority') res.setHeader('x-litellm-upstream-model', 'upstream-header-model');
      if (body.case === 'redacted') res.setHeader('x-upstream-model', 'sk-test-overlay-model-1234');
      if (body.case === 'json') {
        res.end(JSON.stringify({ id: 'resp-json', status: 'completed', model: 'upstream-json-model', output_text: 'ok' }));
      } else {
        const bodyModel = body.case === 'created' ? 'upstream-created-model' : body.case === 'priority' ? 'upstream-body-priority' : null;
        res.end(sse(bodyModel));
      }
    });
  });
  const rt = runtime(upstream.address().port);
  const port = await freePort();
  // ui.start 接受显式端口，避免依赖额外配置文件写入时序。
  t.after(async () => {
    rt.stop();
    await new Promise((resolve) => upstream.close(resolve));
  });
  await rt.call('ui.start', { port });

  async function recentFor(body) {
    assert.equal(await post(port, body), 200);
    const query = await rt.call('ui.telemetry.query', { days: 7 });
    const row = query.recent.find((entry) => entry.startedAt && entry.endpoint === 'responses' && entry.modelId === (body.model || 'unknown') && entry.responseModelId !== undefined && entry.completedAt);
    assert.ok(row, JSON.stringify(query.recent));
    return row;
  }

  await t.test('Responses SSE 仅 response.created 携带模型也能识别', async () => {
    const row = await recentFor({ case: 'created', model: 'request-created', stream: true });
    assert.equal(row.responseModelId, 'upstream-created-model');
    assert.equal(row.responseModelSource, 'response');
    assert.equal(row.requestedModelId, 'request-created');
    assert.equal(row.modelMismatch, 'requested_vs_response');
    assert.equal(row.complete, true, '终事件判定保持不变');
  });

  await t.test('SSE 无响应模型且确有模型改写时使用 mapped，且不算模型不一致', async () => {
    const source = fs.readFileSync(require.resolve('../dist/main.js'), 'utf8');
    const from = source.indexOf('function resolveResponseModel(');
    const to = source.indexOf('function telemetryProtocolFor(', from);
    const context = {};
    vm.createContext(context);
    vm.runInContext(source.slice(from, to), context);
    const resolved = context.resolveResponseModel(null, null, 'mapped-upstream-model');
    assert.equal(resolved.responseModelId, 'mapped-upstream-model');
    assert.equal(resolved.responseModelSource, 'mapped');

    const telemetry = createTelemetry({ store: { read: async () => null, write: async () => {} } });
    const id = await telemetry.begin({ providerId: 'a', modelId: 'requested-alias', requestedModelId: 'requested-alias' });
    await telemetry.finish({ id, outcome: 'success', responseModelId: resolved.responseModelId, responseModelSource: resolved.responseModelSource });
    const row = (await telemetry.recent())[0];
    assert.equal(row.requestedModelId, 'requested-alias');
    assert.equal(row.responseModelId, 'mapped-upstream-model');
    assert.equal(row.responseModelSource, 'mapped');
    assert.equal(row.modelMismatch, 'response_missing', '映射来源不算 requested_vs_response');
  });

  await t.test('SSE 无模型且无映射时保持 unknown 并标记 none', async () => {
    const row = await recentFor({ case: 'none', stream: true });
    assert.equal(row.modelId, 'unknown');
    assert.equal(row.responseModelId, 'unknown');
    assert.equal(row.responseModelSource, 'none');
    assert.equal(row.modelMismatch, 'response_missing');
  });

  await t.test('响应体缺失时读取响应头并标注 header', async () => {
    const row = await recentFor({ case: 'header', model: 'request-header', stream: true });
    assert.equal(row.responseModelId, 'upstream-header-model');
    assert.equal(row.responseModelSource, 'header');
    assert.equal(row.modelMismatch, 'requested_vs_response');
  });

  await t.test('悬浮窗重开后没有返回模型的新请求不覆盖上次实测响应头', async () => {
    await rt.call('overlay.message', { type: 'ready' });
    await rt.call('overlay.message', { type: 'closed' });
    await recentFor({ case: 'none', model: 'request-without-model', stream: true });
    const models = rt.modelsFor('request-without-model');
    await rt.call('overlay.message', { type: 'ready' });
    assert.deepEqual(await models, { request: 'request-without-model', response: 'upstream-header-model', responseSource: 'header' });
  });

  await t.test('被脱敏的返回模型不能写入悬浮窗或替代最后一次实测模型', async () => {
    const models = rt.modelsFor('request-redacted');
    const row = await recentFor({ case: 'redacted', model: 'request-redacted', stream: true });
    assert.equal(row.responseModelId, '__redacted__');
    assert.equal((await models).response, 'upstream-header-model');
  });

  await t.test('响应体模型优先于响应头', async () => {
    const row = await recentFor({ case: 'priority', model: 'request-priority', stream: true });
    assert.equal(row.responseModelId, 'upstream-body-priority');
    assert.equal(row.responseModelSource, 'response');
  });

  await t.test('非 SSE JSON 仍直接采用响应实测模型', async () => {
    const row = await recentFor({ case: 'json', model: 'upstream-json-model', stream: false });
    assert.equal(row.responseModelId, 'upstream-json-model');
    assert.equal(row.responseModelSource, 'response');
    assert.equal(row.modelMismatch, 'none');
  });
});
