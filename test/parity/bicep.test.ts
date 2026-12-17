import { describe, expect, it } from "vitest";
import { bicep } from "../../src/languages/bicep";
import { PIECES } from "./bicep-pieces";
import { corpus } from "./corpus";
import { growth } from "../growth-helper";
import { compareLanguage, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "bicep",
  grammar: bicep,
  pieces: PIECES,
  files: corpus("bicep"),
  cases: 10000,
});

// Long string, interpolation and comment bodies: the text index (texts of 256 characters or
// more) and memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  "'" + "a".repeat(70),
  "'" + "a ".repeat(40) + "'",
  "'" + "\\'".repeat(40),
  "'" + "$a".repeat(40) + "'",
  "'" + "${x}".repeat(20) + "'",
  "'${" + "x".repeat(70) + "}'",
  "'${" + "x ".repeat(40),
  "'''" + "t\n".repeat(40) + "'''",
  "'''" + "t".repeat(70),
  "/*" + "c".repeat(80),
  "//" + "c".repeat(80) + "\n",
  "\n" + " ".repeat(70) + "'k':",
  "\n" + "\t".repeat(70) + "name :",
  "1".repeat(70),
];

describe("Bicep: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xb1c);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, bicep, "bicep");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Quadratic in Prism (a quoted string swallows the start of a comment or triple-quoted string
// that runs on, which Prism then matches again from after the string, once per unit), linear here.
describe("Bicep: linear where Prism is quadratic", () => {
  growth("bicep", {
    "a quote before a block comment": "'/*",
    "a quote before a line comment": "'//",
    "a triple quote before a block comment": "'''/*",
    "a triple quote before a line comment": "'''//",
    "closed triple strings between quotes": "'''x'''a'",
    "a triple quote inside quotes": "'a'''b'",
  });
});
