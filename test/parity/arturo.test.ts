import { describe } from "vitest";
import { arturo } from "../../src/languages/arturo";
import { growth } from "../growth-helper";
import { PIECES } from "./arturo-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "arturo",
  grammar: arturo,
  pieces: PIECES,
  files: corpus("arturo"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours stays linear
// (docs/languages/arturo.md, "Growth").
describe("arturo: tokenizing time grows linearly", () => {
  growth("arturo", {
    // `{!css` at a line's end runs to the text's last `}`: without one, each is a scan to the end
    "language strings without a }": "{!css\n        ",
    // each `{/` looks for a `/}` on its line
    "regexes without a /}": "{/",
    "regexes without a /} and braces": "{/{",
    // each `{` looks for a `}` (and `{:` for a `:}`)
    "braces without a }": "{",
    "{: without a :}": "{:",
    // every later quote escaped: each quote's string scanned to the end of the line
    "strings whose quotes are escaped": '"\\',
    // a greedy token swallows a comment that starts inside it (rematch)
    "comments inside braces": "{;}",
    "comments inside {: :}": "{:;:}",
    "comments inside regexes": "{/;/}",
    "comments inside characters": "`;`",
    "comments inside strings": '"a;"',
  });
});
