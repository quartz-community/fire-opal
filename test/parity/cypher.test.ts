import { describe, expect, it } from "vitest";
import { cypher } from "../../src/languages/cypher";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./cypher-pieces";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "cypher",
  grammar: cypher,
  pieces: PIECES,
  files: corpus("cypher"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/cypher.md, "Growth").
describe("Cypher: tokenizing time grows linearly", () => {
  growth("cypher", {
    // every later quote escaped: each quote's string scanned to the end of the line again
    "strings whose quotes are escaped": '"\\',
    "single-quoted strings whose quotes are escaped": "'\\",
    // an identifier swallows the comment that starts inside it; the rematch runs the comment
    // pattern again on the rest (by lookup here)
    "line comments holding a backtick": "//`\n`",
  });
});

// Prism's own rematch cascades (docs/languages/cypher.md, "Growth"): a string swallows a
// backtick that an identifier then needs, the identifier swallows the string, the rematch finds
// a string from the swallowed one's rest that reaches into the next unit, and so on to the end
// of the text. The engine runs Prism's algorithm step for step, so these stay quadratic (as in
// Prism): the tokens must be Prism's. No timing test (load varies).
const CASCADES = ['`"', '"`', "`'\"", "\"`'", '`":', ':`"`)'];

describe("Cypher: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), cypher, "cypher");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
