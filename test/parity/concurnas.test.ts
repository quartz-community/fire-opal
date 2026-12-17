import { describe, expect, it } from "vitest";
import { concurnas } from "../../src/languages/concurnas";
import { growth } from "../growth-helper";
import { PIECES } from "./concurnas-pieces";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "concurnas",
  grammar: concurnas,
  pieces: PIECES,
  files: corpus("concurnas"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/concurnas.md, "Growth"): a string swallows a comment that starts inside it, or
// an unclosed string's quote or comment is tried again after every token (by lookup and
// memoized scans here).
describe("Concurnas: tokenizing time grows linearly", () => {
  growth("concurnas", {
    "strings opening a block comment, unclosed": '"/*',
    "single-quoted strings opening a block comment, unclosed": "'/*",
    "regex literals opening a block comment, unclosed": 'r"/*',
    "strings holding a line comment": '"//"\n',
    "quotes escaped at the end of a string": '"\\',
    "language extensions opening a block comment": "a||/*",
    "both quotes and a block comment opener": "'\"/*",
    "annotations, brackets, strings and comments": '@["/*',
  });
});

// Prism's own rematch cascades (docs/languages/concurnas.md, "Growth"): a greedy token (a
// string, a language extension) ending inside the next unit's regex literal or string, which it
// swallows, and the rematch runs the earlier patterns over the rest of the text. The engine runs
// Prism's algorithm step for step, so these stay superlinear, as in Prism (ours grows less): the
// tokens must be Prism's. No timing test.
const CASCADES = [
  "r\"'",
  'r"\\"',
  "a||'",
  'a ||"',
  '"\\||b||',
  "S'x'@r\"\\\"",
  // found by the review (docs/languages/concurnas.md, "Growth")
  "r'\\'",
  "'r\"",
  "\"r'",
  "r'\"",
  'a||"',
  '"a||',
  "a||'r\"",
  "a||\"'r'",
  "\"{r'",
  "'{ r\"{",
];

describe("Concurnas: Prism's rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), concurnas, "concurnas");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
