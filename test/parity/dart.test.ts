import { describe, expect, it } from "vitest";
import { dart } from "../../src/languages/dart";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./dart-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "dart",
  grammar: dart,
  pieces: PIECES,
  files: corpus("dart"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/dart.md, "Growth").
describe("Dart: tokenizing time grows linearly", () => {
  growth("dart", {
    // each word after a space starts a class name whose package prefix runs to the end (Prism's
    // regex backtracks through it at every start; ours moves on past a failed prefix)
    "lower-case package prefixes with spaces": "a . ",
    // each quote's body runs to the end of the line, every later quote escaped (memoized)
    "apostrophes and backslashes": "'\\",
    // a string opener and a comment opener: each string swallows the next unit's comment
    "quotes and block comment openers": '"/*',
    "apostrophes and line comment openers": "'//",
    "quotes, line comments and apostrophes": "\"//'",
    "triple apostrophes and block comment openers": "'''/*",
    "triple quotes and line comment openers": '"""//',
  });
});

// Prism's own rematch cascades (docs/languages/dart.md, "Growth"): a greedy match (a string, a
// line comment) swallows a block comment that ends inside the next unit, the rematch finds a
// token from the swallowed one's rest that reaches into the unit after, and so on to the end of
// the text. The engine runs Prism's algorithm step for step, so these stay quadratic (as in
// Prism): the tokens must be Prism's. No timing test (load varies).
const CASCADES = [
  '"/*/*',
  "'/*/*",
  '"""/*/*',
  "/*'/*",
  '/*"/*',
  '/*/*"',
  '*/"//',
  "*/'''//",
  '*/*/"',
  "*/\n//",
  "//*/\n",
  '"//*/\n',
  "'/*/\"",
  '"/*/"\n',
];

describe("Dart: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), dart, "dart");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
