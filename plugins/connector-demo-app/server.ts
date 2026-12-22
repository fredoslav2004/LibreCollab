import crypto from 'node:crypto';

export function verifySignature(rawBody: string, header: string | undefined, secret: string): boolean {
  if (!secret) return true;
  if (!header || !header.startsWith('sha256=')) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(header), Buffer.from(expected));
  } catch {
    return false;
  }
}

export function apply(_ctx: any, host: any) {
  const recentWebhooks: Array<{ ts: string; event: string; data: unknown; verified: boolean }> = [];

  const getConfig = () => ({
    baseUrl: String(host.config.baseUrl || host.env.DEMO_APP_URL || 'http://localhost:4000').replace(/\/+$/, ''),
    apiKey: String(host.config.apiKey || host.env.DEMO_APP_API_KEY || ''),
    webhookSecret: String(host.config.webhookSecret || host.env.DEMO_APP_WEBHOOK_SECRET || 'dev-webhook-secret'),
  });

  const remoteFetch = async (path: string, init: RequestInit = {}) => {
    const cfg = getConfig();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...((init.headers as Record<string, string>) || {}),
    };
    if (cfg.apiKey) headers['X-API-Key'] = cfg.apiKey;
    const res = await fetch(`${cfg.baseUrl}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(6000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Remote demo-app error (${res.status})`);
    return data;
  };

  const auth = async (c: any, perm: string) => {
    const identity = host.get('protocol.identity');
    if (!identity) return { ok: true, principal: null };
    const principal = await identity.authenticate(c.req.raw);
    if (!principal) return { ok: false, res: c.json({ error: 'Authentication required' }, 401) };
    if (!identity.hasPermission(principal, perm)) {
      return { ok: false, res: c.json({ error: `Missing permission: ${perm}` }, 403) };
    }
    return { ok: true, principal };
  };

  // Pattern 1: Authenticated REST proxy to external app
  host.route('GET', '/api/connectors/demo-app/overview', async (c: any) => {
    const check = await auth(c, 'plugins.read');
    if (!check.ok) return check.res;
    const cfg = getConfig();
    try {
      const remote = await remoteFetch('/api/overview');
      return c.json({ connected: true, baseUrl: cfg.baseUrl, remote, recentWebhooks });
    } catch (err) {
      host.log.warn(`Demo app unreachable at ${cfg.baseUrl}: ${err instanceof Error ? err.message : String(err)}`);
      return c.json({
        connected: false,
        baseUrl: cfg.baseUrl,
        error: err instanceof Error ? err.message : String(err),
        recentWebhooks,
      });
    }
  });

  // Pattern 2: Outbound actions (create task, toggle flag)
  host.route('POST', '/api/connectors/demo-app/tasks', async (c: any) => {
    const check = await auth(c, 'plugins.write');
    if (!check.ok) return check.res;
    try {
      const body = await c.req.json();
      const result = await remoteFetch('/api/tasks', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      return c.json(result, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
    }
  });

  host.route('POST', '/api/connectors/demo-app/flags/:id/toggle', async (c: any) => {
    const check = await auth(c, 'plugins.write');
    if (!check.ok) return check.res;
    try {
      const result = await remoteFetch(`/api/flags/${encodeURIComponent(c.lcParams.id)}/toggle`, { method: 'POST' });
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
    }
  });

  // Pattern 3: Bidirectional HMAC-signed webhook receiver
  host.route('POST', '/api/connectors/demo-app/webhook', async (c: any) => {
    const rawBody = await c.req.text();
    const cfg = getConfig();
    const sig = c.req.header('x-demoapp-signature');
    const verified = verifySignature(rawBody, sig, cfg.webhookSecret);
    if (!verified) {
      host.log.warn('Rejected unsigned/invalid webhook from demo-app');
      return c.json({ error: 'Invalid webhook signature' }, 401);
    }
    const payload = JSON.parse(rawBody || '{}');
    const entry = {
      ts: new Date().toISOString(),
      event: String(payload.event || c.req.header('x-demoapp-event') || 'unknown'),
      data: payload.data ?? payload,
      verified: true,
    };
    recentWebhooks.unshift(entry);
    if (recentWebhooks.length > 50) recentWebhooks.length = 50;
    host.emit('demo-app:webhook', entry);
    host.log.info(`Received verified webhook event "${entry.event}"`);
    return c.json({ ok: true, received: entry.event });
  });

  // Pattern 4: Runtime config update
  host.route('POST', '/api/connectors/demo-app/config', async (c: any) => {
    const check = await auth(c, 'plugins.write');
    if (!check.ok) return check.res;
    const body = await c.req.json();
    await host.setConfig({
      baseUrl: body.baseUrl !== undefined ? String(body.baseUrl).trim() : host.config.baseUrl,
      apiKey: body.apiKey !== undefined ? String(body.apiKey).trim() : host.config.apiKey,
      webhookSecret: body.webhookSecret !== undefined ? String(body.webhookSecret).trim() : host.config.webhookSecret,
    });
    return c.json({ ok: true, baseUrl: getConfig().baseUrl });
  });

  // Pattern 5: MCP tools so AI agents can manage the external app through LibreCollab
  const mcp = host.get('protocol.mcp');
  if (mcp) {
    host.effect(
      mcp.registerTool({
        name: 'demoapp_health',
        pluginId: host.pluginId,
        permission: 'plugins.read',
        description: 'Check health and connectivity of the external Demo Ops App backend.',
        inputSchema: { type: 'object', properties: {} },
        handler: async () => remoteFetch('/api/health'),
      }),
    );
    host.effect(
      mcp.registerTool({
        name: 'demoapp_list_tasks',
        pluginId: host.pluginId,
        permission: 'plugins.read',
        description: 'List tasks managed in the external Demo Ops App.',
        inputSchema: { type: 'object', properties: {} },
        handler: async () => remoteFetch('/api/tasks'),
      }),
    );
    host.effect(
      mcp.registerTool({
        name: 'demoapp_create_task',
        pluginId: host.pluginId,
        permission: 'plugins.write',
        description: 'Create a task in the external Demo Ops App from LibreCollab.',
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            assignee: { type: 'string' },
          },
          required: ['title'],
        },
        handler: async (args: any) =>
          remoteFetch('/api/tasks', {
            method: 'POST',
            body: JSON.stringify({ title: args.title, assignee: args.assignee || 'mcp-agent' }),
          }),
      }),
    );
    host.effect(
      mcp.registerTool({
        name: 'demoapp_toggle_flag',
        pluginId: host.pluginId,
        permission: 'plugins.write',
        description: 'Toggle a feature flag in the external Demo Ops App.',
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
        handler: async (args: any) =>
          remoteFetch(`/api/flags/${encodeURIComponent(String(args.id))}/toggle`, { method: 'POST' }),
      }),
    );
  }
}
