import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  permission?: string;
  pluginId?: string;
  handler: (args: Record<string, unknown>, principal: any) => Promise<unknown> | unknown;
}

export interface McpResourceDef {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
  pluginId?: string;
  read: (principal: any) => Promise<string> | string;
}

function asTextResult(value: unknown, isError = false) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return {
    content: [{ type: 'text' as const, text }],
    ...(isError ? { isError: true } : {}),
  };
}

export async function apply(_ctx: unknown, host: any) {
  const identity = host.require('protocol.identity');
  const tools = new Map<string, McpToolDef>();
  const resources = new Map<string, McpResourceDef>();

  const registerTool = (def: McpToolDef): (() => void) => {
    tools.set(def.name, def);
    return () => {
      if (tools.get(def.name) === def) tools.delete(def.name);
    };
  };

  const registerResource = (def: McpResourceDef): (() => void) => {
    resources.set(def.uri, def);
    return () => {
      if (resources.get(def.uri) === def) resources.delete(def.uri);
    };
  };

  const service = {
    registerTool,
    registerResource,
    listTools: () =>
      [...tools.values()].map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        permission: t.permission ?? 'mcp.access',
        pluginId: t.pluginId ?? 'protocol-mcp',
      })),
    listResources: () =>
      [...resources.values()].map((r) => ({
        uri: r.uri,
        name: r.name,
        description: r.description,
        mimeType: r.mimeType ?? 'application/json',
        pluginId: r.pluginId ?? 'protocol-mcp',
      })),
    getEndpointUrl: () => `${host.kernel.publicUrl}/mcp`,
  };

  // --- Built-in Kernel & Plugin CRUD Tools ---
  const k = host.kernel;

  registerTool({
    name: 'kernel_status',
    description: 'Inspect LibreCollab kernel status, uptime, plugin counts, and active MCP endpoint.',
    permission: 'mcp.access',
    inputSchema: { type: 'object', properties: {} },
    handler: () => {
      const plugins = k.listPlugins();
      return {
        name: 'LibreCollab',
        version: '0.1.0',
        startedAt: k.startedAt,
        publicUrl: k.publicUrl,
        mcpEndpoint: `${k.publicUrl}/mcp`,
        plugins: {
          total: plugins.length,
          active: plugins.filter((p: any) => p.status === 'active').length,
          pending: plugins.filter((p: any) => p.status === 'pending').length,
          failed: plugins.filter((p: any) => p.status === 'failed').length,
          disabled: plugins.filter((p: any) => p.status === 'disabled').length,
        },
        toolCount: tools.size,
      };
    },
  });

  registerTool({
    name: 'capability_list',
    description: 'List all registered modular capabilities, active providers, candidates, and consumers.',
    permission: 'plugins.read',
    inputSchema: { type: 'object', properties: {} },
    handler: () => ({ capabilities: k.getCapabilities(), bindings: k.getBindings() }),
  });

  registerTool({
    name: 'capability_set_binding',
    description: 'Explicitly bind a capability to a specific provider pluginId (or null to auto-select highest semver).',
    permission: 'plugins.write',
    inputSchema: {
      type: 'object',
      properties: {
        capability: { type: 'string' },
        pluginId: { type: ['string', 'null'] },
      },
      required: ['capability', 'pluginId'],
    },
    handler: async (args) => {
      await k.setBinding(String(args.capability), args.pluginId === null ? null : String(args.pluginId));
      return { ok: true, capabilities: k.getCapabilities(), bindings: k.getBindings() };
    },
  });

  registerTool({
    name: 'plugin_list',
    description: 'List all installed plugins with status, version, capabilities, dependencies, and errors.',
    permission: 'plugins.read',
    inputSchema: { type: 'object', properties: {} },
    handler: () => ({ plugins: k.listPlugins() }),
  });

  registerTool({
    name: 'plugin_get',
    description: 'Fetch a plugin record plus full manifest and server/client/styles/extra source files.',
    permission: 'plugins.read',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Plugin id' } },
      required: ['id'],
    },
    handler: async (args) => {
      const id = String(args.id);
      const plugin = k.getPlugin(id);
      if (!plugin) throw new Error(`Plugin "${id}" not found`);
      const files = await k.getPluginFiles(id);
      return { plugin, files };
    },
  });

  registerTool({
    name: 'plugin_create',
    description:
      'Create and live-mount a new plugin without rebuilding the container. Server entry exports apply(ctx, host). Client entry exports mount(api) / register(api).',
    permission: 'plugins.write',
    inputSchema: {
      type: 'object',
      properties: {
        manifest: {
          type: 'object',
          description:
            'Manifest JSON with id, name, version, description, category, provides[], requires[], optionalRequires[], server, client, clientStyles',
        },
        server: { type: 'string', description: 'TypeScript/ESM server source code' },
        client: { type: 'string', description: 'TypeScript/ESM browser source code' },
        clientStyles: { type: 'string', description: 'Optional CSS stylesheet' },
        extra: { type: 'object', description: 'Optional map of relative path -> file text' },
        enabled: { type: 'boolean', description: 'Enable immediately (default true)' },
      },
      required: ['manifest'],
    },
    handler: async (args) => {
      const plugin = await k.createPlugin({
        manifest: args.manifest,
        server: args.server as string | undefined,
        client: args.client as string | undefined,
        clientStyles: args.clientStyles as string | undefined,
        extra: args.extra as Record<string, string> | undefined,
        enabled: args.enabled as boolean | undefined,
        source: 'custom',
      });
      return { plugin };
    },
  });

  registerTool({
    name: 'plugin_update',
    description:
      'Update a plugin manifest/source/config and hot-reload it (cascading dependents automatically, rolling back if compile or init fails).',
    permission: 'plugins.write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        manifest: { type: 'object' },
        server: { type: 'string' },
        client: { type: 'string' },
        clientStyles: { type: 'string' },
        extra: { type: 'object' },
        config: { type: 'object' },
        enabled: { type: 'boolean' },
      },
      required: ['id'],
    },
    handler: async (args) => {
      const plugin = await k.updatePlugin(String(args.id), {
        manifest: args.manifest,
        server: args.server as string | undefined,
        client: args.client as string | undefined,
        clientStyles: args.clientStyles as string | undefined,
        extra: args.extra as Record<string, string> | undefined,
        config: args.config as Record<string, unknown> | undefined,
        enabled: args.enabled as boolean | undefined,
      });
      return { plugin };
    },
  });

  registerTool({
    name: 'plugin_enable',
    description: 'Enable and mount an installed plugin.',
    permission: 'plugins.write',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    handler: async (args) => ({ plugin: await k.enablePlugin(String(args.id)) }),
  });

  registerTool({
    name: 'plugin_disable',
    description: 'Disable and unmount a plugin (dependents move to pending).',
    permission: 'plugins.write',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    handler: async (args) => ({ plugin: await k.disablePlugin(String(args.id)) }),
  });

  registerTool({
    name: 'plugin_reload',
    description: 'Force recompile and remount a plugin and its active dependents.',
    permission: 'plugins.write',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    handler: async (args) => ({ plugin: await k.reloadPlugin(String(args.id)) }),
  });

  registerTool({
    name: 'plugin_delete',
    description: 'Unmount and permanently delete a plugin from this instance.',
    permission: 'plugins.write',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    handler: async (args) => {
      await k.deletePlugin(String(args.id));
      return { ok: true, deleted: String(args.id) };
    },
  });

  registerTool({
    name: 'plugin_dependency_graph',
    description: 'Return full plugin dependency graph (nodes, resolved edges, missing dependencies).',
    permission: 'plugins.read',
    inputSchema: { type: 'object', properties: {} },
    handler: () => k.getDependencyGraph(),
  });

  registerTool({
    name: 'kernel_logs',
    description: 'Read recent kernel and plugin lifecycle logs.',
    permission: 'plugins.read',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number', description: 'Max entries (default 80)' } },
    },
    handler: (args) => ({ logs: k.getLogs(Number(args.limit ?? 80)) }),
  });

  registerTool({
    name: 'marketplace_list',
    description: 'List installable plugin recipes in the LibreCollab marketplace catalog.',
    permission: 'plugins.read',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => ({ items: await k.listMarketplace() }),
  });

  registerTool({
    name: 'marketplace_install',
    description: 'Install a plugin from the marketplace catalog by id, or from a remote JSON bundle URL.',
    permission: 'plugins.write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        url: { type: 'string' },
      },
    },
    handler: async (args) => {
      const plugin = args.url
        ? await k.installFromUrl(String(args.url))
        : await k.installFromMarketplace(String(args.id));
      return { plugin };
    },
  });

  // --- Built-in MCP Resources ---
  registerResource({
    uri: 'librecollab://plugins',
    name: 'Installed Plugins',
    description: 'JSON list of installed plugins and statuses',
    read: () => JSON.stringify(k.listPlugins(), null, 2),
  });
  registerResource({
    uri: 'librecollab://capabilities',
    name: 'Capabilities Registry',
    description: 'JSON list of modular capabilities and active providers',
    read: () => JSON.stringify({ capabilities: k.getCapabilities(), bindings: k.getBindings() }, null, 2),
  });
  registerResource({
    uri: 'librecollab://graph',
    name: 'Dependency Graph',
    description: 'Plugin dependency graph JSON',
    read: () => JSON.stringify(k.getDependencyGraph(), null, 2),
  });

  // REST introspection for UI panel
  host.route('GET', '/api/mcp/info', async (c: any) => {
    const p = await identity.authenticate(c.req.raw);
    if (!p || !identity.hasPermission(p, 'mcp.access')) {
      return c.json({ error: 'Forbidden' }, p ? 403 : 401);
    }
    return c.json({
      endpoint: service.getEndpointUrl(),
      transport: 'streamable-http',
      auth: 'Authorization: Bearer <token>',
      tools: service.listTools(),
      resources: service.listResources(),
    });
  });

  // CORS preflight for browser-based MCP clients
  host.route('ALL', '/mcp', async (c: any) => {
    const corsHeaders = {
      'Access-Control-Allow-Origin': c.req.header('origin') || '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version',
      'Access-Control-Expose-Headers': 'Mcp-Session-Id',
    };

    if (c.req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const principal = await identity.authenticate(c.req.raw);
    if (!principal) {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32001, message: 'Authentication required. Pass Authorization: Bearer <token>.' },
          id: null,
        }),
        { status: 401, headers: { 'Content-Type': 'application/json', ...corsHeaders } },
      );
    }
    if (!identity.hasPermission(principal, 'mcp.access')) {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32003, message: 'Missing mcp.access permission.' },
          id: null,
        }),
        { status: 403, headers: { 'Content-Type': 'application/json', ...corsHeaders } },
      );
    }

    const server = new Server(
      { name: 'librecollab', version: '0.1.0' },
      { capabilities: { tools: {}, resources: {} } },
    );

    server.setRequestHandler(ListToolsRequestSchema, async () => {
      const visible = [...tools.values()].filter((t) =>
        identity.hasPermission(principal, t.permission ?? 'mcp.access'),
      );
      return {
        tools: visible.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      };
    });

    server.setRequestHandler(CallToolRequestSchema, async (req) => {
      const name = req.params.name;
      const tool = tools.get(name);
      if (!tool) return asTextResult(`Unknown tool: ${name}`, true);
      const requiredPerm = tool.permission ?? 'mcp.access';
      if (!identity.hasPermission(principal, requiredPerm)) {
        return asTextResult(`Missing permission "${requiredPerm}" for tool "${name}"`, true);
      }
      try {
        const result = await tool.handler((req.params.arguments ?? {}) as Record<string, unknown>, principal);
        return asTextResult(result);
      } catch (err) {
        return asTextResult(err instanceof Error ? err.message : String(err), true);
      }
    });

    server.setRequestHandler(ListResourcesRequestSchema, async () => ({
      resources: [...resources.values()].map((r) => ({
        uri: r.uri,
        name: r.name,
        description: r.description,
        mimeType: r.mimeType ?? 'application/json',
      })),
    }));

    server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
      const res = resources.get(req.params.uri);
      if (!res) throw new Error(`Resource not found: ${req.params.uri}`);
      const text = await res.read(principal);
      return {
        contents: [{ uri: res.uri, mimeType: res.mimeType ?? 'application/json', text }],
      };
    });

    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    await server.connect(transport);
    try {
      const response = await transport.handleRequest(c.req.raw);
      const merged = new Headers(response.headers);
      for (const [k, v] of Object.entries(corsHeaders)) merged.set(k, v);
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: merged,
      });
    } finally {
      await server.close().catch(() => undefined);
    }
  });

  host.provide('protocol.mcp', service);
  host.log.info(`MCP Streamable HTTP server ready at ${service.getEndpointUrl()}`);
}
