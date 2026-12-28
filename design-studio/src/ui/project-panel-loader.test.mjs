import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createProjectPanelLoader,
  isSafeRelativeDirectory,
  isValidProjectName,
  projectTaskMessage,
  validateProjectRequest,
} from './project-panel-loader.mjs'

async function mountedContext(context) {
  let received
  const loader = await createProjectPanelLoader({
    loadModule: async () => ({
      mount(_root, nextContext) {
        received = nextContext
        return () => {}
      },
    }),
  })()
  loader.mount({}, context)
  return received
}

test('project name and relative directory validators are pure and reject unsafe values', () => {
  assert.equal(isValidProjectName('Demo App'), true)
  assert.equal(isValidProjectName('  中文项目  '), true)
  assert.equal(isValidProjectName(''), false)
  assert.equal(isValidProjectName('../outside'), false)
  assert.equal(isValidProjectName('nested/project'), false)
  assert.equal(isValidProjectName('CON'), false)
  assert.equal(isValidProjectName('bad\u0000name'), false)

  assert.equal(isSafeRelativeDirectory('projects/demo'), true)
  assert.equal(isSafeRelativeDirectory('src/项目-1'), true)
  assert.equal(isSafeRelativeDirectory('/tmp/demo'), false)
  assert.equal(isSafeRelativeDirectory('../outside'), false)
  assert.equal(isSafeRelativeDirectory('src/../../outside'), false)
  assert.equal(isSafeRelativeDirectory('src/..'), false)
  assert.equal(isSafeRelativeDirectory('src/.hidden'), false)
  assert.equal(isSafeRelativeDirectory('.hidden/demo'), false)
  assert.equal(isSafeRelativeDirectory('src\\demo'), false)
  assert.equal(isSafeRelativeDirectory('C:/demo'), false)
  assert.equal(isSafeRelativeDirectory('.'), false)
  assert.equal(isSafeRelativeDirectory('src//demo'), false)
  assert.deepEqual(validateProjectRequest({ name: '  Demo  ', directory: '  projects/demo  ', ignored: true }), {
    name: 'Demo',
    directory: 'projects/demo',
  })
})

test('project loader creates a normal design session when no current chat session is supplied', async () => {
  const calls = []
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    aicode: {
      async context() { return { workspace: '/work/current', contextKey: 'context-current' } },
      chat: {
        async createSession(options) { calls.push(['createSession', options]); return { session: { id: 'created-session' } } },
        async sendMessage(sessionId, message) { calls.push(['sendMessage', sessionId, message]); return { accepted: true } },
      },
    },
  })

  const result = await received.onCreateProject({ name: '测试项目', directory: 'design-test' })
  assert.deepEqual(result, { status: 'queued', service: 'ai-session', accepted: true })
  assert.deepEqual(calls[0], ['createSession', { title: '测试项目：设计项目', mode: 'build' }])
  assert.equal(calls[1][1], 'created-session')
  assert.match(calls[1][2], /design-test/)
})

test('project loader checks the target before creating a session or directory when no current session exists', async () => {
  const calls = []
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    aicode: {
      async context() { return { workspace: '/work/current', contextKey: 'context-current' } },
      fs: {
        async stat(path, options) { calls.push(['stat', path, options]); return { exists: false } },
        async mkdir(path, options) { calls.push(['mkdir', path, options]) },
      },
      chat: {
        async createSession(options) { calls.push(['createSession', options]); return { session: { id: 'created-session' } } },
        async sendMessage(sessionId, text) { calls.push(['sendMessage', sessionId, text]); return { accepted: true } },
      },
    },
  })

  const result = await received.onCreateProject({ name: 'Demo', directory: 'design/demo' })
  assert.deepEqual(result, {
    status: 'created-and-queued',
    directory: '/work/current/design/demo',
    task: { status: 'queued', service: 'ai-session', accepted: true },
  })
  assert.equal(calls[0][0], 'stat')
  assert.equal(calls[1][0], 'createSession')
  assert.equal(calls[2][0], 'mkdir')
  assert.equal(calls[3][0], 'sendMessage')
  assert.equal(calls[3][1], 'created-session')
})

test('project loader sends a scoped create request and reports only queue acceptance', async () => {
  const calls = []
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      chat: {
        async sendMessage(sessionId, message) {
          calls.push({ sessionId, message })
          return { accepted: true, messageId: 'message-1', completed: true }
        },
      },
    },
  })

  const result = await received.onCreateProject({ name: 'Demo', directory: 'projects/demo' })
  assert.deepEqual(result, { status: 'queued', service: 'ai-session', accepted: true })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].sessionId, 'session-current')
  assert.match(calls[0].message, /当前 workspace 中创建项目/)
  assert.match(calls[0].message, /先在当前 workspace 按正常工具权限和审批流程创建目标目录/)
  assert.match(calls[0].message, /确认目录创建成功后，再在该目录中写入项目文件/)
  assert.match(calls[0].message, /项目名："Demo"/)
  assert.match(calls[0].message, /安全相对目录："projects\/demo"/)
  assert.match(calls[0].message, /只表示项目创建请求已入队，不代表目录、文件或项目已经完成/)
  assert.doesNotMatch(calls[0].message, /已创建完成|已写入文件/)
})

test('project loader refuses an existing target without creating an empty chat session', async () => {
  const calls = []
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    aicode: {
      async context() { return { workspace: '/work/current', contextKey: 'context-current' } },
      fs: {
        async stat(path) { calls.push(['stat', path]); return { exists: true, isDir: true, size: 0 } },
        async mkdir(...args) { calls.push(['mkdir', ...args]) },
      },
      chat: {
        async createSession(...args) { calls.push(['createSession', ...args]); return { session: { id: 'unused' } } },
        async sendMessage(...args) { calls.push(['sendMessage', ...args]); return { accepted: true } },
      },
    },
  })
  await assert.rejects(received.onCreateProject({ name: 'Demo', directory: 'design/demo' }), /目标已存在/)
  assert.deepEqual(calls, [['stat', '/work/current/design/demo']])
})

test('project loader refuses an existing target before mkdir or AI queueing', async () => {
  const calls = []
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      async context() {
        return { workspace: '/work/current', contextKey: 'context-current', sessionId: 'session-current' }
      },
      fs: {
        async stat(path, options) {
          calls.push(['stat', path, options])
          return { exists: true, isDir: true, size: 0 }
        },
        async mkdir(...args) { calls.push(['mkdir', ...args]) },
      },
      chat: { async sendMessage(...args) { calls.push(['sendMessage', ...args]); return { accepted: true } } },
    },
  })

  await assert.rejects(
    received.onCreateProject({ name: 'Demo', directory: 'projects/demo' }),
    /目标已存在，拒绝覆盖/,
  )
  assert.deepEqual(calls, [['stat', '/work/current/projects/demo', { contextKey: 'context-current' }]])
})

test('project loader rejects a changed workspace, context key, or session before filesystem work', async () => {
  const scope = { workspace: '/work/current', contextKey: 'context-current', sessionId: 'session-current' }
  for (const changedKey of ['workspace', 'contextKey', 'sessionId']) {
    const current = { ...scope }
    const calls = []
    const received = await mountedContext({
      ...scope,
      aicode: {
        async context() { return current },
        fs: {
          async stat(...args) { calls.push(['stat', ...args]); return { exists: false } },
          async mkdir(...args) { calls.push(['mkdir', ...args]) },
        },
        chat: { async sendMessage(...args) { calls.push(['sendMessage', ...args]); return { accepted: true } } },
      },
    })
    current[changedKey] = changedKey === 'workspace' ? '/work/other' : `${scope[changedKey]}-other`

    await assert.rejects(
      received.onCreateProject({ name: 'Demo', directory: 'projects/demo' }),
      /上下文已变化/,
    )
    assert.deepEqual(calls, [])
  }
})

test('project loader creates the scoped directory before queueing implementation work', async () => {
  const calls = []
  const scope = { workspace: '/work/current/', contextKey: 'context-current', sessionId: 'session-current' }
  const received = await mountedContext({
    ...scope,
    aicode: {
      async context() { return scope },
      fs: {
        async stat(path, options) {
          calls.push(['stat', path, options])
          return { exists: false, isDir: false, size: 0 }
        },
        async mkdir(path, options) { calls.push(['mkdir', path, options]) },
      },
      chat: {
        async sendMessage(sessionId, message) {
          calls.push(['sendMessage', sessionId, message])
          return { accepted: true, messageId: 'message-1' }
        },
      },
    },
  })

  const result = await received.onCreateProject({ name: 'Demo', directory: 'projects/demo' })
  assert.deepEqual(result, {
    status: 'created-and-queued',
    directory: '/work/current/projects/demo',
    task: { status: 'queued', service: 'ai-session', accepted: true },
  })
  assert.deepEqual(calls.map(([kind]) => kind), ['stat', 'mkdir', 'sendMessage'])
  assert.deepEqual(calls[0], ['stat', '/work/current/projects/demo', { contextKey: 'context-current' }])
  assert.deepEqual(calls[1], ['mkdir', '/work/current/projects/demo', { contextKey: 'context-current' }])
  assert.equal(calls[2][1], 'session-current')
  assert.ok(calls[2][2].includes('目标目录已由宿主创建："/work/current/projects/demo"'))
  assert.match(calls[2][2], /本次消息只表示 AI 实现任务已入队/)
  assert.match(calls[2][2], /请直接在该目录内生成项目实现/)
})

test('project loader keeps the directory when the AI task is not accepted', async () => {
  const calls = []
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      async context() {
        return { workspace: '/work/current', contextKey: 'context-current', sessionId: 'session-current' }
      },
      fs: {
        async stat() { return { exists: false } },
        async mkdir(path, options) { calls.push(['mkdir', path, options]) },
        async delete(...args) { calls.push(['delete', ...args]) },
      },
      chat: { async sendMessage() { return { accepted: false } } },
    },
  })

  await assert.rejects(
    received.onCreateProject({ name: 'Demo', directory: 'projects/demo' }),
    /目录已创建，AI任务未排队：宿主未接受项目创建任务/,
  )
  assert.deepEqual(calls, [['mkdir', '/work/current/projects/demo', { contextKey: 'context-current' }]])
})

test('project loader validates filesystem-backed relative paths before stat', async () => {
  const calls = []
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      async context() {
        return { workspace: '/work/current', contextKey: 'context-current', sessionId: 'session-current' }
      },
      fs: {
        async stat(...args) { calls.push(['stat', ...args]); return { exists: false } },
        async mkdir(...args) { calls.push(['mkdir', ...args]) },
      },
      chat: { async sendMessage(...args) { calls.push(['sendMessage', ...args]); return { accepted: true } } },
    },
  })

  for (const directory of ['../outside', 'src/../../outside', 'src/.hidden']) {
    await assert.rejects(
      received.onCreateProject({ name: 'Demo', directory }),
      /安全相对目录/,
    )
  }
  assert.deepEqual(calls, [])
})

test('project loader accepts missing current session when the host can create one', async () => {
  let mountCount = 0
  const loader = await createProjectPanelLoader({
    loadModule: async () => ({ mount() { mountCount += 1; return () => {} } }),
  })()
  assert.doesNotThrow(() => loader.mount({}, {
    workspace: '/work',
    contextKey: 'key',
    aicode: { chat: { createSession() {}, sendMessage() {} } },
  }))
  assert.equal(mountCount, 1)
})

test('project loader requires workspace and context key but not chat for project browsing', async () => {
  let mountCount = 0
  let mountedContext
  const loader = await createProjectPanelLoader({
    loadModule: async () => ({
      mount(_root, context) {
        mountCount += 1
        mountedContext = context
        return () => {}
      },
    }),
  })()
  const chat = { async sendMessage() { return { accepted: true } }, async createSession() { return { session: { id: 'new-session' } } } }
  for (const context of [
    { contextKey: 'key', sessionId: 'session', aicode: { chat } },
    { workspace: '/work', sessionId: 'session', aicode: { chat } },
    { workspace: '  ', contextKey: 'key', sessionId: 'session', aicode: { chat } },
  ]) {
    assert.throws(() => loader.mount({}, context), /有效的/)
  }
  assert.equal(mountCount, 0)
  assert.doesNotThrow(() => loader.mount({}, {
    workspace: '/work',
    contextKey: 'key',
    aicode: {
      async context() { return { workspace: '/work', contextKey: 'key' } },
      fs: {
        async stat() { return { exists: true, isDir: true } },
        async list() { return { entries: [{ name: 'index.html', isDir: false, size: 10 }] } },
      },
    },
  }))
  assert.equal(mountCount, 1)
  assert.deepEqual(await mountedContext.onBrowseFiles({ path: '' }), [{
    name: 'index.html', path: '/work/index.html', isDirectory: false, size: 10,
  }])
})

test('project loader validates the request before sendMessage and does not perform filesystem work', async () => {
  let sendCount = 0
  let forbiddenCallCount = 0
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      chat: { async sendMessage() { sendCount += 1; return { accepted: true } } },
      mkdir() { forbiddenCallCount += 1 },
    },
  })

  await assert.rejects(received.onCreateProject({ name: 'Demo', directory: '../outside' }), /安全相对目录/)
  await assert.rejects(received.onCreateProject({ name: 'bad/name', directory: 'projects/demo' }), /安全的非空名称/)
  assert.equal(sendCount, 0)
  assert.equal(forbiddenCallCount, 0)
  assert.equal(received.mkdir, undefined)
  assert.equal(received.callbacks?.mkdir, undefined)
})

test('project loader rechecks an optional current context provider and rejects stale sessions', async () => {
  const calls = []
  let current = { workspace: '/work/current', contextKey: 'context-current', sessionId: 'session-current' }
  const received = await mountedContext({
    ...current,
    aicode: {
      async context() { return current },
      chat: {
        async sendMessage(sessionId) {
          calls.push(sessionId)
          return { accepted: true }
        },
      },
    },
  })

  await received.onCreateProject({ name: 'Demo', directory: 'projects/demo' })
  assert.deepEqual(calls, ['session-current'])
  current = { ...current, sessionId: 'session-other' }
  await assert.rejects(
    received.onCreateProject({ name: 'Demo', directory: 'projects/demo' }),
    /上下文已变化/,
  )
  assert.deepEqual(calls, ['session-current'])
})

test('project loader accepts exactly accepted true, checks returned session identity, and preserves failures', async () => {
  const responses = [{ accepted: false }, { accepted: 1 }, { accepted: true, sessionId: 'other-session' }]
  for (const response of responses) {
    const received = await mountedContext({
      workspace: '/work/current',
      contextKey: 'context-current',
      sessionId: 'session-current',
      aicode: { chat: { async sendMessage() { return response } } },
    })
    await assert.rejects(received.onCreateProject({ name: 'Demo', directory: 'projects/demo' }), /未接受|不属于当前可信 session/)
  }

  const failure = new Error('chat bridge failed')
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: { chat: { async sendMessage() { throw failure } } },
  })
  await assert.rejects(received.onCreateProject({ name: 'Demo', directory: 'projects/demo' }), (error) => error === failure)
})

test('project loader preserves an explicit project callback instead of inventing filesystem callbacks', async () => {
  const explicit = async () => ({ status: 'handled' })
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      chat: { async sendMessage() { throw new Error('must not send') } },
      mkdir() { throw new Error('must not call') },
    },
    callbacks: { onCreateProject: explicit },
  })
  assert.equal(received.onCreateProject, explicit)
  assert.deepEqual(await received.onCreateProject({ name: 'Demo', directory: 'projects/demo' }), { status: 'handled' })
  assert.equal(received.onListProjects, undefined)
  assert.equal(received.mkdir, undefined)
})

test('projectTaskMessage is deterministic and carries only the validated scope', () => {
  const message = projectTaskMessage(
    validateProjectRequest({ name: 'Demo', directory: 'projects/demo' }),
    { workspace: '/work/current', contextKey: 'context-current', sessionId: 'session-current' },
  )
  assert.equal(message, [
    '项目创建请求：请在当前 workspace 中创建项目。',
    '当前 workspace："/work/current"',
    'contextKey："context-current"',
    '项目名："Demo"',
    '安全相对目录："projects/demo"',
    '执行顺序：请先在当前 workspace 按正常工具权限和审批流程创建目标目录；确认目录创建成功后，再在该目录中写入项目文件。',
    '请遵守当前会话的正常权限与审批，不要绕过审批或把未执行的操作当作已执行。只有实际创建目录、写入文件并完成核实后，才可以如实报告完成；本次消息只表示项目创建请求已入队，不代表目录、文件或项目已经完成。',
  ].join(String.fromCharCode(10)))
})

test('project loader does not turn workspace directories into recent projects', async () => {
  const calls = []
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      async context() { return { workspace: '/work/current', contextKey: 'context-current' } },
      fs: {
        async stat(...args) { calls.push(args); return { exists: true, isDir: true, size: 0, isSymlink: false } },
        async list(...args) {
          calls.push(args)
          return { entries: [
            { name: 'alpha', isDir: true, size: 0, isSymlink: false },
            { name: 'readme.md', isDir: false, size: 12, isSymlink: false },
            { name: '.hidden', isDir: true, size: 0, isSymlink: false },
            { name: '.aicode', isDir: true, size: 0, isSymlink: false },
            { name: '..', isDir: true, size: 0, isSymlink: false },
            { name: 'bad\\u0000name', isDir: true, size: 0, isSymlink: false },
            { name: 'link', isDir: true, size: 0, isSymlink: true },
          ] }
        },
      },
      chat: { async sendMessage() { return { accepted: true } } },
    },
  })

  assert.equal(received.onListProjects, undefined)
  assert.equal(typeof received.onBrowseFiles, 'function')
  assert.deepEqual(calls, [])
})

test('project loader browses one safe directory and filters unsafe entries without failing the request', async () => {
  const calls = []
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      async context() { return { workspace: '/work/current', contextKey: 'context-current' } },
      fs: {
        async stat(...args) {
          calls.push(['stat', ...args])
          return { exists: true, isDir: true, size: 0 }
        },
        async list(...args) {
          calls.push(['list', ...args])
          return { entries: [
            { name: 'page.html', isDir: false, size: 42, isSymlink: false },
            { name: 'assets', isDir: true, size: 0, isSymlink: false },
            { name: '.env', isDir: false, size: 7, isSymlink: false },
            { name: '.aicode', isDir: true, size: 0, isSymlink: false },
            { name: 'id_rsa', isDir: false, size: 8, isSymlink: false },
            { name: '..', isDir: true, size: 0, isSymlink: false },
            { name: 'bad\\u0001name', isDir: false, size: 1, isSymlink: false },
            { name: 'link', isDir: false, size: 1, isSymlink: true },
          ] }
        },
      },
      chat: { async sendMessage() { return { accepted: true } } },
    },
  })

  const result = await received.onBrowseFiles({ path: 'src' })
  assert.deepEqual(calls, [
    ['stat', '/work/current/src', { contextKey: 'context-current' }],
    ['list', '/work/current/src', { contextKey: 'context-current' }],
  ])
  assert.deepEqual(result, [
    { name: 'page.html', path: '/work/current/src/page.html', isDirectory: false, size: 42 },
    { name: 'assets', path: '/work/current/src/assets', isDirectory: true, size: 0 },
  ])
})

test('文件树保留宿主省略大小的目录和网页，未知与已知 0 不混用', async () => {
  const scope = { workspace: '/work/current', contextKey: 'current' }
  const entries = [
    { name: 'assets', isDir: true }, { name: 'page.html', isDir: false }, { name: 'empty', isDirectory: false, size: 0 },
    { name: 'bad', size: -1, isDir: false }, { name: 'unknown', size: 0 },
    { name: 'symlink', isDir: true, isSymbolicLink: true }, { name: 'link', isDir: false, isSymlink: 'false' },
  ]
  const panel = await mountedContext({
    ...scope, aicode: {
      async context() { return scope },
      fs: { async stat() { return { exists: true, isDirectory: true } }, async list() { return { entries } } },
    },
  })
  assert.deepEqual(await panel.onBrowseFiles(), [
    { name: 'assets', path: '/work/current/assets', isDirectory: true, size: null },
    { name: 'page.html', path: '/work/current/page.html', isDirectory: false, size: null },
    { name: 'empty', path: '/work/current/empty', isDirectory: false, size: 0 },
  ])
  entries.length = 0
  assert.deepEqual(await panel.onBrowseFiles(), [])
})

test('文件树逐阶段返回白名单错误码，不转发宿主消息、命令或路径', async () => {
  const scope = { workspace: '/work/current', contextKey: 'current' }
  const raw = new Error('host.bash /private/work stdout')
  for (const [stage, value, code] of [
    ['context', raw, 'FS_CONTEXT_CHANGED'], ['context', { ...scope, visible: false }, 'FS_CONTEXT_CHANGED'],
    ['context', Object.assign(new Error(raw.message), { code: 'CONNECTION_EXPIRED' }), 'CONNECTION_EXPIRED'],
    ['stat', raw, 'FS_STAT_FAILED'], ['stat', { ok: false, error: raw.message }, 'FS_STAT_FAILED'],
    ['stat', { exists: false }, 'FS_NOT_FOUND'], ['stat', { exists: true }, 'FS_STAT_INVALID'],
    ['stat', { exists: true, isDir: false }, 'FS_NOT_DIRECTORY'],
    ['stat', { exists: true, isDir: true, isSymlink: true }, 'FS_PATH_UNVERIFIED'],
    ['stat', Object.assign(new Error(raw.message), { code: 'SYMLINK_UNCONFIRMED' }), 'FS_PATH_UNVERIFIED'],
    ['stat', { error: { code: 'SYMLINK_UNCONFIRMED', message: raw.message } }, 'FS_PATH_UNVERIFIED'],
    ['list', raw, 'FS_LIST_FAILED'], ['list', { entries: {} }, 'FS_LIST_INVALID'],
    ['list', { status: 'error', entries: [] }, 'FS_LIST_FAILED'],
    ['list', Object.assign(new Error(raw.message), { code: 'FS_STAT_FAILED' }), 'FS_STAT_FAILED'],
    ['list', Object.assign(new Error(raw.message), { code: 'CONNECTION_LOST' }), 'CONNECTION_LOST'],
    ['list', { entries: [], contextKey: 'other' }, 'FS_CONTEXT_CHANGED'],
    ['list', { entries: [], truncated: true }, 'FS_LIST_TOO_LARGE'], ['list', { entries: Array(501) }, 'FS_LIST_TOO_LARGE'],
  ]) {
    let listed = false
    function respond() { if (value instanceof Error) throw value; return value }
    const panel = await mountedContext({
      ...scope, aicode: {
        async context() { return stage === 'context' ? respond() : scope },
        fs: {
          async stat() { return stage === 'stat' ? respond() : { exists: true, isDir: true } },
          async list() { listed = true; return respond() },
        },
      },
    })
    await assert.rejects(panel.onBrowseFiles(), error => {
      assert.equal(error.code, code)
      assert.doesNotMatch(error.message, /host\.bash|private|stdout/)
      return true
    })
    assert.equal(listed, stage === 'list')
  }
})

test('多屏只按明确选择读取当前文件夹，忽略外部伪造列表并拒绝不完整的大目录', async () => {
  const opened = []
  const paths = []
  const scope = { workspace: '/work/example', contextKey: 'group-test' }
  const files = ['10.htm', 'index.html', '2.html', '.hidden.html', 'readme.txt'].map(name => ({ name, isDir: false, size: 140 }))
  files.push({ name: 'sub.html', isDir: true, size: 0 }, { name: 'link.html', isDir: false, size: 140, isSymlink: true })
  const panel = await mountedContext({
    ...scope, supportsScreenGroup: true,
    aicode: {
      async context() { return scope },
      fs: {
        async stat() { return { exists: true, isDir: true } },
        async list(path) { paths.push(path); return { entries: files } },
      },
    },
    async onOpenPath(request) { opened.push(request); return true },
  })
  const request = { path: 'design/index.html', siblings: ['/work/example/other.html'] }
  await panel.onOpenPath(request)
  assert.deepEqual(paths, [])
  assert.equal(opened[0].siblings, undefined)
  await panel.onOpenPath({ ...request, includeSiblings: true })
  assert.deepEqual(paths, ['/work/example/design'])
  assert.deepEqual(opened[1].siblings, ['/work/example/design/2.html', '/work/example/design/10.htm'])
  files.push(...Array.from({ length: 10 }, (_, index) => ({ name: `p${index}.html`, isDir: false, size: 140 })))
  await assert.rejects(panel.onOpenPath({ ...request, includeSiblings: true }), /12 屏/)
  files.push(...Array(500).fill({ name: '.hidden.html', isDir: false, size: 140 }))
  await assert.rejects(panel.onOpenPath({ ...request, includeSiblings: true }), /目录过大/)
  assert.equal(opened.length, 2)
})

test('project loader rejects browse requests when the current filesystem scope changes', async () => {
  let current = { workspace: '/work/current', contextKey: 'context-current' }
  const calls = []
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      async context() { return current },
      fs: {
        async stat(...args) { calls.push(args); return { exists: true, isDir: true, size: 0 } },
        async list(...args) { calls.push(args); return { entries: [] } },
      },
      chat: { async sendMessage() { return { accepted: true } } },
    },
  })
  current = { workspace: '/work/other', contextKey: 'context-current' }

  await assert.rejects(received.onBrowseFiles({ path: '/work/current' }), /上下文已变化/)
  assert.deepEqual(calls, [])
})

test('project loader requires a display callback even when a packaging bridge exists', async () => {
  const calls = []
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    requestId: 'preview-1',
    aicode: {
      async context() { return { workspace: '/work/current', contextKey: 'context-current', requestId: 'preview-1' } },
      async invoke(...args) { calls.push(args); return { ok: true, status: 'ready' } },
      fs: { async stat() { throw new Error('invoke should be used') } },
      chat: { async sendMessage() { return { accepted: true } } },
    },
  })

  assert.equal(received.onOpenPath, undefined)
  assert.deepEqual(calls, [])
})

test('project loader does not treat a file stat as successful display', async () => {
  const calls = []
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      async context() { return { workspace: '/work/current', contextKey: 'context-current' } },
      fs: {
        async stat(...args) { calls.push(args); return { exists: true, isDir: false, size: 10 } },
      },
      chat: { async sendMessage() { return { accepted: true } } },
    },
  })

  assert.equal(received.onOpenPath, undefined)
  assert.deepEqual(calls, [])
})

test('only display confirmation for the newest request can trigger navigation or history', async () => {
  const scope = { workspace: '/history/render', contextKey: 'render' }
  let finish
  let navigated = 0
  const received = await mountedContext({
    ...scope,
    onOpenPath: ({ path }) => path.endsWith('old.html') ? new Promise(resolve => { finish = resolve }) : { ok: true, status: 'ready' },
    onProjectOpened() { navigated++ },
  })
  const older = received.onOpenPath({ path: 'old.html' })
  const packaged = await received.onOpenPath({ path: 'new.html' })
  assert.notEqual(packaged, true)
  finish(true)
  assert.equal(await older, false)
  assert.equal(navigated, 0)
  assert.deepEqual((await mountedContext(scope)).recentOpened, [])
})

test('project loader does not inject filesystem callbacks without fs capability', async () => {
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      async context() { return { workspace: '/work/current', contextKey: 'context-current' } },
      chat: { async sendMessage() { return { accepted: true } } },
    },
  })
  assert.equal(received.onListProjects, undefined)
  assert.equal(received.onBrowseFiles, undefined)
  assert.equal(received.onOpenPath, undefined)
})

test('project loader keeps explicit list, browse, and open callbacks ahead of filesystem mapping', async () => {
  const explicit = {
    onListProjects: async () => ({ source: 'list' }),
    onBrowseFiles: async () => ({ source: 'browse' }),
    onOpenPath: async () => ({ source: 'open' }),
  }
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    callbacks: explicit,
    aicode: {
      async context() { return { workspace: '/work/current', contextKey: 'context-current' } },
      fs: {
        async list() { throw new Error('filesystem mapping should not run') },
        async stat() { throw new Error('filesystem mapping should not run') },
      },
      chat: { async sendMessage() { return { accepted: true } } },
    },
  })
  assert.equal(received.onListProjects, explicit.onListProjects)
  assert.equal(received.onBrowseFiles, explicit.onBrowseFiles)
  assert.notEqual(received.onOpenPath, explicit.onOpenPath)
  assert.deepEqual(await received.onListProjects({}), { source: 'list' })
  assert.deepEqual(await received.onBrowseFiles({}), { source: 'browse' })
  assert.deepEqual(await received.onOpenPath({ path: 'index.html' }), { source: 'open' })
})

test('project loader does not map filesystem callbacks when context cannot be reverified', async () => {
  const received = await mountedContext({
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      fs: {
        async list() { throw new Error('filesystem mapping should not run') },
        async stat() { throw new Error('filesystem mapping should not run') },
      },
      chat: { async sendMessage() { return { accepted: true } } },
    },
  })
  assert.equal(received.onListProjects, undefined)
  assert.equal(received.onBrowseFiles, undefined)
  assert.equal(received.onOpenPath, undefined)
})

test('project loader records only successful HTML opens as scoped in-session recent history', async () => {
  const calls = []
  let projectOpened = 0
  const base = {
    workspace: '/history/work',
    contextKey: 'history-key-a',
    async onOpenPath(request) { calls.push(request); return true },
    onProjectOpened() { projectOpened += 1 },
    aicode: { async context() { return { workspace: '/history/work', contextKey: 'history-key-a' } } },
  }
  const received = await mountedContext(base)
  assert.deepEqual(received.recentOpened, [])
  assert.equal(await received.onOpenPath({ path: 'src/index.html' }), true)
  assert.equal(calls[0].path, '/history/work/src/index.html')
  assert.equal(calls[0].contextKey, 'history-key-a')
  assert.equal(projectOpened, 1)

  const reopened = await mountedContext(base)
  assert.equal(reopened.recentOpened.length, 1)
  assert.equal(reopened.recentOpened[0].path, 'src/index.html')
  assert.ok(reopened.recentOpened[0].openedAt > 0)

  const otherWorkspace = await mountedContext({
    ...base,
    workspace: '/history/other',
    contextKey: 'history-key-a',
    aicode: { async context() { return { workspace: '/history/other', contextKey: 'history-key-a' } } },
  })
  assert.deepEqual(otherWorkspace.recentOpened, [])
  const otherContextKey = await mountedContext({
    ...base,
    contextKey: 'history-key-b',
    aicode: { async context() { return { workspace: '/history/work', contextKey: 'history-key-b' } } },
  })
  assert.deepEqual(otherContextKey.recentOpened, [])
})

test('project loader does not record rejected, non-HTML, stale-scope, or stale-request opens', async () => {
  let openedCount = 0
  let openCount = 0
  let current = { workspace: '/history/safety', contextKey: 'history-safety' }
  const received = await mountedContext({
    ...current,
    aicode: { async context() { return current } },
    onProjectOpened() { openedCount += 1 },
    async onOpenPath() { openCount += 1; return false },
  })
  assert.equal(await received.onOpenPath({ path: 'index.html' }), false)
  assert.equal(openedCount, 0)
  await assert.rejects(received.onOpenPath({ path: 'src' }), /HTML 文件/)
  assert.equal(openCount, 1)
  current = { workspace: '/history/other', contextKey: 'history-safety' }
  await assert.rejects(received.onOpenPath({ path: 'other.html' }), /上下文已变化/)
  const unchanged = await mountedContext({
    workspace: '/history/safety',
    contextKey: 'history-safety',
    aicode: { async context() { return { workspace: '/history/safety', contextKey: 'history-safety' } } },
  })
  assert.deepEqual(unchanged.recentOpened, [])
})

test('project loader rechecks scope after a successful host open before recording or transitioning', async () => {
  let current = { workspace: '/history/late-change', contextKey: 'history-late-change' }
  let transitioned = false
  const received = await mountedContext({
    ...current,
    aicode: { async context() { return current } },
    async onOpenPath() {
      current = { workspace: '/history/other', contextKey: 'history-late-change' }
      return true
    },
    onProjectOpened() { transitioned = true },
  })
  await assert.rejects(received.onOpenPath({ path: 'index.html' }), /上下文已变化/)
  assert.equal(transitioned, false)
  const reopened = await mountedContext({
    workspace: '/history/late-change',
    contextKey: 'history-late-change',
    aicode: { async context() { return { workspace: '/history/late-change', contextKey: 'history-late-change' } } },
  })
  assert.deepEqual(reopened.recentOpened, [])
})

test('project loader limits recent-open history per workspace scope', async () => {
  const scope = {
    workspace: '/history/limited',
    contextKey: 'history-limited',
    aicode: { async context() { return { workspace: '/history/limited', contextKey: 'history-limited' } } },
    async onOpenPath() { return true },
  }
  const received = await mountedContext(scope)
  for (let index = 0; index < 14; index += 1) {
    assert.equal(await received.onOpenPath({ path: `page-${index}.html` }), true)
  }
  const reopened = await mountedContext(scope)
  assert.equal(reopened.recentOpened.length, 12)
  assert.equal(reopened.recentOpened[0].path, 'page-13.html')
  assert.equal(reopened.recentOpened.at(-1).path, 'page-2.html')
})

test('project loader ignores an older successful open after a newer request completes', async () => {
  const releases = []
  let projectOpened = 0
  const received = await mountedContext({
    workspace: '/history/race',
    contextKey: 'history-race',
    aicode: { async context() { return { workspace: '/history/race', contextKey: 'history-race' } } },
    onProjectOpened() { projectOpened += 1 },
    onOpenPath() { return new Promise((resolve) => releases.push(resolve)) },
  })
  const older = received.onOpenPath({ path: 'older.html' })
  const newer = received.onOpenPath({ path: 'newer.html' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(releases.length, 1)
  releases[0](true)
  assert.equal(await newer, true)
  assert.equal(await older, false)
  assert.equal(projectOpened, 1)
  const reopened = await mountedContext({
    workspace: '/history/race',
    contextKey: 'history-race',
    aicode: { async context() { return { workspace: '/history/race', contextKey: 'history-race' } } },
  })
  assert.deepEqual(reopened.recentOpened.map((item) => item.path), ['newer.html'])
})

test('project loader stops generated filesystem callbacks after disposal', async () => {
  let received
  let cleanupCalls = 0
  const loader = await createProjectPanelLoader({
    loadModule: async () => ({
      mount(_root, nextContext) {
        received = nextContext
        return () => { cleanupCalls += 1 }
      },
    }),
  })()
  const calls = []
  const cleanup = loader.mount({}, {
    workspace: '/work/current',
    contextKey: 'context-current',
    sessionId: 'session-current',
    aicode: {
      async context() { return { workspace: '/work/current', contextKey: 'context-current' } },
      fs: {
        async stat(...args) { calls.push(args); return { exists: true, isDir: true } },
        async list(...args) { calls.push(args); return { entries: [] } },
      },
      chat: { async sendMessage() { return { accepted: true } } },
    },
  })
  cleanup()
  assert.equal(cleanupCalls, 1)
  assert.deepEqual(await received.onBrowseFiles({ path: '/work/current' }), [])
  assert.deepEqual(calls, [])
})
