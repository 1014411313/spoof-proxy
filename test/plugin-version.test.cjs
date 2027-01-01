'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');
const fs = require('node:fs');
const manifest = require('../plugin.json');

test('插件介绍只保留中文，符合宿主每种语言最多 600 个 UTF-16 单元的限制', () => {
  assert.deepEqual(Object.keys(manifest.description), ['zh-CN']);
  const text = manifest.description['zh-CN'].trim();
  assert.ok(text.length > 0 && text.length <= 600);
});

test('清单 hook id 唯一，统计 handler 只声明一次', () => {
  const ids = manifest.contributes.hooks.map((hook) => hook.id);
  assert.equal(new Set(ids).size, ids.length);
  const source = fs.readFileSync(path.join(__dirname, '../dist/main.js'), 'utf8');
  for (const handler of ['compactionRunFinished', 'compactionRequestFinished', 'compactionToolStarted', 'compactionToolFinished']) {
    assert.equal(source.split(`'hooks.${handler}':`).length - 1, 1, handler);
  }
});

test('getState 与 overlay state 推送携带当前插件版本', { timeout: 10000 }, async (t) => {
  const child = spawn(process.execPath, [path.join(__dirname, '../dist/main.js')], { cwd: '/', env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.on('error', () => {});
  const files = new Map([
    ['data://config.json', JSON.stringify({ providers: [], autoStart: false })],
    ['data://overlay.json', JSON.stringify({ enabled: true })],
  ]);
  const pending = new Map();
  const overlayStates = [];
  let seq = 0;
  let overlayNotify;
  const overlayReceived = new Promise((resolve) => { overlayNotify = resolve; });
  const send = (message) => {
    if (!child.stdin.writable) return;
    try { child.stdin.write(JSON.stringify(message) + '\n'); } catch (_) {}
  };
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method === 'plugin.event') return;
    if (message.method === 'host.fs.stat') return send({ id: message.id, result: { exists: files.has(message.params.path), isDir: false } });
    if (message.method === 'host.fs.read') return send(files.has(message.params.path)
      ? { id: message.id, result: { content: files.get(message.params.path) } }
      : { id: message.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } });
    if (message.method === 'host.fs.write') { files.set(message.params.path, message.params.content); return send({ id: message.id, result: {} }); }
    if (message.method === 'host.overlay.postMessage') {
      if (message.params?.payload?.type === 'state') {
        overlayStates.push(message.params.payload.payload);
        overlayNotify();
      }
      return send({ id: message.id, result: { ok: true } });
    }
    if (message.method?.startsWith('host.overlay.')) return send({ id: message.id, result: { ok: true } });
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    if (message.error) item.reject(new Error(message.error.message));
    else item.resolve(message.result);
  });
  const call = (handler, args = {}, method = 'ui.invoke') => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    send({ jsonrpc: '2.0', id, method, params: { handler, args } });
  });
  t.after(async () => {
    if (child.exitCode !== null) return;
    child.stdin.end();
    await new Promise((resolve) => child.once('exit', resolve));
  });

  await call('hooks.boot', { sessionId: 'version-session' }, 'hook.invoke');
  const state = await call('ui.getState');
  assert.equal(state.pluginVersion, manifest.version);
  assert.match(state.compaction.snapshot.instanceId, /^[0-9a-f-]{36}$/i);
  assert.ok(Number.isSafeInteger(state.compaction.snapshot.sequence) && state.compaction.snapshot.sequence > 0);
  const next = await call('ui.getState');
  assert.equal(next.compaction.snapshot.instanceId, state.compaction.snapshot.instanceId);
  assert.ok(next.compaction.snapshot.sequence > state.compaction.snapshot.sequence);
  await overlayReceived;
  assert.ok(overlayStates.length > 0);
  const pushed = overlayStates.at(-1);
  assert.equal(pushed.pluginVersion, manifest.version);
  assert.equal(pushed.compaction.snapshot.instanceId, state.compaction.snapshot.instanceId);
  assert.ok(Number.isSafeInteger(pushed.compaction.snapshot.sequence) && pushed.compaction.snapshot.sequence > 0);
});
