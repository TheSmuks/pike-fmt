/** What the lexer says about each row of a source: where tokens span lines. */

import { tokenize, type Token } from "./lexer";
import { leadingBlanks, trimLineEnd, widthOf } from "./text";

export interface Row {
  readonly text: string;
  /** The token this row continues, when it starts inside one. */
  readonly inside: Token["kind"] | null;
  /** Row where that token starts; the row itself when it starts inside none. */
  readonly tokenRow: number;
  /** The line break at the end of this row belongs to a string. */
  readonly endsInString: boolean;
  /** The first thing on this row is a directive. */
  readonly isDirective: boolean;
  /** Between `// pike-fmt: off` and `// pike-fmt: on`, so it stays as it is. */
  readonly isOff: boolean;
  /** The comment after code on an earlier row that the comment on this row is aligned under. */
  readonly under: TrailingComment | null;
  /** Set when a bracket this row is aligned under moved on its own row. */
  readonly follow?: Follow;
}

/** A line comment that ends `row`, after code. Its length finds it again when the row has changed. */
export interface TrailingComment {
  readonly row: number;
  readonly length: number;
}

/** A bracket on `row` that moved `by` columns, not counting how far that row moved. */
export interface Follow {
  readonly row: number;
  readonly by: number;
}

/** A line comment that switches formatting off or on. */
const SWITCH = /^\/\/[ \t]*pike-fmt:[ \t]*(off|on)[ \t]*$/;

/** Split a source with LF line endings into rows. */
export function readRows(source: string): Row[] {
  const lines = source.split("\n");
  const rows = lines.map((text, row) => ({
    text,
    inside: null as Token["kind"] | null,
    tokenRow: row,
    endsInString: false,
    isDirective: false,
    isOff: false,
    under: null as TrailingComment | null,
  }));

  let row = 0;
  let rowStart = 0;
  // The last comment after code, while the rows after it are comments in the same column.
  let trailing: (TrailingComment & { column: number; lastRow: number }) | null = null;
  // First row after the last `off`, while there is no `on`.
  let offFrom = -1;
  const switchOff = (end: number): void => {
    for (let r = offFrom; r >= 0 && r < end; r++) rows[r].isOff = true;
  };
  for (const token of tokenize(source)) {
    while (rowStart + lines[row].length < token.start) rowStart += lines[row++].length + 1;
    if (token.kind === "directive" && token.start === rowStart + leadingBlanks(lines[row]).length) {
      rows[row].isDirective = true;
    }
    if (source.startsWith("//", token.start) && token.kind === "comment") {
      const before = lines[row].slice(0, token.start - rowStart);
      const column = widthOf(before);
      if (before !== leadingBlanks(before)) {
        trailing = { row, length: trimLineEnd(lines[row]).length - before.length, column, lastRow: row };
      } else if (trailing?.lastRow === row - 1 && trailing.column === column) {
        rows[row].under = trailing;
        trailing.lastRow = row;
      }
    }
    const change = token.kind === "comment" ? SWITCH.exec(source.slice(token.start, token.end)) : null;
    if (change?.[1] === "off" && offFrom < 0) offFrom = row + 1;
    if (change?.[1] === "on") {
      switchOff(row);
      offFrom = -1;
    }
    const tokenRow = row;
    while (rowStart + lines[row].length < token.end) {
      rows[row].endsInString = token.kind === "string";
      rowStart += lines[row++].length + 1;
      rows[row].inside = token.kind;
      rows[row].tokenRow = tokenRow;
    }
  }
  switchOff(rows.length);
  return rows;
}
