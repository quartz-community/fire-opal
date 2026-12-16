import { describe } from "vitest";
import { git } from "../../src/languages/git";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./git-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "git", grammar: git, pieces: PIECES, files: corpus("git"), cases: 10000 });

// Quadratic in Prism, linear here (docs/languages/git.md): a quote whose string doesn't close
// scans to the line's end, and so does the next one (an escaped quote is a new start), from every
// fragment again after each string token. The body scans are memoized on the whole text.
describe("git: linear on strings that don't close", () => {
  growth("git", {
    "escaped single quotes on one line": "\\'",
    "a failed ' scan before each double-quoted string": '\\\'"a"',
    'a failed " scan before each single-quoted string': "\\\"'a'",
    "unclosed quote pairs": "\"'",
  });
});
