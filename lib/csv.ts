/** Shared CSV parsing (moved from lib/screening-benchmark-setb.ts for corpus import, brief 020). */

/**
 * Minimal RFC 4180 parser: quoted fields, doubled quotes, CRLF/LF, embedded newlines.
 * Scans by index and slices (no per-char concatenation: Set B has ~49k rows with a
 * ~1 KB protocol field repeated on each).
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  const n = text.length;
  let i = 0;
  const endRow = () => {
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
  };
  while (i < n) {
    let field: string;
    if (text[i] === '"') {
      i++;
      let start = i;
      let out = "";
      for (;;) {
        const q = text.indexOf('"', i);
        if (q < 0) {
          out += text.slice(start);
          i = n;
          break;
        }
        if (text[q + 1] === '"') {
          out += text.slice(start, q + 1);
          i = start = q + 2;
        } else {
          out += text.slice(start, q);
          i = q + 1;
          break;
        }
      }
      field = out;
    } else {
      let j = i;
      while (j < n && text[j] !== "," && text[j] !== "\n" && text[j] !== "\r") j++;
      field = text.slice(i, j);
      i = j;
    }
    row.push(field);
    if (i >= n) break;
    const c = text[i];
    if (c === ",") {
      i++;
      if (i >= n) row.push("");
    } else {
      if (c === "\r" && text[i + 1] === "\n") i++;
      i++;
      endRow();
    }
  }
  if (row.length > 0) endRow();
  return rows;
}
