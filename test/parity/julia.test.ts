import { describe } from "vitest";
import { julia } from "../../src/languages/julia";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./julia-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "julia",
  grammar: julia,
  pieces: PIECES,
  files: corpus("julia"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/julia.md, "Growth"): on one line, a greedy string, command, regex or char
// swallows the comment that starts inside it (`#` to the end of the line), and the rematch runs
// the comment pattern over the rest; unclosed constructs scan to the end of the text from each
// opener (memoized here).
describe("Julia: tokenizing time grows linearly", () => {
  growth("julia", {
    "strings holding a comment": '"#"',
    "strings holding a block comment opener": '"#="',
    "word-prefixed strings holding a comment": 'x"#"',
    "commands holding a comment": "`#`",
    "regexes holding a comment": 'r"#"',
    "strings holding a char and a comment": '"\'#"',
    "escaped chars holding a quote, then a comment": "'\\\"#",
    "unclosed strings": '"a',
    "unclosed strings ending in a backslash": '"a\\',
    "unclosed commands": "`a",
    "unclosed regexes": 'r"a',
    "unclosed escaped chars": "'\\a",
    "unclosed block comments, one per line": "#=\n",
  });
});
