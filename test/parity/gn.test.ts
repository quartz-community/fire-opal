import { describe, expect, it } from "vitest";
import { gn } from "../../src/languages/gn";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./gn-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "gn", grammar: gn, pieces: PIECES, files: corpus("gn"), cases: 10000 });

// Long bodies: the text index (texts of 256 characters or more) and memoized string scans (past
// the direct scan's 32 characters, then 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  '"' + "a".repeat(80),
  '"' + 'a\\"'.repeat(40) + '"',
  '"' + "x".repeat(70) + "\\\n",
  '"' + "x\\\\".repeat(40) + ' "',
  '"' + "$a ${b} ".repeat(12) + '"',
  '"' + "${".repeat(40) + '"',
  '\\"'.repeat(40),
  "#" + "c".repeat(80),
  "a".repeat(80),
];

describe("gn: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x6e6e);
    for (let n = 0; n < 2000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, gn, "gn");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 300_000);
});

// Quadratic in Prism (docs/languages/gn.md, "Growth"), linear here: each string swallows the
// comment that starts inside it, and the comment matched again runs to the end of the line.
// The others are linear in both: unclosed strings and interpolations, one line long.
describe("gn: tokenizing time grows linearly", () => {
  growth("gn", {
    "strings around a comment, then an escaped quote": 'a"#"b\\"',
    "unclosed strings of escaped quotes": '"\\',
    "interpolations without a }": '"$a${',
    "calls with an unclosed string": 'a("',
  });
});

describe("gn: Prism's quadratic inputs give Prism's tokens", () => {
  for (const unit of ['a"#"b\\"', '"#\n', '"${$a${', '"\\\\$${']) {
    it(`${JSON.stringify(unit)} repeated`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), gn, "gn");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
