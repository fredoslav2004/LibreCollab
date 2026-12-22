export function mount(api: any) {
  api.registerNav({
    id: 'access',
    label: 'Access & Tokens',
    order: 50,
    icon: 'shield',
    render: async (container: HTMLElement) => {
      container.innerHTML = `<div class="lc-page-header"><div><h1>Access & Tokens</h1><p class="lc-muted">Manage bearer tokens for MCP agents, plus users and modular RBAC roles.</p></div></div><div id="ac-body" class="lc-loading">Loading...</div>`;
      const body = container.querySelector('#ac-body') as HTMLElement;

      const render = async () => {
        const me = api.principal;
        const canUsers = api.hasPermission('users.manage');
        const canRoles = api.hasPermission('roles.manage');
        const [tokData, userData, roleData] = await Promise.all([
          api.fetchJson('/api/tokens'),
          canUsers ? api.fetchJson('/api/users').catch(() => ({ users: [] })) : Promise.resolve({ users: [] }),
          canRoles ? api.fetchJson('/api/roles').catch(() => ({ roles: [], assignments: {} })) : Promise.resolve({ roles: [], assignments: {} }),
        ]);

        body.innerHTML = `
          <div class="lc-panel">
            <div class="lc-kv-row"><h2>API & MCP tokens</h2></div>
            <form id="ac-tok-form" class="lc-inline-form">
              <input name="name" class="lc-input" placeholder="Token label (e.g. Claude / Antigravity MCP)" required />
              <input name="scopes" class="lc-input" placeholder="Scopes (comma-sep, default *)" value="*" />
              <button type="submit" class="lc-btn lc-btn-primary">Create token</button>
            </form>
            <div id="ac-tok-reveal" class="lc-callout" hidden></div>
            <div class="lc-table-wrap" tabindex="0" role="region" aria-label="API and MCP tokens"><table class="lc-table lc-table-responsive">
              <thead><tr><th>Label</th><th>Prefix</th><th>User</th><th>Scopes</th><th>Last used</th><th></th></tr></thead>
              <tbody>
                ${(tokData.tokens || [])
                  .map(
                    (t: any) => `<tr>
                      <td data-label="Label">${api.esc(t.name)}</td>
                      <td data-label="Prefix"><code class="lc-code-inline">${api.esc(t.prefix)}...</code></td>
                      <td data-label="User">${api.esc(t.email)}</td>
                      <td data-label="Scopes"><div class="lc-chips">${(t.scopes || []).map((s: string) => `<span class="lc-tag">${api.esc(s)}</span>`).join('')}</div></td>
                      <td data-label="Last used">${t.lastUsedAt ? api.esc(new Date(t.lastUsedAt).toLocaleString()) : '<span class="lc-muted">never</span>'}</td>
                      <td data-label="Action" class="lc-cell-actions"><button type="button" class="lc-btn lc-btn-sm lc-btn-danger" data-del-tok="${api.esc(t.id)}">Revoke</button></td>
                    </tr>`,
                  )
                  .join('')}
              </tbody>
            </table></div>
          </div>

          ${
            canUsers
              ? `<div class="lc-panel">
                  <h2>Users</h2>
                  <form id="ac-user-form" class="lc-inline-form">
                    <input name="name" class="lc-input" placeholder="Name" required />
                    <input name="email" class="lc-input" type="email" placeholder="user@example.com" required />
                    <input name="password" class="lc-input" type="password" minlength="8" placeholder="Password (8+ chars)" required />
                    <button type="submit" class="lc-btn lc-btn-primary">Add user</button>
                  </form>
                  <div class="lc-table-wrap" tabindex="0" role="region" aria-label="Users"><table class="lc-table lc-table-responsive">
                    <thead><tr><th>Name</th><th>Email</th><th>Roles</th><th></th></tr></thead>
                    <tbody>
                      ${(userData.users || [])
                        .map((u: any) => {
                          const assigned: string[] = roleData.assignments?.[u.id] || (u.isOwner ? ['owner'] : ['editor']);
                          return `<tr>
                            <td data-label="Name">${api.esc(u.name)}</td>
                            <td data-label="Email">${api.esc(u.email)}</td>
                            <td data-label="Roles">
                              ${
                                canRoles && !u.isOwner
                                  ? `<input class="lc-input lc-input-sm" data-role-user="${api.esc(u.id)}" value="${api.esc(assigned.join(', '))}" aria-label="Roles for ${api.esc(u.email)}" />`
                                  : `<div class="lc-chips">${assigned.map((r) => `<span class="lc-tag">${api.esc(r)}</span>`).join('')}</div>`
                              }
                            </td>
                            <td data-label="Action" class="lc-cell-actions">${!u.isOwner ? `<button type="button" class="lc-btn lc-btn-sm lc-btn-danger" data-del-user="${api.esc(u.id)}">Delete</button>` : '<span class="lc-muted">owner</span>'}</td>
                          </tr>`;
                        })
                        .join('')}
                    </tbody>
                  </table></div>
                </div>`
              : ''
          }

          ${
            canRoles
              ? `<div class="lc-panel">
                  <h2>RBAC Roles</h2>
                  <form id="ac-role-form" class="lc-inline-form">
                    <input name="id" class="lc-input" placeholder="role-id" required />
                    <input name="name" class="lc-input" placeholder="Display name" required />
                    <input name="permissions" class="lc-input" placeholder="content.read, content.write, mcp.access" required />
                    <button type="submit" class="lc-btn lc-btn-primary">Save role</button>
                  </form>
                  <div class="lc-table-wrap" tabindex="0" role="region" aria-label="RBAC Roles"><table class="lc-table lc-table-responsive">
                    <thead><tr><th>Role</th><th>Permissions</th><th>Description</th><th></th></tr></thead>
                    <tbody>
                      ${(roleData.roles || [])
                        .map(
                          (r: any) => `<tr>
                            <td data-label="Role"><strong>${api.esc(r.name)}</strong> <div class="lc-muted lc-mono">${api.esc(r.id)}</div></td>
                            <td data-label="Permissions"><div class="lc-chips">${(r.permissions || []).map((p: string) => `<code class="lc-code-inline">${api.esc(p)}</code>`).join('')}</div></td>
                            <td data-label="Description">${api.esc(r.description || '')}</td>
                            <td data-label="Type" class="lc-cell-actions">${!r.system ? `<button type="button" class="lc-btn lc-btn-sm lc-btn-danger" data-del-role="${api.esc(r.id)}">Delete</button>` : '<span class="lc-muted">system</span>'}</td>
                          </tr>`,
                        )
                        .join('')}
                    </tbody>
                  </table></div>
                </div>`
              : `<div class="lc-panel"><p class="lc-muted">Signed in as ${api.esc(me?.email || 'anonymous')} with roles: ${api.esc((me?.roles || []).join(', '))}.</p></div>`
          }
        `;

        body.querySelector('#ac-tok-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target as HTMLFormElement);
          const scopes = String(fd.get('scopes') || '*')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          const res = await api.fetchJson('/api/tokens', {
            method: 'POST',
            body: JSON.stringify({ name: fd.get('name'), scopes }),
          });
          await render();
          const reveal = body.querySelector('#ac-tok-reveal') as HTMLElement;
          reveal.hidden = false;
          reveal.innerHTML = `Copy this token now (shown once): <code class="lc-code-inline">${api.esc(res.token.token)}</code>`;
        });

        body.querySelectorAll('[data-del-tok]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            await api.fetchJson(`/api/tokens/${encodeURIComponent(btn.getAttribute('data-del-tok')!)}`, { method: 'DELETE' });
            api.toast('Revoked token');
            await render();
          });
        });

        body.querySelector('#ac-user-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target as HTMLFormElement);
          try {
            await api.fetchJson('/api/users', {
              method: 'POST',
              body: JSON.stringify({ name: fd.get('name'), email: fd.get('email'), password: fd.get('password') }),
            });
            api.toast('Added user');
            await render();
          } catch (err: any) {
            api.toast(err.message, true);
          }
        });

        body.querySelectorAll('[data-del-user]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            await api.fetchJson(`/api/users/${encodeURIComponent(btn.getAttribute('data-del-user')!)}`, { method: 'DELETE' });
            api.toast('Deleted user');
            await render();
          });
        });

        body.querySelectorAll('[data-role-user]').forEach((input) => {
          input.addEventListener('change', async () => {
            const uid = input.getAttribute('data-role-user')!;
            const roles = (input as HTMLInputElement).value
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
            await api.fetchJson(`/api/users/${encodeURIComponent(uid)}/roles`, {
              method: 'PUT',
              body: JSON.stringify({ roles }),
            });
            api.toast('Updated user roles');
          });
        });

        body.querySelector('#ac-role-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target as HTMLFormElement);
          const permissions = String(fd.get('permissions') || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          await api.fetchJson('/api/roles', {
            method: 'POST',
            body: JSON.stringify({ id: fd.get('id'), name: fd.get('name'), permissions }),
          });
          api.toast('Saved role');
          await render();
        });

        body.querySelectorAll('[data-del-role]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            await api.fetchJson(`/api/roles/${encodeURIComponent(btn.getAttribute('data-del-role')!)}`, { method: 'DELETE' });
            api.toast('Deleted role');
            await render();
          });
        });
      };

      await render();
    },
  });
}
