declare module '@jieapi/plugin-sdk' {
  export function hostCall<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<T>

  export function definePlugin(definition: {
    handlers: Record<string, (args: Record<string, unknown>, context?: unknown) => unknown | Promise<unknown>>
  }): void
}

declare module 'node:path' {
  export const sep: string
  export function isAbsolute(path: string): boolean
  export function resolve(...paths: string[]): string
  export function relative(from: string, to: string): string
  export function basename(path: string): string
}
