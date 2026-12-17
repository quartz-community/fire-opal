import { describe } from "vitest";
import { gcode } from "../../src/languages/gcode";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./gcode-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "gcode",
  grammar: gcode,
  pieces: PIECES,
  files: corpus("gcode"),
  cases: 10000,
});

describe("G-code: tokenizing time grows linearly", () => {
  growth("gcode", {
    // every `(` of one long line scans for a `)` with no word character after it: memoized on
    // the whole text, one character per step (Prism is quadratic here)
    "unclosed parentheses": "(",
    "parentheses closed before a word character": "(a)b",
    "an unclosed parenthesis, then text": "(a",
    // each comment found searches for the next `;` (by lookup: none occurs)
    "parenthesized comments, no semicolon": "(a) ",
    // strings swallow comments and leave fragments the comment pattern runs on again (by
    // lookup and the whole text's memo; Prism is quadratic here)
    "strings holding parentheses closed before a word": '"(a)b',
    "parentheses closed before a word, then a quote": '(a)b"',
    "quotes and unclosed parentheses": '"(',
    "unclosed parentheses and quotes": '("',
    "doubled quotes and unclosed parentheses": '"""("',
    // a string closing on the first half of its last pair (no quote after it)
    "quotes ending on a pair": '"a""',
  });
});
