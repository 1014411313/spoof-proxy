import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const schemaRoot = new URL('../../schemas/agent/', import.meta.url);

async function loadSchema(name) {
  return JSON.parse(await readFile(new URL(name, schemaRoot), 'utf8'));
}

test('agent asset count schemas require integers and unavailable path fields document current limits', async () => {
  const photos = await loadSchema('find_photos.input.json');
  const style = await loadSchema('pick_style.input.json');
  const icons = await loadSchema('use_icons.input.json');
  const fonts = await loadSchema('use_fonts.input.json');

  assert.equal(photos.properties.count.type, 'integer');
  assert.equal(style.properties.count.type, 'integer');
  assert.match(photos.properties.dir.description, /传入 dir 会被拒绝/);
  assert.match(icons.properties.dir.description, /传入 dir 会被拒绝/);
  assert.match(fonts.properties.file.description, /file 目前不可用/);
  assert.match(fonts.properties.dir.description, /dir 目前不可用/);
});
