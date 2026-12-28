import { coreError, err, ok, type ParseResult } from './errors'

export const MAX_STATES = 8
export const STATE_NAME_RE = /^[A-Za-z0-9_-]{1,32}$/

export interface DesignState {
  readonly name: string
  readonly label: string
}

export function parseStates(raw: unknown): readonly DesignState[] {
  if (typeof raw !== 'string') return []
  const states: DesignState[] = []
  for (const part of raw.split(/[,，;；\n]+/)) {
    const match = /^\s*([A-Za-z0-9_-]{1,32})\s*(?:[:：=]\s*(.*?))?\s*$/.exec(part)
    if (!match || states.some((state) => state.name === match[1])) continue
    states.push({ name: match[1], label: (match[2] || match[1]).trim().slice(0, 24) || match[1] })
    if (states.length >= MAX_STATES) break
  }
  return states.length >= 2 ? states : []
}

function removeComments(html: string): string {
  return html.replace(/<!--[\s\S]*?(?:-->|$)/g, '')
}

function attribute(tag: string, name: string): string | null {
  const expression = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
  const match = expression.exec(tag)
  return match ? match[1] ?? match[2] ?? match[3] ?? '' : null
}

export function parseStatesFromHtml(html: unknown): readonly DesignState[] {
  if (typeof html !== 'string') return []
  const source = removeComments(html)
  const tags = source.match(/<meta\b[^>]*>/gi) ?? []
  for (const tag of tags) {
    if ((attribute(tag, 'name') || '').toLowerCase() !== 'dsh-states') continue
    return parseStates(attribute(tag, 'content') || '')
  }
  return []
}

export function followsMockFromHtml(html: unknown): boolean {
  if (typeof html !== 'string') return false
  const source = removeComments(html)
  const tags = source.match(/<meta\b[^>]*>/gi) ?? []
  return tags.some((tag) => (attribute(tag, 'name') || '').toLowerCase() === 'dsh-states' && attribute(tag, 'data-mock') !== null)
}

export function parseStateName(input: unknown): ParseResult<string> {
  if (typeof input !== 'string' || !STATE_NAME_RE.test(input)) return err(coreError('invalid-input', `状态名不安全：${String(input)}`))
  return ok(input)
}

export function withState(url: string, state: unknown): ParseResult<string> {
  if (typeof url !== 'string') return err(coreError('invalid-input', '地址必须是字符串'))
  const parsed = state === '' || state === undefined || state === null ? ok('') : parseStateName(state)
  if (!parsed.ok) return parsed
  const hashIndex = url.indexOf('#')
  const beforeHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : ''
  const questionIndex = beforeHash.indexOf('?')
  const pathname = questionIndex >= 0 ? beforeHash.slice(0, questionIndex) : beforeHash
  const rawQuery = questionIndex >= 0 ? beforeHash.slice(questionIndex + 1) : ''
  const query = rawQuery.split('&').filter(Boolean).filter((part) => part.split('=', 1)[0] !== 'state')
  if (parsed.value) query.push(`state=${encodeURIComponent(parsed.value)}`)
  const queryText = query.length ? `?${query.join('&')}` : ''
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) || url.startsWith('//')) return ok(`${pathname}${queryText}${hash}`)
  const localPath = pathname.startsWith('/') ? pathname : `/${pathname}`
  return ok(`${localPath || '/'}${queryText}${hash}`)
}

export function stateKey(path: string, state?: string): string {
  return state ? `${path}?state=${state}` : path
}
