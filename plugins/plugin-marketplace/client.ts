const NEW_PLUGIN_TEMPLATE = {
  manifest: {
    id: 'custom-hello',
    name: 'Hello Custom Plugin',
    version: '1.0.0',
    description: 'Example runtime plugin with an HTTP route, MCP tool, and UI page',
    category: 'custom',
    provides: [{ capability: 'custom.hello', version: '1.0.0' }],
    requires: [],
    optionalRequires: [{ capability: 'protocol.mcp', range: '^1.0.0' }],
    server: 'server.ts',
    client: 'client.ts',
  },
  server: `export function apply(_ctx, host) {
  host.route('GET', '/p/custom-hello/ping', (c) => {
    return c.json({ ok: true, plugin: host.pluginId, ts: new Date().toISOString() });
  });

  const mcp = host.get('protocol.mcp');
  if (mcp) {
    const dispose = mcp.registerTool({
      name: 'hello_ping',
      pluginId: host.pluginId,
      permission: 'mcp.access',
      description: 'Return a greeting from the custom-hello plugin.',
      inputSchema: { type: 'object', properties: { name: { type: 'string' } } },
      handler: (args) => ({ message: \`Hello, \${args.name || 'world'}!\` }),
    });
    host.effect(dispose);
  }
}
`,
  client: `export function mount(api) {
  api.registerNav({
    id: 'custom-hello',
    label: 'Hello',
    order: 90,
    icon: 'spark',
    render: async (el) => {
      const res = await fetch('/p/custom-hello/ping').then((r) => r.json());
      el.innerHTML = '<div class="lc-page-header"><h1>Hello Custom Plugin</h1></div><div class="lc-panel"><pre class="lc-pre">' + api.esc(JSON.stringify(res, null, 2)) + '</pre></div>';
    },
  });
}
`,
};

export function mount(api: any) {
  const renderPluginManager = async (container: HTMLElement) => {
    let tab: 'installed' | 'marketplace' | 'capabilities' | 'graph' | 'logs' = 'installed';

    container.innerHTML = `
      <div class="lc-page-header">
        <div>
          <h1>Marketplace & Plugins</h1>
          <p class="lc-muted">Install, compose, swap, or author live plugins without rebuilding the container.</p>
        </div>
        <div class="lc-btn-group">
          <button id="mp-create-btn" class="lc-btn lc-btn-primary">Create plugin</button>
          <button id="mp-url-btn" class="lc-btn">Install from URL</button>
        </div>
      </div>
      <div class="lc-tabs" role="tablist" aria-label="Plugin management sections">
        <button type="button" role="tab" aria-selected="true" class="lc-tab is-active" data-tab="installed">Installed</button>
        <button type="button" role="tab" aria-selected="false" class="lc-tab" data-tab="marketplace">Marketplace</button>
        <button type="button" role="tab" aria-selected="false" class="lc-tab" data-tab="capabilities">Capabilities</button>
        <button type="button" role="tab" aria-selected="false" class="lc-tab" data-tab="graph">Dependency graph</button>
        <button type="button" role="tab" aria-selected="false" class="lc-tab" data-tab="logs">Logs</button>
      </div>
      <div id="mp-body" class="lc-loading">Loading...</div>

      <dialog id="mp-editor-dialog" class="lc-dialog lc-dialog-wide" closedby="any" aria-labelledby="mp-ed-title">
        <form id="mp-ed-form" method="dialog" class="lc-form">
          <div class="lc-dialog-header"><h2 id="mp-ed-title">Plugin editor</h2><button type="button" class="lc-btn lc-btn-sm" id="mp-ed-close">Close</button></div>
          <label class="lc-field"><span>Manifest (JSON)</span><textarea name="manifest" class="lc-textarea lc-mono" rows="8" required></textarea></label>
          <label class="lc-field"><span>Server entry (server.ts)</span><textarea name="server" class="lc-textarea lc-mono" rows="8"></textarea></label>
          <label class="lc-field"><span>Client entry (client.ts)</span><textarea name="client" class="lc-textarea lc-mono" rows="7"></textarea></label>
          <div id="mp-ed-err" class="lc-error" hidden></div>
          <div class="lc-dialog-actions">
            <button type="button" class="lc-btn" id="mp-ed-cancel">Cancel</button>
            <button type="submit" class="lc-btn lc-btn-primary" id="mp-ed-save">Save & reload</button>
          </div>
        </form>
      </dialog>
    `;

    const body = container.querySelector('#mp-body') as HTMLElement;
    const dialog = container.querySelector('#mp-editor-dialog') as HTMLDialogElement;
    const form = container.querySelector('#mp-ed-form') as HTMLFormElement;
    const edTitle = container.querySelector('#mp-ed-title') as HTMLElement;
    const edErr = container.querySelector('#mp-ed-err') as HTMLElement;
    api.setupDialogLightDismiss(dialog);

    let editingId: string | null = null;

    const openEditor = async (pluginId: string | null) => {
      editingId = pluginId;
      edErr.hidden = true;
      if (!pluginId) {
        edTitle.textContent = 'Create custom plugin';
        (form.elements.namedItem('manifest') as HTMLTextAreaElement).value = JSON.stringify(
          NEW_PLUGIN_TEMPLATE.manifest,
          null,
          2,
        );
        (form.elements.namedItem('server') as HTMLTextAreaElement).value = NEW_PLUGIN_TEMPLATE.server;
        (form.elements.namedItem('client') as HTMLTextAreaElement).value = NEW_PLUGIN_TEMPLATE.client;
      } else {
        const data = await api.fetchJson(`/api/kernel/plugins/${encodeURIComponent(pluginId)}`);
        edTitle.textContent = `Edit plugin: ${pluginId}`;
        (form.elements.namedItem('manifest') as HTMLTextAreaElement).value = JSON.stringify(
          data.files.manifest,
          null,
          2,
        );
        (form.elements.namedItem('server') as HTMLTextAreaElement).value = data.files.server || '';
        (form.elements.namedItem('client') as HTMLTextAreaElement).value = data.files.client || '';
      }
      dialog.showModal();
    };

    const loadTab = async () => {
      container.querySelectorAll('.lc-tab').forEach((t) => {
        const active = t.getAttribute('data-tab') === tab;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-selected', active ? 'true' : 'false');
      });

      if (tab === 'installed') {
        const data = await api.fetchJson('/api/kernel/plugins');
        const plugins: any[] = data.plugins || [];
        body.innerHTML = `<div class="lc-table-panel"><div class="lc-table-wrap" tabindex="0" role="region" aria-label="Installed plugins"><table class="lc-table lc-table-responsive">
          <thead><tr><th>Plugin</th><th>Category</th><th>Status</th><th>Provides</th><th>Requires</th><th>Actions</th></tr></thead>
          <tbody>
            ${plugins
              .map(
                (p) => `<tr>
                  <td data-label="Plugin">
                    <div class="lc-strong">${api.esc(p.manifest.name)} <span class="lc-muted">v${api.esc(p.manifest.version)}</span></div>
                    <div class="lc-muted">${api.esc(p.id)} · rev ${p.revision}</div>
                    ${p.error ? `<div class="lc-error-inline">${api.esc(p.error)}</div>` : ''}
                  </td>
                  <td data-label="Category"><span class="lc-tag">${api.esc(p.manifest.category)}</span></td>
                  <td data-label="Status"><span class="lc-status lc-status-${api.esc(p.status)}">${api.esc(p.status)}</span></td>
                  <td data-label="Provides"><div class="lc-chips">${p.manifest.provides.map((c: any) => `<code class="lc-code-inline">${api.esc(c.capability)}</code>`).join('') || '<span class="lc-muted">none</span>'}</div></td>
                  <td data-label="Requires"><div class="lc-chips">${[...p.manifest.requires, ...p.manifest.optionalRequires].map((r: any) => `<code class="lc-code-inline">${api.esc(r.capability)}</code>`).join('') || '<span class="lc-muted">none</span>'}</div></td>
                  <td data-label="Actions" class="lc-cell-actions">
                    <div class="lc-actions-group">
                      <button type="button" class="lc-btn lc-btn-sm" data-act="edit" data-id="${api.esc(p.id)}">Edit</button>
                      <button type="button" class="lc-btn lc-btn-sm" data-act="reload" data-id="${api.esc(p.id)}">Reload</button>
                      <button type="button" class="lc-btn lc-btn-sm" data-act="${p.enabled ? 'disable' : 'enable'}" data-id="${api.esc(p.id)}">${p.enabled ? 'Disable' : 'Enable'}</button>
                      ${!p.manifest.system ? `<button type="button" class="lc-btn lc-btn-sm lc-btn-danger" data-act="delete" data-id="${api.esc(p.id)}">Delete</button>` : ''}
                    </div>
                  </td>
                </tr>`,
              )
              .join('')}
          </tbody>
        </table></div></div>`;

        body.querySelectorAll('[data-act]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-id')!;
            const act = btn.getAttribute('data-act')!;
            try {
              if (act === 'edit') return void (await openEditor(id));
              if (act === 'delete') {
                if (!confirm(`Delete plugin "${id}"?`)) return;
                await api.fetchJson(`/api/kernel/plugins/${encodeURIComponent(id)}`, { method: 'DELETE' });
                api.toast(`Deleted ${id}`);
              } else {
                await api.fetchJson(`/api/kernel/plugins/${encodeURIComponent(id)}/${act}`, { method: 'POST' });
                api.toast(`${act}d ${id}`);
              }
              await api.reloadShellPlugins();
              await loadTab();
            } catch (err: any) {
              api.toast(err.message, true);
            }
          });
        });
      } else if (tab === 'marketplace') {
        const data = await api.fetchJson('/api/kernel/marketplace');
        const items: any[] = data.items || [];
        body.innerHTML = `<div class="lc-grid">${items
          .map(
            (item) => `<div class="lc-panel">
              <div class="lc-card-head">
                <h3>${api.esc(item.name)} <span class="lc-muted">v${api.esc(item.version)}</span></h3>
                <span class="lc-tag">${api.esc(item.category)}</span>
              </div>
              <p class="lc-muted">${api.esc(item.description)}</p>
              <div class="lc-chip-row">
                ${(item.provides || []).map((c: any) => `<code class="lc-code-inline">provides ${api.esc(c.capability)}</code>`).join('')}
                ${(item.requires || []).map((r: any) => `<code class="lc-code-inline">requires ${api.esc(r.capability)}</code>`).join('')}
              </div>
              <div class="lc-card-foot">
                <button type="button" class="lc-btn ${item.installed ? '' : 'lc-btn-primary'}" data-install="${api.esc(item.id)}">${item.installed ? (item.enabled ? 'Installed & active' : 'Enable plugin') : 'Install plugin'}</button>
              </div>
            </div>`,
          )
          .join('')}</div>`;
        body.querySelectorAll('[data-install]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-install')!;
            try {
              await api.fetchJson('/api/kernel/marketplace/install', {
                method: 'POST',
                body: JSON.stringify({ id }),
              });
              api.toast(`Installed ${id}`);
              await api.reloadShellPlugins();
              await loadTab();
            } catch (err: any) {
              api.toast(err.message, true);
            }
          });
        });
      } else if (tab === 'capabilities') {
        const data = await api.fetchJson('/api/kernel/capabilities');
        const caps: any[] = data.capabilities || [];
        body.innerHTML = `<div class="lc-table-panel"><div class="lc-table-wrap" tabindex="0" role="region" aria-label="Capabilities"><table class="lc-table lc-table-responsive">
          <thead><tr><th>Capability</th><th>Active provider</th><th>Switch provider</th><th>Consumers</th></tr></thead>
          <tbody>
            ${caps
              .map(
                (cap) => `<tr>
                  <td data-label="Capability"><code class="lc-code-inline">${api.esc(cap.capability)}</code></td>
                  <td data-label="Active provider" class="lc-nowrap">${cap.activeProvider ? `${api.esc(cap.activeProvider)} <span class="lc-muted">v${api.esc(cap.activeVersion)}</span>` : '<span class="lc-error-inline">unmet</span>'}</td>
                  <td data-label="Switch provider">
                    <select class="lc-input lc-select-sm" data-bind="${api.esc(cap.capability)}">
                      <option value="">Auto (highest semver)</option>
                      ${cap.providers
                        .map(
                          (p: any) =>
                            `<option value="${api.esc(p.pluginId)}" ${data.bindings[cap.capability] === p.pluginId ? 'selected' : ''}>${api.esc(p.pluginId)} v${api.esc(p.version)} (${api.esc(p.status)})</option>`,
                        )
                        .join('')}
                    </select>
                  </td>
                  <td data-label="Consumers"><div class="lc-chips">${cap.consumers.map((c: string) => `<code class="lc-code-inline">${api.esc(c)}</code>`).join('') || '<span class="lc-muted">none</span>'}</div></td>
                </tr>`,
              )
              .join('')}
          </tbody>
        </table></div></div>`;
        body.querySelectorAll('[data-bind]').forEach((sel) => {
          sel.addEventListener('change', async () => {
            const capability = sel.getAttribute('data-bind')!;
            const pluginId = (sel as HTMLSelectElement).value || null;
            try {
              await api.fetchJson('/api/kernel/bindings', {
                method: 'POST',
                body: JSON.stringify({ capability, pluginId }),
              });
              api.toast(`Updated binding for ${capability}`);
              await api.reloadShellPlugins();
              await loadTab();
            } catch (err: any) {
              api.toast(err.message, true);
            }
          });
        });
      } else if (tab === 'graph') {
        const g = await api.fetchJson('/api/kernel/graph');
        const layers: Record<string, any[]> = {
          storage: [],
          protocol: [],
          ai: [],
          renderer: [],
          app: [],
          admin: [],
          custom: [],
        };
        for (const n of g.nodes) (layers[n.category] ?? layers.custom).push(n);

        body.innerHTML = `
          <div class="lc-panel">
            <h2>Layered capability architecture</h2>
            <div class="lc-graph-layers">
              ${Object.entries(layers)
                .filter(([, list]) => list.length > 0)
                .map(
                  ([cat, list]) => `<div class="lc-graph-row">
                    <div class="lc-graph-cat">${api.esc(cat)}</div>
                    <div class="lc-graph-nodes">
                      ${list
                        .map(
                          (n) => `<div class="lc-graph-node lc-status-${api.esc(n.status)}">
                            <strong>${api.esc(n.name)}</strong>
                            <div class="lc-muted">${api.esc(n.id)} · ${api.esc(n.status)}</div>
                          </div>`,
                        )
                        .join('')}
                    </div>
                  </div>`,
                )
                .join('')}
            </div>
          </div>
          <div class="lc-panel">
            <h2>Resolved dependency edges (${g.edges.length})</h2>
            <div class="lc-table-wrap" tabindex="0" role="region" aria-label="Dependency edges"><table class="lc-table lc-table-responsive">
              <thead><tr><th>Consumer</th><th>Depends on</th><th>Capability</th><th>Range</th><th>Mode</th></tr></thead>
              <tbody>
                ${g.edges
                  .map(
                    (e: any) => `<tr>
                      <td data-label="Consumer" class="lc-nowrap">${api.esc(e.from)}</td>
                      <td data-label="Depends on" class="lc-nowrap">${api.esc(e.to)}</td>
                      <td data-label="Capability"><code class="lc-code-inline">${api.esc(e.capability)}</code></td>
                      <td data-label="Range" class="lc-nowrap">${api.esc(e.range)}</td>
                      <td data-label="Mode">${e.optional ? 'optional' : 'required'}</td>
                    </tr>`,
                  )
                  .join('')}
              </tbody>
            </table></div>
          </div>
        `;
      } else if (tab === 'logs') {
        const data = await api.fetchJson('/api/kernel/logs?limit=150');
        const logs: any[] = (data.logs || []).slice().reverse();
        body.innerHTML = `<div class="lc-panel"><pre class="lc-pre">${logs
          .map((l) => `[${l.ts}] [${l.level.toUpperCase()}] [${l.pluginId}] ${l.message}`)
          .join('\n')
          .replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!)}</pre></div>`;
      }
    };

    container.querySelectorAll('.lc-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        tab = btn.getAttribute('data-tab') as any;
        void loadTab();
      });
    });

    container.querySelector('#mp-create-btn')?.addEventListener('click', () => void openEditor(null));
    container.querySelector('#mp-url-btn')?.addEventListener('click', async () => {
      const url = prompt('Enter plugin bundle JSON URL (http/https):');
      if (!url) return;
      try {
        await api.fetchJson('/api/kernel/marketplace/install', {
          method: 'POST',
          body: JSON.stringify({ url }),
        });
        api.toast('Installed plugin from URL');
        await api.reloadShellPlugins();
        await loadTab();
      } catch (err: any) {
        api.toast(err.message, true);
      }
    });
    container.querySelector('#mp-ed-close')?.addEventListener('click', () => dialog.close());
    container.querySelector('#mp-ed-cancel')?.addEventListener('click', () => dialog.close());
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      edErr.hidden = true;
      try {
        const manifest = JSON.parse((form.elements.namedItem('manifest') as HTMLTextAreaElement).value);
        const server = (form.elements.namedItem('server') as HTMLTextAreaElement).value;
        const client = (form.elements.namedItem('client') as HTMLTextAreaElement).value;
        const payload: any = {
          manifest,
          server: server.trim() ? server : undefined,
          client: client.trim() ? client : undefined,
        };
        if (editingId) {
          await api.fetchJson(`/api/kernel/plugins/${encodeURIComponent(editingId)}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          });
          api.toast(`Updated & reloaded ${editingId}`);
        } else {
          await api.fetchJson('/api/kernel/plugins', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          api.toast(`Created ${manifest.id}`);
        }
        dialog.close();
        await api.reloadShellPlugins();
        await loadTab();
      } catch (err: any) {
        edErr.textContent = err.message;
        edErr.hidden = false;
      }
    });

    await loadTab();
  };

  api.registerNav({
    id: 'marketplace',
    label: 'Marketplace',
    order: 20,
    icon: 'grid',
    requiresPermission: 'plugins.read',
    render: renderPluginManager,
  });
}
