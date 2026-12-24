#!/usr/bin/env node
/**
 * pike-fmt CLI — Standalone Pike source code formatter.
 *
 * Usage:
 *   pike-fmt [options] [file]
 *   cat file.pike | pike-fmt [options]
 *
 * Options:
 *   --tab-size <n>       Number of spaces per indent level (default: 2)
 *   --use-tabs           Use tab characters instead of spaces
 *   --no-final-newline   Do not ensure file ends with newline
 *   --check              Name files that need formatting, exit non-zero if any
 *   --diff               Show unified diff of changes
 *   --list               List files that would be changed
 *   --operator-spacing   Also put blanks around operators and after commas
 *   -w, --write          Write formatted output back to file (in-place)
 *   --wasm-path <path>   Path to tree-sitter-pike.wasm (or set PIKE_FMT_WASM env var)
 *   --help               Show this help message
 *   --version            Show the version
 *
 * Exit codes:
 *   0  Success (formatted output written, or already formatted with --check)
 *   1  Error (I/O error), or formatting needed (with --check)
 *   2  Invalid arguments
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { Parser } from "web-tree-sitter";
import { formatWithReport, FormatOptions, FormatReport, DEFAULT_OPTIONS } from "./formatter";

/**
 * Directory of the running script, resolved at runtime.
 *
 * Not `__dirname`: the bundler (`bun build --target node`) substitutes that
 * for a string literal of the *build machine's* source directory, which does
 * not exist on any machine that installs the package. `import.meta.url`
 * survives bundling and reflects where the script actually lives.
 */
const scriptDir = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// CLI argument parsing
// ---------------------------------------------------------------------------

interface CliOpts {
  tabSize: number;
  useTabs: boolean;
  insertFinalNewline: boolean;
  check: boolean;
  diff: boolean;
  list: boolean;
  write: boolean;
  inputPaths: string[];
  operatorSpacing: boolean;
  wasmPath?: string;
}

function parseArgs(argv: string[]): CliOpts {
  const opts: CliOpts = {
    tabSize: DEFAULT_OPTIONS.tabSize,
    useTabs: DEFAULT_OPTIONS.useTabs,
    insertFinalNewline: DEFAULT_OPTIONS.insertFinalNewline,
    check: false,
    diff: false,
    list: false,
    write: false,
    inputPaths: [],
    operatorSpacing: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--tab-size": {
        const num = parseInt(argv[++i], 10);
        if (isNaN(num) || num < 1 || num > 16) {
          console.error("error: --tab-size must be 1-16");
          process.exit(2);
        }
        opts.tabSize = num;
        break;
      }
      case "--use-tabs":
        opts.useTabs = true;
        break;
      case "--no-final-newline":
        opts.insertFinalNewline = false;
        break;
      case "--check":
        opts.check = true;
        break;
      case "--diff":
        opts.diff = true;
        break;
      case "--list":
        opts.list = true;
        break;
      case "-w":
      case "--write":
        opts.write = true;
        break;
      case "--operator-spacing":
        opts.operatorSpacing = true;
        break;
      case "--wasm-path":
        opts.wasmPath = argv[++i];
        break;
      case "--help":
        printHelp();
        process.exit(0);
      case "--version":
        console.log(getVersion());
        process.exit(0);
      default:
        if (arg.startsWith("-")) {
          console.error(`error: unknown option: ${arg}`);
          process.exit(2);
        }
        opts.inputPaths.push(arg);
    }
  }

  if (opts.inputPaths.length === 0 && (opts.check || opts.diff || opts.list || opts.write)) {
    console.error("error: --check/--diff/--list/--write requires a file or directory argument");
    process.exit(2);
  }

  return opts;
}

function printHelp(): void {
  console.log(`pike-fmt ${getVersion()}
Standalone Pike source code formatter using tree-sitter-pike.

Usage: pike-fmt [options] [file]
       cat file.pike | pike-fmt [options]
       pike-fmt --check [file...]
       pike-fmt --diff [file...]
       pike-fmt -w [file...]

Options:
  --tab-size <n>       Number of spaces per indent level (default: 2)
  --use-tabs           Use tab characters instead of spaces
  --no-final-newline   Do not ensure file ends with newline
  --check              Name files that need formatting, exit non-zero if any
  --diff               Show unified diff of changes
  --list               List files that would be changed
  --operator-spacing   Also put blanks around operators and after commas
  -w, --write          Write formatted output back to file (in-place)
  --wasm-path <path>   Path to tree-sitter-pike.wasm (or set PIKE_FMT_WASM env var)
  --help               Show this help message
  --version            Show the version

Exit codes:
  0  Success — formatted output written to stdout, or file is formatted (--check)
  1  Error — I/O error, or formatting needed (with --check)
  2  Invalid arguments
Supported file extensions: .pike, .lpc, .pmod
`);
}

function getVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(scriptDir, "../package.json"), "utf8"));
    return pkg.version;
  } catch {
    return "unknown";
  }
}

// ---------------------------------------------------------------------------
// Tree-sitter-pike initialization
// ---------------------------------------------------------------------------

let parser: Parser;
let initialized = false;

async function initParser(wasmPathOverride?: string): Promise<void> {
  if (initialized) return;
  await Parser.init();
  parser = new Parser();

  let wasmPath: string | undefined;

  // 1. Explicit --wasm-path flag
  if (wasmPathOverride) {
    wasmPath = wasmPathOverride;
  }

  // 2. PIKE_FMT_WASM environment variable
  if (!wasmPath && process.env.PIKE_FMT_WASM) {
    wasmPath = process.env.PIKE_FMT_WASM;
  }

  // 3. Search paths
  if (!wasmPath) {
    const searchPaths = [
      path.join(scriptDir, "tree-sitter-pike.wasm"),
      path.join(scriptDir, "..", "tree-sitter-pike.wasm"),
      path.join(scriptDir, "..", "..", "tree-sitter-pike.wasm"),
      path.join(process.cwd(), "tree-sitter-pike.wasm"),
    ];

    for (const p of searchPaths) {
      try {
        fs.accessSync(p, fs.constants.R_OK);
        wasmPath = p;
        break;
      } catch {
        // Continue searching
      }
    }
  }

  if (!wasmPath) {
    console.error("error: tree-sitter-pike.wasm not found");
    process.exit(1);
  }

  try {
    const { Language } = await import("web-tree-sitter");
    const lang = await Language.load(wasmPath);
    parser.setLanguage(lang);
    initialized = true;
  } catch (err) {
    console.error(`error: failed to load tree-sitter-pike grammar: ${(err as Error).message}`);
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

function toFormatOpts(opts: CliOpts): FormatOptions {
  return {
    tabSize: opts.tabSize,
    useTabs: opts.useTabs,
    insertFinalNewline: opts.insertFinalNewline,
    operatorSpacing: opts.operatorSpacing,
  };
}

/**
 * How file contents are read and written: one character per byte. The
 * formatter moves only ASCII blanks, so every other byte survives in any
 * encoding that extends ASCII. Pike source is ISO-8859-1 unless `#charset`
 * says otherwise; decoding it as UTF-8 destroyed bytes.
 */
const BYTES = "latin1";

/** Format one source; `name` is what a message calls it. */
function formatSource(source: string, opts: CliOpts, name: string): Pick<FormatReport, "text" | "hasParseErrors"> {
  if (source.includes("\0")) {
    console.error(`skipped: ${name}: contains NUL bytes, so it is not text in a supported encoding`);
    return { text: source, hasParseErrors: false };
  }
  const report = formatWithReport(source, toFormatOpts(opts), parser);
  if (report.refused) {
    console.error(
      `warning: ${name}: left unchanged, because formatting would have changed its tokens. ` +
        "This is a defect in pike-fmt, please report it: https://github.com/TheSmuks/pike-fmt/issues",
    );
  }
  return report;
}

// ---------------------------------------------------------------------------
// Diff rendering
// ---------------------------------------------------------------------------
/**
 * Compute LCS (Longest Common Subsequence) table for diff.
 */
function computeLCS(a: string[], b: string[]): number[][] {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }
  return dp;
}

/**
 * Render a unified-style diff between original and formatted source.
 * Uses LCS-based diff for proper alignment of added/removed lines.
 */
function simpleDiff(
  filePath: string,
  original: string,
  formatted: string,
): string {
  const origLines = original.split("\n");
  const fmtLines = formatted.split("\n");

  // Compute LCS table
  const lcs = computeLCS(origLines, fmtLines);

  // Backtrack to find the diff
  const changes: { type: "keep" | "delete" | "insert"; line: string }[] = [];
  let i = origLines.length;
  let j = fmtLines.length;

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && origLines[i - 1] === fmtLines[j - 1]) {
      changes.unshift({ type: "keep", line: origLines[i - 1] });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || lcs[i][j - 1] >= lcs[i - 1][j])) {
      changes.unshift({ type: "insert", line: fmtLines[j - 1] });
      j--;
    } else if (i > 0) {
      changes.unshift({ type: "delete", line: origLines[i - 1] });
      i--;
    }
  }

  // Build the diff output
  const lines: string[] = [];
  lines.push(`--- ${filePath}`);
  lines.push(`+++ ${filePath}`);

  for (const change of changes) {
    if (change.type === "keep") {
      lines.push(` ${change.line}`);
    } else if (change.type === "delete") {
      lines.push(`-${change.line}`);
    } else if (change.type === "insert") {
      lines.push(`+${change.line}`);
    }
  }

  const result = lines.join("\n");
  // Don't emit empty diffs (only header)
  if (result === `--- ${filePath}\n+++ ${filePath}`) return "";
  return result + "\n";
}

// ---------------------------------------------------------------------------
// File processing
// ---------------------------------------------------------------------------

function isPikeFile(filePath: string): boolean {
  return filePath.endsWith(".pike") || filePath.endsWith(".lpc") || filePath.endsWith(".pmod");
}

function findPikeFiles(dirPath: string): string[] {
  const results: string[] = [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...findPikeFiles(full));
    } else if (entry.isFile() && isPikeFile(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

interface FileResult {
  readonly changed: boolean;
  readonly hasParseErrors: boolean;
}

/** Format one file as the options say. Returns null when it could not be read or written. */
function processFile(filePath: string, opts: CliOpts): FileResult | null {
  try {
    const original = fs.readFileSync(filePath, BYTES);
    const { text: formatted, hasParseErrors } = formatSource(original, opts, filePath);
    const changed = original !== formatted;

    if (opts.diff) {
      // The name is UTF-8 and the contents are bytes; bring both to bytes.
      const diff = simpleDiff(Buffer.from(filePath).toString(BYTES), original, formatted);
      if (diff) process.stdout.write(Buffer.from(diff, BYTES));
    }

    if (opts.list) {
      if (changed) process.stdout.write(filePath + "\n");
    } else if (opts.write) {
      if (changed) {
        const tmpPath = filePath + ".pike-fmt-tmp";
        fs.writeFileSync(tmpPath, formatted, BYTES);
        fs.renameSync(tmpPath, filePath);
      }
    } else if (!opts.check) {
      process.stdout.write(Buffer.from(formatted, BYTES));
    }

    return { changed, hasParseErrors };
  } catch (err) {
    console.error(`error: ${filePath}: ${(err as Error).message}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  await initParser(opts.wasmPath);

  // Stdin mode
  if (opts.inputPaths.length === 0) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const source = Buffer.concat(chunks).toString(BYTES);

    try {
      const { text: formatted } = formatSource(source, opts, "standard input");
      process.stdout.write(Buffer.from(formatted, BYTES));
      process.exit(0);
    } catch (err) {
      console.error(`error: ${(err as Error).message}`);
      process.exit(1);
    }
  }

  // Expand paths
  const allFiles: string[] = [];
  for (const inputPath of opts.inputPaths) {
    const stat = fs.statSync(inputPath);
    if (stat.isDirectory()) {
      allFiles.push(...findPikeFiles(inputPath));
    } else if (stat.isFile() && isPikeFile(inputPath)) {
      allFiles.push(inputPath);
    }
  }

  if (allFiles.length === 0) {
    console.error("error: no Pike files found (.pike, .lpc, .pmod)");
    process.exit(1);
  }

  allFiles.sort();

  const results = allFiles.map((file) => ({ file, result: processFile(file, opts) }));
  const anyError = results.some(({ result }) => result === null);
  if (!opts.check) process.exit(anyError ? 1 : 0);

  const changed = results.filter(({ result }) => result?.changed).map(({ file }) => file);
  const unparsed = results.filter(({ result }) => result?.hasParseErrors).map(({ file }) => file);
  // On stderr, so that the output of --list and --diff stays usable.
  printGroup("needs formatting", changed);
  printGroup("not parsed completely (a syntax error, or a macro used as syntax)", unparsed);
  // A parse error does not fail the check: half-written code can be formatted too.
  process.exit(anyError || changed.length > 0 ? 1 : 0);
}

function printGroup(title: string, files: readonly string[]): void {
  if (files.length > 0) console.error([`${title}:`, ...files.map((file) => `  ${file}`)].join("\n"));
}

main().catch((err) => {
  console.error(`error: ${(err as Error).message}`);
  process.exit(1);
});
