'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { SecretCipher, encryptConfig, decryptConfig, isEncryptedSecret, DECRYPT_ERROR } = require('../dist/secret-cipher');
const { ConfigStore } = require('../dist/config-store');

test('AES-256-GCM 多字段加解密往返，密文不含明文且 IV 独立', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spoof-cipher-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const cipher = new SecretCipher(dir, null, ConfigStore);
  const original = {
    authToken: 'local-token', authPass: 'local-password',
    providers: [{ id: 'p', apiKeys: [
      { id: 'one', value: 'provider-secret-one' },
      { id: 'two', value: 'provider-secret-two' },
    ] }],
  };
  const encrypted = await encryptConfig(original, cipher);
  for (const value of [encrypted.authToken, encrypted.authPass, ...encrypted.providers[0].apiKeys.map((key) => key.value)]) {
    assert.equal(isEncryptedSecret(value), true);
    assert.equal(typeof value.iv, 'string');
    assert.equal(typeof value.tag, 'string');
    assert.equal(typeof value.data, 'string');
  }
  assert.notEqual(encrypted.providers[0].apiKeys[0].value.iv, encrypted.providers[0].apiKeys[1].value.iv);
  assert.doesNotMatch(JSON.stringify(encrypted), /local-token|local-password|provider-secret/);
  const decrypted = await decryptConfig(encrypted, cipher);
  assert.deepEqual(decrypted.config, original);
  assert.equal(decrypted.changed, false);
  const key = await fs.readFile(path.join(dir, 'secret.key'));
  assert.equal(key.length, 32);
  assert.equal((await fs.stat(path.join(dir, 'secret.key'))).mode & 0o777, 0o600);
  assert.equal(JSON.stringify(encrypted).includes(key.toString('base64')), false);
});

function runtime(dataDir) {
  const child = spawn(process.execPath, [path.join(__dirname, '../dist/main.js')], {
    cwd: '/', env: { ...process.env, AICODE_DATA_DIR: dataDir }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.on('error', () => {});
  const pending = new Map();
  let seq = 0;
  const send = (message) => {
    if (!child.stdin.writable) return;
    try { child.stdin.write(JSON.stringify(message) + '\n'); } catch (_) {}
  };
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method === 'host.fs.stat') return send({ id: message.id, result: { exists: false, isDir: false } });
    if (message.method === 'host.fs.read') return send({ id: message.id, error: { code: 'FILE_NOT_FOUND', message: 'not found' } });
    if (message.method === 'host.fs.write') return send({ id: message.id, result: {} });
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    if (message.error) item.reject(new Error(message.error.message));
    else item.resolve(message.result);
  });
  return {
    call(handler, args = {}) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        send({ jsonrpc: '2.0', id, method: 'ui.invoke', params: { handler, args } });
      });
    },
    async close() {
      if (child.exitCode !== null) return;
      child.stdin.end();
      await new Promise((resolve) => child.once('exit', resolve));
    },
  };
}

const LEGACY_CONFIG = {
  port: 8788, autoStart: false, authEnabled: true, authMode: 'bearer', authToken: 'legacy-local-token', authPass: 'legacy-local-pass',
  defaultProviderId: 'a',
  providers: [{ id: 'a', upstream: 'http://127.0.0.1:1', apiKeys: [{ id: 'key', value: 'legacy-provider-secret' }] }],
};

test('旧明文首次读取自动迁移，UI 解密显示，磁盘和备份均无明文', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spoof-migration-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  await fs.writeFile(file, JSON.stringify(LEGACY_CONFIG), { mode: 0o600 });
  const rt = runtime(dir);
  try {
    const state = await rt.call('ui.getState');
    assert.equal(state.config.providers[0].apiKeys[0].value, 'legacy-provider-secret');
    assert.equal(state.config.authToken, '****');
    assert.equal(state.config.authPass, '****');
  } finally { await rt.close(); }
  const raw = await fs.readFile(file, 'utf8');
  const disk = JSON.parse(raw);
  assert.equal(isEncryptedSecret(disk.providers[0].apiKeys[0].value), true);
  assert.equal(isEncryptedSecret(disk.authToken), true);
  assert.equal(isEncryptedSecret(disk.authPass), true);
  assert.doesNotMatch(raw, /legacy-local-token|legacy-local-pass|legacy-provider-secret/);
  assert.equal((await fs.stat(path.join(dir, 'secret.key'))).mode & 0o777, 0o600);
  await assert.rejects(fs.stat(file + '.bak'), /ENOENT/);
});

test('密钥文件丢失或损坏时报中文并原样保留密文', async (t) => {
  for (const mode of ['missing', 'corrupt']) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), `spoof-key-${mode}-`));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'config.json');
    await fs.writeFile(file, JSON.stringify(LEGACY_CONFIG), { mode: 0o600 });
    const first = runtime(dir);
    try { await first.call('ui.getState'); } finally { await first.close(); }
    const before = await fs.readFile(file, 'utf8');
    assert.equal(isEncryptedSecret(JSON.parse(before).providers[0].apiKeys[0].value), true);
    if (mode === 'missing') await fs.unlink(path.join(dir, 'secret.key'));
    else await fs.writeFile(path.join(dir, 'secret.key'), 'broken-key', { mode: 0o600 });

    const second = runtime(dir);
    try {
      await assert.rejects(second.call('ui.getState'), (error) => {
        assert.equal(error.message, DECRYPT_ERROR);
        return true;
      });
    } finally { await second.close(); }
    assert.equal(await fs.readFile(file, 'utf8'), before, '解密失败不得覆盖或清空密文');
  }
});
