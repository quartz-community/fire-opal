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

// Long strings and strings that swallow comments: linear here; the last two are quadratic in Prism
// (docs/languages/basic.md, "Growth").
describe("BASIC: tokenizing time grows linearly", () => {
  growth("basic", {
    // one string of doubled quotes holding comment openers, to the end of the text
    "a string of doubled quotes over comments": '"a !b"',
    // each string closes on the first half of its last doubled quote, before an `@`
    "strings closing on a doubled quote": '"a""@',
    // a string opener that never closes, on every line, after a comment
    "unclosed strings after comments": '!"a""@\n"',
    // each string swallows the comment that runs to the line's end; Prism's `.+` runs to the end
    // again on every rest (quadratic in Prism)
    "strings swallowing a comment to the line's end": 'x"!"',
    "strings after numbers swallowing a comment to the line's end": 'e1"!"',
  });
});
