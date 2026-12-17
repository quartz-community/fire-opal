import { describe, expect, it } from "vitest";
import { processing } from "../../src/languages/processing";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./processing-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "processing",
  grammar: processing,
  pieces: PIECES,
  files: corpus("processing"),
  cases: 10000,
});

// Prism is quadratic on these (4k -> 16k characters: 6x to 16x; docs/languages/processing.md,
// "Growth"): an unclosed quote rescans its line, an unclosed `/*` scans to the end at every
// opener, a string swallows a comment and the comments after it are searched again. Ours looks
// closes up and memoizes string bodies (clike's matchers).
describe("processing: tokenizing time grows linearly", () => {
  growth("processing", {
    "'\\\" repeated": "'\\\"",
    '"/* repeated': '"/*',
    "'/* repeated": "'/*",
    '"//"\\n repeated': '"//"\n',
    '//"\\n" repeated': '//"\n"',
    "'/*\"*/' repeated": "'/*\"*/'",
    '/*"*/" repeated': '/*"*/"',
    "\"'// repeated": "\"'//",
  });
});

// Prism's own rematch cascades (docs/languages/processing.md, "Growth"): clike's families, a
// block comment ending inside the next string or comment. The engine runs Prism's algorithm step
// for step, so these stay quadratic, as in Prism: the tokens must be Prism's. No timing test.
const CASCADES = ['"/*/"', '*/*"', '"*/*', '/*"*', '/*/*"', "'//*/\n", '//*/"\n'];

describe("processing: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), processing, "processing");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
