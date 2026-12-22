type ViewId = 'pages' | 'ui' | 'marketplace' | 'mcp' | 'access' | `ext:${string}`;

const BUILTIN_NAV_IDS = new Set(['pages', 'marketplace', 'mcp', 'access']);
const MOBILE_QUERY = '(max-width: 820px)';

export async function mountShell(root: HTMLElement, api: any) {
  const esc = (v: unknown) => api.esc(v);

  const inferMediaType = (bodyText: string): { mediaType: string; label: string } => {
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
  };

  let activeView: ViewId = 'pages';
  let pageMode: 'view' | 'edit' | 'revisions' = 'view';
  let selectedId: string | null = null;
  let focusNewTitle = false;
  let items: any[] = [];
  let renderers: any[] = [];
  let workspaces: Array<{ id: string; name: string }> = [{ id: 'experimenting', name: 'Experimenting' }];
  let activeWorkspaceId = 'experimenting';
  let treeFilter = '';
  let railCollapsed = false;
  let mobileOpen = false;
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
  const getById = (id: string | null | undefined) => (id ? items.find((i) => i.id === id) || null : null);
  const getDescendantIds = (rootId: string): Set<string> => {
    const out = new Set<string>([rootId]);
    let added = true;
    while (added) {
      added = false;
      for (const it of items) {
        const pid = String(it.metadata?.parentId || '');
        if (pid && out.has(pid) && !out.has(it.id)) {
          out.add(it.id);
          added = true;
        }
      }
    }
    return out;
  };

  try {
    railCollapsed = localStorage.getItem('lc_pp_collapsed') === '1';
    activeWorkspaceId = localStorage.getItem('lc_active_space') || 'experimenting';
  } catch {
    // ignore
  }

  const getActiveSpaceName = () => {
    const match = workspaces.find((s) => s.id === activeWorkspaceId);
    return match?.name || activeWorkspaceId;
  };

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
              ${canWrite ? `<div class="pp-new-group"><button type="button" class="pp-btn" id="pp-new-btn">+ NEW</button><button type="button" class="pp-btn" id="pp-tpl-btn" title="New from template" aria-label="New from template">[TPL]</button></div>` : ''}
            </div>
            <input id="pp-filter" class="pp-input" type="search" placeholder="filter..." aria-label="Filter documents" />
            <div id="pp-tree"></div>
          </div>
          <div class="pp-rail-sec">
            <button type="button" class="pp-nav-btn" id="pp-trash-btn"><span>[TRASH]</span><span id="pp-trash-count" class="pp-trash-count"></span></button>
          </div>
          <div class="pp-rail-foot" id="pp-status"></div>
        </aside>
        <main id="pp-main" class="pp-main" tabindex="-1"></main>
      </div>
      <datalist id="pp-mt-list"></datalist>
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
  const trashBtn = root.querySelector('#pp-trash-btn') as HTMLButtonElement | null;
  const trashCountEl = root.querySelector('#pp-trash-count') as HTMLElement | null;
  const capCountEl = root.querySelector('#pp-cap-count') as HTMLElement;
  const backdropEl = root.querySelector('#pp-backdrop') as HTMLElement;
  const mtList = root.querySelector('#pp-mt-list') as HTMLElement;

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

  const refreshTrashCount = async () => {
    const data = await api.fetchJson(`/api/content/trash?workspace=${encodeURIComponent(activeWorkspaceId)}`).catch(() => ({ items: [] }));
    trashCount = (data.items || []).length;
    if (trashCountEl) trashCountEl.textContent = trashCount > 0 ? `(${trashCount})` : '';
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
    { label: 'Open', icon: '>', onSelect: () => { selectedId = item.id; pageMode = 'view'; closeMobileDrawer(false); void selectView('pages'); } },
    canWrite && { label: 'Edit', icon: '✎', shortcut: 'E', onSelect: () => { selectedId = item.id; pageMode = 'edit'; closeMobileDrawer(false); void selectView('pages'); } },
    canWrite && renameTarget && { label: 'Rename', icon: 'I', shortcut: 'F2', onSelect: () => api.startInlineRename(renameTarget, item.title, (next: string) => renamePage(item, next)) },
    canWrite && { label: 'Add subpage', icon: '+', onSelect: () => void createPageQuick({ space: item.space, parentId: item.id }) },
    canWrite && { label: 'Duplicate', icon: '⧉', onSelect: () => void duplicatePage(item) },
    canWrite && { label: 'Move to…', icon: '↗', onSelect: () => void movePage(item) },
    { separator: true },
    { label: 'Copy reference', icon: '[]', onSelect: () => void api.copyText(`${item.workspaceId || activeWorkspaceId}/${item.space}/${item.slug}`, 'Copied page reference') },
    canDelete && { separator: true },
    canDelete && { label: 'Move to Trash', icon: '×', shortcut: 'Del', danger: true, onSelect: () => void deletePage(item) },
  ].filter(Boolean);

  const bindNavCtx = (btn: Element, viewId: string) => {
    api.bindContextMenu(btn, () => [
      { label: 'Open', icon: '>', onSelect: () => { closeMobileDrawer(false); void selectView(viewId as ViewId); } },
      { label: 'Copy section ID', icon: '[]', onSelect: () => void api.copyText(viewId, 'Copied section ID') },
      { separator: true },
      { label: 'Open Trash', icon: '×', onSelect: () => void api.openTrashDialog({ workspaceId: activeWorkspaceId, onRestored: async (it: any) => { if (it?.id) selectedId = it.id; await loadContentIndex(); await selectView('pages'); } }) },
      { label: api.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', icon: '◐', onSelect: () => { api.toggleTheme(); renderTopbar(); } },
    ]);
  };

  const renderTopbar = () => {
    const searchBtn = `<button type="button" class="pp-btn" id="pp-search-btn" title="Search & commands (Ctrl+K)" aria-label="Search & commands">[<span class="pp-kbd-hide">SEARCH Ctrl+K</span><span class="pp-kbd-show">/</span>]</button>`;
    const spaceSwitcher = `<select id="pp-space-switcher" class="pp-select pp-select-compact pp-space-select" aria-label="Active space">${workspaces
      .map(
        (s) =>
          `<option value="${esc(s.id)}" ${s.id === activeWorkspaceId ? 'selected' : ''}>${esc(s.name)}</option>`,
      )
      .join('')}</select>`;
    const uiModules: any[] = api.uiModules || [];
    const canSwitch = api.hasPermission('plugins.write') && uiModules.length > 1;
    const switcher = canSwitch
      ? `<select id="pp-ui-switcher" class="pp-select pp-select-compact pp-ui-select" aria-label="Switch UI shell">${uiModules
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
    topRightEl.innerHTML = `${searchBtn}${spaceSwitcher}${switcher}<button type="button" class="pp-btn" id="pp-theme-btn" aria-label="Toggle color theme">${themeLabel}</button>${userLabel}${outBtn}`;

    topRightEl.querySelector('#pp-search-btn')?.addEventListener('click', () => api.openCommandPalette());
    topRightEl.querySelector('#pp-space-switcher')?.addEventListener('change', (ev) => {
      const targetId = (ev.target as HTMLSelectElement).value;
      applySpaceChange(targetId, true);
    });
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
        return `<button type="button" class="pp-nav-btn ${activeView === vid ? 'is-active' : ''}" data-view="${esc(vid)}" ${activeView === vid ? 'aria-current="page"' : ''}><span>${activeView === vid ? '> ' : '  '}${esc(n.label)}</span></button>`;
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
      const emptyMsg = q
        ? '(empty)'
        : `&lt;&lt;empty&gt;&gt; Space &quot;${esc(getActiveSpaceName())}&quot; is empty.`;
      treeEl.innerHTML = `<div class="lc-muted" style="font-size:11px;padding:6px 0">${emptyMsg}</div>`;
      return;
    }

    const bySpace = new Map<string, any[]>();
    for (const it of filtered) {
      const sp = it.space || 'general';
      const arr = bySpace.get(sp) || [];
      arr.push(it);
      bySpace.set(sp, arr);
    }

    const renderNode = (
      node: any,
      childrenMap: Map<string, any[]>,
      depth: number,
      isLast: boolean,
      visited: Set<string>,
    ): string => {
      if (visited.has(node.id)) return '';
      visited.add(node.id);
      const kids = (childrenMap.get(node.id) || []).slice().sort((a, b) => (a.title || '').localeCompare(b.title || ''));
      const glyph = isLast ? '└── ' : '├── ';
      const active = activeView === 'pages' && node.id === selectedId;
      const padStyle = depth > 0 ? ` style="padding-left:${4 + Math.min(depth, 5) * 12}px"` : '';
      let html = `<div class="pp-tree-item ${active ? 'is-active' : ''}" data-node-item="${esc(node.id)}" draggable="${canWrite ? 'true' : 'false'}">
        <button type="button" class="pp-tree-row ${active ? 'is-active' : ''}" data-item="${esc(node.id)}" title="${esc(node.title)} (${esc(node.mediaType)})"${padStyle}>
          <span class="pp-tree-glyph">${glyph}</span>
          <span class="pp-tree-label">${esc(node.title)}</span>
        </button>
        <div class="pp-tree-actions">
          <button type="button" class="pp-tree-more" data-more="${esc(node.id)}" title="Actions for ${esc(node.title)}" aria-label="Actions for ${esc(node.title)}">⋯</button>
          ${canWrite ? `<button type="button" class="pp-tree-add" data-add-child="${esc(node.id)}" data-space="${esc(node.space)}" title="New subpage under ${esc(node.title)}" aria-label="New subpage under ${esc(node.title)}">+</button>` : ''}
        </div>
      </div>`;
      kids.forEach((kid, idx) => {
        html += renderNode(kid, childrenMap, depth + 1, idx === kids.length - 1, visited);
      });
      return html;
    };

    const sortedSpaces = [...bySpace.entries()].sort(([a], [b]) => a.localeCompare(b));
    treeEl.innerHTML = sortedSpaces
      .map(([sp, list]) => {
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
        roots.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
        const visited = new Set<string>();
        return `<div class="pp-tree-group">
          <div class="pp-tree-space" data-space-head="${esc(sp)}">
            <span class="pp-tree-space-label">[${esc(sp)}] (${list.length})</span>
            <div class="pp-tree-actions">
              <button type="button" class="pp-tree-more" data-space-more="${esc(sp)}" title="Folder actions for ${esc(sp)}" aria-label="Folder actions for ${esc(sp)}">⋯</button>
              ${canWrite ? `<button type="button" class="pp-tree-add" data-add-space="${esc(sp)}" title="New page in ${esc(sp)}" aria-label="New page in ${esc(sp)}">+</button>` : ''}
            </div>
          </div>
          ${roots.map((r, idx) => renderNode(r, childrenMap, 0, idx === roots.length - 1, visited)).join('')}
        </div>`;
      })
      .join('');

    treeEl.querySelectorAll('[data-space-head]').forEach((head) => {
      const sp = head.getAttribute('data-space-head')!;
      const menu = () => [
        canWrite && { label: `New page in [${sp}]`, icon: '+', onSelect: () => void createPageQuick({ space: sp }) },
        { label: 'Copy folder name', icon: '[]', onSelect: () => void api.copyText(sp, 'Copied folder name') },
      ].filter(Boolean);
      api.bindContextMenu(head, menu, { skipSelector: 'button' });
      head.querySelector('[data-space-more]')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        api.showContextMenu(ev.currentTarget as Element, menu(), { alignEnd: true });
      });
      if (canWrite) {
        head.addEventListener('dragover', (ev) => {
          if (!dragItemId) return;
          ev.preventDefault();
          head.classList.add('is-drop-target');
        });
        head.addEventListener('dragleave', () => head.classList.remove('is-drop-target'));
        head.addEventListener('drop', async (ev) => {
          ev.preventDefault();
          head.classList.remove('is-drop-target');
          const id = dragItemId;
          dragItemId = null;
          if (!id) return;
          const moving = getById(id);
          if (!moving) return;
          try {
            await api.fetchJson('/api/content/bulk-move', {
              method: 'POST',
              body: JSON.stringify({ ids: [id], workspaceId: activeWorkspaceId, space: sp, parentId: null }),
            });
            api.toast(`Moved "${moving.title}" to [${sp}]`);
            await loadContentIndex();
            if (activeView === 'pages' && selectedId === id) await renderPagesView();
          } catch (err: any) {
            api.toast(err.message, true);
          }
        });
      }
    });

    treeEl.querySelectorAll('[data-node-item]').forEach((row) => {
      const id = row.getAttribute('data-node-item')!;
      const node = getById(id);
      if (!node) return;
      const labelEl = row.querySelector('.pp-tree-label') as HTMLElement | null;
      api.bindContextMenu(row, () => buildPageMenu(node, labelEl), { skipSelector: 'button.pp-tree-more, button.pp-tree-add' });
      row.querySelector('[data-more]')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        api.showContextMenu(ev.currentTarget as Element, buildPageMenu(node, labelEl), { alignEnd: true });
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
          if (!dragItemId || dragItemId === id || getDescendantIds(dragItemId).has(id)) return;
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
          if (!movingId || movingId === id || getDescendantIds(movingId).has(id)) return;
          const moving = getById(movingId);
          if (!moving) return;
          try {
            await api.fetchJson('/api/content/bulk-move', {
              method: 'POST',
              body: JSON.stringify({ ids: [movingId], workspaceId: activeWorkspaceId, space: node.space, parentId: id }),
            });
            api.toast(`Nested "${moving.title}" under "${node.title}"`);
            await loadContentIndex();
            if (activeView === 'pages' && selectedId === movingId) await renderPagesView();
          } catch (err: any) {
            api.toast(err.message, true);
          }
        });
      }
    });

    treeEl.querySelectorAll('[data-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedId = btn.getAttribute('data-item');
        pageMode = 'view';
        closeMobileDrawer(false);
        void selectView('pages');
      });
    });
    treeEl.querySelectorAll('[data-add-space]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        void createPageQuick({ space: btn.getAttribute('data-add-space') || 'general' });
      });
    });
    treeEl.querySelectorAll('[data-add-child]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        void createPageQuick({
          parentId: btn.getAttribute('data-add-child') || undefined,
          space: btn.getAttribute('data-space') || undefined,
        });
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
    renderTopbar();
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
      renderTree();
      renderNav();
      void refreshTrashCount();
    } catch (err: any) {
      treeEl.innerHTML = `<div class="lc-error">${esc(err.message)}</div>`;
    }
  };

  // --- Views ---
  const renderPagesView = async () => {
    destroyEditor();
    crumbEl.textContent = 'pages';
    if (!selectedId) {
      mainEl.innerHTML = `<div class="pp-empty"><p>&lt;&lt;empty&gt;&gt; Space &quot;${esc(getActiveSpaceName())}&quot; is empty.</p>${canWrite ? `<div class="pp-toolbar" style="justify-content:center;margin-top:8px"><button type="button" class="pp-btn pp-btn-solid" id="pp-empty-new">+ NEW DOCUMENT</button><button type="button" class="pp-btn" id="pp-empty-tpl">[TPL] TEMPLATE</button></div>` : ''}</div>`;
      mainEl.querySelector('#pp-empty-new')?.addEventListener('click', () => void createPageQuick());
      mainEl.querySelector('#pp-empty-tpl')?.addEventListener('click', () => void openTemplateCreate());
      return;
    }

    const data = await api.fetchJson(`/api/content/${encodeURIComponent(selectedId)}`);
    const item = data.item;
    const links: any[] = data.links || [];
    const idxMatch = items.findIndex((i) => i.id === item.id);
    if (idxMatch >= 0) items[idxMatch] = item;
    else items.push(item);

    const parentId = item.metadata?.parentId ? String(item.metadata.parentId) : '';
    const parentItem = parentId ? items.find((i) => i.id === parentId) || null : null;
    const children = items
      .filter((i) => i.id !== item.id && String(i.metadata?.parentId || '') === item.id)
      .sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    crumbEl.textContent = `${item.space} / ${item.slug}`;

    mainEl.innerHTML = `
      <div class="pp-box">
        <div class="pp-box-head">
          <div style="min-width:0">
            <div class="pp-stereotype">&lt;&lt;${esc(item.mediaType)}&gt;&gt;</div>
            <h1 class="pp-doc-title" ${canWrite ? 'data-editable="1" title="Double-click to rename"' : ''}>${esc(item.title)}</h1>
          </div>
          <div class="pp-toolbar">
            <button type="button" class="pp-btn ${pageMode === 'view' ? 'is-active' : ''}" data-mode="view">[VIEW]</button>
            ${canWrite ? `<button type="button" class="pp-btn ${pageMode === 'edit' ? 'is-active' : ''}" data-mode="edit">[EDIT]</button>` : ''}
            <button type="button" class="pp-btn ${pageMode === 'revisions' ? 'is-active' : ''}" data-mode="revisions">[HISTORY]</button>
            ${canWrite ? `<button type="button" class="pp-btn" id="pp-dup-btn">[DUP]</button>` : ''}
            ${canDelete ? `<button type="button" class="pp-btn pp-btn-dashed" id="pp-del-btn">[DEL]</button>` : ''}
            <button type="button" class="pp-btn" id="pp-doc-more" aria-label="Document actions">[⋯]</button>
          </div>
        </div>
        <div class="pp-box-meta">
          <span>space=${esc(item.space)}</span>
          ${parentItem ? `<span>parent=<button type="button" class="pp-link-btn" data-jump="${esc(parentItem.id)}">${esc(parentItem.title)}</button></span>` : ''}
          <span>slug=${esc(item.slug)}</span>
          <span>v${item.version}</span>
          <span>updated=${esc(new Date(item.updatedAt).toLocaleString())}</span>
          ${item.updatedBy ? `<span>by=${esc(item.updatedBy)}</span>` : ''}
        </div>
        <div class="pp-box-body" id="pp-doc-body"></div>
      </div>
    `;

    const docTitleEl = mainEl.querySelector('.pp-doc-title') as HTMLElement | null;
    if (canWrite) {
      docTitleEl?.addEventListener('dblclick', () => {
        api.startInlineRename(docTitleEl, item.title, (next: string) => renamePage(item, next));
      });
    }

    mainEl.querySelectorAll('[data-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedId = btn.getAttribute('data-jump');
        pageMode = 'view';
        renderTree();
        void renderPagesView();
      });
    });

    mainEl.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pageMode = btn.getAttribute('data-mode') as any;
        void renderPagesView();
      });
    });

    mainEl.querySelector('#pp-dup-btn')?.addEventListener('click', () => void duplicatePage(item));
    mainEl.querySelector('#pp-del-btn')?.addEventListener('click', () => void deletePage(item));
    mainEl.querySelector('#pp-doc-more')?.addEventListener('click', (ev) => {
      api.showContextMenu(ev.currentTarget as Element, buildPageMenu(item, pageMode === 'view' ? docTitleEl : null), { alignEnd: true });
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
              return `<li data-rel-id="${esc(targetId)}">${dir} [${esc(l.relation_type)}] <button type="button" class="pp-link-btn" data-jump="${esc(targetId)}">${esc(targetTitle)}</button></li>`;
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
        linksDiv.querySelectorAll('[data-rel-id]').forEach((li) => {
          const tid = li.getAttribute('data-rel-id')!;
          const linked = getById(tid);
          api.bindContextMenu(li, () => linked ? buildPageMenu(linked) : [
            { label: 'Open', icon: '>', onSelect: () => { selectedId = tid; pageMode = 'view'; renderTree(); void renderPagesView(); } },
            { label: 'Copy ID', icon: '[]', onSelect: () => void api.copyText(tid, 'Copied ID') },
          ]);
        });
        docBody.appendChild(linksDiv);
      }

      const subDiv = document.createElement('div');
      subDiv.className = 'pp-subpages';
      subDiv.innerHTML = `<div class="pp-subpages-head">
          <span class="pp-stereotype">&lt;&lt;subpages&gt;&gt;${children.length > 0 ? ` (${children.length})` : ''}</span>
          ${canWrite ? `<button type="button" class="pp-btn" id="pp-add-subpage">[+ SUBPAGE]</button>` : ''}
        </div>${
          children.length > 0
            ? `<ul class="pp-subpages-list">${children
                .map(
                  (c) =>
                    `<li data-sub-id="${esc(c.id)}">├── <button type="button" class="pp-link-btn" data-jump="${esc(c.id)}">${esc(c.title)}</button> <span class="pp-stereotype">${esc(c.mediaType)}</span></li>`,
                )
                .join('')}</ul>`
            : ''
        }`;
      subDiv.querySelector('#pp-add-subpage')?.addEventListener('click', () => {
        void createPageQuick({ parentId: item.id, space: item.space });
      });
      subDiv.querySelectorAll('[data-jump]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedId = btn.getAttribute('data-jump');
          pageMode = 'view';
          renderTree();
          void renderPagesView();
        });
      });
      subDiv.querySelectorAll('[data-sub-id]').forEach((li) => {
        const sub = getById(li.getAttribute('data-sub-id'));
        if (sub) api.bindContextMenu(li, () => buildPageMenu(sub));
      });
      docBody.appendChild(subDiv);

      if (item.metadata && Object.keys(item.metadata).length > 0) {
        const det = document.createElement('details');
        det.className = 'pp-meta-toggle';
        det.innerHTML = `<summary>&lt;&lt;metadata&gt;&gt; (${Object.keys(item.metadata).length} keys)</summary><pre>${esc(JSON.stringify(item.metadata, null, 2))}</pre>`;
        docBody.appendChild(det);
      }
    } else if (pageMode === 'edit') {
      const descendants = getDescendantIds(item.id);
      const parentOptions = items
        .filter((i) => !descendants.has(i.id))
        .sort((a, b) => a.space.localeCompare(b.space) || (a.title || '').localeCompare(b.title || ''));
      const folders = [...new Set(['general', item.space, ...items.map((i) => i.space).filter(Boolean)])];
      const isFreshUntitled = item.version === 1 && item.title === 'Untitled' && !(item.bodyText || '').trim();

      activeEditor = api.createEditor(docBody, {
        item: isFreshUntitled ? { ...item, title: '' } : item,
        workspaces,
        folders,
        pages: parentOptions,
        autofocus: focusNewTitle || true,
        saveLabel: '[SAVE]',
        cancelLabel: '[CANCEL]',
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
            api.toast(detectedLabel ? `Saved (detected ${detectedLabel})` : 'Saved', { type: 'success' });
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
      docBody.innerHTML = revs.length
        ? revs
            .map(
              (r, idx) => `<div class="pp-box">
                <div class="pp-box-head">
                  <div><strong>v${r.version}</strong> ${esc(r.title)} <span class="pp-stereotype">${esc(r.mediaType)}</span></div>
                  <div class="pp-toolbar">
                    <span class="pp-stereotype">${esc(r.author || 'unknown')} @ ${esc(new Date(r.createdAt).toLocaleString())}</span>
                    ${idx > 0 && canWrite ? `<button type="button" class="pp-btn" data-restore="${esc(idx)}">[RESTORE]</button>` : idx === 0 ? '<span class="pp-badge pp-badge-solid">[CURRENT]</span>' : ''}
                  </div>
                </div>
                <div class="pp-box-body" style="padding:10px 12px">
                  ${r.note ? `<div style="margin-bottom:6px;font-size:11.5px">note: ${esc(r.note)}</div>` : ''}
                  <pre class="lc-pre">${esc((r.bodyText || '').slice(0, 700))}</pre>
                </div>
              </div>`,
            )
            .join('')
        : `<div class="pp-empty">(no revisions)</div>`;
      docBody.querySelectorAll('[data-restore]').forEach((btn) =>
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
    mainEl.querySelectorAll('.pp-card').forEach((card, i) => {
      const m = modules[i];
      if (!m) return;
      api.bindContextMenu(card, () => [
        canWrite && m.enabled && !m.active && { label: 'Preview 15s', icon: '>', onSelect: () => void api.previewUi(m.id, 15).catch((err: any) => api.toast(err.message, true)) },
        { label: 'Copy module ID', icon: '[]', onSelect: () => void api.copyText(m.id, 'Copied UI module ID') },
      ].filter(Boolean));
    });
  };

  const renderMarketplaceView = async () => {
    crumbEl.textContent = 'marketplace';
    let tab: 'installed' | 'marketplace' | 'capabilities' | 'graph' | 'logs' = 'installed';
    let filterText = '';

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
          <div class="pp-filter-row">
            <div class="pp-tabs" role="tablist" style="margin-bottom:0;border-bottom:0;padding-bottom:0">
              ${(['installed', 'marketplace', 'capabilities', 'graph', 'logs'] as const)
                .map(
                  (t) =>
                    `<button type="button" role="tab" class="pp-btn ${t === tab ? 'is-active' : ''}" data-tab="${t}">[${t.toUpperCase()}]</button>`,
                )
                .join('')}
            </div>
            <input id="pp-mp-filter" class="pp-input" type="search" placeholder="filter plugins, caps, logs..." aria-label="Filter marketplace view" style="margin-left:auto" />
          </div>
          <div id="pp-mp-body" style="margin-top:10px">loading...</div>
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
            <span class="pp-stereotype" style="margin-right:auto">Ctrl+S to save</span>
            <button type="button" class="pp-btn" id="pp-mp-cancel">[CANCEL]</button>
            <button type="submit" class="pp-btn pp-btn-solid">[SAVE & RELOAD]</button>
          </div>
        </form>
      </dialog>
    `;

    const mpBody = mainEl.querySelector('#pp-mp-body') as HTMLElement;
    const filterInp = mainEl.querySelector('#pp-mp-filter') as HTMLInputElement;
    const dialog = mainEl.querySelector('#pp-mp-dialog') as HTMLDialogElement;
    const form = mainEl.querySelector('#pp-mp-form') as HTMLFormElement;
    const edTitle = mainEl.querySelector('#pp-mp-ed-title') as HTMLElement;
    const edErr = mainEl.querySelector('#pp-mp-err') as HTMLElement;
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
      const q = filterText.trim().toLowerCase();

      if (tab === 'installed') {
        const data = await api.fetchJson('/api/kernel/plugins');
        const plugins: any[] = (data.plugins || []).filter((p: any) =>
          !q || `${p.id} ${p.manifest.name} ${p.manifest.category} ${p.status} ${(p.manifest.provides || []).map((c: any) => c.capability).join(' ')}`.toLowerCase().includes(q),
        );
        mpBody.innerHTML = `<div class="pp-table-wrap"><table class="pp-table">
          <thead><tr><th>Plugin</th><th>Cat</th><th>Status</th><th>Provides</th><th>Actions</th></tr></thead>
          <tbody>${plugins
            .map(
              (p) => `<tr data-plugin-id="${esc(p.id)}">
                <td><strong>${esc(p.manifest.name)}</strong> v${esc(p.manifest.version)}<div class="pp-stereotype">${esc(p.id)} · rev ${p.revision}</div>${p.error ? `<div class="lc-error" style="margin-top:4px;padding:4px">${esc(p.error)}</div>` : ''}</td>
                <td>${esc(p.manifest.category)}</td>
                <td><span class="pp-badge ${p.status === 'active' ? 'pp-badge-solid' : 'pp-badge-dashed'}">[${esc(p.status.toUpperCase())}]</span></td>
                <td>${(p.manifest.provides || []).map((c: any) => esc(c.capability)).join(', ') || '-'}</td>
                <td><div class="pp-toolbar">
                  <button type="button" class="pp-btn" data-act="edit" data-id="${esc(p.id)}">EDIT</button>
                  <button type="button" class="pp-btn" data-act="reload" data-id="${esc(p.id)}">RLD</button>
                  <button type="button" class="pp-btn" data-act="${p.enabled ? 'disable' : 'enable'}" data-id="${esc(p.id)}">${p.enabled ? 'OFF' : 'ON'}</button>
                  ${!p.manifest.system ? `<button type="button" class="pp-btn pp-btn-dashed" data-act="delete" data-id="${esc(p.id)}">DEL</button>` : ''}
                  <button type="button" class="pp-btn" data-plugin-more="${esc(p.id)}" aria-label="More actions">⋯</button>
                </div></td>
              </tr>`,
            )
            .join('')}</tbody>
        </table></div>`;
        mpBody.querySelectorAll('[data-act]').forEach((btn) =>
          btn.addEventListener('click', () => void runPluginAction(btn.getAttribute('data-id')!, btn.getAttribute('data-act')!)),
        );
        mpBody.querySelectorAll('[data-plugin-id]').forEach((tr) => {
          const p = plugins.find((x) => x.id === tr.getAttribute('data-plugin-id'));
          if (!p) return;
          const menu = () => [
            { label: 'Edit plugin', icon: '✎', onSelect: () => void runPluginAction(p.id, 'edit') },
            { label: 'Reload', icon: '↻', onSelect: () => void runPluginAction(p.id, 'reload') },
            { label: p.enabled ? 'Disable' : 'Enable', icon: p.enabled ? '⏸' : '>', onSelect: () => void runPluginAction(p.id, p.enabled ? 'disable' : 'enable') },
            { label: 'Copy plugin ID', icon: '[]', onSelect: () => void api.copyText(p.id, 'Copied plugin ID') },
            !p.manifest.system && { separator: true },
            !p.manifest.system && { label: 'Delete plugin', icon: '×', danger: true, onSelect: () => void runPluginAction(p.id, 'delete') },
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
        mpBody.innerHTML = `<div class="pp-grid">${list
          .map(
            (m) => `<div class="pp-card" data-mp-card="${esc(m.id)}">
              <div class="pp-card-head"><strong>${esc(m.name)} v${esc(m.version)}</strong><div class="pp-toolbar"><span class="pp-badge">${esc(m.category)}</span><button type="button" class="pp-btn" data-mp-more="${esc(m.id)}" aria-label="Actions">⋯</button></div></div>
              <div style="font-size:12px">${esc(m.description)}</div>
              <div class="pp-stereotype">provides: ${(m.provides || []).map((c: any) => esc(c.capability)).join(', ') || 'none'}</div>
              <div class="pp-card-foot">
                <button type="button" class="pp-btn ${m.installed ? '' : 'pp-btn-solid'}" data-install="${esc(m.id)}">${m.installed ? (m.enabled ? '[ACTIVE]' : '[ENABLE]') : '[INSTALL]'}</button>
              </div>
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
        mpBody.querySelectorAll('[data-install]').forEach((btn) =>
          btn.addEventListener('click', () => void installPlugin(btn.getAttribute('data-install')!)),
        );
        mpBody.querySelectorAll('[data-mp-card]').forEach((card) => {
          const m = list.find((x) => x.id === card.getAttribute('data-mp-card'));
          if (!m) return;
          const menu = () => [
            { label: m.installed ? (m.enabled ? 'Reinstall / Reload' : 'Enable') : 'Install plugin', icon: '↓', onSelect: () => void installPlugin(m.id) },
            { label: 'Copy plugin ID', icon: '[]', onSelect: () => void api.copyText(m.id, 'Copied plugin ID') },
          ];
          api.bindContextMenu(card, menu, { skipSelector: 'button' });
          card.querySelector('[data-mp-more]')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            api.showContextMenu(ev.currentTarget as Element, menu(), { alignEnd: true });
          });
        });
      } else if (tab === 'capabilities') {
        const data = await api.fetchJson('/api/kernel/capabilities');
        const caps: any[] = (data.capabilities || []).filter((cap: any) =>
          !q || `${cap.capability} ${cap.activeProvider || ''} ${(cap.consumers || []).join(' ')}`.toLowerCase().includes(q),
        );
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
        const logs: any[] = (data.logs || [])
          .slice()
          .reverse()
          .filter((l: any) => !q || `${l.level} ${l.pluginId} ${l.message}`.toLowerCase().includes(q));
        mpBody.innerHTML = `<pre class="lc-pre">${esc(
          logs.map((l) => `[${l.ts}] [${l.level.toUpperCase()}] [${l.pluginId}] ${l.message}`).join('\n'),
        )}</pre>`;
      }
    };

    filterInp.addEventListener('input', () => {
      filterText = filterInp.value;
      void loadTab();
    });
    mainEl.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        tab = btn.getAttribute('data-tab') as any;
        void loadTab();
      });
    });
    mainEl.querySelector('#pp-mp-create')?.addEventListener('click', () => void openEditor(null));
    mainEl.querySelector('#pp-mp-url')?.addEventListener('click', async () => {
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
        api.toast('Installed from URL', { type: 'success' });
        await api.reloadShellPlugins();
        await loadTab();
      } catch (err: any) {
        api.toast(err.message, true);
      }
    });
    mainEl.querySelector('#pp-mp-close')?.addEventListener('click', () => dialog.close());
    mainEl.querySelector('#pp-mp-cancel')?.addEventListener('click', () => dialog.close());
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
    const tools: any[] = info.tools || [];
    const resources: any[] = info.resources || [];
    const snippet = JSON.stringify(
      { mcpServers: { librecollab: { url: info.endpoint, headers: { Authorization: 'Bearer YOUR_TOKEN_HERE' } } } },
      null,
      2,
    );
    mainEl.innerHTML = `
      <div class="pp-box">
        <div class="pp-box-head"><div><div class="pp-stereotype">&lt;&lt;protocol: mcp&gt;&gt;</div><h1>MCP Connection</h1></div></div>
        <div class="pp-box-meta">
          <span>endpoint=${esc(info.endpoint)} <button type="button" class="pp-btn" id="pp-mcp-ep-copy">[COPY]</button></span>
          <span>transport=${esc(info.transport)}</span>
          <span>auth=${esc(info.auth)}</span>
        </div>
        <div class="pp-box-body">
          <div class="pp-toolbar" style="justify-content:space-between;margin-bottom:6px">
            <strong>&lt;&lt;config.json&gt;&gt;</strong>
            <button type="button" class="pp-btn" id="pp-mcp-copy">[COPY]</button>
          </div>
          <pre class="lc-pre">${esc(snippet)}</pre>
          <div class="pp-filter-row" style="margin-top:16px">
            <h2 style="margin:0;font-size:13px">Registered Tools (<span id="pp-mcp-tcount">${tools.length}</span>)</h2>
            <input id="pp-mcp-filter" class="pp-input" type="search" placeholder="filter tools or resources..." aria-label="Filter MCP tools" style="margin-left:auto" />
          </div>
          <div class="pp-table-wrap"><table class="pp-table">
            <thead><tr><th>Tool</th><th>Plugin</th><th>Perm</th><th>Description</th></tr></thead>
            <tbody id="pp-mcp-tools"></tbody>
          </table></div>
          <h2 style="margin:16px 0 8px;font-size:13px">Resources (<span id="pp-mcp-rcount">${resources.length}</span>)</h2>
          <div class="pp-table-wrap"><table class="pp-table">
            <thead><tr><th>URI</th><th>Name</th><th>Description</th></tr></thead>
            <tbody id="pp-mcp-res"></tbody>
          </table></div>
        </div>
      </div>
    `;
    const renderFiltered = (q: string) => {
      const needle = q.trim().toLowerCase();
      const ft = tools.filter((t) => !needle || `${t.name} ${t.pluginId} ${t.permission} ${t.description}`.toLowerCase().includes(needle));
      const fr = resources.filter((r) => !needle || `${r.uri} ${r.name} ${r.description || ''}`.toLowerCase().includes(needle));
      const tcount = mainEl.querySelector('#pp-mcp-tcount');
      const rcount = mainEl.querySelector('#pp-mcp-rcount');
      if (tcount) tcount.textContent = String(ft.length);
      if (rcount) rcount.textContent = String(fr.length);
      const tbody = mainEl.querySelector('#pp-mcp-tools') as HTMLElement;
      tbody.innerHTML = ft.map((t: any) => `<tr data-tool="${esc(t.name)}"><td><code>${esc(t.name)}</code></td><td>${esc(t.pluginId)}</td><td>${esc(t.permission)}</td><td>${esc(t.description)}</td></tr>`).join('');
      tbody.querySelectorAll('[data-tool]').forEach((tr) => {
        const name = tr.getAttribute('data-tool')!;
        api.bindContextMenu(tr, () => [
          { label: 'Copy tool name', icon: '[]', onSelect: () => void api.copyText(name, `Copied ${name}`) },
          { label: 'Copy JSON call snippet', icon: '{}', onSelect: () => void api.copyText(JSON.stringify({ tool: name, arguments: {} }, null, 2), 'Copied JSON snippet') },
        ]);
      });
      const rbody = mainEl.querySelector('#pp-mcp-res') as HTMLElement;
      rbody.innerHTML = fr.map((r: any) => `<tr data-uri="${esc(r.uri)}" data-rname="${esc(r.name)}"><td><code>${esc(r.uri)}</code></td><td>${esc(r.name)}</td><td>${esc(r.description || '')}</td></tr>`).join('');
      rbody.querySelectorAll('[data-uri]').forEach((tr) => {
        const uri = tr.getAttribute('data-uri')!;
        const name = tr.getAttribute('data-rname')!;
        api.bindContextMenu(tr, () => [
          { label: 'Copy URI', icon: '[]', onSelect: () => void api.copyText(uri, 'Copied resource URI') },
          { label: 'Copy name', icon: 'Aa', onSelect: () => void api.copyText(name, 'Copied resource name') },
        ]);
      });
    };
    renderFiltered('');
    mainEl.querySelector('#pp-mcp-filter')?.addEventListener('input', (ev) => renderFiltered((ev.target as HTMLInputElement).value));
    mainEl.querySelector('#pp-mcp-ep-copy')?.addEventListener('click', () => void api.copyText(info.endpoint, 'Copied MCP endpoint'));
    mainEl.querySelector('#pp-mcp-copy')?.addEventListener('click', () => void api.copyText(snippet, 'Copied MCP config'));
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
    const tokens: any[] = tokData.tokens || [];
    const users: any[] = userData.users || [];
    const roles: any[] = roleData.roles || [];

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
            <tbody>${tokens
              .map(
                (t: any) => `<tr data-tok-row="${esc(t.id)}">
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
                  <tbody>${users
                    .map((u: any) => {
                      const assigned: string[] = roleData.assignments?.[u.id] || (u.isOwner ? ['owner'] : ['editor']);
                      return `<tr data-user-row="${esc(u.id)}">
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
                  <tbody>${roles
                    .map(
                      (r: any) => `<tr data-role-row="${esc(r.id)}">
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

    mainEl.querySelector('#pp-tok-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target as HTMLFormElement);
      const scopes = String(fd.get('scopes') || '*').split(',').map((s) => s.trim()).filter(Boolean);
      const res = await api.fetchJson('/api/tokens', { method: 'POST', body: JSON.stringify({ name: fd.get('name'), scopes }) });
      await renderAccessView();
      const reveal = mainEl.querySelector('#pp-tok-reveal') as HTMLElement;
      reveal.hidden = false;
      reveal.innerHTML = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span>Copy once: <code>${esc(res.token.token)}</code></span><button type="button" class="pp-btn" id="pp-tok-copy">[COPY]</button></div>`;
      reveal.querySelector('#pp-tok-copy')?.addEventListener('click', () => void api.copyText(res.token.token, 'Copied token'));
    });
    mainEl.querySelectorAll('[data-del-tok]').forEach((btn) =>
      btn.addEventListener('click', () => void revokeTok(btn.getAttribute('data-del-tok')!)),
    );
    mainEl.querySelectorAll('[data-tok-row]').forEach((tr) => {
      const t = tokens.find((x) => x.id === tr.getAttribute('data-tok-row'));
      if (!t) return;
      api.bindContextMenu(tr, () => [
        { label: 'Copy prefix', icon: '[]', onSelect: () => void api.copyText(t.prefix, 'Copied token prefix') },
        { separator: true },
        { label: 'Revoke token', icon: '×', danger: true, onSelect: () => void revokeTok(t.id) },
      ], { skipSelector: 'button' });
    });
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
      btn.addEventListener('click', () => void delUser(btn.getAttribute('data-del-user')!)),
    );
    mainEl.querySelectorAll('[data-user-row]').forEach((tr) => {
      const u = users.find((x) => x.id === tr.getAttribute('data-user-row'));
      if (!u) return;
      api.bindContextMenu(tr, () => [
        { label: 'Copy email', icon: '[]', onSelect: () => void api.copyText(u.email, 'Copied email') },
        !u.isOwner && { separator: true },
        !u.isOwner && { label: 'Delete user', icon: '×', danger: true, onSelect: () => void delUser(u.id) },
      ].filter(Boolean), { skipSelector: 'button, input' });
    });
    mainEl.querySelectorAll('[data-role-user]').forEach((inp) =>
      inp.addEventListener('change', async () => {
        const uid = inp.getAttribute('data-role-user')!;
        const nextRoles = (inp as HTMLInputElement).value.split(',').map((s) => s.trim()).filter(Boolean);
        await api.fetchJson(`/api/users/${encodeURIComponent(uid)}/roles`, { method: 'PUT', body: JSON.stringify({ roles: nextRoles }) });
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
      btn.addEventListener('click', () => void delRole(btn.getAttribute('data-del-role')!)),
    );
    mainEl.querySelectorAll('[data-role-row]').forEach((tr) => {
      const r = roles.find((x) => x.id === tr.getAttribute('data-role-row'));
      if (!r) return;
      api.bindContextMenu(tr, () => [
        { label: 'Copy role ID', icon: '[]', onSelect: () => void api.copyText(r.id, 'Copied role ID') },
        !r.system && { separator: true },
        !r.system && { label: 'Delete role', icon: '×', danger: true, onSelect: () => void delRole(r.id) },
      ].filter(Boolean), { skipSelector: 'button' });
    });
  };

  const selectView = async (view: ViewId) => {
    runExtCleanup();
    destroyEditor();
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

  const openTemplateCreate = async () => {
    await api.openTemplatePicker({
      onSelect: async (tpl: any) => {
        const currentItem = getById(selectedId);
        const res = await api.fetchJson('/api/content', {
          method: 'POST',
          body: JSON.stringify({
            workspaceId: activeWorkspaceId,
            space: currentItem?.space || 'general',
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
      const currentItem = items.find((i) => i.id === selectedId) || null;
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
  const newBtn = root.querySelector('#pp-new-btn');
  newBtn?.addEventListener('click', () => void createPageQuick());
  if (newBtn && canWrite) {
    api.bindContextMenu(newBtn, () => [
      { label: 'Blank document', icon: '+', shortcut: 'N', onSelect: () => void createPageQuick() },
      { label: 'From template…', icon: '[]', onSelect: () => void openTemplateCreate() },
    ]);
  }
  root.querySelector('#pp-tpl-btn')?.addEventListener('click', () => void openTemplateCreate());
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
  filterEl.addEventListener('input', () => {
    treeFilter = filterEl.value;
    renderTree();
  });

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
        try { localStorage.setItem('lc_pp_collapsed', railCollapsed ? '1' : '0'); } catch {}
      }
      syncRailState();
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
      const titleEl = mainEl.querySelector('.pp-doc-title') as HTMLElement | null;
      if (titleEl) {
        ev.preventDefault();
        api.startInlineRename(titleEl, active.title, (next: string) => renamePage(active, next));
      }
    } else if (ev.key === 'Delete' && active && canDelete && pageMode === 'view') {
      ev.preventDefault();
      void deletePage(active);
    }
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
    void loadSpaces().then(renderTopbar);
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
        icon: p.metadata?.icon || '[]',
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
    api.registerCommand?.({ id: 'pp:new-doc', group: 'Create', label: 'New document', shortcut: 'N', icon: '+', requiresPermission: 'content.write', run: () => void createPageQuick() }),
    api.registerCommand?.({ id: 'pp:edit-doc', group: 'Page', label: 'Edit current document', shortcut: 'E', icon: '✎', requiresPermission: 'content.write', when: () => activeView === 'pages' && Boolean(getById(selectedId)), run: () => { pageMode = 'edit'; void renderPagesView(); } }),
    api.registerCommand?.({ id: 'pp:dup-doc', group: 'Page', label: 'Duplicate current document', icon: '⧉', requiresPermission: 'content.write', when: () => activeView === 'pages' && Boolean(getById(selectedId)), run: () => { const cur = getById(selectedId); if (cur) void duplicatePage(cur); } }),
    api.registerCommand?.({ id: 'pp:move-doc', group: 'Page', label: 'Move current document…', icon: '↗', requiresPermission: 'content.write', when: () => activeView === 'pages' && Boolean(getById(selectedId)), run: () => { const cur = getById(selectedId); if (cur) void movePage(cur); } }),
  ].filter(Boolean);

  window.addEventListener('keydown', onKeyDown);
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

  syncRailState();
  await loadSpaces();
  renderTopbar();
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
