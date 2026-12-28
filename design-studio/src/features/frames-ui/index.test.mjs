import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const source = await readFile(new URL('./index.mjs', import.meta.url), 'utf8')

test('keeps frame dialogs within the visual viewport and internally scrollable', () => {
  assert.match(source, /max-height: calc\(var\(--frames-dialog-viewport-height, 100vh\) - 28px\)/)
  assert.match(source, /overflow-y: auto;\s*overscroll-behavior: contain;\s*-webkit-overflow-scrolling: touch/)
  assert.match(source, /function bindDialogViewport\(backdrop, document\)/)
  assert.match(source, /viewport\?\.addEventListener\?\.\('resize', update\)/)
  assert.match(source, /viewport\?\.removeEventListener\?\.\('resize', update\)/)
})

test('recognizes bundled desktop frames and lists the desktop filter', () => {
  assert.match(source, /desktop: '桌面外框'/)
  assert.match(source, /desktop: 'desktop'/)
  assert.match(source, /\['phone', 'phone-landscape', 'tablet-portrait', 'tablet-landscape', 'desktop'\]/)
})
