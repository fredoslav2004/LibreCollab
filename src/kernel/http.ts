import fs from 'node:fs/promises';
import path from 'node:path';
import { Hono, type Context } from 'hono';
import type { LibreCollabKernel } from './host.js';
import type { AuthPrincipal } from './types.js';

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'video/ogg',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

export function createKernelHttpApp(kernel: LibreCollabKernel, publicDir: string): Hono {
  const app = new Hono();

  const authorize = async (
    c: Context,
    permission: string,
  ): Promise<{ ok: true; principal: AuthPrincipal | null } | { ok: false; response: Response }> => {
    const guard = kernel.getAuthGuard();
    if (!guard) {
      return { ok: true, principal: null };
    }
    const principal = await guard.authenticate(c.req.raw);
    if (!principal) {
      return { ok: false, response: c.json({ error: 'Authentication required' }, 401) };
    }
    if (!guard.hasPermission(principal, permission)) {
      return {
        ok: false,
        response: c.json({ error: `Missing permission: ${permission}` }, 403),
      };
    }
    return { ok: true, principal };
  };

  // --- Public kernel health & shell bootstrap ---
  app.get('/api/kernel/health', (c) => {
    const plugins = kernel.listPlugins();
    return c.json({
      ok: true,
      name: 'LibreCollab',
      version: '0.1.0',
      startedAt: kernel.startedAt,
      uptimeSeconds: Math.floor(process.uptime()),
      plugins: {
        total: plugins.length,
        active: plugins.filter((p) => p.status === 'active').length,
        pending: plugins.filter((p) => p.status === 'pending').length,
        failed: plugins.filter((p) => p.status === 'failed').length,
        disabled: plugins.filter((p) => p.status === 'disabled').length,
      },
    });
  });

  app.get('/api/kernel/bootstrap', async (c) => {
    const guard = kernel.getAuthGuard();
    const principal = guard ? await guard.authenticate(c.req.raw) : null;
    const setupNeeded = guard?.isSetupNeeded ? await guard.isSetupNeeded() : false;
    const plugins = kernel.listPlugins();
    const uiShell = kernel.getActiveUiShell();
    const uiModules = kernel.getUiModules();
    const uiTrial = kernel.getUiTrial();

    return c.json({
      name: 'LibreCollab',
      version: '0.1.0',
      publicUrl: kernel.publicUrl,
      authRequired: Boolean(guard),
      setupNeeded,
      principal,
      uiShell,
      uiModules,
      uiTrial,
      clientPlugins: plugins
        .filter((p) => {
          if (p.status !== 'active' || (!p.hasClient && !p.hasStyles)) return false;
          const isUiShell = p.manifest.provides.some((cap) => cap.capability === 'ui.shell');
          return !isUiShell || p.id === uiShell?.id;
        })
        .map((p) => ({
          id: p.id,
          name: p.manifest.name,
          category: p.manifest.category,
          version: p.manifest.version,
          revision: p.revision,
          clientUrl: p.hasClient ? `/assets/plugins/${p.id}/client.mjs?rev=${p.revision}` : null,
          stylesUrl: p.hasStyles ? `/assets/plugins/${p.id}/styles.css?rev=${p.revision}` : null,
          provides: p.manifest.provides.map((c) => c.capability),
        })),
      capabilities: kernel.getCapabilities().map((cap) => ({
        capability: cap.capability,
        activeProvider: cap.activeProvider,
        activeVersion: cap.activeVersion,
      })),
    });
  });

  // --- Kernel admin & plugin CRUD endpoints ---
  app.get('/api/kernel/plugins', async (c) => {
    const auth = await authorize(c, 'plugins.read');
    if (!auth.ok) return auth.response;
    return c.json({ plugins: kernel.listPlugins() });
  });

  app.get('/api/kernel/plugins/:id', async (c) => {
    const auth = await authorize(c, 'plugins.read');
    if (!auth.ok) return auth.response;
    const id = c.req.param('id');
    const plugin = kernel.getPlugin(id);
    if (!plugin) return c.json({ error: `Plugin "${id}" not found` }, 404);
    const files = await kernel.getPluginFiles(id);
    return c.json({ plugin, files });
  });

  app.post('/api/kernel/plugins', async (c) => {
    const auth = await authorize(c, 'plugins.write');
    if (!auth.ok) return auth.response;
    try {
      const body = await c.req.json();
      const plugin = await kernel.createPlugin(body);
      return c.json({ plugin }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.put('/api/kernel/plugins/:id', async (c) => {
    const auth = await authorize(c, 'plugins.write');
    if (!auth.ok) return auth.response;
    try {
      const id = c.req.param('id');
      const body = await c.req.json();
      const plugin = await kernel.updatePlugin(id, body);
      return c.json({ plugin });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.delete('/api/kernel/plugins/:id', async (c) => {
    const auth = await authorize(c, 'plugins.write');
    if (!auth.ok) return auth.response;
    try {
      await kernel.deletePlugin(c.req.param('id'));
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/api/kernel/plugins/:id/enable', async (c) => {
    const auth = await authorize(c, 'plugins.write');
    if (!auth.ok) return auth.response;
    try {
      const plugin = await kernel.enablePlugin(c.req.param('id'));
      return c.json({ plugin });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/api/kernel/plugins/:id/disable', async (c) => {
    const auth = await authorize(c, 'plugins.write');
    if (!auth.ok) return auth.response;
    try {
      const plugin = await kernel.disablePlugin(c.req.param('id'));
      return c.json({ plugin });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/api/kernel/plugins/:id/reload', async (c) => {
    const auth = await authorize(c, 'plugins.write');
    if (!auth.ok) return auth.response;
    try {
      const plugin = await kernel.reloadPlugin(c.req.param('id'));
      return c.json({ plugin });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.get('/api/kernel/capabilities', async (c) => {
    const auth = await authorize(c, 'plugins.read');
    if (!auth.ok) return auth.response;
    return c.json({ capabilities: kernel.getCapabilities(), bindings: kernel.getBindings() });
  });

  app.post('/api/kernel/bindings', async (c) => {
    const auth = await authorize(c, 'plugins.write');
    if (!auth.ok) return auth.response;
    try {
      const body = (await c.req.json()) as { capability: string; pluginId: string | null };
      await kernel.setBinding(body.capability, body.pluginId);
      return c.json({ capabilities: kernel.getCapabilities(), bindings: kernel.getBindings() });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // --- Selectable standalone UI shell endpoints (with 15s confirm-or-revert lease) ---
  app.get('/api/kernel/ui', async (c) => {
    const auth = await authorize(c, 'plugins.read');
    if (!auth.ok) return auth.response;
    const uiShell = kernel.getActiveUiShell();
    return c.json({
      activePluginId: uiShell?.id ?? null,
      uiShell,
      uiModules: kernel.getUiModules(),
      trial: kernel.getUiTrial(),
      bindings: kernel.getBindings(),
    });
  });

  app.post('/api/kernel/ui/preview', async (c) => {
    const auth = await authorize(c, 'plugins.write');
    if (!auth.ok) return auth.response;
    try {
      const body = (await c.req.json()) as { pluginId: string; ttlSeconds?: number };
      if (!body?.pluginId) return c.json({ error: 'pluginId is required' }, 400);
      const trial = await kernel.previewUi(body.pluginId, body.ttlSeconds ?? 15);
      const uiShell = kernel.getActiveUiShell();
      return c.json({
        trial,
        activePluginId: uiShell?.id ?? null,
        uiShell,
        uiModules: kernel.getUiModules(),
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/api/kernel/ui/confirm', async (c) => {
    const auth = await authorize(c, 'plugins.write');
    if (!auth.ok) return auth.response;
    try {
      const result = await kernel.confirmUi();
      return c.json({
        activePluginId: result.activePluginId,
        uiShell: kernel.getActiveUiShell(),
        trial: null,
        uiModules: kernel.getUiModules(),
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/api/kernel/ui/revert', async (c) => {
    const auth = await authorize(c, 'plugins.write');
    if (!auth.ok) return auth.response;
    try {
      const result = await kernel.revertUi('manual');
      return c.json({
        activePluginId: result.activePluginId,
        uiShell: kernel.getActiveUiShell(),
        trial: null,
        uiModules: kernel.getUiModules(),
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.get('/api/kernel/graph', async (c) => {
    const auth = await authorize(c, 'plugins.read');
    if (!auth.ok) return auth.response;
    return c.json(kernel.getDependencyGraph());
  });

  app.get('/api/kernel/logs', async (c) => {
    const auth = await authorize(c, 'plugins.read');
    if (!auth.ok) return auth.response;
    const limit = Number(c.req.query('limit') ?? '120');
    return c.json({ logs: kernel.getLogs(Number.isFinite(limit) ? limit : 120) });
  });

  app.get('/api/kernel/marketplace', async (c) => {
    const auth = await authorize(c, 'plugins.read');
    if (!auth.ok) return auth.response;
    return c.json({ items: await kernel.listMarketplace() });
  });

  app.post('/api/kernel/marketplace/install', async (c) => {
    const auth = await authorize(c, 'plugins.write');
    if (!auth.ok) return auth.response;
    try {
      const body = (await c.req.json()) as { id?: string; url?: string };
      const plugin = body.url
        ? await kernel.installFromUrl(body.url)
        : body.id
          ? await kernel.installFromMarketplace(body.id)
          : (() => {
              throw new Error('Provide either "id" or "url"');
            })();
      return c.json({ plugin }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // --- Live compiled browser bundles for active plugins ---
  app.get('/assets/plugins/:id/client.mjs', (c) => {
    const assets = kernel.getClientAssets(c.req.param('id'));
    if (!assets?.clientCode) {
      return c.text('// Plugin client bundle not found', 404);
    }
    return new Response(assets.clientCode, {
      status: 200,
      headers: {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  });

  app.get('/assets/plugins/:id/styles.css', (c) => {
    const assets = kernel.getClientAssets(c.req.param('id'));
    if (!assets?.stylesCode) {
      return c.text('/* No plugin styles */', 404);
    }
    return new Response(assets.stylesCode, {
      status: 200,
      headers: {
        'Content-Type': 'text/css; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  });

  app.get('/assets/plugins/:id/files/*', async (c) => {
    const id = c.req.param('id');
    const prefix = `/assets/plugins/${id}/files/`;
    if (!c.req.path.startsWith(prefix)) return c.text('Not found', 404);
    let rel: string;
    try {
      rel = `files/${decodeURIComponent(c.req.path.slice(prefix.length))}`;
    } catch {
      return c.text('Invalid path', 400);
    }
    try {
      const file = await kernel.registry.readStaticFile(id, rel);
      if (!file) return c.text('Not found', 404);
      const ext = path.extname(file.fullPath).toLowerCase();
      const mime = MIME_MAP[ext] ?? 'application/octet-stream';
      const total = file.content.byteLength;
      const rangeHeader = c.req.header('range');
      if (rangeHeader && /^bytes=/i.test(rangeHeader)) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
        if (!match) {
          return new Response('Invalid Range', {
            status: 416,
            headers: { 'Content-Range': `bytes */${total}` },
          });
        }
        let start = match[1] ? Number.parseInt(match[1], 10) : 0;
        let end = match[2] ? Number.parseInt(match[2], 10) : total - 1;
        if (!match[1] && match[2]) {
          // suffix range bytes=-N
          const suffixLen = Number.parseInt(match[2], 10);
          start = Math.max(0, total - suffixLen);
          end = total - 1;
        }
        if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= total || end < start) {
          return new Response('Range Not Satisfiable', {
            status: 416,
            headers: { 'Content-Range': `bytes */${total}` },
          });
        }
        end = Math.min(end, total - 1);
        const chunk = file.content.subarray(start, end + 1);
        return new Response(new Uint8Array(chunk), {
          status: 206,
          headers: {
            'Content-Type': mime,
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunk.byteLength),
            'Cache-Control': 'no-store',
          },
        });
      }
      return new Response(new Uint8Array(file.content), {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(total),
          'Cache-Control': 'no-store',
        },
      });
    } catch {
      return c.text('Invalid path', 400);
    }
  });

  // --- Static public files & local MIT vendor ESM libs ---
  app.get('/vendor/*', async (c) => {
    return serveStaticFile(publicDir, c.req.path.slice(1));
  });

  app.get('/shell.css', () => serveStaticFile(publicDir, 'shell.css'));
  app.get('/shell.js', () => serveStaticFile(publicDir, 'shell.js'));
  app.get('/favicon.svg', () => serveStaticFile(publicDir, 'favicon.svg'));

  // --- Dynamic plugin-mounted routes (/mcp, /api/*, /p/*, etc.) + SPA fallback ---
  app.all('*', async (c) => {
    const pathname = new URL(c.req.url).pathname;
    const matched = kernel.matchRoute(c.req.method, pathname);
    if (matched) {
      try {
        return await kernel.dispatchRoute(c, matched.entry, matched.params);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return c.json({ error: msg, pluginId: matched.entry.pluginId }, 500);
      }
    }

    if (
      (c.req.method === 'GET' || c.req.method === 'HEAD') &&
      !pathname.startsWith('/api/') &&
      !pathname.startsWith('/assets/') &&
      !pathname.startsWith('/vendor/') &&
      !pathname.startsWith('/mcp')
    ) {
      return serveStaticFile(publicDir, 'index.html');
    }

    return c.json({ error: `Route not found: ${c.req.method} ${pathname}` }, 404);
  });

  return app;
}

async function serveStaticFile(rootDir: string, relPath: string): Promise<Response> {
  const cleanRel = decodeURIComponent(relPath).replace(/^\/+/, '');
  const full = path.resolve(rootDir, cleanRel);
  if (!full.startsWith(path.resolve(rootDir) + path.sep) && full !== path.resolve(rootDir)) {
    return new Response('Forbidden', { status: 403 });
  }
  try {
    const buf = await fs.readFile(full);
    const ext = path.extname(full).toLowerCase();
    const isVendor = cleanRel.startsWith('vendor/');
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        'Content-Type': MIME_MAP[ext] ?? 'application/octet-stream',
        'Cache-Control': isVendor ? 'public, max-age=86400' : 'no-cache',
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

export function getRouteParam(c: Context, name: string): string {
  const params = (c as Context & { lcParams?: Record<string, string> }).lcParams ?? {};
  return params[name] ?? '';
}
