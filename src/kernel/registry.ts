import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  KernelSetupState,
  KernelStateFile,
  MarketplaceCatalogEntry,
  PluginFiles,
  PluginManifest,
  UiTrialState,
} from './types.js';
import { assertSafeExtraPath, assertValidPluginId, parseManifest } from './manifest.js';

export interface StoredPlugin {
  id: string;
  dir: string;
  manifest: PluginManifest;
  enabled: boolean;
  revision: number;
  source: 'stdlib' | 'marketplace' | 'custom';
  config: Record<string, unknown>;
  installedAt: string;
  updatedAt: string;
  hasServer: boolean;
  hasClient: boolean;
  hasStyles: boolean;
}

const DEFAULT_STATE: KernelStateFile = {
  version: 1,
  bindings: {},
  plugins: {},
};

export class PluginRegistry {
  readonly pluginsDir: string;
  readonly statePath: string;
  private state: KernelStateFile = structuredClone(DEFAULT_STATE);

  constructor(
    readonly dataDir: string,
    private readonly stdlibDir: string,
    private readonly marketplacePath: string,
    private readonly options?: { enableAllStdlib?: boolean },
  ) {
    this.pluginsDir = path.join(dataDir, 'plugins');
    this.statePath = path.join(dataDir, 'state.json');
  }

  async init(): Promise<void> {
    await fs.mkdir(this.pluginsDir, { recursive: true });
    await this.loadState();
    await this.seedStdlib();
  }

  private async loadState(): Promise<void> {
    try {
      const raw = await fs.readFile(this.statePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<KernelStateFile>;
      this.state = {
        version: 1,
        bindings: parsed.bindings ?? {},
        pendingUiRevert: parsed.pendingUiRevert,
        setup: parsed.setup,
        plugins: parsed.plugins ?? {},
      };
    } catch {
      this.state = structuredClone(DEFAULT_STATE);
    }
  }

  async saveState(): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    const tmp = `${this.statePath}.tmp-${process.pid}-${Date.now()}`;
    await fs.writeFile(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    await fs.rename(tmp, this.statePath);
  }

  getBindings(): Record<string, string> {
    return { ...this.state.bindings };
  }

  async setBinding(capability: string, pluginId: string | null): Promise<void> {
    if (pluginId === null) {
      delete this.state.bindings[capability];
    } else {
      this.state.bindings[capability] = pluginId;
    }
    await this.saveState();
  }

  getPendingUiRevert(): UiTrialState | null {
    return this.state.pendingUiRevert ? { ...this.state.pendingUiRevert } : null;
  }

  async setPendingUiRevert(trial: UiTrialState | null): Promise<void> {
    if (trial === null) {
      delete this.state.pendingUiRevert;
    } else {
      this.state.pendingUiRevert = { ...trial };
    }
    await this.saveState();
  }

  getSetupState(): KernelSetupState {
    return this.state.setup ? { ...this.state.setup } : { completed: false };
  }

  async setSetupState(patch: Partial<KernelSetupState>): Promise<KernelSetupState> {
    const prev = this.getSetupState();
    this.state.setup = {
      ...prev,
      ...patch,
      completed: patch.completed ?? prev.completed,
    };
    await this.saveState();
    return { ...this.state.setup };
  }

  /**
   * Copies stdlib plugins into DATA_DIR/plugins on first boot (or when a new
   * stdlib plugin has never been tracked before). Never overwrites user edits.
   */
  private async seedStdlib(): Promise<void> {
    let entries: import('node:fs').Dirent[];
    try {
      entries = await fs.readdir(this.stdlibDir, { withFileTypes: true });
    } catch {
      return;
    }

    let changed = false;
    const now = new Date().toISOString();

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const srcDir = path.join(this.stdlibDir, entry.name);
      const manifestRaw = await fs
        .readFile(path.join(srcDir, 'manifest.json'), 'utf8')
        .catch(() => null);
      if (!manifestRaw) continue;

      const manifest = parseManifest(JSON.parse(manifestRaw));
      if (this.state.plugins[manifest.id]) {
        // Already tracked (keep user edits and enabled/disabled state intact)
        continue;
      }

      const destDir = path.join(this.pluginsDir, manifest.id);
      if (!(await pathExists(destDir))) {
        await copyDir(srcDir, destDir);
      }

      const enableAll = this.options?.enableAllStdlib !== false;
      const shouldEnable = enableAll || Boolean(manifest.system) || manifest.defaultEnabled === true;

      this.state.plugins[manifest.id] = {
        enabled: shouldEnable,
        revision: 1,
        source: 'stdlib',
        config: { ...(manifest.defaultConfig ?? {}) },
        installedAt: now,
        updatedAt: now,
      };
      changed = true;
    }

    if (changed) {
      await this.saveState();
    }
  }

  pluginDir(id: string): string {
    return path.join(this.pluginsDir, assertValidPluginId(id));
  }

  async list(): Promise<StoredPlugin[]> {
    const out: StoredPlugin[] = [];
    for (const [id, meta] of Object.entries(this.state.plugins)) {
      const item = await this.loadOne(id, meta);
      if (item) out.push(item);
    }
    return out.sort((a, b) => a.id.localeCompare(b.id));
  }

  async get(id: string): Promise<StoredPlugin | undefined> {
    const meta = this.state.plugins[id];
    if (!meta) return undefined;
    return this.loadOne(id, meta);
  }

  private async loadOne(
    id: string,
    meta: KernelStateFile['plugins'][string],
  ): Promise<StoredPlugin | undefined> {
    const dir = this.pluginDir(id);
    try {
      const raw = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8');
      const manifest = parseManifest(JSON.parse(raw));
      return {
        id,
        dir,
        manifest,
        enabled: meta.enabled,
        revision: meta.revision,
        source: meta.source,
        config: { ...(manifest.defaultConfig ?? {}), ...(meta.config ?? {}) },
        installedAt: meta.installedAt,
        updatedAt: meta.updatedAt,
        hasServer: Boolean(manifest.server),
        hasClient: Boolean(manifest.client),
        hasStyles: Boolean(manifest.clientStyles),
      };
    } catch {
      return undefined;
    }
  }

  async readFiles(id: string): Promise<PluginFiles> {
    const dir = this.pluginDir(id);
    const manifestRaw = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8');
    const manifest = parseManifest(JSON.parse(manifestRaw));

    const server = manifest.server
      ? await fs.readFile(path.join(dir, manifest.server), 'utf8').catch(() => undefined)
      : undefined;
    const client = manifest.client
      ? await fs.readFile(path.join(dir, manifest.client), 'utf8').catch(() => undefined)
      : undefined;
    const clientStyles = manifest.clientStyles
      ? await fs.readFile(path.join(dir, manifest.clientStyles), 'utf8').catch(() => undefined)
      : undefined;

    const reserved = new Set(
      ['manifest.json', manifest.server, manifest.client, manifest.clientStyles].filter(Boolean),
    );
    const extra: Record<string, string> = {};
    await collectExtraFiles(dir, '', reserved, extra);

    return { manifest, server, client, clientStyles, extra };
  }

  async readStaticFile(id: string, relPath: string): Promise<{ content: Buffer; fullPath: string } | null> {
    const safe = assertSafeExtraPath(relPath);
    const dir = this.pluginDir(id);
    const fullPath = path.resolve(dir, safe);
    if (!fullPath.startsWith(path.resolve(dir) + path.sep)) {
      return null;
    }
    try {
      const content = await fs.readFile(fullPath);
      return { content, fullPath };
    } catch {
      return null;
    }
  }

  async writePlugin(input: {
    manifest: PluginManifest;
    server?: string;
    client?: string;
    clientStyles?: string;
    extra?: Record<string, string>;
    enabled: boolean;
    source: 'stdlib' | 'marketplace' | 'custom';
    config?: Record<string, unknown>;
    existing?: boolean;
  }): Promise<StoredPlugin> {
    const id = assertValidPluginId(input.manifest.id);
    const dir = this.pluginDir(id);
    const now = new Date().toISOString();
    const prev = this.state.plugins[id];

    if (!input.existing && prev) {
      throw new Error(`Plugin "${id}" already exists. Use update instead.`);
    }

    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, 'manifest.json'),
      JSON.stringify(input.manifest, null, 2),
      'utf8',
    );

    if (input.server !== undefined) {
      const target = input.manifest.server ?? 'server.ts';
      await writeSafe(dir, target, input.server);
    }
    if (input.client !== undefined) {
      const target = input.manifest.client ?? 'client.ts';
      await writeSafe(dir, target, input.client);
    }
    if (input.clientStyles !== undefined) {
      const target = input.manifest.clientStyles ?? 'styles.css';
      await writeSafe(dir, target, input.clientStyles);
    }
    if (input.extra) {
      for (const [rel, content] of Object.entries(input.extra)) {
        await writeSafe(dir, rel, content);
      }
    }

    this.state.plugins[id] = {
      enabled: input.enabled,
      revision: prev ? prev.revision + 1 : 1,
      source: prev ? prev.source : input.source,
      config:
        input.config !== undefined
          ? input.config
          : prev
            ? prev.config
            : { ...(input.manifest.defaultConfig ?? {}) },
      installedAt: prev?.installedAt ?? now,
      updatedAt: now,
    };
    await this.saveState();

    const loaded = await this.get(id);
    if (!loaded) throw new Error(`Failed to reload plugin "${id}" after write`);
    return loaded;
  }

  async restoreSnapshot(
    id: string,
    snapshot: { files: PluginFiles; meta: KernelStateFile['plugins'][string] },
  ): Promise<void> {
    const dir = this.pluginDir(id);
    await fs.rm(dir, { recursive: true, force: true });
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, 'manifest.json'),
      JSON.stringify(snapshot.files.manifest, null, 2),
      'utf8',
    );
    if (snapshot.files.server !== undefined && snapshot.files.manifest.server) {
      await writeSafe(dir, snapshot.files.manifest.server, snapshot.files.server);
    }
    if (snapshot.files.client !== undefined && snapshot.files.manifest.client) {
      await writeSafe(dir, snapshot.files.manifest.client, snapshot.files.client);
    }
    if (snapshot.files.clientStyles !== undefined && snapshot.files.manifest.clientStyles) {
      await writeSafe(dir, snapshot.files.manifest.clientStyles, snapshot.files.clientStyles);
    }
    if (snapshot.files.extra) {
      for (const [rel, content] of Object.entries(snapshot.files.extra)) {
        await writeSafe(dir, rel, content);
      }
    }
    this.state.plugins[id] = { ...snapshot.meta };
    await this.saveState();
  }

  getMeta(id: string): KernelStateFile['plugins'][string] | undefined {
    const meta = this.state.plugins[id];
    return meta ? structuredClone(meta) : undefined;
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    const meta = this.state.plugins[id];
    if (!meta) throw new Error(`Plugin "${id}" not found`);
    meta.enabled = enabled;
    meta.updatedAt = new Date().toISOString();
    await this.saveState();
  }

  async setConfig(id: string, patch: Record<string, unknown>): Promise<void> {
    const meta = this.state.plugins[id];
    if (!meta) throw new Error(`Plugin "${id}" not found`);
    meta.config = { ...meta.config, ...patch };
    meta.updatedAt = new Date().toISOString();
    await this.saveState();
  }

  async bumpRevision(id: string): Promise<number> {
    const meta = this.state.plugins[id];
    if (!meta) throw new Error(`Plugin "${id}" not found`);
    meta.revision += 1;
    meta.updatedAt = new Date().toISOString();
    await this.saveState();
    return meta.revision;
  }

  async remove(id: string): Promise<void> {
    const dir = this.pluginDir(id);
    delete this.state.plugins[id];
    for (const [cap, boundId] of Object.entries(this.state.bindings)) {
      if (boundId === id) delete this.state.bindings[cap];
    }
    await fs.rm(dir, { recursive: true, force: true });
    await this.saveState();
  }

  async readMarketplaceCatalog(): Promise<MarketplaceCatalogEntry[]> {
    const raw = await fs.readFile(this.marketplacePath, 'utf8').catch(() => '[]');
    const items = JSON.parse(raw) as Array<Omit<MarketplaceCatalogEntry, 'installed' | 'enabled'>>;
    return items.map((item) => {
      const meta = this.state.plugins[item.id];
      return {
        ...item,
        installed: Boolean(meta),
        enabled: Boolean(meta?.enabled),
      };
    });
  }
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function writeSafe(rootDir: string, relPath: string, content: string): Promise<void> {
  const safe = assertSafeExtraPath(relPath);
  const full = path.resolve(rootDir, safe);
  if (!full.startsWith(path.resolve(rootDir) + path.sep)) {
    throw new Error(`Unsafe path "${relPath}"`);
  }
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content, 'utf8');
}

async function copyDir(src: string, dest: string): Promise<void> {
  await fs.mkdir(dest, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyDir(s, d);
    } else if (entry.isFile()) {
      await fs.copyFile(s, d);
    }
  }
}

const BINARY_EXTENSIONS = new Set([
  '.mp4',
  '.webm',
  '.ogg',
  '.m4v',
  '.mov',
  '.mp3',
  '.wav',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.woff2',
  '.woff',
  '.pdf',
  '.zip',
  '.bin',
]);

async function collectExtraFiles(
  baseDir: string,
  relPrefix: string,
  reserved: Set<string | undefined>,
  out: Record<string, string>,
): Promise<void> {
  const dir = relPrefix ? path.join(baseDir, relPrefix) : baseDir;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await collectExtraFiles(baseDir, rel, reserved, out);
    } else if (entry.isFile() && !reserved.has(rel)) {
      if (BINARY_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
      const content = await fs.readFile(path.join(baseDir, rel), 'utf8').catch(() => null);
      if (content !== null) out[rel] = content;
    }
  }
}
