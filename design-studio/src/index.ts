import { handlers as healthHandlers, type HostCall, type JsonRecord } from './handlers/health';
import { agentToolHandlers } from './handlers/agent-tools';
import { handlers as studioHandlers, previewStudioPageInWorkspace, readStudioMockInWorkspace } from './handlers/studio-preview';
import { TOOL_CONTRACTS } from './agent/tool-registry';
import { DESIGN_TOOL_SERVICE_MAP } from './agent/handlers/design-tools';
import { readWorkspaceContext } from './runtime/context';
import { WorkspacePathGuard } from './runtime/path';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { handlers as studioOverlayHandlers, overlayHandlerNames } from './handlers/studio-overlay';

type RuntimeContext = { hostCall: HostCall; emit: (message: JsonRecord) => void };
type RuntimeHandler = (args: unknown, context: RuntimeContext) => unknown | Promise<unknown>;
const handlers: Record<string, RuntimeHandler> = Object.freeze({
  ...healthHandlers,
  ...agentToolHandlers,
  ...studioHandlers,
  ...studioOverlayHandlers
});
const overlayHandlers = new Set<string>([...overlayHandlerNames, 'ui.studio.browser']);
const pairedTools = new Map<string, keyof typeof DESIGN_TOOL_SERVICE_MAP>(TOOL_CONTRACTS
  .filter(contract => contract.availability === 'paired-service').map(contract => [contract.handler, contract.id]));

type BrowserService = {
  ui(args: unknown): Promise<JsonRecord>;
  close(): Promise<JsonRecord>;
  overlay(args: JsonRecord): Promise<JsonRecord>;
  onClosed(id: unknown): boolean;
  tool(name: string, service: string, args: unknown): Promise<unknown> | unknown;
};

function bindBrowser({ workspace, contextKey, sessionId, theme }: JsonRecord) {
  if (typeof workspace !== 'string' || typeof contextKey !== 'string') throw new Error('工作区上下文无效。');
  const roots = readWorkspaceContext({ env: {}, workspaceRoot: workspace, contextKey });
  if (roots.workspaceRoot !== workspace || roots.contextKey !== contextKey) throw new Error('工作区上下文无效。');
  const paths = new WorkspacePathGuard(roots.designRoot);
  return {
    context: { workspace, contextKey, sessionId: sessionId || '', theme: theme === 'light' ? 'light' : 'dark', visible: true },
    resolvePath: (path: string) => paths.resolve(path),
    invoke(name: string, args: unknown, boundHost: HostCall) {
      if (name === 'ui.studio.preview') return previewStudioPageInWorkspace(args, boundHost, roots);
      if (name === 'ui.studio.readMock') return readStudioMockInWorkspace(args, boundHost, roots);
      if (name === 'tools.find_components') return agentToolHandlers[name](args, { hostCall: boundHost });
      throw new Error('工作台不支持此操作。');
    },
  };
}

type BrowserModule = { createService(options: { bind: typeof bindBrowser; hostCall: HostCall; writeLog: (entry: Record<string, string>) => unknown }): BrowserService };
const loadModule = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<BrowserModule>;
let browser: Promise<BrowserService> | undefined;
let ended = false;

function workbench() {
  return browser ??= loadModule(pathToFileURL(resolve(__dirname, 'browser/service.mjs')).href)
    .then(module => module.createService({ bind: bindBrowser, hostCall, writeLog: entry => hostCall('host.log', entry) }));
}

type RpcId = string | number;

type RpcRequest = {
  jsonrpc?: string;
  id?: RpcId;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: unknown;
};

type PendingHostCall = {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timeout: unknown;
};

const pendingHostCalls = new Map<RpcId, PendingHostCall>();
let nextRequestId = 1;
let inputBuffer = '';

function writeMessage(message: RpcRequest): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function emitPluginEvent(message: JsonRecord): void {
  writeMessage(message as RpcRequest);
}

function writeError(id: RpcId | undefined, code: string, message: string): void {
  writeMessage({
    jsonrpc: '2.0',
    ...(id === undefined ? {} : { id }),
    error: { code, message }
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function asRecord(value: unknown): JsonRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as JsonRecord;
}

export const hostCall: HostCall = (method, params) => {
  if (ended) return Promise.reject(new Error('AiCode 通道已关闭。'));
  const id = `host-${nextRequestId++}`;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pendingHostCalls.delete(id);
      reject(new Error(`Host call timed out: ${method}`));
    }, 30_000);
    pendingHostCalls.set(id, { resolve, reject, timeout });
    writeMessage({
      jsonrpc: '2.0',
      id,
      method,
      ...(params === undefined ? {} : { params })
    });
  });
};

async function invokeHandler(method: string, params: unknown): Promise<unknown> {
  if (method !== 'tool.invoke' && method !== 'ui.invoke' && method !== 'hook.invoke') {
    throw new Error(`Unsupported plugin method: ${method}`);
  }
  const request = asRecord(params);
  const handlerName = typeof request.handler === 'string' ? request.handler : '';
  if (overlayHandlers.has(handlerName) && method !== 'ui.invoke') {
    throw new Error(`Handler ${handlerName} is only available through ui.invoke`);
  }
  if (handlerName === 'ui.studio.browser') return (await workbench()).ui(request.args);
  if (handlerName === 'hooks.studio.close') {
    if (method !== 'hook.invoke') throw new Error('关闭钩子仅限宿主调用。');
    return browser ? (await browser).close() : { ok: true };
  }
  if (browser && handlerName === 'overlay.closed' && (await browser).onClosed(asRecord(request.args).overlayId)) return { ok: true };
  if (handlerName === 'overlay.message' && asRecord(asRecord(request.args).payload).type === 'studio.browser') {
    if (!browser) throw new Error('工作台未启动。');
    return (await browser).overlay(asRecord(request.args));
  }
  const tool = pairedTools.get(handlerName);
  if (tool) {
    if (method !== 'tool.invoke') throw new Error('设计工具仅限宿主工具调用。');
    const { service, method: operation } = DESIGN_TOOL_SERVICE_MAP[tool];
    return (await workbench()).tool(tool, `${service}.${operation}`, request.args ?? {});
  }
  const handler = handlers[handlerName];
  if (!Object.prototype.hasOwnProperty.call(handlers, handlerName)) throw new Error(`Unknown handler: ${handlerName || '(missing)'}`);
  return handler(request.args, { hostCall, emit: emitPluginEvent });
}

function settleHostResponse(message: RpcRequest): boolean {
  if (message.id === undefined || (!('result' in message) && !('error' in message))) return false;
  const pending = pendingHostCalls.get(message.id);
  if (!pending) return false;
  pendingHostCalls.delete(message.id);
  clearTimeout(pending.timeout);
  if ('error' in message && message.error !== undefined) {
    const error = asRecord(message.error);
    const code = typeof error.code === 'string' || (typeof error.code === 'number' && Number.isFinite(error.code))
      ? error.code
      : undefined;
    pending.reject(Object.assign(
      new Error(typeof error.message === 'string' ? error.message : 'Host call failed'),
      code === undefined ? {} : { code },
    ));
  } else {
    pending.resolve(message.result);
  }
  return true;
}

async function handleMessage(message: RpcRequest): Promise<void> {
  if (settleHostResponse(message)) return;
  if (!message.method) return;
  if (message.id === undefined) {
    try {
      await invokeHandler(message.method, message.params);
    } catch (error) {
      process.stderr.write(`Plugin notification failed: ${errorMessage(error)}\n`);
    }
    return;
  }

  try {
    const result = await invokeHandler(message.method, message.params);
    writeMessage({ jsonrpc: '2.0', id: message.id, result });
  } catch (error) {
    writeError(message.id, 'PLUGIN_ERROR', errorMessage(error));
  }
}

function consumeInput(chunk: string): void {
  inputBuffer += chunk;
  let newlineIndex = inputBuffer.indexOf('\n');
  while (newlineIndex >= 0) {
    const line = inputBuffer.slice(0, newlineIndex).replace(/\r$/, '');
    inputBuffer = inputBuffer.slice(newlineIndex + 1);
    newlineIndex = inputBuffer.indexOf('\n');
    if (!line.trim()) continue;
    try {
      const message = JSON.parse(line) as RpcRequest;
      void handleMessage(message);
    } catch (error) {
      process.stderr.write(`Invalid JSON-RPC input: ${errorMessage(error)}\n`);
    }
  }
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', consumeInput);
process.stdin.on('end', () => {
  ended = true;
  for (const pending of pendingHostCalls.values()) {
    clearTimeout(pending.timeout);
    pending.reject(new Error('AiCode 通道已关闭。'));
  }
  pendingHostCalls.clear();
  if (browser) void browser.then(service => service.close()).catch(() => process.stderr.write('工作台资源清理未完成。\n'));
});
