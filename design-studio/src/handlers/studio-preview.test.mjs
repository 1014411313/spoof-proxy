import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = await mkdtemp(join(tmpdir(), 'studio-preview-build-'));
let preview, readMock, studio, readWorkspaceContext;

before(async () => {
  const config = ts.readConfigFile(join(project, 'tsconfig.json'), ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, project);
  const sources = ['src/handlers/studio-preview.ts', 'src/runtime/plugin-sdk.d.ts', 'types/env.d.ts'];
  const program = ts.createProgram(sources.map((path) => join(project, path)), { ...options, outDir: output });
  const result = program.emit();
  assert.equal(result.emitSkipped, false, ts.formatDiagnostics(result.diagnostics, {
    getCanonicalFileName: (name) => name, getCurrentDirectory: () => project, getNewLine: () => '\n'
  }));
  for (const name of ['preview-runtime', 'content-security']) {
    const dir = join(output, 'handlers', name);
    await mkdir(dir, { recursive: true });
    await copyFile(join(project, 'src', name, 'index.mjs'), join(dir, 'index.mjs'));
  }
  const componentDir = join(output, 'handlers', 'html-components');
  await mkdir(componentDir, { recursive: true });
  const componentSource = await readFile(join(project, 'src/html-components/index.mjs'), 'utf8');
  await writeFile(join(componentDir, 'index.mjs'), `globalThis.__aicodePreviewComponentLoads = (globalThis.__aicodePreviewComponentLoads ?? 0) + 1;\n${componentSource.replace('../../vendor/dsh-design-studio/lib/gallery/html.js', './html.mjs')}`);
  await copyFile(join(project, 'vendor/dsh-design-studio/lib/gallery/html.js'), join(componentDir, 'html.mjs'));
  const require = createRequire(import.meta.url);
  studio = require(join(output, 'handlers/studio-preview.js'));
  readWorkspaceContext = require(join(output, 'runtime/context.js')).readWorkspaceContext;
  preview = (args, host) => studio.handlers['ui.studio.preview'](args, { hostCall: host.call });
  readMock = (args, host) => studio.handlers['ui.studio.readMock'](args, { hostCall: host.call });
});

after(() => rm(output, { recursive: true, force: true }));

async function workspace(t, name = 'workspace') {
  const parent = await mkdtemp(join(tmpdir(), 'studio-preview-test-'));
  const root = join(parent, name);
  const previous = { AICODE_WORKSPACE: process.env.AICODE_WORKSPACE, AICODE_DESIGN_ROOT: process.env.AICODE_DESIGN_ROOT };
  t.after(async () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(parent, { recursive: true, force: true });
  });
  await mkdir(root);
  process.env.AICODE_WORKSPACE = root;
  delete process.env.AICODE_DESIGN_ROOT;
  return { root, parent };
}

function diskHost(root, { metadata = false, listMetadata = metadata, intercept } = {}) {
  const calls = [];
  async function fileInfo(path, withLinks) {
    const info = await stat(path);
    const result = { exists: true, isDir: info.isDirectory(), size: info.size };
    if (withLinks) result.isSymlink = (await lstat(path)).isSymbolicLink();
    return result;
  }
  async function execute(method, { path, command, timeout }) {
    switch (method) {
      case 'host.fs.stat': return fileInfo(path, metadata);
      case 'host.fs.list': {
        const entries = [];
        for (const name of await readdir(path)) {
          const { exists, ...info } = await fileInfo(join(path, name), listMetadata);
          entries.push({ name, ...info });
        }
        return { entries };
      }
      case 'host.bash': {
        const run = spawnSync('/bin/sh', ['-c', command], { cwd: root, encoding: 'utf8', timeout: timeout * 1000 });
        return { output: run.stdout + run.stderr, exitCode: run.status, truncated: false };
      }
      case 'host.fs.read': {
        const content = await readFile(path, 'utf8');
        return { content, size: Buffer.byteLength(content) };
      }
      case 'host.fs.readBinary': {
        const bytes = await readFile(path);
        return { base64: bytes.toString('base64'), size: bytes.length };
      }
      default: throw new Error(`Unexpected host method: ${method}`);
    }
  }
  return {
    calls,
    get commands() { return calls.filter(({ method }) => method === 'host.bash'); },
    get reads() { return calls.filter(({ method }) => method.startsWith('host.fs.read')); },
    async call(method, params) {
      calls.push({ method, ...params });
      const run = () => execute(method, params);
      return intercept ? intercept(method, params, run) : run();
    }
  };
}

function assertBlocked(result, host, code = 'symlink-metadata-unavailable') {
  assert.equal(result.ok, false);
  assert.equal(result.error.code, code, JSON.stringify(result));
  assert.deepEqual(host.reads, []);
}

test('explicit session roots stay separate from concurrent UI previews and untrusted arguments', async (t) => {
  const { root, parent } = await workspace(t);
  const workspaceRoot = join(parent, 'active');
  const designRoot = join(workspaceRoot, 'design');
  const session = readWorkspaceContext({ env: {}, workspaceRoot, designRoot, contextKey: 'active' });
  const entry = join(designRoot, 'index.html');
  const mock = join(designRoot, 'mock.json');
  await mkdir(designRoot, { recursive: true });
  await writeFile(join(root, 'index.html'), '<main>process</main>');
  await writeFile(entry, '<main>session</main><img src="icon.png">');
  await writeFile(join(designRoot, 'icon.png'), Buffer.from([1, 2, 3]));
  await writeFile(mock, '{"source":"session"}');
  const uiHost = diskHost(root, { metadata: true });
  const host = diskHost(workspaceRoot);
  const [ui, page, data] = await Promise.all([
    preview({ path: 'index.html', workspace: session, workspaceRoot, designRoot }, uiHost),
    studio.previewStudioPageInWorkspace({ path: 'index.html', verifyPath: true, workspaceRoot: root, designRoot: root }, host.call, session),
    studio.readStudioMockInWorkspace({ path: entry }, host.call, session)
  ]);
  assert.equal(ui.source.url, join(root, 'index.html'));
  assert.equal(page.source.url, entry);
  assert.match(page.srcdoc, /<main>session<\/main>/);
  assert.match(page.srcdoc, /data:image\/png;base64,AQID/);
  assert.deepEqual(data, { ok: true, content: '{"source":"session"}' });
  assert.deepEqual(host.reads.map(({ path }) => path).sort(), [entry, mock, join(designRoot, 'icon.png')].sort());
  assert.equal(process.env.AICODE_WORKSPACE, root);
  assert.equal(process.env.AICODE_DESIGN_ROOT, undefined);
});

test('invalid or missing session roots never fall back to process or argument paths', async (t) => {
  const { root, parent } = await workspace(t);
  const host = diskHost(root, { metadata: true });
  const path = join(root, 'index.html');
  const valid = readWorkspaceContext();
  for (const session of [undefined, null, {}, { workspaceRoot: root }, { designRoot: root },
    { ...valid, workspaceRoot: '/' }, { ...valid, designRoot: parent }, { ...valid, designRoot: '.' },
    { ...valid, designRoot: join(root, '.private') }, { ...valid, designRoot: `${root}/../workspace` }]) {
    assertBlocked(await studio.previewStudioPageInWorkspace({ path, workspace: valid }, host.call, session), host, 'workspace-context-unavailable');
    assertBlocked(await studio.readStudioMockInWorkspace({ path }, host.call, session), host, 'mock-unavailable');
  }
  const nested = readWorkspaceContext({ designRoot: 'design' });
  assertBlocked(await studio.previewStudioPageInWorkspace({ path, designRoot: root }, host.call, nested), host, 'path-outside-workspace');
  assertBlocked(await studio.readStudioMockInWorkspace({ path }, host.call, nested), host, 'mock-unavailable');
  assertBlocked(await readMock({ path, workspace: valid }, host), host, 'invalid-mock-source');
  assert.equal(host.calls.length, 0);
});

test('session previews require explicit verification, a matching physical workspace and no links', async (t) => {
  const { root, parent } = await workspace(t);
  const session = readWorkspaceContext();
  const path = join(root, 'index.html');
  await writeFile(path, '<main>page</main>');
  const host = diskHost(root);
  for (const args of [{ path }, { path, verifyPath: false }, Object.assign(Object.create({ verifyPath: true }), { path })]) {
    assertBlocked(await studio.previewStudioPageInWorkspace(args, host.call, session), host);
  }
  assert.deepEqual(host.commands, []);
  const switched = diskHost(parent, { intercept: async (method, _, run) => {
    const response = await run();
    if (method === 'host.bash') response.output = response.output.replace(`${root}\n`, `${parent}\n`);
    return response;
  } });
  assertBlocked(await studio.previewStudioPageInWorkspace({ path, verifyPath: true }, switched.call, session), switched);
  assertBlocked(await studio.readStudioMockInWorkspace({ path }, switched.call, session), switched, 'mock-unavailable');
  assert.equal(switched.commands.length, 2);
  const link = join(root, 'linked.html');
  await symlink(path, link);
  const links = diskHost(root, { metadata: true });
  assertBlocked(await studio.previewStudioPageInWorkspace({ path: link, verifyPath: true }, links.call, session), links);
  assertBlocked(await studio.readStudioMockInWorkspace({ path: link }, links.call, session), links, 'mock-unavailable');
  assert.deepEqual(links.commands, []);
});

test('a different shell starting directory does not redirect session, UI or mock reads', async (t) => {
  const { root, parent } = await workspace(t, "设计's $HOME");
  const session = readWorkspaceContext();
  const path = join(root, 'index.html');
  const mock = join(root, 'mock.json');
  await writeFile(path, '<main>bound</main>');
  await writeFile(mock, '{"source":"bound"}');
  await writeFile(join(parent, 'index.html'), '<main>other</main>');
  await writeFile(join(parent, 'mock.json'), '{"source":"other"}');
  const host = diskHost(parent);
  const args = { path: 'index.html', verifyPath: true };
  const page = await studio.previewStudioPageInWorkspace(args, host.call, session);
  const ui = await preview(args, host);
  for (const result of [page, ui]) {
    assert.equal(result.ok, true, JSON.stringify(result.error));
    assert.equal(result.source.url, path);
    assert.match(result.srcdoc, /<main>bound<\/main>/);
  }
  assert.deepEqual(await studio.readStudioMockInWorkspace({ path }, host.call, session), { ok: true, content: '{"source":"bound"}' });
  assert.deepEqual(host.reads.map(call => call.path), [path, path, mock]);
  assert.ok(host.commands.length >= 3);
});

test('mock data is read only beside the verified HTML, including documented metadata-only hosts', async (t) => {
  const { root } = await workspace(t);
  const path = join(root, 'index.html');
  const data = join(root, 'mock.json');
  await writeFile(path, '<h1>测试</h1>');
  const host = diskHost(root);
  assertBlocked(await readMock({ path }, host), host, 'mock-not-found');
  const content = '{"name":"示例"}';
  await writeFile(data, content);
  assert.deepEqual(await readMock({ path }, host), { ok: true, content });
  assert.deepEqual(host.reads, [{ method: 'host.fs.read', path: data }]);
  await writeFile(data, '{bad');
  assert.equal((await readMock({ path }, host)).error.code, 'invalid-mock-json');
});

test('mock data refuses arbitrary targets, extra parameters, links, oversize and failed reads', async (t) => {
  const { root, parent } = await workspace(t);
  const path = join(root, 'design.htm');
  const host = diskHost(root, { metadata: true });
  await writeFile(path, '<p></p>');
  for (const args of [{ path: 'index.html' }, { path: join(root, 'other.json') }, { path, file: 'other.json' }]) {
    assertBlocked(await readMock(args, host), host, 'invalid-mock-source');
  }
  assertBlocked(await readMock({ path: join(parent, 'other.htm') }, host), host, 'mock-unavailable');
  const data = join(root, 'mock.json');
  await writeFile(data, ' '.repeat(512 * 1024 + 1));
  assertBlocked(await readMock({ path }, host), host, 'mock-unavailable');
  await writeFile(data, '{}');
  const rejected = diskHost(root, { metadata: true, intercept: (method, _, run) => method === 'host.fs.read' ? { denied: true, content: '{}', size: 2 } : run() });
  assert.equal((await readMock({ path }, rejected)).error.code, 'mock-unavailable');
  await rename(data, join(parent, 'external.json'));
  await symlink(join(parent, 'external.json'), data);
  assertBlocked(await readMock({ path }, host), host, 'mock-unavailable');
});

test('documented stat alone fails closed; only a boolean true authorizes the fallback', async (t) => {
  const { root } = await workspace(t);
  const host = diskHost(root);
  for (const args of [{}, { verifyPath: false }]) {
    assertBlocked(await preview({ path: 'page.html', ...args }, host), host);
  }
  const inherited = Object.assign(Object.create({ verifyPath: true }), { path: 'page.html' });
  assertBlocked(await preview(inherited, host), host);
  const before = host.calls.length;
  for (const verifyPath of ['true', 1, {}, null]) {
    assertBlocked(await preview({ path: 'page.html', verifyPath }, host), host, 'invalid-preview-verify-path');
  }
  assert.equal(host.calls.length, before);
  assert.deepEqual(host.commands, []);
});

test('trusted stat is preferred, even when a directory list omits link metadata', async (t) => {
  const { root } = await workspace(t);
  await writeFile(join(root, 'index.htm'), '<main>directory</main>');
  const host = diskHost(root, { metadata: true, listMetadata: false });
  assertBlocked(await preview({ path: root }, host), host, 'preview-entry-not-found');
  for (const args of [{ path: 'index.htm' }, { path: root, verifyPath: true }]) {
    const result = await preview(args, host);
    assert.equal(result.ok, true, JSON.stringify(result.error));
    assert.match(result.srcdoc, /<main>directory<\/main>/);
  }
  assert.deepEqual(host.commands, []);
});

test('a missing picture reported by the host preserves text, local pictures and page links', async (t) => {
  const { root } = await workspace(t);
  const path = join(root, 'index.html');
  const image = join(root, 'present.png');
  const missing = join(root, 'absent.png');
  await writeFile(path, '<h1>正文</h1><img src="absent.png"><img src="present.png"><a href="next.html">下一页</a>');
  await writeFile(image, Buffer.from([1, 2, 3]));
  const host = diskHost(root, {
    metadata: true,
    intercept: (method, params, run) => method === 'host.fs.stat' && params.path === missing
      ? { exists: false, isDir: false, size: 0 } : run()
  });
  const result = await preview({ path }, host);
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.degraded, true);
  assert.deepEqual(result.skippedResources, [{ path: 'absent.png', reason: 'not-found' }]);
  assert.match(result.srcdoc, /<h1>正文<\/h1>/);
  assert.match(result.srcdoc, /data:image\/png;base64,AQID/);
  assert.match(result.srcdoc, /data-aicode-page="next.html"/);
  assert.deepEqual(host.reads.map(call => call.path), [path, image]);
});

test('real shell verifies quoted workspace, nested directory, entry and resources in bounded whole-path calls', async (t) => {
  const { root } = await workspace(t, `工作区 ' " 1`);
  const design = join(root, 'design space');
  process.env.AICODE_DESIGN_ROOT = design;
  const folder = join(design, `one/two/three/it'\"s $HOME; $(printf wrong) \`printf wrong\` [a]*`);
  await mkdir(folder, { recursive: true });
  const entry = join(folder, 'index.html');
  await writeFile(entry, '<main>local HTML</main><img src="icon.png"><script>projectScript()</script>');
  await writeFile(join(folder, 'icon.png'), Buffer.from([0, 1, 2, 3]));
  const host = diskHost(root);
  const result = await preview({ path: folder, verifyPath: true, requestId: 'preview-1' }, host);
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.source.url, entry);
  assert.match(result.srcdoc, /local HTML/);
  assert.match(result.srcdoc, /data:image\/png;base64,AAECAw==/);
  assert.doesNotMatch(result.srcdoc, /projectScript/);
  assert.deepEqual(host.reads.map(({ path }) => path), [entry, join(folder, 'icon.png')]);
  assert.ok(host.commands.length > 0 && host.commands.length <= 5);
  for (const { command, timeout } of host.commands) {
    assert.ok(timeout > 0 && timeout <= 5);
    assert.ok(Buffer.byteLength(command) <= 4000);
    assert.doesNotMatch(command, /\b(?:cat|source|node|python|eval|exec)\b/);
  }
  const quotedLeaf = join(design, `it'\"s $(printf wrong).html`);
  await writeFile(quotedLeaf, '<main>quoted entry</main>');
  const direct = await preview({ path: quotedLeaf, verifyPath: true }, host);
  assert.equal(direct.ok, true, JSON.stringify(direct.error));
  assert.match(direct.srcdoc, /quoted entry/);
});

test('explicit or malformed symlink metadata never falls back to a command', async (t) => {
  const { root } = await workspace(t);
  const entry = join(root, 'index.html');
  await writeFile(entry, 'test');
  for (const isSymlink of [true, 'false', null, 0]) {
    const host = diskHost(root, { intercept: async (method, params, run) => {
      const value = await run();
      return method === 'host.fs.stat' && params.path === entry ? { ...value, isSymlink } : value;
    } });
    assertBlocked(await preview({ path: entry, verifyPath: true }, host), host);
    assert.deepEqual(host.commands, []);
  }
});

test('links at the workspace, ancestor, directory index, leaf and resource are not followed for reads', async (t) => {
  const { root, parent } = await workspace(t);
  const other = join(parent, 'other');
  await mkdir(other);
  await writeFile(join(other, 'page.html'), 'not in the workspace');
  await symlink(other, join(root, 'alias'));
  await symlink(join(other, 'page.html'), join(root, 'index.html'));
  for (const path of ['alias/page.html', 'index.html', root]) {
    const host = diskHost(root);
    assertBlocked(await preview({ path, verifyPath: true }, host), host);
  }
  await writeFile(join(root, 'direct.html'), '<img src="alias/icon.png">');
  await writeFile(join(other, 'icon.png'), 'outside');
  const resources = diskHost(root);
  const result = await preview({ path: 'direct.html', verifyPath: true }, resources);
  assert.equal(result.error.code, 'symlink-metadata-unavailable');
  assert.deepEqual(resources.reads.map(({ method }) => method), ['host.fs.read']);
  const linkedWorkspace = join(parent, 'linked workspace');
  await symlink(root, linkedWorkspace);
  process.env.AICODE_WORKSPACE = linkedWorkspace;
  const host = diskHost(linkedWorkspace);
  assertBlocked(await preview({ path: 'direct.html', verifyPath: true }, host), host);
});

test('宿主 bash 挂载失败时预览退回宿主逐级 fs.stat 核验', async (t) => {
  const { root } = await workspace(t);
  const path = join(root, 'index.html');
  await writeFile(path, '<main>记账首页</main>');
  const host = diskHost(root, { intercept: (method, _, run) => {
    if (method !== 'host.bash') return run();
    return { output: `tawcroot: bind add failed for ${root} -> ${root}\n`, exitCode: 93, truncated: false };
  } });
  const result = await preview({ path, verifyPath: true }, host);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.match(result.srcdoc, /记账首页/);
});

test('permission denial, unsupported shells, timeout, truncation and ambiguous metadata all fail closed', async (t) => {
  const { root, parent } = await workspace(t);
  const path = join(root, 'page.html');
  await writeFile(path, 'hello');
  const valid = { output: `${root}\n${path}\nAICODE_PREVIEW_V1:8180:5\n`, exitCode: 0, truncated: false };
  for (const response of [
    new Error('PERMISSION_DENIED'), new Error('METHOD_UNKNOWN'), null, {},
    { ...valid, exitCode: null }, { ...valid, exitCode: 1 }, { ...valid, exitCode: '0' },
    { ...valid, truncated: true }, { ...valid, truncated: undefined }, { ...valid, denied: true },
    { ...valid, output: valid.output + 'extra' }, { ...valid, output: valid.output.replace('8180', 'a180') },
    { ...valid, output: valid.output.replace('8180', '4180') }, { ...valid, output: valid.output.replace(':5', ':6') },
    { ...valid, output: `${parent}\n${path}\nAICODE_PREVIEW_V1:8180:5\n` },
    { ...valid, output: valid.output.replace('page.html', 'else.html') }, { ...valid, output: 'x'.repeat(5000) }
  ]) {
    const host = diskHost(root, { intercept: (method, _, run) => {
      if (method !== 'host.bash') return run();
      if (response instanceof Error) throw response;
      return response;
    } });
    assertBlocked(await preview({ path, verifyPath: true }, host), host);
    assert.equal(host.commands.length, 1);
  }
});

test('the same path in a simulated SSH namespace only uses remote metadata and remote content', async (t) => {
  const { root, parent } = await workspace(t);
  const path = join(root, 'page.html');
  const remote = join(parent, 'remote');
  const remoteFile = join(remote, 'page.html');
  await mkdir(remote);
  await symlink(join(parent, 'missing-locally'), path);
  await writeFile(remoteFile, '<main>remote only</main>');
  const host = diskHost(root, { intercept: async (method, params, run) => {
    if (method === 'host.bash') {
      const info = await lstat(remoteFile);
      return { output: `${root}\n${path}\nAICODE_PREVIEW_V1:${info.mode.toString(16)}:${info.size}\n`, exitCode: 0, truncated: false };
    }
    if (params.path !== path) return run();
    const size = (await stat(remoteFile)).size;
    if (method === 'host.fs.stat') return { exists: true, isDir: false, size };
    if (method === 'host.fs.read') return { content: await readFile(remoteFile, 'utf8'), size };
    throw new Error('unexpected remote operation');
  } });
  const result = await preview({ path, verifyPath: true }, host);
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.match(result.srcdoc, /remote only/);
  await rename(path, join(root, 'local-link'));
  await writeFile(path, 'now present locally');
  await rename(remoteFile, join(remote, 'original'));
  await symlink(join(remote, 'original'), remoteFile);
  const blocked = await preview({ path, verifyPath: true }, host);
  assert.equal(blocked.error.code, 'symlink-metadata-unavailable');
  assert.equal(host.reads.length, 1);
});

test('ambiguous directory entries and explicit list denials do not permit entry reads', async (t) => {
  const { root } = await workspace(t);
  const index = { name: 'index.html', isDir: false, size: 4 };
  await writeFile(join(root, index.name), 'test');
  for (const [entries, code] of [
    [[index, index], 'symlink-metadata-unavailable'],
    [[{ ...index, size: 6 }], 'symlink-metadata-unavailable'],
    [[{ ...index, isSymlink: true }], 'preview-entry-not-found'],
    [[{ ...index, isSymlink: null }], 'preview-entry-not-found']
  ]) {
    const host = diskHost(root, { metadata: true, intercept: (method, _, run) => {
      return method === 'host.fs.list' ? { entries } : run();
    } });
    assertBlocked(await preview({ path: root, verifyPath: true }, host), host, code);
    assert.deepEqual(host.commands, []);
  }
});

test('the selected HTML cannot be silently reinterpreted as another file or exceed the host limit', async (t) => {
  const { root } = await workspace(t);
  await writeFile(join(root, 'large.html'), Buffer.alloc(512 * 1024 + 1));
  await writeFile(join(root, 'one%20two.html'), 'a');
  await writeFile(join(root, 'one two.html'), 'b');
  for (const path of ['large.html', 'one%20two.html']) {
    const host = diskHost(root);
    assertBlocked(await preview({ path, verifyPath: true }, host), host, 'preview-package-failed');
  }
});

test('partial metadata is supplemented only when missing; invalid or denied stat cannot authorize a shell', async (t) => {
  const { root } = await workspace(t);
  const path = join(root, 'page.html');
  await writeFile(path, 'test');
  for (const extra of [{ denied: true }, { size: null }, { size: -1 }, { exists: false }]) {
    const host = diskHost(root, { intercept: async (method, params, run) => {
      const value = await run();
      return method === 'host.fs.stat' && params.path === path ? { ...value, ...extra } : value;
    } });
    assertBlocked(await preview({ path, verifyPath: true }, host), host, 'preview-package-failed');
    assert.deepEqual(host.commands, []);
  }
  for (const omitted of [root, path]) {
    const host = diskHost(root, { metadata: true, intercept: async (method, params, run) => {
      const value = await run();
      if (method === 'host.fs.stat' && params.path === omitted) delete value.isSymlink;
      return value;
    } });
    const result = await preview({ path, verifyPath: true }, host);
    assert.equal(result.ok, true, JSON.stringify(result.error));
    assert.equal(host.commands.length, 2);
  }
});

test('a link introduced after selection is caught by the last verification before read', async (t) => {
  const { root } = await workspace(t);
  const path = join(root, 'index.html');
  await writeFile(path, 'page');
  let swapped = false;
  const host = diskHost(root, { intercept: async (method, _, run) => {
    const result = await run();
    if (method === 'host.bash' && !swapped) {
      swapped = true;
      await rename(path, join(root, 'original'));
      await symlink(join(root, 'original'), path);
    }
    return result;
  } });
  assertBlocked(await preview({ path, verifyPath: true }, host), host);
  assert.equal(host.commands.length, 2);
});

test('control characters, oversized shell arguments and out-of-scope paths never reach the command host', async (t) => {
  const { root } = await workspace(t);
  const host = diskHost(root, { intercept: (method) => {
    assert.equal(method, 'host.fs.stat');
    return { exists: true, isDir: true, size: 0 };
  } });
  for (const path of ['a\nb.html', 'a\0b.html', 'a\ud800b.html']) {
    assertBlocked(await preview({ path, verifyPath: true }, host), host, 'invalid-preview-path');
  }
  for (const path of ['../else.html', '.private/file.html', '/outside.html']) {
    assertBlocked(await preview({ path, verifyPath: true }, host), host, 'path-outside-workspace');
  }
  assert.equal(host.calls.length, 0);
  assertBlocked(await preview({ path: `${'\''.repeat(1200)}.html`, verifyPath: true }, host), host);
  assert.deepEqual(host.commands, []);
});

test('pages without component tags preserve the prior secure preview flow without loading the component module', async (t) => {
  const { root } = await workspace(t);
  const entry = join(root, 'index.html');
  await writeFile(entry, '<main>普通页面</main><script>pageSecret()</script>');
  const host = diskHost(root, { metadata: true });
  const result = await preview({ path: entry }, host);
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(Object.hasOwn(result, 'componentExpansion'), false);
  assert.match(result.srcdoc, /<main>普通页面<\/main>/);
  assert.doesNotMatch(result.srcdoc, /pageSecret/);
  assert.equal((result.srcdoc.match(/<script\b/gi) || []).length, 1);
  assert.match(result.srcdoc, /<script data-aicode-preview-bridge>/);
  assert.deepEqual(host.reads.map(({ path }) => path), [entry]);
  assert.equal(globalThis.__aicodePreviewComponentLoads ?? 0, 0);
});

test('safe preview expands nested local components before packaging and retains dependency diagnostics', async (t) => {
  const { root } = await workspace(t);
  const entry = join(root, 'index.html');
  const componentDir = join(root, 'components');
  await mkdir(componentDir);
  await writeFile(entry, '<!doctype html><html><head></head><body><c-card title="本地组件"><c-badge label="稳定" /></c-card></body></html>');
  await writeFile(join(componentDir, 'card.html'), '<article class="card"><h2>{{title}}</h2><slot></slot></article><style>.card { color: red; }</style>');
  await writeFile(join(componentDir, 'badge.html'), '<span class="badge">{{label}}</span>');
  const host = diskHost(root, { metadata: true });
  const result = await preview({ path: entry, requestId: 'components-1' }, host);
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(result.componentExpansion.used, ['badge', 'card']);
  assert.deepEqual(result.componentExpansion.deps, ['components/badge.html', 'components/card.html']);
  assert.deepEqual(result.componentExpansion.errors, []);
  assert.match(result.srcdoc, /<article class="card" data-dsh-c="card"><h2>本地组件<\/h2>/);
  assert.match(result.srcdoc, /<span class="badge" data-dsh-c="badge">稳定<\/span>/);
  assert.match(result.srcdoc, /<style data-dsh-comp-css="card">\.card \{ color: red; \}/);
  assert.doesNotMatch(result.srcdoc, /<c-card|<c-badge/);
  assert.deepEqual(host.reads.map(({ path }) => path), [entry, join(componentDir, 'card.html'), join(componentDir, 'badge.html')]);
});

test('component dependencies resolve within the design root once per request and refresh on the next preview', async (t) => {
  const { root } = await workspace(t);
  const design = join(root, 'design');
  const componentDir = join(design, 'components');
  const entry = join(design, 'pages', 'index.html');
  const title = join(componentDir, 'title.html');
  const card = join(componentDir, 'card.html');
  process.env.AICODE_DESIGN_ROOT = design;
  await mkdir(componentDir, { recursive: true });
  await mkdir(dirname(entry));
  await writeFile(entry, '<main><c-card /><c-card /></main>');
  await writeFile(card, '<article><c-title /></article>');
  await writeFile(title, '<h2>第一版</h2>');
  const host = diskHost(root, { metadata: true });
  const initial = await preview({ path: entry }, host);
  assert.equal(initial.ok, true, JSON.stringify(initial.error));
  assert.deepEqual(initial.componentExpansion.deps, ['components/card.html', 'components/title.html']);
  assert.equal(initial.srcdoc.match(/第一版/g)?.length, 2);
  assert.deepEqual(host.reads.map(({ path }) => path), [entry, card, title]);
  await writeFile(title, '<h2>第二版</h2>');
  const refreshed = await preview({ path: entry }, host);
  assert.equal(refreshed.ok, true, JSON.stringify(refreshed.error));
  assert.notEqual(refreshed.fingerprint, initial.fingerprint);
  assert.equal(refreshed.srcdoc.match(/第二版/g)?.length, 2);
  assert.doesNotMatch(refreshed.srcdoc, /第一版/);
});

test('component discovery bounds the number and aggregate size of definition reads', async (t) => {
  const { root } = await workspace(t);
  const entry = join(root, 'index.html');
  const componentDir = join(root, 'components');
  await mkdir(componentDir);
  const tags = (count) => Array.from({ length: count }, (_, index) => `<c-item${index} />`).join('');
  await writeFile(entry, tags(129));
  const missingHost = diskHost(root, { metadata: true });
  const tooMany = await preview({ path: entry }, missingHost);
  assert.equal(tooMany.ok, false);
  assert.equal(tooMany.error.code, 'preview-package-failed');
  assert.match(tooMany.error.message, /128/);
  assert.equal(missingHost.calls.filter(({ method, path }) => method === 'host.fs.stat' && dirname(path) === componentDir).length, 128);
  await writeFile(entry, tags(6));
  for (let index = 0; index < 6; index++) {
    await writeFile(join(componentDir, `item${index}.html`), `<span>${'测'.repeat(72 * 1024)}</span>`);
  }
  const oversizedHost = diskHost(root, { metadata: true });
  const oversized = await preview({ path: entry }, oversizedHost);
  assert.equal(oversized.ok, false);
  assert.equal(oversized.error.code, 'preview-package-failed');
  assert.match(oversized.error.message, /1 MiB/);
  assert.equal(oversizedHost.reads.length, 6);
});

test('missing and unsafe component definitions produce preview diagnostics while remaining sanitized', async (t) => {
  const { root } = await workspace(t);
  const entry = join(root, 'index.html');
  const componentDir = join(root, 'components');
  await mkdir(componentDir);
  await writeFile(entry, '<main><c-missing /><c-bad /></main><script>pageSecret()</script>');
  await writeFile(join(componentDir, 'bad.html'), '<article onclick="runSecret()"><script>componentSecret()</script></article>');
  const host = diskHost(root, { metadata: true });
  const result = await preview({ path: entry }, host);
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(result.componentExpansion.errors.map(({ code }) => code), ['missing', 'script']);
  assert.match(result.srcdoc, /data-dsh-comp-error="missing"/);
  assert.match(result.srcdoc, /data-dsh-comp-error="script"/);
  assert.doesNotMatch(result.srcdoc, /pageSecret|componentSecret|runSecret/);
  assert.equal((result.srcdoc.match(/<script\b/gi) || []).length, 1);
  assert.match(result.srcdoc, /<script data-aicode-preview-bridge>/);
  assert.deepEqual(host.reads.map(({ path }) => path), [entry, join(componentDir, 'bad.html')]);
});

test('component definitions cannot cross the workspace symlink boundary', async (t) => {
  const { root } = await workspace(t);
  const entry = join(root, 'index.html');
  const componentDir = join(root, 'components');
  const outside = join(dirname(root), 'outside-component.html');
  await mkdir(componentDir);
  await writeFile(entry, '<main><c-secret /></main>');
  await writeFile(outside, '<article>outside secret</article>');
  await symlink(outside, join(componentDir, 'secret.html'));
  const host = diskHost(root, { metadata: true });
  const result = await preview({ path: entry }, host);
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'symlink-metadata-unavailable');
  assert.deepEqual(host.reads.map(({ path }) => path), [entry]);
});

