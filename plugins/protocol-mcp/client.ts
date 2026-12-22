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
            <div class="lc-kv-row"><span class="lc-kv-key">Endpoint</span><code class="lc-code-inline" id="mcp-ep"></code></div>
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
            <h2>Live registered tools (${info.tools.length})</h2>
            <div class="lc-table-wrap" tabindex="0" role="region" aria-label="Live registered MCP tools">
              <table class="lc-table lc-table-responsive">
                <thead><tr><th>Tool</th><th>Provider plugin</th><th>Permission</th><th>Description</th></tr></thead>
                <tbody>
                  ${info.tools
                    .map(
                      (t: any) => `<tr>
                        <td data-label="Tool" class="lc-nowrap"><code class="lc-code-inline">${api.esc(t.name)}</code></td>
                        <td data-label="Provider plugin" class="lc-nowrap">${api.esc(t.pluginId)}</td>
                        <td data-label="Permission" class="lc-nowrap"><span class="lc-tag">${api.esc(t.permission)}</span></td>
                        <td data-label="Description">${api.esc(t.description)}</td>
                      </tr>`,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </div>
          <div class="lc-panel">
            <h2>Resources (${info.resources.length})</h2>
            <div class="lc-table-wrap" tabindex="0" role="region" aria-label="MCP resources">
              <table class="lc-table lc-table-responsive">
                <thead><tr><th>URI</th><th>Name</th><th>Description</th></tr></thead>
                <tbody>
                  ${info.resources
                    .map(
                      (r: any) => `<tr>
                        <td data-label="URI" class="lc-nowrap"><code class="lc-code-inline">${api.esc(r.uri)}</code></td>
                        <td data-label="Name" class="lc-nowrap">${api.esc(r.name)}</td>
                        <td data-label="Description">${api.esc(r.description || '')}</td>
                      </tr>`,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </div>
        `;
        (body.querySelector('#mcp-ep') as HTMLElement).textContent = info.endpoint;
        (body.querySelector('#mcp-cfg') as HTMLElement).textContent = snippet;
        body.querySelector('#mcp-copy')?.addEventListener('click', async () => {
          await navigator.clipboard.writeText(snippet);
          api.toast('Copied MCP config');
        });
      } catch (err: any) {
        body.innerHTML = `<div class="lc-error">${api.esc(err.message)}</div>`;
      }
    },
  });
}
