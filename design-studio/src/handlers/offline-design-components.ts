import type { JsonRecord } from '../agent/handlers/design-tools';

type ComponentFile = 'motion.json' | 'components-source.json';
type ComponentSource = Readonly<Record<string, string | null>> | null;
type MatchMode = 'id' | 'keyword' | 'catalog-order' | null;

export interface OfflineDesignComponentOptions {
  readonly readJson?: (path: string) => unknown | Promise<unknown>;
  readonly dataRoot?: string;
}

export interface OfflineDesignComponentIssue {
  readonly code: string;
  readonly message: string;
  readonly file?: ComponentFile;
}

export interface OfflineDesignComponentSnippet {
  readonly html: string;
  readonly css: string;
  readonly js: string;
}

export interface OfflineDesignComponent extends JsonRecord {
  readonly id: string;
  readonly type: 'component';
  readonly title: string;
  readonly category: string;
  readonly needs: 'css' | 'js';
  readonly source: ComponentSource;
  readonly license: string;
  readonly licenseStatus: 'declared' | 'unknown';
  readonly licenseSource: 'component-source' | 'upstream-project';
  readonly snippet: OfflineDesignComponentSnippet | null;
  readonly resource: {
    readonly status: 'metadata-only' | 'inline' | 'source-unavailable';
    readonly relativePath: string | null;
    readonly path: null;
    readonly mediaType: 'text/html' | null;
    readonly content: string | null;
    readonly bytes: number | null;
  };
}

export interface OfflineDesignComponentPayload {
  readonly status: 'ok' | 'no-resources' | 'invalid-input' | 'unavailable';
  readonly offline: true;
  readonly query: string | null;
  readonly category: string | null;
  readonly needs: string | null;
  readonly id: string | null;
  readonly limit: number | null;
  readonly count: number;
  readonly total: number | null;
  readonly matchMode: MatchMode;
  readonly items: readonly OfflineDesignComponent[];
  readonly issues: readonly OfflineDesignComponentIssue[];
  readonly text: string;
}

type Input = { query: string; category: string | null; needs: string | null; id: string | null; count: number };
type Meta = JsonRecord & {
  id: string; zh: string; en: string; cat: string; needs: 'css' | 'js'; source: ComponentSource;
};
type Loaded = { value: JsonRecord | null; issue?: OfflineDesignComponentIssue };

const CATEGORIES = ['mobile', 'shop', 'web', 'chart', 'embedded', 'ai', 'bg', 'button', 'input', 'slider', 'nav', 'card', 'gesture', 'loading', 'text'];
const FIELDS = ['query', 'category', 'needs', 'id', 'count'];
const META_FIELDS = ['id', 'zh', 'en', 'cat', 'desc', 'desc_en', 'needs', 'play', 'hint', 'hint_en', 'source', 'prompt', 'prompt_en'];
const SEARCH_FIELDS = ['id', 'zh', 'en', 'cat', 'desc', 'desc_en', 'prompt', 'prompt_en', 'hint', 'hint_en', 'play'];
const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/;
const SOURCE_DIRECTORY = 'vendor/dsh-design-studio/assets/motion';
const UPSTREAM_DIRECTORY = 'vendor/dsh-design-studio';
const MAX_COMPONENTS = 512;
const MAX_SOURCE_FILE_BYTES = 64 * 1024;
const MAX_SNIPPET_BYTES = 24 * 1024;
const ALIASES: Readonly<Record<string, string>> = {
  旋钮: 'slider', 滑块: 'slider', 按钮: 'button', 导航: 'nav', 标签栏: 'nav', 侧栏: 'nav',
  卡片: 'card', 卡片叠: 'card-stack-swipe', 堆叠: 'gesture', 手势: 'gesture', 抽屉: 'gesture', 弹窗: 'gesture', 输入: 'input',
  开关: 'input', 表单: 'input', 图表: 'chart', 数据: 'chart', 电商: 'shop', 商品: 'shop',
  购物车: 'shop', 移动: 'mobile', 手机: 'mobile', 网页: 'web', 嵌入式: 'embedded',
  仪表: 'embedded', 加载: 'loading', 骨架: 'loading', 文字: 'text', 标题: 'text', 背景: 'bg',
};
const own = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);
const normalized = (value: string): string => value.normalize('NFKC').toLowerCase().trim();

function record(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value)) ? value as JsonRecord : null;
}

function utf8Bytes(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length
      && value.charCodeAt(index + 1) >= 0xdc00 && value.charCodeAt(index + 1) <= 0xdfff) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

function stringArgument(args: JsonRecord, key: string, maximum: number): string | undefined {
  if (!own(args, key)) return undefined;
  const value = args[key];
  if (typeof value !== 'string' || [...value].length > maximum) throw new TypeError('invalid-string');
  return value;
}

function parseInput(raw: unknown): Input {
  const args = record(raw);
  if (!args || Object.getOwnPropertySymbols(args).length || Object.keys(args).some((key) => !FIELDS.includes(key))) {
    throw new TypeError('invalid-arguments');
  }
  const query = stringArgument(args, 'query', 1000) ?? '';
  const category = stringArgument(args, 'category', 1000);
  const needs = stringArgument(args, 'needs', 1000);
  const requestedId = stringArgument(args, 'id', 200);
  const id = requestedId?.trim() || null;
  if ((category !== undefined && !CATEGORIES.includes(category)) || (needs !== undefined && !['css', 'js'].includes(needs))
    || (id !== null && !ID.test(id))) throw new TypeError('invalid-filter');
  const count = own(args, 'count') ? args.count : 10;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 20) throw new TypeError('invalid-count');
  return { query: query.trim(), category: category ?? null, needs: needs ?? null, id, count };
}

function validSource(value: unknown): value is ComponentSource {
  const source = record(value);
  return value === null || !!source && Object.keys(source).length <= 12 && Object.values(source).every((field) => field === null
    || typeof field === 'string' && field.length <= 2048 && !field.includes('\0'));
}

function metadata(value: unknown): Meta | null {
  const entry = record(value);
  if (!entry || typeof entry.id !== 'string' || !ID.test(entry.id) || !CATEGORIES.includes(String(entry.cat))
    || !['css', 'js'].includes(String(entry.needs)) || !['auto', 'hover', 'press', 'drag'].includes(String(entry.play))
    || !META_FIELDS.filter((field) => field !== 'source').every((field) => typeof entry[field] === 'string'
      && (entry[field] as string).length <= (field === 'prompt' || field === 'prompt_en' ? 4096 : 2048)
      && !!(entry[field] as string).trim() && !(entry[field] as string).includes('\0'))
    || !own(entry, 'source') || !validSource(entry.source)) return null;
  return Object.fromEntries(META_FIELDS.map((field) => [field, field === 'source' && entry.source !== null ? { ...entry.source as JsonRecord } : entry[field]])) as Meta;
}

function sameSource(left: ComponentSource, right: ComponentSource): boolean {
  if (left === null || right === null) return left === right;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => own(right, key) && left[key] === right[key]);
}

function sameMetadata(left: Meta, right: Meta): boolean {
  return META_FIELDS.every((field) => field === 'source' ? sameSource(left.source, right.source) : left[field] === right[field]);
}

function component(meta: Meta): OfflineDesignComponent {
  const source = meta.source;
  const license = source === null ? 'MIT' : typeof source.license === 'string' && source.license.trim() ? source.license : 'NOT_DECLARED';
  const label = normalized(license);
  const unknown = /^(?:not[_ -]declared)(?:[_ -][a-z0-9]+)*$/.test(label)
    || ['unknown', 'unspecified', 'none', 'n/a', '未注明', '未声明', '未标注', '未标明', '未知', '未提供'].includes(label);
  const file = `${SOURCE_DIRECTORY}/${meta.id}.html`;
  return {
    ...meta, type: 'component', title: meta.zh || meta.en, category: meta.cat, license, licenseStatus: unknown ? 'unknown' : 'declared',
    licenseSource: source === null ? 'upstream-project' : 'component-source',
    licenseNote: source === null ? '目录 source 为 null，按随包上游项目的 MIT 声明标注；不代表存在另行核实的第三方授权。'
      : '保留目录中的派生来源与许可声明；复用时须保留源码出处注释及对应第三方通知。',
    provenance: { index: 'motion.json', upstream: 'dsh-design-studio', upstreamPath: file, licenseFile: `${UPSTREAM_DIRECTORY}/LICENSE`, noticesFile: `${UPSTREAM_DIRECTORY}/THIRD_PARTY_NOTICES.md` },
    snippet: null,
    resource: { status: 'metadata-only', relativePath: null, path: null, mediaType: null, content: null, bytes: null },
  };
}

function ranked(entries: Meta[], query: string): Meta[] {
  const phrase = normalized(query);
  const terms = new Set(phrase.split(/[\s,，、;；:：/|+&()（）\[\]【】"'“”]+/).filter((term) => /[a-z0-9\u3400-\u9fff]/u.test(term)
    && (term.length >= 2 || /[\u3400-\u9fff]/u.test(term))));
  for (const [key, alias] of Object.entries(ALIASES)) if (phrase.includes(key)) {
    terms.add(key);
    terms.add(alias);
  }
  return entries.map((entry, position) => {
    const values = SEARCH_FIELDS.map((field) => normalized(entry[field] as string));
    const score = [...terms].reduce((sum, term) => sum + (values[0] === term ? 100 : values[0].includes(term) ? 60
      : values[1].includes(term) || values[2].includes(term) ? 50 : values[3] === term ? 30
      : values[4].includes(term) || values[5].includes(term) ? 20 : values.slice(6).some((value) => value.includes(term)) ? 10 : 0), 0);
    return { entry, position, score };
  }).filter((row) => row.score > 0).sort((left, right) => right.score - left.score || left.position - right.position).map((row) => row.entry);
}

function result(status: OfflineDesignComponentPayload['status'], input: Input | null, items: OfflineDesignComponent[], total: number | null,
  issues: OfflineDesignComponentIssue[], matchMode: MatchMode = null): OfflineDesignComponentPayload {
  const detail = status === 'invalid-input' ? '参数无效：仅支持 query/category/needs/id/count，请检查类型、枚举和范围。'
    : status === 'unavailable' ? '离线组件目录或所请求的源码不可用；未生成替代片段。'
    : status === 'no-resources' ? '没有匹配的离线组件。'
    : matchMode === 'id' ? '返回真实组件片段，已剥离演示舞台；请保留源码出处注释及第三方通知。'
    : `返回 ${items.length} 条离线组件目录记录，传入 id 可获取真实源码。`;
  return {
    status, offline: true, query: input?.query ?? null, category: input?.category ?? null, needs: input?.needs ?? null,
    id: input?.id ?? null, limit: input?.count ?? null, count: items.length, total, matchMode, items, issues,
    text: `${detail}未执行组件、联网、生成音频或写入工作区。源码仅作为代码文本返回，未验证浏览器交互。`,
  };
}

function sourceSnippet(value: unknown, meta: Meta): { snippet: OfflineDesignComponentSnippet; content: string; bytes: number } | null {
  const entry = record(value);
  const embedded = metadata(entry?.meta);
  if (!entry || !embedded || entry.id !== meta.id || !sameMetadata(embedded, meta) || entry.file !== `${SOURCE_DIRECTORY}/${meta.id}.html`
    || typeof entry.fileBytes !== 'number' || !Number.isSafeInteger(entry.fileBytes) || entry.fileBytes <= 0 || entry.fileBytes > MAX_SOURCE_FILE_BYTES
    || typeof entry.bytes !== 'number' || !Number.isSafeInteger(entry.bytes) || entry.bytes <= 0 || entry.bytes > MAX_SNIPPET_BYTES
    || typeof entry.html !== 'string' || !entry.html.trim() || typeof entry.css !== 'string' || !entry.css.trim() || typeof entry.js !== 'string') return null;
  const { html, css, js } = entry as JsonRecord & OfflineDesignComponentSnippet;
  if ([html, css, js].some((part) => part.length > MAX_SNIPPET_BYTES || part.includes('\0'))
    || /<script\b/i.test(html) || !html.includes(`data-comp="${meta.id}"`) || (meta.needs === 'css' ? !!js : !js.trim())) return null;
  const rawBytes = utf8Bytes(html) + utf8Bytes(css) + utf8Bytes(js);
  const content = `<style data-comp>\n${css}\n</style>\n${html}${js ? `\n<script data-comp>\n${js}\n</script>` : ''}`;
  const bytes = utf8Bytes(content);
  if (entry.bytes !== rawBytes || entry.fileBytes < rawBytes || bytes > MAX_SNIPPET_BYTES) return null;
  return { snippet: { html, css, js }, content, bytes };
}

export function createOfflineDesignComponentService(options: OfflineDesignComponentOptions = {}) {
  const dataRoot = options.dataRoot ?? 'dist/assets/data';
  const validRoot = typeof dataRoot === 'string' && !!dataRoot.trim() && !dataRoot.includes('\0')
    && (!/^[a-z][a-z\d+.-]*:/i.test(dataRoot) || /^[A-Za-z]:[\\/]/.test(dataRoot)) && !dataRoot.startsWith('//') && !dataRoot.startsWith('\\\\');
  const load = async (file: ComponentFile): Promise<Loaded> => {
    try {
      const value = await options.readJson!(`${dataRoot.replace(/[\\/]+$/, '')}/${file}`);
      if (value === null || value === undefined) return { value: null, issue: { code: 'missing-index', file, message: '包内组件数据缺失。' } };
      const object = record(value);
      return object ? { value: object } : { value: null, issue: { code: 'invalid-index', file, message: '组件数据不是 JSON 对象。' } };
    } catch (error) {
      const code = error !== null && typeof error === 'object' ? (error as { code?: unknown }).code : null;
      const missing = typeof code === 'string' && ['ENOENT', 'ENOTDIR', 'NOT_FOUND', 'FILE_NOT_FOUND'].includes(code);
      return { value: null, issue: { code: missing ? 'missing-index' : 'adapter-error', file, message: missing ? '包内组件数据缺失。' : '离线 JSON 适配器读取失败。' } };
    }
  };
  const findComponents = async (args: unknown): Promise<OfflineDesignComponentPayload> => {
    let input: Input;
    try {
      input = parseInput(args);
    } catch {
      return result('invalid-input', null, [], null, [{ code: 'invalid-arguments', message: '组件参数不符合 schema 或 ID 不安全。' }]);
    }
    if (!validRoot || typeof options.readJson !== 'function') {
      return result('unavailable', input, [], null, [{ code: validRoot ? 'adapter-unavailable' : 'invalid-data-root', message: '需要本地资源根路径与 readJson 适配器。' }]);
    }
    const catalog = await load('motion.json');
    const issues = catalog.issue ? [catalog.issue] : [];
    if (!catalog.value) return result('unavailable', input, [], null, issues);
    if (catalog.value.format !== 1 || !Array.isArray(catalog.value.components) || catalog.value.components.length > MAX_COMPONENTS) {
      return result('unavailable', input, [], null, [{ code: 'invalid-index', file: 'motion.json', message: '组件目录缺少有效的格式或有界记录数组。' }]);
    }
    const entries: Meta[] = [];
    const seen = new Set<string>();
    for (const value of catalog.value.components) {
      const meta = metadata(value);
      if (!meta || seen.has(meta.id)) continue;
      seen.add(meta.id);
      entries.push(meta);
    }
    const complete = entries.length === catalog.value.components.length;
    if (!complete) issues.push({ code: 'invalid-records', file: 'motion.json', message: '已忽略非法或重复的组件记录，匹配总数未知。' });
    const filtered = entries.filter((entry) => (!input.id || entry.id === input.id) && (!input.category || entry.cat === input.category)
      && (!input.needs || entry.needs === input.needs));
    const matchMode: MatchMode = input.id ? 'id' : input.query ? 'keyword' : 'catalog-order';
    const hits = input.id || !input.query ? filtered : ranked(filtered, input.query);
    const items = hits.slice(0, input.id ? 1 : input.count).map(component);
    const total = complete ? hits.length : null;
    if (!items.length) return result(complete ? 'no-resources' : 'unavailable', input, [], total, issues, matchMode);
    if (!input.id) return result('ok', input, items, total, issues, matchMode);
    const item = items[0];
    items[0] = { ...item, resource: { ...item.resource, status: 'source-unavailable' } };
    const source = await load('components-source.json');
    if (source.issue) issues.push(source.issue);
    const sources = source.value?.components;
    const upstream = record(source.value?.upstream);
    if (!source.value || source.value.format !== 1 || !Array.isArray(sources) || sources.length > MAX_COMPONENTS
      || !upstream || upstream.name !== 'dsh-design-studio' || upstream.license !== 'MIT') {
      if (source.value) issues.push({ code: 'invalid-index', file: 'components-source.json', message: '组件源码包格式或上游声明无效。' });
      return result('unavailable', input, items, total, issues, matchMode);
    }
    const matches = sources.filter((entry) => record(entry)?.id === input.id);
    const extracted = matches.length === 1 ? sourceSnippet(matches[0], hits[0]) : null;
    if (!extracted) {
      issues.push({ code: matches.length ? 'invalid-source' : 'missing-source', file: 'components-source.json', message: matches.length ? '组件源码记录不一致、重复或超过大小上限。' : '目录中存在组件，但源码包缺少该组件。' });
      return result('unavailable', input, items, total, issues, matchMode);
    }
    items[0] = { ...item, snippet: extracted.snippet, resource: { ...item.resource, status: 'inline', mediaType: 'text/html', content: extracted.content, bytes: extracted.bytes } };
    return result('ok', input, items, total, issues, matchMode);
  };
  return Object.freeze({ findComponents });
}
