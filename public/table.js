import { TabulatorFull as Tabulator } from '/lib/table.js';
import { freePictures } from '/pictures.js';
import { fromTsv, toTsv } from '/tsv.js';

const CELLS = 'application/x-idea-cells';

export const newTable = () => ({
  columns: ['Idea', 'Notes', 'Next step'].map((title, i) => ({ field: `c${i + 1}`, title, width: [220, 320, 220][i] })),
  rows: [1, 2, 3, 4].map(id => ({ id })), sort: [],
});

const empty = value => !value?.text && !value?.tone && !value?.icon && !value?.image && !value?.links?.length;
const byText = (a, b) => (a?.text ?? '').localeCompare(b?.text ?? '', undefined, { numeric: true, sensitivity: 'base' });

export async function openTable(host, content, { onChange, onSelect, onMenu }) {
  host.className = 'table-host';
  let typed = null, loading = true;
  let columns = structuredClone(content.columns);

  const show = cell => {
    const { text, icon, image, links, tone } = cell.getValue() ?? {}, box = document.createElement('div');
    if (image) { const img = new Image(); img.src = image.url; img.alt = ''; img.onload = () => cell.getElement().isConnected && cell.getRow().normalizeHeight(); box.append(img); }
    if (icon) { const mark = document.createElement('span'); mark.className = 'cell-icon'; mark.textContent = icon; box.append(mark); }
    box.append(text ?? '');
    if (tone) cell.getElement().dataset.tone = tone; else delete cell.getElement().dataset.tone;
    if (links?.length) { const mark = document.createElement('span'); mark.className = 'cell-links'; mark.textContent = ` 🔗${links.length > 1 ? links.length : ''}`; mark.title = links.map(l => l.title).join('\n'); box.append(mark); }
    return box;
  };
  const edit = (cell, onRendered, success, cancel) => {
    const old = cell.getValue() ?? {}, box = document.createElement('textarea'), first = typed;
    box.value = first ?? old.text ?? '';
    box.setAttribute('aria-label', cell.getColumn().getDefinition().title);
    const grow = () => { box.style.height = 'auto'; box.style.height = `${box.scrollHeight}px`; cell.getRow().normalizeHeight(); };
    onRendered(() => { box.focus({ preventScroll: true }); if (first === null) box.select(); grow(); });
    let done = false;
    const finish = keep => { if (done) return; done = true; if (keep && box.value !== (old.text ?? '')) success({ ...old, text: box.value }); else cancel(); };
    box.addEventListener('input', grow);
    box.addEventListener('blur', () => finish(true));
    box.addEventListener('keydown', e => {
      if (e.isComposing) return;
      if (e.key === 'Escape') { e.stopPropagation(); finish(false); }
      else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finish(true); }
      else if (e.key !== 'Tab') e.stopPropagation();
    });
    return box;
  };
  const define = ({ field, title, width }) => ({ field, title, width, minWidth: 80, editableTitle: true, formatter: show, variableHeight: true, editor: edit, sorter: byText, headerSortTristate: true });

  const table = new Tabulator(host, {
    data: structuredClone(content.rows), index: 'id', columns: columns.map(define), layout: 'fitDataTable', height: '100%', renderVertical: 'basic',
    rowHeader: { formatter: 'handle', rowHandle: true, headerSort: false, resizable: false, width: 34, minWidth: 34 },
    movableRows: true, movableColumns: true, selectableRange: 1, selectableRangeBlurEditOnNavigate: true, selectableRangeCommitEditOnNavigate: true,
    editTriggerEvent: 'dblclick', headerSortClickElement: 'icon', initialSort: content.sort, placeholder: 'No rows yet. Right-click here to add one.',
  });
  await new Promise(done => table.on('tableBuilt', done));

  // A picture under or right of the table is measured from that edge, so new rows and columns push it along instead of ending up behind it.
  const holder = host.querySelector('.tabulator-tableholder'), body = holder.querySelector('.tabulator-table');
  const edges = () => { const last = [...host.querySelectorAll('.tabulator-header .tabulator-col')].at(-1); return { right: last ? last.offsetLeft + last.offsetWidth : 0, under: body.offsetHeight }; };
  const layer = document.createElement('div');
  holder.append(layer);
  const pictures = freePictures(layer, {
    toPage: ({ x, y, side }) => [x + (side === 'right' ? edges().right : 0), y + (side === 'under' ? edges().under : 0)],
    fromPage(x, y) {
      const { right, under } = edges();
      x = Math.max(0, x); y = Math.max(0, y);
      return y >= under ? { side: 'under', x, y: y - under } : x >= right ? { side: 'right', x: x - right, y } : { side: undefined, x, y };
    },
    onChange: () => record(),
    onMenu: (e, remove) => onMenu(e, 'free', remove),
  });
  const watch = new ResizeObserver(() => pictures.place());
  watch.observe(body);
  pictures.set(content.pictures ?? []);

  const state = () => {
    const now = table.getColumns().filter(c => c.getField()).map(c => ({ field: c.getField(), title: c.getDefinition().title, width: columns.find(k => k.field === c.getField())?.width }));
    return { columns: now, rows: table.getData().map(({ id, ...cells }) => ({ id, ...Object.fromEntries(Object.entries(cells).filter(([f, v]) => now.some(c => c.field === f) && !empty(v))) })),
      pictures: pictures.list(),
      sort: table.getSorters().filter(s => s.field).map(({ field, dir }) => ({ column: field, dir })) };
  };
  let past = [JSON.stringify(state())], at = 0;
  const record = () => {
    if (loading) return;
    const now = JSON.stringify(state());
    if (now === past[at]) return;
    past = [...past.slice(0, at + 1), now].slice(-100);
    at = past.length - 1;
    pictures.place();
    onChange(); onSelect();
  };
  const travel = async step => {
    if (!past[at + step] || loading) return;
    at += step; loading = true;
    const was = here() && keyOf(here());
    try {
      const then = JSON.parse(past[at]);
      columns = then.columns;
      table.setColumns(columns.map(define));
      await table.replaceData(then.rows);
      pictures.set(then.pictures);
      then.sort.length ? table.setSort(then.sort) : table.clearSort();
      try { select(was && cellAt(was)); } catch { /* the undo removed that cell */ }
    } finally { loading = false; }
    onChange(); onSelect();
  };

  const cells = () => table.getRanges().flatMap(r => r.getCells()).flat().filter(c => c.getField());
  const cellAt = key => {
    const { row, field } = JSON.parse(key), cell = table.getRow(row) && table.getColumn(field) && table.getRow(row).getCell(field);
    if (!cell) throw new Error('That cell was deleted. Select another one.');
    return cell;
  };
  const here = () => cells()[0];
  const select = cell => { if (cell) { table.getRanges().forEach(r => r.remove()); table.addRange(cell, cell); } };
  // Group several cell changes into one undo step.
  const together = job => { loading = true; try { job(); } finally { loading = false; } record(); };
  const patch = pairs => together(() => pairs.forEach(([key, change]) => {
    const cell = cellAt(key);
    cell.setValue({ ...cell.getValue(), ...change });
    cell.getRow().normalizeHeight();
  }));
  const wipe = () => patch(cells().map(c => [keyOf(c), { text: '', icon: undefined, image: undefined, links: [] }]));
  const cellOf = el => { const target = el?.closest?.('.tabulator-cell'); return target && table.getRows().flatMap(r => r.getCells()).find(c => c.getElement() === target && c.getField()); };
  const addColumn = async (title, after) => {
    const field = `c${1 + Math.max(0, ...past.flatMap(p => JSON.parse(p).columns).map(c => +c.field.slice(1)))}`;
    columns.push({ field, width: 220 });
    await table.addColumn(define({ field, title, width: 220 }), false, after);
    return field;
  };

  table.on('columnResized', c => { columns = columns.map(k => k.field === c.getField() ? { ...k, width: c.getWidth() } : k); record(); });
  for (const event of ['cellEdited', 'columnTitleChanged', 'columnMoved', 'rowMoved', 'dataSorted']) table.on(event, () => setTimeout(record));
  table.on('rangeChanged', () => setTimeout(onSelect));
  const keys = e => {
    if (e.target.matches('input, textarea')) return;
    if (e.ctrlKey || e.metaKey) {
      const step = { z: e.shiftKey ? 1 : -1, y: 1 }[e.key.toLowerCase()];
      if (step) { e.preventDefault(); travel(step); }
    } else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); wipe(); }
    else if (e.key === 'F2') here()?.edit();
    else if (e.key.length === 1 && !e.altKey && here()) { e.preventDefault(); typed = e.key; try { here().edit(); } finally { typed = null; } }
  };
  host.addEventListener('keydown', keys);

  // A clipboard event can report the last selected cell instead of the picture that has the focus.
  const typing = e => e.target.closest?.('input, textarea') || document.activeElement.closest('.free');
  const copy = e => {
    const grid = table.getRanges()[0]?.getStructuredCells().map(row => row.filter(c => c.getField())).filter(row => row.length);
    if (typing(e) || !grid?.length) return;
    const values = grid.map(row => row.map(c => c.getValue() ?? {}));
    e.clipboardData.setData('text/plain', toTsv(values.map(row => row.map(v => v.text ?? ''))));
    e.clipboardData.setData(CELLS, JSON.stringify(values));
    e.preventDefault();
    if (e.type === 'cut') wipe();
  };
  const paste = async e => {
    if (typing(e) || e.clipboardData.files.length || !here()) return;
    e.preventDefault();
    const own = e.clipboardData.getData(CELLS), grid = own ? JSON.parse(own) : fromTsv(e.clipboardData.getData('text/plain')).map(row => row.map(text => ({ text })));
    const first = here(), rows = () => table.getRows('active'), fields = () => table.getColumns().map(c => c.getField()).filter(Boolean);
    const top = rows().findIndex(r => r.getIndex() === first.getRow().getIndex()), left = fields().indexOf(first.getField());
    loading = true;
    try {
      while (fields().length < left + Math.max(...grid.map(r => r.length))) await addColumn('New column', fields().at(-1));
      for (let id = nextRow(); rows().length < top + grid.length; id++) await table.addRow({ id }, false);
      const to = fields(), into = rows();
      grid.forEach((row, y) => row.forEach((value, x) => { const cell = into[top + y].getCell(to[left + x]); cell.setValue(own ? value : { ...cell.getValue(), ...value }); }));
      into.slice(top, top + grid.length).forEach(r => r.normalizeHeight());
    } finally { loading = false; }
    record();
  };
  const menu = e => {
    if (e.target.closest('input, textarea') && !e.target.closest('.tabulator-col')) return;
    e.preventDefault();
    const cell = cellOf(e.target);
    if (cell && !cells().some(c => c.getElement() === cell.getElement())) select(cell);
    const head = e.target.closest('.tabulator-col'), column = head && table.getColumns().find(c => c.getElement() === head && c.getField());
    onMenu(e, !cell && !column && !e.target.closest('.tabulator-row') ? 'empty' : null, column && { field: column.getField(), title: column.getDefinition().title });
  };
  host.addEventListener('pointerdown', e => { if (!cellOf(e.target) && !e.target.closest('.tabulator-col, .tabulator-row, .free')) { table.getRanges().forEach(r => r.remove()); onSelect(); } });
  host.addEventListener('copy', copy); host.addEventListener('cut', copy); host.addEventListener('paste', paste); host.addEventListener('contextmenu', menu);
  loading = false;

  const keyOf = c => JSON.stringify({ row: c.getRow().getIndex(), field: c.getField() });
  const nextRow = () => 1 + Math.max(0, ...past.flatMap(p => JSON.parse(p).rows).map(r => r.id));
  return {
    emptyMenu: [['Add row', 'addRow'], ['Add column', 'addColumn']],
    menu: [['Add row', 'addRow'], ['Add column', 'addColumn'], ['Delete row', 'removeRows'], ['Delete column', 'removeColumns']],
    content: state,
    items: () => cells().map(c => ({ key: keyOf(c), links: [], text: '', ...c.getValue() })),
    patch,
    async addBeside(pairs, language) {
      loading = true;
      try {
        for (const [key, text] of pairs) {
          const { row, field } = JSON.parse(key), from = cellAt(key).getColumn();
          const title = `${from.getDefinition().title} (${language})`;
          const target = table.getColumns().find(c => c.getDefinition().title === title)?.getField() ?? await addColumn(title, field);
          const cell = table.getRow(row).getCell(target), old = cell.getValue()?.text;
          // Never write over something already there.
          cell.setValue({ ...cell.getValue(), text: !old || old === text ? text : old.split('\n').includes(text) ? old : `${old}\n${text}` });
        }
      } finally { loading = false; }
      record();
    },
    pick(el) {
      const cell = cellOf(el);
      select(cell);
      return Boolean(cell);
    },
    addFree: pictures.add,
    linkAt: el => cellOf(el)?.getValue()?.links?.at(-1)?.url,
    focus: () => host.querySelector('.tabulator-tableholder')?.focus(),
    finishTyping: () => { if (host.contains(document.activeElement)) document.activeElement.blur(); record(); },
    undo: () => travel(-1), redo: () => travel(1),
    destroy() { watch.disconnect(); table.destroy(); },
    actions: {
      addRow: async () => { await table.addRow({ id: nextRow() }, false, here()?.getRow()); record(); },
      colour: tone => patch(cells().map(c => [keyOf(c), { tone: tone ?? undefined }])),
      addColumn: async column => {
        const field = await addColumn('New column', column?.field ?? here()?.getField() ?? table.getColumns().at(-1)?.getField());
        record();
        const title = table.getColumn(field).getElement().querySelector('input');
        title?.focus(); title?.select();
      },
      removeRows: async () => { const rows = [...new Set(cells().map(c => c.getRow().getIndex()))]; loading = true; try { await table.deleteRow(rows); } finally { loading = false; } record(); },
      removeColumns: async column => { const fields = column ? [column.field] : [...new Set(cells().map(c => c.getField()))]; loading = true; try { for (const f of fields) await table.deleteColumn(f); } finally { loading = false; } record(); },
    },
  };
}
