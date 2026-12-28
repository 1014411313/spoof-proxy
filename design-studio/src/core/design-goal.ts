import { coreError, err, ok, type ParseResult } from './errors'

export interface DesignGoal {
  readonly title: string
  readonly summary: string
  readonly audience: string
  readonly requirements: readonly string[]
  readonly constraints: readonly string[]
  readonly references: readonly string[]
}

export interface DesignGoalInput {
  readonly title?: unknown
  readonly summary?: unknown
  readonly audience?: unknown
  readonly requirements?: unknown
  readonly constraints?: unknown
  readonly references?: unknown
}

const MAX_TEXT = 2000
const MAX_ITEMS = 50

function text(value: unknown, field: string, required = false): ParseResult<string> {
  if (value === undefined || value === null) {
    return required ? err(coreError('invalid-schema', `${field}不能为空`, { field })) : ok('')
  }
  if (typeof value !== 'string') return err(coreError('invalid-schema', `${field}必须是字符串`, { field }))
  const result = value.trim()
  if (result.length > MAX_TEXT) return err(coreError('too-large', `${field}过长`, { field, max: MAX_TEXT }))
  if (required && !result) return err(coreError('invalid-schema', `${field}不能为空`, { field }))
  return ok(result)
}

function textList(value: unknown, field: string): ParseResult<readonly string[]> {
  if (value === undefined || value === null) return ok([])
  if (!Array.isArray(value)) return err(coreError('invalid-schema', `${field}必须是字符串数组`, { field }))
  if (value.length > MAX_ITEMS) return err(coreError('too-large', `${field}项目过多`, { field, max: MAX_ITEMS }))
  const list: string[] = []
  for (const item of value) {
    const parsed = text(item, field, true)
    if (!parsed.ok) return parsed
    if (!list.includes(parsed.value)) list.push(parsed.value)
  }
  return ok(list)
}

export function parseDesignGoal(input: unknown): ParseResult<DesignGoal> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return err(coreError('invalid-schema', '设计目标必须是对象'))
  const source = input as DesignGoalInput
  const title = text(source.title, 'title', true)
  const summary = text(source.summary, 'summary')
  const audience = text(source.audience, 'audience')
  const requirements = textList(source.requirements, 'requirements')
  const constraints = textList(source.constraints, 'constraints')
  const references = textList(source.references, 'references')
  if (!title.ok) return title
  if (!summary.ok) return summary
  if (!audience.ok) return audience
  if (!requirements.ok) return requirements
  if (!constraints.ok) return constraints
  if (!references.ok) return references
  return ok({
    title: title.value,
    summary: summary.value,
    audience: audience.value,
    requirements: requirements.value,
    constraints: constraints.value,
    references: references.value,
  })
}

export function emptyDesignGoal(title = ''): DesignGoal {
  return { title: title.trim().slice(0, MAX_TEXT), summary: '', audience: '', requirements: [], constraints: [], references: [] }
}

export function mergeDesignGoal(base: DesignGoal, patch: DesignGoalInput): ParseResult<DesignGoal> {
  const source = {
    title: patch.title === undefined ? base.title : patch.title,
    summary: patch.summary === undefined ? base.summary : patch.summary,
    audience: patch.audience === undefined ? base.audience : patch.audience,
    requirements: patch.requirements === undefined ? base.requirements : patch.requirements,
    constraints: patch.constraints === undefined ? base.constraints : patch.constraints,
    references: patch.references === undefined ? base.references : patch.references,
  }
  return parseDesignGoal(source)
}
