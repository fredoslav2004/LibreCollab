const STORAGE_KEY = 'lc_active_space';

function getStoredSpace(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) || 'experimenting';
  } catch {
    return 'experimenting';
  }
}

function setStoredSpace(spaceId: string) {
  try {
    localStorage.setItem(STORAGE_KEY, spaceId);
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent('lc:space-change', { detail: { spaceId } }));
}

export function mount(api: any) {
  const esc = (v: unknown) => api.esc(v);

  api.registerNav({
    id: 'spaces',
    label: 'Spaces',
    order: 15,
    icon: 'layers',
    render: async (container: HTMLElement) => {
      const canWrite = api.hasPermission('content.write');
      const canDelete = api.hasPermission('content.delete');
      let spaces: any[] = [];
      let defaultSpaceId = 'experimenting';
      let editingId: string | null = null;

      container.innerHTML = `
        <div class="lc-stack">
          <div class="lc-panel">
            <div class="lc-doc-bar" style="border-bottom:0;padding-bottom:0;margin-bottom:0">
              <div>
                <h1 style="margin:0 0 4px">Spaces</h1>
                <p class="lc-muted" style="margin:0">Top-level workspaces separating content items. Switch active space from the topbar or open a space below.</p>
              </div>
              ${canWrite ? '<button type="button" class="lc-btn lc-btn-primary" id="sp-create-btn">New space</button>' : ''}
            </div>
          </div>
          <div id="sp-grid" class="lc-grid"></div>
        </div>
        <dialog id="sp-dialog" class="lc-dialog" closedby="any" aria-labelledby="sp-dialog-title">
          <form id="sp-form" method="dialog" class="lc-form">
            <h2 id="sp-dialog-title">Create space</h2>
            <label class="lc-field">
              <span>Name</span>
              <input name="name" id="sp-name" class="lc-input" required placeholder="Real" />
            </label>
            <label class="lc-field" id="sp-id-wrap">
              <span>ID (slug)</span>
              <input name="id" id="sp-id" class="lc-input lc-mono" placeholder="auto-generated from name" pattern="[a-z0-9-]*" />
            </label>
            <label class="lc-field">
              <span>Description</span>
              <textarea name="description" id="sp-desc" class="lc-textarea" rows="3" placeholder="What belongs in this space?"></textarea>
            </label>
            <label style="display:flex;align-items:center;gap:8px;font-size:13px">
              <input type="checkbox" name="isDefault" id="sp-default" />
              <span>Make default space</span>
            </label>
            <div id="sp-err" class="lc-error" hidden></div>
            <div class="lc-dialog-actions">
              <button type="button" class="lc-btn" id="sp-cancel">Cancel</button>
              <button type="submit" class="lc-btn lc-btn-primary" id="sp-save">Save</button>
            </div>
          </form>
        </dialog>
      `;

      const gridEl = container.querySelector('#sp-grid') as HTMLElement;
      const dialog = container.querySelector('#sp-dialog') as HTMLDialogElement;
      const form = container.querySelector('#sp-form') as HTMLFormElement;
      const titleEl = container.querySelector('#sp-dialog-title') as HTMLElement;
      const idWrap = container.querySelector('#sp-id-wrap') as HTMLElement;
      const idInput = container.querySelector('#sp-id') as HTMLInputElement;
      const nameInput = container.querySelector('#sp-name') as HTMLInputElement;
      const descInput = container.querySelector('#sp-desc') as HTMLTextAreaElement;
      const defInput = container.querySelector('#sp-default') as HTMLInputElement;
      const errEl = container.querySelector('#sp-err') as HTMLElement;
      const saveBtn = container.querySelector('#sp-save') as HTMLButtonElement;

      api.setupDialogLightDismiss(dialog);

      const loadAndRender = async () => {
        const data = await api.fetchJson('/api/spaces');
        spaces = data.spaces || [];
        defaultSpaceId = data.defaultSpaceId || spaces[0]?.id || 'experimenting';

        let activeId = getStoredSpace();
        if (spaces.length > 0 && !spaces.some((s) => s.id === activeId)) {
          activeId = defaultSpaceId;
          setStoredSpace(activeId);
        }

        if (spaces.length === 0) {
          gridEl.innerHTML = '<div class="lc-panel lc-empty-sm">No spaces found.</div>';
          return;
        }

        gridEl.innerHTML = spaces
          .map((s) => {
            const isActive = s.id === activeId;
            const canRemove = canDelete && spaces.length > 1;
            const count = s.itemCount ?? 0;
            return `<div class="lc-panel" data-space-card="${esc(s.id)}" style="display:flex;flex-direction:column;gap:10px">
              <div class="lc-card-head" style="align-items:flex-start;gap:8px">
                <div style="min-width:0">
                  <h3 style="margin:0 0 2px">${esc(s.name)}</h3>
                  <code class="lc-code-inline">${esc(s.id)}</code>
                </div>
                <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;justify-content:flex-end">
                  ${isActive ? '<span class="lc-tag">Active</span>' : ''}
                  ${s.isDefault ? '<span class="lc-tag">Default</span>' : ''}
                  <button type="button" class="lc-row-more" data-space-more="${esc(s.id)}" aria-label="Space actions for ${esc(s.name)}" title="More actions">⋯</button>
                </div>
              </div>
              <p class="lc-muted" style="margin:0;min-height:20px">${esc(s.description || 'No description')}</p>
              <div class="lc-muted" style="font-size:12px">${count} ${count === 1 ? 'item' : 'items'}</div>
              <div class="lc-card-foot" style="margin-top:auto;display:flex;gap:6px;flex-wrap:wrap">
                <button type="button" class="lc-btn lc-btn-sm ${isActive ? '' : 'lc-btn-primary'}" data-open-space="${esc(s.id)}">${isActive ? 'Open pages' : 'Switch & open'}</button>
                ${canWrite && !s.isDefault ? `<button type="button" class="lc-btn lc-btn-sm" data-default-space="${esc(s.id)}">Set default</button>` : ''}
                ${canWrite ? `<button type="button" class="lc-btn lc-btn-sm" data-edit-space="${esc(s.id)}">Edit</button>` : ''}
                ${canDelete ? `<button type="button" class="lc-btn lc-btn-sm lc-btn-danger" data-del-space="${esc(s.id)}" ${canRemove ? '' : 'disabled title="At least one space must remain"'}>Delete${count > 0 ? '…' : ''}</button>` : ''}
              </div>
            </div>`;
          })
          .join('');

        const openEditSpace = (s: any) => {
          editingId = s.id;
          titleEl.textContent = `Edit space: ${s.name}`;
          idWrap.hidden = true;
          idInput.value = s.id;
          nameInput.value = s.name;
          descInput.value = s.description || '';
          defInput.checked = Boolean(s.isDefault);
          defInput.disabled = Boolean(s.isDefault);
          saveBtn.textContent = 'Save changes';
          errEl.hidden = true;
          dialog.showModal();
        };

        const setDefaultSpace = async (id: string) => {
          try {
            await api.fetchJson(`/api/spaces/${encodeURIComponent(id)}`, {
              method: 'PUT',
              body: JSON.stringify({ isDefault: true }),
            });
            window.dispatchEvent(new CustomEvent('lc:spaces-updated'));
            api.toast(`Default space set to "${id}"`);
            await loadAndRender();
          } catch (err: any) {
            api.toast(err.message, true);
          }
        };

        const deleteSpace = async (s: any) => {
          if (!s || spaces.length <= 1) return;
          const count = s.itemCount ?? 0;
          try {
            if (count === 0) {
              const ok = await api.confirm({
                title: `Delete space "${s.name}"?`,
                message: `Space "${s.id}" is empty and will be permanently removed.`,
                confirmLabel: 'Delete space',
                danger: true,
              });
              if (!ok) return;
              await api.fetchJson(`/api/spaces/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
            } else {
              const others = spaces.filter((x) => x.id !== s.id);
              const picked = await api.chooseDialog({
                title: `Delete "${s.name}" (${count} ${count === 1 ? 'item' : 'items'})?`,
                message: 'Choose what should happen to the items inside this space before deleting it.',
                selectLabel: 'Move items to space',
                selectOptions: others.map((o) => ({ value: o.id, label: `${o.name} (${o.id})` })),
                defaultSelect: others.find((o) => o.isDefault)?.id || others[0].id,
                choices: [
                  {
                    id: 'move',
                    label: `Move all ${count} ${count === 1 ? 'item' : 'items'} & delete space`,
                    description: 'Safely migrates all active items into the selected space (collision-safe slugs).',
                    primary: true,
                  },
                  {
                    id: 'force',
                    label: `Delete space & all ${count} ${count === 1 ? 'item' : 'items'}`,
                    description: 'Permanently removes this space and every item inside it.',
                    danger: true,
                  },
                ],
              });
              if (!picked) return;
              if (picked.id === 'move') {
                await api.fetchJson(`/api/spaces/${encodeURIComponent(s.id)}?moveTo=${encodeURIComponent(picked.selectValue || others[0].id)}`, {
                  method: 'DELETE',
                });
                api.toast(`Moved ${count} items and deleted "${s.name}"`);
              } else if (picked.id === 'force') {
                const sure = await api.confirm({
                  title: 'Confirm permanent deletion',
                  message: `This will permanently delete "${s.name}" and all ${count} items inside it.`,
                  confirmLabel: 'Delete everything',
                  danger: true,
                });
                if (!sure) return;
                await api.fetchJson(`/api/spaces/${encodeURIComponent(s.id)}?force=true`, { method: 'DELETE' });
                api.toast(`Deleted space "${s.name}" and ${count} items`);
              } else {
                return;
              }
              window.dispatchEvent(new CustomEvent('lc:spaces-updated'));
              await loadAndRender();
              return;
            }
            window.dispatchEvent(new CustomEvent('lc:spaces-updated'));
            api.toast(`Deleted space "${s.name}"`);
            await loadAndRender();
          } catch (err: any) {
            api.toast(err.message, true);
          }
        };

        const buildSpaceMenu = (s: any) =>
          api.buildContextMenu('space', s, [
            {
              label: 'Open pages in space',
              icon: '↗',
              onSelect: () => {
                setStoredSpace(s.id);
                api.navigate('pages');
              },
            },
            {
              label: 'Set as default',
              icon: '★',
              hidden: !canWrite || Boolean(s.isDefault),
              onSelect: () => setDefaultSpace(s.id),
            },
            { label: 'Edit space', icon: '✎', hidden: !canWrite, onSelect: () => openEditSpace(s) },
            { label: 'Copy space ID', icon: '⧉', onSelect: () => api.copyText(s.id, `Copied "${s.id}"`) },
            { separator: true, hidden: !canDelete },
            {
              label: (s.itemCount ?? 0) > 0 ? 'Delete space…' : 'Delete space',
              icon: '🗑',
              danger: true,
              hidden: !canDelete,
              disabled: spaces.length <= 1,
              onSelect: () => deleteSpace(s),
            },
          ]);

        gridEl.querySelectorAll('[data-space-card]').forEach((card) => {
          const s = spaces.find((x) => x.id === card.getAttribute('data-space-card'));
          if (!s) return;
          api.bindContextMenu?.(card, () => buildSpaceMenu(s), { skipSelector: 'button, input, textarea, select' });
        });
        gridEl.querySelectorAll('[data-space-more]').forEach((btn) =>
          btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const s = spaces.find((x) => x.id === btn.getAttribute('data-space-more'));
            if (s) api.showContextMenu(btn, buildSpaceMenu(s), { alignEnd: true });
          }),
        );

        gridEl.querySelectorAll('[data-open-space]').forEach((btn) =>
          btn.addEventListener('click', () => {
            const id = btn.getAttribute('data-open-space')!;
            setStoredSpace(id);
            api.navigate('pages');
          }),
        );
        gridEl.querySelectorAll('[data-default-space]').forEach((btn) =>
          btn.addEventListener('click', () => void setDefaultSpace(btn.getAttribute('data-default-space')!)),
        );
        gridEl.querySelectorAll('[data-edit-space]').forEach((btn) =>
          btn.addEventListener('click', () => {
            const s = spaces.find((x) => x.id === btn.getAttribute('data-edit-space'));
            if (s) openEditSpace(s);
          }),
        );
        gridEl.querySelectorAll('[data-del-space]').forEach((btn) =>
          btn.addEventListener('click', () => {
            const s = spaces.find((x) => x.id === btn.getAttribute('data-del-space'));
            if (s) void deleteSpace(s);
          }),
        );
      };

      container.querySelector('#sp-create-btn')?.addEventListener('click', () => {
        editingId = null;
        form.reset();
        titleEl.textContent = 'Create space';
        idWrap.hidden = false;
        defInput.disabled = false;
        saveBtn.textContent = 'Create space';
        errEl.hidden = true;
        dialog.showModal();
      });

      container.querySelector('#sp-cancel')?.addEventListener('click', () => dialog.close());

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        errEl.hidden = true;
        try {
          if (editingId) {
            await api.fetchJson(`/api/spaces/${encodeURIComponent(editingId)}`, {
              method: 'PUT',
              body: JSON.stringify({
                name: nameInput.value.trim(),
                description: descInput.value.trim(),
                isDefault: defInput.checked ? true : undefined,
              }),
            });
            api.toast('Updated space');
          } else {
            const res = await api.fetchJson('/api/spaces', {
              method: 'POST',
              body: JSON.stringify({
                id: idInput.value.trim() || undefined,
                name: nameInput.value.trim(),
                description: descInput.value.trim(),
                isDefault: defInput.checked,
              }),
            });
            api.toast(`Created space "${res.space.name}"`);
          }
          dialog.close();
          window.dispatchEvent(new CustomEvent('lc:spaces-updated'));
          await loadAndRender();
        } catch (err: any) {
          errEl.textContent = err.message;
          errEl.hidden = false;
        }
      });

      const onExternalChange = () => void loadAndRender();
      window.addEventListener('lc:space-change', onExternalChange);
      window.addEventListener('lc:spaces-updated', onExternalChange);

      await loadAndRender();

      return () => {
        window.removeEventListener('lc:space-change', onExternalChange);
        window.removeEventListener('lc:spaces-updated', onExternalChange);
      };
    },
  });
}
