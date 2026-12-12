'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

class ConfigStore {
  constructor(dataDir, hostCall, filename = 'config.json', options = {}) {
    if (dataDir && (!path.isAbsolute(dataDir) || /[\r\n]/.test(dataDir))) throw new Error('插件数据目录无效，拒绝保存配置');
    this.file = dataDir ? path.join(dataDir, filename) : null;
    this.hostPath = 'data://' + filename;
    this.hostCall = hostCall;
    this.validate = typeof options.validate === 'function' ? options.validate : null;
    this.queue = Promise.resolve();
    this.lockTimeoutMs = Number.isInteger(options.lockTimeoutMs) ? options.lockTimeoutMs : 2000;
    this.lockStaleMs = Number.isInteger(options.lockStaleMs) ? options.lockStaleMs : 30000;
    this.lockStatus = { state: this.file ? 'not-acquired' : 'host-fs', acquired: null, at: null, reason: null };
  }

  getLockStatus() {
    return { ...this.lockStatus };
  }

  setLockStatus(state, acquired, reason = null) {
    this.lockStatus = { state, acquired, at: new Date().toISOString(), reason: reason ? String(reason).slice(0, 200) : null };
  }

  async read() {
    if (this.file) {
      try { return await fs.readFile(this.file, 'utf8'); }
      catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    }
    try {
      const result = await this.hostCall('host.fs.read', { path: this.hostPath }, 15000);
      return typeof result === 'string' ? result : (result?.content ?? result?.text);
    } catch (error) {
      if (!/not a file|ENOENT|NOT_FOUND|FileNotFound|不存在|no such file/i.test(String(error.code || '') + ' ' + error.message)) throw error;
      const stat = await this.hostCall('host.fs.stat', { path: this.hostPath }, 15000);
      if (!stat || stat.exists !== false) throw error;
      return null;
    }
  }

  write(content, options = {}) {
    const operation = this.queue.then(() => this.writeFile(content, options));
    this.queue = operation.catch(() => {});
    return operation;
  }

  // 整个 read-modify-write 都在文件锁内，供计数等不可丢失更新使用。
  update(mutator) {
    const operation = this.queue.then(async () => {
      if (!this.file) {
        const previous = await this.read();
        const value = await mutator(previous);
        const content = typeof value === 'string' ? value : JSON.stringify(value);
        await this.writeFile(content);
        return content;
      }
      await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
      const lock = await this.acquireLock();
      try {
        const previous = await this.read();
        const value = await mutator(previous);
        const content = typeof value === 'string' ? value : JSON.stringify(value);
        await this.writeFileUnlocked(content, previous);
        return content;
      } finally {
        if (lock) await this.releaseLock(lock);
      }
    });
    this.queue = operation.catch(() => {});
    return operation;
  }

  async acquireLock() {
    const lockFile = this.file + '.lock';
    const token = process.pid + ':' + crypto.randomBytes(12).toString('hex');
    const deadline = Date.now() + this.lockTimeoutMs;
    for (;;) {
      let handle;
      try {
        handle = await fs.open(lockFile, 'wx', 0o600);
        await handle.writeFile(JSON.stringify({ token, pid: process.pid, createdAt: Date.now() }), 'utf8');
        await handle.sync();
        await handle.close();
        handle = null;
        this.setLockStatus('acquired', true);
        return { file: lockFile, token };
      } catch (error) {
        if (handle) await handle.close().catch(() => {});
        if (error.code !== 'EEXIST') {
          // 锁是增强保护，不得因锁文件系统错误阻断配置保存或代理服务。
          this.setLockStatus('failed-open', false, error.message);
          return null;
        }
        try {
          const stat = await fs.stat(lockFile);
          if (Date.now() - stat.mtimeMs > this.lockStaleMs) {
            await fs.unlink(lockFile);
            continue;
          }
        } catch (statError) {
          if (statError.code === 'ENOENT') continue;
          this.setLockStatus('failed-open', false, statError.message);
          return null;
        }
        if (Date.now() >= deadline) {
          this.setLockStatus('failed-open', false, 'lock timeout');
          return null;
        }
        await new Promise((resolve) => setTimeout(resolve, 20 + Math.floor(Math.random() * 20)));
      }
    }
  }

  async releaseLock(lock) {
    try {
      const raw = await fs.readFile(lock.file, 'utf8');
      const owner = JSON.parse(raw);
      if (owner.token === lock.token) await fs.unlink(lock.file);
      this.setLockStatus('released', true);
    } catch (error) {
      if (error.code !== 'ENOENT') this.setLockStatus('release-failed', true, error.message);
    }
  }

  async atomicWrite(file, content) {
    const temp = file + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
    let handle;
    try {
      handle = await fs.open(temp, 'wx', 0o600);
      await handle.writeFile(content, 'utf8');
      await handle.sync();
      await handle.close();
      handle = null;
      await fs.rename(temp, file);
    } finally {
      if (handle) await handle.close();
      await fs.unlink(temp).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    }
  }

  async writeFile(content, options = {}) {
    if (!this.file) {
      await this.hostCall('host.fs.write', { path: this.hostPath, content }, 15000);
      const actual = await this.read();
      if (actual !== content) throw new Error('配置保存后读取校验失败');
      return;
    }
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const lock = await this.acquireLock();
    try {
      await this.writeFileUnlocked(content, undefined, options.backup !== false);
    } finally {
      if (lock) await this.releaseLock(lock);
    }
  }

  async writeFileUnlocked(content, knownPrevious, backup = true) {
    const previous = knownPrevious === undefined ? await this.read() : knownPrevious;
    if (previous !== null) {
      let value;
      try { value = JSON.parse(previous); } catch (_) { throw new Error('磁盘配置已损坏，拒绝覆盖'); }
      if (this.validate) this.validate(value);
      if (backup && previous !== content) await this.atomicWrite(this.file + '.bak', previous);
    }
    await this.atomicWrite(this.file, content);
    const directory = await fs.open(path.dirname(this.file), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
    if (await this.read() !== content) throw new Error('配置保存后读取校验失败');
  }
}
module.exports = { ConfigStore };
