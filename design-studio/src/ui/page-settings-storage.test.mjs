import assert from 'node:assert/strict'
import test from 'node:test'
import { webcrypto } from 'node:crypto'

import { canStorePageSettings, createPageSettingsStorage } from './page-settings-storage.mjs'

const PREFIX = 'data://design-studio/page-settings/'
const KIND = 'aicode-design-studio.page-settings'
const MAX_BYTES = 512 * 1024

function createHost(initialScope = { workspace: '/workspace/project', contextKey: 'studio' }) {
  let currentScope = { ...initialScope }
  const files = new Map()
  const calls = []
  const contextCalls = []
  const host = {
    workspace: initialScope.workspace,
    contextKey: initialScope.contextKey,
    files,
    calls,
    contextCalls,
    setScope(next) { currentScope = { ...next } },
    aicode: {
      async context() {
        contextCalls.push({ ...currentScope })
        return { ...currentScope }
      },
      fs: {
        async stat(path, options) {
          calls.push({ method: 'stat', path, options })
          return { exists: files.has(path), ...(files.has(path) ? { size: new TextEncoder().encode(files.get(path)).byteLength } : {}) }
        },
        async read(path, options) {
          calls.push({ method: 'read', path, options })
          if (!files.has(path)) throw Object.assign(new Error('missing'), { code: 'NOT_FOUND' })
          return { content: files.get(path) }
        },
        async mkdir(path, options) {
          calls.push({ method: 'mkdir', path, options })
        },
        async write(path, content, options) {
          calls.push({ method: 'write', path, content, options })
          files.set(path, content)
        },
      },
    },
  }
  return host
}

async function expectedPath(scope) {
  const input = new TextEncoder().encode(JSON.stringify([scope.workspace, scope.contextKey]))
  const bytes = new Uint8Array(await webcrypto.subtle.digest('SHA-256', input))
  let hex = ''
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0')
  return `${PREFIX}${hex}.json`
}

function validContext(overrides = {}) {
  const host = createHost({
    workspace: overrides.workspace ?? '/workspace/project',
    contextKey: overrides.contextKey ?? 'studio',
  })
  return { ...host, ...overrides, aicode: overrides.aicode ?? host.aicode }
}

test('detects required context, filesystem and WebCrypto capabilities', () => {
  const context = validContext()
  assert.equal(canStorePageSettings(context, webcrypto), true)
  assert.equal(canStorePageSettings({ ...context, workspace: 'relative/path' }, webcrypto), false)
  assert.equal(canStorePageSettings({ ...context, contextKey: 'ctx\u0000bad' }, webcrypto), false)
  assert.equal(canStorePageSettings({ ...context, contextKey: 'ctx\u0085bad' }, webcrypto), false)
  assert.equal(canStorePageSettings({ ...context, aicode: { ...context.aicode, context: undefined } }, webcrypto), false)
  assert.equal(canStorePageSettings({ ...context, aicode: { ...context.aicode, fs: { ...context.aicode.fs, read: undefined } } }, webcrypto), false)
  assert.equal(canStorePageSettings(context, {}), false)
})

test('saves only to the data URI SHA-256 path and reads back the scoped envelope', async () => {
  const context = validContext()
  const storage = createPageSettingsStorage(context, { cryptoImpl: webcrypto })
  const settings = { kind: 'app', width: 412, theme: 'dark', safeArea: { enabled: true, top: 24 } }

  const saved = await storage.save(settings)

  assert.equal(saved.path, await expectedPath(context))
  assert.match(saved.path, /^data:\/\/design-studio\/page-settings\/[a-f0-9]{64}\.json$/u)
  assert.deepEqual(saved.settings, settings)
  assert.notEqual(saved.settings, settings)
  assert.equal(context.calls.every(({ path }) => path.startsWith(PREFIX.slice(0, -1))), true)
  assert.deepEqual(context.calls.map(({ method }) => method), ['mkdir', 'write'])
  assert.deepEqual(context.calls[0], {
    method: 'mkdir',
    path: PREFIX.slice(0, -1),
    options: { contextKey: context.contextKey },
  })
  assert.deepEqual(context.calls[1].options, { contextKey: context.contextKey })
  assert.deepEqual(JSON.parse(context.calls[1].content), {
    kind: KIND,
    version: 1,
    scope: { workspace: context.workspace, contextKey: context.contextKey },
    settings,
  })
  assert.deepEqual(await storage.load(), settings)
  assert.equal(context.calls.every(({ path }) => path.startsWith(PREFIX.slice(0, -1))), true)
  assert.deepEqual(context.calls.slice(-2).map(({ method }) => method), ['stat', 'read'])
  assert.equal(context.calls.at(-1).options.contextKey, context.contextKey)
  assert.equal(context.calls.at(-1).options.maxBytes, MAX_BYTES)
})

test('isolates different workspace and contextKey scopes into distinct hashes', async () => {
  const first = validContext({ workspace: '/workspace/one', contextKey: 'ctx-one' })
  const second = validContext({ workspace: '/workspace/one', contextKey: 'ctx-two' })
  const third = validContext({ workspace: '/workspace/two', contextKey: 'ctx-one' })
  const one = await createPageSettingsStorage(first, { cryptoImpl: webcrypto }).save({ value: 1 })
  const two = await createPageSettingsStorage(second, { cryptoImpl: webcrypto }).save({ value: 2 })
  const three = await createPageSettingsStorage(third, { cryptoImpl: webcrypto }).save({ value: 3 })

  assert.equal(new Set([one.path, two.path, three.path]).size, 3)
  assert.deepEqual([one.path, two.path, three.path], await Promise.all([expectedPath(first), expectedPath(second), expectedPath(third)]))
  for (const context of [first, second, third]) {
    assert.equal(context.calls.every(({ path }) => path.startsWith(PREFIX.slice(0, -1))), true)
    assert.equal(context.calls.filter(({ method }) => method === 'write').every(({ options }) => options.contextKey === context.contextKey), true)
    assert.equal(context.calls.filter(({ method }) => method === 'mkdir').every(({ options }) => options.contextKey === context.contextKey), true)
  }
})

test('returns null for a missing stat result but preserves non-NOT_FOUND read errors', async () => {
  const context = validContext()
  const storage = createPageSettingsStorage(context, { cryptoImpl: webcrypto })
  assert.equal(await storage.load(), null)
  assert.deepEqual(context.calls.map(({ method }) => method), ['stat'])

  const readFailure = validContext()
  const readError = Object.assign(new Error('permission denied'), { code: 'EACCES' })
  readFailure.aicode.fs.read = async () => { throw readError }
  readFailure.aicode.fs.stat = async () => ({ exists: true, size: 20 })
  await assert.rejects(createPageSettingsStorage(readFailure, { cryptoImpl: webcrypto }).load(), (error) => error === readError)

  const missingRead = validContext()
  missingRead.aicode.fs.stat = async () => ({ exists: true, size: 1 })
  missingRead.aicode.fs.read = async () => { throw Object.assign(new Error('gone'), { code: 'NOT_FOUND' }) }
  assert.equal(await createPageSettingsStorage(missingRead, { cryptoImpl: webcrypto }).load(), null)
})

test('rejects malformed envelope, unsupported version and mismatched scope', async () => {
  const context = validContext()
  const path = await expectedPath(context)
  const storage = createPageSettingsStorage(context, { cryptoImpl: webcrypto })
  const base = { kind: KIND, version: 1, scope: { workspace: context.workspace, contextKey: context.contextKey }, settings: { width: 390 } }
  context.files.set(path, JSON.stringify({ ...base, kind: 'wrong' }))
  await assert.rejects(storage.load(), /类型或版本/u)
  context.files.set(path, JSON.stringify({ ...base, version: 2 }))
  await assert.rejects(storage.load(), /类型或版本/u)
  context.files.set(path, JSON.stringify({ ...base, scope: { workspace: context.workspace, contextKey: 'other' } }))
  await assert.rejects(storage.load(), /scope 不匹配/u)
  context.files.set(path, JSON.stringify({ ...base, settings: [] }))
  await assert.rejects(storage.load(), /页面设置必须是普通对象/u)
  context.files.set(path, '{')
  await assert.rejects(storage.load(), /不是有效 JSON/u)
})

test('rejects oversized file and save payload using UTF-8 byte counts', async () => {
  const context = validContext()
  const path = await expectedPath(context)
  const storage = createPageSettingsStorage(context, { cryptoImpl: webcrypto })
  context.files.set(path, ' '.repeat(MAX_BYTES + 1))
  await assert.rejects(storage.load(), /512 KiB/u)
  const unreportedSize = validContext()
  const unreportedPath = await expectedPath(unreportedSize)
  unreportedSize.aicode.fs.stat = async () => ({ exists: true })
  unreportedSize.aicode.fs.read = async () => ({ content: '界'.repeat(Math.ceil(MAX_BYTES / 3)) })
  assert.equal(unreportedPath.startsWith(PREFIX), true)
  await assert.rejects(createPageSettingsStorage(unreportedSize, { cryptoImpl: webcrypto }).load(), /512 KiB/u)
  await assert.rejects(storage.save({ text: '界'.repeat(Math.ceil(MAX_BYTES / 3)) }), /512 KiB/u)
})

test('rejects settings with prototypes, cycles, accessors, sparse arrays and non-finite values', async () => {
  const storage = createPageSettingsStorage(validContext(), { cryptoImpl: webcrypto })
  const cyclic = {}
  cyclic.self = cyclic
  const accessor = {}
  Object.defineProperty(accessor, 'value', { enumerable: true, get() { throw new Error('getter ran') } })
  const sparse = Array(1)
  class CustomSettings { constructor() { this.value = true } }

  for (const value of [
    [],
    new CustomSettings(),
    cyclic,
    accessor,
    { value: sparse },
    { value: Number.NaN },
    { value: 1n },
    { value: () => true },
  ]) await assert.rejects(storage.save(value))
})

test('stops before writing if context changes during a pre-write host operation', async () => {
  const context = validContext()
  const originalMkdir = context.aicode.fs.mkdir
  context.aicode.fs.mkdir = async (...args) => {
    await originalMkdir(...args)
    context.setScope({ workspace: '/workspace/elsewhere', contextKey: 'ctx-2' })
  }
  const storage = createPageSettingsStorage(context, { cryptoImpl: webcrypto })

  await assert.rejects(storage.save({ width: 400 }), /当前 workspace 上下文已变化/u)
  assert.equal(context.calls.some(({ method }) => method === 'write'), false)
})

test('reports an executed write if unload or context change is observed afterward', async () => {
  const context = validContext()
  const originalWrite = context.aicode.fs.write
  context.aicode.fs.write = async (...args) => {
    await originalWrite(...args)
    context.setScope({ workspace: '/workspace/elsewhere', contextKey: 'ctx-2' })
  }
  const storage = createPageSettingsStorage(context, { cryptoImpl: webcrypto })

  await assert.rejects(storage.save({ width: 400 }), /保存请求已执行/u)
  assert.equal(context.calls.some(({ method }) => method === 'write'), true)
  assert.equal(context.files.size, 1)

  const unmounted = validContext()
  let active = true
  const originalUnmountWrite = unmounted.aicode.fs.write
  unmounted.aicode.fs.write = async (...args) => {
    await originalUnmountWrite(...args)
    active = false
  }
  await assert.rejects(
    createPageSettingsStorage(unmounted, { isActive: () => active, cryptoImpl: webcrypto }).save({ width: 401 }),
    /保存请求已执行/u,
  )
  assert.equal(unmounted.files.size, 1)
})

test('rejects inactive operations before issuing any host filesystem call', async () => {
  const context = validContext()
  const storage = createPageSettingsStorage(context, { isActive: () => false, cryptoImpl: webcrypto })
  await assert.rejects(storage.load(), /已卸载/u)
  assert.equal(context.calls.length, 0)
})

test('propagates filesystem failures without treating them as empty data', async () => {
  const context = validContext()
  const mkdirError = new Error('mkdir failed')
  context.aicode.fs.mkdir = async () => { throw mkdirError }
  await assert.rejects(createPageSettingsStorage(context, { cryptoImpl: webcrypto }).save({ width: 390 }), (error) => error === mkdirError)

  const statError = Object.assign(new Error('stat denied'), { code: 'EACCES' })
  const failedLoad = validContext()
  failedLoad.aicode.fs.stat = async () => { throw statError }
  await assert.rejects(createPageSettingsStorage(failedLoad, { cryptoImpl: webcrypto }).load(), (error) => error === statError)
})
