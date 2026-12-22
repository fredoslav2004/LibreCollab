const ALLOWED_EMBED_HOSTS = new Set(['www.youtube-nocookie.com', 'player.vimeo.com']);

function safeUrl(raw: unknown): string | null {
  const str = String(raw || '').trim();
  if (!str) return null;
  if (str.startsWith('/') && !str.startsWith('//')) return str;
  try {
    const parsed = new URL(str);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
  } catch {
    return null;
  }
  return null;
}

function safeEmbedUrl(raw: unknown): string | null {
  const str = String(raw || '').trim();
  if (!str) return null;
  try {
    const parsed = new URL(str);
    if (parsed.protocol === 'https:' && ALLOWED_EMBED_HOSTS.has(parsed.hostname)) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

interface MediaEntry {
  kind?: string;
  src?: string;
  poster?: string;
  title?: string;
  caption?: string;
  alt?: string;
  loop?: boolean;
  muted?: boolean;
}

function renderEntries(api: any, title: string, caption: string, entries: MediaEntry[], container: HTMLElement) {
  container.classList.add('lc-widget');
  const cards = entries
    .map((m) => {
      const kind = String(m.kind || 'video').toLowerCase();
      const capHtml =
        m.title || m.caption
          ? `<figcaption class="lc-media-cap">${m.title ? `<strong>${api.esc(m.title)}</strong>` : ''}${m.caption ? `<span>${api.esc(m.caption)}</span>` : ''}</figcaption>`
          : '';
      if (kind === 'video') {
        const src = safeUrl(m.src);
        if (!src) return `<div class="lc-error">Invalid video URL</div>`;
        const poster = safeUrl(m.poster);
        return `<figure class="lc-media-card">
          <video controls playsinline preload="metadata" ${poster ? `poster="${api.esc(poster)}"` : ''} ${m.loop ? 'loop' : ''} ${m.muted ? 'muted' : ''}>
            <source src="${api.esc(src)}" />
            Your browser does not support HTML5 video.
          </video>
          ${capHtml}
        </figure>`;
      }
      if (kind === 'audio') {
        const src = safeUrl(m.src);
        if (!src) return `<div class="lc-error">Invalid audio URL</div>`;
        return `<figure class="lc-media-card">
          <audio controls preload="metadata" src="${api.esc(src)}"></audio>
          ${capHtml}
        </figure>`;
      }
      if (kind === 'image') {
        const src = safeUrl(m.src);
        if (!src) return `<div class="lc-error">Invalid image URL</div>`;
        return `<figure class="lc-media-card">
          <img src="${api.esc(src)}" alt="${api.esc(m.alt || m.title || 'Media image')}" loading="lazy" />
          ${capHtml}
        </figure>`;
      }
      if (kind === 'embed') {
        const src = safeEmbedUrl(m.src);
        if (!src) {
          return `<div class="lc-error">Embed host blocked. Only youtube-nocookie.com and player.vimeo.com HTTPS embeds are allowed.</div>`;
        }
        return `<figure class="lc-media-card">
          <iframe src="${api.esc(src)}" title="${api.esc(m.title || 'Embedded media')}" sandbox="allow-scripts allow-same-origin allow-presentation" referrerpolicy="no-referrer" loading="lazy" allowfullscreen></iframe>
          ${capHtml}
        </figure>`;
      }
      return `<div class="lc-error">Unsupported media kind: ${api.esc(kind)}</div>`;
    })
    .join('');

  container.innerHTML = `
    <div class="lc-widget-bar">
      <div class="lc-widget-title">
        <span class="lc-tag">media</span>
        <span>${api.esc(title || 'Media')}</span>
      </div>
      ${caption ? `<span class="lc-muted">${api.esc(caption)}</span>` : ''}
    </div>
    <div class="lc-media-grid">${cards || '<div class="lc-empty-sm">No media items configured.</div>'}</div>
  `;
}

function renderMediaJson(api: any, source: string, container: HTMLElement) {
  const trimmed = String(source || '').trim();
  if (/^(\/|https?:\/\/)/.test(trimmed) && !trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    renderEntries(api, 'Video Player', '', [{ kind: 'video', src: trimmed }], container);
    return;
  }
  try {
    const parsed = JSON.parse(trimmed || '{}');
    if (Array.isArray(parsed)) {
      renderEntries(api, 'Media Gallery', `${parsed.length} items`, parsed, container);
      return;
    }
    const items = Array.isArray(parsed.items)
      ? parsed.items
      : parsed.src
        ? [parsed]
        : [];
    renderEntries(api, parsed.title || 'Media', parsed.caption || '', items, container);
  } catch (err: any) {
    container.innerHTML = `<div class="lc-error">Invalid media JSON: ${api.esc(err?.message || String(err))}</div><pre class="lc-pre">${api.esc(trimmed)}</pre>`;
  }
}

export function mount(api: any) {
  api.registerRenderer('text/vnd.librecollab.media+json', {
    label: 'Media Gallery / Video',
    render: (src: string, el: HTMLElement) => renderMediaJson(api, src, el),
  });
  api.registerRenderer('video/mp4', {
    label: 'Video (MP4)',
    render: (src: string, el: HTMLElement, item: any) => {
      const url = safeUrl(item?.metadata?.url) || safeUrl(src);
      const poster = safeUrl(item?.metadata?.poster);
      renderEntries(
        api,
        item?.title || 'MP4 Video',
        item?.metadata?.caption || '',
        url ? [{ kind: 'video', src: url, poster: poster || undefined, title: item?.title, caption: item?.metadata?.caption }] : [],
        el,
      );
    },
  });
  api.registerBlockRenderer('media', (src: string, el: HTMLElement) => renderMediaJson(api, src, el));
  api.registerBlockRenderer('video', (src: string, el: HTMLElement) => renderMediaJson(api, src, el));
  api.registerTemplate?.({
    id: 'media-gallery',
    label: 'Media gallery',
    description: 'Responsive gallery of videos, images, audio, and safe embeds.',
    icon: '🎬',
    category: 'Widgets',
    order: 85,
    mediaType: 'text/vnd.librecollab.media+json',
    title: 'Media Gallery',
    bodyText: JSON.stringify(
      {
        title: 'Project Media',
        caption: 'Add image, video, audio, or YouTube/Vimeo embed entries',
        items: [
          {
            kind: 'image',
            src: 'https://placehold.co/800x450/png?text=Preview+Image',
            title: 'Sample image',
            caption: 'Replace with your own image or video URL.',
          },
        ],
      },
      null,
      2,
    ),
  });
}
