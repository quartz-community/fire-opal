import { describe, expect, it } from "vitest";
import { reason } from "../../src/languages/reason";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./reason-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "reason",
  grammar: reason,
  pieces: PIECES,
  files: corpus("reason"),
  cases: 10000,
});

// Prism grows faster than linear on these (docs/languages/reason.md, "Growth"): an unclosed
// `"` rescans its line, an unclosed `/*` scans to the end at every opener, a string swallows a
// comment and the comments after it are searched again. Ours looks closes up and memoizes string
// bodies and the search for the next string or char.
describe("reason: tokenizing time grows linearly", () => {
  growth("reason", {
    "'\\\" repeated": "'\\\"",
    '"/* repeated': '"/*',
    '"//"\\n repeated': '"//"\n',
    '//"\\n" repeated': '//"\n"',
    '/*"*/" repeated': '/*"*/"',
    "\"'a' repeated": "\"'a'",
  });
});

// Prism's own rematch cascades (docs/languages/reason.md, "Growth"): a greedy char swallows the
// string it overlaps (`'"'`), and clike's families (a block comment ending inside the next string
// or comment). The engine runs Prism's algorithm step for step, so these stay quadratic, as in
// Prism: the tokens must be Prism's. No timing test.
const CASCADES = [
  "'\"'",
  "\"'",
  "'\"",
  "\"''",
  "''\"",
  "'''\"",
  '"/*/"',
  '*/*"',
  '/*/*"',
  "\"'/*/",
  "'//*/\n",
];

describe("reason: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), reason, "reason");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
