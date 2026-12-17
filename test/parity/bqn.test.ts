import { describe } from "vitest";
import { bqn } from "../../src/languages/bqn";
import { growth } from "../growth-helper";
import { PIECES } from "./bqn-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "bqn", grammar: bqn, pieces: PIECES, files: corpus("bqn"), cases: 10000 });

// Inputs where Prism is quadratic and ours is linear (docs/languages/bqn.md, "Growth"): the
// `{` lookahead scans to the line's end at every `{` (ours looks `}.` and the line end up), and
// the name patterns rescan a run of name characters from every start in it (ours skips the run).
describe("bqn growth", () => {
  growth("bqn", {
    "braces on one line": "{",
    "braces and names on one line": "{a",
    "namespace braces on one line": "{}.",
    "one long name (digits and e)": "1e",
    "one long name with ¯": "a¯",
  });
});
