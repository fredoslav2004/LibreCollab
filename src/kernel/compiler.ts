import fs from 'node:fs/promises';
import path from 'node:path';
import * as esbuild from 'esbuild';
import type { PluginManifest } from './types.js';

export interface CompiledPluginArtifacts {
  serverFilePath?: string;
  clientCode?: string;
  stylesCode?: string;
}

export class PluginCompiler {
  constructor(private readonly compiledDir: string) {}

  async init(): Promise<void> {
    await fs.mkdir(this.compiledDir, { recursive: true });
  }

  async compile(
    pluginDir: string,
    manifest: PluginManifest,
    revision: number,
  ): Promise<CompiledPluginArtifacts> {
    await this.init();
    const out: CompiledPluginArtifacts = {};

    if (manifest.server) {
      const entry = path.resolve(pluginDir, manifest.server);
      const exists = await fileExists(entry);
      if (!exists) {
        throw new Error(`Plugin "${manifest.id}" declares server entry "${manifest.server}" but file does not exist`);
      }

      const outfile = path.join(this.compiledDir, `${manifest.id}-r${revision}.mjs`);
      await esbuild.build({
        entryPoints: [entry],
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node22',
        packages: 'external',
        sourcemap: 'inline',
        logLevel: 'silent',
        outfile,
      });
      out.serverFilePath = outfile;
    }

    if (manifest.client) {
      const entry = path.resolve(pluginDir, manifest.client);
      const exists = await fileExists(entry);
      if (!exists) {
        throw new Error(`Plugin "${manifest.id}" declares client entry "${manifest.client}" but file does not exist`);
      }

      const result = await esbuild.build({
        entryPoints: [entry],
        bundle: true,
        platform: 'browser',
        format: 'esm',
        target: 'es2022',
        external: ['marked', 'dompurify', 'mermaid', '/vendor/*'],
        write: false,
        sourcemap: 'inline',
        logLevel: 'silent',
      });
      out.clientCode = result.outputFiles[0].text;
    }

    if (manifest.clientStyles) {
      const stylePath = path.resolve(pluginDir, manifest.clientStyles);
      if (await fileExists(stylePath)) {
        out.stylesCode = await fs.readFile(stylePath, 'utf8');
      }
    }

    return out;
  }

  async cleanupPlugin(pluginId: string, keepFile?: string): Promise<void> {
    try {
      const entries = await fs.readdir(this.compiledDir);
      const prefix = `${pluginId}-r`;
      await Promise.all(
        entries
          .filter((name) => name.startsWith(prefix) && name.endsWith('.mjs'))
          .map(async (name) => {
            const full = path.join(this.compiledDir, name);
            if (keepFile && path.resolve(full) === path.resolve(keepFile)) return;
            await fs.rm(full, { force: true });
          }),
      );
    } catch {
      // ignore cleanup errors
    }
  }
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}
