import assert from 'node:assert/strict'
import test from 'node:test'
import { webcrypto } from 'node:crypto'

import {
  canStoreVersionHistory,
  createHistoryPanelLoader,
  createVersionHistoryStorage,
} from './history-panel-loader.mjs'

const STORAGE_PREFIX = 'data://design-studio/version-history/'

function createHost({ workspace = '/workspace/project', contextKey = 'ctx-1' } = {}) {
  let currentScope = { workspace, contextKey }
  const files = new Map()
  const calls = []
  const host = {
    workspace,
    contextKey,
    files,
    calls,
    setScope(next) { currentScope = { ...next } },
    aicode: {
      async context() { return { ...currentScope } },
      fs: {
        async stat(path, options) {
          calls.push({ method: 'stat', path, options })
          const value = files.get(path)
          return { exists: files.has(path), ...(files.has(path) ? { size: new TextEncoder().encode(String(value)).byteLength } : {}) }
        },
        async read(path, options) {
          calls.push({ method: 'read', path, options })
          if (!files.has(path)) throw Object.assign(new Error('missing'), { code: 'NOT_FOUND' })
          return { content: files.get(path) }
        },
        async mkdir(path, options) { calls.push({ method: 'mkdir', path, options }) },
        async write(path, content, options) {
          calls.push({ method: 'write', path, content, options })
          files.set(path, content)
        },
        async rename(from, to, options) {
          calls.push({ method: 'rename', from, to, options })
          if (files.has(to)) throw Object.assign(new Error('target exists'), { code: 'FILE_EXISTS' })
          files.set(to, files.get(from))
          files.delete(from)
        },
        async delete(path, options) {
          calls.push({ method: 'delete', path, options })
          files.delete(path)
        },
      },
    },
  }
  return host
}

function mountedContext(context, { writer = null, mountResult = () => {} } = {}) {
  let received
  return {
    get received() { return received },
    async mount() {
      const load = await createHistoryPanelLoader({
        loadModule: async () => ({ mount(_root, panelContext) { received = panelContext; return mountResult } }),
        createExportWriter: writer ? () => writer : undefined,
        cryptoImpl: webcrypto,
        now: () => 1_700_000_000_000,
        createId: (() => { let id = 0; return () => `snapshot-${++id}` })(),
      })()
      return load.mount({}, context)
    },
  }
}

function createWriter(context, files = context.files) {
  const writes = []
  return {
    writes,
    async save(request) {
      const target = `${context.workspace}/${request.outputPath}`
      if (!request.outputPath || request.outputPath.startsWith('/') || request.outputPath.split('/').includes('..')) {
        throw new Error('导出目标路径必须是当前 workspace 内的安全相对文件路径。')
      }
      if (files.has(target)) throw new Error('导出目标已存在，拒绝覆盖。')
      if (request.format !== 'HTML' || typeof request.result?.content !== 'string') throw new Error('安全 HTML writer 参数无效。')
      writes.push({ target, request })
      files.set(target, request.result.content)
      return { status: 'saved', path: target, bytes: request.result.bytes, mediaType: request.result.mediaType }
    },
  }
}

test('stores only bounded private safe snapshots under workspace and contextKey hashes', async () => {
  const context = createHost()
  assert.equal(canStoreVersionHistory(context, webcrypto), true)
  const storage = createVersionHistoryStorage(context, {
    cryptoImpl: webcrypto,
    now: () => 1_700_000_000_000,
    createId: () => 'snapshot-one',
  })
  const snapshots = await storage.save('<main>safe preview</main>')
  assert.equal(snapshots.length, 1)
  assert.equal(snapshots[0].html, '<main>safe preview</main>')
  const write = context.calls.find((call) => call.method === 'write')
  assert.match(write.path, /^data:\/\/design-studio\/version-history\/[a-f0-9]{64}\.json$/u)
  assert.equal(write.options.contextKey, context.contextKey)
  assert.deepEqual(JSON.parse(write.content), {
    kind: 'aicode-design-studio.version-history',
    version: 1,
    scope: { workspace: context.workspace, contextKey: context.contextKey },
    snapshots,
  })
  assert.deepEqual(await storage.load(), snapshots)
  assert.equal(context.calls.every((call) => call.path.startsWith(STORAGE_PREFIX) || call.method === 'mkdir'), true)
  assert.equal(context.calls.some((call) => call.path === `${context.workspace}/index.html`), false)

  const otherContext = createHost({ contextKey: 'ctx-2' })
  const other = await createVersionHistoryStorage(otherContext, {
    cryptoImpl: webcrypto,
    now: () => 1_700_000_000_001,
    createId: () => 'snapshot-one',
  }).save('<main>other context</main>')
  const firstPath = write.path
  const otherPath = otherContext.calls.find((call) => call.method === 'write').path
  assert.notEqual(firstPath, otherPath)
  assert.equal(other[0].html, '<main>other context</main>')
})

test('enforces count, HTML and total-size limits and rejects corrupt scoped data', async () => {
  const context = createHost()
  let id = 0
  const storage = createVersionHistoryStorage(context, {
    cryptoImpl: webcrypto,
    now: () => 1_700_000_000_000 + id,
    createId: () => `snapshot-${++id}`,
  })
  let snapshots = []
  for (let index = 0; index < 14; index += 1) snapshots = await storage.save(`<main>${index}</main>`)
  assert.equal(snapshots.length, 12)
  assert.equal(snapshots[0].html, '<main>13</main>')
  await assert.rejects(storage.save('x'.repeat(256 * 1024 + 1)), /256 KiB/u)

  const path = context.calls.find((call) => call.method === 'write').path
  context.files.set(path, JSON.stringify({
    kind: 'aicode-design-studio.version-history',
    version: 1,
    scope: { workspace: context.workspace, contextKey: 'different' },
    snapshots: [],
  }))
  await assert.rejects(storage.load(), /scope 不匹配/u)
})

test('caps serialized storage size while preserving the newest snapshots', async () => {
  const context = createHost()
  let id = 0
  const storage = createVersionHistoryStorage(context, {
    cryptoImpl: webcrypto,
    now: () => 1_700_000_000_000 + id,
    createId: () => `size-${++id}`,
  })
  const content = 'x'.repeat(240 * 1024)
  await storage.save(content)
  await storage.save(content)
  const snapshots = await storage.save(content)
  const write = context.calls.filter((call) => call.method === 'write').at(-1)
  assert.ok(new TextEncoder().encode(write.content).byteLength <= 512 * 1024)
  assert.equal(snapshots.length, 2)
  assert.equal(snapshots[0].id, 'size-3')
  assert.equal(snapshots[1].id, 'size-2')
})

test('requires a safe preview getter and retains caller-provided save and restore callbacks', async () => {
  const context = createHost()
  const explicitSave = async () => ({ status: 'empty', versions: [] })
  const explicitRestore = async () => ({ status: 'saved' })
  context.callbacks = { onSaveVersion: explicitSave, onRestoreAsCopy: explicitRestore }
  const binding = mountedContext(context)
  await binding.mount()
  assert.equal(binding.received.callbacks.onSaveVersion, explicitSave)
  assert.equal(binding.received.callbacks.onRestoreAsCopy, explicitRestore)
  assert.equal(binding.received.historyCapabilities.canSave, true)
  assert.equal(binding.received.historyCapabilities.canRestoreAsCopy, true)

  const noPreview = createHost()
  const noPreviewBinding = mountedContext(noPreview, { writer: createWriter(noPreview) })
  await noPreviewBinding.mount()
  assert.equal(noPreviewBinding.received.callbacks.onSaveVersion, undefined)
  assert.equal(noPreviewBinding.received.historyCapabilities.canSave, false)
  assert.match(noPreviewBinding.received.historyCapabilities.saveReason, /getSafePreview/u)

  const unsanitizedObject = createHost()
  unsanitizedObject.getSafePreview = () => ({ srcdoc: '<p>unmarked</p>' })
  const untrustedBinding = mountedContext(unsanitizedObject)
  await untrustedBinding.mount()
  assert.equal(untrustedBinding.received.historyCapabilities.canSave, true)
  await assert.rejects(untrustedBinding.received.callbacks.onSaveVersion(), /未返回可核验的安全 HTML/u)
})

test('saves current safe preview, restores a verified snapshot through the injected safe writer, and refuses overwrite', async () => {
  const context = createHost()
  context.getSafePreview = () => ({ sanitized: true, srcdoc: '<main><p>safe</p><input value="temporary-secret"><textarea>draft-only</textarea><script>window.x=1</script></main>' })
  const writer = createWriter(context)
  const binding = mountedContext(context, { writer })
  const cleanup = await binding.mount()
  const savedState = await binding.received.callbacks.onSaveVersion()
  assert.equal(savedState.versions.length, 1)
  assert.equal(savedState.versions[0].html, '<main><p>safe</p><input><textarea></textarea></main>')
  assert.doesNotMatch(savedState.versions[0].html, /temporary-secret|draft-only|<script/iu)

  const restored = await binding.received.callbacks.onRestoreAsCopy({ versionId: savedState.versions[0].id, outputPath: 'restored/design.html' })
  assert.equal(restored.status, 'saved')
  assert.equal(restored.path, '/workspace/project/restored/design.html')
  const request = writer.writes[0].request
  assert.equal(request.format, 'HTML')
  assert.match(request.result.content, /sandbox=""/u)
  assert.match(request.result.content, /script-src &#39;none&#39;/u)
  assert.doesNotMatch(request.result.content, /temporary-secret|draft-only|<script>window\.x/iu)
  assert.match(request.result.content, /safe preview|安全快照/u)
  await assert.rejects(
    binding.received.callbacks.onRestoreAsCopy({ versionId: savedState.versions[0].id, outputPath: 'restored/design.html' }),
    /拒绝覆盖/u,
  )
  cleanup()
})

test('preserves selected and checked text, styles and attributes when saving and restoring a copy', async () => {
  const context = createHost()
  const design = '<style>.tab.selected::after{content:"3 selected items"}</style><p class="tab selected">3 selected items</p><div title="2 checked items" data-checked="yes">2 checked items</div>'
  const input = '<input class="tab checked" title="a > b value=hint" checked-label="visible"'
  const option = '<option value="blue" class="tab selected" selected-label="visible"'
  let srcdoc = `${design}${input} CHECKED value='private-input'>${option} selected="selected">Blue</option><textarea title="a > b">private-draft</textarea><script data-aicode-preview-bridge>private-bridge</script>`
  context.getSafePreview = () => ({ sanitized: true, srcdoc })
  const binding = mountedContext(context, { writer: createWriter(context) })
  const cleanup = await binding.mount()
  const { versions: [saved] } = await binding.received.callbacks.onSaveVersion()
  const expected = `${design}${input}>${option}>Blue</option><textarea title="a > b"></textarea>`
  assert.equal(saved.html, expected)
  assert.equal((await binding.received.loadHistory()).versions[0].html, expected)

  srcdoc = '<p>new preview</p>'
  const copy = await binding.received.callbacks.onRestoreAsCopy({ versionId: saved.id, outputPath: 'restored/selected.html' })
  const restored = context.files.get(copy.path)
  assert.match(restored, /class=&quot;tab selected&quot;&gt;3 selected items&lt;\/p&gt;/u)
  assert.match(restored, /content:&quot;3 selected items&quot;/u)
  assert.match(restored, /2 checked items/u)
  assert.doesNotMatch(restored, /private-|new preview|selected=&quot;selected&quot;|\bCHECKED\b/u)
  cleanup()
})

test('only strips actual form state, not example tags or lookalike names', async () => {
  const context = createHost()
  const examples = `<style>.hint::after{content:'<input value="sample" checked>'}</style><!-- <option selected> --><p title="<input value='sample'>">checked</p><input-label value="keep" checked><div selected>selected</div>`
  context.getCurrentPreviewHtml = () => `${examples}<INPUT value=private-a CHECKED='checked' VALUE="private-b"><OPTION SELECTED value=keep>visible</OPTION><textarea>private-c`
  const binding = mountedContext(context)
  const cleanup = await binding.mount()
  const { versions: [saved] } = await binding.received.callbacks.onSaveVersion()
  assert.equal(saved.html, `${examples}<INPUT><OPTION value=keep>visible</OPTION><textarea></textarea>`)
  cleanup()
})

test('aborts save and restore when context changes or the panel unmounts', async () => {
  const context = createHost()
  context.getCurrentPreviewHtml = () => '<main>safe</main>'
  const storage = createVersionHistoryStorage(context, { cryptoImpl: webcrypto, createId: () => 'snapshot-a' })
  context.setScope({ workspace: '/workspace/other', contextKey: context.contextKey })
  await assert.rejects(storage.save('<main>safe</main>'), /上下文已变化/u)
  assert.equal(context.calls.some((call) => call.method === 'write'), false)

  const disposedContext = createHost()
  disposedContext.getCurrentPreviewHtml = () => '<main>safe</main>'
  let releaseMount
  const binding = mountedContext(disposedContext, {
    writer: createWriter(disposedContext),
    mountResult: () => { releaseMount?.() },
  })
  let cleanup
  cleanup = await binding.mount()
  releaseMount = cleanup
  cleanup()
  await assert.rejects(binding.received.callbacks.onSaveVersion(), /已卸载/u)
})

test('refuses to save when the current safe preview changes during capture', async () => {
  const context = createHost()
  let read = 0
  context.getCurrentPreviewHtml = () => ++read === 1 ? '<main>first</main>' : '<main>second</main>'
  const binding = mountedContext(context)
  await binding.mount()
  await assert.rejects(binding.received.callbacks.onSaveVersion(), /发生变化/u)
  assert.equal(context.calls.some((call) => call.method === 'write'), false)
})

test('uses only safe export screen fallback when it supplies exactly one screen', async () => {
  const context = createHost()
  context.getExportScreens = () => [{ id: 'current', title: 'Home', html: '<main>safe</main>' }]
  const binding = mountedContext(context)
  await binding.mount()
  const saved = await binding.received.callbacks.onSaveVersion()
  assert.equal(saved.versions[0].html, '<main>safe</main>')

  const multiple = createHost()
  multiple.getExportScreens = () => [
    { id: 'one', html: '<main>one</main>' },
    { id: 'two', html: '<main>two</main>' },
  ]
  const multipleBinding = mountedContext(multiple)
  await multipleBinding.mount()
  assert.equal(multipleBinding.received.historyCapabilities.canSave, true)
  await assert.rejects(multipleBinding.received.callbacks.onSaveVersion(), /唯一的可信预览/u)
})

test('reports unavailable persistence capabilities without touching host files', async () => {
  const context = { workspace: 'relative', contextKey: 'ctx-1', aicode: {} }
  assert.equal(canStoreVersionHistory(context, webcrypto), false)
  const binding = mountedContext(context)
  await binding.mount()
  assert.equal(binding.received.historyCapabilities.canSave, false)
  assert.equal(binding.received.historyCapabilities.canRestoreAsCopy, false)
  assert.equal(binding.received.callbacks.onSaveVersion, undefined)
})
