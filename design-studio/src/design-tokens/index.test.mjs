import test from 'node:test'
import assert from 'node:assert/strict'
import {
  colorToHex,
  contrastRatio,
  contrastReport,
  loadDesignTokenBundle,
  normalizeTokens,
  parseColor,
  parseCssVariables,
  parseFontStack,
  parseRadius,
  parseRulesMarkdown,
  parseShadow,
  parseSpacing,
  parseTweaks,
  planCssVariableWrites,
} from './index.mjs'

test('CSS tokens are read from root rules, not comments or theme overrides', () => {
  const css = [
    '/* :root { --color-ghost: #fff; } */',
    ':root, html { --color-primary: oklch(60% 0.2 250); --font-sans: "Inter", Arial, sans-serif; }',
    '[data-theme="dark"] { --color-primary: #000; }',
    '@media (min-width: 40rem) { :root { --color-primary: #f00; } }',
  ].join('\n')
  const parsed = parseCssVariables(css)
  assert.equal(parsed.errors.length, 0)
  assert.equal(parsed.variables['--color-primary'], 'oklch(60% 0.2 250)')
  assert.equal(parsed.variables['--font-sans'], '"Inter", Arial, sans-serif')
  const model = normalizeTokens(parsed)
  assert.equal(model.colors['--color-primary'].category, 'color')
  assert.equal(model.fonts['--font-sans'].families[0], 'Inter')
  assert.equal(model.variables['--color-ghost'], undefined)
})

test('color parsing, normalization, alpha and contrast handle unknown input explicitly', () => {
  assert.deepEqual(parseColor('#abc'), { rgb: [170, 187, 204], alpha: 1 })
  assert.deepEqual(parseColor('rgb(255, 0, 16)'), { rgb: [255, 0, 16], alpha: 1 })
  assert.deepEqual(parseColor('rgba(255, 0, 16, 0.5)'), { rgb: [255, 0, 16], alpha: 0.5 })
  assert.equal(colorToHex(parseColor('rgb(100% 0% 0% / 50%)')), '#ff000080')
  assert.equal(parseColor('not-a-color'), null)
  assert.equal(parseColor('constructor'), null)
  assert.equal(parseColor('rgb(255x 0 0)'), null)
  assert.equal(contrastRatio('#000000', '#ffffff'), 21)
  assert.equal(contrastRatio('transparent', '#ffffff'), null)
  assert.equal(contrastReport('#777777', '#ffffff').aaNormal, false)
  assert.equal(contrastReport('unknown', '#fff').ratio, null)
})

test('font, radius, spacing and shadow tokens are constrained and normalized', () => {
  assert.deepEqual(parseFontStack('"Inter", Arial, sans-serif').families, ['Inter', 'Arial', 'sans-serif'])
  assert.equal(parseFontStack('url(https://example.invalid/font)'), null)
  assert.equal(parseRadius('12px').css, '12px')
  assert.equal(parseRadius('-1px'), null)
  assert.equal(parseSpacing('1.5rem').css, '1.5rem')
  assert.equal(parseSpacing('1px; color:red'), null)
  assert.equal(parseShadow('0 2px 8px rgb(0 0 0 / 0.16)').layers.length, 1)
  assert.equal(parseShadow('0 2px; color: red'), null)
})

test('tweaks schema parser normalizes ranges, color and choice while rejecting malformed structure', () => {
  const parsed = parseTweaks({
    version: 1,
    tweaks: [
      { id: 'radius', var: '--radius-md', min: 0, max: 24, step: 4, unit: 'px', value: 13 },
      { id: 'brand', var: '--color-primary', type: 'color', value: 'rgb(20 40 60)' },
      { id: 'layout', attr: 'data-layout', options: ['grid', 'list'], value: 'list' },
    ],
  })
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.tweaks.map((item) => item.kind), ['range', 'color', 'choice'])
  assert.equal(parsed.tweaks[0].value, 12)
  assert.equal(parsed.tweaks[1].value, '#14283c')
  assert.equal(parsed.tweaks[2].value, 'list')
  assert.equal(parseTweaks([{ id: 'calc', attr: 'data-calc', options: ['calc(100% - 1rem)', 'none'], value: 'none' }]).ok, true)
  assert.equal(parseTweaks([{ id: 'bad', var: '--color', type: 'color', value: 'red; --x:1' }]).ok, false)
  assert.equal(parseTweaks([{ id: 'bad', var: '--color', type: 'color', value: 'red', unsafe: true }]).ok, false)
  assert.equal(parseTweaks({ tweaks: [{ id: 'bad', attr: 'onclick', options: ['x', 'y'], value: 'x' }] }).ok, false)
  assert.equal(parseTweaks({ tweaks: [{ id: 'dup', var: '--x', min: 0, max: 1 }, { id: 'dup', var: '--y', min: 0, max: 1 }] }).ok, false)
})

test('rules markdown normalizes line endings, tracks a fingerprint and enforces byte limits', () => {
  const rules = parseRulesMarkdown('# 规则\r\n- 使用主色')
  assert.equal(rules.ok, true)
  assert.equal(rules.document.text, '# 规则\n- 使用主色')
  assert.equal(rules.document.lineCount, 2)
  assert.equal(rules.document.hash.length, 64)
  assert.equal(parseRulesMarkdown('').document.hash.length, 64)
  assert.equal(parseRulesMarkdown('x'.repeat(16 * 1024 + 1)).ok, false)
})

test('CSS writeback planning is adapter-only, skips unsafe paths and preserves dark theme declarations', async () => {
  const calls = []
  const source = ':root { --color-primary: #123456; --radius-md: 8px; }\n[data-theme="dark"] { --color-primary: #abcdef; }\n'
  const adapter = {
    listFiles: async () => [
      { path: 'components.css', owned: true },
      { path: 'tokens.css', owned: true },
      { path: '../outside.css', owned: true },
      { path: 'linked.css', symlink: true },
      { path: 'external.css', owned: true },
    ],
    isOwnedFile: async (path) => path !== 'external.css',
    isSymlink: async () => false,
    readText: async (path) => {
      calls.push(path)
      return source
    },
  }
  const result = await planCssVariableWrites(adapter, [
    ['--color-primary', '#ff0000'],
    ['--radius-md', '12px'],
  ])
  assert.equal(result.ok, true)
  assert.deepEqual(result.files.map((file) => file.path), ['tokens.css', 'components.css'])
  assert.match(result.files[0].content, /:root \{ --color-primary: #ff0000; --radius-md: 12px; \}/)
  assert.match(result.files[0].content, /\[data-theme="dark"\] \{ --color-primary: #abcdef; \}/)
  assert.equal(result.files[0].expectedHash.length, 64)
  assert.equal(calls.includes('../outside.css'), false)
  assert.equal(result.files[0].changes.length, 2)
  assert.equal(result.files[0].content.includes('dark') && result.files[0].content.includes('#abcdef'), true)
})

test('writeback rejects unsafe declarations and reports missing tokens without creating files', async () => {
  const adapter = {
    listFiles: async () => ['tokens.css'],
    isOwnedFile: async () => true,
    isSymlink: async () => false,
    readText: async () => ':root { --color-primary: #123456; }',
  }
  const result = await planCssVariableWrites(adapter, [
    ['--color-primary', 'red; color: transparent'],
    ['--radius-lg', '12px'],
    ['--density', 'calc(100% - 1rem)'],
    ['--layout', 'url(https://example.invalid/x)'],
  ])
  assert.equal(result.ok, false)
  assert.deepEqual(result.missing, ['--radius-lg', '--density'])
  assert.equal(result.files.length, 0)
  assert.equal(result.errors.some((item) => item.name === '--color-primary'), true)
  assert.equal(result.errors.some((item) => item.name === '--layout'), true)
})

test('bundle reads only adapter-listed owned files and does not call a write method', async () => {
  const reads = []
  const adapter = {
    listFiles: async () => ['tokens.css', 'rules.md', 'tweaks.json', '../outside.css', 'linked.css'],
    isOwnedFile: async () => true,
    isSymlink: async (path) => path === 'linked.css',
    readText: async (path) => {
      reads.push(path)
      if (path === 'tokens.css') return ':root { --space-1: 4px; }'
      if (path === 'rules.md') return '# keep it accessible'
      if (path === 'tweaks.json') return '{"tweaks":[]}'
      throw new Error('should not be read')
    },
  }
  const bundle = await loadDesignTokenBundle(adapter)
  assert.equal(bundle.ok, true)
  assert.deepEqual(reads, ['tokens.css', 'rules.md', 'tweaks.json'])
  assert.equal(bundle.css[0].model.variables['--space-1'], '4px')
  assert.equal(bundle.rules.document.empty, false)
  assert.equal(bundle.tweaks.ok, true)
  assert.equal(typeof adapter.writeText, 'undefined')
})
