import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Context as CordisContext, type Fiber } from 'cordis';
import type { Context as HonoContext } from 'hono';
import { PluginCompiler, type CompiledPluginArtifacts } from './compiler.js';
import {
  buildDependencyGraph,
  getTransitiveDependents,
  resolvePluginGraph,
} from './graph.js';
import { assertValidPluginId, parseManifest } from './manifest.js';
import { resolvePluginSourceUrl, verifyBundleSha256 } from './plugin-source.js';
import { PluginRegistry, type StoredPlugin } from './registry.js';
import type {
  AuthGuard,
  CapabilityInfo,
  DependencyGraph,
  InstallUrlOptions,
  KernelApi,
  KernelLogEntry,
  KernelSetupState,
  MarketplaceCatalogEntry,
  PluginFiles,
  PluginHostHandle,
  PluginRecord,
  PluginStatus,
  RouteEntry,
  ServerPluginModule,
  UiModuleInfo,
  UiTrialState,
} from './types.js';

interface MountedPlugin {
  id: string;
  revision: number;
  fiber?: Fiber;
  artifacts: CompiledPluginArtifacts;
  providedCapabilities: string[];
  disposers: Array<() => void | Promise<void>>;
}

export interface KernelOptions {
  dataDir: string;
  stdlibDir: string;
  marketplacePath: string;
  compiledDir?: string;
  publicUrl?: string;
  env?: Record<string, string | undefined>;
  enableAllStdlib?: boolean;
}

export class LibreCollabKernel implements KernelApi {
  readonly root = new CordisContext();
  readonly registry: PluginRegistry;
  readonly compiler: PluginCompiler;
  readonly dataDir: string;
  readonly publicUrl: string;
  readonly startedAt = new Date().toISOString();
  readonly env: Record<string, string | undefined>;

  private readonly mounted = new Map<string, MountedPlugin>();
  private readonly statuses = new Map<string, { status: PluginStatus; error?: string; missing: string[]; resolved: Record<string, string> }>();
  private readonly services = new Map<string, { pluginId: string; value: unknown }>();
  private readonly pluginServices = new Map<string, Map<string, unknown>>();
  private activeCapWinners: Record<string, { pluginId: string; version: string }> = {};
  private readonly routes = new Map<string, RouteEntry>();
  private readonly eventListeners = new Map<string, Set<(payload: unknown) => void>>();
  private readonly logs: KernelLogEntry[] = [];
  private authGuard: AuthGuard | null = null;
  private routeCounter = 0;
  private mutex: Promise<void> = Promise.resolve();
  private storedCache = new Map<string, StoredPlugin>();
  private uiTrial: UiTrialState | null = null;
  private uiTrialTimer: NodeJS.Timeout | null = null;

  constructor(options: KernelOptions) {
    this.dataDir = path.resolve(options.dataDir);
    this.publicUrl = (options.publicUrl ?? 'http://localhost:3000').replace(/\/+$/, '');
    this.env = options.env ?? process.env;
    const enableAllStdlib =
      options.enableAllStdlib !== undefined
        ? options.enableAllStdlib
        : this.env.ENABLE_ALL_STDLIB === 'true' || this.env.ENABLE_ALL_STDLIB === '1';
    this.registry = new PluginRegistry(
      this.dataDir,
      path.resolve(options.stdlibDir),
      path.resolve(options.marketplacePath),
      { enableAllStdlib },
    );
    const compiledDir = options.compiledDir ?? path.join(process.cwd(), '.lc-compiled');
    this.compiler = new PluginCompiler(compiledDir);
  }

  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.mutex.then(fn, fn);
    this.mutex = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private appendLog(level: 'info' | 'warn' | 'error', pluginId: string, message: string): void {
    this.logEvent({ level, pluginId, message, source: pluginId === 'http' ? 'http' : 'server' });
  }

  logEvent(input: Omit<KernelLogEntry, 'ts'>): void {
    const entry: KernelLogEntry = {
      ts: new Date().toISOString(),
      ...input,
    };
    this.logs.push(entry);
    if (this.logs.length > 1000) {
      this.logs.splice(0, this.logs.length - 1000);
    }
    const reqTag = entry.requestId ? ` req=${entry.requestId}` : '';
    const srcTag = entry.source && entry.source !== 'server' ? ` [${entry.source}]` : '';
    const prefix = `[librecollab:${entry.pluginId}]${srcTag}${reqTag}`;
    const line = entry.stack ? `${entry.message}\n${entry.stack}` : entry.message;
    if (entry.level === 'error') console.error(prefix, line);
    else if (entry.level === 'warn') console.warn(prefix, line);
    else console.log(prefix, line);
  }

  getSetupState(): KernelSetupState {
    return this.registry.getSetupState();
  }

  async completeSetup(input: {
    preset?: string;
    enablePlugins?: string[];
    disablePlugins?: string[];
    uiShell?: string;
    setupPluginId?: string | null;
  }): Promise<{ setup: KernelSetupState; enabled: string[]; disabled: string[] }> {
    return this.runExclusive(async () => {
      const enabled: string[] = [];
      const disabled: string[] = [];
      for (const id of input.enablePlugins ?? []) {
        if (this.storedCache.has(id)) {
          await this.registry.setEnabled(id, true);
          enabled.push(id);
        }
      }
      for (const id of input.disablePlugins ?? []) {
        const stored = this.storedCache.get(id);
        if (stored && !stored.manifest.system) {
          await this.registry.setEnabled(id, false);
          disabled.push(id);
        }
      }
      if (input.uiShell && this.storedCache.has(input.uiShell)) {
        await this.registry.setEnabled(input.uiShell, true);
        await this.registry.setBinding('ui.shell', input.uiShell);
        if (!enabled.includes(input.uiShell)) enabled.push(input.uiShell);
      }
      await this.refreshStoredCache();
      await this.reconcileAll();
      const setup = await this.registry.setSetupState({
        completed: true,
        preset: input.preset ?? 'custom',
        setupPluginId: input.setupPluginId ?? null,
        completedAt: new Date().toISOString(),
      });
      this.logEvent({
        level: 'info',
        pluginId: 'kernel',
        source: 'server',
        message: `Setup completed (preset=${setup.preset}, enabled=${enabled.length}, uiShell=${input.uiShell ?? 'auto'})`,
      });
      return { setup, enabled, disabled };
    });
  }

  async start(): Promise<void> {
    await this.runExclusive(async () => {
      await this.compiler.init();
      await this.registry.init();
      const pending = this.registry.getPendingUiRevert();
      if (pending) {
        await this.registry.setBinding('ui.shell', pending.previousPluginId);
        await this.registry.setPendingUiRevert(null);
        this.appendLog(
          'warn',
          'kernel',
          `Auto-reverted unconfirmed UI preview "${pending.activePluginId}" to "${pending.previousPluginId ?? 'auto'}" after restart`,
        );
      }
      await this.refreshStoredCache();
      await this.reconcileAll();
      this.appendLog('info', 'kernel', `Started with ${this.mounted.size}/${this.storedCache.size} active plugins`);
    });
  }

  async stop(): Promise<void> {
    this.clearUiTrialTimer();
    await this.runExclusive(async () => {
      const resolution = resolvePluginGraph(
        [...this.storedCache.values()].map((p) => ({
          id: p.id,
          manifest: p.manifest,
          enabled: p.enabled,
        })),
        this.registry.getBindings(),
      );
      const unmountOrder = [...resolution.mountOrder].reverse();
      for (const id of unmountOrder) {
        if (this.mounted.has(id)) await this.unmountOne(id);
      }
      for (const id of [...this.mounted.keys()]) {
        await this.unmountOne(id);
      }
      this.appendLog('info', 'kernel', 'Stopped all plugins cleanly');
    });
  }

  private async refreshStoredCache(): Promise<void> {
    const list = await this.registry.list();
    this.storedCache = new Map(list.map((p) => [p.id, p]));
  }

  private async reconcileAll(forceRemountIds: Set<string> = new Set()): Promise<void> {
    const bindings = this.registry.getBindings();
    const graphInput = [...this.storedCache.values()].map((p) => ({
      id: p.id,
      manifest: p.manifest,
      enabled: p.enabled,
    }));
    const resolution = resolvePluginGraph(graphInput, bindings);
    this.activeCapWinners = resolution.activeCapabilityProvider;

    // 1. Update status for disabled and missing-dependency plugins
    const shouldBeUnmounted = new Set<string>(forceRemountIds);
    for (const p of this.storedCache.values()) {
      if (!p.enabled) {
        if (this.mounted.has(p.id)) shouldBeUnmounted.add(p.id);
        this.statuses.set(p.id, { status: 'disabled', missing: [], resolved: {} });
        continue;
      }
      const missing = resolution.missingByPlugin[p.id] ?? [];
      if (missing.length > 0) {
        if (this.mounted.has(p.id)) shouldBeUnmounted.add(p.id);
        this.statuses.set(p.id, {
          status: 'pending',
          missing,
          resolved: resolution.resolvedProviders[p.id] ?? {},
          error: `Waiting for dependencies: ${missing.join(', ')}`,
        });
      }
    }

    // 2. If any active plugin's revision or resolved providers changed, mark it and its dependents for remount
    for (const id of resolution.mountOrder) {
      const stored = this.storedCache.get(id);
      const live = this.mounted.get(id);
      if (!stored || !stored.enabled) continue;
      if (live && live.revision !== stored.revision) {
        shouldBeUnmounted.add(id);
      }
      const prevResolved = this.statuses.get(id)?.resolved ?? {};
      const nextResolved = resolution.resolvedProviders[id] ?? {};
      if (live && !sameRecord(prevResolved, nextResolved)) {
        shouldBeUnmounted.add(id);
      }
    }

    // Expand shouldBeUnmounted to include transitive dependents of anything being unmounted
    const expandedUnmount = new Set<string>(shouldBeUnmounted);
    for (const id of [...shouldBeUnmounted]) {
      for (const depId of getTransitiveDependents(id, resolution.resolvedProviders)) {
        expandedUnmount.add(depId);
      }
    }

    // Unmount consumers first (reverse topo order)
    const mountedIds = [...this.mounted.keys()];
    const unmountSequence = [
      ...[...resolution.mountOrder].reverse().filter((id) => expandedUnmount.has(id)),
      ...mountedIds.filter((id) => !resolution.mountOrder.includes(id) && expandedUnmount.has(id)),
      ...mountedIds.filter((id) => !this.storedCache.has(id) || !this.storedCache.get(id)!.enabled),
    ];
    const seenUnmount = new Set<string>();
    for (const id of unmountSequence) {
      if (seenUnmount.has(id) || !this.mounted.has(id)) continue;
      seenUnmount.add(id);
      await this.unmountOne(id);
    }

    // Mount in topological order (providers before consumers)
    const failedNow = new Set<string>();
    for (const id of resolution.mountOrder) {
      const stored = this.storedCache.get(id);
      if (!stored || !stored.enabled) continue;
      const missing = resolution.missingByPlugin[id] ?? [];
      if (missing.length > 0) continue;

      // Skip if a required provider failed earlier in this pass
      const failedDep = stored.manifest.requires.find((req) => {
        const providerId = resolution.resolvedProviders[id]?.[req.capability];
        return providerId && failedNow.has(providerId);
      });
      if (failedDep) {
        const providerId = resolution.resolvedProviders[id][failedDep.capability];
        this.statuses.set(id, {
          status: 'pending',
          missing: [`${failedDep.capability} (provider ${providerId} failed)`],
          resolved: resolution.resolvedProviders[id] ?? {},
          error: `Blocked because provider "${providerId}" failed to load`,
        });
        failedNow.add(id);
        continue;
      }

      if (this.mounted.has(id)) {
        this.statuses.set(id, {
          status: 'active',
          missing: [],
          resolved: resolution.resolvedProviders[id] ?? {},
        });
        continue;
      }

      try {
        await this.mountOne(stored, resolution.resolvedProviders[id] ?? {});
      } catch (err) {
        failedNow.add(id);
        const msg = err instanceof Error ? err.message : String(err);
        this.statuses.set(id, {
          status: 'failed',
          missing: [],
          resolved: resolution.resolvedProviders[id] ?? {},
          error: msg,
        });
        this.appendLog('error', id, `Failed to mount: ${msg}`);
      }
    }

    this.emitEvent('kernel:reconciled', {
      active: this.mounted.size,
      total: this.storedCache.size,
    });
  }

  private async mountOne(
    stored: StoredPlugin,
    resolvedProviders: Record<string, string>,
  ): Promise<void> {
    this.statuses.set(stored.id, {
      status: 'loading',
      missing: [],
      resolved: resolvedProviders,
    });

    const artifacts = await this.compiler.compile(stored.dir, stored.manifest, stored.revision);
    const mountedRecord: MountedPlugin = {
      id: stored.id,
      revision: stored.revision,
      artifacts,
      providedCapabilities: [],
      disposers: [],
    };

    const cleanupRegistered = async () => {
      for (const dispose of [...mountedRecord.disposers].reverse()) {
        try {
          await dispose();
        } catch (err) {
          this.appendLog('warn', stored.id, `Cleanup error: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      mountedRecord.disposers = [];
      const pMap = this.pluginServices.get(stored.id);
      for (const cap of mountedRecord.providedCapabilities) {
        pMap?.delete(cap);
        if (this.services.get(cap)?.pluginId === stored.id) {
          this.services.delete(cap);
        }
      }
      if (pMap && pMap.size === 0) this.pluginServices.delete(stored.id);
      mountedRecord.providedCapabilities = [];
      for (const [routeId, entry] of [...this.routes.entries()]) {
        if (entry.pluginId === stored.id) {
          this.routes.delete(routeId);
        }
      }
    };

    const resolveService = <T = unknown>(capability: string): T | undefined => {
      const boundProvider = resolvedProviders[capability];
      if (boundProvider) {
        const val = this.pluginServices.get(boundProvider)?.get(capability);
        if (val !== undefined) return val as T;
      }
      const winner = this.activeCapWinners[capability]?.pluginId;
      if (winner) {
        const val = this.pluginServices.get(winner)?.get(capability);
        if (val !== undefined) return val as T;
      }
      return this.services.get(capability)?.value as T | undefined;
    };

    const kernel = this;
    const handle: PluginHostHandle = {
      pluginId: stored.id,
      manifest: stored.manifest,
      get config() {
        return kernel.storedCache.get(stored.id)?.config ?? stored.config;
      },
      env: this.env,
      kernel: this,
      log: {
        info: (msg) => this.appendLog('info', stored.id, msg),
        warn: (msg) => this.appendLog('warn', stored.id, msg),
        error: (msg) => this.appendLog('error', stored.id, msg),
      },
      get: <T = unknown>(capability: string): T | undefined => resolveService<T>(capability),
      require: <T = unknown>(capability: string): T => {
        const val = resolveService<T>(capability);
        if (val === undefined) {
          throw new Error(`Plugin "${stored.id}" requires capability "${capability}", which is not active`);
        }
        return val;
      },
      provide: <T = unknown>(capability: string, service: T) => {
        let pMap = this.pluginServices.get(stored.id);
        if (!pMap) {
          pMap = new Map();
          this.pluginServices.set(stored.id, pMap);
        }
        pMap.set(capability, service);
        const winner = this.activeCapWinners[capability]?.pluginId;
        if (!this.services.has(capability) || winner === stored.id) {
          this.services.set(capability, { pluginId: stored.id, value: service });
        }
        mountedRecord.providedCapabilities.push(capability);

        let cordisDispose: (() => Promise<void>) | null = null;
        try {
          if (mountedRecord.fiber?.ctx && (!winner || winner === stored.id)) {
            cordisDispose = mountedRecord.fiber.ctx.provide(capability, service);
          }
        } catch {
          // Safe fallback when Cordis realm already declared the service key
        }

        const dispose = async () => {
          this.pluginServices.get(stored.id)?.delete(capability);
          if (this.services.get(capability)?.pluginId === stored.id) {
            this.services.delete(capability);
            const nextWinner = this.activeCapWinners[capability]?.pluginId;
            if (nextWinner && nextWinner !== stored.id) {
              const nextVal = this.pluginServices.get(nextWinner)?.get(capability);
              if (nextVal !== undefined) {
                this.services.set(capability, { pluginId: nextWinner, value: nextVal });
              }
            }
          }
          if (cordisDispose) {
            await cordisDispose().catch(() => undefined);
          }
        };
        mountedRecord.disposers.push(dispose);
        return dispose;
      },
      route: (method, pattern, handler) => {
        const id = `${stored.id}:${++this.routeCounter}`;
        const normalized = pattern.startsWith('/') ? pattern : `/${pattern}`;
        this.routes.set(id, { id, pluginId: stored.id, method, pattern: normalized, handler });
        const dispose = () => {
          this.routes.delete(id);
        };
        mountedRecord.disposers.push(dispose);
        return dispose;
      },
      setAuthGuard: (guard) => {
        const dispose = this.setAuthGuard(guard);
        mountedRecord.disposers.push(dispose);
        return dispose;
      },
      effect: (cleanup) => {
        mountedRecord.disposers.push(cleanup);
      },
      on: <T = unknown>(event: string, listener: (payload: T) => void) => {
        const dispose = this.onEvent(event, listener as (payload: unknown) => void);
        mountedRecord.disposers.push(dispose);
        return dispose;
      },
      emit: <T = unknown>(event: string, payload: T) => {
        this.emitEvent(event, payload);
      },
      setConfig: async (patch) => {
        await this.registry.setConfig(stored.id, patch);
        await this.refreshStoredCache();
      },
    };

    try {
      let applyFn: ServerPluginModule['apply'] | undefined;
      if (artifacts.serverFilePath) {
        const modUrl = pathToFileURL(artifacts.serverFilePath).href;
        const mod = (await import(modUrl)) as ServerPluginModule;
        if (typeof mod.apply === 'function') {
          applyFn = mod.apply;
        } else if (typeof mod.default === 'function') {
          applyFn = mod.default;
        } else if (mod.default && typeof mod.default.apply === 'function') {
          applyFn = mod.default.apply;
        } else {
          throw new Error(`Plugin "${stored.id}" server module must export apply(ctx, host) or default`);
        }
      }

      const fiber = this.root.use({
        name: stored.id,
        apply: async (ctx: CordisContext) => {
          mountedRecord.fiber = ctx.fiber;
          if (applyFn) {
            const ret = await applyFn(ctx, handle);
            if (typeof ret === 'function') {
              mountedRecord.disposers.push(ret);
            }
          }
          ctx.effect(() => cleanupRegistered);
        },
      });
      mountedRecord.fiber = fiber;
      await fiber;

      this.mounted.set(stored.id, mountedRecord);
      await this.compiler.cleanupPlugin(stored.id, artifacts.serverFilePath);
      this.statuses.set(stored.id, {
        status: 'active',
        missing: [],
        resolved: resolvedProviders,
      });
      this.appendLog('info', stored.id, `Mounted v${stored.manifest.version} (rev ${stored.revision})`);
    } catch (err) {
      await cleanupRegistered();
      if (mountedRecord.fiber) {
        await mountedRecord.fiber.dispose().catch(() => undefined);
      }
      throw err;
    }
  }

  private async unmountOne(id: string): Promise<void> {
    const record = this.mounted.get(id);
    if (!record) return;
    this.mounted.delete(id);
    try {
      if (record.fiber) {
        await record.fiber.dispose();
      }
      for (const dispose of [...record.disposers].reverse()) {
        await Promise.resolve(dispose()).catch(() => undefined);
      }
      record.disposers = [];
      const pMap = this.pluginServices.get(id);
      for (const cap of record.providedCapabilities) {
        pMap?.delete(cap);
        if (this.services.get(cap)?.pluginId === id) {
          this.services.delete(cap);
        }
      }
      if (pMap && pMap.size === 0) this.pluginServices.delete(id);
      for (const [routeId, entry] of [...this.routes.entries()]) {
        if (entry.pluginId === id) this.routes.delete(routeId);
      }
      this.appendLog('info', id, `Unmounted (rev ${record.revision})`);
    } catch (err) {
      this.appendLog('warn', id, `Unmount warning: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private onEvent(event: string, listener: (payload: unknown) => void): () => void {
    const set = this.eventListeners.get(event) ?? new Set();
    set.add(listener);
    this.eventListeners.set(event, set);
    return () => {
      set.delete(listener);
    };
  }

  private emitEvent(event: string, payload: unknown): void {
    for (const listener of this.eventListeners.get(event) ?? []) {
      try {
        listener(payload);
      } catch (err) {
        this.appendLog('warn', 'kernel', `Event listener error for "${event}": ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  setAuthGuard(guard: AuthGuard | null): () => void {
    const prev = this.authGuard;
    this.authGuard = guard;
    return () => {
      if (this.authGuard === guard) {
        this.authGuard = prev;
      }
    };
  }

  getAuthGuard(): AuthGuard | null {
    return this.authGuard;
  }

  getClientAssets(id: string): { clientCode?: string; stylesCode?: string; revision?: number } | null {
    const mounted = this.mounted.get(id);
    if (!mounted) return null;
    return {
      clientCode: mounted.artifacts.clientCode,
      stylesCode: mounted.artifacts.stylesCode,
      revision: mounted.revision,
    };
  }

  matchRoute(
    method: string,
    pathname: string,
  ): { entry: RouteEntry; params: Record<string, string> } | null {
    let best: { entry: RouteEntry; params: Record<string, string>; score: number } | null = null;
    const reqSegs = pathname.split('/').filter(Boolean);

    for (const entry of this.routes.values()) {
      if (entry.method !== 'ALL' && entry.method !== method) continue;
      const patSegs = entry.pattern.split('/').filter(Boolean);
      const hasWildcard = patSegs[patSegs.length - 1] === '*';
      const fixedLen = hasWildcard ? patSegs.length - 1 : patSegs.length;

      if (!hasWildcard && patSegs.length !== reqSegs.length) continue;
      if (hasWildcard && reqSegs.length < fixedLen) continue;

      const params: Record<string, string> = {};
      let matched = true;
      let score = 0;

      for (let i = 0; i < fixedLen; i++) {
        const ps = patSegs[i];
        const rs = reqSegs[i];
        if (ps.startsWith(':')) {
          params[ps.slice(1)] = decodeURIComponent(rs);
          score += 2;
        } else if (ps === rs) {
          score += 10;
        } else {
          matched = false;
          break;
        }
      }
      if (!matched) continue;
      if (hasWildcard) {
        params['*'] = reqSegs.slice(fixedLen).map(decodeURIComponent).join('/');
        score += 1;
      }

      if (!best || score > best.score) {
        best = { entry, params, score };
      }
    }

    return best ? { entry: best.entry, params: best.params } : null;
  }

  dispatchRoute(
    c: HonoContext,
    entry: RouteEntry,
    params: Record<string, string>,
  ): Response | Promise<Response> {
    (c as HonoContext & { lcParams?: Record<string, string> }).lcParams = params;
    return entry.handler(c);
  }

  private toRecord(stored: StoredPlugin): PluginRecord {
    const st = this.statuses.get(stored.id);
    return {
      id: stored.id,
      manifest: stored.manifest,
      enabled: stored.enabled,
      revision: stored.revision,
      source: stored.source,
      config: stored.config,
      status: st?.status ?? (stored.enabled ? 'pending' : 'disabled'),
      error: st?.error,
      missingDependencies: st?.missing ?? [],
      resolvedProviders: st?.resolved ?? {},
      hasServer: stored.hasServer,
      hasClient: stored.hasClient,
      hasStyles: stored.hasStyles,
      installedAt: stored.installedAt,
      updatedAt: stored.updatedAt,
    };
  }

  listPlugins(): PluginRecord[] {
    return [...this.storedCache.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((p) => this.toRecord(p));
  }

  getPlugin(id: string): PluginRecord | undefined {
    const s = this.storedCache.get(id);
    return s ? this.toRecord(s) : undefined;
  }

  async getPluginFiles(id: string): Promise<PluginFiles> {
    assertValidPluginId(id);
    return this.registry.readFiles(id);
  }

  getCapabilities(): CapabilityInfo[] {
    const bindings = this.registry.getBindings();
    const graphInput = [...this.storedCache.values()].map((p) => ({
      id: p.id,
      manifest: p.manifest,
      enabled: p.enabled,
    }));
    const resolution = resolvePluginGraph(graphInput, bindings);
    const caps = new Map<string, CapabilityInfo>();

    for (const p of this.storedCache.values()) {
      const st = this.statuses.get(p.id)?.status ?? (p.enabled ? 'pending' : 'disabled');
      for (const prov of p.manifest.provides) {
        const active = resolution.activeCapabilityProvider[prov.capability];
        const info = caps.get(prov.capability) ?? {
          capability: prov.capability,
          activeProvider: active?.pluginId ?? null,
          activeVersion: active?.version ?? null,
          providers: [],
          consumers: [],
        };
        info.providers.push({
          pluginId: p.id,
          version: prov.version,
          enabled: p.enabled,
          status: st,
          selected: active?.pluginId === p.id,
          description: prov.description,
        });
        caps.set(prov.capability, info);
      }
    }

    for (const p of this.storedCache.values()) {
      for (const req of [...p.manifest.requires, ...p.manifest.optionalRequires]) {
        const info = caps.get(req.capability) ?? {
          capability: req.capability,
          activeProvider: null,
          activeVersion: null,
          providers: [],
          consumers: [],
        };
        if (!info.consumers.includes(p.id)) info.consumers.push(p.id);
        caps.set(req.capability, info);
      }
    }

    return [...caps.values()].sort((a, b) => a.capability.localeCompare(b.capability));
  }

  getDependencyGraph(): DependencyGraph {
    return buildDependencyGraph(
      [...this.storedCache.values()].map((p) => {
        const st = this.statuses.get(p.id);
        return {
          id: p.id,
          manifest: p.manifest,
          enabled: p.enabled,
          status: st?.status,
          error: st?.error,
        };
      }),
      this.registry.getBindings(),
    );
  }

  getBindings(): Record<string, string> {
    return this.registry.getBindings();
  }

  private clearUiTrialTimer(): void {
    if (this.uiTrialTimer) {
      clearTimeout(this.uiTrialTimer);
      this.uiTrialTimer = null;
    }
  }

  private scheduleUiTrialTimer(ttlMs: number): void {
    this.clearUiTrialTimer();
    const timer = setTimeout(() => {
      void this.revertUi('timeout').catch((err) => {
        this.appendLog(
          'error',
          'kernel',
          `UI trial auto-revert failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }, ttlMs);
    timer.unref?.();
    this.uiTrialTimer = timer;
  }

  getUiModules(): UiModuleInfo[] {
    const activeId = this.activeCapWinners['ui.shell']?.pluginId ?? null;
    const out: UiModuleInfo[] = [];
    for (const stored of this.storedCache.values()) {
      const providesUi = stored.manifest.provides.some((c) => c.capability === 'ui.shell');
      if (!providesUi) continue;
      const st = this.statuses.get(stored.id);
      out.push({
        id: stored.id,
        name: stored.manifest.name,
        version: stored.manifest.version,
        description: stored.manifest.description,
        author: stored.manifest.author,
        tags: stored.manifest.tags,
        enabled: stored.enabled,
        status: st?.status ?? (stored.enabled ? 'pending' : 'disabled'),
        active: activeId === stored.id,
        previewing: this.uiTrial?.activePluginId === stored.id,
        error: st?.error,
        clientUrl: stored.hasClient ? `/assets/plugins/${stored.id}/client.mjs?rev=${stored.revision}` : null,
        stylesUrl: stored.hasStyles ? `/assets/plugins/${stored.id}/styles.css?rev=${stored.revision}` : null,
        revision: stored.revision,
      });
    }
    return out.sort((a, b) => a.id.localeCompare(b.id));
  }

  getActiveUiShell(): {
    id: string;
    name: string;
    version: string;
    revision: number;
    clientUrl: string | null;
    stylesUrl: string | null;
  } | null {
    const activeId = this.activeCapWinners['ui.shell']?.pluginId;
    if (!activeId) return null;
    const stored = this.storedCache.get(activeId);
    if (!stored || this.statuses.get(activeId)?.status !== 'active') return null;
    return {
      id: stored.id,
      name: stored.manifest.name,
      version: stored.manifest.version,
      revision: stored.revision,
      clientUrl: stored.hasClient ? `/assets/plugins/${stored.id}/client.mjs?rev=${stored.revision}` : null,
      stylesUrl: stored.hasStyles ? `/assets/plugins/${stored.id}/styles.css?rev=${stored.revision}` : null,
    };
  }

  getUiTrial(): UiTrialState | null {
    return this.uiTrial ? { ...this.uiTrial } : null;
  }

  async previewUi(pluginId: string, ttlSeconds = 15): Promise<UiTrialState> {
    return this.runExclusive(async () => {
      assertValidPluginId(pluginId);
      const target = this.storedCache.get(pluginId);
      if (!target) throw new Error(`UI plugin "${pluginId}" not found`);
      if (!target.manifest.provides.some((c) => c.capability === 'ui.shell')) {
        throw new Error(`Plugin "${pluginId}" does not provide capability "ui.shell"`);
      }
      if (!target.enabled) {
        await this.registry.setEnabled(pluginId, true);
        await this.refreshStoredCache();
      }
      const clampedTtl = Math.max(3, Math.min(120, Math.round(Number(ttlSeconds) || 15)));
      const prevBinding = this.registry.getBindings()['ui.shell'] ?? null;
      const previousPluginId = this.uiTrial ? this.uiTrial.previousPluginId : prevBinding;
      const startedMs = Date.now();
      const trial: UiTrialState = {
        activePluginId: pluginId,
        previousPluginId,
        startedAt: new Date(startedMs).toISOString(),
        expiresAt: new Date(startedMs + clampedTtl * 1000).toISOString(),
        ttlSeconds: clampedTtl,
      };
      await this.registry.setBinding('ui.shell', pluginId);
      await this.registry.setPendingUiRevert(trial);
      await this.reconcileAll(new Set([pluginId, ...(prevBinding ? [prevBinding] : [])]));
      const after = this.getPlugin(pluginId);
      if (!after || after.status !== 'active') {
        await this.registry.setBinding('ui.shell', previousPluginId);
        await this.registry.setPendingUiRevert(null);
        this.uiTrial = null;
        this.clearUiTrialTimer();
        await this.reconcileAll(new Set([pluginId, ...(previousPluginId ? [previousPluginId] : [])]));
        throw new Error(`Failed to activate UI plugin "${pluginId}": ${after?.error ?? 'not active'}`);
      }
      this.uiTrial = trial;
      this.scheduleUiTrialTimer(clampedTtl * 1000);
      this.appendLog(
        'info',
        'kernel',
        `Started ${clampedTtl}s UI preview "${pluginId}" (revert target: "${previousPluginId ?? 'auto'}")`,
      );
      this.emitEvent('kernel:ui-changed', {
        activePluginId: this.getActiveUiShell()?.id ?? null,
        trial: { ...trial },
        action: 'preview',
      });
      return { ...trial };
    });
  }

  async confirmUi(): Promise<{ activePluginId: string | null }> {
    return this.runExclusive(async () => {
      this.clearUiTrialTimer();
      this.uiTrial = null;
      await this.registry.setPendingUiRevert(null);
      const activePluginId = this.getActiveUiShell()?.id ?? null;
      this.appendLog('info', 'kernel', `Confirmed UI shell "${activePluginId ?? 'auto'}"`);
      this.emitEvent('kernel:ui-changed', {
        activePluginId,
        trial: null,
        action: 'confirmed',
      });
      return { activePluginId };
    });
  }

  async revertUi(reason = 'manual'): Promise<{ activePluginId: string | null }> {
    return this.runExclusive(async () => {
      this.clearUiTrialTimer();
      const pending = this.uiTrial ?? this.registry.getPendingUiRevert();
      if (!pending) {
        return { activePluginId: this.getActiveUiShell()?.id ?? null };
      }
      this.uiTrial = null;
      await this.registry.setPendingUiRevert(null);
      await this.registry.setBinding('ui.shell', pending.previousPluginId);
      const force = new Set<string>([pending.activePluginId]);
      if (pending.previousPluginId) force.add(pending.previousPluginId);
      await this.reconcileAll(force);
      const activePluginId = this.getActiveUiShell()?.id ?? null;
      this.appendLog(
        'info',
        'kernel',
        `Reverted UI shell from "${pending.activePluginId}" to "${activePluginId ?? 'auto'}" (${reason})`,
      );
      this.emitEvent('kernel:ui-changed', {
        activePluginId,
        trial: null,
        action: 'reverted',
        reason,
      });
      return { activePluginId };
    });
  }

  async setBinding(capability: string, pluginId: string | null): Promise<void> {
    await this.runExclusive(async () => {
      const prev = this.registry.getBindings()[capability];
      await this.registry.setBinding(capability, pluginId);
      if (capability === 'ui.shell' && (this.uiTrial || this.registry.getPendingUiRevert())) {
        this.clearUiTrialTimer();
        this.uiTrial = null;
        await this.registry.setPendingUiRevert(null);
      }
      const force = new Set<string>();
      if (prev) force.add(prev);
      if (pluginId) force.add(pluginId);
      await this.reconcileAll(force);
      if (capability === 'ui.shell') {
        this.emitEvent('kernel:ui-changed', {
          activePluginId: this.getActiveUiShell()?.id ?? null,
          trial: null,
          action: 'bound',
        });
      }
    });
  }

  async createPlugin(input: {
    manifest: unknown;
    server?: string;
    client?: string;
    clientStyles?: string;
    extra?: Record<string, string>;
    enabled?: boolean;
    source?: 'stdlib' | 'marketplace' | 'custom';
    config?: Record<string, unknown>;
  }): Promise<PluginRecord> {
    return this.runExclusive(async () => {
      const manifest = parseManifest(input.manifest);
      const enabled = input.enabled ?? true;
      await this.registry.writePlugin({
        manifest,
        server: input.server,
        client: input.client,
        clientStyles: input.clientStyles,
        extra: input.extra,
        enabled,
        source: input.source ?? 'custom',
        config: input.config,
        existing: false,
      });
      await this.refreshStoredCache();

      if (enabled) {
        const stored = this.storedCache.get(manifest.id)!;
        // Pre-compile to return immediate syntax errors cleanly
        try {
          await this.compiler.compile(stored.dir, stored.manifest, stored.revision);
        } catch (err) {
          await this.registry.setEnabled(manifest.id, false);
          await this.refreshStoredCache();
          const msg = err instanceof Error ? err.message : String(err);
          this.statuses.set(manifest.id, {
            status: 'failed',
            missing: [],
            resolved: {},
            error: msg,
          });
          throw new Error(`Plugin "${manifest.id}" saved as disabled — compile error: ${msg}`);
        }
      }

      await this.reconcileAll(new Set([manifest.id]));
      const rec = this.getPlugin(manifest.id);
      if (!rec) throw new Error(`Plugin "${manifest.id}" missing after create`);
      return rec;
    });
  }

  async updatePlugin(
    id: string,
    input: {
      manifest?: unknown;
      server?: string;
      client?: string;
      clientStyles?: string;
      extra?: Record<string, string>;
      config?: Record<string, unknown>;
      enabled?: boolean;
    },
  ): Promise<PluginRecord> {
    return this.runExclusive(async () => {
      assertValidPluginId(id);
      const prevMeta = this.registry.getMeta(id);
      if (!prevMeta) throw new Error(`Plugin "${id}" not found`);
      const prevFiles = await this.registry.readFiles(id);

      const nextManifest = input.manifest
        ? parseManifest({ ...(input.manifest as Record<string, unknown>), id })
        : prevFiles.manifest;

      if (input.server !== undefined && !nextManifest.server) {
        nextManifest.server = 'server.ts';
      }
      if (input.client !== undefined && !nextManifest.client) {
        nextManifest.client = 'client.ts';
      }
      if (input.clientStyles !== undefined && !nextManifest.clientStyles) {
        nextManifest.clientStyles = 'styles.css';
      }

      const nextEnabled = input.enabled ?? prevMeta.enabled;
      const nextStored = await this.registry.writePlugin({
        manifest: nextManifest,
        server: input.server,
        client: input.client,
        clientStyles: input.clientStyles,
        extra: input.extra,
        enabled: nextEnabled,
        source: prevMeta.source,
        config: input.config,
        existing: true,
      });

      // Pre-compile before tearing down the currently active plugin
      if (nextEnabled) {
        try {
          await this.compiler.compile(nextStored.dir, nextStored.manifest, nextStored.revision);
        } catch (err) {
          await this.registry.restoreSnapshot(id, { files: prevFiles, meta: prevMeta });
          await this.refreshStoredCache();
          const msg = err instanceof Error ? err.message : String(err);
          throw new Error(`Update rolled back — compile error in "${id}": ${msg}`);
        }
      }

      await this.refreshStoredCache();
      await this.reconcileAll(new Set([id]));

      const after = this.getPlugin(id);
      if (nextEnabled && after?.status === 'failed') {
        const failMsg = after.error ?? 'Unknown runtime error';
        await this.registry.restoreSnapshot(id, { files: prevFiles, meta: prevMeta });
        await this.refreshStoredCache();
        await this.reconcileAll(new Set([id]));
        throw new Error(`Update rolled back — runtime error in "${id}": ${failMsg}`);
      }

      if (!after) throw new Error(`Plugin "${id}" missing after update`);
      return after;
    });
  }

  async deletePlugin(id: string): Promise<void> {
    await this.runExclusive(async () => {
      assertValidPluginId(id);
      const existing = this.storedCache.get(id);
      if (!existing) throw new Error(`Plugin "${id}" not found`);
      await this.unmountOne(id);
      await this.registry.remove(id);
      await this.compiler.cleanupPlugin(id);
      this.statuses.delete(id);
      await this.refreshStoredCache();
      await this.reconcileAll();
      this.appendLog('info', id, 'Deleted plugin');
    });
  }

  async enablePlugin(id: string): Promise<PluginRecord> {
    return this.runExclusive(async () => {
      assertValidPluginId(id);
      await this.registry.setEnabled(id, true);
      await this.refreshStoredCache();
      await this.reconcileAll(new Set([id]));
      const rec = this.getPlugin(id);
      if (!rec) throw new Error(`Plugin "${id}" not found`);
      return rec;
    });
  }

  async disablePlugin(id: string): Promise<PluginRecord> {
    return this.runExclusive(async () => {
      assertValidPluginId(id);
      if (this.uiTrial?.activePluginId === id) {
        this.clearUiTrialTimer();
        const prev = this.uiTrial.previousPluginId;
        this.uiTrial = null;
        await this.registry.setPendingUiRevert(null);
        await this.registry.setBinding('ui.shell', prev);
        this.emitEvent('kernel:ui-changed', {
          activePluginId: prev,
          trial: null,
          action: 'reverted',
          reason: 'disabled',
        });
      }
      await this.registry.setEnabled(id, false);
      await this.refreshStoredCache();
      await this.reconcileAll(new Set([id]));
      const rec = this.getPlugin(id);
      if (!rec) throw new Error(`Plugin "${id}" not found`);
      return rec;
    });
  }

  async reloadPlugin(id: string): Promise<PluginRecord> {
    return this.runExclusive(async () => {
      assertValidPluginId(id);
      await this.registry.bumpRevision(id);
      await this.refreshStoredCache();
      await this.reconcileAll(new Set([id]));
      const rec = this.getPlugin(id);
      if (!rec) throw new Error(`Plugin "${id}" not found`);
      return rec;
    });
  }

  async listMarketplace(): Promise<MarketplaceCatalogEntry[]> {
    return this.registry.readMarketplaceCatalog();
  }

  async installFromMarketplace(id: string): Promise<PluginRecord> {
    const catalog = await this.registry.readMarketplaceCatalog();
    const entry = catalog.find((c) => c.id === id);
    if (!entry) throw new Error(`Marketplace entry "${id}" not found`);
    if (this.storedCache.has(id)) {
      return this.enablePlugin(id);
    }
    return this.createPlugin({
      manifest: entry.bundle.manifest,
      server: entry.bundle.server,
      client: entry.bundle.client,
      clientStyles: entry.bundle.clientStyles,
      extra: entry.bundle.extra,
      enabled: true,
      source: 'marketplace',
    });
  }

  async installFromUrl(url: string, options: InstallUrlOptions = {}): Promise<PluginRecord> {
    const resolved = resolvePluginSourceUrl(url, options);
    for (const warning of resolved.warnings) {
      this.logEvent({
        level: 'warn',
        pluginId: 'kernel',
        source: 'server',
        message: `Plugin install warning (${resolved.rawInput}): ${warning}`,
      });
    }
    this.logEvent({
      level: 'info',
      pluginId: 'kernel',
      source: 'server',
      message: `Fetching plugin bundle from ${resolved.fetchUrl}${resolved.ref ? ` (ref=${resolved.ref}, kind=${resolved.refKind})` : ''}`,
    });
    const res = await fetch(resolved.fetchUrl);
    if (!res.ok) {
      throw new Error(`Failed to fetch plugin bundle (${res.status} ${res.statusText}) from ${resolved.fetchUrl}`);
    }
    const rawText = await res.text();
    const actualSha256 = verifyBundleSha256(rawText, resolved.expectedSha256);
    const bundle = JSON.parse(rawText) as {
      manifest: unknown;
      server?: string;
      client?: string;
      clientStyles?: string;
      extra?: Record<string, string>;
    };
    const manifest = parseManifest(bundle.manifest);
    this.logEvent({
      level: 'info',
      pluginId: manifest.id,
      source: 'server',
      message: `Verified plugin bundle ${manifest.id}@${manifest.version} (sha256=${actualSha256.slice(0, 12)}..., source=${resolved.kind})`,
    });
    if (this.storedCache.has(manifest.id)) {
      return this.updatePlugin(manifest.id, {
        manifest,
        server: bundle.server,
        client: bundle.client,
        clientStyles: bundle.clientStyles,
        extra: bundle.extra,
        enabled: true,
      });
    }
    return this.createPlugin({
      manifest,
      server: bundle.server,
      client: bundle.client,
      clientStyles: bundle.clientStyles,
      extra: bundle.extra,
      enabled: true,
      source: resolved.kind === 'github' ? 'custom' : 'marketplace',
    });
  }

  getLogs(
    limit = 100,
    filter?: { level?: string; pluginId?: string; source?: string; q?: string },
  ): KernelLogEntry[] {
    let entries = this.logs;
    if (filter) {
      const q = filter.q?.trim().toLowerCase();
      entries = entries.filter((e) => {
        if (filter.level && e.level !== filter.level) return false;
        if (filter.pluginId && e.pluginId !== filter.pluginId) return false;
        if (filter.source && (e.source ?? 'server') !== filter.source) return false;
        if (
          q &&
          !e.message.toLowerCase().includes(q) &&
          !e.pluginId.toLowerCase().includes(q) &&
          !(e.requestId ?? '').toLowerCase().includes(q) &&
          !(e.url ?? '').toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      });
    }
    return entries.slice(-Math.max(1, Math.min(1000, limit)));
  }
}

function sameRecord(a: Record<string, string>, b: Record<string, string>): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}
