import pg from 'pg';

const { Pool } = pg;

export interface PostgresService {
  readonly pool: pg.Pool;
  query<T extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<pg.QueryResult<T>>;
  withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T>;
  migrate(namespace: string, statements: Array<{ id: string; sql: string }>): Promise<void>;
  ping(): Promise<{ ok: boolean; version?: string }>;
}

export async function apply(_ctx: unknown, host: any) {
  const connectionString =
    (host.config.connectionString as string | undefined) || host.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured for storage-postgres');
  }

  const pool = new Pool({
    connectionString,
    max: Number(host.config.maxPool ?? 15),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });

  // Verify connectivity with brief retries for Docker Compose startup races
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 10; attempt++) {
    try {
      await pool.query('SELECT 1');
      lastErr = undefined;
      break;
    } catch (err) {
      lastErr = err;
      host.log.warn(`Waiting for PostgreSQL (attempt ${attempt}/10)...`);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  if (lastErr) {
    await pool.end().catch(() => undefined);
    throw new Error(`PostgreSQL connection failed: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS lc_migrations (
      namespace TEXT NOT NULL,
      migration_id TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (namespace, migration_id)
    )
  `);

  const service: PostgresService = {
    pool,
    query: (text, params) => pool.query(text, params),
    withTransaction: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const res = await fn(client);
        await client.query('COMMIT');
        return res;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
    migrate: async (namespace, statements) => {
      for (const stmt of statements) {
        const existing = await pool.query(
          'SELECT 1 FROM lc_migrations WHERE namespace = $1 AND migration_id = $2',
          [namespace, stmt.id],
        );
        if (existing.rowCount && existing.rowCount > 0) continue;
        await service.withTransaction(async (client) => {
          await client.query(stmt.sql);
          await client.query(
            'INSERT INTO lc_migrations (namespace, migration_id) VALUES ($1, $2)',
            [namespace, stmt.id],
          );
        });
      }
    },
    ping: async () => {
      const res = await pool.query<{ version: string }>('SELECT version() AS version');
      return { ok: true, version: res.rows[0]?.version };
    },
  };

  host.provide('storage.postgres', service);
  host.effect(async () => {
    await pool.end().catch(() => undefined);
  });
  host.log.info('Connected to PostgreSQL');
}
