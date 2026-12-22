import { marked } from 'marked';
import DOMPurify from 'dompurify';

function slugify(text: string): string {
  return (
    String(text || '')
      .toLowerCase()
      .replace(/<[^>]+>/g, '')
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 64) || 'section'
  );
}

export function mount(api: any) {
  api.registerRenderer('text/markdown', {
    label: 'Markdown',
    render: async (source: string, container: HTMLElement) => {
      const slugCounts = new Map<string, number>();
      const renderer = new marked.Renderer();

      // Heading IDs for Notion TOC outline & deep anchor jumps
      renderer.heading = function (this: any, token: any) {
        const depth = Number(token.depth) || 1;
        const inner = this?.parser?.parseInline ? this.parser.parseInline(token.tokens) : api.esc(token.text || '');
        const base = slugify(token.text || '');
        const count = (slugCounts.get(base) || 0) + 1;
        slugCounts.set(base, count);
        const id = count === 1 ? base : `${base}-${count}`;
        return `<h${depth} id="${api.esc(id)}">${inner}</h${depth}>\n`;
      };

      // Turn fenced code blocks into placeholders so block-renderer plugins (Mermaid, PlantUML, HTML, Media, CSV, custom) can render them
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

      const html = marked.parse(source || '', { renderer, gfm: true, breaks: false }) as string;
      container.className = 'lc-prose';
      const wrapper = document.createElement('div');
      wrapper.innerHTML = DOMPurify.sanitize(html, {
        ADD_TAGS: ['details', 'summary', 'figure', 'figcaption', 'video', 'source', 'audio', 'mark', 'kbd', 'input'],
        ADD_ATTR: [
          'data-lang',
          'data-source',
          'id',
          'open',
          'controls',
          'playsinline',
          'preload',
          'poster',
          'src',
          'type',
          'muted',
          'loop',
          'width',
          'height',
          'checked',
          'disabled',
          'alt',
          'title',
          'aria-label',
        ],
      });

      // Security hardening: only allow disabled checkboxes for GFM task lists
      wrapper.querySelectorAll('input').forEach((inp) => {
        if ((inp.getAttribute('type') || '').toLowerCase() !== 'checkbox') {
          inp.remove();
        } else {
          inp.setAttribute('disabled', '');
        }
      });

      // Wrap Markdown tables for horizontal scrolling on narrow viewports
      wrapper.querySelectorAll('table').forEach((table) => {
        if (table.parentElement?.classList.contains('lc-table-wrap')) return;
        const wrap = document.createElement('div');
        wrap.className = 'lc-table-wrap';
        wrap.tabIndex = 0;
        wrap.setAttribute('role', 'region');
        wrap.setAttribute('aria-label', 'Markdown table');
        table.parentNode?.insertBefore(wrap, table);
        wrap.appendChild(table);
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
