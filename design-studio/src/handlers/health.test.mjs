import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { importTypeScript } from '../../test/unit/support/load-typescript.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const manifest = JSON.parse(await readFile(path.join(root, 'plugin.json'), 'utf8'))
const { handlers } = (await importTypeScript('src/handlers/health.ts')).module

test('health handler reports the official manifest id', async () => {
  const result = await handlers['tools.health']({}, { hostCall: async () => undefined })

  assert.equal(result.plugin, manifest.id)
})
