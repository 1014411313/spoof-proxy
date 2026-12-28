/// <reference path="./plugin-sdk.d.ts" />
import { definePlugin } from '@jieapi/plugin-sdk'
import { createAiCodeHost, type RuntimeHostOptions } from './host'
import { asRuntimeError, RuntimeError } from './errors'

type PluginHandler = (args: Record<string, unknown>, context?: unknown) => unknown | Promise<unknown>

export type JsonRecord = Record<string, unknown>
export type RuntimeHandler = (
  args: JsonRecord,
  host: ReturnType<typeof createAiCodeHost>,
) => unknown | Promise<unknown>
export type RuntimeHandlerMap = Readonly<Record<string, RuntimeHandler>>

function asRecord(value: unknown): JsonRecord {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new RuntimeError('INVALID_INPUT', 'handler 参数必须是对象')
  }
  return value as JsonRecord
}

function handlerName(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/i.test(value)) {
    throw new RuntimeError('INVALID_HANDLER_NAME', 'handler 名称无效', { name: value })
  }
  return value
}

export function createHandlerRegistry(
  handlers: RuntimeHandlerMap,
  host = createAiCodeHost(),
): Record<string, PluginHandler> {
  if (!handlers || typeof handlers !== 'object' || Array.isArray(handlers)) {
    throw new RuntimeError('INVALID_INPUT', 'handlers 必须是对象')
  }
  const result: Record<string, PluginHandler> = Object.create(null) as Record<string, PluginHandler>
  for (const [rawName, handler] of Object.entries(handlers)) {
    const name = handlerName(rawName)
    if (typeof handler !== 'function') {
      throw new RuntimeError('INVALID_INPUT', 'handler 必须是函数', { name })
    }
    result[name] = async (rawArgs) => {
      try {
        return await handler(asRecord(rawArgs), host)
      } catch (error) {
        throw asRuntimeError(error)
      }
    }
  }
  return result
}

export interface RegisterHandlersOptions extends RuntimeHostOptions {
  readonly definePlugin?: typeof definePlugin
}

export interface RegisteredRuntime {
  readonly host: ReturnType<typeof createAiCodeHost>
  readonly handlers: Record<string, PluginHandler>
}

export function registerJsonRpcHandlers(
  handlers: RuntimeHandlerMap,
  options: RegisterHandlersOptions = {},
): RegisteredRuntime {
  const host = createAiCodeHost(options)
  const registeredHandlers = createHandlerRegistry(handlers, host)
  const register = options.definePlugin ?? definePlugin
  if (typeof register !== 'function') {
    throw new RuntimeError('SDK_UNAVAILABLE', '@jieapi/plugin-sdk definePlugin 不可用')
  }
  try {
    register({ handlers: registeredHandlers })
  } catch (error) {
    throw asRuntimeError(error, 'PLUGIN_REGISTRATION_FAILED', 'JSON-RPC handler 注册失败')
  }
  return Object.freeze({ host, handlers: registeredHandlers })
}
