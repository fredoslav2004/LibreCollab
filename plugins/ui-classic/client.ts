const ICONS: Record<string, string> = {
  file: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
  grid: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
  plug: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a6 6 0 0 1-12 0V8z"/></svg>',
  shield: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  spark: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/></svg>',
  layers: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>',
};

export async function mountShell(root: HTMLElement, api: any) {
  root.innerHTML = `
    <div id="lc-app" class="lc-shell">
      <aside class="lc-rail" aria-label="Primary navigation">
        <div class="lc-brand">
          <img src="/favicon.svg" alt="" width="22" height="22" />
          <span>LibreCollab</span>
        </div>
        <nav id="lc-nav" class="lc-nav" aria-label="Workspace sections"></nav>
        <div id="lc-status" class="lc-rail-footer"></div>
      </aside>
      <div class="lc-workspace">
        <header id="lc-topbar" class="lc-topbar">
          <div id="lc-topbar-left" class="lc-topbar-left"></div>
          <div id="lc-topbar-right" class="lc-topbar-right"></div>
        </header>
        <main id="lc-main" class="lc-main"></main>
      </div>
    </div>
  `;

  const navEl = root.querySelector('#lc-nav') as HTMLElement;
  const mainEl = root.querySelector('#lc-main') as HTMLElement;
  const statusEl = root.querySelector('#lc-status') as HTMLElement;
  const topLeftEl = root.querySelector('#lc-topbar-left') as HTMLElement;
  const topRightEl = root.querySelector('#lc-topbar-right') as HTMLElement;

  let activeNavId: string | null = null;
  let activeCleanup: (() => void) | null = null;
  let workspaces: Array<{ id: string; name: string }> = [{ id: 'experimenting', name: 'Experimenting' }];
  let activeSpaceId = 'experimenting';
  try {
    activeSpaceId = localStorage.getItem('lc_active_space') || 'experimenting';
  } catch {
    // ignore
  }

  const setActiveSpace = (spaceId: string, broadcast: boolean) => {
    if (!spaceId || spaceId === activeSpaceId) return;
    activeSpaceId = spaceId;
    try {
      localStorage.setItem('lc_active_space', spaceId);
    } catch {
      // ignore
    }
    renderTopbar();
    if (broadcast) {
      window.dispatchEvent(new CustomEvent('lc:space-change', { detail: { spaceId } }));
    }
  };

  const loadSpaces = async () => {
    try {
      const data = await api.fetchJson('/api/spaces');
      if (Array.isArray(data?.spaces) && data.spaces.length > 0) {
        workspaces = data.spaces;
        const fallbackId = data.defaultSpaceId || workspaces[0].id;
        if (!workspaces.some((s) => s.id === activeSpaceId)) {
          setActiveSpace(fallbackId, true);
        }
      }
    } catch {
      // keep fallback
    }
  };

  const runActiveCleanup = () => {
    if (typeof activeCleanup === 'function') {
      try {
        activeCleanup();
      } catch {
        // ignore
      }
      activeCleanup = null;
    }
  };

  const renderStatus = () => {
    const b = api.bootstrap;
    if (!b) return;
    statusEl.textContent = `${(b.capabilities || []).length} capabilities · ${(b.clientPlugins || []).length} UI modules`;
  };

  const renderTopbar = () => {
    const p = api.principal;
    const nextLabel = api.theme === 'dark' ? 'Light' : 'Dark';
    const uiModules: any[] = api.uiModules || [];
    const canSwitchUi = api.hasPermission('plugins.write') && uiModules.length > 1;
    const spaceSwitcherHtml = `<select id="lc-space-switcher" class="lc-ui-switcher" aria-label="Active space">${workspaces
      .map(
        (s) =>
          `<option value="${api.esc(s.id)}" ${s.id === activeSpaceId ? 'selected' : ''}>${api.esc(s.name)}</option>`,
      )
      .join('')}</select>`;
    const switcherHtml = canSwitchUi
      ? `<select id="lc-ui-switcher" class="lc-ui-switcher" aria-label="Switch workspace UI">${uiModules
          .filter((m) => m.enabled)
          .map(
            (m) =>
              `<option value="${api.esc(m.id)}" ${m.id === api.uiId || (!api.uiId && m.active) ? 'selected' : ''}>UI: ${api.esc(m.name)}</option>`,
          )
          .join('')}</select>`
      : '';

    topRightEl.innerHTML = `
      <button type="button" class="lc-btn lc-btn-sm" id="lc-cmdk-btn" title="Search & commands (Ctrl+K)" aria-label="Open command palette">Search <kbd class="lc-kbd">Ctrl+K</kbd></button>
      ${spaceSwitcherHtml}
      ${switcherHtml}
      <button type="button" class="lc-btn lc-btn-sm" id="lc-theme-btn" title="Switch to ${nextLabel.toLowerCase()} theme" aria-label="Switch to ${nextLabel.toLowerCase()} theme">${nextLabel}</button>
      ${p ? `<span class="lc-muted">${api.esc(p.name || p.email)}</span><button type="button" class="lc-btn lc-btn-sm" id="lc-logout-btn">Sign out</button>` : ''}
    `;

    topRightEl.querySelector('#lc-cmdk-btn')?.addEventListener('click', () => {
      api.openCommandPalette?.();
    });

    topRightEl.querySelector('#lc-space-switcher')?.addEventListener('change', (ev) => {
      const targetId = (ev.target as HTMLSelectElement).value;
      setActiveSpace(targetId, true);
    });
    topRightEl.querySelector('#lc-ui-switcher')?.addEventListener('change', async (ev) => {
      const sel = ev.target as HTMLSelectElement;
      const targetId = sel.value;
      if (!targetId || targetId === api.uiId) return;
      try {
        await api.previewUi(targetId, 15);
      } catch (err: any) {
        api.toast(err.message, true);
        renderTopbar();
      }
    });
    topRightEl.querySelector('#lc-theme-btn')?.addEventListener('click', () => {
      api.toggleTheme();
      renderTopbar();
    });
    topRightEl.querySelector('#lc-logout-btn')?.addEventListener('click', () => {
      void api.logout();
    });
  };

  const renderNav = () => {
    const items: any[] = api.getNavItems();
    navEl.innerHTML = items
      .map(
        (n) => `<button type="button" class="lc-nav-item ${n.id === activeNavId ? 'is-active' : ''}" data-nav="${api.esc(n.id)}" ${n.id === activeNavId ? 'aria-current="page"' : ''}>
          <span>${ICONS[n.icon] || ICONS.spark}</span>
          <span>${api.esc(n.label)}</span>
        </button>`,
      )
      .join('');
    navEl.querySelectorAll('[data-nav]').forEach((btn) => {
      const id = btn.getAttribute('data-nav');
      btn.addEventListener('click', () => void selectNav(id));
      api.bindContextMenu?.(btn, () => [
        { label: `Open ${btn.textContent?.trim() || id}`, icon: '→', onSelect: () => selectNav(id) },
        { label: 'Copy section ID', icon: '⧉', onSelect: () => api.copyText(id || '', `Copied "${id}"`) },
        { separator: true },
        { label: 'Open Trash…', icon: '🗑', onSelect: () => api.openTrashDialog?.() },
        { label: 'Toggle theme', icon: '◐', onSelect: () => api.toggleTheme() },
      ]);
    });
  };

  const selectNav = async (id: string | null) => {
    const items: any[] = api.getNavItems();
    const item = items.find((n) => n.id === id) || items[0];
    if (!item) {
      mainEl.innerHTML = `<div class="lc-empty"><h2>No UI plugins enabled</h2><p class="lc-muted">Enable a workspace or marketplace plugin via API or MCP.</p></div>`;
      return;
    }
    runActiveCleanup();
    activeNavId = item.id;
    try {
      localStorage.setItem('lc_last_nav', item.id);
    } catch {
      // ignore
    }
    renderNav();
    topLeftEl.textContent = item.label;
    mainEl.innerHTML = '';
    try {
      const cleanup = await item.render(mainEl);
      if (typeof cleanup === 'function') activeCleanup = cleanup;
    } catch (err: any) {
      mainEl.innerHTML = `<div class="lc-error">${api.esc(err?.message || String(err))}</div>`;
    }
  };

  const onThemeChange = () => renderTopbar();
  const onUiMeta = () => renderTopbar();
  const onPluginsReloaded = () => {
    renderStatus();
    renderNav();
    renderTopbar();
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
    if (next && next !== activeSpaceId) {
      activeSpaceId = next;
      renderTopbar();
    }
  };
  const onSpacesUpdated = () => {
    void loadSpaces().then(renderTopbar);
  };
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === 'lc_active_space' && ev.newValue && ev.newValue !== activeSpaceId) {
      activeSpaceId = ev.newValue;
      renderTopbar();
    }
  };

  window.addEventListener('lc:theme-change', onThemeChange);
  window.addEventListener('lc:ui-meta', onUiMeta);
  window.addEventListener('lc:plugins-reloaded', onPluginsReloaded);
  window.addEventListener('lc:space-change', onSpaceChange);
  window.addEventListener('lc:spaces-updated', onSpacesUpdated);
  window.addEventListener('storage', onStorage);
  api.setNavigator((id: string) => void selectNav(id));

  renderStatus();
  await loadSpaces();
  renderTopbar();
  renderNav();

  let preferred: string | null = null;
  try {
    preferred = localStorage.getItem('lc_last_nav');
  } catch {
    // ignore
  }
  await selectNav(preferred);

  return () => {
    runActiveCleanup();
    api.setNavigator(null);
    window.removeEventListener('lc:theme-change', onThemeChange);
    window.removeEventListener('lc:ui-meta', onUiMeta);
    window.removeEventListener('lc:plugins-reloaded', onPluginsReloaded);
    window.removeEventListener('lc:space-change', onSpaceChange);
    window.removeEventListener('lc:spaces-updated', onSpacesUpdated);
    window.removeEventListener('storage', onStorage);
  };
}
