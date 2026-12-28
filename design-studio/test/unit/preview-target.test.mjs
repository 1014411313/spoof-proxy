import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PreviewTargetError,
  parseDevServerTarget,
  resolveResourceUrl,
} from '../../src/preview-target/index.mjs'

function expectTargetError(operation, code) {
  assert.throws(operation, (error) => error instanceof PreviewTargetError && error.code === code)
}

test('local preview server parsing accepts loopback targets and rejects external or invalid ports', () => {
  const target = parseDevServerTarget('http://localhost:5173/account?mode=preview#top')
  assert.equal(target.kind, 'proxy')
  assert.equal(target.port, 5173)
  assert.equal(target.pathname, '/account?mode=preview')
  assert.equal(target.hash, '#top')
  assert.equal(parseDevServerTarget(4321).url, 'http://localhost:4321/')
  expectTargetError(() => parseDevServerTarget('https://example.com:5173'), 'non-local-server')
  expectTargetError(() => parseDevServerTarget('http://localhost:65536'), 'invalid-port')
  expectTargetError(() => parseDevServerTarget('http://localhost:5173/%2e%2e/.env'), 'unsafe-server-path')
})

test('preview resource URLs resolve within a design root while preserving query and fragment', async () => {
  const options = { root: '/work/design', page: 'screens/home.html' }
  const local = await resolveResourceUrl('assets/logo.svg?v=2#mark', options)
  assert.equal(local.kind, 'local')
  assert.equal(local.path, '/work/design/screens/assets/logo.svg')
  assert.equal(local.relativePath, 'screens/assets/logo.svg')
  assert.equal(local.query, '?v=2')
  assert.equal(local.hash, '#mark')
  assert.equal((await resolveResourceUrl('https://cdn.example/logo.svg', options)).kind, 'external')
  assert.equal((await resolveResourceUrl('?view=full', options)).relativePath, 'screens/home.html')
})

test('preview resource URL validation blocks traversal, sensitive files and active protocols', async () => {
  const options = { root: '/work/design', page: 'screens/home.html' }
  await assert.rejects(resolveResourceUrl('../../../../secret.txt', options), (error) => error.code === 'resource-out-of-scope')
  await assert.rejects(resolveResourceUrl('/.git/config', options), (error) => error.code === 'hidden-sensitive-path')
  await assert.rejects(resolveResourceUrl('javascript:alert(1)', options), (error) => error.code === 'unsafe-resource-url')
  await assert.rejects(resolveResourceUrl('assets\\logo.svg', options), (error) => error.code === 'invalid-resource-url')
})
