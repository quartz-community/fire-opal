import { describe } from "vitest";
import { antlr4 } from "../../src/languages/antlr4";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./antlr4-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "antlr4",
  grammar: antlr4,
  pieces: PIECES,
  files: corpus("antlr4"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/antlr4.md, "Growth"): a greedy string, character class or action swallows the
// opener of another greedy kind that starts inside it, and the rematch searches that kind again
// over the rest of the text.
describe("ANTLR4: tokenizing time grows linearly", () => {
  growth("antlr4", {
    "character class openers and quotes": "['",
    "quotes and character class openers": "'[",
    "action openers and character class openers": "{[",
    "character class openers and action openers": "[{",
    "character class, action and string openers": "[{'",
    "character class openers and backslashes": "[\\\\",
    "character classes holding an escaped closer": "[\\]",
    "strings holding a line comment": "'//' ",
    "crossed actions and character classes": "{[}]",
    "actions, then character class openers": "{ x }[",
  });
});
