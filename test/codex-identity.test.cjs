'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const identity = require('../dist/codex-identity');

test('会话键优先级与兜底', () => {
  assert.equal(identity.conversationKey({ 'x-aicode-session-id': 'a' }), 'a');
  assert.equal(identity.conversationKey({ 'x-aicode-session-id': 'a', 'session-id': 'b' }), 'a|b');
  assert.equal(identity.conversationKey({ 'session-id': 'b', 'x-aicode-session-id': 'a' }), 'a|b');
  assert.equal(identity.conversationKey({}, { prompt_cache_key: 'pck-1' }), 'pck:pck-1');
  assert.equal(identity.conversationKey({}), null);
});

test('身份字段格式：UUIDv7 会话/线程、安装 ID、窗口与元数据一致', () => {
  identity.resetIdentityState();
  const id = identity.codexIdentity({ 'x-aicode-session-id': 'sess-format' });
  const v7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.match(id.sessionId, v7);
  assert.match(id.threadId, v7);
  assert.match(id.turnId, v7);
  assert.equal(id.sessionId, id.threadId);
  assert.equal(id.windowId, `${id.threadId}:0`);
  assert.equal(id.clientMetadata.session_id, id.sessionId);
  assert.equal(id.clientMetadata.originator, 'codex_cli_rs');
  assert.equal(id.clientMetadata['x-codex-installation-id'], id.installationId);
  assert.deepEqual(JSON.parse(id.clientMetadata['x-codex-turn-metadata']), id.turnMetadataObject);
  assert.equal(id.turnMetadataObject.request_kind, 'turn');
  assert.equal(id.turnMetadataObject.window_number, 0);
});

test('同一会话稳定、不同会话隔离，窗口折叠递增且保留历史', () => {
  identity.resetIdentityState();
  const a1 = identity.codexIdentity({ 'x-aicode-session-id': 'sess-a' });
  const a2 = identity.codexIdentity({ 'x-aicode-session-id': 'sess-a' });
  const b = identity.codexIdentity({ 'x-aicode-session-id': 'sess-b' });
  assert.equal(a1.sessionId, a2.sessionId);
  assert.notEqual(a1.sessionId, b.sessionId);
  assert.notEqual(a1.turnId, a2.turnId);
  identity.bumpWindow(a1.key);
  const a3 = identity.codexIdentity({ 'x-aicode-session-id': 'sess-a' });
  assert.equal(a3.windowNumber, 1);
  assert.equal(a3.windowId, `${a1.threadId}:1`);
  assert.equal(JSON.parse(a3.turnMetadata).window_number, 1);
  const b2 = identity.codexIdentity({ 'x-aicode-session-id': 'sess-b' });
  assert.equal(b2.windowNumber, 0);
});

test('已有 UUID 形态 session-id 复用为线程，其余派生且不泄露原值', () => {
  const uuid = '019a2f1c-4b7d-7e00-8f1a-2b3c4d5e6f70';
  const reused = identity.codexIdentity({ 'session-id': uuid });
  assert.equal(reused.threadId, uuid);
  const legacy = identity.codexIdentity({ 'x-aicode-session-id': 'legacy plain text' });
  assert.notEqual(legacy.threadId, 'legacy plain text');
  assert.match(legacy.threadId, /^[0-9a-f-]{36}$/);
});

test('安装 ID 稳定且符合 UUID 格式', () => {
  const a = identity.installationId('seed-1');
  const b = identity.installationId('seed-1');
  const c = identity.installationId('seed-2');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('turn-state 按供应商+会话键隔离，超长值不截断保存', () => {
  identity.resetIdentityState();
  identity.rememberTurnState('provider-a', 'https://a.example/v1', 'session-1', 'token-a');
  identity.rememberTurnState('provider-b', 'https://b.example/v1', 'session-1', 'token-b');
  assert.equal(identity.turnState('provider-a', 'https://a.example/v1', 'session-1'), 'token-a');
  assert.equal(identity.turnState('provider-b', 'https://b.example/v1', 'session-1'), 'token-b');
  assert.equal(identity.turnState('provider-a', 'https://a.example/v1', 'session-2'), null);
  assert.equal(identity.turnState('provider-a', 'https://changed.example/v1', 'session-1'), null);
  identity.rememberTurnState('provider-a', 'https://a.example/v1', 'anonymous', 'token-anon');
  assert.equal(identity.turnState('provider-a', 'https://a.example/v1', 'anonymous'), null);
  const long = 'x'.repeat(513);
  identity.rememberTurnState('provider-a', 'https://a.example/v1', 'long-session', long);
  assert.equal(identity.turnState('provider-a', 'https://a.example/v1', 'long-session'), null);
  identity.rememberTurnState('provider-a', 'https://a.example/v1', 'cap-session', 'x'.repeat(512));
  assert.equal(identity.turnState('provider-a', 'https://a.example/v1', 'cap-session'), 'x'.repeat(512));
});
