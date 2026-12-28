export type JsonRecord = Record<string, unknown>;

export interface DesignToolInvocationContext {
  readonly sessionId?: unknown;
  readonly workspaceRoot?: unknown;
  readonly cwd?: unknown;
}

export interface SessionDesignTarget {
  readonly kind: 'file' | 'proxy';
  readonly targetKey: string;
  readonly root?: string;
}

export interface SessionWorkspace {
  readonly sessionId: string;
  readonly workspaceRoot: string;
  readonly cwd: string;
  readonly active: boolean;
  readonly designTarget?: SessionDesignTarget | null;
}

export interface DesignToolScope extends SessionWorkspace {
  readonly designRoot?: string;
}

export interface ResolvedWorkspacePath {
  readonly status: 'resolved' | 'rejected';
  readonly path?: string;
  readonly realPath?: string;
  readonly exists?: boolean;
  readonly kind?: 'file' | 'directory' | 'other';
  readonly code?: string;
  readonly message?: string;
}

export interface SessionContextService {
  resolve(sessionId: string): Promise<SessionWorkspace | null> | SessionWorkspace | null;
}

export interface WorkspacePathService {
  resolve(input: {
    readonly sessionId: string;
    readonly workspaceRoot: string;
    readonly cwd: string;
    readonly value: string;
    readonly baseDir?: string;
    readonly mustExist: boolean;
    readonly expectedKind?: 'file' | 'directory' | 'any';
  }): Promise<ResolvedWorkspacePath> | ResolvedWorkspacePath;
}

export type DesignToolServiceMethod = (
  args: JsonRecord,
  scope: DesignToolScope
) => Promise<unknown> | unknown;

export interface DesignRuntimeCapabilities {
  readonly platform: 'mobile' | 'desktop' | 'unknown';
  readonly screenshotCaptureAvailable?: boolean;
  readonly developmentServerProxyAvailable?: boolean;
}

export interface DesignToolServices {
  readonly runtime?: DesignRuntimeCapabilities;
  readonly sessions?: SessionContextService;
  readonly paths?: WorkspacePathService;
  readonly previewController?: { readonly previewPage?: DesignToolServiceMethod };
  readonly changeLog?: { readonly readDesignChanges?: DesignToolServiceMethod };
  readonly quality?: { readonly checkDesign?: DesignToolServiceMethod };
  readonly capture?: { readonly lookDesign?: DesignToolServiceMethod };
  readonly handoff?: { readonly handoffDesign?: DesignToolServiceMethod };
  readonly pixelDiff?: { readonly compareDesign?: DesignToolServiceMethod };
  readonly designSystem?: { readonly extractDesignSystem?: DesignToolServiceMethod };
  readonly frames?: { readonly saveFrame?: DesignToolServiceMethod };
  readonly photos?: { readonly findPhotos?: DesignToolServiceMethod };
  readonly icons?: {
    readonly findIcons?: DesignToolServiceMethod;
    readonly useIcons?: DesignToolServiceMethod;
  };
  readonly components?: { readonly findComponents?: DesignToolServiceMethod };
  readonly fonts?: { readonly useFonts?: DesignToolServiceMethod };
  readonly styles?: { readonly pickStyle?: DesignToolServiceMethod };
}

export interface DesignToolError {
  readonly code: string;
  readonly message: string;
}

export interface DesignToolResult {
  readonly ok: boolean;
  readonly tool: DesignToolName;
  readonly status: 'ok' | 'invalid-input' | 'forbidden' | 'unavailable' | 'failed';
  readonly service?: string;
  readonly result?: unknown;
  readonly error?: DesignToolError;
}

export type DesignToolName =
  | 'preview_page'
  | 'read_design_changes'
  | 'check_design'
  | 'look_design'
  | 'extract_design_system'
  | 'handoff_design'
  | 'compare_design'
  | 'find_photos'
  | 'find_icons'
  | 'use_icons'
  | 'find_components'
  | 'use_fonts'
  | 'pick_style'
  | 'save_frame';

export interface DesignToolHandler {
  (args: unknown, context: DesignToolInvocationContext): Promise<DesignToolResult>;
}

export type DesignAgentHandlerName =
  | 'tools.preview_page'
  | 'tools.read_design_changes'
  | 'tools.check_design'
  | 'tools.look_design'
  | 'tools.extract_design_system'
  | 'tools.save_frame'
  | 'tools.find_photos'
  | 'tools.find_icons'
  | 'tools.use_icons'
  | 'tools.find_components'
  | 'tools.use_fonts'
  | 'tools.pick_style'
  | 'tools.handoff_design'
  | 'tools.compare_design';

export const DESIGN_TOOL_HANDLER_NAMES = Object.freeze({
  preview_page: 'tools.preview_page',
  read_design_changes: 'tools.read_design_changes',
  check_design: 'tools.check_design',
  look_design: 'tools.look_design',
  extract_design_system: 'tools.extract_design_system',
  save_frame: 'tools.save_frame',
  find_photos: 'tools.find_photos',
  find_icons: 'tools.find_icons',
  use_icons: 'tools.use_icons',
  find_components: 'tools.find_components',
  use_fonts: 'tools.use_fonts',
  pick_style: 'tools.pick_style',
  handoff_design: 'tools.handoff_design',
  compare_design: 'tools.compare_design',
} satisfies Record<DesignToolName, DesignAgentHandlerName>);

export const DESIGN_TOOL_SERVICE_MAP = Object.freeze({
  preview_page: Object.freeze({ service: 'previewController', method: 'previewPage', requiresDesign: false }),
  read_design_changes: Object.freeze({ service: 'changeLog', method: 'readDesignChanges', requiresDesign: true }),
  check_design: Object.freeze({ service: 'quality', method: 'checkDesign', requiresDesign: true }),
  look_design: Object.freeze({ service: 'capture', method: 'lookDesign', requiresDesign: true }),
  extract_design_system: Object.freeze({ service: 'designSystem', method: 'extractDesignSystem', requiresDesign: false }),
  handoff_design: Object.freeze({ service: 'handoff', method: 'handoffDesign', requiresDesign: true }),
  compare_design: Object.freeze({ service: 'pixelDiff', method: 'compareDesign', requiresDesign: true }),
  find_photos: Object.freeze({ service: 'photos', method: 'findPhotos', requiresDesign: false }),
  find_icons: Object.freeze({ service: 'icons', method: 'findIcons', requiresDesign: false }),
  use_icons: Object.freeze({ service: 'icons', method: 'useIcons', requiresDesign: false }),
  find_components: Object.freeze({ service: 'components', method: 'findComponents', requiresDesign: false }),
  use_fonts: Object.freeze({ service: 'fonts', method: 'useFonts', requiresDesign: false }),
  pick_style: Object.freeze({ service: 'styles', method: 'pickStyle', requiresDesign: false }),
  save_frame: Object.freeze({ service: 'frames', method: 'saveFrame', requiresDesign: false }),
} satisfies Record<DesignToolName, { service: string; method: string; requiresDesign: boolean }>);

const DESIGN_KINDS = new Set([
  'web', 'app', 'miniprogram', 'tablet', 'desktop', 'embedded', 'poster', 'slides', 'email',
  'resume', 'document', 'bigscreen', 'diagram', 'plugin', 'framed'
]);
const FRAMEWORKS = new Set(['same', 'react', 'vue', 'next', 'html', 'uniapp', 'weapp', 'flutter', 'lvgl', 'qml']);
const MATERIAL_KINDS = new Set(['photo', 'object', 'texture', 'art']);
const ICON_SETS = new Set(['tabler', 'phosphor']);
const ICON_WEIGHTS = new Set(['outline', 'filled', 'regular', 'bold', 'fill']);
const RATIOS = new Set(['landscape', 'portrait', 'square']);
const MOTION_CATEGORIES = new Set([
  'mobile', 'shop', 'web', 'chart', 'embedded', 'ai', 'bg', 'button', 'input', 'slider', 'nav', 'card', 'gesture', 'loading', 'text'
]);
const MAX_TEXT = 4096;
const INPUT_FIELDS: Readonly<Record<DesignToolName, readonly string[]>> = Object.freeze({
  preview_page: ['target', 'kind', 'size', 'devices', 'screens'],
  read_design_changes: ['targetKey', 'from', 'limit'],
  check_design: ['screens', 'sizes', 'dark', 'click', 'images'],
  look_design: ['screens', 'size', 'at', 'selector', 'dark', 'click'],
  extract_design_system: ['sources', 'name', 'default'],
  handoff_design: ['framework', 'dest', 'batch', 'screens'],
  compare_design: ['url', 'screen', 'state', 'size', 'at', 'dark', 'whole'],
  find_photos: ['query', 'kind', 'dir', 'count', 'ratio'],
  find_icons: ['query', 'set', 'weight', 'count'],
  use_icons: ['ids', 'dir'],
  find_components: ['query', 'category', 'needs', 'id', 'count'],
  use_fonts: ['font', 'var', 'file', 'dir'],
  pick_style: ['subject', 'kind', 'count'],
  save_frame: ['dir'],
});

function record(value: unknown): JsonRecord | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as JsonRecord;
}

function inputFailure(tool: DesignToolName, code: string, message: string): DesignToolResult {
  return { ok: false, tool, status: 'invalid-input', error: { code, message } };
}

function forbidden(tool: DesignToolName, code: string, message: string): DesignToolResult {
  return { ok: false, tool, status: 'forbidden', error: { code, message } };
}

function unavailable(tool: DesignToolName, service: string, message: string): DesignToolResult {
  return { ok: false, tool, status: 'unavailable', service, error: { code: 'service-unavailable', message } };
}

function failed(tool: DesignToolName, service: string): DesignToolResult {
  return { ok: false, tool, status: 'failed', service, error: { code: 'service-failed', message: '服务调用失败，未生成可确认的结果。' } };
}

function textValue(
  args: JsonRecord,
  key: string,
  options: { required?: boolean; max?: number; allowEmpty?: boolean } = {}
): string | undefined {
  const value = args[key];
  if (value === undefined && !options.required) return undefined;
  if (typeof value !== 'string') throw new TypeError(`${key} 必须是字符串`);
  const text = value.trim();
  if ((!options.allowEmpty && !text) || text.length > (options.max ?? MAX_TEXT) || text.includes('\0')) {
    throw new TypeError(`${key} 为空、过长或包含不允许的字符`);
  }
  return text;
}

function enumValue(args: JsonRecord, key: string, values: ReadonlySet<string>, required = false): string | undefined {
  const value = textValue(args, key, { required });
  if (value !== undefined && !values.has(value)) throw new TypeError(`${key} 不是支持的值`);
  return value;
}

function boolValue(args: JsonRecord, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new TypeError(`${key} 必须是布尔值`);
  return value;
}

function numberValue(
  args: JsonRecord,
  key: string,
  options: { integer?: boolean; min: number; max: number; required?: boolean }
): number | undefined {
  const value = args[key];
  if (value === undefined && !options.required) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || (options.integer && !Number.isInteger(value))
    || value < options.min || value > options.max) {
    throw new TypeError(`${key} 超出允许范围`);
  }
  return value;
}

function stringArray(args: JsonRecord, key: string, options: { min?: number; max?: number; required?: boolean } = {}): string[] | undefined {
  const value = args[key];
  if (value === undefined && !options.required) return undefined;
  if (!Array.isArray(value) || value.length < (options.min ?? 0) || value.length > (options.max ?? 60)) {
    throw new TypeError(`${key} 必须是长度在允许范围内的字符串数组`);
  }
  return value.map((item, index) => {
    if (typeof item !== 'string') throw new TypeError(`${key}[${index}] 必须是字符串`);
    const text = item.trim();
    if (!text || text.length > MAX_TEXT || text.includes('\0')) throw new TypeError(`${key}[${index}] 无效`);
    return text;
  });
}

function validSize(value: string, options: { widthOnly?: boolean } = {}): boolean {
  const match = options.widthOnly
    ? /^(\d{2,5})(?:x(\d{2,5}))?$/i.exec(value)
    : /^(\d{2,5})x(\d{2,5})$/i.exec(value);
  if (!match) return false;
  const width = Number(match[1]);
  const height = match[2] === undefined ? width : Number(match[2]);
  return width >= 64 && width <= 8000 && height >= 64 && height <= 8000;
}

function validateSize(args: JsonRecord, key: string, widthOnly = false): string | undefined {
  const value = textValue(args, key);
  if (value !== undefined && !validSize(value, { widthOnly })) throw new TypeError(`${key} 必须是有效尺寸`);
  return value;
}

function isAbsolutePath(value: string): boolean {
  return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || /^\\\\[^\\]+\\[^\\]+/.test(value);
}

function normalizeForContainment(value: string): string {
  let normalized = value.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (/^[A-Za-z]:/.test(normalized)) normalized = normalized[0].toLowerCase() + normalized.slice(1);
  if (normalized.length > 1) normalized = normalized.replace(/\/$/, '');
  return normalized;
}

function isWithin(root: string, candidate: string): boolean {
  const base = normalizeForContainment(root);
  const path = normalizeForContainment(candidate);
  if (path.split('/').includes('..')) return false;
  const caseInsensitive = /^[a-z]:\//i.test(base);
  const left = caseInsensitive ? base.toLowerCase() : base;
  const right = caseInsensitive ? path.toLowerCase() : path;
  return right === left || right.startsWith(left === '/' ? '/' : `${left}/`);
}

function hasSensitiveChild(root: string, candidate: string): boolean {
  const base = normalizeForContainment(root);
  const path = normalizeForContainment(candidate);
  if (path.split('/').includes('..')) return false;
  const caseInsensitive = /^[a-z]:\//i.test(base);
  const left = caseInsensitive ? base.toLowerCase() : base;
  const right = caseInsensitive ? path.toLowerCase() : path;
  if (right === left) return false;
  const relative = right.slice(left === '/' ? 1 : left.length + 1);
  return relative.split('/').some((segment) => segment.startsWith('.'));
}

function safeRelative(value: string): boolean {
  if (isAbsolutePath(value) || value.startsWith('//') || value.includes('\\')) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return false;
  }
  return !decoded.includes('\0') && !decoded.split('/').some((part) => part === '..' || part === '.');
}

function isLocalServer(value: string): boolean {
  if (/^\d{1,5}$/.test(value)) return Number(value) >= 1 && Number(value) <= 65535;
  const match = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{1,5})(?:\/[^\s]*)?$/i.exec(value);
  const route = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d+(\/[^?#]*)?/i.exec(value)?.[1];
  return !!match && Number(match[1]) >= 1 && Number(match[1]) <= 65535 && (!route || routeIsSafe(route));
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\/[^\s/]+(?:\/[^\s]*)?$/i.test(value) && !/^https?:\/\/[^/@]+@/i.test(value);
}

function routeIsSafe(value: string): boolean {
  if (value.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(value) || value.includes('\\')) return false;
  const pathPart = value.split(/[?#]/, 1)[0];
  if (pathPart && !safeRelative(pathPart.replace(/^\//, ''))) return false;
  const state = /(?:\?|&)state=([^&#]*)/i.exec(value);
  if (state && !/^[A-Za-z0-9_-]{1,32}$/.test(state[1])) return false;
  return true;
}

function screenRefIsSafe(value: string): boolean {
  if (value.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(value) || value.includes('\\')) return false;
  const pathPart = value.split(/[?#]/, 1)[0].replace(/^\//, '');
  if (pathPart && !safeRelative(pathPart)) return false;
  const state = /(?:\?|&)state=([^&#]*)/i.exec(value);
  return !state || /^[A-Za-z0-9_-]{1,32}$/.test(state[1]);
}

function normalizeArgs(tool: DesignToolName, raw: unknown): JsonRecord {
  const args = record(raw);
  if (!args) throw new TypeError('工具参数必须是 JSON 对象');
  const allowed = new Set(INPUT_FIELDS[tool]);
  const extra = Object.keys(args).find((key) => !allowed.has(key));
  if (extra) throw new TypeError(`不支持参数：${extra}`);
  const output: JsonRecord = { ...args };
  switch (tool) {
    case 'preview_page': {
      textValue(args, 'target', { required: true, max: 4096 });
      const kind = enumValue(args, 'kind', DESIGN_KINDS);
      if (kind !== undefined) output.kind = kind;
      validateSize(args, 'size');
      const devices = stringArray(args, 'devices', { max: 20 });
      if (devices) {
        for (const size of devices) if (!validSize(size)) throw new TypeError('devices 中包含无效尺寸');
      }
      const screens = stringArray(args, 'screens', { max: 60 });
      if (screens && screens.some((screen) => !routeIsSafe(screen))) throw new TypeError('screens 中包含不安全的本地路由');
      break;
    }
    case 'read_design_changes': {
      textValue(args, 'targetKey', { required: true, max: 4096 });
      numberValue(args, 'from', { integer: true, min: 1, max: Number.MAX_SAFE_INTEGER });
      numberValue(args, 'limit', { integer: true, min: 1, max: 10 });
      break;
    }
    case 'check_design': {
      const screens = stringArray(args, 'screens', { max: 60 });
      if (screens && screens.some((screen) => !screenRefIsSafe(screen))) throw new TypeError('screens 中包含不安全的页面引用');
      const sizes = stringArray(args, 'sizes', { max: 4 });
      if (sizes && sizes.some((size) => !validSize(size))) throw new TypeError('sizes 中包含无效尺寸');
      boolValue(args, 'dark');
      textValue(args, 'click', { max: 1024 });
      boolValue(args, 'images');
      break;
    }
    case 'look_design': {
      const screens = stringArray(args, 'screens', { max: 4 });
      if (screens && screens.some((screen) => !screenRefIsSafe(screen))) throw new TypeError('screens 中包含不安全的页面引用');
      validateSize(args, 'size', true);
      enumValue(args, 'at', new Set(['top', 'bottom', 'full']));
      textValue(args, 'selector', { max: 1024 });
      boolValue(args, 'dark');
      textValue(args, 'click', { max: 1024 });
      break;
    }
    case 'extract_design_system': {
      stringArray(args, 'sources', { required: true, min: 1, max: 5 });
      textValue(args, 'name', { max: 200 });
      boolValue(args, 'default');
      break;
    }
    case 'handoff_design': {
      enumValue(args, 'framework', FRAMEWORKS);
      textValue(args, 'dest', { max: 4096 });
      numberValue(args, 'batch', { integer: true, min: 1, max: Number.MAX_SAFE_INTEGER });
      const screens = stringArray(args, 'screens', { max: 12 });
      if (screens && screens.some((screen) => !screenRefIsSafe(screen))) throw new TypeError('screens 中包含不安全的页面引用');
      break;
    }
    case 'compare_design': {
      textValue(args, 'url', { required: true, max: 4096 });
      const screen = textValue(args, 'screen', { max: 4096 });
      if (screen !== undefined && !screenRefIsSafe(screen)) throw new TypeError('screen 包含不安全的页面引用');
      const state = textValue(args, 'state', { max: 32 });
      if (state !== undefined && !/^[A-Za-z0-9_-]{1,32}$/.test(state)) throw new TypeError('state 格式不正确');
      validateSize(args, 'size', true);
      enumValue(args, 'at', new Set(['top', 'bottom']));
      boolValue(args, 'dark');
      boolValue(args, 'whole');
      break;
    }
    case 'find_photos': {
      textValue(args, 'query', { required: true, max: 1000 });
      enumValue(args, 'kind', MATERIAL_KINDS);
      textValue(args, 'dir', { max: 4096 });
      numberValue(args, 'count', { integer: true, min: 1, max: 8 });
      enumValue(args, 'ratio', RATIOS);
      break;
    }
    case 'find_icons': {
      textValue(args, 'query', { required: true, max: 1000 });
      enumValue(args, 'set', ICON_SETS);
      enumValue(args, 'weight', ICON_WEIGHTS);
      numberValue(args, 'count', { integer: true, min: 1, max: 30 });
      break;
    }
    case 'use_icons': {
      const ids = stringArray(args, 'ids', { required: true, min: 1, max: 24 });
      if (ids?.some((id) => !/^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/.test(id))) throw new TypeError('ids 中包含无效图标 ID');
      textValue(args, 'dir', { max: 4096 });
      break;
    }
    case 'find_components': {
      textValue(args, 'query', { max: 1000 });
      enumValue(args, 'category', MOTION_CATEGORIES);
      enumValue(args, 'needs', new Set(['css', 'js']));
      textValue(args, 'id', { max: 200 });
      numberValue(args, 'count', { integer: true, min: 1, max: 20 });
      break;
    }
    case 'use_fonts': {
      textValue(args, 'font', { required: true, max: 200 });
      const variable = textValue(args, 'var', { max: 64 });
      if (variable !== undefined && !/^--[A-Za-z0-9_-]{1,60}$/.test(variable)) throw new TypeError('var 必须是 CSS 自定义属性名');
      const file = textValue(args, 'file', { max: 4096 });
      if (file !== undefined && (!safeRelative(file) || !/\.(?:css|html?)$/i.test(file))) throw new TypeError('file 必须是设计目录内的 CSS 或 HTML 相对路径');
      textValue(args, 'dir', { max: 4096 });
      break;
    }
    case 'pick_style': {
      textValue(args, 'subject', { required: true, max: 1000 });
      enumValue(args, 'kind', DESIGN_KINDS);
      numberValue(args, 'count', { integer: true, min: 1, max: 3 });
      break;
    }
    case 'save_frame':
      textValue(args, 'dir', { required: true, max: 4096 });
      break;
  }
  for (const key of allowed) {
    const value = output[key];
    if (typeof value === 'string') output[key] = value.trim();
    else if (Array.isArray(value)) output[key] = value.map((item) => typeof item === 'string' ? item.trim() : item);
  }
  return output;
}

function requiredSessionId(context: DesignToolInvocationContext): string | null {
  return typeof context?.sessionId === 'string' && context.sessionId.trim() && context.sessionId.length <= 256
    ? context.sessionId.trim()
    : null;
}

function isAbsolute(value: string): boolean {
  return isAbsolutePath(value);
}

async function resolvePath(
  tool: DesignToolName,
  scope: SessionWorkspace,
  paths: WorkspacePathService | undefined,
  value: string,
  options: { baseDir?: string; mustExist: boolean; expectedKind?: 'file' | 'directory' | 'any' }
): Promise<{ path?: string; realPath?: string; exists?: boolean; kind?: 'file' | 'directory' | 'other'; error?: DesignToolResult }> {
  if (!paths) return { error: unavailable(tool, 'workspacePaths', '缺少工作区路径校验服务，无法安全处理本地文件路径。') };
  let resolved: ResolvedWorkspacePath;
  try {
    resolved = await paths.resolve({
      sessionId: scope.sessionId,
      workspaceRoot: scope.workspaceRoot,
      cwd: scope.cwd,
      value,
      ...(options.baseDir ? { baseDir: options.baseDir } : {}),
      mustExist: options.mustExist,
      ...(options.expectedKind ? { expectedKind: options.expectedKind } : {}),
    });
  } catch {
    return { error: failed(tool, 'workspacePaths') };
  }
  if (!resolved || resolved.status !== 'resolved' || typeof resolved.path !== 'string' || typeof resolved.realPath !== 'string') {
    return { error: forbidden(tool, resolved?.code || 'path-rejected', resolved?.message || '文件路径未通过工作区校验。') };
  }
  if (!isAbsolute(resolved.path) || !isAbsolute(resolved.realPath)
    || !isWithin(scope.workspaceRoot, resolved.path)
    || !isWithin(scope.workspaceRoot, resolved.realPath)
    || (options.baseDir && (!isWithin(options.baseDir, resolved.path) || !isWithin(options.baseDir, resolved.realPath)))) {
    return { error: forbidden(tool, 'outside-workspace', '文件或软链接目标必须位于当前会话工作区和允许的设计目录内。') };
  }
  if (hasSensitiveChild(scope.workspaceRoot, resolved.path) || hasSensitiveChild(scope.workspaceRoot, resolved.realPath)
    || (options.baseDir && (hasSensitiveChild(options.baseDir, resolved.path) || hasSensitiveChild(options.baseDir, resolved.realPath)))) {
    return { error: forbidden(tool, 'sensitive-path', '不能读取或写入工作区中的隐藏或敏感路径。') };
  }
  if (options.mustExist && resolved.exists !== true) return { error: forbidden(tool, 'path-not-found', '指定路径不存在。') };
  if (options.expectedKind && options.expectedKind !== 'any' && resolved.kind !== options.expectedKind) {
    return { error: forbidden(tool, 'path-kind-mismatch', '指定路径类型不符合工具要求。') };
  }
  return { path: resolved.path, realPath: resolved.realPath, exists: resolved.exists, kind: resolved.kind };
}

function localInput(value: string): string {
  if (!/^file:\/\//i.test(value)) return value;
  const raw = value.replace(/^file:\/\//i, '').replace(/^localhost(?=\/)/i, '');
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function withDesignRoot(scope: SessionWorkspace, root: string): DesignToolScope {
  return { ...scope, designRoot: root };
}

async function currentDesignScope(
  tool: DesignToolName,
  scope: SessionWorkspace,
  paths: WorkspacePathService | undefined,
  required: boolean
): Promise<{ scope?: DesignToolScope; error?: DesignToolResult }> {
  const target = scope.designTarget;
  if (!target) {
    return required
      ? { error: forbidden(tool, 'design-not-open', '当前会话没有已确认的设计预览范围。') }
      : { scope };
  }
  if (typeof target.targetKey !== 'string' || !target.targetKey.trim() || !['file', 'proxy'].includes(target.kind)) {
    return { error: forbidden(tool, 'invalid-design-context', '当前会话的设计范围无效。') };
  }
  if (target.kind === 'proxy') return { scope };
  if (typeof target.root !== 'string' || !target.root.trim()) {
    return { error: forbidden(tool, 'invalid-design-context', '当前本地设计范围缺少根目录。') };
  }
  const root = await resolvePath(tool, scope, paths, target.root, { mustExist: true, expectedKind: 'directory' });
  if (root.error) return { error: root.error };
  return {
    scope: {
      ...withDesignRoot(scope, root.realPath as string),
      designTarget: { ...target, root: root.realPath as string },
    },
  };
}

async function prepareToolArgs(
  tool: DesignToolName,
  args: JsonRecord,
  scope: DesignToolScope,
  paths: WorkspacePathService | undefined
): Promise<{ args?: JsonRecord; error?: DesignToolResult }> {
  const output = { ...args };
  const designRoot = scope.designRoot;
  const setPath = async (
    field: string,
    raw: string,
    options: { baseDir?: string; mustExist: boolean; expectedKind?: 'file' | 'directory' | 'any' }
  ): Promise<DesignToolResult | undefined> => {
    const found = await resolvePath(tool, scope, paths, raw, options);
    if (found.error) return found.error;
    output[field] = found.path;
    return undefined;
  };
  const pathField = (field: string): string | undefined => typeof args[field] === 'string' && (args[field] as string).trim()
    ? (args[field] as string).trim()
    : undefined;

  switch (tool) {
    case 'preview_page': {
      const target = args.target as string;
      if (isLocalServer(target)) {
        output.target = target.startsWith('http') ? target : `http://${target}`;
        break;
      }
      if (/^https?:\/\//i.test(target) || /^file:/i.test(target)) {
        if (!/^file:\/\//i.test(target)) return { error: forbidden(tool, 'non-local-target', '预览目标只允许本机会话工作区文件或本地开发服务器。') };
      }
      const resolved = await resolvePath(tool, scope, paths, localInput(target), { mustExist: true, expectedKind: 'any' });
      if (resolved.error) return { error: resolved.error };
      output.target = resolved.path;
      if (resolved.kind !== 'directory' && !/\.html?$/i.test(String(resolved.path))) {
        return { error: forbidden(tool, 'preview-target-not-html', '本地预览目标必须是 HTML 文件或设计目录。') };
      }
      break;
    }
    case 'check_design':
    case 'look_design':
      if (scope.designTarget?.kind === 'file') {
        for (const screen of (args.screens as string[] | undefined) || []) {
          if (/\.html?(?:[?#]|$)/i.test(screen)) {
            if (!designRoot) return { error: forbidden(tool, 'design-root-unavailable', '当前设计目录不可用，无法验证页面文件。') };
            const page = screen.split(/[?#]/, 1)[0].replace(/^\//, '');
            const checked = await resolvePath(tool, scope, paths, page, { baseDir: designRoot, mustExist: true, expectedKind: 'file' });
            if (checked.error) return { error: checked.error };
          }
        }
      }
      break;
    case 'extract_design_system': {
      const sources = args.sources as string[];
      for (let index = 0; index < sources.length; index++) {
        const source = sources[index];
        if (isHttpUrl(source)) continue;
        if (/^[a-z][a-z\d+.-]*:/i.test(source) && !/^[A-Za-z]:[\\/]/.test(source)) {
          return { error: forbidden(tool, 'unsupported-source-scheme', '来源只支持 HTTP(S) 网站或工作区内的本地路径。') };
        }
        const checked = await resolvePath(tool, scope, paths, source, { mustExist: true, expectedKind: 'any' });
        if (checked.error) return { error: checked.error };
        sources[index] = checked.path as string;
      }
      output.sources = sources;
      break;
    }
    case 'handoff_design': {
      const requested = pathField('dest');
      const sessionFolder = scope.sessionId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'session';
      const dest = requested || `handoff/${sessionFolder}`;
      const resolved = await resolvePath(tool, scope, paths, dest, { mustExist: false, expectedKind: 'any' });
      if (resolved.error) return { error: resolved.error };
      if (resolved.exists === true && resolved.kind !== 'directory') {
        return { error: forbidden(tool, 'destination-not-directory', '代码交付目标已存在但不是目录。') };
      }
      output.dest = resolved.path;
      if (designRoot && isWithin(designRoot, resolved.realPath as string)) {
        return { error: forbidden(tool, 'destination-inside-design', '代码交付目录不能位于设计稿自身目录内。') };
      }
      break;
    }
    case 'compare_design': {
      const url = args.url as string;
      if (isLocalServer(url)) break;
      if (/^https?:\/\//i.test(url) && !/^file:/i.test(url)) {
        return { error: forbidden(tool, 'non-local-target', '比对目标只允许本地开发服务器或当前工作区内的文件。') };
      }
      const checked = await setPath('url', localInput(url), { mustExist: true, expectedKind: 'any' });
      if (checked) return { error: checked };
      break;
    }
    case 'find_photos':
    case 'use_icons':
    case 'use_fonts': {
      const dir = pathField('dir');
      const chosen = dir || designRoot;
      if (!chosen) return { error: forbidden(tool, 'design-root-unavailable', '请先打开设计，或提供位于工作区内的 dir。') };
      const resolved = await setPath('dir', chosen, { mustExist: true, expectedKind: 'directory' });
      if (resolved) return { error: resolved };
      if (tool === 'use_fonts') {
        const file = pathField('file') || 'tokens.css';
        const checked = await resolvePath(tool, scope, paths, file, { baseDir: output.dir as string, mustExist: true, expectedKind: 'file' });
        if (checked.error) return { error: checked.error };
        output.file = file;
      }
      break;
    }
    case 'save_frame': {
      const resolved = await setPath('dir', args.dir as string, { mustExist: true, expectedKind: 'directory' });
      if (resolved) return { error: resolved };
      const frameJson = await resolvePath(tool, scope, paths, 'frame.json', { baseDir: output.dir as string, mustExist: true, expectedKind: 'file' });
      if (frameJson.error) return { error: frameJson.error };
      break;
    }
  }
  return { args: output };
}

function runtimeAvailabilityError(tool: DesignToolName, args: JsonRecord, runtime?: DesignRuntimeCapabilities): DesignToolResult | null {
  const mapping = DESIGN_TOOL_SERVICE_MAP[tool];
  if (runtime?.platform === 'mobile' && tool === 'preview_page' && isLocalServer(args.target as string)
    && runtime.developmentServerProxyAvailable !== true) {
    return unavailable(tool, `${mapping.service}.${mapping.method}`, '当前移动端环境没有开发服务器代理能力；请在可连接本机开发服务的桌面运行时使用预览。');
  }
  if (runtime?.platform === 'mobile'
    && (tool === 'look_design' || tool === 'handoff_design' || tool === 'compare_design' || tool === 'save_frame')
    && runtime.screenshotCaptureAvailable !== true) {
    return unavailable(tool, `${mapping.service}.${mapping.method}`, '当前移动端环境没有可用的截图采集能力，未伪造截图或导出结果。');
  }
  return null;
}

function methodFor(tool: DesignToolName, services: DesignToolServices): DesignToolServiceMethod | undefined {
  switch (tool) {
    case 'preview_page': return services.previewController?.previewPage;
    case 'read_design_changes': return services.changeLog?.readDesignChanges;
    case 'check_design': return services.quality?.checkDesign;
    case 'look_design': return services.capture?.lookDesign;
    case 'extract_design_system': return services.designSystem?.extractDesignSystem;
    case 'handoff_design': return services.handoff?.handoffDesign;
    case 'compare_design': return services.pixelDiff?.compareDesign;
    case 'find_photos': return services.photos?.findPhotos;
    case 'find_icons': return services.icons?.findIcons;
    case 'use_icons': return services.icons?.useIcons;
    case 'find_components': return services.components?.findComponents;
    case 'use_fonts': return services.fonts?.useFonts;
    case 'pick_style': return services.styles?.pickStyle;
    case 'save_frame': return services.frames?.saveFrame;
  }
}

export function createDesignToolHandlers(services: DesignToolServices): Readonly<Record<DesignToolName, DesignToolHandler>> {
  const tools = Object.keys(DESIGN_TOOL_SERVICE_MAP) as DesignToolName[];
  const handlers = {} as Record<DesignToolName, DesignToolHandler>;
  for (const tool of tools) {
    handlers[tool] = async (rawArgs, context) => {
      let args: JsonRecord;
      try {
        args = normalizeArgs(tool, rawArgs);
      } catch (error) {
        return inputFailure(tool, 'invalid-arguments', error instanceof Error ? error.message : '工具参数无效。');
      }
      const sessionId = requiredSessionId(context);
      if (!sessionId) return forbidden(tool, 'session-required', '缺少可信的当前会话 ID。');
      if (!services.sessions) return unavailable(tool, 'sessionContext', '缺少会话与工作区上下文服务。');
      if (!services.sessions.resolve) return unavailable(tool, 'sessionContext', '会话与工作区上下文服务未提供 resolve 接口。');

      let session: SessionWorkspace | null;
      try {
        session = await services.sessions.resolve(sessionId);
      } catch {
        return failed(tool, 'sessionContext');
      }
      if (!session || session.active !== true || session.sessionId !== sessionId) {
        return forbidden(tool, 'session-not-authorized', '会话不存在、未激活或与当前调用不匹配。');
      }
      if (typeof session.workspaceRoot !== 'string' || !isAbsolute(session.workspaceRoot)
        || typeof session.cwd !== 'string' || !isAbsolute(session.cwd) || !isWithin(session.workspaceRoot, session.cwd)) {
        return forbidden(tool, 'invalid-workspace-context', '会话工作区上下文无效。');
      }
      if (typeof context.workspaceRoot === 'string' && normalizeForContainment(context.workspaceRoot) !== normalizeForContainment(session.workspaceRoot)) {
        return forbidden(tool, 'workspace-mismatch', '工具调用工作区与当前会话工作区不一致。');
      }
      if (typeof context.cwd === 'string' && normalizeForContainment(context.cwd) !== normalizeForContainment(session.cwd)) {
        return forbidden(tool, 'cwd-mismatch', '工具调用目录与当前会话目录不一致。');
      }

      const needsDesignScope = DESIGN_TOOL_SERVICE_MAP[tool].requiresDesign
        || tool === 'find_photos' || tool === 'use_icons' || tool === 'use_fonts';
      const current = needsDesignScope
        ? await currentDesignScope(tool, session, services.paths, DESIGN_TOOL_SERVICE_MAP[tool].requiresDesign)
        : { scope: session as DesignToolScope };
      if (current.error) return current.error;
      const scope = current.scope as DesignToolScope;
      const method = methodFor(tool, services);
      if (!method) {
        const mapping = DESIGN_TOOL_SERVICE_MAP[tool];
        return unavailable(tool, `${mapping.service}.${mapping.method}`, `缺少 ${mapping.service}.${mapping.method} 服务，未生成模拟结果。`);
      }
      const runtimeError = runtimeAvailabilityError(tool, args, services.runtime);
      if (runtimeError) return runtimeError;
      if (tool === 'read_design_changes' && scope.designTarget?.targetKey !== args.targetKey) {
        return forbidden(tool, 'target-key-mismatch', 'targetKey 与当前会话的设计范围不匹配。');
      }
      const prepared = await prepareToolArgs(tool, args, scope, services.paths);
      if (prepared.error) return prepared.error;
      try {
        const mapping = DESIGN_TOOL_SERVICE_MAP[tool];
        const result = await method.call(services[mapping.service as keyof DesignToolServices], prepared.args as JsonRecord, scope);
        if (result === undefined) return failed(tool, `${mapping.service}.${mapping.method}`);
        return { ok: true, tool, status: 'ok', service: `${mapping.service}.${mapping.method}`, result };
      } catch {
        return failed(tool, `${DESIGN_TOOL_SERVICE_MAP[tool].service}.${DESIGN_TOOL_SERVICE_MAP[tool].method}`);
      }
    };
  }
  return Object.freeze(handlers);
}

export function createAgentToolHandlers(services: DesignToolServices): Readonly<Record<DesignAgentHandlerName, DesignToolHandler>> {
  const handlers = createDesignToolHandlers(services);
  const output = {} as Record<DesignAgentHandlerName, DesignToolHandler>;
  for (const [tool, handlerName] of Object.entries(DESIGN_TOOL_HANDLER_NAMES) as Array<[DesignToolName, DesignAgentHandlerName]>) {
    output[handlerName] = handlers[tool];
  }
  return Object.freeze(output);
}
