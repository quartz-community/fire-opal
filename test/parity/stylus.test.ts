import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages";
import { stylus } from "../../src/languages/stylus";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./stylus-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "stylus",
  grammar: stylus,
  pieces: PIECES,
  files: corpus("stylus"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/stylus.md, "Growth").
describe("stylus: tokenizing time grows linearly", () => {
  growth("stylus", {
    // a declaration is tried after every `{`: each unclosed one scanned to the end of the line
    "unclosed braces": "{",
    // ... and each name of `{…}` units scanned to the end of the line from every `{`
    "names of interpolations": "a{{a}",
    "keywords before interpolations": "in{a}",
    // a declaration's value at every line start of a line cut by U+2028, each scanned back
    "declarations ending in a comma, lines cut by U+2028": " a b,",
    // a selector's line at every line start of a line cut by U+2028, each scanned to the end
    "selectors, lines cut by U+2028": "a ",
  });
});

// `f(x)f(x)…` on one line nests one `func` per call (a call runs to the end of its line, and its
// inside has `func` again). Prism recurses once per level and runs out of stack at a few thousand
// levels (docs/languages/stylus.md, "Stack depth"); ours must not, and gives Prism's tokens
// where Prism has any.
describe("stylus: deeply nested calls", () => {
  for (const unit of ["f(x)", "a()", "{a}f(x) "]) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens, no stack overflow`, () => {
      const r = compareLanguage(unit.repeat(500), stylus, "stylus");
      expect(r.ours).toBe(r.theirs);
      expect(() => tokenizerFor("stylus")!(unit.repeat(5000))).not.toThrow();
    });
  }
});
