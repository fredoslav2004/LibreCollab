type ViewId = 'pages' | 'ui' | 'marketplace' | 'mcp' | 'access' | `ext:${string}`;

const BUILTIN_NAV_IDS = new Set(['pages', 'marketplace', 'mcp', 'access']);
const MOBILE_QUERY = '(max-width: 820px)';

const COVER_PRESETS: Record<string, string> = {
  sunset: 'linear-gradient(120deg, #f6d365 0%, #fda085 100%)',
  ocean: 'linear-gradient(120deg, #667eea 0%, #64b3f4 100%)',
  forest: 'linear-gradient(120deg, #5f9e7e 0%, #a8d5ba 100%)',
  slate: 'linear-gradient(120deg, #2c3e50 0%, #4b6584 100%)',
  paper: 'linear-gradient(120deg, #f3efe6 0%, #e4dccb 100%)',
  amber: 'linear-gradient(120deg, #d97706 0%, #fbbf24 100%)',
  violet: 'linear-gradient(120deg, #7c3aed 0%, #c084fc 100%)',
  mono: 'linear-gradient(120deg, #1f2937 0%, #6b7280 100%)',
};

function sanitizeCoverStyle(raw: unknown): string | null {
  const val = String(raw || '').trim();
  if (!val) return null;
  if (val in COVER_PRESETS) return `background:${COVER_PRESETS[val]}`;
  if (val.startsWith('/assets/') && !val.startsWith('//') && !/[)"'\\;]/.test(val)) {
    return `background-image:url("${val}")`;
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'https:') {
      const safe = parsed.toString().replace(/["'\\);]/g, '');
      return `background-image:url("${safe}")`;
    }
  } catch {
    // ignore invalid URL
  }
  return null;
}

function defaultIconFor(mediaType: string): string {
  if (!mediaType) return '📄';
  if (mediaType.includes('mermaid') || mediaType.includes('plantuml')) return '📐';
  if (mediaType.includes('html') || mediaType.includes('widget')) return '🧪';
  if (mediaType.includes('media') || mediaType.startsWith('video/') || mediaType.startsWith('audio/')) return '🎬';
  if (mediaType.includes('csv')) return '📊';
  if (mediaType.includes('adr')) return '🧭';
  if (mediaType.includes('board')) return '📋';
  if (mediaType.includes('json')) return '🧩';
  return '📄';
}

export async function mountShell(root: HTMLElement, api: any) {
  const esc = (v: unknown) => api.esc(v);

  let activeView: ViewId = 'pages';
  let pageMode: 'view' | 'edit' | 'revisions' = 'view';
  let selectedId: string | null = null;
  let items: any[] = [];
  let renderers: any[] = [];
  let railCollapsed = false;
  let mobileOpen = false;
  let wideMode = false;
  let showToc = true;
  let showProps = false;
  let favs = new Set<string>();
  const collapsedSpaces = new Set<string>();
  const collapsedParents = new Set<string>();
  let extCleanup: (() => void) | null = null;
  let lastTriggerBtn: HTMLElement | null = null;

  try {
    railCollapsed = localStorage.getItem('lc_notion_collapsed') === '1';
    wideMode = localStorage.getItem('lc_notion_wide') === '1';
    showToc = localStorage.getItem('lc_notion_toc') !== '0';
    const rawFavs = JSON.parse(localStorage.getItem('lc_notion_favs') || '[]');
    if (Array.isArray(rawFavs)) favs = new Set(rawFavs.map(String));
  } catch {
    // ignore
  }

  const saveFavs = () => {
    try {
      localStorage.setItem('lc_notion_favs', JSON.stringify([...favs]));
    } catch {
      // ignore
    }
  };

  root.innerHTML = `
    <div id="nt-app" class="nt-shell ${railCollapsed ? 'is-collapsed' : ''}">
      <div class="nt-backdrop" id="nt-backdrop" aria-hidden="true"></div>
      <aside id="nt-sidebar" class="nt-sidebar" aria-label="Workspace sidebar">
        <div class="nt-ws-head">
          <div class="nt-ws-brand">
            <img src="/favicon.svg" alt="" width="20" height="20" />
            <span>LibreCollab</span>
          </div>
          <button type="button" class="nt-icon-btn" id="nt-collapse-btn" aria-label="Collapse sidebar" title="Collapse sidebar">«</button>
        </div>
        <div class="nt-side-actions">
          <button type="button" class="nt-side-btn" id="nt-qf-open">
            <span class="nt-side-btn-left"><span>🔍</span><span>Search</span></span>
            <span class="nt-kbd">Ctrl K</span>
          </button>
          <button type="button" class="nt-side-btn" id="nt-new-btn">
            <span class="nt-side-btn-left"><span>＋</span><span>New page</span></span>
          </button>
        </div>
        <div class="nt-sec" id="nt-fav-sec" hidden>
          <div class="nt-sec-label"><span>Favorites</span></div>
          <div id="nt-fav-list"></div>
        </div>
        <div class="nt-sec" id="nt-spaces-sec">
          <div class="nt-sec-label"><span>Spaces</span></div>
          <div id="nt-tree"></div>
        </div>
        <div class="nt-sidebar-spacer"></div>
        <div class="nt-sec" id="nt-ext-sec" hidden>
          <div class="nt-sec-label"><span>Extensions</span></div>
          <div id="nt-ext-nav"></div>
        </div>
        <nav class="nt-sidebar-foot" id="nt-foot-nav" aria-label="Workspace settings"></nav>
      </aside>
      <div class="nt-workspace">
        <header class="nt-topbar" id="nt-topbar">
          <div class="nt-topbar-left">
            <button type="button" class="nt-icon-btn" id="nt-expand-btn" aria-label="Open sidebar" title="Open sidebar">☰</button>
            <div class="nt-breadcrumbs" id="nt-crumbs"></div>
          </div>
          <div class="nt-topbar-right" id="nt-topbar-right"></div>
        </header>
        <main id="nt-main" tabindex="-1"></main>
      </div>

      <dialog id="nt-qf-dialog" class="nt-qf-dialog" closedby="any" aria-label="Quick find">
        <div class="nt-qf-input-row">
          <span aria-hidden="true">🔍</span>
          <input id="nt-qf-input" class="nt-qf-input" type="search" placeholder="Search pages by title, space, content, or format..." autocomplete="off" />
        </div>
        <div id="nt-qf-list" class="nt-qf-list" role="listbox"></div>
        <div class="nt-qf-foot">
          <span>↑↓ Navigate</span>
          <span>↵ Open</span>
          <span>Esc Close</span>
        </div>
      </dialog>

      <dialog id="nt-new-dialog" class="lc-dialog" closedby="any" aria-labelledby="nt-new-title">
        <form id="nt-new-form" method="dialog" class="lc-form">
          <h2 id="nt-new-title">New page</h2>
          <div class="lc-form-row">
            <label class="lc-field"><span>Icon (emoji)</span><input name="icon" class="lc-input" placeholder="📄" /></label>
            <label class="lc-field"><span>Space</span><input name="space" id="nt-new-space" class="lc-input" value="general" required /></label>
          </div>
          <label class="lc-field"><span>Title</span><input name="title" class="lc-input" required placeholder="Product Roadmap" /></label>
          <div class="lc-form-row">
            <label class="lc-field"><span>Parent page</span><select name="parentId" id="nt-new-parent" class="lc-input"><option value="">(Top level)</option></select></label>
            <label class="lc-field"><span>Format (mediaType)</span><input name="mediaType" id="nt-mt-input" class="lc-input" list="nt-mt-list" value="text/markdown" required /><datalist id="nt-mt-list"></datalist></label>
          </div>
          <label class="lc-field"><span>Cover preset</span>
            <select name="cover" class="lc-input">
              <option value="">None</option>
              ${Object.keys(COVER_PRESETS).map((k) => `<option value="${k}">${k}</option>`).join('')}
            </select>
          </label>
          <label class="lc-field"><span>Content</span><textarea name="bodyText" id="nt-new-body" class="lc-textarea lc-mono" rows="7"></textarea></label>
          <div class="lc-dialog-actions">
            <button type="button" class="lc-btn" id="nt-new-cancel">Cancel</button>
            <button type="submit" class="lc-btn lc-btn-primary">Create page</button>
          </div>
        </form>
      </dialog>
    </div>
  `;

  const shellEl = root.querySelector('#nt-app') as HTMLElement;
  const sidebarEl = root.querySelector('#nt-sidebar') as HTMLElement;
  const mainEl = root.querySelector('#nt-main') as HTMLElement;
  const topbarEl = root.querySelector('#nt-topbar') as HTMLElement;
  const crumbsEl = root.querySelector('#nt-crumbs') as HTMLElement;
  const topRightEl = root.querySelector('#nt-topbar-right') as HTMLElement;
  const collapseBtn = root.querySelector('#nt-collapse-btn') as HTMLButtonElement;
  const expandBtn = root.querySelector('#nt-expand-btn') as HTMLButtonElement;
  const backdropEl = root.querySelector('#nt-backdrop') as HTMLElement;
  const favSecEl = root.querySelector('#nt-fav-sec') as HTMLElement;
  const favListEl = root.querySelector('#nt-fav-list') as HTMLElement;
  const treeEl = root.querySelector('#nt-tree') as HTMLElement;
  const extSecEl = root.querySelector('#nt-ext-sec') as HTMLElement;
  const extNavEl = root.querySelector('#nt-ext-nav') as HTMLElement;
  const footNavEl = root.querySelector('#nt-foot-nav') as HTMLElement;

  const qfDialog = root.querySelector('#nt-qf-dialog') as HTMLDialogElement;
  const qfInput = root.querySelector('#nt-qf-input') as HTMLInputElement;
  const qfList = root.querySelector('#nt-qf-list') as HTMLElement;

  const newDialog = root.querySelector('#nt-new-dialog') as HTMLDialogElement;
  const newForm = root.querySelector('#nt-new-form') as HTMLFormElement;
  const newSpaceEl = root.querySelector('#nt-new-space') as HTMLInputElement;
  const newParentEl = root.querySelector('#nt-new-parent') as HTMLSelectElement;
  const mtList = root.querySelector('#nt-mt-list') as HTMLElement;
  const mtInput = root.querySelector('#nt-mt-input') as HTMLInputElement;
  const newBody = root.querySelector('#nt-new-body') as HTMLTextAreaElement;

  api.setupDialogLightDismiss(qfDialog);
  api.setupDialogLightDismiss(newDialog);

  const isMobile = () => window.matchMedia(MOBILE_QUERY).matches;
  const getById = (id: string | null | undefined) => (id ? items.find((i) => i.id === id) || null : null);
  const getIcon = (it: any) => (it?.metadata?.icon ? String(it.metadata.icon) : defaultIconFor(it?.mediaType));
  const getOrder = (it: any) => (typeof it?.metadata?.order === 'number' ? it.metadata.order : 999);

  const syncSidebarState = () => {
    const mobile = isMobile();
    shellEl.classList.toggle('is-collapsed', !mobile && railCollapsed);
    shellEl.classList.toggle('is-mobile-open', mobile && mobileOpen);
    expandBtn.hidden = !mobile && !railCollapsed;
    if (mobile) {
      mainEl.inert = mobileOpen;
      sidebarEl.inert = !mobileOpen;
    } else {
      mainEl.inert = false;
      sidebarEl.inert = railCollapsed;
    }
  };

  const closeMobileDrawer = (restoreFocus = false) => {
    if (!mobileOpen) return;
    mobileOpen = false;
    syncSidebarState();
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

  const getAncestors = (item: any): any[] => {
    const chain: any[] = [];
    const seen = new Set<string>([item.id]);
    let cur = getById(item.metadata?.parentId);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      cur = getById(cur.metadata?.parentId);
    }
    return chain;
  };

  const getDescendantIds = (rootId: string): Set<string> => {
    const out = new Set<string>([rootId]);
    let added = true;
    while (added) {
      added = false;
      for (const it of items) {
        if (!out.has(it.id) && it.metadata?.parentId && out.has(String(it.metadata.parentId))) {
          out.add(it.id);
          added = true;
        }
      }
    }
    return out;
  };

  const renderFootNav = () => {
    const footLinks: Array<{ id: ViewId; icon: string; label: string; perm?: string }> = [
      { id: 'ui', icon: '🎨', label: 'UI Modules', perm: 'plugins.read' },
      { id: 'marketplace', icon: '🧩', label: 'Marketplace & Plugins', perm: 'plugins.read' },
      { id: 'mcp', icon: '🔌', label: 'MCP', perm: 'mcp.access' },
      { id: 'access', icon: '🔐', label: 'Access & Tokens' },
    ];
    footNavEl.innerHTML = footLinks
      .filter((l) => !l.perm || api.hasPermission(l.perm))
      .map(
        (l) =>
          `<button type="button" class="nt-side-btn ${activeView === l.id ? 'is-active' : ''}" data-view="${esc(l.id)}" ${activeView === l.id ? 'aria-current="page"' : ''}>
            <span class="nt-side-btn-left"><span>${l.icon}</span><span>${esc(l.label)}</span></span>
          </button>`,
      )
      .join('');
    footNavEl.querySelectorAll('[data-view]').forEach((btn) =>
      btn.addEventListener('click', () => {
        closeMobileDrawer(false);
        void selectView(btn.getAttribute('data-view') as ViewId);
      }),
    );

    const exts = getCustomNavItems();
    extSecEl.hidden = exts.length === 0;
    extNavEl.innerHTML = exts
      .map((n) => {
        const vid = `ext:${n.id}`;
        return `<button type="button" class="nt-side-btn ${activeView === vid ? 'is-active' : ''}" data-view="${esc(vid)}">
          <span class="nt-side-btn-left"><span>✨</span><span>${esc(n.label)}</span></span>
        </button>`;
      })
      .join('');
    extNavEl.querySelectorAll('[data-view]').forEach((btn) =>
      btn.addEventListener('click', () => {
        closeMobileDrawer(false);
        void selectView(btn.getAttribute('data-view') as ViewId);
      }),
    );
  };

  const renderFavorites = () => {
    const favItems = [...favs].map((id) => getById(id)).filter(Boolean) as any[];
    favSecEl.hidden = favItems.length === 0;
    favListEl.innerHTML = favItems
      .map(
        (it) => `<div class="nt-tree-row ${activeView === 'pages' && it.id === selectedId ? 'is-active' : ''}" style="--depth:0">
          <button type="button" class="nt-tree-link" data-open="${esc(it.id)}">
            <span class="nt-tree-icon">${esc(getIcon(it))}</span>
            <span class="nt-tree-title">${esc(it.title)}</span>
          </button>
        </div>`,
      )
      .join('');
    favListEl.querySelectorAll('[data-open]').forEach((btn) =>
      btn.addEventListener('click', () => {
        selectedId = btn.getAttribute('data-open');
        pageMode = 'view';
        closeMobileDrawer(false);
        void selectView('pages');
      }),
    );
  };

  const renderTree = () => {
    const bySpace = new Map<string, any[]>();
    for (const it of items) {
      const sp = it.space || 'general';
      (bySpace.get(sp) ?? (bySpace.set(sp, []), bySpace.get(sp)!)).push(it);
    }

    const sortedSpaces = [...bySpace.entries()].sort(([a], [b]) => a.localeCompare(b));
    const renderNode = (node: any, childrenMap: Map<string, any[]>, depth: number, visited: Set<string>): string => {
      if (visited.has(node.id)) return '';
      visited.add(node.id);
      const kids = (childrenMap.get(node.id) || []).sort((a, b) => getOrder(a) - getOrder(b) || a.title.localeCompare(b.title));
      const hasKids = kids.length > 0;
      const expanded = !collapsedParents.has(node.id);
      const active = activeView === 'pages' && node.id === selectedId;
      let html = `<div class="nt-tree-row ${active ? 'is-active' : ''}" style="--depth:${Math.min(depth, 5)}">
        <button type="button" class="nt-tree-caret ${hasKids ? '' : 'is-leaf'}" data-caret="${esc(node.id)}" aria-label="${expanded ? 'Collapse' : 'Expand'} ${esc(node.title)}">${expanded ? '▾' : '▸'}</button>
        <button type="button" class="nt-tree-link" data-open="${esc(node.id)}">
          <span class="nt-tree-icon">${esc(getIcon(node))}</span>
          <span class="nt-tree-title">${esc(node.title)}</span>
        </button>
        <button type="button" class="nt-tree-add" data-add-child="${esc(node.id)}" data-space="${esc(node.space)}" title="Add subpage" aria-label="Add subpage under ${esc(node.title)}">+</button>
      </div>`;
      if (hasKids && expanded) {
        for (const kid of kids) html += renderNode(kid, childrenMap, depth + 1, visited);
      }
      return html;
    };

    treeEl.innerHTML = sortedSpaces
      .map(([sp, list]) => {
        const spCollapsed = collapsedSpaces.has(sp);
        const idsInSpace = new Set(list.map((i) => i.id));
        const childrenMap = new Map<string, any[]>();
        const roots: any[] = [];
        for (const it of list) {
          const pid = it.metadata?.parentId ? String(it.metadata.parentId) : '';
          if (pid && idsInSpace.has(pid) && pid !== it.id) {
            (childrenMap.get(pid) ?? (childrenMap.set(pid, []), childrenMap.get(pid)!)).push(it);
          } else {
            roots.push(it);
          }
        }
        roots.sort((a, b) => getOrder(a) - getOrder(b) || a.title.localeCompare(b.title));
        const visited = new Set<string>();
        return `<div>
          <button type="button" class="nt-space-toggle" data-space-toggle="${esc(sp)}">
            <span>${spCollapsed ? '▸' : '▾'}</span>
            <span>${esc(sp)}</span>
          </button>
          ${spCollapsed ? '' : roots.map((r) => renderNode(r, childrenMap, 0, visited)).join('')}
        </div>`;
      })
      .join('');

    treeEl.querySelectorAll('[data-space-toggle]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const sp = btn.getAttribute('data-space-toggle')!;
        if (collapsedSpaces.has(sp)) collapsedSpaces.delete(sp);
        else collapsedSpaces.add(sp);
        renderTree();
      }),
    );
    treeEl.querySelectorAll('[data-caret]').forEach((btn) =>
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const pid = btn.getAttribute('data-caret')!;
        if (collapsedParents.has(pid)) collapsedParents.delete(pid);
        else collapsedParents.add(pid);
        renderTree();
      }),
    );
    treeEl.querySelectorAll('[data-open]').forEach((btn) =>
      btn.addEventListener('click', () => {
        selectedId = btn.getAttribute('data-open');
        pageMode = 'view';
        closeMobileDrawer(false);
        void selectView('pages');
      }),
    );
    treeEl.querySelectorAll('[data-add-child]').forEach((btn) =>
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openNewDialog(btn.getAttribute('data-space') || 'general', btn.getAttribute('data-add-child') || '');
      }),
    );
  };

  const renderTopbar = (activeItem?: any | null) => {
    if (activeView === 'pages' && activeItem) {
      const ancestors = getAncestors(activeItem);
      crumbsEl.innerHTML = [
        `<span class="nt-pill nt-hide-mobile">${esc(activeItem.space)}</span>`,
        ...ancestors.map(
          (a) => `<span class="nt-crumb-sep">/</span><button type="button" class="nt-crumb-btn" data-crumb="${esc(a.id)}">${esc(getIcon(a))} ${esc(a.title)}</button>`,
        ),
        `<span class="nt-crumb-sep">/</span><span class="nt-crumb-current">${esc(getIcon(activeItem))} ${esc(activeItem.title)}</span>`,
      ].join('');
      crumbsEl.querySelectorAll('[data-crumb]').forEach((b) =>
        b.addEventListener('click', () => {
          selectedId = b.getAttribute('data-crumb');
          pageMode = 'view';
          void selectView('pages');
        }),
      );
    } else {
      const labelMap: Record<string, string> = {
        pages: 'Pages',
        ui: 'UI Modules',
        marketplace: 'Marketplace & Plugins',
        mcp: 'MCP Connection',
        access: 'Access & Tokens',
      };
      const label = activeView.startsWith('ext:')
        ? getCustomNavItems().find((n) => `ext:${n.id}` === activeView)?.label || activeView
        : labelMap[activeView] || activeView;
      crumbsEl.innerHTML = `<span class="nt-crumb-current">${esc(label)}</span>`;
    }

    const uiModules: any[] = api.uiModules || [];
    const canSwitch = api.hasPermission('plugins.write') && uiModules.length > 1;
    const switcher = canSwitch
      ? `<select id="nt-ui-switcher" class="nt-ui-select" aria-label="Switch UI shell">${uiModules
          .filter((m) => m.enabled)
          .map(
            (m) =>
              `<option value="${esc(m.id)}" ${m.id === api.uiId || (!api.uiId && m.active) ? 'selected' : ''}>${esc(m.name)}</option>`,
          )
          .join('')}</select>`
      : '';

    const pageTools =
      activeView === 'pages' && activeItem
        ? `
          <button type="button" class="nt-icon-btn ${favs.has(activeItem.id) ? 'is-active' : ''}" id="nt-star-btn" title="Toggle favorite" aria-label="Toggle favorite">${favs.has(activeItem.id) ? '★' : '☆'}</button>
          <button type="button" class="nt-icon-btn nt-hide-mobile ${showProps ? 'is-active' : ''}" id="nt-props-btn" title="Properties">Props</button>
          <button type="button" class="nt-icon-btn nt-hide-mobile ${wideMode ? 'is-active' : ''}" id="nt-wide-btn" title="Toggle width">${wideMode ? 'Narrow' : 'Wide'}</button>
          <button type="button" class="nt-icon-btn nt-hide-mobile ${showToc ? 'is-active' : ''}" id="nt-toc-btn" title="Toggle outline">Outline</button>
          <button type="button" class="nt-icon-btn ${pageMode === 'edit' ? 'is-active' : ''}" id="nt-edit-btn">${pageMode === 'edit' ? 'View' : 'Edit'}</button>
          <button type="button" class="nt-icon-btn nt-hide-mobile ${pageMode === 'revisions' ? 'is-active' : ''}" id="nt-hist-btn">History</button>
        `
        : '';

    const nextTheme = api.theme === 'dark' ? '☀️' : '🌙';
    topRightEl.innerHTML = `${pageTools}${switcher}<button type="button" class="nt-icon-btn" id="nt-theme-btn" title="Toggle theme" aria-label="Toggle theme">${nextTheme}</button>${api.principal ? `<button type="button" class="nt-icon-btn nt-hide-mobile" id="nt-logout-btn" title="Sign out">Out</button>` : ''}`;

    topRightEl.querySelector('#nt-star-btn')?.addEventListener('click', () => {
      if (!activeItem) return;
      if (favs.has(activeItem.id)) favs.delete(activeItem.id);
      else favs.add(activeItem.id);
      saveFavs();
      renderFavorites();
      renderTopbar(activeItem);
    });
    topRightEl.querySelector('#nt-props-btn')?.addEventListener('click', () => {
      showProps = !showProps;
      void renderPagesView();
    });
    topRightEl.querySelector('#nt-wide-btn')?.addEventListener('click', () => {
      wideMode = !wideMode;
      try {
        localStorage.setItem('lc_notion_wide', wideMode ? '1' : '0');
      } catch {
        // ignore
      }
      mainEl.querySelector('.nt-doc-shell')?.classList.toggle('is-wide', wideMode);
      renderTopbar(activeItem);
    });
    topRightEl.querySelector('#nt-toc-btn')?.addEventListener('click', () => {
      showToc = !showToc;
      try {
        localStorage.setItem('lc_notion_toc', showToc ? '1' : '0');
      } catch {
        // ignore
      }
      void renderPagesView();
    });
    topRightEl.querySelector('#nt-edit-btn')?.addEventListener('click', () => {
      pageMode = pageMode === 'edit' ? 'view' : 'edit';
      void renderPagesView();
    });
    topRightEl.querySelector('#nt-hist-btn')?.addEventListener('click', () => {
      pageMode = pageMode === 'revisions' ? 'view' : 'revisions';
      void renderPagesView();
    });
    topRightEl.querySelector('#nt-ui-switcher')?.addEventListener('change', async (ev) => {
      const targetId = (ev.target as HTMLSelectElement).value;
      if (!targetId || targetId === api.uiId) return;
      try {
        await api.previewUi(targetId, 15);
      } catch (err: any) {
        api.toast(err.message, true);
        renderTopbar(activeItem);
      }
    });
    topRightEl.querySelector('#nt-theme-btn')?.addEventListener('click', () => {
      api.toggleTheme();
      renderTopbar(activeItem);
    });
    topRightEl.querySelector('#nt-logout-btn')?.addEventListener('click', () => void api.logout());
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
      renderFavorites();
      renderTree();
      renderFootNav();
    } catch (err: any) {
      treeEl.innerHTML = `<div class="lc-error">${esc(err.message)}</div>`;
    }
  };

  // --- Pages View ---
  const renderPagesView = async () => {
    if (!selectedId) {
      renderTopbar(null);
      mainEl.innerHTML = `<div class="nt-view"><div class="lc-empty"><h2>No pages yet</h2><p class="lc-muted">Create your first page to start building your workspace.</p><button type="button" class="lc-btn lc-btn-primary" id="nt-empty-new">New page</button></div></div>`;
      mainEl.querySelector('#nt-empty-new')?.addEventListener('click', () => openNewDialog('general', ''));
      return;
    }

    const data = await api.fetchJson(`/api/content/${encodeURIComponent(selectedId)}`);
    const item = data.item;
    const links: any[] = data.links || [];
    const idxMatch = items.findIndex((i) => i.id === item.id);
    if (idxMatch >= 0) items[idxMatch] = item;
    else items.push(item);

    renderTopbar(item);
    renderFavorites();
    renderTree();

    const coverStyle = sanitizeCoverStyle(item.metadata?.cover);
    const parentItem = getById(item.metadata?.parentId);
    const tags: string[] = Array.isArray(item.metadata?.tags) ? item.metadata.tags.map(String) : [];
    const children = items
      .filter((i) => i.id !== item.id && String(i.metadata?.parentId || '') === item.id)
      .sort((a, b) => getOrder(a) - getOrder(b) || a.title.localeCompare(b.title));

    const propsHtml = showProps
      ? `<div class="nt-props">
          <div class="nt-prop-row"><span class="nt-prop-key">Space</span><span class="nt-prop-val"><span class="nt-pill">${esc(item.space)}</span></span></div>
          <div class="nt-prop-row"><span class="nt-prop-key">Slug</span><span class="nt-prop-val lc-mono">${esc(item.slug)}</span></div>
          <div class="nt-prop-row"><span class="nt-prop-key">Format</span><span class="nt-prop-val"><span class="nt-pill">${esc(item.mediaType)}</span></span></div>
          <div class="nt-prop-row"><span class="nt-prop-key">Version</span><span class="nt-prop-val">v${item.version}</span></div>
          <div class="nt-prop-row"><span class="nt-prop-key">Updated</span><span class="nt-prop-val">${esc(new Date(item.updatedAt).toLocaleString())}</span></div>
          ${item.updatedBy ? `<div class="nt-prop-row"><span class="nt-prop-key">Author</span><span class="nt-prop-val">${esc(item.updatedBy)}</span></div>` : ''}
          ${parentItem ? `<div class="nt-prop-row"><span class="nt-prop-key">Parent</span><span class="nt-prop-val"><button type="button" class="nt-crumb-btn" style="padding:0" data-jump="${esc(parentItem.id)}">${esc(getIcon(parentItem))} ${esc(parentItem.title)}</button></span></div>` : ''}
          ${tags.length ? `<div class="nt-prop-row"><span class="nt-prop-key">Tags</span><span class="nt-prop-val">${tags.map((t) => `<span class="nt-pill">${esc(t)}</span>`).join('')}</span></div>` : ''}
          <div class="nt-prop-row"><span class="nt-prop-key">Actions</span><span class="nt-prop-val"><button type="button" class="lc-btn lc-btn-sm lc-btn-danger" id="nt-del-btn">Delete page</button></span></div>
        </div>`
      : '';

    const coverHtml = coverStyle ? `<div class="nt-cover" style="${coverStyle}" role="presentation"></div>` : '';

    if (pageMode === 'view') {
      mainEl.innerHTML = `
        ${coverHtml}
        <div class="nt-doc-shell ${wideMode ? 'is-wide' : ''}" id="nt-doc-shell">
          <div class="nt-doc-col">
            <div class="nt-doc-icon-wrap" aria-hidden="true">${esc(getIcon(item))}</div>
            <h1 class="nt-doc-title">${esc(item.title)}</h1>
            ${propsHtml}
            <div id="nt-doc-body" class="nt-doc-body"></div>
            ${
              links.length > 0
                ? `<div class="nt-subpages"><div class="nt-subpages-head">Linked pages</div><div class="nt-subgrid">${links
                    .map((l) => {
                      const tid = l.source_id === item.id ? l.target_id : l.source_id;
                      const ttitle = l.source_id === item.id ? l.target_title : l.source_title;
                      return `<button type="button" class="nt-subcard" data-jump="${esc(tid)}"><strong>${esc(ttitle)}</strong><span class="lc-muted">${esc(l.relation_type)}</span></button>`;
                    })
                    .join('')}</div></div>`
                : ''
            }
            <div class="nt-subpages">
              <div class="nt-subpages-head">${children.length > 0 ? `Subpages (${children.length})` : 'Subpages'}</div>
              <div class="nt-subgrid">
                ${children
                  .map(
                    (c) => `<button type="button" class="nt-subcard" data-jump="${esc(c.id)}">
                      <div style="display:flex;align-items:center;gap:7px"><span>${esc(getIcon(c))}</span><strong>${esc(c.title)}</strong></div>
                      <span class="nt-pill">${esc(c.mediaType)}</span>
                    </button>`,
                  )
                  .join('')}
                <button type="button" class="nt-subcard nt-subcard-add" id="nt-add-subpage">＋ Add subpage</button>
              </div>
            </div>
          </div>
          <aside class="nt-toc" id="nt-toc" hidden aria-label="On this page"></aside>
        </div>
      `;

      const docBody = mainEl.querySelector('#nt-doc-body') as HTMLElement;
      await api.renderContent(item.mediaType, item.bodyText || '', docBody, item);

      // Build floating TOC outline from rendered headings with id attributes
      if (showToc) {
        const headings = [...docBody.querySelectorAll('h1[id], h2[id], h3[id], h4[id]')] as HTMLElement[];
        if (headings.length >= 2) {
          const tocEl = mainEl.querySelector('#nt-toc') as HTMLElement;
          const docShell = mainEl.querySelector('#nt-doc-shell') as HTMLElement;
          tocEl.innerHTML = `<div class="nt-toc-title">On this page</div>${headings
            .map((h) => {
              const lvl = h.tagName.slice(1);
              return `<button type="button" class="nt-toc-item" data-lvl="${lvl}" data-scroll="${esc(h.id)}">${esc(h.textContent?.trim() || '')}</button>`;
            })
            .join('')}`;
          tocEl.hidden = false;
          docShell.classList.add('has-toc');
          tocEl.querySelectorAll('[data-scroll]').forEach((b) =>
            b.addEventListener('click', () => {
              const target = document.getElementById(b.getAttribute('data-scroll')!);
              target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }),
          );
        }
      }

      mainEl.querySelector('#nt-add-subpage')?.addEventListener('click', () => openNewDialog(item.space, item.id));
    } else if (pageMode === 'edit') {
      const forbiddenParents = getDescendantIds(item.id);
      const parentOptions = items
        .filter((i) => !forbiddenParents.has(i.id))
        .sort((a, b) => a.space.localeCompare(b.space) || a.title.localeCompare(b.title));
      const curCover = String(item.metadata?.cover || '');
      const coverPresetVal = curCover in COVER_PRESETS ? curCover : '';
      const coverUrlVal = !(curCover in COVER_PRESETS) ? curCover : '';

      mainEl.innerHTML = `
        <div class="nt-view">
          <div class="nt-view-head">
            <h1>Edit page</h1>
            <div class="lc-btn-group">
              <button type="button" class="lc-btn" id="nt-ed-cancel">Cancel</button>
              <button type="button" class="lc-btn lc-btn-danger" id="nt-del-btn">Delete</button>
            </div>
          </div>
          <form id="nt-edit-form" class="lc-form">
            <div class="lc-form-row">
              <label class="lc-field"><span>Icon (emoji)</span><input name="icon" class="lc-input" value="${esc(item.metadata?.icon || '')}" placeholder="📄" /></label>
              <label class="lc-field"><span>Title</span><input name="title" class="lc-input" value="${esc(item.title)}" required /></label>
            </div>
            <div class="lc-form-row">
              <label class="lc-field"><span>Parent page</span>
                <select name="parentId" class="lc-input">
                  <option value="">(Top level)</option>
                  ${parentOptions
                    .map(
                      (p) =>
                        `<option value="${esc(p.id)}" ${item.metadata?.parentId === p.id ? 'selected' : ''}>${esc(p.space)} / ${esc(p.title)}</option>`,
                    )
                    .join('')}
                </select>
              </label>
              <label class="lc-field"><span>Format (mediaType)</span><input name="mediaType" class="lc-input" value="${esc(item.mediaType)}" list="nt-mt-list" required /></label>
            </div>
            <div class="lc-form-row">
              <label class="lc-field"><span>Cover preset</span>
                <select name="coverPreset" class="lc-input">
                  <option value="">None / Custom URL</option>
                  ${Object.keys(COVER_PRESETS)
                    .map((k) => `<option value="${k}" ${coverPresetVal === k ? 'selected' : ''}>${k}</option>`)
                    .join('')}
                </select>
              </label>
              <label class="lc-field"><span>Custom cover URL (https:// or /assets/)</span><input name="coverUrl" class="lc-input" value="${esc(coverUrlVal)}" placeholder="https://..." /></label>
            </div>
            <div class="lc-form-row">
              <label class="lc-field"><span>Order</span><input name="order" type="number" class="lc-input" value="${esc(item.metadata?.order ?? '')}" placeholder="e.g. 10" /></label>
              <label class="lc-field"><span>Tags (comma-separated)</span><input name="tags" class="lc-input" value="${esc(tags.join(', '))}" placeholder="docs, guide" /></label>
            </div>
            <label class="lc-field"><span>Body</span><textarea name="bodyText" class="lc-textarea lc-mono" rows="20">${esc(item.bodyText || '')}</textarea></label>
            <label class="lc-field"><span>Revision note</span><input name="note" class="lc-input" placeholder="Describe what changed" /></label>
            <div class="lc-btn-group">
              <button type="submit" class="lc-btn lc-btn-primary">Save changes</button>
            </div>
          </form>
        </div>
      `;

      mainEl.querySelector('#nt-ed-cancel')?.addEventListener('click', () => {
        pageMode = 'view';
        void renderPagesView();
      });
      mainEl.querySelector('#nt-edit-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target as HTMLFormElement);
        const nextMeta: Record<string, unknown> = { ...(item.metadata || {}) };
        const iconVal = String(fd.get('icon') || '').trim();
        if (iconVal) nextMeta.icon = iconVal;
        else delete nextMeta.icon;
        const parentVal = String(fd.get('parentId') || '').trim();
        if (parentVal) nextMeta.parentId = parentVal;
        else delete nextMeta.parentId;
        const coverVal = String(fd.get('coverPreset') || '').trim() || String(fd.get('coverUrl') || '').trim();
        if (coverVal) nextMeta.cover = coverVal;
        else delete nextMeta.cover;
        const orderStr = String(fd.get('order') || '').trim();
        if (orderStr !== '' && Number.isFinite(Number(orderStr))) nextMeta.order = Number(orderStr);
        else delete nextMeta.order;
        const tagList = String(fd.get('tags') || '').split(',').map((t) => t.trim()).filter(Boolean);
        if (tagList.length) nextMeta.tags = tagList;
        else delete nextMeta.tags;

        try {
          await api.fetchJson(`/api/content/${encodeURIComponent(item.id)}`, {
            method: 'PUT',
            body: JSON.stringify({
              title: fd.get('title'),
              mediaType: fd.get('mediaType'),
              bodyText: fd.get('bodyText'),
              metadata: nextMeta,
              note: fd.get('note') || undefined,
              expectedVersion: item.version,
            }),
          });
          api.toast('Saved changes');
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
      mainEl.innerHTML = `
        <div class="nt-view">
          <div class="nt-view-head">
            <div><h1>Revision history</h1><p class="lc-muted">${esc(item.title)}</p></div>
            <button type="button" class="lc-btn" id="nt-hist-back">Back to page</button>
          </div>
          <div class="lc-stack">
            ${revs
              .map(
                (r, idx) => `<div class="lc-panel">
                  <div class="lc-kv-row">
                    <strong>v${r.version} · ${esc(r.title)}</strong>
                    <div class="lc-btn-group">
                      <span class="lc-muted">${esc(r.author || 'unknown')} · ${esc(new Date(r.createdAt).toLocaleString())}</span>
                      ${idx > 0 ? `<button type="button" class="lc-btn lc-btn-sm" data-restore="${esc(idx)}">Restore</button>` : '<span class="nt-pill">Current</span>'}
                    </div>
                  </div>
                  <div class="lc-muted" style="margin-bottom:8px">${esc(r.note || '')} · ${esc(r.mediaType)}</div>
                  <pre class="lc-pre">${esc((r.bodyText || '').slice(0, 600))}</pre>
                </div>`,
              )
              .join('')}
          </div>
        </div>
      `;
      mainEl.querySelector('#nt-hist-back')?.addEventListener('click', () => {
        pageMode = 'view';
        void renderPagesView();
      });
      mainEl.querySelectorAll('[data-restore]').forEach((btn) =>
        btn.addEventListener('click', async () => {
          const rev = revs[Number(btn.getAttribute('data-restore'))];
          if (!rev || !confirm(`Restore version v${rev.version}?`)) return;
          try {
            await api.fetchJson(`/api/content/${encodeURIComponent(item.id)}`, {
              method: 'PUT',
              body: JSON.stringify({
                title: rev.title,
                mediaType: rev.mediaType,
                bodyText: rev.bodyText,
                metadata: rev.metadata ?? item.metadata,
                note: `Restored from v${rev.version}`,
                expectedVersion: item.version,
              }),
            });
            api.toast(`Restored v${rev.version}`);
            pageMode = 'view';
            await loadContentIndex();
            await renderPagesView();
          } catch (err: any) {
            api.toast(err.message, true);
          }
        }),
      );
    }

    mainEl.querySelectorAll('[data-jump]').forEach((b) =>
      b.addEventListener('click', () => {
        selectedId = b.getAttribute('data-jump');
        pageMode = 'view';
        void renderPagesView();
      }),
    );
    mainEl.querySelector('#nt-del-btn')?.addEventListener('click', async () => {
      if (!confirm(`Delete "${item.title}"?`)) return;
      try {
        await api.fetchJson(`/api/content/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
        favs.delete(item.id);
        saveFavs();
        api.toast('Deleted page');
        selectedId = null;
        await loadContentIndex();
        await renderPagesView();
      } catch (err: any) {
        api.toast(err.message, true);
      }
    });
  };

  // --- UI Modules Gallery ---
  const renderWireframe = (id: string) => {
    if (id === 'ui-puml-plain') {
      return `<div class="nt-wire nt-wire-puml"><div class="nt-wire-side"><div class="nt-wire-bar"></div><div class="nt-wire-line"></div><div class="nt-wire-line"></div></div><div class="nt-wire-main"><div class="nt-wire-bar" style="width:55%"></div><div class="nt-wire-line"></div><div class="nt-wire-line" style="width:75%"></div></div></div>`;
    }
    if (id === 'ui-notion') {
      return `<div class="nt-wire nt-wire-notion"><div class="nt-wire-side"><div class="nt-wire-bar"></div><div class="nt-wire-line"></div><div class="nt-wire-line" style="width:70%"></div></div><div class="nt-wire-main"><div class="nt-wire-cover"></div><div class="nt-wire-bar" style="width:60%"></div><div class="nt-wire-line"></div></div></div>`;
    }
    return `<div class="nt-wire nt-wire-classic"><div class="nt-wire-side"><div class="nt-wire-bar" style="background:#4b5568"></div><div class="nt-wire-line" style="background:#4b5568"></div></div><div class="nt-wire-main"><div class="nt-wire-accent"></div><div class="nt-wire-line" style="background:#cbd2dc"></div><div class="nt-wire-line" style="background:#cbd2dc;width:80%"></div></div></div>`;
  };

  const renderUiModulesView = async () => {
    renderTopbar(null);
    const data = await api.fetchJson('/api/kernel/ui');
    const modules: any[] = data.modules || [];
    const trial = data.trial;
    const canWrite = api.hasPermission('plugins.write');

    mainEl.innerHTML = `
      <div class="nt-view">
        <div class="nt-view-head">
          <div>
            <h1>UI Modules</h1>
            <p class="lc-muted">Switch the entire workspace shell live. Previews auto-revert after 15 seconds unless confirmed.</p>
          </div>
          ${
            trial && canWrite
              ? `<div class="lc-btn-group">
                  <button type="button" class="lc-btn lc-btn-primary" id="nt-ui-keep">Keep UI</button>
                  <button type="button" class="lc-btn" id="nt-ui-revert">Revert</button>
                </div>`
              : ''
          }
        </div>
        <div class="nt-ui-grid">
          ${modules
            .map((m) => {
              const isPreview = trial && trial.activePluginId === m.id;
              return `<div class="nt-ui-card ${m.active ? 'is-active' : ''}">
                ${renderWireframe(m.id)}
                <div class="nt-ui-card-body">
                  <div class="lc-kv-row">
                    <strong>${esc(m.name)}</strong>
                    <span class="nt-pill">${isPreview ? 'Preview' : m.active ? 'Active' : 'Available'}</span>
                  </div>
                  <div class="lc-muted">${esc(m.description || '')}</div>
                  <div style="margin-top:auto;padding-top:8px">
                    ${
                      canWrite && m.enabled && !m.active
                        ? `<button type="button" class="lc-btn lc-btn-primary" data-try-ui="${esc(m.id)}">Try for 15s</button>`
                        : m.active && !isPreview
                          ? `<span class="lc-muted">Current workspace UI</span>`
                          : ''
                    }
                  </div>
                </div>
              </div>`;
            })
            .join('')}
        </div>
      </div>
    `;
    mainEl.querySelector('#nt-ui-keep')?.addEventListener('click', async () => {
      await api.confirmUi();
      await renderUiModulesView();
    });
    mainEl.querySelector('#nt-ui-revert')?.addEventListener('click', async () => {
      await api.revertUi('manual');
    });
    mainEl.querySelectorAll('[data-try-ui]').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          await api.previewUi(b.getAttribute('data-try-ui')!, 15);
        } catch (err: any) {
          api.toast(err.message, true);
        }
      }),
    );
  };

  // --- Marketplace (5 tabs + editor dialog) ---
  const renderMarketplaceView = async () => {
    renderTopbar(null);
    let tab: 'installed' | 'marketplace' | 'capabilities' | 'graph' | 'logs' = 'installed';
    mainEl.innerHTML = `
      <div class="nt-view">
        <div class="nt-view-head">
          <div><h1>Marketplace & Plugins</h1><p class="lc-muted">Install, compose, swap, or edit live plugins.</p></div>
          <div class="lc-btn-group">
            <button type="button" class="lc-btn lc-btn-primary" id="nt-mp-create">Create plugin</button>
            <button type="button" class="lc-btn" id="nt-mp-url">Install from URL</button>
          </div>
        </div>
        <div class="lc-tabs" role="tablist">
          ${(['installed', 'marketplace', 'capabilities', 'graph', 'logs'] as const)
            .map((t) => `<button type="button" role="tab" class="lc-tab ${t === tab ? 'is-active' : ''}" data-tab="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`)
            .join('')}
        </div>
        <div id="nt-mp-body" class="lc-loading">Loading...</div>
      </div>
      <dialog id="nt-mp-dialog" class="lc-dialog lc-dialog-wide" closedby="any" aria-labelledby="nt-mp-ed-title">
        <form id="nt-mp-form" method="dialog" class="lc-form">
          <div class="lc-dialog-header"><h2 id="nt-mp-ed-title">Plugin editor</h2><button type="button" class="lc-btn lc-btn-sm" id="nt-mp-close">Close</button></div>
          <label class="lc-field"><span>Manifest (JSON)</span><textarea name="manifest" class="lc-textarea lc-mono" rows="8" required></textarea></label>
          <label class="lc-field"><span>Server (server.ts)</span><textarea name="server" class="lc-textarea lc-mono" rows="7"></textarea></label>
          <label class="lc-field"><span>Client (client.ts)</span><textarea name="client" class="lc-textarea lc-mono" rows="7"></textarea></label>
          <div id="nt-mp-err" class="lc-error" hidden></div>
          <div class="lc-dialog-actions">
            <button type="button" class="lc-btn" id="nt-mp-cancel">Cancel</button>
            <button type="submit" class="lc-btn lc-btn-primary">Save & reload</button>
          </div>
        </form>
      </dialog>
    `;
    const body = mainEl.querySelector('#nt-mp-body') as HTMLElement;
    const dialog = mainEl.querySelector('#nt-mp-dialog') as HTMLDialogElement;
    const form = mainEl.querySelector('#nt-mp-form') as HTMLFormElement;
    const edTitle = mainEl.querySelector('#nt-mp-ed-title') as HTMLElement;
    const edErr = mainEl.querySelector('#nt-mp-err') as HTMLElement;
    api.setupDialogLightDismiss(dialog);
    let editingId: string | null = null;

    const openEditor = async (pluginId: string | null) => {
      editingId = pluginId;
      edErr.hidden = true;
      if (!pluginId) {
        edTitle.textContent = 'Create custom plugin';
        (form.elements.namedItem('manifest') as HTMLTextAreaElement).value = JSON.stringify(
          { id: 'custom-hello', name: 'Hello Plugin', version: '1.0.0', description: 'Custom plugin', category: 'custom', provides: [], requires: [], optionalRequires: [], server: 'server.ts' },
          null,
          2,
        );
        (form.elements.namedItem('server') as HTMLTextAreaElement).value = `export function apply(_ctx, host) {\n  host.route('GET', '/p/custom-hello/ping', (c) => c.json({ ok: true }));\n}\n`;
        (form.elements.namedItem('client') as HTMLTextAreaElement).value = '';
      } else {
        const data = await api.fetchJson(`/api/kernel/plugins/${encodeURIComponent(pluginId)}`);
        edTitle.textContent = `Edit plugin: ${pluginId}`;
        (form.elements.namedItem('manifest') as HTMLTextAreaElement).value = JSON.stringify(data.files.manifest, null, 2);
        (form.elements.namedItem('server') as HTMLTextAreaElement).value = data.files.server || '';
        (form.elements.namedItem('client') as HTMLTextAreaElement).value = data.files.client || '';
      }
      dialog.showModal();
    };

    const loadTab = async () => {
      mainEl.querySelectorAll('.lc-tab').forEach((t) => {
        const active = t.getAttribute('data-tab') === tab;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      if (tab === 'installed') {
        const data = await api.fetchJson('/api/kernel/plugins');
        const plugins: any[] = data.plugins || [];
        body.innerHTML = `<div class="lc-table-panel"><div class="lc-table-wrap"><table class="lc-table lc-table-responsive">
          <thead><tr><th>Plugin</th><th>Category</th><th>Status</th><th>Provides</th><th>Actions</th></tr></thead>
          <tbody>${plugins
            .map(
              (p) => `<tr>
                <td data-label="Plugin"><div class="lc-strong">${esc(p.manifest.name)} <span class="lc-muted">v${esc(p.manifest.version)}</span></div><div class="lc-muted">${esc(p.id)} · rev ${p.revision}</div>${p.error ? `<div class="lc-error-inline">${esc(p.error)}</div>` : ''}</td>
                <td data-label="Category"><span class="nt-pill">${esc(p.manifest.category)}</span></td>
                <td data-label="Status"><span class="lc-status lc-status-${esc(p.status)}">${esc(p.status)}</span></td>
                <td data-label="Provides">${(p.manifest.provides || []).map((c: any) => `<code class="lc-code-inline">${esc(c.capability)}</code>`).join(' ') || '-'}</td>
                <td data-label="Actions"><div class="lc-actions-group">
                  <button type="button" class="lc-btn lc-btn-sm" data-act="edit" data-id="${esc(p.id)}">Edit</button>
                  <button type="button" class="lc-btn lc-btn-sm" data-act="reload" data-id="${esc(p.id)}">Reload</button>
                  <button type="button" class="lc-btn lc-btn-sm" data-act="${p.enabled ? 'disable' : 'enable'}" data-id="${esc(p.id)}">${p.enabled ? 'Disable' : 'Enable'}</button>
                  ${!p.manifest.system ? `<button type="button" class="lc-btn lc-btn-sm lc-btn-danger" data-act="delete" data-id="${esc(p.id)}">Delete</button>` : ''}
                </div></td>
              </tr>`,
            )
            .join('')}</tbody>
        </table></div></div>`;
        body.querySelectorAll('[data-act]').forEach((btn) =>
          btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-id')!;
            const act = btn.getAttribute('data-act')!;
            try {
              if (act === 'edit') return void (await openEditor(id));
              if (act === 'delete') {
                if (!confirm(`Delete plugin "${id}"?`)) return;
                await api.fetchJson(`/api/kernel/plugins/${encodeURIComponent(id)}`, { method: 'DELETE' });
              } else {
                await api.fetchJson(`/api/kernel/plugins/${encodeURIComponent(id)}/${act}`, { method: 'POST' });
              }
              api.toast(`${act}d ${id}`);
              await api.reloadShellPlugins();
              await loadTab();
            } catch (err: any) {
              api.toast(err.message, true);
            }
          }),
        );
      } else if (tab === 'marketplace') {
        const data = await api.fetchJson('/api/kernel/marketplace');
        body.innerHTML = `<div class="lc-grid">${(data.items || [])
          .map(
            (m: any) => `<div class="lc-panel">
              <div class="lc-card-head"><h3>${esc(m.name)} <span class="lc-muted">v${esc(m.version)}</span></h3><span class="nt-pill">${esc(m.category)}</span></div>
              <p class="lc-muted">${esc(m.description)}</p>
              <div class="lc-card-foot"><button type="button" class="lc-btn ${m.installed ? '' : 'lc-btn-primary'}" data-install="${esc(m.id)}">${m.installed ? (m.enabled ? 'Installed & active' : 'Enable') : 'Install plugin'}</button></div>
            </div>`,
          )
          .join('')}</div>`;
        body.querySelectorAll('[data-install]').forEach((btn) =>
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
          }),
        );
      } else if (tab === 'capabilities') {
        const data = await api.fetchJson('/api/kernel/capabilities');
        body.innerHTML = `<div class="lc-table-panel"><div class="lc-table-wrap"><table class="lc-table lc-table-responsive">
          <thead><tr><th>Capability</th><th>Active provider</th><th>Switch provider</th><th>Consumers</th></tr></thead>
          <tbody>${(data.capabilities || [])
            .map(
              (cap: any) => `<tr>
                <td><code class="lc-code-inline">${esc(cap.capability)}</code></td>
                <td>${cap.activeProvider ? `${esc(cap.activeProvider)} v${esc(cap.activeVersion)}` : 'unmet'}</td>
                <td><select class="lc-input lc-select-sm" data-bind="${esc(cap.capability)}"><option value="">Auto</option>${cap.providers
                  .map((p: any) => `<option value="${esc(p.pluginId)}" ${data.bindings[cap.capability] === p.pluginId ? 'selected' : ''}>${esc(p.pluginId)} v${esc(p.version)}</option>`)
                  .join('')}</select></td>
                <td>${(cap.consumers || []).map((c: string) => `<code class="lc-code-inline">${esc(c)}</code>`).join(' ') || '-'}</td>
              </tr>`,
            )
            .join('')}</tbody>
        </table></div></div>`;
        body.querySelectorAll('[data-bind]').forEach((sel) =>
          sel.addEventListener('change', async () => {
            const capability = sel.getAttribute('data-bind')!;
            const pluginId = (sel as HTMLSelectElement).value || null;
            try {
              await api.fetchJson('/api/kernel/bindings', { method: 'POST', body: JSON.stringify({ capability, pluginId }) });
              await api.reloadShellPlugins();
              await loadTab();
            } catch (err: any) {
              api.toast(err.message, true);
            }
          }),
        );
      } else if (tab === 'graph') {
        const g = await api.fetchJson('/api/kernel/graph');
        const layers: Record<string, any[]> = {};
        for (const n of g.nodes || []) (layers[n.category] ??= []).push(n);
        body.innerHTML = `<div class="lc-panel"><h2>Capability layers</h2>${Object.entries(layers)
          .map(([cat, list]) => `<div class="lc-graph-row"><div class="lc-graph-cat">${esc(cat)}</div><div class="lc-graph-nodes">${list.map((n) => `<div class="lc-graph-node lc-status-${esc(n.status)}"><strong>${esc(n.name)}</strong><div class="lc-muted">${esc(n.id)}</div></div>`).join('')}</div></div>`)
          .join('')}</div>
          <div class="lc-panel"><h2>Dependency edges (${(g.edges || []).length})</h2><div class="lc-table-wrap"><table class="lc-table"><thead><tr><th>From</th><th>To</th><th>Capability</th><th>Range</th></tr></thead><tbody>${(g.edges || []).map((e: any) => `<tr><td>${esc(e.from)}</td><td>${esc(e.to)}</td><td><code class="lc-code-inline">${esc(e.capability)}</code></td><td>${esc(e.range)}</td></tr>`).join('')}</tbody></table></div></div>`;
      } else {
        const data = await api.fetchJson('/api/kernel/logs?limit=150');
        const logs: any[] = (data.logs || []).slice().reverse();
        body.innerHTML = `<div class="lc-panel"><pre class="lc-pre">${esc(logs.map((l) => `[${l.ts}] [${l.level.toUpperCase()}] [${l.pluginId}] ${l.message}`).join('\n'))}</pre></div>`;
      }
    };

    mainEl.querySelectorAll('.lc-tab').forEach((b) => b.addEventListener('click', () => { tab = b.getAttribute('data-tab') as any; void loadTab(); }));
    mainEl.querySelector('#nt-mp-create')?.addEventListener('click', () => void openEditor(null));
    mainEl.querySelector('#nt-mp-url')?.addEventListener('click', async () => {
      const url = prompt('Enter plugin bundle JSON URL (http/https):');
      if (!url) return;
      try {
        await api.fetchJson('/api/kernel/marketplace/install', { method: 'POST', body: JSON.stringify({ url }) });
        await api.reloadShellPlugins();
        await loadTab();
      } catch (err: any) {
        api.toast(err.message, true);
      }
    });
    mainEl.querySelector('#nt-mp-close')?.addEventListener('click', () => dialog.close());
    mainEl.querySelector('#nt-mp-cancel')?.addEventListener('click', () => dialog.close());
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      edErr.hidden = true;
      try {
        const manifest = JSON.parse((form.elements.namedItem('manifest') as HTMLTextAreaElement).value);
        const server = (form.elements.namedItem('server') as HTMLTextAreaElement).value;
        const client = (form.elements.namedItem('client') as HTMLTextAreaElement).value;
        const payload = { manifest, server: server.trim() ? server : undefined, client: client.trim() ? client : undefined };
        if (editingId) await api.fetchJson(`/api/kernel/plugins/${encodeURIComponent(editingId)}`, { method: 'PUT', body: JSON.stringify(payload) });
        else await api.fetchJson('/api/kernel/plugins', { method: 'POST', body: JSON.stringify(payload) });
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
    renderTopbar(null);
    const info = await api.fetchJson('/api/mcp/info');
    const snippet = JSON.stringify({ mcpServers: { librecollab: { url: info.endpoint, headers: { Authorization: 'Bearer YOUR_TOKEN_HERE' } } } }, null, 2);
    mainEl.innerHTML = `<div class="nt-view">
      <div class="nt-view-head"><div><h1>MCP Connection</h1><p class="lc-muted">Connect AI agents over Streamable HTTP.</p></div></div>
      <div class="lc-panel">
        <div class="lc-kv-row"><span class="lc-kv-key">Endpoint</span><code class="lc-code-inline">${esc(info.endpoint)}</code></div>
        <div class="lc-kv-row"><span class="lc-kv-key">Transport</span><span>${esc(info.transport)}</span></div>
        <div class="lc-kv-row"><span class="lc-kv-key">Auth header</span><code class="lc-code-inline">${esc(info.auth)}</code></div>
      </div>
      <div class="lc-panel"><h2>Client config</h2><pre class="lc-pre">${esc(snippet)}</pre><button type="button" class="lc-btn" id="nt-mcp-copy">Copy config</button></div>
      <div class="lc-panel"><h2>Tools (${(info.tools || []).length})</h2><div class="lc-table-wrap"><table class="lc-table"><thead><tr><th>Tool</th><th>Plugin</th><th>Permission</th><th>Description</th></tr></thead><tbody>${(info.tools || []).map((t: any) => `<tr><td><code class="lc-code-inline">${esc(t.name)}</code></td><td>${esc(t.pluginId)}</td><td><span class="nt-pill">${esc(t.permission)}</span></td><td>${esc(t.description)}</td></tr>`).join('')}</tbody></table></div></div>
    </div>`;
    mainEl.querySelector('#nt-mcp-copy')?.addEventListener('click', async () => {
      await navigator.clipboard.writeText(snippet);
      api.toast('Copied MCP config');
    });
  };

  const renderAccessView = async () => {
    renderTopbar(null);
    const canUsers = api.hasPermission('users.manage');
    const canRoles = api.hasPermission('roles.manage');
    const [tokData, userData, roleData] = await Promise.all([
      api.fetchJson('/api/tokens'),
      canUsers ? api.fetchJson('/api/users').catch(() => ({ users: [] })) : Promise.resolve({ users: [] }),
      canRoles ? api.fetchJson('/api/roles').catch(() => ({ roles: [], assignments: {} })) : Promise.resolve({ roles: [], assignments: {} }),
    ]);
    mainEl.innerHTML = `<div class="nt-view">
      <div class="nt-view-head"><div><h1>Access & Tokens</h1><p class="lc-muted">API tokens, users, and RBAC roles.</p></div></div>
      <div class="lc-panel"><h2>API & MCP tokens</h2>
        <form id="nt-tok-form" class="lc-inline-form"><input name="name" class="lc-input" placeholder="Token label" required /><input name="scopes" class="lc-input" value="*" /><button type="submit" class="lc-btn lc-btn-primary">Create token</button></form>
        <div id="nt-tok-reveal" class="lc-callout" hidden></div>
        <div class="lc-table-wrap"><table class="lc-table"><thead><tr><th>Label</th><th>Prefix</th><th>User</th><th>Scopes</th><th></th></tr></thead><tbody>${(tokData.tokens || []).map((t: any) => `<tr><td>${esc(t.name)}</td><td><code class="lc-code-inline">${esc(t.prefix)}...</code></td><td>${esc(t.email)}</td><td>${(t.scopes || []).map((s: string) => `<span class="nt-pill">${esc(s)}</span>`).join(' ')}</td><td><button type="button" class="lc-btn lc-btn-sm lc-btn-danger" data-del-tok="${esc(t.id)}">Revoke</button></td></tr>`).join('')}</tbody></table></div>
      </div>
      ${canUsers ? `<div class="lc-panel"><h2>Users</h2><form id="nt-user-form" class="lc-inline-form"><input name="name" class="lc-input" placeholder="Name" required /><input name="email" type="email" class="lc-input" placeholder="user@example.com" required /><input name="password" type="password" minlength="8" class="lc-input" placeholder="Password (8+)" required /><button type="submit" class="lc-btn lc-btn-primary">Add user</button></form><div class="lc-table-wrap"><table class="lc-table"><thead><tr><th>Name</th><th>Email</th><th>Roles</th><th></th></tr></thead><tbody>${(userData.users || []).map((u: any) => { const assigned: string[] = roleData.assignments?.[u.id] || (u.isOwner ? ['owner'] : ['editor']); return `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${canRoles && !u.isOwner ? `<input class="lc-input lc-input-sm" data-role-user="${esc(u.id)}" value="${esc(assigned.join(', '))}" />` : esc(assigned.join(', '))}</td><td>${!u.isOwner ? `<button type="button" class="lc-btn lc-btn-sm lc-btn-danger" data-del-user="${esc(u.id)}">Delete</button>` : 'owner'}</td></tr>`; }).join('')}</tbody></table></div></div>` : ''}
      ${canRoles ? `<div class="lc-panel"><h2>RBAC Roles</h2><form id="nt-role-form" class="lc-inline-form"><input name="id" class="lc-input" placeholder="role-id" required /><input name="name" class="lc-input" placeholder="Name" required /><input name="permissions" class="lc-input" placeholder="content.read, content.write" required /><button type="submit" class="lc-btn lc-btn-primary">Save role</button></form><div class="lc-table-wrap"><table class="lc-table"><thead><tr><th>Role</th><th>Permissions</th><th></th></tr></thead><tbody>${(roleData.roles || []).map((r: any) => `<tr><td><strong>${esc(r.name)}</strong> <span class="lc-muted">${esc(r.id)}</span></td><td>${(r.permissions || []).map((p: string) => `<code class="lc-code-inline">${esc(p)}</code>`).join(' ')}</td><td>${!r.system ? `<button type="button" class="lc-btn lc-btn-sm lc-btn-danger" data-del-role="${esc(r.id)}">Delete</button>` : 'system'}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
    </div>`;
    mainEl.querySelector('#nt-tok-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target as HTMLFormElement);
      const scopes = String(fd.get('scopes') || '*').split(',').map((s) => s.trim()).filter(Boolean);
      const res = await api.fetchJson('/api/tokens', { method: 'POST', body: JSON.stringify({ name: fd.get('name'), scopes }) });
      await renderAccessView();
      const reveal = mainEl.querySelector('#nt-tok-reveal') as HTMLElement;
      reveal.hidden = false;
      reveal.innerHTML = `Copy once: <code class="lc-code-inline">${esc(res.token.token)}</code>`;
    });
    mainEl.querySelectorAll('[data-del-tok]').forEach((b) => b.addEventListener('click', async () => { await api.fetchJson(`/api/tokens/${encodeURIComponent(b.getAttribute('data-del-tok')!)}`, { method: 'DELETE' }); await renderAccessView(); }));
    mainEl.querySelector('#nt-user-form')?.addEventListener('submit', async (ev) => { ev.preventDefault(); const fd = new FormData(ev.target as HTMLFormElement); try { await api.fetchJson('/api/users', { method: 'POST', body: JSON.stringify({ name: fd.get('name'), email: fd.get('email'), password: fd.get('password') }) }); await renderAccessView(); } catch (err: any) { api.toast(err.message, true); } });
    mainEl.querySelectorAll('[data-del-user]').forEach((b) => b.addEventListener('click', async () => { await api.fetchJson(`/api/users/${encodeURIComponent(b.getAttribute('data-del-user')!)}`, { method: 'DELETE' }); await renderAccessView(); }));
    mainEl.querySelectorAll('[data-role-user]').forEach((inp) => inp.addEventListener('change', async () => { const uid = inp.getAttribute('data-role-user')!; const roles = (inp as HTMLInputElement).value.split(',').map((s) => s.trim()).filter(Boolean); await api.fetchJson(`/api/users/${encodeURIComponent(uid)}/roles`, { method: 'PUT', body: JSON.stringify({ roles }) }); api.toast('Updated roles'); }));
    mainEl.querySelector('#nt-role-form')?.addEventListener('submit', async (ev) => { ev.preventDefault(); const fd = new FormData(ev.target as HTMLFormElement); const permissions = String(fd.get('permissions') || '').split(',').map((s) => s.trim()).filter(Boolean); await api.fetchJson('/api/roles', { method: 'POST', body: JSON.stringify({ id: fd.get('id'), name: fd.get('name'), permissions }) }); await renderAccessView(); });
    mainEl.querySelectorAll('[data-del-role]').forEach((b) => b.addEventListener('click', async () => { await api.fetchJson(`/api/roles/${encodeURIComponent(b.getAttribute('data-del-role')!)}`, { method: 'DELETE' }); await renderAccessView(); }));
  };

  // --- Quick Find (Ctrl/Cmd+K) ---
  let qfMatches: any[] = [];
  let qfIndex = 0;

  const renderQuickFind = () => {
    const q = qfInput.value.trim().toLowerCase();
    qfMatches = (q
      ? items.filter(
          (it) =>
            String(it.title || '').toLowerCase().includes(q) ||
            String(it.space || '').toLowerCase().includes(q) ||
            String(it.slug || '').toLowerCase().includes(q) ||
            String(it.bodyText || '').toLowerCase().includes(q) ||
            String(it.mediaType || '').toLowerCase().includes(q),
        )
      : items
    ).slice(0, 20);
    if (qfIndex >= qfMatches.length) qfIndex = 0;
    qfList.innerHTML = qfMatches.length
      ? qfMatches
          .map(
            (it, idx) => `<button type="button" role="option" aria-selected="${idx === qfIndex}" class="nt-qf-row ${idx === qfIndex ? 'is-active' : ''}" data-qf-id="${esc(it.id)}">
              <span style="display:flex;align-items:center;gap:8px;min-width:0"><span>${esc(getIcon(it))}</span><strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(it.title)}</strong></span>
              <span class="lc-muted" style="white-space:nowrap;font-size:12px">${esc(it.space)}</span>
            </button>`,
          )
          .join('')
      : `<div class="lc-empty-sm" style="padding:18px;text-align:center">No matching pages</div>`;
    qfList.querySelectorAll('[data-qf-id]').forEach((b) =>
      b.addEventListener('click', () => {
        selectedId = b.getAttribute('data-qf-id');
        pageMode = 'view';
        qfDialog.close();
        void selectView('pages');
      }),
    );
  };

  const openQuickFind = () => {
    qfInput.value = '';
    qfIndex = 0;
    renderQuickFind();
    if (!qfDialog.open) qfDialog.showModal();
    qfInput.focus();
  };

  const openNewDialog = (space = 'general', parentId = '') => {
    newForm.reset();
    newSpaceEl.value = space;
    mtInput.value = 'text/markdown';
    const sorted = items.slice().sort((a, b) => a.space.localeCompare(b.space) || a.title.localeCompare(b.title));
    newParentEl.innerHTML = `<option value="">(Top level)</option>${sorted
      .map((i) => `<option value="${esc(i.id)}" ${i.id === parentId ? 'selected' : ''}>${esc(i.space)} / ${esc(i.title)}</option>`)
      .join('')}`;
    newDialog.showModal();
  };

  const selectView = async (view: ViewId) => {
    runExtCleanup();
    activeView = view;
    renderFootNav();
    renderFavorites();
    renderTree();
    try {
      if (view === 'pages') await renderPagesView();
      else if (view === 'ui') await renderUiModulesView();
      else if (view === 'marketplace') await renderMarketplaceView();
      else if (view === 'mcp') await renderMcpView();
      else if (view === 'access') await renderAccessView();
      else if (view.startsWith('ext:')) {
        const navItem = getCustomNavItems().find((n) => `ext:${n.id}` === view);
        if (navItem) {
          renderTopbar(null);
          mainEl.innerHTML = `<div class="nt-view" id="nt-ext-mount"></div>`;
          const cleanup = await navItem.render(mainEl.querySelector('#nt-ext-mount'));
          if (typeof cleanup === 'function') extCleanup = cleanup;
        }
      }
    } catch (err: any) {
      mainEl.innerHTML = `<div class="nt-view"><div class="lc-error">${esc(err?.message || String(err))}</div></div>`;
    }
  };

  // Wire events
  collapseBtn.addEventListener('click', () => {
    if (isMobile()) closeMobileDrawer(true);
    else {
      railCollapsed = true;
      try { localStorage.setItem('lc_notion_collapsed', '1'); } catch {}
      syncSidebarState();
    }
  });
  expandBtn.addEventListener('click', () => {
    lastTriggerBtn = expandBtn;
    if (isMobile()) {
      mobileOpen = !mobileOpen;
    } else {
      railCollapsed = false;
      try { localStorage.setItem('lc_notion_collapsed', '0'); } catch {}
    }
    syncSidebarState();
  });
  backdropEl.addEventListener('click', () => closeMobileDrawer(true));
  root.querySelector('#nt-qf-open')?.addEventListener('click', openQuickFind);
  root.querySelector('#nt-new-btn')?.addEventListener('click', () => openNewDialog('general', ''));
  root.querySelector('#nt-new-cancel')?.addEventListener('click', () => newDialog.close());
  mtInput.addEventListener('change', () => {
    const match = renderers.find((r) => r.mediaType === mtInput.value);
    if (match?.template && !newBody.value.trim()) newBody.value = match.template;
  });
  newForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(newForm);
    const metadata: Record<string, unknown> = {};
    const icon = String(fd.get('icon') || '').trim();
    const parentId = String(fd.get('parentId') || '').trim();
    const cover = String(fd.get('cover') || '').trim();
    if (icon) metadata.icon = icon;
    if (parentId) metadata.parentId = parentId;
    if (cover) metadata.cover = cover;
    try {
      const created = await api.fetchJson('/api/content', {
        method: 'POST',
        body: JSON.stringify({
          title: fd.get('title'),
          space: fd.get('space'),
          mediaType: fd.get('mediaType'),
          bodyText: fd.get('bodyText'),
          metadata,
        }),
      });
      newDialog.close();
      selectedId = created.item.id;
      pageMode = 'view';
      api.toast('Created page');
      await loadContentIndex();
      await selectView('pages');
    } catch (err: any) {
      api.toast(err.message, true);
    }
  });

  qfInput.addEventListener('input', () => {
    qfIndex = 0;
    renderQuickFind();
  });
  qfInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      if (qfMatches.length) { qfIndex = (qfIndex + 1) % qfMatches.length; renderQuickFind(); }
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (qfMatches.length) { qfIndex = (qfIndex - 1 + qfMatches.length) % qfMatches.length; renderQuickFind(); }
    } else if (ev.key === 'Enter' && qfMatches[qfIndex]) {
      ev.preventDefault();
      selectedId = qfMatches[qfIndex].id;
      pageMode = 'view';
      qfDialog.close();
      void selectView('pages');
    }
  });

  const onKeyDown = (ev: KeyboardEvent) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      openQuickFind();
    } else if (ev.key === 'Escape' && mobileOpen) {
      closeMobileDrawer(true);
    }
  };
  const onScroll = () => topbarEl.classList.toggle('is-scrolled', window.scrollY > 8);
  const onResize = () => syncSidebarState();
  const onThemeChange = () => renderTopbar(activeView === 'pages' ? getById(selectedId) : null);
  const onUiMeta = () => {
    renderTopbar(activeView === 'pages' ? getById(selectedId) : null);
    if (activeView === 'ui') void renderUiModulesView();
  };
  const onPluginsReloaded = () => {
    renderFootNav();
    renderTopbar(activeView === 'pages' ? getById(selectedId) : null);
  };
  const unsubCreated = api.onEvent('content:created', () => void loadContentIndex());
  const unsubUpdated = api.onEvent('content:updated', () => void loadContentIndex());
  const unsubDeleted = api.onEvent('content:deleted', () => void loadContentIndex());

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize);
  window.addEventListener('lc:theme-change', onThemeChange);
  window.addEventListener('lc:ui-meta', onUiMeta);
  window.addEventListener('lc:plugins-reloaded', onPluginsReloaded);
  api.setNavigator((id: string) => {
    if (['pages', 'marketplace', 'mcp', 'access', 'ui'].includes(id)) void selectView(id as ViewId);
    else void selectView(`ext:${id}`);
  });

  syncSidebarState();
  await loadContentIndex();
  await selectView('pages');

  return () => {
    runExtCleanup();
    unsubCreated();
    unsubUpdated();
    unsubDeleted();
    api.setNavigator(null);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('lc:theme-change', onThemeChange);
    window.removeEventListener('lc:ui-meta', onUiMeta);
    window.removeEventListener('lc:plugins-reloaded', onPluginsReloaded);
  };
}
