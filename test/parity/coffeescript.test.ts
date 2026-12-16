import { describe, expect, it } from "vitest";
import { coffeescript } from "../../src/languages/coffeescript";
import { growth } from "../growth-helper";
import { PIECES } from "./coffeescript-pieces";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "coffeescript",
  grammar: coffeescript,
  pieces: PIECES,
  files: corpus("coffeescript"),
  cases: 10000,
});

// Long bodies: the text index (texts of 256 characters or more) and memoized scans (more than
// 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "\n".repeat(70),
  "'" + "a".repeat(70),
  "'" + "a ".repeat(40) + "'",
  "'" + "\\'".repeat(40),
  '"' + "a".repeat(70),
  '"' + "a #{b} ".repeat(15) + '"',
  '"' + '\\"'.repeat(40),
  "`" + "a".repeat(70),
  "`" + "x = 1; ".repeat(12) + "`",
  "`" + "\\`".repeat(40),
  "'''" + "a\n".repeat(40),
  '"""' + "a #{b}\n".repeat(12),
  "###" + "c\n".repeat(40),
  "///" + "a # c\n".repeat(15),
  "# " + "c".repeat(80),
  "#{" + "x".repeat(70),
  "@" + "m".repeat(70),
  "k".repeat(70) + ":",
];

describe("coffeescript: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xc0ffee);
    for (let n = 0; n < 2000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, coffeescript, "coffeescript");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  });
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/coffeescript.md, "Growth").
describe("coffeescript: tokenizing time grows linearly", () => {
  growth("coffeescript", {
    // `(?!\d)\w+(?=\s*:(?!:))` from each character of one long word without a colon
    "a word of digits and letters": "1a",
    // an unclosed backtick: each one scans the escaped backticks after it to the end
    "inline JavaScript with escaped backticks": "`\\",
    "inline JavaScript between quotes": "`'",
    "block regexes between quotes": "///'",
    "block strings between backticks": '"""`',
    // runs of four quotes after a property (Prism: 18 ms at 16k characters, 239 ms at 64k)
    "empty strings after a property": "1x:''''",
  });
});
