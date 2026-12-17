import { describe } from "vitest";
import { basic } from "../../src/languages/basic";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./basic-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "basic",
  grammar: basic,
  pieces: PIECES,
  files: corpus("basic"),
  cases: 10000,
});

// Long strings (memoized scan, recorded sparsely) and strings that swallow comments: linear here
// and in Prism (docs/languages/basic.md, "Growth").
describe("BASIC: tokenizing time grows linearly", () => {
  growth("basic", {
    // one string of doubled quotes holding comment openers, to the end of the text
    "a string of doubled quotes over comments": '"a !b"',
    // each string closes on the first half of its last doubled quote, before an `@`
    "strings closing on a doubled quote": '"a""@',
    // a string opener that never closes, on every line, after a comment
    "unclosed strings after comments": '!"a""@\n"',
  });
});
