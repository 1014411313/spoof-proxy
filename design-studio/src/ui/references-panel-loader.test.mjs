import assert from 'node:assert/strict'
import test from 'node:test'
import { createReferencesPanelLoader } from './references-panel-loader.mjs'

function imageFile(name = '设计.png') {
  const bytes = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/tmkAAAAASUVORK5CYII=', 'base64'))
  return { name, type: 'image/png', size: bytes.length, async arrayBuffer() { return bytes.slice().buffer } }
}

async function fixture(options = {}) {
  const initial = { workspace: '/work', contextKey: 'workspace-one', sessionId: 'chat-one', visible: true }
  const state = { current: { ...initial }, calls: [], files: new Map(), hooks: {}, captured: null }
  const bridge = {
    async context() {
      state.calls.push(['context'])
      await state.hooks.context?.()
      return { ...state.current }
    },
    fs: {
      async stat(path, request) {
        state.calls.push(['stat', path, request])
        await state.hooks.stat?.(path)
        const value = state.files.get(path)
        return value ? { exists: true, isDir: false, size: value.length } : { exists: false }
      },
      async mkdir(path, request) {
        state.calls.push(['mkdir', path, request])
        await state.hooks.mkdir?.(path)
      },
      async writeBinary(path, content, request) {
        state.calls.push(['writeBinary', path, request])
        await state.hooks.writeBinary?.(path)
        state.files.set(path, Buffer.from(content, 'base64'))
      },
      async rename(from, to, request) {
        state.calls.push(['rename', from, to, request])
        await state.hooks.rename?.(from, to)
        if (state.files.has(to)) throw Object.assign(new Error('文件已存在'), { code: 'FILE_EXISTS' })
        state.files.set(to, state.files.get(from))
        state.files.delete(from)
      },
      async delete(path, request) {
        state.calls.push(['delete', path, request])
        state.files.delete(path)
      },
    },
    chat: {
      async setDraft(text, request) {
        state.calls.push(['setDraft', text, request])
        await state.hooks.setDraft?.()
      },
      sendMessage() { throw new Error('禁止发送消息') },
      createSession() { throw new Error('禁止创建会话') },
    },
  }
  options.configure?.(bridge)
  const load = createReferencesPanelLoader({
    createId: () => 'test',
    loadModule: options.loadModule || (async () => ({ mount(_root, context) { state.captured = context; return options.cleanup } })),
  })
  const panel = await load()
  const dispose = panel.mount({}, { ...initial, aicode: bridge, ...options.context })
  return {
    ...state,
    state,
    bridge,
    dispose,
    context: state.captured,
    async import(file = imageFile()) {
      const item = await state.captured.onImportImage(file, {})
      return { ...item, file }
    },
  }
}

function operations(value, name) {
  return value.state.calls.filter(([type]) => type === name)
}

test('exports an async loader and rejects missing feature mounts', async () => {
  await assert.rejects(createReferencesPanelLoader({ loadModule: async () => ({}) })(), /挂载入口/u)
  const panel = await createReferencesPanelLoader()()
  assert.equal(typeof panel.mount, 'function')
})

test('import is local-only and performs no writes, draft updates, or chat sends', async () => {
  const value = await fixture()
  const reference = await value.import()
  assert.equal(reference.source, '本机图片')
  assert.equal(value.context.maxImageBytes, 1024 * 1024)
  assert.equal(value.context.multiple, true)
  assert.equal(value.context.onPickImage, undefined)
  assert.equal(value.context.onPasteImage, undefined)
  assert.equal(operations(value, 'writeBinary').length, 0)
  assert.equal(operations(value, 'setDraft').length, 0)
  value.dispose()
})

test('explicit add writes a real binary copy and appends only its real path to the captured chat draft', async () => {
  const value = await fixture()
  const reference = await value.import()
  const result = await value.context.onAddToDesign(reference)
  assert.equal(result.status, 'drafted')
  assert.equal(result.path, '/work/refs/设计-test-2.png')
  assert.equal(value.state.files.get(result.path).length, reference.file.size)
  assert.equal(operations(value, 'writeBinary').length, 1)
  assert.equal(operations(value, 'rename').length, 1)
  const [[, text, request]] = operations(value, 'setDraft')
  assert.match(text, /工作区图片副本："\/work\/refs\/设计-test-2\.png"/u)
  assert.match(text, /不是聊天附件/u)
  assert.doesNotMatch(text, /data:image|base64|blob:|attachment/u)
  assert.deepEqual(request, { sessionId: 'chat-one', append: true })
  assert.match(result.message, /尚未发送/u)
  for (const call of value.state.calls.filter(([name]) => ['stat', 'mkdir', 'writeBinary', 'rename', 'delete'].includes(name))) {
    assert.equal(call.at(-1).contextKey, 'workspace-one')
  }
  value.dispose()
})

test('duplicate adds do not duplicate files or drafts, and removal never deletes a saved copy', async () => {
  const value = await fixture()
  const reference = await value.import()
  const first = await value.context.onAddToDesign(reference)
  const second = await value.context.onAddToDesign(reference)
  assert.equal(first.path, second.path)
  assert.equal(operations(value, 'setDraft').length, 1)
  value.context.onRemoveReference(reference)
  assert.equal(value.state.files.has(first.path), true)
  assert.equal(operations(value, 'delete').length, 0)
  await assert.rejects(value.context.onAddToDesign(reference), /先选择本机图片/u)
  value.dispose()
})

test('never overwrites an existing destination and handles a rename-time collision', async () => {
  const value = await fixture()
  const reference = await value.import(imageFile('../../bad<script>.png'))
  value.state.files.set('/work/refs/bad-script-test-2.png', Buffer.from('existing'))
  let collided = false
  value.state.hooks.rename = async (_from, to) => {
    if (!collided) {
      collided = true
      value.state.files.set(to, Buffer.from('racing'))
    }
  }
  const result = await value.context.onAddToDesign(reference)
  assert.equal(result.path, '/work/refs/bad-script-test-2-3.png')
  assert.equal(value.state.files.get('/work/refs/bad-script-test-2.png').toString(), 'existing')
  assert.equal(value.state.files.get('/work/refs/bad-script-test-2-2.png').toString(), 'racing')
  value.dispose()
})

test('a failed draft can retry using the already saved copy without rewriting it', async () => {
  const value = await fixture()
  const reference = await value.import()
  value.state.hooks.setDraft = () => { throw new Error('草稿不可用') }
  await assert.rejects(value.context.onAddToDesign(reference), /副本已保存，草稿未填写/u)
  assert.equal(value.state.files.size, 1)
  delete value.state.hooks.setDraft
  await value.context.onAddToDesign(reference)
  assert.equal(operations(value, 'writeBinary').length, 1)
  assert.equal(operations(value, 'setDraft').length, 2)
  value.dispose()
})

test('rejects arbitrary paths, external URLs, and substituted files', async () => {
  const value = await fixture()
  await assert.rejects(value.context.onAddToDesign({ id: 'remote', imageUrl: 'https://example.invalid/image.png' }), /先选择本机图片/u)
  const reference = await value.import()
  await assert.rejects(value.context.onAddToDesign({ ...reference, file: imageFile() }), /先选择本机图片/u)
  assert.equal(operations(value, 'writeBinary').length, 0)
  value.dispose()
})

for (const field of ['workspace', 'contextKey', 'sessionId', 'visible']) {
  test(`scope guard rejects a changed ${field} before any write`, async () => {
    const value = await fixture()
    const reference = await value.import()
    value.state.current[field] = field === 'visible' ? false : 'other'
    await assert.rejects(value.context.onAddToDesign(reference), /工作区或对话已切换/u)
    assert.equal(operations(value, 'writeBinary').length, 0)
    assert.equal(operations(value, 'setDraft').length, 0)
    value.dispose()
  })
}

for (const stage of ['mkdir', 'writeBinary', 'rename']) {
  test(`scope changes during ${stage} stop subsequent writes and never update another draft`, async () => {
    const value = await fixture()
    const reference = await value.import()
    value.state.hooks[stage] = async () => { value.state.current.sessionId = 'other-chat' }
    await assert.rejects(value.context.onAddToDesign(reference), /工作区或对话已切换/u)
    assert.equal(operations(value, 'setDraft').length, 0)
    if (stage === 'mkdir') assert.equal(operations(value, 'writeBinary').length, 0)
    if (stage === 'writeBinary') assert.equal(operations(value, 'rename').length, 0)
    assert.equal(operations(value, 'delete').length, 0)
    value.dispose()
  })
}

for (const stage of ['mkdir', 'writeBinary', 'rename']) {
  test(`unmount during ${stage} stops subsequent operations and late success`, async () => {
    let cleanupCount = 0
    const value = await fixture({ cleanup: () => { cleanupCount += 1 } })
    const reference = await value.import()
    value.state.hooks[stage] = async () => value.dispose()
    await assert.rejects(value.context.onAddToDesign(reference), /面板已关闭/u)
    value.dispose()
    assert.equal(cleanupCount, 1)
    assert.equal(operations(value, 'setDraft').length, 0)
    if (stage === 'mkdir') assert.equal(operations(value, 'writeBinary').length, 0)
    if (stage === 'writeBinary') assert.equal(operations(value, 'rename').length, 0)
  })
}

test('an import completed after unmount is ignored and cannot create a reference', async () => {
  const value = await fixture()
  const file = imageFile()
  let release
  file.arrayBuffer = () => new Promise((resolve) => { release = resolve })
  const pending = value.context.onImportImage(file, {})
  await new Promise((resolve) => setImmediate(resolve))
  value.dispose()
  release(await imageFile().arrayBuffer())
  await assert.rejects(pending, /面板已关闭/u)
  assert.equal(operations(value, 'writeBinary').length, 0)
})

test('unmount and cancellation reject callbacks before reading the file', async () => {
  const value = await fixture()
  const signal = AbortSignal.abort()
  await assert.rejects(value.context.onImportImage(imageFile(), { signal }), /已取消/u)
  value.dispose()
  await assert.rejects(value.context.onImportImage(imageFile()), /面板已关闭/u)
})

test('missing host capabilities preserve local preview but disable add with truthful copy', async () => {
  const value = await fixture({ configure(bridge) { delete bridge.chat.setDraft } })
  assert.equal(value.context.onAddToDesign, undefined)
  assert.match(value.context.designUseHint, /无法保存图片或填写草稿/u)
  assert.ok(await value.import())
  value.dispose()
  const noBridge = await fixture({ context: { aicode: undefined, sessionId: undefined } })
  assert.ok(await noBridge.import())
  assert.equal(noBridge.context.onAddToDesign, undefined)
  noBridge.dispose()
})

test('preexisting arbitrary picker, reference and add callbacks cannot bypass the local-only workflow', async () => {
  const unexpected = () => { throw new Error('不应调用') }
  const value = await fixture({ context: {
    references: [{ id: 'remote', imageUrl: 'https://example.invalid/image.png' }],
    onPickImage: unexpected,
    onAddToDesign: unexpected,
    callbacks: { onPasteImage: unexpected, onAddToDesign: unexpected },
    subscribe: unexpected,
  } })
  assert.deepEqual(value.context.references, [])
  assert.deepEqual(value.context.getReferences(), [])
  assert.deepEqual(value.context.callbacks, {})
  assert.equal(value.context.onPickImage, undefined)
  assert.equal(value.context.subscribe, undefined)
  value.dispose()
})

test('concurrent adds are rejected and a rename failure cleans only its temporary file', async () => {
  const value = await fixture()
  const reference = await value.import()
  let release
  value.state.hooks.mkdir = () => new Promise((resolve) => { release = resolve })
  const pending = value.context.onAddToDesign(reference)
  await new Promise((resolve) => setImmediate(resolve))
  await assert.rejects(value.context.onAddToDesign(reference), /正在加入设计/u)
  release()
  value.state.hooks.rename = () => { throw new Error('重命名失败') }
  await assert.rejects(pending, /重命名失败/u)
  assert.equal(operations(value, 'delete').length, 1)
  assert.equal(value.state.files.size, 0)
  assert.equal(operations(value, 'setDraft').length, 0)
  value.dispose()
})
