import { describe, expect, it } from "vitest";
import { renpy } from "../../src/languages/renpy";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./renpy-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "renpy",
  grammar: renpy,
  pieces: PIECES,
  files: corpus("renpy"),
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
  "x\n".repeat(70),
  "'" + "a".repeat(70),
  '"' + "a".repeat(70),
  '"' + "a\n".repeat(40) + '"',
  "'" + "a".repeat(70) + "'",
  "'''" + "a".repeat(70),
  "#" + "c".repeat(80),
  // string bodies step from backslash to backslash: memoized after 64 of them
  "\\x".repeat(70),
  "'" + "\\x".repeat(70),
  '"' + "\\x".repeat(70),
  "'" + "\\'".repeat(70),
  '"' + '\\"'.repeat(70),
];

describe("Ren'Py: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x2e9a);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, renpy, "renpy");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

describe("Ren'Py: tokenizing time grows linearly", () => {
  growth("renpy", {
    // the tag pattern looked for its words to the end of the fragment before taking the next `$`
    "dollars without tag words": "$",
    "dollars after a word": "a$",
    // Prism is quadratic here (each string swallows the comment inside it, and the rematch runs
    // the comment pattern over the rest): ours has to stay linear
    "comments in double-quoted strings": '"#"',
    "comments in single-quoted strings": "'#'",
    // apostrophes in comments: each opens a string that runs to the next one, across lines
    "apostrophes in comments": "#'\n",
    "escaped quotes": "'\\'",
  });
});
