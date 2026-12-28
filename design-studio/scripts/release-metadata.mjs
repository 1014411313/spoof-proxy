import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { open, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const vendorRoot = resolve(projectRoot, 'vendor/dsh-design-studio')

async function main() {
  if (process.argv.length !== 3 || !process.argv[2]) {
    throw new Error('用法：node scripts/release-metadata.mjs <不存在的临时JSON路径>')
  }

  const outputPath = resolve(process.argv[2])
  const packagePath = resolve(vendorRoot, 'package.json')
  const licensePath = resolve(vendorRoot, 'LICENSE')
  const packageJson = JSON.parse(await readFile(packagePath, 'utf8'))
  const licenseContent = await readFile(licensePath)

  if (typeof packageJson.name !== 'string' || !packageJson.name.trim()) {
    throw new Error(`${packagePath} 缺少有效的 name`)
  }
  if (typeof packageJson.version !== 'string' || !packageJson.version.trim()) {
    throw new Error(`${packagePath} 缺少有效的 version`)
  }
  if (typeof packageJson.license !== 'string' || !packageJson.license.trim()) {
    throw new Error(`${packagePath} 缺少有效的 license`)
  }
  if (!licenseContent.toString('utf8').trim()) {
    throw new Error(`${licensePath} 为空`)
  }

  const { stdout: repositoryRootOutput } = await execFileAsync(
    'git',
    ['-C', vendorRoot, 'rev-parse', '--show-toplevel'],
    { encoding: 'utf8' },
  )
  if (resolve(repositoryRootOutput.trim()) !== vendorRoot) {
    throw new Error(`${vendorRoot} 不是独立的 Git 仓库根目录`)
  }

  const { stdout: statusOutput } = await execFileAsync(
    'git',
    ['-C', vendorRoot, 'status', '--porcelain', '--untracked-files=all'],
    { encoding: 'utf8' },
  )
  if (statusOutput.trim()) {
    throw new Error(`${vendorRoot} 工作区不干净；请先检查并固定上游内容`)
  }

  const { stdout: commitOutput } = await execFileAsync(
    'git',
    ['-C', vendorRoot, 'rev-parse', '--verify', 'HEAD^{commit}'],
    { encoding: 'utf8' },
  )
  const commit = commitOutput.trim()
  if (!/^[0-9a-f]{40,64}$/i.test(commit)) {
    throw new Error(`无法读取有效的上游提交 ID：${commit}`)
  }

  const metadata = {
    schemaVersion: 1,
    vendor: {
      name: packageJson.name,
      version: packageJson.version,
      commit,
      license: packageJson.license,
      licenseFile: 'LICENSE',
      licenseSha256: createHash('sha256').update(licenseContent).digest('hex'),
    },
  }
  const json = `${JSON.stringify(metadata, null, 2)}\n`

  let output
  try {
    output = await open(outputPath, 'wx', 0o600)
    await output.writeFile(json, 'utf8')
    await output.sync()
    await output.chmod(0o444)
  } finally {
    await output?.close()
  }

  process.stdout.write(`已写入只读元数据：${outputPath}\n`)
}

main().catch((error) => {
  process.stderr.write(`release-metadata: ${error.message}\n`)
  process.exitCode = 1
})
