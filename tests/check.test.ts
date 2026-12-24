/** `--check` tells files that need formatting from files the parser could not read completely. */

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatWithReport } from "../src/formatter";
import { getParser } from "./helpers";

const repoRoot = join(import.meta.dir, "..");
const files = {
  "clean.pike": "int x;\n",
  "messy.pike": "  int x;\n",
  "broken.pike": "int f( {\n",
  "messy-and-broken.pike": "int g() {\n      a();\n}\nint f( {\n",
};
let dir = "";

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "pike-fmt-check-"));
  for (const [name, source] of Object.entries(files)) writeFileSync(join(dir, name), source);
});
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

function check(...names: (keyof typeof files)[]) {
  const args = [join(repoRoot, "src", "cli.ts"), "--check", ...names.map((name) => join(dir, name))];
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { cwd: repoRoot, encoding: "utf-8" });
  return { status, stdout, stderr: stderr.replaceAll(`${dir}/`, "") };
}

const NEEDS_FORMATTING = "needs formatting:\n";
const NOT_PARSED = "not parsed completely (a syntax error, or a macro used as syntax):\n";

describe("--check", () => {
  test("says nothing about a formatted file", () => {
    expect(check("clean.pike")).toEqual({ status: 0, stdout: "", stderr: "" });
  });

  test("names the files that need formatting and exits with 1", () => {
    expect(check("clean.pike", "messy.pike")).toEqual({ status: 1, stdout: "", stderr: `${NEEDS_FORMATTING}  messy.pike\n` });
  });

  test("names a file with a parse error and does not fail for it", () => {
    expect(check("clean.pike", "broken.pike")).toEqual({ status: 0, stdout: "", stderr: `${NOT_PARSED}  broken.pike\n` });
  });

  test("lists the two groups separately", () => {
    expect(check("messy.pike", "broken.pike", "messy-and-broken.pike")).toEqual({
      status: 1,
      stdout: "",
      stderr: `${NEEDS_FORMATTING}  messy-and-broken.pike\n  messy.pike\n${NOT_PARSED}  broken.pike\n  messy-and-broken.pike\n`,
    });
  });
});

test("formatWithReport reports parse errors", async () => {
  const parser = await getParser();
  expect(formatWithReport("int x;\n", {}, parser).hasParseErrors).toBe(false);
  expect(formatWithReport("int f( {\n", {}, parser).hasParseErrors).toBe(true);
});
