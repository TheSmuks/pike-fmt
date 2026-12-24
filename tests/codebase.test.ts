/**
 * Properties that hold for any real code, on real code.
 *
 * Always runs on the twelve files in corpus/pike-lib. Set PIKE_LIB to the lib/
 * directory of a Pike checkout to run on all of it; CI does, at a pinned commit.
 *
 * The token guard returns the input when formatting would change a token, so
 * comparing tokens alone would pass on a formatter that breaks everything. The
 * tests require that the guard never had to refuse, and check the text without
 * the lexer the guard uses. With `pike` installed, Pike's own tokenizer
 * compares the strings and code of every file as well.
 */

import { describe, test, expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { formatWithReport, type FormatOptions } from "../src/formatter";
import { getParser } from "./helpers";

const hasPike = spawnSync("pike", ["--version"]).status === 0;

const MODES: [name: string, options: Partial<FormatOptions>][] = [
  ["default", {}],
  ["operator spacing", { operatorSpacing: true }],
  ["tabs and operator spacing", { useTabs: true, tabSize: 4, operatorSpacing: true }],
];

const CODEBASES: [name: string, root: string, minimum: number][] = [
  ["the vendored files", join(import.meta.dir, "corpus", "pike-lib", "lib"), 12],
];
if (process.env.PIKE_LIB) CODEBASES.push(["PIKE_LIB", process.env.PIKE_LIB, 500]);

function pikeFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(pike|pmod)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/** The text without its blanks and line breaks. */
const withoutBlanks = (text: string) => text.replace(/[ \t\r\n]+/g, "");

/** The lines without the blanks around them, and without blank lines at the end. */
const contentOfLines = (text: string) => text.replace(/^[ \t]+|[ \t\r]+$/gm, "").trimEnd();

/** Prints the files whose code and string tokens differ. Input: lines of "before after name". */
const COMPARE = `
array(string) tokens(string file) {
  return filter(Parser.Pike.split(Stdio.read_file(file)), lambda(string t) {
    return sizeof(t - " " - "\\t" - "\\r" - "\\n") && !has_prefix(t, "//") && !has_prefix(t, "/*") && t[0] != '#'
      || has_prefix(t, "#\\"");
  });
}
int main() {
  foreach (Stdio.stdin.read() / "\\n" - ({ "" }), string line) {
    [string before, string after, string name] = line / "\\t";
    if (!equal(tokens(before), tokens(after))) write("%s\\n", name);
  }
}`;

function changedForPike(pairs: { name: string; before: string; after: string }[]): string {
  const dir = mkdtempSync(join(tmpdir(), "pike-fmt-codebase-"));
  try {
    const lines = pairs.map(({ name, before, after }, i) => {
      writeFileSync(join(dir, `${i}.a`), before, "latin1");
      writeFileSync(join(dir, `${i}.b`), after, "latin1");
      return `${i}.a\t${i}.b\t${name}`;
    });
    writeFileSync(join(dir, "compare.pike"), COMPARE);
    const result = spawnSync("pike", ["compare.pike"], { cwd: dir, input: lines.join("\n"), encoding: "latin1" });
    if (result.status !== 0) throw new Error(`comparison failed:\n${result.stderr}`);
    return result.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const [codebase, root, minimum] of CODEBASES) {
  describe(`every file of ${codebase}`, () => {
    const files = pikeFiles(root);

    // An empty or wrong directory must not pass.
    test("is found", () => expect(files.length).toBeGreaterThanOrEqual(minimum));

    for (const [mode, options] of MODES) {
      test(`keeps its tokens and is stable: ${mode}`, async () => {
        const parser = await getParser();
        const problems: string[] = [];
        const pairs = files.map((file) => {
          const name = relative(root, file);
          const before = readFileSync(file, "latin1");
          const { text: after, refused } = formatWithReport(before, options, parser);
          if (refused) problems.push(`${name}: refused by the token guard`);
          if (withoutBlanks(before) !== withoutBlanks(after)) problems.push(`${name}: text changed`);
          if (!options.operatorSpacing && contentOfLines(before) !== contentOfLines(after)) {
            problems.push(`${name}: changed inside a line`);
          }
          if (formatWithReport(after, options, parser).text !== after) problems.push(`${name}: not stable`);
          return { name, before, after };
        });
        expect(problems).toEqual([]);
        if (hasPike) expect(changedForPike(pairs)).toBe("");
      }, 120_000);
    }
  });
}
