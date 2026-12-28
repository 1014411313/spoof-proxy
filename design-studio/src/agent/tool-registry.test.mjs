import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { importTypeScript } from '../../test/unit/support/load-typescript.mjs'
import { createToolRegistry } from './loop/index.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const registrySource = fs.readFileSync(path.join(root, 'src/agent/tool-registry.ts'), 'utf8')
const { TOOL_CONTRACTS: contracts, TOOL_CONTRACT_BY_ID, TOOL_COUNT } = (await importTypeScript('src/agent/tool-registry.ts')).module
const { DESIGN_TOOL_HANDLER_NAMES, createAgentToolHandlers } = (await importTypeScript('src/agent/handlers/design-tools.ts')).module
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'plugin.json'), 'utf8'))
const designTools = manifest.contributes.tools.filter(({ id }) => id !== 'health')

function readSchema(id, direction) {
  const file = path.join(root, 'schemas/agent', `${id}.${direction}.json`)
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

test('all fourteen tool contracts match the bilingual manifest and design handlers', () => {
  assert.equal(contracts.length, 14)
  assert.equal(TOOL_COUNT, contracts.length)
  assert.equal(designTools.length, contracts.length)
  assert.equal(new Set(contracts.map(({ id }) => id)).size, contracts.length)
  assert.doesNotMatch(registrySource, /hostCall|async execute\s*\(/)

  for (const contract of contracts) {
    const { id, handler, title, description, inputSchema } = contract
    assert.equal(TOOL_CONTRACT_BY_ID[id], contract)
    assert.equal(handler, `tools.${id}`)
    assert.equal(handler, DESIGN_TOOL_HANDLER_NAMES[id])
    assert.deepEqual(designTools.find((tool) => tool.id === id), { id, handler, title, description, inputSchema }, id)
    for (const locale of ['default', 'zh-CN']) {
      assert.match(title[locale], /\S/, `${id} title ${locale}`)
      assert.match(description[locale], /\S/, `${id} description ${locale}`)
    }
  }
})

test('six tools run offline and eight require a paired service', () => {
  const idsFor = (mode) => new Set(contracts.filter(({ availability }) => availability === mode).map(({ id }) => id))
  assert.deepEqual(idsFor('offline'), new Set([
    'find_photos', 'find_icons', 'use_icons', 'find_components', 'use_fonts', 'pick_style',
  ]))
  assert.deepEqual(idsFor('paired-service'), new Set([
    'preview_page', 'read_design_changes', 'check_design', 'look_design', 'extract_design_system',
    'save_frame', 'handoff_design', 'compare_design',
  ]))
  for (const contract of contracts) assert.ok(!Object.hasOwn(contract, 'implemented'), contract.id)
})

test('each registered input and output schema matches its tool and result envelope', () => {
  for (const contract of contracts) {
    const { id } = contract
    for (const direction of ['input', 'output']) {
      assert.equal(contract[`${direction}Schema`], `schemas/agent/${id}.${direction}.json`)
      const schema = readSchema(id, direction)
      assert.equal(schema.type, 'object')
      assert.equal(schema.additionalProperties, false)
      assert.equal(typeof schema.properties, 'object')
      for (const required of schema.required ?? []) assert.ok(Object.hasOwn(schema.properties, required), `${id}.${direction} requires declared property ${required}`)
      if (direction === 'output') {
        assert.equal(schema.properties.tool.const, id)
        assert.deepEqual(schema.oneOf.map((branch) => branch.properties.status.const ?? branch.properties.status.enum), ['ok', ['invalid-input', 'forbidden', 'unavailable', 'failed']])
        assert.ok(schema.oneOf[0].required.includes('service'))
        assert.ok(schema.oneOf[1].required.includes('error'))
      }
    }
  }
})

test('the AiCode registry accepts all fourteen schemas and handlers together in either language', () => {
  const handlers = createAgentToolHandlers({})
  for (const locale of ['default', 'zh-CN']) {
    const pluginTools = contracts.map(({ id, handler, description }) => ({
      name: id,
      description: description[locale],
      inputSchema: readSchema(id, 'input'),
      handler: handlers[handler],
    }))
    const registry = createToolRegistry({ pluginTools })
    assert.deepEqual(registry.definitions.map(({ name }) => name), contracts.map(({ id }) => id))
  }
})

test('the ui-design skill has valid frontmatter and references are present', () => {
  const skillDir = path.join(root, 'skills/ui-design')
  const content = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8')
  assert.match(content, /^---\nname: ui-design\ndescription: [^\n]+\n---\n/)
  for (const [, reference] of content.matchAll(/`(references\/[\w.-]+\.md)`/g)) {
    assert.ok(fs.existsSync(path.join(skillDir, reference)), `Missing ${reference}`)
  }
  assert.ok(fs.existsSync(path.join(skillDir, 'tokens.css')))
  assert.ok(fs.existsSync(path.join(skillDir, 'tokens-ha.css')))
  assert.ok(fs.existsSync(path.join(skillDir, 'diagram.css')))
})
