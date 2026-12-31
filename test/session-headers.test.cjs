'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const codexIdentity = require('../dist/codex-identity');

function fixture(extra = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../dist/main.js'), 'utf8');
  const start = source.indexOf('const PROFILES = {');
  const end = source.indexOf('\n};', start) + 3;
  const beginFunction = source.indexOf('function buildUpstreamHeaders(');
  const endFunction = source.indexOf('\nfunction buildTargetUrl', beginFunction);
  assert.ok(start >= 0 && end > start && beginFunction >= 0 && endFunction > beginFunction);
  const config = {
    removeHeaders: ['host', 'content-length', 'connection'], stripStainless: true,
    extraHeaders: {}, token: '', authEnabled: false, codexVersion: 'latest', ...extra,
  };
  const sandbox = { config, providers: require('../dist/providers'), codexIdentity };
  vm.runInNewContext(source.slice(start, end) + '\n' + source.slice(beginFunction, endFunction) +
    '\nglobalThis.headers = (value, overrides) => buildUpstreamHeaders({headers: value}, PROFILES.codex, Object.assign({}, config, overrides || {}));', sandbox, { timeout: 1000 });
  return { headers: sandbox.headers, config };
}

test('无入站会话头时生成稳定的 Codex UUID 身份', () => {
  codexIdentity.resetIdentityState();
  const { headers } = fixture();
  const first = headers({});
  const second = headers({});
  assert.match(first['session-id'], codexIdentity.UUID_PATTERN);
  assert.equal(first['session-id'], first['thread-id']);
  assert.equal(first['x-client-request-id'], first['thread-id']);
  assert.equal(first['x-codex-window-id'], first['thread-id'] + ':0');
  assert.equal(first['originator'], 'codex_cli_rs');
  assert.equal(first.accept, 'text/event-stream');
  assert.equal(first['x-codex-exclude'], 'tools,usage.attribution');
  const meta = JSON.parse(first['x-codex-turn-metadata']);
  assert.equal(meta.session_id, first['session-id']);
  assert.equal(meta.thread_id, first['thread-id']);
  assert.equal(meta.window_id, first['x-codex-window-id']);
  assert.equal(meta.request_kind, 'turn');
  assert.notEqual(first['x-codex-turn-metadata'], second['x-codex-turn-metadata']);
});

test('入站 x-aicode-session-id 映射为稳定 Codex 身份且不泄露原名', () => {
  codexIdentity.resetIdentityState();
  const { headers } = fixture();
  const a = headers({ 'x-aicode-session-id': 'aicode-session-A' });
  const b = headers({ 'x-aicode-session-id': 'aicode-session-A' });
  const c = headers({ 'x-aicode-session-id': 'aicode-session-B' });
  assert.equal(a['session-id'], b['session-id']);
  assert.notEqual(a['session-id'], c['session-id']);
  assert.equal(a['x-aicode-session-id'], undefined);
  assert.equal(a['x-session-id'], undefined);
  assert.equal(a['session_id'], undefined);
});

test('旧式会话头与 thread-id 都不再透传或原样保留', () => {
  const { headers } = fixture();
  const result = headers({ 'session-id': 'legacy-A', session_id: 'legacy-B', 'thread-id': 'thread-C', 'x-conversation-id': 'conv' });
  assert.notEqual(result['session-id'], 'legacy-A');
  assert.equal(result.session_id, undefined);
  assert.notEqual(result['thread-id'], 'thread-C');
  assert.equal(result['x-conversation-id'], undefined);
});

test('入站 x-stainless-* 与 SDK 特征头一律不出现', () => {
  const { headers } = fixture();
  const result = headers({ 'x-stainless-lang': 'js', 'x-stainless-package-version': '4.71.0', accept: 'application/json' });
  assert.equal(Object.keys(result).some((key) => key.startsWith('x-stainless')), false);
  assert.equal(result.accept, 'text/event-stream');
});

test('accept 始终被强制为 SSE，即使配置了额外头', () => {
  const withExtra = fixture({ extraHeaders: { accept: 'application/json' } });
  const result = withExtra.headers({});
  assert.equal(result.accept, 'text/event-stream');
});

test('额外请求头不能覆盖 Codex 身份头与 UA', () => {
  const withExtra = fixture({ extraHeaders: { 'session-id': 'user-session', 'user-agent': 'curl/8.0' } });
  const result = withExtra.headers({});
  assert.notEqual(result['session-id'], 'user-session');
  assert.match(result['user-agent'], /^codex_cli_rs\/0\.180\.0 /);
});

test('异常头注入被拒绝：x-aicode-* 全部过滤', () => {
  const { headers } = fixture();
  const result = headers({ 'x-aicode-run-id': 'run-1', 'x-aicode-session': 'sess-1', 'aicode-session-id': 'id-1', 'x-client-session-id': 'c' });
  assert.equal(result['x-aicode-run-id'], undefined);
  assert.equal(result['x-aicode-session'], undefined);
  assert.equal(result['aicode-session-id'], undefined);
  assert.equal(result['x-client-session-id'], undefined);
});

test('代理鉴权注入及客户端鉴权隔离保持原行为', () => {
  const result = fixture({ token: 'test-upstream', tokenMode: 'bearer' }).headers({ authorization: 'Bearer test-client' });
  assert.equal(result.authorization, 'Bearer test-upstream');
});

test('Codex 版本头默认跟随最新且可按供应商覆盖', () => {
  assert.equal(fixture().headers({})['user-agent'], 'codex_cli_rs/0.180.0 (Mac OS 15.0.0; arm64) xterm-256color');
  const pinned = fixture().headers({}, { codexVersion: '0.160.0' });
  assert.equal(pinned['user-agent'], 'codex_cli_rs/0.160.0 (Mac OS 15.0.0; arm64) xterm-256color');
});

test('Codex 条件头补齐：exclude-stream-fields、beta-features、installation-id 与 turn-state 回放', () => {
  codexIdentity.resetIdentityState();
  const { headers } = fixture();
  const result = headers({ 'x-aicode-session-id': 'conditional-headers' });
  assert.equal(result['x-codex-exclude-stream-fields'], 'delta.sequence_number,reasoning.added.encrypted_content');
  assert.equal(result['x-codex-beta-features'], 'remote_compaction_v2');
  assert.match(result['x-codex-installation-id'], codexIdentity.UUID_PATTERN);
  assert.equal(result['x-codex-installation-id'], JSON.parse(result['x-codex-turn-metadata']).installation_id);
  assert.equal(result['x-codex-turn-state'], undefined, '未收到上游 turn-state 时不发');
  codexIdentity.rememberTurnState(undefined, undefined, codexIdentity.conversationKey({ 'x-aicode-session-id': 'conditional-headers' }), 'sticky-token-1');
  const replay = headers({ 'x-aicode-session-id': 'conditional-headers' });
  assert.equal(replay['x-codex-turn-state'], 'sticky-token-1');
  const other = headers({ 'x-aicode-session-id': 'other-session' });
  assert.equal(other['x-codex-turn-state'], undefined, '不同会话不复用 turn-state');
  const otherProvider = headers({ 'x-aicode-session-id': 'conditional-headers' }, { id: 'provider-b' });
  assert.equal(otherProvider['x-codex-turn-state'], undefined, '不同供应商不复用 turn-state');
  codexIdentity.rememberTurnState('p1', 'https://old.example/v1', 'upstream-session', 'sticky-old');
  const sameUpstream = headers({ 'x-aicode-session-id': 'upstream-session' }, { id: 'p1', upstream: 'https://old.example/v1' });
  assert.equal(sameUpstream['x-codex-turn-state'], 'sticky-old');
  const newUpstream = headers({ 'x-aicode-session-id': 'upstream-session' }, { id: 'p1', upstream: 'https://new.example/v1' });
  assert.equal(newUpstream['x-codex-turn-state'], undefined, '同 ID 换上游不复用旧 turn-state');
});

test('codexIdentityStrip 默认剥离、关闭后放行非白名单入站头', () => {
  const { headers } = fixture();
  const stripped = headers({ 'x-aicode-run-id': 'run-1' });
  assert.equal(stripped['x-aicode-run-id'], undefined);
  const passthrough = headers({ 'x-aicode-run-id': 'run-1', 'x-custom-meta': 'ok', 'x-stainless-lang': 'js' }, { codexIdentityStrip: false });
  assert.equal(passthrough['x-aicode-run-id'], 'run-1');
  assert.equal(passthrough['x-custom-meta'], 'ok');
  assert.equal(passthrough['x-stainless-lang'], undefined, 'stripStainless 仍然生效');
  const guarded = headers({ 'x-codex-turn-state': 'client-injected', 'x-openai-subagent': 'review', 'x-codex-beta-features': 'fake', 'proxy-authorization': 'Basic secret' }, { codexIdentityStrip: false });
  assert.equal(guarded['x-codex-turn-state'], undefined, '入站同名身份头不得透传');
  assert.equal(guarded['x-openai-subagent'], undefined);
  assert.equal(guarded['x-codex-beta-features'], 'remote_compaction_v2');
  assert.equal(guarded['proxy-authorization'], undefined, '逐跳代理凭据永不外发');
});

test('窗口号在折叠后递增并体现在窗口头与元数据里', () => {
  codexIdentity.resetIdentityState();
  const { headers } = fixture();
  const incoming = { 'x-aicode-session-id': 'window-test' };
  const before = headers(incoming);
  const key = codexIdentity.conversationKey(incoming);
  codexIdentity.bumpWindow(key);
  const after = headers(incoming);
  assert.equal(before['x-codex-window-id'], before['thread-id'] + ':0');
  assert.equal(after['x-codex-window-id'], after['thread-id'] + ':1');
  assert.equal(JSON.parse(after['x-codex-turn-metadata']).window_number, 1);
  assert.equal(after['thread-id'], before['thread-id']);
});
