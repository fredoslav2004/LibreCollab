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
    let filterQuery = '';
    let tierFilter: 'all' | 'core' | 'marketplace' | 'custom' = 'all';
    let logLevelFilter = '';
    let logSourceFilter = '';

    container.innerHTML = `
      <div class="lc-page-header">
        <div>
          <h1>Marketplace & Plugins</h1>
          <p class="lc-muted">Install, compose, swap, or author live plugins without rebuilding the container.</p>
        </div>
        <div class="lc-btn-group">
          <button id="mp-setup-btn" class="lc-btn">Setup wizard</button>
          <button id="mp-create-btn" class="lc-btn lc-btn-primary">Create plugin</button>
          <button id="mp-url-btn" class="lc-btn">Install from GitHub / URL</button>
        </div>
      </div>
      <div class="lc-tabs" role="tablist" aria-label="Plugin management sections">
        <button type="button" role="tab" aria-selected="true" class="lc-tab is-active" data-tab="installed">Installed</button>
        <button type="button" role="tab" aria-selected="false" class="lc-tab" data-tab="marketplace">Marketplace</button>
        <button type="button" role="tab" aria-selected="false" class="lc-tab" data-tab="capabilities">Capabilities</button>
        <button type="button" role="tab" aria-selected="false" class="lc-tab" data-tab="graph">Dependency graph</button>
        <button type="button" role="tab" aria-selected="false" class="lc-tab" data-tab="logs">Logs</button>
      </div>
      <div id="mp-filter-wrap" style="margin-bottom:12px">
        <input id="mp-filter" type="search" class="lc-input" placeholder="Filter plugins, capabilities, or categories…" aria-label="Filter plugins" style="max-width:380px" />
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
    const filterWrap = container.querySelector('#mp-filter-wrap') as HTMLElement;
    const filterInput = container.querySelector('#mp-filter') as HTMLInputElement;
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
      filterWrap.hidden = tab === 'graph';
      const q = filterQuery.trim().toLowerCase();

      const runPluginAct = async (id: string, act: string) => {
        try {
          if (act === 'edit') return void (await openEditor(id));
          if (act === 'delete') {
            const ok = await api.confirm({
              title: `Delete plugin "${id}"?`,
              message: 'The plugin will be uninstalled and unloaded from the kernel.',
              confirmLabel: 'Delete plugin',
              danger: true,
            });
            if (!ok) return;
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
      };

      if (tab === 'installed') {
        const data = await api.fetchJson('/api/kernel/plugins');
        const allPlugins: any[] = data.plugins || [];
        const plugins = allPlugins.filter((p) => {
          const isCore = Boolean(p.manifest.core || p.source === 'stdlib');
          if (tierFilter === 'core' && !isCore) return false;
          if (tierFilter === 'marketplace' && p.source !== 'marketplace') return false;
          if (tierFilter === 'custom' && p.source !== 'custom') return false;
          if (q) {
            const hay = `${p.id} ${p.manifest.name} ${p.manifest.category} ${p.manifest.description || ''} ${p.status} ${isCore ? 'core' : p.source} ${(p.manifest.provides || []).map((c: any) => c.capability).join(' ')}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
        const tierCounts = {
          all: allPlugins.length,
          core: allPlugins.filter((p) => Boolean(p.manifest.core || p.source === 'stdlib')).length,
          marketplace: allPlugins.filter((p) => p.source === 'marketplace').length,
          custom: allPlugins.filter((p) => p.source === 'custom').length,
        };
        const tierBadge = (p: any) => {
          if (p.manifest.system) return `<span class="lc-tag" title="Required by kernel bootstrap">core · essential</span>`;
          if (p.manifest.core || p.source === 'stdlib') return `<span class="lc-tag" title="Bundled with LibreCollab core">core</span>`;
          if (p.source === 'marketplace') return `<span class="lc-tag">marketplace</span>`;
          return `<span class="lc-tag">custom</span>`;
        };
        body.innerHTML = `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
          ${(['all', 'core', 'marketplace', 'custom'] as const)
            .map(
              (t) => `<button type="button" class="lc-btn lc-btn-sm ${tierFilter === t ? 'lc-btn-primary' : ''}" data-tier="${t}">${t === 'all' ? 'All' : t[0].toUpperCase() + t.slice(1)} (${tierCounts[t]})</button>`,
            )
            .join('')}
        </div>
        <div class="lc-table-panel"><div class="lc-table-wrap" tabindex="0" role="region" aria-label="Installed plugins"><table class="lc-table lc-table-responsive">
          <thead><tr><th>Plugin</th><th>Category</th><th>Status</th><th>Provides</th><th>Requires</th><th>Actions</th></tr></thead>
          <tbody>
            ${
              plugins.length === 0
                ? `<tr><td colspan="6" class="lc-muted" style="text-align:center;padding:20px">No installed plugins match "${api.esc(filterQuery)}".</td></tr>`
                : plugins
                    .map(
                      (p) => `<tr data-plugin-row="${api.esc(p.id)}">
                        <td data-label="Plugin">
                          <div class="lc-strong">${api.esc(p.manifest.name)} <span class="lc-muted">v${api.esc(p.manifest.version)}</span> ${tierBadge(p)}</div>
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
                            <button type="button" class="lc-btn lc-btn-sm" data-act="${p.enabled ? 'disable' : 'enable'}" data-id="${api.esc(p.id)}">${p.enabled ? 'Disable' : 'Enable'}</button>
                            <button type="button" class="lc-row-more" data-plugin-more="${api.esc(p.id)}" aria-label="More actions for ${api.esc(p.id)}" title="More actions">⋯</button>
                          </div>
                        </td>
                      </tr>`,
                    )
                    .join('')
            }
          </tbody>
        </table></div></div>`;

        const buildPluginMenu = (p: any) => [
          { label: 'Edit source', icon: '✎', onSelect: () => runPluginAct(p.id, 'edit') },
          { label: 'Reload plugin', icon: '↻', onSelect: () => runPluginAct(p.id, 'reload') },
          { label: p.enabled ? 'Disable plugin' : 'Enable plugin', icon: p.enabled ? '⊘' : '✓', onSelect: () => runPluginAct(p.id, p.enabled ? 'disable' : 'enable') },
          { label: 'Copy plugin ID', icon: '⧉', onSelect: () => api.copyText(p.id, `Copied "${p.id}"`) },
          { separator: true, hidden: Boolean(p.manifest.system) },
          { label: 'Delete plugin', icon: '🗑', danger: true, hidden: Boolean(p.manifest.system), onSelect: () => runPluginAct(p.id, 'delete') },
        ];

        body.querySelectorAll('[data-tier]').forEach((btn) => {
          btn.addEventListener('click', () => {
            tierFilter = btn.getAttribute('data-tier') as any;
            void loadTab();
          });
        });
        body.querySelectorAll('[data-act]').forEach((btn) => {
          btn.addEventListener('click', () => void runPluginAct(btn.getAttribute('data-id')!, btn.getAttribute('data-act')!));
        });
        body.querySelectorAll('[data-plugin-row]').forEach((row) => {
          const p = plugins.find((x) => x.id === row.getAttribute('data-plugin-row'));
          if (p) api.bindContextMenu?.(row, () => buildPluginMenu(p), { skipSelector: 'button' });
        });
        body.querySelectorAll('[data-plugin-more]').forEach((btn) => {
          btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const p = plugins.find((x) => x.id === btn.getAttribute('data-plugin-more'));
            if (p) api.showContextMenu(btn, buildPluginMenu(p), { alignEnd: true });
          });
        });
      } else if (tab === 'marketplace') {
        const data = await api.fetchJson('/api/kernel/marketplace');
        const allItems: any[] = data.items || [];
        const items = q
          ? allItems.filter((item) =>
              `${item.id} ${item.name} ${item.description || ''} ${item.category} ${(item.provides || []).map((c: any) => c.capability).join(' ')}`
                .toLowerCase()
                .includes(q),
            )
          : allItems;
        body.innerHTML =
          items.length === 0
            ? `<div class="lc-panel lc-empty-sm">No marketplace items match "${api.esc(filterQuery)}".</div>`
            : `<div class="lc-grid">${items
                .map(
                  (item) => `<div class="lc-panel" data-mp-card="${api.esc(item.id)}">
                    <div class="lc-card-head">
                      <h3>${api.esc(item.name)} <span class="lc-muted">v${api.esc(item.version)}</span></h3>
                      <div style="display:flex;align-items:center;gap:4px">
                        <span class="lc-tag">${api.esc(item.category)}</span>
                        <button type="button" class="lc-row-more" data-mp-more="${api.esc(item.id)}" aria-label="More actions for ${api.esc(item.name)}">⋯</button>
                      </div>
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
        const installItem = async (id: string) => {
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
        };
        const buildCardMenu = (item: any) => [
          { label: item.installed ? (item.enabled ? 'Reinstall plugin' : 'Enable plugin') : 'Install plugin', icon: '↓', onSelect: () => installItem(item.id) },
          { label: 'Copy plugin ID', icon: '⧉', onSelect: () => api.copyText(item.id, `Copied "${item.id}"`) },
        ];
        body.querySelectorAll('[data-install]').forEach((btn) => {
          btn.addEventListener('click', () => void installItem(btn.getAttribute('data-install')!));
        });
        body.querySelectorAll('[data-mp-card]').forEach((card) => {
          const item = items.find((x) => x.id === card.getAttribute('data-mp-card'));
          if (item) api.bindContextMenu?.(card, () => buildCardMenu(item), { skipSelector: 'button' });
        });
        body.querySelectorAll('[data-mp-more]').forEach((btn) => {
          btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const item = items.find((x) => x.id === btn.getAttribute('data-mp-more'));
            if (item) api.showContextMenu(btn, buildCardMenu(item), { alignEnd: true });
          });
        });
      } else if (tab === 'capabilities') {
        const data = await api.fetchJson('/api/kernel/capabilities');
        const allCaps: any[] = data.capabilities || [];
        const caps = q
          ? allCaps.filter((c) =>
              `${c.capability} ${c.activeProvider || ''} ${(c.consumers || []).join(' ')}`.toLowerCase().includes(q),
            )
          : allCaps;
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
        const qs = new URLSearchParams({ limit: '250' });
        if (logLevelFilter) qs.set('level', logLevelFilter);
        if (logSourceFilter) qs.set('source', logSourceFilter);
        if (q) qs.set('q', filterQuery.trim());
        const data = await api.fetchJson(`/api/kernel/logs?${qs.toString()}`);
        const logs: any[] = (data.logs || []).slice().reverse();
        body.innerHTML = `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;align-items:center">
          <select id="mp-log-level" class="lc-input" style="width:auto">
            <option value="" ${!logLevelFilter ? 'selected' : ''}>All levels</option>
            <option value="error" ${logLevelFilter === 'error' ? 'selected' : ''}>Errors</option>
            <option value="warn" ${logLevelFilter === 'warn' ? 'selected' : ''}>Warnings</option>
            <option value="info" ${logLevelFilter === 'info' ? 'selected' : ''}>Info</option>
          </select>
          <select id="mp-log-source" class="lc-input" style="width:auto">
            <option value="" ${!logSourceFilter ? 'selected' : ''}>All sources</option>
            <option value="server" ${logSourceFilter === 'server' ? 'selected' : ''}>Server</option>
            <option value="http" ${logSourceFilter === 'http' ? 'selected' : ''}>HTTP</option>
            <option value="client" ${logSourceFilter === 'client' ? 'selected' : ''}>Browser client</option>
          </select>
          <button type="button" class="lc-btn lc-btn-sm" id="mp-log-refresh">Refresh</button>
          <span class="lc-muted" style="font-size:12px">${logs.length} entries</span>
        </div>
        <div class="lc-panel"><pre class="lc-pre">${logs.length === 0 ? 'No matching log entries.' : logs
          .map((l) => {
            const req = l.requestId ? ` [req:${l.requestId}]` : '';
            const src = l.source ? ` [${l.source}]` : '';
            const head = `[${l.ts}] [${l.level.toUpperCase()}]${src}${req} [${l.pluginId}] ${l.message}`;
            return l.stack ? `${head}\n${l.stack}` : head;
          })
          .join('\n')
          .replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!)}</pre></div>`;
        body.querySelector('#mp-log-level')?.addEventListener('change', (ev) => {
          logLevelFilter = (ev.target as HTMLSelectElement).value;
          void loadTab();
        });
        body.querySelector('#mp-log-source')?.addEventListener('change', (ev) => {
          logSourceFilter = (ev.target as HTMLSelectElement).value;
          void loadTab();
        });
        body.querySelector('#mp-log-refresh')?.addEventListener('click', () => void loadTab());
      }
    };

    container.querySelectorAll('.lc-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        tab = btn.getAttribute('data-tab') as any;
        void loadTab();
      });
    });

    filterInput.addEventListener('input', () => {
      filterQuery = filterInput.value;
      void loadTab();
    });
    container.querySelector('#mp-setup-btn')?.addEventListener('click', () => void api.openSetupWizard?.());
    container.querySelector('#mp-create-btn')?.addEventListener('click', () => void openEditor(null));
    container.querySelector('#mp-url-btn')?.addEventListener('click', async () => {
      const dlg = document.createElement('dialog');
      dlg.className = 'lc-dialog';
      dlg.innerHTML = `
        <form class="lc-form" id="mp-gh-form">
          <div class="lc-dialog-header">
            <h2>Install from GitHub or URL</h2>
            <button type="button" class="lc-btn lc-btn-sm" id="mp-gh-close">Close</button>
          </div>
          <p class="lc-muted" style="font-size:12px;margin:0">Public GitHub repositories require a pinned <strong>commit SHA</strong> or <strong>semver tag</strong> by default to prevent silent supply-chain changes.</p>
          <label class="lc-field"><span>GitHub repo or bundle URL</span><input name="url" class="lc-input" required placeholder="github:owner/repo or https://github.com/owner/repo" /></label>
          <label class="lc-field"><span>Pinned commit SHA or tag</span><input name="ref" class="lc-input lc-mono" placeholder="v1.0.0 or 40-char commit SHA" /></label>
          <label class="lc-field"><span>Bundle path in repo (optional)</span><input name="path" class="lc-input lc-mono" placeholder="plugin.bundle.json" /></label>
          <label class="lc-field"><span>Expected SHA-256 digest (optional)</span><input name="expectedSha256" class="lc-input lc-mono" placeholder="64-char hex checksum" /></label>
          <label style="display:flex;align-items:center;gap:8px;font-size:12px">
            <input name="allowUnpinned" type="checkbox" />
            <span>Allow unpinned branch (not recommended)</span>
          </label>
          <div id="mp-gh-err" class="lc-error" hidden></div>
          <div class="lc-dialog-actions">
            <button type="button" class="lc-btn" id="mp-gh-cancel">Cancel</button>
            <button type="submit" class="lc-btn lc-btn-primary">Install plugin</button>
          </div>
        </form>
      `;
      document.body.appendChild(dlg);
      api.setupDialogLightDismiss(dlg);
      dlg.querySelector('#mp-gh-close')?.addEventListener('click', () => { dlg.close(); dlg.remove(); });
      dlg.querySelector('#mp-gh-cancel')?.addEventListener('click', () => { dlg.close(); dlg.remove(); });
      dlg.querySelector('#mp-gh-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const errEl = dlg.querySelector('#mp-gh-err') as HTMLElement;
        errEl.hidden = true;
        const fd = new FormData(ev.target as HTMLFormElement);
        try {
          await api.fetchJson('/api/kernel/marketplace/install', {
            method: 'POST',
            body: JSON.stringify({
              url: String(fd.get('url') || '').trim(),
              ref: String(fd.get('ref') || '').trim() || undefined,
              path: String(fd.get('path') || '').trim() || undefined,
              expectedSha256: String(fd.get('expectedSha256') || '').trim() || undefined,
              allowUnpinned: Boolean(fd.get('allowUnpinned')),
            }),
          });
          api.toast('Installed plugin from pinned source', { type: 'success' });
          dlg.close();
          dlg.remove();
          await api.reloadShellPlugins();
          await loadTab();
        } catch (err: any) {
          errEl.textContent = err.message;
          errEl.hidden = false;
        }
      });
      dlg.showModal();
    });
    form.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        form.requestSubmit();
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
