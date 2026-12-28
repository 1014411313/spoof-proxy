import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseCssVariables,
  parseColor,
  colorToHex,
  relativeLuminance,
  contrastRatio,
  contrastReport,
  parseFontStack,
  parseLength,
  parseRadius,
  parseShadow,
  normalizeToken,
  normalizeTokens,
} from '../../src/design-tokens/tokens.mjs'

test('CSS variable parser limits variables to top-level root blocks and preserves declaration values', () => {
  const result = parseCssVariables(`/* :root { --fake: red } */
:root, html { --color-brand: #2563eb; --font-body: "Inter", sans-serif; }
.card { --color-card: #fff; }
@media (min-width: 1px) { :root { --color-media: #000; } }`)
  assert.deepEqual(result.errors, [])
  assert.deepEqual(Object.keys(result.variables), ['--color-brand', '--font-body'])
  assert.equal(result.variables['--color-brand'], '#2563eb')
  assert.equal(result.variables['--font-body'], '"Inter", sans-serif')
  assert.deepEqual(parseCssVariables(null).errors, ['CSS 内容必须是字符串'])
  assert.deepEqual(parseCssVariables('x'.repeat(512 * 1024 + 1)).errors, ['CSS 文件超过 512 KB'])
})

test('color parsing and serialization cover hex, RGB, HSL, named and invalid values', () => {
  assert.deepEqual(parseColor('#abc'), { rgb: [170, 187, 204], alpha: 1 })
  assert.deepEqual(parseColor('rgba(255, 0, 0, 50%)'), { rgb: [255, 0, 0], alpha: 0.5 })
  assert.deepEqual(parseColor('hsl(120deg 100% 25%)'), { rgb: [0, 128, 0], alpha: 1 })
  assert.deepEqual(parseColor('white'), { rgb: [255, 255, 255], alpha: 1 })
  assert.equal(parseColor('transparent'), null)
  assert.equal(parseColor('rgb(300 0 0)'), null)
  assert.equal(colorToHex(parseColor('#f008')), '#ff000088')
  assert.equal(colorToHex([0, 16, 255]), '#0010ff')
  assert.equal(colorToHex([256, 0, 0]), null)
})

test('contrast reports evaluate WCAG cutoffs and refuse unresolved alpha backgrounds', () => {
  assert.ok(Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 1e-12)
  assert.equal(relativeLuminance('#ffffff'), 1)
  assert.equal(relativeLuminance('#ffffff80'), null)
  assert.deepEqual(contrastReport('#777777', '#ffffff'), {
    ratio: contrastRatio('#777777', '#ffffff'),
    aaNormal: false,
    aaLarge: true,
    aaaNormal: false,
    aaaLarge: false,
  })
  assert.ok(Math.abs(contrastRatio('#00000080', '#ffffff') - contrastRatio('#808080', '#ffffff')) < 0.06)
  assert.equal(contrastRatio('#000', '#fff8'), null)
})

test('font stacks, lengths, radii and shadows reject unsafe or out-of-range values', () => {
  assert.deepEqual(parseFontStack('"Inter", Noto Sans, sans-serif'), {
    value: '"Inter", Noto Sans, sans-serif',
    families: ['Inter', 'Noto Sans', 'sans-serif'],
  })
  assert.equal(parseFontStack('Inter; color:red'), null)
  assert.deepEqual(parseLength('-2rem', { allowNegative: true }), { value: -2, unit: 'rem', css: '-2rem' })
  assert.equal(parseLength('-2rem'), null)
  assert.equal(parseLength('Infinity'), null)
  assert.equal(parseRadius('513px'), null)
  assert.equal(parseShadow('0 2px 8px rgba(0, 0, 0, .2)')?.layers.length, 1)
  assert.equal(parseShadow('0 2px red, inset 0 0 4px #000')?.layers.length, 2)
  assert.equal(parseShadow('url(x)'), null)
})

test('token normalization groups supported variable types and reports malformed values', () => {
  assert.equal(normalizeToken('--color-accent', '#f00').hex, '#ff0000')
  assert.equal(normalizeToken('--radius-card', '12').css, '12px')
  assert.equal(normalizeToken('--size-title', '0'), null)
  const model = normalizeTokens(`:root { --color-accent: #f00; --radius-card: 12px; --spacing-page: 24px; --font-body: Inter, sans-serif; --shadow-card: 0 2px 8px #000; --size-title: invalid; }`)
  assert.equal(model.colors['--color-accent'].hex, '#ff0000')
  assert.equal(model.radius['--radius-card'].css, '12px')
  assert.equal(model.spacing['--spacing-page'].css, '24px')
  assert.equal(model.fonts['--font-body'].families[0], 'Inter')
  assert.equal(model.shadows['--shadow-card'].layers.length, 1)
  assert.equal(model.errors.length, 1)
})
