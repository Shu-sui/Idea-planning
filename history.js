// Every idea as a flat list of parts, so two versions can be compared whatever kind of idea it is.
function parts({ type, title, tags, content }) {
  const list = [{ id: 'title', text: `Title: ${title}` }];
  if (tags.length) list.push({ id: 'tags', text: `Tags: ${tags.join(', ')}` });
  const add = (id, text, ...look) => list.push({ id, text: text || '(no text)', look: JSON.stringify(look) });
  if (type === 'map') {
    const walk = (n, parent) => { add(n.id, n.topic, parent, n.icons?.[0], n.image?.url, n.branchColor, n.metadata?.links, Boolean(n.metadata?.at)); names.set(n.id, n.topic); (n.children ?? []).forEach(c => walk(c, n.id)); }, names = new Map();
    walk(content.nodeData);
    for (const a of content.arrows ?? []) add(a.id, `String from ${names.get(a.from)} to ${names.get(a.to)}${a.label && `: ${a.label}`}`, a.style, a.bidirectional);
  } else if (type === 'table') {
    for (const c of content.columns) add(c.field, `Column ${c.title}`);
    for (const row of content.rows) for (const c of content.columns) { const v = row[c.field]; if (v) add(`${row.id} ${c.field}`, v.text, v.icon, v.image?.url, v.tone, v.links); }
  } else {
    const seen = {};
    for (const line of content.text.split('\n').filter(l => l.trim())) add(`${line} ${seen[line] = (seen[line] ?? 0) + 1}`, line);
    for (const l of content.links ?? []) add(l.url, `Link: ${l.title}`);
  }
  for (const p of content.pictures ?? []) add(p.id, 'A picture in the empty space', p);
  return new Map(list.map(p => [p.id, p]));
}

export function compare(before, after) {
  const old = before ? parts(before) : new Map(), now = parts(after), result = { added: [], removed: [], changed: [], restyled: [] };
  for (const [id, p] of now) {
    const was = old.get(id);
    if (!was) result.added.push(p.text);
    else if (was.text !== p.text) result.changed.push([was.text, p.text]);
    else if (was.look !== p.look) result.restyled.push(p.text);
  }
  for (const [id, p] of old) if (!now.has(id)) result.removed.push(p.text);
  return result;
}
