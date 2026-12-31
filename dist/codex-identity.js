'use strict';

const crypto = require('node:crypto');

const INBOUND_HEADER_ALLOWLIST = new Set(['accept', 'content-type', 'content-encoding']);

const SESSION_HEADER_NAMES = [
  'x-aicode-session-id', 'session-id', 'session_id',
  'x-session-id', 'x-aicode-session', 'aicode-session-id',
  'x-client-session-id', 'x-conversation-id',
];

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const windows = new Map();
const turnStates = new Map();

function lowerHeaders(headers) {
  const out = {};
  if (!headers || typeof headers !== 'object') return out;
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === 'string') out[key.toLowerCase()] = value;
    else if (Array.isArray(value) && typeof value[0] === 'string') out[key.toLowerCase()] = value[0];
  }
  return out;
}

function formatUuid(bytes) {
  const hex = Buffer.from(bytes).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function uuidFromDigest(seed) {
  const bytes = Buffer.from(crypto.createHash('sha256').update(String(seed)).digest().subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return formatUuid(bytes);
}

function uuidv7(now = Date.now()) {
  const bytes = crypto.randomBytes(16);
  let stamp = BigInt(now);
  for (let i = 5; i >= 0; i -= 1) {
    bytes[i] = Number(stamp & 0xffn);
    stamp >>= 8n;
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return formatUuid(bytes);
}

function conversationKey(headers, body) {
  const lower = lowerHeaders(headers);
  const values = [];
  for (const name of SESSION_HEADER_NAMES) {
    const value = lower[name];
    if (typeof value !== 'string' || !value.trim() || value.length > 256) continue;
    const trimmed = value.trim();
    if (!values.includes(trimmed)) values.push(trimmed);
  }
  if (values.length === 1) return values[0];
  if (values.length > 1) return values.sort().join('|');
  if (body && typeof body.prompt_cache_key === 'string' && body.prompt_cache_key) return 'pck:' + body.prompt_cache_key.slice(0, 200);
  return null;
}

function installationId(seed) {
  const source = seed || process.env.AICODE_DATA_DIR || process.env.HOME || 'aicode';
  return uuidFromDigest('codex-installation:' + source);
}

function windowNumber(key) {
  return windows.get(key) || 0;
}

function bumpWindow(key) {
  const next = windowNumber(key) + 1;
  windows.set(key, next);
  if (windows.size > 4096) windows.delete(windows.keys().next().value);
  return next;
}

function turnStateKey(providerId, upstream, key) {
  // 命名空间含有效 upstream 摘要（不存凭据）：同 ID 换上游后不复用旧上游的状态
  const upstreamDigest = upstream
    ? crypto.createHash('sha256').update(String(upstream)).digest('hex').slice(0, 16)
    : '';
  return String(providerId || '') + '\u0000' + upstreamDigest + '\u0000' + String(key || '');
}

const MAX_TURN_STATE_CHARS = 512;

function rememberTurnState(providerId, upstream, key, value) {
  // 超长值整条拒绝，不截断：截断后的不透明路由 token 回放出去也不合法
  if (!key || key === 'anonymous' || typeof value !== 'string' || !value || value.length > MAX_TURN_STATE_CHARS) return;
  turnStates.set(turnStateKey(providerId, upstream, key), value);
  if (turnStates.size > 4096) turnStates.delete(turnStates.keys().next().value);
}

function turnState(providerId, upstream, key) {
  if (!key) return null;
  return turnStates.get(turnStateKey(providerId, upstream, key)) || null;
}

function resetIdentityState() {
  windows.clear();
  turnStates.clear();
}

function codexIdentity(headers, options = {}) {
  const key = options.key || conversationKey(headers, options.body) || 'anonymous';
  const rawSession = lowerHeaders(headers)['session-id'];
  let threadId;
  if (typeof rawSession === 'string' && UUID_PATTERN.test(rawSession.trim())) {
    threadId = rawSession.trim().toLowerCase();
  } else {
    threadId = uuidFromDigest('codex-thread:' + key);
  }
  const sessionId = threadId;
  const turnId = uuidv7();
  const install = options.installationId || installationId(options.installationSeed);
  const window = windowNumber(key);
  const windowId = `${threadId}:${window}`;
  const turnMetadataObject = {
    installation_id: install,
    session_id: sessionId,
    thread_id: threadId,
    turn_id: turnId,
    window_id: windowId,
    window_number: window,
    request_kind: 'turn',
  };
  const turnMetadata = JSON.stringify(turnMetadataObject);
  const clientMetadata = {
    'x-codex-installation-id': install,
    originator: 'codex_cli_rs',
    session_id: sessionId,
    thread_id: threadId,
    'x-codex-window-id': windowId,
    turn_id: turnId,
    'x-codex-turn-metadata': turnMetadata,
  };
  return { key, sessionId, threadId, turnId, installationId: install, windowNumber: window, windowId, turnMetadata, turnMetadataObject, clientMetadata };
}

module.exports = {
  INBOUND_HEADER_ALLOWLIST,
  SESSION_HEADER_NAMES,
  UUID_PATTERN,
  conversationKey,
  codexIdentity,
  bumpWindow,
  windowNumber,
  rememberTurnState,
  turnState,
  resetIdentityState,
  installationId,
  uuidv7,
  uuidFromDigest,
};
