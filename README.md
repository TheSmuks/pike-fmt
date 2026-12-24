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
- **Never changes your code.** Every result is checked token by token against the input. If anything but whitespace differs, the file is left as it was and you get a warning.
- **Keeps your encoding and line endings.** Latin-1, UTF-8 and CRLF files stay what they are.
- **Works on whole folders.** Point it at a directory and it finds the Pike files.
- **No Pike needed.** It runs on Node.js and brings its own parser.

Using VS Code, Neovim or Helix? The [Pike Language Server](https://github.com/TheSmuks/pike-language-server) already includes this formatter.

## Install

```bash
npm install -g pike-fmt
```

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
    }
    else {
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
| Indents with 2 spaces | Puts spaces around operators and after commas: `x=f(1+2,y)` → `x = f(1 + 2, y)` |
| Moves the lines that continue a statement along with it, so aligned code and comments stay aligned | Removes the space before call arguments: `f (x)` → `f(x)` |
| Removes blanks at the ends of lines and blank lines at the end of the file | |

Nothing else changes: spacing inside a line stays, in code and in `#define` lines, and no line is joined, split or removed.

Aligned code keeps the layout you or Emacs gave it:

```pike
mapping m = ([ "a":   1,
               "bb":  2 ]);
```

Tabs in the input count as 8 columns. Next to a syntax error the lines keep their indentation, because the structure there is a guess.

A file keeps the line ending it uses, LF or CRLF. If it mixes them, every line gets the more common one, except line breaks inside strings.

Files are read and written byte by byte, so any encoding that extends ASCII works, whatever `#charset` says. Files with NUL bytes, such as UTF-16, are skipped with a message.

Text inside strings and comments is kept; the lines of a comment move with its first line. The opening brace stays on the line where you put it.

`--operator-spacing` only fills in missing blanks: wider gaps, types such as `mapping(string:int)`, unary operators, strings, comments and directives stay as they are. One case to know about: a macro that turns its argument into a string (`#define S(x) #x`) sees the new blanks, so `S(a+b)` becomes `"a + b"`.

### Keep a part as it is

The lines between these two comments are left alone, up to the end of the file if there is no `on`:

```pike
// pike-fmt: off
constant matrix = ({ 1,0,0,
                       0,1,0,
                         0,0,1 });
// pike-fmt: on
```

Each comment needs to be a `//` comment with nothing else in it. Only line endings are still made uniform inside a region.

## Options

| Option | What it does |
|---|---|
| `-w`, `--write` | Write the result back to the files |
| `--check` | Name the files that need formatting and exit with 1 if there are any |
| `--diff` | Show what would change |
| `--list` | List the files that would change |
| `--tab-size <n>` | Spaces per level, 2 by default |
| `--use-tabs` | Indent with tabs |
| `--no-final-newline` | Do not add a newline at the end of the file |
| `--operator-spacing` | Also put blanks around operators and after commas |
| `--help` | Show the help text |
| `--version` | Show the version |

Give it files, folders or standard input: `pike-fmt < demo.pike`. It formats `.pike`, `.pmod` and `.lpc` files.

## Use in CI

Add the formatter to your project:

```bash
npm install --save-dev pike-fmt
```

Then fail the build when a file is not formatted:

```bash
npx pike-fmt --check .
```

Files the parser could not read completely are named separately and do not fail the check. The cause can be a syntax error, or a macro used as syntax. Such files are formatted as well as possible; a second run can change their indentation again.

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
