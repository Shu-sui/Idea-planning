import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DATA = process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'ideas-'));
process.env.GEMINI_MODULE = 'data:text/javascript,' + encodeURIComponent(`
  export class UserError extends Error {}
  export const QUICK = [];
  export const askJson = async (m, rules, input) => { if (input.includes('gemini down')) throw new UserError('Gemini answered with error 402.'); return ({ translations: JSON.parse(input).texts.slice(input.includes('lose one') ? 1 : 0).map(t => t.toUpperCase()) }); };`);
const backup = createServer((req, res) => {
  const q = new URL(req.url, 'http://x').searchParams.get('q');
  const [responseStatus, translatedText] = q === 'suomi' ? ['403', 'PLEASE SELECT TWO DISTINCT LANGUAGES'] : q === 'quota' ? [200, 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY'] : q.length > 500 ? ['403', 'QUERY LENGTH LIMIT EXCEEDED'] : [200, `${q.toUpperCase()}&#33;`];
  res.end(JSON.stringify({ responseStatus, responseData: { translatedText } }));
});
await new Promise(done => backup.listen(0, '127.0.0.1', done));
process.env.MYMEMORY_URL = `http://127.0.0.1:${backup.address().port}/get`;
const { server, words } = await import('./server.js');
const { pieces } = await import('./translate.js');
const { compare } = await import('./history.js');
const { bendOf, bent, edge } = await import('./public/strings.js');
const { fromTsv, toTsv } = await import('./public/tsv.js');
const { articlesFrom, booksFrom, wikiFrom } = await import('./reading.js');
let base;
before(async () => { await new Promise(done => server.listen(0, 'localhost', done)); base = `http://localhost:${server.address().port}`; });
after(() => { backup.close(); backup.closeAllConnections(); server.close(); server.closeAllConnections(); rmSync(DATA, { recursive: true }); });
const call = async (method, path, body, headers) => {
  const res = await fetch(base + path, { method, headers, body: Buffer.isBuffer(body) ? body : body && JSON.stringify(body) });
  return { status: res.status, ...(await res.json()) };
};
const note = { type: 'note', title: 'Shopping', tags: ['home', 'home', ' '], content: { text: 'milk' } };

test('save, reload, and refuse to overwrite a newer version', async () => {
  const made = await call('POST', '/api/board', note);
  assert.deepEqual(made.tags, ['home']);
  const saved = await call('PUT', `/api/board?id=${made.id}`, { ...note, version: 1, content: { text: 'milk and tea' } });
  assert.equal(saved.version, 2);
  assert.equal((await call('PUT', `/api/board?id=${made.id}`, { ...note, version: 1, content: { text: 'old tab' } })).status, 409);
  assert.equal((await call('GET', `/api/board?id=${made.id}`)).content.text, 'milk and tea');
  assert.equal(readdirSync(join(DATA, 'boards')).filter(f => f.endsWith('.new')).length, 0);
});

test('two saves at once: exactly one wins', async () => {
  const { id } = await call('POST', '/api/board', note);
  const both = await Promise.all(['a', 'b'].map(text => call('PUT', `/api/board?id=${id}`, { ...note, version: 1, content: { text } })));
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
});

test('broken content is refused and leaves the saved idea alone', async () => {
  const table = { type: 'table', title: 'T', tags: [], content: { columns: [{ field: 'c1', title: 'Name' }], rows: [{ id: 1, c1: { text: 'x' } }] } };
  const { id } = await call('POST', '/api/board', table);
  assert.equal((await call('PUT', `/api/board?id=${id}`, { ...table, version: 1, content: {} })).status, 400);
  assert.equal((await call('GET', `/api/board?id=${id}`)).content.rows.length, 1);
});

test('changes by date: a version is kept after a pause, compared, and can be brought back', async () => {
  const { id } = await call('POST', '/api/board', note), file = join(DATA, 'boards', `${id}.json`);
  const put = (version, text, tone) => call('PUT', `/api/board?id=${id}`, { ...note, version, tone, content: { text } });
  await put(1, 'milk\ntea');
  assert.equal((await call('GET', `/api/changes?id=${id}`)).versions.length, 1, 'quick saves are one version');
  const yesterday = new Date(Date.now() - 864e5).toISOString();
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file)), updated: yesterday }));
  assert.equal((await put(2, 'tea\nbread', 'blue')).status, 200);
  const [now, old] = (await call('GET', `/api/changes?id=${id}`)).versions;
  assert.deepEqual([now.current, now.added, now.removed, old.at, old.first], [true, ['bread'], ['milk'], Date.parse(yesterday), true]);
  assert.equal((await call('POST', `/api/go-back?id=${id}&at=1`)).status, 404);
  const back = await call('POST', `/api/go-back?id=${id}&at=${old.at}`);
  assert.deepEqual([back.content.text, back.version, back.tone], ['milk\ntea', 4, undefined]);
  const after = (await call('GET', `/api/changes?id=${id}`)).versions;
  assert.deepEqual([after.length, after[0].added], [3, ['milk']], 'the newer version is still there');
  assert.equal((await put(3, 'stale tab')).status, 409);
});

test('compare: maps and tables', () => {
  const map = nodeData => ({ type: 'map', title: 'T', tags: [], content: { nodeData } });
  const got = compare(map({ id: 'r', topic: 'T', children: [{ id: 'a', topic: 'A' }, { id: 'b', topic: 'B' }, { id: 'c', topic: 'C' }] }),
    map({ id: 'r', topic: 'T', children: [{ id: 'a', topic: 'A2' }, { id: 'c', topic: 'C', icons: ['x'], children: [{ id: 'd', topic: 'D' }] }] }));
  assert.deepEqual(got, { added: ['D'], removed: ['B'], changed: [['A', 'A2']], restyled: ['C'] });
  const table = (rows, title = 'Name') => ({ type: 'table', title: 'T', tags: [], content: { columns: [{ field: 'c1', title }], rows } });
  assert.deepEqual(compare(table([{ id: 1, c1: { text: 'x' } }]), table([{ id: 1, c1: { text: 'y' } }, { id: 2 }], 'Word')), { added: [], removed: [], changed: [['Column Name', 'Column Word'], ['x', 'y']], restyled: [] });
});

test('strings: a bend goes through the point it was pulled to, and turns and grows with its ends', () => {
  const near = (p, q) => assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 1e-9, JSON.stringify([p, q]));
  const a = { x: 10, y: 20 }, b = { x: 110, y: 20 }, c = { x: 75, y: -40 }, bend = bendOf(a, b, c);
  near(bent(a, b, bend), c);
  near(bent({ x: 0, y: 0 }, { x: 0, y: 200 }, bend), { x: 120, y: 130 }); // turned a quarter, twice as long
  assert.deepEqual(bendOf(a, a, a), { along: 0, across: 0 });
  near(edge({ x: 0, y: 0, w: 20, h: 10 }, { x: 100, y: 0 }), { x: 10, y: 0 });
  near(edge({ x: 0, y: 0, w: 20, h: 10 }, { x: 0, y: 0 }), { x: 0, y: 0 });
});

test('compare and search: strings and ideas that stand alone', () => {
  const map = (at, arrows) => ({ type: 'map', title: 'T', tags: [], content: { nodeData: { id: 'r', topic: 'T', children: [{ id: 'a', topic: 'A', metadata: { at } }] }, arrows } });
  const string = { id: 's', from: 'r', to: 'a', label: 'leads to' };
  assert.deepEqual(compare(map(), map({ x: 1, y: 2 }, [string])), { added: ['String from T to A: leads to'], removed: [], changed: [], restyled: ['A'] });
  assert.equal(words('map', map(undefined, [string]).content), 'T A leads to');
});

test('compare: pictures beside a map', () => {
  const map = pictures => ({ type: 'map', title: 'T', tags: [], content: { nodeData: { id: 'r', topic: 'T' }, pictures } });
  const p = { id: 'p', url: '/pictures/a.png', x: 1, y: 1, width: 9, height: 9 };
  assert.deepEqual(compare(map(undefined), map([p])).added, ['A picture in the empty space']);
  assert.deepEqual(compare(map([p]), map([{ ...p, x: 5 }])).restyled, ['A picture in the empty space']);
  assert.deepEqual(compare(map([p]), map([])).removed, ['A picture in the empty space']);
});

test('table cells survive the clipboard', () => {
  const grid = [['a', '', 'say "hi"'], ['two\nlines', 'tab\there', ''], ['', '', '']];
  assert.deepEqual(fromTsv(toTsv(grid)), grid);
  assert.deepEqual(fromTsv('a\tb\r\nc\td\r\n'), [['a', 'b'], ['c', 'd']], 'as Excel writes it');
  assert.deepEqual(fromTsv('5" pipe'), [['5" pipe']]);
});

test('trash and restore', async () => {
  const { id } = await call('POST', '/api/board', note);
  await call('POST', `/api/trash?id=${id}`);
  let all = await call('GET', '/api/boards');
  assert.ok(!all.boards.some(b => b.id === id) && all.trash.some(b => b.id === id));
  assert.equal((await call('GET', `/api/board?id=${id}`)).status, 404);
  await call('POST', `/api/restore?id=${id}`);
  all = await call('GET', '/api/boards');
  assert.ok(all.boards.some(b => b.id === id && b.words === 'milk'));
});

test('one damaged file does not hide the rest', async () => {
  writeFileSync(join(DATA, 'boards', 'bad.json'), '{oops');
  const all = await call('GET', '/api/boards');
  assert.deepEqual(all.unreadable, ['bad.json']);
  assert.ok(all.boards.length);
  rmSync(join(DATA, 'boards', 'bad.json'));
});

test('words to search in', () => {
  assert.equal(words('map', { nodeData: { topic: 'a', children: [{ topic: 'b', children: [{ topic: 'c' }] }] } }), 'a b c');
  assert.equal(words('table', { columns: [{ field: 'c1', title: 'Name' }], rows: [{ id: 1, c1: { text: 'x' } }, { id: 2 }] }), 'Name x');
});

test('pictures: kept, served, other files refused', async () => {
  const { url } = await call('POST', '/api/picture', Buffer.from('fake'), { 'content-type': 'image/png' });
  const res = await fetch(base + url);
  assert.deepEqual([res.status, res.headers.get('content-type'), await res.text()], [200, 'image/png', 'fake']);
  assert.equal((await call('POST', '/api/picture', Buffer.from('<svg/>'), { 'content-type': 'image/svg+xml' })).status, 400);
});

test('other websites and paths outside the app are refused', async () => {
  assert.equal((await call('GET', '/api/boards', undefined, { origin: 'https://evil.example' })).status, 403);
  const rebound = await new Promise(done => request(`${base}/api/boards`, { headers: { host: 'evil.example' } }, r => done(r.resume().statusCode)).end());
  assert.equal(rebound, 403);
  for (const path of ['/server.js', '/pictures/..%2f..%2fserver.js', '/constructor', '/api/board?id=..%2f..%2fpackage']) assert.equal((await fetch(base + path)).status, 404, path);
});

test('every file the page needs exists', async () => {
  for (const path of ['/', '/app.css', '/app.js', '/map.js', '/table.js', '/note.js', '/tsv.js', '/pictures.js', '/strings.js', '/lib/mind.js', '/lib/mind.css', '/lib/mind-words.js', '/lib/table.js', '/lib/table.css', '/lib/picker.js', '/lib/database.js', '/lib/emoji.json'])
    assert.equal((await fetch(base + path)).status, 200, path);
  assert.ok(existsSync(new URL('start.cmd', import.meta.url)));
});

test('translation: order kept, unknown language refused', async () => {
  assert.deepEqual((await call('POST', '/api/translate', { texts: ['a', 'b'], to: 'Latin' })).translations, ['A', 'B']);
  assert.equal((await call('POST', '/api/translate', { texts: ['a'], to: 'Klingon' })).status, 400);
});

test('backup translator: used when Gemini fails, keeps lines, never passes an error off as a translation', async () => {
  const ask = (...texts) => call('POST', '/api/translate', { texts, to: 'Finnish', topic: 'gemini down' });
  const got = await ask('one\n\n😀 42\ntwo', 'suomi');
  assert.deepEqual([got.by, got.translations], ['MyMemory', ['ONE!\n\n😀 42\nTWO!', 'suomi']]);
  assert.match(got.why, /prepaid billing/);
  assert.equal((await call('POST', '/api/translate', { texts: ['a', 'lose one'], to: 'Latin' })).by, 'MyMemory', 'an incomplete Gemini answer');
  const spent = await ask('fine', 'quota');
  assert.equal(spent.status, 502);
  assert.match(spent.error, /prepaid billing.*daily limit/);
  assert.equal((await ask('A sentence here. '.repeat(100))).status, 200);
});

test('long lines are cut without losing a character', () => {
  for (const line of ['', 'short', 'One. Two! '.repeat(120), 'word '.repeat(300), 'x'.repeat(1300)]) {
    const cut = pieces(line);
    assert.equal(cut.join(''), line);
    assert.ok(cut.every(p => p.length <= 450));
  }
});

test('search results: markup removed, unsafe links dropped, missing facts allowed', () => {
  const [a, ...rest] = articlesFrom({ results: [
    { id: 'https://openalex.org/W1', title: 'On <i>Virtue</i> &amp; Vice', doi: 'https://doi.org/1', publication_year: 1999, authorships: ['A', 'B', 'C'].map(display_name => ({ author: { display_name } })), primary_location: null, open_access: { oa_url: 'javascript:alert(1)' } },
    { id: 'x', title: null }] });
  assert.deepEqual(a, { title: 'On Virtue & Vice', url: 'https://doi.org/1', free: false, about: 'A and 2 others, 1999' });
  assert.equal(rest.length, 0);
  assert.deepEqual(booksFrom({ docs: [{ key: '/works/OL1W', title: 'B' }] }), [{ title: 'B', url: 'https://openlibrary.org/works/OL1W', about: '' }]);
  assert.equal(wikiFrom({ query: { search: [{ title: 'Stoicism', pageid: 1, snippet: 'the <span class="x">Stoics</span>' }] } })[0].about, 'the Stoics…');
  assert.deepEqual(wikiFrom({}), []);
});
