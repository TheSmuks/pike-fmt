/**
 * Whitespace and line endings.
 *
 * Only space and tab count as blanks. JavaScript's trim() and \s also match
 * U+00A0, which is a letter to Pike and, when the CLI reads a file byte by
 * byte, the last byte of a UTF-8 "à"; removing it would corrupt the file.
 */

import { tokenize } from "./lexer";

/** The blanks a line starts with. */
export function leadingBlanks(line: string): string {
  return line.match(/^[ \t]*/)?.[0] ?? "";
}

/** Columns a tab advances to. Emacs and the Pike sources use 8, whatever the indentation is. */
const TAB_STOP = 8;

/** Width of a run of blanks. */
export function widthOf(blanks: string): number {
  let width = 0;
  for (const blank of blanks) width = blank === "\t" ? width - (width % TAB_STOP) + TAB_STOP : width + 1;
  return width;
}

/** Blanks of the given width, with as many tabs as fit. */
export function tabsOfWidth(width: number): string {
  return "\t".repeat(Math.floor(width / TAB_STOP)) + " ".repeat(width % TAB_STOP);
}

/** The line without its leading and trailing blanks. */
export function trimBlanks(line: string): string {
  return line.replace(/^[ \t]+|[ \t]+$/g, "");
}

/**
 * Remove trailing blanks, except after a backslash: `\` followed by a blank is
 * not a continuation, and without the blank it would swallow the next line.
 */
export function trimLineEnd(line: string): string {
  const trimmed = line.replace(/[ \t]+$/, "");
  return trimmed.endsWith("\\") ? line : trimmed;
}

/** Apply `change` to everything but string literals, whose line breaks are part of their value. */
function mapOutsideStrings(source: string, change: (text: string) => string): string {
  let result = "";
  let at = 0;
  for (const token of tokenize(source)) {
    if (token.kind !== "string") continue;
    result += change(source.slice(at, token.start)) + source.slice(token.start, token.end);
    at = token.end;
  }
  return result + change(source.slice(at));
}

export type LineEnding = "\n" | "\r\n";

/**
 * Convert line breaks to LF, except inside strings, and report which line
 * ending the source used more often (LF when equal).
 */
export function normalizeLineEndings(source: string): { text: string; ending: LineEnding } {
  if (!source.includes("\r\n")) return { text: source, ending: "\n" };
  let crlf = 0;
  let lf = 0;
  const text = mapOutsideStrings(source, (part) =>
    part.replace(/\r?\n/g, (lineBreak) => {
      if (lineBreak === "\n") lf++;
      else crlf++;
      return "\n";
    }),
  );
  return { text, ending: crlf > lf ? "\r\n" : "\n" };
}

/** Undo {@link normalizeLineEndings}. */
export function restoreLineEndings(text: string, ending: LineEnding): string {
  if (ending === "\n") return text;
  return mapOutsideStrings(text, (part) => part.replace(/\n/g, ending));
}

/**
 * The source with every non-ASCII character replaced by a letter, for the
 * parser. Offsets stay the same. The grammar accepts letters only, so UTF-8
 * read as Latin-1 (or the reverse) would otherwise be a syntax error.
 */
export function asciiForParsing(source: string): string {
  return source.replace(/[^\x00-\x7f]/g, "x");
}
