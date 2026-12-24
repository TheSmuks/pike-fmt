/**
 * Blanks between tokens: around binary operators, after commas, and none
 * before call arguments.
 *
 * Works on the gap between two neighbouring tokens of the lexer on one row, so
 * it cannot touch the text of a token, and strings, comments and directives are
 * out of reach. Where a blank is missing, the parse tree says whether the
 * operator is a binary one. Wider gaps are kept: they are someone's alignment.
 */

import type { Node } from "web-tree-sitter";
import { tokenize, type Token } from "./lexer";
import type { Follow, Row } from "./rows";
import { leadingBlanks, widthOf } from "./text";

/** Tokens that are an operator with two operands in one of {@link BINARY_PARENTS}. */
const OPERATORS = new Set([
  "+", "-", "*", "/", "%", "&", "|", "^", "<<", ">>", "<", ">", "?", ":",
  "==", "!=", "<=", ">=", "&&", "||",
  "=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>=",
]);

const BINARY_PARENTS = new Set([
  "add_expr", "mul_expr", "shift_expr", "rel_expr", "eq_expr", "bitand_expr", "bitxor_expr", "bitor_expr",
  "land_expr", "lor_expr", "cond_expr", "assign_expr",
]);

/** Replace the blanks from `start` to `end` by `text`. */
interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: "" | " ";
}

/** The node that is exactly this token, when the parser saw it the same way. */
function nodeOf(root: Node, token: Token): Node | null {
  const node = root.descendantForIndex(token.start, token.end - 1);
  return node?.startIndex === token.start && node.endIndex === token.end ? node : null;
}

function isBinary(root: Node, token: Token, text: string): boolean {
  const parent = nodeOf(root, token)?.parent;
  if (!parent) return false;
  if (text === "=") return parent.type !== "ERROR";
  return BINARY_PARENTS.has(parent.type) && parent.startIndex < token.start;
}

/** `(` that opens the arguments of a call, not a cast, a condition or a group. */
function opensCall(root: Node, token: Token): boolean {
  const parent = nodeOf(root, token)?.parent;
  return parent?.type === "postfix_expr" && parent.startIndex < token.start;
}

/** What to change around the token at `index`, given its neighbours on the same row. */
function editsAt(source: string, root: Node, tokens: readonly Token[], index: number): Edit[] {
  const token = tokens[index];
  const text = source.slice(token.start, token.end);
  // The end of the token before and the start of the one after, on this row.
  const isGap = (start: number, end: number): boolean => !source.slice(start, end).includes("\n");
  const previous = tokens[index - 1]?.end ?? -1;
  const next = tokens[index + 1]?.start ?? -1;
  const before = previous >= 0 && isGap(previous, token.start) ? previous : -1;
  const after = next >= 0 && isGap(token.end, next) ? next : -1;
  if (text === ",") {
    const isLast = ")]}>".includes(source.charAt(after));
    return after === token.end && !isLast ? [{ start: after, end: after, text: " " }] : [];
  }
  if (text === "(") {
    const hasGap = before >= 0 && before < token.start;
    return hasGap && opensCall(root, token) ? [{ start: before, end: token.start, text: "" }] : [];
  }
  if (!OPERATORS.has(text) || (before !== token.start && after !== token.end)) return [];
  if (!isBinary(root, token, text)) return [];
  const edits: Edit[] = [];
  if (before === token.start) edits.push({ start: before, end: before, text: " " });
  if (after === token.end) edits.push({ start: after, end: after, text: " " });
  return edits;
}

interface Bracket {
  readonly row: number;
  readonly column: number;
  /** How far the edits before it on its row moved it. */
  readonly moved: number;
}

/**
 * The bracket that a row is aligned under, if any. A brace that opens a block
 * aligns nothing, so a row in the block follows the bracket around it.
 */
function follow(brackets: readonly (Bracket | null)[], text: string): Follow | undefined {
  const bracket = brackets.filter((open) => open !== null).at(-1);
  if (!bracket || widthOf(leadingBlanks(text)) <= bracket.column) return undefined;
  return { row: bracket.row, by: bracket.moved };
}

/** Rewrites one row by copying it up to each edit. */
class RowEditor {
  private result = "";
  private copied = 0;
  moved = 0;

  constructor(private readonly text: string, private readonly start: number) {}

  apply(edit: Edit): void {
    this.result += this.text.slice(this.copied, edit.start - this.start) + edit.text;
    this.copied = edit.end - this.start;
    this.moved += edit.text.length - (edit.end - edit.start);
  }

  finish(): string {
    return this.result + this.text.slice(this.copied);
  }

  /** The bracket at `offset`, with tabs before the first token expanded. */
  bracketAt(offset: number, row: number): Bracket {
    const blanks = leadingBlanks(this.text);
    return { row, column: widthOf(blanks) + offset - this.start - blanks.length, moved: this.moved };
  }
}

/**
 * The rows with their blanks between tokens changed. Leading blanks stay: a row
 * aligned under a bracket that moved says so in `follow`.
 */
export function spaceOperators(source: string, rows: readonly Row[], root: Node): Row[] {
  const tokens = tokenize(source);
  const spaced: Row[] = [];
  const brackets: (Bracket | null)[] = [];
  let row = 0;
  let rowStart = 0;
  let editor = new RowEditor(rows[0].text, 0);
  let following: Follow | undefined;

  const goTo = (offset: number): void => {
    while (rowStart + rows[row].text.length < offset) {
      spaced.push({ ...rows[row], text: editor.finish(), follow: following });
      rowStart += rows[row++].text.length + 1;
      editor = new RowEditor(rows[row].text, rowStart);
      following = undefined;
    }
  };

  tokens.forEach((token, i) => {
    const startedRow = row;
    goTo(token.start);
    if (row !== startedRow) following = follow(brackets, rows[row].text);
    const canEdit = token.kind === "code" && !rows[row].isOff;
    const edits = canEdit ? editsAt(source, root, tokens, i) : [];
    edits.filter((edit) => edit.start < token.end).forEach((edit) => editor.apply(edit));
    const text = token.kind === "code" ? source.slice(token.start, token.end) : "";
    if ("([{".includes(text) && text !== "") {
      const aligns = text !== "{" || source.charAt(token.start - 1) === "(";
      brackets.push(aligns ? editor.bracketAt(token.start, row) : null);
    } else if (")]}".includes(text) && text !== "") {
      brackets.pop();
    }
    edits.filter((edit) => edit.start >= token.end).forEach((edit) => editor.apply(edit));
    goTo(token.end);
  });
  goTo(source.length);
  spaced.push({ ...rows[row], text: editor.finish(), follow: following });
  return spaced;
}
