// Opal's own JavaScript stack trace grammar (src/textmate/grammars-src/jsstacktrace.tmLanguage.json):
// scopes of representative V8 traces, the test text (fixtures/jsstacktrace/trace.txt, written for
// Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./own-grammar";

const { leaf } = grammarHelpers("jsstacktrace");
const S = ".jsstacktrace";

describe("jsstacktrace grammar: scopes", () => {
  it("error lines", () => {
    const code = "TypeError: x is undefined\nError [ERR_X]: y\nUncaught RangeError: z\nSome text\n";
    expect(leaf(code, "TypeError")).toBe("entity.name.type.class.error" + S);
    expect(leaf(code, "x is undefined", 0, false)).toBe("string.unquoted.message" + S);
    expect(leaf(code, "ERR_X")).toBe("constant.other.error-code" + S);
    expect(leaf(code, "Uncaught")).toBe("keyword.other.uncaught" + S);
    expect(leaf(code, "Some text", 0, false)).toBe("string.unquoted.message" + S);
  });

  it("frames", () => {
    const code =
      "    at Object.render [as default] (file:///a/b.mjs:40:5)\n    at new Store (C:\\app\\s.js:7:11)\n    at async Promise.all (index 0)\n    at http://localhost:3000/main.js:1:2\n";
    expect(leaf(code, "at")).toBe("keyword.other.at" + S);
    expect(leaf(code, "Object")).toBe("entity.name.function" + S);
    expect(leaf(code, "render")).toBe("entity.name.function" + S);
    expect(leaf(code, "default")).toBe("variable.other.alias" + S);
    expect(leaf(code, "file:///a/b.mjs", 0, false)).toBe("string.unquoted.file-name" + S);
    expect(leaf(code, "40")).toBe("constant.numeric.line-number" + S);
    expect(leaf(code, "5")).toBe("constant.numeric.column-number" + S);
    expect(leaf(code, "new")).toBe("keyword.other" + S);
    expect(leaf(code, "Store")).toBe("entity.name.function" + S);
    expect(leaf(code, "C:\\app\\s.js", 0, false)).toBe("string.unquoted.file-name" + S);
    expect(leaf(code, "async")).toBe("keyword.other" + S);
    expect(leaf(code, "http://localhost:3000/main.js", 0, false)).toBe(
      "string.unquoted.file-name" + S,
    );
  });

  it("frames outside the program's code are dimmed", () => {
    const code =
      "    at Module._compile (node:internal/modules/cjs/loader:1554:14)\n    at f (/app/node_modules/x/y.js:1:1)\n";
    expect(leaf(code, "Module._compile (node:internal/modules/cjs/loader:1554:14)", 0, false)).toBe(
      "comment.line.frame.not-my-code" + S,
    );
    expect(leaf(code, "f (/app/node_modules/x/y.js:1:1)", 0, false)).toBe(
      "comment.line.frame.not-my-code" + S,
    );
  });

  coversFixture("jsstacktrace", "jsstacktrace/trace.txt");
});

linearTime("jsstacktrace", {
  "a long frame": "    at a.b.c.d (x:1:2) ",
  "frames, lines": "    at render (/a/b.js:12:3)\n",
  "colons without a line number": "    at x:y:z:",
  "a long message": "Error: a: b (c) ",
});
