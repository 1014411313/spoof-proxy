import { createAiCodeHost, RUNTIME_LIMITS } from './host'
import { decodeBase64, encodeBase64, splitBytes } from './binary'
import { readWorkspaceContext } from './context'
import { asRuntimeError, RuntimeError } from './errors'
import { createHandlerRegistry, registerJsonRpcHandlers } from './handlers'
import { WorkspacePathGuard } from './path'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function assertEqual(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`)
}

async function expectCode(action: () => unknown | Promise<unknown>, code: string): Promise<void> {
  try {
    await action()
  } catch (error) {
    const runtimeError = asRuntimeError(error)
    assertEqual(runtimeError.code, code, 'unexpected error code')
    assert(typeof runtimeError.message === 'string' && runtimeError.message.length > 0, 'missing error message')
    return
  }
  throw new Error(`expected ${code} error`)
}

function testContextAndPathGuard(): void {
  const context = readWorkspaceContext({
    env: { AICODE_WORKSPACE: '/work/project', AICODE_DESIGN_ROOT: 'design' },
  })
  assertEqual(context.workspaceRoot, '/work/project', 'workspace root')
  assertEqual(context.designRoot, '/work/project/design', 'design root')
  const paths = new WorkspacePathGuard(context.designRoot)
  assertEqual(paths.resolve('screens/home.html'), '/work/project/design/screens/home.html', 'relative path')
  assertEqual(paths.resolve('/work/project/design/assets/logo.svg'), '/work/project/design/assets/logo.svg', 'absolute path')
  for (const input of ['../escape', 'screens/../../escape', '.git/config', '.aicode/state.json', 'src/.env', '/work/private/file']) {
    let rejected = false
    try {
      paths.resolve(input)
    } catch (error) {
      rejected = error instanceof RuntimeError && error.code === 'INVALID_PATH'
    }
    assert(rejected, `unsafe path should be rejected: ${input}`)
  }
  let badDesignRoot = false
  try {
    readWorkspaceContext({ workspaceRoot: '/work/project', designRoot: '../escape' })
  } catch (error) {
    badDesignRoot = error instanceof RuntimeError && error.code === 'INVALID_WORKSPACE_CONTEXT'
  }
  assert(badDesignRoot, 'design root outside workspace should fail')
  let hiddenDesignRoot = false
  try {
    readWorkspaceContext({ workspaceRoot: '/work/project', designRoot: '.hidden/design' })
  } catch (error) {
    hiddenDesignRoot = error instanceof RuntimeError && error.code === 'INVALID_WORKSPACE_CONTEXT'
  }
  assert(hiddenDesignRoot, 'hidden design root should fail')
  let contextOutsideRoot = false
  try {
    createAiCodeHost({
      context: {
        workspaceRoot: '/work/project',
        designRoot: '/work/outside',
        workspaceName: null,
        contextKey: null,
        home: null,
        dataDir: null,
      },
      hostCall: async <T>(): Promise<T> => null as T,
    })
  } catch (error) {
    contextOutsideRoot = error instanceof RuntimeError && error.code === 'INVALID_WORKSPACE_CONTEXT'
  }
  assert(contextOutsideRoot, 'injected context must be validated')
}

function testBase64AndSplit(): void {
  for (const bytes of [new Uint8Array(0), new Uint8Array([0]), new Uint8Array([0, 1]), new Uint8Array([0, 1, 2, 253, 254, 255])]) {
    assert(decodeBase64(encodeBase64(bytes)).every((value, index) => value === bytes[index]), 'base64 round trip')
  }
  let invalidBase64 = false
  try {
    decodeBase64('%%%')
  } catch (error) {
    invalidBase64 = error instanceof RuntimeError && error.code === 'HOST_INVALID_RESPONSE'
  }
  assert(invalidBase64, 'invalid base64 should fail')
  const chunks = splitBytes(new Uint8Array([1, 2, 3, 4, 5]), 2)
  assertEqual(chunks.length, 3, 'chunk count')
  assertEqual(chunks[2].length, 1, 'tail chunk size')
}

async function testHostOperations(): Promise<void> {
  const files = new Map<string, Uint8Array>()
  const textFiles = new Map<string, string>()
  const directories = new Set(['/', '/work', '/work/design'])
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  const hostCall = async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
    calls.push({ method, params })
    const path = String(params.path ?? '')
    if (method === 'host.fs.stat') {
      const bytes = files.get(path)
      const isDir = directories.has(path)
      return {
        exists: bytes !== undefined || isDir,
        isDir,
        size: bytes?.byteLength ?? 0,
        isSymlink: false,
      } as T
    }
    if (method === 'host.fs.mkdir') {
      directories.add(path)
      return null as T
    }
    if (method === 'host.fs.list') return { entries: [{ name: 'notes.txt', isDir: false, size: 3, isSymlink: false }] } as T
    if (method === 'host.fs.write') {
      const text = String(params.content)
      textFiles.set(path, text)
      files.set(path, new Uint8Array(text.length))
      return null as T
    }
    if (method === 'host.fs.read') {
      const content = textFiles.get(path) ?? ''
      let size = 0
      for (const character of content) size += character.codePointAt(0)! > 0xffff ? 4 : character.charCodeAt(0) > 0x7ff ? 3 : character.charCodeAt(0) > 0x7f ? 2 : 1
      return { content, size } as T
    }
    if (method === 'host.fs.writeBinary') {
      const content = decodeBase64(params.base64)
      const offset = Number(params.offset ?? 0)
      const current = params.truncate === true ? new Uint8Array(0) : files.get(path) ?? new Uint8Array(0)
      const output = new Uint8Array(Math.max(current.byteLength, offset + content.byteLength))
      output.set(current)
      output.set(content, offset)
      files.set(path, output)
      return null as T
    }
    if (method === 'host.fs.readBinary') {
      const bytes = files.get(path) ?? new Uint8Array(0)
      const offset = Number(params.offset ?? 0)
      const length = Number(params.length ?? bytes.byteLength)
      return { base64: encodeBase64(bytes.slice(offset, offset + length)), size: bytes.byteLength } as T
    }
    if (method === 'host.fs.rename') {
      const from = String(params.from)
      const to = String(params.to)
      const bytes = files.get(from)
      if (!bytes) throw new RuntimeError('NOT_FOUND', 'temporary missing')
      files.set(to, bytes)
      files.delete(from)
      return null as T
    }
    if (method === 'host.fs.delete') {
      files.delete(path)
      return null as T
    }
    if (method === 'host.notify' || method === 'host.log') return null as T
    throw new RuntimeError('METHOD_UNKNOWN', method)
  }
  const host = createAiCodeHost({ workspaceRoot: '/work', designRoot: 'design', hostCall })
  await host.writeText('state/hello.txt', '你好')
  const text = await host.readText('state/hello.txt')
  assertEqual(text.content, '你好', 'text content')
  assertEqual(text.size, 6, 'utf8 size')
  const entries = await host.list('.')
  assertEqual(entries[0].name, 'notes.txt', 'directory listing')
  assertEqual(entries.length, 1, 'directory listing count')
  await host.notify('Title', 'Body', 'design')
  await host.log('info', 'ready', 'test')
  assert(calls.some(({ method }) => method === 'host.notify'), 'notify bridge call')
  assert(calls.some(({ method }) => method === 'host.log'), 'log bridge call')

  const large = new Uint8Array(400 * 1024 + 37)
  for (let index = 0; index < large.length; index += 1) large[index] = index % 251
  const chunkSize = 32 * 1024
  const frames = splitBytes(large, chunkSize)
  await host.writeBinaryChunkStream('assets/large.bin', (async function* () {
    for (const frame of frames) yield frame
  })(), { chunkSize, maxBytes: 512 * 1024 })
  const chunks = await host.readBinaryChunks('assets/large.bin', { chunkSize, maxBytes: 512 * 1024 })
  const chunkedLength = chunks.reduce((total, chunk) => total + chunk.length, 0)
  assertEqual(chunkedLength, large.length, 'chunked binary size')
  assert(chunks.every((chunk, chunkIndex) => chunk.every((value, byteIndex) => value === large[chunkIndex * chunkSize + byteIndex])), 'chunked binary content')
  assertEqual(chunks.length, Math.ceil(large.length / chunkSize), 'read chunk count')
  assert(calls.some(({ method }) => method === 'host.fs.readBinary'), 'read chunks use host adapter')
  assert(calls.some(({ method }) => method === 'host.fs.writeBinary'), 'write chunks use host adapter')

  const tooLarge = 'a'.repeat(RUNTIME_LIMITS.maxTextWriteBytes + 1)
  await expectCode(() => host.writeText('state/too-large.txt', tooLarge), 'TOO_LARGE')
  await expectCode(() => host.writeBinaryChunks('state/too-large.bin', new Uint8Array(RUNTIME_LIMITS.maxBinaryWriteBytes + 1)), 'TOO_LARGE')
  await expectCode(() => host.readBinaryChunks('assets/large.bin', { maxBytes: 600 * 1024 }), 'INVALID_INPUT')
  await expectCode(() => host.readText('../secret'), 'INVALID_PATH')
  await expectCode(() => host.stat('.env'), 'INVALID_PATH')

  const symlinkHost = createAiCodeHost({
    workspaceRoot: '/work',
    designRoot: 'design',
    hostCall: async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
      if (method === 'host.fs.stat') return { exists: true, isDir: false, size: 5, isSymlink: true } as T
      throw new Error(`unexpected ${method} ${String(params.path)}`)
    },
  })
  await expectCode(() => symlinkHost.readText('linked.txt'), 'SYMLINK_UNCONFIRMED')

  const unknownSymlinkHost = createAiCodeHost({
    workspaceRoot: '/work',
    designRoot: 'design',
    hostCall: async <T>(method: string): Promise<T> => {
      if (method === 'host.fs.stat') return { exists: true, isDir: false, size: 2 } as T
      throw new Error(`unexpected ${method}`)
    },
  })
  await expectCode(() => unknownSymlinkHost.readText('unknown.txt'), 'SYMLINK_UNCONFIRMED')

  const badSizeHost = createAiCodeHost({
    workspaceRoot: '/work',
    designRoot: 'design',
    hostCall: async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
      if (method === 'host.fs.stat') {
        const path = String(params.path ?? '')
        if (path === '/' || path === '/work' || path === '/work/design') return { exists: true, isDir: true, size: 0, isSymlink: false } as T
        return { exists: true, isDir: false, size: 1, isSymlink: false } as T
      }
      if (method === 'host.fs.read') return { content: 'abc', size: 1 } as T
      throw new RuntimeError('METHOD_UNKNOWN', method)
    },
  })
  await expectCode(() => badSizeHost.readText('state.txt'), 'HOST_INVALID_RESPONSE')
}

async function testRegistration(): Promise<void> {
  const nullHostCall = async <T>(): Promise<T> => null as T
  const handlers = createHandlerRegistry({
    'studio.health': async (args) => ({ ok: true, seen: args.value }),
  }, createAiCodeHost({ workspaceRoot: '/work', designRoot: 'design', hostCall: nullHostCall }))
  const result = await handlers['studio.health']({ value: 7 })
  assert((result as { ok: boolean }).ok, 'handler return')
  const runtime = registerJsonRpcHandlers({
    'studio.echo': async (args) => args.text,
  }, {
    workspaceRoot: '/work',
    designRoot: 'design',
    hostCall: nullHostCall,
    definePlugin: ({ handlers: registered }) => {
      assert(typeof registered['studio.echo'] === 'function', 'SDK handler registered')
    },
  })
  assert(typeof runtime.handlers['studio.echo'] === 'function', 'runtime exposes registered handlers')
  let invalidArgs = false
  try {
    const handler = runtime.handlers['studio.echo'] as unknown as (args: unknown) => unknown
    await handler('not an object')
  } catch (error) {
    invalidArgs = error instanceof RuntimeError && error.code === 'INVALID_INPUT'
  }
  assert(invalidArgs, 'JSON-RPC handler rejects non-object args')
}

export async function runRuntimeTests(): Promise<void> {
  testContextAndPathGuard()
  testBase64AndSplit()
  await testHostOperations()
  await testRegistration()
}

void runRuntimeTests()
  .then(() => {
    const processValue = (globalThis as { process?: { stdout?: { write: (value: string) => void } } }).process
    processValue?.stdout?.write('runtime tests passed\n')
  })
  .catch((error) => {
    const processValue = (globalThis as { process?: { exitCode?: number; stderr?: { write: (value: string) => void } } }).process
    processValue?.stderr?.write(`runtime tests failed: ${error instanceof Error ? error.message : String(error)}\n`)
    if (processValue) processValue.exitCode = 1
  })
