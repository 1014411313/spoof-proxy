'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const DECRYPT_ERROR = '本地密钥文件缺失，已保存密钥无法解密，请重新填写';

function encrypted(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value) && value.enc === ALGORITHM;
}

class SecretCipher {
  constructor(dataDir, hostCall, StoreClass) {
    this.keyFile = dataDir ? path.join(dataDir, 'secret.key') : null;
    this.hostStore = dataDir ? null : new StoreClass(undefined, hostCall, 'secret.key');
    this.key = null;
    this.loading = null;
  }

  async readKey() {
    if (this.keyFile) {
      try {
        const key = await fs.readFile(this.keyFile);
        if (key.length !== KEY_BYTES) throw new Error('invalid key length');
        await fs.chmod(this.keyFile, 0o600);
        return key;
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw new Error(DECRYPT_ERROR);
      }
    }
    const raw = await this.hostStore.read();
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw !== 'string') throw new Error(DECRYPT_ERROR);
    const key = Buffer.from(raw.trim(), 'base64');
    if (key.length !== KEY_BYTES || key.toString('base64') !== raw.trim()) throw new Error(DECRYPT_ERROR);
    return key;
  }

  async createKey() {
    const key = crypto.randomBytes(KEY_BYTES);
    if (this.keyFile) {
      await fs.mkdir(path.dirname(this.keyFile), { recursive: true, mode: 0o700 });
      let handle;
      try {
        handle = await fs.open(this.keyFile, 'wx', 0o600);
        await handle.writeFile(key);
        await handle.sync();
      } catch (error) {
        if (error.code === 'EEXIST') return this.readKey();
        throw error;
      } finally {
        if (handle) await handle.close();
      }
      await fs.chmod(this.keyFile, 0o600);
      return key;
    }
    await this.hostStore.write(key.toString('base64'));
    return key;
  }

  async getKey(create) {
    if (this.key) return this.key;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      let key = await this.readKey();
      if (!key) {
        if (!create) throw new Error(DECRYPT_ERROR);
        key = await this.createKey();
      }
      if (!key || key.length !== KEY_BYTES) throw new Error(DECRYPT_ERROR);
      this.key = key;
      return key;
    })();
    try { return await this.loading; } finally { this.loading = null; }
  }

  async encrypt(value, aad = '') {
    if (typeof value !== 'string') throw new TypeError('待加密字段必须是字符串');
    const key = await this.getKey(true);
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
    cipher.setAAD(Buffer.from(String(aad), 'utf8'));
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return {
      enc: ALGORITHM,
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: data.toString('base64'),
    };
  }

  async decrypt(value, aad = '') {
    try {
      if (!encrypted(value) || typeof value.iv !== 'string' || typeof value.tag !== 'string' || typeof value.data !== 'string') throw new Error('invalid envelope');
      const iv = Buffer.from(value.iv, 'base64');
      const tag = Buffer.from(value.tag, 'base64');
      const data = Buffer.from(value.data, 'base64');
      if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('invalid envelope');
      const key = await this.getKey(false);
      const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
      decipher.setAAD(Buffer.from(String(aad), 'utf8'));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch (_) {
      throw new Error(DECRYPT_ERROR);
    }
  }
}

function visitConfigSecrets(value, action) {
  const tasks = [];
  for (const field of ['authToken', 'authPass']) {
    if (typeof value[field] === 'string' && value[field] || encrypted(value[field])) {
      tasks.push(Promise.resolve(action(value[field], `config.${field}`)).then((result) => { value[field] = result; }));
    }
  }
  for (const provider of Array.isArray(value.providers) ? value.providers : []) {
    if (!provider || typeof provider !== 'object') continue;
    for (const key of Array.isArray(provider.apiKeys) ? provider.apiKeys : []) {
      if (!key || typeof key !== 'object') continue;
      if (typeof key.value === 'string' && key.value || encrypted(key.value)) {
        tasks.push(Promise.resolve(action(key.value, `provider.${provider.id}.key.${key.id}`)).then((result) => { key.value = result; }));
      }
    }
  }
  return Promise.all(tasks);
}

function cloneConfig(value) {
  return JSON.parse(JSON.stringify(value));
}

function hasPlaintextSecrets(value) {
  if (typeof value.authToken === 'string' && value.authToken || typeof value.authPass === 'string' && value.authPass) return true;
  return (Array.isArray(value.providers) ? value.providers : []).some((provider) => provider && typeof provider === 'object'
    && (Array.isArray(provider.apiKeys) ? provider.apiKeys : []).some((key) => key && typeof key.value === 'string' && key.value));
}

async function encryptConfig(value, cipher) {
  const output = cloneConfig(value);
  await visitConfigSecrets(output, (secret, aad) => encrypted(secret) ? secret : cipher.encrypt(secret, aad));
  return output;
}

async function decryptConfig(value, cipher) {
  const output = cloneConfig(value);
  let changed = false;
  await visitConfigSecrets(output, (secret, aad) => {
    if (encrypted(secret)) return cipher.decrypt(secret, aad);
    changed = true;
    return secret;
  });
  return { config: output, changed };
}

module.exports = {
  SecretCipher, encryptConfig, decryptConfig, hasPlaintextSecrets, isEncryptedSecret: encrypted,
  DECRYPT_ERROR,
};
