import { describe, expect, it } from "vitest";
import { maxscript } from "../../src/languages/maxscript";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./maxscript-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "maxscript",
  grammar: maxscript,
  pieces: PIECES,
  files: corpus("maxscript"),
  cases: 10000,
});

// Prism is quadratic on these (4k -> 16k characters: 9x to 12x; docs/languages/maxscript.md,
// "Growth"): an unclosed `$'` scans to the end for its quote at every `$`, a string's body is
// scanned again from each later quote. Ours finds quotes by lookup and memoizes string bodies.
describe("maxscript: tokenizing time grows linearly", () => {
  growth("maxscript", {
    "$'/* repeated": "$'/*",
    "$'\" repeated": "$'\"",
    "\"$' repeated": "\"$'",
    '"/*"\\n repeated': '"/*"\n',
  });
});

// Prism's own rematch cascades (docs/languages/maxscript.md, "Growth"): a block comment ends
// inside the next string, or a string inside the next comment, and the comments and strings are
// searched again. The engine runs Prism's algorithm step for step, so these stay quadratic, as in
// Prism: the tokens must be Prism's. No timing test.
const CASCADES = ['*/*"', '"*/*', '/*"*', '/*/*"', '*/*@"', "$'*/*\""];

describe("maxscript: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), maxscript, "maxscript");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
