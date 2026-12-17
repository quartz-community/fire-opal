import { describe, expect, it } from "vitest";
import { jsonp } from "../../src/languages/jsonp";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./jsonp-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "jsonp",
  grammar: jsonp,
  pieces: PIECES,
  files: corpus("jsonp"),
  cases: 10000,
});

// Inputs where ours must stay linear (docs/languages/jsonp.md, "Growth"): Prism's `function`
// retries a long name from every character (no `(` after it), quadratic in Prism.
describe("JSONP: tokenizing time grows linearly", () => {
  growth("jsonp", {
    "a long name with no parenthesis after it": "a",
    "a long name of non-ASCII letters": "é",
    "a long run of digits and letters": "1a",
    "names separated by spaces after a number": "1 a ",
  });
});

// JSON's rematch cascade (AGENTS.md "Known cases"), inherited with JSON's patterns: quadratic in
// Prism's algorithm, so here too. The tokens must be Prism's; no timing test (load varies).
describe("JSONP: Prism's quadratic rematch cascade", () => {
  for (const unit of ['/*/*"a', '/*/*"a(', '/*"*/', '/*"/*', '/*//"', 'x/*/*"a']) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 3, 5, 7, 50, 300]) {
        const r = compareLanguage(unit.repeat(n), jsonp, "jsonp");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
