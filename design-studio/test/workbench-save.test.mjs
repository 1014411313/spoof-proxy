import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createOperations } from '../src/browser/operations.mjs'

const workspace = '/workspace/design'
const contextKey = 'scope-1'
const folder = `${workspace}/页面`
const page = `${folder}/首页.html`
const before = '<main>旧标题</main>\n'
const content = '<main>新设计稿</main>\n'
const conflict = { ok: false, conflict: true }

function fixture(path = page) {
  const context = { workspace, contextKey }
  const files = new Map([[path, Buffer.from(before)]])
  const calls = []
  const state = { context, current: true, page: path, files, calls, links: new Set() }
  const operation = createOperations({
    context,
    resolvePath: input => resolve(workspace, input),
    assertCurrent: () => state.current,
    async hostCall(method, args) {
      calls.push({ method, args })
      assert.equal(args.contextKey, contextKey)
      const override = await state.override?.(method, args)
      if (override !== undefined) return override
      const { path } = args
      const bytes = files.get(path)
      switch (method) {
        case 'host.fs.stat': {
          const isDir = path === workspace || path === folder
          return { exists: isDir || files.has(path), isDir, size: bytes?.length ?? 0, isSymlink: state.links.has(path) }
        }
        case 'host.fs.read': return { content: bytes.toString(), size: bytes.length }
        case 'host.fs.write':
          files.set(path, Buffer.from(args.content))
          return { ok: true }
        default: assert.fail(`意外的宿主方法：${method}`)
      }
    },
  })
  state.operation = operation
  state.save = (changes = {}) => {
    const args = { path, contextKey, before, content, ...changes }
    return operation.saveDesign(args, () => state.page === args.path)
  }
  return state
}

function holdWrite(state) {
  let notify, resume
  const started = new Promise(resolve => { notify = resolve })
  const paused = new Promise(resolve => { resume = resolve })
  state.override = method => {
    if (method !== 'host.fs.write') return
    state.override = undefined
    notify()
    return paused
  }
  return { started, resume }
}

test('当前 HTML 和 HTM 逐级检查路径、核对原文、原地写入且回读，所有请求绑定工作区', async () => {
  for (const path of [page, `${folder}/页面 B.HTM`]) {
    const state = fixture(path)
    assert.deepEqual(await state.save(), { ok: true })
    assert.deepEqual(state.calls, [
      ...[workspace, folder, path].map(path => ({ method: 'host.fs.stat', args: { path, contextKey } })),
      { method: 'host.fs.read', args: { path, contextKey } },
      { method: 'host.fs.write', args: { path, content, contextKey } },
      { method: 'host.fs.read', args: { path, contextKey } },
    ])
    assert.deepEqual(state.files, new Map([[path, Buffer.from(content)]]))
  }
})

test('无改动仍核对原文；等字节替换不能被空操作或普通保存覆盖', async () => {
  const state = fixture()
  assert.deepEqual(await state.save({ content: before }), { ok: true })
  const changed = before.replace('旧', '他')
  assert.equal(Buffer.byteLength(changed), Buffer.byteLength(before))
  state.files.set(page, Buffer.from(changed))
  assert.deepEqual(await state.save({ content: before }), conflict)
  assert.deepEqual(await state.save(), conflict)
  assert.equal(state.calls.filter(call => call.method === 'host.fs.read').length, 3)
  assert.ok(!state.calls.some(call => call.method === 'host.fs.write'))
  assert.equal(state.files.get(page).toString(), changed)
})

test('文件已移走、变成同名目录或原文字节数变化时报告冲突，不尝试读写', async () => {
  const size = Buffer.byteLength(before)
  for (const info of [{ exists: false }, { exists: true, isDir: true, size }, { exists: true, isDir: false, size: size + 1 }]) {
    const state = fixture()
    state.override = (method, { path }) => method === 'host.fs.stat' && path === page ? { ...info, isSymlink: false } : undefined
    assert.deepEqual(await state.save(), conflict)
    assert.equal(state.calls.at(-1).args.path, page)
    assert.ok(state.calls.every(call => call.method === 'host.fs.stat'))
  }
})

test('原文读回的文本相同但宿主报告大小不符时拒绝覆盖', async () => {
  const state = fixture()
  state.override = method => method === 'host.fs.read' ? { content: before, size: Buffer.byteLength(before) + 1 } : undefined
  assert.deepEqual(await state.save(), conflict)
  assert.equal(state.calls.at(-1).method, 'host.fs.read')
  assert.equal(state.files.get(page).toString(), before)
})

test('拒绝非 HTML、非规范绝对路径和工作区外目标，即使它们被标为当前页也不访问宿主', async () => {
  for (const path of [`${folder}/style.css`, `${page}.bak`, '页面/首页.html', `${folder}//首页.html`]) {
    const state = fixture(path)
    await assert.rejects(state.save(), /当前页面/)
    assert.deepEqual(state.calls, [])
  }
  for (const path of [`${workspace}2/index.html`, `${workspace}/../index.html`, `${workspace}/.private/index.html`]) {
    const state = fixture(path)
    await assert.rejects(state.save(), /工作区/)
    assert.deepEqual(state.calls, [])
  }
})

test('工作区根、父目录或文件任一级是链接就停止，不访问链接下的路径', async () => {
  for (const link of [workspace, folder, page]) {
    const state = fixture()
    state.links.add(link)
    await assert.rejects(state.save(), { code: 'FS_PATH_UNVERIFIED' })
    assert.equal(state.calls.at(-1).args.path, link)
    assert.ok(state.calls.every(call => call.method === 'host.fs.stat'))
  }
})

test('识别宿主返回的 isSymbolicLink，并仍拒绝路径含链接的保存', async () => {
  for (const isSymbolicLink of [false, true]) {
    const state = fixture()
    state.override = (method, { path }) => method === 'host.fs.stat' && path === page
      ? { exists: true, isDir: false, size: Buffer.byteLength(before), isSymbolicLink } : undefined
    if (isSymbolicLink) await assert.rejects(state.save(), { code: 'FS_PATH_UNVERIFIED' })
    else assert.deepEqual(await state.save(), { ok: true })
    assert.equal(state.calls.some(call => call.method === 'host.bash'), false)
  }
})

test('缺少链接标志时保存必须取得路径证明，不能沿用浏览时的挂载失败降级', async () => {
  for (const valid of [false, true]) {
    const state = fixture()
    state.override = (method, { path }) => {
      if (method === 'host.fs.stat' && path === page) return { exists: true, isDir: false, size: Buffer.byteLength(before) }
      if (method === 'host.bash') return valid
        ? { exitCode: 0, output: `AICODE_REALPATH_V1:${page}\n`, truncated: false }
        : { exitCode: 93, output: 'tawcroot: bind add failed\n', truncated: false }
    }
    if (valid) assert.deepEqual(await state.save(), { ok: true })
    else {
      await assert.rejects(state.save(), { code: 'FS_PATH_UNVERIFIED' })
      assert.equal(state.calls.at(-1).method, 'host.bash')
    }
    const proof = state.calls.find(call => call.method === 'host.bash')
    assert.match(proof.args.command, /command -p test ! -L/)
    assert.match(proof.args.command, /command -p test -f/)
    assert.equal(state.files.get(page).toString(), valid ? content : before)
  }
})

test('空白原文、空白新文及含空字符的新文在访问宿主前被拒绝', async () => {
  const state = fixture()
  for (const changes of [{ before: '\n ' }, { content: '' }, { content: ' \t' }, { content: `${content}\0` }]) {
    await assert.rejects(state.save(changes), /页面内容无效/)
  }
  assert.deepEqual(state.calls, [])
})

test('原文和新文都按 UTF-8 限制在 512 KiB，恰好达限可保存，超一字节立即拒绝', async () => {
  const state = fixture()
  const limit = 512 * 1024
  const exact = `<p>页${'x'.repeat(limit - Buffer.byteLength('<p>页</p>'))}</p>`
  const over = `${exact}x`
  assert.equal(Buffer.byteLength(exact), limit)
  assert.equal(Buffer.byteLength(over), limit + 1)
  assert.ok(over.length < limit)
  for (const changes of [{ before: over }, { content: over }]) await assert.rejects(state.save(changes), /字节限制/)
  assert.deepEqual(state.calls, [])
  assert.deepEqual(await state.save({ content: exact }), { ok: true })
  assert.equal(state.files.get(page).length, limit)
  assert.deepEqual(await state.save({ before: exact }), { ok: true })
  assert.equal(state.files.get(page).toString(), content)
})

test('保存前会话失效、工作区标识不符或已切页均不触达宿主', async () => {
  const state = fixture()
  await assert.rejects(state.save({ contextKey: 'other' }), /当前页面/)
  state.page = `${folder}/另一页.html`
  await assert.rejects(state.save(), /当前页面/)
  state.page = page
  state.current = false
  await assert.rejects(state.save(), { code: 'FS_CONTEXT_CHANGED' })
  assert.deepEqual(state.calls, [])
})

test('等待文件状态或原文时切页，立即报告冲突，不在旧页面继续读写', async () => {
  for (const phase of ['host.fs.stat', 'host.fs.read']) {
    const state = fixture()
    state.override = (method, { path }) => {
      if (method === phase && path === page) state.page = null
    }
    assert.deepEqual(await state.save(), conflict)
    assert.equal(state.calls.at(-1).method, phase)
    assert.equal(state.files.get(page).toString(), before)
  }
})

test('读取原文时会话失效、工作区或标识切换、宿主回传异区标识均中止保存', async () => {
  for (const change of ['current', 'workspace', 'contextKey', 'reply']) {
    const state = fixture()
    state.override = method => {
      if (method !== 'host.fs.read') return
      if (change === 'reply') return { contextKey: 'other', content: before, size: Buffer.byteLength(before) }
      if (change === 'current') state.current = false
      else state.context[change] = change === 'workspace' ? '/workspace/other' : 'other'
    }
    await assert.rejects(state.save(), { code: 'FS_CONTEXT_CHANGED' })
    assert.equal(state.calls.at(-1).method, 'host.fs.read')
    assert.equal(state.files.get(page).toString(), before)
  }
})

test('同页写入尚未返回时拒绝并发保存，完成后旧原文冲突，新原文可继续保存', async () => {
  const state = fixture()
  const gate = holdWrite(state)
  const first = state.save()
  await gate.started
  const count = state.calls.length
  try {
    await assert.rejects(state.save({ content: '<main>并发</main>' }), /当前文件操作尚未完成/)
    assert.equal(state.calls.length, count)
    assert.equal(state.files.get(page).toString(), before)
  } finally {
    gate.resume()
  }
  assert.deepEqual(await first, { ok: true })
  assert.deepEqual(await state.save(), conflict)
  assert.equal(state.calls.filter(call => call.method === 'host.fs.write').length, 1)
  assert.deepEqual(await state.save({ before: content, content: before }), { ok: true })
  assert.equal(state.files.get(page).toString(), before)
})

test('写入未获宿主确认时不伪报成功，释放同页互斥后可以重试', async () => {
  const state = fixture()
  state.override = method => method === 'host.fs.write' ? { denied: true } : undefined
  await assert.rejects(state.save(), /宿主未确认/)
  assert.equal(state.calls.at(-1).method, 'host.fs.write')
  assert.equal(state.files.get(page).toString(), before)
  state.override = undefined
  assert.deepEqual(await state.save(), { ok: true })
})

test('写入已发出时关闭工作区，等待在途写入结束，不回读也不再接收保存', async () => {
  const state = fixture()
  const gate = holdWrite(state)
  const pending = state.save()
  await gate.started
  let closed = false
  const closing = state.operation.close({ contextChanged: true }).then(() => { closed = true })
  await assert.rejects(state.save(), { code: 'FS_CONTEXT_CHANGED' })
  assert.equal(closed, false)
  gate.resume()
  await assert.rejects(pending, { code: 'FS_CONTEXT_CHANGED' })
  await closing
  assert.equal(closed, true)
  assert.equal(state.calls.at(-1).method, 'host.fs.write')
  assert.equal(state.files.get(page).toString(), content)
})

test('写入已发出时切页，不能向新页面报成功或继续回读旧页', async () => {
  const state = fixture()
  const gate = holdWrite(state)
  const pending = state.save()
  await gate.started
  state.page = `${folder}/另一页.html`
  gate.resume()
  await assert.rejects(pending, /无法核验保存结果/)
  assert.equal(state.calls.at(-1).method, 'host.fs.write')
  assert.equal(state.files.get(page).toString(), content)
})

for (const change of ['切换当前页', '内容被同长替换', '宿主回传字节数不符']) {
  test(`写后回读时${change}，不能确认保存成功`, async () => {
    const state = fixture()
    let reads = 0
    state.override = method => {
      if (method !== 'host.fs.read' || ++reads !== 2) return
      const size = Buffer.byteLength(content)
      if (change === '切换当前页') state.page = null
      if (change === '内容被同长替换') return { content: content.replace('新', '他'), size }
      if (change === '宿主回传字节数不符') return { content, size: size + 1 }
    }
    await assert.rejects(state.save(), /无法核验保存结果/)
    assert.equal(reads, 2)
    assert.equal(state.files.get(page).toString(), content)
  })
}
