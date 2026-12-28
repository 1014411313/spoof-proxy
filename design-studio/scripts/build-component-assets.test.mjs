import assert from 'node:assert/strict'
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { buildComponentAssets, COMPONENT_ASSET_LIMITS } from './build-component-assets.mjs'

const workspace = path.resolve(new URL('../', import.meta.url).pathname)
const catalog = JSON.parse(await readFile(path.join(workspace, 'src/assets/data/motion.json'), 'utf8'))
const packageJson = await readFile(path.join(workspace, 'vendor/dsh-design-studio/package.json'), 'utf8')
const licenseText = await readFile(path.join(workspace, 'vendor/dsh-design-studio/LICENSE'), 'utf8')
const noticesText = await readFile(path.join(workspace, 'vendor/dsh-design-studio/THIRD_PARTY_NOTICES.md'), 'utf8')
const first = catalog.components.find((item) => item.id === 'like-jelly')
const firstHtml = await readFile(path.join(workspace, 'vendor/dsh-design-studio/assets/motion/like-jelly.html'), 'utf8')

async function fixture(t, options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'design-component-build-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const motionDir = path.join(root, 'vendor/dsh-design-studio/assets/motion')
  const dataDir = path.join(root, 'src/assets/data')
  await mkdir(motionDir, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  await writeFile(path.join(dataDir, 'motion.json'), JSON.stringify({ format: 1, components: options.components ?? [first] }))
  await writeFile(path.join(root, 'vendor/dsh-design-studio/package.json'), packageJson)
  await writeFile(path.join(root, 'vendor/dsh-design-studio/LICENSE'), licenseText)
  await writeFile(path.join(root, 'vendor/dsh-design-studio/THIRD_PARTY_NOTICES.md'), noticesText)
  if (!options.omitSource) await writeFile(path.join(motionDir, `${first.id}.html`), options.source ?? firstHtml)
  return root
}

test('builds only a static, allowlisted-source fixture and embeds real project notices and license', async (t) => {
  const root = await fixture(t)
  const output = await buildComponentAssets({ root })
  const data = JSON.parse(await readFile(output.path, 'utf8'))
  assert.equal(output.count, 1)
  assert.equal(data.components[0].id, first.id)
  assert.equal(data.components[0].meta.source, null)
  assert.match(data.components[0].css, /果冻点赞/)
  assert.equal(data.components[0].js, '')
  assert.equal(data.upstream.license, 'MIT')
  assert.equal(data.upstream.licenseText, licenseText)
  assert.equal(data.upstream.notices, noticesText)
  assert.ok(output.bytes > 0 && output.bytes <= COMPONENT_ASSET_LIMITS.outputBytes)
  assert.equal((await lstat(output.path)).isFile(), true)
})

test('rejects a path-shaped component ID before trying to read its source file', async (t) => {
  const root = await fixture(t, { components: [{ ...first, id: '../motion/like-jelly' }] })
  await assert.rejects(buildComponentAssets({ root }), { code: 'COMPONENT_CATALOG_INVALID' })
})

test('rejects symlinked source files and refuses an unlinked replacement for a missing source', async (t) => {
  const root = await fixture(t, { omitSource: true })
  const sourcePath = path.join(root, 'vendor/dsh-design-studio/assets/motion/like-jelly.html')
  await symlink(path.join(workspace, 'vendor/dsh-design-studio/assets/motion/like-jelly.html'), sourcePath)
  await assert.rejects(buildComponentAssets({ root }), { code: 'COMPONENT_PATH_FORBIDDEN' })
})

test('rejects single-file and aggregate source byte limits', async (t) => {
  const oversized = 'x'.repeat(COMPONENT_ASSET_LIMITS.fileBytes + 1)
  const singleRoot = await fixture(t, { source: oversized })
  await assert.rejects(buildComponentAssets({ root: singleRoot }), { code: 'COMPONENT_SIZE_LIMIT' })

  const aggregate = []
  for (let index = 0; index < Math.ceil(COMPONENT_ASSET_LIMITS.totalFileBytes / Buffer.byteLength(firstHtml)); index += 1) {
    aggregate.push({ ...first, id: `component-${String(index).padStart(3, '0')}` })
  }
  const root = await fixture(t, { components: aggregate })
  const motionDir = path.join(root, 'vendor/dsh-design-studio/assets/motion')
  for (const meta of aggregate) await writeFile(path.join(motionDir, `${meta.id}.html`), firstHtml.replaceAll('like-jelly', meta.id))
  await assert.rejects(buildComponentAssets({ root }), { code: 'COMPONENT_SIZE_LIMIT' })
})

test('rejects output paths that traverse a symlink', async (t) => {
  const root = await fixture(t)
  const alias = path.join(root, 'output-link')
  await symlink(path.join(root, 'vendor/dsh-design-studio/assets/motion'), alias)
  await assert.rejects(buildComponentAssets({ root, outDir: path.join(alias, 'assets/data') }), { code: 'COMPONENT_PATH_FORBIDDEN' })
})

test('rejects source/catalog metadata mismatch rather than mixing component revisions', async (t) => {
  const root = await fixture(t)
  await writeFile(path.join(root, 'src/assets/data/motion.json'), JSON.stringify({ format: 1, components: [{ ...first, zh: 'not upstream' }] }))
  await assert.rejects(buildComponentAssets({ root }), { code: 'COMPONENT_METADATA_MISMATCH' })
})
