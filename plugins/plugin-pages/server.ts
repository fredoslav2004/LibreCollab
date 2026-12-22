export function apply(_ctx: unknown, host: any) {
  const content = host.require('protocol.content');
  const mcp = host.get('protocol.mcp');

  if (mcp) {
    const disposers = [
      mcp.registerTool({
        name: 'content_list',
        pluginId: host.pluginId,
        permission: 'content.read',
        description: 'List format-agnostic items stored in protocol.content, optionally filtered by space, mediaType, or search query.',
        inputSchema: {
          type: 'object',
          properties: {
            space: { type: 'string' },
            mediaType: { type: 'string' },
            search: { type: 'string' },
          },
        },
        handler: async (args: any) => ({
          items: await content.list({
            space: args.space,
            mediaType: args.mediaType,
            search: args.search,
          }),
          spaces: await content.listSpaces(),
        }),
      }),
      mcp.registerTool({
        name: 'content_get',
        pluginId: host.pluginId,
        permission: 'content.read',
        description: 'Get a content item by id or "space/slug", including its links.',
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
        handler: async (args: any) => {
          const item = await content.get(String(args.id));
          if (!item) throw new Error(`Content item "${args.id}" not found`);
          return { item, links: await content.listLinks(item.id) };
        },
      }),
      mcp.registerTool({
        name: 'content_create',
        pluginId: host.pluginId,
        permission: 'content.write',
        description: 'Create a new content item in any mediaType (text/markdown, text/vnd.mermaid, text/vnd.plantuml, application/json, etc.).',
        inputSchema: {
          type: 'object',
          properties: {
            space: { type: 'string' },
            slug: { type: 'string' },
            title: { type: 'string' },
            mediaType: { type: 'string' },
            bodyText: { type: 'string' },
            metadata: { type: 'object' },
            note: { type: 'string' },
          },
          required: ['title', 'mediaType'],
        },
        handler: async (args: any, principal: any) => ({
          item: await content.create({
            ...args,
            actor: principal?.email ?? 'mcp',
          }),
        }),
      }),
      mcp.registerTool({
        name: 'content_update',
        pluginId: host.pluginId,
        permission: 'content.write',
        description: 'Update an existing content item (creates a new revision).',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            mediaType: { type: 'string' },
            bodyText: { type: 'string' },
            metadata: { type: 'object' },
            expectedVersion: { type: 'number' },
            note: { type: 'string' },
          },
          required: ['id'],
        },
        handler: async (args: any, principal: any) => {
          const { id, ...rest } = args;
          return {
            item: await content.update(String(id), {
              ...rest,
              actor: principal?.email ?? 'mcp',
            }),
          };
        },
      }),
      mcp.registerTool({
        name: 'content_delete',
        pluginId: host.pluginId,
        permission: 'content.delete',
        description: 'Delete a content item by id.',
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
        handler: async (args: any) => ({ ok: await content.delete(String(args.id)) }),
      }),
      mcp.registerTool({
        name: 'content_revisions',
        pluginId: host.pluginId,
        permission: 'content.read',
        description: 'List append-only revision history for a content item.',
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
        handler: async (args: any) => ({ revisions: await content.listRevisions(String(args.id)) }),
      }),
      mcp.registerTool({
        name: 'content_link',
        pluginId: host.pluginId,
        permission: 'content.write',
        description: 'Create a typed link between two content items.',
        inputSchema: {
          type: 'object',
          properties: {
            sourceId: { type: 'string' },
            targetId: { type: 'string' },
            relationType: { type: 'string' },
          },
          required: ['sourceId', 'targetId'],
        },
        handler: async (args: any) => ({ link: await content.addLink(args) }),
      }),
    ];
    host.effect(() => {
      for (const d of disposers) d();
    });
    host.log.info('Registered 7 content MCP tools');
  }
}
