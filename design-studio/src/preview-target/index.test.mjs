import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import {
  PreviewTargetError,
  parseDevServerTarget,
  resolvePreviewTarget,
  resolveResourceUrl,
  sortDesignScreens,
} from './index.mjs'

function memoryAdapter(nodes, directoryEntries = {}) {
  return {
    realpath(value) {
      const resolved = path.resolve(value)
      const node = nodes[resolved]
      if (!node) {
        const error = new Error(`missing ${resolved}`)
        error.code = 'ENOENT'
        throw error
      }
      return path.resolve(node.real || resolved)
    },
    stat(value) {
      const resolved = path.resolve(value)
      const node = nodes[resolved]
      if (!node) {
        const error = new Error(`missing ${resolved}`)
        error.code = 'ENOENT'
        throw error
      }
      if (node.type === 'symlink') {
        const target = nodes[path.resolve(node.real)]
        if (!target) {
          const error = new Error(`missing ${node.real}`)
          error.code = 'ENOENT'
          throw error
        }
        return { ...target, isFile: target.type === 'file', isDirectory: target.type === 'directory' }
      }
      return { ...node, isFile: node.type === 'file', isDirectory: node.type === 'directory' }
    },
    readdir(value) {
      const entries = directoryEntries[path.resolve(value)]
      if (!entries) {
        const error = new Error(`missing directory ${value}`)
        error.code = 'ENOENT'
        throw error
      }
      return entries
    },
    readDirectory(value) {
      return this.readdir(value)
    },
    readFile(value) {
      const node = nodes[path.resolve(value)]
      if (!node || typeof node.content !== 'string') return null
      return node.content
    },
  }
}

function targetFixture() {
  const workspace = '/work/project'
  const design = '/work/project/design'
  const nodes = {
    [workspace]: { type: 'directory' },
    [design]: { type: 'directory' },
    [`${design}/old.html`]: { type: 'file', birthtimeMs: 10 },
    [`${design}/index.html`]: { type: 'file', birthtimeMs: 20 },
    [`${design}/later.htm`]: { type: 'file', birthtimeMs: 30 },
    [`${design}/.hidden.html`]: { type: 'file', birthtimeMs: 1 },
    [`${design}/_draft.html`]: { type: 'file', birthtimeMs: 2 },
    [`${design}/.env`]: { type: 'file' },
    [`${design}/design.json`]: { type: 'file', size: 100, content: JSON.stringify({ screens: ['later.htm', 'old.html'] }) },
  }
  const entries = {
    [design]: ['old.html', 'index.html', 'later.htm', '.hidden.html', '_draft.html', '.env', 'design.json'],
  }
  return { workspace, design, adapter: memoryAdapter(nodes, entries) }
}

async function expectCode(fn, code) {
  try {
    await fn()
  } catch (error) {
    assert.ok(error instanceof PreviewTargetError, `expected PreviewTargetError, received ${error}`)
    assert.equal(error.code, code)
    return
  }
  assert.fail(`expected PreviewTargetError code ${code}`)
}

test('resolvePreviewTarget accepts absolute and cwd-relative HTML paths inside workspace', async () => {
  const { workspace, design, adapter } = targetFixture()
  const relative = await resolvePreviewTarget('design/old.html', { workspaceRoot: workspace, cwd: workspace, adapter })
  const absolute = await resolvePreviewTarget(`${design}/old.html`, { workspaceRoot: workspace, cwd: '/', adapter })
  const fileUrl = await resolvePreviewTarget(`file://${design}/old.html`, { workspaceRoot: workspace, cwd: '/', adapter })
  assert.equal(relative.kind, 'file')
  assert.equal(relative.file, `${design}/old.html`)
  assert.equal(relative.scope, 'file')
  assert.equal(absolute.file, relative.file)
  assert.equal(fileUrl.file, relative.file)
  assert.deepEqual(relative.screens, ['later.htm', 'old.html', 'index.html'])
})

test('resolvePreviewTarget selects index.html for a multi-screen design directory in manifest order', async () => {
  const { workspace, design, adapter } = targetFixture()
  const target = await resolvePreviewTarget('design', { workspaceRoot: workspace, cwd: workspace, adapter })
  assert.equal(target.kind, 'file')
  assert.equal(target.scope, 'directory')
  assert.equal(target.directory, true)
  assert.equal(target.root, design)
  assert.equal(target.file, `${design}/index.html`)
  assert.deepEqual(target.screens, ['later.htm', 'old.html', 'index.html'])
  assert.equal(Object.isFrozen(target), true)
  assert.equal(Object.isFrozen(target.screens), true)
})

test('resolvePreviewTarget supports asynchronous stat/realpath and readDirectory adapter methods', async () => {
  const { workspace, design, adapter: sync } = targetFixture()
  const adapter = {
    stat: async value => sync.stat(value),
    realpath: async value => sync.realpath(value),
    readDirectory: async value => sync.readdir(value),
    readFile: async value => sync.readFile(value),
  }
  const target = await resolvePreviewTarget(design, { workspaceRoot: workspace, adapter })
  assert.equal(target.file, `${design}/index.html`)
  assert.deepEqual(target.screens, ['later.htm', 'old.html', 'index.html'])
})

test('resolvePreviewTarget rejects traversal and paths outside the workspace', async () => {
  const { workspace, adapter } = targetFixture()
  await expectCode(() => resolvePreviewTarget('../outside.html', { workspaceRoot: workspace, cwd: workspace, adapter }), 'path-traversal')
  await expectCode(() => resolvePreviewTarget('/outside/design.html', { workspaceRoot: workspace, cwd: workspace, adapter }), 'outside-workspace')
  await expectCode(() => resolvePreviewTarget(`${workspace}/.git/config`, { workspaceRoot: workspace, cwd: workspace, adapter }), 'hidden-sensitive-path')
})

test('resolvePreviewTarget supports asynchronous readDirectory entries with birth times', async () => {
  const workspace = '/work/project'
  const design = `${workspace}/design`
  const nodes = {
    [workspace]: { type: 'directory' },
    [design]: { type: 'directory' },
    [`${design}/second.html`]: { type: 'file' },
    [`${design}/first.html`]: { type: 'file' },
  }
  const adapter = memoryAdapter(nodes)
  adapter.readdir = undefined
  adapter.readDirectory = async () => [
    { name: 'second.html', kind: 'file', birthTimeMs: 20 },
    { name: 'first.html', kind: 'file', birthTimeMs: 10 },
  ]
  const target = await resolvePreviewTarget(design, { workspaceRoot: workspace, adapter })
  assert.deepEqual(target.screens, ['first.html', 'second.html'])
})

test('resolvePreviewTarget rejects a selected symlink that resolves outside workspace', async () => {
  const workspace = '/work/project'
  const link = `${workspace}/escape.html`
  const adapter = memoryAdapter({
    [workspace]: { type: 'directory' },
    [link]: { type: 'symlink', real: '/outside/secret.html' },
    '/outside/secret.html': { type: 'file' },
  })
  await expectCode(() => resolvePreviewTarget(link, { workspaceRoot: workspace, adapter }), 'outside-workspace')
})

test('directory scanning ignores sensitive names and symlinks escaping the design root', async () => {
  const workspace = '/work/project'
  const design = `${workspace}/design`
  const adapter = memoryAdapter({
    [workspace]: { type: 'directory' },
    [design]: { type: 'directory' },
    [`${design}/home.html`]: { type: 'file', birthtimeMs: 1 },
    [`${design}/leak.html`]: { type: 'symlink', real: '/outside/leak.html' },
    [`${design}/.env`]: { type: 'file' },
    '/outside/leak.html': { type: 'file' },
  }, { [design]: ['home.html', 'leak.html', '.env'] })
  const target = await resolvePreviewTarget(design, { workspaceRoot: workspace, adapter })
  assert.deepEqual(target.screens, ['home.html'])
})

test('resolvePreviewTarget reports distinct invalid, HTML, empty-directory and adapter errors', async () => {
  const { workspace, adapter } = targetFixture()
  await expectCode(() => resolvePreviewTarget('design/.env', { workspaceRoot: workspace, cwd: workspace, adapter }), 'hidden-sensitive-path')
  await expectCode(() => resolvePreviewTarget('design/design.json', { workspaceRoot: workspace, cwd: workspace, adapter }), 'not-html')
  const emptyAdapter = memoryAdapter({
    [workspace]: { type: 'directory' },
    [`${workspace}/empty`]: { type: 'directory' },
  }, { [`${workspace}/empty`]: [] })
  await expectCode(() => resolvePreviewTarget(`${workspace}/empty`, { workspaceRoot: workspace, adapter: emptyAdapter }), 'no-html-files')
  await expectCode(() => resolvePreviewTarget('design/old.html', { workspaceRoot: workspace }), 'adapter-required')
  await expectCode(() => resolvePreviewTarget('design/old.html', null), 'invalid-input')
})

test('sortDesignScreens follows manifest rank, then creation time and stable name order', () => {
  assert.deepEqual(sortDesignScreens([
    { name: 'z.html', birthtimeMs: 2 },
    { name: 'b.html', birthtimeMs: 1 },
    { name: 'a.html', birthtimeMs: 1 },
    { name: '.env.html', birthtimeMs: 0 },
  ], ['z.html']), ['z.html', 'a.html', 'b.html'])
})

test('parseDevServerTarget recognizes local development servers without starting one', async () => {
  const target = parseDevServerTarget('http://localhost:5173/account/list?mode=preview')
  assert.equal(target.kind, 'proxy')
  assert.equal(target.port, 5173)
  assert.equal(target.pathname, '/account/list?mode=preview')
  assert.equal(target.url, 'http://localhost:5173/account/list?mode=preview')
  assert.equal(parseDevServerTarget(4321).url, 'http://localhost:4321/')
  await expectCode(() => parseDevServerTarget('https://example.com:5173'), 'non-local-server')
  await expectCode(() => parseDevServerTarget('http://localhost:99999'), 'invalid-port')
  await expectCode(() => parseDevServerTarget('http://localhost:5173/.env'), 'unsafe-server-path')
  await expectCode(() => parseDevServerTarget('http://localhost:5173/%2e%2e/secrets'), 'unsafe-server-path')
  await expectCode(() => parseDevServerTarget('http://localhost:5173/%252e%252e/secrets'), 'unsafe-server-path')
  await expectCode(() => parseDevServerTarget('http://localhost:5173/%'), 'invalid-server-path')
})

test('resolveResourceUrl resolves relative and root-relative resources and preserves query and hash', async () => {
  const root = '/work/project/design'
  const relative = await resolveResourceUrl('../assets/logo.svg?v=2#mark', { root, page: 'screens/home.html' })
  const rootRelative = await resolveResourceUrl('/assets/logo.svg?v=2#mark', { root, page: 'screens/home.html' })
  assert.equal(relative.kind, 'local')
  assert.equal(relative.path, `${root}/assets/logo.svg`)
  assert.equal(relative.relativePath, 'assets/logo.svg')
  assert.equal(relative.query, '?v=2')
  assert.equal(relative.hash, '#mark')
  assert.equal(rootRelative.path, relative.path)
  assert.equal((await resolveResourceUrl('https://cdn.example/x.css', { root, page: 'index.html' })).kind, 'external')
  assert.equal((await resolveResourceUrl('//cdn.example/x.css', { root, page: 'index.html' })).kind, 'external')
})

test('resolveResourceUrl rejects traversal, encoded separators, hidden sensitive paths and active protocols', async () => {
  const options = { root: '/work/project/design', page: 'pages/home.html' }
  await expectCode(() => resolveResourceUrl('../../../secret.txt', options), 'resource-out-of-scope')
  await expectCode(() => resolveResourceUrl('%2e%2e%2f.env', options), 'hidden-sensitive-path')
  await expectCode(() => resolveResourceUrl('%252e%252e%252f.env', options), 'hidden-sensitive-path')
  await expectCode(() => resolveResourceUrl('%', options), 'invalid-resource-url')
  await expectCode(() => resolveResourceUrl('/.git/config', options), 'hidden-sensitive-path')
  await expectCode(() => resolveResourceUrl('file:///etc/passwd', options), 'unsafe-resource-url')
  await expectCode(() => resolveResourceUrl('javascript:alert(1)', options), 'unsafe-resource-url')
  await expectCode(() => resolveResourceUrl('data:text/html,<script>alert(1)</script>', options), 'unsafe-resource-url')
  assert.equal((await resolveResourceUrl('data:image/png;base64,AA==', options)).kind, 'external')
  await expectCode(() => resolveResourceUrl('assets\\logo.svg', options), 'invalid-resource-url')
})

test('resolveResourceUrl uses injected realpath/stat to reject escaping and hidden resource symlinks', async () => {
  const root = '/work/project/design'
  const adapter = memoryAdapter({
    [root]: { type: 'directory' },
    [`${root}/safe.svg`]: { type: 'file' },
    [`${root}/escape.svg`]: { type: 'symlink', real: '/outside/escape.svg' },
    [`${root}/hidden.svg`]: { type: 'symlink', real: `${root}/.private.svg` },
    [`${root}/.private.svg`]: { type: 'file' },
    '/outside/escape.svg': { type: 'file' },
  })
  const safe = await resolveResourceUrl('safe.svg', { root, page: 'index.html', adapter })
  assert.equal(safe.exists, true)
  assert.equal(safe.path, `${root}/safe.svg`)
  await expectCode(() => resolveResourceUrl('escape.svg', { root, page: 'index.html', adapter }), 'resource-out-of-scope')
  await expectCode(() => resolveResourceUrl('hidden.svg', { root, page: 'index.html', adapter }), 'hidden-sensitive-path')
  const missing = await resolveResourceUrl('future.svg', { root, page: 'index.html', adapter })
  assert.equal(missing.exists, false)
  assert.equal(missing.path, `${root}/future.svg`)
})

test('resolveResourceUrl checks the nearest existing directory for a missing child symlink', async () => {
  const root = '/work/project/design'
  const adapter = memoryAdapter({
    [root]: { type: 'directory' },
    [`${root}/linked`]: { type: 'symlink', real: '/outside' },
    '/outside': { type: 'directory' },
  })
  await expectCode(() => resolveResourceUrl('linked/missing.svg', { root, page: 'index.html', adapter }), 'resource-out-of-scope')
})

test('empty resource URL or fragment keeps the current page as its local base', async () => {
  const base = { root: '/work/project/design', page: 'pages/home.html' }
  assert.equal((await resolveResourceUrl('', base)).path, '/work/project/design/pages/home.html')
  assert.equal((await resolveResourceUrl('#section', base)).relativePath, 'pages/home.html')
  assert.equal((await resolveResourceUrl('?view=full', base)).url, '?view=full')
})
