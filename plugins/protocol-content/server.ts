import crypto from 'node:crypto';

export interface ContentItem {
  id: string;
  space: string;
  slug: string;
  title: string;
  mediaType: string;
  bodyText: string | null;
  blobId: string | null;
  metadata: Record<string, unknown>;
  version: number;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

function toSlug(input: string): string {
  return (
    input
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || crypto.randomUUID().slice(0, 8)
  );
}

function mapRow(r: any): ContentItem {
  return {
    id: r.id,
    space: r.space,
    slug: r.slug,
    title: r.title,
    mediaType: r.media_type,
    bodyText: r.body_text,
    blobId: r.blob_id,
    metadata: r.metadata ?? {},
    version: r.version,
    createdBy: r.created_by,
    updatedBy: r.updated_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function apply(_ctx: unknown, host: any) {
  const pg = host.require('storage.postgres');
  const events = host.get('protocol.events');
  const identity = host.get('protocol.identity');

  await pg.migrate('protocol-content', [
    {
      id: '001_content_tables',
      sql: `
        CREATE TABLE IF NOT EXISTS lc_content_items (
          id TEXT PRIMARY KEY,
          space TEXT NOT NULL DEFAULT 'general',
          slug TEXT NOT NULL,
          title TEXT NOT NULL,
          media_type TEXT NOT NULL,
          body_text TEXT,
          blob_id TEXT,
          metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
          version INTEGER NOT NULL DEFAULT 1,
          created_by TEXT,
          updated_by TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (space, slug)
        );
        CREATE INDEX IF NOT EXISTS lc_content_space_idx ON lc_content_items(space);
        CREATE INDEX IF NOT EXISTS lc_content_media_type_idx ON lc_content_items(media_type);
        CREATE TABLE IF NOT EXISTS lc_content_revisions (
          id TEXT PRIMARY KEY,
          item_id TEXT NOT NULL REFERENCES lc_content_items(id) ON DELETE CASCADE,
          version INTEGER NOT NULL,
          title TEXT NOT NULL,
          media_type TEXT NOT NULL,
          body_text TEXT,
          blob_id TEXT,
          metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
          author TEXT,
          note TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS lc_content_rev_item_idx ON lc_content_revisions(item_id, version DESC);
        CREATE TABLE IF NOT EXISTS lc_content_links (
          id TEXT PRIMARY KEY,
          source_id TEXT NOT NULL REFERENCES lc_content_items(id) ON DELETE CASCADE,
          target_id TEXT NOT NULL REFERENCES lc_content_items(id) ON DELETE CASCADE,
          relation_type TEXT NOT NULL DEFAULT 'references',
          metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (source_id, target_id, relation_type)
        );
      `,
    },
  ]);

  const publish = (topic: string, payload: unknown) => {
    if (events) void events.publish(topic, payload).catch(() => undefined);
  };

  const service = {
    async list(filter?: { space?: string; mediaType?: string; search?: string }): Promise<ContentItem[]> {
      const conds: string[] = [];
      const params: unknown[] = [];
      if (filter?.space) {
        params.push(filter.space);
        conds.push(`space = $${params.length}`);
      }
      if (filter?.mediaType) {
        params.push(filter.mediaType);
        conds.push(`media_type = $${params.length}`);
      }
      if (filter?.search) {
        params.push(`%${filter.search}%`);
        conds.push(`(title ILIKE $${params.length} OR slug ILIKE $${params.length} OR COALESCE(body_text,'') ILIKE $${params.length})`);
      }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const res = await pg.query(
        `SELECT * FROM lc_content_items ${where} ORDER BY updated_at DESC`,
        params,
      );
      return res.rows.map(mapRow);
    },
    async listSpaces(): Promise<Array<{ space: string; count: number }>> {
      const res = await pg.query(
        'SELECT space, COUNT(*)::int AS count FROM lc_content_items GROUP BY space ORDER BY space ASC',
      );
      return res.rows;
    },
    async get(idOrRef: string): Promise<ContentItem | null> {
      let res = await pg.query('SELECT * FROM lc_content_items WHERE id = $1', [idOrRef]);
      if (res.rowCount === 0 && idOrRef.includes('/')) {
        const [space, slug] = idOrRef.split('/', 2);
        res = await pg.query('SELECT * FROM lc_content_items WHERE space = $1 AND slug = $2', [space, slug]);
      }
      return res.rowCount > 0 ? mapRow(res.rows[0]) : null;
    },
    async create(input: {
      space?: string;
      slug?: string;
      title: string;
      mediaType: string;
      bodyText?: string | null;
      blobId?: string | null;
      metadata?: Record<string, unknown>;
      actor?: string | null;
      note?: string;
    }): Promise<ContentItem> {
      const id = crypto.randomUUID();
      const space = (input.space || 'general').trim().toLowerCase();
      const slug = toSlug(input.slug || input.title);
      const item = await pg.withTransaction(async (client: any) => {
        const res = await client.query(
          `INSERT INTO lc_content_items (id, space, slug, title, media_type, body_text, blob_id, metadata, version, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, 1, $9, $9)
           RETURNING *`,
          [
            id,
            space,
            slug,
            input.title.trim() || slug,
            input.mediaType.trim() || 'text/plain',
            input.bodyText ?? null,
            input.blobId ?? null,
            JSON.stringify(input.metadata ?? {}),
            input.actor ?? null,
          ],
        );
        await client.query(
          `INSERT INTO lc_content_revisions (id, item_id, version, title, media_type, body_text, blob_id, metadata, author, note)
           VALUES ($1, $2, 1, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
          [
            crypto.randomUUID(),
            id,
            res.rows[0].title,
            res.rows[0].media_type,
            res.rows[0].body_text,
            res.rows[0].blob_id,
            JSON.stringify(input.metadata ?? {}),
            input.actor ?? null,
            input.note ?? 'Created',
          ],
        );
        return mapRow(res.rows[0]);
      });
      publish('content:created', { id: item.id, space: item.space, title: item.title, mediaType: item.mediaType });
      return item;
    },
    async update(
      id: string,
      input: {
        title?: string;
        mediaType?: string;
        bodyText?: string | null;
        blobId?: string | null;
        metadata?: Record<string, unknown>;
        expectedVersion?: number;
        actor?: string | null;
        note?: string;
      },
    ): Promise<ContentItem> {
      const item = await pg.withTransaction(async (client: any) => {
        const cur = await client.query('SELECT * FROM lc_content_items WHERE id = $1 FOR UPDATE', [id]);
        if (cur.rowCount === 0) throw new Error(`Content item "${id}" not found`);
        const row = cur.rows[0];
        if (input.expectedVersion !== undefined && row.version !== input.expectedVersion) {
          throw new Error(`Version conflict: expected ${input.expectedVersion}, current is ${row.version}`);
        }
        const nextVersion = row.version + 1;
        const nextTitle = input.title !== undefined ? input.title : row.title;
        const nextMediaType = input.mediaType !== undefined ? input.mediaType : row.media_type;
        const nextBody = input.bodyText !== undefined ? input.bodyText : row.body_text;
        const nextBlob = input.blobId !== undefined ? input.blobId : row.blob_id;
        const nextMeta = input.metadata !== undefined ? input.metadata : row.metadata;

        const upd = await client.query(
          `UPDATE lc_content_items
           SET title = $2, media_type = $3, body_text = $4, blob_id = $5, metadata = $6::jsonb,
               version = $7, updated_by = $8, updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [id, nextTitle, nextMediaType, nextBody, nextBlob, JSON.stringify(nextMeta), nextVersion, input.actor ?? null],
        );
        await client.query(
          `INSERT INTO lc_content_revisions (id, item_id, version, title, media_type, body_text, blob_id, metadata, author, note)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)`,
          [
            crypto.randomUUID(),
            id,
            nextVersion,
            nextTitle,
            nextMediaType,
            nextBody,
            nextBlob,
            JSON.stringify(nextMeta),
            input.actor ?? null,
            input.note ?? `Updated to v${nextVersion}`,
          ],
        );
        return mapRow(upd.rows[0]);
      });
      publish('content:updated', { id: item.id, space: item.space, title: item.title, version: item.version });
      return item;
    },
    async delete(id: string): Promise<boolean> {
      const res = await pg.query('DELETE FROM lc_content_items WHERE id = $1', [id]);
      if (res.rowCount > 0) {
        publish('content:deleted', { id });
        return true;
      }
      return false;
    },
    async listRevisions(itemId: string) {
      const res = await pg.query(
        'SELECT * FROM lc_content_revisions WHERE item_id = $1 ORDER BY version DESC',
        [itemId],
      );
      return res.rows.map((r: any) => ({
        id: r.id,
        itemId: r.item_id,
        version: r.version,
        title: r.title,
        mediaType: r.media_type,
        bodyText: r.body_text,
        blobId: r.blob_id,
        metadata: r.metadata ?? {},
        author: r.author,
        note: r.note,
        createdAt: r.created_at,
      }));
    },
    async addLink(input: { sourceId: string; targetId: string; relationType?: string; metadata?: Record<string, unknown> }) {
      const res = await pg.query(
        `INSERT INTO lc_content_links (id, source_id, target_id, relation_type, metadata)
         VALUES ($1, $2, $3, $4, $5::jsonb)
         ON CONFLICT (source_id, target_id, relation_type) DO UPDATE SET metadata = EXCLUDED.metadata
         RETURNING *`,
        [
          crypto.randomUUID(),
          input.sourceId,
          input.targetId,
          input.relationType || 'references',
          JSON.stringify(input.metadata ?? {}),
        ],
      );
      return res.rows[0];
    },
    async listLinks(itemId: string) {
      const res = await pg.query(
        `SELECT l.*, s.title AS source_title, t.title AS target_title
         FROM lc_content_links l
         JOIN lc_content_items s ON s.id = l.source_id
         JOIN lc_content_items t ON t.id = l.target_id
         WHERE l.source_id = $1 OR l.target_id = $1`,
        [itemId],
      );
      return res.rows;
    },
  };

  // Seed one welcoming format-agnostic starter item if empty
  const existing = await service.list();
  if (existing.length === 0) {
    await service.create({
      space: 'general',
      slug: 'welcome',
      title: 'Welcome to LibreCollab',
      mediaType: 'text/markdown',
      actor: 'system',
      note: 'Initial seed',
      bodyText: [
        '# Welcome to LibreCollab',
        '',
        'This instance runs a **pure capability kernel** powered by Cordis. Every feature—storage adapters, identity, RBAC roles, this content store, renderers, pages, and MCP—is a hot-swappable plugin.',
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
        'Try editing this page, creating a `text/vnd.mermaid` or `text/vnd.plantuml` or `application/json` item, or connecting an AI agent over `/mcp` to build new plugins live without rebuilding the container.',
      ].join('\n'),
    });
  }

  host.provide('protocol.content', service);

  const auth = async (c: any, perm: string) => {
    if (!identity) return { ok: true, principal: null };
    const p = await identity.authenticate(c.req.raw);
    if (!p || !identity.hasPermission(p, perm)) {
      return { ok: false, res: c.json({ error: 'Forbidden' }, p ? 403 : 401) };
    }
    return { ok: true, principal: p };
  };

  host.route('GET', '/api/content', async (c: any) => {
    const check = await auth(c, 'content.read');
    if (!check.ok) return check.res;
    const items = await service.list({
      space: c.req.query('space') || undefined,
      mediaType: c.req.query('mediaType') || undefined,
      search: c.req.query('search') || undefined,
    });
    return c.json({ items, spaces: await service.listSpaces() });
  });

  host.route('GET', '/api/content/:id', async (c: any) => {
    const check = await auth(c, 'content.read');
    if (!check.ok) return check.res;
    const item = await service.get(c.lcParams.id);
    if (!item) return c.json({ error: 'Not found' }, 404);
    const links = await service.listLinks(item.id);
    return c.json({ item, links });
  });

  host.route('POST', '/api/content', async (c: any) => {
    const check = await auth(c, 'content.write');
    if (!check.ok) return check.res;
    try {
      const body = await c.req.json();
      const item = await service.create({
        ...body,
        actor: check.principal?.email ?? 'anonymous',
      });
      return c.json({ item }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  host.route('PUT', '/api/content/:id', async (c: any) => {
    const check = await auth(c, 'content.write');
    if (!check.ok) return check.res;
    try {
      const body = await c.req.json();
      const item = await service.update(c.lcParams.id, {
        ...body,
        actor: check.principal?.email ?? 'anonymous',
      });
      return c.json({ item });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  host.route('DELETE', '/api/content/:id', async (c: any) => {
    const check = await auth(c, 'content.delete');
    if (!check.ok) return check.res;
    const ok = await service.delete(c.lcParams.id);
    if (!ok) return c.json({ error: 'Not found' }, 404);
    return c.json({ ok: true });
  });

  host.route('GET', '/api/content/:id/revisions', async (c: any) => {
    const check = await auth(c, 'content.read');
    if (!check.ok) return check.res;
    return c.json({ revisions: await service.listRevisions(c.lcParams.id) });
  });

  host.route('POST', '/api/content/:id/links', async (c: any) => {
    const check = await auth(c, 'content.write');
    if (!check.ok) return check.res;
    const body = await c.req.json();
    const link = await service.addLink({
      sourceId: c.lcParams.id,
      targetId: String(body.targetId),
      relationType: body.relationType ? String(body.relationType) : 'references',
      metadata: body.metadata,
    });
    return c.json({ link }, 201);
  });

  host.log.info('Format-agnostic content protocol ready');
}
