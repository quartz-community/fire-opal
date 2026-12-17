import { describe, expect, it } from "vitest";
import { jq } from "../../src/languages/jq";
import { PIECES } from "./jq-pieces";
import { corpus } from "./corpus";
import { growth } from "../growth-helper";
import { compareLanguage, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({ prism: "jq", grammar: jq, pieces: PIECES, files: corpus("jq"), cases: 10000 });

// Long string, interpolation and comment bodies: the text index (texts of 256 characters or
// more) and memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  '"' + "a".repeat(70),
  '"' + "a ".repeat(40) + '"',
  '"' + '\\"'.repeat(40),
  '"' + "\\\\".repeat(40) + '"',
  '"\\(' + "x".repeat(70) + ')"',
  '"\\(' + "(x)".repeat(30),
  '"\\(' + "x ".repeat(40),
  '"' + "\\(a)".repeat(20) + '"',
  "\\(" + "y".repeat(70),
  "(" + "z".repeat(70),
  "#" + "c".repeat(80) + "\n",
  "\n" + " ".repeat(70) + "k:",
  '"k"' + " ".repeat(70) + ":",
  "1".repeat(70),
];

describe("jq: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x6a71);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, jq, "jq");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Quadratic in Prism (an unclosed `\(` stops one string; the next quote opens a string that closes
// inside the comment after it, swallowing the comment's start, and Prism matches the comment again
// from after that string, once per unit), linear here.
describe("jq: linear where Prism is quadratic", () => {
  growth("jq", {
    "an unclosed interpolation before a comment": '"\\("#',
    "an empty group in an unclosed interpolation before a comment": '"\\(()"#',
    "an interpolation cut by a line break before a comment": '"\\(\n"#',
  });
});
