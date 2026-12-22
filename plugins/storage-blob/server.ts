import crypto from 'node:crypto';

export interface BlobRecord {
  id: string;
  sha256: string;
  mediaType: string;
  filename: string | null;
  size: number;
  createdAt: string;
}

export async function apply(_ctx: unknown, host: any) {
  const pg = host.require('storage.postgres');

  await pg.migrate('storage-blob', [
    {
      id: '001_blobs',
      sql: `
        CREATE TABLE IF NOT EXISTS lc_blobs (
          id TEXT PRIMARY KEY,
          sha256 TEXT NOT NULL,
          media_type TEXT NOT NULL,
          filename TEXT,
          size INTEGER NOT NULL,
          data BYTEA NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS lc_blobs_sha256_idx ON lc_blobs(sha256);
      `,
    },
  ]);

  const service = {
    async put(input: {
      data: Buffer | Uint8Array;
      mediaType: string;
      filename?: string | null;
    }): Promise<BlobRecord> {
      const buf = Buffer.isBuffer(input.data) ? input.data : Buffer.from(input.data);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      const existing = await pg.query(
        'SELECT id, sha256, media_type, filename, size, created_at FROM lc_blobs WHERE sha256 = $1 LIMIT 1',
        [sha256],
      );
      if (existing.rowCount > 0) {
        const r = existing.rows[0];
        return {
          id: r.id,
          sha256: r.sha256,
          mediaType: r.media_type,
          filename: r.filename,
          size: r.size,
          createdAt: r.created_at,
        };
      }
      const id = crypto.randomUUID();
      const res = await pg.query(
        `INSERT INTO lc_blobs (id, sha256, media_type, filename, size, data)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, sha256, media_type, filename, size, created_at`,
        [id, sha256, input.mediaType || 'application/octet-stream', input.filename ?? null, buf.length, buf],
      );
      const r = res.rows[0];
      return {
        id: r.id,
        sha256: r.sha256,
        mediaType: r.media_type,
        filename: r.filename,
        size: r.size,
        createdAt: r.created_at,
      };
    },
    async get(id: string): Promise<(BlobRecord & { data: Buffer }) | null> {
      const res = await pg.query(
        'SELECT id, sha256, media_type, filename, size, data, created_at FROM lc_blobs WHERE id = $1',
        [id],
      );
      if (res.rowCount === 0) return null;
      const r = res.rows[0];
      return {
        id: r.id,
        sha256: r.sha256,
        mediaType: r.media_type,
        filename: r.filename,
        size: r.size,
        data: r.data,
        createdAt: r.created_at,
      };
    },
    async delete(id: string): Promise<boolean> {
      const res = await pg.query('DELETE FROM lc_blobs WHERE id = $1', [id]);
      return res.rowCount > 0;
    },
  };

  host.provide('storage.blob', service);

  host.route('GET', '/api/blobs/:id', async (c: any) => {
    const guard = host.kernel.getAuthGuard();
    if (guard) {
      const p = await guard.authenticate(c.req.raw);
      if (!p || !guard.hasPermission(p, 'content.read')) {
        return c.json({ error: 'Unauthorized' }, p ? 403 : 401);
      }
    }
    const id = c.lcParams?.id ?? c.req.param('id');
    const blob = await service.get(id);
    if (!blob) return c.json({ error: 'Blob not found' }, 404);
    return new Response(new Uint8Array(blob.data), {
      status: 200,
      headers: {
        'Content-Type': blob.mediaType,
        'Content-Length': String(blob.size),
        'ETag': `"${blob.sha256}"`,
      },
    });
  });

  host.route('POST', '/api/blobs', async (c: any) => {
    const guard = host.kernel.getAuthGuard();
    if (guard) {
      const p = await guard.authenticate(c.req.raw);
      if (!p || !guard.hasPermission(p, 'content.write')) {
        return c.json({ error: 'Unauthorized' }, p ? 403 : 401);
      }
    }
    const contentType = c.req.header('content-type') || '';
    if (contentType.includes('multipart/form-data')) {
      const form = await c.req.formData();
      const file = form.get('file');
      if (!(file instanceof File)) return c.json({ error: 'Missing file field' }, 400);
      const buf = Buffer.from(await file.arrayBuffer());
      const rec = await service.put({ data: buf, mediaType: file.type || 'application/octet-stream', filename: file.name });
      return c.json({ blob: rec }, 201);
    }
    const buf = Buffer.from(await c.req.arrayBuffer());
    const rec = await service.put({
      data: buf,
      mediaType: contentType || 'application/octet-stream',
      filename: c.req.header('x-filename') || null,
    });
    return c.json({ blob: rec }, 201);
  });

  host.log.info('Blob store ready');
}
