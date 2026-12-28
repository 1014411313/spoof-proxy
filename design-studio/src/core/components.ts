import { coreError, err, ok, type ParseResult } from './errors'

export const COMPONENT_DIR = 'components'
export const COMPONENT_NAME_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/

export interface ComponentReference {
  readonly name: string
  readonly tag: `c-${string}`
  readonly start: number
  readonly end: number
}

export interface ComponentParse {
  readonly references: readonly ComponentReference[]
  readonly files: readonly string[]
  readonly errors: readonly string[]
}

function stripComments(input: string): string {
  return input.replace(/<!--[\s\S]*?(?:-->|$)/g, '')
}

function scanTags(html: string): readonly ComponentReference[] {
  const source = stripComments(html)
  const output: ComponentReference[] = []
  let offset = 0
  while (offset < source.length) {
    const open = source.indexOf('<', offset)
    if (open < 0) break
    if (/^<\/?(?:script|style|textarea|title)\b/i.test(source.slice(open))) {
      const name = /^<\/?([A-Za-z][\w:-]*)/.exec(source.slice(open))?.[1]?.toLowerCase()
      if (name && !/^<\//.test(source.slice(open))) {
        const close = new RegExp(`</${name}\\s*>`, 'ig')
        close.lastIndex = open
        const match = close.exec(source)
        offset = match ? match.index + match[0].length : source.length
        continue
      }
    }
    const match = /^<\s*(c-[a-z][a-z0-9]*(?:-[a-z0-9]+)*)\b[^>]*>/i.exec(source.slice(open))
    if (match) {
      const name = match[1].slice(2).toLowerCase()
      output.push({ name, tag: `c-${name}`, start: open, end: open + match[0].length })
      offset = open + match[0].length
    } else offset = open + 1
  }
  return output
}

export function isComponentName(value: unknown): value is string {
  return typeof value === 'string' && COMPONENT_NAME_RE.test(value)
}

export function isComponentRel(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const normalized = value.split('\\').join('/')
  const match = new RegExp(`^${COMPONENT_DIR}/([^/]+)\\.html$`).exec(normalized)
  return !!match && isComponentName(match[1])
}

export function componentFilePath(name: unknown): ParseResult<string> {
  if (typeof name !== 'string' || !isComponentName(name)) return err(coreError('invalid-path', `组件名不安全：${String(name)}`))
  return ok(`${COMPONENT_DIR}/${name}.html`)
}

export function parseComponentReferences(html: unknown, known?: ReadonlySet<string>): ParseResult<ComponentParse> {
  if (typeof html !== 'string') return err(coreError('invalid-input', '组件页面必须是字符串'))
  const references = scanTags(html)
  const errors: string[] = []
  const files: string[] = []
  for (const reference of references) {
    const file = `${COMPONENT_DIR}/${reference.name}.html`
    if (!files.includes(file)) files.push(file)
    if (known && !known.has(reference.name) && !known.has(file)) errors.push(`缺少组件：${reference.name}`)
  }
  return ok({ references, files, errors })
}

export function usesComponents(html: unknown): boolean {
  return typeof html === 'string' && scanTags(html).length > 0
}

export function parseComponentSource(name: unknown, source: unknown): ParseResult<{ readonly name: string; readonly source: string; readonly references: readonly ComponentReference[] }> {
  if (typeof name !== 'string' || !isComponentName(name)) return err(coreError('invalid-path', `组件名不安全：${String(name)}`))
  if (typeof source !== 'string') return err(coreError('invalid-input', '组件源必须是字符串'))
  const parsed = parseComponentReferences(source)
  if (!parsed.ok) return parsed
  return ok({ name, source, references: parsed.value.references })
}
