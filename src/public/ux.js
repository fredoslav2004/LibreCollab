// Shared UX primitives for LibreCollab (framework-free, accessible, plugin-extensible)

const TEXT_FILE_EXTS = /\.(md|markdown|txt|csv|tsv|json|html?|xml|svg|puml|plantuml|iuml|mmd|mermaid|yaml|yml|log)$/i;

export function inferMediaType(bodyText, filename = '') {
  const ext = String(filename || '').toLowerCase();
  if (ext.endsWith('.puml') || ext.endsWith('.plantuml') || ext.endsWith('.iuml')) return 'text/vnd.plantuml';
  if (ext.endsWith('.mmd') || ext.endsWith('.mermaid')) return 'text/vnd.mermaid';
  if (ext.endsWith('.csv')) return 'text/csv';
  if (ext.endsWith('.json')) return 'application/json';
  if (ext.endsWith('.html') || ext.endsWith('.htm')) return 'text/html';
  if (ext.endsWith('.md') || ext.endsWith('.markdown')) return 'text/markdown';

  const trimmed = String(bodyText || '').trim();
  if (!trimmed) return 'text/markdown';
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('@startuml') ||
    lower.startsWith('@startmindmap') ||
    lower.startsWith('@startgantt') ||
    lower.startsWith('@startjson')
  ) {
    return 'text/vnd.plantuml';
  }
  if (/^(flowchart\s|graph\s|sequenceDiagram\b|classDiagram\b|stateDiagram\b|erDiagram\b|gantt\b|pie\b)/i.test(trimmed)) {
    return 'text/vnd.mermaid';
  }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed);
      return 'application/json';
    } catch {
      // not valid JSON
    }
  }
  if (lower.startsWith('<!doctype html') || lower.startsWith('<html')) {
    return 'text/html';
  }
  if (/^[^\n,]+,[^\n,]+\r?\n[^\n,]+,[^\n,]+/.test(trimmed) && !trimmed.includes('# ')) {
    const firstLines = trimmed.split(/\r?\n/).slice(0, 4);
    const cols = firstLines[0].split(',').length;
    if (cols >= 2 && firstLines.every((l) => l.split(',').length === cols)) {
      return 'text/csv';
    }
  }
  return 'text/markdown';
}

export function inferTitle(bodyText, fallback = '') {
  const lines = String(bodyText || '').split(/\r?\n/);
  for (const raw of lines) {
    let line = raw.trim();
    if (!line) continue;
    line = line
      .replace(/^#+\s*/, '')
      .replace(/^%%\s*/, '')
      .replace(/^title\s+/i, '')
      .trim();
    if (!line || /^@start\w+/i.test(line)) continue;
    return line.slice(0, 80);
  }
  const clean = String(fallback || '')
    .replace(/\.[^.]+$/, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return clean || 'Untitled';
}

export function relativeTime(iso) {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diff = Math.round((Date.now() - ts) / 1000);
  if (diff < 10) return 'just now';
  if (diff < 60) return `${diff}s ago`;
  const m = Math.round(diff / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(ts).toLocaleDateString();
}

export async function copyText(text, successMsg, toastFn) {
  const value = String(text ?? '');
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
    } else {
      throw new Error('Clipboard API unavailable');
    }
    if (successMsg && toastFn) toastFn(successMsg);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) {
        if (successMsg && toastFn) toastFn(successMsg);
        return true;
      }
    } catch {
      // fall through
    }
    if (toastFn) toastFn('Copy failed — clipboard permission denied', true);
    return false;
  }
}

export function setupDialogLightDismiss(dialog) {
  if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
  if (dialog.dataset.lcLightDismissBound === '1') return;
  dialog.dataset.lcLightDismissBound = '1';
  const outside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', (e) => {
    pressedOutside = e.target === dialog && outside(e);
  });
  dialog.addEventListener('pointerup', (e) => {
    if (pressedOutside && outside(e)) dialog.close();
    pressedOutside = false;
  });
}

function isImeEnter(ev) {
  return ev.isComposing || ev.keyCode === 229;
}

function fuzzyScore(text, query) {
  const hay = String(text || '').toLowerCase();
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return 1;
  if (hay === needle) return 200;
  if (hay.startsWith(needle)) return 140 - hay.length * 0.05;
  const idx = hay.indexOf(needle);
  if (idx >= 0) return 100 - idx * 0.5 - hay.length * 0.03;
  // Subsequence match
  let qi = 0;
  let score = 0;
  let prev = -2;
  for (let i = 0; i < hay.length && qi < needle.length; i++) {
    if (hay[i] === needle[qi]) {
      score += i === prev + 1 ? 8 : 3;
      prev = i;
      qi++;
    }
  }
  return qi === needle.length ? score : 0;
}

export function createUxPlatform({ esc, fetchJson, hasPermission, getBootstrap, navigate }) {
  // --- Live region for screen readers (fallback for ariaNotify) ---
  let liveRegion = document.getElementById('lc-sr-live');
  if (!liveRegion) {
    liveRegion = document.createElement('div');
    liveRegion.id = 'lc-sr-live';
    liveRegion.className = 'lc-sr-only';
    liveRegion.setAttribute('aria-live', 'polite');
    liveRegion.setAttribute('aria-atomic', 'true');
    document.body.appendChild(liveRegion);
  }

  function announce(msg) {
    try {
      if (typeof document.ariaNotify === 'function') {
        document.ariaNotify(msg);
        return;
      }
    } catch {
      // fall through
    }
    if (!liveRegion) return;
    liveRegion.textContent = '';
    requestAnimationFrame(() => {
      liveRegion.textContent = msg;
    });
  }

  // --- Actionable Toasts (popover="manual", pause on hover/focus, Undo action) ---
  let toastsEl = document.getElementById('lc-toasts');
  if (!toastsEl) {
    toastsEl = document.createElement('div');
    toastsEl.id = 'lc-toasts';
    toastsEl.className = 'lc-toasts';
    document.body.appendChild(toastsEl);
  }
  toastsEl.setAttribute('role', 'region');
  toastsEl.setAttribute('aria-label', 'Notifications');
  const activeToasts = [];

  function syncToastOffsets() {
    let bottom = 16;
    for (let i = activeToasts.length - 1; i >= 0; i--) {
      const node = activeToasts[i];
      node.style.bottom = `${bottom}px`;
      bottom += node.offsetHeight + 8;
    }
  }

  function toast(msg, isErrorOrOpts = false) {
    const opts =
      typeof isErrorOrOpts === 'object' && isErrorOrOpts !== null
        ? isErrorOrOpts
        : { isError: Boolean(isErrorOrOpts) };
    const isError = Boolean(opts.isError || opts.type === 'error');
    const isSuccess = opts.type === 'success';
    const hasAction = Boolean(opts.actionLabel && typeof opts.onAction === 'function');
    const duration = Number(opts.duration) > 0 ? Number(opts.duration) : hasAction ? 7500 : isError ? 5500 : 2800;

    // Skip stacking visually behind an open modal dialog if needed? Keep visible in top layer for Undo/errors!
    const el = document.createElement('div');
    el.className = `lc-toast${isError ? ' is-err' : isSuccess ? ' is-ok' : ''}`;
    el.setAttribute('popover', 'manual');

    const textSpan = document.createElement('span');
    textSpan.className = 'lc-toast-msg';
    textSpan.textContent = String(msg ?? '');
    el.appendChild(textSpan);

    const actions = document.createElement('div');
    actions.className = 'lc-toast-actions';
    let dismissed = false;
    let timer = null;
    let remaining = duration;
    let startedAt = Date.now();
    const prevFocus = document.activeElement;

    const removeToast = (restoreFocus = false) => {
      if (dismissed) return;
      dismissed = true;
      if (timer) clearTimeout(timer);
      const hadFocus = el.contains(document.activeElement);
      const idx = activeToasts.indexOf(el);
      if (idx >= 0) activeToasts.splice(idx, 1);
      try {
        if (el.matches?.(':popover-open')) el.hidePopover();
      } catch {
        // ignore
      }
      el.remove();
      syncToastOffsets();
      if (restoreFocus && hadFocus) {
        const next = activeToasts[activeToasts.length - 1];
        const nextBtn = next?.querySelector('button');
        if (nextBtn) nextBtn.focus();
        else if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') prevFocus.focus();
      }
    };

    const scheduleDismiss = (ms) => {
      if (opts.persistent) return;
      if (timer) clearTimeout(timer);
      startedAt = Date.now();
      remaining = ms;
      timer = setTimeout(() => {
        if (el.matches(':hover') || el.contains(document.activeElement)) {
          scheduleDismiss(1200);
          return;
        }
        removeToast(false);
      }, ms);
    };

    el.addEventListener('pointerenter', () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
        remaining = Math.max(800, remaining - (Date.now() - startedAt));
      }
    });
    el.addEventListener('pointerleave', () => {
      if (!dismissed && !el.contains(document.activeElement)) scheduleDismiss(remaining);
    });
    el.addEventListener('focusin', () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
        remaining = Math.max(1200, remaining - (Date.now() - startedAt));
      }
    });
    el.addEventListener('focusout', () => {
      if (!dismissed) scheduleDismiss(Math.max(1200, remaining));
    });

    if (hasAction) {
      const actBtn = document.createElement('button');
      actBtn.type = 'button';
      actBtn.className = 'lc-btn lc-btn-sm lc-toast-action';
      actBtn.textContent = opts.actionLabel;
      actBtn.addEventListener('click', async () => {
        actBtn.disabled = true;
        try {
          await opts.onAction();
          removeToast(true);
        } catch (err) {
          actBtn.disabled = false;
          toast(err?.message || String(err), true);
        }
      });
      actions.appendChild(actBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'lc-toast-close';
    closeBtn.setAttribute('aria-label', 'Dismiss notification');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => removeToast(true));
    actions.appendChild(closeBtn);

    el.appendChild(actions);
    toastsEl.appendChild(el);
    activeToasts.push(el);
    try {
      if (typeof el.showPopover === 'function') el.showPopover();
    } catch {
      // fallback: stays inline inside .lc-toasts
    }
    syncToastOffsets();
    announce(hasAction ? `${msg}. Actions available.` : String(msg ?? ''));
    scheduleDismiss(duration);
    return () => removeToast(false);
  }

  // --- In-app Dialogs (native <dialog>, zero browser alert/confirm/prompt) ---
  function confirm({
    title = 'Confirm action',
    message = '',
    confirmLabel = 'Confirm',
    cancelLabel = 'Cancel',
    danger = false,
    checkboxLabel = '',
  } = {}) {
    return new Promise((resolve) => {
      const dlg = document.createElement('dialog');
      dlg.className = 'lc-dialog lc-dialog-sm';
      dlg.setAttribute('closedby', 'any');
      const titleId = `lc-dlg-t-${Math.random().toString(36).slice(2, 8)}`;
      dlg.setAttribute('aria-labelledby', titleId);
      dlg.innerHTML = `
        <form method="dialog" class="lc-form">
          <div class="lc-dialog-header"><h1 id="${titleId}" class="lc-dialog-title">${esc(title)}</h1></div>
          ${message ? `<p class="lc-dialog-msg">${esc(message)}</p>` : ''}
          ${checkboxLabel ? `<label class="lc-check-row"><input type="checkbox" name="opt" /><span>${esc(checkboxLabel)}</span></label>` : ''}
          <div class="lc-dialog-actions">
            <button type="submit" value="cancel" class="lc-btn" ${danger ? 'autofocus' : ''}>${esc(cancelLabel)}</button>
            <button type="submit" value="confirm" class="lc-btn ${danger ? 'lc-btn-danger-solid' : 'lc-btn-primary'}" ${danger ? '' : 'autofocus'}>${esc(confirmLabel)}</button>
          </div>
        </form>
      `;
      document.body.appendChild(dlg);
      setupDialogLightDismiss(dlg);
      dlg.addEventListener('close', () => {
        const val = dlg.returnValue;
        dlg.returnValue = '';
        dlg.remove();
        resolve(val === 'confirm');
      });
      dlg.showModal();
    });
  }

  function prompt({
    title = 'Enter value',
    message = '',
    label = '',
    defaultValue = '',
    placeholder = '',
    confirmLabel = 'Continue',
    cancelLabel = 'Cancel',
    inputType = 'text',
    required = true,
  } = {}) {
    return new Promise((resolve) => {
      const dlg = document.createElement('dialog');
      dlg.className = 'lc-dialog lc-dialog-sm';
      dlg.setAttribute('closedby', 'any');
      const titleId = `lc-pr-t-${Math.random().toString(36).slice(2, 8)}`;
      const inputId = `lc-pr-i-${Math.random().toString(36).slice(2, 8)}`;
      dlg.setAttribute('aria-labelledby', titleId);
      dlg.innerHTML = `
        <form method="dialog" class="lc-form">
          <div class="lc-dialog-header"><h1 id="${titleId}" class="lc-dialog-title">${esc(title)}</h1></div>
          ${message ? `<p class="lc-dialog-msg">${esc(message)}</p>` : ''}
          <label class="lc-field" for="${inputId}">
            ${label ? `<span>${esc(label)}</span>` : ''}
            <input id="${inputId}" name="val" type="${esc(inputType)}" class="lc-input" value="${esc(defaultValue)}" placeholder="${esc(placeholder)}" ${required ? 'required' : ''} autofocus />
          </label>
          <div class="lc-dialog-actions">
            <button type="button" class="lc-btn" data-cancel>${esc(cancelLabel)}</button>
            <button type="submit" value="confirm" class="lc-btn lc-btn-primary">${esc(confirmLabel)}</button>
          </div>
        </form>
      `;
      document.body.appendChild(dlg);
      setupDialogLightDismiss(dlg);
      const inp = dlg.querySelector('input');
      dlg.querySelector('[data-cancel]')?.addEventListener('click', () => {
        dlg.returnValue = 'cancel';
        dlg.close();
      });
      inp?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && isImeEnter(ev)) {
          ev.preventDefault();
        }
      });
      dlg.addEventListener('close', () => {
        const val = dlg.returnValue === 'confirm' ? (inp?.value ?? '') : null;
        dlg.returnValue = '';
        dlg.remove();
        resolve(val);
      });
      dlg.showModal();
      inp?.select();
    });
  }

  function chooseDialog({
    title = 'Choose action',
    message = '',
    selectLabel = '',
    selectOptions = [],
    defaultSelect = '',
    choices = [],
    cancelLabel = 'Cancel',
  } = {}) {
    return new Promise((resolve) => {
      const dlg = document.createElement('dialog');
      dlg.className = 'lc-dialog lc-dialog-sm';
      dlg.setAttribute('closedby', 'any');
      const titleId = `lc-ch-t-${Math.random().toString(36).slice(2, 8)}`;
      const selId = `lc-ch-s-${Math.random().toString(36).slice(2, 8)}`;
      dlg.setAttribute('aria-labelledby', titleId);
      dlg.innerHTML = `
        <form method="dialog" class="lc-form">
          <div class="lc-dialog-header"><h1 id="${titleId}" class="lc-dialog-title">${esc(title)}</h1></div>
          ${message ? `<p class="lc-dialog-msg">${esc(message)}</p>` : ''}
          ${
            selectOptions.length
              ? `<label class="lc-field" for="${selId}">
                  <span>${esc(selectLabel || 'Destination')}</span>
                  <select id="${selId}" name="target" class="lc-input">
                    ${selectOptions
                      .map(
                        (o) =>
                          `<option value="${esc(o.value)}" ${String(o.value) === String(defaultSelect) ? 'selected' : ''}>${esc(o.label)}</option>`,
                      )
                      .join('')}
                  </select>
                </label>`
              : ''
          }
          <div class="lc-choice-stack">
            ${choices
              .map(
                (c, i) => `<button type="button" class="lc-choice-btn${c.danger ? ' is-danger' : c.primary ? ' is-primary' : ''}" data-choice="${i}" ${c.disabled ? 'disabled' : ''}>
                  <span class="lc-choice-label">${esc(c.label)}</span>
                  ${c.description ? `<span class="lc-choice-desc">${esc(c.description)}</span>` : ''}
                </button>`,
              )
              .join('')}
          </div>
          <div class="lc-dialog-actions">
            <button type="button" class="lc-btn" data-cancel autofocus>${esc(cancelLabel)}</button>
          </div>
        </form>
      `;
      document.body.appendChild(dlg);
      setupDialogLightDismiss(dlg);
      let picked = null;
      const sel = dlg.querySelector('select');
      dlg.querySelector('[data-cancel]')?.addEventListener('click', () => dlg.close());
      dlg.querySelectorAll('[data-choice]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-choice'));
          picked = { id: choices[idx]?.id, selectValue: sel ? sel.value : null };
          dlg.close();
        });
      });
      dlg.addEventListener('close', () => {
        dlg.remove();
        resolve(picked);
      });
      dlg.showModal();
    });
  }

  // --- Context Menu Engine (right-click + ⋯ button, submenus, keyboard, long-press) ---
  const menuProviders = new Map();
  let activeMenuClose = null;

  function registerContextMenuProvider(targetType, fn) {
    const key = String(targetType || '');
    const set = menuProviders.get(key) ?? new Set();
    set.add(fn);
    menuProviders.set(key, set);
    return () => set.delete(fn);
  }

  function buildContextMenu(targetType, payload, baseItems = []) {
    const out = [...(baseItems || [])];
    const providers = menuProviders.get(String(targetType || ''));
    if (providers) {
      for (const fn of providers) {
        try {
          const extra = fn(payload) || [];
          if (extra.length) {
            if (out.length && !out[out.length - 1]?.separator && !extra[0]?.separator) {
              out.push({ separator: true });
            }
            out.push(...extra);
          }
        } catch (err) {
          console.warn(`Context menu provider "${targetType}" error:`, err);
        }
      }
    }
    // Trim duplicate/leading/trailing separators
    const cleaned = [];
    for (const item of out) {
      if (!item || item.hidden) continue;
      if (item.separator) {
        if (!cleaned.length || cleaned[cleaned.length - 1].separator) continue;
      }
      cleaned.push(item);
    }
    while (cleaned.length && cleaned[cleaned.length - 1].separator) cleaned.pop();
    return cleaned;
  }

  function closeContextMenu() {
    if (activeMenuClose) {
      const fn = activeMenuClose;
      activeMenuClose = null;
      fn();
    }
  }

  function createMenuEl(items, parentAnchor, onCloseAll, isSubmenu = false) {
    const menu = document.createElement('div');
    menu.className = `lc-menu${isSubmenu ? ' lc-submenu' : ''}`;
    // Use popover="manual" so releasing the right mouse button outside the menu
    // does not trigger native popover light-dismiss and auto-close the menu.
    // Outside-click, scroll, resize, Escape, and Tab dismissal are handled explicitly below.
    menu.setAttribute('popover', 'manual');
    menu.setAttribute('role', 'menu');
    menu.tabIndex = -1;

    let openSub = null;
    const closeSub = () => {
      if (openSub) {
        openSub.hide();
        openSub = null;
      }
    };

    const buttons = [];

    for (const item of items) {
      if (item.separator) {
        const sep = document.createElement('div');
        sep.className = 'lc-menu-sep';
        sep.setAttribute('role', 'separator');
        menu.appendChild(sep);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `lc-menu-item${item.danger ? ' is-danger' : ''}`;
      btn.setAttribute('role', item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem');
      if (item.checked !== undefined) btn.setAttribute('aria-checked', item.checked ? 'true' : 'false');
      btn.tabIndex = -1;
      if (item.disabled) {
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
      }
      const hasSub = Array.isArray(item.submenu) && item.submenu.length > 0;
      if (hasSub) {
        btn.setAttribute('aria-haspopup', 'menu');
        btn.setAttribute('aria-expanded', 'false');
      }

      const iconHtml = item.icon ? `<span class="lc-menu-icon" aria-hidden="true">${esc(item.icon)}</span>` : `<span class="lc-menu-icon" aria-hidden="true">${item.checked ? '✓' : ''}</span>`;
      const rightHtml = hasSub
        ? `<span class="lc-menu-sub-arrow" aria-hidden="true">▸</span>`
        : item.shortcut
          ? `<kbd class="lc-menu-kbd">${esc(item.shortcut)}</kbd>`
          : '';
      btn.innerHTML = `${iconHtml}<span class="lc-menu-label">${esc(item.label)}</span>${rightHtml}`;

      const openSubmenu = () => {
        if (!hasSub || item.disabled) return;
        closeSub();
        const r = btn.getBoundingClientRect();
        const sub = createMenuEl(item.submenu, { left: r.right + 2, top: r.top, altLeft: r.left - 2 }, onCloseAll, true);
        openSub = sub;
        btn.setAttribute('aria-expanded', 'true');
        sub.show();
        sub.el.addEventListener(
          'toggle',
          (ev) => {
            if (ev.newState === 'closed') btn.setAttribute('aria-expanded', 'false');
          },
          { once: true },
        );
      };

      if (hasSub) {
        btn.addEventListener('pointerenter', openSubmenu);
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openSubmenu();
          openSub?.focusFirst();
        });
      } else {
        btn.addEventListener('pointerenter', closeSub);
        btn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          if (item.disabled) return;
          onCloseAll();
          try {
            const handler =
              typeof item.onSelect === 'function'
                ? item.onSelect
                : typeof item.action === 'function'
                  ? item.action
                  : null;
            if (handler) {
              await handler();
            } else {
              console.warn(`[ux] Context menu item "${item.label}" has no onSelect handler`);
            }
          } catch (err) {
            toast(err?.message || String(err), true);
            window.LibreCollab?.reportError?.(err, { source: 'context-menu', label: item.label });
          }
        });
      }

      menu.appendChild(btn);
      if (!item.disabled) buttons.push({ btn, openSubmenu, hasSub });
    }

    document.body.appendChild(menu);

    const position = () => {
      const pad = 8;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const w = menu.offsetWidth || 200;
      const h = menu.offsetHeight || 120;
      let left = parentAnchor.left;
      let top = parentAnchor.top;
      if (parentAnchor.alignEnd) {
        left = parentAnchor.right - w;
      }
      if (left + w + pad > vw) {
        left = parentAnchor.altLeft !== undefined ? parentAnchor.altLeft - w : vw - w - pad;
      }
      if (left < pad) left = pad;
      if (top + h + pad > vh) {
        top = parentAnchor.altTop !== undefined ? parentAnchor.altTop - h : vh - h - pad;
      }
      if (top < pad) top = pad;
      menu.style.left = `${Math.round(left)}px`;
      menu.style.top = `${Math.round(top)}px`;
    };

    const focusIndex = (idx) => {
      if (!buttons.length) return;
      const wrapped = ((idx % buttons.length) + buttons.length) % buttons.length;
      buttons[wrapped].btn.focus();
    };

    let typeBuf = '';
    let typeTimer = null;
    menu.addEventListener('keydown', (ev) => {
      const curIdx = buttons.findIndex((b) => b.btn === document.activeElement);
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        focusIndex(curIdx < 0 ? 0 : curIdx + 1);
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        focusIndex(curIdx <= 0 ? buttons.length - 1 : curIdx - 1);
      } else if (ev.key === 'Home') {
        ev.preventDefault();
        focusIndex(0);
      } else if (ev.key === 'End') {
        ev.preventDefault();
        focusIndex(buttons.length - 1);
      } else if (ev.key === 'ArrowRight' && curIdx >= 0 && buttons[curIdx].hasSub) {
        ev.preventDefault();
        buttons[curIdx].openSubmenu();
        openSub?.focusFirst();
      } else if (ev.key === 'ArrowLeft' && isSubmenu) {
        ev.preventDefault();
        ev.stopPropagation();
        hide();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        onCloseAll();
      } else if (ev.key === 'Tab') {
        onCloseAll();
      } else if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        typeBuf += ev.key.toLowerCase();
        if (typeTimer) clearTimeout(typeTimer);
        typeTimer = setTimeout(() => {
          typeBuf = '';
        }, 500);
        const match = buttons.findIndex((b) =>
          (b.btn.querySelector('.lc-menu-label')?.textContent || '').trim().toLowerCase().startsWith(typeBuf),
        );
        if (match >= 0) buttons[match].btn.focus();
      }
    });

    const hide = () => {
      closeSub();
      try {
        if (menu.matches?.(':popover-open')) menu.hidePopover();
      } catch {
        // ignore
      }
      menu.remove();
    };

    const show = () => {
      try {
        if (typeof menu.showPopover === 'function') menu.showPopover();
      } catch {
        menu.style.display = 'block';
      }
      position();
      if (!isSubmenu) focusIndex(0);
    };

    return {
      el: menu,
      show,
      hide,
      focusFirst: () => focusIndex(0),
    };
  }

  function showContextMenu(anchorOrEvent, items, opts = {}) {
    const cleaned = (items || []).filter((i) => i && !i.hidden);
    if (!cleaned.length) return;
    closeContextMenu();

    let anchor;
    let returnFocusEl = null;
    if (anchorOrEvent instanceof Element) {
      returnFocusEl = anchorOrEvent;
      const r = anchorOrEvent.getBoundingClientRect();
      anchor = {
        left: r.left,
        right: r.right,
        top: r.bottom + 4,
        altTop: r.top - 4,
        alignEnd: Boolean(opts.alignEnd),
      };
    } else if (anchorOrEvent && typeof anchorOrEvent.clientX === 'number') {
      anchor = {
        left: anchorOrEvent.clientX,
        right: anchorOrEvent.clientX,
        top: anchorOrEvent.clientY,
        altTop: anchorOrEvent.clientY,
      };
      if (anchorOrEvent.target instanceof Element) returnFocusEl = anchorOrEvent.target;
    } else {
      anchor = { left: 120, right: 120, top: 120 };
    }

    let closed = false;
    let rootMenu = null;
    const closeAll = () => {
      if (closed) return;
      closed = true;
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', closeAll);
      rootMenu?.hide();
      if (activeMenuClose === closeAll) activeMenuClose = null;
      if (returnFocusEl?.isConnected && opts.restoreFocus !== false && typeof returnFocusEl.focus === 'function') {
        if (returnFocusEl.tagName === 'BUTTON') returnFocusEl.focus({ preventScroll: true });
      }
    };

    const onOutside = (ev) => {
      if (rootMenu && ev.target instanceof Node && ev.target.closest?.('.lc-menu')) return;
      // Ignore the originating right-button down event while the context menu is still opening.
      if (ev.button === 2 && performance.now() - openedAt < 250) return;
      closeAll();
    };
    const openedAt = performance.now();
    const onScroll = (ev) => {
      if (ev.target instanceof Node && ev.target.closest?.('.lc-menu')) return;
      closeAll();
    };

    rootMenu = createMenuEl(cleaned, anchor, closeAll, false);
    rootMenu.el.addEventListener('toggle', (ev) => {
      if (ev.newState === 'closed' && !closed) closeAll();
    });
    activeMenuClose = closeAll;
    rootMenu.show();

    setTimeout(() => {
      if (!closed) {
        document.addEventListener('pointerdown', onOutside, true);
        document.addEventListener('scroll', onScroll, true);
        window.addEventListener('resize', closeAll);
      }
    }, 0);
  }

  function bindContextMenu(el, getItems, opts = {}) {
    if (!el) return () => {};
    const onCtx = (ev) => {
      if (opts.skipSelector && ev.target instanceof Element && ev.target.closest(opts.skipSelector)) return;
      const items = typeof getItems === 'function' ? getItems(ev) : getItems;
      if (!items || !items.length) return;
      ev.preventDefault();
      ev.stopPropagation();
      showContextMenu(ev, items, { ...opts, restoreFocus: false });
    };
    let pressTimer = null;
    let pressStart = null;
    const onTouchStart = (ev) => {
      if (ev.touches.length !== 1) return;
      const t = ev.touches[0];
      pressStart = { x: t.clientX, y: t.clientY };
      pressTimer = setTimeout(() => {
        const items = typeof getItems === 'function' ? getItems(ev) : getItems;
        if (items && items.length) {
          showContextMenu({ clientX: pressStart.x, clientY: pressStart.y, target: el }, items, { restoreFocus: false });
        }
        pressTimer = null;
      }, 520);
    };
    const onTouchMove = (ev) => {
      if (!pressTimer || !pressStart) return;
      const t = ev.touches[0];
      if (!t || Math.hypot(t.clientX - pressStart.x, t.clientY - pressStart.y) > 10) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    };
    const clearTouch = () => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    };
    el.addEventListener('contextmenu', onCtx);
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('touchend', clearTouch, { passive: true });
    el.addEventListener('touchcancel', clearTouch, { passive: true });
    return () => {
      clearTouch();
      el.removeEventListener('contextmenu', onCtx);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', clearTouch);
      el.removeEventListener('touchcancel', clearTouch);
    };
  }

  // --- Inline Rename (IME-safe Enter/Esc/blur) ---
  function startInlineRename(targetEl, currentValue, onCommit) {
    if (!targetEl || targetEl.dataset.lcRenaming === '1') return;
    targetEl.dataset.lcRenaming = '1';
    const origHtml = targetEl.innerHTML;
    const origText = String(currentValue ?? targetEl.textContent ?? '');
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'lc-inline-rename';
    inp.value = origText;
    inp.setAttribute('aria-label', 'Rename');
    targetEl.innerHTML = '';
    targetEl.appendChild(inp);
    inp.focus();
    inp.select();

    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      delete targetEl.dataset.lcRenaming;
      const next = inp.value.trim();
      if (!save || !next || next === origText.trim()) {
        targetEl.innerHTML = origHtml;
        return;
      }
      targetEl.textContent = next;
      try {
        await onCommit(next);
      } catch (err) {
        targetEl.innerHTML = origHtml;
        toast(err?.message || String(err), true);
      }
    };

    inp.addEventListener('click', (ev) => ev.stopPropagation());
    inp.addEventListener('dblclick', (ev) => ev.stopPropagation());
    inp.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') {
        ev.preventDefault();
        if (isImeEnter(ev)) return;
        void finish(true);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        void finish(false);
      }
    });
    inp.addEventListener('blur', () => void finish(true));
  }

  // --- Template Registry & Gallery Picker ---
  const templates = new Map();

  function registerTemplate(tpl) {
    if (!tpl || !tpl.id) return () => {};
    templates.set(tpl.id, { order: 100, category: 'General', mediaType: 'text/markdown', ...tpl });
    return () => templates.delete(tpl.id);
  }

  function getTemplates() {
    return [...templates.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.label.localeCompare(b.label));
  }

  function openTemplatePicker({ onSelect, title = 'Create from template' } = {}) {
    return new Promise((resolve) => {
      const all = getTemplates();
      const cats = ['All', ...new Set(all.map((t) => t.category || 'General'))];
      let activeCat = 'All';
      let query = '';
      let picked = null;

      const dlg = document.createElement('dialog');
      dlg.className = 'lc-dialog lc-dialog-wide';
      dlg.setAttribute('closedby', 'any');
      const titleId = `lc-tpl-t-${Math.random().toString(36).slice(2, 8)}`;
      dlg.setAttribute('aria-labelledby', titleId);
      dlg.innerHTML = `
        <div class="lc-dialog-header">
          <h1 id="${titleId}" class="lc-dialog-title">${esc(title)}</h1>
          <button type="button" class="lc-btn lc-btn-sm" data-close>Close</button>
        </div>
        <div class="lc-tpl-toolbar">
          <input type="search" class="lc-input" data-search placeholder="Search templates..." aria-label="Search templates" autofocus />
          <div class="lc-tpl-cats" role="tablist" aria-label="Template categories">
            ${cats.map((c) => `<button type="button" role="tab" class="lc-tpl-cat${c === 'All' ? ' is-active' : ''}" data-cat="${esc(c)}" aria-selected="${c === 'All' ? 'true' : 'false'}">${esc(c)}</button>`).join('')}
          </div>
        </div>
        <div class="lc-tpl-grid" data-grid></div>
      `;
      document.body.appendChild(dlg);
      setupDialogLightDismiss(dlg);

      const grid = dlg.querySelector('[data-grid]');
      const searchInp = dlg.querySelector('[data-search]');

      const paint = () => {
        const q = query.trim().toLowerCase();
        const filtered = all.filter((t) => {
          if (activeCat !== 'All' && (t.category || 'General') !== activeCat) return false;
          if (!q) return true;
          return `${t.label} ${t.description || ''} ${t.mediaType} ${t.category || ''}`.toLowerCase().includes(q);
        });
        if (!filtered.length) {
          grid.innerHTML = `<div class="lc-empty-sm">No templates match "${esc(query)}".</div>`;
          return;
        }
        grid.innerHTML = filtered
          .map(
            (t) => `<button type="button" class="lc-tpl-card" data-tpl="${esc(t.id)}">
              <div class="lc-tpl-card-head">
                <span class="lc-tpl-icon" aria-hidden="true">${esc(t.icon || '📄')}</span>
                <span class="lc-tag">${esc((t.mediaType || '').replace('text/vnd.', '').replace('text/', ''))}</span>
              </div>
              <div class="lc-tpl-name">${esc(t.label)}</div>
              <div class="lc-tpl-desc">${esc(t.description || '')}</div>
            </button>`,
          )
          .join('');
        grid.querySelectorAll('[data-tpl]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const tpl = templates.get(btn.getAttribute('data-tpl'));
            if (!tpl) return;
            picked = tpl;
            dlg.close();
          });
        });
      };

      dlg.querySelector('[data-close]')?.addEventListener('click', () => dlg.close());
      searchInp?.addEventListener('input', () => {
        query = searchInp.value;
        paint();
      });
      searchInp?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && !isImeEnter(ev)) {
          const first = grid.querySelector('.lc-tpl-card');
          if (first) {
            ev.preventDefault();
            first.click();
          }
        }
      });
      dlg.querySelectorAll('[data-cat]').forEach((btn) => {
        btn.addEventListener('click', () => {
          activeCat = btn.getAttribute('data-cat');
          dlg.querySelectorAll('[data-cat]').forEach((b) => {
            const active = b.getAttribute('data-cat') === activeCat;
            b.classList.toggle('is-active', active);
            b.setAttribute('aria-selected', active ? 'true' : 'false');
          });
          paint();
        });
      });

      dlg.addEventListener('close', async () => {
        dlg.remove();
        if (picked && typeof onSelect === 'function') {
          try {
            await onSelect(picked);
          } catch (err) {
            toast(err?.message || String(err), true);
          }
        }
        resolve(picked);
      });

      paint();
      dlg.showModal();
    });
  }

  // --- Unified Command Palette (Ctrl/Cmd+K) ---
  const commands = new Map();
  const searchProviders = new Map();
  let cmdkOpen = false;

  function registerCommand(cmd) {
    if (!cmd || !cmd.id) return () => {};
    commands.set(cmd.id, cmd);
    return () => commands.delete(cmd.id);
  }

  function registerSearchProvider(provider) {
    if (!provider || !provider.id) return () => {};
    searchProviders.set(provider.id, provider);
    return () => searchProviders.delete(provider.id);
  }

  function openCommandPalette(initialQuery = '') {
    if (cmdkOpen) return;
    cmdkOpen = true;
    const dlg = document.createElement('dialog');
    dlg.className = 'lc-dialog lc-cmdk-dialog';
    dlg.setAttribute('closedby', 'any');
    dlg.setAttribute('aria-label', 'Command palette');
    dlg.innerHTML = `
      <div class="lc-cmdk-search-row">
        <span class="lc-cmdk-icon" aria-hidden="true">⌘</span>
        <input type="search" class="lc-cmdk-input" placeholder="Search pages, commands, or templates…" aria-label="Search pages, commands, or templates" autocomplete="off" spellcheck="false" autofocus />
        <kbd class="lc-kbd">Esc</kbd>
      </div>
      <div class="lc-cmdk-results" role="listbox" aria-label="Results"></div>
      <div class="lc-cmdk-foot">
        <span><kbd class="lc-kbd">↑↓</kbd> navigate</span>
        <span><kbd class="lc-kbd">↵</kbd> run</span>
        <span><kbd class="lc-kbd">Esc</kbd> close</span>
      </div>
    `;
    document.body.appendChild(dlg);
    setupDialogLightDismiss(dlg);

    const input = dlg.querySelector('.lc-cmdk-input');
    const resultsEl = dlg.querySelector('.lc-cmdk-results');
    input.value = initialQuery;

    let flatEntries = [];
    let selectedIdx = 0;
    let searchSeq = 0;

    const collectStatic = () => {
      const list = [];
      for (const cmd of commands.values()) {
        if (cmd.requiresPermission && !hasPermission(cmd.requiresPermission)) continue;
        if (typeof cmd.when === 'function' && !cmd.when()) continue;
        list.push({
          id: `cmd:${cmd.id}`,
          group: cmd.group || 'Commands',
          label: cmd.label,
          subtitle: cmd.subtitle || '',
          keywords: cmd.keywords || '',
          icon: cmd.icon || '⚡',
          shortcut: cmd.shortcut || '',
          run: cmd.run,
        });
      }
      return list;
    };

    const renderEntries = (entries) => {
      flatEntries = entries;
      if (!entries.length) {
        resultsEl.innerHTML = `<div class="lc-empty-sm" style="padding:18px;text-align:center">No matching pages or commands.</div>`;
        selectedIdx = -1;
        return;
      }
      if (selectedIdx < 0 || selectedIdx >= entries.length) selectedIdx = 0;
      const groups = new Map();
      entries.forEach((e, i) => {
        const g = e.group || 'Results';
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push({ entry: e, idx: i });
      });
      resultsEl.innerHTML = [...groups.entries()]
        .map(
          ([g, rows]) => `<div class="lc-cmdk-group">
            <div class="lc-cmdk-group-label">${esc(g)}</div>
            ${rows
              .map(
                ({ entry, idx }) => `<button type="button" role="option" aria-selected="${idx === selectedIdx ? 'true' : 'false'}" class="lc-cmdk-item${idx === selectedIdx ? ' is-selected' : ''}" data-idx="${idx}">
                  <span class="lc-cmdk-item-icon" aria-hidden="true">${esc(entry.icon || '•')}</span>
                  <span class="lc-cmdk-item-body">
                    <span class="lc-cmdk-item-label">${esc(entry.label)}</span>
                    ${entry.subtitle ? `<span class="lc-cmdk-item-sub">${esc(entry.subtitle)}</span>` : ''}
                  </span>
                  ${entry.shortcut ? `<kbd class="lc-kbd">${esc(entry.shortcut)}</kbd>` : ''}
                </button>`,
              )
              .join('')}
          </div>`,
        )
        .join('');
      resultsEl.querySelectorAll('.lc-cmdk-item').forEach((btn) => {
        btn.addEventListener('pointerenter', () => {
          selectedIdx = Number(btn.getAttribute('data-idx'));
          syncSelected();
        });
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-idx'));
          void execute(idx);
        });
      });
      syncSelected();
    };

    const syncSelected = () => {
      resultsEl.querySelectorAll('.lc-cmdk-item').forEach((btn) => {
        const active = Number(btn.getAttribute('data-idx')) === selectedIdx;
        btn.classList.toggle('is-selected', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
        if (active) btn.scrollIntoView({ block: 'nearest' });
      });
    };

    const execute = async (idx) => {
      const entry = flatEntries[idx];
      if (!entry) return;
      dlg.close();
      try {
        await entry.run();
      } catch (err) {
        toast(err?.message || String(err), true);
      }
    };

    const refresh = async () => {
      const seq = ++searchSeq;
      const q = input.value.trim();
      const staticItems = collectStatic();
      const scoredStatic = staticItems
        .map((item) => ({
          item,
          score: q
            ? Math.max(
                fuzzyScore(item.label, q),
                fuzzyScore(item.subtitle, q) * 0.7,
                fuzzyScore(item.keywords, q) * 0.8,
                fuzzyScore(item.group, q) * 0.5,
              )
            : 50,
        }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.item);

      // Paint static immediately for instant feedback
      const initial = scoredStatic.slice(0, q ? 24 : 30);
      renderEntries(initial);

      // Fetch dynamic search providers (pages, etc.)
      const dynamicResults = [];
      await Promise.all(
        [...searchProviders.values()].map(async (prov) => {
          try {
            const res = (await prov.search(q)) || [];
            for (const r of res) {
              dynamicResults.push({ group: r.group || prov.label || 'Pages', ...r });
            }
          } catch {
            // ignore provider failure
          }
        }),
      );
      if (seq !== searchSeq) return;
      if (dynamicResults.length) {
        const merged = q
          ? [...dynamicResults.slice(0, 14), ...scoredStatic.slice(0, 18)]
          : [...dynamicResults.slice(0, 8), ...scoredStatic.slice(0, 22)];
        renderEntries(merged);
      }
    };

    let debounce = null;
    let pendingRefresh = null;
    const runRefresh = () => {
      const p = refresh().finally(() => {
        if (pendingRefresh === p) pendingRefresh = null;
      });
      pendingRefresh = p;
      return p;
    };

    input.addEventListener('input', () => {
      searchSeq++;
      selectedIdx = 0;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        debounce = null;
        void runRefresh();
      }, 50);
    });

    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        if (flatEntries.length) {
          selectedIdx = (selectedIdx + 1) % flatEntries.length;
          syncSelected();
        }
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (flatEntries.length) {
          selectedIdx = (selectedIdx - 1 + flatEntries.length) % flatEntries.length;
          syncSelected();
        }
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        if (isImeEnter(ev)) return;
        if (debounce) {
          clearTimeout(debounce);
          debounce = null;
          const p = runRefresh();
          const runSeq = searchSeq;
          void p.then(() => {
            if (cmdkOpen && dlg.open && runSeq === searchSeq) void execute(selectedIdx);
          });
          return;
        }
        if (pendingRefresh) {
          const runSeq = searchSeq;
          void pendingRefresh.then(() => {
            if (cmdkOpen && dlg.open && runSeq === searchSeq) void execute(selectedIdx);
          });
          return;
        }
        void execute(selectedIdx);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        dlg.close();
      }
    });

    dlg.addEventListener('close', () => {
      if (debounce) clearTimeout(debounce);
      debounce = null;
      cmdkOpen = false;
      dlg.remove();
    });

    void runRefresh();
    dlg.showModal();
  }

  // --- Shared Move Dialog ---
  function openMoveDialog({
    items = [],
    workspaces = [],
    folders = [],
    pages = [],
    currentWorkspaceId = 'experimenting',
    currentSpace = 'general',
    onMove,
  } = {}) {
    return new Promise((resolve) => {
      if (!items.length) return resolve(null);
      const ids = items.map((i) => i.id);
      const idSet = new Set(ids);
      const wsOpts = workspaces.length ? workspaces : [{ id: currentWorkspaceId, name: currentWorkspaceId }];
      const folderSet = new Set(['general', currentSpace, ...folders.filter(Boolean)]);
      const parentChoices = pages.filter((p) => !idSet.has(p.id));

      const dlg = document.createElement('dialog');
      dlg.className = 'lc-dialog lc-dialog-sm';
      dlg.setAttribute('closedby', 'any');
      const titleId = `lc-mv-t-${Math.random().toString(36).slice(2, 8)}`;
      dlg.setAttribute('aria-labelledby', titleId);
      dlg.innerHTML = `
        <form method="dialog" class="lc-form">
          <div class="lc-dialog-header">
            <h1 id="${titleId}" class="lc-dialog-title">Move ${items.length === 1 ? `"${esc(items[0].title)}"` : `${items.length} items`}</h1>
            <button type="button" class="lc-btn lc-btn-sm" data-cancel>Close</button>
          </div>
          <label class="lc-field">
            <span>Workspace space</span>
            <select name="workspaceId" class="lc-input">
              ${wsOpts.map((w) => `<option value="${esc(w.id)}" ${w.id === currentWorkspaceId ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}
            </select>
          </label>
          <label class="lc-field">
            <span>Folder</span>
            <input name="space" class="lc-input" list="lc-mv-folders" value="${esc(currentSpace || 'general')}" placeholder="general" />
            <datalist id="lc-mv-folders">${[...folderSet].sort().map((f) => `<option value="${esc(f)}"></option>`).join('')}</datalist>
          </label>
          <label class="lc-field">
            <span>Parent page (optional)</span>
            <select name="parentId" class="lc-input">
              <option value="__keep__">Keep current parent</option>
              <option value="">(Top level — no parent)</option>
              ${parentChoices.map((p) => `<option value="${esc(p.id)}">${esc(p.metadata?.icon ? `${p.metadata.icon} ` : '')}${esc(p.title)} (${esc(p.space)})</option>`).join('')}
            </select>
          </label>
          <div class="lc-dialog-actions">
            <button type="button" class="lc-btn" data-cancel>Cancel</button>
            <button type="submit" value="confirm" class="lc-btn lc-btn-primary">Move</button>
          </div>
        </form>
      `;
      document.body.appendChild(dlg);
      setupDialogLightDismiss(dlg);
      let result = null;
      dlg.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', () => dlg.close()));
      dlg.querySelector('form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target);
        const workspaceId = String(fd.get('workspaceId') || currentWorkspaceId);
        const space = String(fd.get('space') || 'general').trim().toLowerCase() || 'general';
        const rawParent = String(fd.get('parentId') || '__keep__');
        const payload = { ids, workspaceId, space };
        if (rawParent !== '__keep__') payload.parentId = rawParent || null;
        try {
          if (typeof onMove === 'function') await onMove(payload);
          else await fetchJson('/api/content/bulk-move', { method: 'POST', body: JSON.stringify(payload) });
          result = payload;
          dlg.close();
        } catch (err) {
          toast(err?.message || String(err), true);
        }
      });
      dlg.addEventListener('close', () => {
        dlg.remove();
        resolve(result);
      });
      dlg.showModal();
    });
  }

  // --- Shared Trash Recovery Dialog ---
  async function openTrashDialog({ workspaceId, onRestored } = {}) {
    const dlg = document.createElement('dialog');
    dlg.className = 'lc-dialog lc-dialog-wide';
    dlg.setAttribute('closedby', 'any');
    const titleId = `lc-tr-t-${Math.random().toString(36).slice(2, 8)}`;
    dlg.setAttribute('aria-labelledby', titleId);
    dlg.innerHTML = `
      <div class="lc-dialog-header">
        <div>
          <h1 id="${titleId}" class="lc-dialog-title">Trash</h1>
          <div class="lc-muted" style="font-size:12px">Restore accidentally deleted items or empty Trash permanently.</div>
        </div>
        <div class="lc-btn-group">
          <button type="button" class="lc-btn lc-btn-sm lc-btn-danger" data-empty hidden>Empty trash</button>
          <button type="button" class="lc-btn lc-btn-sm" data-close>Close</button>
        </div>
      </div>
      <div class="lc-trash-toolbar">
        <input type="search" class="lc-input" data-search placeholder="Filter trashed items…" aria-label="Filter trashed items" />
      </div>
      <div class="lc-trash-list" data-list><div class="lc-loading">Loading trash…</div></div>
    `;
    document.body.appendChild(dlg);
    setupDialogLightDismiss(dlg);

    const listEl = dlg.querySelector('[data-list]');
    const emptyBtn = dlg.querySelector('[data-empty]');
    const searchEl = dlg.querySelector('[data-search]');
    const canDelete = hasPermission('content.delete');
    let items = [];
    let query = '';

    const load = async () => {
      const qs = workspaceId ? `?workspace=${encodeURIComponent(workspaceId)}` : '';
      const data = await fetchJson(`/api/content/trash${qs}`).catch(() => ({ items: [] }));
      items = data.items || [];
      emptyBtn.hidden = !canDelete || items.length === 0;
      paint();
    };

    const paint = () => {
      const q = query.trim().toLowerCase();
      const filtered = q
        ? items.filter((i) => `${i.title} ${i.space} ${i.slug} ${i.mediaType}`.toLowerCase().includes(q))
        : items;
      if (!filtered.length) {
        listEl.innerHTML = `<div class="lc-empty-sm" style="padding:28px;text-align:center">${items.length ? 'No trashed items match your filter.' : 'Trash is empty.'}</div>`;
        return;
      }
      listEl.innerHTML = filtered
        .map(
          (item) => `<div class="lc-trash-row" data-id="${esc(item.id)}">
            <div class="lc-trash-meta">
              <div class="lc-strong">${esc(item.metadata?.icon ? `${item.metadata.icon} ` : '')}${esc(item.title)}</div>
              <div class="lc-muted" style="font-size:12px">${esc(item.space)}/${esc(item.slug)} · ${esc(item.mediaType)} · deleted ${esc(relativeTime(item.deletedAt))}</div>
            </div>
            <div class="lc-btn-group">
              ${canDelete ? `<button type="button" class="lc-btn lc-btn-sm lc-btn-primary" data-restore="${esc(item.id)}">Restore</button>` : ''}
              ${canDelete ? `<button type="button" class="lc-btn lc-btn-sm lc-btn-danger" data-purge="${esc(item.id)}">Delete forever</button>` : ''}
            </div>
          </div>`,
        )
        .join('');

      listEl.querySelectorAll('[data-restore]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-restore');
          try {
            const res = await fetchJson(`/api/content/${encodeURIComponent(id)}/restore`, { method: 'POST' });
            toast(`Restored "${res.item?.title || 'item'}"`, { type: 'success' });
            window.dispatchEvent(new CustomEvent('lc:trash-changed'));
            if (typeof onRestored === 'function') await onRestored(res.item);
            await load();
          } catch (err) {
            toast(err?.message || String(err), true);
          }
        });
      });

      listEl.querySelectorAll('[data-purge]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-purge');
          const item = items.find((x) => x.id === id);
          const ok = await confirm({
            title: 'Delete permanently?',
            message: `"${item?.title || 'This item'}" will be permanently removed and cannot be undone.`,
            confirmLabel: 'Delete forever',
            danger: true,
          });
          if (!ok) return;
          try {
            await fetchJson(`/api/content/${encodeURIComponent(id)}?permanent=true`, { method: 'DELETE' });
            toast('Permanently deleted item');
            window.dispatchEvent(new CustomEvent('lc:trash-changed'));
            await load();
          } catch (err) {
            toast(err?.message || String(err), true);
          }
        });
      });
    };

    emptyBtn.addEventListener('click', async () => {
      const ok = await confirm({
        title: `Empty trash (${items.length} items)?`,
        message: 'Every item in Trash will be permanently deleted. This cannot be undone.',
        confirmLabel: 'Empty trash',
        danger: true,
      });
      if (!ok) return;
      try {
        await fetchJson('/api/content/trash/empty', {
          method: 'POST',
          body: JSON.stringify({ workspaceId }),
        });
        toast('Trash emptied');
        window.dispatchEvent(new CustomEvent('lc:trash-changed'));
        await load();
      } catch (err) {
        toast(err?.message || String(err), true);
      }
    });

    searchEl.addEventListener('input', () => {
      query = searchEl.value;
      paint();
    });
    dlg.querySelector('[data-close]')?.addEventListener('click', () => dlg.close());
    dlg.addEventListener('close', () => dlg.remove());

    dlg.showModal();
    await load();
  }

  // --- Drag & Drop text file import helper ---
  function bindFileDrop(el, onFiles, opts = {}) {
    if (!el) return () => {};
    let depth = 0;
    const label = opts.label || 'Drop files to import';
    const overlay = document.createElement('div');
    overlay.className = 'lc-drop-overlay';
    overlay.hidden = true;
    overlay.textContent = label;
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    el.appendChild(overlay);

    const hasFiles = (ev) => Array.from(ev.dataTransfer?.types || []).includes('Files');

    const onEnter = (ev) => {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      depth++;
      overlay.hidden = false;
    };
    const onOver = (ev) => {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
    };
    const onLeave = (ev) => {
      if (!hasFiles(ev)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) overlay.hidden = true;
    };
    const onDrop = async (ev) => {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      ev.stopPropagation();
      depth = 0;
      overlay.hidden = true;
      const files = Array.from(ev.dataTransfer?.files || []).filter(
        (f) => f.type.startsWith('text/') || f.type === 'application/json' || TEXT_FILE_EXTS.test(f.name),
      );
      if (!files.length) {
        toast('Only text, Markdown, CSV, JSON, HTML, Mermaid, and PlantUML files are supported.', true);
        return;
      }
      const imported = [];
      for (const f of files) {
        const text = await f.text();
        imported.push({
          name: f.name,
          text,
          mediaType: inferMediaType(text, f.name),
          title: inferTitle(text, f.name),
        });
      }
      await onFiles(imported);
    };

    el.addEventListener('dragenter', onEnter);
    el.addEventListener('dragover', onOver);
    el.addEventListener('dragleave', onLeave);
    el.addEventListener('drop', onDrop);
    return () => {
      overlay.remove();
      el.removeEventListener('dragenter', onEnter);
      el.removeEventListener('dragover', onOver);
      el.removeEventListener('dragleave', onLeave);
      el.removeEventListener('drop', onDrop);
    };
  }

  // --- Soft-delete with Undo toast helper ---
  async function deleteWithUndo(item, { onDeleted, onRestored, label } = {}) {
    const title = label || item?.title || 'item';
    await fetchJson(`/api/content/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
    window.dispatchEvent(new CustomEvent('lc:trash-changed'));
    if (typeof onDeleted === 'function') await onDeleted(item);
    toast(`Moved "${title}" to Trash`, {
      actionLabel: 'Undo',
      duration: 8000,
      onAction: async () => {
        const res = await fetchJson(`/api/content/${encodeURIComponent(item.id)}/restore`, { method: 'POST' });
        window.dispatchEvent(new CustomEvent('lc:trash-changed'));
        if (typeof onRestored === 'function') await onRestored(res.item || item);
        toast(`Restored "${title}"`, { type: 'success' });
      },
    });
  }

  // --- Global Ctrl/Cmd+K Command Palette shortcut ---
  window.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k' && !ev.shiftKey && !ev.altKey) {
      if (isImeEnter(ev)) return;
      if (document.getElementById('lc-ui-root')?.hidden) return;
      // Allow Ctrl+K link shortcut inside our rich editor only when explicitly handled there
      if (ev.defaultPrevented) return;
      ev.preventDefault();
      openCommandPalette();
    }
  });

  // Note: suppress clicking disabled items / keep focus clear on window blur
  window.addEventListener('blur', closeContextMenu);

  // Built-in core Markdown templates
  registerTemplate({
    id: 'blank-markdown',
    label: 'Blank note',
    description: 'Clean Markdown page ready for writing.',
    icon: '📄',
    category: 'Notes',
    order: 1,
    mediaType: 'text/markdown',
    title: '',
    bodyText: '',
  });
  registerTemplate({
    id: 'meeting-notes',
    label: 'Meeting notes',
    description: 'Agenda, attendees, discussion notes, and action checklist.',
    icon: '📝',
    category: 'Notes',
    order: 10,
    mediaType: 'text/markdown',
    title: `Meeting Notes — ${new Date().toISOString().slice(0, 10)}`,
    bodyText: `# Meeting Notes — ${new Date().toISOString().slice(0, 10)}\n\n**Attendees:** @alice, @bob  \n**Goal:** \n\n## Agenda\n\n- [ ] Review progress since last sync\n- [ ] Resolve open blockers\n- [ ] Confirm next milestones\n\n## Notes\n\n-\n\n## Action Items\n\n- [ ] Owner: follow up on ...\n`,
  });
  registerTemplate({
    id: 'task-checklist',
    label: 'Checklist',
    description: 'Interactive task list you can check off right in view mode.',
    icon: '✅',
    category: 'Planning',
    order: 20,
    mediaType: 'text/markdown',
    title: 'Checklist',
    bodyText: `# Checklist\n\n## Today\n\n- [ ] Define goals\n- [ ] Draft first version\n- [ ] Share for review\n\n## Later\n\n- [ ] Polish details\n- [ ] Ship update\n`,
  });
  registerTemplate({
    id: 'project-spec',
    label: 'Project spec / RFC',
    description: 'Structured proposal with context, goals, architecture, and rollout.',
    icon: '🧭',
    category: 'Planning',
    order: 30,
    mediaType: 'text/markdown',
    title: 'RFC: Proposal Title',
    bodyText: `# RFC: Proposal Title\n\n**Status:** Draft  \n**Owner:** \n\n## Context\n\nWhy are we doing this now?\n\n## Goals & Non-Goals\n\n- **Goal:** \n- **Non-goal:** \n\n## Proposed Design\n\n\`\`\`mermaid\nflowchart LR\n  User --> App --> API --> DB\n\`\`\`\n\n## Rollout Plan\n\n- [ ] Prototype\n- [ ] Review\n- [ ] Release\n`,
  });
  registerTemplate({
    id: 'json-config',
    label: 'JSON config',
    description: 'Structured JSON document or configuration snippet.',
    icon: '🧩',
    category: 'Data',
    order: 70,
    mediaType: 'application/json',
    title: 'Config',
    bodyText: '{\n  "name": "example",\n  "enabled": true,\n  "options": {}\n}\n',
  });

  // Expose helper to read bootstrap lazily without circular import
  void getBootstrap;
  void navigate;

  return {
    inferMediaType,
    inferTitle,
    relativeTime,
    copyText: (text, msg) => copyText(text, msg, toast),
    setupDialogLightDismiss,
    announce,
    toast,
    confirm,
    prompt,
    chooseDialog,
    showContextMenu,
    closeContextMenu,
    registerContextMenuProvider,
    buildContextMenu,
    bindContextMenu,
    startInlineRename,
    registerTemplate,
    getTemplates,
    openTemplatePicker,
    registerCommand,
    registerSearchProvider,
    openCommandPalette,
    openMoveDialog,
    openTrashDialog,
    bindFileDrop,
    deleteWithUndo,
  };
}
