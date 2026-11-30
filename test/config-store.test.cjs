'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ConfigStore } = require('../dist/config-store');

test('损坏的真实配置不会被覆盖，失败后可继续保存', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spoof-store-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  const store = new ConfigStore(dir, () => { throw Error('不应调用宿主路径接口'); });
  await fs.writeFile(file, '{broken');
  await assert.rejects(store.write('{"providers":[]}'), /损坏/);
  assert.equal(await fs.readFile(file, 'utf8'), '{broken');
  await fs.writeFile(file, '{"providers":[]}');
  await store.write('{"providers":[],"autoStart":false}');
  assert.equal(await store.read(), '{"providers":[],"autoStart":false}');
  assert.equal(await fs.readFile(file + '.bak', 'utf8'), '{"providers":[]}');
  assert.ok((await fs.readdir(dir)).every(name => !name.endsWith('.tmp')));
});

test('非配置存储可覆盖旧数组文件并写入对象', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spoof-store-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'runtime-logs.json');
  await fs.writeFile(file, '[{"at":"2026-01-01T00:00:00.000Z","event":"old"}]');
  const store = new ConfigStore(dir, () => { throw Error('不应调用宿主路径接口'); }, 'runtime-logs.json');
  await store.write(JSON.stringify({ version: 1, entries: [] }));
  assert.equal(await fs.readFile(file, 'utf8'), '{"version":1,"entries":[]}');
  assert.equal(await fs.readFile(file + '.bak', 'utf8'), '[{"at":"2026-01-01T00:00:00.000Z","event":"old"}]');
});

test('配置存储的结构校验仍拒绝数组', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spoof-store-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  await fs.writeFile(file, '[]');
  const store = new ConfigStore(dir, () => { throw Error('不应调用宿主路径接口'); }, 'config.json', {
    validate: (value) => { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('磁盘配置格式无效，拒绝覆盖'); },
  });
  await assert.rejects(store.write('{}'), /格式无效/);
  assert.equal(await fs.readFile(file, 'utf8'), '[]');
});

test('数据目录受到错误文本污染时拒绝建立存储', () => {
  assert.throws(() => new ConfigStore('sh: getcwd failed\n/root/data'), /目录无效/);
  assert.throws(() => new ConfigStore('/sh: getcwd failed\n/root/data'), /目录无效/);
  assert.throws(() => new ConfigStore('relative/data'), /目录无效/);
});

test('宿主声称保存成功但读取内容不一致时不返回成功', async () => {
  const store = new ConfigStore(undefined, async method => method === 'host.fs.read' ? { content: '{}' } : {});
  await assert.rejects(store.write('{"providers":[]}'), /读取校验失败/);
});
