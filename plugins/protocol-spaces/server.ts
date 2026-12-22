export interface SpaceRecord {
  id: string;
  name: string;
  description: string;
  isDefault: boolean;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
}

const DEFAULT_SPACES = [
  {
    id: 'experimenting',
    name: 'Experimenting',
    description: 'Sandbox, demo, and test content',
    isDefault: true,
  },
  {
    id: 'real',
    name: 'Real',
    description: 'Clean workspace for real content',
    isDefault: false,
  },
];

function normalizeSpaceId(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function mapRow(r: any, countMap: Map<string, number>): SpaceRecord {
  return {
    id: r.id,
    name: r.name,
    description: r.description ?? '',
    isDefault: Boolean(r.is_default),
    itemCount: countMap.get(r.id) ?? 0,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function apply(_ctx: unknown, host: any) {
  const pg = host.require('storage.postgres');
  const identity = host.get('protocol.identity');
  const events = host.get('protocol.events');
  const mcp = host.get('protocol.mcp');

  await pg.migrate('protocol-spaces', [
    {
      id: '001_spaces_table',
      sql: `
        CREATE TABLE IF NOT EXISTS lc_spaces (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          is_default BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS lc_spaces_single_default_idx
          ON lc_spaces (is_default)
          WHERE is_default = TRUE;
      `,
    },
  ]);

  // Seed default spaces once when table is empty
  const countRes = await pg.query('SELECT COUNT(*)::int AS cnt FROM lc_spaces');
  if ((countRes.rows[0]?.cnt ?? 0) === 0) {
    await pg.withTransaction(async (client: any) => {
      for (const s of DEFAULT_SPACES) {
        await client.query(
          `INSERT INTO lc_spaces (id, name, description, is_default)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (id) DO NOTHING`,
          [s.id, s.name, s.description, s.isDefault],
        );
      }
    });
  }

  const publish = (topic: string, payload: unknown) => {
    if (events) void events.publish(topic, payload).catch(() => undefined);
  };

  const hasColumn = async (
    q: { query: (sql: string, params?: unknown[]) => Promise<any> },
    col: string,
  ): Promise<boolean> => {
    const res = await q.query(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'lc_content_items'
           AND column_name = $1
       ) AS has_col`,
      [col],
    );
    return Boolean(res.rows[0]?.has_col);
  };

  const hasWorkspaceColumn = (q: { query: (sql: string, params?: unknown[]) => Promise<any> }) =>
    hasColumn(q, 'workspace_id');

  const loadItemCounts = async (): Promise<Map<string, number>> => {
    const map = new Map<string, number>();
    if (!(await hasWorkspaceColumn(pg))) return map;
    const hasDeletedAt = await hasColumn(pg, 'deleted_at');
    const res = await pg.query(
      `SELECT workspace_id, COUNT(*)::int AS count FROM lc_content_items${hasDeletedAt ? ' WHERE deleted_at IS NULL' : ''} GROUP BY workspace_id`,
    );
    for (const r of res.rows) {
      map.set(String(r.workspace_id), Number(r.count) || 0);
    }
    return map;
  };

  const service = {
    async list(): Promise<SpaceRecord[]> {
      const [res, counts] = await Promise.all([
        pg.query('SELECT * FROM lc_spaces ORDER BY is_default DESC, name ASC, id ASC'),
        loadItemCounts(),
      ]);
      return res.rows.map((r: any) => mapRow(r, counts));
    },

    async get(id: string): Promise<SpaceRecord | null> {
      const norm = normalizeSpaceId(id);
      if (!norm) return null;
      const [res, counts] = await Promise.all([
        pg.query('SELECT * FROM lc_spaces WHERE id = $1', [norm]),
        loadItemCounts(),
      ]);
      return res.rowCount > 0 ? mapRow(res.rows[0], counts) : null;
    },

    async getDefaultId(): Promise<string> {
      const res = await pg.query(
        'SELECT id FROM lc_spaces ORDER BY is_default DESC, created_at ASC, id ASC LIMIT 1',
      );
      return res.rows[0]?.id ?? 'experimenting';
    },

    async ensure(id: string, name?: string): Promise<SpaceRecord> {
      const norm = normalizeSpaceId(id);
      if (!norm || norm === 'all') {
        throw new Error(`Invalid space id "${id}"`);
      }
      const existing = await pg.query('SELECT * FROM lc_spaces WHERE id = $1', [norm]);
      if (existing.rowCount > 0) {
        const counts = await loadItemCounts();
        return mapRow(existing.rows[0], counts);
      }
      const label = (name || norm.replace(/-/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())).trim() || norm;
      await pg.query(
        `INSERT INTO lc_spaces (id, name, description, is_default)
         VALUES ($1, $2, '', FALSE)
         ON CONFLICT (id) DO NOTHING`,
        [norm, label],
      );
      const res = await pg.query('SELECT * FROM lc_spaces WHERE id = $1', [norm]);
      const counts = await loadItemCounts();
      return mapRow(res.rows[0], counts);
    },

    async create(input: { id?: string; name: string; description?: string; isDefault?: boolean }): Promise<SpaceRecord> {
      const name = String(input.name || '').trim();
      if (!name) throw new Error('Space name is required');
      const id = normalizeSpaceId(input.id || name);
      if (!id) throw new Error('Valid space id is required');
      if (id === 'all') throw new Error('Space id "all" is reserved');
      const description = String(input.description || '').trim();
      const setDefault = Boolean(input.isDefault);

      const row = await pg.withTransaction(async (client: any) => {
        const dup = await client.query('SELECT 1 FROM lc_spaces WHERE id = $1', [id]);
        if (dup.rowCount > 0) {
          const err = new Error(`Space "${id}" already exists`) as Error & { status?: number };
          err.status = 409;
          throw err;
        }
        const totalRes = await client.query('SELECT COUNT(*)::int AS cnt FROM lc_spaces');
        const makeDefault = setDefault || (totalRes.rows[0]?.cnt ?? 0) === 0;
        if (makeDefault) {
          await client.query('UPDATE lc_spaces SET is_default = FALSE WHERE is_default = TRUE');
        }
        const ins = await client.query(
          `INSERT INTO lc_spaces (id, name, description, is_default)
           VALUES ($1, $2, $3, $4)
           RETURNING *`,
          [id, name, description, makeDefault],
        );
        return ins.rows[0];
      });

      const record = mapRow(row, await loadItemCounts());
      publish('space:created', { id: record.id, name: record.name, isDefault: record.isDefault });
      return record;
    },

    async update(
      id: string,
      input: { name?: string; description?: string; isDefault?: boolean },
    ): Promise<SpaceRecord> {
      const norm = normalizeSpaceId(id);
      const row = await pg.withTransaction(async (client: any) => {
        const cur = await client.query('SELECT * FROM lc_spaces WHERE id = $1 FOR UPDATE', [norm]);
        if (cur.rowCount === 0) {
          const err = new Error(`Space "${id}" not found`) as Error & { status?: number };
          err.status = 404;
          throw err;
        }
        const existing = cur.rows[0];
        const nextName = input.name !== undefined ? String(input.name).trim() : existing.name;
        if (!nextName) throw new Error('Space name cannot be empty');
        const nextDesc = input.description !== undefined ? String(input.description).trim() : existing.description;
        let nextDefault = Boolean(existing.is_default);
        if (input.isDefault === true && !existing.is_default) {
          await client.query('UPDATE lc_spaces SET is_default = FALSE WHERE is_default = TRUE');
          nextDefault = true;
        }
        const upd = await client.query(
          `UPDATE lc_spaces
           SET name = $2, description = $3, is_default = $4, updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [norm, nextName, nextDesc, nextDefault],
        );
        return upd.rows[0];
      });

      const record = mapRow(row, await loadItemCounts());
      publish('space:updated', { id: record.id, name: record.name, isDefault: record.isDefault });
      return record;
    },

    async delete(id: string, opts?: { moveTo?: string; force?: boolean }): Promise<boolean> {
      const norm = normalizeSpaceId(id);
      const deleted = await pg.withTransaction(async (client: any) => {
        const cur = await client.query('SELECT * FROM lc_spaces WHERE id = $1 FOR UPDATE', [norm]);
        if (cur.rowCount === 0) return false;

        const totalRes = await client.query('SELECT COUNT(*)::int AS cnt FROM lc_spaces');
        if ((totalRes.rows[0]?.cnt ?? 0) <= 1) {
          const err = new Error('Cannot delete the last remaining space') as Error & { status?: number };
          err.status = 400;
          throw err;
        }

        if (await hasWorkspaceColumn(client)) {
          const hasDeletedAt = await hasColumn(client, 'deleted_at');
          const activeFilter = hasDeletedAt ? ' AND deleted_at IS NULL' : '';
          const cntRes = await client.query(
            `SELECT COUNT(*)::int AS cnt FROM lc_content_items WHERE workspace_id = $1${activeFilter}`,
            [norm],
          );
          const itemCnt = cntRes.rows[0]?.cnt ?? 0;
          if (itemCnt > 0) {
            if (opts?.moveTo) {
              const target = normalizeSpaceId(opts.moveTo);
              if (!target || target === norm) {
                const err = new Error('Choose a different destination space') as Error & { status?: number };
                err.status = 400;
                throw err;
              }
              const targetRow = await client.query('SELECT id FROM lc_spaces WHERE id = $1', [target]);
              if (targetRow.rowCount === 0) {
                const err = new Error(`Destination space "${target}" not found`) as Error & { status?: number };
                err.status = 404;
                throw err;
              }
              const srcItems = await client.query(
                `SELECT id, space, slug FROM lc_content_items WHERE workspace_id = $1${activeFilter}`,
                [norm],
              );
              for (const row of srcItems.rows) {
                const usedRes = await client.query(
                  'SELECT slug FROM lc_content_items WHERE workspace_id = $1 AND space = $2 AND (slug = $3 OR slug LIKE $4)',
                  [target, row.space, row.slug, `${row.slug}-%`],
                );
                const used = new Set<string>(usedRes.rows.map((u: any) => String(u.slug)));
                let nextSlug = String(row.slug);
                if (used.has(nextSlug)) {
                  for (let i = 2; i < 1000; i++) {
                    if (!used.has(`${row.slug}-${i}`)) {
                      nextSlug = `${row.slug}-${i}`;
                      break;
                    }
                  }
                }
                await client.query(
                  'UPDATE lc_content_items SET workspace_id = $2, slug = $3, updated_at = NOW() WHERE id = $1',
                  [row.id, target, nextSlug],
                );
              }
              if (hasDeletedAt) {
                await client.query('DELETE FROM lc_content_items WHERE workspace_id = $1 AND deleted_at IS NOT NULL', [norm]);
              }
            } else if (opts?.force) {
              await client.query('DELETE FROM lc_content_items WHERE workspace_id = $1', [norm]);
            } else {
              const err = new Error(
                `Cannot delete space "${norm}" because it still contains ${itemCnt} item(s).`,
              ) as Error & { status?: number; itemCount?: number };
              err.status = 409;
              err.itemCount = itemCnt;
              throw err;
            }
          } else if (hasDeletedAt) {
            // Also purge trashed-only remnants so space removal is clean
            await client.query('DELETE FROM lc_content_items WHERE workspace_id = $1 AND deleted_at IS NOT NULL', [norm]);
          }
        }

        const wasDefault = Boolean(cur.rows[0].is_default);
        await client.query('DELETE FROM lc_spaces WHERE id = $1', [norm]);
        if (wasDefault) {
          const next = await client.query(
            'SELECT id FROM lc_spaces ORDER BY created_at ASC, id ASC LIMIT 1',
          );
          if (next.rows[0]?.id) {
            await client.query('UPDATE lc_spaces SET is_default = TRUE WHERE id = $1', [next.rows[0].id]);
          }
        }
        return true;
      });

      if (deleted) {
        publish('space:deleted', { id: norm, moveTo: opts?.moveTo || null, force: Boolean(opts?.force) });
        if (opts?.moveTo || opts?.force) publish('content:updated', { workspaceId: norm });
      }
      return deleted;
    },
  };

  host.provide('protocol.spaces', service);

  const auth = async (c: any, perm: string) => {
    if (!identity) return { ok: true, principal: null };
    const p = await identity.authenticate(c.req.raw);
    if (!p || !identity.hasPermission(p, perm)) {
      return { ok: false, res: c.json({ error: 'Forbidden' }, p ? 403 : 401) };
    }
    return { ok: true, principal: p };
  };

  host.route('GET', '/api/spaces', async (c: any) => {
    const check = await auth(c, 'content.read');
    if (!check.ok) return check.res;
    const [spaces, defaultSpaceId] = await Promise.all([service.list(), service.getDefaultId()]);
    return c.json({ spaces, defaultSpaceId });
  });

  host.route('GET', '/api/spaces/:id', async (c: any) => {
    const check = await auth(c, 'content.read');
    if (!check.ok) return check.res;
    const space = await service.get(c.lcParams.id);
    if (!space) return c.json({ error: 'Not found' }, 404);
    return c.json({ space });
  });

  host.route('POST', '/api/spaces', async (c: any) => {
    const check = await auth(c, 'content.write');
    if (!check.ok) return check.res;
    try {
      const body = await c.req.json();
      const space = await service.create(body);
      return c.json({ space }, 201);
    } catch (err: any) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, err?.status ?? 400);
    }
  });

  host.route('PUT', '/api/spaces/:id', async (c: any) => {
    const check = await auth(c, 'content.write');
    if (!check.ok) return check.res;
    try {
      const body = await c.req.json();
      const space = await service.update(c.lcParams.id, body);
      return c.json({ space });
    } catch (err: any) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, err?.status ?? 400);
    }
  });

  host.route('DELETE', '/api/spaces/:id', async (c: any) => {
    const check = await auth(c, 'content.delete');
    if (!check.ok) return check.res;
    try {
      const moveTo = c.req.query('moveTo') || undefined;
      const force = c.req.query('force') === '1' || c.req.query('force') === 'true';
      const ok = await service.delete(c.lcParams.id, { moveTo, force });
      if (!ok) return c.json({ error: 'Not found' }, 404);
      return c.json({ ok: true });
    } catch (err: any) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err), itemCount: err?.itemCount },
        err?.status ?? 400,
      );
    }
  });

  if (mcp) {
    const disposers = [
      mcp.registerTool({
        name: 'space_list',
        pluginId: host.pluginId,
        permission: 'content.read',
        description: 'List all top-level workspace spaces (e.g. experimenting, real) with item counts.',
        inputSchema: { type: 'object', properties: {} },
        handler: async () => ({
          spaces: await service.list(),
          defaultSpaceId: await service.getDefaultId(),
        }),
      }),
      mcp.registerTool({
        name: 'space_get',
        pluginId: host.pluginId,
        permission: 'content.read',
        description: 'Get details for a single top-level workspace space by id.',
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
        handler: async (args: any) => {
          const space = await service.get(String(args.id));
          if (!space) throw new Error(`Space "${args.id}" not found`);
          return { space };
        },
      }),
      mcp.registerTool({
        name: 'space_create',
        pluginId: host.pluginId,
        permission: 'content.write',
        description: 'Create a new top-level workspace space.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
            isDefault: { type: 'boolean' },
          },
          required: ['name'],
        },
        handler: async (args: any) => ({ space: await service.create(args) }),
      }),
      mcp.registerTool({
        name: 'space_update',
        pluginId: host.pluginId,
        permission: 'content.write',
        description: 'Update a top-level workspace space name, description, or default flag.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
            isDefault: { type: 'boolean' },
          },
          required: ['id'],
        },
        handler: async (args: any) => {
          const { id, ...rest } = args;
          return { space: await service.update(String(id), rest) };
        },
      }),
      mcp.registerTool({
        name: 'space_delete',
        pluginId: host.pluginId,
        permission: 'content.delete',
        description: 'Delete a top-level workspace space. For non-empty spaces, pass moveTo (target space id) or force=true.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            moveTo: { type: 'string' },
            force: { type: 'boolean' },
          },
          required: ['id'],
        },
        handler: async (args: any) => ({
          ok: await service.delete(String(args.id), { moveTo: args.moveTo, force: Boolean(args.force) }),
        }),
      }),
    ];
    host.effect(() => {
      for (const d of disposers) d();
    });
    host.log.info('Registered 5 spaces MCP tools');
  }

  host.log.info('Workspace spaces protocol ready');
}
