import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const catalogFile = 'src/assets/data/motion.json';
const motionDirectory = 'vendor/dsh-design-studio/assets/motion';
const upstreamDirectory = 'vendor/dsh-design-studio';
const outputFile = 'components-source.json';
const categories = new Set(['mobile', 'shop', 'web', 'chart', 'embedded', 'ai', 'bg', 'button', 'input', 'slider', 'nav', 'card', 'gesture', 'loading', 'text']);
const metadataFields = ['id', 'zh', 'en', 'cat', 'desc', 'desc_en', 'needs', 'play', 'hint', 'hint_en', 'source', 'prompt', 'prompt_en'];
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/;
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

export const COMPONENT_ASSET_LIMITS = Object.freeze({
  components: 512,
  catalogBytes: 1024 * 1024,
  fileBytes: 64 * 1024,
  totalFileBytes: 4 * 1024 * 1024,
  snippetBytes: 24 * 1024,
  outputBytes: 4 * 1024 * 1024,
});

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function localPath(value) {
  return typeof value === 'string' && !!value.trim() && !value.includes('\0')
    && !/^[a-z][a-z\d+.-]*:/i.test(value) && !value.startsWith('//') && !value.startsWith('\\\\');
}

function inside(root, path) {
  const rel = relative(root, path);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep);
}

async function directory(path) {
  const info = await lstat(path);
  if (info.isSymbolicLink() || !info.isDirectory() || await realpath(path) !== path) {
    fail('COMPONENT_PATH_FORBIDDEN', '组件构建路径必须是无符号链接的本地目录。');
  }
}

async function readLocal(root, relativePath, maximum) {
  const path = resolve(root, relativePath);
  if (!inside(root, path)) fail('COMPONENT_PATH_FORBIDDEN', '组件输入路径越界。');
  const info = await lstat(path);
  if (info.isSymbolicLink() || !info.isFile() || await realpath(path) !== path) {
    fail('COMPONENT_PATH_FORBIDDEN', '组件输入必须是无符号链接的普通文件。');
  }
  if (!Number.isSafeInteger(info.size) || info.size < 0 || info.size > maximum) {
    fail('COMPONENT_SIZE_LIMIT', '组件输入超过文件或累计大小上限。');
  }
  const content = await readFile(path, 'utf8');
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes !== info.size || bytes > maximum || content.includes('\0')) {
    fail('COMPONENT_SIZE_LIMIT', '组件输入内容大小或编码不符合限制。');
  }
  const after = await lstat(path);
  if (after.isSymbolicLink() || !after.isFile() || after.size !== info.size || await realpath(path) !== path) {
    fail('COMPONENT_PATH_FORBIDDEN', '组件输入在读取期间发生变化。');
  }
  return { content, bytes };
}

function parseJson(content) {
  try {
    return JSON.parse(content);
  } catch {
    fail('COMPONENT_JSON_INVALID', '组件本地 JSON 数据损坏。');
  }
}

function validSource(value) {
  return value === null || (record(value) && Object.keys(value).length <= 12
    && ['name', 'url', 'license', 'author'].every((key) => typeof value[key] === 'string' && !!value[key].trim())
    && Object.values(value).every((field) => typeof field === 'string' && field.length <= 2048 && !field.includes('\0')));
}

function validMetadata(meta) {
  return record(meta) && typeof meta.id === 'string' && idPattern.test(meta.id)
    && categories.has(meta.cat) && ['css', 'js'].includes(meta.needs)
    && ['auto', 'hover', 'press', 'drag'].includes(meta.play)
    && metadataFields.filter((field) => field !== 'source').every((field) => typeof meta[field] === 'string' && !!meta[field].trim()
      && meta[field].length <= (field === 'prompt' || field === 'prompt_en' ? 4096 : 2048) && !meta[field].includes('\0'))
    && own(meta, 'source') && validSource(meta.source);
}

function sameSource(left, right) {
  if (left === null || right === null) return left === right;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => own(right, key) && left[key] === right[key]);
}

function sameMetadata(left, right) {
  return metadataFields.every((field) => field === 'source' ? sameSource(left.source, right.source) : left[field] === right[field]);
}

function oneBlock(code, pattern, required) {
  const blocks = [...code.matchAll(pattern)];
  if (blocks.length > 1 || (required && blocks.length !== 1)) {
    fail('COMPONENT_SOURCE_INVALID', '组件源码缺少唯一的静态组件区块。');
  }
  return blocks[0]?.[1].trim() ?? '';
}

function stageInner(code) {
  const marker = '<div class="stage-fit">';
  const position = code.indexOf(marker);
  if (position < 0 || code.indexOf(marker, position + marker.length) >= 0) {
    fail('COMPONENT_SOURCE_INVALID', '组件源码缺少唯一的舞台容器。');
  }
  const start = position + marker.length;
  const tags = /<!--[\s\S]*?-->|<div(?=\s|>|\/)(?:[^>"']|"[^"]*"|'[^']*')*>|<\/div\s*>/gi;
  tags.lastIndex = start;
  let depth = 1;
  for (let match; (match = tags.exec(code));) {
    if (match[0].startsWith('<!--')) continue;
    if (match[0][1] === '/') depth -= 1;
    else if (!/\/\s*>$/.test(match[0])) depth += 1;
    if (depth === 0) return code.slice(start, match.index).trim();
  }
  fail('COMPONENT_SOURCE_INVALID', '组件舞台容器未正确闭合。');
}

function extract(code, meta) {
  const embedded = parseJson(oneBlock(code, /<script type="application\/json" id="meta">([\s\S]*?)<\/script>/g, true));
  if (!validMetadata(embedded) || !sameMetadata(embedded, meta)) {
    fail('COMPONENT_METADATA_MISMATCH', '组件源码元数据与离线目录不一致。');
  }
  const html = stageInner(code);
  const css = oneBlock(code, /<style data-comp>([\s\S]*?)<\/style>/g, true);
  const js = oneBlock(code, /<script data-comp>([\s\S]*?)<\/script>/g, meta.needs === 'js');
  if (!html || !css || (meta.needs === 'css' && js) || /<script\b/i.test(html)
    || !html.includes(`data-comp="${meta.id}"`)) {
    fail('COMPONENT_SOURCE_INVALID', '组件源码结构或实现类型与目录不一致。');
  }
  const bytes = Buffer.byteLength(html, 'utf8') + Buffer.byteLength(css, 'utf8') + Buffer.byteLength(js, 'utf8');
  if (bytes > COMPONENT_ASSET_LIMITS.snippetBytes) fail('COMPONENT_SIZE_LIMIT', '组件片段超过返回大小上限。');
  return { html, css, js, bytes };
}

async function outputDirectory(path) {
  let existing = path;
  for (;;) {
    try {
      await directory(existing);
      break;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      const parent = dirname(existing);
      if (parent === existing) throw error;
      existing = parent;
    }
  }
  await mkdir(path, { recursive: true });
  await directory(path);
}

export async function buildComponentAssets(options = {}) {
  if (!record(options) || Object.keys(options).some((key) => !['root', 'outDir'].includes(key))) {
    fail('COMPONENT_OPTIONS_INVALID', '组件构建只支持本地 root 与 outDir 配置。');
  }
  const rootOption = options.root ?? projectRoot;
  if (!localPath(rootOption)) fail('COMPONENT_PATH_FORBIDDEN', '组件构建 root 必须是本地路径。');
  const root = resolve(rootOption);
  const outOption = options.outDir ?? 'dist/assets/data';
  if (!localPath(outOption)) fail('COMPONENT_PATH_FORBIDDEN', '组件构建 outDir 必须是本地路径。');
  const outDir = resolve(root, outOption);
  await directory(root);
  await directory(resolve(root, motionDirectory));
  const catalog = parseJson((await readLocal(root, catalogFile, COMPONENT_ASSET_LIMITS.catalogBytes)).content);
  if (!record(catalog) || catalog.format !== 1 || !Array.isArray(catalog.components)
    || catalog.components.length > COMPONENT_ASSET_LIMITS.components) {
    fail('COMPONENT_CATALOG_INVALID', '组件目录格式或记录数无效。');
  }
  const seen = new Set();
  for (const meta of catalog.components) {
    if (!validMetadata(meta) || seen.has(meta.id)) fail('COMPONENT_CATALOG_INVALID', '组件目录存在非法元数据、ID 或重复 ID。');
    seen.add(meta.id);
  }
  const packageFile = `${upstreamDirectory}/package.json`;
  const licenseFile = `${upstreamDirectory}/LICENSE`;
  const noticesFile = `${upstreamDirectory}/THIRD_PARTY_NOTICES.md`;
  const pkg = parseJson((await readLocal(root, packageFile, COMPONENT_ASSET_LIMITS.fileBytes)).content);
  const licenseText = (await readLocal(root, licenseFile, COMPONENT_ASSET_LIMITS.fileBytes)).content;
  if (!record(pkg) || pkg.name !== 'dsh-design-studio' || typeof pkg.version !== 'string' || pkg.version.length > 100
    || pkg.license !== 'MIT' || !licenseText.startsWith('MIT License\n') || !licenseText.includes('Copyright (c) 2026 OrderG-X')) {
    fail('COMPONENT_LICENSE_INVALID', '组件上游项目或 MIT 声明不符合本地 vendor。');
  }
  const notices = (await readLocal(root, noticesFile, COMPONENT_ASSET_LIMITS.fileBytes)).content;
  const components = [];
  let totalFileBytes = 0;
  for (const meta of catalog.components) {
    const file = `${motionDirectory}/${meta.id}.html`;
    const remaining = COMPONENT_ASSET_LIMITS.totalFileBytes - totalFileBytes;
    const source = await readLocal(root, file, Math.min(COMPONENT_ASSET_LIMITS.fileBytes, remaining));
    totalFileBytes += source.bytes;
    const snippet = extract(source.content, meta);
    components.push({ id: meta.id, file, fileBytes: source.bytes, meta: Object.fromEntries(metadataFields.map((field) => [field, meta[field]])), ...snippet });
  }
  const data = {
    format: 1,
    upstream: { name: pkg.name, version: pkg.version, repository: 'https://github.com/OrderG-X/dsh-design-studio', license: pkg.license, licenseFile, licenseText, noticesFile, notices },
    components,
  };
  const serialized = `${JSON.stringify(data)}\n`;
  const bytes = Buffer.byteLength(serialized, 'utf8');
  if (bytes > COMPONENT_ASSET_LIMITS.outputBytes) fail('COMPONENT_SIZE_LIMIT', '组件源码资产超过累计输出大小上限。');
  await outputDirectory(outDir);
  const path = resolve(outDir, outputFile);
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink() || !info.isFile() || await realpath(path) !== path) {
      fail('COMPONENT_PATH_FORBIDDEN', '组件输出目标必须是无符号链接的普通文件。');
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  await writeFile(path, serialized, 'utf8');
  return Object.freeze({ path, count: components.length, bytes, totalFileBytes, noticesFile, licenseFile });
}
