// Synonyms from Open English WordNet, put in the same form as the word that was clicked: walked gives strolled, not stroll.
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import nlp from 'compromise';

let book;
const open = () => book ??= readFile(new URL('words/wordnet.json.gz', import.meta.url)).then(gz => JSON.parse(gunzipSync(gz))).catch(e => { book = null; throw e; });
const own = (object, key) => Object.hasOwn(object, key) ? object[key] : undefined;

// American spelling: traveled, not travelled.
const american = w => w.replace(/^((?:un)?(?:travel|cancel|label|model|signal|quarrel|level|marvel|counsel|fuel|shovel|tunnel|channel|funnel|total|pedal|rival|equal|unravel))l(ed|ing)$/, '$1$2');
const FORMS = {
  v: w => { const { FutureTense, ...forms } = nlp(w).tag('Infinitive').verbs().conjugate()[0] ?? {}; return { ...Object.fromEntries(Object.entries(forms).map(([k, v]) => [k, american(v)])), Infinitive: w }; },
  n: w => { const [head, tail] = w.split(/(?= of )/); return { Singular: w, Plural: nlp(head).tag('Singular').nouns().toPlural().text() + (tail ?? '') }; },
  a: w => {
    if (!/^(?:[^aeiouy]*[aeiouy]+[^aeiouy]*e?|.*[^aeiou]y)$/.test(w)) return { Adjective: w, Comparative: `more ${w}`, Superlative: `most ${w}` };
    const { Comparative, Superlative } = nlp(w).tag('Adjective').adjectives().conjugate()[0] ?? {};
    return { Adjective: w, Comparative, Superlative };
  },
  r: w => ({ Adverb: w }),
};
// Small words that hold a sentence together. The dictionary only knows them as something else: he is helium.
const SMALL = new Set('a an i he it us me my in on at as or so no by to of if am is are was were be been being do does did has have had who will would can could may might must shall should not and but the'.split(' '));
const PARTS = { v: 'verb', n: 'noun', a: 'adjective', r: 'adverb' };

function stems(word) {
  const cut = [];
  for (const end of ['ies', 'ied', 'ier', 'iest']) if (word.endsWith(end)) cut.push(word.slice(0, -end.length) + 'y');
  for (const end of ['s', 'es', 'd', 'ed', 'ing', 'r', 'er', 'st', 'est']) if (word.endsWith(end)) {
    const stem = word.slice(0, -end.length);
    cut.push(stem, stem + 'e');
    if (/([a-z])\1$/.test(stem)) cut.push(stem.slice(0, -1));
  }
  return cut;
}
// What the word is in this sentence, so that its own part of speech comes first.
function partIn(before, word, after) {
  const mark = nlp(`${before}${word}${after}`).terms().json({ offset: true }).map(t => t.terms[0]).find(t => t.offset?.start <= before.length && t.offset.start + t.offset.length > before.length);
  const tags = mark?.tags ?? [];
  return tags.includes('Verb') ? 'v' : tags.includes('Adverb') ? 'r' : tags.includes('Adjective') ? 'a' : tags.includes('Noun') ? 'n' : null;
}

export async function synonyms({ before = '', word = '', after = '' }) {
  const { words, forms, meanings } = await open();
  const lower = american(String(word).toLowerCase().replaceAll('’', "'")), likely = partIn(String(before), String(word), String(after));
  const groups = [];
  let known = false;
  if (SMALL.has(lower)) return { groups, known };
  for (const base of new Set([lower, ...own(forms, lower) ?? [], ...stems(lower)])) for (const [part, ids] of Object.entries(own(words, base) ?? {})) {
    const form = Object.entries(FORMS[part](base)).find(([, w]) => w === lower)?.[0];
    if (!form) continue;
    known = true;
    const fit = w => { const [first, ...rest] = w.split(' '); return [form === 'Infinitive' || form === 'Singular' || !FORMS[part](first)[form] ? first : FORMS[part](first)[form], ...rest].join(' '); };
    // A noun of several words changes at its end, not at its start.
    const fitted = w => part === 'n' && form === 'Plural' ? FORMS.n(w).Plural : fit(w);
    for (const id of new Set(ids)) {
      const [means, members, related] = meanings[id], near = related.flatMap(r => meanings[r][1]);
      const list = [...new Set([...members, ...near])].filter(w => w !== base).slice(0, 10).map(fitted).filter(w => w && w !== lower);
      if (list.length) groups.push({ part: PARTS[part], likely: part === likely, means, words: [...new Set(list)] });
    }
  }
  groups.sort((a, b) => b.likely - a.likely);
  return { groups: groups.slice(0, 8), known };
}
