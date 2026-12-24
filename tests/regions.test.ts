/** `// pike-fmt: off` and `// pike-fmt: on` keep the lines between them as they are. */

import { describe, test, expect } from "bun:test";
import { formatSource, assertIdempotent } from "./helpers";

async function expectFormat(input: string, expected: string, opts = {}) {
  expect(await formatSource(input, opts)).toBe(expected);
  await assertIdempotent(input, opts);
}

describe("pike-fmt: off", () => {
  test("keeps the lines up to pike-fmt: on", () =>
    expectFormat(
      "void f() {\n    // pike-fmt: off\n     a();  \n\n#define  X  \n b();\n    // pike-fmt: on\n    c();\n}\n",
      "void f() {\n  // pike-fmt: off\n     a();  \n\n#define  X  \n b();\n  // pike-fmt: on\n  c();\n}\n",
    ));

  test("reaches the end of the file without pike-fmt: on", () =>
    expectFormat("  int a;\n//pike-fmt:off\n  int b;  \n\n\n", "int a;\n//pike-fmt:off\n  int b;  \n\n\n"));

  test("code after the region is indented from the code around it", () =>
    expectFormat(
      "class C {\n    // pike-fmt: off\n      void f() {\n    // pike-fmt: on\n    a();\n      }\n    int x;\n}\n",
      "class C {\n  // pike-fmt: off\n      void f() {\n        // pike-fmt: on\n        a();\n      }\n  int x;\n}\n",
    ));

  test("inside a statement", () =>
    expectFormat(
      "    mapping m = ([\n      // pike-fmt: off\n  1:   2,\n     30:40,\n      // pike-fmt: on\n      5: 6,\n    ]);\n",
      "mapping m = ([\n  // pike-fmt: off\n  1:   2,\n     30:40,\n  // pike-fmt: on\n  5: 6,\n]);\n",
    ));

  test("a comment that starts in the region is kept whole", () =>
    expectFormat("// pike-fmt: off\n  /* a  \n     b */  \n// pike-fmt: on\n  int x;\n", "// pike-fmt: off\n  /* a  \n     b */  \n// pike-fmt: on\nint x;\n"));

  test("only a comment of its own switches", async () => {
    const lines = ["string s = \"// pike-fmt: off\";", "/* pike-fmt: off */", "// see pike-fmt: off", "// pike-fmt: offline"];
    for (const line of lines) await expectFormat(`${line}\n  int x;\n`, `${line}\nint x;\n`);
  });
});
