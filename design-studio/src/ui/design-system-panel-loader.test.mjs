import assert from 'node:assert/strict'
import test from 'node:test'

import { createDesignSystemPanelLoader, extractPageDesign } from './design-system-panel-loader.mjs'

const preview = `<!doctype html><html><head>
<style>
:root { --page-bg: #f7f8fa; --brand: oklch(62% .19 252); --space-unit: 8px; }
.card { color: #172033; background: linear-gradient(90deg, #fff, rgb(20 40 60)); border-color: var(--brand); }
@media (min-width: 700px) { :root { --wide-gap: 24px; } .card { color: white; } }
/* :root { --ignored: #000; } */
</style></head><body><main style="--inline-accent: #fa0; color: #121212">Secret preview text</main>
<script>const text = ':root { --script-only: red; }'</script></body></html>`

const scope = {
  workspace: '/work/demo',
  contextKey: 'ctx-design',
  sessionId: 'session-design',
}

async function mountWithContext(context, featureMount = (_root, nextContext) => nextContext) {
  let received
  const loader = await createDesignSystemPanelLoader({
    loadModule: async () => ({
      mount(root, nextContext) {
        received = nextContext
        return featureMount(root, nextContext)
      },
    }),
  })()
  const instance = loader.mount({}, context)
  return { received, instance }
}

test('loader defaults to the design-system UI and rejects a missing mount export', async () => {
  assert.match(createDesignSystemPanelLoader.toString(), /features\/design-system\/index\.mjs/)
  await assert.rejects(
    createDesignSystemPanelLoader({ loadModule: async () => ({}) })(),
    /design-system mount export/,
  )
})

test('extracts real custom properties and CSS colors from style rules and inline styles', () => {
  const result = extractPageDesign(preview)
  assert.equal(result.available, true)
  assert.deepEqual(result.variables.map(({ name }) => name), ['--page-bg', '--brand', '--space-unit', '--wide-gap', '--inline-accent'])
  assert.equal(result.variables.find(({ name }) => name === '--brand').value, 'oklch(62% .19 252)')
  assert.equal(result.variables.some(({ name }) => name === '--ignored' || name === '--script-only'), false)
  assert.ok(result.colors.some(({ value }) => value === '#172033'))
  assert.ok(result.colors.some(({ value }) => value === '#ffffff'))
  assert.ok(result.colors.some(({ value }) => value === '#ffaa00'))
  assert.ok(result.colors.some(({ value }) => value === 'white'))
})

test('returns readable empty data for absent, invalid, or oversized preview input', () => {
  assert.deepEqual(extractPageDesign(''), { available: false, variables: [], colors: [] })
  assert.deepEqual(extractPageDesign('<style>:root { --bad: url(https://example.invalid); }</style>'), {
    available: true,
    variables: [{ name: '--bad', value: 'url(https://example.invalid)', isColor: false }],
    colors: [],
  })
  assert.equal(extractPageDesign('x'.repeat(2 * 1024 * 1024 + 1)).available, false)
})

test('passes the current preview snapshot and basename to the design feature while retaining external callbacks', async () => {
  const supplied = () => 'external-request'
  const refresh = () => ({ available: false, variables: [], colors: [] })
  const { received } = await mountWithContext({
    ...scope,
    getCurrentPreviewHtml() { return preview },
    getCurrentPreviewSource() { return { kind: 'file', url: '/work/demo/src/home.html?rev=2' } },
    callbacks: { onSendPageDesignRequest: supplied, onRefreshPageDesign: refresh },
  })

  assert.deepEqual(received.pageDesign.variables.map(({ name }) => name), extractPageDesign(preview).variables.map(({ name }) => name))
  assert.equal(received.pageDesign.fileName, 'home.html')
  assert.equal(received.callbacks.onSendPageDesignRequest(), 'external-request')
  assert.deepEqual(received.callbacks.onRefreshPageDesign(), { available: false, variables: [], colors: [] })
})

test('sends only checked changes and the current filename, and reports accepted as queued only', async () => {
  const calls = []
  const { received } = await mountWithContext({
    ...scope,
    getCurrentPreviewHtml() { return `${preview}<p>private page body not for the conversation</p>` },
    getCurrentPreviewSource() { return { url: '/work/demo/src/home.html' } },
    aicode: {
      async context() { return { ...scope, visible: true } },
      chat: {
        async sendMessage(sessionId, message) {
          calls.push({ sessionId, message })
          return { accepted: true, sessionId }
        },
      },
    },
  })

  const result = await received.onSendPageDesignRequest({
    action: 'anything-else-is-ignored',
    changes: [{ name: '--brand', value: '#334455' }],
    preview,
    html: preview,
  })
  assert.deepEqual(result, { status: 'queued', service: 'ai-session', accepted: true })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].sessionId, scope.sessionId)
  assert.ok(calls[0].message.includes('"home.html"'))
  assert.ok(calls[0].message.includes(JSON.stringify([{ name: '--brand', value: '#334455' }])))
  assert.doesNotMatch(calls[0].message, /private page body|Secret preview text|--page-bg|"html"|"preview"/)
  assert.match(calls[0].message, /仅表示请求已排队/)
})

test('rejects an invalid change payload before sending', async () => {
  let sendCount = 0
  const { received } = await mountWithContext({
    ...scope,
    aicode: {
      async context() { return { ...scope, visible: true } },
      chat: { async sendMessage() { sendCount += 1; return { accepted: true } } },
    },
  })
  for (const changes of [
    [],
    [{ name: '--x; color', value: 'red' }],
    [{ name: '--x', value: 'red; color: blue' }],
    [{ name: '--x', value: 'url(https://private.invalid)' }],
    [{ name: '--x', value: 'red' }, { name: '--x', value: 'blue' }],
  ]) {
    await assert.rejects(received.onSendPageDesignRequest({ changes }))
  }
  assert.equal(sendCount, 0)
})

test('rechecks workspace, context, session and visibility before submitting', async () => {
  for (const current of [
    { ...scope, workspace: '/work/other', visible: true },
    { ...scope, contextKey: 'ctx-other', visible: true },
    { ...scope, sessionId: 'session-other', visible: true },
    { ...scope, visible: false },
    { workspace: scope.workspace, contextKey: scope.contextKey, visible: true },
  ]) {
    let sendCount = 0
    const { received } = await mountWithContext({
      ...scope,
      aicode: {
        async context() { return current },
        chat: { async sendMessage() { sendCount += 1; return { accepted: true } } },
      },
    })
    await assert.rejects(received.onSendPageDesignRequest({ changes: [{ name: '--brand', value: '#334455' }] }))
    assert.equal(sendCount, 0)
  }
})

test('does not offer sending without a complete active session, and rejects host declines or mismatches', async () => {
  const { received } = await mountWithContext({ ...scope, sessionId: '' })
  assert.equal(received.onSendPageDesignRequest, undefined)

  for (const response of [{ accepted: false }, { accepted: true, sessionId: 'another-session' }]) {
    const { received: rejected } = await mountWithContext({
      ...scope,
      aicode: {
        async context() { return { ...scope, visible: true } },
        chat: { async sendMessage() { return response } },
      },
    })
    await assert.rejects(rejected.onSendPageDesignRequest({ changes: [{ name: '--brand', value: '#334455' }] }), /未接受/)
  }
})

test('requires re-reading when the current preview or file changes after extraction', async () => {
  let html = '<style>:root { --brand: #123456 }</style>'
  let sendCount = 0
  const { received } = await mountWithContext({
    ...scope,
    getCurrentPreviewHtml() { return html },
    getCurrentPreviewSource() { return { url: '/work/demo/home.html' } },
    aicode: {
      async context() { return { ...scope, visible: true } },
      chat: { async sendMessage() { sendCount += 1; return { accepted: true } } },
    },
  })
  html = '<style>:root { --brand: #445566 }</style>'
  await assert.rejects(
    received.onSendPageDesignRequest({ changes: [{ name: '--brand', value: '#778899' }] }),
    /重新读取页面样式/,
  )
  assert.equal(sendCount, 0)
  const refreshed = received.onRefreshPageDesign()
  assert.equal(refreshed.variables[0].value, '#445566')
  const queued = await received.onSendPageDesignRequest({ changes: [{ name: '--brand', value: '#778899' }] })
  assert.equal(queued.status, 'queued')
  assert.equal(sendCount, 1)
})

test('checks disposal after asynchronous scope validation before sending', async () => {
  let resumeContext
  let sendCount = 0
  const waiting = new Promise((resolve) => { resumeContext = resolve })
  const { received, instance } = await mountWithContext({
    ...scope,
    aicode: {
      async context() { await waiting; return { ...scope, visible: true } },
      chat: { async sendMessage() { sendCount += 1; return { accepted: true } } },
    },
  })
  const pending = received.onSendPageDesignRequest({ changes: [{ name: '--brand', value: '#334455' }] })
  instance()
  resumeContext()
  await assert.rejects(pending, /卸载/)
  assert.equal(sendCount, 0)
})

test('reloads page design through the current preview and prevents refresh after unload', async () => {
  let html = '<style>:root { --first: #112233 }</style>'
  const { received, instance } = await mountWithContext({
    ...scope,
    getCurrentPreviewHtml() { return html },
    getCurrentPreviewSource() { return { url: '/work/demo/first.html' } },
  })
  assert.equal(received.pageDesign.variables[0].name, '--first')
  html = '<style>:root { --second: #445566 }</style>'
  assert.equal(received.onRefreshPageDesign().variables[0].name, '--second')
  instance()
  assert.throws(() => received.onRefreshPageDesign(), /卸载/)
})
