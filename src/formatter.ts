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

import { Parser, Node } from "web-tree-sitter";
import { indentRows } from "./indent";
import { sameTokens, tokenize } from "./lexer";
import { readRows } from "./rows";
import { asciiForParsing, leadingBlanks, normalizeLineEndings, restoreLineEndings, trimBlanks } from "./text";

export interface FormatOptions {
  /** Number of spaces per indentation level. Default: 2 */
  tabSize: number;
  /** Use tab characters instead of spaces. Default: false */
  useTabs: boolean;
  /** Insert final newline. Default: true */
  insertFinalNewline: boolean;
  /** Enable Phase 4 operator spacing. Default: false */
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
}

/**
 * Accept formatted text only when it has the tokens of the input. Checked on
 * every run, because a formatter defect here changes what a program does.
 */
export function guardTokens(source: string, formatted: string): FormatReport {
  if (sameTokens(source, formatted)) return { text: formatted, refused: false };
  return { text: source, refused: true };
}

/** Format Pike source and report whether the token guard refused the result. */
export function formatWithReport(
  source: string,
  opts: Partial<FormatOptions> = {},
  parser?: Parser,
): FormatReport {
  return guardTokens(source, formatUnguarded(source, opts, parser));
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
function formatUnguarded(source: string, opts: Partial<FormatOptions>, parser?: Parser): string {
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
    const rows = readRows(text);
    const indented = indentRows(rows, tree.rootNode, options);
    const isEndKept = endsInsideToken(text) || rows[rows.length - 1].isOff;
    const formatted = isEndKept ? indented.join("\n") : endFile(indented, options.insertFinalNewline);
    const spaced = options.operatorSpacing ? normalizeOperatorSpacing(formatted, parser) : formatted;
    return restoreLineEndings(spaced, ending);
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

// ---------------------------------------------------------------------------
// Token types for operator spacing
// ---------------------------------------------------------------------------

/**
 * Binary operators that need spaces on both sides.
 * Includes assignment operators.
 */
const BINARY_OPS = new Set([
  // Arithmetic
  "+", "-", "*", "/", "%",
  // Bitwise
  "&", "|", "^",
  // Shift
  "<<", ">>",
  // Comparison
  "==", "!=", "<", ">", "<=", ">=",
  // Logical
  "&&", "||",
  // Assignment (compound)
  "=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>=",
]);

/**
 * No space before these tokens.
 */
const NO_SPACE_BEFORE = new Set([
  "(", "[", "{", ")", "]", "}", ".", ",", ";",
]);

/**
 * Compound operators that should be kept together with no spaces.
 */
const COMPOUND_OPS = new Set([
  "->", // arrow member access
  "++", "--", // increment/decrement
]);

/**
 * Token type classification for spacing decisions.
 */
type TokenClass = "identifier" | "literal" | "operator" | "punctuation" | "keyword";

/**
 * Classify a token into a rough category.
 */
function classifyToken(t: string): TokenClass {
  // Keywords (Pike)
  if (/^(int|float|string|array|mapping|object|void|mixed|function|program|class|enum|typedef|inherit|import|constant|if|else|for|while|do|foreach|switch|case|default|break|continue|return|null|true|false|this|local|auto|gauge|catch|inline|optional|private|protected|public|static|final|nomask|variant|synchronized)$/.test(t)) {
    return "keyword";
  }
  // Numeric/string literals
  if (/^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$/.test(t) || t.startsWith('"') || t.startsWith("'") || t.startsWith("`")) {
    return "literal";
  }
  // Identifiers
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(t)) {
    return "identifier";
  }
  // Operators
  if (BINARY_OPS.has(t) || COMPOUND_OPS.has(t) || t === "?" || t === ":" || t === "!" || t === "~" || t === "++" || t === "--") {
    return "operator";
  }
  // Punctuation
  return "punctuation";
}

// ---------------------------------------------------------------------------
// Token collection
// ---------------------------------------------------------------------------

/**
 * Collect all leaf tokens from a node tree.
 * Non-named nodes (punctuation, operators) are included as separate tokens.
 * Named nodes with no children return their text as a single token.
 */
export function collectTokens(node: Node): string[] {
  if (!node.isNamed) {
    return [node.text];
  }
  if (node.childCount === 0) {
    return [node.text];
  }
  const tokens: string[] = [];
  for (const child of node.children) {
    tokens.push(...collectTokens(child));
  }
  return tokens;
}

/**
 * Normalize operator spacing in formatted code.
 * Operates on a line-by-line basis using tree-sitter tokenization.
 *
 * NOTE: Multi-line constructs (strings with newlines, heredocs) may not get
 * operator spacing applied because they cannot be parsed as standalone lines.
 * This is a known limitation - the line is preserved unchanged rather than
 * producing incorrect output.
 */
function normalizeOperatorSpacing(source: string, parser: Parser): string {
  const lines = source.split("\n");

  // Process each line individually to preserve line structure
  const resultLines: string[] = [];

  for (const line of lines) {
    // Skip blank lines
    if (trimBlanks(line) === "") {
      resultLines.push(line);
      continue;
    }

    // Check if line has operators by looking for common operator chars
    const hasOps = /[+\-*/%&=|<>!?:,()]/.test(line);
    if (!hasOps) {
      resultLines.push(line);
      continue;
    }

    // Tree-sitter tokens carry no leading whitespace, so capture the line's
    // indentation and re-apply it to the normalized result. Without this the
    // rebuilt line would lose its indent (operator-bearing lines only).
    const indent = leadingBlanks(line);
    const body = line.slice(indent.length);

    // Try to parse the line and normalize spacing
    const tokens = tryGetTokens(body, parser);
    if (tokens) {
      const normalized = applyTokenSpacing(tokens);
      resultLines.push(indent + normalized);
    } else {
      // If parsing fails, keep the line as-is
      resultLines.push(line);
    }
  }

  return resultLines.join("\n");
}

/**
 * Try to get tokens for a line of code.
 * Returns null if the line can't be parsed standalone.
 */
function tryGetTokens(line: string, parser: Parser): string[] | null {
  let tree;
  try {
    tree = parser.parse(line);
    if (!tree || tree.rootNode.hasError) return null;
    return collectTokens(tree.rootNode);
  } catch {
    return null;
  } finally {
    // Free the per-line parse tree (operator spacing parses every line).
    tree?.delete();
  }
}

/**
 * Apply normalized spacing to tokens.
 */
function applyTokenSpacing(tokens: string[]): string {
  if (tokens.length === 0) return "";

  let out = "";
  let i = 0;

  while (i < tokens.length) {
    const t = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : "";
    const next = i < tokens.length - 1 ? tokens[i + 1] : "";
    const prevClass = classifyToken(prev);
    const nextClass = classifyToken(next);

    // Detect lambda operator: = followed by >
    if (t === "=" && next === ">") {
      if (out.length > 0 && out[out.length - 1] !== " " && out[out.length - 1] !== "\t" && !NO_SPACE_BEFORE.has(prev)) {
        out += " ";
      }
      out += "=";
      out += " ";
      i++;
      out += ">";
      if (nextClass !== "punctuation" || (next !== ">" && next !== ")" && next !== "]" && next !== "}")) {
        out += " ";
      }
      i++;
      continue;
    }

    let needSpaceBefore = false;
    let needSpaceAfter = false;

    // Compound operators kept together: -> ++ --
    if (COMPOUND_OPS.has(t)) {
      needSpaceBefore = false;
      needSpaceAfter = false;
    }
    // Binary operators: space on both sides
    else if (BINARY_OPS.has(t)) {
      needSpaceBefore = true;
      needSpaceAfter = true;
    }
    // Ternary operators
    else if (t === "?") {
      needSpaceBefore = true;
      needSpaceAfter = true;
    }
    // Ternary colon: space on both sides
    else if (t === ":") {
      needSpaceBefore = true;
      needSpaceAfter = true;
    }
    // Postfix ++/-- (attached to identifier)
    else if ((t === "++" || t === "--") && prevClass === "identifier") {
      needSpaceBefore = false;
      needSpaceAfter = false;
    }
    // Prefix ++/-- (attached to identifier)
    else if ((t === "++" || t === "--") && nextClass === "identifier") {
      needSpaceBefore = false;
      needSpaceAfter = false;
    }
    // Unary ! ~ (attached to operand)
    else if (t === "!" || t === "~") {
      needSpaceBefore = false;
      needSpaceAfter = nextClass === "operator" || next === "(";
    }
    // Comma: space after
    else if (t === ",") {
      needSpaceBefore = false;
      needSpaceAfter = true;
    }
    // Dot: no space before, no space after
    else if (t === ".") {
      needSpaceBefore = false;
      needSpaceAfter = false;
    }
    // No space before ) ] }
    else if (t === ")" || t === "]" || t === "}") {
      needSpaceBefore = false;
      needSpaceAfter = false;
    }
    // No space before . , ;
    else if (t === "." || t === "," || t === ";") {
      needSpaceBefore = false;
    }

    // Add space before if needed
    if (needSpaceBefore && out.length > 0) {
      const lastChar = out[out.length - 1];
      if (lastChar !== " " && lastChar !== "\t" && !NO_SPACE_BEFORE.has(t)) {
        out += " ";
      }
    }

    // Fallback: ensure space between adjacent identifiers/keywords
    // (when no explicit spacing rule matched)
    if (out.length > 0 && t.length > 0) {
      const lastChar = out[out.length - 1];
      const isId = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(t);
      const prevIsId = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(out.slice(-1));
      if (isId && prevIsId && lastChar !== " " && lastChar !== "\t" && !NO_SPACE_BEFORE.has(t)) {
        // Space between adjacent identifiers (e.g., "int x" not "intx")
        out += " ";
      }
      // Space after ) before identifier (e.g., "int x" not "intx")
      if (lastChar === ")" && isId && !NO_SPACE_BEFORE.has(t)) {
        out += " ";
      }
    }

    // Add the token
    out += t;

    // Add space after if needed
    if (needSpaceAfter) {
      out += " ";
    }

    i++;
  }

  // Post-processing cleanups
  out = out.replace(/ ;/g, ";");
  out = out.replace(/ \)/g, ")");
  out = out.replace(/ \]/g, "]");
  out = out.replace(/ \}/g, "}");
  out = out.replace(/\( /g, "(");
  out = out.replace(/\[ /g, "[");
  out = out.replace(/\. /g, ".");
  out = out.replace(/  +/g, " ");

  return trimBlanks(out);
}

export { computeIndentEdits, wouldChange } from "./diff";
