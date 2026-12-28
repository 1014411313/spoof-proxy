import assert from 'node:assert/strict'
import test from 'node:test'

import { createExportPanelLoader } from './panels.mjs'

function createContext({ existing = new Map(), screens = [{ id: 'screen-1', title: '首页', html: '<main>安全</main>' }] } = {}) {
  const files = new Map(existing)
  const calls = []
  const scope = { workspace: '/workspace/project', contextKey: 'ctx-1' }
  const context = {
    ...scope,
    exportTitle: '测试快照',
    getExportScreens: () => screens,
    aicode: {
      async context() { return { ...scope } },
      fs: {
        async stat(path, options) {
          calls.push(['stat', path, options])
          return { exists: files.has(path), ...(files.has(path) ? { size: files.get(path).byteLength ?? String(files.get(path)).length } : {}) }
        },
        async mkdir(path, options) { calls.push(['mkdir', path, options]) },
        async write(path, content, options) {
          calls.push(['write', path, content, options])
          files.set(path, content)
        },
        async writeBinary(path, encoded, options) {
          calls.push(['writeBinary', path, encoded, options])
          files.set(path, Uint8Array.from(Buffer.from(encoded, 'base64')))
        },
        async rename(from, to, options) {
          calls.push(['rename', from, to, options])
          if (files.has(to)) throw Object.assign(new Error('exists'), { code: 'FILE_EXISTS' })
          files.set(to, files.get(from))
          files.delete(from)
        },
        async delete(path, options) {
          calls.push(['delete', path, options])
          files.delete(path)
        },
      },
    },
  }
  return { context, files, calls }
}

async function mounted(context) {
  let received
  const loader = await createExportPanelLoader({
    loadModule: async () => ({
      mount(_root, panelContext) {
        received = panelContext
        return () => {}
      },
    }),
  })()
  loader.mount({}, context)
  return received
}

test('injects safe HTML and ZIP callbacks from the current preview and writes HTML without overwrite', async () => {
  const { context, files, calls } = createContext()
  const panel = await mounted(context)
  assert.equal(typeof panel.requireOutputPath, 'function')
  assert.equal(panel.requireOutputPath('HTML'), true)
  assert.equal(panel.requireOutputPath('PNG'), false)
  assert.equal(typeof panel.callbacks.html, 'function')
  assert.equal(typeof panel.callbacks.zip, 'function')
  assert.equal(typeof panel.onSave, 'function')

  const result = await panel.callbacks.html({ format: 'HTML', outputPath: 'exports/design.html', screenIds: ['screen-1'] })
  assert.equal(result.mediaType, 'text/html; charset=utf-8')
  assert.match(result.content, /安全快照导出/)
  await panel.onSave({ format: 'HTML', outputPath: 'exports/design.html', result })

  const target = '/workspace/project/exports/design.html'
  assert.equal(typeof files.get(target), 'string')
  assert.equal(calls.some(([method, path]) => method === 'write' && path === target), false)
  assert.equal(calls.some((entry) => entry[0] === 'rename' && entry[2] === target), true)
  assert.equal(calls.filter(([method]) => method === 'write').length, 1)
})

test('writes ZIP bytes through writeBinary and rejects an existing final target', async () => {
  const { context, files, calls } = createContext()
  const panel = await mounted(context)
  const result = await panel.callbacks.zip({ format: 'ZIP', outputPath: 'exports/design.zip', screenIds: ['screen-1'] })
  assert.equal(result.mediaType, 'application/zip')
  assert.ok(result.content instanceof Uint8Array)
  await panel.onSave({ format: 'ZIP', outputPath: 'exports/design.zip', result })
  assert.ok(files.get('/workspace/project/exports/design.zip') instanceof Uint8Array)
  assert.equal(calls.some(([method]) => method === 'writeBinary'), true)

  const conflict = createContext({ existing: new Map([['/workspace/project/exports/existing.html', 'old']]) })
  const conflictPanel = await mounted(conflict.context)
  const html = await conflictPanel.callbacks.html({ format: 'HTML', outputPath: 'exports/existing.html', screenIds: ['screen-1'] })
  await assert.rejects(
    conflictPanel.onSave({ format: 'HTML', outputPath: 'exports/existing.html', result: html }),
    /拒绝覆盖/,
  )
  assert.equal(conflict.calls.some(([method]) => method === 'write' || method === 'rename'), false)
})

test('基础模式清理失败时仍提示本次写入的原临时路径，不使用回执中的文件名', async () => {
  const { context, calls } = createContext()
  const { fs } = context.aicode
  const writeBinary = fs.writeBinary
  fs.writeBinary = async (...args) => {
    await writeBinary(...args)
    return { ok: true, temporaryBasename: 'aicode-temp-8e76acaf-fcc4-4b0d-97f5-f0cc5c3f485a.tmp' }
  }
  fs.rename = async () => { throw new Error('rename failed') }
  fs.delete = async path => { calls.push(['delete', path]); throw new Error('delete failed') }
  const panel = await mounted(context)
  const request = { format: 'ZIP', outputPath: 'exports/design.zip', result: { content: new Uint8Array(512 * 1024 + 1) } }
  await assert.rejects(panel.onSave(request), error => {
    const [, temporary] = calls.find(([name]) => name === 'writeBinary')
    assert.match(temporary, /\/exports\/design\.zip\.aicode-tmp-/u)
    assert.deepEqual(calls.at(-1), ['delete', temporary])
    assert.equal(error.message, `导出失败，临时文件可能残留：${temporary}`)
    return true
  })
})

test('浏览器未收到有效文件名时只提示目标目录和物理命名规则，不信任宿主路径或错误', async () => {
  const { context } = createContext()
  const { fs } = context.aicode
  context.aicode.browser = { request() {} }
  fs.rename = async () => { throw new Error('internal rename details') }
  delete fs.delete
  const panel = await mounted(context)
  const request = { format: 'ZIP', outputPath: 'exports/交付/design.zip', result: { content: new Uint8Array([1]) } }
  const name = 'aicode-temp-8e76acaf-fcc4-4b0d-97f5-f0cc5c3f485a.tmp'
  for (const temporaryBasename of [undefined, [name], `../${name}`, `/other/${name}`, `${name}\n`, 'aicode-temp-000000000000000000000000000000000000.tmp']) {
    fs.writeBinary = async () => temporaryBasename && { ok: true, temporaryBasename }
    await assert.rejects(panel.onSave(request), {
      message: '导出失败，临时文件可能残留：请在导出文件同目录 /workspace/project/exports/交付 中查找 aicode-temp-<UUID>.tmp。',
    })
  }
})

test('exports the selected preview as PNG bytes and protects existing files', async () => {
  const { context, calls, files } = createContext()
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  context.renderPreviewPng = async (id) => {
    assert.equal(id, 'screen-1')
    return `data:image/png;base64,${png}`
  }
  const panel = await mounted(context)
  assert.equal(panel.snapshotExport, true)
  assert.equal(panel.format, 'HTML')
  assert.match(panel.outputPath, /^exports\/design-\d+\.html$/)
  assert.deepEqual(panel.availableFormats, ['HTML', 'ZIP', 'PNG'])
  assert.equal(panel.requireOutputPath('PNG'), true)
  const request = { format: 'PNG', outputPath: 'exports/页面.png', screenIds: ['screen-1'] }
  const result = await panel.callbacks.png(request)
  assert.equal(result.mediaType, 'image/png')
  await assert.rejects(panel.onSave({ ...request, result, outputPath: 'exports/design.zip' }), /\.png/)
  const saved = await panel.onSave({ ...request, result })
  assert.equal(saved.path, '/workspace/project/exports/页面.png')
  assert.equal(Buffer.from(files.get(saved.path)).toString('base64'), png)
  assert.equal(saved.bytes, result.content.byteLength)
  await assert.rejects(panel.onSave({ ...request, result }), /拒绝覆盖/)
  await assert.rejects(panel.callbacks.png({ ...request, screenIds: ['old'] }), /变化/)
  context.renderPreviewPng = async () => 'data:,'
  await assert.rejects(panel.callbacks.png(request), /生成页面图片/)
  assert.equal(calls.filter(([name]) => name === 'writeBinary').length, 1)
})

test('disables binary formats without binary writing and refuses stale or hidden saves', async () => {
  const { context, calls } = createContext()
  delete context.aicode.fs.writeBinary
  context.renderPreviewPng = async () => 'data:,'
  const panel = await mounted(context)
  assert.deepEqual(panel.availableFormats, ['HTML'])
  assert.equal(panel.callbacks.png, undefined)
  assert.equal(panel.callbacks.zip, undefined)
  const request = { format: 'HTML', outputPath: 'exports/design.html', screenIds: ['screen-1'] }
  const result = await panel.callbacks.html(request)
  context.aicode.context = async () => ({ ...context, visible: false })
  await assert.rejects(panel.onSave({ ...request, result }), /未保存/)
  context.aicode.context = async () => ({ ...context, contextKey: 'other' })
  await assert.rejects(panel.onSave({ ...request, result }), /未保存/)
  assert.equal(calls.length, 0)
})

test('preserves explicit external export callbacks and optional empty output paths', async () => {
  const { context } = createContext()
  context.html = async () => ({ content: '<p>external</p>' })
  context.exportPNG = async () => ({ content: 'png' })
  context.callbacks = { onExport: async () => ({ content: '<p>generic</p>' }) }
  context.availableFormats = ['HTML', 'PNG']
  const panel = await mounted(context)
  assert.equal(panel.requireOutputPath, undefined)
  assert.equal(panel.onSave, undefined)
  assert.equal(panel.callbacks.html, undefined)
})

test('preserves an isolated exportPNG callback without enabling the HTML writer', async () => {
  const { context } = createContext()
  context.exportPNG = async () => ({ content: 'png' })
  const panel = await mounted(context)
  assert.equal(panel.requireOutputPath, undefined)
  assert.equal(panel.onSave, undefined)
  assert.equal(panel.callbacks.html, undefined)
})

test('does not invent an export writer without a current safe preview source', async () => {
  const { context } = createContext({ screens: [] })
  const panel = await mounted(context)
  assert.equal(panel.callbacks.html, undefined)
  assert.equal(panel.callbacks.zip, undefined)
  assert.equal(panel.onSave, undefined)
})

test('rejects traversal and absolute output paths before filesystem writes', async () => {
  const { context, calls } = createContext()
  const panel = await mounted(context)
  const result = await panel.callbacks.html({ format: 'HTML', outputPath: '../outside.html', screenIds: ['screen-1'] })
  await assert.rejects(panel.onSave({ format: 'HTML', outputPath: '../outside.html', result }), /安全相对文件路径|不安全的路径段/)
  await assert.rejects(panel.onSave({ format: 'HTML', outputPath: '/absolute.html', result }), /安全相对文件路径/)
  assert.equal(calls.some(([method]) => method === 'write' || method === 'rename'), false)
})
