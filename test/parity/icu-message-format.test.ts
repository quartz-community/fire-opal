import { describe } from "vitest";
import { icu } from "../../src/languages/icu-message-format";
import { growth } from "../growth-helper";
import { PIECES } from "./icu-message-format-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "icu-message-format",
  grammar: icu,
  pieces: PIECES,
  files: corpus("icu-message-format"),
  cases: 10000,
});

describe("icu-message-format: tokenizing time grows linearly on Prism's superlinear inputs", () => {
  growth("icu-message-format", {
    // a quote before `:` or `=` is tried alone, then as a string: Prism's argument regex
    // backtracks through every way to the end from each `{` (exponential here)
    "quotes before : and = in an unclosed argument": "{a'=':':'",
    "strings in arguments": "{a':'}",
    "strings that open arguments": "'{''{",
    "tripled quotes in unclosed arguments": "{'''{",
    "doubled quotes before a style": "{'', plural, ",
    "selects and quoted equals signs": ", a {b} c{n, select, other {x}{a'='b'}",
    // without a `}`, each `{` tries the regex's 8 levels
    "unclosed braces": "{",
    // keywords by lookup: words that only start like one
    "words that start like keywords": "{n, date numbers selected choicex date}",
  });
});
