import { describe } from "vitest";
import { r } from "../../src/languages/r";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./r-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "r", grammar: r, pieces: PIECES, files: corpus("r"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/r.md, "Growth"): on one line, a string swallows the comment that starts inside
// it (`#` to the end of the line), and the rematch runs the comment pattern over the rest.
describe("R: tokenizing time grows linearly", () => {
  growth("r", {
    "strings holding a comment": '"#"',
    "single-quoted strings holding a comment": "'#'",
    "strings holding a comment and the other quote": '"#\'"',
    "strings holding a comment, then single-quoted ones": "\"#\"'#'",
    "strings holding a comment, then a percent operator": '"#"%%',
    "an unfinished percent operator and a string holding a comment": '%a "#"',
    "strings holding a comment, then a number": '"#"1.5',
    "unclosed strings": '"a',
    "unclosed strings ending in a backslash": '"a\\',
  });
});
