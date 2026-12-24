/**
 * `operatorSpacing` changes the blanks between two tokens on one line and
 * nothing else. The guard would hide a violation by returning the input, so
 * every case also checks that it did not have to.
 */

import { describe, test, expect } from "bun:test";
import { formatWithReport } from "../src/formatter";
import { getParser } from "./helpers";

async function space(source: string, opts = {}): Promise<string> {
  const parser = await getParser();
  const options = { operatorSpacing: true, ...opts };
  const report = formatWithReport(source, options, parser);
  expect(report.refused).toBe(false);
  expect(formatWithReport(report.text, options, parser).text).toBe(report.text);
  return report.text;
}

const statement = (code: string) => `void f() {\n  ${code}\n}\n`;

describe("adds missing blanks", () => {
  const cases: [before: string, after: string][] = [
    ["x=1+2;", "x = 1 + 2;"],
    ["int a=1,b=2;", "int a = 1, b = 2;"],
    ["x=a|b&c^d;", "x = a | b & c ^ d;"],
    ["if (a==b&&c!=d||e<=f) g();", "if (a == b && c != d || e <= f) g();"],
    ["x=a?b:c;", "x = a ? b : c;"],
    ["x<<=1; y=z>>2; a%=3;", "x <<= 1; y = z >> 2; a %= 3;"],
    ["f(a,b,@c);", "f(a, b, @c);"],
    ["x = ({1,2,});", "x = ({1, 2,});"],
    ["x=(int)-1; y=a- -1; z=a-1;", "x = (int)-1; y = a - -1; z = a - 1;"],
    ["x=(a)-1;", "x = (a) - 1;"],
    ["return a+b;", "return a + b;"],
    ["for (int i=0;i<3;i++) g(i);", "for (int i = 0;i < 3;i++) g(i);"],
    ["x=`+(1,2);", "x = `+(1, 2);"],
    ["x=a/*c*/+b;//d", "x = a/*c*/ + b;//d"],
  ];
  for (const [before, after] of cases) {
    test(before, async () => expect(await space(statement(before))).toBe(statement(after)));
  }

  test("in declarations", async () => {
    expect(await space("constant a=1;\nenum E {A=1,B}\nvoid f(int x=1) {}\n"))
      .toBe("constant a = 1;\nenum E {A = 1, B}\nvoid f(int x = 1) {}\n");
  });
});

test("removes the blanks before call arguments", async () => {
  expect(await space(statement("f (x); a->b  (1); if (x) return (x);")))
    .toBe(statement("f(x); a->b(1); if (x) return (x);"));
});

describe("keeps", () => {
  const cases: [name: string, source: string][] = [
    ["unary operators", statement("x = -1; y = !a; z = ~b; ++c; d--; e = &g;")],
    ["types", "mapping(string:int|array(int)) m;\nfunction(int:void) f;\nint(0..5)|string s;\narray(int|float) a;\n"],
    ["ranges, arrows and scopes", statement("a[1..<2]; a->b; a::b; ::c(); a.b;")],
    ["labels and mapping pairs", statement("switch (a) { case 1..3: default: } m = ([ \"a\":1 ]);")],
    ["wider gaps", statement("a   = 1;\n  bbb =  2;")],
    ["strings and characters", statement("x = \"a.  b,c=d\"; y = '='; z = #\"a=b\n,c\";")],
    ["comments", statement("x = 1; // a=b,c\n  /* a=b\n     c,d */")],
    ["directives", "#define X(a) a+b\n#define Y(a,b) \\\n  a=b,c\n#if A>1&&B\nint x;\n#endif\n"],
    ["off regions", "// pike-fmt: off\nint x=1;\n// pike-fmt: on\nint y;\n"],
    ["a body on one line", "int f() { return 1; }\n"],
  ];
  for (const [name, source] of cases) {
    test(name, async () => expect(await space(source)).toBe(source));
  }
});

describe("aligned lines follow", () => {
  const cases: [name: string, before: string, after: string][] = [
    ["an inserted blank", "x=f(a,\n      b,\n      c);", "x = f(a,\n        b,\n        c);"],
    ["a removed blank", "f (a,\n     b);", "f(a,\n    b);"],
    ["nested brackets", "x=f(a=1,g(b,\n            c),\n      d);", "x = f(a = 1, g(b,\n                 c),\n        d);"],
    ["a lambda body", "x=f(lambda() {\n        a=1;\n      });", "x = f(lambda() {\n          a = 1;\n        });"],
    ["a bracket on a line of a string, which stays", "    x=#\"a\n   \"+f(b,\n        c);", "x = #\"a\n   \" + f(b,\n          c);"],
    ["a comment under a comment", "a=b;  // one\n        // two", "a = b;  // one\n          // two"],
    ["not when the bracket ends its line", "x=f(\n    a=1);", "x = f(\n    a = 1);"],
  ];
  for (const [name, before, after] of cases) {
    test(name, async () => expect(await space(statement(before))).toBe(statement(after)));
  }

  test("with tabs", async () => {
    expect(await space("void f() {\n\tx=f(a,\n\t    b);\n\tf (a,\n\t   b);\n}\n", { useTabs: true }))
      .toBe("void f() {\n\tx = f(a,\n\t      b);\n\tf(a,\n\t  b);\n}\n");
  });
});
