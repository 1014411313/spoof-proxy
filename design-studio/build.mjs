import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildComponentAssets } from './scripts/build-component-assets.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)));
const dist = resolve(root, 'dist');
const indexOutput = resolve(dist, 'index.js');
const mainOutput = resolve(dist, 'main.js');
const runtimeAssets = [
  ['src/preview-runtime/index.mjs', 'dist/preview-runtime/index.mjs'],
  ['src/content-security/index.mjs', 'dist/content-security/index.mjs'],
  ['vendor/dsh-design-studio/lib/gallery/html.js', 'dist/html-components/html.mjs'],
];

async function copyRuntimeAssets() {
  for (const [source, target] of runtimeAssets) {
    const targetPath = resolve(root, target);
    await mkdir(dirname(targetPath), { recursive: true });
    await writeFile(targetPath, await readFile(resolve(root, source)));
  }
  const components = await readFile(resolve(root, 'src/html-components/index.mjs'), 'utf8');
  await writeFile(resolve(dist, 'html-components/index.mjs'), components.replace(
    "from '../../vendor/dsh-design-studio/lib/gallery/html.js'", "from './html.mjs'"
  ));
}

async function copySkillDirectory(source, target) {
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error(`Skill assets cannot be symlinks: ${entry.name}`);
    const input = resolve(source, entry.name);
    const output = resolve(target, entry.name);
    if (entry.isDirectory()) await copySkillDirectory(input, output);
    else if (entry.isFile()) await writeFile(output, await readFile(input));
  }
}

async function resolveModule(fromFile, specifier) {
  const base = resolve(dirname(fromFile), specifier);
  const candidates = /\.js$/i.test(base) ? [base] : [`${base}.js`, resolve(base, 'index.js')];
  for (const candidate of candidates) {
    const rel = relative(dist, candidate);
    if (rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith(sep)) continue;
    try {
      await readFile(candidate);
      return candidate;
    } catch {}
  }
  throw new Error(`Cannot resolve runtime dependency ${specifier} from ${relative(dist, fromFile)}`);
}

async function bundleRuntime(entry) {
  const modules = new Map();
  const pending = [entry];
  while (pending.length) {
    const file = pending.pop();
    const id = relative(dist, file).split(sep).join('/');
    if (modules.has(id)) continue;
    let source = await readFile(file, 'utf8');
    const requires = [...source.matchAll(/\brequire\(\s*(['"])([^'"]+)\1\s*\)/g)];
    const replacements = [];
    for (const match of requires) {
      if (!match[2].startsWith('.')) continue;
      const dependency = await resolveModule(file, match[2]);
      const dependencyId = relative(dist, dependency).split(sep).join('/');
      replacements.push({ start: match.index, end: match.index + match[0].length, value: `__load(${JSON.stringify(dependencyId)})` });
      pending.push(dependency);
    }
    for (const replacement of replacements.reverse()) {
      source = `${source.slice(0, replacement.start)}${replacement.value}${source.slice(replacement.end)}`;
    }
    modules.set(id, source);
  }

  const entries = [...modules.entries()].map(([id, source]) =>
    `${JSON.stringify(id)}: function(module, exports, __load) {\n${source}\n}`
  );
  const output = [
    "'use strict';",
    'const __modules = {',
    entries.join(',\n'),
    '};',
    'const __cache = Object.create(null);',
    'function __load(id) {',
    '  if (__cache[id]) return __cache[id].exports;',
    '  const factory = __modules[id];',
    "  if (!factory) throw new Error('Runtime module not found: ' + id);",
    '  const module = { exports: {} };',
    '  __cache[id] = module;',
    '  factory(module, module.exports, __load);',
    '  return module.exports;',
    '}',
    `__load(${JSON.stringify(relative(dist, entry).split(sep).join('/'))});`,
    ''
  ].join('\n');
  await writeFile(mainOutput, output, 'utf8');
  for (const id of modules.keys()) {
    if (id === 'index.js') continue;
    await rm(resolve(dist, id), { force: true });
  }
  await rm(indexOutput, { force: true });
  return [...modules.keys()];
}

await mkdir(dist, { recursive: true });
await rm(indexOutput, { force: true });
await rm(mainOutput, { force: true });

await new Promise((resolvePromise, reject) => {
  const child = spawn(process.platform === 'win32' ? 'tsc.cmd' : 'tsc', ['-p', 'tsconfig.json'], {
    cwd: root,
    stdio: 'inherit'
  });
  child.once('error', reject);
  child.once('exit', code => {
    if (code === 0) resolvePromise();
    else reject(new Error(`TypeScript build failed with exit code ${code ?? 'unknown'}`));
  });
});

const modules = await bundleRuntime(indexOutput);
await rm(resolve(dist, 'agent'), { recursive: true, force: true });
await rm(resolve(dist, 'handlers'), { recursive: true, force: true });
await rm(resolve(dist, 'runtime'), { recursive: true, force: true });
await copyRuntimeAssets();
await copySkillDirectory(resolve(root, 'skills/ui-design'), resolve(dist, 'skills/ui-design'));
await buildComponentAssets({ root });
await import(new URL('./build-pages.mjs', import.meta.url));
process.stdout.write(`Bundled ${modules.length} runtime module(s) into ${mainOutput}\n`);
