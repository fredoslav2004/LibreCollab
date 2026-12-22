import type { Context as CordisContext } from 'cordis';
import type { Context as HonoContext } from 'hono';

export type CapabilityRef = {
  capability: string;
  version: string;
  description?: string;
};

export type CapabilityRequirement = {
  capability: string;
  range: string;
};

export type PluginCategory =
  | 'storage'
  | 'protocol'
  | 'app'
  | 'renderer'
  | 'ui'
  | 'ai'
  | 'admin'
  | 'custom';

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  category: PluginCategory;
  author?: string;
  license?: string;
  provides: CapabilityRef[];
  requires: CapabilityRequirement[];
  optionalRequires: CapabilityRequirement[];
  server?: string;
  client?: string;
  clientStyles?: string;
  configSchema?: Record<string, unknown>;
  defaultConfig?: Record<string, unknown>;
  tags?: string[];
  system?: boolean;
  /** Marks a bundled plugin as part of the official LibreCollab core distribution. */
  core?: boolean;
  /** Controls whether a bundled plugin starts enabled on a brand-new instance (unless ENABLE_ALL_STDLIB=true). */
  defaultEnabled?: boolean;
}

export type PluginStatus =
  | 'disabled'
  | 'pending'
  | 'loading'
  | 'active'
  | 'failed';

export interface PluginFiles {
  manifest: PluginManifest;
  server?: string;
  client?: string;
  clientStyles?: string;
  extra?: Record<string, string>;
}

export interface PluginRecord {
  id: string;
  manifest: PluginManifest;
  enabled: boolean;
  revision: number;
  source: 'stdlib' | 'marketplace' | 'custom';
  config: Record<string, unknown>;
  status: PluginStatus;
  error?: string;
  missingDependencies: string[];
  resolvedProviders: Record<string, string>;
  hasServer: boolean;
  hasClient: boolean;
  hasStyles: boolean;
  installedAt: string;
  updatedAt: string;
}

export interface UiTrialState {
  activePluginId: string;
  previousPluginId: string | null;
  startedAt: string;
  expiresAt: string;
  ttlSeconds: number;
}

export interface UiModuleInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  author?: string;
  tags?: string[];
  enabled: boolean;
  status: PluginStatus;
  active: boolean;
  previewing: boolean;
  error?: string;
  clientUrl: string | null;
  stylesUrl: string | null;
  revision: number;
}

export interface KernelSetupState {
  completed: boolean;
  preset?: string;
  setupPluginId?: string | null;
  completedAt?: string;
}

export interface KernelStateFile {
  version: 1;
  bindings: Record<string, string>; // capability -> preferred pluginId
  pendingUiRevert?: UiTrialState;
  setup?: KernelSetupState;
  plugins: Record<
    string,
    {
      enabled: boolean;
      revision: number;
      source: 'stdlib' | 'marketplace' | 'custom';
      config: Record<string, unknown>;
      installedAt: string;
      updatedAt: string;
    }
  >;
}

export interface RouteEntry {
  id: string;
  pluginId: string;
  method: string;
  pattern: string;
  handler: (c: HonoContext) => Response | Promise<Response>;
}

export interface AuthPrincipal {
  userId: string;
  email: string;
  name: string;
  roles: string[];
  permissions: string[];
  tokenId?: string;
  authType: 'session' | 'bearer';
}

export interface AuthGuard {
  authenticate: (request: Request) => Promise<AuthPrincipal | null>;
  hasPermission: (principal: AuthPrincipal | null, permission: string) => boolean;
  isSetupNeeded?: () => Promise<boolean>;
}

export interface KernelLogEntry {
  ts: string;
  level: 'info' | 'warn' | 'error';
  pluginId: string;
  message: string;
  source?: 'server' | 'http' | 'client';
  requestId?: string;
  stack?: string;
  method?: string;
  url?: string;
  status?: number;
  durationMs?: number;
  meta?: Record<string, unknown>;
}

export interface InstallUrlOptions {
  ref?: string;
  path?: string;
  expectedSha256?: string;
  allowUnpinned?: boolean;
}

export interface PluginLogger {
  info: (msg: string) => void;
  warn: (msg: string) => void;
  error: (msg: string) => void;
}

export interface KernelApi {
  readonly dataDir: string;
  readonly publicUrl: string;
  readonly startedAt: string;
  listPlugins(): PluginRecord[];
  getPlugin(id: string): PluginRecord | undefined;
  getPluginFiles(id: string): Promise<PluginFiles>;
  getCapabilities(): CapabilityInfo[];
  getDependencyGraph(): DependencyGraph;
  getBindings(): Record<string, string>;
  setBinding(capability: string, pluginId: string | null): Promise<void>;
  getUiModules(): UiModuleInfo[];
  getUiTrial(): UiTrialState | null;
  previewUi(pluginId: string, ttlSeconds?: number): Promise<UiTrialState>;
  confirmUi(): Promise<{ activePluginId: string | null }>;
  revertUi(reason?: string): Promise<{ activePluginId: string | null }>;
  createPlugin(input: {
    manifest: unknown;
    server?: string;
    client?: string;
    clientStyles?: string;
    extra?: Record<string, string>;
    enabled?: boolean;
    source?: 'stdlib' | 'marketplace' | 'custom';
    config?: Record<string, unknown>;
  }): Promise<PluginRecord>;
  updatePlugin(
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
  ): Promise<PluginRecord>;
  deletePlugin(id: string): Promise<void>;
  enablePlugin(id: string): Promise<PluginRecord>;
  disablePlugin(id: string): Promise<PluginRecord>;
  reloadPlugin(id: string): Promise<PluginRecord>;
  listMarketplace(): Promise<MarketplaceCatalogEntry[]>;
  installFromMarketplace(id: string): Promise<PluginRecord>;
  installFromUrl(url: string, options?: InstallUrlOptions): Promise<PluginRecord>;
  getLogs(limit?: number): KernelLogEntry[];
  logEvent(entry: Omit<KernelLogEntry, 'ts'>): void;
  setAuthGuard(guard: AuthGuard | null): () => void;
  getAuthGuard(): AuthGuard | null;
  env: Record<string, string | undefined>;
}

export interface CapabilityInfo {
  capability: string;
  activeProvider: string | null;
  activeVersion: string | null;
  providers: Array<{
    pluginId: string;
    version: string;
    enabled: boolean;
    status: PluginStatus;
    selected: boolean;
    description?: string;
  }>;
  consumers: string[];
}

export interface DependencyGraph {
  nodes: Array<{
    id: string;
    name: string;
    version: string;
    category: PluginCategory;
    enabled: boolean;
    status: PluginStatus;
    provides: string[];
    error?: string;
  }>;
  edges: Array<{
    from: string; // consumer pluginId
    to: string; // provider pluginId
    capability: string;
    range: string;
    optional: boolean;
  }>;
  missing: Array<{
    pluginId: string;
    capability: string;
    range: string;
  }>;
}

export interface MarketplaceCatalogEntry {
  id: string;
  name: string;
  version: string;
  description: string;
  category: PluginCategory;
  author?: string;
  license?: string;
  tags?: string[];
  provides: CapabilityRef[];
  requires: CapabilityRequirement[];
  optionalRequires?: CapabilityRequirement[];
  installed: boolean;
  enabled: boolean;
  bundle: {
    manifest: Record<string, unknown>;
    server?: string;
    client?: string;
    clientStyles?: string;
    extra?: Record<string, string>;
  };
}

export interface PluginHostHandle {
  readonly pluginId: string;
  readonly manifest: PluginManifest;
  readonly config: Record<string, unknown>;
  readonly env: Record<string, string | undefined>;
  readonly kernel: KernelApi;
  readonly log: PluginLogger;
  get<T = unknown>(capability: string): T | undefined;
  require<T = unknown>(capability: string): T;
  provide<T = unknown>(capability: string, service: T): () => Promise<void>;
  route(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'ALL',
    pattern: string,
    handler: (c: HonoContext) => Response | Promise<Response>,
  ): () => void;
  setAuthGuard(guard: AuthGuard): () => void;
  effect(cleanup: () => void | Promise<void>): void;
  on<T = unknown>(event: string, listener: (payload: T) => void): () => void;
  emit<T = unknown>(event: string, payload: T): void;
  setConfig(patch: Record<string, unknown>): Promise<void>;
}

export interface ServerPluginModule {
  apply?: (ctx: CordisContext, host: PluginHostHandle) => void | (() => void | Promise<void>) | Promise<void | (() => void | Promise<void>)>;
  default?:
    | ((ctx: CordisContext, host: PluginHostHandle) => void | (() => void | Promise<void>) | Promise<void | (() => void | Promise<void>)>)
    | {
        apply: (ctx: CordisContext, host: PluginHostHandle) => void | (() => void | Promise<void>) | Promise<void | (() => void | Promise<void>)>;
      };
}
