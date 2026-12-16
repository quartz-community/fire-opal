import { describe, expect, it } from "vitest";
import { cobol } from "../../src/languages/cobol";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./cobol-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "cobol",
  grammar: cobol,
  pieces: PIECES,
  files: corpus("cobol"),
  cases: 10000,
});

// Long runs of what the memoized scans step over (doubled quotes, `*`s that start no comment,
// quotes whose string doesn't end): they record only after 64 steps on texts of 256 characters
// or more, which the suite's random inputs hardly ever reach.
const LONG_PIECES = [
  ...PIECES,
  "'" + "''".repeat(70),
  '"' + '""'.repeat(70) + '"',
  "x'" + "a''".repeat(40) + "'",
  "a*".repeat(70),
  " *".repeat(70),
  "\n *".repeat(30),
  "'\n".repeat(70),
  '"a'.repeat(70),
  "'*>".repeat(40),
  '"*>'.repeat(40),
  "\n".repeat(70),
  "\n 01".repeat(30),
  "x".repeat(80),
];

describe("cobol: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xc0b0);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, cobol, "cobol");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times
// in docs/languages/cobol.md).
const QUADRATIC_IN_PRISM: Record<string, string> = {
  // one line: each string swallows the comment that starts inside it (to the end of the line),
  // and the rematch finds the next `*>`'s comment, again to the end of the line
  "strings holding a comment opener, then a quote": "'*>'\"",
  "prefixed strings holding a comment opener, then a quote": 'n"*>"\'',
};

describe("cobol: tokenizing time grows linearly", () => {
  growth("cobol", QUADRATIC_IN_PRISM);
});

describe("cobol: rematch cascades give Prism's tokens", () => {
  for (const unit of Object.values(QUADRATIC_IN_PRISM)) {
    it(`${JSON.stringify(unit)} repeated`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), cobol, "cobol");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
