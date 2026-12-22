const ICONS = {
  file: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
  grid: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
  plug: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a6 6 0 0 1-12 0V8z"/></svg>',
  shield: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  spark: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/></svg>',
};

const appEl = document.getElementById('lc-app');
const authEl = document.getElementById('lc-auth');
const navEl = document.getElementById('lc-nav');
const mainEl = document.getElementById('lc-main');
const statusEl = document.getElementById('lc-status');
const topLeftEl = document.getElementById('lc-topbar-left');
const topRightEl = document.getElementById('lc-topbar-right');
const toastsEl = document.getElementById('lc-toasts');

let bootstrapData = null;
let navItems = [];
let renderers = new Map();
let blockRenderers = new Map();
let activeNavId = null;
let activeCleanup = null;
let eventSource = null;
const eventHandlers = new Map();
const loadedStyles = new Map();

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toast(msg, isError = false) {
  const el = document.createElement('div');
  el.className = `lc-toast${isError ? ' is-err' : ''}`;
  el.textContent = msg;
  toastsEl.appendChild(el);
  setTimeout(() => el.remove(), isError ? 5000 : 2600);
}

async function fetchJson(url, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, { credentials: 'same-origin', ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function hasPermission(perm) {
  const p = bootstrapData?.principal;
  if (!bootstrapData?.authRequired) return true;
  if (!p) return false;
  const perms = p.permissions || [];
  if (perms.includes('*') || perms.includes(perm)) return true;
  const ns = perm.split('.')[0];
  return perms.includes(`${ns}.*`);
}

function setupDialogLightDismiss(dialog) {
  if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const inside =
      rect.top <= event.clientY &&
      event.clientY <= rect.top + rect.height &&
      rect.left <= event.clientX &&
      event.clientX <= rect.left + rect.width;
    if (!inside) dialog.close();
  });
}

function onEvent(topic, fn) {
  const set = eventHandlers.get(topic) ?? new Set();
  set.add(fn);
  eventHandlers.set(topic, set);
  return () => set.delete(fn);
}

function connectEvents() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
  try {
    eventSource = new EventSource('/api/events/stream');
    eventSource.onmessage = () => {};
    for (const topic of ['content:created', 'content:updated', 'content:deleted', 'kernel:reconciled']) {
      eventSource.addEventListener(topic, (ev) => {
        try {
          const payload = JSON.parse(ev.data);
          for (const fn of eventHandlers.get(topic) ?? []) fn(payload);
        } catch {
          // ignore
        }
      });
    }
  } catch {
    // event plugin optional
  }
}

async function renderContent(mediaType, source, container, item) {
  const exact = renderers.get(mediaType);
  if (exact) {
    await exact.render(source, container, item);
    return;
  }
  const pre = document.createElement('pre');
  pre.className = 'lc-pre';
  pre.textContent = source || '';
  container.replaceChildren(pre);
}

const api = {
  get principal() {
    return bootstrapData?.principal ?? null;
  },
  get bootstrap() {
    return bootstrapData;
  },
  esc,
  toast,
  fetchJson,
  hasPermission,
  setupDialogLightDismiss,
  onEvent,
  registerNav(item) {
    if (item.requiresPermission && !hasPermission(item.requiresPermission)) return;
    navItems.push(item);
    navItems.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  },
  registerRenderer(mediaType, desc) {
    renderers.set(mediaType, desc);
  },
  registerBlockRenderer(lang, fn) {
    blockRenderers.set(lang.toLowerCase(), fn);
  },
  hasBlockRenderer(lang) {
    return blockRenderers.has(String(lang || '').toLowerCase());
  },
  async renderBlock(lang, source, container) {
    const fn = blockRenderers.get(String(lang || '').toLowerCase());
    if (fn) {
      await fn(source, container);
    } else {
      const pre = document.createElement('pre');
      pre.className = 'lc-pre';
      pre.textContent = source;
      container.replaceChildren(pre);
    }
  },
  renderContent,
  navigate(id) {
    void selectNav(id);
  },
  reloadShellPlugins: loadShellPlugins,
};

window.LibreCollab = api;

async function selectNav(id) {
  const item = navItems.find((n) => n.id === id) || navItems[0];
  if (!item) {
    mainEl.innerHTML = `<div class="lc-empty"><h2>No UI plugins enabled</h2><p class="lc-muted">Enable a workspace or marketplace plugin via API or MCP.</p></div>`;
    return;
  }
  if (typeof activeCleanup === 'function') {
    try {
      activeCleanup();
    } catch {
      // ignore
    }
    activeCleanup = null;
  }
  activeNavId = item.id;
  localStorage.setItem('lc_last_nav', item.id);
  renderNav();
  topLeftEl.textContent = item.label;
  mainEl.innerHTML = '';
  try {
    const cleanup = await item.render(mainEl);
    if (typeof cleanup === 'function') activeCleanup = cleanup;
  } catch (err) {
    mainEl.innerHTML = `<div class="lc-error">${esc(err?.message || String(err))}</div>`;
  }
}

function renderNav() {
  navEl.innerHTML = navItems
    .map(
      (n) => `<button class="lc-nav-item ${n.id === activeNavId ? 'is-active' : ''}" data-nav="${esc(n.id)}">
        <span>${ICONS[n.icon] || ICONS.spark}</span>
        <span>${esc(n.label)}</span>
      </button>`,
    )
    .join('');
  navEl.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => void selectNav(btn.getAttribute('data-nav')));
  });
}

function renderTopbar() {
  const p = bootstrapData?.principal;
  const theme = localStorage.getItem('lc_theme') || '';
  if (theme) document.documentElement.setAttribute('data-theme', theme);
  topRightEl.innerHTML = `
    <button class="lc-btn lc-btn-sm" id="lc-theme-btn" title="Toggle light/dark theme">${theme === 'dark' ? 'Light' : 'Dark'}</button>
    ${p ? `<span class="lc-muted">${esc(p.name || p.email)}</span><button class="lc-btn lc-btn-sm" id="lc-logout-btn">Sign out</button>` : ''}
  `;
  topRightEl.querySelector('#lc-theme-btn')?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('lc_theme', next);
    renderTopbar();
  });
  topRightEl.querySelector('#lc-logout-btn')?.addEventListener('click', async () => {
    await fetchJson('/api/auth/logout', { method: 'POST' });
    await boot();
  });
}

async function loadShellPlugins() {
  bootstrapData = await fetchJson('/api/kernel/bootstrap');
  navItems = [];
  renderers = new Map();
  blockRenderers = new Map();

  // Remove stale plugin stylesheets
  for (const [id, link] of loadedStyles.entries()) {
    if (!bootstrapData.clientPlugins.some((p) => p.id === id && p.stylesUrl)) {
      link.remove();
      loadedStyles.delete(id);
    }
  }

  // Load client styles first
  for (const p of bootstrapData.clientPlugins) {
    if (!p.stylesUrl) continue;
    let link = loadedStyles.get(p.id);
    if (!link) {
      link = document.createElement('link');
      link.rel = 'stylesheet';
      document.head.appendChild(link);
      loadedStyles.set(p.id, link);
    }
    if (link.getAttribute('href') !== p.stylesUrl) link.href = p.stylesUrl;
  }

  // Dynamically import compiled browser ES modules for active plugins
  for (const p of bootstrapData.clientPlugins) {
    if (!p.clientUrl) continue;
    try {
      const mod = await import(p.clientUrl);
      if (typeof mod.mount === 'function') await mod.mount(api);
      else if (typeof mod.register === 'function') await mod.register(api);
      else if (typeof mod.default === 'function') await mod.default(api);
    } catch (err) {
      console.error(`Failed loading client plugin "${p.id}":`, err);
      toast(`Client plugin "${p.id}" failed: ${err.message}`, true);
    }
  }

  statusEl.textContent = `${bootstrapData.capabilities.length} capabilities · ${bootstrapData.clientPlugins.length} UI modules`;
  renderTopbar();
  renderNav();
}

function showAuth(setupNeeded) {
  appEl.hidden = true;
  authEl.hidden = false;
  authEl.innerHTML = `
    <div class="lc-auth-card">
      <div class="lc-brand" style="padding:0;margin-bottom:14px">
        <img src="/favicon.svg" alt="" width="24" height="24" />
        <span>LibreCollab</span>
      </div>
      <h1>${setupNeeded ? 'Initialize instance' : 'Sign in'}</h1>
      <p class="lc-muted">${setupNeeded ? 'Create the owner account to unlock plugins, roles, and MCP.' : 'Sign in to access your modular workspace.'}</p>
      <form id="lc-auth-form" class="lc-form" style="margin-top:16px">
        ${setupNeeded ? `<label class="lc-field"><span>Name</span><input name="name" class="lc-input" required placeholder="Eduard" /></label>` : ''}
        <label class="lc-field"><span>Email</span><input name="email" type="email" class="lc-input" required placeholder="you@example.com" /></label>
        <label class="lc-field"><span>Password</span><input name="password" type="password" class="lc-input" required minlength="8" /></label>
        <div id="lc-auth-err" class="lc-error" hidden></div>
        <button type="submit" class="lc-btn lc-btn-primary">${setupNeeded ? 'Create owner account' : 'Sign in'}</button>
      </form>
    </div>
  `;
  const form = authEl.querySelector('#lc-auth-form');
  const errEl = authEl.querySelector('#lc-auth-err');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    const fd = new FormData(form);
    try {
      await fetchJson(setupNeeded ? '/api/auth/setup' : '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(fd.entries())),
      });
      await boot();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });
}

async function boot() {
  bootstrapData = await fetchJson('/api/kernel/bootstrap');
  if (bootstrapData.authRequired && !bootstrapData.principal) {
    showAuth(Boolean(bootstrapData.setupNeeded));
    return;
  }
  authEl.hidden = true;
  appEl.hidden = false;
  await loadShellPlugins();
  connectEvents();
  const preferred = localStorage.getItem('lc_last_nav');
  await selectNav(preferred || navItems[0]?.id);
}

void boot();
