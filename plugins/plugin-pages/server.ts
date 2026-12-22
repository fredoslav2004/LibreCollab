export function apply(_ctx: unknown, host: any) {
  const content = host.require('protocol.content');
  const mcp = host.get('protocol.mcp');

  if (mcp) {
    const disposers = [
      mcp.registerTool({
        name: 'content_list',
        pluginId: host.pluginId,
        permission: 'content.read',
        description: 'List format-agnostic items stored in protocol.content, optionally filtered by workspaceId (top-level space like "experimenting" or "real"), space (folder), mediaType, or search query.',
        inputSchema: {
          type: 'object',
          properties: {
            workspaceId: { type: 'string' },
            space: { type: 'string' },
            mediaType: { type: 'string' },
            search: { type: 'string' },
          },
        },
        handler: async (args: any) => ({
          items: await content.list({
            workspaceId: args.workspaceId,
            space: args.space,
            mediaType: args.mediaType,
            search: args.search,
          }),
          spaces: await content.listSpaces(args.workspaceId),
        }),
      }),
      mcp.registerTool({
        name: 'content_get',
        pluginId: host.pluginId,
        permission: 'content.read',
        description: 'Get a content item by id, "space/slug", or "workspaceId/space/slug", including its links.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            workspaceId: { type: 'string' },
          },
          required: ['id'],
        },
        handler: async (args: any) => {
          const item = await content.get(String(args.id), args.workspaceId);
          if (!item) throw new Error(`Content item "${args.id}" not found`);
          return { item, links: await content.listLinks(item.id) };
        },
      }),
      mcp.registerTool({
        name: 'content_create',
        pluginId: host.pluginId,
        permission: 'content.write',
        description: 'Create a new content item in any mediaType (text/markdown, text/vnd.mermaid, text/vnd.plantuml, application/json, etc.). Defaults to the default top-level space ("experimenting").',
        inputSchema: {
          type: 'object',
          properties: {
            workspaceId: { type: 'string' },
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
        description: 'Update an existing content item (creates a new revision). Optionally pass workspaceId to move it between top-level spaces.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            workspaceId: { type: 'string' },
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
        description: 'Move a content item to trash (or permanently delete when permanent=true).',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            permanent: { type: 'boolean' },
          },
          required: ['id'],
        },
        handler: async (args: any) => ({
          ok: await content.delete(String(args.id), { permanent: Boolean(args.permanent) }),
        }),
      }),
      mcp.registerTool({
        name: 'content_restore',
        pluginId: host.pluginId,
        permission: 'content.delete',
        description: 'Restore a trashed content item by id.',
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
        handler: async (args: any) => {
          const item = await content.restore(String(args.id));
          if (!item) throw new Error(`Content item "${args.id}" not found in trash`);
          return { item };
        },
      }),
      mcp.registerTool({
        name: 'content_duplicate',
        pluginId: host.pluginId,
        permission: 'content.write',
        description: 'Duplicate an existing content item with a unique slug.',
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
        handler: async (args: any, principal: any) => ({
          item: await content.duplicate(String(args.id), principal?.email ?? 'mcp'),
        }),
      }),
      mcp.registerTool({
        name: 'content_trash_list',
        pluginId: host.pluginId,
        permission: 'content.read',
        description: 'List soft-deleted content items currently in Trash.',
        inputSchema: {
          type: 'object',
          properties: { workspaceId: { type: 'string' } },
        },
        handler: async (args: any) => ({
          items: await content.list({ workspaceId: args.workspaceId, onlyTrash: true }),
        }),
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
    host.log.info('Registered 10 content MCP tools');
  }
}
