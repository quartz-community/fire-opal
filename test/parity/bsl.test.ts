import { describe } from "vitest";
import { bsl } from "../../src/languages/bsl";
import { growth } from "../growth-helper";
import { PIECES } from "./bsl-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "bsl", grammar: bsl, pieces: PIECES, files: corpus("bsl"), cases: 10000 });

// The first two are quadratic in Prism and linear here (the memoized scan of a date's body); the
// others guard the lookups (quotes, `//`, directives' `&` and `#`) and the string's memoized
// body, which would otherwise rescan the rest of the text. docs/languages/bsl.md, "Growth".
describe("bsl: tokenizing time grows linearly", () => {
  growth("bsl", {
    // every later quote escaped: each quote's date scanned to the end of the text
    "dates whose quotes are escaped": "'\\",
    // the same, past U+2028 (allowed in a date's body, unlike CR and LF)
    "dates whose quotes are escaped, across U+2028": "\\'\u2028",
    // doubled quotes: each `"` that isn't closed scans the rest
    "doubled quotes": '"a""',
    // `#` and `&` not at a line start: each is looked up, none matches
    "directive characters not at a line start": "x# &",
    "comment openers in dates": "'//",
  });
});
