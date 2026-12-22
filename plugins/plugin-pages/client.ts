export function mount(api: any) {
  api.registerNav({
    id: 'pages',
    label: 'Pages',
    order: 10,
    icon: 'file',
    render: async (container: HTMLElement) => {
      let selectedId: string | null = null;
      let mode: 'view' | 'edit' | 'revisions' = 'view';
      let search = '';
      let spaceFilter = '';
      let items: any[] = [];
      let spaces: any[] = [];
      let renderers: any[] = [];

      container.innerHTML = `
        <div class="lc-split">
          <aside class="lc-split-side">
            <div class="lc-side-top">
              <input id="pg-search" class="lc-input" type="search" placeholder="Search items..." />
              <select id="pg-space" class="lc-input"><option value="">All spaces</option></select>
              <button id="pg-new" class="lc-btn lc-btn-primary">New item</button>
            </div>
            <div id="pg-list" class="lc-item-list"></div>
          </aside>
          <section id="pg-main" class="lc-split-main"></section>
        </div>
        <dialog id="pg-new-dialog" class="lc-dialog" closedby="any" aria-labelledby="pg-new-title">
          <form id="pg-new-form" method="dialog" class="lc-form">
            <h2 id="pg-new-title">Create content item</h2>
            <label class="lc-field"><span>Title</span><input name="title" class="lc-input" required placeholder="Architecture Decision 01" /></label>
            <div class="lc-form-row">
              <label class="lc-field"><span>Space</span><input name="space" class="lc-input" value="general" required /></label>
              <label class="lc-field"><span>Format (mediaType)</span>
                <input name="mediaType" id="pg-mt-input" class="lc-input" list="pg-mt-list" value="text/markdown" required />
                <datalist id="pg-mt-list"></datalist>
              </label>
            </div>
            <label class="lc-field"><span>Content</span><textarea name="bodyText" id="pg-new-body" class="lc-textarea" rows="8" placeholder="Any format: Markdown, Mermaid, PlantUML, JSON, CSV, plain text..."></textarea></label>
            <div class="lc-dialog-actions">
              <button type="button" class="lc-btn" id="pg-new-cancel">Cancel</button>
              <button type="submit" class="lc-btn lc-btn-primary">Create item</button>
            </div>
          </form>
        </dialog>
      `;

      const listEl = container.querySelector('#pg-list') as HTMLElement;
      const mainEl = container.querySelector('#pg-main') as HTMLElement;
      const searchEl = container.querySelector('#pg-search') as HTMLInputElement;
      const spaceEl = container.querySelector('#pg-space') as HTMLSelectElement;
      const dialog = container.querySelector('#pg-new-dialog') as HTMLDialogElement;
      const form = container.querySelector('#pg-new-form') as HTMLFormElement;
      const mtList = container.querySelector('#pg-mt-list') as HTMLElement;
      const mtInput = container.querySelector('#pg-mt-input') as HTMLInputElement;
      const newBody = container.querySelector('#pg-new-body') as HTMLTextAreaElement;

      api.setupDialogLightDismiss(dialog);

      const loadList = async () => {
        const qs = new URLSearchParams();
        if (spaceFilter) qs.set('space', spaceFilter);
        if (search) qs.set('search', search);
        const [contentData, rendererData] = await Promise.all([
          api.fetchJson(`/api/content?${qs.toString()}`),
          api.fetchJson('/api/renderers').catch(() => ({ renderers: [] })),
        ]);
        items = contentData.items || [];
        spaces = contentData.spaces || [];
        renderers = rendererData.renderers || [];

        const prevSpace = spaceEl.value;
        spaceEl.innerHTML = `<option value="">All spaces</option>${spaces
          .map((s) => `<option value="${api.esc(s.space)}">${api.esc(s.space)} (${s.count})</option>`)
          .join('')}`;
        spaceEl.value = prevSpace;

        const builtInTypes = [
          ...renderers.map((r) => ({ mediaType: r.mediaType, label: r.label, template: r.template })),
          { mediaType: 'text/plain', label: 'Plain text', template: '' },
          { mediaType: 'application/json', label: 'JSON', template: '{\n  "key": "value"\n}\n' },
          { mediaType: 'text/csv', label: 'CSV', template: 'name,value\nalpha,1\n' },
        ];
        const unique = new Map<string, any>();
        for (const t of builtInTypes) {
          if (!unique.has(t.mediaType)) unique.set(t.mediaType, t);
        }
        mtList.innerHTML = [...unique.values()]
          .map((t) => `<option value="${api.esc(t.mediaType)}">${api.esc(t.label)}</option>`)
          .join('');

        if (!selectedId && items.length > 0) selectedId = items[0].id;
        if (selectedId && !items.some((i) => i.id === selectedId)) {
          selectedId = items[0]?.id ?? null;
        }

        if (items.length === 0) {
          listEl.innerHTML = `<div class="lc-empty-sm">No items yet. Create one to start collaborating.</div>`;
        } else {
          listEl.innerHTML = items
            .map(
              (item) => `<button type="button" class="lc-item-row ${item.id === selectedId ? 'is-active' : ''}" data-id="${api.esc(item.id)}">
                <div class="lc-item-title">${api.esc(item.title)}</div>
                <div class="lc-item-meta">${api.esc(item.space)} · ${api.esc(item.mediaType)} · v${item.version}</div>
              </button>`,
            )
            .join('');
          listEl.querySelectorAll('.lc-item-row').forEach((btn) => {
            btn.addEventListener('click', () => {
              selectedId = btn.getAttribute('data-id');
              mode = 'view';
              renderListActive();
              void renderSelected();
            });
          });
        }
      };

      const renderListActive = () => {
        listEl.querySelectorAll('.lc-item-row').forEach((btn) => {
          btn.classList.toggle('is-active', btn.getAttribute('data-id') === selectedId);
        });
      };

      const renderSelected = async () => {
        if (!selectedId) {
          mainEl.innerHTML = `<div class="lc-empty"><h2>No item selected</h2><p class="lc-muted">Select an item on the left or create a new one in any format.</p></div>`;
          return;
        }
        const data = await api.fetchJson(`/api/content/${encodeURIComponent(selectedId)}`);
        const item = data.item;
        const links = data.links || [];

        mainEl.innerHTML = `
          <div class="lc-doc-bar">
            <div style="min-width:0">
              <h1>${api.esc(item.title)}</h1>
              <div class="lc-muted lc-doc-meta"><span>${api.esc(item.space)}/${api.esc(item.slug)}</span> · <span class="lc-tag">${api.esc(item.mediaType)}</span> · <span>v${item.version}</span></div>
            </div>
            <div class="lc-btn-group">
              <button type="button" class="lc-btn ${mode === 'view' ? 'lc-btn-active' : ''}" data-mode="view">View</button>
              <button type="button" class="lc-btn ${mode === 'edit' ? 'lc-btn-active' : ''}" data-mode="edit">Edit</button>
              <button type="button" class="lc-btn ${mode === 'revisions' ? 'lc-btn-active' : ''}" data-mode="revisions">History</button>
              <button type="button" class="lc-btn lc-btn-danger" id="pg-del">Delete</button>
            </div>
          </div>
          <div id="pg-content-area" class="lc-doc-body"></div>
        `;

        mainEl.querySelectorAll('[data-mode]').forEach((btn) => {
          btn.addEventListener('click', () => {
            mode = btn.getAttribute('data-mode') as any;
            void renderSelected();
          });
        });

        mainEl.querySelector('#pg-del')?.addEventListener('click', async () => {
          if (!confirm(`Delete "${item.title}"?`)) return;
          await api.fetchJson(`/api/content/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
          api.toast('Deleted item');
          selectedId = null;
          await loadList();
          await renderSelected();
        });

        const area = mainEl.querySelector('#pg-content-area') as HTMLElement;

        if (mode === 'view') {
          const rendered = document.createElement('div');
          area.appendChild(rendered);
          await api.renderContent(item.mediaType, item.bodyText || '', rendered, item);
          if (links.length > 0) {
            const rel = document.createElement('div');
            rel.className = 'lc-panel';
            rel.style.marginTop = '24px';
            rel.innerHTML = `<h3>Links</h3><ul>${links
              .map(
                (l: any) =>
                  `<li>${api.esc(l.relation_type)}: ${api.esc(l.source_title)} → ${api.esc(l.target_title)}</li>`,
              )
              .join('')}</ul>`;
            area.appendChild(rel);
          }
        } else if (mode === 'edit') {
          area.innerHTML = `
            <form id="pg-edit-form" class="lc-form">
              <div class="lc-form-row">
                <label class="lc-field"><span>Title</span><input name="title" class="lc-input" value="${api.esc(item.title)}" required /></label>
                <label class="lc-field"><span>Format (mediaType)</span><input name="mediaType" class="lc-input" value="${api.esc(item.mediaType)}" list="pg-mt-list" required /></label>
              </div>
              <label class="lc-field"><span>Body</span><textarea name="bodyText" class="lc-textarea lc-mono" rows="18">${api.esc(item.bodyText || '')}</textarea></label>
              <label class="lc-field"><span>Revision note</span><input name="note" class="lc-input" placeholder="Describe what changed" /></label>
              <div class="lc-btn-group">
                <button type="submit" class="lc-btn lc-btn-primary">Save changes</button>
              </div>
            </form>
          `;
          area.querySelector('#pg-edit-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target as HTMLFormElement);
            try {
              await api.fetchJson(`/api/content/${encodeURIComponent(item.id)}`, {
                method: 'PUT',
                body: JSON.stringify({
                  title: fd.get('title'),
                  mediaType: fd.get('mediaType'),
                  bodyText: fd.get('bodyText'),
                  note: fd.get('note') || undefined,
                  expectedVersion: item.version,
                }),
              });
              api.toast('Saved changes');
              mode = 'view';
              await loadList();
              await renderSelected();
            } catch (err: any) {
              api.toast(err.message, true);
            }
          });
        } else if (mode === 'revisions') {
          const revData = await api.fetchJson(`/api/content/${encodeURIComponent(item.id)}/revisions`);
          const revs = revData.revisions || [];
          area.innerHTML = `<div class="lc-stack">${revs
            .map(
              (r: any) => `<div class="lc-panel">
                <div class="lc-kv-row">
                  <strong>v${r.version} · ${api.esc(r.title)}</strong>
                  <span class="lc-muted">${api.esc(r.author || 'unknown')} · ${api.esc(new Date(r.createdAt).toLocaleString())}</span>
                </div>
                <div class="lc-muted">${api.esc(r.note || '')} · <span class="lc-tag">${api.esc(r.mediaType)}</span></div>
                <pre class="lc-pre">${api.esc((r.bodyText || '').slice(0, 600))}</pre>
              </div>`,
            )
            .join('')}</div>`;
        }
      };

      searchEl.addEventListener('input', () => {
        search = searchEl.value.trim();
        void loadList().then(renderSelected);
      });
      spaceEl.addEventListener('change', () => {
        spaceFilter = spaceEl.value;
        void loadList().then(renderSelected);
      });
      container.querySelector('#pg-new')?.addEventListener('click', () => {
        form.reset();
        mtInput.value = 'text/markdown';
        dialog.showModal();
      });
      container.querySelector('#pg-new-cancel')?.addEventListener('click', () => dialog.close());
      mtInput.addEventListener('change', () => {
        const match = renderers.find((r) => r.mediaType === mtInput.value);
        if (match?.template && !newBody.value.trim()) newBody.value = match.template;
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(form);
        try {
          const created = await api.fetchJson('/api/content', {
            method: 'POST',
            body: JSON.stringify({
              title: fd.get('title'),
              space: fd.get('space'),
              mediaType: fd.get('mediaType'),
              bodyText: fd.get('bodyText'),
            }),
          });
          dialog.close();
          selectedId = created.item.id;
          mode = 'view';
          api.toast('Created item');
          await loadList();
          await renderSelected();
        } catch (err: any) {
          api.toast(err.message, true);
        }
      });

      const unsub = api.onEvent('content:updated', () => void loadList());
      await loadList();
      await renderSelected();
      return () => unsub();
    },
  });
}
