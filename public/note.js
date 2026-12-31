export const newNote = () => ({ text: '', links: [] });

// The text of these nodes, and where each piece of it sits. One div is one line.
function scan(nodes) {
  const spots = [];
  let text = '', filled = false, ended = false;
  const put = (node, add) => { if (ended) text += '\n'; ended = false; filled = true; spots.push({ node, from: text.length }); text += add; };
  const walk = node => {
    if (node.nodeType === 3) return put(node, node.data);
    if (node.nodeName === 'BR') { const last = !node.nextSibling || node.nextSibling.nodeName === 'DIV'; return put(node, last ? '' : '\n'); }
    if (ended || filled) text += '\n';
    ended = filled = false;
    node.firstChild ? node.childNodes.forEach(walk) : put(node, '');
    ended = true; filled = false;
  };
  nodes.forEach(walk);
  return { text, spots };
}
const size = node => node.nodeType === 3 ? node.data.length : 0;
function placeOf({ spots }, node, offset) {
  if (node.nodeType === 3) return (spots.find(s => s.node === node)?.from ?? 0) + offset;
  const next = node.childNodes[offset], spot = next && spots.find(s => next.contains(s.node));
  if (spot) return spot.from;
  const last = spots.findLast(s => node.contains(s.node));
  return last ? last.from + size(last.node) : 0;
}
function pointAt({ spots }, place) {
  const { node, from } = spots.findLast(s => s.from <= place);
  return node.nodeName === 'BR' ? [node.parentNode, [...node.parentNode.childNodes].indexOf(node)] : [node, Math.min(place - from, size(node))];
}

export function openNote(host, content, { onChange, onSelect, onMenu, mistakesIn }) {
  host.className = 'note-host';
  let links = content.links ?? [], held = null, marks = [], round = 0, press = 0, selectTimer, checkTimer;
  const box = document.createElement('div');
  box.className = 'note'; box.contentEditable = 'plaintext-only'; box.spellcheck = false;
  box.dataset.empty = 'Write your idea here';
  for (const [name, value] of Object.entries({ role: 'textbox', 'aria-multiline': true, 'aria-label': 'Note' })) box.setAttribute(name, value);
  box.append(...content.text.split('\n').map(line => { const div = document.createElement('div'); div.append(line || document.createElement('br')); return div; }));
  host.append(box);

  const all = () => scan([...box.childNodes]);
  const span = (where, from, to) => { const range = new Range(); range.setStart(...pointAt(where, from)); range.setEnd(...pointAt(where, to)); return range; };
  // The last selection made in the note; it stays when a button or a box in the side panel takes the focus.
  const chosen = where => held && box.contains(held.startContainer) ? [placeOf(where, held.startContainer, held.startOffset), placeOf(where, held.endContainer, held.endOffset)] : [where.text.length, where.text.length];
  const select = (from, to) => { box.focus(); const { startContainer, startOffset, endContainer, endOffset } = held = span(all(), from, to); getSelection().setBaseAndExtent(startContainer, startOffset, endContainer, endOffset); };
  // These commands are the only way to change the note and keep Ctrl+Z working.
  function insert(text) {
    if (text.length < 10_000) return document.execCommand(text ? 'insertText' : 'delete', false, text);
    // insertText needs seven seconds for a few chapters, insertHTML a tenth of one.
    const safe = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
    box.contentEditable = 'true';
    document.execCommand('insertHTML', false, safe.split('\n').map(line => `<div>${line || '<br>'}</div>`).join(''));
    box.contentEditable = 'plaintext-only';
  }
  const write = (from, to, text) => { select(from, to); insert(text); };
  // Where this text is now, in case something was typed before it since.
  function find(from, old) {
    const { text } = all(), first = text.indexOf(old);
    if (text.startsWith(old, from)) return from;
    if (first < 0 || text.indexOf(old, first + 1) >= 0) throw new Error('The text changed in the meantime. Select it again.');
    return first;
  }

  const blank = () => box.classList.toggle('blank', !box.textContent && box.childNodes.length < 2);
  const later = () => { clearTimeout(selectTimer); selectTimer = setTimeout(onSelect, 150); };
  const recheck = (wait = 500) => { clearTimeout(checkTimer); checkTimer = setTimeout(underline, wait); };
  function selected() {
    const now = getSelection();
    if (!now.rangeCount || !box.contains(now.anchorNode) || !box.contains(now.focusNode)) return;
    held = now.getRangeAt(0).cloneRange(); later();
  }
  document.addEventListener('selectionchange', selected);
  box.addEventListener('input', () => { press++; blank(); onChange(); later(); recheck(); });
  // One line of pasted text is one line here, wherever it was copied from.
  box.addEventListener('paste', e => {
    const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    if (!text) return;
    e.preventDefault(); insert(text);
  });
  host.addEventListener('scroll', () => recheck(150));
  const resized = new ResizeObserver(() => recheck(150)); resized.observe(host);

  /* ---------- Underlined mistakes: only for the lines on the screen, so a novel stays fast ---------- */
  function onScreen() {
    const { top, bottom } = host.getBoundingClientRect(), lines = box.children;
    let low = 0, high = lines.length;
    while (low < high) { const mid = low + high >> 1; lines[mid].getBoundingClientRect().bottom < top ? low = mid + 1 : high = mid; }
    const shown = [];
    for (let i = low; i < lines.length && lines[i].getBoundingClientRect().top < bottom; i++) shown.push(lines[i]);
    return shown;
  }
  async function underline() {
    const mine = ++round, found = await Promise.all(onScreen().map(async line => { const { text } = scan([line]); return [line, text, await mistakesIn(text)]; }));
    if (mine !== round) return;
    const now = getSelection(), caret = now.isCollapsed && document.activeElement === box ? now.focusNode : null;
    marks = found.flatMap(([line, text, mistakes]) => { const where = scan([line]); return where.text === text ? mistakes.map(m => ({ ...m, range: span(where, m.from, m.to) })) : []; })
      // Leave a word alone while it is still being typed.
      .filter(({ range, spelling }) => !(spelling && caret && range.endContainer === caret && range.endOffset === now.focusOffset));
    for (const [name, spelling] of [['spelling', true], ['grammar', false]]) CSS.highlights.set(name, new Highlight(...marks.filter(m => m.spelling === spelling).map(m => m.range)));
  }

  /* ---------- Clicking a word ---------- */
  function wordAt(where, place) {
    const start = where.text.lastIndexOf('\n', place - 1) + 1, end = where.text.indexOf('\n', place), line = where.text.slice(start, end < 0 ? undefined : end), at = place - start;
    const hit = [...line.matchAll(/\p{L}[\p{L}\p{M}]*(?:['’]\p{L}+)*/gu)].find(m => m.index <= at && at <= m.index + m[0].length);
    if (!hit) return null;
    const word = hit[0].replace(/['’]s$/, ''), { segment, index } = new Intl.Segmenter('en', { granularity: 'sentence' }).segment(line).containing(hit.index), from = hit.index - index;
    return { from: start + hit.index, word, before: segment.slice(0, from).slice(-600), after: segment.slice(from + word.length).slice(0, 600) };
  }
  // Tells the app what is under the caret: an underlined mistake, or else a word.
  function ask(node, offset, point, byKey) {
    const mark = marks.find(m => m.range.startContainer.isConnected && m.range.isPointInRange(node, offset)), where = all();
    const inside = range => !point || [...range.getClientRects()].some(r => point.x >= r.left - 1 && point.x <= r.right + 1 && point.y >= r.top && point.y <= r.bottom);
    const mine = ++press, still = () => mine === press && box.isConnected;
    if (mark && inside(mark.range)) return onMenu(mark.range.getBoundingClientRect(), 'mistake', { ...mark, from: placeOf(where, mark.range.startContainer, mark.range.startOffset), old: mark.range.toString(), still, byKey });
    const word = wordAt(where, placeOf(where, node, offset));
    if (!word) return;
    const range = span(where, word.from, word.from + word.word.length);
    if (inside(range)) onMenu(range.getBoundingClientRect(), 'word', { ...word, still, byKey });
  }
  box.addEventListener('pointerdown', () => press++);
  box.addEventListener('click', e => {
    const now = getSelection();
    if (e.detail === 1 && now.isCollapsed && now.rangeCount && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) ask(now.focusNode, now.focusOffset, { x: e.clientX, y: e.clientY });
  });
  box.addEventListener('keydown', e => { const now = getSelection(); if (e.ctrlKey && e.key === '.' && now.isCollapsed) { e.preventDefault(); ask(now.focusNode, now.focusOffset, null, true); } });

  blank(); recheck(0);
  return {
    content: () => ({ text: all().text, links }),
    items() { const where = all(), [a, b] = chosen(where), [from, to] = a < b ? [a, b] : [0, where.text.length]; return where.text || links.length ? [{ key: `${from}-${to}`, text: where.text.slice(from, to), links }] : []; },
    patch: ([[key, change]]) => {
      if (change.text !== undefined) write(...key.split('-').map(Number), change.text);
      if (change.links) { links = change.links; onChange(); onSelect(); }
    },
    addBeside: ([[key, text]]) => { const to = +key.split('-')[1]; write(to, to, `\n${text}`); },
    pick: () => false,
    focus() { if (document.activeElement !== box) select(...chosen(all())); },
    finishTyping() {},
    undo() { box.focus(); document.execCommand('undo'); },
    redo() { box.focus(); document.execCommand('redo'); },
    destroy() { document.removeEventListener('selectionchange', selected); resized.disconnect(); clearTimeout(selectTimer); clearTimeout(checkTimer); round++; press++; CSS.highlights.clear(); },
    actions: {},
    // What the writing help uses.
    passage() { const where = all(), [from, to] = chosen(where); return from < to ? { from, to, text: where.text.slice(from, to), before: where.text.slice(Math.max(0, from - 600), from), after: where.text.slice(to, to + 600) } : null; },
    replace(from, old, text) { const at = find(from, old); write(at, at + old.length, text); },
    show(from, old) { const at = find(from, old); select(at, at + old.length); held.startContainer.parentElement.scrollIntoView({ block: 'center' }); },
    recheck,
  };
}
