/**
 * A small Pike lexer, independent of tree-sitter.
 *
 * The formatter may move whitespace only between tokens, so it has to know
 * where tokens are even in half-written code, where a parse tree is unreliable.
 * The rules follow the Pike compiler, not `Parser.Pike.split`, where the two
 * differ (each was checked by compiling a program with Pike 8.0.1116):
 *
 * - A backslash at the end of a line continues a `//` comment, a directive and
 *   a `"..."` string. A backslash followed by a blank does not.
 * - `#"..."`, `#(...#)`, `#[...#]` and `#{...#}` are strings that span lines.
 * - A directive may start after code on the same line, and a block comment
 *   inside a directive carries the directive over to the next line.
 */

export type TokenKind = "code" | "string" | "comment" | "directive";

export interface Token {
  readonly kind: TokenKind;
  /** Offset of the first character. */
  readonly start: number;
  /** Offset after the last character. */
  readonly end: number;
}

const TAB = 9, NEWLINE = 10, RETURN = 13, SPACE = 32;
const DOUBLE_QUOTE = 34, HASH = 35, SINGLE_QUOTE = 39, STAR = 42, SLASH = 47, BACKSLASH = 92;

/** Closing delimiter of a `#`-delimited string, by opening character. */
const HASH_DELIMITERS: Readonly<Record<string, string>> = { "(": "#)", "[": "#]", "{": "#}" };

/** `#"`, `#(`, ... with the blanks Pike allows after the `#`. */
const HASH_STRING = /#[ \t]*(["([{])/y;

/**
 * Code tokens, longest first. Characters above 127 belong to identifiers: a
 * Latin-1 source may use every one of them, and none is whitespace to Pike.
 * An operator that only some Pike versions know (`**`, `>>>`) is one token, so
 * that nothing is ever inserted into it.
 */
const CODE = new RegExp(
  [
    // `+ `[]= `->= `() and the like, also with several backticks.
    "`+(?:\\(\\)|\\[\\.\\.\\]|\\[\\]=?|->=?|>>>=?|<<=?|>>=?|[<>=!]=|\\*\\*=?|[-+*/%&|^]=?|[~!<>])",
    "`*[A-Za-z_$\\u0080-\\uffff][\\w$\\u0080-\\uffff]*",
    "0[xX][0-9a-fA-F]+\\w*|\\d+(?:\\.\\d+)?(?:[eE][-+]?\\d+)?\\w*",
    ">>>=|<<=|>>=|\\*\\*=|\\.\\.\\.|->\\?|\\?->|>>>",
    "\\.\\.|::|->|\\+\\+|--|\\*\\*|<<|>>|&&|\\|\\||[-+*/%&|^~=!<>]=",
    "[^]",
  ].join("|"),
  "y",
);

/** True for characters that separate tokens and are never part of one. */
function isSeparator(code: number): boolean {
  return code === SPACE || (code >= TAB && code <= RETURN);
}

/** Offset after a line break at `at`, or `at` when there is none. */
function skipLineBreak(source: string, at: number): number {
  if (source.charCodeAt(at) === NEWLINE) return at + 1;
  if (source.charCodeAt(at) === RETURN && source.charCodeAt(at + 1) === NEWLINE) return at + 2;
  return at;
}

/** Offset after an escape sequence; an escaped line break counts as one. */
function skipEscape(source: string, at: number): number {
  const afterBreak = skipLineBreak(source, at + 1);
  return Math.min(afterBreak > at + 1 ? afterBreak : at + 2, source.length);
}

/** End of a quoted literal. One that may not span lines stops before the line break. */
function quotedEnd(source: string, start: number, quote: number, spansLines: boolean): number {
  let at = start;
  while (at < source.length) {
    const code = source.charCodeAt(at);
    if (code === BACKSLASH) {
      at = skipEscape(source, at);
      continue;
    }
    if (code === quote) return at + 1;
    if (!spansLines && skipLineBreak(source, at) > at) return at;
    at++;
  }
  return source.length;
}

/** End of a string that starts with `#`, or -1 when `start` is not one. */
function hashStringEnd(source: string, start: number): number {
  HASH_STRING.lastIndex = start;
  const match = HASH_STRING.exec(source);
  if (match === null) return -1;
  if (match[1] === '"') return quotedEnd(source, HASH_STRING.lastIndex, DOUBLE_QUOTE, true);
  const close = source.indexOf(HASH_DELIMITERS[match[1]], HASH_STRING.lastIndex);
  return close < 0 ? source.length : close + 2;
}

/** End of the line, following backslash continuations. The line break is excluded. */
function continuedLineEnd(source: string, start: number): number {
  let at = start;
  for (;;) {
    const lineBreak = source.indexOf("\n", at);
    if (lineBreak < 0) return source.length;
    const end = source.charCodeAt(lineBreak - 1) === RETURN ? lineBreak - 1 : lineBreak;
    if (end <= start || source.charCodeAt(end - 1) !== BACKSLASH) return Math.max(end, start);
    at = lineBreak + 1;
  }
}

function blockCommentEnd(source: string, start: number): number {
  const close = source.indexOf("*/", start + 2);
  return close < 0 ? source.length : close + 2;
}

/** End of a directive: the line, its continuations and any block comment it opens. */
function directiveEnd(source: string, start: number): number {
  let at = start + 1;
  while (at < source.length) {
    const code = source.charCodeAt(at);
    const next = source.charCodeAt(at + 1);
    if (code === BACKSLASH) at = skipEscape(source, at);
    else if (code === DOUBLE_QUOTE || code === SINGLE_QUOTE) at = quotedEnd(source, at + 1, code, false);
    else if (code === SLASH && next === SLASH) return continuedLineEnd(source, at);
    else if (code === SLASH && next === STAR) at = blockCommentEnd(source, at);
    else if (skipLineBreak(source, at) > at) return at;
    else at++;
  }
  return source.length;
}

function readToken(source: string, start: number): Token {
  const code = source.charCodeAt(start);
  const next = source.charCodeAt(start + 1);
  if (code === SLASH && next === SLASH) {
    return { kind: "comment", start, end: continuedLineEnd(source, start) };
  }
  if (code === SLASH && next === STAR) {
    return { kind: "comment", start, end: blockCommentEnd(source, start) };
  }
  if (code === DOUBLE_QUOTE || code === SINGLE_QUOTE) {
    return { kind: "string", start, end: quotedEnd(source, start + 1, code, false) };
  }
  if (code === HASH) {
    const end = hashStringEnd(source, start);
    if (end >= 0) return { kind: "string", start, end };
    return { kind: "directive", start, end: directiveEnd(source, start) };
  }
  CODE.lastIndex = start;
  CODE.exec(source);
  return { kind: "code", start, end: CODE.lastIndex };
}

/** Split Pike source into tokens. Whitespace between tokens is not reported. */
export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < source.length) {
    if (isSeparator(source.charCodeAt(at))) {
      at++;
      continue;
    }
    const token = readToken(source, at);
    if (token.end <= at) throw new Error(`lexer made no progress at offset ${at}`);
    tokens.push(token);
    at = token.end;
  }
  return tokens;
}

/**
 * The part of a token that formatting must not change. Comments may be
 * re-indented and lose trailing blanks; directives may only lose trailing ones.
 */
function significantText(source: string, token: Token): string {
  const text = source.slice(token.start, token.end);
  if (token.kind === "comment") return text.replace(/[ \t\r]*(\n|$)[ \t]*/g, "$1");
  if (token.kind === "directive") return text.replace(/[ \t\r]+(?=\n|$)/g, "");
  return text;
}

/** True when both sources have the same tokens, whatever the whitespace between them. */
export function sameTokens(before: string, after: string): boolean {
  if (before === after) return true;
  const a = tokenize(before);
  const b = tokenize(after);
  if (a.length !== b.length) return false;
  return a.every((token, i) => {
    const other = b[i];
    return token.kind === other.kind && significantText(before, token) === significantText(after, other);
  });
}
