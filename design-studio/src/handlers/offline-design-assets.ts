import type { DesignToolScope, DesignToolServices, JsonRecord } from '../agent/handlers/design-tools';

type AssetFile = 'icons-index.json' | 'icons-builtin.json' | 'styles.json' | 'photos-index.json' | 'manifest.json';
type AssetType = 'icon' | 'photo' | 'style' | 'embedded-style';
type Operation = 'icons' | 'photos' | 'styles';

export interface OfflineDesignAssetOptions {
  readonly readJson?: (path: string) => unknown | Promise<unknown>;
  readonly dataRoot?: string;
}

export interface OfflineDesignAssetIssue {
  readonly code: string;
  readonly message: string;
  readonly file?: AssetFile;
}

export interface OfflineDesignAsset extends JsonRecord {
  readonly id: string;
  readonly type: AssetType;
  readonly title: string;
  readonly license: string;
  readonly licenseStatus: 'declared' | 'unknown';
  readonly source: JsonRecord;
  readonly resource: {
    readonly status: 'inline' | 'metadata-only' | 'bundled-record';
    readonly package: string | null;
    readonly relativePath: string | null;
    readonly path: null;
    readonly mediaType: string | null;
    readonly content: string | null;
  };
}

export interface OfflineDesignAssetPayload {
  readonly status: 'ok' | 'no-resources' | 'invalid-input' | 'unavailable';
  readonly offline: true;
  readonly query: string | null;
  readonly limit: number | null;
  readonly count: number;
  readonly total: number | null;
  readonly matchMode: 'keyword' | 'catalog-order' | null;
  readonly items: readonly OfflineDesignAsset[];
  readonly issues: readonly OfflineDesignAssetIssue[];
  readonly text: string;
}

type AssetMethod = (args: JsonRecord, scope?: DesignToolScope) => Promise<OfflineDesignAssetPayload>;
type Input = {
  query: string;
  count: number;
  kind?: string;
  set?: string;
  weight?: string;
  ratio?: string;
  license?: string;
};
type Loaded = { value: JsonRecord | null; issue?: OfflineDesignAssetIssue };

const FIELDS: Readonly<Record<Operation, readonly string[]>> = {
  icons: ['query', 'set', 'weight', 'count', 'license'],
  photos: ['query', 'kind', 'dir', 'count', 'ratio', 'license'],
  styles: ['subject', 'kind', 'count', 'license'],
};
const ENUMS: Readonly<Record<string, readonly string[]>> = {
  set: ['tabler', 'phosphor'],
  weight: ['outline', 'filled', 'regular', 'bold', 'fill'],
  ratio: ['landscape', 'portrait', 'square'],
};
const PHOTO_KINDS = ['photo', 'object', 'texture', 'art'];
const DESIGN_KINDS = ['web', 'app', 'miniprogram', 'tablet', 'desktop', 'embedded', 'poster', 'slides', 'email', 'resume', 'document', 'bigscreen', 'diagram', 'framed', 'plugin'];
const SEARCH_FIELDS = ['id', 'title', 'name', 'zh', 'en', 'alt', 'altEn', 'dzh', 'den', 'nzh', 'nen', 'desc', 'desc_en', 'cat', 'theme', 'kind', 'set', 'weight'];
const ID = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/;
const own = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null;
const normalized = (value: string): string => value.normalize('NFKC').toLowerCase().trim();
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && !!entry.trim()) : [];

function record(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : null;
}

function argument(args: JsonRecord, key: string, required = false, max = 1000): string | undefined {
  const value = args[key];
  if (value === undefined && !required) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) throw new TypeError('invalid-argument');
  return value.trim();
}

function parseInput(operation: Operation, raw: unknown): Input {
  const args = record(raw);
  if (!args || ![Object.prototype, null].includes(Object.getPrototypeOf(args))
    || Object.getOwnPropertySymbols(args).length || Object.keys(args).some((key) => !FIELDS[operation].includes(key))) {
    throw new TypeError('invalid-arguments');
  }
  const limits = operation === 'icons' ? [12, 30] : operation === 'photos' ? [3, 8] : [1, 3];
  const count = args.count === undefined ? limits[0] : args.count;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1 || count > limits[1]) throw new TypeError('invalid-count');
  const output: Input = { query: argument(args, operation === 'styles' ? 'subject' : 'query', true) as string, count };
  for (const key of ['set', 'weight', 'ratio', 'kind'] as const) {
    if (!FIELDS[operation].includes(key)) continue;
    const value = argument(args, key);
    const choices = key === 'kind' ? operation === 'photos' ? PHOTO_KINDS : DESIGN_KINDS : ENUMS[key];
    if (value !== undefined && !choices.includes(value)) throw new TypeError('invalid-option');
    if (value !== undefined) output[key] = value;
  }
  output.license = argument(args, 'license', false, 200);
  if (operation === 'photos') argument(args, 'dir', false, 4096);
  return output;
}

function unknownLicense(value: string): boolean {
  const label = normalized(value);
  return /^(?:not[_ -]declared)(?:[_ -][a-z0-9]+)*$/.test(label)
    || ['unknown', 'unspecified', 'none', 'n/a', '未注明', '未声明', '未标注', '未标明', '未知', '未提供'].includes(label);
}

function licensing(entry: JsonRecord, index: JsonRecord, collection: JsonRecord): JsonRecord & Pick<OfflineDesignAsset, 'license' | 'licenseStatus'> {
  const levels = [['entry', entry], ['index', index], ['collection', collection]] as const;
  const found = levels.find(([, level]) => own(level, 'license'));
  const note = levels.find(([, level]) => own(level, 'license') || text(level.licenseNote));
  const license = found ? text(found[1].license) ?? 'NOT_DECLARED' : 'NOT_DECLARED';
  return {
    license,
    licenseStatus: unknownLicense(license) ? 'unknown' : 'declared',
    licenseSource: found?.[0] ?? 'not-declared',
    licenseNote: text(note?.[1].licenseNote),
  };
}

function nonnegative(value: unknown, positive = false): number | null {
  return typeof value === 'number' && Number.isFinite(value) && (positive ? value > 0 : value >= 0) ? value : null;
}

function sourceFor(entry: JsonRecord, index: JsonRecord, collection: JsonRecord, upstream: JsonRecord): JsonRecord {
  const setSources = record(collection.sources);
  const explicit = entry.source ?? index.source ?? (typeof entry.set === 'string' ? setSources?.[entry.set] : undefined) ?? collection.source;
  const source = record(explicit);
  const sourceString = text(explicit);
  return {
    name: text(source?.name) ?? (sourceString && !/^https?:\/\//i.test(sourceString) ? sourceString : null)
      ?? text(entry.set) ?? text(upstream.name),
    url: text(source?.url) ?? (sourceString && /^https?:\/\//i.test(sourceString) ? sourceString : null) ?? text(upstream.repository),
    path: text(source?.path) ?? text(collection.sourceFile),
    package: text(source?.package) ?? text(index.package) ?? text(collection.package),
    version: text(source?.version) ?? text(index.version) ?? text(collection.packageVersion),
    author: text(source?.author),
  };
}

function assetFor(entry: JsonRecord, type: AssetType, index: JsonRecord, manifest: JsonRecord, file: AssetFile): OfflineDesignAsset {
  const declared = record(record(manifest.collections)?.[type]) ?? {};
  const samePackage = (!own(declared, 'package') || declared.package === index.package)
    && (!own(declared, 'packageVersion') || declared.packageVersion === index.version);
  const collection = type === 'photo' && !samePackage ? {} : declared;
  const upstream = record(manifest.upstream) ?? {};
  const common: OfflineDesignAsset = {
    id: entry.id as string,
    type,
    title: text(entry.zh) ?? text(entry.name) ?? text(entry.alt) ?? text(entry.en) ?? entry.id as string,
    tags: [...strings(entry.tags)],
    ...licensing(entry, index, collection),
    source: sourceFor(entry, index, collection, upstream),
    provenance: {
      index: file,
      upstream: text(upstream.name),
      upstreamVersion: text(upstream.version),
      upstreamPath: text(collection.sourceFile),
    },
    resource: {
      status: type === 'style' || type === 'embedded-style' ? 'bundled-record' : 'metadata-only',
      package: text(index.package) ?? text(collection.package),
      relativePath: null,
      path: null,
      mediaType: null,
      content: null,
    },
  };
  for (const field of SEARCH_FIELDS) {
    if (!['id', 'title'].includes(field) && text(entry[field]) !== null) common[field] = text(entry[field]);
  }
  if (type === 'icon') {
    common.builtin = entry.builtin === true;
    common.viewBox = text(entry.viewBox);
    common.size = nonnegative(entry.size);
    common.sha256 = text(entry.sha256);
  } else if (type === 'photo') {
    const width = nonnegative(entry.w, true);
    const height = nonnegative(entry.h, true);
    common.width = width;
    common.height = height;
    common.ratio = width === null || height === null ? null : width === height ? 'square' : width > height ? 'landscape' : 'portrait';
    common.kind = 'photo';
    common.size = nonnegative(entry.size);
    common.sha256 = text(entry.sha256);
    const theme = record(record(index.themes)?.[String(entry.theme)]);
    common.themeKeywords = [text(theme?.label), ...strings(theme?.words)].filter((value): value is string => value !== null);
  } else {
    const colors = record(entry.c);
    common.colors = colors ? Object.fromEntries(Object.entries(colors).filter(([, value]) => typeof value === 'string')) : null;
    common.fontFamily = text(entry.head);
    common.fontWeight = nonnegative(entry.w);
    common.radius = nonnegative(entry.radius);
    common.shadow = text(entry.shadow);
    common.backgroundImage = text(entry.bgImage);
  }
  return common;
}

function valuesOf(item: OfflineDesignAsset): string[] {
  return [...SEARCH_FIELDS.map((field) => item[field]), ...strings(item.tags), ...strings(item.themeKeywords)]
    .filter((value): value is string => typeof value === 'string').map(normalized);
}

function ranked(items: OfflineDesignAsset[], query: string): OfflineDesignAsset[] {
  const phrase = normalized(query);
  const terms = new Set([phrase, ...phrase.split(/[\s,，、;；:：/|+&()（）\[\]【】"'“”]+/).filter(Boolean)]);
  const stopWords = new Set(['a', 'an', 'and', 'for', 'in', 'is', 'not', 'of', 'on', 'or', 'the', 'this', 'to', 'with']);
  for (const term of [...terms]) if (term !== phrase && (term.length < 3 || stopWords.has(term))) terms.delete(term);
  const rows = items.map((item, position) => ({ item, position, values: valuesOf(item) }));
  for (const row of rows) {
    for (const value of row.values) if (value.length > 1 && /[\u3400-\u9fff]/u.test(value) && phrase.includes(value)) terms.add(value);
  }
  return rows.map((row) => ({
    ...row,
    score: [...terms].reduce((score, term) => score + (normalized(row.item.id) === term ? 100
      : normalized(row.item.title) === term ? 64 : row.values.some((value) => value === term) ? 16
      : row.values.some((value) => value.includes(term)) ? 4 : 0), 0),
  })).filter((row) => row.score > 0).sort((a, b) => b.score - a.score || a.position - b.position).map((row) => row.item);
}

function payload(status: OfflineDesignAssetPayload['status'], input: Input | null, items: OfflineDesignAsset[], total: number | null,
  issues: OfflineDesignAssetIssue[], matchMode: OfflineDesignAssetPayload['matchMode'] = null): OfflineDesignAssetPayload {
  const detail = status === 'invalid-input' ? '参数无效：请检查字段、类型、枚举及 count 范围。'
    : status === 'unavailable' ? '离线资源适配器不可用，未生成或读取其他来源的资源。'
    : status === 'no-resources' ? '这次查询没有可返回的离线记录。'
    : `返回 ${items.length} 条离线目录记录。${matchMode === 'catalog-order' ? '题材未命中关键词，仅按固定目录顺序提供参考，不代表题材匹配。' : ''}`;
  const access = items[0]?.type === 'photo' ? '助手只返回文字记录，不提供图片或图片路径。可在「素材」或「图库」查看自带示例图的离线缩略图。'
    : items.some((item) => item.resource.status === 'metadata-only') ? '只有文字记录的图标不能当作本地文件使用。' : '';
  const warning = items.some((item) => item.licenseStatus === 'unknown') ? '许可未注明不代表已获授权。' : '';
  return {
    status, offline: true, query: input?.query ?? null, limit: input?.count ?? null, count: items.length, total, matchMode, items, issues,
    text: `${detail}${access}未联网、下载、复制或写入工作区。${warning}`,
  };
}

export function createOfflineDesignAssetServices(options: OfflineDesignAssetOptions = {}) {
  const dataRoot = options.dataRoot ?? 'dist/assets/data';
  const validRoot = typeof dataRoot === 'string' && !!dataRoot.trim() && !dataRoot.includes('\0')
    && (!/^[a-z][a-z\d+.-]*:/i.test(dataRoot) || /^[A-Za-z]:[\\/]/.test(dataRoot)) && !dataRoot.startsWith('//') && !dataRoot.startsWith('\\\\');
  const load = async (file: AssetFile): Promise<Loaded> => {
    try {
      const value = await options.readJson!(`${dataRoot.replace(/[\\/]+$/, '')}/${file}`);
      if (value === null || value === undefined) return { value: null, issue: { code: 'missing-index', file, message: '包内资源数据缺失。' } };
      const object = record(value);
      return object ? { value: object } : { value: null, issue: { code: 'invalid-index', file, message: '资源数据不是 JSON 对象。' } };
    } catch (error) {
      const code = record(error)?.code;
      const missing = ['ENOENT', 'ENOTDIR', 'NOT_FOUND', 'FILE_NOT_FOUND'].includes(typeof code === 'string' ? code : '');
      return { value: null, issue: { code: missing ? 'missing-index' : 'adapter-error', file, message: missing ? '包内资源数据缺失。' : '离线 JSON 适配器读取失败。' } };
    }
  };
  const run = async (operation: Operation, raw: unknown): Promise<OfflineDesignAssetPayload> => {
    let input: Input;
    try {
      input = parseInput(operation, raw);
    } catch {
      return payload('invalid-input', null, [], null, [{ code: 'invalid-arguments', message: '参数必须符合服务支持的字段、类型和范围。' }]);
    }
    if (!validRoot || typeof options.readJson !== 'function') {
      return payload('unavailable', input, [], null, [{ code: validRoot ? 'adapter-unavailable' : 'invalid-data-root', message: '需要本地资源根路径与 readJson 适配器。' }]);
    }
    if (operation === 'photos' && input.kind && input.kind !== 'photo') {
      return payload('no-resources', input, [], null, [{ code: 'kind-not-bundled', message: '助手只查示例图。要看藏品的离线缩略图，请打开「素材」或「图库」。' }]);
    }
    const file: AssetFile = operation === 'icons' ? 'icons-index.json' : operation === 'photos' ? 'photos-index.json' : 'styles.json';
    const type: AssetType = operation === 'icons' ? 'icon' : operation === 'photos' ? 'photo' : input.kind === 'embedded' ? 'embedded-style' : 'style';
    const entriesKey = type === 'embedded-style' ? 'embeddedStyles' : operation === 'icons' ? 'icons' : operation === 'photos' ? 'photos' : 'styles';
    const [index, manifest] = await Promise.all([load(file), load('manifest.json')]);
    const issues = [index.issue, manifest.issue].filter((issue): issue is OfflineDesignAssetIssue => !!issue);
    if (!index.value) return payload(index.issue?.code === 'adapter-error' ? 'unavailable' : 'no-resources', input, [], null, issues);
    const entries = index.value[entriesKey];
    if (!Array.isArray(entries)) return payload('no-resources', input, [], null, [...issues, { code: 'invalid-index', file, message: '资源目录缺少所需的记录数组。' }]);
    const seen = new Set<string>();
    const items: OfflineDesignAsset[] = [];
    for (const value of entries) {
      const entry = record(value);
      if (!entry || typeof entry.id !== 'string' || !ID.test(entry.id) || seen.has(entry.id)) continue;
      seen.add(entry.id);
      items.push(assetFor(entry, type, index.value, manifest.value ?? {}, file));
    }
    if (items.length !== entries.length) issues.push({ code: 'invalid-records', file, message: '已忽略无有效 ID 或重复 ID 的资源记录。' });
    const filtered = items.filter((item) => (!input.set || item.set === input.set) && (!input.weight || item.weight === input.weight)
      && (!input.ratio || item.ratio === input.ratio)
      && (!input.license || (unknownLicense(input.license) ? item.licenseStatus === 'unknown' : normalized(item.license) === normalized(input.license))));
    let hits = ranked(filtered, input.query);
    const matchMode = operation === 'styles' && !hits.length && filtered.length ? 'catalog-order' : 'keyword';
    if (matchMode === 'catalog-order') hits = filtered;
    const selected = hits.slice(0, input.count);
    if (operation === 'icons' && selected.some((item) => item.builtin === true)) {
      const inline = await load('icons-builtin.json');
      if (inline.issue) issues.push(inline.issue);
      for (let position = 0; position < selected.length; position++) {
        const item = selected[position];
        const content = inline.value && own(inline.value, item.id) ? inline.value[item.id] : undefined;
        if (item.builtin === true && typeof content === 'string' && /^<svg(?:\s|>)/.test(content) && content.trimEnd().endsWith('</svg>')) {
          selected[position] = { ...item, resource: { ...item.resource, status: 'inline', mediaType: 'image/svg+xml', content } };
        } else if (item.builtin === true && inline.value) {
          issues.push({ code: 'inline-asset-missing', file: 'icons-builtin.json', message: '目录中的内置图标没有可返回的内联 SVG，仅提供元数据。' });
        }
      }
    }
    return payload(selected.length ? 'ok' : 'no-resources', input, selected, hits.length, issues, matchMode);
  };
  const findIcons: AssetMethod = (args) => run('icons', args);
  const findPhotos: AssetMethod = (args) => run('photos', args);
  const pickStyle: AssetMethod = (args) => run('styles', args);
  const services = {
    icons: Object.freeze({ findIcons }),
    photos: Object.freeze({ findPhotos }),
    styles: Object.freeze({ pickStyle }),
  } satisfies Pick<DesignToolServices, 'icons' | 'photos' | 'styles'>;
  return Object.freeze({ ...services, findIcons, findPhotos, pickStyle });
}
