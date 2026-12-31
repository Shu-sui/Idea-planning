// Strings between ideas. Like the arrows in Vensim, you bend one by taking hold of it anywhere and pulling.
// A bend is saved relative to the two ends, so a string keeps its shape when an idea is moved.
export const bendOf = (a, b, c) => {
  const dx = b.x - a.x, dy = b.y - a.y, n = dx * dx + dy * dy || 1, x = c.x - (a.x + b.x) / 2, y = c.y - (a.y + b.y) / 2;
  return { along: (x * dx + y * dy) / n, across: (y * dx - x * dy) / n };
};
export const bent = (a, b, { along, across }) => {
  const dx = b.x - a.x, dy = b.y - a.y;
  return { x: (a.x + b.x) / 2 + along * dx - across * dy, y: (a.y + b.y) / 2 + along * dy + across * dx };
};
// Where the line from the middle of a box to c leaves the box.
export const edge = (box, c) => {
  const x = c.x - box.x, y = c.y - box.y, k = Math.min(box.w / 2 / Math.abs(x), box.h / 2 / Math.abs(y));
  return k < 1 ? { x: box.x + x * k, y: box.y + y * k } : { x: box.x, y: box.y };
};
const middle = (s, c, e) => ({ x: s.x / 4 + c.x / 2 + e.x / 4, y: s.y / 4 + c.y / 2 + e.y / 4 });
const shift = (p, by) => ({ x: p.x + by.x, y: p.y + by.y });

const svg = (tag, attributes) => { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v); return el; };
const NEW = { along: 0, across: 0.2 };

export function openStrings(mind, host, { place, onMenu, onEmpty, cut }) {
  const all = new Map(), overlay = svg('svg', { class: 'strings', overflow: 'visible' }), dot = document.createElement('div');
  dot.className = 'connect'; dot.title = 'Drag to another idea to connect them';
  const topic = id => host.querySelector(`[data-nodeid="me${CSS.escape(id)}"]`);
  const box = el => {
    let x = el.offsetWidth / 2, y = el.offsetHeight / 2;
    for (let up = el; up && up !== mind.nodes; up = up.offsetParent) { x += up.offsetLeft; y += up.offsetTop; }
    return { x, y, w: el.offsetWidth, h: el.offsetHeight };
  };
  const at = e => { const r = mind.nodes.getBoundingClientRect(); return { x: (e.clientX - r.left) / mind.scaleVal, y: (e.clientY - r.top) / mind.scaleVal }; };
  const did = (name, target) => mind.bus.fire('operation', { name, target });
  const link = (from, to, extra) => ({ id: mind.generateNewObj().id, label: '', from, to, style: { stroke: 'var(--soft)', strokeWidth: 2, strokeDasharray: 'none', labelColor: 'var(--ink)' }, ...extra });

  /* ---------- Drawing ---------- */
  const { linkDiv, generateMainBranch, generateSubBranch } = mind;
  // The library's own line from a branch to its parent, bent if the person has bent it.
  function treeLine(el, d, by) {
    const node = el.nodeObj, n = d.match(/-?\d+(\.\d+)?(e-?\d+)?/g).map(Number), under = d.match(/ H .*/)?.[0] ?? '';
    if (under) n.pop();
    const s = { x: n[0], y: n[1] }, e = { x: n.at(-2), y: n.at(-1) }, bend = node.metadata?.bend, c = bend && bent(s, e, bend);
    const mid = c ? middle(s, c, e) : n.length === 6 ? middle(s, { x: n[2], y: n[3] }, e) : { x: (n[0] + 3 * n[2] + 3 * n[4] + n[6]) / 8, y: (n[1] + 3 * n[3] + 3 * n[5] + n[7]) / 8 };
    const path = c ? `M ${s.x} ${s.y} Q ${c.x} ${c.y} ${e.x} ${e.y}${under}` : d;
    all.set(`tree ${node.id}`, { a: shift(s, by), b: shift(e, by), s: shift(s, by), e: shift(e, by), mid: shift(mid, by), local: mid, path, by, el, isBent: Boolean(bend),
      bend: value => { node.metadata = { ...node.metadata, bend: value }; }, done: () => did('reshapeNode', node) });
    return path;
  }
  function aimLinks() {
    for (const arrow of mind.arrows) {
      const from = topic(arrow.from), to = topic(arrow.to);
      if (!from || !to) continue; // folded away
      const a = box(from), b = box(to), c = bent(a, b, arrow.metadata?.bend ?? NEW), s = edge(a, c), e = edge(b, c);
      const lean = (p, box) => ({ x: p.x + (c.x - p.x) * 2 / 3 - box.x, y: p.y + (c.y - p.y) * 2 / 3 - box.y });
      arrow.delta1 = lean(s, a); arrow.delta2 = lean(e, b);
      all.set(`link ${arrow.id}`, { a, b, s, e, mid: middle(s, c, e), arrow, bend: value => { arrow.metadata = { ...arrow.metadata, bend: value }; }, done: () => did('reshapeArrow', arrow) });
    }
  }
  const handle = p => svg('circle', { cx: p.x, cy: p.y, r: 6, class: 'string-dot' });
  // Everything is redrawn each time, because an idea that moves can have strings anywhere.
  mind.linkDiv = () => {
    const picked = mind.currentArrow?.arrowObj.id;
    if (picked) mind.unselectArrow();
    place(); all.clear(); aimLinks();
    // The library asks for the lines in this order, without saying which branch each one belongs to.
    const queue = [...mind.map.querySelectorAll('.me-main .me-tpc')];
    mind.generateMainBranch = p => { const el = queue.shift(), d = generateMainBranch.call(mind, p); return el.nodeObj.metadata?.at ? '' : treeLine(el, d, { x: 0, y: 0 }); };
    mind.generateSubBranch = p => { const el = queue.shift(), main = el.closest('.me-main > .me-wrapper'); return treeLine(el, generateSubBranch.call(mind, p), { x: main.offsetLeft, y: main.offsetTop }); };
    linkDiv.call(mind);
    overlay.replaceChildren(...[...all].filter(([, s]) => s.path).map(([key, s]) => {
      const g = svg('g', { 'data-string': key, transform: `translate(${s.by.x} ${s.by.y})` });
      g.append(svg('path', { d: s.path, fill: 'none', stroke: 'transparent', 'stroke-width': 14 }), handle(s.local));
      return g;
    }));
    for (const g of mind.arrowSvg.children) { const key = `link ${g.arrowObj.id}`; g.dataset.string = key; g.append(handle(all.get(key).mid)); }
    mind.nodes.append(overlay, dot);
    if (picked) { const g = mind.arrowSvg.querySelector(`[data-linkid="${CSS.escape(picked)}"]`); if (g) mind.selectArrow(g); }
    light(); showDot();
  };

  /* ---------- Choosing ---------- */
  let chosen = null;
  const light = () => { for (const g of host.querySelectorAll('[data-string]')) g.classList.toggle('on', g.dataset.string === chosen); };
  const choose = key => {
    if (key) mind.clearSelection();
    chosen = key;
    const g = key?.startsWith('link') && host.querySelector(`[data-string="${CSS.escape(key)}"]`);
    if (g) mind.selectArrow(g);
    light();
  };
  const keyAt = el => {
    const label = el.closest?.('.svg-label[data-type=arrow]');
    return label ? `link ${label.dataset.svgId.slice(2)}` : el.closest?.('[data-string]')?.dataset.string;
  };
  function showDot() {
    const [el] = mind.currentNodes;
    dot.hidden = mind.currentNodes.length !== 1 || !el.isConnected || Boolean(host.querySelector('#input-box'));
    if (dot.hidden) return;
    const b = box(el);
    dot.style.left = `${b.x}px`; dot.style.top = `${b.y + b.h / 2 + 13}px`;
  }

  mind.createArrow = (from, to, extra) => {
    const a = from?.nodeObj.id, b = to.nodeObj.id;
    if (!a || a === b || mind.arrows.some(l => l.from === a && l.to === b)) return;
    const arrow = link(a, b, extra);
    mind.arrows.push(arrow); mind.linkDiv(); did('createArrow', arrow);
    choose(`link ${arrow.id}`);
  };
  const straighten = key => { all.get(key).bend(key.startsWith('link') ? { along: 0, across: 0 } : undefined); mind.linkDiv(); all.get(key).done(); };
  const label = key => mind.editArrowLabel(host.querySelector(`.topiclinks [data-string="${CSS.escape(key)}"]`));
  function menu(e, key) {
    choose(key);
    const { arrow, el, isBent } = all.get(key), change = patch => { mind.reshapeArrow(arrow, patch); mind.linkDiv(); };
    onMenu(e, 'string', arrow ? [
      [arrow.label ? 'Change label' : 'Add a label', () => label(key)],
      ...arrow.label ? [['Remove label', () => change({ label: '' })]] : [],
      ['Colour', at => onMenu(at, 'pickColour', tone => change({ style: { stroke: tone ? `var(--${tone})` : 'var(--soft)' } }))],
      [arrow.bidirectional ? 'Arrow one way' : 'Arrow both ways', () => change({ bidirectional: !arrow.bidirectional })],
      ['Make it straight', () => straighten(key)], ['Remove string', () => { mind.removeArrow(); choose(null); }],
    ] : [...isBent ? [['Undo the bend', () => straighten(key)]] : [], ['Disconnect', () => cut(el)]]);
  }

  /* ---------- Pulling and connecting. These run before the library sees the event. ---------- */
  let pull = null, target = null;
  const aim = el => { target?.classList.remove('target'); target = el; target?.classList.add('target'); };
  const topicAt = e => document.elementFromPoint(e.clientX, e.clientY)?.closest('.me-tpc');
  const stop = () => { pull?.line?.remove(); aim(null); pull = null; };
  host.addEventListener('pointerdown', e => {
    const key = keyAt(e.target);
    if (e.button !== 0) return;
    if (e.target === dot) { pull = { from: mind.currentNodes[0], line: svg('path', { class: 'new-string', fill: 'none' }) }; overlay.append(pull.line); }
    else if (key) { choose(key); const p = at(e), { mid } = all.get(key); pull = { key, start: p, grip: { x: mid.x - p.x, y: mid.y - p.y } }; }
    else return choose(null);
    e.stopPropagation();
    mind.container.setPointerCapture(e.pointerId);
  }, true);
  host.addEventListener('pointermove', e => {
    if (!pull) return;
    e.stopPropagation();
    const p = at(e);
    if (pull.from) {
      const a = box(pull.from), over = topicAt(e);
      aim(over !== pull.from ? over : null);
      const c = bent(a, p, NEW), s = edge(a, c);
      pull.line.setAttribute('d', `M ${s.x} ${s.y} Q ${c.x} ${c.y} ${p.x} ${p.y}`);
      return;
    }
    if (!pull.moved && Math.hypot(p.x - pull.start.x, p.y - pull.start.y) * mind.scaleVal < 3) return;
    pull.moved = true;
    const { a, b, s, e: end, bend } = all.get(pull.key), mid = shift(p, pull.grip);
    bend(bendOf(a, b, { x: 2 * mid.x - (s.x + end.x) / 2, y: 2 * mid.y - (s.y + end.y) / 2 }));
    mind.linkDiv();
  }, true);
  host.addEventListener('pointerup', e => {
    if (!pull) return;
    e.stopPropagation();
    const { from, key, moved } = pull, to = target, over = topicAt(e);
    stop();
    if (moved) all.get(key).done();
    if (to) mind.createArrow(from, to);
    else if (from && !over && document.elementFromPoint(e.clientX, e.clientY) !== dot) onEmpty(e, from);
  }, true);
  host.addEventListener('pointercancel', () => { if (pull?.moved) all.get(pull.key).done(); stop(); }, true);
  host.addEventListener('dblclick', e => { const key = keyAt(e.target) ?? (mind.currentArrow && chosen); if (key?.startsWith('link')) { e.stopPropagation(); label(key); } }, true);
  host.addEventListener('keydown', e => {
    if (e.key !== 'Delete' && e.key !== 'Backspace' || !chosen?.startsWith('tree') || !all.has(chosen) || e.target.id === 'input-box') return;
    e.preventDefault(); e.stopPropagation();
    cut(all.get(chosen).el); choose(null);
  }, true);

  return { box, at, link, keyAt, menu, showDot, topic };
}
