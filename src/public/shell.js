const uiRootEl = document.getElementById('lc-ui-root');
const authEl = document.getElementById('lc-auth');
const toastsEl = document.getElementById('lc-toasts');
const watchdogHostEl = document.getElementById('lc-watchdog-host');
const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
const darkMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

let bootstrapData = null;
let navItems = [];
let renderers = new Map();
let blockRenderers = new Map();
let eventSource = null;
const eventHandlers = new Map();
const loadedStyles = new Map();
let activeUiStyleLink = null;
let activeUiId = null;
let activeUiRevision = null;
let activeShellCleanup = null;
let activeNavigator = null;
let watchdogInterval = null;
let watchdogReverting = false;
let watchdogLastAnnouncedTrial = null;

// --- Shadow DOM watchdog bar (isolated from SPA CSS so broken UIs cannot hide Revert) ---
const watchdogShadow = watchdogHostEl.attachShadow({ mode: 'open' });
watchdogShadow.innerHTML = `
  <style>
    :host {
      all: initial;
      position: fixed;
      left: 50%;
      bottom: 20px;
      transform: translateX(-50%);
      z-index: 2147483647;
      pointer-events: none;
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      max-width: calc(100vw - 24px);
      width: max-content;
    }
    .wd-bar[hidden] { display: none !important; }
    .wd-bar {
      pointer-events: auto;
      position: relative;
      display: flex;
      align-items: center;
      gap: 14px;
      flex-wrap: wrap;
      background: #14171d;
      color: #f4f6f9;
      border: 1px solid #f0b849;
      border-radius: 10px;
      padding: 11px 14px 14px;
      box-shadow: 0 12px 34px rgba(0, 0, 0, 0.45);
      overflow: hidden;
      font-size: 13px;
      line-height: 1.35;
    }
    .wd-copy {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 190px;
    }
    .wd-title {
      font-weight: 650;
      color: #ffffff;
    }
    .wd-sub {
      color: #c7d0dc;
      font-size: 12px;
    }
    .wd-count {
      font-family: ui-monospace, Menlo, Consolas, monospace;
      font-weight: 700;
      color: #f0b849;
    }
    .wd-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    button {
      font: inherit;
      font-size: 12px;
      font-weight: 600;
      padding: 6px 12px;
      border-radius: 6px;
      border: 1px solid #3c4657;
      cursor: pointer;
      white-space: nowrap;
    }
    button:focus-visible {
      outline: 2px solid #f0b849;
      outline-offset: 2px;
    }
    button:disabled { opacity: 0.6; cursor: wait; }
    .wd-keep {
      background: #f0b849;
      color: #14171d;
      border-color: #f0b849;
    }
    .wd-keep:hover:not(:disabled) { filter: brightness(1.06); }
    .wd-revert {
      background: #232833;
      color: #f4f6f9;
      border-color: #4b5568;
    }
    .wd-revert:hover:not(:disabled) { background: #303746; }
    .wd-track {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      height: 3px;
      background: rgba(255, 255, 255, 0.12);
    }
    .wd-fill {
      height: 100%;
      width: 100%;
      background: #f0b849;
      transform-origin: left center;
      transition: width 180ms linear;
    }
    .wd-sr {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    @media (max-width: 520px) {
      :host { bottom: 12px; width: calc(100vw - 24px); }
      .wd-bar { justify-content: space-between; gap: 10px; }
      .wd-actions { width: 100%; justify-content: flex-end; }
    }
    @media (prefers-reduced-motion: reduce) {
      .wd-fill { transition: none; }
    }
  </style>
  <div class="wd-bar" id="wd-bar" role="region" aria-label="UI preview confirmation" hidden>
    <div class="wd-copy">
      <div class="wd-title" id="wd-title">Previewing UI</div>
      <div class="wd-sub" id="wd-sub">Confirm or in <span class="wd-count" id="wd-count">15s</span> it will revert.</div>
    </div>
    <div class="wd-actions" id="wd-actions">
      <button type="button" class="wd-revert" id="wd-revert">Revert now</button>
      <button type="button" class="wd-keep" id="wd-keep">Keep UI</button>
    </div>
    <div class="wd-track" aria-hidden="true"><div class="wd-fill" id="wd-fill"></div></div>
  </div>
  <div class="wd-sr" aria-live="polite" id="wd-live"></div>
`;

const wdBar = watchdogShadow.getElementById('wd-bar');
const wdTitle = watchdogShadow.getElementById('wd-title');
const wdSub = watchdogShadow.getElementById('wd-sub');
const wdActions = watchdogShadow.getElementById('wd-actions');
const wdKeepBtn = watchdogShadow.getElementById('wd-keep');
const wdRevertBtn = watchdogShadow.getElementById('wd-revert');
const wdFill = watchdogShadow.getElementById('wd-fill');
const wdLive = watchdogShadow.getElementById('wd-live');

function announceWatchdog(text) {
  if (!wdLive) return;
  wdLive.textContent = '';
  requestAnimationFrame(() => {
    wdLive.textContent = text;
  });
}

function getUiModuleName(id) {
  if (!id) return 'default UI';
  const match = (bootstrapData?.uiModules || []).find((m) => m.id === id);
  return match ? match.name : id;
}

function stopWatchdogTimer() {
  if (watchdogInterval) {
    clearInterval(watchdogInterval);
    watchdogInterval = null;
  }
}

function syncWatchdog() {
  const trial = bootstrapData?.uiTrial;
  const authed = !uiRootEl.hidden;
  if (!trial || !authed) {
    stopWatchdogTimer();
    wdBar.hidden = true;
    watchdogLastAnnouncedTrial = null;
    wdKeepBtn.disabled = false;
    wdRevertBtn.disabled = false;
    return;
  }

  const canSwitch = hasPermission('plugins.write');
  const activeName = getUiModuleName(trial.activePluginId);
  const prevName = trial.previousPluginId ? getUiModuleName(trial.previousPluginId) : 'default UI';
  wdTitle.textContent = `Previewing "${activeName}"`;
  wdActions.hidden = !canSwitch;
  wdBar.hidden = false;

  const trialKey = `${trial.activePluginId}:${trial.startedAt}`;
  if (watchdogLastAnnouncedTrial !== trialKey) {
    watchdogLastAnnouncedTrial = trialKey;
    announceWatchdog(`Previewing ${activeName}. Confirm within ${trial.ttlSeconds || 15} seconds or it will revert to ${prevName}.`);
  }

  const updateTick = () => {
    const t = bootstrapData?.uiTrial;
    if (!t || uiRootEl.hidden) {
      stopWatchdogTimer();
      wdBar.hidden = true;
      return;
    }
    const expiresMs = Date.parse(t.expiresAt);
    const totalMs = Math.max(1000, (t.ttlSeconds || 15) * 1000);
    const remainingMs = Math.max(0, expiresMs - Date.now());
    const remainingSec = Math.ceil(remainingMs / 1000);
    const pct = Math.max(0, Math.min(100, (remainingMs / totalMs) * 100));
    wdFill.style.width = `${pct}%`;
    wdSub.innerHTML = canSwitch
      ? `Confirm or in <span class="wd-count">${remainingSec}s</span> it will revert to ${esc(prevName)}.`
      : `Temporary preview — reverting to ${esc(prevName)} in <span class="wd-count">${remainingSec}s</span>.`;

    if (remainingMs <= 0 && !watchdogReverting) {
      stopWatchdogTimer();
      if (canSwitch) {
        void revertUi('timeout');
      } else {
        setTimeout(() => void syncFromServerUiChange(), 500);
      }
    }
  };

  stopWatchdogTimer();
  updateTick();
  watchdogInterval = setInterval(updateTick, 200);
}

wdKeepBtn.addEventListener('click', () => {
  void confirmUi();
});
wdRevertBtn.addEventListener('click', () => {
  void revertUi('manual');
});

// --- Theme handling ---
function getSystemTheme() {
  return darkMedia?.matches ? 'dark' : 'light';
}

function getStoredTheme() {
  try {
    const val = localStorage.getItem('lc_theme');
    return val === 'light' || val === 'dark' ? val : null;
  } catch {
    return null;
  }
}

function getEffectiveTheme() {
  return getStoredTheme() ?? getSystemTheme();
}

function applyTheme(stored) {
  if (stored === 'light' || stored === 'dark') {
    if (colorSchemeMeta) colorSchemeMeta.content = stored;
    document.documentElement.setAttribute('data-theme', stored);
  } else {
    if (colorSchemeMeta) colorSchemeMeta.content = 'light dark';
    document.documentElement.removeAttribute('data-theme');
  }
  window.dispatchEvent(new CustomEvent('lc:theme-change', { detail: { theme: getEffectiveTheme() } }));
}

function toggleTheme() {
  const target = getEffectiveTheme() === 'dark' ? 'light' : 'dark';
  const nextStored = target === getSystemTheme() ? null : target;
  try {
    if (nextStored) localStorage.setItem('lc_theme', nextStored);
    else localStorage.removeItem('lc_theme');
  } catch {
    // ignore storage errors
  }
  applyTheme(nextStored);
}

if (darkMedia) {
  darkMedia.addEventListener('change', () => {
    if (!getStoredTheme()) {
      window.dispatchEvent(new CustomEvent('lc:theme-change', { detail: { theme: getEffectiveTheme() } }));
    }
  });
}

window.addEventListener('storage', (ev) => {
  if (ev.key === 'lc_theme') {
    applyTheme(getStoredTheme());
  }
});

// --- Shared helpers ---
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

function disconnectEvents() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
}

function connectEvents() {
  disconnectEvents();
  try {
    eventSource = new EventSource('/api/events/stream');
    eventSource.onmessage = () => {};
    for (const topic of ['content:created', 'content:updated', 'content:deleted', 'kernel:reconciled', 'kernel:ui-changed']) {
      eventSource.addEventListener(topic, (ev) => {
        try {
          const payload = JSON.parse(ev.data);
          if (topic === 'kernel:ui-changed') {
            void syncFromServerUiChange(payload);
          }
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

// --- UI Shell lifecycle & trial actions ---
function runShellCleanup() {
  if (typeof activeShellCleanup === 'function') {
    try {
      activeShellCleanup();
    } catch (err) {
      console.warn('UI shell cleanup error:', err);
    }
    activeShellCleanup = null;
  }
  activeNavigator = null;
}

function swapUiStylesheet(stylesUrl) {
  return new Promise((resolve) => {
    const prevLink = activeUiStyleLink;
    if (!stylesUrl) {
      if (prevLink) {
        prevLink.remove();
        activeUiStyleLink = null;
      }
      resolve();
      return;
    }
    if (prevLink && prevLink.getAttribute('href') === stylesUrl) {
      resolve();
      return;
    }
    const nextLink = document.createElement('link');
    nextLink.rel = 'stylesheet';
    nextLink.href = stylesUrl;
    nextLink.setAttribute('data-lc-ui-style', '1');
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (prevLink && prevLink !== nextLink) prevLink.remove();
      activeUiStyleLink = nextLink;
      resolve();
    };
    nextLink.addEventListener('load', finish, { once: true });
    nextLink.addEventListener('error', finish, { once: true });
    document.head.appendChild(nextLink);
    setTimeout(finish, 3000);
  });
}

function renderRecoveryFallback(err, uiShell) {
  const msg = err?.message || String(err);
  const canRevert = Boolean(bootstrapData?.uiTrial) && hasPermission('plugins.write');
  uiRootEl.innerHTML = `
    <div class="lc-ui-recovery">
      <div class="lc-ui-recovery-card">
        <h1>UI module failed to load</h1>
        <p class="lc-muted">Plugin <code>${esc(uiShell?.id || 'unknown')}</code> threw an error during mount.</p>
        <pre class="lc-pre">${esc(msg)}</pre>
        <div class="lc-btn-group" style="margin-top:14px">
          ${canRevert ? `<button type="button" class="lc-btn lc-btn-primary" id="lc-recovery-revert">Revert now</button>` : ''}
          <button type="button" class="lc-btn" id="lc-recovery-reload">Reload page</button>
        </div>
      </div>
    </div>
  `;
  uiRootEl.querySelector('#lc-recovery-revert')?.addEventListener('click', () => void revertUi('manual'));
  uiRootEl.querySelector('#lc-recovery-reload')?.addEventListener('click', () => location.reload());
}

async function mountActiveUiShell(uiShell, force = false) {
  if (!uiShell) {
    runShellCleanup();
    await swapUiStylesheet(null);
    activeUiId = null;
    activeUiRevision = null;
    document.documentElement.removeAttribute('data-lc-ui');
    uiRootEl.innerHTML = `
      <div class="lc-ui-recovery">
        <div class="lc-ui-recovery-card" style="border-color:var(--border)">
          <h1>No UI shell plugin active</h1>
          <p class="lc-muted">Enable a plugin providing <code>ui.shell</code> via API or MCP.</p>
        </div>
      </div>
    `;
    return;
  }

  if (!force && activeUiId === uiShell.id && activeUiRevision === uiShell.revision) {
    window.dispatchEvent(new CustomEvent('lc:ui-change', { detail: { uiId: uiShell.id, trial: bootstrapData?.uiTrial ?? null } }));
    return;
  }

  runShellCleanup();
  document.documentElement.setAttribute('data-lc-ui', uiShell.id);
  await swapUiStylesheet(uiShell.stylesUrl);
  uiRootEl.innerHTML = '';

  try {
    if (!uiShell.clientUrl) {
      throw new Error(`UI plugin "${uiShell.id}" has no client bundle`);
    }
    const mod = await import(uiShell.clientUrl);
    const entry = mod.mountShell || mod.mount || mod.default;
    if (typeof entry !== 'function') {
      throw new Error(`UI plugin "${uiShell.id}" must export mountShell(root, api)`);
    }
    activeUiId = uiShell.id;
    activeUiRevision = uiShell.revision;
    const cleanup = await entry(uiRootEl, api);
    if (typeof cleanup === 'function') activeShellCleanup = cleanup;
    window.dispatchEvent(new CustomEvent('lc:ui-change', { detail: { uiId: uiShell.id, trial: bootstrapData?.uiTrial ?? null } }));
  } catch (err) {
    console.error(`UI shell "${uiShell.id}" failed:`, err);
    activeUiId = uiShell.id;
    activeUiRevision = uiShell.revision;
    renderRecoveryFallback(err, uiShell);
  }
}

async function syncFromServerUiChange(payload) {
  try {
    const prevUiId = activeUiId;
    const prevRev = activeUiRevision;
    bootstrapData = await fetchJson('/api/kernel/bootstrap');
    const nextShell = bootstrapData.uiShell;
    if (!uiRootEl.hidden && (nextShell?.id !== prevUiId || nextShell?.revision !== prevRev)) {
      await mountActiveUiShell(nextShell, true);
    }
    syncWatchdog();
    if (payload?.action === 'reverted' && payload?.reason === 'timeout') {
      announceWatchdog(`Preview timed out. Reverted to ${getUiModuleName(nextShell?.id)}.`);
      toast(`UI preview timed out — reverted to ${getUiModuleName(nextShell?.id)}`);
    }
    window.dispatchEvent(new CustomEvent('lc:ui-meta', { detail: { uiModules: bootstrapData.uiModules, trial: bootstrapData.uiTrial, uiShell: nextShell } }));
  } catch {
    // ignore transient network errors
  }
}

async function previewUi(pluginId, ttlSeconds = 15) {
  const res = await fetchJson('/api/kernel/ui/preview', {
    method: 'POST',
    body: JSON.stringify({ pluginId, ttlSeconds }),
  });
  bootstrapData = await fetchJson('/api/kernel/bootstrap');
  await mountActiveUiShell(res.uiShell || bootstrapData.uiShell, true);
  syncWatchdog();
  return res;
}

async function confirmUi() {
  wdKeepBtn.disabled = true;
  wdRevertBtn.disabled = true;
  try {
    const res = await fetchJson('/api/kernel/ui/confirm', { method: 'POST' });
    bootstrapData = await fetchJson('/api/kernel/bootstrap');
    syncWatchdog();
    announceWatchdog(`Kept ${getUiModuleName(res.activePluginId)}.`);
    toast(`UI switched permanently to ${getUiModuleName(res.activePluginId)}`);
    window.dispatchEvent(new CustomEvent('lc:ui-meta', { detail: { uiModules: bootstrapData.uiModules, trial: null, uiShell: bootstrapData.uiShell } }));
    return res;
  } catch (err) {
    toast(err.message, true);
    throw err;
  } finally {
    wdKeepBtn.disabled = false;
    wdRevertBtn.disabled = false;
  }
}

async function revertUi(reason = 'manual') {
  if (watchdogReverting) return;
  watchdogReverting = true;
  wdKeepBtn.disabled = true;
  wdRevertBtn.disabled = true;
  try {
    const res = await fetchJson('/api/kernel/ui/revert', { method: 'POST' });
    bootstrapData = await fetchJson('/api/kernel/bootstrap');
    await mountActiveUiShell(res.uiShell || bootstrapData.uiShell, true);
    syncWatchdog();
    announceWatchdog(`Reverted to ${getUiModuleName(res.activePluginId)}.`);
    if (reason === 'timeout') {
      toast(`UI preview timed out — reverted to ${getUiModuleName(res.activePluginId)}`);
    } else {
      toast(`Reverted UI to ${getUiModuleName(res.activePluginId)}`);
    }
    window.dispatchEvent(new CustomEvent('lc:ui-meta', { detail: { uiModules: bootstrapData.uiModules, trial: null, uiShell: bootstrapData.uiShell } }));
    return res;
  } catch (err) {
    toast(err.message, true);
    // Refresh in case server timer already reverted
    await syncFromServerUiChange();
  } finally {
    watchdogReverting = false;
    wdKeepBtn.disabled = false;
    wdRevertBtn.disabled = false;
  }
}

async function logout() {
  try {
    await fetchJson('/api/auth/logout', { method: 'POST' });
  } finally {
    disconnectEvents();
    stopWatchdogTimer();
    await boot();
  }
}

async function loadFeaturePlugins() {
  bootstrapData = await fetchJson('/api/kernel/bootstrap');
  navItems = [];
  renderers = new Map();
  blockRenderers = new Map();

  const featurePlugins = (bootstrapData.clientPlugins || []).filter(
    (p) => !(p.provides || []).includes('ui.shell'),
  );

  for (const [id, link] of loadedStyles.entries()) {
    if (!featurePlugins.some((p) => p.id === id && p.stylesUrl)) {
      link.remove();
      loadedStyles.delete(id);
    }
  }

  for (const p of featurePlugins) {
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

  for (const p of featurePlugins) {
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
}

async function reloadShellPlugins(opts = {}) {
  const prevUiId = activeUiId;
  const prevUiRev = activeUiRevision;
  await loadFeaturePlugins();
  const nextShell = bootstrapData.uiShell;
  if (opts.remountUi || nextShell?.id !== prevUiId || nextShell?.revision !== prevUiRev) {
    await mountActiveUiShell(nextShell, Boolean(opts.remountUi));
  } else {
    window.dispatchEvent(new CustomEvent('lc:plugins-reloaded', { detail: { navItems: [...navItems], bootstrap: bootstrapData } }));
  }
  syncWatchdog();
}

const api = {
  get principal() {
    return bootstrapData?.principal ?? null;
  },
  get bootstrap() {
    return bootstrapData;
  },
  get theme() {
    return getEffectiveTheme();
  },
  get uiId() {
    return activeUiId;
  },
  get uiModules() {
    return bootstrapData?.uiModules ?? [];
  },
  get uiTrial() {
    return bootstrapData?.uiTrial ?? null;
  },
  esc,
  toast,
  fetchJson,
  hasPermission,
  setupDialogLightDismiss,
  onEvent,
  toggleTheme,
  logout,
  previewUi,
  confirmUi,
  revertUi,
  registerNav(item) {
    if (item.requiresPermission && !hasPermission(item.requiresPermission)) return;
    navItems.push(item);
    navItems.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  },
  getNavItems() {
    return [...navItems];
  },
  setNavigator(fn) {
    activeNavigator = typeof fn === 'function' ? fn : null;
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
    if (activeNavigator) activeNavigator(id);
    else window.dispatchEvent(new CustomEvent('lc:navigate', { detail: { id } }));
  },
  reloadShellPlugins,
};

window.LibreCollab = api;

function showAuth(setupNeeded) {
  disconnectEvents();
  runShellCleanup();
  stopWatchdogTimer();
  wdBar.hidden = true;
  activeUiId = null;
  activeUiRevision = null;
  navItems = [];
  uiRootEl.innerHTML = '';
  uiRootEl.hidden = true;
  void swapUiStylesheet(null);
  document.documentElement.removeAttribute('data-lc-ui');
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
        ${setupNeeded ? `<label class="lc-field"><span>Name</span><input name="name" class="lc-input" required placeholder="Eduard" autocomplete="name" /></label>` : ''}
        <label class="lc-field"><span>Email</span><input name="email" type="email" class="lc-input" required placeholder="you@example.com" autocomplete="email" /></label>
        <label class="lc-field"><span>Password</span><input name="password" type="password" class="lc-input" required minlength="8" autocomplete="${setupNeeded ? 'new-password' : 'current-password'}" /></label>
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
  applyTheme(getStoredTheme());
  bootstrapData = await fetchJson('/api/kernel/bootstrap');
  if (bootstrapData.authRequired && !bootstrapData.principal) {
    showAuth(Boolean(bootstrapData.setupNeeded));
    return;
  }
  authEl.hidden = true;
  authEl.innerHTML = '';
  uiRootEl.hidden = false;
  await loadFeaturePlugins();
  await mountActiveUiShell(bootstrapData.uiShell, true);
  connectEvents();
  syncWatchdog();
}

void boot();
