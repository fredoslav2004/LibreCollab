import mermaid from 'mermaid';

let renderSeq = 0;

function initTheme() {
  const isDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const override = document.documentElement.getAttribute('data-theme');
  const dark = override ? override === 'dark' : isDark;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: dark ? 'dark' : 'neutral',
  });
}

async function renderDiagram(source: string, container: HTMLElement) {
  initTheme();
  const id = `lc-mmd-${++renderSeq}`;
  container.classList.add('lc-diagram');
  try {
    const { svg } = await mermaid.render(id, source.trim());
    container.innerHTML = svg;
  } catch (err: any) {
    container.innerHTML = `<div class="lc-error">Mermaid syntax error: ${String(err?.message || err)}</div><pre class="lc-pre">${source.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!)}</pre>`;
  }
}

export function mount(api: any) {
  api.registerRenderer('text/vnd.mermaid', {
    label: 'Mermaid Diagram',
    render: renderDiagram,
  });
  api.registerBlockRenderer('mermaid', renderDiagram);
}
