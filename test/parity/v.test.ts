import { describe, expect, it } from "vitest";
import { v } from "../../src/languages/v";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";
import { PIECES } from "./v-pieces";

paritySuite({ prism: "v", grammar: v, pieces: PIECES, files: corpus("v"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/v.md, "Growth"): a string swallows the comment that starts inside it, and the
// rematch runs the comment patterns over the rest of the text (by lookup here).
describe("V: tokenizing time grows linearly", () => {
  growth("v", {
    "strings opening a block comment, unclosed": '"/*',
    "strings holding a block comment opener": '"/*"',
    "raw strings opening a block comment, unclosed": 'r"/*',
    "strings holding a line comment": '"//"\n',
    "single-quoted strings holding a line comment": "'//'\n",
    "strings and backticks": '"`',
    "backticks and strings": '`"',
  });
});

// Prism's own rematch cascades (clike's families, docs/languages/v.md, "Growth"): a block comment
// ending inside the next unit's string or comment. The engine runs Prism's algorithm step for
// step, so these stay quadratic, as in Prism: the tokens must be Prism's. No timing test.
const CASCADES = ["'/*/'", '"/*/"', '*/*"', '"//*/\n'];

describe("V: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), v, "v");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
