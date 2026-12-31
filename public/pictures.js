// Pictures that lie freely beside a map or table. The layer moves, scrolls and zooms with it.
// toPage and fromPage turn a saved place into a position on the layer and back.
export function freePictures(layer, { scale = () => 1, toPage = p => [p.x, p.y], fromPage = (x, y) => ({ x, y }), onChange, onMenu }) {
  layer.className = 'free-layer';
  let list = [];
  const boxes = new Map();
  const put = (el, p, [x, y] = toPage(p)) => Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${p.width}px`, height: `${p.height}px` });
  const place = () => list.forEach(p => put(boxes.get(p.id), p));
  const change = next => { const before = list; set(next); onChange(before, next); };
  const update = (id, patch) => change(list.map(p => p.id === id ? { ...p, ...patch } : p));
  const remove = id => change(list.filter(p => p.id !== id));

  function set(next) {
    const held = layer.contains(document.activeElement) && document.activeElement.dataset.id;
    list = next; boxes.clear();
    layer.replaceChildren(...list.map(p => { const el = draw(p); boxes.set(p.id, el); return el; }));
    place();
    if (held) boxes.get(held)?.focus({ preventScroll: true });
  }

  function draw(p) {
    const el = document.createElement('div'), img = new Image(), corner = document.createElement('span');
    el.className = 'free'; el.tabIndex = 0; el.dataset.id = p.id;
    el.setAttribute('role', 'img'); el.setAttribute('aria-label', 'Picture. Arrow keys move it, Delete removes it.');
    img.src = p.url; img.alt = ''; img.draggable = false;
    corner.className = 'free-corner';
    el.append(img, corner);

    let from = null;
    el.addEventListener('pointerdown', e => {
      e.stopPropagation();
      if (e.button !== 0) return;
      e.preventDefault(); el.focus({ preventScroll: true }); el.setPointerCapture(e.pointerId);
      from = { x: e.clientX, y: e.clientY, at: toPage(p), size: e.target === corner, now: null };
    });
    el.addEventListener('pointermove', e => {
      if (!from) return;
      const dx = (e.clientX - from.x) / scale(), dy = (e.clientY - from.y) / scale();
      if (!from.now && Math.hypot(dx, dy) < 3) return;
      if (from.size) { const width = Math.max(30, p.width + dx); from.now = { width: Math.round(width), height: Math.round(width * p.height / p.width) }; put(el, { ...p, ...from.now }, from.at); }
      else { from.now = [Math.round(from.at[0] + dx), Math.round(from.at[1] + dy)]; put(el, p, from.now); }
    });
    el.addEventListener('pointerup', () => {
      const { now, size } = from ?? {}; from = null;
      if (now) update(p.id, size ? now : fromPage(...now));
    });
    el.addEventListener('pointercancel', () => { from = null; put(el, p); });
    el.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey) return; // undo belongs to the map or table
      const [dx, dy] = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key] ?? [];
      if (dx !== undefined) { const [x, y] = toPage(p); update(p.id, fromPage(x + dx, y + dy)); }
      if (e.key === 'Delete' || e.key === 'Backspace') remove(p.id);
      if (e.key !== 'Tab') { e.preventDefault(); e.stopPropagation(); }
    });
    el.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); el.focus({ preventScroll: true }); onMenu(e, () => remove(p.id)); });
    // The map or table underneath must not react to a press or a copy meant for the picture.
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick', 'copy', 'cut']) el.addEventListener(type, e => e.stopPropagation());
    return el;
  }

  return {
    set, place, list: () => list,
    add({ url, width, height }, clientX, clientY) {
      const zero = layer.getBoundingClientRect(), shrink = Math.min(1, 320 / width, 240 / height), id = crypto.randomUUID();
      const x = Math.round((clientX - zero.left) / scale()), y = Math.round((clientY - zero.top) / scale());
      change([...list, { id, url, width: Math.round(width * shrink), height: Math.round(height * shrink), ...fromPage(x, y) }]);
      boxes.get(id).focus({ preventScroll: true });
    },
  };
}
