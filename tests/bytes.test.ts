/**
 * Formatting moves blanks and nothing else: every other byte of a file, its
 * encoding and its line endings survive.
 *
 * The CLI tests run src/cli.ts on real files and compare bytes, because the
 * defects they pin are in how the CLI reads and writes.
 */

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asciiForParsing } from "../src/text";
import { formatSource, getParser } from "./helpers";

const repoRoot = join(import.meta.dir, "..");
const cli = join(repoRoot, "src", "cli.ts");
let dir = "";

beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "pike-fmt-bytes-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

function runCli(args: string[], input?: Buffer) {
  return spawnSync(process.execPath, [cli, ...args], { input, cwd: repoRoot });
}

/** Format a file in place and return its new bytes with what the CLI said. */
function writeMode(name: string, bytes: Buffer) {
  const path = join(dir, name);
  writeFileSync(path, bytes);
  const { status, stderr } = runCli(["-w", path]);
  return { bytes: readFileSync(path), status, stderr: stderr.toString() };
}

const HEAD = "int f() {\n      return 1;\n}\n";
const HEAD_FORMATTED = "int f() {\n  return 1;\n}\n";

describe("bytes survive pike-fmt -w", () => {
  const cases: [name: string, tail: Buffer][] = [
    ["latin1", Buffer.from("// \u00a9 1996 R\u00e4ksm\u00f6rg\u00e5s\nstring s = \"\u00e5\u00a0\";\n", "latin1")],
    ["utf8", Buffer.from("#charset utf-8\nint \u00e5lder = 3; // \u65e5\u672c\u8a9e \u{1f600}\nstring s = \"\u00e5\";\n")],
    // The UTF-8 form of "à" ends in 0xA0, which JavaScript's trim() removes.
    ["utf8-ends-in-a0", Buffer.from("// voil\u00e0\n//! \u00e0\nint x; // \u00e0\n")],
    ["utf8-bom", Buffer.from("// \ufeff\n")],
    ["every-high-byte", Buffer.concat([Buffer.from("// "), Buffer.from(Array.from({ length: 128 }, (_, i) => 128 + i)), Buffer.from("\n")])],
    ["form-feed", Buffer.from("// a\f\n\f\nint x;\v\n")],
  ];
  for (const [name, tail] of cases) {
    test(name, () => {
      const result = writeMode(`${name}.pike`, Buffer.concat([Buffer.from(HEAD), tail]));
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.bytes).toEqual(Buffer.concat([Buffer.from(HEAD_FORMATTED), tail]));
    });
  }

  test("standard input and output", () => {
    const tail = Buffer.from("// \u00a9 \u00e5\n", "latin1");
    const { stdout } = runCli([], Buffer.concat([Buffer.from(HEAD), tail]));
    expect(stdout).toEqual(Buffer.concat([Buffer.from(HEAD_FORMATTED), tail]));
  });

  test("--diff shows the bytes of the file and the name of the file", () => {
    const path = join(dir, "sm\u00f6rg\u00e5s.pike");
    writeFileSync(path, Buffer.from("    int x; // \u00a9\n", "latin1"));
    const { stdout } = runCli(["--diff", path]);
    expect(stdout.includes(Buffer.from("+int x; // \u00a9\n", "latin1"))).toBe(true);
    expect(stdout.includes(Buffer.from(`--- ${path}\n`))).toBe(true);
  });

  test("a file with NUL bytes is left alone and named", () => {
    const utf16 = Buffer.from(HEAD, "utf16le");
    const result = writeMode("utf16.pike", utf16);
    expect(result.bytes).toEqual(utf16);
    expect(result.stderr).toContain("utf16.pike");
    expect(result.stderr).toContain("NUL");
    expect(result.status).toBe(0);
  });
});

describe("line endings", () => {
  test("CRLF stays CRLF", async () => {
    const source = "int f() {\r\n\r\n    return 1;   \r\n/* a\r\n * b */\r\n}\r\n";
    expect(await formatSource(source)).toBe("int f() {\r\n\r\n  return 1;\r\n  /* a\r\n   * b */\r\n}\r\n");
  });

  test("a missing final newline is added in the style of the file", async () => {
    expect(await formatSource("int x;\r\nint y;")).toBe("int x;\r\nint y;\r\n");
  });

  test("mixed endings become the more common one", async () => {
    expect(await formatSource("int x;\r\nint y;\r\nint z;\n")).toBe("int x;\r\nint y;\r\nint z;\r\n");
    expect(await formatSource("int x;\nint y;\nint z;\r\n")).toBe("int x;\nint y;\nint z;\n");
  });

  test("line breaks inside a string are part of the string", async () => {
    const source = "  int x;\nstring s = #\"a\r\nb\nc\r\n\";\nint y;\n";
    expect(await formatSource(source)).toBe(source.slice(2));
    const crlf = "  int x;\r\nstring s = #\"a\nb\";\r\nint y;\r\n";
    expect(await formatSource(crlf)).toBe(crlf.slice(2));
  });

  test("a continued directive stays continued", async () => {
    const source = "#define A 1 \\\r\n  + 2\r\nint x;\r\n";
    expect(await formatSource(source)).toBe(source);
  });
});

test("a UTF-8 name read byte by byte is not a syntax error", async () => {
  // Read as Latin-1, "\u00e9" is a letter and a copyright sign.
  const asLatin1 = Buffer.from("int \u00e9 = 1; string s = \"\u00e9\";\n").toString("latin1");
  const parser = await getParser();
  expect(parser.parse(asLatin1)?.rootNode.hasError).toBe(true);
  expect(parser.parse(asciiForParsing(asLatin1))?.rootNode.hasError).toBe(false);
  expect(asciiForParsing(asLatin1).length).toBe(asLatin1.length);
});
