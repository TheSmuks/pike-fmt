/** Turns the layout of a source into its indentation and trailing blanks. */

import type { Node } from "web-tree-sitter";
import { layOut, type Place } from "./layout";
import type { Row, TrailingComment } from "./rows";
import { leadingBlanks, tabsOfWidth, trimLineEnd, widthOf } from "./text";

export interface IndentOptions {
  readonly tabSize: number;
  readonly useTabs: boolean;
}

/**
 * `count` levels after the blanks `to`. A tab after alignment spaces has no
 * width of its own, so there the levels are spaces too.
 */
function addLevels(to: string, count: number, options: IndentOptions): string {
  const useTabs = options.useTabs && !to.endsWith(" ");
  return to + (useTabs ? "\t".repeat(count) : " ".repeat(count * options.tabSize));
}

/**
 * Indentation for a row with the blanks `own` that keeps its distance to
 * another row, which had the blanks `from` and now has `to`. `by` widens the
 * distance.
 */
function keepDistance(own: string, from: string, to: string, by: number, options: IndentOptions): string {
  const distance = widthOf(own) - widthOf(from) + by;
  if (!options.useTabs) return " ".repeat(Math.max(0, widthOf(to) + distance));
  // Tabs that follow tabs are kept as they are, because the author may see them
  // at another width. After a space the width of a tab depends on the column.
  if (by === 0 && own.startsWith(from)) {
    const rest = own.slice(from.length);
    if (!rest.includes("\t") || !(from.endsWith(" ") || to.endsWith(" "))) return to + rest;
  }
  if (distance >= 0) return to + " ".repeat(distance);
  return tabsOfWidth(Math.max(0, widthOf(to) + distance));
}

/**
 * Blanks up to the column of a comment, which moved with the code before it.
 * `indent` starts the line of that code, `own` is the usual place of this row.
 */
function alignUnder(comment: TrailingComment, formatted: string, indent: string, own: string, options: IndentOptions): string {
  const line = trimLineEnd(formatted);
  const column = widthOf(line.slice(0, line.length - comment.length));
  if (widthOf(own) === column) return own;
  return options.useTabs ? indent + " ".repeat(column - widthOf(indent)) : " ".repeat(column);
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
export function indentRows(rows: readonly Row[], root: Node, options: IndentOptions): string[] {
  const before = rows.map((row) => leadingBlanks(row.text));
  const places = layOut(root, rows.map((row, i) => ({
    blanks: before[i].length,
    column: widthOf(before[i]),
    first: row.inside !== null || row.isDirective ? "" : row.text.charAt(before[i].length),
  })));
  const after: string[] = [];
  const result: string[] = [];

  const indentRow = (row: Row, i: number): string => {
    // A row inside a string is the string's value; one inside a directive may
    // be part of a string too, so only its trailing blanks go.
    if (row.inside === "string" || row.isOff) {
      after.push(before[i]);
      return row.text;
    }
    if (row.inside === "directive") {
      after.push(before[i]);
      return row.endsInString ? row.text : trimLineEnd(row.text);
    }
    const place = placeOf(row, places, i);
    // A row aligned under a bracket that moved keeps its distance to that one.
    const reference = place.levels === "keep" && row.follow ? row.follow.row : place.row;
    const from = reference < 0 ? "" : before[reference];
    const to = reference < 0 ? "" : after[reference];
    let indent = place.levels === "keep"
      ? keepDistance(before[i], from, to, row.follow?.by ?? 0, options)
      : addLevels(to, place.levels, options);
    if (row.under) indent = alignUnder(row.under, result[row.under.row], after[row.under.row], indent, options);
    after.push(indent);
    const content = row.text.slice(before[i].length);
    if (row.endsInString) return indent + content;
    return content === "" ? "" : indent + trimLineEnd(content);
  };
  rows.forEach((row, i) => result.push(indentRow(row, i)));
  return result;
}
