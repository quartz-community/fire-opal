import { describe, expect, it } from "vitest";
import { nim } from "../../src/languages/nim";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./nim-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "nim", grammar: nim, pieces: PIECES, files: corpus("nim"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/nim.md, "Growth").
describe("Nim: tokenizing time grows linearly", () => {
  growth("nim", {
    // a regex tried at every position scans the rest of a run, a bracket or a line
    "names before an unclosed [ and a string": "a[\"'",
    "names with a star before an unclosed string": 'a*["',
    "names before brackets and a paren": 'a["(',
    "brackets holding a comment": "a[#\n](",
    // identifiers swallowing a comment, chars swallowing a comment
    "identifiers holding a comment": "`#`",
    "comments holding a backtick": "#`\n`",
    "identifiers holding a paren": "`a(`",
    "chars holding a comment": "'#'",
    // an escaped quote at every unit: one unclosed string
    "strings whose quotes are escaped": '"\\',
  });
});

// Prism's own rematch cascades (docs/languages/nim.md, "Growth"): a greedy string, char or
// identifier swallows a token that ends inside the next unit, the rematch finds one from its rest
// reaching into the unit after, and so on to the end of the text. The engine runs Prism's
// algorithm step for step, so these stay quadratic (Prism is about cubic): the tokens must be
// Prism's. No timing test (load varies).
const CASCADES = [
  "\"'",
  "'\"",
  '"`',
  '`"',
  "'\"'\"",
  "'`\"",
  "`'\"",
  "`\"'`",
  '"""`',
  '`"""`',
  '"""`\'',
  '`\'"""',
  '"""\'`',
  '\'`"""',
];

describe("Nim: Prism's rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), nim, "nim");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
