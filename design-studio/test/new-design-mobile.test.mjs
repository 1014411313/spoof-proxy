import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const feature = await readFile(resolve(root, 'src/features/new-design/index.ts'), 'utf8')
const styles = await readFile(resolve(root, 'src/features/new-design/styles.ts'), 'utf8')
const types = await readFile(resolve(root, 'src/features/new-design/types.ts'), 'utf8')

test('new-design mobile controls keep 44px touch targets and stack reference actions', () => {
  assert.match(styles, /\.nd-preset\s*\{[^}]*min-height:\s*44px/s)
  assert.match(styles, /\.nd-secondary-button\s*\{[^}]*min-height:\s*44px/s)
  assert.match(styles, /\.nd-reference-details summary\s*\{[^}]*min-height:\s*44px/s)
  assert.match(styles, /@media \(max-width: 520px\)[\s\S]*?\.nd-reference-actions\s*\{\s*width:\s*100%/)
  assert.match(styles, /@media \(max-width: 520px\)[\s\S]*?\.nd-reference-fields\s*\{\s*grid-template-columns:\s*minmax\(0, 1fr\)/)
})

test('new-design colors resolve the host theme palette and keep long mobile content within its container', () => {
  for (const token of ['--bg', '--surface-muted', '--text', '--text-muted', '--line', '--accent', '--accent-strong', '--accent-soft', '--danger', '--success', '--focus']) {
    assert.ok(styles.includes(`var(${token},`), `missing host theme token ${token}`)
  }
  assert.match(styles, /\.new-design-panel\s*\{[\s\S]*?max-width:\s*100%[\s\S]*?min-width:\s*0[\s\S]*?overflow-wrap:\s*anywhere/)
  assert.match(styles, /\.nd-reference-fields\s*\{\s*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/)
  assert.match(styles, /\.nd-reference-fields \.nd-input\s*\{\s*min-width:\s*0/)
})

test('new-design uses mobile defaults for a new request and retains the submission callback', () => {
  assert.match(feature, /id="design-carrier" name="carrier"/)
  assert.match(feature, /const DEFAULT_CARRIER: DesignCarrierId = 'mobile-app'/)
  assert.match(feature, /option\.id === DEFAULT_CARRIER \? ' selected' : ''/)
  assert.match(feature, /const DEFAULT_SIZE: \[number, number\] = \[393, 873\]/)
  assert.match(feature, /size:\s*\{[\s\S]*?value="\$\{DEFAULT_SIZE\[0\]\}"[\s\S]*?value="\$\{DEFAULT_SIZE\[1\]\}"/)
  assert.match(feature, /value="direct" checked/)
  assert.match(feature, /DESIGN_TEMPLATES\.map\(\(option, index\) => `.*\$\{index === 0 \? ' checked' : ''\}/)
  assert.match(feature, /Promise\.resolve\(\)\s*\.then\(\(\) => context\.onSubmit\(validation\.request as DesignRequest\)\)/)
  assert.match(feature, /submitButton\.textContent = '开始创建设计'/)
  assert.match(types, /id: 'blank', label: '空白起点'/)
  assert.match(types, /readonly carrier: DesignCarrierId/)
  assert.match(types, /onPickReference\?: ReferencePickerCallback/)
})

test('new-design prompts browser users to return to chat only after opening a session succeeds', () => {
  const hint = feature.match(/await open\(\)\s*if \(button === openSession && context\.browserMode\) \{\s*setStatus\(panel, '([^']+)', 'success'\)/)?.[1] ?? ''
  assert.match(hint, /还在浏览器.*切回 AiCode 聊天查看进度/)
  assert.match(hint, /生成完成后.*回.*工作台.*打开网页/)
  assert.doesNotMatch(hint, /已生成|已完成|已打开/)
})

test('new-design keeps carrier-specific sizes and alternate canvas choices after changing the initial default', () => {
  assert.match(feature, /'web-page': \[1280, 800\]/)
  assert.match(feature, /'mobile-app': \[393, 873\]/)
  assert.match(feature, /'mobile-game': \[393, 873\]/)
  assert.match(feature, /miniprogram: \[375, 812\]/)
  for (const [width, height] of [[393, 873], [360, 800], [414, 896], [873, 393], [390, 844]]) {
    assert.ok(feature.includes(`data-width="${width}" data-height="${height}"`))
    assert.ok(feature.includes(`${width} × ${height}</button>`))
  }
})

test('new-design does not expose host callback jargon or claim to select a local photo', () => {
  assert.doesNotMatch(feature, /宿主未注入 onPickReference 回调/)
  assert.doesNotMatch(feature, /宿主注入选择回调/)
  assert.match(feature, /当前无法直接选择文件，也可以跳过/)
  assert.match(feature, /当前环境不支持选择参考图/)
})
