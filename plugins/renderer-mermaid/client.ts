import mermaid from 'mermaid';

let renderSeq = 0;
let themeListenerBound = false;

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

function initTheme() {
  const dark = isDarkMode();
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
  if (!themeListenerBound) {
    themeListenerBound = true;
    window.addEventListener('lc:theme-change', () => {
      void rerenderVisibleDiagrams();
    });
  }
  api.registerRenderer('text/vnd.mermaid', {
    label: 'Mermaid Diagram',
    render: renderDiagram,
  });
  api.registerBlockRenderer('mermaid', renderDiagram);
}
