import { describe, expect, it } from "vitest";
import { c } from "../../src/languages/c";
import { tokenizerFor } from "../../src/languages/index";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./c-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "c", grammar: c, pieces: PIECES, files: corpus("c"), cases: 10000 });

// Long string, char, comment, macro and attribute bodies: the text index (texts of 256
// characters or more) and memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  '"' + "a".repeat(70),
  '"' + "a".repeat(70) + '"',
  '"' + '\\"'.repeat(40),
  "'" + "\\'".repeat(40),
  "/*" + "c".repeat(80),
  "//" + "c".repeat(80),
  "//" + "c\\\n".repeat(80),
  "//" + "c\\\r\n".repeat(80),
  "\n#define X " + "d".repeat(80),
  "\n#define X " + "d\\\n".repeat(80),
  "\n#define X " + "d\\\r\n".repeat(80),
  "\n#if " + "a /* b */ ".repeat(80),
  "\n#if " + "a /* b\n */ \\/* ".repeat(40),
  "struct __attribute__((" + "x".repeat(70),
  "struct __attribute__((" + ")) ;".repeat(30),
  "1".repeat(70),
  "0x" + "f".repeat(70),
];

describe("C: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xc0de);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, c, "c");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/c.md, "Growth").
describe("C: tokenizing time grows linearly", () => {
  growth("c", {
    // the lazy `[\s\S]*?` of `__attribute__((…))` scans to the end of the text from each one
    // whose `))` has no name after it (memoized on the whole text, not the fragment)
    "attributes without a name": "struct __attribute__((a)) ;",
    "attributes never closed": "enum __attribute__((",
    // each string or char swallows the comment that starts inside it
    "block comments in chars": "'/*'",
    "line comments in strings": '"//"',
    "line comments swallowing quotes": '//"\n"',
    "line comments in a string, a block comment after": '"//*/',
    // macros: comments, chars and strings inside and across them
    "macros with chars holding a comment opener": "\n#a'/*'",
    "macros with a char holding a quote": "\n#a'\"'",
    "macros with strings and comments": '\n#a"/*"*/',
    "macros with a line comment swallowing quotes": '\n#a//"\n"',
    "macros with a block comment across lines": "\n#a /*/\n*/",
    // long escaped line comments and macros (lookups from line break to line break)
    "escaped line breaks in a line comment": "// a\\\n",
    "escaped line breaks in a macro": "#define a \\\n",
  });
});

// Prism's own rematch cascades (docs/languages/c.md, "Growth"): a greedy match swallows a token
// found before it that reaches into the next unit, the rematch finds a new one from the
// swallowed one's rest, and so on to the end of the text, once per unit. The engine runs
// Prism's algorithm step for step, so these stay quadratic (Prism is as quadratic, or worse): the
// tokens must be Prism's (timings in docs/languages/c.md, not tested here, where load varies).
const CASCADES = [
  // a char (tried before strings) and a string, each starting inside the other
  '"it\'s"',
  "'\"",
  "\"'",
  // a block comment and a string or char, each starting inside the other (as in clike)
  '*/*"',
  '"*/*',
  "'*/*",
  "*/*'",
  "'/*/'",
  '"/*/"',
  // one macro line: the same inside the macro
  "#a'\"'",
  "#line 12'\"'",
];

describe("C: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), c, "c");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});

// `#a #b #c …` nests one macro (and its expression, C again) per `#`. Prism recurses once per
// level and runs out of stack at about 1,000 to 1,300 levels (docs/languages/c.md, "Stack
// depth"); ours must not run out first, and gives Prism's tokens where Prism has any.
describe("C: deeply nested macros", () => {
  for (const unit of ["#a ", "\t#endif", "#if #b(x) "]) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens, no stack overflow`, () => {
      const r = compareLanguage(unit.repeat(500), c, "c");
      expect(r.ours).toBe(r.theirs);
      expect(() => tokenizerFor("c")!(unit.repeat(5000))).not.toThrow();
    });
  }
});
