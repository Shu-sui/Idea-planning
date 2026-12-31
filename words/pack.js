// Shrinks Open English WordNet to: words = { word: { part: [meaning ids] } }, forms = { irregular form: [base words] }, meanings = [[definition, members, related ids]]
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
const [dir, out] = process.argv.slice(2), read = f => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')), files = readdirSync(dir).filter(f => f.endsWith('.json'));
const plain = w => /^[a-z][a-z' -]*$/.test(w), ids = new Map(), meanings = [], raw = [];
for (const f of files.filter(f => /^(noun|verb|adj|adv)\./.test(f))) for (const [id, s] of Object.entries(read(f))) { const members = s.members.filter(plain); if (!members.length) continue; ids.set(id, meanings.length); meanings.push([s.definition?.[0] ?? '', members, []]); raw.push(s); }
raw.forEach((s, i) => { meanings[i][2] = [...s.similar ?? [], ...(s.partOfSpeech === 'v' ? s.hypernym ?? [] : [])].map(x => ids.get(x)).filter(x => x !== undefined); });
const words = {}, forms = {};
for (const f of files.filter(f => f.startsWith('entries'))) for (const [word, parts] of Object.entries(read(f))) { if (!plain(word)) continue;
  for (const [p, entry] of Object.entries(parts)) { const part = { n: 'n', v: 'v', a: 'a', s: 'a', r: 'r' }[p[0]], list = (entry.sense ?? []).map(s => ids.get(s.synset)).filter(x => x !== undefined); if (!part || !list.length) continue;
    ((words[word] ??= {})[part] ??= []).push(...list); for (const form of entry.form ?? []) if (form !== word && !(forms[form] ??= []).includes(word)) forms[form].push(word); } }
const gz = gzipSync(JSON.stringify({ words, forms, meanings }), { level: 9 }); writeFileSync(out, gz);
console.log(Object.keys(words).length, 'words', meanings.length, 'meanings', (gz.length / 1e6).toFixed(1), 'MB');
