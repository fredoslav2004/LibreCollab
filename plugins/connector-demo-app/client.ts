export function mount(api: any) {
  const render = async (container: HTMLElement) => {
    container.innerHTML = `<div class="lc-loading">Connecting to Demo Ops App…</div>`;
    const data = await api.fetchJson('/api/connectors/demo-app/overview').catch((err: any) => ({
      connected: false,
      error: err.message,
      recentWebhooks: [],
    }));
    const remote = data.remote || { tasks: [], flags: [], incidents: [] };
    container.innerHTML = `
      <div class="lc-page-header">
        <div>
          <h1>Demo Ops App Connector</h1>
          <p class="lc-muted">Reference integration: REST proxy, HMAC-signed webhooks, outbound actions, and MCP tools.</p>
        </div>
        <div class="lc-btn-group">
          <span class="lc-status ${data.connected ? 'lc-status-active' : 'lc-status-failed'}">${data.connected ? 'connected' : 'unreachable'}</span>
          <button type="button" class="lc-btn" id="da-refresh">Refresh</button>
        </div>
      </div>
      ${
        !data.connected
          ? `<div class="lc-panel" style="margin-bottom:14px"><div class="lc-error-inline">Cannot reach <code>${api.esc(data.baseUrl || '')}</code>: ${api.esc(data.error || 'offline')}</div></div>`
          : ''
      }
      <div class="lc-grid" style="margin-bottom:14px">
        <div class="lc-panel">
          <h3>Tasks (${(remote.tasks || []).length})</h3>
          <form id="da-task-form" style="display:flex;gap:8px;margin-bottom:10px">
            <input name="title" class="lc-input" placeholder="Create remote task…" required />
            <button type="submit" class="lc-btn lc-btn-primary">Add</button>
          </form>
          ${(remote.tasks || [])
            .map(
              (t: any) => `<div class="lc-kv-row"><span>${api.esc(t.title)}</span><span class="lc-tag">${api.esc(t.status)}</span></div>`,
            )
            .join('') || '<p class="lc-muted">No tasks.</p>'}
        </div>
        <div class="lc-panel">
          <h3>Feature Flags</h3>
          ${(remote.flags || [])
            .map(
              (f: any) => `<div class="lc-kv-row"><span>${api.esc(f.label)}</span><button type="button" class="lc-btn lc-btn-sm" data-flag="${api.esc(f.id)}">${f.enabled ? 'ON' : 'OFF'}</button></div>`,
            )
            .join('') || '<p class="lc-muted">No flags.</p>'}
        </div>
      </div>
      <div class="lc-panel" style="margin-bottom:14px">
        <h3>Connection Settings</h3>
        <form id="da-cfg-form" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
          <label class="lc-field" style="flex:1;min-width:220px"><span>Demo App URL</span><input name="baseUrl" class="lc-input" value="${api.esc(data.baseUrl || '')}" placeholder="https://demo-app.experimenting.collab.eduardfekete.com" /></label>
          <button type="submit" class="lc-btn">Save</button>
        </form>
      </div>
      <div class="lc-panel">
        <h3>Inbound Webhooks (${(data.recentWebhooks || []).length})</h3>
        <pre class="lc-pre">${api.esc(JSON.stringify((data.recentWebhooks || []).slice(0, 12), null, 2))}</pre>
      </div>
    `;

    container.querySelector('#da-refresh')?.addEventListener('click', () => void render(container));
    container.querySelector('#da-task-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const title = String(new FormData(ev.target as HTMLFormElement).get('title') || '').trim();
      if (!title) return;
      try {
        await api.fetchJson('/api/connectors/demo-app/tasks', { method: 'POST', body: JSON.stringify({ title }) });
        api.toast('Created task in Demo Ops App', { type: 'success' });
        await render(container);
      } catch (err: any) {
        api.toast(err.message, true);
      }
    });
    container.querySelectorAll('[data-flag]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api.fetchJson(`/api/connectors/demo-app/flags/${encodeURIComponent(btn.getAttribute('data-flag')!)}/toggle`, { method: 'POST' });
          await render(container);
        } catch (err: any) {
          api.toast(err.message, true);
        }
      });
    });
    container.querySelector('#da-cfg-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const baseUrl = String(new FormData(ev.target as HTMLFormElement).get('baseUrl') || '').trim();
      try {
        await api.fetchJson('/api/connectors/demo-app/config', { method: 'POST', body: JSON.stringify({ baseUrl }) });
        api.toast('Updated connector URL', { type: 'success' });
        await render(container);
      } catch (err: any) {
        api.toast(err.message, true);
      }
    });
  };

  api.registerNavItem({
    id: 'demo-app',
    label: 'Demo App',
    icon: '🔌',
    order: 85,
    render,
  });
}
