'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { FIELDS, PROMPT } = require('../dist/summary');

async function listen(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}
async function freePort() {
  const s = await listen();
  const port = s.address().port;
  await new Promise((resolve) => s.close(resolve));
  return port;
}
function startRuntime(dataDir) {
  const env = { ...process.env, AICODE_DATA_DIR: dataDir };
  const child = spawn(process.execPath, [path.join(__dirname, '../dist/main.js')], { cwd: '/', env, stdio: ['pipe', 'pipe', 'pipe'] });
  let seq = 0;
  const pending = new Map();
  const lines = readline.createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch (_) { return; }
    const item = pending.get(msg.id);
    if (!item) return;
    pending.delete(msg.id);
    clearTimeout(item.timer);
    if (msg.error) item.reject(new Error(msg.error.message));
    else item.resolve(msg.result);
  });
  return {
    child,
    call(handler, args = {}) {
      return new Promise((resolve, reject) => {
        const id = ++seq;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error('RPC timeout: ' + handler)); }, 15000);
        pending.set(id, { resolve, reject, timer });
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'ui.invoke', params: { handler, args } }) + '\n');
      });
    },
    close() {
      if (child.exitCode !== null) return;
      child.stdin.end();
      setTimeout(() => child.kill(), 1500).unref();
    },
  };
}
function post(port, url, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: url, method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('超长历史首次摘录转发、后台摘要完成后增量命中', { timeout: 60000 }, async (t) => {
  const seen = [];
  const upstream = await listen(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const summary = body.instructions === PROMPT;
    seen.push({ summary, body });
    res.setHeader('content-type', 'application/json');
    if (summary) {
      const payload = JSON.parse(body.input.at(-1).content[0].text);
      const ledger = Object.fromEntries(FIELDS.map((key) => [key, key === 'decisions' ? ['使用 PostgreSQL [' + payload.messages.at(-1).source + ']'] : []]));
      res.end(JSON.stringify({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(ledger) }] }] }));
      return;
    }
    res.end(JSON.stringify({ id: 'main', choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }));
  });
  t.after(() => upstream.close());

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spooffix-'));
  const port = await freePort();
  const root = 'http://127.0.0.1:' + upstream.address().port;
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({
    port, host: '127.0.0.1', autoStart: true, authEnabled: false, defaultProviderId: 'a',
    compactEnabled: true, compactAutoSummary: true, compactMaxTurns: 20, compactKeepTail: 15, compactHandoff: '',
    providers: [{ id: 'a', name: 'a', upstream: root, apiType: 'responses', apiKeys: [{ id: 'k', value: 'fixture-key' }], profile: 'codex', tokenMode: 'bearer', extraHeaders: {}, stripStainless: true, rewriteBody: false, proxy: '', compactEnabled: true }],
  }));
  const rt = startRuntime(dataDir);
  t.after(() => rt.close());
  await rt.call('ui.start');

  const history = Array.from({ length: 120 }, (_, i) => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text: '历史-' + i }] }));
  const request = { model: 'fixture-model', input: history, stream: false };

  const first = await post(port, '/v1/responses', request);
  assert.equal(first.status, 200);
  const firstMain = seen.filter((e) => !e.summary).at(-1);
  assert.match(firstMain.body.input[0].content[0].text, /较早历史摘录/);
  const callsAfterFirst = seen.filter((e) => e.summary).length;

  const deadline = Date.now() + 20000;
  let cache = null;
  while (Date.now() < deadline) {
    const file = path.join(dataDir, 'summaries.json');
    if (fs.existsSync(file)) {
      try { cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { cache = null; }
      if (cache?.entries?.[0]?.[1]?.covered === 105) break;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.equal(cache?.entries?.[0]?.[1]?.covered, 105, '后台摘要应覆盖被折叠的全部历史');
  assert.ok(seen.filter((e) => e.summary).length > callsAfterFirst);

  const callsBeforeSecond = seen.filter((e) => e.summary).length;
  const second = await post(port, '/v1/responses', request);
  assert.equal(second.status, 200);
  const secondMain = seen.filter((e) => !e.summary).at(-1);
  assert.match(secondMain.body.input[0].content[0].text, /PostgreSQL/);
  assert.equal(seen.filter((e) => e.summary).length, callsBeforeSecond, '缓存命中后不应再发起摘要调用');
});