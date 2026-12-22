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
  if (/^(repeating-)?linear-gradient\([^;"'\\]+\)$/i.test(val) && !/url\(/i.test(val)) {
    return `background:${val}`;
  }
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

function inferMediaType(bodyText: string): { mediaType: string; label: string } {
  const trimmed = String(bodyText || '').trim();
  if (!trimmed) return { mediaType: 'text/markdown', label: 'Markdown' };
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('@startuml') ||
    lower.startsWith('@startmindmap') ||
    lower.startsWith('@startgantt') ||
    lower.startsWith('@startjson')
  ) {
    return { mediaType: 'text/vnd.plantuml', label: 'PlantUML' };
  }
  if (
    /^(flowchart\s|graph\s|sequenceDiagram\b|classDiagram\b|stateDiagram\b|erDiagram\b|gantt\b|pie\b)/i.test(trimmed)
  ) {
    return { mediaType: 'text/vnd.mermaid', label: 'Mermaid' };
  }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed);
      return { mediaType: 'application/json', label: 'JSON' };
    } catch {
      // ignore
    }
  }
  if (lower.startsWith('<!doctype html') || lower.startsWith('<html')) {
    return { mediaType: 'text/html', label: 'HTML' };
  }
  return { mediaType: 'text/markdown', label: 'Markdown' };
}

export async function mountShell(root: HTMLElement, api: any) {
  const esc = (v: unknown) => api.esc(v);

  let activeView: ViewId = 'pages';
  let pageMode: 'view' | 'edit' | 'revisions' = 'view';
  let selectedId: string | null = null;
  let focusNewTitle = false;
  let items: any[] = [];
  let renderers: any[] = [];
  let workspaces: Array<{ id: string; name: string }> = [{ id: 'experimenting', name: 'Experimenting' }];
  let activeWorkspaceId = 'experimenting';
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
  let activeEditor: any = null;
  let trashCount = 0;
  let dragItemId: string | null = null;
  const canWrite = api.hasPermission('content.write');
  const canDelete = api.hasPermission('content.delete');
  const destroyEditor = () => {
    if (activeEditor) {
      try {
        activeEditor.destroy?.();
      } catch {
        // ignore
      }
      activeEditor = null;
    }
  };

  try {
    railCollapsed = localStorage.getItem('lc_notion_collapsed') === '1';
    activeWorkspaceId = localStorage.getItem('lc_active_space') || 'experimenting';
    wideMode = localStorage.getItem('lc_notion_wide') === '1';
    showToc = localStorage.getItem('lc_notion_toc') !== '0';
    const rawFavs = JSON.parse(localStorage.getItem('lc_notion_favs') || '[]');
    if (Array.isArray(rawFavs)) favs = new Set(rawFavs.map(String));
  } catch {
    // ignore
  }

  const getActiveSpaceName = () => {
    const match = workspaces.find((s) => s.id === activeWorkspaceId);
    return match?.name || activeWorkspaceId;
  };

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
        <div class="nt-space-switch-wrap">
          <select id="nt-space-switcher" class="nt-ui-select nt-space-select" aria-label="Active space"></select>
        </div>
        <div class="nt-side-actions">
          <button type="button" class="nt-side-btn" id="nt-qf-open">
            <span class="nt-side-btn-left"><span>🔍</span><span>Search</span></span>
            <span class="nt-kbd">Ctrl K</span>
          </button>
          <div class="nt-new-row">
            <button type="button" class="nt-side-btn" id="nt-new-btn">
              <span class="nt-side-btn-left"><span>＋</span><span>New page</span></span>
            </button>
            ${canWrite ? `<button type="button" class="nt-icon-btn nt-tpl-btn" id="nt-tpl-btn" title="New from template" aria-label="New from template">✨</button>` : ''}
          </div>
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
        <div class="nt-sec" id="nt-trash-sec">
          <button type="button" class="nt-side-btn" id="nt-trash-btn">
            <span class="nt-side-btn-left"><span>🗑</span><span>Trash</span></span>
            <span class="nt-trash-badge" id="nt-trash-count"></span>
          </button>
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

      <datalist id="nt-mt-list"></datalist>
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
  const trashBtn = root.querySelector('#nt-trash-btn') as HTMLButtonElement;
  const trashCountEl = root.querySelector('#nt-trash-count') as HTMLElement;

  const mtList = root.querySelector('#nt-mt-list') as HTMLElement;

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

  const refreshTrashCount = async () => {
    const data = await api.fetchJson(`/api/content/trash?workspace=${encodeURIComponent(activeWorkspaceId)}`).catch(() => ({ items: [] }));
    trashCount = (data.items || []).length;
    if (trashCountEl) trashCountEl.textContent = trashCount > 0 ? String(trashCount) : '';
  };

  const toggleFavorite = (id: string) => {
    if (favs.has(id)) favs.delete(id);
    else favs.add(id);
    saveFavs();
    renderFavorites();
    renderTopbar(activeView === 'pages' ? getById(selectedId) : null);
  };

  const renamePage = async (item: any, nextTitle: string) => {
    const updated = await api.patchContent(item.id, { title: nextTitle, expectedVersion: item.version });
    Object.assign(item, updated);
    api.toast(`Renamed to "${nextTitle}"`);
    await loadContentIndex();
    if (activeView === 'pages' && selectedId === item.id && pageMode === 'view') await renderPagesView();
  };

  const duplicatePage = async (item: any) => {
    try {
      const res = await api.fetchJson(`/api/content/${encodeURIComponent(item.id)}/duplicate`, { method: 'POST' });
      api.toast(`Duplicated "${item.title}"`, { type: 'success' });
      selectedId = res.item.id;
      pageMode = 'view';
      await loadContentIndex();
      await selectView('pages');
    } catch (err: any) {
      api.toast(err.message, true);
    }
  };

  const movePage = async (item: any) => {
    const folders = [...new Set(items.map((i) => i.space).filter(Boolean))];
    await api.openMoveDialog({
      items: [item],
      workspaces,
      folders,
      pages: items,
      currentWorkspaceId: activeWorkspaceId,
      currentSpace: item.space || 'general',
      onMove: async (payload: any) => {
        await api.fetchJson('/api/content/bulk-move', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        api.toast(`Moved "${item.title}"`);
        await loadContentIndex();
        if (activeView === 'pages') await renderPagesView();
      },
    });
  };

  const deletePage = async (item: any) => {
    try {
      await api.deleteWithUndo(item, {
        onDeleted: async () => {
          favs.delete(item.id);
          saveFavs();
          if (selectedId === item.id) selectedId = null;
          pageMode = 'view';
          await loadContentIndex();
          if (activeView === 'pages') await renderPagesView();
        },
        onRestored: async (restored: any) => {
          selectedId = restored.id;
          pageMode = 'view';
          await loadContentIndex();
          await selectView('pages');
        },
      });
    } catch (err: any) {
      api.toast(err.message, true);
    }
  };

  const buildPageMenu = (item: any, renameTarget?: HTMLElement | null) => [
    { label: 'Open', icon: '📄', onSelect: () => { selectedId = item.id; pageMode = 'view'; closeMobileDrawer(false); void selectView('pages'); } },
    canWrite && { label: 'Edit', icon: '✎', shortcut: 'E', onSelect: () => { selectedId = item.id; pageMode = 'edit'; closeMobileDrawer(false); void selectView('pages'); } },
    canWrite && renameTarget && { label: 'Rename', icon: 'I', shortcut: 'F2', onSelect: () => api.startInlineRename(renameTarget, item.title, (next: string) => renamePage(item, next)) },
    canWrite && { label: 'Add subpage', icon: '＋', onSelect: () => void createPageQuick({ space: item.space, parentId: item.id }) },
    canWrite && { label: 'Duplicate', icon: '⧉', onSelect: () => void duplicatePage(item) },
    { label: favs.has(item.id) ? 'Remove from Favorites' : 'Add to Favorites', icon: favs.has(item.id) ? '☆' : '★', onSelect: () => toggleFavorite(item.id) },
    canWrite && { label: 'Move to…', icon: '↗', onSelect: () => void movePage(item) },
    { separator: true },
    { label: 'Copy reference', icon: '📋', onSelect: () => void api.copyText(`${item.workspaceId || activeWorkspaceId}/${item.space}/${item.slug}`, 'Copied page reference') },
    canDelete && { separator: true },
    canDelete && { label: 'Move to Trash', icon: '🗑', shortcut: 'Del', danger: true, onSelect: () => void deletePage(item) },
  ].filter(Boolean);

  const bindNavCtx = (btn: Element, viewId: string) => {
    api.bindContextMenu(btn, () => [
      { label: 'Open', icon: '→', onSelect: () => { closeMobileDrawer(false); void selectView(viewId as ViewId); } },
      { label: 'Copy section ID', icon: '📋', onSelect: () => void api.copyText(viewId, 'Copied section ID') },
      { separator: true },
      { label: 'Open Trash', icon: '🗑', onSelect: () => void api.openTrashDialog({ workspaceId: activeWorkspaceId, onRestored: async (it: any) => { if (it?.id) selectedId = it.id; await loadContentIndex(); await selectView('pages'); } }) },
      { label: api.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', icon: '◐', onSelect: () => { api.toggleTheme(); renderTopbar(activeView === 'pages' ? getById(selectedId) : null); } },
    ]);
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
    footNavEl.querySelectorAll('[data-view]').forEach((btn) => {
      const vid = btn.getAttribute('data-view') as ViewId;
      btn.addEventListener('click', () => {
        closeMobileDrawer(false);
        void selectView(vid);
      });
      bindNavCtx(btn, vid);
    });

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
    extNavEl.querySelectorAll('[data-view]').forEach((btn) => {
      const vid = btn.getAttribute('data-view') as ViewId;
      btn.addEventListener('click', () => {
        closeMobileDrawer(false);
        void selectView(vid);
      });
      bindNavCtx(btn, vid);
    });
  };

  const renderFavorites = () => {
    const favItems = [...favs].map((id) => getById(id)).filter(Boolean) as any[];
    favSecEl.hidden = favItems.length === 0;
    favListEl.innerHTML = favItems
      .map(
        (it) => `<div class="nt-tree-row ${activeView === 'pages' && it.id === selectedId ? 'is-active' : ''}" style="--depth:0" data-fav-row="${esc(it.id)}">
          <button type="button" class="nt-tree-link" data-open="${esc(it.id)}">
            <span class="nt-tree-icon">${esc(getIcon(it))}</span>
            <span class="nt-tree-title">${esc(it.title)}</span>
          </button>
          <button type="button" class="nt-tree-more" data-more="${esc(it.id)}" aria-label="Actions for ${esc(it.title)}" title="Actions">⋯</button>
        </div>`,
      )
      .join('');
    favListEl.querySelectorAll('[data-fav-row]').forEach((row) => {
      const id = row.getAttribute('data-fav-row')!;
      const item = getById(id);
      if (!item) return;
      const titleEl = row.querySelector('.nt-tree-title') as HTMLElement | null;
      api.bindContextMenu(row, () => buildPageMenu(item, titleEl), { skipSelector: 'button.nt-tree-more' });
      row.querySelector('[data-more]')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        api.showContextMenu(ev.currentTarget as Element, buildPageMenu(item, titleEl), { alignEnd: true });
      });
      row.querySelector('[data-open]')?.addEventListener('click', () => {
        selectedId = id;
        pageMode = 'view';
        closeMobileDrawer(false);
        void selectView('pages');
      });
    });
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
      let html = `<div class="nt-tree-row ${active ? 'is-active' : ''}" style="--depth:${Math.min(depth, 5)}" data-node-row="${esc(node.id)}" draggable="${canWrite ? 'true' : 'false'}">
        <button type="button" class="nt-tree-caret ${hasKids ? '' : 'is-leaf'}" data-caret="${esc(node.id)}" aria-label="${expanded ? 'Collapse' : 'Expand'} ${esc(node.title)}">${expanded ? '▾' : '▸'}</button>
        <button type="button" class="nt-tree-link" data-open="${esc(node.id)}">
          <span class="nt-tree-icon">${esc(getIcon(node))}</span>
          <span class="nt-tree-title">${esc(node.title)}</span>
        </button>
        <button type="button" class="nt-tree-more" data-more="${esc(node.id)}" aria-label="Actions for ${esc(node.title)}" title="Actions">⋯</button>
        ${canWrite ? `<button type="button" class="nt-tree-add" data-add-child="${esc(node.id)}" data-space="${esc(node.space)}" title="Add subpage" aria-label="Add subpage under ${esc(node.title)}">+</button>` : ''}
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
          <div class="nt-space-head" data-space-head="${esc(sp)}">
            <button type="button" class="nt-space-toggle" data-space-toggle="${esc(sp)}">
              <span>${spCollapsed ? '▸' : '▾'}</span>
              <span>${esc(sp)}</span>
            </button>
            ${canWrite ? `<button type="button" class="nt-tree-add nt-space-add" data-add-space="${esc(sp)}" title="New page in ${esc(sp)}" aria-label="New page in ${esc(sp)}">+</button>` : ''}
          </div>
          ${spCollapsed ? '' : roots.map((r) => renderNode(r, childrenMap, 0, visited)).join('')}
        </div>`;
      })
      .join('');

    treeEl.querySelectorAll('[data-space-head]').forEach((head) => {
      const sp = head.getAttribute('data-space-head')!;
      const buildSpaceMenu = () => [
        canWrite && { label: `New page in ${sp}`, icon: '＋', onSelect: () => void createPageQuick({ space: sp }) },
        { label: collapsedSpaces.has(sp) ? 'Expand folder' : 'Collapse folder', icon: collapsedSpaces.has(sp) ? '▸' : '▾', onSelect: () => { if (collapsedSpaces.has(sp)) collapsedSpaces.delete(sp); else collapsedSpaces.add(sp); renderTree(); } },
      ].filter(Boolean);
      api.bindContextMenu(head, buildSpaceMenu);
      head.addEventListener('dragover', (ev) => {
        if (!dragItemId || !canWrite) return;
        ev.preventDefault();
        head.classList.add('is-drop-target');
      });
      head.addEventListener('dragleave', () => head.classList.remove('is-drop-target'));
      head.addEventListener('drop', async (ev) => {
        ev.preventDefault();
        head.classList.remove('is-drop-target');
        const id = dragItemId;
        dragItemId = null;
        if (!id || !canWrite) return;
        const moving = getById(id);
        if (!moving) return;
        try {
          await api.fetchJson('/api/content/bulk-move', {
            method: 'POST',
            body: JSON.stringify({ ids: [id], workspaceId: activeWorkspaceId, space: sp, parentId: null }),
          });
          api.toast(`Moved "${moving.title}" to ${sp}`);
          await loadContentIndex();
          if (activeView === 'pages' && selectedId === id) await renderPagesView();
        } catch (err: any) {
          api.toast(err.message, true);
        }
      });
    });

    treeEl.querySelectorAll('[data-space-toggle]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const sp = btn.getAttribute('data-space-toggle')!;
        if (collapsedSpaces.has(sp)) collapsedSpaces.delete(sp);
        else collapsedSpaces.add(sp);
        renderTree();
      }),
    );
    treeEl.querySelectorAll('[data-add-space]').forEach((btn) =>
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        void createPageQuick({ space: btn.getAttribute('data-add-space') || 'general' });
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
        void createPageQuick({
          space: btn.getAttribute('data-space') || undefined,
          parentId: btn.getAttribute('data-add-child') || undefined,
        });
      }),
    );
    treeEl.querySelectorAll('[data-node-row]').forEach((row) => {
      const id = row.getAttribute('data-node-row')!;
      const node = getById(id);
      if (!node) return;
      const titleEl = row.querySelector('.nt-tree-title') as HTMLElement | null;
      api.bindContextMenu(row, () => buildPageMenu(node, titleEl), { skipSelector: 'button.nt-tree-more, button.nt-tree-add' });
      row.querySelector('[data-more]')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        api.showContextMenu(ev.currentTarget as Element, buildPageMenu(node, titleEl), { alignEnd: true });
      });
      if (canWrite) {
        row.addEventListener('dragstart', (ev) => {
          dragItemId = id;
          (ev as DragEvent).dataTransfer?.setData('text/plain', id);
        });
        row.addEventListener('dragend', () => {
          dragItemId = null;
          treeEl.querySelectorAll('.is-drop-target').forEach((n) => n.classList.remove('is-drop-target'));
        });
        row.addEventListener('dragover', (ev) => {
          if (!dragItemId || dragItemId === id) return;
          if (getDescendantIds(dragItemId).has(id)) return;
          ev.preventDefault();
          row.classList.add('is-drop-target');
        });
        row.addEventListener('dragleave', () => row.classList.remove('is-drop-target'));
        row.addEventListener('drop', async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          row.classList.remove('is-drop-target');
          const movingId = dragItemId;
          dragItemId = null;
          if (!movingId || movingId === id) return;
          if (getDescendantIds(movingId).has(id)) return;
          const moving = getById(movingId);
          if (!moving) return;
          try {
            await api.fetchJson('/api/content/bulk-move', {
              method: 'POST',
              body: JSON.stringify({ ids: [movingId], workspaceId: activeWorkspaceId, space: node.space, parentId: id }),
            });
            collapsedParents.delete(id);
            api.toast(`Nested "${moving.title}" under "${node.title}"`);
            await loadContentIndex();
            if (activeView === 'pages' && selectedId === movingId) await renderPagesView();
          } catch (err: any) {
            api.toast(err.message, true);
          }
        });
      }
    });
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
          ${canWrite ? `<button type="button" class="nt-icon-btn nt-hide-mobile" id="nt-dup-btn" title="Duplicate page" aria-label="Duplicate page">Duplicate</button>` : ''}
          ${canWrite ? `<button type="button" class="nt-icon-btn ${pageMode === 'edit' ? 'is-active' : ''}" id="nt-edit-btn">${pageMode === 'edit' ? 'View' : 'Edit'}</button>` : ''}
          <button type="button" class="nt-icon-btn nt-hide-mobile ${pageMode === 'revisions' ? 'is-active' : ''}" id="nt-hist-btn">History</button>
          <button type="button" class="nt-icon-btn" id="nt-doc-more" title="Page actions" aria-label="Page actions">⋯</button>
        `
        : '';

    const nextTheme = api.theme === 'dark' ? '☀️' : '🌙';
    topRightEl.innerHTML = `${pageTools}${switcher}<button type="button" class="nt-icon-btn" id="nt-theme-btn" title="Toggle theme" aria-label="Toggle theme">${nextTheme}</button>${api.principal ? `<button type="button" class="nt-icon-btn nt-hide-mobile" id="nt-logout-btn" title="Sign out">Out</button>` : ''}`;

    topRightEl.querySelector('#nt-star-btn')?.addEventListener('click', () => {
      if (!activeItem) return;
      toggleFavorite(activeItem.id);
    });
    topRightEl.querySelector('#nt-dup-btn')?.addEventListener('click', () => {
      if (activeItem) void duplicatePage(activeItem);
    });
    topRightEl.querySelector('#nt-doc-more')?.addEventListener('click', (ev) => {
      if (!activeItem) return;
      const titleEl = mainEl.querySelector('.nt-doc-title') as HTMLElement | null;
      api.showContextMenu(ev.currentTarget as Element, buildPageMenu(activeItem, pageMode === 'view' ? titleEl : null), { alignEnd: true });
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

  const renderSpaceSwitcher = () => {
    const sel = root.querySelector('#nt-space-switcher') as HTMLSelectElement | null;
    if (!sel) return;
    sel.innerHTML = workspaces
      .map(
        (s) =>
          `<option value="${esc(s.id)}" ${s.id === activeWorkspaceId ? 'selected' : ''}>${esc(s.name)}</option>`,
      )
      .join('');
    sel.value = activeWorkspaceId;
  };

  const applySpaceChange = (next: string, broadcast: boolean) => {
    if (!next || next === activeWorkspaceId) return;
    activeWorkspaceId = next;
    try {
      localStorage.setItem('lc_active_space', next);
    } catch {
      // ignore
    }
    selectedId = null;
    pageMode = 'view';
    renderSpaceSwitcher();
    if (broadcast) {
      window.dispatchEvent(new CustomEvent('lc:space-change', { detail: { spaceId: next } }));
    }
    void loadContentIndex().then(() => {
      if (activeView === 'pages') return renderPagesView();
      return undefined;
    });
  };

  const loadSpaces = async () => {
    try {
      const data = await api.fetchJson('/api/spaces');
      if (Array.isArray(data?.spaces) && data.spaces.length > 0) {
        workspaces = data.spaces;
        const fallbackId = data.defaultSpaceId || workspaces[0].id;
        if (!workspaces.some((s) => s.id === activeWorkspaceId)) {
          applySpaceChange(fallbackId, true);
        }
      }
    } catch {
      // keep fallback
    }
    renderSpaceSwitcher();
  };

  const loadContentIndex = async () => {
    try {
      const [contentData, rendererData] = await Promise.all([
        api.fetchJson(`/api/content?workspace=${encodeURIComponent(activeWorkspaceId)}`),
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
      void refreshTrashCount();
    } catch (err: any) {
      treeEl.innerHTML = `<div class="lc-error">${esc(err.message)}</div>`;
    }
  };

  // --- Pages View ---
  const renderPagesView = async () => {
    destroyEditor();
    if (!selectedId) {
      renderTopbar(null);
      mainEl.innerHTML = `<div class="nt-view"><div class="lc-empty"><h2>No pages yet in &quot;${esc(getActiveSpaceName())}&quot;</h2><p class="lc-muted">Create your first page in this space to start building your workspace.</p><div class="lc-btn-group" style="justify-content:center">${canWrite ? `<button type="button" class="lc-btn lc-btn-primary" id="nt-empty-new">New page</button><button type="button" class="lc-btn" id="nt-empty-tpl">From template</button>` : ''}</div></div></div>`;
      mainEl.querySelector('#nt-empty-new')?.addEventListener('click', () => void createPageQuick());
      mainEl.querySelector('#nt-empty-tpl')?.addEventListener('click', () => void openTemplateCreate());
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
          ${canDelete ? `<div class="nt-prop-row"><span class="nt-prop-key">Actions</span><span class="nt-prop-val"><button type="button" class="lc-btn lc-btn-sm lc-btn-danger" id="nt-del-btn">Move to Trash</button></span></div>` : ''}
        </div>`
      : '';

    const coverHtml = coverStyle ? `<div class="nt-cover" style="${coverStyle}" role="presentation"></div>` : '';

    if (pageMode === 'view') {
      mainEl.innerHTML = `
        ${coverHtml}
        <div class="nt-doc-shell ${wideMode ? 'is-wide' : ''}" id="nt-doc-shell">
          <div class="nt-doc-col">
            <div class="nt-doc-icon-wrap">${canWrite ? `<button type="button" class="nt-doc-icon-btn" id="nt-doc-icon-btn" title="Change icon" aria-label="Change page icon">${esc(getIcon(item))}</button>` : esc(getIcon(item))}</div>
            ${canWrite ? `<div class="nt-doc-hover-bar">
              <button type="button" class="nt-icon-btn" id="nt-pick-icon-inline" title="Change icon">☺ Icon</button>
              <button type="button" class="nt-icon-btn" id="nt-pick-cover-inline" title="Change cover">▤ Cover</button>
              <button type="button" class="nt-icon-btn" id="nt-dup-inline" title="Duplicate page">⧉ Duplicate</button>
            </div>` : ''}
            <h1 class="nt-doc-title" ${canWrite ? 'data-editable="1" title="Double-click to rename"' : ''}>${esc(item.title)}</h1>
            ${propsHtml}
            <div id="nt-doc-body" class="nt-doc-body"></div>
            ${
              links.length > 0
                ? `<div class="nt-subpages"><div class="nt-subpages-head">Linked pages</div><div class="nt-subgrid">${links
                    .map((l) => {
                      const tid = l.source_id === item.id ? l.target_id : l.source_id;
                      const ttitle = l.source_id === item.id ? l.target_title : l.source_title;
                      return `<div class="nt-subcard-wrap" data-link-id="${esc(tid)}">
                        <button type="button" class="nt-subcard" data-jump="${esc(tid)}"><strong>${esc(ttitle)}</strong><span class="lc-muted">${esc(l.relation_type)}</span></button>
                        <button type="button" class="nt-tree-more nt-subcard-more" data-link-more="${esc(tid)}" aria-label="Actions">⋯</button>
                      </div>`;
                    })
                    .join('')}</div></div>`
                : ''
            }
            <div class="nt-subpages">
              <div class="nt-subpages-head">${children.length > 0 ? `Subpages (${children.length})` : 'Subpages'}</div>
              <div class="nt-subgrid">
                ${children
                  .map(
                    (c) => `<div class="nt-subcard-wrap" data-sub-id="${esc(c.id)}">
                      <button type="button" class="nt-subcard" data-jump="${esc(c.id)}">
                        <div style="display:flex;align-items:center;gap:7px"><span>${esc(getIcon(c))}</span><strong>${esc(c.title)}</strong></div>
                        <span class="nt-pill">${esc(c.mediaType)}</span>
                      </button>
                      <button type="button" class="nt-tree-more nt-subcard-more" data-sub-more="${esc(c.id)}" aria-label="Actions for ${esc(c.title)}">⋯</button>
                    </div>`,
                  )
                  .join('')}
                ${canWrite ? `<button type="button" class="nt-subcard nt-subcard-add" id="nt-add-subpage">＋ Add subpage</button>` : ''}
              </div>
            </div>
          </div>
          <aside class="nt-toc" id="nt-toc" hidden aria-label="On this page"></aside>
        </div>
      `;

      const docTitleEl = mainEl.querySelector('.nt-doc-title') as HTMLElement | null;
      if (canWrite) {
        docTitleEl?.addEventListener('dblclick', () => {
          api.startInlineRename(docTitleEl, item.title, (next: string) => renamePage(item, next));
        });
        const pickIcon = (anchor: HTMLElement) => {
          api.showEmojiPopover(anchor, item.metadata?.icon || '', async (emoji: string) => {
            const nextMeta = { ...(item.metadata || {}) };
            if (emoji) nextMeta.icon = emoji;
            else delete nextMeta.icon;
            try {
              const updated = await api.patchContent(item.id, { metadata: nextMeta, expectedVersion: item.version });
              Object.assign(item, updated);
              await loadContentIndex();
              await renderPagesView();
            } catch (err: any) {
              api.toast(err.message, true);
            }
          });
        };
        const pickCover = (anchor: HTMLElement) => {
          api.showCoverPopover(anchor, item.metadata?.cover || '', async (cover: string) => {
            const nextMeta = { ...(item.metadata || {}) };
            if (cover) nextMeta.cover = cover;
            else delete nextMeta.cover;
            try {
              const updated = await api.patchContent(item.id, { metadata: nextMeta, expectedVersion: item.version });
              Object.assign(item, updated);
              await loadContentIndex();
              await renderPagesView();
            } catch (err: any) {
              api.toast(err.message, true);
            }
          });
        };
        mainEl.querySelector('#nt-doc-icon-btn')?.addEventListener('click', (ev) => pickIcon(ev.currentTarget as HTMLElement));
        mainEl.querySelector('#nt-pick-icon-inline')?.addEventListener('click', (ev) => pickIcon(ev.currentTarget as HTMLElement));
        mainEl.querySelector('#nt-pick-cover-inline')?.addEventListener('click', (ev) => pickCover(ev.currentTarget as HTMLElement));
        mainEl.querySelector('#nt-dup-inline')?.addEventListener('click', () => void duplicatePage(item));
      }

      const docBody = mainEl.querySelector('#nt-doc-body') as HTMLElement;
      await api.renderContent(item.mediaType, item.bodyText || '', docBody, item);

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

      mainEl.querySelectorAll('[data-sub-id]').forEach((wrap) => {
        const sub = getById(wrap.getAttribute('data-sub-id'));
        if (!sub) return;
        api.bindContextMenu(wrap, () => buildPageMenu(sub), { skipSelector: 'button.nt-subcard-more' });
        wrap.querySelector('[data-sub-more]')?.addEventListener('click', (ev) => {
          ev.stopPropagation();
          api.showContextMenu(ev.currentTarget as Element, buildPageMenu(sub), { alignEnd: true });
        });
      });
      mainEl.querySelectorAll('[data-link-id]').forEach((wrap) => {
        const tid = wrap.getAttribute('data-link-id')!;
        const linked = getById(tid);
        const menu = () => linked ? buildPageMenu(linked) : [
          { label: 'Open', icon: '→', onSelect: () => { selectedId = tid; pageMode = 'view'; void renderPagesView(); } },
          { label: 'Copy page ID', icon: '📋', onSelect: () => void api.copyText(tid, 'Copied page ID') },
        ];
        api.bindContextMenu(wrap, menu, { skipSelector: 'button.nt-subcard-more' });
        wrap.querySelector('[data-link-more]')?.addEventListener('click', (ev) => {
          ev.stopPropagation();
          api.showContextMenu(ev.currentTarget as Element, menu(), { alignEnd: true });
        });
      });
      mainEl.querySelector('#nt-add-subpage')?.addEventListener('click', () => void createPageQuick({ space: item.space, parentId: item.id }));
    } else if (pageMode === 'edit') {
      const forbiddenParents = getDescendantIds(item.id);
      const parentOptions = items
        .filter((i) => !forbiddenParents.has(i.id))
        .sort((a, b) => a.space.localeCompare(b.space) || a.title.localeCompare(b.title));
      const folders = [...new Set(['general', item.space, ...items.map((i) => i.space).filter(Boolean)])];
      const isFreshUntitled = item.version === 1 && item.title === 'Untitled' && !(item.bodyText || '').trim();

      mainEl.innerHTML = `<div class="nt-view"><div id="nt-editor-host"></div></div>`;
      const host = mainEl.querySelector('#nt-editor-host') as HTMLElement;
      activeEditor = api.createEditor(host, {
        item: isFreshUntitled ? { ...item, title: '' } : item,
        workspaces,
        folders,
        pages: parentOptions,
        autofocus: focusNewTitle || true,
        saveLabel: 'Save changes',
        onCancel: () => {
          pageMode = 'view';
          void renderPagesView();
        },
        onSave: async (val: any) => {
          try {
            let mediaType = String(val.mediaType || '').trim();
            let detectedLabel: string | null = null;
            if (!mediaType || (item.version === 1 && mediaType === 'text/markdown')) {
              const inferred = inferMediaType(val.bodyText || '');
              if (!mediaType) {
                mediaType = inferred.mediaType;
                detectedLabel = inferred.label;
              } else if (inferred.mediaType !== 'text/markdown') {
                mediaType = inferred.mediaType;
                detectedLabel = inferred.label;
              }
            }
            await api.fetchJson(`/api/content/${encodeURIComponent(item.id)}`, {
              method: 'PUT',
              body: JSON.stringify({
                title: val.title || item.title || 'Untitled',
                space: val.space || item.space,
                workspaceId: val.workspaceId || item.workspaceId || activeWorkspaceId,
                mediaType,
                bodyText: val.bodyText ?? '',
                metadata: val.metadata,
                note: val.note || undefined,
                expectedVersion: item.version,
              }),
            });
            api.toast(detectedLabel ? `Saved (detected ${detectedLabel})` : 'Saved changes', { type: 'success' });
            pageMode = 'view';
            await loadContentIndex();
            await renderPagesView();
          } catch (err: any) {
            api.toast(err.message, true);
          }
        },
      });
      focusNewTitle = false;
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
                      ${idx > 0 && canWrite ? `<button type="button" class="lc-btn lc-btn-sm" data-restore="${esc(idx)}">Restore</button>` : idx === 0 ? '<span class="nt-pill">Current</span>' : ''}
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
          if (!rev) return;
          const ok = await api.confirm({
            title: `Restore version v${rev.version}?`,
            message: `This will create a new revision matching v${rev.version} of "${item.title}".`,
            confirmLabel: `Restore v${rev.version}`,
          });
          if (!ok) return;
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
            api.toast(`Restored v${rev.version}`, { type: 'success' });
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
    mainEl.querySelector('#nt-del-btn')?.addEventListener('click', () => void deletePage(item));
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
    mainEl.querySelectorAll('.nt-ui-card').forEach((card, i) => {
      const m = modules[i];
      if (!m) return;
      api.bindContextMenu(card, () => [
        canWrite && m.enabled && !m.active && { label: 'Try for 15s', icon: '▶', onSelect: () => void api.previewUi(m.id, 15).catch((err: any) => api.toast(err.message, true)) },
        { label: 'Copy module ID', icon: '📋', onSelect: () => void api.copyText(m.id, 'Copied UI module ID') },
      ].filter(Boolean));
    });
  };

  // --- Marketplace (5 tabs + editor dialog) ---
  const renderMarketplaceView = async () => {
    renderTopbar(null);
    let tab: 'installed' | 'marketplace' | 'capabilities' | 'graph' | 'logs' = 'installed';
    let filterText = '';
    mainEl.innerHTML = `
      <div class="nt-view">
        <div class="nt-view-head">
          <div><h1>Marketplace & Plugins</h1><p class="lc-muted">Install, compose, swap, or edit live plugins.</p></div>
          <div class="lc-btn-group">
            <button type="button" class="lc-btn lc-btn-primary" id="nt-mp-create">Create plugin</button>
            <button type="button" class="lc-btn" id="nt-mp-url">Install from URL</button>
          </div>
        </div>
        <div class="nt-filter-row">
          <div class="lc-tabs" role="tablist" style="margin-bottom:0">
            ${(['installed', 'marketplace', 'capabilities', 'graph', 'logs'] as const)
              .map((t) => `<button type="button" role="tab" class="lc-tab ${t === tab ? 'is-active' : ''}" data-tab="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`)
              .join('')}
          </div>
          <input id="nt-mp-filter" class="lc-input" type="search" placeholder="Filter plugins, capabilities, or logs…" aria-label="Filter marketplace view" />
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
            <span class="lc-muted" style="margin-right:auto;font-size:12px">Ctrl+S to save</span>
            <button type="button" class="lc-btn" id="nt-mp-cancel">Cancel</button>
            <button type="submit" class="lc-btn lc-btn-primary">Save & reload</button>
          </div>
        </form>
      </dialog>
    `;
    const body = mainEl.querySelector('#nt-mp-body') as HTMLElement;
    const filterInp = mainEl.querySelector('#nt-mp-filter') as HTMLInputElement;
    const dialog = mainEl.querySelector('#nt-mp-dialog') as HTMLDialogElement;
    const form = mainEl.querySelector('#nt-mp-form') as HTMLFormElement;
    const edTitle = mainEl.querySelector('#nt-mp-ed-title') as HTMLElement;
    const edErr = mainEl.querySelector('#nt-mp-err') as HTMLElement;
    api.setupDialogLightDismiss(dialog);
    let editingId: string | null = null;

    const runPluginAction = async (id: string, act: string) => {
      try {
        if (act === 'edit') return void (await openEditor(id));
        if (act === 'delete') {
          const ok = await api.confirm({
            title: `Delete plugin "${id}"?`,
            message: 'This removes the plugin files and unloads its capabilities.',
            confirmLabel: 'Delete plugin',
            danger: true,
          });
          if (!ok) return;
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
    };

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
      const q = filterText.trim().toLowerCase();
      if (tab === 'installed') {
        const data = await api.fetchJson('/api/kernel/plugins');
        const plugins: any[] = (data.plugins || []).filter((p: any) =>
          !q || `${p.id} ${p.manifest.name} ${p.manifest.category} ${p.status} ${(p.manifest.provides || []).map((c: any) => c.capability).join(' ')}`.toLowerCase().includes(q),
        );
        body.innerHTML = `<div class="lc-table-panel"><div class="lc-table-wrap"><table class="lc-table lc-table-responsive">
          <thead><tr><th>Plugin</th><th>Category</th><th>Status</th><th>Provides</th><th>Actions</th></tr></thead>
          <tbody>${plugins
            .map(
              (p) => `<tr data-plugin-id="${esc(p.id)}">
                <td data-label="Plugin"><div class="lc-strong">${esc(p.manifest.name)} <span class="lc-muted">v${esc(p.manifest.version)}</span></div><div class="lc-muted">${esc(p.id)} · rev ${p.revision}</div>${p.error ? `<div class="lc-error-inline">${esc(p.error)}</div>` : ''}</td>
                <td data-label="Category"><span class="nt-pill">${esc(p.manifest.category)}</span></td>
                <td data-label="Status"><span class="lc-status lc-status-${esc(p.status)}">${esc(p.status)}</span></td>
                <td data-label="Provides">${(p.manifest.provides || []).map((c: any) => `<code class="lc-code-inline">${esc(c.capability)}</code>`).join(' ') || '-'}</td>
                <td data-label="Actions"><div class="lc-actions-group">
                  <button type="button" class="lc-btn lc-btn-sm" data-act="edit" data-id="${esc(p.id)}">Edit</button>
                  <button type="button" class="lc-btn lc-btn-sm" data-act="reload" data-id="${esc(p.id)}">Reload</button>
                  <button type="button" class="lc-btn lc-btn-sm" data-act="${p.enabled ? 'disable' : 'enable'}" data-id="${esc(p.id)}">${p.enabled ? 'Disable' : 'Enable'}</button>
                  ${!p.manifest.system ? `<button type="button" class="lc-btn lc-btn-sm lc-btn-danger" data-act="delete" data-id="${esc(p.id)}">Delete</button>` : ''}
                  <button type="button" class="lc-btn lc-btn-sm nt-row-more-btn" data-plugin-more="${esc(p.id)}" aria-label="More actions for ${esc(p.id)}">⋯</button>
                </div></td>
              </tr>`,
            )
            .join('')}</tbody>
        </table></div></div>`;
        body.querySelectorAll('[data-act]').forEach((btn) =>
          btn.addEventListener('click', () => void runPluginAction(btn.getAttribute('data-id')!, btn.getAttribute('data-act')!)),
        );
        body.querySelectorAll('[data-plugin-id]').forEach((tr) => {
          const p = plugins.find((x) => x.id === tr.getAttribute('data-plugin-id'));
          if (!p) return;
          const menu = () => [
            { label: 'Edit plugin', icon: '✎', onSelect: () => void runPluginAction(p.id, 'edit') },
            { label: 'Reload', icon: '↻', onSelect: () => void runPluginAction(p.id, 'reload') },
            { label: p.enabled ? 'Disable' : 'Enable', icon: p.enabled ? '⏸' : '▶', onSelect: () => void runPluginAction(p.id, p.enabled ? 'disable' : 'enable') },
            { label: 'Copy plugin ID', icon: '📋', onSelect: () => void api.copyText(p.id, 'Copied plugin ID') },
            !p.manifest.system && { separator: true },
            !p.manifest.system && { label: 'Delete plugin', icon: '🗑', danger: true, onSelect: () => void runPluginAction(p.id, 'delete') },
          ].filter(Boolean);
          api.bindContextMenu(tr, menu, { skipSelector: 'button' });
          tr.querySelector('[data-plugin-more]')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            api.showContextMenu(ev.currentTarget as Element, menu(), { alignEnd: true });
          });
        });
      } else if (tab === 'marketplace') {
        const data = await api.fetchJson('/api/kernel/marketplace');
        const list: any[] = (data.items || []).filter((m: any) =>
          !q || `${m.id} ${m.name} ${m.category} ${m.description || ''}`.toLowerCase().includes(q),
        );
        body.innerHTML = `<div class="lc-grid">${list
          .map(
            (m: any) => `<div class="lc-panel nt-mp-card" data-mp-card="${esc(m.id)}">
              <div class="lc-card-head"><h3>${esc(m.name)} <span class="lc-muted">v${esc(m.version)}</span></h3><div class="lc-btn-group"><span class="nt-pill">${esc(m.category)}</span><button type="button" class="lc-btn lc-btn-sm nt-row-more-btn" data-mp-more="${esc(m.id)}" aria-label="Actions for ${esc(m.name)}">⋯</button></div></div>
              <p class="lc-muted">${esc(m.description)}</p>
              <div class="lc-card-foot"><button type="button" class="lc-btn ${m.installed ? '' : 'lc-btn-primary'}" data-install="${esc(m.id)}">${m.installed ? (m.enabled ? 'Installed & active' : 'Enable') : 'Install plugin'}</button></div>
            </div>`,
          )
          .join('')}</div>`;
        const installPlugin = async (id: string) => {
          try {
            await api.fetchJson('/api/kernel/marketplace/install', { method: 'POST', body: JSON.stringify({ id }) });
            api.toast(`Installed ${id}`, { type: 'success' });
            await api.reloadShellPlugins();
            await loadTab();
          } catch (err: any) {
            api.toast(err.message, true);
          }
        };
        body.querySelectorAll('[data-install]').forEach((btn) =>
          btn.addEventListener('click', () => void installPlugin(btn.getAttribute('data-install')!)),
        );
        body.querySelectorAll('[data-mp-card]').forEach((card) => {
          const m = list.find((x) => x.id === card.getAttribute('data-mp-card'));
          if (!m) return;
          const menu = () => [
            { label: m.installed ? (m.enabled ? 'Reinstall / Reload' : 'Enable') : 'Install plugin', icon: '↓', onSelect: () => void installPlugin(m.id) },
            { label: 'Copy plugin ID', icon: '📋', onSelect: () => void api.copyText(m.id, 'Copied plugin ID') },
          ];
          api.bindContextMenu(card, menu, { skipSelector: 'button' });
          card.querySelector('[data-mp-more]')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            api.showContextMenu(ev.currentTarget as Element, menu(), { alignEnd: true });
          });
        });
      } else if (tab === 'capabilities') {
        const data = await api.fetchJson('/api/kernel/capabilities');
        const caps = (data.capabilities || []).filter((cap: any) =>
          !q || `${cap.capability} ${cap.activeProvider || ''} ${(cap.consumers || []).join(' ')}`.toLowerCase().includes(q),
        );
        body.innerHTML = `<div class="lc-table-panel"><div class="lc-table-wrap"><table class="lc-table lc-table-responsive">
          <thead><tr><th>Capability</th><th>Active provider</th><th>Switch provider</th><th>Consumers</th></tr></thead>
          <tbody>${caps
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
        const logs: any[] = (data.logs || [])
          .slice()
          .reverse()
          .filter((l: any) => !q || `${l.level} ${l.pluginId} ${l.message}`.toLowerCase().includes(q));
        body.innerHTML = `<div class="lc-panel"><pre class="lc-pre">${esc(logs.map((l) => `[${l.ts}] [${l.level.toUpperCase()}] [${l.pluginId}] ${l.message}`).join('\n'))}</pre></div>`;
      }
    };

    filterInp.addEventListener('input', () => {
      filterText = filterInp.value;
      void loadTab();
    });
    mainEl.querySelectorAll('.lc-tab').forEach((b) => b.addEventListener('click', () => { tab = b.getAttribute('data-tab') as any; void loadTab(); }));
    mainEl.querySelector('#nt-mp-create')?.addEventListener('click', () => void openEditor(null));
    mainEl.querySelector('#nt-mp-url')?.addEventListener('click', async () => {
      const url = await api.prompt({
        title: 'Install plugin from URL',
        label: 'Plugin bundle JSON URL (http/https)',
        placeholder: 'https://example.com/plugin.json',
        inputType: 'url',
        confirmLabel: 'Install',
      });
      if (!url) return;
      try {
        await api.fetchJson('/api/kernel/marketplace/install', { method: 'POST', body: JSON.stringify({ url }) });
        api.toast('Installed plugin from URL', { type: 'success' });
        await api.reloadShellPlugins();
        await loadTab();
      } catch (err: any) {
        api.toast(err.message, true);
      }
    });
    mainEl.querySelector('#nt-mp-close')?.addEventListener('click', () => dialog.close());
    mainEl.querySelector('#nt-mp-cancel')?.addEventListener('click', () => dialog.close());
    form.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        form.requestSubmit();
      }
    });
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
    const tools: any[] = info.tools || [];
    const resources: any[] = info.resources || [];
    mainEl.innerHTML = `<div class="nt-view">
      <div class="nt-view-head"><div><h1>MCP Connection</h1><p class="lc-muted">Connect AI agents over Streamable HTTP.</p></div></div>
      <div class="lc-panel">
        <div class="lc-kv-row"><span class="lc-kv-key">Endpoint</span><span style="display:flex;align-items:center;gap:6px"><code class="lc-code-inline">${esc(info.endpoint)}</code><button type="button" class="lc-btn lc-btn-sm" id="nt-mcp-ep-copy">Copy</button></span></div>
        <div class="lc-kv-row"><span class="lc-kv-key">Transport</span><span>${esc(info.transport)}</span></div>
        <div class="lc-kv-row"><span class="lc-kv-key">Auth header</span><code class="lc-code-inline">${esc(info.auth)}</code></div>
      </div>
      <div class="lc-panel"><h2>Client config</h2><pre class="lc-pre">${esc(snippet)}</pre><button type="button" class="lc-btn" id="nt-mcp-copy">Copy config</button></div>
      <div class="lc-panel">
        <div class="nt-filter-row"><h2 style="margin:0">Tools (<span id="nt-mcp-tcount">${tools.length}</span>)</h2><input id="nt-mcp-filter" class="lc-input" type="search" placeholder="Filter tools or resources…" aria-label="Filter MCP tools" style="margin-left:auto" /></div>
        <div class="lc-table-wrap"><table class="lc-table"><thead><tr><th>Tool</th><th>Plugin</th><th>Permission</th><th>Description</th></tr></thead><tbody id="nt-mcp-tools"></tbody></table></div>
      </div>
      ${resources.length ? `<div class="lc-panel"><h2>Resources (${resources.length})</h2><div class="lc-table-wrap"><table class="lc-table"><thead><tr><th>URI</th><th>Name</th><th>Description</th></tr></thead><tbody id="nt-mcp-res"></tbody></table></div></div>` : ''}
    </div>`;
    const renderFiltered = (q: string) => {
      const needle = q.trim().toLowerCase();
      const ft = tools.filter((t) => !needle || `${t.name} ${t.pluginId} ${t.permission} ${t.description}`.toLowerCase().includes(needle));
      const tcount = mainEl.querySelector('#nt-mcp-tcount');
      if (tcount) tcount.textContent = String(ft.length);
      const tbody = mainEl.querySelector('#nt-mcp-tools') as HTMLElement;
      tbody.innerHTML = ft.map((t) => `<tr data-tool="${esc(t.name)}"><td><code class="lc-code-inline">${esc(t.name)}</code></td><td>${esc(t.pluginId)}</td><td><span class="nt-pill">${esc(t.permission)}</span></td><td>${esc(t.description)}</td></tr>`).join('');
      tbody.querySelectorAll('[data-tool]').forEach((tr) => {
        const name = tr.getAttribute('data-tool')!;
        api.bindContextMenu(tr, () => [
          { label: 'Copy tool name', icon: '📋', onSelect: () => void api.copyText(name, `Copied ${name}`) },
          { label: 'Copy JSON call snippet', icon: '{}', onSelect: () => void api.copyText(JSON.stringify({ tool: name, arguments: {} }, null, 2), 'Copied JSON snippet') },
        ]);
      });
      const rbody = mainEl.querySelector('#nt-mcp-res') as HTMLElement | null;
      if (rbody) {
        const fr = resources.filter((r) => !needle || `${r.uri} ${r.name} ${r.description || ''}`.toLowerCase().includes(needle));
        rbody.innerHTML = fr.map((r) => `<tr data-uri="${esc(r.uri)}" data-rname="${esc(r.name)}"><td><code class="lc-code-inline">${esc(r.uri)}</code></td><td>${esc(r.name)}</td><td>${esc(r.description || '')}</td></tr>`).join('');
        rbody.querySelectorAll('[data-uri]').forEach((tr) => {
          const uri = tr.getAttribute('data-uri')!;
          const name = tr.getAttribute('data-rname')!;
          api.bindContextMenu(tr, () => [
            { label: 'Copy URI', icon: '📋', onSelect: () => void api.copyText(uri, 'Copied resource URI') },
            { label: 'Copy name', icon: 'Aa', onSelect: () => void api.copyText(name, 'Copied resource name') },
          ]);
        });
      }
    };
    renderFiltered('');
    mainEl.querySelector('#nt-mcp-filter')?.addEventListener('input', (ev) => renderFiltered((ev.target as HTMLInputElement).value));
    mainEl.querySelector('#nt-mcp-ep-copy')?.addEventListener('click', () => void api.copyText(info.endpoint, 'Copied MCP endpoint'));
    mainEl.querySelector('#nt-mcp-copy')?.addEventListener('click', () => void api.copyText(snippet, 'Copied MCP config'));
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
    const tokens: any[] = tokData.tokens || [];
    const users: any[] = userData.users || [];
    const roles: any[] = roleData.roles || [];
    mainEl.innerHTML = `<div class="nt-view">
      <div class="nt-view-head"><div><h1>Access & Tokens</h1><p class="lc-muted">API tokens, users, and RBAC roles.</p></div></div>
      <div class="lc-panel"><h2>API & MCP tokens</h2>
        <form id="nt-tok-form" class="lc-inline-form"><input name="name" class="lc-input" placeholder="Token label" required /><input name="scopes" class="lc-input" value="*" /><button type="submit" class="lc-btn lc-btn-primary">Create token</button></form>
        <div id="nt-tok-reveal" class="lc-callout" hidden></div>
        <div class="lc-table-wrap"><table class="lc-table"><thead><tr><th>Label</th><th>Prefix</th><th>User</th><th>Scopes</th><th></th></tr></thead><tbody>${tokens.map((t: any) => `<tr data-tok-row="${esc(t.id)}"><td>${esc(t.name)}</td><td><code class="lc-code-inline">${esc(t.prefix)}...</code></td><td>${esc(t.email)}</td><td>${(t.scopes || []).map((s: string) => `<span class="nt-pill">${esc(s)}</span>`).join(' ')}</td><td><button type="button" class="lc-btn lc-btn-sm lc-btn-danger" data-del-tok="${esc(t.id)}">Revoke</button></td></tr>`).join('')}</tbody></table></div>
      </div>
      ${canUsers ? `<div class="lc-panel"><h2>Users</h2><form id="nt-user-form" class="lc-inline-form"><input name="name" class="lc-input" placeholder="Name" required /><input name="email" type="email" class="lc-input" placeholder="user@example.com" required /><input name="password" type="password" minlength="8" class="lc-input" placeholder="Password (8+)" required /><button type="submit" class="lc-btn lc-btn-primary">Add user</button></form><div class="lc-table-wrap"><table class="lc-table"><thead><tr><th>Name</th><th>Email</th><th>Roles</th><th></th></tr></thead><tbody>${users.map((u: any) => { const assigned: string[] = roleData.assignments?.[u.id] || (u.isOwner ? ['owner'] : ['editor']); return `<tr data-user-row="${esc(u.id)}"><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${canRoles && !u.isOwner ? `<input class="lc-input lc-input-sm" data-role-user="${esc(u.id)}" value="${esc(assigned.join(', '))}" />` : esc(assigned.join(', '))}</td><td>${!u.isOwner ? `<button type="button" class="lc-btn lc-btn-sm lc-btn-danger" data-del-user="${esc(u.id)}">Delete</button>` : 'owner'}</td></tr>`; }).join('')}</tbody></table></div></div>` : ''}
      ${canRoles ? `<div class="lc-panel"><h2>RBAC Roles</h2><form id="nt-role-form" class="lc-inline-form"><input name="id" class="lc-input" placeholder="role-id" required /><input name="name" class="lc-input" placeholder="Name" required /><input name="permissions" class="lc-input" placeholder="content.read, content.write" required /><button type="submit" class="lc-btn lc-btn-primary">Save role</button></form><div class="lc-table-wrap"><table class="lc-table"><thead><tr><th>Role</th><th>Permissions</th><th></th></tr></thead><tbody>${roles.map((r: any) => `<tr data-role-row="${esc(r.id)}"><td><strong>${esc(r.name)}</strong> <span class="lc-muted">${esc(r.id)}</span></td><td>${(r.permissions || []).map((p: string) => `<code class="lc-code-inline">${esc(p)}</code>`).join(' ')}</td><td>${!r.system ? `<button type="button" class="lc-btn lc-btn-sm lc-btn-danger" data-del-role="${esc(r.id)}">Delete</button>` : 'system'}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
    </div>`;
    const revokeTok = async (id: string) => {
      const tok = tokens.find((t) => t.id === id);
      const ok = await api.confirm({ title: 'Revoke token?', message: `Token "${tok?.name || id}" will stop working immediately.`, confirmLabel: 'Revoke', danger: true });
      if (!ok) return;
      await api.fetchJson(`/api/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' });
      api.toast('Revoked token');
      await renderAccessView();
    };
    const delUser = async (id: string) => {
      const u = users.find((x) => x.id === id);
      const ok = await api.confirm({ title: 'Delete user?', message: `Remove "${u?.email || id}" permanently?`, confirmLabel: 'Delete user', danger: true });
      if (!ok) return;
      await api.fetchJson(`/api/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
      api.toast('Deleted user');
      await renderAccessView();
    };
    const delRole = async (id: string) => {
      const r = roles.find((x) => x.id === id);
      const ok = await api.confirm({ title: 'Delete role?', message: `Delete role "${r?.name || id}"?`, confirmLabel: 'Delete role', danger: true });
      if (!ok) return;
      await api.fetchJson(`/api/roles/${encodeURIComponent(id)}`, { method: 'DELETE' });
      api.toast('Deleted role');
      await renderAccessView();
    };
    mainEl.querySelector('#nt-tok-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target as HTMLFormElement);
      const scopes = String(fd.get('scopes') || '*').split(',').map((s) => s.trim()).filter(Boolean);
      const res = await api.fetchJson('/api/tokens', { method: 'POST', body: JSON.stringify({ name: fd.get('name'), scopes }) });
      await renderAccessView();
      const reveal = mainEl.querySelector('#nt-tok-reveal') as HTMLElement;
      reveal.hidden = false;
      reveal.innerHTML = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span>Copy once: <code class="lc-code-inline">${esc(res.token.token)}</code></span><button type="button" class="lc-btn lc-btn-sm" id="nt-tok-copy">Copy token</button></div>`;
      reveal.querySelector('#nt-tok-copy')?.addEventListener('click', () => void api.copyText(res.token.token, 'Copied token'));
    });
    mainEl.querySelectorAll('[data-del-tok]').forEach((b) => b.addEventListener('click', () => void revokeTok(b.getAttribute('data-del-tok')!)));
    mainEl.querySelectorAll('[data-tok-row]').forEach((tr) => {
      const t = tokens.find((x) => x.id === tr.getAttribute('data-tok-row'));
      if (!t) return;
      api.bindContextMenu(tr, () => [
        { label: 'Copy prefix', icon: '📋', onSelect: () => void api.copyText(t.prefix, 'Copied token prefix') },
        { separator: true },
        { label: 'Revoke token', icon: '🗑', danger: true, onSelect: () => void revokeTok(t.id) },
      ], { skipSelector: 'button' });
    });
    mainEl.querySelector('#nt-user-form')?.addEventListener('submit', async (ev) => { ev.preventDefault(); const fd = new FormData(ev.target as HTMLFormElement); try { await api.fetchJson('/api/users', { method: 'POST', body: JSON.stringify({ name: fd.get('name'), email: fd.get('email'), password: fd.get('password') }) }); await renderAccessView(); } catch (err: any) { api.toast(err.message, true); } });
    mainEl.querySelectorAll('[data-del-user]').forEach((b) => b.addEventListener('click', () => void delUser(b.getAttribute('data-del-user')!)));
    mainEl.querySelectorAll('[data-user-row]').forEach((tr) => {
      const u = users.find((x) => x.id === tr.getAttribute('data-user-row'));
      if (!u) return;
      api.bindContextMenu(tr, () => [
        { label: 'Copy email', icon: '📋', onSelect: () => void api.copyText(u.email, 'Copied email') },
        !u.isOwner && { separator: true },
        !u.isOwner && { label: 'Delete user', icon: '🗑', danger: true, onSelect: () => void delUser(u.id) },
      ].filter(Boolean), { skipSelector: 'button, input' });
    });
    mainEl.querySelectorAll('[data-role-user]').forEach((inp) => inp.addEventListener('change', async () => { const uid = inp.getAttribute('data-role-user')!; const nextRoles = (inp as HTMLInputElement).value.split(',').map((s) => s.trim()).filter(Boolean); await api.fetchJson(`/api/users/${encodeURIComponent(uid)}/roles`, { method: 'PUT', body: JSON.stringify({ roles: nextRoles }) }); api.toast('Updated roles'); }));
    mainEl.querySelector('#nt-role-form')?.addEventListener('submit', async (ev) => { ev.preventDefault(); const fd = new FormData(ev.target as HTMLFormElement); const permissions = String(fd.get('permissions') || '').split(',').map((s) => s.trim()).filter(Boolean); await api.fetchJson('/api/roles', { method: 'POST', body: JSON.stringify({ id: fd.get('id'), name: fd.get('name'), permissions }) }); await renderAccessView(); });
    mainEl.querySelectorAll('[data-del-role]').forEach((b) => b.addEventListener('click', () => void delRole(b.getAttribute('data-del-role')!)));
    mainEl.querySelectorAll('[data-role-row]').forEach((tr) => {
      const r = roles.find((x) => x.id === tr.getAttribute('data-role-row'));
      if (!r) return;
      api.bindContextMenu(tr, () => [
        { label: 'Copy role ID', icon: '📋', onSelect: () => void api.copyText(r.id, 'Copied role ID') },
        !r.system && { separator: true },
        !r.system && { label: 'Delete role', icon: '🗑', danger: true, onSelect: () => void delRole(r.id) },
      ].filter(Boolean), { skipSelector: 'button' });
    });
  };

  // --- Create / Templates ---
  const openTemplateCreate = async () => {
    await api.openTemplatePicker({
      onSelect: async (tpl: any) => {
        const res = await api.fetchJson('/api/content', {
          method: 'POST',
          body: JSON.stringify({
            workspaceId: activeWorkspaceId,
            space: getById(selectedId)?.space || 'general',
            title: tpl.title || undefined,
            mediaType: tpl.mediaType || 'text/markdown',
            bodyText: tpl.bodyText ?? '',
            metadata: tpl.metadata || (tpl.icon ? { icon: tpl.icon } : {}),
          }),
        });
        selectedId = res.item.id;
        pageMode = 'edit';
        focusNewTitle = !tpl.title;
        closeMobileDrawer(false);
        await loadContentIndex();
        await selectView('pages');
      },
    });
  };

  const createPageQuick = async (opts?: { space?: string; parentId?: string }) => {
    try {
      const currentItem = getById(selectedId);
      const body: Record<string, unknown> = {
        workspaceId: activeWorkspaceId,
      };
      if (opts?.parentId) {
        body.metadata = { parentId: opts.parentId };
        if (opts.space) body.space = opts.space;
      } else {
        body.space = opts?.space || currentItem?.space || 'general';
      }
      const created = await api.fetchJson('/api/content', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      selectedId = created.item.id;
      pageMode = 'edit';
      focusNewTitle = true;
      closeMobileDrawer(false);
      await loadContentIndex();
      await selectView('pages');
    } catch (err: any) {
      api.toast(err.message, true);
    }
  };

  const selectView = async (view: ViewId) => {
    runExtCleanup();
    destroyEditor();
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
  root.querySelector('#nt-qf-open')?.addEventListener('click', () => api.openCommandPalette());
  const newBtn = root.querySelector('#nt-new-btn');
  newBtn?.addEventListener('click', () => void createPageQuick());
  if (newBtn && canWrite) {
    api.bindContextMenu(newBtn, () => [
      { label: 'Blank page', icon: '📄', shortcut: 'N', onSelect: () => void createPageQuick() },
      { label: 'From template…', icon: '✨', onSelect: () => void openTemplateCreate() },
    ]);
  }
  root.querySelector('#nt-tpl-btn')?.addEventListener('click', () => void openTemplateCreate());
  trashBtn?.addEventListener('click', () =>
    void api.openTrashDialog({
      workspaceId: activeWorkspaceId,
      onRestored: async (restored: any) => {
        if (restored?.id) selectedId = restored.id;
        pageMode = 'view';
        await loadContentIndex();
        await selectView('pages');
      },
    }),
  );

  const unbindFileDrop = canWrite
    ? api.bindFileDrop(
        root,
        async (files: any[]) => {
          let lastId = selectedId;
          for (const f of files) {
            const res = await api.fetchJson('/api/content', {
              method: 'POST',
              body: JSON.stringify({
                workspaceId: activeWorkspaceId,
                space: getById(selectedId)?.space || 'general',
                title: f.title,
                mediaType: f.mediaType,
                bodyText: f.text,
              }),
            });
            lastId = res.item.id;
          }
          selectedId = lastId;
          pageMode = 'view';
          api.toast(`Imported ${files.length} ${files.length === 1 ? 'file' : 'files'}`, { type: 'success' });
          await loadContentIndex();
          await selectView('pages');
        },
        { label: 'Drop files to import into workspace' },
      )
    : () => {};

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.isComposing || (ev as any).keyCode === 229) return;
    if ((ev.ctrlKey || ev.metaKey) && ev.key === '\\') {
      ev.preventDefault();
      if (isMobile()) {
        mobileOpen = !mobileOpen;
      } else {
        railCollapsed = !railCollapsed;
        try { localStorage.setItem('lc_notion_collapsed', railCollapsed ? '1' : '0'); } catch {}
      }
      syncSidebarState();
      return;
    }
    if (ev.key === 'Escape' && mobileOpen) {
      closeMobileDrawer(true);
      return;
    }
    if (document.querySelector('dialog[open]')) return;
    const target = ev.target as HTMLElement | null;
    if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const active = activeView === 'pages' ? getById(selectedId) : null;
    const key = ev.key.toLowerCase();
    if (key === 'e' && active && canWrite && pageMode !== 'edit') {
      ev.preventDefault();
      pageMode = 'edit';
      void renderPagesView();
    } else if (key === 'n' && canWrite) {
      ev.preventDefault();
      void createPageQuick();
    } else if (ev.key === 'F2' && active && canWrite && pageMode === 'view') {
      const titleEl = mainEl.querySelector('.nt-doc-title') as HTMLElement | null;
      if (titleEl) {
        ev.preventDefault();
        api.startInlineRename(titleEl, active.title, (next: string) => renamePage(active, next));
      }
    } else if (ev.key === 'Delete' && active && canDelete && pageMode === 'view') {
      ev.preventDefault();
      void deletePage(active);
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
    if (next) applySpaceChange(next, false);
  };
  const onSpacesUpdated = () => {
    void loadSpaces();
  };
  const onTrashChanged = () => void refreshTrashCount();
  const onOpenContent = (ev: Event) => {
    const detail = (ev as CustomEvent)?.detail;
    if (!detail?.item?.id) return;
    selectedId = detail.item.id;
    pageMode = detail.edit ? 'edit' : 'view';
    void loadContentIndex().then(() => selectView('pages'));
  };
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === 'lc_active_space' && ev.newValue) applySpaceChange(ev.newValue, false);
  };
  root.querySelector('#nt-space-switcher')?.addEventListener('change', (ev) => {
    const targetId = (ev.target as HTMLSelectElement).value;
    applySpaceChange(targetId, true);
  });
  const unsubCreated = api.onEvent('content:created', () => void loadContentIndex());
  const unsubUpdated = api.onEvent('content:updated', () => void loadContentIndex());
  const unsubDeleted = api.onEvent('content:deleted', () => void loadContentIndex());
  const unsubPatch = api.registerContentPatchHandler?.((id: string, updated: any) => {
    const idx = items.findIndex((i) => i.id === id);
    if (idx >= 0) items[idx] = { ...items[idx], ...updated };
  });
  const unsubSearch = api.registerSearchProvider?.({
    id: 'pages',
    label: 'Pages',
    search: async (q: string) => {
      const needle = q.trim().toLowerCase();
      const matches = (needle
        ? items.filter((it) => `${it.title} ${it.space} ${it.slug} ${it.bodyText || ''} ${it.mediaType}`.toLowerCase().includes(needle))
        : items
      ).slice(0, 14);
      return matches.map((p: any) => ({
        id: `page:${p.id}`,
        group: 'Pages',
        label: p.title,
        subtitle: `${p.space}/${p.slug} · ${p.mediaType}`,
        icon: getIcon(p),
        run: () => {
          selectedId = p.id;
          pageMode = 'view';
          closeMobileDrawer(false);
          void selectView('pages');
        },
      }));
    },
  });
  const commandUnsubs = [
    api.registerCommand?.({ id: 'nt:new-page', group: 'Create', label: 'New page', shortcut: 'N', icon: '＋', requiresPermission: 'content.write', run: () => void createPageQuick() }),
    api.registerCommand?.({ id: 'nt:new-subpage', group: 'Create', label: 'New subpage under current', icon: '↳', requiresPermission: 'content.write', when: () => activeView === 'pages' && Boolean(getById(selectedId)), run: () => { const cur = getById(selectedId); if (cur) void createPageQuick({ space: cur.space, parentId: cur.id }); } }),
    api.registerCommand?.({ id: 'nt:edit-page', group: 'Page', label: 'Edit current page', shortcut: 'E', icon: '✎', requiresPermission: 'content.write', when: () => activeView === 'pages' && Boolean(getById(selectedId)), run: () => { pageMode = 'edit'; void renderPagesView(); } }),
    api.registerCommand?.({ id: 'nt:dup-page', group: 'Page', label: 'Duplicate current page', icon: '⧉', requiresPermission: 'content.write', when: () => activeView === 'pages' && Boolean(getById(selectedId)), run: () => { const cur = getById(selectedId); if (cur) void duplicatePage(cur); } }),
    api.registerCommand?.({ id: 'nt:move-page', group: 'Page', label: 'Move current page…', icon: '↗', requiresPermission: 'content.write', when: () => activeView === 'pages' && Boolean(getById(selectedId)), run: () => { const cur = getById(selectedId); if (cur) void movePage(cur); } }),
    api.registerCommand?.({ id: 'nt:fav-toggle', group: 'Page', label: 'Toggle favorite', icon: '★', when: () => activeView === 'pages' && Boolean(getById(selectedId)), run: () => { const cur = getById(selectedId); if (cur) toggleFavorite(cur.id); } }),
    api.registerCommand?.({ id: 'nt:outline-toggle', group: 'View', label: 'Toggle outline', icon: '☰', when: () => activeView === 'pages', run: () => { showToc = !showToc; try { localStorage.setItem('lc_notion_toc', showToc ? '1' : '0'); } catch {} void renderPagesView(); } }),
    api.registerCommand?.({ id: 'nt:wide-toggle', group: 'View', label: 'Toggle wide mode', icon: '↔', when: () => activeView === 'pages', run: () => { wideMode = !wideMode; try { localStorage.setItem('lc_notion_wide', wideMode ? '1' : '0'); } catch {} mainEl.querySelector('.nt-doc-shell')?.classList.toggle('is-wide', wideMode); renderTopbar(getById(selectedId)); } }),
    api.registerCommand?.({ id: 'nt:props-toggle', group: 'View', label: 'Toggle properties', icon: 'ℹ', when: () => activeView === 'pages', run: () => { showProps = !showProps; void renderPagesView(); } }),
  ].filter(Boolean);

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize);
  window.addEventListener('lc:theme-change', onThemeChange);
  window.addEventListener('lc:ui-meta', onUiMeta);
  window.addEventListener('lc:plugins-reloaded', onPluginsReloaded);
  window.addEventListener('lc:space-change', onSpaceChange);
  window.addEventListener('lc:spaces-updated', onSpacesUpdated);
  window.addEventListener('lc:trash-changed', onTrashChanged);
  window.addEventListener('lc:open-content', onOpenContent);
  window.addEventListener('storage', onStorage);
  api.setNavigator((id: string) => {
    if (['pages', 'marketplace', 'mcp', 'access', 'ui'].includes(id)) void selectView(id as ViewId);
    else void selectView(`ext:${id}`);
  });

  syncSidebarState();
  await loadSpaces();
  await loadContentIndex();
  await selectView('pages');

  return () => {
    runExtCleanup();
    destroyEditor();
    unbindFileDrop();
    unsubCreated();
    unsubUpdated();
    unsubDeleted();
    unsubPatch?.();
    unsubSearch?.();
    for (const u of commandUnsubs) if (typeof u === 'function') u();
    api.setNavigator(null);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('lc:theme-change', onThemeChange);
    window.removeEventListener('lc:ui-meta', onUiMeta);
    window.removeEventListener('lc:plugins-reloaded', onPluginsReloaded);
    window.removeEventListener('lc:space-change', onSpaceChange);
    window.removeEventListener('lc:spaces-updated', onSpacesUpdated);
    window.removeEventListener('lc:trash-changed', onTrashChanged);
    window.removeEventListener('lc:open-content', onOpenContent);
    window.removeEventListener('storage', onStorage);
  };
}
