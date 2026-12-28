import { isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readWorkspaceContext, type WorkspaceContext } from '../runtime/context';
import { RuntimeError } from '../runtime/errors';
import { WorkspacePathGuard } from '../runtime/path';
import type { HostCall, JsonRecord } from './health';

type HostStat = { exists: boolean; isDir: boolean; size: number; isSymlink?: boolean };
type PreviewPackage = {
  kind: 'aicode-preview';
  srcdoc: string;
  entry: string;
  fingerprint: string;
  degraded: boolean;
  skippedResources: readonly { path: string; reason: string }[];
};
type PreviewModule = { packageWorkspacePreview: (input: JsonRecord) => Promise<PreviewPackage> };
type ComponentModule = {
  usesComponents: (html: string) => boolean;
  expandComponentsAsync: (html: string, options: { page: string; read: (path: string) => Promise<string | Uint8Array | null> }) => Promise<{
    html: string;
    used: string[];
    deps: string[];
    errors: Array<{ code: string; message: string; page: string; file: string; line: number }>;
    warnings: Array<{ code: string; message: string; page: string; file: string; line: number }>;
  }>;
};
type PreviewAdapter = {
  readonly verificationFailed: boolean;
  stat: (candidate: string) => Promise<HostStat>;
  resolve: (root: string, relativePath: string) => string;
  realpath: (candidate: string) => Promise<string>;
  readFile: (candidate: string, context?: { kind?: string }) => Promise<string | Uint8Array | null>;
};

type PreviewFailure = {
  ok: false;
  status: 'unavailable' | 'invalid-input' | 'failed';
  error: { code: string; message: string };
};

const MAX_HTML_BYTES = 512 * 1024;
const MAX_RESOURCE_BYTES = 512 * 1024;
const MAX_TOTAL_RESOURCE_BYTES = 1024 * 1024;
const MAX_SRCDOC_BYTES = 2 * 1024 * 1024;
const MAX_COMMAND_BYTES = 4000;
const PATH_CHECK_TIMEOUT_SECONDS = 5;
const UNSAFE_PATH_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ud800-\udfff]/u;
const REQUEST_ID_RE = /[\s\u0000-\u001f\u007f]/;
const COMPONENT_TAG_CANDIDATE_RE = /<\s*c-/i;

function isValidRequestId(value: unknown): value is string {
  return typeof value === 'string'
    && value.length >= 1
    && value.length <= 128
    && !REQUEST_ID_RE.test(value);
}

function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

const dynamicImport = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<PreviewModule & ComponentModule>;
let previewModule: Promise<PreviewModule> | null = null;
let componentModule: Promise<ComponentModule> | null = null;

function failure(status: PreviewFailure['status'], code: string, message: string): PreviewFailure {
  return { ok: false, status, error: { code, message } };
}

function object(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : null;
}

function decodeBase64(value: unknown, expectedSize: unknown): Uint8Array {
  if (typeof value !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error('宿主返回的二进制 Base64 无效');
  }
  if (typeof expectedSize !== 'number' || !Number.isSafeInteger(expectedSize) || expectedSize < 0 || expectedSize > MAX_RESOURCE_BYTES) {
    throw new Error('预览资源超过 512 KiB 的宿主读取限制');
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const output = new Uint8Array(expectedSize);
  let offset = 0;
  for (let index = 0; index < value.length; index += 4) {
    const a = alphabet.indexOf(value[index]);
    const b = alphabet.indexOf(value[index + 1]);
    const c = value[index + 2] === '=' ? 0 : alphabet.indexOf(value[index + 2]);
    const d = value[index + 3] === '=' ? 0 : alphabet.indexOf(value[index + 3]);
    const first = (a << 2) | (b >> 4);
    const second = ((b & 15) << 4) | (c >> 2);
    const third = ((c & 3) << 6) | d;
    if (offset < output.length) output[offset++] = first;
    if (offset < output.length) output[offset++] = second;
    if (offset < output.length) output[offset++] = third;
  }
  if (offset !== expectedSize) throw new Error('宿主返回的二进制大小与内容不一致');
  return output;
}

function unconfirmedPath(): Error {
  return Object.assign(new Error('宿主未确认预览路径安全。'), { code: 'SYMLINK_UNCONFIRMED' });
}

function requireStat(value: unknown, path: string): HostStat {
  const result = object(value);
  if (!result || result.error !== undefined || result.denied === true || result.ok === false
    || typeof result.exists !== 'boolean' || typeof result.isDir !== 'boolean'
    || typeof result.size !== 'number' || !Number.isSafeInteger(result.size) || result.size < 0) {
    throw new Error(`宿主未返回有效的文件状态：${path}`);
  }
  if (result.isSymlink !== undefined && result.isSymlink !== false) throw unconfirmedPath();
  return result as HostStat;
}

function hasPathError(error: unknown, code: string): boolean {
  return object(error)?.code === code;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

async function confirmHostPath(hostCall: HostCall, workspaceRoot: string, candidate: string, leaf: HostStat): Promise<HostStat> {
  if (UNSAFE_PATH_RE.test(workspaceRoot) || UNSAFE_PATH_RE.test(candidate)
    || (candidate !== workspaceRoot && !candidate.startsWith(`${workspaceRoot}/`))) throw unconfirmedPath();
  const parts = candidate.slice(1).split('/');
  const command = [
    `workspace=${shellQuote(workspaceRoot)}`,
    'command -p cd -P "$workspace" || exit 1',
    'command -p test . -ef "$workspace" || exit 1',
    'command -p pwd -P || exit 1',
    'prefix=',
    `for part in ${parts.map(shellQuote).join(' ')}; do`,
    '  command -p test ! -L "${prefix:-/}" && command -p test -d "${prefix:-/}" && command -p test -x "${prefix:-/}" || exit 1',
    '  prefix="$prefix/$part"',
    'done',
    'command -p test ! -L "$prefix" || exit 1',
    `command -p printf '%s\\n' "$prefix" || exit 1`,
    `command -p stat -c 'AICODE_PREVIEW_V1:%f:%s' -- "$prefix"`
  ].join('\n');
  if (utf8ByteLength(command) > MAX_COMMAND_BYTES) throw unconfirmedPath();

  let response: JsonRecord | null;
  try {
    response = object(await hostCall('host.bash', { command, timeout: PATH_CHECK_TIMEOUT_SECONDS }));
  } catch {
    throw unconfirmedPath();
  }
  if (response && response.exitCode === 93 && typeof response.output === 'string' && /^tawcroot\b/m.test(response.output)) {
    // 宿主 bash 沙箱无法挂载工作区时（tawcroot exit 93），退回已在 checkedStat 逐级确认的宿主 fs.stat 结果。
    return { ...leaf, isSymlink: false };
  }
  if (!response || response.exitCode !== 0 || response.truncated !== false || typeof response.output !== 'string'
    || response.output.length > workspaceRoot.length + candidate.length + 64 || Object.keys(response).length !== 3) throw unconfirmedPath();
  const lines = response.output.replace(/\r?\n$/, '').split(/\r?\n/);
  if (lines.length !== 3 || lines[0] !== workspaceRoot || lines[1] !== candidate) throw unconfirmedPath();
  const match = /^AICODE_PREVIEW_V1:([48])[0-9a-fA-F]{3}:(0|[1-9]\d{0,15})$/.exec(lines[2]);
  if (!match || !Number.isSafeInteger(Number(match[2]))) throw unconfirmedPath();
  return { exists: true, isDir: match[1] === '4', size: Number(match[2]), isSymlink: false };
}

function makeAdapter(hostCall: HostCall, paths: WorkspacePathGuard, workspaceRoot: string, verifyPath: boolean): PreviewAdapter {
  let verificationFailed = false;
  let lastVerified: string | undefined;
  const checkedStat = async (candidate: string): Promise<HostStat> => {
    const safe = paths.resolve(candidate);
    if (safe.length > 4096 || UNSAFE_PATH_RE.test(safe)) throw unconfirmedPath();
    const metadata = new Map<string, HostStat>();
    let needsProof = false;
    try {
      let current = '/';
      for (const part of safe.split('/')) {
        if (part) current = resolve(current, part);
        const info = requireStat(await hostCall('host.fs.stat', { path: current }), current);
        metadata.set(current, info);
        if (!info.exists) throw Object.assign(new Error('找不到预览路径。'), { code: 'NOT_FOUND' });
        if (info.isSymlink === undefined) {
          if (!verifyPath) throw unconfirmedPath();
          needsProof = true;
        }
        if (current !== safe && !info.isDir) throw unconfirmedPath();
      }
      const leaf = metadata.get(safe);
      if (!leaf) throw unconfirmedPath();
      const proof = needsProof ? await confirmHostPath(hostCall, workspaceRoot, safe, leaf) : undefined;
      if (proof && (proof.isDir !== leaf.isDir || (!leaf.isDir && proof.size !== leaf.size))) throw unconfirmedPath();
      await paths.verifyNoSymlinks(safe, async (segment) => {
        const info = metadata.get(segment);
        if (!info) throw unconfirmedPath();
        return { ...info, isSymlink: info.isSymlink ?? proof?.isSymlink };
      });
      lastVerified = safe;
      return leaf;
    } catch (error) {
      if (hasPathError(error, 'SYMLINK_UNCONFIRMED')) verificationFailed = true;
      throw error;
    }
  };

  return {
    get verificationFailed() { return verificationFailed; },
    stat: checkedStat,
    resolve(_root, relativePath) {
      return paths.resolve(relativePath);
    },
    async realpath(candidate) {
      const safe = paths.resolve(candidate);
      if (safe !== lastVerified && !(lastVerified && safe === paths.root)) await checkedStat(safe);
      return safe;
    },
    async readFile(candidate, context) {
      const safe = paths.resolve(candidate);
      const info = await checkedStat(safe);
      if (!info.exists || info.isDir) return null;
      if (info.size > MAX_RESOURCE_BYTES) throw new Error(`预览文件超过 512 KiB 限制：${safe}`);
      if (context?.kind === 'html') {
        const result = object(await hostCall('host.fs.read', { path: safe }));
        if (!result || typeof result.content !== 'string') throw new Error(`宿主未返回 HTML 文本：${safe}`);
        if (utf8ByteLength(result.content) > MAX_HTML_BYTES) throw new Error('HTML 入口超过 512 KiB 限制');
        return result.content;
      }
      const result = object(await hostCall('host.fs.readBinary', { path: safe }));
      if (!result) throw new Error(`宿主未返回预览资源：${safe}`);
      return decodeBase64(result.base64, result.size);
    }
  };
}

async function loadPreviewModule(): Promise<PreviewModule> {
  if (!previewModule) {
    const path = resolve(__dirname, 'preview-runtime/index.mjs');
    previewModule = dynamicImport(pathToFileURL(path).href);
  }
  return previewModule;
}

async function loadComponentModule(): Promise<ComponentModule> {
  if (!componentModule) {
    const path = resolve(__dirname, 'html-components/index.mjs');
    componentModule = dynamicImport(pathToFileURL(path).href);
  }
  return componentModule;
}

function sessionWorkspace(workspace: Readonly<WorkspaceContext>): WorkspaceContext {
  const workspaceRoot = workspace?.workspaceRoot;
  const designRoot = workspace?.designRoot;
  const context = readWorkspaceContext({ env: {}, workspaceRoot, designRoot });
  if (context.workspaceRoot !== workspaceRoot || context.designRoot !== designRoot || UNSAFE_PATH_RE.test(designRoot)) {
    throw new RuntimeError('INVALID_WORKSPACE_CONTEXT', '预览会话未提供有效的工作区和设计根路径。');
  }
  return context;
}

export function previewStudioPage(argsValue: unknown, hostCall: HostCall): Promise<JsonRecord | PreviewFailure> {
  return previewStudioPageWithContext(argsValue, hostCall, readWorkspaceContext);
}

export function previewStudioPageInWorkspace(
  argsValue: unknown, hostCall: HostCall, workspace: Readonly<WorkspaceContext>
): Promise<JsonRecord | PreviewFailure> {
  return previewStudioPageWithContext(argsValue, hostCall, () => sessionWorkspace(workspace));
}

async function previewStudioPageWithContext(
  argsValue: unknown, hostCall: HostCall, loadWorkspace: () => WorkspaceContext
): Promise<JsonRecord | PreviewFailure> {
  const args = object(argsValue);
  if (!args || typeof args.path !== 'string' || !args.path.trim() || args.path.length > 4096 || UNSAFE_PATH_RE.test(args.path)) {
    return failure('invalid-input', 'invalid-preview-path', 'path 必須是非空且長度不超過 4096 字符的路径。');
  }
  if (args.verifyPath !== undefined && typeof args.verifyPath !== 'boolean') {
    return failure('invalid-input', 'invalid-preview-verify-path', 'verifyPath 必须是布尔值。');
  }
  if (args.requestId !== undefined && !isValidRequestId(args.requestId)) {
    return failure('invalid-input', 'invalid-preview-request-id', 'requestId 必須是 1 到 128 字符且不能包含空白或控制字符。');
  }
  if (/^(?:https?:|file:)/i.test(args.path.trim())) {
    return failure('unavailable', 'unsupported-preview-target', '当前安全预览仅支持当前工作区内的本地 HTML 文件或包含 index.html 的目录；不抓取外部 URL。');
  }

  let adapter: PreviewAdapter | undefined;
  try {
    const context = loadWorkspace();
    const paths = new WorkspacePathGuard(context.designRoot);
    if (!isAbsolute(context.workspaceRoot) || !isAbsolute(context.designRoot)) {
      return failure('unavailable', 'workspace-context-unavailable', '当前 AiCode runtime 未提供可信的工作区根路径。');
    }
    let target: string;
    try {
      target = paths.resolve(args.path.trim());
    } catch {
      return failure('invalid-input', 'path-outside-workspace', '预览路径不在当前工作区内，或包含隐藏/敏感路径段。');
    }

    const verifyPath = Object.prototype.hasOwnProperty.call(args, 'verifyPath') && args.verifyPath === true;
    adapter = makeAdapter(hostCall, paths, context.workspaceRoot, verifyPath);
    let entry = target;
    const targetStat = await adapter.stat(target);
    if (targetStat.isDir) {
      const entries = object(await hostCall('host.fs.list', { path: target }));
      if (!entries || entries.error !== undefined || entries.denied === true || entries.ok === false
        || !Array.isArray(entries.entries) || entries.entries.length > 500) throw new Error('宿主未返回可验证的工作区目录列表');
      const items = entries.entries.map(object);
      const candidate = ['index.html', 'index.htm'].find((name) => {
        const matches = items.filter((item) => item?.name === name);
        if (matches.length > 1) throw unconfirmedPath();
        const item = matches[0];
        return item?.isDir === false && (item.isSymlink === false || (verifyPath && item.isSymlink === undefined));
      });
      if (!candidate) return failure('unavailable', 'preview-entry-not-found', '目录中没有经过宿主确认的 index.html 或 index.htm。');
      entry = paths.resolve(`${target}/${candidate}`);
      const entryStat = await adapter.stat(entry);
      const listedSize = items.find((item) => item?.name === candidate)?.size;
      if (entryStat.isDir || (listedSize !== undefined && listedSize !== entryStat.size)) throw unconfirmedPath();
    } else if (!/\.html?$/i.test(target)) {
      return failure('invalid-input', 'preview-entry-not-html', '预览目标必须是 HTML 文件或包含 index.html 的目录。');
    }

    const { readFile } = adapter;
    const relativeEntry = entry.slice(context.designRoot.length + 1);
    try {
      if (decodeURIComponent(relativeEntry) !== relativeEntry) throw new Error('HTML 入口不能包含百分号编码路径。');
    } catch {
      throw new Error('HTML 入口编码无效或会被重新解释。');
    }
    const packageAdapter = {
      resolve: adapter.resolve,
      realpath: adapter.realpath,
      readFile: (path: string, context?: { kind?: string }) => {
        if (context?.kind === 'html' && paths.resolve(path) !== entry) throw unconfirmedPath();
        return readFile(path, context);
      }
    };
    const entryHtml = await packageAdapter.readFile(entry, { kind: 'html' });
    let html = typeof entryHtml === 'string' ? entryHtml : undefined;
    let componentExpansion: Awaited<ReturnType<ComponentModule['expandComponentsAsync']>> | undefined;
    if (html !== undefined && COMPONENT_TAG_CANDIDATE_RE.test(html)) {
      const components = await loadComponentModule();
      if (components.usesComponents(html)) {
        componentExpansion = await components.expandComponentsAsync(html, {
          page: entry,
          read: (path) => readFile(path)
        });
        html = componentExpansion.html;
      }
    }
    const previewInput: JsonRecord = {
      root: context.designRoot,
      entry,
      requestId: args.requestId,
      adapter: packageAdapter,
      scriptPolicy: 'strip',
      maxHtmlBytes: MAX_HTML_BYTES,
      maxSrcdocBytes: MAX_SRCDOC_BYTES,
      maxResourceBytes: MAX_RESOURCE_BYTES,
      maxTotalResourceBytes: MAX_TOTAL_RESOURCE_BYTES,
      maxResources: 128,
      maxResourceDepth: 8,
      maxScriptModules: 64
    };
    if (html !== undefined) previewInput.html = html;
    const preview = await (await loadPreviewModule()).packageWorkspacePreview(previewInput);
    return {
      ok: true,
      status: 'ready',
      kind: preview.kind,
      source: { kind: 'file', label: entry, url: entry },
      srcdoc: preview.srcdoc,
      entry: preview.entry,
      fingerprint: preview.fingerprint,
      sanitized: true,
      degraded: preview.degraded,
      skippedResources: preview.skippedResources,
      ...(componentExpansion ? {
        componentExpansion: {
          used: componentExpansion.used,
          deps: componentExpansion.deps,
          errors: componentExpansion.errors,
          warnings: componentExpansion.warnings
        }
      } : {})
    };
  } catch (error) {
    if (adapter?.verificationFailed || hasPathError(error, 'SYMLINK_UNCONFIRMED')) {
      return failure('unavailable', 'symlink-metadata-unavailable', '无法确认当前工作区及预览路径均非符号链接，已拒绝读取。');
    }
    if (hasPathError(error, 'WORKSPACE_UNAVAILABLE') || hasPathError(error, 'INVALID_WORKSPACE_CONTEXT')) {
      return failure('unavailable', 'workspace-context-unavailable', '当前 AiCode runtime 未提供可信的工作区根路径。');
    }
    const message = error instanceof Error ? error.message : '安全预览处理失败。';
    return failure('failed', 'preview-package-failed', message.slice(0, 1024));
  }
}

export function readStudioMockInWorkspace(
  argsValue: unknown, hostCall: HostCall, workspace: Readonly<WorkspaceContext>
): Promise<JsonRecord | PreviewFailure> {
  return readStudioMock(argsValue, hostCall, () => sessionWorkspace(workspace));
}

async function readStudioMock(
  value: unknown, hostCall: HostCall, loadWorkspace: () => WorkspaceContext = readWorkspaceContext
): Promise<JsonRecord | PreviewFailure> {
  const args = object(value);
  const path = args?.path;
  if (!args || Object.keys(args).length !== 1 || typeof path !== 'string' || !isAbsolute(path)
    || path.length > 4096 || UNSAFE_PATH_RE.test(path) || !/\.html?$/i.test(path)) {
    return failure('invalid-input', 'invalid-mock-source', '请先打开当前工作区的网页。');
  }
  let checkingMock = false;
  try {
    const context = loadWorkspace();
    const paths = new WorkspacePathGuard(context.designRoot);
    const entry = paths.resolve(path);
    if (entry !== path) throw unconfirmedPath();
    const adapter = makeAdapter(hostCall, paths, context.workspaceRoot, true);
    if ((await adapter.stat(entry)).isDir) throw unconfirmedPath();
    const data = paths.resolve(`${entry.slice(0, entry.lastIndexOf('/'))}/mock.json`);
    checkingMock = true;
    const info = await adapter.stat(data);
    if (info.isDir || info.size > MAX_RESOURCE_BYTES) throw unconfirmedPath();
    const result = object(await hostCall('host.fs.read', { path: data }));
    if (!result || result.error !== undefined || result.denied === true || result.ok === false
      || typeof result.content !== 'string' || result.size !== info.size || utf8ByteLength(result.content) !== info.size) throw unconfirmedPath();
    const content = result.content.replace(/^\uFEFF/, '');
    try { JSON.parse(content); } catch {
      return failure('invalid-input', 'invalid-mock-json', 'mock.json 不是有效的 JSON。');
    }
    return { ok: true, content };
  } catch (error) {
    if (checkingMock && (hasPathError(error, 'NOT_FOUND') || hasPathError(error, 'ENOENT'))) {
      return failure('unavailable', 'mock-not-found', '当前网页目录中没有 mock.json。');
    }
    return failure('unavailable', 'mock-unavailable', '无法核实网页或数据文件，请检查文件位置、权限和大小（最多 512 KiB）。');
  }
}

export const handlers: Record<string, (args: unknown, context: { hostCall: HostCall }) => Promise<JsonRecord | PreviewFailure>> = {
  'ui.studio.preview': (args, context) => previewStudioPage(args, context.hostCall),
  'ui.studio.readMock': (args, context) => readStudioMock(args, context.hostCall)
};
