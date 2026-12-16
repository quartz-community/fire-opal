import { describe } from "vitest";
import { makefile } from "../../src/languages/makefile";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./makefile-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "makefile",
  grammar: makefile,
  pieces: PIECES,
  files: corpus("makefile"),
  cases: 10000,
});

// Prism is quadratic on these (4k -> 16k characters: ~10x to ~16x, docs/languages/makefile.md);
// ours has to stay linear.
describe("makefile: linear where Prism is quadratic", () => {
  growth("makefile", {
    // each string swallows the comment that starts inside it, and the rematch runs the comment
    // to the end of the line again
    "comments swallowed by strings": '"#"',
    "comments swallowed by strings, escaped quotes": '"#\\',
    "comments with escaped backslashes swallowed by strings": '"#\\\\x"',
    // every later quote escaped: each quote's string scanned to the end of the line
    "strings whose quotes are escaped": '"a\\',
    "strings of both kinds whose quotes are escaped": "'a\\\"",
    "only escaped quotes": '\\"',
    // `[^:#=\s]+` from every `.` to the end, never followed by `:`
    "builtin targets without a colon": ".Aa",
    "builtin targets without a colon, every one a builtin start": ".A.A",
    // `\$+` from every `$` of a run, none followed by a name or a bracket
    "runs of dollars": "$$$$$",
  });
});
