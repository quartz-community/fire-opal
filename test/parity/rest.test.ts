import { describe } from "vitest";
import { rest } from "../../src/languages/rest";
import { growth } from "../growth-helper";
import { PIECES } from "./rest-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "rest", grammar: rest, pieces: PIECES, files: corpus("rest"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically: ours has to stay linear.
describe("reST: tokenizing time grows linearly on Prism's quadratic inputs", () => {
  growth("rest", {
    // each backtick's lazy `.*?` tried every later `` `: `` on the line (each followed by `:`),
    // and every interpreted text left a new fragment: memoized on the whole text
    "role suffixes that never close": " `::",
    // a name continues after `.`: each part's name scanned to the end without a `_`
    "names without an underscore": "a.a",
    // a hyperlink target runs over lines to the first `:`: each `.. _` scanned to the end
    "hyperlink targets without a colon": ".. _a\n",
    // each backtick's interpreted text runs to the end of the line
    "unclosed interpreted texts": " `a",
    "unclosed inline literals": " ``a` ",
    "unclosed inline markup of each kind": " *a `b |c",
    "roles without interpreted text": ":a:`b",
    "references with a word after them": "`a`_ ",
  });
});
