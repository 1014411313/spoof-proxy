import { lstat, mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)));
const pageSource = resolve(root, 'src/pages/studio.html');
const pageTarget = resolve(root, 'dist/pages/studio.html');
const hostPages = ['studio-overlay.html', 'studio-launch.html', 'studio-dock.html'];
const sourceRoot = resolve(root, 'src');
const distRoot = resolve(root, 'dist');
const distPagesRoot = resolve(distRoot, 'pages');
const typescriptModules = [
  ['src/features/canvas/index.ts', 'features/canvas/index.mjs'],
  ['src/features/new-design/index.ts', 'features/new-design/index.mjs'],
  ['src/features/new-design/styles.ts', 'features/new-design/styles.mjs'],
  ['src/features/new-design/types.ts', 'features/new-design/types.mjs'],
];
const testPath = /(?:^|\/)(?:__tests__|tests?|specs?)(?:\/|\.)|\.(?:test|spec)\./i;
const assetExtensions = new Set(['.css', '.gif', '.jpeg', '.jpg', '.js', '.mjs', '.png', '.svg', '.webp', '.woff', '.woff2', '.ttf', '.otf', '.json']);
const visited = new Set();
const copied = new Set();
const skipped = new Set();

function isInside(base, path) {
  const value = relative(base, path);
  return value === '' || (value !== '..' && !value.startsWith(`..${sep}`));
}

function localPath(fromFile, value) {
  const trimmed = value.trim().split(/[?#]/, 1)[0];
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//') || trimmed.startsWith('/__aicode/')) return null;
  if (/^[a-z][a-z\d+.-]*:/i.test(trimmed)) return null;
  const resolved = resolve(dirname(fromFile), trimmed);
  if (!isInside(sourceRoot, resolved)) throw new Error(`Page asset escapes src/: ${trimmed}`);
  return resolved;
}

function typescriptModule(sourcePath) {
  if (!isInside(sourceRoot, sourcePath)) return null;
  const relativePath = relative(sourceRoot, sourcePath).split(sep).join('/');
  const candidates = [
    relativePath,
    relativePath.replace(/\.ts$/i, '.mjs'),
    `${relativePath}.mjs`,
    `${relativePath}/index.mjs`
  ];
  return typescriptModules.find(([, outputRelative]) => candidates.includes(outputRelative));
}

async function sourceFile(path) {
  const info = await lstat(path);
  if (!info.isFile() || await realpath(path) !== path) throw new Error(`Referenced asset must be a regular file without symlinks: ${path}`);
  return path;
}

async function optionalSource(path) {
  try {
    await sourceFile(path);
    return true;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    return false;
  }
}

async function collectModule(file) {
  const compiled = typescriptModule(file);
  if (compiled) file = resolve(root, compiled[0]);
  if (visited.has(file)) return;
  visited.add(file);
  copied.add(compiled ? resolve(distRoot, compiled[1]) : file);
  const source = await readFile(await sourceFile(file), 'utf8');
  const extension = file.slice(file.lastIndexOf('.')).toLowerCase();
  if (extension === '.css') {
    for (const match of source.matchAll(/(?:@import\s+(?!url\()|url\(\s*)(?:"([^"]+)"|'([^']+)'|([^\s;)]+))/gi)) {
      const resource = localPath(file, match[1] ?? match[2] ?? match[3]);
      if (resource) await collectAsset(resource);
    }
    return;
  }
  if (!['.js', '.mjs', '.cjs', '.ts'].includes(extension)) return;

  const importPattern = /(?:\b(?:import|export)\s+(?:[^'"()]*?\s+from\s*)?|\bimport\s*\(\s*)(['"])([^'"]+)\1\s*\)?/g;
  for (const match of source.matchAll(importPattern)) {
    const specifier = match[2];
    if (!specifier.startsWith('.')) {
      skipped.add(`${relative(root, file)} -> ${specifier}`);
      continue;
    }
    let dependency = localPath(file, specifier);
    if (!dependency) continue;
    if (!typescriptModule(dependency) && !/\.(?:cjs|js|mjs)$/i.test(dependency)) {
      const candidates = ['.mjs', '.js', '.cjs'].map((extensionName) => `${dependency}${extensionName}`);
      dependency = candidates.find((candidate) => visited.has(candidate)) || candidates[0];
    }
    await collectModule(dependency);
  }

  const commonJsPattern = /\brequire\(\s*(['"])(\.{1,2}\/[^'"]+)\1\s*\)/g;
  for (const match of source.matchAll(commonJsPattern)) {
    let dependency = localPath(file, match[2]);
    if (!dependency) continue;
    if (!/\.(?:cjs|js|mjs)$/i.test(dependency)) dependency = `${dependency}.js`;
    await collectModule(dependency);
  }

  const resourcePattern = /new\s+URL\(\s*(['"])(\.{1,2}\/[^'"]+)\1\s*,\s*import\.meta\.url\s*\)/g;
  for (const match of source.matchAll(resourcePattern)) {
    const resource = localPath(file, match[2]);
    if (!resource) continue;
    let info;
    try { info = await stat(resource); } catch { throw new Error(`Referenced module resource is missing: ${relative(root, resource)}`); }
    if (info.isDirectory()) await collectResourceDirectory(resource);
    else await collectAsset(resource);
  }
}

async function collectAsset(asset) {
  if (/\.(?:css|js|mjs|cjs)$/i.test(asset)) await collectModule(asset);
  else copied.add(await sourceFile(asset));
}

async function collectResourceDirectory(directory) {
  if (await realpath(directory) !== directory) throw new Error(`Resource directory cannot be a symlink: ${directory}`);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error(`Referenced module resource cannot be a symlink: ${entry.name}`);
    const resource = resolve(directory, entry.name);
    if (testPath.test(outputName(resource))) continue;
    if (entry.isDirectory()) await collectResourceDirectory(resource);
    else if (entry.isFile() && assetExtensions.has(resource.slice(resource.lastIndexOf('.')).toLowerCase())) {
      await collectAsset(resource);
    }
  }
}

async function compileTypescriptModules() {
  for (const [sourceRelative, outputRelative] of typescriptModules) {
    const sourcePath = resolve(root, sourceRelative);
    const outputPath = resolve(distRoot, outputRelative);
    const source = await readFile(sourcePath, 'utf8');
    const result = ts.transpileModule(source, {
      fileName: sourcePath,
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.ESNext,
        strict: true,
        sourceMap: false,
        inlineSourceMap: false,
      }
    });
    const errors = (result.diagnostics || []).filter((item) => item.category === ts.DiagnosticCategory.Error);
    if (errors.length) {
      const host = {
        getCanonicalFileName: (fileName) => fileName,
        getCurrentDirectory: () => root,
        getNewLine: () => '\n'
      };
      throw new Error(ts.formatDiagnosticsWithColorAndContext(errors, host));
    }
    const emittedFile = ts.createSourceFile(outputPath, result.outputText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const specifierEdits = [];
    for (const statement of emittedFile.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      const specifier = statement.moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier) || !specifier.text.startsWith('.')) continue;
      if (/\.(?:mjs|cjs|js|json|css)$/i.test(specifier.text)) continue;
      specifierEdits.push({ start: specifier.getStart(emittedFile) + 1, end: specifier.end - 1, value: specifier.text + '.mjs' });
    }
    let output = result.outputText;
    for (const edit of specifierEdits.reverse()) output = output.slice(0, edit.start) + edit.value + output.slice(edit.end);
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, output, 'utf8');
  }
}

async function collectInlineModules(file, source) {
  const scriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  const importPattern = /\bimport\s*\(\s*(['"])(\.{1,2}\/[^'"]+)\1\s*\)/g;
  for (const scriptMatch of source.matchAll(scriptPattern)) {
    if (/\bsrc\s*=/.test(scriptMatch[1])) continue;
    for (const importMatch of scriptMatch[2].matchAll(importPattern)) {
      const dependency = localPath(file, importMatch[2]);
      if (!dependency) continue;
      await collectModule(dependency);
    }
  }
}

async function collectHtmlAssets(file, source) {
  await collectInlineModules(file, source);
  const references = [];
  const attributePattern = /<\s*([a-z][\w:-]*)\b([^<>]*?)>/gi;
  const assetAttributePattern = /\b(?:src|href|poster|data)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/gi;
  for (const tagMatch of source.matchAll(attributePattern)) {
    for (const attributeMatch of tagMatch[2].matchAll(assetAttributePattern)) {
      const value = attributeMatch[1] ?? attributeMatch[2] ?? attributeMatch[3];
      if (value) references.push(value);
    }
  }
  for (const styleMatch of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    for (const urlMatch of styleMatch[1].matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s][^)]*?))\s*\)/gi)) {
      references.push(urlMatch[1] ?? urlMatch[2] ?? urlMatch[3]);
    }
  }

  for (const reference of references) {
    const asset = localPath(file, reference);
    if (!asset || !assetExtensions.has(asset.slice(asset.lastIndexOf('.')).toLowerCase())) continue;
    await collectAsset(asset);
  }
}

async function collectPage(source) {
  const html = await readFile(await sourceFile(source), 'utf8');
  if (!/^\s*<!doctype html>/i.test(html)) throw new Error(`Page entry must be a standalone HTML document: ${source}`);
  await collectHtmlAssets(source, html);
  copied.add(source);
}

function outputName(file) {
  return relative(isInside(distRoot, file) ? distRoot : sourceRoot, file).split(sep).join('/');
}

await collectPage(pageSource);
const browserBridge = resolve(sourceRoot, 'ui/browser-bridge.js');
await collectModule(browserBridge);
const publicManifest = [...copied].map(outputName).filter(name =>
  !testPath.test(name) && !/(?:^|\/)\.|[%:#?]/.test(name)
  && name !== 'ui/studio-overlay.mjs' && name !== 'assets/data/components-source.json'
  && (name === 'pages/studio.html' || /^(?:assets|content-security|export|features|handoff|pixel-diff|preview-runtime|prototype|quality|ui)\//.test(name))
).sort();

let pageCount = 1;
for (const name of hostPages) {
  const source = resolve(sourceRoot, 'pages', name);
  if (!(await optionalSource(source))) continue;
  await collectPage(source);
  pageCount++;
}

const backend = resolve(sourceRoot, 'browser');
let browserModules = 0;
const entries = await readdir(backend, { withFileTypes: true }).catch(error => {
  if (error?.code === 'ENOENT') return [];
  throw error;
});
for (const entry of entries) {
  if (!/\.mjs$/i.test(entry.name) || testPath.test(entry.name)) continue;
  copied.add(await sourceFile(resolve(backend, entry.name)));
  browserModules++;
}

await rm(distPagesRoot, { recursive: true, force: true });
await rm(resolve(distRoot, 'ui'), { recursive: true, force: true });
await rm(resolve(distRoot, 'browser'), { recursive: true, force: true });
await rm(resolve(distRoot, 'features'), { recursive: true, force: true });
await compileTypescriptModules();

for (const file of copied) {
  if (isInside(distRoot, file)) continue;
  const target = resolve(distRoot, outputName(file));
  if (!isInside(distRoot, target)) throw new Error(`Asset output escapes dist/: ${relative(root, file)}`);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, await readFile(file));
}

await mkdir(resolve(distRoot, 'browser'), { recursive: true });
await writeFile(resolve(distRoot, 'browser/public.json'), `${JSON.stringify(publicManifest, null, 2)}\n`, 'utf8');

process.stdout.write(`Built ${relative(root, pageTarget)}\n`);
process.stdout.write(`Copied ${copied.size - pageCount - browserModules} page asset(s); traced ${visited.size} local module(s).\n`);
process.stdout.write(`Copied ${browserModules} backend browser module(s); wrote ${publicManifest.length} public resource path(s).\n`);
if (skipped.size) process.stdout.write(`External references not bundled: ${[...skipped].join(', ')}\n`);
