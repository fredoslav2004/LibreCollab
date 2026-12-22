import DOMPurify from 'dompurify';

async function renderPlantUml(api: any, source: string, container: HTMLElement) {
  container.classList.add('lc-diagram');
  container.innerHTML = `<div class="lc-muted">Rendering PlantUML...</div>`;
  try {
    const res = await fetch('/api/plantuml/svg', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'PlantUML render failed');
    container.innerHTML = DOMPurify.sanitize(data.svg, { USE_PROFILES: { svg: true, svgFilters: true } });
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
}
