import { describe, expect, it } from "vitest";
import { python } from "../../src/languages/python";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./python-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "python",
  grammar: python,
  pieces: PIECES,
  files: corpus("python"),
  cases: 10000,
});

// Long string bodies and runs without quotes or line breaks: the text index (texts of 256
// characters or more) and memoized scans (more than 64 steps) only exist on long texts, which
// the suite's random inputs (at most 32 pieces) hardly ever reach.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  "x".repeat(130),
  "'" + "a".repeat(70),
  '"' + "a".repeat(70),
  '"' + "a".repeat(70) + '"',
  "'" + "a".repeat(70) + "'",
  "f'" + "{a}".repeat(30),
  "#" + "c".repeat(80),
];

describe("Python: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x1a7e);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, python, "python");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

describe("Python: tokenizing time grows linearly", () => {
  growth("python", {
    // every string search looked for the next quote of both kinds: with one kind absent, each
    // search crossed the rest of the text (the next quote is a lookup now)
    "strings without a double quote": "'\\\\'",
    "strings without a single quote, swallowing comments": '"#',
    "triple strings without a double quote": "'''a'",
    // Prism is quadratic here (each string swallows a comment, and the rematch runs the comment
    // pattern over the rest): ours has to stay linear
    "comments in strings": "'#'",
  });
});

// Prism's own rematch cascades (docs/languages/python.md, "Growth"): a one-line string swallows
// the triple string after its quote, and the rematch re-runs the triple pattern, which swallows
// the next token, and so on to the end of the text, once per string. The engine runs Prism's
// algorithm step for step, so these stay quadratic: the tokens must be Prism's (ours is faster
// than Prism on them: timings in docs/languages/python.md, not tested here, where load varies).
const CASCADES = [
  "f'''{'",
  "'''\"",
  "\"'''",
  '"""\'',
  "'''\"x",
  "f'''\"",
  "'''a\"",
  '"""\'a',
  "'''''\"",
];

describe("Python: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), python, "python");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
