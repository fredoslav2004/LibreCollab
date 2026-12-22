import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PluginRegistry } from '../src/kernel/registry.js';

test('fresh registry with enableAllStdlib=false enables only essential core plugins', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lc-setup-test-'));
  try {
    const reg = new PluginRegistry(
      path.join(tmp, 'data'),
      path.join(process.cwd(), 'plugins'),
      path.join(process.cwd(), 'marketplace', 'catalog.json'),
      { enableAllStdlib: false },
    );
    await reg.init();
    const list = await reg.list();
    assert.ok(list.length >= 15, 'expected bundled core plugins to be discovered');
    const byId = new Map(list.map((p) => [p.id, p]));
    assert.equal(byId.get('storage-postgres')?.enabled, true);
    assert.equal(byId.get('protocol-identity')?.enabled, true);
    assert.equal(byId.get('plugin-marketplace')?.enabled, true);
    assert.equal(byId.get('ui-classic')?.enabled, true);
    assert.equal(byId.get('plugin-pages')?.enabled, false);
    assert.equal(byId.get('protocol-mcp')?.enabled, false);
    assert.equal(byId.get('connector-demo-app')?.enabled, false);
    assert.equal(reg.getSetupState().completed, false);

    await reg.setSetupState({ completed: true, preset: 'minimal' });
    assert.equal(reg.getSetupState().completed, true);
    assert.equal(reg.getSetupState().preset, 'minimal');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('fresh registry with enableAllStdlib=true enables all bundled plugins', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lc-setup-all-test-'));
  try {
    const reg = new PluginRegistry(
      path.join(tmp, 'data'),
      path.join(process.cwd(), 'plugins'),
      path.join(process.cwd(), 'marketplace', 'catalog.json'),
      { enableAllStdlib: true },
    );
    await reg.init();
    const list = await reg.list();
    assert.ok(list.every((p) => p.enabled), 'expected every bundled plugin enabled when enableAllStdlib=true');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
