/**
 * Pike source code formatter.
 *
 * Changes the blanks at the start and at the end of lines, and nothing else:
 * - statements are indented by their nesting, two spaces per level by default
 * - lines that continue a statement move with it and keep their alignment
 * - blanks at the end of lines and blank lines at the end of the file go
 *
 * `operatorSpacing` also changes the blanks between tokens.
 */

import type { Parser } from "web-tree-sitter";
import { indentRows } from "./indent";
import { sameTokens, tokenize } from "./lexer";
import { spaceOperators } from "./operator-spacing";
import { readRows } from "./rows";
import { asciiForParsing, normalizeLineEndings, restoreLineEndings } from "./text";

export interface FormatOptions {
  /** Number of spaces per indentation level. Default: 2 */
  tabSize: number;
  /** Use tab characters instead of spaces. Default: false */
  useTabs: boolean;
  /** Insert final newline. Default: true */
  insertFinalNewline: boolean;
  /** Also put blanks around operators and after commas, and none before call arguments. Default: false */
  operatorSpacing: boolean;
}

export const DEFAULT_OPTIONS: FormatOptions = {
  tabSize: 2,
  useTabs: false,
  insertFinalNewline: true,
  operatorSpacing: false,
};

/** The outcome of formatting: the text to use, and what the caller should tell the user. */
export interface FormatReport {
  /** Formatted source, or the unchanged input when `refused`. */
  readonly text: string;
  /** Formatting would have changed a token (a defect in pike-fmt), so nothing was changed. */
  readonly refused: boolean;
  /**
   * The parser did not understand all of the source: a syntax error, or a macro
   * used as syntax. The lines around it kept their indentation.
   */
  readonly hasParseErrors: boolean;
}

/**
 * Accept formatted text only when it has the tokens of the input. Checked on
 * every run, because a formatter defect here changes what a program does.
 */
export function guardTokens(source: string, formatted: string): Pick<FormatReport, "text" | "refused"> {
  if (sameTokens(source, formatted)) return { text: formatted, refused: false };
  return { text: source, refused: true };
}

/** Format Pike source and report what the caller should know about the result. */
export function formatWithReport(
  source: string,
  opts: Partial<FormatOptions> = {},
  parser?: Parser,
): FormatReport {
  const { formatted, hasParseErrors } = formatUnguarded(source, opts, parser);
  return { ...guardTokens(source, formatted), hasParseErrors };
}

/**
 * Format Pike source. The tokens of the result are always those of the input;
 * use {@link formatWithReport} to learn when that made it return the input.
 */
export function format(
  source: string,
  opts: Partial<FormatOptions> = {},
  parser?: Parser,
): string {
  return formatWithReport(source, opts, parser).text;
}

/** Format without the token guard. */
function formatUnguarded(
  source: string,
  opts: Partial<FormatOptions>,
  parser?: Parser,
): { formatted: string; hasParseErrors: boolean } {
  const options = { ...DEFAULT_OPTIONS, ...opts };
  if (!parser) {
    throw new Error("Pike formatter requires an initialized tree-sitter parser");
  }
  const { text, ending } = normalizeLineEndings(source);
  const tree = parser.parse(asciiForParsing(text));
  if (!tree) {
    throw new Error("Parse failed: tree is null");
  }
  try {
    const unspaced = readRows(text);
    const rows = options.operatorSpacing ? spaceOperators(text, unspaced, tree.rootNode) : unspaced;
    const indented = indentRows(rows, tree.rootNode, options);
    const isEndKept = endsInsideToken(text) || rows[rows.length - 1].isOff;
    const formatted = isEndKept ? indented.join("\n") : endFile(indented, options.insertFinalNewline);
    return { formatted: restoreLineEndings(formatted, ending), hasParseErrors: tree.rootNode.hasError };
  } finally {
    // Trees hold WASM memory that is not garbage-collected.
    tree.delete();
  }
}

/** The file stops inside an unterminated string or comment, so a newline there would change it. */
function endsInsideToken(source: string): boolean {
  return tokenize(source + "\n").at(-1)?.end === source.length + 1;
}

/** Join rows, without the blank ones at the end of the file. */
function endFile(rows: readonly string[], finalNewline: boolean): string {
  let count = rows.length;
  while (count > 0 && rows[count - 1] === "") count--;
  return rows.slice(0, count).join("\n") + (finalNewline ? "\n" : "");
}

export { computeIndentEdits, wouldChange } from "./diff";
