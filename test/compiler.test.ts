import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { PluginCompiler } from '../src/kernel/compiler.js';
import { parseManifest } from '../src/kernel/manifest.js';

const repoRoot = path.resolve(import.meta.dirname, '..');

test('compiles valid TypeScript server and browser plugin bundles and reports syntax errors', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lc-compiler-test-'));
  try {
    const pluginDir = path.join(tmp, 'sample');
    const compiledDir = path.join(tmp, 'compiled');
    await fs.mkdir(pluginDir, { recursive: true });
    await fs.writeFile(
      path.join(pluginDir, 'server.ts'),
      `export const answer: number = 42;\nexport function apply() { return () => {}; }\n`,
    );
    await fs.writeFile(
      path.join(pluginDir, 'client.ts'),
      `import { marked } from 'marked';\nexport function mount(): string { return typeof marked; }\n`,
    );
    await fs.writeFile(path.join(pluginDir, 'styles.css'), `.lc-sample { color: red; }\n`);

    const manifest = parseManifest({
      id: 'sample-plugin',
      name: 'Sample Plugin',
      version: '1.0.0',
      description: 'Test plugin',
      category: 'custom',
      server: 'server.ts',
      client: 'client.ts',
      clientStyles: 'styles.css',
    });

    const compiler = new PluginCompiler(compiledDir);
    const out = await compiler.compile(pluginDir, manifest, 1);
    assert.ok(out.serverFilePath);
    assert.ok(out.clientCode?.includes('marked'));
    assert.ok(out.stylesCode?.includes('.lc-sample'));

    // Syntax error fails cleanly
    await fs.writeFile(path.join(pluginDir, 'server.ts'), `export function apply( { broken`);
    await assert.rejects(() => compiler.compile(pluginDir, manifest, 2));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('all stdlib plugins and marketplace bundles compile cleanly', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lc-stdlib-compile-'));
  const compiledDir = path.join(tmp, 'compiled');
  const compiler = new PluginCompiler(compiledDir);

  try {
    const pluginsDir = path.join(repoRoot, 'plugins');
    const entries = await fs.readdir(pluginsDir, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();
    assert.ok(dirs.length >= 15, `Expected at least 15 stdlib plugins, found ${dirs.length}`);

    for (const dirName of dirs) {
      const pDir = path.join(pluginsDir, dirName);
      const rawManifest = JSON.parse(await fs.readFile(path.join(pDir, 'manifest.json'), 'utf8'));
      const manifest = parseManifest(rawManifest);
      const out = await compiler.compile(pDir, manifest, 1);
      if (manifest.server) assert.ok(out.serverFilePath, `missing server output for ${dirName}`);
      if (manifest.client) assert.ok(out.clientCode, `missing client output for ${dirName}`);
    }

    const catalogPath = path.join(repoRoot, 'marketplace', 'catalog.json');
    const catalog = JSON.parse(await fs.readFile(catalogPath, 'utf8')) as Array<{
      id: string;
      bundle: {
        manifest: Record<string, unknown>;
        server?: string;
        client?: string;
        clientStyles?: string;
        extra?: Record<string, string>;
      };
    }>;
    assert.ok(catalog.length >= 3);

    for (const item of catalog) {
      const itemDir = path.join(tmp, `mkt-${item.id}`);
      await fs.mkdir(itemDir, { recursive: true });
      const manifest = parseManifest(item.bundle.manifest);
      if (item.bundle.server && manifest.server) {
        await fs.writeFile(path.join(itemDir, manifest.server), item.bundle.server);
      }
      if (item.bundle.client && manifest.client) {
        await fs.writeFile(path.join(itemDir, manifest.client), item.bundle.client);
      }
      if (item.bundle.clientStyles && manifest.clientStyles) {
        await fs.writeFile(path.join(itemDir, manifest.clientStyles), item.bundle.clientStyles);
      }
      const out = await compiler.compile(itemDir, manifest, 1);
      if (manifest.server) assert.ok(out.serverFilePath, `missing server output for marketplace ${item.id}`);
      if (manifest.client) assert.ok(out.clientCode, `missing client output for marketplace ${item.id}`);
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
