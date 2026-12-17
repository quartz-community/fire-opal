import { describe, expect, it } from "vitest";
import { haxe } from "../../src/languages/haxe";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./haxe-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "haxe", grammar: haxe, pieces: PIECES, files: corpus("haxe"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/haxe.md, "Growth").
describe("Haxe: tokenizing time grows linearly", () => {
  growth("haxe", {
    // each quote's body runs to the end of the text, every later quote escaped (memoized, and a
    // quote that starts no string means no later one does)
    "apostrophes and backslashes": "'\\",
    "quotes and backslashes": '"\\',
    "apostrophes, interpolations and backslashes": "'$a\\",
    // a string opener and a comment opener: each string swallows the next unit's comment
    "apostrophes and block comment openers": "'/*",
    "quotes and line comment openers": '"//',
  });
});

// Prism's own rematch cascades (docs/languages/haxe.md, "Growth"): a greedy match swallows a token
// that reaches into the next unit, the rematch finds a token in the swallowed one's rest that
// reaches into the unit after, and so on to the end of the text, once per unit. The engine runs
// Prism's algorithm step for step, so these stay superlinear (as in Prism): the tokens must be
// Prism's. No timing test (load varies).
const CASCADES = [
  "'\"",
  "\"'",
  '~/"/',
  '"~/',
  '~/"',
  "~/'",
  "'~/",
  "~/'/~/\"/",
  "'//\"",
  "'/*/*",
  '"/*/*',
  '*/"//',
  "//*/\n",
  "*/\n//",
  "~/a\nb/~/a\u2028b//*/",
  // cubic in Prism: each block comment's rematch runs a cascade of the line comment, the string
  // and the regex to the end of the text
  '/**/~/"/',
  "/**/~/'/",
  // mixed openers, in the same families (a string of one kind swallows the other; a block comment
  // or a regex before strings)
  "'''\"",
  "'$\"",
  "'${~/\"/}",
  "/**/'\"",
  "/**/~/'\"",
  // a block comment ending in the next unit's `/*/` before a regex (growth search, 2026-12-17)
  "/*/x~/a/",
];

describe("Haxe: Prism's superlinear rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), haxe, "haxe");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
