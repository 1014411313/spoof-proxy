'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture(extra = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../dist/main.js'), 'utf8');
  const start = source.indexOf('const PROFILES = {');
  const end = source.indexOf('\n};', start) + 3;
  const beginFunction = source.indexOf('function buildUpstreamHeaders(');
  const endFunction = source.indexOf('\nfunction buildTargetUrl', beginFunction);
  assert.ok(start >= 0 && end > start && beginFunction >= 0 && endFunction > beginFunction);
  const config = { removeHeaders: ['host', 'content-length', 'connection'], stripStainless: true,
    extraHeaders: {}, token: '', authEnabled: false, ...extra };
  const sandbox = { config };
  vm.runInNewContext(source.slice(start, end) + '\n' + source.slice(beginFunction, endFunction) +
    '\nglobalThis.headers = value => buildUpstreamHeaders({headers: value}, PROFILES.codex);', sandbox, { timeout: 1000 });
  return { headers: sandbox.headers, config };
}

test('缺少会话头时保持缺省状态', () => {
  const { headers } = fixture();
  const result = headers({});
  assert.equal(result.session_id, undefined);
  assert.equal(result['session-id'], undefined);
});

test('现代session-id保持原值且旧式字段维持缺省', () => {
  const result = fixture().headers({ 'session-id': 'window-A' });
  assert.equal(result['session-id'], 'window-A');
  assert.equal(result.session_id, undefined);
});

test('旧式session_id保持客户端原值', () => {
  const result = fixture().headers({ session_id: 'window-A' });
  assert.equal(result.session_id, 'window-A');
});

test('显式提供的会话字段和thread-id逐项保留', () => {
  const result = fixture().headers({ 'session-id': 'modern-A', session_id: 'legacy-A', 'thread-id': 'thread-A' });
  assert.equal(result['session-id'], 'modern-A');
  assert.equal(result.session_id, 'legacy-A');
  assert.equal(result['thread-id'], 'thread-A');
});

test('独立窗口各自保持标识隔离', () => {
  const { headers } = fixture();
  assert.equal(headers({ 'session-id': 'window-A' })['session-id'], 'window-A');
  assert.equal(headers({ 'session-id': 'window-B' })['session-id'], 'window-B');
});

test('同一标识重复请求保持稳定', () => {
  const { headers } = fixture();
  for (let index = 0; index < 3; index++) assert.equal(headers({ session_id: 'window-A' }).session_id, 'window-A');
});

test('用户显式额外头保持原覆盖优先级', () => {
  const result = fixture({ extraHeaders: { session_id: 'configured' } }).headers({ session_id: 'incoming' });
  assert.equal(result.session_id, 'configured');
});

test('代理鉴权注入及客户端鉴权隔离保持原行为', () => {
  const result = fixture({ token: 'test-upstream', tokenMode: 'bearer' }).headers({ authorization: 'Bearer test-client' });
  assert.equal(result.authorization, 'Bearer test-upstream');
});

test('档位UA和受控头过滤保持原行为', () => {
  const result = fixture().headers({ host: 'local', 'content-length': '12', 'x-stainless-lang': 'other', accept: 'text/event-stream' });
  assert.equal(result.host, undefined);
  assert.equal(result['content-length'], undefined);
  assert.match(result['user-agent'], /^codex_cli_rs\//);
  const cliVersion = result['user-agent'].match(/^codex_cli_rs\/(\d+)\.(\d+)\.(\d+)/).slice(1).map(Number);
  assert.ok(cliVersion[0] > 0 || (cliVersion[1] > 177 || (cliVersion[1] === 177 && cliVersion[2] >= 4)), 'Codex CLI 伪装版本必须不低于当前稳定版 0.177.4');
  assert.equal(result.accept, 'text/event-stream');
});
