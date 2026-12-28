import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const feature = await readFile(resolve(root, 'src/features/new-design/index.ts'), 'utf8')
const styles = await readFile(resolve(root, 'src/features/new-design/styles.ts'), 'utf8')

test('new-design status updates preserve the element lookup marker', () => {
  assert.match(feature, /query<HTMLElement>\(panel, '\[data-status\]'\)/)
  assert.match(feature, /if \(kind === 'normal'\) status\.removeAttribute\('data-status-kind'\)/)
  assert.match(feature, /status\.setAttribute\('data-status-kind', kind\)/)
  assert.doesNotMatch(feature, /removeAttribute\('data-status'\)/)
  assert.match(styles, /\.nd-status\[data-status-kind="success"\]/)
  assert.match(styles, /\.nd-status\[data-status-kind="error"\]/)
})
