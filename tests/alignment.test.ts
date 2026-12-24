/**
 * Default mode changes the blanks at the start and at the end of lines only,
 * and lines that continue a statement move with it.
 *
 * Inputs are written the way Emacs' pike-mode lays code out, with the whole
 * statement at the wrong depth, so each case shows the shift.
 */

import { describe, test, expect } from "bun:test";
import { formatSource, assertIdempotent } from "./helpers";

async function expectFormat(input: string, expected: string, opts = {}) {
  expect(await formatSource(input, opts)).toBe(expected);
  await assertIdempotent(input, opts);
}

/** Wrap lines in a function whose body sits at column 6 in the input and 2 in the output. */
function inFunction(...lines: string[]): [input: string, expected: string] {
  const wrap = (indent: string) => ["void f() {", ...lines.map((l) => (l === "" ? "" : indent + l)), "}", ""].join("\n");
  return [wrap("      "), wrap("  ")];
}

describe("interior spacing is kept", () => {
  test("columns in code", () =>
    expectFormat("int    a = 1;\nstring b   = \"\";\t// x\n", "int    a = 1;\nstring b   = \"\";\t// x\n"));

  test("columns in directives", () =>
    expectFormat("  #define LOCALE(X,Y)\t_STR(\"x\",X,Y)\n#define A   1  \n", "#define LOCALE(X,Y)\t_STR(\"x\",X,Y)\n#define A   1\n"));

  test("blank lines and line structure", () =>
    expectFormat("int a;\n\n\n\n  int b;\n\n\n", "int a;\n\n\n\nint b;\n"));
});

describe("continuation lines keep their distance", () => {
  const cases: [name: string, lines: string[]][] = [
    ["mapping aligned under its bracket", ['mapping m = ([ "a":   1,', '              "bb":  2 ]);']],
    ["call with nested brackets", ["foo(a,", "    bar(b,", "        ({ c,", "           d })));"]],
    ["string over several lines", ['string s = "a"', '           "b";']],
    ["declaration with parameters", ["function g = lambda(int a,", "                    int b) { return a; };"]],
    ["condition", ["if (a &&", "    (b ||", "     c))", "  g();"]],
    ["lambda aligned to its bracket", ["foo(lambda(int a) {", "      return a;", "    }, 1);"]],
    ["catch in Emacs style", ["mixed err = catch {", "    g();", "  };"]],
    ["comment between arguments", ["foo(a,", "    // why", "    /* or", "       this */", "    b);"]],
    ["lambda with code after its brace", ["foo", "  ->bar(lambda(object v)", "        { g(v);", "        });"]],
  ];
  for (const [name, lines] of cases) {
    test(name, () => expectFormat(...inFunction(...lines)));
  }

  test("tabs count as eight columns", () =>
    expectFormat("void f() {\n    foo(aaaa,\n\tb);\n}\n", "void f() {\n  foo(aaaa,\n      b);\n}\n"));

  test("function parameters", () =>
    expectFormat("class C {\nint foo(int a,\n        int b)\n{\nreturn a;\n}\n}\n",
      "class C {\n  int foo(int a,\n          int b)\n  {\n    return a;\n  }\n}\n"));

  test("with tab indentation the alignment is kept as it is written", () =>
    expectFormat("void f() {\n\t\tfoo(a,\n\t\t    b);\n}\n", "void f() {\n\tfoo(a,\n\t    b);\n}\n", { useTabs: true, tabSize: 4 }));
});

describe("statements inside an expression", () => {
  test("a body without a layout of its own is indented", () =>
    expectFormat("void f() {\nfoo(lambda() {\ng();\n  h();\n});\n}\n", "void f() {\n  foo(lambda() {\n    g();\n    h();\n  });\n}\n"));

  test("a directive in an aligned body does not count as layout", () =>
    expectFormat("void f() {\n      mixed e = catch {\n          g();\n#if 1\n          h();\n#endif\n        };\n}\n",
      "void f() {\n  mixed e = catch {\n      g();\n#if 1\n      h();\n#endif\n    };\n}\n"));
});

describe("statements", () => {
  test("else belongs to the nearest if without one", () =>
    expectFormat("void f() {\nif (a)\nif (b) x();\nelse if (c)\nif (d)\ny();\nelse z();\n}\n",
      "void f() {\n  if (a)\n    if (b) x();\n    else if (c)\n      if (d)\n        y();\n      else z();\n}\n"));

  // The grammar gives this else to the outer if.
  test("else in a brace-less loop", () =>
    expectFormat("void f() {\nforeach (a, b)\nif (c)\nif (d)\nx();\nelse y();\n}\n",
      "void f() {\n  foreach (a, b)\n    if (c)\n      if (d)\n        x();\n      else y();\n}\n"));

  test("a function after a comment on its line", () =>
    expectFormat("class C {\n/* p */ int f()\n{\ng();\n}\n}\n", "class C {\n  /* p */ int f()\n  {\n    g();\n  }\n}\n"));

  test("a condition that continues at its keyword moves as one", () =>
    expectFormat("void f() {\n  if (a\n  || (b &&\n      c))\n    x();\n}\n", "void f() {\n  if (a\n      || (b &&\n          c))\n    x();\n}\n"));

  test("a directive inside a condition is not part of it", () =>
    expectFormat("void f() {\n    if (catch {\n        g();\n#if 1\n        h();\n#endif\n      })\n      x();\n}\n",
      "void f() {\n  if (catch {\n      g();\n#if 1\n      h();\n#endif\n    })\n    x();\n}\n"));

  test("the end of a condition on its own line", () =>
    expectFormat("void f() {\nif (\n  a\n) {\nx();\n}\n}\n", "void f() {\n  if (\n    a\n  ) {\n    x();\n  }\n}\n"));

  test("a condition after do", () =>
    expectFormat("void f() {\ndo\nx();\nwhile (a &&\n       b);\n}\n", "void f() {\n  do\n    x();\n  while (a &&\n         b);\n}\n"));
});

describe("half-written code", () => {
  test("is not flattened", async () => {
    const source = "class C {\n  void f() {\n    if (a) {\n      g(;\n      h();\n    }\n  }\n";
    expect(await formatSource(source)).toBe(source);
  });

  test("an unterminated string keeps its text to the end of the file", async () => {
    const source = "int x;\nstring s = #\"a  \n\n";
    expect(await formatSource(`  ${source}`)).toContain("s = #\"a  \n\n");
  });
});
