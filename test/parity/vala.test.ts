import { describe, expect, it } from "vitest";
import { vala } from "../../src/languages/vala";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";
import { PIECES } from "./vala-pieces";

paritySuite({ prism: "vala", grammar: vala, pieces: PIECES, files: corpus("vala"), cases: 10000 });

// Linear here (docs/languages/vala.md, "Growth"): a number with a suffix ends inside a word, and
// the rest is a new fragment (clike's number skipped the whole word first, at each match); Prism
// is quadratic on the others (an unclosed regex class or escape rescans to the end of the line
// at every `/`, a raw or template string's close is searched again from every opener).
describe("vala: tokenizing time grows linearly", () => {
  growth("vala", {
    "3l repeated": "3l",
    "1f repeated": "1f",
    "5UL repeated": "5UL",
    "/[/ repeated": "/[/",
    "/a\\ repeated": "/a\\",
    '"""x" repeated': '"""x"',
    '@"x"" repeated': '@"x""',
    '@"/* repeated': '@"/*',
  });
});

// Prism's own rematch cascades (docs/languages/vala.md, "Growth"): a raw string that swallows
// the string or template string after it, and clike's comment and string families. The engine
// runs Prism's algorithm step for step, so these stay quadratic, as in Prism. No timing test.
const CASCADES = [
  '"""\'',
  '"""@"',
  '@""""',
  '@""""a\n"b"""',
  '""2u@"t"',
  '@"$("""/a/m\r\n',
  '"/*/"',
  '*/*"',
  "'//*/\n",
];

describe("vala: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), vala, "vala");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
