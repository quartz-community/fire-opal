import { describe, expect, it } from "vitest";
import { gcode } from "../../src/languages/gcode";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./gcode-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "gcode",
  grammar: gcode,
  pieces: PIECES,
  files: corpus("gcode"),
  cases: 10000,
});

// Long comment and string bodies: the text index (texts of 256 characters or more) and memoized
// scans (more than 64 steps) only exist on long texts, and two scans (a parenthesized comment's
// `)` scan and a string's quote scan) must each pass 64 steps over the same positions to show
// that their memos are kept apart.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(70),
  "a ".repeat(40),
  '""'.repeat(70),
  '"' + "a".repeat(70),
  '"' + '""'.repeat(40),
  "(" + "a".repeat(70),
  "(" + '""'.repeat(40),
  "(" + "a ".repeat(40) + ")",
  "(" + "a)b".repeat(30),
  ";" + "c".repeat(70) + "\n",
];

describe("G-code: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x67);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, gcode, "gcode");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);

  it("an unclosed parenthesis, then doubled quotes", () => {
    for (const text of [
      "(" + '""'.repeat(200) + "x",
      "(" + "a".repeat(100) + '"' + '""'.repeat(100) + " ",
    ]) {
      const r = compareLanguage(text, gcode, "gcode");
      expect(r.ours).toBe(r.theirs);
    }
  });
});

describe("G-code: tokenizing time grows linearly", () => {
  growth("gcode", {
    // every `(` of one long line scans for a `)` with no word character after it: memoized on
    // the whole text, one character per step (Prism is quadratic here)
    "unclosed parentheses": "(",
    "parentheses closed before a word character": "(a)b",
    "an unclosed parenthesis, then text": "(a",
    // each comment found searches for the next `;` (by lookup: none occurs)
    "parenthesized comments, no semicolon": "(a) ",
    // strings swallow comments and leave fragments the comment pattern runs on again (by
    // lookup and the whole text's memo; Prism is quadratic here)
    "strings holding parentheses closed before a word": '"(a)b',
    "parentheses closed before a word, then a quote": '(a)b"',
    "quotes and unclosed parentheses": '"(',
    "unclosed parentheses and quotes": '("',
    "doubled quotes and unclosed parentheses": '"""("',
    // a string closing on the first half of its last pair (no quote after it)
    "quotes ending on a pair": '"a""',
  });
});
