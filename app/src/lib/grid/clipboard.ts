/**
 * Tab-separated text, the format Excel, Google Sheets and Numbers put on the clipboard.
 * Fields with a tab, line break or quote are wrapped in quotes, with quotes doubled.
 */

export function toTsv(rows: string[][]): string {
  return rows
    .map((row) =>
      row
        .map((field) => (/[\t\r\n"]/.test(field) ? `"${field.replace(/"/g, '""')}"` : field))
        .join('\t'),
    )
    .join('\n');
}

export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 2;
        continue;
      }
      if (ch === '"') quoted = false;
      else field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === '') quoted = true;
    else if (ch === '\t') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (ch === '\r' && text[i + 1] === '\n') i++;
    } else field += ch;
    i++;
  }
  // A trailing line break does not start another row.
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}
