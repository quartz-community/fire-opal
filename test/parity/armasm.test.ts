import { describe, expect, it } from "vitest";
import { armasm } from "../../src/languages/armasm";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./armasm-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "armasm",
  grammar: armasm,
  pieces: PIECES,
  files: corpus("armasm"),
  cases: 10000,
});

// Long lines: the text index (texts of 256 characters or more) and memoized scans (more than 64
// steps: a string's doubled quotes, starts of strings, chars and version symbols that fail) only
// exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  '"' + "a".repeat(80),
  '"' + '""'.repeat(40),
  '"' + 'a""'.repeat(30),
  '"' + '""'.repeat(40) + '"',
  "'abcde".repeat(40),
  "'\n".repeat(40),
  "|a ".repeat(40),
  "|" + "a".repeat(80),
  '"\n'.repeat(40),
  ";" + "c".repeat(80),
  "\n\t" + "MOV r0, r1 ".repeat(10),
];

describe("armasm: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xa5a5);
    for (let n = 0; n < 2000; n++) {
      let text = "";
      for (let i = 0; i < 8 || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, armasm, "armasm");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 300_000);
});

// Prism's own rematch cascades (docs/languages/armasm.md, "Growth"): a char swallows the start
// of the string after it, the string's rematch swallows the next char, and so on to the end of
// the line. The engine runs Prism's algorithm step for step, so these stay quadratic (Prism is
// worse): the tokens must be Prism's.
const CASCADES = [
  "\"'",
  "'\"",
  "'\"|",
  "\"'\"''",
  "'\"'",
  "/'\"'",
  '"""\'',
  "'''\"",
  "\"'|",
  "|\"'",
  "\"|'",
  "'|\"|",
];

describe("armasm: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), armasm, "armasm");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});

describe("armasm: tokenizing time grows linearly", () => {
  growth("armasm", {
    // chars that never close: each `'` is a failed start of the greedy char pattern (skipped by
    // a memo of the next start that matches)
    "chars with five characters": "'abcde",
    // version symbols without a closing bar, strings around them (rematches search again)
    "bars between strings": '"|',
    "strings between bars": '|"',
    "names after bars": "|a ",
    // strings ending on a doubled quote, then an unclosed one on the same line
    "strings with doubled quotes": '"a""',
    // a label, then a word that isn't an instruction: each line's lookbehind tried once
    "labels without an instruction": "\nAb ",
    "comments swallowed by strings": '";"',
    // flagged by one growth search at a few milliseconds (noise): linear at 64k → 256k
    "ampersands and bars": "&g|x",
    "chars before operators": "'ab'<",
  });
});
