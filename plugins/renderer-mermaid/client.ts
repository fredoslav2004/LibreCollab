import mermaid from 'mermaid';

let renderSeq = 0;
let listenersBound = false;

function escHtml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isDarkMode(): boolean {
  const override = document.documentElement.getAttribute('data-theme');
  if (override === 'dark') return true;
  if (override === 'light') return false;
  return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

function isPumlPlain(): boolean {
  return document.documentElement.getAttribute('data-lc-ui') === 'ui-puml-plain';
}

function initTheme() {
  const dark = isDarkMode();
  if (isPumlPlain()) {
    const fg = dark ? '#ffffff' : '#000000';
    const bg = dark ? '#000000' : '#ffffff';
    const fill = dark ? '#111111' : '#ffffff';
    const cluster = dark ? '#080808' : '#f7f7f7';
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: 'base',
      themeVariables: {
        darkMode: dark,
        background: bg,
        primaryColor: fill,
        primaryTextColor: fg,
        primaryBorderColor: fg,
        secondaryColor: fill,
        secondaryTextColor: fg,
        secondaryBorderColor: fg,
        tertiaryColor: cluster,
        tertiaryTextColor: fg,
        tertiaryBorderColor: fg,
        lineColor: fg,
        textColor: fg,
        mainBkg: fill,
        nodeBorder: fg,
        clusterBkg: cluster,
        clusterBorder: fg,
        edgeLabelBackground: bg,
        actorBkg: fill,
        actorBorder: fg,
        actorTextColor: fg,
        actorLineColor: fg,
        signalColor: fg,
        signalTextColor: fg,
        labelBoxBkgColor: fill,
        labelBoxBorderColor: fg,
        labelTextColor: fg,
        noteBkgColor: cluster,
        noteBorderColor: fg,
        noteTextColor: fg,
        fontFamily: 'ui-monospace, "Cascadia Code", "JetBrains Mono", Menlo, Consolas, monospace',
      },
    });
    return;
  }
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: dark ? 'dark' : 'default',
  });
}

function downloadSvg(svgMarkup: string, filename: string) {
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let apiRef: any = null;

function attachDiagramMenu(container: HTMLElement) {
  if (!apiRef?.bindContextMenu || container.dataset.lcMmdCtx === '1') return;
  container.dataset.lcMmdCtx = '1';
  apiRef.bindContextMenu(container, () => {
    const src = container.dataset.lcMermaidSource || '';
    const svg = container.querySelector('svg')?.outerHTML || '';
    return [
      { label: 'Copy Mermaid source', icon: '⧉', onSelect: () => apiRef.copyText(src, 'Copied Mermaid source') },
      { label: 'Copy SVG markup', icon: '<>', disabled: !svg, onSelect: () => apiRef.copyText(svg, 'Copied SVG') },
      { label: 'Download SVG', icon: '↓', disabled: !svg, onSelect: () => downloadSvg(svg, 'diagram.svg') },
    ];
  });
}

async function renderDiagram(source: string, container: HTMLElement) {
  initTheme();
  const trimmed = String(source || '').trim();
  container.classList.add('lc-diagram', 'lc-diagram-wrap');
  container.dataset.lcMermaidSource = trimmed;
  attachDiagramMenu(container);
  const id = `lc-mmd-${++renderSeq}`;
  try {
    const { svg } = await mermaid.render(id, trimmed);
    const showBar = container.dataset.readonly !== '1';
    container.innerHTML = `${
      showBar
        ? `<div class="lc-diagram-actions">
            <button type="button" class="lc-btn lc-btn-sm" data-mmd-act="copy-src">Copy source</button>
            <button type="button" class="lc-btn lc-btn-sm" data-mmd-act="copy-svg">Copy SVG</button>
            <button type="button" class="lc-btn lc-btn-sm" data-mmd-act="dl-svg">Download SVG</button>
          </div>`
        : ''
    }${svg}`;
    if (showBar && apiRef) {
      container.querySelector('[data-mmd-act="copy-src"]')?.addEventListener('click', () =>
        apiRef.copyText(trimmed, 'Copied Mermaid source'),
      );
      container.querySelector('[data-mmd-act="copy-svg"]')?.addEventListener('click', () => {
        const s = container.querySelector('svg')?.outerHTML || '';
        if (s) apiRef.copyText(s, 'Copied SVG');
      });
      container.querySelector('[data-mmd-act="dl-svg"]')?.addEventListener('click', () => {
        const s = container.querySelector('svg')?.outerHTML || '';
        if (s) downloadSvg(s, 'mermaid-diagram.svg');
      });
    }
  } catch (err: any) {
    container.innerHTML = `<div class="lc-error">Mermaid syntax error: ${escHtml(err?.message || String(err))}</div><pre class="lc-pre">${escHtml(trimmed)}</pre>`;
  }
}

async function rerenderVisibleDiagrams() {
  const nodes = document.querySelectorAll<HTMLElement>('.lc-diagram[data-lc-mermaid-source]');
  for (const el of nodes) {
    if (!el.isConnected) continue;
    await renderDiagram(el.dataset.lcMermaidSource || '', el);
  }
}

export function mount(api: any) {
  apiRef = api;
  if (!listenersBound) {
    listenersBound = true;
    window.addEventListener('lc:theme-change', () => {
      void rerenderVisibleDiagrams();
    });
    window.addEventListener('lc:ui-change', () => {
      void rerenderVisibleDiagrams();
    });
  }
  api.registerRenderer('text/vnd.mermaid', {
    label: 'Mermaid Diagram',
    render: renderDiagram,
  });
  api.registerBlockRenderer('mermaid', renderDiagram);
  api.registerTemplate?.({
    id: 'mermaid-flowchart',
    label: 'Mermaid flowchart',
    description: 'Visual process flow with decision branches.',
    icon: '◇',
    category: 'Diagrams',
    order: 40,
    mediaType: 'text/vnd.mermaid',
    title: 'Flowchart',
    bodyText: `flowchart LR\n  A[Start] --> B{Valid?}\n  B -- Yes --> C[Process]\n  B -- No --> D[Retry]\n  C --> E[Done]\n`,
  });
  api.registerTemplate?.({
    id: 'mermaid-sequence',
    label: 'Mermaid sequence',
    description: 'Request/response sequence between services.',
    icon: '⇄',
    category: 'Diagrams',
    order: 41,
    mediaType: 'text/vnd.mermaid',
    title: 'Sequence Diagram',
    bodyText: `sequenceDiagram\n  participant User\n  participant App\n  participant API\n  User->>App: Submit action\n  App->>API: POST /api/items\n  API-->>App: 201 Created\n  App-->>User: Updated view\n`,
  });
}
