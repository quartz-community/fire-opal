import { describe } from "vitest";
import { matlab } from "../../src/languages/matlab";
import { growth } from "../growth-helper";
import { PIECES } from "./matlab-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "matlab",
  grammar: matlab,
  pieces: PIECES,
  files: corpus("matlab"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/matlab.md, "Growth").
describe("MATLAB: tokenizing time grows linearly", () => {
  growth("matlab", {
    // a block comment that never closes: Prism's lazy body scans to the end at each `%{`
    "string openers and block comment openers, unclosed": "'%{",
    "block comment openers and string openers, unclosed": "%{'",
    "unclosed strings and block comment openers": "'a %{",
    "doubled quotes and block comment openers": "''%{",
    "strings holding a block comment opener and a line comment": "'%{'%'",
    "string openers, block comment openers, line breaks": "'%{\n",
    // a string swallows the line comment that starts inside it; the rematch runs the comment
    // pattern over the rest of the line
    "parenthesized strings holding a percent sign": "('%')",
    "transposes, strings and percent signs": "a' '%",
    // strings closed on a doubled quote's first half, then an unclosed block comment opener (Prism
    // is about cubic) or a percent sign (quadratic)
    "strings closed on a doubled quote and block comment openers": "'x''%{",
    "strings closed on a doubled quote and percent signs": "'x''%",
  });
});
