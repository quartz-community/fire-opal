import { describe } from "vitest";
import { factor } from "../../src/languages/factor";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./factor-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "factor",
  grammar: factor,
  pieces: PIECES,
  files: corpus("factor"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically (or worse) and ours must stay linear
// (Prism's times in docs/languages/factor.md, "Growth").
describe("Factor: tokenizing time grows linearly", () => {
  growth("factor", {
    // every quote escaped: each string scanned to the end (memoized `factor-dq`)
    "strings whose quotes are escaped": '"\\',
    // unclosed blocks: Prism's lazy `[\s\S]*?` scans to the end from every opener
    "unclosed block comments": " /* ",
    "unclosed bracket comments": " ![[ ",
    "unclosed bracket strings": " [[ ",
    "closers not followed by whitespace": " /* */x",
    "bracket closers not followed by whitespace": " [[ ]]x",
    "bracket closers of another level": " [==[ ]=]",
    // rematch cascades: a greedy match swallows tokens, the earlier patterns run again
    "strings and unclosed block comments": ' " /* ',
    "unclosed block comments and strings": ' /* "',
    "unclosed bracket strings and strings": ' [[ "',
    "strings and unclosed bracket strings": '" [[ ',
    "definitions and unclosed block comments": " : /* ",
    "unclosed block comments and definitions": " /* : ",
    "USING: and unclosed block comments": " USING: /* ",
    // `USING:` without `;`: the word loop runs to the end from every `USING:` (memoized)
    "USING: without a semicolon": " USING: a",
    "USING: with a semicolon that isn't a word": " USING: a ;x",
  });
});
