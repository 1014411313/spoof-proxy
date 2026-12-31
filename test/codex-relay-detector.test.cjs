'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const codexIdentity = require('../dist/codex-identity');
const { normalizeCodexResponsesBody } = require('../dist/codex-body');

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'codex-identity-0.180.0.json'), 'utf8'));

function sandbox() {
  const source = fs.readFileSync(path.join(__dirname, '../dist/main.js'), 'utf8');
  const start = source.indexOf('const PROFILES = {');
  const end = source.indexOf('\n};', start) + 3;
  const beginFunction = source.indexOf('function buildUpstreamHeaders(');
  const endFunction = source.indexOf('\nfunction buildTargetUrl', beginFunction);
  assert.ok(start >= 0 && end > start && beginFunction >= 0 && endFunction > beginFunction);
  const config = {
    removeHeaders: ['host', 'content-length', 'connection'], stripStainless: true,
    extraHeaders: {}, token: 'relay-test-key', tokenMode: 'bearer', authEnabled: false, codexVersion: 'latest',
  };
  const sandbox = { config, providers: require('../dist/providers'), codexIdentity };
  vm.runInNewContext(
    source.slice(start, end) + '\n' + source.slice(beginFunction, endFunction) +
    '\nglobalThis.build = (inbound, id) => buildUpstreamHeaders({ headers: inbound }, PROFILES.codex, Object.assign({}, config), id || null);',
    sandbox, { timeout: 1000 },
  );
  return sandbox;
}

// 模拟公开中转（sub2api / Archestra / CLIProxyAPI 的检测组合）对出站请求的识别。
// 顶层 instructions 是星驰兼容字段，fixture 里 0.180.0 原生没有，这里放行但注明。
function detectCodexRequest(headers, body) {
  const reasons = [];
  const ua = String(headers['user-agent'] || '');
  const originator = String(headers.originator || '');
  if (!new RegExp(fixture.userAgent.regex).test(ua)) reasons.push('user-agent');
  if (!fixture.firstPartyOriginators.includes(originator)) reasons.push('originator');
  if (!ua.startsWith(originator + '/')) reasons.push('originator-pair');
  for (const name of fixture.requestHeaders.always) if (!headers[name]) reasons.push('missing:' + name);
  if (!headers['x-codex-turn-metadata']) reasons.push('missing:x-codex-turn-metadata');
  for (const name of fixture.requestHeaders.forbiddenOnCodex) if (headers[name] !== undefined) reasons.push('forbidden:' + name);
  if (headers.accept !== 'text/event-stream') reasons.push('accept');
  if (headers['x-codex-exclude'] !== fixture.requestHeaders.values['x-codex-exclude']) reasons.push('x-codex-exclude');
  if (headers['x-codex-window-id'] !== headers['thread-id'] + ':0') reasons.push('x-codex-window-id');
  if (headers['x-client-request-id'] !== headers['thread-id']) reasons.push('x-client-request-id');
  if (headers['session-id'] !== headers['thread-id']) reasons.push('session-thread');
  const allowedFields = new Set([...fixture.body.fields, 'instructions']);
  for (const key of Object.keys(body)) if (!allowedFields.has(key)) reasons.push('body-field:' + key);
  for (const [key, expected] of Object.entries(fixture.body.defaults)) {
    const actual = body[key];
    if (Array.isArray(expected) ? !expected.every((item) => Array.isArray(actual) && actual.includes(item)) : actual !== expected) reasons.push('body-default:' + key);
  }
  if (body.prompt_cache_key !== headers['session-id']) reasons.push('prompt_cache_key');
  if (Array.isArray(body.tools)) {
    for (const tool of body.tools) {
      if (!tool || typeof tool !== 'object' || tool.type !== 'function') continue;
      if (Object.hasOwn(tool, 'function')) reasons.push('tool-chat-shape');
      if (typeof tool.name !== 'string' || !tool.name) reasons.push('tool-name');
      if (typeof tool.strict !== 'boolean') reasons.push('tool-strict');
      if (!tool.parameters || typeof tool.parameters !== 'object') reasons.push('tool-parameters');
    }
  }
  const meta = body.client_metadata || {};
  if (Object.keys(meta).sort().join(',') !== [...fixture.body.clientMetadataKeys].sort().join(',')) reasons.push('client_metadata-keys');
  if (meta.session_id !== headers['session-id'] || meta.thread_id !== headers['thread-id'] || meta.originator !== 'codex_cli_rs') reasons.push('client_metadata-values');
  if (meta['x-codex-installation-id'] !== headers['x-codex-installation-id']) reasons.push('installation-id');
  if (meta['x-codex-window-id'] !== headers['x-codex-window-id']) reasons.push('metadata-window');
  let turnMeta;
  try { turnMeta = JSON.parse(meta['x-codex-turn-metadata'] || '{}'); } catch (_) { turnMeta = null; }
  if (!turnMeta) reasons.push('turn-metadata-json');
  else if (Object.keys(turnMeta).sort().join(',') !== [...fixture.body.turnMetadataFields].sort().join(',')) reasons.push('turn-metadata-keys');
  return { codex: reasons.length === 0, reasons };
}

function inboundPayload() {
  return {
    'x-aicode-session-id': 'relay-detector-session',
    'content-type': 'application/json',
    accept: 'application/json',
  };
}

function outboundBody() {
  return {
    model: 'gpt-6.1-sol',
    instructions: 'You are Codex, based on GPT-5. You are running as a coding agent in the Codex CLI on a user\'s computer.',
    input: [
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: 'hi' },
    ],
    stream: true,
    metadata: { trace: 'drop' },
    tools: [
      { type: 'function', function: { name: 'shell', description: 'run', parameters: { type: 'object' } } },
      { type: 'custom', name: 'apply_patch', description: 'patch', format: { type: 'grammar' } },
    ],
  };
}

test('模拟中转检测器：codex 档位出站请求通过全部识别规则', () => {
  codexIdentity.resetIdentityState();
  const inbound = inboundPayload();
  const body = outboundBody();
  const identity = codexIdentity.codexIdentity(inbound, { body });
  const headers = sandbox().build(inbound, identity);
  normalizeCodexResponsesBody(body, identity, {});
  const verdict = detectCodexRequest(headers, body);
  assert.deepEqual(verdict.reasons, [], '检测器不应挑出任何问题');
  assert.equal(verdict.codex, true);
  assert.equal(headers['x-codex-beta-features'], 'remote_compaction_v2');
  assert.match(headers['x-codex-installation-id'], codexIdentity.UUID_PATTERN);
});

test('模拟中转检测器：负向样本（错误 UA / originator / 禁止头）会被拒', () => {
  codexIdentity.resetIdentityState();
  const inbound = inboundPayload();
  const body = outboundBody();
  const identity = codexIdentity.codexIdentity(inbound, { body });
  const headers = sandbox().build(inbound, identity);
  normalizeCodexResponsesBody(body, identity, {});
  const badUa = detectCodexRequest({ ...headers, 'user-agent': 'claude-cli/2.0.30 (external, cli)' }, body);
  assert.equal(badUa.codex, false);
  assert.ok(badUa.reasons.includes('user-agent'));
  const badOrigin = detectCodexRequest({ ...headers, originator: 'codex-tui' }, body);
  assert.equal(badOrigin.codex, false);
  assert.ok(badOrigin.reasons.includes('originator-pair'));
  const stained = detectCodexRequest({ ...headers, 'x-stainless-lang': 'js' }, body);
  assert.equal(stained.codex, false);
  assert.ok(stained.reasons.includes('forbidden:x-stainless-lang'));
  const badBody = { ...body, prompt_cache_key: 'wrong-session' };
  const bodyVerdict = detectCodexRequest(headers, badBody);
  assert.equal(bodyVerdict.codex, false);
  assert.ok(bodyVerdict.reasons.includes('prompt_cache_key'));
  const nestedTools = { ...body, tools: [{ type: 'function', function: { name: 'shell', description: 'run', parameters: { type: 'object' } } }] };
  const toolsVerdict = detectCodexRequest(headers, nestedTools);
  assert.equal(toolsVerdict.codex, false, '工具仍是 chat 嵌套形时检测器必须不通过');
  assert.ok(toolsVerdict.reasons.includes('tool-chat-shape'));
});
