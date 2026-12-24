/** Turns the layout of a source into its indentation and trailing blanks. */

import type { Node } from "web-tree-sitter";
import { layOut, type Place } from "./layout";
import { readRows, type Row } from "./rows";
import { leadingBlanks, tabsOfWidth, trimLineEnd, widthOf } from "./text";

export interface IndentOptions {
  readonly tabSize: number;
  readonly useTabs: boolean;
}

/** One level of indentation, as text. */
function levelsOf(count: number, options: IndentOptions): string {
  return options.useTabs ? "\t".repeat(count) : " ".repeat(count * options.tabSize);
}

/**
 * Indentation for a row that keeps its distance to another row, which had the
 * blanks `from` and now has `to`.
 */
function keepDistance(own: string, from: string, to: string, options: IndentOptions): string {
  // Someone who indents with tabs of another width sees the alignment only in
  // the characters after the common ones, so those are kept as they are.
  if (options.useTabs && own.startsWith(from)) return to + own.slice(from.length);
  const distance = widthOf(own) - widthOf(from);
  if (options.useTabs && distance >= 0) return to + " ".repeat(distance);
  const width = Math.max(0, widthOf(to) + distance);
  return options.useTabs ? tabsOfWidth(width) : " ".repeat(width);
}

/** Where a row goes. A row inside a comment moves with the row the comment starts on. */
function placeOf(row: Row, places: readonly (Place | undefined)[], index: number): Place {
  if (row.inside !== null) return { row: row.tokenRow, levels: "keep" };
  if (row.isDirective) return { row: -1, levels: 0 };
  return places[index] ?? { row: -1, levels: "keep" };
}

/**
 * Indent every row and remove trailing blanks. Rows map one to one: nothing is
 * joined, split or removed, so line numbers stay what they were.
 */
export function indentRows(source: string, root: Node, options: IndentOptions): string[] {
  const rows = readRows(source);
  const before = rows.map((row) => leadingBlanks(row.text));
  const places = layOut(root, rows.map((row, i) => ({
    blanks: before[i].length,
    column: widthOf(before[i]),
    first: row.inside !== null || row.isDirective ? "" : row.text.charAt(before[i].length),
  })));
  const after: string[] = [];

  return rows.map((row, i) => {
    // A row inside a string is the string's value; one inside a directive may
    // be part of a string too, so only its trailing blanks go.
    if (row.inside === "string") {
      after.push(before[i]);
      return row.text;
    }
    if (row.inside === "directive") {
      after.push(before[i]);
      return row.endsInString ? row.text : trimLineEnd(row.text);
    }
    const place = placeOf(row, places, i);
    const from = place.row < 0 ? "" : before[place.row];
    const to = place.row < 0 ? "" : after[place.row];
    const indent = place.levels === "keep"
      ? keepDistance(before[i], from, to, options)
      : to + levelsOf(place.levels, options);
    after.push(indent);
    const content = row.text.slice(before[i].length);
    if (row.endsInString) return indent + content;
    return content === "" ? "" : indent + trimLineEnd(content);
  });
}
