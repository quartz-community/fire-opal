import { describe, expect, it } from "vitest";
import { apex } from "../../src/languages/apex";
import { growth } from "../growth-helper";
import { PIECES } from "./apex-pieces";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({ prism: "apex", grammar: apex, pieces: PIECES, files: corpus("apex"), cases: 10000 });

describe("Apex: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/apex.md, "Growth"): ours has to stay linear
  growth("apex", {
    // every name start in a chain reads the chain to its end (read once here)
    "names separated by dots": "a.",
    "names separated by spaced dots": "a . ",
    "names with array brackets": "Foo.Bar[] ",
    // strings swallowing comments that start inside them
    "strings swallowing line comments": '"//',
    "strings swallowing block comments": '"/*',
    "chars swallowing block comments": "'/*",
    // SOQL brackets holding comment openers, or followed by them
    "SOQL holding block comment openers": "=[/*]",
    "SOQL holding line comment openers": "=[//]\n",
    "SOQL followed by a quote": '=[/*]"',
    "SOQL holding a quote followed by a comment opener": '=["]/*',
    "SOQL holding a quote followed by a quote": '=["]"',
  });
});

// Prism's own rematch cascade (docs/languages/apex.md, "Growth"): a SOQL bracket swallows the
// string found inside it, the rematch finds the next string one quote earlier, which the next
// bracket swallows, and so on. The engine runs Prism's algorithm step for step, so these stay
// quadratic: the tokens must be Prism's (timings in docs/languages/apex.md, not tested here).
const CASCADES = [
  '=["]',
  "=[']",
  "([']",
  ':["]',
  '"]=[',
  '=["/*]',
  '=[ "] ',
  'return ["]',
  '{["]',
  ",[']",
  // clike's comment/string cascades (docs/languages/clike.md)
  "//*/\n",
  "'*/*/",
  '"//*/',
];

describe("Apex: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), apex, "apex");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
