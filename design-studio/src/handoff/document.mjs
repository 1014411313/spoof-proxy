import { isCodeTarget } from './targets.mjs'

export const HANDOFF_SCHEMA_VERSION = 1
export const HANDOFF_MARKDOWN_FILE = 'HANDOFF.md'

const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const nonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0
const safeRelativePath = (value) => nonEmptyString(value)
  && !/^[\\/]/.test(value)
  && !/^[a-z]:[\\/]/i.test(value)
  && !value.split(/[\\/]/).some((part) => part === '..')

function addStringError(errors, value, path, { required = false, max = 4096 } = {}) {
  if (value === undefined && !required) return
  if (!nonEmptyString(value) || value.length > max) errors.push({ path, code: 'invalid-string' })
}

function validateSize(value, path, errors) {
  if (!plainObject(value) || !Number.isInteger(value.width) || !Number.isInteger(value.height)
    || value.width < 1 || value.height < 1 || value.width > 20000 || value.height > 20000) {
    errors.push({ path, code: 'invalid-size' })
  }
}

function validatePathList(value, path, errors) {
  if (value === undefined) return
  if (!Array.isArray(value)) {
    errors.push({ path, code: 'expected-array' })
    return
  }
  value.forEach((item, index) => {
    if (!safeRelativePath(item)) errors.push({ path: `${path}[${index}]`, code: 'unsafe-relative-path' })
  })
}

function validateScreenshots(value, path, errors) {
  if (!Array.isArray(value)) {
    errors.push({ path, code: 'expected-array' })
    return
  }
  value.forEach((shot, index) => {
    const at = `${path}[${index}]`
    if (!plainObject(shot)) {
      errors.push({ path: at, code: 'expected-object' })
      return
    }
    if (!safeRelativePath(shot.path)) errors.push({ path: `${at}.path`, code: 'unsafe-relative-path' })
    if (shot.role !== 'reference' && shot.role !== 'mobile-reference' && shot.role !== 'state-reference') {
      errors.push({ path: `${at}.role`, code: 'invalid-shot-role' })
    }
    if (shot.size !== undefined) validateSize(shot.size, `${at}.size`, errors)
  })
}

function validateScreen(screen, index, errors) {
  const path = `screens[${index}]`
  if (!plainObject(screen)) {
    errors.push({ path, code: 'expected-object' })
    return
  }
  addStringError(errors, screen.id, `${path}.id`, { required: true, max: 200 })
  addStringError(errors, screen.title, `${path}.title`, { required: true, max: 500 })
  if (!plainObject(screen.source)) errors.push({ path: `${path}.source`, code: 'expected-object' })
  else if (!safeRelativePath(screen.source.path)) errors.push({ path: `${path}.source.path`, code: 'unsafe-relative-path' })
  if (!Array.isArray(screen.screenshots)) errors.push({ path: `${path}.screenshots`, code: 'expected-array' })
  else validateScreenshots(screen.screenshots, `${path}.screenshots`, errors)
  if (screen.output !== undefined) {
    if (!plainObject(screen.output)) errors.push({ path: `${path}.output`, code: 'expected-object' })
    else {
      addStringError(errors, screen.output.route, `${path}.output.route`, { max: 1000 })
      validatePathList(screen.output.files, `${path}.output.files`, errors)
    }
  }
  if (screen.links !== undefined) {
    if (!Array.isArray(screen.links)) errors.push({ path: `${path}.links`, code: 'expected-array' })
    else screen.links.forEach((link, linkIndex) => {
      const linkPath = `${path}.links[${linkIndex}]`
      if (!plainObject(link)) errors.push({ path: linkPath, code: 'expected-object' })
      else {
        addStringError(errors, link.to, `${linkPath}.to`, { required: true, max: 200 })
        addStringError(errors, link.label, `${linkPath}.label`, { max: 500 })
      }
    })
  }
}

function validateNamedEntries(value, path, errors, required = false) {
  if (value === undefined && !required) return
  if (!Array.isArray(value)) {
    errors.push({ path, code: 'expected-array' })
    return
  }
  value.forEach((entry, index) => {
    const at = `${path}[${index}]`
    if (!plainObject(entry)) {
      errors.push({ path: at, code: 'expected-object' })
      return
    }
    addStringError(errors, entry.name, `${at}.name`, { required: true, max: 300 })
    addStringError(errors, entry.description, `${at}.description`, { max: 2000 })
  })
}

export function validateHandoffDocument(document) {
  const errors = []
  if (!plainObject(document)) return { valid: false, errors: [{ path: '$', code: 'expected-object' }] }
  if (document.schemaVersion !== HANDOFF_SCHEMA_VERSION) errors.push({ path: 'schemaVersion', code: 'unsupported-version' })
  addStringError(errors, document.title, 'title', { required: true, max: 500 })
  addStringError(errors, document.createdAt, 'createdAt', { required: true, max: 100 })
  if (nonEmptyString(document.createdAt) && !Number.isFinite(Date.parse(document.createdAt))) errors.push({ path: 'createdAt', code: 'invalid-date' })
  if (!plainObject(document.project)) errors.push({ path: 'project', code: 'expected-object' })
  else {
    if (!isCodeTarget(document.project.target)) errors.push({ path: 'project.target', code: 'unknown-target' })
    addStringError(errors, document.project.name, 'project.name', { max: 300 })
    addStringError(errors, document.project.destination, 'project.destination', { max: 4096 })
    addStringError(errors, document.project.detectedFramework, 'project.detectedFramework', { max: 100 })
  }
  if (!plainObject(document.design)) errors.push({ path: 'design', code: 'expected-object' })
  else {
    addStringError(errors, document.design.kind, 'design.kind', { required: true, max: 100 })
    validateSize(document.design.size, 'design.size', errors)
    validatePathList(document.design.stylesheets, 'design.stylesheets', errors)
  }
  if (!Array.isArray(document.screens) || document.screens.length === 0) errors.push({ path: 'screens', code: 'expected-non-empty-array' })
  else {
    const ids = new Set()
    document.screens.forEach((screen, index) => {
      validateScreen(screen, index, errors)
      if (plainObject(screen) && nonEmptyString(screen.id)) {
        if (ids.has(screen.id)) errors.push({ path: `screens[${index}].id`, code: 'duplicate-screen-id' })
        ids.add(screen.id)
      }
    })
    document.screens.forEach((screen, index) => {
      if (!plainObject(screen) || !Array.isArray(screen.links)) return
      screen.links.forEach((link, linkIndex) => {
        if (plainObject(link) && nonEmptyString(link.to) && !ids.has(link.to)) errors.push({ path: `screens[${index}].links[${linkIndex}].to`, code: 'unknown-screen-reference' })
      })
    })
  }
  if (document.designSystem !== undefined) {
    if (!plainObject(document.designSystem)) errors.push({ path: 'designSystem', code: 'expected-object' })
    else {
      if (document.designSystem.tokens !== undefined) {
        if (!plainObject(document.designSystem.tokens)) errors.push({ path: 'designSystem.tokens', code: 'expected-object' })
        else for (const [name, value] of Object.entries(document.designSystem.tokens)) {
          if (!name.startsWith('--') || typeof value !== 'string') errors.push({ path: `designSystem.tokens.${name}`, code: 'invalid-token' })
        }
      }
      validatePathList(document.designSystem.stylesheets, 'designSystem.stylesheets', errors)
    }
  }
  validateNamedEntries(document.components, 'components', errors)
  validateNamedEntries(document.interactions, 'interactions', errors)
  if (document.acceptance !== undefined) {
    if (!Array.isArray(document.acceptance)) errors.push({ path: 'acceptance', code: 'expected-array' })
    else document.acceptance.forEach((item, index) => {
      if (!nonEmptyString(item)) errors.push({ path: `acceptance[${index}]`, code: 'invalid-string' })
    })
  }
  return { valid: errors.length === 0, errors }
}

export function createHandoffDocument(input) {
  const document = {
    schemaVersion: HANDOFF_SCHEMA_VERSION,
    title: input?.title,
    createdAt: input?.createdAt,
    project: input?.project,
    design: input?.design,
    screens: input?.screens,
  }
  for (const key of ['designSystem', 'components', 'interactions', 'acceptance']) {
    if (input?.[key] !== undefined) document[key] = input[key]
  }
  const result = validateHandoffDocument(document)
  return result.valid ? { document, errors: [] } : { document: null, errors: result.errors }
}

const cell = (value) => String(value ?? '—').replace(/[\r\n]+/g, ' ').replace(/\|/g, '\\|')
const inline = (value) => `\`${String(value).replace(/[`\r\n]/g, '')}\``

export function renderHandoffMarkdown(document) {
  const checked = validateHandoffDocument(document)
  if (!checked.valid) return { markdown: null, errors: checked.errors }
  const lines = [
    `# ${cell(document.title)}`,
    '',
    `- Schema: ${document.schemaVersion}`,
    `- Created: ${cell(document.createdAt)}`,
    `- Target: ${document.project.target}`,
  ]
  if (document.project.name) lines.push(`- Project: ${cell(document.project.name)}`)
  if (document.project.detectedFramework) lines.push(`- Detected framework: ${cell(document.project.detectedFramework)}`)
  if (document.project.destination) lines.push(`- Destination: ${cell(document.project.destination)}`)
  lines.push('', '## Design', '', `- Kind: ${cell(document.design.kind)}`, `- Size: ${document.design.size.width}×${document.design.size.height}`)
  if (document.design.stylesheets?.length) lines.push(`- Stylesheets: ${document.design.stylesheets.map(inline).join(', ')}`)
  lines.push('', '## Screens', '', '| Screen | Source | Route | Reference screenshots | Links |', '| --- | --- | --- | --- | --- |')
  for (const screen of document.screens) {
    const shots = screen.screenshots.map((shot) => `${shot.role}: ${shot.path}`).join('<br>') || '—'
    const links = (screen.links || []).map((link) => link.label ? `${cell(link.label)} → ${cell(link.to)}` : cell(link.to)).join('<br>') || '—'
    lines.push(`| ${cell(screen.title)} | ${inline(screen.source.path)} | ${inline(screen.output?.route || '—')} | ${cell(shots)} | ${cell(links)} |`)
  }
  if (document.designSystem?.tokens && Object.keys(document.designSystem.tokens).length) {
    lines.push('', '## Design tokens', '', '| Token | Value |', '| --- | --- |')
    for (const [name, value] of Object.entries(document.designSystem.tokens)) lines.push(`| ${inline(name)} | ${cell(value)} |`)
  }
  for (const [key, title] of [['components', 'Shared components'], ['interactions', 'Interactions']]) {
    const entries = document[key]
    if (!entries?.length) continue
    lines.push('', `## ${title}`, '')
    entries.forEach((entry) => lines.push(`- ${cell(entry.name)}${entry.description ? `: ${cell(entry.description)}` : ''}`))
  }
  if (document.acceptance?.length) lines.push('', '## Acceptance', '', ...document.acceptance.map((item) => `- ${cell(item)}`))
  return { markdown: lines.join('\n') + '\n', errors: [] }
}
