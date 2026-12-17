import { describe, expect, it } from "vitest";
import { wren } from "../../src/languages/wren";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { paritySuite } from "./suite";
import { PIECES } from "./wren-pieces";

paritySuite({ prism: "wren", grammar: wren, pieces: PIECES, files: corpus("wren"), cases: 10000 });

// Long string, interpolation and comment bodies: the text index (texts of 256 characters or
// more) and memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  '"' + "a".repeat(70),
  '"' + "a ".repeat(40) + '"',
  '"' + '\\"'.repeat(40),
  '"' + "%(a)".repeat(20) + '"',
  '"%(' + "a".repeat(70),
  '"%(' + "(a)".repeat(30) + ")",
  '"%((' + "(a)".repeat(30) + "))",
  '"%(((' + "a".repeat(70),
  '"""' + "m".repeat(70),
  '"""' + "m\n".repeat(40) + '"""',
  "/*" + "c".repeat(80),
  "/*" + "c ".repeat(40) + "*/",
  "/* /*" + "c".repeat(80) + "*/",
  "/* /* /*" + "c".repeat(80) + "*/",
  "//" + "c".repeat(80) + "\n",
  "1".repeat(70),
];

describe("Wren: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x77);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, wren, "wren");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/wren.md, "Growth").
describe("Wren: tokenizing time grows linearly", () => {
  growth("wren", {
    // a string whose interpolation never closes: each quote scans the parentheses again in Prism
    // (memoized per position here)
    "quotes and unclosed interpolations": '"%(',
    "quotes and unclosed nested interpolations": '"%((',
    "quotes and unclosed doubly nested interpolations": '"%(((',
    "quotes and interpolations one level too deep": '"%(((((',
    "unclosed interpolations and quotes": '%("',
    "unclosed interpolations with an inner pair": '"%(()',
    "escaped backslashes before unclosed interpolations": '"\\\\%(',
    // triple quotes that never close, then a line comment
    "triple quotes and line comments": '"""//',
    // a string that swallows a block comment opener after `:`
    "strings around block comments after a colon": '":/*"*/',
    // nested comments one level too deep, and closed ones
    "nested block comments": "/*/**/",
    "doubly nested block comments": "/*/*/**/*/",
  });
});

// Prism's own rematch cascades (docs/languages/wren.md, "Growth"): a string swallows the start of
// a block comment that ends in the next unit, the rematch finds a comment from the swallowed
// one's rest that reaches into the unit after, and so on to the end of the text. The engine runs
// Prism's algorithm step for step, so these stay quadratic (as in Prism): the tokens must be
// Prism's. No timing test (load varies). The last three: a string that ends inside a triple-quoted
// string breaks it, and the triple quotes pair up anew to the end of the text, again and again
// (Prism is worse than quadratic on them: each rematch scans).
const CASCADES = [
  '"*/*',
  '">=*/*',
  '"""*/*"',
  '"\\"""\\\\"f(',
  '%()"%(((a)b)c)"""',
  '"%(f(g(h(i))))"%%("""',
];

describe("Wren: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), wren, "wren");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
