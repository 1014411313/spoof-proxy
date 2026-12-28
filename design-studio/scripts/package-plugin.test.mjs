import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { packagePlugin } from './package-plugin.mjs'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

async function filesUnder(root) {
  const output = new Map()
  async function visit(directory, prefix = '') {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      const target = path.join(directory, entry.name)
      if (entry.isDirectory()) await visit(target, relative)
      else if (entry.isFile()) {
        const content = await readFile(target)
        output.set(relative, createHash('sha256').update(content).digest('hex'))
      }
    }
  }
  await visit(root)
  return output
}

function zipEntries(archive) {
  const result = spawnSync('unzip', ['-Z1', archive], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim().split(/\r?\n/).filter(Boolean)
}

test('creates a deterministic whitelist ZIP and refuses to overwrite it', async t => {
  const parent = await mkdtemp('/tmp/aicode-package-plugin-')
  t.after(() => rm(parent, { recursive: true, force: true }))
  const before = await filesUnder(path.join(projectRoot, 'dist'))
  const first = path.join(parent, 'first.zip')
  const second = path.join(parent, 'second.zip')
  const packaged = await packagePlugin({ root: projectRoot, output: first })
  const firstBytes = await readFile(first)
  const firstEntries = zipEntries(first)

  assert.equal(firstEntries.length, packaged.fileCount)
  assert.deepEqual(firstEntries, [...packaged.files])
  assert.deepEqual(
    firstEntries.filter(entry => entry.startsWith('dist/')).sort(),
    [...before.keys()].map(relative => `dist/${relative}`).sort(),
  )
  assert.deepEqual(
    firstEntries.filter(entry => entry.startsWith('schemas/')).sort(),
    [...(await filesUnder(path.join(projectRoot, 'schemas'))).keys()].map(relative => `schemas/${relative}`).sort(),
  )
  assert.ok(firstEntries.includes('plugin.json'))
  assert.deepEqual(firstEntries.filter(entry => entry.startsWith('icons/')), ['icons/design-studio.png'])
  assert.ok(firstEntries.includes('LICENSE'))
  assert.ok(firstEntries.includes('THIRD_PARTY_NOTICES.md'))
  assert.ok(firstEntries.includes('dist/main.js'))
  assert.ok(firstEntries.includes('dist/assets/data/icons-index.json'))
  assert.ok(firstEntries.includes('dist/assets/data/icons-builtin.json'))
  assert.ok(firstEntries.includes('dist/assets/data/styles.json'))
  assert.ok(firstEntries.includes('dist/assets/data/photos-index.json'))
  assert.ok(firstEntries.includes('dist/assets/data/motion.json'))
  assert.ok(firstEntries.includes('schemas/health.input.json'))
  assert.ok(firstEntries.includes('dist/skills/ui-design/SKILL.md'))
  const mainSource = await readFile(path.join(projectRoot, 'dist/main.js'), 'utf8')
  const dataManifest = JSON.parse(await readFile(path.join(projectRoot, 'dist/assets/data/manifest.json'), 'utf8'))
  const componentSourceExpected = (
    /(?:createOfflineDesignComponentService|offline[-_]design[-_]components(?:\.js)?)/i.test(mainSource)
    && /components-source\.json/i.test(mainSource)
  ) || JSON.stringify(dataManifest).includes('components-source.json')
  assert.equal(firstEntries.includes('dist/assets/data/components-source.json'), componentSourceExpected)
  assert.ok(!firstEntries.some(entry => entry === 'skills' || entry.startsWith('skills/')))
  assert.ok(!firstEntries.some(entry => /^(?:src|vendor|node_modules|test|docs|package-lock\.json)(?:\/|$)/.test(entry)))
  assert.ok(firstEntries.every(entry => !entry.endsWith('/')))

  const after = await filesUnder(path.join(projectRoot, 'dist'))
  assert.deepEqual(after, before)

  const repeated = await packagePlugin({ root: projectRoot, output: second })
  assert.deepEqual(await readFile(second), firstBytes)
  assert.deepEqual(zipEntries(second), repeated.files)

  await writeFile(path.join(parent, 'collision.zip'), 'keep this archive')
  await assert.rejects(
    packagePlugin({ root: projectRoot, output: path.join(parent, 'collision.zip') }),
    /输出目标已存在，不覆盖/,
  )
  assert.equal(await readFile(path.join(parent, 'collision.zip'), 'utf8'), 'keep this archive')
})

test('requires an explicit output path', async () => {
  const result = spawnSync(process.execPath, [path.join(projectRoot, 'scripts/package-plugin.mjs')], {
    cwd: projectRoot,
    encoding: 'utf8',
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /必须显式指定 ZIP 输出路径/)
})

test('rejects an invalid root and non-ZIP output path', async () => {
  const parent = await mkdtemp('/tmp/aicode-package-plugin-path-')
  try {
    await assert.rejects(
      packagePlugin({ root: path.join(projectRoot, 'does-not-exist'), output: path.join(parent, 'out.zip') }),
      /项目根目录不存在/,
    )
    await assert.rejects(
      packagePlugin({ root: projectRoot, output: path.join(parent, 'out.tar') }),
      /输出路径必须以 \.zip 结尾/,
    )
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
})
