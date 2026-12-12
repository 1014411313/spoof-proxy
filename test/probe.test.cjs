'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createPlan, runPlan } = require('../dist/probe');

const CORE = ['connectivity', 'nonStream', 'stream'];
const OPTIONAL = ['fingerprint', 'tool', 'image', 'concurrency'];
const SECRET = 'sensitive-probe-secret';
const planFor = (apiType = 'chat', items = CORE) => createPlan({
  providerId: 'provider-test', model: 'model-test', apiType, items,
});
const response = (statusCode, body, headers = { 'content-type': 'application/json' }, onDestroy = () => {}) => ({
  statusCode, headers, destroy: onDestroy,
  async *[Symbol.asyncIterator]() {
    if (body instanceof Error) throw body;
    if (Array.isArray(body)) for (const chunk of body) yield Buffer.from(chunk);
    else if (body !== undefined) yield Buffer.from(body);
  },
});
const jsonResponse = (value, statusCode = 200) => response(statusCode, JSON.stringify(value));
const runWith = (plan, replies) => {
  const requests = [];
  return runPlan(plan, { request: async options => {
    requests.push(options);
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next(options) : next;
  } }).then(result => ({ result, requests }));
};
const serialized = value => JSON.stringify(value);
const resultFor = (result, id) => result.results.find(item => item.id === id);
const assertSafe = result => {
  assert.ok(!serialized(result).includes(SECRET));
  assert.ok(!serialized(result).includes('rawBody'));
};
const assertStatus = (result, id, status) => assert.equal(resultFor(result, id).status, status);
const chatBody = text => ({ choices: [{ message: { content: text } }] });
const responseBody = text => ({ output: [{ type: 'message', content: [{ type: 'output_text', text }] }] });
const crc32 = bytes => {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
};
const repliesFor = (apiType = 'chat', nonStream = jsonResponse(chatBody('body')), stream = response(200, 'data: [DONE]\n\n', { 'content-type': 'text/event-stream' })) => [
  jsonResponse({ data: [{ id: 'other-model' }] }), nonStream, stream,
];

test('探针目标摘要丢弃URL凭据、查询参数与密钥型参数', () => {
  const source = fs.readFileSync(require.resolve('../dist/main.js'), 'utf8');
  const start = source.indexOf('function safeProbeTarget(');
  const end = source.indexOf('const PROBE_ID', start);
  assert.ok(start >= 0 && end > start);
  const sandbox = { URL };
  vm.createContext(sandbox);
  const safeProbeTarget = vm.runInContext(source.slice(start, end) + '\nsafeProbeTarget', sandbox);
  const summary = safeProbeTarget(new URL('https://user:password@probe.example:8443/v1/responses?api_key=secret-token&X-Header=secret-value'));
  assert.equal(summary.targetHost, 'probe.example:8443');
  assert.equal(summary.endpointPath, '/v1/responses');
  assert.deepEqual(Object.keys(summary).sort(), ['endpointPath', 'targetHost']);
  const serialized = JSON.stringify(summary);
  for (const secret of ['user', 'password', 'secret-token', 'secret-value', 'api_key', 'X-Header', '?']) assert.equal(serialized.includes(secret), false);
});

test('createPlan设置公开字段、固定项目集合和计数', () => {
  const plan = planFor('chat', [...CORE, ...OPTIONAL]);
  for (const key of ['providerId', 'model', 'apiType', 'items', 'requestCount', 'generationCount']) assert.ok(Object.hasOwn(plan, key), `缺少 ${key}`);
  assert.equal(plan.providerId, 'provider-test');
  assert.equal(plan.model, 'model-test');
  assert.equal(plan.apiType, 'chat');
  assert.deepEqual(plan.items, [...CORE, ...OPTIONAL]);
  assert.ok(Number.isInteger(plan.requestCount));
  assert.ok(Number.isInteger(plan.generationCount));
});

test('所选计划首个请求GET模型列表且请求数准确，未列出的模型仍可通过', async () => {
  const plan = planFor();
  const { result, requests } = await runWith(plan, repliesFor());
  assert.equal(requests.length, plan.requestCount);
  assert.deepEqual([requests[0].method, requests[0].path, requests[0].body], ['GET', '/v1/models', null]);
  assert.equal(requests.reduce(count => count + 1, 0), plan.requestCount);
  assertStatus(result, 'connectivity', 'passed');
  assert.equal(resultFor(result, 'connectivity').metadata.modelListed, false);

  const invalid = await runWith(plan, [jsonResponse({ data: { id: 'model-test' } }), ...repliesFor().slice(1)]);
  assertStatus(invalid.result, 'connectivity', 'failed');
});

test('createPlan拒绝核心项目缺失、额外/重复项目、协议错误及超长字段', () => {
  assert.throws(() => createPlan({ providerId: 'provider-test', model: 'model-test', apiType: 'chat', items: ['connectivity', 'nonStream'] }));
  assert.throws(() => planFor('chat', [...CORE, 'unexpected']));
  assert.throws(() => planFor('chat', [...CORE, 'stream']));
  assert.throws(() => planFor('invalid'));
  assert.throws(() => createPlan({ providerId: 'provider-test', keyId: 'key-test', model: 'model-test', apiType: 'chat', items: CORE }));
  for (const field of ['providerId', 'model']) {
    assert.throws(() => createPlan({ providerId: 'provider-test', model: 'model-test', apiType: 'chat', items: CORE, [field]: 'x'.repeat(4097) }));
  }
});

test('Chat与Responses非流式成功时检查结构和正文', async () => {
  for (const [apiType, body, expected] of [['chat', chatBody('chat-body'), 'chat-body'], ['responses', responseBody('responses-body'), 'responses-body']]) {
    const { result, requests } = await runWith(planFor(apiType), repliesFor(apiType, jsonResponse(body)));
    assert.equal(requests.length, 3);
    assertStatus(result, 'nonStream', 'passed');
    assert.equal(resultFor(result, 'nonStream').receivedChars, expected.length);
    assert.ok(!serialized(result).includes(expected));
    assert.equal(requests[1].method, 'POST');
    assert.equal(typeof requests[1].path, 'string');
  }
});

test('Responses 上游只接受流式时将非流式项记为不确定，流式项独立判定', async () => {
  const streamRequired = jsonResponse({ error: { code: 'stream_required', message: 'This site only accepts streaming requests; please set "stream": true.' } }, 400);
  const { result, requests } = await runWith(planFor('responses'), [
    jsonResponse({ data: [{ id: 'model-test' }] }), streamRequired,
    response(200, 'data: {"type":"response.output_text.delta","delta":"pong"}\n\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\ndata: [DONE]\n\n', { 'content-type': 'text/event-stream' }),
  ]);
  const nonStream = resultFor(result, 'nonStream');
  assert.equal(nonStream.status, 'undetermined');
  assert.equal(nonStream.kind, 'stream_required');
  assert.equal(nonStream.httpStatus, 400);
  assert.equal(resultFor(result, 'stream').status, 'passed');
  assert.equal(requests.length, 3, '识别流式限制不得额外发送未经计划确认的请求');
});

test('2xx错误结构/空正文、3xx、401、无效JSON均安全失败', async t => {
  const cases = [
    ['错误结构', jsonResponse({ unexpected: true })], ['空正文', response(200, '')],
    ['重定向', response(302, '{"choices":[]}')], ['未授权', response(401, `unauthorized ${SECRET}`)],
    ['无效JSON', response(200, '{broken-json')],
  ];
  for (const [name, bad] of cases) await t.test(name, async () => {
    const { result } = await runWith(planFor('chat'), [jsonResponse({ ok: true }), bad, response(200, 'data: [DONE]\n\n', { 'content-type': 'text/event-stream' })]);
    assertStatus(result, 'nonStream', 'failed');
    assertSafe(result);
  });
});

test('超1MiB响应、timeout与AbortError不泄露异常内容', async t => {
  const cases = [
    ['超限正文', response(200, 'x'.repeat(1024 * 1024 + 1))],
    ['timeout', Object.assign(new Error(SECRET), { name: 'TimeoutError' })],
    ['AbortError', Object.assign(new Error(SECRET), { name: 'AbortError' })],
  ];
  for (const [name, bad] of cases) await t.test(name, async () => {
    const { result } = await runWith(planFor('chat'), [jsonResponse({ ok: true }), bad, response(200, 'data: [DONE]\n\n', { 'content-type': 'text/event-stream' })]);
    assert.ok(['failed', 'undetermined'].includes(resultFor(result, 'nonStream').status));
    assertSafe(result);
  });
});

test('未选择可选项目标记not_tested', async () => {
  const { result } = await runWith(planFor('chat'), repliesFor());
  for (const id of OPTIONAL) assertStatus(result, id, 'not_tested');
});

test('最多并发3个request且结果数准确', async () => {
  const plan = planFor('chat', [...CORE, 'concurrency']);
  let active = 0, maximum = 0;
  const requests = [];
  const result = await runPlan(plan, { request: async options => {
    requests.push(options); active++; maximum = Math.max(maximum, active);
    await Promise.resolve(); active--;
    return jsonResponse({ ok: true });
  } });
  assert.ok(maximum <= 3);
  assert.equal(requests.length, plan.requestCount);
  assert.equal(result.results.length, CORE.length + OPTIONAL.length);
  assert.equal(result.results.reduce((sum, item) => sum + item.requestCount, 0), requests.length);
  assertSafe(result);
});

test('Chat和Responses SSE按任意分块及CRLF解析正文、首正文时间和结束状态', async () => {
  const chatStream = response(200, [
    'data: {"choices":[{"delta":{"content":"first"},"finish_reason":null}]}\r',
    '\n\r\ndata: {"choices":[{"delta":{"content":" second"},"finish_reason":"stop"}]}\r\n\r\ndata: [DONE]\r\n\r\n',
  ], { 'content-type': 'text/event-stream' });
  const responsesStream = response(200, [
    'data: {"type":"response.output_text.delta","delta":"resp-',
    'body"}\r\n\r\ndata: {"type":"response.completed","response":{"status":"completed"}}\r\n\r\ndata: [DONE]\r\n\r\n',
  ], { 'content-type': 'text/event-stream' });
  for (const [apiType, stream, text] of [['chat', chatStream, 'first second'], ['responses', responsesStream, 'resp-body']]) {
    const { result } = await runWith(planFor(apiType), [jsonResponse({ ok: true }), jsonResponse(apiType === 'chat' ? chatBody('ok') : responseBody('ok')), stream]);
    assertStatus(result, 'stream', 'passed');
    const item = serialized(resultFor(result, 'stream'));
    assert.equal(resultFor(result, 'stream').receivedChars, text.length);
    assert.ok(!item.includes(text));
    assert.ok(resultFor(result, 'stream').firstContentMs === null || Number.isFinite(resultFor(result, 'stream').firstContentMs));
    assert.ok(resultFor(result, 'stream').finishStatus);
  }
});

test('SSE缺结束状态、缺DONE或completion失败均失败', async t => {
  const cases = [
    ['Chat缺结束状态', 'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n', 'chat'],
    ['Chat缺DONE', 'data: {"choices":[{"delta":{"content":"partial"},"finish_reason":"stop"}]}\n\n', 'chat'],
    ['Responses缺completion', 'data: {"type":"response.output_text.delta","delta":"partial"}\n\n', 'responses'],
    ['Responses completion失败', 'data: {"type":"response.failed","response":{"status":"failed"}}\n\ndata: [DONE]\n\n', 'responses'],
  ];
  for (const [name, stream, apiType] of cases) await t.test(name, async () => {
    const { result } = await runWith(planFor(apiType), [jsonResponse({ ok: true }), jsonResponse(apiType === 'chat' ? chatBody('ok') : responseBody('ok')), response(200, [stream], { 'content-type': 'text/event-stream' })]);
    assertStatus(result, 'stream', 'failed');
    assertSafe(result);
  });
});

test('fingerprint只返回匹配boolean和有限metadata，不含文本', async () => {
  const plan = planFor('chat', [...CORE, 'fingerprint']);
  const { result } = await runWith(plan, [jsonResponse({ ok: true }), jsonResponse(chatBody(SECRET)), response(200, 'data: [DONE]\n\n', { 'content-type': 'text/event-stream' }), jsonResponse(chatBody(SECRET))]);
  const item = resultFor(result, 'fingerprint');
  assert.equal(item.status === 'passed' || item.status === 'failed' || item.status === 'undetermined', true);
  assert.equal(typeof item.exactMatch, 'boolean');
  assert.ok(Object.keys(item.metadata).length <= 8);
  assertSafe(result);
});

test('safeMetadata不回显object/model/system_fingerprint秘密值且仅保留安全字段', async () => {
  const plan = planFor();
  const secrets = ['SECRET_OBJECT', 'SECRET_MODEL', 'SECRET_FINGERPRINT'];
  const metadataBody = { choices: [{ message: { content: 'safe' } }], object: secrets[0], model: secrets[1], system_fingerprint: secrets[2] };
  const { result } = await runWith(plan, [jsonResponse({ data: [{ id: 'model-test' }] }), jsonResponse(metadataBody), response(200, 'data: [DONE]\\n\\n', { 'content-type': 'text/event-stream' })]);
  const output = serialized(result);
  for (const secret of secrets) assert.ok(!output.includes(secret));
  const metadata = resultFor(result, 'nonStream').metadata;
  assert.ok(Object.keys(metadata).every(key => ['modelMatchesRequested', 'hasSystemFingerprint', 'objectType', 'status'].includes(key)));
  assert.ok(Object.values(metadata).every(value => typeof value === 'boolean' || typeof value === 'string'));
  assert.equal(metadata.modelMatchesRequested, false);
  assert.equal(metadata.hasSystemFingerprint, true);
  const connectivityMetadata = resultFor(result, 'connectivity').metadata;
  assert.deepEqual(Object.keys(connectivityMetadata).sort(), ['hasSystemFingerprint', 'modelListed', 'modelMatchesRequested']);
  assert.ok(Object.values(connectivityMetadata).every(value => typeof value === 'boolean'));
  assert.equal(connectivityMetadata.modelListed, true);
});

test('非2xx与错误content-type响应记录destroy调用', async t => {
  for (const [name, statusCode, headers] of [['非2xx', 503, { 'content-type': 'application/json' }], ['错误content-type', 200, { 'content-type': 'text/html' }]]) await t.test(name, async () => {
    let destroyed = 0;
    const bad = response(statusCode, 'failure', headers, () => destroyed++);
    const { result } = await runWith(planFor(), [bad, jsonResponse(chatBody('ok')), response(200, 'data: [DONE]\\n\\n', { 'content-type': 'text/event-stream' })]);
    assert.equal(destroyed, 1);
    assertSafe(result);
  });
});

test('response body timeout与AbortError错误不泄漏且destroy逻辑确定', async t => {
  for (const name of ['TimeoutError', 'AbortError']) await t.test(name, async () => {
    let destroyed = 0;
    const error = Object.assign(new Error(SECRET), { name });
    const { result } = await runWith(planFor(), [jsonResponse({ data: [{ id: 'model-test' }] }), response(200, error, undefined, () => destroyed++), response(200, 'data: [DONE]\\n\\n', { 'content-type': 'text/event-stream' })]);
    assert.equal(resultFor(result, 'nonStream').status, 'undetermined');
    assert.equal(destroyed, 1);
    assertSafe(result);
  });
});

test('外部AbortSignal取消并发3请求且不泄漏错误原文', async () => {
  const plan = planFor('chat', [...CORE, 'concurrency']);
  const external = new AbortController();
  const signals = [];
  let releaseStarted;
  const allStarted = new Promise(resolve => { releaseStarted = resolve; });
  const requests = [];
  const resultPromise = runPlan(plan, { signal: external.signal, request: async options => {
    requests.push(options);
    if (requests.length === 1) return jsonResponse({ data: [{ id: 'model-test' }] });
    if (requests.length === 2) return jsonResponse(chatBody('ok'));
    if (requests.length === 3) return response(200, 'data: [DONE]\\n\\n', { 'content-type': 'text/event-stream' });
    signals.push(options.signal);
    if (signals.length === 3) releaseStarted();
    return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(new Error(SECRET), { name: 'AbortError' })), { once: true }));
  } });
  await allStarted;
  external.abort();
  const result = await resultPromise;
  assert.equal(signals.length, 3);
  assert.ok(signals.every(signal => signal.aborted));
  const concurrency = resultFor(result, 'concurrency');
  assert.equal(concurrency.requestCount, 3);
  assert.equal(concurrency.status, 'undetermined');
  assert.equal(concurrency.kind, 'abort_error');
  assert.equal(concurrency.passedCount, 0);
  assert.equal(concurrency.failedCount, 0, '并发请求全由取消中止时不得报告为供应商失败');
  assertSafe(result);
});

test('tool只检查返回结果，不调用工具', async () => {
  const plan = planFor('chat', [...CORE, 'tool']);
  const toolBody = { choices: [{ message: { tool_calls: [{ id: 'call-1', function: { name: 'lookup', arguments: '{"q":"x"}' } }] } }] };
  const { result, requests } = await runWith(plan, [jsonResponse({ ok: true }), jsonResponse(toolBody), response(200, 'data: [DONE]\n\n', { 'content-type': 'text/event-stream' }), jsonResponse(toolBody)]);
  assert.equal(requests.length, plan.requestCount);
  assert.ok(!requests.some(request => serialized(request.body).includes('tool_result')));
  assertSafe(result);
});

test('image响应精确42、非42和空正文分别映射为安全布尔结果', async t => {
  const plan = planFor('chat', [...CORE, 'image']);
  for (const [content, recognized, status] of [['42', true, 'passed'], ['41', false, 'failed'], ['', false, 'failed']]) await t.test(JSON.stringify(content), async () => {
    const body = { choices: [{ message: { content } }] };
    const { result, requests } = await runWith(plan, [jsonResponse({ data: [{ id: 'other-model' }] }), jsonResponse(chatBody('ok')), response(200, 'data: [DONE]\\n\\n', { 'content-type': 'text/event-stream' }), jsonResponse(body)]);
    const sent = requests[3].body.messages[0].content.find(part => part.type === 'image_url').image_url.url;
    assert.ok(sent.startsWith('data:image/png;base64,'));
    const png = Buffer.from(sent.slice('data:image/png;base64,'.length), 'base64');
    assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    assert.equal(png.readUInt32BE(16), 160);
    assert.equal(png.readUInt32BE(20), 160);
    const zlib = require('node:zlib');
    let offset = 8;
    let compressed = Buffer.alloc(0);
    while (offset < png.length) {
      const length = png.readUInt32BE(offset);
      const type = png.subarray(offset + 4, offset + 8);
      const data = png.subarray(offset + 8, offset + 8 + length);
      const expectedCrc = png.readUInt32BE(offset + 8 + length);
      assert.equal(expectedCrc, crc32(Buffer.concat([type, data])));
      if (type.toString() === 'IDAT') compressed = Buffer.concat([compressed, data]);
      offset += 12 + length;
    }
    assert.equal(zlib.inflateSync(compressed).length, 160 * (1 + 160 * 3));
    assert.equal(requests.length, plan.requestCount);
    assert.equal(resultFor(result, 'image').recognized42, recognized);
    assertStatus(result, 'image', status);
    assertSafe(result);
    assert.ok(!serialized(result).includes(sent.slice('data:image/png;base64,'.length)));
  });
});

test('image返回仅包含正文字符数，不包含正文原文', async () => {
  const plan = planFor('chat', [...CORE, 'image']);
  const imageBody = { choices: [{ message: { content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,' + SECRET } }] } }] };
  const { result } = await runWith(plan, [jsonResponse({ ok: true }), jsonResponse(chatBody('ok')), response(200, 'data: [DONE]\n\n', { 'content-type': 'text/event-stream' }), jsonResponse(imageBody)]);
  const item = resultFor(result, 'image');
  assert.equal(typeof item.receivedChars, 'number');
  assertSafe(result);

});
