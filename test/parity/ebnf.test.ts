import { describe, expect, it } from "vitest";
import { ebnf } from "../../src/languages/ebnf";
import { PIECES } from "./ebnf-pieces";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { growth } from "../growth-helper";
import { paritySuite } from "./suite";

paritySuite({ prism: "ebnf", grammar: ebnf, pieces: PIECES, files: corpus("ebnf"), cases: 10000 });

// Long runs of quotes that meet a line break before their closing quote: the memoized scans for
// the first quote that opens a string (more than 64 steps) only run on long texts.
const LONG_PIECES = [
  ...PIECES,
  '"\n'.repeat(70),
  "'\r".repeat(70),
  "?\n".repeat(70),
  '"a\n'.repeat(40) + '"b"',
  "'\n".repeat(70) + "'x'",
  "?\r\n".repeat(50) + "?y?",
  '"' + "a".repeat(80),
  "(*" + "c".repeat(80),
  "\n" + " ".repeat(70) + "a =",
  "a ".repeat(50),
  "\n" + "a ".repeat(50) + "=",
];

describe("EBNF: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xeb4f);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, ebnf, "ebnf");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Quadratic in Prism (an unclosed comment opener is scanned to the end of the text from each
// start; a quote before it has its closing search run past it each time), linear here.
describe("EBNF: linear where Prism is quadratic", () => {
  growth("ebnf", {
    "unclosed comment openers": "(*\n",
    "a comment opener before a quote": '(*"',
    "a quote before a comment opener": '"(*',
    "a comment opener before a question mark": "(*?",
    "closed comments between question marks": "?(*?*)",
    "a comment opener inside an unclosed string": '(*a"b',
    "definitions before an unclosed quote": 'a = "',
  });
});
