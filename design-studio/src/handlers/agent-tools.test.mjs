import assert from 'node:assert/strict';
import { copyFile, mkdtemp, mkdir, readFile, readdir, rm, stat, symlink } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import test from 'node:test';
import path from 'node:path';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const modules = new Map();

async function importTypeScript(relativePath) {
  const sourcePath = resolve(root, relativePath);
  if (modules.has(sourcePath)) return modules.get(sourcePath);
  const source = await readFile(sourcePath, 'utf8');
  const result = ts.transpileModule(source, {
    fileName: sourcePath,
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
  });
  let output = result.outputText;
  const imports = [...output.matchAll(/\bfrom\s*(['"])(\.{1,2}\/[^'"]+)\1/g)];
  for (const match of imports.reverse()) {
    const dependencyPath = resolve(dirname(sourcePath), `${match[2]}.ts`);
    const dependencyUrl = await importTypeScript(requireRelative(dependencyPath));
    const start = match.index + match[0].indexOf(match[2]);
    output = `${output.slice(0, start)}${dependencyUrl}${output.slice(start + match[2].length)}`;
  }
  const url = `data:text/javascript;base64,${Buffer.from(output).toString('base64')}`;
  modules.set(sourcePath, url);
  return url;
}

function requireRelative(path) {
  const relative = requirePath(path);
  return relative;
}

function requirePath(path) {
  return path.slice(root.length + 1).split('\\').join('/');
}

const agentModule = await import(await importTypeScript('src/handlers/agent-tools.ts'));
const assetModule = await import(await importTypeScript('src/handlers/offline-design-assets.ts'));
const componentModule = await import(await importTypeScript('src/handlers/offline-design-components.ts'));
const dataRoot = resolve(root, 'dist/assets/data');
const maxBytes = 8 * 1024 * 1024;

function packageReader() {
  const allowed = new Set(['icons-index.json', 'icons-builtin.json', 'photos-index.json', 'fonts-index.json', 'styles.json', 'manifest.json', 'motion.json', 'components-source.json']);
  return async (requestedPath) => {
    const path = resolve(requestedPath);
    const name = path.slice(dataRoot.length + 1);
    if (!path.startsWith(`${dataRoot}/`) || !allowed.has(name)) throw Object.assign(new Error('forbidden'), { code: 'ASSET_PATH_FORBIDDEN' });
    const info = await stat(path);
    if (!info.isFile() || info.size < 0 || info.size > maxBytes) throw Object.assign(new Error('invalid asset'), { code: 'ASSET_TOO_LARGE' });
    return JSON.parse(await readFile(path, 'utf8'));
  };
}

function invoke(handlers, handler, args) {
  return handlers[handler](args, { hostCall: async () => { throw new Error('host access forbidden in offline asset tests'); } });
}

function readPayload(text) {
  const start = text.indexOf('\n{');
  assert.ok(start >= 0, 'tool text should include metadata JSON');
  return JSON.parse(text.slice(start + 1));
}

test('find_icons uses only bundled JSON and returns offline metadata', async () => {
  const services = assetModule.createOfflineDesignAssetServices({ dataRoot, readJson: packageReader() });
  const handlers = agentModule.createAgentToolHandlers(services);
  const result = await invoke(handlers, 'tools.find_icons', { query: 'power', count: 2 });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'ok');
  assert.equal(result.service, 'icons.findIcons');
  assert.match(result.result.text, /离线/);
  assert.ok(readPayload(result.result.text).items.some((item) => item.id === 'tabler-power-outline'));
});

test('find_photos returns metadata only and never accepts a workspace dir', async () => {
  let reads = 0;
  const services = assetModule.createOfflineDesignAssetServices({
    dataRoot,
    readJson: async (...args) => { reads += 1; return packageReader()(...args); },
  });
  const handlers = agentModule.createAgentToolHandlers(services);
  const denied = await invoke(handlers, 'tools.find_photos', { query: 'coffee', dir: '/user/workspace/private' });
  assert.equal(denied.status, 'forbidden');
  assert.equal(reads, 0);

  const result = await invoke(handlers, 'tools.find_photos', { query: 'coffee', count: 2 });
  assert.equal(result.ok, true);
  const payload = readPayload(result.result.text);
  assert.ok(payload.items.length > 0);
  for (const item of payload.items) {
    assert.equal(item.resource.path, null);
    assert.equal(item.resource.relativePath, null);
    assert.equal(item.resource.status, 'metadata-only');
    assert.equal(item.source.path, null);
    assert.equal(item.source.author, 'OrderG-X');
    assert.equal(item.license, 'CC0-1.0');
    assert.equal(item.licenseStatus, 'declared');
    assert.match(item.licenseNote, /AI.*不是实拍照片/);
  }
  assert.match(result.result.text, /只返回文字记录.*离线缩略图/);
  assert.doesNotMatch(result.result.text, /许可未注明|data:image\/|\.jpg\b|\.webp\b/);
});

test('pick_style is an offline service while unrelated tools stay unavailable', async () => {
  const services = assetModule.createOfflineDesignAssetServices({ dataRoot, readJson: packageReader() });
  const handlers = agentModule.createAgentToolHandlers(services);
  const result = await invoke(handlers, 'tools.pick_style', { subject: 'restaurant' });
  assert.equal(result.ok, true);
  assert.equal(result.service, 'styles.pickStyle');
  assert.ok(readPayload(result.result.text).items.length > 0);

  const unavailable = await invoke(handlers, 'tools.look_design', { screens: [] });
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.status, 'unavailable');
});

test('use_icons returns only static packaged SVG source and never writes a workspace path', async () => {
  const services = assetModule.createOfflineDesignAssetServices({ dataRoot, readJson: packageReader() });
  const handlers = agentModule.createAgentToolHandlers(services);
  const result = await invoke(handlers, 'tools.use_icons', { ids: ['tabler-power-outline'] });
  assert.equal(result.ok, true);
  assert.equal(result.service, 'icons.useIcons');
  const payload = readPayload(result.result.text);
  assert.equal(payload.items[0].id, 'tabler-power-outline');
  assert.match(payload.items[0].svg, /^<svg/);
  assert.match(payload.items[0].svg, /<path/);
  assert.equal(payload.items[0].licenseStatus, 'declared');

  const denied = await invoke(handlers, 'tools.use_icons', { ids: ['tabler-power-outline'], dir: '.' });
  assert.equal(denied.status, 'forbidden');
  const external = await invoke(handlers, 'tools.use_icons', { ids: ['phosphor-power-regular'] });
  assert.equal(external.status, 'unavailable');
});

test('use_fonts performs exact offline ID and bilingual-name matching and returns copyable CSS metadata only', async () => {
  let reads = 0;
  const fonts = agentModule.createOfflineFontService({
    dataRoot,
    readJson: async (...args) => { reads += 1; return packageReader()(...args); },
  });
  const handlers = agentModule.createAgentToolHandlers(undefined, undefined, fonts);

  const byId = await invoke(handlers, 'tools.use_fonts', { font: 'inter' });
  assert.equal(byId.ok, true);
  assert.equal(byId.service, 'fonts.useFonts');
  const idPayload = readPayload(byId.result.text);
  assert.equal(idPayload.offline, true);
  assert.equal(idPayload.readOnly, true);
  assert.equal(idPayload.matchedBy, 'id');
  assert.equal(idPayload.font.id, 'inter');
  assert.equal(idPayload.font.family, 'Inter');
  assert.equal(idPayload.font.zh, 'Inter');
  assert.equal(idPayload.font.en, 'Inter');
  assert.equal(idPayload.font.file, 'fonts/inter.woff2');
  assert.equal(idPayload.font.size, 191260);
  assert.match(idPayload.font.sha256, /^[a-f0-9]{64}$/);
  assert.equal(idPayload.css.fontFamily, 'font-family: "Inter", sans-serif;');
  assert.ok(idPayload.limitations.some((item) => /不加载或嵌入/.test(item)));
  assert.equal(Object.hasOwn(idPayload.font, 'content'), false);
  assert.equal(Object.hasOwn(idPayload.font, 'binary'), false);

  const byChineseName = await invoke(handlers, 'tools.use_fonts', { font: '思源黑体', var: '--font-display' });
  assert.equal(byChineseName.ok, true);
  const zhPayload = readPayload(byChineseName.result.text);
  assert.equal(zhPayload.matchedBy, 'zh');
  assert.equal(zhPayload.font.id, 'noto-sans-sc');
  assert.equal(zhPayload.font.family, 'Noto Sans SC');
  assert.equal(zhPayload.css.fontFamily, 'font-family: "Noto Sans SC", sans-serif;');
  assert.equal(zhPayload.css.variable, '--font-display: "Noto Sans SC", sans-serif;');
  assert.equal(zhPayload.css.usage, 'font-family: var(--font-display);');

  const byEnglishName = await invoke(handlers, 'tools.use_fonts', { font: 'Noto Sans SC' });
  assert.equal(byEnglishName.ok, true);
  assert.equal(readPayload(byEnglishName.result.text).matchedBy, 'family');
  assert.equal(reads, 3);
});

test('use_fonts rejects unknown fields, CSS injection, non-exact names, and all write paths without reading JSON', async () => {
  let reads = 0;
  const fonts = agentModule.createOfflineFontService({
    dataRoot,
    readJson: async (...args) => { reads += 1; return packageReader()(...args); },
  });
  const handlers = agentModule.createAgentToolHandlers(undefined, undefined, fonts);
  for (const args of [
    { font: 'inter', extra: true },
    { font: 'inter', var: '--font; color:red' },
    { font: 'inter', var: 'font-family' },
    { font: 'inter', var: '--font) { color: red' },
    { font: 'Inter; color:red' },
    { font: 'Inter/*x*/' },
  ]) {
    const result = await invoke(handlers, 'tools.use_fonts', args);
    assert.equal(result.ok, false);
    assert.equal(result.status, 'invalid-input');
    assert.ok(['invalid-arguments', 'unsafe-css-variable', 'css-injection'].includes(result.error.code));
  }
  for (const args of [
    { font: 'inter', dir: '.' },
    { font: 'inter', file: '../tokens.css' },
    { font: 'inter', dir: '/tmp', file: 'tokens.css' },
  ]) {
    const result = await invoke(handlers, 'tools.use_fonts', args);
    assert.equal(result.ok, false);
    assert.equal(result.status, 'unavailable');
    assert.equal(result.error.code, 'offline-write-unavailable');
  }
  assert.equal(reads, 0);
  for (const args of [{ font: 'INTER' }, { font: 'Noto Sans' }]) {
    const result = await invoke(handlers, 'tools.use_fonts', args);
    assert.equal(result.ok, false);
    assert.equal(result.status, 'unavailable');
    assert.equal(result.error.code, 'font-not-found');
  }
  assert.equal(reads, 2);
});

test('find_components returns real licensed snippets only when requested by ID', async () => {
  const assets = assetModule.createOfflineDesignAssetServices({ dataRoot, readJson: packageReader() });
  const components = componentModule.createOfflineDesignComponentService({ dataRoot, readJson: packageReader() });
  const handlers = agentModule.createAgentToolHandlers(assets, components);
  const result = await invoke(handlers, 'tools.find_components', { id: 'dock-magnify' });
  assert.equal(result.ok, true);
  assert.equal(result.service, 'components.findComponents');
  const payload = readPayload(result.result.text);
  assert.equal(payload.items[0].id, 'dock-magnify');
  assert.equal(payload.items[0].license, 'MIT');
  assert.match(payload.items[0].snippet.css, /改写自 Magic UI 的 Dock/);
  assert.match(payload.items[0].snippet.html, /data-comp="dock-magnify"/);
});

test('component snippets respect the UTF-8 tool output cap without splitting partial JSON', async () => {
  const snippet = { html: 'h'.repeat(8_000), css: 'c'.repeat(8_000), js: 'j'.repeat(8_000) };
  const item = {
    id: 'fixture-component', type: 'component', title: 'fixture', category: 'web', needs: 'js', desc: 'fixture', desc_en: 'fixture',
    source: null, license: 'MIT',
    licenseStatus: 'declared', licenseSource: 'component-source', licenseNote: 'fixture', snippet,
    resource: { status: 'inline', relativePath: null, path: null, mediaType: 'text/html', content: null, bytes: 24_000 },
  };
  const service = {
    findComponents: async () => ({ status: 'ok', offline: true, query: 'fixture', category: null, needs: null, id: null, limit: 20,
      count: 20, total: 20, matchMode: 'keyword', items: Array.from({ length: 20 }, (_, index) => ({ ...item, id: `fixture-${index}` })),
      issues: [], text: '返回离线组件片段。' }),
  };
  const handlers = agentModule.createAgentToolHandlers(undefined, service);
  const result = await invoke(handlers, 'tools.find_components', { query: 'fixture', count: 20 });
  assert.equal(result.ok, true);
  assert.ok(Buffer.byteLength(result.result.text) <= 64 * 1024);
  const payload = readPayload(result.result.text);
  assert.equal(payload.count, payload.items.length);
  assert.ok(payload.count < 20);
});

test('built runtime resolves packaged components from its install directory and rejects symlinked JSON', async (t) => {
  const runtimePath = resolve(root, 'dist/main.js');
  const normal = spawnSync(process.execPath, [runtimePath], {
    cwd: os.tmpdir(),
    input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tool.invoke', params: { handler: 'tools.find_components', args: { id: 'dock-magnify' } } })}\n`,
    encoding: 'utf8',
    timeout: 20_000,
  });
  assert.equal(normal.status, 0, normal.stderr);
  const output = JSON.parse(normal.stdout.trim());
  assert.equal(output.result.ok, true);
  assert.equal(readPayload(output.result.result.text).items[0].id, 'dock-magnify');

  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'design-agent-runtime-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));
  const tempDist = path.join(tempRoot, 'dist');
  const tempData = path.join(tempDist, 'assets/data');
  await mkdir(tempData, { recursive: true });
  await copyFile(runtimePath, path.join(tempDist, 'main.js'));
  for (const entry of await readdir(dataRoot, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name === 'components-source.json') continue;
    await copyFile(path.join(dataRoot, entry.name), path.join(tempData, entry.name));
  }
  await symlink(path.join(dataRoot, 'components-source.json'), path.join(tempData, 'components-source.json'));
  const linked = spawnSync(process.execPath, [path.join(tempDist, 'main.js')], {
    cwd: os.tmpdir(),
    input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tool.invoke', params: { handler: 'tools.find_components', args: { id: 'dock-magnify' } } })}\n`,
    encoding: 'utf8',
    timeout: 20_000,
  });
  assert.equal(linked.status, 0, linked.stderr);
  const linkedResult = JSON.parse(linked.stdout.trim()).result;
  assert.equal(linkedResult.ok, false);
  assert.equal(linkedResult.status, 'unavailable');
});

test('missing packaged JSON maps to structured unavailable', async () => {
  const services = assetModule.createOfflineDesignAssetServices({
    dataRoot,
    readJson: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); },
  });
  const handlers = agentModule.createAgentToolHandlers(services);
  const result = await invoke(handlers, 'tools.find_icons', { query: 'power' });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'unavailable');
  assert.equal(result.error.code, 'asset-data-unavailable');
  assert.equal(result.service, 'icons.findIcons');
});
