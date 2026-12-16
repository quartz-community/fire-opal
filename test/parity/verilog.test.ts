import { describe, expect, it } from "vitest";
import { verilog } from "../../src/languages/verilog";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./verilog-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "verilog",
  grammar: verilog,
  pieces: PIECES,
  files: corpus("verilog"),
  cases: 10000,
});

// Block comments and strings starting inside each other: Prism's own rematch cascades,
// quadratic in both (docs/languages/verilog.md). Tokens only, no timings.
const CASCADES = ['/*/*"', '/*/*"a', '"/*/*"', '/*/"', '"//"; ', '"//*/" ', '\\"/*'];

describe("verilog: Prism's rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 120]) {
        const r = compareLanguage(unit.repeat(n), verilog, "verilog");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});

describe("verilog: tokenizing time grows linearly on Prism's quadratic inputs", () => {
  growth("verilog", {
    // escaped quotes tried as openers again: the string body's memo
    'escaped quotes \\"': '\\"',
    'escaped quotes a\\"': 'a\\"',
    'escaped quote and comment opener \\"/*': '\\"/*',
    // a string swallowing a line comment, which the rematch finds again
    'string over line comment "//"; ': '"//"; ',
    'string over block opener "/*" ': '"/*" ',
    'unclosed block opener and quote /*"': '/*"',
    'quote and unclosed block opener "/*': '"/*',
    'string over both comments "//*/" ': '"//*/" ',
  });
});
