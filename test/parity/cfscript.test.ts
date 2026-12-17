import { describe, expect, it } from "vitest";
import { cfscript } from "../../src/languages/cfscript";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./cfscript-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "cfscript",
  grammar: cfscript,
  pieces: PIECES,
  files: corpus("cfscript"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times
// in docs/languages/cfscript.md). The first three were quadratic here too before the fixes.
const QUADRATIC_IN_PRISM: Record<string, string> = {
  // each U+00A0 is a name for `function-variable`, whose `\s*` skips the rest of the run
  "a run of U+00A0": "\u00a0",
  "a run of U+2028": "\u2028",
  // each string swallows the line comment inside it; the block comment then runs again on the
  // rest (a scan from one `/` to the next before it jumped from `/*` to `/*`)
  "strings holding a line comment opener": "'//'",
  "strings holding a block comment opener": "'/*'",
  "a quote, the other quote, a line comment opener": "\"'//",
  // one long word: Prism's `function-variable` tries every position in it
  "numbers with an exponent, as one word": "1e5",
};

describe("cfscript: tokenizing time grows linearly", () => {
  growth("cfscript", QUADRATIC_IN_PRISM);
});

describe("cfscript: Prism's quadratic inputs give Prism's tokens", () => {
  for (const unit of Object.values(QUADRATIC_IN_PRISM)) {
    it(`${JSON.stringify(unit)} repeated`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), cfscript, "cfscript");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
