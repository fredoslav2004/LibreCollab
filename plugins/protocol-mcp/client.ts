export function mount(api: any) {
  api.registerNav({
    id: 'mcp',
    label: 'MCP',
    order: 40,
    icon: 'plug',
    requiresPermission: 'mcp.access',
    render: async (container: HTMLElement) => {
      container.innerHTML = `<div class="lc-page-header"><div><h1>MCP Connection</h1><p class="lc-muted">Connect any AI agent over Streamable HTTP to collaborate on content and hot-load plugins live.</p></div></div><div id="mcp-body" class="lc-loading">Loading MCP details...</div>`;
      const body = container.querySelector('#mcp-body') as HTMLElement;
      try {
        const info = await api.fetchJson('/api/mcp/info');
        const snippet = JSON.stringify(
          {
            mcpServers: {
              librecollab: {
                url: info.endpoint,
                headers: { Authorization: 'Bearer YOUR_TOKEN_HERE' },
              },
            },
          },
          null,
          2,
        );
        body.innerHTML = `
          <div class="lc-panel">
            <div class="lc-kv-row"><span class="lc-kv-key">Endpoint</span><span style="display:flex;align-items:center;gap:8px"><code class="lc-code-inline" id="mcp-ep"></code><button type="button" class="lc-btn lc-btn-sm" id="mcp-copy-ep">Copy</button></span></div>
            <div class="lc-kv-row"><span class="lc-kv-key">Transport</span><span>${api.esc(info.transport)}</span></div>
            <div class="lc-kv-row"><span class="lc-kv-key">Auth header</span><code class="lc-code-inline">${api.esc(info.auth)}</code></div>
          </div>
          <div class="lc-panel">
            <h2>Client configuration</h2>
            <p class="lc-muted">Create a bearer token under Access &amp; Tokens, then paste it into your MCP client config.</p>
            <pre class="lc-pre"><code id="mcp-cfg"></code></pre>
            <button type="button" class="lc-btn" id="mcp-copy">Copy config</button>
          </div>
          <div class="lc-panel">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:10px">
              <h2 style="margin:0">Live registered tools (<span id="mcp-tools-count">${info.tools.length}</span>)</h2>
              <input type="search" id="mcp-filter" class="lc-input lc-input-sm" placeholder="Filter tools or resources…" aria-label="Filter MCP tools and resources" style="min-width:240px" />
            </div>
            <div class="lc-table-wrap" tabindex="0" role="region" aria-label="Live registered MCP tools">
              <table class="lc-table lc-table-responsive">
                <thead><tr><th>Tool</th><th>Provider plugin</th><th>Permission</th><th>Description</th></tr></thead>
                <tbody id="mcp-tools-body"></tbody>
              </table>
            </div>
          </div>
          <div class="lc-panel">
            <h2>Resources (<span id="mcp-res-count">${info.resources.length}</span>)</h2>
            <div class="lc-table-wrap" tabindex="0" role="region" aria-label="MCP resources">
              <table class="lc-table lc-table-responsive">
                <thead><tr><th>URI</th><th>Name</th><th>Description</th></tr></thead>
                <tbody id="mcp-res-body"></tbody>
              </table>
            </div>
          </div>
        `;
        (body.querySelector('#mcp-ep') as HTMLElement).textContent = info.endpoint;
        (body.querySelector('#mcp-cfg') as HTMLElement).textContent = snippet;
        body.querySelector('#mcp-copy')?.addEventListener('click', () => void api.copyText(snippet, 'Copied MCP config'));
        body.querySelector('#mcp-copy-ep')?.addEventListener('click', () => void api.copyText(info.endpoint, 'Copied MCP endpoint'));

        const toolsBody = body.querySelector('#mcp-tools-body') as HTMLElement;
        const resBody = body.querySelector('#mcp-res-body') as HTMLElement;
        const toolsCount = body.querySelector('#mcp-tools-count') as HTMLElement;
        const resCount = body.querySelector('#mcp-res-count') as HTMLElement;
        const filterEl = body.querySelector('#mcp-filter') as HTMLInputElement;

        const paintTables = (q: string) => {
          const needle = q.trim().toLowerCase();
          const tools = needle
            ? (info.tools || []).filter((t: any) =>
                `${t.name} ${t.pluginId} ${t.permission} ${t.description || ''}`.toLowerCase().includes(needle),
              )
            : info.tools || [];
          const resources = needle
            ? (info.resources || []).filter((r: any) =>
                `${r.uri} ${r.name} ${r.description || ''}`.toLowerCase().includes(needle),
              )
            : info.resources || [];
          toolsCount.textContent = String(tools.length);
          resCount.textContent = String(resources.length);
          toolsBody.innerHTML = tools.length
            ? tools
                .map(
                  (t: any) => `<tr data-tool-name="${api.esc(t.name)}">
                    <td data-label="Tool" class="lc-nowrap"><code class="lc-code-inline">${api.esc(t.name)}</code></td>
                    <td data-label="Provider plugin" class="lc-nowrap">${api.esc(t.pluginId)}</td>
                    <td data-label="Permission" class="lc-nowrap"><span class="lc-tag">${api.esc(t.permission)}</span></td>
                    <td data-label="Description">${api.esc(t.description)}</td>
                  </tr>`,
                )
                .join('')
            : `<tr><td colspan="4" class="lc-muted" style="text-align:center">No tools match "${api.esc(q)}".</td></tr>`;
          resBody.innerHTML = resources.length
            ? resources
                .map(
                  (r: any) => `<tr data-res-uri="${api.esc(r.uri)}">
                    <td data-label="URI" class="lc-nowrap"><code class="lc-code-inline">${api.esc(r.uri)}</code></td>
                    <td data-label="Name" class="lc-nowrap">${api.esc(r.name)}</td>
                    <td data-label="Description">${api.esc(r.description || '')}</td>
                  </tr>`,
                )
                .join('')
            : `<tr><td colspan="3" class="lc-muted" style="text-align:center">No resources match "${api.esc(q)}".</td></tr>`;

          toolsBody.querySelectorAll('[data-tool-name]').forEach((row) => {
            const name = row.getAttribute('data-tool-name')!;
            const t = tools.find((x: any) => x.name === name);
            if (!t) return;
            api.bindContextMenu?.(row, () => [
              { label: 'Copy tool name', icon: '⧉', onSelect: () => api.copyText(t.name, `Copied "${t.name}"`) },
              {
                label: 'Copy JSON call snippet',
                icon: '{}',
                onSelect: () => api.copyText(JSON.stringify({ name: t.name, arguments: {} }, null, 2), 'Copied tool call JSON'),
              },
            ]);
          });
          resBody.querySelectorAll('[data-res-uri]').forEach((row) => {
            const uri = row.getAttribute('data-res-uri')!;
            const r = resources.find((x: any) => x.uri === uri);
            if (!r) return;
            api.bindContextMenu?.(row, () => [
              { label: 'Copy URI', icon: '⧉', onSelect: () => api.copyText(r.uri, 'Copied resource URI') },
              { label: 'Copy name', icon: '✎', onSelect: () => api.copyText(r.name, 'Copied resource name') },
            ]);
          });
        };

        filterEl.addEventListener('input', () => paintTables(filterEl.value));
        paintTables('');
      } catch (err: any) {
        body.innerHTML = `<div class="lc-error">${api.esc(err.message)}</div>`;
      }
    },
  });
}
