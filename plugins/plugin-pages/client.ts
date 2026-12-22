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
      let workspaces: Array<{ id: string; name: string }> = [];
      let trashCount = 0;
      let activeEditor: any = null;
      const selectedIds = new Set<string>();
      const canWrite = api.hasPermission('content.write');
      const canDelete = api.hasPermission('content.delete');
      let activeWorkspaceId = 'experimenting';
      try {
        activeWorkspaceId = localStorage.getItem('lc_active_space') || 'experimenting';
      } catch {
        // ignore
      }
      const getActiveSpaceName = () => {
        const match = workspaces.find((s) => s.id === activeWorkspaceId);
        if (match?.name) return match.name;
        return activeWorkspaceId.charAt(0).toUpperCase() + activeWorkspaceId.slice(1);
      };

      container.innerHTML = `
        <div class="lc-split">
          <aside class="lc-split-side">
            <div class="lc-side-top">
              <input id="pg-search" class="lc-input" type="search" placeholder="Search items..." aria-label="Search items" />
              <select id="pg-space" class="lc-input" aria-label="Filter by folder"><option value="">All folders</option></select>
              <div style="display:flex;gap:6px">
                ${canWrite ? `<button type="button" id="pg-new" class="lc-btn lc-btn-primary" style="flex:1">New</button>` : ''}
                ${canWrite ? `<button type="button" id="pg-tpl" class="lc-btn" title="New from template" aria-label="New from template">✨</button>` : ''}
                <button type="button" id="pg-trash" class="lc-btn" title="Trash" aria-label="Open Trash">🗑 <span id="pg-trash-count"></span></button>
              </div>
            </div>
            <div id="pg-bulk-bar" class="lc-bulk-bar" hidden>
              <span id="pg-bulk-count" class="lc-strong" style="font-size:12px"></span>
              <div class="lc-btn-group">
                ${canWrite ? `<button type="button" class="lc-btn lc-btn-sm" id="pg-bulk-move">Move</button>` : ''}
                ${canDelete ? `<button type="button" class="lc-btn lc-btn-sm lc-btn-danger" id="pg-bulk-del">Delete</button>` : ''}
                <button type="button" class="lc-btn lc-btn-sm" id="pg-bulk-clear">Clear</button>
              </div>
            </div>
            <div id="pg-list" class="lc-item-list"></div>
          </aside>
          <section id="pg-main" class="lc-split-main"></section>
        </div>
      `;

      const listEl = container.querySelector('#pg-list') as HTMLElement;
      const mainEl = container.querySelector('#pg-main') as HTMLElement;
      const searchEl = container.querySelector('#pg-search') as HTMLInputElement;
      const spaceEl = container.querySelector('#pg-space') as HTMLSelectElement;
      const trashCountEl = container.querySelector('#pg-trash-count') as HTMLElement;
      const bulkBar = container.querySelector('#pg-bulk-bar') as HTMLElement;
      const bulkCountEl = container.querySelector('#pg-bulk-count') as HTMLElement;

      const destroyEditor = () => {
        if (activeEditor) {
          activeEditor.destroy?.();
          activeEditor = null;
        }
      };

      const syncBulkBar = () => {
        for (const id of [...selectedIds]) {
          if (!items.some((i) => i.id === id)) selectedIds.delete(id);
        }
        bulkBar.hidden = selectedIds.size === 0;
        bulkCountEl.textContent = `${selectedIds.size} selected`;
      };

      const refreshTrashCount = async () => {
        const data = await api.fetchJson(`/api/content/trash?workspace=${encodeURIComponent(activeWorkspaceId)}`).catch(() => ({ items: [] }));
        trashCount = (data.items || []).length;
        trashCountEl.textContent = trashCount > 0 ? String(trashCount) : '';
      };

      const renameItem = async (item: any, nextTitle: string) => {
        const updated = await api.patchContent(item.id, { title: nextTitle, expectedVersion: item.version });
        Object.assign(item, updated);
        api.toast(`Renamed to "${nextTitle}"`);
        await loadList();
        if (selectedId === item.id && mode === 'view') await renderSelected();
      };

      const duplicateItem = async (item: any) => {
        try {
          const res = await api.fetchJson(`/api/content/${encodeURIComponent(item.id)}/duplicate`, { method: 'POST' });
          api.toast(`Duplicated "${item.title}"`, { type: 'success' });
          selectedId = res.item.id;
          mode = 'view';
          await loadList();
          await renderSelected();
        } catch (err: any) {
          api.toast(err?.message || 'Failed to duplicate page', true);
          api.reportError?.(err, { pluginId: 'plugin-pages', action: 'duplicate', itemId: item.id });
        }
      };

      const moveItems = async (targetItems: any[]) => {
        await api.openMoveDialog({
          items: targetItems,
          workspaces,
          folders: spaces.map((s) => s.space),
          pages: items,
          currentWorkspaceId: activeWorkspaceId,
          currentSpace: targetItems[0]?.space || spaceFilter || 'general',
          onMove: async (payload: any) => {
            await api.fetchJson('/api/content/bulk-move', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            selectedIds.clear();
            api.toast(`Moved ${targetItems.length} ${targetItems.length === 1 ? 'item' : 'items'}`);
            await loadList();
            await renderSelected();
          },
        });
      };

      const deleteItem = async (item: any) => {
        await api.deleteWithUndo(item, {
          onDeleted: async () => {
            selectedIds.delete(item.id);
            if (selectedId === item.id) selectedId = null;
            await loadList();
            await renderSelected();
          },
          onRestored: async (restored: any) => {
            selectedId = restored.id;
            await loadList();
            await renderSelected();
          },
        });
      };

      const buildItemMenu = (item: any, titleElForRename?: HTMLElement | null) =>
        api.buildContextMenu('content-item', item, [
          {
            label: 'Open',
            icon: '↗',
            onSelect: () => {
              selectedId = item.id;
              mode = 'view';
              renderListActive();
              return renderSelected();
            },
          },
          {
            label: 'Edit',
            icon: '✎',
            hidden: !canWrite,
            onSelect: () => {
              selectedId = item.id;
              mode = 'edit';
              renderListActive();
              return renderSelected();
            },
          },
          {
            label: 'Rename',
            icon: 'I',
            hidden: !canWrite,
            shortcut: 'F2',
            onSelect: async () => {
              if (titleElForRename) {
                api.startInlineRename(titleElForRename, item.title, (next: string) => renameItem(item, next));
              } else {
                const next = await api.prompt({ title: 'Rename item', label: 'Title', defaultValue: item.title, confirmLabel: 'Rename' });
                if (next && next.trim()) await renameItem(item, next.trim());
              }
            },
          },
          { label: 'Duplicate', icon: '⧉', hidden: !canWrite, onSelect: () => duplicateItem(item) },
          { label: 'Move to…', icon: '📁', hidden: !canWrite, onSelect: () => moveItems([item]) },
          {
            label: 'Copy reference',
            icon: '#',
            onSelect: () => api.copyText(`${item.space}/${item.slug}`, `Copied ${item.space}/${item.slug}`),
          },
          {
            label: 'Version history',
            icon: '↺',
            onSelect: () => {
              selectedId = item.id;
              mode = 'revisions';
              renderListActive();
              return renderSelected();
            },
          },
          { separator: true, hidden: !canDelete },
          { label: 'Move to Trash', icon: '🗑', danger: true, hidden: !canDelete, onSelect: () => deleteItem(item) },
        ]);

      const loadList = async () => {
        const qs = new URLSearchParams();
        qs.set('workspace', activeWorkspaceId);
        if (spaceFilter) qs.set('space', spaceFilter);
        if (search) qs.set('search', search);
        const [contentData, spacesData] = await Promise.all([
          api.fetchJson(`/api/content?${qs.toString()}`),
          api.fetchJson('/api/spaces').catch(() => ({ spaces: [] })),
        ]);
        items = contentData.items || [];
        spaces = contentData.spaces || [];
        if (Array.isArray(spacesData?.spaces) && spacesData.spaces.length > 0) {
          workspaces = spacesData.spaces;
        }
        void refreshTrashCount();

        const prevSpace = spaceFilter || spaceEl.value;
        spaceEl.innerHTML = `<option value="">All folders</option>${spaces
          .map((s) => `<option value="${api.esc(s.space)}">${api.esc(s.space)} (${s.count})</option>`)
          .join('')}`;
        spaceEl.value = spaces.some((s) => s.space === prevSpace) ? prevSpace : '';

        if (!selectedId && items.length > 0) selectedId = items[0].id;
        if (selectedId && !items.some((i) => i.id === selectedId)) {
          selectedId = items[0]?.id ?? null;
        }
        syncBulkBar();

        if (items.length === 0) {
          const emptyMsg =
            !search && !spaceFilter
              ? `No items yet in "${api.esc(getActiveSpaceName())}". Create one or drop a file here.`
              : 'No items match your filter.';
          listEl.innerHTML = `<div class="lc-empty-sm">${emptyMsg}</div>`;
          return;
        }

        listEl.innerHTML = items
          .map(
            (item) => `<div class="lc-item-row ${item.id === selectedId ? 'is-active' : ''}" data-id="${api.esc(item.id)}" style="display:flex;align-items:flex-start;gap:6px;cursor:pointer">
              <input type="checkbox" data-sel-id="${api.esc(item.id)}" ${selectedIds.has(item.id) ? 'checked' : ''} aria-label="Select ${api.esc(item.title)}" style="margin-top:4px;flex:none" />
              <div style="flex:1;min-width:0" data-open-item="${api.esc(item.id)}">
                <div class="lc-item-title" data-row-title>${api.esc(item.metadata?.icon ? `${item.metadata.icon} ` : '')}${api.esc(item.title)}</div>
                <div class="lc-item-meta">${api.esc(item.space)} · ${api.esc(item.mediaType)} · v${item.version}</div>
              </div>
              <button type="button" class="lc-row-more" data-item-more="${api.esc(item.id)}" aria-label="More actions for ${api.esc(item.title)}" title="More actions">⋯</button>
            </div>`,
          )
          .join('');

        listEl.querySelectorAll<HTMLElement>('.lc-item-row').forEach((row) => {
          const id = row.getAttribute('data-id')!;
          const item = items.find((i) => i.id === id);
          if (!item) return;
          const titleEl = row.querySelector('[data-row-title]') as HTMLElement | null;
          row.querySelector('[data-open-item]')?.addEventListener('click', () => {
            selectedId = id;
            mode = 'view';
            renderListActive();
            void renderSelected();
          });
          row.querySelector('[data-sel-id]')?.addEventListener('change', (ev) => {
            ev.stopPropagation();
            const checked = (ev.target as HTMLInputElement).checked;
            if (checked) selectedIds.add(id);
            else selectedIds.delete(id);
            syncBulkBar();
          });
          row.querySelector('[data-item-more]')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            api.showContextMenu(ev.currentTarget as Element, buildItemMenu(item, titleEl), { alignEnd: true });
          });
          api.bindContextMenu?.(row, () => buildItemMenu(item, titleEl), { skipSelector: 'input, button' });
        });
      };

      const renderListActive = () => {
        listEl.querySelectorAll('.lc-item-row').forEach((row) => {
          row.classList.toggle('is-active', row.getAttribute('data-id') === selectedId);
        });
      };

      const openCreateEditor = (initial: any = {}) => {
        destroyEditor();
        selectedId = null;
        renderListActive();
        mainEl.innerHTML = `<div class="lc-doc-bar"><h1 style="margin:0">New page</h1><div class="lc-btn-group"><button type="button" class="lc-btn lc-btn-sm" id="pg-create-tpl">Choose template</button></div></div><div id="pg-create-host"></div>`;
        mainEl.querySelector('#pg-create-tpl')?.addEventListener('click', () => {
          void api.openTemplatePicker({
            onSelect: (tpl: any) => openCreateEditor({ title: tpl.title, mediaType: tpl.mediaType, bodyText: tpl.bodyText, metadata: tpl.icon ? { icon: tpl.icon } : {} }),
          });
        });
        const host = mainEl.querySelector('#pg-create-host') as HTMLElement;
        activeEditor = api.createEditor(host, {
          title: initial.title || '',
          bodyText: initial.bodyText || '',
          mediaType: initial.mediaType || '',
          space: spaceFilter || 'general',
          workspaceId: activeWorkspaceId,
          metadata: initial.metadata || {},
          workspaces,
          folders: spaces.map((s) => s.space),
          pages: items,
          saveLabel: 'Create page',
          onCancel: () => {
            destroyEditor();
            selectedId = items[0]?.id ?? null;
            void renderSelected();
          },
          onSave: async (val: any) => {
            const payload: Record<string, unknown> = {
              workspaceId: val.workspaceId || activeWorkspaceId,
              space: val.space || 'general',
              bodyText: val.bodyText,
              metadata: val.metadata,
            };
            if (val.title) payload.title = val.title;
            if (val.mediaType) payload.mediaType = val.mediaType;
            try {
              const created = await api.fetchJson('/api/content', { method: 'POST', body: JSON.stringify(payload) });
              destroyEditor();
              selectedId = created.item.id;
              mode = 'view';
              api.toast(`Created "${created.item.title}"`, { type: 'success' });
              await loadList();
              await renderSelected();
            } catch (err: any) {
              api.toast(err.message, true);
            }
          },
        });
      };

      const renderSelected = async () => {
        destroyEditor();
        if (!selectedId) {
          mainEl.innerHTML = `<div class="lc-empty"><h2>No item selected</h2><p class="lc-muted">Select an item on the left, create from a template, or drop files here.</p>${canWrite ? `<div class="lc-btn-group" style="justify-content:center;margin-top:12px"><button type="button" class="lc-btn lc-btn-primary" id="pg-empty-new">New page</button><button type="button" class="lc-btn" id="pg-empty-tpl">Browse templates</button></div>` : ''}</div>`;
          mainEl.querySelector('#pg-empty-new')?.addEventListener('click', () => openCreateEditor());
          mainEl.querySelector('#pg-empty-tpl')?.addEventListener('click', () =>
            api.openTemplatePicker({
              onSelect: (tpl: any) => openCreateEditor({ title: tpl.title, mediaType: tpl.mediaType, bodyText: tpl.bodyText, metadata: tpl.icon ? { icon: tpl.icon } : {} }),
            }),
          );
          return;
        }
        const data = await api.fetchJson(`/api/content/${encodeURIComponent(selectedId)}`);
        const item = data.item;
        const links = data.links || [];

        mainEl.innerHTML = `
          ${item.metadata?.cover ? `<div style="height:96px;border-radius:6px;margin-bottom:12px;background:${api.esc(item.metadata.cover)}"></div>` : ''}
          <div class="lc-doc-bar">
            <div style="min-width:0">
              <h1 id="pg-doc-title" title="${canWrite ? 'Double-click to rename' : ''}">${api.esc(item.metadata?.icon ? `${item.metadata.icon} ` : '')}${api.esc(item.title)}</h1>
              <div class="lc-muted lc-doc-meta"><span>${api.esc(item.space)}/${api.esc(item.slug)}</span> · <span class="lc-tag">${api.esc(item.mediaType)}</span> · <span>v${item.version}</span></div>
            </div>
            <div class="lc-btn-group">
              <button type="button" class="lc-btn ${mode === 'view' ? 'lc-btn-active' : ''}" data-mode="view">View</button>
              ${canWrite ? `<button type="button" class="lc-btn ${mode === 'edit' ? 'lc-btn-active' : ''}" data-mode="edit">Edit</button>` : ''}
              <button type="button" class="lc-btn ${mode === 'revisions' ? 'lc-btn-active' : ''}" data-mode="revisions">History</button>
              ${canWrite ? `<button type="button" class="lc-btn" id="pg-dup" title="Duplicate page">Duplicate</button>` : ''}
              <button type="button" class="lc-row-more" id="pg-doc-more" aria-label="Page actions" title="More actions">⋯</button>
            </div>
          </div>
          <div id="pg-content-area" class="lc-doc-body"></div>
        `;

        const docTitleEl = mainEl.querySelector('#pg-doc-title') as HTMLElement;
        if (canWrite) {
          docTitleEl?.addEventListener('dblclick', () =>
            api.startInlineRename(docTitleEl, item.title, (next: string) => renameItem(item, next)),
          );
        }
        mainEl.querySelectorAll('[data-mode]').forEach((btn) => {
          btn.addEventListener('click', () => {
            mode = btn.getAttribute('data-mode') as any;
            void renderSelected();
          });
        });
        mainEl.querySelector('#pg-dup')?.addEventListener('click', () => void duplicateItem(item));
        mainEl.querySelector('#pg-doc-more')?.addEventListener('click', (ev) => {
          api.showContextMenu(ev.currentTarget as Element, buildItemMenu(item, docTitleEl), { alignEnd: true });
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
          activeEditor = api.createEditor(area, {
            item,
            workspaces,
            folders: spaces.map((s) => s.space),
            pages: items,
            saveLabel: 'Save changes',
            onCancel: () => {
              mode = 'view';
              void renderSelected();
            },
            onSave: async (val: any) => {
              try {
                await api.fetchJson(`/api/content/${encodeURIComponent(item.id)}`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    title: val.title || item.title,
                    mediaType: val.mediaType || item.mediaType,
                    space: val.space || item.space,
                    workspaceId: val.workspaceId || item.workspaceId,
                    bodyText: val.bodyText,
                    metadata: val.metadata,
                    note: val.note || undefined,
                    expectedVersion: item.version,
                  }),
                });
                api.toast('Saved changes', { type: 'success' });
                mode = 'view';
                await loadList();
                await renderSelected();
              } catch (err: any) {
                api.toast(err.message, true);
              }
            },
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
      container.querySelector('#pg-new')?.addEventListener('click', () => openCreateEditor());
      container.querySelector('#pg-tpl')?.addEventListener('click', () =>
        api.openTemplatePicker({
          onSelect: (tpl: any) => openCreateEditor({ title: tpl.title, mediaType: tpl.mediaType, bodyText: tpl.bodyText, metadata: tpl.icon ? { icon: tpl.icon } : {} }),
        }),
      );
      container.querySelector('#pg-trash')?.addEventListener('click', () =>
        api.openTrashDialog({
          workspaceId: activeWorkspaceId,
          onRestored: async (item: any) => {
            if (item?.id) selectedId = item.id;
            await loadList();
            await renderSelected();
          },
        }),
      );
      container.querySelector('#pg-bulk-clear')?.addEventListener('click', () => {
        selectedIds.clear();
        syncBulkBar();
        listEl.querySelectorAll<HTMLInputElement>('[data-sel-id]').forEach((cb) => {
          cb.checked = false;
        });
      });
      container.querySelector('#pg-bulk-move')?.addEventListener('click', () => {
        const target = items.filter((i) => selectedIds.has(i.id));
        if (target.length) void moveItems(target);
      });
      container.querySelector('#pg-bulk-del')?.addEventListener('click', async () => {
        const ids = [...selectedIds];
        if (!ids.length) return;
        await api.fetchJson('/api/content/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) });
        selectedIds.clear();
        if (selectedId && ids.includes(selectedId)) selectedId = null;
        await loadList();
        await renderSelected();
        api.toast(`Moved ${ids.length} items to Trash`, {
          actionLabel: 'Undo',
          duration: 8000,
          onAction: async () => {
            for (const id of ids) {
              await api.fetchJson(`/api/content/${encodeURIComponent(id)}/restore`, { method: 'POST' });
            }
            await loadList();
            await renderSelected();
          },
        });
      });

      const unbindDrop = canWrite
        ? api.bindFileDrop(
            container,
            async (files: any[]) => {
              let lastId = selectedId;
              for (const f of files) {
                const res = await api.fetchJson('/api/content', {
                  method: 'POST',
                  body: JSON.stringify({
                    workspaceId: activeWorkspaceId,
                    space: spaceFilter || 'general',
                    title: f.title,
                    mediaType: f.mediaType,
                    bodyText: f.text,
                  }),
                });
                lastId = res.item.id;
              }
              selectedId = lastId;
              mode = 'view';
              api.toast(`Imported ${files.length} ${files.length === 1 ? 'file' : 'files'}`, { type: 'success' });
              await loadList();
              await renderSelected();
            },
            { label: 'Drop files to import into Pages' },
          )
        : () => {};

      const applyWorkspace = (next: string) => {
        if (!next || next === activeWorkspaceId) return;
        activeWorkspaceId = next;
        spaceFilter = '';
        spaceEl.value = '';
        selectedId = null;
        selectedIds.clear();
        mode = 'view';
        void loadList().then(renderSelected);
      };
      const onSpaceChange = (ev: Event) => {
        const next =
          (ev as CustomEvent)?.detail?.spaceId ||
          (() => {
            try {
              return localStorage.getItem('lc_active_space');
            } catch {
              return null;
            }
          })();
        if (next) applyWorkspace(next);
      };
      const onSpacesUpdated = () => void loadList();
      const onTrashChanged = () => void refreshTrashCount();
      const onOpenContent = (ev: Event) => {
        const detail = (ev as CustomEvent)?.detail;
        if (!detail?.item?.id) return;
        selectedId = detail.item.id;
        mode = detail.edit ? 'edit' : 'view';
        void loadList().then(renderSelected);
      };
      const onStorage = (ev: StorageEvent) => {
        if (ev.key === 'lc_active_space' && ev.newValue) applyWorkspace(ev.newValue);
      };
      const unsubPatch = api.registerContentPatchHandler?.((id: string, updated: any) => {
        const idx = items.findIndex((i) => i.id === id);
        if (idx >= 0) items[idx] = { ...items[idx], ...updated };
      });
      const unsubSearch = api.registerSearchProvider?.({
        id: 'pages',
        label: 'Pages',
        search: async (q: string) => {
          const qs = new URLSearchParams({ workspace: activeWorkspaceId });
          if (q) qs.set('search', q);
          const data = await api.fetchJson(`/api/content?${qs.toString()}`);
          return (data.items || []).slice(0, 12).map((p: any) => ({
            id: `page:${p.id}`,
            group: 'Pages',
            label: p.title,
            subtitle: `${p.space}/${p.slug} · ${p.mediaType}`,
            icon: p.metadata?.icon || '📄',
            run: async () => {
              selectedId = p.id;
              mode = 'view';
              await loadList();
              await renderSelected();
            },
          }));
        },
      });

      const unsub = api.onEvent('content:updated', () => void loadList());
      window.addEventListener('lc:space-change', onSpaceChange);
      window.addEventListener('lc:spaces-updated', onSpacesUpdated);
      window.addEventListener('lc:trash-changed', onTrashChanged);
      window.addEventListener('lc:open-content', onOpenContent);
      window.addEventListener('storage', onStorage);
      await loadList();
      await renderSelected();
      return () => {
        destroyEditor();
        unbindDrop();
        unsub();
        unsubPatch?.();
        unsubSearch?.();
        window.removeEventListener('lc:space-change', onSpaceChange);
        window.removeEventListener('lc:spaces-updated', onSpacesUpdated);
        window.removeEventListener('lc:trash-changed', onTrashChanged);
        window.removeEventListener('lc:open-content', onOpenContent);
        window.removeEventListener('storage', onStorage);
      };
    },
  });
}
