import { describe, expect, it } from "vitest";
import { dhall } from "../../src/languages/dhall";
import { PIECES } from "./dhall-pieces";
import { corpus } from "./corpus";
import { growth } from "../growth-helper";
import { compareLanguage, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "dhall",
  grammar: dhall,
  pieces: PIECES,
  files: corpus("dhall"),
  cases: 10000,
});

// Long comment, string and env bodies: the text index (texts of 256 characters or more) and
// memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  "{-" + "c".repeat(80),
  "{-" + "c ".repeat(40) + "-}",
  "{-" + "{-x-}".repeat(20),
  "{-" + "-".repeat(70),
  "{- " + "x".repeat(70) + " {-",
  "--" + "c".repeat(80) + "\n",
  '"' + "s".repeat(80),
  '"' + '\\"'.repeat(40) + '"',
  '"' + "${x}".repeat(20) + '"',
  "''" + "t\n".repeat(40),
  "''" + "'''".repeat(30) + "''",
  "''" + "a'".repeat(40) + "''",
  "''" + "a''${b}".repeat(12) + "''",
  "''" + "x".repeat(70) + "''$",
  'env:"' + "v".repeat(70),
  'env:"' + "v ".repeat(40) + '"',
  "`" + "l".repeat(70),
  "https://" + "h".repeat(70) + "/p".repeat(10),
  "1".repeat(70),
];

describe("Dhall: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xd4a11);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, dhall, "dhall");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Linear here: `∀` and the keywords in one pass (each search used to look for `∀` to the end of
// the text), and the `''` string body memoized, where Prism is quadratic (a `''` string that
// runs on is searched again from after each string it swallows, once per unit).
describe("Dhall: linear growth", () => {
  growth("dhall", {
    "a forall before a word": "\u2200a",
    "a triple quote before a double quote": "'''\"",
    "two quotes before an interpolation": "''${",
    "a triple quote, a double quote and a comment": "'''\"{-",
    "a triple quote before a backtick": "'''`",
  });
});
