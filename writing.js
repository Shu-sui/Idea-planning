// Writing help for notes. Everything here runs in Ollama on this PC; no text goes online.
import { randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { UserError } from './error.js';
import { STYLES } from './styles.js';

const OLLAMA = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434';
// The small model answers a click in half a second. The big one keeps closer to the facts and the grammar, but takes longer.
export const QUICK = 'gemma4:e4b-it-qat', CAREFUL = 'gemma4:12b-it-qat';

async function ollama(path, body, signal) {
  let res;
  // The big model can need more than a minute the first time after the PC starts.
  try { res = await fetch(OLLAMA + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: AbortSignal.any([AbortSignal.timeout(240_000), ...signal ? [signal] : []]) }); }
  catch (e) {
    if (signal?.aborted) throw new UserError('Stopped.', 499);
    if (e.name === 'TimeoutError') throw new UserError('The writing model took too long. Try a shorter part.');
    throw new UserError('Ollama is not running. Open Ollama from the Start menu, then try again.', 503);
  }
  if (!res.ok) { console.error('Ollama', res.status, (await res.text()).slice(0, 500)); throw new UserError('The writing model could not answer. Try again, or restart Ollama.'); }
  try { return await res.json(); } catch (e) { if (signal?.aborted) throw new UserError('Stopped.', 499); throw e; }
}

async function ask(model, system, user, schema, { signal, temperature = 0.7, length = 900 } = {}) {
  const found = (await ollama('/api/tags', null, signal)).models?.find(m => m.name === model);
  if (!found) throw new UserError(`The writing model is not installed. Open a terminal and run: ollama pull ${model}`, 503);
  if (found.remote_host || found.remote_model) throw new UserError('That model runs online, so your text was not sent.', 503);
  // Straight double quotes can cut a structured answer short.
  const data = await ollama('/api/chat', { model, stream: false, think: false, keep_alive: '10m', format: schema, options: { num_ctx: 4096, num_predict: length, temperature },
    messages: [{ role: 'system', content: system }, { role: 'user', content: curly(user) }] }, signal);
  try { return JSON.parse(data.message.content); } catch { throw new UserError('The answer came back incomplete. Try again, or use a shorter part.'); }
}
const list = (name, count, item = { type: 'string' }) => ({ type: 'object', properties: { [name]: { type: 'array', items: item, ...count && { minItems: count, maxItems: count } } }, required: [name] });
const string = (value, most) => { if (typeof value !== 'string' || value.length > most) throw new UserError('That is too long. Select a shorter part.', 400); return value; };

// One character for one character, so that places in the text stay the same.
export const curly = text => text.replace(/(^|[\s(\[—–-])"/g, '$1“').replaceAll('"', '”');
// Give the answer the kind of quotes the writer uses.
const like = (text, answer) => {
  answer = text.includes('"') || !/[“”]/.test(text) ? answer.replace(/[“”]/g, '"') : curly(answer);
  return text.includes('’') ? answer.replace(/(\p{L})'/gu, '$1’') : answer.replaceAll('’', "'");
};

/* ---------- Synonyms ---------- */
export async function suggest({ before = '', word = '', after = '', more = false, not = [] }, signal) {
  string(before, 1000); string(word, 60); string(after, 1000);
  if (!word.trim() || !Array.isArray(not)) throw new UserError('Pick a word first.', 400);
  const count = more ? 9 : 3;
  const { words } = await ask(QUICK, `Give the ${more ? 'nine' : 'three'} best replacements for the word in [brackets]: same meaning in this sentence, same grammatical form, natural in fiction, best first. Single words, or two at most.`,
    `${before}[${word}]${after}${more && not.length ? `\n\nDo not give any of these: ${not.slice(0, 40).join(', ')}` : ''}`, list('words', count), { signal, temperature: more ? 0.6 : 0.2, length: 160 });
  const taken = new Set([word, ...not].map(w => String(w).toLowerCase()));
  return { words: (words ?? []).map(w => String(w).trim().replace(/^[“"[]+|[.,”"\]]+$/g, '')).filter(w => /^\p{L}[\p{L}'’ -]*$/u.test(w) && w.split(' ').length <= 3 && !taken.has(w.toLowerCase()) && taken.add(w.toLowerCase())) };
}

/* ---------- Deeper grammar check ---------- */
export async function check({ text = '' }, signal) {
  string(text, 4000);
  const parts = [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)].filter(s => /\p{L}/u.test(s.segment));
  if (!parts.length) return { mistakes: [] };
  const { mistakes } = await ask(CAREFUL, 'You proofread fiction. List only definite grammar, spelling or wrong-word mistakes in the numbered sentences. Fragments, dialect or slang in dialogue, long sentences, invented names and unusual style are not mistakes. For each mistake give the sentence number, the exact wrong words as they are written, as few as possible, and the correction for just those words. If there are none, return an empty list.',
    parts.map((s, i) => `${i + 1}. ${s.segment.replace(/\s+/g, ' ').trim()}`).join('\n'),
    list('mistakes', 0, { type: 'object', properties: { n: { type: 'integer' }, wrong: { type: 'string' }, right: { type: 'string' } }, required: ['n', 'wrong', 'right'] }), { signal, temperature: 0, length: 1200 });
  return { mistakes: (mistakes ?? []).map(m => locate(parts[m.n - 1], m, text)).filter(Boolean) };
}
// The model names the wrong words; find where they are, and drop an answer that cannot be right.
export function locate(part, { wrong, right }, text) {
  if (!part || !wrong?.trim() || typeof right !== 'string') return null;
  const same = s => curly(s).replaceAll('’', "'"), escaped = same(wrong.trim()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const hit = same(part.segment).match(new RegExp(`(?<![\\p{L}\\d])${escaped}(?![\\p{L}\\d])`, 'u'));
  if (!hit) return null;
  let from = part.index + hit.index, old = text.slice(from, from + hit[0].length), fix = like(text, right.trim());
  // Leave out words that are the same at both ends.
  for (let m; (m = old.match(/^\S+\s+/)) && fix.startsWith(m[0]);) { from += m[0].length; old = old.slice(m[0].length); fix = fix.slice(m[0].length); }
  for (let m; (m = old.match(/\s+\S+$/)) && fix.endsWith(m[0]);) { old = old.slice(0, -m[0].length); fix = fix.slice(0, -m[0].length); }
  if (same(old) === same(fix) || fix.length > old.length * 3 + 20) return null;
  return { from, to: from + old.length, fix };
}

/* ---------- Style ---------- */
export async function restyle({ text = '', before = '', after = '', style: id }, signal) {
  if (!string(text, 1200).trim()) throw new UserError('Select a sentence first.', 400);
  const { styles } = await settings(), style = [...STYLES, ...styles].find(s => s.id === id);
  if (!style) throw new UserError('That style does not exist any more. Pick another.', 404);
  const samples = style.passages.length ? `\n\nSamples of the style. Learn the rhythm, sentence shapes and attention from them. Never reuse their words, people or places:\n---\n${curly(style.passages.join('\n---\n'))}\n---` : '';
  const { versions } = await ask(CAREFUL, `You help a novelist rewrite a passage in another style. Rules:
- Keep the same facts, people, tense and point of view. Invent no events, objects or people.
- Keep what is said in dialogue, unless the style asks for other wording.
- Avoid worn phrases such as "a testament to", "hung heavy", "a bridge to", "barely a whisper", "time long past".
- The passage may be only part of a sentence. Then each version must fit in exactly the same place, with the same start and end punctuation.
- Each version is the whole passage, rewritten. Give three: the first close to the original, the second clearly in the style, the third the boldest.

Style: ${curly(style.about)}${samples}`,
    `${string(before, 600).trim() ? `What comes before, for context only:\n${before}\n\n` : ''}${string(after, 600).trim() ? `What comes after, for context only:\n${after}\n\n` : ''}Rewrite only this passage:\n${text}`, list('versions', 3), { signal, temperature: 0.8, length: 1600 });
  // Keep the spaces around the selection, or words would stick together.
  const [, lead, tail] = text.match(/^(\s*)[^]*?(\s*)$/), seen = new Set([text.trim()]);
  return { versions: (versions ?? []).map(v => like(text + before + after, String(v).trim())).filter(v => v && !seen.has(v) && seen.add(v)).map(v => ({ text: lead + v + tail, notes: doubts(text, v, style.passages, before + after) })) };
}
const wordsOf = text => text.toLowerCase().replaceAll('’', "'").match(/[\p{L}\d']+/gu) ?? [];
const names = text => new Set([...text.matchAll(/(?<=[\p{L}\d,;:—-]["”’]?\s+["“‘]?)\p{Lu}\p{L}+/gu)].map(m => m[0]).filter(w => w !== 'I'));
export function doubts(text, version, passages, around = '') {
  const notes = [], mine = wordsOf(version), RUN = 5;
  for (const passage of passages) {
    const theirs = ` ${wordsOf(passage).join(' ')} `, at = mine.findIndex((_, i) => i + RUN <= mine.length && theirs.includes(` ${mine.slice(i, i + RUN).join(' ')} `));
    if (at >= 0) { notes.push(`Uses words from a sample: “${mine.slice(at, at + RUN).join(' ')}”`); break; }
  }
  const has = (where, w) => wordsOf(where).some(x => x.replace(/'s?$/, '') === w.toLowerCase());
  const lost = [...names(text), ...text.match(/\d+/g) ?? []].filter(w => !has(version, w)), added = [...names(version), ...version.match(/\d+/g) ?? []].filter(w => !has(text + ' ' + around, w));
  if (lost.length) notes.push(`Leaves out ${[...new Set(lost)].join(', ')}`);
  if (added.length) notes.push(`Adds ${[...new Set(added)].join(', ')}`);
  return notes;
}

export async function describe({ passages }, signal) {
  if (!Array.isArray(passages) || !passages.some(p => typeof p === 'string' && p.trim())) throw new UserError('Add a sample first.', 400);
  const { about } = await ask(CAREFUL, 'Describe the writing style of these samples so that another writer could follow it: sentence length and shape, rhythm, word choice, distance from the characters, what the narrator pays attention to. At most four short sentences. Describe only the style, not the story, and name no people or places.',
    passages.map(p => string(p, 1200)).slice(0, 4).join('\n---\n'), { type: 'object', properties: { about: { type: 'string' } }, required: ['about'] }, { signal, temperature: 0.3, length: 300 });
  return { about: about.trim() };
}

/* ---------- What the writer has kept: own words, ignored mistakes, own styles ---------- */
const FILE = join(process.env.DATA_DIR ?? join(import.meta.dirname, 'data'), 'writing.json');
async function settings() {
  try { return { dictionary: [], ignored: [], styles: [], ...JSON.parse(await readFile(FILE, 'utf8')) }; }
  catch (e) { if (e.code === 'ENOENT') return { dictionary: [], ignored: [], styles: [] }; throw e; }
}
let queue = Promise.resolve();
const change = job => { const run = queue.then(async () => {
  const now = await settings(), answer = job(now);
  await writeFile(`${FILE}.new`, JSON.stringify(now)); await rename(`${FILE}.new`, FILE);
  return answer ?? {};
}); queue = run.catch(() => {}); return run; };

export const kept = async () => ({ ...await settings(), ready: STYLES.map(({ id, name }) => ({ id, name })) });
export const keep = ({ list: name, value }) => {
  if (!['dictionary', 'ignored'].includes(name) || !string(value, 500).trim()) throw new UserError('That could not be saved.', 400);
  return change(now => { if (!now[name].includes(value)) now[name].push(value); });
};
export const saveStyle = ({ id, name, about, passages }) => {
  if (typeof name !== 'string' || !name.trim() || typeof about !== 'string' || !Array.isArray(passages)) throw new UserError('Give the style a name first.', 400);
  const style = { name: name.trim().slice(0, 80), about: string(about, 1500).trim(), passages: passages.map(p => string(p, 1200).trim()).filter(Boolean).slice(0, 4) };
  if (!style.about && !style.passages.length) throw new UserError('Describe the style, or add at least one sample.', 400);
  return change(now => { const old = now.styles.find(s => s.id === id); if (old) return Object.assign(old, style); const made = { id: randomUUID(), ...style }; now.styles.push(made); return made; });
};
export const removeStyle = ({ id }) => change(now => { now.styles = now.styles.filter(s => s.id !== id); });
