import { describe } from "vitest";
import { less } from "../../src/languages/less";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./less-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "less", grammar: less, pieces: PIECES, files: corpus("less"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/less.md, "Growth").
describe("Less: tokenizing time grows linearly", () => {
  growth("less", {
    // the selector pattern has no lookbehind: every character starts one, and without a `{`
    // each scans to the end (memoized, and skipped along a way that failed)
    "one long word": "a",
    "words and spaces, no brace": "a b ",
    "ids and spaces, no brace": "#a ",
    "properties without values": "a:",
    "interpolations, no brace": "a @{x}",
    // each at-rule start scans to the end without a `{` (memoized)
    "at-rules without a brace": "@a ",
    "at-rules on lines": "@a\n",
    "variable usages": "@@a",
    "variable declarations": "@a:",
    // unclosed comments and strings: each start scans to the end (by lookup, memoized)
    "unclosed block comments": "/*a",
    "quotes opening block comments": '"/*',
    "unclosed strings": "'a",
  });
});
