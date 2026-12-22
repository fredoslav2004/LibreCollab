function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const input = String(text || '');

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

function compareCells(a: string, b: string): number {
  const na = Number(String(a).replace(/[$,%\s,]/g, ''));
  const nb = Number(String(b).replace(/[$,%\s,]/g, ''));
  const aNum = a.trim() !== '' && Number.isFinite(na);
  const bNum = b.trim() !== '' && Number.isFinite(nb);
  if (aNum && bNum) return na - nb;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function renderCsv(api: any, source: string, container: HTMLElement, item?: any) {
  const raw = String(source || '');
  const parsed = parseCsv(raw);
  const headers = parsed[0] || [];
  const dataRows = parsed.slice(1);
  let query = '';
  let sortCol = -1;
  let sortDir: 'asc' | 'desc' = 'asc';
  let viewMode: 'table' | 'source' = 'table';

  container.classList.add('lc-widget');
  container.innerHTML = `
    <div class="lc-widget-bar">
      <div class="lc-widget-title">
        <span class="lc-tag">CSV</span>
        <span data-slot="count">${dataRows.length} rows × ${headers.length} cols</span>
      </div>
      <div class="lc-btn-group">
        <input type="search" class="lc-input lc-input-sm" data-act="filter" placeholder="Filter rows..." aria-label="Filter CSV rows" />
        <button type="button" class="lc-btn lc-btn-sm lc-btn-active" data-act="table">Table</button>
        <button type="button" class="lc-btn lc-btn-sm" data-act="source">Source</button>
        <button type="button" class="lc-btn lc-btn-sm" data-act="download">Download</button>
      </div>
    </div>
    <div data-slot="body"></div>
  `;

  const bodyEl = container.querySelector('[data-slot="body"]') as HTMLElement;
  const countEl = container.querySelector('[data-slot="count"]') as HTMLElement;
  const filterInput = container.querySelector('[data-act="filter"]') as HTMLInputElement;
  const tableBtn = container.querySelector('[data-act="table"]') as HTMLButtonElement;
  const sourceBtn = container.querySelector('[data-act="source"]') as HTMLButtonElement;
  const dlBtn = container.querySelector('[data-act="download"]') as HTMLButtonElement;

  const paint = () => {
    tableBtn.classList.toggle('lc-btn-active', viewMode === 'table');
    sourceBtn.classList.toggle('lc-btn-active', viewMode === 'source');
    if (viewMode === 'source') {
      const pre = document.createElement('pre');
      pre.className = 'lc-pre';
      pre.style.margin = '0';
      pre.style.border = '0';
      pre.style.borderRadius = '0';
      pre.textContent = raw;
      bodyEl.replaceChildren(pre);
      return;
    }
    if (headers.length === 0) {
      bodyEl.innerHTML = `<div class="lc-empty-sm" style="padding:14px">Empty CSV data.</div>`;
      return;
    }
    const q = query.toLowerCase();
    let rows = q ? dataRows.filter((r) => r.some((cell) => String(cell).toLowerCase().includes(q))) : [...dataRows];
    if (sortCol >= 0) {
      rows.sort((a, b) => {
        const cmp = compareCells(a[sortCol] ?? '', b[sortCol] ?? '');
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }
    countEl.textContent = `${rows.length}${q ? `/${dataRows.length}` : ''} rows × ${headers.length} cols`;
    bodyEl.innerHTML = `
      <div class="lc-table-wrap" tabindex="0" role="region" aria-label="CSV table" style="border-radius:0">
        <table class="lc-table">
          <thead>
            <tr>
              ${headers
                .map((h, idx) => {
                  const active = sortCol === idx;
                  const ariaSort = active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
                  const arrow = active ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';
                  return `<th aria-sort="${ariaSort}"><button type="button" class="lc-csv-sort" data-col="${idx}">${api.esc(h)}${arrow}</button></th>`;
                })
                .join('')}
            </tr>
          </thead>
          <tbody>
            ${rows.length === 0
              ? `<tr><td colspan="${headers.length}" class="lc-muted">No matching rows.</td></tr>`
              : rows
                  .map(
                    (r) =>
                      `<tr>${headers.map((_, idx) => `<td>${api.esc(r[idx] ?? '')}</td>`).join('')}</tr>`,
                  )
                  .join('')}
          </tbody>
        </table>
      </div>
    `;
    bodyEl.querySelectorAll('.lc-csv-sort').forEach((btn) => {
      btn.addEventListener('click', () => {
        const col = Number(btn.getAttribute('data-col'));
        if (sortCol === col) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
        else {
          sortCol = col;
          sortDir = 'asc';
        }
        paint();
      });
    });
  };

  filterInput.addEventListener('input', () => {
    query = filterInput.value.trim();
    paint();
  });
  tableBtn.addEventListener('click', () => {
    viewMode = 'table';
    paint();
  });
  sourceBtn.addEventListener('click', () => {
    viewMode = 'source';
    paint();
  });
  dlBtn.addEventListener('click', () => {
    const blob = new Blob([raw], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${item?.slug || 'data'}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  paint();
}

export function mount(api: any) {
  api.registerRenderer('text/csv', {
    label: 'CSV Table',
    render: (src: string, el: HTMLElement, item?: any) => renderCsv(api, src, el, item),
  });
  api.registerBlockRenderer('csv', (src: string, el: HTMLElement) => renderCsv(api, src, el));
}
