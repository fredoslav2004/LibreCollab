const DEFAULT_ROLES: Array<{ id: string; name: string; description: string; permissions: string[]; system: boolean }> = [
  {
    id: 'owner',
    name: 'Owner',
    description: 'Full control over kernel, plugins, users, roles, MCP, and content',
    permissions: ['*'],
    system: true,
  },
  {
    id: 'admin',
    name: 'Admin',
    description: 'Manage plugins, users, roles, MCP access, and workspace content',
    permissions: ['plugins.*', 'content.*', 'users.manage', 'roles.manage', 'tokens.manage', 'mcp.access'],
    system: true,
  },
  {
    id: 'ai-agent',
    name: 'AI Collaborator',
    description: 'Connect via MCP, collaborate on content, and author/update plugins',
    permissions: ['plugins.read', 'plugins.write', 'content.*', 'mcp.access'],
    system: true,
  },
  {
    id: 'editor',
    name: 'Editor',
    description: 'Read, create, and edit workspace content and inspect plugins',
    permissions: ['content.read', 'content.write', 'plugins.read', 'mcp.access'],
    system: true,
  },
  {
    id: 'viewer',
    name: 'Viewer',
    description: 'Read-only access to workspace content',
    permissions: ['content.read'],
    system: true,
  },
];

export async function apply(_ctx: unknown, host: any) {
  const pg = host.require('storage.postgres');
  const identity = host.require('protocol.identity');

  await pg.migrate('protocol-roles', [
    {
      id: '001_roles_tables',
      sql: `
        CREATE TABLE IF NOT EXISTS lc_roles (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
          is_system BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS lc_user_roles (
          user_id TEXT NOT NULL REFERENCES lc_users(id) ON DELETE CASCADE,
          role_id TEXT NOT NULL REFERENCES lc_roles(id) ON DELETE CASCADE,
          assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (user_id, role_id)
        );
      `,
    },
  ]);

  for (const role of DEFAULT_ROLES) {
    await pg.query(
      `INSERT INTO lc_roles (id, name, description, permissions, is_system)
       VALUES ($1, $2, $3, $4::jsonb, $5)
       ON CONFLICT (id) DO NOTHING`,
      [role.id, role.name, role.description, JSON.stringify(role.permissions), role.system],
    );
  }

  const service = {
    async listRoles() {
      const res = await pg.query(
        'SELECT id, name, description, permissions, is_system, created_at FROM lc_roles ORDER BY is_system DESC, id ASC',
      );
      return res.rows.map((r: any) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        permissions: Array.isArray(r.permissions) ? r.permissions : [],
        system: r.is_system,
        createdAt: r.created_at,
      }));
    },
    async upsertRole(input: { id: string; name: string; description?: string; permissions: string[] }) {
      const id = input.id.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
      if (!id) throw new Error('Role id is required');
      const res = await pg.query(
        `INSERT INTO lc_roles (id, name, description, permissions, is_system)
         VALUES ($1, $2, $3, $4::jsonb, FALSE)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, permissions = EXCLUDED.permissions
         RETURNING id, name, description, permissions, is_system, created_at`,
        [id, input.name.trim() || id, (input.description ?? '').trim(), JSON.stringify(input.permissions)],
      );
      const r = res.rows[0];
      return {
        id: r.id,
        name: r.name,
        description: r.description,
        permissions: r.permissions,
        system: r.is_system,
        createdAt: r.created_at,
      };
    },
    async deleteRole(id: string) {
      const res = await pg.query('DELETE FROM lc_roles WHERE id = $1 AND is_system = FALSE', [id]);
      if (res.rowCount === 0) throw new Error('Role not found or is a protected system role');
    },
    async getUserRoleMap(): Promise<Record<string, string[]>> {
      const res = await pg.query('SELECT user_id, role_id FROM lc_user_roles');
      const map: Record<string, string[]> = {};
      for (const r of res.rows) {
        map[r.user_id] = map[r.user_id] ?? [];
        map[r.user_id].push(r.role_id);
      }
      return map;
    },
    async setUserRoles(userId: string, roleIds: string[]) {
      await pg.withTransaction(async (client: any) => {
        await client.query('DELETE FROM lc_user_roles WHERE user_id = $1', [userId]);
        for (const roleId of [...new Set(roleIds)]) {
          await client.query(
            'INSERT INTO lc_user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [userId, roleId],
          );
        }
      });
    },
    async getUserRolesAndPermissions(userId: string, isOwner: boolean) {
      const res = await pg.query(
        `SELECT r.id, r.permissions
         FROM lc_user_roles ur
         JOIN lc_roles r ON r.id = ur.role_id
         WHERE ur.user_id = $1`,
        [userId],
      );
      const roleIds = new Set<string>(res.rows.map((r: any) => r.id));
      const perms = new Set<string>();
      for (const r of res.rows) {
        for (const p of Array.isArray(r.permissions) ? r.permissions : []) perms.add(String(p));
      }
      if (isOwner) {
        roleIds.add('owner');
        perms.add('*');
      } else if (roleIds.size === 0) {
        // Default non-owner user role if none explicitly assigned
        roleIds.add('editor');
        for (const p of DEFAULT_ROLES.find((d) => d.id === 'editor')!.permissions) perms.add(p);
      }
      return { roles: [...roleIds], permissions: [...perms] };
    },
  };

  host.provide('protocol.roles', service);

  const requirePerm = async (c: any, perm: string) => {
    const p = await identity.authenticate(c.req.raw);
    if (!p || !identity.hasPermission(p, perm)) {
      return { ok: false, res: c.json({ error: 'Forbidden' }, p ? 403 : 401) };
    }
    return { ok: true, principal: p };
  };

  host.route('GET', '/api/roles', async (c: any) => {
    const auth = await requirePerm(c, 'roles.manage');
    if (!auth.ok) return auth.res;
    return c.json({ roles: await service.listRoles(), assignments: await service.getUserRoleMap() });
  });

  host.route('POST', '/api/roles', async (c: any) => {
    const auth = await requirePerm(c, 'roles.manage');
    if (!auth.ok) return auth.res;
    try {
      const body = await c.req.json();
      const role = await service.upsertRole({
        id: String(body.id || ''),
        name: String(body.name || ''),
        description: String(body.description || ''),
        permissions: Array.isArray(body.permissions) ? body.permissions.map(String) : [],
      });
      return c.json({ role }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  host.route('DELETE', '/api/roles/:id', async (c: any) => {
    const auth = await requirePerm(c, 'roles.manage');
    if (!auth.ok) return auth.res;
    try {
      await service.deleteRole(c.lcParams.id);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  host.route('PUT', '/api/users/:id/roles', async (c: any) => {
    const auth = await requirePerm(c, 'roles.manage');
    if (!auth.ok) return auth.res;
    const body = await c.req.json();
    const roleIds = Array.isArray(body.roles) ? body.roles.map(String) : [];
    await service.setUserRoles(c.lcParams.id, roleIds);
    return c.json({ ok: true, roles: roleIds });
  });

  host.log.info('RBAC roles service ready');
}
