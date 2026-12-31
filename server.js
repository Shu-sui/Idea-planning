import http from 'node:http';
import { exec } from 'node:child_process';
import { Console } from 'node:console';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { compare } from './history.js';
import { findReading } from './reading.js';
import { synonyms } from './synonyms.js';
import { translate } from './translate.js';
import { check, describe, keep as keepWord, kept, removeStyle, restyle, saveStyle, suggest } from './writing.js';
import { UserError } from './error.js';

const PORT = process.env.PORT ?? 4322;
const DATA = process.env.DATA_DIR ?? join(import.meta.dirname, 'data');
const BOARDS = join(DATA, 'boards'), TRASH = join(DATA, 'trash'), HISTORY = join(DATA, 'history'), PICTURES = join(DATA, 'pictures');
await Promise.all([BOARDS, TRASH, HISTORY, PICTURES].map(dir => mkdir(dir, { recursive: true })));

const lib = path => join(import.meta.dirname, 'node_modules', path);
const page = name => join(import.meta.dirname, 'public', name);
const FILES = {
  '/': page('index.html'), '/app.css': page('app.css'), '/app.js': page('app.js'), '/map.js': page('map.js'), '/table.js': page('table.js'), '/note.js': page('note.js'), '/tsv.js': page('tsv.js'), '/pictures.js': page('pictures.js'), '/strings.js': page('strings.js'), '/writing.js': page('writing.js'), '/checker.js': page('checker.js'),
  '/lib/mind.js': lib('mind-elixir/dist/MindElixir.js'), '/lib/mind.css': lib('mind-elixir/dist/MindElixir.css'), '/lib/mind-words.js': lib('mind-elixir/dist/i18n.js'),
  '/lib/table.js': lib('tabulator-tables/dist/js/tabulator_esm.min.mjs'), '/lib/table.css': lib('tabulator-tables/dist/css/tabulator_simple.min.css'),
  '/lib/picker.js': lib('emoji-picker-element/picker.js'), '/lib/database.js': lib('emoji-picker-element/database.js'),
  ...Object.fromEntries(['index.js', 'binary.js', 'BinaryModule-DMhzYB6c.js', 'harper_wasm_bg.wasm'].map(f => [`/lib/harper/${f}`, lib(`harper.js/dist/${f}`)])),
  '/lib/emoji.json': lib('emoji-picker-element-data/en/emojibase/data.json'),
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
// No SVG: it can carry scripts.
const PICTURE_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };

const checkId = id => { if (!/^[\w-]+$/.test(id ?? '')) throw new UserError('That idea does not exist.', 404); return `${id}.json`; };
const load = async (id, dir = BOARDS) => {
  try { return JSON.parse(await readFile(join(dir, checkId(id)), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') throw new UserError('That idea does not exist. It may be in the trash.', 404); throw e; }
};
// Written beside the old file first, so a crash halfway never leaves a broken idea.
const store = async board => {
  const file = join(BOARDS, checkId(board.id));
  await writeFile(`${file}.new`, JSON.stringify(board));
  await rename(`${file}.new`, file);
};

export function words(type, content) {
  if (type === 'note') return content.text ?? '';
  if (type === 'table') return [...content.columns.map(c => c.title), ...content.rows.flatMap(r => content.columns.map(c => r[c.field]?.text))].filter(Boolean).join(' ');
  const walk = node => [node.topic, ...(node.children ?? []).flatMap(walk)];
  return [...walk(content.nodeData), ...(content.arrows ?? []).map(a => a.label)].join(' ');
}

async function list() {
  const unreadable = [];
  const read = async dir => (await Promise.all((await readdir(dir)).filter(f => f.endsWith('.json')).map(async file => {
    try {
      const { content, ...rest } = JSON.parse(await readFile(join(dir, file), 'utf8'));
      return { ...rest, words: words(rest.type, content) };
    } catch (e) { if (e.code !== 'ENOENT') { console.error(file, e); unreadable.push(file); } }
  }))).filter(Boolean);
  return { boards: await read(BOARDS), trash: await read(TRASH), unreadable };
}

const TONES = ['red', 'ochre', 'green', 'teal', 'blue', 'plum'];
function checked({ title, tags, tone, content }, type) {
  if (typeof title !== 'string' || !Array.isArray(tags) || tags.some(t => typeof t !== 'string') || !content) throw new UserError('That could not be saved.', 400);
  try { words(type, content); } catch { throw new UserError('That could not be saved.', 400); }
  return { title: title.trim().slice(0, 200) || 'Untitled', tags: [...new Set(tags.map(t => t.trim()).filter(Boolean))], tone: TONES.includes(tone) ? tone : undefined, content };
}

async function create(body) {
  if (!['map', 'table', 'note'].includes(body.type)) throw new UserError('Unknown kind of idea.', 400);
  const now = new Date().toISOString();
  const board = { id: randomUUID(), type: body.type, version: 1, created: now, updated: now, ...checked(body, body.type) };
  await store(board);
  return board;
}

// An old version is kept after every pause in the work, and every ten minutes during it.
// shortcut: old versions are never thinned out, add that if data/history gets too big
const PAUSE = 10 * 60_000;
const versions = async id => (await readdir(join(HISTORY, id)).catch(e => { if (e.code === 'ENOENT') return []; throw e; })).map(f => parseInt(f)).sort((a, b) => a - b);
const keep = async board => {
  await mkdir(join(HISTORY, board.id), { recursive: true });
  await writeFile(join(HISTORY, board.id, `${Date.parse(board.updated)}.json`), JSON.stringify(board));
};
const version = async (id, at) => {
  if (!(await versions(id)).includes(Number(at))) throw new UserError('That version does not exist.', 404);
  return JSON.parse(await readFile(join(HISTORY, id, `${Number(at)}.json`), 'utf8'));
};

async function changes(id) {
  const now = await load(id), current = Date.parse(now.updated), old = (await versions(id)).filter(at => at !== current);
  const all = [...await Promise.all(old.map(at => version(id, at))), now];
  return { title: now.title, versions: all.map((b, i) => ({ at: Date.parse(b.updated), current: b === now, first: i === 0, ...compare(all[i - 1], b) })).reverse() };
}

const goBack = (id, at) => inOrder(async () => {
  const board = await load(id), { title, tags, tone, content } = await version(id, at);
  await keep(board);
  await store(Object.assign(board, { title, tags, tone, content, version: board.version + 1, updated: new Date().toISOString() }));
  return board;
});

let queue = Promise.resolve();
const inOrder = job => { const run = queue.then(job); queue = run.catch(() => {}); return run; };

const save = (id, body) => inOrder(async () => {
  const board = await load(id);
  if (body.version !== board.version) throw new UserError('This idea was changed in another tab, so this copy was not saved. Copy anything new you typed here, then reload the page.', 409);
  const next = checked(body, board.type);
  const last = Math.max(...await versions(id), Date.parse(board.created)), written = Date.parse(board.updated);
  if (Date.now() - written > PAUSE || written - last > PAUSE) await keep(board);
  Object.assign(board, next, { version: board.version + 1, updated: new Date().toISOString() });
  await store(board);
  return { version: board.version, updated: board.updated };
});

const move = (id, from, to) => inOrder(async () => { await load(id, from); await rename(join(from, checkId(id)), join(to, checkId(id))); return {}; });

async function addPicture(req) {
  const ending = PICTURE_TYPES[req.headers['content-type']];
  if (!ending) throw new UserError('Use a PNG, JPEG, GIF or WebP picture.', 400);
  const bytes = await readBody(req, 15_000_000);
  const name = createHash('sha256').update(bytes).digest('hex').slice(0, 32) + ending;
  await writeFile(join(PICTURES, name), bytes);
  return { url: `/pictures/${name}` };
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > limit) throw new UserError('That is too big to save.', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
const json = async req => { try { return JSON.parse(await readBody(req, 10_000_000)) ?? {}; } catch (e) { throw e instanceof UserError ? e : new UserError('Bad request.', 400); } };

async function route(req, { pathname, searchParams }, signal) {
  const id = searchParams.get('id');
  switch (`${req.method} ${pathname}`) {
    case 'GET /api/boards': return list();
    case 'GET /api/board': return load(id);
    case 'POST /api/board': return create(await json(req));
    case 'PUT /api/board': return save(id, await json(req));
    case 'GET /api/changes': return changes(id);
    case 'POST /api/go-back': return goBack(id, searchParams.get('at'));
    case 'POST /api/trash': return move(id, BOARDS, TRASH);
    case 'POST /api/restore': return move(id, TRASH, BOARDS);
    case 'POST /api/picture': return addPicture(req);
    case 'POST /api/translate': return translate(await json(req));
    case 'POST /api/synonyms': return synonyms(await json(req));
    case 'POST /api/suggest': return suggest(await json(req), signal);
    case 'POST /api/check': return check(await json(req), signal);
    case 'POST /api/restyle': return restyle(await json(req), signal);
    case 'POST /api/describe': return describe(await json(req), signal);
    case 'GET /api/writing': return kept();
    case 'POST /api/writing': return keepWord(await json(req));
    case 'POST /api/style': return saveStyle(await json(req));
    case 'POST /api/style-remove': return removeStyle(await json(req));
    case 'GET /api/reading': return findReading(searchParams.get('q'));
  }
  throw new UserError('Not found.', 404);
}

const HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'" };

export const server = http.createServer(async (req, res) => {
  const send = (status, type, body, headers) => res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...HEADERS, ...headers }).end(body);
  try {
    // Other websites open in the same browser must not read the ideas or spend the free limits.
    const host = `localhost:${req.socket.localPort}`;
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== `http://${host}`)) throw new UserError(`Open the app at http://${host}`, 403);
    const url = new URL(req.url, `http://${host}`);
    // When the page gives up on an answer, the writing model stops working on it too.
    const gone = new AbortController();
    res.on('close', () => { if (!res.writableEnded) gone.abort(); });
    if (url.pathname.startsWith('/api/')) return send(200, 'application/json', JSON.stringify(await route(req, url, gone.signal)));

    const picture = url.pathname.match(/^\/pictures\/([0-9a-f]{32}\.\w+)$/)?.[1];
    const file = picture ? join(PICTURES, picture) : Object.hasOwn(FILES, url.pathname) && FILES[url.pathname];
    if (!file) throw new UserError('Not found.', 404);
    const info = await stat(file).catch(() => { throw new UserError('Not found.', 404); });
    const tag = `"${info.size}-${info.mtimeMs}"`, headers = { ETag: tag, 'Cache-Control': picture ? 'max-age=31536000, immutable' : 'no-cache' };
    if (req.headers['if-none-match'] === tag) return res.writeHead(304, headers).end();
    send(200, TYPES[extname(file)], await readFile(file), headers);
  } catch (e) {
    if (!(e instanceof UserError)) console.error(e);
    send(e.status ?? 500, 'application/json', JSON.stringify({ error: e instanceof UserError ? e.message : 'Something broke in the app. The server window or data/log.txt shows the details.' }));
  }
});

if (import.meta.main) {
  const url = `http://localhost:${PORT}`;
  // The desktop shortcut runs this without a window, so messages go to a file.
  // shortcut: it keeps running after the app window closes, add a stop when that memory matters
  if (process.argv.includes('--hidden')) globalThis.console = new Console(createWriteStream(join(DATA, 'log.txt'), { flags: 'a' }));
  const open = () => process.argv.includes('--open') &&
    exec('reg query "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe"', noEdge => exec(`start ${noEdge ? `"" ${url}` : `msedge --app=${url}`}`));
  server.on('error', e => {
    if (e.code !== 'EADDRINUSE') throw e;
    console.log(`Idea boards is already running at ${url}`);
    open();
  });
  server.listen(PORT, 'localhost', () => { console.log(`Idea boards: ${url}\nClose this window to stop it. Your ideas are saved in ${DATA}`); open(); });
}
