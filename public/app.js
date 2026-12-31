import Picker from '/lib/picker.js';
import { newMap, openMap } from '/map.js';
import { newTable, openTable } from '/table.js';
import { newNote, openNote } from '/note.js';
import { writingHelp } from '/writing.js';

const $ = id => document.getElementById(id);
const KINDS = {
  map: { name: 'Map', open: openMap, blank: newMap }, table: { name: 'Table', open: openTable, blank: newTable }, note: { name: 'Note', open: openNote, blank: newNote },
};
const LANGUAGES = { French: 'fr', German: 'de', Latin: 'la', Finnish: 'fi', Russian: 'ru' };

const make = (tag, props = {}, ...children) => { const el = Object.assign(document.createElement(tag), props); el.append(...children); return el; };
async function api(method, path, body, extra = {}) {
  let res;
  const raw = body instanceof Blob;
  try { res = await fetch(path, { method, body: raw ? body : body && JSON.stringify(body), ...extra }); }
  catch { if (extra.signal?.aborted) throw new Error('Stopped.'); throw new Error('The app is not answering. Close this window and open Idea boards again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Something went wrong. Try again.'), { status: res.status });
  return data;
}
function say(text, bad = true) { $('notice').hidden = !text; $('notice').classList.toggle('bad', bad); $('notice').firstElementChild.textContent = text ?? ''; }
$('notice').lastElementChild.onclick = () => say();
// Every button goes through here, so no failure is silent.
const guard = job => async (...args) => { try { await job(...args); } catch (e) { console.error(e); say(e.message); } };

const help = writingHelp({ $, api, make, guard, note: () => editor });

/* ---------- Saving ---------- */
let all = { boards: [], trash: [] }, board = null, editor = null, dirty = false, saving = null, saveFailed = false, timer;
const status = (text, bad = false) => { $('saved').textContent = text; $('saved').classList.toggle('bad', bad); };
const splitTags = text => [...new Set(text.split(',').map(t => t.trim()).filter(Boolean))];

function changed() {
  if (!board) return;
  dirty = true; status('Saving…');
  clearTimeout(timer); timer = setTimeout(() => flush().catch(() => {}), 500);
}
const unsaved = () => ({ version: board.version, title: $('title').value, tags: splitTags($('tags').value), tone: board.tone, content: editor.content() });
function flush() {
  clearTimeout(timer);
  if (saving) return saving;
  // Without this the job below would end before "saving" is set, and nothing would ever be saved again.
  if (!dirty) return Promise.resolve();
  return saving = (async () => {
    try {
      while (dirty) {
        dirty = false;
        const body = unsaved(), of = board;
        Object.assign(of, await api('PUT', `/api/board?id=${of.id}`, body), { title: body.title.trim() || 'Untitled', tags: body.tags });
        const row = all.boards.find(b => b.id === of.id);
        if (row) Object.assign(row, { title: of.title, tags: of.tags, tone: of.tone, updated: of.updated, words: textOf(body.content) });
      }
      status('Saved'); drawList();
      if (saveFailed) { saveFailed = false; say(); }
    } catch (e) {
      dirty = saveFailed = true; status('Not saved', true); say(e.message);
      if (e.status !== 409) timer = setTimeout(() => flush().catch(() => {}), 4000);
      throw e;
    } finally { saving = null; }
  })();
}
// The server makes the same list of words; this only keeps the search box right until the next reload.
const textOf = c => JSON.stringify(c, (key, v) => ['id', 'from', 'to', 'delta1', 'delta2', 'links', 'image', 'pictures', 'field', 'style', 'metadata', 'hyperLink'].includes(key) ? undefined : v);
addEventListener('beforeunload', e => { editor?.finishTyping(); if (dirty || saving) { flush().catch(() => {}); e.preventDefault(); } });
addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); editor?.finishTyping(); flush().catch(() => {}); } });

/* ---------- Opening ---------- */
async function close() {
  editor?.finishTyping();
  if (dirty || saving) await flush();
}
function clear() {
  editor?.destroy(); editor = board = null; dirty = false;
  $('editor').replaceChildren();
}
async function show(next) {
  clear();
  const host = make('div');
  $('editor').append(host);
  $('board-head').hidden = false; $('zoom').hidden = next.type !== 'map';
  $('start').hidden = true;
  $('title').value = next.title; $('tags').value = next.tags.join(', ');
  editor = await KINDS[next.type].open(host, next.content, { onChange: onEdit, onSelect, onMenu, mistakesIn: help.mistakesIn });
  board = next;
  rootText = editor.rootText?.();
  localStorage.last = next.id;
  status('Saved'); resetPart(); onSelect(); drawList();
}
const open = guard(async id => {
  if (board?.id === id) return;
  await close();
  await show(await api('GET', `/api/board?id=${id}`));
  say();
});
function showStart() {
  clear();
  $('start').hidden = false; $('zoom').hidden = $('board-head').hidden = true;
  status(''); delete localStorage.last;
  resetPart(); onSelect(); drawList();
}
const start = guard(async type => {
  await close();
  const title = `New ${type}`;
  const made = await api('POST', '/api/board', { type, title, tags: [], content: KINDS[type].blank(title) });
  all.boards.push({ ...made, words: '' });
  await show(made);
  $('title').focus(); $('title').select();
});
for (const b of document.querySelectorAll('[data-new]')) b.onclick = () => start(b.dataset.new);

// A map's title and its centre stay the same until one of them is changed on purpose to something else.
let rootText;
function onEdit() {
  const root = editor?.rootText?.();
  if (root !== undefined && root !== rootText) { if ($('title').value === rootText) $('title').value = root; rootText = root; }
  changed();
}
$('title').oninput = changed;
$('title').onchange = guard(() => {
  const title = $('title').value.trim();
  if (title && rootText !== undefined && board.title === rootText && title !== rootText) { rootText = title; editor.renameRoot(title); }
});
$('title').onfocus = () => { board.title = $('title').value; };
$('title').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); editor.focus(); } };
$('tags').oninput = changed;

const bin = guard(async ({ id, title }) => {
  if (board?.id === id) await close();
  await api('POST', `/api/trash?id=${id}`);
  if (board?.id === id) showStart();
  await reload();
  say(`"${title}" is in the trash, at the bottom of the list. You can restore it there.`, false);
});
$('bin').onclick = () => bin({ id: board.id, title: $('title').value });

// Change the title or colour of any idea in the list, open or not.
const adjust = guard(async (id, change) => {
  if (board?.id === id) {
    if (change.title) { board.title = $('title').value; $('title').value = change.title; await $('title').onchange(); }
    if ('tone' in change) board.tone = change.tone;
    return changed();
  }
  const b = await api('GET', `/api/board?id=${id}`);
  if (change.title && b.type === 'map' && b.content.nodeData.topic === b.title) b.content.nodeData.topic = change.title;
  await api('PUT', `/api/board?id=${id}`, { ...b, ...change });
  await reload();
});
function rename(b) {
  const box = make('input', { value: b.title, maxLength: 200, ariaLabel: 'New name' }), old = document.querySelector(`#boards [data-key="${b.id}"]`);
  let done = false;
  const finish = keep => { if (done) return; done = true; const title = box.value.trim(); box.remove(); if (keep && title && title !== b.title) { b.title = title; adjust(b.id, { title }); } drawList(); };
  box.onblur = () => finish(true);
  box.onkeydown = e => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
  old.replaceWith(box); box.focus(); box.select();
}
const restore = guard(async id => { await api('POST', `/api/restore?id=${id}`); await reload(); await open(id); });

/* ---------- The list ---------- */
const picked = new Set();
async function reload() {
  all = await api('GET', '/api/boards');
  if (all.unreadable.length) say(`Could not read ${all.unreadable.join(', ')} in the data folder. Your other ideas are fine.`);
  drawList();
}
const day = iso => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const SORTS = {
  updated: (a, b) => b.updated.localeCompare(a.updated), created: (a, b) => b.created.localeCompare(a.created),
  title: (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }),
  tag: (a, b) => !a.tags.length - !b.tags.length || (a.tags[0] ?? '').localeCompare(b.tags[0] ?? '') || SORTS.title(a, b),
};
function drawList() {
  if ($('boards').querySelector('input')) return; // a name is being typed there
  const tags = [...new Set(all.boards.flatMap(b => b.tags))].sort((a, b) => a.localeCompare(b));
  for (const t of picked) if (!tags.includes(t)) picked.delete(t);
  const held = document.activeElement?.closest('#tag-list button, #boards button')?.dataset.key;
  $('known-tags').replaceChildren(...tags.map(value => make('option', { value })));
  $('tag-list').replaceChildren(...tags.map(t => {
    const b = make('button', { textContent: t, onclick() { picked.has(t) ? picked.delete(t) : picked.add(t); drawList(); } });
    b.dataset.key = `tag ${t}`; b.setAttribute('aria-pressed', picked.has(t));
    return b;
  }));
  const wanted = $('filter').value.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = all.boards.filter(b => {
    const text = `${b.title} ${b.tags.join(' ')} ${b.words}`.toLowerCase();
    return wanted.every(w => text.includes(w)) && [...picked].every(t => b.tags.includes(t));
  }).sort(SORTS[$('sort').value]);
  $('boards').replaceChildren(...shown.map(b => {
    const button = make('button', { onclick: () => open(b.id) }, make('b', { textContent: b.title }), make('span', { textContent: [KINDS[b.type].name, day($('sort').value === 'created' ? b.created : b.updated), ...b.tags].join(', ') }));
    button.dataset.key = b.id;
    if (b.tone) button.dataset.tone = b.tone;
    button.oncontextmenu = e => { e.preventDefault(); openMenu(e, b.title, ...[['Rename', () => rename(b)], ['Colour', at => pickColour(at, tone => { b.tone = tone; adjust(b.id, { tone }); drawList(); })], ['Changes by date', () => showChanges(b.id)], ['Move to trash', () => bin(b)]]); };
    if (b.id === board?.id) button.setAttribute('aria-current', 'true');
    return make('li', {}, button);
  }));
  $('none').hidden = shown.length > 0;
  $('none').textContent = all.boards.length ? 'Nothing matches. Try fewer words or tags.' : 'Your maps, tables and notes will be listed here.';
  $('trash').hidden = !all.trash.length;
  $('trash').firstElementChild.textContent = `Trash (${all.trash.length})`;
  $('trash').lastElementChild.replaceChildren(...all.trash.map(b => make('li', {}, make('span', { textContent: b.title }), make('button', { className: 'quiet', textContent: 'Restore', onclick: () => restore(b.id) }))));
  if (held) document.querySelector(`[data-key="${CSS.escape(held)}"]`)?.focus();
}
$('filter').oninput = drawList;
$('sort').value = localStorage.sort ?? 'updated';
$('sort').onchange = () => { localStorage.sort = $('sort').value; drawList(); };

/* ---------- Right-click menus, icons, colours, pictures ---------- */
for (const b of document.querySelectorAll('[data-do]')) b.onclick = () => { editor.actions[b.dataset.do](); editor.focus(); };
const chosen = what => { const items = editor.items(); if (!items.length) throw new Error(`Select a ${board.type === 'map' ? 'branch' : 'cell'} first, then ${what}.`); return items; };

// Open a floating box at the pointer, kept inside the window.
function openAt(box, { clientX, clientY }) {
  box.style.left = box.style.top = '0'; box.showPopover();
  const { width, height } = box.getBoundingClientRect();
  box.style.left = `${Math.max(4, Math.min(clientX, innerWidth - width - 8))}px`; box.style.top = `${Math.max(4, Math.min(clientY, innerHeight - height - 8))}px`;
}
// A plain string among the items is a heading.
function openMenu(e, ...items) {
  const { clientX, clientY } = e;
  $('menu').replaceChildren(...items.map(item => {
    if (typeof item === 'string') return make('p', { textContent: item });
    const [name, job] = item;
    const b = make('button', { textContent: name, onclick: guard(() => { $('menu').hidePopover(); return job({ clientX, clientY }); }) });
    b.setAttribute('role', 'menuitem');
    return b;
  }));
  openAt($('menu'), e); $('menu').querySelector('button').focus();
}
$('menu').onkeydown = e => {
  const all = [...$('menu').querySelectorAll('button')], step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (step) { e.preventDefault(); all.at((all.indexOf(document.activeElement) + step) % all.length).focus(); }
};

const looks = {
  icon: at => { chosen('pick an icon'); openAt($('icon-box'), at); },
  picture: () => { chosen('add a picture'); spot = null; $('file').click(); },
  colour: at => { chosen('pick a colour'); pickColour(at, tone => { editor.actions.colour(tone); editor.focus(); }); },
  link: at => { chosen('add a link'); $('link').value = ''; $('link-problem').textContent = 'For example www.example.com'; $('link-problem').className = 'soft'; openAt($('link-box'), at); $('link').focus(); },
};
function onMenu(e, what, extra) {
  if (what === 'word' || what === 'mistake') return help[what](e, extra);
  if (what === 'free') return openMenu(e, 'Picture', ['Remove picture', extra]);
  if (what === 'string') return openMenu(e, 'String', ...extra);
  if (what === 'pickColour') return pickColour(e, extra);
  if (what === 'empty') return openMenu(e, 'Empty space', ...editor.emptyMenu.map(([name, act]) => [name, at => editor.actions[act](at)]), ['Picture here', at => { spot = at; $('file').click(); }]);
  if (looks[what]) return guard(looks[what])(e);
  const column = extra;
  const items = editor.items(), text = items.length > 1 ? `${items.length} parts selected` : short(items[0]?.text ?? '').slice(0, 40) || 'Empty cell';
  const own = editor.menu.filter(([, act]) => items.length || !/^remove/.test(act)).map(([name, act]) => [name, async () => { await editor.actions[act](); if (act !== 'addColumn') editor.focus(); }]);
  if (column) return openMenu(e, column.title, ['Add column', () => editor.actions.addColumn(column)], ['Delete column', () => editor.actions.removeColumns(column)]);
  openMenu(e, items.length ? text : 'Table', ...[...items.length ? [['Icon', looks.icon], ['Picture', looks.picture], ['Colour', looks.colour], ['Web link', looks.link]] : [], ...own]);
}

const picker = new Picker({ dataSource: '/lib/emoji.json', locale: 'en' });
$('icon-box').append(picker);
picker.addEventListener('emoji-click', guard(({ detail }) => {
  $('icon-box').hidePopover();
  editor.patch(chosen('pick an icon').map(i => [i.key, { icon: detail.unicode }]));
  editor.focus();
}));

// Only web pages: an address like javascript: could run code inside the app.
function webAddress(text) {
  text = text.trim();
  try {
    const url = new URL(/^[a-z][\w+.-]*:(?!\d)/i.test(text) ? text : `https://${text}`);
    if (/^https?:$/.test(url.protocol) && /\.|^localhost$/.test(url.hostname)) return url.href;
  } catch { /* said below */ }
  throw new Error('Not a web address. Try one like www.example.com');
}
$('link-box').onsubmit = e => {
  e.preventDefault();
  try {
    const url = webAddress($('link').value), title = url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
    editor.patch(chosen('add a link').map(i => [i.key, { links: [...i.links.filter(l => l.url !== url), { title, url }] }]));
    $('link-box').hidePopover(); editor.focus();
  } catch (err) { $('link-problem').textContent = err.message; $('link-problem').className = 'bad-text'; }
};
// Ctrl + click opens the newest link of a branch or cell. Without a link it still selects several branches.
const linkUnder = e => e.button === 0 && (e.ctrlKey || e.metaKey) && !e.target.closest('input, textarea, #input-box') && editor?.linkAt?.(e.target);
for (const type of ['pointerdown', 'mousedown', 'pointerup', 'click']) $('editor').addEventListener(type, e => {
  const url = linkUnder(e);
  if (!url) return;
  e.stopPropagation();
  if (type === 'click') { e.preventDefault(); if (/^https?:/.test(url)) window.open(url, '_blank', 'noopener,noreferrer'); }
}, true);

function pickColour(at, use) {
  $('colour-box').replaceChildren(...['red', 'ochre', 'green', 'teal', 'blue', 'plum', undefined].map(tone => {
    const b = make('button', { textContent: tone ? '' : 'None', ariaLabel: tone ?? 'No colour', onclick: guard(() => { $('colour-box').hidePopover(); use(tone); }) });
    if (tone) b.style.background = `var(--${tone})`;
    return b;
  }));
  openAt($('colour-box'), at);
}

// Undo also works while the focus is on a button or the list.
document.addEventListener('keydown', e => {
  // defaultPrevented: the map or table already handled it, and may have redrawn what had the focus.
  if (!editor || e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.target.closest('#editor, input, textarea, dialog')) return;
  const job = { z: e.shiftKey ? 'redo' : 'undo', y: 'redo' }[e.key.toLowerCase()];
  if (job) { e.preventDefault(); editor[job](); }
});

/* ---------- Changes by date, help ---------- */
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
for (const d of document.querySelectorAll('dialog')) d.onclick = e => { if (e.target === d) d.close(); };
$('ask').onclick = () => $('help').showModal();
$('see-changes').onclick = () => showChanges(board.id);

const showChanges = guard(async id => {
  if (board?.id === id) await close();
  const { title, versions } = await api('GET', `/api/changes?id=${id}`);
  $('changes-title').textContent = `Changes to "${title}"`;
  const line = (name, texts) => texts.length ? [make('dt', { textContent: name }), make('dd', {}, ...texts.slice(0, 12).map(t => make('span', { textContent: t })), ...texts.length > 12 ? [make('span', { className: 'soft', textContent: `and ${texts.length - 12} more` })] : [])] : [];
  let date;
  $('versions').replaceChildren(...versions.flatMap(v => {
    const at = new Date(v.at), today = at.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), heading = today === date ? [] : [make('h3', { textContent: date = today })];
    const lines = [...line(v.first ? 'Started with' : 'Added', v.added), ...line('Removed', v.removed), ...line('Changed', v.changed.map(([a, b]) => `${a} → ${b}`)), ...line('Moved or restyled', v.restyled)];
    return [...heading, make('article', {}, make('time', { textContent: at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) }),
      lines.length ? make('dl', {}, ...lines) : make('p', { className: 'soft', textContent: 'Only the order or layout changed.' }),
      v.current ? make('span', { className: 'soft', textContent: 'Now' }) : make('button', { textContent: 'Go back to this', onclick: () => goBack(id, v.at) }))];
  }));
  if (!$('changes').open) $('changes').showModal();
  $('changes').scrollTop = 0;
});
const goBack = guard(async (id, at) => {
  const old = await api('POST', `/api/go-back?id=${id}&at=${at}`);
  $('changes').close();
  await reload(); await show(old);
  say('This is the earlier version. The one you had is still listed under Changes.', false);
});

// Where the next chosen file goes: a place in the empty space, or null for the selected part.
let spot = null;
const middle = () => { const r = $('editor').getBoundingClientRect(); return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; };
const addPicture = guard(async (file, free = null) => {
  if (board.type === 'note') throw new Error('Pictures go in maps and tables. A note holds only text.');
  const items = editor.items(), at = board;
  if (!free && !items.length) free = middle();
  const { width, height } = await createImageBitmap(file).catch(() => { throw new Error('That file is not a picture this app can show.'); });
  const { url } = await api('POST', '/api/picture', file, { headers: { 'Content-Type': file.type } });
  if (board !== at) return;
  if (free) return editor.addFree({ url, width, height }, free.clientX, free.clientY);
  editor.patch(items.map(i => [i.key, { image: { url, width, height } }]));
});
$('file').onchange = () => { const [file] = $('file').files; $('file').value = ''; if (file) addPicture(file, spot); };
const imageIn = transfer => [...transfer?.files ?? []].find(f => f.type.startsWith('image/'));
document.addEventListener('paste', e => { const file = board && imageIn(e.clipboardData); if (file) { e.preventDefault(); addPicture(file); } });
// Without this a picture dropped a little off target would replace the whole page.
for (const name of ['dragover', 'drop']) addEventListener(name, e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
$('editor').addEventListener('dragover', () => $('editor').classList.add('dropping'));
for (const name of ['dragleave', 'drop']) $('editor').addEventListener(name, () => $('editor').classList.remove('dropping'));
$('editor').addEventListener('drop', e => {
  const file = board && imageIn(e.dataTransfer);
  if (!file) return;
  addPicture(file, board.type !== 'note' && !editor.pick(document.elementFromPoint(e.clientX, e.clientY)) ? { clientX: e.clientX, clientY: e.clientY } : null);
});

/* ---------- The selected part ---------- */
let shownQuery = '', translating = 0, searching = 0;
const short = text => text.replace(/\s+/g, ' ').trim();
function resetPart() { help.reset(); translating++; searching++; $('translation').replaceChildren(); $('found').replaceChildren(); $('query').value = shownQuery = ''; $('part-text').value = ''; }
function onSelect() {
  const items = editor?.items() ?? [], text = items.map(i => i.text).filter(Boolean).join('\n');
  $('part').hidden = !items.length; $('writing').hidden = board?.type !== 'note';
  if (!items.length) return;
  $('part-label').textContent = items.length > 1 ? `${items.length} parts selected` : board?.type === 'note' ? 'Selected text' : board?.type === 'map' ? 'Selected branch' : 'Selected cell';
  if ($('part-text').value !== text) {
    $('part-text').value = text;
    // Keep words the person typed into the search box themselves.
    if ($('query').value === shownQuery) {
      const title = $('title').value, part = short(items[0].text.trim().split('\n')[0]).slice(0, 120);
      $('query').value = shownQuery = !part || part.toLowerCase().includes(title.toLowerCase()) || /^New (map|table|note)$/.test(title) ? part || title : `${title} ${part}`;
    }
  }
  $('drop-icon').hidden = !items.some(i => i.icon); $('drop-picture').hidden = !items.some(i => i.image);
  const [first] = items;
  $('links').replaceChildren(...first.links.map(link => make('li', {}, make('a', { href: link.url, target: '_blank', rel: 'noreferrer', textContent: link.title }),
    make('button', { className: 'quiet', textContent: 'Remove', ariaLabel: `Remove link: ${link.title}`, onclick: guard(() => editor.patch([[first.key, { links: first.links.filter(l => l.url !== link.url) }]])) }))));
}
$('drop-icon').onclick = guard(() => editor.patch(editor.items().map(i => [i.key, { icon: null }])));
$('drop-picture').onclick = guard(() => editor.patch(editor.items().map(i => [i.key, { image: null }])));

const problem = e => make('p', { className: 'bad-text', textContent: e.message });
const translateTo = async language => {
  const mine = ++translating, box = $('part-text');
  const items = editor.items().filter(i => i.text?.trim());
  if (!items.length) return $('translation').replaceChildren(problem({ message: 'There is no text to translate here.' }));
  const [from, to] = items.length === 1 && box.selectionStart < box.selectionEnd ? [box.selectionStart, box.selectionEnd] : [0, Infinity];
  const texts = items.length === 1 ? [items[0].text.slice(from, to)] : items.map(i => i.text);
  $('translation').replaceChildren(make('p', { className: 'soft', textContent: 'Translating…' }));
  try {
    const { translations, by, why } = await api('POST', '/api/translate', { texts, to: language, topic: $('title').value });
    if (mine !== translating) return;
    const still = () => { const now = new Map(editor.items().map(i => [i.key, i.text])); if (items.some(i => now.has(i.key) && now.get(i.key) !== i.text)) throw new Error('The text changed since it was translated. Translate it again.'); };
    const use = job => guard(async () => { still(); await job(); $('translation').replaceChildren(); });
    const copy = make('button', { textContent: 'Copy', onclick: guard(async () => { await navigator.clipboard.writeText(translations.join('\n')); copy.textContent = 'Copied'; }) });
    $('translation').replaceChildren(
      make('blockquote', { lang: LANGUAGES[language], textContent: translations.join('\n') }),
      make('div', {}, copy,
        make('button', { textContent: 'Replace original', onclick: use(() => editor.patch(items.map((i, n) => [i.key, { text: items.length === 1 ? i.text.slice(0, from) + translations[0] + i.text.slice(to) : translations[n] }]))) }),
        make('button', { textContent: board.type === 'table' ? `Add in a ${language} column` : 'Add below original', onclick: use(() => editor.addBeside(items.map((i, n) => [i.key, translations[n]]), language)) })));
    if (by === 'MyMemory') $('translation').append(make('p', { className: 'soft', textContent: `Translated by the backup, MyMemory. ${why}` }));
    if (language === 'Latin') $('translation').append(make('p', { className: 'soft', textContent: 'Latin is the least reliable of the five. Check it before you rely on it.' }));
  } catch (e) { if (mine === translating) $('translation').replaceChildren(problem(e)); }
};
$('languages').append(...Object.keys(LANGUAGES).map(l => make('button', { textContent: l, onclick: guard(() => translateTo(l)), onmousedown: e => e.preventDefault() })));

$('find').onsubmit = async e => {
  e.preventDefault();
  const mine = ++searching;
  $('found').replaceChildren(make('p', { className: 'soft', textContent: 'Searching…' }));
  try {
    const found = await api('GET', `/api/reading?${new URLSearchParams({ q: $('query').value })}`);
    if (mine !== searching) return;
    $('found').replaceChildren(...[['wikipedia', 'Wikipedia'], ['books', 'Books'], ['articles', 'Research articles']].flatMap(([key, name]) => {
      const { items, error } = found[key];
      if (error) return [make('h3', { textContent: name }), problem({ message: error })];
      if (!items.length) return [make('h3', { textContent: name }), make('p', { textContent: 'Nothing found. Try fewer or simpler words.' })];
      return [make('h3', { textContent: name }), make('ul', {}, ...items.map(result))];
    }));
  } catch (err) { if (mine === searching) $('found').replaceChildren(problem(err)); }
};
function result({ title, url, about, free }) {
  const attach = make('button', { textContent: 'Attach', ariaLabel: `Attach ${title}`, onclick: guard(() => {
    const [part] = chosen('attach the link');
    if (!part.links.some(l => l.url === url)) editor.patch([[part.key, { links: [...part.links, { title, url }] }]]);
    attach.textContent = 'Attached';
  }) });
  return make('li', {}, make('a', { href: url, target: '_blank', rel: 'noreferrer', textContent: title }), attach, make('small', { textContent: [about, free && 'Free to read'].filter(Boolean).join('. ') }));
}

/* ---------- Layout ---------- */
const shade = value => { document.documentElement.style.colorScheme = value; const dark = value === 'dark'; $('shade').textContent = dark ? 'Light' : 'Dark'; picker.className = value; };
shade(localStorage.shade ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
$('shade').onclick = () => { localStorage.shade = $('shade').textContent === 'Dark' ? 'dark' : 'light'; shade(localStorage.shade); };

for (const side of ['list', 'tools']) {
  const button = $(`toggle-${side}`), split = document.querySelector(`.split[data-side=${side}]`), kept = `${side}-width`;
  const hide = off => { $('frame').classList.toggle(`no-${side}`, off); button.setAttribute('aria-expanded', !off); localStorage[`no-${side}`] = off ? 1 : ''; };
  hide(Boolean(localStorage[`no-${side}`]));
  button.onclick = () => hide(!$('frame').classList.contains(`no-${side}`));
  const size = px => { px = Math.round(Math.min(600, Math.max(220, px))); document.documentElement.style.setProperty(`--${side}`, `${px}px`); split.setAttribute('aria-valuenow', px); localStorage[kept] = px; };
  split.setAttribute('aria-valuemin', 220); split.setAttribute('aria-valuemax', 600);
  size(+localStorage[kept] || { list: 270, tools: 340 }[side]);
  split.onpointerdown = e => { e.preventDefault(); split.setPointerCapture(e.pointerId); };
  split.onpointermove = e => { if (split.hasPointerCapture(e.pointerId)) size(side === 'list' ? e.clientX : innerWidth - e.clientX); };
  split.onkeydown = e => { const step = { ArrowLeft: -20, ArrowRight: 20 }[e.key]; if (step) { e.preventDefault(); size($(side).offsetWidth + (side === 'list' ? step : -step)); } };
}

guard(async () => {
  await reload();
  const last = all.boards.find(b => b.id === localStorage.last);
  last ? await open(last.id) : showStart();
})();
