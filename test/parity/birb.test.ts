import { describe, expect, it } from "vitest";
import { growth } from "../growth-helper";
import { birb } from "../../src/languages/birb";
import { PIECES } from "./birb-pieces";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({ prism: "birb", grammar: birb, pieces: PIECES, files: corpus("birb"), cases: 10000 });

// Prism's string/comment rematch cascades (quadratic there: 64k characters, Prism 1.3-2.3 s):
// linear here, the string bodies memoized per quote kind
describe("growth", () => {
  growth("birb", {
    "string swallowing a line comment": '"//"; ',
    "string swallowing a block comment": '"/*"',
    "string, then a comment opener of the other kind": "\"/*'",
    "raw string swallowing a line comment": 'r"//"',
    "escaped quote before a string": '\\\'"x"',
    "escaped quote before metadata": "\\'<a>",
  });
});

// Prism's own rematch cascades (docs/languages/birb.md, "Known quadratic inputs"): a block comment
// `/*/…` closes at the `*/` of the next unit's `/*/`, a string of either quote kind swallows it,
// the rematch finds the next comment from the swallowed one's rest, which swallows the comment
// after it, and so on to the end of the text, once per unit. The engine runs Prism's algorithm
// step for step, so these stay quadratic (as in Prism, at about Prism's time): the tokens must be
// Prism's (timings in the docs, not tested here, where load varies).
const CASCADES = [
  "\"'/*/",
  "'\"/*/",
  "\"'/*//\n",
  "\"'/*//\r\n",
  "\"'/*/\n",
  "x\"'/*//\n",
  "\"'/*//<a>\n",
];

describe("Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 3, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), birb, "birb");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
