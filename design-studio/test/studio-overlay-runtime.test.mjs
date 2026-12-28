import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function compileRuntime(output) {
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
}

function pngDataUrl(width, height) {
  const bytes = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  Buffer.from('IHDR').copy(bytes, 12);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return `data:image/png;base64,${bytes.toString('base64')}`;
}

function runRuntime(t, messages) {
  const output = mkdtempSync(path.join(os.tmpdir(), 'studio-overlay-runtime-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  compileRuntime(output);
  const runtime = spawnSync(process.execPath, [path.join(output, 'src/index.js')], {
    cwd: os.tmpdir(),
    input: `${messages.map((message) => JSON.stringify(message)).join('\n')}\n`,
    encoding: 'utf8',
    timeout: 20_000,
  });
  assert.equal(runtime.status, 0, runtime.stderr);
  assert.equal(runtime.stderr, '', runtime.stderr);
  return runtime.stdout.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

test('studio overlay forwards a strict frame payload and emits only allowlisted lifecycle fields', (t) => {
  const messages = runRuntime(t, [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'ui.invoke',
      params: {
        handler: 'ui.studio.overlay',
        args: {
          overlayId: 'plugin:studio.preview.1',
          payload: {
            type: 'studio.frame',
            requestId: 'frame-1',
            width: 2,
            height: 3,
            png: pngDataUrl(2, 3)
          }
        }
      }
    },
    { jsonrpc: '2.0', id: 'host-1', result: { delivered: true } },
    {
      jsonrpc: '2.0',
      id: 2,
      method: 'ui.invoke',
      params: {
        handler: 'overlay.message',
        args: {
          overlayId: 'plugin:studio.preview.1',
          payload: { type: 'studio.ready', requestId: 'frame-1' }
        }
      }
    },
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'ui.invoke',
      params: {
        handler: 'overlay.closed',
        args: { overlayId: 'plugin:studio.preview.1', reason: 'user' }
      }
    }
  ]);

  const hostRequest = messages.find((message) => message.id === 'host-1');
  assert.deepEqual(hostRequest, {
    jsonrpc: '2.0',
    id: 'host-1',
    method: 'host.overlay.postMessage',
    params: {
      overlayId: 'plugin:studio.preview.1',
      payload: {
        type: 'studio.frame',
        requestId: 'frame-1',
        width: 2,
        height: 3,
        png: pngDataUrl(2, 3)
      }
    }
  });
  assert.deepEqual(messages.find((message) => message.id === 1), { jsonrpc: '2.0', id: 1, result: { ok: true } });
  assert.deepEqual(messages.find((message) => message.id === 2), { jsonrpc: '2.0', id: 2, result: { ok: true } });
  assert.deepEqual(messages.find((message) => message.id === 3), { jsonrpc: '2.0', id: 3, result: { ok: true } });

  const events = messages.filter((message) => message.method === 'plugin.event');
  assert.deepEqual(events, [
    {
      jsonrpc: '2.0',
      method: 'plugin.event',
      params: {
        name: 'studio.overlay',
        payload: { overlayId: 'plugin:studio.preview.1', type: 'studio.ready', requestId: 'frame-1' }
      }
    },
    {
      jsonrpc: '2.0',
      method: 'plugin.event',
      params: {
        name: 'studio.overlay',
        payload: { overlayId: 'plugin:studio.preview.1', type: 'studio.closed' }
      }
    }
  ]);
  assert.ok(events.every((event) => event.id === undefined && !('result' in event) && !('error' in event)));
});

test('studio overlay rejects malformed frames and keeps overlay handlers out of tool and hook channels', (t) => {
  const messages = runRuntime(t, [
    {
      jsonrpc: '2.0',
      id: 10,
      method: 'ui.invoke',
      params: {
        handler: 'ui.studio.overlay',
        args: {
          overlayId: 'overlay.with:host-format',
          payload: {
            type: 'studio.frame',
            requestId: 'frame-2',
            width: 2,
            height: 3,
            png: pngDataUrl(3, 2)
          }
        }
      }
    },
    {
      jsonrpc: '2.0',
      id: 11,
      method: 'tool.invoke',
      params: {
        handler: 'overlay.message',
        args: {
          overlayId: 'overlay.with:host-format',
          payload: { type: 'studio.ready', requestId: 'frame-2' }
        }
      }
    },
    {
      jsonrpc: '2.0',
      id: 12,
      method: 'hook.invoke',
      params: {
        handler: 'overlay.closed',
        args: { overlayId: 'overlay.with:host-format' }
      }
    },
    {
      jsonrpc: '2.0',
      id: 13,
      method: 'ui.invoke',
      params: {
        handler: 'ui.studio.overlay',
        args: {
          overlayId: 'overlay.with:host-format',
          payload: { type: 'studio.ping', requestId: 'ok_underscore-not-allowed' }
        }
      }
    }
  ]);

  for (const id of [10, 11, 12, 13]) {
    const response = messages.find((message) => message.id === id);
    assert.ok(response);
    assert.equal(response.error?.code, 'PLUGIN_ERROR');
    assert.equal(response.result, undefined);
  }
  assert.equal(messages.some((message) => message.method === 'host.overlay.postMessage'), false);
  assert.equal(messages.some((message) => message.method === 'plugin.event'), false);
});
