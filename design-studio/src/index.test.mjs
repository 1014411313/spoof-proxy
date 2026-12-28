import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('host JSON-RPC error codes survive settlement and reach preview error mapping', (t) => {
  const output = mkdtempSync(path.join(os.tmpdir(), 'design-studio-runtime-test-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  execFileSync(process.execPath, [
    resolve(root, 'node_modules/typescript/bin/tsc'),
    '--target', 'ES2020',
    '--module', 'CommonJS',
    '--moduleResolution', 'Node',
    '--strict',
    '--skipLibCheck',
    '--esModuleInterop',
    '--rootDir', root,
    '--outDir', output,
    resolve(root, 'types/env.d.ts'),
    resolve(root, 'src/runtime/plugin-sdk.d.ts'),
    resolve(root, 'src/index.ts'),
  ], { cwd: root, stdio: 'pipe' });

  const workspace = path.join(output, 'workspace');
  const runtime = spawnSync(process.execPath, [path.join(output, 'src/index.js')], {
    cwd: os.tmpdir(),
    env: { ...process.env, AICODE_WORKSPACE: workspace, AICODE_DESIGN_ROOT: workspace },
    input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ui.invoke', params: { handler: 'ui.studio.preview', args: { path: 'index.html' } } })}\n${JSON.stringify({ jsonrpc: '2.0', id: 'host-1', error: { code: 'SYMLINK_UNCONFIRMED', message: 'workspace path was not verified' } })}\n`,
    encoding: 'utf8',
    timeout: 20_000,
  });

  assert.equal(runtime.status, 0, runtime.stderr);
  const messages = runtime.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(messages[0].method, 'host.fs.stat');
  const response = messages.find((message) => message.id === 1);
  assert.ok(response);
  assert.equal(response.result.ok, false);
  assert.equal(response.result.error.code, 'symlink-metadata-unavailable');
});
