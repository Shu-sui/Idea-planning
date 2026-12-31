export const newNote = () => ({ text: '', links: [] });

export function openNote(host, content, { onChange, onSelect }) {
  host.className = 'note-host';
  let links = content.links ?? [];
  const box = document.createElement('textarea');
  box.value = content.text;
  box.placeholder = 'Write your idea here';
  box.setAttribute('aria-label', 'Note');
  host.append(box);
  box.addEventListener('input', () => { onChange(); onSelect(); });
  box.addEventListener('selectionchange', onSelect);

  // insertText is the only way to change a text box and keep Ctrl+Z working.
  const write = (from, to, text) => { box.focus(); box.setSelectionRange(from, to); document.execCommand(text ? 'insertText' : 'delete', false, text); };
  const range = () => box.selectionStart < box.selectionEnd ? [box.selectionStart, box.selectionEnd] : [0, box.value.length];
  return {
    content: () => ({ text: box.value, links }),
    items() { const [from, to] = range(); return box.value || links.length ? [{ key: `${from}-${to}`, text: box.value.slice(from, to), links }] : []; },
    patch: ([[key, change]]) => {
      if (change.text !== undefined) write(...key.split('-').map(Number), change.text);
      if (change.links) { links = change.links; onChange(); onSelect(); }
    },
    addBeside: ([[key, text]]) => { const to = +key.split('-')[1]; write(to, to, `\n${text}`); },
    pick: () => false,
    focus: () => box.focus(),
    finishTyping() {},
    undo() { box.focus(); document.execCommand('undo'); },
    redo() { box.focus(); document.execCommand('redo'); },
    destroy() {},
    actions: {},
  };
}
