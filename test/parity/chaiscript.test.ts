import { describe, expect, it } from "vitest";
import { chaiscript } from "../../src/languages/chaiscript";
import { growth } from "../growth-helper";
import { PIECES } from "./chaiscript-pieces";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "chaiscript",
  grammar: chaiscript,
  pieces: PIECES,
  files: corpus("chaiscript"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/chaiscript.md, "Growth"): a string swallows a comment that starts inside it, or
// an unclosed string's quote is tried again after every token, and the rematch runs the earlier
// patterns over the rest of the text (by lookup and memoized scans here).
describe("ChaiScript: tokenizing time grows linearly", () => {
  growth("chaiscript", {
    "strings opening a block comment, unclosed": '"/*',
    "single-quoted strings opening a block comment, unclosed": "'/*",
    "strings holding a line comment": '"//"\n',
    "single-quoted strings holding a line comment": "'//'\n",
    "single quotes and double quotes": "'\"",
    "single quotes, double quotes, block comment openers": "'\"/*",
    "interpolations opening a single-quoted string and a comment": "\"${'/*",
    "interpolations holding a string with a comment opener": '"${ "/*" }',
  });
});

// Prism's own rematch cascades (docs/languages/chaiscript.md, "Growth"): a block comment, a
// number or a string ending inside the next unit's string or comment. The engine runs Prism's
// algorithm step for step, so these stay quadratic, as in Prism: the tokens must be Prism's. No
// timing test.
const CASCADES = [
  "'/*/'",
  '"/*/"',
  '*/*"',
  "*/*'",
  '"//*/\n',
  "'//*/\n",
  // a number with digit separators (C++'s, greedy) running into the next string
  "1E5'",
  "||1'000fun",
  "#:=1'000",
  // a single-quoted string running into the next double-quoted one
  'catch\'\\""',
];

describe("ChaiScript: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), chaiscript, "chaiscript");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
