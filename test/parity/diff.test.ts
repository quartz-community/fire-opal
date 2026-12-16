import { describe } from "vitest";
import { diff } from "../../src/languages/diff";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./diff-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "diff", grammar: diff, pieces: PIECES, files: corpus("diff"), cases: 10000 });

// Linear by design (docs/languages/diff.md): every pattern is searched again on the rest of a
// fragment after each of its matches, so a search that looks ahead for a character other than the
// match's own (an early version looked for each of `^\d`'s ten digits, and `***`, `---`, `+++`'s
// three first characters) runs to the end each time and is quadratic on these.
describe("diff: linear on many short matches", () => {
  growth("diff", {
    "coord lines (no @, <, > or !)": "--- a\n",
    "numbered coord lines": "1\n",
    "hunk lines": "@@ -1 +1 @@\n",
    "alternating blocks": "-a\n+b\n",
    "unchanged and diff lines": " a\n!b\n",
    "block lines cut by U+2028": "-a ",
  });
});
