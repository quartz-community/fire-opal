import { describe } from "vitest";
import { purebasic } from "../../src/languages/purebasic";
import { growth } from "../growth-helper";
import { PIECES } from "./purebasic-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "purebasic",
  grammar: purebasic,
  pieces: PIECES,
  files: corpus("purebasic"),
  cases: 10000,
});

describe("purebasic: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/purebasic.md, "Growth"): each string swallows a
  // comment that starts inside it, and the comment is matched again on the rest of the line; or
  // each quote's string scans to the end of the line
  growth("purebasic", {
    "strings around a ;": '";"',
    "single-quoted strings around a ;": "';'",
    "a constant in strings around a ;": '"#x;"',
    "strings with the other quote and a ;": '";\'"',
    "escaped quotes before a ;": '"\\";',
    "strings whose quotes are escaped": '"a\\',
    "asm: strings around a ;": '!";"',
    "asm: a jump and strings around a ;": '! jmp ";"',
  });
});
