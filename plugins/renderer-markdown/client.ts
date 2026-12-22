import { marked } from 'marked';
import DOMPurify from 'dompurify';

export function mount(api: any) {
  const renderer = new marked.Renderer();

  // Turn fenced code blocks into placeholders so block-renderer plugins (Mermaid, PlantUML, custom) can render them
  const origCode = renderer.code.bind(renderer);
  renderer.code = (token: any) => {
    const lang = String(token.lang || '').trim().toLowerCase();
    const raw = String(token.text || '');
    if (lang && api.hasBlockRenderer(lang)) {
      const encoded = btoa(unescape(encodeURIComponent(raw)));
      return `<div class="lc-block-slot" data-lang="${api.esc(lang)}" data-source="${encoded}"></div>`;
    }
    return origCode(token);
  };

  api.registerRenderer('text/markdown', {
    label: 'Markdown',
    render: async (source: string, container: HTMLElement) => {
      const html = marked.parse(source || '', { renderer, gfm: true, breaks: false }) as string;
      container.className = 'lc-prose';
      const wrapper = document.createElement('div');
      wrapper.innerHTML = DOMPurify.sanitize(html, {
        ADD_ATTR: ['data-lang', 'data-source'],
      });
      container.replaceChildren(...wrapper.childNodes);

      // Hydrate any embedded fenced blocks via registered block renderers
      const slots = container.querySelectorAll('.lc-block-slot');
      for (const slot of slots) {
        const lang = slot.getAttribute('data-lang') || '';
        const encoded = slot.getAttribute('data-source') || '';
        let decoded = '';
        try {
          decoded = decodeURIComponent(escape(atob(encoded)));
        } catch {
          decoded = '';
        }
        await api.renderBlock(lang, decoded, slot as HTMLElement);
      }
    },
  });
}
