import assert from 'node:assert/strict'
import test from 'node:test'
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { browserRuntimeFiles, packagePlugin } from './package-plugin.mjs'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const checkScript = path.join(projectRoot, 'scripts/package-check.mjs')

async function fixture(t, { componentSource = false, manifestDeclaresComponentSource = false } = {}) {
  const parent = await mkdtemp('/tmp/aicode-package-check-')
  const root = path.join(parent, 'plugin')
  await mkdir(root, { recursive: true })
  await cp(path.join(projectRoot, 'plugin.json'), path.join(root, 'plugin.json'))
  await cp(path.join(projectRoot, 'icons'), path.join(root, 'icons'), { recursive: true })
  await cp(path.join(projectRoot, 'LICENSE'), path.join(root, 'LICENSE'))
  await cp(path.join(projectRoot, 'THIRD_PARTY_NOTICES.md'), path.join(root, 'THIRD_PARTY_NOTICES.md'))
  await cp(path.join(projectRoot, 'dist'), path.join(root, 'dist'), { recursive: true })
  await cp(path.join(projectRoot, 'schemas'), path.join(root, 'schemas'), { recursive: true })
  if (componentSource || manifestDeclaresComponentSource) {
    await writeFile(path.join(root, 'dist/assets/data/components-source.json'), '{"format":1,"components":[]}\n')
  }
  if (componentSource) {
    await writeFile(path.join(root, 'dist/main.js'), `${await readFile(path.join(root, 'dist/main.js'), 'utf8')}\nconst createOfflineDesignComponentService = () => 'components-source.json';\n`)
  }
  if (manifestDeclaresComponentSource) {
    const manifestPath = path.join(root, 'dist/assets/data/manifest.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    manifest.components = { source: { file: 'components-source.json' } }
    await writeFile(manifestPath, `${JSON.stringify(manifest)}\n`)
  }
  t.after(() => rm(parent, { recursive: true, force: true }))
  return { parent, root }
}

async function archiveFor(t, options = {}) {
  const fixtureRoot = await fixture(t, options)
  const archive = path.join(fixtureRoot.parent, 'package.zip')
  await packagePlugin({ root: fixtureRoot.root, output: archive })
  return { ...fixtureRoot, archive }
}

function packageCheck(root, archive) {
  return spawnSync(process.execPath, [checkScript, '--root', root, archive], {
    cwd: projectRoot,
    encoding: 'utf8',
  })
}

function removeZipEntries(archive, entries) {
  const result = spawnSync('zip', ['-q', '-d', archive, ...entries], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
}

test('validates a generated ZIP with root notices and every packaged runtime data entry', async t => {
  const { root, archive } = await archiveFor(t)
  const entries = spawnSync('unzip', ['-Z1', archive], { encoding: 'utf8' })
  assert.equal(entries.status, 0, entries.stderr)
  for (const relative of [
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
    'dist/assets/data/icons-index.json',
    'dist/assets/data/icons-builtin.json',
    'dist/assets/data/photos-index.json',
    'dist/assets/data/styles.json',
    'dist/assets/data/motion.json',
  ]) assert.ok(entries.stdout.includes(relative), `${relative} must be in the generated ZIP`)
  const result = packageCheck(root, archive)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /根目录许可证与版权声明: LICENSE 包内字节与工作区一致/)
  assert.match(result.stdout, /根目录许可证与版权声明: THIRD_PARTY_NOTICES\.md 包内字节与工作区一致/)
  assert.match(result.stdout, /数据闭包: \d+ 个运行时数据文件/)
})

test('keeps host and browser server files private but requires them in the ZIP', async t => {
  const { root, archive } = await archiveFor(t)
  const names = JSON.parse(await readFile(path.join(root, 'dist/browser/public.json'), 'utf8'))
  assert.deepEqual(names, [...new Set(names)].sort())
  for (const name of ['pages/studio.html', 'ui/browser-bridge.js', 'ui/browser-workbench.mjs', 'ui/browser-tools.mjs', 'features/new-design/index.mjs']) {
    assert.ok(names.includes(name), `expected public dependency: ${name}`)
  }
  assert.ok(!names.some(name => /^(?:browser\/|main\.js|skills\/|pages\/(?!studio\.html$)|ui\/studio-overlay\.mjs|assets\/data\/components-source\.json)|\.(?:test|spec)\./i.test(name)))
  const missing = ['dist/pages/studio-dock.html', 'dist/pages/studio-launch.css', 'dist/pages/studio-launch.js', 'dist/pages/studio-overlay.html', 'dist/browser/http.mjs', 'dist/browser/public.json', 'dist/ui/browser-bridge.js']
  removeZipEntries(archive, missing)
  const result = packageCheck(root, archive)
  assert.equal(result.status, 1)
  for (const name of missing) assert.ok(result.stderr.includes(`${name} 未打入 ZIP`), result.stderr)
})

test('rejects omitted public dependencies and private, test or unreferenced public entries', async t => {
  const { root } = await fixture(t)
  const manifest = path.join(root, 'dist/browser/public.json')
  const names = JSON.parse(await readFile(manifest, 'utf8'))
  for (const name of ['browser/http.mjs', 'ui/studio-overlay.mjs', 'ui/fixture.spec.js', 'ui/unused.js', 'pages/studio-launch.html', 'assets/data/components-source.json', 'main.js']) {
    await writeFile(manifest, JSON.stringify([...names, name]))
    await assert.rejects(browserRuntimeFiles(root), /禁止公开非前端资源|不能公开工作台依赖之外的文件/)
  }
  await writeFile(manifest, JSON.stringify(names.filter(name => name !== 'ui/browser-bridge.js')))
  await assert.rejects(browserRuntimeFiles(root), /public\.json 缺少 dist\/ui\/browser-bridge\.js/)
})

test('checks root copyright notices and rejects missing root notices in the archive', async t => {
  const { root, archive } = await archiveFor(t)
  removeZipEntries(archive, ['LICENSE', 'THIRD_PARTY_NOTICES.md'])
  const result = packageCheck(root, archive)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /清单引用包内文件: LICENSE 未打入 ZIP/)
  assert.match(result.stderr, /清单引用包内文件: THIRD_PARTY_NOTICES\.md 未打入 ZIP/)
})

test('reports each missing runtime data closure file by its concrete path', async t => {
  for (const file of ['icons-index.json', 'icons-builtin.json', 'styles.json', 'photos-index.json', 'motion.json']) {
    const { root, archive } = await archiveFor(t)
    removeZipEntries(archive, [`dist/assets/data/${file}`])
    const result = packageCheck(root, archive)
    assert.equal(result.status, 1, `${file}: ${result.stderr}`)
    assert.match(result.stderr, new RegExp(`数据闭包: dist/assets/data/${file} 未打入 ZIP`))
  }
})

test('requires components-source when an active asset agent source module references it', async t => {
  const { root, archive } = await archiveFor(t, { componentSource: true })
  const entries = spawnSync('unzip', ['-Z1', archive], { encoding: 'utf8' })
  assert.equal(entries.status, 0, entries.stderr)
  assert.ok(entries.stdout.includes('dist/assets/data/components-source.json'))
  removeZipEntries(archive, ['dist/assets/data/components-source.json'])
  const result = packageCheck(root, archive)
  assert.equal(result.status, 1)
  assert.ok(result.stderr.includes('数据闭包: dist/assets/data/components-source.json 未打入 ZIP'))
})

test('requires components-source when the data manifest declares it', async t => {
  const { root, archive } = await archiveFor(t, { manifestDeclaresComponentSource: true })
  const entries = spawnSync('unzip', ['-Z1', archive], { encoding: 'utf8' })
  assert.equal(entries.status, 0, entries.stderr)
  assert.ok(entries.stdout.includes('dist/assets/data/components-source.json'))
  removeZipEntries(archive, ['dist/assets/data/components-source.json'])
  const result = packageCheck(root, archive)
  assert.equal(result.status, 1)
  assert.ok(result.stderr.includes('数据闭包: dist/assets/data/components-source.json 未打入 ZIP'))
})

test('rejects a corrupt ZIP instead of treating static output as a pass', async t => {
  const { root, archive, parent } = await archiveFor(t)
  const corrupt = path.join(parent, 'corrupt.zip')
  const bytes = await readFile(archive)
  const size = (await stat(archive)).size
  await writeFile(corrupt, bytes.subarray(0, Math.max(0, size - 32)))
  const result = packageCheck(root, corrupt)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /ZIP 结构: unzip -tqq 失败/)
})
