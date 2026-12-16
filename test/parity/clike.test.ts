import { describe, expect, it } from "vitest";
import { clike } from "../../src/languages/clike";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./clike-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "clike",
  grammar: clike,
  pieces: PIECES,
  files: corpus("clike"),
  cases: 10000,
});

// Long string and comment bodies: the text index (texts of 256 characters or more) and memoized
// scans (more than 64 steps) only exist on long texts, which the suite's random inputs hardly
// ever reach.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  "'" + "a".repeat(70),
  '"' + "a".repeat(70),
  '"' + "a".repeat(70) + '"',
  "'" + "\\'".repeat(40),
  '"' + '\\"'.repeat(40),
  "/*" + "c".repeat(80),
  "//" + "c".repeat(80),
  "1".repeat(70),
  "0x" + "f".repeat(70),
];

describe("clike: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xc11e);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, clike, "clike");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/clike.md).
describe("clike: tokenizing time grows linearly", () => {
  growth("clike", {
    // each string swallows the comment that starts inside it, and the rematch runs the comment
    // patterns over the rest of the text (by lookup here)
    "block comments in strings": "'/*'",
    "line comments in strings": '"//"',
    "strings opening a comment, unclosed": "'\"/*",
    "line comments swallowing quotes": "a//'\n'",
    // every quote is escaped: each string scan reaches the end of the line (memoized here)
    "escaped quotes": "'\\",
    "strings holding a comment opener, then a comment": '"/*"/*/',
    // one line: every `//` inside a block comment is tried as a line comment, whose `.*` runs to
    // the end of the line (a lookup here)
    "line comment openers inside block comments": "/*//*/new\\X",
  });
});

// Prism's own rematch cascades (docs/languages/clike.md, "Growth"): a greedy match swallows a
// token that ends inside the next unit, the rematch finds a token from the swallowed one's rest
// that reaches into the unit after, which is swallowed in turn, and so on to the end of the text,
// once per unit. The engine runs Prism's algorithm step for step, so these stay quadratic (as fast
// as Prism): the tokens must be Prism's.
const CASCADES = [
  // a string swallows a block comment that ends inside the next string
  "'/*/'",
  "'/*/*'",
  "'//'/*/",
  "'a\\\rb''/*/",
  "'a\\rb''/*/",
  "'/*/'\"/*/\"",
  // no quote: a line comment swallows a block comment that starts inside it (`//*/`) and ends on
  // the next line
  "*/\n//",
  "//*/\n",
  "\n//*/",
  "*/\r//",
  "\r//*/",
  "*/\u2028//",
  // a block comment and a string, each starting inside the other, one quote kind
  "*/*'",
  '*/*"',
  "'*/*",
  "/*'*",
  "*'*/",
  '*"*/',
  // a string swallows a line comment, and a block comment starts inside the line comment
  "'//*/",
  '"//*/',
];

describe("clike: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), clike, "clike");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
