import { describe, expect, it } from "vitest";
import { growth } from "../growth-helper";
import { unrealscript } from "../../src/languages/unrealscript";
import { PIECES } from "./unrealscript-pieces";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "unrealscript",
  grammar: unrealscript,
  pieces: PIECES,
  files: corpus("unrealscript"),
  cases: 10000,
});

// Inputs where Prism is quadratic (rematch cascades: a greedy string, category or metadata match
// swallowing comments that start inside it, or unclosed strings whose escaped line breaks each
// rescan) and ours stays linear (clike's memoized string body, block-comment closes by lookup).
describe("unrealscript: tokenizing time grows linearly", () => {
  growth("unrealscript", {
    '"\\ repeated': '"\\',
    '"/* repeated': '"/*',
    "x<a=b>/* repeated": "x<a=b>/*",
    "var(/* repeated": "var(/*",
    "/*a<b=c> repeated": "/*a<b=c>",
  });
});

// Prism's own rematch cascades (docs/languages/unrealscript.md, "Growth"): a greedy metadata or
// category match whose value holds a quote swallows the string that starts at that quote and ends
// in the next unit; the rest of the string is plain again, the rematch finds a string from there
// that ends in the unit after, which is swallowed in turn, and so on to the end of the text, once
// per unit. The engine runs Prism's algorithm step for step, so these stay quadratic (as fast as
// Prism): the tokens must be Prism's.
const CASCADES = [
  'x<a="b>',
  "var(x<a='b>)",
  "x<a=\"/*'>",
  "var(x<a='b>)\"",
  "a<b=\"c|d=e>'/*",
  "x<a='b>",
];

describe("unrealscript: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), unrealscript, "unrealscript");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
