import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { TOOL_CONTRACTS, type ToolId } from '../agent/tool-registry';
import { DESIGN_TOOL_SERVICE_MAP } from '../agent/handlers/design-tools';
import type { DesignToolCallResult, DesignToolId, TextToolOutput } from '../agent/tool-types';
import { createOfflineDesignAssetServices, type OfflineDesignAssetPayload } from './offline-design-assets';
import { createOfflineDesignComponentService, type OfflineDesignComponentPayload } from './offline-design-components';
import type { HostCall, JsonRecord } from './health';

export type AgentToolHandler = (args: unknown, context: { hostCall: HostCall }) => Promise<DesignToolCallResult<TextToolOutput>> | DesignToolCallResult<TextToolOutput>;
type OfflineAssetServices = ReturnType<typeof createOfflineDesignAssetServices>;
type OfflineAssetMethod = OfflineAssetServices['findIcons'];
type OfflineComponentServices = ReturnType<typeof createOfflineDesignComponentService>;
type OfflineComponentMethod = OfflineComponentServices['findComponents'];
type AssetToolId = 'find_icons' | 'find_photos' | 'pick_style';
type MetadataRecord = Record<string, unknown>;

const unavailableMessage = '设计工具的工作区会话与业务服务尚未接入当前 AiCode runtime；未执行设计操作或生成模拟结果。';
const MAX_ASSET_JSON_BYTES = 8 * 1024 * 1024;
const MAX_TOOL_TEXT_BYTES = 64 * 1024;
const PACKAGED_ASSET_FILES = new Set(['icons-index.json', 'icons-builtin.json', 'photos-index.json', 'fonts-index.json', 'styles.json', 'manifest.json', 'motion.json', 'components-source.json']);

function asRecord(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : null;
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

function packagedAssetReader(): { dataRoot: string; readJson: (requestedPath: string) => Promise<unknown> } {
  const dataRoot = typeof __dirname === 'string' ? resolve(__dirname, 'assets/data') : '';
  const readJson = async (requestedPath: string): Promise<unknown> => {
    if (!dataRoot || typeof requestedPath !== 'string') throw Object.assign(new Error('Packaged asset root unavailable'), { code: 'ASSET_DATA_UNAVAILABLE' });
    const absolutePath = resolve(requestedPath);
    const relativePath = relative(dataRoot, absolutePath);
    if (!PACKAGED_ASSET_FILES.has(relativePath) || relativePath.includes(sep) || relativePath.startsWith('..')) {
      throw Object.assign(new Error('Asset JSON is not in the packaged allowlist'), { code: 'ASSET_PATH_FORBIDDEN' });
    }
    if (await realpath(absolutePath) !== absolutePath) throw Object.assign(new Error('Packaged asset path is not canonical'), { code: 'ASSET_PATH_FORBIDDEN' });
    const info = await lstat(absolutePath);
    if (!info.isFile() || info.isSymbolicLink()) throw Object.assign(new Error('Packaged asset JSON is not a regular file'), { code: 'ASSET_FILE_INVALID' });
    if (!Number.isSafeInteger(info.size) || info.size < 0 || info.size > MAX_ASSET_JSON_BYTES) {
      throw Object.assign(new Error('Packaged asset JSON exceeds the 8 MiB limit'), { code: 'ASSET_TOO_LARGE' });
    }
    const file = await open(absolutePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const opened = await file.stat();
      if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino || !Number.isSafeInteger(opened.size)
        || opened.size < 0 || opened.size > MAX_ASSET_JSON_BYTES) {
        throw Object.assign(new Error('Packaged asset changed during validation'), { code: 'ASSET_FILE_INVALID' });
      }
      const bytes = new Uint8Array(opened.size + 1);
      let length = 0;
      while (length < bytes.length) {
        const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
        if (!bytesRead) break;
        length += bytesRead;
      }
      if (length > opened.size || length > MAX_ASSET_JSON_BYTES) {
        throw Object.assign(new Error('Packaged asset JSON exceeds the 8 MiB limit'), { code: 'ASSET_TOO_LARGE' });
      }
      const finalStat = await file.stat();
      const finalPathStat = await lstat(absolutePath);
      if (await realpath(absolutePath) !== absolutePath || !finalPathStat.isFile() || finalPathStat.isSymbolicLink()
        || finalStat.dev !== opened.dev || finalStat.ino !== opened.ino || finalStat.size !== opened.size
        || finalPathStat.dev !== opened.dev || finalPathStat.ino !== opened.ino || finalPathStat.size !== opened.size
        || length !== opened.size) {
        throw Object.assign(new Error('Packaged asset changed during read'), { code: 'ASSET_FILE_INVALID' });
      }
      let source: string;
      try {
        source = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length));
      } catch {
        throw Object.assign(new Error('Packaged asset JSON is not valid UTF-8'), { code: 'ASSET_JSON_INVALID' });
      }
      try {
        return JSON.parse(source) as unknown;
      } catch {
        throw Object.assign(new Error('Packaged asset JSON is malformed'), { code: 'ASSET_JSON_INVALID' });
      }
    } finally {
      await file.close();
    }
  };
  return { dataRoot, readJson };
}

const packagedAssets = packagedAssetReader();
const defaultOfflineAssets = createOfflineDesignAssetServices({ dataRoot: packagedAssets.dataRoot, readJson: packagedAssets.readJson });
const defaultOfflineComponents = createOfflineDesignComponentService({ dataRoot: packagedAssets.dataRoot, readJson: packagedAssets.readJson });
const defaultOfflineFonts = createOfflineFontService({ dataRoot: packagedAssets.dataRoot, readJson: packagedAssets.readJson });

function errorResult(tool: DesignToolId, status: 'invalid-input' | 'forbidden' | 'unavailable' | 'failed', code: string, message: string, service?: string): DesignToolCallResult<TextToolOutput> {
  return { ok: false, tool, status, ...(service ? { service } : {}), error: { code, message } };
}

function bounded(value: unknown, max = 512): string | null {
  return typeof value === 'string' ? value.slice(0, max) : null;
}

function assetMetadata(payload: OfflineDesignAssetPayload): MetadataRecord[] {
  return payload.items.map((item) => {
    const summary: MetadataRecord = {
      id: item.id,
      type: item.type,
      title: item.title.slice(0, 240),
      tags: Array.isArray(item.tags) ? item.tags.filter((tag): tag is string => typeof tag === 'string').slice(0, 20).map((tag) => tag.slice(0, 160)) : [],
      license: item.license.slice(0, 160),
      licenseStatus: item.licenseStatus,
      licenseSource: bounded(item.licenseSource, 32),
      licenseNote: bounded(item.licenseNote),
      source: {
        name: bounded(item.source.name),
        url: bounded(item.source.url, 1024),
        path: item.type === 'photo' ? null : bounded(item.source.path, 1024),
        package: bounded(item.source.package),
        version: bounded(item.source.version),
        author: bounded(item.source.author),
      },
      resource: {
        status: item.resource.status,
        package: bounded(item.resource.package, 256),
        relativePath: item.type === 'photo' ? null : bounded(item.resource.relativePath, 1024),
        path: null,
        mediaType: item.resource.mediaType,
      },
    };
    for (const field of ['set', 'weight', 'builtin', 'viewBox', 'size', 'sha256', 'ratio', 'width', 'height', 'kind', 'theme', 'colors', 'fontFamily', 'fontWeight', 'radius', 'shadow', 'backgroundImage']) {
      if (item[field] !== undefined) {
        if (field === 'colors' && item.colors && typeof item.colors === 'object' && !Array.isArray(item.colors)) {
          summary.colors = Object.fromEntries(Object.entries(item.colors as Record<string, unknown>).slice(0, 32).map(([key, value]) => [key.slice(0, 80), bounded(value, 128)]));
        } else if (typeof item[field] === 'string') summary[field] = bounded(item[field], 256);
        else summary[field] = item[field];
      }
    }
    return summary;
  });
}

function assetResultText(payload: OfflineDesignAssetPayload): string {
  const items = assetMetadata(payload);
  let displayed = items;
  let document = { offline: true, matchMode: payload.matchMode, count: displayed.length, total: payload.total, issues: payload.issues, items: displayed };
  let serialized = JSON.stringify(document, null, 2);
  while (displayed.length > 0 && utf8ByteLength(`${payload.text}\n${serialized}`) > MAX_TOOL_TEXT_BYTES) {
    displayed = displayed.slice(0, displayed.length - 1);
    document = { ...document, count: displayed.length, items: displayed };
    serialized = JSON.stringify(document, null, 2);
  }
  const detail = displayed.length < items.length ? `仅展示 ${displayed.length}/${items.length} 条，以避免超过工具输出限制。` : '';
  return `${payload.text}${detail ? `\n${detail}` : ''}\n${serialized}`;
}

function componentResultText(payload: OfflineDesignComponentPayload): string {
  const items = payload.items.map((item) => ({
    id: item.id,
    title: item.title,
    category: item.category,
    needs: item.needs,
    description: bounded(item.desc, 1200),
    descriptionEn: bounded(item.desc_en, 1200),
    source: item.source ? Object.fromEntries(Object.entries(item.source).map(([key, value]) => [key, bounded(value, 512)])) : null,
    license: item.license,
    licenseStatus: item.licenseStatus,
    licenseSource: item.licenseSource,
    licenseNote: item.licenseNote,
    resource: { status: item.resource.status, path: null, bytes: item.resource.bytes },
    snippet: item.snippet,
  }));
  let displayed = items;
  let document = { offline: true, matchMode: payload.matchMode, count: displayed.length, total: payload.total, issues: payload.issues, items: displayed };
  let serialized = JSON.stringify(document, null, 2);
  while (displayed.length > 0 && utf8ByteLength(`${payload.text}\n${serialized}`) > MAX_TOOL_TEXT_BYTES) {
    displayed = displayed.slice(0, displayed.length - 1);
    document = { ...document, count: displayed.length, items: displayed };
    serialized = JSON.stringify(document, null, 2);
  }
  const detail = displayed.length < items.length ? `仅展示 ${displayed.length}/${items.length} 条，以避免超过工具输出限制。` : '';
  return `${payload.text}${detail ? `\n${detail}` : ''}\n${serialized}`;
}

function methodFor(tool: AssetToolId, services: OfflineAssetServices): OfflineAssetMethod {
  if (tool === 'find_icons') return services.findIcons;
  if (tool === 'find_photos') return services.findPhotos;
  return services.pickStyle;
}

function createAssetHandler(tool: AssetToolId, services: OfflineAssetServices): AgentToolHandler {
  return async (rawArgs) => {
    const mapping = DESIGN_TOOL_SERVICE_MAP[tool];
    const service = `${mapping.service}.${mapping.method}`;
    const args = asRecord(rawArgs);
    if (tool === 'find_photos' && args && Object.prototype.hasOwnProperty.call(args, 'dir')) {
      return errorResult(tool, 'forbidden', 'workspace-path-requires-session', '请去掉 dir 再试。助手只查自带的示例图，不读写项目目录，也不返回图片路径。', service);
    }
    let payload: OfflineDesignAssetPayload;
    try {
      payload = await methodFor(tool, services)(rawArgs as JsonRecord);
    } catch {
      return errorResult(tool, 'failed', 'asset-service-failed', '离线素材查询失败，未访问工作区或其他来源。', service);
    }
    if (payload.status === 'invalid-input') {
      return errorResult(tool, 'invalid-input', 'invalid-arguments', payload.text, service);
    }
    const mainIndex = tool === 'find_icons' ? 'icons-index.json' : tool === 'find_photos' ? 'photos-index.json' : 'styles.json';
    if (payload.status === 'unavailable' || payload.issues.some((issue) => issue.file === mainIndex && issue.code === 'missing-index')) {
      return errorResult(tool, 'unavailable', 'asset-data-unavailable', payload.text, service);
    }
    return { ok: true, tool, status: 'ok', service, result: { text: assetResultText(payload) } };
  };
}

function createUseIconsHandler(services: OfflineAssetServices): AgentToolHandler {
  return async (rawArgs) => {
    const args = asRecord(rawArgs);
    if (!args || Object.keys(args).some((key) => !['ids', 'dir'].includes(key)) || !Array.isArray(args.ids)
      || args.ids.length < 1 || args.ids.length > 24 || args.ids.some((id) => typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/.test(id))) {
      return errorResult('use_icons', 'invalid-input', 'invalid-arguments', 'ids 必须是 1 至 24 个安全图标标识。', 'icons.useIcons');
    }
    if (Object.prototype.hasOwnProperty.call(args, 'dir')) {
      return errorResult('use_icons', 'forbidden', 'workspace-path-requires-session', '按目录写入图标需绑定可信的当前工作区会话；此 runtime 只返回随包内嵌 SVG，不写入用户文件。', 'icons.useIcons');
    }
    const items: MetadataRecord[] = [];
    const missing: string[] = [];
    for (const id of args.ids as string[]) {
      const found = await services.findIcons({ query: id, count: 1 });
      const item = found.items.find((entry) => entry.id === id && entry.resource.status === 'inline' && entry.resource.content);
      const svg = String(item?.resource.content ?? '');
      if (!item || !/^<svg(?:\s|>)/.test(svg) || !svg.trimEnd().endsWith('</svg>')
        || /<(?!\/?(?:svg|path)\b)|\bon[a-z]+\s*=|\b(?:href|xlink:href)\s*=|url\s*\(|javascript:/i.test(svg)) {
        missing.push(id);
        continue;
      }
      items.push({
        id: item.id,
        svg,
        license: item.license,
        licenseStatus: item.licenseStatus,
        source: { name: bounded(item.source.name), url: bounded(item.source.url, 1024) },
      });
    }
    const text = `${items.length ? `返回 ${items.length} 个可直接内联的静态 SVG 源码。` : '所请求的图标没有可用的随包内嵌 SVG。'}${missing.length ? ` 以下标识仅有元数据或不存在: ${missing.join(', ')}。` : ''} 未写入工作区文件。\n${JSON.stringify({ items }, null, 2)}`;
    if (utf8ByteLength(text) > MAX_TOOL_TEXT_BYTES) {
      return errorResult('use_icons', 'unavailable', 'tool-output-too-large', '图标 SVG 结果超过工具输出大小限制，未返回不完整内容。', 'icons.useIcons');
    }
    return items.length
      ? { ok: true, tool: 'use_icons', status: 'ok', service: 'icons.useIcons', result: { text } }
      : errorResult('use_icons', 'unavailable', 'inline-icons-unavailable', text, 'icons.useIcons');
  };
}

function createComponentHandler(services: OfflineComponentServices): AgentToolHandler {
  return async (rawArgs) => {
    let payload: OfflineDesignComponentPayload;
    try {
      payload = await services.findComponents(rawArgs);
    } catch {
      return errorResult('find_components', 'failed', 'component-service-failed', '离线组件查询失败，未执行组件代码或访问其他来源。', 'components.findComponents');
    }
    if (payload.status === 'invalid-input') {
      return errorResult('find_components', 'invalid-input', 'invalid-arguments', payload.text, 'components.findComponents');
    }
    if (payload.status === 'unavailable') {
      return errorResult('find_components', 'unavailable', 'component-data-unavailable', payload.text, 'components.findComponents');
    }
    return { ok: true, tool: 'find_components', status: 'ok', service: 'components.findComponents', result: { text: componentResultText(payload) } };
  };
}

type OfflineFontService = ReturnType<typeof createOfflineFontService>;
type FontIndexRecord = {
  readonly package?: unknown;
  readonly version?: unknown;
  readonly license?: unknown;
  readonly fonts?: unknown;
};
type OfflineFontPayload = {
  readonly status: 'ok' | 'invalid-input' | 'unavailable';
  readonly code: string;
  readonly text: string;
  readonly document?: MetadataRecord;
};
type ParsedFontInput = {
  readonly font: string;
  readonly variable?: string;
  readonly hasWritePath: boolean;
};

const FONT_INPUT_FIELDS = ['font', 'var', 'file', 'dir'] as const;
const FONT_MATCH_FIELDS = ['id', 'family', 'zh', 'en'] as const;
const CSS_VARIABLE_RE = /^--[A-Za-z_][A-Za-z0-9_-]{0,60}$/;
const CSS_INJECTION_RE = /[\u0000-\u001f\u007f{}<>;"'`\\]|\/\*|\*\/|(?:url|var|expression|javascript)\s*\(/i;

function own(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function validLocalDataRoot(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && !value.includes('\0')
    && (!/^[a-z][a-z\d+.-]*:/i.test(value) || /^[A-Za-z]:[\\/]/.test(value))
    && !value.startsWith('//') && !value.startsWith('\\\\');
}

function fontText(args: JsonRecord, key: string, max: number, required = false): string | undefined {
  if (!own(args, key)) {
    if (required) throw Object.assign(new TypeError(`${key} 为必填字段`), { code: 'invalid-arguments' });
    return undefined;
  }
  const value = args[key];
  if (typeof value !== 'string') throw Object.assign(new TypeError(`${key} 必须是字符串`), { code: 'invalid-arguments' });
  const text = value.trim();
  if (!text || text.length > max || text.includes('\0')) {
    throw Object.assign(new TypeError(`${key} 为空、过长或包含不允许的字符`), { code: 'invalid-arguments' });
  }
  return text;
}

function parseFontInput(raw: unknown): ParsedFontInput {
  const args = asRecord(raw);
  if (!args || ![Object.prototype, null].includes(Object.getPrototypeOf(args))
    || Object.getOwnPropertySymbols(args).length || Object.keys(args).some((key) => !FONT_INPUT_FIELDS.includes(key as typeof FONT_INPUT_FIELDS[number]))) {
    throw Object.assign(new TypeError('仅支持声明的 font、var、file、dir 参数。'), { code: 'invalid-arguments' });
  }
  const font = fontText(args, 'font', 200, true) as string;
  if (CSS_INJECTION_RE.test(font)) {
    throw Object.assign(new TypeError('font 包含不允许的 CSS 语法字符。'), { code: 'css-injection' });
  }
  const variable = fontText(args, 'var', 64);
  if (variable !== undefined && (!CSS_VARIABLE_RE.test(variable) || CSS_INJECTION_RE.test(variable))) {
    throw Object.assign(new TypeError('var 必须是安全的 CSS 自定义属性名。'), { code: 'unsafe-css-variable' });
  }
  const file = fontText(args, 'file', 4096);
  const dir = fontText(args, 'dir', 4096);
  return { font, ...(variable === undefined ? {} : { variable }), hasWritePath: file !== undefined || dir !== undefined };
}

function safeFontString(value: unknown, max: number): string | null {
  if (typeof value !== 'string' || !value.trim() || value.length > max || CSS_INJECTION_RE.test(value)) return null;
  return value.trim();
}

function nonnegativeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function fontWeights(value: unknown): number[] | null {
  if (value === null) return null;
  if (!Array.isArray(value)) return null;
  const weights = value.filter((weight): weight is number => Number.isSafeInteger(weight) && weight >= 1 && weight <= 1000);
  return weights.length === value.length ? weights : null;
}

function fontMetadata(entry: JsonRecord, index: FontIndexRecord): MetadataRecord | null {
  const id = safeFontString(entry.id, 200);
  const family = safeFontString(entry.family, 240);
  if (!id || !family) return null;
  return {
    id,
    family,
    zh: safeFontString(entry.zh, 240),
    en: safeFontString(entry.en, 240),
    category: safeFontString(entry.cat, 80),
    language: safeFontString(entry.lang, 80),
    descriptionZh: safeFontString(entry.nzh, 1200),
    descriptionEn: safeFontString(entry.nen, 1200),
    file: safeFontString(entry.file, 1024),
    size: nonnegativeInteger(entry.size),
    sha256: safeFontString(entry.sha256, 128),
    weights: fontWeights(entry.weights),
    subset: safeFontString(entry.subset, 80),
    source: safeFontString(entry.source, 2048),
    package: safeFontString(index.package, 256),
    version: safeFontString(index.version, 128),
    license: safeFontString(index.license, 256),
  };
}

function cssFallback(category: unknown): string {
  return category === 'serif' ? 'serif' : category === 'mono' ? 'monospace' : 'sans-serif';
}

function fontPayloadText(document: MetadataRecord, variable: string | undefined): string {
  const font = document.font as MetadataRecord;
  const matchedBy = String(document.matchedBy);
  const variableNote = variable ? ` 已生成 ${variable} CSS 变量声明及对应使用方式。` : '';
  const text = `已按随包 fonts-index.json 的 ${matchedBy} 字段精确匹配字体 ${String(font.family)}。这是离线只读结果：CSS 依赖设备已有字体，不加载、复制或返回字体二进制；未写入文件，也未访问工作区或网络。${variableNote}`;
  return `${text}\n${JSON.stringify(document, null, 2)}`;
}

export interface OfflineFontServiceOptions {
  readonly readJson?: (path: string) => unknown | Promise<unknown>;
  readonly dataRoot?: string;
}

export function createOfflineFontService(options: OfflineFontServiceOptions = {}) {
  const dataRoot = options.dataRoot ?? 'dist/assets/data';
  const useFonts = async (rawArgs: unknown): Promise<OfflineFontPayload> => {
    let input: ParsedFontInput;
    try {
      input = parseFontInput(rawArgs);
    } catch (error) {
      const code = error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code : 'invalid-arguments';
      return { status: 'invalid-input', code, text: error instanceof Error ? error.message : '工具参数无效。' };
    }
    if (input.hasWritePath) {
      return {
        status: 'unavailable',
        code: 'offline-write-unavailable',
        text: 'use_fonts 当前仅支持离线只读匹配；传入 dir 或 file 需要写入路径，因此明确 unavailable。未读取、写入或修改任何文件，也未访问网络。',
      };
    }
    if (!validLocalDataRoot(dataRoot) || typeof options.readJson !== 'function') {
      return { status: 'unavailable', code: 'font-data-unavailable', text: '随包 fonts-index.json 不可用，未生成字体 CSS 或访问其他来源。' };
    }
    let rawIndex: unknown;
    try {
      rawIndex = await options.readJson(`${dataRoot.replace(/[\\/]+$/, '')}/fonts-index.json`);
    } catch {
      return { status: 'unavailable', code: 'font-data-unavailable', text: '随包 fonts-index.json 读取失败，未生成字体 CSS 或访问其他来源。' };
    }
    const index = asRecord(rawIndex) as FontIndexRecord | null;
    if (!index || !Array.isArray(index.fonts)) {
      return { status: 'unavailable', code: 'font-data-unavailable', text: '随包 fonts-index.json 缺少有效 fonts 目录，未生成字体 CSS。' };
    }
    let match: JsonRecord | null = null;
    let matchedBy: typeof FONT_MATCH_FIELDS[number] | null = null;
    for (const value of index.fonts) {
      const entry = asRecord(value);
      if (!entry) continue;
      const field = FONT_MATCH_FIELDS.find((key) => entry[key] === input.font);
      if (field) {
        match = entry;
        matchedBy = field;
        break;
      }
    }
    if (!match || !matchedBy) {
      return { status: 'unavailable', code: 'font-not-found', text: `随包 fonts-index.json 中没有与 ${input.font} 完全匹配的字体 ID、family、中文名或英文名；未生成 CSS。` };
    }
    const metadata = fontMetadata(match, index);
    if (!metadata) {
      return { status: 'unavailable', code: 'font-metadata-invalid', text: '匹配到的字体元数据不安全或不完整，未生成 CSS。' };
    }
    const family = metadata.family as string;
    const cssValue = `"${family}", ${cssFallback(metadata.category)}`;
    const css: MetadataRecord = {
      fontFamily: `font-family: ${cssValue};`,
    };
    if (input.variable) {
      css.variable = `${input.variable}: ${cssValue};`;
      css.usage = `font-family: var(${input.variable});`;
    }
    const document: MetadataRecord = {
      offline: true,
      readOnly: true,
      matchedBy,
      font: metadata,
      css,
      limitations: [
        'CSS 只引用设备已有字体，不加载或嵌入随包字体二进制。',
        '当前模式不写入文件；dir/file 会明确返回 unavailable。',
      ],
    };
    const text = fontPayloadText(document, input.variable);
    if (utf8ByteLength(text) > MAX_TOOL_TEXT_BYTES) {
      return { status: 'unavailable', code: 'tool-output-too-large', text: '字体元数据超过工具输出限制，未返回不完整 CSS 或元数据。' };
    }
    return { status: 'ok', code: 'ok', text, document };
  };
  return Object.freeze({ useFonts });
}

function createUseFontsHandler(services: OfflineFontService): AgentToolHandler {
  return async (rawArgs) => {
    let payload: OfflineFontPayload;
    try {
      payload = await services.useFonts(rawArgs);
    } catch {
      return errorResult('use_fonts', 'failed', 'font-service-failed', '离线字体查询失败，未访问工作区、网络或其他来源。', 'fonts.useFonts');
    }
    if (payload.status === 'invalid-input') {
      return errorResult('use_fonts', 'invalid-input', payload.code, payload.text, 'fonts.useFonts');
    }
    if (payload.status === 'unavailable') {
      return errorResult('use_fonts', 'unavailable', payload.code, payload.text, 'fonts.useFonts');
    }
    return { ok: true, tool: 'use_fonts', status: 'ok', service: 'fonts.useFonts', result: { text: payload.text } };
  };
}

export function createAgentToolHandlers(
  offlineAssets: OfflineAssetServices = defaultOfflineAssets,
  offlineComponents: OfflineComponentServices = defaultOfflineComponents,
  offlineFonts: OfflineFontService = defaultOfflineFonts,
): Record<string, AgentToolHandler> {
  const activeAssets: Record<AssetToolId, AgentToolHandler> = {
    find_icons: createAssetHandler('find_icons', offlineAssets),
    find_photos: createAssetHandler('find_photos', offlineAssets),
    pick_style: createAssetHandler('pick_style', offlineAssets),
  };
  const activeComponents = createComponentHandler(offlineComponents);
  const useIcons = createUseIconsHandler(offlineAssets);
  const useFonts = createUseFontsHandler(offlineFonts);
  return Object.freeze(Object.fromEntries(TOOL_CONTRACTS.map((contract) => {
    const tool = contract.id as ToolId;
    const mapping = DESIGN_TOOL_SERVICE_MAP[tool as keyof typeof DESIGN_TOOL_SERVICE_MAP];
    if (tool === 'find_components') return [contract.handler, activeComponents];
    if (tool === 'use_icons') return [contract.handler, useIcons];
    if (tool === 'use_fonts') return [contract.handler, useFonts];
    const active = tool in activeAssets ? activeAssets[tool as AssetToolId] : null;
    if (active) return [contract.handler, active];
    return [contract.handler, () => errorResult(tool as DesignToolId, 'unavailable', 'service-unavailable', unavailableMessage, `${mapping.service}.${mapping.method}`)];
  })));
}

export const agentToolHandlers = createAgentToolHandlers();
