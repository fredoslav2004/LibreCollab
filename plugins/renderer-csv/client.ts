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

function serializeCsv(rows: string[][]): string {
  const escCell = (val: string) => {
    const s = String(val ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(escCell).join(',')).join('\n');
}

function renderCsv(api: any, source: string, container: HTMLElement, item?: any) {
  let raw = String(source || '');
  const parsed = parseCsv(raw);
  const headers = parsed[0] || [];
  const dataRows = parsed.slice(1);
  let currentVersion = item?.version;
  const editable = Boolean(
    item?.id &&
    container.dataset.readonly !== '1' &&
    api.hasPermission?.('content.write') &&
    typeof api.patchContent === 'function',
  );
  let query = '';
  let sortCol = -1;
  let sortDir: 'asc' | 'desc' = 'asc';
  let viewMode: 'table' | 'source' = 'table';

  const persist = async () => {
    const nextCsv = serializeCsv([headers, ...dataRows]);
    const updated = await api.patchContent(item.id, {
      bodyText: nextCsv,
      expectedVersion: currentVersion,
    });
    raw = updated?.bodyText ?? nextCsv;
    if (updated?.version !== undefined) currentVersion = updated.version;
    item.bodyText = raw;
    if (updated?.version !== undefined) item.version = updated.version;
  };

  container.classList.add('lc-widget');
  container.innerHTML = `
    <div class="lc-widget-bar">
      <div class="lc-widget-title">
        <span class="lc-tag">CSV</span>
        <span data-slot="count">${dataRows.length} rows × ${headers.length} cols</span>
        ${editable ? `<span class="lc-muted" style="font-weight:400">· Double-click cell to edit</span>` : ''}
      </div>
      <div class="lc-btn-group">
        <input type="search" class="lc-input lc-input-sm" data-act="filter" placeholder="Filter rows..." aria-label="Filter CSV rows" />
        ${editable ? `<button type="button" class="lc-btn lc-btn-sm" data-act="add-row">+ Row</button>` : ''}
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
  const addRowBtn = container.querySelector('[data-act="add-row"]') as HTMLButtonElement | null;
  const tableBtn = container.querySelector('[data-act="table"]') as HTMLButtonElement;
  const sourceBtn = container.querySelector('[data-act="source"]') as HTMLButtonElement;
  const dlBtn = container.querySelector('[data-act="download"]') as HTMLButtonElement;

  const editCell = (td: HTMLElement, origIdx: number, colIdx: number) => {
    if (!editable || td.dataset.editing === '1') return;
    td.dataset.editing = '1';
    const prev = dataRows[origIdx]?.[colIdx] ?? '';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'lc-inline-rename';
    inp.value = prev;
    td.textContent = '';
    td.appendChild(inp);
    inp.focus();
    inp.select();
    let done = false;
    const finish = async (save: boolean) => {
      if (done) return;
      done = true;
      delete td.dataset.editing;
      const next = inp.value;
      if (!save || next === prev) {
        td.textContent = prev;
        return;
      }
      while (dataRows[origIdx].length < headers.length) dataRows[origIdx].push('');
      dataRows[origIdx][colIdx] = next;
      td.textContent = next;
      try {
        await persist();
      } catch (err: any) {
        dataRows[origIdx][colIdx] = prev;
        td.textContent = prev;
        api.toast(err?.message || String(err), true);
      }
    };
    inp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        if (ev.isComposing || (ev as any).keyCode === 229) return;
        ev.preventDefault();
        void finish(true);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        void finish(false);
      }
    });
    inp.addEventListener('blur', () => void finish(true));
  };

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
    const indexed = dataRows
      .map((row, origIdx) => ({ row, origIdx }))
      .filter(({ row }) => !q || row.some((cell) => String(cell).toLowerCase().includes(q)));
    if (sortCol >= 0) {
      indexed.sort((a, b) => {
        const cmp = compareCells(a.row[sortCol] ?? '', b.row[sortCol] ?? '');
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }
    countEl.textContent = `${indexed.length}${q ? `/${dataRows.length}` : ''} rows × ${headers.length} cols`;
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
            ${indexed.length === 0
              ? `<tr><td colspan="${headers.length}" class="lc-muted">No matching rows.</td></tr>`
              : indexed
                  .map(
                    ({ row, origIdx }) =>
                      `<tr data-orig-idx="${origIdx}">${headers.map((_, idx) => `<td data-col-idx="${idx}">${api.esc(row[idx] ?? '')}</td>`).join('')}</tr>`,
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

    bodyEl.querySelectorAll<HTMLTableRowElement>('tbody tr[data-orig-idx]').forEach((tr) => {
      const origIdx = Number(tr.getAttribute('data-orig-idx'));
      tr.querySelectorAll<HTMLElement>('td[data-col-idx]').forEach((td) => {
        const colIdx = Number(td.getAttribute('data-col-idx'));
        if (editable) {
          td.addEventListener('dblclick', () => editCell(td, origIdx, colIdx));
        }
      });
      if (typeof api.bindContextMenu === 'function') {
        api.bindContextMenu(tr, (ev: MouseEvent) => {
          const td = (ev.target as HTMLElement | null)?.closest?.('td[data-col-idx]') as HTMLElement | null;
          const colIdx = td ? Number(td.getAttribute('data-col-idx')) : 0;
          return [
            {
              label: 'Edit cell',
              icon: '✎',
              hidden: !editable || !td,
              onSelect: () => {
                if (td) editCell(td, origIdx, colIdx);
              },
            },
            {
              label: 'Copy row (CSV)',
              icon: '⧉',
              onSelect: () => api.copyText(serializeCsv([dataRows[origIdx] || []]), 'Copied row'),
            },
            {
              label: 'Duplicate row',
              icon: '⧉',
              hidden: !editable,
              onSelect: async () => {
                const copy = [...(dataRows[origIdx] || [])];
                dataRows.splice(origIdx + 1, 0, copy);
                try {
                  await persist();
                  paint();
                  api.toast('Duplicated row');
                } catch (err: any) {
                  dataRows.splice(origIdx + 1, 1);
                  api.toast(err?.message || String(err), true);
                }
              },
            },
            { separator: true, hidden: !editable },
            {
              label: 'Delete row',
              icon: '🗑',
              danger: true,
              hidden: !editable,
              onSelect: async () => {
                const removed = dataRows.splice(origIdx, 1)[0];
                try {
                  await persist();
                  paint();
                  api.toast('Deleted row', {
                    actionLabel: 'Undo',
                    onAction: async () => {
                      dataRows.splice(origIdx, 0, removed);
                      await persist();
                      paint();
                    },
                  });
                } catch (err: any) {
                  dataRows.splice(origIdx, 0, removed);
                  api.toast(err?.message || String(err), true);
                }
              },
            },
          ];
        });
      }
    });
  };

  addRowBtn?.addEventListener('click', async () => {
    const newRow = headers.map(() => '');
    dataRows.push(newRow);
    try {
      await persist();
      viewMode = 'table';
      paint();
      const rows = bodyEl.querySelectorAll<HTMLTableRowElement>('tbody tr[data-orig-idx]');
      const last = rows[rows.length - 1];
      const firstCell = last?.querySelector<HTMLElement>('td[data-col-idx="0"]');
      if (firstCell) editCell(firstCell, dataRows.length - 1, 0);
    } catch (err: any) {
      dataRows.pop();
      api.toast(err?.message || String(err), true);
    }
  });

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
  api.registerTemplate?.({
    id: 'csv-table',
    label: 'CSV table',
    description: 'Sortable, filterable inline-editable spreadsheet table.',
    icon: '▤',
    category: 'Data',
    order: 60,
    mediaType: 'text/csv',
    title: 'Data Table',
    bodyText: `Item,Owner,Status,Priority\nDesign tokens,Alice,Done,High\nKeyboard nav,Bob,In Progress,High\nDocs refresh,Carol,Planned,Medium\n`,
  });
}
