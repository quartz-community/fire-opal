import { describe } from "vitest";
import { gherkin } from "../../src/languages/gherkin";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./gherkin-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "gherkin",
  grammar: gherkin,
  pieces: PIECES,
  files: corpus("gherkin"),
  cases: 10000,
});

// Quadratic in Prism, linear here (docs/languages/gherkin.md). No pattern is greedy, so these
// are scans that run past a match, again on every fragment the match leaves.
describe("gherkin: linear growth", () => {
  growth("gherkin", {
    // one line: the first `'` has no unescaped `'` to close it (a scan to the end of the line),
    // and each `"a"` match leaves a fragment that starts with another such `'`
    "escaped single quotes between double-quoted strings": '\\\'"a" ',
    "escaped double quotes between single-quoted strings": "\\\"'a' ",
    // outlines: `<` without any `>`, each `<` searching to the end
    "< without >": "<",
    "<a without >": "<a",
    // CR searched for after every feature (a text without CR)
    "features on LF lines": "\nFeature:",
    // strings of one kind: the other kind searched for after every match
    "double-quoted strings only": '"a" ',
  });
});
