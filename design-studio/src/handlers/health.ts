export type JsonRecord = Record<string, unknown>;

export type HostCall = (method: string, params?: JsonRecord) => Promise<unknown>;

export type PluginHandler = (
  args: unknown,
  context: { hostCall: HostCall }
) => Promise<unknown> | unknown;

function asRecord(value: unknown): JsonRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as JsonRecord;
}

export const handlers: Record<string, PluginHandler> = {
  'tools.health': async (rawArgs, context) => {
    const args = asRecord(rawArgs);
    const includeHostInfo = args.includeHostInfo === true;
    const result: JsonRecord = {
      ok: true,
      plugin: 'mi.design-studio',
      status: 'ready',
      checkedAt: new Date().toISOString()
    };

    if (includeHostInfo) {
      result.hostInfo = await context.hostCall('host.app.info');
    }

    return result;
  }
};
