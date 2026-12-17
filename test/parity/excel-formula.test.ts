import { describe, expect, it } from "vitest";
import { excelFormula } from "../../src/languages/excel-formula";
import { growth } from "../growth-helper";
import { PIECES } from "./excel-formula-pieces";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "excel-formula",
  grammar: excelFormula,
  pieces: PIECES,
  files: corpus("excel-formula"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/excel-formula.md, "Growth"): the reference regex tries every start in a long run
// of path characters and scans the run to its end from each; ours memoizes the run.
describe("excel-formula: tokenizing time grows linearly", () => {
  growth("excel-formula", {
    "dots without a !": ".",
    "exclamation marks": "!",
    "sheet names": "a!",
    "unfinished ranges": "A1:",
  });
});

// Prism's own rematch cascade (docs/languages/excel-formula.md, "Growth"): each quoted sheet
// name swallows the string that ends inside it, the rematch finds a string reaching into the
// next unit, and so on. The engine runs Prism's algorithm step for step, so these stay quadratic
// (Prism is worse): the tokens must be Prism's. No timing test (load varies).
const CASCADES = ["\"'!", "'!\"", "!\"'", "'\"'!", "'!N(\"", "\"'!x", "a'!\""];

describe("excel-formula: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), excelFormula, "excel-formula");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
