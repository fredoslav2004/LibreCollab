import crypto from 'node:crypto';

export interface ContentItem {
  id: string;
  workspaceId: string;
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
  deletedAt: string | null;
}

function normalizeWorkspaceId(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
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

function inferMediaType(bodyText?: string | null): string {
  const trimmed = String(bodyText || '').trim();
  if (!trimmed) return 'text/markdown';
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('@startuml') ||
    lower.startsWith('@startmindmap') ||
    lower.startsWith('@startgantt') ||
    lower.startsWith('@startjson')
  ) {
    return 'text/vnd.plantuml';
  }
  if (
    /^(flowchart\s|graph\s|sequenceDiagram\b|classDiagram\b|stateDiagram\b|erDiagram\b|gantt\b|pie\b)/i.test(trimmed)
  ) {
    return 'text/vnd.mermaid';
  }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed);
      return 'application/json';
    } catch {
      // not valid JSON
    }
  }
  if (lower.startsWith('<!doctype html') || lower.startsWith('<html')) {
    return 'text/html';
  }
  return 'text/markdown';
}

function inferTitle(bodyText?: string | null, slug?: string): string {
  const lines = String(bodyText || '').split(/\r?\n/);
  for (const raw of lines) {
    let line = raw.trim();
    if (!line) continue;
    line = line
      .replace(/^#+\s*/, '')
      .replace(/^%%\s*/, '')
      .replace(/^title\s+/i, '')
      .trim();
    if (!line || /^@start\w+/i.test(line)) continue;
    return line.slice(0, 80);
  }
  const cleanSlug = (slug || '').trim();
  return cleanSlug || 'Untitled';
}

async function pickUniqueSlug(client: any, workspaceId: string, space: string, baseSlug: string): Promise<string> {
  const res = await client.query(
    `SELECT slug FROM lc_content_items
     WHERE workspace_id = $1 AND space = $2 AND (slug = $3 OR slug LIKE $4)`,
    [workspaceId, space, baseSlug, `${baseSlug}-%`],
  );
  const used = new Set<string>(res.rows.map((r: any) => String(r.slug)));
  if (!used.has(baseSlug)) return baseSlug;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${baseSlug}-${i}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${baseSlug.slice(0, 71)}-${crypto.randomUUID().slice(0, 8)}`;
}

function mapRow(r: any): ContentItem {
  return {
    id: r.id,
    workspaceId: r.workspace_id || 'experimenting',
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
    deletedAt: r.deleted_at ?? null,
  };
}

export async function apply(_ctx: unknown, host: any) {
  const pg = host.require('storage.postgres');
  const events = host.get('protocol.events');
  const identity = host.get('protocol.identity');
  const spaces = host.get('protocol.spaces');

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
    {
      id: '002_content_workspace_spaces',
      sql: `
        ALTER TABLE lc_content_items
          ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'experimenting';
        CREATE INDEX IF NOT EXISTS lc_content_workspace_idx ON lc_content_items(workspace_id);
        DO $$
        BEGIN
          IF EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = 'lc_content_items_space_slug_key'
              AND conrelid = 'lc_content_items'::regclass
          ) THEN
            ALTER TABLE lc_content_items DROP CONSTRAINT lc_content_items_space_slug_key;
          END IF;
        END $$;
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = 'lc_content_items_workspace_space_slug_key'
              AND conrelid = 'lc_content_items'::regclass
          ) THEN
            ALTER TABLE lc_content_items
              ADD CONSTRAINT lc_content_items_workspace_space_slug_key UNIQUE (workspace_id, space, slug);
          END IF;
        END $$;
      `,
    },
    {
      id: '003_content_trash',
      sql: `
        ALTER TABLE lc_content_items
          ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
        CREATE INDEX IF NOT EXISTS lc_content_deleted_idx
          ON lc_content_items(workspace_id, deleted_at);
      `,
    },
  ]);

  const publish = (topic: string, payload: unknown) => {
    if (events) void events.publish(topic, payload).catch(() => undefined);
  };

  const service = {
    async list(filter?: { workspaceId?: string; space?: string; mediaType?: string; search?: string; includeTrash?: boolean; onlyTrash?: boolean }): Promise<ContentItem[]> {
      const conds: string[] = [];
      const params: unknown[] = [];
      if (filter?.onlyTrash) {
        conds.push('deleted_at IS NOT NULL');
      } else if (!filter?.includeTrash) {
        conds.push('deleted_at IS NULL');
      }
      if (filter?.workspaceId && filter.workspaceId !== 'all') {
        params.push(normalizeWorkspaceId(filter.workspaceId));
        conds.push(`workspace_id = $${params.length}`);
      }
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
      const orderBy = filter?.onlyTrash ? 'ORDER BY deleted_at DESC' : 'ORDER BY updated_at DESC';
      const res = await pg.query(
        `SELECT * FROM lc_content_items ${where} ${orderBy}`,
        params,
      );
      return res.rows.map(mapRow);
    },
    async listSpaces(workspaceId?: string): Promise<Array<{ space: string; count: number }>> {
      if (workspaceId && workspaceId !== 'all') {
        const res = await pg.query(
          'SELECT space, COUNT(*)::int AS count FROM lc_content_items WHERE workspace_id = $1 AND deleted_at IS NULL GROUP BY space ORDER BY space ASC',
          [normalizeWorkspaceId(workspaceId)],
        );
        return res.rows;
      }
      const res = await pg.query(
        'SELECT space, COUNT(*)::int AS count FROM lc_content_items WHERE deleted_at IS NULL GROUP BY space ORDER BY space ASC',
      );
      return res.rows;
    },
    async get(idOrRef: string, workspaceId?: string, includeTrash = false): Promise<ContentItem | null> {
      const trashFilter = includeTrash ? '' : 'AND deleted_at IS NULL';
      let res = await pg.query(`SELECT * FROM lc_content_items WHERE id = $1 ${trashFilter}`, [idOrRef]);
      if (res.rowCount === 0 && idOrRef.includes('/')) {
        const parts = idOrRef.split('/');
        if (parts.length === 3) {
          res = await pg.query(
            `SELECT * FROM lc_content_items WHERE workspace_id = $1 AND space = $2 AND slug = $3 ${trashFilter}`,
            [normalizeWorkspaceId(parts[0]), parts[1], parts[2]],
          );
        } else if (parts.length === 2) {
          if (workspaceId && workspaceId !== 'all') {
            res = await pg.query(
              `SELECT * FROM lc_content_items WHERE workspace_id = $1 AND space = $2 AND slug = $3 ${trashFilter}`,
              [normalizeWorkspaceId(workspaceId), parts[0], parts[1]],
            );
          } else {
            res = await pg.query(
              `SELECT * FROM lc_content_items
               WHERE space = $1 AND slug = $2 ${trashFilter}
               ORDER BY (workspace_id = 'experimenting') DESC, updated_at DESC
               LIMIT 1`,
              [parts[0], parts[1]],
            );
          }
        }
      }
      return res.rowCount > 0 ? mapRow(res.rows[0]) : null;
    },
    async create(input: {
      workspaceId?: string;
      space?: string;
      slug?: string;
      title?: string;
      mediaType?: string;
      bodyText?: string | null;
      blobId?: string | null;
      metadata?: Record<string, unknown>;
      actor?: string | null;
      note?: string;
    }): Promise<ContentItem> {
      const id = crypto.randomUUID();
      const rawWs = input.workspaceId
        ? normalizeWorkspaceId(input.workspaceId)
        : spaces
          ? await spaces.getDefaultId()
          : 'experimenting';
      const workspaceId = rawWs && rawWs !== 'all' ? rawWs : 'experimenting';
      if (spaces) {
        await spaces.ensure(workspaceId);
      }
      const item = await pg.withTransaction(async (client: any) => {
        const explicitSpace = (input.space || '').trim().toLowerCase();
        let space = explicitSpace;
        const parentId = typeof input.metadata?.parentId === 'string' ? input.metadata.parentId.trim() : '';
        if (!space && parentId) {
          const parentRes = await client.query('SELECT space FROM lc_content_items WHERE id = $1', [parentId]);
          if (parentRes.rowCount > 0 && parentRes.rows[0].space) {
            space = String(parentRes.rows[0].space).trim().toLowerCase();
          }
        }
        if (!space) space = 'general';

        const mediaType = (input.mediaType || '').trim() || inferMediaType(input.bodyText);
        const explicitSlug = (input.slug || '').trim();
        const title = (input.title || '').trim() || inferTitle(input.bodyText, explicitSlug);
        const baseSlug = toSlug(explicitSlug || title);
        const slug = explicitSlug ? baseSlug : await pickUniqueSlug(client, workspaceId, space, baseSlug);

        const res = await client.query(
          `INSERT INTO lc_content_items (id, workspace_id, space, slug, title, media_type, body_text, blob_id, metadata, version, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, 1, $10, $10)
           RETURNING *`,
          [
            id,
            workspaceId,
            space,
            slug,
            title,
            mediaType,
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
      publish('content:created', {
        id: item.id,
        workspaceId: item.workspaceId,
        space: item.space,
        title: item.title,
        mediaType: item.mediaType,
      });
      return item;
    },
    async update(
      id: string,
      input: {
        workspaceId?: string;
        space?: string;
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
      const requestedWs =
        input.workspaceId !== undefined ? normalizeWorkspaceId(input.workspaceId) : undefined;
      if (requestedWs !== undefined && (!requestedWs || requestedWs === 'all')) {
        throw new Error(`Invalid workspaceId "${input.workspaceId}"`);
      }
      if (requestedWs && spaces) {
        await spaces.ensure(requestedWs);
      }
      const item = await pg.withTransaction(async (client: any) => {
        const cur = await client.query('SELECT * FROM lc_content_items WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
        if (cur.rowCount === 0) throw new Error(`Content item "${id}" not found`);
        const row = cur.rows[0];
        if (input.expectedVersion !== undefined && row.version !== input.expectedVersion) {
          throw new Error(`Version conflict: expected ${input.expectedVersion}, current is ${row.version}`);
        }
        const nextVersion = row.version + 1;
        const nextWs = requestedWs ?? row.workspace_id;
        const nextSpace =
          input.space !== undefined && input.space.trim()
            ? input.space.trim().toLowerCase()
            : row.space;
        const nextSlug =
          nextSpace !== row.space || nextWs !== row.workspace_id
            ? await pickUniqueSlug(client, nextWs, nextSpace, row.slug)
            : row.slug;
        const nextBody = input.bodyText !== undefined ? input.bodyText : row.body_text;
        const nextTitle =
          input.title !== undefined ? input.title.trim() || inferTitle(nextBody) : row.title;
        const nextMediaType =
          input.mediaType !== undefined ? input.mediaType.trim() || inferMediaType(nextBody) : row.media_type;
        const nextBlob = input.blobId !== undefined ? input.blobId : row.blob_id;
        const nextMeta = input.metadata !== undefined ? input.metadata : row.metadata;

        const upd = await client.query(
          `UPDATE lc_content_items
           SET workspace_id = $2, space = $3, slug = $4, title = $5, media_type = $6, body_text = $7, blob_id = $8, metadata = $9::jsonb,
               version = $10, updated_by = $11, updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [id, nextWs, nextSpace, nextSlug, nextTitle, nextMediaType, nextBody, nextBlob, JSON.stringify(nextMeta), nextVersion, input.actor ?? null],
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
      publish('content:updated', {
        id: item.id,
        workspaceId: item.workspaceId,
        space: item.space,
        title: item.title,
        version: item.version,
      });
      return item;
    },
    async delete(id: string, opts?: { permanent?: boolean }): Promise<boolean> {
      if (opts?.permanent) {
        const res = await pg.query('DELETE FROM lc_content_items WHERE id = $1 RETURNING workspace_id', [id]);
        if (res.rowCount > 0) {
          publish('content:deleted', { id, workspaceId: res.rows[0]?.workspace_id, permanent: true });
          return true;
        }
        return false;
      }
      const res = await pg.query(
        'UPDATE lc_content_items SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL RETURNING workspace_id',
        [id],
      );
      if (res.rowCount > 0) {
        publish('content:deleted', { id, workspaceId: res.rows[0]?.workspace_id, permanent: false });
        return true;
      }
      return false;
    },
    async restore(id: string): Promise<ContentItem | null> {
      const res = await pg.query(
        'UPDATE lc_content_items SET deleted_at = NULL, updated_at = NOW() WHERE id = $1 AND deleted_at IS NOT NULL RETURNING *',
        [id],
      );
      if (res.rowCount === 0) return null;
      const item = mapRow(res.rows[0]);
      publish('content:created', {
        id: item.id,
        workspaceId: item.workspaceId,
        space: item.space,
        title: item.title,
        mediaType: item.mediaType,
        restored: true,
      });
      return item;
    },
    async emptyTrash(workspaceId?: string): Promise<number> {
      if (workspaceId && workspaceId !== 'all') {
        const norm = normalizeWorkspaceId(workspaceId);
        const res = await pg.query(
          'DELETE FROM lc_content_items WHERE deleted_at IS NOT NULL AND workspace_id = $1',
          [norm],
        );
        if ((res.rowCount ?? 0) > 0) publish('content:deleted', { workspaceId: norm, emptiedTrash: true });
        return res.rowCount ?? 0;
      }
      const res = await pg.query('DELETE FROM lc_content_items WHERE deleted_at IS NOT NULL');
      if ((res.rowCount ?? 0) > 0) publish('content:deleted', { emptiedTrash: true });
      return res.rowCount ?? 0;
    },
    async duplicate(id: string, actor?: string | null): Promise<ContentItem> {
      const src = await service.get(id);
      if (!src) throw new Error(`Content item "${id}" not found`);
      const nextMeta = { ...(src.metadata || {}) };
      const copyTitle = src.title.endsWith(' (copy)') ? src.title : `${src.title} (copy)`;
      return service.create({
        workspaceId: src.workspaceId,
        space: src.space,
        title: copyTitle,
        mediaType: src.mediaType,
        bodyText: src.bodyText,
        blobId: src.blobId,
        metadata: nextMeta,
        actor: actor ?? null,
        note: `Duplicated from ${src.title}`,
      });
    },
    async bulkDelete(ids: string[], opts?: { permanent?: boolean }): Promise<string[]> {
      const uniqueIds = [...new Set(ids.map((x) => String(x || '').trim()).filter(Boolean))];
      if (uniqueIds.length === 0) return [];
      const res = opts?.permanent
        ? await pg.query('DELETE FROM lc_content_items WHERE id = ANY($1::text[]) RETURNING id, workspace_id', [uniqueIds])
        : await pg.query(
            'UPDATE lc_content_items SET deleted_at = NOW() WHERE id = ANY($1::text[]) AND deleted_at IS NULL RETURNING id, workspace_id',
            [uniqueIds],
          );
      const removed = res.rows.map((r: any) => String(r.id));
      for (const r of res.rows) {
        publish('content:deleted', { id: r.id, workspaceId: r.workspace_id, permanent: Boolean(opts?.permanent) });
      }
      return removed;
    },
    async bulkMove(
      ids: string[],
      target: { workspaceId?: string; space?: string; parentId?: string | null },
      actor?: string | null,
    ): Promise<ContentItem[]> {
      const uniqueIds = [...new Set(ids.map((x) => String(x || '').trim()).filter(Boolean))];
      const moved: ContentItem[] = [];
      for (const id of uniqueIds) {
        const cur = await service.get(id);
        if (!cur) continue;
        const nextMeta = { ...(cur.metadata || {}) };
        if (target.parentId !== undefined) {
          if (target.parentId === null || target.parentId === '') delete nextMeta.parentId;
          else if (target.parentId !== id) nextMeta.parentId = target.parentId;
        }
        const item = await service.update(id, {
          workspaceId: target.workspaceId,
          space: target.space,
          metadata: target.parentId !== undefined ? nextMeta : undefined,
          actor: actor ?? null,
          note: 'Moved',
        });
        moved.push(item);
      }
      return moved;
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

  // Check trash if empty (avoid duplicating welcome seed when user trashed everything)
  const existing = await service.list({ includeTrash: true });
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
    const rawWs = c.req.query('workspace') || c.req.query('workspaceId') || undefined;
    const workspaceId = rawWs && rawWs !== 'all' ? normalizeWorkspaceId(rawWs) : undefined;
    const items = await service.list({
      workspaceId,
      space: c.req.query('space') || undefined,
      mediaType: c.req.query('mediaType') || undefined,
      search: c.req.query('search') || undefined,
    });
    return c.json({ items, spaces: await service.listSpaces(workspaceId), workspaceId: workspaceId ?? null });
  });

  host.route('GET', '/api/content/trash', async (c: any) => {
    const check = await auth(c, 'content.read');
    if (!check.ok) return check.res;
    const rawWs = c.req.query('workspace') || c.req.query('workspaceId') || undefined;
    const workspaceId = rawWs && rawWs !== 'all' ? normalizeWorkspaceId(rawWs) : undefined;
    const items = await service.list({ workspaceId, onlyTrash: true });
    return c.json({ items });
  });

  host.route('POST', '/api/content/trash/empty', async (c: any) => {
    const check = await auth(c, 'content.delete');
    if (!check.ok) return check.res;
    const body = await c.req.json().catch(() => ({}));
    const rawWs = body.workspaceId ?? body.workspace ?? c.req.query('workspace') ?? undefined;
    const workspaceId = rawWs && rawWs !== 'all' ? normalizeWorkspaceId(String(rawWs)) : undefined;
    const count = await service.emptyTrash(workspaceId);
    return c.json({ ok: true, count });
  });

  host.route('POST', '/api/content/bulk-delete', async (c: any) => {
    const check = await auth(c, 'content.delete');
    if (!check.ok) return check.res;
    try {
      const body = await c.req.json();
      const ids = Array.isArray(body.ids) ? body.ids : [];
      const removed = await service.bulkDelete(ids, { permanent: Boolean(body.permanent) });
      return c.json({ ok: true, count: removed.length, ids: removed });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  host.route('POST', '/api/content/bulk-move', async (c: any) => {
    const check = await auth(c, 'content.write');
    if (!check.ok) return check.res;
    try {
      const body = await c.req.json();
      const ids = Array.isArray(body.ids) ? body.ids : [];
      const items = await service.bulkMove(
        ids,
        {
          workspaceId: body.workspaceId ?? body.workspace,
          space: body.space,
          parentId: body.parentId,
        },
        check.principal?.email ?? 'anonymous',
      );
      return c.json({ ok: true, count: items.length, items });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  host.route('GET', '/api/content/:id', async (c: any) => {
    const check = await auth(c, 'content.read');
    if (!check.ok) return check.res;
    const rawWs = c.req.query('workspace') || c.req.query('workspaceId') || undefined;
    const workspaceId = rawWs && rawWs !== 'all' ? normalizeWorkspaceId(rawWs) : undefined;
    const includeTrash = c.req.query('includeTrash') === '1' || c.req.query('includeTrash') === 'true';
    const item = await service.get(c.lcParams.id, workspaceId, includeTrash);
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
        workspaceId: body.workspaceId ?? body.workspace,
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
        workspaceId: body.workspaceId ?? body.workspace,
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
    const permanent = c.req.query('permanent') === '1' || c.req.query('permanent') === 'true';
    const ok = await service.delete(c.lcParams.id, { permanent });
    if (!ok) return c.json({ error: 'Not found' }, 404);
    return c.json({ ok: true, trashed: !permanent });
  });

  host.route('POST', '/api/content/:id/restore', async (c: any) => {
    const check = await auth(c, 'content.delete');
    if (!check.ok) return check.res;
    const item = await service.restore(c.lcParams.id);
    if (!item) return c.json({ error: 'Not found in trash' }, 404);
    return c.json({ item });
  });

  host.route('POST', '/api/content/:id/duplicate', async (c: any) => {
    const check = await auth(c, 'content.write');
    if (!check.ok) return check.res;
    try {
      const item = await service.duplicate(c.lcParams.id, check.principal?.email ?? 'anonymous');
      return c.json({ item }, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isNotFound = /not found/i.test(msg);
      if (!isNotFound) {
        host.log.error(`Failed to duplicate content "${c.lcParams.id}": ${msg}`);
      }
      return c.json({ error: msg }, isNotFound ? 404 : 500);
    }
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
