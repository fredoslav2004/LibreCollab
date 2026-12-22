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

async function renderDiagram(source: string, container: HTMLElement) {
  initTheme();
  const trimmed = String(source || '').trim();
  container.classList.add('lc-diagram');
  container.dataset.lcMermaidSource = trimmed;
  const id = `lc-mmd-${++renderSeq}`;
  try {
    const { svg } = await mermaid.render(id, trimmed);
    container.innerHTML = svg;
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
}
