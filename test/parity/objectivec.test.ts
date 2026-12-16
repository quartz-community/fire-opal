import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages/index";
import { objectivec } from "../../src/languages/objectivec";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./objectivec-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "objectivec",
  grammar: objectivec,
  pieces: PIECES,
  files: corpus("objectivec"),
  cases: 10000,
});

// Long string, char, comment and macro bodies: the text index (texts of 256 characters or more)
// and memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  '"' + "a".repeat(70),
  '@"' + "a".repeat(70),
  '@"' + "a".repeat(70) + '"',
  '@"' + '\\"'.repeat(40),
  "'" + "\\'".repeat(40),
  "/*" + "c".repeat(80),
  "//" + "c\\\n".repeat(80),
  "\n#define X " + "d\\\n".repeat(80),
  "\n#define X " + '@"a" '.repeat(40),
  "@" + "x".repeat(70),
  "@end".repeat(30),
];

describe("Objective-C: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x0b1c);
    for (let n = 0; n < 2000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, objectivec, "objectivec");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 300_000);
});

// `#a #b #c …` nests one macro (and its expression, Objective-C again) per `#`, as in C.
describe("Objective-C: deeply nested macros", () => {
  for (const unit of ["#a ", '#if @"x" ']) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens, no stack overflow`, () => {
      const r = compareLanguage(unit.repeat(500), objectivec, "objectivec");
      expect(r.ours).toBe(r.theirs);
      expect(() => tokenizerFor("objectivec")!(unit.repeat(5000))).not.toThrow();
    });
  }
});

// Inputs that once grew quadratically here (docs/languages/objectivec.md, "Growth"): each `@`
// keyword match searched the rest of the text for a plain keyword first.
describe("Objective-C: tokenizing time grows linearly", () => {
  growth("objectivec", {
    "@ keywords": "@property",
    "@ keywords after punctuation": "}@private",
    "@ keywords and a failed one": "@public@prot",
    "@ keywords with a call": "@selector(foo:)@end_",
    "@ keywords with operators and numbers": ">>@selector(1e+",
    "unclosed @ strings": '@"',
    "@ strings holding a comment opener": '@"/*"',
  });
});

// Prism's own rematch cascades (docs/languages/objectivec.md, "Growth"): C's char/string and
// comment/string cascades, with `@"` strings. The engine runs Prism's algorithm step for step, so
// these stay quadratic (Prism is as quadratic, or worse): the tokens must be Prism's.
const CASCADES = [
  '"it\'s"',
  '"it\'s"==>>',
  "@\"'",
  "'@\"",
  '@"it\'s"',
  '@"*/*',
  '*/*@"',
  "#a'@\"'",
  "@'\"",
  "@end'\"",
  "@\"'@end",
];

describe("Objective-C: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), objectivec, "objectivec");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
