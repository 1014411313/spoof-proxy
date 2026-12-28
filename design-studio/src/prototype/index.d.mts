export type PrototypeErrorCode =
  | 'invalid-input'
  | 'invalid-expression'
  | 'invalid-path'
  | 'invalid-data'
  | 'invalid-shape'
  | 'invalid-url'
  | 'unsafe-attribute'
  | 'unsafe-url'

export class PrototypeError extends Error {
  readonly code: PrototypeErrorCode
  readonly details: Readonly<Record<string, unknown>>
  constructor(code: PrototypeErrorCode, message: string, details?: Record<string, unknown>)
}

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: PrototypeError }
export function ok<T>(value: T): Result<T>
export function fail<T = never>(code: PrototypeErrorCode, message: string, details?: Record<string, unknown>): Result<T>
export function asFailure(error: unknown, fallbackCode?: PrototypeErrorCode): { readonly ok: false; readonly error: PrototypeError }
export function attempt<T>(operation: () => T, fallbackCode?: PrototypeErrorCode): Result<T>

export const STATE_RE: RegExp
export const MAX_STATES: 8
export type StateMetadata = { readonly name: string; readonly label: string }
export type QueryState =
  | { readonly status: 'absent'; readonly state: null }
  | { readonly status: 'present'; readonly state: string }
  | { readonly status: 'unknown'; readonly state: string; readonly received: string }
  | { readonly status: 'invalid'; readonly state: null; readonly received: string }
export function parseStates(raw: unknown): StateMetadata[]
export function statesOfHtml(html: unknown): StateMetadata[]
export function followsMock(html: unknown): boolean
export function parseQueryState(input: unknown, declaredStates?: readonly string[] | null): Result<QueryState>
export function statesOfText(text: unknown, options?: { maxBytes?: number }): Result<StateMetadata[]>
export function withState(url: unknown, state: unknown): Result<string>
export type ScreenState = { readonly key: string; readonly url: string; readonly state?: string; readonly stateLabel?: string; readonly base?: string; readonly [key: string]: unknown }
export function expandStates<T extends ScreenState>(list: readonly T[], statesOf: (screen: T) => ReadonlyArray<StateMetadata>, options?: { perScreen?: number; extra?: number; only?: ((screen: T) => ReadonlySet<string> | null) | null }): Result<{ readonly list: Array<T & { readonly base?: string; readonly state?: string; readonly stateLabel?: string }>; readonly skipped: number }>
export function splitStateNames<T extends { readonly key: string }>(names: unknown, pick: (name: unknown) => T | null | undefined): Result<{ readonly names: unknown; readonly only: ((screen: T) => ReadonlySet<string> | null) | null }>
export function stateName(base: unknown, state: unknown, label?: unknown): string

export const MAX_EXPRESSION_LENGTH: 4096
export const MAX_TOKENS: 512
export const MAX_DATA_STRING_LENGTH: 1048576
export const BAD_PATH_SEGMENTS: readonly ['__proto__', 'prototype', 'constructor']
export type ExpressionAst = Readonly<Record<string, unknown>>
export type PatchOperation = { readonly path: string | readonly (string | number)[]; readonly value: unknown }
export type EachRow = { readonly item: unknown; readonly index: number; readonly scope: Readonly<Record<string, unknown>> }
export function parseExpression(source: unknown): Result<ExpressionAst>
export function parsePatch(source: unknown): Result<readonly { readonly target: ExpressionAst; readonly value: ExpressionAst }[]>
export function parsePairs(source: unknown): Result<readonly { readonly name: string; readonly expression: ExpressionAst }[]>
export function parseEach(source: unknown): Result<{ readonly item: string; readonly index: string; readonly list: ExpressionAst }>
export function evaluateExpression(astOrSource: ExpressionAst | string, model: unknown, scope?: Readonly<Record<string, unknown>> | null): Result<unknown>
export class MockModel {
  constructor(initial?: Record<string, unknown>)
  snapshot(): Result<Record<string, unknown>>
  read(path: string | readonly (string | number)[], scope?: Readonly<Record<string, unknown>> | null): Result<{ readonly found: boolean; readonly value: unknown }>
  get(path: string | readonly (string | number)[], scope?: Readonly<Record<string, unknown>> | null): Result<unknown>
  set(path: string | readonly (string | number)[], value: unknown, scope?: Readonly<Record<string, unknown>> | null): Result<unknown>
  patch(changes: string | readonly PatchOperation[], scope?: Readonly<Record<string, unknown>> | null): Result<Record<string, unknown>>
  show(expression: string | ExpressionAst, scope?: Readonly<Record<string, unknown>> | null): Result<boolean>
  each(specification: string | { readonly item: string; readonly index: string; readonly list: ExpressionAst }, scope?: Readonly<Record<string, unknown>> | null): Result<{ readonly found: boolean; readonly items: readonly EachRow[]; readonly truncated?: boolean }>
  model(path: string | readonly (string | number)[]): Result<unknown>
  model(path: string | readonly (string | number)[], value: unknown, scope?: Readonly<Record<string, unknown>> | null): Result<unknown>
  class(source: string | readonly { readonly name: string; readonly expression: ExpressionAst }[], scope?: Readonly<Record<string, unknown>> | null): Result<string[]>
  classBindings(source: string | readonly { readonly name: string; readonly expression: ExpressionAst }[], scope?: Readonly<Record<string, unknown>> | null): Result<string[]>
  attr(source: string | readonly { readonly name: string; readonly expression: ExpressionAst }[], options?: { scope?: Readonly<Record<string, unknown>> | null; tagName?: string }): Result<readonly { readonly name: string; readonly present: boolean; readonly value: string | null }[]>
  reset(): Result<Record<string, unknown>>
}
export function createMockModel(initial?: Record<string, unknown>): Result<MockModel>
export function safeAttributeName(name: unknown, tagName?: string): boolean
