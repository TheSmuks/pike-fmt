# Architecture

## Overview

pike-fmt is a standalone Pike source code formatter built on web-tree-sitter and the
tree-sitter-pike grammar. It performs a depth-first tree walk of Pike source code,
and changes only the blanks at the start and at the end of lines. `operatorSpacing`
also changes the blanks between tokens.

### Data Flow

```
Pike source → tree-sitter parse → layout of rows → indentation → [operator spacing] → token guard
```

## Core Components

### `src/formatter.ts`

Entry points and options:
- `format(source, options?, parser)` — main entry point, returns the formatted string
- `formatWithReport(source, options?, parser)` — the same, with a `refused` flag
- `guardTokens(source, formatted)` — returns the input when formatting changed a token
- `normalizeOperatorSpacing(source)` — experimental operator spacing (Phase 4)

### `src/layout.ts`, `src/indent.ts`, `src/rows.ts`

`layOut(root, rows)` walks the tree once and gives each row a place relative to an earlier row: a number of levels, or "keep the distance". A row that starts a statement, a declaration, a brace or a label gets levels; every other row keeps its distance. `indentRows()` turns the places into text, and `readRows()` tells it from the lexer which rows start inside a string, a comment or a directive, and which are between `// pike-fmt: off` and `on`.

**Invariants:**
- Rows map one to one from input to output. Nothing is joined, split or removed, except blank lines at the end of the file.
- The lexer decides where strings and directives are, not the tree. Rows inside a string are never touched.
- Children of a node with a syntax error keep their distance; only what is well-formed inside them is laid out.
- The result is stable after one pass. Every decision that depends on a column of the input holds again for the output.

### `src/lexer.ts`

A small Pike lexer that does not use tree-sitter, because a parse tree is unreliable in half-written code:
- `tokenize(source)` — tokens with their offsets
- `sameTokens(before, after)` — the comparison behind the guard

**Invariant:** no output leaves the formatter with other tokens than its input. The guard runs on every call, in every mode. The lexer follows the Pike compiler; every token boundary it reports is also one to `Parser.Pike.split`.

### `src/text.ts`

Blanks and line endings. **Invariant:** only space and tab count as blanks. `trim()` and `\s` are not used on source text, because they also match U+00A0, a letter to Pike and the last byte of a UTF-8 `à`.

### `src/cli.ts`

CLI entry point. Handles argument parsing, file discovery, and I/O. File contents are decoded as Latin-1, one character per byte, so that every byte is written back as it was read. Supports:
- Stdin input (single file or pipe)
- Directory recursion (finds all `.pike` files)
- `--check`, `--diff`, `--list`, `-w`/`--write`, `--operator-spacing` modes

### `src/diff.ts`

TextEdit computation for LSP integration:
- `computeIndentEdits(oldText, newText)` — converts two strings into a minimal array of `TextEdit` objects
- `wouldChange(oldText, newText)` — returns `true` if the two strings differ

### `tests/helpers.ts`

Test harness with tree-sitter-pike initialization:
- `initParser()` — loads WASM grammar and returns configured `Parser`
- `formatSource(parser, source, options?)` — wrapper for `format()` with parser context
- `assertFormat(input, expected, options?)` — asserts formatted output matches expected
- `assertIdempotent(parser, source, options?)` — asserts formatting twice produces identical output
- `assertParses(parser, source)` — asserts a source string parses to a valid tree

## Project Structure

```
src/
  formatter.ts       # Entry points, options and the token guard
  layout.ts          # Where each row belongs, from the parse tree
  indent.ts          # Indentation and trailing blanks, from the layout
  rows.ts            # Which rows start inside a string, comment or directive, or in an off region
  lexer.ts           # Pike lexer, independent of tree-sitter; token comparison
  text.ts            # Blanks and line endings
  cli.ts             # CLI entry point (args, file I/O, modes)
  diff.ts            # TextEdit[] computation for LSP integration
tests/
  formatter.test.ts  # Integration tests against corpus fixtures
  diff.test.ts       # Unit tests for diff utilities
  tokens.test.ts     # Lexer, token guard, string contents
  alignment.test.ts  # What default mode changes and what it keeps
  regions.test.ts    # pike-fmt: off and on
  bytes.test.ts      # Encodings, line endings, CLI input and output
  helpers.ts         # Test harness with tree-sitter-pike init
  corpus/            # Input/expected fixture pairs (.pike files)
dist/                # Compiled JavaScript (gitignore)
tree-sitter-pike.wasm
```

## Dependencies

- **web-tree-sitter** (`0.26.8`) — tree-sitter runtime for Node.js
- **tree-sitter-pike.wasm** (bundled in repo root) — WASM grammar compiled with tree-sitter-cli 0.26.8

The web-tree-sitter version must match the tree-sitter-cli version used to compile the WASM grammar.
Mismatched versions cause runtime failures.

## References

- [docs/agent-files-guide.md](./docs/agent-files-guide.md) — Practical guide for writing effective architecture documentation
- [docs/ci.md](./docs/ci.md) — CI/CD workflow documentation