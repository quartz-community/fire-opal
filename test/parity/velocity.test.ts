import { describe } from "vitest";
import { velocity } from "../../src/languages/velocity";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./velocity-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "velocity",
  grammar: velocity,
  pieces: PIECES,
  files: corpus("velocity"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically (its times in docs/languages/velocity.md,
// "Growth") and ours has to stay linear.
describe("Velocity: tokenizing time grows linearly", () => {
  growth("velocity", {
    // a reference's `(`, `[` or `{` without its close: each scanned to the end of the text
    "calls without a )": "$a(",
    "indexes without a ]": "$a[",
    "braced references without a }": "${",
    "method calls without a )": "$a.b(",
    // directive arguments without their `)` (memoized on the whole text)
    "directive arguments without a )": "#a(",
    "nested directive arguments without a )": "#a( (x",
    // unclosed greedy openers, and tags that swallow them (rematches)
    "unparsed blocks without ]]#": "#* #[[",
    "comments without *# in strings": '"#*',
    "tags holding unclosed comments": "<a #*",
    "attribute values holding unclosed calls": '<a b="$c(',
    "doctypes holding unclosed comments": "<!DOCTYPE x[#*",
  });
});
