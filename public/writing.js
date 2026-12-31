// Writing help for notes: synonyms, mistakes and styles. The server side is ../writing.js; nothing here goes online.
const wordsIn = text => text.match(/\p{L}[\p{L}\p{M}'’]*/gu) ?? [];

// Kinds of advice that are about taste, or are wrong too often in stories: long sentences, dashes, dots
const TASTE = new Set(['Readability', 'Formatting', 'Style', 'Punctuation', 'Enhancement']);
const SPELLING = new Set(['Spelling', 'Typo']);
export const nameOf = (line, { from, to, kind }) => `${kind}: ${line.slice(Math.max(0, from - 15), to + 15)}`;
export function worthShowing(line, found, { dictionary, ignored }) {
  const own = new Set(dictionary.map(w => w.toLowerCase())), skip = new Set(ignored);
  const kept = found.map(m => ({ ...m, spelling: SPELLING.has(m.kind) })).filter(m => {
    const old = line.slice(m.from, m.to);
    // A small letter is right after "Oh!" or three dots, and wrong after a full stop.
    const small = m.kind === 'Capitalization' && old !== 'i' && !/(?:^|[^.]\.)["”’]?\s*$/.test(line.slice(0, m.from));
    return !TASTE.has(m.kind) && !small && !skip.has(nameOf(line, m)) && !(m.spelling && (/^\p{Lu}\.?$/u.test(old) || own.has(old.toLowerCase().replace(/['’]s?$/, ''))));
  });
  // When half of the words are unknown, the line is in another language.
  const unknown = kept.filter(m => m.spelling).length;
  return unknown > 2 && unknown > wordsIn(line).length / 2 ? [] : kept;
}

// Put a synonym in the place of a word: same capital, and "a" or "an" to match.
export function fitWord(word, fresh, before) {
  if (/^\p{Lu}/u.test(word)) fresh = word.length > 1 && word === word.toUpperCase() ? fresh.toUpperCase() : fresh[0].toUpperCase() + fresh.slice(1);
  const article = before.match(/(?<!\p{L})(an?)(\s+)$/iu);
  if (!article) return { back: '', text: fresh };
  const vowel = /^(?:[aeiou]|hour|hono|honest|heir)/i.test(fresh) && !/^(?:uni(?!n|m)|us[eu]|eu|one|once|ut[ei]|ubiq)/i.test(fresh);
  const right = article[1][0] + (vowel ? article[1] === 'AN' ? 'N' : 'n' : '');
  return right === article[1] ? { back: '', text: fresh } : { back: article[0], text: right + article[2] + fresh };
}

// The words of a version, each with whether it is new compared with the original.
export function changes(old, fresh) {
  const a = old.match(/\S+/g) ?? [], b = fresh.match(/\S+|\s+/g) ?? [], words = b.filter(w => /\S/.test(w));
  const same = Array.from({ length: a.length + 1 }, () => new Uint16Array(words.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = words.length - 1; j >= 0; j--) same[i][j] = a[i] === words[j] ? same[i + 1][j + 1] + 1 : Math.max(same[i + 1][j], same[i][j + 1]);
  const isNew = []; let i = 0;
  for (let j = 0; j < words.length; j++) { while (i < a.length && a[i] !== words[j] && same[i + 1][j] >= same[i][j + 1]) i++; isNew.push(!(i < a.length && a[i] === words[j] && ++i)); }
  const parts = []; let n = 0;
  for (const piece of b) { const fresh = /\S/.test(piece) ? isNew[n++] : Boolean(parts.at(-1)?.fresh && isNew[n]); parts.at(-1)?.fresh === fresh ? parts.at(-1).text += piece : parts.push({ text: piece, fresh }); }
  return parts;
}

// Cut a long note into parts that the model can check one at a time. Every piece remembers its line and place.
export function chunks(text, most = 2500) {
  const out = []; let now = [], size = 0;
  for (const line of text.split('\n')) {
    let piece = null;
    for (const { segment, index } of new Intl.Segmenter('en', { granularity: 'sentence' }).segment(line)) for (let cut = 0; cut < segment.length; cut += most) {
      const part = segment.slice(cut, cut + most);
      if (size + part.length > most) { if (now.length) out.push(now); now = []; size = 0; piece = null; }
      if (piece) piece.text += part; else now.push(piece = { line, at: index + cut, text: part });
      size += part.length + 1;
    }
  }
  if (now.length) out.push(now);
  return out.filter(c => c.some(p => /\p{L}/u.test(p.text)));
}

// Samples from a book: whole paragraphs of 50 to 170 words or so, from different parts of it.
export function samplesFrom(book, count = 3, random = Math.random) {
  const text = book.replace(/\r\n?/g, '\n').replace(/^[^]*?\*\*\* ?START OF[^\n]*\*\*\*/, '').replace(/\*\*\* ?END OF[^]*$/, '');
  const paragraphs = (/\n\s*\n/.test(text) ? text.split(/\n\s*\n/) : text.split('\n')).map(p => p.replace(/\s+/g, ' ').trim()).filter(p => /[.!?…]["”’]?$/.test(p));
  const joined = [];
  // Short paragraphs, as in dialogue, go together.
  for (const p of paragraphs) { const last = joined.at(-1); last && last.length < 300 && last.length + p.length < 1000 ? joined[joined.length - 1] = `${last}\n${p}` : joined.push(p); }
  const good = joined.map(p => p.length <= 1000 ? p : p.slice(0, 1000).replace(/(?<=[.!?…]["”’]?)\s[^.!?…]*$/, '')).filter(p => p.length >= 250 && /[.!?…]["”’]?$/.test(p));
  // The first and last twentieth are often a preface or notes.
  const edge = good.length > 60 ? Math.floor(good.length / 20) : 0, body = good.slice(edge, good.length - edge), step = body.length / count;
  return body.length <= count ? body : Array.from({ length: count }, (_, i) => body[Math.floor((i + random()) * step)]);
}

export function writingHelp({ $, api, make, guard, note }) {
  /* ---------- Mistakes ---------- */
  let kept = { dictionary: [], ignored: [], styles: [], ready: [] }, loaded, worker, id = 0;
  const load = () => loaded ??= api('GET', '/api/writing').then(k => { kept = k; drawStyles(); }).catch(e => { loaded = null; throw e; });
  const waiting = new Map(), checked = new Map(), deep = new Map();
  function lint(line) {
    if (checked.has(line)) return checked.get(line);
    if (!worker) {
      worker = new Worker('/checker.js', { type: 'module' });
      worker.onmessage = ({ data }) => { if (data.error) console.error(data.error); waiting.get(data.id)?.(data.found ?? []); waiting.delete(data.id); };
      // Without the checker the note still works, only without underlines.
      worker.onerror = e => { console.error('Grammar checker:', e.message); for (const done of waiting.values()) done([]); waiting.clear(); };
    }
    if (checked.size > 3000) checked.clear();
    const found = new Promise(done => { waiting.set(++id, done); worker.postMessage({ id, text: line }); });
    checked.set(line, found);
    return found;
  }
  async function mistakesIn(line) {
    if (!/\p{L}/u.test(line)) return [];
    const [found] = await Promise.all([lint(line), load().catch(console.error)]), more = deep.get(line) ?? [];
    return worthShowing(line, [...found.filter(f => !more.some(m => m.from < f.to && f.from < m.to)), ...more], kept).map(m => ({ ...m, line, at: m.from }));
  }
  const keep = async (list, value) => { await api('POST', '/api/writing', { list, value }); kept[list].push(value); note().recheck(0); };

  /* ---------- The box under a word ---------- */
  const box = $('word-box');
  function place(rect) {
    if (!box.matches(':popover-open')) box.showPopover();
    const { width, height } = box.getBoundingClientRect(), under = rect.bottom + 6;
    box.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - width - 8))}px`;
    box.style.top = `${under + height < innerHeight - 8 ? under : Math.max(8, rect.top - height - 6)}px`;
  }
  const hide = () => { if (box.matches(':popover-open')) box.hidePopover(); };
  $('editor').addEventListener('input', hide); $('editor').addEventListener('scroll', hide, true);
  const shut = job => guard(async () => { box.hidePopover(); await job(); });
  const first = byKey => { if (byKey) box.querySelector('button:not(:disabled)')?.focus(); };
  box.onkeydown = e => { const list = [...box.querySelectorAll('button:not(:disabled)')], step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (step && list.length) { e.preventDefault(); list.at((list.indexOf(document.activeElement) + step) % list.length).focus(); } };

  function mistake(rect, m) {
    box.replaceChildren(make('p', { textContent: m.message }),
      make('div', { className: 'words' }, ...m.fixes.map(fix => make('button', { textContent: fix || `Remove "${m.old}"`, onclick: shut(() => note().replace(m.from, m.old, fix)) }))),
      make('div', { className: 'also' }, make('button', { className: 'quiet', textContent: 'Ignore', onclick: shut(() => keep('ignored', nameOf(m.line, { ...m, from: m.at }))) }),
        ...m.spelling ? [make('button', { className: 'quiet', textContent: 'Add to dictionary', onclick: shut(() => keep('dictionary', m.old.replace(/['’]s?$/, ''))) })] : []));
    place(rect); first(m.byKey);
  }

  async function word(rect, w) {
    const { groups, known } = await api('POST', '/api/synonyms', { before: w.before, word: w.word, after: w.after });
    if (!w.still() || !known && !w.byKey) return;
    if (!known) { box.replaceChildren(make('p', { textContent: `No synonyms for "${w.word}".` })); return place(rect); }
    const used = new Set([w.word.toLowerCase()]), dictionary = [...new Set(groups.flatMap(g => g.words))];
    const button = fresh => { used.add(fresh.toLowerCase()); return make('button', { textContent: fresh, onclick: shut(() => { const { back, text } = fitWord(w.word, fresh, w.before); note().replace(w.from - back.length, back + w.word, text); }) }); };
    const top = make('div', { className: 'words three' }, ...[1, 2, 3].map(() => make('button', { disabled: true, textContent: '…', ariaLabel: 'Looking for a word' }))), rest = make('div', { hidden: true }), about = make('p', { className: 'soft', hidden: true });
    const more = make('button', { className: 'quiet', textContent: 'More', onclick: guard(expand) });
    box.replaceChildren(top, about, rest, make('div', { className: 'also' }, more));
    place(rect);
    let shown = false, why = null;
    const fill = words => { if (shown || !w.still()) return; shown = true; top.replaceChildren(...words.slice(0, 3).map(button)); if (!words.length) { about.textContent = 'Nothing that fits. Try More.'; about.hidden = false; } first(w.byKey); };
    // The first click after a pause has to wake the model. Until then the dictionary's own words are there.
    const slow = setTimeout(() => dictionary.length && fill(dictionary), 1500);
    const best = await api('POST', '/api/suggest', { before: w.before, word: w.word, after: w.after }).then(r => r.words, e => { why = e.message; return []; });
    clearTimeout(slow);
    if (why && w.still()) { about.textContent = `From the dictionary only. ${why}`; about.hidden = false; }
    fill([...best, ...dictionary.filter(d => !best.some(b => b.toLowerCase() === d.toLowerCase()))]);
    if (box.isConnected && w.still()) place(rect);

    async function expand() {
      more.disabled = true; more.textContent = 'Looking…';
      if (!shown) fill(dictionary);
      const group = (title, words) => { const fresh = words.filter(x => !used.has(x.toLowerCase())); return fresh.length ? [make('h3', { textContent: title }), make('div', { className: 'words' }, ...fresh.map(button))] : []; };
      const fits = make('div'); rest.hidden = false;
      const byMeaning = groups.flatMap(g => group(`${g.part}: ${g.means}`, g.words));
      rest.replaceChildren(fits, ...byMeaning); place(rect);
      const { words } = why ? { words: [] } : await api('POST', '/api/suggest', { before: w.before, word: w.word, after: w.after, more: true, not: [...used] }).catch(() => ({ words: [] }));
      fits.replaceChildren(...group('Fits this sentence', words)); more.remove();
      if (!rest.querySelector('button')) rest.replaceChildren(make('p', { className: 'soft', textContent: 'No more words found.' }));
      if (w.still()) place(rect);
    }
  }

  /* ---------- Styles ---------- */
  const line = (text, className = 'soft') => make('p', { className, textContent: text });
  // One job at a time in each place; Stop also stops the model.
  function job(out) {
    let running;
    return { stop() { running?.abort(); running = null; out.replaceChildren(); },
      async run(wait, work) {
        running?.abort(); const mine = running = new AbortController(), text = line(wait);
        out.replaceChildren(text, make('button', { textContent: 'Stop', onclick: () => { mine.abort(); running = null; out.replaceChildren(); } }));
        try { await work(mine.signal, now => { text.textContent = now; }, (...nodes) => { if (!mine.signal.aborted) out.replaceChildren(...nodes); }); }
        catch (e) { if (!mine.signal.aborted) out.replaceChildren(line(e.message, 'bad-text')); }
      } };
  }
  const rewriting = job($('rewritten')), checking = job($('deep-found'));

  function drawStyles(pick = $('style').value || localStorage.style) {
    const options = list => list.map(s => make('option', { value: s.id, textContent: s.name }));
    $('style').replaceChildren(make('optgroup', { label: 'Ready-made' }, ...options(kept.ready)), ...kept.styles.length ? [make('optgroup', { label: 'Yours' }, ...options(kept.styles))] : []);
    if ([...$('style').options].some(o => o.value === pick)) $('style').value = pick;
    $('edit-style').hidden = !kept.styles.some(s => s.id === $('style').value);
  }
  $('style').onchange = () => { localStorage.style = $('style').value; drawStyles(); };

  const rewrite = () => {
    const part = note().passage(), style = $('style').value;
    if (!part?.text.trim()) return $('rewritten').replaceChildren(line('Select a sentence, or part of one, in your note first.', 'bad-text'));
    if (part.text.length > 1200) return $('rewritten').replaceChildren(line('That is too long. Select up to about 200 words.', 'bad-text'));
    return rewriting.run('Writing three versions. This takes about 10 to 30 seconds, and longer the first time.', async (signal, _, show) => {
      const { versions } = await api('POST', '/api/restyle', { ...part, style }, { signal });
      show(make('blockquote', { className: 'mine', textContent: part.text.trim() }),
        ...versions.map(v => make('article', {}, make('blockquote', {}, ...changes(part.text, v.text.trim()).map(p => p.fresh ? make('mark', { textContent: p.text }) : p.text)),
          ...v.notes.map(n => line(n, 'bad-text')), make('button', { textContent: 'Replace', onclick: guard(() => { note().replace(part.from, part.text, v.text); $('rewritten').replaceChildren(); }) }))),
        ...versions.length ? [] : [line('No new version came back. Try again, or select a little more.')],
        make('div', {}, make('button', { textContent: 'Keep mine', onclick: () => $('rewritten').replaceChildren() }), make('button', { textContent: 'Try again', onclick: guard(() => { note().show(part.from, part.text); return rewrite(); }) })));
    });
  };
  $('rewrite').onclick = guard(rewrite);

  $('deeper').onclick = guard(() => checking.run('Checking. The first part takes longest.', async (signal, say, show) => {
    const { text } = note().content(), part = note().passage();
    // Whole lines, so that what is found can be underlined.
    const from = part ? text.lastIndexOf('\n', part.from - 1) + 1 : 0, end = part ? text.indexOf('\n', part.to - 1) : -1, todo = chunks(text.slice(from, end < 0 ? undefined : end));
    for (const c of todo) for (const p of c) deep.delete(p.line);
    const list = [];
    const draw = () => list.map(m => make('li', {}, make('button', { className: 'quiet', textContent: `${m.old} → ${m.fix || 'remove'}`, onclick: guard(() => note().show(text.indexOf(m.line) + m.from, m.old)) })));
    for (const [n, c] of todo.entries()) {
      if (n) say(`Checking part ${n + 1} of ${todo.length}. Found so far: ${list.length}.`);
      const { mistakes } = await api('POST', '/api/check', { text: c.map(p => p.text).join('\n') }, { signal });
      let start = 0;
      for (const p of c) {
        for (const m of mistakes) if (m.from >= start && m.to <= start + p.text.length) {
          const at = p.at + m.from - start, found = { from: at, to: at + m.to - m.from, kind: 'Checked', message: 'This looks like a mistake.', fixes: [m.fix] };
          if (kept.ignored.includes(nameOf(p.line, found))) continue;
          deep.set(p.line, [...deep.get(p.line) ?? [], found]);
          list.push({ line: p.line, from: at, old: p.line.slice(at, found.to), fix: m.fix });
        }
        start += p.text.length + 1;
      }
      note().recheck(0);
    }
    show(line(list.length ? 'These are underlined in your note now. Click an underline to fix it.' : 'No mistakes found.'), make('ul', {}, ...draw()));
  }));

  /* ---------- Your own styles ---------- */
  let editing = null, book = '';
  const samples = () => [...$('samples').children].map(s => s.value.trim()).filter(Boolean);
  const drawSamples = list => $('samples').replaceChildren(...[...list, ''].slice(0, 4).map((value, i) => make('textarea', { value, rows: value ? 5 : 2, maxLength: 1200, ariaLabel: `Sample ${i + 1}`, placeholder: 'Paste a paragraph in this style' })));
  const tell = (text = '', bad = false) => { $('style-problem').textContent = text; $('style-problem').className = bad ? 'bad-text' : 'soft'; };
  // A failure is shown in the open window, not behind it.
  const inside = work => async e => { e?.preventDefault(); try { await work(e); } catch (err) { console.error(err); tell(err.message, true); } };
  function openStyle(style) {
    editing = style?.id ?? null; book = '';
    $('style-title').textContent = style ? 'Edit style' : 'New style'; $('style-name').value = style?.name ?? ''; $('style-about').value = style?.about ?? '';
    $('other-samples').hidden = true; $('delete-style').hidden = !style; tell(); drawSamples(style?.passages ?? []); $('style-box').showModal();
  }
  $('new-style').onclick = () => openStyle();
  $('edit-style').onclick = () => openStyle(kept.styles.find(s => s.id === $('style').value));
  $('import-text').onclick = () => $('text-file').click();
  $('text-file').onchange = inside(async () => {
    const [file] = $('text-file').files;
    if (!file) return;
    const bytes = await file.arrayBuffer(); $('text-file').value = '';
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = new TextDecoder('windows-1252').decode(bytes); }
    if (text.includes('\0')) throw new Error('That is not a plain text file. Save it as .txt first.');
    const found = samplesFrom(text);
    if (!found.length) throw new Error('No paragraphs long enough were found in that file. Paste some below.');
    book = text; $('style-name').value ||= file.name.replace(/\.\w+$/, ''); drawSamples(found); $('other-samples').hidden = false;
    tell('Read the samples below. Pick others if they do not show the style well.');
  });
  $('other-samples').onclick = () => drawSamples(samplesFrom(book));
  $('describe-style').onclick = inside(async () => {
    const button = $('describe-style'); button.disabled = true; tell('Reading the samples. This can take half a minute.');
    try { $('style-about').value = (await api('POST', '/api/describe', { passages: samples() })).about; tell('Change the description as you like.'); } finally { button.disabled = false; }
  });
  $('style-form').onsubmit = inside(async () => {
    const saved = await api('POST', '/api/style', { id: editing, name: $('style-name').value, about: $('style-about').value, passages: samples() });
    kept.styles = [...kept.styles.filter(s => s.id !== saved.id), saved]; localStorage.style = saved.id; drawStyles(saved.id); $('style-box').close();
  });
  $('delete-style').onclick = inside(async () => {
    if (!confirm(`Delete the style "${$('style-name').value}"?`)) return;
    await api('POST', '/api/style-remove', { id: editing }); kept.styles = kept.styles.filter(s => s.id !== editing); drawStyles(); $('style-box').close();
  });

  return { word: guard(word), mistake, mistakesIn, reset() { rewriting.stop(); checking.stop(); hide(); } };
}
