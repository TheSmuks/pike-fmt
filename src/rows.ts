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
  /** The comment after code on an earlier row that the comment on this row is aligned under. */
  readonly under: TrailingComment | null;
}

/** A line comment that ends `row`, after code. Its length finds it again when the row has changed. */
export interface TrailingComment {
  readonly row: number;
  readonly length: number;
}

/** Split a source with LF line endings into rows. */
export function readRows(source: string): Row[] {
  const lines = source.split("\n");
  const rows = lines.map((text, row) => ({
    text,
    inside: null as Token["kind"] | null,
    tokenRow: row,
    endsInString: false,
    isDirective: false,
    under: null as TrailingComment | null,
  }));

  let row = 0;
  let rowStart = 0;
  // The last comment after code, while the rows after it are comments in the same column.
  let trailing: (TrailingComment & { column: number; lastRow: number }) | null = null;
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
    const tokenRow = row;
    while (rowStart + lines[row].length < token.end) {
      rows[row].endsInString = token.kind === "string";
      rowStart += lines[row++].length + 1;
      rows[row].inside = token.kind;
      rows[row].tokenRow = tokenRow;
    }
  }
  return rows;
}
