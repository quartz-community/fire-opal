import { describe, expect, it } from "vitest";
import { json5 } from "../../src/languages/json5";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./json5-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "json5",
  grammar: json5,
  pieces: PIECES,
  files: corpus("json5"),
  cases: 10000,
});

// Inputs where ours must stay linear (docs/languages/json5.md, "Growth"): Prism is quadratic on
// the first (its unquoted `property` retries a long name from every character); the others are
// what the growth search flagged, linear here up to 1M characters.
describe("JSON5: tokenizing time grows linearly", () => {
  growth("json5", {
    "a long name with no colon after it": "a",
    "names with a colon": "$k:",
    "a colon before a number and a word": ":1a",
    "brackets and exponents without digits": "]2e+",
    "names after U+3000": "\u3000ab:",
    "strings with an escaped quote": "'it\\'s'",
    "colons before numbers": " :3.5",
    "a backslash after each double quote": '"\\',
  });
});

// Prism's own rematch cascades (docs/languages/json5.md, "Growth"): a greedy match swallows a
// token that ends inside the next unit, and so on to the end of the text. The engine runs Prism's
// algorithm step for step, so these stay quadratic, as in Prism: the tokens must be Prism's. No
// timing test (load varies).
const CASCADES = [
  '/*/*"a',
  "/*/*'a",
  '*/*"',
  "*/*'",
  "\"/*/'",
  "'/*/\"",
  "'a\":",
  "\"a':",
  "'\":'",
  '"\':"',
  "'a\\\n\":",
  "\"a\\\n':",
];

describe("JSON5: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), json5, "json5");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
