import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const output = mkdtempSync(path.join(os.tmpdir(), 'design-studio-core-'))
test.after(() => rmSync(output, { recursive: true, force: true }))
execFileSync(path.join(root, 'node_modules', '.bin', 'tsc'), [
  '--target', 'ES2020', '--module', 'CommonJS', '--moduleResolution', 'Node', '--strict', '--skipLibCheck',
  '--outDir', output, path.join(root, 'src', 'core', 'index.ts'),
], { cwd: root, stdio: 'pipe' })
const require = createRequire(import.meta.url)
const core = require(path.join(output, 'index.js'))
const readOnlyFs = (base) => ({
  stat: base.stat,
  readFile: base.readFile,
  readDirectory: base.readDirectory,
  realpath: base.realpath,
})

function memoryFs({ failCreate = false, failRename = false } = {}) {
  const files = new Map()
  const directories = new Set(['/'])
  const aliases = new Map()
  const stat = (path) => {
    const canonical = aliases.get(path) || path
    if (files.has(canonical)) return { kind: 'file', size: files.get(canonical).length, mtimeMs: Date.now(), identity: canonical }
    if (directories.has(canonical)) return { kind: 'directory', size: 0, mtimeMs: Date.now(), identity: canonical }
    return null
  }
  return {
    files,
    directories,
    aliases,
    stat,
    async readFile(path) { return files.get(aliases.get(path) || path) ?? null },
    async readDirectory(path) {
      const names = new Map()
      const prefix = `${path.replace(/\/$/, '')}/`
      for (const item of files.keys()) {
        if (!item.startsWith(prefix)) continue
        const name = item.slice(prefix.length).split('/')[0]
        if (name && !names.has(name)) names.set(name, { name, kind: item.slice(prefix.length).includes('/') ? 'directory' : 'file', birthTimeMs: item.includes('home') ? 2 : 1 })
      }
      for (const item of directories) {
        if (!item.startsWith(prefix)) continue
        const name = item.slice(prefix.length).split('/')[0]
        if (name && !names.has(name)) names.set(name, { name, kind: 'directory', birthTimeMs: 0 })
      }
      return [...names.values()]
    },
    async realpath(path) { return aliases.get(path) || (stat(path) ? path : null) },
    async createExclusive(path, data) {
      if (failCreate) throw Object.assign(Error('denied'), { code: 'EACCES' })
      if (files.has(path)) throw Object.assign(Error('exists'), { code: 'EEXIST' })
      files.set(path, typeof data === 'string' ? new TextEncoder().encode(data) : data)
    },
    async writeFile(path, data) { files.set(path, typeof data === 'string' ? new TextEncoder().encode(data) : data) },
    async rename(from, to) {
      if (failRename) throw Error('rename failed')
      const data = files.get(from)
      if (!data) throw Object.assign(Error('missing temp'), { code: 'ENOENT' })
      files.set(to, data)
      files.delete(from)
    },
    async remove(path) {
      if (!files.delete(path)) throw Object.assign(Error('missing'), { code: 'ENOENT' })
    },
    async mkdir(path) { directories.add(path || '/') },
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 2))),
    randomToken: (() => { let id = 0; return () => `token-${++id}` })(),
    async renewLock(path, token, expectedAt, nextAt) {
      const bytes = files.get(path)
      if (!bytes) return false
      const value = JSON.parse(new TextDecoder().decode(bytes))
      if (value.token !== token || value.at !== expectedAt) return false
      files.set(path, new TextEncoder().encode(JSON.stringify({ token, at: nextAt })))
      return true
    },
    async removeIfLock(path, token, expectedAt) {
      const bytes = files.get(path)
      if (!bytes) return false
      const value = JSON.parse(new TextDecoder().decode(bytes))
      if (value.token !== token || value.at !== expectedAt) return false
      files.delete(path)
      return true
    },
    async removeIfContents(path, expected) {
      const bytes = files.get(path)
      if (!bytes || bytes.length !== expected.length || bytes.some((value, index) => value !== expected[index])) return false
      files.delete(path)
      return true
    },
  }
}

test('design kinds, aliases, default canvas sizes and size boundaries', () => {
  assert.deepEqual(core.KINDS, ['web', 'app', 'miniprogram', 'tablet', 'desktop', 'embedded', 'poster', 'slides', 'email', 'resume', 'document', 'bigscreen', 'diagram', 'dshplugin', 'framed'])
  assert.deepEqual(core.defaultCanvas('app'), [390, 844])
  assert.equal(core.parseKind('小程序').value, 'miniprogram')
  assert.equal(core.parseKind(' unknown ').ok, false)
  assert.equal(core.sizeFits('64x80', 'embedded'), true)
  assert.equal(core.sizeFits('64x80', 'app'), false)
  assert.equal(core.sizeFits('8001x100', 'web'), false)
  assert.equal(core.parseSize('390×844').value, '390x844')
  assert.equal(core.parseSize({ width: 390 }).ok, false)
})

test('design goals validate and merge typed data without accepting arbitrary input', () => {
  const goal = core.parseDesignGoal({ title: '登录流程', requirements: ['先校验', '先校验', '错误可读'] })
  assert.equal(goal.ok, true)
  assert.deepEqual(goal.value.requirements, ['先校验', '错误可读'])
  assert.equal(core.parseDesignGoal({ title: '' }).ok, false)
  assert.equal(core.parseDesignGoal({ title: 'ok', summary: 12 }).ok, false)
  assert.equal(core.mergeDesignGoal(goal.value, { summary: '手机优先' }).value.summary, '手机优先')
})

test('safe screen paths reject traversal, encoded traversal, hidden paths and malformed state queries', async () => {
  for (const value of ['../outside.html', '%2e%2e/outside.html', '%252e%252e/outside.html', 'nested/%2f..%2foutside.html', '.secret/a.html', 'C:/outside.html', '/outside.html', 'a.html?state=bad%2fname', 'a.html?other=x']) {
    assert.equal(core.parseScreenPath(value).ok, false, value)
  }
  assert.deepEqual(core.parseScreenPath('nested/home.html?state=paid').value, { path: 'nested/home.html', state: 'paid' })
  assert.equal(core.joinSafePath('/design', '../escape.html').ok, false)
  const fs = memoryFs()
  fs.directories.add('/design')
  fs.files.set('/design/home.html', new TextEncoder().encode('<h1>home</h1>'))
  fs.aliases.set('/design/escape.html', '/outside/escape.html')
  fs.files.set('/outside/escape.html', new TextEncoder().encode('outside'))
  const outside = await core.resolveScreenPath('/design', 'escape.html', readOnlyFs(fs))
  assert.equal(outside.ok, false)
  assert.match(outside.error.message, /越出设计根目录/)
  const noRealpath = await core.resolveScreenPath('/design', 'home.html', { stat: fs.stat, readDirectory: fs.readDirectory })
  assert.equal(noRealpath.ok, false)
  assert.match(noRealpath.error.message, /realpath/)
  const symlink = await core.resolveScreenPath('/design', 'home.html', {
    stat: async (path) => path === '/design/home.html' ? { type: 'file', isSymlink: true } : fs.stat(path),
    realpath: fs.realpath,
  })
  assert.equal(symlink.ok, false)
})

test('target parsing accepts local proxy routes and preserves literal percent filenames when present', async () => {
  const fs = memoryFs()
  fs.directories.add('/design')
  fs.files.set('/design/a%20b.html', new TextEncoder().encode('<p>literal percent</p>'))
  const target = await core.parseTarget('/design/a%20b.html', { fs: readOnlyFs(fs), cwd: '/design', platform: 'linux' })
  assert.equal(target.ok, true)
  assert.equal(target.value.kind, 'file')
  assert.equal(target.value.file, '/design/a%20b.html')
  const proxy = await core.parseTarget('http://localhost:5173/dashboard?x=1', { fs: readOnlyFs(fs), cwd: '/design' })
  assert.deepEqual(proxy.value, { kind: 'proxy', port: 5173, path: '/dashboard?x=1' })
  assert.equal((await core.parseTarget('https://example.com', { fs: readOnlyFs(fs), cwd: '/design' })).ok, false)
})

test('screen enumeration honors manifest order and filters drafts and unsafe paths', async () => {
  const fs = memoryFs()
  fs.directories.add('/design')
  fs.files.set('/design/b.html', new Uint8Array())
  fs.files.set('/design/a.html', new Uint8Array())
  fs.files.set('/design/_probe.html', new Uint8Array())
  fs.files.set('/design/.hidden.html', new Uint8Array())
  const screens = await core.listScreens('/design', readOnlyFs(fs), ['b.html', 'a.html'])
  assert.deepEqual(screens.value.map((item) => item.path), ['b.html', 'a.html'])
})

test('multi-device presets are deterministic, kind-prioritized and include selected custom sizes', () => {
  const desktop = core.deviceOptions('desktop')
  assert.equal(desktop[0].kind, 'desktop')
  const app = core.deviceOptions('app', ['411x891'])
  assert.ok(app.some((item) => item.size === '411x891' && item.id === 'szCustom'))
  assert.equal(core.validDeviceList(['390x844', '820x1180']), true)
  assert.equal(core.validDeviceList(['80x80']), false)
  assert.deepEqual(core.normalizeDeviceSelection(['390x844', '390x844'], 'app'), ['390x844'])
  assert.throws(() => core.normalizeDeviceSelection(['80x80'], 'app'))
})

test('page settings accept old unmarked format while validating current schema and device lists', () => {
  const legacy = core.parsePageSettingsJson(JSON.stringify({ screens: { 'home.html': { original: { kind: 'web', size: '1280x800' } } } }))
  assert.equal(legacy.ok, true)
  assert.equal(legacy.value.screens['home.html'].original.kind, 'web')
  assert.equal(core.parsePageSettings({ screens: { 'home.html': { original: { kind: 'web', size: '1280x800' }, current: { kind: 'app', size: '390x844' } } }, devices: ['390x844'] }).ok, true)
  assert.equal(core.parsePageSettings({ screens: { '../bad.html': { original: { kind: 'web', size: '1280x800' } } } }).ok, false)
  assert.equal(core.parsePageSettings({ devices: ['80x80'] }).ok, false)
  assert.equal(core.parsePageSettings({ screens: {}, format: 'future' }).ok, false)
  assert.equal(core.parsePageSettings({ screens: {} }, { markedOnly: true }).ok, false)
  const serialized = core.serializePageSettings(legacy.value)
  assert.match(serialized.value, /page-settings@1/)
})

test('state and mock JSON parsers preserve clear valid/invalid/absent outcomes', () => {
  assert.deepEqual(core.parseStates('default:初始, paid:已付款').map((row) => row.name), ['default', 'paid'])
  assert.equal(core.parseStates('only-one').length, 0)
  assert.deepEqual(core.parseStatesFromHtml('<!-- <meta name="dsh-states" content="a,b"> --><meta content="a:甲,b:乙" name="dsh-states">').map((item) => item.label), ['甲', '乙'])
  assert.equal(core.followsMockFromHtml('<meta name="dsh-states" content="a,b" data-mock="stage">'), true)
  assert.equal(core.withState('/home.html?x=1', 'paid').value, '/home.html?x=1&state=paid')
  assert.equal(core.withState('/home.html?state=paid', '').value, '/home.html')
  const mock = core.parseMock('{"user":{"name":"小林"}}')
  assert.equal(mock.ok, true)
  assert.equal(core.readMockValue(mock.value.data, 'user.name'), '小林')
  assert.equal(core.readMockValue(JSON.parse('{"__proto__":{"polluted":true}}'), '__proto__.polluted'), undefined)
  assert.equal(core.parseMock('[1]').value.error.includes('对象'), true)
  assert.equal(core.parseMock('{bad').value.error.includes('JSON'), true)
  assert.equal(core.parseMockBytes(null).value, null)
  assert.equal(core.parseMock('"x"'.repeat(100), { maxBytes: 20 }).value.error.includes('太大'), true)
})

test('component parser finds legal references but ignores comments and inert script text', () => {
  const result = core.parseComponentReferences('<!-- <c-ghost/> --><script>const x = "<c-nope/>"</script><c-card/><c-card></c-card>', new Set(['card']))
  assert.equal(result.ok, true)
  assert.deepEqual(result.value.files, ['components/card.html'])
  assert.equal(result.value.references.length, 2)
  assert.deepEqual(result.value.errors, [])
  assert.equal(core.isComponentRel('components/a-card2.html'), true)
  assert.equal(core.isComponentRel('components/../escape.html'), false)
  assert.equal(core.componentFilePath('../escape').ok, false)
})

test('snapshot metadata supports legacy hash strings, bounded validation and deterministic diffs', () => {
  const oldFormat = core.parseSnapshotIndex([{ n: 1, at: 1, label: 'v1', files: { 'home.html': 'a'.repeat(40) } }])
  assert.equal(oldFormat.ok, true)
  assert.deepEqual(oldFormat.value[0].screens, [])
  const next = core.createSnapshotMetadata({ previous: oldFormat.value[0], at: 2, label: ' update ', files: { 'home.html': 'b'.repeat(40), 'app.css': 'c'.repeat(40) }, screens: ['home.html'] })
  assert.equal(next.value.version, 2)
  assert.equal(next.value.label, 'update')
  assert.deepEqual(core.diffSnapshotFiles(oldFormat.value[0], next.value), ['app.css', 'home.html'])
  assert.equal(core.parseSnapshotMetadata({ version: 0, at: 1, label: '', files: {} }).ok, false)
  assert.equal(core.parseSnapshotMetadata({ version: 2, at: NaN, label: '', files: {} }).ok, false)
  assert.equal(core.parseSnapshotMetadata({ version: 2, at: 1, label: '', files: { '../escape': 'd'.repeat(40) } }).ok, false)
  assert.equal(core.parseSnapshotMetadata({ version: 2, at: 1, label: '', files: { 'home.html': 'x' } }).ok, false)
})

test('atomic transactions serialize concurrent read-modify-write and expose lock state', async () => {
  const fs = memoryFs()
  fs.directories.add('/project')
  fs.files.set('/project/state.json', new TextEncoder().encode('{"count":0}\n'))
  const increment = () => core.jsonTransaction({
    fs,
    file: '/project/state.json',
    initial: () => ({ count: 0 }),
    async update(current) {
      await new Promise((resolve) => setTimeout(resolve, 2))
      return { count: current.count + 1 }
    },
  })
  const results = await Promise.all(Array.from({ length: 8 }, increment))
  assert.ok(results.every((result) => result.ok && result.value.lock.state === 'acquired'))
  assert.equal(JSON.parse(new TextDecoder().decode(fs.files.get('/project/state.json'))).count, 8)
  assert.equal([...fs.files.keys()].some((file) => file.endsWith('.lock')), false)
})

test('stale lock cleanup reclaims old owners and token-checked release preserves a replaced lock', async () => {
  const fs = memoryFs()
  fs.now = () => 100_000
  fs.files.set('/project/state.lock', new TextEncoder().encode(JSON.stringify({ token: 'stale', at: 1 })))
  const acquired = await core.withFileLock(fs, '/project/state.lock', () => 'ok', { staleMs: 1000, timeoutMs: 20 })
  assert.equal(acquired.value, 'ok')
  assert.equal(acquired.status.state, 'acquired')
  fs.files.set('/project/state.lock', new TextEncoder().encode('{corrupt'))
  const stat = fs.stat
  fs.stat = (file) => { const result = stat(file); return result ? { ...result, mtimeMs: 1 } : null }
  const corrupt = await core.withFileLock(fs, '/project/state.lock', () => 'recovered', { staleMs: 1000, timeoutMs: 20 })
  assert.equal(corrupt.value, 'recovered')
  assert.equal(corrupt.status.state, 'acquired')
  fs.stat = stat
  await assert.rejects(() => core.withFileLock(fs, '/project/state.lock', async () => {
    fs.files.set('/project/state.lock', new TextEncoder().encode(JSON.stringify({ token: 'replacement', at: 100_000 })))
  }), { code: 'conflict' })
  const remaining = JSON.parse(new TextDecoder().decode(fs.files.get('/project/state.lock')))
  assert.equal(remaining.token, 'replacement')
})

test('lock acquisition failure can fail open visibly; atomic rename failure leaves previous bytes', async () => {
  const fs = memoryFs({ failCreate: true })
  fs.files.set('/project/state.json', new TextEncoder().encode('{"count":0}'))
  const result = await core.jsonTransaction({ fs, file: '/project/state.json', failOpen: true, timeoutMs: 0, initial: () => ({ count: 0 }), update: (value) => ({ count: value.count + 1 }) })
  assert.equal(result.ok, true)
  assert.equal(result.value.lock.state, 'bypassed')

  const broken = memoryFs({ failRename: true })
  broken.files.set('/project/value.json', new TextEncoder().encode('before'))
  await assert.rejects(() => core.atomicWrite(broken, '/project/value.json', 'after'))
  assert.equal(new TextDecoder().decode(broken.files.get('/project/value.json')), 'before')
  assert.equal([...broken.files.keys()].some((file) => file.endsWith('.tmp')), false)
})
