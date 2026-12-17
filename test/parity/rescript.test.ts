import { describe, expect, it } from "vitest";
import { rescript } from "../../src/languages/rescript";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./rescript-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "rescript",
  grammar: rescript,
  pieces: PIECES,
  files: corpus("rescript"),
  cases: 10000,
});

// Linear here (docs/languages/rescript.md, "Growth"): an interpolation whose brace groups never
// close but whose innermost groups do scans to the end of the text from every backtick (Prism
// does: quadratic); its scans are remembered per level.
describe("rescript: tokenizing time grows linearly", () => {
  growth("rescript", {
    "<div${a}`${a repeated": "<div${a}`${a",
    "${a}`${{a} repeated": "${a}`${{a}",
    "`${a}`${a repeated": "`${a}`${a",
    "`${}`/* a\\n b */+ repeated": "`${}`/* a\n b */+",
  });
});

// Prism's own rematch cascades (docs/languages/rescript.md, "Growth"): a template string, a
// string and a block comment, all greedy, swallowing each other. The engine runs Prism's
// algorithm step for step, so these stay superlinear, as in Prism. No timing test.
const CASCADES = [
  '`"',
  '"`',
  '```"',
  '"`"\n',
  "`'",
  "'`",
  `'"`,
  `"'`,
  "`'\"",
  "'`\"",
  "\"'`",
  "`/*/",
  '"`/*/',
  '"/*/',
  "/*/`",
  '/*/"',
  "'\\abc`x/*/",
];

describe("rescript: Prism's rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 150]) {
        const r = compareLanguage(unit.repeat(n), rescript, "rescript");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
