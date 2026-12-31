import MindElixir from '/lib/mind.js';
import { en } from '/lib/mind-words.js';
import { freePictures } from '/pictures.js';
import { openStrings } from '/strings.js';

const theme = {
  name: 'boards',
  palette: ['#d0533f', '#c98a1b', '#4f9150', '#1d8f94', '#4478c4', '#9560a8'],
  cssVar: {
    '--main-color': 'var(--ink)', '--main-bgcolor': 'var(--sheet)', '--main-bgcolor-transparent': 'var(--sheet)', '--color': 'var(--ink)', '--bgcolor': 'var(--ground)',
    '--selected': 'var(--accent)', '--accent-color': 'var(--accent)', '--root-color': 'var(--ground)', '--root-bgcolor': 'var(--ink)', '--root-border-color': 'var(--ink)',
    '--root-radius': '14px', '--main-radius': '10px', '--topic-padding': '4px 6px', '--panel-color': 'var(--ink)', '--panel-bgcolor': 'var(--sheet)', '--panel-border-color': 'var(--line)',
  },
};

const BRANCHES = 'application/x-idea-branches';
export const newMap = title => ({ nodeData: MindElixir.new(title).nodeData, direction: MindElixir.SIDE });

export async function openMap(host, content, { onChange, onSelect, onMenu }) {
  host.className = 'map-host';
  const mind = new MindElixir({
    el: host, direction: content.direction ?? MindElixir.SIDE, theme, toolBar: false, newTopicName: 'New idea', overflowHidden: false,
    mouseSelectionButton: 2, // the right button draws a selection box, so the left one is free to move the map
    contextMenu: { locale: { ...en, addChild: 'Add branch', addParent: 'Add branch above', addSibling: 'Add beside', removeNode: 'Delete', link: 'Connect to…', linkBidirectional: 'Connect both ways', summary: 'Bracket with a label', clickTips: 'Click the idea to connect to' }, focus: false, link: true,
      extend: [['Icon', 'icon'], ['Picture', 'picture'], ['Colour', 'colour'], ['Web link', 'link']].map(([name, what]) => ({ name, onclick: e => { host.querySelector('.context-menu').hidden = true; onMenu(e, what); } })).concat({ name: 'Disconnect', onclick: () => { host.querySelector('.context-menu').hidden = true; loosen(mind.currentNodes); } }) },
    before: {
      // Beside or above an idea that stands alone, a new one stands alone too.
      insertSibling(type, el = mind.currentNode, node) {
        const at = !node && el && spotOf(el);
        if (at) addLoose({ x: at.x, y: at.y + (type === 'before' ? -60 : 60) });
        return !at;
      },
      insertParent(el = mind.currentNode, node) {
        const at = !node && el && spotOf(el);
        if (at) { setSpot(el.nodeObj); mind.insertParent(el, { ...mind.generateNewObj(), metadata: { at } }).then(() => mind.beginEdit()); }
        return !at;
      },
      // Dropped onto a branch, an idea joins it. Its own line then replaces a string between the two.
      moveNodesIn(from, to) { join(from, to.nodeObj.id); return true; },
      moveNodesBefore(from, to) { join(from, to.nodeObj.parent?.id, spotOf(to), -60); return true; },
      moveNodesAfter(from, to) { join(from, to.nodeObj.parent?.id, spotOf(to), 60); return true; },
      removeNodes(els) {
        const gone = new Set(), walk = n => { gone.add(n.id); n.children?.forEach(walk); };
        els.forEach(el => el.nodeObj.parent && walk(el.nodeObj));
        mind.arrows = mind.arrows.filter(a => !gone.has(a.from) && !gone.has(a.to));
        return true;
      },
    },
  });

  /* ---------- Ideas that stand alone ---------- */
  // They are branches of the centre for the library, with a place of their own and no line. The place counts from the middle of the centre.
  const spotOf = el => el.nodeObj.parent && !el.nodeObj.parent.parent ? el.nodeObj.metadata?.at : undefined;
  const setSpot = (node, at) => { node.metadata = { ...node.metadata, at, bend: undefined }; };
  const mains = () => [...mind.map.querySelectorAll('.me-main > .me-wrapper')];
  const place = () => {
    for (const w of mind.map.querySelectorAll('.loose')) { w.classList.remove('loose'); w.style.left = w.style.top = ''; }
    const loose = mains().filter(w => spotOf(w.firstChild.firstChild));
    loose.forEach(w => w.classList.add('loose'));
    // The library counts the branches on each side to keep them even. Those standing alone are on neither.
    for (const side of mind.map.querySelectorAll('.me-main')) Object.defineProperty(side, 'childElementCount', { configurable: true, get: () => side.querySelectorAll(':scope > .me-wrapper:not(.loose)').length });
    // Measure them all before moving any: measuring after each move makes the browser lay out the whole map again.
    const centre = strings.box(root()), spots = loose.map(w => {
      const el = w.firstChild.firstChild, at = spotOf(el), now = strings.box(el);
      return [w.offsetLeft + centre.x + at.x - now.x, w.offsetTop + centre.y + at.y - now.y];
    });
    loose.forEach((w, i) => { w.style.left = `${spots[i][0]}px`; w.style.top = `${spots[i][1]}px`; });
  };
  const strings = openStrings(mind, host, { place, onMenu, onEmpty: (e, from) => addLoose(spotAt(e), null, from), cut: el => loosen([el]) });
  const fromCentre = p => { const c = strings.box(root()); return { x: p.x - c.x, y: p.y - c.y }; };
  const spotAt = e => fromCentre(strings.at(e));
  const middle = () => { const r = host.getBoundingClientRect(); return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; };
  // Only the topmost of the given branches: the rest move along inside them.
  const topmost = els => { const nodes = els.map(el => el.nodeObj), inside = n => n.parent && (nodes.includes(n.parent) || inside(n.parent)); return els.filter(el => el.nodeObj.parent && !inside(el.nodeObj)); };

  function addLoose(at, nodes, from) {
    const fresh = n => ({ ...n, id: mind.generateNewObj().id, children: n.children?.map(fresh) });
    const made = (nodes?.map(fresh) ?? [mind.generateNewObj()]).map((n, i) => ({ ...n, direction: MindElixir.RIGHT, metadata: { ...n.metadata, bend: undefined, at: { x: at.x, y: at.y + i * 60 } } }));
    (mind.nodeData.children ??= []).push(...made);
    if (from) mind.arrows.push(strings.link(from.nodeObj.id, made[0].id));
    mind.refresh();
    mind.bus.fire('operation', { name: 'copyNodes', target: made });
    mind.selectNodes(made.map(n => find(n.id)));
    if (!nodes) mind.beginEdit(find(made[0].id));
  }
  // Take branches out of the tree and leave them where they are, or moved by some distance. With a string they stay connected.
  function loosen(els, by = { x: 0, y: 0 }, withString) {
    const was = root().getBoundingClientRect(), moved = topmost(els).map(el => {
      const node = el.nodeObj, p = strings.box(el), colour = el.closest('.me-main > .me-wrapper').querySelector('.me-tpc').style.borderColor;
      return { node, parent: node.parent, loose: Boolean(spotOf(el)), colour, left: el.closest('.lhs'), at: { x: p.x + by.x, y: p.y + by.y } };
    }).filter(m => withString || !m.loose);
    if (!moved.length) return;
    const places = moved.map(m => fromCentre(m.at));
    moved.forEach(({ node, parent, loose, colour, left }, i) => {
      if (!loose) {
        parent.children.splice(parent.children.indexOf(node), 1);
        if (!parent.children.length) delete parent.children;
        (mind.nodeData.children ??= []).push(node);
        node.direction = left ? MindElixir.LEFT : MindElixir.RIGHT; node.branchColor ??= colour;
        if (withString) { const string = strings.link(parent.id, node.id); string.style.stroke = node.branchColor; mind.arrows.push(string); }
      }
      setSpot(node, places[i]);
    });
    mind.refresh();
    // Taking a branch out makes the tree smaller. Keep the centre where it was on the screen.
    const now = root().getBoundingClientRect();
    mind.move(was.left - now.left, was.top - now.top);
    mind.bus.fire('operation', { name: 'moveNodesIn', target: moved.map(m => m.node) });
    mind.selectNodes(moved.map(m => find(m.node.id)));
  }
  function join(els, parent, beside, step) {
    topmost(els).forEach((el, i) => setSpot(el.nodeObj, beside && { x: beside.x, y: beside.y + step * (i + 1) }));
    if (beside) return;
    const ids = els.map(el => el.nodeObj.id);
    mind.arrows = mind.arrows.filter(a => !(ids.includes(a.from) && a.to === parent || ids.includes(a.to) && a.from === parent));
  }

  // The library lets you move the map only as far as the tree reaches. Count everything that stands beside it too.
  const move = mind.move, reach = () => {
    const r = [mind.nodes, ...host.querySelectorAll('.loose .me-tpc, .free')].map(el => el.getBoundingClientRect());
    return { left: Math.min(...r.map(b => b.left)), top: Math.min(...r.map(b => b.top)), right: Math.max(...r.map(b => b.right)), bottom: Math.max(...r.map(b => b.bottom)) };
  };
  mind.move = (dx, dy, smooth) => move.call({ map: mind.map, scaleVal: mind.scaleVal, bus: mind.bus, container: mind.container, nodes: { getBoundingClientRect: reach } }, dx, dy, smooth);
  const root = () => mind.findEle(mind.nodeData.id);

  const failed = await mind.init({ ...structuredClone(content), theme });
  if (failed) throw failed;

  const find = id => { try { return mind.findEle(id); } catch { throw new Error('That branch is folded away or deleted. Select it again.'); } };
  const changed = () => { onChange(); onSelect(); };
  const remove = () => { const gone = mind.currentNodes.filter(n => n !== root()); if (gone.length) mind.removeNodes(gone); };
  for (const event of ['operation', 'changeDirection']) mind.bus.addListener(event, op => { if (op?.name !== 'beginEdit') changed(); setTimeout(() => mind.el && strings.showDot()); });
  // The library reports a selection before it has finished updating it.
  for (const event of ['selectNodes', 'selectNewNode', 'unselectNodes']) mind.bus.addListener(event, () => setTimeout(() => { if (mind.el) { strings.showDot(); onSelect(); } }));
  mind.container.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)) setTimeout(changed); if (e.key === 'Escape') mind.clearSelection(); });
  mind.container.setAttribute('aria-label', 'Mind map');

  // Each menu is only about what was clicked: a branch, a string or the empty space.
  mind.bus.addListener('showContextMenu', e => {
    const string = strings.keyAt(e.target), el = e.target.closest('.me-tpc');
    if (string) return strings.menu(e, string);
    if (!el) return e.target.closest('.svg-label, .me-group, .summary') ? undefined : onMenu(e, 'empty');
    for (const id of ['cm-up', 'cm-down', 'Disconnect']) if (spotOf(el) || !el.nodeObj.parent) host.querySelector(`[id="${id}"]`).className = 'disabled'; else host.querySelector(`[id="${id}"]`).className = '';
  });
  // The menu key on the keyboard, which the library ignores.
  host.addEventListener('contextmenu', e => {
    if (e.button === 2 || e.target.closest('.free')) return;
    const el = mind.currentNodes[0], r = el?.getBoundingClientRect();
    if (el) mind.bus.fire('showContextMenu', { target: el, clientX: r.left + r.width / 2, clientY: r.bottom }); else onMenu(middle(), 'empty');
  });
  host.addEventListener('dblclick', e => { if (e.target === mind.container) addLoose(spotAt(e)); });

  // An idea that stands alone follows the pointer. A branch of the tree dropped on empty space stays there, on a string.
  let held = null, lastPress = null;
  host.addEventListener('pointerdown', e => { lastPress = e.target === mind.container ? spotAt(e) : null; }, true);
  host.addEventListener('pointerdown', e => {
    if (e.button || !mind.dragged || !e.target.closest('.me-tpc')) return;
    const els = topmost(mind.dragged), loose = els.length > 0 && els.every(spotOf);
    held = { els, loose, from: strings.at(e), x: e.clientX, y: e.clientY, home: e.target.closest('.me-tpc').getBoundingClientRect(), spots: els.map(spotOf) };
  });
  const shifted = e => { const p = strings.at(e); return { x: p.x - held.from.x, y: p.y - held.from.y }; };
  const follow = by => { held.els.forEach((el, i) => { el.nodeObj.metadata.at = { x: held.spots[i].x + by.x, y: held.spots[i].y + by.y }; }); mind.linkDiv(); };
  host.addEventListener('pointermove', e => {
    if (!held || !held.moved && Math.hypot(e.clientX - held.x, e.clientY - held.y) <= 5) return;
    if (!held.moved && held.loose) { host.classList.add('moving'); held.els.forEach(el => el.closest('.me-wrapper').classList.add('held')); }
    held.moved = true;
    if (held.loose) follow(shifted(e));
  });
  const release = () => { host.classList.remove('moving'); held?.els.forEach(el => el.closest('.me-wrapper')?.classList.remove('held')); held = null; };
  host.addEventListener('pointerup', e => {
    if (!held?.moved) return release();
    const { els, loose, home } = held, by = shifted(e), joining = host.querySelector('.insert-preview'), under = document.elementFromPoint(e.clientX, e.clientY);
    const nearHome = e.clientX > home.left && e.clientX < home.right && e.clientY > home.top && e.clientY < home.bottom;
    release();
    if (joining) return;
    // After the library has finished its own drag.
    setTimeout(() => {
      if (under?.closest('.me-tpc') === root()) mind.moveNodesIn(els, root());
      else if (loose) mind.bus.fire('operation', { name: 'reshapeNode', target: els[0].nodeObj });
      else if (!nearHome && host.contains(under)) loosen(els, by, true);
    });
  }, true);
  host.addEventListener('pointercancel', () => { if (held?.moved && held.loose) follow({ x: 0, y: 0 }); release(); }, true);

  // Ctrl and the left button draw a selection box too. The library allows one button for that, so it is swapped for this press only.
  mind.selection._options.behaviour.triggers = [2, 0];
  host.addEventListener('pointerdown', e => {
    if (e.button || !(e.ctrlKey || e.metaKey) || e.target !== mind.container) return;
    if (mind.currentArrow || mind.currentSummary || mind.currentGroup) mind.clearSelection(); // or Delete would remove that instead
    mind.mouseSelectionButton = 0;
  }, true);
  host.addEventListener('pointerdown', () => { mind.mouseSelectionButton = 2; });

  // A plain click on one of several selected branches keeps only that one.
  let pressed;
  host.addEventListener('pointerdown', e => { pressed = [e.clientX, e.clientY]; }, true);
  host.addEventListener('click', e => {
    const el = e.target.closest('.me-tpc'), moved = Math.hypot(e.clientX - pressed?.[0], e.clientY - pressed?.[1]) > 4;
    if (el && !moved && !e.ctrlKey && !e.metaKey && mind.currentNodes.length > 1) { mind.clearSelection(); mind.selectNode(el); }
  });

  // Our own clipboard form, so that pasting a branch elsewhere gives plain words instead of code.
  // A clipboard event can report the last selected text instead of the picture that has the focus.
  const typing = e => e.target.closest?.('#input-box') || document.activeElement.closest('.free');
  const copy = e => {
    const picked = mind.currentNodes.map(n => n.nodeObj), inside = n => n.parent && (picked.includes(n.parent) || inside(n.parent));
    const nodes = picked.filter(n => !inside(n));
    if (typing(e) || !nodes.length) return;
    const outline = (n, depth) => [`${'\t'.repeat(depth)}${n.topic}`, ...(n.children ?? []).map(c => outline(c, depth + 1))].join('\n');
    e.clipboardData.setData('text/plain', nodes.map(n => outline(n, 0)).join('\n'));
    e.clipboardData.setData(BRANCHES, JSON.stringify(nodes, (key, v) => key === 'parent' ? undefined : v));
    e.preventDefault(); e.stopPropagation();
    if (e.type === 'cut') remove();
  };
  host.addEventListener('copy', copy, true);
  host.addEventListener('cut', copy, true);
  host.addEventListener('paste', e => {
    if (typing(e) || e.clipboardData.files.length) return;
    const branches = e.clipboardData.getData(BRANCHES), lines = e.clipboardData.getData('text/plain').split('\n').map(l => l.trim()).filter(Boolean);
    const nodes = branches ? JSON.parse(branches) : lines.map(topic => ({ topic, id: topic }));
    e.preventDefault(); e.stopPropagation();
    if (!nodes.length) return;
    if (!mind.currentNodes.length) return addLoose(lastPress ?? spotAt(middle()), nodes);
    nodes.forEach(n => setSpot(n));
    mind.copyNodes(nodes.map(nodeObj => ({ nodeObj })), mind.currentNodes[0]);
  }, true);

  // Change several branches as one undo step: the library hears only about the last one.
  const reshape = pairs => {
    const { bus } = mind, { fire } = bus;
    pairs.forEach(([el, change], i) => {
      if (i < pairs.length - 1) bus.fire = () => {};
      try { mind.reshapeNode(el, change); } finally { bus.fire = fire; }
    });
  };
  // The pictures keep their place relative to the centre of the map, which shifts as branches are added.
  const layer = document.createElement('div');
  mind.map.append(layer);
  const pictures = freePictures(layer, {
    scale: () => mind.scaleVal,
    onChange: (before, after) => { mind.historyStack.push('pictures', before, after); changed(); },
    onMenu: (e, remove) => onMenu(e, 'free', remove),
  });
  mind.historyStack.register('pictures', ({ before, after }, way) => pictures.set(way === 'undo' ? before : after));
  const anchor = () => {
    const a = root().getBoundingClientRect(), b = mind.map.getBoundingClientRect();
    layer.style.left = `${(a.left + a.width / 2 - b.left) / mind.scaleVal}px`; layer.style.top = `${(a.top + a.height / 2 - b.top) / mind.scaleVal}px`;
  };
  mind.bus.addListener('linkDiv', anchor);
  anchor(); pictures.set(content.pictures ?? []);

  // Fit everything on screen, including pictures the library does not know about.
  const fitAll = () => {
    mind.scaleFit();
    if (!host.querySelector('.loose, .free')) return;
    const view = host.getBoundingClientRect(), all = () => {
      const r = [...host.querySelectorAll('.me-tpc, .free')].map(el => el.getBoundingClientRect());
      return { left: Math.min(...r.map(b => b.left)), top: Math.min(...r.map(b => b.top)), right: Math.max(...r.map(b => b.right)), bottom: Math.max(...r.map(b => b.bottom)) };
    };
    const box = all();
    mind.scale(Math.max(0.2, Math.min(1, mind.scaleVal * Math.min((view.width - 60) / (box.right - box.left), (view.height - 60) / (box.bottom - box.top)))));
    const now = all();
    mind.move(view.left + view.width / 2 - (now.left + now.right) / 2, view.top + view.height / 2 - (now.top + now.bottom) / 2);
  };

  const patch = pairs => reshape(pairs.map(([id, { text, icon, image, links }]) => {
    const el = find(id), node = el.nodeObj, change = {};
    if (text !== undefined) change.topic = text;
    if (icon !== undefined) change.icons = icon ? [icon] : [];
    if (image !== undefined) change.image = image ? fit(image, 200, 150) : undefined;
    if (links) { change.metadata = { ...node.metadata, links }; change.hyperLink = links.at(-1)?.url; }
    return [el, change];
  }));
  setTimeout(() => mind.el && fitAll());
  // Keep the map centred when a side panel or the window changes size.
  let size;
  const watch = new ResizeObserver(([{ contentRect: { width, height } }]) => {
    if (size && mind.el) mind.move((width - size.width) / 2, (height - size.height) / 2);
    size = { width, height };
  });
  watch.observe(host);

  return {
    emptyMenu: [['New idea here', 'addLoose']],
    content() {
      const { nodeData, arrows, summaries, groups, direction } = mind.getData();
      return { nodeData, arrows, summaries, groups, direction, pictures: pictures.list() };
    },
    items: () => mind.currentNodes.map(({ nodeObj: n }) => ({ key: n.id, text: n.topic, icon: n.icons?.[0], image: n.image, links: n.metadata?.links ?? [] })),
    patch,
    addBeside: pairs => patch(pairs.map(([id, text]) => [id, { text: `${find(id).nodeObj.topic}\n${text}` }])),
    pick(el) { const node = el?.closest?.('.me-tpc'); if (node) { mind.clearSelection(); mind.selectNode(node); } return Boolean(node); },
    addFree: pictures.add,
    linkAt: el => el.closest('.me-tpc')?.nodeObj.hyperLink,
    focus: () => mind.container.focus(),
    finishTyping: () => host.querySelector('#input-box')?.blur(),
    rootText: () => mind.nodeData.topic,
    renameRoot: text => mind.setNodeTopic(root(), text),
    undo: () => { mind.undo(); changed(); },
    redo: () => { mind.redo(); changed(); },
    destroy() { watch.disconnect(); mind.destroy(); },
    actions: {
      addLoose: at => addLoose(spotAt(at)),
      colour: tone => reshape(mind.currentNodes.map(el => [el, {
        style: { background: tone ? `var(--${tone}-soft)` : '', color: tone ? 'var(--ink)' : '' }, branchColor: tone ? `var(--${tone})` : undefined }])),
      zoomIn: () => mind.scale(Math.min(mind.scaleVal * 1.2, 3)),
      zoomOut: () => mind.scale(Math.max(mind.scaleVal / 1.2, 0.2)),
      zoomFit: fitAll,
    },
  };
}

function fit({ url, width, height }, maxWidth, maxHeight) {
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return { url, width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), fit: 'contain' };
}
