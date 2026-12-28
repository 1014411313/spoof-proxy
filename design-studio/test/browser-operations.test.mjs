import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, webcrypto } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createOperations } from '../src/browser/operations.mjs'
import { createExportWriter } from '../src/ui/panels.mjs'
import { createPageSettingsStorage } from '../src/ui/page-settings-storage.mjs'
import { createVersionHistoryStorage } from '../src/ui/history-panel-loader.mjs'
import { createPageNotesStorage } from '../src/features/page-notes/index.mjs'

const workspace = '/workspace/design'
const contextKey = 'scope-1'
const sessionId = 'session-1'
const scope = { workspace, contextKey }
const context = { ...scope, sessionId }
const privateRoot = 'data://design-studio'
const image = Buffer.from('89504e470d0a1a0a0001020304', 'hex')
const exportTarget = `${workspace}/design.html`
const exportTemp = `${exportTarget}.aicode-tmp-abc`
const html = '<h1>页面</h1>'

function fixture(options = {}) {
  const dirs = new Set([workspace, `${workspace}/refs`])
  const files = new Map([[`${workspace}/index.html`, Buffer.from(html)], [`${workspace}/logo.png`, image]])
  const links = new Set()
  const calls = []
  const state = { current: true, dirs, files, calls, links }
  const dispatch = createOperations({
    context: options.context ?? context,
    resolvePath: options.resolvePath ?? ((input) => {
      if (input.split('/').some((part) => part.startsWith('.') && part !== '.')) throw new Error('拒绝隐藏路径。')
      return resolve(workspace, input)
    }),
    assertCurrent: () => state.current,
    invoke: () => assert.fail('不得转发 invoke'),
    async hostCall(method, args) {
      calls.push({ method, args })
      const override = await state.override?.(method, args)
      if (override !== undefined) return override
      const { path } = args
      const bytes = files.get(path)
      switch (method) {
        case 'host.fs.stat': return { exists: dirs.has(path) || files.has(path), isDir: dirs.has(path), size: bytes?.length ?? 0, isSymlink: links.has(path) }
        case 'host.fs.list': return { entries: [{ name: 'index.html', isDir: false, size: Buffer.byteLength(html) }] }
        case 'host.fs.read': return { content: bytes.toString(), size: bytes.length }
        case 'host.fs.readBinary': return { base64: bytes.toString('base64'), size: bytes.length }
        case 'host.fs.mkdir':
          if (path.startsWith(`${privateRoot}/`)) dirs.add(privateRoot)
          dirs.add(path)
          return { ok: true }
        case 'host.fs.write':
        case 'host.fs.writeBinary':
          files.set(path, method === 'host.fs.write' ? Buffer.from(args.content) : Buffer.from(args.base64, 'base64'))
          return { ok: true }
        case 'host.fs.rename':
          if (files.has(args.to)) throw Object.assign(new Error('冲突'), { code: 'FILE_EXISTS' })
          files.set(args.to, files.get(args.from))
          files.delete(args.from)
          return { ok: true }
        case 'host.fs.delete': files.delete(path); return { ok: true }
        case 'host.chat.createSession': return { session: { id: 'created', internal: 'private' } }
        case 'host.chat.getSession': return { session: { id: args.sessionId, title: '新建设计', internal: 'private' } }
        case 'host.chat.listApprovals': return { tool: null, question: null, plan: null }
        case 'host.chat.getRunState': return { sessionId: args.sessionId, run: { running: true, status: 'running', privateField: true } }
        case 'host.chat.listMessages': return { sessionId: args.sessionId, messages: [{ role: 'user', content: '你好', id: 'secret', timestamp: 1 }, { role: 'assistant', content: '好的', extra: 'private' }], hasMore: false }
        case 'host.chat.sendMessage':
        case 'host.chat.openSession':
        case 'host.chat.setDraft': return { sessionId: args.sessionId, accepted: true }
        case 'host.clipboard.write':
        case 'host.share.text': return { ok: true }
        default: assert.fail(`意外的宿主方法：${method}`)
      }
    },
  })
  state.dispatch = dispatch
  return state
}

function holdHost(state, expected) {
  let notify, resume
  const started = new Promise(resolve => { notify = resolve })
  const paused = new Promise(resolve => { resume = resolve })
  state.override = (method, args) => {
    if (method !== expected) return
    state.override = undefined
    notify(args)
    return paused
  }
  return { started, resume }
}

function storageContext(dispatch) {
  const fs = {}
  for (const name of ['stat', 'read', 'mkdir']) fs[name] = (path, options) => dispatch(`fs.${name}`, { path, ...options })
  fs.write = (path, content, options) => dispatch('fs.write', { path, content, ...options })
  return { ...context, aicode: { context: async () => context, fs }, getCurrentPreviewSource: () => ({ url: `${workspace}/index.html` }) }
}

function privatePath(kind, page) {
  const fields = page ? [workspace, contextKey, page] : [workspace, contextKey]
  const hash = createHash('sha256').update(JSON.stringify(fields)).digest('hex')
  return `${privateRoot}/${kind}/${hash}.json`
}

test('仅允许面板操作与结构化参数，拒绝宿主透传或额外字段', async () => {
  const { dispatch, calls } = fixture()
  for (const method of ['host.bash', 'bash', 'fs.copy', 'fs.append', 'chat.stop', 'chat.resolveToolApproval', 'invoke',
    'ui.studio.preview', 'tools.find_components', 'clipboard.read', 'constructor', '__proto__', 'toString', null]) {
    await assert.rejects(dispatch(method, {}), /未授权/)
  }
  for (const args of [null, [], 'index.html', { path: 'index.html', extra: true }, Object.create({ path: 'index.html' }),
    { get path() { assert.fail('不得执行 getter') } }, { path: 'index.html', [Symbol('extra')]: true }, JSON.parse('{"path":"index.html","__proto__":{}}')]) {
    await assert.rejects(dispatch('fs.stat', args), /对象|未授权/)
  }
  assert.deepEqual(calls, [])
})

test('路径保护器与独立工作区边界均生效，错误上下文不得触达宿主', async () => {
  const { dispatch, calls } = fixture()
  for (const path of ['../outside', '/workspace/design2/x.html', '.env', 'refs/.git/config', 'id_rsa', '/etc/hosts', '~/.ssh/id_rsa',
    'a\\b', 'x\0y', 'a/%2e%2e/x.html', 'file:///index.html', 'd:\\x', 'data://private/file.json', 'data://design-studio/page-notes/abc.json']) {
    await assert.rejects(dispatch('fs.stat', { path }))
  }
  await assert.rejects(dispatch('fs.read', { path: 'index.html', contextKey: 'other' }), /contextKey/)
  const outside = fixture({ resolvePath: () => '/workspace/design2/index.html' })
  await assert.rejects(outside.dispatch('fs.read', { path: 'index.html' }), /工作区/)
  assert.deepEqual(calls, [])
  assert.deepEqual(outside.calls, [])
})

test('工作区根目录可 stat/list，过滤隐藏条目、链接、非安全名称与伪造字段', async () => {
  const state = fixture()
  state.override = (method) => method === 'host.fs.list' ? { entries: [
    { name: 'index.html', size: 0, isDir: false, extra: true }, { name: '空目录', isDir: true },
    { name: '.env', isDir: false }, { name: 'dir/file', isDir: false }, { name: '..', isDir: true },
    { name: 'id_rsa', isDir: false }, { name: 'dir', isDir: true, isSymlink: true }, { name: 'bad', size: -1, isDir: false }, null,
  ] } : undefined
  assert.equal((await state.dispatch('fs.stat', { path: workspace })).isDir, true)
  assert.deepEqual(await state.dispatch('fs.list', { path: '.', contextKey }), { entries: [
    { name: 'index.html', size: 0, isDir: false }, { name: '空目录', isDir: true },
  ] })
  assert.deepEqual(state.calls.at(-1), { method: 'host.fs.list', args: { path: workspace } })
  state.override = (method) => method === 'host.fs.list' ? { entries: Array(501).fill(null) } : undefined
  await assert.rejects(state.dispatch('fs.list', { path: workspace }), /列表/)
})

test('逐段拒绝父目录和文件符号链接，不能越过缺失父目录读写', async () => {
  const state = fixture()
  state.links.add(`${workspace}/refs`)
  state.links.add(`${workspace}/index.html`)
  await assert.rejects(state.dispatch('fs.read', { path: 'index.html' }), /符号链接/)
  await assert.rejects(state.dispatch('fs.stat', { path: 'refs/logo.png' }), /符号链接/)
  await assert.rejects(state.dispatch('fs.mkdir', { path: 'refs/subdir' }), /符号链接/)
  await assert.rejects(state.dispatch('fs.write', { path: 'refs/design.html.aicode-tmp-x', content: html }), /符号链接/)
  assert.equal((await state.dispatch('fs.stat', { path: 'exports/subdir/file.html' })).exists, false)
  await assert.rejects(state.dispatch('fs.read', { path: 'exports/subdir/file.html' }), /父目录/)
  assert.ok(state.calls.every(({ method }) => method === 'host.fs.stat'))
})

test('官方 stat 省略 isSymlink 时只用固定只读检查，真实工作区根与引号文件名均可验证', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/u, '')
  const commands = []
  const operation = createOperations({
    context: { workspace: root, contextKey }, resolvePath: (path) => resolve(root, path), assertCurrent: () => {},
    async hostCall(method, args) {
      if (method === 'host.fs.stat') {
        const info = await stat(args.path).catch((error) => { if (error.code !== 'ENOENT') throw error })
        return info ? { exists: true, isDir: info.isDirectory(), size: info.size } : { exists: false }
      }
      if (method === 'host.fs.list') return { entries: [] }
      assert.equal(method, 'host.bash')
      assert.equal(args.timeout, 5)
      commands.push(args.command)
      const output = execFileSync('sh', ['-c', args.command], { cwd: root, encoding: 'utf8' })
      return { exitCode: 0, output, truncated: false }
    },
  })
  assert.deepEqual(await operation('fs.list', { path: root }), { entries: [] })
  const info = await operation('fs.stat', { path: 'src/browser/operations.mjs' })
  assert.equal(info.isSymlink, false)
  assert.equal(info.exists, true)
  assert.equal((await operation('fs.stat', { path: "doesn't exist $HOME.html" })).exists, false)
  assert.equal(commands.length, 3)
})

test('宿主 bash 工作区挂载失败时以宿主逐级 fs.stat 完成路径核验，其它 bash 异常仍拒绝', async t => {
  const temp = await mkdtemp(resolve(tmpdir(), 'studio-host-stat-fallback-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const root = resolve(temp, '工作区')
  await mkdir(root)
  const page = resolve(root, 'index.html')
  const content = '<main>记账首页</main>'
  await writeFile(page, content)
  let bashCalls = 0
  let failure = { exitCode: 93, output: `tawcroot: bind add failed for ${root} -> ${root}\n`, truncated: false }
  const operation = createOperations({
    context: { workspace: root, contextKey }, resolvePath: path => resolve(root, path), assertCurrent: () => {},
    async hostCall(method, args) {
      if (method === 'host.fs.stat') {
        const info = await stat(args.path).catch(error => { if (error.code !== 'ENOENT') throw error })
        return info ? { exists: true, isDir: info.isDirectory(), size: info.size } : { exists: false }
      }
      if (method === 'host.fs.list') return { entries: [] }
      assert.equal(method, 'host.bash')
      bashCalls += 1
      return failure
    },
  })
  assert.deepEqual(await operation('fs.stat', { path: 'index.html' }), {
    exists: true, isDir: false, size: Buffer.byteLength(content), isSymlink: false,
  })
  assert.equal((await operation('fs.stat', { path: 'missing.html' })).exists, false)
  failure = { exitCode: 1, output: 'permission denied\n', truncated: false }
  await assert.rejects(operation('fs.stat', { path: 'index.html' }), { code: 'FS_PATH_UNVERIFIED' })
  assert.ok(bashCalls >= 3)
})

test('宿主 shell 起始目录不同，实际 sh 仍核验工作区、带引号子目录、文件类型及每一级链接', async t => {
  const temp = await mkdtemp(resolve(tmpdir(), 'studio-tree-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const root = resolve(temp, "设计's $HOME")
  const child = "画板 $(pwd)'s"
  await mkdir(resolve(root, child), { recursive: true })
  await writeFile(resolve(root, child, 'page.html'), 'hello')
  await symlink(root, resolve(temp, 'alias'))
  await symlink(child, resolve(root, 'alias'))
  await symlink(resolve(root, 'missing'), resolve(root, 'dangling'))
  let listed = 0
  let wrongType = false
  function dispatcher(base) {
    return createOperations({
      context: { workspace: base, contextKey }, resolvePath: path => resolve(base, path), assertCurrent: () => true,
      async hostCall(method, args) {
        if (method === 'host.fs.stat') {
          const info = await stat(args.path).catch(error => { if (error.code !== 'ENOENT') throw error })
          return info ? { exists: true, isDir: info.isDirectory() || wrongType, size: info.size } : { exists: false }
        }
        if (method === 'host.fs.list') { listed++; return { entries: [] } }
        assert.equal(method, 'host.bash')
        const output = execFileSync('sh', ['-c', args.command], { cwd: temp, encoding: 'utf8' })
        return { exitCode: 0, output, truncated: false }
      },
    })
  }
  const dispatch = dispatcher(root)
  for (const path of [root, child]) assert.deepEqual(await dispatch('fs.list', { path }), { entries: [] })
  const file = `${child}/page.html`
  assert.equal((await dispatch('fs.stat', { path: file })).isSymlink, false)
  assert.equal((await dispatch('fs.stat', { path: `${child}/missing` })).exists, false)
  for (const path of ['alias', 'alias/page.html', 'dangling']) {
    await assert.rejects(dispatch('fs.stat', { path }), { code: 'FS_PATH_UNVERIFIED' })
  }
  await assert.rejects(dispatcher(resolve(temp, 'alias'))('fs.list', { path: '.' }), { code: 'FS_PATH_UNVERIFIED' })
  wrongType = true
  await assert.rejects(dispatch('fs.list', { path: file }), { code: 'FS_PATH_UNVERIFIED' })
  assert.equal(listed, 2)
})

test('文件树区分宿主调用、格式、路径安全、目录类型、数量及上下文错误，不携带宿主原文', async () => {
  const raw = new Error('host.bash /private/work/raw-output')
  for (const [stage, value, code] of [
    ['stat', raw, 'FS_STAT_FAILED'],
    ['stat', { ok: false, error: raw.message }, 'FS_STAT_FAILED'],
    ['stat', Object.assign(new Error(raw.message), { code: 'SYMLINK_UNCONFIRMED' }), 'FS_PATH_UNVERIFIED'],
    ['stat', { error: { code: 'SYMLINK_UNCONFIRMED', message: raw.message } }, 'FS_PATH_UNVERIFIED'],
    ['stat', { exists: true }, 'FS_STAT_INVALID'],
    ['stat', { exists: true, isDir: false, size: -1 }, 'FS_STAT_INVALID'],
    ['stat', { exists: false }, 'FS_NOT_FOUND'],
    ['stat', { exists: true, isDir: false, size: 0 }, 'FS_NOT_DIRECTORY'],
    ['stat', { exists: true, isDir: true, isSymlink: true }, 'FS_PATH_UNVERIFIED'],
    ['stat', { exists: true, isDir: true, contextKey: 'changed' }, 'FS_CONTEXT_CHANGED'],
    ['list', raw, 'FS_LIST_FAILED'],
    ['list', { success: false, entries: [] }, 'FS_LIST_FAILED'],
    ['list', { status: 'error', entries: [] }, 'FS_LIST_FAILED'],
    ['list', { entries: {} }, 'FS_LIST_INVALID'],
    ['list', { entries: [], truncated: true }, 'FS_LIST_TOO_LARGE'],
    ['list', { entries: Array(501) }, 'FS_LIST_TOO_LARGE'],
  ]) {
    const state = fixture()
    state.override = method => {
      if (method !== `host.fs.${stage}`) return
      if (value instanceof Error) throw value
      return value
    }
    await assert.rejects(state.dispatch('fs.list', { path: workspace }), error => {
      assert.equal(error.code, code)
      assert.doesNotMatch(error.message, /host\.bash|private|raw-output/)
      return true
    })
    if (stage === 'stat') assert.deepEqual(state.calls.map(item => item.method), ['host.fs.stat'])
  }
  const state = fixture()
  const { started, resume } = holdHost(state, 'host.fs.list')
  const pending = state.dispatch('fs.list', { path: workspace })
  await started
  state.current = false
  resume({ entries: [] })
  await assert.rejects(pending, { code: 'FS_CONTEXT_CHANGED' })
})

test('只读证明不完整、截断、报错或指向其他路径时拒绝继续', async () => {
  for (const proof of [{ exitCode: 0, output: 'other', truncated: false }, { exitCode: 0, output: '', truncated: true }, { exitCode: 1 }, {}]) {
    const state = fixture()
    state.override = (method) => method === 'host.fs.stat' ? { exists: true, isDir: true, size: 0 } : proof
    await assert.rejects(state.dispatch('fs.list', { path: workspace }), { code: 'FS_PATH_UNVERIFIED' })
    assert.deepEqual(state.calls.map((item) => item.method), ['host.fs.stat', 'host.bash'])
  }
})

test('限制文本、二进制读取类型和字节上限，校验 UTF-8 实际大小与规范 Base64', async () => {
  const state = fixture()
  const bytes = Buffer.byteLength(html)
  assert.deepEqual(await state.dispatch('fs.read', { path: 'index.html', maxBytes: bytes, encoding: 'utf8', contextKey }), { content: html, size: bytes })
  assert.deepEqual(state.calls.at(-1), { method: 'host.fs.read', args: { path: `${workspace}/index.html` } })
  assert.deepEqual(await state.dispatch('fs.readBinary', { path: 'logo.png', maxBytes: image.length }), { base64: image.toString('base64'), size: image.length })
  for (const maxBytes of [image.length - 1, -1, NaN, null, 512 * 1024 + 1, 0.5]) await assert.rejects(state.dispatch('fs.readBinary', { path: 'logo.png', maxBytes }))
  for (const path of ['private.json', 'config.yaml', 'archive.zip', 'logo.png']) await assert.rejects(state.dispatch('fs.read', { path }), /读取/)
  await assert.rejects(state.dispatch('fs.read', { path: 'index.html', maxBytes: bytes - 1 }), /限制/)
  await assert.rejects(state.dispatch('fs.read', { path: 'index.html', encoding: 'hex' }), /utf8/)
  state.override = (method) => method === 'host.fs.read' ? { content: html, size: 1 } : method === 'host.fs.readBinary' ? { base64: 'AB==' } : undefined
  await assert.rejects(state.dispatch('fs.read', { path: 'index.html' }), /大小/)
  await assert.rejects(state.dispatch('fs.readBinary', { path: 'logo.png' }), /Base64/)
})

test('只接收本次导出临时文件，禁止直接覆盖、任意重命名和删除源码', async () => {
  const { dispatch, calls, files } = fixture()
  for (const path of ['index.html', 'new.html', 'script.js.aicode-tmp-abc', 'index.html.aicode-tmp-', 'other.tmp']) {
    await assert.rejects(dispatch('fs.write', { path, content: html }), /临时文件/)
  }
  await assert.rejects(dispatch('fs.rename', { from: 'index.html', to: 'x.html' }), /临时文件/)
  await assert.rejects(dispatch('fs.delete', { path: 'index.html' }), /临时文件/)
  assert.equal(calls.length, 0)
  const receipt = await dispatch('fs.write', { path: exportTemp, content: html, contextKey })
  const physical = calls.at(-1).args.path
  assert.deepEqual(receipt, { ok: true, temporaryBasename: physical.split('/').at(-1) })
  assert.notEqual(physical, exportTemp)
  assert.equal((await dispatch('fs.stat', { path: exportTemp })).size, Buffer.byteLength(html))
  await assert.rejects(dispatch('fs.rename', { from: exportTemp, to: 'other.html' }), /不匹配/)
  await assert.rejects(dispatch('fs.delete', { path: physical }), /临时文件/)
  await dispatch('fs.rename', { from: exportTemp, to: exportTarget, contextKey })
  assert.equal(files.get(exportTarget).toString(), html)
  assert.equal(files.has(physical), false)
  await assert.rejects(dispatch('fs.delete', { path: exportTarget }), /临时文件/)
  await assert.rejects(dispatch('fs.delete', { path: exportTemp }), /临时文件/)
})

test('临时文件冲突保留清理能力、禁止重复领取，失败写入不取得所有权', async () => {
  const state = fixture()
  const { dispatch, files } = state
  const first = dispatch('fs.write', { path: exportTemp, content: html })
  await assert.rejects(dispatch('fs.write', { path: exportTemp, content: html }), /尚未完成|已存在/)
  await first
  files.set(exportTarget, Buffer.from('existing'))
  await assert.rejects(dispatch('fs.rename', { from: exportTemp, to: exportTarget }), { code: 'FILE_EXISTS' })
  assert.equal(files.get(exportTarget).toString(), 'existing')
  await dispatch('fs.delete', { path: exportTemp })
  await assert.rejects(dispatch('fs.delete', { path: exportTemp }), /临时文件/)
  state.override = (method) => method === 'host.fs.write' ? { denied: true } : undefined
  await assert.rejects(dispatch('fs.write', { path: exportTemp, content: html }), /未确认/)
  await assert.rejects(dispatch('fs.delete', { path: exportTemp }), /临时文件/)
})

test('并发申请也不突破 64 个临时文件上限，回收后可继续分配', async () => {
  const { dispatch, calls } = fixture()
  const write = (index) => dispatch('fs.write', { path: `${exportTemp}-${index}`, content: html })
  await write(0)
  const results = await Promise.allSettled(Array.from({ length: 64 }, (_, index) => write(index + 1)))
  assert.equal(results.filter(({ status }) => status === 'rejected').length, 1)
  assert.equal(calls.filter(({ method }) => method === 'host.fs.write').length, 64)
  await assert.rejects(write(65), /数量/)
  await dispatch('fs.delete', { path: `${exportTemp}-0` })
  await write(66)
})

test('参考图临时路径遵循隐藏段保护，只能在 refs 内按原始图片格式落盘', async () => {
  const { dispatch, files } = fixture()
  const from = `${workspace}/refs/.aicode-reference-test-1.tmp`
  const base64 = image.toString('base64')
  assert.equal((await dispatch('fs.stat', { path: from })).exists, false)
  await dispatch('fs.writeBinary', { path: from, base64 })
  await assert.rejects(dispatch('fs.delete', { path: 'refs/aicode-reference-test-1.tmp' }), /临时文件/)
  for (const to of ['logo.png', 'refs/nested/test.png', 'refs/test.js', 'refs/test.jpg']) await assert.rejects(dispatch('fs.rename', { from, to }), /不匹配/)
  await dispatch('fs.rename', { from, to: 'refs/test.png' })
  assert.deepEqual(files.get(`${workspace}/refs/test.png`), image)
  await assert.rejects(dispatch('fs.writeBinary', { path: from, base64: 'YQ==' }), /参考图/)
  await assert.rejects(dispatch('fs.writeBinary', { path: `${workspace}/other/.aicode-reference-test.tmp`, base64 }))
})

test('二进制导出只放行指定类型及不超过 1 MiB 的规范 Base64', async () => {
  const { dispatch } = fixture()
  for (const extension of ['pdf', 'pptx', 'png', 'zip']) {
    const to = `design.${extension}`
    const from = `${to}.aicode-tmp-xyz`
    await dispatch('fs.writeBinary', { path: from, base64: image.toString('base64') })
    await dispatch('fs.rename', { from, to })
  }
  for (const base64 of ['A=', 'AB==', '\nAA=', '', Buffer.alloc(1024 * 1024 + 1).toString('base64')]) {
    await assert.rejects(dispatch('fs.writeBinary', { path: 'out.zip.aicode-tmp-test', base64 }))
  }
  await assert.rejects(dispatch('fs.writeBinary', { path: exportTemp, base64: image.toString('base64') }))
  await assert.rejects(dispatch('fs.write', { path: exportTemp, content: '字'.repeat(200000) }), /字节/)
})

test('关闭立即封停并幂等，仅回收本实例未提交的文本、二进制和参考图物理文件', async () => {
  const state = fixture()
  const { dispatch, calls, files } = state
  await dispatch('fs.write', { path: exportTemp, content: html })
  const renamed = calls.at(-1).args.path
  await dispatch('fs.rename', { from: exportTemp, to: exportTarget })
  files.set(renamed, Buffer.from(html))
  await dispatch('fs.write', { path: exportTemp, content: html })
  files.set(exportTemp, Buffer.from(html))
  const base64 = image.toString('base64')
  await dispatch('fs.writeBinary', { path: 'out.zip.aicode-tmp-abc', base64 })
  await dispatch('fs.writeBinary', { path: 'refs/.aicode-reference-a.tmp', base64 })
  const owned = calls.filter(({ method }) => method.startsWith('host.fs.write')).slice(1).map(({ args }) => args.path)
  assert.equal(owned.length, 3)
  for (const path of owned) assert.match(path, /\/aicode-temp-[a-f0-9-]{36}\.tmp$/u)
  const before = calls.length
  const closing = dispatch.close()
  assert.equal(dispatch.close(), closing)
  state.current = false
  await assert.rejects(dispatch('fs.write', { path: `${exportTemp}-x`, content: html }), /关闭/)
  await assert.rejects(dispatch('chat.getSession', { sessionId }), /关闭/)
  await closing
  assert.equal(dispatch.close(), closing)
  const cleanup = calls.slice(before)
  assert.ok(cleanup.every(({ method, args }) => ['host.fs.stat', 'host.fs.readBinary', 'host.fs.delete'].includes(method) && args.contextKey === contextKey))
  for (const name of ['host.fs.delete', 'host.fs.readBinary']) {
    assert.deepEqual(cleanup.filter(({ method }) => method === name).map(({ args }) => args.path), owned)
  }
  for (const path of owned) assert.equal(files.has(path), false)
  for (const path of [renamed, exportTarget, exportTemp, `${workspace}/index.html`]) assert.equal(files.get(path).toString(), html)
})

test('关闭时跳过同长替换、目录、链接、身份变化、无法完整回读的文件，单次回收失败不阻塞其他文件', async () => {
  const state = fixture()
  const { dispatch, calls, files, links, dirs } = state
  const ino = 1
  const normal = { exists: true, isDir: false, isFile: true, isSymlink: false, size: Buffer.byteLength(html) }
  state.override = (method, { path }) => method === 'host.fs.stat' && files.has(path) ? { ...normal, ino } : undefined
  const owned = {}
  for (const id of ['content', 'directory', 'link', 'parent', 'identity', 'unknown', 'truncated', 'missing', 'raced', 'denied', 'safe']) {
    const path = `${id === 'parent' ? 'refs/' : ''}${id}.html.aicode-tmp-test`
    await dispatch('fs.write', { path, content: html })
    owned[id] = calls.at(-1).args.path
  }
  files.set(owned.content, Buffer.alloc(Buffer.byteLength(html), 97))
  links.add(owned.link)
  links.add(`${workspace}/refs`)
  dirs.add(owned.directory)
  state.override = (method, { path }) => {
    if (method === 'host.fs.stat' && files.has(path) && !links.has(path) && !dirs.has(path)) {
      if (path === owned.unknown) return { ...normal, isFile: null, ino }
      return { ...normal, ino: path === owned.identity ? ino + 1 : ino }
    }
    if (method === 'host.fs.readBinary') {
      const base64 = Buffer.from(html).toString('base64')
      if (path === owned.truncated) return { base64, size: normal.size, truncated: true }
      if (path === owned.missing) return { base64 }
      if (path === owned.raced) links.add(path)
    }
    if (method === 'host.fs.delete' && path === owned.denied) throw new Error('拒绝删除')
  }
  await assert.rejects(dispatch('fs.delete', { path: 'content.html.aicode-tmp-test' }), /变化/)
  await dispatch.close()
  const deletes = calls.filter(({ method }) => method === 'host.fs.delete').map(({ args }) => args.path)
  assert.deepEqual(deletes, [owned.denied, owned.safe])
  for (const [id, path] of Object.entries(owned)) assert.equal(files.has(path), id !== 'safe', id)
})

test('超过 512 KiB 回读上限的二进制临时文件保留，1 MiB 仍可正常提交', async () => {
  const { dispatch, calls, files } = fixture()
  const base64 = Buffer.alloc(1024 * 1024, 5).toString('base64')
  await dispatch('fs.writeBinary', { path: 'out.zip.aicode-tmp-a', base64 })
  await dispatch('fs.rename', { from: 'out.zip.aicode-tmp-a', to: 'out.zip' })
  await dispatch('fs.writeBinary', { path: 'other.zip.aicode-tmp-b', base64 })
  const physical = calls.at(-1).args.path
  await dispatch.close()
  assert.equal(files.get(`${workspace}/out.zip`).length, 1024 * 1024)
  assert.equal(files.get(physical).length, 1024 * 1024)
  assert.ok(!calls.some(({ method }) => method === 'host.fs.readBinary' || method === 'host.fs.delete'))
})

test('浏览器导出改名失败：512 KiB 可核验清理，超一字节时只提示实际保留的同目录文件', async () => {
  const state = fixture()
  const { calls, dispatch, files } = state
  const panel = storageContext(dispatch)
  panel.aicode.browser = { request() {} }
  const aliases = []
  let receipt
  Object.assign(panel.aicode.fs, {
    async writeBinary(path, base64, options) {
      aliases.push(path)
      receipt = await dispatch('fs.writeBinary', { path, base64, ...options })
      return receipt
    },
    rename(from, to, options) { aliases.push(from); return dispatch('fs.rename', { from, to, ...options }) },
    delete(path, options) { aliases.push(path); return dispatch('fs.delete', { path, ...options }) },
  })
  const writer = createExportWriter(panel)
  const outputPath = 'exports/交付.zip'
  const save = size => writer.save({ format: 'ZIP', outputPath, result: { content: new Uint8Array(size) } })
  state.override = (method, { path, base64 }) => {
    if (method === 'host.fs.writeBinary') {
      files.set(path, Buffer.from(base64, 'base64'))
      return { ok: true, path: '/other/file', temporaryBasename: 'ignored.tmp', internal: 'private' }
    }
    if (method === 'host.fs.rename') return { ok: false, error: 'internal rename failure' }
  }
  const limit = 512 * 1024
  await assert.rejects(save(limit), /宿主未确认操作成功/u)
  const removed = calls.find(({ method }) => method === 'host.fs.writeBinary').args.path
  assert.equal(files.has(removed), false)
  await assert.rejects(save(limit + 1), error => {
    const physical = calls.findLast(({ method }) => method === 'host.fs.writeBinary').args.path
    assert.match(physical, /^\/workspace\/design\/exports\/aicode-temp-[a-f0-9-]{36}\.tmp$/u)
    assert.deepEqual(receipt, { ok: true, temporaryBasename: physical.split('/').at(-1) })
    assert.equal(error.message, `导出失败，临时文件可能残留：${physical}`)
    return true
  })
  const retained = `${workspace}/exports/${receipt.temporaryBasename}`
  assert.match(aliases[3], /交付\.zip\.aicode-tmp-/u)
  assert.deepEqual(aliases.slice(3), [aliases[3], aliases[3], aliases[3]])
  assert.equal(files.has(`${workspace}/${outputPath}`), false)
  state.override = undefined
  assert.equal((await save(limit + 1)).path, `${workspace}/${outputPath}`)
  await dispatch.close()
  assert.equal(files.get(retained).length, limit + 1)
  assert.deepEqual(calls.filter(({ method }) => ['host.fs.readBinary', 'host.fs.delete'].includes(method)).map(({ args }) => args.path), [removed, removed])
})

test('关闭等待在途写入，迟到的成功回复取得所有权，失败或未确认的回复不得删除', async () => {
  for (const accepted of [true, false]) {
    const state = fixture()
    const { dispatch, calls, files } = state
    const { started, resume } = holdHost(state, 'host.fs.write')
    const writing = dispatch('fs.write', { path: exportTemp, content: html })
    const { path } = await started
    const closing = dispatch.close()
    await assert.rejects(dispatch('fs.stat', { path: exportTemp }), /关闭/)
    files.set(path, Buffer.from(html))
    resume({ ok: accepted })
    await assert.rejects(writing, /关闭|未确认/)
    await closing
    assert.equal(files.has(path), !accepted)
    assert.equal(calls.filter(({ method }) => method === 'host.fs.delete').length, accepted ? 1 : 0)
  }
})

test('关闭期间 rename 成功或手动删除成功后放弃原路径，rename 失败仍可回收', async () => {
  for (const method of ['host.fs.rename', 'host.fs.delete', 'rename-fails']) {
    const state = fixture()
    const { dispatch, calls, files } = state
    await dispatch('fs.write', { path: exportTemp, content: html })
    const physical = calls.at(-1).args.path
    const failed = method === 'rename-fails'
    const { started, resume } = holdHost(state, failed ? 'host.fs.rename' : method)
    const finishing = method === 'host.fs.delete' ? dispatch('fs.delete', { path: exportTemp }) : dispatch('fs.rename', { from: exportTemp, to: exportTarget })
    await started
    const before = calls.length
    const closing = dispatch.close()
    if (method === 'host.fs.rename') files.set(exportTarget, files.get(physical))
    if (!failed) files.set(physical, Buffer.from(html))
    resume({ ok: !failed })
    await assert.rejects(finishing, /关闭|未确认/)
    await closing
    assert.equal(files.has(physical), !failed)
    assert.equal(files.has(exportTarget), method === 'host.fs.rename')
    if (!failed) assert.deepEqual(calls.slice(before), [])
  }
})

test('换区标记可在关闭前或清理中补发，阻断一切后续宿主请求', async () => {
  for (const phase of ['before', 'during', 'changed-key', 'changed-workspace']) {
    const captured = { ...context }
    const state = fixture({ context: captured })
    const { dispatch, calls, files } = state
    await dispatch('fs.write', { path: exportTemp, content: html })
    const physical = calls.at(-1).args.path
    if (phase === 'changed-key') captured.contextKey = 'other'
    if (phase === 'changed-workspace') captured.workspace = '/other'
    const gate = phase === 'during' ? holdHost(state, 'host.fs.readBinary') : null
    const closing = dispatch.close({ contextChanged: phase === 'before' })
    if (gate) await gate.started
    const count = calls.length
    if (gate) {
      assert.equal(dispatch.close({ contextChanged: true }), closing)
      gate.resume()
    }
    await closing
    assert.equal(dispatch.close(), closing)
    assert.equal(calls.length, count, phase)
    assert.equal(files.has(physical), true)
  }
})

test('宿主回传不同工作区即终止清理，不继续访问其他物理文件', async () => {
  const state = fixture()
  await state.dispatch('fs.write', { path: exportTemp, content: html })
  await state.dispatch('fs.write', { path: `${exportTemp}2`, content: html })
  const before = state.calls.length
  state.override = () => ({ exists: true, isDir: true, isSymlink: false, contextKey: 'foreign' })
  await state.dispatch.close()
  assert.deepEqual(state.calls.slice(before), [{ method: 'host.fs.stat', args: { path: workspace, contextKey } }])
})

test('宿主省略链接字段时重用固定只读证明，二次证明失败不删除', async () => {
  for (const valid of [true, false]) {
    const state = fixture()
    const { dispatch, calls, files } = state
    await dispatch('fs.write', { path: exportTemp, content: html })
    const physical = calls.at(-1).args.path
    let proofs = 0
    state.override = (method, { path }) => {
      if (method === 'host.fs.stat') return { exists: true, isDir: path === workspace, size: files.get(path)?.length ?? 0 }
      if (method === 'host.bash') {
        proofs++
        return { exitCode: 0, output: `AICODE_REALPATH_V1:${physical}\n`, truncated: proofs === 2 && !valid }
      }
    }
    await dispatch.close()
    assert.equal(proofs, 2)
    for (const { args } of calls.filter(({ method }) => method === 'host.bash')) {
      assert.equal(args.contextKey, contextKey)
      assert.match(args.command, /command -p test -f/)
      assert.match(args.command, /command -p test ! -L/)
    }
    assert.equal(files.has(physical), !valid)
  }
})

test('关闭时最后一个在途 stat 返回的 inode 也参与清理核验', async () => {
  const state = fixture()
  const writing = state.dispatch('fs.write', { path: exportTemp, content: html })
  const raw = { exists: true, isDir: false, isSymlink: false, size: Buffer.byteLength(html) }
  const gate = holdHost(state, 'host.fs.write')
  const { path } = await gate.started
  const observing = holdHost(state, 'host.fs.stat')
  gate.resume()
  await observing.started
  const closing = state.dispatch.close()
  state.override = (method, args) => method === 'host.fs.stat' && args.path === path ? { ...raw, ino: 2 } : undefined
  observing.resume({ ...raw, ino: 1 })
  await assert.rejects(writing, /关闭/)
  await closing
  assert.ok(state.files.has(path))
  assert.ok(!state.calls.some(({ method }) => method === 'host.fs.delete'))
})

test('真实页面设置、版本历史和页面便签存储与分派器联通并保留旧格式', async () => {
  const { dispatch, calls } = fixture()
  const options = { cryptoImpl: webcrypto }
  const panel = storageContext(dispatch)
  const settings = createPageSettingsStorage(panel, options)
  await settings.save({ width: 390, height: 844 })
  assert.deepEqual(await settings.load(), { width: 390, height: 844 })
  const history = createVersionHistoryStorage(panel, options)
  await history.save(html)
  assert.equal((await history.load())[0].html, html)
  const notes = createPageNotesStorage(panel, { ...scope, page: 'index.html' }, options)
  const original = await notes.load()
  assert.equal(original.revision, null)
  const updated = await notes.save(original)
  assert.equal((await notes.load()).revision, updated.revision)
  assert.ok(calls.every(({ method }) => method !== 'host.bash'))
})

test('个人外框与模拟草稿按工作区及页面摘要读写，拒绝错误作用域或非法私有操作', async () => {
  const { dispatch, files } = fixture()
  const page = `${workspace}/index.html`
  const mockPath = privatePath('mock-data', page)
  const mock = { kind: 'aicode-design-studio.mock-data', version: 1, ...scope, path: page, data: { title: '样例' } }
  const frames = { kind: 'aicode-design-studio.frames', version: 1, scope, frames: [] }
  for (const [path, envelope] of [[mockPath, mock], [privatePath('frames'), frames]]) {
    await dispatch('fs.mkdir', { path: path.slice(0, path.lastIndexOf('/')) })
    const content = JSON.stringify(envelope)
    await dispatch('fs.write', { path, content })
    assert.equal((await dispatch('fs.read', { path })).content, content)
    await assert.rejects(dispatch('fs.delete', { path }))
    await assert.rejects(dispatch('fs.readBinary', { path }))
    await assert.rejects(dispatch('fs.list', { path: path.slice(0, path.lastIndexOf('/')) }))
  }
  for (const content of ['{}', '{', JSON.stringify({ ...mock, contextKey: 'foreign' }), JSON.stringify({ ...mock, data: null }), JSON.stringify({ ...mock, path: `${workspace}/other.html` })]) {
    await assert.rejects(dispatch('fs.write', { path: mockPath, content }))
  }
  await assert.rejects(dispatch('fs.stat', { path: `${privateRoot}/frames/${'a'.repeat(64)}.json` }), /工作区/)
  files.set(mockPath, Buffer.from(JSON.stringify({ ...mock, contextKey: 'foreign' })))
  await assert.rejects(dispatch('fs.read', { path: mockPath }), /工作区/)
})

test('会话只限启动时绑定及本次新建，过滤宿主额外字段，拒绝跨会话返回', async () => {
  const state = fixture()
  const { dispatch, calls } = state
  for (const method of ['chat.sendMessage', 'chat.setDraft', 'chat.openSession', 'chat.getSession', 'chat.getRunState']) {
    await assert.rejects(dispatch(method, { sessionId: 'other' }), /当前会话/)
  }
  assert.equal(calls.length, 0)
  assert.deepEqual(await dispatch('chat.getSession', { sessionId }), { session: { id: sessionId, title: '新建设计' } })
  assert.deepEqual(await dispatch('chat.getRunState', { sessionId }), { sessionId, run: { running: true, status: 'running' }, pendingApproval: false })
  assert.deepEqual(await dispatch('chat.setDraft', { text: '草稿', append: true }), { sessionId, accepted: true })
  assert.deepEqual(calls.at(-1).args, { sessionId, text: '草稿', append: true })
  assert.deepEqual(await dispatch('chat.createSession', { title: '设计', mode: 'build' }), { session: { id: 'created' } })
  assert.deepEqual(await dispatch('chat.sendMessage', { sessionId: 'created', text: '你好\n世界' }), { sessionId: 'created', accepted: true })
  await assert.rejects(dispatch('chat.setDraft', { text: '未选择会话' }))
  state.override = () => ({ sessionId: 'other', accepted: true })
  await assert.rejects(dispatch('chat.openSession', { sessionId }), /不匹配/)
})

test('只读会话消息仅限当前会话，只返回角色与文本并校验参数和响应', async () => {
  const state = fixture()
  const { dispatch, calls } = state
  for (const method of ['chat.listMessages']) {
    await assert.rejects(dispatch(method, { sessionId: 'other' }), /当前会话/)
  }
  assert.equal(calls.length, 0)
  assert.deepEqual(await dispatch('chat.listMessages', { sessionId, limit: 5 }), {
    sessionId, messages: [{ role: 'user', content: '你好' }, { role: 'assistant', content: '好的' }], hasMore: false,
  })
  assert.deepEqual(calls.at(-1).args, { sessionId, limit: 5 })
  await assert.rejects(dispatch('chat.listMessages', { sessionId, limit: 0 }), /limit/)
  await assert.rejects(dispatch('chat.listMessages', { sessionId, limit: 51 }), /limit/)
  await assert.rejects(dispatch('chat.listMessages', { sessionId, before: 1, after: 2 }), /before/)
  state.override = () => ({ sessionId: 'other', messages: [], hasMore: false })
  await assert.rejects(dispatch('chat.listMessages', { sessionId }), /不匹配/)
  state.override = undefined
  state.dispatch.allowChatSession('other')
  assert.equal((await dispatch('chat.listMessages', { sessionId: 'other' })).sessionId, 'other')
  await assert.rejects(dispatch('chat.listMessages', { sessionId: 'third' }), /当前会话/)
})

test('按指定会话只读待确认布尔值，拒绝嵌套错会话并保留运行轮次', async () => {
  const state = fixture()
  const { dispatch, calls } = state
  dispatch.allowChatSession('other')
  const read = id => dispatch('chat.getRunState', { sessionId: id })
  await assert.rejects(read(undefined), /sessionId/)
  for (const method of ['listApprovals', 'resolvePlanApproval', 'resolveQuestion', 'resolveToolApproval']) {
    await assert.rejects(dispatch(`chat.${method}`, { sessionId }), /未授权/)
  }
  assert.equal(calls.length, 0)
  for (const kind of ['tool', 'question', 'plan']) {
    state.override = (method, args) => {
      if (method === 'host.chat.getRunState') return { sessionId: args.sessionId, run: { running: true, sessionId: args.sessionId, runId: 'abc' } }
      if (args.sessionId === 'other') return { [kind]: { sessionId: 'other', requestId: 'private', content: 'private' } }
    }
    for (const id of ['other', sessionId]) {
      assert.deepEqual(await read(id), { sessionId: id, run: { running: true, runId: 'abc' }, pendingApproval: id === 'other' })
      assert.deepEqual(calls.at(-1), { method: 'host.chat.listApprovals', args: { sessionId: id } })
    }
  }
  state.override = () => ({ sessionId, run: { running: true, sessionId: 'other' } })
  await assert.rejects(read(sessionId), /不匹配/)
  state.override = () => ({ sessionId, run: { running: true, runId: {} } })
  await assert.rejects(read(sessionId), /runId/)
})

test('审批查询不支持、异常、超时、串会话时不影响运行状态，不透传内容及迟到结果', async t => {
  const state = fixture()
  const read = () => state.dispatch('chat.getRunState', { sessionId })
  const result = { sessionId, run: null }
  let approvals
  state.override = method => method === 'host.chat.getRunState' ? result : approvals()
  for (approvals of [() => { throw Error('unavailable') }, () => ({}), () => ({ tool: true }),
    () => ({ sessionId: 'other', tool: {} }), () => ({ plan: {}, question: { sessionId: 'other' } })]) {
    assert.deepEqual(await read(), result)
  }
  approvals = () => ({ question: { requestId: 'hidden' } })
  assert.deepEqual(await read(), { ...result, pendingApproval: true })
  let resume, expire
  t.mock.method(globalThis, 'setTimeout', fn => { expire = fn })
  approvals = () => new Promise(resolve => { resume = resolve })
  const delayed = read()
  await new Promise(resolve => setImmediate(resolve))
  expire()
  assert.deepEqual(await delayed, result)
  assert.deepEqual(await read(), result)
  resume({ tool: {} })
  await new Promise(resolve => setImmediate(resolve))
  approvals = () => ({ tool: null })
  assert.deepEqual(await read(), { ...result, pendingApproval: false })
  approvals = () => { state.current = false; throw Error('unavailable') }
  await assert.rejects(read(), /切换/)
})

test('稀疏会话状态区分无数据、未知时间和已知 0，拒绝缺失必要状态的响应', async () => {
  const state = fixture()
  const runState = () => state.dispatch('chat.getRunState', { sessionId })
  state.override = () => ({ sessionId, run: null })
  assert.deepEqual(await runState(), { sessionId, run: null })
  state.override = () => ({ sessionId, run: { running: false, startedAt: 0, finishedAt: -1 } })
  assert.deepEqual(await runState(), { sessionId, run: { running: false, startedAt: 0, finishedAt: null } })
  state.override = () => ({ sessionId, run: { status: 'queued', startedAt: NaN } })
  assert.deepEqual(await runState(), { sessionId, run: { status: 'queued', startedAt: null } })
  state.override = () => ({ sessionId, run: {} })
  await assert.rejects(runState(), /运行状态/)
})

test('无初始会话可先创建；验证文本、附件、分享、剪贴板的类型与长度', async () => {
  const { dispatch, calls } = fixture({ context: scope })
  await assert.rejects(dispatch('chat.sendMessage', { sessionId, text: 'text' }))
  await assert.rejects(dispatch('chat.createSession', { title: 'x'.repeat(101) }))
  await assert.rejects(dispatch('chat.createSession', { mode: 'other' }))
  const { session } = await dispatch('chat.createSession', { title: '新页面' })
  await assert.rejects(dispatch('chat.sendMessage', { sessionId: session.id, text: 'x'.repeat(32001) }))
  await assert.rejects(dispatch('chat.sendMessage', { sessionId: session.id, text: 'x', attachments: [] }))
  await assert.rejects(dispatch('chat.setDraft', { sessionId: session.id, text: 'x', append: 'yes' }))
  await assert.rejects(dispatch('share.text', { text: 'x'.repeat(100001) }))
  await assert.rejects(dispatch('clipboard.write', { text: '文'.repeat(350000) }))
  await dispatch('clipboard.write', { text: '色值' })
  await dispatch('share.text', { text: '链接', title: '设计' })
  assert.deepEqual(calls.map(({ method }) => method), ['host.chat.createSession', 'host.clipboard.write', 'host.share.text'])
})

test('宿主调用前后重新校验活动上下文，切换后停止后续读写', async () => {
  const state = fixture()
  state.override = () => { state.current = false }
  await assert.rejects(state.dispatch('fs.write', { path: exportTemp, content: html }), /切换/)
  await assert.rejects(state.dispatch('chat.sendMessage', { sessionId, text: '停止' }), /切换/)
  assert.deepEqual(state.calls.map(({ method }) => method), ['host.fs.stat'])
})
