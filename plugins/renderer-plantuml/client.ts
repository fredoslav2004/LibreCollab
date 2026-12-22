import DOMPurify from 'dompurify';

function downloadSvg(svgMarkup: string, filename: string) {
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function renderPlantUml(api: any, source: string, container: HTMLElement) {
  container.classList.add('lc-diagram', 'lc-diagram-wrap');
  container.dataset.lcPumlSource = source;
  if (api.bindContextMenu && container.dataset.lcPumlCtx !== '1') {
    container.dataset.lcPumlCtx = '1';
    api.bindContextMenu(container, () => {
      const src = container.dataset.lcPumlSource || '';
      const svg = container.querySelector('svg')?.outerHTML || '';
      return [
        { label: 'Copy PlantUML source', icon: '⧉', onSelect: () => api.copyText(src, 'Copied PlantUML source') },
        { label: 'Copy SVG markup', icon: '<>', disabled: !svg, onSelect: () => api.copyText(svg, 'Copied SVG') },
        { label: 'Download SVG', icon: '↓', disabled: !svg, onSelect: () => downloadSvg(svg, 'plantuml-diagram.svg') },
      ];
    });
  }
  container.innerHTML = `<div class="lc-muted">Rendering PlantUML...</div>`;
  try {
    const res = await fetch('/api/plantuml/svg', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'PlantUML render failed');
    const cleanSvg = DOMPurify.sanitize(data.svg, { USE_PROFILES: { svg: true, svgFilters: true } });
    const showBar = container.dataset.readonly !== '1';
    container.innerHTML = `${
      showBar
        ? `<div class="lc-diagram-actions">
            <button type="button" class="lc-btn lc-btn-sm" data-puml-act="copy-src">Copy source</button>
            <button type="button" class="lc-btn lc-btn-sm" data-puml-act="copy-svg">Copy SVG</button>
            <button type="button" class="lc-btn lc-btn-sm" data-puml-act="dl-svg">Download SVG</button>
          </div>`
        : ''
    }${cleanSvg}`;
    if (showBar) {
      container.querySelector('[data-puml-act="copy-src"]')?.addEventListener('click', () =>
        api.copyText(source, 'Copied PlantUML source'),
      );
      container.querySelector('[data-puml-act="copy-svg"]')?.addEventListener('click', () => {
        const s = container.querySelector('svg')?.outerHTML || '';
        if (s) api.copyText(s, 'Copied SVG');
      });
      container.querySelector('[data-puml-act="dl-svg"]')?.addEventListener('click', () => {
        const s = container.querySelector('svg')?.outerHTML || '';
        if (s) downloadSvg(s, 'plantuml-diagram.svg');
      });
    }
  } catch (err: any) {
    container.innerHTML = `<div class="lc-error">PlantUML error: ${api.esc(err?.message || String(err))}</div><pre class="lc-pre">${api.esc(source)}</pre>`;
  }
}

export function mount(api: any) {
  api.registerRenderer('text/vnd.plantuml', {
    label: 'PlantUML Diagram',
    render: (src: string, el: HTMLElement) => renderPlantUml(api, src, el),
  });
  api.registerBlockRenderer('plantuml', (src: string, el: HTMLElement) => renderPlantUml(api, src, el));
  api.registerBlockRenderer('puml', (src: string, el: HTMLElement) => renderPlantUml(api, src, el));
  api.registerTemplate?.({
    id: 'plantuml-sequence',
    label: 'PlantUML sequence',
    description: 'Clean UML sequence diagram rendered via server.',
    icon: '◫',
    category: 'Diagrams',
    order: 45,
    mediaType: 'text/vnd.plantuml',
    title: 'PlantUML Sequence',
    bodyText: `@startuml\nactor User\nparticipant "Web UI" as UI\nparticipant API\ndatabase Postgres\n\nUser -> UI: Open page\nUI -> API: GET /api/content\nAPI -> Postgres: SELECT items\nPostgres --> API: rows\nAPI --> UI: JSON\n@enduml\n`,
  });
  api.registerTemplate?.({
    id: 'plantuml-architecture',
    label: 'PlantUML architecture',
    description: 'Component diagram for system boundaries.',
    icon: '🏗',
    category: 'Diagrams',
    order: 46,
    mediaType: 'text/vnd.plantuml',
    title: 'System Architecture',
    bodyText: `@startuml\npackage "LibreCollab" {\n  [Kernel] --> [Plugin Host]\n  [Plugin Host] --> [PostgreSQL]\n}\n[Browser] --> [Kernel]\n[MCP Client] --> [Kernel]\n@enduml\n`,
  });
}
