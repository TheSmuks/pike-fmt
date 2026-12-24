/**
 * Formatting must never change a token.
 *
 * Three layers: the lexer finds the tokens Pike finds, the guard refuses output
 * whose tokens differ, and the formatter leaves string contents alone.
 *
 * Tests that state what Pike does run `pike` and are skipped without it.
 */

import { describe, test, expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tokenize, sameTokens } from "../src/lexer";
import { guardTokens } from "../src/formatter";
import { formatSource } from "./helpers";

const hasPike = spawnSync("pike", ["--version"]).status === 0;

/** Compile and run a program; its standard output, or an error with Pike's message. */
function runPike(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), "pike-fmt-run-"));
  try {
    writeFileSync(join(dir, "program.pike"), source, "latin1");
    const result = spawnSync("pike", ["program.pike"], { cwd: dir, encoding: "latin1" });
    if (result.status !== 0) throw new Error(`pike failed:\n${result.stderr}\n${source}`);
    return result.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const texts = (source: string) => tokenize(source).map((t) => source.slice(t.start, t.end));

describe("lexer", () => {
  const cases: [name: string, source: string, expected: string[]][] = [
    ["string with an escaped quote", `a="x\\"  y";`, ["a", "=", `"x\\"  y"`, ";"]],
    ["unterminated string stops at the line end", `a="x\nb`, ["a", "=", `"x`, "b"]],
    ["string continued by a backslash", `"a  \\\n  b" c`, [`"a  \\\n  b"`, "c"]],
    ["multi-line string", `#"a \n b\\" " c`, [`#"a \n b\\" "`, "c"]],
    ["delimited strings", `#(a " \n#) #[b\n#] #{c\n#} d`, [`#(a " \n#)`, "#[b\n#]", "#{c\n#}", "d"]],
    ["character literals", `'"' '\\'' ' ' x`, [`'"'`, `'\\''`, `' '`, "x"]],
    ["comments", "a // b  \nc /* d\n e */ f", ["a", "// b  ", "c", "/* d\n e */", "f"]],
    ["line comment continued by a backslash", "// a \\\nb\nc", ["// a \\\nb", "c"]],
    ["backslash and blank do not continue", "// a \\ \nb", ["// a \\ ", "b"]],
    ["directive with continuation", "#define A 1 \\\n + 2\nb", ["#define A 1 \\\n + 2", "b"]],
    ["directive with CRLF continuation", "#define A 1 \\\r\n + 2\r\nb", ["#define A 1 \\\r\n + 2", "b"]],
    ["directive carried on by a comment", "#define A /* x\n y */ 2\nb", ["#define A /* x\n y */ 2", "b"]],
    ["directive with a comment opener in a string", `#define A "/*"\nb`, [`#define A "/*"`, "b"]],
    ["directive after code", "a; #define B 1\nc", ["a", ";", "#define B 1", "c"]],
    ["operator identifiers", "`+(a) `[]=(b) `->=(c)", ["`+", "(", "a", ")", "`[]=", "(", "b", ")", "`->=", "(", "c", ")"]],
    ["longest operators", "a<<=b->c::d...e", ["a", "<<=", "b", "->", "c", "::", "d", "...", "e"]],
    ["ranges are not decimals", "1..3 1.5e-3", ["1", "..", "3", "1.5e-3"]],
    ["bytes above 127 belong to identifiers", "\u00e5\u00a0 b", ["\u00e5\u00a0", "b"]],
  ];
  for (const [name, source, expected] of cases) {
    test(name, () => expect(texts(source)).toEqual(expected));
  }
});

describe("sameTokens", () => {
  const cases: [name: string, before: string, after: string, same: boolean][] = [
    ["indentation", "a;\n  b;", "  a;\nb;", true],
    ["spaces around an operator", "a=1", "a = 1", true],
    ["trailing blanks in a comment", "/* a  \n * b */", "/* a\n   * b */", true],
    ["trailing blanks in a directive", "#define A 1  \n", "#define A 1\n", true],
    ["two operators merged", "a- -1", "a--1", false],
    ["two identifiers merged", "int x", "intx", false],
    ["an operator split", "a->b", "a - > b", false],
    ["blanks inside a string", `"a  b"`, `"a b"`, false],
    ["trailing blanks in a multi-line string", `#"a  \nb"`, `#"a\nb"`, false],
    ["blanks inside a directive", "#define A  1", "#define A 1", false],
    ["text of a comment", "// a  b", "// a b", false],
    ["a backslash that starts to continue", "#define A 1 \\ \nb;", "#define A 1 \\\nb;", false],
    ["a lost character", "#define X(a) a+b", "#define X a) a b", false],
  ];
  for (const [name, before, after, same] of cases) {
    test(name, () => expect(sameTokens(before, after)).toBe(same));
  }
});

describe("guard", () => {
  test("returns formatted text whose tokens are the same", () => {
    expect(guardTokens("  a;", "a;\n")).toEqual({ text: "a;\n", refused: false });
  });

  test("returns the input when a token changed", () => {
    expect(guardTokens(`x = "a  b";`, `x = "a b";`)).toEqual({ text: `x = "a  b";`, refused: true });
  });
});

describe("string contents", () => {
  // The function around them needs formatting, so an unchanged file (what the
  // guard returns when it refuses) does not pass.
  const cases: [name: string, declaration: string][] = [
    ["trailing blanks in a multi-line string", `string b = #"line one   \n   two  spaces  \n";`],
    ["a string continued by a backslash", `string b = "one   \\\n   two\t\\\n\tthree";`],
    ["delimited strings", `string b = #(one   \n  "two  \n#);`],
    ["a string after a syntax error", `int y = ;\nstring b = #"one   \n  two  \n";`],
  ];
  for (const [name, declaration] of cases) {
    test(`keeps ${name}`, async () => {
      const result = await formatSource(`int f() {\n      return 1;\n}\n${declaration}\n`);
      expect(result).toBe(`int f() {\n  return 1;\n}\n${declaration}\n`);
    });
  }
});

test("keeps the spacing inside directives", async () => {
  const directives = `#define LOCALE(X,Y)\t_STR_LOCALE("sitebuilder",X,Y)\n#define LONGER_NAME      1\n`;
  expect(await formatSource(`${directives}int f() {\n      return 1;\n}\n`))
    .toBe(`${directives}int f() {\n  return 1;\n}\n`);
});

describe.skipIf(!hasPike)("a formatted program still does the same", () => {
  const programs: [name: string, source: string][] = [
    ["multi-line strings", `int main() {\n      write("%O", #"a   \n  b  \n");\n}\nstring s() {\nreturn "x";\n}\n`],
    ["delimited strings", `string s() {\nreturn "x";\n}\nint main() {\n      write("%O", #(c   \n "d  \n#) + s());\n}\n`],
    ["string continuation", `string s() {\nreturn "x";\n}\nint main() {\n      write("%O", "a   \\\n   b" + s());\n}\n`],
    // Stripping the blank after the backslash would swallow the next line.
    ["comment that ends in backslash and blank", `int main() {\n      // a \\ \n      write("kept");\n}\n`],
    ["directive that ends in a comment", `#define A 1 /* c  \n   c */ + 2\nint main() {\n      write("%O", A);\n}\n`],
  ];
  for (const [name, source] of programs) {
    test(name, async () => {
      const formatted = await formatSource(source);
      expect(formatted).not.toBe(source);
      expect(runPike(formatted)).toBe(runPike(source));
    });
  }
});
