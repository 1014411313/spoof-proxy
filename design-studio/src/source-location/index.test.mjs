import test from 'node:test'
import assert from 'node:assert/strict'
import { createSourceLocationResolver, normalizeSourceLocation, SourceLocationError } from './index.mjs'

const workspaceRoot = '/workspace/app'
const resolve = createSourceLocationResolver({ workspaceRoot })

function expectCode(callback, code) {
  assert.throws(callback, (error) => error instanceof SourceLocationError && error.code === code)
}

test('normalizes HTML selectors with workspace-relative file and line data', () => {
  const result = resolve.resolve({
    framework: 'html',
    selector: 'main > button.save',
    source: { file: '/workspace/app/src/page.html', line: 18, column: 7 },
  })

  assert.deepEqual(result, {
    kind: 'source-location',
    framework: 'html',
    selector: 'main > button.save',
    file: '/workspace/app/src/page.html',
    relativePath: 'src/page.html',
    line: 18,
    column: 7,
  })
})

test('normalizes React debug source fields', () => {
  const result = resolve.resolve({
    framework: 'react',
    selector: '#submit',
    _debugSource: { fileName: 'src/Form.jsx', lineNumber: 24, columnNumber: 11 },
  })

  assert.equal(result.framework, 'react')
  assert.equal(result.relativePath, 'src/Form.jsx')
  assert.equal(result.line, 24)
  assert.equal(result.column, 11)
})

test('normalizes Vue SFC source from component file and nested compiler coordinates', () => {
  const result = resolve.resolve({
    framework: 'vue',
    selector: '.card',
    vnode: {
      type: { __file: '/workspace/app/src/Card.vue' },
      loc: { start: { line: 9, column: 3 } },
    },
  })

  assert.equal(result.relativePath, 'src/Card.vue')
  assert.equal(result.line, 9)
  assert.equal(result.column, 3)
})

test('normalizes Svelte metadata location strings', () => {
  const result = resolve.resolve({
    framework: 'svelte',
    selector: '[data-action]',
    __svelte_meta: { loc: '/workspace/app/src/Widget.svelte:31:5' },
  })

  assert.equal(result.relativePath, 'src/Widget.svelte')
  assert.equal(result.line, 31)
  assert.equal(result.column, 5)
})

test('allows framework-specific injected adapters without a debug protocol dependency', () => {
  let receivedContext
  const resolver = createSourceLocationResolver({
    workspaceRoot,
    adapters: {
      react: (input, context) => {
        receivedContext = context
        return { selector: input.target, file: input.modulePath, line: input.position.line }
      },
    },
  })
  const result = resolver.resolve({ framework: 'react', target: 'section.hero', modulePath: 'src/Hero.tsx', position: { line: 6 } })

  assert.equal(result.framework, 'react')
  assert.equal(result.selector, 'section.hero')
  assert.equal(result.relativePath, 'src/Hero.tsx')
  assert.equal(result.line, 6)
  assert.equal(receivedContext.framework, 'react')
  assert.equal(receivedContext.workspaceRoot, workspaceRoot)
})

test('routes unknown framework data through the injected fallback adapter', () => {
  const resolver = createSourceLocationResolver({
    workspaceRoot,
    adapters: {
      unknown: (input) => ({ selector: input.target, file: input.sourceFile, line: input.sourceLine }),
    },
  })
  const result = resolver.resolve({ framework: 'custom', target: 'article.hero', sourceFile: 'src/Hero.custom', sourceLine: 8 })

  assert.equal(result.framework, 'unknown')
  assert.equal(result.selector, 'article.hero')
  assert.equal(result.relativePath, 'src/Hero.custom')
  assert.equal(result.line, 8)
})

test('returns selector-only locations and treats missing location as no result', () => {
  assert.deepEqual(normalizeSourceLocation({ selector: '.only' }, { workspaceRoot }), {
    kind: 'source-location',
    framework: 'html',
    selector: '.only',
  })
  assert.equal(resolve.resolve({ framework: 'vue' }), null)
})

test('ignores node_modules and bundled chunk source paths', () => {
  assert.equal(resolve.resolve({ framework: 'react', fileName: 'node_modules/react/index.js', lineNumber: 1 }), null)
  assert.equal(resolve.resolve({ framework: 'vue', file: 'dist/chunk-ABCD.js', line: 2 }), null)
  assert.equal(resolve.resolve({ framework: 'svelte', file: 'src/chunks/runtime.js', line: 2 }), null)
})

test('ignores sources marked as preview frame input or context', () => {
  const input = { framework: 'react', selector: '#x', fileName: 'src/App.jsx', lineNumber: 1 }
  assert.equal(resolve.resolve({ ...input, isPreviewFrame: true }), null)
  assert.equal(resolve.resolve(input, { frameRole: 'preview-frame' }), null)
  assert.equal(resolve.resolve(input, { frameId: 'preview-frame' }), null)
  assert.equal(resolve.resolve({ ...input, frame: { role: 'preview' } }), null)
})

test('rejects paths that escape the workspace, including encoded traversal', () => {
  expectCode(() => resolve.resolve({ file: '../outside/App.jsx', line: 1 }), 'outside-workspace')
  expectCode(() => resolve.resolve({ file: '/workspace/other/App.jsx', line: 1 }), 'outside-workspace')
  expectCode(() => resolve.resolve({ file: 'src/%2e%2e/../../outside.jsx', line: 1 }), 'outside-workspace')
})

test('rejects a source path whose realpath escapes through a symbolic link', () => {
  const pathAdapter = {
    realpath(value) {
      if (value === workspaceRoot) return '/real/app'
      if (value === '/workspace/app/src/link.jsx') return '/real/outside.jsx'
      return value.replace('/workspace/app', '/real/app')
    },
  }
  const resolver = createSourceLocationResolver({ workspaceRoot, pathAdapter })

  expectCode(() => resolver.resolve({ file: '/workspace/app/src/link.jsx', line: 4 }), 'outside-workspace')
})

test('normalizes local dev-server source URLs and rejects remote or non-local URLs', () => {
  const result = resolve.resolve({ framework: 'vue', file: 'http://localhost:5173/src/App.vue?vue&type=template', line: 13 })
  assert.equal(result.relativePath, 'src/App.vue')
  expectCode(() => resolve.resolve({ file: 'https://example.com/App.vue', line: 1 }), 'outside-workspace')
})

test('validates line, column, selector, and adapter output at the boundary', () => {
  expectCode(() => resolve.resolve({ file: 'src/App.jsx', line: 0 }), 'invalid-line')
  expectCode(() => resolve.resolve({ file: 'src/App.jsx', column: -1 }), 'invalid-column')
  expectCode(() => resolve.resolve({ selector: '  ' }), 'invalid-selector')
  expectCode(() => createSourceLocationResolver({ workspaceRoot, adapters: { react: () => 'bad' } }).resolve({ framework: 'react' }), 'invalid-adapter-result')
})

test('does not invoke getters while parsing untrusted input', () => {
  let invoked = false
  const input = { framework: 'react' }
  Object.defineProperty(input, 'fileName', { get() { invoked = true; throw new Error('no') } })

  assert.equal(resolve.resolve(input), null)
  assert.equal(invoked, false)
})
