import { UserError } from './error.js';

const NAMED = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&nbsp;': ' ' };
export const decode = text => text.replace(/&(?:amp|lt|gt|quot|nbsp);/g, m => NAMED[m]).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n));
const plain = html => decode(String(html ?? '').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
const web = url => /^https?:\/\//.test(url ?? '') ? url : null;
const people = names => names.length > 2 ? `${names[0]} and ${names.length - 1} others` : names.join(' and ');
const about = (...facts) => facts.filter(Boolean).join(', ');

export const articlesFrom = data => data.results.map(w => ({
  title: plain(w.title), url: web(w.open_access?.oa_url) ?? web(w.doi) ?? web(w.id), free: Boolean(web(w.open_access?.oa_url)),
  about: about(people((w.authorships ?? []).map(a => a.author.display_name)), w.primary_location?.source?.display_name, w.publication_year),
})).filter(a => a.title && a.url);
export const booksFrom = data => data.docs.map(b => ({
  title: plain(b.title), url: `https://openlibrary.org${b.key}`, about: about(people(b.author_name ?? []), b.first_publish_year),
}));
export const wikiFrom = data => (data.query?.search ?? []).map(p => ({
  title: plain(p.title), url: `https://en.wikipedia.org/?curid=${p.pageid}`, about: `${plain(p.snippet)}…`,
}));

const SOURCES = {
  articles: [q => 'https://api.openalex.org/works?' + new URLSearchParams({ search: q, 'per-page': 6, select: 'id,title,doi,publication_year,authorships,primary_location,open_access' }), articlesFrom],
  books: [q => 'https://openlibrary.org/search.json?' + new URLSearchParams({ q, limit: 6, fields: 'key,title,author_name,first_publish_year' }), booksFrom],
  wikipedia: [q => 'https://en.wikipedia.org/w/api.php?' + new URLSearchParams({ action: 'query', list: 'search', srsearch: q, srlimit: 4, format: 'json' }), wikiFrom],
};

async function ask(url, read) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { 'User-Agent': 'idea-boards (personal app)' } });
    if (res.status === 429) return { error: 'The free limit is used up for now. Try again later.' };
    if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
    return { items: read(await res.json()) };
  } catch (e) { console.error(e); return { error: 'This source did not answer. Try again in a moment.' }; }
}

// One source failing must not hide what the others found.
export async function findReading(q) {
  q = q?.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!q) throw new UserError('Type what you want to read about.', 400);
  return Object.fromEntries(await Promise.all(Object.entries(SOURCES).map(async ([name, [url, read]]) => [name, await ask(url(q), read)])));
}
