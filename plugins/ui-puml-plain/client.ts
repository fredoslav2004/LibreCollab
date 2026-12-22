type ViewId = 'pages' | 'ui' | 'marketplace' | 'mcp' | 'access' | `ext:${string}`;

const BUILTIN_NAV_IDS = new Set(['pages', 'marketplace', 'mcp', 'access']);
const MOBILE_QUERY = '(max-width: 820px)';

export async function mountShell(root: HTMLElement, api: any) {
  const esc = (v: unknown) => api.esc(v);

  let activeView: ViewId = 'pages';
  let pageMode: 'view' | 'edit' | 'revisions' = 'view';
  let selectedId: string | null = null;
  let items: any[] = [];
  let renderers: any[] = [];
  let treeFilter = '';
  let railCollapsed = false;
  let mobileOpen = false;
  let extCleanup: (() => void) | null = null;
  let lastTriggerBtn: HTMLElement | null = null;

  try {
    railCollapsed = localStorage.getItem('lc_pp_collapsed') === '1';
  } catch {
    // ignore
  }

  root.innerHTML = `
    <div id="pp-app" class="pp-shell ${railCollapsed ? 'is-collapsed' : ''}">
      <header class="pp-topbar">
        <div class="pp-topbar-left">
          <button type="button" class="pp-btn" id="pp-toggle-rail" aria-expanded="true" aria-controls="pp-rail">[COLLAPSE]</button>
          <span class="pp-title"><span class="pp-stereotype">&lt;&lt;shell&gt;&gt;</span> <span id="pp-crumb">pages</span></span>
        </div>
        <div class="pp-topbar-right" id="pp-topbar-right"></div>
      </header>
      <div class="pp-body">
        <div class="pp-backdrop" id="pp-backdrop" aria-hidden="true"></div>
        <aside id="pp-rail" class="pp-rail" aria-label="Workspace navigation">
          <div class="pp-rail-sec">
            <div class="pp-rail-head">
              <span>&lt;&lt;views&gt;&gt;</span>
              <span id="pp-cap-count"></span>
            </div>
            <nav id="pp-nav" class="pp-nav-list" aria-label="Views"></nav>
          </div>
          <div class="pp-rail-sec" id="pp-ext-sec" hidden>
            <div class="pp-rail-head"><span>&lt;&lt;extensions&gt;&gt;</span></div>
            <nav id="pp-ext-nav" class="pp-nav-list" aria-label="Extensions"></nav>
          </div>
          <div class="pp-tree-wrap">
            <div class="pp-rail-head">
              <span>&lt;&lt;documents&gt;&gt;</span>
              <button type="button" class="pp-btn" id="pp-new-btn">+ NEW</button>
            </div>
            <input id="pp-filter" class="pp-input" type="search" placeholder="filter..." aria-label="Filter documents" />
            <div id="pp-tree"></div>
          </div>
          <div class="pp-rail-foot" id="pp-status"></div>
        </aside>
        <main id="pp-main" class="pp-main" tabindex="-1"></main>
      </div>
      <dialog id="pp-new-dialog" class="pp-dialog" closedby="any" aria-labelledby="pp-new-title">
        <form id="pp-new-form" method="dialog" class="pp-form">
          <div class="pp-box-head" style="padding:0 0 8px">
            <h2 id="pp-new-title">&lt;&lt;create&gt;&gt; New Content Item</h2>
            <button type="button" class="pp-btn" id="pp-new-close">[X]</button>
          </div>
          <label class="pp-field"><span>Title</span><input name="title" class="pp-input" required placeholder="component-diagram" /></label>
          <div class="pp-form-row">
            <label class="pp-field"><span>Space</span><input name="space" class="pp-input" value="general" required /></label>
            <label class="pp-field"><span>Media Type</span><input name="mediaType" id="pp-mt-input" class="pp-input" list="pp-mt-list" value="text/markdown" required /><datalist id="pp-mt-list"></datalist></label>
          </div>
          <label class="pp-field"><span>Body</span><textarea name="bodyText" id="pp-new-body" class="pp-textarea" rows="10"></textarea></label>
          <div class="pp-toolbar" style="justify-content:flex-end">
            <button type="button" class="pp-btn" id="pp-new-cancel">[CANCEL]</button>
            <button type="submit" class="pp-btn pp-btn-solid">[CREATE]</button>
          </div>
        </form>
      </dialog>
    </div>
  `;

  const shellEl = root.querySelector('#pp-app') as HTMLElement;
  const railEl = root.querySelector('#pp-rail') as HTMLElement;
  const mainEl = root.querySelector('#pp-main') as HTMLElement;
  const toggleBtn = root.querySelector('#pp-toggle-rail') as HTMLButtonElement;
  const crumbEl = root.querySelector('#pp-crumb') as HTMLElement;
  const topRightEl = root.querySelector('#pp-topbar-right') as HTMLElement;
  const navEl = root.querySelector('#pp-nav') as HTMLElement;
  const extSecEl = root.querySelector('#pp-ext-sec') as HTMLElement;
  const extNavEl = root.querySelector('#pp-ext-nav') as HTMLElement;
  const treeEl = root.querySelector('#pp-tree') as HTMLElement;
  const filterEl = root.querySelector('#pp-filter') as HTMLInputElement;
  const statusEl = root.querySelector('#pp-status') as HTMLElement;
  const capCountEl = root.querySelector('#pp-cap-count') as HTMLElement;
  const backdropEl = root.querySelector('#pp-backdrop') as HTMLElement;
  const newDialog = root.querySelector('#pp-new-dialog') as HTMLDialogElement;
  const newForm = root.querySelector('#pp-new-form') as HTMLFormElement;
  const mtList = root.querySelector('#pp-mt-list') as HTMLElement;
  const mtInput = root.querySelector('#pp-mt-input') as HTMLInputElement;
  const newBody = root.querySelector('#pp-new-body') as HTMLTextAreaElement;

  api.setupDialogLightDismiss(newDialog);

  const isMobile = () => window.matchMedia(MOBILE_QUERY).matches;

  const syncRailState = () => {
    const mobile = isMobile();
    shellEl.classList.toggle('is-collapsed', !mobile && railCollapsed);
    shellEl.classList.toggle('is-mobile-open', mobile && mobileOpen);
    if (mobile) {
      toggleBtn.textContent = mobileOpen ? '[CLOSE]' : '[MENU]';
      toggleBtn.setAttribute('aria-expanded', mobileOpen ? 'true' : 'false');
      mainEl.inert = mobileOpen;
      railEl.inert = !mobileOpen;
    } else {
      toggleBtn.textContent = railCollapsed ? '[MENU]' : '[COLLAPSE]';
      toggleBtn.setAttribute('aria-expanded', railCollapsed ? 'false' : 'true');
      mainEl.inert = false;
      railEl.inert = railCollapsed;
    }
  };

  const closeMobileDrawer = (restoreFocus = false) => {
    if (!mobileOpen) return;
    mobileOpen = false;
    syncRailState();
    if (restoreFocus && lastTriggerBtn) lastTriggerBtn.focus();
  };

  const runExtCleanup = () => {
    if (extCleanup) {
      try {
        extCleanup();
      } catch {
        // ignore
      }
      extCleanup = null;
    }
  };

  const getCustomNavItems = () =>
    (api.getNavItems() as any[]).filter((n) => !BUILTIN_NAV_IDS.has(n.id));

  const renderTopbar = () => {
    const uiModules: any[] = api.uiModules || [];
    const canSwitch = api.hasPermission('plugins.write') && uiModules.length > 1;
    const switcher = canSwitch
      ? `<select id="pp-ui-switcher" class="pp-select pp-select-compact" aria-label="Switch UI shell">${uiModules
          .filter((m) => m.enabled)
          .map(
            (m) =>
              `<option value="${esc(m.id)}" ${m.id === api.uiId || (!api.uiId && m.active) ? 'selected' : ''}>UI: ${esc(m.name)}</option>`,
          )
          .join('')}</select>`
      : '';
    const themeLabel = api.theme === 'dark' ? '[LIGHT]' : '[DARK]';
    const userLabel = api.principal ? `<span class="pp-user-label">${esc(api.principal.name || api.principal.email)}</span>` : '';
    const outBtn = api.principal ? `<button type="button" class="pp-btn" id="pp-logout">[OUT]</button>` : '';
    topRightEl.innerHTML = `${switcher}<button type="button" class="pp-btn" id="pp-theme-btn" aria-label="Toggle color theme">${themeLabel}</button>${userLabel}${outBtn}`;

    topRightEl.querySelector('#pp-ui-switcher')?.addEventListener('change', async (ev) => {
      const targetId = (ev.target as HTMLSelectElement).value;
      if (!targetId || targetId === api.uiId) return;
      try {
        await api.previewUi(targetId, 15);
      } catch (err: any) {
        api.toast(err.message, true);
        renderTopbar();
      }
    });
    topRightEl.querySelector('#pp-theme-btn')?.addEventListener('click', () => {
      api.toggleTheme();
      renderTopbar();
    });
    topRightEl.querySelector('#pp-logout')?.addEventListener('click', () => void api.logout());
  };

  const renderNav = () => {
    const views: Array<{ id: ViewId; label: string; perm?: string }> = [
      { id: 'pages', label: 'Pages' },
      { id: 'ui', label: 'UI Modules', perm: 'plugins.read' },
      { id: 'marketplace', label: 'Marketplace', perm: 'plugins.read' },
      { id: 'mcp', label: 'MCP', perm: 'mcp.access' },
      { id: 'access', label: 'Access & Tokens' },
    ];
    navEl.innerHTML = views
      .filter((v) => !v.perm || api.hasPermission(v.perm))
      .map(
        (v) =>
          `<button type="button" class="pp-nav-btn ${activeView === v.id ? 'is-active' : ''}" data-view="${esc(v.id)}" ${activeView === v.id ? 'aria-current="page"' : ''}><span>${activeView === v.id ? '> ' : '  '}${esc(v.label)}</span></button>`,
      )
      .join('');
    navEl.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeMobileDrawer(false);
        void selectView(btn.getAttribute('data-view') as ViewId);
      });
    });

    const exts = getCustomNavItems();
    extSecEl.hidden = exts.length === 0;
    extNavEl.innerHTML = exts
      .map((n) => {
        const vid = `ext:${n.id}`;
        return `<button type="button" class="pp-nav-btn ${activeView === vid ? 'is-active' : ''}" data-view="${esc(vid)}" ${activeView === vid ? 'aria-current="page"' : ''}><span>${activeView === vid ? '> ' : '  '}${esc(n.label)}</span></button>`;
      })
      .join('');
    extNavEl.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeMobileDrawer(false);
        void selectView(btn.getAttribute('data-view') as ViewId);
      });
    });

    const b = api.bootstrap;
    if (b) {
      capCountEl.textContent = `${(b.capabilities || []).length} caps`;
      statusEl.textContent = `!theme plain | ${items.length} items | ${(b.capabilities || []).length} caps`;
    }
  };

  const renderTree = () => {
    const q = treeFilter.trim().toLowerCase();
    const filtered = q
      ? items.filter(
          (it) =>
            String(it.title || '').toLowerCase().includes(q) ||
            String(it.space || '').toLowerCase().includes(q) ||
            String(it.slug || '').toLowerCase().includes(q) ||
            String(it.mediaType || '').toLowerCase().includes(q),
        )
      : items;

    if (filtered.length === 0) {
      treeEl.innerHTML = `<div class="lc-muted" style="font-size:11px;padding:6px 0">(empty)</div>`;
      return;
    }

    const bySpace = new Map<string, any[]>();
    for (const it of filtered) {
      const sp = it.space || 'general';
      const arr = bySpace.get(sp) || [];
      arr.push(it);
      bySpace.set(sp, arr);
    }

    const sortedSpaces = [...bySpace.entries()].sort(([a], [b]) => a.localeCompare(b));
    treeEl.innerHTML = sortedSpaces
      .map(([sp, list]) => {
        const sorted = list.slice().sort((a, b) => (a.title || '').localeCompare(b.title || ''));
        return `<div class="pp-tree-group">
          <div class="pp-tree-space">[${esc(sp)}] (${sorted.length})</div>
          ${sorted
            .map((it, idx) => {
              const glyph = idx === sorted.length - 1 ? '└── ' : '├── ';
              const active = activeView === 'pages' && it.id === selectedId;
              return `<button type="button" class="pp-tree-row ${active ? 'is-active' : ''}" data-item="${esc(it.id)}" title="${esc(it.title)} (${esc(it.mediaType)})">
                <span class="pp-tree-glyph">${glyph}</span>
                <span class="pp-tree-label">${esc(it.title)}</span>
              </button>`;
            })
            .join('')}
        </div>`;
      })
      .join('');

    treeEl.querySelectorAll('[data-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedId = btn.getAttribute('data-item');
        pageMode = 'view';
        closeMobileDrawer(false);
        void selectView('pages');
      });
    });
  };

  const populateMediaTypes = () => {
    const builtIn = [
      ...renderers.map((r) => ({ mediaType: r.mediaType, label: r.label, template: r.template })),
      { mediaType: 'text/markdown', label: 'Markdown', template: '' },
      { mediaType: 'text/vnd.mermaid', label: 'Mermaid', template: '' },
      { mediaType: 'text/vnd.plantuml', label: 'PlantUML', template: '@startuml\n!theme plain\n@enduml\n' },
      { mediaType: 'text/html', label: 'HTML Widget', template: '' },
      { mediaType: 'text/csv', label: 'CSV', template: 'name,value\nalpha,1\n' },
      { mediaType: 'application/json', label: 'JSON', template: '{}\n' },
    ];
    const uniq = new Map<string, any>();
    for (const t of builtIn) if (!uniq.has(t.mediaType)) uniq.set(t.mediaType, t);
    mtList.innerHTML = [...uniq.values()]
      .map((t) => `<option value="${esc(t.mediaType)}">${esc(t.label)}</option>`)
      .join('');
  };

  const loadContentIndex = async () => {
    try {
      const [contentData, rendererData] = await Promise.all([
        api.fetchJson('/api/content'),
        api.fetchJson('/api/renderers').catch(() => ({ renderers: [] })),
      ]);
      items = contentData.items || [];
      renderers = rendererData.renderers || [];
      if (!selectedId && items.length > 0) selectedId = items[0].id;
      if (selectedId && !items.some((i) => i.id === selectedId)) selectedId = items[0]?.id ?? null;
      populateMediaTypes();
      renderTree();
      renderNav();
    } catch (err: any) {
      treeEl.innerHTML = `<div class="lc-error">${esc(err.message)}</div>`;
    }
  };

  // --- Views ---
  const renderPagesView = async () => {
    crumbEl.textContent = 'pages';
    if (!selectedId) {
      mainEl.innerHTML = `<div class="pp-empty"><p>&lt;&lt;empty&gt;&gt; No document selected.</p><button type="button" class="pp-btn pp-btn-solid" id="pp-empty-new">+ NEW DOCUMENT</button></div>`;
      mainEl.querySelector('#pp-empty-new')?.addEventListener('click', () => openNewDialog());
      return;
    }

    const data = await api.fetchJson(`/api/content/${encodeURIComponent(selectedId)}`);
    const item = data.item;
    const links: any[] = data.links || [];
    crumbEl.textContent = `${item.space} / ${item.slug}`;

    mainEl.innerHTML = `
      <div class="pp-box">
        <div class="pp-box-head">
          <div style="min-width:0">
            <div class="pp-stereotype">&lt;&lt;${esc(item.mediaType)}&gt;&gt;</div>
            <h1>${esc(item.title)}</h1>
          </div>
          <div class="pp-toolbar">
            <button type="button" class="pp-btn ${pageMode === 'view' ? 'is-active' : ''}" data-mode="view">[VIEW]</button>
            <button type="button" class="pp-btn ${pageMode === 'edit' ? 'is-active' : ''}" data-mode="edit">[EDIT]</button>
            <button type="button" class="pp-btn ${pageMode === 'revisions' ? 'is-active' : ''}" data-mode="revisions">[HISTORY]</button>
            <button type="button" class="pp-btn pp-btn-dashed" id="pp-del-btn">[DEL]</button>
          </div>
        </div>
        <div class="pp-box-meta">
          <span>space=${esc(item.space)}</span>
          <span>slug=${esc(item.slug)}</span>
          <span>v${item.version}</span>
          <span>updated=${esc(new Date(item.updatedAt).toLocaleString())}</span>
          ${item.updatedBy ? `<span>by=${esc(item.updatedBy)}</span>` : ''}
        </div>
        <div class="pp-box-body" id="pp-doc-body"></div>
      </div>
    `;

    mainEl.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pageMode = btn.getAttribute('data-mode') as any;
        void renderPagesView();
      });
    });

    mainEl.querySelector('#pp-del-btn')?.addEventListener('click', async () => {
      if (!confirm(`Delete "${item.title}"?`)) return;
      try {
        await api.fetchJson(`/api/content/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
        api.toast('Deleted item');
        selectedId = null;
        await loadContentIndex();
        await renderPagesView();
      } catch (err: any) {
        api.toast(err.message, true);
      }
    });

    const docBody = mainEl.querySelector('#pp-doc-body') as HTMLElement;

    if (pageMode === 'view') {
      const rendered = document.createElement('div');
      docBody.appendChild(rendered);
      await api.renderContent(item.mediaType, item.bodyText || '', rendered, item);

      if (links.length > 0) {
        const linksDiv = document.createElement('div');
        linksDiv.className = 'pp-links';
        linksDiv.innerHTML = `<div class="pp-stereotype" style="margin-bottom:6px">&lt;&lt;relations&gt;&gt;</div>
          <ul style="margin:0;padding-left:18px">${links
            .map((l) => {
              const targetId = l.source_id === item.id ? l.target_id : l.source_id;
              const targetTitle = l.source_id === item.id ? l.target_title : l.source_title;
              const dir = l.source_id === item.id ? '-->' : '<--';
              return `<li>${dir} [${esc(l.relation_type)}] <button type="button" class="pp-link-btn" data-jump="${esc(targetId)}">${esc(targetTitle)}</button></li>`;
            })
            .join('')}</ul>`;
        linksDiv.querySelectorAll('[data-jump]').forEach((btn) => {
          btn.addEventListener('click', () => {
            selectedId = btn.getAttribute('data-jump');
            pageMode = 'view';
            renderTree();
            void renderPagesView();
          });
        });
        docBody.appendChild(linksDiv);
      }

      if (item.metadata && Object.keys(item.metadata).length > 0) {
        const det = document.createElement('details');
        det.className = 'pp-meta-toggle';
        det.innerHTML = `<summary>&lt;&lt;metadata&gt;&gt; (${Object.keys(item.metadata).length} keys)</summary><pre>${esc(JSON.stringify(item.metadata, null, 2))}</pre>`;
        docBody.appendChild(det);
      }
    } else if (pageMode === 'edit') {
      docBody.innerHTML = `
        <form id="pp-edit-form" class="pp-form">
          <div class="pp-form-row">
            <label class="pp-field"><span>Title</span><input name="title" class="pp-input" value="${esc(item.title)}" required /></label>
            <label class="pp-field"><span>Media Type</span><input name="mediaType" class="pp-input" value="${esc(item.mediaType)}" list="pp-mt-list" required /></label>
          </div>
          <label class="pp-field"><span>Body</span><textarea name="bodyText" class="pp-textarea" rows="18">${esc(item.bodyText || '')}</textarea></label>
          <label class="pp-field"><span>Metadata (JSON)</span><textarea name="metadata" class="pp-textarea" rows="5">${esc(JSON.stringify(item.metadata || {}, null, 2))}</textarea></label>
          <label class="pp-field"><span>Revision note</span><input name="note" class="pp-input" placeholder="Summary of changes" /></label>
          <div class="pp-toolbar">
            <button type="submit" class="pp-btn pp-btn-solid">[SAVE]</button>
            <button type="button" class="pp-btn" id="pp-edit-cancel">[CANCEL]</button>
          </div>
        </form>
      `;
      docBody.querySelector('#pp-edit-cancel')?.addEventListener('click', () => {
        pageMode = 'view';
        void renderPagesView();
      });
      docBody.querySelector('#pp-edit-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target as HTMLFormElement);
        let metadata: Record<string, unknown> = {};
        try {
          metadata = JSON.parse(String(fd.get('metadata') || '{}'));
        } catch (err: any) {
          api.toast(`Invalid metadata JSON: ${err.message}`, true);
          return;
        }
        try {
          await api.fetchJson(`/api/content/${encodeURIComponent(item.id)}`, {
            method: 'PUT',
            body: JSON.stringify({
              title: fd.get('title'),
              mediaType: fd.get('mediaType'),
              bodyText: fd.get('bodyText'),
              metadata,
              note: fd.get('note') || undefined,
              expectedVersion: item.version,
            }),
          });
          api.toast('Saved');
          pageMode = 'view';
          await loadContentIndex();
          await renderPagesView();
        } catch (err: any) {
          api.toast(err.message, true);
        }
      });
    } else {
      const revData = await api.fetchJson(`/api/content/${encodeURIComponent(item.id)}/revisions`);
      const revs: any[] = revData.revisions || [];
      docBody.innerHTML = revs.length
        ? revs
            .map(
              (r) => `<div class="pp-box">
                <div class="pp-box-head">
                  <div><strong>v${r.version}</strong> ${esc(r.title)} <span class="pp-stereotype">${esc(r.mediaType)}</span></div>
                  <span class="pp-stereotype">${esc(r.author || 'unknown')} @ ${esc(new Date(r.createdAt).toLocaleString())}</span>
                </div>
                <div class="pp-box-body" style="padding:10px 12px">
                  ${r.note ? `<div style="margin-bottom:6px;font-size:11.5px">note: ${esc(r.note)}</div>` : ''}
                  <pre class="lc-pre">${esc((r.bodyText || '').slice(0, 700))}</pre>
                </div>
              </div>`,
            )
            .join('')
        : `<div class="pp-empty">(no revisions)</div>`;
    }
  };

  const renderUiModulesView = async () => {
    crumbEl.textContent = 'ui-modules';
    const data = await api.fetchJson('/api/kernel/ui');
    const modules: any[] = data.modules || [];
    const trial = data.trial;
    const canWrite = api.hasPermission('plugins.write');

    mainEl.innerHTML = `
      <div class="pp-box">
        <div class="pp-box-head">
          <div>
            <div class="pp-stereotype">&lt;&lt;capability: ui.shell&gt;&gt;</div>
            <h1>UI Shell Modules</h1>
          </div>
          ${
            trial && canWrite
              ? `<div class="pp-toolbar">
                  <span class="pp-badge pp-badge-dashed">[PREVIEW ACTIVE]</span>
                  <button type="button" class="pp-btn pp-btn-solid" id="pp-ui-confirm">[CONFIRM]</button>
                  <button type="button" class="pp-btn pp-btn-dashed" id="pp-ui-revert">[REVERT]</button>
                </div>`
              : ''
          }
        </div>
        <div class="pp-box-body">
          <div class="pp-grid">
            ${modules
              .map((m) => {
                const isPreview = trial && trial.activePluginId === m.id;
                const badge = isPreview
                  ? '<span class="pp-badge pp-badge-dashed">[PREVIEW]</span>'
                  : m.active
                    ? '<span class="pp-badge pp-badge-solid">[ACTIVE]</span>'
                    : '<span class="pp-badge">[IDLE]</span>';
                return `<div class="pp-card">
                  <div class="pp-card-head">
                    <div>
                      <strong>${esc(m.name)}</strong>
                      <div class="pp-stereotype">${esc(m.id)} v${esc(m.version)}</div>
                    </div>
                    ${badge}
                  </div>
                  <div style="font-size:12px">${esc(m.description || '')}</div>
                  <div class="pp-card-foot">
                    ${
                      canWrite && m.enabled && !m.active
                        ? `<button type="button" class="pp-btn pp-btn-solid" data-preview="${esc(m.id)}">[PREVIEW 15s]</button>`
                        : m.active && !isPreview
                          ? `<span class="pp-stereotype">current shell</span>`
                          : !m.enabled
                            ? `<span class="pp-stereotype">disabled</span>`
                            : ''
                    }
                  </div>
                </div>`;
              })
              .join('')}
          </div>
        </div>
      </div>
    `;

    mainEl.querySelector('#pp-ui-confirm')?.addEventListener('click', async () => {
      await api.confirmUi();
      await renderUiModulesView();
    });
    mainEl.querySelector('#pp-ui-revert')?.addEventListener('click', async () => {
      await api.revertUi('manual');
    });
    mainEl.querySelectorAll('[data-preview]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-preview')!;
        try {
          await api.previewUi(id, 15);
        } catch (err: any) {
          api.toast(err.message, true);
        }
      });
    });
  };

  const renderMarketplaceView = async () => {
    crumbEl.textContent = 'marketplace';
    let tab: 'installed' | 'marketplace' | 'capabilities' | 'graph' | 'logs' = 'installed';

    mainEl.innerHTML = `
      <div class="pp-box">
        <div class="pp-box-head">
          <div>
            <div class="pp-stereotype">&lt;&lt;kernel&gt;&gt;</div>
            <h1>Marketplace & Plugins</h1>
          </div>
          <div class="pp-toolbar">
            <button type="button" class="pp-btn pp-btn-solid" id="pp-mp-create">[+ PLUGIN]</button>
            <button type="button" class="pp-btn" id="pp-mp-url">[INSTALL URL]</button>
          </div>
        </div>
        <div class="pp-box-body">
          <div class="pp-tabs" role="tablist">
            ${(['installed', 'marketplace', 'capabilities', 'graph', 'logs'] as const)
              .map(
                (t) =>
                  `<button type="button" role="tab" class="pp-btn ${t === tab ? 'is-active' : ''}" data-tab="${t}">[${t.toUpperCase()}]</button>`,
              )
              .join('')}
          </div>
          <div id="pp-mp-body">loading...</div>
        </div>
      </div>
      <dialog id="pp-mp-dialog" class="pp-dialog" closedby="any" aria-labelledby="pp-mp-ed-title">
        <form id="pp-mp-form" method="dialog" class="pp-form">
          <div class="pp-box-head" style="padding:0 0 8px">
            <h2 id="pp-mp-ed-title">&lt;&lt;edit&gt;&gt; Plugin</h2>
            <button type="button" class="pp-btn" id="pp-mp-close">[X]</button>
          </div>
          <label class="pp-field"><span>manifest.json</span><textarea name="manifest" class="pp-textarea" rows="8" required></textarea></label>
          <label class="pp-field"><span>server.ts</span><textarea name="server" class="pp-textarea" rows="7"></textarea></label>
          <label class="pp-field"><span>client.ts</span><textarea name="client" class="pp-textarea" rows="7"></textarea></label>
          <div id="pp-mp-err" class="lc-error" hidden></div>
          <div class="pp-toolbar" style="justify-content:flex-end">
            <button type="button" class="pp-btn" id="pp-mp-cancel">[CANCEL]</button>
            <button type="submit" class="pp-btn pp-btn-solid">[SAVE & RELOAD]</button>
          </div>
        </form>
      </dialog>
    `;

    const mpBody = mainEl.querySelector('#pp-mp-body') as HTMLElement;
    const dialog = mainEl.querySelector('#pp-mp-dialog') as HTMLDialogElement;
    const form = mainEl.querySelector('#pp-mp-form') as HTMLFormElement;
    const edTitle = mainEl.querySelector('#pp-mp-ed-title') as HTMLElement;
    const edErr = mainEl.querySelector('#pp-mp-err') as HTMLElement;
    api.setupDialogLightDismiss(dialog);
    let editingId: string | null = null;

    const openEditor = async (pluginId: string | null) => {
      editingId = pluginId;
      edErr.hidden = true;
      if (!pluginId) {
        edTitle.textContent = '<<create>> Plugin';
        (form.elements.namedItem('manifest') as HTMLTextAreaElement).value = JSON.stringify(
          {
            id: 'custom-hello',
            name: 'Hello Plugin',
            version: '1.0.0',
            description: 'Custom plugin',
            category: 'custom',
            provides: [],
            requires: [],
            optionalRequires: [],
            server: 'server.ts',
          },
          null,
          2,
        );
        (form.elements.namedItem('server') as HTMLTextAreaElement).value =
          `export function apply(_ctx, host) {\n  host.route('GET', '/p/custom-hello/ping', (c) => c.json({ ok: true }));\n}\n`;
        (form.elements.namedItem('client') as HTMLTextAreaElement).value = '';
      } else {
        const data = await api.fetchJson(`/api/kernel/plugins/${encodeURIComponent(pluginId)}`);
        edTitle.textContent = `<<edit>> ${pluginId}`;
        (form.elements.namedItem('manifest') as HTMLTextAreaElement).value = JSON.stringify(data.files.manifest, null, 2);
        (form.elements.namedItem('server') as HTMLTextAreaElement).value = data.files.server || '';
        (form.elements.namedItem('client') as HTMLTextAreaElement).value = data.files.client || '';
      }
      dialog.showModal();
    };

    const loadTab = async () => {
      mainEl.querySelectorAll('[data-tab]').forEach((b) => {
        const active = b.getAttribute('data-tab') === tab;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });

      if (tab === 'installed') {
        const data = await api.fetchJson('/api/kernel/plugins');
        const plugins: any[] = data.plugins || [];
        mpBody.innerHTML = `<div class="pp-table-wrap"><table class="pp-table">
          <thead><tr><th>Plugin</th><th>Cat</th><th>Status</th><th>Provides</th><th>Actions</th></tr></thead>
          <tbody>${plugins
            .map(
              (p) => `<tr>
                <td><strong>${esc(p.manifest.name)}</strong> v${esc(p.manifest.version)}<div class="pp-stereotype">${esc(p.id)} · rev ${p.revision}</div>${p.error ? `<div class="lc-error" style="margin-top:4px;padding:4px">${esc(p.error)}</div>` : ''}</td>
                <td>${esc(p.manifest.category)}</td>
                <td><span class="pp-badge ${p.status === 'active' ? 'pp-badge-solid' : 'pp-badge-dashed'}">[${esc(p.status.toUpperCase())}]</span></td>
                <td>${(p.manifest.provides || []).map((c: any) => esc(c.capability)).join(', ') || '-'}</td>
                <td><div class="pp-toolbar">
                  <button type="button" class="pp-btn" data-act="edit" data-id="${esc(p.id)}">EDIT</button>
                  <button type="button" class="pp-btn" data-act="reload" data-id="${esc(p.id)}">RLD</button>
                  <button type="button" class="pp-btn" data-act="${p.enabled ? 'disable' : 'enable'}" data-id="${esc(p.id)}">${p.enabled ? 'OFF' : 'ON'}</button>
                  ${!p.manifest.system ? `<button type="button" class="pp-btn pp-btn-dashed" data-act="delete" data-id="${esc(p.id)}">DEL</button>` : ''}
                </div></td>
              </tr>`,
            )
            .join('')}</tbody>
        </table></div>`;
        mpBody.querySelectorAll('[data-act]').forEach((btn) => {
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
        const list: any[] = data.items || [];
        mpBody.innerHTML = `<div class="pp-grid">${list
          .map(
            (m) => `<div class="pp-card">
              <div class="pp-card-head"><strong>${esc(m.name)} v${esc(m.version)}</strong><span class="pp-badge">${esc(m.category)}</span></div>
              <div style="font-size:12px">${esc(m.description)}</div>
              <div class="pp-stereotype">provides: ${(m.provides || []).map((c: any) => esc(c.capability)).join(', ') || 'none'}</div>
              <div class="pp-card-foot">
                <button type="button" class="pp-btn ${m.installed ? '' : 'pp-btn-solid'}" data-install="${esc(m.id)}">${m.installed ? (m.enabled ? '[ACTIVE]' : '[ENABLE]') : '[INSTALL]'}</button>
              </div>
            </div>`,
          )
          .join('')}</div>`;
        mpBody.querySelectorAll('[data-install]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-install')!;
            try {
              await api.fetchJson('/api/kernel/marketplace/install', { method: 'POST', body: JSON.stringify({ id }) });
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
        mpBody.innerHTML = `<div class="pp-table-wrap"><table class="pp-table">
          <thead><tr><th>Capability</th><th>Active</th><th>Bind</th><th>Consumers</th></tr></thead>
          <tbody>${caps
            .map(
              (cap) => `<tr>
                <td><code>${esc(cap.capability)}</code></td>
                <td>${cap.activeProvider ? `${esc(cap.activeProvider)} v${esc(cap.activeVersion)}` : '[UNMET]'}</td>
                <td><select class="pp-select" data-bind="${esc(cap.capability)}">
                  <option value="">auto (highest semver)</option>
                  ${cap.providers
                    .map(
                      (p: any) =>
                        `<option value="${esc(p.pluginId)}" ${data.bindings[cap.capability] === p.pluginId ? 'selected' : ''}>${esc(p.pluginId)} v${esc(p.version)} (${esc(p.status)})</option>`,
                    )
                    .join('')}
                </select></td>
                <td>${(cap.consumers || []).join(', ') || '-'}</td>
              </tr>`,
            )
            .join('')}</tbody>
        </table></div>`;
        mpBody.querySelectorAll('[data-bind]').forEach((sel) => {
          sel.addEventListener('change', async () => {
            const capability = sel.getAttribute('data-bind')!;
            const pluginId = (sel as HTMLSelectElement).value || null;
            try {
              await api.fetchJson('/api/kernel/bindings', { method: 'POST', body: JSON.stringify({ capability, pluginId }) });
              api.toast(`Bound ${capability}`);
              await api.reloadShellPlugins();
              await loadTab();
            } catch (err: any) {
              api.toast(err.message, true);
            }
          });
        });
      } else if (tab === 'graph') {
        const g = await api.fetchJson('/api/kernel/graph');
        const layers: Record<string, any[]> = {};
        for (const n of g.nodes || []) (layers[n.category] ??= []).push(n);
        mpBody.innerHTML = `
          <div style="margin-bottom:14px">${Object.entries(layers)
            .map(
              ([cat, list]) => `<div class="pp-graph-row">
                <div><strong>&lt;&lt;${esc(cat)}&gt;&gt;</strong></div>
                <div class="pp-graph-nodes">${list.map((n) => `<div class="pp-graph-node"><strong>${esc(n.id)}</strong><div class="pp-stereotype">[${esc(n.status)}]</div></div>`).join('')}</div>
              </div>`,
            )
            .join('')}</div>
          <div class="pp-table-wrap"><table class="pp-table">
            <thead><tr><th>From</th><th>To</th><th>Capability</th><th>Range</th><th>Mode</th></tr></thead>
            <tbody>${(g.edges || [])
              .map(
                (e: any) =>
                  `<tr><td>${esc(e.from)}</td><td>${esc(e.to)}</td><td>${esc(e.capability)}</td><td>${esc(e.range)}</td><td>${e.optional ? 'opt' : 'req'}</td></tr>`,
              )
              .join('')}</tbody>
          </table></div>
        `;
      } else {
        const data = await api.fetchJson('/api/kernel/logs?limit=150');
        const logs: any[] = (data.logs || []).slice().reverse();
        mpBody.innerHTML = `<pre class="lc-pre">${esc(
          logs.map((l) => `[${l.ts}] [${l.level.toUpperCase()}] [${l.pluginId}] ${l.message}`).join('\n'),
        )}</pre>`;
      }
    };

    mainEl.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        tab = btn.getAttribute('data-tab') as any;
        void loadTab();
      });
    });
    mainEl.querySelector('#pp-mp-create')?.addEventListener('click', () => void openEditor(null));
    mainEl.querySelector('#pp-mp-url')?.addEventListener('click', async () => {
      const url = prompt('Plugin bundle JSON URL (http/https):');
      if (!url) return;
      try {
        await api.fetchJson('/api/kernel/marketplace/install', { method: 'POST', body: JSON.stringify({ url }) });
        api.toast('Installed from URL');
        await api.reloadShellPlugins();
        await loadTab();
      } catch (err: any) {
        api.toast(err.message, true);
      }
    });
    mainEl.querySelector('#pp-mp-close')?.addEventListener('click', () => dialog.close());
    mainEl.querySelector('#pp-mp-cancel')?.addEventListener('click', () => dialog.close());
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      edErr.hidden = true;
      try {
        const manifest = JSON.parse((form.elements.namedItem('manifest') as HTMLTextAreaElement).value);
        const server = (form.elements.namedItem('server') as HTMLTextAreaElement).value;
        const client = (form.elements.namedItem('client') as HTMLTextAreaElement).value;
        const payload = { manifest, server: server.trim() ? server : undefined, client: client.trim() ? client : undefined };
        if (editingId) {
          await api.fetchJson(`/api/kernel/plugins/${encodeURIComponent(editingId)}`, { method: 'PUT', body: JSON.stringify(payload) });
          api.toast(`Updated ${editingId}`);
        } else {
          await api.fetchJson('/api/kernel/plugins', { method: 'POST', body: JSON.stringify(payload) });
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

  const renderMcpView = async () => {
    crumbEl.textContent = 'mcp';
    const info = await api.fetchJson('/api/mcp/info');
    const snippet = JSON.stringify(
      { mcpServers: { librecollab: { url: info.endpoint, headers: { Authorization: 'Bearer YOUR_TOKEN_HERE' } } } },
      null,
      2,
    );
    mainEl.innerHTML = `
      <div class="pp-box">
        <div class="pp-box-head"><div><div class="pp-stereotype">&lt;&lt;protocol: mcp&gt;&gt;</div><h1>MCP Connection</h1></div></div>
        <div class="pp-box-meta">
          <span>endpoint=${esc(info.endpoint)}</span>
          <span>transport=${esc(info.transport)}</span>
          <span>auth=${esc(info.auth)}</span>
        </div>
        <div class="pp-box-body">
          <div class="pp-toolbar" style="justify-content:space-between;margin-bottom:6px">
            <strong>&lt;&lt;config.json&gt;&gt;</strong>
            <button type="button" class="pp-btn" id="pp-mcp-copy">[COPY]</button>
          </div>
          <pre class="lc-pre">${esc(snippet)}</pre>
          <h2 style="margin:16px 0 8px;font-size:13px">Registered Tools (${(info.tools || []).length})</h2>
          <div class="pp-table-wrap"><table class="pp-table">
            <thead><tr><th>Tool</th><th>Plugin</th><th>Perm</th><th>Description</th></tr></thead>
            <tbody>${(info.tools || [])
              .map((t: any) => `<tr><td><code>${esc(t.name)}</code></td><td>${esc(t.pluginId)}</td><td>${esc(t.permission)}</td><td>${esc(t.description)}</td></tr>`)
              .join('')}</tbody>
          </table></div>
          <h2 style="margin:16px 0 8px;font-size:13px">Resources (${(info.resources || []).length})</h2>
          <div class="pp-table-wrap"><table class="pp-table">
            <thead><tr><th>URI</th><th>Name</th><th>Description</th></tr></thead>
            <tbody>${(info.resources || [])
              .map((r: any) => `<tr><td><code>${esc(r.uri)}</code></td><td>${esc(r.name)}</td><td>${esc(r.description || '')}</td></tr>`)
              .join('')}</tbody>
          </table></div>
        </div>
      </div>
    `;
    mainEl.querySelector('#pp-mcp-copy')?.addEventListener('click', async () => {
      await navigator.clipboard.writeText(snippet);
      api.toast('Copied MCP config');
    });
  };

  const renderAccessView = async () => {
    crumbEl.textContent = 'access';
    const canUsers = api.hasPermission('users.manage');
    const canRoles = api.hasPermission('roles.manage');
    const [tokData, userData, roleData] = await Promise.all([
      api.fetchJson('/api/tokens'),
      canUsers ? api.fetchJson('/api/users').catch(() => ({ users: [] })) : Promise.resolve({ users: [] }),
      canRoles ? api.fetchJson('/api/roles').catch(() => ({ roles: [], assignments: {} })) : Promise.resolve({ roles: [], assignments: {} }),
    ]);

    mainEl.innerHTML = `
      <div class="pp-box">
        <div class="pp-box-head"><div><div class="pp-stereotype">&lt;&lt;tokens&gt;&gt;</div><h1>API & MCP Tokens</h1></div></div>
        <div class="pp-box-body">
          <form id="pp-tok-form" class="pp-inline-form">
            <input name="name" class="pp-input" placeholder="Token label" required />
            <input name="scopes" class="pp-input" value="*" placeholder="Scopes" />
            <button type="submit" class="pp-btn pp-btn-solid">[+ TOKEN]</button>
          </form>
          <div id="pp-tok-reveal" class="lc-callout" style="margin-bottom:10px" hidden></div>
          <div class="pp-table-wrap"><table class="pp-table">
            <thead><tr><th>Label</th><th>Prefix</th><th>User</th><th>Scopes</th><th></th></tr></thead>
            <tbody>${(tokData.tokens || [])
              .map(
                (t: any) => `<tr>
                  <td>${esc(t.name)}</td>
                  <td><code>${esc(t.prefix)}...</code></td>
                  <td>${esc(t.email)}</td>
                  <td>${(t.scopes || []).map((s: string) => esc(s)).join(', ')}</td>
                  <td><button type="button" class="pp-btn pp-btn-dashed" data-del-tok="${esc(t.id)}">[REVOKE]</button></td>
                </tr>`,
              )
              .join('')}</tbody>
          </table></div>
        </div>
      </div>
      ${
        canUsers
          ? `<div class="pp-box">
              <div class="pp-box-head"><h2>&lt;&lt;users&gt;&gt;</h2></div>
              <div class="pp-box-body">
                <form id="pp-user-form" class="pp-inline-form">
                  <input name="name" class="pp-input" placeholder="Name" required />
                  <input name="email" type="email" class="pp-input" placeholder="email@domain" required />
                  <input name="password" type="password" minlength="8" class="pp-input" placeholder="Password (8+)" required />
                  <button type="submit" class="pp-btn pp-btn-solid">[+ USER]</button>
                </form>
                <div class="pp-table-wrap"><table class="pp-table">
                  <thead><tr><th>Name</th><th>Email</th><th>Roles</th><th></th></tr></thead>
                  <tbody>${(userData.users || [])
                    .map((u: any) => {
                      const assigned: string[] = roleData.assignments?.[u.id] || (u.isOwner ? ['owner'] : ['editor']);
                      return `<tr>
                        <td>${esc(u.name)}</td>
                        <td>${esc(u.email)}</td>
                        <td>${
                          canRoles && !u.isOwner
                            ? `<input class="pp-input" data-role-user="${esc(u.id)}" value="${esc(assigned.join(', '))}" aria-label="Roles for ${esc(u.email)}" />`
                            : esc(assigned.join(', '))
                        }</td>
                        <td>${!u.isOwner ? `<button type="button" class="pp-btn pp-btn-dashed" data-del-user="${esc(u.id)}">[DEL]</button>` : 'owner'}</td>
                      </tr>`;
                    })
                    .join('')}</tbody>
                </table></div>
              </div>
            </div>`
          : ''
      }
      ${
        canRoles
          ? `<div class="pp-box">
              <div class="pp-box-head"><h2>&lt;&lt;roles&gt;&gt;</h2></div>
              <div class="pp-box-body">
                <form id="pp-role-form" class="pp-inline-form">
                  <input name="id" class="pp-input" placeholder="role-id" required />
                  <input name="name" class="pp-input" placeholder="Name" required />
                  <input name="permissions" class="pp-input" placeholder="content.read, content.write" required />
                  <button type="submit" class="pp-btn pp-btn-solid">[SAVE ROLE]</button>
                </form>
                <div class="pp-table-wrap"><table class="pp-table">
                  <thead><tr><th>Role</th><th>Permissions</th><th></th></tr></thead>
                  <tbody>${(roleData.roles || [])
                    .map(
                      (r: any) => `<tr>
                        <td><strong>${esc(r.name)}</strong> (${esc(r.id)})</td>
                        <td>${(r.permissions || []).join(', ')}</td>
                        <td>${!r.system ? `<button type="button" class="pp-btn pp-btn-dashed" data-del-role="${esc(r.id)}">[DEL]</button>` : 'system'}</td>
                      </tr>`,
                    )
                    .join('')}</tbody>
                </table></div>
              </div>
            </div>`
          : ''
      }
    `;

    mainEl.querySelector('#pp-tok-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target as HTMLFormElement);
      const scopes = String(fd.get('scopes') || '*').split(',').map((s) => s.trim()).filter(Boolean);
      const res = await api.fetchJson('/api/tokens', { method: 'POST', body: JSON.stringify({ name: fd.get('name'), scopes }) });
      await renderAccessView();
      const reveal = mainEl.querySelector('#pp-tok-reveal') as HTMLElement;
      reveal.hidden = false;
      reveal.innerHTML = `Copy once: <code>${esc(res.token.token)}</code>`;
    });
    mainEl.querySelectorAll('[data-del-tok]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api.fetchJson(`/api/tokens/${encodeURIComponent(btn.getAttribute('data-del-tok')!)}`, { method: 'DELETE' });
        api.toast('Revoked token');
        await renderAccessView();
      }),
    );
    mainEl.querySelector('#pp-user-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target as HTMLFormElement);
      try {
        await api.fetchJson('/api/users', { method: 'POST', body: JSON.stringify({ name: fd.get('name'), email: fd.get('email'), password: fd.get('password') }) });
        api.toast('Added user');
        await renderAccessView();
      } catch (err: any) {
        api.toast(err.message, true);
      }
    });
    mainEl.querySelectorAll('[data-del-user]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api.fetchJson(`/api/users/${encodeURIComponent(btn.getAttribute('data-del-user')!)}`, { method: 'DELETE' });
        await renderAccessView();
      }),
    );
    mainEl.querySelectorAll('[data-role-user]').forEach((inp) =>
      inp.addEventListener('change', async () => {
        const uid = inp.getAttribute('data-role-user')!;
        const roles = (inp as HTMLInputElement).value.split(',').map((s) => s.trim()).filter(Boolean);
        await api.fetchJson(`/api/users/${encodeURIComponent(uid)}/roles`, { method: 'PUT', body: JSON.stringify({ roles }) });
        api.toast('Updated roles');
      }),
    );
    mainEl.querySelector('#pp-role-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target as HTMLFormElement);
      const permissions = String(fd.get('permissions') || '').split(',').map((s) => s.trim()).filter(Boolean);
      await api.fetchJson('/api/roles', { method: 'POST', body: JSON.stringify({ id: fd.get('id'), name: fd.get('name'), permissions }) });
      await renderAccessView();
    });
    mainEl.querySelectorAll('[data-del-role]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api.fetchJson(`/api/roles/${encodeURIComponent(btn.getAttribute('data-del-role')!)}`, { method: 'DELETE' });
        await renderAccessView();
      }),
    );
  };

  const selectView = async (view: ViewId) => {
    runExtCleanup();
    activeView = view;
    renderNav();
    renderTree();
    mainEl.innerHTML = `<div class="pp-stereotype">loading...</div>`;
    try {
      if (view === 'pages') await renderPagesView();
      else if (view === 'ui') await renderUiModulesView();
      else if (view === 'marketplace') await renderMarketplaceView();
      else if (view === 'mcp') await renderMcpView();
      else if (view === 'access') await renderAccessView();
      else if (view.startsWith('ext:')) {
        const id = view.slice(4);
        const navItem = getCustomNavItems().find((n) => n.id === id);
        if (navItem) {
          crumbEl.textContent = navItem.label;
          mainEl.innerHTML = '';
          const cleanup = await navItem.render(mainEl);
          if (typeof cleanup === 'function') extCleanup = cleanup;
        }
      }
    } catch (err: any) {
      mainEl.innerHTML = `<div class="lc-error">${esc(err?.message || String(err))}</div>`;
    }
  };

  const openNewDialog = () => {
    newForm.reset();
    mtInput.value = 'text/markdown';
    newDialog.showModal();
  };

  toggleBtn.addEventListener('click', () => {
    lastTriggerBtn = toggleBtn;
    if (isMobile()) {
      mobileOpen = !mobileOpen;
    } else {
      railCollapsed = !railCollapsed;
      try {
        localStorage.setItem('lc_pp_collapsed', railCollapsed ? '1' : '0');
      } catch {
        // ignore
      }
    }
    syncRailState();
  });

  backdropEl.addEventListener('click', () => closeMobileDrawer(true));
  root.querySelector('#pp-new-btn')?.addEventListener('click', openNewDialog);
  root.querySelector('#pp-new-close')?.addEventListener('click', () => newDialog.close());
  root.querySelector('#pp-new-cancel')?.addEventListener('click', () => newDialog.close());
  mtInput.addEventListener('change', () => {
    const match = renderers.find((r) => r.mediaType === mtInput.value);
    if (match?.template && !newBody.value.trim()) newBody.value = match.template;
  });
  newForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(newForm);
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
      newDialog.close();
      selectedId = created.item.id;
      pageMode = 'view';
      api.toast('Created item');
      await loadContentIndex();
      await selectView('pages');
    } catch (err: any) {
      api.toast(err.message, true);
    }
  });
  filterEl.addEventListener('input', () => {
    treeFilter = filterEl.value;
    renderTree();
  });

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape' && mobileOpen) closeMobileDrawer(true);
  };
  const onResize = () => syncRailState();
  const onThemeChange = () => renderTopbar();
  const onUiMeta = () => {
    renderTopbar();
    if (activeView === 'ui') void renderUiModulesView();
  };
  const onPluginsReloaded = () => {
    renderTopbar();
    renderNav();
  };
  const unsubCreated = api.onEvent('content:created', () => void loadContentIndex());
  const unsubUpdated = api.onEvent('content:updated', () => void loadContentIndex());
  const unsubDeleted = api.onEvent('content:deleted', () => void loadContentIndex());

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', onResize);
  window.addEventListener('lc:theme-change', onThemeChange);
  window.addEventListener('lc:ui-meta', onUiMeta);
  window.addEventListener('lc:plugins-reloaded', onPluginsReloaded);
  api.setNavigator((id: string) => {
    if (['pages', 'marketplace', 'mcp', 'access', 'ui'].includes(id)) void selectView(id as ViewId);
    else void selectView(`ext:${id}`);
  });

  syncRailState();
  renderTopbar();
  await loadContentIndex();
  await selectView('pages');

  return () => {
    runExtCleanup();
    unsubCreated();
    unsubUpdated();
    unsubDeleted();
    api.setNavigator(null);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('lc:theme-change', onThemeChange);
    window.removeEventListener('lc:ui-meta', onUiMeta);
    window.removeEventListener('lc:plugins-reloaded', onPluginsReloaded);
  };
}
