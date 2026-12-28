import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(new URL('../../../package.json', import.meta.url))
const ts = require('typescript')
const workspace = fileURLToPath(new URL('../../../', import.meta.url))
const cache = new Map()

export async function importTypeScript(relativePath) {
  const filename = path.resolve(workspace, relativePath)
  const key = pathToFileURL(filename).href
  if (cache.has(key)) return cache.get(key)

  let source = await readFile(filename, 'utf8')
  const imports = [...source.matchAll(/from\s+(['"])(\.\/[^'"]+)\1/g)]
  for (const match of imports) {
    const specifier = match[2]
    const dependency = path.resolve(path.dirname(filename), specifier.endsWith('.ts') ? specifier : `${specifier}.ts`)
    const dependencyModule = await importTypeScript(path.relative(workspace, dependency))
    const original = match[0]
    const replacement = original.replace(specifier, dependencyModule.url)
    source = source.replace(original, replacement)
  }
  const output = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText
  const url = `data:text/javascript;base64,${Buffer.from(output).toString('base64')}`
  const record = { url, module: null }
  cache.set(key, record)
  record.module = await import(url)
  return record
}
