const ICONS: Record<string, string> = {
  file: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
  grid: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
  plug: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a6 6 0 0 1-12 0V8z"/></svg>',
  shield: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  spark: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/></svg>',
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
      ${switcherHtml}
      <button type="button" class="lc-btn lc-btn-sm" id="lc-theme-btn" title="Switch to ${nextLabel.toLowerCase()} theme" aria-label="Switch to ${nextLabel.toLowerCase()} theme">${nextLabel}</button>
      ${p ? `<span class="lc-muted">${api.esc(p.name || p.email)}</span><button type="button" class="lc-btn lc-btn-sm" id="lc-logout-btn">Sign out</button>` : ''}
    `;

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
      btn.addEventListener('click', () => void selectNav(btn.getAttribute('data-nav')));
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

  window.addEventListener('lc:theme-change', onThemeChange);
  window.addEventListener('lc:ui-meta', onUiMeta);
  window.addEventListener('lc:plugins-reloaded', onPluginsReloaded);
  api.setNavigator((id: string) => void selectNav(id));

  renderStatus();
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
  };
}
