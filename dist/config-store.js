'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

class ConfigStore {
  constructor(dataDir, hostCall, filename = 'config.json') {
    if (dataDir && (!path.isAbsolute(dataDir) || /[\r\n]/.test(dataDir))) throw new Error('插件数据目录无效，拒绝保存配置');
    this.file = dataDir ? path.join(dataDir, filename) : null;
    this.hostPath = 'data://' + filename;
    this.hostCall = hostCall;
    this.queue = Promise.resolve();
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

  write(content) {
    const operation = this.queue.then(() => this.writeFile(content));
    this.queue = operation.catch(() => {});
    return operation;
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

  async writeFile(content) {
    if (!this.file) {
      await this.hostCall('host.fs.write', { path: this.hostPath, content }, 15000);
      const actual = await this.read();
      if (actual !== content) throw new Error('配置保存后读取校验失败');
      return;
    }
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const previous = await this.read();
    if (previous !== null) {
      let value;
      try { value = JSON.parse(previous); } catch (_) { throw new Error('磁盘配置已损坏，拒绝覆盖'); }
      if (!value || typeof value !== 'object' || Array.isArray(value) ||
        (Object.hasOwn(value, 'providers') && !Array.isArray(value.providers))) throw new Error('磁盘配置格式无效，拒绝覆盖');
      if (previous !== content) await this.atomicWrite(this.file + '.bak', previous);
    }
    await this.atomicWrite(this.file, content);
    const directory = await fs.open(path.dirname(this.file), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
    if (await this.read() !== content) throw new Error('配置保存后读取校验失败');
  }
}
module.exports = { ConfigStore };
