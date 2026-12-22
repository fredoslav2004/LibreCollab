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

function toggleTaskInMarkdown(src: string, targetIndex: number, checked: boolean): string {
  const lines = String(src || '').split('\n');
  let inFence = false;
  let fenceChar = '';
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;
    const taskMatch = line.match(/^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/);
    if (taskMatch) {
      if (idx === targetIndex) {
        lines[i] = line.replace(
          /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/,
          `$1${checked ? 'x' : ' '}$3`,
        );
        return lines.join('\n');
      }
      idx++;
    }
  }
  return src;
}

function tableToCsv(table: HTMLTableElement): string {
  const escCell = (s: string) => {
    const v = String(s ?? '').replace(/\s+/g, ' ').trim();
    return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  return Array.from(table.querySelectorAll('tr'))
    .map((tr) => Array.from(tr.querySelectorAll('th,td')).map((c) => escCell(c.textContent || '')).join(','))
    .join('\n');
}

function tableToMarkdown(table: HTMLTableElement): string {
  const rows = Array.from(table.querySelectorAll('tr')).map((tr) =>
    Array.from(tr.querySelectorAll('th,td')).map((c) => String(c.textContent || '').replace(/\|/g, '\\|').trim()),
  );
  if (!rows.length) return '';
  const cols = rows[0].length;
  const out = [`| ${rows[0].join(' | ')} |`, `| ${Array(cols).fill('---').join(' | ')} |`];
  for (let i = 1; i < rows.length; i++) {
    out.push(`| ${rows[i].join(' | ')} |`);
  }
  return out.join('\n');
}

export function mount(api: any) {
  api.registerRenderer('text/markdown', {
    label: 'Markdown',
    render: async (source: string, container: HTMLElement, item?: any) => {
      let currentSource = String(source || '');
      let currentVersion = item?.version;
      const interactive = Boolean(
        item?.id &&
        container.dataset.readonly !== '1' &&
        api.hasPermission?.('content.write') &&
        typeof api.patchContent === 'function',
      );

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

      const html = marked.parse(currentSource, { renderer, gfm: true, breaks: false }) as string;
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

      // Security hardening: only allow checkboxes for GFM task lists; interactive when writable
      let taskIdx = 0;
      wrapper.querySelectorAll('input').forEach((inp) => {
        if ((inp.getAttribute('type') || '').toLowerCase() !== 'checkbox') {
          inp.remove();
          return;
        }
        const myIdx = taskIdx++;
        inp.setAttribute('data-task-idx', String(myIdx));
        inp.classList.add('lc-task-check');
        if (interactive) {
          inp.removeAttribute('disabled');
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

      // Wire interactive GFM task checkboxes
      if (interactive) {
        let saveChain = Promise.resolve();
        container.querySelectorAll<HTMLInputElement>('input[data-task-idx]').forEach((inp) => {
          inp.addEventListener('change', () => {
            const idx = Number(inp.getAttribute('data-task-idx'));
            const nextChecked = inp.checked;
            inp.disabled = true;
            saveChain = saveChain.then(async () => {
              const prevSource = currentSource;
              const nextSource = toggleTaskInMarkdown(currentSource, idx, nextChecked);
              if (nextSource === currentSource) {
                inp.disabled = false;
                return;
              }
              try {
                const updated = await api.patchContent(item.id, {
                  bodyText: nextSource,
                  expectedVersion: currentVersion,
                });
                currentSource = updated?.bodyText ?? nextSource;
                if (updated?.version !== undefined) currentVersion = updated.version;
                item.bodyText = currentSource;
                if (updated?.version !== undefined) item.version = updated.version;
                api.announce?.(nextChecked ? 'Task marked complete' : 'Task marked incomplete');
              } catch (err: any) {
                currentSource = prevSource;
                inp.checked = !nextChecked;
                api.toast(err?.message || String(err), true);
              } finally {
                inp.disabled = false;
              }
            });
          });
        });
      }

      // Context menus for headings and tables
      if (typeof api.bindContextMenu === 'function') {
        container.querySelectorAll<HTMLElement>('h1[id], h2[id], h3[id], h4[id]').forEach((h) => {
          api.bindContextMenu(h, () => [
            {
              label: 'Copy anchor link',
              icon: '#',
              onSelect: () => api.copyText(`#${h.id}`, `Copied #${h.id}`),
            },
            {
              label: 'Copy heading text',
              icon: '⧉',
              onSelect: () => api.copyText(h.textContent?.trim() || '', 'Copied heading'),
            },
          ]);
        });
        container.querySelectorAll<HTMLTableElement>('table').forEach((table) => {
          api.bindContextMenu(table, () => [
            {
              label: 'Copy table as CSV',
              icon: '▤',
              onSelect: () => api.copyText(tableToCsv(table), 'Copied table as CSV'),
            },
            {
              label: 'Copy table as Markdown',
              icon: '⊞',
              onSelect: () => api.copyText(tableToMarkdown(table), 'Copied table as Markdown'),
            },
          ]);
        });
      }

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
