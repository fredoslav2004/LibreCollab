import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const SESSION_COOKIE = 'lc_session';
const SESSION_TTL_DAYS = 14;

async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const buf = (await scrypt(password, salt, 64)) as Buffer;
  return `${salt}:${buf.toString('hex')}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hex] = stored.split(':');
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = (await scrypt(password, salt, 64)) as Buffer;
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function sha256(val: string): string {
  return crypto.createHash('sha256').update(val).digest('hex');
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function isHttps(req: Request): boolean {
  const proto = req.headers.get('x-forwarded-proto');
  if (proto) return proto.split(',')[0].trim() === 'https';
  try {
    return new URL(req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export async function apply(_ctx: unknown, host: any) {
  const pg = host.require('storage.postgres');

  await pg.migrate('protocol-identity', [
    {
      id: '001_identity_tables',
      sql: `
        CREATE TABLE IF NOT EXISTS lc_users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          is_owner BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS lc_sessions (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES lc_users(id) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS lc_api_tokens (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES lc_users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          token_prefix TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          scopes JSONB NOT NULL DEFAULT '["*"]'::jsonb,
          last_used_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `,
    },
  ]);

  // Optional env-driven initial owner & bootstrap token for headless self-host deploys
  const countUsers = async (): Promise<number> => {
    const r = await pg.query('SELECT COUNT(*)::int AS cnt FROM lc_users');
    return r.rows[0]?.cnt ?? 0;
  };

  let ownerUserId: string | null = null;
  if ((await countUsers()) === 0 && host.env.ADMIN_EMAIL && host.env.ADMIN_PASSWORD) {
    ownerUserId = crypto.randomUUID();
    const email = String(host.env.ADMIN_EMAIL).trim().toLowerCase();
    const name = String(host.env.ADMIN_NAME || 'Admin').trim();
    const hash = await hashPassword(String(host.env.ADMIN_PASSWORD));
    await pg.query(
      'INSERT INTO lc_users (id, email, name, password_hash, is_owner) VALUES ($1, $2, $3, $4, TRUE)',
      [ownerUserId, email, name, hash],
    );
    host.log.info(`Seeded initial owner account: ${email}`);
  } else {
    const ownerRow = await pg.query('SELECT id FROM lc_users WHERE is_owner = TRUE ORDER BY created_at ASC LIMIT 1');
    ownerUserId = ownerRow.rows[0]?.id ?? null;
  }

  if (ownerUserId && host.env.BOOTSTRAP_API_TOKEN) {
    const raw = String(host.env.BOOTSTRAP_API_TOKEN).trim();
    if (raw.length >= 16) {
      const tokenHash = sha256(raw);
      const prefix = raw.slice(0, 8);
      await pg.query(
        `INSERT INTO lc_api_tokens (id, user_id, name, token_prefix, token_hash, scopes)
         VALUES ($1, $2, $3, $4, $5, '["*"]'::jsonb)
         ON CONFLICT (token_hash) DO NOTHING`,
        ['bootstrap-token', ownerUserId, 'Bootstrap MCP/Admin Token', prefix, tokenHash],
      );
      host.log.info(`Ensured bootstrap API/MCP token (prefix ${prefix}...)`);
    }
  }

  const resolvePermissionsForUser = async (
    userId: string,
    isOwner: boolean,
    tokenScopes?: string[],
  ): Promise<{ roles: string[]; permissions: string[] }> => {
    const rolesSvc = host.get('protocol.roles');
    let roles: string[] = isOwner ? ['owner'] : ['editor'];
    let permissions: string[] = isOwner ? ['*'] : ['content.read', 'content.write', 'plugins.read', 'mcp.access'];

    if (rolesSvc && typeof rolesSvc.getUserRolesAndPermissions === 'function') {
      const res = await rolesSvc.getUserRolesAndPermissions(userId, isOwner);
      roles = res.roles;
      permissions = res.permissions;
    }

    if (tokenScopes && !tokenScopes.includes('*')) {
      if (!permissions.includes('*')) {
        permissions = permissions.filter((p) => tokenScopes.includes(p));
      } else {
        permissions = tokenScopes;
      }
    }
    return { roles, permissions };
  };

  const hasPermission = (principal: any, permission: string): boolean => {
    if (!principal) return false;
    const perms: string[] = principal.permissions ?? [];
    if (perms.includes('*')) return true;
    if (perms.includes(permission)) return true;
    const [ns] = permission.split('.');
    return perms.includes(`${ns}.*`);
  };

  const authenticate = async (req: Request) => {
    const authHeader = req.headers.get('authorization');
    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token) {
        const tokenHash = sha256(token);
        const res = await pg.query(
          `SELECT t.id AS token_id, t.scopes, u.id, u.email, u.name, u.is_owner
           FROM lc_api_tokens t
           JOIN lc_users u ON u.id = t.user_id
           WHERE t.token_hash = $1`,
          [tokenHash],
        );
        if (res.rowCount > 0) {
          const r = res.rows[0];
          await pg.query('UPDATE lc_api_tokens SET last_used_at = NOW() WHERE id = $1', [r.token_id]).catch(() => undefined);
          const scopes = Array.isArray(r.scopes) ? r.scopes : ['*'];
          const { roles, permissions } = await resolvePermissionsForUser(r.id, r.is_owner, scopes);
          return {
            userId: r.id,
            email: r.email,
            name: r.name,
            roles,
            permissions,
            tokenId: r.token_id,
            authType: 'bearer' as const,
          };
        }
      }
    }

    const sessionToken = readCookie(req, SESSION_COOKIE);
    if (sessionToken) {
      const tokenHash = sha256(sessionToken);
      const res = await pg.query(
        `SELECT u.id, u.email, u.name, u.is_owner
         FROM lc_sessions s
         JOIN lc_users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.expires_at > NOW()`,
        [tokenHash],
      );
      if (res.rowCount > 0) {
        const r = res.rows[0];
        const { roles, permissions } = await resolvePermissionsForUser(r.id, r.is_owner);
        return {
          userId: r.id,
          email: r.email,
          name: r.name,
          roles,
          permissions,
          authType: 'session' as const,
        };
      }
    }

    return null;
  };

  const createSessionCookie = async (userId: string, req: Request): Promise<string> => {
    const raw = `lcs_${crypto.randomBytes(32).toString('base64url')}`;
    const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86400 * 1000);
    await pg.query(
      'INSERT INTO lc_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
      [sha256(raw), userId, expiresAt],
    );
    const secure = isHttps(req) ? '; Secure' : '';
    return `${SESSION_COOKIE}=${raw}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_DAYS * 86400}${secure}`;
  };

  const service = {
    authenticate,
    hasPermission,
    isSetupNeeded: async () => (await countUsers()) === 0,
    async listUsers() {
      const r = await pg.query(
        'SELECT id, email, name, is_owner, created_at FROM lc_users ORDER BY created_at ASC',
      );
      return r.rows.map((u: any) => ({
        id: u.id,
        email: u.email,
        name: u.name,
        isOwner: u.is_owner,
        createdAt: u.created_at,
      }));
    },
    async createUser(input: { email: string; name: string; password: string; isOwner?: boolean }) {
      const email = input.email.trim().toLowerCase();
      if (!email || !email.includes('@')) throw new Error('Valid email is required');
      if (!input.password || input.password.length < 8) {
        throw new Error('Password must be at least 8 characters');
      }
      const id = crypto.randomUUID();
      const hash = await hashPassword(input.password);
      const res = await pg.query(
        `INSERT INTO lc_users (id, email, name, password_hash, is_owner)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, email, name, is_owner, created_at`,
        [id, email, input.name.trim() || email.split('@')[0], hash, Boolean(input.isOwner)],
      );
      const u = res.rows[0];
      return { id: u.id, email: u.email, name: u.name, isOwner: u.is_owner, createdAt: u.created_at };
    },
    async deleteUser(id: string) {
      const res = await pg.query('DELETE FROM lc_users WHERE id = $1 AND is_owner = FALSE', [id]);
      if (res.rowCount === 0) throw new Error('User not found or cannot delete owner account');
    },
    async listTokens(userId?: string) {
      const r = userId
        ? await pg.query(
            `SELECT t.id, t.user_id, u.email, t.name, t.token_prefix, t.scopes, t.last_used_at, t.created_at
             FROM lc_api_tokens t JOIN lc_users u ON u.id = t.user_id
             WHERE t.user_id = $1 ORDER BY t.created_at DESC`,
            [userId],
          )
        : await pg.query(
            `SELECT t.id, t.user_id, u.email, t.name, t.token_prefix, t.scopes, t.last_used_at, t.created_at
             FROM lc_api_tokens t JOIN lc_users u ON u.id = t.user_id
             ORDER BY t.created_at DESC`,
          );
      return r.rows.map((t: any) => ({
        id: t.id,
        userId: t.user_id,
        email: t.email,
        name: t.name,
        prefix: t.token_prefix,
        scopes: t.scopes,
        lastUsedAt: t.last_used_at,
        createdAt: t.created_at,
      }));
    },
    async createToken(userId: string, name: string, scopes: string[] = ['*']) {
      const raw = `lcp_${crypto.randomBytes(28).toString('base64url')}`;
      const id = crypto.randomUUID();
      const prefix = raw.slice(0, 10);
      await pg.query(
        `INSERT INTO lc_api_tokens (id, user_id, name, token_prefix, token_hash, scopes)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [id, userId, name.trim() || 'API Token', prefix, sha256(raw), JSON.stringify(scopes)],
      );
      return { id, name: name.trim() || 'API Token', token: raw, prefix, scopes };
    },
    async revokeToken(id: string) {
      await pg.query('DELETE FROM lc_api_tokens WHERE id = $1', [id]);
    },
  };

  host.provide('protocol.identity', service);
  host.setAuthGuard({
    authenticate,
    hasPermission,
    isSetupNeeded: service.isSetupNeeded,
  });

  // --- Auth Routes ---
  host.route('GET', '/api/auth/me', async (c: any) => {
    const principal = await authenticate(c.req.raw);
    return c.json({ principal, setupNeeded: await service.isSetupNeeded() });
  });

  host.route('POST', '/api/auth/setup', async (c: any) => {
    if ((await countUsers()) > 0) {
      return c.json({ error: 'Instance is already initialized' }, 409);
    }
    const body = await c.req.json();
    const user = await service.createUser({
      email: String(body.email || ''),
      name: String(body.name || 'Owner'),
      password: String(body.password || ''),
      isOwner: true,
    });
    const cookie = await createSessionCookie(user.id, c.req.raw);
    return c.json({ user }, 201, { 'Set-Cookie': cookie });
  });

  host.route('POST', '/api/auth/login', async (c: any) => {
    const body = await c.req.json();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const res = await pg.query(
      'SELECT id, email, name, password_hash, is_owner FROM lc_users WHERE email = $1',
      [email],
    );
    if (res.rowCount === 0 || !(await verifyPassword(password, res.rows[0].password_hash))) {
      return c.json({ error: 'Invalid email or password' }, 401);
    }
    const u = res.rows[0];
    const cookie = await createSessionCookie(u.id, c.req.raw);
    const { roles, permissions } = await resolvePermissionsForUser(u.id, u.is_owner);
    return c.json(
      {
        principal: { userId: u.id, email: u.email, name: u.name, roles, permissions, authType: 'session' },
      },
      200,
      { 'Set-Cookie': cookie },
    );
  });

  host.route('POST', '/api/auth/logout', async (c: any) => {
    const raw = readCookie(c.req.raw, SESSION_COOKIE);
    if (raw) {
      await pg.query('DELETE FROM lc_sessions WHERE token_hash = $1', [sha256(raw)]);
    }
    return c.json({ ok: true }, 200, {
      'Set-Cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
    });
  });

  // --- Users Routes ---
  host.route('GET', '/api/users', async (c: any) => {
    const p = await authenticate(c.req.raw);
    if (!p || !hasPermission(p, 'users.manage')) {
      return c.json({ error: 'Forbidden' }, p ? 403 : 401);
    }
    return c.json({ users: await service.listUsers() });
  });

  host.route('POST', '/api/users', async (c: any) => {
    const p = await authenticate(c.req.raw);
    if (!p || !hasPermission(p, 'users.manage')) {
      return c.json({ error: 'Forbidden' }, p ? 403 : 401);
    }
    try {
      const body = await c.req.json();
      const user = await service.createUser(body);
      return c.json({ user }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  host.route('DELETE', '/api/users/:id', async (c: any) => {
    const p = await authenticate(c.req.raw);
    if (!p || !hasPermission(p, 'users.manage')) {
      return c.json({ error: 'Forbidden' }, p ? 403 : 401);
    }
    try {
      await service.deleteUser(c.lcParams.id);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // --- API & MCP Tokens Routes ---
  host.route('GET', '/api/tokens', async (c: any) => {
    const p = await authenticate(c.req.raw);
    if (!p) return c.json({ error: 'Authentication required' }, 401);
    const canAll = hasPermission(p, 'tokens.manage');
    return c.json({ tokens: await service.listTokens(canAll ? undefined : p.userId) });
  });

  host.route('POST', '/api/tokens', async (c: any) => {
    const p = await authenticate(c.req.raw);
    if (!p) return c.json({ error: 'Authentication required' }, 401);
    const body = await c.req.json();
    const targetUserId = body.userId && hasPermission(p, 'tokens.manage') ? body.userId : p.userId;
    const scopes = Array.isArray(body.scopes) ? body.scopes.map(String) : ['*'];
    const token = await service.createToken(targetUserId, String(body.name || 'MCP Token'), scopes);
    return c.json({ token }, 201);
  });

  host.route('DELETE', '/api/tokens/:id', async (c: any) => {
    const p = await authenticate(c.req.raw);
    if (!p) return c.json({ error: 'Authentication required' }, 401);
    if (!hasPermission(p, 'tokens.manage')) {
      const own = await pg.query('SELECT 1 FROM lc_api_tokens WHERE id = $1 AND user_id = $2', [
        c.lcParams.id,
        p.userId,
      ]);
      if (own.rowCount === 0) return c.json({ error: 'Forbidden' }, 403);
    }
    await service.revokeToken(c.lcParams.id);
    return c.json({ ok: true });
  });

  host.log.info('Identity & token service ready');
}
