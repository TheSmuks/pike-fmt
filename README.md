<div align="center">

# pike-fmt

**A code formatter for [Pike](https://pike.lysator.liu.se/)** — consistent indentation and whitespace, from the command line, in CI and in your editor.

[![npm](https://img.shields.io/npm/v/pike-fmt?color=0066b8)](https://www.npmjs.com/package/pike-fmt)
[![CI](https://github.com/TheSmuks/pike-fmt/actions/workflows/ci.yml/badge.svg)](https://github.com/TheSmuks/pike-fmt/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](https://github.com/TheSmuks/pike-fmt/blob/main/LICENSE)

[Install](#install) · [Quick start](#quick-start) · [What it changes](#what-it-changes) · [Options](#options) · [Use in CI](#use-in-ci) · [Contributing](./CONTRIBUTING.md)

</div>

---

## What it gives you

- **One style, no debates.** Two-space indentation, the convention of Pike's own library.
- **Safe to run again.** Formatting a formatted file changes nothing.
- **Works on whole folders.** Point it at a directory and it finds the Pike files.
- **No Pike needed.** It runs on Node.js and brings its own parser.

Using VS Code, Neovim or Helix? The [Pike Language Server](https://github.com/TheSmuks/pike-language-server) already includes this formatter.

## Install

```bash
npm install -g pike-fmt
alias pike-fmt='node "$(npm root -g)/pike-fmt/dist/cli.js"'
```

The alias is needed in version 0.1.10: the command npm installs does not start by itself. Add the line to your `~/.bashrc` or `~/.zshrc` to keep it.

## Quick start

Take this file, `demo.pike`:

```pike
class Foo {
    int x=1;
  void create() {
     if (x) {
 write("a");
 }
 else {
   write("b");
 }
   }
}
```

Run `pike-fmt demo.pike` to print the result:

```pike
class Foo {
  int x=1;
  void create() {
    if (x) {
      write("a");
    } else {
      write("b");
    }
  }
}
```

Happy with it? Format every Pike file under the current folder in place:

```bash
pike-fmt -w .
```

## What it changes

| Always | Only with `--operator-spacing` |
|---|---|
| Indents with 2 spaces | Puts spaces around operators: `x=1+2` → `x = 1 + 2` |
| Joins `else` to the closing brace: `} else {` | Removes the space before call arguments: `f (x)` → `f(x)` |
| Removes trailing spaces and collapses repeated ones | |
| Shortens long runs of blank lines | |

Text inside strings and comments is kept. The opening brace stays on the line where you put it.

> **Warning:** `--operator-spacing` is experimental and can damage `#define` lines ([#30](https://github.com/TheSmuks/pike-fmt/issues/30)). Review the diff before you commit.

## Options

| Option | What it does |
|---|---|
| `-w`, `--write` | Write the result back to the files |
| `--check` | Exit with 1 if a file needs formatting |
| `--diff` | Show what would change |
| `--list` | List the files that would change |
| `--tab-size <n>` | Spaces per level, 2 by default |
| `--use-tabs` | Indent with tabs |
| `--no-final-newline` | Do not add a newline at the end of the file |
| `--operator-spacing` | Also adjust spacing around operators (experimental) |
| `--help` | Show the help text |

Give it files, folders or standard input: `pike-fmt < demo.pike`. It formats `.pike`, `.pmod` and `.lpc` files.

## Use in CI

Add the formatter to your project:

```bash
npm install --save-dev pike-fmt
```

Then fail the build when a file is not formatted:

```bash
node node_modules/pike-fmt/dist/cli.js --check .
```

It does not check syntax: a file with a syntax error is formatted as well as possible, not reported.

## Part of the Pike tooling family

| Project | What it does |
|---|---|
| [Pike Language Server](https://github.com/TheSmuks/pike-language-server) | Editor support for Pike in VS Code, Neovim, Helix and other LSP clients |
| [pike-fmt](https://github.com/TheSmuks/pike-fmt) | Code formatter for the command line and CI |
| [tree-sitter-pike](https://github.com/TheSmuks/tree-sitter-pike) | Fast, error-tolerant Pike parser |
| [pmp](https://github.com/TheSmuks/pmp) | Package manager for Pike modules |
| [PUnit](https://github.com/TheSmuks/punit-tests) | Unit-test framework |
| [pike-introspect](https://github.com/TheSmuks/pike-introspect) | Look up modules, classes and functions at runtime |

## Links

[Changelog](./CHANGELOG.md) · [Architecture](./ARCHITECTURE.md) · [Contributing](./CONTRIBUTING.md) · [Report an issue](https://github.com/TheSmuks/pike-fmt/issues) · [MIT License](./LICENSE)
