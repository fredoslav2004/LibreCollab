// Reusable, format-aware Rich Editor widget for LibreCollab
// Features: Toolbar (single tab stop), Write / Split / Preview, live render, / slash menu,
// visual emoji/cover/tag pickers, file drag-drop, URL paste wrap, keyboard shortcuts.

const EMOJI_PRESETS = [
  '📄', '📝', '📚', '📘', '📗', '📙', '🗂️', '📁',
  '💡', '🚀', '⚡', '🔥', '✨', '🎯', '🧭', '🗺️',
  '✅', '☑️', '🧪', '🔬', '🛠️', '⚙️', '🧩', '🔌',
  '📊', '📈', '📉', '🗃️', '🧱', '🏗️', '🌐', '🔒',
  '🎨', '🎬', '🎧', '📷', '💬', '🤝', '👥', '⭐',
  '🏷️', '📌', '🗓️', '⏰', '🐛', '🎉', '❤️', '🌱',
];

const COVER_PRESETS = [
  { label: 'Ocean', value: 'linear-gradient(135deg, #1d4ed8 0%, #0ea5e9 55%, #38bdf8 100%)' },
  { label: 'Forest', value: 'linear-gradient(135deg, #065f46 0%, #10b981 55%, #6ee7b7 100%)' },
  { label: 'Sunset', value: 'linear-gradient(135deg, #9a3412 0%, #ea580c 50%, #fbbf24 100%)' },
  { label: 'Dusk', value: 'linear-gradient(135deg, #312e81 0%, #6d28d9 55%, #c084fc 100%)' },
  { label: 'Rose', value: 'linear-gradient(135deg, #881337 0%, #e11d48 55%, #fda4af 100%)' },
  { label: 'Slate', value: 'linear-gradient(135deg, #0f172a 0%, #334155 55%, #64748b 100%)' },
  { label: 'Amber', value: 'linear-gradient(135deg, #78350f 0%, #d97706 55%, #fde68a 100%)' },
  { label: 'Mono', value: 'repeating-linear-gradient(45deg, #27272a 0, #27272a 10px, #3f3f46 10px, #3f3f46 20px)' },
];

const SLASH_COMMANDS = [
  { id: 'h1', label: 'Heading 1', desc: 'Large section title', icon: 'H1', insert: '# ' },
  { id: 'h2', label: 'Heading 2', desc: 'Medium section heading', icon: 'H2', insert: '## ' },
  { id: 'h3', label: 'Heading 3', desc: 'Sub-section heading', icon: 'H3', insert: '### ' },
  { id: 'task', label: 'Task checklist', desc: 'Interactive GFM checkbox items', icon: '☑', insert: '- [ ] Task one\n- [ ] Task two\n' },
  { id: 'bullet', label: 'Bullet list', desc: 'Simple unordered list', icon: '•', insert: '- Item\n- Item\n' },
  { id: 'num', label: 'Numbered list', desc: 'Ordered steps', icon: '1.', insert: '1. First step\n2. Second step\n' },
  { id: 'quote', label: 'Callout / Quote', desc: 'Highlighted blockquote', icon: '❝', insert: '> **Note:** ' },
  { id: 'divider', label: 'Divider', desc: 'Horizontal rule', icon: '—', insert: '\n---\n\n' },
  { id: 'table', label: 'Table', desc: '3-column Markdown table', icon: '⊞', insert: '| Column A | Column B | Column C |\n| --- | --- | --- |\n| Value 1 | Value 2 | Value 3 |\n' },
  { id: 'code', label: 'Code block', desc: 'Fenced syntax block', icon: '<>', insert: '```ts\n// code here\n```\n' },
  { id: 'details', label: 'Toggle / Collapsible', desc: 'Expandable details block', icon: '▸', insert: '<details>\n<summary>Click to expand</summary>\n\nHidden details here.\n\n</details>\n' },
  { id: 'mermaid', label: 'Mermaid diagram', desc: 'Live flowchart block', icon: '◇', insert: '```mermaid\nflowchart LR\n  A[Start] --> B[Process] --> C[Done]\n```\n' },
  { id: 'plantuml', label: 'PlantUML diagram', desc: 'Sequence diagram block', icon: '◫', insert: '```plantuml\n@startuml\nAlice -> Bob: Request\nBob --> Alice: Response\n@enduml\n```\n' },
  { id: 'csv', label: 'CSV table', desc: 'Embedded sortable table', icon: '▤', insert: '```csv\nname,status,owner\nAlpha,Active,Alice\nBeta,Planned,Bob\n```\n' },
  { id: 'html', label: 'HTML widget', desc: 'Sandboxed interactive HTML', icon: '◰', insert: '```html-preview\n<div style="font-family:system-ui;padding:12px">\n  <h3>Interactive Widget</h3>\n  <button onclick="this.textContent=\'Clicked!\'">Click me</button>\n</div>\n```\n' },
  { id: 'date', label: 'Today’s date', desc: 'Insert ISO date', icon: '📅', insert: () => new Date().toISOString().slice(0, 10) },
];

function isImeEnter(ev) {
  return ev.isComposing || ev.keyCode === 229;
}

function getStoredMode() {
  try {
    const m = localStorage.getItem('lc_editor_mode');
    if (m === 'write' || m === 'split' || m === 'preview') return m;
  } catch {
    // ignore
  }
  return window.innerWidth >= 900 ? 'split' : 'write';
}

function storeMode(mode) {
  try {
    localStorage.setItem('lc_editor_mode', mode);
  } catch {
    // ignore
  }
}

function wireToolbarFocusGroup(bar) {
  if (!bar || 'focusGroup' in HTMLElement.prototype) return;
  const items = () => [...bar.querySelectorAll('button:not([hidden]), select:not([hidden])')];
  const sync = () => {
    items().forEach((el, i) => {
      el.tabIndex = i === 0 ? 0 : -1;
    });
  };
  sync();
  bar.addEventListener('focusin', ({ target }) => {
    const list = items();
    if (!list.includes(target)) return;
    list.forEach((el) => {
      el.tabIndex = el === target ? 0 : -1;
    });
  });
  bar.addEventListener('keydown', (ev) => {
    const list = items();
    const idx = list.indexOf(document.activeElement);
    if (idx < 0) return;
    const rtl = getComputedStyle(bar).direction === 'rtl';
    let next = -1;
    if (ev.key === 'ArrowRight') next = (idx + (rtl ? -1 : 1) + list.length) % list.length;
    else if (ev.key === 'ArrowLeft') next = (idx + (rtl ? 1 : -1) + list.length) % list.length;
    else if (ev.key === 'Home') next = 0;
    else if (ev.key === 'End') next = list.length - 1;
    if (next >= 0) {
      ev.preventDefault();
      list[next].focus();
    }
  });
}

function formatSnippetFor(mediaType) {
  const mt = String(mediaType || '').toLowerCase();
  if (mt.includes('mermaid')) {
    return [
      { label: '+ Node', insert: '  N["New node"]\n' },
      { label: '+ Edge', insert: '  A --> B\n' },
      { label: '+ Subgraph', insert: '  subgraph Group\n    X --> Y\n  end\n' },
    ];
  }
  if (mt.includes('plantuml')) {
    return [
      { label: '+ Message', insert: 'Alice -> Bob: Hello\n' },
      { label: '+ Note', insert: 'note right of Alice: Detail\n' },
      { label: '+ Alt block', insert: 'alt success\n  Bob --> Alice: 200 OK\nelse error\n  Bob --> Alice: 400 Error\nend\n' },
    ];
  }
  if (mt === 'text/csv') {
    return [
      { label: '+ Row', insert: '\nvalue1,value2,value3' },
      { label: '+ Column', insert: ',column' },
    ];
  }
  if (mt === 'application/json') {
    return [{ label: 'Format JSON', action: 'prettify-json' }];
  }
  if (mt.includes('html')) {
    return [
      { label: '+ Card', insert: '<section style="padding:16px;border:1px solid #ddd;border-radius:8px">\n  <h2>Title</h2>\n  <p>Description</p>\n</section>\n' },
      { label: '+ Button', insert: '<button type="button" onclick="alert(\'Hi!\')">Click me</button>\n' },
    ];
  }
  return null;
}

export function createEditor(api, container, opts = {}) {
  const esc = (v) => api.esc(v);
  const item = opts.item || {};
  const initMeta = { ...(opts.metadata ?? item.metadata ?? {}) };
  let title = opts.title ?? item.title ?? '';
  let bodyText = opts.bodyText ?? item.bodyText ?? '';
  let mediaType = opts.mediaType ?? item.mediaType ?? '';
  let space = opts.space ?? item.space ?? 'general';
  let workspaceId = opts.workspaceId ?? item.workspaceId ?? '';
  let note = opts.note ?? '';
  let mode = opts.mode || getStoredMode();
  let dirty = false;
  let slashOpen = false;
  let slashStart = -1;
  let slashItems = [];
  let slashIdx = 0;
  let previewTimer = null;
  let previewSeq = 0;

  const knownFormats = [
    { value: '', label: 'Auto-detect' },
    { value: 'text/markdown', label: 'Markdown' },
    { value: 'text/vnd.mermaid', label: 'Mermaid diagram' },
    { value: 'text/vnd.plantuml', label: 'PlantUML diagram' },
    { value: 'text/csv', label: 'CSV table' },
    { value: 'text/html', label: 'HTML (sandboxed)' },
    { value: 'text/vnd.librecollab.widget+html', label: 'HTML Widget' },
    { value: 'text/vnd.librecollab.media+json', label: 'Media Gallery' },
    { value: 'application/json', label: 'JSON' },
    { value: 'text/plain', label: 'Plain text' },
    ...(opts.formats || []),
  ];
  const uniqueFormats = [];
  const seenFmt = new Set();
  for (const f of knownFormats) {
    if (seenFmt.has(f.value)) continue;
    seenFmt.add(f.value);
    uniqueFormats.push(f);
  }
  if (mediaType && !seenFmt.has(mediaType)) {
    uniqueFormats.push({ value: mediaType, label: mediaType });
  }

  const uid = Math.random().toString(36).slice(2, 8);
  const slashId = `lc-slash-${uid}`;
  const insertMenuId = `lc-ins-${uid}`;
  const showMeta = opts.showMeta !== false;
  const showTitle = opts.showTitle !== false;
  const showActions = opts.showActions !== false;
  const showNote = opts.showNote !== false;
  const compact = Boolean(opts.compact);

  const tags = Array.isArray(initMeta.tags) ? [...initMeta.tags.map(String)] : [];
  let iconVal = typeof initMeta.icon === 'string' ? initMeta.icon : '';
  let coverVal = typeof initMeta.cover === 'string' ? initMeta.cover : '';
  let parentVal = typeof initMeta.parentId === 'string' ? initMeta.parentId : '';

  const extraMeta = { ...initMeta };
  delete extraMeta.icon;
  delete extraMeta.cover;
  delete extraMeta.tags;
  delete extraMeta.parentId;
  let extraMetaJson = Object.keys(extraMeta).length ? JSON.stringify(extraMeta, null, 2) : '{}';

  container.innerHTML = `
    <div class="lc-editor${compact ? ' is-compact' : ''}" data-mode="${esc(mode)}">
      ${
        showMeta
          ? `<div class="lc-editor-cover" data-cover-preview ${coverVal ? '' : 'hidden'} style="${coverVal ? `background:${esc(coverVal)}` : ''}"></div>
             <div class="lc-editor-meta-bar">
               <button type="button" class="lc-btn lc-btn-sm lc-meta-pill" data-pick-icon title="Pick emoji icon">${iconVal ? esc(iconVal) : '☺ Icon'}</button>
               <button type="button" class="lc-btn lc-btn-sm lc-meta-pill" data-pick-cover title="Pick cover gradient">▤ Cover</button>
               <select class="lc-input lc-select-sm" data-field="mediaType" aria-label="Content format" title="Format">
                 ${uniqueFormats.map((f) => `<option value="${esc(f.value)}" ${f.value === mediaType ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}
               </select>
               ${
                 Array.isArray(opts.workspaces) && opts.workspaces.length
                   ? `<select class="lc-input lc-select-sm" data-field="workspaceId" aria-label="Workspace">
                       ${opts.workspaces.map((w) => `<option value="${esc(w.id)}" ${w.id === workspaceId ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}
                     </select>`
                   : ''
               }
               <input type="text" class="lc-input lc-input-sm lc-meta-folder" data-field="space" list="lc-ed-folders-${uid}" value="${esc(space)}" placeholder="folder" aria-label="Folder" title="Folder" />
               <datalist id="lc-ed-folders-${uid}">${(opts.folders || ['general']).map((f) => `<option value="${esc(f)}"></option>`).join('')}</datalist>
               ${
                 Array.isArray(opts.pages)
                   ? `<select class="lc-input lc-select-sm" data-field="parentId" aria-label="Parent page" title="Parent page">
                       <option value="">Root page</option>
                       ${opts.pages
                         .filter((p) => p.id !== item.id)
                         .map((p) => `<option value="${esc(p.id)}" ${p.id === parentVal ? 'selected' : ''}>↳ ${esc(p.title)}</option>`)
                         .join('')}
                     </select>`
                   : ''
               }
               <div class="lc-tag-editor" data-tags-wrap>
                 <div class="lc-tag-chips" data-tag-chips></div>
                 <input type="text" class="lc-tag-input" data-tag-input placeholder="+ tag" aria-label="Add tag" />
               </div>
             </div>`
          : ''
      }
      ${
        showTitle
          ? `<input type="text" class="lc-editor-title" data-field="title" value="${esc(title)}" placeholder="${esc(opts.titlePlaceholder || 'Untitled — leave blank to infer from content')}" aria-label="Title" />`
          : ''
      }
      <div class="lc-editor-bar">
        <div class="lc-editor-toolbar" role="toolbar" focusgroup="toolbar wrap" aria-label="Formatting toolbar" data-toolbar></div>
        <div class="lc-editor-mode-group" role="group" aria-label="Editor view mode">
          <button type="button" class="lc-editor-mode-btn${mode === 'write' ? ' is-active' : ''}" data-mode-btn="write" aria-pressed="${mode === 'write' ? 'true' : 'false'}">Write</button>
          <button type="button" class="lc-editor-mode-btn${mode === 'split' ? ' is-active' : ''}" data-mode-btn="split" aria-pressed="${mode === 'split' ? 'true' : 'false'}">Split</button>
          <button type="button" class="lc-editor-mode-btn${mode === 'preview' ? ' is-active' : ''}" data-mode-btn="preview" aria-pressed="${mode === 'preview' ? 'true' : 'false'}">Preview</button>
        </div>
      </div>
      <div class="lc-editor-panes">
        <div class="lc-editor-write-pane">
          <textarea class="lc-editor-textarea" data-field="bodyText" rows="${opts.rows || 16}" placeholder="${esc(opts.placeholder || 'Start writing… Type / for quick blocks, drag-drop files, or switch to Split preview.')}" spellcheck="true">${esc(bodyText)}</textarea>
          <div class="lc-slash-menu" id="${slashId}" hidden role="listbox" aria-label="Insert block"></div>
        </div>
        <div class="lc-editor-preview-pane" data-preview-wrap>
          <div class="lc-editor-preview-body" data-preview data-readonly="1"></div>
        </div>
      </div>
      <div class="lc-editor-foot">
        <div class="lc-editor-status">
          <span class="lc-editor-dirty" data-dirty hidden>● Unsaved</span>
          <span class="lc-muted" data-stats></span>
          ${showNote ? `<input type="text" class="lc-input lc-input-sm lc-editor-note" data-field="note" value="${esc(note)}" placeholder="Revision note (optional)" aria-label="Revision note" />` : ''}
        </div>
        ${
          showActions
            ? `<div class="lc-btn-group">
                ${opts.showMeta !== false ? `<details class="lc-adv-json"><summary>JSON</summary><textarea class="lc-textarea lc-mono" data-adv-meta rows="4" aria-label="Advanced metadata JSON">${esc(extraMetaJson)}</textarea></details>` : ''}
                ${opts.onCancel ? `<button type="button" class="lc-btn lc-btn-sm" data-cancel>${esc(opts.cancelLabel || 'Cancel')}</button>` : ''}
                ${opts.onSave ? `<button type="button" class="lc-btn lc-btn-sm lc-btn-primary" data-save>${esc(opts.saveLabel || 'Save')} <kbd class="lc-kbd lc-kbd-on-accent">Ctrl+S</kbd></button>` : ''}
              </div>`
            : ''
        }
      </div>
      <div class="lc-popover-panel" id="${insertMenuId}" popover="auto" aria-label="Insert snippet"></div>
    </div>
  `;

  const root = container.querySelector('.lc-editor');
  const titleEl = container.querySelector('[data-field="title"]');
  const textarea = container.querySelector('[data-field="bodyText"]');
  const previewWrap = container.querySelector('[data-preview-wrap]');
  const previewEl = container.querySelector('[data-preview]');
  const toolbarEl = container.querySelector('[data-toolbar]');
  const slashEl = container.querySelector(`#${slashId}`);
  const dirtyEl = container.querySelector('[data-dirty]');
  const statsEl = container.querySelector('[data-stats]');
  const mtSel = container.querySelector('[data-field="mediaType"]');
  const wsSel = container.querySelector('[data-field="workspaceId"]');
  const spaceInp = container.querySelector('[data-field="space"]');
  const parentSel = container.querySelector('[data-field="parentId"]');
  const noteInp = container.querySelector('[data-field="note"]');
  const advMetaEl = container.querySelector('[data-adv-meta]');
  const coverPreviewEl = container.querySelector('[data-cover-preview]');
  const iconBtn = container.querySelector('[data-pick-icon]');
  const coverBtn = container.querySelector('[data-pick-cover]');
  const tagChipsEl = container.querySelector('[data-tag-chips]');
  const tagInputEl = container.querySelector('[data-tag-input]');
  const insertPanel = container.querySelector(`#${insertMenuId}`);

  const markDirty = () => {
    dirty = true;
    if (dirtyEl) dirtyEl.hidden = false;
    updateStats();
    if (typeof opts.onChange === 'function') opts.onChange(getValue());
  };

  const updateStats = () => {
    if (!statsEl) return;
    const text = textarea.value;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    const lines = text ? text.split(/\r?\n/).length : 0;
    const effectiveMt = mtSel?.value || mediaType || api.inferMediaType(text);
    statsEl.textContent = `${effectiveMt} · ${words} words · ${lines} lines`;
  };

  const effectiveMediaType = () => mtSel?.value || mediaType || api.inferMediaType(textarea.value);

  const schedulePreview = (immediate = false) => {
    if (mode === 'write') return;
    if (previewTimer) clearTimeout(previewTimer);
    const run = async () => {
      const seq = ++previewSeq;
      const src = textarea.value;
      const mt = effectiveMediaType();
      const tmp = document.createElement('div');
      tmp.dataset.readonly = '1';
      try {
        await api.renderContent(mt, src, tmp, { ...item, title: titleEl?.value || title, mediaType: mt, bodyText: src });
      } catch (err) {
        tmp.innerHTML = `<div class="lc-error">${esc(err?.message || String(err))}</div>`;
      }
      if (seq !== previewSeq) return;
      previewEl.className = `lc-editor-preview-body ${tmp.className}`.trim();
      previewEl.replaceChildren(...tmp.childNodes);
    };
    if (immediate) void run();
    else previewTimer = setTimeout(() => void run(), 180);
  };

  const setMode = (nextMode) => {
    mode = nextMode;
    root.dataset.mode = mode;
    storeMode(mode);
    root.querySelectorAll('[data-mode-btn]').forEach((btn) => {
      const active = btn.getAttribute('data-mode-btn') === mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (mode !== 'write') schedulePreview(true);
    if (mode !== 'preview') textarea.focus();
  };

  root.querySelectorAll('[data-mode-btn]').forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.getAttribute('data-mode-btn')));
  });

  // --- Text manipulation helpers ---
  const wrapSelection = (before, after = before, placeholder = 'text') => {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const val = textarea.value;
    const selected = val.slice(start, end) || placeholder;
    textarea.setRangeText(`${before}${selected}${after}`, start, end, 'select');
    textarea.selectionStart = start + before.length;
    textarea.selectionEnd = start + before.length + selected.length;
    textarea.focus();
    markDirty();
    schedulePreview();
  };

  const prefixLines = (prefix) => {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const val = textarea.value;
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    let lineEnd = val.indexOf('\n', end);
    if (lineEnd === -1) lineEnd = val.length;
    const block = val.slice(lineStart, lineEnd);
    const updated = block
      .split('\n')
      .map((l, idx) => (prefix === '1. ' ? `${idx + 1}. ${l.replace(/^\d+\.\s+/, '')}` : `${prefix}${l}`))
      .join('\n');
    textarea.setRangeText(updated, lineStart, lineEnd, 'select');
    textarea.focus();
    markDirty();
    schedulePreview();
  };

  const insertAtCursor = (snippet) => {
    const text = typeof snippet === 'function' ? snippet() : snippet;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    textarea.setRangeText(text, start, end, 'end');
    textarea.focus();
    markDirty();
    schedulePreview();
  };

  // --- Format-aware Formatting Toolbar ---
  const buildToolbar = () => {
    const mt = effectiveMediaType();
    const altSnippets = formatSnippetFor(mt);
    if (altSnippets) {
      toolbarEl.innerHTML = `
        <div role="group" aria-label="Format snippets" class="lc-tb-group">
          ${altSnippets
            .map(
              (s, i) =>
                `<button type="button" class="lc-tb-btn" data-alt-snip="${i}" title="${esc(s.label)}">${esc(s.label)}</button>`,
            )
            .join('')}
        </div>
        <span role="separator" aria-orientation="vertical" class="lc-tb-sep"></span>
        <button type="button" class="lc-tb-btn" data-tb-copy title="Copy source" aria-label="Copy source">Copy</button>
      `;
      toolbarEl.querySelectorAll('[data-alt-snip]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const s = altSnippets[Number(btn.getAttribute('data-alt-snip'))];
          if (!s) return;
          if (s.action === 'prettify-json') {
            try {
              textarea.value = JSON.stringify(JSON.parse(textarea.value), null, 2);
              markDirty();
              schedulePreview(true);
            } catch (err) {
              api.toast(`Invalid JSON: ${err.message}`, true);
            }
            return;
          }
          insertAtCursor(s.insert);
        });
      });
      toolbarEl.querySelector('[data-tb-copy]')?.addEventListener('click', () => void api.copyText(textarea.value, 'Copied source'));
      wireToolbarFocusGroup(toolbarEl);
      return;
    }

    toolbarEl.innerHTML = `
      <div role="group" aria-label="Headings" class="lc-tb-group">
        <button type="button" class="lc-tb-btn" data-tb="h1" title="Heading 1" aria-label="Heading 1">H1</button>
        <button type="button" class="lc-tb-btn" data-tb="h2" title="Heading 2" aria-label="Heading 2">H2</button>
        <button type="button" class="lc-tb-btn" data-tb="h3" title="Heading 3" aria-label="Heading 3">H3</button>
      </div>
      <span role="separator" aria-orientation="vertical" class="lc-tb-sep"></span>
      <div role="group" aria-label="Inline formatting" class="lc-tb-group">
        <button type="button" class="lc-tb-btn" data-tb="bold" title="Bold (Ctrl+B)" aria-label="Bold"><strong>B</strong></button>
        <button type="button" class="lc-tb-btn" data-tb="italic" title="Italic (Ctrl+I)" aria-label="Italic"><em>I</em></button>
        <button type="button" class="lc-tb-btn" data-tb="strike" title="Strikethrough" aria-label="Strikethrough"><s>S</s></button>
        <button type="button" class="lc-tb-btn" data-tb="code" title="Inline code" aria-label="Inline code"><code>&lt;/&gt;</code></button>
        <button type="button" class="lc-tb-btn" data-tb="link" title="Insert link" aria-label="Insert link">🔗</button>
      </div>
      <span role="separator" aria-orientation="vertical" class="lc-tb-sep"></span>
      <div role="group" aria-label="Blocks" class="lc-tb-group">
        <button type="button" class="lc-tb-btn" data-tb="bullet" title="Bullet list" aria-label="Bullet list">• List</button>
        <button type="button" class="lc-tb-btn" data-tb="num" title="Numbered list" aria-label="Numbered list">1. List</button>
        <button type="button" class="lc-tb-btn" data-tb="task" title="Task checklist" aria-label="Task checklist">☑ Task</button>
        <button type="button" class="lc-tb-btn" data-tb="quote" title="Blockquote" aria-label="Blockquote">❝</button>
        <button type="button" class="lc-tb-btn" data-tb="table" title="Insert table" aria-label="Insert table">Table</button>
      </div>
      <span role="separator" aria-orientation="vertical" class="lc-tb-sep"></span>
      <button type="button" class="lc-tb-btn" data-tb="insert" popovertarget="${insertMenuId}" title="Insert diagram, widget, or block" aria-label="Insert block">+ Insert ▾</button>
    `;

    toolbarEl.querySelectorAll('[data-tb]').forEach((btn) => {
      const act = btn.getAttribute('data-tb');
      if (act === 'insert') return;
      btn.addEventListener('click', () => {
        if (act === 'h1') prefixLines('# ');
        else if (act === 'h2') prefixLines('## ');
        else if (act === 'h3') prefixLines('### ');
        else if (act === 'bold') wrapSelection('**');
        else if (act === 'italic') wrapSelection('*');
        else if (act === 'strike') wrapSelection('~~');
        else if (act === 'code') wrapSelection('`');
        else if (act === 'link') {
          const sel = textarea.value.slice(textarea.selectionStart, textarea.selectionEnd) || 'link text';
          wrapSelection('[', '](https://)', sel);
        } else if (act === 'bullet') prefixLines('- ');
        else if (act === 'num') prefixLines('1. ');
        else if (act === 'task') prefixLines('- [ ] ');
        else if (act === 'quote') prefixLines('> ');
        else if (act === 'table') insertAtCursor('\n| Column A | Column B | Column C |\n| --- | --- | --- |\n| Value 1 | Value 2 | Value 3 |\n');
      });
    });

    // Populate Insert popover menu
    insertPanel.innerHTML = `<div class="lc-insert-list">${SLASH_COMMANDS.map(
      (c) => `<button type="button" class="lc-menu-item" data-ins="${esc(c.id)}">
        <span class="lc-menu-icon">${esc(c.icon)}</span>
        <span class="lc-menu-label"><strong>${esc(c.label)}</strong> <span class="lc-muted" style="font-size:11px">${esc(c.desc)}</span></span>
      </button>`,
    ).join('')}</div>`;
    insertPanel.querySelectorAll('[data-ins]').forEach((b) => {
      b.addEventListener('click', () => {
        const cmd = SLASH_COMMANDS.find((x) => x.id === b.getAttribute('data-ins'));
        try {
          insertPanel.hidePopover?.();
        } catch {
          // ignore
        }
        if (cmd) insertAtCursor(cmd.insert);
      });
    });

    wireToolbarFocusGroup(toolbarEl);
  };

  // --- Slash Command Autocomplete ---
  const hideSlash = () => {
    slashOpen = false;
    slashStart = -1;
    slashEl.hidden = true;
  };

  const renderSlash = () => {
    if (!slashItems.length) {
      hideSlash();
      return;
    }
    slashEl.innerHTML = slashItems
      .map(
        (c, i) => `<button type="button" role="option" aria-selected="${i === slashIdx ? 'true' : 'false'}" class="lc-slash-item${i === slashIdx ? ' is-selected' : ''}" data-sidx="${i}">
          <span class="lc-slash-icon">${esc(c.icon)}</span>
          <span class="lc-slash-text"><strong>${esc(c.label)}</strong><span>${esc(c.desc)}</span></span>
        </button>`,
      )
      .join('');
    slashEl.querySelectorAll('[data-sidx]').forEach((btn) => {
      btn.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        applySlash(Number(btn.getAttribute('data-sidx')));
      });
    });
    slashEl.hidden = false;
  };

  const applySlash = (idx) => {
    const cmd = slashItems[idx];
    if (!cmd || slashStart < 0) return hideSlash();
    const pos = textarea.selectionStart;
    const text = typeof cmd.insert === 'function' ? cmd.insert() : cmd.insert;
    textarea.setRangeText(text, slashStart, pos, 'end');
    hideSlash();
    textarea.focus();
    markDirty();
    schedulePreview();
  };

  const checkSlash = () => {
    if (effectiveMediaType() !== 'text/markdown') return hideSlash();
    const pos = textarea.selectionStart;
    const val = textarea.value;
    const before = val.slice(0, pos);
    const match = before.match(/(?:^|\s)\/([a-z0-9]*)$/i);
    if (!match) return hideSlash();
    const query = match[1].toLowerCase();
    slashStart = pos - query.length - 1;
    slashItems = SLASH_COMMANDS.filter(
      (c) => !query || c.id.includes(query) || c.label.toLowerCase().includes(query) || c.desc.toLowerCase().includes(query),
    ).slice(0, 8);
    slashIdx = 0;
    slashOpen = slashItems.length > 0;
    renderSlash();
  };

  // --- Visual Emoji, Cover, and Tag Pickers ---
  const renderTags = () => {
    if (!tagChipsEl) return;
    tagChipsEl.innerHTML = tags
      .map(
        (t, i) => `<span class="lc-tag-chip">${esc(t)}<button type="button" class="lc-tag-x" data-rm-tag="${i}" aria-label="Remove tag ${esc(t)}">×</button></span>`,
      )
      .join('');
    tagChipsEl.querySelectorAll('[data-rm-tag]').forEach((b) => {
      b.addEventListener('click', () => {
        tags.splice(Number(b.getAttribute('data-rm-tag')), 1);
        renderTags();
        markDirty();
      });
    });
  };

  const addTag = (raw) => {
    const clean = String(raw || '').trim().replace(/^#+/, '').slice(0, 32);
    if (!clean || tags.includes(clean)) return;
    tags.push(clean);
    renderTags();
    markDirty();
  };

  tagInputEl?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ',') {
      if (ev.key === 'Enter' && isImeEnter(ev)) return;
      ev.preventDefault();
      addTag(tagInputEl.value.replace(/,/g, ''));
      tagInputEl.value = '';
    } else if (ev.key === 'Backspace' && !tagInputEl.value && tags.length) {
      tags.pop();
      renderTags();
      markDirty();
    }
  });
  tagInputEl?.addEventListener('blur', () => {
    if (tagInputEl.value.trim()) {
      addTag(tagInputEl.value);
      tagInputEl.value = '';
    }
  });

  iconBtn?.addEventListener('click', () => {
    showEmojiPopover(iconBtn, iconVal, (emoji) => {
      iconVal = emoji;
      iconBtn.textContent = emoji || '☺ Icon';
      markDirty();
    });
  });

  coverBtn?.addEventListener('click', () => {
    showCoverPopover(coverBtn, coverVal, (cover) => {
      coverVal = cover;
      if (coverPreviewEl) {
        coverPreviewEl.hidden = !cover;
        coverPreviewEl.style.background = cover || '';
      }
      markDirty();
    });
  });

  // --- Events ---
  titleEl?.addEventListener('input', () => {
    title = titleEl.value;
    markDirty();
  });
  textarea.addEventListener('input', () => {
    bodyText = textarea.value;
    markDirty();
    checkSlash();
    schedulePreview();
  });
  textarea.addEventListener('click', checkSlash);
  textarea.addEventListener('blur', () => setTimeout(hideSlash, 120));

  textarea.addEventListener('keydown', (ev) => {
    if (slashOpen) {
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        slashIdx = (slashIdx + 1) % slashItems.length;
        renderSlash();
        return;
      }
      if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        slashIdx = (slashIdx - 1 + slashItems.length) % slashItems.length;
        renderSlash();
        return;
      }
      if (ev.key === 'Enter' || ev.key === 'Tab') {
        ev.preventDefault();
        if (!isImeEnter(ev)) applySlash(slashIdx);
        return;
      }
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        hideSlash();
        return;
      }
    }

    const mod = ev.ctrlKey || ev.metaKey;
    if (mod && ev.key.toLowerCase() === 's') {
      ev.preventDefault();
      if (typeof opts.onSave === 'function') void opts.onSave(getValue());
      return;
    }
    if (mod && ev.key === 'Enter') {
      ev.preventDefault();
      if (typeof opts.onSave === 'function') void opts.onSave(getValue());
      return;
    }
    if (mod && ev.key.toLowerCase() === 'b' && effectiveMediaType() === 'text/markdown') {
      ev.preventDefault();
      wrapSelection('**');
      return;
    }
    if (mod && ev.key.toLowerCase() === 'i' && effectiveMediaType() === 'text/markdown') {
      ev.preventDefault();
      wrapSelection('*');
      return;
    }
    if (ev.key === 'Tab' && !mod && !ev.altKey) {
      ev.preventDefault();
      const s = textarea.selectionStart;
      const e = textarea.selectionEnd;
      if (s === e && !ev.shiftKey) {
        textarea.setRangeText('  ', s, e, 'end');
      } else {
        const lineStart = textarea.value.lastIndexOf('\n', s - 1) + 1;
        let lineEnd = textarea.value.indexOf('\n', e);
        if (lineEnd === -1) lineEnd = textarea.value.length;
        const block = textarea.value.slice(lineStart, lineEnd);
        const updated = block
          .split('\n')
          .map((l) => (ev.shiftKey ? l.replace(/^  /, '') : `  ${l}`))
          .join('\n');
        textarea.setRangeText(updated, lineStart, lineEnd, 'select');
      }
      markDirty();
      schedulePreview();
      return;
    }
    if (ev.key === 'Escape' && typeof opts.onCancel === 'function') {
      ev.preventDefault();
      opts.onCancel();
    }
  });

  // Paste URL over selected text -> [selected](url)
  textarea.addEventListener('paste', (ev) => {
    if (effectiveMediaType() !== 'text/markdown') return;
    const text = ev.clipboardData?.getData('text/plain')?.trim() || '';
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    if (start !== end && /^https?:\/\/\S+$/.test(text)) {
      ev.preventDefault();
      const selected = textarea.value.slice(start, end);
      textarea.setRangeText(`[${selected}](${text})`, start, end, 'end');
      markDirty();
      schedulePreview();
    }
  });

  mtSel?.addEventListener('change', () => {
    mediaType = mtSel.value;
    buildToolbar();
    markDirty();
    schedulePreview(true);
  });
  wsSel?.addEventListener('change', () => {
    workspaceId = wsSel.value;
    markDirty();
  });
  spaceInp?.addEventListener('input', () => {
    space = spaceInp.value;
    markDirty();
  });
  parentSel?.addEventListener('change', () => {
    parentVal = parentSel.value;
    markDirty();
  });
  noteInp?.addEventListener('input', () => {
    note = noteInp.value;
  });
  advMetaEl?.addEventListener('input', () => {
    extraMetaJson = advMetaEl.value;
    markDirty();
  });

  const unbindDrop = api.bindFileDrop(
    root,
    (files) => {
      const f = files[0];
      if (!f) return;
      textarea.value = f.text;
      bodyText = f.text;
      if (titleEl && !titleEl.value.trim()) {
        titleEl.value = f.title;
        title = f.title;
      }
      if (mtSel && (!mtSel.value || mtSel.value === 'text/markdown')) {
        mediaType = f.mediaType;
        if ([...mtSel.options].some((o) => o.value === f.mediaType)) mtSel.value = f.mediaType;
        buildToolbar();
      }
      markDirty();
      schedulePreview(true);
      api.toast(`Loaded "${f.name}" into editor`);
    },
    { label: 'Drop file to load into editor' },
  );

  root.querySelector('[data-save]')?.addEventListener('click', () => {
    if (typeof opts.onSave === 'function') void opts.onSave(getValue());
  });
  root.querySelector('[data-cancel]')?.addEventListener('click', () => {
    if (typeof opts.onCancel === 'function') opts.onCancel();
  });

  function getValue() {
    let parsedExtra = {};
    const rawAdv = advMetaEl ? advMetaEl.value.trim() : extraMetaJson;
    if (rawAdv) {
      try {
        const obj = JSON.parse(rawAdv);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) parsedExtra = obj;
      } catch {
        // leave parsedExtra empty; caller can validate via getMetadataError()
      }
    }
    const metadata = { ...parsedExtra };
    if (iconVal) metadata.icon = iconVal;
    else delete metadata.icon;
    if (coverVal) metadata.cover = coverVal;
    else delete metadata.cover;
    if (tags.length) metadata.tags = [...tags];
    else delete metadata.tags;
    if (parentSel) {
      if (parentVal) metadata.parentId = parentVal;
      else delete metadata.parentId;
    } else if (initMeta.parentId) {
      metadata.parentId = initMeta.parentId;
    }

    return {
      title: titleEl ? titleEl.value.trim() : title,
      bodyText: textarea.value,
      mediaType: mtSel ? mtSel.value : mediaType,
      space: spaceInp ? spaceInp.value.trim().toLowerCase() || 'general' : space,
      workspaceId: wsSel ? wsSel.value : workspaceId,
      note: noteInp ? noteInp.value.trim() : note,
      metadata,
      dirty,
    };
  }

  function setValue(next = {}) {
    if (next.title !== undefined && titleEl) {
      titleEl.value = next.title;
      title = next.title;
    }
    if (next.bodyText !== undefined) {
      textarea.value = next.bodyText;
      bodyText = next.bodyText;
    }
    if (next.mediaType !== undefined) {
      mediaType = next.mediaType;
      if (mtSel && [...mtSel.options].some((o) => o.value === mediaType)) mtSel.value = mediaType;
      buildToolbar();
    }
    updateStats();
    schedulePreview(true);
  }

  function clearDirty() {
    dirty = false;
    if (dirtyEl) dirtyEl.hidden = true;
  }

  buildToolbar();
  renderTags();
  updateStats();
  if (mode !== 'write') schedulePreview(true);
  if (opts.autofocus !== false) {
    setTimeout(() => (showTitle && !title ? titleEl : textarea)?.focus(), 0);
  }

  return {
    el: root,
    textarea,
    getValue,
    setValue,
    clearDirty,
    setMode,
    focus: () => textarea.focus(),
    isDirty: () => dirty,
    destroy: () => {
      if (previewTimer) clearTimeout(previewTimer);
      unbindDrop();
    },
  };
}

// Reusable visual popovers for shells AND editor
export function showEmojiPopover(anchorEl, current, onPick) {
  document.querySelectorAll('.lc-picker-popover').forEach((p) => p.remove());
  const pop = document.createElement('div');
  pop.className = 'lc-picker-popover';
  pop.setAttribute('popover', 'auto');
  pop.setAttribute('aria-label', 'Choose icon');
  pop.innerHTML = `
    <div class="lc-picker-head"><span>Pick an icon</span>${current ? `<button type="button" class="lc-btn lc-btn-sm" data-clear>Remove</button>` : ''}</div>
    <div class="lc-emoji-grid">
      ${EMOJI_PRESETS.map((e) => `<button type="button" class="lc-emoji-btn${e === current ? ' is-active' : ''}" data-emoji="${e}" aria-label="${e}">${e}</button>`).join('')}
    </div>
  `;
  document.body.appendChild(pop);
  const r = anchorEl.getBoundingClientRect();
  try {
    pop.showPopover?.();
  } catch {
    // ignore
  }
  const w = pop.offsetWidth || 268;
  const h = pop.offsetHeight || 220;
  pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
  pop.style.top = `${Math.max(8, r.bottom + 6 + h > window.innerHeight ? r.top - h - 6 : r.bottom + 6)}px`;

  const close = () => {
    try {
      if (pop.matches?.(':popover-open')) pop.hidePopover();
    } catch {
      // ignore
    }
    pop.remove();
  };
  pop.querySelector('[data-clear]')?.addEventListener('click', () => {
    onPick('');
    close();
  });
  pop.querySelectorAll('[data-emoji]').forEach((b) => {
    b.addEventListener('click', () => {
      onPick(b.getAttribute('data-emoji'));
      close();
    });
  });
  pop.addEventListener('toggle', (ev) => {
    if (ev.newState === 'closed') pop.remove();
  });
}

export function showCoverPopover(anchorEl, current, onPick) {
  document.querySelectorAll('.lc-picker-popover').forEach((p) => p.remove());
  const pop = document.createElement('div');
  pop.className = 'lc-picker-popover';
  pop.setAttribute('popover', 'auto');
  pop.setAttribute('aria-label', 'Choose cover');
  pop.innerHTML = `
    <div class="lc-picker-head"><span>Pick a cover</span>${current ? `<button type="button" class="lc-btn lc-btn-sm" data-clear>Remove</button>` : ''}</div>
    <div class="lc-cover-swatches">
      ${COVER_PRESETS.map((c) => `<button type="button" class="lc-cover-swatch${c.value === current ? ' is-active' : ''}" data-cover="${c.value}" style="background:${c.value}" title="${c.label}" aria-label="${c.label}"></button>`).join('')}
    </div>
  `;
  document.body.appendChild(pop);
  const r = anchorEl.getBoundingClientRect();
  try {
    pop.showPopover?.();
  } catch {
    // ignore
  }
  const w = pop.offsetWidth || 268;
  const h = pop.offsetHeight || 160;
  pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
  pop.style.top = `${Math.max(8, r.bottom + 6 + h > window.innerHeight ? r.top - h - 6 : r.bottom + 6)}px`;

  const close = () => {
    try {
      if (pop.matches?.(':popover-open')) pop.hidePopover();
    } catch {
      // ignore
    }
    pop.remove();
  };
  pop.querySelector('[data-clear]')?.addEventListener('click', () => {
    onPick('');
    close();
  });
  pop.querySelectorAll('[data-cover]').forEach((b) => {
    b.addEventListener('click', () => {
      onPick(b.getAttribute('data-cover'));
      close();
    });
  });
  pop.addEventListener('toggle', (ev) => {
    if (ev.newState === 'closed') pop.remove();
  });
}
