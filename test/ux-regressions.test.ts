import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

test('context menus use popover="manual" so right-click release does not auto-close', async () => {
  const ux = await fs.readFile(path.join(process.cwd(), 'src/public/ux.js'), 'utf8');
  assert.match(ux, /menu\.setAttribute\(['"]popover['"],\s*['"]manual['"]\)/);
  assert.doesNotMatch(ux, /menu\.setAttribute\(['"]popover['"],\s*['"]auto['"]\)/);
});

test('UI shells use onSelect rather than action on context menu items', async () => {
  for (const file of ['plugins/ui-notion/client.ts', 'plugins/ui-puml-plain/client.ts', 'plugins/plugin-pages/client.ts']) {
    const src = await fs.readFile(path.join(process.cwd(), file), 'utf8');
    const badMatches = src.match(/\baction:\s*\(\)/g) ?? [];
    assert.equal(badMatches.length, 0, `${file} still contains ${badMatches.length} context menu items using action: instead of onSelect:`);
  }
});
