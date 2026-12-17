import { describe, expect, it } from "vitest";
import { gml } from "../../src/languages/gml";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./gml-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "gml", grammar: gml, pieces: PIECES, files: corpus("gml"), cases: 10000 });

// Prism is quadratic on these (4k -> 16k characters: 8x to 24x; docs/languages/gml.md,
// "Growth"): an unclosed quote rescans its line, an unclosed `/*` scans to the end at every
// opener, a string swallows a comment and the comments after it are searched again. Ours finds
// closes by lookup and memoizes string bodies (clike's matchers).
describe("gml: tokenizing time grows linearly", () => {
  growth("gml", {
    '"/* repeated': '"/*',
    "'/* repeated": "'/*",
    '"//"\\n repeated': '"//"\n',
    '/*"*/" repeated': '/*"*/"',
    "'\\\" repeated": "'\\\"",
    "\"'// repeated": "\"'//",
    "'\"/* repeated": "'\"/*",
    '"\\ repeated': '"\\',
  });
});

// Prism's own rematch cascades (docs/languages/gml.md, "Growth"): clike's families, a block
// comment ending inside the next string or comment. The engine runs Prism's algorithm step for
// step, so these stay quadratic, as in Prism: the tokens must be Prism's. No timing test.
const CASCADES = ['"/*/"', '*/*"', '"*/*', '/*"*', '/*/*"', "'//*/\n", '//*/"\n'];

describe("gml: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), gml, "gml");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
