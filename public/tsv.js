// The plain-text form in which spreadsheets put cells on the clipboard.
export const toTsv = grid => grid.map(row => row.map(t => /[\t\n"]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t).join('\t')).join('\n');

export function fromTsv(text) {
  const grid = [[]];
  // One cell at a time: quoted or plain, then what ends it.
  for (const [, quoted, plain, end] of text.replace(/\r\n?/g, '\n').replace(/\n$/, '').matchAll(/(?:"((?:[^"]|"")*)"(?=[\t\n]|$)|([^\t\n]*))(\t|\n|$)/g)) {
    grid.at(-1).push(quoted?.replaceAll('""', '"') ?? plain);
    if (end === '\n') grid.push([]);
    if (!end) break;
  }
  return grid;
}
