function wrapSrcdoc(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (/^\s*<!doctype\b/i.test(trimmed) || /^\s*<html\b/i.test(trimmed)) {
    return trimmed;
  }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 16px; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; font-size: 14px; line-height: 1.5; color: #161a20; background: #ffffff; }
</style>
</head>
<body>${trimmed}</body>
</html>`;
}

function renderSandboxedHtml(api: any, source: string, container: HTMLElement, defaultHeight = 360) {
  const raw = String(source || '');
  let viewMode: 'preview' | 'source' = 'preview';
  let height = defaultHeight;
  let nonce = 0;

  container.classList.add('lc-widget');
  container.innerHTML = `
    <div class="lc-widget-bar">
      <div class="lc-widget-title">
        <span class="lc-tag">sandbox: allow-scripts</span>
        <span class="lc-muted">Isolated opaque origin</span>
      </div>
      <div class="lc-btn-group">
        <select class="lc-input lc-select-sm" style="width:auto;min-width:86px" data-act="height" aria-label="Preview height">
          <option value="260" ${height === 260 ? 'selected' : ''}>260px</option>
          <option value="360" ${height === 360 ? 'selected' : ''}>360px</option>
          <option value="480" ${height === 480 ? 'selected' : ''}>480px</option>
          <option value="680" ${height === 680 ? 'selected' : ''}>680px</option>
        </select>
        <button type="button" class="lc-btn lc-btn-sm lc-btn-active" data-act="preview">Preview</button>
        <button type="button" class="lc-btn lc-btn-sm" data-act="source">Source</button>
        <button type="button" class="lc-btn lc-btn-sm" data-act="copy">Copy</button>
        <button type="button" class="lc-btn lc-btn-sm" data-act="reload">Reload</button>
      </div>
    </div>
    <div data-slot="body"></div>
  `;

  const bodyEl = container.querySelector('[data-slot="body"]') as HTMLElement;
  const previewBtn = container.querySelector('[data-act="preview"]') as HTMLButtonElement;
  const sourceBtn = container.querySelector('[data-act="source"]') as HTMLButtonElement;
  const heightSel = container.querySelector('[data-act="height"]') as HTMLSelectElement;
  const reloadBtn = container.querySelector('[data-act="reload"]') as HTMLButtonElement;
  const copyBtn = container.querySelector('[data-act="copy"]') as HTMLButtonElement;
  const barEl = container.querySelector('.lc-widget-bar') as HTMLElement;

  const paint = () => {
    previewBtn.classList.toggle('lc-btn-active', viewMode === 'preview');
    sourceBtn.classList.toggle('lc-btn-active', viewMode === 'source');
    if (viewMode === 'source') {
      const pre = document.createElement('pre');
      pre.className = 'lc-pre';
      pre.style.margin = '0';
      pre.style.border = '0';
      pre.style.borderRadius = '0';
      pre.textContent = raw;
      bodyEl.replaceChildren(pre);
      return;
    }
    const iframe = document.createElement('iframe');
    iframe.className = 'lc-sandbox-frame';
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.setAttribute('loading', 'lazy');
    iframe.setAttribute('title', 'Sandboxed HTML preview');
    iframe.dataset.reload = String(++nonce);
    iframe.style.height = `${height}px`;
    iframe.srcdoc = wrapSrcdoc(raw);
    bodyEl.replaceChildren(iframe);
  };

  previewBtn.addEventListener('click', () => {
    viewMode = 'preview';
    paint();
  });
  sourceBtn.addEventListener('click', () => {
    viewMode = 'source';
    paint();
  });
  heightSel.addEventListener('change', () => {
    height = Number(heightSel.value) || 360;
    const frame = bodyEl.querySelector('iframe');
    if (frame) frame.style.height = `${height}px`;
  });
  reloadBtn.addEventListener('click', () => {
    viewMode = 'preview';
    paint();
  });
  copyBtn.addEventListener('click', () => api.copyText(raw, 'Copied HTML source'));
  api.bindContextMenu?.(barEl, () => [
    { label: 'Copy HTML source', icon: '⧉', onSelect: () => api.copyText(raw, 'Copied HTML source') },
    { label: viewMode === 'source' ? 'Show preview' : 'Show source', icon: '<>', onSelect: () => { viewMode = viewMode === 'source' ? 'preview' : 'source'; paint(); } },
    { label: 'Reload preview', icon: '↻', onSelect: () => { viewMode = 'preview'; paint(); } },
  ]);

  paint();
}

export function mount(api: any) {
  api.registerRenderer('text/html', {
    label: 'HTML (Sandboxed)',
    render: (src: string, el: HTMLElement) => renderSandboxedHtml(api, src, el, 480),
  });
  api.registerRenderer('text/vnd.librecollab.widget+html', {
    label: 'HTML Widget (Sandboxed)',
    render: (src: string, el: HTMLElement) => renderSandboxedHtml(api, src, el, 360),
  });
  api.registerBlockRenderer('html-preview', (src: string, el: HTMLElement) =>
    renderSandboxedHtml(api, src, el, 360),
  );
  api.registerBlockRenderer('html-live', (src: string, el: HTMLElement) =>
    renderSandboxedHtml(api, src, el, 360),
  );
  api.registerTemplate?.({
    id: 'html-widget',
    label: 'HTML widget',
    description: 'Sandboxed interactive HTML/CSS/JS card.',
    icon: '◰',
    category: 'Widgets',
    order: 80,
    mediaType: 'text/vnd.librecollab.widget+html',
    title: 'Interactive Widget',
    bodyText: `<div style="font-family:system-ui;padding:20px;max-width:420px;border:1px solid #d0d7de;border-radius:10px">\n  <h2 style="margin:0 0 8px">Counter Widget</h2>\n  <p style="color:#57606a;margin:0 0 12px">Runs safely in an opaque sandbox iframe.</p>\n  <button id="btn" style="padding:8px 14px;border-radius:6px;border:1px solid #1f6feb;background:#1f6feb;color:#fff;cursor:pointer">Clicks: 0</button>\n</div>\n<script>\n  let n = 0;\n  document.getElementById('btn').onclick = (e) => { e.target.textContent = 'Clicks: ' + (++n); };\n</script>\n`,
  });
}
