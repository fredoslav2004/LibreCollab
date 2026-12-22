import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { LibreCollabKernel } from '../../src/kernel/host.js';
import { createKernelHttpApp } from '../../src/kernel/http.js';

const PORT = Number(process.env.VISUAL_PORT || 4173);
const PUBLIC_URL = `http://127.0.0.1:${PORT}`;
const repoRoot = path.resolve(import.meta.dirname, '..', '..');

async function readPluginDir(dirName: string) {
  const dir = path.join(repoRoot, 'plugins', dirName);
  const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
  const server = manifest.server ? await fs.readFile(path.join(dir, manifest.server), 'utf8') : undefined;
  const client = manifest.client ? await fs.readFile(path.join(dir, manifest.client), 'utf8') : undefined;
  const clientStyles = manifest.clientStyles
    ? await fs.readFile(path.join(dir, manifest.clientStyles), 'utf8')
    : undefined;
  return { manifest, server, client, clientStyles };
}

const DEFAULT_ROLES = [
  { id: 'owner', name: 'Owner', description: 'Full control over kernel, plugins, users, roles, MCP, and content', permissions: ['*'], system: true },
  { id: 'admin', name: 'Admin', description: 'Manage plugins, users, roles, MCP access, and workspace content', permissions: ['plugins.*', 'content.*', 'users.manage', 'roles.manage', 'tokens.manage', 'mcp.access'], system: true },
  { id: 'ai-agent', name: 'AI Collaborator', description: 'Connect via MCP, collaborate on content, and author/update plugins', permissions: ['plugins.read', 'plugins.write', 'content.*', 'mcp.access'], system: true },
  { id: 'editor', name: 'Editor', description: 'Read, create, and edit workspace content and inspect plugins', permissions: ['content.read', 'content.write', 'plugins.read', 'mcp.access'], system: true },
  { id: 'viewer', name: 'Viewer', description: 'Read-only access to workspace content', permissions: ['content.read'], system: true },
];

const SEED_CONTENT = [
  {
    id: 'item-welcome',
    space: 'general',
    slug: 'welcome',
    title: 'Welcome to LibreCollab',
    mediaType: 'text/markdown',
    version: 2,
    createdBy: 'system',
    updatedBy: 'owner@librecollab.test',
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-22T12:00:00.000Z',
    bodyText: [
      '# Welcome to LibreCollab',
      '',
      'This instance runs a **pure capability kernel** powered by Cordis. Every feature—storage adapters, identity, RBAC roles, this content store, renderers, pages, and MCP—is a hot-swappable plugin.',
      '',
      '> Zero container rebuilds for custom formats, MCP tools, or UI modules.',
      '',
      '## Architecture',
      '',
      '```mermaid',
      'flowchart LR',
      '  K["LibreCollab Kernel (Cordis)"] --> PG["storage.postgres"]',
      '  K --> RD["storage.redis"]',
      '  PG --> ID["protocol.identity"]',
      '  PG --> CT["protocol.content"]',
      '  RD --> EV["protocol.events"]',
      '  ID --> MCP["protocol.mcp (/mcp)"]',
      '  CT --> PGUI["plugin-pages"]',
      '  R["protocol.renderer"] --> PGUI',
      '  R --> MD["renderer-markdown"]',
      '  R --> MM["renderer-mermaid"]',
      '  R --> PU["renderer-plantuml"]',
      '```',
      '',
      '| Layer | Capability | Plugin |',
      '| --- | --- | --- |',
      '| Storage | `storage.postgres` | `storage-postgres` |',
      '| Protocol | `protocol.content` | `protocol-content` |',
      '| AI | `protocol.mcp` | `protocol-mcp` |',
      '',
      'Try editing this page, creating a `text/vnd.mermaid`, `text/vnd.plantuml`, or `application/json` item, or connecting an AI agent over `/mcp`.',
    ].join('\n'),
  },
  {
    id: 'item-adr-0001',
    space: 'architecture',
    slug: 'adr-0001-pure-capability-kernel',
    title: 'ADR-0001: Pure Capability Kernel',
    mediaType: 'application/vnd.librecollab.adr+json',
    version: 1,
    createdBy: 'owner@librecollab.test',
    updatedBy: 'owner@librecollab.test',
    createdAt: '2026-12-21T09:00:00.000Z',
    updatedAt: '2026-12-22T11:30:00.000Z',
    bodyText: JSON.stringify(
      {
        status: 'accepted',
        context: 'Need zero-rebuild extensibility for human and AI collaboration across arbitrary document formats.',
        decision: 'Use a Cordis capability kernel with on-the-fly esbuild compilation and Streamable HTTP MCP.',
        consequences: [
          'Plugins hot-reload with automatic rollback on compile or runtime failure',
          'Backing PostgreSQL and Redis adapters remain swappable capabilities',
        ],
      },
      null,
      2,
    ),
  },
  {
    id: 'item-adr-0002',
    space: 'architecture',
    slug: 'adr-0002-sse-events',
    title: 'ADR-0002: Realtime SSE Events',
    mediaType: 'application/vnd.librecollab.adr+json',
    version: 1,
    createdBy: 'owner@librecollab.test',
    updatedBy: 'owner@librecollab.test',
    createdAt: '2026-12-21T14:00:00.000Z',
    updatedAt: '2026-12-22T10:15:00.000Z',
    bodyText: JSON.stringify(
      {
        status: 'proposed',
        context: 'Browsers need live updates when AI agents edit documents or hot-reload plugins.',
        decision: 'Stream topic events over Server-Sent Events (/api/events/stream) backed by Redis pub/sub.',
        consequences: 'Disconnect EventSource on sign-out to prevent 401 reconnect loops.',
      },
      null,
      2,
    ),
  },
  {
    id: 'item-mermaid',
    space: 'diagrams',
    slug: 'plugin-lifecycle',
    title: 'Plugin Lifecycle Sequence',
    mediaType: 'text/vnd.mermaid',
    version: 1,
    createdBy: 'editor@librecollab.test',
    updatedBy: 'editor@librecollab.test',
    createdAt: '2026-12-21T15:00:00.000Z',
    updatedAt: '2026-12-22T09:00:00.000Z',
    bodyText: [
      'sequenceDiagram',
      '  participant Agent as AI Agent (MCP)',
      '  participant Kernel as LibreCollab Kernel',
      '  participant Browser as Browser Shell',
      '  Agent->>Kernel: plugin_update(id, source)',
      '  Kernel->>Kernel: esbuild compile + mount',
      '  Kernel-->>Browser: SSE kernel:reconciled',
      '  Browser->>Kernel: reloadShellPlugins()',
    ].join('\n'),
  },
  {
    id: 'item-mermaid-err',
    space: 'diagrams',
    slug: 'broken-mermaid',
    title: 'Broken Mermaid Syntax',
    mediaType: 'text/vnd.mermaid',
    version: 1,
    createdBy: 'editor@librecollab.test',
    updatedBy: 'editor@librecollab.test',
    createdAt: '2026-12-21T16:00:00.000Z',
    updatedAt: '2026-12-22T08:00:00.000Z',
    bodyText: 'flowchart INVALID\n  A -->>> <img src=x onerror=alert(1)>',
  },
  {
    id: 'item-plantuml',
    space: 'diagrams',
    slug: 'deploy-flow',
    title: 'Deployment Flow (PlantUML)',
    mediaType: 'text/vnd.plantuml',
    version: 1,
    createdBy: 'owner@librecollab.test',
    updatedBy: 'owner@librecollab.test',
    createdAt: '2026-12-21T17:00:00.000Z',
    updatedAt: '2026-12-22T07:00:00.000Z',
    bodyText: '@startuml\nactor User\nparticipant "Traefik" as T\nparticipant "LibreCollab" as LC\nUser -> T: HTTPS\nT -> LC: HTTP :3000\n@enduml',
  },
  {
    id: 'item-json',
    space: 'data',
    slug: 'kernel-config',
    title: 'Kernel Config JSON',
    mediaType: 'application/json',
    version: 1,
    createdBy: 'owner@librecollab.test',
    updatedBy: 'owner@librecollab.test',
    createdAt: '2026-12-21T18:00:00.000Z',
    updatedAt: '2026-12-22T06:00:00.000Z',
    bodyText: JSON.stringify({ kernel: 'librecollab', version: '0.1.0', features: { hotReload: true, mcp: true, rollback: true } }, null, 2),
  },
  {
    id: 'item-json-err',
    space: 'data',
    slug: 'invalid-json',
    title: 'Invalid JSON Sample',
    mediaType: 'application/json',
    version: 1,
    createdBy: 'owner@librecollab.test',
    updatedBy: 'owner@librecollab.test',
    createdAt: '2026-12-21T19:00:00.000Z',
    updatedAt: '2026-12-22T05:00:00.000Z',
    bodyText: '{ "broken": true, }',
  },
  {
    id: 'item-board',
    space: 'planning',
    slug: 'ui-hardening-board',
    title: 'UI Hardening Board',
    mediaType: 'application/vnd.librecollab.board+json',
    version: 1,
    createdBy: 'owner@librecollab.test',
    updatedBy: 'owner@librecollab.test',
    createdAt: '2026-12-21T20:00:00.000Z',
    updatedAt: '2026-12-22T04:00:00.000Z',
    bodyText: JSON.stringify(
      {
        columns: [
          { name: 'Todo', cards: ['Add CI visual check', 'Expand keyboard traps'] },
          { name: 'Doing', cards: ['Audit dark mode contrast'] },
          { name: 'Done', cards: ['Fix [hidden] CSS rule', 'Close SSE on sign-out'] },
        ],
      },
      null,
      2,
    ),
  },
];

async function start() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lc-visual-'));
  const emptyStdlib = path.join(tmp, 'stdlib');
  const compiledDir = path.join(repoRoot, '.lc-compiled-visual');
  await fs.rm(compiledDir, { recursive: true, force: true }).catch(() => undefined);
  await fs.mkdir(emptyStdlib, { recursive: true });

  const kernel = new LibreCollabKernel({
    dataDir: path.join(tmp, 'data'),
    stdlibDir: emptyStdlib,
    marketplacePath: path.join(repoRoot, 'marketplace', 'catalog.json'),
    compiledDir,
    publicUrl: PUBLIC_URL,
  });

  await kernel.start();

  // Shared in-memory state exposed on globalThis so plugin server code & reset endpoint share it
  const state = {
    setupNeeded: false,
    users: new Map<string, any>(),
    sessions: new Map<string, string>(),
    tokens: new Map<string, any>(),
    roles: new Map<string, any>(),
    assignments: new Map<string, string[]>(),
    spaces: new Map<string, any>(),
    items: new Map<string, any>(),
    revisions: new Map<string, any[]>(),
    links: [] as any[],
    sseClients: new Set<(ev: string, data: unknown) => void>(),
  };

  function seedState() {
    state.setupNeeded = false;
    state.users.clear();
    state.sessions.clear();
    state.tokens.clear();
    state.roles.clear();
    state.assignments.clear();
    state.spaces.clear();
    state.items.clear();
    state.revisions.clear();
    state.links = [];

    state.spaces.set('experimenting', {
      id: 'experimenting',
      name: 'Experimenting',
      description: 'Sandbox workspace for demos, prototypes, and experiments.',
      isDefault: true,
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-20T08:00:00.000Z',
    });
    state.spaces.set('real', {
      id: 'real',
      name: 'Real',
      description: 'Production workspace.',
      isDefault: false,
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-20T08:00:00.000Z',
    });

    state.users.set('u-owner', { id: 'u-owner', email: 'owner@librecollab.test', name: 'Alex Owner', password: 'Password123!', isOwner: true, createdAt: '2026-12-20T09:00:00.000Z' });
    state.users.set('u-editor', { id: 'u-editor', email: 'editor@librecollab.test', name: 'Sam Editor', password: 'Password123!', isOwner: false, createdAt: '2026-12-20T10:00:00.000Z' });
    state.users.set('u-viewer', { id: 'u-viewer', email: 'viewer@librecollab.test', name: 'Pat Viewer', password: 'Password123!', isOwner: false, createdAt: '2026-12-20T11:00:00.000Z' });

    for (const r of DEFAULT_ROLES) state.roles.set(r.id, { ...r, createdAt: '2026-12-20T08:00:00.000Z' });
    state.assignments.set('u-owner', ['owner']);
    state.assignments.set('u-editor', ['editor']);
    state.assignments.set('u-viewer', ['viewer']);

    state.tokens.set('tok-1', {
      id: 'tok-1',
      userId: 'u-owner',
      email: 'owner@librecollab.test',
      name: 'Bootstrap MCP/Admin Token',
      prefix: 'lcp_visual',
      secret: 'lcp_visual_test_token_12345',
      scopes: ['*'],
      lastUsedAt: '2026-12-22T12:15:00.000Z',
      createdAt: '2026-12-20T12:00:00.000Z',
    });

    for (const item of SEED_CONTENT) {
      state.items.set(item.id, { ...item, workspaceId: 'experimenting', blobId: null, metadata: {} });
      state.revisions.set(item.id, [
        ...(item.version > 1
          ? [
              {
                id: `${item.id}-rev-1`,
                itemId: item.id,
                version: 1,
                title: item.title,
                mediaType: item.mediaType,
                bodyText: '# Welcome to LibreCollab\n\nInitial seed revision before adding architecture diagram.',
                blobId: null,
                metadata: {},
                author: 'system',
                note: 'Initial seed',
                createdAt: item.createdAt,
              },
            ]
          : []),
        {
          id: `${item.id}-rev-${item.version}`,
          itemId: item.id,
          version: item.version,
          title: item.title,
          mediaType: item.mediaType,
          bodyText: item.bodyText,
          blobId: null,
          metadata: {},
          author: item.updatedBy,
          note: item.version > 1 ? 'Added architecture diagram & capability table' : 'Created',
          createdAt: item.updatedAt,
        },
      ]);
    }

    state.links.push({
      id: 'link-1',
      source_id: 'item-adr-0001',
      target_id: 'item-welcome',
      relation_type: 'documents',
      source_title: 'ADR-0001: Pure Capability Kernel',
      target_title: 'Welcome to LibreCollab',
    });
  }

  seedState();
  (globalThis as any).__lcVisualState = state;

  // In-memory storage.postgres / storage.redis / storage.blob stubs so dependency graph matches prod
  await kernel.createPlugin({
    manifest: {
      id: 'storage-postgres',
      name: 'PostgreSQL Storage',
      version: '1.0.0',
      description: 'In-memory mock PostgreSQL adapter for visual testing',
      category: 'storage',
      system: true,
      provides: [{ capability: 'storage.postgres', version: '1.0.0' }],
      requires: [],
      optionalRequires: [],
      server: 'server.ts',
    },
    server: `export function apply(_ctx, host) { host.provide('storage.postgres', { query: async () => ({ rows: [], rowCount: 0 }), migrate: async () => {} }); }`,
  });

  await kernel.createPlugin({
    manifest: {
      id: 'storage-redis',
      name: 'Redis Cache & Pub/Sub',
      version: '1.0.0',
      description: 'In-memory mock Redis adapter for visual testing',
      category: 'storage',
      system: true,
      provides: [{ capability: 'storage.redis', version: '1.0.0' }],
      requires: [],
      optionalRequires: [],
      server: 'server.ts',
    },
    server: `export function apply(_ctx, host) { host.provide('storage.redis', { publish: async () => {}, subscribe: async () => async () => {} }); }`,
  });

  await kernel.createPlugin({
    manifest: {
      id: 'storage-blob',
      name: 'PostgreSQL Blob Store',
      version: '1.0.0',
      description: 'In-memory mock blob store for visual testing',
      category: 'storage',
      provides: [{ capability: 'storage.blob', version: '1.0.0' }],
      requires: [{ capability: 'storage.postgres', range: '^1.0.0' }],
      optionalRequires: [],
      server: 'server.ts',
    },
    server: `export function apply(_ctx, host) { host.provide('storage.blob', {}); }`,
  });

  await kernel.createPlugin({
    manifest: {
      id: 'protocol-identity',
      name: 'Identity & Tokens',
      version: '1.0.0',
      description: 'In-memory identity & token service for visual testing',
      category: 'protocol',
      provides: [{ capability: 'protocol.identity', version: '1.0.0' }],
      requires: [{ capability: 'storage.postgres', range: '^1.0.0' }],
      optionalRequires: [],
      server: 'server.ts',
    },
    server: `
      import crypto from 'node:crypto';
      const COOKIE = 'lc_session';
      function readCookie(req, name) {
        const h = req.headers.get('cookie');
        if (!h) return null;
        for (const p of h.split(';')) {
          const [k, ...v] = p.trim().split('=');
          if (k === name) return decodeURIComponent(v.join('='));
        }
        return null;
      }
      export function apply(_ctx, host) {
        const st = globalThis.__lcVisualState;
        const resolveUser = (u, scopes) => {
          const assigned = st.assignments.get(u.id) || (u.isOwner ? ['owner'] : ['editor']);
          const perms = new Set();
          for (const rid of assigned) {
            const role = st.roles.get(rid);
            if (role) for (const p of role.permissions) perms.add(p);
          }
          if (u.isOwner) perms.add('*');
          let permissions = [...perms];
          if (scopes && !scopes.includes('*')) {
            permissions = permissions.includes('*') ? scopes : permissions.filter((p) => scopes.includes(p));
          }
          return { userId: u.id, email: u.email, name: u.name, roles: assigned, permissions };
        };
        const authenticate = async (req) => {
          const auth = req.headers.get('authorization');
          if (auth && auth.toLowerCase().startsWith('bearer ')) {
            const secret = auth.slice(7).trim();
            const tok = [...st.tokens.values()].find((t) => t.secret === secret);
            if (tok) {
              const u = st.users.get(tok.userId);
              if (u) return { ...resolveUser(u, tok.scopes), tokenId: tok.id, authType: 'bearer' };
            }
          }
          const sid = readCookie(req, COOKIE);
          if (sid && st.sessions.has(sid)) {
            const u = st.users.get(st.sessions.get(sid));
            if (u) return { ...resolveUser(u), authType: 'session' };
          }
          return null;
        };
        const hasPermission = (p, perm) => {
          if (!p) return false;
          if (p.permissions.includes('*') || p.permissions.includes(perm)) return true;
          return p.permissions.includes(perm.split('.')[0] + '.*');
        };
        const svc = { authenticate, hasPermission, isSetupNeeded: async () => st.setupNeeded };
        host.provide('protocol.identity', svc);
        host.setAuthGuard(svc);

        host.route('POST', '/api/auth/setup', async (c) => {
          if (!st.setupNeeded) return c.json({ error: 'Instance is already initialized' }, 409);
          const body = await c.req.json();
          const u = { id: 'u-' + crypto.randomUUID().slice(0, 8), email: String(body.email).toLowerCase(), name: String(body.name || 'Owner'), password: String(body.password), isOwner: true, createdAt: new Date().toISOString() };
          st.users.set(u.id, u);
          st.assignments.set(u.id, ['owner']);
          st.setupNeeded = false;
          const sid = crypto.randomUUID();
          st.sessions.set(sid, u.id);
          return c.json({ user: { id: u.id, email: u.email, name: u.name, isOwner: true } }, 201, { 'Set-Cookie': COOKIE + '=' + sid + '; Path=/; HttpOnly; SameSite=Lax' });
        });
        host.route('POST', '/api/auth/login', async (c) => {
          const body = await c.req.json();
          const u = [...st.users.values()].find((x) => x.email === String(body.email || '').trim().toLowerCase());
          if (!u || u.password !== String(body.password || '')) return c.json({ error: 'Invalid email or password' }, 401);
          const sid = crypto.randomUUID();
          st.sessions.set(sid, u.id);
          return c.json({ principal: { ...resolveUser(u), authType: 'session' } }, 200, { 'Set-Cookie': COOKIE + '=' + sid + '; Path=/; HttpOnly; SameSite=Lax' });
        });
        host.route('POST', '/api/auth/logout', async (c) => {
          const sid = readCookie(c.req.raw, COOKIE);
          if (sid) st.sessions.delete(sid);
          return c.json({ ok: true }, 200, { 'Set-Cookie': COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' });
        });
        host.route('GET', '/api/users', async (c) => {
          const p = await authenticate(c.req.raw);
          if (!p || !hasPermission(p, 'users.manage')) return c.json({ error: 'Forbidden' }, p ? 403 : 401);
          return c.json({ users: [...st.users.values()].map(({ password, ...u }) => u) });
        });
        host.route('POST', '/api/users', async (c) => {
          const p = await authenticate(c.req.raw);
          if (!p || !hasPermission(p, 'users.manage')) return c.json({ error: 'Forbidden' }, p ? 403 : 401);
          const body = await c.req.json();
          const id = 'u-' + crypto.randomUUID().slice(0, 8);
          const u = { id, email: String(body.email).toLowerCase(), name: String(body.name), password: String(body.password), isOwner: false, createdAt: new Date().toISOString() };
          st.users.set(id, u);
          st.assignments.set(id, ['editor']);
          return c.json({ user: { id, email: u.email, name: u.name, isOwner: false, createdAt: u.createdAt } }, 201);
        });
        host.route('DELETE', '/api/users/:id', async (c) => {
          const p = await authenticate(c.req.raw);
          if (!p || !hasPermission(p, 'users.manage')) return c.json({ error: 'Forbidden' }, p ? 403 : 401);
          const u = st.users.get(c.lcParams.id);
          if (!u || u.isOwner) return c.json({ error: 'Cannot delete owner' }, 400);
          st.users.delete(u.id);
          st.assignments.delete(u.id);
          return c.json({ ok: true });
        });
        host.route('GET', '/api/tokens', async (c) => {
          const p = await authenticate(c.req.raw);
          if (!p) return c.json({ error: 'Authentication required' }, 401);
          const canAll = hasPermission(p, 'tokens.manage');
          const list = [...st.tokens.values()].filter((t) => canAll || t.userId === p.userId).map(({ secret, ...t }) => t);
          return c.json({ tokens: list });
        });
        host.route('POST', '/api/tokens', async (c) => {
          const p = await authenticate(c.req.raw);
          if (!p) return c.json({ error: 'Authentication required' }, 401);
          const body = await c.req.json();
          const raw = 'lcp_' + crypto.randomBytes(20).toString('base64url');
          const id = 'tok-' + crypto.randomUUID().slice(0, 8);
          const tok = { id, userId: p.userId, email: p.email, name: String(body.name || 'API Token'), prefix: raw.slice(0, 10), secret: raw, scopes: Array.isArray(body.scopes) ? body.scopes : ['*'], lastUsedAt: null, createdAt: new Date().toISOString() };
          st.tokens.set(id, tok);
          return c.json({ token: { id, name: tok.name, token: raw, prefix: tok.prefix, scopes: tok.scopes } }, 201);
        });
        host.route('DELETE', '/api/tokens/:id', async (c) => {
          const p = await authenticate(c.req.raw);
          if (!p) return c.json({ error: 'Authentication required' }, 401);
          st.tokens.delete(c.lcParams.id);
          return c.json({ ok: true });
        });
      }
    `,
  });

  await kernel.createPlugin({
    manifest: {
      id: 'protocol-roles',
      name: 'RBAC Roles',
      version: '1.0.0',
      description: 'In-memory RBAC roles service for visual testing',
      category: 'protocol',
      provides: [{ capability: 'protocol.roles', version: '1.0.0' }],
      requires: [{ capability: 'storage.postgres', range: '^1.0.0' }, { capability: 'protocol.identity', range: '^1.0.0' }],
      optionalRequires: [],
      server: 'server.ts',
    },
    server: `
      export function apply(_ctx, host) {
        const identity = host.require('protocol.identity');
        const st = globalThis.__lcVisualState;
        host.provide('protocol.roles', {});
        const check = async (c, perm) => {
          const p = await identity.authenticate(c.req.raw);
          if (!p || !identity.hasPermission(p, perm)) return { ok: false, res: c.json({ error: 'Forbidden' }, p ? 403 : 401) };
          return { ok: true };
        };
        host.route('GET', '/api/roles', async (c) => {
          const a = await check(c, 'roles.manage'); if (!a.ok) return a.res;
          return c.json({ roles: [...st.roles.values()], assignments: Object.fromEntries(st.assignments.entries()) });
        });
        host.route('POST', '/api/roles', async (c) => {
          const a = await check(c, 'roles.manage'); if (!a.ok) return a.res;
          const body = await c.req.json();
          const role = { id: String(body.id), name: String(body.name), description: String(body.description || ''), permissions: body.permissions || [], system: false, createdAt: new Date().toISOString() };
          st.roles.set(role.id, role);
          return c.json({ role }, 201);
        });
        host.route('DELETE', '/api/roles/:id', async (c) => {
          const a = await check(c, 'roles.manage'); if (!a.ok) return a.res;
          st.roles.delete(c.lcParams.id);
          return c.json({ ok: true });
        });
        host.route('PUT', '/api/users/:id/roles', async (c) => {
          const a = await check(c, 'roles.manage'); if (!a.ok) return a.res;
          const body = await c.req.json();
          st.assignments.set(c.lcParams.id, body.roles || []);
          return c.json({ ok: true, roles: body.roles || [] });
        });
      }
    `,
  });

  await kernel.createPlugin({
    manifest: {
      id: 'protocol-events',
      name: 'Realtime Events Bus',
      version: '1.0.0',
      description: 'In-memory SSE events bus for visual testing',
      category: 'protocol',
      provides: [{ capability: 'protocol.events', version: '1.0.0' }],
      requires: [{ capability: 'storage.redis', range: '^1.0.0' }],
      optionalRequires: [],
      server: 'server.ts',
    },
    server: `
      export function apply(_ctx, host) {
        const st = globalThis.__lcVisualState;
        host.provide('protocol.events', {
          publish: async (topic, payload) => { for (const send of st.sseClients) send(topic, payload); },
          subscribe: () => () => {},
        });
        host.route('GET', '/api/events/stream', async (c) => {
          const guard = host.kernel.getAuthGuard();
          if (guard) {
            const p = await guard.authenticate(c.req.raw);
            if (!p) return c.json({ error: 'Authentication required' }, 401);
          }
          const enc = new TextEncoder();
          let cleanup = () => {};
          const stream = new ReadableStream({
            start(controller) {
              const send = (ev, data) => {
                try { controller.enqueue(enc.encode('event: ' + ev + '\\ndata: ' + JSON.stringify(data) + '\\n\\n')); } catch { cleanup(); }
              };
              st.sseClients.add(send);
              send('connected', { ts: new Date().toISOString() });
              cleanup = () => { st.sseClients.delete(send); try { controller.close(); } catch {} };
              c.req.raw.signal?.addEventListener('abort', cleanup);
            },
            cancel() { cleanup(); }
          });
          return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
        });
      }
    `,
  });

  const spacesFiles = await readPluginDir('protocol-spaces');
  await kernel.createPlugin({
    manifest: spacesFiles.manifest,
    client: spacesFiles.client,
    server: `
      export function apply(_ctx, host) {
        const st = globalThis.__lcVisualState;
        const identity = host.get('protocol.identity');
        const normalizeId = (raw) => String(raw || '').toLowerCase().trim().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
        const withCount = (s) => {
          let itemCount = 0;
          for (const it of st.items.values()) if (!it.deletedAt && (it.workspaceId || 'experimenting') === s.id) itemCount++;
          return { ...s, itemCount };
        };
        const getDefaultId = () => {
          for (const s of st.spaces.values()) if (s.isDefault) return s.id;
          return st.spaces.keys().next().value || 'experimenting';
        };
        const service = {
          list: async () => [...st.spaces.values()].map(withCount).sort((a, b) => (a.isDefault === b.isDefault ? a.id.localeCompare(b.id) : a.isDefault ? -1 : 1)),
          get: async (id) => { const s = st.spaces.get(normalizeId(id)); return s ? withCount(s) : null; },
          getDefaultId: async () => getDefaultId(),
          ensure: async (id) => {
            const nid = normalizeId(id) || 'experimenting';
            if (!st.spaces.has(nid)) {
              const now = new Date().toISOString();
              st.spaces.set(nid, { id: nid, name: nid.charAt(0).toUpperCase() + nid.slice(1), description: '', isDefault: st.spaces.size === 0, createdAt: now, updatedAt: now });
            }
            return withCount(st.spaces.get(nid));
          },
          create: async (input) => {
            const id = normalizeId(input.id || input.name);
            if (!id) throw Object.assign(new Error('Invalid space id'), { status: 400 });
            if (st.spaces.has(id)) throw Object.assign(new Error('Space already exists'), { status: 409 });
            const now = new Date().toISOString();
            const isDefault = Boolean(input.isDefault) || st.spaces.size === 0;
            if (isDefault) for (const s of st.spaces.values()) s.isDefault = false;
            const s = { id, name: String(input.name || id).trim(), description: String(input.description || '').trim(), isDefault, createdAt: now, updatedAt: now };
            st.spaces.set(id, s);
            return withCount(s);
          },
          update: async (id, input) => {
            const nid = normalizeId(id);
            const cur = st.spaces.get(nid);
            if (!cur) throw Object.assign(new Error('Space not found'), { status: 404 });
            const nextDefault = input.isDefault !== undefined ? Boolean(input.isDefault) : cur.isDefault;
            if (nextDefault) for (const s of st.spaces.values()) s.isDefault = false;
            const next = { ...cur, name: input.name !== undefined ? String(input.name).trim() : cur.name, description: input.description !== undefined ? String(input.description).trim() : cur.description, isDefault: nextDefault, updatedAt: new Date().toISOString() };
            st.spaces.set(nid, next);
            return withCount(next);
          },
          delete: async (id, opts = {}) => {
            const nid = normalizeId(id);
            const cur = st.spaces.get(nid);
            if (!cur) throw Object.assign(new Error('Space not found'), { status: 404 });
            if (st.spaces.size <= 1) throw Object.assign(new Error('Cannot delete the last space'), { status: 400 });
            const count = withCount(cur).itemCount;
            if (opts.moveTo) {
              const targetId = normalizeId(opts.moveTo);
              if (!st.spaces.has(targetId) || targetId === nid) throw Object.assign(new Error('Invalid moveTo space'), { status: 400 });
              for (const it of st.items.values()) {
                if ((it.workspaceId || 'experimenting') === nid) {
                  it.workspaceId = targetId;
                  it.updatedAt = new Date().toISOString();
                }
              }
            } else if (count > 0 && !opts.force) {
              throw Object.assign(new Error('Space is not empty'), { status: 409, itemCount: count });
            } else if (opts.force) {
              for (const [iid, it] of [...st.items.entries()]) {
                if ((it.workspaceId || 'experimenting') === nid) {
                  st.items.delete(iid);
                  st.revisions.delete(iid);
                  st.links = st.links.filter((l) => l.source_id !== iid && l.target_id !== iid);
                }
              }
            }
            st.spaces.delete(nid);
            if (cur.isDefault) {
              const first = st.spaces.values().next().value;
              if (first) first.isDefault = true;
            }
            return { deleted: true, movedCount: opts.moveTo ? count : 0, deletedItems: opts.force ? count : 0 };
          },
        };
        host.provide('protocol.spaces', service);
        const auth = async (c, perm) => {
          if (!identity) return { ok: true, principal: null };
          const p = await identity.authenticate(c.req.raw);
          if (!p || !identity.hasPermission(p, perm)) return { ok: false, res: c.json({ error: 'Forbidden' }, p ? 403 : 401) };
          return { ok: true, principal: p };
        };
        host.route('GET', '/api/spaces', async (c) => {
          const a = await auth(c, 'content.read'); if (!a.ok) return a.res;
          return c.json({ spaces: await service.list(), defaultSpaceId: await service.getDefaultId() });
        });
        host.route('GET', '/api/spaces/:id', async (c) => {
          const a = await auth(c, 'content.read'); if (!a.ok) return a.res;
          const s = await service.get(c.lcParams.id);
          if (!s) return c.json({ error: 'Space not found' }, 404);
          return c.json({ space: s });
        });
        host.route('POST', '/api/spaces', async (c) => {
          const a = await auth(c, 'content.write'); if (!a.ok) return a.res;
          try { return c.json({ space: await service.create(await c.req.json()) }, 201); }
          catch (err) { return c.json({ error: err.message }, err.status || 400); }
        });
        host.route('PUT', '/api/spaces/:id', async (c) => {
          const a = await auth(c, 'content.write'); if (!a.ok) return a.res;
          try { return c.json({ space: await service.update(c.lcParams.id, await c.req.json()) }); }
          catch (err) { return c.json({ error: err.message }, err.status || 400); }
        });
        host.route('DELETE', '/api/spaces/:id', async (c) => {
          const a = await auth(c, 'content.delete'); if (!a.ok) return a.res;
          const moveTo = c.req.query('moveTo') || undefined;
          const force = c.req.query('force') === 'true' || c.req.query('force') === '1';
          try { return c.json({ ok: true, ...(await service.delete(c.lcParams.id, { moveTo, force })) }); }
          catch (err) { return c.json({ error: err.message, ...(err.itemCount !== undefined ? { itemCount: err.itemCount } : {}) }, err.status || 400); }
        });
      }
    `,
  });

  await kernel.createPlugin({
    manifest: {
      id: 'protocol-content',
      name: 'Format-Agnostic Content Protocol',
      version: '1.0.0',
      description: 'In-memory content store for visual testing',
      category: 'protocol',
      provides: [{ capability: 'protocol.content', version: '1.0.0' }],
      requires: [{ capability: 'storage.postgres', range: '^1.0.0' }, { capability: 'storage.blob', range: '^1.0.0' }],
      optionalRequires: [{ capability: 'protocol.events', range: '^1.0.0' }, { capability: 'protocol.identity', range: '^1.0.0' }, { capability: 'protocol.spaces', range: '^1.0.0' }],
      server: 'server.ts',
    },
    server: `
      import crypto from 'node:crypto';
      export function apply(_ctx, host) {
        const st = globalThis.__lcVisualState;
        const identity = host.get('protocol.identity');
        const spaces = host.get('protocol.spaces');
        const normalizeWs = (raw) => String(raw || '').toLowerCase().trim();
        const listSpaces = (workspaceId) => {
          const ws = workspaceId && workspaceId !== 'all' ? normalizeWs(workspaceId) : null;
          const map = new Map();
          for (const it of st.items.values()) {
            if (it.deletedAt) continue;
            if (ws && (it.workspaceId || 'experimenting') !== ws) continue;
            map.set(it.space, (map.get(it.space) || 0) + 1);
          }
          return [...map.entries()].map(([space, count]) => ({ space, count })).sort((a, b) => a.space.localeCompare(b.space));
        };
        const toSlug = (raw) =>
          String(raw || '')
            .toLowerCase()
            .trim()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 80) || crypto.randomUUID().slice(0, 8);
        const inferMediaType = (bodyText) => {
          const trimmed = String(bodyText || '').trim();
          if (!trimmed) return 'text/markdown';
          const lower = trimmed.toLowerCase();
          if (lower.startsWith('@startuml') || lower.startsWith('@startmindmap') || lower.startsWith('@startgantt') || lower.startsWith('@startjson')) return 'text/vnd.plantuml';
          if (/^(flowchart\\s|graph\\s|sequenceDiagram\\b|classDiagram\\b|stateDiagram\\b|erDiagram\\b|gantt\\b|pie\\b)/i.test(trimmed)) return 'text/vnd.mermaid';
          if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
            try { JSON.parse(trimmed); return 'application/json'; } catch {}
          }
          if (lower.startsWith('<!doctype html') || lower.startsWith('<html')) return 'text/html';
          return 'text/markdown';
        };
        const inferTitle = (bodyText, slug) => {
          const lines = String(bodyText || '').split(/\\r?\\n/);
          for (const raw of lines) {
            let line = raw.trim();
            if (!line) continue;
            line = line.replace(/^#+\\s*/, '').replace(/^%%\\s*/, '').replace(/^title\\s+/i, '').trim();
            if (!line || /^@start\\w+/i.test(line)) continue;
            return line.slice(0, 80);
          }
          return String(slug || '').trim() || 'Untitled';
        };
        const pickUniqueSlug = (workspaceId, space, baseSlug) => {
          const used = new Set();
          for (const it of st.items.values()) {
            if ((it.workspaceId || 'experimenting') === workspaceId && it.space === space) used.add(it.slug);
          }
          if (!used.has(baseSlug)) return baseSlug;
          for (let i = 2; i < 1000; i++) {
            const candidate = baseSlug + '-' + i;
            if (!used.has(candidate)) return candidate;
          }
          return baseSlug.slice(0, 71) + '-' + crypto.randomUUID().slice(0, 8);
        };
        const service = {
          list: async (filter) => [...st.items.values()].filter((it) => {
            if (Boolean(filter?.onlyTrash)) {
              if (!it.deletedAt) return false;
            } else if (!filter?.includeTrash && it.deletedAt) {
              return false;
            }
            if (filter?.workspaceId && filter.workspaceId !== 'all' && (it.workspaceId || 'experimenting') !== normalizeWs(filter.workspaceId)) return false;
            if (filter?.space && it.space !== filter.space) return false;
            if (filter?.mediaType && it.mediaType !== filter.mediaType) return false;
            if (filter?.search) {
              const q = filter.search.toLowerCase();
              return it.title.toLowerCase().includes(q) || it.slug.toLowerCase().includes(q) || String(it.bodyText || '').toLowerCase().includes(q);
            }
            return true;
          }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
          listSpaces: async (workspaceId) => listSpaces(workspaceId),
          get: async (idOrRef, workspaceId, opts = {}) => {
            if (st.items.has(idOrRef)) {
              const found = st.items.get(idOrRef);
              if (found.deletedAt && !opts.includeTrash) return null;
              return found;
            }
            const parts = String(idOrRef).split('/');
            if (parts.length === 3) {
              const [ws, sp, sl] = parts;
              for (const it of st.items.values()) {
                if (it.deletedAt && !opts.includeTrash) continue;
                if ((it.workspaceId || 'experimenting') === normalizeWs(ws) && it.space === sp && it.slug === sl) return it;
              }
            } else if (parts.length === 2) {
              const [sp, sl] = parts;
              const ws = workspaceId ? normalizeWs(workspaceId) : null;
              for (const it of st.items.values()) {
                if (it.deletedAt && !opts.includeTrash) continue;
                if ((!ws || (it.workspaceId || 'experimenting') === ws) && it.space === sp && it.slug === sl) return it;
              }
            }
            return null;
          },
          create: async (input) => {
            const id = 'item-' + crypto.randomUUID().slice(0, 8);
            const now = new Date().toISOString();
            const rawWs = input.workspaceId || input.workspace;
            const workspaceId = rawWs ? normalizeWs(rawWs) : (spaces ? await spaces.getDefaultId() : 'experimenting');
            if (spaces) await spaces.ensure(workspaceId);
            const metadata = input.metadata && typeof input.metadata === 'object' ? input.metadata : {};
            let space = String(input.space || '').trim().toLowerCase();
            const parentId = typeof metadata.parentId === 'string' ? metadata.parentId.trim() : '';
            if (!space && parentId && st.items.has(parentId)) {
              space = String(st.items.get(parentId).space || '').trim().toLowerCase();
            }
            if (!space) space = 'general';
            const mediaType = String(input.mediaType || '').trim() || inferMediaType(input.bodyText);
            const explicitSlug = String(input.slug || '').trim();
            const title = String(input.title || '').trim() || inferTitle(input.bodyText, explicitSlug);
            const baseSlug = toSlug(explicitSlug || title);
            const slug = explicitSlug ? baseSlug : pickUniqueSlug(workspaceId, space, baseSlug);
            const item = { id, workspaceId, space, slug, title, mediaType, bodyText: input.bodyText ?? '', blobId: null, metadata, version: 1, createdBy: input.actor || 'system', updatedBy: input.actor || 'system', createdAt: now, updatedAt: now };
            st.items.set(id, item);
            st.revisions.set(id, [{ id: id + '-rev-1', itemId: id, version: 1, title: item.title, mediaType: item.mediaType, bodyText: item.bodyText, metadata, author: item.createdBy, note: input.note || 'Created', createdAt: now }]);
            return item;
          },
          update: async (id, input) => {
            const cur = st.items.get(id);
            if (!cur) throw new Error('Not found');
            const now = new Date().toISOString();
            const rawWs = input.workspaceId || input.workspace;
            const workspaceId = rawWs ? normalizeWs(rawWs) : (cur.workspaceId || 'experimenting');
            if (spaces && rawWs) await spaces.ensure(workspaceId);
            const nextSpace = input.space !== undefined && String(input.space).trim() ? String(input.space).trim().toLowerCase() : cur.space;
            const nextSlug = nextSpace !== cur.space || workspaceId !== cur.workspaceId ? pickUniqueSlug(workspaceId, nextSpace, cur.slug) : cur.slug;
            const nextBody = input.bodyText ?? cur.bodyText;
            const nextTitle = input.title !== undefined ? (String(input.title).trim() || inferTitle(nextBody)) : cur.title;
            const nextMediaType = input.mediaType !== undefined ? (String(input.mediaType).trim() || inferMediaType(nextBody)) : cur.mediaType;
            const nextMeta = input.metadata !== undefined ? input.metadata : (cur.metadata || {});
            const next = { ...cur, workspaceId, space: nextSpace, slug: nextSlug, title: nextTitle, mediaType: nextMediaType, bodyText: nextBody, metadata: nextMeta, version: cur.version + 1, updatedBy: input.actor || cur.updatedBy, updatedAt: now };
            st.items.set(id, next);
            const revs = st.revisions.get(id) || [];
            revs.unshift({ id: id + '-rev-' + next.version, itemId: id, version: next.version, title: next.title, mediaType: next.mediaType, bodyText: next.bodyText, metadata: nextMeta, author: next.updatedBy, note: input.note || 'Updated', createdAt: now });
            st.revisions.set(id, revs);
            return next;
          },
          delete: async (id, opts = {}) => {
            const cur = st.items.get(id);
            if (!cur) return false;
            if (opts.permanent) {
              st.revisions.delete(id);
              st.links = st.links.filter((l) => l.source_id !== id && l.target_id !== id);
              return st.items.delete(id);
            }
            if (!cur.deletedAt) {
              cur.deletedAt = new Date().toISOString();
              st.items.set(id, cur);
            }
            return true;
          },
          restore: async (id) => {
            const cur = st.items.get(id);
            if (!cur) throw new Error('Not found');
            cur.deletedAt = null;
            cur.updatedAt = new Date().toISOString();
            st.items.set(id, cur);
            return cur;
          },
          emptyTrash: async (workspaceId) => {
            const ws = workspaceId && workspaceId !== 'all' ? normalizeWs(workspaceId) : null;
            let count = 0;
            for (const [id, it] of [...st.items.entries()]) {
              if (!it.deletedAt) continue;
              if (ws && (it.workspaceId || 'experimenting') !== ws) continue;
              st.items.delete(id);
              st.revisions.delete(id);
              st.links = st.links.filter((l) => l.source_id !== id && l.target_id !== id);
              count++;
            }
            return count;
          },
          duplicate: async (id, actor) => {
            const src = st.items.get(id);
            if (!src || src.deletedAt) throw new Error('Not found');
            return service.create({
              workspaceId: src.workspaceId,
              space: src.space,
              title: src.title + ' (copy)',
              mediaType: src.mediaType,
              bodyText: src.bodyText,
              metadata: JSON.parse(JSON.stringify(src.metadata || {})),
              actor,
              note: 'Duplicated from ' + src.id,
            });
          },
          bulkDelete: async (ids, opts = {}) => {
            let count = 0;
            for (const id of ids || []) {
              if (await service.delete(id, opts)) count++;
            }
            return count;
          },
          bulkMove: async ({ ids, workspaceId, space, parentId }) => {
            const moved = [];
            for (const id of ids || []) {
              const cur = st.items.get(id);
              if (!cur || cur.deletedAt) continue;
              const nextMeta = { ...(cur.metadata || {}) };
              if (parentId !== undefined) {
                if (parentId && parentId !== id) nextMeta.parentId = parentId;
                else delete nextMeta.parentId;
              }
              moved.push(await service.update(id, { workspaceId, space, metadata: nextMeta, note: 'Moved' }));
            }
            return moved;
          },
          listRevisions: async (id) => st.revisions.get(id) || [],
          addLink: async (input) => {
            const src = st.items.get(input.sourceId);
            const tgt = st.items.get(input.targetId);
            const rel = input.relationType || 'references';
            const existing = st.links.find((l) => l.source_id === input.sourceId && l.target_id === input.targetId && l.relation_type === rel);
            if (existing) {
              existing.metadata = input.metadata || {};
              return existing;
            }
            const link = {
              id: 'link-' + crypto.randomUUID().slice(0, 8),
              source_id: input.sourceId,
              target_id: input.targetId,
              relation_type: rel,
              metadata: input.metadata || {},
              source_title: src?.title || input.sourceId,
              target_title: tgt?.title || input.targetId,
            };
            st.links.push(link);
            return link;
          },
          listLinks: async (id) => st.links.filter((l) => l.source_id === id || l.target_id === id),
        };
        host.provide('protocol.content', service);
        const auth = async (c, perm) => {
          if (!identity) return { ok: true, principal: null };
          const p = await identity.authenticate(c.req.raw);
          if (!p || !identity.hasPermission(p, perm)) return { ok: false, res: c.json({ error: 'Forbidden' }, p ? 403 : 401) };
          return { ok: true, principal: p };
        };
        host.route('GET', '/api/content', async (c) => {
          const a = await auth(c, 'content.read'); if (!a.ok) return a.res;
          const ws = c.req.query('workspace') || c.req.query('workspaceId') || undefined;
          const filterWs = ws && ws !== 'all' ? ws : undefined;
          return c.json({
            items: await service.list({ workspaceId: filterWs, space: c.req.query('space') || undefined, mediaType: c.req.query('mediaType') || undefined, search: c.req.query('search') || undefined }),
            spaces: await service.listSpaces(filterWs),
            workspaceId: filterWs || 'all',
          });
        });
        host.route('GET', '/api/content/trash', async (c) => {
          const a = await auth(c, 'content.read'); if (!a.ok) return a.res;
          const ws = c.req.query('workspace') || c.req.query('workspaceId') || undefined;
          const filterWs = ws && ws !== 'all' ? ws : undefined;
          return c.json({ items: await service.list({ workspaceId: filterWs, onlyTrash: true }) });
        });
        host.route('POST', '/api/content/trash/empty', async (c) => {
          const a = await auth(c, 'content.delete'); if (!a.ok) return a.res;
          const body = await c.req.json().catch(() => ({}));
          const deleted = await service.emptyTrash(body.workspaceId || undefined);
          return c.json({ ok: true, deleted });
        });
        host.route('POST', '/api/content/bulk-delete', async (c) => {
          const a = await auth(c, 'content.delete'); if (!a.ok) return a.res;
          const body = await c.req.json();
          const count = await service.bulkDelete(body.ids || [], { permanent: Boolean(body.permanent) });
          return c.json({ ok: true, count });
        });
        host.route('POST', '/api/content/bulk-move', async (c) => {
          const a = await auth(c, 'content.write'); if (!a.ok) return a.res;
          const body = await c.req.json();
          const moved = await service.bulkMove(body);
          return c.json({ ok: true, items: moved, count: moved.length });
        });
        host.route('POST', '/api/content/:id/restore', async (c) => {
          const a = await auth(c, 'content.delete'); if (!a.ok) return a.res;
          try { return c.json({ item: await service.restore(c.lcParams.id) }); }
          catch (err) { return c.json({ error: err.message }, 404); }
        });
        host.route('POST', '/api/content/:id/duplicate', async (c) => {
          const a = await auth(c, 'content.write'); if (!a.ok) return a.res;
          try { return c.json({ item: await service.duplicate(c.lcParams.id, a.principal?.email) }, 201); }
          catch (err) { return c.json({ error: err.message }, 404); }
        });
        host.route('GET', '/api/content/:id', async (c) => {
          const a = await auth(c, 'content.read'); if (!a.ok) return a.res;
          const includeTrash = c.req.query('includeTrash') === '1' || c.req.query('includeTrash') === 'true';
          const item = await service.get(c.lcParams.id, c.req.query('workspace') || c.req.query('workspaceId') || undefined, { includeTrash });
          if (!item) return c.json({ error: 'Not found' }, 404);
          return c.json({ item, links: await service.listLinks(item.id) });
        });
        host.route('POST', '/api/content', async (c) => {
          const a = await auth(c, 'content.write'); if (!a.ok) return a.res;
          const body = await c.req.json();
          return c.json({ item: await service.create({ ...body, workspaceId: body.workspaceId ?? body.workspace, actor: a.principal?.email }) }, 201);
        });
        host.route('PUT', '/api/content/:id', async (c) => {
          const a = await auth(c, 'content.write'); if (!a.ok) return a.res;
          const body = await c.req.json();
          return c.json({ item: await service.update(c.lcParams.id, { ...body, workspaceId: body.workspaceId ?? body.workspace, actor: a.principal?.email }) });
        });
        host.route('DELETE', '/api/content/:id', async (c) => {
          const a = await auth(c, 'content.delete'); if (!a.ok) return a.res;
          const permanent = c.req.query('permanent') === 'true' || c.req.query('permanent') === '1';
          await service.delete(c.lcParams.id, { permanent });
          return c.json({ ok: true, permanent });
        });
        host.route('GET', '/api/content/:id/revisions', async (c) => {
          const a = await auth(c, 'content.read'); if (!a.ok) return a.res;
          return c.json({ revisions: await service.listRevisions(c.lcParams.id) });
        });
        host.route('POST', '/api/content/:id/links', async (c) => {
          const a = await auth(c, 'content.write'); if (!a.ok) return a.res;
          const body = await c.req.json();
          const link = await service.addLink({
            sourceId: c.lcParams.id,
            targetId: String(body.targetId),
            relationType: body.relationType ? String(body.relationType) : 'references',
            metadata: body.metadata,
          });
          return c.json({ link }, 201);
        });
      }
    `,
  });

  // Mount ALL real stdlib UI/renderer/protocol plugins!
  for (const dir of [
    'protocol-renderer',
    'protocol-mcp',
    'renderer-markdown',
    'renderer-mermaid',
    'renderer-plantuml',
    'renderer-html',
    'renderer-media',
    'renderer-csv',
    'plugin-pages',
    'plugin-marketplace',
    'plugin-admin-users',
    'ui-classic',
    'ui-puml-plain',
    'ui-notion',
  ]) {
    const files = await readPluginDir(dir);
    const rec = await kernel.createPlugin({
      manifest: files.manifest,
      server: files.server,
      client: files.client,
      clientStyles: files.clientStyles,
    });
    if (rec.status !== 'active') throw new Error(`Plugin ${dir} failed: ${rec.error}`);
  }
  await fs.cp(
    path.join(repoRoot, 'plugins', 'renderer-media', 'files'),
    path.join(kernel.registry.pluginDir('renderer-media'), 'files'),
    { recursive: true },
  );

  // Install adr-records and renderer-json from real marketplace catalog; keep kanban-board uninstalled initially
  // (we'll still test kanban-board rendering cleanly via installing in its test or resetting afterwards)
  await kernel.installFromMarketplace('adr-records');
  await kernel.installFromMarketplace('renderer-json');

  const app = createKernelHttpApp(kernel, path.join(repoRoot, 'dist', 'public'));

  // Harness-only control routes (not in production!)
  const { Hono } = await import('hono');
  const rootApp = new Hono();
  rootApp.post('/__test/reset', async () => {
    seedState();
    if (kernel.registry.getPendingUiRevert()) {
      await kernel.revertUi('manual').catch(() => undefined);
    }
    if (kernel.registry.getBindings()['ui.shell'] !== 'ui-classic') {
      await kernel.setBinding('ui.shell', 'ui-classic').catch(() => undefined);
    }
    return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } });
  });
  rootApp.post('/__test/setup', async (c) => {
    const body = (await c.req.json()) as { setupNeeded: boolean };
    state.setupNeeded = Boolean(body.setupNeeded);
    return c.json({ setupNeeded: state.setupNeeded });
  });
  rootApp.route('/', app);

  const server = serve({ fetch: rootApp.fetch, port: PORT, hostname: '127.0.0.1' }, () => {
    console.log(`LibreCollab visual test harness listening on ${PUBLIC_URL}`);
  });

  const shutdown = async () => {
    server.close();
    await kernel.stop();
    await fs.rm(compiledDir, { recursive: true, force: true }).catch(() => undefined);
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

void start();
