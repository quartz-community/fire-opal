import { describe, expect, it } from "vitest";
import { KEYWORDS, typoscript } from "../../src/languages/typoscript";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { oracle } from "./oracle";
import { paritySuite } from "./suite";
import { PIECES } from "./typoscript-pieces";

paritySuite({
  prism: "typoscript",
  grammar: typoscript,
  pieces: PIECES,
  files: corpus("typoscript"),
  cases: 10000,
});

describe("TypoScript: the keyword list is prism-typoscript.js's", () => {
  it("it rebuilds the keyword regex", () => {
    const theirs = (oracle().languages.typoscript as Record<string, unknown>).keyword as RegExp;
    expect(`\\b(?:${KEYWORDS.join("|")})\\b`).toBe(theirs.source);
  });
});

// Repeated mixes of the greedy comments' openers and block comments: where Prism's rematches
// cascade. The tokens must be Prism's.
const CASCADES = [
  "/*//",
  "\\/*",
  '"#//',
  "'#",
  "=//",
  "= //",
  "/**/=//x",
  '/**/"#',
  "/**/ = //",
  "// /*",
  '"#/*',
  "#a/*b//",
  "a = b\n/**/",
  "x = a //b\n",
  '<INCLUDE_TYPOSCRIPT: source="',
  "@import '//",
];

describe("TypoScript: Prism's rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 120]) {
        const r = compareLanguage(unit.repeat(n), typoscript, "typoscript");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});

describe("TypoScript: tokenizing time grows linearly", () => {
  // docs/languages/typoscript.md, "Growth"
  growth("typoscript", {
    // Prism is quadratic: line comments swallow the block comments they overlap, and the rest
    // is matched again
    "line comments swallowing block comments": "/*//",
    // Prism is linear: every `//` after `=`, every `#` after a quote is no comment, and each
    // fragment's search skips them
    "line comment openers after =": "/**/=//x",
    "hash comment openers after quotes": '/**/"#',
  });
});
